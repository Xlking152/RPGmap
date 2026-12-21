import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLanzhouMapPackage, lanzhouMapPackage } from '../maps/lanzhou/package.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = relative => readFile(path.join(root, relative));

test('art refresh preserves the complete shipped gameplay data receipt', async () => {
  const data = JSON.parse(await read('maps/lanzhou/runtime.json'));
  // v3.7.0 Phase A / MapPackage 1.2.0 receipt, including 5-layer ruin mapping, elevation zones and spawn points.
  assert.equal(createHash('sha256').update(JSON.stringify(data)).digest('hex'),
    '5a6227f163ffbcb403fe82711530a9a6101f3ca3a8d1a5f3c79bdf77222ee0b5');
  assert.equal(data.version, '1.2.0');
  assert.equal(data.features.length, 103);
  assert.ok(data.compatibleMapVersions.includes('1.1.0') && data.compatibleMapVersions.includes('1.1.5'));
  assert.equal(data.terrainElevationZones.length, 5);
  assert.equal(data.spawnPoints.length, 4);
});

test('tree art remains optional and belongs to the original destructible tree groups', () => {
  const textured = createLanzhouMapPackage({ treeCanopyUrl: 'assets/tree-elm-canopy-v2.webp' });
  assert.deepEqual(textured.features, lanzhouMapPackage.features);
  assert.deepEqual(textured.navigation, lanzhouMapPackage.navigation);
  assert.doesNotMatch(lanzhouMapPackage.svg, /<image\b/);
  const expected = textured.features.filter(feature => feature.category === 'vegetation');
  assert.equal(expected.length > 0, true);
  const ownership = [...textured.svg.matchAll(/data-tree-art-for="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(new Set(ownership), new Set(expected.map(feature => feature.id)));
  assert.equal(ownership.length, expected.length);
  for (const feature of expected) {
    const start = textured.svg.indexOf(`id="feature-${feature.id}"`);
    const end = textured.svg.indexOf('<g id="feature-', start + 1);
    const group = textured.svg.slice(start, end < 0 ? undefined : end);
    assert.match(group, /overflow="hidden"/);
    assert.equal((group.match(/data-tree-art-for=/g) || []).length, 1);
  }
  assert.equal(textured.svg, textured.createSvg());
});

test('street material detail restores artwork contrast without global blur or false collision objects', async () => {
  const svg = (await read('maps/lanzhou/runtime.svg')).toString('utf8');
  assert.match(svg, /\.generated-building-art\s*\{[^}]*opacity:\s*\.94/);
  assert.match(svg, /\.generated-landmark-art\s*\{[^}]*opacity:\s*\.98/);
  assert.match(svg, /id="masonry-texture"/);
  assert.match(svg, /id="street-paving"/);
  assert.match(svg, /id="courtyard-gravel"/);
  assert.ok(svg.indexOf('id="layer-parcels"') < svg.indexOf('id="layer-roads"'), 'roads must remain visible above the parcel ground');
  assert.doesNotMatch(svg, /sepia\(|blur\(|opacity:\s*\.48\s*;/);
  assert.equal((svg.match(/data-building-art-for=/g) || []).length, 50);
});

test('ground materials preserve road widths, feature geometry and optional vector rendering', () => {
  const material = createLanzhouMapPackage({
    streetPavingUrl: 'assets/street-stone-v3.webp',
    courtyardGroundUrl: 'assets/courtyard-ground-v3.webp',
  });
  assert.deepEqual(material.features, lanzhouMapPackage.features);
  assert.deepEqual(material.navigation, lanzhouMapPackage.navigation);
  assert.deepEqual(material.visionOccluders, lanzhouMapPackage.visionOccluders);
  assert.doesNotMatch(lanzhouMapPackage.svg, /<image\b/);
  assert.equal((material.svg.match(/class="parcel-material"/g) || []).length, 8);
  assert.equal((material.svg.match(/<mask id="parcel-surface-/g) || []).length, 8);
  assert.match(material.svg, /\.road\.major \{ stroke-width: 12; \}/);
  assert.match(material.svg, /\.road\.lane \{ stroke-width: 7; \}/);
  assert.match(material.svg, /\.road\.alley \{ stroke-width: 3; \}/);
  assert.doesNotMatch(material.svg.match(/\.wall-crown\s*\{[^}]*\}/)?.[0] || '', /dasharray/);
  assert.doesNotMatch(material.svg.match(/\.courtyard-walls[^}]*\}/)?.[0] || '', /dasharray/);
  assert.equal((material.svg.match(/data-feature-id=/g) || []).length,
    (lanzhouMapPackage.svg.match(/data-feature-id=/g) || []).length);
});
