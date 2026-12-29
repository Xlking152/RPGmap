// Offline authoring timings. These are editor-core and local-host durations,
// not browser frame rates, network timings or time spent drawing by hand.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus, platform, release } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { blueprintStudioRequest } from '../deployment/local-server/blueprint-studio.mjs';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { inspectProject } from '../src/map-editor/inspection.js';
import { editHistory, translate } from '../src/map-editor/project.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { streetLayout, streetSample } from './map-blueprints-sample.mjs';

const timer=()=>performance.now();
const quantile=(a,q)=>a.toSorted((x,y)=>x-y)[Math.ceil(a.length*q)-1];
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
const byId=objects=>new Map(objects.map(o=>[o.id,o]));
const byShape=objects=>{
  // Match visible and physical content even when placement ids differ.
  // Preserve the geometry of each window/light's host, including its floor.
  const index=byId(objects);
  const shape=({id,buildingId,wallId,fixtureId,...o})=>({...o,
    ...(wallId&&{wall:shape(index.get(wallId))}),...(fixtureId&&{fixture:shape(index.get(fixtureId))})});
  const canonical=v=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v;
  return objects.map(o=>JSON.stringify(shape(o),(_,v)=>canonical(v))).sort();
};

function verifyChange(before,after,changed,expected) {
  const previous=byId(before.objects),next=byId(after.objects);
  assert.deepEqual(new Set(previous.keys()),new Set(next.keys()));
  const modified=after.objects.filter(o=>!isDeepStrictEqual(o,previous.get(o.id)));
  assert.deepEqual(new Set(modified.map(o=>o.id)),new Set(expected));
  for(const o of modified) assert.deepEqual(o,translate(previous.get(o.id),[1,0]));
  assert.deepEqual(new Set(changed.map(o=>o.id)),new Set(expected));
  const unrelated=before.instances.filter(i=>!i.parentId?i.blueprintId!=='bp-street':true)
    .filter(i=>!expected.includes(i.mapping.stairs));
  const handsOff=unrelated.flatMap(i=>Object.values(i.mapping));
  const unchangedObjects=handsOff.filter(id=>isDeepStrictEqual(previous.get(id),next.get(id)));
  assert.equal(unchangedObjects.length,handsOff.length);
  return {stairs:expected.length,unrelatedLots:unrelated.length,unrelatedObjectCount:handsOff.length,
    unrelatedContentChanges:handsOff.length-unchangedObjects.length,
    unrelatedNewReferences:handsOff.filter(id=>previous.get(id)!==next.get(id)).length};
}

