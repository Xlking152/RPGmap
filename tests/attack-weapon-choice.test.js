import test from 'node:test';
import assert from 'node:assert/strict';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { availableOffhands } from '../src/rulesets/pf1e/attack-options.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import { listAttackWeapons, resolveAttackWeapon } from '../src/actions/attack-weapons.js';
import { resolvePrimaryWeaponAction } from '../src/actions/primary-weapon.js';
import { prepareWeaponCast, applySceneWeapon, previewWeaponAttack } from '../src/actions/weapon-attack.js';
import { inspectActionResourceCost } from '../src/actions/resolution.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';

const mapPackage = createMinimalReferencePackage();
const defaults = { ruleset: pf };
const preset = id => structuredClone(pf.actions.presets.find(a => a.id === id));
function characters(sceneId) {
  const ops = cardCharacters(sceneId);
  const hero = ops[0].payload.actor;
  const bow = preset('pf1e-longbow');
  // Intentionally short first range increment. The maximum is ten increments.
  bow.rangeMeters = 2;
  bow.ammo = { itemId: 'arrows', perShot: 1 };
  hero.system.actions = [bow, preset('pf1e-longsword'), preset('pf1e-dagger')];
  const weapon = (id, name, actionId, extra = {}) => ({ id, name, category:'weapon', quantity:1, actionId, ...extra });
  hero.system.inventory = [
    weapon('sword', '主手长剑', 'pf1e-longsword', { equipped:true, isPrimary:true }),
    weapon('bow', '猎弓', bow.id, { equipped:true, weapon:{ ammoItemId:'arrows', ammoPerShot:1 } }),
    weapon('bow2', '备用弓', bow.id, { equipped:false, weapon:{ ammoItemId:'special', ammoPerShot:2 } }),
    { id:'arrows', name:'长箭', category:'ammo', quantity:3 },
    { id:'special', name:'备用箭', category:'ammo', quantity:4 },
    weapon('empty', '已用完', 'pf1e-greatsword', { quantity:0 }),
  ];
  const dummy = ops[1].payload.actor;
  dummy.system.health.max = dummy.system.runtime.health.current = 100;
  return ops;
}
const actor = () => characters('scene')[0].payload.actor;
const select = (hero, ref) => resolveAttackWeapon(hero, ref, defaults);
const request = { casterTokenId:'tok-hero', actionId:'pf1e-longbow', weaponRef:'item:bow2' };
const targetId = 'tok-dummy';
const equip = hero => hero.system.inventory.map(i => [i.id, i.equipped, i.isPrimary]);
const stock = hero => hero.system.inventory.filter(i=>i.category==='ammo').map(i=>i.quantity);

test('ordinary attack choices share the default resolver and keep individual ammunition when actions match', () => {
  const hero = actor();
  const original = structuredClone(hero);
  const weapons = listAttackWeapons(hero, defaults);
  assert.deepEqual(weapons.map(row=>row.ref), ['item:sword','item:bow','item:bow2','action:pf1e-dagger','unarmed']);
  assert.deepEqual(weapons.map(row=>row.primary), [true,false,false,false,false]);
  assert.deepEqual(weapons[0].action, resolvePrimaryWeaponAction(hero, defaults));
  for (const row of weapons) assert.deepEqual(select(hero, row.ref), row);
  for (const [ref, itemId, amount] of [['item:bow','arrows',1],['item:bow2','special',2]]) {
    const { action } = select(hero, ref);
    assert.equal(action.id, 'pf1e-longbow');
    const cost = inspectActionResourceCost(action, hero, defaults);
    assert.equal(cost.itemId, itemId);
    assert.equal(cost.amount, amount);
  }
  assert.equal(select(hero, 'unarmed').action.id, 'pf1e-unarmed-strike');
  assert.deepEqual(hero, original);
  hero.system.inventory.forEach(i=>{ i.equipped=false; });
  assert.equal(listAttackWeapons(hero, defaults)[0].ref, 'unarmed');
  hero.system.inventory[2].unlimited = true;
  assert.equal(inspectActionResourceCost(select(hero,'item:bow2').action,hero,defaults).infinite, true);
});

