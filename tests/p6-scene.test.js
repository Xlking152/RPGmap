import test from 'node:test';
import assert from 'node:assert/strict';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { groundSpell } from '../src/rulesets/pf1e/ground-spells.js';
import { projectWorldOperationState,applyWorldOperations,createWorldOperationPatch,applyWorldOperationPatch } from '../src/world/operations.js';
import { planSpellField, applySpellField, undoSpellField } from '../src/scene/spell-field-plan.js';
import { captureEnvironment } from '../src/scene/environment-presets.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { checkFieldTurn } from '../src/scene/field-session.js';
import { checkFields } from '../src/scene/field-config.js';
import { activeFields,fieldFeatures } from '../src/scene/field-space.js';
import { createFieldLayer, exposedFields } from '../src/effects/terrain-fields.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { spellFootprint } from '../src/scene/spell-footprint.js';
import { previewActionArea,commitActionArea } from '../src/actions/area-impact.js';
import { revertActionResolutionInState } from '../src/actions/resolution.js';
import { undoSceneArea } from '../src/scene/area-resolution.js';
import { deriveSceneState,exportSave } from '../src/engine/state.js';
import { supportAt } from '../src/engine/support.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';
import { box, cut, substantial } from '../src/engine/damage-space.js';
import { draftMap } from '../src/map-editor/inspection.js';
import { buildPrefabProject } from '../scripts/map-prefabs.mjs';

const json=x=>JSON.parse(JSON.stringify(x));
const scene=s=>s.preferences.worldV2.scenes[0];
const token=(s,i=0)=>scene(s).tokens[i];
const hp=(s,i=0)=>s.preferences.worldV2.actors[i].system.runtime.health.current;
const field=s=>scene(s).fields[0];
const derived=s=>deriveSceneState(scene(s).sceneEvents);
const at=(x,y=10)=>({x,y});
const loading=(s,next)=>applyWorldOperationPatch(s,json(createWorldOperationPatch(s,next)));
function host(locations=[at(4)],overrides={}){
  const map={id:'test',version:'1',width:36,height:27,metersPerUnit:1,features:[],
    floors:[{id:'one',floorIndex:0,baseElevationMeters:0,zRange:[0,3]},
      {id:'two',floorIndex:1,baseElevationMeters:3,zRange:[3,6],floorSlab:{polygon:box(2,2,31,21),hardness:5,hp:30}}],...overrides};
  const actors=locations.map((_,i)=>{
    const a=ruleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1',{id:'actor-'+i});
    a.system.health.max=250;
    a.system.runtime.health=ruleset.health.createRuntime({max:250,current:250});
    return a;
  });
  const tokens=locations.map((point,i)=>({id:'pawn-'+i,name:'棋子'+i,placement:'map',actorId:actors[i].id,
    actorLink:true,effects:[],floorId:map.floors[0].id,elevationMeters:0,...point}));
  const state=projectWorldOperationState({preferences:{worldV2:{schemaVersion:4,id:'world',name:'World',
    ruleset:{id:ruleset.id,version:ruleset.version},activeSceneId:'home',actors,scenes:[{id:'home',name:'Home',tokens,
      sceneEvents:[],mapPackage:{id:map.id,version:map.version}}]}}});
  let n=0,rolls=0;
  const authority=createMovementAuthority(()=>map);
  const context={source:{role:'gm'},ruleset,mapPackage:map,rng(){rolls++;return 2},
    validateTokenMovePath:args=>authority({...args,ruleset})};
  const path=(s,to=at(14))=>authority({state:s,scene:scene(s),token:token(s),origin:token(s),waypoints:[to],ruleset});
  const op=(s,type,payload,operationId)=>applyWorldOperations(s,[{type,payload:{sceneId:'home',...payload}}],{...context,operationId}).state;
  const move=(s,to=at(14),operationId)=>op(s,'token.movePath',{tokenId:'pawn-0',tokenIds:['pawn-0'],
    expectedOrigins:{'pawn-0':token(s)},waypoints:[to]},operationId);
  function edit(s,e){
    const environment=e.version?e:{version:5,mode:'field',...e},resolutionId='env-edit-'+(++n);
    const {guard}=previewEnvironment(scene(s),map,environment,resolutionId);
    return op(s,e.version?'scene.area.resolve':'scene.field',{environment,resolutionId,guard});
  }
  function plan(s,kind,over={},options={}){
    const action={id:'test-'+kind,name:'施法',targeting:{sizeMeters:3},effects:{damage:[{formula:'2d6+5'}]},
      ...(kind==='pit'&&{environmentDestruction:{pitDepthMeters:6}})};
    const ground=groundSpell({action,mapKind:kind,scalingLevel:5},options);
    return planSpellField({scene:scene(s),map,profile:{action,ground},point:at(10),floorId:map.floors[0].id,
      id:'env-spell-'+(++n),resolutionId:'resolution-'+n,...over});
  }
  function cast(s,p){
    const next=structuredClone(s);
    const undo=applySpellField(next,p,context);
    checkFields(scene(next).fields);
    return {next,undo};
  }
  return {map,state,path,move,op,context,plan,cast,edit,rolls:()=>rolls};
}

test('P6 reverting a blast cannot rebuild a stone wall on a new occupant',()=>{
  const {state,plan,cast,map,move,path,context}=host([at(4),{...at(10),floorId:'two',elevationMeters:3}]);
  const {next}=cast(state,plan(state,'stoneWall'));
  const {areaTerrain:terrain}=previewActionArea({scene:scene(next),map,terrainEnabled:true,casterToken:token(next),floorId:'one',
    area:{id:'blast',shape:'circle',origin:at(10),radius:1.15},
    action:{effects:{damage:[{formula:'1d4'}]},terrain:{enabled:true},environmentDestruction:{mode:'progressive'}}});
  const undoSnapshot={spellSceneId:'home',targets:[]};
  const report={quickSpell:true,sceneId:'home',status:'applied',resolutionId:'blast',targets:[],terrain,undoSnapshot};
  commitActionArea(scene(next),map,report,undoSnapshot,{},true);
  const moved=move(next,at(10)),prior=structuredClone(moved);
  assert.throws(()=>revertActionResolutionInState(moved,report,context),/占位/);
  assert.deepEqual(moved,prior);
  const out=move(moved,at(4));
  const restored=revertActionResolutionInState(out,report,context).state;
  assert.equal(path(restored).valid,false);
  assert.equal(token(restored,1).floorId,'two');
  assert.equal(path(next).valid,true);
  for(const mapPackage of [undefined,{metersPerUnit:1,features:[]}])
    assert.equal(derived(revertActionResolutionInState(out,report,{ruleset,mapPackage}).state).clipHits.length,0);
});

