import { publicRuleAssets } from './build-ruleset.mjs';
import { indexUiIcons } from './index-ui-icons.mjs';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { legacyPfSkills } from '../tests/fixtures/legacy-pf1e-skills.js';
import { grantedPowerReferences } from '../src/rulesets/pf1e/granted-powers.js';
import { INFINITE_HORROR_SKILL_PRESETS } from '../src/rulesets/infinite-horror/ui-config.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import { parseInfiniteHorrorActorSheets } from '../src/rulesets/infinite-horror/importers/xlsx.js';
import { libraryDirectory } from '../src/ui/compendium/directory.js';
import { artwork } from '../src/ui/compendium/view.js';
import { art } from '../src/ui/battle/view.js';

// Exercise the actual threshold/health derivation. These values exist only in
// scratch copies of a built-in actor, never in a character template or save.
function* horrorConditions(template) {
  const probes = [{bashing:1,lethal:1,aggravated:1}, {aggravated:3}, {}];
  for (const [i,wounds] of probes.entries()) {
    const actor = structuredClone(template);
    const system = actor.system;
    system.runtime.health = {mode:'wound-track', maxOverride:3, wounds};
    for (const state of system.forms[0].badStatuses) {
      Object.assign(state,{light:1,severe:2,destruction:3});
      system.runtime.badStatuses[state.id] = i+1;
    }
    for (const state of ih.statuses.derive(actor)) {
      yield {id:state.definitionId, name:state.label};
    }
  }
}

// The denominator comes from rule data, independent of the art index.
// Categories are part of the key. A spell and a state may share an ID.
function collect(rule, packs, directory) {
  const entries = new Map();
  const register = (category,item) => {
    const id = item.ref || item.id;
    if (!id) throw Error(`${rule.id}/${category} 缺少规则编号`);
    const key = `${rule.id}/${category}/${id}`;
    if (!entries.has(key)) entries.set(key,{category,id,name:item.name || item.label,base:item.baseClassId});
  };
  const registerAll = (category,items=[]) => items.forEach(item=>register(category,item));
  const move = item => register(item.category==='spell' && !rule.catalogue.compendium.battle?.unranked ? 'spells' : 'actions',item);
  const equipment = system => {
    system.actions?.forEach(move);
    registerAll('items',system.inventory);
    for (const form of system.forms || []) registerAll('statuses',form.badStatuses);
  };
  const grants = (items=[]) => {
    for (const item of items) {
      register('features',item);
      if (item.choiceGroup?.options) grants(item.choiceGroup.options);
    }
  };
  for (const {category,items} of packs) {
    registerAll(category,items);
    for (const item of items) {
      if (category==='actors' || category==='monsters') equipment(item.system);
      if (category==='classes') {
        grants(item.classFeatures);
        grants(Object.values(item.optionGroups || {}).flat());
        grants(item.choices);
      }
      if (category==='archetypes') grants(item.grants);
    }
  }
  for (const row of directory) register(row.category,row);
  const catalogue = rule.catalogue.compendium;
  registerAll('skills',catalogue.skills);
  registerAll('races',catalogue.races);
  registerAll('items',rule.ui.itemPresets);
  registerAll('features',rule.ui.featPresets);
  registerAll('statuses',rule.statuses.definitions);
  registerAll('statuses',catalogue.battle?.derivedStatuses);
  rule.actions.presets.forEach(move);
  move(rule.ui.hud.defaultUnarmedAction);
  for (const item of rule.actor.templates.presets) {
    register(item.type==='monster' ? 'monsters' : 'actors',item);
    equipment(rule.actor.templates.createFromPreset(item.id).system);
  }
  if (rule.id===pf.id) {
    registerAll('features',pf.actor.ruleCards.pack.builtIn.catalog({includeClasses:true}));
    registerAll('actions',grantedPowerReferences());
    const probe = pf.actor.createDefault({type:'pc'});
    const sheet = pf.actor.derive(probe);
    registerAll('abilities',sheet.attributes);
    registerAll('saves',sheet.checks.saves);
    for (const [current,nonlethal] of [[0,0],[-1,0],[-40,0],[1,1],[1,2]]) {
      Object.assign(probe.system.runtime.health,{current,nonlethal,maxOverride:10});
      for (const state of pf.statuses.derive(probe)) {
        register('statuses',{id:state.definitionId,name:state.label});
      }
    }
  } else {
    const blank = {cells:new Map()};
    registerAll('abilities',parseInfiniteHorrorActorSheets({overview:blank,detailed:blank}).attributes);
    const template = packs.find(p=>p.category==='actors').items[0];
    registerAll('statuses',[...horrorConditions(template)]);
  }
  return entries;
}

