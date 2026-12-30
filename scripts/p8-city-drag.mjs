// Replay the P8 city100 campaign from a copy. A selected token switches the
// vision source, so invoking moveTokenPath alone does not exercise this path.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { benchmarkBuildInfo } from './lan-benchmark-support.mjs';
import { device, readStats, waitImages } from './p8-cases.mjs';
import { waitFor, withLocalGM } from './p8-chrome.mjs';
import { distribution, presentedAfter, withTrace } from './p8-frames.mjs';

const {values:opts}=parseArgs({options:{
  resources:{type:'string'},sample:{type:'string'},output:{type:'string'},
  moves:{type:'string',default:'22'},start:{type:'string',default:'ready'},
  headless:{type:'boolean'},trace:{type:'boolean'},restart:{type:'boolean'}
}});
const {resources,sample,output,headless=false}=opts, moves=Number(opts.moves);
assert.ok(resources&&sample&&output&&Number.isInteger(moves)&&moves>=2&&moves<=60
  &&['ready','immediate','idle'].includes(opts.start),
  'node scripts/p8-city-drag.mjs --resources DIR --sample P8_DATA --output NEW_DIR [--moves 22] [--start ready|immediate|idle] [--headless] [--trace] [--restart]');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const sampleData=await realpath(sample);
const catalog=JSON.parse(await readFile(path.join(sampleData,'config','catalog.json'),'utf8'));
assert.match(catalog.activeWorldId,/^world-[a-z0-9-]+$/i);
assert.equal(catalog.worlds.length,1);
assert.equal(catalog.worlds[0].name,'P8 本机回归','Only use the isolated P8 benchmark fixture');
const origin=path.join(sampleData,'worlds',catalog.activeWorldId);
const fingerprint=async()=>Promise.all(['world.json','world.operations.ndjson'].map(async f=>sha(await readFile(path.join(origin,f)))));
const before=await fingerprint();
const {metadata,fileHashes}=await benchmarkBuildInfo('.',resources);
const build={version:metadata.version,sourceCommit:metadata.commit,dirty:metadata.sourceDirty,
  code:sha(JSON.stringify(fileHashes))};
