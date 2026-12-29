import test from 'node:test';
import assert from 'node:assert/strict';
import { planProject } from '../src/map-editor/architecture.js';
import { newProject, rectangle } from '../src/map-editor/project.js';
import { levelOf, STREET } from '../src/map-editor/storeys.js';
import { blueprintRequest as bp } from '../src/map-editor/blueprint.js';
import { blueprintStudioRequest } from '../deployment/local-server/blueprint-studio.mjs';
import { inspectProject, walkingTest } from '../src/map-editor/inspection.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { readComposition } from '../src/map-editor/composition.js';
import { designDiff } from '../src/map-editor/design-diff.js';

const blueprintId='tower-bp';
const plan=(p,req)=>({...p,...planProject(p,{source:'hall',...req}).patch});
const floor=(p,n)=>p.floors.find(f=>f.n===n).id;
const at=(p,n,type,group='hall')=>p.objects.find(o=>o.buildingId===group && levelOf(o)===floor(p,n) && (o.terrain || o.kind)===type);
const roundTrip=p=>JSON.parse(JSON.stringify(p));
const blank=()=>({...newProject(),name:'折返高楼',grid:{cols:64,rows:48,meters:1.5},
  objects:[{id:'entry',kind:'spawn',at:[8.25,18.75],radius:4}]});

// Use the P3 generator, including its top extension stub and one roof.
function tower(last=20) {
  const p=blank();
  p.objects.push(
    {id:'hall',kind:'ground',terrain:'slab',points:rectangle([3,3],[15,15])},
    {id:'steps',kind:'stair',start:[7,6],end:[7,9],width:2.5,rise:'return'},
    {id:'lamp',kind:'light',at:[12,12],bright:3,dim:6,preset:'campfire',lit:true,color:'#ffad45'},
    {id:'south',kind:'wall',start:[3,13],end:[15,13],material:'brick',thickness:.25},
    {id:'door',kind:'door',wallId:'south',offset:5.25,width:1.65,open:false});
  return plan(p,{action:'generate',first:2,last});
}

const sample=p=>bp(p,{action:'sample',blueprintId,linkOriginal:true,instanceId:'original',
  name:'折返高楼',points:rectangle([1,1],[17,17]),connectors:[{kind:'wall',at:[3,13],width:.25,floorId:floor(p,10)}]});
const mirror=p=>bp(p,{action:'place',blueprintId,instanceId:'mirror',mirror:true,turn:1,anchor:[46,25]});
const twins=()=>mirror(sample(tower()).project).project;
const checkout=p=>bp(p,{action:'checkout',blueprintId}).project;
const release=(p,draft)=>bp(p,{action:'publish',blueprintId,checkout:draft}).project;
const change={action:'update',blueprintId};

function movePair(p,adjustSlab=false) {
  const draft=checkout(p);
  for (const n of [9,10]) {
    const stair=at(draft,n,'stair');
    stair.start[0]+=1.5;
    stair.end[0]+=1.5;
  }
  if (adjustSlab) at(draft,10,'slab').points=rectangle([3,3],[15,14.5]);
  return release(p,draft);
}

async function archive(p) {
  const {manifest,files,data,svg}=inspectMapArchive(await buildProjectArchive(roundTrip(p)));
  return {map:prepareMapPackage({...data,svg}),layout:readComposition(manifest,files)};
}

