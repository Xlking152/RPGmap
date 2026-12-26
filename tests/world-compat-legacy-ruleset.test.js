import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, readdir, rename, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { withScratch } from '../scripts/mcp-test-runtime.mjs';
import { createAccessState, createBoundUser } from '../deployment/local-server/access-control.mjs';
import { ManagedWorldStore, writeManagedJson } from '../deployment/local-server/managed-worlds.mjs';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';
import { buildRulesetArchive } from '../deployment/local-server/ruleset-store.mjs';
import { commitStorageUpgrade } from '../deployment/local-server/storage-upgrade.mjs';
import { createWorldWal } from '../deployment/local-server/world-wal.mjs';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperationPatch } from '../src/world/operations.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';

const current = { id: 'infinite-horror', version: '1.1.0' };
const old = { ...current, version: '1.0.0' };
const json = async file => JSON.parse(await readFile(file, 'utf8'));

// Launch the actual server against only this test's files. A failed boot
// must be observable without relying on a browser or an existing GM.
async function server(root, run) {
  const secret = randomUUID();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^RPGMAP_/i.test(key)));
  const child = spawn(process.execPath, [resolve('deployment/local-server/server.mjs')], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...env, HOST: '127.0.0.1', PORT: '0', NODE_ENV: 'test', RPGMAP_MANAGER_SECRET: secret,
      RPGMAP_DATA_DIR: root, RPGMAP_DISCOVERY_DIR: join(root, 'discovery'), RPGMAP_MCP_ENABLED: '0',
      RPGMAP_COMPENDIUMS_DIR: join(root, 'compendiums'), RPGMAP_BUNDLED_COMPENDIUM_DIR: resolve('packs') },
  });
  const exited = once(child, 'close');
  let stderr = '', log = '', timer;
  child.stderr.on('data', chunk => { stderr += chunk; });
  try {
    const url = await new Promise((accept, reject) => {
      timer = setTimeout(() => reject(new Error('Managed server startup timed out')), 20000);
      child.stdout.on('data', chunk => {
        log += chunk;
        const match = log.match(/Local\s+: (http:\/\/127\.0\.0\.1:\d+)\s/);
        if (match) accept(match[1]);
      });
      exited.then(() => reject(new Error(stderr)), reject);
    });
    const manage = async (route, data, method = data ? 'POST' : 'GET') => {
      const response = await fetch(url + '/api/manage/' + route, {
        method,
        headers: { Origin: url, 'x-rpgmap-manager': secret }, signal: AbortSignal.timeout(15000),
        ...(data && { body: data instanceof Uint8Array ? data : JSON.stringify(data) }),
      });
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(JSON.stringify(result)), { code: result.error });
      return result;
    };
    return await run(manage, async () => (await fetch(url + '/api/health', { signal: AbortSignal.timeout(15000) })).json(), () => log);
  } finally {
    clearTimeout(timer);
    if (child.connected) child.send('rpgmap.shutdown', () => {});
    const stop = setTimeout(() => child.kill(), 6000);
    try { await exited; } finally { clearTimeout(stop); }
  }
}

function fixture(run) {
  return withScratch(tmpdir(), 'rpgmap-legacy-rule-', async dir => {
    const root = join(dir, 'data'), source = join(dir, 'old-map');
    const maps = await new MapPackageStore({ root: join(root, 'packages', 'maps') }).initialize();
    const mapPackage = maps.get(await maps.install(buildMapArchive({ data: createMinimalReferencePackage() })));
    const catalog = join(root, 'config', 'catalog.json');
    const stored = id => join(root, 'worlds', id, 'world.json');
    const world = (id, schemaVersion, ruleset = infiniteHorrorRuleset) => {
      const state = createInitialState(mapPackage);
      const value = createWorldV2FromRuntimeState(state, { mapPackage, ruleset, worldId: id, worldName: id });
      const snapshot = projectWorldV2ToRuntimeState(state, value, { mapPackage, ruleset });
      if (ruleset === infiniteHorrorRuleset) Object.assign(snapshot.preferences.worldV2, {
        schemaVersion, ruleset: old, statusDefinitions: [
          { ...ruleset.statuses.definitions[0], name: 'outdated' },
          { ...ruleset.statuses.definitions[0], id: 'campaign-status', name: 'kept', builtIn: false },
        ],
      });
      return { schemaVersion: 1, revision: 7, worldId: id, state: snapshot };
    };
    const seed = async (activeWorldId, ...snapshots) => {
      const worlds = [];
      for (const snapshot of snapshots) {
        const { id, name, ruleset } = snapshot.state.preferences.worldV2;
        await mkdir(join(root, 'worlds', id), { recursive: true });
        await writeFile(stored(id), JSON.stringify(snapshot));
        worlds.push({ id, name, ruleset });
      }
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(catalog, JSON.stringify({ schemaVersion: 1, activeWorldId, worlds }));
    };
    return run({ root, source, catalog, stored, world, seed, mapPackage: { id: mapPackage.id, version: mapPackage.version } });
  });
}

