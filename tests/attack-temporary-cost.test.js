import test from 'node:test';
import assert from 'node:assert/strict';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import { createInfiniteHorrorActorFromImport } from '../src/rulesets/infinite-horror/actor.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { MAX_TEMPORARY_COST, listAttackResources as list, inspectAttackTemporaryCost as inspect } from '../src/actions/attack-temporary-cost.js';
import { inspectActionResourceCost, consumeCasterResourceInState as pay, refundCasterResourceInState as refund,
  spendAttackCharges } from '../src/actions/resolution.js';
import { prepareWeaponCast, previewWeaponAttack } from '../src/actions/weapon-attack.js';
import { applyWorldOperationPatch, createWorldOperationPatch } from '../src/world/operations.js';
import { cardCharacters } from './helpers/card-worlds.js';

const heroId = 'hero', casterTokenId = 'tok-hero';
const options = { ruleset: pf, casterTokenId, casterActorId: heroId };
const ammo = { cost: { type: 'ammo', itemId: 'arrows', amount: 2 } };
const bound = (actor, id, amount, ruleset = pf) =>
  ({ resourceId: id, amount, scope: list(actor, { ruleset }).find(row => row.id === id).scope });
const actorOf = state => state.preferences.worldV2.actors[0];
const balance = actor => actor.system.runtime.customResources[0].current;
const stock = actor => actor.system.inventory[0].quantity;

function fixture({ linked = true, ruleset = pf } = {}) {
  const [caster, dummy, token, target] = cardCharacters('s');
  const actor = caster.payload.actor;
  if (ruleset === ih) {
    Object.assign(actor, createInfiniteHorrorActorFromImport({
      identity: { name: '剑客' }, formName: '原形', resources: {
        hp: { max: 15 }, stamina: { max: 12 }, willpower: { max: 8 },
      },
    }, { variantId: 'normal', variantName: '原形' }), { id: heroId });
    actor.system.runtime.customResources = [{ id: 'qi', name: '内力', current: 5, max: 5 }];
  } else {
    actor.system.inventory = [{ id: 'arrows', category: 'ammo', name: '箭', quantity: 6 }];
    actor.system.actions = [structuredClone(pf.actions.presets.find(row => row.id === 'pf1e-longsword'))];
  }
  const scene = { id: 's', tokens: [{ ...token.payload.token, actorLink: linked, actorDelta: {} }, target.payload.token] };
  return { preferences: { worldV2: { id: 'table', activeSceneId: 's', scenes: [scene], actors: [actor, dummy.payload.actor],
    settings: {}, statusDefinitions: [], ruleset: { id: ruleset.id, version: ruleset.version } } } };
}

test('attack choices are real pools only and stale or malformed bindings never become free actions', () => {
  const state = fixture();
  const actor = actorOf(state);
  const original = structuredClone(state);
  const [row] = list(actor, options);
  assert.equal(row.name, '气');
  const temporaryCost = bound(actor, row.id, 2);
  const preview = inspect(temporaryCost, actor, options);
  assert.deepEqual([preview.label, preview.current, preview.max, preview.afterCurrent, preview.deducted], ['气', 6, 6, 4, 2]);
  assert.equal(inspect(undefined, actor, options), null);
  assert.deepEqual(list({ ...actor, audienceRestricted: true }, options), []);
  assert.deepEqual(list(actor, { ...options, derived: { resources: [row, row, { ...row, id: 'hp' }] } }), []);
  const denied = { ...pf, runtimeCapabilities: ['items'], capabilities: { resources: false } };
  assert.deepEqual(list(actor, { ruleset: denied }), []);
  assert.equal(inspect(temporaryCost, actor, { ruleset: denied }).code, 'invalid_attack_resource');
  const invalid = [
    false, [], {}, ...[0, -1, 1.5, '2', Infinity, MAX_TEMPORARY_COST + 1].map(amount => ({ ...temporaryCost, amount })),
    { ...temporaryCost, scope: '' }, { ...temporaryCost, current: 500 }, { ...temporaryCost, resourceId: 'hp' },
    { ...temporaryCost, resourceId: 'unknown' }, { ...temporaryCost, resourceId: ' res-training ' },
  ];
  for (const value of invalid) {
    assert.equal(inspect(value, actor, options).code, 'invalid_attack_resource');
    assert.throws(() => pay(state, { ...options, action: ammo, temporaryCost: value, force: true }), { code: 'invalid_attack_resource' });
  }
  assert.deepEqual(state, original);
  actor.system.runtime.customResources[0].name = '换了名称';
  assert.throws(() => pay(state, { ...options, temporaryCost, waiveCost: true }), { code: 'invalid_attack_resource' });
  assert.throws(() => pay(state, { ...options, temporaryCost }), { code: 'invalid_attack_resource' });
});