test('weapon references exclude unowned presets, spells, maneuvers, duplicate identities and expired items', () => {
  const hero = actor();
  hero.system.inventory.push(structuredClone(hero.system.inventory[1]));
  hero.system.actions.push(preset('pf1e-dagger'), { ...preset('pf1e-longsword'), id:'fire',category:'spell' },
    { ...preset('pf1e-longsword'), id:'status-hit', effects:{damage:[{formula:'1d6'}], applyStatuses:[{statusId:'blind'}]} });
  for (const ref of ['action:pf1e-greatsword','action:fire','item:bow','item:empty','item:arrows','item:missing',
    'action:pf1e-dagger','action:pf1e-longbow','action:status-hit',null,17,{}]) assert.equal(select(hero, ref), null);
  assert.deepEqual(listAttackWeapons({...hero,audienceRestricted:true},defaults),[]);
  const thirdParty = { ruleset: { ui: { layout: {} } } };
  assert.deepEqual(listAttackWeapons({system:{}},thirdParty),[]);
  const ihWeapons = listAttackWeapons({ system:{ actions:ih.actions.presets } },{ruleset:ih});
  assert.equal(ihWeapons[0].action.check.kind,'ruleset_check');
  assert.equal(ihWeapons[0].ref,'unarmed');
  assert.ok(ihWeapons.some(row=>row.action.id==='ih-basic-strike'));
  assert.ok(!ihWeapons.some(row=>row.action.category==='spell'));
});

test('old ammo labels still work and spent or conflicting gear cannot fall back to a free attack', () => {
  const hero = actor();
  const [bow] = hero.system.actions;
  const [, first, second, arrows] = hero.system.inventory;
  delete bow.ammo;
  bow.cost = { type:'ammo', label:arrows.name, amount:2 };
  first.weapon = { ammoPerShot:3 };
  const cost = inspectActionResourceCost(select(hero,'item:bow').action,hero,defaults);
  assert.equal(cost.itemId,arrows.id);
  assert.equal(cost.amount,3);
  hero.system.inventory.push(structuredClone(arrows));
  assert.equal(select(hero,'item:bow'),null);
  assert.ok(select(hero,'item:bow2'));
  for (const type of ['resource','spellSlot','unsupported']) {
    bow.cost = { type, amount:1, resourceId:'res-training' };
    assert.equal(select(hero,'item:bow2'),null);
  }
  bow.cost = { type:'action' };
  first.quantity = second.quantity = 0;
  assert.equal(select(hero,'action:pf1e-longbow'),null);
});

function fixture() {
  const base = createInitialState(mapPackage);
  const [hero, dummy, caster, target] = characters('scene');
  base.preferences.entitySystem = {schemaVersion:4, actors:[hero.payload.actor,dummy.payload.actor],
    statusDefinitions:[...pf.statuses.definitions], tokens:[caster.payload.token,target.payload.token]};
  const world = createWorldV2FromRuntimeState(base,{...defaults,mapPackage,worldId:'attack-choice'});
  const state = projectWorldV2ToRuntimeState(base,world,{...defaults,mapPackage});
  const sceneId = world.activeSceneId;
  const context = { ...defaults, mapPackage, source:{role:'player', userId:'owner'}, rng:min=>min,
    authorizedSpellCaster:request.casterTokenId, spellVisibleTokenIds:new Set([request.casterTokenId,targetId]) };
  const payload = { ...request, action:'resolve', sceneId, targetTokenId:targetId, resolutionId:'test-attack-25', fullAttack:true };
  return { state, context, payload };
}
const heroIn = state => state.preferences.worldV2.actors.find(a=>a.id==='hero');

