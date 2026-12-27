import { HUD_PIN_LIMIT } from '../actor/hud-layout.js';
import { escapeHtml } from './html.js';
import { actorMacros, runMacro } from './battle/macros.js';
import { createBattleDeck } from './battle/controller.js';
import { installDeckStyles } from './battle/styles.js';
import { resolveActorEffects } from '../status/model.js';
import { initiativeStripHtml } from '../combat/initiative-strip.js';
import { inferSemanticIconKey } from './icon-catalog.js';
import { resolvePrimaryWeaponAction as primaryWeapon } from '../actions/primary-weapon.js';
import { inspectActionResourceCost } from '../actions/resolution.js';
import { openCastDialog } from '../actions/ui/cast-dialog.js';
import { isKeyboardShortcutBlocked } from './keyboard-guard.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { readRuntimeState } from '../engine/state-access.js';
import { rulePanel, ruleControl } from '../ruleset/interface.js';
import { readPath, combatScope, canRespond } from './combat-hud-resources.js';

const HUD_POS_STORAGE_KEY = 'rpgmap.combatHudPos.v1';
const HUD_HEIGHT_STORAGE_KEY = 'rpgmap.combatHudHeight.v1';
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

export function resolvePrimaryWeaponAction(actor, options = {}) {
  if (options.ruleset?.ui?.layout && !options.ruleset.ui.hud?.defaultUnarmedAction) return null;
  return primaryWeapon(actor, { ...options, inferIcon: inferSemanticIconKey });
}

