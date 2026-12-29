import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pf1eRuleset as ruleset} from '../src/rulesets/pf1e/index.js';
import {registerPf1eSpells,pf1eSpellIndexItem} from '../src/rulesets/pf1e/spells.js';
import {applyWorldOperations,projectWorldOperationState,createWorldOperationPatch,applyWorldOperationPatch} from '../src/world/operations.js';
import {retainResolution} from '../src/world/settlements.js';
import {previewSpellCast} from '../src/actions/spell-cast.js';
import {applyActionResolutionToState,dismissResolution} from '../src/actions/resolution.js';
import {projectStateForAudience} from '../src/vision/audience.js';
import {previewEnvironment} from '../src/scene/environment-change.js';
import {worldOperationsToDocumentWrites,documentWritesToWorldOperations} from '../src/documents/protocol.js';
import {deriveSceneState} from '../src/engine/state.js';

const oil='pf1e-grease',pit='pf1e-spell-create-pit',fire='pf1e-spell-wall-of-fire',stone='pf1e-spell-wall-of-stone';
const records=['spells','spells-extended-crb','spells-extended-apg']
  .flatMap(file=>JSON.parse(readFileSync(new URL('../packs/pf1e/'+file+'.json',import.meta.url))).items)
  .filter(r=>[oil,pit,fire,stone,'chm-spell-火球术'].includes(r.id));
test.before(()=>registerPf1eSpells(records.map(pf1eSpellIndexItem)));
test.after(()=>registerPf1eSpells([]));

const world=s=>s.preferences.worldV2, scene=s=>world(s).scenes[0];
const slot=(s,i)=>world(s).actors[0].system.runtime.spellSlots[i].current;
const hp=s=>world(s).actors[1].system.runtime.health.current;
const data=s=>s.preferences.chatSystem.messages.find(m=>m.data?.resolutionId==='cast-1')?.data;
const loaded=v=>JSON.parse(JSON.stringify(v));
const mapPackage={id:'arena',version:'1.0.0',width:48,height:32,metersPerUnit:1,features:[],visionOccluders:[],
  floors:[{id:'one',floorIndex:0,baseElevationMeters:0,zRange:[0,3]}]};
const replay=(s,next)=>applyWorldOperationPatch(s,loaded(createWorldOperationPatch(s,next)));

function setup({review=false,hidden=false}={}){
  const wiz=ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'wizard'});
  const {spellcasting,runtime}=wiz.system;
  delete spellcasting.sources;
  delete spellcasting.primarySourceId;
  wiz.system.classes=[];
  spellcasting.casterLevel=10;
  wiz.system.actions=structuredClone(records);
  for(let i=1;i<=9;i++){
    spellcasting.spellSlots[i]={current:2,max:2};
    runtime.spellSlots[i]={current:2,maxOverride:null};
  }
  wiz.name='施法者';
  wiz.type='pc';
  const guard=ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'private-guard'});
  guard.type=hidden?'npc':'pc';
  guard.system.health.max=80;
  guard.system.runtime.health=ruleset.health.createRuntime({max:80,current:80});
  const tokens=[wiz,guard].map((a,i)=>({id:i?'hidden-token':'wiz',actorId:a.id,name:i?'禁区守卫':'法师',
    x:i?11:4,y:12,floorId:'one',elevationMeters:0,placement:'map',diameterMeters:1,actorLink:true,
    hidden:i===1&&hidden,visibility:{mode:i&&hidden?'gm':'public',userIds:[]},controllerUserIds:[i?'bob':'alice'],effects:[]}));
  const base=projectWorldOperationState({preferences:{worldV2:{schemaVersion:4,id:'world',name:'World',
    ruleset:{id:ruleset.id,version:ruleset.version},activeSceneId:'home',settings:{combatResolutionMode:review?'gm-review':'auto'},
    actors:[wiz,guard],statusDefinitions:ruleset.statuses.definitions,scenes:[{id:'home',name:'Home',tokens,sceneEvents:[],
      mapPackage:{id:'arena',version:'1.0.0'}}]}}});
  let rolls=0;
  const gm={ruleset,mapPackage,now:'2026-12-29T05:45:00.000Z',source:{role:'gm'},rng(n){rolls++;return n}};
  const player={...gm,authorizedSpellCaster:'wiz',source:{role:'player',userId:'alice'},
    spellVisibleTokenIds:new Set(hidden?['wiz']:['wiz','hidden-token'])};
  const view=(s,userId='alice')=>projectStateForAudience(s,{role:'player',ruleset,mapPackage,userId,
    user:{ownership:userId==='alice'?{wizard:'owner'}:userId==='bob'?{'private-guard':'owner'}:{}}});
  function run(s,type,payload,ctx=gm){
    const writes=worldOperationsToDocumentWrites([{type,payload:{sceneId:'home',...payload}}],{worldId:'world',sceneId:'home'});
    return applyWorldOperations(s,documentWritesToWorldOperations(writes),ctx).state;
  }
  const preview=(id,more={},ctx=player,s=base)=>{
    const payload={spellId:id,casterTokenId:'wiz',sceneId:'home',targetPoint:{x:11,y:id===stone?21:12},headingDeg:0,ground:{},...more};
    const result=previewSpellCast(s,payload,{...ctx,rng(){assert.fail('no preview rolls')}});
    return {result,payload:{...payload,resolutionId:'cast-1',groundGuard:result.ground?.guard}};
  };
  const submit=(id,more={},ctx=player,s=base)=>{
    const {payload,result}=preview(id,more,ctx,s);
    assert.deepEqual(result.errors,[]);
    return run(s,'scene.spell.cast',payload,ctx);
  };
  const decide=(s,opts={},dismiss=false)=>{
    const ctx={...gm,...opts,resolvedBy:{role:'gm',name:'主持人'}};
    const {state,resolution}=(dismiss?dismissResolution:applyActionResolutionToState)(s,data(s),ctx);
    const entry=state.preferences.chatSystem.messages.find(m=>m.data?.resolutionId==='cast-1');
    entry.data=resolution;
    retainResolution(world(state),resolution);
    return state;
  };
  return {base,gm,player,view,run,preview,submit,decide,rolls:()=>rolls};
}

