import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { P8_KINDS, writeP8Fixtures } from '../scripts/map-p8-fixtures.mjs';
import { travelRoute, comparePolicies, probeTargets } from '../scripts/p8-walk.mjs';
import { calibratedGrid, gridCenter } from '../src/engine/tactical-grid.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { readComposition } from '../src/map-editor/composition.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { deriveSceneState } from '../src/engine/state.js';
import { evaluateRoofAutoHideZones } from '../src/engine/floors.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';

function walking(map) {
  const authority=createMovementAuthority(()=>map);
  return (points,{floorId='L4-1',elevationMeters=0,open=[],states={},events=[]}={})=>{
    const [x,y]=points[0],token={id:'probe',actorId:'hero',placement:'map',x,y,floorId,diameterMeters:1,elevationMeters};
    const featureStates={...Object.fromEntries(open.map(id=>[id,{open:true}])),...states};
    const scene={id:'trial',mapPackage:{id:map.id,version:map.version},tokens:[token],featureStates,sceneEvents:events};
    const world={activeSceneId:scene.id,scenes:[scene],actors:[]};
    const waypoints=points.slice(1).map(([x,y])=>({x,y,elevationMeters}));
    return authority({state:{preferences:{worldV2:world}},world,scene,token,origin:token,waypoints,
      capabilities:{canMove:true},includeSegments:true});
  };
}

const point=([x,y])=>({x,y,elevationMeters:1.5,floorId:'L4-1'});
const sizes={
  small:[2,0,0,5],city10:[10,0,0,25],city20:[20,0,0,50],
  city50:[50,8,0,133],city100:[100,18,0,268],mixed:[20,0,1,93],towers:[0,0,2,86],
};

function checkHouse(map,meta,walk) {
  const [h,neighbor]=meta.houses;
  const test=(scene,path,expected)=>{
    const occluders=deriveVisionOccluders(map,scene,deriveSceneState(scene.sceneEvents),{floorId:meta.floorId});
    const clear=inspectLineOfSight({from:point(path[0]),to:point(path[1]),occluders,metersPerUnit:1}).clear;
    const pass=walk(path,{states:scene.featureStates,events:scene.sceneEvents}).valid;
    assert.deepEqual([pass,clear],expected);
  };
  const s={id:'block',tokens:[],featureStates:{},sceneEvents:[],lights:map.lights};
  const doorway=[h.outside,h.inside];
  test(s,doorway,[false,false]);
  s.featureStates[h.doorId]={open:true};
  test(s,doorway,[true,true]);
  test(s,[neighbor.outside,neighbor.inside],[false,false]);
  test(s,h.windowPath,[false,true]);
  s.featureStates[h.windowId]={shuttered:true};
  test(s,h.windowPath,[false,false]);
  test(s,h.breachPath,[false,false]);
  for(const mode of ['breach','repair']) {
    const change=previewEnvironment(s,map,{version:4,mode,scope:'one',featureId:h.wallId,floorId:meta.floorId,
      origin:{...point(h.breach),elevationMeters:0},shape:'polygon',points:h.breachPolygon},'env-p8-'+mode);
    assert.deepEqual(change.conflicts,[]);
    assert.ok(change.event);
    s.sceneEvents.push(change.event);
    test(s,h.breachPath,[mode==='breach',mode==='breach']);
    test(s,neighbor.breachPath,[false,false]);
  }
  const roofs=pos=>[...evaluateRoofAutoHideZones({mapPackage:map,observerPoints:[point(pos)],
    activeFloorId:meta.floorId,forceMode:'auto'}).hiddenZoneIds];
  assert.deepEqual(roofs(h.outside),[]);
  assert.deepEqual(roofs(h.inside),[h.roofId]);
}

function checkWalk(map,meta) {
  const walk=walking(map);
  assert.deepEqual(meta.loop[0],meta.spawn);
  assert.deepEqual(meta.loop.at(-1),meta.spawn);
  if(meta.houses.length) {
    assert.equal(walk(meta.loop.slice(0,4)).valid,false);
    checkHouse(map,meta,walk);
  }
  const open=meta.houses.map(h=>h.doorId);
  for(let n=0;n<meta.loop.length-1;n+=40) {
    const result=walk(meta.loop.slice(n,n+41),{open});
    assert.ok(result.valid,result.reason);
  }
  for(const {stairs:s} of meta.houses)if(s) {
    assert.equal(walk([s.from,s.to]).supportedRoute.at(-1).floorId,s.targetFloorId);
    assert.equal(walk([s.to,s.from],{floorId:s.targetFloorId,elevationMeters:3}).supportedRoute.at(-1).floorId,s.floorId);
  }
  if(meta.basement) {
    const b=meta.basement;
    assert.equal(walk([b.from,b.to],{floorId:b.floorId,elevationMeters:-3}).supportedRoute.at(-1).floorId,b.targetFloorId);
    assert.equal(walk([b.to,b.from]).supportedRoute.at(-1).floorId,b.floorId);
  }
  for(const tower of meta.towers) {
    const {route,stairs,openForTrip}=tower;
    assert.equal(stairs.length,19);
    assert.equal(walk(route).valid,false);
    const levels=[meta.floorId,...stairs.map(s=>s.targetFloorId)];
    for(const up of [true,false]) {
      const path=up?route:route.toReversed();
      const result=walk(path,{open:openForTrip,floorId:up?meta.floorId:levels.at(-1),elevationMeters:up?0:57});
      assert.ok(result.valid,result.reason);
      const last=result.supportedRoute.at(-1);
      assert.deepEqual([last.x,last.y],path.at(-1));
      assert.deepEqual([...new Set(result.supportedRoute.map(p=>p.floorId))],up?levels:levels.toReversed());
    }
  }
}

