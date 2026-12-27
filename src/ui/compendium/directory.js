import { compendiumTabs, nativeEntries } from '../compendium-categories.js';

const byName = new Intl.Collator('zh-Hans-CN', { numeric:true, sensitivity:'base' });
const clean = s => String(s ?? '').trim().toLowerCase();
const spec = {
  classes:['职业','swords',0], skills:['技能','footprints',1], features:['专长','award',2],
  spells:['法术','wand',3], races:['种族','users-round',4], items:['装备','backpack',5],
  actions:['战斗','shield-half',6], magic:['魔法物品','gem',7], traits:['背景与特质','scroll',4],
  archetypes:['职业变体','fork',6], monsters:['怪物','paw',7], actors:['角色模板','user',1],
  statuses:['状态','sparkles',3], passives:['被动','shield',0],
};
const descriptions = { classes:'核心、进阶等', spells:'按职业与环位', races:'血统与种族', items:'武器与防具',
  actions:'动作与战技', magic:'卷轴与奇物', traits:'特质与背景', archetypes:'按基础职业筛选', monsters:'图鉴与遭遇',
  features:'战斗与通用专长', skills:'属性与技能检定', actors:'可导入的角色', statuses:'状态与效果', passives:'被动能力' };

export const resourceKey = ({source, packId, id})=>JSON.stringify([source,packId,id]);
export const modeNames = { automatic:'自动', assisted:'辅助', manual:'手动' };
export function folderId(row) {
  if (row.category==='features' && ['trait','background'].includes(row.kind)) return 'traits';
  if (row.category==='items' && row.kind==='magic') return 'magic';
  return row.category;
}
export function folderSpec(id, ruleset) {
  const [name,icon,tone] = spec[id] || ['其他资料','folder',6];
  const local = ruleset?.catalogue?.compendium?.folders?.[id];
  const label = ruleset?.ui?.layout?.aliases?.[id] || local?.label || name;
  const description = local?.description || (ruleset?.ui?.layout ? '' : descriptions[id] || '');
  return { id, label, icon:local?.icon || icon, tone, description };
}
export function folders(rows, ruleset, types=false) {
  const counts = new Map();
  for (const row of rows) counts.set(row.folder,(counts.get(row.folder)||0)+1);
  const order = types ? ['classes','skills','features','spells','traits','items','archetypes','monsters'] : [];
  return [...new Set([...order,...Object.keys(spec),...counts.keys()])].filter(id=>counts.has(id)).map(id=>{
    const count = counts.get(id), meta = folderSpec(id,ruleset);
    const sub = id==='classes' && !types ? `${count} 个职业` : id==='skills' ? `${count} 项${meta.label}` :
      meta.description || `${count} 项`;
    return { ...meta, count, sub };
  });
}
export function bookNames(rows, ruleset) {
  const known = ruleset.catalogue?.compendium?.books || {};
  const available = new Set(rows.filter(r=>r.source!=='world').map(r=>r.shelf));
  const names = new Map();
  for (const id of Object.keys(known)) if (available.has(id)) names.set(id,known[id]);
  for (const id of available) if (!names.has(id)) {
    names.set(id,id==='RULES' ? ruleset.title : id==='OTHER' ? '其他资料' : id);
  }
  return names;
}

const local = (item,category,packName,source='ruleset')=>({
  item, category, source, packId:'@'+source+'.'+category, packName,
  id:String(item.id||item.name), name:item.name||item.id, icon:item.icon, iconTone:item.iconTone,
  kind:item.featureType||item.category, spellLevel:item.spellLevel??item.cost?.spellLevel??null,
  spellLevels:item.spellLevels, school:item.school, summary:item.description||item.summary,
});
export function nativeSkillRecord(ruleset,id) {
  if (!id || ruleset.ui?.layout) return null;
  const list=ruleset.catalogue?.compendium?.skills || ruleset.ui?.skillPresets;
  const skill=list?.find(s=>s.id===id || s.aliases?.includes(id));
  return skill ? local(skill,'skills',ruleset.title) : null;
}
const actionType = item=>item.category==='spell'||item.spellLevel!=null||item.cost?.spellLevel!=null ? 'spells' : 'actions';
export const worldRows = world => (world?.actions || []).map(item=>local(item,actionType(item),'世界共享','world'));

