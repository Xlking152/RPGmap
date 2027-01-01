import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtemp, rm, realpath, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { preview } from '../scripts/check-development-maps.mjs';
import { discoverDevelopmentMaps, townSource, verifyIdentity } from '../scripts/development-maps.mjs';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { walkingTest } from '../src/map-editor/inspection.js';
import { deriveSceneState } from '../src/engine/state.js';
import { resolveWindowTraversal } from '../src/interaction/window-authority.js';
import { validateDoorInteraction } from '../src/interaction/door-authority.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';
import { buildLazyTemplateInstanceScene, findExistingTemplateInstance, planTemplateInstanceExit } from '../src/engine/portals.js';

const floorId='L4-1';
const pawn=(x,y)=>({id:'hero-token',actorId:'hero',placement:'map',floorId,x,y,diameterMeters:1,elevationMeters:0});
const prepare=s=>prepareMapPackage({...s.data,svg:s.svg});
const fresh=()=>({id:'demo',sceneEvents:[],tokens:[],fields:[],featureStates:{}});
function visible(map,scene,from,to) {
  const occluders=deriveVisionOccluders(map,scene,deriveSceneState(scene.sceneEvents),{floorId});
  const eye=([x,y])=>({x,y,floorId,elevationMeters:1.5});
  return inspectLineOfSight({from:eye(from),to:eye(to),occluders,metersPerUnit:1}).clear;
}
test('developer catalogue: eight fresh installs, restart, doors and full city route baseline',async()=>{
  const dir=await mkdtemp(join(await realpath(tmpdir()),'rpgmap-dev-export-'));
  try {
    const report=await preview(dir);
    assert.equal(report.maps.length,8);
    assert.equal(report.compatibilityOnly.id,'lanzhou-region');
    assert.equal(report.compatibilityOnly.paths,296);
    assert.ok(!report.maps.some(m=>m.id===report.compatibilityOnly.id));
    assert.equal(report.cache,false);
    for(const m of report.maps) {
      assert(m.assets.length && m.checked.some(c=>c.refs.length && c.spawn),m.id);
    }
    const entries=await discoverDevelopmentMaps(dir);
    const inn=prepare(entries.find(e=>e.spec.id==='frontier-tavern-inn').inspected);
    assert.equal(inn.svg.match(/<clipPath id="bench-[13]-[ns]"/g)?.length,4);
    for (const {inspected:{data,svg}} of entries) {
      const lampIds=[...svg.matchAll(/data-lamp-for="([^"]+)"/g)].map(m=>m[1]);
      assert.deepEqual(lampIds.sort(),data.lights.map(l=>l.id).sort(),data.id+' lamps');
    }
    const feature=inn.features.find(f=>f.id==='tavern-main-door');
    const scene=fresh(), walk=walkingTest(inn);
    const a=[18,20.5],b=[18,17.5];
    const pass=(s,u,v)=>walk(s,pawn(...u),v).valid;
    assert(!pass(scene,a,b));
    assert(!visible(inn,scene,a,b));
    const allow=t=>validateDoorInteraction({scene,mapPackage:inn,feature,token:t,action:'open',source:{role:'player'}}).valid;
    assert(allow(pawn(...a)) && !allow(pawn(1,1)));
    scene.featureStates[feature.id]={open:true};
    const saved=JSON.parse(JSON.stringify(scene));
    assert(pass(saved,a,b) && pass(saved,b,a) && visible(inn,saved,a,b));
    const current=entries.find(m=>m.spec.id==='m7-layout-capital'),town=current.spec;
    const {svg,data}=current.inspected;
    assert.equal(data.lights.length,136);
    assert.doesNotMatch(svg,/light-west-copy|fill="#fbce7c" stroke="#573221"/);
    assert.equal(svg.match(/data-reed-bed="true"/g)?.length,4);
    assert.match(svg,/\.sandbar \{ fill: url\(#studio-sandbar\)/);
    for (const kind of ['pass-wall','yamen-compound-wall'])
      assert.ok(svg.includes('.'+kind+' { fill: url(#generated-wall-stone)'));
    assert.ok(svg.includes('.ruin-foundation { fill: url(#studio-rubble)'));
    assert.equal(current.inspected.data.width,6000);
    assert.equal(current.inspected.data.height,5000);
    assert.equal(current.inspected.data.spawnPoints[0].id,'spawn_residential_lane');
    for(const change of [{id:'other'},{version:'1.4.2'},{fingerprint:'changed'}])
      assert.throws(()=>verifyIdentity({...town,...change},current.inspected),/mismatch/);
    await writeFile(join(dir,'duplicate.rpgmap'),current.bytes,{flag:'wx'});
    await assert.rejects(discoverDevelopmentMaps(dir),/重复/);
    await unlink(join(dir,'duplicate.rpgmap'));
    await unlink(join(dir,town.filename));
    await assert.rejects(discoverDevelopmentMaps(dir),/缺失/);
    await writeFile(join(dir,town.filename),entries[1].bytes,{flag:'wx'});
    await assert.rejects(discoverDevelopmentMaps(dir),/id mismatch/);
  } finally {
    if(await realpath(dir)===dir) await rm(dir,{recursive:true,maxRetries:4});
  }
});

test('town04 house keeps shutter, vision, traversal, multi-door return and collection semantics',async()=>{
  const {scenes}= (await townSource()).inspected;
  const map=prepare(scenes.get('house-template')),hub=prepare(scenes.get('district-hub'));
  const street={id:'street',sceneKey:'district-hub',mapPackage:{id:hub.id,version:hub.version},tokens:[]};
  const world={scenes:[street]};
  const portal=id=>hub.portals.find(p=>p.id===id);
  const room=buildLazyTemplateInstanceScene({world,sourceScene:street,sourceMap:hub,portal:portal('portal-enter-courtyard-house'),templateMapPackage:map});
  world.scenes.push(room);
  assert.equal(findExistingTemplateInstance(world,street,portal('south-west')),room);
  assert.equal(findExistingTemplateInstance(world,street,portal('south-neighbor')),null);
  assert.equal(room.dynamicPortals.length,2);
  const exit=(overrides={},remainingTokens=[])=>planTemplateInstanceExit({world,leavingScene:{...room,...overrides},
    remainingTokens,actorsById:new Map([['hero',{id:'hero',type:'pc'}]])});
  assert(exit().recycled);
  assert.equal(exit({},[pawn(10,12.2)]).reason,'players-still-inside');
  assert.equal(exit({pinnedByGm:true}).reason,'pinned-by-gm');
  assert.equal(exit({sceneEvents:[{type:'damage',id:'hit',objectIds:['house-north-wall']}]}).reason,'dirty');
  const scene=fresh();
  for(const x of [5.9,14.1]){
    const feature=map.features.find(f=>f.center?.x===x);
    const a=[x,12],b=[x,15];
    const pass=u=>resolveWindowTraversal({scene,token:pawn(...u),feature,mapPackage:map,source:{role:'player'}});
    assert(!walkingTest(map)(scene,pawn(...a),b).valid);
    assert(visible(map,scene,a,b));
    assert.equal(pass(a).kind,'same-map');
    assert.equal(pass(b).kind,'same-map');
    scene.featureStates[feature.id]={shuttered:true};
    assert(!visible(map,scene,a,b));
    assert(!pass(a).valid);
  }
});
