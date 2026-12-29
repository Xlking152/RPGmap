import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, link, rm, readdir, lstat } from 'node:fs/promises';
import path from 'node:path';
import { CONTENT_ID, collectContentReferences, readableImageReferences, readableJournalBodyReferences } from '../../src/content/references.js';
import { inspectContent, JOURNAL_BODY_TYPE } from '../../src/content/body.js';
import { prepareInlineImageMigration } from '../../src/content/migration.js';

const fail = (code, status = 400) => { throw Object.assign(new Error(code), { code, status }); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function readContentRecord(directory, id) {
  if (!CONTENT_ID.test(id)) fail('content_not_found', 404);
  try {
    const target = path.join(directory, `${id}.content`), info = await lstat(target);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 15 * 1024 * 1024) fail('content_corrupt', 500);
    const record = JSON.parse(await readFile(target, 'utf8'));
    const bytes = Buffer.from(record.data, 'base64');
    if (hash(bytes) !== id || record.id !== id) fail('content_corrupt', 500);
    return { ...inspectContent(bytes, record.type), id, bytes };
  } catch (error) {
    if (error.code === 'ENOENT') fail('content_not_found', 404);
    throw error;
  }
}

export async function prepareContentUpgrade(state, directory, archived = []) {
  const prepared = await prepareInlineImageMigration(state);
  const replacements = {};
  const embedded=[];
  for(const {reference,blob} of archived) {
    const bytes=Buffer.from(await blob.arrayBuffer()),id=hash(bytes);
    const item=inspectContent(bytes,blob.type);
    if(reference!==item.kind+':'+id)fail('archive_content_hash_mismatch');
    embedded.push({...item,id,bytes});
  }
  const incoming=prepared.records.concat(embedded);
  for (const { bytes, ...record } of incoming) {
    let existing;
    try {
      existing = await readContentRecord(directory, record.id);
    } catch (error) { if (error.code !== 'content_not_found') throw error; }
    if (existing) {
      if (existing.type !== record.type) fail('content_corrupt');
    } else replacements[`uploads/content/${record.id}.content`] = Buffer.from(JSON.stringify({ ...record, data: Buffer.from(bytes).toString('base64') }));
  }
  const staged = new Set(incoming.map(record => (record.kind||'asset')+':'+record.id));
  for (const reference of collectContentReferences(prepared.state).keys()) {
    if (staged.has(reference)) continue;
    const [kind, id] = reference.split(':');
    const record = await readContentRecord(directory, id);
    if (record.kind !== kind) fail('content_type_unsupported');
    for (const dependency of record.dependencies || []) if (!staged.has(dependency)) {
      if ((await readContentRecord(directory, dependency.slice(6))).kind !== 'asset') fail('content_type_unsupported');
    }
  }
  return { ...prepared, replacements };
}

/** Publish immutable shared blobs before switching a managed World's snapshot.
 * An interrupted publish may leave an unreferenced blob, never a missing live dependency. */
