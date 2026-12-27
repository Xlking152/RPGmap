import { escapeHtml as esc } from '../html.js';
import { renderUiIcon } from '../icons.js';
import { getGlobalActiveIconPackIndex, renderIconBadge, ruleIconUrl } from '../icon-badge.js';
import { resolveIconSpec } from '../icon-catalog.js';
import { encounterFiltersHtml } from '../encounter-editor.js';
import { folderSpec, levelOf, modeNames } from './directory.js';

const colors = [
  ['#217a6d','#4da690'], ['#386d92','#73a7c6'], ['#a16b2a','#d5a250'], ['#745696','#a689c6'],
  ['#8f5448','#c78467'], ['#8a6a45','#b8986d'], ['#465a70','#758da2'], ['#277887','#54abba'],
];
const icon = (name,size=18)=>renderUiIcon(name,{size});
const control = (name,title,attrs,caption='',style='')=>`<button type="button" title="${esc(title)}" aria-label="${esc(title)}" class="cb-tool ${style}" ${attrs}>${icon(name)}${caption?'<span>'+esc(caption)+'</span>':''}</button>`;

function folderShape(tone, glyph) {
  const [dark,light] = colors[tone];
  const gid = 'cb-'+glyph;
  return `<span aria-hidden="true" class="cb-shape"><svg width="120" height="92" viewBox="0 0 120 92" fill="none">
 <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0.22" y2="1"><stop stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient>
 <linearGradient id="leaf${gid}" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#fffdf2"/><stop offset="1" stop-color="#d5dcd5"/></linearGradient>
 </defs>
 <path d="M7 75V15a7 7 0 0 1 7-7h26q4 0 7 4l6 6h51q8 0 8 8v48q0 8-8 8H16Q7 82 7 75Z" fill="${dark}" stroke="${dark}" stroke-width="1.7"/>
 <path d="M14 15h20" stroke="#ffefbd" stroke-width="2" stroke-linecap="round" opacity=".8"/>
 <path d="M14 37V26Q14 22 18 22H99Q104 22 104 26V36Z" fill="#d3d7c6"/>
 <path d="M12 42V29Q12 25 16 25H105Q109 25 109 29V41Z" fill="url(#leaf${gid})" stroke="#f5f2df" stroke-width="1"/>
 <path d="M5 37Q4 30 12 30H108Q116 30 115 37L111 77Q110 84 103 84H17Q10 84 9 77Z" fill="url(#${gid})" stroke="${dark}" stroke-width="1.15"/>
 <path d="M6 38Q5 31 12 31H108Q115 31 114 38" stroke="white" stroke-opacity=".34" stroke-width="1.4"/>
 <path d="M14 36h92l-3.6 42H17.6Z" stroke="#fff3d5" stroke-width=".9" opacity=".36"/>
 <g stroke="#fff4c8" stroke-width=".9" opacity=".7"><path d="M19 43v-3h4M97 40h4v3M21 71v3h4M95 74h4v-3"/><path d="M35 57h7M78 57h7"/><path d="m31 57 2-2 2 2-2 2Zm54 0 2-2 2 2-2 2Z" fill="#fff4c8"/></g>
 </svg><span>${icon(glyph,27)}</span></span>`;
}

