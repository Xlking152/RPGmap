import test from 'node:test';
import assert from 'node:assert/strict';
import { completedSample, streetProject, streetLayout } from '../scripts/map-blueprints-sample.mjs';
import { editHistory, rectangle } from '../src/map-editor/project.js';
import { planProject } from '../src/map-editor/architecture.js';
import { blueprintRequest as run, blueprintOwners, validateBlueprintProject } from '../src/map-editor/blueprint.js';
import { inspectProject } from '../src/map-editor/inspection.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';

const reload=p=>validateBlueprintProject(JSON.parse(JSON.stringify(p)));
const homes=p=>p.instances.filter(i=>i.blueprintId==='bp-house').sort((a,b)=>a.anchor[0]-b.anchor[0]);
const item=(p,id)=>p.objects.find(o=>o.id===id);
const source=(p,version)=>p.blueprints.find(b=>b.id==='bp-house' && b.version===version);
const operate=(p,action,args={})=>run(p,{action,...args}).project;
const update=(p,args={})=>run(p,{action:'update',blueprintId:'bp-house',...args});
const publish=(p,fn,version=1)=>operate(p,'publish',{blueprintId:'bp-house',version,objects:fn(structuredClone(source(p,version).objects))});
const move=x=>objects=>objects.map(o=>o.id==='stairs'?{...o,start:[x,8.5],end:[x,4.5]}:o);
const local=(p,i,id)=>item(p,i.mapping[id]);
const modify=(p,i,id,changes)=>Object.assign(local(p,i,id),changes);
const counter=(p,i,x=3,y=6)=>p.objects.push({id:'counter-test',buildingId:i.buildingIds[0],
  kind:'ground',terrain:'prop',label:'本地柜台',points:rectangle([i.anchor[0]+x,i.anchor[1]+y],[i.anchor[0]+x+1,i.anchor[1]+y+1])});
const remove=(p,...ids)=>{p.objects=p.objects.filter(o=>!ids.includes(o.id));};
const firstHouse=()=>{
  const p=streetProject();
  return run(p,streetLayout().requests[0]).project;
};

test('A26 · 20 户共享版本，联动后梯段双向通过，导出对象身份稳定，单批撤回仍保留新版本',async()=>{
  const p=await completedSample({replace:false});
  const owners=blueprintOwners(p);
  for (const i of homes(p)) assert.equal(owners.get(i.mapping.stairs).id,i.id);
  const saved=publish(p,move(7.5)), before=JSON.stringify(saved);
  const preview=update(saved);
  assert.equal(JSON.stringify(saved),before);
  assert.deepEqual(preview.report.summary,{eligible:20,modified:0,conflicts:0,pinned:0});
  assert.equal(preview.report.updates.length,20);
  assert.equal(preview.preview.confirmed,false);
  const applied=update(saved,{confirm:preview.preview.token});
  assert.equal(applied.preview.confirmed,true);
  assert.deepEqual(applied.project,preview.project);
  assert.deepEqual(applied.project.objects.map(o=>o.id),p.objects.map(o=>o.id));
  assert.throws(()=>update({...saved,name:'另存'},{confirm:preview.preview.token}),/过期/);
  assert.throws(()=>update(saved,{resolution:'local',confirm:preview.preview.token}),/过期/);
  const history=editHistory(saved);
  history.apply(applied.project);
  history.undo();
  assert.deepEqual(history.project,saved);
  assert.equal(source(history.project,2).version,2);
  history.redo();
  const reopened=reload(history.project);
  assert.deepEqual(update(reopened).project,reopened);
  for (const i of homes(reopened)) {
    assert.deepEqual(local(reopened,i,'stairs').start,[i.anchor[0]+7.5,i.anchor[1]+8.5]);
    assert.equal(i.version,2);
  }
  const check=await inspectProject(reopened);
  assert.deepEqual(check.issues,[]);
  assert.equal(check.counts.checked,20);
  const map=inspectMapArchive(await buildProjectArchive(reopened)).data;
  assert.equal(map.portals.length,20);
  assert.ok(map.portals.every(f=>owners.has(f.stairFeatureId) && f.bidirectional));
  assert.ok(!('instances' in map) && !('blueprints' in map));
});

