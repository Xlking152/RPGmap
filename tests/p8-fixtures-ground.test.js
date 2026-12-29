import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveSceneState, undoLastSceneEvent } from '../src/engine/state.js';
import { box, clip, cut, join, merge, simpleRings, substantial } from '../src/engine/damage-space.js';
import { previewEnvironment, surfaceState } from '../src/scene/environment-change.js';
import { terrainElevationAt } from '../src/elevation/model.js';

const floorId='L4-1';
const map={id:'test-ground',version:'1.0.0',width:120,height:40,metersPerUnit:1,
  floors:[{id:floorId,name:'street',baseElevationMeters:0}],features:[],lights:[]};
const ring=(x,r=1)=>box(x-r,10-r,x+r,10+r);
const edit=(mode,x,r=1,extra={})=>({version:4,mode,floorId,origin:{x,y:10},depth:1.5,
  scope:'current',shape:'polygon',points:ring(x,r),...extra});
const reload=o=>JSON.parse(JSON.stringify(o));
function campaign() {
  const scene={id:'ground',tokens:[],featureStates:{},lights:[],fields:[],sceneEvents:[]};
  const state=()=>deriveSceneState(scene.sceneEvents);
  const z=(...xs)=>xs.map(x=>terrainElevationAt({x,y:10},map,state()));
  function apply(request) {
    const id='env-edit-'+scene.sceneEvents.length;
    const old=JSON.stringify(scene.sceneEvents);
    const preview=previewEnvironment(scene,map,request,id);
    assert.equal(JSON.stringify(scene.sceneEvents),old);
    assert.deepEqual(preview.conflicts,[]);
    assert.ok(preview.event);
    scene.sceneEvents.push(reload(preview.event));
    return preview;
  }
  return {scene,state,z,apply};
}

// The reference resolves every paint layer across the full map, even when
// looking at just one pit. A local edit must produce the same ordered pieces.
function fullSurface(state) {
  const layers=state.l0DepthBands.map(b=>({tier:'L0',polygon:b.polygon,pitDepthMeters:Math.abs(b.depthMeters),
    hits:b.hitCount,damageType:state.craterRegions.findLast(r=>substantial(clip(b.polygon,r.polygon)))?.damageType||''}));
  let filled=merge(layers.map(l=>l.polygon));
  for(const l of state.l1Regions.slice().reverse()){
    for(const polygon of simpleRings(cut(l.polygon,filled)))layers.push({tier:'L1',polygon,damageType:l.damageType||''});
    filled=join(filled,l.polygon);
  }
  return layers;
}
function sameSurface(state,brush) {
  const relevant=row=>substantial(clip(row.polygon,brush));
  const initial=fullSurface(state);
  assert.deepEqual(surfaceState(state),initial,'A full preset must retain every layer');
  assert.deepEqual(surfaceState(state,brush).filter(relevant),initial.filter(relevant));
}

test('P8: local pit edits keep distant events, source trim indices, depth, ordering and undo',()=>{
  const {scene,state,z,apply}=campaign();
  for(let i=0;i<20;i++)apply(edit('pit',4+i*5,1,{depth:1+i*.25}));
  apply(edit('to_rubble',108,3));
  const before=reload(scene);
  const original=state();
  assert.equal(original.craterRegions.length,20);
  assert.ok(original.l1Regions.length);
  assert.equal(surfaceState(original,ring(64,.5)).length,1);
  sameSurface(original,ring(64,.5));
  const request=edit('deepen',64,.5,{depth:.25});
  const first=apply(request);
  const {trimGround,ground}=first.event.precision;
  const index=original.craterRegions.findIndex(r=>r.eventId==='cut-env-edit-12');
  assert.ok(index>0);
  assert.deepEqual(trimGround.map(r=>[r.index,r.eventId]),[[index,'cut-env-edit-12']]);
  assert.deepEqual(ground.map(r=>[r.pitDepthMeters,r.hits]),[[4.25,2]]);
  assert.deepEqual(z(4,59,63.25,64,64.75,69,99),[-1,-3.75,-4,-4.25,-4,-4.25,-5.75]);
  const remote=s=>s.craterRegions.filter(row=>!substantial(clip(row.polygon,ring(64,1.2))));
  assert.deepEqual(remote(state()),remote(original));
  assert.deepEqual(state().l1Regions,original.l1Regions);
  const restored=undoLastSceneEvent(reload(scene));
  assert.deepEqual(restored.sceneEvents,before.sceneEvents);
  assert.deepEqual(deriveSceneState(restored.sceneEvents),original);
  assert.deepEqual(previewEnvironment(restored,map,request,'env-edit-21'),first);
});

test('P8: clipping keeps neighbouring and overlaid rubble in paint order, including the opening baseline',()=>{
  const {scene,state,z,apply}=campaign();
  apply(edit('to_rubble',12,3));
  apply(edit('to_rubble',9,2));
  apply(edit('pit',12,1.5,{depth:2,residue:'fire'}));
  apply(edit('pit',58,1));
  scene.openingEnvironment={sceneEvents:reload(scene.sceneEvents)};
  const opening=state();
  for(const brush of [ring(10,4),ring(15,1),ring(58),ring(40)])sameSurface(opening,brush);
  apply(edit('deepen',12,1,{depth:.75}));
  assert.deepEqual(z(12,58),[-2.75,-1.5]);
  apply(edit('repair',12,.5,{ground:true,baseline:'opening'}));
  assert.deepEqual(z(11.25,12,12.75,58),[-2.75,-2,-2.75,-1.5]);
  sameSurface(state(),ring(12,3));
  const previous=state();
  apply(edit('to_rubble',58,2));
  assert.deepEqual(z(12,58),[-2,-1.5]);
  assert.deepEqual(state().craterRegions,previous.craterRegions);
  sameSurface(state(),ring(58,2));
});

test('P8: the last overlapping material is resolved on the whole band, even outside the brush',()=>{
  const state={l0DepthBands:[{polygon:ring(20,4),depthMeters:-2,hitCount:3}],
    craterRegions:[{polygon:ring(18),damageType:'fire'},{polygon:ring(22),damageType:'cold'},
      {polygon:ring(80),damageType:'acid'}],l1Regions:[]};
  const brush=ring(18,.5);
  sameSurface(state,brush);
  assert.equal(surfaceState(state,brush)[0].damageType,'cold');
  assert.deepEqual(surfaceState(state,ring(42)),[]);
  assert.deepEqual(surfaceState(null,brush),[]);
});
