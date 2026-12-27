import { escapeHtml as esc } from '../html.js';
import { cardDeclaration } from './controls.js';
import { renderIconBadge } from '../icon-badge.js';
import { readRuntimeState } from '../../engine/state-access.js';
import { readConnectionState } from '../../multiplayer/connection-state.js';
import { cardView, renderCardFace, modal, openCardDetail } from './detail.js';
import { button, select, opts, cardRequirements } from './inputs.js';
import { downloadCardPack } from './download.js';
import { catalogue, functions, scopes } from '../../rule-cards/catalogue.js';
import { categoryIndex } from '../../rule-cards/directories.js';
import { checkCard } from '../../rule-cards/data.js';
import { isLibraryPack } from '../../rule-cards/format.js';
import { settlementLabels } from '../../rule-cards/presentation.js';
import { expectation } from '../../rule-cards/transfer.js';
import { checkTransferDependencies, needsCardDependencies } from '../../rule-cards/dependencies.js';
import { openTransfer } from './review.js';
import { openCardJson, readCardBatch, reviewLegacy } from './exchange.js';
import { fullTextKeys, readDefinitions, selectionRequests } from './directory.js';
import { canPlayerLearn, captureCardContext, checkCardApproval } from './context.js';

const pageSize = 36;
export async function requestCards(api,doc,input,query = input ? null : {view:'directory'},signal) {
  if (readConnectionState(api)?.connected) return api.multiplayer.fetchRuleCards(input,query,signal);
  const suffix = query ? '?' + new URLSearchParams(query) : '';
  const res = await doc.defaultView.fetch('/api/compendiums/cards'+suffix,{
    cache:'no-store',redirect:'error',signal,...(input && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}),
  });
  const data = await res.json();
  checkCard(res.ok && data.ok,data.message || '无法加载规则卡');
  return data;
}

// The sheet editor can learn a single card without opening the catalogue.
// Recheck dependencies at confirmation on both paths, using only public
// sources. A local world can supply everything without a network read.
export async function checkLearning(api,doc,ruleset,packs) {
  const submitted = packs.filter(needsCardDependencies).map(pack=>({pack,visibility:'players'}));
  if (!submitted.length) return;
  const current = () => api && (readRuntimeState(api).preferences?.worldV2 || api.world?.get?.());
  const sameContext = api && captureCardContext(api);
  const initial = current();
  const local = new Map((initial?.ruleCardPacks || []).map(p=>[p.packId,p.revision]));
  let records = [];
  if (api && submitted.some(({pack})=>pack.compatibility.extensions?.some(dep=>local.get(dep.packId)!==dep.revision))) {
    const data = await requestCards(api,doc);
    checkCard(data.ruleset === ruleset.id && data.rulesetVersion === ruleset.version,'当前规则已变化，请重新预览');
    records = data.records.filter(record=>record.visibility === 'players');
  }
  const world = current();
  checkCard(!api || sameContext() && api.ruleset === ruleset,'世界、规则或身份已变化，请重新预览');
  for (const pack of world?.ruleCardPacks || []) records.push({pack,source:'world',visibility:'players'});
  checkTransferDependencies({ruleset,records,target:'actor',submitted});
}

