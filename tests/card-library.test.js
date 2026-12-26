import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { createDefaultActor, normalizeActorDocument } from '../src/actor/model.js';
import { resolveTokenActorDocuments } from '../src/token/actor.js';
import { applyActorEditPatchToState, summarizeActorEditPatch } from '../src/actor/edit-patch.js';
import { stringifyCardFile } from '../src/actions/rule-card-pack.js';
import { parseCompendiumPackJson } from '../src/content/exchange-format.js';
import { selectDefinitions } from '../src/rule-cards/format.js';
import { createCardLibrary } from '../src/rule-cards/library.js';
import { isCardSource } from '../src/ui/cards/inputs.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { registerPf1eActions } from '../src/rulesets/pf1e/action-index.js';
import { registerPf1eSpells } from '../src/rulesets/pf1e/spell-index.js';
import { standardSkills } from '../src/rulesets/pf1e/careers.js';

const store = new CompendiumStore({ userDir: join(tmpdir(), randomUUID()), includeLocal: false });
registerPf1eActions(await store.pf1eActionIndex());
registerPf1eSpells(await store.pf1eSpellIndex());

const fresh = (type = 'pc') => createDefaultActor({ ruleset: pf, type, id: 'actor-1', name: '测试角色' });
const reload = data => JSON.parse(JSON.stringify(data));
const library = pf.actor.cardLibrary;
const file = (cards, templates = []) => ({
  kind: 'rule-card-pack', version: 3, packId: 'arts', revision: '1.0', ruleset: pf.id, templates, cards,
});
const note = { id: 'note', templateId: 'text', name: '口诀', description: '  行一\r\n\n【中文】<&>“剑” 🎲\t' + '心法'.repeat(8000) };
const templates = [
  { id: 'art', extends: 'text', fields: [{ id: 'school', type: 'text', label: '门派', default: '青云' }] },
  { id: 'sword', extends: 'art', name: '剑法', modules: ['active', 'passive', 'check'], labels: { use: '出招' } },
];
const sword = { type: 'weapon', ref: 'pf1e-longsword' };
const bonus = { source: 'feat', when: 'always', changes: [
  { target: 'system.combat.attack', mode: 'add', value: 1, bonusType: 'untyped' },
] };
function combo() {
  const modules = { active: sword, passive: bonus, check: { ref: '潜行' } };
  return { ...note, id: 'one', name: '回锋剑', templateId: 'sword', modules, summary: '简介', rules: '规则原文',
    source: '练习册', instructions: '使用说明', category: 'martial', tags: ['组合', '武学'] };
}

function learn(actor, input, options = {}) {
  const preview = library.preview(actor, input, options);
  const applied = library.apply(actor, reload(preview.operation));
  assert.ok(applied.changed, applied.message);
  assert.equal(applied.imported, preview.changed);
  return preview.rows[0].id;
}

function change(actor, id, action, overrides) {
  const { operation } = library.change(actor, id, action, overrides);
  const result = library.apply(actor, reload(operation));
  assert.ok(result.changed, result.message);
}

function world(actor, actorLink = false) {
  return { preferences: { worldV2: { actors: [actor], activeSceneId: 'scene', scenes: [{
    id: 'scene', tokens: ['one', 'two'].map(id => ({ id, actorId: actor.id, actorLink })),
  }] } } };
}
const patch = (state, operation, tokenId) => applyActorEditPatchToState(state, {
  actorId: 'actor-1', tokenId, patch: { operations: [reload(operation)] },
}, { ruleset: pf });

