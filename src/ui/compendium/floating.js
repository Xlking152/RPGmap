import { accepts, recipient, targetFromSheet } from './transfer.js';
import { shortcutTarget, shortcutOwner } from '../battle/transfer.js';
import { renderUiIcon } from '../icons.js';

const sheetSelector='.entity-sheet[data-sheet-window-key][data-actor-id]';
const tabs = { classes:'features',archetypes:'features',features:'features',skills:'checks',items:'inventory',actions:'actions',spells:'actions' };
const clip=(n,max)=>Math.max(0,Math.min(n,max));

// Use the already rendered thumbnail. The drag never fetches another item
// or sends the item's data through the operating system clipboard.
function dragFeedback(entry, event) {
  const doc=entry.ownerDocument, win=doc.defaultView;
  const overlay=doc.createElement('div');
  overlay.className='cb-flight';
  overlay.setAttribute('aria-hidden','true');
  overlay.innerHTML=`<svg width="100%" height="100%"><path fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="6 6"/>
    <circle r="4" fill="currentColor"/></svg><div class="cb-flight-card">${renderUiIcon('plus',{size:18})}</div>`;
  const label=entry.querySelector('.cb-entry-name'), card=overlay.lastElementChild;
  for (const el of [...label.children].reverse()) {
    if (el.matches('span,img')) card.prepend(el.cloneNode(true));
  }
  const path=overlay.querySelector('path'), dot=overlay.querySelector('circle');
  const width=Math.min(212,win.innerWidth-20);
  card.style.width=width+'px';
  const {clientX:x,clientY:y}=event;
  dot.setAttribute('cx',x);
  dot.setAttribute('cy',y);
  const ghost=doc.createElement('canvas');
  ghost.width=ghost.height=1;
  event.dataTransfer.setDragImage?.(ghost,0,0);
  const deck=doc.querySelector('body > [data-combat-hud]');
  if (deck) deck.before(overlay);
  else doc.body.append(overlay);
  entry.classList.add('cb-lifted');
  return {
    move({clientX,clientY},blocked,sheet) {
      let left=clip(clientX<width+30?clientX+16:clientX-width-16,win.innerWidth-width-8);
      let top=clip(clientY-56,win.innerHeight-82);
      // Keep the sheet's drop instruction visible even directly under the cursor.
      if (sheet) {
        const bounds=sheet.getBoundingClientRect();
        const mid=bounds.x+bounds.width/2, start=bounds.y+bounds.height*.4;
        if (left+width>mid-152 && left<mid+152 && top+80>start && top<start+156) {
          if (mid>=width+165) left=mid-152-width;
          else top=Math.max(8,start-85);
        }
      }
      card.style.transform=`translate3d(${left}px,${top}px,0) rotate(3deg)`;
      path.setAttribute('d',`M${x} ${y} Q${(clientX+x)/2} ${Math.min(clientY,y)-55} ${left+width/2} ${top+34}`);
      overlay.classList.toggle('is-blocked',blocked);
    },
    clear() { entry.classList.remove('cb-lifted'); overlay.remove(); },
  };
}