const counts = () => ({total:0, dedicated:0, variant:0, reuse:0, provisional:0, missing:0});
const normalized = s => String(s).trim().replace(/[（(]\d+环[）)]$/,'');
const imageFile = iconId => `assets/icons/${iconId}.webp`;
const resourceRef = key => `icon.${key.split('/').slice(1).join('.')}`;

// A family is searchable by its registered names, not treated as a group of
// mechanically equivalent entries. The picker merges captions by asset path.
function searchTerms(resources, files, issues) {
  const terms = new Map();
  const captions = JSON.parse(files.get(resources.libraryIcons));
  for (const [ref,caption] of Object.entries(captions)) {
    const file = resources[ref];
    if (!file) issues.push(`无对应资源的图注 ${ref}`);
    const text = [caption.name,caption.label,caption.keywords,...caption.aliases].join(' ');
    terms.set(file,`${terms.get(file) || ''} ${text}`);
  }
  return terms;
}

export async function auditUiIcons() {
  // Source atlas, bindings, dimensions and file hashes are checked read-only.
  const index = await indexUiIcons();
  const rules = [pf,ih];
  const registrations = new Map();
  const issues = [], rows = [], categories = {}, packages = {};
  const totals = counts();
  const icons = new Map(index.icons.map(icon=>[icon.iconId,icon]));
  for (const [key,binding] of Object.entries(index.resources)) {
    if (!rules.some(rule=>key.startsWith(rule.id+'/'))) continue;
    registrations.set(key,binding);
  }
  // Count default uses across rules. A lookup-only alias or alternate image
  // must not inflate either the resource total or the number of shared uses.
  const uses = new Map();
  for (const {iconId} of registrations.values()) {
    const digest = icons.get(iconId).sha256;
    uses.set(digest,(uses.get(digest) || 0)+1);
  }
  for (const rule of rules) {
    const {files,resources} = await publicRuleAssets(rule.id);
    const packageFingerprint = 'f'.repeat(64);
    const assetBase = `/api/packages/rulesets/${rule.id}/${rule.version}/content/${packageFingerprint}/files/`;
    const installed = {...rule, metadata:{packageFingerprint, assetBase, resources}};
    const store = new CompendiumStore({ruleset:installed,includeLocal:false,
      packages:{readAsset:async (_,path)=>files.get(path)}});
    const packs = Object.entries(resources).filter(([ref])=>ref.startsWith('compendium.'))
      .map(([,file])=>JSON.parse(files.get(file)));
    const directory = libraryDirectory(rule,await store.publicLibraryIndex(),{});
    const entries = collect(rule,packs,directory);
    const terms = searchTerms(resources,files,issues);
    const seenMarks = new Set(), careers = new Set();
    const images = [...files].filter(([path])=>path.startsWith('assets/icons/') && path.endsWith('.webp'));
    const report = packages[rule.id] = {entries:entries.size,directory:directory.length,
      webp:images.length,bytes:images.reduce((sum,[,file])=>sum+file.length,0),legacy:0,canonical:0};
    categories[rule.id] = {};
    for (const row of directory) {
      const file = resources[`icon.${row.category}.${row.id}`];
      if (!file || !artwork({...row,source:row.source || 'builtin'},installed,42).includes(assetBase+file)) {
        issues.push(`合集库查图失败 ${rule.id}/${row.category}/${row.id}`);
      }
    }
    // Check the original presets as well as the aliases that still exist in
    // the index, so dropping a mapping cannot silently shrink the audit.
    for (const item of rule===pf ? legacyPfSkills : INFINITE_HORROR_SKILL_PRESETS) {
      const old = `${rule.id}/skills/${item.id}`;
      const skill = rule.catalogue.compendium.skills.find(s=>s.id===item.id || s.aliases?.includes(item.id));
      if (!skill || (index.legacyKeys[old] || old)!==`${rule.id}/skills/${skill.id}`) {
        issues.push(`旧技能未映射 ${old}`);
      }
    }
    for (const [old,key] of Object.entries(index.legacyKeys)) {
      if (!old.startsWith(rule.id+'/')) continue;
      const [,category,artId] = old.split('/');
      const file = resources[resourceRef(key)];
      if (!entries.has(key) || !file || file!==resources[resourceRef(old)] ||
          !art({category,artId},installed).includes(assetBase+file)) issues.push(`旧编号查图失败 ${old}`);
      report.legacy++;
    }
    for (const [key,{id,category,base,name}] of entries) {
      const binding = registrations.get(key);
      registrations.delete(key);
      const icon = icons.get(binding?.iconId);
      const file = resources[resourceRef(key)];
      const html = art({artId:id,name,category},installed,38);
      let kind = 'missing';
      if (!icon || file!==imageFile(icon.iconId) || !files.has(file) || !html.includes(assetBase+file)) {
        issues.push(`缺图或显示不符 ${key}`);
      } else {
        const names = [binding.name,...(binding.aliases || [])];
        if (!names.map(normalized).includes(normalized(name))) issues.push(`名称不符 ${key}`);
        if (names.some(n=>!terms.get(file)?.includes(n))) issues.push(`缺少选图搜索词 ${key}`);
        if (category==='archetypes') {
          const mark = html.match(/同职业变体编号 (\d+)/)?.[1];
          if (file!==resources['icon.classes.'+base] || !mark || seenMarks.has(file+mark)) {
            issues.push(`变体未正确标识 ${key}`);
          } else {
            seenMarks.add(file+mark);
            kind = 'variant';
          }
        } else if (key==='pf1e/features/sorcerer-bloodlines-26' && name==='可选能力 26') {
          // The source contains only a numbered placeholder, with no named
          // bloodline. Never count its temporary compass as completed art.
          kind = 'provisional';
        } else {
          kind = uses.get(icon.sha256)===1 ? 'dedicated' : 'reuse';
        }
        if (category==='classes') {
          if (careers.has(icon.sha256)) issues.push(`职业徽章重复 ${key}`);
          careers.add(icon.sha256);
        }
        if (['spells','items','actions'].includes(category)) {
          const canonical = rule.catalogue.compendium.canonicalId?.(id);
          if (canonical && canonical!==id) {
            if (file!==resources[`icon.${category}.${canonical}`]) issues.push(`兼容入口图标不符 ${key}`);
            report.canonical++;
          }
        }
      }
      const group = categories[rule.id][category] ??= counts();
      group[kind]++;
      group.total++;
      totals[kind]++;
      totals.total++;
      rows.push({key,name,kind,icon:icon?.iconId,batch:icon?.batch,cell:icon?.cell});
    }
  }
  for (const key of registrations.keys()) issues.push(`无内置来源的登记 ${key}`);
  return {totals,packages,categories,issues,rows};
}

if (import.meta.main) {
  const flags = process.argv.slice(2);
  if (flags.some(f=>!['--json','--strict'].includes(f))) throw Error('node scripts/audit-ui-icons.mjs [--json] [--strict]');
  const result = await auditUiIcons();
  if (flags.includes('--json')) console.log(JSON.stringify(result));
  else {
    console.table(result.packages);
    for (const [id,categories] of Object.entries(result.categories)) {
      console.log(id);
      console.table(categories);
    }
    console.table({all:result.totals});
    for (const {key,name,kind} of result.rows) if (kind==='provisional') console.warn(`临时备用，未计入完成 ${key} ${name}`);
    for (const issue of result.issues) console.error(issue);
  }
  if (result.issues.length || (flags.includes('--strict') && result.totals.provisional)) process.exitCode = 1;
}