export function shell(ruleset, gm) {
  const cards = ruleset.actor?.cardLibrary;
  const badge = ruleset.catalogue?.compendium?.title || ruleset.title || ruleset.id;
  return `<header class="cb-header" data-cb-drag-handle>
    ${icon('library',22)}<h2>合集库</h2><span class="cb-tag" data-cb-ruleset-badge>${esc(badge)}</span>
    <div class="cb-flex"></div>
    ${control('sidebar','展开目录','data-cb-nav-toggle','展开目录','cb-outline cb-nav-toggle')}
    ${gm ? control('import','导入资源','data-cb-import','导入资源','cb-outline')+
      control('plus',cards?'新建规则卡':'新建世界共享动作','data-cb-new','新建','cb-solid'):''}
    ${control('more','资料包管理','data-cb-menu-toggle aria-expanded="false"')}
    <i></i>
    ${control('pin','置顶窗口','data-cb-pin aria-pressed="false"')}
    ${control('panels','并排显示角色卡','data-cb-dock aria-pressed="false"')}
    ${control('x','关闭合集库 (Esc)','data-cb-close')}
  </header>
  <div class="cb-menu" data-cb-menu hidden>
    <label>资料包<select data-cb-pack aria-label="选择合集包"></select></label>
    ${control('download','导出资料包或当前条目','data-cb-export','导出资料包或条目')}
    ${control('trash-2','删除已选外置包','data-cb-delete-pack hidden','删除已选外置包','cb-danger')}
    ${control('wrench','重新读取资料','data-cb-refresh','重新读取资料')}
    ${control('expand','重置窗口大小和位置','data-cb-center','重置窗口大小和位置')}
  </div>
  <div class="cb-area">
    <aside class="cb-nav">
      <div class="cb-modes" data-cb-modes><button type="button" data-cb-mode="book">按规则书</button><button type="button" data-cb-mode="type">按类型</button></div>
      <div class="cb-sections" data-cb-sections></div>
      <div class="cb-person" data-cb-person></div>
    </aside>
    <main class="cb-main">
      <div class="cb-path">
        ${control('left','后退','data-cb-back')}${control('right','前进','data-cb-forward')}<i></i>
        <nav class="cb-crumbs" aria-label="当前位置" data-cb-breadcrumb></nav>
        <label class="cb-find">${icon('search',17)}<input type="search" aria-label="搜索整个合集库" data-cb-search maxlength="180" placeholder="搜索整个合集库" autocomplete="off"><kbd>/</kbd></label>
      </div>
      <div class="cb-heading">
        <h1 data-cb-title></h1><small data-cb-sub></small>
        <button type="button" class="cb-scope-link" data-cb-source-cards hidden></button>
        <button type="button" class="cb-scope-link" data-cb-all-folders hidden></button>
        <div class="cb-flex"></div>
        <label class="cb-order">${icon('order',17)}<span data-cb-sort-label>默认排序</span>${icon('chevron-down',14)}
          <select data-cb-sort aria-label="排序"><option value="">默认排序</option><option value="az">名称升序</option><option value="za">名称降序</option><option value="level">按环位</option></select>
        </label>
        <i></i><div class="cb-modes cb-view">${control('grid','大图标','data-cb-view="grid"')}${control('list','列表','data-cb-view="list"')}</div>
      </div>
      <div class="cb-filters" data-cb-filters hidden>
        <div class="cb-filter-main" data-cb-filter-main data-cb-spell-levels></div>
        <div class="cb-more-filters" data-cb-filter-extra hidden></div>
        ${encounterFiltersHtml()}
      </div>
      <div class="cb-scroll" data-cb-list></div>
      <footer class="cb-pager" data-cb-pager hidden>
        <span data-cb-count></span><small data-cb-tip></small><div class="cb-flex"></div>
        <span data-cb-pager-label></span>${control('prev','上一页','data-cb-prev')}${control('chevron-right','下一页','data-cb-next')}
      </footer>
    </main>
    <aside class="cb-details" data-cb-side hidden>
      <header><b>条目详情</b><div class="cb-flex"></div>${control('star','收藏','data-cb-save')}${control('x','收起详情','data-cb-dismiss')}</header>
      <div class="cb-info" data-cb-detail></div>
      <div data-encounter-panel hidden></div>
      <div class="cb-actions" data-cb-actions hidden>
        <button type="button" class="rpg-cb-btn primary" data-cb-grant>添加到角色</button>
        <button type="button" class="rpg-cb-btn" data-cb-cast-now hidden>直接施放</button>
        <button type="button" class="rpg-cb-btn" data-cb-import-world hidden>导入当前世界</button>
        <button type="button" class="rpg-cb-btn" data-cb-place hidden>导入并放置</button>
        <button type="button" class="rpg-cb-btn primary" data-encounter-add hidden>加入遭遇</button>
        <button type="button" class="rpg-cb-btn" data-cb-copy-json>复制 JSON</button>
      </div>
    </aside>
  </div>
  <div class="cb-status" role="status" aria-live="polite" data-cb-status hidden></div>
  <input type="file" data-cb-file accept=".json,application/json" hidden>`;
}

