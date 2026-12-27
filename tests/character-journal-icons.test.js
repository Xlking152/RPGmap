import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { publicRuleAssets } from '../scripts/build-ruleset.mjs';
import { indexUiIcons } from '../scripts/index-ui-icons.mjs';
import { artwork } from '../src/ui/compendium/view.js';
import { renderIconBadge } from '../src/ui/icon-badge.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import { PF1E_ITEM_PRESETS } from '../src/rulesets/pf1e/ui-config.js';
import { INFINITE_HORROR_ITEM_PRESETS } from '../src/rulesets/infinite-horror/ui-config.js';
import { grantedPowerReferences } from '../src/rulesets/pf1e/granted-powers.js';

const items=(file,rule='pf1e')=>JSON.parse(readFileSync(new URL(`../packs/${rule}/${file}.json`,import.meta.url))).items;
function installed(rule,resources) {
  const packageFingerprint='f'.repeat(64);
  const assetBase=`/api/packages/rulesets/${rule.id}/${rule.version}/content/${packageFingerprint}/files/`;
  return {...rule,metadata:{resources,assetBase,packageFingerprint}};
}

test('all careers, variants, advances and built-in features have declared art in the actual rule archive',async()=>{
  const index=await indexUiIcons();
  const {resources,files}=await publicRuleAssets(pf.id);
  const ruleset=installed(pf,resources);
  const career=['classes','classes-extended','classes-prestige','classes-mythic'].flatMap(n=>items(n));
  const variants=['archetypes','archetypes-extended'].flatMap(n=>items(n));
  const lookup=(category,item)=>{
    const id=item.ref||item.id;
    const ref=`icon.${category}.${id}`;
    const info=index.resources[`pf1e/${category}/${id}`];
    assert.ok(info,id);
    assert.ok([info.name,...(info.aliases||[])].includes(item.name.trim()),`${id} ${item.name}`);
    const file=`assets/icons/${info.iconId}.webp`;
    assert.equal(resources[ref],file,id);
    assert.ok(files.has(file),file);
    return file;
  };
  const unique=new Set(),marked=new Set();
  const grants=list=>{
    for (const option of list||[]) {
      lookup('features',option);
      for (const choice of option.choiceGroup?.options || []) lookup('features',choice);
    }
  };
  for (const cls of career) {
    unique.add(lookup('classes',cls));
    grants(cls.classFeatures);
    grants(Object.values(cls.optionGroups || {}).flat());
    grants(cls.choices);
  }
  assert.equal(unique.size,169);
  for (const row of variants) {
    const file=lookup('archetypes',row);
    assert.equal(file,resources['icon.classes.'+row.baseClassId]);
    const art=artwork({...row,category:'archetypes'},ruleset,38);
    const mark=art.match(/同职业变体编号 (\d+)/)?.[1];
    assert.ok(mark,row.id);
    marked.add(file+'/'+mark);
    grants(row.grants);
  }
  assert.equal(marked.size,1161);
  const features=[...items('features'),...items('features-extra')];
  const cards=pf.actor.ruleCards.pack.builtIn.catalog({includeClasses:true});
  assert.equal(features.length,117);
  assert.ok(cards.filter(c=>c.category==='classFeature').length>=335);
  for (const item of [...features,...cards]) lookup('features',item);
  for (const race of pf.catalogue.compendium.races) lookup('races',race);
  const bloodlines=career.find(c=>c.id==='sorcerer').optionGroups.bloodlines;
  const bloodrage=career.find(c=>c.id==='bloodrager').optionGroups.bloodrage;
  assert.equal(bloodlines.length,34);
  assert.equal(bloodrage.length,10);
  for (const [i,item] of bloodrage.entries()) assert.equal(lookup('features',item),lookup('features',bloodlines[i]));
  const knight={id:'private-id',classPackId:'fighter',category:'classes'};
  assert.match(renderIconBadge(knight,{ruleset,size:28}),/crest-fighter\.webp/);
  const attack={category:'feat',id:'local-copy',ruleId:'chm-feat-猛力攻击'};
  assert.match(renderIconBadge(attack,{ruleset,size:28}),/power-swing\.webp/);
  const custom=renderIconBadge({...attack,icon:'resource:icon.skills.climb'},{ruleset,size:28});
  assert.ok(custom.includes(resources['icon.skills.climb']) && !custom.includes('power-swing.webp'));
  const captions=JSON.parse(files.get(resources.libraryIcons));
  const core=captions['icon.classes.fighter'];
  assert.match(core.keywords,/弩手/);
  assert.ok(!core.related.some(r=>r.name==='弩手'),'a variant is not an alias of the class');
  assert.ok(files.size+2<4096);
  assert.ok(![...files.keys()].some(f=>/classes-\d+\.(svg|png)|lineage-\d+\.png/.test(f)));
});

