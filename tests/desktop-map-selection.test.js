import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseMapsFor } from '../scripts/release-map.mjs';
import { selectInstalledMap, verifyBundledCatalogue } from '../scripts/desktop-map-selection.mjs';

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