export function navigation({path, books, allFolders, ruleset, expanded, extra, collapsed, hasCards}) {
  const { scope,mode,book,folder,pack } = path;
  const nav = (name,glyph,attrs,active=false,tag='')=>`<button type="button" class="cb-navrow" ${attrs} aria-pressed="${active}">
    ${icon(glyph)}<span>${esc(name)}</span>${tag?`<em>${esc(tag)}</em>`:''}</button>`;
  const isType=mode==='type', home=!scope&&!pack;
  const shelf = [...books.entries()];
  const zone = (id,name)=>`<div class="cb-break"></div><button type="button" class="cb-zone" data-cb-section="${id}" aria-expanded="${!collapsed.has(id)}">${name}${icon('chevron-down',15)}</button>`;
  const bookRow = ([id,name])=>nav(name,home&&book===id?'book-open':'book',`data-cb-book="${esc(id)}"`,home&&book===id,/^[A-Z0-9]{1,4}$/.test(id)&&id!==name&&id!=='BEST'?id:'');
  const typeRow = t=>nav(t.label,t.icon,`data-cb-category="${esc(t.id)}"`,home&&folder===t.id);
  const first = isType ? 4 : 5;
  const choices = isType ? allFolders : shelf;
  const current = choices.slice(first).find(t=>isType?t.id===folder:t[0]===book);
  const visible = expanded ? choices : choices.slice(0,first);
  if (!expanded && current) visible.push(current);
  return nav('最近查看','clock','data-cb-scope="recent"',scope==='recent')+
    nav('我的收藏','star','data-cb-scope="favorites"',scope==='favorites')+
    zone('primary',isType?'资源分类':'规则书')+
    `<div data-cb-categories ${collapsed.has('primary')?'hidden':''}>
    ${isType?nav('全部类型','grid','data-cb-category="all"',!folder&&home):''}
    ${visible.map(isType?typeRow:bookRow).join('')}
    ${choices.length>first+(current?1:0) ? `<button type="button" class="cb-expand" data-cb-more-books aria-expanded="${expanded}">${icon(expanded?'chevron-up':'chevron-down',14)} ${expanded?'收起':`更多${isType?'类型':'书目'} · ${choices.length-visible.length}`}</button>`:''}</div>`+
    zone('secondary','其他来源')+`<div ${collapsed.has('secondary')?'hidden':''}>
    ${nav('世界共享','globe','data-cb-scope="world"',scope==='world')}
    ${nav('我的创作','creation','data-cb-scope="user"',scope==='user' || !!pack)}
    ${hasCards?nav(ruleset.ui?.layout?.aliases?.cards || '规则卡','scroll','data-cb-cards'):''}
    ${extra||''}</div>`;
}

export function breadcrumbs(trail) {
  return trail.map(([label,id],i)=>(i?icon('chevron-right',15):'')+
    (i===trail.length-1?`<b title="${esc(label)}">${esc(label)}</b>`:`<button type="button" title="${esc(label)}" data-cb-trail="${esc(id)}">${esc(label)}</button>`)).join('');
}

