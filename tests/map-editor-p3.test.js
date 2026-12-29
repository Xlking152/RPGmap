import test from 'node:test';
import assert from 'node:assert/strict';
import {newProject,rectangle,validateProject,editHistory,translate} from '../src/map-editor/project.js';
import {planProject} from '../src/map-editor/architecture.js';
import {buildProjectArchive} from '../src/map-editor/export.js';
import {prepareMapPackage} from '../src/map-package/contract.js';
import {createMovementAuthority} from '../src/movement/authority.js';
import {inspectMapArchive} from '../src/packages/map-archive.js';
import {validateMapSource} from '../scripts/validate-map-source.mjs';
import {supportAt} from '../src/engine/support.js';
import {environmentArea} from '../src/scene/environment.js';
import {previewSceneArea,applyAreaTerrain} from '../src/scene/area-impact.js';
import {deriveSceneState,commitRestoreEvent} from '../src/engine/state.js';
import {alignOpening,sides} from '../src/map-editor/openings.js';
import {gridCenter,gridPoint} from '../src/engine/tactical-grid.js';
import {resolveWindowTraversal} from '../src/interaction/window-authority.js';
import {sceneVisionContext} from '../src/vision/context.js';
import {inspectLineOfSight} from '../src/spatial/kernel.js';

const sample = ({rise='straight'}={})=>({...newProject(),name:'青石客栈',grid:{cols:46,rows:33,meters:1.5},objects:[
{id:'hall',kind:'ground',terrain:'slab',points:rectangle([3,3],[15,15])},
...[['north',[3,3],[15,3]],['east',[15,3],[15,15]],['south',[3,15],[15,15]],['west',[3,3],[3,15]]].map(([id,start,end])=>({id,kind:'wall',start,end,material:'brick',thickness:.25})),
{id:'door',kind:'door',wallId:'south',offset:5.25,width:1.65,open:false},
{id:'win',kind:'window',wallId:'south',offset:9.75,width:1.5,open:true},
{id:'steps',kind:'stair',start:[7,6],end:[7,9],width:2.5,rise},
{id:'lamp',kind:'light',at:[12,12],bright:3,dim:6,preset:'campfire',lit:true,color:'#ffad45'},
{id:'table',kind:'ground',terrain:'table',points:rectangle([11,6],[13,7])},
{id:'entry',kind:'spawn',at:[8.25,18.75],radius:4}]});
const plan = (p,r)=>({...p,...planProject(p,{source:'hall',...r}).patch});
const tower = (last=20,rise)=>plan(sample({rise}),{action:'generate',first:2,last});
const twin = ()=>plan(tower(2),{action:'copy',count:1,step:[18,0],turn:1});
async function archive(p) {
  const result = inspectMapArchive(await buildProjectArchive(JSON.parse(JSON.stringify(p))));
  const {ok,errors} = validateMapSource({data:result.data,svg:result.svg,assets:result.files});
  assert.ok(ok,JSON.stringify(errors));
  return prepareMapPackage({...result.data,svg:result.svg});
}

function travel(m,token,pts,sceneEvents=[],featureStates={},extra={}) {
 const scene={id:'scene',mapPackage:{id:m.id,version:m.version},tokens:[token],sceneEvents,featureStates};
 const world={activeSceneId:'scene',scenes:[scene],actors:[]};
 return createMovementAuthority(()=>m)({state:{preferences:{worldV2:world}},world,scene,token,origin:token,waypoints:pts.map(([x,y])=>({x,y,elevationMeters:token.elevationMeters})),capabilities:{canMove:true},...extra});
}
function tokenAt(m,[x,y],floorId='L4-1',diameterMeters=1) {
 return {id:'pawn',actorId:'hero',floorId,placement:'map',x,y,elevationMeters:m.floors.find(f=>f.id===floorId).baseElevationMeters,diameterMeters};
}

function fire(map,scene,x,y,floorId,distance=1.1,mode='progressive') {
  const area = environmentArea({origin:{x,y},shape:'circle',mode,floorId,layers:1,distance,width:3,angle:60,
    heading:0,depth:1,residue:'fire'},map,'env-test');
  const preview = previewSceneArea(scene,map,area,floorId);
  applyAreaTerrain(scene,map,preview,{});
  return preview;
}

