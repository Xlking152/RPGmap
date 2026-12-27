import { readRuntimeState } from '../../engine/state-access.js';
import { canRespond } from '../combat-hud-resources.js';
import { readConnectionState } from '../../multiplayer/connection-state.js';
import { inspectReactionOption } from '../../actions/reaction-options.js';
import { renderIconBadge } from '../icon-badge.js';
import { openDeckEditor, esc, button, icon } from './dialog.js';
import { inspectAction, actionLabel } from './turn-warning.js';

export const reactionPending = data => data?.status === 'pending' && !!data.reactionWindow && !data.reactionWindow.closed;
const title = trigger => trigger === 'spell' ? '施法反制' : '受击防御';
const result = check => check?.formula ? `${check.total} / DC ${check.dc} · ${check.success?'成功':'失败'}` : '直接生效';
const choice = card => card.trigger==='attack' ? `本次 AC +${card.acBonus}` :
  card.counterDC ? `反制 DC ${card.counterDC}` : '直接反制';

export function reactionReport(data, gm) {
  const reaction = data.reactionWindow;
  const turn = data.turnAction;
  const lines = turn ? `<div class="chat-action-meta${turn.forced?' rc-over':''}">
    ${turn.forced?'<strong>超额 · 强制执行</strong>　'+esc(turn.warning):'第 '+esc(turn.round)+' 轮 · '+esc(actionLabel(turn))}</div>` : '';
  if (!reaction) return lines;
  const entries = reaction.entries.map(e=>{
    const check = e.identification, paid = e.resourceConsumed;
    const info = check && `辨识 ${result(check)}${e.identifiedSpell?.name?' · '+e.identifiedSpell.name:''}`;
    const summary = e.status==='used' ? [e.label, e.acBonus && `AC +${e.acBonus}`,
        e.counterCheck && result(e.counterCheck), paid && `${paid.label} ×${paid.amount || 1}`,
        data.resourcesRefunded && paid && '已返还'].filter(Boolean).join(' · ') :
      ({waiting:'等待反应',queued:'等候前一击',passed:'已放弃',skipped:'已跳过'})[e.status];
    const show = reactionPending(data) && e.status==='waiting' && (gm || data.kind==='reaction-prompt');
    const outcome = Number.isInteger(e.hits) && (e.hits ? `命中 ${e.hits} 次，受到 ${e.damage} 点伤害` : '未命中');
    return `<div class="rc-log"><div class="chat-action-meta">${esc([e.actorName,info,summary,outcome].filter(Boolean).join(' · '))}</div>
      ${show ? button(`data-reaction-open="${esc(data.resolutionId)}" data-token="${esc(e.tokenId)}"`,
        gm?'代为反应':'重新打开反应','shield',gm?'代为反应':'打开反应') : ''}</div>`;
  }).join('');
  const block = `${lines}${entries}`;
  if (data.kind!=='reaction-prompt') return block;
  const status = reactionPending(data) ? '待反应' : data.status==='reverted' ? '已撤回' : data.status==='dismissed' ? '已取消' :
    data.status==='pending' ? '待 GM 审批' : reaction.countered ? '已反制' : '已结算';
  return `<details class="chat-action-card is-${esc(data.status)}" data-resolution-id="${esc(data.resolutionId)}" open>
    <summary class="chat-action-summary"><span class="chat-action-badge is-${esc(data.status)}">${status}</span>
    <strong>${title(reaction.trigger)}</strong></summary><div class="chat-action-body">${block}</div></details>`;
}

const css = `
dialog.bd-editor[data-reaction] {
  width:min(548px,96vw);
  & .rc-alert {display:flex;align-items:center;gap:12px;color:#96501d;background:#fff6e9;border-color:#f0dfc6}
  & .rc-alert.rc-magic {background:#f3f1fb;color:#66509a;border-color:#e0d9ef}
  & .rc-alert strong {font-size:16px}
  & .rc-alert svg {flex:none}
  & small {display:block;line-height:1.55;color:var(--muted);font-size:13px;overflow-wrap:anywhere}
  & [data-rc-choose] {display:flex;width:100%;text-align:left;gap:12px;justify-content:flex-start;padding:12px;margin-bottom:8px;overflow-wrap:anywhere}
  & [aria-pressed=true] {background:#f0f9f6;border-color:var(--teal);box-shadow:inset 3px 0 var(--teal)}
  & [aria-pressed=true] b {color:var(--teal)}
  & .rc-alert>div {flex:1;min-width:0;overflow-wrap:anywhere}
  & .rc-alert button {font-size:13px;flex-shrink:0}
  & .rc-detail {max-height:130px;overflow:auto;margin-top:6px;white-space:pre-line}
  & .bd-note {margin-top:13px}
  & .bd-heading {font-size:13px;color:var(--muted)}
  & footer {flex-wrap:wrap}
  & footer .bd-danger {border-color:transparent;background:transparent}
  @media(max-width:400px){& footer button {padding-inline:7px;font-size:13px} & .rc-alert {flex-wrap:wrap}}
}`;

