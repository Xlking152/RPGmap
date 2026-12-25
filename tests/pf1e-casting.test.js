import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePf1eSystem, applyPf1eActorOperation, derivePf1eActor } from '../src/rulesets/pf1e/actor.js';
import { parsePf1eDnnActorSheets } from '../src/rulesets/pf1e/importers/xlsx.js';
import { applyPf1eLevelUp, revertPf1eLastLevelUp } from '../src/rulesets/pf1e/progression.js';
import classes from '../packs/pf1e/classes.json' with { type: 'json' };
import { advanceCasting, revertCasting, resolveCasting, spellLevelFor } from '../src/rulesets/pf1e/casting.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { renderSpellSlotsStrip } from '../src/entities/sheet/modern-tabs.js';
import { selectSpellRank, spellRankPicker } from '../src/actions/ui/spell-rank.js';
import { castingOptions, spellControls, spellPayload } from '../src/actions/ui/spell-aim.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { previewSpellCast } from '../src/actions/spell-cast.js';
import { refundCasterResourceInState } from '../src/actions/resolution.js';

const haste = 'chm-spell-加速术';
const shield = 'pf1e-shield';
const mapPackage = { id: 'class', version: '1.0.0', width: 50, height: 50, metersPerUnit: 1, features: [] };
const ctx = { mapPackage, ruleset, source: { role: 'gm' } };
function actorWith(sources, rest = {}) {
  return { id: 'mage', type: 'pc', name: '施法者', system: normalizePf1eSystem({
    attributes: { int: 18, cha: 14, wis: 12 }, spellcasting: { sources },
    actions: [haste, shield, 'pf1e-bless'].map(id => ({ id, name: id, category: 'spell',
      cost: { type: 'spellSlot', spellLevel: 1 }, spellLevels: { 法师: 1 }, effects: { healing: '999' } })),
    ...rest,
  }) };
}
function sceneFor(actor) {
  const base = createInitialState(mapPackage);
  base.preferences.entitySystem = { schemaVersion: 4, actors: [actor], statusDefinitions: [...ruleset.statuses.definitions],
    tokens: [{ id: 'mage-token', placement: 'map', actorId: 'mage', actorLink: true, x: 5, y: 5, diameterMeters: 1, effects: [] }] };
  const world = createWorldV2FromRuntimeState(base, { mapPackage, ruleset, worldId: 'class-world' });
  return { state: projectWorldV2ToRuntimeState(base, world, ctx), sceneId: world.activeSceneId };
}
const systemOf = state => state.preferences.worldV2.actors[0].system;
const sourcesOf = state => systemOf(state).spellcasting.sources;
const op = (actor, type, rest, context) => applyPf1eActorOperation(actor, { type, ...rest }, context);
const operate = (state, type, payload) => applyWorldOperations(state, [{ type, payload }], ctx);
const cast = (state, payload) => operate(state, 'scene.spell.cast', payload);
const undo = (state, { resolutionId, sceneId }) => operate(state, 'scene.spell.undo', { resolutionId, sceneId });
function multiclass() {
  return actorWith([
    { id: 'wizard', casterLevel: 10, spellbook: [haste], spellSlots: { 3: 2 },
      preparedSlots: [{ id: 'prep-1', spellId: haste, level: 3 }, { id: 'prep-2', spellId: haste, level: 3 }] },
    { id: 'summoner', casterLevel: 4, knownSpellIds: [haste], spellSlots: { 2: 2 } },
  ]);
}

