import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseMapsFor } from '../scripts/release-map.mjs';
import { expectedUpgradeFixture, selectInstalledMap, upgradeFixtureState, verifyBundledCatalogue } from '../scripts/desktop-map-selection.mjs';

test('desktop checks all five identities in any order, including upgrades with historical maps', () => {
  const maps = releaseMapsFor('3.8.1').reverse();
  const catalog = { maps, bundledMaps: maps.map(m => ({ ...m, installed: true })) };
  const specs = verifyBundledCatalogue(catalog, '3.8.1', true);
  assert.equal(selectInstalledMap(maps, specs[0]).id, 'lanzhou-region');
  maps.push(...releaseMapsFor('3.7.0'));
  verifyBundledCatalogue(catalog, '3.8.1', false);
  assert.throws(() => verifyBundledCatalogue(catalog, '3.8.1', true));
  maps[0].fingerprint = 'unexpected';
  assert.throws(() => verifyBundledCatalogue(catalog, '3.8.1', false));
  assert.throws(() => selectInstalledMap([], specs[0]));
});

test('cross-version input requires the prior active World, original map, Actor and placed Token', () => {
  const actor = { id: 'upgrade-smoke-actor', name: '升级保留验收' };
  const token = { id: 'upgrade-smoke-token', actorId: actor.id, x: 7, y: 3, placement: 'map' };
  const scene = { id: 'old', mapPackage: { id: 'city', version: '1.2.0' }, tokens: [token] };
  const world = { activeSceneId: scene.id, scenes: [scene], actors: [actor] };
  const upgradeFixture = upgradeFixtureState(world);
  const report = { mode: 'desktop-upgrade-fixture', outcome: 'passed', findings: [{ passed: true, worldId: 'w', upgradeFixture }] };
  assert.deepEqual(expectedUpgradeFixture(report, 'w'), upgradeFixtureState(world));
  for (const id of [null, '', 'other']) assert.throws(() => expectedUpgradeFixture(report, id));
  assert.throws(() => expectedUpgradeFixture({ ...report, outcome: 'failed' }, 'w'));
  assert.throws(() => upgradeFixtureState({ ...world, actors: [] }));
  assert.throws(() => upgradeFixtureState({ ...world, activeSceneId: 'other' }));
  scene.mapPackage.version = '1.3.0';
  assert.notDeepEqual(upgradeFixtureState(world), upgradeFixture);
  token.actorId = 'unrelated';
  assert.throws(() => upgradeFixtureState(world));
});
