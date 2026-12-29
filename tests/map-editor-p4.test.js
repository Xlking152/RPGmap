import test from 'node:test';
import assert from 'node:assert/strict';
import {buildStandardMapFromSource} from '../scripts/build-standard-map.mjs';
import {pointInPolygon,polygonArea} from '../src/engine/geometry.js';
import {supportAt} from '../src/engine/support.js';
import {terrainElevationAt} from '../src/elevation/model.js';
import {walkingRoute} from '../src/movement/support-route.js';
import {createNavigationGrid,inspectDirectNavigationPath,NAVIGATION_CELL_FLAGS as flags} from '../src/engine/navigation.js';
import {deriveVisionOccluders,inspectLineOfSight} from '../src/spatial/kernel.js';
import {deriveSceneState,exportSave} from '../src/engine/state.js';
import {previewEnvironment} from '../src/scene/environment-change.js';
import {box} from '../src/engine/damage-space.js';
const floorId='L4-1', upper='L4-2', top='L4-3';
const pawn=(id,floorId,x,y,elevationMeters,extra={})=>({id,actorId:id,actorLink:true,name:'secret-'+id,floorId,x,y,elevationMeters,diameterMeters:1,placement:'map',...extra});
const slab=box(2,2,26,22);
function feature(id,category,floorId,polygon,tags={}) {
  return {id,name:id,category,floorId,layer:'L4',geometry:{type:'polygon',points:polygon.slice(0,-1)},mode:'clip',
    destructible:{enabled:true,material:'stone'},capabilities:{destructible:true,
      navigation:{blocks:category==='wall',blockingHeightMeters:2.6,passableWhenDestroyed:true},
      vision:{occluder:category==='wall',blockingHeightMeters:2.6}},...tags};
}
function three(){
  const floors=[floorId,upper,top,'roof'].map((id,i)=>({id,name:id,baseElevationMeters:3*i,
    ...(i?{floorSlab:{polygon:slab}}:{}),...(i===3?{kind:'roof',roofAutoHideZones:[{polygon:slab}]}:{})}));
  return {id:'city',version:'1.0.0',width:36,height:30,metersPerUnit:1,floors,
    features:[...floors.slice(0,3).map(f=>feature(f.id+'-wall','wall',f.id,box(4,4,24,5))),
      feature('table','prop',floorId,box(10,4,12,6),{material:'wood'}),
      feature('safe','tree',floorId,box(10,6,12,8),{destructible:false})],
    lights:[{id:'torch',floorId,x:11,y:5,elevationMeters:1,preset:'normal',state:'lit',attachedFeatureId:'table'}]};
}
const edit=(patch={})=>({version:4,mode:'breach',origin:{x:11,y:4.5},floorId,...patch});
const blast=edit({origin:{x:12,y:12},floorId:top,layers:2,scope:'down',slabs:true});
import {resolveEffectiveSceneLights} from '../src/vision/lighting-model.js';
import {applyWorldOperations,projectWorldOperationState,createWorldOperationPatch,applyWorldOperationPatch} from '../src/world/operations.js';
import {infiniteHorrorRuleset as ruleset} from '../src/rulesets/infinite-horror/index.js';
import {documentWritesToWorldOperations,worldOperationsToDocumentWrites} from '../src/documents/protocol.js';
import {previewPreset,captureEnvironment,materializeEnvironment} from '../src/scene/environment-presets.js';
import {projectStateForAudience} from '../src/vision/audience.js';
import {normalizeWorldV2} from '../src/world/model.js';
const world=state=>state.preferences.worldV2;
const scene=state=>world(state).scenes.find(s=>s.id===world(state).activeSceneId);
const logs=state=>state.preferences.chatSystem.messages;
function host(map,tokens=[],patch={}) {
  const actors=tokens.map(t=>({id:t.actorId,type:'pc',name:t.name,system:{hp:35,energy:20},effects:[]}));
  const ws=normalizeWorldV2({schemaVersion:4,id:'world',name:'World',ruleset:{id:ruleset.id,version:ruleset.version},
    activeSceneId:'s',actors,scenes:[{id:'s',name:'Inn',tokens,sceneEvents:[],mapPackage:{id:map.id,version:map.version},...patch}]},{mapPackage:map});
  const start=projectWorldOperationState({preferences:{worldV2:ws}});
  function apply(st,type,payload,role='gm'){
    const sceneId=world(st).activeSceneId;
    const writes=worldOperationsToDocumentWrites([{type,payload:{sceneId,...payload}}],{worldId:'world',sceneId});
    return applyWorldOperations(st,documentWritesToWorldOperations(writes),{ruleset,mapPackage:map,source:{role}}).state;
  }
  const preview=(st,env,resolutionId='env-test')=>previewEnvironment(scene(st),map,env,resolutionId);
  const commit=(st,environment,resolutionId)=>apply(st,'scene.area.resolve',{environment,resolutionId,
    guard:preview(st,environment,resolutionId).guard});
  const undo=(st,resolutionId)=>apply(st,'scene.area.undo',{resolutionId});
  const peek=(st,req)=>previewPreset(world(st),scene(st),map,req);
  const preset=(st,req)=>apply(st,'scene.environment.preset',req);
  const reset=(st,req)=>apply(st,'scene.environment.reset',{...req,guard:peek(st,req).guard});
  return {start,apply,preview,commit,undo,peek,preset,reset};
}
const read=st=>deriveSceneState(scene(st).sceneEvents);
const reload=st=>JSON.parse(JSON.stringify(st));
const at=(x,y,rings)=>rings.some(h=>pointInPolygon({x,y},h.polygon||h));
const floorHoles=(d,f)=>d.floorSlabHits.filter(h=>h.floorId===f);
const inn=(await buildStandardMapFromSource('maps/frontier-tavern-inn/1.1.0')).runtimeData;
const door=edit({mode:'remove',scope:'one',featureId:'tavern-2f-room-nc-door',floorId:upper,origin:{x:18.4,y:11.975}});
const wall=edit({scope:'one',featureId:'tavern-2f-partition-201-202',floorId:upper,
  origin:{x:14.575,y:9},shape:'polygon',points:box(14,8,15,10)});
