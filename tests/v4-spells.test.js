import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { isSupportedSpell, previewSpellCast, spellAutomation } from '../src/actions/spell-cast.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { compilePf1eSpell, registerPf1eSpells, pf1eSpellProfile } from '../src/rulesets/pf1e/spells.js';

const { items } = JSON.parse(readFileSync(new URL('../packs/pf1e/spells.json', import.meta.url)));
const mapPackage = {
  id: 'spell-arena', version: '1.0.0', title: '施法验证', width: 300, height: 300, metersPerUnit: 1,
  features: [{ id: 'door-north', category: 'door', properties: { name: '木门' },
    geometry: { type: 'Polygon', coordinates: [[[10, 8], [12, 8], [12, 12], [10, 12], [10, 8]]] } }],
};
const context = { mapPackage, ruleset, source: { role: 'gm' }, rng: min => min };
const world = state => state.preferences.worldV2;
const scene = state => world(state).scenes[0];
const caster = state => resolveTokenActor(world(state), 'wizard', { ruleset }).actor;
const costLeft = (state, level) => caster(state).system.runtime.spellSlots[level].current;
const report = state => state.preferences.chatSystem.messages.at(-1).data;
const cast = (state, payload, opts = {}) => applyWorldOperations(state, [{ type: 'scene.spell.cast', payload }], { ...context, ...opts });
const undo = (state, { sceneId, resolutionId }, opts = {}) => applyWorldOperations(state, [
  { type: 'scene.spell.undo', payload: { sceneId, resolutionId } },
], { ...context, ...opts });

function fixture(spellId = 'chm-spell-火球术') {
  const base = createInitialState(mapPackage);
  const wizard = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'actor-wiz' });
  wizard.partyId = 'friends';
  // The starter pack spans multiple class lists. Exercise the 4.0 migration
  // path using a legitimate single-class caster for each entry.
  delete wizard.system.spellcasting.sources;
  delete wizard.system.spellcasting.primarySourceId;
  wizard.system.classes = [];
  if (['chm-spell-稳定伤势','chm-spell-治疗轻伤','chm-spell-祝福术','chm-spell-树肤术'].includes(spellId)) {
    wizard.system.identity.className = spellId === 'chm-spell-树肤术' ? '德鲁伊' : '牧师';
    wizard.system.spellcasting.ability = 'wis';
    wizard.system.attributes.wis = structuredClone(wizard.system.attributes.int);
  }
  wizard.system.actions = structuredClone(items);
  for (let level = 1; level <= 9; level++) {
    wizard.system.spellcasting.spellSlots[level] = { current: 2, max: 2 };
    wizard.system.runtime.spellSlots[level] = { current: 2, maxOverride: null };
  }
  const goblin = ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'actor-gob' });
  goblin.partyId = 'goblins';
  goblin.system.health.max = 100;
  goblin.system.runtime.health = ruleset.health.createRuntime({ max: 100, current: 50 });
  const token = { placement: 'map', y: 10, diameterMeters: 1, effects: [] };
  base.preferences.entitySystem = { schemaVersion: 4, actors: [wizard, goblin],
    statusDefinitions: [...ruleset.statuses.definitions], tokens: [
      { ...token, id: 'wizard', actorId: wizard.id, actorLink: true, x: 9 },
      { ...token, id: 'victim', actorId: goblin.id, actorLink: false, x: 10 },
      { ...token, id: 'other', actorId: goblin.id, actorLink: false, x: 11 },
    ] };
  const canonical = createWorldV2FromRuntimeState(base, { mapPackage, ruleset, worldId: 'world-spells' });
  const state = projectWorldV2ToRuntimeState(base, canonical, { mapPackage, ruleset });
  const payload = { sceneId: canonical.activeSceneId, resolutionId: 'spell-1', casterTokenId: 'wizard', spellId };
  return { state, payload };
}

