import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { createDefaultActor, deriveActorDocument } from '../src/actor/model.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import { attackSignature, initialAttack, planBasicAttack, seriesPayload } from '../src/ui/battle/attack-plan.js';
import { attackBody } from '../src/ui/battle/attack-view.js';
import { paymentRows } from '../src/ui/resource-receipt.js';

const sword = { page: 'custom', weaponRef: 'item:sword' };
const bow = { page: 'custom', weaponRef: 'item:bow' };

function fixture(ruleset = pf) {
  const actor = createDefaultActor({ ruleset, id: 'hero', type: 'pc' });
  const foe = createDefaultActor({ ruleset, id: 'foe', type: 'monster' });
  if (ruleset === pf) {
    const system = actor.system;
    Object.assign(system.attributes, { str: 16, dex: 14 });
    system.combat.bab = 6;
    system.features = [{ id: 'preset-power-attack', enabled: true }];
    system.actions = structuredClone(pf.actions.presets.filter(a => ['pf1e-longsword', 'pf1e-longbow'].includes(a.id)));
    system.inventory = [
      { id: 'sword', name: '长剑', category: 'weapon', actionId: 'pf1e-longsword', quantity: 1, equipped: true, isPrimary: true },
      { id: 'bow', name: '猎弓', category: 'weapon', actionId: 'pf1e-longbow', quantity: 1, weapon: { ammoItemId: 'arrows', ammoPerShot: 1 } },
      { id: 'arrows', name: '长箭', category: 'ammo', quantity: 3 },
    ];
    actor.system = pf.actor.normalizeSystem(system);
  }
  const actors = [actor, foe];
  const tokens = actors.map(({ id }, i) => ({
    id: 't-' + id, actorId: id, placement: 'map', actorLink: true, x: 3 + 2 * i, y: 3, diameterMeters: 1,
  }));
  const [token, target] = tokens;
  const world = {
    ruleset: { id: ruleset.id, version: ruleset.version }, actors, activeSceneId: 'scene',
    scenes: [{ id: 'scene', tokens }], settings: {}, statusDefinitions: ruleset.statuses.definitions,
  };
  const state = { preferences: { worldV2: world } };
  const ctx = { actor, token, tokenId: token.id, derived: deriveActorDocument(actor, { ruleset }), gm: false };
  const api = {
    ruleset, getState: () => state, mapPackage: createMinimalReferencePackage(),
    selection: { getSelectedTokenIds: () => [token.id, target.id] }, measurement: { getUnit: () => 'm' },
  };
  const draft = initialAttack(api, ctx);
  const plan = patch => planBasicAttack(api, ctx, { ...draft, ...patch });
  return { api, ctx, world, target, draft, plan };
}

test('every opening starts on the mode chooser and only preselects one explicit other token', () => {
  const { api, ctx, draft, target, plan } = fixture();
  assert.equal(draft.targetId, target.id);
  Object.assign(draft, { ...bow, fullAttack: true, temporary: true });
  draft.modifiers.checkBonus = 3;
  for (const ids of [[], [ctx.tokenId], [target.id, ctx.tokenId, 'other']]) {
    api.selection.getSelectedTokenIds = () => ids;
    const reopened = initialAttack(api, ctx);
    assert.equal(reopened.page, 'choose');
    assert.equal(reopened.targetId, '');
    assert.equal(reopened.weaponRef, '');
    assert.equal(reopened.fullAttack, false);
    assert.equal(reopened.temporary, false);
    assert.deepEqual(reopened.modifiers, {});
    const view = plan(reopened);
    assert.equal(view.target, null);
    assert.equal(view.weapon.ref, sword.weaponRef);
    assert.ok(view.attack.formula);
    assert.ok(!view.targetError && !view.blocked);
  }
});

