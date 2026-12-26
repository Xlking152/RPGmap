import test from 'node:test';
import { buildRulesetPackage } from '../scripts/build-ruleset.mjs';
import { inspectRulesetArchive } from '../deployment/local-server/ruleset-manifest.mjs';
import { prepareRuleset } from '../src/ruleset/contract.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { previewSpellCast, isSupportedSpell } from '../src/actions/spell-cast.js';
import { previewWeaponAttack } from '../src/actions/weapon-attack.js';
import spells from '../packs/pf1e/spells.json' with { type: 'json' };

const mapPackage = { id: 'package-duel', version: '1.0.0', width: 90, height: 90, metersPerUnit: 1, features: [] };

function duel(ruleset, spellId, previewRuleset = ruleset) {
  const base = createInitialState(mapPackage);
  const preset = (key, id) => ruleset.actor.templates.createFromPreset('pf1e-preset-' + key, { id });
  const mage = preset('elf-wizard-5', 'wizard');
  mage.system.actions = structuredClone(spells.items);
  // A legacy single-class character without explicit casting sources.
  delete mage.system.spellcasting.sources;
  delete mage.system.spellcasting.primarySourceId;
  mage.system.classes = [];
  const goblin = preset('goblin-warrior', 'goblin');
  goblin.system.health.max = 100;
  goblin.system.runtime.health = ruleset.health.createRuntime({ max: 100, current: 90 });
  const token = (id, actorId, x) => ({ id, placement: 'map', actorId, x, y: 15,
    actorLink: actorId === 'wizard', diameterMeters: 1, effects: [] });
  base.preferences.entitySystem = {
    schemaVersion: 4, actors: [mage, goblin], statusDefinitions: [...ruleset.statuses.definitions],
    tokens: [token('w','wizard',13), token('a','goblin',14), token('b','goblin',15)],
  };
  const world = createWorldV2FromRuntimeState(base, { mapPackage, ruleset, worldId: 'duel' });
  const state = projectWorldV2ToRuntimeState(base, world, { mapPackage, ruleset });
  const context = { mapPackage, ruleset, source: { role:'gm' }, now: '2026-12-26T00:00:00.000Z',
    randomId: () => 'msg', rng: (min, max) => spellId ? min : max - 1 };
  const payload = { action: 'resolve', sceneId: world.activeSceneId, resolutionId: 'result', ...(spellId
    ? { spellId, casterTokenId:'w', ...(spellId === 'chm-spell-火球术' && { targetPoint: { x:15, y:15 }, targetIds:['a','b'] }) }
    : { casterTokenId:'a', targetTokenId:'w', actionId:'goblin-shortsword' }) };
  const preview = (spellId ? previewSpellCast : previewWeaponAttack)(state, payload, { ...context, ruleset:previewRuleset });
  assert.deepEqual(preview.errors, []);
  const type = spellId ? 'scene.spell.cast' : 'scene.weapon';
  const result = applyWorldOperations(state, [{ type, payload }], context);
  const data = result.state.preferences.chatSystem.messages.at(-1).data;
  const undo = applyWorldOperations(result.state, [{ type: spellId ? 'scene.spell.undo' : type,
    payload: { sceneId: payload.sceneId, resolutionId: 'result', action:'undo' } }], context);
  const balances = current => {
    const w = current.preferences.worldV2;
    const actor = w.actors.find(a => a.id === 'wizard');
    return [actor.system.runtime.spellSlots, actor.system.runtime.health, actor.effects,
      ...w.scenes[0].tokens.slice(1).map(t => t.actorDelta.system.runtime.health)];
  };
  assert.deepEqual(balances(undo.state), balances(state));
  return { preview, cost: data.resourceConsumed, targets: data.targets.map(t => ({
    id: t.tokenId, check: t.check, damage: t.damageSegments, applied: t.appliedDamage,
    effects: t.applyStatuses, removed: t.removeStatuses,
  })), after: balances(result.state).slice(0,2).concat(balances(result.state).slice(3)),
    restored: balances(undo.state), status: undo.state.preferences.chatSystem.messages.at(-1).data.status };
}
const digest = result => createHash('sha256').update(JSON.stringify(result)).digest('hex');

// Fixed rolls from the phase 4 implementation. Compare only play data and
// deterministic results. Chat IDs, timestamps and generated effect IDs vary.
const reference = new Map([
  ['chm-spell-火球术', '885462618155117c9dc594983e7c5c09063bec7668fd891506e4b5b6a9c2e150'],
  ['pf1e-shield', '1e95371bc519e04efc66d5f4416c2d1e68237d8a2f01872a371b63996175ef55'],
  [null, '4250e249ad6cf61be6aa16576ebbb8723d2ce7bfd6dc262e3ecc81a608d47efa'],
]);

test('standalone PF1e archive retains criticals, multi-target saves, duration, receipts and undo', async t => {
  const { bytes } = await buildRulesetPackage(pf1eRuleset);
  const { files, manifest } = inspectRulesetArchive(bytes);
  const { default: module } = await import('data:text/javascript;base64,' + Buffer.from(files.get(manifest.entry)).toString('base64'));
  const packaged = prepareRuleset(module);
  assert.notEqual(packaged.combat.rollSpell, pf1eRuleset.combat.rollSpell);
  assert.notEqual(packaged.combat.planWeapon, pf1eRuleset.combat.planWeapon);
  for (const [spell, expected] of reference) await t.test(spell || 'shortsword', () => {
    const source = duel(pf1eRuleset, spell);
    assert.equal(digest(source), expected);
    assert.deepEqual(duel(packaged, spell), source);
  });
});

test('a matching label cannot borrow a missing combat capability from the source registry', () => {
  const other = prepareRuleset({ ...pf1eRuleset, combat: {} });
  assert.equal(isSupportedSpell('pf1e-shield', other), false);
  assert.throws(() => duel(other, 'pf1e-shield'), { code: 'spell_ruleset' });
  assert.throws(() => duel(other, null), { code: 'weapon_ruleset' });
});

test('combat previews reject stale rule versions and targets outside the host selection', () => {
  const other = prepareRuleset({ ...pf1eRuleset, version:'2.0.0' });
  for (const spell of ['pf1e-shield', null])
    assert.throws(() => duel(pf1eRuleset, spell, other), { code:'ruleset_version_incompatible' });
  const invalid = prepareRuleset({ ...pf1eRuleset, combat: { ...pf1eRuleset.combat,
    castTargets: () => ({ targets: [{ id:'not-a-target' }] }),
  } });
  assert.throws(() => duel(invalid, 'pf1e-shield'), { code:'invalid_spell_target' });
});
