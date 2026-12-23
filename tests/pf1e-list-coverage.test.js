import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readLevels } from '../scripts/pf1e-source.mjs';
import { spellLevelFor } from '../src/rulesets/pf1e/casting.js';
import { castingDefinition } from '../src/rulesets/pf1e/casting-lists.js';
import { registerPf1eSpells } from '../src/rulesets/pf1e/spells.js';

function pack(file) {
  return JSON.parse(readFileSync(new URL('../packs/pf1e/' + file, import.meta.url), 'utf8'));
}
const contents = category => pack('manifest.json').packs.filter(p => p.category === category)
  .flatMap(p => pack(p.file).items);
const classes = contents('classes').filter(c => c.spellSlotsByLevel);
const spells = contents('spells');
registerPf1eSpells(spells);

test('all 32 independent progressions use the indexed list and offer spells up to their maximum rank', () => {
  assert.equal(classes.length, 32);
  assert.equal(spells.length, 1749);
  for (const c of classes) {
    const source = { classId:c.id, spellListKey:c.spellListKey, progressionLevel:c.maxLevel };
    const def = castingDefinition({name:c.name});
    assert.equal(def.id, c.id);
    for (const key of ['ability','type','tradition']) assert.equal(def[key], c.spellcasting[key], c.name);
    const ranks = new Set();
    for (const item of spells) {
      const rank = item.spellLevels[c.name] ?? item.spellLevels[c.spellListKey] ?? null;
      const allowed = rank <= c.spellcasting.maxSpellLevel && !(c.id === 'vampire-hunter' && rank === 0);
      const actual = spellLevelFor(source,item.id);
      assert.equal(actual, allowed ? rank : null, c.name + ' / ' + item.name);
      if (actual != null) ranks.add(actual);
    }
    for (let i=1; i<=c.spellcasting.maxSpellLevel; i++) assert.ok(ranks.has(i), c.name + ' / ' + i);
  }
});

test('restricted prestige lists enforce schools and minimum class levels, including migrated names', () => {
  for (const [name,alias,school] of [['双刃杀手','红螳螂杀手',/^(幻术|变化)/],['财运先知','卡利斯拉德先知',/^(预言|惑控|附魔)/]]) {
    const def = castingDefinition({name});
    assert.equal(castingDefinition({name:alias}),def);
    assert.equal(def.tradition,'arcane');
    const source = {classId:def.id,spellListKey:'法师'};
    let extra = 0;
    for (const item of spells) {
      const level = item.minClassLevels?.[name];
      const rank = item.spellLevels[name];
      if (level) {
        extra++;
        assert.equal(spellLevelFor({...source,progressionLevel:level-1},item.id),null);
        assert.equal(spellLevelFor({...source,progressionLevel:level},item.id),rank);
      } else if (rank != null) assert.match(item.school,school);
    }
    assert.equal(extra,10);
    assert.equal(spellLevelFor({...source,progressionLevel:10},'pf1e-magic-missile'),null);
  }
});

test('embedded adept, combined lists and class abbreviations resolve to their own ranks', () => {
  const rank = (name, spell) => spells.find(x => x.englishName.toLowerCase() === spell).spellLevels[name];
  assert.equal(rank('导师','heal'),5);
  assert.equal(rank('导魂者','dimensional anchor'),3);
  assert.equal(rank('猎人','detect poison'),0);
  assert.deepEqual(readLevels('唤魂者1、通灵师3、召唤师(U) 4、导师2'),{唤魂师:1,通灵者:3,解放召唤师:4,导师:2});
  assert.deepEqual(readLevels('牧师,1,术士/巫师2,炼金师3,魔战3,判官4'),{牧师:1,术士:2,法师:2,炼金术师:3,魔战士:3,审判者:4});
  registerPf1eSpells([{id:'specific',name:'专项测试',spellLevels:{牧师:8,战斗祭司:6,炼金术师:4,调查员:3}}]);
  try {
    assert.equal(spellLevelFor({classId:'warpriest'},'specific'),6);
    assert.equal(spellLevelFor({classId:'investigator'},'specific'),3);
  } finally { registerPf1eSpells(spells); }
});