test('quick and unchanged custom attacks agree, including active feats, without rolling or writing the preview', t => {
  const { plan, draft, world } = fixture();
  const override = { ...sword, modifiers: { powerAttack: false } };
  const before = structuredClone({ world, draft, override });
  const random = t.mock.method(Math, 'random', () => assert.fail('preview rolled dice'));
  const quick = plan();
  const custom = plan(sword);
  assert.ok(!quick.blocked && !custom.blocked);
  assert.equal(attackSignature(quick), attackSignature(custom));
  assert.deepEqual(quick.attack, custom.attack);
  assert.deepEqual(quick.damage, custom.damage);
  assert.equal(custom.cards.find(c => c.key === 'powerAttack').checked, true);
  const adjusted = plan(override);
  assert.equal(adjusted.attack.total, quick.attack.total + 2);
  assert.equal(adjusted.damage[0].formula, '1d8+3');
  assert.notEqual(attackSignature(adjusted), attackSignature(custom));
  assert.equal(attackSignature(plan()), attackSignature(quick));
  assert.deepEqual({ world, draft, override }, before);
  assert.equal(random.mock.callCount(), 0);
});

test('changing to a bow rechecks range, full-attack ammo and stale inventory without changing the default', () => {
  const { ctx, world, target, draft, plan } = fixture();
  target.x += 4;
  assert.ok(plan().targetError);
  const request = { ...draft, ...bow, fullAttack: true };
  const before = structuredClone(world);
  const series = plan(request);
  assert.equal(series.inRange, true);
  assert.ok(!series.blocked && !series.targetError);
  assert.equal(series.cost.itemId, 'arrows');
  assert.equal(series.cost.amount, 2);
  assert.equal(plan(bow).cost.amount, 1);
  assert.deepEqual(seriesPayload(series, request), {
    action: 'resolve', sceneId: world.activeSceneId, casterTokenId: ctx.tokenId, targetTokenId: target.id,
    weaponRef: bow.weaponRef, actionId: 'pf1e-longbow', fullAttack: true,
  });
  assert.deepEqual(world, before);
  const previous = attackSignature(series);
  ctx.actor.system.inventory.find(item => item.id === 'arrows').quantity = 1;
  assert.ok(plan(request).blocked);
  assert.notEqual(attackSignature(plan(request)), previous);
  assert.ok(!plan(bow).blocked);
  ctx.actor.system.inventory = ctx.actor.system.inventory.filter(item => item.id !== 'bow');
  assert.ok(plan(bow).blocked);
  assert.equal(plan().weapon.ref, sword.weaponRef);
});

test('the targeting preview uses token radii, same-floor visibility, and projected player access', () => {
  const { api, ctx, target, plan } = fixture();
  target.x = ctx.token.x + 2.5;
  assert.equal(plan().inRange, true);
  target.x += 0.01;
  assert.equal(plan().inRange, false);
  assert.doesNotMatch(plan().targetError, /1\.5 m\s*\/\s*1\.5 m/);
  target.x -= 0.01;
  const original = { ...target };
  for (const patch of [{ floorId: 'other-floor' }, { hidden: true }, { visibility: { mode: 'gm' } },
    { placement: 'reserve' }, { audienceVisibility: 'vague' }, { audienceRestricted: true }]) {
    Object.assign(target, patch);
    const view = plan();
    assert.equal(view.target, null);
    assert.ok(view.targetError);
    for (const key of Object.keys(patch)) delete target[key];
    Object.assign(target, original);
  }
  api.renderer = { getVisibleTokenIds: () => [ctx.tokenId] };
  assert.equal(plan().target.id, target.id, 'panning away keeps a legal target');
  target.audienceVisibility='vague';
  assert.equal(plan().target,null, 'revoked access still drops the target while off screen');
  delete target.audienceVisibility;
  api.renderer.getVisibleTokenIds = () => [ctx.tokenId, target.id];
  Object.assign(target, { audienceRestricted: true, audienceVisibility: 'precise' });
  const projected = plan();
  assert.equal(projected.target.id, target.id);
  assert.ok(!projected.defender && !projected.targetError);
  assert.equal(plan({ targetId: ctx.tokenId }).target, null);
});

