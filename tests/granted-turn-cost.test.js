import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAbilityCastToState, previewAbilityCast } from '../src/actions/spell-cast.js';
import { applySceneWeapon } from '../src/actions/weapon-attack.js';
import { actionBudget, inspectTurnAction } from '../src/combat/action-budget.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { createMovementHistory } from '../src/movement/history.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { applyWorldOperations } from '../src/world/operations.js';

const ctx = { ruleset, mapPackage: { width: 30, height: 30, metersPerUnit: 1, features: [] },
  source: { role: 'gm' }, rng: () => 12 };
const actor = state => state.preferences.worldV2.actors[0];
const usage = state => state.preferences.combatSystem.combat.combatants[0].actionUsage;
const cast = (state, payload) => applyAbilityCastToState(state, payload, ctx);
const ability = (id, targetIds = [], effectChoice) => ({
  action: 'resolve', actionId: 'pf1e-power-' + id, sceneId: 'arena', resolutionId: 'use-' + id,
  casterTokenId: 't-hero', targetIds, effectChoice,
});

function fixture(features, career) {
  const actors = ['hero', 'ally', 'enemy'].map(id => ({
    ...ruleset.actor.createDefault({ id }), id, name: id, type: 'pc', effects: [],
  }));
  const system = actors[0].system;
  if (career) system.classes = [{ id: career, level: 8, babBonus: 6 }];
  system.features = features.map(id => ({ id, name: id, category: id.startsWith('chm-') ? 'feat' : 'classFeature' }));
  actors[0].system = ruleset.actor.normalizeSystem(system);
  const tokens = actors.map(({ id }) => ({
    id: 't-' + id, actorId: id, actorLink: true, placement: 'map', effects: [],
    x: id === 'ally' ? 6 : 5, y: id === 'enemy' ? 6 : 5,
  }));
  const worldV2 = { id: 'world', schemaVersion: 4, ruleset: { id: ruleset.id, version: ruleset.version },
    activeSceneId: 'arena', scenes: [{ id: 'arena', tokens }], actors, statusDefinitions: [...ruleset.statuses.definitions] };
  const combat = { id: 'fight', state: 'active', round: 2, turnIndex: 0,
    combatants: tokens.map(t => ({ tokenId: t.id, actorId: t.actorId })) };
  return { preferences: { worldV2, combatSystem: { combat } } };
}

test('PF1e grant profiles provide swift timing independently of edited display actions and resource costs', () => {
  for (const [career, features, powers] of [
    [null, ['chm-feat-奥术打击', 'chm-trait-受眷者', 'chm-trait-谛听'], ['arcane-strike', 'favored', 'tremor']],
    ['monk', ['mnk-ki-pool'], ['ki-guard', 'ki-speed-monk', 'ki-strike-monk']],
    ['ninja', ['ninja-2-2'], ['ki-speed-ninja', 'ki-strike-ninja', 'ki-stealth']],
    ['unchained-monk', ['unchained-monk-3-2'], ['ki-strike-unchained-monk']],
    ['barbarian', ['bbn-rage', 'chm-feat-狂暴猛击'], ['brutality']],
  ]) {
    const state = fixture(features, career);
    const hero = actor(state);
    for (const id of powers) {
      const use = ability(id);
      const saved = hero.system.actions.find(a => a.id === use.actionId);
      Object.assign(saved, { turnKind: 'free', description: '整轮动作' });
      const profile = ruleset.actor.ruleCards.pack.active.resolveAbility(hero, use.actionId, () => ruleset.actor.derive(hero));
      assert.equal(profile.turnKind, 'swift', id);
      assert.equal(ruleset.combat.turnActionKind(profile.action, profile, null), 'swift', id);
      assert.equal(previewAbilityCast(state, use, ctx).turnKind, 'swift', id);
      assert.equal(usage(state), undefined);
    }
  }
});

