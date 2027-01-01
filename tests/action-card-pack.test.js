import { DICE_LIMITS } from '../src/dice/index.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyStatusMessage } from '../deployment/local-server/status-operations.mjs';
import { assertWorldV2 } from '../deployment/local-server/world-v2.mjs';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { createDefaultActor } from '../src/actor/model.js';
import { applyActorEditPatchToState, summarizeActorEditPatch } from '../src/actor/edit-patch.js';
import { createInitialState } from '../src/engine/state.js';
import { createWorldStatePersistence } from '../src/app/world-storage.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import {
  createCardPackService,
  checkCard,
  stringifyCardFile,
  splitCardPack,
  CARD_FILE_BYTES,
  CARD_PACK_LIMIT,
} from '../src/actions/rule-card-pack.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { registerPf1eActions } from '../src/rulesets/pf1e/action-index.js';
import { registerPf1eSpells } from '../src/rulesets/pf1e/spells.js';
import { resolveStatuses, resolveActorEffects } from '../src/status/model.js';
import { previewWeaponAttack, applySceneWeapon } from '../src/actions/weapon-attack.js';
import { previewAbilityCast, previewSpellCast } from '../src/actions/spell-cast.js';
import { advanceStatusDurations } from '../src/status/model.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { renderActorActionsTab } from '../src/actions/ui/sheet-panel.js';

const store = new CompendiumStore({ userDir: 'output/test-empty' });
registerPf1eActions(await store.pf1eActionIndex());
registerPf1eSpells(await store.pf1eSpellIndex());
const service = ruleset.actor.ruleCards.pack;
const pack = (...cards) => service.wrap(cards);
const sample = JSON.parse(readFileSync(new URL('../文档/示例/命中加一.json', import.meta.url)));
const passive = service.asPassive(sample);
const weapon = { mode: 'active', type: 'weapon', ref: 'pf1e-longsword' };
const maneuver = { mode: 'active', type: 'maneuver', ref: 'pf1e-trip' };
const spell = { mode: 'active', type: 'spell', ref: 'chm-spell-火球术' };
const strike = {
  mode: 'active',
  type: 'ability',
  id: 'rc-strike',
  name: '震慑打击',
  rangeMeters: 1.5,
  targeting: { mode: 'single' },
  check: { kind: 'attack', attackType: 'melee', bonus: 1 },
  effects: {
    damage: [{ formula: '1d8+1', damageType: '挥砍' }],
    applyStatuses: [{ statusId: 'pf1e-shaken', trigger: 'onHit', rounds: 2 }],
  },
  cost: { type: 'resource', resourceId: 'focus', amount: 1 },
};
const burst = {
  mode: 'active',
  type: 'ability',
  id: 'rc-burst',
  name: '热浪',
  rangeMeters: 12,
  targeting: { mode: 'circle', sizeMeters: 3 },
  check: { kind: 'save', saveAbility: 'ref', saveOutcome: 'half', dc: 15 },
  effects: {
    damage: [{ formula: '2d6', damageType: '火焰' }],
    applyStatuses: [{ statusId: 'pf1e-blinded', trigger: 'onSaveFail', rounds: 1 }],
  },
};
const heal = {
  mode: 'active',
  type: 'ability',
  id: 'rc-heal',
  name: '提振',
  rangeMeters: 0,
  targeting: { mode: 'self' },
  check: { kind: 'none' },
  effects: { healing: '1d8+2', applyStatuses: [{ statusId: 'pf1e-bless', trigger: 'always', rounds: 2 }] },
};
const apply = (actor, file, options) => ruleset.actor.applyRuntimeOperation(actor, service.operation(file, options));
const make = (id, type = 'pc') => createDefaultActor({ ruleset, id, name: id, type });
const mapPackage = {
  id: 'card-arena',
  version: '1.0.0',
  title: '试验',
  width: 120,
  height: 100,
  metersPerUnit: 1,
  features: [],
};
const world = (state) => state.preferences.worldV2;
const getActor = (state, id = 'owner') => resolveTokenActor(world(state), id, { ruleset }).actor;
const focus = (state) => getActor(state).system.runtime.customResources.find((r) => r.id === 'focus').current;
const last = (state) => state.preferences.chatSystem.messages.at(-1).data;
const context = {
  ruleset,
  mapPackage,
  source: { role: 'gm' },
  rng() {
    throw new Error('预览不得掷骰');
  },
};
function fixture({ cards = [passive, strike, burst, heal], modify } = {}) {
  const base = createInitialState(mapPackage);
  const hero = make('hero'),
    foe = make('foe', 'monster');
  for (const a of [hero, foe]) {
    a.system.actions = [];
    a.system.health.max = 60;
    a.system.runtime.health = ruleset.health.createRuntime({ max: 60, current: 30 });
  }
  hero.system.runtime.customResources = [{ id: 'focus', name: '专注', current: 2, max: 2 }];
  foe.system.defense.resistances = { fire: 3 };
  const token = (id, x, actorId) => ({
    id,
    x,
    y: 40,
    placement: 'map',
    diameterMeters: 1,
    effects: [],
    actorId,
    actorLink: actorId === 'hero',
  });
  const tokens = [token('owner', 40, 'hero'), token('a', 41, 'foe'), token('b', 44, 'foe')];
  modify?.(hero, foe, tokens);
  if (cards.length) {
    const res = apply(hero, pack(...cards));
    assert.ok(res.changed, res.message);
  }
  base.preferences.entitySystem = {
    schemaVersion: 4,
    actors: [hero, foe],
    tokens,
    statusDefinitions: [...ruleset.statuses.definitions],
  };
  const initial = createWorldV2FromRuntimeState(base, { mapPackage, ruleset, worldId: 'cards' });
  const state = projectWorldV2ToRuntimeState(base, initial, { mapPackage, ruleset });
  const args = {
    sceneId: initial.activeSceneId,
    casterTokenId: 'owner',
    action: 'resolve',
    actionId: strike.id,
    targetIds: ['a'],
    resolutionId: 'cast-1',
  };
  return { state, args };
}

function cast(state, payload, dice = [], extra = {}) {
  const rolls = dice.slice();
  return applyWorldOperations(state, [{ type: 'scene.ability', payload }], {
    ...context,
    rng(lo, hi) {
      const n = rolls.shift();
      assert.ok(n >= lo && n < hi, `${n} outside ${lo}..${hi - 1}`);
      return n;
    },
    ...extra,
  });
}
const undo = (state, args) =>
  cast(state, { sceneId: args.sceneId, resolutionId: args.resolutionId, action: 'undo' }).state;

test('v1 and v2 round trip together, all packaged references are usable without external files', () => {
  assert.deepEqual(service.parse('\uFEFF' + JSON.stringify(sample)), pack(passive));
  for (const [type, count] of [
    ['weapon', 118],
    ['maneuver', 10],
    ['spell', 1749],
  ]) {
    const actor = make('test');
    actor.system.actions = [];
    const rows = service.active.catalog(type);
    assert.equal(rows.length, count);
    const file = service.wrap(rows.map(({ ref }) => ({ mode: 'active', type, ref })));
    const result = apply(actor, file);
    assert.equal(result.imported, count, result.message);
    assert.deepEqual(service.exportActor(actor), { pack: file, unsupported: [] });
    assert.equal(service.preview(actor, file).skipped, count);
  }
});

test('one combined import registers a spell for its class, without preparing, casting or changing resources', () => {
  const actor = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'wiz' });
  const file = pack(passive, weapon, spell, maneuver, heal);
  const previous = structuredClone(actor);
  const trial = service.preview(actor, file);
  assert.deepEqual(actor, previous);
  assert.equal(trial.changed, 5);
  assert.match(trial.rows[2].detail, /5d6/);
  assert.equal(apply(actor, file).imported, 5);
  const source = actor.system.spellcasting.sources[0];
  assert.ok(source.spellbook.includes(spell.ref));
  assert.deepEqual(source.preparedSlots, previous.system.spellcasting.sources[0].preparedSlots);
  assert.deepEqual(source.spellSlots, previous.system.spellcasting.sources[0].spellSlots);
  assert.equal(service.preview(actor, file).changed, 0);
  assert.deepEqual(service.exportActor(actor).unsupported, []);
  const legacy = { actor, canEdit: true, canEditCards: true, cardPack: service };
  const oldOnly = renderActorActionsTab(legacy);
  assert.match(oldOnly, /data-sheet-active-card="rc-heal"/);
  assert.match(oldOnly, /data-sheet-card-export/);
  assert.doesNotMatch(oldOnly, /data-sheet-rule-card-new/);
  const html = renderActorActionsTab({ ...legacy, cardLibrary: ruleset.actor.cardLibrary });
  assert.match(html, /data-sheet-active-card="rc-heal"/);
  assert.match(html, /data-sheet-rule-card-new="active"/);
  assert.match(html, /data-sheet-card-export/);
});

test('pack rejects altered built-ins, untrusted expressions, unsupported branches and partial imports', () => {
  const actor = make('hero');
  const before = structuredClone(actor);
  for (const entry of [
    { ...spell, cost: { type: 'none' } },
    { ...spell, ref: weapon.ref },
    { ...weapon, ref: 'unknown' },
    { ...passive, ruleset: 'other' },
    { ...passive, changes: [{ target: 'constructor', value: 1 }] },
    { ...heal, id: spell.ref },
    { ...heal, effects: { healing: '@system.foo' } },
    { ...heal, effects: { healing: '1d6;alert(1)' } },
    { ...heal, effects: { healing: '1d9999999' } },
    { ...heal, targeting: { mode: 'self', includeAllies: true } },
    { ...heal, check: { kind: 'attack', attackType: 'melee' } },
    { ...burst, check: { ...burst.check, dc: -1 } },
    { ...burst, effects: { applyStatuses: [{ statusId: 'pf1e-prone', trigger: 'onHit', rounds: 1 }] } },
    { ...burst, effects: { damage: Array(13).fill(burst.effects.damage[0]) } },
    strike,
  ]) {
    const result = apply(actor, pack(weapon, passive, entry));
    assert.ok(!result.changed, JSON.stringify(entry));
    assert.deepEqual(actor, before);
  }
  for (const file of [{ ...pack(heal), ruleset: 'infinite-horror' }, pack(), { ...pack(heal), version: 3 }]) {
    assert.throws(() => service.preview(actor, file), { code: 'invalid_rule_card' });
  }
});

test('single custom edits check the old card, reject stale changes and preserve non-card data', () => {
  const actor = make('hero');
  assert.ok(apply(actor, pack(heal)).changed);
  const updated = { ...heal, name: '改名', effects: { healing: '5' } };
  const before = structuredClone(actor);
  assert.equal(apply(actor, pack(weapon, updated)).blocked, 'document_field_conflict');
  assert.deepEqual(actor, before);
  assert.ok(apply(actor, pack(updated), { expected: heal }).changed);
  assert.equal(apply(actor, pack(heal), { expected: heal, remove: true }).blocked, 'document_field_conflict');
  assert.ok(apply(actor, pack(updated), { expected: updated, remove: true }).changed);
  assert.ok(!actor.system.actions.some((a) => a.id === heal.id));
});

test('player draft and runtime operation on a synthetic actor do not edit its siblings', () => {
  const { state, args } = fixture({ cards: [] });
  const op = service.operation(pack(passive, weapon, heal));
  const patch = { operations: [op] };
  const target = { sceneId: args.sceneId, tokenId: 'a' };
  const draft = applyActorEditPatchToState(state, { ...target, patch }, { ruleset });
  assert.match(summarizeActorEditPatch(patch, ['伪造的摘要'], ruleset).join(''), /3 张/);
  assert.match(draft.cardLines.join(' '), /提振/);
  const saved = applyWorldOperations(
    state,
    [{ type: 'actor.runtime.perform', payload: { ...target, operation: op } }],
    context
  ).state;
  for (const copy of [saved, draft.state]) {
    const a = getActor(copy, 'a');
    assert.ok(a.system.actions.some((x) => x.id === heal.id));
    assert.equal(ruleset.actor.derive(a).combat.meleeAttack, 1);
    assert.equal(getActor(copy, 'b').system.actions.length, 0);
    assert.equal(world(copy).actors.find((a) => a.id === 'foe').system.actions.length, 0);
  }
});

test('world save and reload preserve a character, an inherited copy and an explicit empty token override', () => {
  const library = ruleset.actor.cardLibrary;
  const input = readFileSync(new URL('../文档/示例/PF1e通用规则卡v3.json', import.meta.url), 'utf8');
  const options = { selections: [{}, { bindings: { weaponActionId: 'pf1e-longsword' } }] };
  const { state, args } = fixture({ cards: [], modify(hero, foe) {
    for (const actor of [hero, foe]) {
      const trial = library.preview(actor, input, options);
      assert.ok(library.apply(actor, trial.operation).changed);
    }
  } });
  const held = getActor(state, 'a').system.cardLibrary[0].instances;
  const operations = held.map(({ id }) => ({ type: 'actor.runtime.perform', payload: {
    sceneId: args.sceneId, tokenId: 'a', operation: library.change(getActor(state, 'a'), id, 'remove').operation,
  } }));
  const modified = applyWorldOperations(state, operations, context).state;
  const storage = new Map();
  const open = () => createWorldStatePersistence({
    mapPackage, ruleset, worldId: 'cards', getState: () => modified,
    storageAdapter: { get: key => storage.get(key), set: (key, value) => storage.set(key, value) },
  });
  assert.equal(open().persistNow(), true);
  const loaded = open().load();
  assert.equal(loaded.notice, null);
  const saved = loaded.state;
  assertWorldV2(world(saved));
  const empty = getActor(saved, 'a');
  assert.deepEqual(library.exportActor(empty).packs, []);
  assert.equal(empty.system.features.length, 0);
  assert.equal(empty.system.actions.length, 0);
  const base = world(saved).actors.find(a => a.id === 'foe');
  for (const actor of [base, getActor(saved, 'b'), getActor(saved)]) {
    assert.deepEqual(library.exportActor(actor).packs, [library.parse(input, actor)]);
    assert.equal(actor.system.features[0].weaponActionId, 'pf1e-longsword');
  }
});

