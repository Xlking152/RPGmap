import test from 'node:test';
import assert from 'node:assert/strict';
import { executeActionPipeline, buildActionResolutionData } from '../src/actions/index.js';
import { canReactToAttack, applyReactionDefense } from '../src/actions/reaction-defense.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { rollWeapon } from '../src/rulesets/pf1e/weapon-attack.js';

const strike = () => structuredClone(pf.actions.presets.find(a => a.id === 'pf1e-longsword'));
const status = (statusId, trigger) => ({ statusId, trigger, stacks: 1 });

// The real pipeline rolls exactly once. Accessing or serializing the private
// tables, or processing a reaction after reconnecting, cannot draw more dice.
function attack(dice, { modify, series, manyshot, offhand, follow, ruleset = pf } = {}) {
  const actors = ['owner', 'victim', 'next'].map(id => ({ ...pf.actor.createDefault({ id }), id }));
  const tokens = actors.map((a, i) => ({
    id: a.id, actorId: a.id, actorLink: true, placement: 'map', x: 1 + i, y: 1, effects: [],
  }));
  const action = strike();
  modify?.(action, actors[1], actors[0]);
  const input = {
    action, casterActor: actors[0], casterToken: tokens[0], explicitTargetIds: ['victim'],
    scene: { id: 'arena', tokens }, mapPackage: { metersPerUnit: 1 },
    actorsById: new Map(actors.map(a => [a.id, a])), statusDefinitions: pf.statuses.definitions, ruleset,
  };
  const rolls = [...dice];
  const rng = (lo, hi) => {
    const die = rolls.shift();
    assert.ok(die >= lo && die < hi, 'unexpected die ' + die + ' for d' + (hi - 1));
    return die;
  };
  const pipeline = !series && !follow ? executeActionPipeline({ ...input, rng, context: { protectionLedger: new Map() } }) :
    rollWeapon({
      input, series: series || [{ penalty: 0 }], preview: { fullAttack: !!series }, manyshot,
      ...(offhand && { off: { input: { ...input, action: offhand } }, rend: { bonus: 0 } }),
      ...(follow && {
        health: { current: 8 },
        follow: {
          id: follow, label: follow, ordered: [{ input: { ...input, explicitTargetIds: ['next'] }, health: { current: 8 } }],
        },
      }),
    }, { rng }, { executeActionPipeline }).pipeline;
  assert.deepEqual(rolls, []);
  const result = buildActionResolutionData(pipeline, { resolutionId: 'original', status: 'pending' });
  if (series || follow) result.directWeapon = true;
  if (offhand) result.rendRound = 'battle:1';
  if (follow) Object.assign(result, { followMode: follow, followRound: 'battle:1' });
  return result;
}

function reopen(data) {
  const entries = data.targets.filter(t => canReactToAttack(data, t.tokenId))
    .map(t => ({ tokenId: t.tokenId, defenseBasis: t.defenseBasis }));
  return JSON.parse(JSON.stringify({ ...data, reactionWindow: { entries } }));
}

test('eligibility uses the targeted AC attack, not its hidden hit result or a different check type', () => {
  const miss = attack([1]);
  assert.equal(canReactToAttack(miss, 'victim'), true);
  assert.equal(canReactToAttack(miss, 'owner'), false);
  assert.equal(canReactToAttack(miss, 'other'), false);
  for (const patch of [
    { kind: 'save' }, { kind: 'ruleset_check' }, { kind: 'none' }, { defenseStat: 'cmd' },
    { defenseStat: 'touchAc' }, { attackType: 'touch' }, { attackType: 'ranged_touch' },
    { defenseStat: 'other' }, { targetValue: null }, { total: null },
  ]) {
    const data = structuredClone(miss);
    Object.assign(data.targets[0].check, patch);
    assert.equal(canReactToAttack(data, 'victim'), false);
    assert.deepEqual(applyReactionDefense(data, 'victim', 5), data);
  }
  for (const bonus of [0, -1, NaN, Infinity, 2.5, '4']) {
    assert.deepEqual(applyReactionDefense(miss, 'victim', bonus), miss);
  }
  const result = applyReactionDefense(miss, 'victim', 5).targets[0];
  assert.equal(result.check.outcome, 'critical_miss');
  assert.equal(result.check.targetValue, 15);
});

