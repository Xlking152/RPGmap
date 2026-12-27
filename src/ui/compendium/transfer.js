import { templatePortraitUrl } from '../rule-icon-url.js';
import { contentImageAttributes, contentReference } from '../../content/references.js';
import { readConnectionState } from '../../multiplayer/connection-state.js';
import { readRuntimeState } from '../../engine/state-access.js';
import { canPlayerLearn, checkCardApproval } from '../cards/context.js';
import { escapeHtml as esc } from '../html.js';
import { renderUiIcon } from '../icons.js';
import { artwork, copyLibraryItem } from './view.js';

export function isGm(api) {
  if (readRuntimeState(api).audienceProjection) return false;
  const connection = readConnectionState(api);
  return !connection?.connected || connection.session?.role==='gm';
}
const restricted = ctx => !ctx?.actor || ctx.actor.audienceRestricted || ctx.token?.audienceRestricted || ctx.token?.publicHealthBand;
const tokenRef=id=>'token:'+id;
const actorRef=id=>'actor:'+id;
export function targetFromSheet(sheet) {
  return sheet.dataset.tokenId ? tokenRef(sheet.dataset.tokenId) : actorRef(sheet.dataset.actorId);
}
export function recipient(api, ref) {
  const world = readRuntimeState(api).preferences?.worldV2 || api.world?.get?.();
  const current = api.selection?.getPrimaryTokenId?.();
  if (!ref) ref = current ? tokenRef(current) : actorRef(readConnectionState(api)?.session?.defaultActorId || '');
  const byToken = ref.startsWith('token:');
  const id = ref.slice(6);
  if (!id) return null;
  const token = byToken && api.tokens?.get?.(id) || null;
  if (byToken && !token) return null;
  const resolved = token && api.tokens.resolveActor(id);
  const actor = token ? resolved?.actor : world?.actors?.find(a=>a.id===id);
  const target = { ref, actor, token, actorId:token?.actorId || actor?.id,
    synthetic:!!token && (resolved?.synthetic===true || token.actorLink===false),
    sceneId:api.tokens?.getActiveSceneId?.() || world?.activeSceneId };
  if (restricted(target) || !(isGm(api) || canPlayerLearn(api,target))) return null;
  if (!token && ['monster','npc','summon'].includes(actor.type)) return null;
  return target;
}
export function personView(api,ref,selected) {
  const options = new Map([['','跟随选中的棋子']]);
  const world=readRuntimeState(api).preferences?.worldV2 || api.world.get(), gm=isGm(api);
  for (const t of api.tokens?.list?.() || []) {
    if (!t.actorId || t.audienceRestricted || t.publicHealthBand || (!gm && !api.multiplayer.canControlToken?.(t.id))) continue;
    options.set(tokenRef(t.id),`棋子 · ${t.name||t.id}`);
  }
  for (const actor of world.actors||[]) {
    if (actor.type!=='pc' || actor.audienceRestricted || (!gm && !canPlayerLearn(api,{actor}))) continue;
    options.set(actorRef(actor.id),`角色 · ${actor.name}`);
  }
  if (ref && !options.has(ref)) options.set(ref,selected?.actor?.name || '目标已不可用');
  const a=selected?.actor, name=a?.name || '选择角色';
  const who=a?.system?.identity;
  const sub = selected?.synthetic ? '独立棋子' : [who?.level?`${who.level} 级`:'',who?.className].filter(Boolean).join(' ') ||
    (a?'打开角色卡':'选择角色或棋子');
  const personal=a?.system && api.ruleset?.actor?.portrait?.describe?.(a)?.reference;
  const img=selected?.token?.texture?.src || personal || a?.img;
  const src=contentReference(img)?.kind==='asset' || /^data:image\/(png|jpeg|webp);base64,/i.test(img)
    ? img : templatePortraitUrl(a,api.ruleset);
  const face=src ? `<img draggable="false" alt="" ${contentImageAttributes(src,esc)}>` : esc(name.slice(0,1));
  return `<button type="button" data-cb-sheet ${!selected?'disabled':''} title="打开角色卡并排查看">
    <span class="cb-avatar">${face}</span><span><b>${esc(name)}</b><small>${esc(sub)}</small></span></button>
    <label title="选择接收角色">${renderUiIcon('swap',{size:16})}<select data-cb-target aria-label="选择接收角色">
    ${[...options].map(([id,text])=>`<option value="${esc(id)}"${id===ref?' selected':''}>${esc(text)}</option>`).join('')}</select></label>`;
}

