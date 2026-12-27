import { paymentRows } from '../resource-receipt.js';
import { attackRollSummary } from '../../actions/attack-summary.js';
import { contentImageAttributes } from '../../content/references.js';
import { readRuntimeState } from '../../engine/state-access.js';
import { healthBandColor, isHealthRestricted, normalizeHealthBand, visibleTokenHealth } from '../../health/injury.js';
import { readConnectionState } from '../../multiplayer/connection-state.js';
import { canRespond, combatScope } from '../combat-hud-resources.js';
import { templatePortraitUrl } from '../rule-icon-url.js';
import { art } from './view.js';
import { button, esc, icon } from './dialog.js';
import { receiptStyle } from './attack-receipt-style.js';

const openCards = new WeakMap();
const finite = Number.isFinite;
const list = value => Array.isArray(value) ? value : [];
const statuses = new Map([
  ['pending','待审批'], ['dismissed','已取消'], ['reverted','已撤销'], ['applied','已结算'],
]);

function viewer(api) {
  const link = readConnectionState(api);
  if (!link?.connected && (link?.retainsServerState || link?.joining || link?.resuming ||
    link?.session?.role==='player' || api.isLocalWorldActive?.()===false)) return null;
  const role = link?.connected ? link.session?.role : 'offline';
  const gm = !readRuntimeState(api).audienceProjection && (role === 'gm' || role === 'offline');
  return { gm, key:JSON.stringify([role,link?.session?.userId,link?.session?.id,gm]) };
}

function portrait(token, actor, name, ruleset) {
  const source = token.texture?.src || token.img || actor?.img || actor?.prototypeToken?.texture?.src ||
    (actor && templatePortraitUrl(actor,ruleset));
  return `<span class="ar-face">${source ? `<img alt="" ${contentImageAttributes(source,esc)}>` :
    esc(Array.from(name)[0] || '？')}</span>`;
}

function weaponIcon(action,actor,ruleset) {
  const weapon = action._weaponItemId && list(actor?.system?.inventory).find(w=>w.id===action._weaponItemId);
  const id = weapon?.id || action.id;
  const artId = ruleset?.catalogue?.compendium?.canonicalId?.(id) || id;
  return art({ name:action.name, artId, icon:weapon?.icon || action.icon,
    category:weapon?'items':'actions', item:action },ruleset,35);
}

// Display only the actual roll. A natural 1, concealment or an additional
// confirmation can change the outcome, so never compare against AC here.
function total(value,base,modifier,tone='') {
  if (!finite(value)) return '';
  const sum = finite(base) && finite(modifier) && base+modifier===value;
  const parts = sum ? `${base} ${modifier<0?'−':'+'} ${Math.abs(modifier)} = ` : '';
  return `${parts}<strong class="${tone}">${value}</strong>`;
}

function outcome(checks) {
  const hits = checks.filter(c=>c.hit), crits = hits.filter(c=>c.isCrit);
  if (checks.length>1) return [`${hits.length} / ${checks.length} 命中`,hits.length?'hit':'miss'];
  return crits.length ? ['重击','crit'] : hits.length ? ['命中','hit'] : ['未命中','miss'];
}

function row(label,value) {
  return value ? `<div class="ar-row"><span>${esc(label)}</span><b>${value}</b></div>` : '';
}

function attackRows(checks,permitted) {
  if (!checks.length) return '';
  const first = checks[0];
  const pool = first.kind==='ruleset_check';
  const values = checks.length===1 ?
    total(first.total,first.natural,first.modifier,'ar-green') :
    checks.map(c=>finite(c.total)?`<strong class="${c.hit?'ar-green':'ar-gray'}">${c.total}</strong>`:'').filter(Boolean).join(' / ');
  let html = row(pool?'行动检定':'命中检定',values);
  if (first.critThreat && finite(first.confirmNatural)) {
    html+=row('重击确认',total(first.confirmTotal,first.confirmNatural,first.confirmModifier));
  }
  if (permitted && finite(first.targetValue) && checks.every(c=>c.targetValue===first.targetValue)) {
    html+=row(pool?'目标难度':'目标防御',esc([first.defenseLabel || (!pool?'AC':''),first.targetValue].filter(v=>v!=='').join(' ')));
  }
  return html;
}

function diceOf(roll) {
  return (list(roll?.keptRolls).length ? roll.keptRolls : list(roll?.rolls)).filter(finite);
}

