import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAccessState, createBoundUser, verifyPlayerKey } from '../deployment/local-server/access-control.mjs';
import { emptyExploration, enqueueExploration, explorationDelta, finishExplorationChunk } from '../deployment/local-server/exploration-queue.mjs';
import { ManagedWorldStore, writeManagedJson } from '../deployment/local-server/managed-worlds.mjs';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';
import { assertWorldState } from '../deployment/local-server/world-schema.mjs';
import { createWorldWal } from '../deployment/local-server/world-wal.mjs';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { createDefaultActor } from '../src/actor/model.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { infiniteHorrorRuleset as ruleset } from '../src/rulesets/infinite-horror/index.js';
import { applyWorldOperationPatch, applyWorldOperations, createWorldOperationPatch } from '../src/world/operations.js';

const json = async file => JSON.parse(await readFile(file, 'utf8'));
async function sample(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-backup-compat-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const maps = await new MapPackageStore({ root: path.join(root, 'packages', 'maps') }).initialize();
  const mapPackage = await maps.install(buildMapArchive({ data: createMinimalReferencePackage() }));
  const open = () => new ManagedWorldStore({ root, maps, rulesets: { get: async () => ruleset }, validateState: assertWorldState }).initialize();
  const store = await open();
  const { id: worldId } = await store.create({ name: 'A', ruleset, mapPackage });
  const file = name => path.join(store.worldDirectory(worldId), name);
  const world = file('world.json'), users = file('users.json'), log = file('world.operations.ndjson');
  const backup = () => store.backup({ worldId });
  const restore = (id, accessPolicy) => store.restore({ worldId, backupId: id, accessPolicy });
  const readBackup = id => path.join(root, 'backups', id + '.json');
  async function editBackup(id, modify) {
    const file = readBackup(id), { record } = await json(file);
    modify(record);
    const checksum = createHash('sha256').update(JSON.stringify(record)).digest('hex');
    await writeManagedJson(file, { record, checksum });
  }
  return { store, open, worldId, world, users, log, backup, restore, editBackup, readBackup };
}

test('a backup replays pending revisions and exploration without rewriting the inactive world or torn WAL tail', async t => {
  const f = await sample(t);
  const original = await readFile(f.world);
  const { state } = JSON.parse(original);
  const changed = applyWorldOperations(state, [{ type: 'world.rename', payload: { name: 'B' } }], { ruleset }).state;
  const wal = createWorldWal({ filePath: f.log, applyPatch: applyWorldOperationPatch });
  const exploration = emptyExploration(), results = [{ operationId: 'rename', revision: 1, results: [] }];
  await wal.append({ baseRevision: 0, revision: 1, operationId: 'rename', patch: createWorldOperationPatch(state, changed),
    results, explorationDelta: { schemaVersion: 1, replace: exploration } });
  await appendFile(f.log, '{"incomplete":');
  const bytes = await readFile(f.log);
  const { id } = await f.backup();
  const { snapshot } = (await json(f.readBackup(id))).record;
  assert.equal(snapshot.revision, 1);
  assert.equal(snapshot.state.preferences.worldV2.name, 'B');
  assert.deepEqual(snapshot.exploration, exploration);
  assert.deepEqual(snapshot.recentStatusOperations, results);
  assert.deepEqual(await readFile(f.world), original);
  assert.deepEqual(await readFile(f.log), bytes);
  await f.restore(id);
  assert.deepEqual(await json(f.world), snapshot);
  assert.equal((await readFile(f.log)).length, 0);
  const previous = (await (await f.open()).backups(f.worldId)).find(item => item.record.reason === 'before-restore');
  assert.deepEqual(previous.record.snapshot, snapshot);
});

test('a broken complete WAL entry blocks an inactive backup and rollback backup without losing either file', async t => {
  const f = await sample(t);
  const { id } = await f.backup();
  const world = await readFile(f.world);
  const bad = '{"revision":1}\n';
  await writeFile(f.log, bad);
  await assert.rejects(f.backup(), { code: 'world_wal_corrupt' });
  await assert.rejects(f.restore(id), { code: 'world_wal_corrupt' });
  assert.deepEqual(await readFile(f.world), world);
  assert.equal(await readFile(f.log, 'utf8'), bad);
  assert.equal((await f.store.backups()).length, 1);
});

test('a world with no players yet records explicit empty access and can recover the later bindings', async t => {
  const f = await sample(t);
  const { id } = await f.backup();
  assert.deepEqual((await json(f.readBackup(id))).record.access, createAccessState());
  const { user, playerKey } = createBoundUser({ name: 'Later' });
  const later = { ...createAccessState(), revision: 2, users: [user] };
  await writeManagedJson(f.users, later);
  await f.restore(id);
  assert.deepEqual(await json(f.users), createAccessState());
  const reopened = await f.open();
  const previous = (await reopened.backups(f.worldId)).find(item => item.record.reason === 'before-restore');
  await reopened.restore({ worldId: f.worldId, backupId: previous.record.id });
  assert.deepEqual(await json(f.users), later);
  assert.equal(verifyPlayerKey((await json(f.users)).users[0], playerKey), true);
});