export function defaultExtractItemsBySource(actor, derived, menus = [], panel = null, ruleset = null) {
  if (panel) {
    const groups = {};
    const native = { skills: 'skill', forms: 'form', passives: 'passive' };
    const legacy = menus.some(({ source }) => !native[source]) && defaultExtractItemsBySource(actor, derived, menus, null, ruleset);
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
    if (ruleset?.catalogue?.compendium?.checks?.canQuickRoll?.(skill)===false) continue;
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
    return pins.includes(id) ? pins.filter(pin => pin !== id) : [id, ...pins].slice(0, HUD_PIN_LIMIT);
  }
  for (const shownId of shown) if (!pins.includes(shownId)) pins.push(shownId);
  const index = Math.max(0, pins.indexOf(beforeId));
  const next = pins.filter(pin => pin !== id);
  next.splice(index, 0, id);
  return next.slice(0, HUD_PIN_LIMIT);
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
  let collapsed = false;
  let shortMap = false;
  let collapsedBeforeShortMap = false;
  let lastTokenId = null, lastScope = null, lastActorId = null, lastRole, lastUser;
  let destroyed = false, castDialog, reader;
  let dragging = false;
  let dragStart = null;
  let resizing = false;
  let resizeStart = null;
  let deck;
  const hasChecks = () => Boolean(!api.ruleset?.ui?.layout && api.ruleset?.catalogue?.compendium?.checks);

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
  root.className = 'rpg-combat-hud-root bd-active';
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
    if (root.querySelector?.('.bd-pop')) root.style.setProperty('--bd-pop-height',Math.max(80,next.y+h-22)+'px');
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
    if (mp?.retainsServerState && !mp.connected) return null;
    if (mp?.connected && !api.multiplayer.canControlToken?.(tokenId)) {
      const combat = readRuntimeState(api).preferences?.combatSystem?.combat;
      if (!api.ruleset?.combat?.actionBudget?.opportunity || combat?.state !== 'active' ||
          !combat.combatants?.some(c => c.tokenId === tokenId) || !canRespond(api, token)) return null;
    }
    const actor = resolved?.actor || api?.tokens?.getActor?.(token.actorId) || null;
    if (!actor || actor.audienceRestricted || actor.rulesetId && actor.rulesetId !== api.ruleset?.id) return null;
    let derived = resolved?.derived || null;
    if (!derived) {
      const deriveFn = api?.ruleset?.actor?.derive || api?.ruleset?.deriveActor || api?.entities?.deriveActor;
      try {
        const options=hasChecks()?{ruleset:api.ruleset,token,includeStandardSkills:true,
          effects:resolveActorEffects(actor,readRuntimeState(api).preferences?.worldV2?.statusDefinitions || [])}:{token};
        derived=typeof deriveFn==='function'?deriveFn(actor,options):null;
      } catch { if (hasChecks()) return null; derived=null; }
    }
    if (!derived) derived = actor?.system || {};
    const gm = !readRuntimeState(api).audienceProjection &&
      (!mp?.connected || mp.session?.role === 'gm');
    const panel = rulePanel(api.ruleset, derived, { gm });
    return { tokenId, token, actor, derived, scope, gm, panel, userId:mp?.session?.userId };
  };
  const isCurrent = ctx => {
    const active = !destroyed && getActiveContext();
    return active && active.scope === ctx.scope && active.tokenId === ctx.tokenId
      && active.actor.id === ctx.actor.id && active.gm === ctx.gm && active.userId===ctx.userId
      && (active.token.actorLink===false)===(ctx.token.actorLink===false);
  };
  const resetControls = () => {
    deck?.reset();
    castDialog?.close?.();
    reader?.close?.();
    castDialog = reader = dragStart = resizeStart = null;
    dragging = resizing = false;
  };

  installDeckStyles(documentNode);
  let stripMarkup = '';
  const renderInitStrip = () => {
    const compact = Boolean(api.combat?.toggleTracker);
    initStrip.classList?.toggle?.('bd-initiative', compact);
    const html = combatScope(api) ? initiativeStripHtml(api.combat?.getCombat?.(), api, escapeHtml, compact) : '';
    if (stripMarkup === html) return;
    stripMarkup = html;
    initStrip.hidden = !html;
    initStrip.innerHTML = html;
    // Avoid a body-wide :has([hidden]) invalidation for every unrelated
    // sheet, popup or control that is attached to the map.
    const layout = documentNode.body.dataset;
    if (compact && html) {
      const order = initStrip.querySelector?.('[role="status"]') ? 'notice' : 'active';
      if (layout.combatOrder !== order) layout.combatOrder = order;
    } else delete layout.combatOrder;
    placeStrip();
    initStrip.querySelector?.('[aria-current="step"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  const render = () => {
    if (destroyed) return;
    renderInitStrip();
    renderDeck();
  };
  // Local tab and size changes don't change the initiative order or audience.
  // World, permission, status and combat events still refresh both surfaces.
  const renderDeck = () => {
    if (destroyed) return;
    const ctx = getActiveContext();
    if (lastScope !== ctx?.scope || lastTokenId !== ctx?.tokenId || lastActorId !== ctx?.actor.id ||
        lastRole !== ctx?.gm || lastUser !== ctx?.userId) {
      if (lastScope !== ctx?.scope) {
        collapsed = false;
        shortMap = false;
      }
      lastScope = ctx?.scope;
      lastTokenId = ctx?.tokenId;
      lastActorId = ctx?.actor.id;
      lastRole = ctx?.gm;
      lastUser = ctx?.userId;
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
    root.hidden = false;
    const map = getMapRect();
    // On very short maps show the turn strip and a fold-out handle first.
    // Expanding the handle temporarily swaps the strip for the full deck.
    const short = map.height < (map.width < 534 ? 390 : 258);
    if (short !== shortMap) {
      if (short) collapsedBeforeShortMap = collapsed;
      collapsed = short || collapsedBeforeShortMap;
      shortMap = short;
    }
    documentNode.body.dataset.combatHudCollapsed = collapsed ? 'true' : 'false';
    root.classList?.toggle?.('bd-short-map', short);
    if (short) root.style.setProperty('--bd-available',Math.max(100,map.height-16)+'px');
    deck.paint(ctx,collapsed,customHeight,map.width);
    applyPosition();
  };

  const inspect = async (ctx, id, fallback) => {
    const detail = await import('./cards/detail.js');
    if (!isCurrent(ctx)) return;
    const control = fallback?.hudControl;
    reader = control ? detail.openCardDetail(documentNode, {
      api, ruleset: api.ruleset, actor: ctx.actor, tokenId:ctx.tokenId, derived: ctx.derived, collection: control.source,
      item: control.item, id: control.item.id, worldSettings: readRuntimeState(api).preferences?.worldV2?.settings,
    }) : detail.inspectShortcut(documentNode, api, ctx, id, fallback?.id === id ? fallback : null);
  };
  const onClick = event => {
    const live = getActiveContext();
    if (!live || lastScope !== live.scope || lastActorId !== live.actor.id ||
      lastTokenId !== live.tokenId || lastRole !== live.gm || lastUser !== live.userId) { render(); return; }
    if (deck?.click(event,live)) return;
    if (event.target?.closest?.('[data-rc-shortcut=""]') &&
        (api.ruleset?.actor?.cardLibrary || api.ruleset?.catalogue?.compendium)) {
      event.preventDefault();
      void inspect(live,'');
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
    if (toggle) { collapsed = !collapsed; renderDeck(); return; }
    if (event.target?.closest?.('[data-hud-portrait]')) {
      if (api.entities?.openToken) api.entities.openToken(live.tokenId);
      else api.entities?.openSheet?.({actorId:live.actor.id,tokenId:live.tokenId});
    }
  };

  const activateItem = (ctx,hit,castingSourceId) => {
    const targetId=hit?.id;
    const worldSettings=readRuntimeState(api).preferences?.worldV2?.settings || null;
    if (!hit) return;
    if (hit.hudControl) {
      const { kind, item } = hit.hudControl;
      if (kind === 'passive') return void inspect(ctx, targetId, hit);
      const operation = ruleControl(ctx.panel, kind, item.id);
      if (operation) void applyHudOperation(ctx, operation);
      return;
    }
    if (hit.hudRoll) return void runMacro(api,ctx,{type:'roll',payload:hit.hudRoll,label:hit.name},applyHudOperation)
      .catch(error=>api.setStatus?.(error.message));
    if (hit.hudPassive) {
      if (api.ruleset?.actor?.cardLibrary || api.ruleset?.catalogue?.compendium) void inspect(ctx, targetId, hit);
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
    const ammo = inspectActionResourceCost(hit, ctx.actor, { ruleset: api?.ruleset, worldSettings })?.type === 'ammo';
    if (ammo || api.ruleset?.ui?.hud?.castPresets?.length) {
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
        onAim: opts => isCurrent(ctx) && api?.actions?.beginCast?.({ action: hit, casterTokenId: ctx.tokenId, casterActorId: ctx.actor.id, ...opts, ...(castingSourceId && {castingSourceId}) }),
        onCastNow: opts => isCurrent(ctx) && void api?.actions?.castImmediate?.({ action: hit, casterTokenId: ctx.tokenId, casterActorId: ctx.actor.id, ...opts, ...(castingSourceId && {castingSourceId}) }),
      });
    } else {
      api?.actions?.beginCast?.({ action: hit, casterTokenId: ctx.tokenId, casterActorId: ctx.actor.id, ...(castingSourceId && {castingSourceId}) });
    }
  };

  // The server may acknowledge a drag while the client's world revision is
  // still catching up. Sequence HUD writes and re-check their original target.
  // Only the transport can rebase a field-guarded preference after a Fog commit.
  let pendingHud = Promise.resolve();
  const applyHudOperation = (ctx, operation, onSuccess) => {
    const edits = Array.isArray(operation) ? operation : [operation];
    if (!edits.some(op => op.type === 'hud.slot' || op.type === 'hud.bars')) {
      return submitHudOperation(ctx,operation,onSuccess);
    }
    const run = pendingHud.then(() => submitHudOperation(ctx,operation,onSuccess));
    pendingHud = run.catch(()=>{});
    return run;
  };
  const submitHudOperation = async (ctx, operation, onSuccess) => {
    if (!isCurrent(ctx)) return false;
    if (ctx.derived.currentVariantId && ctx.derived.currentVariantId!==getActiveContext()?.derived?.currentVariantId) return false;
    const ops=Array.isArray(operation)?operation:[operation];
    try {
      await api.world.performOperations(ops.map(op=>({
        type:'actor.runtime.perform',
        payload:{sceneId:api.tokens.getActiveSceneId?.(),tokenId:ctx.tokenId,actorId:ctx.actor.id,operation:op},
      })),{source:'combat-hud:'+ops[0].type});
      if (!isCurrent(ctx)) return false;
      onSuccess?.();render();return true;
    } catch (error) {
      if (isCurrent(ctx)) {
        const message=error.message || '快捷栏操作失败';
        api.setStatus?.(message); api.showToast?.(message,'warning');
      }
      return false;
    }
  };

  const setPin = (id, beforeId, shown, aliases) => {
    const ctx = getActiveContext();
    if (!ctx || ctx.panel || ctx.scope !== lastScope || ctx.tokenId !== lastTokenId ||
        ctx.actor.id !== lastActorId || ctx.gm !== lastRole || ctx.userId !== lastUser) return;
    const existing=ctx.actor.system.hudPins || [];
    if (!aliases?.length && !existing.includes(id) && existing.length>=HUD_PIN_LIMIT) {
      api.setStatus?.('快捷栏已满，请先移出一项');
      return;
    }
    const pins = aliases?.length ? existing.filter(value=>!aliases.includes(value)) :
      reorderHudPins(existing, id, beforeId, shown);
    void applyHudOperation(ctx, { type: 'hud.setPins', pins });
  };
  const onDblClick = event => {
    if (event.target?.closest?.('[data-hud-portrait]')) {
      const ctx = getActiveContext();
      if (ctx?.token) api?.map?.panTo?.([api.mapPackage.height - Number(ctx.token.y || 0), Number(ctx.token.x || 0)]);
    }
  };

  const onKeydown = event => {
    if (!isKeyboardShortcutBlocked(event,documentNode) && deck.keydown(event,collapsed)) event.preventDefault();
  };

  const onInitClick = event => {
    if (event.target?.closest?.('[data-hud-order]')) {
      api.combat?.toggleTracker?.();
      initStrip.querySelector?.('[data-hud-order]')?.focus?.({preventScroll:true});
      return;
    }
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
  };

  const onPointerDown = event => {
    const resizeHandle = event.target?.closest?.('[data-hud-resize]');
    if (resizeHandle && !(event.pointerType === 'mouse' && event.button !== 0)) {
      const shell = root.querySelector?.('.bd-shell');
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
      const shell = root.querySelector?.('.bd-shell');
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

  const onResize = () => render();

  deck=createBattleDeck({
    root,api,doc:documentNode,win:windowNode,render:renderDeck,live:getActiveContext,
    activate:activateItem,inspect,apply:applyHudOperation,pin:setPin,
    prepare:ctx=>{
      const declared=!hasChecks();
      const menus=declared ? (api.ruleset?.ui?.hud?.commandMenus || []).filter(menu=>
        !ctx.panel || !Object.hasOwn(ctx.panel,menu.source) || ctx.panel[menu.source].length)
        : [{source:'actions',filter:{splitWeapons:true}},{source:'spells'}];
      const groups=extractItemsBySource(ctx.actor,ctx.derived,menus,ctx.panel,api.ruleset);
      const worldSettings=readRuntimeState(api).preferences?.worldV2?.settings;
      const primary=resolvePrimaryWeaponAction(ctx.actor,{ruleset:api.ruleset,itemsBySource:groups,worldSettings});
      const macros=ctx.panel?[]:actorMacros(ctx,windowNode);
      return {groups,primary,macros,...(declared && {menus,worldSettings})};
    },
  });

  root.addEventListener('click', onClick);
  const dragEvents = ['dragstart', 'dragend', 'dragover', 'drop'];
  for (const type of dragEvents) root.addEventListener(type, deck.slotDrag);
  root.addEventListener('contextmenu', deck.context);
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
    resizeObserver = new windowNode.ResizeObserver(onResize);
    resizeObserver.observe(mapContainer);
  }

  // Document-level updates (including sheet edits and remote player actions)
  // do not always emit state:commit. Read after the document stores have applied
  // the whole batch, without rebuilding the deck for every step of a token move.
  let refreshPending = false;
  function refreshHud() {
    if (refreshPending || destroyed) return;
    refreshPending = true;
    queueMicrotask(() => {
      refreshPending = false;
      if (!destroyed) render();
    });
  }
  function onDocument(event) {
    const {document:address, changed, action} = event.detail || {};
    if (address?.type === 'Actor' && address.id === lastActorId) refreshHud();
    if (address?.type === 'Token' && address.id === lastTokenId &&
        (action !== 'update' || !changed || Object.keys(changed).some(key => !['x','y'].includes(key)))) refreshHud();
    if (['World','StatusDefinition'].includes(address?.type)) refreshHud();
  }

  const offs = [
    ...['document:create','document:update','document:delete'].map(key => api?.on?.(key,onDocument)),
    ...['status:change','compendium:favorite','measurement:unit-change'].map(key => api?.on?.(key,refreshHud)),
    api?.selection?.subscribe?.(render),
    api?.on?.('state:import', render),
    api?.on?.('state:commit', render),
    api?.on?.('world:change', render),
    api?.on?.('combat:change', render),
    api?.on?.('combat:tracker', renderInitStrip),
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
      activeMenuId:deck.active() && deck.view().tab!=='__all'?deck.view().tab:null,
      page:deck.view().page,
      snap: savedPos.snap || 'custom',
      height: customHeight,
    }),
    destroy() {
      destroyed = true;
      resetControls();
      deck.destroy();
      root.removeEventListener('click', onClick);
      for (const type of dragEvents) root.removeEventListener(type, deck.slotDrag);
      root.removeEventListener('contextmenu', deck.context);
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
      delete documentNode.body.dataset.combatOrder;
      initStrip.remove();
    },
  };
}
