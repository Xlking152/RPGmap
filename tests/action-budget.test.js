import test from 'node:test';
import assert from 'node:assert/strict';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { normalizePf1eSystem } from '../src/rulesets/pf1e/actor.js';
import { infiniteHorrorRuleset as horror } from '../src/rulesets/infinite-horror/index.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';
import { normalizeCombatState, nextTurn } from '../src/combat/model.js';
import {
  actionBudget, inspectTurnAction, spendTurnAction, refundTurnAction,
} from '../src/combat/action-budget.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { createMovementHistory } from '../src/movement/history.js';
import { movementRouteBands } from '../src/movement/distance.js';
import { projectStateForAudience } from '../src/vision/audience.js';
import { applyWorldOperations, applyWorldOperationPatch, createWorldOperationPatch } from '../src/world/operations.js';

const id = 'hero', options = { ruleset: pf };
const combatOf = state => state.preferences.combatSystem.combat;
const worldOf = state => state.preferences.worldV2;
const sceneOf = state => worldOf(state).scenes[0];
const tokenOf = state => sceneOf(state).tokens[1];
const actorOf = state => worldOf(state).actors[0];
const budget = state => actionBudget(state, id, options);
const spend = (state, kind, force = false) => spendTurnAction(state, id, kind, { ...options, force });
const insufficient = { code: 'action_budget_insufficient' };

function fixture({ round = 2, turn = 1, speedFeet = 30, cap = null, difficult = false, ruleset = pf } = {}) {
  const actor = { id: 'actor', name: '冒险者', type: 'pc', effects: [],
    system: normalizePf1eSystem({ combat: { speedFeet } }) };
  const tokens = ['first', id, 'last'].map((key, index) => ({
    id: key, actorId: actor.id, actorLink: true, placement: 'map', x: 10, y: 10 + index * 5,
    movement: { mode: 'walk', turnKey: null, spentMeters: 0 }, effects: [],
  }));
  const scene = { id: 'arena', tokens, settings: { movementBudgetMetersPerTurn: cap },
    sceneEvents: [], featureStates: {}, mapPackage: { id: 'map', version: '1' } };
  const world = { schemaVersion: 4, id: 'world', actors: [actor], activeSceneId: scene.id,
    ruleset: { id: pf.id, version: pf.version }, scenes: [scene], settings: {}, statusDefinitions: [...pf.statuses.definitions] };
  const combat = { id: 'encounter', state: 'active', round, turnIndex: turn,
    combatants: tokens.map(t => ({ id: 'c-' + t.id, tokenId: t.id, actorId: t.actorId })) };
  const state = { preferences: { worldV2: world, combatSystem: normalizeCombatState({ combat }) } };
  const map = { id: 'map', version: '1', width: 100, height: 100, metersPerUnit: 1,
    roadBuffers: [], floodRules: {}, navigation: { bridgeFeatureIds: [] }, liquidBodies: [], features: [],
    difficultTerrainZones: difficult ? [{ id: 'mud', polygon: [[3, 3], [50, 3], [50, 50], [3, 50]] }] : [],
  };
  const validate = createMovementAuthority(() => map);
  const ctx = { ruleset, mapPackage: map, source: { role: 'gm' }, movementHistory: createMovementHistory(),
    validateTokenMovePath: input => validate({ ...input, ruleset }) };
  return { state, ctx };
}

function preview({ state, ctx }, meters, extra) {
  const token = tokenOf(state);
  const end = { x: token.x + meters, y: token.y };
  return ctx.validateTokenMovePath({ state, scene: sceneOf(state), token, origin: token, waypoints: [end],
    includeSegments: true, ...extra });
}

function move(value, meters) {
  const { state, ctx } = value;
  const { x, y } = tokenOf(state);
  const moved = applyWorldOperations(state, [{ type: 'token.movePath', payload: {
    sceneId: 'arena', tokenId: id, tokenIds: [id], expectedOrigins: { [id]: { x, y } },
    waypoints: [{ x: x + meters, y }],
  } }], ctx);
  ctx.movementHistory.commit(state, moved, ctx.source);
  value.state = moved.state;
  return moved.results[0].moveId;
}

test('only participating actors under a registered action policy spend actions', () => {
  const { state } = fixture();
  for (const ruleset of [undefined, horror, minimalRuleset]) {
    const other = structuredClone(state);
    if (ruleset) worldOf(other).ruleset = { id: ruleset.id, version: ruleset.version };
    assert.equal(actionBudget(other, id, { ruleset }), null);
    assert.equal(spendTurnAction(other, id, 'full', { ruleset }), null);
    assert.equal(spendTurnAction(other, id, 'opportunity', { ruleset }), null);
    assert.equal(combatOf(other).combatants[1].actionUsage, undefined);
  }
  assert.equal(spend(state, 'free'), null);
  assert.equal(actionBudget(state, 'absent', options), null);
  combatOf(state).combatants.splice(1, 1);
  assert.equal(spend(state, 'full'), null);
  combatOf(state).state = 'setup';
  assert.equal(actionBudget(state, 'first', options), null);
  state.preferences.combatSystem.combat = null;
  assert.equal(spend(state, 'swift'), null);
});

