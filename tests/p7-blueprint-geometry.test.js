import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintRequest as run } from '../src/map-editor/blueprint.js';
import { newProject, rectangle, validateProject } from '../src/map-editor/project.js';
import { streetProject, streetSample, streetLayout, completedSample } from '../scripts/map-blueprints-sample.mjs';
import { inspectProject, draftMap, walkingTest } from '../src/map-editor/inspection.js';
import { inspectEditorImage } from '../src/map-editor/image-source.js';
import { pointInPolygon } from '../src/engine/geometry.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { deriveSceneState, undoLastSceneEvent } from '../src/engine/state.js';

const blank=(objects=[],meters=1)=>({...newProject(),grid:{cols:100,rows:80,meters},objects});
const sample=(p,opts={})=>run(p,{action:'sample',blueprintId:'sample',name:'取样',...opts});
const place=(p,opts={})=>run(p,{action:'place',blueprintId:'sample',batchId:'batch',anchor:[20,20],...opts});
const item=(p,id)=>p.objects.find(o=>o.id===id);
const wall=(id,start,end)=>({id,kind:'wall',material:'brick',thickness:.2,start,end});
const lamp=(id,at)=>({id,kind:'light',at,bright:2,dim:6,color:'#eeeeee',preset:'lamp',lit:true});
const land=(id,terrain,points)=>({id,kind:'ground',terrain,points});
const image=()=>({...inspectEditorImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#123456"/></svg>')).asset,label:'测试材质'});
const homes=p=>p.instances.filter(i=>i.parentId).sort((a,b)=>a.anchor[0]-b.anchor[0]);

test('A24 · 半栋建筑显式扩选或排除，按层及类型取样，楼梯缺上层提示且不带战役出生点',()=>{
  const p=streetProject();
  p.objects.push(lamp('independent',[2.2,2.2]));
  const region=rectangle([2,2],[9,12]);
  const excluded=sample(p,{points:region});
  assert.deepEqual(excluded.blueprint.objects.map(o=>o.id),['independent']);
  assert.match(excluded.report.notes.join(' '),/整栋排除/);
  const expanded=sample(p,{points:region,boundary:'expand'});
  assert.ok(expanded.blueprint.objects.some(o=>o.id==='loft'));
  assert.ok(expanded.blueprint.objects.some(o=>o.id==='shutter'));
  assert.ok(expanded.blueprint.objects.some(o=>o.id==='roof'));
  assert.equal(expanded.blueprint.objects.filter(o=>o.kind==='spawn').length,0);
  const floor=sample(p,{points:region,boundary:'expand',floorIds:['L4-1'],kinds:['stair','ground'],terrains:['slab']});
  assert.equal(floor.blueprint.objects.length,2);
  assert.match(floor.report.notes.join(' '),/上层落点/);
  const roof=sample(p,{points:rectangle([2,2],[16,16]),floorIds:['L4-roof']});
  assert.deepEqual(roof.blueprint.objects.map(o=>o.id),['roof']);
  const cut=sample(p,{points:rectangle([2,2],[9,22]),boundary:'clip'});
  assert.deepEqual(cut.blueprint.objects.find(o=>o.id==='loft').points,rectangle([1,1],[7,11]));
  assert.equal(cut.blueprint.objects.some(o=>o.id==='gate'),false);
  assert.equal(cut.blueprint.objects.find(o=>o.id==='shutter').wallId,'hall-south');
  assert.equal(cut.blueprint.connectors.filter(c=>c.kind==='road').length,1);
  assert.match(cut.report.notes.join(' '),/开口不完整/);
  assert.throws(()=>sample(p,{points:region,boundary:'clip',linkOriginal:true}),/裁切/);
});

test('A24 · 凹多边形截取一墙两段，重绑门窗和灯座，门洞被截断不产生悬空引用',()=>{
  const p=blank([wall('axis',[1,6],[17,6]),
    {id:'entry',kind:'door',wallId:'axis',offset:3,width:1.4,open:false},
    {id:'rear',kind:'window',wallId:'axis',offset:12,width:1.2,open:true},
    {id:'lost',kind:'door',wallId:'axis',offset:5,width:1.2,open:false},
    {...lamp('lamp',[13,5.8]),fixtureId:'axis'},
    land('road','paving',rectangle([1,7],[18,9]))]);
  const points=[[2,2],[16,2],[16,10],[11,10],[11,4],[6,4],[6,10],[2,10]];
  const {blueprint:b,project}=sample(p,{points,boundary:'clip'});
  const parts=b.objects.filter(o=>o.kind==='wall');
  assert.equal(parts.length,2);
  assert.equal(b.objects.find(o=>o.id==='entry').wallId,parts[0].id);
  assert.equal(b.objects.find(o=>o.id==='rear').wallId,parts[1].id);
  assert.equal(b.objects.find(o=>o.id==='rear').offset,2);
  assert.equal(b.objects.find(o=>o.id==='lamp').fixtureId,parts[1].id);
  assert.ok(!b.objects.find(o=>o.id==='lost'));
  assert.equal(b.objects.find(o=>o.id==='road').islands.length,1);
  const placed=place(project,{turn:1,mirror:true,anchor:[28,24]}).project;
  validateProject(placed);
  const i=placed.instances[0];
  assert.equal(item(placed,i.mapping.rear).wallId,i.mapping[parts[1].id]);
  assert.equal(item(placed,i.mapping.lamp).fixtureId,i.mapping[parts[1].id]);
});

test('A24 · 异格地图保留实际尺寸，可选保留格数。镜像会翻转热浪侧，光照半径独立',()=>{
  const p=blank([
    wall('edge',[3,3],[9,3]),
    {id:'gate',kind:'door',wallId:'edge',offset:2.25,width:1.5,open:true},
    {...lamp('wall-lamp',[5,4]),fixtureId:'edge'},
    {...land('fire','field',rectangle([3,5],[9,7])),effect:{kind:'fireWall',heatLeft:2,heatRight:5,
      duration:'permanent',source:'制图',light:{point:[5,5],preset:'weak'}}}
  ],1.5);
  const saved=sample(p,{ids:p.objects.map(o=>o.id),anchor:[3,3]});
  const bundle=run(saved.project,{action:'export',blueprintId:'sample'}).bundle;
  const dst=run(blank([],2),{action:'import',bundle}).project;
  const changed=place(dst,{mirror:true,turn:1,anchor:[16,20]}),i=changed.project.instances[0];
  assert.deepEqual(item(changed.project,i.mapping.edge).end,[16,14]);
  assert.deepEqual(item(changed.project,i.mapping['wall-lamp']).at,[15,18]);
  assert.deepEqual(changed.preview.placements[0].entrance,[16,17.75]);
  const effect=item(changed.project,i.mapping.fire).effect;
  assert.equal(effect.heatLeft,5);
  assert.equal(effect.heatRight,2);
  assert.deepEqual(effect.light.point,[14,18]);
  const scaled=place(dst,{scaleMode:'cells'}),j=scaled.project.instances[0];
  assert.deepEqual(item(scaled.project,j.mapping.edge).end,[28,20]);
  assert.equal(item(scaled.project,j.mapping.gate).width,2);
  assert.equal(item(scaled.project,j.mapping.gate).offset,3);
  assert.equal(item(scaled.project,j.mapping['wall-lamp']).dim,6);
  assert.match(scaled.report.notes[0],/按格数/);
});

test('A24 · 沿折线转角留空，沿斜线旋转，指定行列及同一批次重排均不重复',()=>{
  const tile=land('floor','paving',rectangle([1,1],[7,5]));
  const p=sample(blank([tile]),{ids:['floor']}).project;
  const route=place(p,{path:[[12,10],[24,10],[24,26],[35,37]],spacing:6});
  assert.equal(route.preview.placements.length,5);
  assert.equal(route.report.skipped.length,1);
  assert.ok(route.report.notes.some(n=>/末保留/.test(n)));
  assert.ok(route.preview.placements.some(i=>i.turn===1));
  assert.ok(route.preview.placements.some(i=>i.angle===45));
  const spec={count:4,columns:2,step:[8,5],seed:7};
  const first=place(p,spec);
  assert.deepEqual(first.preview.placements.map(i=>i.anchor),[[20,20],[28,20],[20,25],[28,25]]);
  assert.equal(place(first.project,spec).report.changed,0);
  const third=first.project.instances[2];
  item(first.project,third.mapping.floor).label='本地改动';
  const moved=place(first.project,{...spec,anchor:[24,30],turn:2});
  assert.equal(moved.project.instances.length,4);
  assert.equal(item(moved.project,third.mapping.floor).label,'本地改动');
  assert.deepEqual(item(moved.project,third.mapping.floor).points[0],[24,35]);
  assert.equal(moved.preview.placements[2].seed,7);
});

test('A24 · 共墙反向合并折算门洞和灯具，拒绝双墙、地板重叠、灯光重复及净宽突变',()=>{
  const p=blank([wall('west',[4,2],[4,10]),wall('east',[4,10],[4,2]),
    {id:'door',kind:'door',wallId:'east',offset:2,width:1.5,open:true},{...lamp('lit',[4.2,8]),fixtureId:'east'}]);
  const merged=run(p,{action:'seam',keepId:'west',removeId:'east'}).project;
  assert.equal(item(merged,'door').wallId,'west');
  assert.equal(item(merged,'door').offset,6);
  assert.equal(item(merged,'lit').fixtureId,'west');
  const plate=land('plate','slab',rectangle([5,5],[11,10]));
  const original=sample(blank([plate,lamp('light',[6,6]),wall('partition',[6,7],[9,7])]),
    {ids:['plate','light','partition'],anchor:[5,5]}).project;
  const collision=place(original,{anchor:[5,5]});
  assert.equal(collision.preview.ok,false);
  assert.deepEqual(collision.preview.seams.map(s=>s.kind).sort(),['light','slab','wall']);
  assert.throws(()=>place(original,{anchor:[5,5],confirm:collision.preview.token}),/重叠|重复/);
  const road=sample(blank([land('street','road',rectangle([1,1],[7,5]))]),{
    ids:['street'],linkOriginal:true,connectors:[{kind:'road',at:[1,3],width:3},{kind:'road',at:[7,3],width:4}]}).project;
  const join=place(road,{anchor:[7,1]});
  assert.equal(join.preview.ok,false);
  assert.ok(join.preview.seams.some(s=>s.kind==='width' && s.blocking));
});

test('A24 · 逐户外观、内装、整栋替换与还原，超出旧院落的楼板不能覆盖街坊',async()=>{
  const {project,request}=await streetSample({replace:false});
  const initial=run(project,request).project;
  const req={action:'replace',instanceId:'row-copy-1',buildingIndex:3,blueprintId:'bp-inn'};
  const seventh=homes(initial)[6], seventhId=seventh.mapping['hall-south'];
  const facade=run(initial,{...req,mode:'facade'}).project;
  assert.equal(item(facade,seventhId).material,'wood');
  assert.equal(item(facade,seventh.mapping.table).terrain,'table');
  const interior=run(initial,{...req,mode:'interior'}).project;
  assert.equal(item(interior,seventhId).material,'brick');
  assert.ok(interior.objects.some(o=>o.buildingId===seventh.buildingIds[0] && o.label==='柜台'));
  const restored=run(interior,{...req,action:'restore'}).project;
  const sorted=p=>p.objects.slice().sort((a,b)=>a.id.localeCompare(b.id));
  assert.deepEqual(sorted(restored),sorted(initial));
  const inn=initial.blueprints.find(b=>b.id==='bp-inn');
  const larger=run(initial,{action:'publish',blueprintId:'bp-inn',objects:inn.objects.map(o=>o.id==='hall'?
    {...o,points:rectangle([-1,-1],[13,13])}:o)}).project;
  assert.throws(()=>run(larger,req),/超出原占地/);
  const full=run(initial,req).project;
  const check=await inspectProject(full);
  assert.deepEqual(check.issues,[]);
  assert.equal(homes(full)[6].blueprintId,'bp-inn');
  assert.deepEqual(item(full,seventhId).start,item(initial,seventhId).start);
  assert.ok(pointInPolygon(item(full,seventh.mapping.stairs).start,item(full,seventh.mapping.hall).points));
});

test('A25 · 跨图依赖闭包、同源版本去重、原尺寸与层高约束、循环和素材缺失校验',async()=>{
  const p=await completedSample({replace:false});
  const bundle=run(p,{action:'export',blueprintId:'bp-street'}).bundle;
  assert.deepEqual(bundle.blueprints.map(b=>b.id),['bp-house','bp-street']);
  const imported=run(blank(),{action:'import',bundle}).project;
  assert.deepEqual(run(imported,{action:'import',bundle}).project,imported);
  const block=run(imported,{action:'place',blueprintId:'bp-street',batchId:'displaced',anchor:[3,3]});
  assert.equal(block.project.instances.length,5);
  assert.equal(block.project.floors.length,2);
  assert.equal((await inspectProject(block.project)).counts.checked,4);
  const malformed=structuredClone(bundle);
  malformed.blueprints[0].children.push(structuredClone(malformed.blueprints[1].children[0]));
  assert.throws(()=>run(blank(),{action:'import',bundle:malformed}),/循环/);
  const missing=structuredClone(bundle);missing.blueprints.shift();
  assert.throws(()=>run(blank(),{action:'import',bundle:missing}),/缺少蓝图版本|实例无效/);
  const asset=image();
  const textured=sample({...blank([{...land('tile','paving',rectangle([2,2],[5,4])),texture:asset.id}]),images:[asset]},
    {ids:['tile']}).project;
  const archive=run(textured,{action:'export',blueprintId:'sample'}).bundle;
  assert.equal(archive.images.length,1);
  const removed=structuredClone(archive);removed.images=[];
  assert.throws(()=>run(blank(),{action:'import',bundle:removed}),/图片|素材/);
  const tampered=structuredClone(archive);tampered.images[0].width=6;
  assert.throws(()=>run(blank(),{action:'import',bundle:tampered}),/尺寸/);
  const wrongHeight={...imported,floors:[{id:'L4-1',height:4,n:1}]};
  assert.throws(()=>run(wrongHeight,{action:'place',blueprintId:'bp-street',anchor:[3,3]}),/层高/);
});

test('A24 · 放置前显示全图及逐层灯光，拒绝截断第 513 盏，失败不留下半条街',()=>{
  const lights=Array.from({length:512},(_,n)=>lamp('lamp-'+n,[2+n%40,2+Math.floor(n/40)]));
  const p=sample(blank(lights),{ids:['lamp-0']}).project;
  const before=JSON.stringify(p);
  const {preview,report}=place(p);
  assert.equal(preview.ok,false);
  assert.equal(report.capacity.lights,513);
  assert.equal(report.capacity.floors[0].lights,513);
  assert.throws(()=>place(p,{confirm:preview.token}),/512/);
  assert.equal(JSON.stringify(p),before);
  const bad=streetLayout(),initial=streetProject(),saved=structuredClone(initial);
  assert.throws(()=>run(initial,bad),/bp-inn/);
  assert.deepEqual(initial,saved);
});

test('A24 · 跨街段接缝实走、同时破坏两段青石路、仅修半边、读回与撤销',async()=>{
  const p=await completedSample();
  const map=await draftMap(p),walk=walkingTest(map);
  const pawn={id:'walk',actorId:'actor',placement:'map',floorId:'L4-1',x:47,y:19,diameterMeters:1,elevationMeters:0};
  const initial={id:'city',sceneEvents:[],featureStates:{},tokens:[],lights:[],fields:[]};
  const edit=(state,mode,right=51)=>{
    const request={version:4,mode,floorId:'L4-1',origin:{x:50,y:19},shape:'polygon',
      points:rectangle([49,17],[right,21]),ground:true};
    const result=previewEnvironment(state,map,request,'env-act-'+state.sceneEvents.length);
    assert.deepEqual(result.conflicts,[]);
    assert.ok(result.event);
    return JSON.parse(JSON.stringify({...state,sceneEvents:[...state.sceneEvents,result.event]}));
  };
  const ids=s=>deriveSceneState(s.sceneEvents).damagedFeatureIds.sort();
  assert.equal(walk(initial,pawn,[53,19]).valid,true);
  const broken=edit(initial,'breach');
  assert.deepEqual(ids(broken),['row-copy-1-street','street']);
  const half=edit(broken,'repair',50);
  assert.deepEqual(ids(half),['row-copy-1-street']);
  const fixed=edit(half,'repair');
  assert.deepEqual(ids(fixed),[]);
  assert.equal(walk(fixed,pawn,[53,19]).valid,true);
  assert.deepEqual(ids(undoLastSceneEvent(fixed)),ids(half));
  assert.deepEqual(ids(undoLastSceneEvent(half)),ids(broken));
});

test('A24 · 合并共墙后任一侧的冲突改位均暂缓，维持原来的门位与墙长',()=>{
  const p=blank([wall('axis',[3,4],[9,4]),{id:'door',kind:'door',wallId:'axis',offset:1.5,width:1.2,open:false}]);
  const b=sample(p,{ids:['axis','door'],anchor:[3,4],linkOriginal:true});
  const plans={action:'batch',requests:[
    {action:'place',blueprintId:'sample',anchor:[9,4],batchId:'other',mirror:true},
    {action:'seam',keepId:'axis',removeId:'other-1-axis'}]};
  const joined=run(b.project,plans);
  assert.equal(joined.preview.ok,true);
  assert.equal(item(joined.project,'other-1-door').offset,4.5);
  const next=run(joined.project,{action:'publish',blueprintId:'sample',objects:b.blueprint.objects.map(o=>
    o.kind==='wall'?{...o,end:[8,0]}:o)}).project;
  const update=run(next,{action:'update',blueprintId:'sample'});
  assert.equal(update.report.summary.conflicts,2);
  assert.ok(update.report.conflicts.every(c=>/共墙/.test(c.message)));
  assert.deepEqual(update.project.objects,joined.project.objects);
  assert.ok(update.project.instances.every(i=>i.version===1));
});

test('A25 · 初始效果只携带制图规则，预检按实际发光点计数，拒绝把战役状态夹进离线包',()=>{
  const patch={...land('fire','field',rectangle([4,4],[44,8])),effect:{
    kind:'fire',duration:'rounds',rounds:5,source:'初始火焰',light:{preset:'weak'},remaining:2,actorId:'hidden'}};
  const result=sample(blank([patch]),{ids:['fire']});
  assert.equal(result.report.capacity.lights,3);
  assert.equal(result.blueprint.objects[0].effect.rounds,5);
  const {bundle}=run(result.project,{action:'export',blueprintId:'sample'});
  assert.doesNotMatch(JSON.stringify(bundle),/actorId|remaining|hidden/);
  bundle.blueprints[0].objects[0].effect.actorId='hidden';
  assert.throws(()=>run(blank(),{action:'import',bundle}),/非制图/);
});
