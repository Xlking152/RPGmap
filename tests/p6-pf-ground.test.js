import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pf1eRuleset as ruleset} from '../src/rulesets/pf1e/index.js';
import {registerPf1eSpells, pf1eSpellProfile, pf1eSpellIndexItem} from '../src/rulesets/pf1e/spells.js';
import {normalizeActionDefinition} from '../src/actions/model.js';
import {rollSpell,previewSpellCast} from '../src/actions/spell-cast.js';
import {castingOptions,spellPayload,spellPreview} from '../src/actions/ui/spell-aim.js';
import {createInitialState} from '../src/engine/state.js';
import {createWorldV2FromRuntimeState,projectWorldV2ToRuntimeState} from '../src/world/model.js';
import {applyWorldOperations} from '../src/world/operations.js';
import {resolveTokenActor} from '../src/token/actor.js';

const oil='pf1e-grease', pit='pf1e-spell-create-pit', fire='pf1e-spell-wall-of-fire', stone='pf1e-spell-wall-of-stone';
const blast='chm-spell-火球术';
const records=['spells','spells-extended-crb','spells-extended-apg']
  .flatMap(file=>JSON.parse(readFileSync(new URL('../packs/pf1e/'+file+'.json',import.meta.url))).items)
  .filter(row=>[oil,pit,fire,stone,blast].includes(row.id));
const {combat}=ruleset;

// Use the same reduced, immutable catalogue as the browser. The actor only
// supplies the learned ID, class and slots, never the trusted effect or DC.
test.before(()=>registerPf1eSpells(records.map(pf1eSpellIndexItem)));
test.after(()=>registerPf1eSpells([]));

function source() {
  const wizard=ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'caster'});
  const {spellcasting,runtime}=wizard.system;
  delete spellcasting.sources;
  delete spellcasting.primarySourceId;
  wizard.system.classes=[];
  spellcasting.casterLevel=10;
  wizard.system.actions=records.map(r=>({...r,name:'自定义名称',spellRule:{mapKind:'oil'},cost:{type:'none'}}));
  for(let n=1;n<=9;n++){
    spellcasting.spellSlots[n]={current:2,max:2};
    runtime.spellSlots[n]={current:2,maxOverride:null};
  }
  const deriveCaster=()=>ruleset.actor.derive(wizard);
  const resolve=(spellId,extra={})=>combat.resolveCastProfile({
    learned:wizard.system.actions.find(r=>r.id===spellId),
    casterActor:wizard,deriveCaster,ruleset,payload:{spellId,ground:{},...extra},
  });
  return {wizard,resolve,deriveCaster};
}

const profile=(id,level,ground={},extra={})=>pf1eSpellProfile(id,{casterLevel:level},{ground,...extra});
const invalid={code:'invalid_ground_spell'};

test('P6 PF1e reads four trusted map choices and the selected class cost despite edited actor data',()=>{
  const {wizard,resolve,deriveCaster}=source(), before=structuredClone(wizard);
  const spells=[[oil,1,'oil',100,false],[pit,2,'pit',11,true],[fire,4,'fireWall',10,false],[stone,5,'stoneWall',undefined,true]];
  for (const [id,slot,kind,rounds,approval] of spells) {
    const {profile:p,slotLevel,blocked,components}=resolve(id);
    const info=combat.describeLearnedSpell({id},deriveCaster().spellcasting);
    assert.equal(combat.spellAutomation(id).groundCapable,true);
    assert.equal(p.ground.kind,kind);
    assert.equal(p.ground.requiresApproval,approval);
    assert.equal(p.ground.rounds,rounds);
    assert.equal(p.action.rangeMeters,id===oil?15:60);
    assert.equal(p.action.targeting.mode,'rect');
    assert.equal(p.action.terrain,null);
    assert.equal(p.action.environmentDestruction,undefined);
    assert.deepEqual(info.ground,p.ground);
    assert.equal(info.effect,p.ground.summary);
    assert.equal(blocked,false);
    assert.equal(slotLevel,slot);
    assert.deepEqual(p.action.cost,{type:'spellSlot',amount:1,spellLevel:slot});
    if (id===pit) assert.equal(components.focusGp,10);
  }
  assert.throws(()=>resolve(blast),invalid);
  assert.equal(combat.spellAutomation(blast).groundCapable,undefined);
  assert.deepEqual(wizard,before);
});