export async function publishManagedContentReplacements(directory, replacements) {
  await mkdir(directory, { recursive: true });
  if ((await lstat(directory)).isSymbolicLink()) fail('content_corrupt');
  for (const [relative, bytes] of Object.entries(replacements)) {
    const match = /^uploads\/content\/([a-f0-9]{64})\.content$/.exec(relative);
    if (!match) fail('content_corrupt');
    const id = match[1], record = JSON.parse(Buffer.from(bytes).toString('utf8'));
    if (record.id !== id || hash(Buffer.from(record.data, 'base64')) !== id) fail('content_corrupt');
    inspectContent(Buffer.from(record.data, 'base64'), record.type);
    const destination = path.join(directory, `${id}.content`);
    try {
      const existing = await readContentRecord(directory, id);
      if (existing.type !== record.type) fail('content_corrupt');
      continue;
    } catch (error) { if (error.code !== 'content_not_found') throw error; }
    const temporary = path.join(directory, `.managed-${randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx');
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    try {
      if (!(await readFile(temporary)).equals(Buffer.from(bytes))) fail('content_corrupt');
      await link(temporary, destination);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const existing = await readContentRecord(directory, id);
      if (existing.type !== record.type) fail('content_corrupt');
    } finally { await rm(temporary, { force: true }); }
  }
  await syncDirectory(directory);
}

async function syncDirectory(directory) {
  if (process.platform === 'win32') return;
  const handle = await open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

export function createContentStorage({ directory, getState, getProjection, authenticate, serialize, retainedReference = async () => false }) {
  const root = path.resolve(directory);
  const file = id => {
    if (!CONTENT_ID.test(id)) fail('content_not_found', 404);
    return path.join(root, `${id}.content`);
  };
  const read = id => readContentRecord(root, id);
  const authorized = async (session, record) => {
    if (session.role === 'gm') return true;
    const projection = getProjection(session);
    if (record.kind === 'body') {
      return record.type === JOURNAL_BODY_TYPE
        && readableJournalBodyReferences(projection).has(`body:${record.id}`);
    }
    if (readableImageReferences(projection).has(`asset:${record.id}`)) return true;
    for (const reference of readableJournalBodyReferences(projection)) {
      const body = await read(reference.slice(5));
      if (body.type === JOURNAL_BODY_TYPE && body.dependencies?.includes(`asset:${record.id}`)) return true;
    }
    return false;
  };
  return {
    async handle(req, res, sendJson) {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (!pathname.startsWith('/api/content')) return false;
      try {
        const session = authenticate(req);
        if (!session) fail('identity_required', 401);
        const match = /^\/api\/content(?:\/([a-f0-9]{64})(\/references)?)?$/.exec(pathname);
        if (!match) fail('content_not_found', 404);
        const [, id, references] = match;
        const isGm = session.role === 'gm';
        if (req.method === 'POST' && !id) {
          if (!isGm) fail('content_gm_only', 403);
          const limit = 10 * 1024 * 1024;
          if (Number(req.headers['content-length']) > limit) fail('image_size_exceeded', 413);
          const chunks = []; let length = 0;
          for await (const chunk of req) {
            length += chunk.length;
            if (length > limit) fail('image_size_exceeded', 413);
            chunks.push(chunk);
          }
          const bytes = Buffer.concat(chunks), metadata = inspectContent(bytes, req.headers['content-type']);
          const id = hash(bytes), record = { id, ...metadata, data: bytes.toString('base64') };
          await serialize(async () => {
            if (!authenticate(req)) fail('identity_required', 401);
            for (const ref of metadata.dependencies || []) {
              const dependency = await read(ref.slice(6));
              if (dependency.kind !== 'asset') fail('content_type_unsupported');
            }
            await mkdir(root, { recursive: true });
            await syncDirectory(path.dirname(root));
            const temporary = path.join(root, `.${randomUUID()}.tmp`);
            try {
              const handle = await open(temporary, 'wx');
              try { await handle.writeFile(JSON.stringify(record)); await handle.sync(); } finally { await handle.close(); }
              // Publish an already-durable immutable file without overwriting a
              // prior record; duplicate uploads share exactly one content ID.
              try { await link(temporary, file(id)); } catch (error) { if (error.code !== 'EEXIST') throw error; await read(id); }
              await syncDirectory(root);
            } finally { await rm(temporary, { force: true }); }
          });
          sendJson(res, 201, { id, reference: `${metadata.kind}:${id}`, ...metadata });
        } else if (req.method === 'GET' && !id) {
          if (!isGm) fail('content_gm_only', 403);
          const entries = await readdir(root).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
          const records = [];
          for (const name of entries.sort()) {
            const match = /^([a-f0-9]{64})\.content$/.exec(name);
            if (!match) continue;
            const { bytes, ...metadata } = await read(match[1]);
            records.push({ ...metadata, reference: `${metadata.kind}:${metadata.id}` });
          }
          if (!authenticate(req)) fail('identity_required', 401);
          sendJson(res, 200, { records });
        } else if (id && references && req.method === 'GET') {
          if (!isGm) fail('content_gm_only', 403);
          const record = await read(id);
          const paths = collectContentReferences(getState()?.preferences?.worldV2).get(`${record.kind}:${id}`) || [];
          sendJson(res, 200, { count: paths.length, paths });
        } else if (id && !references && ['GET', 'HEAD'].includes(req.method)) {
          const record = await read(id);
          if (!await authorized(session, record)) fail('content_not_found', 404);
          const currentSession = authenticate(req);
          if (!currentSession || !await authorized(currentSession, record)) fail('content_not_found', 404);
          res.writeHead(200, {
            'Content-Type': record.type, 'Content-Length': record.bytes.length,
            'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin',
          });
          res.end(req.method === 'HEAD' ? undefined : record.bytes);
        } else if (req.method === 'DELETE' && id && !references) {
          if (!isGm) fail('content_gm_only', 403);
          await serialize(async () => {
            if (!authenticate(req)) fail('identity_required', 401);
            const record = await read(id), reference = `${record.kind}:${id}`;
            if (collectContentReferences(getState()).has(reference)) fail('content_in_use', 409);
            if (await retainedReference(reference)) fail('content_in_use', 409);
            if (record.kind === 'asset') {
              for (const name of await readdir(root)) {
                const match = /^([a-f0-9]{64})\.content$/.exec(name);
                if (match && (await read(match[1])).dependencies?.includes(reference)) fail('content_in_use', 409);
              }
            }
            await rm(file(id), { force: true });
          });
          sendJson(res, 200, { removed: true });
        } else fail('method_not_allowed', 405);
      } catch (error) {
        if (!res.headersSent) sendJson(res, error.status || 400, { error: error.code || 'content_storage_failed' });
        else res.end();
      }
      return true;
    },
    async validateReferences(payload, session, { staged = new Set() } = {}) {
      const references = collectContentReferences(payload);
      if (!references.size) return;
      const granted = session.role === 'gm' ? null : readableImageReferences(getProjection(session));
      for (const ref of references.keys()) {
        if (session.role === 'gm' && staged.has(ref) && ref.startsWith('asset:')) continue;
        if (session.role !== 'gm' && !granted.has(ref)) fail('content_reference_forbidden', 403);
        const [kind, id] = ref.split(':');
        const record = await read(id);
        if (kind !== record.kind || (kind === 'body' && session.role !== 'gm')) fail('content_type_unsupported');
        for (const dependency of record.dependencies || []) {
          if ((await read(dependency.slice(6))).kind !== 'asset') fail('content_type_unsupported');
        }
      }
    },
  };
}