for (const name of ['命中加一', 'PF1e主动与被动', '主动赋予被动']) {
  test('legacy import, reload, export and deduplication via one service · ' + name, () => {
    const input = '\uFEFF' + readFileSync(new URL('../文档/示例/' + name + '.json', import.meta.url), 'utf8');
    const actor = fresh();
    const legacy = pf.actor.ruleCards.pack;
    assert.equal(isCardSource(input),true);
    const expected = legacy.parse(input, actor);
    assert.deepEqual(library.parse(input, actor), expected);
    const trial = library.preview(actor, input);
    const applied = patch(world(actor), trial.operation);
    const saved = normalizeActorDocument(reload(applied.state.preferences.worldV2.actors[0]), { ruleset: pf });
    assert.equal(saved.system.cardLibrary, undefined);
    assert.deepEqual(library.exportActor(saved), { packs: [expected], unsupported: [] });
    assert.deepEqual(legacy.exportActor(saved).pack, expected);
    assert.equal(library.preview(saved, input).skipped, expected.cards.length);
    const extra = JSON.parse(input.slice(1));
    (extra.cards?.[0] || extra).description = '旧格式未定义';
    assert.throws(() => library.parse(extra, actor), { code: 'invalid_rule_card' });
  });
}

test('legacy mixed approval never reinstates a skipped passive deleted after preview',()=>{
  const file = JSON.parse(readFileSync(new URL('../文档/示例/PF1e主动与被动.json',import.meta.url),'utf8'));
  const passive = file.cards[0], active = file.cards.find(card=>card.id==='rc-guard');
  const actor = fresh();
  const initial = library.preview(actor,{...file,cards:[passive]});
  assert.equal(library.apply(actor,initial.operation).changed,true);
  const plan = library.preview(actor,{...file,cards:[passive,active]});
  assert.deepEqual(plan.rows.map(row=>row.disposition),['skip','add']);
  assert.equal(plan.pack.cards.length,2);
  assert.deepEqual(plan.operation.pack.cards,[plan.pack.cards[1]]);
  actor.system.features = [];
  const saved = patch(world(actor),plan.operation).state.preferences.worldV2.actors[0];
  assert.equal(saved.system.features.length,0);
  assert.equal(saved.system.actions[0].id,'rc-guard');
  assert.equal(isCardSource(JSON.stringify({...file,kind:'compendium-pack'})),false);
  assert.equal(isCardSource(JSON.stringify({...file,cards:[{type:'custom'}]})),false);
});

test('a text-only adapter never inherits PF1e mechanics or accepts undeclared execution', () => {
  const service = createCardLibrary({ ruleset: 'fixture' });
  const actor = { system: {} };
  const input = { ...file([note]), ruleset: 'fixture' };
  assert.deepEqual(service.modules, []);
  assert.deepEqual(service.resources(actor), []);
  assert.deepEqual(service.choices(actor, input, note.id), []);
  assert.throws(() => createCardLibrary({ ruleset: 'fixture', modules: ['active'] }), /校验/);
  assert.throws(() => service.preview(actor, { ...file([combo()], templates), ruleset: 'fixture' }), /不支持功能/);
  assert.throws(() => service.preview(actor, input, { selections: [{ bindings: { weaponActionId: 'fake' } }] }));
  assert.throws(() => library.parse(input), /规则集/);
  const { operation } = service.preview(actor, input);
  assert.equal(service.apply(actor, operation).changed, true);
  assert.deepEqual(Object.keys(actor.system), ['cardLibrary']);
  assert.deepEqual(service.exportActor(reload(actor)).packs, [input]);
});