test('A26 · 第七户的楼梯净宽、柜台、删灯记录与十四户的位置冲突各自独立',async()=>{
  const p=await completedSample({replace:false});
  const seventh=homes(p)[6],fourteenth=homes(p)[13];
  modify(p,seventh,'stairs',{label:'定制木梯',width:1.5});
  remove(p,seventh.mapping.sconce);
  counter(p,seventh);
  const changed=[fourteenth.anchor[0]+6.5,10.5];
  modify(p,fourteenth,'stairs',{start:changed,end:[changed[0],6.5]});
  const v2=publish(p,move(7.5));
  const {report,project}=update(v2);
  assert.deepEqual(report.summary,{eligible:19,modified:1,conflicts:1,pinned:0});
  assert.equal(report.conflicts.length,1);
  const conflict=report.conflicts[0];
  assert.equal(conflict.instanceId,fourteenth.id);
  assert.deepEqual(conflict.local.start,changed);
  assert.notDeepEqual(conflict.before.start,conflict.next.start);
  assert.equal(homes(project)[13].version,1);
  assert.equal(homes(project)[6].version,2);
  assert.equal(local(project,seventh,'stairs').width,1.5);
  assert.equal(local(project,seventh,'stairs').label,'定制木梯');
  assert.equal(local(project,seventh,'stairs').start[0],seventh.anchor[0]+7.5);
  assert.equal(local(project,seventh,'sconce'),undefined);
  assert.equal(project.objects.filter(o=>o.id==='counter-test').length,1);
  assert.deepEqual(homes(project)[6].deleted,['sconce']);
  const adopted=update(project,{resolutions:{[conflict.key]:'master'}});
  assert.equal(adopted.report.summary.eligible,1);
  assert.equal(local(adopted.project,fourteenth,'stairs').start[0],fourteenth.anchor[0]+7.5);
  const keep=update(reload(project),{resolution:'local'}).project;
  assert.equal(homes(keep)[13].version,2);
  assert.deepEqual(local(keep,fourteenth,'stairs').start,changed);
  const v3=publish(keep,o=>move(8)(o).map(a=>a.id==='stairs'?{...a,label:'第三版内梯'}:a),2);
  const updated=update(v3).project;
  assert.deepEqual(local(updated,fourteenth,'stairs').start,changed);
  assert.equal(local(updated,fourteenth,'stairs').label,'第三版内梯');
  assert.equal(local(updated,seventh,'sconce'),undefined);
  const restored=operate(updated,'reset',{instanceId:fourteenth.id,objectId:fourteenth.mapping.stairs,field:'start'});
  assert.equal(local(restored,fourteenth,'stairs').start[0],fourteenth.anchor[0]+8);
  assert.equal(local(restored,fourteenth,'stairs').end[0],fourteenth.anchor[0]+8);
  const recovered=operate(restored,'reset',{instanceId:seventh.id,objectId:seventh.mapping.sconce});
  assert.equal(local(recovered,seventh,'sconce').fixtureId,seventh.mapping['hall-west']);
  const withoutCounter=operate(recovered,'reset',{instanceId:seventh.id,objectId:'counter-test',field:'新增'});
  assert.equal(item(withoutCounter,'counter-test'),undefined);
});

test('A26 · 柜台压住新落点只暂缓这一户，修正后按实际旧版本继续更新',async()=>{
  const p=await completedSample({replace:false}), seventh=homes(p)[6];
  counter(p,seventh,7,8);
  const v2=publish(p,move(7.5));
  const {project,report}=update(v2);
  assert.equal(report.summary.eligible,19);
  assert.equal(report.summary.conflicts,1);
  assert.match(report.conflicts[0].message,/柜台/);
  assert.equal(homes(project)[6].version,1);
  const v3=publish(project,move(6.5),2);
  const only=update(v3,{instanceIds:[seventh.id]});
  assert.equal(only.report.summary.eligible,1);
  assert.equal(homes(only.project)[6].version,3);
  assert.equal(homes(only.project)[5].version,2);
  assert.equal(local(only.project,seventh,'stairs').start[0],seventh.anchor[0]+6.5);
});

test('A26 · 双方只改同值自动合并，固定同值和整栋版本可分别恢复，替换后不再继承民宅',async()=>{
  const p=await completedSample(), [a,b,c]=homes(p);
  const lock=operate(p,'pin',{instanceId:a.id,objectId:a.mapping['hall-west'],field:'material',pinned:true});
  const fixed=operate(lock,'pin',{instanceId:b.id,pinned:true});
  modify(fixed,c,'hall-west',{material:'wood'});
  const v2=publish(fixed,objects=>move(7.5)(objects).map(o=>o.id==='hall-west'?{...o,material:'wood'}:o));
  const {project,report}=update(reload(v2));
  assert.equal(report.summary.eligible,17);
  assert.equal(report.summary.modified,1);
  assert.equal(report.summary.pinned,1);
  assert.equal(report.summary.conflicts,0);
  assert.equal(local(project,a,'hall-west').material,'brick');
  assert.equal(local(project,c,'hall-west').material,'wood');
  assert.equal(homes(project)[1].version,1);
  for (const shop of project.instances.filter(i=>['bp-shop','bp-inn'].includes(i.blueprintId))) {
    assert.equal(shop.version,1);
    assert.deepEqual(local(project,shop,'stairs'),local(p,shop,'stairs'));
  }
  const reset=operate(project,'reset',{instanceId:a.id,objectId:a.mapping['hall-west'],field:'material'});
  assert.equal(local(reset,a,'hall-west').material,'wood');
  const unpinned=operate(reset,'pin',{instanceId:b.id,pinned:false});
  assert.equal(update(unpinned).report.summary.eligible,1);
});

