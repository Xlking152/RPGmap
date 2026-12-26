import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { createNavigationGrid, inspectDirectNavigationPath } from '../src/engine/navigation.js';
import { allocateSpawnSlots, deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';
import { commitProgressiveDamageEvent, deriveSceneState } from '../src/engine/state.js';
import { createMovementTokenRuntimeSystem } from '../src/movement/token-runtime.js';
import { createMovementFastPathSystem } from '../src/movement/fast-path.js';
import { infiniteHorrorRuleset as ruleset } from '../src/rulesets/infinite-horror/index.js';
import { assertOcclusionReferences, featureForOcclusionDoor } from '../src/world/occlusion-config.js';
import { validateDoorInteraction } from '../src/interaction/door-authority.js';

const rect = (l, t, r, b) => [[l, t], [r, t], [r, b], [l, b]];
const floors = [{ id: 'L4-1', baseElevationMeters: 0 }, { id: 'L4-2', baseElevationMeters: 3 }];
const map = { width: 160, height: 32, metersPerUnit: 1, features: [], floors };
const wall = { id: 'thin', kind: 'wall', points: rect(63.97, 3, 64.03, 19), blockingHeightMeters: 2.5 };
const door = { id: 'leaf', kind: 'door', hostShapeId: wall.id, points: rect(63.91, 9, 64.09, 11), blockingHeightMeters: 2.3 };

function path({ source = map, derived = {}, shapes = [], featureStates = {}, floorId = 'L4-1', ...mover } = {}) {
  const elevationMeters = mover.elevationMeters ?? floors.find(f => f.id === floorId).baseElevationMeters;
  const preferences = { featureStates, occlusionShapes: shapes };
  const grid = createNavigationGrid(source, derived, null, {
    appState: { preferences }, moverContext: { movementMode: 'walk', floorId, elevationMeters, ...mover },
  });
  const p = ([x, y]) => ({ x, y, elevationMeters });
  return {
    grid,
    move: (start, end, options) => inspectDirectNavigationPath(grid, p(start), p(end), options),
    both(start, end) {
      const walk = this.move(start, end);
      const occluders = deriveVisionOccluders(source, preferences, derived, { floorId });
      const sight = inspectLineOfSight({ from: p(start), to: p(end), occluders, metersPerUnit: source.metersPerUnit });
      return [walk.valid, sight.clear];
    },
  };
}

test('frontier inn walls, transparent window, 201/202 partition and opening the door on 2F', async () => {
  const { runtimeData: source } = await buildStandardMapFromSource('maps/frontier-tavern-inn');
  const lower = path({ source });
  assert.equal(lower.move([11.4, 9.5], [15, 9.5]).blockingFeatureId, 'tavern-partition-west');
  assert.deepEqual(lower.both([11.5, 13.5], [11.5, 22.5]), [false, true]);
  assert.deepEqual(lower.both([10, 13], [10, 17]), [true, true]);
  const upper = path({ source, floorId: 'L4-2' });
  assert.deepEqual(upper.both([12, 9], [17, 9]), [false, false]);
  assert.equal(upper.move([12, 9], [17, 9]).blockingFeatureId, 'tavern-2f-partition-201-202');
  assert.deepEqual(upper.both([12, 16], [12, 22]), [false, false]);
  assert.deepEqual(upper.both([12.5, 9], [12.5, 13.5]), [false, false]);
  const opened = path({ source, floorId: 'L4-2', featureStates: { 'tavern-2f-room-nw-door': { open: true } } });
  assert.deepEqual(opened.both([12.5, 9], [12.5, 13.5]), [true, true]);
  const clip = { featureId: 'tavern-2f-wall-north', polygon: rect(10, 5, 14, 8) };
  const breached = path({ source, floorId: 'L4-2', derived: { clipHits: [clip] } });
  assert.deepEqual(breached.both([12, 9], [12, 3]), [true, true]);
  assert.deepEqual(breached.both([16, 9], [16, 3]), [false, false]);
});

test('disk sweep catches a sub-cell wall on a chunk edge, grazes, and diagonals in either direction', () => {
  const route = path({ shapes: [wall] });
  assert.deepEqual(route.both([20, 12], [110, 12]), [false, false]);
  assert.equal(route.move([63.4, 8], [64.6, 8]).blockingFeatureId, 'thin');
  assert.equal(route.move([64.6, 8], [63.4, 8]).blockingFeatureId, 'thin');
  assert.equal(route.move([62, 19.4], [66, 19.4]).valid, false);
  assert.equal(route.move([62, 19.5], [66, 19.5]).valid, true);
  assert.equal(route.move([63.8, 8], [62, 8]).escapedBlockedStart, true);
  assert.equal(route.move([63.8, 8], [66, 8]).valid, false);
  const diagonal = path({ shapes: [{ ...wall, points: [[61, 4], [61.04, 4], [67, 10], [66.96, 10]] }] });
  assert.deepEqual(diagonal.both([61, 10], [67, 4]), [false, false]);
});

test('a hosted drawn door inherits its floor, updates the same grid and never clears another wall', () => {
  const shapes = [{ ...wall, floorId: 'L4-2' }, door];
  const featureStates = {};
  assert.deepEqual(path({ shapes }).both([61, 10], [67, 10]), [true, true]);
  const second = path({ shapes, floorId: 'L4-2', featureStates });
  assert.deepEqual(second.both([61, 10], [67, 10]), [false, false]);
  featureStates.leaf = { open: true };
  assert.deepEqual(second.both([61, 10], [67, 10]), [true, true]);
  assert.deepEqual(second.both([61, 8], [67, 8]), [false, false]);
  shapes.push({ ...shapes[0], id: 'other' });
  assert.deepEqual(second.both([61, 10], [67, 10]), [false, false]);
  const feature = featureForOcclusionDoor(map, { occlusionShapes: shapes }, door.id);
  assert.equal(feature.floorId, 'L4-2');
  const interaction = validateDoorInteraction({ mapPackage: map, scene: { occlusionShapes: shapes.slice(0, 2) },
    token: { x: 63, y: 10, placement: 'map', floorId: 'L4-2', elevationMeters: 3 }, feature, action: 'open' });
  assert.equal(interaction.valid, true);
  assert.equal(interaction.target.elevationMeters, 3);
});

test('height, independent movement and sight, and sloped flight all respect the floor base', () => {
  const upper = { shapes: [{ ...wall, floorId: 'L4-2' }], movementMode: 'fly', floorId: 'L4-2' };
  assert.deepEqual(path({ ...upper, elevationMeters: 5.4 }).both([60, 8], [68, 8]), [false, false]);
  assert.deepEqual(path({ ...upper, elevationMeters: 5.6 }).both([60, 8], [68, 8]), [true, true]);
  assert.equal(path({ ...upper, elevationAtPoint: p => 7 - (p.x - 60) * .5 }).move([60, 8], [68, 8]).valid, false);
  assert.equal(path({ ...upper, elevationAtPoint: p => 8 - (p.x - 60) * .5 }).move([60, 8], [68, 8]).valid, true);
  const glass = { ...wall, blocksVision: false };
  assert.deepEqual(path({ shapes: [glass] }).both([60, 8], [68, 8]), [false, true]);
  assert.deepEqual(path({ shapes: [{ ...wall, blocksMovement: false }] }).both([60, 8], [68, 8]), [true, false]);
  assert.doesNotThrow(() => assertOcclusionReferences([glass, door], map));
  assert.throws(() => assertOcclusionReferences([glass, { ...door, floorId: 'L4-2' }], map),
    { code: 'invalid_reference' });
});

test('cuts use floor and shape IDs, respect breach width, and do not erase later walls', () => {
  const cut = { tier: 'L4', floorId: 'L4-2', shapeIds: ['thin'], polygon: rect(63, 9.6, 65, 10.4) };
  const derived = { structuralCuts: [cut] };
  const route = path({ derived, shapes: [wall] });
  assert.deepEqual(route.both([61, 10], [67, 10]), [false, false]);
  cut.floorId = 'L4-1';
  assert.deepEqual(route.both([61, 10], [67, 10]), [false, true]);
  cut.polygon = rect(63, 9.5, 65, 10.5);
  assert.deepEqual(route.both([61, 10], [67, 10]), [true, true]);
  assert.deepEqual(route.both([61, 8], [67, 8]), [false, false]);
  cut.tier = 'L1';
  const upper = { floorId: 'L4-2', derived };
  assert.deepEqual(path({ ...upper, shapes: [{ ...wall, floorId: upper.floorId }] }).both([61, 10], [67, 10]), [true, true]);
  assert.deepEqual(path({ ...upper, shapes: [{ ...wall, id: 'new', floorId: upper.floorId }] }).both([61, 10], [67, 10]), [false, false]);
});

test('ground cuts replace water with difficult terrain and manual zones respect floor and flight', () => {
  const polygon = rect(4, 4, 15, 15);
  const source = { ...map, liquidBodies: [{ polygon }], difficultTerrainZones: [{ polygon: rect(21, 4, 31, 15), floorId: 'L4-2' }] };
  assert.equal(path({ source }).move([6, 6], [12, 6]).valid, false);
  for (const tier of ['L0', 'L1']) {
    const derived = { structuralCuts: [{ tier, polygon }] };
    const lower = path({ source, derived });
    const upper = path({ source, derived, floorId: 'L4-2' });
    const flying = path({ source, derived, movementMode: 'fly' });
    const crossed = lower.move([6, 6], [12, 6]);
    assert.equal(crossed.valid, true);
    assert.equal(crossed.terrainCellCounts.difficult, crossed.visitedCellCount);
    assert.equal(flying.move([6, 6], [12, 6]).terrainCellCounts.difficult, 0);
    assert.equal(upper.move([6, 6], [12, 6]).terrainCellCounts.difficult, 0);
    assert.equal(lower.move([22, 6], [28, 6]).terrainCellCounts.difficult, 0);
    assert.ok(upper.move([22, 6], [28, 6]).terrainCellCounts.difficult > 0);
  }
});

test('forest bridge has its own walkable deck, broken sections reveal water unless replaced by physical rubble', async () => {
  const { runtimeData: source } = await buildStandardMapFromSource('maps/forest-ambush-bridge');
  const polygon = rect(18, 24, 19, 27);
  const clipHits = [{ featureId: 'ambush-wood-bridge', polygon }];
  const cross = derived => path({ source, derived }).move([18.5, 21], [18.5, 30]);
  assert.equal(cross({}).valid, true);
  assert.equal(cross({ clipHits }).valid, false);
  assert.equal(path({ source, derived: { clipHits } }).move([16.5, 21], [16.5, 30]).valid, true);
  for (const tier of ['L0', 'L1']) {
    const hit = cross({ clipHits, structuralCuts: [{ tier, polygon }] });
    assert.equal(hit.valid, true);
    assert.ok(hit.terrainCellCounts.difficult > 0);
    assert.equal(hit.terrainCellCounts.water, 0);
  }
});

test('spawn positions avoid drawn walls on their own floor and land at the floor base', () => {
  const scene = { occlusionShapes: [{ ...wall, floorId: 'L4-2' }] };
  const point = { x: 64, y: 10 };
  const [below] = allocateSpawnSlots(map, scene, point, 1);
  const [above] = allocateSpawnSlots(map, scene, { ...point, floorId: 'L4-2' }, 1);
  assert.equal(below.x, 64);
  assert.equal(below.elevationMeters, 0);
  assert.ok(Math.abs(above.x - 64) >= 0.53);
  assert.equal(above.elevationMeters, 3);
});

test('physical removal overrides legacy blocked ruins only inside the selected area', () => {
  const feature = { id: 'solid', category: 'wall', floorId: 'L4-1', mode: 'clip',
    geometry: { type: 'polygon', points: wall.points }, capabilities: { destructible: true,
      navigation: { blocks: true, passableWhenDestroyed: false },
      vision: { occluder: true, passableWhenDestroyed: false } } };
  const source = { ...map, features: [feature] };
  const area = { id: 'cut', shape: 'circle', origin: { x: 64, y: 10 }, radius: 1.5, damageAmount: 30,
    destructionVersion: 2, destructionMode: 'progressive', sourceFloorId: 'L4-1' };
  const { state } = commitProgressiveDamageEvent({ sceneEvents: [] }, area, source.features, null, source);
  const derived = deriveSceneState(state.sceneEvents);
  const tested = path({ source, derived });
  assert.deepEqual(tested.both([61, 10], [67, 10]), [true, true]);
  assert.deepEqual(tested.both([61, 5], [67, 5]), [false, false]);
  assert.deepEqual(path({ source, derived: { clipHits: derived.clipHits } }).both([61, 10], [67, 10]), [false, false]);
});

test('live movement preview follows the inn stairs, then resolves a breach against the remaining downstairs wall', async () => {
  const { runtimeData: mapPackage } = await buildStandardMapFromSource('maps/frontier-tavern-inn');
  const actor = { id: 'hero', name: 'Hero', type: 'pc', system: {}, effects: [] };
  const token = { id: 't1', actorId: actor.id, actorLink: true, placement: 'map', diameterMeters: 1,
    x: 10.2, y: 11.4, floorId: 'L4-1', elevationMeters: 0, effects: [] };
  const scene = { id: 'inn', mapPackage: { id: mapPackage.id, version: mapPackage.version },
    tokens: [token], sceneEvents: [], featureStates: {}, settings: {} };
  const world = { id: 'world', schemaVersion: 4, ruleset: { id: ruleset.id, version: ruleset.version },
    activeSceneId: scene.id, actors: [actor], statusDefinitions: [], scenes: [scene] };
  const api = { mapPackage, ruleset, getState: () => ({ preferences: { worldV2: world } }),
    world: { get: () => world, getActiveScene: () => scene, commit() { assert.fail('preview wrote state'); } },
    tokens: { get: () => token }, on() {}, emit() {} };
  createMovementTokenRuntimeSystem().register(api);
  createMovementFastPathSystem().register(api);
  const preview = (x, y) => api.movementFast.inspectTokenPath(token.id, [{ x, y }]);
  const up = preview(10.2, 13.5);
  assert.deepEqual(up.supportedRoute, [{ x: 10.2, y: 13.5, floorId: 'L4-2', elevationMeters: 3 }]);
  Object.assign(token, up.supportedRoute[0]);
  assert.equal(preview(10.2, 11.4).supportedRoute[0].floorId, 'L4-1');
  Object.assign(token, { x: 12, y: 9 });
  assert.equal(preview(17, 9).code, 'path_blocked');
  assert.equal(preview(12, 3).code, 'path_blocked');
  const blast = { id: 'blast', shape: 'circle', origin: { x: 12, y: 6.3 }, radius: 2.4, damageAmount: 50,
    sourceFloorId: 'L4-2', destructionVersion: 2, destructionMode: 'progressive' };
  const cut = destructionLayers => commitProgressiveDamageEvent(scene, { ...blast, destructionLayers },
    mapPackage.features, null, mapPackage).state.sceneEvents;
  scene.sceneEvents = cut(1);
  assert.equal(preview(12, 7.75).supportedRoute[0].floorId, 'L4-1');
  assert.equal(preview(12, 3).code, 'path_blocked');
  scene.sceneEvents = cut(2);
  const collapsed = preview(12, 3);
  assert.deepEqual(collapsed.supportedRoute, [{ x: 12, y: 3, floorId: 'L4-1', elevationMeters: 0 }]);
  assert.ok(collapsed.costMeters > collapsed.segments[0].distanceMeters);
  scene.sceneEvents = [];
  assert.equal(preview(12, 3).code, 'path_blocked');
});
