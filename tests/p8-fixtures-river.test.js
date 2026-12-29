import test from 'node:test';
import assert from 'node:assert/strict';
import { riverInnProject, moveRiverAnnex, riverMoveRequest, riverTrial, verifyRiverMove } from '../scripts/map-p8-river-inn.mjs';
import { verifyRiverArchive, riverDigest } from '../scripts/desktop-river-inn.mjs';
import { blueprintStudioRequest } from '../deployment/local-server/blueprint-studio.mjs';
import { studioRequest } from '../src/map-editor/rehearsal.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { rectangle, editHistory } from '../src/map-editor/project.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { deriveSceneState } from '../src/engine/state.js';
import { inspectableFeaturesAtPoint } from '../src/engine/feature-selection.js';
import { createNavigationGrid, NAVIGATION_CELL_FLAGS as flags } from '../src/engine/navigation.js';
import { pointInPolygon } from '../src/engine/geometry.js';
import { terrainElevationAt } from '../src/elevation/model.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';

const original=await riverInnProject(),saved=JSON.stringify(original);
const project=moveRiverAnnex(JSON.parse(saved)),archive=await buildProjectArchive(project);
const decode=bytes=>{
  const {data,svg}=inspectMapArchive(bytes);
  return prepareMapPackage({...data,svg});
};
const map=decode(archive);
const find=(p,id)=>p.objects.find(o=>o.id===id);

test('A01 River Inn: re-open, relocate one rotated building, rehearse six, export a self-contained map',async()=>{
  const request=riverMoveRequest();
  const preview=await blueprintStudioRequest({project:JSON.parse(saved),request});
  assert.ok(preview.preview.ok);
  const moved=await blueprintStudioRequest({project:JSON.parse(saved),request:{...request,confirm:preview.preview.token}});
  assert.ok(moved.preview.confirmed);
  assert.deepEqual(moved.check.issues,[]);
  verifyRiverMove(original,moved.project);
  assert.deepEqual(moved.project.objects,project.objects);
  assert.deepEqual(project.instances.filter(i=>i.blueprintId==='bp-shop').map(i=>i.id),['east-child-guest-1']);
  assert.equal(project.instances.find(i=>i.id==='guest-1').blueprintId,'guest');
  for(const id of ['street','street-lamp'])assert.ok(find(project,id)&&find(project,'east-'+id));
  const trial=await riverTrial(request=>studioRequest({project,request}));
  assert.deepEqual([trial.party,trial.groundLights,trial.upperLights,trial.repairEvents],[6,15,6,2]);
  assert.equal(JSON.stringify(original)===saved,true);
  const ref=verifyRiverArchive(archive,riverDigest(archive).toUpperCase());
  assert.equal(ref.embeddedAssets,31);
  assert.equal(ref.lights,21);
  assert.throws(()=>verifyRiverArchive(archive,''),/sender SHA-256/);
  assert.throws(()=>verifyRiverArchive(archive.subarray(1),ref.sha256),/archive bytes differ/);
});

function room(scenario=map) {
  const scene={id:'inn',mapPackage:{id:scenario.id,version:scenario.version},
    tokens:[],sceneEvents:[],featureStates:{},lights:scenario.lights};
  const world={activeSceneId:'inn',scenes:[scene],actors:[]};
  const authority=createMovementAuthority(()=>scenario);
  const state=()=>deriveSceneState(scene.sceneEvents);
  function edit(mode,featureId,x,y,r,floorId='L4-1') {
    const change=previewEnvironment(scene,scenario,{version:4,mode,scope:'one',featureId,floorId,
      origin:{x,y},shape:'polygon',points:rectangle([x-r,y-r],[x+r,y+r])},'env-river-'+scene.sceneEvents.length);
    assert.deepEqual(change.conflicts,[]);
    assert.equal(change.picked,featureId);
    assert.deepEqual(change.changed.map(o=>o.id),[featureId]);
    assert.ok(change.event);
    scene.sceneEvents.push(change.event);
  }
  function path(start,end,floorId='L4-1') {
    const elevationMeters=scenario.floors.find(f=>f.id===floorId).baseElevationMeters;
    const point=([x,y])=>({x,y,floorId,elevationMeters});
    const eye=p=>({...point(p),elevationMeters:elevationMeters+1.5});
    const token={id:'probe',actorId:'visitor',placement:'map',diameterMeters:1,...point(start)};
    scene.tokens=[token];
    const move=authority({state:{preferences:{worldV2:world}},world,scene,token,origin:token,
      waypoints:[{x:end[0],y:end[1],elevationMeters}],capabilities:{canMove:true},includeSegments:true});
    const occluders=deriveVisionOccluders(scenario,scene,state(),{floorId});
    const clear=inspectLineOfSight({from:eye(start),to:eye(end),metersPerUnit:1,occluders}).clear;
    scene.tokens=[];
    return {pass:[move.valid,clear],dest:move.supportedRoute?.at(-1)};
  }
  return {scene,state,edit,path};
}
const blocked=[false,false],clear=[true,true];

