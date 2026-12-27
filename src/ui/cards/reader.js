import { readConnectionState } from '../../multiplayer/connection-state.js';
import { isGm } from '../compendium/transfer.js';
import { resourceKey, nativeSkillRecord } from '../compendium/directory.js';
import { resolveActiveDistanceUnit } from '../../measurement/units.js';
import { preferences, toggleFavorite } from '../compendium/preferences.js';
import { captureCardContext } from './context.js';
import { readerTarget, readerControls, readerCopy, referenceId, loadReference, setReaderPin, showSheet } from './reader-actions.js';
import { readerShell, readerPage, readerStar, readerFooter, readerHero, tabs } from './reader-content.js';
import { readerModel } from './reader-model.js';
import { readerWindow } from './reader-window.js';
import { readerStyle } from './reader-style.js';
import { downloadCardPack } from './download.js';

let sequence=0;

async function copyCitation(text,node) {
  const doc=node.ownerDocument;
  try { await doc.defaultView.navigator.clipboard.writeText(text); }
  catch {
    const box=doc.createElement('textarea');
    box.value=text;
    node.append(box);
    box.select();
    try {
      if (!doc.execCommand?.('copy')) throw Error('无法访问剪贴板，请检查复制权限');
    } finally { box.remove(); }
  }
}