function damageRow(target,status) {
  if (!target || !['applied','pending'].includes(status)) return '';
  const segments = list(target.damageSegments);
  const amount = status==='applied' && finite(target.appliedDamage) ? target.appliedDamage : target.totalDamage;
  if (!finite(amount) || (!segments.length && !amount)) return '';
  const one = segments.length===1 && segments[0];
  const dice = diceOf(one?.roll);
  const ordinary = one && one.rawTotal===amount && amount===one.amount && !one.minimumDamage && !one.resisted && !one.reduced
    && one.critMultiplier===1 && dice.length && /^\d*d\d+(\s*[+-]\s*\d+)*$/i.test(one.formula);
  const sum = ordinary ? dice.reduce((a,b)=>a+b,0) : null;
  const type = one?.damageType || (segments.length>1?'合计':'');
  return row((status==='pending'?'预计':'')+type+'伤害',total(amount,sum,ordinary?amount-sum:null,'ar-red'));
}

function healthLine(label,value,after,before,band) {
  let bar = '';
  if (after?.max>0) {
    const width = x=>Math.min(100,Math.max(0,x/after.max*100));
    const current = width(after.current);
    const lost = before && before.max===after.max ? Math.max(0,width(before.current)-current) : 0;
    bar=`<div class="ar-track" aria-hidden="true"><i style="width:${current}%"></i><i style="width:${lost}%"></i></div>`;
  }
  const color=band ? ` style="--ar-band:${healthBandColor(band)}"` : '';
  return `<div class="ar-life"${color}><div><b>${esc(label)}</b><span>${esc(value)}</span></div>${bar}</div>`;
}

// Keep rule-specific wound tracks, temporary HP and nonlethal descriptions
// intact. Only ordinary "current / max" pairs can be drawn as a simple bar.
function plainHp(value) {
  const m = /^(-?\d+)\s*\/\s*(\d+)$/.exec(String(value));
  return m ? {current:+m[1],max:+m[2]} : null;
}

function life(token,name,target,status) {
  if (!target) {
    const shown = visibleTokenHealth(token);
    const band = normalizeHealthBand(token.publicHealthBand);
    if (shown) return healthLine(name+' · 当前生命值',`${shown.current} / ${shown.max}`,shown,null,band);
    return band ? healthLine(name+' · 当前伤势',band,null,null,band) : '';
  }
  if (status!=='applied' || !target.beforeHealth || !target.afterHealth) return '';
  const a=plainHp(target.beforeHealth), b=plainHp(target.afterHealth);
  const pair = a && b && a.max===b.max ? `${a.current} → ${b.current}` : `${target.beforeHealth} → ${target.afterHealth}`;
  return healthLine(name+' · 生命值',pair,b,a);
}

function details(checks,target) {
  const lines=[];
  checks.forEach((check,i)=>{
    const head=checks.length>1?`第 ${i+1} 击 · `:'';
    const dice=finite(check.natural) ? [check.natural] : diceOf(check.roll);
    const formula=check.roll?.expression;
    const text=total(check.total,check.natural,check.modifier);
    const math=text ? `　${text}` : '';
    const rolled=dice.length?` [${dice.join('、')}]`:'';
    lines.push(`<div><b>${head}${outcome([check])[0]}</b>${math}</div>`);
    if (formula || rolled) lines.push(`<div>${esc(formula || '')}${esc(rolled)}</div>`);
    for (const source of list(check.modifierSources)) if (finite(source.value)) {
      lines.push(`<div>${esc(source.label)}　${source.value>0?'+':''}${source.value}</div>`);
    }
    if (check.critThreat && finite(check.confirmNatural)) {
      lines.push(`<div>重击确认　${total(check.confirmTotal,check.confirmNatural,check.confirmModifier)}</div>`);
    }
  });
  for (const seg of list(target?.damageSegments)) {
    const grouped = list(seg.criticalDice).length ? seg.criticalDice.map(d=>list(d).filter(finite)) : [diceOf(seg.roll)];
    const dice = grouped.filter(d=>d.length).map(d=>'['+d.join('、')+']').join(' + ');
    lines.push(`<div><b>${esc(seg.label || seg.damageType || '伤害')}</b>　${esc(seg.formula)} ${esc(dice)}</div>`);
    const reductions=[seg.reduced && `减伤 ${seg.reduced}`,seg.resisted && `抵抗 ${seg.resisted}`].filter(Boolean);
    if (finite(seg.amount)) lines.push(`<div>${esc([...reductions,`结算 ${seg.amount}`].join(' · '))}</div>`);
  }
  if (target?.unresolvedDR?.length) lines.push('<div>有待 GM 裁定的减伤</div>');
  return lines.length ? `<details data-receipt-details><summary>${icon('chevron-down',16)}骰子明细</summary>
    <div class="ar-dice">${lines.join('')}</div></details>` : '';
}