test('movement may spend the standard slot, forced overruns retain separate receipts and exact refunds', () => {
  const { state } = fixture();
  const original = structuredClone(state);
  const full = inspectTurnAction(state, id, 'full', options);
  assert.deepEqual(full.slots, ['standard', 'move']);
  assert.deepEqual(state, original);
  const moveAction = spend(state, 'move');
  const second = spend(state, 'move');
  assert.deepEqual(moveAction.slots, ['move']);
  assert.deepEqual(second.slots, ['standard']);
  const exhausted = structuredClone(state);
  assert.ok(inspectTurnAction(state, id, 'standard', options).warning);
  assert.throws(() => spend(state, 'standard'), insufficient);
  assert.deepEqual(state, exhausted);
  const override = spend(state, 'full', true);
  assert.ok(override.forced && override.warning);
  assert.deepEqual(combatOf(state).combatants[1].actionUsage, { round: 2, move: 2, standard: 2, swift: 0, reaction: 0 });
  assert.ok(refundTurnAction(state, override));
  assert.deepEqual(state, exhausted);
  assert.ok(refundTurnAction(state, second));
  assert.deepEqual([budget(state).standard, budget(state).move], [1, 0]);
  assert.ok(refundTurnAction(state, moveAction));
  assert.deepEqual(state, original);
  assert.equal(refundTurnAction(state, moveAction), false);
  assert.throws(() => spend(state, 'fake'), { code: 'action_kind_invalid' });
});

test('world patches and normalization retain usage without leaking charges into another combat or round', () => {
  const { state } = fixture();
  const initial = structuredClone(state);
  const receipt = spend(state, 'full');
  const patch = createWorldOperationPatch(initial, state);
  const saved = applyWorldOperationPatch(initial, patch, { project: false });
  saved.preferences.combatSystem = normalizeCombatState(saved.preferences.combatSystem);
  assert.equal(budget(saved).standard, 0);
  assert.equal(budget(saved).move, 0);
  assert.equal(refundTurnAction(saved, { ...receipt, combatId: 'other' }), false);
  nextTurn(combatOf(saved));
  assert.equal(budget(saved).standard, 0);
  nextTurn(combatOf(saved));
  assert.equal(budget(saved).standard, 1);
  spend(saved, 'full');
  assert.equal(refundTurnAction(saved, receipt), false);
  assert.equal(budget(saved).move, 0);
});

test('on-turn immediate and swift actions compete for one slot, optional conversion is swift only', () => {
  const { state } = fixture();
  const now = spend(state, 'reaction');
  assert.deepEqual(now.slots, ['swift']);
  assert.throws(() => spend(state, 'swift'), insufficient);
  assert.throws(() => spend(state, 'reaction'), insufficient);
  assert.ok(refundTurnAction(state, now));
  spend(state, 'swift');
  assert.throws(() => spend(state, 'swift'), insufficient);
  worldOf(state).settings.swiftConversion = true;
  assert.equal(budget(state).swiftConversion, true);
  assert.throws(() => spend(state, 'reaction'), insufficient);
  const converted = spend(state, 'swift');
  assert.deepEqual(converted.slots, ['standard']);
  assert.equal(budget(state).swiftConversion, false);
  assert.throws(() => spend(state, 'swift'), insufficient);
  assert.equal(budget(state).standard, 0);
  assert.ok(refundTurnAction(state, converted));
  assert.equal(budget(state).standard, 1);
  assert.equal(budget(state).swift, 0);
});

test('opportunity attacks spend an independent per-token count and refund in the original round only', () => {
  const { state } = fixture();
  spend(state, 'full');
  spend(state, 'swift');
  nextTurn(combatOf(state));
  spend(state, 'reaction');
  const before = structuredClone(state);
  assert.equal(budget(state).opportunityMax, 1);
  assert.equal(budget(state).opportunity, 1);
  const receipt = spend(state, 'opportunity');
  assert.equal(receipt.label, '借机攻击');
  assert.deepEqual(receipt.slots, ['opportunity']);
  assert.equal(budget(state).opportunity, 0);
  assert.equal(actionBudget(state, 'first', options).opportunity, 1);
  assert.throws(() => spend(state, 'opportunity'), insufficient);
  const forced = spend(state, 'opportunity', true);
  assert.ok(forced.forced && forced.warning.includes('借机攻击'));
  state.preferences.combatSystem = normalizeCombatState(state.preferences.combatSystem);
  assert.equal(combatOf(state).combatants[1].actionUsage.opportunity, 2);
  assert.ok(refundTurnAction(state, forced));
  assert.equal(budget(state).opportunity, 0);
  assert.ok(refundTurnAction(state, receipt));
  assert.deepEqual(state, before);
  const old = spend(state, 'opportunity');
  nextTurn(combatOf(state));
  assert.equal(budget(state).opportunity, 1);
  assert.equal(budget(state).reactionReserved, true);
  spend(state, 'opportunity');
  assert.equal(refundTurnAction(state, old), false);
  assert.equal(budget(state).opportunity, 0);
});