function path(map,state,floorId,from,to){
  const derived=read(state),preferences=scene(state);
  const elevationMeters=map.floors.find(f=>f.id===floorId).baseElevationMeters;
  const grid=createNavigationGrid(map,derived,null,{appState:{preferences},moverContext:{movementMode:'walk',floorId,elevationMeters}});
  const occluders=deriveVisionOccluders(map,preferences,derived,{floorId});
  const p=([x,y])=>({x,y,elevationMeters});
  return [inspectDirectNavigationPath(grid,p(from),p(to)).valid,
    inspectLineOfSight({from:p(from),to:p(to),occluders,metersPerUnit:map.metersPerUnit}).clear];
}
const doorPath=st=>path(inn,st,upper,[18.4,9],[18.4,13.5]);
const wallPath=st=>path(inn,st,upper,[12,9],[17,9]);

test('P4: 202 door, landing and a pre-existing partition aperture recover independently',()=>{
  const {start,preview,commit,undo}=host(inn);
  const marked=commit(start,{...door,mode:'severe'},'env-mark');
  assert.deepEqual(doorPath(marked),[false,false]);
  assert.equal(read(marked).surfaceMarks[door.featureId][0].grade,'severe');
  assert.equal(read(marked).clipHits.length,0);
  const first=commit(marked,wall,'env-wall');
  assert.deepEqual(wallPath(first),[true,true]);
  assert.deepEqual(doorPath(first),[false,false]);
  const result=preview(first,door);
  assert.deepEqual(result.changed.map(c=>c.id),[door.featureId]);
  const second=commit(first,door,'env-door');
  assert.deepEqual(doorPath(second),[true,true]);
  const d=read(second);
  assert.equal(d.floorSlabHits.length+d.roofBreaches.length,0);
  assert.equal(d.surfaceMarks,undefined);
  assert.deepEqual(d.destroyedObjectIds,[door.featureId]);
  const fixed=commit(second,{...door,mode:'repair',entire:true},'env-fix');
  assert.deepEqual(doorPath(fixed),[false,false]);
  assert.deepEqual(wallPath(fixed),[true,true]);
  assert.deepEqual(read(undo(fixed,'env-fix')),d);
  const clean=commit(fixed,{...wall,mode:'repair'},'env-closed');
  assert.deepEqual(wallPath(clean),[false,false]);
  const opened=commit(reload(clean),wall,'env-new');
  assert.deepEqual(read(opened).clipHits,read(commit(start,wall,'env-new')).clipHits);
  assert.deepEqual(scene(opened).sceneEvents.at(-1).anchors[0].ledger.parts.map(r=>r.key),['env-new']);
  const saved=exportSave({sceneEvents:scene(fixed).sceneEvents},inn);
  assert.deepEqual(deriveSceneState(saved.sceneEvents),read(fixed));
  assert.deepEqual(saved.sceneEvents[1].anchors,scene(fixed).sceneEvents[1].anchors);
});

test('P4: legacy inn stair flight, missing top landing, visible damage and repair are independent',()=>{
  const {start,commit,undo}=host(inn);
  const stair=edit({scope:'one',origin:{x:10.2,y:12.2},featureId:'stair:portal-tavern-stairs-up',mode:'remove'});
  const route=st=>walkingRoute(inn,read(st),{x:10.2,y:10.6,elevationMeters:0},[{x:10.2,y:14}],floorId,1).waypoints.at(-1).floorId;
  assert.equal(route(start),upper);
  const damaged=commit(start,{...stair,mode:'minor'},'env-mark');
  assert.equal(route(damaged),upper);
  const broken=commit(damaged,stair,'env-stair');
  assert.equal(route(broken),floorId);
  assert.equal(read(broken).floorSlabHits.length,0);
  const mended=commit(broken,{...stair,mode:'repair',entire:true},'env-repair');
  assert.equal(route(mended),upper);
  const landing=commit(mended,edit({floorId:upper,slabs:true,origin:{x:10.2,y:13.5},distance:.8}),'env-aperture');
  assert.equal(route(landing),floorId);
  assert.ok(!read(landing).damagedFeatureIds.includes(stair.featureId));
  assert.equal(route(undo(landing,'env-aperture')),upper);
});

test('P4: 3F down two is not a column, 1F catches, flying stays aloft, undo checks position and no damage is rolled',()=>{
  const map=three(),tokens=[pawn('actor',top,12,12,6),pawn('fly',top,12.1,12,8,{movement:{mode:'fly'}}),pawn('safe',top,20,12,6)];
  const {start,preview,commit,undo}=host(map,tokens);
  const p=preview(start,blast);
  assert.deepEqual(p.floorIds,[upper,top]);
  assert.deepEqual(p.landings.map(l=>[l.name,l.fromFloorId,l.toFloorId,l.fallHeightMeters]),[['secret-actor',top,floorId,6]]);
  const changed=commit(start,blast,'env-open');
  const d=read(changed);
  assert.deepEqual(d.floorSlabHits.map(h=>h.floorId),[upper,top]);
  assert.deepEqual(d.roofBreaches,[]);
  assert.deepEqual(d.l0DepthBands,[]);
  assert.deepEqual(scene(changed).tokens.map(t=>[t.id,t.floorId,t.elevationMeters]),[['actor',floorId,0],['fly',top,8],['safe',top,6]]);
  assert.deepEqual(world(changed).actors,world(start).actors);
  assert.deepEqual(scene(changed).attackAreas,[]);
  assert.equal(logs(changed).length,1);
  assert.match(logs(changed)[0].text,/secret-actor.*6 米/);
  const moved=reload(changed);
  scene(moved).tokens[0].x+=1;
  assert.throws(()=>undo(moved,'env-open'));
  assert.deepEqual(scene(undo(changed,'env-open')).tokens,scene(start).tokens);
  assert.deepEqual(scene(start).sceneEvents,[]);
});

