import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createDesignSync } from '../deployment/local-server/design-sync.mjs';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';
import { newProject, rectangle } from '../src/map-editor/project.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { normalizeWorldV2 } from '../src/world/model.js';
import { applyWorldOperations, projectWorldOperationState } from '../src/world/operations.js';
import { infiniteHorrorRuleset as ruleset } from '../src/rulesets/infinite-horror/index.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { environmentArea } from '../src/scene/environment.js';
import { previewSceneArea } from '../src/scene/area-impact.js';
import { deriveSceneState } from '../src/engine/state.js';
import { pointInPolygon, polygonBounds } from '../src/engine/geometry.js';
import { createNavigationGrid, inspectDirectNavigationPath } from '../src/engine/navigation.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';

const floorId='L4-1',worldId='campaign',sceneId='street';
const first=5;
const project=(length,version,reversed=false)=>({...newProject(),id:'editor-repair-cycle',version,
  objects:[{id:'wall',kind:'wall',material:'stone',thickness:1,
    start:[first+(reversed?length:0),5],end:[first+(reversed?0:length),5]}]});
const pin=({id,version,fingerprint})=>({id,version,fingerprint});
const copy=value=>JSON.parse(JSON.stringify(value));

// Use actual editor exports, package storage, host tickets and world operations.
// Only the outer host callbacks (backup and world commit) are local to the test.
async function campaign(t,length=20){
  const root=await mkdtemp(join(tmpdir(),'rpgmap-p7-repair-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  const catalog=async()=>{
    const maps=new MapPackageStore({root:join(root,'maps')});
    await maps.initialize();
    return maps;
  };
  let maps=await catalog(),serial=0;
  const ref=pin(await maps.install(await buildProjectArchive(project(length,'1.0.0'))));
  const initial=normalizeWorldV2({schemaVersion:4,id:worldId,name:'Campaign',ruleset:{id:ruleset.id,version:ruleset.version},
    activeSceneId:sceneId,actors:[],scenes:[{id:sceneId,name:'Street',mapPackage:ref,sceneEvents:[],tokens:[]}]},
    {mapPackage:maps.get(ref)});
  let snapshot={revision:1,state:projectWorldOperationState({preferences:{worldV2:initial}})};
  const world=()=>snapshot.state.preferences.worldV2;
  const scene=()=>world().scenes[0];
  const map=()=>maps.mapForScene(scene());
  const service=()=>createDesignSync({maps,backup:async()=>({id:'test-'+snapshot.revision,checksum:'ok'}),
    commit:async(current,next,entry)=>{
      assert.equal(current,snapshot);
      world().scenes[0]=copy(next);
      snapshot.revision=entry.revision;
      projectWorldOperationState(snapshot.state);
    }});
  let sync=service();
  async function reopen(){
    const filename=join(root,'snapshot.json'),old=pin(map());
    await writeFile(filename,JSON.stringify(snapshot));
    maps=await catalog();
    snapshot=JSON.parse(await readFile(filename,'utf8'));
    sync=service();
    assert.deepEqual(pin(map()),old);
  }
  async function resize(length,{reverse=false,blocked,undo}={}){
    const request={worldId,sceneId,kind:'preview',scope:'structure',current:pin(map()),
      ...undo?{undo}:{project:project(length,'1.0.'+(++serial),reverse)}};
    const previous=copy(scene());
    const ticket=await sync(snapshot,request);
    assert.deepEqual(scene(),previous);
    if(blocked){
      assert.equal(ticket.confirm,undefined);
      assert.match(ticket.groups.flatMap(g=>g.problems).join(' '),blocked);
      return;
    }
    assert.ok(ticket.confirm,JSON.stringify(ticket.groups));
    const receipt=await sync(snapshot,{...request,confirm:ticket.confirm});
    assert.deepEqual(pin(map()),receipt.after);
    assert.deepEqual(scene().sceneEvents.map(e=>e.id),previous.sceneEvents.map(e=>e.id));
    assert.ok((await sync(snapshot,{...request,confirm:ticket.confirm})).duplicate);
    return {receipt,ticket};
  }
  function apply(type,payload){
    const next=applyWorldOperations(snapshot.state,[{type,payload:{sceneId,...payload}}],
      {ruleset,mapPackage:map(),source:{role:'gm'}});
    snapshot={revision:snapshot.revision+1,state:next.state};
  }
  function edit(id,a,b,mode='breach',y=4,Y=6){
    const resolutionId='env-'+id;
    const environment=mode==='blast'
      ?{floorId,mode:'to_rubble',shape:'circle',origin:{x:first+a,y:5},distance:b,width:1,angle:60,heading:0,
        layers:1,depth:0,residue:''}
      :{version:4,mode,scope:'one',featureId:'wall',floorId,shape:'polygon',origin:{x:first+a,y},
        points:rectangle([first+a,y],[first+b,Y])};
    const preview=mode==='blast'
      ?previewSceneArea(scene(),map(),environmentArea(environment,map(),resolutionId),floorId)
      :previewEnvironment(scene(),map(),environment,resolutionId,world());
    assert.ok(preview.event,id);
    apply('scene.area.resolve',{resolutionId,environment,guard:preview.guard});
  }
  const undo=id=>apply('scene.area.undo',{resolutionId:'env-'+id});
  const derived=()=>deriveSceneState(scene().sceneEvents);
  const holes=()=>derived().clipHits.filter(h=>h.featureId==='wall');
  const spans=()=>holes().map(({polygon})=>{
    const {minX,maxX}=polygonBounds(polygon);
    return [minX,maxX].map(v=>+(v-first).toFixed(6));
  }).sort(([a],[b])=>a-b);
  const open=(x,y)=>holes().some(h=>pointInPolygon({x:first+x,y},h.polygon));
  const work=()=>scene().sceneEvents.flatMap(e=>(e.anchors||[]).flatMap(a=>a.work?[a.work]:[]));
  function probe(x,walk,see){
    const m=map(),s=scene(),d=derived();
    const grid=createNavigationGrid(m,d,null,{appState:{preferences:s},moverContext:{floorId,movementMode:'walk',elevationMeters:0}});
    const occluders=deriveVisionOccluders(m,s,d,{floorId});
    const p=y=>({x:first+x,y,elevationMeters:1});
    for(const [from,to] of [[p(2),p(8)],[p(8),p(2)]])
      assert.deepEqual([inspectDirectNavigationPath(grid,from,to,{diameterMeters:1}).valid,
        inspectLineOfSight({from,to,occluders,metersPerUnit:1}).clear],[walk,see],'at '+x+' from '+from.y);
  }
  return {resize,reopen,edit,undo,spans,work,probe,derived,world,scene,open};
}

const split=[[7,8.25],[11.75,13]];
const narrow=[[0,.75],[1.25,2]];
async function overlap(t){
  const c=await campaign(t);
  c.edit('left',7,9);
  c.edit('right',11,13);
  await c.resize(5);
  assert.deepEqual(c.spans(),[[1,4]]);
  return c;
}

test('P7 A32–33: reversing endpoints, half repair and later extensions retain the original centre',async t=>{
  const c=await campaign(t,10);
  c.edit('breach',2.6,3.4);
  c.probe(3,false,true);
  await c.resize(10,{reverse:true});
  assert.deepEqual(c.spans(),[[2.6,3.4]]);
  await c.resize(20,{reverse:true});
  assert.deepEqual(c.spans(),[[5.6,6.4]]);
  c.edit('half',5.6,6,'repair');
  await c.reopen();
  await c.resize(10,{reverse:true});
  assert.deepEqual(c.spans(),[[3,3.4]]);
  await c.resize(10);
  await c.resize(20);
  assert.deepEqual(c.spans(),[[6,6.4]]);
  c.probe(3,false,false);
  c.undo('half');
  assert.deepEqual(c.spans(),[[5.6,6.4]]);
  assert.deepEqual(c.work(),[]);
});

test('P7 A34–36: real map revisions, repeated shrink, partial blast, durable undo and intact repair quantity',async t=>{
  const c=await overlap(t);
  c.edit('fill',2.25,2.75,'repair');
  const work=copy(c.work());
  assert.deepEqual(work.map(x=>x.areaMeters2),[.5]);
  for(const [length,holes] of [[4,[[.5,1.75],[2.25,3.5]]],[3,[[0,1.25],[1.75,3]]],[2.5,[[0,1],[1.5,2.5]]],
    [2,narrow],[.5,[]],[5,[[1,2.25],[2.75,4]]],[20,split],[2,narrow]]){
    const {ticket}=await c.resize(length);
    assert.deepEqual(c.spans(),holes);
    assert.deepEqual(c.work(),work);
    assert.equal(ticket.kept.find(e=>e.id==='wall').openings,holes.length);
  }
  await c.resize(.4,{blocked:/补墙/});
  c.probe(.4,false,true);
  c.probe(1,false,false);
  c.edit('middle',.9,1.1);
  c.probe(1,false,true);
  await c.reopen();
  const extension=await c.resize(20);
  assert.deepEqual(c.spans(),[split[0],[9.9,10.1],split[1]]);
  c.probe(8.875,false,false);
  c.probe(11.125,false,false);
  c.probe(7.6,true,true);
  await c.resize(2,{undo:extension.receipt.id});
  assert.deepEqual(c.spans(),[[0,.75],[.9,1.1],[1.25,2]]);
  await c.reopen();
  assert.throws(()=>c.undo('fill'),/撤销后续破坏/);
  c.undo('middle');
  assert.deepEqual(c.spans(),narrow);
  await c.resize(20);
  assert.deepEqual(c.spans(),split);
  assert.deepEqual(c.work(),work);
  c.undo('fill');
  assert.deepEqual(c.spans(),[[7,9],[11,13]]);
  assert.deepEqual(c.work(),[]);
});

test('P7 A36: a broad strike removes only the surviving half metre, whole-wall removal remains explicit',async t=>{
  const c=await overlap(t);
  c.edit('fill',2.25,2.75,'repair');
  await c.resize(2);
  c.edit('all',0,2);
  assert.deepEqual(c.spans(),[[0,2]]);
  assert.deepEqual(c.derived().destroyedObjectIds,[]);
  await c.resize(5);
  assert.deepEqual(c.spans(),[[1,4]]);
  for(const [length,expected] of [[10,[[3,4.25],[4.75,5.25],[5.75,7]]],[20,[split[0],[9.75,10.25],split[1]]]]){
    await c.resize(length);
    assert.deepEqual(c.spans(),expected);
  }
  c.probe(10,false,true);
  await c.reopen();
  c.undo('all');
  assert.deepEqual(c.spans(),split);
  c.edit('whole',0,20,'remove');
  await c.resize(10);
  assert.deepEqual(c.derived().destroyedObjectIds,['wall']);
  c.undo('whole');
  assert.deepEqual(c.spans(),[[3,4.25],[5.75,7]]);
  c.undo('fill');
  assert.deepEqual(c.spans(),[[3,7]]);
});

test('P7 A34–36: native area impact followed by immediate repair preserves each earlier hit and its origin',async t=>{
  const c=await overlap(t);
  c.edit('fill',2.25,2.75,'repair');
  await c.resize(2);
  c.edit('blast',1,1,'blast');
  const original=copy(c.scene().sceneEvents.at(-1));
  assert.equal(original.areaSnapshot.destructionVersion,2);
  c.edit('new-repair',.3,.4,'repair');
  await c.reopen();
  await c.resize(20);
  assert.deepEqual(c.spans(),[[7,7.5],[7.6,8.25],[9.75,10.25],split[1]]);
  assert.deepEqual(c.work().map(w=>w.areaMeters2),[.5,.1]);
  assert.deepEqual(c.scene().sceneEvents.at(-2).areaSnapshot,original.areaSnapshot);
  c.undo('new-repair');
  assert.deepEqual(c.spans(),[split[0],[9.75,10.25],split[1]]);
  c.undo('blast');
  assert.deepEqual(c.spans(),split);
});

test('P7 A34: a second separator across three overlapping hits does not repair hidden ends',async t=>{
  const c=await overlap(t);
  c.edit('fill',2.25,2.75,'repair');
  await c.resize(2);
  c.edit('blast',1,1,'blast');
  c.edit('again',.95,1.05,'repair');
  assert.deepEqual(c.spans(),[[0,.95],[1.05,2]]);
  await c.resize(20);
  // At 2 m the three old hits overlap across the divider. The two surviving
  // mouths each have one owner, including their temporarily clipped 0.2 m.
  assert.deepEqual(c.spans(),[[7,8.15],[11.85,13]]);
  assert.deepEqual(c.work().map(w=>w.areaMeters2),[.5,.1]);
  c.undo('again');
  assert.deepEqual(c.spans(),[split[0],[9.75,10.25],split[1]]);
});

test('P7 A34–35: half of the cross section stays open through multiple resizes and a later piercing hit',async t=>{
  const c=await overlap(t);
  c.edit('partial',2.25,2.75,'repair',4,5);
  for(const length of [4,2,.5,5,20]){
    await c.resize(length);
    if(length===.5)await c.reopen();
    const x=length===20?8.875:length/2;
    assert.equal(c.open(x,4.75),false);
    assert.equal(c.open(x,5.25),true);
    assert.deepEqual(c.work().map(w=>w.areaMeters2),[.25]);
  }
  await c.resize(2);
  c.edit('pierce',.9,1.1);
  assert.ok(c.open(1,4.75));
  assert.ok(!c.open(1.18,4.75));
  await c.resize(5);
  c.probe(2.5,false,true);
  c.undo('pierce');
  c.probe(2.5,false,false);
});

test('P7 A35–36: only surviving repairs can block a shorter design, undo waits for enough room',async t=>{
  const c=await overlap(t);
  c.edit('fill',2.25,2.75,'repair');
  await c.resize(4);
  c.edit('destroy',1.75,2.25);
  assert.deepEqual(c.spans(),[[.6,3.4]]);
  await c.resize(.4);
  await c.reopen();
  assert.deepEqual(c.spans(),[[0,.4]]);
  assert.throws(()=>c.undo('destroy'),/补墙/);
  assert.deepEqual(c.spans(),[[0,.4]]);
  await c.resize(20);
  assert.deepEqual(c.spans(),[split[0],[9.75,10.25],split[1]]);
  c.undo('destroy');
  assert.deepEqual(c.spans(),split);
});
