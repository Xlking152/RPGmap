import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { createMcpRuntime } from '../mcp/src/runtime.mjs';
import { exportCompendiumPackJson } from '../src/content/exchange-format.js';

const rulesetId = 'pf1e';
const catalog = createCompendiumStore({
  userDir: 'output/empty-compendium-facets',
  getActiveRulesetId: () => rulesetId,
});
const spells = filters => catalog.search({ rulesetId, category: 'spells', limit: 100, ...filters });
const ids = result => result.items.map(item => item.id);

test('book and element filters use actual PF1e records, with Chinese and English aliases', async () => {
  const pairs = [
    ['火', 'fire'], ['寒', 'cold'], ['强酸', 'acid'], ['电', 'electricity'], ['音波', 'sonic'], ['力场', 'force'],
  ];
  for (const [chinese, english] of pairs) {
    const result = await spells({ book: '核心规则书', element: chinese });
    assert.ok(result.total > 0);
    assert.ok(result.items.every(item => item.book === 'CRB' && item.source === 'builtin'));
    assert.deepEqual(ids(result), ids(await spells({ book: 'crb', element: english.toUpperCase() })));
  }
  const fire = await spells({ book: 'APG', element: '火焰' });
  const mixed = fire.items.find(item => item.id === 'pf1e-spell-detonate');
  assert.deepEqual(mixed.elements, ['酸', '寒冷', '电', '火']);
  assert.equal(mixed.element, '酸');
  assert.ok(ids(await spells({ book: 'APG-进阶玩家手册', element: '闪电' })).includes(mixed.id));
  assert.equal((await spells({ book: mixed.packId })).total, 0);
  assert.equal((await spells({ book: 'builtin' })).total, 0);
  assert.equal((await spells({ element: 'fi' })).total, 0);
  assert.equal((await spells({ rulesetId: 'infinite-horror', book: 'CRB' })).total, 0);
  mixed.elements.length = 0;
  assert.equal((await spells({ book: 'APG', element: '火' })).items.find(item => item.id === mixed.id).elements.length, 4);
});

test('HTTP and read-only MCP compose both filters with class, school, spell level and pagination', async () => {
  const filters = { category: 'spells', book: 'CRB', element: 'fire', spellClass: '法师', school: '塑能' };
  const expected = await spells(filters);
  assert.ok(expected.total > 1);
  async function http(args) {
    let body;
    const req = { url: '/api/compendiums/search?' + new URLSearchParams(args), method: 'GET' };
    assert.equal(await catalog.handle(req, {}, (_, status, result) => {
      assert.equal(status, 200);
      body = result;
    }), true);
    return body;
  }
  const mcp = createMcpRuntime({
    getWorld: () => ({ state: { preferences: { worldV2: { ruleset: { id: rulesetId } } } } }),
    readOnly: true, compendiumStore: catalog,
  });
  const list = await mcp.handleRpcMessage({ id: 1, jsonrpc: '2.0', method: 'tools/list' });
  const schema = list.result.tools.find(tool => tool.name === 'search_compendium').inputSchema;
  assert.ok(schema.properties.book && schema.properties.element);
  for (const extra of [{ limit: 1, offset: 1 }, { spellLevel: expected.items[0].spellLevel }]) {
    const args = { ...filters, ...extra };
    const direct = await spells(args);
    const api = await http(args);
    const compact = JSON.parse((await mcp.callTool('search_compendium', args)).content[0].text);
    assert.equal(api.total, direct.total);
    assert.equal(compact.total, direct.total);
    assert.deepEqual(ids(api), ids(direct));
    assert.deepEqual(ids(compact), ids(direct));
    assert.ok(compact.items.length);
    for (const item of compact.items) {
      assert.equal(item.book, 'CRB');
      assert.ok(item.elements.includes('火'));
      assert.ok(item.summary.length <= 80 && !('description' in item));
    }
  }
});

test('book and element metadata cannot be inferred from prose, names or the pack ID', async t => {
  const userDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-facets-'));
  t.after(() => rm(userDir, { recursive: true, force: true }));
  const store = createCompendiumStore({ userDir });
  const packId = 'test-fire-CRB';
  await store.importPack(exportCompendiumPackJson({
    rulesetId, category: 'spells', packId, items: [
      { id: 'name-only', name: '火焰', description: 'CRB 寒冷 酸 Fire', sourceFile: 'Spell CRB.html' },
      { id: 'descriptor', name: '复合', source: 'UM-极限魔法', school: 'Evocation [Fire or Cold]' },
      { id: 'damage', name: '伤害', sourceBook: 'UC', effects: { damage: [{ damageType: '电击' }] } },
    ],
  }));
  const search = args => store.search({ rulesetId, packId, ...args });
  assert.deepEqual(ids(await search({ element: '火' })), ['descriptor']);
  assert.deepEqual(ids(await search({ element: 'cold', book: 'UM' })), ['descriptor']);
  assert.deepEqual(ids(await search({ element: 'lightning', book: 'UC' })), ['damage']);
  assert.equal((await search({ book: 'CRB' })).total, 0);
  assert.equal((await search({ element: '酸' })).total, 0);
});
