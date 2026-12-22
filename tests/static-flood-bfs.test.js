import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveFloodRegions, deriveSceneState } from '../src/engine/state.js';

const rect = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];

test('static flood BFS fills depressions with elevation < waterLevel, blocks on intact walls, and floods after breach', () => {
  const liquidBodies = [{ id: 'river', polygon: rect(0, 0, 20, 40), isWater: true, waterLevelMeters: 0 }];
  const zones = [
    { id: 'basin-low', kind: 'depression', elevationMeters: -2, polygon: rect(26, 5, 46, 35) },
    { id: 'basin-high', kind: 'hill', elevationMeters: 3, polygon: rect(46, 5, 66, 35) },
    { id: 'basin-deep-far', kind: 'depression', elevationMeters: -1, polygon: rect(46, 5, 66, 35) },
  ];
  const intactWall = {
    id: 'dike-wall',
    category: 'wall',
    geometry: { type: 'polygon', points: rect(20, 0, 26, 40) },
  };

  // 1. Intact wall blocks inflow to basin-low
  const sceneIntact = deriveSceneState([]);
  const blocked = deriveFloodRegions(sceneIntact, liquidBodies, [intactWall], { maxInflowGapMeters: 12 }, 1, [zones[0], zones[1]]);
  assert.equal(blocked.length, 0);

  // 2. High zone (elevation 3 >= waterLevel 0) never floods even with no wall
  const noWall = deriveFloodRegions(sceneIntact, liquidBodies, [], { maxInflowGapMeters: 12 }, 1, [zones[0], zones[1]]);
  assert.ok(noWall.some(r => r.id.includes('basin-low') && r.terrainTag === 'flooded' && r.waterLevelMeters === 0));
  assert.ok(!noWall.some(r => r.id.includes('basin-high')));

  // 3. After wall is destroyed, deterministic BFS floods basin-low AND propagates to adjacent basin-deep-far
  const sceneBreached = deriveSceneState([
    {
      id: 'ev-breach',
      type: 'damage',
      areaSnapshot: { id: 'a', shape: 'circle', origin: { x: 23, y: 20 }, radius: 20 },
      objectIds: ['dike-wall'],
      clipHits: [],
    },
  ]);
  const flooded1 = deriveFloodRegions(sceneBreached, liquidBodies, [intactWall], { maxInflowGapMeters: 12 }, 1, [zones[0], zones[2]]);
  const flooded2 = deriveFloodRegions(sceneBreached, liquidBodies, [intactWall], { maxInflowGapMeters: 12 }, 1, [zones[0], zones[2]]);
  assert.deepEqual(flooded1, flooded2);
  assert.ok(flooded1.some(r => r.id.includes('basin-low') && r.terrainTag === 'flooded'));
  assert.ok(flooded1.some(r => r.id.includes('basin-deep-far') && r.terrainTag === 'flooded'));
});

test('partial wall breach opens a flood corridor deterministically', () => {
  const liquidBodies = [{ id: 'river', polygon: rect(0, 0, 20, 40), isWater: true, waterLevelMeters: 0 }];
  const zones = [{ id: 'low-pocket', kind: 'depression', elevationMeters: -1.5, polygon: rect(26, 10, 44, 30) }];
  const wall = {
    id: 'wall-long',
    category: 'wall',
    geometry: { type: 'polygon', points: rect(20, 0, 26, 40) },
  };
  const breached = deriveSceneState([
    {
      id: 'ev-cut',
      type: 'damage',
      areaSnapshot: { id: 'cut', shape: 'circle', origin: { x: 23, y: 20 }, radius: 8 },
      objectIds: [],
      clipHits: [{ featureId: 'wall-long', polygon: rect(18, 14, 28, 26) }],
    },
  ]);
  const regions = deriveFloodRegions(breached, liquidBodies, [wall], { maxInflowGapMeters: 12, inletWidthMeters: 4 }, 1, zones);
  assert.ok(regions.some(r => r.id.includes('low-pocket') && r.terrainTag === 'flooded'));
});

