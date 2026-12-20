import { renderIconBadge } from './icon-badge.js';
import { isKeyboardShortcutBlocked } from './keyboard-guard.js';

const VALID_EFFECTS = new Set(['liquid', 'energy', 'flame', 'calm']);

function readPath(obj, path) {
  if (!obj || !path) return undefined;
  return String(path).split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function resolveHudBadgeValue(derived, path) {
  const value = readPath(derived, path);
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'object') {
    if (value.value !== undefined) return String(value.value);
    if (value.total !== undefined) return String(value.total);
    return '—';
  }
  return String(value);
}

export function normalizeCustomResource(raw = {}, index = 0) {
  const max = Math.max(0, Number(raw.max) || 0);
  const currentRaw = raw.current !== undefined ? Number(raw.current) : max;
  const current = Number.isFinite(currentRaw)
    ? Math.max(0, max > 0 ? Math.min(max, currentRaw) : currentRaw)
    : 0;
  const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.color.trim())
    ? raw.color.trim()
    : '#38bdf8';
  const effect = VALID_EFFECTS.has(String(raw.effect || '')) ? String(raw.effect) : 'liquid';
  return {
    id: String(raw.id || `res-${index + 1}`),
    name: String(raw.name || raw.label || raw.id || `资源 ${index + 1}`),
    current,
    max,
    color,
    effect,
    showInHud: raw.showInHud !== false,
  };
}

/**
 * Pure helper building the 12-slot (4x3) Warcraft III dual-mode action bar.
 * - Home mode: 8 pinned/prefilled action slots + up to 4 commandMenus.
 * - Submenu mode: 11 paginated items + slot 12 fixed "↩ 返回" button.
 */
export function buildCombatHudSlots({
  commandMenus = [],
  itemsBySource = {},
  pinnedIds = [],
  activeMenuId = null,
  page = 0,
} = {}) {
  const menus = Array.isArray(commandMenus) ? commandMenus.slice(0, 4) : [];
  const allItems = Object.values(itemsBySource).flat().filter(Boolean);
  const byId = new Map(allItems.map(item => [String(item.id), item]));

  if (!activeMenuId) {
    const pinned = [];
    const seen = new Set();
    for (const id of Array.isArray(pinnedIds) ? pinnedIds : []) {
      const hit = byId.get(String(id));
      if (hit && !seen.has(String(hit.id))) {
        seen.add(String(hit.id));
        pinned.push(hit);
      }
      if (pinned.length >= 8) break;
    }
    if (pinned.length < 8) {
      for (const item of allItems) {
        if (seen.has(String(item.id))) continue;
        seen.add(String(item.id));
        pinned.push(item);
        if (pinned.length >= 8) break;
      }
    }
    const slots = [];
    for (let i = 0; i < 8; i += 1) {
      const item = pinned[i] || null;
      slots.push(item
        ? { kind: 'action', key: String(i + 1), id: String(item.id), label: item.name || item.label || item.id, icon: item.icon || 'sem:weapon.sword', item }
        : { kind: 'empty', key: String(i + 1) });
    }
    const menuKeys = ['9', '0', '-', '='];
    for (let i = 0; i < 4; i += 1) {
      const menu = menus[i] || null;
      slots.push(menu
        ? { kind: 'menu', key: menuKeys[i], id: menu.id, label: menu.label, icon: menu.icon || 'sem:weapon.sword', tone: menu.tone || 'combat', source: menu.source, menu }
        : { kind: 'empty', key: '' });
    }
    return { mode: 'home', slots, page: 0, totalPages: 1 };
  }

  const activeMenu = menus.find(m => m.id === activeMenuId) || null;
  const sourceItems = activeMenu ? (Array.isArray(itemsBySource[activeMenu.source]) ? itemsBySource[activeMenu.source] : []) : [];
  const totalPages = Math.max(1, Math.ceil(sourceItems.length / 11));
  const safePage = Math.max(0, Math.min(totalPages - 1, Number(page) || 0));
  const slice = sourceItems.slice(safePage * 11, safePage * 11 + 11);
  const slots = [];
  for (let i = 0; i < 11; i += 1) {
    const item = slice[i] || null;
    slots.push(item
      ? { kind: 'action', key: i < 9 ? String(i + 1) : '', id: String(item.id), label: item.name || item.label || item.id, icon: item.icon || activeMenu?.icon || 'sem:weapon.sword', item }
      : { kind: 'empty', key: '' });
  }
  slots.push({ kind: 'back', key: 'Esc', id: '__hud_back__', label: '↩ 返回', icon: '' });
  return { mode: 'submenu', menuId: activeMenuId, slots, page: safePage, totalPages };
}

