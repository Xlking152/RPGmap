import { readRuntimeState } from '../engine/state-access.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { escapeHtml } from './html.js';
import { isCardSource } from './cards/inputs.js';
import { captureCardContext } from './cards/context.js';
import { renderUiIcon } from './icons.js';
import { COMPENDIUM_PACK_CATEGORIES, exportCompendiumPackJson, parseCompendiumPackJson } from '../content/exchange-format.js';
import { allowsActionUi } from '../actions/ui/io.js';
import { openCastDialog } from '../actions/ui/cast-dialog.js';
import { resolveActiveDistanceUnit } from '../measurement/units.js';
import { createActorFromCompendium } from '../entities/model.js';
import { mountEncounterEditor } from './encounter-editor.js';
import { libraryDirectory, resourceKey, bookNames, folders, folderSpec, initialPath, selectRows } from './compendium/directory.js';
import { shell, navigation, breadcrumbs, folderView, renderRows, recentView, copyLibraryItem } from './compendium/view.js';
import { isGm, recipient, personView, accepts, rowState, previewTransfer } from './compendium/transfer.js';
import { facets, renderFilters } from './compendium/filters.js';
import { floatingLibrary } from './compendium/floating.js';
import { renderItemDetailsHtml } from './compendium/details.js';
import { iconCaptions, relatedIcons } from './compendium/icon-captions.js';
import { preferences, toggleFavorite } from './compendium/preferences.js';
import './compendium/window.css';

async function copyTextToClipboard(documentNode, windowNode, text) {
  if (windowNode?.navigator?.clipboard?.writeText) {
    await windowNode.navigator.clipboard.writeText(text);
    return true;
  }
  const area = documentNode.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  documentNode.body?.append(area);
  area.focus();
  area.select();
  const ok = documentNode.execCommand?.('copy') === true;
  area.remove();
  return ok;
}

function downloadJson(documentNode, windowNode, filename, data) {
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = windowNode.URL?.createObjectURL?.(blob);
  if (!url) return false;
  const link = documentNode.createElement('a');
  link.href = url;
  link.download = filename;
  documentNode.body?.append(link);
  link.click();
  link.remove();
  windowNode.setTimeout?.(() => windowNode.URL?.revokeObjectURL?.(url), 1000);
  return true;
}

const controllersByDocument = new WeakMap();
const scopes = { recent:'最近查看', favorites:'我的收藏', world:'世界共享', user:'我的创作' };
const emptyText = { recent:'打开条目后，可以在这里找回最近查看的内容。', favorites:'点击条目上的星标，把常用资源放在这里。',
  world:'当前世界尚无共享动作。打开动作或法术，选择「导入当前世界」。', user:'这里收录你可以访问的外置合集包。' };