test('a projected monster contributes its public name and portrait, never hidden defenses or health, to full-attack preview', () => {
  const { target, world, plan } = fixture();
  Object.assign(target, { audienceRestricted: true, audienceVisibility: 'precise', publicHealthBand: '重伤' });
  Object.assign(world.actors[1], { audienceRestricted: true, name: '灰狼', img: 'wolf.webp' });
  const view = plan({ ...bow, fullAttack: true });
  assert.ok(!view.blocked && !view.targetError);
  assert.equal(view.defender.name, '灰狼');
  assert.equal(view.defender.img, 'wolf.webp');
  assert.equal(view.defender.system, undefined);
  assert.equal(view.cost.amount, 2);
  const signature = attackSignature(view);
  target.visibleHealth = { current: 41, max: 100 };
  world.actors[1].system.defense.armorBonus = 80;
  const updated = plan({ ...bow, fullAttack: true });
  assert.deepEqual(updated.attack, view.attack);
  assert.equal(attackSignature(updated), signature);
});

test('visible first-strike bonuses survive a projected or pending target without spending the effect', () => {
  const { ctx, world, target, plan } = fixture();
  const series = { ...sword, fullAttack: true };
  const base = plan(series).fullAttack.bonuses;
  const strike = (actionId, pool = {}) => ({
    id: actionId, definitionId: actionId, enabled: true,
    source: { kind: 'action', actionId, resolutionId: 'res-' + actionId,
      pool: { kind: 'strike', remaining: 1, ...pool } },
  });
  ctx.actor.effects = [
    strike('pf1e-spell-true-strike'),
    strike('pf1e-spell-guidance'),
    strike('pf1e-power-aid', { against: target.id, sceneId: world.activeSceneId, value: 2 }),
  ];
  const before = structuredClone(ctx.actor.effects);
  const known = plan(series);
  assert.deepEqual(known.fullAttack.bonuses, [base[0] + 23, base[1]]);
  Object.assign(target, { audienceRestricted: true, audienceVisibility: 'precise' });
  Object.assign(world.actors[1], { audienceRestricted: true, system: {}, effects: [] });
  const projected = plan(series);
  assert.deepEqual(projected.attack, known.attack);
  assert.deepEqual(projected.fullAttack.bonuses, known.fullAttack.bonuses);
  assert.deepEqual(plan().attack, projected.attack);
  // Aid applies only against the specific opponent. Other first-strike
  // effects can be previewed as soon as the attacker opens the chooser.
  const waiting = plan({ ...series, targetId: '' });
  assert.deepEqual(waiting.fullAttack.bonuses, [base[0] + 21, base[1]]);
  assert.equal(plan({ targetId: '' }).attack.total, base[0] + 21);
  assert.deepEqual(ctx.actor.effects, before);
});

test('confirmation tracks target motion, caster position and approval mode, but excludes private target data', () => {
  const { ctx, target, world, plan } = fixture();
  const signatures = () => [attackSignature(plan()), attackSignature(plan(), { includeTarget: false })];
  const first = signatures();
  world.actors[1].name = 'private-name';
  world.actors[1].system.runtime.health.current = 1;
  assert.deepEqual(signatures(), first);
  target.y += 0.1;
  const moved = signatures();
  assert.notEqual(moved[0], first[0]);
  assert.equal(moved[1], first[1]);
  ctx.token.x -= 0.1;
  const casterMoved = signatures();
  assert.notEqual(casterMoved[1], moved[1]);
  world.settings.combatResolutionMode = 'gm-review';
  assert.equal(plan().review, true);
  assert.notEqual(signatures()[1], casterMoved[1]);
  world.activeSceneId = 'other-scene';
  assert.throws(() => plan(), /场景/);
});