test('PF1e · text and combined cards survive save/load without leaking private overrides into export', () => {
  const actor = fresh();
  const input = file([note, combo()], templates);
  const previous = structuredClone(actor);
  const overrides = { name: '自用剑法', values: { school: '私有' }, description: '私人修改' };
  const preview = library.preview(actor, stringifyCardFile(input), { selections: [{}, { overrides }] });
  assert.deepEqual(actor, previous);
  assert.equal(preview.changed, 2);
  assert.equal(new Set(preview.rows.map(row => row.id)).size, 2);
  const result = patch(world(actor), preview.operation);
  assert.equal(result.cardLines.length, 2);
  const saved = normalizeActorDocument(reload(result.state.preferences.worldV2.actors[0]), { ruleset: pf });
  const [text, learned] = preview.rows;
  assert.equal(library.get(saved, text.id).card.description, note.description);
  assert.deepEqual(library.get(saved, text.id).instance.links, []);
  const view = library.get(saved, learned.id);
  assert.deepEqual(view.definition, combo());
  assert.equal(view.template.labels.use, '出招');
  assert.equal(view.instance.links.length, 3);
  assert.equal(view.card.values.school, '私有');
  assert.equal(view.card.description, overrides.description);
  assert.equal(view.revision, input.revision);
  assert.equal(saved.system.actions.length, 1);
  assert.equal(saved.system.features.length, 1);
  assert.equal(library.preview(saved, input).skipped, 2);
  assert.equal(library.apply(saved, preview.operation).blocked, 'duplicate_rule_card');
  assert.deepEqual(library.exportActor(saved), { packs: [input], unsupported: [] });
  view.definition.name = '外部修改';
  assert.equal(library.get(saved, learned.id).definition.name, '回锋剑');
  const stale = library.change(saved, learned.id, 'remove').operation;
  change(saved, learned.id, 'customize', {});
  assert.equal(library.get(saved, learned.id).card.values.school, '青云');
  assert.equal(library.get(saved, learned.id).card.description, note.description);
  assert.equal(library.apply(saved, stale).blocked, 'document_field_conflict');
  change(saved, learned.id, 'disable');
  assert.equal(saved.system.actions.length, 0);
  assert.equal(saved.system.features.length, 0);
  assert.equal(library.get(saved, learned.id).instance.enabled, false);
  change(saved, learned.id, 'enable');
  assert.equal(saved.system.actions.length, 1);
  change(saved, learned.id, 'remove');
  assert.deepEqual(library.exportActor(saved).packs, [file([note])]);
  assert.throws(() => library.get(saved, learned.id), { code: 'document_field_conflict' });
});

test('PF1e · unlinked token deltas preserve the complete card, isolate siblings and clear on removal', () => {
  const base = fresh('npc');
  const start = world(base);
  const input = file([combo(), note], templates);
  const preview = library.preview(base, input);
  const state = reload(patch(start, preview.operation, 'one').state);
  const scene = state.preferences.worldV2.scenes[0];
  const resolve = token => resolveTokenActorDocuments(base, token, { ruleset: pf }).actor;
  assert.deepEqual(state.preferences.worldV2.actors[0], reload(base));
  assert.equal(resolve(scene.tokens[1]).system.cardLibrary, undefined);
  const learned = resolve(scene.tokens[0]);
  assert.equal(learned.system.actions.length, 1);
  assert.deepEqual(library.exportActor(learned).packs, [input]);
  assert.equal(library.get(learned, preview.rows[1].id).card.description, note.description);
  assert.equal(scene.tokens[0].actorDelta.system.forms, undefined);
  let current = state;
  for (const row of preview.rows) {
    const actor = resolve(current.preferences.worldV2.scenes[0].tokens[0]);
    current = reload(patch(current, library.change(actor, row.id, 'remove').operation, 'one').state);
  }
  const token = current.preferences.worldV2.scenes[0].tokens[0];
  assert.deepEqual(library.exportActor(resolve(token)).packs, []);
  for (const key of ['features', 'skills', 'actions', 'cardLibrary']) assert.equal(token.actorDelta.system[key], undefined);
});

test('the documented PF1e example can be learned selectively with an explicit choice on an independent token', () => {
  const example = readFileSync(new URL('../文档/示例/PF1e通用规则卡v3.json', import.meta.url), 'utf8');
  const actor = fresh('npc');
  const pack = library.parse(example, actor);
  assert.throws(() => library.preview(actor, pack), /指定武器/);
  const selected = selectDefinitions(pack, ['blade-basics']);
  const bindings = { weaponActionId: 'pf1e-longsword' };
  const trial = library.preview(actor, selected, { selections: [{ bindings }] });
  const state = reload(patch(world(actor), trial.operation, 'one').state);
  const [one, two] = state.preferences.worldV2.scenes[0].tokens;
  const saved = resolveTokenActorDocuments(actor, one, { ruleset: pf }).actor;
  const view = library.get(saved, trial.rows[0].id);
  assert.equal(view.card.values.school, '演武堂');
  assert.equal(view.template.labels.use, '出招');
  assert.equal(view.template.fields[0].label, '师承');
  assert.deepEqual(view.instance.bindings, bindings);
  assert.equal(saved.system.features[0].weaponActionId, bindings.weaponActionId);
  assert.deepEqual(library.exportActor(saved).packs, [selected]);
  assert.equal(two.actorDelta, undefined);
});