test('P4: explicit roof, custom floors, upward selection, collapse, empty mode and invalid counts',()=>{
  const map=three(),{start,preview,commit}=host(map);
  assert.equal(preview(start,edit({mode:'none'})).event,null);
  assert.throws(()=>preview(start,{...blast,layers:4}),/层数/);
  assert.throws(()=>preview(start,{...blast,scope:'up'}),/层数/);
  assert.throws(()=>preview(start,{...blast,scope:'custom',floors:['missing']}),/楼层/);
  const up=preview(start,{...blast,scope:'up',floorId});
  assert.deepEqual(up.floorIds,[floorId,upper]);
  const r=commit(start,{...blast,scope:'custom',floors:[],roof:true},'env-roof');
  assert.equal(read(r).roofBreaches.length,1);
  assert.equal(read(r).floorSlabHits.length,0);
  const single=commit(r,{...blast,scope:'custom',floors:[top]},'env-single');
  assert.deepEqual(read(single).floorSlabHits.map(h=>h.floorId),[top]);
  assert.equal(supportAt(blast.origin,map,read(single),top).floorId,upper);
  assert.match(preview(start,edit()).warnings.join(),/悬空/);
  const collapsed=commit(start,edit({collapse:true}),'env-column');
  assert.equal(read(collapsed).roofBreaches.length,1);
  assert.equal(read(collapsed).floorSlabHits.length,2);
  assert.equal(read(collapsed).l0DepthBands.length,0);
  const rubble=commit(start,edit({mode:'to_rubble'}),'env-ruin');
  assert.equal(read(rubble).l1Regions.length,1);
  assert.equal(read(rubble).l0DepthBands.length,0);
  const cleared=commit(start,edit({mode:'obliterate'}),'env-entire');
  assert.equal(read(cleared).l0DepthBands[0].depthMeters,0);
});

test('P4: a basement catches only inside its real footprint, unsupported voids and blocked landings are explicit',()=>{
  const map=three();
  map.floors.unshift({id:'B1',kind:'basement',baseElevationMeters:-3,floorSlab:{polygon:box(10,10,18,18)}});
  const {start,preview,commit}=host(map,[pawn('cellar',floorId,12,12,0),pawn('garden',floorId,8,12,0)]);
  const hole=edit({slabs:true,origin:{x:10,y:12},distance:4});
  const p=preview(start,hole);
  assert.deepEqual(p.landings.map(l=>l.tokenId),['cellar']);
  const d=read(commit(start,hole,'env-drop'));
  assert.equal(supportAt({x:12,y:12},map,d,floorId).floorId,'B1');
  assert.equal(supportAt({x:12,y:12},map,d,top).floorId,top);
  assert.equal(supportAt({x:8,y:12},map,d,floorId).floorId,floorId);
  const invalid={floorSlabHits:[...d.floorSlabHits,{floorId:'B1',polygon:box(11,11,13,13)}]};
  assert.equal(supportAt({x:12,y:12},map,invalid,floorId).unsupported,true);
  map.features.push(feature('low-wall','wall','B1',box(11,11,13,13)));
  assert.match(preview(start,hole).conflicts[0].message,/落点/);
});

test('P4: masks remove real area from a blast, protect materials, attached lights, and reject degenerate or crossed outlines',()=>{
  const map=three(),{start,preview,commit}=host(map);
  const area=edit({shape:'polygon',points:box(8,3,14,9),subtract:[box(8.5,3.5,9.5,5.5)]});
  const picked=preview(start,area);
  assert.equal(picked.skipped.find(s=>s.id==='safe').reason,'不可破坏');
  assert.deepEqual(picked.lights,['torch']);
  assert.ok(!at(9,4.4,picked.changed.find(c=>c.kind==='wall').rings));
  assert.ok(at(10,4.4,picked.changed.find(c=>c.kind==='wall').rings));
  for(const protection of [{exclude:['table']},{categories:['prop']},{materials:['wood']}]){
    const p=preview(start,{...area,...protection});
    assert.deepEqual(p.featureIds,[floorId+'-wall']);
    assert.deepEqual(p.lights,[]);
    assert.ok(p.skipped.find(s=>s.id==='table'));
  }
  const result=commit(start,{...area,exclude:['table'],mode:'obliterate'},'env-cut');
  assert.ok(!at(11,5,read(result).craterRegions));
  assert.ok(!at(9,4,read(result).craterRegions));
  assert.throws(()=>preview(start,{...area,points:[[2,2],[4,4],[2,4],[4,2]]}));
  assert.throws(()=>preview(start,{...area,points:[[2,2],[3,3],[4,4]]}));
  assert.throws(()=>preview(start,{...area,subtract:[box(1,1,30,20)]}),/为空/);
  assert.throws(()=>preview(start,{...area,exclude:'table'}));
  assert.throws(()=>preview(start,{...area,featureId:'table',scope:'one',mode:'pit'}));
});

test('P4: independent bridge, shore and water clipping does not depend on circle centre',()=>{
  const map=three();
  map.features=[
    feature('bank','terrain',floorId,box(1,1,15,10)),
    feature('bridge','bridge',floorId,box(6,9,9,15),{bridgeOverWater:true}),
    feature('river','terrain',floorId,box(1,10,15,14),{layer:'L3',isWater:true}),
  ];
  map.liquidBodies=[{id:'river',polygon:box(1,10,15,14)}];
  const {start,preview,commit,undo}=host(map);
  for(const y of [9.9,10.1]){
    const area=edit({origin:{x:6,y},distance:2.5});
    const half=commit(start,{...area,bridge:'only'},'env-bridge');
    assert.deepEqual(read(half).damagedFeatureIds,['bridge']);
    assert.equal(read(half).l0DepthBands.length,0);
    assert.equal(read(half).floorSlabHits.length,0);
    assert.equal(at(8.9,11,read(half).clipHits),false);
    assert.equal(at(6.5,11,read(half).clipHits),true);
    assert.deepEqual(read(undo(reload(half),'env-bridge')),read(start));
    const shore=commit(start,{...area,bridge:'protect',mode:'obliterate'},'env-shore');
    assert.deepEqual(read(shore).damagedFeatureIds,['bank']);
    assert.ok(at(5,9,read(shore).craterRegions));
    assert.ok(!at(7,9.5,read(shore).craterRegions));
    assert.ok(!at(7,9.5,read(shore).clipHits));
    assert.ok(!at(5,11,read(shore).craterRegions));
    assert.deepEqual(preview(start,{...area,bridge:'include'}).featureIds.sort(),['bank','bridge','river']);
  }
});

