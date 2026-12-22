import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { prepareMapPackage } from '../src/map-package/contract.js';
import {
  classifyTokenFloorVisibility,
  computeMountedFloorIds,
  evaluateRoofAutoHideZones,
  resolveTokenFloorId,
} from '../src/engine/floors.js';
import { deriveVisionOccluders } from '../src/spatial/kernel.js';
import { createNavigationGrid, NAVIGATION_CELL_FLAGS } from '../src/engine/navigation.js';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';

const TEST_LAYERS = [
  { id: 'layer-l2', role: 'base' },
  { id: 'layer-l4', role: 'destructible' },
];

function makeMultiFloorMap() {
  return prepareMapPackage({
    id: 'test-courtyard-2f',
    version: '1.0.0',
    width: 40,
    height: 30,
    metersPerUnit: 1,
    layers: TEST_LAYERS,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30" viewBox="0 0 40 30"><g id="layer-l2"></g><g id="layer-l4"></g></svg>',
    floors: [
      { id: 'L4-1', label: '1F', floorIndex: 0, baseElevationMeters: 0, zRange: [0, 3], isExteriorShared: true },
      { id: 'L4-2', label: '2F', floorIndex: 1, baseElevationMeters: 3, zRange: [3, 6], cutoutPolygon: [[4, 4], [16, 4], [16, 16], [4, 16]] },
      {
        id: 'L4-roof',
        label: '屋顶',
        kind: 'roof',
        isRoof: true,
        floorIndex: 2,
        baseElevationMeters: 6,
        zRange: [6, 9],
        cutoutPolygon: [[4, 4], [16, 4], [16, 16], [4, 16]],
        roofAutoHideZones: [
          { id: 'west-house-roof', polygon: [[4, 4], [16, 4], [16, 16], [4, 16]], revealsFloorId: 'L4-1' },
          { id: 'east-house-roof', polygon: [[22, 4], [34, 4], [34, 16], [22, 16]], revealsFloorId: 'L4-1' },
        ],
      },
    ],
    features: [
      {
        id: 'wall-1f-west',
        category: 'wall',
        floorId: 'L4-1',
        zRange: [0, 3],
        geometry: { points: [[8, 6], [10, 6], [10, 14], [8, 14]] },
        capabilities: {
          navigation: { blocks: true, blockingHeightMeters: 3 },
          vision: { occluder: true, blockingHeightMeters: 3 },
        },
      },
      {
        id: 'wall-2f-east',
        category: 'wall',
        floorId: 'L4-2',
        zRange: [3, 6],
        geometry: { points: [[12, 6], [14, 6], [14, 14], [12, 14]] },
        capabilities: {
          navigation: { blocks: true, blockingHeightMeters: 3 },
          vision: { occluder: true, blockingHeightMeters: 3 },
        },
      },
    ],
  });
}

test('multi-floor: contract normalization preserves optional floors, zRange, cutoutPolygon and backward compatibility', () => {
  const legacy = prepareMapPackage({
    id: 'legacy-single',
    version: '1.0.0',
    width: 20,
    height: 20,
    layers: TEST_LAYERS,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>',
    features: [],
  });
  assert.equal(legacy.floors, undefined);
  assert.equal(resolveTokenFloorId({ x: 5, y: 5 }, legacy), 'L4-1');

  const multi = makeMultiFloorMap();
  assert.equal(multi.floors.length, 3);
  assert.deepEqual(multi.floors[1].zRange, [3, 6]);
  assert.equal(multi.floors[2].isRoof, true);
  assert.equal(multi.floors[2].roofAutoHideZones[0].id, 'west-house-roof');
  assert.equal(multi.floors[2].roofAutoHideZones[1].id, 'east-house-roof');
  assert.deepEqual(multi.features[1].zRange, [3, 6]);
});

test('multi-floor: per-zone roof auto-hide triggers independently by entry or 2D LOS intersection > 0.25 m^2', () => {
  const multi = makeMultiFloorMap();

  const outside = evaluateRoofAutoHideZones({
    mapPackage: multi,
    activeFloorId: 'L4-1',
    observerPoints: [{ x: 19, y: 22, floorId: 'L4-1' }],
    visibilityPolygons: [[[17, 18], [21, 18], [21, 25], [17, 25]]],
    forceMode: 'auto',
  });
  assert.equal(outside.hiddenZoneIds.size, 0);

  const enterWest = evaluateRoofAutoHideZones({
    mapPackage: multi,
    activeFloorId: 'L4-1',
    observerPoints: [{ x: 10, y: 10, floorId: 'L4-1' }],
    forceMode: 'auto',
  });
  assert.equal(enterWest.hiddenZoneIds.has('west-house-roof'), true);
  assert.equal(enterWest.hiddenZoneIds.has('east-house-roof'), false);

  const peekEast = evaluateRoofAutoHideZones({
    mapPackage: multi,
    activeFloorId: 'L4-1',
    observerPoints: [{ x: 20, y: 10, floorId: 'L4-1' }],
    visibilityPolygons: [[[20, 9], [24, 9], [24, 10], [20, 10]]],
    forceMode: 'auto',
  });
  assert.equal(peekEast.hiddenZoneIds.has('east-house-roof'), true);
  assert.equal(peekEast.hiddenZoneIds.has('west-house-roof'), false);

  const forceRoof = evaluateRoofAutoHideZones({
    mapPackage: multi,
    activeFloorId: 'L4-1',
    observerPoints: [{ x: 10, y: 10, floorId: 'L4-1' }],
    forceMode: 'show-roof',
  });
  assert.equal(forceRoof.hiddenZoneIds.size, 0);

  const forceReveal = evaluateRoofAutoHideZones({
    mapPackage: multi,
    activeFloorId: 'L4-1',
    observerPoints: [{ x: 19, y: 22, floorId: 'L4-1' }],
    forceMode: 'reveal-interior',
  });
  assert.equal(forceReveal.hiddenZoneIds.size, 2);
});

