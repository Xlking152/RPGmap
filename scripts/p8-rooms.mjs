import assert from 'node:assert/strict';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { withLocalGM,openChrome,waitFor } from './p8-chrome.mjs';
import { editScene,breach } from './p8-cases.mjs';
import { createDefaultActor } from '../src/actor/model.js';
import { createCombat,startCombat } from '../src/combat/model.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { deriveSceneState } from '../src/engine/state.js';
import { calibratedGrid,gridCenter } from '../src/engine/tactical-grid.js';
import { areaBarriers } from '../src/scene/area-barriers.js';
import { deriveSceneLightSources,deriveVisionOccluders,inspectLineOfSight,lightContributionAtPoint } from '../src/spatial/kernel.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';

// A functional permission and late-image check. Only the temporary GM and
// two fresh local player profiles are used. No multiplayer timing claims.
const {values:{resources,fixtures,output,assets}}=parseArgs({options:{
  resources:{type:'string'},fixtures:{type:'string'},output:{type:'string'},headless:{type:'boolean'},
  assets:{type:'boolean',default:false}}});
assert.ok(resources&&fixtures&&output,'--resources DIR --fixtures DIR --output DIR');
const dir=join(fixtures,'mixed'),mapFile=join(dir,'map.rpgmap');
const meta=JSON.parse(await readFile(join(dir,'meta.json')));
const {rare,floorId}=meta;
const {data:mapPackage,fingerprint}=inspectMapArchive(await readFile(mapFile));
assert.equal(fingerprint,meta.fingerprint);
const h=meta.houses.at(-1),neighbour=meta.houses.at(-2);
const street='p8-street',room='p8-room',guest='p8-next';
const profiles={headless:true,width:1366,height:768};
const report={fingerprint:meta.fingerprint,steps:[],handoffs:[],errors:[]};
const log=(label,details)=>{report.steps.push({label,...details});console.log(label);};
await mkdir(output,{recursive:true});

async function operation(b,type,payload) {
  return b.invoke(async(a,type,payload)=>{
    const sceneId=a.world.getActiveScene().id;
    await a.world.performOperations([{type,payload:{sceneId,...payload}}],{source:'p8:rooms'});
    return true;
  },type,payload);
}
const shutter=(b,shuttered)=>operation(b,'scene.window.shutter',{featureId:h.windowId,shuttered});
const door=(b,open)=>operation(b,'scene.door.use',{featureId:h.doorId,action:open?'open':'close'});
const tokenState=(b,id)=>b.invoke((a,id)=>{
  const t=a.tokens.get(id);
  return t && [t.floorId,t.x,t.y,t.elevationMeters];
},id);
async function relocate(gm,id,point,b){
  await gm.invoke(async(a,id,[x,y],floorId)=>{
    await a.tokens.reposition(id,{x,y,floorId,elevationMeters:0});
  },id,point,floorId);
  await waitFor(async()=>{
    const p=await tokenState(b,id);
    return p?.[0]===floorId && p[1]===point[0]&&p[2]===point[1];
  },'token reposition',5000);
  await b.view(point,5);
}
async function seed(gm) {
  const roster=[[street,'街口甲',h.outside],[room,'室内乙',[h.inside[0]+2,h.inside[1]-1]],
    [guest,'邻楼丙',neighbour.inside]];
  const commands=[];
  for(const [id,name,[x,y]] of roster){
    const actor=createDefaultActor({id,name,type:id===guest?'npc':'pc',ruleset});
    const token={id,actorId:id,actorLink:id!==guest,placement:'map',floorId,x,y,elevationMeters:0,
      vision:{enabled:true},diameterMeters:1,effects:[],visibility:{mode:id===guest?'gm':'public',userIds:[]}};
    commands.push({type:'actor.upsert',payload:{actor}},{type:'token.create',payload:{token}});
  }
  commands.push({type:'scene.settings.patch',payload:{patch:{
    ambientMode:'dark',lineOfSightEnabled:true,movementBudgetMetersPerTurn:null}}});
  await gm.invoke(async(a,list)=>{
    const sceneId=a.world.getActiveScene().id;
    for(const c of list)if(c.type!=='actor.upsert')c.payload.sceneId=sceneId;
    await a.world.performOperations(list,{source:'p8:setup'});
  },commands);
  await shutter(gm,true);
  await gm.view(h.outside,5);
}
async function encounter(gm) {
  const combat=createCombat([street,room,guest].map(id=>({actorId:id,tokenId:id})));
  startCombat(combat);
  await gm.invoke(async(a,combat)=>{
    await a.world.performOperations([{type:'combat.replace',payload:{combatSystem:{schemaVersion:2,combat}}}]);
  },combat);
}