test('A26 · 上游删除手改物件及在本地删除的墙上新增门窗均须显式处理',()=>{
  const p=firstHouse(), i=homes(p)[0];
  modify(p,i,'table',{label:'私改茶桌'});
  const deleted=publish(p,list=>list.filter(o=>o.id!=='table'));
  assert.equal(update(deleted).report.summary.conflicts,1);
  const preserved=update(deleted,{resolution:'local'});
  assert.equal(local(preserved.project,i,'table').label,'私改茶桌');
  assert.equal(preserved.report.summary.modified,1);
  assert.equal(local(update(deleted,{resolution:'master'}).project,i,'table'),undefined);
  remove(p,'hall-north');
  const newWindow=publish(p,list=>[...list,{id:'window-two',kind:'window',wallId:'hall-north',offset:3,width:1.5,open:true}]);
  const review=update(newWindow);
  assert.equal(review.report.conflicts[0].field,'wallId');
  assert.equal(homes(review.project)[0].version,1);
  const retained=update(newWindow,{resolution:'local'});
  assert.equal(retained.report.summary.eligible,1);
  assert.equal(item(retained.project,'hall-north'),undefined);
  assert.equal(retained.project.objects.some(o=>o.wallId==='hall-north'),false);
  const replaced=update(newWindow,{resolution:'master'}).project;
  assert.equal(item(replaced,'hall-north').kind,'wall');
  assert.equal(replaced.objects.some(o=>o.wallId==='hall-north'),true);
});

test('A26 · 发布与画布编辑互逆，从镜像实例回推局部坐标，独立副本补关联不更改对象',()=>{
  const base=firstHouse();
  const p=operate(base,'place',{blueprintId:'bp-house',anchor:[40,14],turn:1,mirror:true,
    batchId:'related',linked:false,angle:0});
  const i=p.instances.at(-1);
  const found=run(p,{action:'discover',blueprintId:'bp-house'}).candidates;
  assert.equal(found.length,1);
  const linked=run(p,found[0].request).project;
  assert.deepEqual(linked.objects,p.objects);
  const drafted=run(linked,{action:'checkout',blueprintId:'bp-house'}).project;
  const unchanged=operate(linked,'publish',{blueprintId:'bp-house',checkout:drafted});
  assert.equal(unchanged.blueprints.length,1);
  const stair=local(linked,i,'stairs');
  stair.start[1]+=1;
  const edited=operate(linked,'publish',{blueprintId:'bp-house',instanceId:i.id});
  assert.deepEqual(source(edited,2).objects.find(o=>o.id==='stairs').start,[7.5,8.5]);
  assert.deepEqual(edited.objects,linked.objects);
  assert.throws(()=>operate(edited,'publish',{blueprintId:'bp-house',version:1,checkout:drafted}),/最新/);
  const details=run(edited,{action:'inspect',instanceId:i.id}).report.changes;
  assert.equal(details.length,1);
  assert.deepEqual(details[0].fields,['start']);
  assert.deepEqual(operate(edited,'unlink',{instanceId:i.id}).objects,linked.objects);
});

test('A26 · 已知 P3 复制记录提供旧基准与映射，其他同名楼栋不能按外观自动关联',()=>{
  const p=streetProject(),plan=planProject(p,{action:'copy',source:'hall',count:1,step:[24,0],turn:1});
  const copy={...p,...plan.patch};
  const req={...streetLayout().requests[0],linkOriginal:false};
  const catalog=run(copy,req).project;
  const found=run(catalog,{action:'discover',blueprintId:'bp-house'}).candidates;
  assert.equal(found.length,1);
  const linked=run(catalog,found[0].request).project;
  assert.deepEqual(linked.objects,catalog.objects);
  assert.equal(linked.links.length,0);
  assert.equal(linked.instances.length,1);
  assert.deepEqual(run(linked,{action:'inspect',instanceId:linked.instances[0].id}).report.changes,[]);
  assert.throws(()=>operate(catalog,'relink',{...found[0].request,mapping:{hall:'hall'}}),/实际来源/);
});

