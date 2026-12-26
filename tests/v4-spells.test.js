import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applySceneWeapon, previewWeaponAttack } from '../src/actions/weapon-attack.js';
import test from 'node:test';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { isSupportedSpell, previewSpellCast, spellAutomation } from '../src/actions/spell-cast.js';
import { applyActionResolutionToState } from '../src/actions/resolution.js';
import { actionCardHtml } from '../src/chat/controller.js';
import { resolveStatuses } from '../src/status/model.js';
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

function fixture(spellId = 'chm-spell-火球术', { learned = items, casterLevel, className } = {}) {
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
  if (className) wizard.system.identity.className = className;
  if (casterLevel) wizard.system.spellcasting.casterLevel = casterLevel;
  wizard.system.actions = structuredClone(learned);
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
  if (spell.id === 'chm-spell-稳定伤势') scene(state).tokens.find(t=>t.id==='victim').actorDelta.system.runtime.health.current=-3;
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
  const bare = cast(state, empty).state;
  assert.equal(scene(bare).sceneEvents.at(-1).destructionTier, 'L1');
  assert.deepEqual(scene(undo(bare, empty).state).sceneEvents, scene(state).sceneEvents);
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

function upperFloor(state, height = 3) {
  const floors = [
    { id: 'L4-1', floorIndex: 0, baseElevationMeters: 0, zRange: [0, height] },
    { id: 'L4-2', floorIndex: 1, baseElevationMeters: height, zRange: [height, height + 3],
      floorSlab: { polygon: [[0,0], [30,0], [30,30], [0,30]] } },
  ];
  for (const t of scene(state).tokens) {
    const above = t.id === 'victim';
    Object.assign(t, { floorId: floors[Number(above)].id, elevationMeters: above ? height : 0 });
  }
  return { ...context, mapPackage: { ...mapPackage, floors } };
}

test('fireball respects an intact floor and pre-fall height but reaches through its own breach and existing openings', () => {
  const { state, payload } = fixture();
  const opts = upperFloor(state);
  Object.assign(payload, { targetPoint: { x: 10, y: 10 }, includeAllies: false });
  const victim = s => scene(s).tokens.find(t => t.id === 'victim');
  assert.deepEqual(previewSpellCast(state, payload, opts).targetIds, ['other']);
  const terrain = { ...payload, terrainEnabled: true };
  const preview = previewSpellCast(state, terrain, opts);
  assert.deepEqual(preview.targetIds, ['victim','other']);
  assert.deepEqual(preview.area.zRange, [-6,6]);
  assert.equal(victim(state).floorId, 'L4-2');
  const done = cast(state, terrain, opts).state;
  assert.equal(victim(done).floorId, 'L4-1');
  assert.equal(victim(done).elevationMeters, 0);
  assert.equal(spellTargetStats(done).health.current, 45);
  assert.equal(scene(done).sceneEvents.at(-1).destructionTier, 'L1');
  const restored = undo(done, payload, opts).state;
  assert.equal(victim(restored).floorId, 'L4-2');
  assert.equal(victim(restored).elevationMeters, 3);
  assert.equal(spellTargetStats(restored).health.current, 50);
  victim(state).flying = true;
  scene(state).sceneEvents = scene(done).sceneEvents;
  assert.deepEqual(previewSpellCast(state, payload, opts).targetIds, ['victim','other']);
  assert.deepEqual(previewSpellCast(state, payload, { ...opts, source:{role:'player'},
    spellVisibleTokenIds:new Set(['wizard','other']) }).targetIds, ['wizard','other']);
  const high = upperFloor(state, 9);
  scene(state).sceneEvents = [];
  delete victim(state).flying;
  const highBlast = cast(state, terrain, high).state;
  assert.equal(victim(highBlast).floorId, 'L4-1');
  assert.equal(spellTargetStats(highBlast).health.current, 50);
  assert.deepEqual(report(highBlast).targets.map(t => t.tokenId), ['other']);
});

test('create pit uses its card depth, has no automatic falling damage, and restores the ground on undo', t => {
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = extended('create-pit');
  const opts = upperFloor(state);
  Object.assign(payload, { targetPoint: { x: 10, y: 10 }, headingDeg: 0 });
  const preview = previewSpellCast(state, payload, opts);
  assert.equal(preview.action.environmentDestruction.pitDepthMeters, 6);
  assert.equal(preview.terrainEnabled, false);
  const manual = cast(state, { ...payload, targetPoint: { x: 25, y: 25 } }, opts).state;
  assert.equal(scene(manual).sceneEvents.length, 0);
  assert.equal(costLeft(manual, 1), 1);
  assert.deepEqual(report(manual).targets, []);
  payload.terrainEnabled = true;
  const done = cast(state, payload, opts).state;
  const event = scene(done).sceneEvents.at(-1);
  assert.equal(event.destructionTier, 'L0');
  assert.equal(event.areaSnapshot.pitDepthMeters, 6);
  assert.equal(scene(done).tokens.find(t => t.id === 'victim').elevationMeters, -6);
  assert.equal(spellTargetStats(done).health.current, 50);
  const gm = actionCardHtml(report(done), { isGm: true });
  assert.match(gm, /造坑，深度至少 6 米/);
  assert.match(gm, /坠落（伤害手算）.+9 米/);
  assert.doesNotMatch(actionCardHtml(report(done)), /坠落（伤害手算）/);
  const restored = undo(done, payload, opts).state;
  assert.equal(scene(restored).tokens.find(t => t.id === 'victim').elevationMeters, 3);
  assert.equal(scene(restored).sceneEvents.length, 0);
  world(state).actors[0].system.spellcasting.casterLevel = 15;
  assert.equal(previewSpellCast(state, payload, opts).area.pitDepthMeters, 9);
});

test('GM review rechecks a spell breach and cannot damage an upstairs token through an intact floor', () => {
  const { state, payload } = fixture();
  const opts = upperFloor(state);
  world(state).settings.combatResolutionMode = 'gm-review';
  Object.assign(payload, { targetPoint: { x: 10, y: 10 }, terrainEnabled: true, includeAllies: false });
  const pending = cast(state, payload, opts).state;
  const data = report(pending);
  assert.equal(data.status, 'pending');
  assert.equal(scene(pending).sceneEvents.length, 0);
  assert.throws(() => applyActionResolutionToState(pending, data, { ...opts, applyTerrain: false }), /跨层目标/);
  const skipped = applyActionResolutionToState(pending, data, {
    ...opts, applyTerrain: false, targetOverrides: { victim: { skip: true } },
  }).state;
  assert.equal(spellTargetStats(skipped).health.current, 50);
  assert.equal(spellTargetStats(skipped, 'other').health.current, 45);
  const applied = applyActionResolutionToState(pending, data, opts);
  assert.match(actionCardHtml(applied.resolution, { isGm: true }), /炸成废墟/);
  assert.equal(spellTargetStats(applied.state).health.current, 45);
  scene(pending).tokens.find(t => t.id === 'victim').x++;
  assert.throws(() => applyActionResolutionToState(pending, data, opts), /重新预览/);
  assert.equal(spellTargetStats(pending).health.current, 50);
});

test('earthquake enables optional rubble only for collapse and meteor swarm groups repeated centres for undo', t => {
  t.after(() => registerPf1eSpells([]));
  const quake = extended('earthquake');
  const p = { ...quake.payload, targetPoint: { x: 10, y: 10 }, terrainEnabled: true };
  assert.equal(previewSpellCast(quake.state, { ...p, effectChoice:'open' }, context).terrainEnabled, false);
  assert.equal(previewSpellCast(quake.state, { ...p, effectChoice:'rubble' }, context).area.destructionMode, 'to_rubble');
  const { state, payload } = extended('meteor-swarm');
  const opts = upperFloor(state);
  const first = { x: 10, y: 10 }, second = { x: 19, y: 10 };
  Object.assign(payload, { terrainEnabled: true, meteors: [first, second, first, second], targetIds: ['victim'] });
  const done = cast(state, payload, opts).state;
  assert.equal(scene(done).sceneEvents.length, 2);
  assert.equal(report(done).undoSnapshot.falls.filter(f => f.tokenId === 'victim').length, 1);
  assert.equal(report(done).targets[0].spellChecks.length, 4);
  assert.equal(spellTargetStats(done).health.current, 26);
  const restored = undo(done, payload, opts).state;
  assert.deepEqual(scene(restored).sceneEvents, []);
  assert.equal(scene(restored).tokens.find(t => t.id === 'victim').floorId, 'L4-2');
  assert.equal(spellTargetStats(restored).health.current, 50);
  scene(done).sceneEvents[0] = { ...scene(done).sceneEvents[0], id: 'different' };
  assert.throws(() => undo(done, payload, opts), /破坏历史/);
});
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

test('the shipped automatic spell list resolves the actual CL, save, duration and refund for every entry', async t => {
  const { readdirSync } = await import('node:fs');
  const base = new URL('../packs/pf1e/', import.meta.url);
  const spells = readdirSync(base).filter(name => /^spells.*\.json$/.test(name))
    .flatMap(name => JSON.parse(readFileSync(new URL(name, base))).items);
  const automatic = spells.filter(s => s.automation === 'automatic');
  const expected = {
    'pf1e-acid-splash': '1d3', 'pf1e-ray-of-frost': '1d3', 'pf1e-burning-hands': '5d4',
    'chm-spell-加速术': 12, 'pf1e-spell-bane': { foe: 'pf1e-bane', rounds: 120 },
    'pf1e-spell-prayer': { friend: 'pf1e-prayer', foe: 'pf1e-prayer-foe', rounds: 12 },
    'pf1e-mage-armor': 7200, 'pf1e-shield': 120, 'chm-spell-祝福术': 120, 'chm-spell-树肤术': 1200,
    'chm-spell-火球术': '10d6', 'chm-spell-闪电束': '10d6', 'chm-spell-寒冰锥': '12d6',
    'pf1e-spell-thundering-drums': '5d8', 'pf1e-spell-cold-ice-strike': '12d6',
    'pf1e-spell-corrosive-touch': '5d4',
    'pf1e-spell-divine-favor': 10, 'pf1e-spell-expeditious-retreat': 120,
    'pf1e-spell-longstrider': 7200, 'pf1e-spell-resistance': 10,
    'pf1e-spell-heroism': 1200, 'pf1e-spell-shield-of-faith': 120, 'pf1e-spell-spell-resistance': 120,
    'pf1e-spell-heroism-greater': 120, 'pf1e-spell-false-life': 7200, 'pf1e-spell-false-life-greater': 7200,
    'pf1e-spell-virtue': 10,
    ...Object.fromEntries(['bulls-strength', 'bears-endurance', 'cats-grace', 'eagles-splendor', 'foxs-cunning', 'owls-wisdom']
      .flatMap(key => ['', '-mass'].map(suffix => ['pf1e-spell-' + key + suffix, 120]))),
  };
  assert.deepEqual(automatic.map(s => s.id).sort(), Object.keys(expected).sort());
  registerPf1eSpells(automatic);
  t.after(() => registerPf1eSpells([]));
  for (const spell of automatic) await t.test(spell.id, () => {
    const { id } = spell;
    const className = id.endsWith('thundering-drums') ? '吟游诗人' : id.endsWith('longstrider') ? '德鲁伊'
      : /-(divine-favor|shield-of-faith|spell-resistance|bane|prayer|virtue)$/.test(id) ? '牧师' : undefined;
    const { state, payload } = fixture(id, { learned: [spell], casterLevel: 12, className });
    const buff = typeof expected[id] === 'number';
    if (['multi', 'single'].includes(spell.targeting.mode)) payload.targetIds = [buff ? 'wizard' : 'victim'];
    else if (!buff) payload.targetPoint = { x: 10, y: 10 };
    const preview = previewSpellCast(state, payload, context);
    assert.deepEqual(preview.errors, []);
    assert.equal(preview.mode, 'automatic');
    assert.ok(preview.targetIds.includes(buff ? 'wizard' : 'victim'));
    assert.equal(preview.casterLevel, 12);
    const level = preview.spellLevel;
    if (level > 0) assert.equal(costLeft(state, level), 2);
    const outcome = cast(state, payload, preview.action.check.kind === 'attack' ? hit : {});
    const done = outcome.state;
    const reportData = report(done);
    assert.deepEqual(outcome.results[0].targetIds, preview.targetIds);
    if (level > 0) assert.equal(costLeft(done, level), 1);
    else assert.equal(reportData.resourceConsumed, null);
    if (expected[id].foe) {
      const { foe, friend, rounds } = expected[id];
      for (const tokenId of ['victim', 'other', 'wizard']) {
        const fx = resolveTokenActor(world(done), tokenId, { ruleset }).actor.effects[0];
        assert.equal(fx?.definitionId, tokenId === 'wizard' ? friend : foe);
        if (fx) assert.equal(fx.duration.remaining, rounds);
      }
    } else if (buff) {
      assert.deepEqual(preview.targetIds, ['wizard']);
      assert.equal(caster(done).effects[0].duration.remaining, expected[id]);
    } else {
      const target = data => report(data).targets.find(v => v.tokenId === 'victim');
      assert.equal(preview.action.effects.damage[0].formula, expected[id]);
      const minDamage = parseInt(expected[id], 10);
      assert.equal(target(done).appliedDamage, minDamage);
      if (preview.action.check.kind === 'save') {
        const success = cast(state, payload, { rng: (min, max) => max === 21 ? 20 : min }).state;
        assert.equal(target(success).appliedDamage, Math.floor(minDamage / 2));
        if (id.endsWith('thundering-drums')) {
          assert.equal(target(done).appliedStatuses[0].statusId, 'pf1e-prone');
          assert.equal(target(success).appliedStatuses.length, 0);
        }
      }
    }
    const restored = undo(done, payload).state;
    if (level > 0) assert.equal(costLeft(restored, level), 2);
    for (const tokenId of ['wizard', 'victim', 'other']) {
      const actor = source => resolveTokenActor(world(source), tokenId, { ruleset }).actor;
      assert.deepEqual(actor(restored).system.runtime.health, actor(state).system.runtime.health);
      assert.deepEqual(actor(restored).effects, actor(state).effects);
    }
  });
});

function currentStats(state, attackType) {
  const actor = caster(state);
  const token = scene(state).tokens.find(row => row.id === 'wizard');
  const { statuses: effects } = resolveStatuses({
    schemaVersion: 4, statusDefinitions: world(state).statusDefinitions, actors: [actor], tokens: [token],
  }, { actor, token, ruleset });
  return ruleset.actor.derive(actor, { effects, attackType });
}

function modifierFixture(key, cl = 5) {
  const spell = compilePf1eSpell({ id: 'pf1e-spell-' + key, name: key, spellLevel: 2, spellLevels: { 法师: 2 } });
  registerPf1eSpells([spell]);
  const pair = fixture(spell.id, { casterLevel: cl, learned: [spell] });
  if (spell.targeting.mode !== 'self') pair.payload.targetIds = ['wizard'];
  return pair;
}

test('active spell modifiers reach derived defenses, attacks, saves, skills and attributes with typed stacking', t => {
  t.after(() => registerPf1eSpells([]));
  const checks = {
    'bulls-strength': { 'abilities.str.score': 4, 'combat.meleeAttack': 2, 'combat.cmb': 2 },
    'cats-grace-mass': { 'abilities.dex.score': 4, 'saves.ref': 2, 'combat.rangedAttack': 2, 'combat.initiative': 2 },
    'bears-endurance': { 'health.max': 10, 'health.current': 10, 'abilities.con.score': 4, 'saves.fort': 2 },
    'owls-wisdom-mass': { 'abilities.wis.score': 4, 'saves.will': 2 },
    'foxs-cunning': { 'abilities.int.score': 4, 'spellcasting.abilityMod': 2 },
    'eagles-splendor': { 'abilities.cha.score': 4 },
    'heroism': { 'combat.meleeAttack': 2, 'combat.rangedAttack': 2, 'saves.ref': 2, 'saves.fort': 2, 'saves.will': 2, 'checks.skills.0.total': 2 },
    'divine-power': { 'combat.attackBonus': 4, 'combat.damageBonus': 4, 'health.temp': 12 },
    'heroism-greater': { 'health.temp': 12, 'saves.will': 4, 'combat.meleeAttack': 4, 'checks.skills.0.total': 4 },
    'good-hope': { 'combat.damageBonus': 2, 'combat.attackBonus': 2, 'saves.fort': 2 },
    'resistance': { 'saves.ref': 1, 'saves.fort': 1, 'saves.will': 1 },
    'divine-favor': { 'combat.damageBonus': 3, 'combat.attackBonus': 3, 'combat.cmb': 3 },
    'expeditious-retreat': { 'combat.speedFeet': 30 },
    'longstrider': { 'combat.speedFeet': 10 },
    'shield-of-faith': { 'defense.ac': 4, 'defense.touchAc': 4, 'defense.flatFootedAc': 4, 'combat.cmd': 4 },
    'spell-resistance': { 'defense.sr': 24 },
  };
  for (const [key, stats] of Object.entries(checks)) {
    const { state, payload } = modifierFixture(key, 12);
    const preview = previewSpellCast(state, payload, context);
    assert.ok(preview.definition?.changes.length, key);
    assert.ok(!preview.definition.description.includes('undefined'), key);
    const before = currentStats(state, 'melee');
    const done = cast(state, payload).state;
    const after = currentStats(done, 'melee');
    for (const [path, amount] of Object.entries(stats)) {
      const get = actor => path.split('.').reduce((item, name) => item?.[name], actor);
      assert.equal(get(after) - get(before), amount, key + ' ' + path);
    }
    if (key === 'divine-favor' || key === 'good-hope') {
      for (const type of [null, 'ranged_touch', 'touch'])
        assert.equal(currentStats(done, type).combat.damageBonus, currentStats(state, type).combat.damageBonus);
      assert.equal(currentStats(done, 'ranged').combat.damageBonus, after.combat.damageBonus);
    }
    const restored = undo(done, payload).state;
    assert.deepEqual(currentStats(restored, 'melee').combat, before.combat);
  }
});

test('choose energy before spending, protect only that element, and preserve the stronger rating', t => {
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = modifierFixture('resist-energy', 7);
  world(state).actors[0].system.defense.resistances.fire = 25;
  const preview = previewSpellCast(state, payload, context);
  assert.equal(preview.energyOptions.length, 5);
  assert.ok(preview.errors.length);
  assert.equal(preview.definition, undefined);
  for (const energyType of [null, 'force', '__proto__', 'system.health.max']) {
    assert.throws(() => cast(state, { ...payload, energyType }), { code: 'invalid_energy_type' });
  }
  assert.equal(costLeft(state, 2), 2);
  const done = cast(state, { ...payload, energyType: 'cold' }).state;
  assert.equal(currentStats(done).defense.resistances.cold, 20);
  assert.equal(currentStats(done).defense.resistances.acid, 0);
  const repeat = cast(done, { ...payload, energyType: 'fire', resolutionId: 'spell-2' }).state;
  assert.equal(currentStats(repeat).defense.resistances.fire, 25);
  assert.equal(currentStats(repeat).defense.resistances.cold, 20);
  assert.equal(costLeft(repeat, 2), 0);
  assert.equal(currentStats(undo(done, payload).state).defense.resistances.cold, 0);
  for (const [casterLevel, amount] of [[1, 10], [6, 10], [7, 20], [10, 20], [11, 30], [20, 30]]) {
    const profile = pf1eSpellProfile(payload.spellId, { casterLevel }, { energyType: 'acid' });
    assert.equal(profile.definition.changes[0].value, amount);
  }
});

test('20th level longstrider survives persistence with the full 12000 rounds', t => {
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = modifierFixture('longstrider', 20);
  const done = cast(state, payload).state;
  const saved = JSON.parse(JSON.stringify(done));
  const restored = projectWorldV2ToRuntimeState(saved, world(saved), { mapPackage, ruleset });
  assert.equal(caster(restored).effects[0].duration.remaining, 12000);
  assert.equal(currentStats(restored).combat.speedFeet, currentStats(state).combat.speedFeet + 10);
  assert.equal(currentStats(undo(restored, payload).state).combat.speedFeet, currentStats(state).combat.speedFeet);
});

test('haste and slow change the current speed, guard a normal save, counter each other per target and undo', t => {
  const slow = compilePf1eSpell({ id: 'pf1e-spell-slow', name: '缓慢术', spellLevel: 3, spellLevels: { 法师: 3 } });
  const haste = items.find(s => s.id === 'chm-spell-加速术');
  registerPf1eSpells([slow, haste]);
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = fixture(haste.id, { learned: [slow, haste], casterLevel: 5 });
  const targetStats = (s, id) => {
    const actor = resolveTokenActor(world(s), id, { ruleset }).actor;
    const token = scene(s).tokens.find(t => t.id === id);
    const { statuses: effects } = resolveStatuses({
      schemaVersion: 4, statusDefinitions: world(s).statusDefinitions, actors: [actor], tokens: [token],
    }, { actor, token, ruleset });
    return ruleset.actor.derive(actor, { effects }).combat;
  };
  const useHaste = { ...payload, targetIds: ['victim'] };
  const useSlow = { ...payload, spellId: slow.id, resolutionId: 'slow', targetIds: ['victim', 'other'] };
  const before = targetStats(state, 'victim');
  const fast = cast(state, useHaste).state;
  const active = targetStats(fast, 'victim');
  assert.equal(active.extraFullAttack, true);
  assert.equal(active.speedFeet, before.speedFeet + Math.min(before.speedFeet, 30));
  assert.equal(active.meleeAttack, before.meleeAttack + 1);
  assert.equal(active.ac, before.ac + 1);
  const saved = cast(fast, useSlow, { rng: (lo, hi) => hi - 1 }).state;
  assert.equal(targetStats(saved, 'victim').extraFullAttack, true);
  const opposed = cast(fast, useSlow).state;
  assert.equal(targetStats(opposed, 'victim').speedFeet, before.speedFeet);
  const debuff = targetStats(opposed, 'other');
  assert.equal(debuff.limitedActions, true);
  assert.equal(debuff.speedFeet, Math.floor(before.speedFeet / 10) * 5);
  assert.equal(debuff.meleeAttack, before.meleeAttack - 1);
  const restored = undo(opposed, useSlow).state;
  assert.equal(targetStats(restored, 'victim').extraFullAttack, true);
  assert.equal(targetStats(restored, 'other').limitedActions, false);
  for (const speedFeet of [5, 20, 25, 35, 60]) {
    const actor = structuredClone(caster(state));
    actor.system.combat.speedFeet = speedFeet;
    const speed = id => ruleset.actor.derive(actor, { effects: [{ definitionId: 'pf1e-' + id }] }).combat.speedFeet;
    assert.equal(speed('haste'), speedFeet + Math.min(30, speedFeet));
    assert.equal(speed('slow'), Math.floor(speedFeet / 10) * 5);
  }
});

test('an immobile lesser globe uses the effective spell level, not the paid slot', t => {
  const { state, payload } = extended('globe-of-invulnerability-lesser', 4);
  t.after(() => registerPf1eSpells([]));
  world(state).actors[0].system.features = [{ id: 'chm-feat-法术升阶', name: '法术升阶', enabled: true }];
  const protectedState = cast(state, payload).state;
  const barrier = caster(protectedState).effects.find(f => f.definitionId === payload.spellId);
  assert.equal(barrier.source.ward.x, 9);
  assert.equal(barrier.duration.remaining, 5);
  scene(protectedState).tokens.find(t => t.id === 'wizard').x = 18;
  const missile = { ...payload, spellId: 'pf1e-magic-missile', slotLevel: 4, resolutionId: 'higher', targetIds: ['victim'] };
  const blocked = cast(protectedState, missile).state;
  assert.equal(report(blocked).targets[0].immune, '法术无效结界');
  assert.equal(report(blocked).targets[0].appliedDamage, 0);
  assert.equal(costLeft(blocked, 4), 0);
  const result = cast(undo(blocked, missile).state, { ...missile, heighten: true, resolutionId: 'heightened' }).state;
  assert.equal(report(result).effectiveLevel, 4);
  assert.equal(report(result).targets[0].appliedDamage, 6);
  scene(protectedState).tokens.find(t => t.id === 'victim').x = 13;
  assert.equal(report(cast(protectedState, missile).state).targets[0].appliedDamage, 6);
});

test('a globe protects only the original floor even if the caster moves upstairs before breaching it', t => {
  const { state, payload } = extended('globe-of-invulnerability-lesser', 4);
  t.after(() => registerPf1eSpells([]));
  const opts = upperFloor(state);
  const protectedState = cast(state, payload, opts).state;
  const tokens = scene(protectedState).tokens;
  Object.assign(tokens.find(t => t.id === 'wizard'), { floorId: 'L4-2', elevationMeters: 3, x: 18 });
  delete tokens.find(t => t.id === 'other').floorId;
  const burst = { ...payload, spellId:'chm-spell-火球术', resolutionId:'breach', targetPoint:{x:10,y:10}, terrainEnabled:true };
  const after = cast(protectedState, burst, opts).state;
  const results = report(after).targets;
  assert.equal(results.find(t => t.tokenId === 'other').immune, '法术无效结界');
  assert.equal(results.find(t => t.tokenId === 'victim').appliedDamage, 5);
});

test('fear checks HD, immunity and save alternatives, exhaustion checks a real hit first', t => {
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = extended('cause-fear');
  payload.targetIds = ['victim'];
  const target = s => resolveTokenActor(world(s), 'victim', { ruleset }).actor;
  const failed = cast(state, payload).state;
  assert.equal(target(failed).effects[0].definitionId, 'pf1e-frightened');
  assert.equal(target(failed).effects[0].duration.remaining, 1);
  const saved = cast(state, payload, hit).state;
  assert.equal(target(saved).effects[0].definitionId, 'pf1e-shaken');
  assert.equal(target(saved).effects[0].duration.remaining, 1);
  world(state).actors[1].system.identity.level = 6;
  assert.equal(report(cast(state, payload).state).targets[0].immune, '超过 5 HD');
  const ray = extended('ray-of-exhaustion', 3);
  ray.payload.targetIds = ['victim'];
  assert.equal(target(cast(ray.state, ray.payload).state).effects.length, 0);
  const weary = target(cast(ray.state, ray.payload, hit).state);
  assert.equal(weary.effects[0].definitionId, 'pf1e-fatigued');
  assert.equal(weary.effects[0].duration.remaining, 50);
});

test('fear suppression leaves existing conditions intact and never stacks the same penalty twice', () => {
  const actor = caster(fixture().state);
  const derived = (...ids) => ruleset.actor.derive(actor, { effects: ids.map(key => {
    const id = 'pf1e-' + key;
    return { ...ruleset.statuses.definitions.find(s => s.id === id), definitionId: id };
  }), fear: true });
  const baseline = derived();
  assert.equal(derived('frightened', 'shaken').combat.meleeAttack, baseline.combat.meleeAttack - 2);
  assert.equal(derived('remove-fear', 'panicked').combat.meleeAttack, baseline.combat.meleeAttack);
  assert.equal(derived('remove-fear', 'shaken').saves.will, baseline.saves.will + 4);
  const protectedHero = derived('spell-heroism-greater', 'frightened');
  assert.equal(protectedHero.defense.immunities.includes('恐惧'), true);
  assert.equal(protectedHero.combat.meleeAttack, baseline.combat.meleeAttack);
});

test('temporary spell HP has a separate balance, absorbs damage, expires and undoes without overwriting the manual pool', t => {
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = extended('false-life', 2);
  world(state).actors[0].system.runtime.health.temp = 3;
  const base = currentStats(state).health.current;
  const powered = cast(state, payload).state;
  const pool = s => caster(s).effects[0].source.pool.remaining;
  assert.equal(pool(powered), 6);
  assert.equal(currentStats(powered).health.temp, 9);
  const fire = { ...payload, spellId: 'chm-spell-火球术', resolutionId: 'fire', targetPoint: { x: 10, y: 10 } };
  const burnt = cast(powered, fire).state;
  assert.equal(pool(burnt), 1);
  assert.equal(currentStats(burnt).health.current, base);
  assert.equal(currentStats(burnt).health.temp, 4);
  const hurt = cast(burnt, { ...fire, resolutionId: 'fire2' }).state;
  assert.equal(currentStats(hurt).health.current, base - 1);
  assert.equal(currentStats(hurt).health.temp, 0);
  assert.throws(() => undo(burnt, payload), /余量/);
  const restored = undo(burnt, fire).state;
  assert.equal(pool(restored), 6);
  assert.equal(caster(restored).system.runtime.health.temp, 3);
  assert.equal(currentStats(undo(restored, payload).state).health.temp, 3);
  world(burnt).actors[0].effects = [];
  assert.equal(currentStats(burnt).health.temp, 3);
});

test('temporary Constitution changes real HP and retains the wound when it ends', t => {
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = extended('bears-endurance', 2);
  const base = currentStats(state).health.current;
  const powered = cast(state, { ...payload, targetIds: ['wizard'] }).state;
  const fire = { ...payload, spellId: 'chm-spell-火球术', resolutionId: 'fire', targetPoint: { x: 10, y: 10 } };
  const burnt = cast(powered, fire).state;
  assert.equal(currentStats(burnt).health.current, base + 10 - 5);
  assert.equal(caster(burnt).system.runtime.health.current, base - 5);
  world(burnt).actors[0].effects = [];
  assert.equal(currentStats(burnt).health.current, base - 5);
});

test('protection from energy covers the right energy first, includes independent tokens and refunds exactly once', t => {
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = extended('protection-from-energy', 3);
  payload.targetIds = ['victim'];
  assert.throws(() => cast(state, payload), /能量/);
  world(state).actors[1].system.defense.resistances.fire = 2;
  const fire = { ...payload, spellId: 'chm-spell-火球术', resolutionId: 'fire', targetPoint: { x: 10, y: 10 } };
  delete fire.targetIds;
  const actor = (s, id = 'victim') => resolveTokenActor(world(s), id, { ruleset }).actor;
  const pool = s => actor(s).effects[0].source.pool;
  const guarded = cast(state, { ...payload, energyType: 'fire' }).state;
  const fresh = cast(guarded, fire).state;
  assert.equal(pool(fresh).remaining, 55);
  assert.equal(actor(fresh).system.runtime.health.current, 50);
  assert.equal(actor(fresh, 'other').system.runtime.health.current, 47);
  const reset = undo(fresh, fire).state;
  assert.equal(pool(reset).remaining, 60);
  scene(guarded).tokens.find(t => t.id === 'victim').actorDelta.effects[0].source.pool.remaining = 2;
  const spent = cast(guarded, fire).state;
  assert.equal(actor(spent).system.runtime.health.current, 49);
  assert.equal(pool(spent).remaining, 0);
  const cold = cast(state, { ...payload, energyType: 'cold' }).state;
  assert.equal(actor(cast(cold, fire).state).system.runtime.health.current, 47);
});

test('chain lightning respects target order, range from primary, shared damage and secondary DC', t => {
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = extended('chain-lightning', 6);
  payload.targetIds = ['other', 'victim'];
  const victims = report(cast(state, payload).state).targets;
  assert.equal(victims[0].tokenId, 'other');
  assert.equal(victims[0].check.dc - victims[1].check.dc, 2);
  assert.equal(victims[0].appliedDamage, 5);
  assert.deepEqual(victims[0].damageSegments[0].roll, victims[1].damageSegments[0].roll);
  scene(state).tokens.find(t => t.id === 'victim').x = 21;
  assert.throws(() => cast(state, payload), /次要目标/);
});

test('a second save or status is evaluated per victim and does not zero the first hit', t => {
  t.after(() => registerPf1eSpells([]));
  const psychic = extended('mind-thrust-vi', 6);
  psychic.payload.targetIds = ['victim'];
  const entry = report(cast(psychic.state, psychic.payload).state).targets[0];
  assert.equal(entry.appliedDamage, 5);
  assert.deepEqual(entry.appliedStatuses.map(s => s.statusId), ['pf1e-exhausted', 'pf1e-stunned']);
  const touch = extended('synapse-overload', 4);
  touch.payload.targetIds = ['victim'];
  const saved = report(cast(touch.state, touch.payload, hit).state).targets[0];
  assert.equal(saved.spellChecks[1].saveSucceeded, true);
  assert.equal(saved.appliedDamage, 5);
  assert.equal(saved.appliedStatuses.length, 0);
  const cry = extended('banshee-blast', 6);
  cry.payload.targetPoint = { x: 15, y: 10 };
  const hits = report(cast(cry.state, cry.payload).state).targets;
  assert.equal(hits.length, 2);
  for (const target of hits) {
    assert.equal(target.spellChecks.length, 2);
    assert.equal(target.appliedStatuses[0].statusId, 'pf1e-panicked');
  }
  const avoid = report(cast(cry.state, cry.payload, hit).state).targets;
  assert.ok(avoid.every(t => !t.spellChecks && t.appliedDamage === 2 && t.appliedStatuses.length === 0));
});

const startCombat = (state, participants) => applyWorldOperations(state, [{ type: 'combat.replace', payload: {
  combatSystem: { schemaVersion: 1, combat: participants && { id:'test-combat', state:'active', round:1, turnIndex:0,
    combatants: participants.map(tokenId => ({ tokenId })) } },
} }], context).state;
const advance = (state, opts = {}) => applyWorldOperations(state, [{ type: 'combat.advance' }], { ...context, ...opts }).state;

test('ongoing spell damage has no out-of-combat timer, only ticks once per participating round and costs no more slots', t => {
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = extended('acid-arrow', 2);
  world(state).actors[0].system.spellcasting.casterLevel = 6;
  payload.targetIds = ['victim'];
  const target = s => resolveTokenActor(world(s), 'victim', { ruleset }).actor;
  const hp = s => target(s).system.runtime.health.current;
  const clock = s => target(s).effects[0].duration.remaining;
  const active = cast(state, payload, hit).state;
  assert.equal(hp(active), 48);
  assert.equal(clock(active), 2);
  const idle = advance(startCombat(active, ['other']));
  assert.equal(hp(idle), 48);
  const partial = advance(startCombat(idle, ['wizard','victim']));
  assert.equal(clock(partial), 2);
  const first = advance(partial);
  assert.equal(hp(first), 46);
  assert.equal(clock(first), 1);
  assert.equal(report(first).parentCast, payload.resolutionId);
  assert.equal(report(first).resourceConsumed, null);
  assert.equal(costLeft(first, 2), 1);
  assert.throws(() => undo(first, payload), { code: 'spell_has_followups' });
  assert.equal(hp(undo(first, { ...payload, resolutionId: report(first).resolutionId }).state), 48);
  const suspended = JSON.parse(JSON.stringify(startCombat(first, null)));
  assert.throws(() => advance(suspended), { code: 'combat_not_active' });
  assert.equal(clock(suspended), 1);
  const last = advance(startCombat(suspended, ['victim']));
  assert.equal(hp(last), 44);
  assert.equal(clock(last), 0);
  assert.equal(hp(advance(last)), 44);
});

test('fire goes out on a later save and a GM can cancel a persistent effect before combat', t => {
  t.after(() => registerPf1eSpells([]));
  const { state, payload } = extended('spontaneous-immolation', 2);
  payload.targetIds = ['victim'];
  const burnt = cast(state, payload).state;
  const actor = s => resolveTokenActor(world(s), 'victim', { ruleset }).actor;
  assert.equal(actor(burnt).effects.length, 1);
  const first = advance(startCombat(burnt, ['victim']));
  assert.equal(actor(first).system.runtime.health.current, 46);
  const saved = advance(first, hit);
  assert.equal(actor(saved).effects.length, 0);
  assert.equal(actor(advance(saved)).system.runtime.health.current, 46);
  scene(burnt).tokens.find(t => t.id === 'victim').actorDelta.effects = [];
  assert.equal(actor(advance(startCombat(burnt, ['victim']))).system.runtime.health.current, 47);
});

test('metamagic uses only selected feats, keeps saves natural and calculates effective level after surcharges', () => {
  const { state, payload } = fixture();
  payload.targetPoint = { x:10, y:10 };
  const boosted = { ...payload, metamagic:['empower'], slotLevel:5 };
  assert.throws(() => cast(state, boosted), { code:'metamagic_unavailable' });
  world(state).actors[0].system.features = ['法术升阶','法术强效','法术极效','法术增远','法术扩展'].map(name=>({id:'chm-feat-'+name, name, enabled:true}));
  const original = previewSpellCast(state,payload,context);
  assert.equal(original.slotLevel,3);
  assert.ok(original.slotOptions.some(o=>o.metamagic?.includes('empower') && o.slotLevel===5));
  const high = previewSpellCast(state,boosted,context);
  assert.equal(high.dc,original.dc);
  assert.equal(high.effectiveLevel,3);
  assert.equal(high.resource.spellLevel,5);
  assert.throws(() => cast(state,{ ...boosted, slotLevel:4 }), { code:'metamagic_level' });
  assert.throws(() => cast(state,{ ...boosted, metamagic:['empower','empower'] }), { code:'metamagic_unavailable' });
  assert.throws(() => cast(state,{ ...boosted, heighten:true }), { code:'heighten_unavailable' });
  const plus = previewSpellCast(state, { ...boosted, slotLevel:6,heighten:true },context);
  assert.equal(plus.effectiveLevel,4);
  assert.equal(plus.dc,original.dc+1);
  const big = previewSpellCast(state, { ...boosted, slotLevel:7, metamagic:['widen','enlarge'] },context);
  assert.equal(big.action.targeting.sizeMeters,original.action.targeting.sizeMeters*2);
  assert.equal(big.action.rangeMeters,original.action.rangeMeters*2);
  for (const [list,slotLevel,damage] of [[['empower'],5,7],[['maximize'],6,30],[['empower','maximize'],8,32]]) {
    const request = { ...payload,slotLevel,metamagic:list };
    const done = cast(state,request).state;
    assert.equal(costLeft(done,3),2);
    assert.equal(costLeft(done,slotLevel),1);
    for(const target of report(done).targets) {
      assert.equal(target.check.natural,1);
      assert.equal(target.appliedDamage,damage);
      assert.ok(target.damageSegments[0].roll.metamagic);
    }
    assert.equal(costLeft(undo(done,request).state,slotLevel),2);
  }
});

test('mass healing reverses against undead within the same cast, rolls one amount, and undo restores both targets and the one slot', () => {
  const {state,payload} = extended('cure-moderate-wounds-mass',3);
  payload.targetIds = ['victim','other'];
  scene(state).tokens.find(t => t.id === 'other').actorDelta = { system:{ identity:{ creatureType:'不死生物' } } };
  let dice = 0;
  const result = cast(state,payload,{rng(lo,hi) { if (hi === 9) { dice++; return 4; } return lo; }}).state;
  assert.equal(dice,2);
  const [living, undead] = report(result).targets;
  assert.equal(living.totalHealing,13);
  assert.equal(undead.totalDamage,13);
  assert.equal(undead.check.kind,'save');
  const hp = s => payload.targetIds.map(id => resolveTokenActor(world(s),id,{ruleset}).actor.system.runtime.health.current);
  assert.deepEqual(hp(result),[63,37]);
  assert.equal(costLeft(result,3),1);
  const before = undo(result,payload).state;
  assert.deepEqual(hp(before),[50,50]);
  assert.equal(costLeft(before,3),2);
});

test('positive touch needs a hit and save against undead, negative touch heals them, harm cannot drop a creature below 1', () => {
  const use = (spec,kind,rng) => {
    spec.payload.targetIds=['victim'];
    world(spec.state).actors[1].system.identity.creatureType=kind;
    return report(cast(spec.state,spec.payload,{rng}).state).targets[0];
  };
  const touch = use(fixture('chm-spell-治疗轻伤'),'不死生物',hit.rng);
  assert.equal(touch.totalDamage,3);
  assert.deepEqual(touch.spellChecks.map(c=>c.kind),['attack','save']);
  assert.equal(use(extended('inflict-light-wounds'),'亡灵',context.rng).totalHealing,6);
  assert.equal(use(extended('harm',6),'亡灵',context.rng).totalHealing,50);
  const rolls=[15,1];
  assert.equal(use(extended('harm',6),'人类',()=>rolls.shift()).totalDamage,49);
  assert.equal(use(extended('cure-serious-wounds',3),'构装体',context.rng).immune,'构装体');
});

test('barkskin scales its enhancement, stacks with inherent armor and stays off touch AC', () => {
  for (const [cl,n] of [[3,2],[5,2],[6,3],[9,4],[12,5],[20,5]]) {
    const {state,payload}=fixture('chm-spell-树肤术',{casterLevel:cl});
    payload.targetIds=['victim'];
    world(state).actors[1].system.defense.naturalArmorBonus=4;
    const before=ruleset.actor.derive(world(state).actors[1]).defense;
    const result=cast(state,payload).state;
    const actor=resolveTokenActor(world(result),'victim',{ruleset}).actor;
    const {statuses:effects}=resolveStatuses({schemaVersion:4,statusDefinitions:world(result).statusDefinitions,actors:[actor],tokens:scene(result).tokens}, {actor,token:scene(result).tokens[1],ruleset});
    const after=ruleset.actor.derive(actor,{effects}).defense;
    assert.equal(after.ac,before.ac+n);
    assert.equal(after.touchAc,before.touchAc);
    assert.equal(after.flatFootedAc,before.flatFootedAc+n);
  }
});

test('mirror image rolls once, consumes different images across a flurry including near misses, and reverses with the attack', () => {
  const {state,payload}=fixture('chm-spell-镜影术');
  const enemy = world(state).actors[1];
  enemy.system.actions = [structuredClone(ruleset.actions.presets.find(a => a.id === 'pf1e-longsword'))];
  enemy.system.combat.bab = 6;
  const active = cast(state,payload).state;
  const count = s => caster(s).effects.find(e => e.source?.pool?.kind==='images').source.pool.remaining;
  assert.equal(count(active),2);
  const attack={ sceneId:payload.sceneId,actionId:'pf1e-longsword',resolutionId:'miss',casterTokenId:'victim',targetTokenId:'wizard',action:'resolve',fullAttack:true };
  const p=previewWeaponAttack(active,attack,context);
  assert.match(p.tacticalNotes.join(''),/剩余 2/);
  const rolls=[18,2,p.check.targetValue-p.attackBonuses[1]-4];
  const result=applySceneWeapon(active,attack,{...context,rng(lo,hi){const n=rolls.shift();assert.ok(n>=lo && n<hi,String(n));return n;}});
  assert.equal(count(result.state),0);
  assert.equal(result.result.appliedDamage,0);
  assert.deepEqual(result.result.checks.map(c=>c.image?.before),[2,1]);
  const restored=applySceneWeapon(result.state,{...attack,action:'undo'},context).state;
  assert.equal(count(restored),2);
  assert.equal(undo(restored,payload).state.preferences.worldV2.actors[0].effects.length,0);
});

test('blur checks after the AC hit, Blind-Fight retries once and improved precise shot ignores partial concealment', () => {
  const {state,payload}=extended('blur',2);
  payload.targetIds=['victim'];
  const hero=world(state).actors[0];
  hero.system.actions.push(...structuredClone(ruleset.actions.presets.filter(a=>['pf1e-longsword','pf1e-longbow'].includes(a.id))));
  hero.system.combat.bab=10;
  const active=cast(state,payload).state;
  const attack={sceneId:payload.sceneId,actionId:'pf1e-longsword',resolutionId:'miss',casterTokenId:'wizard',targetTokenId:'victim',action:'resolve'};
  assert.equal(previewWeaponAttack(active,attack,context).check.missChance,20);
  const run = (a,rolls) => applySceneWeapon(active,a,{...context,rng(lo,hi){
    const n=rolls.shift();assert.ok(n>=lo && n<hi,String(n));return n;
  }}).result.checks[0];
  assert.equal(run(attack,[15,20]).hit,false);
  world(active).actors[0].system.features.push({id:'chm-feat-盲斗',name:'盲斗',enabled:true},{id:'chm-feat-精通精准射击',name:'精通精准射击',enabled:true});
  const reroll=run(attack,[15,5,60,2]);
  assert.equal(reroll.hit,true);
  assert.deepEqual(reroll.concealment.rolls,[5,60]);
  assert.equal(run({...attack,actionId:'pf1e-longbow'},[15,4]).hit,true);
});

test('size spells require consent or saves, adjust attributes, combat, dice and reach, and counter the opposite effect', () => {
  const {state,payload} = extended('enlarge-person');
  payload.targetIds=['wizard'];
  const resize = { ...payload,effectChoice:'willing' };
  const reduce = compilePf1eSpell({id:'pf1e-spell-reduce-person',name:'缩小术',spellLevel:1,spellLevels:{法师:1}});
  const hero=world(state).actors[0];
  const enlarge = hero.system.actions.find(a => a.id === payload.spellId);
  registerPf1eSpells([enlarge,reduce]);
  hero.system.actions.push(reduce,structuredClone(ruleset.actions.presets.find(a => a.id === 'pf1e-longsword')));
  assert.equal(previewSpellCast(state,payload,context).effectOptions.length,2);
  assert.throws(()=>cast(state,payload),{code:'invalid_spell_option'});
  assert.equal(costLeft(state,1),2);
  const resisted=cast(state,{...payload,effectChoice:'resist'},hit).state;
  assert.equal(report(resisted).targets[0].check.saveSucceeded,true);
  assert.equal(caster(resisted).effects.length,0);
  const enlarged=cast(state,resize).state;
  const stats=s=>{
    const actor=caster(s);
    const {statuses:effects}=resolveStatuses({schemaVersion:4,statusDefinitions:world(s).statusDefinitions,actors:[actor],tokens:scene(s).tokens},
      {actor,token:scene(s).tokens[0],ruleset});
    return ruleset.actor.derive(actor,{effects});
  };
  const base=stats(state), big=stats(enlarged);
  assert.equal(big.size,'large');
  assert.equal(big.abilities.str.score,base.abilities.str.score+2);
  assert.equal(big.abilities.dex.score,base.abilities.dex.score-2);
  assert.equal(big.defense.ac,base.defense.ac-2);
  assert.equal(big.combat.meleeAttack,base.combat.meleeAttack);
  assert.equal(big.combat.cmb,base.combat.cmb+2);
  assert.equal(big.combat.reachFeet,10);
  const strike = {sceneId:payload.sceneId,actionId:'pf1e-longsword',casterTokenId:'wizard',targetTokenId:'victim'};
  const p=previewWeaponAttack(enlarged,strike,context);
  assert.equal(p.rangeMeters,3);
  assert.match(p.damage[0].formula,/^2d6/);
  const shrink={...resize,spellId:reduce.id,resolutionId:'shrink'};
  const cancelled=cast(enlarged,shrink).state;
  assert.equal(stats(cancelled).size,'medium');
  assert.equal(stats(undo(cancelled,shrink).state).size,'large');
  const small=cast(state,shrink).state;
  assert.equal(stats(small).size,'small');
  assert.match(previewWeaponAttack(small,strike,context).damage[0].formula,/^1d6/);
  assert.equal(caster(small).system.identity.size,'medium');
});

test('extended metamagic options handle caps, repeat saves, nonlethal, damage riders, available slots and actual payment', () => {
  const {state,payload}=fixture('chm-spell-火球术',{casterLevel:13});
  payload.targetPoint={x:10,y:10};
  const hero=world(state).actors[0];
  hero.system.features=['法术升阶','法术强效','强化法术','法术极效','法术扩展','顽强法术','慈悯法术','晕眩法术','闪耀法术','法术穿刺','霜冻法术'].map(name=>({id:'chm-feat-'+name,name,enabled:true}));
  const choice=(...metamagic)=>({...payload,metamagic,slotLevel:4});
  const p=previewSpellCast(state,choice('intensify'),context);
  assert.equal(p.action.effects.damage[0].formula,'13d6');
  assert.ok(p.slotOptions.some(o=>o.metamagic?.includes('intensify')&&o.metamagic.includes('persistent')));
  assert.ok(p.slotOptions.length < 250);
  assert.throws(()=>cast(state,choice('rime')),{code:'metamagic_unavailable'});
  const gentle={...choice('merciful'),slotLevel:3};
  const nonlethal=cast(state,gentle).state;
  assert.equal(report(nonlethal).targets[0].damageSegments[0].woundType,'B');
  assert.equal(costLeft(nonlethal,3),1);
  assert.equal(costLeft(undo(nonlethal,gentle).state,3),2);
  const strong={...choice('intensify','persistent','flare'),slotLevel:7};
  let saves=0;
  const done=cast(state,strong,{rng(lo,hi){return hi===21 && saves++%2===0 ? 20 : lo;}}).state;
  for(const t of report(done).targets){
    assert.equal(t.check.initialSave.natural,20);
    assert.equal(t.check.saveSucceeded,false);
    assert.equal(t.totalDamage,13);
    assert.equal(t.applyStatuses.find(o=>o.statusId==='pf1e-dazzled').duration.value,3);
  }
  const daze={...choice('dazing'),slotLevel:6};
  assert.ok(report(cast(state,daze).state).targets[0].applyStatuses.some(o=>o.statusId==='pf1e-dazed'));
  assert.ok(!report(cast(state,daze,hit).state).targets[0].applyStatuses.some(o=>o.statusId==='pf1e-dazed'));
});

test('volley assignment follows target order, checks distance, spends once and reverses both targets', () => {
  const { state, payload } = fixture('pf1e-magic-missile', { casterLevel:9 });
  const plan = { ...payload, targetIds:['other','victim'] };
  const preview = previewSpellCast(state,plan,context);
  assert.deepEqual(preview.volley.targets,[{id:'other',count:3,first:1},{id:'victim',count:2,first:4}]);
  for (const projectiles of [[], [5], [0,5], [1.5,3.5], [1,3], [4,3], ['2',3]]) {
    assert.throws(() => cast(state,{...plan,projectiles}), { code:'invalid_volley' });
  }
  assert.throws(() => cast(state,{...plan,sharpDiscs:[2]}), {code:'invalid_volley'});
  assert.equal(costLeft(state,1),2);
  const done = cast(state,{...plan,projectiles:[1,4]}).state;
  assert.deepEqual(report(done).targets.map(t=>[t.tokenId,t.totalDamage]),[['other',2],['victim',8]]);
  assert.equal(costLeft(done,1),1);
  const restored = undo(done,payload).state;
  assert.equal(costLeft(restored,1),2);
  for (const id of plan.targetIds) assert.equal(resolveTokenActor(world(restored), id, {ruleset}).actor.system.runtime.health.current,50);
  scene(state).tokens.find(t=>t.id==='other').x = 17;
  assert.throws(()=>cast(state,plan),{code:'spell_targets_apart'});
});

test('scorching rays resolve distinct attacks after one resistance check per creature', () => {
  const { state,payload } = fixture('chm-spell-灼热射线',{casterLevel:11});
  payload.targetIds=['victim','other'];
  world(state).actors.find(a=>a.id==='actor-gob').system.defense.sr=12;
  let attempts=0;
  const done=cast(state,payload,{rng:(min,max)=>max===21 ? (++attempts,15) : min}).state;
  assert.equal(attempts,5);
  assert.ok(report(done).targets.every(t=>t.srCheck.passed));
  assert.equal(costLeft(done,2),1);
  assert.deepEqual(report(done).targets.map(t=>[t.spellChecks?.length||1,t.totalDamage]),[[2,8],[1,4]]);
  const one = cast(state,{...payload,targetIds:['victim']},{rng:(min,max)=>max===21 ? 15 : min}).state;
  assert.equal(report(one).targets[0].spellChecks.length,3);
  assert.equal(report(one).targets[0].totalDamage,12);
});

test('split stone discuses retain independently selected edges and hellfire uses one CL cap per ray', t => {
  t.after(()=>registerPf1eSpells([]));
  const hit = {rng:(min,max)=>max===21 ? 15 : min};
  const {state,payload} = modifierFixture('stone-discus',11);
  const plan = {...payload,targetIds:['other','victim'],sharpDiscs:[1,3]};
  assert.throws(()=>cast(state,{...plan,sharpDiscs:[1,1]}),{code:'invalid_volley'});
  assert.deepEqual(report(cast(state,plan,hit).state).targets.map(t=>t.damageSegments.map(d=>d.damageType.split('/')[0])),
    [['挥砍','钝击'],['挥砍']]);
  const hell = modifierFixture('hellfire-ray',19);
  const done = cast(hell.state,{...hell.payload,targetIds:['victim']},hit).state;
  assert.equal(report(done).targets[0].totalDamage,45);
});

test('true strike is a single attack charge including misses, full attacks, spell rays and undo', t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=modifierFixture('true-strike',11);
  const actor=world(state).actors[0];
  actor.system.actions.push(structuredClone(ruleset.actions.presets.find(a=>a.id==='pf1e-longsword')),
    structuredClone(items.find(a=>a.id==='chm-spell-灼热射线')));
  actor.system.combat.bab=6;
  const attack={ sceneId:payload.sceneId, actionId:'pf1e-longsword',resolutionId:'swing',casterTokenId:'wizard',
    targetTokenId:'victim',action:'resolve',fullAttack:true };
  const base=previewWeaponAttack(state,attack,context).attackBonuses;
  const active=cast(state,payload).state;
  const left=s=>caster(s).effects.find(e=>e.source?.pool?.kind==='strike').source.pool.remaining;
  const boosted=[base[0]+20,base[1]];
  assert.equal(left(active),1);
  assert.deepEqual(previewWeaponAttack(active,attack,context).attackBonuses,boosted);
  assert.equal(left(active),1);
  const miss=applySceneWeapon(active,attack,context);
  assert.deepEqual(miss.result.checks.map(c=>c.modifier),boosted);
  assert.ok(miss.result.checks.every(c=>!c.hit));
  assert.equal(left(miss.state),0);
  assert.deepEqual(previewWeaponAttack(miss.state,attack,context).attackBonuses,base);
  const restored=applySceneWeapon(miss.state,{...attack,action:'undo'},context).state;
  assert.equal(left(restored),1);
  const rays={...payload,spellId:'chm-spell-灼热射线',resolutionId:'rays',targetIds:['victim']};
  const shot=cast(restored,rays).state;
  const checks=report(shot).targets[0].spellChecks;
  assert.deepEqual(checks.map(c=>c.modifier),[checks[2].modifier+20, checks[2].modifier, checks[2].modifier]);
  assert.equal(left(shot),0);
  const back=undo(shot,rays).state;
  assert.equal(left(back),1);
  assert.equal(costLeft(back,2),1);
});