function checksFor(row) {
  return (list(row?.attackChecks).length?row.attackChecks:[row?.check]).filter(c=>c && typeof c.hit==='boolean');
}

function receiptInput({ resolutionId,mode,casterTokenId,targetTokenId,action,status,rollSummary,temporaryCost }) {
  const {id,name,icon,iconTone,_weaponItemId}=action || {};
  return { resolutionId,mode,casterTokenId,targetTokenId,status,action:{id,name,icon,iconTone,_weaponItemId},
    temporaryCost:temporaryCost?.label ? { name:temporaryCost.label,amount:temporaryCost.amount,free:!!temporaryCost.free } : null,
    rolls:checksFor(attackRollSummary(rollSummary)) };
}

function receiptPayments(data, req, status) {
  const rows = paymentRows(data?.resourceConsumed);
  const pending = status === 'pending';
  const cost = req.temporaryCost;
  // A player with a private opponent can lack the full combat record. In
  // that case show only their own selection, not a guessed balance or refund.
  if (cost && !rows.some(r => r.temporary)) {
    rows.push({ ...cost, temporary: true, selection: true });
  }
  return rows.map(row => {
    const label = row.free ? '免扣' : row.selection ? '关联' : pending ? '预扣' : '消耗';
    const amount = row.free ? '' : ' × ' + row.amount;
    return `<div class="ar-row ar-cost"><span>${row.temporary ? '临时修正 · ' : ''}${label}</span>
      <b>${esc(row.name + amount)}${row.balance ? `<small>${esc(row.balance)}</small>` : ''}</b></div>`;
  }).join('');
}