test('P4: repeated blasts, deepen only the overlap, repair two metres of wall, persist and undo in order',()=>{
  const map=three(),{start,preview,commit,undo}=host(map);
  const strike=edit({mode:'obliterate',shape:'polygon',points:box(8,3,12,6),residue:'fire'});
  const first=commit(start,strike,'env-a');
  assert.deepEqual(read(first).destroyedLightIds,['torch']);
  const both=commit(first,{...strike,points:box(10,3,14,6),depth:2},'env-b');
  const deeper=commit(both,{...strike,mode:'deepen',depth:1.5,points:box(10,3,12,7)},'env-c');
  const elevation=state=>[9,11,13].map(x=>terrainElevationAt({x,y:4.5},map,read(state)));
  assert.deepEqual(elevation(deeper),[0,-3.5,-2]);
  assert.ok(!at(11,6.5,read(deeper).craterRegions));
  assert.equal(preview(start,{...strike,mode:'deepen',depth:1}).event,null);
  const repair=edit({mode:'repair',shape:'polygon',points:box(10,3,12,6),scope:'one',featureId:floorId+'-wall'});
  const patched=commit(deeper,repair,'env-d');
  const remains=read(patched).clipHits.filter(r=>r.featureId===repair.featureId);
  assert.equal(remains.length,2);
  assert.ok(!at(11,4.5,remains));
  assert.deepEqual(elevation(patched),[0,-3.5,-2]);
  assert.deepEqual(read(patched).destroyedLightIds,['torch']);
  assert.deepEqual(read(undo(reload(patched),'env-d')),read(deeper));
  const saved=exportSave({sceneEvents:scene(patched).sceneEvents},map);
  assert.deepEqual(deriveSceneState(saved.sceneEvents),read(patched));
  const fill=commit(patched,{...repair,scope:'custom',floors:[],ground:true},'env-e');
  assert.deepEqual(elevation(fill),[0,0,-2]);
  assert.deepEqual(read(undo(fill,'env-e')),read(patched));
  assert.throws(()=>undo(fill,'env-d'));
  assert.throws(()=>preview(fill,repair,'env-b'));
  assert.deepEqual(scene(fill).attackAreas,[]);
});

test('P4: a pawn in a pit or a closing doorway blocks restoration and undo, leaving both world and campaign intact',()=>{
  const map=three(),{start,preview,commit,undo}=host(map,[pawn('pit',floorId,15,14,0)]);
  const pit=edit({mode:'pit',depth:2,origin:{x:15,y:14}});
  const dug=commit(start,pit,'env-dug');
  assert.equal(scene(dug).tokens[0].elevationMeters,-2);
  const fill={...pit,mode:'repair',ground:true};
  assert.match(preview(dug,fill).conflicts[0].message,/埋入/);
  assert.throws(()=>commit(dug,fill,'env-fill'),/埋入/);
  assert.equal(scene(undo(dug,'env-dug')).tokens[0].elevationMeters,0);
  const inDoor=pawn('guest',upper,18.4,11.975,3);
  const h=host(inn,[inDoor],{featureStates:{[door.featureId]:{open:true}}});
  const req={restore:'original'};
  assert.match(h.peek(h.start,req).conflicts[0].message,/占用/);
  assert.throws(()=>h.reset(h.start,req),/占用/);
  const broken=h.commit(host(inn,[inDoor]).start,door,'env-door');
  assert.throws(()=>h.undo(broken,'env-door'),/占位/);
  assert.throws(()=>h.commit(broken,{...door,mode:'repair'},'env-fix'),/占用/);
  assert.deepEqual(doorPath(broken),[true,true]);
});

test('P4: GM-only, scope checks, replay and stale guards do not trust client events, targets or rolls',()=>{
  const map=three(),{start,apply,preview,commit}=host(map);
  const p=preview(start,edit(),'env-task');
  const payload={resolutionId:'env-task',environment:edit(),guard:p.guard};
  for(const role of ['player','spectator']){
    assert.throws(()=>apply(start,'scene.area.resolve',payload,role));
    assert.throws(()=>apply(start,'scene.area.undo',{resolutionId:'env-task'},role));
    assert.throws(()=>apply(start,'scene.environment.preset',{kind:'save'},role));
    assert.throws(()=>apply(start,'scene.environment.reset',{restore:'original'},role));
  }
  for(const extra of [{sceneId:'gone'},{formula:'3d6'},{targetIds:['fake']},{areaId:'fake'},{status:'dazed'}])
    assert.throws(()=>apply(start,'scene.area.resolve',{...payload,...extra}));
  const stale=commit(start,edit({mode:'minor'}),'env-other');
  assert.throws(()=>apply(stale,'scene.area.resolve',payload),/重新预览/);
  const changed=apply(start,'scene.area.resolve',{...payload,event:{id:'forged',objectIds:['safe']},fallenTokens:[{}]});
  assert.deepEqual(read(changed).damagedFeatureIds,[floorId+'-wall','table']);
  assert.throws(()=>apply(changed,'scene.area.resolve',payload),/已提交/);
  assert.equal(logs(changed).length,1);
  assert.deepEqual(logs(changed)[0].data.targeting.targetIds,[]);
  assert.equal(scene(changed).sceneEvents.length,1);
  assert.equal(scene(start).sceneEvents.length,0);
});

