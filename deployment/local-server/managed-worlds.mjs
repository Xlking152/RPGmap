import { mkdir, readFile, writeFile, rename, readdir, open, lstat, realpath, rm } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { createInitialState } from '../../src/engine/state.js';
import { seedSceneTriggers } from './trigger-presets.mjs';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../../src/world/model.js';
import { resolveWorldRulesetReference } from '../../src/world/package-upgrades.js';
import { cardReferencesForWorld } from '../../src/rule-cards/references.js';
import { bindWorldRules } from '../../src/ruleset/context.js';
import { commitStorageUpgrade, recoverStorageUpgrade } from './storage-upgrade.mjs';
import { collectContentReferences } from '../../src/content/references.js';
import { hasRetainedContentReference } from './content-history.mjs';
import { validateExploration } from './exploration-queue.mjs';
import { createWorldWal } from './world-wal.mjs';
import { WORLD_SCHEMA_VERSION } from '../../src/world/constants.js';
import {
  applyWorldOperationPatch, migrateLegacySceneFeatureStates, migrateWorldSchema3State,
  projectWorldOperationState, WORLD_OPERATION_SCHEMA_VERSION,
} from '../../src/world/operations.js';
import { createAccessState, normalizeAccessState } from './access-control.mjs';
import { designReferences, requiredDesigns, matchesDesign } from './design-files.mjs';
import { inspectMapArchive } from '../../src/packages/map-archive.js';