test('P3 twenty occupied storeys round-trip, 19 same-XY flights each way regardless of order, no lateral triggers',async () => {
  const original = tower();
  const map = await archive(original);
  assert.equal(map.floors.length,21);
  assert.equal(map.floors.at(-1).isRoof,true);
  assert.equal(map.portals.length,19);
  assert.equal(map.lights.length,20);
  assert.equal(map.spawnPoints.length,1);
  assert.equal(map.features.filter(f => f.category==='door').length,20);
  for (const m of [map,{...map,portals:[...map.portals].reverse()}]) {
    for (const s of m.portals) {
      assert.equal(s.widthMeters,2.5);
      assert.equal(travel(m,tokenAt(m,[7,6],s.floorId),[[7,9]]).supportedRoute.at(-1).floorId,s.targetFloorId);
      assert.equal(travel(m,tokenAt(m,[7,9],s.targetFloorId),[[7,6]]).supportedRoute.at(-1).floorId,s.floorId);
    }
  }
  for (const [a,b,d] of [[[5,8.6],[9,8.6],1],[[7,6],[7,9],5],[[7.8,6],[7.8,9],1]]) {
    const result = travel(map,tokenAt(map,a,'L4-1',d),[b]);
    assert.ok(result.valid);
    assert.equal(result.supportedRoute,undefined);
  }
  const path = [[7,6]];
  for (let i=1;i<=19;i++) {
    path.push([7,9]);
    if (i<19) path.push([9.5,9],[9.5,6],[7,6]);
  }
  for (const [floor,goal] of [[map.floors[0],map.floors[19]],[map.floors[19],map.floors[0]]]) {
    const result = travel(map,tokenAt(map,path[0],floor.id),path.slice(1));
    assert.equal(result.supportedRoute.at(-1).floorId,goal.id);
    assert.equal(result.supportedRoute.at(-1).elevationMeters,goal.baseElevationMeters);
    path.reverse();
  }
});

test('P3 switchback path, local basement, safe insertion, deletion, changed heights, one-step undo',async () => {
  const h = editHistory(sample({rise:'return'})), before=h.project;
  const planned = planProject(before,{action:'generate',first:2,last:20,source:'hall'});
  assert.deepEqual(h.project,before);
  h.apply(planned.patch);
  const after = h.project;
  h.undo(); assert.equal(h.project,before);
  h.redo(); assert.equal(h.project,after);
  assert.equal(planProject(after,{action:'generate',first:2,last:20,source:'hall'}).report.skipped.length,19);
  const map = await archive(after);
  const path = map.portals.flatMap(s => [[s.x,s.y],[s.targetX,s.targetY]]);
  assert.equal(travel(map,tokenAt(map,path[0]),path.slice(1)).supportedRoute.at(-1).elevationMeters,57);
  path.reverse();
  assert.equal(travel(map,tokenAt(map,path[0],map.floors[19].id),path.slice(1)).supportedRoute.at(-1).elevationMeters,0);
  const f = after.floors[9];
  const taller = plan(after,{action:'rename',floorId:f.id,height:4.5,name:'避难层'});
  const plus = plan(taller,{action:'insert',floorId:f.id,height:2});
  assert.equal(plus.floors.find(o => o.id===after.floors[10].id).n,12);
  const removed = plan(plus,{action:'delete',floorId:plus.floors.find(o => o.n===11).id});
  const m = await archive(plan(removed,{action:'generate',first:0,last:0}));
  assert.equal(m.floors.find(o => o.id===after.floors[10].id).baseElevationMeters,31.5);
  assert.equal(m.floors[0].id,'L4-1');
  const s = m.portals.find(s => s.targetFloorId==='L4-1');
  assert.equal(travel(m,tokenAt(m,[s.x,s.y],s.floorId),[[s.targetX,s.targetY]]).supportedRoute.at(-1).floorId,'L4-1');
  assert.equal(travel(m,tokenAt(m,[s.targetX,s.targetY]),[[s.x,s.y]]).supportedRoute.at(-1).elevationMeters,-3);
  assert.equal(travel(m,tokenAt(m,[7,5],s.floorId),[[7,1]]).valid,false);
  const derived = {floorSlabHits:[{floorId:'L4-1',polygon:rectangle([1,1],[8,8])}]};
  assert.equal(supportAt({x:5,y:5},m,derived,'L4-1').floorId,s.floorId);
  assert.equal(supportAt({x:2,y:2},m,derived,'L4-1').floorId,'L4-1');
});