function checkUpgraded(snapshot, revision, customName = 'kept') {
  const { worldV2, entitySystem } = snapshot.state.preferences;
  assert.equal(snapshot.revision, revision);
  assert.equal(worldV2.schemaVersion, 4);
  assert.deepEqual(worldV2.ruleset, current);
  assert.deepEqual(entitySystem.statusDefinitions, worldV2.statusDefinitions);
  assert.deepEqual(worldV2.statusDefinitions.map(d => [d.id, d.name]),
    [...infiniteHorrorRuleset.statuses.definitions.map(d => [d.id, d.name]), ['campaign-status', customName]]);
}

test('Schema 2 startup selects the migrated ruleset before lookup, backs up the original and repairs the catalogue', () =>
  fixture(async ({ root, stored, world, seed, catalog }) => {
    const legacy = world('active', 2);
    await seed('active', legacy);
    const backups = join(root, 'worlds', 'active', 'backups');
    await server(root, async manage => {
      assert.deepEqual((await manage('catalog')).worlds[0].ruleset, current);
      checkUpgraded(await json(stored('active')), 7);
    });
    const upgraded = (await readdir(backups)).filter(name => name.startsWith('upgrade-'));
    assert.equal(upgraded.length, 1);
    assert.deepEqual(await json(join(backups, upgraded[0], 'before', 'world.json')), legacy);
    // Simulate interruption after snapshot publication and before catalogue replacement.
    const stale = await json(catalog);
    stale.worlds[0].ruleset = old;
    await writeFile(catalog, JSON.stringify(stale));
    await server(root, async () => assert.deepEqual((await json(catalog)).worlds[0].ruleset, current));
    assert.deepEqual((await readdir(backups)).filter(name => name.startsWith('upgrade-')), upgraded);
  }));

for (const kind of ['import', 'import-directory']) {
  test('Managed ' + kind + ' resolves only known Schema 2/3 rule upgrades, independently of the active PF1e world', () =>
    fixture(async ({ root, stored, world, seed, source }) => {
      await seed('pf', world('pf', 4, pf1eRuleset));
      await mkdir(source);
      await server(root, async manage => {
        for (const schema of [2, 3, 4]) {
          const snapshot = world('import-' + schema, schema);
          await writeFile(join(source, 'world.json'), JSON.stringify(snapshot));
          const submit = () => manage('worlds/' + kind, kind === 'import' ? snapshot : { directory: source });
          if (schema === 4) await assert.rejects(submit(), { code: 'ruleset_version_incompatible' });
          else {
            const imported = await submit();
            assert.deepEqual(imported.ruleset, current);
            checkUpgraded(await json(stored(imported.id)), 0);
          }
          assert.deepEqual(await json(join(source, 'world.json')), snapshot);
        }
        assert.equal((await manage('catalog')).worlds.length, 3);
      });
    }));
}