test('HP conditions and the sheet agree when temporary Constitution prevents dying or staggering',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=modifierFixture('bears-endurance');
  const active=cast(state,payload).state;
  const actor=world(active).actors[0];
  const statuses=()=>resolveStatuses({schemaVersion:4,statusDefinitions:world(active).statusDefinitions,actors:[actor],tokens:[]},{actor,ruleset}).statuses;
  actor.system.runtime.health.current=-5;
  assert.equal(currentStats(active).health.current,5);
  assert.equal(statuses().some(s=>s.definitionId==='derived-dying'),false);
  actor.system.runtime.health.nonlethal=5;
  assert.equal(statuses().some(s=>s.definitionId==='derived-staggered'),true);
  actor.effects=[];
  assert.equal(statuses().some(s=>s.definitionId==='derived-dying'),true);
});

function spellTargetStats(state, id='victim') {
  const actor=resolveTokenActor(world(state),id,{ruleset}).actor;
  const token=scene(state).tokens.find(t=>t.id===id);
  const { statuses:effects }=resolveStatuses({schemaVersion:4,statusDefinitions:world(state).statusDefinitions,actors:[actor],tokens:[token]}, {actor,token,ruleset});
  return { ...ruleset.actor.derive(actor,{effects}), effects };
}

test('rolled single-spell penalties use the worst result, a minimum score of one and the right save',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('ray-of-enfeeblement');
  payload.targetIds=['victim'];
  const base=spellTargetStats(state).abilities.str.score;
  const got=cast(state,payload,hit).state;
  assert.equal(spellTargetStats(got).abilities.str.score,base-1);
  const rolls=[19,1,6];
  const stronger={...payload,resolutionId:'roll-2'};
  const both=cast(got,stronger,{rng:()=>rolls.shift()}).state;
  assert.equal(rolls.length,0);
  assert.equal(spellTargetStats(both).abilities.str.score,Math.max(1,base-8));
  assert.equal(spellTargetStats(undo(both,stronger).state).abilities.str.score,base-1);
  const touch=extended('touch-of-idiocy');
  const enemy=world(touch.state).actors[1];
  Object.assign(enemy.system.attributes,{wis:4,int:7,cha:11});
  const affected=cast(touch.state,{...touch.payload,targetIds:['victim']},{rng:(lo,hi)=>hi===21 ? 18 : hi-1}).state;
  const {abilities:a}=spellTargetStats(affected);
  assert.deepEqual([a.wis.score,a.int.score,a.cha.score],[1,1,5]);
});

