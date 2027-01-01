import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { createMovementHistory } from '../src/movement/history.js';
import { movementRouteBands, explorationPrefix } from '../src/movement/distance.js';
import { worldOperationsToDocumentWrites, documentWritesToWorldOperations } from '../src/documents/protocol.js';
import { applyWorldOperations, markMovementAdjudicationRequired } from '../src/world/operations.js';

function ruleset(capabilities = {}) {
  return prepareRuleset({
    id: 'movement-test', title: 'Movement Test', version: '1',
    movement: {
      describe: () => ({ walk: true, swim: true, waterWalk: false, fly: false,
        swimCostMultiplier: 2, ...capabilities }),
    },
  });
}

function map({ water = true, wallHeight = null } = {}) {
  return {
    id: 'movement-map', version: '1', width: 100, height: 100, metersPerUnit: 1,
    roadBuffers: [], floodRules: {}, navigation: { bridgeFeatureIds: [] },
    liquidBodies: water ? [{ id: 'water', polygon: [[40, 0], [60, 0], [60, 100], [40, 100]] }] : [],
    features: wallHeight === null ? [] : [{
      id: 'wall', geometry: { points: [[45, 0], [55, 0], [55, 100], [45, 100]] },
      capabilities: { navigation: { blocks: true, blockingHeightMeters: wallHeight } },
    }],
  };
}

function fixture({ budget = null } = {}) {
  const token = {
    id: 'token-a', actorId: 'actor-a', actorLink: true, actorDelta: null,
    placement: 'map', x: 10, y: 50, elevationMeters: 0, diameterMeters: 1,
    rotation: 0, movement: { mode: 'walk', spentMeters: 0, turnKey: null, adjudicationRequired: false },
    controllerUserIds: [], visibility: { mode: 'public', userIds: [] },
    vision: { enabled: true, preciseRangeOverrideMeters: null, vagueRangeOverrideMeters: null, overrideUserIds: [] },
    locked: false, showName: true, effects: [],
  };
  const scene = {
    id: 'scene-a', mapPackage: { id: 'movement-map', version: '1' }, tokens: [token],
    markers: [], attackAreas: [], sceneEvents: [], featureStates: {},
    settings: { gridVisible: true, lineOfSightEnabled: false, movementBudgetMetersPerTurn: budget },
  };
  const world = {
    schemaVersion: 4, id: 'world-a', ruleset: { id: 'movement-test', version: '1' },
    activeSceneId: 'scene-a', actors: [{ id: 'actor-a', name: 'A', type: 'pc', partyId: 'party', system: {}, effects: [] }],
    statusDefinitions: [], scenes: [scene],
  };
  const state = { preferences: { worldV2: world, combatSystem: { schemaVersion: 2, combat: {
    id: 'combat-a', state: 'active', round: 1, turnIndex: 0,
    combatants: [{ id: 'combatant-a', tokenId: 'token-a', actorId: 'actor-a', initiative: 1, order: 0 }],
    turnOrigin: { x: 10, y: 50, elevationMeters: 0 },
  } } } };
  return { state, world, scene, token };
}

const status = { capabilities: { canMove: true, collisionBypassGroups: [] }, statusVersion: 'test' };

test('multi-leg previews split at the ruleset speed and remaining turn budget using terrain costs', () => {
  const value = fixture({ budget: 80 });
  value.token.movement = { mode: 'swim', spentMeters: 10, turnKey: 'combat-a:1:0' };
  const sourceMap = map();
  const validate = createMovementAuthority(() => sourceMap);
  const origin = { x: 10, y: 50 }, waypoints = [{ x: 20, y: 50 }, { x: 90, y: 50 }];
  const inspection = validate({ ...value, origin, waypoints, movementMode: 'swim', status,
    ruleset: ruleset({ speedMeters: 40 }), includeSegments: true });
  assert.equal(inspection.code, 'movement_budget_exceeded');
  const profile = movementRouteBands([origin, ...waypoints], inspection);
  assert.deepEqual(profile.bands.map(b => b.kind), ['normal', 'extended', 'blocked']);
  assert.equal(profile.segments[0].cost, 10);
  assert.ok(profile.segments[1].cost > 70);
  assert.equal(profile.cost, inspection.costMeters);
  assert.equal(profile.distance, 80);
  assert.equal(profile.remaining, 70);
  assert.ok(profile.bands[0].points.at(-1).x < 40);
  assert.deepEqual(profile.bands[1].points[0], profile.bands[0].points.at(-1));
  assert.deepEqual(profile.bands[1].points.at(-1), profile.bands[2].points[0]);
  assert.equal(movementRouteBands([origin, ...waypoints], {}, .5).distance, 40);
});

