import { escapeHtml } from '../ui/html.js';
import { renderUiIcon } from '../ui/icons.js';
const STYLE_ID = 'rpgmap-combat-tracker-style';


export function installCombatStyles(documentNode) {
  if (documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .combat-top-controls { display:flex; gap:5px; align-items:center; }
    .rpgmap-combat-tracker {
      position:absolute; z-index:805; right:12px; top:12px; max-height:calc(100% - 24px);
      display:grid; grid-template-rows:auto minmax(0,1fr); overflow:hidden; border:1px solid;
    }
    .rpgmap-combat-tracker[hidden],.combat-tracker-list[hidden] { display:none; }
    .combat-tracker-head { display:flex; align-items:center; gap:8px; border-bottom:1px solid; }
    .combat-tracker-head strong { flex:1; }
    .combat-tracker-list { overflow:auto; display:grid; }
    .combatant-row { display:grid; gap:6px; align-items:center; }
    .combatant-drag { cursor:grab; color:#829092; font-weight:900; text-align:center; user-select:none; }
    .combatant-drag:active { cursor:grabbing; }
    .combatant-avatar, .combatant-avatar img { border-radius:50%; object-fit:cover; }
    .combatant-avatar { display:grid; place-items:center; overflow:hidden; color:#fff; background:var(--ui-accent); }
    .rpgmap-combat-tracker button { background:none; border:0; color:inherit; font:inherit; padding:0; cursor:pointer; }
    .combatant-name { min-width:0; text-align:left; }
    .combatant-name strong,.combatant-name small { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .combatant-initiative { min-width:0; text-align:center; }
    .combat-tracker-empty { padding:18px 12px; text-align:center; color:#778385; font-size:12px; line-height:1.55; }
    .combatant-row.drag-over { outline:2px dashed rgba(23,109,118,.55); outline-offset:-2px; }
    .combatant-row:focus-within { outline:2px solid var(--ui-accent); outline-offset:-2px; }
  `;
  documentNode.head.append(style);
}

export function combatantView(combatant, _appState, resolveTokenView = null) {
  if (typeof resolveTokenView !== 'function') {
    return { token: null, actor: null, synthetic: false, name: `Token ${combatant.tokenId}`, avatar: null };
  }
  const runtime = resolveTokenView(combatant.tokenId, combatant);
  if (!runtime) {
    return { token: null, actor: null, synthetic: false, name: `Token ${combatant.tokenId}`, avatar: null };
  }
  return {
    token: runtime.token || null,
    actor: runtime.actor || null,
    synthetic: runtime.synthetic === true,
    name: runtime.name || `Token ${combatant.tokenId}`,
    avatar: runtime.avatar || null,
  };
}

export function renderCombatTracker(root, combat, appState, resolveTokenView = null) {
  if (!combat) { root.hidden = true; root.innerHTML = ''; return; }
  root.hidden = false;
  const collapsed = root.querySelector?.('.combat-tracker-list')?.hidden === true;
  const currentId = combat.state === 'active' && !combat.turnHidden ? combat.combatants[combat.turnIndex]?.id : null;
  const rows = combat.combatants.map(combatant => {
    const view = combatantView(combatant, appState, resolveTokenView);
    const name = escapeHtml(view.token ? view.name : '未知棋子');
    const avatar = view.avatar
      ? `<span class="combatant-avatar"><img ${contentImageAttributes(view.avatar, escapeHtml)} alt=""></span>`
      : `<span class="combatant-avatar">${escapeHtml(view.token && Array.from(view.name.trim())[0] || '?')}</span>`;
    return `<div class="combatant-row ${combatant.id === currentId ? 'current' : ''}" data-combatant-id="${escapeHtml(combatant.id)}" data-token-id="${escapeHtml(combatant.tokenId)}">
      <span class="combatant-drag" draggable="true" title="拖动调整顺序">⋮⋮</span>${avatar}
      <button type="button" class="combatant-name" data-combat-focus title="定位 · ${name}"><strong>${name}</strong><small>${combatant.id === currentId ? '当前回合' : (view.synthetic ? '独立实例' : '参战棋子')}</small></button>
      <input class="combatant-initiative" type="number" step="1" placeholder="—" value="${combatant.initiative ?? ''}" data-combat-initiative="${escapeHtml(combatant.id)}" aria-label="${name} 先攻">
      <button type="button" class="combatant-remove" data-combat-remove="${escapeHtml(combatant.id)}" title="移出战斗" aria-label="移出战斗 · ${name}">${renderUiIcon('x')}</button>
    </div>`;
  }).join('');
  root.innerHTML = `<header class="combat-tracker-head"><strong>先攻表</strong><small>${combat.state === 'active' ? `第 ${combat.round} 轮` : '准备阶段'} · ${combat.combatants.length} 人</small><button type="button" class="combat-reroll-all" data-combat-reroll-all title="重投全部先攻" aria-label="重投全部先攻">重投</button><button type="button" data-combat-fold title="收放先攻表" aria-label="收放先攻表" aria-expanded="${!collapsed}">${renderUiIcon('chevron-down')}</button></header><div class="combat-tracker-list"${collapsed ? ' hidden' : ''}>${rows || '<div class="combat-tracker-empty">尚无参战棋子</div>'}</div>`;
}

export function renderCombatTopbar(root, combat, appState, selectedCount = 0, addableCount = selectedCount, resolveTokenView = null) {
  if (!combat) { root.innerHTML = `<button type="button" class="ui-primary-tool" data-combat-action="enter">进入战斗${selectedCount ? ` · ${selectedCount}` : ''}</button>`; return; }
  if (combat.state === 'setup') {
    root.innerHTML = `<span class="combat-top-status">战斗准备 · ${combat.combatants.length} 人</span><button type="button" class="ui-primary-tool" data-combat-action="add">加入所选${addableCount ? ` · ${addableCount}` : ''}</button><button type="button" class="ui-primary-tool active" data-combat-action="start">开始战斗</button><button type="button" class="ui-primary-tool danger" data-combat-action="end">结束</button>`;
    return;
  }
  const current = combat.turnHidden ? null : combat.combatants[combat.turnIndex];
  const currentName = current ? combatantView(current, appState, resolveTokenView).name : '—';
  root.innerHTML = `<span class="combat-top-status">第 ${combat.round} 轮 · ${escapeHtml(currentName)}</span><button type="button" class="ui-primary-tool" data-combat-action="add">加入所选${addableCount ? ` · ${addableCount}` : ''}</button><button type="button" class="ui-primary-tool active" data-combat-action="next">下一回合</button><button type="button" class="ui-primary-tool danger" data-combat-action="end">结束战斗</button>`;
}
import { contentImageAttributes } from '../content/references.js';
