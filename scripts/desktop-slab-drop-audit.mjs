import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { approvedIdentity, ChromePlayer, chromeExecutable } from './desktop-player-browser-audit.mjs';

const mapId = 'frontier-tavern-inn';
const tokenId = 'slab-scout';
const upstairs = ['L4-2',18.7,15.5,3];
const downstairs = ['L4-1',18,15.5,0];
const blast = {
  shape:'circle', origin:{x:18,y:15.5}, radius:0.5, sourceFloorId:'L4-2', zRange:[3,6],
  damageAmount:45, destructionEnabled:true, destructionMode:'obliterate', destructionTargets:['prop'],
};
const fields = { distanceMeters:.5, headingDeg:0, angleDeg:60, severeDamage:false, craterEnabled:false };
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
  const portal = api.portals.list('L4-2').find(p=>p.reason==='slab-breach');
  return { sceneId:scene.id, mapId:api.mapPackage.id, role:status.session?.role, userId:status.session?.userId,
    control:api.multiplayer.canControlToken(id), position:[token.floorId,token.x,token.y,token.elevationMeters],
    viewedFloor:api.floors.getActiveFloorId(), portalId:portal?.id, breachId:portal?.breachId,
    target:portal && [portal.targetFloorId,portal.targetX,portal.targetY,portal.targetElevationMeters],
    dropMeters:portal?.fallHeightMeters };
}
async function ready(client,eventually,expected,role,portalId) {
  return wait(eventually,async () => {
    const result = await game(client,observe,tokenId);
    assert.equal(result?.mapId,mapId);
    assert.equal(result.role,role);
    assert.deepEqual(result.position,expected);
    if (role === 'player') assert.equal(result.control,true);
    if (portalId) assert.equal(result.portalId,portalId);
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
  assert.ok(scene.sceneEvents.some(e=>e.floorSlabHits?.some(h=>h.id===expected.breachId)));
  return { revision:saved.revision,position,breachId:expected.breachId };
}
function locateButton(api,portalId) {
  if (api.floors.getActiveFloorId()!=='L4-2') return null;
  const button = [...document.querySelectorAll('button[data-portal-reason="slab-breach"]')]
    .find(btn=>btn.dataset.portalId===portalId);
  if (!button || button.disabled) return null;
  const box = button.getBoundingClientRect();
  for (const fx of [.5,.3,.7,.15,.85]) for (const fy of [.5,.25,.75]) {
    const x = box.left+box.width*fx, y=box.top+box.height*fy;
    if (document.elementFromPoint(x,y)?.closest('button') === button) return { x,y,label:button.innerText };
  }
  return null;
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
    assert.ok(!initial.portalId,'Fresh scene must have no breach');
    stage='connect approved Chrome owner';
    const origin=await gm.evaluate('location.origin');
    const health=await gm.evaluate("fetch('/api/health').then(response=>response.json())");
    const catalog=await catalogue(),name='Tavern scout';
    const identity=await approvedIdentity({origin,health,catalog,actorId:actor.id,name});
    browser=new ChromePlayer({eventually,freePort,executable:chromeExecutable()});
    await browser.launch(origin+'/');
    await wait(eventually,()=>game(browser,api=>Boolean(api?.multiplayer)));
    await game(browser,(api,settings)=>api.multiplayer.connect(settings),{
      requestedRole:'player',name,joinCode:catalog.connection.joinCode,playerKey:identity.playerKey,
    });
    const player = await ready(browser,eventually,upstairs,'player');
    assert.equal(player.userId,identity.userId);
    assert.equal(player.sceneId,initial.sceneId);
    findings.push({test:stage,passed:true,position:player.position,control:player.control,
      chrome:(await browser.call('Browser.getVersion')).product});

    stage='GM damages the upper floor using the area draft and both clients show a breach';
    await game(gm,async (api,blast,fields) => {
      const areas=api.sceneAreas, sceneId=api.world.getActiveScene().id;
      const area={...areas.newDraft('circle',blast.origin),...blast};
      const draft=areas.previewDraft(area,fields);
      await areas.commitDraft(sceneId,draft);
    },blast,fields);
    const host=await wait(eventually,async()=>{
      const state=await game(gm,observe,tokenId);
      return state?.portalId && state;
    });
    assert.deepEqual(host.position,upstairs,'The blast must not have triggered an automatic fall');
    assert.equal(host.portalId,'dynamic-portal-breach-'+host.breachId);
    assert.deepEqual(host.target,downstairs);
    assert.equal(host.dropMeters,3);
    const peer=await ready(browser,eventually,upstairs,'player',host.portalId);
    assert.deepEqual(peer.target,downstairs);
    findings.push({test:stage,passed:true,portalId:host.portalId,before:peer.position,target:peer.target});

    stage='click the visible jump button in Chrome';
    await browser.call('Page.bringToFront');
    await game(browser,(api,id) => {
      api.floors.setActiveFloor('L4-2');
      api.map.setView({lat:api.mapPackage.height-15.5,lng:18},5,{animate:false});
      api.selection.replace([id],id);
      window.slabDropEvidence={trace:[]};
      for (const type of ['pointerdown','pointerup','mousedown','mouseup','click']) window.addEventListener(type,event=>{
        window.slabDropEvidence.trace.push([type,event.clientX,event.clientY,event.target?.tagName,event.target?.closest('button')?.dataset.portalId]);
      },true);
      window.addEventListener('click',event=>{
        const button=event.target?.closest('button[data-portal-reason="slab-breach"]');
        if(button) window.slabDropEvidence.click={id:button.dataset.portalId,trusted:event.isTrusted};
      },true);
      api.on('portal:used',event=>{window.slabDropEvidence.result=event.detail;});
    },tokenId);
    await new Promise(r=>setTimeout(r,900));
    const hit=await wait(eventually,()=>game(browser,locateButton,host.portalId));
    assert.match(hit.label,/跳下破洞/);
    if(captureScreenshots) await capture(browser,evidenceRoot,'chrome-before-drop');
    const stable=await wait(eventually,()=>game(browser,locateButton,host.portalId));
    const point={x:stable.x,y:stable.y};

    await browser.call('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
    await browser.call('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',buttons:1,clickCount:1});
    await browser.call('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',buttons:0,clickCount:1});
    const feedback=await wait(eventually,()=>browser.evaluate(
      'window.slabDropEvidence.result ? window.slabDropEvidence : (document.querySelector(".toast.error") ? {error:document.querySelector(".toast.error").textContent} : null)'));
    assert.ok(!feedback.error,feedback.error);
    assert.deepEqual(feedback.click,{id:host.portalId,trusted:true});
    assert.equal(feedback.result.portalId,host.portalId);
    assert.equal(feedback.result.ok,true);
    assert.equal(feedback.result.reason,'slab-breach');
    assert.equal(feedback.result.fallHeightMeters,3);
    const [moved]=feedback.result.movedTokens;
    assert.equal(moved.tokenId,tokenId);
    assert.deepEqual([moved.floorId,moved.x,moved.y,moved.elevationMeters],downstairs);
    findings.push({test:stage,passed:true,button:hit,...feedback});

    stage='GM and Player agree on the 1F landing and the saved World contains one token';
    const [hostAfter,playerAfter]=await Promise.all([
      ready(gm,eventually,downstairs,'gm',host.portalId),
      ready(browser,eventually,downstairs,'player',host.portalId),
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
    return {portalId:host.portalId,breachId:host.breachId,sceneId:host.sceneId,revision:saved.revision};
  } catch(error) {
    const item={test:stage,passed:false,error:error.message.slice(0,500)};
    if(browser?.socket) {
      item.trace=await browser.evaluate('window.slabDropEvidence?.trace').catch(()=>null);
      item.browser=await browser.evaluate('({click:window.slabDropEvidence?.click,errors:[...document.querySelectorAll(".toast.error")].map(n=>n.textContent),buttons:[...document.querySelectorAll("[data-portal-id]")].map(n=>n.dataset.portalId)})').catch(()=>null);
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
  const reopened=await ready(gm,eventually,downstairs,'gm',slabResult.portalId);
  assert.equal(reopened.sceneId,slabResult.sceneId);
  if(captureScreenshots) await capture(gm,evidenceRoot,'gm-after-restart');
  findings.push({test:'After process restart both the durable World and reopened GM retain the 1F landing and same breach',
    passed:true,saved,gm:reopened.position,portalId:reopened.portalId});
}