test('P6 removing a repaired surface cannot drop a new occupant or bury a hovering pawn',()=>{
  const {state,edit,move,op}=host();
  const area={version:4,origin:at(10),floorId:'one',distance:1.4};
  const pit=edit(state,{...area,mode:'pit',depth:3});
  const repaired=edit(pit,{...area,mode:'repair',ground:true});
  const moved=move(repaired,at(10)),before=structuredClone(moved);
  assert.throws(()=>op(moved,'scene.area.undo',{resolutionId:'env-edit-2'}),/占位/);
  assert.deepEqual(moved,before);
  const flier=structuredClone(pit);
  Object.assign(token(flier),{...at(10),movement:{mode:'fly'},elevationMeters:-1});
  assert.throws(()=>op(flier,'scene.area.undo',{resolutionId:'env-edit-1'}),/占位/);
  token(flier).elevationMeters=2;
  const back=op(flier,'scene.area.undo',{resolutionId:'env-edit-1'});
  assert.equal(derived(back).craterRegions.length,0);
  assert.equal(token(back).elevationMeters,2);
});

test('P6 returning the original falling pawn uses the restored support and rolls back P5 contact on a clone',()=>{
  const {state,edit,context}=host([at(10)]);
  const ground=edit(state,{origin:at(10),floorId:'one',distance:1.2,config:{kind:'fire',when:['enter'],
    consequence:'damage',damageType:'final',amount:7}});
  delete token(ground).elevationMeters;
  const dropped=edit(ground,{version:4,mode:'pit',origin:at(10),distance:1.2,depth:3,floorId:'one'});
  assert.equal(token(dropped).elevationMeters,-3);
  assert.equal(hp(dropped),243);
  const before=structuredClone(dropped);
  const restored=undoSceneArea(dropped,scene(dropped),'env-edit-2',context);
  assert.equal(derived(restored).craterRegions.length,0);
  assert.equal(token(restored).elevationMeters??0,0);
  assert.equal(hp(restored),250);
  assert.deepEqual(dropped,before);
});

test('P6 temporary pits restore implicit heights but reopening a filled pit must not leave a pawn suspended',()=>{
  const {state,edit,move,plan,cast,context}=host([at(10)]);
  delete token(state).elevationMeters;
  const {next,undo}=cast(state,plan(state,'pit'));
  assert.equal(token(next).elevationMeters,-6);
  undoSpellField(next,undo,context);
  assert.deepEqual(token(next),token(state));
  const back=move(next,at(4));
  const opened=cast(back,plan(back,'pit')).next;
  const closed=edit(opened,{action:'remove',fieldId:field(opened).id});
  const occupied=move(closed,at(10));
  const reopen=s=>edit(s,{action:'undo',undoId:scene(s).fieldJournal.undo.at(-1).id});
  assert.throws(()=>reopen(occupied),/支撑/);
  assert.equal(derived(occupied).craterRegions.length,0);
  assert.equal(derived(reopen(move(occupied,at(4)))).craterRegions.length,1);
});

test('P6 fresh oil and fire heat stay behind wall faces without changing the simulated order',()=>{
  const {state,plan,cast}=host();
  const wall=cast(state,plan(state,'stoneWall')).next;
  const fire=cast(wall,plan(wall,'fireWall',{point:at(11)})).next;
  const all=cast(fire,plan(fire,'oil')).next;
  const saved=json(scene(all).fields);
  const view={activeFloorId:'one',roofMode:'reveal-interior'};
  const layers=exposedFields(scene(all).fields,derived(all),view,[]);
  assert.deepEqual(layers.map(f=>f.kind),['fire','oil','stoneWall','fireWall']);
  assert.deepEqual(json(scene(all).fields),saved);
  assert.deepEqual(exposedFields(saved,derived(all),{...view,activeFloorId:'two'},[]),[]);
  const roof=[{floorId:'one',polygon:box(0,0,30,26)}];
  assert.deepEqual(exposedFields(saved,derived(all),{...view,roofMode:'show-roof'},roof),[]);
});

test('P6 geometry uses the chosen centre, wall direction, height, floor and complete footprint',()=>{
  const {state,plan}=host([at(10),{...at(10),floorId:'two',elevationMeters:3},{...at(10),movement:{mode:'fly'},elevationMeters:2}]);
  assert.deepEqual(plan(state,'oil').targets.map(t=>t.id),['pawn-0']);
  assert.deepEqual(plan(state,'oil',{floorId:'two'}).targets.map(t=>t.id),['pawn-1']);
  assert.deepEqual(plan(state,'fireWall',{headingDeg:90}).preview.axis,[[7,10],[13,10]]);
  assert.deepEqual(plan(state,'fireWall').preview.axis,[[10,13],[10,7]]);
  assert.throws(()=>plan(state,'stoneWall',{point:at(.1)}),/地图内/);
  assert.throws(()=>plan(state,'oil',{point:at(2.5),floorId:'two'}),/支撑/);
  assert.throws(()=>plan(state,'fireWall',{floorId:'two',point:at(2.1)}),/支撑/);
  assert.throws(()=>plan(state,'pit',{floorId:'two'}),/地表层/);
  assert.throws(()=>plan(state,'pit',{player:true,avoidIds:['pawn-0']}),/主持人/);
  assert.throws(()=>plan(state,'pit',{avoidIds:['pawn-2']}),/避险/);
  assert.throws(()=>plan(state,'oil',{avoidIds:['pawn-0']}),/主持人/);
  const water=host([at(4)],{liquidBodies:[{polygon:box(8,8,12,12)}]});
  assert.throws(()=>water.plan(water.state,'pit'),/陆地/);
  assert.throws(()=>water.plan(water.state,'pit',{point:at(7)}),/陆地/);
});

