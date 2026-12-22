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
