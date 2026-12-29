import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pf1eRuleset as ruleset} from '../src/rulesets/pf1e/index.js';
import {createInitialState,deriveSceneState} from '../src/engine/state.js';
import {deriveVisionOccluders,inspectLineOfSight} from '../src/spatial/kernel.js';
import {createWorldV2FromRuntimeState,projectWorldV2ToRuntimeState} from '../src/world/model.js';
import {applyWorldOperations} from '../src/world/operations.js';
import {previewSpellCast} from '../src/actions/spell-cast.js';
import {applyActionResolutionToState,dismissResolution} from '../src/actions/resolution.js';
import {projectStateForAudience} from '../src/vision/audience.js';
import {resolveTokenActor} from '../src/token/actor.js';
import {previewSceneArea} from '../src/scene/area-impact.js';
import {areaBarriers} from '../src/scene/area-barriers.js';
import {previewActionArea,checkAreaPath,commitActionArea} from '../src/actions/area-impact.js';
import {resolveActionTargets} from '../src/actions/targeting.js';
import {executeActionPipeline} from '../src/actions/pipeline.js';
import {actionCardHtml} from '../src/chat/controller.js';

const world=s=>s.preferences.worldV2, scene=s=>world(s).scenes[0];
const health=(s,id='target')=>ruleset.actor.derive(resolveTokenActor(world(s),id,{ruleset}).actor).health.current;
const notes=s=>s.preferences.chatSystem.messages.at(-1)?.data;
const spellId='chm-spell-火球术';
const card=JSON.parse(readFileSync(new URL('../packs/pf1e/spells.json',import.meta.url))).items.find(s=>s.id===spellId);
function obstacle(id='wall',kind='wall',y1=5,y2=15,overrides={}) {
  const points=[[9.75,y1],[10.25,y1],[10.25,y2],[9.75,y2]];
  const navigation={blocks:true,blockingHeightMeters:3,blockingPolygon:points,passableWhenDestroyed:true,damageCreatesPassage:true};
  return {id,kind,category:kind,material:'stone',floorId:'L4-1',center:[10,10],
    geometry:{type:'polygon',points},destructible:true,
    capabilities:{navigation,vision:{occluder:true,blockingHeightMeters:3},
      ...(kind==='door'?{openable:true}:{})},...overrides};
}
function fixture(features=[obstacle()]){
  const mapPackage={id:'p8-blast',version:'1.0.0',title:'南墙',width:30,height:30,metersPerUnit:1,features,
    floors:[{id:'L4-1',floorIndex:0,baseElevationMeters:0}]};
  const context={mapPackage,ruleset,source:{role:'gm'},rng:min=>min};
  const base=createInitialState(mapPackage);
  const wizard=ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'caster-card'});
  wizard.partyId='allies';
  const c=wizard.system.spellcasting;
  delete c.sources;
  delete c.primarySourceId;
  wizard.system.classes=[];
  wizard.system.actions=[structuredClone(card)];
  c.spellSlots[3]={current:2,max:2};
  wizard.system.runtime.spellSlots[3]={current:2,maxOverride:null};
  const guard=ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'guard-card'});
  guard.partyId='guard';
  guard.system.health.max=100;
  guard.system.runtime.health=ruleset.health.createRuntime({max:100,current:50});
  const token={placement:'map',diameterMeters:1,floorId:'L4-1',effects:[],y:10};
  base.preferences.entitySystem={schemaVersion:4,actors:[wizard,guard],
    statusDefinitions:[...ruleset.statuses.definitions],tokens:[
      {...token,id:'caster',actorId:wizard.id,actorLink:true,x:6},
      {...token,id:'target',actorId:guard.id,actorLink:false,x:12},
      {...token,id:'near',actorId:guard.id,actorLink:false,x:8,y:11},
    ]};
  const w=createWorldV2FromRuntimeState(base,{mapPackage,ruleset,worldId:'test'});
  const state=projectWorldV2ToRuntimeState(base,w,{mapPackage,ruleset});
  const payload={sceneId:w.activeSceneId,resolutionId:'p8-probe',casterTokenId:'caster',spellId,
    targetPoint:{x:8,y:10},includeAllies:false};
  const cast=(extra={})=>applyWorldOperations(state,[{type:'scene.spell.cast',payload:{...payload,...extra}}],context).state;
  const preview=(extra={})=>previewSpellCast(state,{...payload,...extra},context);
  return {state,payload,cast,preview,context};
}