test('opportunity previews report available uses before payment, without changing other action shapes', () => {
  const { state } = fixture();
  const actor = actorOf(state);
  actor.system.attributes.dex = 16;
  actor.system.features.push({ id: 'chm-feat-战斗反射', name: '战斗反射', enabled: true });
  const inspect = kind => inspectTurnAction(state, id, kind, options);
  const counts = () => {
    const { remaining, limit } = inspect('opportunity');
    return [remaining, limit];
  };
  assert.deepEqual(counts(), [4, 4]);
  const receipt = spend(state, 'opportunity');
  assert.deepEqual([receipt.remaining, receipt.limit], [4, 4]);
  assert.deepEqual(counts(), [3, 4]);
  actor.system.attributes.dex = 8;
  assert.deepEqual(counts(), [0, 1]);
  assert.ok(refundTurnAction(state, receipt));
  assert.deepEqual(counts(), [1, 1]);
  for (const kind of ['standard', 'move', 'full', 'swift', 'reaction']) {
    const preview = inspect(kind);
    assert.ok(!('remaining' in preview) && !('limit' in preview));
  }
  const actionBudget = { ...pf.combat.actionBudget, opportunity: undefined };
  const ruleset = { ...pf, combat: { ...pf.combat, actionBudget } };
  const preview = inspectTurnAction(state, id, 'opportunity', { ruleset });
  assert.ok(!('remaining' in preview) && !('limit' in preview));
});

test('Combat Reflexes uses live Dexterity, permits flat-footed opportunities and leaves immediate actions blocked', () => {
  const { state } = fixture({ round: 1, turn: 0 });
  const actor = actorOf(state);
  actor.system.attributes.dex = 16;
  const feat = { id: 'chm-feat-战斗反射', name: '战斗反射', enabled: false };
  actor.system.features.push({ id: 'custom', name: '战斗反射' }, feat);
  assert.equal(budget(state).opportunityMax, 1);
  assert.equal(budget(state).opportunity, 0);
  assert.match(inspectTurnAction(state, id, 'opportunity', options).warning, /措手不及/);
  assert.throws(() => spend(state, 'opportunity'), insufficient);
  feat.enabled = true;
  assert.equal(budget(state).opportunityMax, 4);
  assert.equal(budget(state).reaction, 0);
  const receipt = spend(state, 'opportunity');
  assert.equal(budget(state).opportunity, 3);
  nextTurn(combatOf(state));
  assert.equal(budget(state).opportunity, 3);
  assert.deepEqual([budget(state).swift, budget(state).move, budget(state).standard], [1, 1, 1]);
  actor.effects.push({ id: 'snared', definitionId: 'pf1e-entangled', enabled: true });
  assert.equal(budget(state).opportunityMax, 2);
  assert.equal(budget(state).opportunity, 1);
  actor.system.attributes.dex = 8;
  assert.equal(budget(state).opportunityMax, 1);
  assert.throws(() => spend(state, 'opportunity'), insufficient);
  assert.ok(refundTurnAction(state, receipt));
  assert.equal(budget(state).opportunity, 1);
  assert.equal(combatOf(state).combatants[1].actionUsage, undefined);
});

test('grappled, total defense and incapacitation still restrict opportunities with Combat Reflexes', () => {
  const { state } = fixture();
  const actor = actorOf(state);
  actor.system.features.push({ id: 'chm-feat-战斗反射', name: '战斗反射', enabled: true });
  actor.effects.push({ id: 'grab', definitionId: 'pf1e-grappled', enabled: true });
  assert.match(inspectTurnAction(state, id, 'opportunity', options).warning, /受擒/);
  actor.effects = [{ id: 'guard', definitionId: 'pf1e-power-defense', enabled: true,
    source: { actionId: 'pf1e-power-defense', effectChoice: 'total' } }];
  worldOf(state).statusDefinitions.push({ id: 'pf1e-power-defense', name: '防御姿态', scopes: ['actor'] });
  assert.match(inspectTurnAction(state, id, 'opportunity', options).warning, /全防御/);
  actor.system.features.push({ id: 'chm-feat-白鹤弹腿', name: '白鹤弹腿', enabled: true });
  assert.equal(budget(state).opportunity, 1);
  actor.effects.push({ id: 'stun', definitionId: 'pf1e-stunned', enabled: true });
  assert.equal(budget(state).opportunity, 0);
  assert.throws(() => spend(state, 'opportunity'), insufficient);
});

test('off-turn reservation lasts through the next own turn, even across the round boundary or a reload', () => {
  const { state } = fixture({ turn: 0 });
  worldOf(state).settings.swiftConversion = true;
  const first = spend(state, 'reaction');
  assert.equal(first.reactionRound, 2);
  assert.throws(() => spend(state, 'reaction'), insufficient);
  nextTurn(combatOf(state));
  assert.equal(budget(state).swiftConversion, false);
  assert.equal(budget(state).reactionReserved, true);
  assert.throws(() => spend(state, 'swift'), insufficient);
  assert.throws(() => spend(state, 'reaction'), insufficient);
  nextTurn(combatOf(state));
  assert.equal(budget(state).reaction, 1);
  const next = spend(state, 'reaction');
  assert.equal(next.reactionRound, 3);
  assert.equal(refundTurnAction(state, first), false);
  nextTurn(combatOf(state));
  state.preferences.combatSystem = normalizeCombatState(structuredClone(state.preferences.combatSystem));
  assert.equal(budget(state).round, 3);
  assert.equal(budget(state).reaction, 0);
  nextTurn(combatOf(state));
  assert.throws(() => spend(state, 'swift'), insufficient);
  const copy = structuredClone(state);
  assert.ok(refundTurnAction(copy, next));
  assert.equal(budget(copy).swift, 1);
  nextTurn(combatOf(state));
  assert.equal(budget(state).reaction, 1);
});