test('P6 collision blocks an occupied stone wall; a private pawn is absent in a player preview',()=>{
  const {state,plan,cast}=host([at(2),{...at(10),hidden:true}]);
  const seen={player:true,tokens:[token(state)]};
  assert.equal(plan(state,'stoneWall',seen).preview.conflicts.length,0);
  const gm=plan(state,'stoneWall');
  assert.equal(gm.preview.conflicts.length,1);
  assert.throws(()=>cast(state,gm),/变化/);
  for(const kind of ['fireWall','oil','pit']){
    const p=plan(state,kind,seen);
    assert.doesNotMatch(JSON.stringify(p.preview),/pawn-1|棋子1/);
    assert.equal(p.targets.length,0);
    const truePlan=plan(state,kind);
    assert.equal(truePlan.targets.length+truePlan.landings.length,1);
  }
});

test('P6 oil does not pulse at creation, later entry pauses for GM and expiry keeps the consequence',()=>{
  const {state,plan,cast,move,edit,context,rolls}=host([at(4),at(10)]);
  const p=plan(state,'oil');
  const {next,undo}=cast(state,p);
  assert.equal(field(next).remaining,50);
  assert.equal(scene(next).fieldTasks?.length||0,0);
  assert.equal(rolls(),0);
  assert.deepEqual(p.targets.map(t=>t.id),['pawn-1']);
  const s=loading(state,next);
  const stepped=move(s);
  assert.equal(scene(stepped).fieldTasks.length,1);
  assert.ok(Math.abs(token(stepped).x-8.5)<.001);
  assert.throws(()=>undoSpellField(stepped,undo,context));
  assert.throws(()=>move(stepped),/裁定/);
  const resolved=edit(stepped,{action:'decide',taskId:scene(stepped).fieldTasks[0].id,decision:{kind:'prone'}});
  assert.equal(resolved.preferences.worldV2.actors[0].effects.at(-1).definitionId,'pf1e-prone');
  const removed=edit(resolved,{action:'remove',fieldId:p.field.id});
  assert.equal(scene(removed).fields.length,0);
  assert.equal(removed.preferences.worldV2.actors[0].effects.at(-1).definitionId,'pf1e-prone');
  assert.equal(rolls(),0);
});

test('P6 fire wall groups the strongest exposed copy of a linked actor; heat alone never causes crossing damage',()=>{
  const {state,plan,cast,move,edit,rolls}=host([at(3),at(10),at(8),at(5),at(14),{...at(7),floorId:'two',elevationMeters:3}]);
  const caster=plan(state,'fireWall');
  assert.deepEqual(caster.groups,{'pawn-1':'through','pawn-2':'near','pawn-3':'far'});
  const right=plan(state,'fireWall',{}, {hotSide:'right'});
  assert.deepEqual(right.groups,{'pawn-1':'through','pawn-4':'far'});
  const copies=structuredClone(state);
  token(copies,2).actorId=token(state,1).actorId;
  assert.deepEqual(plan(copies,'fireWall').groups,{'pawn-1':'through','pawn-3':'far'});
  const {next}=cast(state,caster);
  assert.equal(rolls(),0);
  const approached=move(next,at(8.5));
  assert.equal(rolls(),0);
  assert.equal(hp(approached),250);
  const hit=move(approached,at(13),'walk-once');
  assert.equal(hp(hit),241);
  assert.equal(rolls(),2);
  assert.equal(scene(hit).fieldJournal.log.at(-1).hits[0].group,'through');
  assert.throws(()=>move(hit,at(3),'walk-once'),/已处理/);
  assert.equal(rolls(),2);
  const turn=edit(hit,{action:'advance'});
  assert.deepEqual(scene(turn).fieldJournal.log.at(-1).hits.map(h=>[h.group,h.amount]),
    [['through',9],['near',4],['far',2]]);
  assert.deepEqual([0,1,2,3,4,5].map(i=>hp(turn,i)),[241,241,246,248,250,250]);
  assert.equal(field(turn).duration,'concentration');
  assert.equal(field(turn).remaining,undefined);
});

test('P6 fire releases concentration into a separate countdown, dispel and turn expiry never refund damage',()=>{
  const {state,plan,cast,edit}=host([at(8)]);
  const {next}=cast(state,plan(state,'fireWall'));
  const second=cast(next,plan(next,'fireWall',{point:at(22)})).next;
  let s=edit(second,{action:'endSource',source:field(second).source});
  assert.deepEqual(scene(s).fields.map(f=>f.duration),['rounds','concentration']);
  assert.equal(field(s).remaining,5);
  assert.equal(hp(s),250);
  const undo=edit(s,{action:'undo',undoId:scene(s).fieldJournal.undo.at(-1).id});
  assert.equal(field(undo).duration,'concentration');
  assert.equal(field(undo).remaining,undefined);
  for(let i=0;i<5;i++)s=edit(json(s),{action:'advance'});
  assert.equal(scene(s).fields.length,1);
  assert.equal(field(s).duration,'concentration');
  assert.equal(hp(s),230);
  s=edit(s,{action:'remove',fieldId:field(s).id});
  assert.equal(scene(s).fields.length,0);
  assert.equal(hp(s),230);
});