test('PF1e resolves all 35 standard skill IDs, existing aliases and maneuver/feat identities without granting ranks', () => {
  const actor = fresh();
  const skills = Object.keys(standardSkills).map(id => ({
    id, name: standardSkills[id], templateId: 'check', modules: { check: { ref: id } },
  }));
  assert.equal(skills.length, 35);
  learn(actor, file(skills));
  assert.equal(actor.system.skills.length, 35);
  assert.ok(actor.system.skills.every(skill => skill.ranks === 0 && !skill.classSkill));
  const paired = (id, ref, templateId) => ({ id, name: id, templateId, modules: {
    [templateId]: templateId === 'active' ? { type: 'maneuver', ref } : { ref },
  } });
  learn(actor, file([
    paired('sneak', '潜行', 'check'), paired('move1', 'pf1e-trip', 'active'), paired('move2', 'chm-combat-trip', 'active'),
    paired('first', 'preset-dodge', 'passive'), paired('second', 'chm-feat-闪避', 'passive'),
  ]));
  assert.equal(actor.system.skills.length, 35);
  assert.equal(actor.system.actions.length, 1);
  assert.equal(actor.system.features.length, 1);
  assert.throws(() => library.parse(file([paired('custom', '任意技能', 'check')]), actor), /标准检定技能/);
  const locked = pf.actor.ruleCards.pack.builtIn.catalog({ includeClasses: true }).find(f => f.category === 'classFeature');
  assert.ok(locked);
  assert.throws(() => library.parse(file([paired('class', locked.ref, 'passive')]), actor), /内置被动/);
});

test('same native grants across packs have one owner and survive until the last source is gone', () => {
  const actor = fresh();
  const pack = file([combo()], templates);
  const first = learn(actor, pack);
  const second = learn(actor, { ...pack, packId: 'school' });
  const total = () => pf.actor.derive(actor).combat.meleeAttack;
  assert.equal(total(), 1);
  assert.equal(actor.system.features.length, 1);
  assert.equal(actor.system.skills.length, 1);
  assert.equal(actor.system.actions.length, 1);
  assert.equal(library.exportActor(actor).packs.length, 2);
  change(actor, first, 'disable');
  assert.equal(total(), 1);
  assert.ok(library.get(actor, second).instance.links.every(link => link.original));
  change(actor, first, 'remove');
  actor.system.skills[0].ranks = 3;
  change(actor, second, 'remove');
  assert.equal(total(), 0);
  assert.equal(actor.system.actions.length, 0);
  assert.equal(actor.system.skills[0].ranks, 3);
  assert.equal(actor.system.cardLibrary.length, 0);
});

test('old cards, trained skill aliases and unrelated same-name definitions remain independent', () => {
  const actor = fresh();
  const old = JSON.parse(readFileSync(new URL('../文档/示例/PF1e主动与被动.json', import.meta.url)));
  learn(actor, old);
  actor.system.skills.push({ id: 'from-sheet', name: '潜行', ability: 'dex', ranks: 4, classSkill: true, misc: 1 });
  const before = structuredClone(actor.system);
  const pack = file([combo(), { ...note, name: combo().name }], templates);
  const id = learn(actor, pack);
  assert.deepEqual(actor.system.skills, before.skills);
  assert.deepEqual(actor.system.actions, before.actions);
  assert.deepEqual(library.exportActor(actor).packs, [library.parse(old, actor), pack]);
  const v2 = pf.actor.ruleCards.pack.exportActor(actor);
  assert.deepEqual(v2.pack, library.parse(old, actor));
  assert.equal(v2.unsupported.length, 2);
  change(actor, id, 'remove');
  for (const key of ['features', 'actions', 'skills', 'spellcasting', 'runtime']) assert.deepEqual(actor.system[key], before[key]);
  assert.equal(actor.system.cardLibrary[0].instances.length, 1);
});

