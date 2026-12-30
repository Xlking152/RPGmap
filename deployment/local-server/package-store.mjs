import { mkdir, readdir, readFile, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  registerRegionBundleScenes,
  inspectMapArchive,
  inspectRegionBundleArchive,
  isRegionBundleManifest,
  readMapArchiveFiles,
  rewriteMapArchiveResources,
  validateMapArchivePath,
  mapFileHash,
  packageFingerprintFromHashes,
} from '../../src/packages/map-archive.js';
import { prepareMapPackage } from '../../src/map-package/contract.js';
import { rememberSceneSource } from './scene-inheritance.mjs';
import { rememberStairSources } from './stair-sources.mjs';

function error(message, code, details = undefined) {
  const failure = new Error(message); failure.code = code;
  if (details !== undefined) failure.details = details;
  return failure;
}
function reference(value) {
  const id = value?.id ?? value?.mapId, version = value?.version ?? value?.mapVersion;
  if (!id || !version || typeof id !== 'string' || typeof version !== 'string'
    || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(version)) {
    throw error('Map reference requires an exact id and version', 'map_package_reference_missing');
  }
  validateMapArchivePath(id); validateMapArchivePath(version);
  return { id, version };
}
const canonicalMapId = id => id === 'lanzhou-region-demo' ? 'lanzhou-region' : id;
const key = ref => JSON.stringify([canonicalMapId(ref.id), ref.version]);
function freeze(value, seen = new WeakSet()) {
  if (value && typeof value === 'object' && !seen.has(value)) {
    seen.add(value); Object.values(value).forEach(child => freeze(child, seen)); Object.freeze(value);
  }
  return value;
}
function within(directory, file) {
  const relative = path.relative(directory, file);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw error('Package path escapes its directory', 'map_archive_path_invalid');
  }
  return file;
}
export function inspectAnyMapArchive(bytes) {
  const rawFiles = readMapArchiveFiles(bytes, {
    validateFile(p) {
      if (['manifest.json', 'map.json', 'map.svg', 'README.md', 'preview.webp'].includes(p)) return;
      if (/^scenes\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\/map\.(json|svg)$/.test(p)) return;
      if (!p.startsWith('assets/') || !/\.(png|webp|jpe?g|gif|svg|glb)$/i.test(p)) {
        throw error(`Unsupported map package file: ${p}`, 'map_archive_file_unsupported');
      }
    },
  });
  const manifestBytes = rawFiles.get('manifest.json');
  if (!manifestBytes) throw error('Missing manifest.json', 'map_archive_resource_missing');
  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
  if (isRegionBundleManifest(manifest)) {
    return { kind: 'region-bundle', inspected: inspectRegionBundleArchive(bytes) };
  }
  return { kind: 'single', inspected: inspectMapArchive(bytes) };
}
function packageRecord(inspected, directory, assetBase, kind = 'single') {
  const ref = reference(inspected.manifest);
  if (kind === 'region-bundle') {
    const scenesSummary = inspected.manifest.scenes.map(s => ({
      sceneKey: s.sceneKey,
      id: s.id,
      name: s.name,
      role: s.role,
      ...(s.parentSceneKey ? { parentSceneKey: s.parentSceneKey } : {}),
      mapPath: s.mapPath,
      svgPath: s.svgPath,
    }));
    const bundleScenes = new Map();
    for (const [sceneKey, sceneRec] of inspected.scenes) {
      const scenePkg = prepareMapPackage({
        ...rewriteMapArchiveResources({ data: sceneRec.data, svg: sceneRec.svg, files: inspected.files }, ref, assetBase),
        manifest: freeze({
          ...inspected.manifest,
          id: sceneRec.id,
          version: ref.version,
          bundleId: ref.id,
          bundleGroupId: ref.id,
          bundleName: inspected.manifest.title || ref.id,
          sceneKey: sceneRec.sceneKey,
          role: sceneRec.role,
          ...(sceneRec.parentSceneKey ? { parentSceneKey: sceneRec.parentSceneKey } : {}),
        }),
        fingerprint: inspected.fingerprint,
      }, { source: 'installed-region-bundle-scene' });
      freeze(scenePkg);
      bundleScenes.set(sceneKey, { meta: sceneRec, package: scenePkg });
    }
    const firstScene = inspected.scenes.values().next().value;
    const defaultPkg = firstScene ? bundleScenes.get(firstScene.sceneKey).package : null;
    const metadata = freeze({
      id: ref.id,
      version: ref.version,
      kind: 'region-bundle',
      bundleGroupId: ref.id,
      title: inspected.manifest.title || ref.id,
      name: inspected.manifest.title || ref.id,
      fingerprint: inspected.fingerprint,
      formatVersion: inspected.manifest.formatVersion,
      scenes: scenesSummary,
      ...(inspected.manifest.assetStats ? { assetStats: inspected.manifest.assetStats } : {}),
      ...(inspected.manifest.author ? { author: inspected.manifest.author } : {}),
      ...(inspected.files.has('preview.webp') ? { previewUrl: `${assetBase}/${encodeURIComponent(ref.id)}/${encodeURIComponent(ref.version)}/files/preview.webp` } : {}),
    });
    return {
      kind: 'region-bundle',
      directory,
      metadata,
      package: defaultPkg,
      bundleScenes,
      files: new Set(inspected.files.keys()),
    };
  }
  const metadata = freeze({ id: ref.id, version: ref.version, title: inspected.manifest.title || ref.id,
    name: inspected.data.name || inspected.manifest.title || ref.id,
    fingerprint: inspected.fingerprint, formatVersion: inspected.manifest.formatVersion,
    featureCount: inspected.data.features.length, width: inspected.data.width, height: inspected.data.height,
    ...(inspected.manifest.author ? { author: inspected.manifest.author } : {}),
    ...(inspected.files.has('preview.webp') ? { previewUrl: `${assetBase}/${encodeURIComponent(ref.id)}/${encodeURIComponent(ref.version)}/files/preview.webp` } : {}) });
  // Authoring coordinates are read only by the host during a GM comparison.
  const { composition, ...published } = inspected.manifest;
  const pkg = prepareMapPackage({ ...rewriteMapArchiveResources(inspected, ref, assetBase), manifest: freeze(published),
    fingerprint: inspected.fingerprint }, { source: 'installed-map-package' });
  freeze(pkg); // prepareMapPackage freezes its outer node; static JSON children are also immutable.
  rememberStairSources(pkg, inspected);
  rememberSceneSource(pkg, inspected);
  return { kind: 'single', directory, metadata, package: pkg, files: new Set(inspected.files.keys()),
    composable: composition?.schema === 1, revision: composition?.sceneRevision === true,
    originalVersion: composition?.layout?.version };
}