test('Activation preflights a detached Schema 3 world, leaving the original for the next startup transaction', () =>
  fixture(async ({ root, stored, world, seed, catalog }) => {
    const legacy = world('legacy', 3);
    const unknown = world('unknown', 3);
    unknown.state.preferences.worldV2.ruleset = { ...old, version: '0.9.9' };
    const broken = world('bad-height', 3);
    broken.state.preferences.worldV2.scenes[0].featureStates = { wall: { custom: { blockingHeightFt: 'oops' } } };
    await seed(null, legacy, unknown, world('exact', 4), broken);
    const directory = join(root, 'worlds', 'legacy');
    const filePath = join(directory, 'world.operations.ndjson');
    const statusDefinitions = structuredClone(legacy.state.preferences.worldV2.statusDefinitions);
    statusDefinitions[1].name = 'replayed';
    await createWorldWal({ filePath, applyPatch: applyWorldOperationPatch }).append({
      baseRevision: 7, revision: 8, operationId: 'last-legacy-change',
      patch: { schemaVersion: 3, world: { statusDefinitions } },
    });
    const beforeWal = await readFile(filePath);
    await server(root, async manage => {
      for (const worldId of ['exact', 'unknown']) {
        await assert.rejects(manage('worlds/activate', { worldId }), { code: 'ruleset_version_incompatible' });
        assert.equal((await json(catalog)).activeWorldId, null);
      }
      await assert.rejects(manage('worlds/activate', { worldId: broken.worldId }), { code: 'world_metric_migration_invalid' });
      assert.equal((await json(catalog)).activeWorldId, null);
      assert.deepEqual(await json(stored(broken.worldId)), broken);
      assert.equal((await manage('worlds/activate', { worldId: 'legacy' })).restartRequired, true);
    });
    assert.deepEqual(await json(stored('legacy')), legacy);
    assert.deepEqual(await readFile(filePath), beforeWal);
    assert.deepEqual((await json(catalog)).worlds.find(item => item.id === 'legacy').ruleset, old);
    await server(root, async manage => {
      const active = await manage('catalog');
      assert.equal(active.activeWorldId, 'legacy');
      assert.deepEqual(active.worlds.find(item => item.id === 'legacy').ruleset, current);
      checkUpgraded(await json(stored('legacy')), 8, 'replayed');
      assert.equal((await readFile(filePath)).length, 0);
      const upgrade = (await readdir(join(directory, 'backups'))).find(name => name.startsWith('upgrade-'));
      assert.deepEqual(await readFile(join(directory, 'backups', upgrade, 'before', 'world.operations.ndjson')), beforeWal);
    });
  }));

test('a custom status collision rejects activation and import before changing the original or its catalogue', () =>
  fixture(async ({root,stored,world,seed,catalog})=>{
    const raw = world('custom-status',3);
    const status = raw.state.preferences.worldV2.statusDefinitions[0];
    Object.assign(status,{builtIn:false,name:'玩家自定义状态'});
    await seed(null,raw);
    const snapshot = await readFile(stored(raw.worldId));
    const previous = await readFile(catalog);
    await server(root,async manage=>{
      const conflict = {code:'world_status_definition_conflict'};
      await assert.rejects(manage('worlds/activate',{worldId:raw.worldId}),conflict);
      await assert.rejects(manage('worlds/import',raw),conflict);
      assert.deepEqual(await readFile(stored(raw.worldId)),snapshot);
      assert.deepEqual(await readFile(catalog),previous);
    });
  }));

test('Schema 4 startup refuses a missing exact legacy version without rewriting the world', () =>
  fixture(async ({ root, stored, world, seed }) => {
    const original = world('exact', 4);
    await seed('exact', original);
    await assert.rejects(server(root, async () => assert.fail('Unexpected fallback')), /ruleset_version_incompatible/);
    assert.deepEqual(await json(stored('exact')), original);
  }));

