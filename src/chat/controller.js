import { escapeHtml } from '../ui/html.js';
import { previewAvoidance, groundReport } from '../actions/ui/spell-ground.js';
import { paymentRows } from '../ui/resource-receipt.js';
import { openDeckEditor } from '../ui/battle/dialog.js';
import { reactionReport, reactionPending, watchReactions } from '../ui/battle/reaction-dialog.js';
import { renderIconBadge } from '../ui/icon-badge.js';
import { ChatStore } from './store.js';
import { readRuntimeState } from '../engine/state-access.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { chatDestinations, messageChannelLabel, refreshChatDestination } from './channels.js';
import { activateSidebarPanel } from '../ui/sidebar-navigation.js';
import { damageDescription } from '../actions/health-types.js';
import { describeHealth, healthOperationPresentation, healthTypeLabel } from '../health/model.js';
import {
  applyActionResolutionToState,
  formatActionSummaryText,
  dismissResolution,
  revertActionResolutionInState,
} from '../actions/resolution.js';
import { applyActorEditPatchToState } from '../actor/edit-patch.js';

const STYLE_ID = 'rpgmap-chat-system-style';


function installStyles(documentNode) {
  if (documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpgmap-chat-panel { height:100%; display:grid; grid-template-rows:auto minmax(64px,1fr) auto; }
    .chat-panel-head,.chat-entry-head { display:flex; align-items:center; gap:7px; }
    .chat-panel-head { border-bottom:1px solid; }
    .chat-panel-head strong { flex:1; }
    .chat-panel-head button { border:0; background:transparent; cursor:pointer; }
    .chat-log { overflow:auto; display:grid; align-content:start; overscroll-behavior:contain; }
    .chat-empty { padding:18px 0; text-align:center; color:var(--ui-muted); font-size:13px; }
    .chat-entry { display:grid; min-width:0; }
    .chat-entry-text { white-space:pre-wrap; }
    .chat-damage-target { line-height:1.5; overflow-wrap:anywhere; }
    .chat-damage-target strong { display:block; }
    .chat-composer { border-top:1px solid; display:grid; }
    .chat-composer-tabs { display:flex; }
    .chat-composer-tabs button { flex:1; border:0; cursor:pointer; }
    .chat-composer-form:empty,.chat-unread-badge[hidden] { display:none; }
    .chat-unread-badge { display:inline-grid; place-items:center; height:17px; margin-left:4px; padding:0 5px; border-radius:9px; background:var(--ui-danger); color:#fff; font-size:10px; }
    .chat-composer form { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; }
    .chat-composer :is(input,select) { min-width:0; padding:7px 8px; border:1px solid; font:inherit; }
    .chat-composer button.primary { border:1px solid; padding:7px 12px; color:#fff; cursor:pointer; }
    .chat-composer button:disabled { opacity:.48; cursor:not-allowed; }
    .chat-composer .wide,.chat-selection-hint { grid-column:1/-1; font-size:12px; }
    .chat-action-card { border:1px solid var(--ui-line,#dce3e8); border-radius:var(--ui-radius,6px); background:var(--ui-surface,#fff); overflow:hidden; margin-top:4px; }
    .chat-action-card.is-pending { border-color:#d5a85d; }
    .chat-action-meta.rc-over { padding:7px; background:#fff0de; border-left:3px solid #d47b32; color:#984a1a; border-radius:4px }
    .rc-log { display:flex; align-items:center; flex-wrap:wrap; gap:6px; padding:7px 9px; background:#f1f7f5; border-radius:6px }
    .rc-log button { display:inline-flex; align-items:center; gap:5px; margin-left:auto; background:#136e64; color:white; border:0; padding:6px 9px; font-size:12px; border-radius:5px; cursor:pointer }
    .chat-action-card.is-dismissed, .chat-action-card.is-reverted { opacity:.72; background:var(--ui-surface-alt,#f5f7f9); }
    .chat-action-summary { display:flex; align-items:center; gap:6px; flex-wrap:wrap; padding:7px 10px; cursor:pointer; background:var(--ui-surface-alt,#f5f7f9); list-style:none; font-size:13px; }
    .chat-action-summary::-webkit-details-marker { display:none; }
    .chat-action-badge { display:inline-flex; align-items:center; padding:1px 7px; border-radius:999px; font-size:10px; font-weight:700; color:#fff; background:var(--ui-muted,#64717e); }
    .chat-action-badge.is-pending { background:#b77716; }
    .chat-action-badge.is-applied { background:var(--ui-success,#27815b); }
    .chat-action-badge.is-dismissed, .chat-action-badge.is-reverted { background:var(--ui-muted,#64717e); }
    .chat-action-badge.is-cost { background:#5c6bc0; }
    .chat-action-undo-box { border-top:1px dashed var(--ui-line,#dce3e8); padding:6px 0 2px; display:grid; gap:6px; font-size:12px; }
    .chat-roll-init-btn { margin-top:4px; min-height:var(--ui-btn-h-sm,28px); padding:3px 9px; border-radius:var(--ui-radius,6px); border:1px solid var(--ui-accent,#087e85); background:var(--ui-accent-soft,#e7f3f5); color:var(--ui-accent,#087e85); font:inherit; font-size:12px; font-weight:600; cursor:pointer; }
    .chat-roll-init-btn:hover { background:var(--ui-accent,#087e85); color:#fff; }
    .chat-action-badge.is-crit { background:var(--ui-danger,#b94143); }
    .chat-action-badge.is-buff { background:var(--ui-accent,#087e85); }
    .chat-action-badge.is-remove { background:#7c6370; }
    .chat-action-body { display:grid; gap:7px; padding:8px 10px; border-top:1px solid var(--ui-line,#dce3e8); font-size:12px; }
    .chat-action-target { border:1px solid var(--ui-line,#dce3e8); border-radius:var(--ui-radius,6px); padding:8px 10px; display:grid; gap:6px; }
    .chat-action-target-head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
    .chat-action-outcome-badge { display:inline-flex; align-items:center; padding:2px 9px; border-radius:999px; font-size:12px; font-weight:800; letter-spacing:.02em; color:#fff; }
    .chat-action-outcome-badge.is-hit { background:#16a34a; }
    .chat-action-outcome-badge.is-crit { background:linear-gradient(135deg,#b91c1c,#d97706); box-shadow:0 1px 4px rgba(185,28,28,.35); font-size:13px; padding:3px 10px; }
    .chat-action-outcome-badge.is-miss { background:var(--ui-muted,#64717e); border:1px solid var(--ui-danger,#b94143); }
    .chat-action-outcome-badge.is-save-pass { background:#0284c7; }
    .chat-action-outcome-badge.is-save-fail { background:var(--ui-danger,#b94143); }
    .chat-action-impact-row { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:4px 0 2px; }
    .chat-action-dmg-hero { font-size:19px; font-weight:800; line-height:1.15; color:#dc2626; font-variant-numeric:tabular-nums; }
    .chat-action-heal-hero { font-size:19px; font-weight:800; line-height:1.15; color:#16a34a; font-variant-numeric:tabular-nums; }
    .chat-action-hp-pill { display:inline-flex; align-items:center; padding:2px 8px; border-radius:999px; font-size:12px; font-weight:700; background:var(--ui-accent-soft,#e7f3f5); color:var(--ui-ink,#222c33); border:1px solid var(--ui-line,#dce3e8); font-variant-numeric:tabular-nums; }
    .chat-action-details-box { display:grid; gap:5px; padding-top:4px; border-top:1px dashed var(--ui-line,#dce3e8); }
    .chat-fvtt-roll { border:1px solid var(--ui-line,#dce3e8); border-radius:var(--ui-radius,6px); background:var(--ui-surface-alt,#f5f7f9); overflow:hidden; }
    .chat-fvtt-roll-summary { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:5px 8px; cursor:pointer; list-style:none; user-select:none; }
    .chat-fvtt-roll-summary::-webkit-details-marker { display:none; }
    .chat-fvtt-roll-summary:hover { background:var(--ui-accent-soft,#e7f3f5); }
    .chat-fvtt-roll-label { display:inline-flex; align-items:center; gap:5px; font-size:12px; font-weight:600; color:var(--ui-ink,#222c33); min-width:0; }
    .chat-fvtt-roll-caret { display:inline-block; font-size:10px; color:var(--ui-muted,#64717e); transition:transform .14s ease; }
    .chat-fvtt-roll[open] .chat-fvtt-roll-caret { transform:rotate(90deg); }
    .chat-fvtt-roll-sub { font-size:11px; font-weight:500; color:var(--ui-muted,#64717e); }
    .chat-fvtt-total { display:inline-flex; align-items:center; justify-content:center; min-width:34px; padding:2px 8px; border-radius:var(--ui-radius-sm,4px); border:1px solid var(--ui-line,#dce3e8); background:var(--ui-surface,#fff); font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:15px; font-weight:800; color:var(--ui-ink,#222c33); font-variant-numeric:tabular-nums; }
    .chat-fvtt-total.is-crit { border-color:#16a34a; color:#15803d; background:#f0fdf4; }
    .chat-fvtt-total.is-fumble { border-color:#dc2626; color:#b91c1c; background:#fef2f2; }
    .chat-fvtt-total.is-damage { border-color:#fecaca; color:#b91c1c; background:#fff5f5; }
    .chat-fvtt-roll-detail { display:grid; gap:5px; padding:6px 8px 7px; border-top:1px dashed var(--ui-line,#dce3e8); background:var(--ui-surface,#fff); }
    .chat-fvtt-dice-tray { display:flex; flex-wrap:wrap; align-items:center; gap:5px; }
    .chat-fvtt-die-group-label { font-size:11px; font-weight:600; color:var(--ui-muted,#64717e); }
    .chat-fvtt-die { display:inline-flex; align-items:center; justify-content:center; gap:3px; min-width:26px; height:24px; padding:0 6px; border-radius:var(--ui-radius-sm,4px); border:1px solid var(--ui-line-strong,#c5cfd7); background:var(--ui-surface-alt,#f5f7f9); font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:12px; font-weight:800; color:var(--ui-ink,#222c33); box-shadow:inset 0 -1px 0 rgba(15,23,42,.08); }
    .chat-fvtt-die-sides { font-size:10px; font-weight:600; color:var(--ui-muted,#64717e); }
    .chat-fvtt-die.is-max { border-color:#16a34a; background:#dcfce7; color:#15803d; }
    .chat-fvtt-die.is-min { border-color:#dc2626; background:#fee2e2; color:#b91c1c; }
    .chat-action-meta { color:var(--ui-muted,#64717e); font-size:12px; line-height:1.45; overflow-wrap:anywhere; }
    .chat-action-formula { font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:12px; line-height:1.45; color:var(--ui-ink,#222c33); background:var(--ui-surface-alt,#f5f7f9); border:1px solid var(--ui-line,#dce3e8); border-radius:var(--ui-radius-sm,4px); padding:4px 7px; overflow-wrap:anywhere; }
    .chat-action-route { font-weight:700; font-size:13px; color:var(--ui-ink,#222c33); }
    .chat-action-breakdown { font-size:12px; line-height:1.45; color:var(--ui-muted,#64717e); padding:3px 6px 3px 8px; border-left:2px solid var(--ui-line,#dce3e8); display:flex; flex-wrap:wrap; align-items:center; gap:4px 6px; overflow-wrap:anywhere; }
    .chat-action-breakdown-chip { font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:11px; background:var(--ui-surface-alt,#f5f7f9); border:1px solid var(--ui-line,#dce3e8); border-radius:var(--ui-radius-sm,4px); padding:1px 5px; color:var(--ui-ink,#222c33); }
    .chat-action-badges { display:flex; flex-wrap:wrap; gap:4px; }
    .chat-action-review-row { display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-top:2px; font-size:11px; }
    .chat-action-review-row input[type="number"] { width:68px; padding:2px 5px; border:1px solid var(--ui-line,#dce3e8); border-radius:4px; font:inherit; }
    .chat-action-terrain { border-top:1px dashed var(--ui-line,#dce3e8); padding-top:6px; font-size:11px; display:grid; gap:4px; }
    .chat-action-actions { display:flex; gap:6px; padding-top:4px; }
    .chat-action-actions button { padding:5px 10px; border-radius:5px; border:1px solid var(--ui-line,#dce3e8); background:var(--ui-surface,#fff); cursor:pointer; font:inherit; font-size:12px; }
    .chat-action-actions button.primary { background:var(--ui-accent,#087e85); border-color:var(--ui-accent,#087e85); color:#fff; }
    .chat-action-actions button:disabled { opacity:.5; cursor:not-allowed; }
    .chat-roll-pending { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 10px; border:1px dashed var(--ui-accent,#087e85); border-radius:7px; background:var(--ui-surface-alt,#f5f7f9); font-size:12px; color:var(--ui-muted,#64717e); }
    .chat-roll-pending-status { font-weight:700; color:var(--ui-accent,#087e85); animation:rpgmap-roll-pulse 1.1s ease-in-out infinite; }
    @keyframes rpgmap-roll-pulse { 0%,100% { opacity:1; } 50% { opacity:.45; } }
  `;
  documentNode.head.append(style);
}

function timeLabel(iso) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function entryLabel(type) {
  if (type === 'combat') return '战斗';
  if (type === 'damage') return '伤害';
  if (type === 'healing') return '恢复';
  if (type === 'roll') return '检定';
  if (type === 'chat') return '消息';
  return '系统';
}

export function messagesForChannel(messages, channel) {
  if (channel === 'combat') return messages.filter(message => ['combat', 'damage', 'healing', 'roll'].includes(message.type));
  if (channel === 'chat' || channel === 'system') return messages.filter(message => message.type === channel);
  return messages;
}

function healthTargetsHtml(data) {
  const targets = Array.isArray(data?.targets) ? data.targets : [];
  return targets.map(target => `<div class="chat-damage-target"><strong>${escapeHtml(target.actorName || '角色')}</strong><span>${escapeHtml(target.before || '—')} → ${escapeHtml(target.after || '—')}</span>${target.status ? `<br><span>${escapeHtml(target.status)}</span>` : ''}${Number(target.overflow) > 0 ? `<br><span>${escapeHtml(target.overflowText || `${target.overflow} 点未生效`)}</span>` : ''}</div>`).join('');
}

function operationFormHtml(operation, selectedCount, ruleset) {
  const config = healthOperationPresentation(operation, { ruleset });
  const types = config.types || [];
  const options = types.map(option => `<option value="${escapeHtml(option.id)}" ${String(option.id) === String(config.defaultType) ? 'selected' : ''}>${escapeHtml(option.label || option.id)}</option>`).join('');
  const prefix = operation === 'damage' ? 'damage' : 'healing';
  const label = prefix === 'damage' ? '伤害' : '恢复';
  return `<form class="chat-${prefix}-form" data-chat-${prefix}-form><input type="number" required min="1" step="1" aria-label="${label}数值" placeholder="${escapeHtml(config.inputPlaceholder || '数值')}" data-${prefix}-amount><select aria-label="${label}类型" data-${prefix}-type>${options}</select><button class="primary wide" type="submit" ${selectedCount ? '' : 'disabled'} title="${escapeHtml(config.help || '')}"></button><div class="chat-selection-hint" role="status">请先选择至少一个可控制的 Token。</div></form>`;
}

export async function sendChatDraft(input, append) {
  const draft = input.value;
  if (input.form.hasAttribute('aria-busy') || !draft.trim()) return false;
  const submit = input.form.querySelector('button');
  input.form.setAttribute('aria-busy', 'true');
  submit.disabled = true;
  try {
    const sent = append('chat', draft.trim());
    if (await Promise.resolve(sent) === false) return false;
    if (input.value === draft) input.value = '';
    return true;
  } finally {
    input.form.removeAttribute('aria-busy');
    submit.disabled = false;
  }
}

function dieClasses(die) {
  const classes = ['chat-die'];
  if (die?.dropped) classes.push('is-dropped');
  if (die?.exploded) classes.push('is-exploded');
  if (die?.isExplodedRoll) classes.push('is-exploded-roll');
  if (die?.success) classes.push('is-success');
  if (die?.critSuccess) classes.push('is-crit-success');
  if (die?.critFail) classes.push('is-crit-fail');
  return classes.join(' ');
}

function renderSingleRollCard(roll, evaluation, { label = '', blind = false, tokenId = '', rollKind = '', canApplyInitiative = false } = {}) {
  const formula = roll?.normalized || roll?.expression || '';
  const isSuccessPool = evaluation?.successCount !== null && evaluation?.successCount !== undefined;
  const displayTotal = isSuccessPool ? evaluation.successCount : roll?.total;
  const totalUnit = isSuccessPool ? '<small>成功</small>' : '';
  const badge = evaluation?.badge;
  const badgeText = evaluation?.label && !(isSuccessPool && !evaluation.target && evaluation.outcome === 'success_pool')
    ? evaluation.label
    : '';
  const metaParts = [];
  if (evaluation?.modeLabel) metaParts.push(evaluation.modeLabel);
  if (evaluation?.detail) metaParts.push(evaluation.detail);
  const terms = Array.isArray(roll?.terms) ? roll.terms : [];
  const termsHtml = terms.map(term => {
    if (term?.kind === 'dice') {
      const prefix = term.sign < 0 ? '-' : '';
      const expr = `${prefix}${term.expression || `${term.count}d${term.sides}`}`;
      const diceList = Array.isArray(term.dice) && term.dice.length
        ? term.dice.map(die => `<span class="${dieClasses(die)}" title="${escapeHtml([
          die.dropped ? '已丢弃' : '已保留',
          die.exploded ? '触发爆骰' : '',
          die.isExplodedRoll ? '爆骰重掷' : '',
          die.success ? '成功' : '',
          die.critSuccess ? '最大点数' : '',
          die.critFail ? '最小点数' : '',
        ].filter(Boolean).join(' · '))}">${escapeHtml(String(die.value))}${die.exploded ? '!' : ''}</span>`).join('')
        : (Array.isArray(term.rolls) ? term.rolls : []).map(val => `<span class="chat-die">${escapeHtml(String(val))}</span>`).join('');
      return `<div class="chat-roll-term"><span class="chat-roll-term-expr">${escapeHtml(expr)}</span>${diceList}</div>`;
    }
    if (term?.kind === 'modifier') {
      const signed = `${term.sign < 0 ? '-' : '+'}${Math.abs(Number(term.value ?? term.subtotal) || 0)}`;
      return `<div class="chat-roll-term"><span class="chat-roll-term-expr">修正 ${escapeHtml(signed)}</span></div>`;
    }
    return '';
  }).join('');
  const initBtn = canApplyInitiative && rollKind === 'initiative' && tokenId && Number.isFinite(Number(roll?.total))
    ? `<button type="button" class="chat-roll-init-btn" data-roll-apply-init="${escapeHtml(tokenId)}" data-init-value="${escapeHtml(String(Number(roll.total)))}">写入先攻 (${escapeHtml(String(Number(roll.total)))})</button>`
    : '';

  return `<details class="chat-roll-card">
    <summary class="chat-roll-summary">
      ${blind ? '<span class="chat-roll-badge is-blind">暗骰</span>' : ''}
      ${label ? `<span class="chat-roll-label">${escapeHtml(label)}</span>` : ''}
      <code class="chat-roll-formula">${escapeHtml(formula)}</code>
      ${badgeText ? `<span class="chat-roll-badge ${badge ? `is-${escapeHtml(badge)}` : ''}">${escapeHtml(badgeText)}</span>` : ''}
      <strong class="chat-roll-total">${escapeHtml(String(displayTotal ?? ''))}${totalUnit}</strong>
    </summary>
    <div class="chat-roll-details">
      ${termsHtml || (Array.isArray(roll?.rolls) && roll.rolls.length ? `<div class="chat-roll-term">${roll.rolls.map(val => `<span class="chat-die">${escapeHtml(String(val))}</span>`).join('')}</div>` : '')}
      ${metaParts.length ? `<div class="chat-roll-meta">${escapeHtml(metaParts.join(' · '))}</div>` : ''}
    </div>
  </details>${initBtn}`;
}

export function rollCardsHtml(data, { canApplyInitiativeFor = null } = {}) {
  if (!data || typeof data !== 'object') return '';
  const blind = data.visibility === 'gm';
  const tokenId = data.tokenId ? String(data.tokenId) : '';
  const rollKind = data.rollKind ? String(data.rollKind) : '';
  const canApplyInit = Boolean(tokenId && rollKind === 'initiative' && (typeof canApplyInitiativeFor === 'function' ? canApplyInitiativeFor(tokenId) : canApplyInitiativeFor === true));
  if (data.roll && typeof data.roll === 'object') {
    return renderSingleRollCard(data.roll, data.evaluation || data.roll.evaluation || null, {
      label: data.label || data.roll.label || '',
      blind,
      tokenId,
      rollKind,
      canApplyInitiative: canApplyInit,
    });
  }
  if (Array.isArray(data.results) && data.results.length) {
    const cards = data.results.map(item => renderSingleRollCard(item, item.evaluation || null, {
      label: item.label || data.label || '',
      blind,
    })).join('');
    return `<div class="chat-roll-list">${cards}</div>`;
  }
  return '';
}

const ACTION_STATUS_LABELS = Object.freeze({
  pending: '待审批',
  applied: '已结算',
  dismissed: '已取消',
  reverted: '已撤回',
});

const ACTION_CATEGORY_LABELS = Object.freeze({
  attack: '攻击',
  spell: '法术',
  ability: '能力',
  item: '物品',
});

const SAVE_ABILITY_LABELS = Object.freeze({
  fort: '强韧',
  ref: '反射',
  will: '意志',
});

const DEFENSE_STAT_LABELS = Object.freeze({
  ac: 'AC',
  cmd: 'CMD',
  touchAc: '接触 AC',
  ranged_touch: '接触 AC',
  flatFootedAc: '措手不及 AC',
  rangedAc: '远程 AC',
  meleeAc: '近战 AC',
});

function formatSignedMod(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '+ 0';
  const rounded = Math.trunc(num);
  return rounded >= 0 ? `+ ${rounded}` : `- ${Math.abs(rounded)}`;
}

function formatActionRollText(roll) {
  if (!roll || typeof roll !== 'object') return '';
  const expr = roll.normalized || roll.expression || '';
  const dice = Array.isArray(roll.rolls) && roll.rolls.length ? ` [${roll.rolls.join(', ')}]` : '';
  return `${expr}${dice} = ${roll.total ?? ''}`.trim();
}

function formatCheckFormulaLines(check) {
  if (!check || typeof check !== 'object') return [];
  const lines = [];
  if (check.kind === 'attack') {
    const natural = check.natural ?? (Array.isArray(check.roll?.rolls) ? check.roll.rolls[0] : null);
    const total = check.total ?? check.roll?.total;
    const modifier = Number.isFinite(Number(check.modifier))
      ? Number(check.modifier)
      : (natural !== null && total !== undefined && total !== null && Number.isFinite(Number(total) - Number(natural))
        ? Number(total) - Number(natural)
        : null);
    const defenseLabel = check.defenseLabel || DEFENSE_STAT_LABELS[check.defenseStat] || 'AC';
    const targetValue = check.targetValue;
    const outcomeText = !check.hit
      ? (Number(natural) === 1 ? '未命中（自然 1）' : '未命中')
      : check.isCrit
        ? `重击 ×${check.critMultiplier || 2}`
        : check.critThreat && !check.critConfirmed
          ? '命中（重击未确认）'
          : '命中';
    if (natural !== null && natural !== undefined && total !== undefined && total !== null && targetValue !== undefined && targetValue !== null) {
      let modText = '';
      if (Number.isFinite(Number(check.situationalBonus)) && Number(check.situationalBonus) !== 0 && Number.isFinite(Number(check.baseModifier))) {
        const sitLabel = check.situationalLabel || '临时修正';
        modText = `${formatSignedMod(check.baseModifier)} ${formatSignedMod(check.situationalBonus)}(${sitLabel}) `;
      } else if (modifier !== null) {
        modText = `${formatSignedMod(modifier)} `;
      }
      lines.push(`d20 [${natural}] ${modText}= ${total} vs ${defenseLabel} ${targetValue} → ${outcomeText}`);
    } else {
      const parts = [];
      if (check.label) parts.push(check.label);
      if (check.roll) parts.push(`检定 ${formatActionRollText(check.roll)}`);
      if (parts.length) lines.push(parts.join(' · '));
    }
    if (check.ride) lines.push(`骑乘战斗 · 骑术 [${check.ride.natural}] → ${check.ride.total} vs ${check.total} · ${check.ride.avoided?'避开':'未避开'}`);
    for (const save of check.riderSaves || []) {
      lines.push(`${save.name} · ${SAVE_ABILITY_LABELS[save.ability] || '豁免'} d20 [${save.natural}] → ${save.total} vs DC ${save.dc} · ${save.passed?'成功':'失败'}`);
    }
    if (check.confirmRoll) {
      const cNatural = check.confirmNatural ?? (Array.isArray(check.confirmRoll.rolls) ? check.confirmRoll.rolls[0] : null);
      const cTotal = check.confirmTotal ?? check.confirmRoll.total;
      const cModifier = Number.isFinite(Number(check.confirmModifier))
        ? Number(check.confirmModifier)
        : (cNatural !== null && cTotal !== undefined && cTotal !== null && Number.isFinite(Number(cTotal) - Number(cNatural))
          ? Number(cTotal) - Number(cNatural)
          : modifier);
      const cOutcome = check.critConfirmed ? '确认' : '未确认';
      if (cNatural !== null && cNatural !== undefined && cTotal !== undefined && cTotal !== null && targetValue !== undefined && targetValue !== null) {
        lines.push(`重击确认：d20 [${cNatural}] ${cModifier !== null ? `${formatSignedMod(cModifier)} ` : ''}= ${cTotal} vs ${defenseLabel} ${targetValue} → ${cOutcome}`);
      } else {
        lines.push(`重击确认：${formatActionRollText(check.confirmRoll)} → ${cOutcome}`);
      }
    }
    return lines;
  }
  if (check.kind === 'save') {
    const abilityLabel = SAVE_ABILITY_LABELS[check.saveAbility] || check.saveAbility || '豁免';
    const natural = check.natural ?? (Array.isArray(check.roll?.rolls) ? check.roll.rolls[0] : null);
    const total = check.total ?? check.roll?.total;
    const modifier = Number.isFinite(Number(check.modifier))
      ? Number(check.modifier)
      : (natural !== null && total !== undefined && total !== null && Number.isFinite(Number(total) - Number(natural))
        ? Number(total) - Number(natural)
        : 0);
    const dc = check.dc ?? check.targetValue;
    const outcomeText = check.saveSucceeded
      ? (check.saveOutcome === 'half' ? '成功(减半)' : check.saveOutcome === 'partial' ? '成功(部分)' : '成功(免伤)')
      : '失败(全伤)';
    if (natural !== null && natural !== undefined && total !== undefined && total !== null && dc !== undefined && dc !== null) {
      lines.push(`${abilityLabel} d20 [${natural}] ${formatSignedMod(modifier)} = ${total} vs DC ${dc} → ${outcomeText}`);
    } else if (check.label) {
      lines.push(check.label);
    }
    return lines;
  }
  const fallback = [];
  if (check.label) fallback.push(check.label);
  if (check.roll) fallback.push(`检定 ${formatActionRollText(check.roll)}`);
  if (fallback.length) lines.push(fallback.join(' · '));
  return lines;
}

function segmentDice(seg) {
  if (Array.isArray(seg.criticalDice)) return seg.criticalDice.filter(Array.isArray).flat();
  return Array.isArray(seg.roll?.rolls) ? seg.roll.rolls : [];
}

function formatDamageSegmentLine(seg, ruleset) {
  const label = seg.label || '伤害';
  const formula = seg.roll?.normalized || seg.roll?.expression || seg.formula || '';
  const dice = Array.isArray(seg.roll?.rolls) && seg.roll.rolls.length ? ` [${seg.roll.rolls.join(', ')}]` : '';
  const rawTotal = Number.isFinite(Number(seg.rawTotal)) ? Number(seg.rawTotal) : seg.roll?.total;
  const parts = [];
  const hasSit = Number.isFinite(Number(seg.situationalBonus)) && Number(seg.situationalBonus) !== 0;
  const rerolls = Array.isArray(seg.criticalTotals) && seg.criticalTotals.length > 1;
  if (rerolls) {
    const amounts = seg.criticalTotals.map(Number);
    parts.push(`${formula} · 重击分次 ${amounts.join(' + ')} = ${amounts.reduce((sum, n) => sum + n, 0)}`);
  } else if (formula || dice) {
    const sitText = hasSit ? ` ${formatSignedMod(seg.situationalBonus)}(${seg.situationalLabel || '临时修正'})` : '';
    parts.push(`${formula}${dice}${sitText}${rawTotal !== undefined && rawTotal !== null ? ` = ${rawTotal}` : ''}`.trim());
  } else if (rawTotal !== undefined && rawTotal !== null) {
    parts.push(String(rawTotal));
  }
  const mults = [];
  if (!rerolls && Number(seg.critMultiplier) > 1) mults.push(`×${seg.critMultiplier} 重击`);
  if (Number(seg.saveMultiplier) !== 1 && Number.isFinite(Number(seg.saveMultiplier))) mults.push(`×${seg.saveMultiplier} 豁免`);
  if (mults.length) parts.push(mults.join(' '));
  if (seg.minimumDamage) parts.push('最低 1 点非致命伤害');
  if (seg.reduced) parts.push(`物理减伤 −${seg.reduced}`);
  if (seg.resisted) parts.push(`能量抗力 −${seg.resisted}`);
  const tags = damageDescription(seg, ruleset);
  const exprText = parts.join(' ');
  const finalAmount = seg.amount ?? rawTotal ?? 0;
  return `${label}：${exprText ? `${exprText} → ` : ''}${finalAmount}${tags ? ` (${tags})` : ''}`;
}

function formatCheckBreakdownHtml(check) {
  if (!check || typeof check !== 'object') return '';
  if (check.kind !== 'attack' && check.kind !== 'save') return '';
  const natural = check.natural ?? (Array.isArray(check.roll?.rolls) ? check.roll.rolls[0] : null);
  const total = check.total ?? check.roll?.total;
  const modifier = Number.isFinite(Number(check.modifier))
    ? Number(check.modifier)
    : (natural !== null && total !== undefined && total !== null && Number.isFinite(Number(total) - Number(natural))
      ? Number(total) - Number(natural)
      : null);
  const parts = [];
  if (natural !== null && natural !== undefined) {
    parts.push(`<span class="chat-action-breakdown-chip">骰面 d20: ${escapeHtml(String(natural))}</span>`);
  }
  const sources = Array.isArray(check.modifierSources) ? check.modifierSources.filter(s => s && Number(s.value) !== 0) : [];
  if (sources.length > 0) {
    const modHeader = modifier !== null ? `<span>加值 ${escapeHtml(formatSignedMod(modifier).replace(/\s+/g, ''))}：</span>` : '<span>加值来源：</span>';
    const chips = sources.map(src => {
      const val = Math.trunc(Number(src.value) || 0);
      const valText = val >= 0 ? `+${val}` : `${val}`;
      const typeSuffix = src.type ? `·${src.type}` : '';
      return `<span class="chat-action-breakdown-chip">${escapeHtml(String(src.label || '修正'))}${escapeHtml(typeSuffix)} ${escapeHtml(valText)}</span>`;
    }).join('');
    parts.push(`${modHeader}${chips}`);
  } else if (modifier !== null) {
    parts.push(`<span class="chat-action-breakdown-chip">总加值 ${escapeHtml(formatSignedMod(modifier).replace(/\s+/g, ''))}</span>`);
  }
  if (!parts.length) return '';
  return `<div class="chat-action-breakdown">${parts.join('')}</div>`;
}

function inferDieSides(formula, fallback = null) {
  const text = String(formula || '');
  const match = text.match(/\d*d(\d+)/i);
  if (match) return Number(match[1]);
  return fallback;
}

function renderFvttDiceTrayHtml(rolls, sides, label = '各骰点数') {
  const list = Array.isArray(rolls) ? rolls.filter(v => Number.isFinite(Number(v))).map(Number) : [];
  if (!list.length) return '';
  const dieSides = Number.isFinite(Number(sides)) && Number(sides) > 1 ? Number(sides) : null;
  const diceHtml = list.map((val, idx) => {
    const cls = dieSides && val === dieSides ? ' is-max' : (val === 1 ? ' is-min' : '');
    const sidesTag = dieSides ? `<span class="chat-fvtt-die-sides">d${dieSides}</span>` : '';
    return `<span class="chat-fvtt-die${cls}" data-fvtt-die-index="${idx}" data-fvtt-die-value="${val}">${sidesTag}<span>${escapeHtml(String(val))}</span></span>`;
  }).join('');
  return `<div class="chat-fvtt-dice-tray" data-fvtt-dice-tray><span class="chat-fvtt-die-group-label">${escapeHtml(label)}</span>${diceHtml}</div>`;
}

function renderFvttCheckRollHtml(check, checkLines, checkBreakdownHtml, prefix = '') {
  if (!checkLines.length && !checkBreakdownHtml) return '';
  const natural = check.natural ?? (Array.isArray(check.roll?.rolls) ? check.roll.rolls[0] : null);
  const total = check.total ?? check.roll?.total;
  const isAttack = check.kind === 'attack';
  const isSave = check.kind === 'save';
  const rollTitle = isAttack
    ? prefix + '攻击检定'
    : isSave
      ? `${SAVE_ABILITY_LABELS[check.saveAbility] || check.saveAbility || '豁免'}检定`
      : (check.label || '检定');
  const targetHint = isAttack && check.targetValue !== undefined && check.targetValue !== null
    ? `vs ${check.defenseLabel || DEFENSE_STAT_LABELS[check.defenseStat] || 'AC'} ${check.targetValue}`
    : isSave && (check.dc ?? check.targetValue) !== undefined && (check.dc ?? check.targetValue) !== null
      ? `vs DC ${check.dc ?? check.targetValue}`
      : '';
  const rolls = Array.isArray(check.roll?.rolls) && check.roll.rolls.length
    ? check.roll.rolls
    : (natural !== null && natural !== undefined ? [natural] : []);
  const sides = inferDieSides(check.roll?.normalized || check.roll?.expression, (isAttack || isSave) ? 20 : null);
  const totalCls = (sides === 20 && Number(natural) === 20) || check.isCrit
    ? ' is-crit'
    : (sides === 20 && Number(natural) === 1 ? ' is-fumble' : '');
  const totalText = total !== undefined && total !== null ? String(total) : (check.label || '—');
  const primaryDiceTray = renderFvttDiceTrayHtml(rolls, sides, '检定骰面');
  const confirmRolls = Array.isArray(check.confirmRoll?.rolls) && check.confirmRoll.rolls.length
    ? check.confirmRoll.rolls
    : (check.confirmNatural !== undefined && check.confirmNatural !== null ? [check.confirmNatural] : []);
  const confirmTray = confirmRolls.length ? renderFvttDiceTrayHtml(confirmRolls, 20, '重击确认骰面') : '';
  return `<details class="chat-fvtt-roll" data-fvtt-roll="check">
    <summary class="chat-fvtt-roll-summary" title="点击展开查看每颗骰子点数与加值明细">
      <span class="chat-fvtt-roll-label"><span class="chat-fvtt-roll-caret" aria-hidden="true">▸</span><span>${escapeHtml(rollTitle)}</span>${targetHint ? `<span class="chat-fvtt-roll-sub">${escapeHtml(targetHint)}</span>` : ''}</span>
      <span class="chat-fvtt-total${totalCls}" data-fvtt-roll-total>${escapeHtml(totalText)}</span>
    </summary>
    <div class="chat-fvtt-roll-detail">
      ${primaryDiceTray}
      ${confirmTray}
      ${checkLines.map(line => `<div class="chat-action-formula">${escapeHtml(line)}</div>`).join('')}
      ${checkBreakdownHtml}
    </div>
  </details>`;
}

function formatDamageBreakdownHtml(seg) {
  if (!seg || typeof seg !== 'object') return '';
  const parts = [];
  const dice = segmentDice(seg);
  if (dice.length > 0) {
    parts.push(`<span class="chat-action-breakdown-chip">骰面 [${escapeHtml(dice.join(', '))}]</span>`);
  }
  if (Number.isFinite(Number(seg.statusDamageBonus)) && Number(seg.statusDamageBonus) !== 0) {
    const val = Math.trunc(Number(seg.statusDamageBonus));
    parts.push(`<span class="chat-action-breakdown-chip">状态伤害 ${val >= 0 ? `+${val}` : val}</span>`);
  }
  if (Number.isFinite(Number(seg.situationalBonus)) && Number(seg.situationalBonus) !== 0) {
    const val = Math.trunc(Number(seg.situationalBonus));
    parts.push(`<span class="chat-action-breakdown-chip">${escapeHtml(seg.situationalLabel || '临时修正')} ${val >= 0 ? `+${val}` : val}</span>`);
  }
  if (!parts.length) return '';
  return `<div class="chat-action-breakdown">${parts.join('')}</div>`;
}

function renderFvttDamageRollHtml(seg, ruleset) {
  const line = formatDamageSegmentLine(seg, ruleset);
  const breakdown = formatDamageBreakdownHtml(seg);
  const label = seg.label || '伤害';
  const formula = seg.roll?.normalized || seg.roll?.expression || seg.formula || '';
  const tags = damageDescription(seg, ruleset);
  const rolls = segmentDice(seg);
  const sides = inferDieSides(formula, null);
  const diceTray = renderFvttDiceTrayHtml(rolls, sides, '伤害骰面');
  const finalAmount = seg.amount ?? seg.rawTotal ?? seg.roll?.total ?? 0;
  const multHint = seg.criticalTotals?.length > 1 ? `重击分掷 ${seg.criticalTotals.length} 次` : Number(seg.critMultiplier) > 1 ? `×${seg.critMultiplier} 重击` : (Number(seg.saveMultiplier) !== 1 && Number.isFinite(Number(seg.saveMultiplier)) ? `×${seg.saveMultiplier} 豁免` : '');
  const subParts = [tags, multHint].filter(Boolean).join(' · ');
  return `<details class="chat-fvtt-roll" data-fvtt-roll="damage">
    <summary class="chat-fvtt-roll-summary" title="点击展开查看每颗骰子点数与伤害明细">
      <span class="chat-fvtt-roll-label"><span class="chat-fvtt-roll-caret" aria-hidden="true">▸</span><span>${escapeHtml(label)}</span>${subParts ? `<span class="chat-fvtt-roll-sub">${escapeHtml(subParts)}</span>` : ''}</span>
      <span class="chat-fvtt-total is-damage" data-fvtt-roll-total>${escapeHtml(String(finalAmount))}</span>
    </summary>
    <div class="chat-fvtt-roll-detail">
      ${diceTray}
      <div class="chat-action-formula">${escapeHtml(line)}</div>
      ${breakdown}
    </div>
  </details>`;
}

function terrainLabel(terrain) {
  const area = terrain.areaSnapshot;
  if (area?.destructionVersion !== 2) return '破坏值 ' + (terrain.damageValue || 0);
  if (terrain.destructionTier === 'L0') {
    if (area.pitDepthMeters) return '造坑，深度至少 ' + area.pitDepthMeters + ' 米';
    return area.deepenMeters ? '已有坑洞加深 ' + area.deepenMeters + ' 米' : '炸成坑洞';
  }
  if (terrain.destructionTier === 'L1') return '炸成废墟';
  return '破坏 ' + (area.destructionLayers || 1) + ' 层';
}

function fallReport(data) {
  const falls = data.undoSnapshot?.falls;
  if (!Array.isArray(falls) || !falls.length) return '';
  const names = new Map(data.targets?.map(t => [t.tokenId, t.targetName]));
  const lines = falls.map(f => (names.get(f.tokenId) || f.tokenId) + ' ' + f.fallHeightMeters + ' 米');
  return `<div class="chat-action-meta">坠落（伤害手算） · ${escapeHtml(lines.join('、'))}</div>`;
}

// Leaving the preview untouched must preserve the rolled damage segments,
// including wards and other protections that spend on impact.
export function reviewOverrides(card) {
  const rows = [];
  for (const row of card.querySelectorAll('[data-action-target-row]')) {
    const override = {};
    const skip = row.querySelector('[data-action-skip]');
    if (skip && skip.checked !== skip.defaultChecked) override.skip = skip.checked;
    for (const field of ['damage','healing']) {
      const input = row.querySelector(`[data-action-${field}]`);
      if (input && input.value !== '' && Number.isFinite(Number(input.value)) &&
          Number(input.value) !== Number(input.defaultValue)) override[field] = Math.max(0, Math.floor(Number(input.value)));
    }
    if (Object.keys(override).length) rows.push([row.dataset.actionTargetRow, override]);
  }
  return Object.fromEntries(rows);
}

export function actionCardHtml(data, { isGm = false, statusDefinitions, ruleset } = {}) {
  if (data?.kind === 'reaction-prompt' && data.reactionWindow) return reactionReport(data, false);
  if (data?.kind === 'turn-receipt' && data.turnAction?.forced) {
    return `<div class="chat-action-card" data-resolution-id="${escapeHtml(data.resolutionId)}">
      <div class="chat-action-summary">${escapeHtml(data.turnAction.label)} · ${escapeHtml(ACTION_STATUS_LABELS[data.status] || '已提交')}</div>
      ${reactionReport(data, false)}</div>`;
  }
  if (!data || typeof data !== 'object' || data.kind !== 'action-resolution') return '';
  const status = ACTION_STATUS_LABELS[data.status] ? data.status : 'applied';
  const reacting = reactionPending(data);
  const statusLabel = reacting ? '等待反应' : status === 'applied' && data.reactionWindow?.countered ? '已反制' : ACTION_STATUS_LABELS[status];
  const pending = status === 'pending';
  const categoryLabel = ACTION_CATEGORY_LABELS[data.action?.category] || '动作';
  const resolutionId = escapeHtml(String(data.resolutionId || ''));
  const actionName = escapeHtml(data.action?.name || '技能');
  const casterName = escapeHtml(data.caster?.name || '施放者');
  // During review a spell can introduce a status before it is registered.
  // Keep the lookup local to the GM's display, never enrich a player receipt.
  function statusName(op) {
    if (op.label || !isGm) return op.label || op.statusId;
    const find = rows => Array.isArray(rows) && rows.find(def => def?.id === op.statusId);
    const def = find(data.pendingCastStatuses) || find(statusDefinitions);
    return def?.label || def?.name || op.statusId;
  }
  const targets = Array.isArray(data.targets) ? data.targets : [];
  const firstTargetName = targets.length > 0 ? escapeHtml(targets[0].targetName || targets[0].tokenId || targets[0].targetId || '目标') : '';
  const summaryRoute = targets.length === 1
    ? `${casterName} → ${firstTargetName}`
    : targets.length > 1
      ? `${casterName} → ${firstTargetName} 等 ${targets.length} 个目标`
      : `${casterName} · ${data.ground?'地图落点':'无目标'}`;

  const targetHtml = targets.map(target => {
    const targetId = escapeHtml(String(target.tokenId || target.targetId || ''));
    const targetDisplayName = escapeHtml(target.targetName || targetId);
    const check = target.check || {};
    const strikes = Array.isArray(target.attackChecks) ? target.attackChecks.filter(Boolean) : [];

    const segments = Array.isArray(target.damageSegments) ? target.damageSegments : [];
    const damageHtml = segments.map(seg => renderFvttDamageRollHtml(seg, ruleset)).join('');

    const conditionalLines = (Array.isArray(target.conditionalTriggers) ? target.conditionalTriggers : [])
      .map(item => `联动：${item.label || '触发'}（命中状态：${item.matchedStatusLabel || item.matchedStatusId}）`);
    if (Array.isArray(target.tacticalNotes)) conditionalLines.push(...target.tacticalNotes);
    if (target.srCheck) {
      const { natural, total, passed } = target.srCheck;
      conditionalLines.push(`法术抗力检定 · d20 掷出 ${natural}，合计 ${total}，${passed ? '突破' : '被抵抗'}`);
    }
    for (const segment of segments) {
      if (segment.resisted) conditionalLines.push(segment.damageType + '抗力抵消 ' + segment.resisted);
      if (segment.reduced) conditionalLines.push(`${segment.label} · 物理减伤 ${segment.reduced}`);
    }
    if (Array.isArray(target.unresolvedDR) && target.unresolvedDR.length) {
      conditionalLines.push(`待 GM 裁定的减伤 · ${target.unresolvedDR.join('、')}`);
    }
    for (const source of Array.isArray(target.tacticalSources) ? target.tacticalSources : []) {
      if (source.damage) conditionalLines.push(`${source.label} · 每击伤害 ${formatSignedMod(source.damage)}`);
    }

    const resolved = status === 'applied' || status === 'reverted';
    const applyList = resolved ? (target.appliedStatuses || []) : (target.applyStatuses || []);
    const removeList = resolved ? (target.removedStatuses || []) : (target.removeStatuses || []);
    const buffBadges = [
      ...applyList.map(op => {
        const dur = op.duration?.remaining ?? op.duration?.value;
        const unit = op.duration?.unit === 'turns' ? '回合' : '轮';
        return `<span class="chat-action-badge is-buff">+${escapeHtml(statusName(op))}${dur ? ` ${escapeHtml(String(dur))}${unit}` : ''}</span>`;
      }),
      ...removeList.map(op => `<span class="chat-action-badge is-remove">-${escapeHtml(statusName(op))}</span>`),
    ].join('');

    const dmgValue = Math.max(0, Number(target.appliedDamage ?? target.totalDamage ?? 0) || 0);
    const healValue = Math.max(0, Number(target.appliedHealing ?? target.totalHealing ?? 0) || 0);
    const isHpFormat = target.beforeHealth && (/^\s*-?\d+\s*\/\s*\d+/.test(String(target.beforeHealth)) || /^\s*-?\d+\s*$/.test(String(target.beforeHealth)));
    const healthPill = target.beforeHealth && target.afterHealth
      ? `<span class="chat-action-hp-pill">${isHpFormat ? 'HP ' : '生命 '}${escapeHtml(target.beforeHealth)} → ${escapeHtml(target.afterHealth)}</span>`
      : '';
    const skipTag = target.skipped ? '<span class="chat-action-badge is-dismissed">已跳过</span>' : '';
    let outcomeBadge = '';
    if (strikes.length > 1) {
      const hits = strikes.filter(roll => roll.hit).length;
      const crits = strikes.filter(roll => roll.isCrit).length;
      const cls = crits ? 'crit' : hits ? 'hit' : 'miss';
      outcomeBadge = `<span class="chat-action-outcome-badge is-${cls}" data-action-outcome="${cls}">${strikes.length} 击命中 ${hits}${crits ? ` · 重击 ${crits}` : ''}</span>`;
    } else if (check.kind==='skill') {
      const verdict = check.targetValue==null?'': ' vs DC '+check.targetValue+(check.hit?' · 成功':' · 失败');
      outcomeBadge = '<span class="chat-action-outcome-badge">'+escapeHtml(check.label+' '+check.total+verdict)+'</span>';
    } else if ((data.quickSpell || data.activeCard) && check.kind === 'none') {
      outcomeBadge = '';
    } else if (check.isCrit) {
      outcomeBadge = `<span class="chat-action-outcome-badge is-crit" data-action-outcome="crit">重击 ×${escapeHtml(String(check.critMultiplier || 2))}</span>`;
    } else if (check.kind === 'attack' || check.kind !== 'save' && typeof check.hit === 'boolean') {
      outcomeBadge = check.hit
        ? '<span class="chat-action-outcome-badge is-hit" data-action-outcome="hit">命中</span>'
        : '<span class="chat-action-outcome-badge is-miss" data-action-outcome="miss">未命中</span>';
    } else if (check.kind === 'save' || typeof check.saveSucceeded === 'boolean' || check.saveOutcome) {
      const passed = check.saveSucceeded === true || check.saveOutcome === 'success' || check.saveOutcome === 'pass';
      outcomeBadge = passed
        ? '<span class="chat-action-outcome-badge is-save-pass" data-action-outcome="save-pass">豁免通过</span>'
        : '<span class="chat-action-outcome-badge is-save-fail" data-action-outcome="save-fail">豁免失败</span>';
    }
    const impactParts = [];
    if (dmgValue > 0) impactParts.push(`<span class="chat-action-dmg-hero" data-action-dmg-hero>-${escapeHtml(String(dmgValue))} 伤害</span>`);
    if (healValue > 0) impactParts.push(`<span class="chat-action-heal-hero" data-action-heal-hero>+${escapeHtml(String(healValue))} 治疗</span>`);
    if (healthPill) impactParts.push(healthPill);
    const impactRow = impactParts.length ? `<div class="chat-action-impact-row">${impactParts.join('')}</div>` : '';

    const reviewControls = pending && isGm ? `<div class="chat-action-review-row" data-action-target-row="${targetId}">
      ${data.targeting?.path?.review?.includes(target.tokenId) ? '新破口波及待裁定' : ''}
      <label><input type="checkbox" data-action-skip="${targetId}" ${target.skipped ? 'checked' : ''}> 跳过</label>
      <label>伤害 <input type="number" min="0" step="1" value="${escapeHtml(String(Math.max(0, Math.floor(Number(target.totalDamage) || 0))))}" data-action-damage="${targetId}" aria-label="${targetDisplayName} 伤害"></label>
      ${Number(target.totalHealing) > 0 || target.healing ? `<label>治疗 <input type="number" min="0" step="1" value="${escapeHtml(String(Math.max(0, Math.floor(Number(target.totalHealing) || 0))))}" data-action-healing="${targetId}" aria-label="${targetDisplayName} 治疗"></label>` : ''}
    </div>` : '';

    const warningHtml = Array.isArray(target.statusWarnings) && target.statusWarnings.length
      ? `<div class="chat-action-meta">${escapeHtml(target.statusWarnings.join(' · '))}</div>`
      : '';

    const checkRollHtml = (strikes.length ? strikes : [check]).map((roll, index) =>
      renderFvttCheckRollHtml(roll, formatCheckFormulaLines(roll), formatCheckBreakdownHtml(roll),
        strikes.length > 1 ? `第 ${index + 1} 击 · ` : '')).join('')
      + (Array.isArray(target.spellChecks) ? target.spellChecks.slice(1).map(roll =>
        renderFvttCheckRollHtml(roll, formatCheckFormulaLines(roll), formatCheckBreakdownHtml(roll))).join('') : '');
    const hasDetailLines = Boolean(checkRollHtml) || Boolean(damageHtml);
    const detailsBox = hasDetailLines ? `<div class="chat-action-details-box">
      ${checkRollHtml}
      ${damageHtml}
    </div>` : '';

    return `<div class="chat-action-target">
      <div class="chat-action-target-head"><strong class="chat-action-route">${casterName} → ${targetDisplayName}</strong><span>${outcomeBadge}${skipTag}</span></div>
      ${impactRow}
      ${detailsBox}
      ${conditionalLines.length ? `<div class="chat-action-meta">${escapeHtml(conditionalLines.join('；'))}</div>` : ''}
      ${buffBadges ? `<div class="chat-action-badges">${buffBadges}</div>` : ''}
      ${warningHtml}
      ${reviewControls}
    </div>`;
  }).join('');

  const terrain = data.terrain || null;
  const hasTerrain = terrain && (terrain.enabled || terrain.applied);
  const terrainHtml = hasTerrain ? `<div class="chat-action-terrain">
    <strong>地形破坏 · ${escapeHtml(terrainLabel(terrain))}${terrain.applied ? '（已应用）' : ''}</strong>
    ${terrain.affectedFeatureIds?.length || terrain.craterEnabled ? `<div class="chat-action-meta">${terrain.applied ? '影响' : '预计影响'} ${escapeHtml(String(terrain.affectedFeatureIds?.length || 0))} 个地物${terrain.craterEnabled ? ' · 形成弹坑' : ''}</div>` : ''}
    ${isGm && terrain.applied ? fallReport(data) : ''}
    ${terrain.affectedFeatureIds?.length ? `<div class="chat-action-meta">${escapeHtml(terrain.affectedFeatureIds.slice(0, 8).join(', '))}${terrain.affectedFeatureIds.length > 8 ? '…' : ''}</div>` : ''}
    ${pending && isGm ? `<label><input type="checkbox" data-action-terrain="${resolutionId}" ${terrain.enabled ? 'checked' : ''}> 应用地形破坏</label>` : ''}
  </div>` : '';

  const resource = data.resourceConsumed || null;
  const paid = resource || data.reactionWindow?.entries.find(e => e.resourceConsumed)?.resourceConsumed;
  const payments = paymentRows(resource);
  const resourceLine = payments.map(({ name, amount, temporary, balance, forced }) => {
    const suffix = [balance, forced && '强制施放'].filter(Boolean).join(' · ');
    return `<div class="chat-action-meta">${temporary ? '临时修正' : '消耗'}　${escapeHtml(name)} ×${escapeHtml(String(amount))}${suffix ? `（${escapeHtml(suffix)}）` : ''}${data.resourcesRefunded ? ' · <strong>已返还资源</strong>' : ''}</div>`;
  }).join('');

  let reviewFooter = '';
  if (pending) {
    reviewFooter = isGm
      ? `<div class="chat-action-actions" data-action-controls="${resolutionId}">
          <button type="button" class="primary" data-action-resolve="apply" data-resolution-id="${resolutionId}">${reacting?'直接结算':data.ground?'批准施放':'应用结算'}</button>
          <button type="button" data-action-resolve="dismiss" data-resolution-id="${resolutionId}">${data.ground?'驳回':'取消'}${paid ? '（返还资源）' : ''}</button>
        </div>`
      : '<div class="chat-action-meta">等待 GM 审批结算…</div>';
  } else if (status === 'applied' && isGm) {
    const refundCheck = paid
      ? `<label class="rpg-action-inline-check"><input type="checkbox" data-action-undo-refund="${resolutionId}" checked> 同时返还已消耗资源${data.reactionWindow?'（包含反应消耗）':`（${escapeHtml(paid.label || '资源')} ×${escapeHtml(String(paid.amount || 1))}）`}</label>`
      : '';
    reviewFooter = `<div class="chat-action-actions" data-action-undo-bar="${resolutionId}">
        ${data.resolvedBy?.name ? `<span class="chat-action-meta" style="margin-right:auto;align-self:center;">结算者：${escapeHtml(data.resolvedBy.name)}</span>` : ''}
        <button type="button" data-action-undo-toggle="${resolutionId}">撤回</button>
      </div>
      <div class="chat-action-undo-box" data-action-undo-confirm-box="${resolutionId}" hidden>
        <div>${data.ground ? '恢复本次角色变化并撤销地图效果。现场有冲突时无法撤回。' : `确认撤回此战斗行为？（将逆向恢复 HP 与状态${terrain?.applied ? '并回滚地形破坏' : ''}）`}</div>
        ${refundCheck}${data.ground && paid ? '<small>取消勾选将保留消耗。</small>' : ''}
        <div class="chat-action-actions">
          <button type="button" class="primary" data-action-undo-confirm="${resolutionId}">确认撤回</button>
          <button type="button" data-action-undo-cancel="${resolutionId}">取消</button>
        </div>
      </div>`;
  } else if (status === 'reverted') {
    const refundNote = resource ? (data.resourcesRefunded ? ' · 已返还资源' : ' · 未返还资源') : '';
    reviewFooter = `<div class="chat-action-meta">已由 ${escapeHtml(data.revertedBy?.name || 'GM')} 撤回${refundNote}</div>`;
  } else if (status === 'dismissed') {
    const note = data.refundIncomplete ? ` · ${escapeHtml(data.refundNote)}` : paid && data.resourcesRefunded ? ' · 已返还资源' : '';
    reviewFooter = `<div class="chat-action-meta">${data.resolvedBy?.name ? `已由 ${escapeHtml(data.resolvedBy.name)} 取消` : '已取消'}${note}</div>`;
  } else if (data.resolvedBy?.name) {
    reviewFooter = `<div class="chat-action-meta">结算者：${escapeHtml(data.resolvedBy.name)}</div>`;
  }

  return `<details class="chat-action-card is-${escapeHtml(status)}" data-resolution-id="${resolutionId}"${data.quickSpell ? ' data-quick-spell' : data.activeCard ? ' data-active-card' : ''} open>
    <summary class="chat-action-summary">
      ${data.quickSpell ? renderIconBadge(data.action, { size: 26 }) : ''}
      <span class="chat-action-badge is-${escapeHtml(status)}">${escapeHtml(statusLabel)}</span>
      <span class="chat-action-badge">${escapeHtml(categoryLabel)}</span>
      ${payments.map(row => `<span class="chat-action-badge is-cost">${escapeHtml(row.name)}×${escapeHtml(String(row.amount))}</span>`).join('')}
      <strong>${actionName}</strong>
      <span class="chat-action-route">${summaryRoute}</span>
    </summary>
    <div class="chat-action-body">
      ${data.action?.description ? `<div class="chat-action-meta">${escapeHtml(data.action.description)}</div>` : ''}
      ${reactionReport(data, isGm)}
      ${resourceLine}
      ${isGm && Array.isArray(data.gmNotes) && data.gmNotes.length ? `<div class="spell-guide">主持人裁定 · ${escapeHtml(data.gmNotes.join(' '))}</div>` : ''}
      ${targetHtml || (data.reactionWindow?.countered ? '<div class="chat-action-meta">法术已被反制，未应用效果</div>' : data.ground?'':'<div class="chat-action-meta">无命中目标</div>')}
      ${groundReport(data.ground,isGm,pending)}
      ${terrainHtml}
      ${reviewFooter}
    </div>
  </details>`;
}

export function actorEditRequestCardHtml(data, { isGm = false } = {}) {
  if (!data || data.kind !== 'actor-edit-request') return '';
  const status = String(data.status || 'pending');
  const statusLabel = status === 'approved' ? '已批准' : status === 'rejected' ? '已驳回' : '待审批';
  const cssStatus = status === 'approved' ? 'applied' : status === 'rejected' ? 'dismissed' : 'pending';
  const requestId = escapeHtml(String(data.requestId || ''));
  const actorName = escapeHtml(data.actorName || '角色');
  const requesterName = escapeHtml(data.requester?.name || '玩家');
  const diffLines = Array.isArray(data.diffLines) ? data.diffLines : [];
  const diffHtml = diffLines.length
    ? `<ul class="chat-edit-diff-list" style="margin:4px 0;padding-left:18px;font-size:12px;line-height:1.5;">${diffLines.map(line => `<li>${escapeHtml(String(line))}</li>`).join('')}</ul>`
    : '<div class="chat-action-meta">角色卡数据变更</div>';

  let footer = '';
  if (status === 'pending' && isGm) {
    footer = `<div class="chat-action-review-bar">
      <button type="button" class="is-apply" data-actor-edit-review="approve" data-request-id="${requestId}">批准生效</button>
      <button type="button" class="is-dismiss" data-actor-edit-review="reject" data-request-id="${requestId}">驳回</button>
    </div>`;
  } else if (status === 'pending') {
    footer = '<div class="chat-action-meta">等待 GM 审批中…</div>';
  } else {
    const reviewer = escapeHtml(data.reviewedBy?.name || 'GM');
    const noteHtml = data.reviewNote ? ` · ${escapeHtml(data.reviewNote)}` : '';
    footer = `<div class="chat-action-meta">已由 ${reviewer} ${status === 'approved' ? '批准生效' : '驳回'}${noteHtml}</div>`;
  }

  return `<details class="chat-action-card is-${cssStatus}" data-actor-edit-request-id="${requestId}" open>
    <summary class="chat-action-summary">
      <span class="chat-action-badge is-${cssStatus}">${escapeHtml(statusLabel)}</span>
      <span class="chat-action-badge">${data.statusRemoval ? '减益解除申请' : '改卡申请'}</span>
      <strong>${actorName}</strong>
      <span class="chat-action-route">${requesterName}</span>
    </summary>
    <div class="chat-action-body">
      ${diffHtml}
      ${isGm && status === 'pending' && data.patch?.operations?.some?.(op=>String(op?.type).startsWith('ruleCard.')) ?
        `<details><summary>核对完整申请内容</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(JSON.stringify(data.patch,null,2))}</pre></details>` : ''}
      ${footer}
    </div>
  </details>`;
}

function pendingRollCardHtml(data) {
  const label = data?.label || data?.roll?.label || '';
  const formula = data?.roll?.normalized || data?.roll?.expression || (Array.isArray(data?.results) && data.results.length > 1 ? `批量掷骰 ×${data.results.length}` : '');
  const blind = data?.visibility === 'gm';
  return `<div class="chat-roll-pending" data-chat-roll-pending="true">
    <span>${blind ? '<span class="chat-roll-badge is-blind">暗骰</span> ' : ''}${label ? `<strong>${escapeHtml(label)}</strong> ` : ''}${formula ? `<code class="chat-roll-formula">${escapeHtml(formula)}</code>` : ''}</span>
    <span class="chat-roll-pending-status">骰子滚动中…</span>
  </div>`;
}

function messageCardSignature(message, isGm, canApplyInit = false, pendingReveal = false) {
  const data = message?.data;
  if (data?.reactionWindow) return JSON.stringify([data.kind, isGm, data.status, data.reactionWindow.closed,
    data.reactionWindow.entries.map(e=>[e.tokenId,e.status,e.label,e.identification?.total,e.counterCheck?.total])]);
  if (message?.type === 'combat' && message?.data?.kind === 'action-resolution') {
    return `${message.type}:${message.data.status || ''}:${message.data.resolvedAt || ''}:${message.data.revertedAt || ''}:${message.data.resourcesRefunded ? 'r1' : 'r0'}:${isGm ? 'gm' : 'p'}:${message.text || ''}`;
  }
  if (message?.data?.kind === 'actor-edit-request') {
    return `edit:${message.data.requestId || ''}:${message.data.status || ''}:${message.data.reviewedAt || ''}:${isGm ? 'gm' : 'p'}`;
  }
  if (message?.type === 'roll') {
    return `${message.type}:${message.text || ''}:${canApplyInit ? 'i1' : 'i0'}:${pendingReveal ? 'p1' : 'p0'}`;
  }
  return `${message?.type || ''}:${message?.text || ''}:${isGm ? 'gm' : 'p'}`;
}

function messageHtml(message, { isGm = false, canApplyInitiativeFor = null, pendingReveal = false, statusDefinitions, ruleset } = {}) {
  const canApplyInit = message.type === 'roll' && message.data?.rollKind === 'initiative' && message.data?.tokenId
    ? Boolean(typeof canApplyInitiativeFor === 'function' ? canApplyInitiativeFor(message.data.tokenId) : canApplyInitiativeFor === true)
    : false;
  const rollHtml = message.type === 'roll'
    ? (pendingReveal ? pendingRollCardHtml(message.data) : rollCardsHtml(message.data, { canApplyInitiativeFor }))
    : '';
  const actionHtml = message.type === 'combat' && ['action-resolution','reaction-prompt','turn-receipt'].includes(message.data?.kind)
    ? actionCardHtml(message.data, { isGm, statusDefinitions, ruleset })
    : '';
  const editRequestHtml = message.data?.kind === 'actor-edit-request'
    ? actorEditRequestCardHtml(message.data, { isGm })
    : '';
  const detail = message.type === 'damage'
    ? healthTargetsHtml(message.data)
    : message.type === 'healing'
      ? healthTargetsHtml(message.data)
      : editRequestHtml || actionHtml || rollHtml;
  const showText = message.text && !rollHtml && !actionHtml && !editRequestHtml;
  const sig = escapeHtml(messageCardSignature(message, isGm, canApplyInit, pendingReveal));
  return `<article class="chat-entry ${escapeHtml(message.type)}" data-chat-message-id="${escapeHtml(message.id)}" data-chat-card-sig="${sig}">
    <div class="chat-entry-head"><strong>${escapeHtml(entryLabel(message.type))}</strong><span>${escapeHtml(message.sender?.name || '')}</span><span>${escapeHtml(timeLabel(message.createdAt))}</span></div>
    ${showText ? `<div class="chat-entry-text">${escapeHtml(message.text)}</div>` : ''}${detail}
  </article>`;
}

function createMessageNode(documentNode, message, options = {}) {
  const template = documentNode.createElement('template');
  template.innerHTML = messageHtml(message, options).trim();
  return template.content.firstElementChild;
}

// Both the chat log and the floating attack receipt address one committed
// resolution. Re-read the document and the permission at confirmation time.
export function createCombatUndo(api) {
  const pending = new Set();
  return async function undoCombat({ resolutionId, refundResources = true } = {}) {
    const connection = readConnectionState(api);
    const state = readRuntimeState(api);
    if (state.audienceProjection || (connection?.connected && connection.session?.role !== 'gm')) {
      throw new Error('只有 GM 可以撤回战斗行为');
    }
    if (!connection?.connected && (connection?.retainsServerState || connection?.joining || connection?.resuming ||
      connection?.session?.role === 'player' || api.isLocalWorldActive?.() === false)) {
      throw new Error('请在重新连接后撤回战斗行为');
    }
    if (pending.has(resolutionId)) throw new Error('正在撤回该战斗行为');
    const messages = state.preferences?.chatSystem?.messages || [];
    const index = messages.findIndex(item => item?.type === 'combat' && item.data?.kind === 'action-resolution'
      && item.data.resolutionId === resolutionId);
    const data = messages[index]?.data;
    if (!resolutionId || data?.status !== 'applied') throw new Error('未找到可撤回的已结算战报');
    const sceneId = state.preferences.worldV2?.activeSceneId;
    if (sceneId && [messages[index].sceneId, data.sceneId].some(id => id && id !== sceneId)) {
      throw new Error('请在本次结算的场景中撤销');
    }
    if (data.directWeapon && messages.some(m => m.data?.parentCast === resolutionId &&
      ['applied','pending'].includes(m.data.status))) throw new Error('请先撤销或驳回本次攻击的后续战报');
    pending.add(resolutionId);
    try {
      if (data.quickSpell || data.activeCard) {
        const ability = Boolean(data.activeCard);
        return await api.world.performOperations([{ type: ability ? 'scene.ability' : 'scene.spell.undo', payload: {
          sceneId: api.tokens.getActiveSceneId(), resolutionId, refundResources, ...(ability && { action: 'undo' }),
        } }], { source: ability ? 'ability:undo' : 'spell:undo' });
      }
      if(data.undoSnapshot?.areaSceneId)return await api.world.performOperations([
        {type:'scene.area.undo',payload:{sceneId,resolutionId}}
      ],{source:'area:undo'});
      if (connection?.connected) return await api.multiplayer.undoAction({ resolutionId, refundResources });
      if(typeof __RPGMAP_HOSTED__!=='undefined'&&__RPGMAP_HOSTED__)throw Error('请重新连接后再撤销。');
      const now = new Date().toISOString();
      const reverted = revertActionResolutionInState(state, data, {
        refundResources, now, ruleset: api.ruleset, revertedBy: { id: 'offline', name: '本地 GM', role: 'gm' },
      });
      const next = reverted.state.preferences.chatSystem.messages;
      next[index].data = reverted.resolution;
      next[index].text = formatActionSummaryText(reverted.resolution);
      const payments = paymentRows(reverted.resolution.resourceConsumed);
      const note = !payments.length ? '' : reverted.resolution.resourcesRefunded
        ? `（已返还 ${payments.map(row => `${row.name} ×${row.amount}`).join('、')}）` : '（未返还资源）';
      next.push({
        id: `msg-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`,
        type: 'system', text: `本地 GM 撤回了【${data.action?.name || '技能'}】${note}`,
        createdAt: now, sender: { id: 'offline', name: '本地 GM', role: 'gm' },
      });
      await api.commitState(reverted.state, { source: 'action:undo', render: true });
      api.emit?.('chat:change', {});
    } finally {
      pending.delete(resolutionId);
    }
  };
}

export function createChatController({ selection } = {}) {
  return {
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const shell = mapElement.closest('.app-shell') || documentNode;
      const tabbar = shell.querySelector?.('.sidebar .tabbar');
      const panelStack = shell.querySelector?.('.sidebar .panel-stack');
      if (!tabbar || !panelStack) return;
      installStyles(documentNode);

      const store = new ChatStore(api);
      store.load();
      const knownMessageIds = new Set((store.state.messages || []).map(item => String(item.id)));
      const pendingRevealIds = new Set();
      const revealTimers = new Map();
      const ROLL_REVEAL_TIMEOUT_MS = 3500;
      let composerMode = null;
      let unreadCount = 0;

      const chatTab = documentNode.createElement('button');
      chatTab.type = 'button';
      chatTab.className = 'ui-sidebar-tab';
      chatTab.dataset.uiSidebar = 'chat';
      chatTab.append(documentNode.createTextNode('记录'));
      const unreadBadge = documentNode.createElement('span');
      unreadBadge.className = 'chat-unread-badge';
      unreadBadge.hidden = true;
      chatTab.append(unreadBadge);
      tabbar.prepend(chatTab);

      const panel = documentNode.createElement('section');
      panel.className = 'panel';
      panel.dataset.panel = 'chat';
      panel.innerHTML = `<div class="rpgmap-chat-panel">
        <header class="chat-panel-head"><strong>跑团记录</strong><button type="button" data-chat-action="dice" title="打开/收起掷骰模拟器" aria-expanded="false">掷骰</button><select data-chat-channel aria-label="筛选跑团记录"><option value="all">全部记录</option><option value="chat">玩家消息</option><option value="combat">战斗与检定</option><option value="system">系统记录</option></select><button type="button" data-chat-action="clear" title="清空共享聊天记录（仅 GM）">清空</button></header>
        <div class="chat-log" data-chat-log role="log" aria-label="跑团记录" tabindex="0"></div>
        <div class="chat-composer">
          <div class="chat-composer-tabs"><button type="button" data-chat-mode="message">消息</button><button type="button" data-chat-mode="damage">伤害</button><button type="button" data-chat-mode="healing">恢复</button></div>
          <div class="chat-composer-form" data-chat-composer-form></div>
        </div>
      </div>`;
      panelStack.prepend(panel);

      const log = panel.querySelector('[data-chat-log]');
      const channel = panel.querySelector('[data-chat-channel]');
      channel.addEventListener('change', () => { renderLog(); log.scrollTop = log.scrollHeight; });
      const composerHost = panel.querySelector('[data-chat-composer-form]');
      const modeButtons = [...panel.querySelectorAll('[data-chat-mode]')];

      const selectedIds = () => selection?.getSelectedTokenIds?.() || api.selection?.getSelectedTokenIds?.() || [];
      const status = message => {
        const node = shell.querySelector?.('[data-role="map-status"]');
        if (node) node.textContent = message;
      };

      function activateChat() {
        if (api.setActivePanel?.('chat') === true) return;
        activateSidebarPanel(shell, 'chat');
        showChatLog();
      }

      function showChatLog() {
        unreadCount = 0;
        updateUnreadBadge();
        renderLog();
      }

      function updateUnreadBadge() {
        unreadBadge.hidden = unreadCount <= 0;
        unreadBadge.textContent = unreadCount > 99 ? '99+' : String(unreadCount || '');
      }

      const isGmUser = () => {
        const net = readConnectionState(api);
        if (net?.connected) return net.session?.role === 'gm';
        return !(net?.joining || net?.resuming || net?.retainsServerState || net?.session?.role === 'player' ||
          readRuntimeState(api).audienceProjection || api.isLocalWorldActive?.() === false);
      };
      const canApplyInitiativeFor = tokenId => Boolean(
        api.combat?.canManage?.() && api.combat?.hasToken?.(tokenId),
      );

      const world = () => readRuntimeState(api).preferences?.worldV2;
      function renderLog() {
        const currentWorld = world();
        const messages = messagesForChannel(store.state.messages || [], channel.value);
        const shouldStickToBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 36;
        const expectedIds = new Set(messages.map(message => String(message.id)));
        const isGm = isGmUser();
        const statusDefinitions = isGm ? currentWorld?.statusDefinitions : undefined;
        for (const node of log.querySelectorAll('[data-chat-message-id]')) {
          if (!expectedIds.has(String(node.dataset.chatMessageId))) node.remove();
        }
        log.querySelector('.chat-empty')?.remove();
        if (!messages.length) {
          const empty = documentNode.createElement('div');
          empty.className = 'chat-empty';
          empty.textContent = channel.value === 'all' ? '暂无跑团记录' : '暂无此类记录';
          log.append(empty);
        } else {
          const existing = new Map([...log.querySelectorAll('[data-chat-message-id]')]
            .map(node => [String(node.dataset.chatMessageId), node]));
          for (const [index, message] of messages.entries()) {
            const id = String(message.id);
            const canApplyInit = message.type === 'roll' && message.data?.rollKind === 'initiative' && message.data?.tokenId
              ? canApplyInitiativeFor(message.data.tokenId)
              : false;
            const pendingReveal = pendingRevealIds.has(id);
            const sig = messageCardSignature(message, isGm, canApplyInit, pendingReveal);
            const prevNode = existing.get(id);
            let node = prevNode;
            if (!node) {
              node = createMessageNode(documentNode, message, { isGm, canApplyInitiativeFor, pendingReveal, statusDefinitions, ruleset: api.ruleset });
            } else if (node.dataset.chatCardSig !== sig) {
              const wasOpen = Boolean(node.querySelector('details')?.open);
              node = createMessageNode(documentNode, message, { isGm, canApplyInitiativeFor, pendingReveal, statusDefinitions, ruleset: api.ruleset });
              const nextDetails = node.querySelector('details');
              if (nextDetails) nextDetails.open = wasOpen;
              prevNode.replaceWith(node);
            }
            if (node && message.type === 'chat' && message.channel) {
              const label = node.querySelector('.chat-entry-head strong');
              if (label) label.textContent = messageChannelLabel(message, currentWorld);
            }
            if (node && node !== log.children[index]) log.insertBefore(node, log.children[index] || null);
          }
        }
        if (shouldStickToBottom) log.scrollTop = log.scrollHeight;
      }

      // Detached forms keep their own unsubmitted draft, including a pending send.
      const forms = new Map();
      function renderComposer() {
        for (const button of modeButtons) {
          const active = button.dataset.chatMode === composerMode;
          button.classList.toggle('active', active);
          button.setAttribute('aria-pressed', String(active));
        }
        if (!composerMode) {
          composerHost.replaceChildren();
          return;
        }
        let form = forms.get(composerMode);
        const count = selectedIds().length;
        const switching = !form || form !== composerHost.firstElementChild;
        if (!form) {
          composerHost.innerHTML = composerMode === 'message'
            ? '<form class="chat-message-form" data-chat-message-form><select required class="wide" aria-label="发送频道" data-chat-destination></select><input type="text" maxlength="1000" autocomplete="off" aria-label="消息内容" placeholder="输入消息…" data-chat-message-input><button class="primary" type="submit">发送</button></form>'
            : operationFormHtml(composerMode, count, api.ruleset);
          form = composerHost.firstElementChild;
          forms.set(composerMode, form);
        } else if (switching) composerHost.replaceChildren(form);
        if (composerMode === 'message') refreshChatDestination(form.querySelector('[data-chat-destination]'), world());
        else {
          const config = healthOperationPresentation(composerMode, { ruleset: api.ruleset });
          const submit = form.querySelector('button');
          submit.disabled = !count || form.hasAttribute('aria-busy');
          submit.textContent = (config.submitLabel || '应用到所选角色') + (count ? ' · ' + count : '');
          form.querySelector('.chat-selection-hint').hidden = Boolean(count);
        }
        if (switching) form.querySelector('input')?.focus();
      }

      function append(type, text, data = null, route = {}) {
        const multiplayer = api.multiplayer?.getStatus?.();
        if (multiplayer?.connected) {
          // The server reserves system/combat/damage/healing event types for
          // the GM.  Players may still perform an allowed own-turn health
          // change; record that result as ordinary attributed chat instead of
          // sending a forbidden event that looks like a failed recovery.
          const requested = ['chat', 'system', 'combat', 'damage', 'healing', 'roll'].includes(type) ? type : 'chat';
          const event = multiplayer.session?.role === 'gm' || requested === 'chat' ? requested : 'chat';
          const appendAfterWorld = ['combat', 'damage', 'healing'].includes(requested)
            ? api.multiplayer?.appendChatAfterWorld
            : api.multiplayer?.appendChat;
          const result = appendAfterWorld?.({ text, event, data, ...route });
          if (result === false || result == null) status('聊天未发送：服务器连接不可用');
          return result ?? false;
        }
        try {
          const item = store.append({ type, text, data, ...route });
          if (item && typeof item.then === 'function') return item.then(value => { triggerDice3dForMessages([value]); renderLog(); return value; })
            .catch(error => { renderLog(); status(`聊天未发送：${error.message}`); return false; });
          triggerDice3dForMessages([item]);
          renderLog();
          return item;
        } catch (error) { status(`聊天未发送：${error.message}`); return false; }
      }

      function revealPendingRoll(messageId) {
        const id = String(messageId);
        const timer = revealTimers.get(id);
        if (timer) {
          clearTimeout(timer);
          revealTimers.delete(id);
        }
        if (pendingRevealIds.delete(id)) {
          renderLog();
        }
      }

      function triggerDice3dForMessages(messages) {
        const list = Array.isArray(messages) ? messages : [];
        for (const message of list) {
          if (!message || message.id == null) continue;
          const id = String(message.id);
          if (knownMessageIds.has(id)) continue;
          knownMessageIds.add(id);
          if (message.type !== 'roll' || !message.data || typeof message.data !== 'object') continue;
          const kind = message.data.kind;
          const hasGhostHint = Boolean(message.data.ghostDiceHint);
          const isDicePayload = kind === 'dice-roll' || kind === 'dice-roll-batch' || Boolean(message.data.roll) || Array.isArray(message.data.results) || hasGhostHint;
          if (!isDicePayload) continue;
          const dice3d = api.dice3d;
          if (!dice3d || typeof dice3d.playFromChatData !== 'function') continue;
          const delayReveal = !hasGhostHint && Boolean(dice3d.shouldDelayReveal?.());
          let settledSync = false;
          const started = dice3d.playFromChatData(message.data, {
            sender: message.sender || null,
            onSettled: () => {
              settledSync = true;
              revealPendingRoll(id);
            },
          });
          if (started && delayReveal && !settledSync) {
            pendingRevealIds.add(id);
            const timer = setTimeout(() => revealPendingRoll(id), ROLL_REVEAL_TIMEOUT_MS);
            revealTimers.set(id, timer);
          }
        }
      }

      const offDiceGhost = api.on?.('dice:ghost', ghostDiceHint => {
        if (!ghostDiceHint || typeof ghostDiceHint !== 'object') return;
        api.dice3d?.playGhostHint?.(ghostDiceHint);
      });

      api.chat = {
        message: (text, data = null) => append('chat', text, data),
        system: (text, data = null) => append('system', text, data),
        combat: (text, data = null) => append('combat', text, data),
        damage: (text, data = null) => append('damage', text, data),
        healing: (text, data = null) => append('healing', text, data),
        roll: (text, data = null) => append('roll', text, data),
        activate: activateChat,
        undoCombat: createCombatUndo(api),
      };

      chatTab.addEventListener('click', activateChat);

      panel.addEventListener('click', event => {
        if (event.target.matches?.('input[data-ground-avoid]')) {
          const card=event.target.closest('.chat-action-card');
          if (!card || !isGmUser()) return;
          const data=store.state.messages.find(m=>m.data?.resolutionId===card.dataset.resolutionId)?.data;
          return previewAvoidance(card,data?.groundIntent?.request,api.multiplayer?.previewGround);
        }
        const initBtn = event.target.closest?.('[data-roll-apply-init]');
        if (initBtn) {
          const tokenId = initBtn.dataset.rollApplyInit;
          const value = Number(initBtn.dataset.initValue);
          if (!tokenId || !Number.isFinite(value)) return;
          if (!api.combat?.setInitiative?.(tokenId, value)) {
            status('写入先攻失败：确认当前存在包含该棋子的战斗且你有管理权限');
          } else {
            initBtn.disabled = true;
            initBtn.textContent = `已写入先攻 (${value})`;
          }
          return;
        }
        const undoToggle = event.target.closest?.('[data-action-undo-toggle]');
        if (undoToggle) {
          const box = panel.querySelector(`[data-action-undo-confirm-box="${undoToggle.dataset.actionUndoToggle}"]`);
          if (box) box.hidden = !box.hidden;
          return;
        }
        const undoCancel = event.target.closest?.('[data-action-undo-cancel]');
        if (undoCancel) {
          const box = panel.querySelector(`[data-action-undo-confirm-box="${undoCancel.dataset.actionUndoCancel}"]`);
          if (box) box.hidden = true;
          return;
        }
        const undoConfirm = event.target.closest?.('[data-action-undo-confirm]');
        if (undoConfirm) {
          const resolutionId = undoConfirm.dataset.actionUndoConfirm;
          const card = undoConfirm.closest('.chat-action-card');
          if (!resolutionId || !card || undoConfirm.disabled) return;
          if (!isGmUser()) { status('只有 GM 可以撤回战斗行为'); return; }
          const refundBox = card.querySelector(`[data-action-undo-refund="${resolutionId}"]`);
          const refundResources = refundBox ? refundBox.checked === true : true;
          undoConfirm.disabled = true;
          void api.chat.undoCombat({ resolutionId, refundResources })
            .then(() => status('已撤回战斗行为'))
            .catch(error => {
              undoConfirm.disabled = false;
              status(`撤回失败：${error?.message || error}`);
            });
          return;
        }
        const editReviewBtn = event.target.closest?.('[data-actor-edit-review]');
        if (editReviewBtn) {
          const decision = editReviewBtn.dataset.actorEditReview;
          const requestId = editReviewBtn.dataset.requestId;
          const card = editReviewBtn.closest('.chat-action-card');
          if (!requestId || !card || editReviewBtn.disabled) return;
          if (!isGmUser()) { status('只有 GM 可以审批申请'); return; }
          const controls = [...card.querySelectorAll('[data-actor-edit-review]')];
          controls.forEach(btn => { btn.disabled = true; });
          const multiplayer = api.multiplayer?.getStatus?.();
          if (multiplayer?.connected && typeof api.multiplayer?.reviewActorEdit === 'function') {
            void api.multiplayer.reviewActorEdit({ requestId, decision }).then(() => {
              status(decision === 'approve' ? '审批通过，已生效' : '已驳回申请');
            }).catch(error => {
              controls.forEach(btn => { btn.disabled = false; });
              status(`审批失败：${error?.message || error}`);
            });
          } else {
            const state = api.getState();
            const messages = state?.preferences?.chatSystem?.messages || [];
            const msgIndex = messages.findIndex(item => item?.data?.kind === 'actor-edit-request' && String(item?.data?.requestId || '') === requestId);
            if (msgIndex < 0 || messages[msgIndex].data?.status !== 'pending') {
              controls.forEach(btn => { btn.disabled = false; });
              status('未找到待审批修改申请或已处理');
              return;
            }
            if (messages[msgIndex].data.statusRemoval) {
              controls.forEach(btn => { btn.disabled = false; });
              status('请重新连接房间后审批减益解除申请');
              return;
            }
            const now = new Date().toISOString();
            const gmInfo = { id: 'local-gm', name: 'GM', role: 'gm' };
            try {
              const targetMsg = messages[msgIndex];
              let nextState;
              if (decision === 'approve') {
                const applied = applyActorEditPatchToState(state, {
                  actorId: targetMsg.data.actorId,
                  tokenId: targetMsg.data.tokenId || null,
                  patch: targetMsg.data.patch,
                }, { ruleset: api.ruleset });
                nextState = applied.state;
                const msg = nextState.preferences.chatSystem.messages.find(item => String(item?.id) === String(targetMsg.id));
                if (msg) {
                  msg.data = { ...msg.data, status: 'approved', reviewedAt: now, reviewedBy: gmInfo };
                  msg.text = `GM 已批准【${msg.data.actorName || '角色'}】的角色卡修改申请`;
                }
              } else {
                nextState = structuredClone(state);
                const msg = nextState.preferences.chatSystem.messages[msgIndex];
                msg.data = { ...msg.data, status: 'rejected', reviewedAt: now, reviewedBy: gmInfo };
                msg.text = `GM 已驳回【${msg.data.actorName || '角色'}】的角色卡修改申请`;
              }
              Promise.resolve(api.commitState(nextState, { source: 'actor-edit:review', render: true }))
                .then(() => {
                  store.load();
                  renderLog();
                  status(decision === 'approve' ? '已批准角色卡修改并生效' : '已驳回角色卡修改申请');
                })
                .catch(error => {
                  controls.forEach(btn => { btn.disabled = false; });
                  status(`审批失败：${error?.message || error}`);
                });
            } catch (error) {
              controls.forEach(btn => { btn.disabled = false; });
              status(`审批失败：${error?.message || error}`);
            }
          }
          return;
        }
        const resolveBtn = event.target.closest?.('[data-action-resolve]');
        if (resolveBtn) {
          const decision = resolveBtn.dataset.actionResolve;
          const resolutionId = resolveBtn.dataset.resolutionId;
          const card = resolveBtn.closest('.chat-action-card');
          if (!resolutionId || !card || resolveBtn.disabled) return;
          if (!isGmUser()) { status('只有 GM 可以审批或修改待结算战报'); return; }
          const controls = [...card.querySelectorAll('[data-action-resolve],input[data-ground-avoid]')];
          controls.forEach(btn => { btn.disabled = true; });
          const targetOverrides = reviewOverrides(card);
          const safe = [...card.querySelectorAll('input[data-ground-avoid]')];
          const groundAvoidIds = safe.length ? safe.filter(t=>t.checked).map(t=>t.dataset.groundAvoid) : undefined;
          const terrainCheck = card.querySelector('[data-action-terrain]');
          const applyTerrain = terrainCheck ? terrainCheck.checked === true : undefined;
          const connected = !!api.multiplayer?.getStatus?.()?.connected;
          const resolve = async (allowUnrefunded = false) => {
            if (!isGmUser() || connected !== !!api.multiplayer?.getStatus?.()?.connected) throw new Error('连接已变化，请重新确认');
            if (connected) {
              await api.multiplayer.resolveAction({ resolutionId, decision, targetOverrides, ...(groundAvoidIds && {groundAvoidIds}),
                ...(allowUnrefunded && { allowUnrefunded }), ...(applyTerrain !== undefined && { applyTerrain }) });
            } else {
              if(typeof __RPGMAP_HOSTED__!=='undefined'&&__RPGMAP_HOSTED__)throw Error('请重新连接后再审批。');
              const state = api.getState();
              const messages = state?.preferences?.chatSystem?.messages || [];
              const index = messages.findIndex(m => m.type === 'combat' && m.data?.resolutionId === resolutionId);
              const data = messages[index]?.data;
              if (data?.status !== 'pending') throw new Error('未找到待审批结算单或已处理');
              const context = { now: new Date().toISOString(), ruleset: api.ruleset,
                resolvedBy: { id: 'offline', name: '本地 GM', role: 'gm' } };
              const next = decision === 'dismiss'
                ? dismissResolution(state, data, { ...context, allowUnrefunded })
                : applyActionResolutionToState(state, data, { ...context, mapPackage: api.mapPackage,
                    source: { role: 'offline', authoritativeAction: true }, targetOverrides, applyTerrain, groundAvoidIds });
              const msg = next.state.preferences.chatSystem.messages[index];
              msg.data = next.resolution;
              msg.text = formatActionSummaryText(next.resolution);
              await api.commitState(next.state, { source: 'action:resolve', render: true });
              store.load();
              renderLog();
            }
            status(decision === 'dismiss' ? '已取消待审批结算单' : '结算已应用并落盘');
          };
          const reset = () => controls.forEach(btn => { btn.disabled = false; });
          void resolve().catch(error => {
            if (decision === 'dismiss' && error?.code === 'resolution_refund_conflict') {
              const dlg = openDeckEditor(documentNode, { title: '部分资源无法返还', glyph: 'backpack',
                subtitle: '取消本次结算', ok: '仍然取消结算', cancelLabel: '返回', nested: true, onClose: reset,
                onSubmit: async () => {
                  if (!card.isConnected) throw new Error('战报已更新，请重新确认');
                  await resolve(true);
                  return true;
                } });
              dlg.area.textContent = '建议先恢复原棋子和资源。继续会返还仍能核对的消耗，其余记入战报，由 GM 手动核对。';
              dlg.dialog.querySelector('footer [data-bd-cancel]').focus();
              return;
            }
            reset();
            status(`审批失败：${error?.message || error}`);
          });
          return;
        }
        const mode = event.target.closest?.('[data-chat-mode]')?.dataset.chatMode;
        if (mode) {
          composerMode = composerMode === mode ? null : mode;
          renderComposer();
          return;
        }
        if (event.target.closest?.('[data-chat-action="dice"]')) {
          api.dice?.toggle?.();
          return;
        }
        if (event.target.closest?.('[data-chat-action="clear"]')) {
          if (!window.confirm('清空共享聊天 / 战斗记录？此操作仅限 GM，且会影响所有玩家。')) return;
          const multiplayer = api.multiplayer?.getStatus?.();
          if (multiplayer?.connected) {
            if (!api.multiplayer?.getCapabilities?.().canClearChat) { status('只有 GM 可以清空共享聊天记录'); return; }
            api.multiplayer.clearChat();
          } else {
            try {
              const result = store.clear();
              if (result && typeof result.then === 'function') result.then(() => { renderLog(); status('聊天记录已清空'); }).catch(error => status(`聊天操作失败：${error.message}`));
              else { renderLog(); status('聊天记录已清空'); }
            } catch (error) { renderLog(); status(`聊天操作失败：${error.message}`); }
          }
        }
      });

      panel.addEventListener('submit', async event => {
        if (event.target.matches('[data-chat-message-form]')) {
          event.preventDefault();
          const input = event.target.querySelector('[data-chat-message-input]');
          try {
            const connection = readConnectionState(api);
            if (connection?.resuming || (!connection?.connected && (connection?.retainsServerState || connection?.joining))) {
              return status('正在重新连接，草稿已保留，请稍后发送。');
            }
            const select = event.target.querySelector('[data-chat-destination]');
            const destination = chatDestinations(world()).find(option => option.key === select.value);
            if (!destination) {
              refreshChatDestination(select, world());
              return status('频道已变更，请重新选择。');
            }
            const sent = await sendChatDraft(input, (type, text) => append(type, api.tableTools?.formatChat(text) ?? text, null, destination.route));
            if (sent === false) return;
            if (input.isConnected && event.target.contains(documentNode.activeElement)) input.focus();
            if (api.multiplayer?.getStatus?.()?.connected) status('消息已发送');
          } catch (error) {
            console.error('[RPGmap Chat] message send failed', error);
            status(`消息发送失败：${error?.message || error}`);
          }
          return;
        }
        if (event.target.matches('[data-chat-damage-form]')) {
          event.preventDefault();
          const operation = healthOperationPresentation('damage', { ruleset: api.ruleset });
          const amount = Number(event.target.querySelector('[data-damage-amount]')?.value);
          const type = event.target.querySelector('[data-damage-type]')?.value || operation.defaultType;
          if (!Number.isFinite(amount) || amount <= 0) { status('应用伤害：请输入大于 0 的伤害点数'); return; }
          const ids = selectedIds();
          if (!ids.length) { status('应用伤害：请先选择一个或多个 Token'); return; }
          let results;
          try {
            results = api.damage?.applyToSelected
              ? await api.damage.applyToSelected({ amount, type })
              : api.health?.applyDamageToTokenIds
                ? await api.health.applyDamageToTokenIds(ids, { amount, type })
                : [];
          } catch (error) {
            console.error('[RPGmap Chat] damage operation failed', error);
            status(`应用伤害失败：${error?.message || error}`);
            return;
          }
          if (!results.length) { status('应用伤害：当前选择中没有可用 Actor'); return; }
          const targets = results.map(result => ({
            actorId: result.actorId,
            actorName: result.actorName,
            before: describeHealth(result.before, { ruleset: api.ruleset }).summary,
            after: describeHealth(result.after, { ruleset: api.ruleset }).summary,
            status: describeHealth(result.after, { ruleset: api.ruleset }).status,
            applied: result.applied,
            overflow: result.overflow,
            overflowText: Number(result.overflow) > 0 ? `${result.overflow} 点${operation.overflowLabel || '未生效'}` : '',
          }));
          const typeLabel = healthTypeLabel('damage', type, { ruleset: api.ruleset });
          append('damage', `${results.length} 个角色受到 ${Math.floor(amount)} 点${typeLabel}${operation.unitLabel || '伤害'}`, { amount: Math.floor(amount), damageType: type, targets });
          status(`已应用 ${Math.floor(amount)} 点${typeLabel}${operation.unitLabel || '伤害'} · ${results.length} 个角色`);
          return;
        }
        if (event.target.matches('[data-chat-healing-form]')) {
          event.preventDefault();
          const operation = healthOperationPresentation('healing', { ruleset: api.ruleset });
          const amount = Number(event.target.querySelector('[data-healing-amount]')?.value);
          const type = event.target.querySelector('[data-healing-type]')?.value || operation.defaultType;
          if (!Number.isFinite(amount) || amount <= 0) { status('恢复生命：请输入大于 0 的恢复数值'); return; }
          const ids = selectedIds();
          if (!ids.length) { status('恢复生命：请先选择一个或多个 Token'); return; }
          let results;
          try {
            results = api.healing?.applyToSelected
              ? await api.healing.applyToSelected({ amount, type })
              : api.health?.applyHealingToTokenIds
                ? await api.health.applyHealingToTokenIds(ids, { amount, type })
                : [];
          } catch (error) {
            console.error('[RPGmap Chat] healing operation failed', error);
            status(`恢复生命失败：${error?.message || error}`);
            return;
          }
          if (!results.length) { status('恢复生命：没有可操作的角色；Player 只能恢复自己的当前回合角色'); return; }
          const applied = results.reduce((total, result) => total + Number(result.applied || 0), 0);
          if (!applied) {
            const blocked = results.find(result => result.blocked)?.blocked;
            status(operation.blockedMessages?.[blocked] || operation.noEffectMessage || '恢复生命：没有可恢复的数值');
            return;
          }
          const targets = results.map(result => ({
            actorId: result.actorId,
            actorName: result.actorName,
            before: describeHealth(result.before, { ruleset: api.ruleset }).summary,
            after: describeHealth(result.after, { ruleset: api.ruleset }).summary,
            status: operation.blockedMessages?.[result.blocked] || describeHealth(result.after, { ruleset: api.ruleset }).status,
            applied: result.applied,
            overflow: result.overflow,
            overflowText: Number(result.overflow) > 0 ? `${result.overflow} 点${operation.overflowLabel || '未生效'}` : '',
          }));
          const typeLabel = healthTypeLabel('healing', type, { ruleset: api.ruleset });
          append('healing', `${results.length} 个角色恢复 ${applied} 点${typeLabel}${operation.unitLabel || ''}`, { amount: Math.floor(amount), healingType: type, targets });
          status(`已恢复 ${applied} 点${typeLabel}${operation.unitLabel || ''} · ${results.length} 个角色`);
        }
      });

      const off = [watchReactions(api, documentNode, log)];
      const selectionOff = selection?.subscribe?.(() => {
        if (composerMode === 'damage' || composerMode === 'healing') renderComposer();
      });
      if (typeof selectionOff === 'function') off.push(selectionOff);
      for (const key of ['state:import', 'state:patch', 'scene:activate', 'state:commit']) {
        off.push(api.on(key, () => {
          const selected = forms.get('message')?.querySelector('[data-chat-destination]');
          if (selected) refreshChatDestination(selected, world());
        }));
      }
      off.push(api.on('ui:panel-change', event => {
        if ((event?.detail || event)?.panel === 'chat') showChatLog();
      }));
      off.push(api.on('state:import', () => {
        if (store.saving) return;
        store.load();
        for (const item of store.state.messages || []) {
          if (item?.id != null) knownMessageIds.add(String(item.id));
        }
        if (panel.classList.contains('active')) renderLog();
      }));
      off.push(api.on('multiplayer:capabilities', () => {
        if (panel.classList.contains('active')) renderLog();
      }));
      off.push(api.on('combat:change', () => {
        if (panel.classList.contains('active')) renderLog();
      }));
      off.push(api.on('chat:change', event => {
        const detail = event?.detail || event;
        store.load();
        if (detail?.appendedIds?.length) {
          const appendedSet = new Set(detail.appendedIds.map(String));
          const newlyAppended = (store.state.messages || []).filter(item => appendedSet.has(String(item.id)));
          if (isGmUser() && newlyAppended.some(m=>m.data?.groundIntent?.role==='player' && m.data.status==='pending'
            && !knownMessageIds.has(String(m.id)))) api.showToast?.('有地图施法申请，请在「记录」中核对。','info');
          triggerDice3dForMessages(newlyAppended);
        }
        if (panel.classList.contains('active')) {
          unreadCount = 0;
          updateUnreadBadge();
          renderLog();
        } else if (detail?.appendedIds?.length) {
          unreadCount += detail.appendedIds.length;
          updateUnreadBadge();
        }
      }));

      const handleEscape = event => {
        if (event.key !== 'Escape' || !panel.classList.contains('active') || !composerMode) return;
        event.preventDefault();
        const origin = modeButtons.find(button => button.dataset.chatMode === composerMode);
        composerMode = null;
        renderComposer();
        origin?.focus();
      };
      documentNode.addEventListener('keydown', handleEscape);
      off.push(api.on?.('app:destroy', () => {
        for (const timer of revealTimers.values()) clearTimeout(timer);
        offDiceGhost?.();
        revealTimers.clear();
        pendingRevealIds.clear();
        documentNode.removeEventListener('keydown', handleEscape);
        for (const unsubscribe of off.splice(0)) unsubscribe?.();
      }));

      updateUnreadBadge();
      renderLog();
      renderComposer();
    },
  };
}