test('spending ki leaves a full attack available, repeated swift use is atomic and undo restores both budgets', () => {
  const state = fixture(['mnk-ki-pool', 'chm-feat-奥术打击'], 'monk');
  const ki = s => actor(s).system.runtime.resources['career-monk'].current;
  const strike = ability('ki-strike-monk');
  const speed = ability('ki-speed-monk');
  const first = cast(state, strike);
  assert.deepEqual(first.resolution.turnAction.slots, ['swift']);
  assert.equal(usage(first.state).swift, 1);
  assert.equal(ki(first.state), ki(state) - 1);
  assert.equal(inspectTurnAction(first.state, 't-hero', 'full', ctx).warning, '');
  assert.throws(() => cast(first.state, speed), { code: 'action_budget_insufficient' });
  assert.equal(ki(first.state), ki(state) - 1);
  const forced = cast(first.state, { ...speed, forceTurnAction: true });
  assert.equal(forced.resolution.turnAction.forced, true);
  assert.equal(usage(forced.state).swift, 2);
  assert.equal(ki(forced.state), ki(state) - 2);
  const reverted = cast(forced.state, { ...speed, action: 'undo' }).state;
  assert.deepEqual(usage(reverted), usage(first.state));
  assert.equal(ki(reverted), ki(first.state));
  const restored = cast(reverted, { ...strike, action: 'undo' }).state;
  assert.equal(usage(restored), undefined);
  assert.equal(ki(restored), ki(state));
  const arcane = cast(restored, ability('arcane-strike'));
  assert.equal(arcane.resolution.resourceConsumed, null);
  assert.equal(usage(arcane.state).swift, 1);
  assert.equal(usage(arcane.state).standard, 0);
});

test('a resource-free grant charges the action of its validated option, never a blanket free action', () => {
  const state = fixture(['chm-feat-跳跃攻击', 'chm-trait-救死师', 'chm-feat-保镖', 'chm-feat-迅捷协助']);
  const aid = choice => ability('aid', ['t-ally', 't-enemy'], choice);
  for (const [use, kind, slots] of [
    [ability('stabilize', ['t-ally']), 'standard', ['standard']],
    [ability('spring', ['t-enemy']), 'full', ['standard', 'move']],
    [aid('attack'), 'standard', ['standard']],
    [aid('guard'), 'opportunity', ['opportunity']],
    [aid('swift-defend'), 'swift', ['swift']],
  ]) {
    const preview = previewAbilityCast(state, use, ctx);
    assert.equal(preview.turnKind, kind);
    assert.equal(preview.resource, null);
    const applied = cast(state, use);
    assert.deepEqual(applied.resolution.turnAction.slots, slots);
    for (const slot of slots) assert.equal(usage(applied.state)[slot], 1);
    assert.equal(usage(cast(applied.state, { ...use, action: 'undo' }).state), undefined);
  }
});

const budget = state => actionBudget(state, 't-hero', ctx);
const spring = ability('spring', ['t-enemy']);
const retreat = ability('withdraw');
const sword = { action: 'resolve', sceneId: 'arena', resolutionId: 'strike', casterTokenId: 't-hero',
  targetTokenId: 't-enemy', actionId: 'pf1e-longsword' };

function movementFixture() {
  const state = fixture(['chm-feat-跳跃攻击', 'chm-trait-谨慎战士']);
  const { actors, scenes: [scene] } = state.preferences.worldV2;
  actors.forEach(a => { a.partyId = a.id; });
  actors[0].system.actions.push(structuredClone(ruleset.actions.presets.find(a => a.id === sword.actionId)));
  // Both targets are in reach after two 5 ft moves through difficult terrain.
  scene.tokens[1].x = scene.tokens[2].x = 9;
  const mapPackage = { ...ctx.mapPackage, id: 'map', version: '1', roadBuffers: [], floodRules: {},
    navigation: { bridgeFeatureIds: [] }, liquidBodies: [],
    difficultTerrainZones: [{ id: 'mud', polygon: [[3, 3], [25, 3], [25, 25], [3, 25]] }] };
  Object.assign(scene, { mapPackage: { id: 'map', version: '1' }, settings: {}, sceneEvents: [], featureStates: {} });
  const validate = createMovementAuthority(() => mapPackage);
  const context = { ...ctx, mapPackage, movementHistory: createMovementHistory(),
    validateTokenMovePath: input => validate({ ...input, ruleset }), rng: (lo, hi) => Math.min(12, hi - 1) };
  const move = (current, meters) => {
    const { x, y, id } = current.preferences.worldV2.scenes[0].tokens[0];
    const moved = applyWorldOperations(current, [{ type: 'token.movePath', payload: {
      tokenId: id, sceneId: scene.id, tokenIds: [id], expectedOrigins: { [id]: { x, y } },
      waypoints: [{ x: x + meters, y }],
    } }], context);
    context.movementHistory.commit(current, moved, context.source);
    return moved.state;
  };
  return { state, move, context };
}