test('a v3 combined grant uses PF1e live costs and the existing cast, replay and undo pipeline', () => {
  const { state, args } = fixture({ cards: [] });
  const library = ruleset.actor.cardLibrary;
  const { name, type, rangeMeters, targeting, check, effects, cost } = strike;
  const active = { type, rangeMeters, targeting, check, effects, cost };
  const input = {
    kind: 'rule-card-pack', version: 3, ruleset: ruleset.id, packId: 'duel', revision: '1',
    templates: [{ id: 'stance', extends: 'active', modules: ['active', 'passive'] }],
    cards: [{ id: 'strike', name, templateId: 'stance', description: '出招时掷骰。'.repeat(400),
      modules: { active, passive: { source: sample.source, when: sample.when, changes: sample.changes } } }],
  };
  const run = (current, operation) => applyWorldOperations(current, [{
    type: 'actor.runtime.perform', payload: { tokenId: args.casterTokenId, sceneId: args.sceneId, operation },
  }], context).state;
  const trial = library.preview(getActor(state), input);
  const equipped = JSON.parse(JSON.stringify(run(state, trial.operation)));
  const actor = getActor(equipped);
  const instanceId = trial.rows[0].id;
  const actionId = library.get(actor, instanceId).instance.links.find(link => link.collection === 'actions').id;
  const payload = { ...args, actionId };
  assert.throws(() => applyWorldOperations(equipped, [{
    type: 'actor.action.remove', payload: { tokenId: args.casterTokenId, sceneId: args.sceneId, actionId },
  }], context), { code: 'card_edit_required' });
  const oldCard = service.active.fromAction(actor.system.actions[0]);
  const deletion = service.operation(pack(oldCard), { expected: oldCard, remove: true });
  assert.equal(service.apply(actor, deletion).blocked, 'card_edit_required');
  const preview = previewAbilityCast(equipped, payload, context);
  assert.deepEqual(preview.errors, []);
  assert.equal(preview.attacks[0].check.modifier, 2);
  assert.equal(focus(equipped), 2);
  const paid = cast(equipped, payload, [8, 4]).state;
  assert.equal(focus(paid), 1);
  assert.equal(last(paid).targets[0].totalDamage, 5);
  assert.throws(() => cast(paid, payload), { code: 'duplicate_resolution' });
  assert.equal(focus(undo(paid, payload)), 2);
  const disabled = run(paid, library.change(getActor(paid), instanceId, 'disable').operation);
  assert.equal(getActor(disabled).system.actions.length, 0);
  assert.equal(ruleset.actor.derive(getActor(disabled)).combat.meleeAttack, 0);
  const enabled = run(disabled, library.change(getActor(disabled), instanceId, 'enable').operation);
  assert.equal(focus(enabled), 1);
  assert.equal(getActor(enabled).system.actions[0].id, actionId);
  const spent = cast(enabled, { ...payload, resolutionId: 'last' }, [7]).state;
  assert.equal(focus(spent), 0);
  assert.ok(previewAbilityCast(spent, { ...payload, resolutionId: 'overdraw' }, context).errors.length);
  assert.throws(() => cast(spent, { ...payload, resolutionId: 'overdraw' }, [7]), /不足/);
});

test('weapon passive, active bonus, resource and on-hit effect are resolved only once and undo together', () => {
  const { state, args } = fixture();
  const before = structuredClone(state);
  const preview = previewAbilityCast(state, args, context);
  assert.deepEqual(preview.errors, []);
  assert.equal(preview.attacks[0].check.modifier, 2);
  assert.equal(preview.resource.current, 2);
  assert.deepEqual(state, before);
  const applied = cast(state, args, [8, 4]).state;
  const result = last(applied);
  const target = result.targets[0];
  assert.equal(target.check.total, 10);
  assert.equal(target.totalDamage, 5);
  assert.equal(target.applyStatuses[0].statusId, 'pf1e-shaken');
  assert.equal(target.applyStatuses[0].duration.value, 2);
  assert.equal(focus(applied), 1);
  assert.equal(getActor(applied, 'a').system.runtime.health.current, 25);
  assert.equal(getActor(applied, 'b').system.runtime.health.current, 30);
  assert.throws(() => cast(applied, args), { code: 'duplicate_resolution' });
  const reverted = undo(applied, args);
  assert.equal(focus(reverted), 2);
  assert.equal(getActor(reverted, 'a').system.runtime.health.current, 30);
  assert.deepEqual(getActor(reverted, 'a').effects, getActor(state, 'a').effects);
  const miss = cast(state, args, [7]).state;
  assert.equal(last(miss).targets[0].check.hit, false);
  assert.equal(last(miss).targets[0].applyStatuses.length, 0);
  assert.equal(last(miss).targets[0].totalDamage, 0);
  assert.equal(focus(miss), 1);
});

test('area rolls shared damage, each saves separately and resists once, status requires failed save', () => {
  const { state, args } = fixture();
  const payload = { ...args, actionId: burst.id, targetIds: [], targetPoint: { x: 42, y: 40 } };
  assert.deepEqual(previewAbilityCast(state, payload, context).targetIds, ['a', 'b']);
  const rolled = cast(state, payload, [1, 6, 4, 20]).state;
  const targets = last(rolled).targets;
  assert.deepEqual(
    targets.map((t) => t.check.saveSucceeded),
    [false, true]
  );
  assert.deepEqual(
    targets.map((t) => t.totalDamage),
    [7, 2]
  );
  assert.deepEqual(
    targets.map((t) => t.applyStatuses.length),
    [1, 0]
  );
  assert.equal(getActor(rolled, 'a').system.runtime.health.current, 23);
  assert.equal(getActor(rolled, 'b').system.runtime.health.current, 28);
  const reverted = undo(rolled, payload);
  assert.equal(getActor(reverted, 'b').system.runtime.health.current, 30);
  assert.equal(getActor(reverted, 'a').system.runtime.health.current, 30);
});

test('self heal, typed temporary buff and direct energy use the live actor', () => {
  const fixed = {
    ...burst,
    id: 'rc-direct',
    rangeMeters: 10,
    check: { kind: 'none' },
    targeting: { mode: 'single' },
    effects: { damage: [{ formula: '5', damageType: '火焰' }] },
  };
  const { state, args } = fixture({ cards: [strike, heal, fixed] });
  const self = { ...args, actionId: heal.id, targetIds: [] };
  const done = cast(state, self, [4]).state;
  assert.equal(getActor(done).system.runtime.health.current, 36);
  assert.equal(previewAbilityCast(done, args, context).attacks[0].check.modifier, 2);
  const reverted = undo(done, self);
  assert.equal(previewAbilityCast(reverted, args, context).attacks[0].check.modifier, 1);
  assert.equal(getActor(reverted).system.runtime.health.current, 30);
  assert.equal(last(cast(state, { ...args, actionId: fixed.id }).state).targets[0].totalDamage, 2);
});

test('unlearned, distant, stale, hidden and unauthorized casts leave no expenditure or message', () => {
  const { state, args } = fixture();
  const before = structuredClone(state);
  assert.throws(() => cast(state, { ...args, actionId: spell.ref }), { code: 'ability_not_learned' });
  assert.throws(() => cast(state, { ...args, sceneId: 'other' }), { code: 'scene_not_active' });
  assert.throws(() => cast(state, { ...args, targetIds: ['b'] }), { code: 'target_out_of_range' });
  assert.throws(() => cast(state, args, [], { source: { role: 'player' } }), { code: 'action_caster_forbidden' });
  assert.throws(
    () =>
      cast(state, args, [], {
        source: { role: 'player' },
        authorizedSpellCaster: 'owner',
        spellVisibleTokenIds: new Set(['owner']),
      }),
    { code: 'invalid_spell_target' }
  );
  assert.throws(() => previewSpellCast(state, { ...args, spellId: strike.id }, context), {
    code: 'spell_not_learned',
  });
  assert.deepEqual(state, before);
  const valid = cast(state, { ...args, consumeResource: false, actionDef: { cost: { type: 'none' } } }, [1], {
    source: { role: 'player' },
    authorizedSpellCaster: 'owner',
    spellVisibleTokenIds: new Set(['owner', 'a']),
  }).state;
  assert.equal(focus(valid), 1);
});

const guard = {
  ...heal,
  id: 'rc-guard',
  name: '护佑',
  rangeMeters: 6,
  targeting: { mode: 'single', includeSelf: true, includeAllies: true },
  effects: {
    modifier: {
      trigger: 'always',
      rounds: 3,
      changes: [
        { target: 'system.defense.ac', mode: 'add', value: 2, bonusType: 'deflection' },
        { target: 'system.defense.resistances.fire', mode: 'add', value: 5, bonusType: 'untyped' },
      ],
    },
  },
};

function advanceRound(state) {
  const next = structuredClone(state);
  const w = world(next);
  const { state: updated } = advanceStatusDurations(
    { schemaVersion: 4, actors: w.actors, statusDefinitions: w.statusDefinitions, tokens: w.scenes[0].tokens },
    { roundAdvanced: true }
  );
  w.actors = updated.actors;
  w.scenes[0].tokens = updated.tokens;
  return next;
}

test('timed card changes AC on another token, refreshes once, respects typed stacking, and expires in round 3', () => {
  const { state, args } = fixture({ cards: [strike, burst, guard] });
  const save = { ...args, actionId: guard.id };
  const attackAc = (state) => previewAbilityCast(state, args, context).attacks[0].check.targetValue;
  assert.equal(attackAc(state), 10);
  const first = cast(state, save).state;
  assert.equal(attackAc(first), 12);
  assert.equal(world(first).statusDefinitions.length, world(state).statusDefinitions.length + 1);
  assert.equal(
    service.exportActor(getActor(first)).pack.cards.find((a) => a.id === guard.id).effects.modifier.rounds,
    3
  );
  const next = advanceRound(first);
  const again = cast(next, { ...save, resolutionId: 'cast-2' }).state;
  assert.equal(world(again).statusDefinitions.length, world(first).statusDefinitions.length);
  assert.equal(attackAc(again), 12);
  const area = cast(
    again,
    { ...args, actionId: burst.id, targetIds: [], resolutionId: 'cast-3', targetPoint: { x: 42, y: 40 } },
    [1, 6, 4, 1]
  ).state;
  assert.deepEqual(
    last(area).targets.map((t) => t.totalDamage),
    [5, 7]
  );
  const prior = undo(again, { ...save, resolutionId: 'cast-2' });
  assert.equal(attackAc(prior), 12);
  assert.equal(attackAc(advanceRound(advanceRound(prior))), 10);
  assert.equal(attackAc(advanceRound(advanceRound(again))), 12);
  assert.equal(attackAc(advanceRound(advanceRound(advanceRound(again)))), 10);
  const restored = undo(first, save);
  assert.equal(attackAc(restored), 10);
});

test('a missed active card cannot apply a timed penalty, or forge an unregistered attribute', () => {
  const debuff = {
    ...strike,
    effects: {
      modifier: {
        trigger: 'onHit',
        rounds: 1,
        changes: [{ target: 'system.defense.ac', mode: 'add', value: -3, bonusType: 'penalty' }],
      },
    },
  };
  const { state, args } = fixture({ cards: [debuff] });
  const miss = cast(state, args, [1]).state;
  assert.equal(world(miss).statusDefinitions.length, world(state).statusDefinitions.length);
  assert.equal(previewAbilityCast(miss, args, context).attacks[0].check.targetValue, 10);
  const hit = cast(state, args, [15]).state;
  assert.equal(previewAbilityCast(hit, args, context).attacks[0].check.targetValue, 7);
  const bad = structuredClone(debuff);
  bad.effects.modifier.changes[0].target = 'system.roles.gm';
  assert.throws(() => service.parse(pack(bad)), { code: 'invalid_rule_card' });
});

test('removing the last custom ability restores a synthetic token to the template action list', () => {
  const { state, args } = fixture({ cards: [] });
  const change = (s, operation) =>
    applyWorldOperations(
      s,
      [
        {
          type: 'actor.runtime.perform',
          payload: {
            sceneId: args.sceneId,
            tokenId: 'a',
            operation,
          },
        },
      ],
      context
    ).state;
  const saved = change(state, service.operation(pack(guard)));
  assert.equal(getActor(saved, 'a').system.actions[0].id, guard.id);
  const removed = change(saved, service.operation(pack(guard), { remove: true, expected: guard }));
  assert.deepEqual(getActor(removed, 'a').system.actions, []);
  assert.deepEqual(getActor(removed, 'b').system.actions, []);
  assert.equal(world(removed).scenes[0].tokens.find((t) => t.id === 'a').actorDelta.system.actions, undefined);
});