test('P3 linked twenty homes, independent rotation, overrides, tombstones, selective reset and detach survive reopening',async () => {
  const house=tower(2);
  house.grid={cols:100,rows:100,meters:1.5};
  const p = plan(house,{action:'copy',count:20,columns:5,step:[18,18]});
  const seven = p.links[7], eight = p.links[8], nine = p.links[9];
  const pick = (link,id) => link.entries.find(e => e.source===id).base.id;
  const own = id => pick(seven,id);
  const at = (p,id) => p.objects.find(o => o.id===id);
  const changes = {
    [own('door')]:{offset:6},[own('east')]:{material:'metal'},[own('lamp')]:{bright:4},
    door:{offset:4,width:1.8},east:{material:'wood',thickness:.37},lamp:{bright:2,dim:7},
    steps:{start:[6,6],end:[6,9]},table:{label:'餐桌'}
  };
  const edited = {...p,objects:p.objects.filter(o => o.id!==own('table')).map(o => ({...o,...changes[o.id]}))};
  const turned = plan(edited,{action:'turn',linkId:eight.id});
  assert.ok(at(turned,pick(eight,'east')).start[1]===at(turned,pick(eight,'east')).end[1]);
  const detached = plan(turned,{action:'unlink',linkId:nine.id});
  const updated = plan(JSON.parse(JSON.stringify(detached)),{action:'sync'});
  assert.equal(at(updated,own('door')).width,1.8);
  assert.equal(at(updated,own('door')).offset,6);
  assert.equal(at(updated,own('east')).material,'metal');
  assert.equal(at(updated,own('east')).thickness,.37);
  assert.equal(at(updated,own('lamp')).bright,4);
  assert.equal(at(updated,own('lamp')).dim,7);
  assert.equal(at(updated,own('table')),undefined);
  assert.equal(at(updated,pick(nine,'door')).offset,5.25);
  assert.equal(at(updated,pick(eight,'door')).offset,4);
  assert.equal(at(updated,pick(eight,'steps')).start[1],6+eight.delta[1]);
  assert.equal(at(updated,pick(eight,'steps')).end[0],at(updated,pick(eight,'steps')).start[0]-3);
  assert.equal(at(updated,pick(eight,'door')).wallId,pick(eight,'south'));
  assert.equal(at(updated,pick(p.links[0],'steps')).start[0],6);
  assert.equal(planProject(updated,{action:'sync'}).report.changed,0);
  const restored=plan(updated,{action:'reset',linkId:seven.id,objectId:own('table')});
  assert.equal(at(restored,own('table')).label,'餐桌');
  assert.equal(at(restored,own('door')).offset,6);
  const m=await archive(restored);
  assert.equal(m.portals.length,21);
  assert.equal(m.lights.length,42);
  assert.equal(m.floors[1].floorSlab.regions.length,21);
  assert.throws(() => plan(house,{action:'copy',step:[2,0]}),/重叠/);
  assert.throws(() => plan(house,{action:'copy',step:[200,0]}),/超出/);
});

