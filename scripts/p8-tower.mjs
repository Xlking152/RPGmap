import assert from 'node:assert/strict';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { withLocalGM,waitFor } from './p8-chrome.mjs';
import { withTrace,distribution,presentedAfter } from './p8-frames.mjs';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { deriveSceneState } from '../src/engine/state.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';

const {values:options}=parseArgs({options:{resources:{type:'string'},fixtures:{type:'string'},
  output:{type:'string'},headless:{type:'boolean',default:false},labels:{type:'boolean',default:false},
  rounds:{type:'string',default:'1'}}});
const {resources,fixtures,output,headless,labels}=options,rounds=Number(options.rounds);
assert.ok(resources&&fixtures&&output&&Number.isInteger(rounds)&&rounds>=1&&rounds<=3,
  '--resources DIR --fixtures DIR --output DIR [--headless] [--labels] [--rounds 1..3]');
const root=join(fixtures,'towers'),mapFile=join(root,'map.rpgmap');
const meta=JSON.parse(await readFile(join(root,'meta.json')));
const {data:mapPackage,fingerprint}=inspectMapArchive(await readFile(mapFile));
assert.equal(fingerprint,meta.fingerprint);
assert.equal(meta.floors.length,20);
const [west,east]=meta.towers;
const levels=meta.floors.map((id,n)=>{
  const floor=mapPackage.floors.find(f=>f.id===id);
  const prefix=n?'f'+String(n+1).padStart(2,'0')+'-':'';
  return {id,label:floor.label,gate:prefix+'gate',hall:prefix+'hall',height:floor.baseElevationMeters};
});
const report={fingerprint,headless,rounds,labels,sessions:[],checks:[],errors:[]};
const first=levels[0],last=levels.at(-1),rail='.rpgmap-floor-controls .rpgmap-floor-pill';
const up=Array(19).fill(-100),down=Array(19).fill(100);
const series=[...up,...down,...up,...down,-100,-100,100,100];
await mkdir(output,{recursive:true});

async function jump(b,id){
  // Exercise the actual select and change handler without a native OS popup.
  const result=await b.invoke((a,selector,id)=>{
    const bar=document.querySelector(selector);
    bar.querySelector('[aria-current=true]').click();
    const jump=bar.querySelector('select');
    if(jump.hidden)throw Error('floor selector unavailable');
    jump.value=id;
    jump.dispatchEvent(new Event('change',{bubbles:true}));
    return {active:a.floors.getActiveFloorId(),button:bar.querySelector('[aria-current=true]').dataset.floorId};
  },rail,id);
  assert.deepEqual(result,{active:id,button:id});
}

function monitor(a,selector,levels,labels) {
  const bar=document.querySelector(selector);
  const rect=bar.getBoundingClientRect();
  const input=[],rows=[],pending=[];
  let target=levels.findIndex(f=>f.id===a.floors.getActiveFloorId());
  if(target!==0)throw Error('Wheel test must start on 1F');
  const receive=e=>{
    target-=Math.sign(e.deltaY);
    input.push({at:e.timeStamp,received:performance.now(),trusted:e.isTrusted,delta:e.deltaY,expected:levels[target]?.id});
  };
  bar.addEventListener('wheel',receive,{capture:true,passive:true});
  const map=a.map.getContainer();
  const off=a.on('floor:change',()=>{
    const signal=performance.now();
    const i=input.length-1;
    queueMicrotask(()=>{
      const id=a.floors.getActiveFloorId(),level=levels.find(f=>f.id===id);
      const button=bar.querySelector('[aria-current=true]');
      const label=button?.dataset.floorId===id && button.textContent===level?.label;
      const row={i,signal,id,label,feedback:performance.now()};
      rows.push(row);
      // Keep the full probe as a separate run. Testing hit boxes forces layout,
      // and probing two collisions also runs on the pre-paint critical path.
      if(labels){
        requestAnimationFrame(t=>{row.raf=t;row.callback=performance.now();});
        return;
      }
      const hall=map.querySelector('[data-feature-id="'+level?.hall+'"]');
      const gate=map.querySelector('[data-feature-control-id="'+level?.gate+'"]');
      const r=gate?.getBoundingClientRect();
      row.hit=!!(r?.width && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('[data-feature-control-id]')===gate
        && gate.getAttribute('aria-disabled')==='false' && gate.dataset.controlState==='closed');
      row.detail=hall?.dataset.detail;
      const start=performance.now();
      const place=y=>a.inspectTokenPlacement(null,{x:12.75,y},
        {elevationMeters:level?.height,diameterMeters:1}).valid;
      row.collision=!place(13.5) && place(11.25);
      row.collisionMs=performance.now()-start;
      const d=a.getSceneRenderDiagnostics();
      row.renderMs=d.lastRenderMs;
      const urls=new Set(d.rooms.activeUrls);
      const images=Array.from(map.querySelectorAll('svg image')).filter(n=>urls.has(n.getAttribute('href')));
      row.assets=urls.size;
      row.mounted=d.rooms.mounted;
      row.dom=performance.now();
      requestAnimationFrame(t=>{row.raf=t;row.callback=performance.now();});
      const ready=Promise.all(images.map(n=>n.decode())).then(()=>{
        row.decoded=new Set(images.map(n=>n.getAttribute('href'))).size;
        if(a.floors.getActiveFloorId()===id && rows.at(-1)===row)row.ready=performance.now();
        else row.superseded=true;
      },error=>{row.decodeError=error.name;});
      pending.push(ready);
    });
  });
  a.diagnostics.reset();
  window.__p8Floors=async()=>{
    off();bar.removeEventListener('wheel',receive,true);
    // Chrome can leave SVGImageElement.decode() pending when a subsequent
    // floor detaches that image. Preserve all samples, including timeouts.
    // No unconfirmed result can supply readiness or pass a terminal target.
    if(pending.length){
      let timer;
      await Promise.race([Promise.all(pending),new Promise(resolve=>{timer=setTimeout(resolve,2500);})]);
      clearTimeout(timer);
      for(const row of rows)if(!row.ready&&!row.superseded&&!row.decodeError)row.decodeError='timeout';
    }
    return {input,rows,final:a.floors.getActiveFloorId(),metrics:a.diagnostics.snapshot().metrics};
  };
  return [rect.right-15,rect.y+rect.height/2];
}