test('sleep selects the lowest HD nearest the origin, wakes from damage, and restores on undo',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('sleep');
  world(state).actors[1].system.identity.level=3;
  payload.targetPoint={x:11,y:10};
  const preview=previewSpellCast(state,payload,context);
  assert.deepEqual(preview.targetIds,['other']);
  const slept=cast(state,payload).state;
  const sleeping=s=>spellTargetStats(s,'other').effects.some(fx=>fx.definitionId==='pf1e-sleeping');
  assert.equal(sleeping(slept),true);
  const hit={...payload,spellId:'pf1e-magic-missile',targetIds:['other'],resolutionId:'wake'};
  const awake=cast(slept,hit).state;
  assert.equal(sleeping(awake),false);
  assert.equal(sleeping(undo(awake,hit).state),true);
  scene(state).tokens.find(t=>t.id==='other').actorDelta={system:{identity:{level:4}}};
  assert.deepEqual(previewSpellCast(state,payload,context).targetIds,['victim']);
});

test('power words, color spray and selectable blindness use target HP, HD and independent clocks',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('power-word-blind');
  const run=()=>cast(state,{...payload,targetIds:['victim']}).state;
  assert.ok(spellTargetStats(run()).effects.find(f=>f.definitionId==='pf1e-blinded').indefinite);
  const hp=scene(state).tokens.find(t=>t.id==='victim').actorDelta.system;
  hp.runtime.health.current=70;
  assert.equal(spellTargetStats(run()).effects.find(f=>f.definitionId==='pf1e-blinded').duration.remaining,20);
  world(state).actors[1].system.health.max=250;
  hp.runtime.health.current=220;
  assert.equal(report(run()).targets[0].skipped,true);
  const colors=extended('color-spray');
  world(colors.state).actors[1].system.identity.level=2;
  const painted=cast(colors.state,{...colors.payload,targetPoint:{x:13,y:10},targetIds:['victim']}).state;
  const ops=report(painted).targets[0].applyStatuses;
  assert.deepEqual(ops.map(op=>[op.statusId,op.duration?.value]),[
    ['pf1e-stunned',4],['pf1e-blinded',3],['pf1e-unconscious',2],['pf1e-prone',undefined]]);
  const disable=extended('blindness-deafness');
  assert.throws(()=>cast(disable.state,{...disable.payload,targetIds:['victim']}),{code:'invalid_spell_option'});
  const deaf=cast(disable.state,{...disable.payload,targetIds:['victim'],effectChoice:'deaf'}).state;
  assert.equal(spellTargetStats(deaf).combat.initiative,spellTargetStats(disable.state).combat.initiative-4);
});