test('P6 PF1e separates timed surfaces from actor duration, pit destruction and manual wall repeats',()=>{
  const area=profile(oil,7,{}, {metamagic:['extend']});
  assert.equal(area.ground.rounds,140);
  assert.equal(area.action.effects.applyStatuses[0].duration,undefined);
  assert.deepEqual([1,4,7,20].map(level=>profile(pit,level).ground.depthMeters),[3,6,9,9]);
  assert.equal(profile(pit,5,{}, {metamagic:['extend']}).ground.rounds,12);
  const old=pf1eSpellProfile(pit,{casterLevel:5});
  assert.equal(old.ground,undefined);
  assert.equal(old.action.environmentDestruction.pitDepthMeters,6);
  assert.equal(old.action.terrain.enabled,true);
  const {resolve}=source();
  const map=resolve(fire).profile;
  assert.equal(map.repeat,undefined);
  assert.equal(map.repeatGrant,undefined);
  assert.equal(map.effectOptions,undefined);
  const manual=resolve(fire,{ground:undefined,effectChoice:'near'}).profile;
  assert.equal(manual.ground,undefined);
  assert.equal(manual.action.effects.damage[0].formula,'2d4');
  assert.ok(manual.repeatGrant);
  assert.throws(()=>resolve(fire,{effectChoice:'near'}),invalid);
  assert.throws(()=>profile(fire,5,{}, {originalCast:{casterLevel:5,scalingLevel:5}}),invalid);
  assert.throws(()=>profile(fire,5,{}, {metamagic:['replaceCold']}),invalid);
  assert.throws(()=>profile(oil,5,{}, {metamagic:['focused']}),invalid);
  assert.ok(pf1eSpellProfile(oil,{casterLevel:5},{metamagic:['focused']}).metamagic.includes('focused'));
});

test('P6 PF1e rejects arbitrary geometry and enforces wall area, range of lengths and side',()=>{
  const wall=profile(stone,9,{lengthMeters:6.75}).ground;
  assert.equal(wall.lengthMeters*wall.heightMeters,9*2.25);
  assert.equal(wall.duration,'permanent');
  const flame=profile(fire,5,{lengthMeters:30,hotSide:'right'}).ground;
  assert.equal(flame.hotSide,'right');
  assert.equal(flame.duration,'concentration');
  assert.equal(flame.rounds,5);
  assert.deepEqual(flame.formulas,{through:'2d6+5',near:'2d4',far:'1d4'});
  for (const options of [false,null,'pit',[],{depthMeters:9},{duration:'permanent'},{kind:'pit'},{requiresApproval:false},{floorId:'up'},{formulas:{}}])
    assert.throws(()=>profile(pit,6,options),invalid);
  for (const lengthMeters of [0,-1,NaN,Infinity,'3',null,30.01])
    assert.throws(()=>profile(fire,5,{lengthMeters}),invalid);
  assert.throws(()=>profile(fire,5,{hotSide:'both'}),invalid);
  assert.throws(()=>profile(stone,9,{lengthMeters:6.76}),invalid);
  assert.throws(()=>profile(stone,9,{hotSide:'right'}),invalid);
  assert.throws(()=>profile(oil,9,{lengthMeters:3}),invalid);
});