test('first turn and explicit flat-footed status preclude immediate actions, including the uncanny dodge exception', () => {
  const { state } = fixture({ round: 1, turn: 0 });
  assert.equal(budget(state).flatFooted, true);
  assert.throws(() => spend(state, 'reaction'), insufficient);
  nextTurn(combatOf(state));
  assert.equal(budget(state).reaction, 1);
  actorOf(state).effects.push({ id: 'flat', definitionId: 'pf1e-flat-footed', enabled: true });
  assert.equal(budget(state).reaction, 0);
  assert.match(inspectTurnAction(state, id, 'reaction', options).warning, /措手不及/);
  actorOf(state).system.features.push({ id: 'bbn-uncanny-dodge', name: '直觉闪避', enabled: true });
  assert.equal(budget(state).reaction, 1);
  assert.equal(budget(state).opportunity, 1);
  actorOf(state).effects.push({ id: 'stun', definitionId: 'pf1e-stunned', enabled: true });
  assert.equal(budget(state).remainingMeters, 0);
  assert.equal(budget(state).canAct, false);
  assert.throws(() => spend(state, 'reaction'), insufficient);
});

test('a hidden turn reveals only whether a controlled token has acted and preserves off-turn reservations', () => {
  const { state, ctx } = fixture({ round: 1, turn: 2 });
  const scene = sceneOf(state);
  const actor = actorOf(state);
  actor.partyId = 'team';
  for (const other of [scene.tokens[0], scene.tokens[2]]) {
    other.actorId = 'actor-' + other.id;
    combatOf(state).combatants.find(c => c.tokenId === other.id).actorId = other.actorId;
    worldOf(state).actors.push({ ...structuredClone(actor), id: other.actorId });
    other.visibility = { mode: 'public', userIds: [] };
  }
  const controlled = tokenOf(state);
  controlled.vision = { enabled: true };
  const project = () => {
    const view = projectStateForAudience(state, {
      role: 'player', userId: 'owner', user: { ownership: { actor: 'owner' } }, visionSourceTokenId: id,
      ruleset: pf, mapPackage: ctx.mapPackage, mapMetrics: { metersPerUnit: 1 },
    });
    view.preferences.combatSystem = normalizeCombatState(view.preferences.combatSystem);
    return view;
  };
  scene.tokens[2].visibility.mode = 'gm';
  combatOf(state).turnOrigin = { x: 88, y: 72, elevationMeters: 2 };
  const before = project();
  assert.equal(combatOf(before).turnHidden, true);
  assert.equal(combatOf(before).turnIndex, 0);
  assert.equal(combatOf(before).turnOrigin, null);
  assert.doesNotMatch(JSON.stringify(combatOf(before)), /last/);
  assert.equal(combatOf(before).combatants.find(c => c.tokenId === id).turnEnded, true);
  assert.equal(combatOf(before).combatants.find(c => c.tokenId === 'first').turnEnded, undefined);
  assert.equal(budget(before).flatFooted, false);
  assert.equal(budget(before).reactionRound, 2);
  const reserved = spend(state, 'reaction');
  scene.tokens[0].visibility.mode = 'gm';
  const after = project();
  assert.equal(combatOf(after).combatants[0].tokenId, id);
  assert.equal(budget(after).reactionReserved, true);
  assert.equal(budget(after).reaction, 0);
  assert.ok(refundTurnAction(state, reserved));
  assert.equal(combatOf(state).combatants[1].turnEnded, undefined);
  combatOf(state).turnIndex = 0;
  const waiting = project();
  assert.equal(combatOf(waiting).combatants[0].turnEnded, false);
  assert.equal(budget(waiting).flatFooted, true);
  assert.equal(budget(waiting).reactionRound, 1);
});

test('walking uses derived speed, then the standard action, and respects the scene cap in preview and commit', () => {
  const value = fixture({ cap: 13 });
  assert.equal(budget(value.state).speedMeters, 9);
  assert.equal(budget(value.state).remainingMeters, 13);
  const route = preview(value, 15);
  assert.equal(route.code, 'movement_budget_exceeded');
  assert.deepEqual(movementRouteBands([{ x: 10, y: 15 }, { x: 25, y: 15 }], route).bands.map(b => b.kind),
    ['normal', 'extended', 'blocked']);
  move(value, 4);
  const once = budget(value.state);
  assert.deepEqual([once.move, once.standard, once.spentMeters, once.remainingMeters], [0, 1, 4, 9]);
  assert.throws(() => spend(value.state, 'full'), insufficient);
  const used = spend(value.state, 'standard');
  assert.equal(budget(value.state).remainingMeters, 5);
  assert.equal(preview(value, 5.1).code, 'movement_budget_exceeded');
  assert.throws(() => move(value, 5.1), { code: 'movement_budget_exceeded' });
  assert.equal(preview(value, 5).valid, true);
  assert.ok(refundTurnAction(value.state, used));
  move(value, 9);
  assert.deepEqual([budget(value.state).standard, budget(value.state).remainingMeters], [0, 0]);
  nextTurn(combatOf(value.state));
  assert.equal(budget(value.state).spentMeters, 13);
  nextTurn(combatOf(value.state));
  assert.equal(budget(value.state).spentMeters, 0);
  actorOf(value.state).effects.push({ id: 'fast', definitionId: 'pf1e-haste', enabled: true });
  sceneOf(value.state).settings.movementBudgetMetersPerTurn = null;
  assert.equal(budget(value.state).speedMeters, 18);
  assert.equal(preview(value, 10).budgetMeters, 36);
});