test('P8 fireball checks a physical arrival path separately from each target ray',()=>{
  const {state,cast,preview,context,payload}=fixture();
  assert.deepEqual(preview().targetIds,['near']);
  const done=cast();
  assert.equal(health(done),50);
  assert.equal(health(done,'near'),45);
  assert.equal(scene(done).sceneEvents.length,0);
  assert.equal(health(state),50);
  assert.throws(()=>cast({targetPoint:{x:12,y:10}}),/施法路径/);
  const area={id:'manual',shape:'circle',radius:6,origin:payload.targetPoint,destructionEnabled:false};
  const p=previewSceneArea(scene(state),context.mapPackage,area,'L4-1');
  assert.ok(p.targetIds.includes('near'));
  assert.ok(!p.targetIds.includes('target'));
});

test('P8 opening a door or shutter admits the blast, closing it before approval stops it again',()=>{
  for(const kind of ['door','window']){
    const gate=obstacle('gate',kind,9,11,{interaction:{hostFeatureId:'wall'}});
    const {state,cast,preview,context}=fixture([obstacle(),gate]);
    const set=closed=>{scene(state).featureStates={gate:kind==='door'?{open:!closed}:{shuttered:closed}};};
    set(true);
    assert.deepEqual(preview().targetIds,['near']);
    set(false);
    assert.deepEqual(preview().targetIds,['target','near']);
    world(state).settings.combatResolutionMode='gm-review';
    const pending=cast();
    const data=notes(pending);
    assert.equal(data.status,'pending');
    set(true);
    scene(pending).featureStates=scene(state).featureStates;
    assert.throws(()=>applyActionResolutionToState(pending,data,context),/重新预览/);
    assert.equal(health(pending),50);
  }
});

test('P8 a fresh side-wall breach needs a GM decision and cannot apply damage without the actual opening',()=>{
  const {state,cast,context}=fixture();
  const pending=cast({terrainEnabled:true});
  const data=notes(pending);
  assert.equal(data.status,'pending');
  assert.match(data.gmNotes.join(' '),/破口/);
  assert.deepEqual(data.targeting.path.review,['target']);
  assert.equal(actionCardHtml(data,{isGm:true,ruleset}).match(/新破口波及待裁定/g)?.length,1);
  assert.doesNotMatch(actionCardHtml(data,{isGm:false,ruleset}),/新破口波及待裁定|侧墙破口/);
  assert.equal(health(pending),50);
  assert.equal(scene(pending).sceneEvents.length,0);
  assert.throws(()=>applyActionResolutionToState(pending,data,{...context,applyTerrain:false}),/破口|重新预览/);
  const {state:yes,resolution}=applyActionResolutionToState(pending,data,context);
  assert.equal(resolution.targeting.path,undefined);
  assert.deepEqual(previewSpellCast(yes,{sceneId:scene(yes).id,casterTokenId:'caster',spellId,
    targetPoint:{x:8,y:10},includeAllies:false},context).targetIds,['target','near']);
  assert.equal(health(yes),45);
  assert.equal(health(yes,'near'),45);
  const slots=s=>world(s).actors.find(a=>a.id==='caster-card').system.runtime.spellSlots[3].current;
  assert.equal(slots(state),2);
  assert.equal(slots(pending),1);
  assert.equal(slots(yes),1);
  const dismissed=dismissResolution(pending,data,context);
  assert.equal(slots(dismissed.state),2);
  assert.equal(dismissed.resolution.targeting.path,undefined);
  assert.equal(health(dismissed.state),50);
  assert.equal(scene(dismissed.state).sceneEvents.length,0);
  assert.equal(scene(yes).sceneEvents.length,1);
  const no=applyActionResolutionToState(pending,data,{...context,targetOverrides:{target:{skip:true}}}).state;
  assert.equal(health(no),50);
  assert.equal(health(no,'near'),45);
  assert.equal(scene(no).sceneEvents.length,1);
  assert.equal(health(state),50);
});

