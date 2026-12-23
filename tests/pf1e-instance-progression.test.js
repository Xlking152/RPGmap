import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { documentWritesToWorldOperations, worldOperationsToDocumentWrites } from '../src/documents/protocol.js';
import { createInitialState } from '../src/engine/state.js';
import { careerContext } from '../src/progression/career-catalog.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';

const mapPackage = { id: 'training', version: '1.0.0', width: 60, height: 60, metersPerUnit: 1, features: [] };
const context = { mapPackage, ruleset, source: { role: 'gm' } };
const classes = ['classes', 'classes-mythic'].flatMap(name =>
  JSON.parse(readFileSync(new URL(`../packs/pf1e/${name}.json`, import.meta.url), 'utf8')).items);
const actorFor = (state, id = 'trainee') => resolveTokenActor(state.preferences.worldV2, id, { ruleset }).actor;

function fixture(progression) {
  const base = createInitialState(mapPackage);
  const actor = ruleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1', { id: 'trainer' });
  actor.type = 'npc';
  if (progression) actor.system.progression = progression;
  base.preferences.entitySystem = {
    schemaVersion: 4, actors: [actor], statusDefinitions: [...ruleset.statuses.definitions],
    tokens: ['trainee', 'sibling'].map((id, i) => ({
      id, actorId: actor.id, actorLink: false, placement: 'map', x: 10 + i, y: 10, diameterMeters: 1, effects: [],
    })),
  };
  const world = createWorldV2FromRuntimeState(base, { mapPackage, ruleset, worldId: 'npc-growth' });
  return projectWorldV2ToRuntimeState(base, world, context);
}

function perform(state, operation) {
  const { activeSceneId: sceneId, id: worldId } = state.preferences.worldV2;
  const writes = worldOperationsToDocumentWrites([{
    type: 'actor.runtime.perform', payload: { sceneId, tokenId: 'trainee', operation },
  }], { sceneId, worldId });
  const result = applyWorldOperations(state, documentWritesToWorldOperations(writes), context);
  // Resolve from the saved world, never from the in-memory level-up preview.
  return JSON.parse(JSON.stringify(result.state));
}

function advance(state, plan) {
  return perform(state, {
    type: 'progression.applyLevelUp', plan, context: careerContext(actorFor(state), plan, { classes }),
  });
}

function assertIsolated(state, original) {
  assert.deepEqual(state.preferences.worldV2.actors, original.preferences.worldV2.actors);
  assert.deepEqual(actorFor(state, 'sibling').system, actorFor(original, 'sibling').system);
}

function assertRestored(state, original) {
  assertIsolated(state, original);
  const before = actorFor(original).system;
  const after = actorFor(state).system;
  for (const key of ['identity', 'health', 'combat', 'saves', 'classes', 'skills', 'features', 'resources', 'mythic']) {
    assert.deepEqual(after[key], before[key], key);
  }
  assert.equal(after.runtime.health.current, before.runtime.health.current);
  assert.deepEqual(after.progression?.levelHistory ?? [], before.progression?.levelHistory ?? []);
}

test('independent NPC level-up saves history and reverts combat, health, skills and features locally', () => {
  const original = fixture();
  const next = advance(original, {
    classId: 'fighter', hpMode: 'average', skillAllocations: { climb: 1 },
    chosenFeatures: ['feat-cleave'], enforceChoices: true,
  });
  const system = actorFor(next).system;
  assert.equal(system.identity.level, 2);
  assert.equal(system.classes.find(c => c.id === 'fighter').level, 2);
  assert.equal(system.combat.bab, 2);
  assert.equal(system.saves.baseFort, 3);
  assert.equal(system.skills.find(s => s.id === 'climb').ranks, 2);
  assert.ok(system.features.some(f => f.id === 'feat-cleave'));
  assert.equal(system.health.max, 21);
  assert.equal(system.runtime.health.current, 21);
  assertIsolated(next, original);
  assert.equal(system.progression?.levelHistory?.length, 1);
  assert.equal(system.progression.levelHistory[0].classId, 'fighter');
  assertRestored(perform(next, { type: 'progression.revertLastLevelUp' }), original);
});

test('spending and reverting the last inherited NPC milestone does not duplicate it', () => {
  const original = fixture({ track: 'milestone', xp: 0, milestoneLevels: 1, levelHistory: [] });
  const next = advance(original, { classId: 'fighter', chosenFeatures: ['feat-cleave'], enforceChoices: true });
  assert.equal(actorFor(next).system.progression.milestoneLevels ?? 0, 0);
  assertIsolated(next, original);
  const restored = perform(next, { type: 'progression.revertLastLevelUp' });
  assert.deepEqual(actorFor(restored).system.progression, actorFor(original).system.progression);
  assertRestored(restored, original);
});

test('independent NPC mythic advancement persists its own history and power pool until reverted', () => {
  const original = fixture();
  const plan = { classId: 'mythic-archmage', enforceChoices: true };
  const preview = ruleset.progression.previewLevelUp(actorFor(original), plan, { classes });
  const next = advance(original, { ...plan, chosenFeatures: [preview.choices[0].options[0].id] });
  const system = actorFor(next).system;
  assertIsolated(next, original);
  assert.equal(system.identity.level, 1);
  assert.equal(system.mythic?.rank, 1);
  assert.equal(system.mythic.history.length, 1);
  assert.equal(system.resources.find(r => r.id === 'mythic-power')?.max, 5);
  assertRestored(perform(next, { type: 'progression.revertLastLevelUp', mythic: true }), original);
});
