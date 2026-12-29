// Travel one physical 20-house district with the same GM, camera, observer
// and movement authority in each resource policy. Record functional results
// separately from the foreground compositor / dragging benchmarks.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { calibratedGrid, gridCenter } from '../src/engine/tactical-grid.js';
import { withLocalGM,waitFor } from './p8-chrome.mjs';
import { inputMap,placeActors,device,readStats,setPortal,editScene,breach } from './p8-cases.mjs';
import { distribution } from './p8-frames.mjs';

const tokenId='traveller-0',zoom=6;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const policies=['visible','prefetch','full'];
const point=([x,y])=>({x,y});
const json=value=>JSON.stringify(value,null,2)+'\n';

export function travelRoute(meta,map) {
  assert.equal(meta.kind,'city20');
  const houses=[...meta.houses.slice(0,10),...meta.houses.slice(10).reverse()];
  const visits=houses.map((house,n)=>{
    const table=map.interiorDetails.find(d=>d.zone===house.roofId&&d.id.endsWith('-table'));
    assert.ok(table,'Missing table in lot '+house.lot);
    const h=house;
    return {house:h,table:table.id,approach:[...(n===10?meta.visit.slice(50,52):[]),h.street,h.outside],
      enter:[h.inside],exit:[h.outside],depart:[h.street]};
  });
  const back=[[18,43.3],meta.spawn];
  const path=[meta.spawn,...visits.flatMap(v=>[...v.approach,...v.enter,...v.exit,...v.depart]),...back];
  assert.deepEqual(path,meta.loop??[meta.spawn,...meta.visit,...back]);
  return {visits,back,path};
}

function observeNetwork(b,rare) {
  const pending=new Map(),images=[],wire={sent:0,received:0};
  const stop=b.on((method,p)=>{
    if(method==='Network.requestWillBeSent'&&/^https?:/.test(p.request.url)&&(p.type==='Image'||p.request.url.endsWith(rare))) {
      const item={path:new URL(p.request.url).pathname.split('/').at(-1),rare:p.request.url.endsWith(rare),
        bytes:0,cache:false};
      pending.set(p.requestId,item);
      images.push(item);
    }
    if(pending.has(p.requestId)) {
      const item=pending.get(p.requestId);
      if(method==='Network.requestServedFromCache'||p.response?.fromDiskCache)item.cache=true;
      if(method==='Network.loadingFinished'||method==='Network.loadingFailed') {
        item.bytes=p.encodedDataLength||0;
        if(method==='Network.loadingFailed')item.error=p.errorText;
        pending.delete(p.requestId);
      }
    }
    if(method==='Network.webSocketFrameSent'||method==='Network.webSocketFrameReceived') {
      const {payloadData,opcode}=p.response;
      wire[method.endsWith('Sent')?'sent':'received']+=Buffer.byteLength(payloadData,opcode===2?'base64':'utf8');
    }
  });
  return ()=>{stop();return {requests:images.length,encodedBytes:images.reduce((n,i)=>n+i.bytes,0),
    cacheHits:images.filter(i=>i.cache).length,rareRequests:images.filter(i=>i.rare).length,
    pending:pending.size,failed:images.filter(i=>i.error),images,websocketPayloadBytes:wire};};
}