test('P8 transparent physical walls, drawn geometry and pure visual fields have separate rules',()=>{
  const {state,context}=fixture([]);
  const s=scene(state),map=context.mapPackage;
  const [caster,target]=s.tokens;
  const ray=()=>areaBarriers(s,map,'L4-1')?.(caster,target)??false;
  assert.equal(ray(),false);
  const points=obstacle().geometry.points;
  s.occlusionShapes=[{id:'free-wall',floorId:'L4-1',kind:'wall',points,
    blockingHeightMeters:3,blocksMovement:true,blocksVision:false}];
  assert.equal(ray(),true);
  target.elevationMeters=8;
  assert.equal(ray(),false);
  target.elevationMeters=0;
  s.occlusionShapes[0]={...s.occlusionShapes[0],blocksMovement:false,blocksVision:true};
  assert.equal(ray(),false);
  s.occlusionShapes=[];
  s.fields=[{id:'smoke',surface:'temporary',floorId:'L4-1',kind:'fireWall',height:3,
    rings:[points],blocksVision:true,blocksMovement:false}];
  assert.equal(ray(),false);
  s.fields[0]={...s.fields[0],kind:'stoneWall',blocksMovement:true};
  assert.equal(ray(),true);
  s.fields=[];
  assert.equal(ray(),false);
});

test('P8 delayed approval sees the first new temporary wall and handles the last one expiring',()=>{
  const {state,cast,context}=fixture([]);
  world(state).settings.combatResolutionMode='gm-review';
  const pending=cast(),data=notes(pending);
  const room=scene(pending);
  room.fields=[{id:'shield',surface:'guest',floorId:'L4-1',kind:'stoneWall',height:3,
    rings:[obstacle().geometry.points],blocksMovement:true,blocksVision:false}];
  assert.throws(()=>applyActionResolutionToState(pending,data,context),/重新预览/);
  assert.equal(health(pending),50);
  const skipped=applyActionResolutionToState(pending,data,{...context,targetOverrides:{target:{skip:true}}}).state;
  assert.equal(health(skipped),50);assert.equal(health(skipped,'near'),45);
  room.fields=[];
  const done=applyActionResolutionToState(pending,data,context).state;
  assert.equal(health(done),45);
  assert.equal(health(done,'near'),45);
});

test('P8 a destructive impact may touch the front arm of a bent wall but cannot pass through it to another arm',()=>{
  const wall=obstacle();
  wall.geometry.points=wall.capabilities.navigation.blockingPolygon=[
    [8,8],[13,8],[13,12],[12,12],[12,9],[9,9],[9,12],[8,12],
  ];
  const {state,context,preview}=fixture([wall]);
  const ray=areaBarriers(scene(state),context.mapPackage,'L4-1');
  const from=scene(state).tokens[0];
  assert.equal(ray(from,{x:8.5,y:10},true),false);
  assert.equal(ray(from,{x:8.5,y:10}),true);
  assert.equal(ray(from,{x:9.5,y:10},true),true);
  assert.equal(ray(from,{x:12.5,y:10},true),true);
  assert.ok(preview({terrainEnabled:true,targetPoint:{x:12.5,y:10}}).errors.some(s=>/施法路径/.test(s)));
});

test('P8 player casts cannot select a hidden victim or supply an authoritative path',()=>{
  const {state,payload,context}=fixture([]);
  const source={role:'player',userId:'u'};
  const asPlayer={...context,source,authorizedSpellCaster:'caster',spellVisibleTokenIds:new Set(['caster','near'])};
  const cast=extra=>applyWorldOperations(state,[{type:'scene.spell.cast',payload:{...payload,...extra}}],asPlayer);
  assert.throws(()=>cast({targetIds:['target']}),{code:'invalid_spell_target'});
  assert.throws(()=>cast({terrainEnabled:true}),{code:'spell_gm_only'});
  const done=cast({path:{origins:[{x:12,y:10}]}});
  assert.deepEqual(done.results[0].targetIds,['caster','near']);
  assert.equal(health(done.state),50);
  assert.equal(health(done.state,'near'),45);
  assert.equal(done.results[0].path,undefined);
  assert.equal(notes(done.state).targeting.path,undefined);
});