test('the full shipped action catalogue fits a spellbook and survives both server actor and token validation', () => {
  const cards = ['weapon', 'maneuver', 'spell'].flatMap((type) =>
    service.active.catalog(type).map(({ ref }) => ({ mode: 'active', type, ref }))
  );
  const { state, args } = fixture({
    cards: [],
    modify(hero) {
      const actor = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: hero.id });
      hero.system = actor.system;
      hero.system.actions = [];
    },
  });
  const operation = service.operation(pack(...cards));
  const saved = applyWorldOperations(
    state,
    ['owner', 'a'].map((tokenId) => ({
      type: 'actor.runtime.perform',
      payload: { sceneId: args.sceneId, tokenId, operation },
    })),
    context
  ).state;
  const data = JSON.parse(JSON.stringify(world(saved)));
  assertWorldV2(data);
  const restored = projectWorldV2ToRuntimeState(saved, data, { mapPackage, ruleset });
  const actor = getActor(restored);
  const spellbook = ruleset.actor.derive(actor).spellcasting.sources[0].spellbook;
  assert.ok(spellbook.length > 256);
  assert.equal(spellbook.length, actor.system.spellcasting.sources[0].spellbook.length);
  for (const tokenId of ['owner', 'a']) {
    const { pack: exported, unsupported } = service.exportActor(getActor(restored, tokenId));
    assert.deepEqual(unsupported, []);
    assert.equal(exported.cards.length, cards.length);
    assert.equal(service.preview(getActor(restored, tokenId), exported).changed, 0);
  }
});

test('documented eight-card JSON imports, re-exports and derives DC, damage and healing from live values', () => {
  const doc = readFileSync(new URL('../文档/示例/PF1e主动与被动.json', import.meta.url), 'utf8');
  const starter = service.parse(doc);
  assert.equal(starter.cards.length, 8);
  const boost = {
    ...guard,
    id: 'rc-boon',
    name: '灵力',
    rangeMeters: 0,
    targeting: { mode: 'self' },
    effects: {
      modifier: {
        trigger: 'always',
        rounds: 1,
        changes: ['str', 'int'].map((id) => ({
          target: 'system.attributes.' + id,
          mode: 'add',
          value: 4,
          bonusType: 'enhancement',
        })),
      },
    },
  };
  const restore = { ...heal, effects: { healing: '1d8' }, scaling: { healing: { ability: 'int', level: 'full' } } };
  const { state, args } = fixture({
    cards: [...starter.cards, boost, restore],
    modify(actor) {
      actor.system.identity.level = 5;
      Object.assign(actor.system.attributes, { int: 18, str: 8 });
    },
  });
  const original = service.exportActor(getActor(state)).pack;
  assert.equal(service.preview(getActor(state), doc).changed, 0);
  assert.equal(service.preview(getActor(state), original).changed, 0);
  const self = { ...args, targetIds: [], actionId: boost.id, resolutionId: 'boost' };
  const boosted = cast(state, self).state;
  const expired = advanceRound(boosted);
  const area = { ...args, actionId: burst.id, targetIds: [], targetPoint: { x: 42, y: 40 } };
  const healing = { ...self, actionId: restore.id, resolutionId: 'heal' };
  const stats = (s) => {
    const attack = previewAbilityCast(s, args, context);
    return [
      attack.attacks[0].check.modifier,
      attack.attacks[0].damage[0].formula,
      previewAbilityCast(s, area, context).action.check.dc,
      previewAbilityCast(s, healing, context).action.effects.healing.formula,
    ];
  };
  assert.deepEqual(stats(state), [1, '1d8+1-1', 16, '1d8+9']);
  assert.deepEqual(stats(boosted), [3, '1d8+1+1', 18, '1d8+11']);
  assert.deepEqual(stats(expired), stats(state));
  assert.equal(last(cast(boosted, args, [12, 4]).state).targets[0].totalDamage, 6);
  assert.equal(last(cast(boosted, healing, [1]).state).targets[0].totalHealing, 12);
  assert.deepEqual(service.exportActor(getActor(boosted)).pack, original);
  assert.deepEqual(undo(boosted, self).preferences.worldV2.actors[0].effects, []);
  for (const scaling of [
    { healing: { ability: 'wis' } },
    { damage: { ability: 'constructor' } },
    { dc: { level: 'full' } },
    { damage: { level: 'classLevel' } },
    { damage: { eval: '2' } },
  ]) {
    assert.throws(() => service.parse(pack({ ...strike, scaling })), { code: 'invalid_rule_card' });
  }
});

test('the v2 envelope can delegate to a different ruleset without PF1e actor fields, actions or IDs', () => {
  // Dummy adapter intentionally has no combat math, spells, or PF1e-specific actor shape.
  const other = createCardPackService({
    ruleset: 'stub',
    passive: {
      parse(entry) {
        checkCard(entry.ruleset === 'stub' && Number.isInteger(entry.count), 'invalid stub passive');
        return entry;
      },
      install(actor, entry) {
        actor.system.counter += entry.count;
        return { disposition: 'add' };
      },
    },
    active: {
      parse(entry) {
        return entry;
      },
      install(actor, entry) {
        checkCard(entry.ref === 'mark', 'unknown stub action');
        actor.system.mark = actor.system.counter;
        return { disposition: 'add' };
      },
    },
  });
  const actor = { system: { counter: 1 } };
  const entries = [
    { mode: 'passive', count: 3 },
    { mode: 'active', type: 'event', ref: 'mark' },
  ];
  const file = other.wrap(entries);
  assert.equal(other.preview(actor, file).changed, 2);
  assert.deepEqual(actor.system, { counter: 1 });
  assert.throws(() => service.parse(file), /规则集/);
  assert.throws(() => other.parse(pack(weapon)), /规则集/);
  const bad = other.wrap([...entries, { mode: 'active', type: 'event', ref: 'missing' }]);
  assert.equal(other.apply(actor, other.operation(bad)).changed, false);
  assert.deepEqual(actor.system, { counter: 1 });
  assert.equal(other.apply(actor, other.operation(file)).changed, true);
  assert.deepEqual(actor.system, { counter: 4, mark: 4 });
});

test('PF1e provides editor defaults that the rules adapter can parse', () => {
  const cards = ruleset.actor.ruleCards;
  const { defaults, statuses, elements } = cards.pack.active;
  const fresh = cards.fresh();
  const actor = make('caster');
  assert.deepEqual(cards.parse(fresh, actor), fresh);
  assert.ok(statuses.some(([id]) => id === defaults.buff));
  assert.ok(statuses.some(([id]) => id === defaults.condition));
  assert.ok(elements.includes(defaults.damage));
  assert.ok(elements.includes(defaults.area));
  const preview = cards.pack.preview(
    actor,
    pack({
      ...guard,
      effects: {
        modifier: { ...guard.effects.modifier, changes: [defaults.modifier] },
      },
    })
  );
  assert.equal(preview.changed, 1);
  assert.match(preview.rows[0].detail, /AC \+2/);
});

test('level-based dice and capped flat bonuses follow the receiving actor, roll once, persist and undo', () => {
  const flare = {
    ...burst,
    check: { ...burst.check, dc: 10 },
    targeting: { mode: 'single' },
    effects: { damage: [{ formula: '0', damageType: '火焰' }] },
    scaling: { dc: { level: 'half', ability: 'int' }, damage: { dice: { perLevels: 1, sides: 6, maxDice: 10 } } },
  };
  const relief = {
    ...heal,
    effects: { healing: '1d8' },
    scaling: { healing: { level: 'full', levelCap: 5, dice: { perLevels: 3, sides: 4, maxDice: 2 } } },
  };
  const mind = {
    ...passive,
    name: '灵感',
    changes: [{ target: 'system.attributes.int', mode: 'add', value: 4, bonusType: 'enhancement' }],
  };
  const file = pack(flare, relief, mind);
  const setup = (level) =>
    fixture({
      cards: [],
      modify(actor) {
        actor.system.identity.level = level;
        actor.system.attributes.int = 14;
      },
    });
  const { state, args } = setup(5);
  const actor = world(state).actors.find((a) => a.id === 'hero');
  const before = structuredClone(state);
  const review = service.preview(actor, file);
  assert.match(review.rows[0].notes.join(' '), /当前 5 级 · DC 16 · 首段伤害 5d6/);
  assert.match(review.rows[1].notes.join(' '), /治疗 1d8\+1d4\+5/);
  assert.deepEqual(state, before);
  const prepare = (state, file) => {
    const operation = service.operation(file);
    return applyWorldOperations(
      state,
      [
        {
          type: 'actor.runtime.perform',
          payload: { sceneId: world(state).activeSceneId, tokenId: 'owner', operation },
        },
      ],
      context
    ).state;
  };
  const ready = prepare(state, file);
  assertWorldV2(world(ready));
  const offense = { ...args, actionId: flare.id };
  const preview = previewAbilityCast(ready, offense, context);
  assert.equal(preview.action.check.dc, 16);
  assert.equal(preview.action.effects.damage[0].formula, '5d6');
  const result = cast(ready, offense, [1, 2, 3, 4, 5, 6]).state;
  const row = last(result).targets[0];
  assert.equal(row.check.saveSucceeded, false);
  assert.equal(row.appliedDamage, 17); // five d6 (2..6), less the foe's fire resistance
  assert.equal(row.damageSegments[0].roll.rolls.length, 5);
  assert.equal(getActor(undo(result, offense), 'a').system.runtime.health.current, 30);
  const file2 = JSON.parse(JSON.stringify(service.exportActor(getActor(result)).pack));
  assert.equal(file2.cards.find((c) => c.id === flare.id).effects.damage[0].formula, '0');
  const { state: high, args: highArgs } = setup(16);
  const upgraded = prepare(high, file2);
  const highPreview = previewAbilityCast(upgraded, { ...highArgs, actionId: flare.id }, context);
  assert.equal(highPreview.action.check.dc, 22);
  assert.equal(highPreview.action.effects.damage[0].formula, '10d6');
  const self = { ...highArgs, targetIds: [], actionId: relief.id };
  assert.equal(previewAbilityCast(upgraded, self, context).action.effects.healing.formula, '1d8+2d4+5');
  assert.equal(last(cast(upgraded, self, [4, 2, 3]).state).targets[0].appliedHealing, 14);
  const current = getActor(upgraded);
  const html = renderActorActionsTab({ actor: current, derived: ruleset.actor.derive(current), cardPack: service });
  assert.match(html, /当前 16 级 · DC 22 · 首段伤害 10d6/);
  const { state: low, args: lowArgs } = setup(1);
  const first = prepare(low, file2);
  assert.equal(
    previewAbilityCast(first, { ...lowArgs, targetIds: [], actionId: relief.id }, context).action.effects.healing
      .formula,
    '1d8+1'
  );
});

test('invalid level-based dice and caps cannot slip through a mixed import', () => {
  const actor = make('barrier');
  const before = structuredClone(actor);
  const dice = { perLevels: 2, sides: 6, maxDice: 10 };
  assert.doesNotThrow(() => service.parse(pack({ ...burst, scaling: { damage: { dice: { ...dice, maxDice: DICE_LIMITS.maxDicePerTerm } } } })));
  for (const damage of [
    { dice: { ...dice, sides: 1 } },
    { dice: { ...dice, perLevels: 0 } },
    { dice: { ...dice, maxDice: DICE_LIMITS.maxDicePerTerm + 1 } },
    { dice: { ...dice, maxDice: 1.5 } },
    { dice: { ...dice, formula: '2d8' } },
    { dice: '1d6' },
    { level: 'full', levelCap: -1 },
    { levelCap: 5 },
    { level: 'half', levelCap: 0 },
  ])
    assert.equal(apply(actor, pack(passive, { ...burst, scaling: { damage } })).blocked, 'invalid_rule_card');
  assert.throws(() => service.parse(pack({ ...burst, scaling: { dc: { dice } } })), { code: 'invalid_rule_card' });
  assert.deepEqual(actor, before);
});

test('large Chinese card exports can be imported again without losing entries to indentation or UTF-8 expansion', () => {
  const many = Array.from({ length: 1800 }, (_, i) => ({
    ...strike,
    id: 'rc-index-' + i,
    name: '试验 · 震慑打击 ' + i,
  }));
  const normalized = service.parse(pack(...many));
  assert.ok(Buffer.byteLength(JSON.stringify(normalized, null, 2)) > CARD_FILE_BYTES);
  const compact = stringifyCardFile(normalized);
  assert.ok(Buffer.byteLength(compact) <= CARD_FILE_BYTES);
  assert.deepEqual(service.parse(compact), normalized);
  assert.match(stringifyCardFile(pack(weapon)), /\n  "version": 2/);
  const all = service.wrap([...normalized.cards, ...normalized.cards.map((c) => ({ ...c, id: c.id + '-more' }))]);
  assert.throws(() => stringifyCardFile(all), { code: 'invalid_rule_card' });
  const chunks = splitCardPack(all);
  assert.equal(chunks.length, 2);
  assert.deepEqual(
    chunks.flatMap((f) => service.parse(stringifyCardFile(f)).cards),
    all.cards
  );
  const tiny = splitCardPack(service.wrap(Array(CARD_PACK_LIMIT + 1).fill(weapon)));
  assert.deepEqual(
    tiny.map((part) => part.cards.length),
    [CARD_PACK_LIMIT, 1]
  );
});