export function folderView(list,view,sort) {
  if (sort) list.sort((a,b)=>a.label.localeCompare(b.label,'zh-Hans-CN')*(sort==='za'?-1:1));
  return `<div class="cb-folders cb-${view}">${list.map(t=>`<button type="button" data-cb-folder="${esc(t.id)}" data-cb-category="${esc(t.id)}" class="cb-folder" title="${esc(t.label)} · ${t.count} 项">
     ${folderShape(t.tone,t.icon)}<b>${esc(t.label)}</b><small>${esc(view==='list'?t.description:t.sub)}</small><em>${t.count} 项</em>${icon('chevron-right',17)}</button>`).join('')}</div>`;
}

function hasCustomIcon(row,ruleset) {
  if (row.icon && (row.source==='user' || row.source==='world' || row.source==='local' ||
      /^(?:pack:|resource:|builtin:)/.test(row.icon) || ruleIconUrl(ruleset,row.icon))) return true;
  const active=getGlobalActiveIconPackIndex();
  return !!active?.orderedPacks?.length && resolveIconSpec(row,active).source==='pack';
}

// Persist only the resource key for new copies. An older save or an item
// with a player's icon is left alone. Canonical card grants keep their data.
export function copyLibraryItem(row,ruleset) {
  const item=structuredClone(row.item);
  const ref='icon.'+row.category+'.'+row.id;
  if (['builtin','ruleset'].includes(row.source) && (!item.icon || /^sem:/.test(item.icon)) &&
      !hasCustomIcon(row,ruleset) && ruleIconUrl(ruleset,ref)) item.icon='resource:'+ref;
  return item;
}

// Variants keep the class crest. Assign a distinct mark per crest using
// the rule package's stable keys, independent of filters and page order.
const crestMarks = new WeakMap();
function variantMark(resources,ref) {
  if (!crestMarks.has(resources)) {
    const marks=new Map(), counts=new Map();
    for (const key of Object.keys(resources).filter(k=>k.startsWith('icon.archetypes.')).sort()) {
      const file=resources[key], next=(counts.get(file)||0)+1;
      counts.set(file,next);
      marks.set(key,String(next).padStart(2,'0'));
    }
    crestMarks.set(resources,marks);
  }
  return crestMarks.get(resources).get(ref);
}

export function artwork(row,ruleset,size,seal=false) {
  const ref = 'icon.'+row.category+'.'+row.id;
  const custom = hasCustomIcon(row,ruleset);
  const url = !custom && ruleIconUrl(ruleset,ref);
  if (url) {
    const variant=row.category==='archetypes';
    const crest=row.category==='classes'||variant;
    const edge=crest && seal ? 66 : size;
    const image=`<img class="cb-art${crest?' cb-emblem':''}" loading="lazy" decoding="async" draggable="false" width="${edge}" height="${edge}" alt="" src="${esc(url)}">`;
    if (!variant) return image;
    const mark=variantMark(ruleset.metadata.resources,ref);
    return `<span class="cb-variant" style="position:relative;display:inline-flex;flex:none" title="同职业变体编号 ${mark}">${image}<b aria-hidden="true" style="position:absolute;right:0;bottom:0;background:#163f39;color:#ffe9af;border:1px solid #edce88;border-radius:4px;font:700 ${Math.max(10,Math.round(edge*.26))}px/1.1 system-ui;padding:0 2px">${mark}</b></span>`;
  }
  return renderIconBadge({ ...row, category:row.category },{size,ruleset});
}

