import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  isValidPackId,
  readPackAsset,
  sanitizeRelativeAssetPath as sanitizeSharedAssetPath,
  sendAssetResponse,
} from './asset-pack-store.mjs';

export const MAX_AUDIO_FILE_BYTES = 32 * 1024 * 1024;
const ALLOWED_AUDIO_EXTENSIONS = new Map([
  ['.mp3', 'audio/mpeg'],
  ['.ogg', 'audio/ogg'],
  ['.wav', 'audio/wav'],
  ['.m4a', 'audio/mp4'],
  ['.webm', 'audio/webm'],
  ['.json', 'application/json; charset=utf-8'],
]);

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export { isValidPackId };

export function sanitizeRelativeAudioPath(rawPath) {
  return sanitizeSharedAssetPath(rawPath, ALLOWED_AUDIO_EXTENSIONS);
}

export function resolveDefaultAudioPacksDir(env = process.env) {
  if (env?.RPGMAP_AUDIO_PACKS_DIR) return path.resolve(String(env.RPGMAP_AUDIO_PACKS_DIR));
  if (env?.RPGMAP_DATA_DIR) return path.join(path.resolve(String(env.RPGMAP_DATA_DIR)), 'audio-packs');
  if (env?.LOCALAPPDATA) return path.join(String(env.LOCALAPPDATA), 'RPGmap', 'UserData', 'audio-packs');
  return path.resolve(process.cwd(), 'data', 'audio-packs');
}

export function validateAudioPackManifest(manifest) {
  if (!isPlainObject(manifest)) {
    return { ok: false, code: 'invalid_manifest', error: 'manifest.json 顶层必须是对象' };
  }
  if (Number(manifest.schemaVersion) !== 1) {
    return { ok: false, code: 'invalid_schema_version', error: 'audio-pack manifest.schemaVersion 必须为 1' };
  }
  if (manifest.kind !== 'audio-pack') {
    return { ok: false, code: 'invalid_pack_kind', error: 'audio-pack manifest.kind 必须为 "audio-pack"' };
  }
  const packId = String(manifest.packId || '').trim();
  if (!isValidPackId(packId)) {
    return { ok: false, code: 'invalid_pack_id', error: 'manifest.packId 格式无效' };
  }
  const name = String(manifest.name || '').trim();
  if (!name) return { ok: false, code: 'missing_name', error: 'manifest.name 不能为空' };

  const tracks = [];
  if (Array.isArray(manifest.tracks)) {
    for (let i = 0; i < manifest.tracks.length; i += 1) {
      const item = manifest.tracks[i];
      if (!isPlainObject(item)) continue;
      const check = sanitizeRelativeAudioPath(item.file);
      if (!check.ok || check.ext === '.json') {
        return { ok: false, code: 'invalid_asset_path', error: `tracks[${i}].file 路径无效` };
      }
      tracks.push({
        id: String(item.id || `${packId}:${check.normalized}`).trim(),
        title: String(item.title || item.name || check.normalized).trim(),
        file: check.normalized,
        category: String(item.category || 'bgm').trim(),
        loop: item.loop !== false,
        ...(Number.isFinite(Number(item.durationSec)) ? { durationSec: Math.max(0, Number(item.durationSec)) } : {}),
      });
    }
  }

  return {
    ok: true,
    pack: {
      schemaVersion: 1,
      kind: 'audio-pack',
      packId,
      name,
      version: String(manifest.version || '1.0.0').trim(),
      description: String(manifest.description || '').trim(),
      tracks,
    },
  };
}

export class AudioPackStore {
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
        const check = validateAudioPackManifest(raw);
        if (!check.ok || check.pack.packId !== entry.name) continue;
        packs.push({
          ...check.pack,
          assetBaseUrl: `/api/audio-packs/${encodeURIComponent(entry.name)}`,
          tracks: check.pack.tracks.map(t => ({
            ...t,
            url: `/api/audio-packs/${encodeURIComponent(entry.name)}/${t.file}`,
          })),
        });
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
      allowedExtensions: ALLOWED_AUDIO_EXTENSIONS,
      maxBytesForExt: () => MAX_AUDIO_FILE_BYTES,
      rangeHeader,
      label: '音频包',
    });
  }
}

export function createAudioPackStore({ directory = resolveDefaultAudioPacksDir() } = {}) {
  const store = new AudioPackStore({ root: directory });
  return {
    root: store.root,
    store,
    initialize: () => store.initialize(),
    listPacks: () => store.listPacks(),
    async handleRequest(req, res, url) {
      const pathname = url?.pathname || '/';
      if (pathname === '/api/audio-packs' && req.method === 'GET') {
        const packs = await store.listPacks();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, packs }));
        return true;
      }
      const match = /^\/api\/audio-packs\/([^/]+)\/(.+)$/.exec(pathname);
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
