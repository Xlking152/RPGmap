import assert from 'node:assert/strict';
import test from 'node:test';
import { createTemplateIndex, resolveFieldValues, restoreTemplateValue } from '../src/rule-cards/templates.js';
import { parseLibraryPack, readLibraryInput, selectDefinitions, splitLibraryPack } from '../src/rule-cards/format.js';
import { stringifyCardFile } from '../src/actions/rule-card-pack.js';

const parent = {
  id: 'art', name: '武学', extends: 'text', revision: '1.1', icon: 'sem:weapon.sword',
  labels: { learn: '习得', use: '出招' },
  fields: [
    { id: 'school', label: '门派', type: 'text', required: true },
    { id: 'rank', label: '段位', type: 'number', default: 2 },
    { id: 'weapon', label: '兵器', type: 'select', options: ['剑', '刀'], default: '刀' },
    { id: 'available', label: '可选', type: 'boolean', default: true },
  ],
};
const child = {
  id: 'sword', name: '剑法', extends: 'art', labels: { learn: '参悟' },
  fields: [{ id: 'weapon', default: '剑' }, { id: 'rank', default: 0, hidden: true }],
  order: ['weapon', 'rank'],
};
const leaf = {
  id: 'wind', extends: 'sword',
  fields: [{ id: 'rank', hidden: false }, { id: 'school', label: '宗门' }, { id: 'available', default: false }],
};
const templates = [leaf, child, parent, { id: 'other' }];
const adapter = { ruleset: 'example', modules: [] };
const definition = { id: 'one', templateId: 'wind', name: '回锋剑', description: '第一行\n第二行', values: { school: '青云' } };
const file = {
  kind: 'rule-card-pack', version: 3, ruleset: adapter.ruleset, packId: 'arts', revision: '1.0',
  templates, cards: [definition, { id: 'two', templateId: 'text', name: '身法', description: '文字' }],
};
const parse = input => parseLibraryPack(readLibraryInput(input), adapter);

test('single inheritance is order-independent, deeply detached and restores individual overrides', () => {
  const input = structuredClone(templates);
  const index = createTemplateIndex(input);
  const expanded = index.resolve('wind');
  assert.equal(expanded.name, '剑法');
  assert.equal(expanded.icon, parent.icon);
  assert.equal(expanded.labels.use, '出招');
  assert.equal(expanded.labels.learn, '参悟');
  assert.deepEqual(expanded.fields.map(f => f.id), ['weapon', 'rank', 'school', 'available']);
  assert.equal(expanded.fields[1].hidden, false);
  assert.equal(expanded.fields[2].label, '宗门');
  assert.deepEqual(resolveFieldValues(expanded, definition.values), { school: '青云', weapon: '剑', rank: 0, available: false });
  input[1].fields[0].default = '刀';
  expanded.fields[0].options.reverse();
  assert.deepEqual(index.resolve('wind').fields[0].options, ['剑', '刀']);
  assert.equal(index.resolve('wind').fields[0].default, '剑');
  assert.equal(index.resolve('art').fields[1].default, 2);
  const restored = createTemplateIndex([parent, restoreTemplateValue(child, 'labels', 'learn'),
    restoreTemplateValue(leaf, 'fields', 'rank', 'hidden')]).resolve('wind');
  assert.equal(restored.fields[1].hidden, true);
  assert.equal(restored.labels.learn, '习得');
  assert.equal(leaf.fields[0].hidden, false);
  assert.equal(createTemplateIndex([parent, restoreTemplateValue(child, 'order')]).resolve('sword').fields[0].id, 'school');
  assert.deepEqual(index.resolve('spell').modules, ['spell']);
});

test('missing dependencies, multiple parents, cycles, unknown functions and field conflicts fail closed', () => {
  for (const [values, why] of [
    [[leaf], /wind.*sword/],
    [[{ id: 'a', extends: 'b' }, { id: 'b', extends: 'a' }], /a.*b.*a/],
    [[{ id: 'a', extends: ['active', 'passive'] }], /父模板/],
    [[parent, { ...child, fields: [{ id: 'school', type: 'number' }] }], /类型冲突/],
    [[parent, { ...child, fields: [{ id: 'weapon', options: ['枪'] }] }], /选项|类型/],
    [[parent, { ...child, order: ['missing'] }], /未知字段/],
    [[parent, parent], /重复/], [[{ id: 'text' }], /内置/],
    [[{ id: 'a', modules: ['active', 'spell'] }], /共用/],
    [[{ id: 'a', modules: ['eval'] }], /未知功能/],
    [[{ id: 'a', script: 'never' }], /不支持字段/],
    [[{ id: 'a', fields: [{ id: 'constructor', label: 'x', type: 'text' }] }], /编号/],
  ]) assert.throws(() => createTemplateIndex(values), why);
  const template = createTemplateIndex(templates).resolve('wind');
  for (const values of [{}, { school: 'a', weapon: '枪' }, { school: 'a', available: 0 }, { school: 'a', rank: '1' },
    { school: 'a', extra: 42 }]) assert.throws(() => resolveFieldValues(template, values));
});

test('content selection and multi-file export preserve raw parent overrides and the complete dependency closure', () => {
  const selected = selectDefinitions(parse(file), ['one']);
  assert.deepEqual(selected.templates, [leaf, child, parent]);
  assert.deepEqual(parse(stringifyCardFile(selected)), selected);
  assert.deepEqual(selectDefinitions(file, ['two']).templates, []);
  assert.throws(() => selectDefinitions(file, ['unknown']));
  const large = { ...file, cards: Array.from({ length: 18 }, (_, i) =>
    ({ ...definition, id: 'card-' + i, description: '剑'.repeat(44000) })) };
  const parts = splitLibraryPack(large);
  assert.ok(parts.length > 1);
  assert.deepEqual(parts.flatMap(p => parse(stringifyCardFile(p)).cards), large.cards);
  assert.deepEqual(parts[0].templates,templates); // A full export also keeps the unused template.
  for (const part of parts.slice(1)) assert.deepEqual(part.templates, [leaf, child, parent]);
  const subset = selectDefinitions(large,large.cards.slice(1).map(row=>row.id));
  for (const part of splitLibraryPack(subset)) assert.deepEqual(part.templates,[leaf,child,parent]);
});

test('the v3 envelope requires explicit templates, concrete module payloads, safe data and non-empty text', () => {
  const invalid = [
    { ...file, kind: 'compendium-pack' }, { ...file, version: 2 }, { ...file, ruleset: 'different' },
    { ...file, cards: [definition, definition] }, { ...file, cards: [{ ...definition, description: '   ' }] },
    { ...file, cards: [{ ...definition, templateId: 'ghost' }] }, { ...file, cards: [{ ...definition, values: {} }] },
    { ...file, cards: [{ ...definition, modules: { active: {} } }] },
    { ...file, cards: [{ id: 'a', name: 'a', templateId: 'passive' }] },
    { ...file, cards: [{ id: 'a', name: 'a', templateId: 'active', modules: { active: {} } }] },
    { ...file, script: 'no' }, { ...file, templates: null }, { ...file, other: () => null },
    JSON.stringify(file).replace('"values":{', '"values":{"__proto__":{},'),
  ];
  for (const input of invalid) assert.throws(() => parse(input), { code: 'invalid_rule_card' });
});