test('P6 required approval stores only an intent, survives JSON and patch reload, and debits once',()=>{
  for (const [spell,rank] of [[stone,5],[pit,2],[oil,1],[fire,4]]) {
    const {base,submit,decide,run,player,rolls}=setup({review:spell===oil||spell===fire});
    const first=submit(spell);
    const pending=replay(base,first);
    assert.equal(data(pending).status,'pending');
    assert.equal(data(pending).resourceConsumed,null);
    assert.equal(slot(pending,rank),2);
    assert.deepEqual(scene(pending).sceneEvents,[]);
    assert.equal(scene(pending).fields?.length||0,0);
    assert.equal(rolls(),0);
    const cancelled=decide(pending,{},true);
    assert.equal(data(cancelled).status,'dismissed');
    assert.ok(!data(cancelled).groundIntent);
    assert.equal(slot(cancelled,rank),2);
    assert.equal(rolls(),0);
    assert.throws(()=>decide(pending,player),{code:'action_resolve_gm_only'});
    assert.throws(()=>submit(spell,{},player,cancelled),{code:'duplicate_resolution'});
    const approved=decide(loaded(pending));
    assert.equal(data(approved).status,'applied');
    assert.equal(slot(approved,rank),1);
    assert.equal(scene(approved).fields.length,1);
    assert.equal(scene(approved).fields[0].spell.sourceId,'cast-1');
    assert.equal(world(approved).resolutionBook[0].status,'applied');
    assert.ok(!data(approved).groundIntent);
    const count=rolls();
    assert.throws(()=>decide(approved));
    assert.throws(()=>run(approved,'scene.spell.cast',{resolutionId:'cast-1'}),{code:'duplicate_resolution'});
    assert.equal(rolls(),count);
    const restored=run(loaded(approved),'scene.spell.undo',{resolutionId:'cast-1'});
    assert.equal(slot(restored,rank),2);
    assert.equal(scene(restored).fields.length,0);
    assert.deepEqual(scene(restored).sceneEvents,[]);
    assert.equal(hp(restored),80);
  }
});

test('P6 a reaction may interrupt an intent without creating a field or spending twice',()=>{
  const {base,submit,run,view,rolls,decide}=setup();
  const guard=world(base).actors[1];
  guard.system.skills=[{id:'spellcraft',name:'法术辨识',ability:'int',ranks:4,classSkill:true}];
  guard.system.features=[{id:'ward',name:'反制',category:'feat',enabled:true}];
  guard.partyId='hostile';guard.disposition='hostile';
  const card={id:'block',actorId:guard.id,trigger:'spell',rulesetId:'pf1e',sourceKey:JSON.stringify(['feature','ward']),identifyDC:0,counterDC:0};
  world(base).settings.reactionCards=[card];
  const pending=submit(fire);
  const react=(s,decision)=>run(s,'scene.reaction',{tokenId:'hidden-token',decision,cardId:card.id,resolutionId:'cast-1'});
  assert.equal(slot(pending,4),2);
  assert.equal(data(pending).reactionWindow.entries[0].status,'waiting');
  assert.equal(data(view(pending,'bob')).kind,'reaction-prompt');
  assert.ok(!JSON.stringify(data(view(pending,'bob'))).includes(fire));
  assert.throws(()=>run(pending,'scene.reaction',{tokenId:'hidden-token',decision:'pass',resolutionId:'cast-1'},
    {ruleset,mapPackage,source:{role:'gm'},checkGroundControl(){throw Error('control revoked')}}),/control revoked/);
  assert.equal(rolls(),0);
  const countered=react(loaded(pending),'use');
  assert.equal(slot(countered,4),1);
  assert.equal(hp(countered),80);
  assert.equal(scene(countered).fields?.length||0,0);
  assert.equal(data(countered).reactionWindow.countered,true);
  assert.equal(data(countered).status,'applied');
  assert.ok(!data(countered).groundIntent);
  assert.throws(()=>react(countered,'pass'),{code:'reaction_stale'});
  const switched=loaded(pending);
  world(switched).settings.combatResolutionMode='gm-review';
  const reviewed=react(switched,'pass');
  assert.equal(data(reviewed).mode,'gm-review');
  assert.equal(data(reviewed).status,'pending');
  assert.equal(data(reviewed).ground.requiresApproval,true);
  assert.equal(data(reviewed).reactionWindow.closed,true);
  assert.equal(slot(reviewed,4),2);
  assert.equal(hp(reviewed),80);
  assert.equal(scene(reviewed).fields?.length||0,0);
  assert.equal(slot(decide(reviewed,{},true),4),2);
  const afterReview=decide(reviewed);
  assert.equal(slot(afterReview,4),1);
  assert.equal(hp(afterReview),68);
  assert.equal(scene(afterReview).fields.length,1);
  const passed=react(loaded(pending),'pass');
  assert.equal(hp(passed),68);
  assert.equal(slot(passed,4),1);
  assert.equal(scene(passed).fields.length,1);
  assert.throws(()=>react(passed,'use'),{code:'reaction_stale'});
});