test('A26 · P3 标准层补关联保持原梯向，跨层发布同时检查上下游及折返平台',async()=>{
  const base=streetProject();
  base.objects=[
    {id:'slab',terrain:'slab',kind:'ground',points:rectangle([1,1],[13,13])},
    {id:'step',kind:'stair',rise:'return',width:1.8,start:[4,6],end:[4,9]}];
  const p={...base,...planProject(base,{action:'generate',source:'slab',first:2,last:4,roof:false}).patch};
  const b=operate(p,'sample',{blueprintId:'floor',ids:['slab','step'],floorIds:['L4-1'],boundary:'expand'});
  const choices=run(b,{action:'discover',blueprintId:'floor'}).candidates;
  assert.equal(choices.length,3);
  const linked=operate(b,'batch',{requests:choices.map(c=>c.request)});
  assert.deepEqual(linked.objects,p.objects);
  assert.deepEqual(linked.links,[]);
  assert.deepEqual(run(linked,{action:'inspect'}).report.changes,[]);
  const steps=linked.blueprints[0].objects.map(o=>o.kind==='stair'?{...o,start:[3.5,5],end:[3.5,8]}:o);
  const v2=operate(linked,'publish',{blueprintId:'floor',objects:steps});
  const {report,project}=run(v2,{action:'update',blueprintId:'floor'});
  assert.equal(report.summary.eligible,3);
  const observed=project.objects.filter(o=>o.kind==='stair').map(o=>[o.start,o.end]);
  assert.deepEqual(observed,[[[4,6],[4,9]],[[6.6,9],[6.6,6]],[[4.5,6],[4.5,9]],[[6.6,9],[6.6,6]]]);
  assert.equal((await inspectProject(project)).counts.checked,3);
});

test('A26 · 母街更新道路时，单独冻结、解除关联、内部替换与独立修饰分别保留',async()=>{
  const p=await completedSample({replace:false});
  const [one,two]=homes(p);
  const fixed=operate(p,'pin',{instanceId:one.id,pinned:true});
  const solo=operate(fixed,'unlink',{instanceId:two.id});
  const unlinked=operate(solo,'unlink',{instanceId:'row-1'});
  const restored=operate(unlinked,'link',{instanceId:'row-1'});
  assert.equal(homes(restored)[1].linked,false);
  const bp=restored.blueprints.find(b=>b.id==='bp-street');
  const objects=bp.objects.map(o=>o.id==='street'?{...o,label:'新青石路'}:o.kind==='stair'?{...o,label:'统一梯色'}:o);
  const saved=operate(restored,'publish',{blueprintId:bp.id,objects});
  const updated=operate(saved,'update',{blueprintId:bp.id});
  assert.equal(local(updated,one,'stairs').label,'内梯');
  assert.equal(local(updated,two,'stairs').label,'内梯');
  assert.equal(local(updated,homes(updated)[2],'stairs').label,'统一梯色');
  assert.ok(updated.objects.filter(o=>o.terrain==='paving').every(o=>o.label==='新青石路'));
  const resumed=operate(updated,'link',{instanceId:two.id});
  const replaced=operate(resumed,'replace',{instanceId:'row-copy-1',buildingIndex:3,mode:'interior',blueprintId:'bp-inn'});
  const custom=homes(replaced)[6];
  const prior=local(replaced,custom,'stairs');
  const revision=publish(replaced,move(7.5));
  const changed=update(revision);
  assert.deepEqual(local(changed.project,custom,'stairs'),prior);
  assert.ok(changed.project.objects.some(o=>o.label==='柜台' && o.buildingId===custom.buildingIds[0]));
  assert.equal(changed.report.summary.pinned,1);
});