async function step(a,id,path,table,check) {
  const node=table&&a.map.getContainer().querySelector('[data-feature-id="'+table+'"]');
  const active=()=>node?.dataset.detail==='mounted'&&!!node.childElementCount;
  const prior=active();
  const token=a.tokens.get(id),start=performance.now();
  const preview=a.movementFast.inspectTokenPath(id,path);
  if(!preview.valid)throw Error('Invalid route from '+JSON.stringify([token.x,token.y])+': '+preview.reason);
  const queried=performance.now();
  const moved=await a.movementFast.moveTokenPath([id],id,path);
  if(!moved?.valid)throw Error('Move denied: '+(moved?.code||moved?.reason));
  const confirmed=performance.now(),dest=path.at(-1),now=a.tokens.get(id);
  if(now.x!==dest.x||now.y!==dest.y)throw Error('Wrong physical destination '+JSON.stringify([now.x,now.y,dest]));
  a.map.setView({lng:now.x,lat:a.mapPackage.height-now.y},a.map.getZoom(),{animate:false});
  const frame=()=>new Promise(requestAnimationFrame);
  let available,interactive;
  if(table) {
    while(!active()&&performance.now()-start<4500)await frame();
    if(!active())throw Error('Room did not mount '+table+' '+JSON.stringify(a.getSceneRenderDiagnostics().rooms));
    available=performance.now();
    const reverse=a.movementFast.inspectTokenPath(id,[check]);
    if(!reverse.valid)throw Error('Cannot leave '+table+' '+reverse.reason);
    interactive=performance.now();
  }
  // Acknowledged tokens may still be interpolating. In particular, a
  // neighbouring window can briefly expose a different set of furniture.
  // Compare the settled visibility mask, not an arbitrary two-frame sample.
  const reached=p=>p&&Math.abs(p.x-dest.x)<.001&&Math.abs(p.y-dest.y)<.001;
  for(;;) {
    const feedback=a.vision.getFeedbackState(),visual=a.renderer.getVisualTokenPoint(id);
    if(feedback?.rendered&&feedback.requestedAt>=start&&reached(feedback.source)&&reached(visual))break;
    if(performance.now()-start>4000)throw Error('Visibility did not settle '+JSON.stringify({dest,feedback,visual}));
    await frame();
  }
  await frame();
  const room=a.getSceneRenderDiagnostics().rooms,visible=performance.now();
  const mounted=[...a.map.getContainer().querySelectorAll('[data-detail="mounted"]')].map(n=>n.dataset.featureId).sort();
  const hrefs=new Set(room.activeUrls);
  const material=[...a.map.getContainer().querySelectorAll('svg image[href]')].filter(i=>hrefs.has(i.href.baseVal));
  if(table)await Promise.all(material.map(i=>i.decode()));
  const advanced=performance.now();
  const camera=a.map.getCenter();
  return {destination:[now.x,now.y],floorId:now.floorId,costMeters:preview.costMeters,
    camera:[camera.lng,a.mapPackage.height-camera.lat,a.map.getZoom()].map(n=>Math.round(n*1000)/1000),
    observer:a.vision.getSource(),queryMs:queried-start,confirmationMs:confirmed-queried,
    readyMs:visible-start,...(table&&{prior,firstMountedMs:available-start,firstLegalExitMs:interactive-start,
      decodeReadyMs:advanced-start,svgDecodeChecks:material.length}),
    details:{mode:room.mode,mounted,active:room.active,warmed:room.warmed,ready:room.ready,
      failed:room.failed,released:room.released,urls:[...hrefs].map(v=>v.split('/').at(-1)).sort()}};
}

async function readProgress(b,meta) {
  return b.invoke((a,id,houses)=>{
    const scene=a.world.getActiveScene(),token=a.tokens.get(id);
    return {id:a.world.get().id,scene:scene.id,position:[token.x,token.y],floorId:token.floorId,
      tokens:scene.tokens.length,lights:scene.lights.length,fields:scene.fields?.length||0,events:scene.sceneEvents?.length||0,
      houses:houses.map(h=>({lot:h.lot,open:!!scene.featureStates?.[h.doorId]?.open,
        shuttered:!!scene.featureStates?.[h.windowId]?.shuttered,
        light:scene.lights.find(l=>l.id===h.lightIds[0])?.state}))};
  },tokenId,meta.houses);
}

