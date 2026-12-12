import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { inspectMapArchive, rewriteMapArchiveResources } from '../src/packages/map-archive.js';
import { cityViewpoints } from '../maps/lanzhou/viewpoints.js';
import { createCityAmbience } from '../maps/lanzhou/city-life.js';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');

test('city art adds only presentation, viewpoints and street life to the original market package', async t => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-city-art-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  async function load(version) {
    await run(process.execPath, ['scripts/export-map-packages.mjs', '--out', out, '--map-version', version],
      { cwd: root, windowsHide: true });
    return inspectMapArchive(await readFile(path.join(out, `北宋兰州城-${version}.rpgmap`)));
  }

  const original = await load('1.1.3');
  assert.equal(original.fingerprint, '9579f920f2cca894a8bad8429a963a2cfafb63fcf2c3d2803e552d0fbcfe5bb5');
  assert.equal(original.data.viewpoints, undefined);
  assert.doesNotMatch(original.svg, /assets\/city\//);

  const city = await load('1.1.4');
  assert.deepEqual(city.data, {
    ...original.data, version: '1.1.4', ambience: createCityAmbience(), viewpoints: cityViewpoints,
  });
  assert.deepEqual(city.data.initialView, [3080, 1545, 3660, 1875]);
  assert.equal(city.data.features.length, 103);
  for (const [file, bytes] of original.files) {
    if (file.startsWith('assets/')) assert.ok(bytes.equals(city.files.get(file)), file);
  }
  const assets = [...city.files.keys()].filter(file => file.startsWith('assets/city/'));
  assert.equal(assets.length, 72);
  const map = rewriteMapArchiveResources(city, city.manifest);
  for (const file of assets) {
    assert.match(file, /^assets\/city\/(ground|official|military|supply|home|gate|green|farm|river)-\d{2}\.webp$/);
    assert.equal(city.files.get(file).subarray(8, 12).toString(), 'WEBP');
    assert.ok(map.svg.includes(`/api/packages/maps/${map.id}/1.1.4/files/${file}`), file);
  }
  assert.doesNotMatch(map.svg, /NaN|undefined|__RPGMAP_ASSET_|\.glb\b/);
  assert.match(city.svg, /<radialGradient id="city-contact">/);
  assert.equal(city.svg.match(/class="city-contact"[^>]*\/><g [^>]*>\s*<image[^>]* data-awning=/g)?.length, 18);
  assert.doesNotMatch(original.svg, /city-contact/);
  for (const district of ['districts', 'worn-paths', 'crossings', 'official-court', 'hills', 'riverbank']) {
    assert.ok(map.svg.includes(`data-city-art="${district}"`), district);
  }
  assert.match(city.svg, /<clipPath id="city-east-verge"><path clip-rule="evenodd"/);
  assert.match(featureContent('field-east-river'), /clip-path="url\(#city-east-verge\)"/);
  assert.doesNotMatch(featureContent('field-west-river'), /city-east-verge/);

  // The damage renderer clips or hides exactly one feature group. Look at
  // the balanced group, not just whether a nearby image has the correct name.
  function featureContent(id) {
    const start = city.svg.indexOf(`<g id="feature-${id}"`);
    assert.notEqual(start, -1, id);
    const subtree = city.svg.slice(start);
    let depth = 0;
    for (const tag of subtree.matchAll(/<g\b[^>]*>|<\/g>/g)) {
      depth += tag[0] === '</g>' ? -1 : 1;
      if (depth === 0) return subtree.slice(0, tag.index);
    }
    assert.fail(`Unclosed feature ${id}`);
  }
  for (const feature of city.data.features) {
    let zone;
    if (feature.category === 'building') zone = feature.subtype;
    if (['gate', 'pass-gate'].includes(feature.subtype)) zone = feature.id;
    if (['wall', 'pass-wall'].includes(feature.subtype)) zone = 'battlements';
    if (feature.id.startsWith('field-')) zone = 'fields';
    if (feature.category === 'bridge') zone = 'bridge-deck';
    if (!zone) continue;
    const owned = featureContent(feature.id);
    assert.ok(owned.includes(`data-city-art="${zone}"`), feature.id);
    assert.match(owned, /assets\/city\//, feature.id);
  }
});