export function openReader(doc,context,read) {
  const {api,ruleset}=context;
  const ctx={...context,reader:true};
  if (!ctx.unit && api) ctx.unit=resolveActiveDistanceUnit(api);
  const current=api?.on ? captureCardContext(api) : ()=>true;
  const win=doc.defaultView;
  const controller=new AbortController();
  const {signal}=controller;
  const watched=!!readerTarget(ctx);
  const node=doc.createElement('dialog');
  const find=selector=>node.querySelector(selector);
  const active=()=>node.open && !signal.aborted && current();
  let view=read(ctx), record=ctx.record, toastTimer, busy=false;
  const reference=referenceId(view,ctx);
  if (!reference && !record && !view.rules && !view.reader.card) record=nativeSkillRecord(ruleset,view.reader.info.skill?.id);
  const state={id:'rb-'+(++sequence), title:(ruleset.ui?.layout?.aliases?.cards || '规则卡')+'详情',
    tab:'origin',previous:'origin',font:18,loading:!!reference,canFloat:!doc.querySelector('dialog:modal')};
  let model=readerModel(view,ctx,record);
  node.className='rc-reader rc-book';
  node.setAttribute('aria-label',state.title);
  node.innerHTML=readerShell(model,state);
  const style=doc.createElement('style');
  style.textContent=readerStyle;
  node.prepend(style);
  const panel=find('.rb-page');
  const tabNodes=[...node.querySelectorAll('[role=tab]')];
  const off=[];
  function toast(text) {
    win.clearTimeout(toastTimer);
    find('.rb-toast').textContent=text;
    toastTimer=win.setTimeout(()=>{find('.rb-toast').textContent='';},3200);
  }
  function star() {
    state.locatable=!!(api?.map?.getContainer && record?.source && record.packId && record.id);
    find('[data-rb-star]').innerHTML=state.locatable?readerStar(preferences(api).prefs.favorites.includes(resourceKey(record))):'';
  }
  function actions() {
    readerControls(model,ctx,state);
    find('.rb-footer').innerHTML=readerFooter(model,state);
  }
  function resize() {
    node.style.setProperty('--rb-serif-size',state.font+'px');
    if (state.tab!=='origin') return;
    find('[data-rb=smaller]').disabled=state.font<=14;
    find('[data-rb=larger]').disabled=state.font>=26;
  }
  const positions=new Map();
  const scrollAreas=()=>[panel,find('.rb-scroll'),find('.rb-aside'),find('.rb-settings section')];
  function render({preserve=false}={}) {
    const key=state.tab;
    const selected=tabNodes.find(b=>b.dataset.rbTab===key);
    for (const button of tabNodes) {
      button.setAttribute('aria-selected',String(button===selected));
      button.tabIndex=button===selected?0:-1;
    }
    if (key==='settings' && state.copy===undefined) {
      try { state.copy=readerCopy(model); }
      catch { state.copy=null; } // Unsupported legacy records are still readable.
    }
    actions();
    const scrolls=preserve ? scrollAreas().map(el=>el?.scrollTop) : positions.get(key) || [];
    panel.setAttribute('aria-labelledby',selected.id);
    panel.innerHTML=readerPage(model,state);
    resize();
    scrollAreas().forEach((el,i)=>{
      if (el) el.scrollTop=scrolls[i] || 0;
    });
  }
  function change(key,focus=false) {
    positions.set(state.tab,scrollAreas().map(el=>el?.scrollTop));
    if (state.tab!=='settings') state.previous=state.tab;
    state.tab=key;
    render();
    if (focus) find('[aria-selected=true]').focus({preventScroll:true});
  }
  function refresh() {
    view=read(ctx);
    model=readerModel(view,ctx,record);
    find('.rb-hero').innerHTML=readerHero(model);
    star();
    render({preserve:true});
  }
  function sync() {
    if (!active() || !watched) return;
    const target=readerTarget(ctx);
    if (!target) return node.close();
    ctx.actor=target.actor;
    ctx.token=target.token;
    delete ctx.derived;
    try { refresh(); } catch { node.close(); }
  }
  find('.rb-hero').innerHTML=readerHero(model);
  star();
  render();
  const toggleWindow=readerWindow(node,api,signal);
  tabNodes[0].focus({preventScroll:true});
  node.addEventListener('close',()=>{
    if (node.open || signal.aborted) return;
    controller.abort();
    win.clearTimeout(toastTimer);
    for (const dispose of off) if (typeof dispose==='function') dispose();
  });
  if (api?.on) {
    if (watched) {
      for (const event of ['actor:change','token:delete','multiplayer:capabilities','state:import']) off.push(api.on(event,sync));
    }
    off.push(api.on('compendium:favorite',()=>{ if (active()) star(); }));
  }
  if (reference) {
    loadReference(reference,ctx,win,signal).catch(()=>null).then(data=>{
      if (!active()) return;
      state.loading=false;
      if (data) {
        record=data;
        state.copy=undefined;
        model=readerModel(view,ctx,record);
        find('.rb-hero').innerHTML=readerHero(model);
        star();
      }
      render({preserve:true});
    });
  }
  node.addEventListener('keydown',e=>{
    e.stopPropagation();
    if (e.key==='Escape' && node.classList.contains('rb-float')) {
      e.preventDefault();
      node.close();
      return;
    }
    const i=tabNodes.indexOf(e.target);
    if (i<0) return;
    const n=tabs.length;
    const next={ArrowLeft:(i+n-1)%n,ArrowRight:(i+1)%n,Home:0,End:n-1}[e.key];
    if (Number.isInteger(next)) {
      e.preventDefault();
      change(tabs[next][0],true);
    }
  });
  node.addEventListener('change',e=>{
    if (!active() || !e.target.matches('[data-rb-source]')) return;
    const castingSourceId=e.target.value;
    if (!model.spell?.sources.some(s=>s.id===castingSourceId)) return;
    ctx.bindings={...(ctx.bindings || view.reader.instance?.bindings),castingSourceId};
    refresh();
    find('[data-rb-source]')?.focus({preventScroll:true});
  });
  async function run(button) {
    const key=button.dataset.rb;
    if (key==='close') node.close();
    else if (key==='float' || key==='expand') toggleWindow(button);
    else if (key==='smaller' || key==='larger') {
      state.font=Math.min(26,Math.max(14,state.font+(key==='larger'?2:-2)));
      resize();
    } else if (key==='module') {
      state.module=button.dataset.rbModule;
      positions.delete('settings');
      render();
      find('[data-rb-module][aria-pressed=true]').focus({preventScroll:true});
    } else if (key==='back') change(state.previous,true);
    else if (key==='actor') change('actor',true);
    else if (['range','steps','check'].includes(key)) {
      change('effect');
      const focus=key==='range'?find('.rb-chart'):find('.rb-sequence');
      if (focus) {
        focus.tabIndex=-1;
        focus.focus({preventScroll:true});
        focus.scrollIntoView({block:'nearest'});
      }
    } else if (key==='star' && state.locatable) {
      const saved=toggleFavorite(api,resourceKey(record));
      star();
      find('[data-rb=star]').focus({preventScroll:true});
      toast(saved?'已加入我的收藏':'已取消收藏');
    } else if (key==='link') {
      await copyCitation([model.citation,model.name,model.locator || model.card?.id || model.item.id].filter(Boolean).join(' / '),node);
      if (active()) toast('已复制规则引用');
    } else if (key==='locate' && state.locatable) {
      const {openCompendiumBrowser}=await import('../compendium-browser.js');
      if (!active()) return;
      const browser=await openCompendiumBrowser(api);
      if (!active()) return;
      if (await browser?.locate(record)) node.close();
      else toast('当前合集库中找不到这条记录');
    } else if (key==='sheet' && state.canOpen) {
      const opened=await showSheet(ctx,model);
      if (opened===false) toast('无法打开角色卡');
      else node.close();
    } else if (key==='pin' && state.pinId) {
      const wasPinned=state.pinned;
      await setReaderPin(ctx,model,state);
      if (!active()) return;
      actions();
      toast(state.pinned===wasPinned?'已提交快捷栏变更':wasPinned?'已移出快捷栏':'已放入快捷栏');
    } else if (key==='grant' && state.grant) {
      const target=readerTarget(ctx);
      if (!target) throw Error('角色已不可用');
      await ctx.onGrant(target);
      node.close();
    } else if (key==='copy' && state.copyable) {
      downloadCardPack(state.copy,doc,undefined,api);
      toast('已导出独立副本');
    } else if (key==='edit' && state.editable) {
      const {openCardStudio}=await import('./studio.js');
      if (!active()) return;
      openCardStudio({api,ruleset,actor:ctx.actor,documentNode:doc,pack:state.copy,isGm:isGm(api),
        localTemplates:!readConnectionState(api)?.connected,
        async onPreview(input) {
          const {openCompendiumBrowser}=await import('../compendium-browser.js');
          if (!current()) throw Error('世界或身份已变化，请重新打开制卡页');
          await openCompendiumBrowser(api,{category:'cards',input});
        }});
    }
  }
  node.addEventListener('click',async e=>{
    if (!active()) return;
    const tab=e.target.closest('[data-rb-tab]');
    if (tab) return change(tab.dataset.rbTab);
    const button=e.target.closest('button[data-rb]');
    if (!button || busy && button.dataset.rb!=='close') return;
    busy=true;
    try { await run(button); }
    catch (error) { if (active()) toast(error.message || '操作失败'); }
    finally { busy=false; }
  });
  return node;
}
