import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultActor } from '../src/actor/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { normalizeWorldV2 } from '../src/world/model.js';
import { applyWorldOperations, projectWorldOperationState } from '../src/world/operations.js';
import { assertPersistedWorldV2 } from '../src/world/validation.js';
import { seedSceneTriggers } from '../deployment/local-server/trigger-presets.mjs';

const map = { id: 'plain', version: '1.0.0', width: 32, height: 32, metersPerUnit: 1,
  features: [{ id: 'east', type: 'door', capabilities: { openable: true } }] };
const worldOf = state => state.preferences.worldV2;
const current = state => worldOf(state).scenes[0];
const setup = (actorLink = true) => {
  const hero = createDefaultActor({ id: 'actor', name: 'Hero', type: 'pc', ruleset });
  const worldV2 = normalizeWorldV2({
    id: 'world', name: 'Demo', schemaVersion: 4, activeSceneId: 'scene',
    ruleset: { id: ruleset.id, version: ruleset.version }, actors: [hero],
    scenes: [{ id: 'scene', name: 'Scene', mapPackage: { id: map.id, version: map.version },
      tokens: ['one','two'].map((id,i) => ({ id, actorId: 'actor', placement: 'map', actorLink, x: 1, y: 2+i,
        visibility: { mode: i ? 'gm' : 'public', userIds: [] } })) }],
  }, { ruleset, mapPackage: map });
  return projectWorldOperationState({ preferences: { worldV2 } });
};
const context = { ruleset, mapForScene: () => map, source: { role: 'gm' }, rng: () => 20,
  movementHistory: { nextId: () => 'receipt' } };
const edit = (action, trigger) => ({ type: 'scene.trigger', payload: { sceneId: 'scene', trigger, triggerId: 'plate', action } });
const add = (mode, effects, rect = { x1: 5, y1: 1, x2: 7, y2: 4 }) =>
  edit('upsert', { id: 'plate', name: '密室机关', mode, rect, effects, fired: ['once'] });
const path = (x, id = 'one', via = []) => ({ type: 'token.movePath', payload: { sceneId: 'scene', tokenId: id,
  tokenIds: [id], waypoints: [...via, { x, y: 2 }] } });
const run = (state, ...operations) => {
  const positions = new Map(current(state).tokens.map(({ id, x, y }) => [id, { x, y }]));
  for (const { type, payload } of operations) {
    if (type !== 'token.movePath') continue;
    payload.expectedOrigins = { [payload.tokenId]: positions.get(payload.tokenId) };
    positions.set(payload.tokenId, payload.waypoints.at(-1));
  }
  return applyWorldOperations(state, operations, context);
};
const note = { type: 'handout', text: '钟声' };

test('movement crossing creates a committed trap, not a reversible move, preserving old state', () => {
  const before = run(setup(), add('once', [note, { type: 'damage', amount: 6, save: '反射', dc: 10 },
    { type: 'door', featureId: 'east', open: true, locked: false }, { type: 'reveal', tokenId: 'two' }])).state;
  const snapshot = structuredClone(before);
  const moved = run(before, path(12));
  assert.deepEqual(before, snapshot);
  assert.equal(moved.results[0].triggered, true);
  assert.equal(moved.results[0].moveId, undefined);
  const scene = current(moved.state);
  assert.deepEqual(scene.triggers[0].fired, ['once']);
  assert.deepEqual(scene.featureStates.east, { open: true, locked: false });
  assert.equal(moved.state.preferences.featureStates.east.open, true);
  assert.equal(scene.tokens[1].visibility.mode, 'public');
  assert.ok(scene.triggerNotices.some(n => n.text.includes('成功')));
  const hp = s => worldOf(s).actors[0].system.runtime.health.current;
  assert.equal(hp(moved.state), hp(before) - 3);
  assertPersistedWorldV2(worldOf(moved.state));
  const again = run(structuredClone(moved.state), path(1));
  assert.equal(again.results[0].moveId, 'receipt');
  assert.equal(hp(again.state), hp(moved.state));
  const reset = run(again.state, edit('reset'), path(12));
  assert.equal(hp(reset.state), hp(again.state) - 3);
  assert.equal(current(run(reset.state, edit('delete')).state).triggers.length, 0);
});

test('waypoints, tangent, inside, repeated entries, blocked and invalid batches', () => {
  const prepared = run(setup(), add('repeat', [note])).state;
  const bypass = run(prepared, path(12, 'one', [{ x: 1, y: 4 }, { x: 12, y: 4 }]));
  assert.equal(bypass.results[0].triggered, undefined);
  const side = run(prepared, path(2, 'one', [{ x: 12, y: 2 }])).state;
  assert.equal(current(side).triggerNotices.length, 1);
  const inside = run(side, path(6), path(6.5), path(15), path(1)).state;
  assert.equal(current(inside).triggerNotices.length, 3);
  assert.throws(() => run(prepared, path(10), path(90)));
  assert.equal(current(prepared).triggerNotices, undefined);
  assert.throws(() => applyWorldOperations(prepared, [edit('delete')], { ...context, source: { role: 'player' } }));
  assert.throws(() => run(prepared, add('once', [{ type: 'door', featureId: '__proto__', open: true }])));
});

test('per-token and party records are distinct, synthetic damage leaves the linked template intact', () => {
  for (const [mode, count] of [['token', 2], ['party', 1]]) {
    const input = setup(false);
    const { state } = run(input, add(mode, [{ type: 'damage', amount: 2 }]), path(12), path(12, 'two'), path(1));
    assert.equal(current(state).triggers[0].fired.length, count);
    assert.deepEqual(worldOf(state).actors, worldOf(input).actors);
    assert.ok(current(state).tokens[0].actorDelta.system.runtime.health);
  }
});

test('server-only map presets do not repopulate removed traps or affect other versions', () => {
  for (const id of ['harbor-warehouse','mountain-pass-fort','underground-temple']) {
    const scene = { mapPackage: { id, version: '1.0.0' } };
    seedSceneTriggers(scene);
    assert.ok(scene.triggers?.length);
    scene.triggers = [];
    seedSceneTriggers(scene);
    assert.deepEqual(scene.triggers, []);
  }
});

test('B25 group stops at earliest entry even for second member, later trap stays armed',()=>{
 const initial=run(setup(),add('once',[note],{x1:5,y1:2.5,x2:7,y2:4})).state;
 const scene=current(initial);
 scene.triggers.push({...structuredClone(scene.triggers[0]),id:'late',rect:{x1:9,y1:1,x2:10,y2:4}});
 const step=path(12);
 Object.assign(step.payload,{tokenIds:['one','two'],expectedOrigins:{one:{x:1,y:2},two:{x:1,y:3}}});
 const result=applyWorldOperations(initial,[step],context);
 const next=current(result.state);
 assert.equal(result.results[0].triggered,true);
 assert.deepEqual(next.triggers.map(t=>t.fired),[['once'],[]]);
 assert(next.tokens.every(t=>Math.abs(t.x-5)<1e-6));
 assert.equal(next.tokens[1].y-next.tokens[0].y,1);
 assert.equal(scene.tokens[0].x,1);
 console.log(JSON.stringify(result.results[0]));
});
