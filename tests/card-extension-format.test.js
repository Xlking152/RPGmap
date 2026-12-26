import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogue } from '../src/rule-cards/catalogue.js';
import { CARD_FILE_BYTES, stringifyCardFile } from '../src/rule-cards/data.js';
import { selectDefinitions, splitLibraryPack } from '../src/rule-cards/format.js';
import { createCardLibrary, mergeDefinitions } from '../src/rule-cards/library.js';
import { buildRulesetArchive, inspectRulesetArchive } from '../deployment/local-server/ruleset-manifest.mjs';
import { inspectContentPackage } from '../deployment/local-server/package-inspection.mjs';
import { RulesetPackageStore } from '../deployment/local-server/ruleset-store.mjs';
import { bundleRuleset } from '../scripts/bundle-rule-entry.mjs';
import tide from '../examples/tide/tide-ruleset.js';

const ruleset = { id: 'harbour', version: '1.0.0', title: '海港' };
const library = createCardLibrary({ ruleset: ruleset.id, rulesetVersion: ruleset.version });
const skill = { id: 'sail', name: '领航', description: '辨认海岸线。' };
const base = {
  kind: 'rule-card-extension', version: 1, ruleset: ruleset.id, rulesetVersion: ruleset.version,
  packId: 'port', revision: '1', title: '港口见闻', skills: [skill],
};
const dependency = { packId: base.packId, revision: base.revision };
const guide = {
  ...base, packId: 'routes', title: '航线', resources: ['航图'], dependencies: [dependency],
  templates: [
    { id: 'night', extends: 'navigation', labels: { learn: '掌握' } },
    { id: 'navigation', extends: 'text', fields: [{ id: 'cost', label: '船费', type: 'number', default: 0 }] },
  ],
  categories: [{ id: 'port', name: '港口', children: [
    { id: 'sea', name: '外海', skills: [{ ...skill, templateId: 'night' }] },
  ] }],
  skills: [{ ...skill, id: 'other', description: '辨认河口。' }],
};

function archive(packs, rule = ruleset, entry = 'throw Error("inspection must not execute this")') {
  const files = { 'assets/map.json': '{}' };
  const cardPacks = packs.map((pack, i) => {
    const path = 'assets/volume-' + i + '.json';
    files[path] = JSON.stringify(pack);
    return path;
  });
  return buildRulesetArchive({ ruleset: rule, files, entry,
    metadata: { cardPacks, resources: { 航图: 'assets/map.json' } } });
}

test('a content tree generates stable v3 definitions and inherited directories without touching a character', () => {
  const before = structuredClone(guide);
  const pack = library.collection(guide);
  assert.deepEqual(pack, library.parse(JSON.stringify(guide)));
  assert.deepEqual(pack, library.parse(pack));
  assert.deepEqual(guide, before);
  assert.equal(pack.kind, 'rule-card-pack');
  assert.equal(pack.version, 3);
  assert.deepEqual(pack.compatibility, { rulesetVersion: '1.0.0', resources: ['航图'], extensions: [dependency] });
  assert.deepEqual(pack.cards.map(c => [c.id, c.templateId, c.category]), [
    ['sail', 'night', 'sea'], ['other', 'text', undefined],
  ]);
  const index = catalogue([{ source: 'ruleset', pack }], library);
  assert.equal(index.search({ query: '领航' }).length, 2);
  assert.equal(index.search({ category: 'port' })[0].folder, '港口 / 外海');
  assert.equal(index.rows[0].template.fields[0].default, 0);
  assert.equal(index.rows[0].template.labels.learn, '掌握');
  const selected = selectDefinitions(pack, ['sail']);
  assert.deepEqual(selected.templates, guide.templates);
  assert.deepEqual(selected.categories, pack.categories);
  assert.deepEqual(selected.compatibility, pack.compatibility);
  assert.deepEqual(library.parse(selected), selected);
});