function defaultExtractItemsBySource(actor, derived) {
  const sys = actor?.system || {};
  const actions = Array.isArray(derived?.actions) ? derived.actions
    : (Array.isArray(sys.actions) ? sys.actions : []);
  const spells = Array.isArray(sys.spellcasting?.spells) ? sys.spellcasting.spells : [];
  const items = Array.isArray(sys.inventory) ? sys.inventory
    : (Array.isArray(sys.items) ? sys.items : []);
  const features = Array.isArray(sys.features) ? sys.features
    : (Array.isArray(sys.feats) ? sys.feats : []);
  const stances = Array.isArray(sys.stances) ? sys.stances : [];
  return { actions, spells, items, features, stances };
}

const HUD_POS_STORAGE_KEY = 'rpgmap.combatHudPos.v1';

/**
 * Pure helper computing clamped/snapped coordinates for the Combat HUD relative
 * to the real visible map canvas rectangle (excluding expanded side panels).
 */
export function computeHudSnapPosition({
  x = null,
  y = null,
  width = 640,
  height = 170,
  mapRect = null,
  viewportWidth = 1280,
  viewportHeight = 720,
  snap = null,
  margin = 12,
  topMargin = 58,
  threshold = 24,
} = {}) {
  const vw = Math.max(1, Number(viewportWidth) || 1280);
  const vh = Math.max(1, Number(viewportHeight) || 720);
  const w = Math.max(0, Number(width) || 0);
  const h = Math.max(0, Number(height) || 0);
  const rect = mapRect && mapRect.width > 0 && mapRect.height > 0
    ? {
        left: Number(mapRect.left) || 0,
        top: Number(mapRect.top) || 0,
        width: Number(mapRect.width),
        height: Number(mapRect.height),
      }
    : { left: 0, top: 0, width: vw, height: vh };

  const clampX = rawX => Math.max(6, Math.min(Math.max(6, vw - w - 6), Math.round(rawX)));
  const clampY = rawY => Math.max(6, Math.min(Math.max(6, vh - h - 6), Math.round(rawY)));

  const anchors = {
    'bottom-center': {
      x: clampX(rect.left + (rect.width - w) / 2),
      y: clampY(rect.top + rect.height - h - margin),
    },
    'bottom-left': {
      x: clampX(rect.left + margin),
      y: clampY(rect.top + rect.height - h - margin),
    },
    'bottom-right': {
      x: clampX(rect.left + rect.width - w - margin),
      y: clampY(rect.top + rect.height - h - margin),
    },
    'top-center': {
      x: clampX(rect.left + (rect.width - w) / 2),
      y: clampY(rect.top + topMargin),
    },
  };

  if (snap && anchors[snap]) {
    return { ...anchors[snap], snap };
  }

  if (x !== null && y !== null && Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
    const cx = clampX(Number(x));
    const cy = clampY(Number(y));
    let bestSnap = null;
    let bestDist = Infinity;
    for (const [id, pt] of Object.entries(anchors)) {
      const dist = Math.hypot(cx - pt.x, cy - pt.y);
      if (dist <= threshold && dist < bestDist) {
        bestDist = dist;
        bestSnap = id;
      }
    }
    if (bestSnap) {
      return { ...anchors[bestSnap], snap: bestSnap };
    }
    return { x: cx, y: cy, snap: null };
  }

  return { ...anchors['bottom-center'], snap: 'bottom-center' };
}