test('P3 new opening along grid axes, rotation, alternatives, manual offset and window sill',async () => {
  const p=sample(),wall=p.objects.find(o => o.id==='south'),door=p.objects.find(o => o.id==='door');
  assert.equal(alignOpening(p,wall,{...door,offset:4.9}).shift,.35);
  for (const angle of [0,27,90,135]) {
    const grid={meters:1.5,cols:40,rows:40,origin:[25,23],angle};
    const on = xy=>gridPoint(xy,grid);
    const host={...wall,start:on([0,3]),end:on([12,3])};
    const result=alignOpening({grid,objects:[host]},host,{...door,offset:4.9});
    assert.equal(result.offset,5.25);
    const [x,y]=on([5.25,3.75]);
    assert.equal(gridCenter({x:x-.01,y:y-.08},grid).x,+x.toFixed(6));
  }
  const frame={...wall,end:[15,9]};
  const diag=alignOpening({...p,objects:[frame]},frame,door);
  assert.ok(diag.landings);
  const conflict=alignOpening(p,wall,{...door,offset:9.75,width:2.5});
  assert.match(conflict.reason,/冲突/);
  const map=await archive(tower(2));
  const pairs=sides(wall,door);
  for (const open of [true,false]) for(const [a,b] of [pairs,[...pairs].reverse()]) {
    const token=tokenAt(map,a), featureStates={door:{open}};
    assert.equal(travel(map,token,[b],[],featureStates).valid,open);
    const scene={id:'game',tokens:[token],featureStates};
    const {occluders}=sceneVisionContext(map,scene,null,{floorId:'L4-1'});
    assert.equal(inspectLineOfSight({from:{...token,elevationMeters:1.5},to:{x:b[0],y:b[1],elevationMeters:1.5},
      occluders,metersPerUnit:1}).clear,open);
  }
  for (const floor of map.floors.slice(0,2)) {
    const token=tokenAt(map,[12.75,14.2],floor.id);
    const feature=map.features.find(f => f.category==='window' && f.floorId===floor.id);
    for(const shuttered of [false,true]) {
      const scene={id:'trial',featureStates:{[feature.id]:{shuttered}},tokens:[token]};
      assert.equal(travel(map,token,[[12.75,15.9]],[],scene.featureStates).valid,false);
      const vault=resolveWindowTraversal({scene,token,feature,mapPackage:map,source:{role:'player'}});
      assert.equal(vault.valid,!shuttered && floor.floorIndex===0,JSON.stringify(vault));
    }
  }
});

test('P3 two buildings share one scene while support, damage and openings remain local',async () => {
  const map=await archive(twin()),upper=map.floors[1].id;
  assert.equal(supportAt({x:18,y:6},map,{},upper).floorId,'L4-1');
  for (const x of [8,24]) assert.equal(supportAt({x,y:6},map,{},upper).floorId,upper);
  const scene={id:'game',tokens:[tokenAt(map,[7,9],upper),{...tokenAt(map,[24,9],upper),id:'other'}],sceneEvents:[]};
  const blast=fire(map,scene,7,9,upper);
  assert.equal(blast.fallenTokens.length,1);
  assert.equal(scene.tokens[0].floorId,'L4-1');
  assert.equal(scene.tokens[1].floorId,upper);
  assert.equal(travel(map,tokenAt(map,[7,6]),[[7,9]],scene.sceneEvents).supportedRoute,undefined);
  const s=map.portals[1];
  assert.equal(travel(map,tokenAt(map,[s.x,s.y]),[[s.targetX,s.targetY]],scene.sceneEvents).supportedRoute.at(-1).floorId,upper);
  const hit=deriveSceneState(scene.sceneEvents).floorSlabHits[0];
  assert.ok(hit.slabFeatureId);
  const repaired=commitRestoreEvent(scene,[hit.slabFeatureId]);
  assert.equal(deriveSceneState(repaired.sceneEvents).floorSlabHits.length,0);
  assert.equal(travel(map,tokenAt(map,[7,6]),[[7,9]],repaired.sceneEvents).supportedRoute.at(-1).floorId,upper);
});