test('P4: one map, three openings, isolated door states, private data, versioned copies and frozen repair baselines',()=>{
  const h=host(inn);
  const save=(st,id,name)=>h.preset(st,{kind:'save',name,id,guard:h.peek(st,{kind:'save'}).guard});
  const live=save(h.start,'preset-clear','完好旅店');
  const battle=save(h.commit(live,door,'env-door'),'preset-fight','激战旅店');
  const ruin=save(h.commit(battle,edit({mode:'to_rubble',origin:{x:24,y:10},distance:2}),'env-ruin'),'preset-ruin','战后旅店');
  let multi=ruin;
  for(const entry of world(ruin).environmentPresets){
    multi=h.preset(multi,{kind:'create',presetId:entry.id,revision:entry.revision,name:entry.name,newSceneId:'s-'+entry.id});
  }
  const copies=world(multi).scenes.slice(1);
  assert.equal(copies.length,3);
  assert.deepEqual(copies.map(s=>s.sceneEvents.length),[0,1,1]);
  assert.deepEqual(copies.map(s=>deriveSceneState(s.sceneEvents).l1Regions.length>0),[false,false,true]);
  const fight=reload(copies[1]);
  const full=h.preset(multi,{kind:'copy',presetId:'preset-fight',revision:1,id:'preset-copy',name:'副本'});
  const renamed=h.preset(full,{kind:'rename',presetId:'preset-copy',revision:1,name:'另一个副本'});
  const replaced=h.preset(renamed,{kind:'replace',presetId:'preset-fight',revision:1,name:'重新制作',guard:h.peek(renamed,{}).guard});
  assert.throws(()=>h.preset(replaced,{kind:'rename',presetId:'preset-fight',revision:1,name:'过期'}),/版本/);
  assert.deepEqual(world(replaced).scenes[2],fight);
  assert.equal(world(replaced).environmentPresets.at(-1).name,'另一个副本');
  const selected=reload(replaced);
  world(selected).activeSceneId=fight.id;
  const fixed=h.commit(projectWorldOperationState(selected),{...door,mode:'repair',entire:true},'env-clear');
  assert.deepEqual(doorPath(fixed),[false,false]);
  const reverted=h.commit(fixed,{...door,mode:'repair',entire:true,baseline:'opening'},'env-back');
  assert.deepEqual(doorPath(reverted),[true,true]);
  const original=h.reset(reverted,{restore:'original'});
  assert.equal(scene(original).sceneEvents.length,0);
  assert.equal(logs(original).length,logs(reverted).length);
  const restored=h.reset(reload(original),{restore:'opening'});
  assert.deepEqual(doorPath(restored),[true,true]);
  assert.equal(read(restored).l1Regions.length,0);
  for(const i of [0,1,3])assert.deepEqual(world(restored).scenes[i],world(multi).scenes[i]);
  const updated=h.reset(restored,{restore:'preset',presetId:'preset-fight'});
  assert.ok(read(updated).l1Regions.length);
  assert.deepEqual(scene(updated).openingEnvironment,fight.openingEnvironment);
  const delta=createWorldOperationPatch(renamed,replaced);
  assert.deepEqual(world(applyWorldOperationPatch(renamed,reload(delta))).environmentPresets,world(replaced).environmentPresets);
});

test('P4: exported environments include selected map data only, validate all references and reject stale captures',()=>{
  const map=three(),h=host(map,[pawn('hidden',top,12,12,6)]);
  const opened=h.commit(h.start,blast,'env-hit');
  const hit=h.commit(opened,edit({mode:'obliterate'}),'env-blast');
  const original=scene(hit);
  const withSecrets={...original,privateText:'not-for-export',lights:[...original.lights,
    {...original.lights[0],id:'spell-light',spellId:'hidden-spell'},{...original.lights[0],id:'user-light',createdByRole:'player'}]};
  const data=captureEnvironment(withSecrets,map);
  assert.doesNotMatch(JSON.stringify(data),/secret-hidden|not-for-export|hidden-spell|user-light|env-hit|env-blast|openingEnvironment|actorId/);
  assert.deepEqual(data.destroyedLightIds,['torch']);
  const env=materializeEnvironment(reload(data),map);
  assert.deepEqual(deriveSceneState(env.sceneEvents).damagedFeatureIds,read(hit).damagedFeatureIds);
  assert.deepEqual(deriveSceneState(env.sceneEvents).destroyedLightIds,read(hit).destroyedLightIds);
  assert.deepEqual(deriveSceneState(env.sceneEvents).l0DepthBands.map(b=>b.depthMeters),read(hit).l0DepthBands.map(b=>b.depthMeters));
  const ground=captureEnvironment(withSecrets,map,{include:['terrain']});
  assert.deepEqual([ground.items.length,ground.levels.length,ground.ground.length],[0,0,1]);
  const rejected=[
    d=>{d.map.version='next'},d=>{d.map.materialVersion='unknown'},d=>{d.map.fingerprint='other'},
    d=>{d.items[0].id='missing'},d=>{d.items[0].id='safe'},d=>{d.items[0].rings=[box(0,0,1,1)]},
    d=>{d.levels[0].floorId='gone'},d=>{d.ground[0].pitDepthMeters=-4},d=>{d.lights[0].attachedFeatureId='missing'},
    d=>{d.lights.push(d.lights[0])},d=>{d.lights[0].state='typo'},d=>{d.doors.table={open:true}},
    d=>{d.destroyedLightIds.push('missing')},d=>{d.doors.missing={open:true}},d=>{d.ground[0].polygon=[[1,1],[2,2]]},
  ];
  for(const mutate of rejected){
    const invalid=reload(data);mutate(invalid);
    assert.throws(()=>materializeEnvironment(invalid,map),String(mutate));
  }
  assert.throws(()=>h.preset(hit,{kind:'save',name:'stale',id:'preset-save',guard:h.peek(opened,{}).guard}),/重新预览/);
  const sanitized=h.preset(hit,{kind:'import',name:'激战',id:'preset-test',data:{...data,actors:['secret']}});
  assert.deepEqual(world(sanitized).environmentPresets[0].data,captureEnvironment(env,map));
  assert.throws(()=>h.apply(hit,'scene.environment.reset',{restore:'original',guard:'stale'}),/重新预览/);
});