test('P6 locked cast and deferred approval reject stale identity, position, slots and map geometry',()=>{
  const {base,preview,gm,submit,run,rolls,decide}=setup({hidden:true,review:true});
  const {payload}=preview(fire,{},gm);
  const pending=submit(fire);
  for(const change of [
    s=>scene(s).tokens[1].x++,
    s=>scene(s).tokens[1].actorLink=false,
    s=>scene(s).tokens[0].x++,
    s=>scene(s).occlusionShapes=[{id:'new-wall'}],
    s=>world(s).actors[0].system.runtime.spellSlots[4].current--,
  ]){
    const changed=loaded(base),request=loaded(pending);
    change(changed);
    change(request);
    assert.throws(()=>run(changed,'scene.spell.cast',payload,gm),{code:'spell_ground_stale'});
    assert.throws(()=>decide(request),{code:'spell_ground_stale'});
    assert.equal(hp(request),80);
    assert.equal(scene(request).fields?.length||0,0);
    assert.equal(rolls(),0);
  }
  assert.throws(()=>decide(pending,{applyTerrain:true}));
  assert.throws(()=>decide(pending,{groundAvoidIds:['hidden-token']}),{code:'invalid_spell_ground'});
  const spoof={kind:'action-resolution',resolutionId:'pretend',groundIntent:data(pending).groundIntent};
  assert.throws(()=>run(base,'chat.append',{event:'combat',text:'forged',data:spoof}),{code:'invalid_chat'});
});

test('P6 pit evasion uses the real token and display name, with no private landing in public events or receipts',()=>{
  const {base,submit,view,run,decide}=setup({hidden:true});
  delete scene(base).tokens[1].name;
  world(base).actors[1].name='隐名守卫';
  const pending=submit(pit,{targetPoint:{x:11,y:12,extra:'ignored user field'}});
  const landing=data(pending).ground.landings[0];
  assert.equal(landing.name,'隐名守卫');
  assert.equal(landing.elevationMeters,-9);
  assert.ok(!JSON.stringify(data(pending)).includes('ignored user field'));
  const fallen=decide(loaded(pending));
  assert.equal(scene(fallen).tokens[1].elevationMeters,-9);
  const safe=decide(loaded(pending),{groundAvoidIds:['hidden-token']});
  assert.equal(data(safe).ground.landings[0].avoided,true);
  assert.equal(scene(safe).tokens[1].elevationMeters,0);
  assert.notEqual(scene(safe).tokens[1].y,12);
  for(const result of [pending,fallen,safe]){
    const projected=JSON.stringify(view(result));
    for(const key of ['隐名守卫','hidden-token','private-guard','groundIntent','landings'])
      assert.ok(!projected.includes(key),key);
  }
  const restored=run(safe,'scene.spell.undo',{resolutionId:'cast-1'});
  assert.equal(scene(restored).tokens[1].y,12);
  assert.equal(slot(restored,2),2);
});

test('P6 private bodies receive the spell without leaking a name, status, count or unfiltered damage receipt',()=>{
  const {base,preview,submit,view,run}=setup({hidden:true});
  const {result}=preview(fire);
  assert.deepEqual(result.targetIds,[]);
  assert.deepEqual(result.ground.groups,{});
  const after=submit(fire);
  assert.equal(hp(after),68);
  assert.deepEqual(data(after).ground.groups,{'hidden-token':'through'});
  assert.equal(data(after).targets.length,1);
  const mine=view(after);
  assert.deepEqual(data(mine).targets,[]);
  assert.equal(data(mine).resourceConsumed.amount,1);
  assert.ok(!scene(mine).fields[0].spell);
  assert.equal(data(view(after,'observer')),undefined);
  for (const id of ['alice','observer']) {
    const out=JSON.stringify(view(after,id));
    for (const key of ['禁区守卫','private-guard','hidden-token','groundIntent','undoSnapshot','fieldJournal','spellVisibleTokenIds'])
      assert.equal(out.includes(key),false,key);
  }
  assert.equal(hp(run(after,'scene.spell.undo',{resolutionId:'cast-1'})),80);
  assert.equal(slot(base,4),2);
});