test('a block preserves the original dice, attack cost and unconditional changes but drops hit effects', () => {
  const data = attack([12, 6], { modify(action) {
    action.effects.applyStatuses = [status('shaken', 'onHit'), status('always', 'always')];
    action.effects.removeStatuses = [status('blinded', 'onHit'), status('end', 'always')];
  } });
  data.resourceConsumed = { type: 'resource', amount: 1, temporaryCost: { amount: 2 } };
  assert.equal(Object.keys(data.targets[0]).includes('defenseBasis'), false);
  assert.doesNotMatch(JSON.stringify(data), /defenseBasis|replayDefense/);
  const before = structuredClone(data);
  const defended = applyReactionDefense(data, 'victim', 3);
  assert.deepEqual(data, before);
  assert.deepEqual(defended.resourceConsumed, before.resourceConsumed);
  const target = defended.targets[0];
  assert.deepEqual(target.check.roll, before.targets[0].check.roll);
  assert.equal(target.check.hit, false);
  assert.equal(target.check.damageMultiplier, 0);
  assert.match(target.check.label, /12 vs AC 13/);
  assert.deepEqual(target.damageSegments, []);
  assert.deepEqual(target.woundBreakdown, { B: 0, L: 0, A: 0 });
  assert.deepEqual(target.applyStatuses.map(op => op.statusId), ['always']);
  assert.deepEqual(target.removeStatuses.map(op => op.statusId), ['end']);
  assert.equal(applyReactionDefense(data, 'victim', 2).targets[0].check.hit, true);
});

test('critical downgrade keeps first weapon die, reapplies DR and removes critical-only damage, riders and statuses', () => {
  const ruleset = { ...pf, actions: { ...pf.actions, contextualAttack: () => ({
    riders: [{ formula: '2', label: 'critical flame', damageType: '火焰', multiplyOnCrit: false, critOnly: true }],
    onHit: [{ key: 'awe', name: 'fear' }], critical: ['流血重击'],
  }) } };
  const data = reopen(attack([19, 12, 5, 7], { ruleset, modify(action, defender) {
    defender.system.defense.dr = '2/—';
    action.effects.applyStatuses = [status('normal', 'onHit'), status('critical', 'onCrit')];
  } }));
  const original = data.targets[0];
  assert.equal(original.check.isCrit, true);
  assert.equal(original.totalDamage, 12);
  assert.ok(original.check.criticalEffects.length);
  assert.ok(original.applyStatuses.some(op => op.note === 'fear'));
  const target = applyReactionDefense(data, 'victim', 3).targets[0];
  assert.deepEqual([target.check.hit, target.check.isCrit, target.check.critConfirmed], [true, false, false]);
  assert.equal(target.check.critMultiplier, 1);
  assert.equal(target.check.criticalEffects, undefined);
  assert.equal(target.check.confirmNatural, 12);
  assert.equal(target.check.natural, 19);
  assert.equal(target.totalDamage, 3);
  assert.equal(target.damageSegments.length, 1);
  assert.equal(target.damageSegments[0].criticalDice, undefined);
  assert.deepEqual(target.damageSegments[0].roll, original.damageSegments[0].roll);
  assert.equal(target.damageSegments[0].reduced, 2);
  assert.deepEqual(target.applyStatuses.map(op => op.statusId), ['normal']);
  assert.deepEqual(target.conditionalTriggers, []);
  assert.deepEqual(data.targets[0].damageSegments[0].criticalTotals, [5, 7]);
});

test('natural 20 and automatic confirmations survive an arbitrarily high defense', () => {
  const normal = applyReactionDefense(attack([20, 11, 3, 5]), 'victim', 30).targets[0];
  assert.deepEqual([normal.check.hit, normal.check.isCrit, normal.totalDamage], [true, false, 3]);
  const confirmed = attack([20, 20, 3, 5]);
  const automatic = attack([20, 3, 5], { modify(action) { action.check.confirmCrit = false; } });
  for (const record of [confirmed, automatic]) {
    const target = applyReactionDefense(record, 'victim', 30).targets[0];
    assert.equal(target.check.isCrit, true);
    assert.equal(target.totalDamage, 8);
    assert.match(target.check.label, /AC 40/);
  }
});