test('legacy feature operations cannot accidentally split a v3 card or remove its passive', () => {
  const actor = fresh();
  const id = learn(actor, file([combo()], templates));
  const original = structuredClone(actor);
  const expectedCard = pf.actor.ruleCards.export(actor.system.features[0]);
  for (const op of [
    { type: 'feature.delete', featureId: id },
    { type: 'feature.upsert', feature: { id, enabled: false } },
    { type: 'ruleCard.delete', cardId: id, expectedCard },
    { type: 'ruleCard.upsert', cardId: id, expectedCard, card: { ...expectedCard, enabled: false } },
  ]) assert.equal(pf.actor.applyRuntimeOperation(actor, op).blocked, 'card_edit_required');
  assert.throws(() => applyActorEditPatchToState(world(actor), { actorId: actor.id, patch: { features: [] } },
    { ruleset: pf }), { code: 'card_edit_required' });
  assert.deepEqual(actor, original);
  change(actor, id, 'remove');
  assert.equal(actor.system.features.length, 0);
});

test('one feat with two weapon choices survives reload, exports one definition and disallows unknown choices', () => {
  const actor = fresh();
  const pack = file([{ id: 'focus', templateId: 'passive', name: '武器专攻', modules: { passive: { ref: 'chm-feat-武器专攻' } } }]);
  const choose = weaponActionId => ({ selections: [{ bindings: { weaponActionId } }] });
  const [choice] = library.choices(actor, pack, 'focus');
  assert.equal(choice.key, 'weaponActionId');
  assert.ok(choice.options.some(([id]) => id === sword.ref));
  assert.throws(() => library.preview(actor, pack), /指定武器/);
  assert.throws(() => library.preview(actor, pack, choose('missing')), /指定武器/);
  const first = learn(actor, pack, choose(sword.ref));
  const second = learn(actor, pack, choose('pf1e-dagger'));
  const saved = normalizeActorDocument(reload(actor), { ruleset: pf });
  assert.equal(library.get(saved, first).instance.bindings.weaponActionId, sword.ref);
  assert.equal(library.get(saved, second).instance.bindings.weaponActionId, 'pf1e-dagger');
  assert.equal(library.preview(saved, pack, choose(sword.ref)).skipped, 1);
  assert.deepEqual(library.exportActor(saved).packs, [pack]);
  change(saved, first, 'remove');
  assert.deepEqual(saved.system.features.map(f => f.weaponActionId), ['pf1e-dagger']);
  assert.equal(library.get(saved, second).instance.id, second);
});

test('a bound spell references the live source, never prepares, learns or spends on behalf of the wizard', () => {
  const actor = pf.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'wiz' });
  const pack = file([{ id: 'fire', name: '火球', templateId: 'spell', modules: { spell: { ref: 'chm-spell-火球术' } } }]);
  const before = structuredClone(actor.system.spellcasting);
  assert.equal(library.choices(actor, pack, 'fire')[0].default, 'wizard');
  assert.throws(() => library.preview(fresh(), pack), /施法来源/);
  assert.throws(() => library.preview(actor, pack, { selections: [{ bindings: { castingSourceId: 'wrong' } }] }), /施法来源/);
  const id = learn(actor, pack);
  assert.equal(library.get(actor, id).instance.bindings.castingSourceId, 'wizard');
  assert.deepEqual(actor.system.spellcasting, before);
  change(actor, id, 'remove');
  assert.deepEqual(actor.system.spellcasting, before);
});