test('A19/A26 · 原楼与旋转镜像楼各 19 段双向梯，更新 10F 两侧并按户导出战役修正',async()=>{
  const original=twins();
  assert.equal(original.links.length,19);
  assert.equal(original.objects.filter(o=>o.kind==='spawn').length,1);
  const project=movePair(original,true);
  const preview=await blueprintStudioRequest({project,request:change});
  assert.ok(preview.preview.ok);
  assert.equal(preview.report.summary.eligible,2);
  assert.equal(preview.report.changed,6);
  const result=await blueprintStudioRequest({project:roundTrip(project),request:{...change,confirm:preview.preview.token}});
  assert.deepEqual(roundTrip(result.project),roundTrip(preview.project));
  assert.equal(result.check.counts.checked,38);
  assert.equal(result.check.counts.roofs,2);
  const before=await archive(original), after=await archive({...result.project,version:'1.0.1'});
  const {groups}=designDiff(before.layout,after.layout,{scope:'stairs'});
  assert.equal(groups.length,2);
  const {map}=after;
  assert.equal(map.portals.length,38);
  assert.equal(map.lights.length,40);
  assert.equal(map.floors.filter(f=>f.isRoof).length,1);
  assert.equal(map.floors.find(f=>f.id===floor(project,10)).floorSlab.regions.length,2);
  const walk=walkingTest({...map,portals:map.portals.toReversed()});
  for (const i of result.project.instances) {
    const building=i.buildingIds[0];
    const group=groups.find(g=>g.building===building);
    const ids=[at(original,9,'stair',building),at(original,10,'slab',building),at(original,10,'stair',building)].map(o=>o.id);
    assert.deepEqual(group.ids,ids.sort());
    assert.deepEqual(group.problems,[]);
    for (let n=1;n<=19;n++) {
      const step=at(result.project,n,'stair',building), previous=at(original,n,'stair',building);
      assert.equal(step.id,previous.id);
      assert.equal(after.layout.owners.get(step.id).id,i.id);
      assert.equal(at(result.project,n,'door',building).wallId,at(result.project,n,'wall',building).id);
      const moved=n===9 || n===10;
      assert.deepEqual(step.start.map((v,k)=>v-previous.start[k]),!moved?[0,0]:i.mirror?[0,-1.5]:[1.5,0]);
      const s=map.portals.find(o=>o.stairFeatureId===step.id);
      assert.equal(s.widthMeters,2.5);
      assert.equal(s.floorId,floor(project,n));
      assert.equal(s.targetFloorId,floor(project,n+1));
      for (const [from,to,[x,y],end] of [[n,n+1,step.start,step.end],[n+1,n,step.end,step.start]]) {
        const pawn={id:'probe',actorId:'test',placement:'map',floorId:floor(project,from),x,y,
          elevationMeters:(from-1)*3,diameterMeters:1};
        const landed=walk({id:'trial',tokens:[],featureStates:{},sceneEvents:[]},pawn,end).destination;
        assert.equal(landed?.floorId,floor(project,to));
        assert.equal(landed?.elevationMeters,(to-1)*3);
      }
    }
  }
});

for (const [n,x] of [[9,8.5],[10,11.3]]) test('A26 · 10F 局部缺口阻断 '+n+'F 的新梯位时仅暂缓该栋',async()=>{
  const p=twins(), slab=at(p,10,'slab');
  // Remove just the proposed landing. Both existing flights still work.
  slab.points=[[3,3],[x-.6,3],[x-.6,9.8],[x+.6,9.8],[x+.6,3],[15,3],[15,15],[3,15]];
  assert.equal((await inspectProject(p)).counts.checked,38);
  const project=movePair(p), result=await blueprintStudioRequest({project,request:change});
  assert.equal(result.preview.ok,true);
  assert.equal(result.report.summary.eligible,1);
  assert.equal(result.report.summary.conflicts,1);
  assert.equal(result.report.conflicts[0].instanceId,'original');
  assert.match(result.report.conflicts[0].message,/楼板|支撑/);
  assert.deepEqual(result.project.objects.filter(o=>o.buildingId==='hall'),p.objects.filter(o=>o.buildingId==='hall'));
  assert.deepEqual(result.project.instances.map(i=>i.version),[1,2]);
  assert.equal(result.check.counts.checked,38);
});

test('A26 · 仅修改 10F 承重轮廓时，中心仍有支撑、棋子边缘悬空的楼栋单独暂缓',async()=>{
  const p=twins(), draft=checkout(p);
  const custom=at(p,9,'stair');
  custom.start[0]-=1.5;
  custom.end[0]-=1.5;
  // A narrow notch 0.3 m from the original landing affects only the mirror.
  at(draft,10,'slab').points=[[3,3],[7.3,3],[7.3,9.8],[7.8,9.8],[7.8,3],[15,3],[15,15],[3,15]];
  const project=release(p,draft);
  const {preview,report,project:updated,check}=await blueprintStudioRequest({project,request:change});
  assert.ok(preview.ok);
  assert.equal(check.counts.checked,38);
  assert.deepEqual(report.summary,{eligible:1,modified:1,conflicts:1,pinned:0});
  assert.equal(report.conflicts[0].instanceId,'mirror');
  assert.match(report.conflicts[0].message,/10F.*支撑/);
  assert.deepEqual(at(updated,9,'stair'),custom);
  assert.deepEqual(at(updated,10,'slab','mirror-hall'),at(p,10,'slab','mirror-hall'));
  assert.equal(at(updated,10,'slab').points.length,8);
});

test('A26 · 矮楼顶层的备用梯位可更新，不会因邻栋有 11F 而错接或误报断梯',async()=>{
  const {bundle}=bp(sample(tower(10)).project,{action:'export',blueprintId});
  const placed=mirror(bp(tower(),{action:'import',bundle}).project).project;
  const draft=checkout(placed);
  at(draft,10,'stair').label='预留梯位';
  const {project,report}=bp(release(placed,draft),change);
  assert.deepEqual(report.conflicts,[]);
  assert.equal(report.summary.eligible,1);
  assert.equal(at(project,10,'stair','mirror-hall').label,'预留梯位');
  const {counts}=await inspectProject(project);
  assert.equal(counts.stairs,28);
  assert.equal(counts.checked,28);
});