function analyze({input,rows,final,metrics},trace,sequence,pauseMs){
  const byIndex=new Map(rows.map(r=>[r.i,r]));
  const errors=[];
  if(input.length!==sequence.length)errors.push('received '+input.length+'/'+sequence.length+' wheel events');
  if(input.some((p,i)=>!p.trusted||p.delta!==sequence[i]))errors.push('untrusted or merged wheel deltas');
  if(input.at(-1)?.expected!==final)errors.push('final floor mismatch');
  if(rows.length!==byIndex.size||!byIndex.has(input.length-1))errors.push('duplicate or missing final render');
  let superseded=0;
  for(const [index,row] of rows.entries()){
    const e=input[row.i];
    if(!e||!row.label||e.expected!==row.id)errors.push('invalid floor at '+row.i+' '+row.id);
    if(!e)continue;
    if(!labels&&(!row.hit||!row.collision||row.detail!=='mounted'))
      errors.push('invalid collision, click or detail at '+row.i+' '+row.id);
    if(!labels&&(row.decodeError||row.superseded||!row.ready||!row.assets||row.decoded!==row.assets)){
      if(pauseMs||index===rows.length-1||!rows[index+1])errors.push('target layer not ready at '+row.i);
      else superseded++;
    }
    const next=rows[index+1];
    const t=presentedAfter(trace,row.feedback);
    const frame=trace.frames.find(f=>f.end===t);
    // If a later floor overwrote the label before Commit, the old one was
    // never presented. Do not award the later frame to both floor changes.
    const observed=t!=null&&(!next||frame.commit<next.feedback);
    const visible=trace.reliable && observed;
    row.dispatchMs=e.received-e.at;
    row.feedbackMs=row.feedback-e.at;
    row.callbackMs=row.callback==null?null:row.callback-e.at;
    row.readyMs=row.ready==null?null:row.ready-e.at;
    row.visibleMs=visible?t-e.at:null;
    row.probeMs=labels?null:row.dom-row.feedback;
    row.commitMs=visible?frame.commit-row.feedback:null;
    row.commitToEndMs=visible?t-frame.commit:null;
    row.interactiveMs=visible&&row.ready&&row.hit&&row.collision?Math.max(row.ready,t)-e.at:null;
  }
  const values=key=>distribution(rows.map(r=>r[key]));
  const visible=values('visibleMs'),interactive=values('interactiveMs');
  const labelsComplete=trace.reliable && visible.n===input.length && !errors.length;
  const shared={input,rows,metrics,errors,final,trace,laterTargetSuperseded:input.length-rows.length,
    spacing:distribution(input.slice(1).map((e,i)=>e.at-input[i].at)),
    dispatch:values('dispatchMs'),domFeedback:values('feedbackMs'),callback:values('callbackMs'),
    feedbackToCommit:values('commitMs'),commitToEnd:values('commitToEndMs'),
    visible,labelsComplete,feedbackWithinBudget:labelsComplete&&visible.p95<=33.4};
  const received=(set,name)=>distribution(set.map(row=>row?.[name]==null?null:row[name]-row.dispatchMs));
  const listener={visible:received(rows,'visibleMs'),domFeedback:received(rows,'feedbackMs')};
  if(labels)return {...shared,listener};
  // A continuous burst can overtake texture work on an intermediate floor.
  // Preserve those misses above. Separately check the user's final target
  // at the end of the burst, and every target when an explicit pause is used.
  const targets=pauseMs
    ? input.map((_,i)=>byIndex.get(i)) : [byIndex.get(input.length-1)];
  const terminal=distribution(targets.map(row=>row?.interactiveMs));
  const complete=labelsComplete && interactive.n===input.length;
  return {...shared,superseded,probe:values('probeMs'),decodeTimeouts:rows.filter(r=>r.decodeError==='timeout').length,
    listener:{...listener,interactive:received(rows,'interactiveMs'),
      domReady:received(rows,'readyMs'),terminal:received(targets,'interactiveMs')},
    terminal,terminalTargets:targets.length,terminalWithinBudget:trace.reliable && !errors.length &&
      terminal.n===targets.length && terminal.p95<=100,
    render:values('renderMs'),collision:values('collisionMs'),domReady:values('readyMs'),
    interactive,complete,readyWithinBudget:complete&&interactive.p95<=100};
}