test('while aiming a quick attack the target can change, but a newly disabled feat requires a fresh confirmation', () => {
  const { ctx, plan } = fixture();
  const casterSignature = model => attackSignature(model, { includeTarget: false });
  const beforePick = plan({ targetId: '' });
  const signature = casterSignature(beforePick);
  assert.equal(casterSignature(plan()), signature);
  ctx.actor.system.features = [];
  ctx.derived = deriveActorDocument(ctx.actor, { ruleset: pf });
  const changed = plan();
  assert.notEqual(changed.attack.formula, beforePick.attack.formula);
  assert.notEqual(casterSignature(changed), signature);
});

test('Infinite Horror uses the actual unarmed pool with a one-off damage adjustment and no PF1e controls', () => {
  const { plan, world } = fixture(ih);
  const before = structuredClone(world);
  const quick = plan();
  assert.equal(quick.weapon.ref, 'unarmed');
  assert.equal(quick.pool, true);
  assert.ok(!quick.blocked);
  assert.equal(quick.attack.formula, '4d10');
  assert.equal(quick.damage[0].formula, '1d3');
  assert.deepEqual(quick.cards, []);
  assert.ok(!quick.fullAttack);
  const custom = plan({ page: 'custom', weaponRef: 'unarmed', modifiers: { damageBonus: 2 } });
  assert.equal(custom.attack.formula, quick.attack.formula);
  assert.equal(custom.damage[0].formula, '1d3+2');
  assert.deepEqual(world, before);
});

test('a player cannot bypass turn order or override the GM resource policy from the custom attack', () => {
  const { api, ctx, plan } = fixture();
  const attack = { ...bow, override: { forceInfiniteAmmo: true, perShotOverride: 3, consumeResource: false } };
  assert.equal(plan(attack).cost.amount, 1);
  assert.deepEqual(plan(attack).override, {});
  api.getState().preferences.combatSystem = { combat: { state: 'active', turnIndex: 0, combatants: [{ tokenId:'other' }] } };
  assert.match(plan(attack).blocked, /回合/);
  ctx.gm = true;
  assert.ok(!plan(attack).blocked);
  assert.equal(plan(attack).cost.amount, 3);
  assert.equal(plan(attack).cost.infinite, true);
  assert.equal(plan({ ...attack, page: 'choose' }).cost, null);
  assert.equal(plan({ ...attack, fullAttack:true }).cost.amount, 2);
});

test('both hands must reach a precise target even if the defender sheet is not projected', () => {
  const { ctx, target, plan } = fixture();
  const main = ctx.actor.system.actions.find(a => a.id === 'pf1e-longsword');
  main.rangeMeters = 4.5;
  const dagger = structuredClone(pf.actions.presets.find(a => a.id === 'pf1e-dagger'));
  ctx.actor.system.actions.push(dagger);
  target.x = ctx.token.x + 4;
  const dual = { ...sword, fullAttack: true, modifiers: { offhandActionId: dagger.id } };
  for (const restricted of [false, true]) {
    Object.assign(target, { audienceRestricted: restricted, audienceVisibility: 'precise' });
    assert.equal(plan(sword).inRange, true);
    const result = plan(dual);
    assert.equal(result.inRange, false);
    assert.match(result.targetError, /副手.*射程/);
  }
});

