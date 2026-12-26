import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withScratch } from '../scripts/mcp-test-runtime.mjs';
import { ManagedWorldStore, writeManagedJson } from '../deployment/local-server/managed-worlds.mjs';
import { RuleCardStore } from '../deployment/local-server/rule-card-store.mjs';
import { commitStorageUpgrade } from '../deployment/local-server/storage-upgrade.mjs';
import { createWorldWal } from '../deployment/local-server/world-wal.mjs';
import { cardReferencesForWorld } from '../src/rule-cards/references.js';
import { createCardLibrary } from '../src/rule-cards/library.js';
import { applyWorldOperationPatch, WORLD_OPERATION_SCHEMA_VERSION } from '../src/world/operations.js';

const ruleset = 'islands';
const dependency = (packId, revision = 'r1') => ({ packId, revision });
const pack = (packId, ...extensions) => ({
  kind: 'rule-card-pack', version: 3, ruleset, packId, revision: 'r1', title: packId,
  compatibility: { rulesetVersion: '1.0.0', ...(extensions.length && { extensions }) },
  cards: [{ id: 'light', name: '灯火', templateId: 'text', description: '照亮海面' }],
});
const holding = source => ({ cardLibrary: [{ pack: source, instances: [
  { id: 'card-known', cardId: 'light', enabled: true, generation: 1, bindings: {}, overrides: {}, links: [] },
] }] });
const world = (id, ruleCardPacks = []) => ({
  id, name: id, schemaVersion: 4, ruleset: { id: ruleset, version: '1.0.0' }, ruleCardPacks,
  actors: [], scenes: [{ id: 'port', tokens: [] }],
});
const snapshot = data => ({
  schemaVersion: 1, revision: 1, worldId: data.id, state: { preferences: { worldV2: data } },
});
function fixture(run) {
  return withScratch(tmpdir(), 'rpgmap-extension-ref-', async root => {
    const store = await new ManagedWorldStore({ root }).initialize();
    async function seed(data) {
      const layout = store.restoreLayout(data.id);
      await writeManagedJson(join(layout.mapDir, 'world.json'), snapshot(data));
      await store.persistCatalog({ ...store.catalog, worlds: [...store.list(), { id: data.id, ruleset: data.ruleset }] });
      return layout;
    }
    return run(store, seed);
  });
}

test('only explicit external dependencies of world, learned and synthetic packs need a catalogue provider', () => {
  const base = pack('base');
  const data = world('雾港', [base, pack('signal', dependency('base'), dependency('tower'))]);
  const own = pack('lamp');
  own.compatibility.resources = ['spark'];
  data.actors.push({ id: 'm', name: '水手', system: holding(own) },
    { id: 'n', name: '领航员', system: holding(pack('route', dependency('base'), dependency('lamp'))) });
  data.scenes.push({ id: 'offshore', tokens: [{ id: 't', actorId: 'm',
    actorDelta: { system: holding(pack('tide', dependency('base', 'r2'))) } }] });
  const original = structuredClone(data);
  const refs = cardReferencesForWorld(data);
  assert.deepEqual(refs.map(r => [r.packId, r.revision, r.sourcePackId, r.sourceRevision]), [
    ['tower', 'r1', 'signal', 'r1'], ['lamp', 'r1', 'route', 'r1'], ['base', 'r2', 'tide', 'r1'],
  ]);
  assert.equal(refs[1].actorId, 'n');
  assert.match(refs[1].label, /雾港.*领航员.*route/);
  assert.equal(refs[2].actorId, 'm');
  assert.equal(refs[2].sceneId, 'offshore');
  assert.equal(refs[2].tokenId, 't');
  assert.deepEqual(data, original);
});

test('active, saved and backup references are scoped to each World and its exact rule version', () => fixture(async (store, seed) => {
  const shared = pack('market', dependency('goods'));
  const first = world('a', [shared]), activeSnapshot = snapshot(first);
  await seed(first);
  await seed(world('b', [shared, pack('goods')]));
  const legacy = world('c', [shared]);
  legacy.ruleset.version = '0.9.1';
  await seed(legacy);
  const unrelated = world('d', [shared]);
  unrelated.ruleset.id = 'elsewhere';
  await seed(unrelated);
  const backup = await store.backup({ worldId: 'a', snapshot: activeSnapshot });
  const backups = await store.backups();
  const refs = await store.cardReferences({ ruleset, activeSnapshot, backups });
  assert.deepEqual(refs.map(r => [r.worldId, r.rulesetVersion, r.backupId]), [
    ['a', '1.0.0', undefined], ['c', '0.9.1', undefined], ['a', '1.0.0', backup.id],
  ]);
  assert.ok(refs.at(-1).label.includes(backup.id));
  assert.ok((await store.cardReferences({ ruleset, activeSnapshot: snapshot(world('live', [shared])) }))
    .some(r => r.worldId === 'live'));
}));