async function selectObserver(b,meta,mode) {
  await b.view(meta.spawn,zoom);
  await b.invoke(async(a,id)=>{
    a.floors.setRoofMode('auto');
    await a.vision.setSource(id);
  },tokenId);
  await waitFor(()=>b.invoke((a,id,mode)=>{
    const room=a.getSceneRenderDiagnostics().rooms;
    return a.vision.getSource()===id&&room.mode===mode&&room.ready===room.warmed;
  },tokenId,mode),'same GM traveller and resources');
}

async function changeHouses(b,meta) {
  const chosen=meta.houses.filter((_,i)=>i%5===0);
  await b.invoke(async(a,houses)=>{
    const sceneId=a.world.getActiveScene().id;
    await a.world.performOperations(houses.flatMap(h=>[
      {type:'scene.featureState.patch',payload:{sceneId,featureId:h.doorId,patch:{open:true}}},
      {type:'scene.window.shutter',payload:{sceneId,featureId:h.windowId,shuttered:true}},
      {type:'light.update',payload:{sceneId,lightId:h.lightIds[0],patch:{state:'extinguished'}}},
    ]));
  },chosen);
  const progress=await readProgress(b,meta);
  for(const h of progress.houses) {
    const changed=chosen.some(c=>h.lot===c.lot);
    assert.deepEqual([h.open,h.shuttered,h.light],[changed,changed,changed?'extinguished':'lit']);
  }
  return progress;
}

async function save(b,progress,meta) {
  assert.ok(/^[a-z0-9_-]+$/i.test(progress.id));
  const start=performance.now();
  const receipt=await b.api('worlds/backup',{worldId:progress.id});
  const ms=performance.now()-start;
  assert.ok(/^[a-z0-9-]+$/.test(receipt.id));
  const bytes=await readFile(join(b.root,'data','backups',receipt.id+'.json'));
  const {checksum,record}=JSON.parse(bytes);
  assert.equal(digest(record),checksum);
  assert.equal(receipt.checksum,checksum);
  const world=record.snapshot.state.preferences.worldV2,scene=world.scenes.find(s=>s.id===progress.scene);
  const token=scene.tokens.find(t=>t.id===tokenId);
  assert.deepEqual([token.x,token.y],progress.position);
  assert.equal(scene.tokens.length,progress.tokens);
  assert.equal(scene.lights.length,progress.lights);
  for(const h of meta.houses) {
    const expected=progress.houses[h.lot-1];
    assert.equal(!!scene.featureStates?.[h.doorId]?.open,expected.open);
    assert.equal(!!scene.featureStates?.[h.windowId]?.shuttered,expected.shuttered);
    assert.equal(scene.lights.find(l=>l.id===h.lightIds[0]).state,expected.light);
  }
  const folder=join(b.root,'data','worlds',progress.id),files={};
  for(const file of await readdir(folder,{withFileTypes:true}))if(file.isFile())
    files[file.name]=(await stat(join(folder,file.name))).size;
  return {ms,bytes:bytes.length,worldBytes:Buffer.byteLength(JSON.stringify(world)),
    revision:record.snapshot.revision,files};
}

