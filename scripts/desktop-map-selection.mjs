import assert from 'node:assert/strict';
import { releaseMapsFor } from './release-map.mjs';

export function selectInstalledMap(maps, reference) {
  const matches = maps.filter(m => m.id === reference.id && m.version === reference.version);
  assert.equal(matches.length, 1, `Expected one installed ${reference.id}@${reference.version}`);
  if (reference.fingerprint) assert.equal(matches[0].fingerprint, reference.fingerprint, reference.id);
  return matches[0];
}

export function verifyBundledCatalogue(catalog, version, fresh) {
  const expected = releaseMapsFor(version);
  assert.equal(catalog.bundledMaps.length, expected.length, 'Unexpected bundled map count');
  if (fresh) assert.equal(catalog.maps.length, expected.length);
  for (const spec of expected) {
    const entry = selectInstalledMap(catalog.bundledMaps, spec);
    assert.equal(entry.installed, true, spec.id);
    selectInstalledMap(catalog.maps, spec);
  }
  return expected;
}

// Also evaluated in the historical Electron renderer, so keep it self-contained.
export function upgradeFixtureState(world) {
  const scene = world.scenes.find(item => item.id === world.activeSceneId);
  const actor = world.actors.find(item => item.id === 'upgrade-smoke-actor');
  const token = scene?.tokens.find(item => item.id === 'upgrade-smoke-token');
  if (!actor || !token || token.actorId !== actor.id || token.placement !== 'map'
    || !Number.isFinite(token.x) || !Number.isFinite(token.y)) {
    throw new Error('Missing or mismatched historical Actor and Token in the active Scene');
  }
  return {
    sceneId: scene.id, mapId: scene.mapPackage.id, mapVersion: scene.mapPackage.version,
    actorId: actor.id, actorName: actor.name, tokenId: token.id, point: { x: token.x, y: token.y },
  };
}

export function expectedUpgradeFixture(report, activeWorldId) {
  assert.equal(report.mode, 'desktop-upgrade-fixture');
  assert.equal(report.outcome, 'passed');
  const fixture = report.findings.find(item => item.passed && item.upgradeFixture);
  assert.ok(fixture?.worldId && activeWorldId, 'Upgrade must reopen the historical active World');
  assert.equal(activeWorldId, fixture.worldId, 'Active World changed on upgrade');
  return fixture.upgradeFixture;
}