test('blocked routes retain safe segments and never report an invented cost for the blocked segment', () => {
  const value = fixture(), sourceMap = map();
  const origin = { x: 10, y: 50 }, waypoints = [{ x: 20, y: 50 }, { x: 90, y: 50 }];
  const inspection = createMovementAuthority(() => sourceMap)({ ...value, origin, waypoints, status,
    ruleset: ruleset(), includeSegments: true });
  const profile = movementRouteBands([origin, ...waypoints], inspection);
  assert.deepEqual(profile.bands.map(b => b.kind), ['normal', 'blocked']);
  assert.deepEqual(profile.segments.map(s => s.cost), [10, null]);
});

function moveHistoryFixture() {
  const { state, token, scene } = fixture({ budget: 14 });
  token.movement = { ...token.movement, spentMeters: 4, turnKey: 'combat-a:1:0' };
  scene.tokens.push({ ...structuredClone(token), id: 'token-b', y: 55 });
  const sourceMap = map({ water: false });
  const validate = createMovementAuthority(() => sourceMap);
  const movementHistory = createMovementHistory();
  const context = { movementHistory, source: { role: 'player', userId: 'alice' }, sessionId: 'session',
    mapMetrics: sourceMap, validateTokenMovePath: args => validate({ ...args, ruleset: ruleset(), status }) };
  const path = { type: 'token.movePath', payload: { sceneId: scene.id, tokenId: token.id, tokenIds: ['token-a', 'token-b'],
    expectedOrigins: { 'token-a': { x: 10, y: 50 }, 'token-b': { x: 10, y: 55 } },
    waypoints: [{ x: 15, y: 50 }, { x: 15, y: 55 }] } };
  assert.throws(()=>applyWorldOperations(state,[path],context),{code:'combat_turn_locked'});
  state.preferences.combatSystem.combat.state='inactive';
  const moved = applyWorldOperations(state, [path], context);
  const undo = { type: 'token.undoMove', payload: { sceneId: scene.id, tokenId: token.id, moveId: moved.results[0].moveId } };
  return { state, context, moved, undo, path, commit: () => movementHistory.commit(state, moved, context.source, context.sessionId) };
}

test('group undo uses a private committed receipt, restores prior spend and round-trips the protocol', () => {
  const { context, moved, undo, commit } = moveHistoryFixture();
  const writes = worldOperationsToDocumentWrites([undo]);
  assert.deepEqual(documentWritesToWorldOperations(writes), [undo]);
  assert.throws(() => applyWorldOperations(moved.state, [undo], context), { code: 'movement_undo_stale' });
  commit();
  assert.equal(JSON.stringify(moved.state).includes(undo.payload.moveId), false);
  assert.equal(moved.state.preferences.worldV2.scenes[0].tokens[1].movement.spentMeters, 10);
  const restored = applyWorldOperations(moved.state, [undo], context);
  assert.deepEqual(restored.state.preferences.worldV2.scenes[0].tokens.map(t => [t.x, t.y, t.movement.spentMeters]),
    [[10, 50, 4], [10, 55, 4]]);
  context.movementHistory.commit(moved.state, restored, context.source, context.sessionId);
  assert.throws(() => applyWorldOperations(moved.state, [undo], context), { code: 'movement_undo_stale' });
});

