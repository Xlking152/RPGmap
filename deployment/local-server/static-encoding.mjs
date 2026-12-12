import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const zip = promisify(gzip);
const cache = new Map();
let reserved = 0;
export const maxEncodedSourceBytes = 8 * 1024 * 1024;
const cacheBytes = 16 * 1024 * 1024;

export function selectStaticEncoding(header) {
  const weights = new Map();
  for (const item of String(header ?? '').split(',')) {
    const match = /^\s*(gzip|identity|\*)\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(item);
    if (match) weights.set(match[1].toLowerCase(), Number(match[2] ?? 1));
  }
  const compressed = weights.get('gzip') ?? weights.get('*') ?? 0;
  const identity = weights.get('identity') ?? (weights.get('*') === 0 ? 0 : 1);
  if (compressed > 0 && (!weights.has('identity') || compressed >= identity)) return 'gzip';
  return identity > 0 ? 'identity' : null;
}

// Immutable app/map assets only. Bound both completed buffers and in-flight reads;
// clients joining the same room concurrently share the same compression work.
export async function gzipPublicAsset(file, info) {
  if (info.size > maxEncodedSourceBytes) throw new RangeError('Static asset exceeds the compression cache limit');
  const key = JSON.stringify([file, info.size, info.mtimeMs, info.ctimeMs]);
  for (;;) {
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit.bytes;
    }
    if (cache.size < 48 && reserved + info.size <= cacheBytes) break;
    const oldest = Array.from(cache).find(([, record]) => record.ready);
    if (!oldest) {
      await Promise.race(Array.from(cache.values(), record => record.bytes)).catch(() => {});
      continue;
    }
    cache.delete(oldest[0]);
    reserved -= oldest[1].size;
  }
  const record = { size: info.size, ready: false };
  reserved += info.size;
  record.bytes = readFile(file).then(data => zip(data)).then(data => {
    record.ready = true;
    return data;
  }, error => {
    cache.delete(key);
    reserved -= record.size;
    throw error;
  });
  cache.set(key, record);
  return record.bytes;
}

// Only the installed, immutable map descriptor is eligible, never a World projection.
// Keep at most one small descriptor warm, regardless of how many maps are installed.
let lastDescriptor;
export async function sendInstalledMap(req, res, map) {
  const encoding = selectStaticEncoding(req.headers['accept-encoding']);
  if (!encoding) {
    res.writeHead(406, { Vary: 'Accept-Encoding', 'Cache-Control': 'no-store' });
    return res.end();
  }
  let record = lastDescriptor;
  if (record?.map !== map) {
    record = { map, json: Buffer.from(JSON.stringify(map)) };
    if (record.json.length <= maxEncodedSourceBytes) lastDescriptor = record;
  }
  const payload = encoding === 'gzip' ? await (record.encoded ??= zip(record.json).catch(error => {
    delete record.encoded;
    throw error;
  })) : record.json;
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': payload.length,
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding',
    ...(encoding === 'gzip' ? { 'Content-Encoding': 'gzip' } : {}) });
  res.end(req.method === 'HEAD' ? undefined : payload);
}