export function createCompendiumBrowser(api) {
  const documentNode=api.map.getContainer().ownerDocument;
  const windowNode=documentNode.defaultView;
  const { ruleset }=api;
  const {prefs,save}=preferences(api);
  const abort=new AbortController();
  const valid=captureCardContext(api);
  const current=(value=api)=>value===api && !abort.signal.aborted && valid();
  const active=()=>current() && !root.hidden;
  const gm=isGm(api);
  const root=documentNode.createElement('section');
  root.className='rpg-cb-window cb-library';
  root.tabIndex=-1;
  root.dataset.compendiumBrowser='true';
  root.setAttribute('role','dialog');
  root.setAttribute('aria-label','合集库');
  root.hidden=true;
  root.innerHTML=shell(ruleset,gm);
  const shade=documentNode.createElement('div');
  shade.className='cb-shade';
  shade.setAttribute('aria-hidden','true');
  documentNode.body.append(root,shade);

  const find=s=>root.querySelector(s);
  const list=find('[data-cb-list]'), search=find('[data-cb-search]');
  const menu=find('[data-cb-menu]'), packSelect=find('[data-cb-pack]');
  let scrolled=false, lastNav='';
  list.addEventListener('scroll',()=>{ scrolled=list.scrollTop>0; },{passive:true});
  const file=find('[data-cb-file]'), side=find('[data-cb-side]'), detail=find('[data-cb-detail]');
  const castNowBtn=find('[data-cb-cast-now]');
  let packs=[], rows=[], books=new Map(), byKey=new Map(), allFolders=[];
  let path=null, targetRef='', selectedKey='', activeDetail=null, preview=null;
  let directoryReady=false, expanded=false, extra=false, offline=false;
  const facetOptions=new Map();
  let timer, statusTimer, generation=0, queryId=0, detailId=0, previewId=0, frame;
  let hits=null, searchAbort=null, lastFocus=null, worldActions, searchCaptions;
  const back=[], forward=[], collapsed=new Set();
  const target=()=>recipient(api,targetRef);
  const encounter=mountEncounterEditor({api,root,getRecord:()=>activeDetail,isGm:()=>isGm(api),setStatus});
  const floating=floatingLibrary({api,root,signal:abort.signal,lookup:key=>byKey.get(key),transfer,status:setStatus});
  const rulesetId=encodeURIComponent(ruleset.id);
  const queryString='rulesetId='+rulesetId+(ruleset.ui?.layout?'&userOnly=1':'');
  const libraryURL='/api/compendiums?view=library&'+queryString;

  async function request(url,options={}) {
    if (!current()) throw Error('当前世界或身份已变化，请重新打开合集库');
    const init={ cache:'no-store',signal:abort.signal,...options };
    const result=readConnectionState(api)?.connected && api.multiplayer?.fetchCompendium
      ? await api.multiplayer.fetchCompendium(url,init) : await windowNode.fetch(url,init);
    const data=await result.json().catch(()=>null);
    if (!result.ok || !data || data.ok===false) throw Error(data?.message || data?.error || '读取失败 · '+result.status);
    if (!current()) throw Error('当前世界或身份已变化');
    return data;
  }
  function setStatus(text) {
    if (!active()) return;
    const toast=find('[data-cb-status]');
    toast.textContent=text;
    toast.hidden=!text;
    windowNode.clearTimeout(statusTimer);
    statusTimer=windowNode.setTimeout(()=>{ toast.hidden=true; },3900);
  }
  function report(err) { if (err.name!=='AbortError') setStatus(err.message||String(err)); }
  function setMenu(visible) {
    menu.hidden=!visible;
    find('[data-cb-menu-toggle]').setAttribute('aria-expanded',String(visible));
  }
  function dismiss() {
    detailId++;
    side.hidden=true;
    selectedKey='';
    activeDetail=null;
    detail.textContent='';
    find('[data-cb-actions]').hidden=true;
    for (const b of list.querySelectorAll('.active')) b.classList.remove('active');
  }
  function cancelSearch() {
    queryId++;
    windowNode.clearTimeout(timer);
    searchAbort?.abort();
    searchAbort=null;
    hits=null;
  }
  function reindex(world) {
    worldActions=world.actions;
    facetOptions.clear();
    rows=libraryDirectory(ruleset,packs,world);
    byKey=new Map(rows.map(row=>[row.key,row]));
    books=bookNames(rows,ruleset);
    const all=selectRows(rows,{...initialPath(ruleset,books),mode:'type'});
    allFolders=folders(all,ruleset,true);
    packSelect.innerHTML='<option value="">选择资料包…</option>'+packs.map(p=>`<option value="${escapeHtml(p.packId)}">${escapeHtml(p.name)} · ${p.count}</option>`).join('');
  }
  function resetPath(filter) {
    back.length=forward.length=0;
    path=initialPath(ruleset,books,filter);
    search.value=path.q;
    dismiss();
  }
  async function load(filter,imported='') {
    const id=++generation;
    cancelSearch();
    dismiss();
    if (!directoryReady) list.innerHTML='<div class="cb-empty">正在读取合集目录…</div>';
    root.setAttribute('aria-busy','true');
    try {
      const data=await request(libraryURL);
      if (id!==generation || !active()) return;
      if (!Array.isArray(data.directory)) throw Error('目录不可用');
      packs=data.directory;
      offline=false;
    } catch (err) {
      if (id!==generation || !active()) return;
      packs=[];
      offline=true;
      setStatus('暂时只显示当前规则和世界资源，可在右上角重新读取。'+err.message);
    }
    root.removeAttribute('aria-busy');
    reindex(readRuntimeState(api).preferences?.worldV2 || api.world.get());
    directoryReady=true;
    const typed=search.value;
    if (!path || filter || (path.pack && !packs.some(p=>p.packId===path.pack)) || !books.has(path.book)) resetPath(filter);
    if (!filter && typed) search.value=typed;
    if (imported) return go({pack:imported});
    if (search.value!==path.q) path={...path,q:search.value,page:0};
    paint(true);
    if (path.q.trim()) refine();
  }
  function refine() {
    cancelSearch();
    const id=queryId;
    const q=path.q.trim();
    if (!q) return;
    timer=windowNode.setTimeout(async()=>{
      searchAbort=new AbortController();
      try {
        const [data,captions]=await Promise.all([
          offline ? null : request(libraryURL+'&q='+encodeURIComponent(q),{signal:searchAbort.signal}),
          iconCaptions(ruleset),
        ]);
        if (id!==queryId || !active()) return;
        searchCaptions=captions;
        hits=new Set(data?.directory.flatMap(p=>p.ids.map(id=>resourceKey({...p,id}))));
        paint();
      } catch(err) {
        if (id===queryId && active()) setStatus('全文检索暂时不可用，已保留名称和分类匹配。');
      }
    },160);
  }
  function navigate(next) {
    const same=path.q===next.q;
    if (!same) cancelSearch();
    path=next;
    extra=!!(path.filters.book||path.filters.element||path.filters.spellMode);
    search.value=path.q;
    root.classList.remove('show-nav');
    setMenu(false);
    dismiss();
    paint(true);
    if (!same) refine();
  }
  function go(destination) {
    const base={...initialPath(ruleset,books),book:path.book,mode:path.mode};
    back.push(path);
    if (back.length>60) back.shift();
    forward.length=0;
    navigate({...base,...destination});
  }
  function travel(from,to) {
    if (!from.length) return;
    to.push(path);
    navigate(from.pop());
  }
  function change(values,keep=false) {
    path={...path,page:0,...values};
    if (!keep) dismiss();
    paint(true);
  }

  function paintNav() {
    const {mode,scope,book,folder,pack,q}=path;
    const currentPack=packs.find(p=>p.packId===pack);
    packSelect.value=pack;
    find('[data-cb-delete-pack]').hidden=!(gm && currentPack?.source==='user');
    find('[data-cb-back]').disabled=!back.length;
    find('[data-cb-forward]').disabled=!forward.length;
    const nav=find('[data-cb-sections]');
    const html=navigation({path,books,allFolders,ruleset,expanded,collapsed,hasCards:!!ruleset.actor?.cardLibrary});
    if (html!==lastNav) {
      nav.innerHTML=html;
      lastNav=html;
    }
    for (const b of root.querySelectorAll('[data-cb-mode]')) b.setAttribute('aria-pressed',String(b.dataset.cbMode===mode));
    for (const b of root.querySelectorAll('[data-cb-view]')) b.setAttribute('aria-pressed',String(b.dataset.cbView===prefs.view));
    const scopedCards=find('[data-cb-source-cards]');
    scopedCards.hidden=!ruleset.actor?.cardLibrary || !['user','world'].includes(scope);
    if (!scopedCards.hidden) {
      const label=scope==='user'?'合集规则卡':'共享规则卡';
      scopedCards.title=label;
      scopedCards.setAttribute('aria-label',label);
      scopedCards.innerHTML=renderUiIcon('scroll',{size:17})+'<span>'+label+'</span>';
    }
    const trail=[['合集库','home']];
    let title='', sub='';
    if (scope || pack) {
      title=currentPack?.name || scopes[scope] || '资料包';
      trail.push([title,'scope']);
    } else if (mode==='book' && !q.trim()) {
      title=books.get(book)||'规则书';
      sub=book!=='RULES' && book!==title?book:'';
      trail.push(['规则书','books'],[title,'book']);
    } else {
      title='按类型浏览';
      sub='所有来源';
      trail.push(['资源类型','types']);
      if (!folder && !q.trim()) trail.push(['全部类型','all']);
    }
    if (folder) {
      sub=mode==='book' && !q.trim()?[title,sub].filter(Boolean).join(' · '):'所有来源';
      title=folderSpec(folder,ruleset).label;
      trail.push([title,'folder']);
      if (folder==='classes' && mode==='book' && !q.trim() && book==='CRB') title='核心职业';
    }
    if (q.trim()) {
      sub=[scope?scopes[scope]:'',folder?title:'',currentPack?.name].filter(Boolean).join(' · ')||'所有来源';
      title='搜索结果';
      trail.push(['搜索结果','query']);
    }
    if (offline) sub='本地资源';
    find('[data-cb-breadcrumb]').innerHTML=breadcrumbs(trail);
    find('[data-cb-title]').textContent=title;
    find('[data-cb-sub]').textContent=sub;
    const where=folder ? folderSpec(folder,ruleset).label : scope?scopes[scope]:pack?'此资料包':'整个合集库';
    search.placeholder='搜索'+where;
    search.setAttribute('aria-label',search.placeholder);
  }
  function optionsForFolder() {
    if (!path.folder) return {};
    const mode=path.q.trim()?'type':path.mode;
    const key=JSON.stringify([mode,path.book,path.folder]);
    if (!facetOptions.has(key)) {
      const candidates=selectRows(rows,{...path,filters:{},q:'',mode,sort:''});
      facetOptions.set(key,facets(candidates,path.folder));
    }
    return facetOptions.get(key);
  }
  function paint(reset=false) {
    if (!path || !active()) return;
    const ctx=target(), {recent,favorites,view}=prefs;
    const {scope,folder,pack,q,filters,sort}=path;
    const state=row=>rowState(row,ctx,ruleset,filters);
    const canDrop=row=>accepts(row,ruleset);
    const common={favorites,recent,state,hits,captions:searchCaptions};
    const context={ruleset,path,state,selectedKey,favorites,canDrop,view};
    const result=selectRows(rows,path,common);
    const home=!scope && !folder && !pack && !q.trim();
    if (reset && scrolled) list.scrollTop=0;
    paintNav();
    find('[data-cb-person]').innerHTML=personView(api,targetRef,ctx);
    const order=find('[data-cb-sort]');
    order.querySelector('[value=level]').hidden=folder!=='spells';
    order.value=sort;
    find('[data-cb-sort-label]').textContent=order.selectedOptions[0].textContent;
    const options=optionsForFolder();
    renderFilters(root,{path,options,extra,ruleset,target:ctx});
    const pager=find('[data-cb-pager]');
    pager.hidden=home;
    const recentRows=recent.map(key=>byKey.get(key)).filter(Boolean).slice(0,3);
    const all=find('[data-cb-all-folders]');
    all.hidden=true;
    if (home) {
      const groups=folders(result,ruleset,path.mode==='type');
      const compact=view==='grid' && !sort && groups.length>8;
      if (compact) {
        all.hidden=false;
        all.setAttribute('aria-expanded',String(!!path.expandedFolders));
        all.innerHTML=(path.expandedFolders?'收起':'全部 '+groups.length+' 类')+
          renderUiIcon(path.expandedFolders?'chevron-up':'chevron-down',{size:15});
      }
      const visible=compact && !path.expandedFolders ? groups.slice(0,8) : groups;
      list.innerHTML=folderView(visible,view,sort)+recentView(recentRows,context);
    } else {
      const size=view==='list'?8:12;
      const pages=Math.max(1,Math.ceil(result.length/size));
      path.page=Math.min(pages-1,Math.max(0,path.page));
      const offset=path.page*size;
      const page=result.slice(offset,offset+size);
      if (page.length) list.innerHTML=renderRows(page,context);
      else {
        const text=!q.trim() && !Object.values(filters).some(Boolean) && emptyText[scope] || '没有符合条件的条目。';
        const global=q.trim() && (folder||scope||pack);
        list.innerHTML=`<div class="cb-empty">${renderUiIcon('search',{size:32})}<p>${escapeHtml(text)}</p>
          ${global?'<button type="button" class="rpg-cb-btn" data-cb-global>在整个合集库搜索</button>':''}
          ${q.trim()||Object.values(filters).some(Boolean)?'<button type="button" class="rpg-cb-btn" data-cb-clear>清除搜索与筛选</button>':''}</div>`;
      }
      if (folder==='classes' && !q.trim()) find('[data-cb-sub]').textContent=result.length+' 个职业';
      find('[data-cb-count]').textContent='共 '+result.length+' 条';
      find('[data-cb-tip]').textContent=folder==='classes'||folder==='archetypes'?'拖到角色卡可进入升级预览':page.some(canDrop)?'拖到角色卡或点击条目预览':'';
      find('[data-cb-pager-label]').textContent=(path.page+1)+' / '+pages;
      find('[data-cb-prev]').disabled=path.page<=0;
      find('[data-cb-next]').disabled=path.page>=pages-1;
    }
    if (selectedKey && !(home?recentRows:result).some(r=>r.key===selectedKey)) dismiss();
    if (activeDetail) actionButtons(ctx);
  }
  function favorite(key) {
    setStatus(toggleFavorite(api,key)?'已加入我的收藏':'已取消收藏');
  }
  function remember(row) {
    prefs.recent=[row.key,...prefs.recent.filter(k=>k!==row.key)].slice(0,36);
    save();
  }
  async function readItem(row) {
    if (row.item) return row;
    const data=await request(`/api/compendiums/item/${encodeURIComponent(row.packId)}/${encodeURIComponent(row.id)}?${queryString}`);
    if (!data.item || data.id!==row.id || data.source!==row.source) throw Error('资料包有变动，请重新读取目录');
    return {...row,item:data.item,summary:data.summary};
  }
  function actionButtons(ctx) {
    const row=activeDetail;
    if (!row) return;
    const cat=row.category;
    const action=['spells','actions'].includes(cat);
    const actor=['actors','monsters'].includes(cat);
    const grant=find('[data-cb-grant]');
    const can=accepts(row,ruleset);
    const state=rowState(row,ctx,ruleset,path.filters);
    grant.hidden=!can;
    grant.disabled=cat==='skills' && !!state.held;
    const label=['classes','archetypes'].includes(cat)?'预览职业升级':cat==='skills'?(state.held?'已登记':'登记技能'):'添加到角色';
    grant.textContent=ctx?label:'选择接收角色';
    grant.title=ctx?`${label} · ${ctx.actor.name}`:'先选择角色或棋子';
    const star=find('[data-cb-save]');
    const saved=prefs.favorites.includes(row.key);
    star.setAttribute('aria-pressed',String(saved));
    star.title=saved?'取消收藏':'收藏';
    star.setAttribute('aria-label',star.title);
    const spell=action && api.actions?.quickSpell?.(row.item);
    const learned=ctx?.actor.system?.actions?.some(a=>a.id===row.item.id);
    castNowBtn.hidden=!action || !(gm || (spell && ctx?.token)) || !allowsActionUi(ruleset,row.item);
    castNowBtn.textContent=!spell?(cat==='actions'?'直接使用':'直接施放'):learned?'瞄准施放':
      gm || api.world.get().settings?.playerSheetEditMode==='direct'?'学习并瞄准':'申请学习';
    find('[data-cb-import-world]').hidden=!gm || row.source==='world' || !(actor || action);
    find('[data-cb-place]').hidden=!gm || !actor;
    find('[data-cb-actions]').hidden=false;
    encounter.render();
  }
  async function select(row) {
    dismiss();
    const id=detailId;
    selectedKey=row.key;
    side.hidden=false;
    detail.textContent='正在读取条目…';
    encounter.render();
    for (const entry of list.querySelectorAll('[data-cb-key]')) {
      if (entry.dataset.cbKey!==row.key) continue;
      entry.classList.add('active');
      entry.querySelector('[data-cb-item-id]').classList.add('active');
    }
    try {
      const record=await readItem(row);
      if (!active() || detailId!==id) return;
      activeDetail=record;
      remember(row);
      const spell=['actions','spells'].includes(row.category)?api.actions?.quickSpell?.(record.item):null;
      const canRead=ruleset.actor?.cardLibrary || ruleset.catalogue?.compendium || ruleset.ui?.layout;
      detail.innerHTML=renderItemDetailsHtml(record,{unit:resolveActiveDistanceUnit(api),spell,ruleset,
        supportsCards:!!canRead});
      detail.scrollTop=0;
      actionButtons(target());
      if (record.category && ruleset.metadata?.resources?.['icon.'+record.category+'.'+record.id]) {
        const captions=await iconCaptions(ruleset);
        if (active() && activeDetail===record) detail.insertAdjacentHTML('beforeend',relatedIcons(row,captions));
      }
    } catch(err) {
      if (active() && detailId===id) detail.textContent='读取条目失败，'+err.message;
    }
  }
  async function cardDetail() {
    const record=activeDetail;
    if (!record) return;
    const {openCardDetail}=await import('./cards/detail.js');
    if (!active() || activeDetail!==record) return;
    const ctx=target();
    openCardDetail(documentNode,{api,ruleset,actor:ctx?.actor,token:ctx?.token,collection:record.category,
      onGrant:ctx && accepts(record,ruleset) ? async current=>{
        if (!active()) await open();
        if (active()) return transfer(record,current);
      } : null, record,
      onSheet:current=>active()?floating.dock(current,record.folder):current.token?
        api.entities.openToken(current.token.id):api.entities.openActor(current.actorId),
      item:record.item,source:record.packName||record.packId,unit:resolveActiveDistanceUnit(api),
      worldSettings:readRuntimeState(api).preferences?.worldV2?.settings});
  }
  async function transfer(row,ctx,after) {
    if (!ctx) {
      root.classList.add('show-nav');
      find('[data-cb-target]')?.focus();
      setStatus('请先选择可控制的角色或棋子');
      return;
    }
    if (preview?.open) return;
    const attempt=++previewId;
    const fresh=()=>attempt===previewId && active();
    try {
      const record=await readItem(row);
      if (!fresh()) return;
      remember(record);
      preview=await previewTransfer({api,root,row:record,target:ctx,current:fresh,done:(message,applied)=>{
        paint();
        setStatus(message);
        if (applied) after?.();
      }});
    } catch(err) { if (fresh()) report(err); }
  }

  async function createNew() {
    if (!gm) return;
    if (ruleset.actor?.cardLibrary) {
      const cards=await openCards(api,documentNode,null,target);
      if (active()) cards?.querySelector('[data-rc=studio]')?.click();
      return;
    }
    const {openActionEditorModal}=await import('../actions/ui/editor-modal.js');
    if (!active()) return;
    const world=api.world.get(), worldActions=world.actions||[];
    openActionEditorModal({api,ruleset,documentNode,action:null,
      statusDefinitions:world.statusDefinitions||[],
      unit:resolveActiveDistanceUnit(api),isGm:true,isNew:true,existingIds:new Set(worldActions.map(a=>a.id)),
      onSave:async action=>{
        if (!current() || !isGm(api)) throw Error('当前世界或身份已变化');
        await api.world.performOperations([{type:'world.action.upsert',payload:{action}}],{source:'compendium-browser:new'});
        if (active()) go({scope:'world'});
      }});
  }
  async function importWorld(place=false) {
    const row=activeDetail;
    if (!row || !gm) return;
    if (['actions','spells'].includes(row.category)) {
      const existing=api.world.get().actions?.find(item=>item.id===row.id);
      if (existing && !windowNode.confirm(`世界共享已有「${existing.name}」，替换为「${row.name}」？`)) return;
      await api.world.performOperations([{type:'world.action.upsert',payload:{action:copyLibraryItem(row,ruleset)}}],{source:'compendium-browser:world-action-import'});
      setStatus(`已将「${row.name}」加入世界共享`);
    } else if (['actors','monsters'].includes(row.category)) {
      const templates=ruleset.actor?.templates;
      const actor=row.source==='ruleset' && templates?.createFromPreset
        ? templates.createFromPreset(row.id)
        : createActorFromCompendium(row.item,{ruleset,type:row.category==='actors'?'pc':'monster',
            source:row.source,category:row.category});
      await api.world.performOperations([{type:'actor.upsert',payload:{actor}}],{source:'compendium-browser:world-actor-import'});
      if (!active()) return;
      if (place) { close(); api.entities.placeActor(actor.id); }
      else setStatus(`已将「${row.name}」导入世界角色列表`);
    }
  }
  async function cast() {
    const row=activeDetail;
    if (!row || castNowBtn.hidden || !allowsActionUi(ruleset,row.item)) return;
    const ctx=target();
    if (!ctx?.token) return setStatus('请先选择一个可控制的施法者棋子');
    const spell=api.actions?.quickSpell?.(row.item);
    const action=structuredClone(row.item);
    const args={action,casterTokenId:ctx.token.id,casterActorId:ctx.actor.id};
    if (spell) {
      const aim=()=>{
        if (active() && recipient(api,ctx.ref)?.actorId===ctx.actorId && api.actions.beginCast(args)) close();
      };
      if (ctx.actor.system?.actions?.some(a=>a.id===action.id)) aim();
      else await transfer(row,ctx,aim);
    } else if (gm) {
      openCastDialog({api,documentNode,action,casterActor:ctx.actor,casterToken:ctx.token,
        selectedTargetIds:api.selection?.getSelectedTokenIds?.()||[],ruleset,worldSettings:api.world.get().settings,
        isGm:true,bypassIfPreferred:true,
        onAim:options=>{ if (active()) { close(); api.actions?.beginCast?.({...args,...options}); } },
        onCastNow:options=>{ if (active()) { close(); void api.actions?.castImmediate?.({...args,...options}); } },
      });
    }
  }
  async function exportPack() {
    const pack=packs.find(p=>p.packId===path.pack);
    const row=activeDetail;
    if (!pack && !row) return setStatus('请先选择一个资料包或打开条目详情');
    if ((pack || row).source==='local' && !windowNode.confirm('导出含本机规则书内容，可能包括个人译文。确认保存到本机？')) return;
    if (!pack && !COMPENDIUM_PACK_CATEGORIES.includes(row.category)) {
      const filename=(ruleset.id+'-'+row.id).replace(/[^\p{L}\p{N}._-]/gu,'_')+'.json';
      if (active() && downloadJson(documentNode,windowNode,filename,row.item)) setStatus(`已导出「${row.name}」的只读条目 JSON`);
      return;
    }
    const data=pack ? await request(`/api/compendiums/pack/${rulesetId}/${encodeURIComponent(pack.packId)}?${queryString}`) :
      exportCompendiumPackJson({rulesetId:ruleset.id,category:row.category,packId:ruleset.id+'-compendium-export',
        name:row.name,version:'1.0.0',items:[row.item]});
    if (active() && downloadJson(documentNode,windowNode,data.packId+'.json',data)) setStatus(`已导出「${data.name}」`);
  }
  async function deletePack() {
    const pack=packs.find(p=>p.packId===path.pack && p.source==='user');
    if (!pack || !gm || !windowNode.confirm(`确定删除外置合集包「${pack.name}」吗？内置包会保留。`)) return;
    await request(`/api/compendiums/${rulesetId}/${encodeURIComponent(pack.packId)}`,{method:'DELETE'});
    api.emit?.('compendium:packs-change',{source:root});
    await load();
    setStatus(`已删除外置合集包「${pack.name}」`);
  }
  async function importPack() {
    const input=file.files?.[0];
    file.value='';
    if (!gm || !input) return;
    if (input.size>8*1024*1024) throw Error('合集包体积超过 8 MB 上限');
    const text=await input.text();
    if (!active()) return;
    if (ruleset.actor?.cardLibrary && isCardSource(text)) return openCards(api,documentNode,text,target);
    const parsed=parseCompendiumPackJson(text,ruleset.id);
    if (!parsed.ok) throw Error('导入校验失败，'+parsed.error);
    if (packs.some(p=>p.packId===parsed.pack?.packId && p.source==='user') &&
        !windowNode.confirm('同编号的外置合集包已经存在，确定覆盖吗？')) return;
    const data=await request('/api/compendiums/import?rulesetId='+rulesetId,{
      method:'POST',headers:{'Content-Type':'application/json'},body:text,
    });
    api.emit?.('compendium:packs-change',{source:root});
    await load(null,data.pack?.packId);
    setStatus('已导入「'+(data.pack?.name || input.name)+'」');
  }
  async function copyJson() {
    const row=activeDetail;
    if (!row) return;
    const copied=await copyTextToClipboard(documentNode,windowNode,JSON.stringify(row.item,null,2));
    setStatus(copied?`已复制「${row.name}」的 JSON`:'无法访问剪贴板，请尝试导出条目');
  }

  const commands={
    cbClose:close, cbCenter:floating.center, cbPin:floating.pin,
    cbDock:()=>floating.dock(target(),path?.folder,true),
    cbSheet:()=>floating.dock(target(),path?.folder),
    cbNavToggle:()=>root.classList.toggle('show-nav'),
    cbMenuToggle:()=>setMenu(menu.hidden),
    cbImport:()=>{ if (gm) file.click(); }, cbNew:createNew, cbExport:exportPack, cbDeletePack:deletePack,
    cbRefresh:()=>load(), cbBack:()=>travel(back,forward), cbForward:()=>travel(forward,back),
    cbCards:()=>openCards(api,documentNode,null,target),
    cbSourceCards:()=>openCards(api,documentNode,null,target,path.scope==='world'?'world':'compendium'),
    cbSection:id=>{ if (!collapsed.delete(id)) collapsed.add(id); paintNav(); },
    cbMoreBooks:()=>{ expanded=!expanded; paintNav(); },
    cbAllFolders:()=>change({expandedFolders:!path.expandedFolders}),
    cbMode:mode=>{ expanded=false; go({mode}); },
    cbBook:book=>go({mode:'book',book}),
    cbCategory:id=>go({mode:'type',folder:id==='all'?'':id}),
    cbFolder:folder=>go({folder}),
    cbScope:scope=>go({scope}),
    cbTrail:id=>{
      if (id==='types' || id==='all') go({mode:'type'});
      else if (id==='scope') go({scope:path.scope,pack:path.pack});
      else if (id==='folder') go({folder:path.folder});
      else if (id==='home') go({mode:path.mode,book:initialPath(ruleset,books).book});
      else go({mode:'book'});
    },
    cbView:view=>{
      const offset=path.page*(prefs.view==='grid'?12:8);
      prefs.view=view;
      save();
      change({page:Math.floor(offset/(view==='grid'?12:8))});
    },
    cbMore:()=>{ extra=!extra; paint(); },
    cbReset:()=>{ extra=false; change({filters:{}}); },
    cbLearn:()=>change({filters:{...path.filters,learn:!path.filters.learn}}),
    cbGlobal:()=>go({mode:'type',q:path.q}),
    cbClear:()=>{ cancelSearch(); search.value=''; change({filters:{},q:''}); },
    cbPrev:()=>change({page:path.page-1}), cbNext:()=>change({page:path.page+1}),
    cbFavorite:(_,entry)=>favorite(entry.key),
    cbItemId:(_,entry)=>select(entry),
    cbSave:()=>{ if (selectedKey) favorite(selectedKey); },
    cbDismiss:()=>{ dismiss(); paint(); },
    cbGrant:()=>transfer(activeDetail,target()),
    cbCastNow:cast, cbCardDetail:cardDetail,
    cbImportWorld:()=>importWorld(), cbPlace:()=>importWorld(true), cbCopyJson:copyJson,
  };
  root.addEventListener('click',async e=>{
    const button=e.target.closest('button');
    if (!button || button.disabled || !active()) return;
    const key=Object.keys(button.dataset).find(k=>Object.hasOwn(commands,k));
    if (key!=='cbMenuToggle') setMenu(false);
    if (!key || (!path && !['cbClose','cbPin','cbCenter','cbRefresh','cbCards','cbMenuToggle','cbImport'].includes(key))) return;
    const entry=button.closest('[data-cb-key]');
    try { await commands[key](button.dataset[key],entry && byKey.get(entry.dataset.cbKey)); }
    catch(err) { report(err); }
  });
  root.addEventListener('change',async e=>{
    if (!active()) return;
    const node=e.target, value=node.value, field=node.dataset.cbFilter||node.dataset.encounterFilter;
    try {
      if (node===file) return await importPack();
      if (!path) return;
      if (node===packSelect) { setMenu(false); go({pack:value}); }
      if (node.matches('[data-cb-target]')) {
        targetRef=value;
        const ctx=target();
        if (floating.paired()) {
          if (ctx) await floating.dock(ctx,path.folder);
          else floating.undock();
        }
        root.classList.remove('show-nav');
        paint();
      }
      if (node.matches('[data-cb-sort]')) change({sort:value});
      if (field) change({filters:{...path.filters,[field]:value}});
    } catch(err) { report(err); }
  });
  function searchInput() {
    if (!path || search.value===path.q) return;
    // A harmless edit (e.g. the space before the next word) can be followed
    // by a click on the visible row. Do not detach that button under the mouse.
    if (search.value.trim()===path.q.trim()) {
      path={...path,q:search.value};
      refine();
      return;
    }
    if (!path.q && search.value) {
      back.push(path);
      forward.length=0;
    }
    cancelSearch();
    change({q:search.value},true);
    refine();
  }
  search.addEventListener('input',e=>{ if (!e.isComposing) searchInput(); });
  search.addEventListener('compositionend',searchInput);
  documentNode.addEventListener('pointerdown',e=>{
    if (!root.hidden && !menu.hidden && !e.target.closest('[data-cb-menu],[data-cb-menu-toggle]')) setMenu(false);
    if (!root.hidden && root.classList.contains('show-nav') && e.target.closest('.cb-main')) root.classList.remove('show-nav');
  },{signal:abort.signal});
  documentNode.addEventListener('keydown',e=>{
    if (root.hidden || e.defaultPrevented || e.isComposing || documentNode.querySelector('dialog:modal,.rpg-lu-backdrop')) return;
    const inside=root.contains(e.target);
    if (!inside && (api.actions?.isAiming?.() || e.target.closest?.('input,select,textarea,[contenteditable=true],.entity-sheet,dialog,[role=dialog],[data-keyboard-trap],.bd-active'))) return;
    if (e.key==='/' && !e.altKey && !e.ctrlKey && !e.metaKey && e.target!==search) {
      e.preventDefault();
      search.focus();
      search.select();
    } else if (e.key==='Escape') {
      if (!menu.hidden) setMenu(false);
      else if (root.classList.contains('show-nav')) root.classList.remove('show-nav');
      else if (!side.hidden) { dismiss(); paint(); }
      else if (search.value) { search.value=''; searchInput(); }
      else if (inside || !root.classList.contains('is-pinned')) close();
      else return;
      e.preventDefault();
    } else if (!inside) return;
    e.stopPropagation();
  },{capture:true,signal:abort.signal});

  function schedule() {
    if (!current()) { destroy(); return; }
    if (root.hidden || !path || frame) return;
    frame=windowNode.requestAnimationFrame(()=>{
      frame=null;
      if (!active()) return;
      const world=readRuntimeState(api).preferences?.worldV2||api.world.get();
      if (world.actions!==worldActions) {
        reindex(world);
        if (activeDetail?.source==='world') dismiss();
      }
      if (floating.paired() && target()?.ref!==floating.paired()) floating.undock();
      paint();
    });
  }
  async function open(filter) {
    if (!current()) return;
    if (filter?.targetRef && targetRef!==filter.targetRef) {
      floating.undock();
      targetRef=filter.targetRef;
    }
    if (root.hidden) lastFocus=documentNode.activeElement;
    root.hidden=false;
    root.classList.remove('is-behind');
    if (!root.style.left && !root.style.width) root.classList.remove('is-floating');
    floating.fit();
    const focus=()=>{ if (!root.contains(documentNode.activeElement)) root.focus({preventScroll:true}); };
    if (!directoryReady || offline) {
      focus();
      await load(filter);
    }
    else {
      if (filter) resetPath(filter);
      const world=readRuntimeState(api).preferences?.worldV2 || api.world.get();
      if (world.actions!==worldActions) reindex(world);
      paint(!!filter);
      focus();
      if (path.q.trim()) refine();
    }
  }
  function close() {
    const restoreFocus = root.contains(documentNode.activeElement);
    generation++;
    previewId++;
    preview?.close?.();
    cancelSearch();
    dismiss();
    setMenu(false);
    windowNode.clearTimeout(statusTimer);
    floating.hide();
    root.hidden=true;
    find('[data-cb-status]').hidden=true;
    if (lastFocus?.isConnected && restoreFocus) lastFocus.focus?.({preventScroll:true});
  }
  function destroy() {
    if (abort.signal.aborted) return;
    close();
    abort.abort();
    if (frame) windowNode.cancelAnimationFrame(frame);
    for (const off of cleanup) if (typeof off==='function') off();
    if (controllersByDocument.get(documentNode)?.element===root) controllersByDocument.delete(documentNode);
    encounter.destroy();
    shade.remove();
    root.remove();
  }
  const cleanup=[
    api.selection?.subscribe?.(schedule),
    api.on('app:destroy',destroy),
    api.on('compendium:favorite',()=>{ if (active()) paint(); }),
    api.on('compendium:packs-change',e=>{
      if (e.detail?.source===root) return;
      directoryReady=false;
      if (active()) void load().catch(report);
    }),
    ...['multiplayer:capabilities','state:import','state:commit','world:ready','document:create','document:update','document:delete'].map(event=>api.on(event,schedule)),
  ];
  async function locate(record) {
    const row=byKey.get(resourceKey(record));
    if (!row || !active()) return false;
    // Open the actual pack when a custom item has shadowed this ID.
    const destination={mode:'type',q:row.id,folder:row.folder};
    if (row.shadow || row.source==='user') destination.pack=row.packId;
    if (row.source==='world') destination.scope='world';
    go(destination);
    const position=selectRows(rows,path).findIndex(r=>r.key===row.key);
    if (position<0) return false;
    change({page:Math.floor(position/(prefs.view==='list'?8:12))});
    await select(row);
    if (activeDetail?.key===row.key) list.querySelector('.cb-entry.active')?.scrollIntoView({block:'nearest'});
    return true;
  }
  return {open,close,destroy,current,locate,element:root};
}

async function openCards(api, doc, input, target=()=>recipient(api), initialScope) {
  const { ruleset } = api;
  let disposed = false;
  const off = api.on?.('app:destroy', () => { disposed = true; });
  try {
    const { openRuleCardBrowser } = await import('./cards/browser.js');
    if (disposed || ruleset !== api.ruleset) return;
    return openRuleCardBrowser({ api, documentNode:doc, input, gm:() => isGm(api), target, initialScope });
  } finally { if (typeof off === 'function') off(); }
}

export async function openCompendiumBrowser(api, filter) {
  const mapElement = api.map.getContainer();
  const documentNode = mapElement.ownerDocument || document;
  let controller = controllersByDocument.get(documentNode);
  if (controller && !controller.current(api)) {
    controller.destroy();
    controller = null;
  }
  if (filter?.category === 'cards' && api.ruleset?.actor?.cardLibrary) return openCards(api,documentNode,filter.input);
  if (!controller) {
    controller = createCompendiumBrowser(api);
    controllersByDocument.set(documentNode, controller);
  }
  await controller.open(filter);
  return controller;
}
