import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { withLocalGM, waitFor } from './p8-chrome.mjs';
import { withTrace, distribution } from './p8-frames.mjs';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { projectWorldOperationState, applyWorldOperations } from '../src/world/operations.js';
import { documentWritesToWorldOperations, worldOperationsToDocumentWrites } from '../src/documents/protocol.js';
import { previewEnvironment } from '../src/scene/environment-change.js';

const {values:options}=parseArgs({options:{resources:{type:'string'},fixtures:{type:'string'},
  output:{type:'string'},headless:{type:'boolean',default:false}}});
const {resources,fixtures,output,headless}=options;
assert.ok(resources && fixtures && output,'--resources DIR --fixtures DIR --output DIR [--headless]');
const city=join(fixtures,'city20');
const mapFile=join(city,'map.rpgmap');
const meta=JSON.parse(await readFile(join(city,'meta.json')));
const {data:mapPackage,fingerprint}=inspectMapArchive(await readFile(mapFile));
assert.equal(fingerprint,meta.fingerprint);
const ids=Array.from({length:9},(_,i)=>'p8-guard-'+(i+1));
const actor=ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'p8-guard'});
actor.system.health.max=25;
actor.system.runtime.health=ruleset.health.createRuntime({max:25,current:25});
const [x,y]=meta.rare.inside;
const report={fixture:fingerprint,mode:'prefetch',headless,windows:[]};
await mkdir(output,{recursive:true});

// Independent CPU sample of the host's validation and write path on exactly
// this pre-hit world. The live host's response time is measured separately.
function replay(world,operations) {
  const sceneId=world.activeSceneId;
  const state=projectWorldOperationState({preferences:{worldV2:world}});
  const t=performance.now();
  const wire=worldOperationsToDocumentWrites(operations,{sceneId,worldId:world.id});
  const normalized=documentWritesToWorldOperations(wire);
  const a=performance.now();
  const result=applyWorldOperations(state,normalized,{mapPackage,ruleset,source:{role:'gm'}});
  const b=performance.now();
  const hp=ids.map(id=>resolveTokenActor(result.state.preferences.worldV2,id,{ruleset}).actor.system.runtime.health.current);
  return {protocolMs:a-t,applyWorldOperationsMs:b-a,readBackMs:performance.now()-b,hp};
}

function fieldWrite(world,request,resolutionId) {
  const scene=world.scenes.find(s=>s.id===world.activeSceneId);
  const environment={mode:'field',version:5,...request};
  const {guard}=previewEnvironment(scene,mapPackage,environment,resolutionId,world);
  return {type:'scene.field',payload:{sceneId:scene.id,resolutionId,environment,guard}};
}

function network(b) {
  const requests=new Set();
  const events={images:0,rare:0,imageBytes:0,failures:0,sent:0,received:0};
  const off=b.on((method,p)=>{
    if(method==='Network.requestWillBeSent' && (p.type==='Image'||p.request.url.includes(meta.rare.path))) {
      requests.add(p.requestId);
      events.images++;
      if(p.request.url.includes(meta.rare.path)) events.rare++;
    }
    if(method==='Network.loadingFinished' && requests.delete(p.requestId)) events.imageBytes+=p.encodedDataLength;
    if(method==='Network.loadingFailed' && requests.delete(p.requestId)) events.failures++;
    if(method==='Network.webSocketFrameSent'||method==='Network.webSocketFrameReceived') {
      const {payloadData,opcode}=p.response;
      events[method.endsWith('Sent')?'sent':'received']+=Buffer.byteLength(payloadData,opcode===2?'base64':'utf8');
    }
  });
  return ()=>{off();return {...events,pending:requests.size};};
}