test('same spell has independent rank, DC, range, duration, target limit, spend and undo by source', () => {
  const { state, sceneId } = sceneFor(multiclass());
  const payload = { sceneId, casterTokenId: 'mage-token', spellId: haste, resolutionId: 'one', targetIds: ['mage-token'] };
  assert.throws(() => cast(state, payload), { code: 'casting_source_required' });
  assert.throws(() => cast(state, { ...payload, castingSourceId: 'bard' }), { code: 'casting_source_invalid' });
  const wizard = { ...payload, castingSourceId: 'wizard', preparedSlotId: 'prep-2' };
  const summoner = { ...payload, castingSourceId: 'summoner', resolutionId: 'two' };
  const a = previewSpellCast(state, wizard, ctx);
  const b = previewSpellCast(state, summoner, ctx);
  for (const [preview, cl, level, dc, range] of [[a,10,3,17,15],[b,4,2,14,10.5]]) {
    assert.equal(preview.spellLevel, level);
    assert.equal(preview.dc, dc);
    assert.equal(preview.casterLevel, cl);
    assert.equal(preview.action.targeting.maxTargets, cl);
    assert.equal(preview.action.rangeMeters, range);
    assert.equal(preview.action.effects.applyStatuses[0].duration.value, cl);
  }
  const one = cast(state, wizard);
  assert.equal(one.results[0].resourceConsumed.preparedSlotId, 'prep-2');
  assert.equal(sourcesOf(one.state)[0].preparedSlots[1].spent, true);
  assert.throws(() => cast(one.state, { ...wizard, resolutionId: 'retry' }), { code: 'spell_not_prepared' });
  const two = cast(one.state, summoner);
  assert.equal(two.results[0].resourceConsumed.castingSourceId, 'summoner');
  const restored = undo(two.state, summoner).state;
  const [wiz, sum] = sourcesOf(restored);
  assert.equal(wiz.spellSlots[3].current, 1);
  assert.equal(sum.spellSlots[2].current, 2);
  assert.equal(wiz.preparedSlots[1].spent, true);
  const back = undo(restored, wizard).state;
  assert.equal(sourcesOf(back)[0].spellSlots[3].current, 2);
  assert.equal(sourcesOf(back)[0].preparedSlots.some(s => s.spent), false);
});

test('legacy single preserves expenditure, ambiguous dual-class sheets require GM-balanced migration once', () => {
  const raw = { identity: { className: '法师 5 / 战士 1' }, spellcasting: { casterLevel: 5, spellSlots: { 3: { max: 4 } } },
    runtime: { spellSlots: { 3: { current: 1 } } } };
  const single = actorWith(null, raw);
  assert.equal(single.system.spellcasting.sources[0].spellSlots[3].current, 1);
  assert.equal(resolveCasting(single.system.spellcasting, { spellId: haste }).level, 3);
  const actor = actorWith(null, { ...raw, classes: [{ name: '法师', level: 5 }, { name: '召唤师', level: 4 }] });
  assert.equal(actor.system.spellcasting.migrationRequired, true);
  op(actor, 'rest.long');
  assert.equal(actor.system.runtime.spellSlots[3].current, 1);
  assert.throws(() => op(actor, 'spellSlot.step', { level: 3, amount: 1 }), { code: 'casting_migration_required' });
  const allocations = [
    { castingSourceId: 'wizard', casterLevel: 5, spellSlots: { 3: { current: 1, max: 3 } } },
    { castingSourceId: 'summoner', casterLevel: 4, spellSlots: { 3: { current: 0, max: 1 } } },
  ];
  assert.throws(() => op(actor, 'casting.migrate', { allocations }, { source: { role: 'player' } }), { code: 'casting_gm_only' });
  const fake = structuredClone(allocations);
  fake[1].spellSlots[3].current = 1;
  assert.throws(() => op(actor, 'casting.migrate', { allocations: fake }), { code: 'casting_migration_totals' });
  assert.match(renderSpellSlotsStrip({ actor, derived: derivePf1eActor(actor), rulesetId: 'pf1e',
    runtimeInteractive: true, canManage: true }), /data-casting-allocate/);
  op(actor, 'casting.migrate', { allocations });
  const normalized = normalizePf1eSystem(actor.system);
  assert.deepEqual(normalized.spellcasting.sources.map(s => s.spellSlots[3].current), [1, 0]);
  assert.throws(() => op(actor, 'casting.migrate', { allocations }), { code: 'casting_migration_invalid' });
  assert.throws(() => op(actor, 'spellSlot.step', { level: 3, amount: -1 }), { code: 'casting_source_required' });
  assert.throws(() => resolveCasting(normalized.spellcasting, { castingSourceId: 'wizard', spellId: haste }), { code: 'spell_not_known' });
});

