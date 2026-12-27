import assert from 'node:assert/strict';
import test from 'node:test';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { prepareReactions } from '../src/actions/reaction-window.js';
import { listAttackResources } from '../src/actions/attack-temporary-cost.js';
import { spendTurnAction } from '../src/combat/action-budget.js';
import { applyActionResolutionToState as apply, buildActionResolutionData, consumeCasterResourceInState,
  dismissResolution, revertActionResolutionInState as revert } from '../src/actions/resolution.js';

const ctx = { ruleset, source: { role: 'gm' } };
const worldOf = state => state.preferences.worldV2;
const casterOf = state => state.preferences.combatSystem.combat.combatants[0];
const stats = state => worldOf(state).actors.map(a => [a.system.runtime.health.current, a.system.inventory[0].quantity]);

// The ordinary action.cast path has neither a directWeapon flag nor a reaction window.
function attack({ ammo = true, active = true, extra = false } = {}) {
  const actors = ['archer', 'defender', 'other'].map(id => {
    const actor = { ...ruleset.actor.createDefault({ id }), id, name: id, effects: [] };
    actor.system.inventory = [{ id: 'arrows', category: 'ammo', name: '箭', quantity: 6 }];
    actor.system.runtime.health.current = 5;
    return actor;
  });
  const tokens = actors.slice(0, 2).map(({ id }, i) => ({
    id: i ? 'target' : 'source', actorId: id, actorLink: true, placement: 'map', x: 5 + i, y: 5, effects: [],
  }));
  const worldV2 = { id: 'world', ruleset: { id: ruleset.id, version: ruleset.version }, actors,
    activeSceneId: 'arena', scenes: [{ id: 'arena', tokens }], settings: { combatResolutionMode: 'gm-review' },
    statusDefinitions: [...ruleset.statuses.definitions] };
  const combat = { id: 'fight', state: 'active', round: 2, turnIndex: 0,
    combatants: tokens.map(t => ({ tokenId: t.id, actorId: t.actorId })) };
  combat.combatants[0].actionUsage = { round: 2, standard: 1 };
  const original = { preferences: { worldV2, combatSystem: { combat: active ? combat : null } } };
  const action = { ...ruleset.actions.presets.find(a => a.id === 'pf1e-longbow'),
    cost: ammo ? { type: 'ammo', amount: 1, itemId: 'arrows' } : null };
  let temporaryCost;
  if (extra) {
    actors[0].system.runtime.customResources = [{ id: 'focus', name: '隐秘法力', current: 4, max: 4 }];
    const { scope } = listAttackResources(actors[0], ctx).find(row => row.id === 'focus');
    temporaryCost = { resourceId: 'focus', amount: 2, scope };
  }
  const { state, resourceConsumed } = consumeCasterResourceInState(original, {
    ruleset, casterTokenId: 'source', action, temporaryCost,
  });
  const resolution = buildActionResolutionData({
    action, caster: { tokenId: 'source', actorId: 'archer' },
    targets: [{ tokenId: 'target', targetId: 'target', actorId: 'defender', actorLink: true, totalDamage: 3 }],
  }, { resolutionId: 'strike', mode: 'gm-review' });
  resolution.resourceConsumed = resourceConsumed;
  prepareReactions(state, resolution, { ...ctx, force: true });
  assert.equal(resolution.status, 'pending');
  assert.equal(resolution.turnAction?.forced, active || undefined);
  assert.equal(resolution.caster.actorLink, true);
  assert.equal(stats(state)[0][1], ammo ? 5 : 6);
  return { state, resolution };
}

const replaceScene = (tokens, world) => {
  world.activeSceneId = 'other';
  world.scenes.push({ id: 'other', tokens: structuredClone(tokens) });
};
const changes = [replaceScene, t => t.pop(), t => { t[1].actorId = 'other'; }, t => { t[1].actorLink = false; },
  t => { t[0].actorId = 'other'; }, t => { t[0].actorLink = false; }, t => t.shift()];
function rejects({ state, resolution }, change, operation) {
  const world = worldOf(state);
  change(world.scenes[0].tokens, world);
  const before = structuredClone(state);
  assert.throws(() => operation(state, resolution, ctx), { code: 'reaction_target_changed' });
  assert.deepEqual(state, before);
}

