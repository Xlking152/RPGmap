import { resolveStatusUiSnapshot } from '../../status/ui.js';
import { ruleControl } from '../../ruleset/interface.js';
import { HUD_GROUP_LIMIT } from '../../actor/hud-layout.js';
import { preferences } from '../compendium/preferences.js';
import { renderDeck, tooltip } from './view.js';
import { initialView, battlePage, pageSize } from './pages.js';
import { battleModel, insertReference, referenceForLibraryRow, shortcutDisplay, shortcutEdit } from './model.js';
import { commandModel } from './commands.js';
import { editMacro, runMacro } from './macros.js';
import { bindShortcutDrop } from './transfer.js';

function sameActor(a,b) {
  return a && b && a.scope===b.scope && a.actor.id===b.actor.id && a.tokenId===b.tokenId
    && (a.token?.actorLink!==false)===(b.token?.actorLink!==false)
    && a.gm===b.gm && a.userId===b.userId && a.derived.currentVariantId===b.derived.currentVariantId
    && a.panel?.forms.find(f=>f.active)?.id===b.panel?.forms.find(f=>f.active)?.id;
}

export function createBattleDeck({root,api,doc,win,render,live,prepare,activate,inspect,apply,pin}) {
  let state=initialView(),ctx=null,model,page,previous='',editor=null,drag=null,tip=null,hovered;
  let opening=false,composing=false,lastWidth,openAttackChoice;
  // The attack picker keeps its dialog mounted while selecting on the map
  // and waiting for a receipt. Ordinary editors detach before the queued
  // native close event, so a stale reference must not swallow the next click.
  const editing=()=>!!editor?.dialog?.isConnected;
  const cleanups=[];
  const listen=(node,type,fn,options)=>{
    node?.addEventListener?.(type,fn,options);
    cleanups.push(()=>node?.removeEventListener?.(type,fn,options));
  };
  const warn=message=>{
    api.setStatus?.(message);
    api.showToast?.(message,'warning');
  };
  // Only painting the tray needs its movement and action counters. A click
  // revalidates its own action in the preview and again at confirmation.
  function read(target, includeBudget=false) {
    const args=prepare(target);
    if (args.menus) return commandModel(target,api.ruleset,args);
    let favorites=[];
    if (api.map?.getContainer?.()?.ownerDocument && api.world) favorites=preferences(api).prefs.favorites;
    const status=resolveStatusUiSnapshot(api,{actorId:target.actor.id,tokenId:target.tokenId});
    return battleModel(target,api,{...args,favorites,status,includeBudget});
  }
  function hideTip() {tip?.remove();tip=hovered=null}
  function showTip(e) {
    if (!model || drag || state.settings || editing()) return;
    const tile=e.target.closest?.('[data-bd-row]');
    if (!tile || hovered===tile || !page.visible[tile.dataset.bdRow]) return;
    hideTip();
    hovered=tile;
    const rect=tile.getBoundingClientRect(), host=root.getBoundingClientRect();
    const center=rect.left+rect.width/2;
    tip=doc.createElement('div');
    tip.className='bd-tip';
    tip.setAttribute('role','tooltip');
    tip.innerHTML=tooltip(page.visible[tile.dataset.bdRow],api.ruleset);
    doc.body.appendChild(tip);
    const {width,height}=tip.getBoundingClientRect();
    const left=Math.max(8,Math.min(win.innerWidth-width-8,center-width/2));
    const below=host.top<height+18 && host.bottom+height+16<win.innerHeight;
    tip.classList.toggle('below',below);
    Object.assign(tip.style,{left:`${left}px`,top:`${below?host.bottom+11:Math.max(6,host.top-height-12)}px`});
    tip.style.setProperty('--tail',Math.min(width-18,Math.max(18,center-left))+'px');
  }
  function leave(e) { if (hovered && !hovered.contains(e.relatedTarget)) hideTip(); }
  function clearTarget() { root.querySelector?.('.bd-target')?.classList?.remove('bd-target'); }
  function reset() {
    state=initialView();previous='';ctx=model=page=drag=null;composing=false;
    editor?.close();editor=null;
    hideTip();
  }
  function paint(target,collapsed,customHeight,mapWidth) {
    if (ctx && !sameActor(ctx,target)) reset();
    root.classList?.toggle('bd-small',collapsed);
    ctx=target;
    model=read(ctx,true);
    const width=Math.round(Math.min(Math.max(win.innerWidth*.76,980),1210,mapWidth-(mapWidth<650?14:24),win.innerWidth-14));
    root.style.setProperty('--bd-width',Math.max(240,width)+'px');
    page=battlePage(api,model,state,pageSize(width));
    state.tab=page.tab;state.page=page.page;state.filter=page.filter;
    if (page.tab==='spells') state.sourceId=page.sourceId;
    const markup=renderDeck(api,ctx,model,state,page,collapsed,customHeight);
    const resized=lastWidth!==width;
    lastWidth=width;
    if (previous===markup && !resized) return;
    const focused=doc.activeElement?.matches?.('[data-bd-query]') && root.contains(doc.activeElement);
    const caret=focused?doc.activeElement.selectionStart:null;
    const oldFilter=root.querySelector?.('[data-bd-filter][aria-pressed=true]')?.dataset.bdFilter;
    const oldTab=root.querySelector?.('.bd-shell')?.dataset.tab;
    const resourceScroll=root.querySelector?.('.bd-resources')?.scrollTop || 0;
    const filterScroll=root.querySelector?.('.bd-filters')?.scrollLeft || 0;
    const tabScroll=root.querySelector?.('.bd-tabs')?.scrollLeft || 0;
    hideTip();
    previous=markup;
    root.innerHTML=markup;
    for (const [selector,position,value] of [['.bd-resources','scrollTop',resourceScroll],['.bd-tabs','scrollLeft',tabScroll],['.bd-filters','scrollLeft',filterScroll]]) {
      const container=root.querySelector?.(selector);
      if (container && value) container[position]=value;
    }
    const strip=root.querySelector?.('.bd-filters');
    const tabs=root.querySelector?.('.bd-tabs');
    const reveal=node=>{
      const active=node?.querySelector('[aria-pressed=true]');
      if (!active || node.scrollWidth<=node.clientWidth) return;
      const edge=node.getBoundingClientRect(),pos=active.getBoundingClientRect();
      if (pos.right>edge.right-8) node.scrollLeft+=pos.right-edge.right+14;
      else if (pos.left<edge.left+8) node.scrollLeft-=edge.left+14-pos.left;
    };
    if (tabs && (resized || oldTab!==page.tab)) reveal(tabs);
    if (strip) {
      if (resized || oldFilter!==page.filter) {strip.scrollLeft=0;reveal(strip)}
      const fade=()=>{
        const left=strip.scrollLeft>1, right=strip.scrollWidth>strip.clientWidth+strip.scrollLeft+1;
        strip.dataset.cut=left?(right?'both':'left'):(right?'right':'');
      };
      strip.addEventListener('scroll',fade,{passive:true});
      fade();
    }
    if (focused) {
      const input=root.querySelector('[data-bd-query]');
      input?.focus({preventScroll:true});
      if (caret!=null) input?.setSelectionRange(caret,caret);
    }
  }
  function update(patch) {
    Object.assign(state,{settings:false,page:0},patch);
    render();
  }
  function current(snapshot) {
    const next=live();
    if (!sameActor(snapshot,next) || !sameActor(ctx,next)) throw Error('角色、形态或控制权限已变化，请重新选择');
    return next;
  }
  function saveSlot(target,index,slot,source) {
    return apply(current(target),shortcutEdit(source,index,slot));
  }
  async function edit(index,initial) {
    if (opening || editing()) return;
    opening=true;
    const snapshot=ctx;
    if (state.settings) {state.settings=false;render()}
    hideTip();
    try {
      let opened;
      const onClose=()=>{if (editor===opened) editor=null};
      if (String(index).startsWith('macro:')) {
        const i=Number(index.slice(6));
        const target=current(snapshot);
        const {macros,allowMacros}=read(target);
        if (allowMacros===false || !Number.isInteger(i) || i<0 || (i>=4 && !macros[i])) return;
        editor=opened=editMacro(doc,{index:i,macros,actor:target.actor,onClose,save:next=>{
          const liveTarget=current(target);
          if (JSON.stringify(read(liveTarget).macros)!==JSON.stringify(macros)) throw Error('快捷宏已更新，请重新打开后再编辑');
          return apply(liveTarget,{type:'hud.setMacros',macros:next});
        }});
      } else if (model.menus) return;
      else if (index==='reactions') {
        const {openReactionEditor}=await import('./reaction-editor.js');
        const target=current(snapshot);
        if (target.gm) editor=opened=openReactionEditor(doc,api,target,()=>current(target),onClose);
      } else if (index==='bars') {
        const {openBarEditor}=await import('./bar-editor.js');
        const target=current(snapshot);
        editor=opened=openBarEditor(doc,{...target,battle:api.ruleset.catalogue.compendium.battle,onClose,save:ops=>apply(current(target),ops)});
      } else {
        const {editShortcut}=await import('./slot-editor.js');
        const target=current(snapshot);
        const source=read(target);
        editor=opened=editShortcut(doc,{ruleset:api.ruleset,index,initial,model:source,onClose,
          refresh:()=>read(current(target)),save:async slot=>{
            const ok=await saveSlot(target,index,slot,source);
            if (ok && slot?.type==='group') update({...initialView(),tab:'group:'+index});
            return ok;
          }});
      }
    } catch(err) {warn(err.message)}
    finally {opening=false}
  }
  function info(target,row) {
    const item=row.item;
    if (!item) return;
    if (row.kind==='item' || (row.kind==='check' && !item.stored)) {
      const collection=row.kind==='item'?'items':'skills';
      void inspect(target,row.detail,{hudControl:{source:collection,item:row.kind==='item'?{...item,id:row.artId}:item}});
    } else if (row.detail) void inspect(target,row.detail,item);
  }
  async function use(target,row) {
    if (!row || row.blocked) return warn(row?.blocked || '当前角色没有这项能力');
    if (row.kind==='macro') {
      try {await runMacro(api,target,row.item,apply)} catch(err) {warn(err.message)}
      return;
    }
    if (row.ref==='primary') {
      if (opening || editing() || api.actions?.isAiming?.()) return;
      opening=true;
      hideTip();
      try {
        // Keep the first load lazy. Subsequent clicks can open the picker
        // immediately without waiting for another dynamic-import task.
        openAttackChoice ||= (await import('./attack-controller.js')).openAttackChoice;
        let opened;
        const onClose=()=>{if (editor===opened) editor=null};
        editor=opened=openAttackChoice(api,{documentNode:doc,live:()=>current(target),onClose,warn});
      } catch(err) {warn(err.message)}
      finally {opening=false}
      return;
    }
    if (row.kind==='script') return use(target,row.trial.target);
    if (row.kind==='check') {
      const spec=row.roll;
      if (!spec?.expression || !api.dice?.roll) return warn('当前无法进行此检定');
      try {
        await api.dice.roll({expression:spec.expression,mode:spec.mode || 'auto',
          label:target.actor.name+' · '+(spec.label || row.name),actorId:target.actor.id,
          tokenId:target.tokenId,rollKind:spec.kind || 'skill'});
      } catch(err) {warn(err.message || '检定失败')}
      return;
    }
    if (row.kind==='form') {
      await apply(target,{type:'variant.set',variantId:row.item.id,expectedValue:target.derived.currentVariantId});return;
    }
    if (row.kind==='feature' || (row.kind==='item' && !row.item.hudUse)) return info(target,row);
    activate(target,row.item,row.castingSourceId);
  }
  function click(e,target) {
    if (!ctx) return false;
    if (opening || editing()) return true;
    if (!sameActor(ctx,target)) {render();return true}
    const control=e.target.closest?.('button');
    if (!control) return false;
    hideTip();
    const d=control.dataset;
    if (d.bdSettings!==undefined) {state.settings=!state.settings;render();return true}
    if (state.settings) {state.settings=false;render()}
    if (d.bdMacro!==undefined) void edit('macro:'+d.bdMacro);
    else if (d.bdReactions!==undefined && target.gm) void edit('reactions');
    else if (d.bdBars!==undefined) void edit('bars');
    else if (d.bdEdit!==undefined) void edit(Number(d.bdEdit));
    else if (d.hudTab) update({...initialView(),tab:d.hudTab,sourceId:state.sourceId});
    else if (d.hudPage) update({page:state.page+Number(d.hudPage)});
    else if (d.bdFilter!==undefined) update({filter:d.bdFilter});
    else if (d.bdSearch!==undefined) {
      update({search:!state.search,query:''});
      root.querySelector('[data-bd-query]')?.focus();
    } else if (d.bdStep) {
      const id=control.closest('[data-bd-pool]')?.dataset.bdPool;
      const amount=Number(d.bdStep);
      const bar=read(target).meters.find(r=>r.id===id && r.hud);
      if (!bar || bar.editable===false || ![-1,1].includes(amount) || bar.lockedSteps?.includes(amount)) return true;
      if (id==='hp') {
        const method=amount<0?'applyDamageToTokenIds':'applyHealingToTokenIds';
        void api.health?.[method]?.([target.tokenId],{amount:1});
      } else if (id.startsWith('resource:')) {
        const resourceId=id.slice(9);
        if (target.panel) {
          const op=ruleControl(target.panel,'resource',resourceId,amount);
          if (op) void apply(target,op);
          return true;
        }
        const custom=target.actor.system.runtime?.customResources?.some(r=>r.id===resourceId);
        void apply(target,{type:custom?'resource.customDelta':'resource.step',resourceId,amount});
      }
    } else if (d.bdCustom!==undefined && !model.menus) {
      const i=Number(d.bdCustom),fresh=read(target),slot=fresh.slots[i];
      if (JSON.stringify(model.slots[i])!==JSON.stringify(slot)) {render();return true}
      if (!slot) void edit(i);
      else if (slot.type==='group') update({...initialView(),tab:'group:'+i});
      else {
        const row=fresh.byRef.get(slot.type==='check'?'script:'+i:slot.refs[0]);
        void use(target,shortcutDisplay(api,fresh,row));
      }
    } else if (d.bdUse!==undefined || d.rcShortcut) {
      const tile=control.closest('[data-bd-row]');
      if (!tile) return false;
      const fresh=read(target);
      const row=battlePage(api,fresh,state,page.size).visible[tile.dataset.bdRow];
      if (!row || row.ref!==tile.dataset.ref ||
          (row.kind==='macro' && JSON.stringify(row.item)!==JSON.stringify(page.visible[tile.dataset.bdRow]?.item))) {render();return true}
      if (d.rcShortcut) info(target,row);
      else void use(target,row);
    } else return false;
    return true;
  }
  function context(e) {
    if (!ctx) return false;
    if (opening || editing()) {e.preventDefault();return true}
    const target=live();
    if (!sameActor(ctx,target)) {e.preventDefault();render();return true}
    const slot=e.target.closest?.('[data-bd-custom]');
    if (slot) { e.preventDefault();void edit(Number(slot.dataset.bdCustom));return true }
    const tile=e.target.closest?.('[data-bd-row]');
    if (!tile) return false;
    const row=battlePage(api,read(target),state,page.size).visible[tile.dataset.bdRow];
    if (!row || row.ref!==tile.dataset.ref) {e.preventDefault();render();return true}
    e.preventDefault();
    if (row.kind==='macro') void edit('macro:'+row.index);
    else if (page.group) void edit(page.index);
    else if (row.pin) pin(row.pin);
    else if (!model.menus && row.detail && row.ref!=='primary') pin(row.detail,undefined,undefined,row.pinIds);
    else if (row.detail) info(target,row);
    return true;
  }
  function link(index,row,target) {
    const before=model.slots[index];
    if (!row || !sameActor(ctx,target)) return '角色已变化，不能关联';
    if (row.kind==='check' && !row.roll) return row.blocked || '此项不可检定';
    if (before?.type==='check' || row.ref==='script:'+index) return '此位置已有判定脚本，请编辑或选择其他位置';
    if (before?.refs?.includes(row.ref)) return '快捷位中已有此项';
    if (before?.refs?.length>=HUD_GROUP_LIMIT) return `分组最多 ${HUD_GROUP_LIMIT} 项`;
    if (row.kind==='script' && !before) return '判定脚本可拖入自定义分组';
    return '';
  }
  function drop(index,row,target) {
    const before=model.slots[index];
    if (before?.type==='single') {
      void edit(index,{type:'group',label:before.label,refs:[before.refs[0],row.ref]});
      return;
    }
    const slot=before?{...before,refs:[...before.refs,row.ref]}:{type:'single',label:row.name.slice(0,32),refs:[row.ref]};
    void saveSlot(target,index,slot,model);
  }
  cleanups.push(bindShortcutDrop(root,(record,index,commit,owner)=>{
    if (!ctx || model.menus) return '请先选择支持自定义位的角色';
    const target=commit?live():ctx;
    if (!sameActor(ctx,target) || owner!==undefined && !sameActor(owner,target)) return '当前角色已经切换，请重新拖动';
    const row=referenceForLibraryRow(commit?read(target):model,record,api.ruleset);
    if (!row || (record.rulesetId && record.rulesetId!==api.ruleset.id)) return '快捷位只关联已持有的条目，请先在角色卡学习或获得';
    const reason=link(index,row,target);
    if (commit && !reason) drop(index,row,target);
    return reason;
  },()=>ctx));
  function slotDrag(e) {
    if (!ctx) return false;
    if (e.type==='dragend') {drag=null;clearTarget();return true}
    const tile=e.target.closest('[data-bd-row]');
    if (e.type==='dragstart') {
      const row=tile && page.visible[tile.dataset.bdRow];
      if (!row || !row.kind || row.kind==='macro' || (model.menus && !row.pin)) {e.preventDefault();return true}
      hideTip();
      drag={ctx,ref:row.ref,group:page.group,index:page.index,model};
      e.dataTransfer.effectAllowed='copyMove';
      e.dataTransfer.setData('application/x-rpgmap-shortcut',row.ref);
      return true;
    }
    if (!drag) return true;
    const custom=e.target.closest('[data-bd-custom]');
    const within=(drag.group && page.index===drag.index || model.menus && !ctx.panel) && e.target.closest('.bd-tray');
    if (!custom && !within) return true;
    e.preventDefault();e.stopPropagation();
    clearTarget();
    if (e.type==='dragover') {
      (custom || tile)?.classList.add('bd-target');
      e.dataTransfer.dropEffect=custom?'copy':'move';
      return true;
    }
    const old=drag;drag=null;
    const target=live();
    if (!sameActor(target,old.ctx)) return true;
    const row=read(target).byRef.get(old.ref);
    if (model.menus && row?.pin && within) {
      const next=tile && page.visible[tile.dataset.bdRow];
      if (next?.ref!==row.ref) pin(row.pin,next?.pin || null,page.tab==='__all'?page.visible.flatMap(r=>r.pin?[r.pin]:[]):[]);
    } else if (custom && !model.menus) {
      const i=Number(custom.dataset.bdCustom);
      const reason=link(i,row,target);
      if (reason) warn(reason); else drop(i,row,target);
    } else if (row && old.group && within) {
      const refs=insertReference(old.group.refs,row.ref,tile?.dataset.ref);
      if (refs!==old.group.refs) void saveSlot(target,page.index,{...old.group,refs},old.model);
    }
    return true;
  }
  const query=e=>{
    if (!composing && e.target.matches?.('[data-bd-query]')) update({query:e.target.value});
  };
  listen(root,'input',query);
  listen(root,'keydown',e=>{
    if (!ctx || composing || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
    if (e.key==='Escape' && (state.search || state.settings)) {
      const action=state.settings?'[data-bd-settings]':'[data-bd-search]';
      e.preventDefault();e.stopPropagation();
      const clearOnly=state.search && !state.settings && !!state.query;
      update({settings:false,query:'',search:clearOnly});
      root.querySelector(clearOnly?'[data-bd-query]':action)?.focus({preventScroll:true});
    } else if (e.key==='/' && !e.target.closest('input,select,textarea')) {
      const control=root.querySelector('[data-bd-search]');
      if (!control) return;
      e.preventDefault();e.stopPropagation();
      if (!state.search) control.click();
      root.querySelector('[data-bd-query]')?.select();
    }
  });
  listen(root,'compositionstart',()=>{composing=true});
  listen(root,'compositionend',e=>{composing=false;query(e)});
  listen(root,'change',e=>{if(e.target.matches('[data-bd-source]')) update({sourceId:e.target.value,filter:''})});
  listen(root,'pointerover',showTip);
  listen(root,'focusin',showTip);
  listen(root,'pointerout',leave);
  listen(root,'focusout',leave);
  listen(root,'dragleave',e=>{if (!root.contains?.(e.relatedTarget)) clearTarget()});
  listen(root,'wheel',e=>{
    const strip=e.target.closest?.('.bd-tabs,.bd-filters');
    if (strip && strip.scrollWidth>strip.clientWidth && e.deltaY) {
      e.preventDefault();strip.scrollLeft+=e.deltaY;
    }
  },{passive:false});
  listen(doc,'pointerdown',e=>{if (state.settings && !root.contains(e.target)) {state.settings=false;render()}},true);
  listen(win,'blur',()=>{drag=null;hideTip();clearTarget()});
  function keydown(e,collapsed) {
    if (!ctx || collapsed || editing() || api.actions?.isAiming?.()) return false;
    if (e.key==='Escape' && (state.settings || state.search)) {
      update({settings:false,query:'',search:false});return true;
    }
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.repeat) return false;
    if (/^[1-8]$/.test(e.key)) {
      const btn=root.querySelector(`[data-bd-row="${Number(e.key)-1}"] .bd-use`);
      if (btn) {btn.click();return true}
    }
    return false;
  }
  return {paint,reset,click,context,slotDrag,keydown,active:()=>!!ctx,view:()=>state,
    destroy(){reset();cleanups.forEach(clean=>clean())}};
}