test('changing session, turn, group member position or standability rejects undo without partial mutation', () => {
  const { context, moved, undo, commit } = moveHistoryFixture();
  commit();
  const run = (state, options = {}) => applyWorldOperations(state, [undo], { ...context, ...options });
  assert.throws(() => run(moved.state, { sessionId: 'other' }), { code: 'movement_undo_stale' });
  const later = structuredClone(moved.state);
  later.preferences.combatSystem.combat.state='active';
  later.preferences.combatSystem.combat.round++;
  assert.throws(() => run(later), { code: 'movement_undo_stale' });
  const changed = structuredClone(moved.state);
  changed.preferences.worldV2.scenes[0].tokens[1].x++;
  assert.throws(() => run(changed), { code: 'movement_undo_stale' });
  const denied = args => args.token.id === 'token-b' ? { valid: false, code: 'path_blocked' } : { valid: true };
  assert.throws(() => run(moved.state, { validateTokenMovePath: denied }), { code: 'path_blocked' });
  assert.equal(moved.state.preferences.worldV2.scenes[0].tokens[0].x, 15);
  assert.throws(() => applyWorldOperations(moved.state, [{ ...undo, payload: { ...undo.payload, x: 1 } }], context),
    { code: 'invalid_world_operation' });
});

test('party lock is GM-only and protects every player movement intent including undo', () => {
  const { context, moved, undo, path, commit } = moveHistoryFixture();
  commit();
  const lock = { type: 'scene.settings.patch', payload: { sceneId: 'scene-a', patch: { partyMovementLocked: true } } };
  assert.throws(() => applyWorldOperations(moved.state, [lock], context), { code: 'party_movement_gm_only' });
  const gm = { ...context, source: { role: 'gm' } };
  const locked = applyWorldOperations(moved.state, [lock], gm).state;
  for (const type of ['token.movePath', 'token.move', 'token.slabDrop', 'window.traverse', 'token.undoMove']) {
    assert.throws(() => applyWorldOperations(locked, [{ type, payload: type === 'token.undoMove' ? undo.payload : path.payload }],
      context), { code: 'party_movement_locked' });
  }
  const next = applyWorldOperations(locked, [{ type: 'token.move', payload: { sceneId: 'scene-a',
    tokenId: 'token-a', x: 15, y: 55 } }], gm);
  assert.equal(next.state.preferences.worldV2.scenes[0].settings.partyMovementLocked, true);
});

test('walk cannot enter water while swim and water walk use terrain-specific costs', () => {
  const value = fixture();
  const sourceMap = map();
  const validate = createMovementAuthority(() => sourceMap);
  const common = { ...value, origin: { x: 10, y: 50, elevationMeters: 0 },
    waypoints: [{ x: 90, y: 50, elevationMeters: 0 }], status };
  assert.equal(validate({ ...common, ruleset: ruleset(), movementMode: 'walk' }).code, 'path_blocked');
  const swimming = validate({ ...common, ruleset: ruleset(), movementMode: 'swim' });
  assert.equal(swimming.valid, true);
  assert.ok(swimming.costMeters > 80 && swimming.costMeters < 110);
  const walkingOnWater = validate({ ...common, ruleset: ruleset({ waterWalk: true }), movementMode: 'waterWalk' });
  assert.equal(walkingOnWater.valid, true);
  assert.equal(walkingOnWater.costMeters, 80);
});

test('3D interpolation blocks the exact obstacle top and permits a path above it', () => {
  const value = fixture();
  const sourceMap = map({ water: false, wallHeight: 5 });
  const validate = createMovementAuthority(() => sourceMap);
  const common = { ...value, ruleset: ruleset({ fly: true }), status, movementMode: 'fly', verticalAction: 'takeoff',
    origin: { x: 10, y: 50, elevationMeters: 0 } };
  const touching = validate({ ...common, waypoints: [{ x: 90, y: 50, elevationMeters: 10 }] });
  assert.equal(touching.valid, false);
  assert.equal(touching.code, 'path_blocked');
  const clear = validate({ ...common, waypoints: [{ x: 90, y: 50, elevationMeters: 12 }] });
  assert.equal(clear.valid, true);
  assert.ok(clear.costMeters > 80);
});