async function grant(gm,userId,actorId,level){
  await gm.invoke(async(a,actorId,userId,level)=>{
    await a.multiplayer.updateActorOwnership({actorId,changes:[{actorId,userId,level}]});
  },actorId,userId,level);
}
async function login(b,id,name,key='') {
  const connected=()=>b.invoke((a,id)=>a.multiplayer.getStatus().session?.role==='player'&&
    a.multiplayer.getStatus().connected&&a.multiplayer.canControlToken(id),id);
  await waitFor(()=>b.invoke(a=>!!a?.multiplayer),'new player runtime',10000);
  if(!await connected())await b.invoke((a,name,playerKey)=>a.multiplayer.connect({requestedRole:'player',name,playerKey}),name,key);
  try {await waitFor(connected,'granted player '+id,7000);}
  catch(error){
    const status=await b.invoke((a,id)=>({role:a.multiplayer.getStatus().session?.role,
      online:a.multiplayer.getStatus().connected,actor:a.multiplayer.canControlActor(id),token:!!a.tokens.get(id),identity:a.multiplayer.getStatus().session?.name}),id);
    throw Error(error.message+' '+JSON.stringify(status));
  }
  await b.invoke(async(a,id)=>{await a.vision.setSource(id);},id);
  await waitFor(()=>b.invoke((a,id)=>a.vision.getSource()===id,id),'vision begins '+id,6000);
  await b.view(h.inside,5);
}
async function addPlayer(gm,id,name,opened){
  await gm.hit('button[aria-label^="联机房间与玩家权限"]');
  await waitFor(()=>gm.evaluate('!!document.querySelector("[data-mp-create-user]")'),'GM user form');
  const prior=await gm.evaluate("document.querySelector('.multiplayer-key-value')?.textContent");
  await gm.invoke((_,name)=>{
    const form=document.querySelector('[data-mp-create-user]');
    form.querySelector('[name=userName]').value=name;
    form.querySelector('[name=defaultActorId]').value='';
    form.requestSubmit();
  },name);
  const key=await waitFor(async()=>{
    const value=await gm.evaluate("document.querySelector('.multiplayer-key-value')?.textContent");
    return value!==prior && value;
  },'temporary player',7000);
  const userId=await waitFor(()=>gm.invoke((a,name)=>a.multiplayer.getStatus().access.users.find(u=>u.name===name)?.id,name),'player identity');
  await gm.hit('[data-mp-dismiss-key]');
  await gm.hit('[data-mp-close]');
  await grant(gm,userId,id,'owner');
  await waitFor(()=>gm.invoke((a,id,userId)=>a.multiplayer.getStatus().access.users.find(u=>u.id===userId)?.ownership?.[id]==='owner',
    id,userId),'confirm player grant',5000);
  const b=await openChrome(join(gm.root,id),profiles);
  opened.push(b);
  // A player setting the diagnostic flag must not gain warm URLs.
  await b.send('Page.addScriptToEvaluateOnNewDocument',{source:
    'localStorage.setItem("rpgmap.diagnostics.enabled","true");localStorage.setItem("rpgmap.diagnostics.rooms","full")'});
  await b.send('Page.navigate',{url:await gm.evaluate('location.origin')+'/'});
  await login(b,id,name,key);
  return {b,userId};
}