function receipt(api,req) {
  const user=viewer(api);
  if (!user || !req.resolutionId || !req.casterTokenId || !req.targetTokenId) return null;
  const caster=api.tokens?.get?.(req.casterTokenId), token=api.tokens?.get?.(req.targetTokenId);
  if (!caster || !token || token.audienceVisibility==='vague' || caster.audienceRestricted ||
    (!user.gm && (token.hidden || api.multiplayer?.canControlToken && !canRespond(api,caster)))) return null;
  const state=readRuntimeState(api);
  const world=state.preferences?.worldV2;
  const messages=list(state.preferences?.chatSystem?.messages);
  const record=messages.find(m=>m.type==='combat' && m.data?.kind==='action-resolution' &&
    m.data.resolutionId===req.resolutionId);
  const data=record?.data;
  const turn=data?.turnAction || messages.find(m=>m.data?.kind==='turn-receipt' && m.data.resolutionId===req.resolutionId)?.data.turnAction;
  if (record && ((record.sceneId && record.sceneId!==world?.activeSceneId) ||
    (data.sceneId && data.sceneId!==world?.activeSceneId) || data.caster?.tokenId!==req.casterTokenId)) return null;
  const raw=list(data?.targets).find(row=>(row.tokenId || row.targetId)===req.targetTokenId);
  if (record && !raw) return null;
  if (raw?.actorId && raw.actorId!==token.actorId) return null;
  if (data?.caster?.actorId && data.caster.actorId!==caster.actorId) return null;
  const findActor=t=>list(world?.actors).find(a=>a.id===t.actorId);
  const actor=api.tokens?.resolveActor?.(req.casterTokenId)?.actor || findActor(caster);
  const base=findActor(token);
  const restricted=isHealthRestricted(token,base);
  if (restricted && token.audienceVisibility!=='precise') return null;
  const opponent=restricted ? (base?.audienceRestricted?base:null) :
    api.tokens?.resolveActor?.(req.targetTokenId)?.actor || base;
  const target=restricted ? null : raw;
  const name=token.name || opponent?.name || target?.targetName || '目标';
  const who=caster.name || actor?.name || data?.caster?.name || '攻击者';
  const action=req.action;
  const checks=target ? checksFor(target) : req.rolls;
  const status=data?.status || req.status;
  const [word,tone] = status==='applied' && checks.length ? outcome(checks) :
    [status==='pending' && data?.reactionWindow && !data.reactionWindow.closed ? '等待反应' : statuses.get(status) || '已提交',status==='pending'?'pending':'normal'];
  const mode=req.mode==='custom'?'自定义':'快速';
  const more=Boolean(data && !restricted && data.targets.length>1);
  const undo=user.gm && target && status==='applied' && typeof api.chat?.undoCombat==='function';
  const content=`<div class="ar-caster">${portrait(caster,actor,who,api.ruleset)}
    <div><strong>${esc(who)}</strong><small>普通攻击 · ${mode}</small></div>
    <span class="ar-outcome ${tone}">${icon(({hit:'check',crit:'star',miss:'x',pending:'hourglass'})[tone] || 'scroll',14)}${esc(word)}</span></div>
    <div class="ar-match">${weaponIcon(action,actor,api.ruleset)}
    <b>${esc(action.name || data?.action?.name || '普通攻击')}</b>${icon('right',16)}
    ${portrait(token,opponent,name,api.ruleset)}<b>${esc(name)}</b></div>
    <div class="ar-rows">${attackRows(checks,!!target)}${damageRow(target,status)}${receiptPayments(data,req,status)}</div>
    ${turn?.forced?`<p class="ar-red">强制执行 · ${esc(turn.warning)}</p>`:''}
    ${life(token,name,target,status)}
    ${data?.refundIncomplete?`<p>${esc(data.refundNote)}</p>`:data?.resourcesRefunded?'<p>已返还消耗的资源</p>':''}
    ${!data && !checks.length?`<p>${status==='pending'?'正在等待反应或 GM 审批。':'战报详情以主持人的记录为准。'}</p>`:''}
    <div class="ar-meta">${details(checks,target)}
    ${undo?button('data-receipt-undo','撤销本次攻击','undo-2','撤销'):''}
    ${api.chat?.activate && data && (status==='pending' || more)?button('data-receipt-log','打开战斗记录','scroll',more?'全部目标':'查看记录'):''}
    </div>
    ${undo?`<div class="ar-confirm" hidden><b>撤销本次攻击？</b>
      ${data.resourceConsumed?'<label><input type="checkbox" data-receipt-refund checked> 返还已消耗的资源</label>':''}
      <div>${button('data-receipt-cancel','取消撤销','','取消')}${button('data-receipt-confirm','确认撤销','','确认撤销')}</div></div>`:''}`;
  return {content,recorded:!!record};
}

// Pure view used for snapshot checks and the first paint. Never persist this
// card or guess which combat message was appended last.
export function attackReceiptHtml(api,options) {
  return receipt(api,receiptInput(options))?.content || '';
}

function place(card,doc,win,api) {
  const w=win.innerWidth,h=win.innerHeight;
  const map=api.map?.getContainer?.()?.getBoundingClientRect?.();
  const hud=doc.querySelector('[data-combat-hud]:not([hidden])')?.getBoundingClientRect();
  const order=doc.querySelector('.bd-initiative:not([hidden])')?.getBoundingClientRect();
  const gap=w<=520?9:Math.min(44,Math.round(w*.027));
  const edge=map?.width>card.offsetWidth+gap ? Math.min(w,map.right):w;
  card.style.right=`${w-edge+gap}px`;
  const left=edge-gap-card.offsetWidth;
  const start=Math.max(10,(map?.top || 0)+10,(order?.right>left?order.bottom+8:0));
  const end=hud?.height && hud.top>start+165 && hud.right>left ? hud.top-15 : (map?.bottom || h)-12;
  const room=Math.max(151,end-start);
  card.toggleAttribute('data-receipt-compact',room<488 || w<=600);
  card.toggleAttribute('data-receipt-short',room<370);
  card.style.maxHeight=`min(${room}px,calc(100dvh - 16px))`;
  card.style.bottom=`${Math.max(8,Math.min(h-159,h-end))}px`;
}

