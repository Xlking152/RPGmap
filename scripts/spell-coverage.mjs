import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { spellAutomation, isSupportedSpell } from '../src/rulesets/pf1e/spells.js';
import { spellGlyph } from '../src/ui/spell-glyphs.js';

const output = new URL('../文档/PF1e法术覆盖.md', import.meta.url);
const labels = { automatic: '自动', assisted: '辅助', manual: '主持人裁定' };
export async function spellReport() {
  const { items } = JSON.parse(await readFile(new URL('../packs/pf1e/spells.json', import.meta.url), 'utf8'));
  const glyphs = new Set();
  const counts = { automatic: 0, assisted: 0, manual: 0 };
  assert.equal(items.length, 35);
  const lines = items.map(item => {
    assert.ok(isSupportedSpell(item, { id: 'pf1e' }), item.id);
    assert.ok(!isSupportedSpell(item, { id: 'infinite-horror' }));
    const { gmNotes, mode } = spellAutomation(item.id);
    assert.ok(mode in labels);
    assert.ok(mode === 'automatic' || gmNotes.length > 0);
    const symbol = spellGlyph(item, 32).match(/data-spell-glyph="(\d+)"/)?.[1];
    assert.ok(symbol && !glyphs.has(symbol), item.id);
    glyphs.add(symbol);
    counts[mode]++;
    return '| ' + [item.name, item.id, labels[mode], gmNotes.join(' ') || '—'].join(' | ') + ' |';
  });
  return [
    '# PF1e 法术覆盖表', '',
    '当前合集含 35 个法术。其中 ' + counts.automatic + ' 个自动结算，' + counts.assisted + ' 个提供部分辅助，' + counts.manual + ' 个需主持人裁定。每个条目都有独立图标。', '',
    '先从合集把法术赋予角色，再选中施法棋子。预览模板和目标后确认施法。主持人可用 MCP 的 `cast_spell` 预览、释放和撤销。请勿为同一次施法再次手工扣费。', '',
    '下表只覆盖当前项目的 PF1e 合集。完整规则书和其他规则集不在本表范围内。', '',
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