test('movement budget and canonical position are committed atomically', () => {
  const value = fixture({ budget: 90 });
  const sourceMap = map();
  const movementRuleset = {...ruleset({ waterWalk: true,speedMeters:50 }),combat:{actionBudget:{stepMeters:1.5}}};
  const validate = createMovementAuthority(() => sourceMap);
  const result = applyWorldOperations(value.state, [{
    type: 'token.movePath', payload: {
      sceneId: 'scene-a', tokenId: 'token-a', tokenIds: ['token-a'],
      expectedOrigins: { 'token-a': { x: 10, y: 50, elevationMeters: 0 } },
      waypoints: [{ x: 90, y: 50, elevationMeters: 0 }], movementMode: 'waterWalk', method: 'drag',
    },
  }], { ruleset: movementRuleset, mapMetrics: { width: 100, height: 100 },
    validateTokenMovePath: args => validate({ ...args, ruleset: movementRuleset, status }) });
  const moved = result.state.preferences.worldV2.scenes[0].tokens[0];
  assert.equal(moved.x, 90);
  assert.equal(moved.movement.spentMeters, 80);
  assert.equal(result.results[0].motion[0].costMeters, 80);

  const before = structuredClone(result.state);
  assert.throws(() => applyWorldOperations(result.state, [{
    type: 'token.movePath', payload: {
      sceneId: 'scene-a', tokenId: 'token-a', tokenIds: ['token-a'],
      expectedOrigins: { 'token-a': { x: 90, y: 50, elevationMeters: 0 } },
      waypoints: [{ x: 75, y: 50, elevationMeters: 0 }], movementMode: 'walk', method: 'drag',
    },
  }], { ruleset: movementRuleset, mapMetrics: { width: 100, height: 100 },
    validateTokenMovePath: args => validate({ ...args, ruleset: movementRuleset, status }) }),
  { code: 'movement_budget_exceeded' });
  assert.deepEqual(result.state, before);
});

test('takeoff and landing require flight and landing returns to walk mode', () => {
  const value = fixture();
  const validate = createMovementAuthority(() => map({ water: false }));
  const common = { ...value, ruleset: ruleset({ fly: true }), status, movementMode: 'fly' };
  const takeoff = validate({ ...common,
    origin: { x: 10, y: 50, elevationMeters: 0 },
    waypoints: [{ x: 10, y: 50, elevationMeters: 6 }], verticalAction: 'takeoff',
  });
  assert.equal(takeoff.valid, true);
  assert.equal(takeoff.movementState.mode, 'fly');

  value.token.elevationMeters = 6;
  value.token.movement.mode = 'fly';
  const landing = validate({ ...common,
    origin: { x: 10, y: 50, elevationMeters: 6 },
    waypoints: [{ x: 10, y: 50, elevationMeters: 0 }], verticalAction: 'landing',
  });
  assert.equal(landing.valid, true);
  assert.equal(landing.movementState.mode, 'walk');

  const denied = validate({ ...common, ruleset: ruleset({ fly: false }),
    origin: { x: 10, y: 50, elevationMeters: 0 },
    waypoints: [{ x: 10, y: 50, elevationMeters: 6 }], verticalAction: 'takeoff',
  });
  assert.equal(denied.code, 'movement_flight_forbidden');
});

test('losing flight preserves position and marks the Token for GM adjudication', () => {
  const value = fixture();
  value.token.elevationMeters = 12;
  value.token.movement = { mode: 'fly', spentMeters: 4, turnKey: 'turn', adjudicationRequired: false };
  const before = { x: value.token.x, y: value.token.y, elevationMeters: value.token.elevationMeters };
  assert.equal(markMovementAdjudicationRequired(value.state, ruleset({ fly: false })), true);
  const token = value.state.preferences.worldV2.scenes[0].tokens[0];
  assert.deepEqual({ x: token.x, y: token.y, elevationMeters: token.elevationMeters }, before);
  assert.equal(token.movement.adjudicationRequired, true);
  assert.equal(markMovementAdjudicationRequired(value.state, ruleset({ fly: true })), false);
  assert.equal(token.movement.adjudicationRequired, true);
});