test('A04 River Inn: independent guest doors, sealed corners and both directions on a rotated stair',()=>{
  const {scene,state,edit,path}=room();
  const doors=()=>[8.5,20.5,32.5].map(x=>path([x,14.5],[x,11.5],'upper').pass);
  assert.deepEqual(doors(),[blocked,blocked,blocked]);
  edit('remove','guest-1-upper-gate',20.5,12.8,1,'upper');
  assert.deepEqual(state().destroyedObjectIds,['guest-1-upper-gate']);
  assert.deepEqual(doors(),[blocked,clear,blocked]);
  assert.deepEqual(path([22.5,14.5],[22.5,11.5],'upper').pass,blocked);
  assert.deepEqual(path([20.5,14.5],[20.5,11.5]).pass,blocked);
  edit('repair','guest-1-upper-gate',20.5,12.8,1,'upper');
  assert.deepEqual(doors(),[blocked,blocked,blocked]);
  assert.deepEqual(path([93,4],[95,6]).pass,blocked);
  const gate=()=>path([93,10.5],[95.5,10.5]).pass;
  assert.deepEqual(gate(),blocked);
  scene.featureStates['annex-gate']={open:true};
  assert.deepEqual(gate(),clear);
  assert.deepEqual(path([8.5,14.5],[8.5,11.5]).pass,blocked);
  const shutter=()=>path([93,7.5],[95.5,7.5]).pass;
  scene.featureStates['annex-shutter']={shuttered:false};
  assert.deepEqual(shutter(),[false,true]);
  scene.featureStates['annex-shutter'].shuttered=true;
  assert.deepEqual(shutter(),blocked);
  assert.equal(find(project,'annex-sconce').fixtureId,'annex-hall-west');
  assert.deepEqual(find(project,'annex-sconce').at,[99,5.75]);
  const stair=find(project,'annex-stairs');
  assert.equal(path(stair.start,stair.end).dest.floorId,'upper');
  assert.equal(path(stair.end,stair.start,'upper').dest.floorId,'L4-1');
  assert.ok(path(stair.end,[101.5,12.5],'upper').pass[0]);
  assert.ok(path(stair.start,[95.5,12.5]).pass[0]);
});

test('A05 River Inn: reorder overlapping layers, select only the road and mend a local patch',async()=>{
  const history=editHistory(project),objects=history.project.objects.slice();
  const pos=objects.findIndex(o=>o.id==='bank');
  assert.equal(objects[pos+1].id,'paving');
  [objects[pos+1],objects[pos]]=[objects[pos],objects[pos+1]];
  history.apply({objects});
  history.undo();
  assert.equal(history.project.objects[pos].id,'bank');
  history.redo();
  assert.equal(history.project.objects[pos].id,'paving');
  const reversed=decode(await buildProjectArchive(history.project));
  const onRoad={x:58,y:33};
  assert.equal(createNavigationGrid(map).cellFlags(onRoad)&flags.crater,0);
  assert.ok(createNavigationGrid(reversed).cellFlags(onRoad)&flags.crater);
  assert.ok(inspectableFeaturesAtPoint(onRoad,reversed.features).some(o=>o.id==='paving'));
  const {state,edit}=room(reversed);
  const cut=x=>state().clipHits.some(h=>h.featureId==='paving'&&pointInPolygon([x,33],h.polygon));
  edit('breach','paving',58,33,1.5);
  assert.ok(cut(57)&&cut(58)&&cut(59));
  edit('repair','paving',58,33,.5);
  assert.deepEqual(state().damagedFeatureIds,['paving']);
  assert.ok(cut(57)&&!cut(58)&&cut(59));
  edit('repair','paving',58,33,1.5);
  assert.deepEqual(state().damagedFeatureIds,[]);
});

test('A05 River Inn: freehand landscape, bridge, trunk, canopy and ordinary furniture',()=>{
  const {path}=room();
  assert.ok(find(project,'hill').points.length>4&&find(project,'pond').points.length>4);
  assert.equal(terrainElevationAt({x:76,y:30},map),3);
  assert.equal(terrainElevationAt({x:69,y:30},map),0);
  const nav=createNavigationGrid(map);
  assert.ok(nav.cellFlags({x:16,y:31})&flags.water);
  assert.equal(path([16,37],[16,25]).pass[0],false);
  assert.equal(path([8.5,37],[8.5,25]).pass[0],true);
  assert.deepEqual(path([82,31],[92,31]).pass,blocked);
  assert.deepEqual(path([82,29],[92,29]).pass,clear);
  assert.deepEqual(path([84,41],[92,41]).pass,clear);
});