test('both Horror traits have dedicated pictures and can be resolved outside the library',async()=>{
  const {resources,files}=await publicRuleAssets(ih.id);
  const ruleset=installed(ih,resources);
  for (const item of items('features',ih.id)) {
    const file=resources['icon.features.'+item.id];
    assert.ok(file && files.has(file));
    assert.ok(artwork({...item,category:'features'},ruleset,50).includes(file));
    assert.ok(renderIconBadge({...item,category:'feature'},{ruleset,size:32}).includes(file));
  }
});

test('battle art resolves shipped resources, template portraits and moves, system presets and granted powers in each rule package',async()=>{
  const index=JSON.parse(readFileSync(new URL('../素材库/ui-icons/index.json',import.meta.url)));
  for (const rule of [pf,ih]) {
    const {resources,files}=await publicRuleAssets(rule.id);
    const ruleset=installed(rule,resources);
    const resolve=(category,id)=>{
      const key=[rule.id,category,id].join('/');
      const entry=index.resources[key];
      assert.ok(entry,key);
      const path=`assets/icons/${entry.iconId}.webp`;
      assert.equal(resources[`icon.${category}.${id}`],path,key);
      const bytes=files.get(path);
      assert.ok(bytes && bytes.length>12,key);
      assert.equal(bytes.subarray(0,4).toString('ascii'),'RIFF',key);
      assert.equal(bytes.subarray(8,12).toString('ascii'),'WEBP',key);
      const html=artwork({id,name:entry.name,category,source:'ruleset'},ruleset,40);
      assert.ok(html.includes(ruleset.metadata.assetBase+path),key);
      return entry;
    };
    // Saved actors may retain a preset's original ID even after a new
    // canonical pack ID is introduced. Both entry points need working art.
    const resolveMove=move=>{
      const ranked=move.category==='spell' && !rule.catalogue.compendium.battle?.unranked;
      const category=ranked?'spells':'actions';
      resolve(category,move.id);
      const canonical=rule.catalogue.compendium.canonicalId?.(move.id);
      if (canonical && canonical!==move.id) resolve(category,canonical);
    };
    const resolveTemplate=(category,id,system)=>{
      resolve(category,id);
      for (const move of system.actions || []) resolveMove(move);
      for (const item of system.inventory || []) resolve('items',item.id);
      for (const form of system.forms || []) {
        for (const status of form.badStatuses || []) resolve('statuses',status.id);
      }
    };
    const {packs}=JSON.parse(readFileSync(new URL(`../packs/${rule.id}/manifest.json`,import.meta.url)));
    const categories=new Set();
    for (const {category,file} of packs) {
      if (!['actions','items','spells','actors','monsters'].includes(category)) continue;
      categories.add(category);
      const list=items(file.replace(/\.json$/,''),rule.id);
      for (const item of list) {
        if (category==='actors' || category==='monsters') {
          resolveTemplate(category,item.id,item.system);
        } else {
          const info=resolve(category,item.id);
          const plain=name=>name.trim().replace(/（\d+环）$/,'');
          assert.ok([info.name,...(info.aliases || [])].some(s=>plain(s)===plain(item.name)),item.id);
        }
      }
    }
    for (const category of ['actors','monsters','actions','items']) assert.ok(categories.has(category),category);
    const templates=rule.actor.templates;
    for (const preset of templates.presets) {
      const actor=templates.createFromPreset(preset.id);
      resolveTemplate(preset.type==='monster'?'monsters':'actors',preset.id,actor.system);
    }
    for (const move of rule.actions.presets) resolveMove(move);
    for (const item of rule===pf?PF1E_ITEM_PRESETS:INFINITE_HORROR_ITEM_PRESETS) resolve('items',item.id);
    for (const status of rule.statuses.definitions) resolve('statuses',status.id);
    if (rule===pf) {
      assert.ok(categories.has('spells'));
      const powers=grantedPowerReferences();
      assert.ok(powers.length);
      for (const power of powers) resolve('actions',power.id);
      const derived=pf.actor.derive(pf.actor.createDefault({type:'pc'}));
      for (const id of Object.keys(derived.abilities)) resolve('abilities',id);
      for (const save of derived.checks.saves) resolve('saves',save.id);
      const ids=['magus-1-1','magus-1-3','magus-2-1'];
      const abilities=ids.map(id=>resolve('features',id));
      assert.deepEqual(abilities.map(a=>a.name),['奥能力池','法术战斗','法术打击']);
      assert.equal(new Set(abilities.map(a=>a.iconId)).size,ids.length);
      assert.ok(abilities.every(a=>a.alternatives.includes('crest-magus')));
    } else {
      for (const id of ['intelligence','perception','resolve','strength','dexterity','endurance','presence','manipulation','composure']) {
        resolve('abilities',id);
      }
      resolve('actions','ih-unarmed-strike');
    }
    assert.ok(files.size+2<4096);
    assert.ok(![...files.keys()].some(file=>file.startsWith('assets/icons/') && file.endsWith('.png')));
  }
});