test('P6 temporary pits move avoiders to free edges, keep fliers in place and undo tokens with terrain',()=>{
  const {state,plan,cast,context,map,edit}=host([at(9),at(11),{...at(10),movement:{mode:'fly'},elevationMeters:1}]);
  scene(state).attackAreas=[{id:'anchor',anchor:{type:'token',tokenId:'pawn-0'},origin:at(9)}];
  const p=plan(state,'pit',{avoidIds:['pawn-0']});
  assert.equal(p.landings.length,2);
  assert.equal(p.landings[0].avoided,true);
  assert.equal(p.landings[0].fallHeightMeters,0);
  assert.equal(p.landings[0].targetElevationMeters,0);
  assert.ok(p.landings[0].x<8.5);
  assert.equal(p.landings[1].elevationMeters,-6);
  const {next,undo}=cast(state,p);
  assert.deepEqual(next.sceneEvents,scene(next).sceneEvents);
  assert.equal(token(next).x,p.landings[0].x);
  assert.equal(token(next,1).elevationMeters,-6);
  assert.equal(token(next,2).elevationMeters,1);
  assert.equal(scene(next).attackAreas[0].origin.x,token(next).x);
  assert.equal(supportAt(at(10),map,derived(next),'one').elevationMeters,-6);
  assert.equal(activeFields(scene(next).fields,derived(next),map).length,0);
  assert.equal(fieldFeatures(scene(next).fields).length,0);
  assert.throws(()=>checkFields(scene(next).fields,true));
  assert.throws(()=>edit(next,{action:'remove',fieldId:field(next).id}),/埋入/);
  const restored=loading(state,next);
  undoSpellField(restored,json(undo),context);
  assert.equal(scene(restored).sceneEvents.length,0);
  assert.deepEqual(restored.sceneEvents,[]);
  assert.equal(scene(restored).fields.length,0);
  assert.deepEqual(scene(restored).tokens,scene(state).tokens);
  assert.deepEqual(scene(restored).attackAreas,scene(state).attackAreas);
  assert.throws(()=>undoSpellField(restored,undo,context));
});

test('P6 removal only closes its own crater, survives reload and independent terrain edits, and can be undone',()=>{
  const {state,plan,cast,edit,map}=host();
  const pit=point=>({version:4,mode:'pit',origin:point,floorId:'one',distance:1.1,depth:3});
  const initial=edit(state,pit(at(6)));
  const {next}=cast(initial,plan(initial,'pit'));
  const after=edit(next,pit(at(15)));
  const restored=edit(loading(next,after),{action:'remove',fieldId:field(after).id});
  const z=s=>[6,10,15].map(x=>supportAt(at(x),map,derived(s),'one').elevationMeters);
  assert.deepEqual(z(after),[-3,-6,-3]);
  assert.deepEqual(z(restored),[-3,0,-3]);
  assert.equal(scene(restored).fields.length,0);
  const back=edit(json(restored),{action:'undo',undoId:scene(restored).fieldJournal.undo.at(-1).id});
  assert.equal(field(back).kind,'pit');
  assert.deepEqual(z(back),[-3,-6,-3]);
  assert.equal(scene(back).sceneEvents.length,3);
  for(let i=0;i<6;i++)checkFieldTurn(back,scene(back),map,{ruleset},null,null,true);
  assert.deepEqual(z(back),[-3,0,-3]);
  assert.equal(scene(back).fields.length,0);
});

test('P6 automatic pit expiry with occupants leaves a held opening for the GM without freezing turns',()=>{
  const {state,plan,cast,edit,map}=host([at(10)]);
  const {next}=cast(state,plan(state,'pit'));
  for(let i=0;i<6;i++)checkFieldTurn(next,scene(next),map,{ruleset},null,null,true);
  assert.equal(field(next).spell.held,true);
  assert.equal(field(next).remaining,undefined);
  assert.equal(token(next).elevationMeters,-6);
  assert.equal(scene(next).fieldClock.round,7);
  assert.throws(()=>edit(next,{action:'remove',fieldId:field(next).id}),/埋入/);
  Object.assign(token(next),{x:4,elevationMeters:0});
  const closed=edit(next,{action:'remove',fieldId:field(next).id});
  assert.equal(scene(closed).fields.length,0);
  assert.equal(derived(closed).craterRegions.length,0);
});

test('P6 authoring, GM and spell stone walls block the same route, support P4 holes, repairs and reloads',async()=>{
  const start=[10,11.5],end=[10,8.5],axis=[start,end];
  const project=await buildPrefabProject({id:'editor-p6-wall',placements:[
    {preset:'spawn',at:[6,16],radius:4},{preset:'map-wall-stone',id:'wall',start,end,thickness:.4}
  ]});
  const authored=await draftMap(project);
  for(const path of ['map','gm','spell']){
    const {state,plan,cast,map,edit,path:walk}=host([at(4)],path==='map'?authored:{});
    const floorId=map.floors[0].id;
    const sight=(s,reverse=false)=>inspectLineOfSight({from:{...at(reverse?14:4),elevationMeters:1},to:{...at(reverse?4:14),elevationMeters:1},
      occluders:deriveVisionOccluders(map,scene(s),derived(s))}).clear;
    const p=plan(state,'stoneWall',{}, {lengthMeters:3});
    const gm={floorId,shape:'line',origin:at(10),points:axis,
      config:{kind:'stoneWall',height:3,thickness:.4,duration:'permanent'}};
    const s=path==='map'?state:path==='gm'?edit(state,gm):cast(state,p).next;
    if(path!=='map'){
      assert.equal(field(s).duration,'permanent');
      assert.equal(field(s).blocksVision,true);
      assert.equal(field(s).blocksMovement,true);
      assert.ok(!substantial(cut(field(s).rings[0],p.field.rings[0])));
      assert.deepEqual(field(s).axis,axis);
      checkFieldTurn(s,scene(s),map,{ruleset},null,null,true);
    }
    assert.ok(!walk(s).valid&&!sight(s)&&!sight(s,true),path);
    const circle={version:4,mode:'breach',floorId,origin:at(10),distance:1.15};
    const open=edit(s,circle);
    assert.ok(walk(open).valid&&sight(open)&&sight(open,true),path);
    const loaded=loading(s,open);
    assert.ok(walk(loaded).valid&&sight(loaded)&&sight(loaded,true),path);
    const fixed=edit(loaded,{...circle,mode:'repair'});
    assert.ok(!walk(fixed).valid&&!sight(fixed)&&!sight(fixed,true),path);
    if(path==='spell'){
      assert.throws(()=>edit(s,{action:'update',fieldId:p.field.id,config:gm.config}),/移除法术/);
      const removed=edit(open,{action:'remove',fieldId:p.field.id});
      assert.ok(walk(removed).valid&&sight(removed));
      const replacement=cast(removed,plan(removed,'stoneWall',{}, {lengthMeters:3})).next;
      assert.ok(!walk(replacement).valid&&!sight(replacement));
    }
  }
});

