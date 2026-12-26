import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';
import { normalizeCost } from '../src/actions/model.js';
import {
  consumeCasterResourceInState as pay,
  inspectActionResourceCost as inspect,
  refundCasterResourceInState as refund,
} from '../src/actions/resolution.js';

const resource = { type: 'resource', resourceId: 'flow', amount: 2 };
const ammo = { type: 'ammo', itemId: 'arrow', itemName: '箭', amount: 2 };
const balance = state => state.preferences.worldV2.actors[0].system.counter;

function example() {
  const actor = { id: 'a', system: { counter: 4, limit: 6, inventory: [{ id: 'arrow', name: '箭', quantity: 7 }] } };
  const scene = { id: 's', tokens: [{ id: 't', actorId: 'a', actorLink: false, actorDelta: {} }] };
  return { preferences: { worldV2: { activeSceneId: 's', scenes: [scene], actors: [actor] } } };
}

function adapter(applyRuntimeOperation = (actor, op) => {
  assert.equal(op.type, 'resource.step');
  assert.equal(op.resourceId, 'flow');
  actor.system.counter += op.amount;
  return { changed: true };
}, overrides = {}) {
  return prepareRuleset({
    ...minimalRuleset,
    actor: {
      ...minimalRuleset.actor,
      normalizeSystem: system => structuredClone(system),
      derive: ({ system }) => ({ resources: [{ id: 'flow', current: system.counter, max: system.limit }] }),
      applyRuntimeOperation,
      instances: { fromResolved: (_, actor) => ({ system: structuredClone(actor.system) }) },
    },
    ...overrides,
  });
}

const options = { casterActorId: 'a', action: { cost: resource }, ruleset: adapter() };

test('unsupported automatic costs stay visible but cannot be paid, forced or hidden by weapon ammo', () => {
  const cost = normalizeCost({ type: 'extraPool', label: '新规则费用', amount: 1 });
  assert.equal(cost.type, 'extraPool');
  for (const action of [{ cost }, { cost, ammo }, { cost: { type: 'resource' } }, { cost: { type: 'spellSlot', spellLevel: 10 } }]) {
    const check = inspect(action);
    assert.equal(check?.blocked, 'unsupported_action_cost');
    assert.equal(check.sufficient, false);
    for (const force of [false, true]) {
      assert.throws(() => pay(example(), { ...options, action, force }), { code: check.blocked });
    }
  }
});

test('labels, action economy, none, cantrips and unlimited ammunition keep their old cost semantics', () => {
  for (const raw of [null, '叙事说明', { type: 'action', resourceId: 'flow' }, { type: 'none' }, { type: 'spellSlot', spellLevel: 0 }]) {
    const action = { cost: normalizeCost(raw) };
    assert.equal(inspect(action), null);
    assert.equal(pay(example(), { ...options, action }).resourceConsumed, null);
  }
  const { state, resourceConsumed } = pay(example(), { ...options, action: { cost: { ...ammo, infinite: true } } });
  assert.equal(resourceConsumed.deducted, 0);
  assert.equal(refund(state, resourceConsumed, options).refundAmount, 0);
  assert.deepEqual(state, example());
});

test('explicit runtime capabilities guard automatic spending and refunds, keeping legacy adapters and free casts', () => {
  const state = example(), ruleset = adapter(undefined, { runtimeCapabilities: [] });
  for (const cost of [resource, ammo, { type: 'spellSlot', spellLevel: 2 }]) {
    const action = { cost };
    const check = inspect(action, null, { ruleset });
    assert.equal(check.blocked, 'ruleset_capability_missing');
    assert.equal(check.sufficient, false);
    assert.throws(() => pay(state, { ...options, action, ruleset, force: true }), { code: check.blocked });
  }
  const paid = pay(state, { ...options, ruleset: adapter(undefined, { runtimeCapabilities: ['resources'] }) });
  assert.equal(balance(paid.state), 2);
  assert.throws(() => refund(paid.state, paid.resourceConsumed, { ruleset }), { code: 'ruleset_capability_missing' });
  assert.equal(balance(refund(paid.state, paid.resourceConsumed, options).state), 4);
  assert.equal(inspect({ cost: { type: 'spellSlot', spellLevel: 0 } }, null, { ruleset }), null);
  assert.equal(inspect({ cost: { ...ammo, infinite: true } }, null, { ruleset }).sufficient, true);
});