async function inspect(b) {
  return b.invoke((a,{rare,h,street,guest})=>{
    const host=a.map.getContainer(),node=host.querySelector('[data-feature-id="'+rare.featureId+'"]');
    const {rooms:d,fields}=a.getSceneRenderDiagnostics();
    const state=a.floors.getState();
    const link=host.querySelector('image[href$="'+rare.path+'"]');
    const overlay=host.querySelector('[data-door-id="'+h.doorId+'"]');
    return {id:a.world.getActiveScene().id,source:a.vision.getSource()||null,role:a.multiplayer.getStatus().session?.role,
      controlled:a.multiplayer.canControlToken(street),floor:state.activeFloorId,
      peek:state.peekPolygons.filter(p=>p.zoneId===h.roofId).length,inside:state.hiddenZoneIds.has(h.roofId),
      detail:node?.dataset.detail,childCount:node?.childElementCount,href:!!link,
      door:!!overlay?.getClientRects().length,focused:!!document.activeElement?.closest?.('[data-door-id]'),
      warmed:d.warmed,mode:d.mode,debugUrls:!!(d.activeUrls||d.warmUrls),
      privateToken:!!a.tokens.get(guest),privateEntry:!!host.querySelector('[data-token-id="'+guest+'"]'),
      privateLog:JSON.stringify(a.getState().preferences.chatSystem?.messages||[]).includes(guest),
      markers:[...host.querySelectorAll('.rpg-token-v2-core[data-token-id]')].filter(n=>n.getClientRects().length)
        .map(n=>n.dataset.tokenId),fields};
  },{rare,h,street,guest});
}
async function expectDetail(b,open,label){
  let current;
  try{
    await waitFor(async()=>{
      current=await inspect(b);
      return current.detail===(open?'mounted':'deferred') && current.href===open;
    },label,4500);
  }catch(error){throw Error(label+' '+JSON.stringify(current),{cause:error});}
  if(!open)assert.equal(current.childCount,0);
  if(current.role==='player'){
    assert.equal(current.mode,'visible');assert.equal(current.warmed,0);assert.equal(current.debugUrls,false);
    assert.ok(!current.privateToken&&!current.privateEntry&&!current.privateLog,'private guest visible at '+label);
  }
  log(label,current);
  return current;
}

async function intercept(b){
  const pending=new Set(),paused=[];
  const stop=b.on((method,p)=>{
    if(method==='Fetch.requestPaused' && p.request.url.endsWith(rare.path)){
      pending.add(p.requestId);paused.push(p.requestId);
    }
  });
  await b.send('Network.setCacheDisabled',{cacheDisabled:true});
  await b.send('Fetch.enable',{patterns:[{urlPattern:'*'+rare.path,resourceType:'Image',requestStage:'Response'}]});
  async function finish(abort=false){
    const results=[];
    for(const requestId of pending){
      pending.delete(requestId);
      try{
        await b.send(abort?'Fetch.failRequest':'Fetch.continueResponse',abort?{requestId,errorReason:'Failed'}:{requestId});
        results.push(abort?'failed':'released');
      }catch(error){
        if(!/Invalid InterceptionId|Invalid requestId|Invalid interception id|not found/i.test(error.message))throw error;
        results.push('cancelled');
      }
    }
    return results;
  }
  return {
    wait:()=>waitFor(()=>pending.size>0,'held unique indoor image',5200),
    async close(abort){
      try{return {count:paused.length,release:await finish(abort)};}
      finally{stop();await b.send('Fetch.disable');await b.send('Network.setCacheDisabled',{cacheDisabled:false});}
    },
  };
}
async function optics(gm,kind,clear,lit,label) {
  const scene=await gm.invoke(a=>a.world.getActiveScene());
  const options={floorId},occluders=deriveVisionOccluders(mapPackage,scene,deriveSceneState(scene.sceneEvents),options);
  const lights=deriveSceneLightSources(mapPackage,scene,options).filter(l=>h.lightIds.includes(l.sceneLightId));
  const adjacent=deriveSceneLightSources(mapPackage,scene,{floorId:'level-02'}).filter(l=>h.lightIds.includes(l.sceneLightId));
  const [from,to,probe]=kind==='door' ? [h.outside,h.inside,[h.door[0]-.5,h.door[1]+1.15]]
    : kind==='shutter' ? [...h.windowPath,h.windowPath[0]]
    : [h.breachPath[1],h.breachPath[0],[h.breach[0]+1.05,h.breach[1]-.8]];
  const point=([x,y])=>({x,y,elevationMeters:1.35,floorId});
  const path={occluders,metersPerUnit:mapPackage.metersPerUnit};
  const sight=inspectLineOfSight({...path,from:point(from),to:point(to)}).clear;
  const level=lightContributionAtPoint(point(probe),lights,path);
  const blastClear=!areaBarriers(scene,mapPackage,floorId,null,[from,to])?.(point(from),point(to));
  log(label,{kind,sight,blastClear,probe,level,lamps:lights.length,adjacent:adjacent.length});
  assert.equal(new Set(lights.map(l=>l.sceneLightId)).size,lights.length,'duplicate fixture');
  assert.equal(adjacent.length,0,'adjacent floor inherited the wrong light');
  assert.equal(sight,clear,'sight at '+label);
  assert.equal(blastClear,clear,'physical ray at '+label);
  assert.equal(level>0,lit,'light at '+label);
}

