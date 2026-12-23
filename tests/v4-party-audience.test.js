import test from 'node:test';
import assert from 'node:assert/strict';
import { canUserControlToken, projectStateForAudience } from '../src/vision/audience.js';
import { createDocumentChanges, applyDocumentChanges } from '../src/documents/changes.js';
import { stateForScene } from '../src/world/operations.js';

function fixture() {
  const groups = ['first','second'].map(id => ({
    id, name:id+'-group', sceneId:id, homeSceneId:'first', userIds:[id+'-owner',id+'-member'], tokenIds:['shared-id'],
  }));
  const actors = groups.map(({id}) => ({ id:id+'-actor', name:id+' hero', type:'pc', partyId:'party', system:{}, effects:[] }));
  const scenes = groups.map(({id},index) => ({
    id, name:id+' area', mapPackage:{ id:id+'-map', version:'1.0.0' },
    featureStates:{ [id+'-door']:{ open:true } },
    tokens:[{ id:'shared-id', actorId:id+'-actor', actorLink:true, x:10+index, y:20,
      placement:'map', effects:[], visibility:{ mode:'party', userIds:[] } }],
    markers:[{ id:id+'-marker', visibility:{ mode:'public' } }], attackAreas:[],
    sceneEvents:[{ id:id+'-damage' }], settings:{ gridVisible:true },
    combatSystem:{ schemaVersion:1, combat:{ round:5+index, turnIndex:0,
      combatants:[{ tokenId:'shared-id', actorId:id+'-actor' }] } },
    triggers:[{ id:'hidden' }],
  }));
  const [first,second] = scenes;
  second.templateBaseline = { markers:[{ id:'hidden-baseline' }] };
  second.parentSceneId = first.id;
  second.dynamicPortals = [{ id:'back', x:50, y:50, radiusMeters:2, isReturnPortal:true, kind:'scene',
    label:'first door', targetSceneId:first.id, targetMapId:'first-map', targetX:33, targetY:10 }];
  const combatSystem = first.combatSystem;
  delete first.combatSystem;
  const messages = [
    ...groups.flatMap(({id}) => [
      { id:id+'-private', type:'chat', channel:'party', groupId:id, sceneId:id },
      { id:id+'-nearby', type:'chat', channel:'scene', sceneId:id },
    ]),
    { id:'posted', type:'chat', channel:'public', sceneId:'first', text:'notice' },
    { id:'other-roster', type:'combat', channel:'public', data:{ actorId:'first-actor' } },
    { id:'unattributed', type:'combat', text:'hidden report' },
    { id:'unexpected', type:'chat', channel:'team', text:'hidden room' },
  ];
  return { mapId:first.mapPackage.id, mapVersion:first.mapPackage.version,
    markers:first.markers, attackAreas:[], sceneEvents:first.sceneEvents,
    preferences:{ featureStates:first.featureStates, combatSystem, chatSystem:{ messages },
      entitySystem:{ actors,tokens:first.tokens },
      worldV2:{ id:'w', schemaVersion:4, activeSceneId:'first', actors, scenes, journals:[], statusDefinitions:[],
        sceneRouting:{ homeSceneId:'first', groups } } } };
}
const view = { role:'player', userId:'second-owner', user:{ ownership:{ 'second-actor':'owner' } } };
const project = (state,extra) => projectStateForAudience(state,{ ...view,...extra });

test('a reused party ID grants no access to old private messages or the recipient list', () => {
  const state = fixture();
  const message = state.preferences.chatSystem.messages.find(m => m.id === 'second-private');
  message.partyRecipients = ['former-member'];
  const projectedMessage = () => project(state).preferences.chatSystem.messages.find(m => m.id === message.id);
  assert.equal(projectedMessage(), undefined);
  message.partyRecipients.push(view.userId);
  assert.equal(projectedMessage().groupId, 'second');
  assert.equal(projectedMessage().partyRecipients, undefined);
  assert.equal(message.partyRecipients.length, 2);
});