test('prepared, spontaneous and hybrid have distinct learning and preparation limits', () => {
  const actor = actorWith([{ id: 'wizard', casterLevel: 1, spellSlots: { 1: 2 } },
    { id: 'sorcerer', casterLevel: 1, spellSlots: { 1: 3 }, knownLimit: { 1: 1 } },
    { id: 'arcanist', casterLevel: 1, spellSlots: { 1: 2 }, preparedLimit: { 1: 1 } }]);
  const prepare = (castingSourceId, spellId = shield) => op(actor, 'casting.prepare', { castingSourceId, spellId });
  for (const castingSourceId of ['wizard','sorcerer','arcanist']) {
    op(actor, 'casting.learn', { castingSourceId, spellId: shield });
    assert.throws(() => op(actor, 'casting.learn', { castingSourceId, spellId: 'pf1e-bless' }), { code: 'spell_class_forbidden' });
  }
  assert.equal(prepare('wizard').value, 'prep-1');
  assert.equal(prepare('wizard').value, 'prep-2');
  assert.throws(() => prepare('wizard'), { code: 'prepared_slots_full' });
  assert.throws(() => prepare('sorcerer'), { code: 'spell_not_known' });
  assert.equal(prepare('arcanist').value, 'prep-1');
  assert.throws(() => prepare('arcanist'), { code: 'prepared_slots_full' });
  const { state, sceneId } = sceneFor(actor);
  const payload = { sceneId, spellId: shield, casterTokenId: 'mage-token', castingSourceId: 'arcanist', resolutionId: 'one' };
  const one = cast(state, payload);
  const two = cast(one.state, { ...payload, resolutionId: 'two' });
  assert.equal(sourcesOf(two.state)[2].spellSlots[1].current, 0);
  assert.equal(sourcesOf(two.state)[2].preparedSlots[0].spent, undefined);
  const rest = operate(two.state, 'actor.runtime.perform', { sceneId, actorId: 'mage', operation: { type: 'rest.long' } });
  assert.equal(sourcesOf(rest.state)[2].spellSlots[1].current, 2);
  const tomorrow = cast(rest.state, { ...payload, resolutionId: 'new-day' });
  const stale = refundCasterResourceInState(tomorrow.state, one.results[0].resourceConsumed, { ruleset });
  assert.equal(stale.refunded, false);
  assert.equal(sourcesOf(stale.state)[2].spellSlots[1].current, 1);
});

test('school and domain slots are restricted, separately recorded and refunded', () => {
  const actor = actorWith([{ id: 'wizard', casterLevel: 5, spellSlots: { 1: 2 }, spellbook: [shield] }]);
  const spec = { poolId: 'school', castingSourceId: 'wizard', maxByLevel: { 1: 1 }, spellIds: [] };
  op(actor, 'casting.pool', spec);
  const selection = { spellId: shield, castingSourceId: 'wizard', poolId: 'school' };
  assert.throws(() => op(actor, 'casting.prepare', selection), { code: 'spell_pool_forbidden' });
  op(actor, 'casting.pool', { ...spec, spellIds: [shield] });
  const preparedSlotId = op(actor, 'casting.prepare', selection).value;
  const { state, sceneId } = sceneFor(actor);
  const payload = { sceneId, casterTokenId: 'mage-token', resolutionId: 'paid', spellId: shield, preparedSlotId };
  const paid = cast(state, payload);
  const [source] = sourcesOf(paid.state);
  assert.equal(source.spellSlots[1].current, 2);
  assert.equal(source.pools[0].spellSlots[1].current, 0);
  assert.throws(() => op({ system: systemOf(paid.state) }, 'casting.unprepare', { preparedSlotId }), { code: 'prepared_slot_spent' });
  assert.equal(sourcesOf(undo(paid.state, payload).state)[0].pools[0].spellSlots[1].current, 1);
});