export function showAttackReceipt(api,options) {
  const doc=options.documentNode || globalThis.document;
  if (!doc?.body) return ()=>{};
  openCards.get(doc)?.();
  const win=doc.defaultView || globalThis;
  const req=receiptInput(options);
  const owner=viewer(api)?.key, scope=combatScope(api);
  const card=doc.createElement('aside');
  card.dataset.attackReceipt='';
  card.dataset.keyboardTrap='';
  card.tabIndex=-1;
  card.setAttribute('aria-label','战斗记录');
  card.innerHTML=`<style>${receiptStyle}</style><header>${icon('scroll',18)}<strong>战斗记录</strong>
    ${button('data-receipt-close','关闭战斗记录','x')}</header>
    <div class="ar-body" aria-live="polite"></div><div role="alert" hidden></div>`;
  const body=card.querySelector('.ar-body');
  const alert=card.querySelector('[role=alert]');
  const off=[];
  let content='',recorded=false,closed=false,busy=false;
  function close() {
    if (closed) return;
    closed=true;
    off.splice(0).forEach(dispose=>dispose?.());
    openCards.delete(doc);
    card.remove();
  }
  const layout=()=>{ if (!closed) place(card,doc,win,api); };
  function refresh() {
    if (closed) return;
    if (!scope || combatScope(api)!==scope || viewer(api)?.key!==owner) return close();
    const current=receipt(api,req);
    if (!current || (recorded && !current.recorded)) return close();
    recorded=current.recorded;
    if (content===current.content) return;
    const open=body.querySelector('details')?.open;
    content=current.content;
    body.innerHTML=content;
    const details=body.querySelector('details');
    if (details && open) details.open=true;
    alert.hidden=true;
    alert.textContent='';
    layout();
  }
  const hideConfirmation=()=>{
    const box=card.querySelector('.ar-confirm');
    if (box) box.hidden=true;
    alert.hidden=true;
  };
  async function reverse() {
    if (busy || closed) return;
    refresh();
    const confirm=card.querySelector('[data-receipt-confirm]');
    if (closed || !confirm || confirm.closest('[hidden]')) return;
    busy=true;
    confirm.disabled=true;
    try {
      const refundResources=card.querySelector('[data-receipt-refund]')?.checked!==false;
      await api.chat.undoCombat({resolutionId:req.resolutionId,refundResources});
      if (!closed) {
        req.status='reverted';
        hideConfirmation();
        refresh();
        if (confirm.isConnected) close();
      }
    } catch (err) {
      if (!closed && confirm.isConnected) {
        confirm.disabled=false;
        alert.textContent=err.message || '撤销失败';
        alert.hidden=false;
      }
    } finally { busy=false; }
  }
  card.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-receipt-close')) close();
    else if (b.hasAttribute('data-receipt-log')) { close(); api.chat?.activate?.(); }
    else if (b.hasAttribute('data-receipt-undo')) {
      const box=card.querySelector('.ar-confirm');
      box.hidden=!box.hidden;
      if (!box.hidden) {
        box.querySelector('[data-receipt-cancel]').focus({preventScroll:true});
        body.scrollTop=body.scrollHeight;
      }
    } else if (b.hasAttribute('data-receipt-cancel')) hideConfirmation();
    else if (b.hasAttribute('data-receipt-confirm')) void reverse();
  });
  body.addEventListener?.('toggle',event=>{
    if (event.target.matches?.('[data-receipt-details]') && !closed) {
      if (event.target.open) event.target.scrollIntoView({block:'nearest'});
      else body.scrollTop=0;
    }
  },true);
  card.addEventListener('keydown',event=>{
    if (event.key!=='Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (card.querySelector('.ar-confirm:not([hidden])')) hideConfirmation();
    else close();
  });
  openCards.set(doc,close);
  doc.body.append(card);
  refresh();
  if (closed) return close;
  for (const type of ['chat:change','state:import','state:patch','state:commit','world:change','token:property-change',
    'token:delete','token:visibility-change','multiplayer:access','multiplayer:capabilities']) off.push(api.on?.(type,refresh));
  for (const type of ['scene:activate','scene:switch-starting','floor:change','app:destroy']) off.push(api.on?.(type,close));
  off.push(api.on?.('action:receipt',event=>{
    const {resolutionId,status}=event?.detail || event || {};
    if (resolutionId!==req.resolutionId || !['applied','dismissed','reverted'].includes(status)) return;
    req.status=status;
    refresh();
  }));
  off.push(api.on?.('action:aim-change',event=>{ if ((event?.detail || event)?.aiming) close(); }));
  for (const type of ['resize','rpg:combat-hud-layout']) {
    win.addEventListener?.(type,layout);
    off.push(()=>win.removeEventListener?.(type,layout));
  }
  return close;
}
