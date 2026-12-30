import test from 'node:test';
import assert from 'node:assert/strict';
import { streetProject, streetLayout } from '../scripts/map-blueprints-sample.mjs';
import { blueprintRequest as run } from '../src/map-editor/blueprint.js';
import { inspectEditorImage } from '../src/map-editor/image-source.js';

const images=['123456','654321','abcdef','fedcba'].map(color=>({
  ...inspectEditorImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">'+
    '<rect width="8" height="8" fill="#'+color+'"/></svg>')).asset,label:color,
}));
const [lower,upper,paint,landing]=images.map(a=>a.id);
const original={texture:lower,alternate:upper};
const fields=['texture','alternate'];
const item=(p,id='stairs')=>p.objects.find(o=>o.id===id);
const house=(p,action,args={})=>run(p,{action,blueprintId:'bp-house',...args});
const control=(p,action,field,pinned)=>run(p,{action,instanceId:'home-1',objectId:'stairs',field,pinned}).project;
function sample(art=original) {
  const p=streetProject();
  p.images=images;
  Object.assign(item(p),art);
  Object.assign(item(p,'sconce'),original);
  return run(p,streetLayout().requests[0]).project;
}
function publish(p,art,extra={}) {
  const objects=p.blueprints.at(-1).objects.map(o=>{
    if (o.id!=='stairs') return o;
    const {texture,alternate,...rest}=o;
    return {...rest,...art,...extra};
  });
  return house(p,'publish',{objects}).project;
}

test('楼梯两面分别被手改和蓝图替换时只报一次冲突，镜像户继续更新',()=>{
  const p=house(sample(),'place',{batchId:'mirror',anchor:[40,14],mirror:true,turn:1}).project;
  const other=p.instances.at(-1).mapping.stairs;
  Object.assign(item(p),{texture:paint,width:1.5});
  const v2=publish(p,{texture:lower,alternate:landing},{label:'新内梯'});
  const {project,report}=house(v2,'update');
  assert.deepEqual(report.summary,{eligible:1,modified:0,conflicts:1,pinned:0});
  assert.equal(report.conflicts.length,1);
  assert.deepEqual(item(project),item(p));
  assert.deepEqual(item(project,other),{...item(p,other),alternate:landing,label:'新内梯'});
  const resolve=choice=>house(project,'update',{resolutions:{[report.conflicts[0].key]:choice}}).project;
  const adopted=resolve('master');
  assert.deepEqual(item(adopted),{...item(p),texture:lower,alternate:landing,label:'新内梯'});
  const kept=resolve('local');
  assert.deepEqual(item(kept),{...item(p),label:'新内梯'});
  assert.deepEqual(kept.instances[0].pins.stairs,fields);
  const v3=house(publish(kept,{texture:landing,alternate:paint}),'update').project;
  assert.deepEqual(item(v3),item(kept));
  const reset=control(v3,'reset','alternate');
  assert.deepEqual(item(reset),{...item(kept),texture:landing,alternate:paint});
  assert.deepEqual(reset.instances[0].pins,{});
});

test('单项固定保护楼梯整对贴图，旧单项固定仍有效，两面均能解开',()=>{
  const p=control(sample(),'pin','alternate',true);
  assert.deepEqual(p.instances[0].pins.stairs,fields);
  assert.deepEqual(control(p,'pin','texture',false).instances[0].pins,{});
  p.instances[0].pins.stairs=['texture'];
  const v2=publish(p,{texture:lower,alternate:landing});
  const {project,report}=house(v2,'update',{resolution:'master'});
  assert.equal(report.conflicts.length,0);
  assert.deepEqual(item(project),item(p));
  const reset=control(project,'reset','alternate');
  assert.deepEqual(item(reset),{...item(p),alternate:landing});
  assert.deepEqual(reset.instances[0].pins,{});
});

test('同一楼梯在街段或子户固定任一面，从另一层级更新均跳过该段的两面',()=>{
  const p=run(sample(),{action:'batch',requests:streetLayout().requests.slice(1,3)}).project;
  const child=p.instances.find(i=>i.id==='home-copy-1');
  const id=child.mapping.stairs;
  for (const [owner,blueprintId] of [[child.id,'bp-street'],[child.parentId,'bp-house']]) {
    const fixed=run(p,{action:'pin',instanceId:owner,objectId:id,field:'texture',pinned:true}).project;
    const b=fixed.blueprints.find(b=>b.id===blueprintId);
    const objects=b.objects.map(o=>o.kind==='stair'?{...o,alternate:landing,label:'新内梯'}:o);
    const v2=run(fixed,{action:'publish',blueprintId,objects}).project;
    const {project,report}=run(v2,{action:'update',blueprintId});
    assert.equal(report.conflicts.length,0);
    assert.deepEqual(item(project,id),{...item(p,id),label:'新内梯'});
    assert.equal(item(project).alternate,landing);
  }
});

test('母街要删除子户固定贴图的楼梯时，保留确认删除或跳过的选择',()=>{
  const p=run(sample(),streetLayout().requests[2]).project;
  const fixed=control(p,'pin','texture',true);
  const blueprintId='bp-street';
  const objects=fixed.blueprints.at(-1).objects.filter(o=>o.id!=='stairs');
  const v2=run(fixed,{action:'publish',blueprintId,objects}).project;
  const {project,report}=run(v2,{action:'update',blueprintId});
  assert.deepEqual(report.conflicts.map(c=>c.field),['删除']);
  assert.deepEqual(item(project),item(p));
  assert.equal(item(run(v2,{action:'update',blueprintId,resolution:'master'}).project),undefined);
});

test('无图与两面复用同一图可以互转，缺一面仍拒绝，旧无图固定可解除',()=>{
  const p=sample({});
  assert.throws(()=>publish(p,{texture:lower}),/完整状态贴图/);
  const shared={texture:paint,alternate:paint};
  const v2=house(publish(p,shared),'update').project;
  assert.deepEqual(item(v2),{...item(p),...shared});
  const v3=house(publish(v2,{}),'update').project;
  assert.deepEqual(item(v3),item(p));
  v3.instances[0].pins.stairs=['texture'];
  assert.deepEqual(control(v3,'reset','alternate').instances[0].pins,{});
  assert.deepEqual(control(v3,'reset').instances[0].pins,{});
});

test('楼梯锁定优先，双方整对相同不冲突，灯具两项继续独立合并',()=>{
  const p=sample();
  const objects=p.blueprints[0].objects.map(o=>o.id==='stairs' || o.id==='sconce'?{...o,alternate:landing}:o);
  const v2=house(p,'publish',{objects}).project;
  item(v2,'sconce').texture=paint;
  item(v2).locked=true;
  const locked=house(v2,'update',{resolution:'master'}).project;
  assert.deepEqual(item(locked),item(v2));
  assert.deepEqual(item(locked,'sconce'),{...item(v2,'sconce'),alternate:landing});
  assert.throws(()=>control(locked,'reset','texture'),/解锁/);
  delete item(v2).locked;
  item(v2).alternate=landing;
  const {project,report}=house(v2,'update');
  assert.equal(report.conflicts.length,0);
  assert.deepEqual(project.instances[0].pins,{});
  assert.deepEqual(report.changes.map(c=>c.id),['sconce']);
});