// Only on the managed recovery path. A missing extracted texture can be
// verified against the archive. If the archive itself is lost, the detached
// manifest still pins every payload hash. Never choose between conflicting
// receipts or infer identity from the directory name alone.
async function recoveryFingerprint(directory, ref) {
  const receipts = new Set();
  for (const file of ['package.rpgmap','manifest.json']) {
    const target = path.join(directory, file);
    let info;
    try { info = await lstat(target); }
    catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    if (!info.isFile() || info.isSymbolicLink()) throw error('Invalid recovery file', 'map_archive_path_invalid');
    const bytes = await readFile(within(directory, realpathSync(target)));
    if (file === 'package.rpgmap') {
      let inspected;
      try { ({ inspected } = inspectAnyMapArchive(bytes)); }
      catch { continue; }
      if (inspected.manifest.id !== ref.id || inspected.manifest.version !== ref.version) return null;
      receipts.add(inspected.fingerprint);
    } else {
      let manifest;
      try { manifest = JSON.parse(bytes); }
      catch { continue; }
      if (manifest?.id !== ref.id || manifest.version !== ref.version || !Array.isArray(manifest.files)
          || !manifest.files.length || !manifest.files.every(f => typeof f?.path === 'string' && /^[a-f0-9]{64}$/.test(f.sha256))) return null;
      receipts.add(packageFingerprintFromHashes(manifest, manifest.files.map(f => [f.path, f.sha256])));
    }
  }
  return receipts.size === 1 ? [...receipts][0] : null;
}