test('prestige progression advances explicit traditions and reverts only awarded capacity', () => {
  const actor = actorWith([{ id: 'wizard', progressionLevel: 1, casterLevel: 1, spellSlots: { 1: { max: 2, current: 1 } } },
    { id: 'cleric', progressionLevel: 1, casterLevel: 1, spellSlots: { 1: 1 } }]);
  const classes = ['wizard','cleric'].map(id => ({ id, spellSlotsByLevel: { 1: { 1: 1 }, 2: { 1: 2 } } }));
  const prestige = { id: 'mystic-theurge', spellcasting: { advanceWhen: [true], traditions: ['arcane','divine'] } };
  const advance = ids => advanceCasting(actor.system, prestige, { nextClassLevel: 1 },
    { castingSourceIds: ids }, { classDefinitions: classes });
  assert.throws(() => advance(['wizard']), { code: 'casting_source_required' });
  const history = advance(['cleric','wizard']);
  assert.deepEqual(actor.system.spellcasting.sources.map(s => s.casterLevel), [2,2]);
  op(actor, 'spellSlot.step', { castingSourceId: 'wizard', level: 1, amount: -1 });
  revertCasting(actor.system, history);
  assert.deepEqual(actor.system.spellcasting.sources.map(s => s.casterLevel), [1,1]);
  assert.deepEqual(actor.system.spellcasting.sources.map(s => s.spellSlots[1].current), [0,1]);
});

test('UI requires explicit multiclass choice and submits only source and prepared IDs', () => {
  const actor = multiclass();
  const html = renderSpellSlotsStrip({ actor, derived: derivePf1eActor(actor), rulesetId: 'pf1e', runtimeInteractive: true });
  assert.match(html, /每日准备/);
  assert.match(html, /自发施法/);
  assert.doesNotMatch(html, /专属位设置/);
  const spell = { sceneId: 'a', ...castingOptions({ ruleset }, actor, haste) };
  assert.equal(spell.options.length, 2);
  const active = { spell, casterToken: { id: 'mage-token' }, action: { id: haste, targeting: { mode: 'multi' } },
    selectedTargetIds: ['mage-token'] };
  const controls = spellControls({}, active, { hitTokens: [] }, { canConfirm: true });
  assert.match(controls, /data-spell-source/);
  assert.match(controls, /data-aim-confirm="true" disabled/);
  assert.throws(() => spellPayload(active, true, true), /选择施法职业/);
  Object.assign(spell, { chooseSource: false, castingSourceId: 'wizard', preparedSlotId: 'prep-1' });
  assert.deepEqual(spellPayload(active, true, true), { sceneId: 'a', spellId: haste, casterTokenId: 'mage-token',
    castingSourceId: 'wizard', preparedSlotId: 'prep-1', targetIds: ['mage-token'] });
  assert.equal(spellLevelFor(actor.system.spellcasting.sources[1], haste), 2);
});

test('caster preset advances from its original class level, an extra class starts independently and reverts cleanly', () => {
  const wizard = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5');
  op(wizard, 'spellSlot.step', { level: 3, amount: -1 });
  const context = { classes: classes.items, classDefinitions: classes.items };
  const level = classId => applyPf1eLevelUp(wizard, { classId, hpMode: 'average' }, context);
  const next = level('wizard');
  assert.equal(next.ok, true, JSON.stringify(next.errors));
  assert.equal(next.preview.nextClassLevel, 6);
  assert.equal(next.actor.system.spellcasting.sources[0].casterLevel, 6);
  const cleric = level('cleric');
  assert.equal(cleric.ok, true, JSON.stringify(cleric.errors));
  assert.equal(cleric.preview.before.casterLevel, 0);
  assert.equal(cleric.preview.after.casterLevel, 1);
  for (const result of [next,cleric]) {
    const history=result.actor.system.progression.levelHistory;
    assert.deepEqual(history,JSON.parse(JSON.stringify(history)), 'Level history must survive world document validation');
  }
  const sources = cleric.actor.system.spellcasting.sources;
  assert.deepEqual(sources.map(source => source.id), ['wizard','cleric']);
  assert.equal(sources[0].spellSlots[3].current, 1);
  assert.equal(sources[1].spellSlots[1].max, 2);
  const back = revertPf1eLastLevelUp(cleric.actor);
  assert.equal(back.actor.system.spellcasting.sources.length, 1);
  assert.equal(back.actor.system.spellcasting.sources[0].spellSlots[3].current, 1);
});