export function createCombatHud(api, {
  documentNode = globalThis.document,
  windowNode = globalThis.window,
  extractItemsBySource = defaultExtractItemsBySource,
} = {}) {
  if (!documentNode?.body) return { destroy() {}, render() {}, getState: () => ({ visible: false }) };
  let activeMenuId = null;
  let page = 0;
  let collapsed = false;
  let lastTokenId = null;
  let dragging = false;
  let dragStart = null;

  const loadSavedPos = () => {
    try {
      const raw = windowNode?.localStorage?.getItem?.(HUD_POS_STORAGE_KEY);
      if (!raw) return { snap: 'bottom-center' };
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.snap === 'string') return { snap: parsed.snap };
        if (Number.isFinite(Number(parsed.x)) && Number.isFinite(Number(parsed.y))) {
          return { x: Number(parsed.x), y: Number(parsed.y), snap: null };
        }
      }
    } catch {}
    return { snap: 'bottom-center' };
  };

  let savedPos = loadSavedPos();

  const savePos = pos => {
    savedPos = pos;
    try {
      windowNode?.localStorage?.setItem?.(HUD_POS_STORAGE_KEY, JSON.stringify(pos));
    } catch {}
  };

  const getMapRect = () => {
    const container = api?.map?.getContainer?.();
    const rect = container?.getBoundingClientRect?.();
    if (rect && rect.width > 0 && rect.height > 0) return rect;
    return {
      left: 0,
      top: 0,
      width: windowNode?.innerWidth || 1280,
      height: windowNode?.innerHeight || 720,
    };
  };

  const emitHudLayout = () => {
    try {
      const EventCtor = windowNode?.CustomEvent || globalThis.CustomEvent;
      if (EventCtor) windowNode?.dispatchEvent?.(new EventCtor('rpg:combat-hud-layout'));
    } catch {}
  };

  const root = documentNode.createElement('div');
  root.className = 'rpg-combat-hud-root';
  root.setAttribute('data-combat-hud', '');
  documentNode.body.appendChild(root);

  const initStrip = documentNode.createElement('div');
  initStrip.className = 'rpg-hud-init-strip';
  initStrip.hidden = true;
  documentNode.body.appendChild(initStrip);

  const applyPosition = ({ useSnap = true } = {}) => {
    if (root.hidden) {
      delete documentNode.body.dataset.combatHudActive;
      emitHudLayout();
      return;
    }
    const vw = windowNode?.innerWidth || 1280;
    const vh = windowNode?.innerHeight || 720;
    const mapRect = getMapRect();
    const rect = root.getBoundingClientRect?.() || { width: 640, height: 160 };
    const w = rect.width || 640;
    const h = rect.height || 160;
    const next = computeHudSnapPosition({
      x: savedPos.snap ? null : savedPos.x,
      y: savedPos.snap ? null : savedPos.y,
      width: w,
      height: h,
      mapRect,
      viewportWidth: vw,
      viewportHeight: vh,
      snap: useSnap ? savedPos.snap : null,
    });
    root.style.left = `${next.x}px`;
    root.style.top = `${next.y}px`;
    root.style.bottom = 'auto';
    root.style.transform = 'none';
    root.dataset.hudSnap = next.snap || 'custom';
    documentNode.body.dataset.combatHudActive = 'true';
    documentNode.body.dataset.combatHudCollapsed = collapsed ? 'true' : 'false';
    if (!initStrip.hidden) {
      initStrip.style.left = `${Math.round(mapRect.left + mapRect.width / 2)}px`;
    }
    emitHudLayout();
  };

  const getActiveContext = () => {
    const tokenId = api?.selection?.getPrimaryTokenId?.() || null;
    if (!tokenId) return null;
    let resolved = null;
    if (typeof api?.tokens?.resolveActor === 'function') {
      try { resolved = api.tokens.resolveActor(tokenId); } catch { resolved = null; }
    }
    const token = resolved?.token || api?.tokens?.get?.(tokenId) || null;
    if (!token) return null;
    const actor = resolved?.actor || api?.tokens?.getActor?.(token.actorId) || null;
    if (!actor) return null;
    let derived = resolved?.derived || null;
    if (!derived) {
      const deriveFn = api?.ruleset?.actor?.derive || api?.ruleset?.deriveActor || api?.entities?.deriveActor;
      try { derived = typeof deriveFn === 'function' ? deriveFn(actor, { token }) : null; } catch { derived = null; }
    }
    if (!derived) derived = actor?.system || {};
    return { tokenId, token, actor, derived };
  };

  const renderInitStrip = () => {
    const combat = api?.combat?.getCombat?.() || api?.combat?.getActive?.() || api?.world?.getCombat?.() || null;
    const combatants = Array.isArray(combat?.combatants) ? combat.combatants : [];
    if (!combat?.active || !combatants.length) {
      initStrip.hidden = true;
      initStrip.innerHTML = '';
      return;
    }
    initStrip.hidden = false;
    const isGm = Boolean(api?.permissions?.isGm?.() ?? api?.session?.role === 'gm');
    const cards = combatants.slice(0, 12).map((c, idx) => {
      const isCurrent = idx === combat.turn;
      const name = String(c.name || c.label || `单位 ${idx + 1}`);
      const img = c.img || '';
      return `<button type="button" class="rpg-hud-init-card${isCurrent ? ' is-active' : ''}" data-hud-focus-token="${escapeHtml(c.tokenId || '')}">
        ${img ? `<img src="${escapeHtml(img)}" alt="">` : `<span class="rpg-hud-init-avatar">${escapeHtml(name.slice(0, 1))}</span>`}
        <span>${escapeHtml(name)}</span>
      </button>`;
    }).join('');
    const controls = isGm
      ? `<button type="button" class="rpg-hud-bar-btn" data-hud-combat="next">下一回合</button><button type="button" class="rpg-hud-bar-btn" data-hud-combat="end">结束战斗</button>`
      : '';
    initStrip.innerHTML = `${cards}${controls}`;
  };

  const render = () => {
    renderInitStrip();
    const ctx = getActiveContext();
    if (!ctx) {
      root.hidden = true;
      root.innerHTML = '';
      delete documentNode.body.dataset.combatHudActive;
      delete documentNode.body.dataset.combatHudCollapsed;
      emitHudLayout();
      return;
    }
    if (lastTokenId !== ctx.tokenId) {
      lastTokenId = ctx.tokenId;
      activeMenuId = null;
      page = 0;
    }
    root.hidden = false;
    documentNode.body.dataset.combatHudActive = 'true';
    documentNode.body.dataset.combatHudCollapsed = collapsed ? 'true' : 'false';
    const hudCfg = api?.ruleset?.ui?.hud || {};
    const leftBadges = Array.isArray(hudCfg.leftBadges) ? hudCfg.leftBadges.slice(0, 3) : [];
    const primaryResources = Array.isArray(hudCfg.primaryResources) && hudCfg.primaryResources.length
      ? hudCfg.primaryResources
      : [{ id: 'hp', label: '生命', path: 'health.current', maxPath: 'health.max', color: '#dc2626', effect: 'liquid', icon: 'sem:status.hp' }];
    const commandMenus = Array.isArray(hudCfg.commandMenus) ? hudCfg.commandMenus : [];
    const portrait = ctx.token.img || ctx.actor.img || '';
    const actorName = ctx.token.name || ctx.actor.name || '单位';
    const level = ctx.actor?.system?.identity?.level;
    const subParts = [];
    if (level) subParts.push(`Lv.${level}`);
    if (ctx.actor?.system?.currentFormId) subParts.push(ctx.actor.system.currentFormId);
    const badgesHtml = leftBadges.map(b => {
      const val = resolveHudBadgeValue(ctx.derived, b.path);
      return `<span class="rpg-hud-badge" data-tone="${escapeHtml(b.tone || 'neutral')}" title="${escapeHtml(b.label)}">${renderIconBadge({ icon: b.icon, size: 14 })}<span>${escapeHtml(b.label)} ${escapeHtml(val)}</span></span>`;
    }).join('');

    const barsHtml = [];
    for (const res of primaryResources) {
      const cur = Number(readPath(ctx.derived, res.path) ?? 0);
      const max = Math.max(1, Number(readPath(ctx.derived, res.maxPath) ?? 1));
      const pct = Math.max(0, Math.min(100, Math.round((cur / max) * 100)));
      barsHtml.push(`<div class="rpg-hud-bar-row">
        <div class="rpg-hud-bar-head">
          <span class="rpg-hud-bar-label">${escapeHtml(res.label)}</span>
          <span class="rpg-hud-bar-controls">
            <button type="button" class="rpg-hud-bar-btn" data-hud-hp-delta="-1" data-hud-res-id="${escapeHtml(res.id)}">−1</button>
            <button type="button" class="rpg-hud-bar-btn" data-hud-hp-delta="1" data-hud-res-id="${escapeHtml(res.id)}">+1</button>
          </span>
        </div>
        <div class="rpg-hud-bar-track">
          <div class="rpg-hud-bar-fill" data-effect="${escapeHtml(res.effect || 'liquid')}" style="--hud-bar-color:${escapeHtml(res.color || '#dc2626')};width:${pct}%"></div>
          <span class="rpg-hud-bar-text">${cur} / ${max}</span>
        </div>
      </div>`);
    }

    const customList = Array.isArray(ctx.actor?.system?.runtime?.customResources)
      ? ctx.actor.system.runtime.customResources.map(normalizeCustomResource).filter(r => r.showInHud)
      : [];
    for (const res of customList.slice(0, 3)) {
      const max = Math.max(1, res.max || 1);
      const pct = Math.max(0, Math.min(100, Math.round((res.current / max) * 100)));
      barsHtml.push(`<div class="rpg-hud-bar-row">
        <div class="rpg-hud-bar-head">
          <span class="rpg-hud-bar-label">${escapeHtml(res.name)}</span>
          <span class="rpg-hud-bar-controls">
            <button type="button" class="rpg-hud-bar-btn" data-hud-custom-delta="-1" data-hud-custom-id="${escapeHtml(res.id)}">−</button>
            <button type="button" class="rpg-hud-bar-btn" data-hud-custom-delta="1" data-hud-custom-id="${escapeHtml(res.id)}">+</button>
          </span>
        </div>
        <div class="rpg-hud-bar-track">
          <div class="rpg-hud-bar-fill" data-effect="${escapeHtml(res.effect)}" style="--hud-bar-color:${escapeHtml(res.color)};width:${pct}%"></div>
          <span class="rpg-hud-bar-text">${res.current} / ${res.max}</span>
        </div>
      </div>`);
    }

    const statuses = Array.isArray(ctx.derived?.statuses) ? ctx.derived.statuses : [];
    const statusHtml = statuses.slice(0, 8).map(st => `<span class="rpg-hud-status-chip" title="${escapeHtml(st.name || st.id)}">${renderIconBadge({ icon: st.icon || 'sem:status.buff', size: 14 })}<span>${escapeHtml(st.name || st.id)}</span></span>`).join('');

    const itemsBySource = extractItemsBySource(ctx.actor, ctx.derived);
    const grid = buildCombatHudSlots({
      commandMenus,
      itemsBySource,
      pinnedIds: ctx.actor?.system?.hudPins || [],
      activeMenuId,
      page,
    });
    const gridHtml = grid.slots.map(slot => {
      if (slot.kind === 'empty') return `<button type="button" class="rpg-hud-slot" disabled aria-hidden="true"></button>`;
      if (slot.kind === 'back') return `<button type="button" class="rpg-hud-slot is-back" data-hud-back="1"><span class="rpg-hud-slot-key">Esc</span><span>↩ 返回</span></button>`;
      if (slot.kind === 'menu') {
        return `<button type="button" class="rpg-hud-slot is-menu" data-hud-menu="${escapeHtml(slot.id)}" title="${escapeHtml(slot.label)}">${slot.key ? `<span class="rpg-hud-slot-key">${escapeHtml(slot.key)}</span>` : ''}${renderIconBadge({ icon: slot.icon, size: 18 })}<span class="rpg-hud-slot-label">${escapeHtml(slot.label)}</span></button>`;
      }
      return `<button type="button" class="rpg-hud-slot" data-hud-action-id="${escapeHtml(slot.id)}" title="${escapeHtml(slot.label)}">${slot.key ? `<span class="rpg-hud-slot-key">${escapeHtml(slot.key)}</span>` : ''}${renderIconBadge({ icon: slot.icon, size: 18 })}<span class="rpg-hud-slot-label">${escapeHtml(slot.label)}</span></button>`;
    }).join('');

    const isCustomPos = savedPos.snap !== 'bottom-center';
    root.innerHTML = `<div class="rpg-hud-toolbar">
        <button type="button" class="rpg-hud-drag-handle" data-hud-drag title="按住拖动战斗栏（靠近边缘自动吸附）" aria-label="拖动战斗栏">⋮⋮ 拖动</button>
        <button type="button" class="rpg-hud-collapse-btn" data-hud-toggle>${collapsed ? '展开战斗栏' : '收起战斗栏'}</button>
        ${isCustomPos ? '<button type="button" class="rpg-hud-collapse-btn rpg-hud-reset-btn" data-hud-reset-pos title="复位到地图底部正中">复位居中</button>' : ''}
      </div>
      <div class="rpg-hud-shell${collapsed ? ' is-collapsed' : ''}">
        <div class="rpg-hud-left">
          <div class="rpg-hud-portrait" data-hud-portrait title="单击打开角色卡 / 双击居中镜头">${portrait ? `<img src="${escapeHtml(portrait)}" alt="">` : escapeHtml(actorName.slice(0, 1))}</div>
          <div class="rpg-hud-meta">
            <div class="rpg-hud-name">${escapeHtml(actorName)}</div>
            ${subParts.length ? `<div class="rpg-hud-sub">${escapeHtml(subParts.join(' · '))}</div>` : ''}
            <div class="rpg-hud-badges">${badgesHtml}</div>
          </div>
        </div>
        <div class="rpg-hud-center">
          ${barsHtml.join('')}
          ${statusHtml ? `<div class="rpg-hud-statuses">${statusHtml}</div>` : ''}
        </div>
        <div class="rpg-hud-grid">${gridHtml}</div>
      </div>`;
    applyPosition();
  };

  const onClick = event => {
    const resetBtn = event.target?.closest?.('[data-hud-reset-pos]');
    if (resetBtn) {
      savePos({ snap: 'bottom-center' });
      render();
      return;
    }
    const toggle = event.target?.closest?.('[data-hud-toggle]');
    if (toggle) { collapsed = !collapsed; render(); return; }
    const back = event.target?.closest?.('[data-hud-back]');
    if (back) { activeMenuId = null; page = 0; render(); return; }
    const menuBtn = event.target?.closest?.('[data-hud-menu]');
    if (menuBtn) { activeMenuId = menuBtn.dataset.hudMenu; page = 0; render(); return; }
    const portrait = event.target?.closest?.('[data-hud-portrait]');
    if (portrait) {
      const ctx = getActiveContext();
      if (ctx) {
        if (typeof api?.entities?.openToken === 'function') api.entities.openToken(ctx.tokenId);
        else api?.entities?.openSheet?.({ actorId: ctx.actor.id, tokenId: ctx.tokenId });
      }
      return;
    }
    const hpBtn = event.target?.closest?.('[data-hud-hp-delta]');
    if (hpBtn) {
      const ctx = getActiveContext();
      const delta = Number(hpBtn.dataset.hudHpDelta) || 0;
      const resId = hpBtn.dataset.hudResId || 'hp';
      if (ctx && delta) {
        if (resId === 'hp' && (api?.health?.applyDamageToTokenIds || api?.health?.applyHealingToTokenIds)) {
          if (delta < 0) void api.health.applyDamageToTokenIds?.([ctx.tokenId], { amount: Math.abs(delta) });
          else void api.health.applyHealingToTokenIds?.([ctx.tokenId], { amount: delta });
        } else {
          void api?.world?.performOperations?.([{
            type: 'actor.runtime.perform',
            payload: {
              sceneId: api?.tokens?.getActiveSceneId?.(),
              tokenId: ctx.tokenId,
              operation: { type: 'resource.step', resourceId: resId, amount: delta },
            },
          }], { source: 'combat-hud:resource-step' });
        }
      }
      return;
    }
    const customBtn = event.target?.closest?.('[data-hud-custom-delta]');
    if (customBtn) {
      const ctx = getActiveContext();
      const amount = Number(customBtn.dataset.hudCustomDelta) || 0;
      const resourceId = customBtn.dataset.hudCustomId;
      if (ctx && resourceId) {
        void api?.world?.performOperations?.([{
          type: 'actor.runtime.perform',
          payload: {
            sceneId: api?.tokens?.getActiveSceneId?.(),
            tokenId: ctx.tokenId,
            operation: { type: 'resource.customDelta', resourceId, amount },
          },
        }], { source: 'combat-hud:custom-delta' });
      }
      return;
    }
    const actionBtn = event.target?.closest?.('[data-hud-action-id]');
    if (actionBtn) {
      const ctx = getActiveContext();
      if (!ctx) return;
      const itemsBySource = extractItemsBySource(ctx.actor, ctx.derived);
      const hit = Object.values(itemsBySource).flat().find(item => String(item?.id) === String(actionBtn.dataset.hudActionId));
      if (hit) api?.actions?.beginCast?.({ action: hit, casterTokenId: ctx.tokenId, casterActorId: ctx.actor.id });
    }
  };

  const onDblClick = event => {
    if (event.target?.closest?.('[data-hud-portrait]')) {
      const ctx = getActiveContext();
      if (ctx?.token) api?.map?.panTo?.([api.mapPackage.height - Number(ctx.token.y || 0), Number(ctx.token.x || 0)]);
    }
  };

  const onKeydown = event => {
    if (isKeyboardShortcutBlocked(event, documentNode)) return;
    if (activeMenuId && (event.key === 'Backspace' || event.key === 'Escape')) {
      if (api?.actions?.isAiming?.()) return;
      event.preventDefault();
      activeMenuId = null;
      page = 0;
      render();
      return;
    }
    if (!root.hidden && !collapsed && /^[0-9\-=]$/.test(event.key) && !api?.actions?.isAiming?.()) {
      const slotBtns = root.querySelectorAll?.('.rpg-hud-slot');
      const idx = event.key === '0' ? 9 : event.key === '-' ? 10 : event.key === '=' ? 11 : Number(event.key) - 1;
      const target = slotBtns?.[idx];
      if (target && !target.disabled) {
        event.preventDefault();
        target.click();
      }
    }
  };

  const onInitClick = event => {
    const focus = event.target?.closest?.('[data-hud-focus-token]');
    if (focus?.dataset.hudFocusToken) {
      const tid = focus.dataset.hudFocusToken;
      if (typeof api?.selection?.replace === 'function') api.selection.replace([tid], tid);
      else api?.selection?.selectToken?.(tid);
      return;
    }
    const combatBtn = event.target?.closest?.('[data-hud-combat]');
    if (combatBtn?.dataset.hudCombat === 'next') {
      if (typeof api?.combat?.nextTurn === 'function') api.combat.nextTurn();
      else documentNode.querySelector?.('[data-combat-action="next"]')?.click?.();
    }
    if (combatBtn?.dataset.hudCombat === 'end') {
      if (typeof api?.combat?.endCombat === 'function') api.combat.endCombat();
      else documentNode.querySelector?.('[data-combat-action="end"]')?.click?.();
    }
  };

  const onDragStart = event => {
    const handle = event.target?.closest?.('[data-hud-drag]');
    if (!handle || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const rect = root.getBoundingClientRect?.();
    if (!rect) return;
    event.preventDefault();
    dragging = true;
    root.classList.add('is-dragging');
    dragStart = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: rect.left,
      originY: rect.top,
      width: rect.width,
      height: rect.height,
    };
    handle.setPointerCapture?.(event.pointerId);
  };

  const onDragMove = event => {
    if (!dragging || !dragStart || event.pointerId !== dragStart.pointerId) return;
    const dx = event.clientX - dragStart.startX;
    const dy = event.clientY - dragStart.startY;
    const vw = windowNode?.innerWidth || 1280;
    const vh = windowNode?.innerHeight || 720;
    const x = Math.max(6, Math.min(Math.max(6, vw - dragStart.width - 6), Math.round(dragStart.originX + dx)));
    const y = Math.max(6, Math.min(Math.max(6, vh - dragStart.height - 6), Math.round(dragStart.originY + dy)));
    root.style.left = `${x}px`;
    root.style.top = `${y}px`;
    root.style.bottom = 'auto';
    root.style.transform = 'none';
    emitHudLayout();
  };

  const onDragEnd = event => {
    if (!dragging || !dragStart || event.pointerId !== dragStart.pointerId) return;
    dragging = false;
    root.classList.remove('is-dragging');
    const rect = root.getBoundingClientRect?.();
    const vw = windowNode?.innerWidth || 1280;
    const vh = windowNode?.innerHeight || 720;
    const next = computeHudSnapPosition({
      x: rect ? rect.left : dragStart.originX,
      y: rect ? rect.top : dragStart.originY,
      width: rect?.width || dragStart.width,
      height: rect?.height || dragStart.height,
      mapRect: getMapRect(),
      viewportWidth: vw,
      viewportHeight: vh,
      threshold: 24,
    });
    dragStart = null;
    if (next.snap) savePos({ snap: next.snap });
    else savePos({ x: next.x, y: next.y, snap: null });
    render();
  };

  const onResize = () => applyPosition();

  root.addEventListener('click', onClick);
  root.addEventListener('dblclick', onDblClick);
  root.addEventListener('pointerdown', onDragStart);
  windowNode?.addEventListener?.('pointermove', onDragMove);
  windowNode?.addEventListener?.('pointerup', onDragEnd);
  windowNode?.addEventListener?.('pointercancel', onDragEnd);
  windowNode?.addEventListener?.('resize', onResize);
  initStrip.addEventListener('click', onInitClick);
  windowNode?.addEventListener?.('keydown', onKeydown);

  let resizeObserver = null;
  const mapContainer = api?.map?.getContainer?.();
  if (mapContainer && typeof windowNode?.ResizeObserver === 'function') {
    resizeObserver = new windowNode.ResizeObserver(() => applyPosition());
    resizeObserver.observe(mapContainer);
  }

  const offs = [
    api?.selection?.subscribe?.(render),
    api?.on?.('state:commit', render),
    api?.on?.('world:change', render),
    api?.on?.('combat:change', render),
  ].filter(Boolean);

  render();

  return {
    render,
    resetPosition() {
      savePos({ snap: 'bottom-center' });
      render();
    },
    getState: () => ({ visible: !root.hidden, collapsed, activeMenuId, page, snap: savedPos.snap || 'custom' }),
    destroy() {
      root.removeEventListener('click', onClick);
      root.removeEventListener('dblclick', onDblClick);
      root.removeEventListener('pointerdown', onDragStart);
      windowNode?.removeEventListener?.('pointermove', onDragMove);
      windowNode?.removeEventListener?.('pointerup', onDragEnd);
      windowNode?.removeEventListener?.('pointercancel', onDragEnd);
      windowNode?.removeEventListener?.('resize', onResize);
      initStrip.removeEventListener('click', onInitClick);
      windowNode?.removeEventListener?.('keydown', onKeydown);
      resizeObserver?.disconnect?.();
      offs.forEach(off => off?.());
      delete documentNode.body.dataset.combatHudActive;
      delete documentNode.body.dataset.combatHudCollapsed;
      emitHudLayout();
      root.remove();
      initStrip.remove();
    },
  };
}