test('an invalid or unavailable execution module cannot partially write an earlier valid card', () => {
  const actor = fresh();
  const active = {
    type: 'ability', rangeMeters: 0, targeting: { mode: 'self' }, check: { kind: 'none' },
    effects: { healing: '1d6' }, cost: { type: 'resource', resourceId: 'qi', amount: 2 },
  };
  const pack = file([note, { id: 'heal', name: '凝神诀', description: note.description, templateId: 'active', modules: { active } }]);
  assert.throws(() => library.preview(actor, pack), /缺少所选资源/);
  actor.system.runtime.customResources.push({ id: 'qi', name: '气', max: 6, current: 4 });
  const pools = library.resources(actor);
  assert.equal(pools[0].id, 'qi');
  pools[0].current = 0;
  assert.equal(actor.system.runtime.customResources[0].current, 4);
  const preview = library.preview(actor, pack);
  assert.match(preview.rows[1].detail, /2 气/);
  const before = structuredClone(actor);
  for (const alter of [
    operation => { operation.pack.cards[1].modules.active.effects.script = 'run'; },
    operation => { operation.instances[1].links = [{ collection: 'runtime' }]; },
    operation => { operation.instances[1].id = operation.instances[0].id; },
    operation => { operation.instances[0].overrides.modules = { passive: bonus }; },
    operation => { operation.instances[0].bindings.extra = 1; },
    operation => { operation.instances.pop(); },
    operation => { operation.pack.cards[1].modules.active.cost.resourceId = 'gone'; },
  ]) {
    const operation = reload(preview.operation);
    alter(operation);
    assert.equal(library.apply(actor, operation).changed, false);
    assert.deepEqual(actor, before);
  }
  const id = preview.rows[1].id;
  assert.ok(library.apply(actor, preview.operation).changed);
  const saved = normalizeActorDocument(reload(actor), { ruleset: pf });
  assert.equal(saved.system.runtime.customResources[0].current, 4);
  assert.equal(saved.system.actions[0].cost.amount, 2);
  assert.equal(library.get(saved, id).definition.description, note.description);
  assert.deepEqual(library.exportActor(saved).packs, [pack]);
  saved.system.actions[0].name = '角色另行修改';
  assert.throws(() => library.change(saved, id, 'remove'), { code: 'document_field_conflict' });
  assert.equal(saved.system.actions.length, 1);
});

test('old collections, v3 content, version comparisons and write operations are separate', () => {
  const actor = fresh();
  const pack = file([combo(), note], templates);
  const installed = [structuredClone(pack)];
  const request = library.preview(actor, pack);
  assert.equal(parseCompendiumPackJson(stringifyCardFile(pack), pf.id).ok, false);
  assert.throws(() => library.parse({ schemaVersion: 1, kind: 'compendium-pack', rulesetId: pf.id, items: [] }));
  assert.throws(() => library.parse(request.operation));
  assert.throws(() => library.compare(pack, [], 'actor'));
  for (const target of ['compendium', 'world']) {
    assert.equal(library.compare(pack, [], target).status, 'add');
    assert.equal(library.compare(pack, installed, target).status, 'skip');
    assert.equal(library.compare({ ...pack, revision: '2' }, installed, target).status, 'version');
    assert.equal(library.compare({ ...pack, cards: [combo(), { ...note, name: '不同' }] }, installed, target).status, 'conflict');
  }
  assert.deepEqual(installed, [pack]);
  assert.equal(actor.system.cardLibrary, undefined);
  learn(actor, selectDefinitions(pack, ['note']));
  learn(actor, selectDefinitions(pack, ['one']));
  const previous = structuredClone(actor);
  for (const updated of [
    { ...pack, revision: '2' },
    { ...pack, templates: [{ ...templates[0], icon: 'new' }, templates[1]] },
    { ...pack, cards: [{ ...combo(), instructions: '新版' }] },
  ]) {
    assert.throws(() => library.preview(actor, updated), { code: 'document_field_conflict' });
    assert.deepEqual(actor, previous);
  }
});

test('one batched edit retains all 65 entries and regenerates its own approval summary', () => {
  const actor = fresh();
  const state = world(actor);
  const cards = Array.from({ length: 65 }, (_, i) => ({ ...note, id: 'n-' + i, name: '条目' + i, description: '正文' }));
  const { operation } = library.preview(actor, file(cards));
  const summary = summarizeActorEditPatch({ operations: [operation] }, ['假装无变更'], pf);
  assert.deepEqual(summary, ['导入通用规则卡 · 65 张']);
  const result = patch(state, operation);
  assert.equal(result.cardLines.length, 39);
  assert.match(result.cardLines[0], /65/);
  assert.equal(result.state.preferences.worldV2.actors[0].system.cardLibrary[0].instances.length, 65);
  assert.equal(actor.system.cardLibrary, undefined);
  assert.throws(() => applyActorEditPatchToState(state, { actorId: actor.id,
    patch: { operations: Array(65).fill(operation) } }, { ruleset: pf }), { code: 'patch_limit' });
});