const shortName = row=>row.category==='spells'?row.name.replace(/[（(]\d+环[）)]$/,''):row.name;
function subtitle(row, path, ruleset, state, recent) {
  if (row.hitDie) return '生命骰 '+row.hitDie;
  if (row.folder==='spells') {
    const filtered=path.filters.spellClass || path.filters.level;
    const levels=filtered ? [levelOf(row,path.filters)] : state.ranks?.length ? state.ranks : Object.values(row.spellLevels||{});
    const ranks=[...new Set(levels.filter(Number.isInteger))].sort((a,b)=>a-b);
    if (!ranks.length && row.spellLevel!=null) ranks.push(row.spellLevel);
    const rank=ranks.length?ranks.join(' / ')+' 环':'';
    return (recent?['法术',rank]:[rank||'法术',row.school?.split(/[\s[【]/)[0]]).filter(Boolean).join(' · ');
  }
  if (row.category==='monsters' && row.cr) return 'CR '+row.cr+' · '+(row.creatureType||'怪物');
  if (row.category==='skills' && row.item?.ability) return `${folderSpec(row.folder,ruleset).label} · ${row.item.ability.toUpperCase()}`;
  const category=folderSpec(row.folder,ruleset).label;
  return recent && row.groups?.[0] ? category+' · '+row.groups[0] : row.groups?.[0] || category;
}

export function renderRows(rows,{ruleset, path, state, selectedKey, favorites, canDrop, view}, recent=false) {
  const list = !recent && view==='list', spells=path.folder==='spells';
  const head = list ? `<div class="cb-columns cb-labels"><span>${spells?'法术名称':'条目名称'}</span>
    ${spells?'<span>学派</span><span>标签</span><span>豁免</span>':'<span>类别</span><span>分类</span><span>来源</span>'}
    <span>角色状态</span><span></span></div>`:'';
  const result=rows.map(row=>{
    const art=artwork(row,ruleset,recent?52:list?40:56,!list&&!recent);
    const drag=canDrop(row), active=selectedKey===row.key;
    const label=state(row);
    const spellSchool=row.school?.split(/[\s[【]/)[0];
    const values=spells?[spellSchool,row.elements?.join('、')||modeNames[row.spellMode],row.save]:
      [folderSpec(row.folder,ruleset).label,row.groups?.[0]||row.hitDie,row.book||row.packName];
    const name=shortName(row);
    const rowsub=subtitle(row,path,ruleset,label,recent);
    const metadata = list?values.map(t=>`<span title="${esc(t)}">${esc(t||'—')}</span>`).join(''):'';
    const star=favorites.includes(row.key);
    return `<div class="cb-entry ${list?'cb-columns':''}${active?' active':''}" data-cb-key="${esc(row.key)}" draggable="${drag}">
      <button type="button" class="cb-entry-name${active?' active':''}" data-cb-item-id="${esc(row.id)}" data-cb-item-pack="${esc(row.packId)}" title="${esc(row.name+' · '+row.packName)}">
        ${drag?icon('grip',16):'<i></i>'}${art}<span><b>${esc(name)}</b><small>${esc(rowsub)}</small></span>
      </button>${metadata}${list?`<span><small class="cb-state${label.held?' is-known':''}">${label.held?icon('check',13):''}${esc(label.label||'—')}</small></span>`:''}
      ${control('star',star?'取消收藏':'收藏',`data-cb-favorite aria-pressed="${star}"`,'','cb-star')}
    </div>`;
  }).join('');
  return `<div class="cb-entries ${recent?'cb-recent':list?'cb-list':'cb-grid'}${spells?' cb-spells':''}">${head}${result}</div>`;
}

export function recentView(rows, context) {
  return `<section class="cb-recent-area"><header>${icon('history')}<b>最近查看</b>
    <button type="button" data-cb-scope="recent">查看全部 ${icon('chevron-right',15)}</button></header>
    ${rows.length?renderRows(rows,context,true):'<p>打开条目后，最近查看的内容会显示在这里。</p>'}</section>`;
}

export function filterChoice(key, caption, values, selected, glyph) {
  const choices=[['',caption],...values.map(t=>Array.isArray(t)?t:[String(t),String(t)])];
  const value=choices.find(t=>t[0]===selected)?.[1]||caption;
  return `<label class="cb-select">${glyph?icon(glyph,16):''}<span>${esc(value)}</span>${icon('chevron-down',13)}
    <select data-cb-filter="${key}" aria-label="${esc(caption)}">${choices.map(([id,s])=>`<option value="${esc(id)}" ${id===selected?'selected':''}>${esc(s)}</option>`).join('')}</select></label>`;
}