// Require an existing output parent so symlinked ancestors can be checked
// before writing anything. The run directory itself must always be new.
const parent=await realpath(path.dirname(path.resolve(output)));
const dir=path.join(parent,path.basename(path.resolve(output)));
const relative=path.relative(sampleData,dir);
assert.ok(relative.startsWith('..'+path.sep)||path.isAbsolute(relative),'Keep results outside the saved fixture');
await mkdir(dir);
const save=(name,data)=>writeFile(path.join(dir,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const fmt=n=>Number(n.toFixed(2));

async function snapshot(b){
  const state=await b.invoke(a=>{
    const scene=a.world.getActiveScene(),token=a.tokens.get('p8-0');
    return {worldId:a.world.get().id,sceneId:scene.id,map:a.mapPackage.id,revision:a.multiplayer.getStatus().revision,
      events:scene.sceneEvents,lights:scene.lights,fields:scene.fields,doors:scene.featureStates,
      token:[token.id,token.x,token.y,token.floorId]};
  });
  for(const key of ['events','lights','fields','doors'])state[key]=sha(JSON.stringify(state[key]||[]));
  return state;
}

// Browser callbacks and CDP WebSocket timestamps use different time origins.
async function observe(b){
  await b.send('Performance.enable',{timeDomain:'timeTicks'});
  const before=await b.evaluate('performance.now()');
  const m=Object.fromEntries((await b.send('Performance.getMetrics')).metrics.map(x=>[x.name,x.value*1000]));
  assert.ok(m.Timestamp-m.NavigationStart>=before-.5&&m.Timestamp-m.NavigationStart<=await b.evaluate('performance.now()')+.5);
  const packets=[];
  const off=b.on((method,data)=>{
    if(!/^Network\.webSocketFrame(Sent|Received)$/.test(method)||data.response.opcode!==1)return;
    const raw=data.response.payloadData;
    if(!raw.includes('document.batch'))return;
    const {type,operationId,revision}=JSON.parse(raw);
    if(['document.batch','document.batch.ack','document.batch.committed'].includes(type)){
      packets.push({type,operationId,revision,at:data.timestamp*1000-m.NavigationStart});
    }
  });
  await b.invoke(a=>{
    const log=window.__cityDrag={steps:[],blurred:false};
    const focus=()=>{if(document.hidden||!document.hasFocus())log.blurred=true;};
    focus();
    window.addEventListener('blur',()=>{log.blurred=true});
    document.addEventListener('visibilitychange',focus);
    window.addEventListener('pointerdown',e=>{
      log.steps.push({down:performance.now(),id:e.target.closest('[data-token-id]')?.dataset.tokenId,
        trusted:e.isTrusted,inputs:[],previews:[],positions:[],commits:0});
    },true);
    window.addEventListener('pointermove',e=>{
      const s=log.steps.at(-1);
      if(!s||s.up||!e.buttons)return;
      s.inputs.push(performance.now());s.trusted&&=e.isTrusted;
    },true);
    // Observe only the small route pane, without reading layout or wrapping
    // application functions. Pointer events may be coalesced before a frame.
    new MutationObserver(records=>{
      const s=log.steps.at(-1);
      if(!s||s.up)return;
      if(records.some(r=>[...r.addedNodes].some(n=>n.matches?.('.token-route-preview'))))
        s.previews.push(performance.now());
    }).observe(a.map.getPane('movementPreviewPane'),{childList:true,subtree:true});
    window.addEventListener('pointerup',e=>{
      const s=log.steps.at(-1);
      s.up=performance.now();s.dispatch=s.up-e.timeStamp;s.trusted&&=e.isTrusted;
    },true);
    a.on('movement:committed',e=>{
      const step=log.steps.at(-1);step.commit=performance.now();step.commits++;
      const op=e.detail.results.find(r=>r.action==='token.movePath');
      step.cost=op?.motion?.find(m=>m.tokenId==='p8-0')?.costMeters;
    });
    for(const type of ['token:visual-position','token:visual-move-end'])a.on(type,e=>{
      const at=performance.now(),v=e.detail,step=log.steps.at(-1);
      if(!step||v.tokenId!=='p8-0'||v.predicted)return;
      if(type==='token:visual-position')step.positions.push({at,x:v.point.x,y:v.point.y});
      else step.end=at;
    });
  });
  return {packets,off};
}

async function drag(b,index){
  const dest=index%2?18:21;
  const {x,y,tx,ty}=await b.invoke((a,dest)=>{
    const root=a.map.getContainer(),r=root.getBoundingClientRect();
    const box=root.querySelector('.rpg-token-v2-core[data-token-id="p8-0"]').getBoundingClientRect();
    const x=box.left+box.width/2,y=box.top+box.height/2;
    if(document.elementFromPoint(x,y)?.closest('[data-token-id]')?.dataset.tokenId!=='p8-0')throw Error('Token obscured');
    const p=a.map.latLngToContainerPoint({lng:dest,lat:a.mapPackage.height-19.3});
    return {x,y,tx:r.x+p.x,ty:r.y+p.y};
  },dest);
  await b.mouse('mouseMoved',x,y);
  await b.mouse('mousePressed',x,y,{button:'left',buttons:1,clickCount:1});
  for(let i=1;i<=4;i++){
    await b.mouse('mouseMoved',x+(tx-x)*i/4,y+(ty-y)*i/4,{button:'left',buttons:1});
    await delay(45);
  }
  await b.mouse('mouseReleased',tx,ty,{button:'left',buttons:0,clickCount:1});
  await delay(300);
  await waitFor(()=>b.evaluate('window.__cityDrag.steps['+index+']?.end'),'animation '+(index+1),5000);
  await delay(220);
  const result=await b.invoke(a=>{
    const token=a.tokens.get('p8-0');
    return [token.x,token.y,token.floorId,a.vision.getSource(),a.selection.getPrimaryTokenId()];
  });
  assert.deepEqual(result,[dest,19.3,'L4-1','p8-0','p8-0']);
}

function measurements(steps,packets,trace){
  assert.equal(steps.length,moves);assert.equal(packets.length,3*moves);
  return steps.map((step,i)=>{
    const {id,trusted,down,up,inputs,previews,dispatch,commit,commits,cost,positions,end}=step;
    assert.ok(id==='p8-0'&&trusted&&commits===1&&cost===3&&down<up&&commit>=up&&end>=commit);
    assert.ok(inputs.length&&previews.length,'Expected drag input and a route preview before release');
    const batch=packets.slice(i*3,i*3+3);
    assert.deepEqual(batch.map(v=>v.type),['document.batch','document.batch.ack','document.batch.committed']);
    assert.ok(batch[0].operationId&&batch.every(v=>v.operationId===batch[0].operationId));
    assert.equal(batch[1].revision,batch[2].revision);
    // City100 has a revision-100 snapshot plus three retained log entries.
    assert.equal(batch[2].revision,104+i);
    const [send,ack,patch]=batch.map(v=>v.at-up);
    const from=i%2?21:18;
    // Keep the historical threshold and separately record one whole CSS
    // pixel of motion at zoom 5 (Leaflet Simple CRS, 32 pixels per unit).
    const distance=p=>Math.hypot(p.x-from,p.y-19.3);
    const first=positions.find(p=>distance(p)>.01);
    const pixel=positions.find(p=>distance(p)*32>=1);
    assert.ok(first&&pixel&&first.at>=up&&first.at<=pixel.at&&pixel.at<=end);
    assert.equal(positions.at(-1).x,i%2?18:21);
    assert.equal(positions.at(-1).y,19.3);
    const presented=trace?.reliable?presentedAfter(trace,pixel.at):null;
    return {step:i+1,drag:fmt(up-down),inputs:inputs.length,previews:previews.length,preview:fmt(previews[0]-down),
      dispatch:fmt(dispatch),send:fmt(send),ack:fmt(ack),
      patch:fmt(patch),ui:fmt(commit-up-patch),commit:fmt(commit-up),afterCommit:fmt(first.at-commit),
      firstMove:fmt(first.at-up),firstPixel:fmt(pixel.at-up),end:fmt(end-up),motionEvents:positions.length,
      ...(presented==null?{}:{presented:fmt(presented-up)})};
  });
}

try{
  await withLocalGM({resources,sampleData,headless},async b=>{
    const connected=performance.now(),immediate=opts.start==='immediate';
    let hardware=immediate?null:await device(b);
    await b.view([18,19.3],5);
    await b.invoke(a=>{
      a.floors.setActiveFloor(a.floors.getActiveFloorId(),true);
      a.floors.setRoofMode('reveal-interior');
      const input=document.querySelector('input[name="fieldMotion"]');if(input.checked)input.click();
      a.setTool('pan');
    });
    if(!immediate){await waitImages(b);await delay(opts.start==='idle'?3500:420);}
    const stats=await readStats(b),state=await snapshot(b);
    assert.equal(state.map,'editor-p8-city100');assert.equal(state.worldId,catalog.activeWorldId);
    assert.equal(state.revision,103);
    assert.deepEqual(state.token,['p8-0',18,19.3,'L4-1']);
    assert.deepEqual([stats.zoom,stats.floor,stats.roof],[5,'L4-1','reveal-interior']);
    assert.deepEqual([stats.observer,stats.changes,stats.tokens,stats.areas,stats.lights],[null,100,1,1,268]);
    assert.equal(await b.invoke(a=>a.selection.getPrimaryTokenId()??null),null);
    const {packets,off}=await observe(b);
    const preparationMs=performance.now()-connected;
    const run=async()=>{for(let i=0;i<moves;i++)await drag(b,i)};
    try{
      let trace;
      if(opts.trace)({trace}=await withTrace(b,run));
      else await run();
      const {steps,blurred}=await b.evaluate('window.__cityDrag');
      await save('events.json',{steps,packets,blurred,trace});
      const parts=measurements(steps,packets,trace);
      assert.ok(headless||!blurred,'Focus lost during foreground drag');
      hardware??=await device(b);
      assert.ok(!hardware.reduceMotion,'Animation measurements need motion enabled');
      const finalState=await snapshot(b);
      assert.deepEqual(finalState,{...state,revision:state.revision+moves,
        token:['p8-0',moves%2?21:18,19.3,'L4-1']});
      if(opts.restart){
        await b.restartHost();await delay(450);
        assert.deepEqual(await snapshot(b),finalState);
      }
      assert.deepEqual(b.issues,[]);
      const warm=Object.fromEntries(Object.keys(parts[0]).filter(k=>k!=='step').map(k=>[k,distribution(parts.slice(1).map(s=>s[k]))]));
      await save('result.json',{build,before,state,finalState,stats,hardware,start:opts.start,preparationMs,loadMs:b.loadMs,startupMs:b.startupMs,
        focused:!blurred,restarted:!!opts.restart,traced:!!opts.trace,traceReliable:trace?.reliable,parts,warm});
      console.log({first:parts[0],warmP50:warm.firstMove.p50,warmP95:warm.firstMove.p95,updates:warm.motionEvents.p50});
    }catch(error){
      await save('failure.json',{error:String(error),packets,log:await b.evaluate('window.__cityDrag').catch(()=>null),issues:b.issues});
      throw error;
    }finally{off()}
  });
}finally{assert.deepEqual(await fingerprint(),before,'Source campaign changed during test')}