test('XLSX class name uses the registered casting ability and imported free text remains inert', () => {
  const sheet = values => ({ cells: new Map(Object.entries(values)), images: [] });
  const parsed = parsePf1eDnnActorSheets({ mainStats: sheet({ A1: '职业', B1: '牧师', A2: '等级', B2: 3 }),
    spells: sheet({ A1: '1环', B1: 2, A2: '法术名', B2: '环', C2: '说明', A3: '治疗轻伤', B3: 1, C3: '999d100' }) });
  const actor = ruleset.actor.createFromImport(parsed);
  const source = actor.system.spellcasting.sources[0];
  assert.equal(source.id, 'cleric');
  assert.equal(source.ability, 'wis');
  assert.equal(source.spellSlots[1].max, 2);
  assert.deepEqual(source.spellbook, []);
  assert.equal(spellLevelFor(source, actor.system.actions[0].id), null);
});

const heightenFeat = { id: 'chm-feat-法术升阶', name: '法术升阶', featureType: 'feat', enabled: true };
function singleCastScene(source, features = [heightenFeat], spellId = shield) {
  const actor = actorWith([source], { features });
  const { state, sceneId } = sceneFor(actor);
  return { actor, state, payload: { sceneId, spellId, casterTokenId: 'mage-token', resolutionId: 'high' } };
}

test('a higher slot is opt-in and independent of effective spell level, CL and undo', () => {
  const { state, payload } = singleCastScene({ id: 'sorcerer', knownSpellIds: [shield], casterLevel: 7,
    spellSlots: { 1: { current: 0, max: 3 }, 2: 1, 3: 2 } });
  const low = previewSpellCast(state, payload, ctx);
  assert.match(low.errors.join(), /高环位/);
  assert.equal(low.slotOptions.length, 5);
  assert.match(spellRankPicker(low.slotOptions), /2 环 · 代付 · DC 13/);
  assert.throws(() => cast(state, payload), { code: 'insufficient_resource' });
  const spell = { sceneId: payload.sceneId, preparedSlotId: 'old' };
  selectSpellRank(spell, '2/0/0');
  const paid = spellPayload({ spell, casterToken: { id: 'mage-token' }, action: low.action }, false, true);
  assert.equal(paid.preparedSlotId, undefined);
  const high = previewSpellCast(state, paid, ctx);
  assert.deepEqual([high.spellLevel, high.slotLevel, high.effectiveLevel, high.dc, high.resource.spellLevel], [1,2,1,13,2]);
  const raised = previewSpellCast(state, { ...paid, heighten: true }, ctx);
  assert.deepEqual([raised.effectiveLevel, raised.dc, raised.casterLevel], [2,14,7]);
  assert.deepEqual(raised.action.effects, high.action.effects);
  const result = cast(state, { ...payload, ...paid });
  const slot = sourcesOf(result.state)[0].spellSlots;
  assert.deepEqual([1,2,3].map(i => slot[i].current), [0,0,2]);
  assert.equal(result.results[0].resourceConsumed.spellLevel, 2);
  assert.throws(() => cast(result.state, { ...paid, resolutionId: 'same-cost-again' }), { code: 'insufficient_resource' });
  assert.equal(sourcesOf(undo(result.state, payload).state)[0].spellSlots[2].current, 1);
});