test('P4: private fall, drawing metadata and presets stay with GM, while shared openings survive projection',()=>{
  const map=three(),h=host(map,[pawn('hidden',top,12,12,6,{visibility:{mode:'gm',userIds:[]}})]);
  const committed=h.commit(h.commit(h.start,blast,'env-private'),edit(),'env-wall');
  const saved=h.preset(committed,{kind:'save',name:'GM-baseline',id:'preset-test',guard:h.peek(committed,{}).guard});
  scene(saved).openingEnvironment={name:'frozen-private'};
  const before=JSON.stringify(saved);
  assert.match(before,/secret-hidden/);
  assert.match(before,/anchors/);
  for(const role of ['player','spectator']){
    const shared=projectStateForAudience(saved,{role,userId:'limited',user:{ownership:{}},ruleset,mapPackage:map,mapMetrics:{metersPerUnit:1}});
    assert.doesNotMatch(JSON.stringify(shared),/secret-hidden|GM-baseline|frozen-private|anchors|landings|undoSnapshot|environmentReport/);
    assert.equal(logs(shared)[0].data.kind,'environment');
    assert.equal(read(shared).floorSlabHits.length,2);
    assert.deepEqual(read(shared).clipHits,read(saved).clipHits);
  }
  assert.equal(JSON.stringify(saved),before);
});

test('P4: placing tokens validates the same floor, grid and support that are written to the scene',async()=>{
  const {createActorTokenAtPoint}=await import('../src/token/placement.js');
  const {createSceneToken}=await import('../src/token/model.js');
  const map={...three(),gridMode:'tactical',gridSnap:'cell',gridSizeMeters:1.5};
  const {start,commit}=host(map,[pawn('actor',floorId,10,10,0)]);
  let state=start, floor=top;
  const api={mapPackage:map,world:{getActiveScene:()=>scene(state)},floors:{getActiveFloorId:()=>floor},
    inspectTokenPlacement:(_,point,options)=>{assert.equal(options.floorId,floor);return {valid:true}},
    tokens:{create:o=>createSceneToken(world(state),{...o,id:'placed'}).token}};
  const create=()=>createActorTokenAtPoint(api,'actor',{x:12.3,y:12.3});
  const result=await create();
  assert.equal(result.token.floorId,top);
  assert.equal(result.token.elevationMeters,6);
  assert.equal(result.token.x,12.75);
  state=commit(start,blast,'env-hole');
  assert.equal((await create()).inspection.code,'no_support');
  floor='roof';
  assert.equal((await create()).ok,false);
  floor=floorId;
  state=commit(start,edit({origin:{x:12,y:12},mode:'pit',depth:1.5}),'env-pit');
  assert.equal((await create()).token.elevationMeters,-1.5);
});

test('P4: persisted host events can be projected, mended, re-hit and undone without rerolling the original impact',async()=>{
  const {previewDamageTransform}=await import('../src/scene/environment-projection.js');
  const map=three(),s={id:'s',tokens:[],sceneEvents:[],lights:map.lights};
  const id=floorId+'-wall', wall=map.features[0];
  const resize=(w,key)=>{
    const outline=box(4,4,4+w,5);
    const {conflicts,...patch}=previewDamageTransform(s,[{id,outline}]);
    assert.deepEqual(conflicts,[]);
    s.sceneEvents.push({type:'damage',id:key,...patch});
    wall.geometry.points=outline.slice(0,-1);
  };
  const work=(left,right,key,mode='breach')=>{
    const p=previewEnvironment(s,map,edit({scope:'one',mode,featureId:id,shape:'polygon',
      origin:{x:4+left,y:4.5},points:box(4+left,3,4+right,6)}),'env-'+key);
    assert.deepEqual(p.conflicts,[]);
    s.sceneEvents.push(reload(p.event));
  };
  const spans=()=>deriveSceneState(s.sceneEvents).clipHits.map(h=>{
    const xs=h.polygon.map(([x])=>+(x-4).toFixed(4));
    return [Math.min(...xs),Math.max(...xs)];
  }).sort(([a],[b])=>a-b);
  work(7,9,'left');
  work(11,13,'right');
  const prior=reload(s.sceneEvents);
  resize(5,'short');
  assert.deepEqual(spans(),[[1,4]]);
  work(2.25,2.75,'middle','repair');
  resize(2,'tight');
  assert.deepEqual(spans(),[[0,.75],[1.25,2]]);
  const record=structuredClone(s.sceneEvents);
  work(.75,1.25,'third');
  assert.deepEqual(deriveSceneState(s.sceneEvents).destroyedObjectIds,[]);
  assert.deepEqual(spans(),[[0,2]]);
  resize(20,'long');
  assert.deepEqual(spans(),[[7,8.25],[9.75,10.25],[11.75,13]]);
  s.sceneEvents=record;resize(.5,'narrow');
  assert.deepEqual(spans(),[]);
  const conflict=previewDamageTransform(s,[{id,outline:box(4,4,4.2,5)}]);
  assert.equal(conflict.conflicts[0].id,id);
  assert.equal(conflict.precision.items.length,0);
  resize(20,'restore');
  assert.deepEqual(spans(),[[7,8.25],[11.75,13]]);
  s.sceneEvents=prior;
  assert.deepEqual(spans(),[[7,9],[11,13]]);
  assert.ok(!deriveSceneState(s.sceneEvents).destroyedLightIds.length);
});

