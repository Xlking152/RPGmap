import { escapeHtml } from '../../ui/html.js';
import { renderIconBadge } from '../../ui/icon-badge.js';
import { cardLabels, detailButton, renderHoldings } from '../../ui/cards/controls.js';
import { summarizeActionCard, allowsActionUi } from './io.js';

const STYLE_ID = 'rpgmap-action-ui-style';

export function installActionUiStyles(documentNode) {
  if (!documentNode?.head || documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpg-actions-panel { display:grid; gap:10px; }
    .rpg-actions-toolbar { display:flex; align-items:center; flex-wrap:wrap; gap:6px; justify-content:space-between; }
    .rpg-actions-filters { display:flex; flex-wrap:wrap; gap:4px; }
    .rpg-actions-filter { border:1px solid var(--ui-line,#dce3e8); background:var(--ui-surface,#fff); border-radius:999px; padding:3px 9px; font-size:12px; cursor:pointer; }
    .rpg-actions-filter.active { background:var(--ui-accent,#087e85); border-color:var(--ui-accent,#087e85); color:#fff; }
    .rpg-actions-list { display:grid; gap:8px; }
    .rpg-action-card { border:1px solid var(--ui-line,#dce3e8); border-radius:8px; padding:9px 10px; background:var(--ui-surface,#fff); display:grid; gap:6px; }
    .rpg-action-card-head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
    .rpg-action-card-title { display:flex; align-items:center; gap:6px; flex-wrap:wrap; min-width:0; }
    .rpg-action-badge { display:inline-flex; align-items:center; padding:1px 6px; border-radius:999px; font-size:10px; font-weight:700; background:var(--ui-accent-soft,#e7f3f5); color:var(--ui-accent,#087e85); }
    .rpg-action-card-meta { color:var(--ui-muted,#64717e); font-size:12px; line-height:1.45; overflow-wrap:anywhere; }
    .rpg-action-card-ops { display:flex; flex-wrap:wrap; gap:5px; }
    .rpg-action-modal-backdrop { position:fixed; inset:0; z-index:4800; background:rgba(18,23,24,.5); display:grid; place-items:center; padding:16px; }
    .rpg-action-float-win { position:fixed; z-index:4820; left:50%; top:64px; transform:translateX(-50%); width:min(720px,96vw); max-height:min(88vh,calc(100dvh - 32px)); display:grid; grid-template-rows:auto minmax(0,1fr) auto; background:var(--ui-surface,#fff); border:1px solid var(--ui-line,#c5d1d4); border-radius:10px; box-shadow:0 16px 44px rgba(0,0,0,.26); overflow:hidden; color:var(--ui-ink,#222c33); }
    .rpg-action-float-win.is-cast-dialog { width:min(400px,94vw); top:92px; }
    .rpg-action-float-win.is-dragged { transform:none; }
    .rpg-action-float-win .rpg-action-modal-head { cursor:move; user-select:none; }
    .rpg-action-preset-fill { display:flex; align-items:center; gap:8px; padding:8px 14px; background:var(--ui-accent-soft,#eef6f7); border-bottom:1px solid var(--ui-line,#dce3e8); font-size:12px; }
    .rpg-action-preset-fill select { flex:1; min-width:0; padding:4px 7px; border:1px solid var(--ui-line,#cbd6d8); border-radius:5px; font:inherit; background:var(--ui-surface,#fff); }
    .rpg-action-badge.is-cost { background:#eef0fb; color:#4252a6; }
    .rpg-cast-cost-box { border:1px solid var(--ui-line,#dce3e8); border-radius:7px; padding:8px 10px; background:var(--ui-surface-alt,#f5f7f9); display:grid; gap:6px; font-size:12px; }
    .rpg-cast-cost-box.is-short { border-color:#c94d4d; background:#fdf0ef; color:#8f2b2b; }
    .rpg-action-editor { width:min(720px,96vw); max-height:90vh; display:grid; grid-template-rows:auto minmax(0,1fr) auto; background:var(--ui-surface,#fff); border-radius:10px; box-shadow:0 18px 48px rgba(0,0,0,.28); overflow:hidden; color:var(--ui-ink,#222c33); }
    .rpg-action-modal-head, .rpg-action-modal-foot { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:11px 14px; background:var(--ui-surface-alt,#f5f7f9); border-bottom:1px solid var(--ui-line,#dce3e8); }
    .rpg-action-modal-foot { border-bottom:0; border-top:1px solid var(--ui-line,#dce3e8); }
    .rpg-action-modal-head h3 { margin:0; font-size:15px; }
    .rpg-action-editor-body { overflow:auto; padding:12px 14px; display:grid; gap:12px; }
    .rpg-action-group { border:1px solid var(--ui-line,#dce3e8); border-radius:8px; padding:10px; margin:0; display:grid; gap:8px; }
    .rpg-action-group legend { font-weight:700; font-size:12px; padding:0 5px; color:var(--ui-accent,#087e85); }
    .rpg-action-editor textarea { width:100%; box-sizing:border-box; padding:6px 8px; border:1px solid var(--ui-line,#dce3e8); border-radius:6px; font:inherit; resize:vertical; }
    .rpg-action-subhead { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px; font-weight:700; margin-top:4px; }
    .rpg-action-rows { display:grid; gap:6px; }
    .rpg-action-row { display:grid; grid-template-columns:minmax(0,1.2fr) minmax(0,.9fr) 64px auto auto; gap:5px; align-items:center; }
    .rpg-action-row-cond { grid-template-columns:minmax(0,.8fr) minmax(0,1fr) minmax(0,.8fr) 64px auto; }
    .rpg-action-row-status { grid-template-columns:minmax(0,1.2fr) minmax(0,.9fr) 56px 64px 66px auto; }
    .rpg-action-row input, .rpg-action-row select { min-width:0; padding:4px 6px; border:1px solid var(--ui-line,#dce3e8); border-radius:5px; font:inherit; font-size:12px; }
    .rpg-action-inline-check { display:inline-flex; align-items:center; gap:5px; font-size:12px; }
    .rpg-action-error { padding:7px 9px; border-radius:6px; background:#fae9e6; color:#92382f; font-size:12px; }
    .rpg-action-preset-list { display:grid; gap:6px; }
    .rpg-action-preset-item { display:flex; align-items:center; justify-content:space-between; gap:8px; border:1px solid var(--ui-line,#dce3e8); border-radius:7px; padding:7px 9px; }
    .rpg-action-preset-copy { display:grid; gap:2px; min-width:0; }
    .rpg-action-preset-copy small { color:var(--ui-muted,#64717e); font-size:11px; overflow-wrap:anywhere; }
    .rpg-action-preset-btns { display:flex; gap:5px; flex:0 0 auto; }
    .rpg-aim-hud { position:fixed; z-index:4500; left:50%; bottom:max(18px,env(safe-area-inset-bottom)); transform:translateX(-50%); display:flex; align-items:center; flex-wrap:wrap; gap:10px; max-width:calc(100vw - 24px); padding:10px 14px; border:1px solid var(--ui-accent,#087e85); border-radius:10px; background:var(--ui-surface,#fff); color:var(--ui-ink,#222c33); box-shadow:0 12px 32px rgba(0,0,0,.24); font-size:13px; }
    .rpg-aim-hud strong { color:var(--ui-accent,#087e85); }
    .ui-quick-actions { display:grid; gap:5px; padding:6px 0; border-top:1px solid var(--ui-line,#dce3e8); }
    .ui-quick-actions-row { display:flex; flex-wrap:wrap; gap:4px; }
    @media(max-width:640px) {
      .rpg-action-row, .rpg-action-row-cond, .rpg-action-row-status { grid-template-columns:1fr 1fr; }
      .rpg-action-float-win { left:50% !important; top:16px !important; transform:translateX(-50%) !important; width:calc(100vw - 16px) !important; max-height:calc(100dvh - 32px) !important; }
    }
  `;
  documentNode.head.append(style);
}

export function renderActorActionsTab({
  actor,
  ruleset,
  token = null,
  unit = 'm',
  canEdit = false,
  canCast = false,
  cardPack = null,
  cardLibrary = null,
  derived,
  canEditCards = false,
  quickSpell,
  spellcasting,
  activeCategory = 'all',
} = {}) {
  const hud = ruleset?.ui?.hud;
  const layout = ruleset?.ui?.layout;
  const aliases = layout?.aliases || {};
  const actions = Array.isArray(actor?.system?.actions) ? actor.system.actions : [];
  const filtered = activeCategory === 'all'
    ? actions
    : actions.filter(item => String(item?.category) === activeCategory);

  const filters = [
    ['all', '全部'],
    ['attack', '攻击'],
    ['spell', '法术'],
    ['ability', '能力'],
    ['item', '物品'],
  ].filter(([key]) => !layout || actions.some(a => a.category === key) ||
    !['item', 'spell'].includes(key) || (key === 'item' ? ruleset.capabilities.items : ruleset.capabilities.casting))
    .map(([key, label]) => `<button type="button" class="rpg-actions-filter${activeCategory === key ? ' active' : ''}" data-action-filter="${key}">${label}</button>`).join('');

  const labels = cardLibrary && actor?.system ? cardLabels(actor.system) : null;
  const cardsHtml = filtered.length
    ? filtered.map(item => {
      const spell = quickSpell?.(item, spellcasting);
      const card = cardPack?.active.fromAction(item);
      const held = labels?.get(item.id);
      const ability = card?.type === 'ability';
      const current = ability && cardPack.active.scalingPreview?.(card, derived);
      const summary = summarizeActionCard(spell?.action || item, unit);
      const unresolved = spell?.hint && !spell.action;
      const detail = spell?.effect || (card && !spell && cardPack.active.detail(item)) ||
        summary.checkLabel + ' · ' + summary.effectSummary;
      const iconBadge = renderIconBadge(held?.icon ? {...item,icon:held.icon} : item, { ruleset, size: spell ? 36 : 32, variant: 'action' });
      return `<article class="rpg-action-card" data-action-card-id="${escapeHtml(item.id)}">
        <div class="rpg-action-card-head">
          <div class="rpg-action-card-title">
            ${iconBadge}
            <strong>${escapeHtml(held?.name || item.name)}</strong>
            ${card ? `<span class="rpg-action-badge">主动 · ${card.grantedBy ? '资源能力' : escapeHtml(cardPack.active.types[card.type])}</span>` : ''}
            ${!card ? `<span class="rpg-action-badge">${escapeHtml(summary.categoryLabel)}</span>` : ''}
            ${!unresolved && summary.costText ? `<span class="rpg-action-badge is-cost">${escapeHtml(summary.costText)}</span>` : ''}
          </div>
          ${unresolved ? '' : `<span class="rpg-action-card-meta">${escapeHtml(summary.rangeText)} · ${escapeHtml(summary.targetingLabel)}</span>`}
        </div>
        ${unresolved ? '' : `<div class="rpg-action-card-meta">${escapeHtml(detail)}</div>`}
        ${current ? `<div class="rpg-action-card-meta"><strong>${escapeHtml(current)}</strong></div>` : ''}
        ${spell?.hint || item.description ? `<div class="rpg-action-card-meta">${escapeHtml(spell?.hint || item.description)}</div>` : ''}
        ${spell ? `<div class="spell-guide">${spell.mode === 'manual' ? '主持人裁定' : spell.mode === 'assisted' ? '辅助结算' : '自动结算'} · ${token ? '瞄准后按 Enter 释放，Esc 取消' : '从地图上的角色棋子施放'}</div>` : ''}
        <div class="rpg-action-card-ops">
          ${cardLibrary ? detailButton('actions', item.id) : ''}
          ${canCast && token && allowsActionUi(ruleset, item) ? `<button type="button" class="small-button primary" data-actor-action-btn="cast" data-action-id="${escapeHtml(item.id)}">${escapeHtml(held?.use || aliases.use || (spell ? '瞄准施放' : '施放'))}</button>` : ''}
          ${held ? '<small>由规则卡管理</small>' : ability ? (canEditCards && !card.grantedBy ? `<button type="button" class="small-button" data-sheet-active-card="${escapeHtml(item.id)}">编辑规则卡</button>
          <button type="button" class="small-button danger" data-sheet-card-remove="${escapeHtml(item.id)}">删除</button>` : '') :
          canEdit ? `<button type="button" class="small-button" data-actor-action-btn="edit" data-action-id="${escapeHtml(item.id)}">编辑</button>
            <button type="button" class="small-button" data-actor-action-btn="duplicate" data-action-id="${escapeHtml(item.id)}">复制</button>
            <button type="button" class="small-button danger" data-actor-action-btn="delete" data-action-id="${escapeHtml(item.id)}">删除</button>` : ''}
        </div>
      </article>`;
    }).join('')
    : `<div class="entity-empty">${actions.length ? '该分类下暂无技能。' : '还没有配置技能。可点击「+ 新建技能」或「从预设库导入」。'}</div>`;

  return `<section class="rpg-actions-panel" data-actor-actions-panel>
    <div class="rpg-actions-toolbar">
      <div class="rpg-actions-filters">${filters}</div>
      <div class="button-row" style="margin-top:0;">
        ${cardLibrary && canEditCards ? '<button type="button" class="small-button primary" data-sheet-rule-card-new="active">＋ 添加规则卡</button>' : ''}
        ${(cardLibrary || cardPack) && canEdit ? '<button type="button" class="small-button" data-sheet-card-export>导出规则卡包</button>' : ''}
        ${canEdit && hud?.targetModes?.length !== 0 && hud?.checkKinds?.length !== 0 ? '<button type="button" class="small-button primary" data-actor-action-btn="create">+ 新建技能</button>' : ''}
        ${canEdit && (!layout || ruleset.actions?.presets?.length) ? '<button type="button" class="small-button" data-actor-action-btn="presets">从预设库导入</button>' : ''}
        <button type="button" class="small-button" data-actor-action-btn="export">导出 JSON</button>
      </div>
    </div>
    ${!token && canCast ? '<div class="entity-help">提示：打开地图上具体棋子的角色卡，即可直接点选目标并在地图上瞄准施放。</div>' : ''}
    ${cardLibrary && activeCategory === 'all' ? renderHoldings(actor.system, canEditCards) : ''}
    <div class="rpg-actions-list">${cardsHtml}</div>
  </section>`;
}