test('single strikes strip host-only payment fields for old rule packages and series reject them', () => {
  const state = fixture();
  const world = state.preferences.worldV2, scene = world.scenes[0], casterActor = actorOf(state);
  const request = {
    actionId: 'pf1e-longsword', weaponRef: 'action:pf1e-longsword',
    situationalModifiers: { damageBonus: 3, label: '蓄力', resourceCost: bound(casterActor, 'res-training', 2) },
  };
  const context = { world, scene, casterActor, casterToken: scene.tokens[0], ruleset: pf, role: 'player', targetIds: ['tok-dummy'] };
  assert.equal(prepareWeaponCast(request, context).id, request.actionId);
  for (const value of [null, false, { resourceId: 'res-training', amount: -2 }]) {
    assert.throws(() => prepareWeaponCast({ ...request, situationalModifiers: { resourceCost: value } }, context),
      { code: 'invalid_attack_resource' });
  }
  assert.throws(() => previewWeaponAttack(state, { ...request, fullAttack: true }, context), { code: 'invalid_attack_resource' });
});

test('ammunition and optional costs debit and refund together, including infinite ammunition and GM waiver', () => {
  const state = fixture();
  const temporaryCost = bound(actorOf(state), 'res-training', 3);
  for (const forceInfiniteAmmo of [false, true]) {
    const paid = pay(state, { ...options, action: ammo, temporaryCost, forceInfiniteAmmo });
    assert.equal(stock(actorOf(paid.state)), forceInfiniteAmmo ? 6 : 4);
    assert.equal(balance(actorOf(paid.state)), 3);
    const receipt = paid.resourceConsumed;
    assert.equal(receipt.type, 'ammo');
    assert.equal(receipt.temporaryCost.temporary, true);
    assert.equal(receipt.temporaryCost.deducted, 3);
    const undone = refund(paid.state, receipt, options);
    assert.equal(undone.temporaryRefundAmount, 3);
    assert.equal(stock(actorOf(undone.state)), 6);
    assert.equal(balance(actorOf(undone.state)), 6);
    assert.equal(balance(actorOf(paid.state)), 3);
  }
  const free = pay(state, { ...options, action: ammo, temporaryCost, waiveCost: true });
  assert.deepEqual(free.state, state);
  assert.equal(free.temporaryCost.free, true);
  assert.equal(free.resourceConsumed, null);
  const original = structuredClone(state);
  assert.throws(() => pay(state, { ...options, action: ammo, temporaryCost: { ...temporaryCost, amount: 7 } }),
    { code: 'insufficient_resource' });
  assert.deepEqual(state, original);
});

test('one shared pool is checked for the combined price, and a forced attack refunds only actual spend', () => {
  const state = fixture(), actor = actorOf(state);
  const action = { cost: { type: 'resource', resourceId: 'res-training', amount: 4 } };
  const baseCost = inspectActionResourceCost(action, actor, options);
  const temporaryCost = bound(actor, 'res-training', 3);
  const preview = inspect(temporaryCost, actor, { ...options, baseCost });
  assert.equal(preview.totalAmount, 7);
  assert.equal(preview.sufficient, false);
  assert.throws(() => pay(state, { ...options, action, temporaryCost }), { code: 'insufficient_resource' });
  assert.equal(balance(actor), 6);
  for (const [amount, force, debit] of [[1, false, 1], [2, false, 2], [3, true, 2]]) {
    const paid = pay(state, { ...options, action, temporaryCost: { ...temporaryCost, amount }, force });
    const receipt = paid.resourceConsumed, extra = receipt.temporaryCost;
    assert.deepEqual([receipt.beforeCurrent, receipt.afterCurrent, extra.beforeCurrent, extra.afterCurrent], [6, 2, 2, 2 - debit]);
    assert.equal(paid.temporaryCost.deducted, debit);
    assert.equal(paid.temporaryCost.afterCurrent, balance(actorOf(paid.state)));
    assert.equal(balance(actorOf(refund(paid.state, receipt, options).state)), 6);
  }
  const noBalance = pay(state, { ...options, action: { cost: { ...action.cost, amount: 6 } }, temporaryCost, force: true });
  assert.equal(noBalance.resourceConsumed.temporaryCost.deducted, 0);
  assert.equal(balance(actorOf(refund(noBalance.state, noBalance.resourceConsumed, options).state)), 6);
});