const haste = () => ({ id: 'fast', definitionId: 'pf1e-haste', enabled: true });

const withIncluded = includedMovement => ({ ...pf, combat: { ...pf.combat,
  actionBudget: { ...pf.combat.actionBudget, includedMovement } } });

test('an optional full action may include movement, subject to live speed, terrain, turn usage and the scene cap', () => {
  let calls = 0;
  const ruleset = withIncluded(({ effects, scene, token, combat, spentMeters, usage }) => {
    calls++;
    assert.deepEqual([scene.id, token.id, combat.id, usage.round], ['arena', id, 'encounter', 2]);
    assert.ok(usage.standard && usage.move);
    if (spentMeters > 4.5) assert.ok(effects.some(e => e.definitionId === 'pf1e-haste'));
    return { speeds: 1 };
  });
  const value = fixture({ ruleset });
  const read = () => actionBudget(value.state, id, value.ctx);
  spendTurnAction(value.state, id, 'standard', value.ctx);
  assert.equal(read().included, undefined);
  assert.equal(calls, 0);
  spendTurnAction(value.state, id, 'move', value.ctx);
  const start = read();
  assert.deepEqual([start.remainingMeters, start.fiveFootStep, start.standard, start.move], [9, false, 0, 0]);
  move(value, 1);
  assert.equal(tokenOf(value.state).movement.fiveFootStep, false);
  move(value, 3.5);
  actorOf(value.state).effects.push(haste());
  assert.equal(read().remainingMeters, 9);
  assert.equal(preview(value, 9.1).code, 'movement_budget_exceeded');
  move(value, 9);
  assert.equal(read().remainingMeters, 0);
  assert.throws(() => spendTurnAction(value.state, id, 'standard', { ruleset, meleeTargetId: 'last' }), insufficient);
  const rough = fixture({ ruleset: withIncluded(() => ({ speeds: 2 })), difficult: true, cap: 13 });
  spendTurnAction(rough.state, id, 'full', rough.ctx);
  assert.equal(preview(rough, 6.6).code, 'movement_budget_exceeded');
  move(rough, 6.5);
  assert.equal(actionBudget(rough.state, id, rough.ctx).remainingMeters, 0);
  const plain = fixture({ ruleset: withIncluded(() => null) });
  spendTurnAction(plain.state, id, 'full', plain.ctx);
  assert.equal(actionBudget(plain.state, id, plain.ctx).remainingMeters, 1.5);
});

test('only the matching single melee strike can use a full action follow-up, once per round and with exact undo', () => {
  const ruleset = withIncluded(({ traveledMeters }) => ({ speeds: 2,
    ...(traveledMeters >= 3 && { attackTargetId: 'last', label: '冲刺一击' }) }));
  const value = fixture({ ruleset, difficult: true });
  const target = { ruleset, meleeTargetId: 'last' };
  const act = (kind, ctx = target) => spendTurnAction(value.state, id, kind, ctx);
  act('full');
  assert.throws(() => act('standard'), insufficient);
  move(value, 1.5);
  const partial = actionBudget(value.state, id, target);
  assert.deepEqual([partial.spentMeters, partial.traveledMeters], [3, 1.5]);
  assert.throws(() => act('standard'), insufficient);
  const moveId = move(value, 1.5);
  assert.equal(actionBudget(value.state, id, target).included.attackTargetId, 'last');
  value.state = applyWorldOperations(value.state, [{ type: 'token.undoMove',
    payload: { sceneId: 'arena', tokenId: id, moveId } }], value.ctx).state;
  assert.throws(() => act('standard'), insufficient);
  move(value, 1.5);
  assert.equal(actionBudget(value.state, id, target).included.attackTargetId, 'last');
  assert.throws(() => act('standard', { ruleset }), insufficient);
  assert.throws(() => act('standard', { ruleset, meleeTargetId: 'first' }), insufficient);
  assert.throws(() => act('full'), insufficient);
  assert.throws(() => act('includedAttack'), { code: 'action_kind_invalid' });
  assert.equal(act('opportunity').kind, 'opportunity');
  const before = structuredClone(combatOf(value.state).combatants[1].actionUsage);
  const preview = inspectTurnAction(value.state, id, 'standard', target);
  assert.equal(preview.kind, 'includedAttack');
  assert.equal(preview.label, '冲刺一击');
  assert.deepEqual(preview.slots, ['includedAttack']);
  const receipt = act('standard');
  assert.deepEqual(receipt, preview);
  value.state.preferences.combatSystem = normalizeCombatState(value.state.preferences.combatSystem);
  assert.deepEqual(combatOf(value.state).combatants[1].actionUsage, { ...before, includedAttack: 1 });
  assert.throws(() => act('standard'), insufficient);
  assert.ok(refundTurnAction(value.state, receipt));
  assert.deepEqual(combatOf(value.state).combatants[1].actionUsage, before);
  const prior = act('standard');
  nextTurn(combatOf(value.state));
  assert.equal(actionBudget(value.state, id, target).traveledMeters, 3);
  nextTurn(combatOf(value.state));
  assert.equal(actionBudget(value.state, id, target).traveledMeters, 0);
  assert.equal(inspectTurnAction(value.state, id, 'standard', target).kind, 'standard');
  act('full');
  assert.throws(() => act('standard'), insufficient);
  assert.throws(()=>move(value,3),{code:'combat_turn_locked'});
  combatOf(value.state).turnIndex=combatOf(value.state).combatants.findIndex(t=>t.tokenId===id);
  move(value, 3);
  assert.equal(act('standard').kind, 'includedAttack');
  assert.equal(refundTurnAction(value.state, prior), false);
  assert.throws(() => act('standard'), insufficient);
});

