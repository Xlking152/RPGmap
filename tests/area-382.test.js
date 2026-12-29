import test from 'node:test';
import assert from 'node:assert/strict';
import { applyWorldOperations, projectWorldOperationState } from '../src/world/operations.js';
import { worldOperationsToDocumentWrites, documentWritesToWorldOperations } from '../src/documents/protocol.js';
import { previewSceneArea } from '../src/scene/area-resolution.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { createInitialActorDelta, resolveTokenActor } from '../src/token/actor.js';

function fixture(destroy = false) {
  const mapPackage = { id: 'test', version: '1', width: 36, height: 27, metersPerUnit: 1, features: [],
    floors: [{ id: 'one', floorIndex: 0, baseElevationMeters: 0, zRange: [0, 3] },
      { id: 'two', floorIndex: 1, baseElevationMeters: 3, zRange: [3, 6],
        floorSlab: { polygon: [[6, 6], [29, 6], [29, 19], [6, 19]], hardness: 5, hp: 30 } }] };
  const area = { id: 'explosion', shape: 'circle', origin: { x: 14, y: 11 }, radius: 3,
    destructionEnabled: destroy, destructionMode: 'obliterate', damageFloorMode: destroy ? 'all' : 'auto',
    severeDamage: destroy, craterEnabled: destroy, destructionTargets: ['terrain'] };
  const actor = ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'gob' });
  actor.system.health.max = 25;
  actor.system.runtime.health = ruleset.health.createRuntime({ max: 25, current: 25 });
  const tokens = ['a', 'b', 'c', 'd', 'lower', 'far'].map(id => ({ id, actorId: actor.id, placement: 'map',
    x: id === 'far' ? 20 : 14, y: 11, actorLink: !['c', 'd'].includes(id), effects: [],
    ...(['c', 'd'].includes(id) ? { actorDelta: createInitialActorDelta(actor, { ruleset }) } : {}),
    floorId: id === 'lower' ? 'one' : 'two', elevationMeters: id === 'lower' ? 0 : 3 }));
  const scene = { id: 'home', mapPackage: { id: 'test', version: '1' }, tokens, sceneEvents: [], attackAreas: [area] };
  const state = projectWorldOperationState({ preferences: { worldV2: { schemaVersion: 4, id: 'world', name: 'World',
    ruleset: { id: ruleset.id, version: ruleset.version }, activeSceneId: scene.id, actors: [actor], scenes: [scene] } } });
  const preview = previewSceneArea(scene, mapPackage, area, 'two');
  const op = { type: 'scene.area.resolve', payload: { sceneId: scene.id, areaId: area.id, guard: preview.guard, floorId: 'two',
    resolutionId: 'blast', formula: '2d6+1', targetIds: ['a', 'b', 'c'] } };
  const undo = { type: 'scene.area.undo', payload: { sceneId: scene.id, resolutionId: 'blast' } };
  let rolls = 0;
  function apply(state, action, role = 'gm') {
    const writes = worldOperationsToDocumentWrites([action], { worldId: 'world', sceneId: scene.id });
    const ops = documentWritesToWorldOperations(writes);
    return applyWorldOperations(state, ops, { ruleset, mapPackage, source: { role }, rng() { rolls++; return 2; } }).state;
  }
  return { scene, preview, state, op, undo, apply, rolls: () => rolls };
}

const hp = (state, id) => resolveTokenActor(state.preferences.worldV2, id, { ruleset }).actor.system.runtime.health.current;
test('hand-drawn HP only, single shared roll, filtered targets, linked actor once, independent deltas and undo', () => {
  const { state, preview, apply, op, undo, rolls } = fixture();
  assert.deepEqual(preview.targetIds, ['a', 'b', 'c', 'd']);
  assert.equal(preview.event, null);
  assert.equal(rolls(), 0);
  const hit = apply(state, op);
  assert.equal(rolls(), 2);
  assert.deepEqual(['a','b','c','d'].map(id => hp(hit, id)), [20,20,20,25]);
  assert.equal(hp(state, 'a'), 25);
  assert.equal(hit.sceneEvents.length, 0);
  assert.equal(hit.preferences.chatSystem.messages.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(hit.preferences.chatSystem)), hit.preferences.chatSystem);
  assert.throws(() => apply(hit, op), /已结算/);
  assert.equal(rolls(), 2);
  const restored = apply(hit, undo);
  assert.equal(hp(restored, 'a'), 25);
  assert.equal(hp(restored, 'c'), 25);
  assert.throws(() => apply(restored, undo), /撤回/);
});