test('a second resource can fund the modifier without changing the base cost or the unlinked template', () => {
  const state = fixture({ linked: false });
  const actor = actorOf(state);
  actor.system.runtime.customResources.push({ id: 'second', name: '精力', current: 4, max: 6 });
  const action = { cost: { type: 'resource', resourceId: 'second', amount: 1 } };
  const current = s => resolveTokenActor(s.preferences.worldV2, casterTokenId, options).actor.system.runtime.customResources.map(row => row.current);
  const paid = pay(state, { ...options, action, temporaryCost: bound(actor, 'res-training', 2) });
  assert.deepEqual(current(paid.state), [4, 3]);
  assert.equal(balance(actorOf(paid.state)), 6);
  assert.deepEqual(current(refund(paid.state, paid.resourceConsumed, options).state), [6, 4]);
  const stale = structuredClone(paid.state);
  stale.preferences.worldV2.scenes[0].tokens[0].actorLink = true;
  assert.throws(() => refund(stale, paid.resourceConsumed, options), { code: 'resource_refund_failed' });
});

test('Infinite Horror supports native and custom pools and rejects an old binding after changing form', () => {
  const state = fixture({ ruleset: ih }), actor = actorOf(state);
  const args = { ...options, ruleset: ih };
  for (const [id, current] of [['stamina', 12], ['willpower', 8], ['qi', 5]]) {
    const temporaryCost = bound(actor, id, 2, ih);
    const paid = pay(state, { ...args, temporaryCost });
    assert.equal(paid.resourceConsumed.temporary, true);
    assert.equal(paid.resourceConsumed.afterCurrent, current - 2);
    const undone = refund(paid.state, paid.resourceConsumed, args);
    assert.equal(list(actorOf(undone.state), args).find(r => r.id === id).current, current);
  }
  const temporaryCost = bound(actor, 'stamina', 2, ih);
  actor.system.forms.push({ ...structuredClone(actor.system.forms[0]), id: 'second' });
  actor.system.currentFormId = 'second';
  assert.equal(inspect(temporaryCost, actor, args).code, 'invalid_attack_resource');
  assert.throws(() => pay(state, { ...args, temporaryCost, force: true }), { code: 'invalid_attack_resource' });
});

test('attack review and ammo settings round-trip as an optional World patch, with no reset on older patches', () => {
  const initial = fixture();
  initial.preferences.worldV2.schemaVersion = 4;
  initial.preferences.worldV2.settings = { distanceUnit: 'ft', combatResolutionMode: 'auto' };
  const next = structuredClone(initial);
  const settings = next.preferences.worldV2.settings;
  Object.assign(settings, { combatResolutionMode: 'gm-review', infiniteAmmo: true });
  const delta = createWorldOperationPatch(initial, next, { trustedCanonical: true });
  assert.deepEqual(delta.world.settings, settings);
  const saved = applyWorldOperationPatch(initial, delta, { project: false });
  assert.deepEqual(saved.preferences.worldV2.settings, settings);
  assert.notEqual(saved.preferences.worldV2.settings, delta.world.settings);
  assert.equal(initial.preferences.worldV2.settings.combatResolutionMode, 'auto');
  const old = { schemaVersion: delta.schemaVersion, world: { name: '旧服务的改名' } };
  assert.deepEqual(applyWorldOperationPatch(saved, old, { project: false }).preferences.worldV2.settings, settings);
  assert.equal(Object.hasOwn(createWorldOperationPatch(saved, next).world, 'settings'), false);
  delete next.preferences.worldV2.settings;
  const deletion = createWorldOperationPatch(saved, next);
  assert.equal(deletion.world.settings, null);
  assert.equal(Object.hasOwn(applyWorldOperationPatch(saved, deletion, { project: false }).preferences.worldV2, 'settings'), false);
});