// The server keeps the decision open. Closing a dialog changes only the
// local seen set, which is scoped by world, scene, participant and account.
export function watchReactions(api, doc, log) {
  let active, waiting = false, pending, disposed = false;
  const seen = new Set();
  function snapshot() {
    const state = readRuntimeState(api);
    const world = state.preferences?.worldV2;
    const net = readConnectionState(api);
    if (!world || !net?.connected && (net?.joining || net?.resuming || net?.retainsServerState ||
        net?.session?.role==='player' || state.audienceProjection || api.isLocalWorldActive?.()===false)) return [];
    const player = net?.connected && net.session?.role!=='gm';
    const scene = world.scenes.find(s=>s.id===world.activeSceneId);
    const rows = [];
    for (const {data} of state.preferences.chatSystem?.messages || []) {
      if (!reactionPending(data) || data.sceneId!==scene?.id ||
          data.kind!==(player?'reaction-prompt':'action-resolution')) continue;
      for (const entry of data.reactionWindow.entries) {
        if (entry.status!=='waiting') continue;
        const token = scene.tokens.find(t=>t.id===entry.tokenId);
        if (!token || token.actorId!==entry.actorId || (token.actorLink!==false)!==entry.actorLink ||
            player && !canRespond(api,token)) continue;
        const key = JSON.stringify([world.id,scene.id,net?.session?.userId,player,data.resolutionId,token.id]);
        const auto = player || !net?.connected || world.actors.find(a=>a.id===entry.actorId)?.type!=='pc';
        rows.push({ state,world,data,entry,token,key,auto });
      }
    }
    return rows;
  }
  function options(row) {
    const { state,world,entry,token } = row;
    const turn = inspectAction(api,token.id,'reaction');
    return entry.cardIds.flatMap(id=>{
      const card = world.settings?.reactionCards?.find(c=>c.id===id && c.actorId===entry.actorId);
      const option = card && inspectReactionOption(state,token.id,card,{ruleset:api.ruleset,mapPackage:api.mapPackage});
      return option?[{ ...option,card,turn,blocked:option.blocked || turn?.warning }]:[];
    });
  }
  async function decide(decision) {
    if (pending || !active) return;
    const item=active;
    const row=snapshot().find(r=>r.key===item.key);
    if (!row) return item.close();
    pending=item;
    item.dialog.inert=true;
    item.error('');
    try {
      const {sceneId,resolutionId}=row.data;
      await api.world.performOperations([{type:'scene.reaction',payload:{
        sceneId,resolutionId,tokenId:row.token.id,decision,
        ...(decision!=='pass' && {cardId:item.selected}),
      }}],{source:'combat:reaction'});
      if (decision!=='identify') item.close();
      return true;
    } catch (error) { item.error(error.message); return false }
    finally {
      pending=null; item.dialog.inert=false;
      refresh();
    }
  }
  function paint(row) {
    const item=active;
    const list=options(row);
    const selected=list.find(r=>r.card.id===item.selected && !r.blocked) || list.find(r=>!r.blocked);
    item.selected=selected?.card.id;
    const { identification:check,identifiedSpell:spell }=row.entry;
    const magic=row.data.reactionWindow.trigger==='spell';
    const headline=magic?(spell?.name || '敌方正在施放未知法术'):'你正受到一次攻击';
    const lead=magic ? check ? `辨识 ${result(check)}${spell?'':'，仍可盲反'}` :
      selected?.card.identifyDC ? selected.identifyBlocked || `可先辨识一次 · DC ${selected.card.identifyDC}` : '可直接尝试盲反' :
      '提高本次 AC，沿用攻击者的原骰点。';
    const content=`<section class="bd-panel rc-alert${magic?' rc-magic':''}">${icon(magic?'sparkles':'swords',25)}
      <div><strong>${esc(headline)}</strong><small>${esc(lead)}</small>
      ${spell?.description?`<small class="rc-detail">${esc(spell.description)}</small>`:''}</div>
      ${spell?.id?button('data-rc-reference','查看已辨识法术的规则卡','book','规则卡'):''}
      ${magic && !check && selected && !selected.identifyBlocked?button('data-rc-identify','辨识来袭法术','book','辨识'):''}</section>
      <div class="bd-heading"><strong>选择反应</strong><i class="bd-grow"></i>${esc(actionLabel(selected?.turn))}</div>
      ${list.map(({card,blocked,...option})=>`<button type="button" data-rc-choose="${esc(card.id)}" aria-pressed="${card.id===item.selected}" ${blocked?'disabled':''}>
        ${renderIconBadge({...option,category:option.type,ruleId:option.artId},{size:44,ruleset:api.ruleset})}
        <span><b>${esc(option.name)} · ${esc(choice(card))}</b><small>${esc(option.sourceLabel)} · ${esc(option.costText)}</small>
        ${blocked?`<small class="bd-danger">${esc(blocked)}</small>`:''}</span>
        <i class="bd-grow"></i>${card.id===item.selected?icon('check'):''}</button>`).join('') || '<small>没有仍可用的反应，可放弃或请 GM 直接结算。</small>'}
      <p class="bd-note">本次结算已暂停。收起后可从战斗记录重新打开。${magic && selected?.card.counterDC?'反制失败也会消耗资源。':''}</p>`;
    if (item.html===content) return;
    item.html=content;
    item.area.innerHTML=content;
    const ok=item.dialog.querySelector('[data-bd-save]');
    ok.disabled=!selected;
    ok.textContent=magic ? spell?'施放反制':'盲反' : '使用防御';
    ok.setAttribute('aria-label',ok.textContent);
    ok.title=ok.textContent;
  }
  async function reference(item) {
    const spell=snapshot().find(r=>r.key===item.key)?.entry.identifiedSpell;
    if (!spell?.id) return;
    try {
      const { loadReference }=await import('../cards/reader-actions.js');
      const { ruleset }=api;
      const id=ruleset.catalogue.compendium.canonicalId?.(spell.id) || spell.id;
      const [record,{openCardDetail}]=await Promise.all([
        loadReference(id,{api,ruleset},doc.defaultView), import('../cards/detail.js'),
      ]);
      if (active!==item || !item.dialog.open || item.reader?.open) return;
      if (!record) return item.error('当前合集库未收录该条目的完整规则卡');
      item.reader=openCardDetail(doc,{ api,ruleset,record,id,collection:record.category,item:record.item });
    } catch { item.error('无法读取规则卡，仍可继续反应') }
  }
  function open(row) {
    if (disposed || !row || pending) return;
    if (active?.key===row.key) return;
    active?.close();
    const item=openDeckEditor(doc,{title:title(row.data.reactionWindow.trigger),glyph:'shield',subtitle:row.token.name,
      ruleTitle:'等待反应',ok:'使用反应',cancelLabel:'收起',css,
      extra:button('data-rc-pass class="bd-danger"','放弃本次反应','', '放弃反应'),
      onSubmit:()=>decide('use'),
      onClose:()=>{item.reader?.close?.();if (active===item) {active=null;refresh()}}});
    if (!item) return;
    item.key=row.key;
    item.dialog.dataset.reaction=row.data.resolutionId;
    item.dialog.addEventListener('click',event=>{
      const d=event.target.closest('button')?.dataset;
      if (!d || pending) return;
      if (d.rcChoose) { item.selected=d.rcChoose; refresh() }
      if (d.rcPass!==undefined) void decide('pass');
      if (d.rcIdentify!==undefined) void decide('identify');
      if (d.rcReference!==undefined) void reference(item);
    });
    active=item; seen.add(row.key);
    paint(row);
    item.dialog.querySelector('footer [data-bd-cancel]').focus();
  }
  function refresh() {
    if (pending || disposed) return;
    const rows=snapshot();
    if (seen.size>rows.length) {
      const keys=new Set(rows.map(row=>row.key));
      for (const key of seen) if (!keys.has(key)) seen.delete(key);
    }
    if (active) {
      const row=rows.find(r=>r.key===active.key);
      if (!row) active.close();
      else if (active.dialog.open) paint(row);
      return;
    }
    if (!rows.length || doc.querySelector?.('dialog[open]')) return;
    open(rows.find(r=>r.auto && !seen.has(r.key)));
  }
  function schedule() {
    if (waiting || disposed) return;
    waiting=true;
    queueMicrotask(()=>{ waiting=false;refresh() });
  }
  function reopen(event) {
    const d=event.target.closest?.('[data-reaction-open]')?.dataset;
    if (d) open(snapshot().find(row=>row.data.resolutionId===d.reactionOpen && row.token.id===d.token));
  }
  log.addEventListener('click',reopen);
  doc.addEventListener('close',schedule,true);
  const off=['state:import','chat:change','scene:activate','multiplayer:capabilities','combat:change'].map(key=>api.on(key,schedule));
  off.push(api.on('world:change',()=>{ if (active) schedule() }));
  schedule();
  return ()=>{
    disposed=true;
    log.removeEventListener('click',reopen);
    doc.removeEventListener('close',schedule,true);
    off.forEach(stop=>stop?.());active?.close();
  };
}