test('ordinary GM review refuses a stale target or payer, even without a reaction window or an ammo receipt', () => {
  for (const options of [{}, { ammo: false }, { active: false }]) {
    const pending = attack(options);
    for (const change of [...changes, t => { t[1].placement = 'reserve'; }]) {
      rejects(structuredClone(pending), change, apply);
    }
  }
});

test('undo never heals a replacement target or credits a replacement payer, including a free overrun', () => {
  for (const ammo of [true, false]) {
    const { state, resolution } = attack({ ammo });
    const applied = apply(state, resolution, ctx);
    assert.deepEqual(stats(applied.state), [[5, ammo ? 5 : 6], [2, 6], [5, 6]]);
    for (const change of changes) rejects(structuredClone(applied), change, revert);
    const undone = revert(applied.state, applied.resolution, ctx);
    assert.deepEqual(stats(undone.state), [[5, 6], [5, 6], [5, 6]]);
    assert.equal(casterOf(undone.state).actionUsage.standard, 1);
  }
});

test('dismissing a superseded free action cannot release charges on a new combatant', () => {
  const { state, resolution } = attack({ ammo: false });
  worldOf(state).scenes[0].tokens[0].actorId = casterOf(state).actorId = 'other';
  casterOf(state).actionUsage = { round: 2, standard: 1 };
  const dropped = dismissResolution(state, resolution, ctx);
  assert.equal(dropped.resolution.status, 'dismissed');
  assert.equal(casterOf(dropped.state).actionUsage.standard, 1);
});

test('older receipts without actorLink still protect known actor ids and fall back to the payment link', () => {
  const { state, resolution } = attack();
  delete resolution.caster.actorLink;
  delete resolution.targets[0].actorLink;
  delete resolution.sceneId;
  rejects({ state: structuredClone(state), resolution }, t => { t[0].actorLink = false; }, apply);
  const applied = apply(state, resolution, ctx);
  delete applied.resolution.undoSnapshot.targets[0].actorLink;
  rejects(structuredClone(applied), t => { t[1].actorId = 'other'; }, revert);
  assert.equal(revert(applied.state, applied.resolution, ctx).resolution.status, 'reverted');
});

const confirm = { ruleset, resolvedBy: { role: 'gm' }, allowUnrefunded: true };
const conflict = { code: 'resolution_refund_conflict' };

function pendingWithReaction() {
  const { state, resolution } = attack();
  const paid = consumeCasterResourceInState(state, { ruleset, casterTokenId: 'target',
    action: { cost: { type: 'ammo', amount: 1, itemId: 'arrows' } } });
  const turnAction = spendTurnAction(paid.state, 'target', 'reaction', ctx);
  resolution.reactionWindow = { entries: [
    { tokenId: 'target', actorId: 'defender', actorLink: true, status: 'used', actorName: '隐秘角色',
      resourceConsumed: paid.resourceConsumed, turnAction },
    { tokenId: 'other', status: 'waiting' },
  ] };
  return { state: paid.state, resolution };
}

test('an orphaned paid reaction can be dismissed only with explicit GM confirmation, without charging the replacement', () => {
  for (const change of [t => t.shift(), t => { t[0].actorId = 'other'; }, t => { t[0].actorLink = false; }]) {
    const { state, resolution } = pendingWithReaction();
    change(worldOf(state).scenes[0].tokens);
    const before = structuredClone(state);
    for (const options of [ctx, { ...ctx, allowUnrefunded: 'true' }, { ...confirm, resolvedBy: { role: 'player' } },
      { ...confirm, source: { role: 'player' } }]) {
      assert.throws(() => dismissResolution(state, resolution, options), conflict);
      assert.deepEqual(state, before);
      assert.equal(resolution.reactionWindow.closed, undefined);
    }
    const dropped = dismissResolution(state, resolution, confirm);
    assert.equal(dropped.resolution.status, 'dismissed');
    assert.equal(dropped.resolution.refundIncomplete, true);
    assert.equal(dropped.resolution.resourcesRefunded, false);
    assert.match(dropped.resolution.refundNote, /发起方的弹药.*GM.*其余/);
    assert.doesNotMatch(dropped.resolution.refundNote, /隐秘|archer|defender|arrows/);
    assert.equal(dropped.resolution.reactionWindow.closed, true);
    assert.equal(dropped.resolution.reactionWindow.entries[1].status, 'skipped');
    assert.equal(dropped.state.preferences.combatSystem.combat.combatants[1].actionUsage, undefined);
    assert.deepEqual(stats(dropped.state), [[5, 5], [5, 6], [5, 6]]);
    assert.throws(() => dismissResolution(dropped.state, dropped.resolution, confirm), /已处理/);
  }
});