// Run in the temporary Chrome page. These counters observe only public JS
// APIs. A browser-internal decoder or driver allocation is not observable.
async function watch(a,{ids,count,field,rare}) {
  const map=a.map.getContainer(), node=map.querySelector('[data-feature-id="'+rare.featureId+'"]');
  const read=()=>{
    const d=a.getSceneRenderDiagnostics(),room=d.rooms,w=a.world.getActiveScene();
    return {center:a.map.getCenter(),zoom:a.map.getZoom(),floor:a.floors.getActiveFloorId(),roof:a.floors.getRoofMode(),
      observer:a.vision.getSource?.()||null,role:a.multiplayer.getStatus().session.role,
      lights:w.lights,lightMode:w.lighting,doors:w.featureStates,occlusion:w.occlusionShapes,
      detail:node?.getAttribute('data-detail'),children:node?.children.length,mode:room.mode,mounted:room.mounted,
      active:room.active,warmed:room.warmed,rareURL:[...room.activeUrls,...room.warmUrls].some(u=>u.endsWith(rare.path)),
      dom:map.querySelectorAll('[data-detail=mounted]').length};
  };
  const counters={decode:0,bitmap:0,upload:0,mounted:0,effects:0,images:0,href:0};
  const undo=[];
  const instrument=(object,key,name)=>{
    const fn=object?.[key];
    if(typeof fn!=='function')return;
    object[key]=function(...args){counters[name]++;return Reflect.apply(fn,this,args);};
    undo.push(()=>{object[key]=fn;});
  };
  const effects='.scene-fields,.rpgmap-combat-effects,.scene-terrain-rims,[data-field-id],.scene-crater,.scene-roof-breach-rim,.scene-slab-breach-rim';
  const observe=records=>{
    for(const r of records) {
      if(r.attributeName==='data-detail'&&r.oldValue!=='mounted')counters.mounted++;
      if(r.attributeName==='href' && r.target.matches('image'))counters.href++;
      for(const n of r.addedNodes) if(n.nodeType===1) {
        const count=s=>Number(n.matches(s))+n.querySelectorAll(s).length;
        counters.effects+=count(effects);
        counters.images+=count('img,image');
        counters.mounted+=count('[data-detail=mounted]');
      }
    }
  };
  const monitor=new MutationObserver(observe);
  const frames=[];
  let frame;
  const tick=t=>{frames.push([t,performance.now()]);frame=requestAnimationFrame(tick);};
  const hp=()=>ids.map(id=>a.health.resolveToken(id).current);
  const before=read(),prior=hp();
  a.diagnostics.reset();
  try {
    instrument(HTMLImageElement.prototype,'decode','decode');
    instrument(SVGImageElement.prototype,'decode','decode');
    instrument(window,'createImageBitmap','bitmap');
    for(const gl of [window.WebGLRenderingContext,window.WebGL2RenderingContext])
      for(const method of ['texImage2D','texSubImage2D','texImage3D','texSubImage3D','compressedTexImage2D','compressedTexSubImage2D'])
        instrument(gl?.prototype,method,'upload');
    monitor.observe(map,{childList:true,subtree:true,attributeOldValue:true,attributeFilter:['data-detail','href']});
    frame=requestAnimationFrame(tick);
    await new Promise(resolve=>setTimeout(resolve,100));
    const targets=ids.slice(0,count);
    const start=performance.now();
    for(const id of targets)a.health.resolveToken(id);
    const query=performance.now();
    let applied;
    if (field) await a.world.performOperations([field],{source:'p8:advance'});
    else if (targets.length) applied=(await a.health.applyDamageToTokenIds(targets,{amount:5,type:'fire'})).map(r=>r.applied);
    const end=performance.now();
    await new Promise(resolve=>setTimeout(resolve,Math.max(400,900-(end-start))));
    const after=read(),actual=hp();
    observe(monitor.takeRecords());
    return {before,after,prior,actual,counters,applied,queryMs:query-start,writeMs:end-query,frames,
      metrics:a.diagnostics.snapshot().metrics};
  } finally {
    cancelAnimationFrame(frame);monitor.disconnect();
    for(const restore of undo.reverse())restore();
  }
}

async function measure(b,cache,kind,count,expected) {
  const world=await b.invoke(a=>a.world.get());
  const field=kind==='round'?fieldWrite(world,{action:'advance'},'env-p8-advance-'+cache):null;
  const operations=field?[field]:ids.slice(0,count).map(tokenId=>({type:'actor.runtime.perform',
    payload:{sceneId:world.activeSceneId,tokenId,operation:{type:'health.damage',amount:5,damageType:'fire'}}}));
  const authority=operations.length?replay(world,operations):null;
  const {value,trace}=await withTrace(b,async()=>{
    const stop=network(b);
    try {
      const record=await b.invoke(watch,{ids,count,field,rare:meta.rare});
      return {...record,network:stop()};
    } catch(error) { stop();throw error; }
  });
  const {frames,...sample}=value;
  const row={cache,kind,count,authority,...sample,trace,
    rafMs:distribution(frames.slice(1).map(([t],i)=>t-frames[i][0])),
    callbackMs:distribution(frames.slice(1).map(([,t],i)=>t-frames[i][1]))};
  for (const key of ['before','after']) {
    const {lights,lightMode,doors,occlusion,...view}=row[key];
    const stable=createHash('sha256').update(JSON.stringify([lights,lightMode,doors,occlusion])).digest('hex');
    row[key]={...view,lightCount:lights?.length||0,lightingAndOcclusion:stable};
  }
  report.windows.push(row);
  assert.deepEqual(row.prior,expected);
  for(let i=0;i<count;i++)expected[i]-=field?2:5;
  assert.deepEqual(row.actual,expected);
  if(authority)assert.deepEqual(authority.hp,expected);
  if(count && !field)assert.deepEqual(row.applied,Array(count).fill(5));
  assert.equal(row.before.mode,'prefetch');
  assert.equal(row.before.detail,'deferred');assert.equal(row.before.children,0);
  assert.equal(row.before.rareURL,false);assert.equal(row.before.role,'gm');
  assert.deepEqual(row.after,row.before,'view changed during '+kind);
  assert.equal(row.network.rare,0);
  for(const key of ['images','imageBytes','failures','pending'])assert.equal(row.network[key],0,key);
  for(const [key,value] of Object.entries(row.counters))assert.equal(value,0,key);
  console.log(cache,kind,row.actual,'sync bytes',row.network.sent,row.network.received);
}