test('an old backup without access requires a deliberate choice before retaining or dropping current player access', async t => {
  const f = await sample(t);
  const { id } = await f.backup();
  await f.editBackup(id, record => { record.access = null; });
  const original = await readFile(f.readBackup(id));
  const { user } = createBoundUser({ name: 'Existing' });
  const later = { ...createAccessState(), revision: 2, users: [user] };
  await writeManagedJson(f.users, later);
  await assert.rejects(f.restore(id), { code: 'backup_access_unknown' });
  assert.equal((await f.store.backups()).length, 1);
  assert.deepEqual(await json(f.users), later);
  await f.restore(id, 'keep-current');
  assert.deepEqual(await json(f.users), later);
  await f.restore(id, 'reset');
  assert.deepEqual(await json(f.users), createAccessState());
  assert.deepEqual(await readFile(f.readBackup(id)), original);
});

test('after mixed WAL versions the restored canonical actor, projection and exploration cursor all match the last ACK', async t => {
  const f = await sample(t);
  const { state } = await json(f.world);
  const actor = createDefaultActor({ id: 'hero', name: 'Hero', ruleset });
  const actorState = applyWorldOperations(state, [{ type: 'actor.upsert', payload: { actor } }], { ruleset }).state;
  const updated = applyWorldOperations(actorState, [{ type: 'world.rename', payload: { name: 'Final' } }], { ruleset }).state;
  const wal = createWorldWal({ filePath: f.log, applyPatch: applyWorldOperationPatch });
  const started = enqueueExploration(emptyExploration(), {
    map: { width: 1000, height: 800, metersPerUnit: 1 }, occluders: [], lights: [],
  }, { id: 'path', sceneId: state.preferences.worldV2.activeSceneId, partyId: 'party', tokenId: 'later-removed',
    createdRevision: 1, vagueRangeMeters: 20, path: [{ x: 100, y: 100 }, { x: 110, y: 100 }] });
  const progressed = finishExplorationChunk(started, { ...started.jobs.path, fromCursor: 0, cursor: 1 });
  await wal.append({ baseRevision: 0, revision: 1, operationId: 'add-actor',
    patch: { ...createWorldOperationPatch(state, actorState), schemaVersion: 3 },
    explorationDelta: { schemaVersion: 1, replace: started } });
  await wal.append({ baseRevision: 1, revision: 2, operationId: 'rename',
    patch: createWorldOperationPatch(actorState, updated), explorationDelta: explorationDelta(started, progressed) });
  const { id } = await f.backup();
  await f.restore(id);
  const restored = await json(f.world);
  assert.equal(restored.revision, 2);
  assert.equal(restored.state.preferences.worldV2.name, 'Final');
  assert.deepEqual(restored.exploration, progressed);
  assert.deepEqual(restored.state.preferences.worldV2.actors.map(a => a.id), ['hero']);
  assert.deepEqual(restored.state.preferences.entitySystem.actors.map(a => a.id), ['hero']);
});

test('legacy backups without access cannot be confused with a known empty table or an invalid policy', async t => {
  const f = await sample(t);
  await writeManagedJson(f.users, { ...createAccessState(), revision: 7 });
  const { id } = await f.backup();
  await assert.rejects(f.restore(id, 'keep-current'), { code: 'backup_access_policy_invalid' });
  await f.editBackup(id, record => { delete record.access; });
  await assert.rejects(f.restore(id, 'keep'), { code: 'backup_access_policy_invalid' });
  await f.restore(id);
  assert.deepEqual(await json(f.users), { ...createAccessState(), revision: 7 });
  await writeManagedJson(f.users, { ...createAccessState(), users: [createBoundUser({ name: 'Player' }).user] });
  await assert.rejects(f.restore(id), { code: 'backup_access_unknown' });
});

test('current or saved corrupt access cannot become an empty or unknown player list', async t => {
  const f = await sample(t);
  const { id } = await f.backup();
  const before = await readFile(f.world);
  await f.editBackup(id, record => { record.access = { users: 'broken' }; });
  await assert.rejects(f.restore(id), { code: 'invalid_access' });
  await writeManagedJson(f.users, null);
  await assert.rejects(f.backup(), { code: 'invalid_access' });
  await assert.rejects(f.restore(id), { code: 'invalid_access' });
  assert.equal((await f.store.backups()).length, 1);
  assert.deepEqual(await readFile(f.world), before);
  assert.equal(await json(f.users), null);
});

test('legacy backup validation is detached and leaves the old schema available for the startup transaction', async t => {
  const f = await sample(t);
  const { id } = await f.backup();
  await f.editBackup(id, ({ snapshot }) => {
    const world = snapshot.state.preferences.worldV2;
    world.schemaVersion = 3;
    world.ruleset.version = '1.0.0';
  });
  const saved = (await json(f.readBackup(id))).record.snapshot;
  await f.restore(id);
  assert.deepEqual(await json(f.world), saved);
  const loaded = await f.store.activate(f.worldId);
  assert.equal(loaded.state.preferences.worldV2.schemaVersion, 4);
  assert.equal(loaded.state.preferences.worldV2.ruleset.version, '1.1.0');
  assert.deepEqual(await json(f.world), saved);
});
