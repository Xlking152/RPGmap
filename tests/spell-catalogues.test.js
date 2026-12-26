import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spellReport } from '../scripts/spell-coverage.mjs';
import { publicFeatures } from '../src/rulesets/pf1e/public-features.js';
import { PF1E_ACTOR_TEMPLATES, createPf1eActorFromPreset } from '../src/rulesets/pf1e/presets.js';
import { classRules } from '../src/rulesets/pf1e/class-library.js';
import { featureLibrary } from '../src/rulesets/pf1e/feature-library.js';
import { starterLevels } from '../src/rulesets/pf1e/casting-lists.js';
import { starterSpellLevels } from '../src/rulesets/pf1e/starter-spells.js';
import { reviewedFeatures } from '../src/rulesets/pf1e/gear.js';

test('the PF1e coverage table is generated from the playable catalogue and 35 unique spell images', async () => {
  assert.equal((await readFile(new URL('../文档/PF1e法术覆盖.md', import.meta.url), 'utf8')).replaceAll('\r\n', '\n'), await spellReport());
});

test('both rule packages preserve the original JSON data and ordered maps independently of the host', async () => {
  const tables = {classRules:[...classRules],featureLibrary:[...featureLibrary],
    publicFeatures:[...publicFeatures],starterSpellLevels:[...starterSpellLevels]};
  for (const owner of ['pf1e','infinite-horror']) {
    for (const name of ['ui-config','actions','statuses',...(owner === 'pf1e' ? ['presets'] : [])]) {
      const mod = await import('../src/rulesets/'+owner+'/'+name+'.js');
      for (const [key,value] of Object.entries(mod)) {
        if (!/_(ACTION_PRESETS|ACTOR_TEMPLATES|STATUS_DEFINITIONS|TARGET_OPTIONS|BONUS_TYPE_OPTIONS|SKILL_PRESETS|FEAT_PRESETS|ITEM_PRESETS|STATUS_CHANGE_LABELS)$/.test(key)) continue;
        assert.ok(!Object.hasOwn(tables,key),key);
        tables[key] = value;
      }
    }
  }
  assert.deepEqual(tables.PF1E_ACTOR_TEMPLATES,PF1E_ACTOR_TEMPLATES);
  for (const preset of tables.PF1E_ACTOR_TEMPLATES) {
    const actor = createPf1eActorFromPreset(preset.id);
    for (const {id,overrides} of preset.system.actions) {
      assert.ok(tables.PF1E_ACTION_PRESETS.some(a=>a.id===id));
      assert.ok(actor.system.actions.some(a=>a.id===(overrides.id || id)));
    }
  }
  assert.deepEqual(JSON.parse(JSON.stringify(tables.classRules)),[...classRules]);
  assert.deepEqual(JSON.parse(JSON.stringify(tables.publicFeatures)),reviewedFeatures().map(row=>[row.id,row]));
  assert.deepEqual(JSON.parse(JSON.stringify(tables.starterSpellLevels)),[...starterSpellLevels]);
  for (const [id,levels] of tables.starterSpellLevels) assert.deepEqual(starterLevels(id),levels);
  assert.deepEqual(JSON.parse(JSON.stringify(tables)), tables);
  assert.deepEqual(new Map(JSON.parse(JSON.stringify(tables.featureLibrary))),featureLibrary);
  assert.deepEqual(tables.featureLibrary.map(([id]) => id), [...featureLibrary.keys()]);
  for (const rule of ['PF1E', 'INFINITE_HORROR']) {
    for (const suffix of ['ACTION_PRESETS', 'STATUS_DEFINITIONS', 'ITEM_PRESETS']) {
      assert.ok(tables[rule + '_' + suffix].length);
    }
  }
});