test('a returning scout resolves against the assigned scene even when the GM views a duplicate ID', () => {
  const state = fixture();
  const user = { ownership:{ 'second-actor':'owner' } };
  assert.equal(canUserControlToken(state,'shared-id',{ user, userId:'second-owner' }),true);
  assert.equal(canUserControlToken(state,'shared-id',{ user, userId:'first-owner' }),false);
  const projected = project(state,{ visionSourceTokenId:'shared-id',
    describeVision:() => ({ preciseRangeMeters:12, vagueRangeMeters:18 }) });
  assert.equal(projected.preferences.audienceVision.source.x,11);
});

test('the active map, legacy mirrors and encounter are local even with shared faction and token IDs', () => {
  const state = fixture(), original = structuredClone(state);
  for (const input of [state,stateForScene(state,'second')]) {
    const projected = project(input);
    const { worldV2:world, chatSystem, entitySystem, combatSystem, featureStates } = projected.preferences;
    assert.deepEqual(world.sceneRouting,{ groups:[{ id:'second', name:'second-group', sceneId:'second' }] });
    assert.equal(world.activeSceneId,'second');
    assert.deepEqual(world.scenes.map(s => s.id),['second']);
    assert.equal(projected.mapId,'second-map');
    assert.equal(combatSystem.combat.round,6);
    assert.equal(world.scenes[0].combatSystem,undefined);
    assert.equal(world.scenes[0].dynamicPortals[0].id,'back');
    assert.equal(featureStates['second-door'].open,true);
    assert.equal(projected.sceneEvents[0].id,'second-damage');
    assert.equal(projected.markers[0].id,'second-marker');
    assert.deepEqual(entitySystem.actors.map(a => a.id),['second-actor']);
    assert.deepEqual(entitySystem.tokens.map(t => t.actorId),['second-actor']);
    assert.deepEqual(chatSystem.messages.map(m => m.id),['second-private','second-nearby','posted']);
    assert.doesNotMatch(JSON.stringify(projected),/first|hidden|second-member|second-owner|targetX/);
  }
  assert.deepEqual(state,original);
  const gm = project(state,{ role:'gm' });
  assert.equal(gm.preferences.worldV2.scenes.length,2);
  assert.equal(gm.preferences.worldV2.scenes[1].combatSystem.combat.round,6);
  assert.equal(gm.preferences.chatSystem.messages.length,8);
});

test('unassigned and colocated players share a scene but not party-channel history', () => {
  const state = fixture();
  state.preferences.worldV2.sceneRouting.groups[1].sceneId = 'first';
  const teammate = project(state);
  assert.deepEqual(teammate.preferences.chatSystem.messages.map(m => m.id),[
    'first-nearby','second-private','posted',
  ]);
  const observer = project(state, { userId:'observer', user:{} });
  assert.deepEqual(observer.preferences.worldV2.sceneRouting,{ groups:[] });
  assert.deepEqual(observer.preferences.chatSystem.messages.map(m => m.id),['first-nearby','posted']);
  assert.doesNotMatch(JSON.stringify(observer),/second|private/);
});

test('changes elsewhere cannot reappear via an earlier movement projection, document delta or replay', () => {
  const state = fixture();
  const before = project(state);
  const mutated = structuredClone(state);
  const world = mutated.preferences.worldV2;
  world.scenes[0].tokens[0].x = 999;
  world.scenes[0].markers[0].name = 'private-marker';
  world.scenes[1].tokens[0].x = 16;
  mutated.preferences.chatSystem.messages.push({ id:'private-event', type:'chat', channel:'party', groupId:'first' });
  const after = project(mutated,{ movementCache:{ beforeState:state, previousProjection:before, tokenIds:new Set(['shared-id']) } });
  assert.deepEqual(after,project(mutated));
  const changes = createDocumentChanges(before,after);
  assert.doesNotMatch(JSON.stringify(changes),/first|999|private-marker|private-event/);
  const applied = applyDocumentChanges(before,changes);
  assert.equal(applied.preferences.entitySystem.tokens[0].x,16);
  assert.deepEqual(applied.preferences.worldV2.scenes,after.preferences.worldV2.scenes);
});
