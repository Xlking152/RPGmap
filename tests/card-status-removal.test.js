import assert from 'node:assert/strict';
import test from 'node:test';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { protectedStatus } from '../src/status/targets.js';
import { planStatusRemoval } from '../deployment/local-server/status-removal.mjs';
import { withCardWorlds, cardCharacters } from './helpers/card-worlds.js';

const effect = 'pf1e-shaken';
const actor = (world,id='hero') => world.actors.find(a=>a.id===id);
const token = (world,id) => world.scenes.find(s=>s.id===world.activeSceneId).tokens.find(t=>t.id===id);
const action = (type,scope,targetId,definitionId=effect,opts={}) => ({
  type:'status.'+type,payload:{scope,targetId,definitionId,...opts},
});
const proposal = (row,scope='actor',tokenId) => ({
  actorId:'hero',tokenId,patch:{statusRemoval:{scope,definitionId:row.definitionId,effectId:row.id}},
  summaryLines:['不可信的客户端摘要'],
});
const send = async (user,...operations)=>user.submit('world.operation',{baseRevision:(await user.snapshot()).revision,operations});
const request = (user,body)=>user.submit('actor.edit.request',body);

test('GM clears only the selected enemy. Manual player debuff removal needs a current, independent GM approval',async()=>{
  await withCardWorlds(async ({a,activate})=>{
    const {gm} = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    const people = cardCharacters(sceneId);
    const other = structuredClone(people.find(op=>op.payload.token?.id==='tok-dummy'));
    Object.assign(other.payload.token,{id:'sibling',x:6});
    await gm.apply(...people,other);
    const player = await gm.invite('hero');
    const enemy = 'tok-dummy';
    await gm.apply(action('apply','syntheticActor',enemy),action('apply','syntheticActor','sibling'));
    const twin = token(await gm.world(),'sibling').actorDelta.effects;
    assert.equal(twin.length,1);
    assert.equal((await send(player,action('remove','syntheticActor',enemy))).code,'status_target_not_controlled');
    await gm.apply(action('remove','syntheticActor',enemy));
    const after = await gm.world();
    assert.deepEqual(token(after,enemy).actorDelta?.effects || [],[]);
    assert.deepEqual(token(after,'sibling').actorDelta.effects,twin);
    assert.deepEqual(actor(after,'dummy').effects || [],[]);
    const buff = 'pf1e-bless';
    await gm.apply(action('apply','actor','hero'),action('apply','actor','hero',buff));
    const removal = action('remove','actor','hero');
    const existing = actor(await gm.world()).effects.find(e=>e.definitionId===effect);
    assert.ok(!existing.duration);
    const body = proposal(existing);
    for (const op of [
      removal,
      action('remove','actor','hero',buff,{statusId:effect}),
      action('apply','actor','hero',effect,{duration:{unit:'rounds',initial:1,remaining:1}}),
      action('setStacks','actor','hero',effect,{enabled:false,stacks:1}),
      action('setStacks','actor','hero',effect,{duration:{unit:'rounds',initial:1,remaining:1}}),
      {type:'status.batch',payload:{operations:[{type:removal.type,...removal.payload}]}},
    ]) assert.equal((await send(player,op)).code,'status_removal_requires_gm');
    assert.equal((await request(player,{...body,patch:{...body.patch,name:'附带修改'}})).type,'actor.edit.request.denied');
    assert.equal((await request(player,{...body,actorId:'dummy'})).code,'actor_edit_forbidden');
    const first = await request(player,body);
    assert.equal(first.status,'pending',JSON.stringify(first));
    const message = (await gm.snapshot()).state.preferences.chatSystem.messages.find(m=>m.data?.requestId===first.requestId);
    assert.ok(message.data.diffLines.join(' ').includes('解除'));
    assert.ok(!message.data.diffLines.join(' ').includes('不可信'));
    assert.equal((await request(player,body)).code,'status_removal_pending');
    assert.equal((await player.decide(first.requestId)).type,'actor.edit.review.denied');
    assert.equal((await gm.decide(first.requestId,'reject')).status,'rejected');
    assert.deepEqual(actor(await gm.world()).effects.find(e=>e.definitionId===effect),existing);
    await gm.apply({type:'world.settings.patch',payload:{patch:{playerSheetEditMode:'direct'}}});
    await player.apply(action('remove','actor','hero',buff));
    await player.apply(action('apply','actor','hero',buff,{source:{role:'gm',userId:'false-source'}}));
    const attributed = actor(await gm.world()).effects.find(e=>e.definitionId===buff);
    assert.equal(attributed.source.role,'player');
    assert.notEqual(attributed.source.userId,'false-source');
    await player.apply(action('remove','actor','hero',buff));
    await player.apply({type:'status.batch',payload:{source:{actionId:'not-a-cast'},operations:[
      {type:'status.apply',target:{scope:'actor',id:'hero'},definitionId:buff,source:{actionId:'not-a-skill'}},
    ]}});
    const stacked = actor(await gm.world()).effects.find(e=>e.definitionId===buff);
    assert.equal(stacked.source.role,'player');
    assert.equal(stacked.source.actionId,undefined);
    await player.apply(action('remove','actor','hero',buff));
    const obsolete = await request(player,body);
    assert.equal(obsolete.status,'pending');
    assert.equal(actor(await gm.world()).effects.length,1);
    await gm.apply(removal,action('apply','actor','hero'));
    const current = actor(await gm.world()).effects[0];
    assert.notEqual(existing.id,current.id);
    assert.equal((await gm.decide(obsolete.requestId)).code,'status_removal_stale');
    assert.deepEqual(actor(await gm.world()).effects[0],current);
    assert.equal((await gm.decide(obsolete.requestId,'reject')).status,'rejected');
    const timed = remaining => action('setStacks','actor','hero',effect,{stacks:1,duration:{unit:'rounds',initial:3,remaining}});
    await gm.apply(timed(3));
    // Changing rounds into the same count of turns can expire the effect earlier.
    const turns = action('apply','actor','hero',effect,{duration:{unit:'turns',initial:3,remaining:3}});
    assert.equal((await send(player,turns)).code,'status_removal_requires_gm');
    assert.deepEqual(actor(await gm.world()).effects[0].duration,{unit:'rounds',initial:3,remaining:3});
    const beforeChange = await request(player,proposal(current));
    await gm.apply(timed(2));
    assert.equal((await gm.decide(beforeChange.requestId)).code,'status_removal_stale');
    assert.equal(actor(await gm.world()).effects[0].duration.remaining,2);
    assert.equal((await gm.decide(beforeChange.requestId,'reject')).status,'rejected');
    const pending = await request(player,proposal(current));
    assert.equal(pending.status,'pending');
    assert.equal((await gm.decide(pending.requestId)).status,'approved');
    assert.equal((await gm.decide(pending.requestId)).code,'edit_request_already_finalized');
    assert.deepEqual(actor(await player.world()).effects,[]);
    const copy = structuredClone(people.find(op=>op.payload.token?.id==='tok-hero'));
    Object.assign(copy.payload.token,{id:'independent',x:8,actorLink:false});
    await gm.apply(copy);
    await gm.apply(action('apply','token','tok-hero','pf1e-burning'),action('apply','syntheticActor','independent'));
    const currentWorld = await gm.world();
    const burning = token(currentWorld,'tok-hero').effects[0];
    const local = token(currentWorld,'independent').actorDelta.effects[0];
    assert.equal((await request(player,proposal(local,'syntheticActor','tok-hero'))).type,'actor.edit.request.denied');
    const clear = await request(player,proposal(burning,'token','tok-hero'));
    assert.equal(clear.status,'pending',JSON.stringify(clear));
    const privateView = (await player.snapshot()).state.preferences.chatSystem.messages.find(m=>m.data?.requestId===clear.requestId).data;
    assert.ok(!privateView.patch && !privateView.statusGuard && privateView.statusRemoval);
    assert.equal((await gm.decide(clear.requestId)).status,'approved');
    assert.deepEqual(token(await gm.world(),'tok-hero').effects,[]);
    assert.deepEqual(token(await gm.world(),'independent').actorDelta.effects,[local]);
    const pendingCopy = await request(player,proposal(local,'syntheticActor','independent'));
    assert.equal(pendingCopy.status,'pending',JSON.stringify(pendingCopy));
    assert.equal((await gm.decide(pendingCopy.requestId)).status,'approved');
    assert.deepEqual(token(await gm.world(),'independent').actorDelta?.effects || [],[]);
    await gm.apply(action('apply','syntheticActor','independent'));
    const regained = token(await gm.world(),'independent').actorDelta.effects[0];
    const revoked = await request(player,proposal(regained,'syntheticActor','independent'));
    assert.equal(revoked.status,'pending');
    await gm.revoke(message.data.requester.id);
    assert.equal((await gm.decide(revoked.requestId)).code,'actor_edit_forbidden');
    assert.equal((await gm.decide(revoked.requestId,'reject')).status,'rejected');
    const reopened = await (await activate(a)).gm.world();
    assert.deepEqual(token(reopened,'independent').actorDelta.effects,[regained]);
    assert.deepEqual(actor(reopened).effects,[]);
    assert.deepEqual(token(reopened,'sibling').actorDelta.effects,twin);
  },{resources:process.env.RPGMAP_CARD_RESOURCES});
});

