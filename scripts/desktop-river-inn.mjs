// Receiver side intentionally has no authoring inputs. Only the transferred
// .rpgmap may be posted to the receiving desktop, never the source project.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { withMovementConfirmation } from './desktop-player-browser-audit.mjs';
import { placeActors } from './p8-cases.mjs';

export const riverDigest=bytes=>createHash('sha256').update(bytes).digest('hex');

export function verifyRiverArchive(bytes,expectedSha256) {
  assert.match(expectedSha256||'',/^[0-9a-f]{64}$/i,'A01 expects the sender SHA-256');
  const sha256=riverDigest(bytes);
  assert.equal(sha256,expectedSha256.toLowerCase(),'Cross-runner archive bytes differ');
  const {data,files,fingerprint}=inspectMapArchive(bytes);
  assert.equal(data.id,'editor-p8-river-inn');
  assert.deepEqual(data.floors.filter(f=>!f.isRoof).map(f=>f.id),['L4-1','upper']);
  const [spawn]=data.spawnPoints;
  assert.deepEqual([spawn.id,spawn.x,spawn.y],['arrival',8.5,40.5]);
  const features=new Map(data.features.map(o=>[o.id,o]));
  assert.deepEqual(features.get('annex-stairs').center,[98.5,12.5]);
  for(const id of ['hall-west','gate','shutter','stairs','guest-1-upper-gate','bridge','pond','hill','bank','paving']) {
    assert.ok(features.has(id),'A01 missing '+id);
  }
  for(const id of ['hearth','bedside','street-lamp']) {
    assert.equal(data.lights.find(o=>o.attachedFeatureId===id)?.state,'lit');
  }
  const art=[...files.keys()].filter(k=>k.startsWith('assets/img-'));
  assert.ok(art.length);
  for(const key of art)assert.equal(key,'assets/img-'+riverDigest(files.get(key))+'.webp');
  return {sha256,bytes:bytes.length,id:data.id,version:data.version,fingerprint,
    lights:data.lights.length,features:data.features.length,embeddedAssets:art.length};
}

export async function riverTransfer(file,expectedSha256) {
  const actual=await realpath(file);
  assert.equal(resolve(file),actual,'A01 must read the isolated file, without redirection');
  assert.ok((await lstat(file)).isFile());
  const bytes=await readFile(file);
  const reference=verifyRiverArchive(bytes,expectedSha256);
  return {reference,bytes};
}

const appClient=client=>({invoke:(fn,...args)=>client.evaluate(
  '('+fn.toString()+')(document.querySelector("#app")?.rpgMapApp,...'+JSON.stringify(args)+')')});

async function openRiverWorld(client,worldId,eventually) {
  await client.evaluate('window.rpgmapDesktop.launchWorld('+JSON.stringify(worldId)+')').catch(error=>{
    if(!/context|disconnected|navigated|closed/i.test(error.message))throw error;
  });
  await eventually(()=>client.evaluate('Boolean(document.querySelector(".leaflet-pane svg") && '+
    'document.querySelector("#app")?.rpgMapApp?.multiplayer?.getStatus()?.connected)'));
  assert.equal(await appClient(client).invoke(a=>a.world.get().id),worldId);
}

export async function verifyRiverRecovery(client,reference,eventually) {
  if(eventually)await openRiverWorld(client,reference.worldId,eventually);
  const recovered=await appClient(client).invoke(a=>{
    const s=a.world.getActiveScene(),tokens=a.tokens.list();
    return {id:s.mapPackage.id,version:s.mapPackage.version,night:s.lighting?.ambientMode,
      gate:s.featureStates?.gate?.open,tokens:tokens.map(t=>[t.x,t.y,t.floorId])};
  });
  assert.deepEqual(recovered,{id:reference.id,version:reference.version,night:'dark',
    gate:true,tokens:[[10.5,6.5,'upper']]});
  return recovered;
}