test('P3 bridge breaches expose water only at the cut, unrelated banks and repaired routes survive serialization',async () => {
  const p=sample();
  p.objects.push({id:'lake',kind:'ground',terrain:'pond',points:rectangle([20,3],[31,14])},
    {id:'br',kind:'ground',terrain:'bridge',points:rectangle([18,6],[33,10])});
  const map=await archive(p), scene={id:'scene',tokens:[],sceneEvents:[]};
  const cross=(y,events=scene.sceneEvents)=>travel(map,tokenAt(map,[17,y]),[[34,y]],events).valid;
  assert.equal(cross(5),false);
  assert.ok(cross(6.5) && cross(9.5));
  const hit=fire(map,scene,25,6.5,'L4-1');
  assert.equal(hit.event.destructionTier,'water');
  assert.deepEqual(hit.clipHits.map(v => v.featureId),['br']);
  const events=JSON.parse(JSON.stringify(scene.sceneEvents));
  assert.equal(cross(6.5,events),false);
  assert.equal(cross(9.5,events),true);
  assert.equal(cross(5,events),false);
  assert.ok(cross(6.5,commitRestoreEvent(scene,['br']).sceneEvents));
});

test('P3 draft rehearsals use occupancy, collision, real LOS, actual damage and fall events without changing the source',async () => {
  const {studioRequest}=await import('../src/map-editor/rehearsal.js');
  const project=twin(),before=JSON.stringify(project);
  const steps=[];
  const request=async (action,point,id) => {
    if (action) steps.push({token:'probe-0',floorId:'L4-1',action,point,id});
    return studioRequest({project,request:{action:'trial',steps}});
  };
  assert.equal((await request()).tokens.length,6);
  const shut=await request('walk',[8.25,15.75]);
  await assert.rejects(request('walk',[8.25,14.25]));
  steps.pop();
  const opened=await request('toggle',null,'door');
  assert.deepEqual({...opened.open},{door:true});
  assert.notDeepEqual(shut.los,opened.los);
  const arrived=await request('walk',[8.25,14.25]);
  assert.equal(arrived.tokens[0].y,14.25);
  assert.equal(arrived.lights.length,2);
  const damaged=await request('blast',[12,12]);
  assert.equal(damaged.lights.length,1);
  assert.ok(damaged.brokenLights.includes('light-lamp'));
  assert.equal((await request('restore',null,'lamp')).lights.length,2);
  assert.equal((await request('pit',[8.25,14.25])).tokens[0].elevationMeters,-1.5);
  assert.equal((await request('rim')).tokens[0].elevationMeters,0);
  const start=await studioRequest({project,request:{action:'trial'}});
  assert.equal(start.tokens[0].y,18.75);
  assert.equal(start.events,0);
  assert.equal(JSON.stringify(project),before);
  const report=await studioRequest({project,request:{action:'inspect'}});
  assert.equal(report.counts.checked,2);
  assert.equal(report.counts.slots,6);
  assert.ok(report.issues.some(o => o.floorId===project.floors[1].id && o.id));
  const tight=sample();
  tight.objects.find(o => o.kind==='spawn').radius=.5;
  assert.equal((await studioRequest({project:tight,request:{action:'inspect'}})).counts.slots,1);
});

test('P3 fixture ownership, independent copies and a below-grade light keep local and world heights',async () => {
  const {transformObjects}=await import('../src/map-editor/objects.js');
  const p=sample(), lamp=p.objects.find(o=>o.id==='lamp');
  lamp.fixtureId='table';lamp.at=[12,6.5];lamp.mountHeight=1.25;lamp.lit=false;
  const selection=new Set(['table']);
  const copied=transformObjects(p,selection,'copy',[8,0]);
  const [copy,table]=copied.objects.slice(-2);
  assert.equal(copy.fixtureId,table.id);
  assert.deepEqual(copy.at,[20,6.5]);
  assert.deepEqual(transformObjects(p,selection,'move',[2,0]).objects.find(o=>o.id==='lamp').at,[14,6.5]);
  assert.ok(!transformObjects(p,selection,'delete').objects.some(o=>o.id==='lamp'));
  const map=await archive(plan(p,{action:'generate',first:0,last:0}));
  assert.equal(map.lights[0].attachedFeatureId,'table');
  assert.equal(map.lights[1].elevationMeters,-1.75);
  assert.ok(map.lights.every(l=>l.state==='extinguished'));
  const scene={id:'scene',sceneEvents:[],lights:map.lights,tokens:[]};
  fire(map,scene,12,6.5,'L4-1',1.5);
  assert.ok(deriveSceneState(scene.sceneEvents).destroyedLightIds.includes('light-lamp'));
  const restored=commitRestoreEvent(scene,['table']);
  assert.ok(!deriveSceneState(restored.sceneEvents).destroyedLightIds.includes('light-lamp'));
  assert.equal(restored.lights[0].state,'extinguished');
});