async function lap(b,meta,route,label,mode) {
  const progress=await readProgress(b,meta);
  assert.deepEqual(progress.position,meta.spawn);
  const statsBefore=await readStats(b);
  const stop=observeNetwork(b,meta.rare.path),motion=[],doors=[],start=performance.now();
  async function move(points,table,check) {
    const m=await b.invoke(step,tokenId,points.map(point),table??null,check?point(check):null);
    assert.equal(m.details.mode,mode);
    assert.equal(m.details.failed,0);
    assert.equal(m.floorId,meta.floorId);
    assert.equal(m.observer,tokenId);
    assert.ok(Number.isFinite(m.costMeters));
    if(table) {
      assert.ok(m.details.mounted.includes(table));
      assert.ok(m.svgDecodeChecks>0);
      const {usedSize}=await b.send('Runtime.getHeapUsage');
      m.usedSize=usedSize;
    }
    motion.push(m);
  }
  for(const {house:h,approach,enter,exit,depart,table} of route.visits) {
    const wasOpen=progress.houses[h.lot-1].open;
    await move(approach);
    const legal=await b.invoke((a,id,to)=>a.movementFast.inspectTokenPath(id,[to]).valid,tokenId,point(h.inside));
    assert.equal(legal,wasOpen,'Closed door at lot '+h.lot);
    if(!wasOpen)doors.push(await setPortal(b,h.doorId,true));
    await move(enter,table,h.outside);
    await move(exit);
    if(!wasOpen)doors.push(await setPortal(b,h.doorId,false));
    await move(depart);
  }
  await move(route.back);
  const elapsedMs=performance.now()-start;
  await delay(250);
  const network=stop();
  const statsAfter=await readStats(b);
  assert.deepEqual(await readProgress(b,meta),progress);
  const backup=await save(b,progress,meta);
  await b.send('HeapProfiler.collectGarbage');
  const afterGC=await readStats(b);
  const indoors=motion.filter(m=>Object.hasOwn(m,'firstMountedMs'));
  assert.equal(indoors.length,20);
  const peak=key=>Math.max(...motion.map(m=>m.details[key]));
  const semantic=digest(motion.map(m=>[m.destination,m.floorId,m.camera,m.observer,m.costMeters,m.details.mounted,m.details.urls]));
  return {label,mode,elapsedMs,statsBefore,statsAfter,afterGC,backup,network,semantic,
    costMeters:motion.reduce((n,m)=>n+m.costMeters,0),prior:indoors.filter(m=>m.prior).length,
    decodeChecks:indoors.reduce((n,m)=>n+m.svgDecodeChecks,0),
    rooms:indoors.length,first:indoors[0],rare:indoors[10],motion,
    peak:{mounted:Math.max(...motion.map(m=>m.details.mounted.length)),active:peak('active'),warmed:peak('warmed'),
      indoorUsedSize:Math.max(...indoors.map(m=>m.usedSize))},
    summary:{...Object.fromEntries(['firstMountedMs','firstLegalExitMs','decodeReadyMs'].map(k=>[k,distribution(indoors.map(m=>m[k]))])),
      masks:distribution(indoors.map(m=>m.readyMs)),queries:distribution(motion.map(m=>m.queryMs)),
      moves:distribution(motion.map(m=>m.confirmationMs)),doors:distribution(doors.map(d=>d.confirmationMs))}};
}

async function execute(b,mode,meta,route,report,commit) {
  report.device=await device(b);
  report.issues=b.issues;
  report.loadMs=b.loadMs;
  assert.equal(b.map.fingerprint,meta.fingerprint);
  await placeActors(b,[meta.spawn],{id:'traveller',floorId:meta.floorId});
  await selectObserver(b,meta,mode);
  report.entry=await readStats(b);
  report.initialImages=await b.invoke((a,path)=>{
    const list=performance.getEntriesByType('resource').filter(e=>e.initiatorType==='img'||e.initiatorType==='image'
      ||e.name.endsWith(path));
    return {count:list.length,encodedBytes:list.reduce((n,e)=>n+e.transferSize,0),
      rareRequests:list.filter(e=>e.name.endsWith(path)).length};
  },meta.rare.path);
  const initial=await readProgress(b,meta);
  assert.equal(initial.houses.filter(h=>h.open).length,0);
  report.initialBackup=await save(b,initial,meta);
  async function travel(label){
    const record=await lap(b,meta,route,label,mode);
    report.laps.push(record);
    await commit(label,record);
    assert.deepEqual(record.network.failed,[]);
    assert.equal(record.network.pending,0);
  }
  await travel('first');
  await travel('again');
  const changed=await changeHouses(b,meta);
  report.changed=changed.houses.filter(h=>h.open);
  await travel('edited');
  // This browser belongs to withLocalGM, on a fresh temporary profile.
  // Cache eviction and a clean server restart form a distinct cold group.
  await b.send('Network.clearBrowserCache');
  report.restart=await b.restartHost();
  await selectObserver(b,meta,mode);
  assert.deepEqual(await readProgress(b,meta),changed);
  await travel('restarted');
  await travel('revisited');
  assert.deepEqual(b.issues,[]);
  const [repeated]=comparePolicies([report]).continuity;
  report.passed=repeated.sameFirst&&repeated.sameEdited;
}