async function wheel(b,name,sequence,pauseMs,round){
  await jump(b,first.id);
  await delay(220);
  const {value,trace}=await withTrace(b,async()=>{
    const [x,y]=await b.invoke(monitor,rail,levels,labels);
    for(const deltaY of sequence){
      await b.mouse('mouseWheel',x,y,{deltaX:0,deltaY});
      if(pauseMs)await delay(pauseMs);
    }
    await delay(350);
    return b.evaluate('window.__p8Floors()');
  });
  const sample={name,round,pauseMs,...analyze(value,trace,sequence,pauseMs)};
  report.sessions.push(sample);
  console.log(name,round,'events',sample.input.length,'rendered',sample.rows.length,'P95',JSON.stringify({
    dom:sample.domFeedback.p95,ready:sample.domReady?.p95,visible:sample.visible.p95,interactive:sample.interactive?.p95}));
  if(sample.errors.length)report.errors.push(...sample.errors.map(s=>name+' '+s));
}

async function trip(b,tower,index) {
  await b.view([tower.door[0],10.5],5);
  const tokenId='p8-scout';
  await jump(b,first.id);
  const blocked=await b.invoke((a,{tokenId,route})=>a.movementFast.inspectTokenPath(tokenId,
    route.slice(1).map(([x,y])=>({x,y}))).valid,{tokenId,route:tower.route});
  assert.equal(blocked,false,'closed gate should stop this path');
  for(const [id,gate] of [[last.id,tower.topDoorId],[first.id,tower.doorId]]){
    await jump(b,id);
    await b.hit('[data-feature-control-id="'+gate+'"]');
    await waitFor(()=>b.invoke((a,gate)=>{
      const control=document.querySelector('[data-feature-control-id="'+gate+'"]');
      return a.world.getActiveScene().featureStates?.[gate]?.open && control?.dataset.controlState==='open';
    },gate),'active layer door '+gate);
  }
  const routes=await b.invoke(async(a,{tokenId,route})=>{
    const checks=[];
    for(const path of [route,[...route].reverse()]){
      const points=path.slice(1).map(([x,y])=>({x,y}));
      const before=a.world.getActiveScene().id;
      const start=performance.now();
      const pass=a.movementFast.inspectTokenPath(tokenId,points);
      const hit=performance.now();
      if(!pass.valid)throw Error(pass.reason);
      const result=await a.movementFast.moveTokenPath([tokenId],tokenId,points);
      const end=performance.now();
      const token=a.tokens.get(tokenId);
      checks.push({valid:result.valid,code:result.code,from:before,to:a.world.getActiveScene().id,
        floorIds:[...new Set(pass.supportedRoute.map(p=>p.floorId))],destination:[token.x,token.y],
        floorId:token.floorId,height:token.elevationMeters,queryMs:hit-start,moveMs:end-hit});
    }
    return checks;
  },{tokenId,route:tower.route});
  report.checks.push({name:'tower-'+index,id:tower.id,blocked:!blocked,routes});
  for(const [n,r] of routes.entries()){
    assert.equal(r.valid,true);
    assert.equal(r.from,r.to);
    assert.deepEqual(r.floorIds,n?[...meta.floors].reverse():meta.floors);
    assert.equal(r.floorId,n?first.id:last.id);
    assert.equal(r.height,n?first.height:last.height);
    assert.deepEqual(r.destination,n?tower.route[0]:tower.route.at(-1));
  }
}