test('higher preparation reserves one exact copy, preserves pool isolation, checks free slots again on submit', () => {
  const { actor, state, payload } = singleCastScene({ id: 'wizard', spellbook: [shield, haste], casterLevel: 5,
    spellSlots: { 1: 0, 2: 1, 3: 1 }, preparedSlots: [{ id: 'held', spellId: haste, level: 3 }],
    pools: [{ id: 'special', spellSlots: { 2: 2 }, spellIds: [haste] }] });
  const high = { ...payload, slotLevel: 2, heighten: true };
  const fill = { ...high, prepareOnCast: true };
  const plan = previewSpellCast(state, payload, ctx);
  assert.equal(plan.slotOptions.filter(s => s.slotLevel === 3).length, 0);
  assert.equal(plan.slotOptions.filter(s => s.prepareOnCast).length, 2);
  assert.throws(() => cast(state, { ...fill, slotLevel: 3 }), { code: 'spell_not_prepared' });
  assert.throws(() => cast(state, high), { code: 'spell_not_prepared' });
  const castNow = cast(state, fill);
  const used = sourcesOf(castNow.state)[0];
  assert.equal(used.spellSlots[2].current, 0);
  assert.equal(used.pools[0].spellSlots[2].current, 2);
  assert.equal(used.preparedSlots.length, 1);
  assert.equal(sourcesOf(undo(castNow.state, fill).state)[0].spellSlots[2].current, 1);
  op(actor, 'casting.prepare', { castingSourceId: 'wizard', spellId: shield, slotLevel: 2, heighten: true });
  const update = sceneFor(actor).state;
  assert.throws(() => cast(update, fill), { code: 'spell_not_prepared' });
  const option = previewSpellCast(update, high, ctx);
  assert.equal(option.dc, 16);
  assert.ok(option.preparedSlotId);
  const prepared = { ...high, preparedSlotId: option.preparedSlotId };
  assert.throws(() => cast(update, { ...prepared, heighten: false }), { code: 'spell_not_prepared' });
  const done = cast(update, prepared);
  assert.equal(sourcesOf(done.state)[0].preparedSlots[1].spent, true);
  assert.equal(sourcesOf(undo(done.state, high).state)[0].preparedSlots[1].spent, undefined);
  assert.match(renderSpellSlotsStrip({ actor, derived: derivePf1eActor(actor), rulesetId: 'pf1e',
    runtimeInteractive: true, canManage: true }), /升阶/);
});

test('only an enabled canonical feat can heighten, and hybrid casting cannot skip learning or preparation', () => {
  for (const features of [[], [{ ...heightenFeat, id: 'fake' }], [{ ...heightenFeat, enabled: false }]]) {
    const { state, payload } = singleCastScene({ id: 'arcanist', spellbook: [shield], spellSlots: { 1: 0, 2: 1 },
      preparedSlots: [{ id: 'one', spellId: shield, level: 1 }] }, features);
    assert.throws(() => cast(state, { ...payload, slotLevel: 2, heighten: true }), { code: 'heighten_unavailable' });
    assert.throws(() => cast(state, { ...payload, slotLevel: 2, prepareOnCast: true }), { code: 'invalid_spell_preparation' });
    for (const slotLevel of [0, 3.5, '2', 10, null]) {
      assert.throws(() => cast(state, { ...payload, slotLevel }), { code: 'invalid_spell_slot_level' });
    }
    assert.equal(sourcesOf(cast(state, { ...payload, slotLevel: 2 }).state)[0].spellSlots[2].current, 0);
  }
  const { state, payload } = singleCastScene({ id: 'arcanist', spellbook: [shield], spellSlots: { 2: 1 } });
  assert.throws(() => cast(state, { ...payload, slotLevel: 2 }), { code: 'spell_not_prepared' });
});

test('a wizard may prepare an extended buff only in the correct slot and must cast the same version', () => {
  const feat = {id:'chm-feat-法术延时', name:'法术延时', enabled:true};
  const { actor,payload } = singleCastScene({ id:'wizard', spellbook:[shield], casterLevel:5, spellSlots:{1:1,2:1,3:1} },[feat]);
  const options = { castingSourceId:'wizard', spellId:shield, slotLevel:2, metamagic:['extend'] };
  op(actor,'casting.prepare',options);
  const state = sceneFor(actor).state;
  const stored = sourcesOf(state)[0].preparedSlots[0];
  assert.deepEqual(stored.metamagic,['extend']);
  const request = { ...payload, ...options, preparedSlotId:stored.id };
  assert.throws(() => cast(state, { ...request, metamagic: undefined }), {code:'spell_not_prepared'});
  const preview = previewSpellCast(state,request,ctx);
  assert.equal(preview.action.effects.applyStatuses[0].duration.value,100);
  assert.equal(preview.effectiveLevel,1);
  assert.match(spellRankPicker(preview.slotOptions),/延时/);
  const selection = {};
  selectSpellRank(selection,'2/0/0/extend');
  assert.deepEqual(selection.metamagic,['extend']);
  selectSpellRank(selection,'1/0/0');
  assert.equal(selection.metamagic,undefined);
  const done = cast(state, request).state;
  assert.equal(sourcesOf(done)[0].preparedSlots[0].spent,true);
  assert.deepEqual(sourcesOf(undo(done,request).state)[0].preparedSlots[0],stored);
});

