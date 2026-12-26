import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareRuleset, RulesetRegistry, rulesetRegistry } from '../src/ruleset/index.js';
import { runRuleTransaction } from '../src/ruleset/transaction.js';
import { createDefaultActor, performActorOperation } from '../src/actor/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { resolveSheetUiConfig } from '../src/entities/sheet/modern-tabs.js';
import { rollInitiativeForActor } from '../src/combat/initiative.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';
import { renderCastDialogHtml, collectCastDialogOptions } from '../src/actions/ui/cast-dialog.js';
import { consumeCasterResourceInState, inspectActionResourceCost, refundCasterResourceInState } from '../src/actions/resolution.js';
import tide from '../examples/tide/tide-ruleset.js';

test('unknown payment rules are visible, with no player or GM override on the automatic path', () => {
  for (const isGm of [true, false]) {
    const resourceInfo = { blocked: 'unsupported_action_cost', label: '无法自动结算', sufficient: false };
    const markup = renderCastDialogHtml({ resourceInfo, isGm, canCastImmediate: true });
    assert.match(markup, /无法自动结算/);
    assert.match(markup, /data-cast-now disabled/);
    assert.match(markup, /data-cast-aim disabled/);
    assert.doesNotMatch(markup, /name="forceConsume"|name="consumeResource"|undefined/);
    const form = { querySelector: selector => selector.includes('consumeResource') ? { checked: false } : null };
    assert.equal(collectCastDialogOptions(form, { resourceInfo: { type: 'resource' }, isGm }).consumeResource, !isGm);
  }
});

const ruleset = prepareRuleset(tide);
const source = { role: 'gm', userId: 'operator' };
const perform = (operation, target = { actorId: 'hero' }) => ({ type: 'actor.runtime.perform', payload: { ...target, operation } });
const swim = { type: 'variant.set', variantId: 'deep' };
const surge = { type: 'skill.use', skillId: 'surge' };
const ops = [perform(swim), perform(surge)];
function initial(rules = ruleset) {
  const hero = createDefaultActor({ id: 'hero', ruleset: rules });
  const tokens = [{ id: 'guest', actorId: hero.id, actorLink: false, x: 8, y: 5 }];
  return projectWorldV2ToRuntimeState({}, { id: 'harbour', actors: [hero], scenes: [{ id: 'pier', tokens }] }, { ruleset: rules });
}
const run = (state, phase, options = {}) => runRuleTransaction(state, {
  source, ruleset, phase, operations: ops, revision: 7, ...options,
});
const hero = state => state.preferences.worldV2.actors[0];

test('exact world references and capability lists survive preparation, including unsupported v1 fallbacks', () => {
  for (const rule of [...rulesetRegistry.list(), minimalRuleset, tide]) {
    const once = prepareRuleset(rule), twice = new RulesetRegistry([once]).require(rule.id);
    assert.deepEqual(twice.capabilities, once.capabilities);
    assert.equal(twice.progression.supported, once.progression.supported);
    assert.equal(twice.actor.instances.supported, once.actor.instances.supported);
    assert.ok(Object.isFrozen(twice.capabilities));
  }
  const registry = new RulesetRegistry([ruleset, { ...tide, version: '1.1.0', runtimeCapabilities: [] }]);
  const scope = registry.forWorld(initial().preferences.worldV2);
  assert.equal(scope.version, '1.0.0');
  assert.equal(scope.capabilities.forms, true);
  assert.equal(scope.capabilities.casting, false);
  assert.equal(scope.capabilities.progression, false);
  assert.equal(scope.capabilities.instances, false);
  assert.equal(registry.require('tide@1.1.0').capabilities.forms, false);
  assert.throws(() => registry.forWorld({ ruleset: { id: tide.id } }), { code: 'world_ruleset_missing' });
  assert.throws(() => registry.forWorld({ ruleset: { id: tide.id, version: '9' } }), { code: 'ruleset_version_incompatible' });
  assert.throws(() => prepareRuleset({ ...tide, actor: {} }), /actor.createDefault/);
  assert.throws(() => prepareRuleset({ ...tide, runtimeCapabilities: ['arbitrary'] }), /runtimeCapabilities/);
  assert.throws(() => prepareRuleset({ ...tide, actor: { ...tide.actor, applyRuntimeOperation: null } }), /applyRuntimeOperation/);
});