test('active skills can grant a named conditional passive until removal, even after JSON and world reload', () => {
  const actor = make('hero');
  const grant = { ...passive, source: 'skill', enabled: false, when: 'melee', name: '剑意' };
  assert.equal(apply(actor, pack(grant)).changed, true);
  const [change] = service.active.passiveChoices(actor);
  const ability = {
    ...guard,
    name: '传授剑意',
    effects: {
      modifier: {
        trigger: 'always',
        name: change.name,
        when: change.when,
        rounds: null,
        changes: change.changes,
      },
    },
  };
  const { state, args } = fixture({ cards: [ability, strike] });
  const save = { ...args, actionId: guard.id, targetIds: ['owner'] };
  const first = cast(state, save).state;
  const exported = service.exportActor(getActor(first)).pack.cards.find((c) => c.id === guard.id);
  assert.deepEqual(exported.effects, ability.effects);
  assertWorldV2(world(first));
  const after = advanceRound(advanceRound(JSON.parse(JSON.stringify(first))));
  assert.equal(getActor(after).effects[0].duration, undefined);
  assert.equal(getActor(after).effects[0].indefinite, true);
  assert.equal(previewAbilityCast(after, args, context).attacks[0].check.modifier, 2);
  const ranged = { ...strike, check: { ...strike.check, attackType: 'ranged' } };
  const other = fixture({ cards: [ability, ranged] });
  const shot = cast(other.state, { ...other.args, targetIds: ['owner'], actionId: guard.id }).state;
  assert.equal(previewAbilityCast(shot, other.args, context).attacks[0].check.modifier, 1);
  assert.equal(previewAbilityCast(undo(after, save), args, context).attacks[0].check.modifier, 1);
  for (const invalid of [{ when: 'unknown' }, { rounds: 0 }, { name: '' }, { when: 'fear' }]) {
    const bad = { ...ability, effects: { modifier: { ...ability.effects.modifier, ...invalid } } };
    assert.throws(() => service.parse(pack(bad)), { code: 'invalid_rule_card' });
  }
});

test('explicit unlimited duration overrides a status default, survives reapplication, cleanse and undo', () => {
  const buff = {
    ...guard,
    effects: { applyStatuses: [{ statusId: 'pf1e-haste', trigger: 'always', rounds: null }] },
  };
  const finite = {
    ...guard,
    id: 'rc-timed',
    effects: { applyStatuses: [{ statusId: 'pf1e-haste', trigger: 'always', rounds: 2 }] },
  };
  const clear = {
    ...guard,
    id: 'rc-clear',
    effects: { removeStatuses: [{ statusId: 'pf1e-haste', trigger: 'always' }] },
  };
  const { state, args } = fixture({ cards: [buff, finite, clear, strike] });
  const use = (s, card) => cast(s, { ...args, actionId: card.id, resolutionId: card.id }).state;
  const permanent = use(state, buff);
  const repeated = use(permanent, finite);
  const later = Array.from({ length: 6 }).reduce(advanceRound, repeated);
  const ac = (state) => previewAbilityCast(state, args, context).attacks[0].check.targetValue;
  assert.equal(ac(later), 11);
  const cleaned = use(later, clear);
  assert.equal(ac(cleaned), 10);
  const restored = undo(cleaned, { ...args, actionId: clear.id, resolutionId: clear.id });
  assert.equal(ac(restored), 11);
  assert.equal(getActor(restored, 'a').effects[0].indefinite, true);
  assert.equal(
    service.exportActor(getActor(restored)).pack.cards.find((c) => c.id === buff.id).effects.applyStatuses[0].rounds,
    null
  );
});

test('PF1e clocks run only in initiative and retain remaining rounds across combat, travel, rest and reload', () => {
  const { state, args } = fixture({ cards: [guard] });
  const use = (s, id) => cast(s, { ...args, targetIds: [id], actionId: guard.id, resolutionId: 'guard-' + id }).state;
  const applyOp = (s, type, payload = {}) =>
    applyWorldOperations(s, [{ type, payload }], { ...context, applyStatus: applyStatusMessage }).state;
  const enter = (s, ids) =>
    applyOp(s, 'combat.replace', {
      combatSystem: {
        schemaVersion: 1,
        combat: {
          id: 'combat',
          state: 'active',
          round: 1,
          turnIndex: 0,
          combatants: ids.map((tokenId) => ({ tokenId })),
        },
      },
    });
  const leave = (s) => applyOp(s, 'combat.replace', { combatSystem: { schemaVersion: 1, combat: null } });
  const tick = (s) => applyOp(s, 'combat.advance');
  const times = (s) => ['owner', 'a', 'b'].map((id) => getActor(s, id).effects[0]?.duration?.remaining);
  const granted = use(use(use(state, 'a'), 'b'), 'owner');
  assert.deepEqual(times(granted), [3, 3, 3]);
  assert.throws(() => tick(granted), { code: 'combat_not_active' });
  const started = enter(granted, ['owner', 'a']);
  const next = tick(started);
  assert.deepEqual(times(next), [3, 3, 3]);
  const stopped = leave(tick(next));
  assert.deepEqual(times(stopped), [2, 2, 3]);
  assert.throws(() => tick(stopped), { code: 'combat_not_active' });
  const rested = applyOp(JSON.parse(JSON.stringify(stopped)), 'actor.runtime.perform', {
    sceneId: args.sceneId,
    tokenId: 'owner',
    operation: { type: 'rest.long' },
  });
  assert.deepEqual(times(rested), [2, 2, 3]);
  const second = enter(rested, ['a']);
  assert.deepEqual(times(tick(second)), [2, 1, 3]);
  const done = tick(tick(second));
  assert.deepEqual(times(done), [2, 0, 3]);
  assert.equal(getActor(done, 'a').effects[0].enabled, false);
  const cleared = applyOp(leave(done), 'status.remove', {
    scope: 'syntheticActor',
    targetId: 'b',
    statusId: getActor(done, 'b').effects[0].definitionId,
  });
  assert.deepEqual(times(cleared), [2, 0, undefined]);
});

test('disabling and reloading a daily library power never refills it, removing the last source retires the pool', () => {
  const library = ruleset.actor.cardLibrary;
  const input = {
    kind: 'rule-card-pack', version: 3, ruleset: ruleset.id, packId: 'daily', revision: '1',
    cards: [{ id: 'gift', name: '受眷者', templateId: 'passive', modules: { passive: { ref: 'chm-trait-受眷者' } } }],
  };
  const { state, args } = fixture({ cards: [] });
  const trial = library.preview(getActor(state), input);
  const run = (current, operation) => applyWorldOperations(current, [{
    type: 'actor.runtime.perform', payload: { tokenId: args.casterTokenId, sceneId: args.sceneId, operation },
  }], context).state;
  const change = (current, action) => run(current, library.change(getActor(current), trial.rows[0].id, action).operation);
  const resource = current => getActor(current).system.runtime.resources['power-favored'];
  const use = { ...args, actionId: 'pf1e-power-favored', targetIds: [] };
  const learned = run(state, trial.operation);
  const paid = cast(learned, use).state;
  assert.equal(resource(paid).current, 0);
  const disabled = JSON.parse(JSON.stringify(change(paid, 'disable')));
  assert.equal(getActor(disabled).system.actions.length, 0);
  assert.equal(resource(disabled).current, 0);
  const enabled = change(disabled, 'enable');
  assert.equal(resource(enabled).current, 0);
  assert.throws(() => cast(enabled, { ...use, resolutionId: 'again' }), /不足/);
  assert.equal(resource(change(disabled, 'remove')), undefined);
  assert.equal(resource(change(enabled, 'remove')), undefined);
});

test('a granted background supplies its own active power, shares its daily pool and exports only the reference', () => {
  const ref = { mode: 'passive', ref: 'chm-trait-受眷者', enabled: true };
  const { state, args } = fixture({ cards: [ref] });
  const actor = getActor(state);
  assert.deepEqual(service.exportActor(actor), { pack: pack(ref), unsupported: [] });
  const use = { ...args, actionId: 'pf1e-power-favored', targetIds: [] };
  const preview = previewAbilityCast(state, use, context);
  assert.equal(preview.resource.current, 1);
  const active = cast(state, use).state;
  const effect = getActor(active).effects[0];
  assert.equal(effect.duration.remaining, 1);
  const stats = (s) => {
    const a = getActor(s);
    return ruleset.actor.derive(a, {
      effects: resolveStatuses(
        { actors: [a], tokens: [], statusDefinitions: world(s).statusDefinitions },
        { actor: a, ruleset }
      ).statuses,
    }).saves;
  };
  assert.equal(stats(active).will, stats(state).will + 1);
  assert.equal(previewAbilityCast(active, use, context).resource.current, 0);
  assert.throws(() => cast(active, { ...use, resolutionId: 'twice' }), /不足/);
  const restored = undo(active, use);
  assert.equal(stats(restored).will, stats(state).will);
  assert.equal(previewAbilityCast(restored, use, context).resource.current, 1);
  assert.throws(
    () =>
      applyWorldOperations(
        state,
        [{ type: 'actor.action.remove', payload: { actorId: 'hero', actionId: use.actionId } }],
        context
      ),
    { code: 'card_edit_required' }
  );
});

test('the dwarf cleric channels using one existing pool, with shared healing dice, spend, rollback and disabled-source checks', () => {
  const { state, args } = fixture({
    cards: [],
    modify(hero) {
      hero.system = ruleset.actor.templates.createFromPreset('pf1e-preset-dwarf-cleric-3', { id: 'hero' }).system;
    },
  });
  const use = { ...args, actionId: 'pf1e-power-cleric-channel-heal', targetIds: ['a', 'b'] };
  const preview = previewAbilityCast(state, use, context);
  assert.equal(preview.resource.resourceId, 'channel-energy');
  assert.equal(preview.action.effects.healing.formula, '2d6');
  const active = cast(state, use, [3, 4]).state;
  for (const id of use.targetIds) assert.equal(getActor(active, id).system.runtime.health.current, 37);
  assert.equal(getActor(active).system.resources.length, 1);
  const hurt = { ...use, actionId: 'pf1e-power-cleric-channel-harm', resolutionId: 'hurt' };
  assert.equal(previewAbilityCast(active, hurt, context).resource.current, 3);
  const damaged = cast(active, hurt, [1, 4, 6, 20]).state;
  assert.equal(getActor(damaged, 'a').system.runtime.health.current, 27);
  assert.equal(getActor(damaged, 'b').system.runtime.health.current, 32);
  assert.equal(previewAbilityCast(undo(active, use), hurt, context).resource.current, 4);
  world(state).actors[0].system.features.push({ id: 'clr-channel', name: '引导能量', enabled: false });
  assert.throws(() => cast(state, use), { code: 'ability_not_learned' });
});

test('class ranks and daily costs are rebuilt from real features instead of copied power actions', () => {
  const makeHero = (career, level, ids) =>
    fixture({
      cards: [],
      modify(hero) {
        const sys = hero.system;
        sys.identity.level = level + 2;
        sys.classes = [
          { id: career, level },
          { id: 'rogue', level: 2 },
        ];
        sys.features = ids.map((id) => ({ id, name: id, category: 'classFeature', enabled: true }));
        sys.attributes.int = 16;
        sys.attributes.cha = 14;
        sys.attributes.con = 14;
        hero.system = ruleset.actor.normalizeSystem(sys);
      },
    });
  const paladin = makeHero('paladin', 6, ['pal-lay-on-hands', 'paladin-4-1']);
  const use = { ...paladin.args, actionId: 'pf1e-power-paladin-heal' };
  const examine = (s, u) => previewAbilityCast(s, u, context);
  assert.equal(examine(paladin.state, use).action.effects.healing.formula, '3d6');
  const healed = cast(paladin.state, use, [1, 2, 3]).state;
  assert.equal(getActor(healed, 'a').system.runtime.health.current, 36);
  assert.equal(examine(healed, use).resource.current, 4);
  const channel = { ...use, actionId: 'pf1e-power-paladin-channel-heal', resolutionId: 'again' };
  assert.equal(examine(healed, channel).resource.amount, 2);
  const after = cast(healed, channel, [1, 2, 3]).state;
  assert.equal(examine(after, use).resource.current, 2);
  assert.equal(examine(undo(after, channel), use).resource.current, 4);
  const alchemist = makeHero('alchemist', 5, ['alchemist-1-2', 'alchemist-3-1', 'alchemist-5-1']);
  const bomb = { ...alchemist.args, actionId: 'pf1e-power-bomb' };
  const saved = world(alchemist.state).actors[0].system.actions.find((a) => a.id === bomb.actionId);
  saved.effects.damage[0].formula = '99d100';
  saved.cost = { type: 'none' };
  const original = examine(alchemist.state, bomb);
  assert.equal(original.resource.current, 8);
  assert.deepEqual(
    original.action.effects.damage.map((s) => s.formula),
    ['1d6+3', '2d6']
  );
  const burnt = cast(alchemist.state, bomb, [18, 3, 4, 5]).state;
  assert.equal(getActor(burnt, 'a').system.runtime.health.current, 18);
  const barbarian = makeHero('barbarian', 11, ['bbn-rage', 'bbn-greater-rage']);
  const rage = { ...barbarian.args, actionId: 'pf1e-power-barbarian', targetIds: [] };
  assert.equal(examine(barbarian.state, rage).definition.changes[0].value, 6);
  assert.equal(examine(cast(barbarian.state, rage).state, rage).resource.current, 25);
});

