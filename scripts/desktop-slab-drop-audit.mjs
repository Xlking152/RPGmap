import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { snapMovementPoint } from '../src/movement/snap.js';
import { withMovementConfirmation, approvedIdentity, ChromePlayer, chromeExecutable } from './desktop-player-browser-audit.mjs';

const mapId = 'frontier-tavern-inn';
const tokenId = 'slab-scout';
// Start 2 m west: the eastern start's 5 m fog cell is centered beyond the room wall.
const upstairs = ['L4-2',16.5,15.5,3];
const downstairs = ['L4-1',18.5,15.5,0];
const blast = {
  shape:'circle', origin:{x:downstairs[1],y:downstairs[2]}, radius:0.8, sourceFloorId:'L4-2', zRange:[3,6],
  damageAmount:45, destructionEnabled:true, destructionVersion:2, destructionMode:'progressive', destructionLayers:1,
};
const fields = { distanceMeters:blast.radius, headingDeg:0, angleDeg:60, severeDamage:false, craterEnabled:false };
const game = (client,fn,...args) => client.evaluate(
  '(' + fn.toString() + ')(document.querySelector("#app")?.rpgMapApp,...' + JSON.stringify(args) + ')');
const wait = (eventually,fn) => eventually(fn,{timeoutMs:18000,intervalMs:120});
async function capture(client,evidenceRoot,name) {
  const {data} = await client.call('Page.captureScreenshot',{format:'png'});
  await writeFile(path.join(evidenceRoot,name+'.png'),Buffer.from(data,'base64'));
}
function observe(api,id) {
  const status = api?.multiplayer?.getStatus();
  if (!status?.connected || status.pendingOperationCount || status.resuming || status.applyingRemote) return null;
  const scene = api.world.getActiveScene();
  const token = scene?.tokens.find(t=>t.id===id);
  if (!token) return null;
  const breach = api.floors.getSlabHits().find(h=>h.floorId==='L4-2' && h.physical);
  return { sceneId:scene.id, mapId:api.mapPackage.id, role:status.session?.role, userId:status.session?.userId,
    control:api.multiplayer.canControlToken(id), position:[token.floorId,token.x,token.y,token.elevationMeters],
    viewedFloor:api.floors.getActiveFloorId(), breachId:breach?.id,
    targetFloorId:breach?.createsDropTo, dropMeters:breach?.fallHeightMeters,
    hasPortal:api.portals.list('L4-2').some(p=>p.reason==='slab-breach'),
    hasDropButton:Boolean(document.querySelector('button[data-portal-reason="slab-breach"]')) };
}
async function ready(client,eventually,expected,role,breachId) {
  return wait(eventually,async () => {
    const result = await game(client,observe,tokenId);
    assert.equal(result?.mapId,mapId);
    assert.equal(result.role,role);
    assert.deepEqual(result.position,expected);
    if (role === 'player') assert.equal(result.control,true);
    assert.equal(result.hasPortal,false);
    assert.equal(result.hasDropButton,false);
    if (breachId) {
      assert.equal(result.breachId,breachId);
      assert.equal(result.targetFloorId,downstairs[0]);
      assert.equal(result.dropMeters,3);
    }
    return result;
  });
}
async function checkDisk(durableWorld,expected) {
  const saved = await durableWorld();
  const world = saved.state.preferences.worldV2;
  const scene = world.scenes.find(s=>s.id===world.activeSceneId);
  assert.equal(scene.id,expected.sceneId);
  assert.equal(scene.mapPackage.id,mapId);
  const tokens = world.scenes.flatMap(s=>s.tokens).filter(t=>t.id===tokenId);
  assert.equal(tokens.length,1);
  const t = scene.tokens.find(t=>t.id===tokenId);
  assert.equal(t.actorId,'slab-owner');
  const position = [t.floorId,t.x,t.y,t.elevationMeters];
  assert.deepEqual(position,downstairs);
  const event = scene.sceneEvents.find(e=>e.floorSlabHits?.some(h=>h.id===expected.breachId));
  assert.equal(event?.areaSnapshot?.destructionVersion,2);
  assert.equal(event.areaSnapshot.destructionLayers,1);
  assert.equal(event.destructionTier,'L4');
  assert.ok(!event.craterPolygon);
  return { revision:saved.revision,position,breachId:expected.breachId };
}
function pointerTarget(api,point) {
  const box=api.map.getContainer().getBoundingClientRect();
  const pixel=api.map.latLngToContainerPoint({lat:api.mapPackage.height-point.y,lng:point.x});
  const pos=api.map.containerPointToLatLng([pixel.x,pixel.y]);
  return { x:box.left+pixel.x,y:box.top+pixel.y,world:{x:pos.lng,y:api.mapPackage.height-pos.lat} };
}
function locateScout(api,id,target) {
  if (api.floors.getActiveFloorId()!=='L4-2' || api.getTool()!=='pan') return null;
  const node=api.map.getContainer().querySelector('[data-token-id="'+id+'"]');
  if (!node) return null;
  const box=node.getBoundingClientRect();
  const x=box.left+box.width/2, y=box.top+box.height/2;
  if (document.elementFromPoint(x,y)?.closest('[data-token-id]')?.dataset.tokenId!==id) return null;
  const preview=api.movementFast.inspectTokenPath(id,[target]);
  if (preview.code==='movement_unknown') return null; // wait for the Player's own fog projection
  const end=preview.supportedRoute?.at(-1);
  return { from:{x,y}, valid:preview.valid, reason:preview.reason, landing:end && [end.floorId,end.x,end.y,end.elevationMeters] };
}
async function dragScout(browser,eventually,evidenceRoot,captureScreenshots) {
  await browser.call('Page.bringToFront');
  await game(browser,(api,id,target) => {
    api.setTool('pan');
    api.floors.setActiveFloor('L4-2');
    api.map.setView({lat:api.mapPackage.height-target.y,lng:target.x},5,{animate:false});
    api.selection.replace([id],id);
    const evidence=window.slabDropEvidence={trace:[],portalUsed:false};
    for (const type of ['pointerdown','pointermove','pointerup','pointercancel']) window.addEventListener(type,event=>{
      if (type==='pointermove' && !event.buttons) return;
      evidence.trace.push({type,trusted:event.isTrusted,x:event.clientX,y:event.clientY,
        token:event.target?.closest('[data-token-id]')?.dataset.tokenId});
    },true);
    api.on('portal:used',()=>{evidence.portalUsed=true;});
    api.on('movement:committed',event=>{
      const move=event.detail?.results?.find(r=>r.action==='token.movePath');
      evidence.committed=true;
      evidence.motion=move?.motion?.find(item=>item.tokenId===id);
    });
  },tokenId,blast.origin);
  const hit=await wait(eventually,()=>game(browser,locateScout,tokenId,blast.origin));
  assert.equal(hit.valid,true,hit.reason);
  assert.deepEqual(hit.landing,downstairs);
  if (captureScreenshots) await capture(browser,evidenceRoot,'chrome-before-drop');
  const {from}=await wait(eventually,()=>game(browser,locateScout,tokenId,blast.origin));
  const to=await game(browser,pointerTarget,blast.origin);
  const mouse=(type,x,y,buttons)=>browser.call('Input.dispatchMouseEvent',{
    type,x,y,buttons,button:'left',...(type==='mouseMoved'?{}:{clickCount:1}),
  });
  await browser.call('Input.dispatchMouseEvent',{type:'mouseMoved',...from});
  await mouse('mousePressed',from.x,from.y,1);
  for (let i=1;i<=8;i++) {
    await mouse('mouseMoved',from.x+(to.x-from.x)*i/8,from.y+(to.y-from.y)*i/8,1);
    await delay(30);
  }
  // Selection can change the viewport. Re-project the same world target.
  const final=await game(browser,pointerTarget,blast.origin);
  assert.deepEqual(snapMovementPoint(final.world,1),blast.origin);
  await mouse('mouseMoved',final.x,final.y,1);
  await delay(80);
  const evidence=await withMovementConfirmation(browser,async()=>{
    await mouse('mouseReleased',final.x,final.y,0);
    return wait(eventually,()=>browser.evaluate('window.slabDropEvidence.committed && window.slabDropEvidence'));
  });
  assert.equal(evidence.portalUsed,false);
  assert.ok(evidence.trace.some(e=>e.type==='pointerdown' && e.token===tokenId && e.trusted));
  assert.ok(evidence.trace.some(e=>e.type==='pointermove' && e.trusted));
  assert.ok(evidence.trace.some(e=>e.type==='pointerup' && e.trusted));
  assert.ok(!evidence.trace.some(e=>e.type==='pointercancel'));
  assert.equal(evidence.motion?.method,'drag');
  const end=evidence.motion.to;
  assert.deepEqual([end.floorId,end.x,end.y,end.elevationMeters],downstairs);
  return { preview:hit.landing,...evidence };
}
export async function runSlabDrop({ gm,actor,eventually,freePort,catalogue,evidenceRoot,findings,captureScreenshots,durableWorld }) {
  let browser;
  let stage='place a 2F token as GM';
  try {
    await wait(eventually,()=>game(gm,api=>Boolean(api?.multiplayer?.getStatus().connected && api.sceneAreas && api.floors && api.portals)));
    const token = { id:tokenId,actorId:actor.id,actorLink:true,actorDelta:null,placement:'map',
      floorId:upstairs[0],x:upstairs[1],y:upstairs[2],elevationMeters:upstairs[3],featureId:null,
      diameterMeters:1,rotation:0,effects:[],controllerUserIds:[],visibility:{mode:'public',userIds:[]},
      vision:{enabled:true},locked:false,showName:true };
    await game(gm,async (api,actor,token,mapId) => {
      if (api.mapPackage.id !== mapId) throw new Error('Unexpected bundled map '+api.mapPackage.id);
      const sceneId=api.world.getActiveScene().id;
      api.floors.setActiveFloor(token.floorId);
      await api.world.performOperations([{type:'actor.upsert',payload:{actor}},
        {type:'token.upsert',payload:{sceneId,token}}],{source:'desktop-slab-fixture'});
      api.map.setView({lat:api.mapPackage.height-token.y,lng:token.x},5,{animate:false});
    },actor,token,mapId);
    const initial = await ready(gm,eventually,upstairs,'gm');
    assert.ok(!initial.breachId,'Fresh scene must have no breach');
    stage='connect approved Chrome owner';
    const origin=await gm.evaluate('location.origin');
    const health=await gm.evaluate("fetch('/api/health').then(response=>response.json())");
    const catalog=await catalogue(),name='Tavern scout';
    const identity=await approvedIdentity({origin,health,catalog,actorId:actor.id,name});
    browser=new ChromePlayer({eventually,freePort,executable:chromeExecutable()});
    await browser.launch(origin+'/');
    await wait(eventually,()=>game(browser,api=>Boolean(api?.multiplayer)));
    const connect=()=>game(browser,(api,settings)=>api.multiplayer.connect(settings),{
      requestedRole:'player',name,joinCode:catalog.connection.joinCode,playerKey:identity.playerKey,
    });
    await connect();
    const player = await ready(browser,eventually,upstairs,'player');
    assert.equal(player.userId,identity.userId);
    assert.equal(player.sceneId,initial.sceneId);
    findings.push({test:stage,passed:true,position:player.position,control:player.control,
      chrome:(await browser.call('Browser.getVersion')).product});

    stage='GM removes one upper floor using the area draft and both clients show the same physical breach';
    await game(gm,async (api,blast,fields) => {
      const areas=api.sceneAreas, sceneId=api.world.getActiveScene().id;
      const area={...areas.newDraft('circle',blast.origin),...blast};
      const draft=areas.previewDraft(area,fields);
      await areas.commitDraft(sceneId,draft);
    },blast,fields);
    const host=await wait(eventually,async()=>{
      const state=await game(gm,observe,tokenId);
      return state?.breachId && state;
    });
    await ready(gm,eventually,upstairs,'gm',host.breachId);
    const peer=await ready(browser,eventually,upstairs,'player',host.breachId);
    findings.push({test:stage,passed:true,breachId:host.breachId,before:peer.position,
      targetFloor:peer.targetFloorId,dropMeters:peer.dropMeters,hasPortal:peer.hasPortal});

    stage='the approved Chrome Player drags across the breached slab without a portal';
    const feedback=await dragScout(browser,eventually,evidenceRoot,captureScreenshots);
    findings.push({test:stage,passed:true,...feedback});

    stage='GM and Player agree on the 1F landing and the saved World contains one token';
    const [hostAfter,playerAfter]=await Promise.all([
      ready(gm,eventually,downstairs,'gm',host.breachId),
      ready(browser,eventually,downstairs,'player',host.breachId),
    ]);
    assert.equal(playerAfter.viewedFloor,'L4-1');
    assert.equal(playerAfter.sceneId,host.sceneId);
    const saved=await wait(eventually,()=>checkDisk(durableWorld,host));
    assert.deepEqual(browser.exceptions,[]);
    if(captureScreenshots) {
      await capture(browser,evidenceRoot,'chrome-after-drop');
      await game(gm,api=>api.floors.setActiveFloor('L4-1'));
      await capture(gm,evidenceRoot,'gm-after-drop');
    }
    findings.push({test:stage,passed:true,gm:hostAfter.position,player:playerAfter.position,saved});
    stage='Chrome Player reconnects with the same approved key and recovers the landing and breach';
    await game(browser,api=>api.multiplayer.disconnect());
    await wait(eventually,()=>game(browser,api=>!api.multiplayer.getStatus().connected));
    await connect();
    const resumed=await ready(browser,eventually,downstairs,'player',host.breachId);
    assert.equal(resumed.userId,identity.userId);
    assert.equal(resumed.sceneId,host.sceneId);
    assert.deepEqual(browser.exceptions,[]);
    findings.push({test:stage,passed:true,position:resumed.position,breachId:resumed.breachId,control:resumed.control});
    return {breachId:host.breachId,sceneId:host.sceneId,revision:saved.revision};
  } catch(error) {
    const item={test:stage,passed:false,error:error.message.slice(0,500)};
    if(browser?.socket) {
      item.trace=await browser.evaluate('window.slabDropEvidence?.trace').catch(()=>null);
      item.browser=await browser.evaluate('({motion:window.slabDropEvidence?.motion,errors:[...document.querySelectorAll(".toast.error")].map(n=>n.textContent),status:document.querySelector("[data-role=map-status]")?.textContent})').catch(()=>null);
      item.player=await game(browser,observe,tokenId).catch(()=>null);
      item.exceptions=browser.exceptions.slice(0,3);
      if(captureScreenshots) await capture(browser,evidenceRoot,'chrome-failure').catch(()=>{});
    }
    item.gm=await game(gm,observe,tokenId).catch(()=>null);
    findings.push(item);
    console.error('Local slab audit failure:',JSON.stringify(item));
    throw error;
  } finally { if(browser) await browser.close(); }
}
export async function checkSlabRestart({gm,worldId,eventually,evidenceRoot,findings,captureScreenshots,durableWorld,slabResult}) {
  const saved=await checkDisk(durableWorld,slabResult);
  assert.ok(saved.revision>=slabResult.revision);
  await gm.evaluate('window.rpgmapDesktop.launchWorld('+JSON.stringify(worldId)+')').catch(error=>{
    if(!/context|disconnected|navigated|closed/i.test(error.message))throw error;
  });
  const reopened=await ready(gm,eventually,downstairs,'gm',slabResult.breachId);
  assert.equal(reopened.sceneId,slabResult.sceneId);
  if(captureScreenshots) await capture(gm,evidenceRoot,'gm-after-restart');
  findings.push({test:'After process restart both the durable World and reopened GM retain the 1F landing and same breach',
    passed:true,saved,gm:reopened.position,breachId:reopened.breachId});
}