test('dual-wielding discards only the blocked hand and its rend after a private window round trip', () => {
  const offhand = strike();
  offhand.name = 'other';
  offhand.effects.applyStatuses = [status('off', 'onHit')];
  const data = reopen(attack([11, 4, 17, 5, 3], {
    series: [{ penalty: 0 }, { penalty: 0, off: true }], offhand,
    modify(action) { action.effects.applyStatuses = [status('main', 'onHit')]; },
  }));
  assert.equal(data.targets[0].totalDamage, 12);
  const result = applyReactionDefense(data, 'victim', 2);
  const target = result.targets[0];
  assert.equal(result.rendRound, undefined);
  assert.deepEqual(target.check, target.attackChecks[0]);
  assert.deepEqual(target.attackChecks.map(c => [c.natural, c.hit]), [[11, false], [17, true]]);
  assert.deepEqual(target.applyStatuses.map(op => op.statusId), ['off']);
  assert.equal(target.totalDamage, 5);
  assert.match(target.damageSegments[0].label, /第 2 击/);
  assert.equal(applyReactionDefense(data, 'victim', 1).targets[0].totalDamage, 12);
});

test('manyshot arrows share the first roll, later attacks retain their own dice and critical confirmation', () => {
  const data = reopen(attack([11, 2, 4, 19, 19, 4, 7], {
    series: [{ penalty: 0 }, { penalty: 0 }], manyshot: true,
  }));
  assert.equal(data.targets[0].damageSegments.length, 3);
  const target = applyReactionDefense(data, 'victim', 2).targets[0];
  assert.equal(target.damageSegments.length, 1);
  assert.deepEqual(target.damageSegments[0].criticalTotals, [4, 7]);
  assert.equal(target.totalDamage, 11);
  assert.equal(target.attackChecks[0].manyshot, undefined);
  assert.equal(target.attackChecks[1].isCrit, true);
});

test('blocking an early blow frees the same finite ward for a later blow, without spending it twice', () => {
  const stone = { id: 'ward', source: { resolutionId: 'spell', pool: { kind: 'stone', remaining: 4 } } };
  const ruleset = { ...pf, actor: { ...pf.actor, derive(actor, context) {
    const result = pf.actor.derive(actor, context);
    if (actor.id === 'victim') result.defense.stoneskin = stone;
    return result;
  } } };
  const data = reopen(attack([11, 6, 18, 7], { ruleset, series: [{ penalty: 0 }, { penalty: 0 }] }));
  assert.equal(data.targets[0].totalDamage, 9);
  const target = applyReactionDefense(data, 'victim', 2).targets[0];
  assert.equal(target.totalDamage, 3);
  assert.deepEqual(target.damageSegments[0].protection, { effectId: 'ward', resolutionId: 'spell', before: 4, amount: 4 });
  assert.equal(stone.source.pool.remaining, 4);
  const actor = { effects: [structuredClone(stone)] };
  assert.ok(pf.combat.spendProtection(actor, target.damageSegments));
  assert.equal(actor.effects[0].source.pool.remaining, 0);
});

test('a blocked cleave drops the follow-up target but preserves the cost to the attacker', () => {
  const data = reopen(attack([11, 4, 17, 5], { follow: 'cleave' }));
  const result = applyReactionDefense(data, 'victim', 2);
  assert.deepEqual(result.targets.map(t => t.tokenId), ['victim', 'owner']);
  assert.deepEqual(result.targeting.targetIds, ['victim']);
  assert.equal(result.followRound, 'battle:1');
  assert.equal(canReactToAttack(result, 'next'), false);
  assert.ok(result.targets[1].applyStatuses.some(op => op.statusId === 'pf1e-cleave'));
  assert.equal(data.targets[1].tokenId, 'next');
});

test('a finishing strike stops when a downgraded critical is no longer enough to defeat the victim', () => {
  const data = reopen(attack([19, 11, 6, 5, 17, 5], { follow: 'finish' }));
  const result = applyReactionDefense(data, 'victim', 2);
  assert.deepEqual(result.targets.map(t => t.tokenId), ['victim']);
  assert.equal(result.targets[0].totalDamage, 6);
  assert.equal(result.followRound, undefined);
  assert.equal(data.targets.length, 2);
});