test('searing light and sunburst use the actual target creature kind including independent tokens',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=modifierFixture('searing-light',12);
  payload.targetIds=['victim'];
  const enemy=world(state).actors[1].system.identity;
  for (const [kind,dice] of [['类人生物','5d8'],['不死生物','10d6'],['构装体','5d6']]) {
    enemy.creatureType=kind;
    const result=report(cast(state,payload,hit).state).targets[0];
    assert.equal(result.damageSegments[0].formula,dice);
  }
  const solar=fixture('chm-spell-阳炎爆',{casterLevel:16});
  scene(solar.state).tokens.find(t=>t.id==='other').actorDelta={system:{identity:{creatureType:'不死生物'}}};
  const plan={...solar.payload,targetIds:['victim','other'],targetPoint:{x:10,y:10}};
  const data=report(cast(solar.state,plan).state);
  assert.deepEqual(data.targets.map(t=>t.totalDamage),[6,16]);
});

test('vampiric touch grants only the caster temporary HP based on dealt damage and reverses both actors',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=modifierFixture('vampiric-touch',12);
  payload.targetIds=['victim'];
  const done=cast(state,payload,hit).state;
  assert.equal(report(done).targets[0].totalDamage,6);
  assert.equal(spellTargetStats(done).health.current,44);
  assert.equal(currentStats(done).health.temp,6);
  assert.equal(caster(done).effects[0].duration.remaining,600);
  const back=undo(done,payload).state;
  assert.equal(currentStats(back).health.temp,0);
  assert.equal(spellTargetStats(back).health.current,50);
  assert.equal(currentStats(cast(state,payload).state).health.temp,0);
  scene(state).tokens.find(t=>t.id==='victim').actorDelta.system.runtime.health.current=1;
  const max=1+spellTargetStats(state).abilities.con.score;
  const drained=cast(state,payload,{rng:(lo,hi)=>hi===21?18:hi-1}).state;
  assert.equal(currentStats(drained).health.temp,max);
});

