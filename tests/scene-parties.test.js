import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultActor } from '../src/actor/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { normalizeWorldV2 } from '../src/world/model.js';
import { applyWorldOperations, applyWorldOperationPatch, createWorldOperationPatch, projectWorldOperationState, stateForScene } from '../src/world/operations.js';
import { assertPersistedWorldV2 } from '../src/world/validation.js';
import { resolveSceneContext } from '../src/world/scene-context.js';
import { worldOperationsToDocumentWrites, documentWritesToWorldOperations } from '../src/documents/protocol.js';

const map = { id: 'plain', version: '1.0.0', width: 64, height: 64, metersPerUnit: 1,
  spawnPoints: [{ id: 'camp', x: 25, y: 25, radiusMeters: 5 }], features: [] };
const gm = { role: 'gm', userId: 'keeper' };
const player = userId => ({ role: 'player', userId, identityStatus: 'active' });
const world = s => s.preferences.worldV2;
const canonical = (s, id) => world(s).scenes.find(x => x.id === id);
const apply = (s, ops, source = gm) => applyWorldOperations(s, [].concat(ops), { source, ruleset, mapForScene: () => map }).state;
const activate = sceneId => ({ type: 'scene.activate', payload: { sceneId } });
const party = (action = 'assign', args = {}) => ({ type:'scene.party', payload: { action, groupId: 'blue', ...args } });
const join = party('assign', { name: '蓝队', userIds: ['p1', 'p2'], tokenIds: ['one', 'two'], sceneId: 'town', targetSceneId: 'tomb', spawnPointId: 'camp' });
const direction = (s, id) => resolveSceneContext(world(s), player(id)).activeSceneId;
function setup() {
  const actors = ['one','two','three'].map(id => createDefaultActor({ id, name: id, type: 'pc', ruleset }));
  const tokens = actors.map((a,i) => ({ id:a.id, actorId:a.id, actorLink:true, placement:'map', x:2 + i * 4, y: 10 }));
  const worldV2 = normalizeWorldV2({
    id:'world', name:'Split', schemaVersion:4, activeSceneId:'town', actors,
    ruleset:{id:ruleset.id,version:ruleset.version},
    scenes:['town','tomb','woods'].map(id=>({id, name:id, tokens:id === 'town' ? tokens : [], mapPackage: {id: map.id, version:map.version}})),
  }, { mapPackage: map, ruleset });
  return projectWorldOperationState({preferences:{worldV2}});
}

test('a split is atomic, persists in a patch, stays independent of the GM and returns to the original map', () => {
  const original = setup();
  assert.equal(direction(apply(original,activate('woods')), 'p1'), 'woods');
  const commands = documentWritesToWorldOperations(worldOperationsToDocumentWrites([join]));
  const sent = apply(original, commands);
  assert.equal(canonical(original, 'town').tokens.length, 3);
  assertPersistedWorldV2(world(sent));
  assert.equal(canonical(sent, 'tomb').tokens.length, 2);
  assert.equal(canonical(sent, 'town').tokens.length, 1);
  assert.notEqual(canonical(sent,'tomb').tokens[0].x + ',' + canonical(sent,'tomb').tokens[0].y,
    canonical(sent,'tomb').tokens[1].x + ',' + canonical(sent,'tomb').tokens[1].y);
  const restored = applyWorldOperationPatch(original, createWorldOperationPatch(original, sent));
  assert.deepEqual(world(restored).sceneRouting, world(sent).sceneRouting);
  const gmElsewhere = apply(restored,activate('woods'));
  assert.equal(direction(gmElsewhere,'p1'),'tomb');
  assert.equal(direction(gmElsewhere,'p3'),'town');
  assert.throws(()=>apply(gmElsewhere, party('disband')));
  const joined = apply(gmElsewhere,party('return'));
  assert.equal(canonical(joined,'town').tokens.length,3);
  assert.equal(direction(joined,'p1'),'town');
  const dissolved = apply(joined,party('disband'));
  assert.equal(direction(dissolved,'p1'),'woods');
  assert.equal(world(dissolved).sceneRouting,undefined);
});

test('unauthorized scene movement fails and party chat cannot address a different group', () => {
  const original=setup();
  assert.throws(()=>apply(original, join, player('p1')));
  assert.throws(()=>apply(original,party('assign',{...join.payload,spawnPointId:'missing'})));
  const sent=apply(original,join);
  assert.throws(()=>apply(sent,party('assign',{...join.payload,groupId:'red',tokenIds:[]})));
  const move = { type:'token.move',payload:{tokenId:'one',sceneId:'tomb',x:12,y:12} };
  assert.throws(()=>apply(sent,move,player('p3')), {code:'scene_not_active'});
  const moved = apply(sent,move,player('p1'));
  assert.equal(canonical(moved,'tomb').tokens[0].x,12);
  assert.equal(world(moved).activeSceneId,'town');
  assert.deepEqual(moved.preferences.entitySystem.tokens.map(t=>t.id),['three']);
  const chat = {type:'chat.append',payload:{text:'secret',channel:'party',groupId:'blue'}};
  assert.throws(()=>apply(moved,chat,player('p3')), {code:'party_chat_denied'});
  const message = apply(moved,chat,player('p2')).preferences.chatSystem.messages.at(-1);
  assert.equal(message.groupId,'blue');
  assert.deepEqual(message.partyRecipients,['p1','p2']);
  assert.equal(message.sceneId,'tomb');
  const stale={type:'chat.append',payload:{text:'旧草稿',channel:'scene',sceneId:'town'}};
  assert.throws(()=>apply(moved,stale,player('p2')),{code:'scene_not_active'});
  assert.throws(()=>apply(moved,party('assign',{sceneId:'tomb',targetSceneId:'tomb',tokenIds:['one']})),/全部随行棋子/);
});

test('leaving combatants are removed from the origin without starting combat in the destination', () => {
  const s = setup();
  s.preferences.combatSystem = {schemaVersion:1,combat:{id:'fight',state:'active',round:3,turnIndex:2,
    combatants:['one','two','three'].map(id => ({tokenId:id,actorId:id}))}};
  const sent = apply(s,join);
  const combat = sent.preferences.combatSystem.combat;
  assert.equal(combat.round,3);
  assert.deepEqual(combat.combatants.map(c=>c.tokenId),['three']);
  assert.equal(combat.turnIndex,0);
  assert.equal(stateForScene(sent,'tomb').preferences.combatSystem.combat,null);
});

test('GM and players retain separate initiative records across scene switches', () => {
  let s=apply(setup(),join);
  const system=(id,round)=>({schemaVersion:1,combat:{id,state:'active',round,turnIndex:0,combatants:[{tokenId:id,actorId:id}]}});
  s.preferences.combatSystem=system('three',4);
  s=apply(s,activate('tomb'));
  assert.equal(s.preferences.combatSystem.combat,null);
  s.preferences.combatSystem=system('one',7);
  const back=apply(s,activate('town'));
  assert.equal(back.preferences.combatSystem.combat.round,4);
  const other=stateForScene(back,'tomb');
  assert.equal(other.preferences.combatSystem.combat.round,7);
  other.preferences.combatSystem.combat.round++;
  assert.equal(canonical(back,'tomb').combatSystem.combat.round,7);
});