test('A truncated inactive ruleset is isolated, leaves worlds intact and can be repaired by the original archive', () =>
  fixture(async ({ root, catalog, stored, mapPackage }) => {
    const entry = await readFile(new URL('../src/rulesets/minimal/index.js', import.meta.url), 'utf8');
    const bytes = buildRulesetArchive({ ruleset: minimalRuleset, entry });
    const pf = { id: pf1eRuleset.id, version: pf1eRuleset.version };
    const minimal = { id: minimalRuleset.id, version: minimalRuleset.version };
    const { first, second, fingerprint } = await server(root, async manage => {
      const { fingerprint } = await manage('rulesets', bytes);
      const first = await manage('worlds', { name: 'Minimal', ruleset: minimal, mapPackage });
      const second = await manage('worlds', { name: 'PF1e', ruleset: pf, mapPackage });
      await manage('worlds/activate', { worldId: second.id });
      return { first, second, fingerprint };
    });
    const checkPF = async (manage, health) => {
      const { world } = await health();
      assert.equal(world.worldId, second.id);
      assert.deepEqual(world.ruleset, pf);
      assert.equal((await manage('catalog')).activeWorldId, second.id);
    };
    await server(root, checkPF);
    const archive = join(root, 'packages', 'rulesets', minimal.id, minimal.version, 'package.rpgrules');
    assert.deepEqual(await readFile(archive), bytes);
    const users = join(root, 'worlds', first.id, 'users.json');
    const { user } = createBoundUser({ name: 'private-player' });
    await writeManagedJson(users, { ...createAccessState(), users: [user] });
    const protectedFiles = [catalog, stored(first.id), stored(second.id), users];
    const snapshots = () => Promise.all(protectedFiles.map(file => readFile(file)));
    const before = await snapshots();
    await truncate(archive, 24);
    const corrupt = await readFile(archive);
    await server(root, async (manage, health) => {
      await checkPF(manage, health);
      const listing = await manage('catalog');
      const code = 'ruleset_archive_corrupt';
      assert.equal(listing.unavailableRulesets.length, 1);
      const [problem] = listing.unavailableRulesets;
      assert.equal(problem.id, minimal.id);
      assert.equal(problem.version, minimal.version);
      assert.equal(problem.code, code);
      assert.equal(problem.fingerprint, fingerprint);
      assert.equal(problem.repairable, true);
      assert.ok(problem.message);
      assert.deepEqual(problem.dependencies, []);
      assert.ok(problem.references.some(item => item.worldId === first.id));
      const missing = listing.worlds.find(w => w.id === first.id).missingDependencies;
      assert.deepEqual(missing.map(({ id, version, code }) => ({ id, version, code })), [{ ...minimal, code }]);
      assert.ok(!listing.worlds.find(w => w.id === second.id).missingDependencies?.length);
      const diagnostics = JSON.stringify([listing.unavailableRulesets, listing.rulesets.map(r => r.references),
        listing.worlds.map(w => w.missingDependencies)]);
      for (const privateValue of [user.name, user.playerKeyHash, JSON.stringify(root).slice(1, -1), root.replaceAll('\\', '/')]) {
        assert.ok(!diagnostics.includes(privateValue));
      }
      await assert.rejects(manage('worlds/activate', { worldId: first.id }), { code });
      await assert.rejects(manage('rulesets?' + new URLSearchParams(minimal), null, 'DELETE'), { code: 'ruleset_package_in_use' });
      const changed = buildRulesetArchive({ ruleset: minimalRuleset, entry: entry + '\n// different' });
      await assert.rejects(manage('rulesets', changed), { code: 'ruleset_package_version_conflict' });
      assert.deepEqual(await readFile(archive), corrupt);
      await checkPF(manage, health);
      const repaired = await manage('rulesets', bytes);
      assert.equal(repaired.repaired, true);
      assert.equal(repaired.fingerprint, fingerprint);
      const recovered = await manage('catalog');
      assert.deepEqual(recovered.unavailableRulesets, []);
      assert.ok(!recovered.worlds.find(w => w.id === first.id).missingDependencies?.length);
    });
    assert.deepEqual(await snapshots(), before);
    assert.deepEqual(await readFile(archive), bytes);
    await server(root, async (manage, health) => {
      await checkPF(manage, health);
      assert.ok((await manage('catalog')).rulesets.some(r => r.id === minimal.id && r.version === minimal.version));
      assert.equal((await manage('worlds/activate', { worldId: first.id })).restartRequired, true);
    });
    await server(root, async (_, health) => {
      const saved = (await health()).world;
      assert.equal(saved.worldId, first.id);
      assert.deepEqual(saved.ruleset, { ...minimal, fingerprint });
      assert.equal((await json(users)).users[0].playerKeyHash, user.playerKeyHash);
    });
  }));