// Preserve pack precedence. The pack filter can still address the underlying
// source. Presets only fill gaps and never grow a second set of shortcuts.
export function libraryDirectory(ruleset, packs, world) {
  const definition = ruleset.catalogue?.compendium;
  const rows = [], seen = new Set();
  for (const pack of packs) for (const entry of pack.rows) {
    rows.push({ ...entry, source:pack.source, packName:pack.name, packId:pack.packId, shadow:seen.has(entry.id) });
    seen.add(entry.id);
  }
  const localRows = nativeEntries(ruleset,'all','');
  if (!ruleset.ui?.layout) {
    for (const skill of definition?.skills || ruleset.ui?.skillPresets || []) localRows.push(local(skill,'skills',ruleset.title));
    for (const race of definition?.races || []) localRows.push(local(race,'races',ruleset.title));
  }
  for (const action of ruleset.actions?.presets || []) localRows.push(local(action,actionType(action),ruleset.title));
  for (const actor of ruleset.actor?.templates?.presets || []) localRows.push(local(actor,actor.type==='pc'?'actors':'monsters',ruleset.title));
  for (const [category, entries] of [['items',ruleset.ui?.itemPresets], ['features',ruleset.ui?.featPresets], ['statuses',ruleset.statuses?.definitions]]) {
    for (const entry of entries || []) localRows.push(local(entry,category,ruleset.title));
  }
  for (const row of localRows) {
    if (!row.id || !row.name || seen.has(definition?.canonicalId?.(row.id) || row.id) && !['skills','races','passives'].includes(row.category)) continue;
    if (!['skills','races','passives'].includes(row.category)) seen.add(row.id);
    rows.push(row);
  }
  if (definition?.introductory) {
    const rank = r => r.source==='builtin' && !definition.introductory(r.packId) ? 1 : 0;
    rows.sort((a,b)=>rank(a)-rank(b));
  }
  rows.push(...worldRows(world));
  const known = new Set();
  return rows.filter(row=>{
    row.key = resourceKey(row);
    if (known.has(row.key)) return false;
    known.add(row.key);
    row.folder = definition?.folder?.(row) || folderId(row);
    row.shelf = definition?.shelf?.(row) || row.book || (row.source==='user'?'OTHER':'RULES');
    return true;
  });
}

const searchTerms = new WeakMap();
function includesTerms(row, terms, captions) {
  let text=searchTerms.get(row);
  if (text===undefined) {
    text=clean([row.name,row.id,row.englishName,row.school,row.summary,row.book,row.packName,row.baseClassId,
      ...(Array.isArray(row.item?.aliases)?row.item.aliases:[]),...(row.groups||[]),...(row.elements||[]),...Object.keys(row.spellLevels||{})].join(' '));
    searchTerms.set(row,text);
  }
  // Only packaged records borrow aliases from the artwork index. A world
  // action or a user pack may deliberately reuse a built-in ID.
  const aliases=captions && (row.source==='builtin' || row.source==='ruleset')
    ? captions['icon.'+row.category+'.'+row.id]?.aliases : null;
  return terms.every(t=>text.includes(t) || aliases?.some(name=>clean(name).includes(t)));
}

export function initialPath(ruleset, books, filter) {
  const home = ruleset.catalogue?.compendium?.home;
  const first = books.has(home) ? home : books.keys().next().value;
  const category = filter?.category;
  const destination = category && category!=='all' && (spec[category] || compendiumTabs(ruleset).some(t=>t.id===category));
  return { mode:filter || !first ? 'type' : 'book', book:first||'', folder:destination ? category : '',
    scope:'', pack:'', q:String(filter?.query||''), filters:{}, sort:'', page:0 };
}
export function levelOf(row, filters) {
  if (filters.spellClass) return row.spellLevels?.[filters.spellClass];
  return filters.level!==undefined && filters.level!=='' ? Number(filters.level) : row.spellLevel;
}
function matches(row, f) {
  if (f.group && !row.groups?.includes(f.group)) return false;
  if (f.school && !row.school?.startsWith(f.school)) return false;
  if (f.spellMode && row.spellMode!==f.spellMode) return false;
  if (f.element && !row.elements?.includes(f.element)) return false;
  if (f.spellClass && !Object.hasOwn(row.spellLevels||{},f.spellClass)) return false;
  if (f.level !== '' && f.level!=null) {
    const levels = f.spellClass || !row.spellLevels ? [levelOf(row,{spellClass:f.spellClass})] : Object.values(row.spellLevels);
    if (!levels.includes(Number(f.level))) return false;
  }
  return ['cr','creatureType','bestiaryKind','book'].every(k=>!f[k] || row[k]===f[k]);
}
export function selectRows(rows, path, { favorites=[], recent=[], hits, captions, state=()=>({}) }={}) {
  const {mode,book,scope,pack,folder,filters,sort} = path;
  const terms = clean(path.q).split(/\s+/).filter(Boolean);
  const order = scope==='recent' ? recent : scope==='favorites' ? favorites : null;
  const positions = order && new Map(order.map((key,index)=>[key,index]));
  const result = rows.filter(r=>{
    if (order) {
      if (!positions.has(r.key)) return false;
    } else if (scope==='world') {
      if (r.source!=='world') return false;
    } else if (pack) {
      if (r.packId!==pack) return false;
    } else {
      if (r.shadow && scope!=='user' || r.source==='world' && !terms.length) return false;
      if (scope==='user' && r.source!=='user') return false;
      if (!scope && !terms.length && mode==='book' && r.shelf!==book) return false;
    }
    if (folder && folder!==r.folder) return false;
    if (terms.length && !hits?.has(r.key) && !includesTerms(r,terms,captions)) return false;
    return matches(r,filters) && (!filters.learn || state(r).canLearn);
  });
  if (sort==='az' || sort==='za') result.sort((a,b)=>byName.compare(a.name,b.name)*(sort==='az'?1:-1));
  else if (sort==='level') result.sort((a,b)=>(levelOf(a,filters)??10)-(levelOf(b,filters)??10)||byName.compare(a.name,b.name));
  else if (positions) result.sort((a,b)=>positions.get(a.key)-positions.get(b.key));
  return result;
}