test('the 35 starter spells have closed, ruleset-specific identities', () => {
  assert.equal(items.length, 35);
  assert.ok(items.every(item => isSupportedSpell(item, ruleset)));
  assert.equal(isSupportedSpell({ ...items[0], id: 'fake-spell' }, ruleset), false);
  assert.equal(isSupportedSpell(items[0], { id: 'infinite-horror' }), false);
});

for (const spell of items) test('starter spell and refund / ' + spell.id, () => {
  const { state, payload } = fixture(spell.id);
  const { action } = previewSpellCast(state, payload, context);
  const wizardLevels = { 加速术: 3, 任意门: 4, 高等隐形术: 4, 石肤术: 4, 传送术: 5, 高等传送术: 7 };
  const expected = wizardLevels[spell.id.replace('chm-spell-', '')];
  if (expected) assert.equal(action.cost.spellLevel, expected, '法师环级必须按职业计算');
  if (['multi', 'single'].includes(action.targeting.mode)) payload.targetIds = ['victim'];
  else if (action.targeting.mode !== 'self') payload.targetPoint = { x: 10, y: 10 };
  const preview = previewSpellCast(state, payload, context);
  assert.deepEqual(preview.errors, []);
  const { state: done, results: [result] } = cast(state, payload);
  const data = report(done);
  const message = done.preferences.chatSystem.messages.at(-1);
  assert.equal(message.channel, 'scene');
  assert.equal(message.sceneId, payload.sceneId);
  assert.equal(data.quickSpell, true);
  assert.equal(data.automation, spellAutomation(spell.id).mode);
  assert.deepEqual(result.targetIds, preview.targetIds);
  assert.deepEqual(result.gmNotes, preview.gmNotes);
  if (preview.mode !== 'automatic') assert.ok(preview.gmNotes.length);
  if (preview.mode === 'manual') assert.equal(result.summary.totalDamageApplied, 0);
  if (action.effects.applyStatuses.length) {
    assert.equal(result.summary.statusesApplied, preview.targetIds.length);
    assert.ok(!preview.targetIds.length || data.targets[0].appliedStatuses[0].statusId === action.effects.applyStatuses[0].statusId);
  }
  if (action.effects.healing) assert.equal(result.summary.totalHealingApplied, 6);
  if (spell.id === 'chm-spell-飞行术') assert.equal(result.summary.totalDamageApplied, 0);
  if (action.cost?.type === 'spellSlot') assert.equal(costLeft(done, action.cost.spellLevel), 1);
  else assert.equal(result.resourceConsumed, null);
  const { state: restored } = undo(done, payload);
  assert.equal(report(restored).status, 'reverted');
  if (action.cost?.type === 'spellSlot') assert.equal(costLeft(restored, action.cost.spellLevel), 2);
  for (const id of preview.targetIds) {
    const actor = input => resolveTokenActor(world(input), id, { ruleset }).actor;
    assert.deepEqual(actor(restored).system.runtime.health, actor(state).system.runtime.health);
    assert.deepEqual(actor(restored).effects, actor(state).effects);
  }
});