test('repeatable daily feats preserve charges across card import, load, disable, re-enable and rest', () => {
  const hero = make('hero');
  const sys = hero.system;
  sys.classes = [{ id: 'paladin', level: 6 }];
  sys.attributes.cha = 14;
  sys.features = ['pal-lay-on-hands', 'paladin-4-1'].map((id) => ({
    id,
    name: id,
    category: 'classFeature',
    enabled: true,
  }));
  const feats = ['额外圣疗', '额外引导', '精通导能'].map((name) => ({
    mode: 'passive',
    ref: 'chm-feat-' + name,
    ...(name === '额外圣疗' && { choice: '2' }),
  }));
  assert.ok(apply(hero, pack(...feats)).changed);
  const load = () => {
    hero.system = ruleset.actor.normalizeSystem(structuredClone(hero.system));
    return ruleset.actor.derive(hero).resources;
  };
  const read = () => {
    const r = load().find((res) => res.id === 'career-paladin');
    return [r.current, r.max];
  };
  assert.deepEqual(read(), [9, 9]);
  assert.equal(load().find((r) => r.id === 'power-channel-positive').current, 2);
  assert.equal(hero.system.actions.find((a) => a.id === 'pf1e-power-paladin-channel-harm').check.dc, 17);
  hero.system.runtime.resources['career-paladin'].current = 1;
  apply(hero, pack(...feats));
  assert.deepEqual(read(), [1, 9]);
  const toggle = (enabled) => {
    hero.system.features.find((f) => f.ruleId === feats[0].ref).enabled = enabled;
  };
  toggle(false);
  assert.deepEqual(read(), [0, 5]);
  toggle(true);
  assert.deepEqual(read(), [1, 9]);
  toggle(false);
  assert.deepEqual(read(), [0, 5]);
  assert.ok(ruleset.actor.applyRuntimeOperation(hero, { type: 'rest.long' }).changed);
  toggle(true);
  assert.deepEqual(read(), [9, 9]);
});

test('a smite belongs to one caster and target, changes reciprocal AC, bypasses DR and spends the special hit just once', () => {
  const { state, args } = fixture({
    cards: [],
    modify(hero, foe) {
      hero.system.classes = [{ id: 'paladin', level: 6 }];
      hero.system.combat.bab = 6;
      hero.system.attributes.cha = 16;
      hero.system.features = ['pal-smite-evil', 'paladin-4-2'].map((id) => ({
        id,
        name: id,
        category: 'classFeature',
      }));
      foe.system.identity = { ...foe.system.identity, alignment: 'LE', creatureType: '不死生物' };
      foe.system.defense.dr = '10/—';
      for (const actor of [hero, foe])
        actor.system.actions = [structuredClone(ruleset.actions.presets.find((a) => a.id === 'pf1e-longsword'))];
      hero.system = ruleset.actor.normalizeSystem(hero.system);
    },
  });
  const mark = { ...args, actionId: 'pf1e-power-smite-paladin' };
  const action = {
    sceneId: args.sceneId,
    action: 'resolve',
    resolutionId: 'swing',
    actionId: 'pf1e-longsword',
    casterTokenId: 'owner',
    targetTokenId: 'a',
    fullAttack: true,
  };
  const retaliate = { ...action, casterTokenId: 'a', targetTokenId: 'owner', fullAttack: false };
  const preview = (s, a = action) => previewWeaponAttack(s, a, context);
  const baseline = preview(state),
    originalAc = preview(state, retaliate).check.targetValue;
  const active = cast(state, mark).state;
  assert.equal(preview(active).check.modifier, baseline.check.modifier + 3);
  assert.equal(preview(active, retaliate).check.targetValue, originalAc + 3);
  assert.equal(preview(active).damage[0].bonus, baseline.damage[0].bonus + 12);
  assert.equal(previewAbilityCast(active, mark, context).resource.current, 1);
  const rolls = [16, 5, 16, 5];
  const done = applySceneWeapon(active, action, {
    ...context,
    rng() {
      return rolls.shift();
    },
  });
  assert.equal(done.result.damageSegments.length, 2);
  const [first, second] = done.result.damageSegments;
  assert.equal(first.amount, second.amount + 6);
  assert.equal(second.amount, 5 + ruleset.actor.derive(getActor(state)).abilities.str.mod + 6);
  assert.equal(preview(done.state).damage[0].bonus, baseline.damage[0].bonus + 6);
  const undone = applySceneWeapon(done.state, { ...action, action: 'undo' }, context).state;
  assert.equal(preview(undone).damage[0].bonus, baseline.damage[0].bonus + 12);
  assert.equal(preview(undo(undone, mark)).damage[0].bonus, baseline.damage[0].bonus);
});

test('spending ki and using flurry produces the correct full-attack sequence without granting extra ordinary attacks', () => {
  const { state, args } = fixture({
    cards: [],
    modify(hero) {
      hero.system.classes = [{ id: 'monk', level: 8, babBonus: 6 }];
      hero.system.combat.bab = 6;
      hero.system.attributes.str = 16;
      hero.system.features = ['mnk-ki-pool', 'mnk-flurry', 'mnk-unarmed', 'monk-7-1', 'monk-7-2'].map((id) => ({
        id,
        name: id,
        category: 'classFeature',
      }));
      hero.system.actions = [structuredClone(ruleset.actions.presets.find((a) => a.id === 'pf1e-unarmed-strike'))];
      hero.system = ruleset.actor.normalizeSystem(hero.system);
    },
  });
  const use = { ...args, actionId: 'pf1e-power-ki-strike-monk', targetIds: [] };
  const action = {
    sceneId: args.sceneId,
    actionId: 'pf1e-unarmed-strike',
    casterTokenId: 'owner',
    targetTokenId: 'a',
    fullAttack: true,
  };
  const preview = (s, flurry = true) => previewWeaponAttack(s, { ...action, flurry }, context);
  const active = cast(state, use).state;
  assert.deepEqual(preview(active, false).attackBonuses, [9, 4]);
  assert.deepEqual(preview(state).attackBonuses, [9, 9, 4, 4]);
  assert.deepEqual(preview(active).attackBonuses, [9, 9, 9, 4, 4]);
  assert.match(preview(active).tacticalNotes.join(' '), /魔法、寒铁、银/);
  assert.equal(previewAbilityCast(active, { ...use, actionId: 'pf1e-power-wholeness' }, context).resource.amount, 2);
});

test('active skills may grant their caster a passive once on a hit or failed save without buffing the victim', () => {
  const modifier = { ...guard.effects.modifier, trigger: 'onHit', recipient: 'caster' };
  const counter = { ...strike, effects: { modifier, damage: strike.effects.damage } };
  const { state, args } = fixture({ cards: [counter] });
  assert.equal(previewAbilityCast(state, args, context).grantCaster, true);
  assert.equal(getActor(cast(state, args, [1]).state).effects.length, 0);
  const done = cast(state, args, [16, 4]).state;
  assert.equal(getActor(done).effects.length, 1);
  assert.equal(getActor(done).effects[0].duration.remaining, 3);
  assert.equal(getActor(done, 'a').effects.length, 0);
  assert.equal(service.exportActor(getActor(done)).pack.cards[0].effects.modifier.recipient, 'caster');
  const restored = undo(done, args);
  assert.equal(getActor(restored).effects.length, 0);
  assert.deepEqual(getActor(restored, 'a').system.runtime.health, getActor(state, 'a').system.runtime.health);
  const multi = {
    ...burst,
    check: { ...burst.check, saveOutcome: 'negates' },
    effects: { modifier: { ...modifier, trigger: 'onSaveFail', rounds: null } },
  };
  const scene = fixture({ cards: [multi] });
  const act = { ...scene.args, actionId: multi.id, targetPoint: { x: 43, y: 40 }, targetIds: ['a', 'b'] };
  const buffed = cast(scene.state, act, [1, 1]).state;
  assert.equal(getActor(buffed).effects.length, 1);
  assert.equal(getActor(buffed).effects[0].indefinite, true);
  assert.deepEqual(last(buffed).targets.at(-1).applyStatuses[0].grantedByTargets, ['a', 'b']);
  const bad = { ...counter, effects: { modifier: { ...modifier, recipient: 'everyone' } } };
  assert.throws(() => service.parse(pack(bad)), { code: 'invalid_rule_card' });
});

function weaponFixture(names, modify, ref = 'pf1e-longsword') {
  const cards = [
    { ...weapon, ref },
    ...names.map((name) => ({
      mode: 'passive',
      ref: 'chm-feat-' + name,
      ...(['武器专攻', '精通重击'].includes(name) && { weaponActionId: ref }),
    })),
  ];
  const { state, args } = fixture({ cards, modify });
  const action = {
    sceneId: args.sceneId,
    action: 'resolve',
    resolutionId: 'swing',
    actionId: ref,
    casterTokenId: 'owner',
    targetTokenId: 'a',
  };
  const preview = (opts = {}, s = state) => previewWeaponAttack(s, { ...action, ...opts }, context);
  const resolve = (opts = {}, dice = [], s = state) =>
    applySceneWeapon(
      s,
      { ...action, ...opts },
      {
        ...context,
        rng(lo, hi) {
          const n = dice.shift();
          assert.ok(n >= lo && n < hi, n + ' outside ' + lo + '-' + hi);
          return n;
        },
      }
    );
  return { state, args, action, preview, resolve };
}

test('vital strike adds only base weapon dice once and penetrating strike distinguishes untyped DR', () => {
  const names = ['武器专攻', '穿透打击', '高等穿透打击', '要害打击', '精通要害打击'];
  const run = weaponFixture(names, (hero, foe) => {
    hero.system.attributes.str = 14;
    foe.system.defense.dr = '9/魔法, 8/—';
  });
  assert.equal(run.preview().damage.length, 1);
  assert.equal(run.preview({ vitalStrike: true }).damage[1].formula, '2d8');
  assert.throws(() => run.preview({ vitalStrike: true, fullAttack: true }), { code: 'invalid_weapon_options' });
  assert.throws(() => run.preview({ vitalStrike: true, opportunity: true }), { code: 'invalid_weapon_options' });
  const crit = run.resolve({ vitalStrike: true }, [20, 20, 3, 5, 6, 7]).result;
  assert.equal(crit.checks[0].isCrit, true);
  assert.equal(crit.damageSegments[1].amount, 13);
  assert.equal(crit.damageSegments[0].reduced, 3);
  assert.equal(crit.damageSegments[0].amount, 9);
});

test('movement opportunities apply Mobility only when appropriate and unarmed attacks can opt into lethal damage', () => {
  const run = weaponFixture(
    ['精通徒手打击', '战斗反射'],
    (hero, foe) => {
      hero.system.attributes.dex = 16;
      foe.system.features = [{ id: 'chm-feat-灵活移动', name: '灵活移动', enabled: true }];
    },
    'pf1e-unarmed-strike'
  );
  assert.equal(ruleset.actor.derive(getActor(run.state)).combat.opportunities, 4);
  const moving = run.preview({ opportunity: true, movingOpportunity: true });
  assert.equal(moving.check.targetValue, run.preview({ opportunity: true }).check.targetValue + 4);
  assert.equal(run.resolve({}, [18, 3]).result.damageSegments[0].woundType, 'B');
  assert.equal(run.resolve({ lethalUnarmed: true }, [18, 3]).result.damageSegments[0].woundType, 'L');
});

test('arcane strike grants a free, timed power, live CL bonus and magic DR bypass', () => {
  const run = weaponFixture(['奥术打击'], (hero, foe) => {
    const wizard = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'hero' });
    hero.system = wizard.system;
    hero.system.actions = [];
    foe.system.defense.dr = '10/魔法';
  });
  const use = { ...run.args, actionId: 'pf1e-power-arcane-strike', targetIds: [] };
  assert.equal(previewAbilityCast(run.state, use, context).resource, null);
  const active = cast(run.state, use).state;
  assert.equal(run.preview({}, active).damage[0].bonus, run.preview().damage[0].bonus + 2);
  assert.equal(run.resolve({}, [18, 5]).result.damageSegments[0].amount, 0);
  assert.ok(run.resolve({}, [18, 5], active).result.damageSegments[0].amount > 0);
  assert.equal(getActor(undo(active, use)).effects.length, 0);
});