test('溪桥北岸堤坝完好阻水，炸开缺口淹没低洼区，撤销恢复', async () => {
  const { buildStandardMapFromSource } = await import('../scripts/build-standard-map.mjs');
  const { commitProgressiveDamageEvent, undoLastSceneEvent } = await import('../src/engine/state.js');
  const { data: map } = await buildStandardMapFromSource('maps/forest-ambush-bridge');
  const flooded = state => deriveFloodRegions(deriveSceneState(state.sceneEvents), map.liquidBodies,
    map.features, map.floodRules, 1, map.terrainElevationZones).some(r => r.id.includes('north-bank-basin'));
  const initial = { sceneEvents: [] };
  assert.equal(flooded(initial), false);
  const { state, event } = commitProgressiveDamageEvent(initial, { id: 'breach', shape: 'circle',
    origin: { x: 29, y: 20.85 }, radius: 4, destructionEnabled: true, destructionMode: 'to_rubble' },
    map.features, ['wall'], map);
  assert.ok(event.clipHits.some(hit => hit.featureId === 'north-bank-dam'));
  assert.equal(flooded(state), true);
  assert.equal(flooded(undoLastSceneEvent(state)), false);
});

test('a prior hit on another section of the same dam cannot prevent a new breach', async () => {
  const { buildStandardMapFromSource } = await import('../scripts/build-standard-map.mjs');
  const { commitProgressiveDamageEvent, undoLastSceneEvent } = await import('../src/engine/state.js');
  const { createNavigationGrid, NAVIGATION_CELL_FLAGS } = await import('../src/engine/navigation.js');
  const { data: map } = await buildStandardMapFromSource('maps/forest-ambush-bridge');
  const hit = (before, x, y, radius, destructionMode) => commitProgressiveDamageEvent(before, {
    id: 'dam', shape: 'circle', origin: { x, y }, radius, destructionEnabled: true, destructionMode,
  }, map.features, ['wall'], map).state;
  const submerged = state => {
    const scene = deriveSceneState(state.sceneEvents);
    const grid = createNavigationGrid(map, scene, null, { appState: {}, moverContext: { movementMode: 'walk' } });
    return Boolean(grid.cellFlags({ x: 30, y: 17 }) & NAVIGATION_CELL_FLAGS.water);
  };
  const prior = hit({ sceneEvents: [] }, 21, 20, 1.4, 'obliterate');
  assert.equal(submerged(prior), false);
  const breached = hit(prior, 29, 20.85, 4, 'to_rubble');
  assert.equal(submerged(breached), true);
  assert.equal(hit(breached, 29, 20.85, 4, 'to_rubble'), breached);
  assert.equal(submerged(undoLastSceneEvent(breached)), false);
});

test('tactical flood uses physical contact, clips intact walls and preserves disconnected dry basins', () => {
  const river = [{ id: 'river', polygon: rect(0, 0, 10, 20) }];
  const wall = { id: 'levee', category: 'wall', geometry: { type: 'polygon', points: rect(15, 0, 16, 20) } };
  const scene = { craterRegions: [
    { eventId: 'wet', polygon: rect(9, 2, 12, 8) },
    { eventId: 'next', polygon: rect(12, 2, 18, 8) },
    { eventId: 'isolated', polygon: rect(10.5, 9, 14, 12) },
  ] };
  for (const scale of [1, .5, 2]) {
    const result = deriveFloodRegions(scene, river, [wall], { mode: 'static-bfs' }, scale);
    assert.deepEqual(result.map(r => [r.eventId, r.phase]), [['wet', 0], ['next', 1]]);
    assert.ok(result[1].polygon.every(([x]) => x <= 15));
    assert.equal(result[1].entry[0], 12);
    assert.ok(result[0].mouth[0][0].every(([x]) => x <= 10));
  }
});

test('a tactical bridge collapse does not spread water across the full attack footprint', () => {
  const scene = { clipHits: [{ eventId: 'bridge', featureId: 'span', polygon: rect(0, 0, 20, 20) }] };
  const rivers = [{ id: 'river', polygon: rect(0, 0, 10, 20) }];
  assert.deepEqual(deriveFloodRegions(scene, rivers, [], { mode: 'static-bfs' }), []);
});

test('a high ridge only admits water along the deeper part of a second blast', () => {
  const river = [{ id: 'river', polygon: rect(0, 0, 10, 20) }];
  const ridge = [{ id: 'ridge', elevationMeters: 2, polygon: rect(12, 0, 14, 20) }];
  const flood = events => deriveFloodRegions(deriveSceneState(events), river, [], { mode: 'static-bfs' }, 1, ridge);
  const blast = { id: 'a', type: 'damage', craterPolygon: rect(9, 2, 18, 8) };
  const isolated = { id: 'b', type: 'damage', craterPolygon: rect(15, 3, 18, 5) };
  const breach = { id: 'c', type: 'damage', craterPolygon: rect(11, 3, 16, 5) };
  const farBank = regions => regions.some(r => r.polygon.some(([x]) => x === 18));
  assert.equal(farBank(flood([blast])), false);
  assert.equal(farBank(flood([blast, isolated])), false);
  assert.equal(farBank(flood([blast, breach])), true);
});