async function damage(b,mode) {
  await b.view([12.75,10.5],5);
  await jump(b,last.id);
  const broken=mode==='breach';
  const environment={version:4,mode,floorId:last.id,origin:{x:12.75,y:8.25},
    layers:4,scope:'down',slabs:true,roof:true,distance:1.35};
  const edit=await b.invoke(async(a,environment)=>{
    const payload={sceneId:a.world.getActiveScene().id,environment,resolutionId:'env-p8-'+environment.mode};
    const t=performance.now();
    const preview=await a.world.previewEnvironment(payload);
    if(!preview.event||preview.conflicts.length)throw Error('blocked '+JSON.stringify(preview.conflicts));
    const start=performance.now();
    await a.world.performOperations([{type:'scene.area.resolve',payload:{...payload,guard:preview.guard}}],{source:'p8:edit'});
    return {previewMs:start-t,commitMs:performance.now()-start,changes:preview.changed.length};
  },environment);
  const snapshot=()=>b.invoke(a=>{
    const svg=a.map.getContainer();
    return {active:a.floors.getActiveFloorId(),hits:a.floors.getSlabHits().map(h=>[h.floorId,h.createsDropTo]),
      clips:[...svg.querySelectorAll('[id^=scene-breach-clip-]')].map(n=>n.id).sort(),
      lower:[...svg.querySelectorAll('[data-feature-id][clip-path^="url(#scene-breach-clip-"]')]
        .filter(n=>/^f\d+-hall$/.test(n.dataset.featureId)).map(n=>[n.dataset.featureId,n.style.pointerEvents,n.dataset.detail]),
      roof:svg.querySelector('#layer-floor-L4-roof')?.getAttribute('mask')};
  });
  const upper=await snapshot();
  const state=deriveSceneState(await b.invoke(a=>a.world.getActiveScene().sceneEvents));
  await b.invoke(a=>a.floors.setRoofMode('auto'));
  await jump(b,meta.roofId);
  const roof=await snapshot();
  report.checks.push({name:mode,...edit,upper,roof,roofHits:state.roofBreaches.length});
  assert.deepEqual(upper.hits,broken?levels.slice(16).map((f,k)=>[f.id,levels[15+k].id]):[]);
  assert.deepEqual(upper.clips,broken?levels.slice(15,19).map(f=>'scene-breach-clip-'+f.id):[]);
  assert.equal(upper.lower.length,broken?4:0);
  assert.ok(upper.lower.every(([,pointer,detail])=>pointer==='none'&&detail==='mounted'));
  assert.equal(state.roofBreaches.length,Number(broken));
  assert.equal(roof.active,meta.roofId);
  assert.equal(Boolean(roof.roof),broken);
  assert.equal(roof.clips.length,broken?5:0);
}

async function run(b){
  report.chrome=b.version;
  report.issues=b.issues;
  const check=async(name,fn)=>{
    try{await fn();}
    catch(error){report.errors.push(name+': '+error.message);console.error(name,error.message);}
  };
  await b.view([12.75,10.5],5);
  await b.invoke(a=>a.floors.setRoofMode('reveal-interior'));
  report.viewport=await b.invoke(a=>({width:innerWidth,height:innerHeight,zoom:a.map.getZoom()}));
  await check('first',()=>wheel(b,'first',up,0,0));
  for(let round=1;round<=rounds;round++){
    await check('fast',()=>wheel(b,'fast',series,0,round));
    await check('paced',()=>wheel(b,'paced',series,115,round));
  }
  if(!labels)await traverse(b,check);
  if(b.issues.length) report.errors.push(...b.issues);
  report.functional=report.errors.length===0;
  report.presentation=report.functional && report.sessions.length===1+2*rounds &&
    report.sessions.every(s=>s.feedbackWithinBudget&&(labels||s.name==='first'||s.terminalWithinBudget));
  assert.ok(report.functional,JSON.stringify(report.errors.slice(0,6)));
}

async function traverse(b,check){
  await b.invoke(async(a,{actor,spawn,floorId})=>{
    await a.world.performOperations([{type:'actor.upsert',payload:{actor}}],{source:'p8:scout'});
    await a.tokens.create({id:'p8-scout',actorLink:false,actorId:actor.id,diameterMeters:1,floorId,
      x:spawn[0],y:spawn[1],elevationMeters:0});
  },{actor:pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'p8-scout-card'}),
    spawn:west.route[0],floorId:first.id});
  for(const [i,tower] of [west,east].entries())await check('trip '+i,()=>trip(b,tower,i));
  await check('breach',()=>damage(b,'breach'));
  await check('repair',()=>damage(b,'repair'));
}

try {
  await withLocalGM({resources,mapFile,headless},run);
} catch(error) {
  report.error=String(error.stack||error);throw error;
} finally {
  await writeFile(join(output,labels?'p8-tower-labels.json':'p8-tower.json'),JSON.stringify(report,null,2)+'\n');
}