export async function openRuleCardBrowser({api, documentNode:doc, gm:role, target, input, stage, onApplied, initialScope}) {
  const sourceScope = ['world','compendium'].includes(initialScope) ? initialScope : '';
  const {ruleset} = api;
  const library = ruleset.actor.cardLibrary;
  // Read current immutable snapshots for filtering. Clone only the selected
  // actor at the preview boundary. Worlds may have thousands of documents.
  const world = () => readRuntimeState(api).preferences?.worldV2 || api.world?.get?.();
  const online = () => Boolean(readConnectionState(api)?.connected);
  const origin = world()?.id, connected = online(), asGm = role();
  const sameContext = captureCardContext(api);
  const gm = () => role() && !readRuntimeState(api).audienceProjection && online() === connected;
  const currentContext = () => node.open && sameContext() && asGm === role();
  const assertContext = () => checkCard(currentContext(),'游戏连接、世界或规则已变化，请重新打开合集');
  const node = modal(doc,'合集库 · ' + (ruleset.ui?.layout?.aliases?.cards || '规则卡'),`<div class="rc-layout">
    <nav class="rc-stack">
      <input type="file" multiple accept=".json,application/json" hidden data-load>
      ${button('open','导入规则卡包或扩展','primary') + button('paste','粘贴 JSON')}
      <small>可多选分卷及依赖包，一起预览。</small>
      ${gm() ? button('studio','制卡与模板') : ''}
      <button hidden type="button" data-rc="resume">继续上次制卡</button>
      <div class="rc-tabs">${button('source','按来源') + button('kind','按功能')}</div>
      <div data-dirs class="rc-stack"></div>
    </nav>
    <section class="rc-stack">
      <label>搜索<input data-query type="search" maxlength="512" placeholder="名称、标签、描述或编号"></label>
      <small data-search-error role="alert" hidden></small>
      <div class="rc-filters"><label>模板<select data-field="template"></select></label>
      ${select('结算','mode',[['','全部'],...Object.entries(settlementLabels)])}
      ${select('学习状态','state',[['','全部'],['owned','已持有'],['missing','未持有'],['limited','有限制']])}</div>
      <div class="rc-row"><b data-count></b><div class="rc-actions">${button('all','选择筛选结果') + button('clear','清空选择')}</div></div>
      <div data-rows class="rc-stack"></div>
      <div class="rc-row">${button('prev','上一页')}<span data-page></span>${button('next','下一页')}</div>
    </section>
    <aside class="rc-stack"><div data-status role="status"></div>
      <div data-error role="alert" hidden></div>
      <div class="rc-panel rc-stack">
        <div data-actor></div>
        <strong data-selection></strong>
        <div class="rc-actions">${button('export','导出所选') + button('reload','刷新')}</div>
        <div class="rc-stack" data-plan></div>
      </div>
      <div data-detail></div>
    </aside>
    </div>`,'rc-studio rc-catalogue',api);
  const find = k => node.querySelector('[data-' + k + ']');
  const ctrl = k => node.querySelector('[data-rc="' + k + '"]');
  const error = text => { find('error').textContent = text || ''; find('error').hidden = !text; };
  const status = text => { find('status').textContent = text || ''; };
  let chosenActor = '', scope = 'gm', studioDraft;
  const active = () => {
    if (chosenActor && gm()) {
      const actor = world()?.actors?.find(a=>a.id===chosenActor && !a.audienceRestricted);
      if (actor) return {actor,actorId:actor.id,sceneId:world().activeSceneId};
      return;
    }
    const ctx = target?.();
    if (!ctx?.actor || ctx.actor.audienceRestricted || ctx.token?.audienceRestricted || ctx.token?.publicHealthBand) return;
    if (gm() || canPlayerLearn(api,ctx)) return ctx;
  };
  const filter = {};
  const selected = new Set();
  let records = [], pending, index, dirs, visible, focused, page = 0, sourceView = true, busy = false;
  const sources = () => pending ? pending.map(pack => ({pack,source:'file'})) : records;
  let loading, detailRequest, searching, searchTimer, matches;
  function cancelSearch() {
    clearTimeout(searchTimer);
    searching?.abort();
    searching = matches = undefined;
    find('search-error').hidden = true;
    find('search-error').textContent = '';
  }
  function cancelReads() {
    cancelSearch();
    loading?.abort();
    detailRequest?.controller.abort();
    detailRequest = undefined;
  }
  function closeIfStale() {
    if (currentContext()) return;
    cancelReads();
    node.close();
  }
  node.addEventListener('close',cancelReads,{once:true});
  async function read(query,signal) {
    try {
      assertContext();
      const data = await requestCards(api,doc,undefined,query,signal);
      assertContext();
      checkCard(!signal.aborted && data.ruleset===ruleset.id && data.rulesetVersion===ruleset.version,'当前规则已变化，请重新打开');
      return data;
    } finally {
      if (!signal.aborted) closeIfStale();
    }
  }
  async function loadPacks(requests) {
    loading?.abort();
    const current = loading = new AbortController(), loaded = new Map();
    const previous = find('status').textContent;
    const body = node.querySelector('.rc-layout');
    busy = body.inert = true;
    status('正在读取所需卡片…');
    try {
      for (const [record,ids] of requests) {
        loaded.set(record,await readDefinitions(read,record,ids,current.signal));
      }
      assertContext();
      return loaded;
    } finally {
      body.inert = false;
      if (!current.signal.aborted) status(previous);
    }
  }
  function searchText() {
    cancelSearch();
    const q = filter.query.trim();
    if (!q || pending || !records.some(r=>r.directory)) return;
    const current = searching = new AbortController();
    searchTimer = setTimeout(async ()=>{
      try {
        const result = await read({view:'search',q},current.signal);
        matches = fullTextKeys(records,result.matches);
      } catch (err) {
        if (current.signal.aborted) return;
        find('search-error').textContent = '正文搜索未完成，结果可能不全。请重新搜索或刷新合集。' + err.message;
        find('search-error').hidden = false;
      }
      if (current.signal.aborted) return;
      searching = undefined;
      show(false);
    },180);
  }
  function defaultScope() {
    // New content starts private. Preserve a published pack's existing scope,
    // and make the GM choose if one batch would change anyone's visibility.
    const saved = new Map(records.filter(r=>r.source === 'compendium').map(r=>[r.pack.packId,r.visibility]));
    const ranges = new Set();
    for (const key of selected) ranges.add(saved.get(index.byKey.get(key).pack.packId) || 'gm');
    scope = ranges.size > 1 ? '' : ranges.has('players') ? 'players' : 'gm';
  }
  function recheck(target,submitted,remove) {
    const current = world();
    const latest = records.filter(r=>r.source !== 'world');
    for (const pack of current?.ruleCardPacks || []) latest.push({pack,visibility:'players',source:'world'});
    checkTransferDependencies({ruleset,world:current,target,submitted,
      records:remove ? latest.filter(r=>r.source !== target || r.pack.packId !== remove) : latest});
  }
  function recipient() {
    const actors = gm() && world()?.actors?.filter(a=>!a.audienceRestricted);
    if (actors?.length) find('actor').innerHTML = select('指定角色','recipient',
      [['','当前棋子或默认角色'],...actors.map(a=>[a.id,a.name])],chosenActor);
    else find('actor').replaceChildren();
  }
  function directory() {
    const all = index.rows;
    dirs = [{label:'全部规则卡',filters:{},count:all.length}];
    if (sourceView) {
      if (sourceScope && !pending) {
        dirs.push({label:sourceScope === 'world' ? '共享规则卡' : '合集规则卡',
          filters:{scope:sourceScope}, count:all.filter(r=>r.source===sourceScope).length});
      }
      const branches = new Map();
      for (const row of all) {
        if (!branches.has(row.record)) branches.set(row.record,new Map());
        const sub = branches.get(row.record);
        for (const id of row.ancestors) sub.set(id,(sub.get(id) || 0)+1);
      }
      for (const [record,sub] of branches) {
        const {pack,source} = record;
        const sourceFilter = {scope:source,packId:pack.packId};
        dirs.push({label:(pack.title || pack.packId) + ' · ' + scopes[source],filters:sourceFilter,count:pack.cards.length});
        const tree = categoryIndex(pack.categories);
        for (const [id,count] of sub) dirs.push({label:tree.label(id),filters:{ ...sourceFilter,category:id },count,child:true});
      }
    } else {
      for (const [kind,label] of Object.entries(functions)) {
        const count = index.search({kind}).length;
        if (count) dirs.push({label,count,filters:{kind}});
      }
    }
    ctrl('source').setAttribute('aria-pressed',String(sourceView));
    ctrl('kind').setAttribute('aria-pressed',String(!sourceView));
    find('dirs').innerHTML = dirs.map((d,i) => `<button type="button" data-dir="${i}" class="${d.child ? 'rc-child' : ''}" aria-pressed="${(filter.dir || 0) === i}">${esc(d.label)} <small>${d.count}</small></button>`).join('');
  }
  async function detail(ctx = active(), expand=false) {
    const row = index.byKey.get(focused);
    if (detailRequest && row!==detailRequest.row) {
      detailRequest.controller.abort();
      detailRequest = undefined;
    }
    if (!row) { find('detail').textContent = visible.length ? '选择卡片查看完整描述。' : ''; return; }
    let {pack,card} = row, current;
    try {
      if (row.record.directory) {
        if (!detailRequest) {
          current = detailRequest = {row,controller:new AbortController()};
          find('detail').textContent = '正在读取卡片详情…';
          current.pack = await readDefinitions(read,row.record,new Set([card.id]),current.controller.signal);
          if (current!==detailRequest) return;
          ctx = active();
        }
        if (!detailRequest.pack) return;
        pack = detailRequest.pack;
        card = pack.cards[0];
      }
      const actor = ctx?.actor;
      const options = { api, ruleset, actor, token:ctx?.token, card, pack,
        source:row.folder + ' · ' + (row.pack.title || scopes[row.source]), worldSettings:world()?.settings };
      if (expand) return openCardDetail(doc,options);
      const view = cardView(options);
      const manage = gm() && ['world','compendium'].includes(row.source);
      const scope = row.source !== 'compendium' ? scopes[row.source] :
        row.record.visibility === 'gm' ? '合集库 · 仅 GM' : '合集库 · 玩家可见';
      find('detail').innerHTML = button('read','规则卡详情') + renderCardFace(view,ruleset) +
        `<div class="rc-small">${esc(scope)} · ${esc(row.pack.packId)}@${esc(row.pack.revision)} · ${esc(row.card.id)}
          ${cardRequirements(row.pack)}</div>` + (manage ? '<div class="rc-actions">' +
        button('revise','编辑包副本') + button('uninstall',row.source === 'world' ? '取消整包共享' : '从合集移除整包') + '</div>' : '');
    } catch (err) {
      if (current?.controller.signal.aborted || index.byKey.get(focused)!==row || !node.open) return;
      detailRequest = undefined;
      find('detail').textContent = err.message;
    }
  }
  function selection(ctx = active()) {
    const size = selected.size;
    find('selection').textContent = '已选 ' + size + ' 张 · ' + (ctx?.actor.name || '未选择角色');
    ctrl('export').disabled = !size;
    ctrl('clear').disabled = !size;
    const plan = find('plan');
    const file = pending?.length === 1 && pending[0];
    plan.innerHTML = (file ? `<div>${esc(file.title || file.packId)} · ${esc(file.revision)}<br>
        共 ${file.cards.length} 张 · ${file.templates.length} 个模板 · ${file.categories?.length || 0} 个分类
        ${cardRequirements(file)}</div>
        ${file.description ? `<small>${esc(file.description)}</small>` : ''}` :
        pending ? `<div>${pending.length} 个包 · 共 ${index.rows.length} 张。可按来源筛选。</div>` : '') +
      (size && ctx ? button('learn','预览学习所选','primary') : size ? '<small>选择可控制的棋子或指定角色后可学习。</small>' : '') +
      (size && gm() ? (world()?.id ? button('share','共享所选到当前世界') : '') +
        select('安装至同规则合集库','visibility',[...(!scope ? [['','原范围不同，请选择']] : []),
          ['gm','仅 GM'],['players','所有兼容世界的玩家']],scope) +
        button('install','预览安装所选') : '') +
      (pending ? button('cancel','取消文件导入') : '');
    if (ctrl('install')) ctrl('install').disabled = !scope;
  }
  function show(reset = true) {
    if (reset) page = 0;
    visible = index.search({ ...filter, ...dirs[filter.dir || 0]?.filters },matches);
    const pages = Math.max(1,Math.ceil(visible.length / pageSize));
    page = Math.min(pages-1,Math.max(0,page));
    const start = page*pageSize, rows = visible.slice(start,start+pageSize);
    if (!rows.some(row => row.key === focused)) focused = rows[0]?.record.directory ? undefined : rows[0]?.key;
    find('count').textContent = '找到 ' + visible.length + ' 张' + (searching ? ' · 正在搜索正文…' : '');
    find('rows').innerHTML = rows.map((r,i) => {
      const {card,template} = r;
      return `<div class="rc-result">
        <input type="checkbox" aria-label="选择${esc(card.name)}" data-pick="${i+start}" ${selected.has(r.key) ? 'checked' : ''}>
        <button data-row="${i+start}" type="button" aria-pressed="${r.key === focused}">
          ${renderIconBadge({name:card.name,icon:card.icon || template.icon || cardDeclaration(ruleset,r.pack.packId,card.id)?.icon},{size:32,ruleset})}
          <span><b>${esc(card.name)}</b> ${r.owned.length ? ' · 已持有' : ''}
            <small>${esc([...new Set([r.folder,template.name,settlementLabels[r.mode],r.limit].filter(Boolean))].join(' · '))}</small>
            ${pending ? `<small>${esc(r.pack.packId)} · ${esc(card.id)}</small>` : ''}
          </span>
        </button></div>`;
    }).join('') || '<p class="rc-tip">没有匹配的规则卡。可切换筛选或导入卡包。</p>';
    ctrl('prev').disabled = page === 0;
    ctrl('next').disabled = page + 1 >= pages;
    ctrl('all').disabled = visible.length === 0 || Boolean(searching) || !find('search-error').hidden;
    find('page').textContent = (page + 1) + ' / ' + pages;
    const ctx = active();
    selection(ctx);
    detail(ctx);
  }
  function rebuild(files) {
    cancelReads();
    focused = undefined;
    recipient();
    selected.clear();
    pending = files;
    if (ctrl('studio')) ctrl('studio').disabled = Boolean(files?.length > 1);
    sourceView = true;
    filter.dir = sourceScope && !pending ? 1 : 0;
    filter.query = find('query').value = '';
    filter.template = filter.mode = filter.state = '';
    index = catalogue(sources(),library,active()?.actor);
    const templates = [...new Map(index.rows.map(r => [r.template.id,r.template.name]))];
    node.querySelector('[data-field=template]').innerHTML = opts([['','全部'],...templates]);
    for (const field of node.querySelectorAll('.rc-filters select')) field.value = '';
    if (pending) for (const row of index.rows) selected.add(row.key);
    defaultScope();
    directory();
    show();
  }
  async function reload() {
    assertContext();
    cancelReads();
    const current = loading = new AbortController();
    const body = node.querySelector('.rc-layout');
    // No action should read old metadata while the next snapshot is pending.
    busy = body.inert = true;
    let data;
    try { data = await read({view:'directory'},current.signal); }
    catch (err) { data = {records:[],ruleset:ruleset.id,rulesetVersion:ruleset.version,warnings:[err.message]}; }
    finally {
      if (loading===current) busy = body.inert = false;
    }
    if (current.signal.aborted) return;
    assertContext();
    checkCard(data.ruleset === ruleset.id && data.rulesetVersion === ruleset.version,'当前规则已变化，请重新打开');
    records = [...data.records];
    const warnings = data.warnings || [];
    for (const input of world()?.ruleCardPacks || []) {
      try { records.unshift({pack:library.collection(input),source:'world',visibility:'players'}); }
      catch (e) { warnings.push('世界卡包无法载入 · ' + e.message); }
    }
    status(warnings.join('\n'));
    rebuild();
  }
  function sameRecipient(previous) {
    assertContext();
    const current = active();
    checkCard(current && current.actor.id === previous.actor.id && current.token?.id === previous.token?.id &&
      current.synthetic === previous.synthetic && current.sceneId === previous.sceneId,'角色或棋子已变化，请重新预览');
    return current;
  }
  async function submit(previous,operations,approval,addToDraft) {
    const current = sameRecipient(previous);
    const actorId = current.actorId || current.actor.id;
    if (online() && !gm()) {
      checkCardApproval(approval,world()?.settings?.playerSheetEditMode !== 'direct');
      if (addToDraft) return stage(operations);
      return api.multiplayer.requestActorEdit({actorId,tokenId:current.token?.id,sceneId:current.sceneId,patch:{operations}});
    }
    checkCard(gm(),'请重新核对角色权限');
    const address = current.synthetic ? {actorId,tokenId:current.token.id,sceneId:current.sceneId} : {actorId};
    return api.world.performOperations(operations.map(operation=>({
      type:'actor.runtime.perform',payload:{...address,operation},
    })),{source:'rule-cards:learn'});
  }
  function openFiles(inputs) {
    assertContext();
    const current = active();
    const packs = inputs.map(input => library.collection(input,current?.actor));
    const [file] = packs;
    if (!isLibraryPack(file)) {
      checkCard(current,'旧版卡包需要先选择可编辑的角色');
      const approval = !gm() && world()?.settings?.playerSheetEditMode !== 'direct';
      return reviewLegacy(doc,{api,library,actor:current.actor,file,approval,stage:approval && stage,commit:async plan=>{
        checkCard(await submit(current,[plan.operation],approval,approval && stage) !== false,'角色修改未完成');
        onApplied?.();
        await reload();
        status(approval ? stage ? '已加入审批草稿' : '已提交 GM 审批' : '已导入原版卡包');
      }});
    }
    error('');
    rebuild(packs);
    status('正在预览文件，尚未写入任何目标');
  }
  find('load').onchange = async e => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    try {
      openFiles(await readCardBatch(files,library,active()?.actor));
    } catch (err) { error(err.message); }
  };
  node.oninput = e => {
    try { assertContext(); } catch { node.close(); return; }
    const el = e.target;
    if (el === find('query')) { filter.query = el.value; searchText(); show(); }
    else if (el.dataset.field === 'recipient') {
      chosenActor = el.value;
      index = catalogue(sources(),library,active()?.actor);
      show();
    }
    else if (el.dataset.field === 'visibility') {
      scope = el.value;
      ctrl('install').disabled = !scope;
    }
    else if (el.closest('.rc-filters')) { filter[el.dataset.field] = el.value; show(); }
    else if (el.dataset.pick !== undefined) {
      const key = visible[Number(el.dataset.pick)].key;
      if (el.checked) selected.add(key); else selected.delete(key);
      defaultScope();
      selection();
    }
  };
  node.onclick = async e => {
    const el = e.target.closest('button');
    if (!el || el.disabled || busy) return;
    const { rc:cmd,dir,row } = el.dataset;
    error('');
    try {
      assertContext();
      if (cmd === 'read') { await detail(active(),true); return; }
      if (dir !== undefined || cmd === 'source' || cmd === 'kind') {
        if (cmd) sourceView = cmd === 'source';
        filter.dir = Number(dir || 0);
        directory(); show();
      } else if (row !== undefined) {
        focused = visible[Number(row)].key;
        for (const btn of find('rows').querySelectorAll('[data-row]')) btn.setAttribute('aria-pressed',String(btn === el));
        const requested = focused;
        detail().then(()=>{
          if (node.open && focused===requested && doc.defaultView.innerWidth<=875) find('detail').scrollIntoView({block:'start'});
        });
      } else if (cmd === 'prev' || cmd === 'next') { page += cmd === 'next' ? 1 : -1; show(false); }
      else if (cmd === 'clear' || cmd === 'all') {
        if (cmd === 'clear') selected.clear();
        else for (const r of visible) selected.add(r.key);
        defaultScope();
        show(false);
      } else if (cmd === 'export') {
        const requests = selectionRequests(index,selected,records);
        const loaded = requests.size ? await loadPacks(requests) : undefined;
        assertContext();
        downloadCardPack(index.select(selected,loaded),doc,undefined,api);
      } else if (cmd === 'open') find('load').click();
      else if (cmd === 'paste') openCardJson(doc,null,text => openFiles([text]),api);
      else if (cmd === 'cancel') { rebuild(); status('已取消'); }
      else if (cmd === 'reload') await reload();
      else if (['studio','resume','revise'].includes(cmd) && gm()) {
        const record = cmd === 'revise' && index.byKey.get(focused).record;
        const pack = record?.directory ? (await loadPacks([[record,null]])).get(record) :
          record ? record.pack : cmd === 'resume' ? studioDraft : pending?.[0];
        const { openCardStudio } = await import('./studio.js');
        assertContext();
        openCardStudio({ api, ruleset, actor:active()?.actor, documentNode:doc, isGm:gm(), localTemplates:!online(),
          onPreview:pack => {
            assertContext();
            studioDraft = pack;
            ctrl('resume').hidden = false;
            rebuild([pack]);
            status('已从制卡页载入，确认后才会写入。关闭合集前可继续上次制卡。');
          }, ...(pack && {pack}) });
      } else if (cmd === 'uninstall' && gm()) {
        assertContext();
        const record = index.byKey.get(focused).record;
        const {pack,source} = record;
        checkCard(['world','compendium'].includes(source),'无法移除规则自带的包');
        recheck(source,[],pack.packId);
        const label = source === 'world' ? '当前世界共享库' : '所有兼容世界的合集库';
        if (!doc.defaultView.confirm('从' + label + '移除 ' + pack.packId + '@' + pack.revision + ' · ' +
          pack.cards.length + ' 张？保留角色已学的卡片。若其他内容仍依赖此包，系统将阻止移除。')) return;
        busy = true;
        if (source === 'world') await api.world.performOperations([{type:'world.ruleCard.remove',
          payload:{worldId:origin,packId:pack.packId,revision:pack.revision,counts:expectation(record).counts}}]);
        else await requestCards(api,doc,{remove:pack.packId,expected:expectation(record)});
        await reload();
        status('已从' + label + '移除');
      } else if (['learn','install','share'].includes(cmd)) {
        assertContext();
        const to = cmd === 'learn' ? 'actor' : cmd === 'share' ? 'world' : 'compendium';
        const initial = to === 'actor' && active();
        checkCard(to === 'actor' ? initial : gm(),'需要可编辑的角色或有效 GM 身份');
        const requests = selectionRequests(index,selected,records,to);
        const loaded = requests.size ? await loadPacks(requests) : new Map();
        const previous = to === 'compendium' && loaded.size ? records.map(r=>
          r.source===to && loaded.has(r) ? {...r,pack:loaded.get(r),directory:false} : r) : records;
        const target = initial && (requests.size ? sameRecipient(initial) : initial);
        const approval = to === 'actor' && !gm() && world()?.settings?.playerSheetEditMode !== 'direct';
        const label = to === 'actor' ? target.actor.name + (target.synthetic ? ' · 独立棋子' : '') :
          to === 'world' ? '世界共享库 · ' + world().name : '同规则合集库';
        const actor = to === 'actor' ? structuredClone(target.actor) : null;
        const visibility = scope;
        const addToDraft = Boolean(approval && stage);
        openTransfer(doc,{api,ruleset,world:world(),label,approval,stage:addToDraft,target:to,records:previous,packs:index.select(selected,loaded),actor,visibility,
          commit:async ({changes,operations}) => {
            assertContext();
            if (to === 'actor') {
              await checkLearning(api,doc,ruleset,operations.map(op=>op.pack));
              checkCard(await submit(target,operations,approval,addToDraft) !== false,'角色修改未完成');
            } else {
              checkCard(gm(),'GM 权限已变化');
              recheck(to,changes.map(({pack})=>({pack,visibility:to === 'world' ? 'players' : visibility})));
              if (to === 'world') await api.world.performOperations(changes.map(change=>({
                type:'world.ruleCard.install',payload:{worldId:origin,...change},
              })),{source:'rule-cards:share'});
              else await requestCards(api,doc,changes.length === 1 ? changes[0] : {changes});
            }
            onApplied?.();
            scope = 'gm';
            await reload();
            status(addToDraft ? '已加入审批草稿，请在角色卡提交 GM 审批' : approval ? '已提交 GM 审批，批准后生效' : '已导入 · ' + label);
          }});
      }
    } catch (err) { error(err.message); }
    finally { busy = false; }
  };
  rebuild();
  try { await reload(); } catch (err) { error(err.message); }
  if (input) try { openFiles([input]); } catch (err) { error(err.message); }
  return node;
}