test('multi-floor: upper-floor token visibility dims exterior ground tokens while hiding closed ground interiors', () => {
  const multi = makeMultiFloorMap();

  const on2F = classifyTokenFloorVisibility({
    token: { x: 10, y: 10, floorId: 'L4-2', elevationMeters: 3 },
    viewerFloorId: 'L4-2',
    mapPackage: multi,
  });
  assert.equal(on2F.visibility, 'same-floor');

  const outsideYard = classifyTokenFloorVisibility({
    token: { x: 19, y: 24, floorId: 'L4-1', elevationMeters: 0 },
    viewerFloorId: 'L4-2',
    mapPackage: multi,
  });
  assert.equal(outsideYard.visibility, 'exterior-below');
  assert.equal(outsideYard.floorLabel, '1F');

  const closed1FInterior = classifyTokenFloorVisibility({
    token: { x: 10, y: 10, floorId: 'L4-1', elevationMeters: 0 },
    viewerFloorId: 'L4-2',
    mapPackage: multi,
  });
  assert.equal(closed1FInterior.visibility, 'hidden-other-floor');
});

test('multi-floor: vision occluders and 1m navigation grid isolate walls by floorId', () => {
  const multi = makeMultiFloorMap();

  const occ1F = deriveVisionOccluders(multi, null, null, { floorId: 'L4-1' });
  assert.deepEqual(occ1F.map((o) => o.featureId), ['wall-1f-west']);

  const occ2F = deriveVisionOccluders(multi, null, null, { floorId: 'L4-2' });
  assert.deepEqual(occ2F.map((o) => o.featureId), ['wall-2f-east']);

  const nav1F = createNavigationGrid(multi, {}, null, { moverContext: { floorId: 'L4-1', elevationMeters: 0 } });
  assert.equal((nav1F.cellFlags({ x: 9, y: 10 }) & NAVIGATION_CELL_FLAGS.blocked) !== 0, true);
  assert.equal((nav1F.cellFlags({ x: 13, y: 10 }) & NAVIGATION_CELL_FLAGS.blocked) !== 0, false);

  const nav2F = createNavigationGrid(multi, {}, null, { moverContext: { floorId: 'L4-2', elevationMeters: 3 } });
  assert.equal((nav2F.cellFlags({ x: 9, y: 10 }) & NAVIGATION_CELL_FLAGS.blocked) !== 0, false);
  assert.equal((nav2F.cellFlags({ x: 13, y: 10 }) & NAVIGATION_CELL_FLAGS.blocked) !== 0, true);
});

test('multi-floor: 18-story high-rise LRU window keeps only currentFloor +/- 1 mounted plus roof', () => {
  const floors = [];
  for (let i = 0; i < 18; i += 1) {
    floors.push({ id: `L4-${i + 1}`, floorIndex: i, baseElevationMeters: i * 3, zRange: [i * 3, (i + 1) * 3] });
  }
  floors.push({ id: 'L4-roof', kind: 'roof', isRoof: true, floorIndex: 18, baseElevationMeters: 54 });
  const tower = prepareMapPackage({
    id: 'tower-18f',
    version: '1.0.0',
    width: 30,
    height: 30,
    layers: TEST_LAYERS,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"></svg>',
    floors,
    features: [],
  });
  const mounted = computeMountedFloorIds(tower, 'L4-10', 1);
  assert.deepEqual([...mounted].sort(), ['L4-10', 'L4-11', 'L4-9', 'L4-roof']);
});

test('multi-floor: frontier-tavern-inn 2F sample builds cleanly and passes validateMapSource', async () => {
  const sourceDir = path.resolve('maps/frontier-tavern-inn');
  const built = await buildStandardMapFromSource(sourceDir);
  assert.equal(built.data.floors.length, 3);
  assert.equal(built.data.portals.length, 1);
  assert.equal(built.svg.includes('id="layer-floor-L4-2"'), true);
  assert.equal(built.svg.includes('id="layer-floor-L4-roof"'), true);
  const report = validateMapSource({
    data: built.data,
    svg: built.svg,
    assets: built.assets,
    options: { minPartySlots: 4 },
  });
  assert.equal(report.ok, true, `validateMapSource errors: ${JSON.stringify(report.errors)}`);
});
