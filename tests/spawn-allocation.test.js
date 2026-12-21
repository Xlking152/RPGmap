import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { allocateSpawnSlots } from '../src/spatial/kernel.js';
import { createNavigationGrid, NAVIGATION_CELL_FLAGS } from '../src/engine/navigation.js';
import { deriveSceneState } from '../src/engine/state.js';

function makeTestMap(overrides = {}) {
  return prepareMapPackage({
    id: 'spawn-test-map',
    version: '1.0.0',
    width: 40,
    height: 40,
    metersPerUnit: 1,
    layerPlan: [{ id: 'base', role: 'base', sourceLayers: ['base'] }],
    features: [
      {
        id: 'wall-east',
        category: 'wall',
        geometry: { type: 'polygon', points: [[21, 16], [23, 16], [23, 24], [21, 24]] },
        capabilities: { navigation: { blocks: true, passableWhenOpen: false } },
      },
      {
        id: 'door-north',
        category: 'door',
        geometry: { type: 'polygon', points: [[19, 17], [21, 17], [21, 18], [19, 18]] },
        capabilities: { navigation: { blocks: true, passableWhenOpen: true }, interaction: { openable: true } },
      },
    ],
    liquidBodies: [
      {
        id: 'river-south',
        isWater: true,
        waterLevelMeters: 0,
        polygon: [[14, 21], [26, 21], [26, 27], [14, 27]],
      },
    ],
    terrainElevationZones: [
      {
        id: 'hill-north',
        kind: 'hill',
        elevationMeters: 4,
        polygon: [[10, 5], [30, 5], [30, 14], [10, 14]],
      },
    ],
    spawnPoints: [
      { id: 'sp-default', name: '北门入口', x: 20, y: 19 },
      { id: 'sp-hill', name: '山坡营地', label: '山坡高地', x: 20, y: 10, radiusMeters: 6, facingDeg: 180, defaultFormation: 'spread' },
      { id: 'sp-basin', name: '低洼渡口', x: 10, y: 20, elevationMeters: -1.5, facingDeg: -90 },
    ],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><g data-layer="base"/></svg>',
    ...overrides,
  }, { source: 'unit-test' });
}

function minPairDistance(slots) {
  let minDist = Infinity;
  for (let i = 0; i < slots.length; i += 1) {
    for (let j = i + 1; j < slots.length; j += 1) {
      minDist = Math.min(minDist, Math.hypot(slots[i].x - slots[j].x, slots[i].y - slots[j].y));
    }
  }
  return minDist;
}

test('normalizeSpawnPoints preserves legacy fields and fills optional contract defaults', () => {
  const map = makeTestMap();
  const [spDefault, spHill, spBasin] = map.spawnPoints;
  assert.equal(spDefault.name, '北门入口');
  assert.equal(spDefault.label, '北门入口');
  assert.equal(spDefault.radiusMeters, 4.5);
  assert.equal(spDefault.defaultFormation, 'compact');
  assert.equal(spHill.label, '山坡高地');
  assert.equal(spHill.radiusMeters, 6);
  assert.equal(spHill.facingDeg, 180);
  assert.equal(spHill.defaultFormation, 'spread');
  assert.equal(spBasin.elevationMeters, -1.5);
  assert.equal(spBasin.facingDeg, 270);
});

test('allocateSpawnSlots avoids L4 walls, closed doors, unbridged water, and occupied positions', () => {
  const map = makeTestMap();
  const scene = {
    sceneEvents: [],
    featureStates: { 'door-north': { open: false } },
    tokens: [{ id: 'existing-1', placement: 'map', x: 20, y: 19 }],
  };
  const slots = allocateSpawnSlots(map, scene, map.spawnPoints[0], 6, { formation: 'compact' });
  assert.equal(slots.length, 6);

  const grid = createNavigationGrid(map, deriveSceneState([]), null, {
    appState: { preferences: { featureStates: scene.featureStates } },
    moverContext: { elevationMeters: 0, diameterMeters: 1, movementMode: 'walk' },
  });
  const blockedMask = NAVIGATION_CELL_FLAGS.blocked | NAVIGATION_CELL_FLAGS.boundary | NAVIGATION_CELL_FLAGS.water;

  for (const slot of slots) {
    const flags = grid.cellFlags({ x: Math.floor(slot.x), y: Math.floor(slot.y) });
    assert.equal(flags & blockedMask, 0, `slot (${slot.x}, ${slot.y}) landed on blocked/water cell (flags=${flags})`);
    assert.ok(Math.hypot(slot.x - 20, slot.y - 19) >= 1.19, `slot (${slot.x}, ${slot.y}) overlapped occupied token`);
  }
  assert.ok(minPairDistance(slots) >= 1.19, 'compact formation slots must not overlap');
});

test('allocateSpawnSlots honors spread formation spacing, facingDeg, negative and terrain elevations', () => {
  const map = makeTestMap();
  const spreadSlots = allocateSpawnSlots(map, { sceneEvents: [], tokens: [] }, map.spawnPoints[1], 4);
  assert.equal(spreadSlots.length, 4);
  assert.ok(minPairDistance(spreadSlots) >= 2.9, `expected ~3m spread spacing, got ${minPairDistance(spreadSlots)}`);
  for (const slot of spreadSlots) {
    assert.equal(slot.elevationMeters, 4);
    assert.equal(slot.rotation, 180);
  }

  const basinSlots = allocateSpawnSlots(map, { sceneEvents: [], tokens: [] }, map.spawnPoints[2], 3, { formation: 'compact' });
  assert.equal(basinSlots.length, 3);
  for (const slot of basinSlots) {
    assert.equal(slot.elevationMeters, -1.5);
    assert.equal(slot.rotation, 270);
  }
});

test('allocateSpawnSlots places a 5-token party cleanly at every Lanzhou 1.2.0 named spawn point', () => {
  const runtimeData = JSON.parse(readFileSync(new URL('../maps/lanzhou/runtime.json', import.meta.url), 'utf8'));
  const lanzhou = prepareMapPackage({
    ...runtimeData,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="6000" height="5000"><g data-layer="base"/></svg>',
  }, { source: 'unit-test' });
  assert.equal(lanzhou.spawnPoints.length, 4);
  const grid = createNavigationGrid(lanzhou, deriveSceneState([]), null, {
    appState: { preferences: { featureStates: {} } },
    moverContext: { elevationMeters: 0, diameterMeters: 1, movementMode: 'walk' },
  });
  for (const sp of lanzhou.spawnPoints) {
    const slots = allocateSpawnSlots(lanzhou, { sceneEvents: [], tokens: [] }, sp, 5, { formation: 'compact' });
    assert.equal(slots.length, 5, `spawn ${sp.id} should allocate 5 slots`);
    assert.ok(minPairDistance(slots) >= 1.19, `spawn ${sp.id} has overlapping slots`);
    for (const slot of slots) {
      const flags = grid.cellFlags({ x: Math.floor(slot.x), y: Math.floor(slot.y) });
      assert.equal(flags & (NAVIGATION_CELL_FLAGS.blocked | NAVIGATION_CELL_FLAGS.boundary), 0,
        `spawn ${sp.id} slot (${slot.x}, ${slot.y}) is blocked`);
    }
  }
});