test('P3 local flight removal and damaged tenth landing do not invalidate an entire stack',async () => {
  const p=tower(), link=p.links[8];
  const step=link.entries.find(e=>e.source==='steps').base;
  const override=translate(step,[2,0]);
  const edited={...p,objects:p.objects.map(o=>o.id===step.id ? override : o.id==='steps' ? translate(o,[-1,0]) : o)};
  const synced=plan(edited,{action:'sync'});
  assert.deepEqual(synced.objects.find(o=>o.id===step.id).start,override.start);
  const map=await archive(synced), scene={id:'test',sceneEvents:[],tokens:[]};
  const stair=map.portals.find(s=>s.stairFeatureId===step.id),at=tokenAt(map,override.start,stair.floorId);
  assert.ok(travel(map,at,[override.end]).supportedRoute);
  fire(map,scene,9,7.5,stair.floorId,.5);
  assert.ok(!travel(map,at,[override.end],scene.sceneEvents).supportedRoute?.some(p=>p.floorId===stair.targetFloorId));
  const repaired=commitRestoreEvent(scene,deriveSceneState(scene.sceneEvents).damagedFeatureIds);
  assert.equal(travel(map,at,[override.end],repaired.sceneEvents).supportedRoute.at(-1).floorId,stair.targetFloorId);
  const tenth=map.floors[9].id;
  const s=map.portals.find(s => s.targetFloorId===tenth);
  const token=tokenAt(map,[s.x,s.y],s.floorId);
  const hit=fire(map,scene,s.targetX,s.targetY,tenth,.8);
  assert.ok(hit.event.floorSlabHits.some(h => h.floorId===tenth));
  assert.equal(travel(map,token,[[s.targetX,s.targetY]],scene.sceneEvents).supportedRoute,undefined);
  const restored=commitRestoreEvent(scene,deriveSceneState(scene.sceneEvents).damagedFeatureIds);
  assert.equal(travel(map,token,[[s.targetX,s.targetY]],restored.sceneEvents).supportedRoute.at(-1).floorId,tenth);
  assert.throws(()=>validateProject({...p,links:[{...link,entries:[{source:step.id,base:step}]}]}),/循环/);
});

test('P3 inserting a switchback storey reindexes both houses, preserves landings and never duplicates a linked floor',async () => {
  const original=plan(tower(5,'return'),{action:'copy',turn:1,step:[18,0]});
  const before=JSON.stringify(original);
  for (const below of [false,true]) for (const n of [1,2,3,5]) {
    const floorId=original.floors.find(f=>f.n===n).id;
    const plus=plan(original,{action:'insert',below,floorId});
    const {report}=planProject(plus,{action:'sync'});
    assert.equal(report.changed,0);
    assert.deepEqual(report.changes,[]);
    const m=await archive(plus);
    const ord=id=>plus.floors.find(f=>f.id===id).n;
    assert.equal(m.portals.length,10);
    for (const left of [true,false]) {
      const stairs=m.portals.filter(s=>(s.x<18)===left).sort((a,b)=>ord(a.floorId)-ord(b.floorId));
      assert.equal(stairs.length,5);
      const path=stairs.flatMap(s=>[[s.x,s.y],[s.targetX,s.targetY]]);
      for (const [start,goal] of [[stairs[0].floorId,stairs.at(-1).targetFloorId],[stairs.at(-1).targetFloorId,stairs[0].floorId]]) {
        const result=travel(m,tokenAt(m,path[0],start),path.slice(1));
        assert.equal(result.supportedRoute?.at(-1).floorId,goal);
        path.reverse();
      }
    }
    const drop=plan(plus,{action:'delete',floorId:plus.floors.find(f=>!original.floors.some(o=>f.id===o.id)).id});
    assert.deepEqual(drop.objects,original.objects);
    assert.equal(JSON.stringify(original),before);
  }
  const plus=plan(original,{action:'insert',floorId:'L4-1'});
  const changed={...plus,objects:plus.objects.map(o=>o.id==='steps'?translate(o,[-1,0]):o)};
  const sync=plan(changed,{action:'sync'});
  assert.equal(planProject(sync,{action:'sync'}).report.changed,0);
  const m=await archive(sync);
  assert.ok(m.portals.filter(s=>s.x>18).every(s=>s.y===6 || s.y===8.8));
  const {svg}=inspectMapArchive(await buildProjectArchive(sync));
  assert.equal(svg.match(/data-landing-for=/g).length,m.portals.length);
});