async function delayed(gm,b,open,close,label) {
  const queue=await intercept(b);
  let result;
  try{
    await open();
    await queue.wait();
    await expectDetail(b,true,label+'-requested');
    if(label==='revoked'){
      const focused=await b.invoke((a,id)=>{
        const element=a.map.getContainer().querySelector('[data-door-id="'+id+'"]');
        element?.focus({preventScroll:true});
        return document.activeElement===element;
      },h.doorId);
      assert.ok(focused,'expected live door focus before revocation');
    }
    if(label==='door'||label==='shutter')await optics(gm,label,true,true,label+'-light-open');
    await close();
    await expectDetail(b,false,label+'-closed');
    await b.invoke((a,rare)=>{
      const target=a.map.getContainer().querySelector('[data-feature-id="'+rare.featureId+'"]');
      const watch=window.__p8late={added:0};
      watch.observer=new MutationObserver(rows=>{
        for(const r of rows)if(r.addedNodes.length||r.attributeName==='data-detail'&&r.oldValue==='deferred')watch.added++;
      });
      watch.observer.observe(target,{childList:true,attributeFilter:['data-detail'],attributeOldValue:true});
    },rare);
  }finally{result=await queue.close(false);}
  await delay(320);
  const added=await b.evaluate('window.__p8late.observer.disconnect();window.__p8late.added');
  assert.equal(added,0);
  await expectDetail(b,false,label+'-late');
  if(label==='door'||label==='shutter')await optics(gm,label,false,false,label+'-light-closed');
  log(label+'-response',{...result,added});
}

async function delayedFloor(gm) {
  const roofs=mode=>gm.invoke((a,mode)=>a.floors.setRoofMode(mode),mode);
  const next=id=>gm.invoke((a,id)=>a.floors.setActiveFloor(id,true),id);
  try{
    await roofs('show-roof');
    await expectDetail(gm,false,'force-roof');
    await delayed(gm,gm,()=>roofs('reveal-interior'),()=>next('level-02'),'late-floor');
    await gm.invoke((a,id)=>a.selection.replace([id],id),street);
    assert.equal(await next('level-10'),'level-10');
    assert.equal(await next(meta.basement.floorId),meta.basement.floorId);
    assert.equal(await gm.invoke(a=>a.floors.returnToActor()),meta.basement.targetFloorId);
    log('follow-back',{via:['level-10',meta.basement.floorId],to:meta.basement.targetFloorId});
    await roofs('show-roof');
    await next(floorId);
    const queue=await intercept(gm);
    let result;
    try{
      await roofs('reveal-interior');await queue.wait();
    }finally{result=await queue.close(true);}
    assert.ok(result.release.includes('failed'));
    const decode=()=>gm.invoke(async(a,path)=>{
      const image=a.map.getContainer().querySelector('image[href$="'+path+'"]');
      if(!image)return null;
      try{await image.decode();return 'ready';}
      catch(error){return error.name;}
    },rare.path);
    assert.equal(await decode(),'EncodingError');
    const valid=await gm.invoke((a,[x,y])=>a.inspectTokenPlacement(null,{x,y},{diameterMeters:1,elevationMeters:0}).valid,h.inside);
    assert.equal(valid,true);
    await roofs('show-roof');await delay(180);await roofs('reveal-interior');
    await waitFor(async()=>await decode()==='ready','image retry',5000);
    log('missing-and-recovered',{valid,result});
  }finally{await next(floorId);await roofs('auto');}
}