test('spell profiles reject edited costs and dice, duplicate submissions, insufficient slots, invalid targets and wrong scenes', () => {
  const { state, payload } = fixture();
  const learned = world(state).actors[0].system.actions.find(a => a.id === payload.spellId);
  learned.cost = { type: 'none' };
  learned.effects = { damage: [{ formula: '99d20' }] };
  payload.targetPoint = { x: 10, y: 10 };
  payload.includeAllies = false;
  payload.consumeResource = false;
  const before = structuredClone(state);
  const { state: done, results: [result] } = cast(state, payload);
  assert.deepEqual(result.targetIds, ['victim', 'other']);
  assert.deepEqual(report(done).targets.map(t => t.appliedDamage), [5, 5]);
  assert.equal(costLeft(done, 3), 1);
  assert.throws(() => cast(done, payload), { code: 'duplicate_resolution' });
  const again = cast(done, { ...payload, resolutionId: 'spell-2' });
  assert.throws(() => cast(again.state, { ...payload, resolutionId: 'spell-3' }), { code: 'insufficient_resource' });
  assert.throws(() => cast(state, { ...payload, sceneId: 'wrong' }), { code: 'scene_not_active' });
  assert.throws(() => cast(state, { ...payload, targetPoint: { x: 280, y: 270 } }), { code: 'target_out_of_range' });
  assert.throws(() => cast(state, { ...payload, targetIds: ['victim', 'victim'] }), { code: 'invalid_spell_target' });
  assert.throws(() => cast(state, { ...payload, targetIds: ['hidden'] }), { code: 'invalid_spell_target' });
  assert.deepEqual(before, state);
  const { state: restored } = undo(done, payload);
  assert.throws(() => undo(restored, payload));
  assert.throws(() => cast(restored, payload), { code: 'duplicate_resolution' });
});

test('player casts require an authorized caster and precise targets, area cannot select hidden tokens, terrain and undo are GM only', () => {
  const { state, payload } = fixture('pf1e-magic-missile');
  const source = { role: 'player', userId: 'player-1' };
  const player = { source, spellVisibleTokenIds: new Set(['wizard', 'victim']), authorizedSpellCaster: 'wizard' };
  payload.targetIds = ['other'];
  assert.throws(() => cast(state, payload, { source }), { code: 'action_caster_forbidden' });
  assert.throws(() => cast(state, payload, player), { code: 'invalid_spell_target' });
  const area = { ...payload, spellId: 'chm-spell-火球术', targetIds: [], targetPoint: { x: 10, y: 10 } };
  assert.throws(() => cast(state, { ...area, terrainEnabled: true }, player), { code: 'spell_gm_only' });
  const shot = cast(state, area, player);
  assert.deepEqual(shot.results[0].targetIds, ['wizard', 'victim']);
  assert.throws(() => undo(shot.state, payload, player), { code: 'action_undo_gm_only' });
  state.preferences.combatSystem = { combat: { state: 'active', combatants: [{ tokenId: 'victim' }], turnIndex: 0 } };
  assert.throws(() => cast(state, area, player), { code: 'combat_turn_locked' });
});

test('independent caster uses learned actorDelta spells, pays and refunds only its own slot', () => {
  const { state, payload } = fixture();
  const token = scene(state).tokens[0];
  token.actorLink = false;
  token.actorDelta = { system: { actions: [items.find(a => a.id === payload.spellId)] } };
  world(state).actors[0].system.actions = [];
  payload.targetPoint = { x: 10, y: 10 };
  assert.throws(() => cast(state, { ...payload, spellId: 'pf1e-magic-missile' }), { code: 'spell_not_learned' });
  const { state: done } = cast(state, payload);
  assert.equal(costLeft(done, 3), 1);
  assert.equal(world(done).actors[0].system.runtime.spellSlots[3].current, 2);
  assert.equal(costLeft(undo(done, payload).state, 3), 2);
});

test('fireball damages terrain together with tokens and rolls back as a unit', () => {
  const { state, payload } = fixture();
  Object.assign(payload, { targetPoint: { x: 10, y: 10 }, terrainEnabled: true });
  const { state: done, results: [result] } = cast(state, payload);
  assert.equal(result.summary.terrainApplied, true);
  assert.ok(result.summary.terrainAffectedFeatureIds.includes('door-north'));
  const { state: restored, results: [reverted] } = undo(done, payload);
  assert.equal(reverted.summary.terrainReverted, true);
  assert.equal(costLeft(restored, 3), 2);
  assert.deepEqual(scene(restored).sceneEvents, scene(state).sceneEvents);
  scene(done).sceneEvents.push({ id: 'later' });
  assert.throws(() => undo(done, payload), /破坏历史/);
  const empty = { ...payload, targetPoint: { x: 80, y: 90 } };
  assert.throws(() => cast(state, empty), /可破坏的地形/);
  assert.equal(costLeft(state, 3), 2);
});

