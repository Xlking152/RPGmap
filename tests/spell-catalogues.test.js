import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spellReport } from '../scripts/spell-coverage.mjs';
import { readRulesCatalogues } from '../scripts/rules-catalogues.mjs';

test('the PF1e coverage table is generated from the playable catalogue and 35 unique spell images', async () => {
  assert.equal((await readFile(new URL('../文档/PF1e法术覆盖.md', import.meta.url), 'utf8')).replaceAll('\r\n', '\n'), await spellReport());
});

test('the cached reference tables preserve both systems and only serialize data', async () => {
  const { tables } = await readRulesCatalogues();
  assert.deepEqual(JSON.parse(JSON.stringify(tables)), tables);
  for (const rule of ['PF1E', 'INFINITE_HORROR']) {
    for (const suffix of ['ACTION_PRESETS', 'STATUS_DEFINITIONS', 'ITEM_PRESETS']) {
      assert.ok(tables[rule + '_' + suffix].length);
    }
  }
});