test('extensions reject malformed trees, unsafe fields, ambiguous identifiers and unpinned requirements', () => {
  for (const patch of [
    { version: 2 }, { rulesetVersion: '2.0' }, { skills: [] }, { skills: [null] },
    { skills: [skill, skill] }, { skills: [{ ...skill, id: '' }] }, { skills: [{ ...skill, description: ' ' }] },
    { skills: [{ ...skill, operation: 'execute' }] }, { skills: [{ ...skill, category: 'missing' }] },
    { categories: [{ id: 'a', name: 'A', children: {} }] },
    { categories: [{ id: 'a', name: 'A', skills: [{ ...skill, category: 'b' }] }] },
    { templates: [{ id: 'loop', extends: 'loop' }] }, { visibility: 'gm' }, { script: 'run' },
    { resources: ['a', 'a'] }, { resources: ['../file'] }, { resources: null }, { dependencies: [dependency] },
    { dependencies: [{ packId: 'other' }] }, { dependencies: [{ packId: 'other', revision: '1', code: 'run' }] },
    { dependencies: [{ packId: 'other', revision: '1' }, { packId: 'other', revision: '2' }] },
  ]) assert.throws(() => library.parse({ ...base, ...patch }), { code: 'invalid_rule_card' });
  for (const compatibility of [{ resources: ['map'] }, { extensions: [dependency] }]) {
    assert.throws(() => library.collection({ ...library.parse(guide), compatibility }), /规则版本/);
  }
  assert.throws(() => library.parse('{"kind":"rule-card-extension","__proto__":{}}'), /保留字段/);
});

test('a compact file that grows past 1 MiB still exports valid volumes with requirements intact', async t => {
  const source = { ...base, resources: ['航图'], skills: [], categories: [{ id: 'x'.repeat(120), name: '详细说明',
    skills: Array.from({ length: 16 }, (_, i) => ({ id: 'c' + i, name: 'a', description: 's'.repeat(65400) })),
  }] };
  const pack = library.parse(JSON.stringify(source));
  assert.ok(Buffer.byteLength(JSON.stringify(pack)) > CARD_FILE_BYTES);
  const parts = splitLibraryPack(pack);
  assert.equal(parts.length, 2);
  let merged;
  for (const part of parts) {
    assert.deepEqual(part.compatibility, pack.compatibility);
    merged = mergeDefinitions(merged, library.parse(stringifyCardFile(part)));
  }
  assert.deepEqual(merged, pack);
  assert.deepEqual(inspectRulesetArchive(archive(parts)).cardPacks, [pack]);

  // Loading/reopening an installed archive must use the merged collection
  // parser. A per-file size check here would invalidate a valid installation.
  const folder = await mkdtempDisposable(join(tmpdir(), 'rpgmap-volume-'));
  t.after(() => folder.remove());
  const open = () => new RulesetPackageStore({ root: folder.path }).initialize();
  const entry = await bundleRuleset(new URL('../examples/tide/tide-entry.js', import.meta.url));
  const bytes = archive(parts.map(part => ({ ...part, ruleset: tide.id })), tide, entry.code);
  const initial = await open(), ref = await initial.install(bytes);
  for (const store of [initial, await open()]) {
    assert.deepEqual(await store.cardPacks(ref), [{ ...pack, ruleset: tide.id }]);
  }
});

test('attached volumes validate as one public set independent of dependency order, before entry execution', () => {
  const continuation = { ...base, skills: [skill, { ...skill, id: 'ferry' }] };
  const bytes = archive([guide, base, continuation]);
  const { cardPacks } = inspectRulesetArchive(bytes);
  assert.deepEqual(cardPacks, [library.parse(guide), library.parse(continuation)]);
  assert.deepEqual(inspectRulesetArchive(archive([guide, continuation, base])).cardPacks, cardPacks);
  const preview = inspectContentPackage('ruleset', bytes);
  assert.equal(preview.cardPacks.length, 2);
  assert.equal(preview.cardPacks[0].categoryCount, 2);
  assert.equal(preview.cardPacks[0].visibility, 'players');
  assert.match(preview.cardPacks[0].summary, /2 张.*2 个目录.*玩家可见.*依赖资源 1 项.*依赖扩展 1 个/);
  assert.deepEqual(preview.cardPacks[0].compatibility, cardPacks[0].compatibility);
  for (const packs of [
    [base, base], [base, { ...base, revision: '2' }], [base, { ...base, skills: [{ ...skill, name: '改名' }] }],
    [guide], [guide, { ...base, revision: '2' }], [base, { ...guide, resources: ['unknown'] }],
    [guide, { ...base, dependencies: [{ packId: guide.packId, revision: guide.revision }] }],
  ]) assert.throws(() => archive(packs));
});