const career = r=>r.category==='classes'||r.category==='archetypes';
export function accepts(row,ruleset) {
  if (career(row)) return Boolean(ruleset.presentation?.openLevelUpWizard) && row.support!=='reference';
  if (row.category==='skills') return typeof ruleset.catalogue?.compendium?.skillPlan==='function' && row.source==='ruleset';
  return ['features','items','spells','actions'].includes(row.category);
}
export function rowState(row,target,ruleset,filters={}) {
  const actor=target?.actor;
  if (!actor) return {};
  const sys=actor.system, def=ruleset.catalogue?.compendium;
  if (row.category==='spells' && def?.spellState) return def.spellState(actor,row.id,filters.spellClass);
  if (row.category==='skills') return def?.skillPlan?.(actor,row.id,target)||{};
  const match = group=>group?.some?.(item=>item.id===row.id || def?.canonicalId?.(item.id)===row.id);
  if (career(row)) {
    const owned = sys.classes?.find(c=>row.category==='classes' ? (c.classPackId||c.id)===row.id :
      (c.archetypeIds||[c.archetypeId]).includes(row.id));
    return { label:owned?`已选${owned.level?' · '+owned.level+' 级':''}`:row.support==='reference'?'仅查阅':'未选择', held:!!owned };
  }
  const group = row.category==='items' ? sys.inventory : row.category==='features'?sys.features :
    ['actions','spells'].includes(row.category)?sys.actions:null;
  if (!group) return {};
  const held=match(group);
  return { label:held?'已持有':'未持有', held };
}

function prepare(ruleset,row,target,selection) {
  if (!target) throw Error('请在左下角选择可控制的角色，或先选中棋子');
  if (!accepts(row,ruleset)) throw Error('此条目仅供查阅，无法直接添加到角色卡');
  const {actor}=target;
  const state=rowState(row,target,ruleset);
  if (row.category==='skills') {
    if (state.blocked) throw Error(state.blocked);
    if (!state.operation) throw Error(state.held?'该角色已登记此技能，保留现有等级和专精':'此角色没有可登记的技能栏');
    return state;
  }
  const grant=ruleset.actor.ruleCards?.grant?.(actor,row.category,structuredClone(row.item),selection);
  if (grant) {
    if (!grant.changed) throw Error('角色已持有相同规则，未重复添加');
    const notes=grant.rows?.flatMap(r=>[...(r.notes||[]),r.explanation]).filter(Boolean);
    return {operation:grant.operation,note:notes?.join(' · ')||'使用此条目的规则卡登记，保留原有资源和施放次数。'};
  }
  if (state.held) throw Error('角色已有此条目，未重复添加');
  if (['actions','spells'].includes(row.category)) {
    const plan=ruleset.catalogue?.compendium?.actionPlan?.(row);
    if (plan) return plan;
  }
  const item=copyLibraryItem(row,ruleset);
  if (row.category==='items') return {operation:{ type:'item.upsert', item, grant:true }, note:'添加到角色物品栏。'};
  if (row.category==='features') return {operation:{ type:'feature.upsert', feature:item }, note:'添加到职业与专长。'};
  return {action:item, note:'添加到角色动作栏，本次不施放。'};
}