test('two weapon attacks alternate actual weapons, respect action costs and apply rend only once per round', () => {
  const run = weaponFixture(['双武器格斗', '精通双武器格斗', '高等双武器格斗', '双武器撕裂'], (hero, foe) => {
    hero.system.combat.bab = 11;
    hero.system.attributes.str = 14;
    hero.system.actions = [structuredClone(ruleset.actions.presets.find((a) => a.id === 'pf1e-dagger'))];
    foe.system.health.max = 200;
    foe.system.runtime.health.current = 200;
  });
  run.state.preferences.combatSystem = {
    combat: { id: 'fight', state: 'active', round: 1, turnIndex: 0, combatants: [{ tokenId: 'owner' }] },
  };
  const choice = { fullAttack: true, offhandActionId: 'pf1e-dagger' };
  const plan = run.preview(choice);
  assert.deepEqual(plan.attackHands, ['main', 'off', 'main', 'off', 'main', 'off']);
  const mod = run.preview().check.modifier;
  assert.deepEqual(plan.attackBonuses, [mod - 2, mod - 2, mod - 7, mod - 7, mod - 12, mod - 12]);
  assert.throws(() => run.preview({ ...choice, fullAttack: false }), { code: 'invalid_weapon_options' });
  assert.throws(() => run.preview({ ...choice, hand: 'two' }), { code: 'invalid_weapon_options' });
  const hits = [17, 3, 17, 3, 17, 3, 17, 3, 17, 3, 17, 3];
  const done = run.resolve(choice, [...hits, 5]);
  assert.deepEqual(
    done.result.checks.map((c) => c.hand),
    plan.attackHands
  );
  assert.deepEqual(
    done.result.checks.map((c) => c.modifier),
    plan.attackBonuses
  );
  assert.deepEqual(
    done.result.damageSegments.map((s) => s.amount),
    [5, 4, 5, 4, 5, 4, 8]
  );
  const extra = { ...choice, resolutionId: 'next' };
  assert.throws(() => run.resolve(extra, [...hits], done.state), { code: 'action_budget_insufficient' });
  const again = run.resolve({ ...extra, forceTurnAction: true }, [...hits], done.state);
  assert.equal(again.resolution.turnAction.forced, true);
  assert.deepEqual(again.resolution.turnAction.slots, ['standard', 'move']);
  assert.equal(again.result.damageSegments.length, 6);
  const back = applySceneWeapon(done.state, { ...run.action, action: 'undo' }, context).state;
  assert.equal(getActor(back, 'a').system.runtime.health.current, 200);
});

test('critical feats are selected explicitly, use BAB for Fortitude and respect successful saves', () => {
  const run = weaponFixture(['致盲重击', '致聋重击'], (hero) => {
    hero.system.combat.bab = 6;
  });
  assert.throws(() => run.preview({ criticalFeats: ['致盲重击', '致聋重击'] }), { code: 'invalid_weapon_options' });
  assert.throws(() => run.preview({ criticalFeats: ['恶心重击'] }), { code: 'invalid_weapon_options' });
  const disabled = run.resolve({ criticalFeats: [] }, [20, 20, 2, 2]);
  assert.equal(getActor(disabled.state, 'a').effects.length, 0);
  const done = run.resolve({ criticalFeats: ['致盲重击'] }, [20, 20, 2, 2, 20, 3]);
  const [crit] = done.result.checks[0].criticalEffects;
  assert.equal(crit.save.targetValue, 16);
  assert.equal(crit.save.saveSucceeded, true);
  const [fx] = getActor(done.state, 'a').effects;
  assert.equal(fx.definitionId, 'pf1e-dazzled');
  assert.equal(fx.duration.remaining, 3);
  const fail = run.resolve({ criticalFeats: ['致聋重击'] }, [20, 20, 2, 2, 1]);
  assert.ok(getActor(fail.state, 'a').effects[0].indefinite);
  const back = applySceneWeapon(fail.state, { ...run.action, action: 'undo' }, context).state;
  assert.equal(getActor(back, 'a').effects.length, 0);
});

test('critical mastery combines later hits, stacking bleed only ticks in combat and healing ends it', () => {
  const run = weaponFixture(['流血重击', '恶心重击', '重击熟稔'], (hero) => {
    hero.system.combat.bab = 6;
    hero.system.actions = [ruleset.actions.presets.find((a) => a.id === 'pf1e-dagger')];
  });
  const choice = { fullAttack: true, criticalFeats: ['流血重击', '恶心重击'] };
  const done = run.resolve(choice, [20, 20, 2, 2, 20, 20, 2, 2]);
  const target = (s) => getActor(s, 'a');
  const check = (s, id) => target(s).effects.find((f) => f.definitionId === 'pf1e-' + id);
  assert.equal(check(done.state, 'bleeding-critical')?.stacks, 2);
  assert.equal(check(done.state, 'sickened')?.duration.remaining, 20);
  const back = applySceneWeapon(done.state, { ...run.action, action: 'undo' }, context).state;
  assert.equal(target(back).effects.length, 0);
  const start = (s, tokenId) =>
    applyWorldOperations(
      s,
      [
        {
          type: 'combat.replace',
          payload: {
            combatSystem: {
              schemaVersion: 1,
              combat: {
                id: 'battle',
                state: 'active',
                round: 1,
                turnIndex: 0,
                combatants: [{ tokenId }],
              },
            },
          },
        },
      ],
      context
    ).state;
  const tick = (s) => applyWorldOperations(s, [{ type: 'combat.advance' }], { ...context, rng: (min) => min }).state;
  const paused = tick(start(done.state, 'owner'));
  const health = (s) => target(s).system.runtime.health.current;
  assert.equal(health(paused), health(done.state));
  const bleeding = tick(start(paused, 'a'));
  assert.equal(health(bleeding), health(paused) - 4);
  assert.equal(check(bleeding, 'sickened').duration.remaining, 19);
  assert.throws(() => applySceneWeapon(bleeding, { ...run.action, action: 'undo' }, context), {
    code: 'weapon_undo_conflict',
  });
  const actor = world(bleeding).actors.find((a) => a.id === 'hero');
  const healing = { ...heal, rangeMeters: 12, targeting: { mode: 'single' }, effects: { healing: '1d8+2' } };
  assert.ok(apply(actor, pack(healing)).changed);
  const fixed = cast(bleeding, { ...run.args, actionId: heal.id }, [4]).state;
  assert.equal(check(fixed, 'bleeding-critical'), undefined);
  assert.ok(check(fixed, 'sickened'));
  assert.equal(check(undo(fixed, run.args), 'bleeding-critical').stacks, 2);
});

test('improved critical expands the real threat range, on the chosen weapon only', () => {
  const run = weaponFixture(['精通重击'], (hero) => {
    hero.system.combat.bab = 10;
  });
  assert.equal(run.preview().check.critThreatMin, 17);
  const hit = run.resolve({}, [17, 15, 3, 4]);
  const [check] = hit.result.checks;
  assert.ok(check.isCrit);
  assert.equal(check.critMultiplier, 2);
  assert.equal(hit.result.damageSegments[0].criticalTotals.length, 2);
  const ordinary = run.resolve({}, [16, 4]);
  assert.equal(ordinary.result.checks[0].isCrit, false);
});

test('custom granted skills use portable skill names and distinct check purposes across different row ids', () => {
  const card = {
    ...heal,
    name: '轻身',
    rangeMeters: 4,
    targeting: { mode: 'single' },
    effects: {
      modifier: {
        trigger: 'always',
        rounds: null,
        changes: [
          { target: 'system.checks.skill.acrobatics.jump', mode: 'add', value: 6, bonusType: 'competence' },
          { target: 'system.checks.skill.perception', mode: 'add', value: 3, bonusType: 'insight' },
        ],
      },
    },
  };
  const { state, args } = fixture({
    cards: [card],
    modify: (hero, foe) => {
      foe.system.skills = [{ id: 'parkour', name: '体操', ability: 'dex', ranks: 2, misc: 2 }];
    },
  });
  const stats = (s) => {
    const actor = getActor(s, 'a');
    const effects = resolveActorEffects(actor, world(s).statusDefinitions);
    return ruleset.actor.derive(actor, { effects }).checks.skills;
  };
  const done = cast(state, { ...args, actionId: card.id }).state;
  const parkour = stats(done).find((s) => s.id === 'parkour');
  assert.equal(parkour.total, stats(state)[0].total);
  assert.equal(parkour.uses[0].total, parkour.total + 6);
  const perception = stats(done).find((s) => s.name === '察觉');
  assert.equal(perception.total, perception.abilityMod + 3);
  assert.equal(stats(undo(done, args)).length, 1);
});

function consecutiveFixture(names) {
  const run = weaponFixture(names, (hero, foe, tokens) => {
    hero.system.combat.bab = 8;
    tokens[2].x = 41;
    tokens[2].y = 41;
    tokens.push({ ...tokens[2], id: 'c', x: 40 });
    foe.system.runtime.health.current = 5;
  });
  run.state.preferences.combatSystem = {
    combat: { id: 'round', state: 'active', round: 1, turnIndex: 0, combatants: [{ tokenId: 'owner' }] },
  };
  return run;
}

test('cleave stops after a miss, checks each target, applies AC once, refuses concealed targets and reverses atomically', () => {
  const run = consecutiveFixture(['顺势斩']);
  const follow = { followMode: 'cleave', followTargets: ['b'] };
  const stats = (s) =>
    ruleset.actor.derive(getActor(s), { effects: resolveActorEffects(getActor(s), world(s).statusDefinitions) });
  const wrong = { code: 'invalid_weapon_options' };
  assert.throws(() => run.preview({ ...follow, followTargets: ['a'] }), wrong);
  assert.throws(() => run.preview({ ...follow, followTargets: ['b', 'c'] }), wrong);
  assert.throws(() => run.preview({ ...follow, fullAttack: true }), wrong);
  assert.deepEqual(
    run.preview(follow).followTargets.map((t) => t.targetTokenId),
    ['b']
  );
  const denied = {
    ...context,
    source: { role: 'player' },
    authorizedSpellCaster: 'owner',
    spellVisibleTokenIds: new Set(['a', 'owner']),
  };
  assert.throws(() => applySceneWeapon(run.state, { ...run.action, ...follow }, denied), { code: 'weapon_gm_only' });
  const first = run.resolve(follow, [1]);
  assert.equal(first.result.followTargets.length, 0);
  assert.equal(stats(first.state).defense.ac, stats(run.state).defense.ac - 2);
  const done = run.resolve(follow, [14, 2, 13, 3]);
  assert.equal(done.result.followTargets.length, 1);
  assert.equal(getActor(done.state, 'b').system.runtime.health.current, 2);
  assert.throws(() => run.preview(follow, done.state), wrong);
  const back = applySceneWeapon(done.state, { ...run.action, action: 'undo' }, context).state;
  assert.equal(getActor(back, 'b').system.runtime.health.current, 5);
  assert.equal(getActor(back, 'a').system.runtime.health.current, 5);
  assert.equal(stats(back).defense.ac, stats(run.state).defense.ac);
  const far = structuredClone(run.state);
  world(far).scenes[0].tokens[2].x = 39;
  assert.throws(() => run.preview(follow, far), /相邻/);
});

test('greater cleave and improved cleaving finish have distinct stop conditions and a shared first-strike budget', () => {
  const follow = { followMode: 'cleave', followTargets: ['b', 'c'] };
  const run = consecutiveFixture(['大顺势斩', '精通终势斩']);
  const miss = run.resolve(follow, [15, 1, 1]);
  assert.equal(miss.result.followTargets.length, 1);
  assert.equal(miss.result.followTargets[0].check.hit, false);
  const finish = { ...follow, followMode: 'finish' };
  const weak = run.resolve(finish, [15, 4]);
  assert.equal(weak.result.followTargets.length, 0);
  const next = run.resolve(finish, [15, 5, 14, 6, 13, 4]);
  assert.equal(next.result.followTargets.length, 2);
  assert.equal(getActor(next.state, 'c').system.runtime.health.current, 1);
  assert.equal(getActor(next.state).effects.length, 0);
});

test('situational background benefits add rolls only for the selected use and subtype', () => {
  const cards = ['暗语通', '猎魔师', '感情用事', '创痕裔', '石像'].map((name) => ({
    mode: 'passive',
    ref: 'chm-trait-' + name,
  }));
  const { state } = fixture({
    cards,
    modify: (hero) => {
      hero.system.skills = [];
    },
  });
  const hero = getActor(state);
  const base = ruleset.actor.derive(hero);
  const skill = (name, id, amount) => {
    const row = base.checks.skills.find((s) => s.name === name);
    assert.ok(row, name);
    assert.equal(row.uses.find((use) => use.id === id).total, row.total + amount);
  };
  skill('察觉', 'surprise', -2);
  skill('唬骗', 'secret', 5);
  skill('察言观色', 'secret', 5);
  skill('知识（位面）', 'demon', 3);
  skill('易容', 'statue', 2);
  skill('生存', 'kin', 1);
  const saves = (subtypes) =>
    ruleset.actor.derive(hero, { attacker: { system: { identity: { subtypes } } }, saveTags: ['影响心灵', '危险'] })
      .saves;
  assert.equal(saves('恶魔，混乱').will, base.saves.will + 2);
  assert.equal(saves('魔鬼').will, base.saves.will);
  assert.equal(saves('恶魔').ref, base.saves.ref - 2);
});

test('a healing touch grants an unlimited, undoable stabilize ability without a slot', () => {
  const { state, args } = fixture({
    cards: [{ mode: 'passive', ref: 'chm-trait-救死师' }],
    modify: (_, foe) => {
      foe.system.runtime.health.current = -4;
    },
  });
  const actor = getActor(state);
  const action = actor.system.actions.find((a) => a.id === 'pf1e-power-stabilize');
  assert.ok(action);
  const health = (s) => {
    const victim = getActor(s, 'a');
    return ruleset.actor.derive(victim, { effects: resolveActorEffects(victim, world(s).statusDefinitions) }).health;
  };
  assert.ok(health(state).dying);
  const saved = cast(state, { ...args, actionId: action.id }).state;
  assert.equal(health(saved).current, -4);
  assert.ok(health(saved).stable);
  assert.ok(health(undo(saved, args)).dying);
});