test('spell continuations keep the original slot, stop between combats, and refund in reverse order', t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('fire-breath',2);
  payload.targetPoint={x:14,y:10};
  payload.targetIds=['victim'];
  const first=cast(startCombat(state,['wizard']),payload).state;
  const uses=s=>caster(s).effects.find(e=>e.source?.pool?.kind==='repeat');
  assert.equal(report(first).targets[0].totalDamage,4);
  assert.equal(uses(first).source.pool.remaining,2);
  assert.equal(costLeft(first,2),1);
  const next={...payload,repeatOf:payload.resolutionId,resolutionId:'second'};
  assert.throws(()=>cast(first,next),{code:'spell_repeat_used'});
  const between=startCombat(first,null);
  assert.equal(uses(between).duration.remaining,5);
  const turn=advance(first);
  assert.equal(uses(turn).duration.remaining,4);
  const view=previewSpellCast(turn,next,context);
  assert.equal(view.action.effects.damage[0].formula,'2d6');
  assert.equal(view.resource.type,'repeat');
  assert.equal(view.repeat.remaining,2);
  assert.throws(()=>cast(turn,{...next,slotLevel:3}),{code:'invalid_spell_repeat'});
  assert.throws(()=>cast(turn,{...next,repeatOf:'missing'}),{code:'invalid_spell_repeat'});
  const second=cast(turn,next).state;
  assert.equal(report(second).targets[0].totalDamage,2);
  assert.equal(costLeft(second,2),1);
  assert.throws(()=>undo(second,payload),{code:'spell_has_followups'});
  const last={...next,resolutionId:'third'};
  const third=cast(advance(second),last).state;
  assert.equal(report(third).targets[0].totalDamage,1);
  assert.equal(costLeft(third,2),1);
  assert.equal(uses(third).source.pool.remaining,0);
  assert.throws(()=>cast(advance(third),{...last,resolutionId:'fourth'}),{code:'invalid_spell_repeat'});
  assert.throws(()=>undo(third,next));
  const back=undo(undo(third,last).state,next).state;
  assert.equal(uses(back).source.pool.remaining,2);
  const all=undo(back,payload).state;
  assert.equal(costLeft(all,2),2);
  assert.equal(uses(all),undefined);
});

test('repeat spells can aim again after the last slot, and enforce unique targets',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('implosion',9);
  const hero=world(state).actors[0];
  hero.system.spellcasting.casterLevel=8;
  hero.system.runtime.spellSlots[9].current=1;
  payload.targetIds=['victim'];
  const first=cast(state,payload).state;
  assert.equal(costLeft(first,9),0);
  const second={...payload,resolutionId:'again',repeatOf:payload.resolutionId};
  assert.throws(()=>cast(first,second),{code:'spell_repeat_target'});
  const next=cast(first,{...second,targetIds:['other']}).state;
  assert.equal(report(next).targets[0].totalDamage,80);
  assert.equal(costLeft(next,9),0);
});

test('weather, element and shape select a reviewed spell branch before spending',t=>{
  t.after(()=>registerPf1eSpells([]));
  const pair=extended('call-lightning');
  const p={...pair.payload,targetIds:['victim'],effectChoice:'storm'};
  const view=previewSpellCast(pair.state,p,context);
  assert.equal(view.action.effects.damage[0].formula,'3d10');
  const first=cast(pair.state,p).state;
  const again={...p,targetIds:['other'],repeatOf:p.resolutionId,resolutionId:'a2',effectChoice:'ordinary'};
  assert.equal(previewSpellCast(first,again,context).action.effects.damage[0].formula,'3d6');
  const breath=extended('dragons-breath',4);
  const bolt=previewSpellCast(breath.state,{...breath.payload,effectChoice:'electricity',targetPoint:{x:12,y:10}},context);
  assert.equal(bolt.action.targeting.mode,'line');
  assert.equal(bolt.action.effects.damage[0].damageType,'电击');
  assert.equal(bolt.action.targeting.sizeMeters,18);
});

test('aligned area and ray spells distinguish allies, unknown, neutral and outsider alignment, then apply SR and saves',t=>{
  t.after(()=>registerPf1eSpells([]));
  const run=(alignment,creatureType,key='holy-smite')=>{
    const {state,payload}=extended(key);
    Object.assign(world(state).actors[1].system.identity,{alignment,creatureType});
    const bolt=key==='spear-of-purity';
    let attack=bolt;
    const done=cast(state,{...payload,...(bolt?{targetIds:['victim']}:{targetPoint:{x:10,y:10}})},{
      rng:(lo,hi)=>{if(hi===21 && attack){attack=false;return 17;}return lo;},
    }).state;
    return report(done).targets.find(s=>s.tokenId==='victim');
  };
  assert.equal(run('LG','类人生物').skipped,true);
  assert.equal(run('','异界生物').immune,'缺少阵营');
  const neutral=run('绝对中立','类人生物');
  assert.equal(neutral.appliedDamage,1);
  assert.equal(neutral.applyStatuses.length,0);
  const evil=run('CE','类人生物');
  assert.equal(evil.appliedDamage,2);
  assert.equal(evil.applyStatuses[0].statusId,'pf1e-blinded');
  const outsider=run('守序邪恶','异界生物','spear-of-purity');
  assert.equal(outsider.appliedDamage,5);
  assert.equal(outsider.applyStatuses[0].duration.value,1);
  assert.deepEqual(outsider.spellChecks.map(c=>c.kind),['attack','save']);
});

test('edict tiers use one save for all effects and undo restores a slain creature without replacing its HP',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=modifierFixture('holy-word',15);
  delete payload.targetIds;
  Object.assign(world(state).actors[1].system.identity,{alignment:'NE',creatureType:'类人生物',level:4});
  Object.assign(world(state).actors[0].system.identity,{alignment:'LG'});
  const run=(s,opts)=>cast(s,payload,opts).state;
  const killed=run(state);
  const victim=spellTargetStats(killed);
  assert.equal(victim.health.current,50);
  assert.equal(victim.health.dead,true);
  const effects=report(killed).targets.find(s=>s.tokenId==='victim').applyStatuses;
  assert.deepEqual(effects.map(s=>[s.statusId,s.duration?.value]),[
    ['pf1e-deafened',1],['pf1e-blinded',2],['pf1e-paralyzed',10],['pf1e-slain',undefined],
  ]);
  assert.equal(spellTargetStats(undo(killed,payload).state).health.dead,false);
  const saved=spellTargetStats(run(state,hit));
  assert.equal(saved.health.current,32);
  assert.equal(saved.health.dead,false);
  assert.equal(saved.effects.find(e=>e.definitionId==='pf1e-paralyzed').duration.remaining,1);
});

test('phantasmal killer checks disbelief first, power word kill respects HP and constructs',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('phantasmal-killer',4);
  payload.targetIds=['victim'];
  const run=(...rolls)=>cast(state,payload,{rng:()=>rolls.shift()}).state;
  assert.equal(spellTargetStats(run(20)).health.current,50);
  const pass=run(1,20,2,3,4);
  assert.equal(spellTargetStats(pass).health.current,41);
  assert.equal(report(pass).targets[0].spellChecks.length,2);
  assert.equal(spellTargetStats(run(1,1)).health.dead,true);
  const pw=fixture('chm-spell-真言术-死');
  const death=()=>spellTargetStats(cast(pw.state,{...pw.payload,targetIds:['victim']}).state);
  assert.equal(death().health.dead,true);
  world(pw.state).actors[1].system.identity.creatureType='构装体';
  assert.equal(death().health.dead,false);
});

test('prismatic spray uses two non-eight colors, independent saves and an HD-limited blind',()=>{
  const {state,payload}=fixture('chm-spell-虹光喷射');
  scene(state).tokens=scene(state).tokens.filter(t=>t.id!=='other');
  world(state).actors[1].system.identity.level=3;
  const rolls=[1,1,8,1,2,1,20];
  const done=cast(state,{...payload,targetPoint:{x:14,y:10}},{rng:(lo,hi)=>{
    const n=rolls.shift();assert.ok(n>=lo&&n<hi,n+' out of '+lo+','+hi);return n;
  }}).state;
  const target=report(done).targets.find(t=>t.tokenId==='victim');
  assert.deepEqual(target.damageSegments.map(s=>s.amount),[20,20]);
  assert.deepEqual(target.spellChecks.map(s=>s.saveSucceeded),[false,true]);
  assert.equal(target.applyStatuses[0].duration.value,2);
  assert.equal(rolls.length,0);
});

test('explosion of rot grants plants the extra die bonus and the matching reflex penalty',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('explosion-of-rot');
  const run=kind=>{
    world(state).actors[1].system.identity.creatureType=kind;
    return report(cast(state,{...payload,targetPoint:{x:10,y:10}}).state).targets.find(s=>s.tokenId==='victim');
  };
  const plant=run('植物'),human=run('类人生物');
  assert.equal(plant.appliedDamage,human.appliedDamage+5);
  assert.equal(plant.check.modifier,human.check.modifier-2);
});

