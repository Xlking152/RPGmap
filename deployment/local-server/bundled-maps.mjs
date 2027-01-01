import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { inspectAnyMapArchive } from './package-store.mjs';
import { writeManagedJson } from './managed-worlds.mjs';

const STATE_SCHEMA_VERSION = 1;
const mapKey = (id, version) => `${id === 'lanzhou-region-demo' ? 'lanzhou-region' : id}@${version}`;

function fail(code, message = code) {
  throw Object.assign(new Error(message), { code });
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function readBundledState(stateFile) {
  let raw;
  try {
    raw = await readFile(stateFile, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { schemaVersion: STATE_SCHEMA_VERSION, maps: {} };
    throw error;
  }
  const parsed = JSON.parse(raw);
  if (!isPlainObject(parsed) || parsed.schemaVersion !== STATE_SCHEMA_VERSION || !isPlainObject(parsed.maps)) {
    fail('bundled_content_state_invalid', '内置内容记录文件格式无效。');
  }
  return { schemaVersion: STATE_SCHEMA_VERSION, maps: { ...parsed.maps } };
}

async function scanBundledMaps(bundledDir) {
  if (!bundledDir) return [];
  const resolved = path.resolve(bundledDir);
  let info;
  try {
    info = await lstat(resolved);
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) return [];
  const entries = (await readdir(resolved, { withFileTypes: true }))
    .filter(entry => entry.name.endsWith('.rpgmap'))
    .sort((left, right) => left.name.localeCompare(right.name));
  const found = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    const fullPath = path.join(resolved, entry.name);
    const bytes = await readFile(fullPath);
    const { inspected } = inspectAnyMapArchive(bytes);
    const id = inspected.manifest.id;
    const version = inspected.manifest.version;
    found.push({
      id,
      version,
      title: inspected.manifest.title || id,
      name: inspected.data?.name || inspected.manifest.title || id,
      fingerprint: inspected.fingerprint,
      ...(inspected.manifest.appearanceSource && {replaces:inspected.manifest.appearanceSource}),
      filename: entry.name,
      filePath: fullPath,
    });
  }
  return found;
}

/**
 * 管理安装包自带的参考地图：首次启动自动 seed、卸载后不回流、支持按需一键重装。
 */
export function createBundledMapManager({ bundledDir = '', expected, stateFile, mapPackages, logger = console } = {}) {
  if (!stateFile) throw new TypeError('createBundledMapManager requires stateFile');
  if (!mapPackages) throw new TypeError('createBundledMapManager requires mapPackages');
  const resolvedDir = bundledDir ? path.resolve(bundledDir) : '';
  const resolvedStateFile = path.resolve(stateFile);
  let cachedBundled = null;

  async function loadBundled() {
    if (cachedBundled === null) {
      const actual=await scanBundledMaps(resolvedDir);
      if(expected!==undefined && (!Array.isArray(expected) || !expected.length ||
        actual.length!==expected.length || new Set(expected.map(e=>e.id)).size!==expected.length ||
        !expected.every(item=>actual.some(row=>['id','version','fingerprint','filename'].every(key=>row[key]===item[key])))))
        fail('bundled_content_mismatch','内置地图缺失、版本或指纹不符，请修复安装。');
      cachedBundled=actual;
    }
    return cachedBundled;
  }

  async function seedMissing() {
    const bundled = await loadBundled();
    if (!bundled.length) return { seeded: [], recorded: [], skipped: [], conflicts: [] };
    const state = await readBundledState(resolvedStateFile);
    const installedByKey = new Map(mapPackages.list().map(item => [mapKey(item.id, item.version), item]));
    const damaged = new Set((mapPackages.unavailable?.() || []).map(item => mapKey(item.id, item.version)));
    const seeded = [], recorded = [], skipped = [], conflicts = [];
    let dirty = false;
    const now = new Date().toISOString();
    for (const item of bundled) {
      const key = mapKey(item.id, item.version);
      if (Object.hasOwn(state.maps, key) || damaged.has(key)) {
        skipped.push(key);
        continue;
      }
      const existing = installedByKey.get(key);
      if (existing) {
        if (existing.fingerprint !== item.fingerprint) {
          logger?.warn?.(`[RPGmap] skipping bundled map seed due to fingerprint conflict: ${key}`);
          conflicts.push({ id: item.id, version: item.version, fingerprint: item.fingerprint, existingFingerprint: existing.fingerprint });
          continue;
        }
        state.maps[key] = {
          id: item.id,
          version: item.version,
          fingerprint: item.fingerprint,
          filename: item.filename,
          seededAt: now,
          source: 'preexisting',
        };
        recorded.push(key);
        dirty = true;
        continue;
      }
      const bytes = await readFile(item.filePath);
      await mapPackages.install(bytes);
      state.maps[key] = {
        id: item.id,
        version: item.version,
        fingerprint: item.fingerprint,
        filename: item.filename,
        seededAt: now,
        source: 'bundled-seed',
      };
      seeded.push(key);
      dirty = true;
    }
    if (dirty) await writeManagedJson(resolvedStateFile, state);
    return { seeded, recorded, skipped, conflicts };
  }

  async function listStatus() {
    const bundled = await loadBundled();
    if (!bundled.length) return [];
    const installedByKey = new Map(mapPackages.list().map(item => [mapKey(item.id, item.version), item]));
    const damaged = new Map((mapPackages.unavailable?.() || []).map(item => [mapKey(item.id, item.version), item]));
    return bundled.map(({ filePath: _filePath, ...item }) => {
      const existing = installedByKey.get(mapKey(item.id, item.version));
      const broken = damaged.get(mapKey(item.id, item.version));
      return {
        ...item,
        installed: Boolean(existing && existing.fingerprint === item.fingerprint),
        conflict: Boolean((existing || broken) && (existing || broken).fingerprint !== item.fingerprint),
      };
    });
  }

  async function restore(input = {}) {
    const bundled = await loadBundled();
    if (!bundled.length) fail('bundled_map_not_found', '当前程序未携带内置地图。');
    const hasId = input?.id !== undefined && input?.id !== null && input?.id !== '';
    const hasVersion = input?.version !== undefined && input?.version !== null && input?.version !== '';
    if (hasId !== hasVersion) fail('invalid_bundled_map_reference', '指定内置地图时必须同时提供 id 和 version。');
    let targets;
    if (hasId) {
      const target = bundled.find(item => item.id === String(input.id) && item.version === String(input.version));
      if (!target) fail('bundled_map_not_found', `未找到内置地图：${input.id}@${input.version}`);
      targets = [target];
    } else {
      const installedByKey = new Map(mapPackages.list().map(item => [mapKey(item.id, item.version), item]));
      targets = bundled.filter(item => {
        const existing = installedByKey.get(mapKey(item.id, item.version));
        return !existing || existing.fingerprint !== item.fingerprint;
      });
    }
    const state = await readBundledState(resolvedStateFile);
    const restored = [];
    let dirty = false;
    const now = new Date().toISOString();
    for (const item of targets) {
      const bytes = await readFile(item.filePath);
      const installed = await mapPackages.install(bytes, { repair: true });
      restored.push(installed);
      const key = mapKey(item.id, item.version);
      if (!Object.hasOwn(state.maps, key)) {
        state.maps[key] = {
          id: item.id,
          version: item.version,
          fingerprint: item.fingerprint,
          filename: item.filename,
          seededAt: now,
          restoredAt: now,
          source: 'bundled-restore',
        };
      } else {
        state.maps[key] = { ...state.maps[key], restoredAt: now };
      }
      dirty = true;
    }
    if (dirty) await writeManagedJson(resolvedStateFile, state);
    return { restored, bundledMaps: await listStatus() };
  }

  // Never redirect a stored map reference. Only the exact installed bundle
  // may supply newer artwork, even if a local edit occupies its version.
  function artworkFor(map) {
    const next = cachedBundled?.find(row => row.id === map.id && row.replaces &&
      row.replaces === (map.manifest?.appearanceSource || map.fingerprint));
    if (!next || next.fingerprint === map.fingerprint) return null;
    try {
      const installed = mapPackages.get({id:next.id, version:next.version});
      return installed.fingerprint === next.fingerprint ? installed : null;
    } catch { return null; }
  }

  return { seedMissing, listStatus, restore, artworkFor };
}