test('a lost reaction payment still refunds the attacker, and GM confirmation cannot skip refundable costs', () => {
  const { state, resolution } = pendingWithReaction();
  const ok = dismissResolution(state, resolution, confirm);
  assert.equal(ok.resolution.resourcesRefunded, true);
  assert.equal(ok.resolution.refundIncomplete, undefined);
  assert.deepEqual(stats(ok.state), [[5, 6], [5, 6], [5, 6]]);
  worldOf(state).actors[1].system.inventory[0].id = 'replacement';
  assert.throws(() => dismissResolution(state, resolution, ctx), conflict);
  const partial = dismissResolution(state, resolution, { ...ctx, allowUnrefunded: true });
  assert.match(partial.resolution.refundNote, /反应 1 的弹药.*GM/);
  assert.doesNotMatch(partial.resolution.refundNote, /隐秘|replacement|arrows/);
  assert.deepEqual(stats(partial.state), [[5, 6], [5, 5], [5, 6]]);
  assert.equal(casterOf(partial.state).actionUsage.standard, 1);
});

test('cancellation refunds either half of a compound payment when the other pool is gone', () => {
  for (const lost of ['ammo', 'focus']) {
    const { state, resolution } = attack({ extra: true });
    const actor = worldOf(state).actors[0];
    if (lost === 'ammo') actor.system.inventory[0].id = 'different';
    else actor.system.runtime.customResources[0].id = 'different';
    assert.throws(() => dismissResolution(state, resolution, ctx), conflict);
    const partial = dismissResolution(state, resolution, confirm);
    const system = worldOf(partial.state).actors[0].system;
    assert.equal(system.inventory[0].quantity, lost === 'ammo' ? 5 : 6);
    assert.equal(system.runtime.customResources[0].current, lost === 'focus' ? 2 : 4);
    assert.match(partial.resolution.refundNote, lost === 'ammo' ? /发起方的弹药/ : /发起方的临时修正资源/);
    assert.doesNotMatch(partial.resolution.refundNote, /隐秘|different|focus/);
  }
});

test('confirmation never bypasses ruleset checks or conflicts when reverting applied damage', () => {
  const { state, resolution } = attack();
  assert.throws(() => dismissResolution(state, resolution, { ...confirm, ruleset: { id: 'other' } }),
    { code: 'world_ruleset_reload_required' });
  const applied = apply(state, resolution, ctx);
  worldOf(applied.state).scenes[0].tokens.shift();
  assert.throws(() => revert(applied.state, applied.resolution, confirm), { code: 'reaction_target_changed' });
  assert.throws(() => dismissResolution(applied.state, applied.resolution, confirm), /已处理/);
});

test('a spent prepared slot cannot be refunded into a different rest period, even on a confirmed dismissal', () => {
  const { state, resolution } = attack();
  const mage = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'defender' });
  worldOf(state).actors[1] = mage;
  const source = mage.system.spellcasting.sources[0];
  const prep = source.preparedSlots.find(slot => slot.spellId === 'pf1e-shield');
  const paid = consumeCasterResourceInState(state, { ruleset, casterTokenId: 'target',
    action: { id: prep.spellId, cost: { type: 'spellSlot', spellLevel: 1, amount: 1 } },
    casting: { castingSourceId: source.id, period: source.period, preparedSlotId: prep.id } });
  resolution.reactionWindow = { entries: [{ tokenId: 'target', actorId: 'defender', actorLink: true,
    status: 'used', resourceConsumed: { ...paid.resourceConsumed, quickSpell: true } }] };
  const wizard = s => worldOf(s).actors[1].system.spellcasting.sources[0];
  const count = s => wizard(s).spellSlots[1].current;
  assert.equal(count(dismissResolution(paid.state, resolution, confirm).state), 4);
  wizard(paid.state).period++;
  assert.throws(() => dismissResolution(paid.state, resolution, ctx), conflict);
  const result = dismissResolution(paid.state, resolution, confirm);
  assert.match(result.resolution.refundNote, /反应 1 的法术位.*GM/);
  assert.equal(count(result.state), 3);
  assert.equal(worldOf(result.state).actors[0].system.inventory[0].quantity, 6);
});