test('full attacks re-resolve the selected bow, consume it once, and do not rewrite the equipped sword', () => {
  const { state, context, payload } = fixture();
  const original = structuredClone(state);
  const preview = previewWeaponAttack(state,payload,context);
  assert.equal(preview.weaponItemId,'bow2');
  assert.equal(preview.actionName,'备用弓');
  assert.equal(preview.resource.amount,2);
  assert.equal(preview.rangeMeters,20);
  assert.deepEqual(state,original);
  const result = applySceneWeapon(state,payload,context);
  assert.deepEqual(stock(heroIn(result.state)),[3,2]);
  assert.deepEqual(equip(heroIn(result.state)),equip(heroIn(state)));
  assert.equal(result.resolution.action.name,preview.actionName);
  assert.throws(()=>applySceneWeapon(result.state,payload,context),{code:'duplicate_resolution'});
  const undo = applySceneWeapon(result.state,{...payload,action:'undo'},{...context,source:{role:'gm'}});
  assert.deepEqual(stock(heroIn(undo.state)),[3,4]);
  assert.deepEqual(equip(heroIn(undo.state)),equip(heroIn(state)));
});

test('single and full attacks reject forged, mismatched and stale choices without spending', () => {
  const { state, context, payload } = fixture();
  const world = state.preferences.worldV2;
  const scene = world.scenes.find(s=>s.id===world.activeSceneId);
  const casterActor = heroIn(state);
  const casterToken = scene.tokens.find(t=>t.id===request.casterTokenId);
  const single = (options={}, extra={}) => prepareWeaponCast({...request,...options},
    {world,scene,role:'player',casterActor,casterToken,targetIds:[targetId],...context,...extra});
  const full = (options={}, extra={}) => applySceneWeapon(state,{...payload,...options},{...context,...extra});
  assert.equal(single().name,'备用弓');
  for (const attempt of [single,full]) {
    assert.throws(()=>attempt({actionId:'pf1e-longsword'}),{code:'unknown_weapon'});
    assert.throws(()=>attempt({weaponRef:'item:missing'}),{code:'unknown_weapon'});
  }
  assert.throws(()=>single({action:preset('pf1e-longsword')}),{code:'unknown_weapon'});
  assert.throws(()=>single({situationalModifiers:{damageBonus:100}}),{code:'invalid_weapon_options'});
  assert.throws(()=>single({situationalModifiers:{deadlyAim:true}}),{code:'invalid_weapon_options'});
  assert.throws(()=>full({deadlyAim:true}),{code:'invalid_weapon_options'});
  assert.throws(()=>full({checkBonus:1}),{code:'invalid_weapon_options'});
  assert.throws(()=>full({},{spellVisibleTokenIds:new Set([casterToken.id])}),{code:'weapon_gm_only'});
  for (const override of [{perShotOverride:1},{consumeResource:false},{forceConsume:true},{forceInfiniteAmmo:true}]) {
    assert.throws(()=>single(override),{code:'action_cost_override_forbidden'});
  }
  for (const ids of [[],[casterToken.id],[targetId,targetId],['missing']])
    assert.throws(()=>single({}, {targetIds:ids}),{code:'invalid_weapon_target'});
  const target = scene.tokens.find(t=>t.id===targetId);
  target.floorId = 'upstairs';
  for (const attempt of [single,full]) assert.throws(()=>attempt(),{code:'invalid_weapon_target'});
  delete target.floorId;
  casterActor.system.inventory[2].quantity = 0;
  for (const attempt of [single,full]) assert.throws(()=>attempt(),{code:'unknown_weapon'});
  assert.deepEqual(stock(casterActor),[3,4]);
});

test('player dual wielding requires one unambiguous learned secondary attack', () => {
  const { state, context, payload } = fixture();
  const dual = { ...payload, weaponRef:'item:sword', actionId:'pf1e-longsword', offhandActionId:'pf1e-dagger' };
  const preview = previewWeaponAttack(state,dual,context);
  assert.equal(preview.offhand.actionId,dual.offhandActionId);
  assert.deepEqual(preview.attackHands,['main','off']);
  const result = applySceneWeapon(state,dual,context);
  assert.equal(result.result.checks.length,2);
  assert.deepEqual(equip(heroIn(result.state)),equip(heroIn(state)));
  assert.throws(()=>applySceneWeapon(state,{...dual,offhandActionId:'unowned'},context),{code:'invalid_weapon_options'});
  assert.throws(()=>applySceneWeapon(state,{...dual,offhandActionId:dual.actionId},context),{code:'invalid_weapon_options'});
  heroIn(state).system.actions.push(preset(dual.offhandActionId));
  assert.throws(()=>applySceneWeapon(state,dual,context),{code:'invalid_weapon_options'});
});