export function comparePolicies(results) {
  const groups=results.map(r=>r.laps.map(l=>l.semantic));
  assert.ok(results.length&&results.every(r=>r.laps.length===5),'All five laps are required');
  const continuity=results.map(r=>({mode:r.mode,sameFirst:r.laps[0].semantic===r.laps[1].semantic,
    sameEdited:r.laps.slice(2).every(l=>l.semantic===r.laps[2].semantic)}));
  return {policies:results.map(r=>r.mode),continuity,
    equivalent:groups.length>1?groups.every(list=>list.every((value,n)=>groups[0][n]===value)):null};
}

function travelSummary(report) {
  return {mode:report.mode,headless:report.headless,loadMs:report.loadMs,restart:report.restart,
    initialImages:report.initialImages,initialWorldBytes:report.initialBackup.worldBytes,
    laps:report.laps.map(r=>({
      label:r.label,rooms:r.rooms,costMeters:r.costMeters,doorChanges:r.summary.doors.n,elapsedMs:r.elapsedMs,
      imageRequests:r.network.requests,imageBytes:r.network.encodedBytes,cacheHits:r.network.cacheHits,
      rareRequests:r.network.rareRequests,sync:r.network.websocketPayloadBytes,peak:r.peak,
      mountedP95:r.summary.firstMountedMs.p95,exitCheckP95:r.summary.firstLegalExitMs.p95,
      alreadyMounted:r.prior,decodeReadyP95:r.summary.decodeReadyMs.p95,maskP95:r.summary.masks.p95,
      moveConfirmP95:r.summary.moves.p95,doorConfirmP95:r.summary.doors.p95,
      worldBytes:r.backup.worldBytes,checkpointBytes:r.backup.bytes,checkpointMs:r.backup.ms,
      walBytes:r.backup.files['world.operations.ndjson']??0,
      heapAfterGC:r.afterGC.usedSize,liveNodes:r.afterGC.liveNodes,sceneChanges:r.afterGC.changes,
    }))};
}

export function probeTargets(map,house) {
  // The fixture's geometry rays are exact metre coordinates. All actual
  // walking, including the approach to the hole, uses valid cell centres.
  const grid=calibratedGrid(map);
  assert.equal(map.gridSnap,'cell');
  assert.ok(grid);
  const snap=where=>{
    const {x,y}=gridCenter(point(where),grid);
    return [x,y];
  };
  const [inside,outside]=house.breachPath.map(snap);
  const [windowOutside,windowInside]=house.windowPath.map(snap);
  return {inside,outside,windowOutside,windowInside};
}

