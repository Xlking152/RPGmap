import test from 'node:test';
import assert from 'node:assert/strict';
import {cardCharacters,withCardWorlds} from './helpers/card-worlds.js';

test('A01 private free actions bind player, scene and request through restart',async()=>{
  await withCardWorlds(async({a,activate})=>{
    const {gm}=await activate(a);
    const sceneId=(await gm.world()).activeSceneId;
    await gm.apply(...cardCharacters(sceneId));
    const player=await gm.invite('hero'),other=await gm.invite('dummy');
    const action=(action,tokenId='tok-hero')=>({type:'scene.freeAction',payload:{worldId:a,sceneId,
      requestId:'stairs',tokenId,action,text:'搬门堵楼梯',target:{x:3,y:3}}});
    const read=async client=>(await client.snapshot()).state.preferences.chatSystem?.messages.filter(m=>m.data?.kind==='free-action')||[];
    const denied=async op=>assert.equal((await player.submit('world.operation',{
      baseRevision:(await player.snapshot()).revision,operations:[op]})).type,'world.operation.denied');
    await denied(action('request','tok-dummy'));
    await player.apply(action('request'));
    await player.apply(action('request'));
    assert.equal((await read(gm)).length,1);
    assert.equal((await read(player)).length,1);
    assert.equal((await read(other)).length,0);
    await denied(action('approve'));
    await gm.apply(action('partial'));
    assert.equal((await read(player))[0].data.status,'partial');
    assert.equal((await read(other)).length,0);
    const restarted=(await activate()).gm;
    assert.equal((await read(restarted))[0].data.status,'partial');
    await restarted.apply({type:'chat.clear',payload:{}});
    const replay=await restarted.submit('world.operation',{baseRevision:(await restarted.snapshot()).revision,
      operations:[action('request')]});
    assert.equal(replay.type,'world.operation.denied');
  });
});

test('requester can withdraw after a private question, peers cannot, independent GM edit survives',async()=>{
  await withCardWorlds(async({a,activate})=>{
    const {gm}=await activate(a);
    const sceneId=(await gm.world()).activeSceneId;
    await gm.apply(...cardCharacters(sceneId));
    const player=await gm.invite('hero'),other=await gm.invite('dummy');
    const action=action=>({type:'scene.freeAction',payload:{worldId:a,sceneId,
      requestId:'oil',tokenId:'tok-hero',action,text:action==='question'?'用哪瓶？':'洒油',target:{x:3,y:3}}});
    await player.apply(action('request'));
    await gm.apply(action('question'));
    const read=async client=>(await client.snapshot()).state.preferences.chatSystem.messages.filter(m=>m.data?.kind==='free-action');
    assert.match((await read(player))[0].text,/用哪瓶/);
    assert.deepEqual(await read(other),[]);
    const denied=await other.submit('world.operation',{baseRevision:(await other.snapshot()).revision,operations:[action('withdraw')]});
    assert.equal(denied.type,'world.operation.denied');
    await gm.apply({type:'scene.featureState.patch',payload:{sceneId,featureId:'door',patch:{open:true}}});
    await gm.revoke((await read(gm))[0].data.userId);
    const approval=await gm.submit('world.operation',{baseRevision:(await gm.snapshot()).revision,operations:[action('approve')]});
    assert.equal(approval.type,'world.operation.denied');
    await player.apply(action('withdraw'));await player.apply(action('withdraw'));
    assert.equal((await read(gm))[0].data.status,'withdraw');
    assert.equal((await gm.world()).scenes.find(s=>s.id===sceneId).featureStates.door.open,true);
  });
});
