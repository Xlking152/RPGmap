import { cp, lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  isValidPackId,
  readPackAsset,
  sanitizeRelativeAssetPath as sanitizeSharedAssetPath,
  sendAssetResponse,
  validateSvgSafety,
} from './asset-pack-store.mjs';

export const MAX_ICON_FILE_BYTES = 512 * 1024;
const ALLOWED_ICON_EXTENSIONS = new Map([
  ['.webp', 'image/webp'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
]);

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export { isValidPackId, validateSvgSafety };

export function sanitizeRelativeIconPath(rawPath) {
  return sanitizeSharedAssetPath(rawPath, ALLOWED_ICON_EXTENSIONS);
}

export function validateIconPackManifest(manifest) {
  if (!isPlainObject(manifest)) {
    return { ok: false, code: 'invalid_manifest', error: 'manifest.json 顶层必须是对象' };
  }
  if (Number(manifest.schemaVersion) !== 1) {
    return { ok: false, code: 'invalid_schema_version', error: 'icon-pack manifest.schemaVersion 必须为 1' };
  }
  if (manifest.kind !== 'icon-pack') {
    return { ok: false, code: 'invalid_pack_kind', error: 'icon-pack manifest.kind 必须为 "icon-pack"' };
  }
  const packId = String(manifest.packId || '').trim();
  if (!isValidPackId(packId)) {
    return { ok: false, code: 'invalid_pack_id', error: 'manifest.packId 格式无效（仅允许字母、数字、._-，长度 1..64）' };
  }
  const name = String(manifest.name || '').trim();
  if (!name) {
    return { ok: false, code: 'missing_name', error: 'manifest.name 不能为空' };
  }
  const version = String(manifest.version || '').trim();
  if (!version) {
    return { ok: false, code: 'missing_version', error: 'manifest.version 不能为空' };
  }

  const semanticMap = {};
  if (manifest.semanticMap !== undefined) {
    if (!isPlainObject(manifest.semanticMap)) {
      return { ok: false, code: 'invalid_semantic_map', error: 'manifest.semanticMap 必须是对象' };
    }
    for (const [semKey, relFile] of Object.entries(manifest.semanticMap)) {
      const cleanKey = String(semKey || '').trim();
      if (!cleanKey.startsWith('sem:')) {
        return { ok: false, code: 'invalid_semantic_key', error: `无效的语义键（须以 sem: 开头）：${cleanKey}` };
      }
      const check = sanitizeRelativeIconPath(relFile);
      if (!check.ok || check.ext === '.json') {
        return { ok: false, code: 'invalid_asset_path', error: `semanticMap["${cleanKey}"] 路径无效：${check.error || '不支持 .json 作为图标文件'}` };
      }
      semanticMap[cleanKey] = check.normalized;
    }
  }

  const icons = [];
  if (manifest.icons !== undefined) {
    if (!Array.isArray(manifest.icons)) {
      return { ok: false, code: 'invalid_icons_index', error: 'manifest.icons 必须是数组' };
    }
    for (let i = 0; i < manifest.icons.length; i += 1) {
      const item = manifest.icons[i];
      if (!isPlainObject(item)) {
        return { ok: false, code: 'invalid_icon_entry', error: `icons[${i}] 必须是对象` };
      }
      const check = sanitizeRelativeIconPath(item.file);
      if (!check.ok || check.ext === '.json') {
        return { ok: false, code: 'invalid_asset_path', error: `icons[${i}].file 路径无效：${check.error || '不支持 .json'}` };
      }
      const id = String(item.id || check.normalized).trim();
      icons.push({
        id,
        file: check.normalized,
        ...(item.label ? { label: String(item.label).trim().slice(0, 80) } : {}),
        ...(item.domain ? { domain: String(item.domain).trim().slice(0, 32) } : {}),
        ...(item.tone ? { tone: String(item.tone).trim().slice(0, 24) } : {}),
        ...(Array.isArray(item.tags) ? { tags: item.tags.map(t => String(t || '').trim()).filter(Boolean).slice(0, 16) } : {}),
      });
    }
  }

  return {
    ok: true,
    pack: {
      schemaVersion: 1,
      kind: 'icon-pack',
      packId,
      name,
      version,
      description: String(manifest.description || '').trim(),
      semanticMap,
      icons,
    },
  };
}

export function resolveDefaultIconPacksDir(env = process.env) {
  if (env?.RPGMAP_ICON_PACKS_DIR) return path.resolve(String(env.RPGMAP_ICON_PACKS_DIR));
  if (env?.RPGMAP_DATA_DIR) return path.join(path.resolve(String(env.RPGMAP_DATA_DIR)), 'icon-packs');
  if (env?.LOCALAPPDATA) return path.join(String(env.LOCALAPPDATA), 'RPGmap', 'UserData', 'icon-packs');
  return path.resolve(process.cwd(), 'data', 'icon-packs');
}

async function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback;
    return fallback;
  }
}