// This probe runs against an already activated, entirely new World. Use
// actual acknowledged token moves to test the bridge, door and staircase.
export async function verifyRiverWorld(client,reference) {
  const view=appClient(client);
  const initial=await view.invoke(a=>{
    const s=a.world.getActiveScene();
    return {id:s.mapPackage.id,version:s.mapPackage.version,featureCount:a.mapPackage.features.length,
      lights:s.lights?.length,tokens:s.tokens.length,events:s.sceneEvents?.length||0};
  });
  assert.deepEqual(initial,{id:reference.id,version:reference.version,featureCount:reference.features,
    lights:reference.lights,tokens:0,events:0});
  await placeActors(view,[[8.5,40.5]],{id:'river-visitor',floorId:'L4-1'});
  const visit=await withMovementConfirmation(client,()=>view.invoke(async a=>{
    const scene=()=>a.world.getActiveScene(),sceneId=scene().id;
    const id=a.tokens.list()[0].id;
    const command=(type,payload)=>a.world.performOperations([{type,payload:{sceneId,...payload}}]);
    const point=([x,y])=>({x,y,elevationMeters:0});
    async function move(points) {
      const path=points.map(point);
      const response=await a.movementFast.moveTokenPath([id],id,path);
      if(!response?.valid)throw Error('River visit failed '+JSON.stringify([points,response?.reason,response?.code]));
      const token=a.tokens.get(id);
      return [token.x,token.y,token.floorId];
    }
    await command('scene.settings.patch',{patch:{ambientMode:'dark'}});
    const night=scene().lighting.ambientMode;
    const exterior=await move([[8.5,31.5],[8.5,23.5],[8.5,13.5]]);
    const blocked=!a.movementFast.inspectTokenPath(id,[point([8.5,10.5])]).valid;
    await command('scene.featureState.patch',{featureId:'gate',patch:{open:true}});
    const inside=await move([[8.5,10.5],[10.5,10.5]]);
    const upstairs=await move([[10.5,6.5]]);
    const features=a.map.getContainer().querySelectorAll('[data-feature-id]').length;
    return {night,blocked,exterior,inside,upstairs,features};
  }));
  assert.equal(visit.night,'dark');
  assert.equal(visit.blocked,true);
  assert.deepEqual(visit.exterior,[8.5,13.5,'L4-1']);
  assert.deepEqual(visit.inside,[10.5,10.5,'L4-1']);
  assert.deepEqual(visit.upstairs,[10.5,6.5,'upper']);
  assert.ok(visit.features);
  return {initial,visit};
}

export async function importRiverInn({client,before,file,expectedSha256,eventually}) {
  assert.equal(before.worlds.length,0,'An independent, clean receiving profile is required');
  const {bytes,reference}=await riverTransfer(file,expectedSha256);
  assert.ok(!before.maps.some(m=>m.id===reference.id));
  const blocked=[],errors=[];
  const stop=client.on((method,p)=>{
    if(method!=='Fetch.requestPaused')return;
    const url=new URL(p.request.url),local=url.hostname==='127.0.0.1'&&url.protocol==='http:';
    if(!local)blocked.push(url.origin);
    void client.call(local?'Fetch.continueRequest':'Fetch.failRequest',
      {requestId:p.requestId,...(!local&&{errorReason:'BlockedByClient'})}).catch(e=>errors.push(e.message));
  });
  try {
    await client.call('Fetch.enable',{patterns:['http://*','https://*'].map(urlPattern=>({urlPattern}))});
    const install=await client.evaluate('('+ (async encoded=>{
      async function post(endpoint,body,type) {
        const response=await fetch('/api/manage/'+endpoint,{method:'POST',headers:{'Content-Type':type},body});
        if(!response.ok)throw Error('Import '+endpoint+' failed with '+response.status);
        return response.json();
      }
      const installed=await post('maps',Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),'application/octet-stream');
      const {id,version,fingerprint}=installed;
      const world=await post('worlds',JSON.stringify({name:'异机旅店',mapPackage:{id,version},
        ruleset:{id:'pf1e',version:'1.0.0'}}),'application/json');
      return {id,version,fingerprint,worldId:world.id};
    }).toString()+')('+JSON.stringify(bytes.toString('base64'))+')');
    for(const key of ['id','version','fingerprint'])assert.equal(install[key],reference[key]);
    assert.ok(install.worldId);
    await openRiverWorld(client,install.worldId,eventually);
    await client.call('Page.enable');
    const result=await verifyRiverWorld(client,reference).finally(()=>client.call('Page.disable'));
    assert.deepEqual(blocked,[]);
    assert.deepEqual(errors,[]);
    return {...reference,...result,worldId:install.worldId,priorWorlds:before.worlds.length,externalRequests:blocked.length};
  } finally {
    stop();
    await client.call('Fetch.disable');
  }
}
