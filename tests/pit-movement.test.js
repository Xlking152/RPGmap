import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { commitProgressiveDamageEvent, commitRestoreEvent, deriveFloodRegions, deriveSceneState,
  undoLastSceneEvent } from '../src/engine/state.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { resolvePitMove } from '../src/movement/pit.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { describeObjectInspector } from '../src/ui/object-inspector.js';

const map = { id: 'test', width: 40, height: 40, metersPerUnit: 0.5, features: [], terrainElevationZones: [
  { id: 'other', elevationMeters: -1, polygon: [[1, 1], [5, 1], [5, 5], [1, 5]] },
  { id: 'basin', elevationMeters: -2, polygon: [[20, 1], [32, 1], [32, 31], [20, 31]] },
] };
const token = { id: 'pc', actorId: 'hero', placement: 'map', x: 16.5, y: 15, elevationMeters: 0 };

test('the closest pit edge works on a scaled map, from the centre and after undo', () => {
  const derived = deriveSceneState([]);
  const jump = resolvePitMove(token, map, derived);
  assert.deepEqual(jump, { x: 22.4, y: 15, elevationMeters: -2, verticalAction: 'pit-jump' });
  assert.equal(resolvePitMove({ ...token, x: 15 },map,derived), null);
  assert.equal(resolvePitMove({ ...token, ...jump, x: 25 },map,derived), null);
  const below = { ...token, ...jump, x: 23.5 };
  assert.deepEqual(resolvePitMove(below, map, derived), { x: 17.6, y: 15, elevationMeters: 0, verticalAction: 'pit-climb' });
  assert.deepEqual(resolvePitMove(below, { ...map, terrainElevationZones: [] }, derived),
    { x: 23.5, y: 15, elevationMeters: 0, verticalAction: 'pit-climb' });
  assert.equal(resolvePitMove({ ...token, floorId: 'L4-2' }, map, derived), null);
  assert.equal(resolvePitMove({ ...token, x: 10 }, map, derived), null);
  assert.match(new Map(describeObjectInspector({}, below, {}).properties).get('高度'), /^-/);
});

test('jumping and climbing respect obstacle, status and movement budget checks', () => {
  const jump = resolvePitMove(token, map, deriveSceneState([]));
  const scene = { id: 's', tokens: [token], sceneEvents: [], settings: {} };
  const args = { token, scene, origin: token, world: { activeSceneId: 's', actors: [] },
    destination: { ...jump, placement: 'map' }, status: { capabilities: {} },
    operationType: 'token.move', movementMode: 'walk', verticalAction: 'pit-jump' };
  const validate = createMovementAuthority(() => map);
  assert.equal(validate(args).valid, true);
  assert.equal(validate({ ...args, verticalAction: null }).code, 'invalid_destination');
  assert.equal(validate({ ...args, destination: { ...args.destination, elevationMeters: -200 } }).code, 'invalid_pit_destination');
  assert.equal(validate({ ...args, status: { capabilities: { canMove: false } } }).code, 'status_movement_forbidden');
  assert.equal(validate({ ...args, scene: { ...scene, settings: { movementBudgetMetersPerTurn: 1 } } }).code, 'movement_budget_exceeded');
  const wall = { id: 'wall', geometry: { points: [[17, 0], [19, 0], [19, 40], [17, 40]] },
    capabilities: { navigation: { blocks: true, blockingHeightMeters: 3 } } };
  const blocked = createMovementAuthority(() => ({ ...map, features: [wall] }));
  assert.equal(blocked(args).code, 'path_blocked');
});

test('bundled bridge map keeps identical flood geometry after reload, dam repair and undo', async () => {
  const archive = await readFile(new URL('../resources/bundled-maps/林间溪桥伏击战-1.0.1.rpgmap', import.meta.url));
  const { data } = inspectMapArchive(archive);
  const flood = state => deriveFloodRegions(deriveSceneState(state.sceneEvents), data.liquidBodies,
    data.features, data.floodRules, data.metersPerUnit, data.terrainElevationZones);
  const initial = { sceneEvents: [] };
  const { state } = commitProgressiveDamageEvent(initial, { id: 'breach', shape: 'circle',
    origin: { x: 29, y: 20.85 }, radius: 4, destructionEnabled: true, destructionMode: 'to_rubble' },
    data.features, ['wall'], data);
  const flooded = flood(state);
  assert.ok(flooded.some(region => region.id.includes('north-bank-basin')));
  const reloaded = JSON.parse(JSON.stringify(state));
  assert.deepEqual(flood(reloaded), flooded);
  const repaired = commitRestoreEvent(reloaded, ['north-bank-dam']);
  assert.deepEqual(flood(repaired), flood(initial));
  assert.deepEqual(flood(undoLastSceneEvent(repaired)), flooded);
});