test('fixed damage, destroyed slab and falling companions revert as a unit', () => {
  const { state, preview, apply, op, undo } = fixture(true);
  op.payload.formula = '4';
  assert.equal(preview.fallenTokens.length, 4);
  const hit = apply(state, op, 'offline');
  assert.equal(hp(hit, 'a'), 21);
  assert.equal(hit.sceneEvents.length, 1);
  assert.equal(hit.preferences.worldV2.scenes[0].tokens[3].floorId, 'one');
  const moved = structuredClone(hit);
  moved.preferences.worldV2.scenes[0].tokens[3].x++;
  assert.throws(() => apply(moved, undo), /已移动/);
  assert.equal(hp(moved, 'a'), 21);
  const restored = apply(hit, undo);
  assert.equal(hp(restored, 'a'), 25);
  assert.equal(restored.sceneEvents.length, 0);
  assert.equal(restored.preferences.entitySystem.tokens[3].floorId, 'two');
  assert.equal(restored.preferences.entitySystem.tokens[3].elevationMeters, 3);
});

test('a newly affected scene light invalidates the preview before committing', () => {
  const { state, op, apply, rolls } = fixture(true);
  state.preferences.worldV2.scenes[0].lights = [{ id: 'lamp', floorId: 'two', x: 14, y: 11,
    origin: { x: 14, y: 11 }, state: 'lit', kind: 'point', brightRadiusMeters: 4, dimRadiusMeters: 8 }];
  assert.throws(() => apply(state, op), /已变化/);
  assert.equal(rolls(), 0);
  assert.equal(state.sceneEvents.length, 0);
});

test('players, out of bounds, invalid dice and expired previews fail before mutation', () => {
  const { state, scene, op, apply, rolls } = fixture();
  assert.throws(() => apply(state, op, 'player'), /GM/);
  assert.throws(() => apply(state, { ...op, payload: { ...op.payload, targetIds: ['far'] } }), /范围内/);
  assert.throws(() => apply(state, { ...op, payload: { ...op.payload, formula: 'NaN' } }));
  scene.tokens[0].x++;
  assert.throws(() => apply(state, op), /重新预览/);
  assert.equal(rolls(), 0);
  assert.equal(hp(state, 'a'), 25);
});

test('P5: clearing or trimming chat cannot spend the same hit again, including after undo, WAL and reload',async()=>{
  const {state,op,apply,undo,rolls}=fixture();
  const {createWorldOperationPatch,applyWorldOperationPatch}=await import('../src/world/operations.js');
  op.payload.targetIds=['c'];
  const hit=apply(state,op);
  const restored=applyWorldOperationPatch(state,JSON.parse(JSON.stringify(createWorldOperationPatch(state,hit))));
  assert.equal(hp(restored,'c'),20);
  const clear=st=>apply(st,{type:'chat.clear',payload:{}});
  const empty=clear(JSON.parse(JSON.stringify(restored)));
  assert.equal(empty.preferences.chatSystem.messages.length,0);
  assert.throws(()=>apply(empty,op),/已结算/);
  assert.equal(rolls(),2);
  const unspent=apply(empty,undo);
  assert.equal(unspent.preferences.chatSystem.messages.length,0);
  assert.equal(hp(unspent,'c'),25);
  assert.throws(()=>apply(unspent,undo),/已.*撤回/);
  assert.throws(()=>apply(unspent,op),/已结算/);
  assert.equal(rolls(),2);
  const legacy=structuredClone(hit);
  delete legacy.preferences.worldV2.resolutionBook;
  legacy.preferences.chatSystem.messages.push(...Array.from({length:499},(_,i)=>({id:'row-'+i,text:'hi'})));
  const trimmed=apply(legacy,{type:'chat.append',payload:{text:'hi'}});
  assert.ok(!trimmed.preferences.chatSystem.messages.some(m=>m.data?.resolutionId==='blast'));
  assert.throws(()=>apply(trimmed,op),/已结算/);
  const next=apply(empty,{...op,payload:{...op.payload,resolutionId:'blast-next'}});
  assert.deepEqual(['a','b','c','d'].map(id=>hp(next,id)),[25,25,15,25]);
  assert.equal(rolls(),4);
});
