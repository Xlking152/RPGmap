import assert from 'node:assert/strict';
import test from 'node:test';
import { applySceneWeapon } from '../src/actions/weapon-attack.js';
import { applyReaction } from '../src/actions/reaction-window.js';
import { applyActionResolutionToState, dismissResolution, revertActionResolutionInState } from '../src/actions/resolution.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { pf1eSpellProfile } from '../src/rulesets/pf1e/spells.js';
import { actionCardHtml, reviewOverrides } from '../src/chat/controller.js';

const ctx = { ruleset, mapPackage: { width: 30, height: 30, metersPerUnit: 1, features: [] }, source: { role: 'gm' } };
const sceneId = 'arena', resolutionId = 'attack', tokenId = 'target';

function pendingAttack(review = false) {
  const actors = ['attacker', 'defender', 'other'].map(id => ({
    ...ruleset.actor.createDefault({ id }), id, name: id, partyId: id, type: 'pc', effects: [],
  }));
  const [attacker, defender] = actors;
  const sword = ruleset.actions.presets.find(a => a.id === 'pf1e-longsword');
  attacker.system.actions = [structuredClone(sword)];
  defender.system.features = [{ id: 'parry', category: 'feat', enabled: true, name: '格挡' }];
  const marker = pf1eSpellProfile('chm-spell-石肤术', {}).marker;
  defender.effects.push({ id: 'ward', definitionId: marker.id, enabled: true,
    source: { resolutionId: 'stone', pool: { kind: 'stone', remaining: 4, initial: 40 } } });
  const tokens = [attacker, defender].map(({ id }, i) => ({
    id: i ? tokenId : 'source', actorId: id, actorLink: true, placement: 'map', x: 5 + i, y: 5, effects: [],
  }));
  const card = { id: 'guard', trigger: 'attack', actorId: defender.id, rulesetId: ruleset.id, acBonus: 2,
    sourceKey: JSON.stringify(['feature', 'parry']) };
  const worldV2 = { id: 'world', ruleset: { id: ruleset.id, version: ruleset.version }, actors,
    activeSceneId: sceneId, scenes: [{ id: sceneId, tokens }], settings: {
      combatResolutionMode: review ? 'gm-review' : 'auto', reactionCards: [card],
    },
    statusDefinitions: [...ruleset.statuses.definitions, marker] };
  const combat = { id: 'fight', state: 'active', round: 2, turnIndex: 0,
    combatants: tokens.map(t => ({ tokenId: t.id, actorId: t.actorId })) };
  const state = { preferences: { worldV2, combatSystem: { combat } } };
  const dice = [15, 7];
  // A player with BAB 0 gets one hit from a full attack. This exercises
  // GM review on the same damage roll as the GM's direct single strike.
  const player = review ? { source: { role: 'player' }, authorizedSpellCaster: 'source',
    spellVisibleTokenIds: new Set(['source', tokenId]) } : {};
  return applySceneWeapon(state, { action: 'resolve', sceneId, resolutionId, casterTokenId: 'source',
    targetTokenId: tokenId, actionId: sword.id, fullAttack: review }, { ...ctx, ...player, rng: () => dice.shift() });
}

function reviewRow(resolution) {
  const html = actionCardHtml(resolution, { isGm: true });
  const value = html.match(/value="(\d+)" data-action-damage="target"/)?.[1];
  assert.equal(value, '3');
  const damage = { value, defaultValue: value };
  const skip = { checked: false, defaultChecked: false };
  const inputs = { '[data-action-skip]': skip, '[data-action-damage]': damage };
  const row = { dataset: { actionTargetRow: tokenId }, querySelector: selector => inputs[selector] };
  const card = { querySelectorAll: selector => selector === '[data-action-target-row]' ? [row] : [] };
  return { card, inputs, damage, skip };
}

const balances = state => {
  const defender = state.preferences.worldV2.actors.find(actor => actor.id === 'defender');
  return [defender.system.runtime.health.current, defender.effects[0].source.pool.remaining];
};