function sameTarget(api,ctx) {
  const current=recipient(api,ctx.ref);
  if (!current || current.actorId!==ctx.actorId || current.synthetic!==ctx.synthetic || current.sceneId!==ctx.sceneId ||
    current.actor.system?.currentFormId!==ctx.actor.system?.currentFormId) {
    throw Error('角色、场景、形态或权限已变化，请重新预览');
  }
  return current;
}
export async function submit(api,row,previous,selection,approval) {
  const t=sameTarget(api,previous), gm=isGm(api);
  checkCardApproval(approval,!gm && api.world.get().settings?.playerSheetEditMode!=='direct');
  const plan=prepare(api.ruleset,row,t,selection);
  const address={actorId:t.actorId,...(t.token?{tokenId:t.token.id,sceneId:t.sceneId}:{})};
  if (!gm && !plan.action) {
    await api.multiplayer.requestActorEdit({ ...address,patch:{ operations:[plan.operation] },
      summaryLines:[`从合集库添加「${row.name}」`] });
  } else {
    if (!gm && approval) throw Error('该自定义动作不能作为角色卡审批项，请由 GM 添加');
    const operation=plan.action?{ type:'actor.action.upsert', payload:{...address, action:plan.action} }:
      { type:'actor.runtime.perform', payload:{...address, operation:plan.operation} };
    await api.world.performOperations([operation],{source:'compendium-browser:grant-'+row.category});
  }
  return !approval;
}

export async function previewTransfer({api,root,row,target,current,done}) {
  if (!target) throw Error('请先选择一个可控制的角色或棋子');
  if (career(row)) {
    if (!accepts(row,api.ruleset)) throw Error('此职业仅供查阅，尚不能用于升级');
    const ctx=sameTarget(api,target);
    const ok=await api.entities.previewCareer(ctx.actorId,ctx.token?.id||null,
      row.category==='classes'?row.id:row.item.baseClassId,row.category==='archetypes'?row.id:'');
    if (!ok) throw Error('无法打开此角色的升级预览');
    return;
  }
  const doc=root.ownerDocument, ruleset=api.ruleset;
  const approval=!isGm(api) && api.world.get().settings?.playerSheetEditMode!=='direct';
  const choice=ruleset.actor.ruleCards?.binding?.(row.category,row.item,target.actor)?.choice;
  const popup=doc.createElement('dialog');
  popup.className='cb-confirm';
  popup.setAttribute('aria-label','添加到角色预览');
  popup.innerHTML=`<header>${renderUiIcon('book-plus')}<b>添加到角色</b></header>
    <div class="cb-to">${artwork(row,ruleset,58)}<div><b>${esc(row.name)}</b>
    <small>接收角色　${esc(target.actor.name)}${target.synthetic?' · 独立棋子':''}</small></div></div>
    ${choice?`<label>${esc(choice.label)}<select data-cb-rule-choice><option value="">${choice.key==='castingSourceId'?'仅添加动作，稍后登记':'稍后选择'}</option>
      ${choice.options.map(([id,label])=>`<option value="${esc(id)}">${esc(label)}</option>`).join('')}</select></label>`:''}
    <p data-cb-explain role="status"></p><footer><button type="button" data-cb-cancel>取消</button>
    <button type="button" class="cb-solid" data-cb-confirm>${approval?'提交 GM 审批':'确认添加'}</button></footer>`;
  const confirm=popup.querySelector('[data-cb-confirm]'), cancel=popup.querySelector('[data-cb-cancel]');
  const note=popup.querySelector('p'), select=popup.querySelector('select');
  const selection=()=>select?.value ? {[choice.key]:select.value} : {};
  function review() {
    try {
      const plan=prepare(ruleset,row,sameTarget(api,target),selection());
      if (approval && plan.action) throw Error('该自定义动作不能作为角色卡审批项，请由 GM 添加');
      note.textContent=plan.note;
      confirm.disabled=false;
    } catch(err) { note.textContent=err.message; confirm.disabled=true; }
  }
  select?.addEventListener('change',review);
  cancel.onclick=()=>popup.close();
  popup.onkeydown=e=>e.stopPropagation();
  popup.oncancel=e=>{ if (cancel.disabled) e.preventDefault(); };
  popup.onclose=()=>popup.remove();
  confirm.onclick=async()=>{
    if (confirm.disabled || !current()) return;
    confirm.disabled=cancel.disabled=true;
    if (select) select.disabled=true;
    try {
      const applied=await submit(api,row,target,selection(),approval);
      popup.close();
      if (current()) done(applied?`已将「${row.name}」添加到${target.actor.name}`:`已向 GM 申请添加「${row.name}」`,applied);
    } catch(err) { note.textContent=err.message; cancel.disabled=false; }
  };
  doc.body.append(popup);
  review();
  popup.showModal();
  cancel.focus();
  return popup;
}