test('shared Actor resolution preserves per-Token flight rules and independent Actor overrides', () => {
  const value = fixture();
  value.token.elevationMeters = 12;
  value.token.movement.mode = 'fly';
  value.scene.tokens.push({ ...structuredClone(value.token), id: 'token-b' },
    { ...structuredClone(value.token), id: 'token-c', actorLink: false, actorDelta: { name: 'Synthetic' } });
  const policy = prepareRuleset({ id: 'movement-test', title: 'Movement Test', version: '1', movement: {
    describe: (actor, { token }) => ({ walk: true, fly: token.id === 'token-a' || actor.name === 'Synthetic' }),
  } });
  assert.equal(markMovementAdjudicationRequired(value.state, policy), true);
  assert.deepEqual(value.state.preferences.worldV2.scenes[0].tokens.map(token => token.movement.adjudicationRequired), [false, true, false]);
  assert.deepEqual(value.scene.tokens.map(token => token.movement.adjudicationRequired), [false, false, false]);
});

for(const conflict of [false,true])test('B25 independent other scene and third token undo conflict='+conflict,()=>{
  const {context,moved,undo,commit}=moveHistoryFixture();
  commit();
  const latest=structuredClone(moved.state);
  const world=latest.preferences.worldV2,scene=world.scenes[0];
  const remote={...structuredClone(scene),id:'other-scene'};
  remote.tokens[0].x=33;
  world.scenes.push(remote);
  const third={...structuredClone(scene.tokens[1]),id:'token-c',x:conflict?10:26,y:55};
  scene.tokens.push(third);
  const previous=structuredClone(latest);
  const reverse=()=>applyWorldOperations(latest,[undo],context);
  if(conflict)assert.throws(reverse,{code:'movement_undo_stale'});
  else {
    const result=reverse().state.preferences.worldV2;
    assert.deepEqual(result.scenes[1],remote);
    assert.deepEqual(result.scenes[0].tokens[2],third);
    assert.deepEqual(result.scenes[0].tokens.slice(0,2).map(t=>[t.x,t.y]),[[10,50],[10,55]]);
  }
  assert.deepEqual(latest,previous);
});

test('exploration prefix never adds distance at an exact five metre budget',()=>{
  const input=[{x:22,y:8}];
  const step=explorationPrefix({x:10,y:8},input,[{dx:0,dy:0}],5,()=>false);
  assert.deepEqual(step,{unknown:true,waypoints:[{x:15,y:8}]});
  assert.equal(input[0].x,22);
});
test('exploration prefix preserves bends and stops the group at the first unseen member',()=>{
  const origin={x:1,y:1},party=[{dx:0,dy:0},{dx:0,dy:5}];
  const input=[{x:7,y:1},{x:7,y:2},{x:39,y:2},{x:40,y:3}];
  const known=(x,y)=>y===0 || x<3 || x>=5;
  const limited=explorationPrefix(origin,input,party,5,known);
  assert(limited.unknown);
  assert.equal(limited.waypoints.length,3);
  assert.deepEqual(limited.waypoints.slice(0,2),input.slice(0,2));
  assert(Math.abs(limited.waypoints[2].x-20)<1e-6);
  assert.deepEqual(explorationPrefix(origin,input,[party[0]],5,known),{unknown:false,waypoints:input});
});
test('exploration prefix measures map units, preserves a short request and refuses unbounded input',()=>{
  const start={x:1,y:1}, party=[{dx:0,dy:0}];
  const probe=x=>explorationPrefix(start,[{x,y:1}],party,2.5,()=>false);
  assert.deepEqual(probe(2).waypoints,[{x:2,y:1}]);
  assert(Math.abs(probe(11).waypoints[0].x-3.5)<1e-6);
  assert.equal(probe(1e30),null);
});