export class IconPackStore {
  constructor({ root, activeConfigFile = null, bundledDir = '', bundledStateFile = null, logger = console } = {}) {
    this.root = path.resolve(root);
    this.activeConfigFile = activeConfigFile
      ? path.resolve(activeConfigFile)
      : path.join(this.root, '_active.json');
    this.bundledDir = bundledDir ? path.resolve(bundledDir) : '';
    this.bundledStateFile = bundledStateFile
      ? path.resolve(bundledStateFile)
      : path.join(path.dirname(this.activeConfigFile), 'bundled-icons.json');
    this.logger = logger;
  }

  async initialize() {
    await mkdir(this.root, { recursive: true });
    await this.seedBundledMissing();
    return this;
  }

  /**
   * 若存在官方随包附带的 bundledIconsDir，首次启动自动释放缺失的图标包；用户手动移除后不回流。
   */
  async seedBundledMissing() {
    if (!this.bundledDir) return { seeded: [], skipped: [] };
    let dirInfo;
    try {
      dirInfo = await lstat(this.bundledDir);
    } catch (error) {
      if (error?.code === 'ENOENT') return { seeded: [], skipped: [] };
      return { seeded: [], skipped: [] };
    }
    if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) return { seeded: [], skipped: [] };

    const state = await readJsonSafe(this.bundledStateFile, { schemaVersion: 1, packs: {} });
    const tracked = isPlainObject(state?.packs) ? { ...state.packs } : {};
    const entries = await readdir(this.bundledDir, { withFileTypes: true }).catch(() => []);
    const seeded = [];
    const skipped = [];
    let dirty = false;

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !isValidPackId(entry.name)) continue;
      if (Object.hasOwn(tracked, entry.name)) {
        skipped.push(entry.name);
        continue;
      }
      const srcDir = path.join(this.bundledDir, entry.name);
      const manifestRaw = await readJsonSafe(path.join(srcDir, 'manifest.json'), null);
      const validated = validateIconPackManifest(manifestRaw);
      if (!validated.ok || validated.pack.packId !== entry.name) {
        this.logger?.warn?.(`[RPGmap] skipping invalid bundled icon pack: ${entry.name}`);
        continue;
      }
      const dstDir = path.join(this.root, entry.name);
      const exists = await lstat(dstDir).then(() => true).catch(() => false);
      if (!exists) {
        await cp(srcDir, dstDir, { recursive: true, dereference: false });
        seeded.push(entry.name);
      } else {
        skipped.push(entry.name);
      }
      tracked[entry.name] = {
        packId: validated.pack.packId,
        version: validated.pack.version,
        seededAt: new Date().toISOString(),
      };
      dirty = true;
    }

    if (dirty) {
      await mkdir(path.dirname(this.bundledStateFile), { recursive: true });
      await writeFile(this.bundledStateFile, JSON.stringify({ schemaVersion: 1, packs: tracked }, null, 2), 'utf8');
    }
    return { seeded, skipped };
  }

  async listPacks() {
    await mkdir(this.root, { recursive: true });
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => []);
    const packs = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isValidPackId(entry.name)) continue;
      const manifestPath = path.join(this.root, entry.name, 'manifest.json');
      try {
        const raw = JSON.parse(await readFile(manifestPath, 'utf8'));
        const validated = validateIconPackManifest(raw);
        if (!validated.ok || validated.pack.packId !== entry.name) continue;
        packs.push({
          ...validated.pack,
          assetBaseUrl: `/api/icon-packs/${encodeURIComponent(validated.pack.packId)}/`,
        });
      } catch {
        // Ignore broken or incomplete icon pack directories
      }
    }
    packs.sort((a, b) => a.packId.localeCompare(b.packId));
    return packs;
  }

  async getActivePackIds() {
    const raw = await readJsonSafe(this.activeConfigFile, null);
    if (!isPlainObject(raw) || !Array.isArray(raw.activePackIds)) return [];
    return [...new Set(raw.activePackIds.map(id => String(id || '').trim()).filter(isValidPackId))];
  }

  async setActivePackIds(packIds = []) {
    if (!Array.isArray(packIds)) {
      throw Object.assign(new Error('activePackIds 必须是数组'), { code: 'invalid_active_packs', status: 400 });
    }
    const clean = [];
    for (const rawId of packIds) {
      const id = String(rawId || '').trim();
      if (!id) continue;
      if (!isValidPackId(id)) {
        throw Object.assign(new Error(`无效的图标包 ID：${id}`), { code: 'invalid_pack_id', status: 400 });
      }
      if (!clean.includes(id)) clean.push(id);
    }
    await mkdir(path.dirname(this.activeConfigFile), { recursive: true });
    await writeFile(
      this.activeConfigFile,
      JSON.stringify({ schemaVersion: 1, activePackIds: clean, updatedAt: new Date().toISOString() }, null, 2),
      'utf8',
    );
    return clean;
  }

  async readAsset(packId, rawAssetPath, { rangeHeader = null } = {}) {
    return readPackAsset({
      root: this.root,
      packId,
      rawAssetPath,
      allowedExtensions: ALLOWED_ICON_EXTENSIONS,
      maxBytesForExt: () => MAX_ICON_FILE_BYTES,
      validateContent: (buf, sanitized) => (sanitized.ext === '.svg' ? validateSvgSafety(buf) : { ok: true }),
      rangeHeader,
      label: '图标包',
    });
  }
}

