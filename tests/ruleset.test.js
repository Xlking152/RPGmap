import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RULESET_API_VERSION,
  activeRulesetIdValue,
  getActiveRuleset,
  listRulesets,
  setActiveRuleset,
} from '../src/ruleset/index.js';
import {
  listBuiltInRulesets,
  loadBuiltInRulesetReference,
  resolveBuiltInRulesetReference,
} from '../src/ruleset/builtins.js';

test('World Manager resolves lightweight Ruleset metadata before loading implementation', async () => {
  assert.deepEqual(listBuiltInRulesets(), [
    { id: 'infinite-horror', title: '无限跑团', version: '1.1.0' },
    { id: 'pf1e', title: 'Pathfinder 1e', version: '1.0.0' },
  ]);
  assert.equal(resolveBuiltInRulesetReference({ id: 'infinite-horror', version: '1.1.0' }).title, '无限跑团');
  assert.equal(resolveBuiltInRulesetReference({ id: 'pf1e', version: '1.0.0' }).title, 'Pathfinder 1e');
  assert.throws(() => resolveBuiltInRulesetReference({ id: 'missing', version: '1.0.0' }),
    error => error?.code === 'unknown_ruleset');
  assert.throws(() => resolveBuiltInRulesetReference({ id: 'infinite-horror', version: '9.0.0' }),
    error => error?.code === 'ruleset_version_incompatible');
  assert.throws(() => resolveBuiltInRulesetReference({ id: 'pf1e', version: '9.0.0' }),
    error => error?.code === 'ruleset_version_incompatible');
  try {
    assert.equal((await loadBuiltInRulesetReference({ id: 'pf1e', version: '1.0.0' })).id, 'pf1e');
    assert.equal(activeRulesetIdValue(), 'pf1e');
    assert.equal((await loadBuiltInRulesetReference({ id: 'infinite-horror', version: '1.1.0' })).id, 'infinite-horror');
  } finally {
    setActiveRuleset('infinite-horror');
  }
});

test('infinite horror is registered as the default built-in ruleset', () => {
  assert.equal(RULESET_API_VERSION, 1);
  assert.equal(activeRulesetIdValue(), 'infinite-horror');

  const ruleset = getActiveRuleset();
  assert.equal(ruleset.id, 'infinite-horror');
  assert.equal(ruleset.title, '无限跑团');
  assert.deepEqual(ruleset.actor.resourceDefinitions.map(item => item.id), ['stamina', 'willpower']);
  assert.equal(ruleset.actor.resourceDefinitions.some(item => item.id === 'hp'), false);
  assert.equal(Object.hasOwn(ruleset.actor, 'badStatusDefinitions'), false);
  for (const method of [
    'createDefault', 'createFromImport', 'migrateLegacy', 'normalizeSystem', 'validateSystem',
    'derive', 'attributePaths', 'resolveAttribute', 'applyRuntimeOperation',
  ]) assert.equal(typeof ruleset.actor[method], 'function');
  assert.equal(typeof ruleset.actor.presentation.describe, 'function');
  assert.equal(typeof ruleset.actor.presentation.describeSheet, 'function');
  assert.equal(ruleset.health.defaultModeForSource('xlsx'), 'wound-track');
  assert.equal(ruleset.health.defaultModeForSource('legacy-character'), 'simple');
  assert.equal(typeof ruleset.health.normalizeRuntime, 'function');
  assert.equal(typeof ruleset.health.resolve, 'function');
  assert.equal(typeof ruleset.health.applyRuntimeOperation, 'function');
  assert.equal(typeof ruleset.health.applyDamage, 'function');
  assert.equal(typeof ruleset.health.applyHealing, 'function');
  assert.equal(typeof ruleset.health.presentation.describe, 'function');
  assert.deepEqual(ruleset.statuses.definitions.map(item => item.id), [
    'status-invisible', 'status-spirit', 'status-rooted', 'status-incapacitated',
    'status-strengthened', 'status-weakened', 'status-poisoned', 'status-burning',
    'status-bleeding', 'status-blinded',
  ]);
  assert.equal(typeof ruleset.statuses.derive, 'function');
  assert.equal(typeof ruleset.importers.xlsx.importFile, 'function');
});

test('infinite horror health operations preserve simple and wound-track semantics', () => {
  const health = getActiveRuleset().health;
  const simple = health.createRuntime({ mode: 'simple', max: 10, simpleCurrent: 10 });
  const simpleDamage = health.applyDamage({ runtime: simple, current: 10, max: 10, amount: 3, type: 'L' });
  assert.equal(simpleDamage.current, 7);
  assert.equal(simpleDamage.applied, 3);

  const wound = health.createRuntime({ mode: 'wound-track', max: 10, simpleCurrent: 10 });
  const woundDamage = health.applyDamage({ runtime: wound, current: 10, max: 10, amount: 2, type: 'L' });
  assert.equal(woundDamage.current, 8);
  assert.equal(woundDamage.state.lethal, 2);
});

test('ruleset registry exposes built-ins and rejects unknown active rulesets', () => {
  assert.ok(listRulesets().some(item => item.id === 'infinite-horror'));
  assert.equal(setActiveRuleset('infinite-horror').id, 'infinite-horror');
  assert.throws(() => setActiveRuleset('missing-ruleset'), /Unknown ruleset/);
});