test('BAB 6 dual wielding honors bound inventory, costs, quantities and ambiguous copies in preview and resolution', () => {
  const { state, context, payload } = fixture();
  const hero = heroIn(state);
  hero.system.combat.bab = 6;
  const actionId = 'pf1e-dagger';
  const dual = { ...payload, weaponRef:'item:sword', actionId:'pf1e-longsword', offhandActionId:actionId };
  const primary = select(hero,dual.weaponRef).action;
  const dagger = { id:'blade', name:'备用匕首', category:'weapon', quantity:1, actionId };
  hero.system.inventory.push(dagger);
  const options = () => availableOffhands(primary,hero).map(a=>a.id);
  assert.deepEqual(options(),[actionId]);
  const preview = previewWeaponAttack(state,dual,context);
  assert.equal(preview.offhand.name,dagger.name);
  assert.deepEqual(preview.attackHands,['main','off','main']);
  assert.equal(applySceneWeapon(state,dual,context).result.checks.length,3);
  const reject = () => {
    assert.deepEqual(options(),[]);
    assert.equal(select(hero,'action:'+actionId),null);
    for (const check of [previewWeaponAttack, applySceneWeapon])
      assert.throws(()=>check(state,dual,context),{code:'invalid_weapon_options'});
    assert.deepEqual(stock(hero),[3,4]);
  };
  dagger.quantity = 0;
  reject();
  assert.equal(select(hero,'item:blade'),null);
  dagger.quantity = 1;
  dagger.weapon = { ammoItemId:'arrows', ammoPerShot:2 };
  reject();
  assert.equal(inspectActionResourceCost(select(hero,'item:blade').action,hero,defaults).amount,2);
  delete dagger.weapon;
  hero.system.inventory.push({...dagger,id:'twin'});
  reject();
  assert.ok(select(hero,'item:blade') && select(hero,'item:twin'));
  hero.system.inventory.at(-1).quantity = 0;
  reject();
  hero.system.inventory.pop();
  delete dagger.actionId;
  dagger.quantity = 0;
  hero.system.actions.push({...preset(actionId),id:'weapon:blade'});
  assert.equal(select(hero,'action:weapon:blade'),null);
  assert.deepEqual(options(),[actionId]);
});

test('custom touch weapons support single strikes only and movement opportunities require a positive square', () => {
  const { state, context, payload } = fixture();
  const world = state.preferences.worldV2;
  const scene = world.scenes.find(s=>s.id===world.activeSceneId);
  const casterActor = heroIn(state);
  const casterToken = scene.tokens.find(t=>t.id===request.casterTokenId);
  function single(weaponRef,actionId,situationalModifiers) {
    return prepareWeaponCast({...request,weaponRef,actionId,situationalModifiers},
      {world,scene,role:'player',casterActor,casterToken,targetIds:[targetId],...context});
  }
  for (const attackType of ['touch','ranged_touch']) {
    const weaponRef = 'item:'+attackType;
    const actionId = 'weapon:'+attackType;
    casterActor.system.inventory.push({id:attackType,category:'weapon',name:'接触武器',quantity:1,weapon:{attackType}});
    const action = single(weaponRef,actionId,{checkBonus:2,damageBonus:1,label:'现场'});
    assert.equal(action.check.attackType,attackType);
    assert.equal(action.check.defenseStat,'touchAc');
    assert.equal(action.check.bonusFormula,attackType === 'touch' ? '@combat.meleeAttack' : '@combat.rangedAttack');
    assert.throws(()=>single(weaponRef,actionId,{flanking:true}),{code:'invalid_weapon_options'});
    assert.throws(()=>single(weaponRef,actionId,{damageBonus:100}),{code:'invalid_weapon_options'});
    for (const check of [previewWeaponAttack,applySceneWeapon])
      assert.throws(()=>check(state,{...payload,weaponRef,actionId},context),{code:'unsupported_weapon'});
    casterActor.system.actions.push({...action,id:'learned-'+attackType});
    assert.equal(select(casterActor,'action:learned-'+attackType),null);
  }
  const moving = movementSquare => single('item:sword','pf1e-longsword',
    {movingOpportunity:true,opportunity:true,movementSquare});
  assert.equal(moving(1).id,'pf1e-longsword');
  for (const square of [undefined,0,-1,1.2,'2'])
    assert.throws(()=>moving(square),{code:'invalid_weapon_options'});
  assert.throws(()=>single('item:sword','pf1e-longsword',{movingOpportunity:true,movementSquare:1}),
    {code:'invalid_weapon_options'});
  casterActor.system.inventory[0].weapon = {attackType:'ranged_touch',rangeMeters:9};
  const linked = single('item:sword','pf1e-longsword',{damageBonus:1});
  assert.equal(linked.check.attackType,'ranged_touch');
  assert.equal(linked.check.bonusFormula,'@combat.rangedAttack');
  assert.equal(linked.rangeMeters,9);
  assert.equal(linked.effects.damage[0].formula,preset('pf1e-longsword').effects.damage[0].formula);
});