async function oneRound(seed,row) {
  const steps={};
  const timed=async (name,operation)=>{
    // A delayed 1 ms callback samples main-loop monopolisation. An async
    // operation can yield to the timer. It is not a browser input delay.
    const start=timer();
    const pulse=new Promise(resolve=>setTimeout(()=>resolve(Math.max(0,timer()-start-1)),1));
    const value=await operation();
    const ms=timer()-start;
    steps[name]={ms,timerLagMs:await pulse};
    return value;
  };
  async function studio(name,project,request) {
    // Timed on a separate clone path. Never reuse this preview to bypass
    // the host's endpoint, confirmation token, checks or routing authority.
    const core=await timed(name+'Core',()=>blueprintRequest(project,request));
    const preview=await timed(name+'Preview',()=>blueprintStudioRequest({project,request}));
    assert.ok(preview.preview.ok,JSON.stringify(preview.check.issues.slice(0,4)));
    assert.deepEqual(preview.project,core.project);
    const confirmed=await timed(name+'Confirm',()=>blueprintStudioRequest({project,
      request:{...request,confirm:preview.preview.token}}));
    assert.ok(confirmed.preview.confirmed);
    assert.ok(!confirmed.check.issues.some(i=>i.blocking));
    assert.deepEqual(confirmed.project,preview.project);
    return confirmed;
  }
  const joined=await studio('street',seed,row);
  const full=joined.project,initial=new Set(seed.objects.map(o=>o.id));
  const missing=full.objects.filter(o=>!initial.has(o.id));
  const extra=missing.filter(o=>!o.buildingId);
  assert.equal(missing.length,344);
  assert.equal(extra.length,40);

  // Use exactly the same coordinates, rules and host dependencies. Replaying
  // 344 individual insertions excludes cursor travel and human think time.
  const manual=editHistory(seed),times=[];
  await timed('individualEdits',()=>{
    for(const o of missing) {
      const start=timer();
      manual.add(o);
      times.push(timer()-start);
    }
  });
  const inspected=await timed('individualInspection',()=>inspectProject(manual.project));
  assert.ok(!inspected.issues.some(i=>i.blocking));
  assert.deepEqual(manual.project.objects,full.objects);
  const background=editHistory(seed);
  await timed('batchRoadEdits',()=>background.add(...extra));
  const batch=await studio('batch',background.project,{action:'batch',requests:[
    row.requests[0],{...row.requests[1],columns:19,count:19},
  ]});
  assert.equal(batch.report.lots.length,20);
  assert.deepEqual(byShape(batch.project.objects),byShape(full.objects));
  const replace=streetLayout().requests[4];
  const inn=await studio('replace',full,replace);
  assert.equal(inn.report.lots[6].name,'青瓦客栈');
  assert.equal(inn.report.lots.length,20);
  const request={blueprintId:'bp-house',version:1};
  const {project:draft}=await timed('checkout',()=>blueprintStudioRequest({project:inn.project,
    request:{action:'checkout',...request}}));
  draft.objects=draft.objects.map(o=>o.kind==='stair'?translate(o,[1,0]):o);
  const published=await studio('revision',inn.project,{action:'publish',...request,checkout:draft});
  const p=published.project,update={action:'update',blueprintId:request.blueprintId,version:2};
  const linked=await timed('findLinked',()=>p.instances.filter(i=>i.linked&&!i.pinned&&
    i.blueprintId===update.blueprintId&&i.version!==update.version));
  assert.equal(linked.length,19);
  const inspection=await timed('localDifferences',()=>blueprintRequest(p,{action:'inspect'}));
  assert.equal(inspection.report.summary.eligible,19);
  const expected=linked.map(i=>i.mapping.stairs);
  // One local stair is deliberately moved in the opposite direction.
  const conflict={...p,objects:p.objects.map(o=>o.id===expected[1]?translate(o,[-1,0]):o)};
  const partial=await timed('conflictTrial',()=>blueprintStudioRequest({project:conflict,request:update}));
  assert.equal(partial.report.summary.conflicts,1);
  assert.equal(partial.report.conflicts[0].instanceId,linked[1].id);
  const held=verifyChange(conflict,partial.project,partial.report.updates,expected.filter(id=>id!==expected[1]));
  const applied=await studio('update',p,update);
  assert.equal(applied.report.conflicts.length,0);
  const adopted=verifyChange(p,applied.project,applied.report.updates,expected);
  const sizes={};
  for(const [key,project] of Object.entries({individual:manual.project,batch:batch.project,street:full,updated:applied.project})) {
    const projectBytes=await timed(key+'Serialize',()=>bytes(project));
    const archive=await timed(key+'Export',()=>buildProjectArchive(project));
    const parsed=inspectMapArchive(archive);
    assert.equal(parsed.data.portals.filter(p=>p.stairFeatureId).length,20);
    sizes[key]={projectBytes,archiveBytes:archive.length,objects:project.objects.length,
      images:project.images?.length||0,features:parsed.data.features.length,fingerprint:parsed.fingerprint};
  }
  return {steps,sizes,held,adopted,individual:{count:times.length,p50:quantile(times,.50),
    p95:quantile(times,.95),max:Math.max(...times)}};
}

export async function measureP8Authoring({rounds=3,warmups=1,art=true}={}) {
  for(const [n,min] of [[rounds,1],[warmups,0]])assert.ok(Number.isInteger(n)&&n>=min&&n<=20,'请检查运行轮数。');
  const {project,request}=await streetSample({art,replace:false});
  const samples=[];
  for(let n=-warmups;n<rounds;n++) {
    const sample=await oneRound(project,request);
    if(n>=0)samples.push(sample);
  }
  const median={};
  for(const key of Object.keys(samples[0].steps))median[key]={
    ms:quantile(samples.map(s=>s.steps[key].ms),.5),
    timerLagMs:quantile(samples.map(s=>s.steps[key].timerLagMs),.5)};
  return {schema:1,recordedAt:new Date().toISOString(),host:{cpu:cpus()[0]?.model,platform:platform(),release:release(),
    node:process.version},art,rounds,warmups,median,samples};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {values:{out,rounds='3',warmups='1'}}=parseArgs({options:{
    out:{type:'string'},rounds:{type:'string'},warmups:{type:'string'}}});
  assert.ok(out?.trim(),'请指定新的 --out 子目录。');
  const folder=resolve(out);
  await mkdir(folder);
  const result=await measureP8Authoring({rounds:Number(rounds),warmups:Number(warmups)});
  await writeFile(join(folder,'summary.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({folder,median:result.median,adopted:result.samples[0].adopted},null,2));
}