test('P6 opted-in terrain attacks cut stone and preserve spell fire, approval switch and later walls',()=>{
  const {state,map,plan,cast,path,edit}=host();
  const stone=plan(state,'stoneWall');
  const {next}=cast(state,stone);
  const s=cast(next,plan(next,'fireWall')).next;
  const opts=enabled=>({scene:scene(s),map,terrainEnabled:enabled,casterToken:token(s),floorId:'one',
    area:{id:'blast',shape:'circle',origin:at(10),radius:1.15},
    action:{effects:{damage:[{formula:'1d4'}]},terrain:{enabled:true},environmentDestruction:{mode:'progressive'}}});
  assert.equal(previewActionArea(opts(false)).areaTerrain,undefined);
  const {areaTerrain:terrain}=previewActionArea(opts(true));
  assert.deepEqual(terrain.affectedFeatureIds,['field-'+stone.field.surface+'-0']);
  const resolve=(s,commit)=>commitActionArea(scene(s),map,{terrain,targets:[]},{},{},commit);
  resolve(s,false);
  assert.equal(scene(s).sceneEvents.length,0);
  assert.equal(path(s).valid,false);
  const missing=edit(s,{action:'remove',fieldId:stone.field.id});
  assert.throws(()=>resolve(missing,true),/变化/);
  resolve(s,true);
  assert.ok(path(s).valid);
  const fix=edit(s,{version:4,mode:'repair',origin:at(10),floorId:'one',distance:1.2});
  assert.equal(path(fix).valid,false);
  const saved=exportSave({sceneEvents:scene(s).sceneEvents},{...map,features:[{id:'existing'}]});
  assert.deepEqual(deriveSceneState(saved.sceneEvents).clipHits,derived(s).clipHits);
  const fresh=cast(s,plan(s,'stoneWall')).next;
  assert.equal(path(fresh).valid,false);
  assert.deepEqual(derived(fresh).clipHits.map(h=>h.featureId),['field-'+stone.field.surface+'-0']);
});

test('P6 trusted ground declarations share cost, trigger, duration and permissions for difficulty, fire and water',()=>{
  const {state,map,cast,path,move,edit}=host();
  let seq=0;
  const p=(s,kind,extras={})=>planSpellField({scene:scene(s),map,point:at(10),floorId:'one',id:'env-spell-custom-'+(++seq),
    profile:{action:{name:'声明测试'},ground:{kind,lengthMeters:3,widthMeters:kind==='waterWall'?.4:3,duration:'rounds',rounds:1,...extras}}});
  const difficult=cast(state,p(state,'difficult')).next;
  assert.equal(path(difficult).costMeters,13);
  const contact={when:['enter'],amount:5,damageType:'final',frequency:'move'};
  assert.throws(()=>p(state,'fire',{contact:{...contact,when:['create']}}),/施法/);
  assert.throws(()=>p(state,'waterWall',{maxLengthMeters:2}),/尺寸/);
  assert.throws(()=>p(state,'fire',{rounds:0}),/数值/);
  assert.throws(()=>p(state,'difficult',{widthMeters:300}),/地图/);
  const fire=cast(difficult,p(difficult,'fire',{contact})).next;
  const moved=move(fire);
  assert.equal(hp(moved),245);
  const water=cast(moved,p(moved,'waterWall',{maxLengthMeters:3,blocksMovement:true,blocksVision:false})).next;
  assert.equal(scene(water).fields.at(-1).blocksVision,false);
  assert.equal(path(water,at(4)).valid,false);
  const cleared=edit(json(water),{action:'advance'});
  assert.equal(scene(cleared).fields.length,0);
  assert.equal(path(cleared,at(4)).costMeters,10);
  assert.equal(hp(cleared),245);
});

test('P6 public cursor and resolved footprint agree for oblique headings, either hot side and scaled maps',()=>{
  const {state,map,plan}=host([at(2)],{metersPerUnit:2});
  for(const headingDeg of [0,90,135,-60,289.5])for(const hotSide of ['left','right']){
    const p=plan(state,'fireWall',{headingDeg},{hotSide});
    const cursor=spellFootprint(p.preview,at(10),headingDeg,map.metersPerUnit);
    assert.deepEqual(cursor.axis,p.preview.axis);
    for(const k of ['outline','heatRings']){
      const a=cursor[k][0],b=p.preview[k][0];
      assert.equal(p.preview[k].length,1);
      assert.ok(!substantial(cut(a,b))&&!substantial(cut(b,a)),k+' '+headingDeg+' '+hotSide);
    }
  }
});

test('P6 a terrain preset and overlapping GM edits retain the underlying depth without baking the spell into the map',()=>{
  const {state,plan,cast,edit,map}=host();
  const initial=edit(state,{version:4,mode:'to_rubble',origin:at(10),distance:.45,floorId:'one'});
  const {next}=cast(initial,plan(initial,'pit'));
  const exportGround=s=>captureEnvironment(scene(s),map,{include:['terrain']}).ground;
  assert.ok(exportGround(initial).length);
  assert.deepEqual(exportGround(next),exportGround(initial));
  const edited=edit(next,{version:4,mode:'pit',origin:at(10),distance:.75,depth:3,floorId:'one'});
  const z=s=>[10,11.2].map(x=>supportAt(at(x),map,derived(s),'one').elevationMeters);
  assert.deepEqual(z(edited),[-6,-6]);
  const closed=edit(json(edited),{action:'remove',fieldId:field(edited).id});
  assert.deepEqual(z(closed),[-3,0]);
  assert.deepEqual(exportGround(edited),exportGround(closed));
  assert.deepEqual([...new Set(exportGround(closed).map(g=>g.pitDepthMeters))],[3]);
});