test('status approval uses rule definitions and the original scene, including reused token ids',()=>{
  for (const def of pf1eRuleset.statuses.definitions) {
    assert.equal(protectedStatus(def),def.category==='debuff',def.id);
  }
  assert.ok(protectedStatus({category:'neutral',capabilities:{canMove:false}}));
  const row = {id:'same',definitionId:effect,stacks:1,enabled:true};
  const scene = id=>({id,tokens:[{id:'one',actorId:'hero',actorLink:false,actorDelta:{effects:[{...row}]}}]});
  const worldV2 = {statusDefinitions:pf1eRuleset.statuses.definitions,actors:[{id:'hero',type:'pc'}],
    activeSceneId:'a',scenes:[scene('a'),scene('b')]};
  const base = {preferences:{worldV2,entitySystem:{tokens:scene('a').tokens}}};
  const edit = {sceneId:'b',...proposal(row,'syntheticActor','one')};
  const {guard} = planStatusRemoval(base,edit);
  const options = {review:true,expected:guard,apply:true};
  assert.throws(()=>planStatusRemoval(base,{...edit,sceneId:'a'},options),{code:'status_removal_stale'});
  const {state} = planStatusRemoval(base,edit,options);
  assert.deepEqual(state.preferences.worldV2.scenes[0],scene('a'));
  assert.deepEqual(state.preferences.entitySystem.tokens,scene('a').tokens);
  assert.deepEqual(state.preferences.worldV2.scenes[1].tokens[0].actorDelta.effects,[]);
  assert.deepEqual(worldV2.scenes[1],scene('b'));
});