test('after an ability takes the move action, walking may spend standard and only its remaining travel', () => {
  const value = fixture();
  spend(value.state, 'move');
  assert.equal(budget(value.state).remainingMeters, 9);
  assert.equal(budget(value.state).standard, 1);
  assert.equal(preview(value, 9.1).code, 'movement_budget_exceeded');
  move(value, 3);
  assert.equal(budget(value.state).remainingMeters, 6);
  for (const kind of ['standard', 'move', 'full']) assert.throws(() => spend(value.state, kind), insufficient);
  move(value, 6);
  assert.equal(budget(value.state).remainingMeters, 0);
  assert.equal(preview(value, 0.1).code, 'movement_budget_exceeded');
});

test('travel into the second move consumes both actions but the unused distance remains walkable', () => {
  const value = fixture();
  move(value, 11);
  assert.equal(budget(value.state).remainingMeters, 7);
  for (const kind of ['standard', 'move', 'full']) assert.throws(() => spend(value.state, kind), insufficient);
  assert.equal(preview(value, 7.1).code, 'movement_budget_exceeded');
  move(value, 7);
  assert.equal(budget(value.state).remainingMeters, 0);
  assert.equal(preview(value, 0.1).code, 'movement_budget_exceeded');
});

test('gaining haste after crossing the first speed cannot recover the standard action', () => {
  const value = fixture();
  move(value, 11);
  assert.equal(budget(value.state).standard, 0);
  actorOf(value.state).effects.push(haste());
  const fast = budget(value.state);
  assert.deepEqual([fast.speedMeters, fast.spentMeters, fast.standard, fast.remainingMeters], [18, 11, 0, 14]);
  assert.throws(() => spend(value.state, 'standard'), insufficient);
  assert.equal(preview(value, 14.1).code, 'movement_budget_exceeded');
  const route = movementRouteBands([{ x: 21, y: 15 }, { x: 36, y: 15 }], preview(value, 15));
  assert.deepEqual(route.bands.map(b => b.kind), ['extended', 'blocked']);
  move(value, 14);
  assert.equal(budget(value.state).remainingMeters, 0);
  nextTurn(combatOf(value.state));
  assert.equal(budget(value.state).standard, 0);
  nextTurn(combatOf(value.state));
  assert.equal(budget(value.state).standard, 1);
  assert.equal(budget(value.state).remainingMeters, 36);
  assert.throws(()=>move(value,3),{code:'combat_turn_locked'});
  combatOf(value.state).turnIndex=combatOf(value.state).combatants.findIndex(t=>t.tokenId===id);
  move(value, 3);
  assert.equal(budget(value.state).standard, 1);
  assert.equal(budget(value.state).remainingMeters, 33);
});

test('losing haste preserves a free standard action and only rescales the unspent distance', () => {
  const value = fixture();
  actorOf(value.state).effects.push(haste());
  move(value, 12);
  actorOf(value.state).effects = [];
  assert.equal(budget(value.state).speedMeters, 9);
  assert.equal(budget(value.state).remainingMeters, 12);
  const paid = spend(value.state, 'standard');
  assert.equal(paid.forced, false);
  assert.equal(budget(value.state).remainingMeters, 3);
  assert.throws(() => move(value, 3.1), { code: 'movement_budget_exceeded' });
  move(value, 3);
  assert.equal(budget(value.state).remainingMeters, 0);
  assert.ok(refundTurnAction(value.state, paid));
  assert.equal(budget(value.state).remainingMeters, 9);
  assert.equal(budget(value.state).standard, 1);
  move(value, 0.5);
  assert.equal(budget(value.state).standard, 0);
});