test('P6 a flying pawn inside a temporary pit cannot be buried, an airborne pawn above it stays clear',()=>{
  const {state,plan,cast,edit,context}=host([at(10)]);
  const {next,undo}=cast(state,plan(state,'pit'));
  const id=field(next).id;
  assert.throws(()=>edit(next,{action:'undo',undoId:id}),/撤销/);
  Object.assign(token(next),{movement:{mode:'fly'},elevationMeters:-2});
  assert.throws(()=>edit(next,{action:'remove',fieldId:id}),/埋入/);
  assert.throws(()=>undoSpellField(next,undo,context),/移动/);
  Object.assign(token(next),{elevationMeters:2});
  const closed=edit(next,{action:'remove',fieldId:id});
  assert.equal(token(closed).elevationMeters,2);
  assert.equal(derived(closed).craterRegions.length,0);
  assert.throws(()=>undoSpellField(closed,undo,context),/移动|变化/);
});

test('P6 pending resistance judgment survives concentration release and final removal',()=>{
  const {state,plan,cast,move,edit,context}=host();
  context.ruleset={...ruleset,combat:{...ruleset.combat,rollGroundDamage:()=>null}};
  const {next}=cast(state,plan(state,'fireWall'));
  const hit=move(next);
  const task=scene(hit).fieldTasks[0];
  assert.match(task.reason,/法术抗力/);
  const countdown=edit(hit,{action:'endSource',source:field(hit).source});
  const resolve=s=>edit(s,{action:'decide',taskId:task.id,decision:{kind:'damage',amount:17}});
  for(const s of [countdown,edit(countdown,{action:'remove',fieldId:field(countdown).id})]){
    const paid=resolve(s);
    assert.equal(hp(paid),233);
    assert.equal(scene(paid).fieldTasks.length,0);
    assert.throws(()=>resolve(paid),/裁定/);
  }
});

test('P6 a confirmed blast opens sight and movement together, then a local repair closes both',()=>{
  const {state,map,plan,cast,path,edit}=host();
  const {next}=cast(state,plan(state,'stoneWall'));
  const status=s=>{
    const occluders=deriveVisionOccluders(map,scene(s),derived(s));
    const clear=(x,y)=>inspectLineOfSight({from:{...at(x),elevationMeters:1},to:{...at(y),elevationMeters:1},occluders}).clear;
    return [path(s).valid,clear(4,14),clear(14,4)];
  };
  const blocked=[false,false,false],open=[true,true,true];
  assert.deepEqual(status(next),blocked);
  const {areaTerrain:terrain}=previewActionArea({scene:scene(next),map,terrainEnabled:true,casterToken:token(next),floorId:'one',
    area:{id:'blast',shape:'circle',origin:at(10),radius:1.15},
    action:{effects:{damage:[{formula:'1d4'}]},terrain:{enabled:true},environmentDestruction:{mode:'progressive'}}});
  const s=structuredClone(next);
  commitActionArea(scene(s),map,{terrain,targets:[]},{},{},true);
  assert.deepEqual(status(s),open);
  const reload=loading(next,s);
  assert.deepEqual(status(reload),open);
  const fixed=edit(reload,{version:4,mode:'repair',origin:at(10),floorId:'one',distance:1.2});
  assert.deepEqual(status(fixed),blocked);
  const gm=edit(next,{floorId:'one',shape:'line',origin:at(12),points:[[12,12],[12,8]],
    config:{kind:'stoneWall',height:3,thickness:.4,duration:'manual'}});
  const kept=edit(gm,{action:'remove',fieldId:field(gm).id});
  assert.deepEqual(status(kept),blocked);
  assert.equal(scene(kept).fields.length,1);
  assert.equal(field(kept).spell,undefined);
});

test('P6 pit creation, removal and expiry are isolated from independent scene-history undo',()=>{
  const {state,plan,cast,map,edit,op,context}=host();
  const {next,undo}=cast(state,plan(state,'pit'));
  const replace=(s,sceneEvents)=>op(s,'scene.content.replace',{sceneEvents});
  assert.throws(()=>replace(next,[]),/临时坑/);
  const removed=edit(next,{action:'remove',fieldId:field(next).id});
  assert.throws(()=>replace(removed,scene(next).sceneEvents),/临时坑/);
  assert.throws(()=>undoSpellField(removed,undo,context),/变化/);
  const restored=edit(removed,{action:'undo',undoId:scene(removed).fieldJournal.undo.at(-1).id});
  undoSpellField(restored,undo,context);
  assert.equal(scene(restored).sceneEvents.length,0);
  for(let i=0;i<6;i++)checkFieldTurn(next,scene(next),map,context,null,null,true);
  assert.equal(scene(next).fields.length,0);
  assert.deepEqual(next.sceneEvents,scene(next).sceneEvents);
  assert.throws(()=>undoSpellField(next,undo,context),/变化/);
  assert.throws(()=>replace(next,[]),/临时坑/);
});

test('P6 actual wall crossings, including backtracking, are charged once per contact, not per waypoint',()=>{
  const {state,plan,cast,op,rolls}=host();
  const {next}=cast(state,plan(state,'fireWall'));
  const walk=s=>op(s,'token.movePath',{tokenId:'pawn-0',tokenIds:['pawn-0'],expectedOrigins:{'pawn-0':token(s)},
    waypoints:[at(9),at(10),at(10.1),at(11),at(10),at(4)]},'there-and-back');
  const hit=walk(next);
  assert.deepEqual(scene(hit).fieldJournal.log.at(-1).hits.map(h=>h.group),['through','through']);
  assert.equal(rolls(),4);
  assert.equal(hp(hit),232);
  assert.throws(()=>walk(hit),/已处理/);
  assert.equal(rolls(),4);
});

