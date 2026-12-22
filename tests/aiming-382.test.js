import assert from 'node:assert/strict';
import test from 'node:test';
import spells from '../packs/pf1e/spells.json' with { type: 'json' };
import { resolveActionTargets } from '../src/actions/targeting.js';
import { buildAimConfirmState } from '../src/actions/ui/aim-confirm-state.js';
import { executeActionPipeline } from '../src/actions/pipeline.js';
import { consumeCasterResourceInState } from '../src/actions/resolution.js';
import { renderModernSheetHero } from '../src/entities/sheet/modern-tabs.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';

function fixture() {
  const action = structuredClone(spells.items.find(item => item.id === 'pf1e-burning-hands'));
  const casterActor = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'wizard' });
  const ally = ruleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1', { id: 'friend' });
  const enemy = ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'enemy' });
  const actorsById = new Map([casterActor, ally, enemy].map(actor => [actor.id, actor]));
  const token = (id, actor, x, y, floorId = 'L4-1') => ({
    id, x, y, floorId, placement: 'map', actorId: actor.id, actorLink: true, effects: [],
    disposition: actor === enemy ? 'hostile' : 'friendly',
  });
  const casterToken = token('caster', casterActor, 50, 60);
  const scene = { id: 'test', tokens: [
    casterToken, token('ally', ally, 47, 54), token('goblin', enemy, 53, 54),
    token('behind', enemy, 50, 61), token('upstairs', enemy, 50, 57, 'L4-2'),
    token('far', enemy, 50, 50),
  ] };
  return { action, casterToken, casterActor, actorsById, scene, ruleset,
    headingDeg: 0, mapPackage: { metersPerUnit: 0.5 }, statusDefinitions: ruleset.statuses.definitions };
}

test('PF1e Burning Hands previews actual cone targets through successive ally toggles and resolves Reflex saves', () => {
  const context = fixture();
  for (const [includeAllies, ids] of [[true, ['ally', 'goblin']], [false, ['goblin']], [true, ['ally', 'goblin']]]) {
    context.action.targeting.includeAllies = includeAllies;
    const preview = resolveActionTargets(context);
    assert.equal(preview.areaSnapshot.range, 9);
    assert.equal(preview.areaSnapshot.angleDeg, 90);
    assert.deepEqual(preview.targetIds, ids);
    const confirm = locked => buildAimConfirmState({ mode: 'cone', hitTokens: preview.targets, locked });
    assert.equal(confirm(false).canConfirm, false);
    assert.equal(confirm(true).canConfirm, true);
    assert.match(confirm(true).summary, new RegExp('命中 ' + ids.length + ' 名'));
    for (const [roll, expected] of [[1, 12], [20, 6]]) {
      const result = executeActionPipeline({ ...context, rng: (min, max) => max === 21 ? roll : 4 });
      assert.deepEqual(result.targeting.targetIds, preview.targetIds);
      for (const target of result.targets) assert.equal(target.totalDamage, expected);
    }
  }
});

test('PF1e area cast pays a single slot for both targets and rejects exhausted spells without mutation', () => {
  const context = fixture();
  const { scene, actorsById, action, casterActor } = context;
  const state = { preferences: { worldV2: { activeSceneId: scene.id, scenes: [scene], actors: [...actorsById.values()] } } };
  const args = { casterTokenId: 'caster', casterActorId: casterActor.id, action, ruleset };
  resolveActionTargets(context);
  const { state: paid, resourceConsumed } = consumeCasterResourceInState(state, args);
  assert.equal(casterActor.system.runtime.spellSlots[1].current, 4);
  assert.equal(resourceConsumed.amount, 1);
  assert.equal(paid.preferences.worldV2.actors[0].system.runtime.spellSlots[1].current, 3);
  casterActor.system.runtime.spellSlots[1].current = 0;
  assert.throws(() => consumeCasterResourceInState(state, args), { code: 'insufficient_resource' });
  assert.equal(casterActor.system.runtime.spellSlots[1].current, 0);
});

test('all shapes use one scaled footprint for preview and target limits, out-of-range circles cannot submit', () => {
  const context = fixture();
  for (const mode of ['line', 'rect', 'circle', 'cone']) {
    Object.assign(context.action.targeting, { mode, widthMeters: 4, maxTargets: 1 });
    context.targetPoint = { x: 50, y: 54 };
    const preview = resolveActionTargets(context);
    assert.ok(preview.polygon.length >= 4);
    assert.deepEqual(preview.targetIds, ['ally']);
    assert.deepEqual(executeActionPipeline(context).targeting.targetIds, preview.targetIds);
  }
  context.action.targeting.mode = 'circle';
  context.targetPoint = { x: 50, y: 50 };
  const failed = resolveActionTargets(context);
  assert.equal(failed.targetPointOutOfRange, true);
  assert.deepEqual(failed.targetIds, []);
  assert.equal(buildAimConfirmState(failed).canConfirm, false);
});

test('token sheet buttons carry the underlying actor ID and reflect the actual drawer state', () => {
  const { casterActor, casterToken } = fixture();
  const html = renderModernSheetHero({
    actor: casterActor, token: { ...casterToken, actorId: 'base-actor', actorLink: false },
    ruleset, canManageOwnership: true, sheetContext: { tokenSettingsOpen: true },
  });
  assert.match(html, /data-actor-ownership-open="base-actor"/);
  assert.match(html, /data-sheet-action="toggle-token-settings" aria-expanded="true"/);
});