// Actor defenses, exact HP, damage, hidden modifiers, and GM undo records
// must not be recoverable from a player's private attack receipt.
function checkPlayerReceipt(receipt, fields, expectedChecks = 1) {
  assert.deepEqual(Object.keys(receipt).sort(), fields.sort());
  assert.ok(receipt.resolutionId);
  assert.equal(receipt.status,'applied');
  const summary = receipt.rollSummary;
  assert.deepEqual(Object.keys(summary).sort(), expectedChecks === 1 ? ['check'] : ['attackChecks','check']);
  const checks = summary.attackChecks || [summary.check];
  assert.equal(checks.length,expectedChecks);
  assert.deepEqual(summary.check,checks[0]);
  const numeric = ['natural','modifier','total','confirmNatural','confirmModifier','confirmTotal'];
  const flags = ['hit','isCrit','critThreat','critConfirmed'];
  for (const check of checks) {
    assert.equal(check.kind,'attack');
    assert.ok(Number.isFinite(check.natural));
    assert.ok(Number.isFinite(check.total));
    assert.equal(typeof check.hit,'boolean');
    for (const [key,value] of Object.entries(check)) {
      if (key === 'kind') continue;
      if (numeric.includes(key)) assert.ok(Number.isFinite(value));
      else assert.ok(flags.includes(key) && typeof value === 'boolean',key);
    }
  }
}