test('a polymorph choice applies actual size and merged equipment, replaces only the old form, and survives undo', t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('beast-shape-iii');
  world(state).actors[0].system.defense.armorBonus=5;
  const hero=s=>spellTargetStats(s,'wizard');
  const before=hero(state);
  const options=previewSpellCast(state,payload,context).effectOptions;
  assert.equal(options.length,8);
  assert.throws(()=>cast(state,{...payload,effectChoice:'red-huge'}),{code:'invalid_spell_option'});
  const large=cast(state,{...payload,effectChoice:'animal-huge'}).state;
  const big=hero(large);
  assert.equal(big.size,'huge');
  assert.equal(big.abilities.str.score,before.abilities.str.score+6);
  assert.equal(big.abilities.dex.score,before.abilities.dex.score-4);
  assert.equal(big.defense.ac,before.defense.ac-5+6-2-2);
  assert.equal(big.combat.reachFeet,10);
  const replace={...payload,effectChoice:'magic-small',resolutionId:'replace'};
  const after=cast(large,replace).state;
  const small=hero(after);
  assert.equal(small.size,'small');
  assert.equal(small.abilities.dex.score,before.abilities.dex.score+4);
  assert.equal(small.abilities.str.score,before.abilities.str.score);
  assert.equal(caster(after).effects.length,1);
  const reverted=undo(after,replace).state;
  assert.equal(hero(reverted).size,'huge');
  assert.equal(hero(undo(reverted,payload).state).defense.ac,before.defense.ac);
});

test('polymorph normalizes a Large original and dragon form grants temporary CON HP, DR, immunity and vulnerability',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('form-of-the-dragon-iii');
  const system=world(state).actors[0].system;
  system.identity.size='large';
  const hero=s=>spellTargetStats(s,'wizard');
  const before=hero(state);
  const large=cast(state,{...payload,effectChoice:'red-huge'}).state;
  const big=hero(large);
  assert.equal(big.size,'huge');
  assert.equal(big.abilities.str.score,before.abilities.str.score+10-4);
  assert.equal(big.abilities.dex.score,before.abilities.dex.score+2);
  assert.equal(big.abilities.con.score,before.abilities.con.score+8-2);
  assert.equal(big.health.current,before.health.current+3*system.identity.level);
  assert.equal(big.health.max,before.health.max+3*system.identity.level);
  assert.match(big.defense.dr,/10\/魔法/);
  assert.deepEqual(big.defense.energyImmune,['fire']);
  assert.deepEqual(big.defense.vulnerable,['cold']);
  const back=hero(undo(large,payload).state);
  assert.equal(back.size,'large');
  assert.equal(back.health.current,before.health.current);
  assert.equal(back.health.max,before.health.max);
});

test('high elemental forms use their cast tier for immunity even when the caster chooses a smaller shape',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('elemental-body-iv');
  const after=cast(state,{...payload,effectChoice:'fire-small'}).state;
  const hero=spellTargetStats(after,'wizard');
  assert.equal(hero.size,'small');
  assert.equal(hero.defense.immuneCrit,true);
  assert.equal(hero.defense.immuneBleed,true);
  assert.equal(hero.defense.resistances.fire,20);
  assert.match(hero.defense.dr,/5\/—/);
});

test('jump, heightened awareness and flight affect the relevant check only, and grant the movement mode until removal',t=>{
  t.after(()=>registerPf1eSpells([]));
  for (const [cl,bonus] of [[4,10],[5,20],[9,30]]) {
    const {state,payload}=modifierFixture('jump',cl);
    const after=spellTargetStats(cast(state,payload).state,'wizard');
    const skill=after.checks.skills.find(s=>s.uses?.some(u=>u.id==='jump'));
    assert.equal(skill.uses[0].total-skill.total,bonus);
  }
  const alert=modifierFixture('heightened-awareness');
  const s=world(alert.state).actors[0].system;
  s.skills=[{id:'foo',name:'知识（奥秘）',ability:'int',ranks:1},{id:'bar',name:'知识（地方）',ability:'int',ranks:0}];
  const first=spellTargetStats(alert.state,'wizard').checks.skills;
  const last=spellTargetStats(cast(alert.state,alert.payload).state,'wizard').checks.skills;
  assert.equal(last[0].total,first[0].total+2);
  assert.equal(last[1].total,first[1].total);
  assert.ok(last.find(s=>s.name==='察觉'));
  const {state,payload}=fixture('chm-spell-飞行术');
  payload.targetIds=['wizard'];
  const fly=cast(state,payload).state;
  const speed=s=>ruleset.movement.describe(caster(s),{movementMode:'fly'});
  assert.equal(speed(fly).fly,true);
  assert.equal(speed(fly).speedFeet,60);
  assert.equal(speed(undo(fly,payload).state).fly,false);
});

test('dying participants stabilize only on their combat turn with natural 20, GM review and undo',()=>{
  const {state,payload}=fixture('chm-spell-稳定伤势');
  const foe=scene(state).tokens.find(t=>t.id==='victim').actorDelta;
  for(const t of scene(state).tokens.filter(t=>t.actorLink===false)) t.actorDelta.system.runtime.health.current=-7;
  foe.system.features=[{id:'chm-trait-难以杀死',name:'难以杀死'}];
  const h=(s,t)=>spellTargetStats(s,t).health;
  assert.equal(h(state).stabilize.penalty,3);
  const resting=advance(startCombat(state,['wizard']));
  assert.equal(h(resting).current,-7);
  const combat=startCombat(resting,['wizard','victim']);
  const failed=advance(combat);
  assert.equal(h(failed).current,-8);
  assert.equal(h(failed,'other').current,-7);
  assert.equal(report(failed).targets[0].check.natural,1);
  const back=applyWorldOperations(failed,[{type:'scene.ability',payload:{sceneId:payload.sceneId,
    action:'undo',resolutionId:report(failed).resolutionId}}],context).state;
  assert.equal(h(back).current,-7);
  const saved=advance(combat,{rng:()=>20});
  assert.ok(h(saved).stable);
  assert.ok(h(saved).unconscious);
  assert.equal(h(advance(advance(saved))).current,-7);
  const ended=startCombat(saved,null);
  assert.ok(h(ended).stable);
  world(combat).settings.combatResolutionMode='gm-review';
  const pending=advance(combat);
  assert.equal(report(pending).status,'pending');
  assert.equal(h(pending).current,-7);
  assert.equal(report(advance(advance(pending))).resolutionId,report(pending).resolutionId);
});

test('a stabilization spell and magical healing at negative HP can be undone, further damage ends stability',()=>{
  for (const name of ['稳定伤势','治疗轻伤']) {
    const {state,payload}=fixture('chm-spell-'+name);
    const foe=scene(state).tokens.find(t=>t.id==='victim').actorDelta;
    foe.system.runtime.health.current=-9;
    foe.system.attributes={con:16};
    payload.targetIds=['victim'];
    const h=s=>spellTargetStats(s).health;
    const saved=cast(state,payload).state;
    assert.ok(h(saved).stable,name);
    assert.ok(h(undo(saved,payload).state).dying);
    const actor=resolveTokenActor(world(saved),'victim',{ruleset}).actor;
    ruleset.actor.applyRuntimeOperation(actor,{type:'health.damage',amount:1});
    assert.ok(ruleset.actor.derive(actor).health.dying,name);
  }
});

test('Spell Perfection waives a single metamagic surcharge and doubles only qualifying fixed feat bonuses',t=>{
  registerPf1eSpells(items);
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=fixture();
  const hero=world(state).actors[0];
  hero.system.features=[
    {id:'chm-feat-法术专攻',name:'法术专攻',choice:'塑能'},
    {id:'chm-feat-法术穿透',name:'法术穿透'},
    {id:'chm-feat-法术极效',name:'法术极效'},
    {id:'chm-feat-法术强效',name:'法术强效'},
  ];
  payload.targetPoint={x:11,y:10};
  const normal=previewSpellCast(state,payload,context);
  hero.system.features.push({id:'chm-feat-完全法术',name:'完全法术',choice:payload.spellId});
  const request={...payload,metamagic:['maximize']};
  const free=previewSpellCast(state,request,context);
  assert.equal(free.dc,normal.dc+1);
  assert.equal(free.slotLevel,3);
  assert.equal(free.effectiveLevel,3);
  assert.equal(costLeft(cast(state,request).state,3),1);
  assert.throws(()=>cast(state,{...request,metamagic:['empower','maximize']}),{code:'metamagic_level'});
  const paid={...request,metamagic:['empower','maximize'],slotLevel:5};
  assert.equal(costLeft(cast(state,paid).state,5),1);
});

function withMagic(key,names,level){
  const f=fixture(items.find(s=>s.name.split('（')[0]===key).id,{casterLevel:level||5});
  world(f.state).actors[0].system.features=names.split(' ').map(name=>({id:'chm-feat-'+name,name}));
  return f;
}

test('metamagic riders reuse the original save, roll Fort or Will for spells without saves, and require damage',()=>{
  const {state,payload}=withMagic('火球术','感染法术 暴雷法术 骇人法术');
  payload.targetPoint={x:10,y:10};
  const victim=s=>report(s).targets.find(t=>t.tokenId==='victim');
  for(const [mode,status] of [['sickening','sickened'],['thundering','deafened'],['fearsome','shaken']]) {
    const request={...payload,metamagic:[mode],slotLevel:5};
    const failed=victim(cast(state,request).state);
    assert.ok(!failed.spellChecks?.length);
    assert.equal(failed.applyStatuses.find(o=>o.statusId==='pf1e-'+status)?.duration.value,3);
    const saved=victim(cast(state,request,hit).state);
    assert.ok(saved.totalDamage>0);
    assert.equal(saved.applyStatuses.length,0);
    const bolt=withMagic('魔法飞弹','感染法术 暴雷法术 骇人法术',1);
    const target=victim(cast(bolt.state,{...bolt.payload,targetIds:['victim'],slotLevel:3,metamagic:[mode]}).state);
    assert.equal(target.spellChecks.at(-1).saveAbility,mode==='fearsome' ? 'will':'fort');
    assert.equal(target.applyStatuses.at(-1)?.duration.value,1);
  }
  scene(state).tokens.find(t=>t.id==='victim').actorDelta.system.defense={resistances:{fire:20}};
  const blocked=victim(cast(state,{...payload,slotLevel:5,metamagic:['sickening']}).state);
  assert.equal(blocked.totalDamage,0);
  assert.equal(blocked.applyStatuses.length,0);
});

test('Burning Spell waits for a participating battle round and the Furious damage applies only once per target',()=>{
  const {state,payload}=withMagic('火球术','燃烧法术 暴怒法术');
  const request={...payload,targetPoint:{x:10,y:10},targetIds:['victim'],slotLevel:6,metamagic:['burning','furious']};
  const done=cast(state,request).state;
  const hp=s=>spellTargetStats(s).health.current;
  assert.equal(hp(done),39);
  const idle=advance(startCombat(done,['other']));
  assert.equal(hp(idle),39);
  const next=advance(startCombat(idle,['victim']));
  assert.equal(hp(next),33);
  assert.equal(hp(advance(next)),33);
  assert.equal(report(next).parentCast,request.resolutionId);
  const bolt=withMagic('魔法飞弹','暴怒法术');
  const missiles=cast(bolt.state,{...bolt.payload,targetIds:['victim'],metamagic:['furious'],slotLevel:2}).state;
  assert.equal(hp(missiles),42);
});

test('Reach, Vast, Brisk and Encouraging modify range, target spread, actual movement and morale changes',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=withMagic('飞行术','及远法术 轻快超魔');
  const p={...payload,targetIds:['wizard'],slotLevel:5,metamagic:['reach2','brisk']};
  assert.equal(previewSpellCast(state,p,context).action.rangeMeters,45);
  assert.throws(()=>cast(state,{...p,metamagic:['reach','reach2']}),{code:'metamagic_unavailable'});
  const fly=cast(state,p).state;
  assert.equal(ruleset.movement.describe(caster(fly),{movementMode:'fly'}).speedFeet,70);
  const haste=withMagic('加速术','广域法术',9);
  scene(haste.state).tokens.find(t=>t.id==='other').x=21;
  const far={...haste.payload,targetIds:['victim','other']};
  assert.throws(()=>cast(haste.state,far),{code:'spell_targets_apart'});
  const spread=cast(haste.state,{...far,slotLevel:4,metamagic:['vast']}).state;
  assert.ok(spellTargetStats(spread,'other').effects.some(fx=>fx.definitionId==='pf1e-haste'));
  const high=extended('heroism',3);
  world(high.state).actors[0].system.features=[{name:'激励法术',id:'chm-feat-激励法术'}];
  const heroism=cast(high.state,{...high.payload,targetIds:['victim'],slotLevel:4,metamagic:['encouraging']}).state;
  assert.equal(spellTargetStats(heroism).saves.will-spellTargetStats(high.state).saves.will,3);
});

test('Selective Spell and Focused Spell require legal visible targets and change only the intended save DC',()=>{
  const {state,payload}=withMagic('火球术','甄选法术 集中法术');
  const base={...payload,targetPoint:{x:10,y:10}};
  const request={...base,slotLevel:5,metamagic:['focused','selective'],focusedTargetId:'victim',excludedTargetIds:['wizard']};
  const plan=previewSpellCast(state,request,context);
  assert.ok(plan.eligibleTargetIds.includes('wizard'));
  assert.equal(plan.exclusionLimit,4);
  assert.equal(plan.targetIds.length,2);
  const done=cast(state,request).state;
  assert.equal(report(done).targets.find(t=>t.tokenId==='victim').check.dc,plan.dc+2);
  assert.equal(report(done).targets.find(t=>t.tokenId==='other').check.dc,plan.dc);
  assert.equal(caster(done).system.runtime.health.current,caster(state).system.runtime.health.current);
  assert.throws(()=>cast(state,{...base,excludedTargetIds:['wizard']}),{code:'spell_exclusions'});
  assert.throws(()=>cast(state,{...request,focusedTargetId:'wizard'}),{code:'spell_focus'});
  assert.throws(()=>cast(state,{...request,excludedTargetIds:['other','other']}),{code:'spell_exclusions'});
  assert.throws(()=>cast(state,{...request,excludedTargetIds:['no-such-id']}),{code:'spell_exclusions'});
  scene(state).tokens.find(t=>t.id==='other').hidden=true;
  assert.throws(()=>cast(state,{...request,focusedTargetId:'other'}),{code:'spell_focus'});
  assert.throws(()=>cast(state,{...request,excludedTargetIds:['other']}),{code:'spell_exclusions'});
  world(state).actors[0].system.attributes.int=12;
  assert.throws(()=>cast(state,{...request,excludedTargetIds:['wizard','other']}),{code:'spell_exclusions'});
});