test('A26 · 先给四户增加同一种灯，再发布母街，传播到其余十六户不重复且保留实例编号',async()=>{
  const p=await completedSample({replace:false});
  const revision=publish(p,objects=>{
    const extra={...objects.find(o=>o.id==='sconce'),id:'new-lamp',at:[4,4]};
    delete extra.fixtureId;
    return [...objects,extra];
  });
  const ids=homes(p).slice(0,4).map(i=>i.id);
  const local=update(revision,{instanceIds:ids}).project;
  const originalLamps=homes(local).slice(0,4).map(i=>i.mapping['new-lamp']);
  const next=operate(local,'publish',{blueprintId:'bp-street',instanceId:'row-1'});
  const street=next.blueprints.at(-1);
  assert.ok(street.children.every(c=>c.version===2));
  const all=operate(next,'update',{blueprintId:'bp-street'});
  const after=reload(all);
  assert.equal(after.objects.length,p.objects.length+20);
  assert.deepEqual(homes(after).slice(0,4).map(i=>i.mapping['new-lamp']),originalLamps);
  assert.ok(homes(after).every(i=>i.version===2 && item(after,i.mapping['new-lamp'])?.kind==='light'));
  assert.equal(update(after).report.changed,0);
  assert.equal(run(after,{action:'inspect'}).report.changes.length,0);
});

test('A26 · 无楼栋标签的早期副本可显式指定来源，补关联不改变任何对象或旧引用',()=>{
  const p=firstHouse();
  const manual=operate(p,'place',{blueprintId:'bp-house',anchor:[20,2],batchId:'copy'});
  const independent=manual.instances.pop();
  for (const o of manual.objects) if (independent.buildingIds.includes(o.buildingId)) delete o.buildingId;
  assert.equal(run(manual,{action:'discover',blueprintId:'bp-house'}).candidates.length,0);
  const bound=operate(manual,'relink',{blueprintId:'bp-house',version:1,mapping:independent.mapping,anchor:independent.anchor});
  assert.deepEqual(bound.objects,manual.objects);
  assert.deepEqual(run(bound,{action:'inspect',instanceId:bound.instances.at(-1).id}).report.changes,[]);
  const updated=update(publish(bound,move(7.5))).project;
  assert.equal(local(updated,independent,'stairs').start[0],27.5);
  assert.equal(local(updated,independent,'gate').wallId,independent.mapping['hall-south']);
});

test('A26 · 画布新绘桌子、灯座和门窗归属各户，整栋替换只移除第七户的新陈设',async()=>{
  const p=await completedSample({replace:false});
  const draft=operate(p,'checkout',{blueprintId:'bp-house'});
  draft.objects.push(
    {kind:'ground',id:'newdesk',terrain:'table',points:rectangle([2,2],[3,3]),label:'新桌'},
    {kind:'wall',id:'partition',material:'wood',thickness:.2,start:[2,4],end:[6,4]},
    {kind:'window',id:'new-window',wallId:'partition',offset:2,width:1.2,open:true},
    {kind:'light',id:'new-lamp',fixtureId:'partition',at:[2.5,4],preset:'lamp',lit:true,bright:3,dim:6,color:'#dea861'}
  );
  const next=operate(p,'publish',{blueprintId:'bp-house',version:1,checkout:draft});
  const {project,report}=update(next);
  assert.equal(report.summary.eligible,20);
  for (const i of homes(project)) {
    for (const id of ['newdesk','partition','new-window','new-lamp'])
      assert.equal(local(project,i,id).buildingId,i.buildingIds[0]);
    assert.equal(local(project,i,'new-window').wallId,i.mapping.partition);
    assert.equal(local(project,i,'new-lamp').fixtureId,i.mapping.partition);
  }
  const seventh=homes(project)[6];
  const replaced=operate(project,'replace',{instanceId:'row-copy-1',buildingIndex:3,blueprintId:'bp-inn'});
  assert.equal(replaced.objects.filter(o=>o.label==='新桌').length,19);
  assert.equal(local(replaced,seventh,'newdesk'),undefined);
  assert.equal(local(replaced,seventh,'new-window'),undefined);
  const restored=operate(replaced,'restore',{instanceId:'row-copy-1',buildingIndex:3});
  assert.equal(local(restored,seventh,'newdesk').buildingId,seventh.buildingIds[0]);
});

test('A26 · 整条街的新增物件只归属唯一命中楼板的住户，路灯仍随街道',async()=>{
  const p=await completedSample({replace:false});
  const draft=operate(p,'checkout',{blueprintId:'bp-street'});
  draft.objects.push(
    {kind:'ground',id:'only-two',terrain:'prop',points:rectangle([15,3],[16,4])},
    {kind:'light',id:'new-road-light',at:[8,18],preset:'lamp',lit:true,bright:3,dim:6,color:'#dea861'}
  );
  const saved=run(p,{action:'publish',blueprintId:'bp-street',checkout:draft});
  assert.equal(saved.blueprint.objects.find(o=>o.id==='only-two').buildingId,'home-copy-1-house');
  assert.equal(saved.blueprint.objects.find(o=>o.id==='new-road-light').buildingId,undefined);
});
