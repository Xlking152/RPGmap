import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  isValidPackId,
  readPackAsset,
  sanitizeRelativeAssetPath as sanitizeSharedAssetPath,
  sendAssetResponse,
} from './asset-pack-store.mjs';

export const MAX_GLB_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_TEXTURE_FILE_BYTES = 4 * 1024 * 1024;
const VALID_COLLIDERS = new Set(['convex', 'box']);
const ALLOWED_ASSET_EXTENSIONS = new Map([
  ['.glb', 'model/gltf-binary'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.json', 'application/json; charset=utf-8'],
]);

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isValidVec3(v) {
  if (!Array.isArray(v) || v.length !== 3) return false;
  const nums = v.map(Number);
  if (nums.some(n => !Number.isFinite(n))) return false;
  const lenSq = nums[0] * nums[0] + nums[1] * nums[1] + nums[2] * nums[2];
  return lenSq > 1e-8;
}

export { isValidPackId };

/**
 * 严格校验相对资源路径：复用通用 asset-pack-store 校验，仅放行骰子包扩展名。
 */
export function sanitizeRelativeAssetPath(rawPath) {
  const result = sanitizeSharedAssetPath(rawPath, ALLOWED_ASSET_EXTENSIONS);
  if (!result.ok && result.code === 'unsupported_asset_type') {
    return {
      ...result,
      error: `不支持的骰子包资源类型：${path.extname(String(rawPath || '')).toLowerCase() || '(无扩展名)'}`,
    };
  }
  return result;
}

function validateModelSpec(model, label) {
  if (!isPlainObject(model)) return `${label} 必须是对象`;
  const fileCheck = sanitizeRelativeAssetPath(model.file);
  if (!fileCheck.ok || fileCheck.ext !== '.glb') {
    return `${label}.file 必须是安全的相对 .glb 路径（${fileCheck.error || '扩展名须为 .glb'}）`;
  }
  const scale = Number(model.scale ?? 1);
  if (!Number.isFinite(scale) || scale <= 0 || scale > 20) {
    return `${label}.scale 必须是 (0, 20] 范围内的有限正数`;
  }
  const collider = String(model.collider || '');
  if (!VALID_COLLIDERS.has(collider)) {
    return `${label}.collider 必须是 'convex' 或 'box'`;
  }
  if (!isPlainObject(model.faceNormals) || !Object.keys(model.faceNormals).length) {
    return `${label}.faceNormals 必须是非空对象（映射面标签到三维法线向量）`;
  }
  for (const [faceKey, vec] of Object.entries(model.faceNormals)) {
    if (!isValidVec3(vec)) {
      return `${label}.faceNormals["${faceKey}"] 必须是非零三维向量 [x, y, z]`;
    }
  }
  return null;
}

export function validateDicePackManifest(manifest) {
  if (!isPlainObject(manifest)) {
    return { ok: false, code: 'invalid_manifest', error: 'manifest.json 顶层必须是对象' };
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
  if (!Array.isArray(manifest.presets) || !manifest.presets.length) {
    return { ok: false, code: 'missing_presets', error: 'manifest.presets 必须是非空数组' };
  }

  for (let i = 0; i < manifest.presets.length; i += 1) {
    const preset = manifest.presets[i];
    if (!isPlainObject(preset)) {
      return { ok: false, code: 'invalid_preset', error: `presets[${i}] 必须是对象` };
    }
    if (!String(preset.id || '').trim() || !String(preset.name || '').trim()) {
      return { ok: false, code: 'invalid_preset', error: `presets[${i}] 缺少 id 或 name` };
    }
    if (!isPlainObject(preset.proceduralFallback)) {
      return { ok: false, code: 'missing_procedural_fallback', error: `presets[${i}] 缺少必填字段 proceduralFallback` };
    }
    const models = preset.models;
    if (!isPlainObject(models) || !Object.keys(models).length) {
      return { ok: false, code: 'missing_models', error: `presets[${i}].models 必须是非空对象（按骰型映射 .glb 配置）` };
    }
    for (const [dieType, modelSpec] of Object.entries(models)) {
      const err = validateModelSpec(modelSpec, `presets[${i}].models.${dieType}`);
      if (err) return { ok: false, code: 'invalid_model_spec', error: err };
    }
  }

  return {
    ok: true,
    pack: {
      packId,
      name,
      version,
      description: String(manifest.description || '').trim(),
      presets: manifest.presets,
    },
  };
}

export class DicePackStore {
  constructor({ root }) {
    this.root = path.resolve(root);
  }

  async initialize() {
    await mkdir(this.root, { recursive: true });
    return this;
  }

  packDirectory(packId) {
    if (!isValidPackId(packId)) {
      throw Object.assign(new Error('Invalid dice pack id'), { code: 'invalid_pack_id', status: 400 });
    }
    return path.join(this.root, packId);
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
        const validated = validateDicePackManifest(raw);
        if (!validated.ok || validated.pack.packId !== entry.name) continue;
        packs.push({
          ...validated.pack,
          assetBaseUrl: `/api/dice-packs/${encodeURIComponent(validated.pack.packId)}/`,
        });
      } catch {
        // Ignore broken or incomplete pack directories
      }
    }
    packs.sort((a, b) => a.packId.localeCompare(b.packId));
    return packs;
  }

  async readAsset(packId, rawAssetPath) {
    return readPackAsset({
      root: this.root,
      packId,
      rawAssetPath,
      allowedExtensions: ALLOWED_ASSET_EXTENSIONS,
      maxBytesForExt: ext => (ext === '.glb' ? MAX_GLB_FILE_BYTES : MAX_TEXTURE_FILE_BYTES),
      label: '骰子包',
    });
  }

  async installPack({ manifest, files = {} }) {
    const validated = validateDicePackManifest(manifest);
    if (!validated.ok) {
      throw Object.assign(new Error(validated.error), { code: validated.code, status: 400 });
    }
    const { pack } = validated;
    const packDir = this.packDirectory(pack.packId);
    await mkdir(packDir, { recursive: true });

    const writtenFiles = [];
    for (const [relPath, rawContent] of Object.entries(files || {})) {
      const check = sanitizeRelativeAssetPath(relPath);
      if (!check.ok) {
        throw Object.assign(new Error(check.error), { code: check.code, status: 400 });
      }
      const buf = Buffer.isBuffer(rawContent)
        ? rawContent
        : (rawContent instanceof Uint8Array
          ? Buffer.from(rawContent)
          : Buffer.from(String(rawContent || ''), 'base64'));
      const limit = check.ext === '.glb' ? MAX_GLB_FILE_BYTES : MAX_TEXTURE_FILE_BYTES;
      if (buf.byteLength > limit) {
        throw Object.assign(new Error(`${check.normalized} 体积超出 ${limit} 字节限制`), { code: 'asset_too_large', status: 413 });
      }
      const target = path.resolve(packDir, check.normalized);
      if (!target.startsWith(`${path.resolve(packDir)}${path.sep}`)) {
        throw Object.assign(new Error('非法文件路径'), { code: 'path_traversal_blocked', status: 400 });
      }
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, buf);
      writtenFiles.push(check.normalized);
    }

    await writeFile(path.join(packDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    return {
      ...pack,
      writtenFiles,
      assetBaseUrl: `/api/dice-packs/${encodeURIComponent(pack.packId)}/`,
    };
  }
}

export function resolveDefaultDicePacksDir(env = process.env) {
  if (env?.RPGMAP_DICE_PACKS_DIR) return path.resolve(String(env.RPGMAP_DICE_PACKS_DIR));
  if (env?.RPGMAP_DATA_DIR) return path.join(path.resolve(String(env.RPGMAP_DATA_DIR)), 'dice-packs');
  if (env?.LOCALAPPDATA) return path.join(String(env.LOCALAPPDATA), 'RPGmap', 'UserData', 'dice-packs');
  return path.resolve(process.cwd(), 'data', 'dice-packs');
}

export function createDicePackStore({ directory, authenticate, readBody } = {}) {
  const store = new DicePackStore({ root: directory || resolveDefaultDicePacksDir() });

  async function handle(req, res, sendJson) {
    const rawPathname = String(req.url || '/').split('?')[0];
    if (rawPathname !== '/api/dice-packs' && !rawPathname.startsWith('/api/dice-packs/')) {
      return false;
    }

    const method = String(req.method || 'GET').toUpperCase();
    if (rawPathname === '/api/dice-packs' || rawPathname === '/api/dice-packs/') {
      if (method === 'GET' || method === 'HEAD') {
        const packs = await store.listPacks();
        sendJson(res, 200, { packs });
        return true;
      }
      if (method === 'POST') {
        const auth = typeof authenticate === 'function' ? authenticate(req) : null;
        if (!auth) {
          sendJson(res, 403, { error: 'dice_pack_import_forbidden', message: '仅 GM 或本机宿主可导入骰子模型包' });
          return true;
        }
        try {
          const rawBuf = typeof readBody === 'function' ? await readBody(req, 16 * 1024 * 1024) : Buffer.alloc(0);
          const payload = JSON.parse(rawBuf.toString('utf8') || '{}');
          const installed = await store.installPack(payload);
          sendJson(res, 201, { ok: true, pack: installed });
        } catch (err) {
          sendJson(res, err?.status || 400, { error: err?.code || 'invalid_dice_pack', message: err?.message || '骰子包校验失败' });
        }
        return true;
      }
      sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }

    if (rawPathname === '/api/dice-packs/import') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'method_not_allowed' });
        return true;
      }
      const auth = typeof authenticate === 'function' ? authenticate(req) : null;
      if (!auth) {
        sendJson(res, 403, { error: 'dice_pack_import_forbidden', message: '仅 GM 或本机宿主可导入骰子模型包' });
        return true;
      }
      try {
        const rawBuf = typeof readBody === 'function' ? await readBody(req, 16 * 1024 * 1024) : Buffer.alloc(0);
        const payload = JSON.parse(rawBuf.toString('utf8') || '{}');
        const installed = await store.installPack(payload);
        sendJson(res, 201, { ok: true, pack: installed });
      } catch (err) {
        sendJson(res, err?.status || 400, { error: err?.code || 'invalid_dice_pack', message: err?.message || '骰子包校验失败' });
      }
      return true;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }

    const rest = rawPathname.slice('/api/dice-packs/'.length);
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
      sendJson(res, 400, { error: 'invalid_pack_id', message: '无效的骰子包 ID 编码' });
      return true;
    }

    const result = await store.readAsset(packId, rawAssetPath);
    if (!result.ok) {
      sendJson(res, result.status || 400, { error: result.code || 'asset_error', message: result.error });
      return true;
    }

    sendAssetResponse(req, res, result, { method });
    return true;
  }

  return {
    directory: store.root,
    initialize: () => store.initialize(),
    listPacks: () => store.listPacks(),
    readAsset: (packId, assetPath) => store.readAsset(packId, assetPath),
    installPack: payload => store.installPack(payload),
    handle,
  };
}
