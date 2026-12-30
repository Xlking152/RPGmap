import test from 'node:test';
import assert from 'node:assert/strict';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { streetLayout, streetProject } from '../scripts/map-blueprints-sample.mjs';
import { blueprintRequest as run } from '../src/map-editor/blueprint.js';
import { preparePrefab, prefabs } from '../src/map-editor/prefabs.js';

const rows=await editorMaterials();
const store={material:async r=>({...await editorMaterials(r.id),label:r.purpose})};
const kit=id=>preparePrefab(rows,store,prefabs(rows).find(p=>p.id===id));
const [oak,stone,gate,veil]=await Promise.all(['oak-door','kit-crypt-door','kit-fort-gate','kit-temple-veil'].map(kit));
const fields=['texture','alternate','leaf','ruin','lift','slide'];
const door=(p,id='gate')=>p.objects.find(o=>o.id===id);
const house=(p,action,args={})=>run(p,{action,blueprintId:'bp-house',...args});
const art=k=>({...k.art,...(k.recipe.item.lift && {lift:true}),...(k.recipe.item.slide && {slide:true})});
function sample(k=oak){
  const draft=streetProject();
  draft.images=[...oak.images,...stone.images,...gate.images,...veil.images];
  Object.assign(door(draft),art(k));
  return run(draft,streetLayout().requests[0]).project;
}
function dress(o,k){
  const copy={...o};
  for(const key of fields)delete copy[key];
  return Object.assign(copy,art(k));
}
function publish(p,k){
  const objects=p.blueprints.find(b=>b.id==='bp-house'&&b.version===1).objects.map(o=>o.id==='gate'?dress(o,k):o);
  return house(p,'publish',{objects}).project;
}

test('母版改升降闸时，手改双扇门可以保留整套或整套跟随，镜像户自动跟随',()=>{
  const p=house(sample(),'place',{batchId:'mirror',anchor:[40,14],mirror:true,turn:1}).project;
  const mirror=p.instances.at(-1).mapping.gate;
  const local=dress({...door(p),bolted:true,label:'自选门'},stone);
  p.objects=p.objects.map(o=>o.id==='gate'?local:o);
  const v2=publish(p,gate);
  const keptResult=house(v2,'update',{resolution:'local'});
  assert.deepEqual(keptResult.report.conflicts,[]);
  const kept=keptResult.project;
  assert.deepEqual(door(kept),local);
  assert.deepEqual(door(kept,mirror),dress(door(p,mirror),gate));
  assert.deepEqual(new Set(kept.instances[0].pins.gate),new Set(fields));
  const {conflicts}=house(v2,'update').report;
  assert.equal(conflicts.length,1);
  assert.match(conflicts[0].message,/自选门 的成套外观/);
  const adopted=house(v2,'update',{resolution:'master'}).project;
  assert.deepEqual(door(adopted),dress(local,gate));
  const reset=run(kept,{action:'reset',instanceId:'home-1',objectId:'gate',field:'ruin'}).project;
  assert.deepEqual(door(reset),door(adopted));
  assert.deepEqual(reset.instances[0].pins,{});
});

test('母版由升降闸换侧滑石屏，保留手改户，复位时清除旧运动轴和门扇',()=>{
  const p=house(sample(gate),'place',{batchId:'other',anchor:[40,14],mirror:true,turn:1}).project;
  const other=p.instances.at(-1).mapping.gate;
  const local=dress({...door(p),bolted:true},stone);
  p.objects=p.objects.map(o=>o.id==='gate'?local:o);
  const kept=house(publish(p,veil),'update',{resolution:'local'}).project;
  assert.deepEqual(door(kept),local);
  assert.deepEqual(door(kept,other),dress(door(p,other),veil));
  assert.deepEqual(new Set(kept.instances[0].pins.gate),new Set(fields));
  const reset=run(kept,{action:'reset',instanceId:'home-1',objectId:'gate',field:'slide'}).project;
  assert.deepEqual(door(reset),dress(local,veil));
});

test('从升降闸换回双扇门，旧单图固定、整套复位和自行改闸均不拆套',()=>{
  const original=sample(gate);
  original.instances[0].pins.gate=['ruin'];
  const {project,report}=house(publish(original,oak),'update');
  assert.deepEqual(report.conflicts,[]);
  assert.deepEqual(door(project),door(original));
  const reset=run(project,{action:'reset',instanceId:'home-1',objectId:'gate',field:'texture'}).project;
  assert.deepEqual(door(reset),dress(door(original),oak));
  assert.deepEqual(reset.instances[0].pins,{});

  const p=sample();
  p.objects=p.objects.map(o=>o.id==='gate'?dress(o,gate):o);
  const v2=publish(p,stone);
  for(const resolution of ['local','master']){
    const result=house(v2,'update',{resolution});
    assert.deepEqual(result.report.conflicts,[]);
    assert.deepEqual(door(result.project),resolution==='local'?door(p):dress(door(p),stone));
  }
});

test('在街段或子户固定整扇门，另一层级换闸仍保留本栋的开合方式和手改门锁',()=>{
  const p=run(sample(),{action:'batch',requests:streetLayout().requests.slice(1,3)}).project;
  const child=p.instances.find(i=>i.id==='home-copy-1');
  const id=child.mapping.gate;
  door(p,id).bolted=true;
  for(const [owner,blueprintId] of [[child.id,'bp-street'],[child.parentId,'bp-house']]){
    const fixed=run(p,{action:'pin',instanceId:owner,objectId:id,field:'leaf',pinned:true}).project;
    const b=fixed.blueprints.find(b=>b.id===blueprintId);
    const objects=b.objects.map(o=>o.kind==='door'?dress(o,gate):o);
    const v2=run(fixed,{action:'publish',blueprintId,objects}).project;
    const {project,report}=run(v2,{action:'update',blueprintId});
    assert.deepEqual(report.conflicts,[]);
    assert.deepEqual(door(project,id),door(p,id));
    assert.ok(door(project).lift);
    assert.equal(door(project).leaf,undefined);
  }
});