test('P4: moving a broken staircase and floor cannot shift the pit, bystanders or unrelated cuts',async()=>{
  const {previewDamageTransform}=await import('../src/scene/environment-projection.js');
  const map=three();
  map.features.push(feature('stairs','stair',floorId,box(8,2,9,7)),
    feature('deck','building',upper,box(6,2,15,9),{supportSurface:true}));
  const h=host(map);
  const damaged=h.commit(h.start,edit({shape:'polygon',points:box(7,1,12,8),mode:'obliterate',depth:2}),'env-multi');
  const old=read(damaged);
  const slide=[{id:'stairs',outline:box(18,2,19,7)},{id:'deck',outline:box(16,2,25,9)}];
  const {conflicts,...patch}=previewDamageTransform(scene(damaged),slide);
  assert.deepEqual(conflicts,[]);
  const result=deriveSceneState([...scene(damaged).sceneEvents,{id:'preview-shift',type:'damage',...patch}]);
  assert.ok(result.destroyedObjectIds.includes('stairs'));
  assert.ok(at(18.5,4,result.structuralCuts.filter(r=>r.featureIds.includes('stairs'))));
  assert.equal(at(8.5,4,result.structuralCuts.filter(r=>r.featureIds.includes('stairs'))),false);
  assert.ok(at(18.5,4,floorHoles(result,upper)));
  assert.ok(!at(8.5,4,floorHoles(result,upper)));
  assert.deepEqual(result.craterRegions,old.craterRegions);
  assert.deepEqual(result.roofBreaches,old.roofBreaches);
  assert.deepEqual(result.destroyedLightIds,old.destroyedLightIds);
  assert.deepEqual(old,read(damaged));
  const legacy=previewDamageTransform({sceneEvents:[{id:'legacy',type:'damage',objectIds:['stairs']}]},slide);
  assert.equal(legacy.conflicts[0].id,'stairs');
  assert.deepEqual(legacy.precision.items,[]);
});

test('P4: old slab cuts and five-foot craters keep their origin and behaviour outside a partial repair',()=>{
  const m=three(),profile=box(6,8,10,10);
  const e={id:'old',type:'damage',craterPolygon:profile,
    floorSlabHits:[{id:'old-hole',floorId:upper,polygon:profile,createsDropTo:floorId,fallHeightMeters:3}]};
  const h=host(m,[],{sceneEvents:[e]});
  const second=edit({mode:'obliterate',depth:2.7,origin:{x:14,y:9},shape:'polygon',points:box(12,8,16,10)});
  const a=h.commit(h.start,second,'env-second');
  const z=st=>[7,8.5,12.5,14,15.5].map(x=>terrainElevationAt({x,y:9},m,read(st)));
  assert.deepEqual(z(a),[-1.524,-1.524,-2.7,-2.7,-2.7]);
  assert.deepEqual(read(a).floorSlabHits.find(x=>x.id==='old-hole'),read(h.start).floorSlabHits[0]);
  const fix=edit({mode:'repair',floorId:upper,ground:true,slabs:true,shape:'polygon',points:box(8,7,13,11)});
  const b=h.commit(reload(a),fix,'env-mend');
  assert.deepEqual(z(b),[-1.524,0,0,-2.7,-2.7]);
  const d=read(b),old=d.floorSlabHits.find(x=>x.eventId==='old');
  assert.ok(!old.physical&&at(7,9,[old])&&!at(8.5,9,[old]));
  assert.ok(!at(12.5,9,floorHoles(d,upper))&&at(12.5,9,floorHoles(d,top)));
  assert.equal(d.craterRegions.find(r=>at(7,9,[r])).eventId,'old');
  const c=h.commit(reload(b),{...second,mode:'deepen',points:box(13,7,15,11),depth:1},'env-three');
  assert.deepEqual(z(c),[-1.524,0,0,-3.7,-2.7]);
  const fourth=h.commit(reload(c),{...fix,points:box(13.5,7,14.5,11)},'env-four');
  assert.deepEqual(z(fourth),[-1.524,0,0,0,-2.7]);
  assert.ok(!at(14,9,read(fourth).structuralCuts.filter(r=>r.tier==='L0')));
  assert.deepEqual(read(h.undo(reload(fourth),'env-four')),read(c));
  assert.deepEqual(read(h.undo(reload(b),'env-mend')),read(a));
});

test('P4: restore to opening can break a re-lit fixture and restore its neighbour in the same operation',()=>{
  const map=three();
  map.lights.push({...map.lights[0],id:'second',x:11.5});
  const h=host(map);
  const hit=h.commit(h.start,edit({exclude:['second']}),'env-only');
  const data=captureEnvironment(scene(hit),map);
  const base=materializeEnvironment(data,map);
  const p=host(map,[],{...base,openingEnvironment:{...base,map:data.map}});
  const fix=edit({mode:'repair'});
  const first=p.commit(p.start,fix,'env-lit');
  const swap=p.commit(first,edit({exclude:['torch']}),'env-other');
  assert.deepEqual(read(swap).destroyedLightIds,['second']);
  const back=p.commit(reload(swap),{...fix,baseline:'opening'},'env-open');
  assert.deepEqual(read(back).destroyedLightIds,['torch']);
  const effective=st=>resolveEffectiveSceneLights(scene(st),scene(st).sceneEvents).map(l=>l.state);
  assert.deepEqual(effective(back),['destroyed','lit']);
  assert.deepEqual(effective(p.undo(reload(back),'env-open')),['lit','destroyed']);
});

test('P4: building edits include full perimeter thickness and leave neighbours and the street alone',()=>{
  const m=three();
  m.features.push(feature('outer','wall',floorId,box(2,1.8,26,2.2)),
    feature('door','door',floorId,box(10,1.7,12,2.3),{interaction:{hostFeatureId:'outer'}}),
    feature('shrub','tree',floorId,box(10,1,12,2.1),{center:[11,1.55]}),
    feature('next','wall',floorId,box(27,4,28,12)));
  const h=host(m),req=edit({scope:'building'});
  const cut=h.commit(h.start,req,'env-entire'),d=read(cut);
  assert.equal(h.preview(h.start,req).changed.find(c=>c.id==='outer').area,9.6);
  assert.ok(d.destroyedObjectIds.includes('door'));
  assert.ok(!d.damagedFeatureIds.some(id=>['next','shrub'].includes(id)));
  const partial=h.preview(h.start,{...req,subtract:[box(5,1,6,3)]});
  assert.equal(partial.changed.find(c=>c.id==='outer').area,9.2);
  const fixed=h.commit(reload(cut),{...req,mode:'repair'},'env-rebuild');
  assert.deepEqual(read(fixed).damagedFeatureIds,[]);
  assert.equal(read(fixed).floorSlabHits.length+read(fixed).roofBreaches.length,0);
});

