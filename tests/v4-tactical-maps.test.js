import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { boards, sourceText } from '../scripts/generate-v4-tactical-maps.mjs';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { allocateSpawnSlots } from '../src/spatial/kernel.js';
import { createNavigationGrid, inspectDirectNavigationPath } from '../src/engine/navigation.js';
import { deriveSceneState } from '../src/engine/state.js';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';

const assetIndex = JSON.parse(await readFile(new URL('../素材库/资源索引.json', import.meta.url), 'utf8'));
const maps = new Map();
for (const source of boards) {
  const dir = new URL('../maps/' + source.id + '/', import.meta.url);
  const built = await buildStandardMapFromSource(fileURLToPath(dir), { assetIndex });
  const archive = inspectMapArchive(buildMapArchive({ ...built, metadata: { author:'RPGmap' } }));
  const map = prepareMapPackage({ ...archive.data, svg:built.svg }, { source:'v4-test' });
  maps.set(source.id, map);
  test(source.name + ' can be reproduced and imported with six party members at every spawn', async () => {
    const actual = await readFile(new URL('map-source.json', dir), 'utf8');
    assert.equal(actual.replaceAll('\r\n', '\n'), sourceText(source));
    const report = validateMapSource({ ...built, assetIndex, options:{ minPartySlots:6 } });
    assert.ok(report.ok, JSON.stringify(report.errors));
    assert.deepEqual(report.warnings, []);
    assert.ok(map.spawnPoints.length >= 3);
    for (const spawn of map.spawnPoints) {
      const slots = allocateSpawnSlots(map, {}, spawn, 6);
      assert.equal(slots.length, 6, spawn.id);
      assert.equal(new Set(slots.map(p => [p.x,p.y].join(','))).size, 6);
    }
    assert.ok(map.lights.length > 0);
    assert.equal(archive.data.triggers, undefined);
  });
}

function traverse(id, coords, { opened=[], destroyed=[], movementMode='walk' } = {}) {
  const events = destroyed.length ? [{ type:'damage', id:'break', objectIds:destroyed, clipHits:[] }] : [];
  const nav = createNavigationGrid(maps.get(id), deriveSceneState(events), null, {
    appState:{ preferences:{ featureStates:Object.fromEntries(opened.map(key => [key, { open:true }])) } },
    moverContext:{ elevationMeters:0, diameterMeters:1, movementMode, floorId:'L4-1' },
  });
  const point = ([x,y]) => ({ x,y });
  for (let i=1; i<coords.length; i++) {
    const result = inspectDirectNavigationPath(nav, point(coords[i-1]), point(coords[i]), {
      diameterMeters:1, allowBlockedStartEscape:false,
    });
    if (!result.valid) return { i, ...result };
  }
  return { valid:true };
}

test('sunwheel leads to a functioning stone door', () => {
  const id = 'underground-temple';
  assert.deepEqual(traverse(id, [[7.5,21],[19.5,21],[45,21]]), { valid:true });
  const passage = [[27.375,21],[27.375,11]];
  assert.equal(traverse(id, passage).valid, false);
  assert.deepEqual(traverse(id, passage, { opened:['temple-veil'] }), { valid:true });
});

test('harbor cargo route is gated and a broken pier leaves a swim route', () => {
  const id = 'harbor-warehouse';
  const gate = [[5.25,18.75],[36,18.75]];
  assert.equal(traverse(id, gate).valid, false);
  assert.deepEqual(traverse(id, gate, { opened:['harbor-west-gate','harbor-east-gate'] }), { valid:true });
  const pier = [[37,29.25],[48,29.25]];
  const destroyed = ['jetty-2'];
  assert.deepEqual(traverse(id, pier), { valid:true });
  assert.equal(traverse(id, pier, { destroyed }).valid, false);
  assert.deepEqual(traverse(id, pier, { destroyed, movementMode:'swim' }), { valid:true });
});

test('the outer catwalk bypasses the portcullis and survives main bridge collapse', () => {
  const id = 'mountain-pass-fort';
  const gate = [[6.75,15.75],[49.5,15.75]];
  const opened = ['fort-portcullis'];
  assert.equal(traverse(id, gate).valid, false);
  assert.deepEqual(traverse(id, gate, { opened }), { valid:true });
  assert.equal(traverse(id, gate, { opened, destroyed:['bridge-1'] }).valid, false);
  const bypass = [[6.75,15.75],[12.75,15.75],[12.75,25.5],[16.5,33],[38,33],[53.25,33],[53.25,31.5]];
  assert.deepEqual(traverse(id, bypass, { destroyed:['bridge-1'] }), { valid:true });
  assert.equal(traverse(id, bypass, { destroyed:['catwalk-1'] }).valid, false);
});
