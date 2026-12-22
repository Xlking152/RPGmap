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
} from '../../src/packages/map-archive.js';
import { prepareMapPackage } from '../../src/map-package/contract.js';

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
  const pkg = prepareMapPackage({ ...rewriteMapArchiveResources(inspected, ref, assetBase), manifest: freeze(inspected.manifest),
    fingerprint: inspected.fingerprint }, { source: 'installed-map-package' });
  freeze(pkg); // prepareMapPackage freezes its outer node; static JSON children are also immutable.
  return { kind: 'single', directory, metadata, package: pkg, files: new Set(inspected.files.keys()) };
}

/** Installed content is immutable. Authoritative geometry and served assets share one archive receipt. */
export class MapPackageStore {
  constructor({ root, assetBase = '/api/packages/maps' } = {}) {
    if (!root) throw new TypeError('MapPackageStore requires root');
    this.root = path.resolve(root);
    this.assetBase = String(assetBase).replace(/\/$/, '');
    this.entries = new Map();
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

  async initialize() {
    await mkdir(this.root, { recursive: true });
    this.root = realpathSync(this.root);
    const loaded = new Map();
    const loadedBundleScenes = new Map();
    for (const idDir of await readdir(this.root, { withFileTypes: true })) {
      if (idDir.name.startsWith('.staging-') || idDir.name.startsWith('.removing-')) continue;
      if (!idDir.isDirectory() || idDir.isSymbolicLink()) continue;
      validateMapArchivePath(idDir.name);
      for (const versionDir of await readdir(path.join(this.root, idDir.name), { withFileTypes: true })) {
        if (!versionDir.isDirectory() || versionDir.isSymbolicLink()) continue;
        validateMapArchivePath(versionDir.name);
        const directory = path.join(this.root, idDir.name, versionDir.name);
        const archivePath = path.join(directory, 'package.rpgmap');
        if ((await lstat(archivePath)).isSymbolicLink()) throw error('Installed archive cannot be a symlink', 'map_archive_path_invalid');
        const { kind, inspected } = inspectAnyMapArchive(await readFile(archivePath));
        if (inspected.manifest.id !== idDir.name || inspected.manifest.version !== versionDir.name) {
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
        const record = packageRecord(inspected, actualDirectory, this.assetBase, kind);
        loaded.set(key(record.metadata), record);
        this._indexBundleScenes(record, loadedBundleScenes);
      }
    }
    this.entries = loaded;
    this.bundleScenes = loadedBundleScenes;
    this.initialized = true;
    return this;
  }

  list() {
    return [...this.entries.values()].map(entry => entry.metadata).sort((a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version));
  }

  _serialize(action) {
    const operation = this.queue.then(action);
    this.queue = operation.catch(() => {});
    return operation;
  }

  async install(bytes) {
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
      const staging = within(this.root, path.join(this.root, `.staging-${randomUUID()}`));
      const destination = within(this.root, path.join(this.root, ref.id, ref.version));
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
        this._indexBundleScenes(record);
        return { ...record.metadata, reused: false };
      } catch (failure) {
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
    if (!record.files.has(safeName)) throw error(`Map resource ${safeName} is missing`, 'map_package_file_not_found');
    return within(record.directory, realpathSync(path.join(record.directory, ...safeName.split('/'))));
  }

  async remove(rawReference, { references = [] } = {}) {
    const ref = reference(rawReference);
    return this._serialize(async () => {
      const record = this.entries.get(key(ref));
      const bundleSceneIds = record?.kind === 'region-bundle' && record.bundleScenes
        ? new Set([...record.bundleScenes.values()].map(s => s.meta.id))
        : null;
      const relevant = references.filter(item => {
        const candidate = item?.map ?? item?.mapPackage ?? item;
        const id = candidate?.id ?? candidate?.mapId, version = candidate?.version ?? candidate?.mapVersion;
        if (!id) return true;
        if (canonicalMapId(id) === canonicalMapId(ref.id) && (!version || version === ref.version)) return true;
        if (bundleSceneIds?.has(id) && (!version || version === ref.version)) return true;
        return false;
      });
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