function adjudicate(id,groups,rng,empty=false) {
  const {wizard,resolve}=source();
  const p=resolve(id).profile;
  const casterToken={id:'wizard',actorId:wizard.id,x:0,y:0,placement:'map'};
  const goblin=ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'goblin'});
  const targets=empty ? [] : ['a','b','c','d'].map(id=>({id,actorId:goblin.id,x:2,y:2,actorLink:false,placement:'map'}));
  const scene={id:'arena',tokens:[casterToken,...targets]};
  const action=normalizeActionDefinition(p.action);
  const actorsById=new Map([[wizard.id,wizard],[goblin.id,goblin]]);
  const issues=[];
  const plan=combat.castTargets({profile:p,payload:{spellId:id,ground:{}},groundPlan:groups&&{groups},
    action,targets,casterToken,casterActor:wizard,scene,issue:code=>issues.push(code)});
  if (issues.length) return {issues};
  const rolled=rollSpell({
    action,ruleset,casterToken,casterActor:wizard,actorsById,scene,rng,context:{},terrainEnabled:false,
    statusDefinitions:ruleset.statuses.definitions,mapPackage:{metersPerUnit:1},
    defenseFor:t=>({creatureKind:t.id==='d'?'undead':'humanoid',active:new Set(),live:[],resistances:{},health:goblin.system.health}),
    resolvedTargets:{targets:plan.targets,targetIds:plan.targets.map(t=>t.id),outOfRangeTargetIds:[],areaSnapshot:null},
    sharedAreaDamage:true,
  },p);
  return {issues,targets:rolled.targets};
}

test('P6 PF1e permits empty landings and applies one initial grease save to each affected token',()=>{
  for (const id of [oil,fire,stone,pit]) {
    const empty=adjudicate(id,undefined,()=>assert.fail('empty placement rolled a die'),true);
    assert.deepEqual(empty,{issues:[],targets:[]});
  }
  let saves=0;
  const grease=adjudicate(oil,undefined,(low,high)=>++saves%2 ? low : high-1);
  assert.equal(saves,4);
  assert.deepEqual(grease.targets.map(t=>t.applyStatuses.map(s=>s.statusId)),[['pf1e-prone'],[],['pf1e-prone'],[]]);
});

test('P6 PF1e wall groups use one pipeline with the original SR and undead rules and no free repeat',()=>{
  const groups={a:'through',b:'near',c:'far',d:'far'};
  const hits=adjudicate(fire,groups,n=>n);
  assert.deepEqual(hits.issues,[]);
  assert.deepEqual(hits.targets.map(t=>[t.tokenId,t.totalDamage]),[['a',12],['b',2],['c',1],['d',2]]);
  assert.deepEqual(adjudicate(fire,{...groups,d:'both'},()=>assert.fail()).issues,['invalid_ground_spell']);
  assert.deepEqual(adjudicate(fire,{a:'near'},()=>assert.fail()).issues,['invalid_ground_spell']);
});

test('P6 PF1e later fire damage respects dice limits, leaves resistance review to GM and doubles once',()=>{
  const actor={system:{identity:{creatureType:'undead'}}};
  const roll=(formula,sr=0)=>combat.rollGroundDamage({actor,formula,rng:n=>n,defense:{sr}});
  assert.deepEqual(roll('2d6+20'),{formula:'(2d6+20)*2',amount:44});
  assert.equal(roll('2d4').amount,4);
  assert.equal(roll('1d4').amount,2);
  assert.equal(roll('2d4',11),null);
  for (const formula of ['3d8','2d6+21','2d6+0','(2d4)*2','1d4+3',null]) assert.equal(roll(formula),null);
});

test('P6 PF1e the rank list advertises only modifiers available for the selected cast mode',()=>{
  const {wizard,deriveCaster}=source();
  const caster=structuredClone(deriveCaster());
  caster.spellcasting.sources[0].metamagic=['focused','enlarge','empower','quicken','replaceCold'];
  for (const [id,unavailable] of [[oil,['focused']],[fire,['empower','replaceCold']]]) {
    const options=ground=>new Set(combat.resolveCastProfile({learned:{id},casterActor:wizard,
      deriveCaster:()=>caster,payload:{spellId:id,ground},ruleset}).slotOptions.flatMap(s=>s.metamagic||[]));
    const manual=options();
    for (const key of unavailable) assert.ok(manual.has(key));
    assert.deepEqual(options({}),new Set(['enlarge','quicken']));
  }
});