test('uninstall checks replay the WAL without repairing it, including upgrade receipts and automatic backups', () =>
  fixture(async (store, seed) => {
    const data = world('saved', [pack('prior', dependency('old'))]);
    const layout = await seed(data);
    await writeManagedJson(join(layout.backupsDir, 'world.backup.test.json'), snapshot(data));
    const filePath = join(layout.mapDir, 'world.operations.ndjson');
    const wal = createWorldWal({ filePath, applyPatch: applyWorldOperationPatch });
    const actor = { id: 'recent', system: holding(pack('learned', dependency('chart'))) };
    await wal.append({ baseRevision: 1, revision: 2, operationId: 'learn',
      patch: { schemaVersion: WORLD_OPERATION_SCHEMA_VERSION, world: {
        ruleCardPacks: [], actors: { upsert: [actor] },
      } } });
    await appendFile(filePath, '{"torn":');
    const before = await readFile(filePath);
    const inspect = () => store.cardReferences({ ruleset, strict: true });
    const refs = await inspect();
    assert.deepEqual(refs.map(r => r.packId), ['chart', 'old']);
    assert.equal(refs[0].actorId, 'recent');
    assert.ok(refs[1].backupId.startsWith('automatic:'));
    assert.deepEqual(await readFile(filePath), before);
    const replacement = world('saved', [pack('after', dependency('new'))]);
    const receipt = await commitStorageUpgrade(layout, {
      'world.json': Buffer.from(JSON.stringify(snapshot(replacement))), 'world.operations.ndjson': Buffer.alloc(0),
    });
    const upgraded = await inspect();
    assert.ok(upgraded.some(r => r.backupId?.endsWith('/before') && r.packId === 'chart'));
    assert.ok(upgraded.some(r => r.backupId?.endsWith('/after') && r.packId === 'new'));
    await writeFile(join(receipt.backupDirectory, 'before', 'world.operations.ndjson'), '');
    await assert.rejects(inspect(), { code: 'backup_checksum_invalid' });
  }));

test('a damaged matching log cannot authorize removal and unrelated rule logs are never replayed', () => fixture(async (store, seed) => {
  const layout = await seed(world('damaged'));
  const log = join(layout.mapDir, 'world.operations.ndjson');
  await writeFile(log, '{"broken":true}\n');
  await assert.rejects(store.cardReferences({ ruleset }), { code: 'world_wal_corrupt' });
  assert.deepEqual(await store.cardReferences({ ruleset: 'another' }), []);
  assert.equal(await readFile(log, 'utf8'), '{"broken":true}\n');
}));

test('a dormant character blocks removing, hiding or replacing its dependency until the world supplies it', () =>
  fixture(async (store, seed) => {
    const cardLibrary = createCardLibrary({ ruleset, rulesetVersion: '1.0.0' });
    const rule = { id: ruleset, version: '1.0.0', actor: { cardLibrary } };
    const cards = new RuleCardStore({
      root: join(store.root, 'compendiums', '.cards'),
      references: id => store.cardReferences({ ruleset: id, strict: true }),
    });
    const gm = { role: 'gm' }, visibility = 'players', provider = pack('chart');
    await cards.install(rule, { pack: provider, visibility }, gm);
    const data = world('dormant');
    data.actors.push({ id: 'a', name: '舵手', system: holding(pack('voyage', dependency('chart'))) });
    const layout = await seed(data);
    const index = join(cards.directory(rule), 'index.json'), before = await readFile(index);
    const expected = { revision: 'r1', visibility };
    const remove = { remove: 'chart', expected };
    for (const request of [
      remove, { pack: provider, visibility: 'gm', expected },
      { pack: { ...provider, revision: 'r2' }, visibility, expected },
    ]) {
      await assert.rejects(cards.install(rule, request, gm), {
        code: 'document_field_conflict', message: /dormant.*舵手.*voyage.*chart/,
      });
      assert.deepEqual(await readFile(index), before);
    }
    data.ruleCardPacks = [provider];
    await writeManagedJson(join(layout.mapDir, 'world.json'), snapshot(data));
    assert.equal((await cards.install(rule, remove, gm)).removed, 1);
    await cards.validateWorld(rule, data);
    await assert.rejects(cards.validateWorld(rule, { ...data, ruleCardPacks: [] }), /chart/);
  }));

test('only a legacy unpinned provider can satisfy a different version of the same rule', () =>
  fixture(async (store, seed) => {
    const cardLibrary = createCardLibrary({ ruleset, rulesetVersion: '1.0.0' });
    const rule = { id: ruleset, version: '1.0.0', actor: { cardLibrary } };
    const old = pack('old-chart'), pinned = pack('new-chart');
    delete old.compatibility;
    const remote = world('second', [pack('crossing', dependency(old.packId), dependency(pinned.packId))]);
    remote.ruleset.version = '2.0.0';
    remote.ruleCardPacks[0].compatibility.rulesetVersion = remote.ruleset.version;
    await seed(remote);
    const cards = new RuleCardStore({
      root: join(store.root, 'compendiums', '.cards'),
      references: id => store.cardReferences({ ruleset: id }),
    });
    const gm = { role: 'gm' }, visibility = 'players', expected = { revision: 'r1', visibility };
    await cards.install(rule, { changes: [old, pinned].map(pack => ({ pack, visibility })) }, gm);
    await assert.rejects(cards.install(rule, { remove: old.packId, expected }, gm), /second.*crossing.*old-chart/);
    assert.equal((await cards.install(rule, { remove: pinned.packId, expected }, gm)).removed, 1);
  }));