test('P4: a half-broken bridge supports its intact side, exposing real bed height and water under the gap',()=>{
  const map=three(),water=box(2,8,19,12);
  map.features=[feature('bridge','bridge',floorId,box(6,7,12,13),{bridgeOverWater:true})];
  map.liquidBodies=[{id:'lake',polygon:water,isWater:true}];
  map.terrainElevationZones=[{id:'pool',polygon:water,elevationMeters:-2}];
  map.navigation={bridgeFeatureIds:['bridge']};
  const left={x:7.5,y:10},right={x:10.5,y:10};
  const h=host(map,[pawn('left',floorId,7.5,10,0),pawn('right',floorId,10.5,10,0)]);
  const area=edit({bridge:'only',origin:left,shape:'polygon',points:box(5,6,9,14)});
  const flagsAt=(s,p)=>createNavigationGrid(map,read(s),null,{moverContext:{floorId,movementMode:'walk'}})
    .cellFlags({x:Math.floor(p.x),y:Math.floor(p.y)});
  assert.equal(supportAt(left,map,read(h.start),floorId).elevationMeters,0);
  assert.deepEqual(h.preview(h.start,area).landings.map(l=>[l.tokenId,l.targetElevationMeters]),[['left',-2]]);
  const hit=h.commit(h.start,area,'env-west');
  assert.equal(terrainElevationAt(left,map,read(hit)),-2);
  assert.equal(terrainElevationAt(right,map,read(hit)),0);
  assert.equal(flagsAt(hit,left)&(flags.water|flags.blocked),flags.water|flags.blocked);
  assert.equal(flagsAt(hit,right)&(flags.water|flags.blocked),0);
  assert.equal(h.preview(hit,{...area,mode:'repair'}).conflicts.length,1);
  const rewind=h.undo(reload(hit),'env-west');
  assert.equal(flagsAt(rewind,left)&flags.water,0);
  assert.equal(terrainElevationAt(left,map,read(rewind)),0);
  const vacant=host(map),broken=vacant.commit(vacant.start,area,'env-west');
  const repaired=vacant.commit(broken,{...area,mode:'repair',points:box(7,7,8.5,13)},'env-repaired');
  assert.equal(terrainElevationAt(left,map,read(repaired)),0);
  assert.equal(terrainElevationAt({x:6.5,y:10},map,read(repaired)),-2);
  assert.equal(flagsAt(repaired,left)&flags.water,0);
});

test('P4: non-feature ceilings and lights can be protected, landing labels never change the geometry guard',()=>{
  const m=three();
  m.floors[2].label='三层';
  const pc=pawn('walker',top,12,12,6);delete pc.name;
  const s={id:'local',tokens:[pc],sceneEvents:[],lights:m.lights};
  const preview=(options,w)=>previewEnvironment(s,m,options,'env-test',w);
  const world={actors:[{id:'walker',name:'远舟'}]};
  const a=preview(blast,world);
  assert.deepEqual(a.candidates.map(c=>c.kind),['slab','slab']);
  assert.equal(a.landings[0].name,'远舟');
  assert.equal(a.landings[0].fromLabel,'三层');
  assert.equal(a.guard,preview(blast).guard);
  const b=preview({...blast,exclude:[upper],roof:true,categories:['roof']});
  assert.deepEqual(b.landings.map(l=>[l.toFloorId,l.fallHeightMeters]),[[upper,3]]);
  assert.deepEqual(b.skipped.map(c=>c.id).sort(),[upper,'roof']);
  const c=preview(edit({categories:['light']}));
  assert.equal(c.candidates.find(o=>o.id==='torch').kind,'light');
  assert.deepEqual(c.lights,[]);
  assert.ok(c.skipped.some(o=>o.id==='torch'));
  assert.throws(()=>preview({...blast,slabs:'false'}),/勾选/);
});

test('P4: an opening only restores environment fields and keeps prior fog, pawns, templates and scene identity',()=>{
  const m=three(),pc=pawn('stay',floorId,24,22,0);
  const h=host(m,[pc]),opened=h.commit(h.start,edit({mode:'to_rubble'}),'env-start');
  const data=captureEnvironment(scene(opened),m);
  const snapshot=materializeEnvironment(data,m),current=reload(h.start);
  const live=scene(current);
  live.openingEnvironment={...snapshot,map:data.map,name:'broken',tokens:[],attackAreas:[],settings:{bad:true},id:'other'};
  const p=h.peek(current,{restore:'opening'});
  assert.deepEqual(p.changed.holes,[0,3]);
  assert.deepEqual(p.changed.ground,[0,1]);
  assert.equal(p.changed.clearFog,false);
  const reset=h.reset(current,{restore:'opening'});
  for(const key of ['tokens','id','name','markers','fog','settings','attackAreas'])assert.deepEqual(scene(reset)[key],live[key]);
  assert.deepEqual(read(reset).damagedFeatureIds,read(opened).damagedFeatureIds);
  assert.deepEqual(scene(reset).openingEnvironment,live.openingEnvironment);
});

test('P4: older restore UI also checks occupancy before asking, backs up and commits the exact preview',async()=>{
  const {restoreCurrentSceneEnvironment}=await import('../src/ui/scene-reset.js');
  const operations=[];
  const api={world:{
    getActiveScene:()=>({id:'s'}),
    createSceneRecoveryPoint:async()=>{operations.push('backup');return true},
    performOperations:async ([op])=>{operations.push(op)},
    previewEnvironment:async()=>({conflicts:[{message:'占位冲突'}]})
  }};
  await assert.rejects(restoreCurrentSceneEnvironment(api,()=>assert.fail('must not confirm')),/占位冲突/);
  assert.deepEqual(operations,[]);
  api.world.previewEnvironment=async()=>({guard:'v4',conflicts:[],changed:{before:4,after:0,holes:[3,0],ground:[2,0],clearFog:true}});
  await restoreCurrentSceneEnvironment(api,msg=>{assert.match(msg,/楼板和屋顶缺口 3 → 0/);return true});
  assert.deepEqual(operations,['backup',{type:'scene.environment.reset',payload:{sceneId:'s',expectedActiveSceneId:'s',restore:'original',guard:'v4'}}]);
});