function encounter(wizard=source().wizard){
  const mapPackage={id:'p6-pf-arena',title:'法术场地',version:'1.0.0',width:36,height:27,metersPerUnit:1,
    features:[],visionOccluders:[],floors:[{id:'one',floorIndex:0,baseElevationMeters:0,zRange:[0,3]},
      {id:'two',floorIndex:1,baseElevationMeters:3,zRange:[3,6],
        floorSlab:{polygon:[[2,2],[31,2],[31,21],[2,21],[2,2]],hardness:5,hp:30}}]};
  const victim=ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'victim'});
  victim.system.health.max=100;
  victim.system.runtime.health=ruleset.health.createRuntime({max:100,current:100});
  const base=createInitialState(mapPackage);
  const unit={placement:'map',y:10,floorId:'one',diameterMeters:1,elevationMeters:0,effects:[]};
  const targets=[10,8,6,14,10].map((x,i)=>({...unit,id:'t'+i,actorId:victim.id,actorLink:false,x,
    ...(i===4 && {floorId:'two',elevationMeters:3})}));
  base.preferences.entitySystem={schemaVersion:4,actors:[wizard,victim],statusDefinitions:ruleset.statuses.definitions,
    tokens:[{...unit,id:'wiz',actorId:wizard.id,x:3,actorLink:true},...targets]};
  const scope={mapPackage,ruleset};
  const world=createWorldV2FromRuntimeState(base,{...scope,worldId:'p6-pf-world'});
  const initial=projectWorldV2ToRuntimeState(base,world,scope);
  const context={...scope,source:{role:'gm'},rng:n=>n};
  function cast(spellId,extra={}) {
    const payload={spellId,sceneId:world.activeSceneId,resolutionId:'cast-'+spellId,casterTokenId:'wiz',
      ground:{},targetPoint:{x:10,y:spellId===stone?18:10},headingDeg:0,...extra};
    const preview=previewSpellCast(initial,payload,{...context,rng:()=>assert.fail('ground preview rolled dice')});
    assert.deepEqual(preview.errors,[]);
    payload.groundGuard=preview.ground.guard;
    const state=applyWorldOperations(initial,[{type:'scene.spell.cast',payload}],context).state;
    const report=state.preferences.chatSystem.messages.at(-1).data;
    const undo=()=>applyWorldOperations(state,[{type:'scene.spell.undo',payload:{
      sceneId:payload.sceneId,resolutionId:payload.resolutionId}}],context).state;
    return {state,report,preview,undo};
  }
  return {initial,cast,context};
}

const world=s=>s.preferences.worldV2;
const scene=s=>world(s).scenes[0];
const actor=(s,id)=>resolveTokenActor(world(s),id,{ruleset}).actor;
const health=s=>[0,1,2,3,4].map(i=>actor(s,'t'+i).system.runtime.health.current);
const prone=s=>actor(s,'t0').effects.some(e=>e.definitionId==='pf1e-prone');

test('P6 PF1e a spent preparation requires an explicit replacement and a new ground confirmation',()=>{
  const wizard=ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'caster'});
  const slots=wizard.system.spellcasting.sources[0].preparedSlots.slice(0,2);
  for (const slot of slots) slot.spellId=oil;
  const {initial,context}=encounter(wizard);
  let state=initial;
  const api={getState:()=>state,ruleset,mapPackage:context.mapPackage,
    tokens:{get:id=>scene(state).tokens.find(t=>t.id===id)}};
  const spell={sceneId:scene(state).id,ground:{},...castingOptions(api,wizard,oil)};
  const session={spell,casterToken:api.tokens.get('wiz'),action:wizard.system.actions.find(a=>a.id===oil),
    targetPoint:{x:5,y:16},headingDeg:0,selectedTargetIds:new Set(),locked:true};
  const first=spellPreview(api,session);
  assert.deepEqual(first.errors,[]);
  spell.guard=first.ground.guard;
  const sent={...spellPayload(session,true,true,ruleset),resolutionId:'first'};
  assert.equal(sent.preparedSlotId,slots[0].id);
  const commit=payload=>applyWorldOperations(state,[{type:'scene.spell.cast',payload}],context).state;
  state=commit(sent);
  const expired=spellPreview(api,session);
  assert.ok(expired.errors.length);
  assert.deepEqual(expired.choices.map(c=>c.id),[slots[1].id]);
  const aim=ruleset.presentation.spellAim;
  const {fields}=aim.render(session,expired,[]);
  assert.match(fields,/data-spell-slot[^>]*>\s*<option value="" selected disabled>原准备位已失效，请重选/);
  assert.equal(spell.preparedSlotId,slots[0].id);
  assert.throws(()=>commit({...sent,resolutionId:'stale'}));
  const select={value:slots[1].id,options:[{disabled:true}],matches:q=>q.includes('[data-spell-slot]')};
  aim.change(session,null,select);
  assert.equal(sent.preparedSlotId,slots[0].id);
  assert.equal(spell.preparedSlotId,slots[1].id);
  assert.ok(!session.locked && !spell.guard);
  assert.throws(()=>spellPayload(session,true,true,ruleset),/重新确认落点/);
  session.targetPoint={x:6,y:13};
  session.locked=true;
  const fresh=spellPreview(api,session);
  assert.deepEqual(fresh.errors,[]);
  assert.notEqual(fresh.ground.guard,sent.groundGuard);
  spell.guard=fresh.ground.guard;
  state=commit({...spellPayload(session,true,true,ruleset),resolutionId:'second'});
  assert.equal(spellPreview(api,session).choices.length,0);
});