test('PF1e built-in references use the original indexes, persist and release native grants without catalog writes', () => {
  const { builtIn, active } = pf.actor.ruleCards.pack;
  const weapons = active.catalog('weapon');
  const maneuvers = active.catalog('maneuver');
  const passives = builtIn.catalog();
  const spells = active.catalog('spell');
  assert.deepEqual([weapons.length, maneuvers.length, passives.length, spells.length], [118, 10, 430, 1749]);
  const book = file(spells.map(({ ref, name }, i) => ({
    id: 'spell-' + i, name, templateId: 'spell', modules: { spell: { ref } },
  })));
  assert.equal(library.parse(book).cards.length, spells.length);
  const entries = [
    ...weapons.map(({ ref }) => ({ active: { type: 'weapon', ref } })),
    ...maneuvers.map(({ ref }) => ({ active: { type: 'maneuver', ref } })),
    ...passives.map(({ ref }) => ({ passive: { ref } })),
  ];
  for (const modules of entries) {
    const [templateId] = Object.keys(modules);
    const name = modules[templateId].ref;
    const input = file([{ id: 'entry', name, templateId, modules }]);
    let actor = fresh();
    let choices = library.choices(actor, input, 'entry');
    if (choices.some(choice => !choice.options.length)) {
      actor = pf.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'wiz' });
      choices = library.choices(actor, input, 'entry');
    }
    const bindings = Object.fromEntries(choices.map(choice => [choice.key, choice.options[0][0]]));
    const nativeIds = a => ['actions', 'features', 'skills'].map(key => a.system[key].map(item => item.id));
    const before = nativeIds(actor);
    const id = learn(actor, input, { selections: [{ bindings, enabled: true }] });
    const saved = normalizeActorDocument(reload(actor), { ruleset: pf });
    assert.deepEqual(library.get(saved, id).instance.bindings, bindings, name);
    change(saved, id, 'remove');
    assert.deepEqual(nativeIds(saved), before, name);
  }
});

test('a borrowed passive stays off when its original owner switched it off', () => {
  const actor = fresh();
  const existing = { version: 1, ruleset: pf.id, enabled: false, name: '原有被动', ...bonus };
  learn(actor, existing);
  const oldFeatures = structuredClone(actor.system.features);
  const input = file([{ id: 'borrow', templateId: 'passive', name: existing.name, modules: { passive: bonus } }]);
  const preview = library.preview(actor, input);
  assert.match(preview.rows[0].notes.join(' '), /仍为停用/);
  const id = learn(actor, input);
  assert.equal(pf.actor.derive(actor).combat.meleeAttack, 0);
  assert.deepEqual(actor.system.features, oldFeatures);
  const original = oldFeatures[0], cardId = original.id;
  const expectedCard = pf.actor.ruleCards.export(original);
  const mutate = op => pf.actor.applyRuntimeOperation(actor,{cardId,expectedCard,...op});
  assert.equal(mutate({type:'ruleCard.delete'}).blocked,'card_edit_required');
  assert.equal(mutate({type:'ruleCard.upsert',card:{...expectedCard,name:'改名'}}).blocked,'card_edit_required');
  const result = mutate({type:'ruleCard.upsert',card:{...expectedCard,enabled:true}});
  assert.ok(result.changed, result.message);
  assert.equal(pf.actor.derive(actor).combat.meleeAttack, 1);
  const toggled = structuredClone(actor.system.features);
  change(actor, id, 'remove');
  assert.deepEqual(actor.system.features, toggled);
  assert.equal(pf.actor.derive(actor).combat.meleeAttack, 1);
});