test('managed worlds pin same-id package versions through switches and only unreferenced versions can be removed', () =>
  fixture(async ({ root, stored, mapPackage }) => {
    const entry = await readFile(new URL('../src/rulesets/minimal/index.js', import.meta.url), 'utf8');
    const [one, two, free, saved] = ['1.0.0', '1.1.0', '1.2.0', '1.3.0'].map(version => ({ id: minimalRuleset.id, version }));
    const pack = ref => buildRulesetArchive({ ruleset: { ...minimalRuleset, ...ref },
      entry: entry.replace("version: '1.0.0'", "version: '" + ref.version + "'") +
        '\nconsole.log("fixture-loaded:' + ref.version + '");' });
    const remove = (manage, ref) => manage('rulesets?' + new URLSearchParams(ref), null, 'DELETE');
    const fingerprints = new Map();
    const { a, b } = await server(root, async manage => {
      for (const ref of [one, two, free, saved]) {
        const installed = await manage('rulesets', pack(ref));
        fingerprints.set(ref.version, installed.fingerprint);
      }
      await assert.rejects(manage('worlds', { name: 'Stale', ruleset: { ...one, fingerprint: fingerprints.get(two.version) },
        mapPackage }), { code: 'ruleset_package_version_conflict' });
      const a = await manage('worlds', { name: 'A', ruleset: one, mapPackage });
      const b = await manage('worlds', { name: 'B', ruleset: two, mapPackage });
      await manage('worlds/backup', { worldId: a.id });
      assert.equal((await manage('worlds/activate', { worldId: a.id })).restartRequired, true);
      return { a, b };
    });
    // Simulate a campaign migrated away from an older version. Its sole
    // remaining dependency is the separate retained recovery point.
    const store = await new ManagedWorldStore({ root }).initialize();
    const previous = await json(stored(b.id));
    previous.state.preferences.worldV2.ruleset = saved;
    await store.backup({ worldId: b.id, snapshot: previous });
    const personal = join(root, 'compendiums', one.id, 'personal-notes.txt');
    await mkdir(join(root, 'compendiums', one.id), { recursive: true });
    await writeFile(personal, 'private notes');
    for (const [active, next] of [[a, b], [b, a], [a, null]]) {
      await server(root, async (manage, health, readLog) => {
        const listing = await manage('catalog');
        assert.equal(listing.activeWorldId, active.id);
        assert.deepEqual((await health()).world.ruleset, { ...active.ruleset, fingerprint: fingerprints.get(active.ruleset.version) });
        for (const ref of [one, two, saved]) await assert.rejects(remove(manage, ref), { code: 'ruleset_package_in_use' });
        if (next === b) {
          assert.equal((await remove(manage, free)).removed, true);
          await assert.rejects(manage('worlds', { name: 'Missing', ruleset: free, mapPackage }), { code: 'ruleset_version_incompatible' });
        }
        assert.deepEqual((await manage('catalog')).rulesets.filter(rule => rule.id === one.id).map(item => item.version).sort(),
          [one.version, two.version, saved.version]);
        // Reading the catalogue and checking references must not run code
        // from any unrelated version or backup-only package on this boot.
        assert.deepEqual([...readLog().matchAll(/fixture-loaded:([\d.]+)/g)].map(match => match[1]), [active.ruleset.version]);
        if (next) assert.equal((await manage('worlds/activate', { worldId: next.id })).restartRequired, true);
      });
      assert.deepEqual((await json(stored(a.id))).state.preferences.worldV2.ruleset, one);
      assert.deepEqual((await json(stored(b.id))).state.preferences.worldV2.ruleset, two);
      assert.equal(await readFile(personal, 'utf8'), 'private notes');
    }
  }));

test('a missing version used only by a recovery point protects its dependencies, unlike unreferenced history', () =>
  fixture(async ({ root, stored, world, seed }) => {
    await seed('pf', world('pf', 4, pf1eRuleset));
    const entry = await readFile(new URL('../src/rulesets/minimal/index.js', import.meta.url), 'utf8');
    const base = { id: minimalRuleset.id, version: minimalRuleset.version };
    const child = { id: 'minimal-expansion-test', version: base.version };
    const remove = (manage, ref) => manage('rulesets?' + new URLSearchParams(ref), null, 'DELETE');
    const expansion = await server(root, async manage => {
      const core = await manage('rulesets', buildRulesetArchive({ ruleset: minimalRuleset, entry }));
      const bytes = buildRulesetArchive({ ruleset: { ...minimalRuleset, ...child },
        entry: entry.replace(minimalRuleset.id, child.id), metadata: { dependencies: [{ ...base, fingerprint: core.fingerprint }] } });
      await manage('rulesets', bytes);
      // An ordinary uninstall must release the dependency despite its permanent fingerprint receipt.
      assert.equal((await remove(manage, child)).removed, true);
      assert.equal((await remove(manage, base)).removed, true);
      await manage('rulesets', buildRulesetArchive({ ruleset: minimalRuleset, entry }));
      await manage('rulesets', bytes);
      return bytes;
    });
    const store = await new ManagedWorldStore({ root }).initialize();
    const previous = await json(stored('pf'));
    previous.state.preferences.worldV2.ruleset = child;
    const point = await store.backup({ worldId: 'pf', snapshot: previous });
    const directory = join(root, 'packages', 'rulesets', child.id, child.version);
    await rename(directory, join(root, 'displaced-version'));
    const before = await readFile(stored('pf'));
    await server(root, async manage => {
      const listing = await manage('catalog');
      const missing = listing.unavailableRulesets.find(rule => rule.id === child.id);
      assert.equal(missing.code, 'ruleset_package_missing');
      assert.ok(missing.references.some(ref => ref.backupId === point.id));
      assert.ok(listing.rulesets.find(rule => rule.id === base.id).references.some(ref => ref.rulesetId === child.id));
      await assert.rejects(remove(manage, base), { code: 'ruleset_package_in_use' });
      assert.equal((await manage('rulesets', expansion)).repaired, true);
      assert.deepEqual((await manage('catalog')).unavailableRulesets, []);
    });
    assert.deepEqual(await readFile(stored('pf')), before);
  }));