async function inspectInstallation(directory, ref, assetBase) {
  const archivePath = path.join(directory, 'package.rpgmap');
  if ((await lstat(archivePath)).isSymbolicLink()) throw error('Installed archive cannot be a symlink', 'map_archive_path_invalid');
  const { kind, inspected } = inspectAnyMapArchive(await readFile(archivePath));
  if (inspected.manifest.id !== ref.id || inspected.manifest.version !== ref.version) {
    throw error('Installed map directory identity differs from manifest', 'map_archive_identity_mismatch');
  }
  const actualDirectory = realpathSync(directory);
  for (const [name, expected] of inspected.files) {
    const absolute = within(actualDirectory, realpathSync(path.join(directory, ...name.split('/'))));
    const actual = await readFile(absolute);
    if (actual.length !== expected.length || mapFileHash(actual) !== mapFileHash(expected)) {
      throw error(`Installed map file was modified: ${name}`, 'map_archive_corrupt');
    }
  }
  return packageRecord(inspected, actualDirectory, assetBase, kind);
}

/** Installed content is immutable. Authoritative geometry and served assets share one archive receipt. */
export class MapPackageStore {
  constructor({ root, assetBase = '/api/packages/maps' } = {}) {
    if (!root) throw new TypeError('MapPackageStore requires root');
    this.root = path.resolve(root);
    this.assetBase = String(assetBase).replace(/\/$/, '');
    this.entries = new Map();
    this.damaged = new Map();
    this.bundleScenes = new Map();
    this.initialized = false;
    this.queue = Promise.resolve();
  }

  _indexBundleScenes(record, targetMap = this.bundleScenes) {
    if (record.kind !== 'region-bundle' || !record.bundleScenes) return;
    const version = record.metadata.version;
    for (const [sceneKey, entry] of record.bundleScenes) {
      const refKey = key({ id: entry.meta.id, version });
      targetMap.set(refKey, {
        bundleKey: key(record.metadata),
        bundleId: record.metadata.id,
        version,
        sceneKey,
        meta: entry.meta,
        package: entry.package,
      });
    }
  }

  _deindexBundleScenes(record) {
    if (record.kind !== 'region-bundle' || !record.bundleScenes) return;
    const version = record.metadata.version;
    for (const entry of record.bundleScenes.values()) {
      this.bundleScenes.delete(key({ id: entry.meta.id, version }));
    }
  }

  async initialize({ allowDamaged = false } = {}) {
    await mkdir(this.root, { recursive: true });
    this.root = realpathSync(this.root);
    const loaded = new Map();
    const damaged = new Map();
    const loadedBundleScenes = new Map();
    for (const idDir of await readdir(this.root, { withFileTypes: true })) {
      if (idDir.name.startsWith('.staging-') || idDir.name.startsWith('.removing-') || idDir.name.startsWith('.damaged-')) continue;
      if (!idDir.isDirectory() || idDir.isSymbolicLink()) continue;
      validateMapArchivePath(idDir.name);
      for (const versionDir of await readdir(path.join(this.root, idDir.name), { withFileTypes: true })) {
        if (!versionDir.isDirectory() || versionDir.isSymbolicLink()) continue;
        validateMapArchivePath(versionDir.name);
        const directory = path.join(this.root, idDir.name, versionDir.name);
        const ref = { id: idDir.name, version: versionDir.name };
        let record;
        try { record = await inspectInstallation(directory, ref, this.assetBase); }
        catch (e) {
          if (!allowDamaged || ['map_archive_path_invalid','map_archive_identity_mismatch'].includes(e.code)
              || !(e.code === 'ENOENT' || e.code?.startsWith('map_archive_') || e instanceof SyntaxError)) throw e;
          const fingerprint = await recoveryFingerprint(directory, ref);
          damaged.set(key(ref), { ...ref, fingerprint });
          continue;
        }
        loaded.set(key(record.metadata), record);
        this._indexBundleScenes(record, loadedBundleScenes);
      }
    }
    this.entries = loaded;
    this.damaged = damaged;
    this.bundleScenes = loadedBundleScenes;
    this.initialized = true;
    return this;
  }