test('D: two registered versions resolve a pinned sheet string without substituting the newest', () => {
  const original = rulesetRegistry.require('pf1e', '1.0.0');
  const newer = rulesetRegistry.register({ ...original, version: '1.0.1',
    ui: { ...original.ui, features: { ...original.ui.features, spellSlots: false } } });
  try {
    assert.equal(resolveSheetUiConfig({ rulesetId: 'pf1e@1.0.0' }).ruleset, original);
    assert.equal(resolveSheetUiConfig({ ruleset: original }).ruleset.ui.features.spellSlots, true);
    assert.equal(resolveSheetUiConfig({ rulesetId: 'pf1e' }).ruleset, newer);
    assert.throws(() => resolveSheetUiConfig({ rulesetId: 'pf1e@9' }), /Unknown ruleset/);
  } finally { rulesetRegistry.unregister(newer); }
});

test('validate, preview, execute and undo a host-owned transaction without mutating previous inputs', () => {
  const state = initial(), before = structuredClone(state);
  const checked = run(state, 'validate');
  assert.equal(checked.ok, true, checked.message);
  assert.equal(checked.changed, false);
  assert.equal(checked.state, state);
  const trial = run(state, 'preview');
  assert.equal(hero(trial.preview).system.form, 'deep');
  assert.equal(hero(trial.preview).system.resources.water, 4);
  assert.equal(trial.receipt, undefined);
  hero(trial.preview).system.resources.water = 99;
  const done = run(state, 'execute');
  assert.equal(done.changed, true);
  assert.equal(done.results.length, 2);
  assert.equal(hero(done.state).system.resources.water, 4);
  assert.equal(hero(done.state).system.form, 'deep');
  assert.deepEqual(state, before);
  const undo = { receipt: done.receipt, revision: done.revision, operations: [] };
  assert.equal(run(done.state, 'undo', { ...undo, source: { ...source, userId: 'other' } }).blocked, 'invalid_rule_receipt');
  assert.equal(run(done.state, 'undo', { ...undo, receipt: structuredClone(done.receipt) }).blocked, 'invalid_rule_receipt');
  assert.equal(run(done.state, 'undo', { ...undo, revision: 9 }).blocked, 'revision_conflict');
  const stale = structuredClone(done.state);
  hero(stale).system.resources.breath--;
  assert.equal(run(stale, 'undo', undo).blocked, 'revision_conflict');
  const restored = run(done.state, 'undo', undo);
  assert.equal(restored.ok, true, restored.blocked);
  assert.deepEqual(hero(restored.state), hero(state));
  assert.deepEqual(restored.state.preferences.entitySystem.actors, state.preferences.entitySystem.actors);
  assert.equal(run(done.state, 'undo', undo).blocked, 'invalid_rule_receipt');
});