async function roomChecks(gm,A,B){
  const a=A.b,b=B.b;
  await expectDetail(a,false,'street-closed');
  await expectDetail(b,true,'room-inside');
  const allowed=await a.invoke((api,id)=>api.floors.setActiveFloor(id,true),meta.floors.find(id=>id==='level-02'));
  assert.equal(allowed,floorId);
  await delayed(gm,a,()=>door(gm,true),()=>door(gm,false),'door');
  await relocate(gm,street,h.windowPath[0],a);
  await delayed(gm,a,()=>shutter(gm,false),()=>shutter(gm,true),'shutter');
  await crossWindow(gm,a);
  await relocate(gm,street,h.outside,a);
  await delayed(gm,a,()=>door(gm,true),()=>grant(gm,A.userId,street,'none'),'revoked');
  const revoked=await inspect(a);
  assert.ok(!revoked.controlled&&!revoked.door&&!revoked.focused);
  await expectDetail(b,true,'other-player-stays');
  await grant(gm,A.userId,street,'owner');
  await a.send('Page.reload');
  await login(a,street,'街口甲');
  await expectDetail(a,true,'reconnected');
  await door(gm,false);
  await expectDetail(a,false,'reconnected-closed');
}
// Awaiting the mover's ACK does not await another socket's document patch.
// Before switching authors, require the same committed revision and actual
// mover position on the next writer. No command is retried or bypassed.
async function handoff(gm,a,label,explore=false){
  if(gm===a)return;
  const read=b=>b.invoke((api,id)=>{
    const {revision,connected,resuming,applyingRemote,pendingOperationCount}=api.multiplayer.getConnectionState();
    const t=api.tokens.get(id);
    return {revision,ready:connected&&!resuming&&!applyingRemote&&!pendingOperationCount,
      position:t&&[t.floorId,t.x,t.y,t.elevationMeters]};
  },street);
  const trace={label};
  if(explore){
    const step=report.route.findLast(f=>f.peer==='A'&&f.type==='document.batch.ack');
    assert.ok(Number.isSafeInteger(step?.revision),'expected an acknowledged stair move');
    trace.movement=step.revision;
  }
  report.handoffs.push(trace);
  await waitFor(async()=>{
    const [host,mover]=await Promise.all([read(gm),read(a)]);
    trace.first??={host,mover};
    trace.last={host,mover};
    if(explore){
      // This fixture has active party exploration. Only the subsequent fog
      // commit completes the floor transition for the next authoritative edit.
      trace.fog=report.route.find(f=>f.peer==='GM'&&f.fog&&f.revision>trace.movement)?.revision;
      if(!trace.fog||host.revision<trace.fog)return false;
    }
    return host.ready&&mover.ready&&Number.isSafeInteger(host.revision)&&host.revision===mover.revision
      &&mover.position&&JSON.stringify(host.position)===JSON.stringify(mover.position);
  },label+' applied on both writers',6000);
}
async function crossWindow(gm,a){
  const attempt=()=>operation(a,'window.traverse',{featureId:h.windowId,tokenId:street});
  await assert.rejects(attempt,/请先打开窗板|window_shuttered/);
  await shutter(gm,false);
  await expectDetail(a,true,'window-open');
  await attempt();
  await waitFor(()=>a.invoke((api,id)=>api.floors.getState().hiddenZoneIds.has(id),h.roofId),'entered through window',4000);
  await expectDetail(a,true,'window-crossed');
  await attempt();
  await handoff(gm,a,'window.traverse → scene.window.shutter');
  await shutter(gm,true);
  await expectDetail(a,false,'window-returned');
}
async function openingChecks(gm,a,tag='') {
  // The sight sample remains on the centreline of the cut. The walking
  // probe instead starts and ends on the calibrated one-cell centres.
  const grid=calibratedGrid(mapPackage);
  const [inside,outside]=h.breachPath.map(([x,y])=>{
    const p=gridCenter({x,y},grid);
    return [p.x,p.y];
  });
  report.movementProbe={outside,inside};
  await relocate(gm,street,outside,a);
  const pass=()=>a.invoke((api,id,[x,y])=>api.movementFast.inspectTokenMove(id,{x,y}).valid,street,inside);
  await expectDetail(a,false,'wall-intact');assert.equal(await pass(),false);
  for(const width of [.6,1.8]){
    const request=breach(meta,meta.houses.length-1);
    const [x,y]=h.breach;
    request.points=[[x-.75,y-width/2],[x+.75,y-width/2],[x+.75,y+width/2],[x-.75,y+width/2]];
    request.origin={x,y};
    await editScene(gm,request,tag+'break-'+Math.round(10*width));
    await expectDetail(a,true,'wall-broken-'+width);
    const valid=await pass();
    await optics(gm,'wall',true,width>1,'wall-light-'+width);
    assert.equal(valid,width>1);
    await editScene(gm,{...request,mode:'repair'},tag+'fix-'+Math.round(10*width));
    await expectDetail(a,false,'wall-repaired-'+width);assert.equal(await pass(),false);
    await optics(gm,'wall',false,false,'wall-light-fixed-'+width);
  }
}
async function effectChecks(gm,A,B) {
  const a=A.b,b=B.b;
  const [x,y]=h.inside;
  await editScene(gm,{version:5,mode:'field',floorId,shape:'circle',origin:{x,y:y-1},distance:1,
    config:{kind:'fire',source:'测试火场'}},'light-field');
  await waitFor(()=>b.invoke(a=>a.getSceneRenderDiagnostics().fields?.visible>0),'visible indoor flame');
  const pref=client=>client.evaluate('document.querySelector("input[name=fieldMotion]").checked');
  await b.evaluate('if(!document.querySelector("input[name=fieldMotion]").checked)document.querySelector("input[name=fieldMotion]").click()');
  await waitFor(()=>b.invoke(a=>a.getSceneRenderDiagnostics().fields?.playing),'local animation');
  assert.deepEqual(await Promise.all([pref(gm),pref(a),pref(b)]),[false,false,true]);
  const start=await inspect(b);await delay(350);const end=await inspect(b);
  assert.ok(end.fields.frames>start.fields.frames);
  const light=async state=>{
    await operation(gm,'light.update',{lightIds:h.lightIds,patch:{state}});
    await waitFor(()=>b.invoke((api,ids,state)=>ids.every(id=>{
      const lamps=api.world.getActiveScene().lights.filter(l=>l.id===id);
      return lamps.length===1&&lamps[0].state===state;
    }),h.lightIds,state),'lamp '+state,4000);
  };
  await shutter(gm,false);
  await light('extinguished');await optics(gm,'shutter',true,false,'lights-out');
  await light('lit');await optics(gm,'shutter',true,true,'lights-back');
  await shutter(gm,true);
  log('independent-motion',{start:start.fields,end:end.fields,lights:h.lightIds.length});
}
async function stairs(gm,a){
  const step=meta.towers[0].stairs[0];
  await relocate(gm,street,step.from,a);
  for(const [point,expected] of [[step.to,step.targetFloorId],[step.from,step.floorId]]){
    const result=await a.invoke(async(api,id,[x,y])=>{
      const r=await api.movementFast.moveTokenTo(id,{x,y});return {valid:r.valid,reason:r.reason};
    },street,point);
    assert.ok(result.valid,result.reason);
    await waitFor(()=>a.invoke((api,id,expected)=>api.floors.getActiveFloorId()===expected&&api.tokens.get(id).floorId===expected,
      street,expected),'stair '+expected,4000);
    await expectDetail(a,false,'stair-'+expected);
    await handoff(gm,a,'token.movePath → '+expected,true);
  }
}
// Only capture operation kinds and revision numbers around the handoff.
// Never retain frames, user identities or auth fields.
function traceRoute(browser,peer){
  return browser.on((method,p)=>{
    if(!['Network.webSocketFrameSent','Network.webSocketFrameReceived'].includes(method)||p.response.opcode!==1)return;
    let frame;
    try{frame=JSON.parse(p.response.payloadData);}catch{return;}
    const {type,baseRevision,revision,code}=frame;
    if(!/^(world\.operation|document\.batch|vision\.source|fog\.)/.test(type))return;
    const intent=frame.writes?.[0]?.intent||frame.operations?.[0]?.type;
    const fog=type==='document.batch.committed'&&frame.operationId?.startsWith('fog-');
    (report.route??=[]).push({peer,type,intent,baseRevision,revision,code,...(fog&&{fog:true})});
  });
}
async function run(gm) {
  const opened=[];
  const check=async(label,fn)=>{
    try{await fn();}
    catch(e){console.error(label,e.message);report.errors.push(label+' '+e.message);}
  };
  try {
    assert.equal(gm.map.fingerprint,meta.fingerprint);report.chrome=gm.version;
    await seed(gm);
    const A=await addPlayer(gm,street,'街口甲',opened);
    const B=await addPlayer(gm,room,'室内乙',opened);
    const compare=async()=>({id:await gm.invoke(a=>a.world.getActiveScene().id),room:await tokenState(gm,room),
      guest:await tokenState(gm,guest),combat:await gm.invoke(a=>{
        const c=a.getState().preferences.combatSystem?.combat;
        return c?{state:c.state,turn:c.turnIndex,round:c.round,order:c.combatants.map(t=>t.tokenId)}:null;
      })});
    const initial=await compare();
    await check('late-floor',()=>delayedFloor(gm));
    await check('rooms',()=>roomChecks(gm,A,B));
    await check('effects',()=>effectChecks(gm,A,B));
    assert.deepEqual(await compare(),initial);
    // Players can only control the current combatant on their own turn.
    // Verify simultaneous independent views above, then run the same street
    // actor through the route with an active initiative order below.
    await encounter(gm);
    const before=await compare();
    assert.deepEqual(before.combat,{state:'active',turn:0,round:1,order:[street,room,guest]});
    await waitFor(()=>B.b.invoke((a,id)=>!a.multiplayer.canControlToken(id),room),'non-current actor locked');
    log('encounter',before);
    await check('combat-openings',async()=>{
      await relocate(gm,street,h.outside,A.b);
      await door(gm,true);await expectDetail(A.b,true,'combat-door-open');
      await door(gm,false);await expectDetail(A.b,false,'combat-door-closed');
      await relocate(gm,street,h.windowPath[0],A.b);
      await crossWindow(gm,A.b);
    });
    const stop=[traceRoute(gm,'GM'),traceRoute(A.b,'A')];
    try{
      await check('stairs',()=>stairs(gm,A.b));
      await check('openings',()=>openingChecks(gm,A.b));
    }finally{for(const release of stop)release();}
    const after=await compare();
    assert.deepEqual(after,before);
    log('same-scene',after);
    for(const browser of [gm,...opened])report.errors.push(...browser.issues);
    report.pass=report.errors.length===0;
    assert.ok(report.pass,'Failed room checks');
  }finally{for(const b of opened)await b.close();}
}
// Identical actions under all three resource policies. Each GM observes only
// the designated street actor. Repetition in one world tests a revisited room.
async function compareAssets(gm,mode) {
  assert.equal(gm.map.fingerprint,meta.fingerprint);
  report.chrome=gm.version;
  // The GM may see indoor actors during setup. Keep the roof closed until
  // observation has been assigned, so the visible group starts genuinely cold.
  await gm.invoke(a=>a.floors.setRoofMode('show-roof'));
  await seed(gm);
  log(mode+'-seed',{});
  await gm.invoke(async(a,id)=>{await a.vision.setSource(id);},street);
  await waitFor(()=>gm.invoke((a,id)=>a.vision.getSource()===id,street),'GM observer');
  await gm.invoke(a=>a.floors.setRoofMode('auto'));
  await gm.view(h.outside,5);
  const confirm=async(open,name)=>{
    const {source}=await expectDetail(gm,open,name);
    assert.equal(source,street);
    const snapshot=await waitFor(()=>gm.invoke(async(a,path)=>{
      const d=a.getSceneRenderDiagnostics().rooms;
      if(d.warmed!==d.ready+d.failed)return null;
      const image=a.map.getContainer().querySelector('image[href$="'+path+'"]');
      if(image)await image.decode();
      return {mode:d.mode,warmed:d.warmed,assets:d.assets,ready:d.ready,failed:d.failed,
        held:d.warmUrls.some(url=>url.endsWith(path)),mounted:d.activeUrls.some(url=>url.endsWith(path)),
        available:!!image,files:performance.getEntriesByType('resource').filter(e=>e.name.endsWith(path))
          .map(e=>({size:e.transferSize,decoded:e.decodedBodySize}))};
    },rare.path),name,6000);
    assert.equal(snapshot.mode,mode);
    assert.equal(snapshot.mounted,open);
    assert.equal(snapshot.available,open);
    assert.equal(snapshot.failed,0);
    if(mode==='full')assert.equal(snapshot.ready,snapshot.assets);
    if(mode==='prefetch')assert.ok(snapshot.ready>0&&snapshot.ready<=8);
    if(mode==='visible')assert.equal(snapshot.ready,0);
    log(name+'-image',snapshot);
    return snapshot;
  };
  for(const cycle of ['first','repeat']){
    const tag=mode+'-'+cycle+'-';
    if(cycle==='repeat')await relocate(gm,street,h.outside,gm);
    const closed=await confirm(false,tag+'closed');
    if(cycle==='first'&&mode==='visible')assert.equal(closed.files.length,0);
    if(mode==='full')assert.ok(closed.held);
    await door(gm,true);
    const open=await confirm(true,tag+'open');
    assert.ok(open.files.some(f=>f.decoded>0));
    await optics(gm,'door',true,true,tag+'lit-door');
    await door(gm,false);
    await confirm(false,tag+'shut');
    await relocate(gm,street,h.windowPath[0],gm);
    await crossWindow(gm,gm);
    await openingChecks(gm,gm,tag);
  }
  assert.deepEqual(gm.issues,[]);
}
async function caches(){
  for(const mode of ['visible','prefetch','full']){
    const start=report.steps.length;
    try{await withLocalGM({...profiles,resources,mapFile,mode},gm=>compareAssets(gm,mode));}
    catch(e){report.errors.push(mode+' '+e.message);console.error(mode,e.message);}
    for(const step of report.steps.slice(start))step.policy=mode;
  }
  report.pass=report.errors.length===0;
  assert.ok(report.pass,'Failed resource policy checks');
}
try{
  if(assets)await caches();
  else await withLocalGM({...profiles,resources,mapFile,mode:'visible'},run);
}catch(e){report.error=String(e.stack||e);throw e;}
finally{await writeFile(join(output,assets?'p8-rooms-cache.json':'p8-rooms.json'),JSON.stringify(report,null,2)+'\n');}
