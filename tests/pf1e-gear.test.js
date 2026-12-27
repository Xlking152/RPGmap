import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { performActorOperation } from '../src/actor/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { reviewedItems } from '../src/rulesets/pf1e/gear.js';
import { contextualAttack } from '../src/rulesets/pf1e/maneuvers.js';
import { consumeCasterResourceInState, refundCasterResourceInState } from '../src/actions/resolution.js';

const read = key => JSON.parse(readFileSync(new URL('../packs/pf1e/' + key + '.json',import.meta.url)));
const extra = key => read(key + '-extra').items;
const item = id => reviewedItems().find(i=>i.id===id) || extra('items').find(i=>i.id===id);
const create = () => ruleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1', {id:'actor-1'});
const apply = (actor, op) => performActorOperation(actor, op, {ruleset,rng:()=>5});
const add = (actor, id) => apply(actor,{type:'item.upsert',item:item(id),grant:true});
const equip = (actor, id) => apply(actor,{type:'item.toggle-equip',itemId:id,equipped:true});
const use = (actor, id) => apply(actor,{type:'item.use',itemId:id});
const derive = actor => ruleset.actor.derive(actor);
const world = state => state.preferences.worldV2;
const scene = state => world(state).scenes[0];
const actorFor = (state,id) => resolveTokenActor(world(state),id,{ruleset}).actor;
const mapPackage = {id:'arena',version:'1.0.0',title:'战技测试',width:80,height:80,metersPerUnit:1,features:[]};
const context = {mapPackage,ruleset,source:{role:'gm'},rng:()=>19};
function fixture(maneuver='trip', configure=()=>{}) {
  const base = createInitialState(mapPackage);
  const fighter = create();
  const goblin = ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'actor-2'});
  fighter.partyId='friends';
  goblin.partyId='enemies';
  configure(fighter,goblin);
  const token = {placement:'map',y:10,diameterMeters:1,effects:[]};
  base.preferences.entitySystem={schemaVersion:4,actors:[fighter,goblin],statusDefinitions:[...ruleset.statuses.definitions],
    tokens:[{...token,id:'fighter',actorId:fighter.id,actorLink:true,x:10},
      {...token,id:'foe',actorId:goblin.id,actorLink:false,x:11.5}]};
  const doc=createWorldV2FromRuntimeState(base,{mapPackage,ruleset,worldId:'test-arena'});
  const state=projectWorldV2ToRuntimeState(base,doc,{mapPackage,ruleset});
  const payload={action:'resolve',sceneId:doc.activeSceneId,resolutionId:'roll-1',casterTokenId:'fighter',targetTokenId:'foe',maneuver};
  return {state,payload};
}
const run = (state,payload,opts={})=>applyWorldOperations(state,[{type:'scene.maneuver',payload}],{...context,...opts});
const undo = (state,payload)=>run(state,{...payload,action:'undo'}).state;
const has = (state,tokenId,id)=>actorFor(state,tokenId).effects.some(fx=>fx.definitionId===id);