async function visit(b,expected) {
  await b.invoke(a=>a.floors.setRoofMode('reveal-interior'));
  await b.view(meta.rare.inside,6);
  const result=await b.invoke(async(a,{rare,ids})=>{
    const node=a.map.getContainer().querySelector('[data-feature-id="'+rare.featureId+'"]');
    const assets=Array.from(a.map.getContainer().querySelectorAll('svg image')).filter(n=>n.getAttribute('href')?.endsWith(rare.path));
    await Promise.all(assets.map(n=>n.decode()));
    return {detail:node?.getAttribute('data-detail'),decoded:assets.length,
      requests:performance.getEntriesByType('resource').filter(r=>r.name.endsWith(rare.path)).length,
      hp:ids.map(id=>a.health.resolveToken(id).current)};
  },{rare:meta.rare,ids});
  assert.equal(result.detail,'mounted');assert.ok(result.decoded && result.requests);
  assert.deepEqual(result.hp,expected);
  return result;
}

async function run(b){
  report.chrome=b.version;
  report.viewport=await b.invoke(()=>({width:innerWidth,height:innerHeight}));
  report.issues=b.issues;
  await b.view(meta.street[0],6);
  await b.invoke(async(a,{ids,actor,x,y,floorId})=>{
    await a.world.performOperations([{type:'actor.upsert',payload:{actor}}],{source:'p8:setup'});
    for(const [i,id] of ids.entries()){
      const token=await a.tokens.create({id,actorId:actor.id,actorLink:false,floorId,
        x:x+1.5*(i%3-1),y:y-1.5*Math.floor(i/3),diameterMeters:1,elevationMeters:0});
      if(!token||a.tokens.get(id).actorLink!==false)throw Error('Missing independent guard '+id);
    }
  },{ids,actor,x,y,floorId:meta.floorId});
  const expected=Array(9).fill(25);
  for(const cache of ['cold','warm']){
    if(cache==='warm')report.warm=await visit(b,expected);
    await b.invoke(a=>a.floors.setRoofMode('auto'));
    await b.view(meta.street[0],6);
    await waitFor(()=>b.invoke(a=>{const d=a.getSceneRenderDiagnostics().rooms;return d.warmed>0&&d.ready===d.warmed;}),'street prefetch');
    if(cache==='cold') {
      const count=await b.invoke((a,path)=>performance.getEntriesByType('resource').filter(e=>e.name.endsWith(path)).length,meta.rare.path);
      assert.equal(count,0,'room already fetched before cold sample');
    }
    await measure(b,cache,'idle',0,expected);
    await measure(b,cache,'single',1,expected);
    await measure(b,cache,'batch',8,expected);
    const field=fieldWrite(await b.invoke(a=>a.world.get()),{shape:'polygon',origin:{x:x-3,y:y-4},
      floorId:meta.floorId,points:[[x-3,y-4],[x+3,y-4],[x+3,y+.75],[x-3,y+.75]],
      config:{kind:'fire',consequence:'damage',amount:2,when:['stay'],duration:'rounds',rounds:1}},
      'env-p8-fire-'+cache);
    await b.invoke((a,op)=>a.world.performOperations([op],{source:'p8:field'}).then(()=>true),field);
    await measure(b,cache,'round',9,expected);
  }
  await b.enter();
  report.reconnected=await visit(b,expected);
  report.restart=await b.restartHost();
  report.persisted=await visit(b,expected);
  assert.equal(b.issues.length,0,JSON.stringify(b.issues));
  report.pass=true;
}

try {
  await withLocalGM({resources,mapFile,mode:'prefetch',headless},run);
} catch(error) {
  report.error=String(error.stack||error);
  throw error;
} finally {
  await writeFile(join(output,'p8-npc.json'),JSON.stringify(report,null,2)+'\n');
}