test('A24/A26 · 20 层带标准层的整栋导入 10 层异名工程，补齐楼层并保留每栋唯一屋顶',async()=>{
  const source=tower();
  const initial=bp(source,{action:'sample',blueprintId:'standard',floorIds:[STREET],ids:['hall'],boundary:'expand'}).project;
  const choices=bp(initial,{action:'discover',blueprintId:'standard'}).candidates;
  assert.equal(choices.length,19);
  const linked=bp(initial,{action:'batch',requests:choices.map(c=>c.request)}).project;
  const bundle=roundTrip(bp(sample(linked).project,{action:'export',blueprintId}).bundle);
  const target=tower(10);
  const imported=bp(target,{action:'import',bundle}).project;
  const placed=mirror(imported), p=roundTrip(placed.project);
  assert.equal(placed.preview.placements[0].connectors[0].floorId,floor(target,10));
  assert.equal(p.floors.length,20);
  assert.deepEqual(p.floors.slice(0,10),target.floors);
  assert.equal(p.instances.length,20);
  const parent=p.instances[0], children=p.instances.slice(1);
  for (const child of children) {
    assert.equal(child.targetFloorId,child.floorMap[STREET]);
    assert.equal(child.targetFloorId,levelOf(p.objects.find(o=>o.id===child.mapping.steps)));
  }
  const top=children.find(i=>i.targetFloorId===floor(p,20));
  assert.deepEqual(bp(p,{action:'inspect',instanceId:top.id}).report.changes,[]);
  const unchanged=bp(p,{action:'publish',blueprintId:'standard',instanceId:top.id});
  assert.equal(unchanged.blueprint.version,1);
  const roof=at(p,20,'roof',parent.buildingIds[0]);
  assert.throws(()=>bp(p,{action:'reset',instanceId:top.id,objectId:roof.id}),/不属于/);
  const step=p.objects.find(o=>o.id===top.mapping.steps);
  step.label='标准梯';
  const published=bp(p,{action:'publish',blueprintId:'standard',instanceId:top.id});
  assert.equal(published.blueprint.version,2);
  assert.equal(published.blueprint.objects.some(o=>o.terrain==='roof'),false);
  const updated=bp(published.project,{action:'update',blueprintId:'standard'});
  assert.deepEqual(updated.report.summary,{eligible:19,modified:0,conflicts:0,pinned:0});
  assert.equal(updated.project.objects.filter(o=>o.label==='标准梯').length,19);
  assert.equal(updated.project.objects.filter(o=>o.terrain==='roof').length,2);
  assert.deepEqual(updated.project.objects.filter(o=>o.buildingId==='hall'),target.objects.filter(o=>o.buildingId==='hall'));
  const check=await inspectProject(roundTrip(updated.project));
  assert.equal(check.counts.stairs,28);
  assert.equal(check.counts.checked,28);
});

test('A26 · 已关联层被重排或删除时保留原版，不借用同号新层或改到相邻楼层',()=>{
  const p=twins(), draft=checkout(p);
  for (const f of draft.floors) if (f.n===10 || f.n===11) f.n=21-f.n;
  at(draft,10,'light').label='十层避难间';
  const swapped=bp(release(p,draft),change);
  assert.equal(swapped.report.summary.conflicts,2);
  assert.match(swapped.report.conflicts[0].message,/10F.*11F|11F.*10F/);
  assert.deepEqual(swapped.project.objects,p.objects);
  assert.deepEqual(swapped.project.instances,p.instances);

  const source=sample(tower()).project;
  const {bundle}=bp(source,{action:'export',blueprintId});
  const imported=mirror(bp(blank(),{action:'import',bundle}).project).project;
  const updated=movePair(imported);
  const old=floor(updated,10);
  updated.floors.find(f=>f.id===old).id='new-level';
  for (const o of updated.objects) if (o.floorId===old) o.floorId='new-level';
  const missing=bp(updated,change);
  assert.equal(missing.report.summary.conflicts,1);
  assert.match(missing.report.conflicts[0].message,/10F.*不存在/);
  assert.deepEqual(missing.project,updated);
  const target=tower(10);
  const taller=plan(target,{action:'rename',floorId:floor(target,10),height:4.5,name:'避难层'});
  const catalog=bp(taller,{action:'import',bundle}).project;
  assert.throws(()=>mirror(catalog),/10 层层高/);
  assert.deepEqual(catalog.floors,taller.floors);
});