test('a feat or a maneuver cannot be selected as another weapon, and a follow-up has its own target order', () => {
  const { ctx, world, target, draft, plan } = fixture();
  const s = ctx.actor.system;
  s.features.push({ id:'chm-feat-顺势斩', enabled:true });
  s.actions.push(...structuredClone(pf.actions.presets.filter(a =>
    ['pf1e-sneak-attack','pf1e-power-attack'].includes(a.id))));
  s.actions.push({ ...s.actions[0], id:'chm-combat-charge' });
  assert.deepEqual(plan().weapons.map(row => row.ref), ['item:sword','item:bow','unarmed']);
  assert.ok(!plan(sword).offhands.length);
  const other = { ...target, id: 'next', actorId: 'second', x: target.x - 1, y: target.y + 1 };
  world.scenes[0].tokens.push(other);
  world.actors.push(createDefaultActor({ ruleset: pf, id: other.actorId, type: 'monster' }));
  const request = { ...draft, ...sword, followMode: 'cleave', followTargets: [other.id] };
  const p = plan(request);
  assert.equal(p.follow.label, '顺势斩');
  assert.ok(!p.blocked, p.blocked);
  assert.equal(seriesPayload(p, request).fullAttack, false);
  assert.deepEqual(seriesPayload(p, request).followTargets, [other.id]);
  assert.ok(plan({ ...request, followTargets: [target.id] }).blocked);
  other.audienceVisibility = 'vague';
  assert.ok(plan(request).blocked);
});

for (const ruleset of [pf, ih]) test(ruleset.id + ' a bound correction previews the actor pool separately from attack math', () => {
  const { ctx, draft, plan } = fixture(ruleset);
  const pool = { id:'test-qi', name:'气池 <测试>', current:5, max:7, showInHud:false };
  ctx.actor.system.runtime.customResources = [pool];
  ctx.derived = deriveActorDocument(ctx.actor, { ruleset });
  const options = { ...draft, page:'custom', temporary:true, modifiers:{ damageBonus:2, label:'蓄力' } };
  const plain = plan(options);
  const source = plain.resourceOptions.find(r => r.id === pool.id);
  assert.ok(source);
  assert.ok(!plain.resourceOptions.some(r => r.id === 'hp'));
  const cost = options.modifiers.resourceCost = { resourceId:source.id, scope:source.scope, amount:2 };
  const paid = plan(options);
  assert.ok(!paid.blocked, paid.blocked);
  assert.deepEqual(paid.damage, plain.damage);
  assert.deepEqual(paid.attack, plain.attack);
  assert.equal(paid.temporaryCost.afterCurrent,3);
  assert.equal(pool.current,5);
  const html = attackBody(paid, options);
  assert.match(html, /气池 &lt;测试&gt;/);
  assert.doesNotMatch(html, /<测试>|data-attack-override/);
  assert.match(html,/余量 5 → 3/);
  assert.notEqual(attackSignature(plain),attackSignature(paid));
  assert.equal(plan().temporaryCost,undefined);
  cost.amount = 6;
  const short = plan(options);
  assert.match(short.blocked,/不足/);
  assert.match(attackBody(short, options),/还差 1/);
  assert.ok(plan({ ...options, override:{consumeResource:false} }).blocked, 'players cannot bypass payment');
  ctx.gm = true;
  assert.equal(plan({ ...options, override:{consumeResource:false} }).temporaryCost.afterCurrent,5);
  cost.amount = 2;
  assert.ok(plan({ ...options, fullAttack:true }).blocked);
  assert.ok(plan({ ...options, temporary:false }).blocked);
  ctx.token.actorLink = false;
  const detached = plan(options);
  assert.notEqual(attackSignature(paid, { includeTarget:false }),attackSignature(detached, { includeTarget:false }));
  assert.ok(detached.blocked, 'an instance switch must invalidate the old payment');
});

test('the receipt shows actual debits, including a zero balance override and legacy records', () => {
  const paid = { label:'箭', amount:5, beforeCurrent:2, afterCurrent:0,
    temporaryCost:{ temporary:true, label:'气池', amount:3, deducted:0, beforeCurrent:0, afterCurrent:0, forced:true } };
  assert.deepEqual(paymentRows(paid).map(r => [r.name, r.amount, r.temporary]), [['箭',2,false],['气池',0,true]]);
  assert.equal(paymentRows({ label:'旧资源', amount:4 })[0].amount,4);
  assert.deepEqual(paymentRows(null),[]);
});