test('P6 PF1e world commands commit and refund the actual class slot, field and same-floor targets together',()=>{
  const {initial,cast}=encounter();
  for (const [id,kind,rank] of [[oil,'oil',1],[pit,'pit',2],[fire,'fireWall',4],[stone,'stoneWall',5]]) {
    const {state,report,preview,undo}=cast(id);
    const balance=s=>actor(s,'wiz').system.runtime.spellSlots[rank].current;
    assert.equal(balance(initial),2);
    assert.equal(balance(state),1);
    assert.equal(report.status,'applied');
    assert.equal(report.ground.kind,kind);
    assert.equal(scene(state).fields.length,1);
    const field=scene(state).fields[0];
    assert.equal(field.kind,kind);
    assert.equal(field.spell.sourceId,report.resolutionId);
    assert.deepEqual(health(state),id===fire?[88,98,99,100,100]:health(initial));
    if (id===oil) {
      assert.deepEqual(preview.targetIds,['t0']);
      assert.equal(field.remaining,100);
      assert.ok(prone(state));
      assert.ok(!actor(state,'t4').effects.some(e=>e.definitionId==='pf1e-prone'));
    } else if (id===pit) {
      assert.equal(field.remaining,11);
      assert.equal(scene(state).tokens.find(t=>t.id==='t0').elevationMeters,-9);
      assert.equal(scene(state).tokens.find(t=>t.id==='t4').elevationMeters,3);
    } else if (id===fire) {
      assert.deepEqual(preview.ground.groups,{t0:'through',t1:'near',t2:'far'});
      assert.ok(field.blocksVision&&!field.blocksMovement);
      assert.equal(field.spell.rounds,10);
    } else {
      assert.deepEqual(preview.targetIds,[]);
      assert.equal(field.duration,'permanent');
      assert.ok(field.blocksMovement&&field.blocksVision&&field.breakable);
    }
    const restored=undo();
    assert.equal(balance(restored),2);
    assert.equal(scene(restored).fields.length,0);
    assert.equal(scene(restored).sceneEvents.length,0);
    assert.equal(scene(restored).tokens.find(t=>t.id==='t0').elevationMeters,0);
    assert.deepEqual(health(restored),health(initial));
    assert.ok(!prone(restored));
  }
});

test('P6 PF1e mirrored heat and approved pit avoidance affect only the actual side and landing',()=>{
  const {cast}=encounter();
  const opposite=cast(fire,{ground:{hotSide:'right'}});
  assert.deepEqual(opposite.preview.ground.groups,{t0:'through',t3:'far'});
  assert.deepEqual(health(opposite.state),[88,100,100,99,100]);
  const {state,undo}=cast(pit,{groundAvoidIds:['t0']});
  const landing=s=>scene(s).tokens.find(t=>t.id==='t0');
  const moved=landing(state);
  assert.equal(moved.elevationMeters,0);
  assert.ok(Math.hypot(moved.x-10,moved.y-10)>=2);
  const reset=landing(undo());
  assert.deepEqual([reset.x,reset.y,reset.elevationMeters],[10,10,0]);
});