test('P8 public receipts omit host-only paths while private target bindings still hide the message',()=>{
  const {state,context}=fixture([]);
  const s=scene(state),[caster,target]=s.tokens;
  caster.vision={enabled:true};
  s.lighting={ambientMode:'bright'};
  target.visibility={mode:'gm',userIds:[]};
  const path={floorId:'L4-1',origins:[{x:8,y:10}]};
  const message=(token,id)=>({id,type:'combat',channel:'public',data:{kind:'action-resolution',status:'pending',
    caster:{tokenId:caster.id},targets:[{tokenId:token.id}],gmNotes:['侧墙破口由本击造成'],
    targeting:{targetIds:[token.id],path}}});
  state.preferences.chatSystem={messages:[message(caster,'ok'),message(target,'hidden')]};
  const projected=projectStateForAudience(state,{role:'player',userId:'u',user:{ownership:{[caster.actorId]:'owner'}},
    mapPackage:context.mapPackage,visionSourceTokenId:caster.id,describeVision:()=>({preciseRangeMeters:18,vagueRangeMeters:18})});
  assert.deepEqual(projected.preferences.chatSystem.messages.map(m=>m.id),['ok']);
  assert.equal(notes(projected).targeting.path,undefined);
  assert.equal(notes(projected).gmNotes,undefined);
  assert.equal(notes(state).targeting.path,path);
  assert.deepEqual(notes(state).gmNotes,['侧墙破口由本击造成']);
});

const burst={id:'burst',effects:{damage:[{formula:'1d6'}]},terrain:{enabled:true,damageValue:5,categories:['wall']},
  environmentDestruction:{mode:'progressive'},targeting:{mode:'circle',sizeMeters:6,includeAllies:true},rangeMeters:60};
function actions(s,map,points,radius=6,terrainEnabled=false){
  const impacts=points.map(position=>({position}));
  const area={id:'blast',origin:points[0],shape:'circle',radius,destructionTargets:['wall']};
  const effect=previewActionArea({scene:s,map,action:burst,area,casterToken:s.tokens[0],
    floorId:'L4-1',terrainEnabled,impacts});
  const resolution={status:'pending',caster:{tokenId:'caster'},targeting:{path:effect.path,targetIds:['target']},
    targets:[{tokenId:'target'}],terrain:effect.areaTerrain};
  return {effect,resolution,impacts};
}

test('P8 approvals preserve distinct meteor rays, including repeated centres',()=>{
  const {state,context}=fixture([]);
  const s=scene(state),map=context.mapPackage;
  const first={x:8,y:10},second={x:8,y:14};
  const points=[first,second,first,second];
  const pending=actions(s,map,points);
  assert.equal(pending.effect.path.origins.length,2);
  assert.deepEqual(pending.impacts.map(p=>p.targetIds.includes('target')),[true,true,true,true]);
  map.features=[obstacle('shield','wall',9.5,10.5)];
  assert.throws(()=>checkAreaPath(s,map,pending.resolution,new Map()),/实体隔断/);
  const current=actions(s,map,points);
  assert.deepEqual(current.impacts.map(p=>p.targetIds.includes('target')),[false,true,false,true]);
  assert.doesNotThrow(()=>checkAreaPath(s,map,current.resolution,new Map()));
});

test('P8 an earlier meteor opening a hole for a later one in the same cast still needs a GM decision',()=>{
  const {state,context}=fixture();
  const s=scene(state),map=context.mapPackage;
  s.tokens[1].x=11.25;
  const hits=actions(s,map,[{x:8,y:10},{x:8.5,y:10}],3,true);
  assert.deepEqual(hits.impacts.map(p=>p.targetIds.includes('target')),[false,true]);
  assert.deepEqual([...hits.effect.review],['target']);
  assert.throws(()=>commitActionArea(s,map,hits.resolution,{}, {},false),/破口/);
  assert.equal(s.sceneEvents.length,0);
});

test('P8 physical barricades stop blasts, passable art and regular furniture do not, and manual effects stay manual',()=>{
  const prop=obstacle('barrel','furniture');
  prop.capabilities.navigation.blocks=false;
  const {state,context,preview}=fixture([prop]);
  const s=scene(state),map=context.mapPackage;
  assert.deepEqual(preview().targetIds,['target','near']);
  map.features=[obstacle('free','wall')];
  map.features[0].capabilities.navigation.blocks=false;
  assert.deepEqual(preview().targetIds,['target','near']);
  map.features=[obstacle('shield','barricade')];
  map.features[0].capabilities.navigation.collisionGroup='structure';
  assert.deepEqual(preview().targetIds,['near']);
  const area={id:'manual',shape:'circle',origin:{x:8,y:10},radius:6};
  const result=previewActionArea({scene:s,map,action:burst,area,casterToken:s.tokens[0],
    floorId:'L4-1',terrainEnabled:false,manual:true});
  assert.ok(result.targetIds.has('target'));
  assert.equal(result.path,false);
});