test('P8 stress maps: compile real art, verify route metadata and reject existing files',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'rpgmap-p8-fixtures-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  const records=await writeP8Fixtures(dir);
  assert.deepEqual(records.map(r=>r.kind),P8_KINDS);
  await assert.rejects(writeP8Fixtures(dir,['small']),/输出目录须为空/);
  await assert.rejects(writeP8Fixtures(dir,['../foreign']),/样图编号/);
  let street;
  for(const record of records)await t.test(record.kind,async()=>{
    const file=name=>readFile(join(dir,record.kind,name));
    const project=JSON.parse(await file('project.rpgmap-project.json'));
    const meta=JSON.parse(await file('meta.json'));
    const archive=inspectMapArchive(await file('map.rpgmap'));
    assert.equal(archive.fingerprint,record.fingerprint);
    assert.equal(meta.fingerprint,archive.fingerprint);
    assert.equal(meta.kind,record.kind);
    assert.equal(meta.stats.objects,project.objects.length);
    assert.ok(meta.stats.objects<=2000&&meta.stats.images<=64&&meta.stats.lights<=512);
    assert.ok(!meta.warnings.some(i=>i.blocking));
    const map=prepareMapPackage({...archive.data,svg:archive.svg});
    const [units,lofts,towers,lights]=sizes[meta.kind];
    assert.equal(meta.houses.length,units);
    assert.equal(meta.houses.filter(h=>h.stairs).length,lofts);
    assert.equal(meta.towers.length,towers);
    assert.equal(map.lights.length,lights);
    assert.equal(meta.stats.checked,lofts+towers*19+Number(Boolean(meta.basement)));
    if(meta.kind==='city100')assert.ok(meta.warnings.some(w=>/接近/.test(w.message)));
    if(meta.kind==='city20') {
      const {path,visits}=travelRoute(meta,archive.data);
      assert.deepEqual(path,meta.loop);
      assert.equal(path.length,105);
      assert.equal(visits[10].table,meta.rare.featureId);
      assert.equal(new Set(visits.map(v=>v.house.lot)).size,20);
      const grid=calibratedGrid(archive.data),probe=probeTargets(archive.data,meta.houses.at(-1));
      assert.deepEqual(probe,{inside:[174,34.3],outside:[178.5,34.3],windowOutside:[168,40.3],windowInside:[168,37.3]});
      for(const [x,y] of [...path,...Object.values(probe)])assert.deepEqual(gridCenter({x,y},grid),{x,y});
    }
    if(units) {
      if(units>=10)assert.deepEqual(meta.street,street??=meta.street);
      assert.equal(meta.source.length,3);
      const {rare}=meta;
      assert.equal(rare.roofId,meta.houses.at(-1).roofId);
      assert.ok(archive.files.has(rare.path));
      assert.deepEqual(map.interiorDetails.find(d=>d.id===rare.featureId),{id:rare.featureId,zone:rare.roofId});
      const texture=project.objects.find(o=>o.id===rare.featureId).texture;
      assert.equal(project.objects.filter(o=>o.texture===texture).length,1);
      const {owners,project:reopened}=readComposition(archive.manifest,archive.files);
      assert.equal(owners.get(rare.featureId).id,meta.houses.at(-1).instanceId);
      assert.equal(reopened.objects.find(o=>o.id===rare.featureId).texture,texture);
      const lamps=new Set(map.lights.map(l=>l.id));
      assert.ok(meta.houses.every(h=>h.lightIds.every(id=>lamps.has(id))));
    }
    checkWalk(map,meta);
  });
});

test('P8 walk: report per-policy differences and do not infer equivalence from one group',()=>{
  const sample=(mode,sequence)=>({mode,laps:sequence.split('').map(semantic=>({semantic}))});
  const a=sample('visible','aabbb'),b=sample('prefetch','aabbb');
  assert.equal(comparePolicies([a]).equivalent,null);
  assert.equal(comparePolicies([a,b]).equivalent,true);
  const mismatch=comparePolicies([a,b,sample('full','aabbc')]);
  assert.equal(mismatch.equivalent,false);
  assert.equal(mismatch.continuity[2].sameEdited,false);
});