function fail(code, message = code) { throw Object.assign(new Error(message), { code }); }
function safeId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value) || /[.]$/.test(value)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) fail('invalid_world_id');
  return value;
}
/** Create beneath an established data root without following directory links. */
export async function ensureManagedDirectory(root, relative = '') {
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink()) fail('managed_directory_invalid');
  const canonical = await realpath(root);
  const parts = relative ? relative.split(/[\\/]/) : [];
  if (parts.some(part => !part || part === '.' || part === '..' || part.includes(':'))) fail('managed_directory_invalid');
  let directory = canonical;
  for (const part of parts) {
    directory = path.join(directory, part);
    try { await mkdir(directory); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const entry = await lstat(directory);
    if (!entry.isDirectory() || entry.isSymbolicLink()) fail('managed_directory_invalid');
    const resolved = await realpath(directory), suffix = path.relative(canonical, resolved);
    if (suffix === '..' || suffix.startsWith(`..${path.sep}`) || path.isAbsolute(suffix)) fail('managed_directory_invalid');
  }
  return directory;
}
export async function writeManagedJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  const bytes = Buffer.from(JSON.stringify(value));
  const handle = await open(temporary, 'wx');
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  if (!(await readFile(temporary)).equals(bytes)) fail('storage_verification_failed');
  await rename(temporary, file);
}
async function readJson(file, fallback = null) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
function stateReferences(state) {
  const world = state?.preferences?.worldV2;
  const refs=(world?.scenes || []).flatMap(scene => {
    const refs=[scene.mapPackage,...designReferences(scene)];
    return [...new Map(refs.map(r=>[JSON.stringify([r.id,r.version]),r])).values()]
      .map(r=>({...r,worldId:world.id,sceneId:scene.id,name:scene.name}));
  });
  // A saved opening still needs its map even after the last matching scene
  // has been deleted. Include ordinary presets in removal and presence checks.
  for(const preset of world?.environmentPresets||[]) {
    const map=preset.data?.map;
    if(map?.id&&map.version)refs.push({...map,worldId:world.id,name:preset.name});
  }
  return refs;
}
function assertStoredIdentity(id, snapshot) {
  if (snapshot?.worldId !== id || snapshot?.state?.preferences?.worldV2?.id !== id) fail('world_identity_mismatch');
}
function hasRulesetReference(world) {
  return typeof world?.ruleset?.id === 'string' && world.ruleset.id.length > 0
    && typeof world.ruleset.version === 'string' && world.ruleset.version.length > 0;
}
function replayStoredSnapshot(snapshot, operationsFile) {
  return createWorldWal({
    filePath: operationsFile,
    applyPatch: (state, patch) => applyWorldOperationPatch(state, patch, {
      project: false, acceptedSchemaVersions: [3, WORLD_OPERATION_SCHEMA_VERSION],
    }),
  }).replay(snapshot, { repairTail: false });
}
async function loadExactRuleset(store, reference) {
  const ruleset = { id: reference?.id ?? reference?.rulesetId, version: reference?.version ?? reference?.rulesetVersion };
  if (!ruleset.id || !ruleset.version) fail('world_ruleset_missing');
  if (reference.fingerprint != null) ruleset.fingerprint = reference.fingerprint;
  const loaded = await store.get(ruleset);
  if (!loaded) fail('unknown_ruleset');
  return bindWorldRules({ ruleset }, loaded).ruleset;
}
function checkedAccess(access) {
  if (!Array.isArray(access?.users)) fail('invalid_access');
  // Verify compatibility without replacing an old table's revision or fields.
  normalizeAccessState(access);
  return access;
}
async function readStoredAccess(directory) {
  // Only ENOENT on a live world means a fresh campaign with zero players.
  // Historical backup records that omit access carry no such guarantee.
  return checkedAccess(await readJson(path.join(directory, 'users.json'), createAccessState()));
}
/** Automatic checkpoints and upgrade rollback sets are also retained recovery points. */
async function* retainedWorldSnapshots(directory, worldId, { includeWal = false } = {}) {
  const backups = path.join(directory, 'backups');
  let info;
  try { info = await lstat(backups); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (!info.isDirectory() || info.isSymbolicLink()) fail('backup_unreadable');
  async function readBytes(file, expected = null) {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) fail('backup_unreadable');
    const bytes = await readFile(file);
    if (expected && (stat.size !== expected.size || createHash('sha256').update(bytes).digest('hex') !== expected.hash)) fail('backup_checksum_invalid');
    return bytes;
  }
  async function readSnapshot(file, expected) {
    const bytes = await readBytes(file, expected);
    try { return JSON.parse(bytes.toString('utf8')); } catch { fail('backup_unreadable'); }
  }
  for (const entry of await readdir(backups, { withFileTypes: true })) {
    if (entry.name.startsWith('world.') && entry.name.endsWith('.json')) {
      const snapshot = await readSnapshot(path.join(backups, entry.name));
      yield { snapshot, backupId: `automatic:${worldId}/${entry.name}` };
    } else if (/^upgrade-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(entry.name)) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) fail('backup_unreadable');
      const upgrade = path.join(backups, entry.name);
      // A failed preparation can leave a directory before its verified receipt
      // exists. It has never become a usable recovery point.
      try { await lstat(path.join(upgrade, 'manifest.json')); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      const manifest = await readSnapshot(path.join(upgrade, 'manifest.json'));
      if (manifest.schemaVersion !== 1 || `upgrade-${manifest.id}` !== entry.name
        || !Array.isArray(manifest.before) || !Array.isArray(manifest.after)) fail('backup_unreadable');
      for (const name of ['world.json', 'world.operations.ndjson']) {
        if (manifest.before.filter(item => item.path === name).length !== 1
          || manifest.after.filter(item => item.path === name).length > 1) fail('backup_unreadable');
      }
      for (const side of ['before', 'after']) {
        const record = manifest[side].find(record => record.path === 'world.json');
        if (!record || record.hash === null) continue;
        if (!Number.isSafeInteger(record.size) || record.size < 0 || !/^[a-f0-9]{64}$/.test(record.hash)) fail('backup_unreadable');
        const sideDirectory = path.join(upgrade, side), sideInfo = await lstat(sideDirectory);
        if (!sideInfo.isDirectory() || sideInfo.isSymbolicLink()) fail('backup_unreadable');
        const snapshot = await readSnapshot(path.join(sideDirectory, 'world.json'), record);
        const log = includeWal && manifest[side].find(item => item.path === 'world.operations.ndjson');
        const operationsFile = log && log.hash !== null ? path.join(sideDirectory, log.path) : null;
        if (operationsFile) await readBytes(operationsFile, log);
        yield { snapshot, operationsFile, backupId: `upgrade:${worldId}/${entry.name}/${side}` };
      }
    }
  }
}

