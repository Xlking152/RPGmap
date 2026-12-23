import { readFile, writeFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { compilePf1eSpell, registerPf1eSpells, pf1eSpellProfile, spellAutomation, isSupportedSpell } from '../src/rulesets/pf1e/spells.js';
import { spellGlyph } from '../src/ui/spell-glyphs.js';

const output = new URL('../文档/PF1e法术覆盖.md', import.meta.url);
const labels = { automatic: '自动', assisted: '辅助', manual: '手动' };
export async function spellReport() {
  const dir = new URL('../packs/pf1e/', import.meta.url);
  const files = ['spells.json', ...(await readdir(dir)).filter(file => /^spells-extended-[\w-]+\.json$/.test(file)).sort()];
  const packs = await Promise.all(files.map(async file => JSON.parse(await readFile(new URL(file, dir), 'utf8'))));
  assert.equal(packs[0].items.length, 35);
  const items = packs.flatMap(pack => pack.items);
  registerPf1eSpells(items);
  const sprite = await readFile(new URL('../src/ui/spell-glyphs.svg', import.meta.url), 'utf8');
  const glyphs = new Set();
  const counts = { automatic: 0, assisted: 0, manual: 0 };
  const lines = items.map((item, index) => {
    assert.ok(isSupportedSpell(item, { id: 'pf1e' }), item.id);
    assert.ok(!isSupportedSpell(item, { id: 'infinite-horror' }));
    const { gmNotes, mode } = spellAutomation(item.id);
    assert.ok(mode in labels);
    assert.ok(mode === 'automatic' || gmNotes.length > 0);
    const symbol = spellGlyph(item, 32).match(/data-spell-glyph="(\d+)"/)?.[1];
    assert.ok(symbol && sprite.includes('id="spell-' + symbol + '"'), item.id);
    if (index < 35) assert.ok(!glyphs.has(symbol), item.id);
    else {
      const expected = compilePf1eSpell(item);
      assert.equal(mode, expected.spellMode, item.id);
      assert.deepEqual(item.spellRule, JSON.parse(JSON.stringify(expected.spellRule)), item.id);
      assert.equal(item.spellGlyph, expected.spellGlyph, item.id);
      assert.deepEqual(item.spellNotes, expected.spellNotes, item.id);
    }
    const { action } = pf1eSpellProfile(item.id, { casterLevel: 7 }, { spellLevel: 4 });
    assert.equal(action.cost.spellLevel, 4);
    if (action.check.kind === 'save') assert.equal(action.check.dc, 14);
    if (mode === 'manual') {
      assert.ok(!action.effects.damage.length && !action.effects.healing && !action.effects.applyStatuses.length
        && !action.effects.removeStatuses.length && !action.terrain?.enabled, item.id);
    }
    glyphs.add(symbol);
    counts[mode]++;
    return '| ' + [item.name, item.id, labels[mode], gmNotes.join(' ') || '—'].map(value => value.replaceAll('|', '\\|')).join(' | ') + ' |';
  });
  return [
    '# PF1e 法术覆盖表', '',
    '当前合集含 ' + items.length + ' 个法术。其中 ' + counts.automatic + ' 个自动结算，' + counts.assisted + ' 个提供部分辅助，' + counts.manual + ' 个需手动裁定。共使用 ' + glyphs.size + ' 枚图标。', '',
    '先从合集把法术赋予角色，再选中施法棋子。预览模板和目标后确认施法。主持人可用 MCP 的 `cast_spell` 预览、释放和撤销。请勿为同一次施法再次手工扣费。', '',
    '自动结算按施法来源计算环位、豁免与数值。辅助结算只处理已登记的部分，其余按表中说明裁定。手动法术登记目标、消耗与战报，生命和状态由主持人处理。', '',
    '法术抗力按目标各检定一次。能量抗力按对应伤害段抵消。无害法术的自愿放弃抗力、特殊生物、材料与有条件的例外请由主持人核实。', '',
    '合集和 MCP 的 `search_compendium` 均可按职业、环位、学派和结算类型筛选。只有随程序分发的规则能进入结算索引。', '',
    '| 法术 | 施法 ID | 结算 | 主持人需处理的部分 |', '| --- | --- | --- | --- |',
    ...lines, '',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await spellReport();
  if (process.argv.includes('--write')) await writeFile(output, report, 'utf8');
  assert.equal((await readFile(output, 'utf8')).replaceAll('\r\n','\n'), report);
  console.log(report.split('\n')[2]);
}
