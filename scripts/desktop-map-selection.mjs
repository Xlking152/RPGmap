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