test('a rejected second payment or refund cannot leave the first one committed', () => {
  const state = fixture();
  const actor = actorOf(state);
  const temporaryCost = bound(actor, 'res-training', 3);
  const original = structuredClone(state);
  const decline = {
    ...pf, actor: { ...pf.actor, applyRuntimeOperation(target, op, context) {
      return op.type === 'resource.step' ? { changed: false } : pf.actor.applyRuntimeOperation(target, op, context);
    } },
  };
  assert.throws(() => pay(state, { ...options, ruleset: decline, action: ammo, temporaryCost }),
    { code: 'resource_payment_failed' });
  assert.deepEqual(state, original);
  const paid = pay(state, { ...options, action: ammo, temporaryCost });
  actorOf(paid.state).system.inventory = [];
  assert.throws(() => refund(paid.state, paid.resourceConsumed, options), { code: 'resource_refund_failed' });
  assert.equal(balance(actorOf(paid.state)), 3);
  assert.deepEqual(state, original);
});

test('a legacy package only needs derive and resource.step, and an unsupported pool stays inaccessible', () => {
  const ruleset = prepareRuleset({
    ...minimalRuleset,
    actor: { ...minimalRuleset.actor,
      derive: ({ system }) => ({ resources: [{ id: 'flow', name: '能量', current: system.counter, max: system.limit }] }),
      applyRuntimeOperation(target, op) {
        assert.equal(op.type, 'resource.step');
        assert.equal(op.resourceId, 'flow');
        target.system.counter += op.amount;
        return { changed: true };
      },
    },
  });
  const state = fixture();
  const world = state.preferences.worldV2;
  world.ruleset = { id: ruleset.id, version: ruleset.version };
  world.actors[0] = { id: heroId, system: { counter: 5, limit: 8 } };
  const args = { ...options, ruleset };
  const temporaryCost = bound(actorOf(state), 'flow', 3, ruleset);
  const paid = pay(state, { ...args, temporaryCost });
  assert.equal(actorOf(paid.state).system.counter, 2);
  assert.equal(actorOf(refund(paid.state, paid.resourceConsumed, args).state).system.counter, 5);
  const unavailable = prepareRuleset({ ...minimalRuleset, runtimeCapabilities: [] });
  assert.deepEqual(list(actorOf(state), { ruleset: unavailable }), []);
});

test('a next-strike charge is reserved and refunded with both physical ammo and temporary energy', () => {
  const state = fixture(), actor = actorOf(state);
  const effectId = 'effect-a', resolutionId = 'true-strike', actionId = 'pf1e-spell-true-strike';
  actor.effects = [{ id: effectId, definitionId: actionId, enabled: true,
    source: { kind: 'action', actionId, resolutionId, pool: { kind: 'strike', remaining: 1 } } }];
  const temporaryCost = bound(actor, 'res-training', 2);
  const paid = pay(state, { ...options, action: ammo, temporaryCost });
  spendAttackCharges(paid, casterTokenId, new Map([['strike', [{ effectId, resolutionId }]]]), pf);
  const reading = s => [stock(actorOf(s)), balance(actorOf(s)), actorOf(s).effects[0].source.pool.remaining];
  assert.deepEqual(reading(paid.state), [4, 4, 0]);
  assert.deepEqual(reading(refund(paid.state, paid.resourceConsumed, options).state), [6, 6, 1]);
});

test('a cost stays bound to the chosen token and link mode even when several tokens use the same actor', () => {
  const state = fixture(), actor = actorOf(state);
  const token = state.preferences.worldV2.scenes[0].tokens[0];
  const bind = token => ({ resourceId: 'res-training', amount: 2, scope: list(actor, { ...options, token })[0].scope });
  const temporaryCost = bind(token);
  const old = bind(undefined);
  assert.notEqual(temporaryCost.scope, old.scope);
  assert.equal(bind({ id: token.id }).scope, temporaryCost.scope);
  for (const change of [{ id: 'other' }, { actorLink: false }]) {
    const stale = bind({ ...token, ...change });
    assert.equal(inspect(stale, actor, { ...options, token }).code, 'invalid_attack_resource');
    assert.throws(() => pay(state, { ...options, temporaryCost: stale }), { code: 'invalid_attack_resource' });
  }
  for (const cost of [temporaryCost, old]) {
    const paid = pay(state, { ...options, temporaryCost: cost });
    assert.equal(paid.resourceConsumed.resourceScope, old.scope);
    assert.equal(balance(actorOf(refund(paid.state, paid.resourceConsumed, options).state)), 6);
  }
  token.actorLink = false;
  assert.throws(() => pay(state, { ...options, temporaryCost }), { code: 'invalid_attack_resource' });
});