test('Tenacious Shifting extends self alone even for a shared casting, and Bitter healing depends on alliance',t=>{
  registerPf1eSpells(items);
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=fixture('chm-spell-加速术');
  world(state).actors[0].system.features=[{id:'chm-trait-转变者',name:'转变者'}];
  payload.targetIds=['wizard','victim'];
  const done=cast(state,payload).state;
  const clock=id=>spellTargetStats(done,id).effects.find(fx=>fx.definitionId==='pf1e-haste').duration.remaining;
  assert.equal(clock('wizard'),7);
  assert.equal(clock('victim'),5);
  const cure=fixture('chm-spell-治疗轻伤');
  cure.payload.targetIds=['victim'];
  scene(cure.state).tokens.find(t=>t.id==='victim').actorDelta.system.features=[{id:'chm-trait-苦涩经历',name:'苦涩经历'}];
  const amount=()=>report(cast(cure.state,cure.payload).state).targets[0].totalHealing;
  const enemy=amount();
  world(cure.state).actors[1].partyId='friends';
  assert.equal(amount(),enemy-1);
});

test('Elemental Spell uses a learned element, one roll and separate resistances after splitting',()=>{
  const {state,payload}=fixture();
  payload.targetPoint={x:10,y:10};
  payload.targetIds=['victim'];
  payload.slotLevel=4;
  const foe=scene(state).tokens.find(t=>t.id==='victim');
  foe.actorDelta.system.defense={resistances:{fire:1,cold:1}};
  const caster=world(state).actors[0];
  caster.system.features=['寒冷','强酸'].map((choice,i)=>({id:'card-energy-'+i,ruleId:'chm-feat-元素法术',name:'元素法术',choice}));
  const request=metamagic=>({...payload,metamagic});
  let count=0;
  const done=cast(state,request(['splitCold']),{rng:(lo,hi)=>{if(hi===7)count++;return lo;}}).state;
  assert.equal(count,5);
  const target=s=>report(s).targets[0];
  assert.deepEqual(target(done).damageSegments.map(s=>[s.damageType,s.amount]),[['火焰',2],['寒冷',1]]);
  assert.equal(target(done).totalDamage,3);
  const whole=target(cast(state,request(['replaceAcid'])).state);
  assert.equal(whole.totalDamage,5);
  assert.equal(whole.damageSegments[0].damageType,'强酸');
  assert.throws(()=>cast(state,request(['replaceElectric'])),{code:'metamagic_unavailable'});
  assert.throws(()=>cast(state,request(['splitCold','replaceAcid'])),{code:'metamagic_unavailable'});
});

function giveHarm(state,id,n=1,target='victim') {
  const token=scene(state).tokens.find(t=>t.id===target);
  const actor=token.actorLink ? world(state).actors.find(a=>a.id===token.actorId) : token.actorDelta;
  (actor.effects ||= []).push({id:'harm-'+id,definitionId:'pf1e-'+id,enabled:true,stacks:n,indefinite:true});
}

test('injuries affect modifiers in pairs, drain changes the score, and spent hits can be undone',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('chill-touch');
  payload.targetIds=['victim'];
  const stats=s=>spellTargetStats(s);
  const before=stats(state);
  const landed={rng:(min,max)=>max===21?16:min};
  const castOne=(state,payload)=>{
    const rolls=[18,1,1];
    return cast(state,payload,{rng:()=>rolls.shift() ?? 1}).state;
  };
  const first=castOne(state,payload);
  const str=s=>stats(s).abilities.str;
  assert.equal(str(first).damage,1);
  assert.equal(str(first).score,str(state).score);
  assert.equal(str(first).mod,str(state).mod);
  assert.ok(caster(first).effects.find(f=>f.source?.pool?.kind==='repeat')?.indefinite);
  const next={...payload,resolutionId:'again',repeatOf:payload.resolutionId};
  const second=castOne(first,next);
  assert.equal(str(second).damage,2);
  assert.equal(str(second).mod,str(state).mod-1);
  assert.equal(stats(second).combat.meleeAttack,before.combat.meleeAttack-1);
  assert.equal(str(undo(second,next).state).damage,1);
  const polar=extended('polar-ray');
  const ray=cast(polar.state,{...polar.payload,targetIds:['victim']},landed).state;
  assert.equal(stats(ray).abilities.dex.drain,1);
  assert.equal(stats(ray).abilities.dex.score,stats(polar.state).abilities.dex.score-1);
  assert.equal(stats(undo(ray,polar.payload).state).abilities.dex.drain,undefined);
});

test('injuries can drop a healthy target, reduce max hp by HD and restore only selected layers',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('restoration-lesser');
  const stats=s=>spellTargetStats(s);
  world(state).actors[1].system.identity.level=4;
  giveHarm(state,'injury-con',4);
  giveHarm(state,'drain-dex',2);
  giveHarm(state,'exhausted');
  const before=stats(state);
  assert.equal(before.health.max,92);
  assert.equal(before.health.current,42);
  const fixed=cast(state,{...payload,targetIds:['victim'],effectChoice:'con'}).state;
  const after=stats(fixed);
  assert.equal(after.health.max,96);
  assert.equal(after.health.current,46);
  assert.equal(after.abilities.con.damage,3);
  assert.equal(after.abilities.dex.drain,2);
  assert.ok(after.effects.some(f=>f.definitionId==='pf1e-fatigued'));
  assert.ok(!after.effects.some(f=>f.definitionId==='pf1e-exhausted'));
  const back=stats(undo(fixed,payload).state);
  assert.equal(back.abilities.con.damage,4);
  assert.ok(back.effects.some(f=>f.definitionId==='pf1e-exhausted'));
  giveHarm(state,'injury-str',before.abilities.str.score);
  assert.equal(stats(state).health.unconscious,true);
  giveHarm(state,'drain-con',before.abilities.con.score-4);
  assert.equal(stats(state).health.dead,true);
});

test('injuries from poison stop after a good save and never tick outside combat',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('poison');
  const ticks=s=>spellTargetStats(s).effects.find(f=>f.definitionId==='pf1e-ongoing-poison');
  const damage=s=>spellTargetStats(s).abilities.con.damage;
  const rolls=[19,1,2];
  const first=cast(state,{...payload,targetIds:['victim']},{rng:()=>rolls.shift()??1}).state;
  assert.equal(damage(first),2);
  assert.equal(ticks(first).duration.remaining,5);
  const inCombat=startCombat(first,['victim']);
  const next=advance(inCombat);
  assert.equal(damage(next),3);
  assert.equal(ticks(next).duration.remaining,4);
  const later=startCombat(next,null);
  assert.equal(damage(later),3);
  assert.equal(ticks(later).duration.remaining,4);
  const cured=advance(startCombat(later,['victim']),{rng:(lo,hi)=>hi-1});
  assert.equal(damage(cured),3);
  assert.ok(!ticks(cured));
});

test('negative levels weaken attacks and spellcasting, undead instead gain temporary hp',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('enervation');
  const foe=world(state).actors[1].system;
  foe.identity.level=4;
  const pre=spellTargetStats(state);
  const roll=()=>cast(state,{...payload,targetIds:['victim']},hit).state;
  const weakened=roll(),post=spellTargetStats(weakened);
  assert.equal(post.health.negativeLevels,1);
  assert.equal(post.health.current,45);
  assert.equal(post.health.max,95);
  assert.equal(post.abilities.str.checkMod,pre.abilities.str.mod-1);
  assert.equal(post.combat.meleeAttack,pre.combat.meleeAttack-1);
  assert.equal(post.saves.ref,pre.saves.ref-1);
  assert.equal(post.effects.find(f=>f.definitionId==='pf1e-level-loss-temp').duration.remaining,3000);
  assert.equal(spellTargetStats(undo(weakened,payload).state).health.max,100);
  foe.identity.creatureType='undead';
  assert.equal(spellTargetStats(roll()).health.temp,5);
  const before=spellTargetStats(state,'wizard');
  giveHarm(state,'level-loss',2,'wizard');
  const after=spellTargetStats(state,'wizard');
  assert.equal(after.spellcasting.casterLevel,before.spellcasting.casterLevel-2);
  assert.equal(after.spellcasting.sources[0].casterLevel,before.spellcasting.sources[0].casterLevel-2);
  giveHarm(state,'level-loss-temp',3,'wizard');
  assert.equal(spellTargetStats(state,'wizard').health.dead,true);
});

test('greater restoration cures damage, drain, negative levels and tiredness in one receipt',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('restoration-greater');
  for (const id of ['drain-dex','injury-str','injury-cha','level-loss','level-loss-temp','fatigued']) giveHarm(state,id,2);
  const fixed=cast(state,{...payload,targetIds:['victim']}).state;
  const {abilities,health,effects}=spellTargetStats(fixed);
  assert.equal(health.current,50);
  assert.equal(abilities.str.damage,undefined);
  assert.equal(abilities.dex.drain,undefined);
  assert.equal(health.negativeLevels,undefined);
  assert.ok(!effects.some(f=>f.definitionId==='pf1e-fatigued'));
  assert.equal(spellTargetStats(undo(fixed,payload).state).abilities.dex.drain,2);
});

test('a rest recovers one injury per stat but leaves drains, timers and other tokens alone',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('chill-touch');
  for (const id of ['injury-str','injury-con','drain-wis']) giveHarm(state,id,2);
  const resting=applyWorldOperations(state,[{type:'actor.runtime.perform',payload:{
    sceneId:payload.sceneId,tokenId:'victim',operation:{type:'rest.long'},
  }}],context).state;
  const result=spellTargetStats(resting);
  assert.equal(result.abilities.str.damage,1);
  assert.equal(result.abilities.con.damage,1);
  assert.equal(result.abilities.wis.drain,2);
  assert.equal(spellTargetStats(resting,'other').abilities.str.damage,undefined);
  assert.equal(result.health.current,result.health.max);
});

test('each enervation layer has its own paused combat timer after save and reload',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('enervation');
  payload.targetIds=['victim'];
  world(state).actors[1].system.identity.level=8;
  const first=cast(state,payload,hit).state;
  const raw=s=>scene(s).tokens.find(t=>t.id==='victim').actorDelta.effects.find(e=>e.definitionId==='pf1e-level-loss-temp');
  raw(first).duration.remaining=1;
  const second=cast(first,{...payload,resolutionId:'drain2'},hit).state;
  assert.equal(raw(second).stacks,2);
  assert.deepEqual(raw(second).source.stackRounds,[1,3000]);
  const resumed=advance(startCombat(JSON.parse(JSON.stringify(second)),['victim']));
  assert.equal(raw(resumed).stacks,1);
  assert.equal(raw(resumed).duration.remaining,2999);
  assert.equal(spellTargetStats(resumed).health.current,45);
});

test('cloudkill selects the HD bracket and calcific touch applies Dexterity damage even on a save',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('cloudkill');
  Object.assign(payload,{targetPoint:{x:15,y:10},targetIds:['victim']});
  const expose=(level,maximum)=>{
    world(state).actors[1].system.identity.level=level;
    return spellTargetStats(cast(state,payload,maximum ? {rng:(lo,hi)=>hi-1}:{}).state);
  };
  assert.equal(expose(3,true).health.dead,true);
  assert.equal(expose(6,false).health.dead,true);
  assert.equal(expose(6,true).abilities.con.damage,4);
  assert.equal(expose(7,true).abilities.con.damage,2);
  const calc=extended('calcific-touch');
  world(calc.state).actors[1].system.attributes.dex=3;
  const stone=cast(calc.state,{...calc.payload,targetIds:['victim']},{rng:(lo,hi)=>hi===21 ? 19 : hi-1}).state;
  assert.equal(spellTargetStats(stone).abilities.dex.damage,4);
  assert.ok(!spellTargetStats(stone).effects.some(e=>e.definitionId==='pf1e-slow'));
  assert.ok(spellTargetStats(stone).effects.some(e=>e.definitionId==='pf1e-petrified'));
});

test('sustained spells freeze caster level and DC while allowing the weapon to follow a new target',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('spiritual-weapon');
  const hero=world(state).actors[0].system;
  hero.combat.bab=11;
  hero.attributes.wis=16;
  Object.assign(payload,{targetIds:['victim'],effectChoice:'crit-19-2'});
  const rolled={rng:(lo,hi)=>hi===21 ? 16 : lo};
  const first=cast(startCombat(state,['wizard']),payload,rolled).state;
  const initial=report(first).targets[0];
  assert.equal(initial.check.modifier,14);
  assert.equal(initial.totalDamage,2);
  const next={...payload,resolutionId:'attack-2',repeatOf:payload.resolutionId};
  delete next.effectChoice;
  const turn=advance(first);
  giveHarm(turn,'level-loss',1,'wizard');
  const info=previewSpellCast(turn,next,context);
  assert.equal(info.casterLevel,5);
  assert.equal(info.effectChoice,'crit-19-2');
  assert.throws(()=>cast(turn,{...next,effectChoice:'crit-20-4'}),{code:'invalid_spell_repeat'});
  const again=cast(turn,next,rolled).state;
  assert.deepEqual(report(again).targets[0].spellChecks.map(c=>c.modifier),[14,9,4]);
  assert.equal(costLeft(again,1),1);
  const change={...next,resolutionId:'attack-3',targetIds:['other']};
  const retargeted=cast(advance(again),change,rolled).state;
  assert.equal(report(retargeted).targets[0].spellChecks?.length || 1,1);
  const back=undo(retargeted,change).state;
  assert.equal(caster(back).effects.find(f=>f.source?.pool?.kind==='repeat').source.pool.priorTarget,'victim');
});