test('touch rays roll independently, disintegrate follows a hit with a save, and neither costs two slots', () => {
  const { state, payload } = fixture('chm-spell-灼热射线');
  world(state).actors[0].system.spellcasting.casterLevel = 12;
  payload.targetIds = ['victim'];
  const options = { rng: (min, max) => max === 21 ? 19 : min };
  const rays = cast(state, payload, options);
  assert.equal(report(rays.state).targets[0].spellChecks.length, 3);
  assert.equal(rays.results[0].summary.totalDamageApplied, 12);
  assert.equal(costLeft(rays.state, 2), 1);
  const disintegrate = cast(state, { ...payload, spellId: 'chm-spell-解离术' }, options);
  assert.equal(report(disintegrate.state).targets[0].spellChecks.length, 2);
  assert.equal(disintegrate.results[0].summary.totalDamageApplied, 5);
  assert.equal(costLeft(disintegrate.state, 6), 1);
});

test('a recast refreshes a duration and can be undone without losing the prior effect', () => {
  const { state, payload } = fixture('pf1e-shield');
  const done = cast(state, payload).state;
  world(done).actors[0].effects[0].duration.remaining = 2;
  const repeat = { ...payload, resolutionId: 'repeat' };
  const refreshed = cast(done, repeat).state;
  assert.equal(caster(refreshed).effects[0].duration.remaining, 50);
  assert.throws(() => undo(refreshed, payload), /重新施放/);
  const restored = undo(refreshed, repeat).state;
  assert.equal(caster(restored).effects[0].duration.remaining, 2);
  assert.equal(caster(undo(restored, payload).state).effects.length, 0);
});

test('a saved map template can select eligible tokens and an explicit GM subset', () => {
  const { state, payload } = fixture();
  scene(state).attackAreas = [{ id: 'template', shape: 'circle', origin: { x: 10, y: 10 }, radius: 1.5 }];
  payload.areaId = 'template';
  payload.targetIds = ['other'];
  assert.deepEqual(previewSpellCast(state, payload, context).targetIds, ['other']);
  assert.deepEqual(cast(state, payload).results[0].targetIds, ['other']);
  assert.throws(() => cast(state, { ...payload, areaId: 'deleted' }), { code: 'invalid_spell_area' });
});

function extended(key, level = 1, fields = {}) {
  const item = compilePf1eSpell({ id: 'pf1e-spell-' + key, name: key, spellLevel: level, spellLevels: { 法师: level }, ...fields });
  registerPf1eSpells([item]);
  const fixtureData = fixture(item.id);
  world(fixtureData.state).actors[0].system.actions.push(item);
  return fixtureData;
}
const hit = { rng: (min, max) => max === 21 ? 19 : min };

test('extended touch attacks use trusted dice, SR, acid resistance and a single undoable slot', () => {
  const { state, payload } = extended('corrosive-touch');
  payload.targetIds = ['victim'];
  const victim = world(state).actors.find(a => a.id === 'actor-gob');
  victim.system.defense.sr = 30;
  victim.system.defense.resistances.acid = 3;
  const preview = previewSpellCast(state, payload, context);
  assert.equal(preview.mode, 'automatic');
  assert.equal(preview.action.check.attackType, 'touch');
  assert.equal(preview.action.effects.damage[0].formula, '5d4');
  const resisted = cast(state, payload, hit).state;
  assert.deepEqual(report(resisted).targets[0].srCheck, { natural: 19, total: 24, passed: false });
  assert.equal(report(resisted).targets[0].totalDamage, 0);
  assert.equal(costLeft(resisted, 1), 1);
  victim.system.defense.sr = 24;
  const success = cast(state, payload, hit).state;
  assert.equal(report(success).targets[0].srCheck.passed, true);
  assert.equal(report(success).targets[0].damageSegments[0].resisted, 3);
  assert.equal(report(success).targets[0].appliedDamage, 2);
  assert.equal(costLeft(undo(success, payload).state, 1), 2);
});

