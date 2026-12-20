import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  isValidPackId,
  readPackAsset,
  sanitizeRelativeAssetPath as sanitizeSharedAssetPath,
  sendAssetResponse,
  validateSvgSafety,
} from './asset-pack-store.mjs';

export const MAX_AURA_FILE_BYTES = 512 * 1024;
const ALLOWED_AURA_EXTENSIONS = new Map([
  ['.webp', 'image/webp'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
]);

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export { isValidPackId, validateSvgSafety };

export function sanitizeRelativeAuraPath(rawPath) {
  return sanitizeSharedAssetPath(rawPath, ALLOWED_AURA_EXTENSIONS);
}

export function resolveDefaultAuraPacksDir(env = process.env) {
  if (env?.RPGMAP_AURA_PACKS_DIR) return path.resolve(String(env.RPGMAP_AURA_PACKS_DIR));
  if (env?.RPGMAP_DATA_DIR) return path.join(path.resolve(String(env.RPGMAP_DATA_DIR)), 'aura-packs');
  if (env?.LOCALAPPDATA) return path.join(String(env.LOCALAPPDATA), 'RPGmap', 'UserData', 'aura-packs');
  return path.resolve(process.cwd(), 'data', 'aura-packs');
}

export function validateAuraPackManifest(manifest) {
  if (!isPlainObject(manifest)) {
    return { ok: false, code: 'invalid_manifest', error: 'manifest.json 顶层必须是对象' };
  }
  if (Number(manifest.schemaVersion) !== 1) {
    return { ok: false, code: 'invalid_schema_version', error: 'aura-pack manifest.schemaVersion 必须为 1' };
  }
  if (manifest.kind !== 'aura-pack') {
    return { ok: false, code: 'invalid_pack_kind', error: 'aura-pack manifest.kind 必须为 "aura-pack"' };
  }
  const packId = String(manifest.packId || '').trim();
  if (!isValidPackId(packId)) {
    return { ok: false, code: 'invalid_pack_id', error: 'manifest.packId 格式无效' };
  }
  const name = String(manifest.name || '').trim();
  if (!name) return { ok: false, code: 'missing_name', error: 'manifest.name 不能为空' };
  const auras = [];
  if (Array.isArray(manifest.auras)) {
    for (let i = 0; i < manifest.auras.length; i += 1) {
      const item = manifest.auras[i];
      if (!isPlainObject(item)) continue;
      let file = '';
      if (item.file) {
        const check = sanitizeRelativeAuraPath(item.file);
        if (!check.ok || check.ext === '.json') {
          return { ok: false, code: 'invalid_asset_path', error: `auras[${i}].file 路径无效` };
        }
        file = check.normalized;
      }
      auras.push({
        id: String(item.id || `aura-${i + 1}`).trim(),
        name: String(item.name || item.id || `光环 ${i + 1}`).trim(),
        ...(file ? { file } : {}),
        color: typeof item.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(item.color.trim())
          ? item.color.trim() : '#f59e0b',
        radiusMeters: Math.max(0.5, Number(item.radiusMeters) || 3),
        pulse: ['calm', 'pulse', 'rotate', 'wave'].includes(String(item.pulse || '')) ? String(item.pulse) : 'pulse',
      });
    }
  }
  return {
    ok: true,
    pack: {
      schemaVersion: 1,
      kind: 'aura-pack',
      packId,
      name,
      version: String(manifest.version || '1.0.0').trim(),
      description: String(manifest.description || '').trim(),
      auras,
    },
  };
}

export class AuraPackStore {
  constructor({ root } = {}) {
    this.root = path.resolve(root);
  }

  async initialize() {
    await mkdir(this.root, { recursive: true }).catch(() => {});
  }

  async listPacks() {
    let entries = [];
    try {
      entries = await readdir(this.root, { withFileTypes: true });
    } catch {
      return [];
    }
    const packs = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isValidPackId(entry.name)) continue;
      const manifestPath = path.join(this.root, entry.name, 'manifest.json');
      try {
        const raw = JSON.parse(await readFile(manifestPath, 'utf8'));
        const check = validateAuraPackManifest(raw);
        if (!check.ok || check.pack.packId !== entry.name) continue;
        packs.push({ ...check.pack, assetBaseUrl: `/api/aura-packs/${encodeURIComponent(entry.name)}` });
      } catch {
        // skip invalid or missing manifests
      }
    }
    return packs.sort((a, b) => a.packId.localeCompare(b.packId));
  }

  async readAsset(packId, rawAssetPath, { rangeHeader = null } = {}) {
    return readPackAsset({
      root: this.root,
      packId,
      rawAssetPath,
      allowedExtensions: ALLOWED_AURA_EXTENSIONS,
      maxBytesForExt: () => MAX_AURA_FILE_BYTES,
      validateContent: (buffer, sanitized) => (sanitized.ext === '.svg' ? validateSvgSafety(buffer) : { ok: true }),
      rangeHeader,
      label: '光环包',
    });
  }
}

export function createAuraPackStore({ directory = resolveDefaultAuraPacksDir() } = {}) {
  const store = new AuraPackStore({ root: directory });
  return {
    root: store.root,
    store,
    initialize: () => store.initialize(),
    listPacks: () => store.listPacks(),
    async handleRequest(req, res, url) {
      const pathname = url?.pathname || '/';
      if (pathname === '/api/aura-packs' && req.method === 'GET') {
        const packs = await store.listPacks();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, packs }));
        return true;
      }
      const match = /^\/api\/aura-packs\/([^/]+)\/(.+)$/.exec(pathname);
      if (!match || !['GET', 'HEAD'].includes(req.method)) return false;
      const packId = decodeURIComponent(match[1]);
      const assetPath = match[2];
      const result = await store.readAsset(packId, assetPath, { rangeHeader: req.headers?.range || null });
      if (!result.ok) {
        res.writeHead(result.status || 400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, code: result.code, error: result.error }));
        return true;
      }
      sendAssetResponse(req, res, result);
      return true;
    },
  };
}