test('over-cap debits restore the actual starting points, including same-pool and distinct weapon costs', () => {
  const extra = { id: 'second', name: '职业点数', current: 7, max: 3 };
  for (const linked of [true, false]) {
    const state = fixture({ linked });
    const actor = actorOf(state);
    const pools = actor.system.runtime.customResources;
    pools[0].max = 4;
    pools.push({ ...extra });
    const values = s => resolveTokenActor(s.preferences.worldV2, casterTokenId, options).actor.system.runtime.customResources
      .map(r => [r.current, r.max]);
    const original = [[6, 4], [7, 3]];
    for (const [resourceId, due, temporaryAmount, expected] of [
      [null, 0, 2, [[4, 4], [7, 3]]],
      ['res-training', 1, 1, [[4, 4], [7, 3]]],
      ['res-training', 3, 2, [[1, 4], [7, 3]]],
      ['second', 2, 2, [[4, 4], [5, 3]]],
    ]) {
      const action = resourceId && { cost: { type: 'resource', resourceId, amount: due } };
      const temporaryCost = bound(actor, 'res-training', temporaryAmount);
      const paid = pay(state, { ...options, action, temporaryCost });
      assert.deepEqual(values(state), original);
      assert.deepEqual(values(paid.state), expected);
      const undone = refund(paid.state, paid.resourceConsumed, options);
      assert.equal(undone.refunded, true);
      assert.equal(undone.refundAmount, due || temporaryAmount);
      if (due) assert.equal(undone.temporaryRefundAmount, temporaryAmount);
      assert.deepEqual(values(undone.state), original);
    }
  }
});

test('over-cap refunds use the active form and prohibit overwriting a later balance change', () => {
  const state = fixture({ ruleset: ih }), actor = actorOf(state);
  const temporaryCost = bound(actor, 'stamina', 2, ih);
  const args = { ...options, ruleset: ih };
  actor.system.runtime.resources.stamina.maxOverride = 10;
  const paid = pay(state, { ...args, temporaryCost });
  assert.equal(paid.resourceConsumed.afterCurrent, 10);
  const undone = refund(paid.state, paid.resourceConsumed, args);
  assert.equal(actorOf(undone.state).system.runtime.resources.stamina.current, 12);
  const stamina = actorOf(paid.state).system.runtime.resources.stamina;
  stamina.current = 11;
  assert.throws(() => refund(paid.state, paid.resourceConsumed, args), { code: 'resource_refund_failed' });
  assert.equal(stamina.current, 11);
  stamina.current = 10;
  stamina.maxOverride = 9;
  assert.throws(() => refund(paid.state, paid.resourceConsumed, args), { code: 'resource_refund_failed' });
  assert.equal(stamina.current, 10);
});

test('an adapter unable to undo an over-cap debit is blocked at preview and before charging the first cost', () => {
  const state = fixture(), actor = actorOf(state);
  const ruleset = { ...pf, actor: { ...pf.actor, applyRuntimeOperation(a, op, ctx) {
    if (op.type === 'resource.set-current') return { changed: false };
    return pf.actor.applyRuntimeOperation(a, op, ctx);
  } } };
  actor.system.runtime.customResources[0].max = 4;
  const temporaryCost = bound(actor, 'res-training', 2);
  const result = inspect(temporaryCost, actor, { ruleset });
  assert.equal(result.sufficient, false);
  assert.match(result.blocked, /超过上限/);
  assert.throws(() => pay(state, { ...options, ruleset, action: ammo, temporaryCost, force: true }),
    { code: 'invalid_attack_resource' });
  assert.deepEqual([stock(actor), balance(actor)], [6, 6]);

  // Legacy, unrelated payments retain their original cap semantics.
  const action = { cost: { type: 'resource', resourceId: 'res-training', amount: 2 } };
  const old = pay(state, { ...options, action });
  assert.equal(refund(old.state, old.resourceConsumed, options).refundAmount, 0);
});