test('typed trait bonuses, aliases and conditional attack rules do not double count',()=>{
  const actor=create();
  const before=derive(actor);
  actor.system.features=['chm-trait-应变者','chm-trait-自制力','chm-trait-战术家','chm-trait-解剖师','preset-improved-init',
    'chm-feat-精通先攻','chm-feat-近距射击','chm-feat-未知'].map(id=>({id,name:id,enabled:true,
    modifiers:[{target:'combat.attack',value:50,mode:'add'}]}));
  const after=derive(actor);
  assert.equal(after.combat.initiative,before.combat.initiative+6);
  assert.equal(after.combat.meleeAttack,before.combat.meleeAttack);
  const bow=read('actions').items.find(a=>a.id==='pf1e-longbow');
  assert.deepEqual(contextualAttack(bow,actor,actor,9),{attack:1,damage:1,defense:0});
  assert.equal(contextualAttack(bow,actor,actor,9.1).attack,0);
  const check=ruleset.actions.evaluateActionCheck({kind:'attack',action:bow,casterActor:actor,modifier:5,rng:()=>20});
  assert.equal(check.confirmModifier,6);
});
test('equipped rings share slots and nonstacking deflection, armor limits Dex for AC only',()=>{
  const actor=create();
  actor.system.defense={};
  actor.system.attributes.dex=20;
  const before=derive(actor);
  for(const id of ['preset-ring-prot-1','gear-protection-2','gear-protection-3']) add(actor,id);
  equip(actor,'preset-ring-prot-1');equip(actor,'gear-protection-2');
  assert.equal(equip(actor,'gear-protection-3').blocked,'equipment_slot_full');
  assert.equal(derive(actor).defense.ac,before.defense.ac+2);
  const plate=extra('items').find(i=>i.name==='全身甲');
  add(actor,plate.id);equip(actor,plate.id);
  const after=derive(actor);
  assert.equal(after.defense.ac,10+1+2+9);
  assert.equal(after.combat.cmd,before.combat.cmd+2);
  assert.equal(after.combat.initiative,before.combat.initiative);
});
test('grant, use, empty, unlimited and charges are independent of untrusted effect text',()=>{
  const actor=create();
  apply(actor,{type:'health.damage',amount:11});
  const potion='preset-potion-clw',wand='preset-wand-clw';
  assert.equal(add(actor,potion).value.quantity,1);
  assert.equal(add(actor,potion).value.quantity,2);
  assert.equal(use(actor,potion).healing.applied,6);
  assert.equal(derive(actor).health.current,7);
  use(actor,potion);
  assert.equal(use(actor,potion).blocked,'insufficient_quantity');
  add(actor,wand);use(actor,wand);
  assert.equal(add(actor,wand).blocked,'charged_item_already_owned');
  const findWand=()=>actor.system.inventory.find(i=>i.id===wand);
  assert.equal(findWand().charges.current,49);
  apply(actor,{type:'rest.long'});
  assert.equal(findWand().charges.current,49);
  findWand().unlimited=true;
  assert.equal(use(actor,wand).consumed,0);
  assert.equal(findWand().charges.current,49);
  apply(actor,{type:'item.upsert',item:{id:'custom',name:'治疗轻伤药水',usable:true,quantity:1,useEffect:'heal 999'}});
  assert.equal(use(actor,'custom').healing,undefined);
});
test('ammunition consumption and refund follow the actor and the bow item',()=>{
  const {state}=fixture('trip',actor=>add(actor,'gear-ammo-arrows'));
  const action=extra('actions').find(a=>a.name==='短弓');
  assert.equal(action.ammo.itemId,'gear-ammo-arrows');
  const spent=consumeCasterResourceInState(state,{casterTokenId:'fighter',action,ruleset});
  const amount=state=>actorFor(state,'fighter').system.inventory.find(i=>i.id==='gear-ammo-arrows').quantity;
  assert.equal(amount(spent.state),19);
  assert.equal(amount(refundCasterResourceInState(spent.state,spent.resourceConsumed,{ruleset}).state),20);
});
test('GM maneuvers honor the room review mode before applying any target change',()=>{
  const {state,payload}=fixture();
  (world(state).settings ||= {}).combatResolutionMode='gm-review';
  const before=structuredClone(scene(state).tokens);
  const pending=run(state,payload);
  assert.equal(pending.results[0].status,'pending');
  assert.equal(pending.state.preferences.chatSystem.messages.at(-1).data.mode,'gm-review');
  assert.deepEqual(scene(pending.state).tokens,before);
});