test('mixed speeds preserve the action boundary in previews, saves and undo, subject to the scene limit', () => {
  const value = fixture({ cap: 18 });
  move(value, 4.5);
  actorOf(value.state).effects.push(haste());
  const before = structuredClone(value.state);
  const route = movementRouteBands([{ x: 14.5, y: 15 }, { x: 30, y: 15 }], preview(value, 15.5));
  assert.deepEqual(route.bands.map(b => [b.kind, b.points.at(-1).x]),
    [['normal', 23.5], ['extended', 28], ['blocked', 30]]);
  assert.equal(route.remaining, 13.5);
  const moveId = move(value, 9.5);
  const saved = applyWorldOperationPatch(before, createWorldOperationPatch(before, value.state), { project: false });
  assert.equal(budget(saved).standard, 0);
  assert.equal(budget(saved).remainingMeters, 4);
  value.state = applyWorldOperations(value.state, [{ type: 'token.undoMove',
    payload: { sceneId: 'arena', tokenId: id, moveId } }], value.ctx).state;
  assert.deepEqual(tokenOf(value.state).movement, tokenOf(before).movement);
  assert.equal(budget(value.state).standard, 1);
  move(value, 9);
  assert.equal(budget(value.state).standard, 1);
  actorOf(value.state).effects = [];
  move(value, 0.5);
  assert.equal(budget(value.state).standard, 0);
});

test('a five-foot step remains free after a speed change until further walking uses its original pace', () => {
  const value = fixture();
  move(value, 1.5);
  actorOf(value.state).effects.push(haste());
  assert.equal(budget(value.state).stepped, true);
  const full = spend(value.state, 'full');
  assert.equal(budget(value.state).remainingMeters, 0);
  assert.ok(refundTurnAction(value.state, full));
  move(value, 15);
  assert.equal(budget(value.state).standard, 1);
  move(value, 0.5);
  assert.equal(budget(value.state).standard, 0);
});

test('older distance-only receipts adopt the current pace until the next voluntary movement records it', () => {
  const value = fixture();
  const token = tokenOf(value.state);
  token.movement = { ...token.movement, turnKey: budget(value.state).turnKey, spentMeters: 4.5 };
  assert.equal(budget(value.state).remainingMeters, 13.5);
  assert.equal(budget(value.state).traveledMeters, 0);
  move(value, 4.5);
  assert.equal(budget(value.state).traveledMeters, 4.5);
  actorOf(value.state).effects.push(haste());
  assert.equal(budget(value.state).remainingMeters, 18);
  assert.equal(budget(value.state).standard, 1);
  move(value, 1);
  assert.equal(budget(value.state).standard, 0);
});

test('status restrictions agree between movement and action checks for slowed, staggered and nauseated actors', () => {
  for (const condition of ['pf1e-slow', 'pf1e-staggered', 'zero-hp', 'nonlethal']) {
    const value = fixture();
    const actor = actorOf(value.state);
    if (condition === 'zero-hp') actor.system.runtime.health.current = 0;
    else if (condition === 'nonlethal') actor.system.runtime.health.nonlethal = actor.system.runtime.health.current;
    else actor.effects.push({ id: 'limited', definitionId: condition, enabled: true });
    const initial = budget(value.state);
    assert.equal(initial.singleAction, true, condition);
    assert.equal(initial.remainingMeters, initial.speedMeters);
    assert.equal(preview(value, 1).budgetMeters, initial.remainingMeters);
    assert.throws(() => spend(value.state, 'full'), insufficient);
    const used = spend(value.state, 'standard');
    assert.throws(() => spend(value.state, 'move'), insufficient);
    assert.ok(refundTurnAction(value.state, used));
    move(value, 2);
    assert.throws(() => spend(value.state, 'standard'), insufficient);
  }
  const sick = fixture();
  actorOf(sick.state).effects.push({ id: 'sick', definitionId: 'pf1e-nauseated', enabled: true });
  assert.equal(preview(sick, 9.1).code, 'movement_budget_exceeded');
  assert.equal(budget(sick.state).move, 1);
  assert.throws(() => spend(sick.state, 'standard'), insufficient);
  assert.throws(() => spend(sick.state, 'reaction'), insufficient);
  assert.deepEqual(spend(sick.state, 'move').slots, ['move']);
  assert.throws(() => spend(sick.state, 'move'), insufficient);
});

test('one clear five-foot step may precede or follow a full action; extra walking becomes ordinary movement', () => {
  const before = fixture();
  move(before, 1.5);
  assert.equal(budget(before.state).stepped, true);
  assert.equal(budget(before.state).move, 1);
  spend(before.state, 'full');
  assert.equal(budget(before.state).remainingMeters, 0);
  assert.throws(() => move(before, 0.1), { code: 'movement_budget_exceeded' });
  const after = fixture();
  spend(after.state, 'full');
  assert.equal(budget(after.state).remainingMeters, 1.5);
  assert.equal(preview(after, 1.6).code, 'movement_budget_exceeded');
  move(after, 0.5);
  assert.equal(preview(after, 0.5).code, 'movement_budget_exceeded');
  const ordinary = fixture();
  move(ordinary, 1);
  move(ordinary, 0.5);
  assert.equal(budget(ordinary.state).move, 0);
  assert.throws(() => spend(ordinary.state, 'full'), insufficient);
});