test('read-only dependency scan protects original and migrated references in checkpoints, WAL and recovery sets', () =>
  fixture(async ({ root, stored, world, seed }) => {
    const legacy = world('legacy', 3);
    const exact = world('exact', 4);
    const other = world('other', 4, pf1eRuleset);
    await seed(null, legacy, exact, other);
    const store = await new ManagedWorldStore({ root }).initialize();
    const layout = store.restoreLayout('legacy');
    const automatic = join(layout.backupsDir, 'world.backup.test.json');
    const filePath = join(layout.mapDir, 'world.operations.ndjson');
    const walRef = { id: 'fixture', version: '2.0.1' };
    await writeManagedJson(automatic, legacy);
    const { id } = await store.backup({ worldId: 'legacy' });
    await createWorldWal({ filePath, applyPatch: applyWorldOperationPatch }).append({
      baseRevision: 7, revision: 8, operationId: 'old-schema',
      patch: { schemaVersion: 3, world: { name: 'WAL', ruleset: walRef } },
    });
    const original = await readFile(stored('legacy')), wal = await readFile(filePath);
    const inspect = ref => store.references(ref, { type: 'ruleset' });
    const activeSnapshot = world('active', 4, pf1eRuleset);
    const all = await store.rulesetReferences({ activeSnapshot });
    assert.ok(all.some(item => item.worldId === 'active' && item.id === pf1eRuleset.id));
    for (const ref of [current, old]) {
      const refs = await inspect(ref);
      assert.equal(refs.some(item => item.worldId === 'exact'), ref === old);
      assert.ok(refs.some(item => item.worldId === 'legacy' && !item.backupId));
      assert.ok(refs.some(item => item.backupId === id));
      assert.ok(refs.some(item => item.backupId?.startsWith('automatic:')));
    }
    assert.ok((await inspect(walRef)).some(item => item.worldId === 'legacy'));
    assert.deepEqual(await readFile(stored('legacy')), original);
    assert.deepEqual(await readFile(filePath), wal);
    const updated = world('legacy', 4, pf1eRuleset);
    const receipt = await commitStorageUpgrade(layout, {
      'world.json': Buffer.from(JSON.stringify(updated)), 'world.operations.ndjson': Buffer.alloc(0),
    });
    for (const ref of [old, current, walRef]) assert.ok((await inspect(ref)).some(item => item.backupId?.endsWith('/before')));
    assert.ok((await inspect(pf1eRuleset)).some(item => item.backupId?.endsWith('/after')));
    await writeFile(join(receipt.backupDirectory, 'before', 'world.operations.ndjson'), '');
    await assert.rejects(inspect(walRef), { code: 'backup_checksum_invalid' });
  }));

test('a damaged log cannot authorize uninstall or prevent listing unaffected package references', () =>
  fixture(async ({ root, world, seed }) => {
    await seed(null, world('legacy', 3), world('pf', 4, pf1eRuleset));
    const store = await new ManagedWorldStore({ root }).initialize();
    const log = join(store.worldDirectory('legacy'), 'world.operations.ndjson');
    await writeFile(log, '{"broken":true}\n');
    const refs = await store.rulesetReferences();
    assert.ok(refs.some(item => item.worldId === 'legacy' && item.version === current.version));
    assert.ok(refs.some(item => item.worldId === 'pf' && item.id === pf1eRuleset.id));
    await assert.rejects(store.references(current, { type: 'ruleset' }), { code: 'world_wal_corrupt' });
    assert.equal(await readFile(log, 'utf8'), '{"broken":true}\n');
  }));

test('an adapter returning a different package version cannot activate an exact or migration-bound world', () =>
  fixture(async ({ root, world, seed }) => {
    const exact = world('exact', 4), legacy = world('legacy', 3);
    await seed(null, exact, legacy);
    const store = await new ManagedWorldStore({ root, maps: { get: () => true },
      rulesets: { get: async () => ({ ...infiniteHorrorRuleset, version: '9.9.9' }) } }).initialize();
    for (const id of ['exact', 'legacy']) await assert.rejects(store.activate(id), { code: 'ruleset_version_incompatible' });
    assert.equal(store.activeId(), null);
  }));