// A separate fresh profile per policy keeps the distant counter cold before
// the first breach. The travelling party and its five saves stay untouched.
async function probe(b,mode,meta,map,report) {
  assert.equal(b.map.fingerprint,meta.fingerprint);
  const h=meta.houses.at(-1),table=meta.rare.featureId;
  const members=map.interiorDetails.filter(d=>d.zone===h.roofId).map(d=>d.id);
  const hall=members.find(id=>id.endsWith('-hall'));
  assert.ok(hall&&members.includes(table));
  const {inside,outside,windowOutside,windowInside}=probeTargets(map,h);
  const action=breach(meta,h.lot-1);
  report.device=await device(b);
  report.issues=b.issues;
  report.steps=[];
  const shutter=closed=>b.invoke(async(a,featureId,shuttered)=>{
    const sceneId=a.world.getActiveScene().id,start=performance.now();
    await a.world.performOperations([{type:'scene.window.shutter',payload:{sceneId,featureId,shuttered}}]);
    if(a.world.getActiveScene().featureStates[featureId].shuttered!==shuttered)throw Error('Shutter mismatch');
    const confirmed=performance.now();
    return {start,confirmed,confirmationMs:confirmed-start};
  },h.windowId,closed);
  const settle=async(name,action,goal={})=>{
    const stop=observeNetwork(b,meta.rare.path),start=performance.now();
    const detail=await action();
    const state=await b.invoke(async(a,{members,table,path,id,goal,confirmed})=>{
      const node=target=>a.map.getContainer().querySelector('[data-feature-id="'+target+'"]');
      const visible=target=>node(target)?.dataset.detail==='mounted'&&!!node(target)?.childElementCount;
      const wall=()=>goal.to&&a.movementFast.inspectTokenPath(id,[goal.to]).valid;
      const t0=performance.now();
      const frame=()=>new Promise(requestAnimationFrame);
      const delay=()=>performance.now()-(confirmed??t0);
      let interactiveMs,mountedMs;
      while(performance.now()-t0<4000) {
        if(interactiveMs===undefined&&(!goal.to||wall()===goal.pass))interactiveMs=delay();
        if(mountedMs===undefined&&(!goal.node||visible(goal.node)===goal.visible))mountedMs=delay();
        if(interactiveMs!==undefined&&mountedMs!==undefined)break;
        await frame();
      }
      await frame();await frame();
      const room=a.getSceneRenderDiagnostics().rooms;
      const matching=[...a.map.getContainer().querySelectorAll('svg image[href]')].filter(i=>i.href.baseVal.endsWith(path));
      await Promise.all(matching.map(i=>i.decode()));
      const token=a.tokens.get(id);
      return {position:[token.x,token.y],floorId:token.floorId,observer:a.vision.getSource(),pass:wall(),
        mounted:members.filter(visible).sort(),mode:room.mode,warmed:room.warmed,ready:room.ready,released:room.released,
        table:visible(table),rareActive:room.activeUrls.some(u=>u.endsWith(path)),
        rareWarmed:room.warmUrls.some(u=>u.endsWith(path)),rareDecodeChecks:matching.length,
        rareResources:performance.getEntriesByType('resource').filter(e=>e.name.endsWith(path)).map(e=>({
          duration:e.duration,transferSize:e.transferSize,encodedBodySize:e.encodedBodySize})),
        ...(goal.to&&{interactiveMs}),...(goal.node&&{mountedMs}),...(matching.length&&{decodedMs:delay()})};
    },{members,table,path:meta.rare.path,id:tokenId,goal,confirmed:detail?.confirmed});
    const elapsedMs=performance.now()-start;
    await delay(110);
    const network=stop();
    report.steps.push({name,elapsedMs,detail,state,network});
    assert.equal(state.mode,mode);
    assert.equal(state.observer,tokenId);
    assert.equal(state.floorId,meta.floorId);
    assert.deepEqual(network.failed,[]);
    assert.equal(network.pending,0);
    if(goal.to)assert.equal(state.pass,goal.pass,'Unexpected movement at '+name);
    if(goal.node)assert.equal(state.mounted.includes(goal.node),goal.visible,'Unexpected visibility at '+name);
  };
  const move=points=>b.invoke(step,tokenId,points.map(point),null,null);
  const wall=pass=>({to:point(inside),pass,node:table,visible:pass});
  const window=visible=>({to:point(windowInside),pass:false,node:hall,visible});
  await placeActors(b,[meta.spawn],{id:'traveller',floorId:meta.floorId});
  await selectObserver(b,meta,mode);
  await settle('street',()=>shutter(true),{node:table,visible:false});
  await settle('approach',()=>move([[outside[0],meta.spawn[1]],outside]),wall(false));
  await settle('breach',()=>editScene(b,action,'walk-hole'),wall(true));
  await settle('cross',()=>move([inside]),{node:table,visible:true});
  await settle('out',()=>move([outside]));
  await settle('repair',()=>editScene(b,{...action,mode:'repair'},'walk-repair'),wall(false));
  await settle('window-closed',()=>move([[outside[0],windowOutside[1]],windowOutside]),window(false));
  await settle('window-open',()=>shutter(false),window(true));
  await settle('door-closed',()=>move([h.outside]),{to:point(h.inside),pass:false});
  await settle('door-open',()=>setPortal(b,h.doorId,true),{to:point(h.inside),pass:true});
  await settle('enter',()=>move([h.inside]),{node:table,visible:true});
  await settle('leave',()=>move([h.outside,h.street,[meta.spawn[0],h.street[1]],meta.spawn]),{node:table,visible:false});
  report.semantic=digest(report.steps.map(({name,state:s})=>[name,s.position,s.floorId,s.pass,s.mounted]));
  assert.deepEqual(b.issues,[]);
  report.passed=true;
}

