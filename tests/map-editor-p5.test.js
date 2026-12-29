import test from 'node:test';
import assert from 'node:assert/strict';
import { applyWorldOperations, projectWorldOperationState, applyWorldOperationPatch, createWorldOperationPatch } from '../src/world/operations.js';
import { worldOperationsToDocumentWrites, documentWritesToWorldOperations } from '../src/documents/protocol.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { createInitialActorDelta, resolveTokenActor } from '../src/token/actor.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { deriveSceneState } from '../src/engine/state.js';
import { deriveSceneLightSources, deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { projectStateForAudience } from '../src/vision/audience.js';
import { box } from '../src/engine/damage-space.js';
import { createDocumentChanges } from '../src/documents/changes.js';
import { normalizeChatState, appendMessage } from '../src/chat/model.js';

const scene=s=>s.preferences.worldV2.scenes[0],world=s=>s.preferences.worldV2;
const token=(s,id='c')=>scene(s).tokens.find(t=>t.id===id);
const card=(s,id='c')=>resolveTokenActor(world(s),id,{ruleset}).actor;
const hp=(s,id)=>card(s,id).system.runtime.health.current;
const xOf=s=>token(s).x;
const roundtrip=v=>JSON.parse(JSON.stringify(v));
const near=(a,b,eps=.0001)=>assert.ok(Math.abs(a-b)<eps,a+' ≠ '+b);
function host({roll=2,extra={},actors=['a','b','c','d'],patch={},rule=ruleset}={}) {
  const map={id:'test',version:'1',width:36,height:27,metersPerUnit:1,features:[],visionOccluders:[],
    floors:[{id:'one',floorIndex:0,baseElevationMeters:0,zRange:[0,3]},
      {id:'two',floorIndex:1,baseElevationMeters:3,zRange:[3,6],floorSlab:{polygon:box(2,2,31,21),hardness:5,hp:30}}],...extra};
  const base=rule.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'gob'});
  base.system.health.max=25;
  base.system.runtime.health=rule.health.createRuntime({max:25,current:25});
  const tokens=actors.map(id=>({id,actorId:base.id,placement:'map',x:4,y:10,actorLink:!['c','d'].includes(id),effects:[],
    ...(['c','d'].includes(id)?{actorDelta:createInitialActorDelta(base,{ruleset:rule})}:{}),
    floorId:'one',elevationMeters:0}));
  const state=projectWorldOperationState({preferences:{worldV2:{schemaVersion:4,id:'world',name:'World',
    ruleset:{id:rule.id,version:rule.version},activeSceneId:'home',actors:[base],scenes:[{id:'home',name:'Home',tokens,
      sceneEvents:[],mapPackage:{id:'test',version:'1'},...patch}]}}});
  let count=0,rolls=0;
  const validate=createMovementAuthority(()=>map);
  function op(s,type,payload={},context={}){
    const action={type,payload:{sceneId:'home',...payload}};
    const writes=worldOperationsToDocumentWrites([action],{worldId:'world',sceneId:'home'});
    return applyWorldOperations(s,documentWritesToWorldOperations(writes),{mapPackage:map,ruleset:rule,source:{role:'gm'},
      validateTokenMovePath:args=>validate({...args,ruleset:rule}),rng(){rolls++;return roll},...context});
  }
  const plan=(s,e,manualId)=>{const resolutionId=manualId||'env-p5-'+(++count),environment={mode:'field',version:5,...e};
    const preview=previewEnvironment(scene(s),map,environment,resolutionId,world(s));
    return {environment,resolutionId,guard:preview.guard}};
  const edit=(s,e)=>op(s,'scene.field',plan(s,e)).state;
  const add=(s,config,points=box(7,8,11,12).slice(0,4),params={})=>edit(s,{config,floorId:'one',origin:{x:points[0][0],y:points[0][1]},
    points,shape:'polygon',...params});
  const undo=s=>edit(s,{action:'undo',undoId:scene(s).fieldJournal.undo.at(-1)?.id});
  const move=(s,x,id='c',more={},ctx)=>op(s,'token.movePath',{tokenId:id,tokenIds:[id],
    expectedOrigins:{[id]:token(s,id)},waypoints:[{x,y:10}],...more},ctx);
  const path=(s,x,id='c',more={})=>validate({state:s,scene:scene(s),token:token(s,id),origin:token(s,id),waypoints:[{x,y:10}],ruleset:rule,...more});
  return {map,state,op,plan,edit,add,move,undo,path,rolls:()=>rolls};
}
const fire={kind:'fire',consequence:'damage',amount:5};
const oil={kind:'oil',consequence:'slip',dc:14};
const wallLine=[[9,4],[9,17]];
const line={shape:'line'};