test('LAN weapon casts require precise sight, use server reach, and never accept a forged definition or origin', async () => {
  await withCardWorlds(async ({a,activate})=>{
    const {gm} = await activate(a);
    // On this isolated server background exploration can commit between a
    // snapshot and a request after moving a token. Only retry an explicit
    // revision denial, which has made no change to the world.
    const apply = async (sender,...operations) => {
      for (let attempt = 0; ; attempt++) {
        const baseRevision = (await sender.snapshot()).revision;
        const receipt = await sender.submit('world.operation',{baseRevision,operations});
        if (receipt.code === 'revision_conflict' && attempt < 2) continue;
        assert.equal(receipt.type,'world.operation.ack',JSON.stringify(receipt).slice(0,300));
        return receipt;
      }
    };
    const sceneId = (await gm.world()).activeSceneId;
    const ops = characters(sceneId);
    ops[0].payload.actor.system.inventory.push(
      {id:'touch',name:'接触短杖',category:'weapon',quantity:1,weapon:{attackType:'touch'}},
      {id:'ray',name:'射线枪',category:'weapon',quantity:1,weapon:{
        attackType:'ranged_touch',rangeMeters:12,ammoItemId:'arrows',ammoPerShot:2,
      }},
      {id:'blade',name:'备用匕首',category:'weapon',quantity:1,actionId:'pf1e-dagger'},
    );
    ops[3].payload.token.x = 13;
    await apply(gm,...ops);
    const player = await gm.invite('hero');
    await player.vision(request.casterTokenId);
    const cast = (extra={})=>player.submit('action.cast',{...request,sceneId,targetIds:[targetId],...extra});
    const hero = async()=> (await gm.world()).actors.find(a=>a.id==='hero');
    const before = await hero();
    assert.equal((await cast()).type,'action.cast.denied');
    await apply(gm,{type:'token.access.patch',payload:{sceneId,tokenId:targetId,patch:{visibility:{mode:'public',userIds:[]}}}});
    for (const sender of [gm,player]) {
      const attack = extra => sender.submit('action.cast',{...request,sceneId,targetIds:[targetId],...extra});
      assert.equal((await attack({sceneId:'wrong-scene'})).code,'scene_not_active');
      assert.equal((await attack({targetIds:[request.casterTokenId]})).code,'invalid_weapon_target');
      assert.equal((await attack({targetIds:[]})).code,'invalid_weapon_target');
      assert.equal((await attack({weaponRef:'item:sword',actionId:'pf1e-longsword',origin:{x:13,y:3}})).code,'target_out_of_range');
    }
    assert.equal((await cast({casterTokenId:targetId})).code,'action_caster_forbidden');
    assert.equal((await cast({action:preset('pf1e-dagger')})).code,'unknown_weapon');
    assert.equal((await cast({weaponRef:'item:bow2',actionId:'pf1e-dagger'})).code,'unknown_weapon');
    assert.equal((await cast({perShotOverride:1})).code,'action_cost_override_forbidden');
    assert.equal((await cast({situationalModifiers:{deadlyAim:true}})).code,'invalid_weapon_options');
    assert.equal((await cast({weaponRef:'action:pf1e-dagger',actionId:'pf1e-dagger'})).code,'unknown_weapon');
    assert.equal((await cast({weaponRef:'item:touch',actionId:'weapon:touch'})).code,'target_out_of_range');
    assert.deepEqual(stock(await hero()),[3,4]);
    const ack = await cast({situationalModifiers:{checkBonus:1,label:'临时支援'}});
    assert.equal(ack.type,'action.cast.ack',JSON.stringify(ack).slice(0,300));
    checkPlayerReceipt(ack,['type','operationId','revision','mode','status','resolutionId','rollSummary']);
    assert.deepEqual(stock(await hero()),[3,2]);
    assert.deepEqual(equip(await hero()),equip(before));
    const full = async (options,expectedChecks = 1)=>{
      const receipt = await apply(player,{type:'scene.weapon',payload:{...request,sceneId,action:'resolve',
        resolutionId:'full-25',fullAttack:true,targetTokenId:targetId,...options}});
      assert.deepEqual(Object.keys(receipt).sort(),['duplicate','operationId','results','revision','type']);
      assert.equal(receipt.results.length,1);
      assert.equal(receipt.results[0].action,'scene.weapon');
      checkPlayerReceipt(receipt.results[0],['action','resolutionId','status','rollSummary'],expectedChecks);
    };
    await full();
    assert.deepEqual(stock(await hero()),[3,0]);
    assert.deepEqual(equip(await hero()),equip(before));
    assert.equal((await cast()).code,'insufficient_resource');
    const ray = {weaponRef:'item:ray',actionId:'weapon:ray'};
    assert.equal((await cast({...ray,situationalModifiers:{deadlyAim:true}})).code,'invalid_weapon_options');
    assert.equal((await cast({...ray,situationalModifiers:{checkBonus:2,damageBonus:1}})).type,'action.cast.ack');
    assert.deepEqual(stock(await hero()),[1,0]);
    await apply(gm,{type:'token.move',payload:{sceneId,tokenId:targetId,x:4,y:3}});
    assert.equal((await cast({weaponRef:'item:touch',actionId:'weapon:touch'})).type,'action.cast.ack');
    await full({weaponRef:'item:sword',actionId:'pf1e-longsword',offhandActionId:'pf1e-dagger',resolutionId:'dual-25'},2);
  });
});