test('GM preview uses local status labels without disclosing pending cast definitions or modifying receipts', () => {
  const data = {
    kind: 'action-resolution', status: 'pending', resolutionId: 'pending', mode: 'gm-review',
    pendingCastStatuses: [{ id: 'new', name: '新状态<未结算>' }],
    targets: [{ tokenId: 't', applyStatuses: [
      { statusId: 'new' }, { statusId: 'known', duration: { unit: 'rounds', value: 70 } },
      { statusId: 'known', label: '原有名称' }, { statusId: 'external' },
    ], removeStatuses: [{ statusId: 'old' }] }],
  };
  const before = structuredClone(data);
  const statusDefinitions = [{ id: 'known', name: '镜影术' }, { id: 'old', label: '旧状态' }];
  const html = actionCardHtml(data, { isGm: true, statusDefinitions });
  assert.match(html, /\+新状态&lt;未结算&gt;/);
  assert.match(html, /\+镜影术 70轮/);
  assert.match(html, /\+原有名称/);
  assert.match(html, /\+external/);
  assert.match(html, /-旧状态/);
  assert.doesNotMatch(actionCardHtml(data, { statusDefinitions }), /新状态|镜影术|旧状态/);
  assert.deepEqual(data, before);
});

test('an untouched GM review spends the rolled protection once before or after an AC reaction', () => {
  for (const review of [false, true]) {
    const pending = pendingAttack(review);
    const { state, resolution } = review ? applyReaction(pending.state, {
      sceneId, tokenId, resolutionId, decision: 'use', cardId: 'guard',
    }, ctx) : pending;
    assert.equal(resolution.status, 'pending');
    assert.equal(resolution.reactionWindow.entries[0].status, review ? 'used' : 'waiting');
    assert.equal(resolution.targets[0].check.targetValue, review ? 12 : 10);
    const { card } = reviewRow(resolution);
    const targetOverrides = reviewOverrides(card);
    assert.deepEqual(targetOverrides, {});
    assert.deepEqual(balances(state), [10, 4]);
    const applied = applyActionResolutionToState(state, resolution, { ...ctx, targetOverrides });
    assert.deepEqual(balances(applied.state), [7, 0]);
    assert.equal(applied.resolution.reactionWindow.entries[0].status, review ? 'used' : 'skipped');
    const reverted = revertActionResolutionInState(applied.state, applied.resolution, ctx);
    assert.deepEqual(balances(reverted.state), [10, 4]);
    assert.ok(reverted.state.preferences.combatSystem.combat.combatants.every(row => !row.actionUsage));
  }
});

test('review distinguishes a deliberate zero or unskip from an untouched preview', () => {
  const { card, inputs, damage, skip } = reviewRow(pendingAttack().resolution);
  damage.value = '0';
  assert.deepEqual(reviewOverrides(card), { target: { damage: 0 } });
  damage.value = '3.0';
  skip.defaultChecked = true;
  inputs['[data-action-healing]'] = { value: '4', defaultValue: '1' };
  assert.deepEqual(reviewOverrides(card), { target: { skip: false, healing: 4 } });
  skip.checked = true;
  inputs['[data-action-healing]'].value = '';
  assert.deepEqual(reviewOverrides(card), {});
});

test('GM cannot settle a pending attack on a different scene or a missing, rebound or replaced token', () => {
  const pending = pendingAttack();
  for (const change of [
    (tokens, world) => {
      world.scenes.push({ ...structuredClone(world.scenes[0]), id: 'elsewhere' });
      world.activeSceneId = 'elsewhere';
    },
    tokens => tokens.pop(),
    tokens => { tokens[1].actorId = 'other'; },
    tokens => { tokens[1].actorLink = false; },
    tokens => { tokens[1].placement = 'reserve'; },
    tokens => { tokens[0].actorId = 'other'; },
    tokens => { tokens[0].actorLink = false; },
  ]) {
    const { state, resolution } = structuredClone(pending);
    const world = state.preferences.worldV2;
    change(world.scenes[0].tokens, world);
    const before = structuredClone(state);
    assert.throws(() => applyActionResolutionToState(state, resolution, ctx), { code: 'reaction_target_changed' });
    assert.deepEqual(state, before);
    const dismissed = dismissResolution(state, resolution, ctx);
    assert.equal(dismissed.resolution.status, 'dismissed');
    assert.deepEqual(balances(dismissed.state), [10, 4]);
    assert.ok(dismissed.state.preferences.combatSystem.combat.combatants.every(row => !row.actionUsage));
  }
});

test('automatic resolution rejects a changed attacker without charging the defender', () => {
  const { state } = pendingAttack();
  state.preferences.worldV2.scenes[0].tokens[0].actorId = 'other';
  const before = structuredClone(state);
  assert.throws(() => applyReaction(state, {
    sceneId, tokenId, resolutionId, decision: 'use', cardId: 'guard',
  }, ctx), { code: 'reaction_target_changed' });
  assert.deepEqual(state, before);
});