  list() {
    return [...this.entries.values()].filter(entry => !entry.revision).map(entry => entry.metadata).sort((a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version));
  }

  unavailable() { return [...this.damaged.values()].map(item => ({ ...item })); }

  // The browser registers lazy loaders before joining a scene. Expose only
  // the active world's live revisions, never the entire undo history in setup.
  playableMaps(scenes=[],presets=[]) {
    const result=this.list();
    const seen=new Set();
    const entries=[...scenes,...presets.map(p=>({mapPackage:p.data?.map}))];
    for (const {mapPackage:ref,mapDesign} of entries) {
      if (!ref?.version || !ref?.id || seen.has(key(ref))) continue;
      const entry=this.entries.get(key(ref));
      if (!entry?.revision) continue;
      seen.add(key(ref));
      const title=entry.metadata.name+' · 已修正 '+(mapDesign?.history?.length||'')+' · '+entry.metadata.fingerprint.slice(0,6);
      result.push({...entry.metadata,name:title,title});
    }
    return result;
  }

  designBase(ref) {
    const entry=this.entries.get(key(ref));
    return entry?.revision ? entry.originalVersion : ref.version;
  }

  designSources(id) {
    return [...this.entries.values()].filter(e => e.composable && !e.revision && e.metadata.id === id)
      .map(({ metadata:{id, version, name, fingerprint} }) => ({id, version, name, fingerprint}));
  }

  // Re-read the immutable package and its served files. A warm in-memory
  // descriptor cannot prove that the host will still be able to reopen them.
  async verifiedMap(ref) {
    const entry = this.entries.get(key(reference(ref)));
    if (!entry || entry.kind !== 'single' || entry.metadata.id !== ref.id ||
        ref.fingerprint && ref.fingerprint !== entry.metadata.fingerprint)
      throw error('地图版本或指纹不匹配，请重新选择。','map_design_mismatch');
    const read = async name => {
      const file = within(entry.directory, realpathSync(path.join(entry.directory,...name.split('/'))));
      return readFile(file);
    };
    try {
      const archive = await read('package.rpgmap');
      const inspected = inspectMapArchive(archive);
      if (inspected.fingerprint !== entry.metadata.fingerprint) throw Error('fingerprint');
      for (const {path:name,sha256} of inspected.manifest.files) {
        if (mapFileHash(await read(name)) !== sha256) throw Error('resource');
      }
      return {...inspected,archive};
    } catch {
      throw error('原地图、贴图或恢复所需的文件缺失或已变化，请先恢复完整的地图包。','map_design_corrupt');
    }
  }

  _serialize(action) {
    const operation = this.queue.then(action);
    this.queue = operation.catch(() => {});
    return operation;
  }

