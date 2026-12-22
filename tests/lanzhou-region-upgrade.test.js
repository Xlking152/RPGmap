import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspectRegionBundleArchive, writeMapArchiveFiles } from '../src/packages/map-archive.js';
import { createBundledMapManager } from '../deployment/local-server/bundled-maps.mjs';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';
import { releaseMapFor } from '../scripts/release-map.mjs';

test('a legacy Lanzhou demo at the bundled version survives restarts, seed and restore attempts', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'rpgmap-region-upgrade-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bundledDir = path.join(root, 'bundled'), packages = path.join(root, 'packages');
  const stateFile = path.join(root, 'config', 'bundled-content.json');
  const current = releaseMapFor('3.8.1');
  const legacy = { id: 'lanzhou-region-demo', version: current.version };
  const bytes = await readFile(path.resolve('resources/bundled-maps', current.localized));
  const { manifest, files } = inspectRegionBundleArchive(bytes);
  // Rebuild a valid, intentionally different archive under the historical ID.
  files.set('manifest.json', Buffer.from(JSON.stringify({ ...manifest, ...legacy, title: '旧版兰州演示包' })));
  const demo = writeMapArchiveFiles(files);
  await mkdir(bundledDir);
  await writeFile(path.join(bundledDir, current.filename), bytes);
  const open = async () => {
    const store = await new MapPackageStore({ root: packages }).initialize();
    const manager = createBundledMapManager({ bundledDir, stateFile, mapPackages: store, logger: null });
    return { store, manager };
  };
  const installed = await (await open()).store.install(demo);
  assert.notEqual(installed.fingerprint, current.fingerprint);
  const archive = path.join(packages, legacy.id, legacy.version, 'package.rpgmap');
  for (let boot = 0; boot < 2; boot++) {
    const { store, manager } = await open();
    const result = await manager.seedMissing();
    assert.deepEqual(result.seeded, []);
    assert.deepEqual(result.conflicts.map(item => item.existingFingerprint), [installed.fingerprint]);
    const [status] = await manager.listStatus();
    assert.equal(status.conflict, true);
    assert.equal(status.installed, false);
    for (const reference of [current, undefined]) {
      await assert.rejects(manager.restore(reference), { code: 'map_package_version_conflict' });
    }
    assert.deepEqual(await readFile(archive), demo);
    assert.equal(store.list().length, 1);
    assert.equal(store.get(current).fingerprint, installed.fingerprint);
  }
  const { store, manager } = await open();
  await assert.rejects(store.remove(current, { references: [{ mapPackage: legacy }] }), { code: 'map_package_in_use' });
  await store.remove(legacy);
  assert.equal((await manager.restore(current)).restored[0].fingerprint, current.fingerprint);
  const restarted = await open();
  assert.deepEqual((await restarted.manager.seedMissing()).skipped, [`${current.id}@${current.version}`]);
  assert.equal(restarted.store.get(legacy).fingerprint, current.fingerprint);
  await assert.rejects(restarted.store.remove(legacy, { references: [current] }), { code: 'map_package_in_use' });
  await restarted.store.remove(current);
  const removed = await open();
  assert.deepEqual((await removed.manager.seedMissing()).seeded, []);
  assert.equal(removed.store.list().length, 0);
  assert.equal((await removed.manager.restore()).restored[0].fingerprint, current.fingerprint);
});