test('P3 bridge-only, protected bridge and combined hits use one preview and keep independently chosen banks',async()=>{
  const p=sample();
  p.objects.push({id:'lake',kind:'ground',terrain:'pond',points:rectangle([20,3],[31,14])},
    {id:'br',kind:'ground',terrain:'bridge',points:rectangle([18,6],[33,10])},
    {id:'shore',kind:'ground',terrain:'table',points:rectangle([18,4],[19,5])});
  const m=await archive(p);
  for (const y of [5.8,6.5]) for (const bridge of ['only','protect','include']) {
    const scene={id:'scene',tokens:[],sceneEvents:[]},floorId='L4-1';
    const area=environmentArea({origin:{x:19,y},shape:'circle',mode:'progressive',floorId,layers:1,
      distance:2.36,width:2,angle:60,heading:0,depth:1,residue:'',bridge},m,'env-test');
    const preview=previewSceneArea(scene,m,area,floorId);
    assert.equal(preview.event.areaSnapshot.bridgePolicy,bridge);
    assert.equal(preview.featureIds.includes('br'),bridge!=='protect');
    assert.equal(preview.featureIds.includes('shore'),bridge!=='only');
    assert.equal(preview.featureIds.includes('lake'),bridge==='include');
    assert.equal(!!preview.craterPolygon,bridge==='include');
    applyAreaTerrain(scene,m,preview,{});
    const events=JSON.parse(JSON.stringify(scene.sceneEvents));
    const cross=row=>travel(m,tokenAt(m,[17,row]),[[34,row]],events).valid;
    if (bridge!=='include') assert.equal(cross(6.5),bridge==='protect');
    assert.equal(cross(9.5),true);
    const restore=commitRestoreEvent(scene,['br']);
    assert.ok(travel(m,tokenAt(m,[17,7]),[[34,7]],restore.sceneEvents).valid);
    assert.equal(deriveSceneState(restore.sceneEvents).damagedFeatureIds.includes('shore'),bridge!=='only');
  }
});

test('P3 grid-aligned duplication and geometric door crossing work on rotated axes and oblique walls',async()=>{
  const p=sample();
  const turn=plan({...p,grid:{...p.grid,angle:90,origin:[13,11]}},{action:'copy',step:[18,0],gridAxes:true});
  assert.deepEqual(turn.links[0].delta,[0,18]);
  for(const [angle,edge] of [[0,[12,6]],[0,[0,12]],[27,[12,0]],[120,[10,4]]]) {
    const grid={meters:1.5,cols:40,rows:40,origin:[25,23],angle};
    const wall={...p.objects.find(o=>o.id==='south'),start:gridPoint([0,0],grid),end:gridPoint(edge,grid)};
    const door={...p.objects.find(o=>o.id==='door'),width:2.25,offset:4.9};
    const draft={...p,objects:[wall,door],grid},before=JSON.stringify(draft);
    const fit=alignOpening(draft,wall,door);
    assert.ok(fit.landings);
    const m=await archive({...draft,objects:[wall,{...door,offset:fit.offset}]});
    for (const open of [true,false]) for(const [a,b] of [fit.landings,[...fit.landings].reverse()]) {
      const token=tokenAt(m,a),featureStates={door:{open}};
      assert.equal(travel(m,token,[b],[],featureStates).valid,open);
      const scene={id:'game',tokens:[token],featureStates};
      const {occluders}=sceneVisionContext(m,scene,null,{floorId:'L4-1'});
      assert.equal(inspectLineOfSight({from:{...token,elevationMeters:1.5},to:{x:b[0],y:b[1],elevationMeters:1.5},
        occluders,metersPerUnit:1}).clear,open);
    }
    assert.equal(JSON.stringify(draft),before);
  }
});