test('the short step excludes difficult routes, dark scenes, ordinary swimming and speeds of five feet or less', () => {
  const rough = fixture({ difficult: true });
  move(rough, 0.5);
  assert.equal(budget(rough.state).spentMeters, 1);
  assert.equal(budget(rough.state).stepped, false);
  assert.throws(() => spend(rough.state, 'full'), insufficient);
  const dark = fixture();
  sceneOf(dark.state).lighting = { ambientMode: 'dark' };
  for (const value of [dark, fixture({ difficult: true }), fixture({ speedFeet: 5 }), fixture({ cap: 0 })]) {
    spend(value.state, 'full');
    assert.equal(preview(value, 0.5).code, 'movement_budget_exceeded');
    assert.throws(() => move(value, 0.5), { code: 'movement_budget_exceeded' });
  }
  const swim = fixture();
  spend(swim.state, 'full');
  assert.equal(preview(swim, 0.5, { movementMode: 'swim' }).code, 'movement_budget_exceeded');
});

test('undo restores the prior movement receipt without a second charge and GM correction preserves it', () => {
  const value = fixture();
  spend(value.state, 'standard');
  const moveId = move(value, 9);
  assert.equal(budget(value.state).remainingMeters, 0);
  const before = structuredClone(value.state);
  const undone = applyWorldOperations(value.state, [{ type: 'token.undoMove',
    payload: { sceneId: 'arena', tokenId: id, moveId } }], value.ctx).state;
  assert.equal(budget(undone).move, 1);
  assert.equal(budget(undone).standard, 0);
  assert.equal(budget(undone).remainingMeters, 9);
  assert.deepEqual(value.state, before);
  const correction = { type: 'token.reposition', payload: { sceneId: 'arena', tokenId: id, x: 34, y: 10, placement: 'map' } };
  tokenOf(before).locked = true;
  assert.equal(preview({ ...value, state: before }, 1).code, 'token_locked');
  assert.throws(() => applyWorldOperations(before, [correction], { ...value.ctx, source: { role: 'player' } }),
    { code: 'token_reposition_gm_only' });
  const corrected = applyWorldOperations(before, [correction], value.ctx).state;
  assert.equal(tokenOf(corrected).x, 34);
  assert.deepEqual(tokenOf(corrected).movement, tokenOf(before).movement);
  assert.equal(preview(value, 1, { operationType: 'token.forcedMove' }).valid, true);
  combatOf(value.state).state = 'setup';
  assert.equal(preview(value, 45).valid, true);
});

test('B25 mode boundaries, permissions and combat hard limits',()=>{
 const patch=explorationMode=>({type:'scene.settings.patch',payload:{sceneId:'arena',patch:{explorationMode}}});
 for(const [mode,meters,ok] of [['free',18,true],['limited',8.99,true],['limited',9,true],['limited',9.01,false],['limited',0.01,false]]){
   const value=fixture({cap:meters===0.01?0:9});
   combatOf(value.state).state='inactive';
   const {ctx}=value;
   assert.throws(()=>applyWorldOperations(value.state,[patch(mode)],{...ctx,source:{role:'player',userId:'p'}}));
   value.state=applyWorldOperations(value.state,[patch(mode)],ctx).state;
   const before=structuredClone(value.state), v=preview(value,meters);
   console.log({mode,meters,cost:v.costMeters,speed:v.speedMeters,ok:v.valid,code:v.code});
   assert.equal(v.valid,ok);
   if(ok){
     move(value,meters);
     assert(Math.abs(tokenOf(value.state).x-10-meters)<1e-6);
     assert(Math.abs(tokenOf(value.state).movement.spentMeters-meters)<1e-6);
   }else{
     assert.throws(()=>move(value,meters));
     assert.deepEqual(value.state,before);
   }
 }
 const value=fixture();
 sceneOf(value.state).settings.explorationMode='free';
 assert.throws(()=>applyWorldOperations(value.state,[patch('free')],value.ctx),{code:'movement_policy_locked'});
 assert.throws(()=>move(value,18.01));
 move(value,18);
 assert.equal(budget(value.state).remainingMeters,0);
});
test('B25 two members, stop after 6 if combat starts or party locks, stale retry rejected',()=>{
 for(const reason of ['combat','lock']){
 const {state,ctx}=fixture();
 combatOf(state).state='inactive';
 const step=(x,dx)=>({type:'token.movePath',payload:{sceneId:'arena',tokenId:id,tokenIds:[id,'first'],
   expectedOrigins:{hero:{x,y:15},first:{x,y:10}},waypoints:[{x:x+dx,y:15}]}});
 const first=applyWorldOperations(state,[step(10,6)],ctx);
 console.log(JSON.stringify(first.results));
 assert.throws(()=>applyWorldOperations(first.state,[step(10,6)],ctx),{code:'entity_conflict'});
 const next=first.state;
 if(reason==='combat')combatOf(next).state='active';
 else sceneOf(next).settings.partyMovementLocked=true;
 const before=structuredClone(next);
 assert.throws(()=>applyWorldOperations(next,[step(16,12)],reason==='combat'?ctx:{...ctx,source:{role:'player',userId:'p'}}));
 assert.deepEqual(next,before);
 assert.deepEqual(sceneOf(next).tokens.map(t=>t.x),[16,16,10]);
 }
});