test('maneuver uses trusted CMB vs CMD, conditional feat bonus, size, scene, duplicate and permission guards',()=>{
  const {state,payload}=fixture('trip',(a,b)=>{
    a.system.features=[{id:'chm-feat-精通摔绊'},{id:'chm-feat-高等摔绊'}];
    b.system.features=[{id:'chm-feat-精通摔绊'}];
  });
  const {state:hit,results:[result]}=run(state,payload);
  const message=hit.preferences.chatSystem.messages.at(-1);
  assert.equal(message.channel, 'scene');
  assert.equal(message.sceneId, payload.sceneId);
  assert.equal(result.check.modifier,derive(actorFor(state,'fighter')).combat.cmb+4);
  assert.equal(result.check.targetValue,derive(actorFor(state,'foe')).combat.cmd+2);
  assert.ok(has(hit,'foe','pf1e-prone'));
  assert.equal(has(undo(hit,payload),'foe','pf1e-prone'),false);
  assert.throws(()=>run(hit,payload),{code:'duplicate_resolution'});
  assert.throws(()=>run(state,payload,{source:{role:'player'}}),{code:'maneuver_gm_only'});
  assert.throws(()=>run(state,{...payload,sceneId:'wrong'}));
  assert.throws(()=>run(state,{...payload,maneuver:'unknown'}));
  scene(state).tokens[1].x=50;
  assert.throws(()=>run(state,payload));
  const huge=fixture('trip',(_,b)=>{b.system.identity.size='huge'});
  assert.throws(()=>run(huge.state,huge.payload),{code:'maneuver_size'});
});
test('grapple applies to both participants, dirty trick has a duration and a failed trip can knock down the attacker',()=>{
  const {state,payload}=fixture('grapple');
  const {state:hit}=run(state,payload);
  for(const id of ['fighter','foe']) {
    assert.ok(has(hit,id,'pf1e-grappled'));
    assert.equal(has(undo(hit,payload),id,'pf1e-grappled'),false);
  }
  const dirty=run(state,{...payload,maneuver:'dirty-trick'});
  assert.equal(actorFor(dirty.state,'foe').effects.find(f=>f.definitionId==='pf1e-blinded').duration.remaining,dirty.results[0].outcome.rounds);
  const miss=fixture('trip',(_,b)=>{b.system.combat.miscCmd=25});
  const fallen=run(miss.state,miss.payload,{rng:()=>1});
  assert.ok(has(fallen.state,'fighter','pf1e-prone'));
});
test('bull rush stops at a wall, does not spend turn budget, and cannot undo through later movement',()=>{
  const {state,payload}=fixture('bull-rush');
  const x=state=>scene(state).tokens[1].x;
  const {state:moved,results:[result]}=run(state,payload);
  assert.equal(result.outcome.movedMeters,result.outcome.meters);
  assert.ok(x(moved)>x(state));
  assert.equal(x(undo(moved,payload)),x(state));
  scene(moved).tokens[1].x+=2;
  assert.throws(()=>undo(moved,payload),{code:'maneuver_conflict'});
  const wall={id:'wall',geometry:{type:'polygon',points:[[12,5],[13,5],[13,15],[12,15]]},
    capabilities:{navigation:{blocks:true,blockingHeightMeters:4,collisionGroup:'structure'}}};
  const blocked=run(state,payload,{mapPackage:{...mapPackage,features:[wall]}});
  assert.equal(x(blocked.state),x(state));
});
test('disarming an independently instantiated creature changes only that instance and can be undone',()=>{
  const {state,payload}=fixture('disarm',(_,b)=>{b.system.inventory=[{id:'axe',name:'斧',category:'weapon',quantity:1,equipped:true}]});
  const {state:hit}=run(state,payload);
  assert.equal(actorFor(hit,'foe').system.inventory[0].equipped,false);
  assert.equal(world(hit).actors[1].system.inventory[0].equipped,true);
  assert.equal(actorFor(undo(hit,payload),'foe').system.inventory[0].equipped,true);
});
test('published inventory, features and actions are reproducible, unique and omit translated source blocks',()=>{
  const manifest=read('manifest');
  for(const key of ['features','items','actions']){
    const items=extra(key);
    assert.ok(items.length>80);
    assert.equal(manifest.packs.find(p=>p.file===key+'-extra.json').count,items.length);
    const all=[...items,...read(key).items];
    assert.equal(new Set(all.map(i=>i.id)).size,all.length);
    for(const i of all) {
      assert.equal(i.sourceFile,undefined);
      assert.equal(i.englishName,undefined);
      assert.ok(i.description.length<180);
    }
  }
});
const localDir = process.env.RPGMAP_PF1E_SOURCE || '../output/pf1e-source-232';
test('local reference parser expands and deduplicates each category',{skip:!existsSync(localDir)},async()=>{
  const {parseGear}=await import('../scripts/pf1e-gear.mjs');
  const data=await parseGear(localDir);
  assert.deepEqual(data.report.missing,[]);
  assert.ok(data.feats.some(f=>f.id==='chm-feat-感染法术'));
  assert.ok(!data.feats.some(f=>f.name==='附魔系'));
  assert.ok(data.feats.every(f=>f.description.split('\n').filter(t=>/^(?:专长效果|效果|好处|利益|收益|益处|获益|能力):/.test(t)).length===1));
  for(const [k,min] of Object.entries({feats:1500,traits:300,actions:220,items:1200})){
    assert.ok(data[k].length>min);
    assert.equal(data[k].length,new Set(data[k].map(x=>x.id)).size);
  }
});

test('local feat importer separates unanchored titles, inline prerequisite links and titles split over two lines',async()=>{
  const {featEntries}=await import('../scripts/pf1e-gear.mjs');
  const html=`<p><a name="feat-test-first"></a>示例甲(Test One)〔战斗〕</p>
    <p>先决条件：<a name="feat-test-other"></a>示例丙(Test Three)，训练。</p>
    <p>专长效果：第一个。</p><p>特殊：甲的限制。</p>
    <p>示例乙(Test Two)〔超魔〕</p><p>专长效果：第二个。<hr>
    <b><a name="feat-test-last"></a>示例丁</b><br>Test Last (Combat)<br>好处：第四个。</p>`;
  const feats=featEntries(html,'test.html','test');
  assert.deepEqual(feats.map(f=>f.name),['示例甲','示例乙','示例丁']);
  assert.deepEqual(feats.map(f=>f.englishName),['Test One','Test Two','Test Last']);
  assert.match(feats[0].prerequisites,/示例丙/);
  assert.match(feats[0].description,/甲的限制/);
  assert.doesNotMatch(feats[0].description,/示例乙|第二个/);
  assert.equal(feats[1].featType,'超魔');
  assert.equal(feats[2].anchor,'test-last');
  assert.doesNotMatch(feats[1].description,/示例丁/);
});