test('Spring Attack pays a full action and grants exactly one selected melee after 10 actual feet', () => {
  const { state, move, context } = movementFixture();
  const ready = cast(state, spring).state;
  const attack = current => inspectTurnAction(current, 't-hero', 'standard', { ...ctx, meleeTargetId: 't-enemy' });
  assert.equal(budget(ready).remainingMeters, 9);
  assert.equal(budget(ready).fiveFootStep, false);
  const halfway = move(ready, 1.5);
  assert.deepEqual([budget(halfway).spentMeters, budget(halfway).traveledMeters], [3, 1.5]);
  assert.ok(attack(halfway).warning);
  const reached = move(halfway, 1.5);
  assert.equal(budget(reached).included.parentCast, spring.resolutionId);
  assert.equal(attack(reached).label, '跳跃攻击 · 整轮内近战');
  assert.equal(attack(reached).kind, 'includedAttack');
  const rebound = structuredClone(reached);
  rebound.preferences.worldV2.scenes[0].tokens[2].actorId = 'ally';
  assert.ok(attack(rebound).warning);
  assert.equal(budget(rebound).included.parentCast, undefined);
  assert.ok(inspectTurnAction(reached, 't-hero', 'standard', ctx).warning);
  assert.throws(() => applySceneWeapon(reached, { ...sword, targetTokenId: 't-ally' }, context),
    { code: 'action_budget_insufficient' });
  const hit = applySceneWeapon(reached, sword, context);
  assert.deepEqual(hit.resolution.turnAction.slots, ['includedAttack']);
  assert.equal(usage(hit.state).includedAttack, 1);
  assert.ok(attack(hit.state).warning);
  const undone = applySceneWeapon(hit.state, { ...sword, action: 'undo' }, context).state;
  assert.equal(attack(undone).kind, 'includedAttack');
  assert.equal(budget(undone).remainingMeters, 3);
  const end = move(hit.state, -1.5);
  assert.equal(budget(end).remainingMeters, 0);
  assert.throws(() => move(end, -1.5), { code: 'movement_budget_exceeded' });
});

test('Cautious Withdrawal includes two moves but no attack, and undo restores the original actions', () => {
  const { state, move, context } = movementFixture();
  const active = cast(state, retreat);
  assert.deepEqual(active.resolution.turnAction.slots, ['standard', 'move']);
  assert.equal(budget(active.state).remainingMeters, 18);
  const moved = move(active.state, 3);
  assert.equal(budget(moved).remainingMeters, 12);
  assert.throws(() => applySceneWeapon(moved, sword, context), { code: 'action_budget_insufficient' });
  const undone = cast(active.state, { ...retreat, action: 'undo' }).state;
  assert.equal(budget(undone).included, undefined);
  assert.deepEqual([budget(undone).standard, budget(undone).move], [1, 1]);
});

test('only the activating token gets the included move during that turn, and old travel cannot unlock a strike', () => {
  const { state } = movementFixture();
  const token = state.preferences.worldV2.scenes[0].tokens[0];
  token.movement = { turnKey: budget(state).turnKey, spentMeters: 3, traveledMeters: 3 };
  const ready = cast(state, { ...spring, forceTurnAction: true }).state;
  assert.equal(budget(ready).includedAttack, 0);
  for (const change of [
    ({ combat }) => combat.turnIndex++,
    ({ combat }) => { combat.round++; combat.combatants[0].actionUsage.round++; },
    ({ combat }) => { combat.id = 'different'; },
    ({ world, scene }) => { world.activeSceneId = scene.id = 'different'; },
    ({ fx }) => { fx.enabled = false; },
    ({ fx }) => { fx.source.authoritativeAction = false; },
    ({ fx }) => { fx.source.pool.tokenId = 'copy'; },
    ({ fx }) => { fx.source.pool.remaining = 0; },
  ]) {
    const copy = structuredClone(ready);
    const { worldV2: world, combatSystem: { combat } } = copy.preferences;
    change({ world, combat, scene: world.scenes[0], fx: actor(copy).effects[0] });
    assert.equal(budget(copy).included, undefined);
  }
});

test('Watchful Eye and Mounted Combat designate a token without spending an action up front', () => {
  const state = fixture(['chm-feat-骑乘战斗', 'chm-trait-警戒之眼']);
  state.preferences.combatSystem.combat.combatants[2].initiative = 10;
  for (const [id, target] of [['watch', 't-enemy'], ['ride', 't-ally']]) {
    const use = ability(id, [target]);
    assert.equal(previewAbilityCast(state, use, ctx).turnKind, 'free');
    const result = cast(state, use);
    assert.equal(result.resolution.turnAction, undefined);
    assert.equal(usage(result.state), undefined);
    assert.ok(actor(result.state).effects.some(fx => fx.source.actionId === use.actionId));
  }
});
