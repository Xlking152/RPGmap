import assert from 'node:assert/strict';
import {withLocalGM,waitFor} from './p8-chrome.mjs';
import {placeActors,editScene} from './p8-cases.mjs';

const [resources,mapFile]=process.argv.slice(2);
assert.ok(resources&&mapFile,'Supply staged resources and a disposable east courtyard archive.');
await withLocalGM({resources,mapFile,headless:true},async b=>{
  await placeActors(b,[[27,16.3],[9,16.3]]);
  const key=await b.invoke(a=>({sceneId:a.world.getActiveScene().id,worldId:a.world.get().id}));
  const run=(type,payload)=>b.invoke(async(a,type,payload)=>{
    try{
      await a.world.performOperations([{type,payload}]);
      return 'ok';
    }catch(e){return e.code||e.message;}
  },type,{...key,...payload});
  const state=()=>b.invoke(a=>{
    const s=a.world.getActiveScene(),p=a.getState().preferences;
    return {open:s.featureStates.gate?.open,events:s.sceneEvents.map(e=>e.operationId),
      requests:p.chatSystem?.messages.filter(m=>m.data?.kind==='free-action').map(m=>m.data.status),
      actors:p.worldV2.actors,tokens:s.tokens};
  });
  await b.view([26,14],5);
  await b.invoke(a=>a.floors.setRoofMode('reveal-interior'));
  const inspectWindow=()=>b.invoke(()=>{
    const node=document.getElementById('feature-shutter')||document.querySelector('[data-feature-id="shutter"]');
    return [!!node,node?.classList.contains('scene-destroyed'),!!document.querySelector('[data-window-id="shutter"]')];
  });
  await waitFor(async()=> (await inspectWindow())[2],'original shutter button',4000);
  assert.deepEqual(await inspectWindow(),[true,false,true]);
  await b.invoke(a=>a.setTool('aoe'));
  assert.equal((await inspectWindow())[2],false);
  await b.invoke(a=>a.setTool('pan'));
  const door={tokenId:'p8-0',featureId:'gate'};
  assert.equal(await run('scene.door.use',{...door,action:'open'}),'ok');
  assert.equal((await state()).open,true);
  console.log('door opened');
  const ask=action=>run('scene.freeAction',{tokenId:door.tokenId,requestId:'east',target:{featureId:'gate'},text:'把门板拆下来堵楼梯',action});
  const before=await state();
  for(const a of ['request','request','check'])assert.equal(await ask(a),'ok');
  assert.deepEqual((await state()).requests,['check']);
  assert.deepEqual((await state()).actors,before.actors);
  const denied=await run('scene.weapon',{action:'resolve',actionId:'goblin-shortsword',casterTokenId:'p8-0',
    targetTokenId:'p8-1',resolutionId:'far-attack'});
  assert.match(denied,/invalid_weapon_target|target_out_of_range|超出动作范围|超出触及/);
  assert.deepEqual((await state()).actors,before.actors);
  assert.deepEqual((await state()).tokens,before.tokens);
  console.log('free request and retry, distant weapon denied without spending',denied);
  for(const a of ['remove','remove'])assert.equal(await ask(a),'ok');
  assert.deepEqual((await state()).events,['env-free-east']);
  assert.equal(await ask('undo'),'ok');
  console.log('removed once and reverted');
  await editScene(b,{version:4,mode:'breach',scope:'one',featureId:'south',floorId:'L4-1',
    origin:{x:24,y:14.55},shape:'polygon',points:[[22.5,14],[25.5,14],[25.5,15.1],[22.5,15.1]]},'wall');
  assert.deepEqual(await inspectWindow(),[true,true,false]);
  console.log('shutter art hidden and control removed, AoE suppresses controls');
  const broken=await state();
  assert.ok(broken.events.includes('env-p8-wall'));
  await b.restartHost();
  const restored=await state();
  assert.deepEqual(restored.events,broken.events);
  assert.deepEqual(restored.requests,['undo']);
  const shutter=()=>run('scene.window.shutter',{featureId:'shutter',shuttered:true});
  assert.match(await shutter(),/invalid_window|Invalid window/);
  assert.equal(await run('scene.area.undo',{resolutionId:'env-p8-wall'}),'ok');
  assert.equal(await shutter(),'ok');
  await b.view([26,14],5);
  await b.invoke(a=>a.floors.setRoofMode('reveal-interior'));
  await waitFor(async()=> (await inspectWindow())[2],'restored shutter button',4000);
  assert.deepEqual(await inspectWindow(),[true,false,true]);
  console.log('host restart, unsupported window rejected, undo and shutter restored');
  await b.invoke(a=>{
    a.selection.replace(['p8-0'],'p8-0');
    a.selectFeature('gate',{switchTab:true});
    const form=document.querySelector('.feature-request');
    if(!form)throw Error('No request form');
    form.open=true;
    form.querySelector('input:not([type=number])').value='拆门板堵楼梯';
    form.querySelector('button').click();
  });
  await waitFor(()=>b.invoke(a=>a.getState().preferences.chatSystem.messages.some(m=>m.data?.kind==='free-action'&&m.data.status==='pending')),'request from card',5000);
  await b.invoke(()=>document.querySelector('[data-ui-sidebar="chat"]').click());
  await waitFor(()=>b.evaluate('!!document.querySelector("[data-free-verdict=partial]")'),'approval card',5000);
  await b.invoke(()=>document.querySelector('[data-free-verdict=partial]').click());
  await waitFor(()=>b.invoke(a=>a.getState().preferences.chatSystem.messages.some(m=>m.data?.kind==='free-action'&&m.data.status==='partial')),'decision from chat',5000);
  console.log('GM Chrome DOM request and partial approval passed');
});