test('equipment identity is personal, rechecked on activation, and never exported to the content pack', () => {
  const actor = fresh();
  const input = file([{ id: 'ring', name: '演练指环', templateId: 'passive', modules: { passive: { ...bonus, source: 'item' } } }]);
  assert.throws(() => library.preview(actor, input), /绑定装备/);
  const item = { id: 'private-1', name: '自用指环', category: 'gear', equipped: false, quantity: 1 };
  actor.system.inventory.push(item);
  assert.deepEqual(library.choices(actor, input, 'ring')[0].options, [[item.id, item.name]]);
  const id = learn(actor, input, { selections: [{ bindings: { itemId: item.id } }] });
  assert.equal(pf.actor.derive(actor).combat.meleeAttack, 0);
  actor.system.inventory[0].equipped = true;
  assert.equal(pf.actor.derive(actor).combat.meleeAttack, 1);
  change(actor, id, 'disable');
  actor.system.inventory = [];
  assert.throws(() => library.change(actor, id, 'enable'), /绑定装备/);
  assert.deepEqual(library.exportActor(actor).packs, [input]);
  change(actor, id, 'remove');
  assert.deepEqual(actor.system.features, []);
});

test('renaming either of two packs sharing a passive preserves one grant through update and reactivation', () => {
  for (const renameOriginal of [true,false]) {
    const actor = fresh();
    const pack = file([combo()],templates);
    const copy = {...pack,packId:'also-arts'};
    const first = learn(actor,pack), second = learn(actor,copy);
    const next = structuredClone(renameOriginal ? pack : copy);
    next.revision = '1.1';
    next.cards[0].name = '改名后的剑法';
    const id = renameOriginal ? first : second;
    const op = library.update(actor,next).operation;
    assert.ok(library.apply(actor,reload(op)).changed);
    const saved = normalizeActorDocument(reload(actor),{ruleset:pf});
    assert.equal(library.get(saved,id).card.name,'改名后的剑法');
    assert.equal(saved.system.features.length,1);
    for (const held of [first,second]) {
      change(saved,held,'disable');
      change(saved,held,'enable');
      assert.equal(saved.system.features.length,1);
      assert.equal(pf.actor.derive(saved).combat.meleeAttack,1);
    }
    change(saved,first,'remove');
    change(saved,second,'remove');
    assert.deepEqual(saved.system.features,[]);
  }
});

test('a single investment or recovery choice cannot silently borrow another value', () => {
  const actor = fresh(), ref = 'chm-feat-额外斗气';
  const pack = file([{id:'extra',name:'额外斗气',templateId:'passive',modules:{passive:{ref}}}]);
  const choose = choice => ({selections:[{bindings:{choice}}]});
  learn(actor,pack,choose('2'));
  assert.equal(library.preview(actor,pack).skipped,1);
  assert.throws(()=>library.preview(actor,pack,choose('4')),/已有.*选择|不同/);
  const before = structuredClone(actor.system.features);
  const borrowed = learn(actor,{...pack,packId:'more'});
  assert.equal(library.get(actor,borrowed).instance.bindings.choice,'2');
  change(actor,borrowed,'remove');
  assert.deepEqual(actor.system.features,before);
});

test('a skip from a mixed import cannot bring a deleted card back or adopt a replacement on replay', () => {
  const actor = fresh();
  const one = file([note]);
  const first = learn(actor,one);
  const two = file([note,{...note,id:'extra'}]);
  const preview = library.preview(actor,two);
  assert.equal(preview.skipped,1);
  assert.deepEqual(preview.operation.pack.cards.map(c=>c.id),['extra']);
  change(actor,first,'remove');
  assert.equal(library.apply(actor,preview.operation).imported,1);
  assert.deepEqual(actor.system.cardLibrary[0].instances.map(i=>i.cardId),['extra']);
  const again = library.preview(actor,one);
  learn(actor,one);
  const saved = structuredClone(actor);
  assert.equal(library.apply(actor,again.operation).blocked,'document_field_conflict');
  assert.deepEqual(actor,saved);
});