test('sustained spells reserve time per produced flame, undo it and allow unlimited attacks during flame blade',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('produce-flame');
  Object.assign(payload,{targetIds:['victim'],effectChoice:'throw'});
  const first=cast(state,payload,hit).state;
  const pool=s=>caster(s).effects.find(f=>f.source?.pool?.kind==='repeat');
  assert.equal(pool(first).duration.remaining,40);
  const next={...payload,repeatOf:payload.resolutionId,resolutionId:'attack-2',effectChoice:'touch'};
  const second=cast(first,next,hit).state;
  assert.equal(pool(second).duration.remaining,30);
  assert.equal(report(second).targets[0].totalDamage,6);
  assert.equal(pool(undo(second,next).state).duration.remaining,40);
  const blade=extended('flame-blade');
  blade.payload.targetIds=['victim'];
  const made=cast(blade.state,blade.payload,hit).state;
  const swing={...blade.payload,repeatOf:blade.payload.resolutionId,resolutionId:'swing'};
  const used=cast(made,swing,hit).state;
  assert.equal(pool(used).duration.remaining,50);
  assert.equal(pool(used).source.pool.serial,1);
  assert.equal(report(used).targets[0].totalDamage,3);
  assert.equal(pool(undo(used,swing).state).source.pool.serial,0);
});

test('field spells use fixed DC, construct-only healing and undead-adjusted damage',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('earthquake');
  Object.assign(payload,{targetIds:['victim'],targetPoint:{x:10,y:10},effectChoice:'open'});
  const quake=cast(state,payload).state;
  const result=report(quake).targets[0];
  assert.deepEqual(result.spellChecks.map(c=>c.dc),[15,20]);
  assert.deepEqual(result.applyStatuses.map(s=>s.statusId),['pf1e-prone','pf1e-trapped']);
  const repair=extended('greater-makewhole');
  const heal=()=>cast(repair.state,{...repair.payload,targetIds:['victim']}).state;
  assert.equal(report(heal()).targets[0].skipped,true);
  world(repair.state).actors[1].system.identity.creatureType='construct';
  assert.equal(spellTargetStats(heal()).health.current,60);
  const wall=extended('wall-of-fire');
  Object.assign(wall.payload,{targetIds:['victim'],effectChoice:'through'});
  world(wall.state).actors[1].system.identity.creatureType='undead';
  const crossed=cast(wall.state,wall.payload).state;
  assert.equal(report(crossed).targets[0].totalDamage,14);
  const hot=cast(crossed,{...wall.payload,repeatOf:wall.payload.resolutionId,resolutionId:'later',effectChoice:'near'}).state;
  assert.equal(report(hot).targets[0].totalDamage,4);
});

test('meteor swarm has four distinct saves, one fire resistance allowance, and one undo',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('meteor-swarm');
  scene(state).tokens.find(t=>t.id==='victim').actorDelta.system.defense={resistances:{fire:5}};
  Object.assign(payload,{targetIds:['victim'],targetPoint:{x:10,y:10}});
  const burnt=cast(state,payload).state;
  const [victim]=report(burnt).targets;
  assert.equal(victim.spellChecks.length,4);
  assert.equal(victim.damageSegments.length,4);
  assert.equal(victim.totalDamage,19);
  assert.equal(costLeft(burnt,1),1);
  assert.equal(spellTargetStats(burnt).health.current,31);
  assert.equal(spellTargetStats(undo(burnt,payload).state).health.current,50);
});

test('meteor swarm checks visibility, split centres and direct hits using separate attack and save rolls',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('meteor-swarm');
  const aim=[{tokenId:'victim'},{x:10,y:10},{x:35,y:10},{x:35,y:10}];
  scene(state).tokens.find(t=>t.id==='other').x=35;
  const third=structuredClone(scene(state).tokens.find(t=>t.id==='victim'));
  Object.assign(third,{id:'third',x:12});
  scene(state).tokens.push(third);
  Object.assign(payload,{targetIds:['victim','other','third'],meteors:aim});
  const info=previewSpellCast(state,payload,context);
  assert.deepEqual(info.errors,[]);
  assert.equal(info.meteors.length,4);
  let first=true;
  const done=cast(state,payload,{rng:(lo,hi)=>{if(first && hi===21){first=false;return 18;}return lo;}}).state;
  const [a,b,c]=report(done).targets;
  assert.equal(a.spellChecks.length,3);
  assert.ok(a.spellChecks[0].hit);
  assert.equal(a.spellChecks[1].modifier,a.spellChecks[2].modifier-4);
  assert.equal(a.totalDamage,14);
  assert.equal(b.totalDamage,12);
  assert.equal(c.totalDamage,12);
  assert.equal(c.spellChecks[0].modifier,c.spellChecks[1].modifier);
  assert.throws(()=>cast(state,{...payload,meteors:aim.slice(0,3)}),{code:'invalid_spell_area'});
  assert.throws(()=>cast(state,{...payload,meteors:[...aim.slice(0,3),{x:-1,y:0}]}),{code:'invalid_spell_point'});
  scene(state).tokens.find(t=>t.id==='victim').hidden=true;
  assert.throws(()=>cast(state,payload),{code:'invalid_spell_point'});
});

test('explosive runes share damage but only bystanders can save for half',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('explosive-runes');
  scene(state).tokens.find(t=>t.id==='other').x=12;
  const done=cast(state,{...payload,targetIds:['victim','other'],targetPoint:{x:10,y:10}},{rng:(lo,hi)=>hi===21?20:lo}).state;
  const [a,b]=report(done).targets;
  assert.equal(a.check.kind,'none');
  assert.equal(b.check.kind,'save');
  assert.equal(a.totalDamage,6);
  assert.equal(b.totalDamage,3);
});

test('elemental touch locks the chosen element and ticks only its matching damage',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('elemental-touch');
  Object.assign(payload,{effectChoice:'acid',targetIds:['victim']});
  const active=cast(startCombat(state,['victim']),payload,{rng:(lo,hi)=>hi===21?19:lo}).state;
  const first=report(active).targets[0];
  assert.equal(first.totalDamage,1);
  assert.ok(first.applyStatuses.some(s=>s.statusId==='pf1e-ongoing-elemental-touch-acid'));
  const ticked=advance(active);
  assert.equal(spellTargetStats(ticked).health.current,48);
  assert.throws(()=>cast(ticked,{...payload,resolutionId:'switch',effectChoice:'fire',repeatOf:payload.resolutionId}),{code:'invalid_spell_repeat'});
});

test('elemental detonation applies distance attenuation and no self save',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('detonate');
  scene(state).tokens.find(t=>t.id==='other').x=16;
  const next=cast(state,{...payload,effectChoice:'fire'}).state;
  assert.deepEqual(report(next).targets.map(t=>[t.check.kind,t.totalDamage]),[['none',2],['save',5],['save',2]]);
});

test('an orbiting vortex checks a second save only once, then deals no-save damage until released',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('vortex');
  Object.assign(payload,{targetIds:['victim'],targetPoint:{x:10,y:10}});
  const first=cast(startCombat(state,['wizard','victim']),payload).state;
  const initial=report(first).targets[0];
  assert.equal(initial.spellChecks.length,2);
  assert.ok(initial.applyStatuses.some(s=>s.statusId==='pf1e-whirled'));
  const next=cast(advance(advance(first)),{...payload,resolutionId:'again',repeatOf:payload.resolutionId}).state;
  assert.equal(report(next).targets[0].check.kind,'none');
  assert.equal(report(next).targets[0].totalDamage,1);
});

test('deadly finale rolls its bleed duration and healing stops further pulses',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('deadly-finale');
  payload.targetIds=['victim'];
  const a=cast(startCombat(state,['victim']),payload,{rng:(lo,hi)=>hi===21?1:2}).state;
  const fx=s=>spellTargetStats(s).effects.find(e=>e.definitionId==='pf1e-ongoing-deadly-finale');
  assert.equal(fx(a).duration.remaining,2);
  assert.equal(spellTargetStats(a).health.current,46);
  const b=advance(a);
  assert.equal(spellTargetStats(b).health.current,43);
  const healing=compilePf1eSpell({id:'pf1e-spell-cure-light-wounds',spellLevel:2,name:'治疗',spellLevels:{法师:2}});
  registerPf1eSpells([healing]);
  world(b).actors[0].system.actions.push(healing);
  const healed=cast(b,{...payload,spellId:healing.id,resolutionId:'cure'}).state;
  assert.ok(!fx(healed));
  assert.equal(spellTargetStats(advance(healed)).health.current,spellTargetStats(healed).health.current);
});

test('discharging a granted passive follows its recipient and consumes the original effect once',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,payload}=extended('wrathful-mantle');
  payload.targetIds=['victim'];
  const first=cast(state,payload).state;
  const recipient=s=>scene(s).tokens.find(t=>t.id==='victim');
  const victim=s=>spellTargetStats(s).saves.fort;
  assert.equal(victim(first),victim(state)+1);
  recipient(first).x=20;
  scene(first).tokens.find(t=>t.id==='other').x=21;
  const next={...payload,targetIds:[],resolutionId:'release',repeatOf:payload.resolutionId};
  const preview=previewSpellCast(first,next,context);
  assert.deepEqual(preview.errors,[]);
  assert.equal(preview.area.origin.x,20);
  assert.deepEqual(preview.targetIds,['other']);
  const released=cast(first,next).state;
  assert.equal(costLeft(released,1),1);
  assert.equal(spellTargetStats(released,'other').health.current,48);
  assert.equal(victim(released),victim(state));
  const back=undo(released,next).state;
  assert.equal(victim(back),victim(first));
  assert.equal(spellTargetStats(back,'other').health.current,50);
  recipient(back).actorDelta.effects=[];
  assert.throws(()=>cast(back,{...next,resolutionId:'again'}),{code:'spell_effect_expired'});
});

function armedScenario(keys) {
  const known=keys.map(key=>compilePf1eSpell({id:'pf1e-spell-'+key,name:key,spellLevel:1,spellLevels:{法师:1}}));
  registerPf1eSpells(known);
  const {state,payload}=fixture(known[0].id,{casterLevel:12,learned:known});
  world(state).actors[0].system.actions.push(...ruleset.actions.presets.filter(a=>
    ['pf1e-longsword','pf1e-dagger','pf1e-longbow','pf1e-unarmed-strike'].includes(a.id)).map(a=>structuredClone(a)));
  const spell=(index=0,id='pf1e-longsword')=>({...payload,targetIds:['wizard'],spellId:known[index].id,
    resolutionId:'bind-'+index+'-'+id,effectChoice:id});
  const swing=(actionId='pf1e-longsword')=>({sceneId:payload.sceneId,actionId,resolutionId:'swing',
    casterTokenId:'wizard',targetTokenId:'victim',action:'resolve'});
  return {state,spell,swing};
}

test('weapon enchantments select one real weapon, keep separate copies and use the highest enhancement',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,spell,swing}=armedScenario(['magic-weapon-greater','magic-weapon']);
  const sword='pf1e-longsword', dagger='pf1e-dagger', bow='pf1e-longbow';
  const preview=previewSpellCast(state,spell(),context);
  assert.deepEqual(preview.errors,[]);
  assert.ok(preview.effectOptions.some(w=>w.id===sword));
  assert.ok(!preview.effectOptions.some(w=>w.id==='pf1e-unarmed-strike'));
  const bonus=(world,id)=>previewWeaponAttack(world,swing(id),context).attackBonuses[0];
  const buffed=cast(state,spell()).state;
  assert.equal(bonus(buffed,sword),bonus(state,sword)+3);
  assert.equal(bonus(buffed,dagger),bonus(state,dagger));
  assert.equal(bonus(buffed,bow),bonus(state,bow));
  const both=cast(buffed,spell(0,dagger)).state;
  assert.equal(bonus(both,sword),bonus(state,sword)+3);
  assert.equal(bonus(both,dagger),bonus(state,dagger)+3);
  const stacked=cast(buffed,spell(1)).state;
  assert.equal(bonus(stacked,sword),bonus(state,sword)+3);
  const normalRoll={...context,rng:(lo,hi)=>hi===21?19:2};
  const base=applySceneWeapon(state,swing(),normalRoll);
  const magic=applySceneWeapon(stacked,swing(),normalRoll);
  assert.equal(magic.result.appliedDamage,base.result.appliedDamage+6);
  const back=undo(both,spell(0,dagger)).state;
  assert.equal(bonus(back,dagger),bonus(state,dagger));
  assert.equal(bonus(back,sword),bonus(state,sword)+3);
  assert.throws(()=>cast(state,spell(0,'not-mine')),{code:'invalid_spell_option'});
});

test('weapon enchantments change threat range, confirm rolls, bypass DR and trigger a separate undead save',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,spell,swing}=armedScenario(['keen-edge','unerring-weapon','disrupting-weapon']);
  const keen=cast(state,spell()).state;
  const attack=previewWeaponAttack(keen,swing(),context).check;
  assert.equal(attack.critThreatMin,17);
  const confirm=cast(keen,spell(1)).state;
  const boosted=previewWeaponAttack(confirm,swing(),context).check;
  assert.equal(boosted.confirmModifier,boosted.modifier+5);
  Object.assign(world(state).actors[1].system.identity,{creatureType:'undead',level:4});
  const death=cast(state,spell(2)).state;
  const rolls=[18,1,1];
  const outcome=applySceneWeapon(death,swing(),{...context,rng:()=>rolls.shift()??1});
  assert.ok(spellTargetStats(outcome.state).health.dead);
  assert.equal(report(outcome.state).targets[0].check.riderSaves[0].ability,'will');
  const back=applySceneWeapon(outcome.state,{...swing(),action:'undo'},context);
  assert.ok(!spellTargetStats(back.state).health.dead);
});

test('weapon enchantments apply elemental resistance once per hit without multiplying the bonus die on a critical',t=>{
  t.after(()=>registerPf1eSpells([]));
  const {state,spell,swing}=armedScenario(['sun-metal']);
  const enemy=scene(state).tokens.find(t=>t.id==='victim');
  enemy.actorDelta.system.defense={resistances:{fire:1}};
  const first=cast(state,spell()).state;
  const result=applySceneWeapon(first,swing(),{...context,rng:(lo,hi)=>hi===21 ? 19 : hi-1});
  const target=report(result.state).targets[0];
  assert.ok(target.check.isCrit);
  assert.equal(target.damageSegments[1].amount,3);
  assert.equal(target.damageSegments[1].resisted,1);
  assert.equal(target.damageSegments[1].critMultiplier,1);
});