test('revision, rule, target, source and capability errors fail before publishing any change', () => {
  const state = initial(), copy = structuredClone(state);
  for (const phase of ['validate', 'preview', 'execute']) {
    for (const [options, reason] of [
      [{ expectedRevision: 6 }, 'revision_conflict'],
      [{ ruleset: prepareRuleset({ ...tide, version: '2' }) }, 'ruleset_version_incompatible'],
      [{ operations: [perform(surge, { actorId: 'other', tokenId: 'guest' })] }, 'actor_token_mismatch'],
      [{ source: { role: 'player' } }, 'permission_denied'],
      [{ operations: [{ type: 'world.replace' }] }, 'invalid_rule_operation'],
      [{ operations: [...ops, perform({ type: 'casting.spend' })] }, 'ruleset_capability_missing'],
      [{ operations: Array(4).fill(perform(surge)) }, 'insufficient_resource'],
    ]) {
      const result = run(state, phase, options);
      assert.equal(result.blocked, reason, result.message);
      assert.equal(result.state, state);
      assert.equal(result.changed, false);
      assert.equal(result.receipt, undefined);
    }
  }
  assert.deepEqual(state, copy);
  const invalid = prepareRuleset({ ...tide, actor: { ...tide.actor, applyRuntimeOperation(actor, op, input) {
    input.actor.system.resources.water = -1;
    return { changed: true, ...(op.reject && { blocked: 'denied' }) };
  } } });
  assert.equal(performActorOperation(hero(state), { type: 'check', reject: true }, { ruleset: invalid }).blocked, 'denied');
  assert.equal(performActorOperation(hero(state), { type: 'check' }, { ruleset: invalid }).blocked, 'invalid_actor_system');
  assert.deepEqual(state, copy);
});

test('custom resource storage uses the same derived balance in previews, payments and refunds', () => {
  const state = initial();
  const action = { cost: { type: 'resource', resourceId: 'breath', amount: 2 } };
  const quote = inspectActionResourceCost(action, hero(state), { ruleset });
  assert.equal(quote.current, 3);
  assert.equal(quote.sufficient, true);
  const paid = consumeCasterResourceInState(state, { casterActorId: hero(state).id, action, ruleset });
  assert.equal(paid.resourceConsumed.afterCurrent, 1);
  assert.equal(hero(paid.state).system.resources.breath, 1);
  const other = prepareRuleset({ ...tide, version: '1.0.1' });
  assert.throws(() => consumeCasterResourceInState(state, { casterActorId: hero(state).id, action, ruleset: other }),
    { code: 'ruleset_version_incompatible' });
  assert.throws(() => refundCasterResourceInState(paid.state, paid.resourceConsumed, { ruleset: other }),
    { code: 'ruleset_version_incompatible' });
  const refund = refundCasterResourceInState(paid.state, paid.resourceConsumed, { ruleset });
  assert.equal(refund.refundAmount, 2);
  assert.deepEqual(hero(refund.state).system, hero(state).system);
});

test('v1 instance fallback persists just the synthetic delta and can be undone', () => {
  const state = initial();
  const operations = [perform(surge, { tokenId: 'guest' })];
  const done = run(state, 'execute', { operations });
  assert.equal(done.ok, true, done.message);
  assert.equal(hero(done.state).system.resources.water, 6);
  const token = current => current.preferences.worldV2.scenes[0].tokens[0];
  assert.equal(token(done.state).actorDelta.system.resources.water, 4);
  const restored = run(done.state, 'undo', { operations: [], revision: 8, receipt: done.receipt });
  assert.equal(restored.ok, true, restored.message || restored.blocked);
  assert.deepEqual(token(restored.state), token(state));
  assert.deepEqual(applyWorldOperations(state, operations, { ruleset }).results, done.results);
});

test('the rule supplies the initiative die and modifiers, with manual fallback for undeclared automation', () => {
  const state = initial();
  const roll = (current, rule) => rollInitiativeForActor({
    world: current.preferences.worldV2, actor: hero(current), ruleset: rule, rng: min => min,
  });
  const first = roll(state, ruleset);
  assert.equal(first.expression, '1d12+5');
  assert.equal(first.total, 6);
  assert.equal(roll(run(state, 'preview').preview, ruleset).bonus, 7);
  assert.equal(roll(state, prepareRuleset({ ...tide, initiative: undefined })), null);
  assert.throws(() => roll(state, rulesetRegistry.require('pf1e')), { code: 'world_ruleset_reload_required' });
  const v1 = prepareRuleset(minimalRuleset);
  assert.equal(roll(initial(v1), v1).die, '1d10');
});