test('P8: a trusted field move retains immutable map history and matches full-copy damage, saves and undo', t => {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-23T00:00:00Z')});
  let seq=0;
  t.mock.method(globalThis.crypto,'randomUUID',()=>`00000000-0000-4000-8000-${String(++seq).padStart(12,'0')}`);
  const freeze=value=>{
    if(value && typeof value==='object' && !Object.isFrozen(value)){
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  };
  for (const [id,hazard] of [['a',fire],['c',fire],['c',oil],['c',{kind:'oil',consequence:'gm'}]]) {
    const {state,add,move,undo}=host();
    const baseline=freeze(add(state,hazard));
    const original=roundtrip(baseline);
    const trusted={trustedOperationHooks:true,isCanonicalData:v=>v===baseline,now:'2026-10-23T00:00:00Z'};
    const clear=move(baseline,5,id,{},trusted).state;
    assert.equal(scene(clear).sceneEvents,scene(baseline).sceneEvents);
    assert.equal(scene(clear).fields,scene(baseline).fields);
    assert.equal(scene(clear).tokens.find(t=>t.id==='d'),token(baseline,'d'));
    assert.notEqual(scene(clear).fieldJournal,scene(baseline).fieldJournal);
    for (const guard of [{trustedOperationHooks:false},{isCanonicalData:()=>false}]) {
      const slow=move(baseline,5,id,{},{...trusted,...guard}).state;
      assert.notEqual(scene(slow).sceneEvents,scene(baseline).sceneEvents);
      assert.deepEqual(slow,clear);
    }
    const nextId=seq;
    const actual=move(baseline,15,id,{},trusted);
    seq=nextId;
    const full=move(baseline,15,id,{},{...trusted,trustedOperationHooks:false});
    assert.deepEqual(actual.results,full.results);
    assert.deepEqual(world(actual.state).actors,world(full.state).actors,hazard.kind+' '+id);
    assert.deepEqual(scene(actual.state).tokens,scene(full.state).tokens,hazard.kind+' '+id);
    assert.deepEqual(scene(actual.state),scene(full.state),hazard.kind+' '+id);
    assert.deepEqual(actual.state.preferences.chatSystem.messages.map(m=>m.text),
      full.state.preferences.chatSystem.messages.map(m=>m.text));
    const restored=undo(roundtrip(actual.state));
    assert.deepEqual(token(restored,id),token(original,id));
    assert.equal(hp(restored,id),25);
    assert.deepEqual(roundtrip(baseline),original);
  }
});

test('P5: costs exact intervals once, previews never roll, failed slip truncates motion before fire, undo is atomic',()=>{
  const {state,add,move,path,rolls,undo}=host();
  let s=add(state,{kind:'difficult'},[[5,9],[9,9],[9,11],[5,11]]);
  s=add(s,{kind:'difficult'},[[6,9],[8,9],[8,11],[6,11]]);
  s=add(s,oil);
  s=add(s,fire,[[12,8],[13,8],[13,12],[12,12]]);
  near(path(s,14).costMeters,14);
  assert.equal(rolls(),0);
  const result=move(s,14);
  assert.equal(rolls(),1);
  near(xOf(result.state),7);
  near(result.results[0].motion[0].costMeters,5);
  assert.equal(hp(result.state),25);
  assert.ok(card(result.state).effects.some(e=>e.definitionId==='pf1e-prone'));
  const restored=undo(roundtrip(result.state));
  assert.equal(xOf(restored),4);
  assert.equal(card(restored).effects.length,0);
  assert.equal(rolls(),1);
});

test('P5: successful check and crossing hit only the moving instance, undo after chat clear, valid next hit',()=>{
  const {state,add,move,op,undo,rolls}=host({roll:20});
  let s=add(add(state,oil),fire);
  const first=move(s,14,'c',{}, {operationId:'one'});
  assert.equal(xOf(first.state),14);
  assert.equal(rolls(),1);
  assert.deepEqual(['a','b','c','d'].map(i=>hp(first.state,i)),[25,25,20,25]);
  const wal=roundtrip(createWorldOperationPatch(s,first.state));
  s=applyWorldOperationPatch(s,wal);
  s=undo(op(s,'chat.clear').state);
  assert.equal(hp(s),25);
  assert.equal(xOf(s),4);
  assert.throws(()=>move(s,14,'c',{}, {operationId:'one'}),/已处理/);
  assert.equal(rolls(),1);
  assert.equal(hp(move(s,14).state),20);
});

test('P5: wall movement and sight flags are independent, break and repair through P4',()=>{
  const {state,add,path,op,map}=host();
  const sight=s=>inspectLineOfSight({from:{x:4,y:10,elevationMeters:1},to:{x:14,y:10,elevationMeters:1},
    occluders:deriveVisionOccluders(map,scene(s),deriveSceneState(scene(s).sceneEvents))}).clear;
  const s=add(state,{kind:'stoneWall'},wallLine,line);
  assert.equal(sight(s),false);
  assert.equal(path(s,14).valid,false);
  const edit=(s,mode)=>{
    const environment={version:4,mode,floorId:'one',origin:{x:9,y:10},distance:1.6};
    const resolutionId='env-'+mode;
    return op(s,'scene.area.resolve',{environment,resolutionId,guard:previewEnvironment(scene(s),map,environment,resolutionId,world(s)).guard}).state;
  };
  const open=edit(s,'breach');
  assert.ok(sight(open)&&path(open,14).valid);
  const repaired=edit(open,'repair');
  assert.ok(!sight(repaired)&&!path(repaired,14).valid);
  const flame=add(state,{kind:'fireWall',blocksVision:true},wallLine,line);
  assert.ok(!sight(flame)&&path(flame,14).valid);
  const water=add(state,{kind:'waterWall',blocksMovement:true},wallLine,line);
  assert.ok(sight(water)&&!path(water,14).valid);
});

import { routeContacts, activeFields, contactArea, containsField } from '../src/scene/field-space.js';
import { exposedFields } from '../src/effects/terrain-fields.js';
import { newProject } from '../src/map-editor/project.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { inspectMapArchive, buildMapArchive, registerRegionBundleScenes } from '../src/packages/map-archive.js';
import { rehearse } from '../src/map-editor/rehearsal.js';
import { createEmptyWorldScene, createWorldV2FromRuntimeState } from '../src/world/model.js';
import { previewReset } from '../src/scene/environment-presets.js';

const pt=(x,y=10,elevationMeters=0,floorId='one')=>({x,y,elevationMeters,floorId});
const patchBox=box(2,8,6,12).slice(0,4);
const fields=s=>scene(s).fields;
const journal=s=>scene(s).fieldJournal;
const phases=(s,a,b,mode='walk',extra)=>routeContacts(activeFields(fields(s)),a,b,mode,extra).map(e=>e.phase);

test('P5: tangency, interior bends, turning back, crossing, landing and airborne altitude use the route, not its bounding box',()=>{
  const {add,state,path,rolls}=host();
  const s=add(state,{...fire,when:['enter','leave','cross']});
  assert.deepEqual(phases(s,pt(3,8),[pt(14,8)]),[]);
  assert.deepEqual(phases(s,pt(8),[pt(8),pt(9),pt(10)]),[]);
  assert.deepEqual(phases(s,pt(2),[pt(8),pt(9,9),pt(16)]),['enter','leave','cross']);
  assert.deepEqual(phases(s,pt(4),[pt(12),pt(4)]),['enter','leave','cross','enter','leave','cross']);
  assert.deepEqual(phases(s,pt(4),[pt(12)],'walk',{landing:true}),[]);
  assert.deepEqual(phases(s,pt(4),[pt(8)],'walk',{landing:true}),['enter']);
  assert.deepEqual(phases(s,pt(9,10,3,'two'),[pt(9)]),['enter']);
  assert.deepEqual(phases(s,pt(9,10,3),[pt(9)],'fly'),['enter']);
  assert.deepEqual(phases(s,pt(4,10,2),[pt(12,10,2)],'fly'),[]);
  assert.deepEqual(phases(s,pt(4,10,.5),[pt(12,10,.5)],'fly'),['enter','leave','cross']);
  const inspected=path(s,12,'c',{includeSegments:true});
  assert.deepEqual(inspected.contacts.map(c=>c.when),['进入','离开','穿越']);
  assert.equal(rolls(),0);
  assert.equal(hp(s),25);
});

test('P5: area with an excluded island does not charge the protected section, and rolls only for actual entries',()=>{
  const {state,add,path,move}=host({actors:['c']});
  const s=add(state,{...fire,difficult:true,frequency:'event'},undefined,{subtract:[box(8,9,10,11).slice(0,4)]});
  near(path(s,15).costMeters,13);
  assert.deepEqual(phases(s,pt(4),[pt(15)]),['enter','enter']);
  const end=move(s,15).state;
  assert.equal(hp(end),15);
  const once=add(state,{...fire,frequency:'move'});
  const loop=move(once,5,'c',{waypoints:[{x:14,y:10},{x:5,y:10}]}).state;
  assert.equal(hp(loop),20);
});

test('P5: first application, shared actor, per-instance HP, clock, removal and undo are separate',()=>{
  const {state,add,edit,undo,op}=host();
  const s=add(state,{...fire,when:['create','stay'],duration:'rounds',rounds:2,light:{preset:'normal'}},patchBox);
  assert.deepEqual(['a','b','c','d'].map(id=>hp(s,id)),[20,20,20,20]);
  assert.equal(journal(s).log.at(-1).hits.length,3);
  const r=edit(roundtrip(s),{action:'advance'});
  assert.equal(hp(r,'a'),15);
  assert.equal(fields(r)[0].remaining,1);
  const end=edit(r,{action:'advance'});
  assert.equal(fields(end).length,0);
  assert.equal(hp(end),10);
  assert.equal(hp(end,'b'),10);
  const back=undo(roundtrip(end));
  assert.equal(hp(back),15);
  assert.equal(fields(back)[0].remaining,1);
  const removed=edit(back,{action:'remove',fieldId:fields(back)[0].id});
  assert.equal(hp(removed),15);
  assert.equal(fields(removed).length,0);
  assert.throws(()=>op(removed,'scene.field',{...journal(removed).log[0],resolutionId:journal(s).log[0].id}));
});

test('P5: a pending judgement survives expiry, blocks further movement and can be decided or rejected exactly once',()=>{
  const {state,add,edit,move,undo}=host({actors:['c']});
  const s=add(state,{kind:'oil',consequence:'gm',when:['stay'],duration:'rounds',rounds:1},patchBox);
  const waiting=edit(s,{action:'advance'});
  assert.equal(fields(waiting).length,0);
  const task=scene(waiting).fieldTasks[0];
  assert.equal(hp(waiting),25);
  assert.throws(()=>move(waiting,8),{code:'field_pending'});
  const decide={action:'decide',taskId:task.id,decision:{kind:'damage',amount:3}};
  const done=edit(roundtrip(waiting),decide);
  assert.equal(hp(done),22);
  assert.throws(()=>edit(done,decide));
  assert.equal(hp(move(done,8).state),22);
  const restored=undo(done);
  assert.equal(hp(restored),25);
  const rejected=edit(restored,{...decide,decision:{kind:'dismiss'}});
  assert.equal(scene(rejected).fieldTasks.length,0);
  assert.equal(hp(rejected),25);
});

test('P5: a GM checkpoint suspends the unresolved suffix and rejects stale target bindings',()=>{
  const {state,add,edit,move}=host({actors:['c']});
  const s=add(add(state,{kind:'ice',consequence:'gm'}),fire,box(12,9,15,12).slice(0,4));
  const wait=move(s,17).state;
  near(xOf(wait),7);
  assert.equal(hp(wait),25);
  const task=scene(wait).fieldTasks[0],decide={action:'decide',taskId:task.id,decision:{kind:'pass'}};
  const stale=roundtrip(wait);token(stale).x++;
  assert.throws(()=>edit(stale,decide),/移动|绑定/);
  const pass=edit(wait,decide);
  near(xOf(pass),7);
  const next=move(pass,17).state;
  near(xOf(next),17);
  assert.equal(hp(next),20);
});

test('P5: per-round and once-only keys persist across a JSON reload and manual ticks',()=>{
  const {state,add,edit,move}=host({actors:['c']});
  for(const frequency of ['round','once']){
    const walk=s=>move(move(s,14).state,4).state;
    const s=walk(add(state,{...fire,frequency}));
    assert.equal(hp(s),20);
    assert.equal(hp(walk(roundtrip(s))),20);
    const later=walk(edit(roundtrip(s),{action:'advance'}));
    assert.equal(hp(later),frequency==='once'?20:15);
  }
});

test('P5: hot side follows the directed center line and disappears only along a destroyed section',()=>{
  const {state,add,op,map}=host();
  const s=add(state,{...fire,kind:'fireWall',heatLeft:3,heatRight:1},wallLine,line);
  const zone=v=>contactArea(activeFields(fields(v),deriveSceneState(scene(v).sceneEvents))[0]);
  const inZone=(v,x,y)=>containsField(zone(v),pt(x,y),'walk');
  assert.equal(inZone(s,11),true);
  assert.equal(inZone(s,7),false);
  const environment={version:4,mode:'breach',floorId:'one',origin:{x:9,y:10},distance:1.4};
  const resolutionId='env-hole';
  const cut=op(s,'scene.area.resolve',{environment,resolutionId,guard:previewEnvironment(scene(s),map,environment,resolutionId,world(s)).guard}).state;
  assert.equal(inZone(cut,11),false);
  assert.equal(inZone(cut,11,6),true);
});

test('P5: attached lights have bounded independent slots, cannot survive broken material, and respect their original switch',()=>{
  const {state,add,op,map,edit}=host();
  const lineConfig={kind:'fireWall',light:{preset:'strong',point:[9,10]}};
  const s=add(state,lineConfig,wallLine,line),id=fields(s)[0].id;
  const lights=(v,floorId='one')=>deriveSceneLightSources(map,scene(v),{floorId});
  const light=lights(s)[0];assert.equal(light.x,9);assert.equal(light.y,10);
  assert.deepEqual([light.brightRadiusMeters,light.dimRadiusMeters],[9,18]);
  assert.equal(lights(s,'two').length,0);
  const change=(v,mode)=>{
    const environment={version:4,mode,floorId:'one',origin:{x:9,y:10},distance:1.2};
    const resolutionId='env-'+mode;
    return op(v,'scene.area.resolve',{environment,resolutionId,guard:previewEnvironment(scene(v),map,environment,resolutionId,world(v)).guard}).state;
  };
  assert.equal(lights(change(s,'breach')).length,0);
  assert.equal(lights(change(change(s,'breach'),'repair')).length,1);
  const unlit=edit(s,{action:'update',fieldId:id,config:{kind:'fireWall',light:{lit:false,preset:'strong'}}});
  assert.equal(lights(change(change(unlit,'breach'),'repair')).length,0);
  const large=add(state,{kind:'fireWall',light:{preset:'weak'}},[[1,4],[34,4]],line);
  assert.equal(lights(large).length,3);
  assert.equal(sceneVisionContext(map,scene(unlit),null,{floorId:'one'}).lights.length,0);
  assert.equal(sceneVisionContext(map,scene(s),null,{floorId:'one'}).lights.length,1);
});

test('P5: authored effects survive project and archive round trips and initialize independent live scenes',async()=>{
  const project=newProject();
  project.objects=[
    {kind:'ground',id:'glow',terrain:'field',points:box(7,7,12,13).slice(0,4),effect:{
      ...fire,difficult:true,duration:'rounds',rounds:2,source:'烛台',light:{preset:'weak'}}},
    {kind:'ground',id:'wall',terrain:'field',points:box(16,7,22,13).slice(0,4),
      effect:{kind:'stoneWall',source:'庭院',duration:'permanent'}}
  ];
  const {data,svg}=inspectMapArchive(await buildProjectArchive(roundtrip(project)));
  assert.equal(data.openingFields.length,2);
  assert.ok(!svg.includes('field-env-'));
  const w=createWorldV2FromRuntimeState({preferences:{}},{mapPackage:data,ruleset});
  const pair=createEmptyWorldScene(w,{mapPackage:data,ruleset,id:'two'});
  pair.scenes[0].fields[0].remaining=1;
  assert.equal(pair.scenes[1].fields[0].remaining,2);
  assert.equal(pair.scenes[1].fields[1].blocksVision,true);
  const floorId=data.floors[0].id,steps=[
    {action:'place',floorId,point:[4,10]},{action:'walk',floorId,token:'probe-0',point:[14,10],free:true}];
  const trial=await rehearse(project,{steps});
  assert.match(trial.message,/15 米.*进入 火场/);
  await assert.rejects(rehearse(project,{steps:[...steps,{...steps[1],point:[18,10]}]}));
  assert.equal(data.openingFields[0].remaining,2);
});

test('P5: duration by designated turn resolves on the real combat clock, ordinary combat writes do not advance it',()=>{
  const {state,add,edit,op}=host({actors:['c','d']});
  const s=add(state,{...fire,when:['start','end'],duration:'end',untilTokenId:'c'},patchBox);
  const combat={state:'active',round:1,turnIndex:0,combatants:['c','d'].map(tokenId=>({tokenId,actorId:'gob'}))};
  const start=v=>op(v,'combat.replace',{combatSystem:{combat}}).state;
  const first=start(s);
  assert.equal(hp(first),20);
  assert.equal(hp(first,'d'),25);
  assert.equal(hp(start(first)),20);
  assert.throws(()=>edit(first,{action:'advance'}),/战斗/);
  const next=op(first,'combat.advance').state;
  assert.equal(hp(next),15);
  assert.equal(hp(next,'d'),25);
  assert.equal(fields(next).length,0);
});

test('P5: ending a source removes its effects and lights only, without refunding any earlier damage',()=>{
  const {state,add,map,edit,undo}=host();
  const s=add(add(add(state,{...fire,when:['create'],duration:'source',source:'炉火',light:{preset:'weak'}},patchBox),
    {kind:'oil',duration:'concentration',source:'炉火'}),{kind:'ice',source:'炉火'});
  const ended=edit(s,{action:'endSource',source:'炉火'});
  assert.deepEqual(fields(ended).map(f=>f.kind),['ice']);
  assert.equal(deriveSceneLightSources(map,scene(ended)).length,0);
  assert.equal(hp(ended),20);
  const restored=undo(ended);
  assert.equal(fields(restored).length,3);
  assert.equal(hp(restored),20);
  assert.equal(deriveSceneLightSources(map,scene(restored)).length,1);
});

test('P5: typed fire respects resistance and temporary HP, a final GM amount never applies resistance twice',()=>{
  const {state,add}=host({actors:['a']});
  const actor=world(state).actors[0];
  actor.system.defense.resistances.fire=3;
  actor.system.runtime.health.temp=1;
  const atStart=damageType=>add(state,{...fire,when:['create'],damageType},patchBox);
  const typed=atStart('fire');
  assert.equal(hp(typed,'a'),24);
  assert.equal(card(typed,'a').system.runtime.health.temp,0);
  assert.equal(hp(atStart('final'),'a'),21);
  actor.system.defense.resistances.fire=30;
  assert.equal(hp(atStart('fire'),'a'),25);
});

test('P5: a roof occludes the layer; a window and a roof breach reveal only their cutouts',()=>{
  const {state,add}=host();
  const s=add(state,{kind:'fire'});
  const view={activeFloorId:'one',roofMode:'auto',hiddenZoneIds:new Set(),peekPolygons:[]};
  const zones=[{id:'room',floorId:'roof',polygon:box(6,7,13,14)}];
  const reveal=derived=>exposedFields(fields(s),derived,view,zones);
  assert.deepEqual(reveal({}),[]);
  view.peekPolygons=[{floorId:'roof',polygon:box(6,9,8.5,11)}];
  const lit=reveal({roofBreaches:[{floorId:'roof',polygon:box(10,9,12,11)}]})[0];
  assert.equal(containsField(lit,pt(8)),true);
  assert.equal(containsField(lit,pt(9)),false);
  assert.equal(containsField(lit,pt(10.5)),true);
  view.roofMode='show-roof';
  assert.deepEqual(reveal({}),[]);
  view.roofMode='reveal-interior';view.activeFloorId='two';
  assert.deepEqual(reveal({}),[]);
});

test('P5: player snapshots and patches do not carry hidden NPC contact history, undo snapshots or source bindings',()=>{
  const {state,add,map}=host({actors:['c']});
  token(state).visibility={mode:'gm'};
  token(state).name='private-guard';
  const context={role:'player',userId:'stranger',user:{ownership:{}},ruleset,mapPackage:map,mapMetrics:{metersPerUnit:1}};
  const before=projectStateForAudience(state,context);
  const s=add(state,{...fire,when:['create'],duration:'end',untilTokenId:'c',source:'invisible-owner'},patchBox);
  assert.equal(hp(s),20);
  const after=projectStateForAudience(s,context);
  const wire=JSON.stringify([after,createWorldOperationPatch(before,after)]);
  assert.doesNotMatch(wire,/private-guard|invisible-owner|fieldJournal|fieldTasks|fieldClock|field-result|undoSnapshot|untilTokenId|resolutionBook/);
  assert.equal(fields(after)[0].name,'火场');
});

test('P5: identical bystander snapshots, patches and document changes for empty and occupied rooms, even at the chat limit',()=>{
  function replay(occupied,full){
    const {state,map,op,plan}=host({actors:['c','d']});
    // The second guard is elsewhere. Keep the same roster and map in both worlds.
    for(const t of scene(state).tokens)t.visibility={mode:'gm'};
    token(state,'d').x=19;
    if(!occupied)scene(state).tokens.shift();
    if(full)state.preferences.chatSystem={schemaVersion:1,messages:Array.from({length:500},(_,i)=>({
      id:'public-'+i,type:'chat',text:'街口消息 '+i,channel:'public'
    }))};
    const context={role:'player',userId:'outside',user:{ownership:{}},ruleset,mapPackage:map,mapMetrics:{metersPerUnit:1}};
    const view=s=>projectStateForAudience(s,context);
    let s=state,previous=view(s);
    const frames=[previous];
    const create={config:{...fire,when:['stay'],duration:'rounds',rounds:3,source:'hidden-source'},
      floorId:'one',origin:{x:2,y:8},points:box(2,8,6,12).slice(0,4),shape:'polygon'};
    for(const edit of [create,{action:'advance'},{action:'advance'},{action:'advance'}]){
      const now='2026-01-01T00:00:0'+frames.length+'.000Z';
      s=op(s,'scene.field',plan(s,edit),{now}).state;
      const snapshot=view(s);
      const patch=createWorldOperationPatch(previous,snapshot);
      frames.push({snapshot,patch,changes:createDocumentChanges(previous,snapshot,patch)});
      previous=snapshot;
    }
    if(occupied)assert.equal(hp(s,'c'),10);
    assert.equal(hp(s,'d'),25);
    assert.equal(previous.preferences.chatSystem.messages.length,full?500:0);
    return roundtrip(frames);
  }
  for(const full of [false,true])assert.deepEqual(replay(true,full),replay(false,full));
});

test('P5: each target has its own short report history across ordinary trimming, saves and manual clear',()=>{
  const {state,add,edit,op}=host({actors:['c','d']});
  state.preferences.chatSystem={schemaVersion:1,messages:Array.from({length:500},(_,i)=>({
    id:'public-'+i,type:'chat',text:'街口消息 '+i,channel:'public'
  }))};
  token(state,'d').x=19;
  assert.throws(()=>op(state,'chat.append',{text:'伪造战报',event:'combat',data:{kind:'field-result'}}),{code:'invalid_chat'});
  const reports=(s,id)=>s.preferences.chatSystem.messages.filter(m=>m.data?.tokenId===id);
  let s=add(state,{...fire,when:['create']},box(17,8,21,12).slice(0,4));
  const remote=reports(s,'d')[0].id;
  s=add(s,{...fire,amount:1,when:['stay']},box(2,8,6,12).slice(0,4));
  for(let i=0;i<12;i++)s=edit(s,{action:'advance'});
  assert.equal(reports(s,'c').length,8);
  assert.equal(reports(s,'d')[0].id,remote);
  assert.equal(s.preferences.chatSystem.messages[0].id,'public-0');
  const saved=normalizeChatState(roundtrip(s.preferences.chatSystem));
  appendMessage(saved,{type:'chat',text:'又一条街口消息'});
  assert.equal(saved.messages[0].id,'public-1');
  assert.equal(saved.messages.length,509);
  assert.equal(op(s,'chat.clear').state.preferences.chatSystem.messages.length,0);
  assert.equal(state.preferences.chatSystem.messages.length,500);
});

test('P5: guard covers occupied locations, permissions, stale plans, duplicate IDs and malicious geometry',()=>{
  const {state,plan,op,add}=host({actors:['c']});
  const data={action:'create',floorId:'one',origin:pt(8),shape:'circle',config:{kind:'ice'}};
  const payload=plan(state,data);
  assert.throws(()=>op(state,'scene.field',payload,{source:{role:'player'}}));
  const s=op(state,'scene.field',payload).state;
  assert.throws(()=>op(s,'scene.field',payload),/已处理/);
  assert.throws(()=>op(s,'scene.field',{...payload,resolutionId:'env-new'}),/变化/);
  assert.throws(()=>add(state,{kind:'stoneWall'},[[4,4],[4,16]],line),/占用/);
  assert.throws(()=>add(state,{kind:'constructor'}));
  assert.throws(()=>add(state,{...fire,amount:-1}));
  assert.throws(()=>add(state,{...fire,light:{preset:'custom',bright:4,dim:2}}));
  assert.throws(()=>add(state,{kind:'waterWall'},[[4,4],[4,-3]],line));
  assert.equal(fields(state),undefined);
});

test('P5: environment reset removes effects, pending tasks and live timers but keeps durable spent IDs',()=>{
  const {state,plan,op,map}=host();
  const payload=plan(state,{floorId:'one',origin:pt(4),shape:'circle',config:{kind:'oil',consequence:'gm',when:['create']}});
  const s=op(state,'scene.field',payload).state;
  const reset={restore:'original'};
  const p=previewReset(world(s),scene(s),map,reset);
  assert.deepEqual(p.changed.fields,[1,0]);
  assert.equal(p.changed.pending,3);
  const end=op(s,'scene.environment.reset',{...reset,guard:p.guard}).state;
  assert.equal(scene(end).fields?.length||0,0);
  assert.equal(scene(end).fieldTasks,undefined);
  assert.equal(scene(end).fieldClock,undefined);
  assert.equal(journal(end).undo.length,0);
  assert.throws(()=>op(end,'scene.field',payload),/已处理/);
});

test('P5: save log keeps a rolling window without rewriting geometry, preserves order and permits consecutive undo',()=>{
  const {state,add,edit,undo,move}=host({patch:{name:'No scene upsert'}});
  const write=(s,next,contact=false)=>{
    const patch=roundtrip(createWorldOperationPatch(s,next));
    assert.equal(patch.world.scenes.upsert.length,0);
    if(contact)assert.equal(JSON.stringify(patch.world.scenes.fieldData).includes('"rings":'),false);
    const replay=applyWorldOperationPatch(roundtrip(s),patch);
    for(const key of ['fields','fieldJournal','fieldTasks','fieldClock','tokens']){
      assert.deepEqual(roundtrip(scene(replay))[key],roundtrip(scene(next))[key],key);
    }
    return replay;
  };
  let s=write(state,add(state,fire));
  s=write(s,add(s,{kind:'difficult'}));
  s=write(s,add(s,{...fire,duration:'rounds',rounds:99,amount:2}));
  s=write(s,move(s,14).state,true);
  assert.equal(hp(s),18);
  s=write(s,undo(s),true);
  assert.equal(hp(s),25);
  const original=scene(s).fields.map(f=>f.id);
  s=write(s,edit(s,{action:'remove',fieldId:original[1]}));
  s=write(s,edit(s,{action:'advance'}));
  assert.equal(scene(s).fields.at(-1).remaining,98);
  s=write(s,undo(s));
  s=write(s,undo(s));
  assert.deepEqual(scene(s).fields.map(f=>f.id),original);
  assert.equal(scene(s).fields.at(-1).remaining,99);
  s=write(s,undo(s));
  s=write(s,undo(s));
  s=write(s,undo(s));
  assert.equal(scene(s).fields.length,0);
  s=write(s,add(s,{kind:'difficult'}));
  for(let i=0;i<85;i++)s=write(s,edit(s,{action:'advance'}),true);
  assert.equal(scene(s).fieldJournal.log.length,80);
  assert.equal(scene(s).fieldJournal.undo.length,8);
  for(let i=0;i<8;i++)s=write(s,undo(s));
  assert.equal(scene(s).fieldClock.round,78);
});

test('P5: a fall through P4 hits just the landing floor, both operations undo together after a save',()=>{
  const {state,op,add,map}=host({actors:['c','d']});
  Object.assign(token(state),{x:9,floorId:'two',elevationMeters:3});
  Object.assign(token(state,'d'),{x:9,floorId:'two',elevationMeters:5,movement:{mode:'fly'}});
  const s=add(state,fire);
  const environment={version:4,mode:'breach',origin:{x:9,y:10},floorId:'two',slabs:true,layers:1,scope:'down',distance:1.6};
  const resolutionId='env-slab',p=previewEnvironment(scene(s),map,environment,resolutionId,world(s));
  const fallen=op(s,'scene.area.resolve',{resolutionId,environment,guard:p.guard}).state;
  assert.deepEqual([token(fallen).floorId,hp(fallen),hp(fallen,'d')],['one',20,25]);
  const changed=roundtrip(fallen);
  token(changed).x=10;
  assert.throws(()=>op(changed,'scene.area.undo',{resolutionId}));
  const back=op(roundtrip(fallen),'scene.area.undo',{resolutionId}).state;
  assert.deepEqual([token(back).floorId,token(back).elevationMeters,hp(back)],['two',3,25]);
  assert.equal(scene(back).sceneEvents.length,0);
});

test('P5: real PF1e bull rush into fire hits only the pushed token; undo restores both position and instance HP',()=>{
  const {state,op,add}=host({actors:['a','c'],roll:19});
  const caster=ruleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1',{id:'fighter'});
  world(state).actors.push(caster);
  Object.assign(token(state,'a'),{actorId:'fighter',x:4,diameterMeters:1});
  Object.assign(token(state),{x:5.5,diameterMeters:1});
  const s=add(state,fire,box(6,8,14,12).slice(0,4));
  const action={action:'resolve',resolutionId:'roll-env',casterTokenId:'a',targetTokenId:'c',maneuver:'bull-rush'};
  const hit=op(s,'scene.maneuver',action).state;
  assert.ok(xOf(hit)>6);
  assert.equal(hp(hit),20);
  const back=op(roundtrip(hit),'scene.maneuver',{...action,action:'undo'}).state;
  assert.equal(hp(back),25);
  assert.equal(xOf(back),5.5);
});

test('P5: a single drag up stairs checks both travelled floors and a stop uses the true path prefix',()=>{
  const stairs={id:'up',stair:true,kind:'floor',floorId:'one',targetFloorId:'two',bidirectional:true,
    x:7,y:10,targetX:10,targetY:10,widthMeters:2};
  const {add,state,move,path,undo}=host({actors:['c'],extra:{portals:[stairs]}});
  const rect=(x,w=1)=>box(x,8,x+w,12).slice(0,4);
  let s=add(state,{...fire,name:'楼下'},rect(5));
  s=add(s,{...fire,name:'楼上的背面'},rect(5),{floorId:'two'});
  s=add(s,{...oil,name:'楼上油面'},rect(11),{floorId:'two'});
  s=add(s,{...fire,name:'楼上末端'},rect(13),{floorId:'two'});
  const preview=path(s,15,'c',{includeSegments:true});
  assert.equal(preview.valid,true,preview.reason);
  assert.deepEqual(preview.contacts.map(c=>c.name),['楼下','楼上油面','楼上末端']);
  const moved=move(s,15);
  assert.equal(token(moved.state).floorId,'two');
  near(xOf(moved.state),11);
  assert.equal(hp(moved.state),20);
  const back=undo(moved.state);
  assert.equal(token(back).floorId,'one');
  assert.equal(hp(back),25);
});

test('P5: simultaneous entry hits both overlapping fields, while skipping the route beyond a failed save',()=>{
  const {add,state,move}=host();
  const s=add(add(add(state,fire),oil),fire,box(12,8,14,12).slice(0,4));
  const moved=move(s,16).state;
  near(xOf(moved),7);
  assert.equal(hp(moved),20);
  assert.equal(journal(moved).log.at(-1).hits.length,2);
});

test('P5: ground effects follow terrain and light height, a flier over a ridge touches only its raised portion',()=>{
  const {map,state,add}=host({extra:{terrainElevationZones:[{polygon:box(8,7,9,13),elevationMeters:1.5}]}});
  const s=add(state,{...fire,when:['enter','leave'],light:{point:[8.5,10],height:1}});
  const active=activeFields(fields(s),deriveSceneState([]),map);
  const events=routeContacts(active,pt(4,10,2),[pt(14,10,2)],'fly');
  assert.deepEqual(events.map(e=>e.point.x),[8,9]);
  assert.equal(deriveSceneLightSources(map,scene(s))[0].elevationMeters,2.5);
  assert.deepEqual(routeContacts(active,pt(4),[pt(14)],'walk').map(e=>e.point.x),[7,11]);
});

test('P5: map import rejects foreign floor, live countdown, outside geometry and private field state; a registered region keeps its own clock',async()=>{
  const p=newProject();
  p.objects=[{id:'f1',kind:'ground',terrain:'field',points:box(6,6,10,10).slice(0,4),
    effect:{...fire,duration:'rounds',rounds:3,light:{point:[7,7]}}}];
  const {data,svg}=inspectMapArchive(await buildProjectArchive(p));
  const first=data.openingFields[0];
  assert.equal(first.light.pinned,true);
  for(const changed of [
    {floorId:'elsewhere'},{remaining:2},{rings:[box(4,3,100,40)]},
    {light:{...first.light,points:[[4,4]]}},{privateActor:'x'}, {when:['fail']}
  ])assert.throws(()=>inspectMapArchive(buildMapArchive({data:{...data,openingFields:[{...first,...changed}]},svg})));
  assert.throws(()=>inspectMapArchive(buildMapArchive({data:{...data,fieldJournal:{}},svg})));
  const map={manifest:{kind:'region-bundle',version:'1.0.0',id:'court',scenes:[{id:data.id,name:'庭院',sceneKey:'hall'}]},
    scenes:new Map([['hall',{data}]])};
  const load=w=>registerRegionBundleScenes(w,map).world;
  const w=load({scenes:[]}),s=w.scenes[0];
  assert.equal(s.fields[0].remaining,3);
  s.fields[0].remaining=2;s.fieldClock={round:2,seen:[]};
  s.fieldJournal={seq:1,spent:['turn-1'],log:[],undo:[]};
  s.fieldTasks=[{id:'a'}];
  assert.deepEqual(load(w).scenes[0],s);
  assert.equal(first.remaining,3);
});

test('P5: a timer never invalidates a static occluder, geometry or light changes do',()=>{
  const {add,state,map,edit}=host();
  const s=add(state,{...fire,duration:'rounds',rounds:2,light:{preset:'strong'}});
  const view=s=>sceneVisionContext(map,scene(s),null,{floorId:'one'});
  const a=view(s),next=edit(s,{action:'advance'}),b=view(next);
  assert.equal(a.geometryVersion,b.geometryVersion);
  assert.equal(a.lights.length,1);
  assert.equal(view(edit(next,{action:'advance'})).lights.length,0);
});

test('P5: a local rubble exemption never cancels an independently authored difficulty or charges overlapping penalties twice',()=>{
  const strip=(x,v)=>box(x,8,v,12).slice(0,4);
  const {add,state,path,undo}=host({patch:{sceneEvents:[{type:'damage',id:'debris',destructionTier:'L1',
    craterPolygon:strip(6,12)}]}});
  const clear=add(state,{kind:'rubble',clearRubble:true,difficult:false},strip(7,11));
  near(path(clear,14).costMeters,12);
  const extra=add(clear,{kind:'difficult'},strip(9,13));
  near(path(extra,14).costMeters,15);
  near(path(undo(extra),14).costMeters,12);
});

test('P5: GM reposition uses only the landing rather than a ray, a swimming route contacts the surface, low and high flight differ',()=>{
  const {add,state,op,undo}=host({actors:['c']});
  const s=add(state,fire);
  const snap=x=>op(s,'token.reposition',{tokenId:'c',x,y:10,placement:'map'}).state;
  assert.equal(hp(snap(14)),25);
  const hit=snap(9);
  assert.equal(hp(hit),20);
  assert.equal(xOf(undo(hit)),4);
  assert.deepEqual(phases(s,pt(4),[pt(13)],'swim'),['enter']);
  const slick=add(state,oil);
  assert.deepEqual(phases(slick,pt(4,10,.05),[pt(13,10,.05)],'fly'),[]);
  assert.deepEqual(phases(slick,pt(4),[pt(13)],'fly'),['enter']);
});

test('P5: existing scene fixtures and field lights share one budget and warn about occupied anchors',()=>{
  const {add,state,map,op}=host();
  const s=add(state,{...fire,light:{point:[9,10]}});
  const edit={version:5,mode:'field',floorId:'one',origin:{x:9,y:10},shape:'circle',distance:1.2,
    config:{kind:'fire',light:{point:[9.2,10]}}};
  assert.match(previewEnvironment(scene(s),map,edit,'env-warn').warnings.join('/'),/已有灯/);
  scene(s).lights=Array.from({length:511},(_,i)=>({id:'light-'+i,x:4,y:4,floorId:'one',preset:'weak'}));
  assert.throws(()=>previewEnvironment(scene(s),map,edit,'env-limit'),/光源/);
  assert.throws(()=>op(s,'light.place',{light:{id:'last',x:9,y:10,floorId:'one',preset:'weak'}}),{code:'light_limit'});
});