  async install(bytes, { repair = false } = {}) {
    // Copy before entering the queue so a caller cannot mutate a pending import.
    const archive = Buffer.from(bytes);
    const { kind, inspected } = inspectAnyMapArchive(archive);
    return this._serialize(async () => {
      if (!this.initialized) await this.initialize();
      const ref = reference(inspected.manifest), entryKey = key(ref), existing = this.entries.get(entryKey);
      if (existing) {
        if (existing.metadata.fingerprint !== inspected.fingerprint) throw error(`Map ${ref.id}@${ref.version} already has different content; increase its version`, 'map_package_version_conflict');
        return { ...existing.metadata, reused: true };
      }
      const damaged = this.damaged.get(entryKey);
      if (damaged && (!repair || damaged.id !== ref.id || !damaged.fingerprint || damaged.fingerprint !== inspected.fingerprint)) {
        throw error('此地图已损坏，修复需要同版本、同指纹的原包。', 'map_package_version_conflict');
      }
      const staging = within(this.root, path.join(this.root, `.staging-${randomUUID()}`));
      const destination = within(this.root, path.join(this.root, ref.id, ref.version));
      let preserved;
      await mkdir(staging, { recursive: false });
      try {
        for (const [name, payload] of inspected.files) {
          const target = within(staging, path.join(staging, ...name.split('/')));
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, payload, { flag: 'wx' });
        }
        await writeFile(path.join(staging, 'package.rpgmap'), archive, { flag: 'wx' });
        await mkdir(path.dirname(destination), { recursive: true });
        within(this.root, realpathSync(path.dirname(destination)));
        if (damaged) {
          // Only a manager's explicit reinstall can set repair. Re-read both
          // receipts before moving, preserve the entire old directory and
          // roll back on publication failure without overwriting a new one.
          if (realpathSync(destination) !== destination || (await lstat(destination)).isSymbolicLink()
              || await recoveryFingerprint(destination, ref) !== damaged.fingerprint)
            throw error('地图文件已变化，请重启后重新检查。', 'map_package_version_conflict');
          const backup = within(this.root, path.join(this.root, `.damaged-${randomUUID()}`));
          await rename(destination, backup);
          preserved = backup;
        }
        // Windows rename fails when destination exists; cross-process imports never overwrite it.
        try { await lstat(destination); throw error(`Map ${ref.id}@${ref.version} already exists on disk`, 'map_package_version_conflict'); }
        catch (failure) { if (failure.code !== 'ENOENT') throw failure; }
        // Windows scanners can briefly hold handles on newly unpacked assets.
        for (let attempt = 0; ; attempt++) {
          try { await rename(staging, destination); break; }
          catch (failure) {
            if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(failure.code) || attempt >= 5) throw failure;
            await new Promise(resolve => setTimeout(resolve, 40 * 2 ** attempt));
          }
        }
        const record = packageRecord(inspected, realpathSync(destination), this.assetBase, kind);
        this.entries.set(entryKey, record);
        this.damaged.delete(entryKey);
        this._indexBundleScenes(record);
        return { ...record.metadata, reused: false, ...(preserved ? { repaired: true } : {}) };
      } catch (failure) {
        if (preserved) {
          try { await lstat(destination); }
          catch (e) { if (e.code === 'ENOENT') await rename(preserved, destination); }
        }
        await rm(staging, { recursive: true, force: true });
        throw failure;
      }
    });
  }

  completeRegionWorld(world) {
    if (!world?.scenes) return world;
    const bundles = new Set();
    for (const scene of world.scenes) {
      if (!scene.mapPackage?.version || !scene.mapPackage.id) continue;
      const ref = key(scene.mapPackage);
      const entry = this.entries.get(this.bundleScenes.get(ref)?.bundleKey ?? ref);
      if (entry?.kind === 'region-bundle') bundles.add(entry.metadata);
    }
    if (!bundles.size) return world;
    const next = structuredClone(world);
    next.regionBundleTemplates ??= {};
    for (const bundle of bundles) {
      const id = canonicalMapId(bundle.id);
      const { registeredScenes, registeredTemplates } = registerRegionBundleScenes({}, { manifest: { ...bundle, id } });
      const templates = Object.hasOwn(next.regionBundleTemplates, id) ? next.regionBundleTemplates[id] : {};
      for (const tpl of registeredTemplates) {
        Object.defineProperty(templates, tpl.sceneKey, { value: tpl, enumerable: true, configurable: true, writable: true });
      }
      Object.defineProperty(next.regionBundleTemplates, id, { value: templates, enumerable: true, configurable: true, writable: true });
      for (const record of registeredScenes) {
        const existing = next.scenes.find(scene => scene.role !== 'template-instance'
          && (key(scene.mapPackage) === key(record.mapPackage)
            || (record.role === 'overview' && key(scene.mapPackage) === key(bundle))));
        if (existing) {
          Object.assign(existing, { sceneKey: record.sceneKey, bundleGroupId: id, bundleName: record.bundleName,
            role: record.role, mapPackage: { ...existing.mapPackage, ...record.mapPackage } });
          if (record.parentSceneKey) existing.parentSceneKey = record.parentSceneKey;
        } else {
          if (next.scenes.some(scene => scene.id === record.id)) record.id += '-' + bundle.version;
          next.scenes.push(record);
        }
      }
    }
    return next;
  }

  getRegionBundleScene(rawReference, sceneKey) {
    const ref = reference(rawReference);
    const record = this.entries.get(key(ref));
    if (!record || record.kind !== 'region-bundle' || !record.bundleScenes) {
      throw error(`Region bundle ${ref.id}@${ref.version} is not installed`, 'map_package_not_found', ref);
    }
    const found = record.bundleScenes.get(String(sceneKey || '').trim());
    if (!found) {
      throw error(`Region bundle scene ${sceneKey} not found in ${ref.id}@${ref.version}`, 'map_package_not_found', { ...ref, sceneKey });
    }
    return found.package;
  }

  get(rawReference) {
    const ref = reference(rawReference);
    // A damaged installed version is evidence of the campaign's original
    // package. A compatibility declaration cannot authorize replacing it.
    if (this.damaged.size && this.damaged.has(key(ref)))
      throw error(`Map ${ref.id}@${ref.version} needs repair`, 'map_package_not_found', ref);
    const exact = this.entries.get(key(ref));
    if (exact) return exact.package;
    const bundleScene = this.bundleScenes.get(key(ref));
    if (bundleScene) return bundleScene.package;
    const compatible = [...this.entries.values()].filter(entry =>
      entry.metadata.id === ref.id
      && Array.isArray(entry.package?.compatibleMapVersions)
      && entry.package.compatibleMapVersions.includes(ref.version));
    if (compatible.length === 1) return compatible[0].package;
    throw error(`Map ${ref.id}@${ref.version} is not installed`, 'map_package_not_found', ref);
  }

  mapForScene(scene) {
    return this.get(scene?.map ?? scene?.mapPackage ?? { id: scene?.mapId, version: scene?.mapVersion });
  }

  file(rawReference, name) {
    const ref = reference(rawReference);
    let record = this.entries.get(key(ref));
    if (!record) {
      const bundleScene = this.bundleScenes.get(key(ref));
      if (bundleScene) record = this.entries.get(bundleScene.bundleKey);
    }
    if (!record) throw error(`Map ${ref.id}@${ref.version} is not installed`, 'map_package_not_found');
    const safeName = validateMapArchivePath(name);
    if ((record.composable && safeName==='manifest.json') || !record.files.has(safeName)) throw error(`Map resource ${safeName} is missing`, 'map_package_file_not_found');
    return within(record.directory, realpathSync(path.join(record.directory, ...safeName.split('/'))));
  }

  // Use the same ownership test while gathering and checking references.
  // A region's child scene carries its own ID. A pre-v4 World can also
  // resolve an older reference through a compatible installed version.
  referencesMap(ref, candidate) {
    const id = candidate?.id ?? candidate?.mapId, version = candidate?.version ?? candidate?.mapVersion;
    if (!id) return true;
    const sameVersion = !version || version === ref.version;
    if (sameVersion && canonicalMapId(id) === canonicalMapId(ref.id)) return true;
    const record = this.entries.get(key(ref));
    if (!record) return false;
    if (record.kind === 'region-bundle') {
      return sameVersion && [...record.bundleScenes.values()].some(entry => entry.meta.id === id);
    }
    if (!version || record.metadata.id !== id || !Array.isArray(record.package.compatibleMapVersions)
        || !record.package.compatibleMapVersions.includes(version)) return false;
    try { return this.get({ id, version }) === record.package; }
    catch (e) { if (e.code === 'map_package_not_found') return false; throw e; }
  }

  async remove(rawReference, { references = [] } = {}) {
    const ref = reference(rawReference);
    return this._serialize(async () => {
      const record = this.entries.get(key(ref));
      const relevant = references.filter(item => this.referencesMap(ref, item?.map ?? item?.mapPackage ?? item));
      if (relevant.length) throw error(`Map ${ref.id}@${ref.version} is still referenced`, 'map_package_in_use', relevant);
      if (!record) throw error(`Map ${ref.id}@${ref.version} is not installed`, 'map_package_not_found');
      const tombstone = within(this.root, path.join(this.root, `.removing-${randomUUID()}`));
      await rename(record.directory, tombstone);
      this._deindexBundleScenes(record);
      this.entries.delete(key(ref));
      await rm(tombstone, { recursive: true, force: true });
      return { ...record.metadata, removed: true };
    });
  }
}

export function createMapPackageStore(options) { return new MapPackageStore(options); }