test('P8 generic cards without a GM approval step skip hits through newly opened side walls',()=>{
  const {state,context}=fixture();
  const s=scene(state),caster=s.tokens[0];
  const choose=()=>resolveActionTargets({action:burst,scene:s,casterToken:caster,
    origin:caster,targetPoint:{x:8,y:10},mapPackage:context.mapPackage});
  const stage=choose();
  assert.equal(stage.review,true);
  assert.deepEqual(stage.targetIds,['near']);
  assert.ok(stage.areaTerrain.impacts.length);
  s.tokens[1].hidden=true;
  assert.equal(choose().review,undefined);
});

test('P8 aiming over a blocked point returns a drawable empty preview and the host refuses to roll',()=>{
  const {state,context}=fixture();
  const s=scene(state),caster=s.tokens[0];
  const request={action:burst,scene:s,casterToken:caster,casterActor:world(state).actors[0],
    origin:caster,targetPoint:{x:12,y:10},mapPackage:context.mapPackage,terrainEnabled:false,ruleset};
  const preview=resolveActionTargets(request);
  assert.equal(preview.pathBlocked,true);
  assert.deepEqual(preview.targetIds,[]);
  assert.ok(preview.polygon.length);
  assert.throws(()=>executeActionPipeline({...request,rng:()=>assert.fail('unexpected roll')}),/施法路径/);
});

test('P8 a hand-drawn blast rejects a hidden-behind-wall selection until the GM approves an actual breach',()=>{
  const {state,context}=fixture();
  const s=scene(state),map=context.mapPackage;
  const area={id:'manual',shape:'circle',radius:6,origin:{x:8,y:10},sourceFloorId:'L4-1',
    destructionEnabled:false,destructionTargets:['wall'],destructionMode:'progressive',destructionVersion:2};
  s.attackAreas=[area];
  const resolve=(guard,ids,ctx=context,base=state)=>applyWorldOperations(base,[{type:'scene.area.resolve',payload:{
    sceneId:s.id,resolutionId:'manual-shot',areaId:area.id,guard,formula:'5',floorId:'L4-1',targetIds:ids,
  }}],ctx).state;
  const intact=previewSceneArea(s,map,area,'L4-1');
  assert.throws(()=>resolve(intact.guard,['target']),/范围内/);
  area.destructionEnabled=true;
  const cut=previewSceneArea(s,map,area,'L4-1');
  assert.deepEqual(cut.review,['target']);
  assert.throws(()=>resolve(intact.guard,['target']),/重新预览/);
  assert.throws(()=>resolve(cut.guard,['target'],{...context,source:{role:'player'}}),{code:'area_gm_only'});
  const skipped=resolve(cut.guard,['near']);
  assert.equal(health(skipped),50);
  assert.equal(health(skipped,'near'),45);
  const confirmed=resolve(cut.guard,['target','near']);
  assert.equal(health(confirmed),45);
  assert.equal(health(confirmed,'near'),45);
  assert.equal(scene(confirmed).sceneEvents.length,1);
  assert.throws(()=>resolve(cut.guard,['target'],context,confirmed),{code:'duplicate_resolution'});
  assert.equal(health(confirmed),45);
});

test('P8 authored shutters on bound and standalone outlines survive reopening until the scene overrides them',()=>{
  for (const bound of [true,false]){
    const win=obstacle('window','window',9,11);
    const {state,context,preview}=fixture(bound?[win]:[]);
    const s=scene(state),map=context.mapPackage;
    const shape={id:'sash',kind:'window',floorId:'L4-1',points:win.geometry.points,
      blockingHeightMeters:3,blocksMovement:true,blocksVision:true,shuttered:true,
      ...(bound&&{featureId:win.id})};
    s.occlusionShapes=[shape];
    const id=bound?win.id:shape.id;
    const from={x:8,y:10,elevationMeters:1},to={...from,x:12};
    for(const [saved,closed] of [[{},true],[{shuttered:false},false],[{shuttered:true},true],[{},true]]){
      s.featureStates={[id]:saved};
      const occluders=deriveVisionOccluders(map,s,deriveSceneState([]),{floorId:'L4-1'});
      assert.equal(inspectLineOfSight({from,to,occluders,metersPerUnit:1}).clear,!closed);
      assert.equal(preview().targetIds.includes('target'),!closed);
    }
    if(bound){
      shape.shuttered=false;
      win.interaction={initialState:{shuttered:true}};
      assert.equal(preview().targetIds.includes('target'),false);
      s.featureStates[id].shuttered=false;
      assert.equal(preview().targetIds.includes('target'),true);
    }
  }
});
