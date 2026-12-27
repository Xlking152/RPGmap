import { filterChoice } from './view.js';
import { modeNames } from './directory.js';
import { renderUiIcon } from '../icons.js';

const collator=new Intl.Collator('zh-Hans-CN',{numeric:true});
const unique = list=>[...new Set(list.filter(Boolean))].sort(collator.compare);
const schoolName = s=>s?.match(/^.*?系/)?.[0] || s?.split(/[\s[【]/)[0];
export function facets(rows,folder) {
  const groups=unique(rows.flatMap(r=>r.groups||[]));
  if (folder==='monsters') return {groups, hasBestiary:rows.some(row=>row.cr && row.cr!=='unrated' || row.creatureType || row.bestiaryKind)};
  if (folder!=='spells') return {groups};
  const levels=new Set(), classes=new Set();
  for (const row of rows) {
    if (row.spellLevel!=null) levels.add(row.spellLevel);
    for (const [role,rank] of Object.entries(row.spellLevels||{})) {
      classes.add(role);
      levels.add(rank);
    }
  }
  return {groups, classes:unique([...classes]), levels:[...levels].sort((a,b)=>a-b).map(i=>[String(i),i+' 环']),
    schools:unique(rows.map(r=>schoolName(r.school))), elements:unique(rows.flatMap(r=>r.elements||[])),
    modes:unique(rows.map(r=>r.spellMode)).map(k=>[k,modeNames[k]||k]), books:unique(rows.map(r=>r.book)) };
}

export function renderFilters(root,{path,options,extra,ruleset,target}) {
  const q=s=>root.querySelector(s);
  const { folder, filters:f }=path;
  const monsters=folder==='monsters' && options.hasBestiary;
  const spells=folder==='spells';
  const control=(key,name,values,icon)=>values?.length?filterChoice(key,name,values,f[key],icon):'';
  const more=q('[data-cb-filter-extra]');
  const levels=q('[data-cb-filter-main]');
  let main='', extraHtml='';
  if (spells) {
    main=control('spellClass','全部职业',options.classes,'graduate')+
      control('level','所有环位',options.levels,'orbit')+
      control('school','全部学派',options.schools,'layers');
    extraHtml=control('element','全部属性',options.elements)+control('spellMode','结算方式',options.modes)+
      (options.books.length>1?control('book','全部来源',options.books):'');
    if (extraHtml) {
      const on=!!(f.element||f.spellMode||f.book);
      main+=`<button type="button" class="cb-tool cb-outline" data-cb-more aria-label="更多筛选" title="更多筛选" aria-expanded="${extra}" aria-pressed="${extra||on}">${renderUiIcon('filter',{size:16})}</button>`;
    }
    if (ruleset.catalogue?.compendium?.spellState) main+=`<button type="button" data-cb-learn aria-pressed="${!!f.learn}"
      ${!target&&!f.learn?'disabled title="请先选择角色"':'title="按当前角色的施法来源和已知法术名额筛选"'}>只看可学习<i></i></button>`;
  } else if (folder && !monsters && options.groups.length>1) {
    main=control('group',folder==='archetypes'?'所有基础职业':'全部分类',options.groups,'tag');
  }
  if (Object.values(f).some(Boolean)) main+='<button type="button" class="cb-reset" data-cb-reset>重置</button>';
  levels.innerHTML=main;
  levels.hidden=!main;
  more.hidden=!extra || !extraHtml;
  more.innerHTML=extraHtml;
  q('[data-encounter-filters]').hidden=!monsters;
  for (const select of root.querySelectorAll('[data-encounter-filter]')) select.value=f[select.dataset.encounterFilter]||'';
  q('[data-cb-filters]').hidden=!main && !monsters;
}