test('P6 pit avoidance enters an existing P5 hazard only once and the linked undo restores its previous state',()=>{
  const {state,plan,cast,context}=host([at(9)]);
  const oil=cast(state,plan(state,'oil',{point:at(6.9)})).next;
  const p=plan(oil,'pit',{avoidIds:['pawn-0']});
  const {next,undo}=cast(oil,p);
  assert.equal(scene(next).fieldTasks.length,1);
  assert.equal(scene(next).fieldTasks[0].fieldId,field(oil).id);
  assert.equal(scene(next).fieldTasks[0].phase,'enter');
  undoSpellField(next,undo,context);
  assert.deepEqual(scene(next).fields,scene(oil).fields);
  assert.equal(scene(next).fieldTasks.length,0);
  assert.deepEqual(token(next),token(oil));
  assert.equal(derived(next).craterRegions.length,0);
});

test('P6 a pending P5 judgment cannot be bypassed by relocating its pawn during a cast',()=>{
  const {state,plan,cast,move,edit}=host();
  const stepped=move(cast(state,plan(state,'oil')).next);
  const pending=scene(stepped).fieldTasks[0];
  const pit=plan(stepped,'pit',{point:at(9)});
  assert.match(pit.preview.conflicts[0].message,/裁定/);
  assert.throws(()=>cast(stepped,pit),/变化/);
  const cleared=edit(stepped,{action:'decide',taskId:pending.id,decision:{kind:'pass'}});
  const {next}=cast(cleared,plan(cleared,'pit',{point:at(9)}));
  assert.equal(token(next).elevationMeters,-6);
});

test('A01 encounter: open, request, reject stale, remove once, undo and reconnect',()=>{
  const door={id:'door',category:'door',floorId:'one',layer:'L4',mode:'object',center:[5,10],
    interaction:{kind:'door'},geometry:{type:'polygon',points:box(4.8,9,5.2,11)},
    capabilities:{openable:true,destructible:true}};
  const {state,context,op}=host([at(4)],{features:[door]});
  const start=op(state,'scene.door.use',{featureId:'door',action:'open',tokenId:'pawn-0'});
  assert.equal(scene(start).featureStates.door.open,true);
  const ask={sceneId:'home',worldId:'world',tokenId:'pawn-0',requestId:'panel',action:'request',
    target:{featureId:'door'},text:'把门板拆下来堵楼梯'};
  const player=(s,p)=>applyWorldOperations(s,[{type:'scene.freeAction',payload:p}],
    {...context,source:{role:'player',userId:'p'}}).state;
  const pending=player(start,ask);
  assert.deepEqual(scene(start),scene(pending));
  assert.equal(player(pending,ask).preferences.chatSystem.messages.length,1);
  assert.throws(()=>player(pending,{...ask,action:'approve'}));
  const decide=(s,action)=>op(s,'scene.freeAction',{...ask,action});
  const stale=json(pending);
  scene(stale).tokens=[];
  assert.throws(()=>decide(stale,'remove'));
  for(const a of ['approve','partial','reject'])assert.deepEqual(scene(decide(pending,a)),scene(start));
  const removed=decide(loading(start,decide(pending,'check')),'remove');
  assert.ok(derived(removed).destroyedObjectIds.includes('door'));
  assert.equal(scene(decide(json(removed),'remove')).sceneEvents.length,1);
  assert.throws(()=>player(removed,{...ask,requestId:'stale'}));
  const restored=decide(loading(start,removed),'undo');
  assert.deepEqual(derived(restored).destroyedObjectIds,[]);
  assert.throws(()=>decide(restored,'remove'));
});

import {assertMeleeReach} from '../src/actions/targeting.js';
import {applyActionResolutionToState} from '../src/actions/resolution.js';
import {remainingSpeed,knownRoute} from '../src/movement/distance.js';
test('A01 melee / distance, floor, solids and moved target before confirmation',()=>{
  const {state,map}=host([at(4),at(7)]);
  const s=scene(state),a=token(state),b=token(state,1);
  a.diameterMeters=2;b.diameterMeters=1;
  const check=()=>assertMeleeReach(s,map,a,b,1.5);
  assert.equal(check().centerDistanceMeters,3);
  assert.equal(check().effectiveDistanceMeters,1.5);
  b.x=6.99;assert.ok(check().inRange);
  b.floorId='two';assert.throws(check);b.floorId='one';
  map.features.push({id:'partition',category:'wall',floorId:'one',geometry:{type:'polygon',points:box(5.3,8,5.5,12)},
    capabilities:{navigation:{blocks:true,blockingHeightMeters:3}}});
  assert.throws(check);map.features=[];
  b.x=7.01;assert.throws(check);
  const before=json(state);
  assert.throws(()=>applyActionResolutionToState(state,{mode:'gm-review',caster:{tokenId:a.id},
    targeting:{meleeReach:1.5},targets:[{tokenId:b.id}]},{ruleset,mapPackage:map}),{code:'target_out_of_range'});
  assert.deepEqual(json(state),before);
});
test('A01 preview uses remaining speed and checks the intervening fog cells',()=>{
  assert.equal(remainingSpeed({speedMeters:9,speedUnits:.5,spentMeters:6,budgetMeters:18}),4.5);
  assert.equal(remainingSpeed({speedMeters:9,spentMeters:6,budgetMeters:7}),1);
  assert.equal(knownRoute([at(2),at(14)],5,x=>x!==1),false);
  assert.equal(knownRoute([at(2),at(14)],5,()=>true),true);
});