for (const [name, handler] of [
  ['blocked', () => ({ changed: false, blocked: 'unsupported_operation' })],
  ['changed but blocked', (actor, op) => {
    actor.system.counter += op.amount;
    return { changed: true, blocked: 'refused' };
  }],
  ['wrong balance', (actor, op) => {
    actor.system.counter += Math.sign(op.amount);
    return { changed: true, value: op.amount < 0 ? 2 : 6 };
  }],
]) {
  test(`${name} cannot create a charge or claim a refund`, () => {
    const state = example(), ruleset = adapter(handler);
    for (const cost of [resource, ammo]) {
      assert.throws(() => pay(state, { ...options, action: { cost }, ruleset }), { code: 'resource_payment_failed' });
      const receipt = { ...cost, casterActorId: 'a', beforeCurrent: 6, afterCurrent: 4 };
      assert.throws(() => refund(state, receipt, { ruleset }), { code: 'resource_refund_failed' });
    }
    assert.deepEqual(state, example());
  });
}

test('refund follows observed debit, including zero, with legacy amount and ammo deducted fallbacks', () => {
  const state = example(), receipt = { ...resource, casterActorId: 'a' };
  for (const [extra, amount] of [[{ beforeCurrent: 4, afterCurrent: 4 }, 0], [{ beforeCurrent: 5, afterCurrent: 4 }, 1], [{}, 2]]) {
    const result = refund(state, { ...receipt, ...extra }, options);
    assert.equal(result.refundAmount, amount);
    assert.equal(balance(result.state), 4 + amount);
  }
  const ruleset = adapter((actor, op) => {
    assert.equal(op.type, 'item.upsert');
    actor.system.inventory[0] = op.item;
    return { changed: true };
  });
  const returned = refund(state, { ...ammo, casterActorId: 'a', deducted: 1 }, { ruleset });
  assert.equal(returned.refundAmount, 1);
  assert.equal(returned.state.preferences.worldV2.actors[0].system.inventory[0].quantity, 8);
  assert.deepEqual(state, example());
});

test('refund never credits a replacement stack with the same name or a token bound to another actor', () => {
  const state = example(), world = state.preferences.worldV2;
  world.actors[0].system.inventory[0].id = 'spare';
  const missingStack = { ...ammo, casterActorId: 'a', beforeCurrent: 7, afterCurrent: 5 };
  assert.throws(() => refund(state, missingStack, options), { code: 'resource_refund_failed' });
  const otherActor = { ...resource, casterActorId: 'b', casterTokenId: 't', actorLink: false };
  assert.throws(() => refund(state, otherActor, options), { code: 'resource_refund_failed' });
  assert.equal(balance(state), 4);
});

test('an unknown resource on an adapter with a non-array inventory of resources does not throw a raw lookup error', () => {
  const state = example(), actor = state.preferences.worldV2.actors[0];
  actor.system.resources = {};
  const action = { cost: { ...resource, resourceId: 'missing' } };
  assert.equal(inspect(action, actor, options).sufficient, false);
  assert.throws(() => pay(state, { ...options, action }), { code: 'insufficient_resource' });
});

test('forced payments debit only available balance and refunds respect current cap', () => {
  const action = { cost: { ...resource, amount: 5 } };
  assert.throws(() => pay(example(), { ...options, action }), { code: 'insufficient_resource' });
  const paid = pay(example(), { ...options, action, force: true });
  assert.equal(balance(paid.state), 0);
  assert.equal(paid.resourceConsumed.forced, true);
  assert.equal(refund(paid.state, paid.resourceConsumed, options).refundAmount, 4);
  paid.state.preferences.worldV2.actors[0].system.counter = 5;
  const capped = refund(paid.state, paid.resourceConsumed, options);
  assert.equal(capped.refundAmount, 1);
  assert.equal(balance(capped.state), 6);
});

test('synthetic payments affect only that token and cannot refund to its template after deletion', () => {
  const ruleset = adapter(undefined, { actor: { ...options.ruleset.actor, instances: {} } });
  assert.throws(() => pay(example(), { ...options, ruleset, casterTokenId: 't' }), { code: 'resource_payment_failed' });
  assert.throws(() => pay(example(), { ...options, casterTokenId: 'stale' }), { code: 'resource_payment_failed' });
  assert.throws(() => pay(example(), { ...options, casterTokenId: 't', casterActorId: 'b' }), { code: 'resource_payment_failed' });
  const { state, resourceConsumed } = pay(example(), { ...options, casterTokenId: 't' });
  assert.equal(balance(state), 4);
  assert.equal(state.preferences.entitySystem.tokens[0].actorDelta.system.counter, 2);
  assert.equal(refund(state, resourceConsumed, options).afterCurrent, 4);
  state.preferences.worldV2.scenes[0].tokens = [];
  assert.throws(() => refund(state, resourceConsumed, options), { code: 'resource_refund_failed' });
  assert.equal(balance(state), 4);
});