test('manual entries cannot acquire damage by text or by editing an actor action', () => {
  const { state, payload } = extended('opaque', 2, { description: '寒冰 99d20 伤害，施加目盲', school: '塑能系 [寒冷]' });
  const edited = world(state).actors[0].system.actions.at(-1);
  edited.spellRule = { formula: '99d20', element: '寒冷' };
  edited.effects = { damage: [{ formula: '99d20' }] };
  const result = cast(state, payload).state;
  assert.equal(report(result).automation, 'manual');
  assert.equal(report(result).targets[0].appliedDamage, 0);
  assert.equal(report(result).targets[0].appliedStatuses.length, 0);
  assert.equal(costLeft(result, 2), 1);
  assert.equal(costLeft(undo(result, payload).state, 2), 2);
  assert.equal(isSupportedSpell('pf1e-spell-corrosive-touch'), false);
});

test('assisted healing, status removal, multi-target constraints and save scaling are explicit', () => {
  const { state, payload } = extended('cure-moderate-wounds-mass', 3);
  payload.targetIds = ['victim', 'other'];
  const action = previewSpellCast(state, payload, context).action;
  assert.equal(action.targeting.mode, 'multi');
  assert.equal(action.effects.healing.formula, '2d8+5');
  assert.equal(cast(state, payload).results[0].summary.totalHealingApplied, 14);
  scene(state).tokens.find(t => t.id === 'other').x = 0;
  assert.throws(() => cast(state, payload), { code: 'spell_targets_apart' });
  const held = extended('hold-person', 3);
  held.payload.targetIds = ['victim'];
  const heldState = cast(held.state, held.payload).state;
  assert.equal(report(heldState).targets[0].appliedStatuses[0].statusId, 'pf1e-paralyzed');
  const remove = compilePf1eSpell({ id: 'pf1e-spell-remove-paralysis', name: '移除麻痹', spellLevels: { 法师: 2 }, spellLevel: 2 });
  world(heldState).actors[0].system.actions.push(remove);
  registerPf1eSpells([remove]);
  const clear = { ...held.payload, spellId: remove.id, resolutionId: 'spell-2' };
  const cleaned = cast(heldState, clear).state;
  assert.equal(report(cleaned).targets[0].removedStatuses[0].statusId, 'pf1e-paralyzed');
  assert.equal(resolveTokenActor(world(undo(cleaned, clear).state), 'victim', { ruleset }).actor.effects[0].definitionId, 'pf1e-paralyzed');
  const ice = extended('cold-ice-strike', 6);
  const cold = pf1eSpellProfile(ice.payload.spellId, { casterLevel: 20, abilityMod: 3 }, { spellLevel: 5 });
  assert.equal(cold.action.effects.damage[0].formula, '15d6');
  assert.equal(cold.action.check.dc, 18);
  assert.equal(cold.action.cost.spellLevel, 5);
  assert.equal(cold.action.targeting.mode, 'line');
});

test('touch attacks with a follow-up save and status-only saves preserve distinct outcomes', () => {
  const { state, payload } = extended('inflict-light-wounds');
  payload.targetIds = ['victim'];
  const target = report(cast(state, payload, hit).state).targets[0];
  assert.deepEqual(target.spellChecks.map(c => c.kind), ['attack', 'save']);
  assert.equal(target.totalDamage, 3);
  const burst = extended('sound-burst', 2);
  burst.payload.targetPoint = { x: 10, y: 10 };
  burst.payload.targetIds = ['victim'];
  const saved = report(cast(burst.state, burst.payload, hit).state).targets[0];
  assert.equal(saved.totalDamage, 1);
  assert.equal(saved.appliedStatuses.length, 0);
});