export function floatingLibrary({api,root,signal,lookup,transfer,status}) {
  const doc=root.ownerDocument, win=doc.defaultView;
  const handle=root.querySelector('[data-cb-drag-handle]');
  const dockButton=root.querySelector('[data-cb-dock]');
  const pinButton=root.querySelector('[data-cb-pin]');
  const sheets=()=>[...doc.querySelectorAll(sheetSelector)];
  let pair='', drag=null, owner=null, grab=null, pending=0, feedback=null, over=null;
  const allowedSheets=new WeakSet();

  function move(x,y) {
    root.style.left=clip(x,win.innerWidth-root.offsetWidth)+'px';
    root.style.top=clip(y,win.innerHeight-root.offsetHeight)+'px';
  }
  function center() {
    undock();
    root.style.width=root.style.height=root.style.left=root.style.top='';
    root.classList.remove('is-floating','is-behind');
  }
  function fit() {
    if (root.hidden || pair) return;
    if (root.style.left || root.style.width || root.style.height) move(root.offsetLeft,root.offsetTop);
  }
  const bounds=new win.ResizeObserver(fit);
  bounds.observe(root);
  win.addEventListener('resize',fit,{signal});
  function pin() {
    const pinned=root.classList.toggle('is-pinned');
    pinButton.setAttribute('aria-pressed',String(pinned));
    root.classList.remove('is-behind');
    status(pinned?'已置顶，切换角色卡时保留在前台':'已取消置顶');
  }
  doc.addEventListener('pointerdown',e=>{
    if (root.hidden) return;
    if (root.contains(e.target)) root.classList.remove('is-behind');
    else if (!pair || !e.target.closest('[data-cb-pair]')) {
      root.classList.add('is-floating');
      if (!pair && e.target.closest(sheetSelector) && !root.classList.contains('is-pinned')) root.classList.add('is-behind');
    }
  },{capture:true,signal});
  handle.onpointerdown=e=>{
    if (e.button || pair || e.target.closest('button,select,input')) return;
    grab={x:e.clientX-root.offsetLeft,y:e.clientY-root.offsetTop};
    handle.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  handle.onpointermove=e=>{
    if (!grab) return;
    root.classList.add('is-floating');
    move(e.clientX-grab.x,e.clientY-grab.y);
  };
  handle.onlostpointercapture=()=>{ grab=null; };

  const follow=new win.MutationObserver(()=>{
    if (pair && !findPair()) undock();
  });
  function undock() {
    pending++;
    follow.disconnect();
    for (const sheet of doc.querySelectorAll('[data-cb-pair]')) sheet.removeAttribute('data-cb-pair');
    pair='';
    root.classList.remove('is-docked');
    dockButton.setAttribute('aria-pressed','false');
  }
  function findPair() {
    const sheet=sheets().find(node=>targetFromSheet(node)===pair);
    sheet?.closest('.entity-sheet-window')?.setAttribute('data-cb-pair','');
    return sheet;
  }
  async function dock(target,folder,toggle=false) {
    if (toggle && pair) { undock(); fit(); return; }
    if (!target) {
      root.classList.add('show-nav');
      root.querySelector('[data-cb-target]')?.focus();
      return status('请先在左下角选择角色或棋子');
    }
    const attempt=++pending;
    const tab=api.ruleset.ui?.layout ? null : tabs[folder] || null;
    const opened=target.token ? await api.entities.openToken(target.token.id,tab) : await api.entities.openActor(target.actorId,tab);
    if (attempt!==pending || signal.aborted || root.hidden) return;
    undock();
    pair=target.ref;
    if (!opened || !findPair()) { undock(); return status('无法打开对应的角色卡'); }
    root.classList.add('is-docked');
    root.classList.remove('show-nav','is-behind','is-floating');
    dockButton.setAttribute('aria-pressed','true');
    follow.observe(doc.body,{childList:true});
  }

  function clearDrag() {
    if (!drag) return;
    drag=null;
    owner=null;
    doc.querySelector('[data-bd-custom].bd-target')?.classList.remove('bd-target');
    feedback?.clear();
    feedback=null;
    over=null;
    for (const node of doc.querySelectorAll('[data-cb-drop]')) {
      allowedSheets.delete(node);
      node.removeAttribute('data-cb-drop');
      node.removeAttribute('data-cb-blocked');
    }
  }
  function check(sheet) {
    if (sheet.dataset.sheetMode==='limited' || sheet.classList.contains('entity-template-runtime-readonly')) return null;
    return recipient(api,targetFromSheet(sheet));
  }
  function mismatch(el,row) {
    const tab=el.closest('[data-sheet-tab]')?.dataset.sheetTab;
    return !api.ruleset.ui?.layout && !!tab && !['overview',tabs[row.category]].includes(tab);
  }
  function hint(sheet,allowed,wrong=false) {
    const text=!allowed?'此角色不可接收条目':wrong?'请移到对应标签或卡片正文':
      '松开预览「'+drag.name+'」';
    if (sheet.dataset.cbDrop!==text) {
      sheet.dataset.cbDrop=text;
      sheet.toggleAttribute('data-cb-blocked',!allowed || wrong);
    }
  }
  root.addEventListener('dragstart',e=>{
    const entry=e.target.closest('[data-cb-key][draggable=true]');
    const row=entry && lookup(entry.dataset.cbKey);
    if (!row || !accepts(row,api.ruleset)) return;
    // The transfer is resolved from this window, never from untrusted drop data.
    e.dataTransfer.effectAllowed='copy';
    e.dataTransfer.setData('application/x-rpgmap-compendium',row.key);
    clearDrag();
    status('');
    drag=row;
    owner=shortcutOwner(doc);
    feedback=dragFeedback(entry,e);
    feedback.move(e,false);
    if (!pair) root.classList.add('is-floating');
    let count=0;
    for (const sheet of sheets()) {
      const valid=check(sheet);
      hint(sheet,valid);
      if (valid) { allowedSheets.add(sheet); count++; }
    }
    if (!count) status(doc.querySelector('[data-bd-custom]')?'已持有的条目可拖到战斗栏自定义位，学习请打开角色卡':'先点击右上角的并排按钮，打开可接收条目的角色卡');
  },{signal});
  doc.addEventListener('dragend',()=>{
    if (over?.hasAttribute('data-cb-blocked')) status(over.dataset.cbDrop);
    clearDrag();
  },{signal,capture:true});
  win.addEventListener('blur',clearDrag,{signal});
  for (const type of ['dragover','drop']) doc.addEventListener(type,e=>{
    if (!drag) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const receive=shortcutTarget(e.target,owner);
    const glow=doc.querySelector('[data-bd-custom].bd-target');
    if (glow && !glow.contains(e.target)) glow.classList.remove('bd-target');
    if (receive) {
      const reason=receive(drag,type==='drop');
      if (type==='dragover') {
        feedback?.move(e,!reason);
        if (!reason) e.target.closest('[data-bd-custom]').classList.add('bd-target');
        e.dataTransfer.dropEffect='copy';
      } else clearDrag();
      status(reason || (type==='dragover'?'松开关联已持有的条目':''));
      return;
    }
    const sheet=e.target.closest(sheetSelector);
    if (type==='dragover') {
      const wrong=sheet && mismatch(e.target,drag);
      if (over && over!==sheet) hint(over,allowedSheets.has(over));
      over=sheet;
      const allowed=sheet && allowedSheets.has(sheet);
      if (sheet) hint(sheet,allowed,wrong);
      feedback.move(e,!!sheet && (!allowed || wrong),sheet);
      e.dataTransfer.dropEffect=allowed && !wrong ? 'copy' : 'none';
      return;
    }
    const row=drag;
    clearDrag();
    if (!sheet) return;
    const ctx=check(sheet);
    if (!ctx) return status('请拖到有编辑权限的角色卡上');
    if (mismatch(e.target,row)) {
      return status('该标签不能接收此条目，请拖到对应标签或卡片正文');
    }
    transfer(row,ctx);
  },{signal,capture:true});
  function hide() {
    undock();
    clearDrag();
    root.classList.remove('show-nav','is-behind');
  }
  signal.addEventListener('abort',()=>{ hide(); bounds.disconnect(); },{once:true});
  return { center, fit, pin, dock, hide, undock, paired:()=>pair };
}