test('Magical Lineage reduces a positive surcharge once for the selected spell, with matching preview and payment',()=>{
  const choices=[{id:'chm-trait-魔法裔',name:'魔法裔',choice:shield},{id:'chm-feat-法术延时',name:'法术延时'},heightenFeat];
  const {actor,payload}=singleCastScene({id:'wizard',spellbook:[shield,haste],casterLevel:5,spellSlots:{1:1,2:1,3:1}},choices);
  const options={castingSourceId:'wizard',spellId:shield,slotLevel:1,metamagic:['extend']};
  assert.throws(()=>op(actor,'casting.prepare',{...options,slotLevel:0}),{code:'invalid_spell_slot_level'});
  assert.throws(()=>op(actor,'casting.prepare',{...options,spellId:haste,slotLevel:3}),{code:'metamagic_level'});
  op(actor,'casting.prepare',options);
  op(actor,'casting.prepare',{...options,heighten:true,slotLevel:2});
  const {state}=sceneFor(actor);
  const plan=previewSpellCast(state,{...payload,...options},ctx);
  assert.ok(plan.slotOptions.find(o=>o.selected).label.includes('减免 1 环'));
  assert.equal(plan.effectiveLevel,1);
  const done=cast(state,{...payload,...options}).state;
  assert.equal(sourcesOf(done)[0].spellSlots[1].current,0);
  assert.equal(sourcesOf(done)[0].preparedSlots[1].spent,undefined);
  const raised={...payload,...options,slotLevel:2,heighten:true};
  assert.equal(previewSpellCast(state,raised,ctx).effectiveLevel,2);
  assert.equal(sourcesOf(cast(state,raised).state)[0].spellSlots[2].current,0);
});

test('Preferred Spell requires a deliberate choice of ordinary preparation and reverses that exact payment',()=>{
  const book={id:'wizard',spellbook:[haste,shield],casterLevel:5,spellSlots:{1:0,3:1},
    preparedSlots:[{id:'p-3',level:3,spellId:haste}]};
  const preferred={id:'chm-feat-偏好法术',name:'偏好法术',choice:shield};
  const {state,payload}=singleCastScene(book,[preferred,heightenFeat]);
  const plan=previewSpellCast(state,payload,ctx);
  assert.ok(plan.errors.length);
  const choice=plan.slotOptions.find(o=>o.exchangeName && !o.heighten);
  assert.equal(choice.preparedSlotId,'p-3');
  const picker=spellRankPicker(plan.slotOptions);
  const value=picker.match(/value="([^"]*p-3)"/)[1];
  const request={...payload};
  selectSpellRank(request,value);
  assert.equal(request.slotLevel,3);
  assert.equal(request.preparedSlotId,'p-3');
  assert.equal(previewSpellCast(state,request,ctx).replacedSpellId,haste);
  assert.throws(()=>cast(state,{...payload,slotLevel:3}),{code:'spell_not_prepared'});
  const done=cast(state,request).state;
  assert.equal(sourcesOf(done)[0].preparedSlots[0].spent,true);
  assert.equal(sourcesOf(done)[0].spellSlots[3].current,0);
  assert.deepEqual(sourcesOf(undo(done,payload).state),sourcesOf(state));
  for(const features of [[],[{...preferred,enabled:false}],[{id:'chm-feat-高等法术专精',name:'高等法术专精',choice:shield}]]){
    const absent=singleCastScene(book,features);
    assert.equal(previewSpellCast(absent.state,payload,ctx).slotOptions.some(o=>o.exchangeName),false);
    assert.throws(()=>cast(absent.state,request),{code:'spell_not_prepared'});
  }
});