test('at negative HP choose whether Diehard keeps you awake and recheck the death threshold', () => {
  for (const choice of ['保持清醒', '昏迷']) {
    const cards = [
      { mode: 'passive', ref: 'chm-feat-顽强', choice },
      { mode: 'passive', ref: 'chm-trait-不屈魂', choice: '感知阈值' },
    ];
    const { state } = fixture({
      cards,
      modify: (actor) => {
        actor.system.attributes.con = 10;
        actor.system.attributes.wis = 14;
        actor.system.runtime.health.current = -12;
      },
    });
    const actor = getActor(state);
    const { health } = ruleset.actor.derive(actor);
    assert.equal(health.thresholdAbility, 'wis');
    assert.equal(health.dying, false);
    assert.equal(health.unconscious, choice === '昏迷');
    assert.equal(health.disabled, choice === '保持清醒');
    assert.ok(health.stable);
    ruleset.actor.applyRuntimeOperation(actor, { type: 'health.damage', amount: 2 });
    assert.ok(ruleset.actor.derive(actor).health.dead);
  }
});

test('a shield bash in the off hand drops only the physical shield bonus and undo restores it', () => {
  for (const feat of [false, true]) {
    const run = weaponFixture(['双武器格斗', ...(feat ? ['精通盾击'] : [])], (hero) => {
      hero.system.defense.shieldBonus = 2;
      const bash = structuredClone(ruleset.actions.presets.find((a) => a.id === 'pf1e-dagger'));
      bash.id = 'chm-weapon-轻型盾牌';
      bash.name = '轻型盾牌';
      hero.system.actions = [bash];
    });
    const ac = (s) => ruleset.actor.derive(getActor(s)).defense.ac;
    const start = ac(run.state);
    const { state } = run.resolve({ fullAttack: true, offhandActionId: 'chm-weapon-轻型盾牌' }, [1, 1]);
    assert.equal(ac(state), start - (feat ? 0 : 2));
    const back = applySceneWeapon(state, { ...run.action, action: 'undo' }, context).state;
    assert.equal(ac(back), start);
  }
});

test('combat traits trigger from confirmed crits, have separate recipients and are reversible', () => {
  const traits = (names) =>
    names.split(' ').map((name) => ({ id: 'chm-trait-' + name, name, category: 'trait', enabled: true }));
  const run = weaponFixture([], (hero, foe) => {
    hero.system.features = traits('血染双刀 嗜血徒 杀人鬼 和平武器');
    foe.system.features = traits('怒战狂 决斗专家');
    hero.system.attributes.str = 10;
  });
  const hit = run.preview();
  assert.equal(run.preview({ singleAdjacent: true }).check.targetValue, hit.check.targetValue + 1);
  assert.equal(run.preview({ nonlethal: true }).check.modifier, hit.check.modifier - 2);
  const done = run.resolve({}, [20, 20, 3, 3]);
  assert.equal(done.result.damageSegments[0].amount, 8);
  const foe = (s) => getActor(s, 'a');
  assert.deepEqual(
    foe(done.state)
      .effects.map((e) => e.definitionId)
      .sort(),
    ['pf1e-bleed', 'pf1e-wrath']
  );
  const attack = (s) =>
    ruleset.actor.derive(foe(s), { effects: resolveActorEffects(foe(s), world(s).statusDefinitions) }).combat
      .meleeAttack;
  assert.equal(attack(done.state), attack(run.state) + 1);
  const back = applySceneWeapon(done.state, { ...run.action, action: 'undo' }, context).state;
  assert.deepEqual(foe(back).effects, []);
  const gentle = run.resolve({ nonlethal: true }, [18, 3]);
  assert.equal(foe(gentle.state).system.runtime.health.current, foe(run.state).system.runtime.health.current);
  assert.equal(foe(gentle.state).system.runtime.health.nonlethal, 3);
});

test('daily check powers derive their own skill options, roll two dice, spend once, and undo', () => {
  const cards = ['灵感力', '逻辑学', '遍历者', '调和师', '谛听', '梦境暗示', '被背叛', '凭依者'].map((name) => ({
    mode: 'passive',
    ref: 'chm-trait-' + name,
    ...(name === '凭依者' && { choice: '知识（奥秘）' }),
  }));
  const { state, args } = fixture({
    cards,
    modify: (hero) => {
      hero.system = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'hero' }).system;
      hero.system.attributes.cha = 16;
    },
  });
  const check = (mode, effectChoice) => ({
    ...args,
    targetIds: [],
    actionId: 'pf1e-power-check-' + mode,
    effectChoice,
  });
  const plan = (key, id) => previewAbilityCast(state, check(key, id), context);
  assert.ok(plan('any').effectOptions.some((o) => o.id === 'ability-wis'));
  assert.ok(!plan('logic').effectOptions.some((o) => o.id === 'ability-wis'));
  assert.ok(!plan('untrained').effectOptions.some((o) => o.id === 'skill-spellcraft'));
  assert.ok(plan('untrained').effectOptions.some((o) => o.name.startsWith('特技')));
  assert.equal(plan('lore').powerCheck.bonus, 14);
  assert.equal(plan('alchemy').powerCheck.bonus, 7);
  assert.equal(plan('dream').effectOptions.length, 3);
  assert.throws(() => cast(state, check('logic', 'ability-wis'), [1, 2]), { code: 'invalid_spell_option' });
  const use = check('logic', 'skill-spellcraft');
  const done = cast(state, use, [4, 19]).state;
  const report = (s) => s.preferences.chatSystem.messages.at(-1).data.targets[0].check;
  assert.equal(report(done).total, 31);
  assert.deepEqual(report(done).roll.rolls, [4, 19]);
  const left = (s) => previewAbilityCast(s, use, context).resource.current;
  assert.equal(left(done), 0);
  assert.equal(left(undo(done, use)), 1);
  assert.equal(report(cast(state, check('insight'), [17, 3]).state).natural, 3);
  const tremor = { ...args, actionId: 'pf1e-power-tremor', targetIds: [] };
  assert.equal(previewAbilityCast(state, tremor, context).resource.max, 2);
  const active = cast(state, tremor).state;
  const sense = (s) =>
    ruleset.actor.derive(getActor(s), { effects: resolveActorEffects(getActor(s), world(s).statusDefinitions) })
      .detection.senses.tremorsenseFeet;
  assert.equal(sense(active), 60);
  assert.equal(sense(undo(active, tremor)), 0);
});

function aidFixture(option = 'attack', helper = ['乐于助人'], both = [], other = []) {
  const cards = [
    ...helper.map((name) => ({ mode: 'passive', ref: 'chm-trait-' + name })),
    ...both.map((name) => ({ mode: 'passive', ref: 'chm-feat-' + name })),
  ];
  if (!cards.length) cards.push({ mode: 'passive', ref: 'pf1e-aid' });
  const { state, args } = fixture({
    cards,
    modify: (hero, foe, tokens) => {
      hero.system.attributes.str = 10;
      hero.system.combat.bab = 0;
      foe.system.combat.bab = 6;
      foe.system.defense.shieldBonus = 2;
      foe.system.features = [
        ...both.map((name) => ({ id: 'chm-feat-' + name, name, category: 'feat', enabled: true })),
        ...other.map((name) => ({ id: 'chm-trait-' + name, name, category: 'trait', enabled: true })),
      ];
      const sword = structuredClone(ruleset.actions.presets.find((a) => a.id === 'pf1e-longsword'));
      sword.id = 'training-blade';
      sword.targeting.includeAllies = true;
      foe.system.actions = [sword];
      tokens[2].x = 42;
    },
  });
  const aid = { ...args, targetIds: ['a', 'b'], actionId: 'pf1e-power-aid', effectChoice: option };
  const set = (casterTokenId, targetTokenId) => ({
    sceneId: args.sceneId,
    action: 'resolve',
    resolutionId: 'swing',
    fullAttack: true,
    targetTokenId,
    actionId: 'training-blade',
    casterTokenId,
  });
  const swing = (s, opts, action = 'resolve') =>
    applySceneWeapon(s, { ...opts, action }, { ...context, rng: () => 1 }).state;
  const preview = (s, opts) => previewWeaponAttack(s, opts, context);
  return {
    state,
    aid,
    assist: (n = 15) => cast(state, aid, [n]).state,
    swing,
    preview,
    ally: set('a', 'b'),
    otherTarget: set('a', 'owner'),
    enemy: set('b', 'a'),
  };
}

test('attack aid is tied to a helper and an opponent and only the first attack spends it', () => {
  const { state, aid, assist, swing, preview, ally, otherTarget } = aidFixture(
    'attack',
    ['乐于助人', '兄弟连'],
    [],
    ['偏执']
  );
  const plan = previewAbilityCast(state, aid, context);
  assert.equal(plan.powerCheck.dc, 15);
  assert.deepEqual(plan.targetIds, ['a']);
  const fail = assist(14);
  assert.equal(getActor(fail, 'a').effects.length, 0);
  const aided = assist();
  assert.equal(getActor(aided, 'a').effects.length, 1);
  assert.equal(getActor(aided, 'b').effects.length, 0);
  const [first, last] = preview(state, ally).attackBonuses;
  assert.deepEqual(preview(aided, ally).attackBonuses, [first + 4, last]);
  assert.deepEqual(preview(aided, otherTarget).attackBonuses, [first, last]);
  const struck = swing(aided, ally);
  assert.deepEqual(preview(struck, ally).attackBonuses, [first, last]);
  assert.deepEqual(preview(swing(struck, ally, 'undo'), ally).attackBonuses, [first + 4, last]);
});

test('defense aid spends against exactly one attack even on a miss and can be undone', () => {
  const { state, assist, swing, preview, enemy } = aidFixture('kin', ['护家者', '活雷锋']);
  const aided = assist();
  const ac = preview(state, enemy).check.targetValue;
  assert.equal(preview(aided, enemy).check.targetValue, ac + 6);
  const done = swing(aided, enemy);
  assert.deepEqual(
    last(done).targets[0].attackChecks.map((c) => c.targetValue),
    [ac + 6, ac]
  );
  assert.equal(preview(done, enemy).check.targetValue, ac);
  const restored = swing(done, enemy, 'undo');
  assert.equal(preview(restored, enemy).check.targetValue, ac + 6);
});

test('teamwork checks both participants and keeps help for the full round', () => {
  const { state, assist, swing, preview, ally } = aidFixture('attack', [], ['掠阵搭档', '空门大开']);
  const aided = assist();
  const before = preview(state, ally);
  assert.equal(preview(aided, ally).check.targetValue, before.check.targetValue - 2);
  assert.deepEqual(
    preview(aided, ally).attackBonuses,
    before.attackBonuses.map((n) => n + 2)
  );
  assert.deepEqual(
    preview(swing(aided, ally), ally).attackBonuses,
    before.attackBonuses.map((n) => n + 2)
  );
});

test('Raging Brutality requires active rage, spends three rounds and adds Constitution once per powered hit', () => {
  const run = weaponFixture(['狂暴猛击', '猛力攻击'], (hero) => {
    hero.system.attributes.str = 14;
    hero.system.attributes.con = 16;
    hero.system.classes = [{ id: 'barbarian', level: 11 }];
    hero.system.features = ['bbn-rage'].map((id) => ({ id, category: 'classFeature', name: id, enabled: true }));
  });
  const use = { ...run.args, actionId: 'pf1e-power-brutality', targetIds: [] };
  const rage = { ...use, actionId: 'pf1e-power-barbarian', resolutionId: 'rage' };
  assert.throws(() => cast(run.state, use), { code: 'ability_blocked' });
  const raging = cast(run.state, rage).state;
  const plan = (s) => previewAbilityCast(s, use, context);
  assert.equal(plan(raging).resource.amount, 3);
  const done = cast(raging, use).state;
  assert.equal(plan(done).resource.current, plan(raging).resource.current - 3);
  const two = { hand: 'two', powerAttack: true };
  const hit = run.resolve(two, [20, 20, 3, 3], done);
  assert.equal(hit.result.damageSegments.length, 2);
  assert.equal(hit.result.damageSegments[1].amount, 7);
  assert.equal(hit.result.damageSegments[1].critMultiplier, 1);
  assert.equal(run.resolve({ powerAttack: true }, [18, 3], done).result.damageSegments[1].amount, 5);
  assert.equal(run.resolve({ powerAttack: false }, [18, 3], done).result.damageSegments.length, 1);
  assert.equal(plan(undo(done, use)).resource.current, plan(raging).resource.current);
});