test('P3 the inspector identifies the unsupported upstairs lamp and export resumes after repair',async () => {
  const {inspectProject}=await import('../src/map-editor/inspection.js');
  const p=tower(2);
  const upstairs=p.floors.find(f=>f.n===2).id;
  const light=p.objects.find(o=>o.floorId===upstairs && o.kind==='light');
  const at=light.at;
  light.at=[20,12];
  const result=await inspectProject(p);
  const error=result.issues.find(i=>i.blocking);
  assert.equal(error.id,light.id);
  assert.equal(error.floorId,upstairs);
  await assert.rejects(buildProjectArchive(p),/楼板支撑/);
  light.at=at;
  assert.ok(!(await inspectProject(p)).issues.some(i=>i.blocking));
  assert.equal((await archive(p)).lights.length,2);
});

test('P3 warn near capacity, retain all 512 lamps and reject overflowing lights or objects without truncation',async () => {
  const {inspectDesign}=await import('../src/map-editor/design-check.js');
  const {MAX_SCENE_LIGHTS}=await import('../src/vision/lighting-model.js');
  const {projectMapSource}=await import('../src/map-editor/export.js');
  const p=sample(), lamp=p.objects.find(o=>o.kind==='light');
  const addLight=()=>p.objects.push({...lamp,id:'l-'+p.objects.length});
  for (let n=1;n<MAX_SCENE_LIGHTS;n++) addLight();
  assert.ok(inspectDesign(p).issues.some(i=>!i.blocking && /接近/.test(i.message)));
  const {data}=inspectMapArchive(await buildProjectArchive(p));
  assert.equal(data.lights.length,MAX_SCENE_LIGHTS);
  assert.equal(new Set(data.lights.map(l=>l.id)).size,MAX_SCENE_LIGHTS);
  addLight();
  assert.equal(inspectDesign(p).issues.find(i=>i.blocking).id,p.objects.at(-1).id);
  await assert.rejects(buildProjectArchive(p),/光源超过/);
  const q=sample(), table=q.objects.find(o=>o.terrain==='table');
  for (let i=q.objects.length;i<2000;i++) q.objects.push({...table,id:'f-'+i});
  validateProject(q);
  assert.ok(inspectDesign(q).issues.some(i=>!i.blocking && /接近/.test(i.message)));
  q.objects.push({...table,id:'overflow'});
  assert.throws(()=>projectMapSource(q),/2,000/);
});

test('P3 GM free browsing reveals the selected storey without uncovering shorter buildings or moving the observer',async () => {
  const {evaluateRoofAutoHideZones}=await import('../src/engine/floors.js');
  const p=plan(twin(),{action:'generate',first:3,last:3});
  const mapPackage=await archive(p);
  const roof=p.objects.find(o=>o.buildingId==='hall' && o.terrain==='roof').id;
  const eye={x:7,y:8,floorId:'L4-1'};
  const hidden=(floorIndex,browseFloor,forceMode='auto')=>evaluateRoofAutoHideZones({
    mapPackage,observerPoints:[eye],activeFloorId:mapPackage.floors.find(f=>f.floorIndex===floorIndex).id,
    browseFloor,forceMode,
  }).hiddenZoneIds;
  assert.deepEqual([...hidden(0,false)],[roof]);
  assert.equal(hidden(1,false).size,0);
  assert.equal(hidden(1,true).size,2);
  assert.deepEqual([...hidden(2,true)],[roof]);
  assert.equal(hidden(2,true,'show-roof').size,0);
  assert.equal(hidden(3,true).size,0);
  assert.deepEqual(eye,{x:7,y:8,floorId:'L4-1'});
});
