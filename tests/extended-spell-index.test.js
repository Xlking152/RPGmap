import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createCompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { compilePf1eSpell, pf1eSpellMetadata, registerPf1eSpells } from '../src/rulesets/pf1e/spells.js';
import { spellGlyph } from '../src/ui/spell-glyphs.js';
import { createMcpRuntime } from '../mcp/src/runtime.mjs';
import starter from '../packs/pf1e/spells.json' with { type: 'json' };

test('a compact builtin registry ignores user overrides while MCP search and pagination select exact class levels', async t => {
  await mkdir('output', { recursive: true });
  const root = await mkdtemp('output/test-spells-');
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ['builtin', 'user']) await mkdir(join(root, dir, 'pf1e'), { recursive: true });
  const spell = compilePf1eSpell({ id: 'pf1e-spell-corrosive-touch', name: '酸蚀之触', englishName: 'Corrosive Touch',
    school: '咒法系 [强酸]', spellLevels: { 法师: 1, 术士: 2 }, spellLevel: 1, description: '不会进入运行时索引的长篇说明' });
  const pack = { ...starter, packId: 'extra-spells', items: [spell, ...['one','two'].map(id => compilePf1eSpell({
    id: 'pf1e-spell-' + id, name: id, spellLevels: { 法师: 1 }, spellLevel: 1, description: 'Corrosive Touch',
  }))] };
  await writeFile(join(root, 'builtin/pf1e/spells-extended-a.json'), JSON.stringify(pack));
  const api = createCompendiumStore({ builtinDir: join(root, 'builtin'), userDir: join(root, 'user') });
  const mcp = createMcpRuntime({ compendiumStore: api.store, readOnly: true, getWorld: () => ({ state: {} }) });
  const query = async filters => JSON.parse((await mcp.callTool('search_compendium', {
    rulesetId: 'pf1e', query: 'Corrosive Touch', ...filters,
  })).content[0].text);
  const result = await query({ spellClass: '术士', spellLevel: 2, school: '咒法', spellMode: 'automatic' });
  assert.equal(result.total, 1);
  assert.equal(result.items[0].spellLevel, 2);
  assert.equal(result.items[0].spellMode, 'automatic');
  assert.equal((await query({ spellClass: '术士', spellLevel: 1 })).total, 0);
  assert.equal((await query({ spellMode: 'manual', offset: 1, limit: 1 })).items[0].name, 'two');
  const override = { ...pack, items: [{ ...spell, spellRule: { formula: '99d20' } }] };
  await writeFile(join(root, 'user/pf1e/spells-extended-a.json'), JSON.stringify(override));
  const userItem = await api.store.getItem({ rulesetId: 'pf1e', itemId: spell.id });
  assert.equal(userItem.source, 'user');
  assert.equal(userItem.item.spellRule, undefined);
  const res = {};
  await api.handle({ method: 'GET', url: '/api/compendiums/pf1e-spell-index' }, res, (r, status, body) => Object.assign(r, { status, body }));
  assert.equal(res.status, 200);
  assert.equal(res.body.spells.length, 3);
  assert.equal(res.body.spells[0].description, undefined);
  registerPf1eSpells(res.body.spells);
  assert.equal(pf1eSpellMetadata(spell.id).spellRule.die, 4);
  assert.match(spellGlyph(spell), /#spell-48/);
  assert.throws(() => registerPf1eSpells([spell, spell]), /重名/);
  assert.equal(pf1eSpellMetadata(spell.id).spellRule.die, 4);
});
