import { renderIconBadge } from './icon-badge.js';
import { initiativeStripHtml } from '../combat/initiative-strip.js';
import { inferSemanticIconKey } from './icon-catalog.js';
import { resolvePrimaryWeaponAction as primaryWeapon } from '../actions/primary-weapon.js';
import { inspectActionResourceCost } from '../actions/resolution.js';
import { allowsActionUi } from '../actions/ui/io.js';
import { openCastDialog } from '../actions/ui/cast-dialog.js';
import { cardLabels, detailSlot } from './cards/controls.js';
import { isKeyboardShortcutBlocked } from './keyboard-guard.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { readRuntimeState } from '../engine/state-access.js';
import { rulePanel, ruleControl } from '../ruleset/interface.js';
import { collectHudResources, readPath, combatScope } from './combat-hud-resources.js';

const VALID_EFFECTS = new Set(['liquid', 'energy', 'flame', 'calm']);
const VALID_MACRO_TYPES = new Set(['roll', 'chat', 'resource']);
const MACRO_ICON_CHOICES = [
  ['sem:spell.arcane', '奥术'],
  ['sem:combat.melee.slash', '近战'],
  ['sem:spell.fire.ball', '火焰'],
  ['sem:spell.holy.heal', '治疗'],
  ['sem:status.shield', '防御'],
  ['sem:status.speed', '迅捷'],
  ['sem:item.potion.heal', '药剂'],
  ['sem:item.scroll.*', '卷轴'],
  ['sem:class.feat.*', '专长'],
  ['sem:status.buff.*', '增益'],
];
const MACRO_TONE_CHOICES = [
  ['arcane', '奥术'], ['fire', '烈焰'], ['holy', '神圣'], ['frost', '冰霜'],
  ['lightning', '雷电'], ['martial', '武技'], ['nature', '自然'], ['item', '物品'],
];

const HUD_POS_STORAGE_KEY = 'rpgmap.combatHudPos.v1';
const HUD_HEIGHT_STORAGE_KEY = 'rpgmap.combatHudHeight.v1';
const HUD_MACROS_FALLBACK_PREFIX = 'rpgmap.hudMacros.v1:';

export const HUD_MIN_HEIGHT = 180;
export const HUD_MAX_HEIGHT = 420;
export const HUD_DEFAULT_HEIGHT = 200;

