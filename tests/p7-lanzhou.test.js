import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lanzhouExample, exportLanzhouExample } from '../scripts/map-blueprints-lanzhou.mjs';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { readComposition } from '../src/map-editor/composition.js';
import { newProject, rectangle } from '../src/map-editor/project.js';
import { inspectProject, walkingTest } from '../src/map-editor/inspection.js';
import { inspectMapArchive, mapFileHash } from '../src/packages/map-archive.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { evaluateRoofAutoHideZones } from '../src/engine/floors.js';
import { buildLazyTemplateInstanceScene, findExistingTemplateInstance, listScenePortals,
  planTemplateInstanceExit } from '../src/engine/portals.js';
import { deriveSceneState, undoLastSceneEvent } from '../src/engine/state.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { validateDoorInteraction } from '../src/interaction/door-authority.js';
import { resolveWindowTraversal } from '../src/interaction/window-authority.js';
import { deriveSceneLightSources, deriveVisionOccluders, inspectLineOfSight, lightContributionAtPoint } from '../src/spatial/kernel.js';

const root='maps/lanzhou-region';
const source=async path=>JSON.parse(await readFile(join(root,path)));
async function inventory(dir=root){
  const entries=await readdir(dir,{withFileTypes:true});
  const files=[];
  for(const entry of entries){
    const path=join(dir,entry.name);
    if(entry.isDirectory())files.push(...await inventory(path));
    else files.push([path,mapFileHash(await readFile(path))]);
  }
  return files;
}
const copy=value=>JSON.parse(JSON.stringify(value));
const floorId='L4-1';
const point=([x,y])=>({x,y,elevationMeters:0,floorId});
const token=p=>({id:'walker',actorId:'hero',placement:'map',diameterMeters:1,...point(p)});
const fresh=()=>({id:'same-town',tokens:[token([27,16.3]),{...token([9,10]),id:'neighbour'}],
  sceneEvents:[],featureStates:{},fields:[],lights:copy(map.lights)});
const before=await inventory();
async function readExample(){
  const out=await mkdtemp(join(tmpdir(),'rpgmap-p7-east-test-'));
  try{
    const {file}=await exportLanzhouExample(out);
    const json=async suffix=>JSON.parse(await readFile(file+suffix,'utf8'));
    return {report:await json('.report.json'),project:await json('.rpgmap-project.json'),
      archive:inspectMapArchive(await readFile(file+'.rpgmap'))};
  }finally{
    await rm(out,{recursive:true,force:true,maxRetries:3});
  }
}
const {report,project,archive}=await readExample();
const map=prepareMapPackage({...archive.data,svg:archive.svg});
const walk=walkingTest(map);
const sight=(s,a,b)=>{
  const occluders=deriveVisionOccluders(map,s,deriveSceneState(s.sceneEvents),{floorId});
  const eye=p=>({...point(p),elevationMeters:1.5});
  return inspectLineOfSight({from:eye(a),to:eye(b),occluders,metersPerUnit:1}).clear;
};
const both=(s,a,b)=>[walk(s,token(a),b).valid,sight(s,a,b)];
function edit(scene,id,mode,a,b){
  const request={version:4,mode,scope:'one',featureId:id,floorId,origin:point(a),shape:'polygon',points:rectangle(a,b)};
  const result=previewEnvironment(scene,map,request,'env-inn-'+scene.sceneEvents.length);
  assert.deepEqual(result.conflicts,[]);
  assert.ok(result.event);
  return {...scene,sceneEvents:[...scene.sceneEvents,result.event]};
}

test('P7 Lanzhou: measured shell, offline blueprint, two safe spawns, only the chosen artwork and no duplicate entry',async()=>{
  assert.equal(archive.fingerprint,report.fingerprint);
  assert.equal(archive.manifest.composition.schema,1);
  assert.deepEqual(report.dimensions,{hall:[16,12],courtyard:[12,10],metersPerCell:1.5});
  assert.equal(report.entrance.openingMeters,2.76);
  assert.deepEqual(report.windows.south,{from:[23.7,14.55],to:[24,14.55],width:2.2});
  assert.equal(report.windows.template.length,3);
  assert.deepEqual(listScenePortals({mapPackage:map,scene:fresh()}),[]);
  assert.ok(!archive.svg.includes('portal-enter-courtyard-house'));
  assert.deepEqual(map.spawnPoints.map(p=>[p.id,p.x,p.y]),[['sp-market-gate',18,21],['sp-house-door',27,13.3]]);
  const result=await inspectProject(project);
  assert.deepEqual(result.issues,[]);
  assert.equal(result.counts.slots,12);
  assert.equal(result.counts.openings,6);
  assert.equal(result.counts.roofs,2);
  const inspect=validateMapSource({data:archive.data,svg:archive.svg,assets:archive.files});
  assert.deepEqual(inspect.errors,[]);
  const {owners,project:layout}=readComposition(archive.manifest,archive.files);
  assert.equal(owners.get('gate').id,'east-original');
  assert.equal(owners.get('west-copy-gate').id,'west-copy');
  assert.equal(layout.objects.length,project.objects.length);
  assert.deepEqual(map.features.find(f=>f.id==='west-copy-lattice').interaction.hostFeatureId,'west-copy-west');
  const bundle=blueprintRequest(project,{action:'export',blueprintId:'lanzhou-east-house'}).bundle;
  const brought=blueprintRequest(newProject(),{action:'import',bundle:copy(bundle)});
  assert.equal(brought.blueprint.objects.length,17);
  assert.ok(!brought.blueprint.objects.some(o=>o.kind==='spawn'));
  assert.ok(bundle.images.length<project.images.length);
  assert.deepEqual(await inventory(),before);
  await assert.rejects(exportLanzhouExample(root),/不能位于原区域包/);
});