export function createIconPackStore({
  directory,
  activeConfigFile = null,
  bundledDir = '',
  bundledStateFile = null,
  authenticate,
  readBody,
  logger = console,
} = {}) {
  const store = new IconPackStore({
    root: directory || resolveDefaultIconPacksDir(),
    activeConfigFile,
    bundledDir,
    bundledStateFile,
    logger,
  });

  async function handle(req, res, sendJson) {
    const rawPathname = String(req.url || '/').split('?')[0];
    if (rawPathname !== '/api/icon-packs' && !rawPathname.startsWith('/api/icon-packs/')) {
      return false;
    }

    const method = String(req.method || 'GET').toUpperCase();
    if (rawPathname === '/api/icon-packs' || rawPathname === '/api/icon-packs/') {
      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(res, 405, { error: 'method_not_allowed' });
        return true;
      }
      const [packs, activePackIds] = await Promise.all([store.listPacks(), store.getActivePackIds()]);
      sendJson(res, 200, { packs, activePackIds });
      return true;
    }

    if (rawPathname === '/api/icon-packs/active') {
      if (method === 'GET' || method === 'HEAD') {
        const activePackIds = await store.getActivePackIds();
        sendJson(res, 200, { activePackIds });
        return true;
      }
      if (method !== 'PUT') {
        sendJson(res, 405, { error: 'method_not_allowed' });
        return true;
      }
      if (typeof authenticate === 'function' && !authenticate(req)) {
        sendJson(res, 403, { error: 'icon_pack_config_forbidden', message: '仅 GM 或本机宿主可切换启用的图标主题包' });
        return true;
      }
      try {
        const rawBuf = typeof readBody === 'function' ? await readBody(req, 64 * 1024) : Buffer.alloc(0);
        const payload = JSON.parse(rawBuf.toString('utf8') || '{}');
        const activePackIds = await store.setActivePackIds(payload?.activePackIds ?? []);
        sendJson(res, 200, { ok: true, activePackIds });
      } catch (err) {
        sendJson(res, err?.status || 400, { error: err?.code || 'invalid_active_packs', message: err?.message || '更新启用图标包失败' });
      }
      return true;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }

    const rest = rawPathname.slice('/api/icon-packs/'.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx <= 0) {
      sendJson(res, 400, { error: 'invalid_asset_path', message: '缺少资源相对路径' });
      return true;
    }
    const rawPackId = rest.slice(0, slashIdx);
    const rawAssetPath = rest.slice(slashIdx + 1);
    let packId;
    try {
      packId = decodeURIComponent(rawPackId);
    } catch {
      sendJson(res, 400, { error: 'invalid_pack_id', message: '无效的图标包 ID 编码' });
      return true;
    }

    const result = await store.readAsset(packId, rawAssetPath, { rangeHeader: req.headers?.range });
    if (!result.ok) {
      sendJson(res, result.status || 400, { error: result.code || 'asset_error', message: result.error });
      return true;
    }

    sendAssetResponse(req, res, result, { method });
    return true;
  }

  return {
    directory: store.root,
    activeConfigFile: store.activeConfigFile,
    initialize: () => store.initialize(),
    listPacks: () => store.listPacks(),
    getActivePackIds: () => store.getActivePackIds(),
    setActivePackIds: ids => store.setActivePackIds(ids),
    readAsset: (packId, assetPath, opts) => store.readAsset(packId, assetPath, opts),
    seedBundledMissing: () => store.seedBundledMissing(),
    handle,
  };
}