export function clampHudHeight(height, {
  min = HUD_MIN_HEIGHT,
  max = HUD_MAX_HEIGHT,
  fallback = HUD_DEFAULT_HEIGHT,
} = {}) {
  const num = Number(height);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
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

export function normalizeHudMacro(raw, index = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const type = VALID_MACRO_TYPES.has(String(raw.type || '')) ? String(raw.type) : 'roll';
  const label = String(raw.label || raw.name || '').trim();
  const payload = String(raw.payload ?? raw.expression ?? raw.text ?? '').trim();
  const resourceId = String(raw.resourceId || '').trim();
  const delta = Number.isFinite(Number(raw.delta)) ? Math.round(Number(raw.delta)) : -1;
  if (!label && !payload && type !== 'resource') return null;
  return {
    id: String(raw.id || `macro-${index + 1}`),
    label: label || (type === 'roll' ? '掷骰' : type === 'chat' ? '喊话' : '资源'),
    icon: typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim() : 'sem:spell.arcane',
    tone: typeof raw.tone === 'string' && raw.tone.trim() ? raw.tone.trim() : 'arcane',
    type,
    payload,
    resourceId,
    delta,
    note: String(raw.note || '').trim(),
  };
}

/**
 * Simple safe NdM+K roller for local fallback when no dice engine method is wired.
 */
export function evaluateSimpleDiceFormula(rawFormula) {
  const cleaned = String(rawFormula || '').trim();
  if (!cleaned) return null;
  const exprMatch = /^([0-9dDkK+\-\s()]+)/.exec(cleaned);
  if (!exprMatch) return null;
  const expr = exprMatch[1].replace(/\s+/g, '');
  const label = cleaned.slice(exprMatch[1].length).trim();
  const terms = expr.match(/[+-]?[^+-]+/g);
  if (!terms?.length) return null;
  let total = 0;
  const parts = [];
  for (const term of terms) {
    const sign = term.startsWith('-') ? -1 : 1;
    const body = term.replace(/^[+-]/, '');
    const dm = /^(\d*)[dD](\d+)$/.exec(body);
    if (dm) {
      const count = Math.max(1, Math.min(30, Number(dm[1] || 1)));
      const sides = Math.max(2, Math.min(1000, Number(dm[2])));
      const rolls = [];
      let sum = 0;
      for (let i = 0; i < count; i += 1) {
        const r = 1 + Math.floor(Math.random() * sides);
        rolls.push(r);
        sum += r;
      }
      total += sign * sum;
      parts.push(`${sign < 0 ? '-' : parts.length ? '+' : ''}[${rolls.join(',')}]`);
    } else if (/^\d+$/.test(body)) {
      const val = Number(body);
      total += sign * val;
      parts.push(`${sign < 0 ? '-' : parts.length ? '+' : ''}${val}`);
    } else {
      return null;
    }
  }
  return { formula: expr, label, total, detail: parts.join('') };
}

export function resolvePrimaryWeaponAction(actor, options = {}) {
  if (options.ruleset?.ui?.layout && !options.ruleset.ui.hud?.defaultUnarmedAction) return null;
  return primaryWeapon(actor, { ...options, inferIcon: inferSemanticIconKey });
}

function buildAmmoBadgeForAction(action, actor, { ruleset = null, worldSettings = null } = {}) {
  if (!action || !actor) return null;
  const info = inspectActionResourceCost(action, actor, { ruleset, worldSettings });
  if (!info || info.type !== 'ammo') return null;
  return {
    text: info.infinite ? '∞' : String(info.current),
    infinite: info.infinite === true,
    insufficient: !info.sufficient,
    current: info.current,
    perShot: info.perShot,
    label: info.label,
  };
}

/**
 * Pure helper building the 12-slot (4x3) Warcraft III / FVTT dual-mode action bar.
 * - Home mode:
 *   - Row 1 (slots 0..3, keys 1-4): slot 1 binds equipped primary weapon (or unarmed fallback); slots 2-4 hold pinned/other actions
 *   - Row 2 (slots 4..7, keys 5-8): FVTT-style custom macro slots
 *   - Row 3 (slots 8..11, keys 9/0/-/=): declarative commandMenus
 * - Submenu mode: 11 paginated items + slot 12 fixed "↩ 返回" button.
 */
export function buildCombatHudSlots({
  commandMenus = [],
  itemsBySource = {},
  pinnedIds = [],
  macros = [],
  activeMenuId = null,
  page = 0,
  primaryAction = null,
  actor = null,
  ruleset = null,
  worldSettings = null,
} = {}) {
  const menus = Array.isArray(commandMenus) ? commandMenus : [];
  const allItems = Object.values(itemsBySource).flat().filter(Boolean);
  const byId = new Map(allItems.map(item => [String(item.id), item]));
  const resolvedPrimary = primaryAction || (actor ? resolvePrimaryWeaponAction(actor, { ruleset, itemsBySource, worldSettings }) : null);

  const decorateActionSlot = (item, key) => {
    const ammoBadge = !item.hudControl && buildAmmoBadgeForAction(item, actor, { ruleset, worldSettings });
    const remaining = Number(item.charges?.max > 0 ? item.charges.current : item.quantity);
    const dmgFormula = item?.effects?.damage?.[0]?.formula || '';
    return {
      kind: 'action',
      key,
      id: String(item.id),
      label: item.name || item.label || item.id,
      icon: item.icon || '',
      item,
      ...(dmgFormula ? { damageFormula: dmgFormula } : {}),
      ...(ammoBadge ? { ammoBadge } : {}),
      ...(item.hudUse ? { ammoBadge: {
        current: remaining, text: item.unlimited ? '∞' : String(remaining), infinite: item.unlimited,
        insufficient: !item.unlimited && remaining <= 0,
      } } : {}),
    };
  };

  if (!activeMenuId) {
    const layout = ruleset?.ui?.layout;
    const shortcutCount = layout ? 8 : 4;
    const pinned = [];
    const seen = new Set();
    if (resolvedPrimary) {
      seen.add(String(resolvedPrimary.id));
      pinned.push(resolvedPrimary);
    }
    for (const id of Array.isArray(pinnedIds) ? pinnedIds : []) {
      const hit = byId.get(String(id));
      if (hit && !seen.has(String(hit.id))) {
        seen.add(String(hit.id));
        pinned.push(hit);
      }
      if (pinned.length >= shortcutCount) break;
    }
    if (pinned.length < shortcutCount) {
      for (const item of allItems) {
        if (seen.has(String(item.id))) continue;
        seen.add(String(item.id));
        pinned.push(item);
        if (pinned.length >= shortcutCount) break;
      }
    }
    const slots = [];
    for (let i = 0; i < shortcutCount; i += 1) {
      const item = pinned[i] || null;
      slots.push(item ? decorateActionSlot(item, String(i + 1)) : { kind: 'empty', key: String(i + 1) });
    }
    const macroList = Array.isArray(macros) ? macros : [];
    for (let i = 0; !layout && i < 4; i += 1) {
      const macro = normalizeHudMacro(macroList[i], i);
      slots.push(macro
        ? { kind: 'macro', key: String(5 + i), macroIndex: i, id: macro.id, label: macro.label, icon: macro.icon, tone: macro.tone, macro }
        : { kind: 'macro-empty', key: String(5 + i), macroIndex: i, label: '宏' });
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
  const sourceItems = activeMenuId === '__pins'
    ? pinnedIds.map(id => byId.get(String(id))).filter(Boolean)
    : activeMenu ? (Array.isArray(itemsBySource[activeMenu.source]) ? itemsBySource[activeMenu.source] : []) : [];
  const totalPages = Math.max(1, Math.ceil(sourceItems.length / 11));
  const safePage = Math.max(0, Math.min(totalPages - 1, Number(page) || 0));
  const slice = sourceItems.slice(safePage * 11, safePage * 11 + 11);
  const slots = [];
  for (let i = 0; i < 11; i += 1) {
    const item = slice[i] || null;
    slots.push(item
      ? decorateActionSlot({ ...item, icon: item.icon || activeMenu?.icon || '' }, i < 9 ? String(i + 1) : i === 9 ? '0' : '-')
      : { kind: 'empty', key: '' });
  }
  slots.push({ kind: 'back', key: 'Esc', id: '__hud_back__', label: '↩ 返回', icon: '' });
  return { mode: 'submenu', menuId: activeMenuId, slots, page: safePage, totalPages };
}

export function defaultExtractItemsBySource(actor, derived, menus = [], panel = null) {
  if (panel) {
    const groups = {};
    const native = { skills: 'skill', forms: 'form', passives: 'passive' };
    const legacy = menus.some(({ source }) => !native[source]) && defaultExtractItemsBySource(actor, derived, menus);
    for (const { source } of menus) {
      const kind = native[source];
      groups[source] = kind ? panel[source].map(item => ({
        id: kind + ':' + item.id, name: item.label || item.name, icon: item.icon,
        hudControl: { source, kind, item },
      })) : legacy[source] || [];
    }
    return groups;
  }
  const sys = actor?.system || {};
  const actions = Array.isArray(derived?.actions) ? derived.actions
    : (Array.isArray(sys.actions) ? sys.actions : []);
  const known = Array.isArray(sys.spellcasting?.spells) ? sys.spellcasting.spells : [];
  const items = Array.isArray(sys.inventory) ? sys.inventory
    : (Array.isArray(sys.items) ? sys.items : []);
  const features = Array.isArray(sys.features) ? sys.features
    : (Array.isArray(sys.feats) ? sys.feats : []);
  const stances = Array.isArray(sys.stances) ? sys.stances : [];
  const filter = menus.find(menu => menu.filter?.skills)?.filter;
  const skills = filter && readPath(derived, filter.skills);
  const split = menus.some(menu => menu.filter?.splitWeapons);
  const withSpells = menus.some(menu => menu.source === 'spells');
  const groups = { actions: [], melee: [], ranged: [], spells: [], features: [], stances,
    items: items.filter(item => item?.usable || item?.category === 'consumable')
      .map(item => ({ ...item, id: 'item:' + item.id, hudUse: item.id })),
  };
  const seen = new Set();
  for (const action of [...actions, ...known]) {
    if (!action?.id || seen.has(action.id)) continue;
    seen.add(action.id);
    if (withSpells && (action.category === 'spell' || action.cost?.type === 'spellSlot' || known.includes(action))) groups.spells.push(action);
    else if (!split) groups.actions.push(action);
    else if (action.category === 'attack' || action.check?.kind === 'attack') {
      (String(action.check?.attackType).startsWith('ranged') ? groups.ranged : groups.melee).push(action);
    } else groups.features.push(action);
  }
  if (Array.isArray(skills)) for (const skill of skills) {
    const bonus = Number(skill.total) || 0;
    groups.features.push({ id: 'skill:' + skill.id, name: skill.name, hudRoll: filter.die + (bonus < 0 ? '' : '+') + bonus });
  }
  for (const feature of features) if (feature?.id && feature.enabled !== false) {
    groups.features.push({ ...feature, id: 'feature:' + feature.id, hudPassive: true });
  }
  return groups;
}

export function reorderHudPins(pinnedIds, id, beforeId, shown = []) {
  const pins = [...new Set(pinnedIds)];
  if (beforeId === undefined) {
    return pins.includes(id) ? pins.filter(pin => pin !== id) : [id, ...pins].slice(0, 10);
  }
  for (const shownId of shown) if (!pins.includes(shownId)) pins.push(shownId);
  const index = Math.max(0, pins.indexOf(beforeId));
  const next = pins.filter(pin => pin !== id);
  next.splice(index, 0, id);
  return next.slice(0, 10);
}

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
  let lastTokenId = null, lastScope = null, lastActorId = null, lastRole;
  let destroyed = false, castDialog, reader;
  let dragging = false;
  let dragStart = null;
  let resizing = false;
  let resizeStart = null;
  let macroModal = null;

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

  const loadSavedHeight = () => {
    try {
      const raw = windowNode?.localStorage?.getItem?.(HUD_HEIGHT_STORAGE_KEY);
      return raw ? clampHudHeight(raw) : null;
    } catch { return null; }
  };

  let savedPos = loadSavedPos();
  let customHeight = loadSavedHeight();

  const savePos = pos => {
    savedPos = pos;
    try {
      windowNode?.localStorage?.setItem?.(HUD_POS_STORAGE_KEY, JSON.stringify(pos));
    } catch {}
  };

  const saveHeight = h => {
    customHeight = h === null ? null : clampHudHeight(h);
    try {
      if (customHeight === null) windowNode?.localStorage?.removeItem?.(HUD_HEIGHT_STORAGE_KEY);
      else windowNode?.localStorage?.setItem?.(HUD_HEIGHT_STORAGE_KEY, String(customHeight));
    } catch {}
  };

  const macroKey = actor => HUD_MACROS_FALLBACK_PREFIX + JSON.stringify([combatScope(api), actor.id, lastTokenId]);
  const getActorMacros = actor => {
    const actorMacros = Array.isArray(actor?.system?.hudMacros) ? actor.system.hudMacros : null;
    if (actorMacros) return actorMacros;
    if (actor?.id) {
      try {
        const raw = windowNode?.localStorage?.getItem?.(macroKey(actor));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch {}
    }
    return [];
  };

  const saveActorMacros = async (ctx, nextMacros) => {
    if (!isCurrent(ctx)) return;
    const clean = nextMacros.slice(0, 4).map((m, i) => normalizeHudMacro(m, i));
    try {
      windowNode?.localStorage?.setItem?.(macroKey(ctx.actor), JSON.stringify(clean));
    } catch {}
    if (typeof api?.world?.performOperations === 'function') {
      try {
        await api.world.performOperations([{
          type: 'actor.runtime.perform',
          payload: {
            sceneId: api?.tokens?.getActiveSceneId?.(),
            tokenId: ctx.tokenId,
            operation: { type: 'hud.setMacros', macros: clean },
          },
        }], { source: 'combat-hud:set-macros' });
      } catch {}
    }
    render();
  };

  const executeMacro = async (ctx, macro) => {
    if (!ctx || !macro) return;
    const actorName = ctx.token?.name || ctx.actor?.name || '角色';
    if (macro.type === 'roll') {
      const expr = macro.payload || '1d20';
      const rolled = evaluateSimpleDiceFormula(expr);
      const label = rolled?.label || macro.label || '检定';
      const summary = rolled
        ? `${actorName} 执行宏【${label}】(${rolled.formula}): ${rolled.detail} = ${rolled.total}`
        : `${actorName} 执行宏【${macro.label}】：${expr}`;
      if (typeof api?.chat?.roll === 'function') {
        api.chat.roll(summary, { formula: rolled?.formula || expr, total: rolled?.total });
      } else if (typeof api?.chat?.message === 'function') {
        api.chat.message(summary);
      } else if (typeof api?.chat?.say === 'function') {
        api.chat.say(summary);
      }
      api?.setStatus?.(summary);
      return;
    }
    if (macro.type === 'chat') {
      const text = macro.payload || macro.label || '';
      const msg = `${actorName}：${text}`;
      if (typeof api?.chat?.message === 'function') api.chat.message(msg);
      else if (typeof api?.chat?.say === 'function') api.chat.say(msg);
      api?.setStatus?.(msg);
      return;
    }
    if (macro.type === 'resource' && macro.resourceId) {
      const delta = Number.isFinite(Number(macro.delta)) ? Math.round(Number(macro.delta)) : -1;
      void api?.world?.performOperations?.([{
        type: 'actor.runtime.perform',
        payload: {
          sceneId: api?.tokens?.getActiveSceneId?.(),
          tokenId: ctx.tokenId,
          operation: { type: 'resource.customDelta', resourceId: macro.resourceId, amount: delta },
        },
      }], { source: 'combat-hud:macro-resource' });
      if (macro.note) {
        const msg = `${actorName}：${macro.note}`;
        if (typeof api?.chat?.message === 'function') api.chat.message(msg);
        else if (typeof api?.chat?.say === 'function') api.chat.say(msg);
      }
    }
  };

  const closeMacroModal = () => {
    macroModal?.remove();
    macroModal = null;
  };

  const openMacroEditor = (ctx, macroIndex) => {
    closeMacroModal();
    if (!ctx) return;
    const currentMacros = getActorMacros(ctx.actor);
    const existing = normalizeHudMacro(currentMacros[macroIndex], macroIndex) || {
      id: `macro-${macroIndex + 1}`,
      label: '',
      icon: 'sem:spell.arcane',
      tone: 'arcane',
      type: 'roll',
      payload: '1d20+5',
      resourceId: '',
      delta: -1,
      note: '',
    };
    const customList = Array.isArray(ctx.actor?.system?.runtime?.customResources)
      ? ctx.actor.system.runtime.customResources.map(normalizeCustomResource)
      : [];

    macroModal = documentNode.createElement('div');
    macroModal.className = 'rpg-macro-modal-backdrop';
    macroModal.setAttribute('data-keyboard-trap', 'true');
    const iconOptions = MACRO_ICON_CHOICES.map(([val, lbl]) => `<option value="${escapeHtml(val)}"${existing.icon === val ? ' selected' : ''}>${escapeHtml(lbl)}</option>`).join('');
    const toneOptions = MACRO_TONE_CHOICES.map(([val, lbl]) => `<option value="${escapeHtml(val)}"${existing.tone === val ? ' selected' : ''}>${escapeHtml(lbl)}</option>`).join('');
    const resOptions = customList.length
      ? customList.map(r => `<option value="${escapeHtml(r.id)}"${existing.resourceId === r.id ? ' selected' : ''}>${escapeHtml(r.name)} (${r.current}/${r.max})</option>`).join('')
      : '<option value="">（无自定义资源）</option>';

    macroModal.innerHTML = `<form class="rpg-macro-modal" data-macro-form>
      <div class="rpg-macro-modal-head">
        <strong>编辑宏槽位 #${5 + macroIndex}</strong>
        <button type="button" class="rpg-macro-btn" data-macro-close>×</button>
      </div>
      <label>名称<input type="text" name="label" value="${escapeHtml(existing.label)}" placeholder="例如：察觉检定 / 圣疗喊话" autocomplete="off"></label>
      <div class="rpg-macro-row">
        <label>类型<select name="type" data-macro-type>
          <option value="roll"${existing.type === 'roll' ? ' selected' : ''}>掷骰宏 (roll)</option>
          <option value="chat"${existing.type === 'chat' ? ' selected' : ''}>喊话/描写 (chat)</option>
          <option value="resource"${existing.type === 'resource' ? ' selected' : ''}>资源增减 (resource)</option>
        </select></label>
        <label>图标<select name="icon">${iconOptions}</select></label>
        <label>色调<select name="tone">${toneOptions}</select></label>
      </div>
      <div data-macro-field="payload" ${existing.type === 'resource' ? 'hidden' : ''}>
        <label>${existing.type === 'chat' ? '台词/动作描写' : '骰子表达式与标签'}<input type="text" name="payload" value="${escapeHtml(existing.payload)}" placeholder="${existing.type === 'chat' ? '例如：举起圣徽高声祈祷！' : '例如：1d20+7 察觉检定'}" autocomplete="off"></label>
      </div>
      <div class="rpg-macro-row" data-macro-field="resource" ${existing.type === 'resource' ? '' : 'hidden'}>
        <label style="flex:2">目标资源<select name="resourceId">${resOptions}</select></label>
        <label style="flex:1">增减值<input type="number" name="delta" value="${escapeHtml(existing.delta)}"></label>
      </div>
      <div data-macro-field="note" ${existing.type === 'resource' ? '' : 'hidden'}>
        <label>可选附带提示<input type="text" name="note" value="${escapeHtml(existing.note)}" placeholder="例如：消耗 1 点充能" autocomplete="off"></label>
      </div>
      <div class="rpg-macro-modal-actions">
        <button type="button" class="rpg-macro-btn is-danger" data-macro-delete>清空槽位</button>
        <span style="flex:1"></span>
        <button type="button" class="rpg-macro-btn" data-macro-close>取消</button>
        <button type="submit" class="rpg-macro-btn is-primary">保存宏</button>
      </div>
    </form>`;
    documentNode.body.appendChild(macroModal);

    const form = macroModal.querySelector('[data-macro-form]');
    const typeSelect = form.querySelector('[data-macro-type]');
    typeSelect?.addEventListener('change', () => {
      const t = typeSelect.value;
      const payloadWrap = form.querySelector('[data-macro-field="payload"]');
      const resWrap = form.querySelector('[data-macro-field="resource"]');
      const noteWrap = form.querySelector('[data-macro-field="note"]');
      if (payloadWrap) payloadWrap.hidden = t === 'resource';
      if (resWrap) resWrap.hidden = t !== 'resource';
      if (noteWrap) noteWrap.hidden = t !== 'resource';
    });
    macroModal.addEventListener('click', ev => {
      if (ev.target === macroModal || ev.target?.closest?.('[data-macro-close]')) {
        closeMacroModal();
        return;
      }
      if (ev.target?.closest?.('[data-macro-delete]')) {
        const next = [...currentMacros];
        next[macroIndex] = null;
        closeMacroModal();
        void saveActorMacros(ctx, next);
      }
    });
    form.addEventListener('submit', ev => {
      ev.preventDefault();
      const fd = new FormData(form);
      const next = [...currentMacros];
      next[macroIndex] = normalizeHudMacro({
        id: existing.id,
        label: fd.get('label'),
        type: fd.get('type'),
        icon: fd.get('icon'),
        tone: fd.get('tone'),
        payload: fd.get('payload'),
        resourceId: fd.get('resourceId'),
        delta: fd.get('delta'),
        note: fd.get('note'),
      }, macroIndex);
      closeMacroModal();
      void saveActorMacros(ctx, next);
    });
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

  const placeStrip = () => {
    if (initStrip.hidden) return;
    const map = getMapRect();
    initStrip.style.left = `${Math.round(map.left + map.width / 2)}px`;
    initStrip.style.top = `${Math.round(map.top + 8)}px`;
    initStrip.style.maxWidth = `${Math.max(0, map.width - 24)}px`;
  };
  const applyPosition = ({ useSnap = true } = {}) => {
    placeStrip();
    if (root.hidden) {
      delete documentNode.body.dataset.combatHudActive;
      emitHudLayout();
      return;
    }
    const vw = windowNode?.innerWidth || 1280;
    const vh = windowNode?.innerHeight || 720;
    const mapRect = getMapRect();
    const rect = root.getBoundingClientRect?.() || { width: 720, height: 200 };
    const w = rect.width || 720;
    const h = rect.height || 200;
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
    emitHudLayout();
  };

  const getActiveContext = () => {
    const scope = combatScope(api);
    if (!scope || destroyed) return null;
    const tokenId = api?.selection?.getPrimaryTokenId?.() || null;
    if (!tokenId) return null;
    let resolved = null;
    if (typeof api?.tokens?.resolveActor === 'function') {
      try { resolved = api.tokens.resolveActor(tokenId); } catch { resolved = null; }
    }
    const token = resolved?.token || api?.tokens?.get?.(tokenId) || null;
    if (!token || token.audienceRestricted || token.publicHealthBand) return null;
    const mp = readConnectionState(api);
    if ((mp?.connected || mp?.retainsServerState) && !api.multiplayer.canControlToken?.(tokenId)) return null;
    const actor = resolved?.actor || api?.tokens?.getActor?.(token.actorId) || null;
    if (!actor || actor.rulesetId && actor.rulesetId !== api.ruleset?.id) return null;
    let derived = resolved?.derived || null;
    if (!derived) {
      const deriveFn = api?.ruleset?.actor?.derive || api?.ruleset?.deriveActor || api?.entities?.deriveActor;
      try { derived = typeof deriveFn === 'function' ? deriveFn(actor, { token }) : null; } catch { derived = null; }
    }
    if (!derived) derived = actor?.system || {};
    const gm = !readRuntimeState(api).audienceProjection &&
      (mp?.connected || mp?.retainsServerState ? mp.session?.role === 'gm' : true);
    const panel = rulePanel(api.ruleset, derived, { gm });
    return { tokenId, token, actor, derived, scope, gm, panel };
  };
  const isCurrent = ctx => {
    const active = !destroyed && getActiveContext();
    return active && active.scope === ctx.scope && active.tokenId === ctx.tokenId
      && active.actor.id === ctx.actor.id && active.gm === ctx.gm;
  };
  const resetControls = () => {
    closeMacroModal();
    castDialog?.close?.();
    reader?.close?.();
    castDialog = reader = dragged = dragStart = resizeStart = null;
    dragging = resizing = false;
    activeMenuId = null;
    page = 0;
  };

  let stripMarkup = '';
  const renderInitStrip = () => {
    const html = combatScope(api) ? initiativeStripHtml(api.combat?.getCombat?.(), api, escapeHtml) : '';
    if (stripMarkup === html) return;
    stripMarkup = html;
    initStrip.hidden = !html;
    initStrip.innerHTML = html;
    placeStrip();
    initStrip.querySelector?.('[aria-current="step"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  const render = () => {
    if (destroyed) return;
    renderInitStrip();
    const ctx = getActiveContext();
    if (lastScope !== ctx?.scope || lastTokenId !== ctx?.tokenId || lastActorId !== ctx?.actor.id || lastRole !== ctx?.gm) {
      if (lastScope !== ctx?.scope) collapsed = false;
      lastScope = ctx?.scope;
      lastTokenId = ctx?.tokenId;
      lastActorId = ctx?.actor.id;
      lastRole = ctx?.gm;
      resetControls();
    }
    if (!ctx) {
      root.hidden = true;
      root.innerHTML = '';
      delete documentNode.body.dataset.combatHudActive;
      delete documentNode.body.dataset.combatHudCollapsed;
      emitHudLayout();
      return;
    }
    const { panel } = ctx;
    root.hidden = false;
    documentNode.body.dataset.combatHudActive = 'true';
    documentNode.body.dataset.combatHudCollapsed = collapsed ? 'true' : 'false';

    const hudCfg = api?.ruleset?.ui?.hud || {};
    const leftBadges = Array.isArray(hudCfg.leftBadges) ? hudCfg.leftBadges.slice(0, 6) : [];
    const defaults = hudCfg.primaryResources || [];
    const primaryResources = panel ? [
      ...defaults.filter(r => !panel.resources.some(pool => pool.id === r.id)),
      ...panel.resources,
    ] : defaults;
    const menus = (hudCfg.commandMenus || []).filter(menu => !panel || !Object.hasOwn(panel, menu.source) || panel[menu.source].length);
    const commandMenus = menus.map(menu => menu.filter?.splitWeapons ? { ...menu, source: 'melee' } : menu);
    if (menus.some(menu => menu.filter?.splitWeapons)) {
      commandMenus.push({ id: '__ranged', source: 'ranged', label: '远程', icon: 'sem:combat.ranged.bow' });
    }
    const portrait = ctx.token.img || ctx.actor.img || '';
    const actorName = ctx.token.name || ctx.actor.name || '单位';
    const level = ctx.actor?.system?.identity?.level;
    const subParts = [];
    if (!panel && level) subParts.push(`Lv.${level}`);
    const formLabel = panel ? panel.forms.find(f => f.active)?.label : ctx.actor?.system?.currentFormId;
    if (formLabel) subParts.push(formLabel);

    const badgesHtml = leftBadges.map(b => {
      const val = resolveHudBadgeValue(ctx.derived, b.path);
      return `<span class="rpg-hud-badge" data-tone="${escapeHtml(b.tone || 'neutral')}" title="${escapeHtml(b.label)}">${renderIconBadge({ icon: b.icon }, { ruleset: api.ruleset, size: 15 })}<span class="rpg-hud-badge-label">${escapeHtml(b.label)}</span><span class="rpg-hud-badge-val">${escapeHtml(val)}</span></span>`;
    }).join('');

    const barsHtml = [];
    for (const res of primaryResources) {
      const cur = Number(res.current ?? readPath(ctx.derived, res.path));
      const max = Number(res.max ?? readPath(ctx.derived, res.maxPath));
      const health = res.id === 'hp' && !panel?.resources.includes(res) && api.ruleset?.capabilities?.health;
      if (!Number.isFinite(cur) || !Number.isFinite(max) || max <= 0) continue;
      const pct = Math.max(0, Math.min(100, Math.round((cur / max) * 100)));
      barsHtml.push(`<div class="rpg-hud-bar-row">
        <div class="rpg-hud-bar-head">
          <span class="rpg-hud-bar-label">${panel && res.icon ? renderIconBadge(res, { ruleset: api.ruleset, size: 14 }) : ''}${escapeHtml(res.label)}</span>
          ${!panel || res.editable || health ? `<span class="rpg-hud-bar-controls">
            <button type="button" class="rpg-hud-bar-btn" data-hud-hp-delta="-1" data-hud-res-id="${escapeHtml(res.id)}"${panel && cur <= 0 ? ' disabled' : ''}>−1</button>
            <button type="button" class="rpg-hud-bar-btn" data-hud-hp-delta="1" data-hud-res-id="${escapeHtml(res.id)}"${panel && cur >= max ? ' disabled' : ''}>+1</button>
          </span>` : ''}
        </div>
        <div class="rpg-hud-bar-track">
          <div class="rpg-hud-bar-fill" data-effect="${escapeHtml(res.effect || 'liquid')}" style="--hud-bar-color:${/^#[0-9a-f]{6}$/i.test(res.color) ? res.color : '#dc2626'};width:${pct}%"></div>
          <span class="rpg-hud-bar-text">${cur} / ${max}</span>
        </div>
      </div>`);
    }

    const resources = panel ? [] : collectHudResources(ctx.derived, hudCfg);
    if (resources.length) barsHtml.push(`<div class="rpg-hud-resources">${resources.map(r =>
      `<span${r.current <= 0 ? ' class="is-empty"' : ''}>${escapeHtml(r.label)} <b>${r.current}/${r.max}</b></span>`).join('')}</div>`);
    const customList = !panel && Array.isArray(ctx.actor?.system?.runtime?.customResources)
      ? ctx.actor.system.runtime.customResources.map(normalizeCustomResource).filter(r => r.showInHud)
      : [];
    for (const res of customList.slice(0, 8)) {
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

    const worldSettings = readRuntimeState(api).preferences?.worldV2?.settings || null;
    const itemsBySource = extractItemsBySource(ctx.actor, ctx.derived, menus, panel);
    const primaryAction = resolvePrimaryWeaponAction(ctx.actor, { ruleset: api?.ruleset, itemsBySource, worldSettings });
    const weaponGroup = String(primaryAction?.check?.attackType).startsWith('ranged') ? itemsBySource.ranged : itemsBySource.melee;
    if (weaponGroup && primaryAction && !weaponGroup.some(item => item.id === primaryAction.id)) weaponGroup.unshift(primaryAction);
    const pins = panel ? [] : ctx.actor?.system?.hudPins || [];
    const grid = buildCombatHudSlots({
      commandMenus,
      itemsBySource,
      pinnedIds: pins,
      macros: panel ? [] : getActorMacros(ctx.actor),
      activeMenuId,
      page,
      primaryAction,
      actor: ctx.actor,
      ruleset: api?.ruleset,
      worldSettings,
    });
    page = grid.page;
    const tabs = commandMenus.slice();
    const melee = tabs.findIndex(menu => menu.filter?.splitWeapons);
    if (melee >= 0) tabs.splice(melee + 1, 0, tabs.pop());
    const controls = (panel ? tabs : [{ id: '__pins', label: '★ 置顶' }, ...tabs]).map(menu =>
      `<button type="button" class="rpg-hud-collapse-btn" data-hud-tab="${escapeHtml(menu.id)}" aria-pressed="${activeMenuId === menu.id}" title="${menu.id === '__pins' ? '右键动作置顶，拖到这里置顶，打开后拖动排序' : escapeHtml(menu.label)}">${escapeHtml(menu.label)}</button>`).join('');
    const pager = grid.totalPages > 1 ? `<button type="button" data-hud-page="-1" class="rpg-hud-collapse-btn" aria-label="上一页"${page ? '' : ' disabled'}>‹</button>
      <span>${page + 1}/${grid.totalPages}</span><button type="button" data-hud-page="1" class="rpg-hud-collapse-btn" aria-label="下一页"${page + 1 < grid.totalPages ? '' : ' disabled'}>›</button>` : '';
    const empty = activeMenuId && !grid.slots.some(slot => slot.kind === 'action');
    const labels = api.ruleset?.actor?.cardLibrary && cardLabels(ctx.actor.system);
    const gridHtml = grid.slots.map(slot => {
      if (slot.kind === 'empty') return `<button type="button" class="rpg-hud-slot" disabled aria-hidden="true"></button>`;
      if (slot.kind === 'back') return `<button type="button" class="rpg-hud-slot is-back" data-hud-back="1"><span class="rpg-hud-slot-key">Esc</span><span>↩ 返回</span></button>`;
      if (slot.kind === 'macro-empty') {
        return `<button type="button" class="rpg-hud-slot is-macro-empty" data-hud-macro-edit="${slot.macroIndex}" title="点击添加宏按键（快捷键 ${slot.key}）"><span class="rpg-hud-slot-key">${slot.key}</span><span class="rpg-hud-macro-plus">+</span><span class="rpg-hud-slot-label">宏</span></button>`;
      }
      if (slot.kind === 'macro') {
        return `<button type="button" class="rpg-hud-slot is-macro" data-hud-macro-idx="${slot.macroIndex}" title="${escapeHtml(slot.label)}（左键执行 / 右键编辑）"><span class="rpg-hud-slot-key">${slot.key}</span>${renderIconBadge({ icon: slot.icon, tone: slot.tone, size: 18 })}<span class="rpg-hud-slot-label">${escapeHtml(slot.label)}</span></button>`;
      }
      if (slot.kind === 'menu') {
        return `<button type="button" class="rpg-hud-slot is-menu" data-hud-menu="${escapeHtml(slot.id)}" title="${escapeHtml(slot.label)}">${slot.key ? `<span class="rpg-hud-slot-key">${escapeHtml(slot.key)}</span>` : ''}${renderIconBadge({ icon: slot.icon }, { ruleset: api.ruleset, size: 18 })}<span class="rpg-hud-slot-label">${escapeHtml(slot.label)}</span></button>`;
      }
      const ammo = slot.ammoBadge || null;
      const control = slot.item?.hudControl;
      const held = !control && !slot.item?.hudUse && labels?.get(slot.id);
      const label = held?.name || slot.label;
      const icon = held?.icon || slot.icon;
      const tipParts = [label];
      if (control) {
        const { item, kind } = control;
        if (kind === 'skill' && item.usable) tipParts.push(panel.aliases.use || '使用');
        if (item.cost != null) tipParts.push(item.resourceLabel + ' × ' + item.cost);
        if (item.active) tipParts.push('当前形态');
        if (item.description) tipParts.push(item.description);
      } else if (api?.actions?.quickSpell?.(slot.item) || api?.actions?.activeAbility?.(slot.item, ctx.actor)) tipParts.push('瞄准后按 Enter 释放，Esc 取消');
      const fixed = slot.id === primaryAction?.id;
      const pinned = pins.includes(slot.id);
      const inactive = control ? (control.kind === 'form' ? control.item.active : control.kind === 'skill' && !control.item.usable)
        : !slot.item?.hudPassive && !slot.item?.hudUse && !allowsActionUi(api.ruleset, slot.item);
      if (!panel) tipParts.push(fixed ? '主武器固定在首格' : (pinned ? '右键取消置顶' : '右键置顶') + ' · 可拖动排序');
      if (slot.damageFormula) tipParts.push(slot.damageFormula);
      if (ammo) tipParts.push((slot.item?.hudUse ? '剩余 ' : '弹药 ') + (ammo.infinite ? '∞' : ammo.current + (ammo.insufficient ? '（不足）' : '')));
      const ammoHtml = ammo ? `<span class="rpg-hud-slot-ammo${ammo.insufficient ? ' is-short' : ''}">${escapeHtml(ammo.text)}</span>` : '';
      const button = `<button type="button" class="rpg-hud-slot${ammo?.insufficient ? ' is-ammo-short' : ''}" data-hud-action-id="${escapeHtml(slot.id)}" draggable="${!panel && !fixed}" data-pinned="${pinned}"${inactive ? ' disabled' : ''}${control?.kind === 'form' ? ' aria-pressed="' + control.item.active + '"' : ''} title="${escapeHtml(tipParts.join(' · '))}">${slot.key ? `<span class="rpg-hud-slot-key">${escapeHtml(slot.key)}</span>` : ''}${ammoHtml}${renderIconBadge(icon ? { id: slot.id, icon, name: label, category: slot.item?.category, iconTone: slot.item?.iconTone } : (slot.item || { name: label }), { ruleset: api.ruleset, size: 18 })}<span class="rpg-hud-slot-label">${escapeHtml(label)}</span></button>`;
      return api.ruleset?.actor?.cardLibrary && !slot.item?.hudUse && control?.kind !== 'form' ? detailSlot(button, slot.id, label) : button;
    }).join('');

    const isCustomLayout = savedPos.snap !== 'bottom-center' || customHeight !== null;
    const shellStyle = !collapsed && customHeight ? ` style="height:${customHeight}px"` : '';
    root.innerHTML = `<div class="rpg-hud-toolbar">
        <button type="button" class="rpg-hud-drag-handle" data-hud-drag title="按住拖动战斗栏（靠近边缘自动吸附）" aria-label="拖动战斗栏">⋮⋮ 拖动</button>
        <button type="button" class="rpg-hud-collapse-btn" data-hud-toggle>${collapsed ? '展开战斗栏' : '收起战斗栏'}</button>
        ${!collapsed && api.ruleset?.actor?.cardLibrary && ctx.actor.system?.cardLibrary?.length ? `<button type="button" class="rpg-hud-collapse-btn" data-rc-shortcut="">${escapeHtml(panel?.aliases.cards || '规则卡')}</button>` : ''}
        ${collapsed ? '' : controls + pager}
        ${isCustomLayout ? '<button type="button" class="rpg-hud-collapse-btn rpg-hud-reset-btn" data-hud-reset-pos title="复位位置与高度">复位居中</button>' : ''}
      </div>
      <div class="rpg-hud-shell${collapsed ? ' is-collapsed' : ''}"${shellStyle}>
        <div class="rpg-hud-resize-handle" data-hud-resize title="向上/向下拖拽调整战斗栏高度"></div>
        <div class="rpg-hud-col-portrait">
          <div class="rpg-hud-portrait" data-hud-portrait title="单击打开角色卡 / 双击居中镜头">${portrait ? `<img src="${escapeHtml(portrait)}" alt="">` : escapeHtml(actorName.slice(0, 1))}</div>
          <div class="rpg-hud-name" title="${escapeHtml(actorName)}">${escapeHtml(actorName)}</div>
          ${subParts.length ? `<div class="rpg-hud-sub">${escapeHtml(subParts.join(' · '))}</div>` : ''}
        </div>
        <div class="rpg-hud-col-badges">
          ${badgesHtml}
        </div>
        <div class="rpg-hud-center">
          ${barsHtml.join('')}
          ${statusHtml ? `<div class="rpg-hud-statuses">${statusHtml}</div>` : ''}
        </div>
        <div class="rpg-hud-grid">${gridHtml}${empty ? `<span class="rpg-hud-empty">${activeMenuId === '__pins' ? '右键动作或拖到 ★ 置顶' : '此角色暂无这类动作'}</span>` : ''}</div>
      </div>`;
    applyPosition();
  };

  const inspect = async (ctx, id, fallback) => {
    const detail = await import('./cards/detail.js');
    if (!isCurrent(ctx)) return;
    const control = fallback?.hudControl;
    reader = control ? detail.openCardDetail(documentNode, {
      api, ruleset: api.ruleset, actor: ctx.actor, derived: ctx.derived, collection: control.source,
      item: control.item, id: control.item.id, worldSettings: readRuntimeState(api).preferences?.worldV2?.settings,
    }) : detail.inspectShortcut(documentNode, api, ctx, id, fallback?.id === id ? fallback : null);
  };
  const onClick = event => {
    const live = getActiveContext();
    if (!live || lastScope !== live.scope || lastActorId !== live.actor.id ||
      lastTokenId !== live.tokenId || lastRole !== live.gm) { render(); return; }
    const info = event.target?.closest?.('[data-rc-shortcut]');
    if (info && api.ruleset?.actor?.cardLibrary) {
      event.preventDefault();
      const ctx = getActiveContext();
      if (!ctx) return;
      const id = info.dataset.rcShortcut;
      const itemsBySource = extractItemsBySource(ctx.actor, ctx.derived, api.ruleset.ui?.hud?.commandMenus, ctx.panel);
      const fallback = Object.values(itemsBySource).flat().find(r => r?.id === id) ||
        resolvePrimaryWeaponAction(ctx.actor, { ruleset: api.ruleset, itemsBySource, worldSettings: api.getState?.()?.preferences?.worldV2?.settings });
      void inspect(ctx, id, fallback);
      return;
    }
    const resetBtn = event.target?.closest?.('[data-hud-reset-pos]');
    if (resetBtn) {
      savePos({ snap: 'bottom-center' });
      saveHeight(null);
      render();
      return;
    }
    const toggle = event.target?.closest?.('[data-hud-toggle]');
    if (toggle) { collapsed = !collapsed; render(); return; }
    const back = event.target?.closest?.('[data-hud-back]');
    if (back) { activeMenuId = null; page = 0; render(); return; }
    const tab = event.target?.closest?.('[data-hud-tab]')?.dataset.hudTab;
    if (tab) { activeMenuId = activeMenuId === tab ? null : tab; page = 0; render(); return; }
    const turn = event.target?.closest?.('[data-hud-page]')?.dataset.hudPage;
    if (turn) { page += Number(turn); render(); return; }
    const menuBtn = event.target?.closest?.('[data-hud-menu]');
    if (menuBtn) { activeMenuId = menuBtn.dataset.hudMenu; page = 0; render(); return; }
    const macroEmptyBtn = event.target?.closest?.('[data-hud-macro-edit]');
    if (macroEmptyBtn) {
      const ctx = getActiveContext();
      if (ctx) openMacroEditor(ctx, Number(macroEmptyBtn.dataset.hudMacroEdit) || 0);
      return;
    }
    const macroBtn = event.target?.closest?.('[data-hud-macro-idx]');
    if (macroBtn) {
      const ctx = getActiveContext();
      if (ctx) {
        const idx = Number(macroBtn.dataset.hudMacroIdx) || 0;
        const macro = normalizeHudMacro(getActorMacros(ctx.actor)[idx], idx);
        if (macro) void executeMacro(ctx, macro);
      }
      return;
    }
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
        if (ctx.panel && (resId !== 'hp' || ctx.panel.resources.some(item => item.id === resId))) {
          const step = ruleControl(ctx.panel, 'resource', resId, delta);
          if (step) void applyHudOperation(ctx, step);
        } else if (resId === 'hp' && (!ctx.panel || api.ruleset?.capabilities?.health) && (api?.health?.applyDamageToTokenIds || api?.health?.applyHealingToTokenIds)) {
          if (delta < 0) void api.health.applyDamageToTokenIds?.([ctx.tokenId], { amount: Math.abs(delta) });
          else void api.health.applyHealingToTokenIds?.([ctx.tokenId], { amount: delta });
        } else if (!ctx.panel) {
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
      const worldSettings = readRuntimeState(api).preferences?.worldV2?.settings || null;
      const itemsBySource = extractItemsBySource(ctx.actor, ctx.derived, api?.ruleset?.ui?.hud?.commandMenus, ctx.panel);
      const primaryAction = resolvePrimaryWeaponAction(ctx.actor, { ruleset: api?.ruleset, itemsBySource, worldSettings });
      const targetId = String(actionBtn.dataset.hudActionId);
      const hit = (primaryAction && String(primaryAction.id) === targetId)
        ? primaryAction
        : Object.values(itemsBySource).flat().find(item => String(item?.id) === targetId);
      if (!hit) return;
      if (hit.hudControl) {
        const { kind, item } = hit.hudControl;
        if (kind === 'passive') return void inspect(ctx, targetId, hit);
        const operation = ruleControl(ctx.panel, kind, item.id);
        if (operation) void applyHudOperation(ctx, operation);
        return;
      }
      if (hit.hudRoll) return void executeMacro(ctx, { type: 'roll', payload: hit.hudRoll, label: hit.name });
      if (hit.hudPassive) {
        if (api.ruleset?.actor?.cardLibrary) void inspect(ctx, targetId, hit);
        else api.setStatus?.(hit.name + ' · ' + (hit.description || '被动特性'));
        return;
      }
      if (hit.hudUse) {
        const remaining = hit.charges?.max > 0 ? hit.charges.current : hit.quantity;
        const announce = () => api.chat?.system?.(ctx.actor.name + ' 使用了「' + hit.name + '」' + (hit.useEffect || ''));
        const use = hit.usable && api.ruleset?.actor?.itemUseOperation;
        if (hit.unlimited && !use) { announce(); return; }
        if (!hit.unlimited && remaining <= 0) { api.setStatus?.(hit.name + ' 已耗尽'); return; }
        void applyHudOperation(ctx, { type: use || 'item.consume', itemId: hit.hudUse, amount: 1 }, announce);
        return;
      }
      const ammoBadge = buildAmmoBadgeForAction(hit, ctx.actor, { ruleset: api?.ruleset, worldSettings });
      if (ammoBadge || api.ruleset?.ui?.hud?.castPresets?.length) {
        castDialog?.close?.();
        castDialog = openCastDialog({
          documentNode,
          action: hit,
          casterActor: ctx.actor,
          casterToken: ctx.token,
          selectedTargetIds: api?.selection?.getSelectedTokenIds?.() || [],
          ruleset: api?.ruleset,
          worldSettings,
          isGm: ctx.gm,
          api,
          onAim: opts => isCurrent(ctx) && api?.actions?.beginCast?.({ action: hit, casterTokenId: ctx.tokenId, casterActorId: ctx.actor.id, ...opts }),
          onCastNow: opts => isCurrent(ctx) && void api?.actions?.castImmediate?.({ action: hit, casterTokenId: ctx.tokenId, casterActorId: ctx.actor.id, ...opts }),
        });
      } else {
        api?.actions?.beginCast?.({ action: hit, casterTokenId: ctx.tokenId, casterActorId: ctx.actor.id });
      }
    }
  };

  const applyHudOperation = async (ctx, operation, onSuccess) => {
    try {
      await api.world.performOperations([{
        type: 'actor.runtime.perform',
        payload: { sceneId: api.tokens.getActiveSceneId?.(), tokenId: ctx.tokenId, actorId: ctx.actor.id, operation },
      }], { source: 'combat-hud:' + operation.type });
      if (isCurrent(ctx)) { onSuccess?.(); render(); }
    } catch (error) { if (isCurrent(ctx)) api.setStatus?.(error.message || '快捷栏操作失败'); }
  };

  const setPin = (id, beforeId, shown) => {
    const ctx = getActiveContext();
    if (!ctx || ctx.panel || ctx.scope !== lastScope || ctx.tokenId !== lastTokenId) return;
    const pins = reorderHudPins(ctx.actor.system.hudPins || [], id, beforeId, shown);
    void applyHudOperation(ctx, { type: 'hud.setPins', pins });
  };
  let dragged = null;
  const onSlotDrag = event => {
    if (event.type === 'dragend') { dragged = null; return; }
    const slot = event.target?.closest?.('[data-hud-action-id][draggable="true"]');
    if (event.type === 'dragstart') {
      if (!slot) return;
      dragged = { tokenId: lastTokenId, id: slot.dataset.hudActionId };
      event.dataTransfer.setData('application/x-rpgmap-hud', dragged.id);
      event.dataTransfer.effectAllowed = 'move';
      return;
    }
    if (!dragged || dragged.tokenId !== lastTokenId) return;
    const toPin = event.target.closest('[data-hud-tab="__pins"]');
    if (!slot && !toPin) return;
    event.preventDefault();
    if (event.type !== 'drop') return;
    const shown = !activeMenuId ? Array.from(root.querySelectorAll('[data-hud-action-id][draggable="true"]'), btn => btn.dataset.hudActionId) : [];
    if (dragged.id !== slot?.dataset.hudActionId) setPin(dragged.id, slot?.dataset.hudActionId || null, shown);
    dragged = null;
  };
  const onContextMenu = event => {
    const slot = event.target?.closest?.('[data-hud-action-id][draggable="true"]');
    if (slot) { event.preventDefault(); setPin(slot.dataset.hudActionId); return; }
    const macroBtn = event.target?.closest?.('[data-hud-macro-idx],[data-hud-macro-edit]');
    if (!macroBtn) return;
    event.preventDefault();
    const ctx = getActiveContext();
    if (!ctx) return;
    const rawIdx = macroBtn.dataset.hudMacroIdx ?? macroBtn.dataset.hudMacroEdit;
    openMacroEditor(ctx, Number(rawIdx) || 0);
  };

  const onDblClick = event => {
    if (event.target?.closest?.('[data-hud-portrait]')) {
      const ctx = getActiveContext();
      if (ctx?.token) api?.map?.panTo?.([api.mapPackage.height - Number(ctx.token.y || 0), Number(ctx.token.x || 0)]);
    }
  };

  const onKeydown = event => {
    if (event.defaultPrevented || isKeyboardShortcutBlocked(event, documentNode)) return;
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
      if (api.combat?.focusToken) api.combat.focusToken(tid);
      else if (typeof api?.selection?.replace === 'function') api.selection.replace([tid], tid);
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

  const onPointerDown = event => {
    const resizeHandle = event.target?.closest?.('[data-hud-resize]');
    if (resizeHandle && !(event.pointerType === 'mouse' && event.button !== 0)) {
      const shell = root.querySelector?.('.rpg-hud-shell');
      const shellRect = shell?.getBoundingClientRect?.();
      const rootRect = root.getBoundingClientRect?.();
      if (!shellRect || !rootRect) return;
      event.preventDefault();
      resizing = true;
      root.classList.add('is-resizing');
      resizeStart = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startHeight: shellRect.height,
        bottomEdge: rootRect.bottom,
      };
      resizeHandle.setPointerCapture?.(event.pointerId);
      return;
    }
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

  const onPointerMove = event => {
    if (resizing && resizeStart && event.pointerId === resizeStart.pointerId) {
      const shell = root.querySelector?.('.rpg-hud-shell');
      if (!shell) return;
      const dy = resizeStart.startY - event.clientY;
      const nextHeight = clampHudHeight(resizeStart.startHeight + dy);
      shell.style.height = `${nextHeight}px`;
      const rootRect = root.getBoundingClientRect?.();
      if (rootRect) {
        const vh = windowNode?.innerHeight || 720;
        const top = Math.max(6, Math.min(vh - rootRect.height - 6, Math.round(resizeStart.bottomEdge - rootRect.height)));
        root.style.top = `${top}px`;
      }
      customHeight = nextHeight;
      emitHudLayout();
      return;
    }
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

  const onPointerUp = event => {
    if (resizing && resizeStart && event.pointerId === resizeStart.pointerId) {
      resizing = false;
      root.classList.remove('is-resizing');
      const finalH = clampHudHeight(customHeight ?? HUD_DEFAULT_HEIGHT);
      resizeStart = null;
      saveHeight(finalH);
      render();
      return;
    }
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
  const dragEvents = ['dragstart', 'dragend', 'dragover', 'drop'];
  for (const type of dragEvents) root.addEventListener(type, onSlotDrag);
  root.addEventListener('contextmenu', onContextMenu);
  root.addEventListener('dblclick', onDblClick);
  root.addEventListener('pointerdown', onPointerDown);
  windowNode?.addEventListener?.('pointermove', onPointerMove);
  windowNode?.addEventListener?.('pointerup', onPointerUp);
  windowNode?.addEventListener?.('pointercancel', onPointerUp);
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
    api?.on?.('state:import', render),
    api?.on?.('state:commit', render),
    api?.on?.('world:change', render),
    api?.on?.('combat:change', render),
    api?.on?.('scene:activate', render),
    api?.on?.('multiplayer:capabilities', render),
  ].filter(Boolean);

  render();

  return {
    render,
    resetPosition() {
      savePos({ snap: 'bottom-center' });
      saveHeight(null);
      render();
    },
    getState: () => ({
      visible: !root.hidden,
      collapsed,
      activeMenuId,
      page,
      snap: savedPos.snap || 'custom',
      height: customHeight,
    }),
    destroy() {
      destroyed = true;
      resetControls();
      root.removeEventListener('click', onClick);
      for (const type of dragEvents) root.removeEventListener(type, onSlotDrag);
      root.removeEventListener('contextmenu', onContextMenu);
      root.removeEventListener('dblclick', onDblClick);
      root.removeEventListener('pointerdown', onPointerDown);
      windowNode?.removeEventListener?.('pointermove', onPointerMove);
      windowNode?.removeEventListener?.('pointerup', onPointerUp);
      windowNode?.removeEventListener?.('pointercancel', onPointerUp);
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