test('P7 Lanzhou: a real door, both windows, independent roof zones and ordinary furniture',()=>{
  const s=fresh(),a=[27,16.3],b=[27,13.3];
  const resolve=id=>map.features.find(f=>f.id===id);
  assert.deepEqual(both(s,a,b),[false,false]);
  assert.ok(validateDoorInteraction({scene:s,mapPackage:map,feature:resolve('gate'),token:token(a),
    action:'open',source:{role:'player'}}).valid);
  s.featureStates.gate={open:true};
  assert.deepEqual(both(s,a,b),[true,true]);
  assert.deepEqual(both(s,b,a),[true,true]);
  assert.deepEqual(both(s,[9,16.3],[9,13.3]),[false,false]);
  assert.deepEqual(both(s,[26,12.5],[26,9]),[true,true]);
  assert.deepEqual(both(s,[27.5,8],[30,8]),[false,false]);
  for(const [id,from,to] of [['shutter',[24,15.8],[24,13.3]],['lattice',[20.2,11.8],[22.7,11.8]]]){
    const pass=xy=>resolveWindowTraversal({scene:s,token:token(xy),feature:resolve(id),mapPackage:map,source:{role:'player'}});
    assert.deepEqual(both(s,from,to),[false,true]);
    assert.equal(pass(from).kind,'same-map');
    assert.equal(pass(to).kind,'same-map');
    s.featureStates[id]={shuttered:true};
    assert.deepEqual(both(s,from,to),[false,false]);
    assert.equal(pass(from).valid,false);
    delete s.featureStates[id];
  }
  assert.ok(sight(s,[23.7,15.8],[23.7,13.3]));
  const hidden=points=>[...evaluateRoofAutoHideZones({mapPackage:map,observerPoints:points.map(point),
    activeFloorId:floorId,forceMode:'auto'}).hiddenZoneIds].sort();
  assert.deepEqual(hidden([a]),[]);
  assert.deepEqual(hidden([b]),['roof']);
  assert.deepEqual(hidden([[9,10]]),['west-copy-roof']);
  assert.deepEqual(hidden([b,[9,10]]),['roof','west-copy-roof']);
  assert.equal(s.id,'same-town');
  assert.equal(s.tokens[1].x,9);
});

test('P7 Lanzhou: south window light and side breach are local, reversible and survive serialization',()=>{
  const s=fresh();
  const lights=scene=>deriveSceneLightSources(map,scene,{floorId});
  const spill=scene=>{
    const occluders=deriveVisionOccluders(map,scene,deriveSceneState(scene.sceneEvents),{floorId});
    return lightContributionAtPoint({...point([24,15.8]),elevationMeters:1.35},
      lights(scene).filter(l=>l.x===23.1),{occluders,metersPerUnit:1});
  };
  assert.equal(lights(s).length,6);
  assert.ok(spill(s)>0);
  s.featureStates.shutter={shuttered:true};
  assert.equal(spill(s),0);
  const off=edit(s,'lantern','remove',[22.3,11.8],[23.9,13.4]);
  assert.equal(lights(off).length,5);
  assert.ok(lights(off).some(l=>l.x===5.1));
  const a=[30.5,10.5],b=[34.5,10.5];
  assert.deepEqual(both(off,a,b),[false,false]);
  const broken=copy(edit(off,'east','breach',[31.8,9.6],[33.2,11.4]));
  assert.deepEqual(both(broken,a,b),[true,true]);
  assert.deepEqual(both(broken,b,a),[true,true]);
  assert.deepEqual(both(broken,[12.5,10.5],[16.5,10.5]),[false,false]);
  const repaired=edit(broken,'east','repair',[31.8,9.6],[33.2,11.4]);
  assert.deepEqual(both(repaired,a,b),[false,false]);
  assert.deepEqual(both(undoLastSceneEvent(repaired),a,b),[true,true]);
  assert.equal(lights(repaired).length,5);
});