export async function runWalk({resources,fixtures,output,modes=policies,headless=false,probeOnly=false}) {
  assert.ok(resources&&fixtures&&output,'--resources DIR --fixtures DIR --output DIR [--headless]');
  assert.ok(modes.length>0&&modes.every(m=>policies.includes(m))&&new Set(modes).size===modes.length);
  const {meta,mapFile}=await inputMap(resources,fixtures,'city20');
  const archive=inspectMapArchive(await readFile(mapFile));
  assert.equal(archive.fingerprint,meta.fingerprint);
  const route=travelRoute(meta,archive.data);
  const base=resolve(output);
  await mkdir(base,{recursive:true});
  assert.deepEqual(await readdir(base),[],'Use a fresh output directory for the walk');
  const results=[],errors=[];
  const write=(file,obj)=>writeFile(join(base,file+'.json'),json(obj),{flag:'wx'});
  for(const mode of modes) {
    const report={mode,headless,kind:meta.kind,fingerprint:meta.fingerprint,zoom,
      path:route.path,laps:[],passed:false};
    try {
      await withLocalGM({resources,mapFile,mode,headless},b=>probeOnly?probe(b,mode,meta,archive.data,report):
        execute(b,mode,meta,route,report,async(label,record)=>{
        await write(mode+'-'+label,record);
        console.log(JSON.stringify({mode,label,elapsedMs:record.elapsedMs,requests:record.network.requests,
          bytes:record.network.encodedBytes,rooms:record.rooms,peak:record.peak,summary:record.summary}));
      }));
    } catch(error) {
      report.error=String(error.stack||error);
      report.passed=false;
      errors.push(error);
      console.error(mode,report.error);
    } finally {
      await write(mode,report);
    }
    results.push(report);
  }
  if(errors.length) {
    await write('comparison',{incomplete:true,failed:results.filter(r=>r.error).map(r=>r.mode)});
    throw new AggregateError(errors,'Travel failed, see each policy report');
  }
  const comparison=probeOnly?{probeOnly,policies:modes,continuity:[],
    equivalent:results.length>1?results.every(r=>r.semantic===results[0].semantic):null}:comparePolicies(results);
  if(!probeOnly)await write('summary',results.map(travelSummary));
  await write('comparison',comparison);
  assert.ok(comparison.continuity.every(g=>g.sameFirst&&g.sameEdited),'Repeated visits differ');
  assert.notEqual(comparison.equivalent,false,'Resource policies changed visible map contents');
  return comparison;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {values}=parseArgs({options:{resources:{type:'string'},fixtures:{type:'string'},output:{type:'string'},
    headless:{type:'boolean'},modes:{type:'string'},'probe-only':{type:'boolean'}}});
  const result=await runWalk({...values,modes:values.modes?.split(','),probeOnly:values['probe-only']});
  console.log(json(result));
}