test('defense stance derives the trained Acrobatics bonus, applies once, expires and blocks attacks during total defense', () => {
  const run = weaponFixture(['本能防守', '谨慎战斗'], (hero) => {
    hero.system.skills = [{ id: 'acrobatics', name: '特技', ability: 'dex', ranks: 3 }];
    hero.system.features = [{ id: 'chm-trait-剑豪之眼', name: '剑豪之眼', category: 'trait', enabled: true }];
  });
  const use = { ...run.args, actionId: 'pf1e-power-defense', targetIds: [], effectChoice: 'fight' };
  const stat = (s) =>
    ruleset.actor.derive(getActor(s), { effects: resolveActorEffects(getActor(s), world(s).statusDefinitions) });
  const initial = stat(run.state);
  const guard = cast(run.state, use).state;
  assert.equal(stat(guard).defense.ac, initial.defense.ac + 6);
  assert.equal(stat(guard).saves.ref, initial.saves.ref + 4);
  assert.equal(stat(guard).combat.cmd, initial.combat.cmd + 10);
  assert.equal(run.preview({}, guard).check.modifier, run.preview().check.modifier - 4);
  assert.throws(() => cast(guard, { ...use, resolutionId: 'again', effectChoice: 'total' }), {
    code: 'ability_blocked',
  });
  const full = cast(run.state, { ...use, effectChoice: 'total' }).state;
  assert.equal(stat(full).defense.ac, initial.defense.ac + 9);
  assert.throws(() => run.preview({}, full), { code: 'invalid_weapon_options' });
  assert.equal(stat(undo(full, use)).defense.ac, initial.defense.ac);
});

test('druid wild shape grants only level-appropriate forms, uses its own charges and respects Natural Spell', () => {
  const makeDruid = (level, natural) =>
    fixture({
      cards: [
        { mode: 'passive', ref: 'chm-feat-施法免材' },
        ...(natural ? [{ mode: 'passive', ref: 'chm-feat-自然施法' }] : []),
      ],
      modify: (hero) => {
        // Multiclass test: the prepared wizard source already knows magic missile.
        hero.system = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'hero' }).system;
        hero.system.classes.push({ id: 'druid', level });
        const ids = [
          'drd-wild-shape',
          ...Array.from({ length: Math.floor(level / 2) - 2 }, (_, i) => 'druid-' + (6 + 2 * i) + '-1'),
        ];
        hero.system.features.push(...ids.map((id) => ({ id, category: 'classFeature', name: id, enabled: true })));
      },
    });
  const action = (args, effectChoice) => ({
    ...args,
    actionId: 'pf1e-power-wild-shape',
    targetIds: [],
    effectChoice,
  });
  const small = makeDruid(4, false);
  const base = action(small.args, 'animal-small');
  const details = previewAbilityCast(small.state, base, context);
  assert.equal(details.effectOptions.length, 2);
  assert.equal(details.resource.current, 1);
  assert.throws(() => cast(small.state, { ...base, effectChoice: 'animal-large' }), { code: 'invalid_spell_option' });
  const spell = (s) =>
    previewSpellCast(
      s,
      { sceneId: world(s).activeSceneId, casterTokenId: 'owner', targetIds: ['a'], spellId: 'pf1e-magic-missile' },
      context
    );
  const cat = cast(small.state, base).state;
  assert.ok(spell(cat).errors.some((s) => s.includes('动物形态')));
  const high = makeDruid(12, true);
  const large = action(high.args, 'animal-large');
  const choice = previewAbilityCast(high.state, large, context);
  assert.equal(choice.effectOptions.length, 26);
  assert.equal(choice.resource.current, 5);
  const animal = cast(high.state, large).state;
  assert.equal(spell(animal).components.natural, true);
  assert.equal(getActor(animal).effects[0].duration.remaining, 7200);
  const stats = (s) =>
    ruleset.actor.derive(getActor(s), { effects: resolveActorEffects(getActor(s), world(s).statusDefinitions) });
  assert.equal(stats(animal).abilities.str.score, stats(high.state).abilities.str.score + 4);
  const second = { ...large, resolutionId: 'again', effectChoice: 'fire-huge' };
  const fire = cast(animal, second).state;
  assert.equal(getActor(fire).effects.length, 1);
  assert.equal(stats(fire).defense.immuneCrit, true);
  assert.ok(stats(fire).defense.dr.includes('5/—'));
  const back = undo(fire, second);
  assert.equal(getActor(back).effects[0].source.effectChoice, 'animal-large');
  assert.equal(previewAbilityCast(back, large, context).resource.current, 4);
  assert.equal(previewAbilityCast(makeDruid(20, false).state, large, context).resource, null);
});

test('crafting computes time, component cost, charges and DC from typed inputs without editing money', () => {
  const cards = ['制造魔杖', '制造法杖', '制造奇物', '抄写卷轴', '调制药剂', '工艺协作', '领导力'].map((name) => ({
    mode: 'passive',
    ref: 'chm-feat-' + name,
  }));
  const { state, args } = fixture({
    cards,
    modify: (hero) => {
      hero.system = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'hero' }).system;
      hero.system.identity.level = 18;
      hero.system.attributes.cha = 20;
    },
  });
  const use = (kind, powerValues, effectChoice) => ({
    ...args,
    targetIds: [],
    actionId: 'pf1e-power-' + kind,
    powerValues,
    effectChoice,
  });
  const estimate = (kind, params) => previewAbilityCast(state, use('craft-' + kind, params), context).calculation;
  const scroll = estimate('scroll', { rank: 0, level: 1 });
  assert.deepEqual([scroll.price, scroll.cost, scroll.hours], [12.5, 6.25, 2]);
  assert.equal(estimate('potion', { rank: 1, level: 5 }).hours, 2);
  assert.equal(estimate('potion', { rank: 1, level: 6 }).hours, 8);
  assert.equal(estimate('staff', { price: 5800, level: 8 }).charges, 10);
  const wand = estimate('wand', { rank: 2, level: 3, extra: 50, rush: 1 });
  assert.deepEqual([wand.price, wand.cost, wand.charges, wand.hours, wand.dc], [4500, 4750, 50, 20, 13]);
  const repair = estimate('wondrous', { price: 4200, level: 6, repair: 1, team: 1, missing: 1 });
  assert.deepEqual([repair.cost, repair.hours, repair.dc], [1050, 10, 16]);
  for (const values of [{ rank: 5 }, { level: 0 }, { dc: 1 }, { extra: -1 }, { team: 1.5 }]) {
    assert.throws(() => cast(state, use('craft-wand', values)), { code: 'ability_blocked' });
  }
  const rolled = cast(state, use('craft-wand', { rank: 2, level: 3, team: 1 }, 'check-spellcraft'), [4]).state;
  assert.equal(last(rolled).targets[0].check.total, 18);
  assert.equal(last(rolled).targets[0].check.targetValue, 8);
  assert.equal(last(rolled).calculation.price, 4500);
  assert.deepEqual(getActor(rolled).system.currency, getActor(state).system.currency);
  const leadership = previewAbilityCast(state, use('leadership', { cohort: 2, following: -6 }), context).calculation;
  assert.equal(leadership.cohortLevel, 16);
  assert.deepEqual(leadership.followers, [30, 3, 1, 1, 0, 0]);
});

test('Mounted Combat rolls current Ride on the first actual hit, requires a strict win, and rolls back protection', () => {
  const { state, args } = fixture({
    cards: [{ mode: 'passive', ref: 'chm-feat-骑乘战斗' }],
    modify: (hero, foe, tokens) => {
      hero.system.skills = [{ id: 'ride', name: '骑术', ability: 'dex', ranks: 5 }];
      hero.system.attributes.dex = 10;
      foe.system.attributes.str = 10;
      const sword = structuredClone(ruleset.actions.presets.find((a) => a.id === 'pf1e-longsword'));
      sword.id = 'blade';
      sword.targeting.includeAllies = true;
      foe.system.actions = [sword];
      tokens[2].x = 42;
    },
  });
  const use = { ...args, actionId: 'pf1e-power-ride' };
  const ready = cast(state, use).state;
  assert.equal(getActor(ready, 'a').effects[0].source.pool.kind, 'ride');
  assert.throws(() => cast(ready, { ...use, resolutionId: 'again' }), { code: 'mounted_used' });
  const attack = {
    sceneId: args.sceneId,
    casterTokenId: 'b',
    targetTokenId: 'a',
    action: 'resolve',
    actionId: 'blade',
    resolutionId: 'attack',
  };
  function hit(s, ...dice) {
    return applySceneWeapon(s, attack, {
      ...context,
      rng: (lo, hi) => {
        const n = dice.shift();
        assert.ok(n >= lo && n < hi, n + ' outside ' + lo + '-' + hi);
        return n;
      },
    }).state;
  }
  const pool = (s) => getActor(s, 'a').effects[0].source.pool.remaining;
  const miss = hit(ready, 1);
  assert.equal(pool(miss), 1);
  const saved = hit(ready, 16, 12);
  assert.equal(last(saved).targets[0].check.ride.total, 17);
  assert.equal(last(saved).targets[0].check.hit, false);
  assert.equal(pool(saved), 0);
  const back = applySceneWeapon(saved, { ...attack, action: 'undo' }, context).state;
  assert.equal(pool(back), 1);
  const tie = hit(ready, 16, 11, 2);
  assert.equal(last(tie).targets[0].check.ride.avoided, false);
  assert.equal(last(tie).targets[0].check.hit, true);
  assert.equal(pool(tie), 0);
  const dismounted = structuredClone(ready);
  world(dismounted).scenes[0].tokens.find((t) => t.id === 'owner').x = 80;
  assert.equal(pool(hit(dismounted, 16, 2)), 1);
});

test('Watchful Eye and Spring Attack protect against one selected token, cautious withdrawal guards only the first two squares', () => {
  const { state, args } = fixture({
    cards: [
      { mode: 'passive', ref: 'chm-trait-警戒之眼' },
      { mode: 'passive', ref: 'chm-trait-谨慎战士' },
      { mode: 'passive', ref: 'chm-feat-跳跃攻击' },
    ],
    modify: (hero, foe, tokens) => {
      hero.system.attributes.dex = 16;
      foe.system.actions = [ruleset.actions.presets.find((a) => a.id === 'pf1e-longsword')];
      tokens[2].x = 42;
    },
  });
  state.preferences.combatSystem = {
    combat: {
      id: 'fight',
      state: 'active',
      round: 1,
      turnIndex: 0,
      combatants: [
        { tokenId: 'owner', initiative: 16 },
        { tokenId: 'a', initiative: 12 },
        { tokenId: 'b', initiative: 10 },
      ],
    },
  };
  const swing = (s, id = 'a', values = {}) =>
    previewWeaponAttack(
      s,
      {
        sceneId: args.sceneId,
        casterTokenId: id,
        targetTokenId: 'owner',
        actionId: 'pf1e-longsword',
        opportunity: true,
        movingOpportunity: true,
        ...values,
      },
      context
    );
  const use = { ...args, actionId: 'pf1e-power-spring' };
  assert.throws(() => cast(state, { ...use, powerValues: { before: 5, after: 10 } }), {
    code: 'invalid_ability_options',
  });
  assert.throws(() => cast(state, { ...use, powerValues: { before: 30, after: 10 } }), { code: 'spring_distance' });
  const spring = cast(state, { ...use, powerValues: { before: 10, after: 10 } }).state;
  assert.throws(() => swing(spring), { code: 'movement_protected' });
  assert.doesNotThrow(() => swing(spring, 'b'));
  const retreat = cast(state, { ...use, actionId: 'pf1e-power-withdraw', targetIds: [] }).state;
  assert.throws(() => swing(retreat, 'a', { movementSquare: 2 }), { code: 'movement_protected' });
  assert.doesNotThrow(() => swing(retreat, 'a', { movementSquare: 3 }));
  const base = swing(state).check.targetValue;
  world(state)
    .actors.find((a) => a.id === 'hero')
    .effects.push({
      id: 'flat',
      definitionId: 'pf1e-flat-footed',
      stacks: 1,
      enabled: true,
      source: { type: 'manual' },
    });
  assert.equal(swing(state).check.targetValue, base - 3);
  const watch = cast(state, { ...args, actionId: 'pf1e-power-watch' }, [16]).state;
  assert.equal(swing(watch).check.targetValue, base);
  assert.equal(swing(watch, 'b').check.targetValue, base - 3);
});

test('the downloadable active/passive examples affect only the chosen rolls and survive export', () => {
  const file = JSON.parse(readFileSync(new URL('../文档/示例/主动赋予被动.json', import.meta.url)));
  const { state, args } = fixture({
    cards: [
      ...file.cards,
      ...['pf1e-longsword', 'pf1e-longbow'].map((ref) => ({ mode: 'active', type: 'weapon', ref })),
    ],
  });
  const bonus = (s, actionId) =>
    previewWeaponAttack(s, { sceneId: args.sceneId, casterTokenId: 'owner', targetTokenId: 'a', actionId }, context)
      .check.modifier;
  const stance = cast(state, { ...args, actionId: 'rc-stance', targetIds: [] }).state;
  assert.equal(bonus(stance, 'pf1e-longsword'), bonus(state, 'pf1e-longsword') + 1);
  assert.equal(bonus(stance, 'pf1e-longbow'), bonus(state, 'pf1e-longbow'));
  assert.equal(getActor(stance).effects[0].duration.remaining, 3);
  const weaken = { ...args, actionId: 'rc-weaken', resolutionId: 'will' };
  const resisted = cast(stance, weaken, [20]).state;
  assert.equal(getActor(resisted, 'a').effects.length, 0);
  const failed = cast(stance, weaken, [1]).state;
  assert.equal(getActor(failed, 'a').effects[0].indefinite, true);
  assert.equal(getActor(failed, 'b').effects.length, 0);
  const exported = service.exportActor(getActor(failed)).pack;
  assert.equal(exported.cards.find((c) => c.id === 'rc-weaken').effects.modifier.rounds, null);
  assert.equal(service.preview(getActor(failed), file).changed, 0);
  assertWorldV2(world(failed));
});