/** Management data remains outside the replaceable application directory. */
export class ManagedWorldStore {
  constructor({ root, maps, rulesets, validateState = () => {} }) {
    this.root = path.resolve(root); this.maps = maps; this.rulesets = rulesets; this.validateState = validateState;
    this.catalogFile = path.join(this.root, 'config', 'catalog.json');
    this.catalog = { schemaVersion: 1, activeWorldId: null, worlds: [] };
    this.mutationChain = Promise.resolve();
    // Public store callers also receive atomic catalogue mutations, even outside HTTP.
    for (const name of ['create', 'import', 'activate', 'restore', 'remove', 'syncRulesetReference']) {
      const mutation = this[name].bind(this);
      this[name] = (...args) => {
        const pending = this.mutationChain.then(() => mutation(...args));
        this.mutationChain = pending.catch(() => {});
        return pending;
      };
    }
  }
  async initialize() {
    await mkdir(this.root, { recursive: true });
    await ensureManagedDirectory(this.root, 'worlds');
    await ensureManagedDirectory(this.root, 'backups');
    await ensureManagedDirectory(this.root, 'config');
    const catalog = await readJson(this.catalogFile);
    if (catalog) {
      if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.worlds)) fail('world_catalog_invalid');
      const ids = new Set();
      for (const world of catalog.worlds) { safeId(world.id); if (ids.has(world.id)) fail('world_catalog_duplicate'); ids.add(world.id); }
      if (catalog.activeWorldId && !ids.has(catalog.activeWorldId)) fail('world_catalog_invalid');
      this.catalog = catalog;
      for (const world of catalog.worlds) await recoverStorageUpgrade(this.restoreLayout(world.id));
    }
    return this;
  }
  list() { return structuredClone(this.catalog.worlds); }
  activeId() { return this.catalog.activeWorldId; }
  worldDirectory(id) { return path.join(this.root, 'worlds', safeId(id)); }
  restoreLayout(id) { const mapDir = this.worldDirectory(id); return { mapDir, backupsDir: path.join(mapDir, 'backups') }; }
  async persistCatalog(next) { await writeManagedJson(this.catalogFile, next); this.catalog = next; }
  async syncRulesetReference(id, ruleset) {
    const descriptor = this.catalog.worlds.find(world => world.id === id);
    if (!descriptor || (descriptor.ruleset?.id === ruleset.id && descriptor.ruleset?.version === ruleset.version)) return;
    const worlds = this.catalog.worlds.map(world => world === descriptor
      ? { ...world, ruleset: { id: ruleset.id, version: ruleset.version } } : world);
    await this.persistCatalog({ ...this.catalog, worlds });
  }
  // Check ordinary maps (including orphaned opening presets) as well as all
  // reversible design versions before any startup migration or WAL cleanup.
  missingMaps(world) {
    const issues = new Map();
    const check = (ref, design) => {
      let map;
      try { map = this.maps.get(ref); }
      catch (e) { if (e.code !== 'map_package_not_found') throw e; }
      if (!map || (design ? !matchesDesign(ref, map) : ref.fingerprint && map.fingerprint !== ref.fingerprint)) {
        issues.set(JSON.stringify([ref.id,ref.version]), {id:ref.id,version:ref.version,
          code:design ? '地图修正版缺失或不匹配' : '请在地图库恢复原地图'});
      }
    };
    for (const scene of world?.scenes || []) if (scene.mapPackage) check(scene.mapPackage, false);
    for (const preset of world?.environmentPresets || []) if (preset.data?.map) check(preset.data.map, false);
    for (const ref of requiredDesigns(world)) check(ref, true);
    return [...issues.values()];
  }
  async validateDependencies(state,{incomingDesigns=[]}={}) {
    this.validateState(state);
    const world = state?.preferences?.worldV2;
    if (!world?.id || !world?.ruleset?.version) fail('world_ruleset_missing');
    const ruleset = await loadExactRuleset(this.rulesets, world.ruleset);
    for (const ref of stateReferences(state)) {
      // An incoming package is checked against its full immutable inventory
      // before installation. All other maps must already be available.
      if (incomingDesigns.some(r=>r.id===ref.id&&r.version===ref.version&&
          (!ref.fingerprint||ref.fingerprint===r.fingerprint)))continue;
      const pkg=this.maps.get(ref);
      if (!pkg || ref.fingerprint && ref.fingerprint!==pkg.fingerprint) fail('map_package_not_found');
    }
    return ruleset;
  }
  async create({ name, ruleset, mapPackage }) {
    const map = this.maps.get(mapPackage), rule = await loadExactRuleset(this.rulesets, ruleset);
    const id = `world-${randomUUID()}`, now = new Date().toISOString();
    let state = createInitialState(map);
    const world = createWorldV2FromRuntimeState(state, { mapPackage: map, ruleset: rule, worldId: id, worldName: String(name || '新 World').slice(0, 160) });
    for (const scene of world.scenes) seedSceneTriggers(scene);
    state = projectWorldV2ToRuntimeState(state, this.maps.completeRegionWorld?.(world) ?? world, { mapPackage: map, ruleset: rule });
    await this.validateDependencies(state);
    const envelope = { schemaVersion: 1, worldId: id, revision: 0, updatedAt: now, state, recentStatusOperations: [] };
    await writeManagedJson(path.join(this.worldDirectory(id), 'world.json'), envelope);
    const descriptor = { id, name: world.name, ruleset: world.ruleset, createdAt: now, updatedAt: now };
    await this.persistCatalog({ ...this.catalog, worlds: [...this.catalog.worlds, descriptor] });
    return descriptor;
  }
  async import(raw, { beforePublish = async () => {} } = {}) {
    const state = raw?.state || raw;
    await this.validateDependencies(state);
    const original = state.preferences.worldV2;
    let id = this.catalog.worlds.some(entry => entry.id === original.id) ? `world-${randomUUID()}` : safeId(original.id);
    try { await lstat(this.worldDirectory(id)); id = `world-${randomUUID()}`; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const copy = structuredClone(state); copy.preferences.worldV2.id = id;
    if (this.maps.completeRegionWorld) copy.preferences.worldV2 = this.maps.completeRegionWorld(copy.preferences.worldV2);
    const exploration = raw?.state && raw.exploration ? structuredClone(validateExploration(raw.exploration)) : null;
    if (exploration) {
      // Imports start a new authority baseline. Keep accepted work and cursors,
      // but fence responses/cache entries belonging to the original campaign.
      exploration.worldEpoch = randomUUID();
      for (const job of Object.values(exploration.jobs)) job.worldEpoch = exploration.worldEpoch;
      validateExploration(exploration);
    }
    if (exploration) for (const job of Object.values(exploration.jobs)) {
      const scene = copy.preferences.worldV2.scenes.find(scene => scene.id === job.sceneId);
      // Already accepted paths remain valid when their source Token was later
      // removed. The durable job contains its original geometry and path.
      if (!scene) fail('exploration_queue_invalid');
    }
    const now = new Date().toISOString();
    // Imported operation history belongs to the original server. Start a new baseline.
    const descriptor = { id, name: original.name, ruleset: original.ruleset, createdAt: now, updatedAt: now, importedFrom: original.id };
    const parent = await ensureManagedDirectory(this.root, 'worlds');
    const staging = await ensureManagedDirectory(this.root, `worlds/.import-${randomUUID()}`);
    const destination = path.join(parent, id);
    let published = false;
    try {
      await writeManagedJson(path.join(staging, 'world.json'), { schemaVersion: 1, worldId: id, revision: 0,
        updatedAt: now, state: copy, ...(exploration ? { exploration } : {}), recentStatusOperations: [] });
      await beforePublish({ directory: staging, id });
      await ensureManagedDirectory(this.root, 'worlds');
      // Windows can temporarily hold the newly written World directory open.
      for (let attempt = 0; ; attempt++) {
        try { await rename(staging, destination); published = true; break; }
        catch (failure) {
          if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(failure.code) || attempt >= 5) throw failure;
          await new Promise(resolve => setTimeout(resolve, 40 * 2 ** attempt));
          await ensureManagedDirectory(this.root, 'worlds');
        }
      }
      await this.persistCatalog({ ...this.catalog, worlds: [...this.catalog.worlds, descriptor] });
      return descriptor;
    } catch (error) {
      // Only paths created by this import are removed. No existing World is overwritten.
      await rm(published ? destination : staging, { recursive: true, force: true, maxRetries: 5 });
      throw error;
    }
  }
  async preflightStoredState(state, options) {
    const world = state.preferences.worldV2;
    if ([2, 3].includes(Number(world.schemaVersion))) {
      // Preflight a detached copy only. Startup owns the upgrade transaction
      // and must still see the original checkpoint and operation history.
      const rule = await loadExactRuleset(this.rulesets, resolveWorldRulesetReference(world));
      state = migrateWorldSchema3State(migrateLegacySceneFeatureStates(state).state, {
        statusDefinitions: rule.statuses?.definitions,
      }).state;
    }
    await this.validateDependencies(state,options);
    return state;
  }
  async activate(id) {
    if (!this.catalog.worlds.some(world => world.id === id)) fail('world_not_found');
    const snapshot = await this.readSnapshot(id);
    snapshot.state = await this.preflightStoredState(snapshot.state);
    await this.persistCatalog({ ...this.catalog, activeWorldId: id });
    return snapshot;
  }
  async remove(id) {
    const targetId = safeId(id);
    const existing = this.catalog.worlds.find(world => world.id === targetId);
    if (!existing) fail('world_not_found');
    // Finish validating the complete recovery inventory before touching
    // either the catalogue or the World. Corrupt data cannot identify an owner.
    const files = await this.#readBackups({ worldId: targetId, namesOnly: true });
    const nextWorlds = this.catalog.worlds.filter(world => world.id !== targetId);
    const nextActiveWorldId = this.catalog.activeWorldId === targetId ? null : this.catalog.activeWorldId;
    await this.persistCatalog({ ...this.catalog, activeWorldId: nextActiveWorldId, worlds: nextWorlds });
    await rm(this.worldDirectory(targetId), { recursive: true, force: true });
    const backupsDir = path.join(this.root, 'backups');
    for (const file of files) await rm(path.join(backupsDir, file), { force: true });
    return { id: targetId, name: existing.name, deleted: true, removedBackups: files.length };
  }
  // A dormant world may have acknowledged operations beyond its checkpoint.
  // Replay into a detached envelope without projecting through the active
  // world's ruleset or repairing an incomplete tail in the original file.
  async readSnapshot(worldId) {
    const directory = this.worldDirectory(worldId);
    const snapshot = await readJson(path.join(directory, 'world.json'));
    if (!snapshot?.state) fail('world_uninitialized');
    assertStoredIdentity(worldId, snapshot);
    if (snapshot.schemaVersion !== 1 || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0) fail('invalid_world');
    if (snapshot.exploration !== undefined) validateExploration(snapshot.exploration);
    const current = await replayStoredSnapshot(snapshot, path.join(directory, 'world.operations.ndjson'));
    assertStoredIdentity(worldId, current);
    if (current.revision !== snapshot.revision && current.state.preferences.worldV2.schemaVersion === WORLD_SCHEMA_VERSION) {
      // A patch changes canonical documents. Refresh derived rows once, after
      // all records, so combat and the legacy entity view refer to the same actors.
      projectWorldOperationState(current.state);
      if (!Object.hasOwn(snapshot.state.preferences, 'featureStates')) delete current.state.preferences.featureStates;
      this.validateState(current.state);
    }
    return current;
  }
  // Recovery points share immutable, separately verified map archives. They
  // must survive moving the backup directory without the editor project.
  async preserveDesignMaps(world,sceneId) {
    const refs=requiredDesigns(world);
    const scene=sceneId&&world.scenes.find(s=>s.id===sceneId);
    if (scene && !scene.mapDesign && scene.mapPackage?.id?.startsWith('editor-') &&
        !refs.some(r=>matchesDesign(r,scene.mapPackage))) {
      const {id,version,fingerprint}=this.maps.get(scene.mapPackage);
      refs.push({id,version,fingerprint});
    }
    if (!refs.length)return [];
    const dir=await ensureManagedDirectory(this.root,'backups/designs');
    for (const ref of refs) {
      const file=path.join(dir,ref.fingerprint+'.rpgmap');
      try {
        if (!(await lstat(file)).isFile())fail('backup_map_invalid');
      } catch(e) {
        if (e.code!=='ENOENT')throw e;
        const {archive}=await this.maps.verifiedMap(ref);
        const tmp=path.join(dir,randomUUID()+'.tmp');
        const handle=await open(tmp,'wx');
        try {await handle.writeFile(archive);await handle.sync()} finally {await handle.close()}
        await rename(tmp,file);
      }
      if (inspectMapArchive(await readFile(file)).fingerprint!==ref.fingerprint)fail('backup_map_invalid');
    }
    return refs;
  }
  async recoverDesignMaps(refs) {
    if (!refs?.length)return;
    const dir=await ensureManagedDirectory(this.root,'backups/designs');
    const needed=[],versions=new Set();
    // Validate the complete set, including local collisions, before writing
    // the first map. Recheck each file immediately before installation.
    const read=async (ref,file)=>{
      if (!(await lstat(file)).isFile())fail('backup_map_invalid');
      const archive=await readFile(file);
      const {manifest,fingerprint}=inspectMapArchive(archive);
      if(!matchesDesign(ref,{...manifest,fingerprint}))fail('backup_map_invalid');
      return archive;
    };
    for (const ref of refs) {
      if (!/^[a-f0-9]{64}$/.test(ref?.fingerprint))fail('backup_map_invalid');
      const key=JSON.stringify([ref.id,ref.version]);
      if (versions.has(key))fail('backup_map_invalid');
      versions.add(key);
      try {
        if (!matchesDesign(ref,this.maps.get(ref)))fail('backup_map_invalid');
        await this.maps.verifiedMap(ref);
        continue;
      } catch(e) {if(e.code!=='map_package_not_found')throw e}
      const file=path.join(dir,ref.fingerprint+'.rpgmap');
      await read(ref,file);
      needed.push({ref,file});
    }
    for (const {ref,file} of needed) {
      await this.maps.install(await read(ref,file));
      await this.maps.verifiedMap(ref);
    }
  }
  async backup({ worldId, snapshot, access, reason = 'manual', sceneId = null }) {
    const id = `${Date.now()}-${randomUUID()}`;
    const world = snapshot || await this.readSnapshot(worldId);
    if (!world?.state) fail('world_uninitialized');
    assertStoredIdentity(worldId, world);
    const record = { schemaVersion: 1, id, worldId: safeId(worldId), sceneId, reason, createdAt: new Date().toISOString(),
      snapshot: structuredClone(world), access: access === undefined
        ? await readStoredAccess(this.worldDirectory(worldId)) : checkedAccess(access) };
    const refs=await this.preserveDesignMaps(world.state.preferences.worldV2,reason==='before-map-design'?sceneId:null);
    if(refs.length)record.designMaps=refs;
    const bytes = JSON.stringify(record);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    await writeManagedJson(path.join(this.root, 'backups', `${id}.json`), { checksum, record });
    return { id, worldId, sceneId, reason, createdAt: record.createdAt, checksum };
  }
  async #readBackups({ worldId, unreadable, namesOnly = false }) {
    const files = await readdir(path.join(this.root, 'backups'), { withFileTypes: true });
    const results = [];
    for (const file of files) {
      if (!file.name.endsWith('.json')) continue;
      let item;
      try {
        if (!file.isFile() || file.isSymbolicLink()) fail('backup_unreadable');
        item = await readJson(path.join(this.root, 'backups', file.name));
        if (!item?.record || createHash('sha256').update(JSON.stringify(item.record)).digest('hex') !== item.checksum)
          fail('backup_checksum_invalid');
      } catch (error) {
        if (!unreadable) {
          if (error instanceof SyntaxError) fail('backup_unreadable');
          throw error;
        }
        // Only the read-only catalogue may omit a failed entry. Its name
        // comes from the directory, never from an unverified record.
        unreadable.push(file.name);
        continue;
      }
      if (!worldId || item.record.worldId === worldId) results.push(namesOnly ? file.name : item);
    }
    return results;
  }
  backups(worldId = null) { return this.#readBackups({ worldId }); }
  async backupCatalog() {
    const unreadableBackups = [];
    const backups = await this.#readBackups({ unreadable: unreadableBackups });
    return { backups, unreadableBackups };
  }
  async restore({ worldId, backupId, accessPolicy }) {
    const item = (await this.backups(worldId)).find(item => item.record.id === backupId);
    if (!item) fail('backup_not_found');
    assertStoredIdentity(worldId, item.record.snapshot);
    const saved = item.record.access;
    if (accessPolicy !== undefined && (saved != null || !['keep-current', 'reset'].includes(accessPolicy))) {
      fail('backup_access_policy_invalid');
    }
    const currentAccess = await readStoredAccess(this.worldDirectory(worldId));
    if (saved == null && currentAccess.users.length && accessPolicy === undefined) fail('backup_access_unknown');
    const state=item.record.snapshot.state;
    const supplied=item.record.designMaps||[];
    const required=requiredDesigns(state.preferences?.worldV2);
    if(!Array.isArray(supplied)||required.some(r=>!supplied.some(p=>matchesDesign(p,r))) ||
       supplied.some(r=>!required.some(p=>matchesDesign(p,r))&&!state.preferences.worldV2.scenes.some(s=>
         s.id===item.record.sceneId&&r?.id===s.mapPackage.id&&r.version===s.mapPackage.version &&
         (!s.mapPackage.fingerprint||r.fingerprint===s.mapPackage.fingerprint))))fail('backup_map_invalid');
    if (supplied.length) await this.preflightStoredState(state,{incomingDesigns:supplied});
    await this.recoverDesignMaps(supplied);
    await this.preflightStoredState(state);
    const restoredAccess = saved != null ? checkedAccess(saved)
      : accessPolicy === 'reset' ? createAccessState() : currentAccess;
    await this.backup({ worldId, reason: 'before-restore', access: currentAccess });
    const replacements = { 'world.json': Buffer.from(JSON.stringify(item.record.snapshot)), 'world.operations.ndjson': Buffer.alloc(0) };
    if (accessPolicy !== 'keep-current') replacements['users.json'] = Buffer.from(JSON.stringify(restoredAccess));
    const layout = this.restoreLayout(worldId);
    try { await commitStorageUpgrade(layout, replacements); }
    catch (error) {
      // The receipt keeps the complete old set. Roll back now; if interrupted,
      // initialize() performs the same verified recovery before serving data.
      await recoverStorageUpgrade(layout);
      throw error;
    }
    return { id: backupId, worldId };
  }
  // Scan once for the manager, without loading any rule module. A catalogue
  // may still show healthy campaigns on a partial read. Uninstall must not
  // treat an unreadable recovery point as evidence that a version is unused.
  async rulesetReferences({ activeSnapshot = null, strict = false, backups = null } = {}) {
    const references = new Map();
    function add(worldId, world, backupId) {
      if (!hasRulesetReference(world)) {
        if (strict) fail('world_ruleset_missing');
        return;
      }
      for (const { id, version } of [world.ruleset, resolveWorldRulesetReference(world)]) {
        references.set(JSON.stringify([id, version, worldId, backupId]), {
          id, version, worldId, ...(backupId && { backupId }),
        });
      }
    }
    async function scan(worldId, { snapshot, operationsFile, backupId }) {
      const world = snapshot?.state?.preferences?.worldV2;
      add(worldId, world, backupId);
      if (!operationsFile) return;
      // Current patches cannot rebind the World. Retain any explicit legacy
      // reference conservatively without applying it as a change of rules.
      const wal = createWorldWal({ filePath: operationsFile, applyPatch(state, patch) {
        if (patch?.world?.ruleset) add(worldId, { schemaVersion: world.schemaVersion, ruleset: patch.world.ruleset }, backupId);
        return state;
      } });
      await wal.replay({ revision: snapshot.revision, exploration: snapshot.exploration }, { repairTail: false });
    }
    await this.#scanWorldSnapshots({ activeSnapshot, strict, backups }, scan, descriptor => {
      if (descriptor.ruleset?.id && descriptor.ruleset.version) add(descriptor.id, descriptor);
    });
    return [...references.values()];
  }
  // A WAL can both add and release dependencies. Inspect its final canonical
  // state, never a stale checkpoint or the derived active-scene projection.
  async cardReferences({ ruleset, activeSnapshot = null, strict = true, backups = null } = {}) {
    if (typeof ruleset !== 'string' || !ruleset) fail('world_ruleset_missing');
    const references = new Map();
    await this.#scanWorldSnapshots({ activeSnapshot, strict, backups }, async (_id, { snapshot, operationsFile, backupId }) => {
      const world = snapshot?.state?.preferences?.worldV2;
      if (!hasRulesetReference(world)) {
        if (strict) fail('world_ruleset_missing');
        return;
      }
      if (world.ruleset.id !== ruleset) return;
      if (operationsFile && (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0)) fail('invalid_world');
      const current = operationsFile ? await replayStoredSnapshot(snapshot, operationsFile) : snapshot;
      for (const ref of cardReferencesForWorld(current.state.preferences.worldV2, { backupId })) {
        references.set(JSON.stringify(ref), ref);
      }
    });
    return [...references.values()];
  }
  async #scanWorldSnapshots({ activeSnapshot, strict, backups }, scan, onUnavailable) {
    if (activeSnapshot?.state?.preferences?.worldV2) await scan(activeSnapshot.worldId, { snapshot: activeSnapshot });
    for (const descriptor of this.catalog.worlds) {
      const { id } = descriptor, directory = this.worldDirectory(id);
      try {
        const snapshot = await readJson(path.join(directory, 'world.json'));
        assertStoredIdentity(id, snapshot);
        await scan(id, { snapshot, operationsFile: path.join(directory, 'world.operations.ndjson') });
      } catch (error) {
        if (strict) throw error;
        onUnavailable?.(descriptor);
      }
      try {
        for await (const item of retainedWorldSnapshots(directory, id, { includeWal: true })) await scan(id, item);
      } catch (error) { if (strict) throw error; }
    }
    for (const { record } of backups ?? await this.backups()) {
      await scan(record.worldId, { snapshot: record.snapshot, backupId: record.id });
    }
  }
  async references(ref, { type = 'map', activeSnapshot = null } = {}) {
    if (type === 'ruleset') {
      const refs = await this.rulesetReferences({ activeSnapshot, strict: true });
      return refs.filter(item => item.id === ref.id && item.version === ref.version);
    }
    const result = [];
    const inspect = (state, extra = {}) => {
      for (const reference of stateReferences(state)) {
        const used = this.maps?.referencesMap?.(ref, reference) ?? (reference.id === ref.id && reference.version === ref.version);
        if (used) result.push({ ...reference, ...extra });
      }
    };
    for (const descriptor of this.catalog.worlds) {
      const state = descriptor.id === activeSnapshot?.worldId ? activeSnapshot.state
        : (await this.readSnapshot(descriptor.id)).state;
      inspect(state);
      for await (const { snapshot, backupId } of retainedWorldSnapshots(this.worldDirectory(descriptor.id), descriptor.id)) inspect(snapshot?.state, { backupId });
    }
    if (activeSnapshot?.state && !this.catalog.worlds.some(entry => entry.id === activeSnapshot.worldId)) inspect(activeSnapshot.state);
    for (const { record } of await this.backups()) inspect(record.snapshot.state, { backupId: record.id });
    return result;
  }
  async retainsContent(reference) {
    for (const descriptor of this.catalog.worlds) {
      const mapDir = this.worldDirectory(descriptor.id);
      if (await hasRetainedContentReference({ worldFile: path.join(mapDir, 'world.json'), operationsFile: path.join(mapDir, 'world.operations.ndjson'), backupsDir: path.join(mapDir, 'backups') }, reference)) return true;
      for await (const { snapshot } of retainedWorldSnapshots(mapDir, descriptor.id)) if (collectContentReferences(snapshot).has(reference)) return true;
    }
    return (await this.backups()).some(item => collectContentReferences(item.record.snapshot).has(reference));
  }
}