test('free action checks the live owner, identity, pose, map and payload on retry and approval',()=>{
  const door={id:'door',category:'door',floorId:'one',layer:'L4',mode:'object',center:[5,10],
    interaction:{kind:'door'},geometry:{type:'polygon',points:box(4.8,9,5.2,11)},
    capabilities:{openable:true,destructible:true}};
  const {state,context,map}=host([at(4),at(7)],{features:[door]});
  const request={sceneId:'home',worldId:'world',tokenId:'pawn-0',requestId:'door1',action:'request',
    target:{featureId:'door'},text:'拆门'};
  let control=true;
  const run=(s,role,p)=>applyWorldOperations(s,[{type:'scene.freeAction',payload:{...request,...p}}],
    {...context,source:{role,userId:role==='player'?'p':'gm'},canConsent:(u,t)=>control&&u==='p'&&t==='pawn-0'}).state;
  const pending=run(state,'player',{});
  assert.throws(()=>run(pending,'player',{text:'别的事'}));
  assert.throws(()=>run(pending,'player',{target:{x:1,y:1}}));
  const approve=s=>run(s,'gm',{action:'remove'});
  control=false;
  assert.throws(()=>approve(pending));
  control=true;
  for(const change of [s=>token(s).x=21,s=>token(s).actorId='actor-1',s=>token(s).floorId='two',
    s=>scene(s).sceneEvents.push({type:'damage',id:'before',objectIds:['door'],clipHits:[]})]){
    const stale=json(pending);change(stale);assert.throws(()=>approve(stale));
  }
  map.version='2';assert.throws(()=>approve(pending));map.version='1';
  door.hidden=true;assert.throws(()=>approve(pending));door.hidden=false;
  const asked=run(pending,'gm',{action:'question',text:'要拆哪侧？'});
  const withdrawn=run(asked,'player',{action:'withdraw'});
  assert.throws(()=>approve(withdrawn));
  assert.deepEqual(scene(withdrawn),scene(state));
  const done=approve(asked);
  assert.throws(()=>run(done,'player',{action:'withdraw'}));
  assert.equal(scene(approve(done)).sceneEvents.length,1);
  assert.deepEqual(scene(run(done,'gm',{action:'undo'})).tokens,scene(state).tokens);
});

import {minimalRuleset} from '../src/rulesets/minimal/index.js';
import {freeAction} from '../src/interaction/free-action.js';

test('free text with no dedicated card: check, partial consent and rejection never infer payment or ignition',()=>{
  const token={id:'pc',actorId:'a',placement:'map',x:2,y:2,floorId:'one'};
  const scene={id:'here',tokens:[token],sceneEvents:[],fields:[]};
  const map={id:'plain',version:'1',width:20,height:20,features:[{id:'table',category:'prop',floorId:'one'}]};
  const world={id:'world',actors:[{id:'a',system:{counter:4}}],scenes:[scene],ruleset:{id:minimalRuleset.id,version:minimalRuleset.version}};
  const state={preferences:{worldV2:world}};
  const before=json([scene,world.actors]);
  const targets=[{featureId:'table'},{x:1,y:2},{points:[{x:0,y:0},{x:2,y:1},{x:3,y:4}]}];
  for(const [i,target] of targets.entries()){
    const run=(action,role='gm')=>freeAction(state,scene,map,{sceneId:scene.id,worldId:world.id,tokenId:'pc',
      action,target,requestId:'oil-'+i,text:'只洒油'},{ruleset:minimalRuleset,source:{role,userId:role},canConsent:()=>true},
      ()=>assert.fail('unexpected mutation'));
    run('request','player');run('check');run(['approve','partial','reject'][i]);
  }
  assert.deepEqual([scene,world.actors],before);
  assert.deepEqual(state.preferences.chatSystem.messages.map(m=>m.data.status),['approve','partial','reject']);
});

test('field bitmap stays world anchored, clips at the camera edge and never reuses an observer mask',t=>{
  const old=globalThis.Path2D;
  globalThis.Path2D=class {moveTo(){} lineTo(){} closePath(){}};
  t.after(()=>{if(old)globalThis.Path2D=old;else delete globalThis.Path2D});
  let job,offset=0,layer;
  const events={};
  const win={requestAnimationFrame(fn){job=fn;return 1},clearTimeout(){},cancelAnimationFrame(){}};
  const ctx=new Proxy({getImageData:()=>({data:new Uint8Array([0,0,0,255])})},{get:(o,k)=>o[k]||(()=>{})});
  const doc={defaultView:win,documentElement:{dataset:{}},addEventListener(){},removeEventListener(){},
    createElement:()=>({style:{},setAttribute(){},getContext:()=>ctx,remove(){this.parentNode=null;}})};
  const map={on(k,fn){events[k]=fn},off(){},getContainer:()=>({ownerDocument:doc}),getZoomScale:()=>1,getZoom:()=>0,
    latLngToLayerPoint:()=>({x:0,y:0}),containerPointToLayerPoint:()=>({x:offset,y:0}),
    getSize:()=>({x:100,y:80}),getPane:()=>({append(el){layer=el;el.parentNode=this;}})};
  const f=createFieldLayer(map,{height:100,width:100});
  const list=[{id:'test',kind:'fire',floorId:'one',opacity:1,rings:[[[20,20],[35,20],[35,30],[20,30]]]}];
  const view={activeFloorId:'one',roofMode:'reveal-interior'};
  const flush=()=>{const fn=job;job=null;fn()};
  const pan=x=>{offset=x;events['move resize']()};
  f.update(list,{},view,false);flush();
  assert.deepEqual([layer.width,layer.height,layer.style.left,layer.style.top],[15,10,'20px','20px']);
  pan(10);
  assert.equal(job,null);
  assert.equal(f.diagnostics().frames,1);
  pan(25);flush();
  assert.deepEqual([layer.width,layer.style.left],[10,'25px']);
  pan(40);flush();
  assert.equal(f.diagnostics().visible,0);
  pan(0);flush();
  assert.equal(f.diagnostics().visible,1);
  f.update(list,{},view,true);flush();
  assert.equal(f.diagnostics().visible,0);
  f.visibility(()=>{});flush();
  assert.deepEqual([layer.width,layer.height,layer.style.left],[100,80,'0px']);
  pan(1);
  assert.equal(layer.parentNode,null);
  f.dispose();
});