test('P7 Lanzhou: nested four-house block repeated five times, with only two open street ends',async()=>{
  const {project:p,report:r}=await lanzhouExample({houses:20});
  assert.equal(r.households,20);
  assert.equal(r.streetSegments,5);
  assert.deepEqual(r.seams.map(j=>j.at),[[0,18.3],[360,18.3]]);
  assert.ok(r.seams.every(j=>j.kind==='open-road'&&!j.blocking));
  const result=await inspectProject(p);
  assert.deepEqual(result.issues,[]);
  assert.equal(result.counts.openings,60);
  assert.equal(result.counts.lights,60);
  const packed=inspectMapArchive(await buildProjectArchive(p));
  const town=prepareMapPackage({...packed.data,svg:packed.svg});
  assert.equal(town.floors.at(-1).roofAutoHideZones.length,20);
  assert.equal(town.spawnPoints.length,2);
  const stroll=walkingTest(town),s={...fresh(),tokens:[],lights:town.lights};
  for(const x of [72,144,216,288]){
    assert.ok(stroll(s,token([x-3,18.3]),[x+3,18.3]).valid);
    assert.ok(stroll(s,token([x+3,18.3]),[x-3,18.3]).valid);
  }
  const {owners}=readComposition(packed.manifest,packed.files);
  const doors=town.features.filter(f=>f.category==='door');
  assert.equal(new Set(doors.map(f=>owners.get(f.id).id)).size,20);
  const bundle=blueprintRequest(p,{action:'export',blueprintId:'lanzhou-four-houses'}).bundle;
  const master=blueprintRequest(newProject(),{action:'import',bundle:copy(bundle)}).blueprint;
  assert.equal(master.children.length,4);
  assert.deepEqual(await inventory(),before);
});

test('P7 legacy region: two entrance keys never share a room, a remaining PC, GM pin or damage prevent collection',async()=>{
  const hub=await source('district-hub/map.json'),hall=await source('house-template/map.json');
  const street={id:'old-street',sceneKey:'district-hub',mapPackage:{id:hub.id,version:hub.version},tokens:[]};
  const portal=hub.portals.find(p=>p.spawnMode==='lazy-template');
  const world={scenes:[street]};
  const room=buildLazyTemplateInstanceScene({world,sourceScene:street,portal,templateMapPackage:hall});
  world.scenes.push(room);
  assert.equal(findExistingTemplateInstance(world,street,portal),room);
  const another={...portal,id:'other-house',instanceKey:'south-market-house-2'};
  assert.equal(findExistingTemplateInstance(world,street,another),null);
  const back=room.dynamicPortals[0];
  assert.deepEqual([back.x,back.y,back.targetSceneId,back.targetX,back.targetY],[10,12.2,street.id,27,15.8]);
  const exit=(overrides={},remainingTokens=[])=>planTemplateInstanceExit({world,leavingScene:{...room,...overrides},
    remainingTokens,actorsById:new Map([['hero',{id:'hero',type:'pc'}]])});
  assert.equal(exit().recycled,true);
  assert.equal(exit({},[token([10,12.2])]).reason,'players-still-inside');
  assert.equal(exit({pinnedByGm:true}).reason,'pinned-by-gm');
  assert.equal(exit({sceneEvents:[{type:'damage',id:'hit',objectIds:['house-north-wall']}]}).reason,'dirty');
  assert.deepEqual(await inventory(),before);
});

for(const houses of [2,4,20,100])test('A01 Lanzhou street / '+houses,async()=>{
  const {project}=await lanzhouExample({houses,courtyard:true});
  const archive=inspectMapArchive(await buildProjectArchive(project));
  const town=prepareMapPackage({...archive.data,svg:archive.svg});
  const walk=walkingTest(town),s={...fresh(),tokens:[],lights:town.lights};
  const gates=town.features.filter(f=>f.category==='door'&&!['east-side','alcove-gate'].includes(f.id));
  assert.equal(gates.length,houses);
  const go=(a,b,scene=s)=>walk(scene,token(a),b).valid;
  for(const door of gates){
    const [x,y]=door.center,outside=[x,y+1.75],inside=[x,y-1.25];
    assert.equal(go(outside,inside),false,door.id);
    assert.ok(validateDoorInteraction({scene:s,mapPackage:town,feature:door,token:token(outside),
      action:'open',source:{role:'player'}}).valid,door.id);
    s.featureStates[door.id]={open:true};
    assert.ok(go(outside,inside)&&go(inside,outside),door.id);
  }
  assert.equal(Object.keys(s.featureStates).length,houses);
  const alley=[34.5,10.3],hall=[31.5,10.3],room=[30,7.3],threshold=[30,10.3];
  assert.ok(!go(alley,hall)&&!go(threshold,room));
  s.featureStates['east-side']={open:true};
  assert.ok(go(alley,hall)&&go(hall,[27,13.3])&&!go(threshold,room));
  s.featureStates['alcove-gate']={open:true};
  assert.ok(go(threshold,room)&&go(hall,alley));
  const returned=copy(s);
  assert.ok(go([27,16.3],[27,13.3],returned)&&go(threshold,room,returned));
});
