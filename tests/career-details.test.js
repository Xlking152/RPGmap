import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { careerDetails } from '../src/ui/career-details.js';
import { createPf1eActorFromPreset } from '../src/rulesets/pf1e/presets.js';

function pack(file) {
  return JSON.parse(readFileSync(new URL('../packs/pf1e/' + file, import.meta.url), 'utf8'));
}
const items = pack('manifest.json').packs.filter(p => ['classes','archetypes'].includes(p.category))
  .flatMap(p => pack(p.file).items);
test('catalogue displays prestige requirements, actual base slots, ability changes and mythic ranks', () => {
  for (const item of items) assert.match(careerDetails(item), /使用方式/, item.id);
  const html = id => careerDetails(items.find(i => i.id === id));
  assert.match(html('arcane-archer'), /基本攻击 \+6.*1 环奥术.*推进原施法职业/);
  assert.match(html('wizard'), /0 环×3、1 环×1/);
  assert.match(html('arch-two-weapon-warrior'), /替换.*护甲训练/);
  assert.match(html('mythic-archmage'), /10 阶/);
  const unsafe = careerDetails({grants:[{name:'<b>Test</b>'}], levelTable:[{bab:'<img>'}]});
  assert.doesNotMatch(unsafe, /<img>|<b>Test/);
  assert.match(unsafe, /&lt;img&gt;/);
});

test('starting level stays on the template, never appended to a new PC or a player name', () => {
  const id = 'pf1e-preset-elf-wizard-5';
  const actor = createPf1eActorFromPreset(id);
  assert.equal(actor.name,'精灵法师');
  assert.ok(!actor.organization.tags.includes('5级'));
  const name = '测试（5级）';
  assert.equal(createPf1eActorFromPreset(id,{name}).name,name);
});
