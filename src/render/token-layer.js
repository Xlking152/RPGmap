import {pixelsPerMeter,viewMetrics} from '../engine/view-metrics.js';
import { escapeHtml } from '../ui/html.js';
import { readConnectionState } from "../multiplayer/connection-state.js";
import L from 'leaflet';
import { worldToLatLng } from '../engine/geometry.js';
import { formatMeters } from '../elevation/model.js';
import { resolveStatusUiSnapshot, renderTokenStatusBadges } from '../status/ui.js';
import { interpolateTokenPoint, normalizeTokenPoint, sameTokenPoint, tokenMoveDuration } from './token-motion.js';
import { createTokenViewModel, crowdedTokenDetails, resolveTokenHealthBadge, tokenStackOptions } from './token-view-model.js';
import { classifyTokenFloorVisibility, resolveTokenFloorId } from '../engine/floors.js';
import { describeHealth } from '../health/model.js';
import { inViewport } from './viewport.js';
import { healthBandColor, isHealthRestricted, normalizeHealthBand, visibleTokenHealth } from '../health/injury.js';

const TOKEN_PANE = 'tokenV2Pane';
const STATUS_PANE = 'tokenStatusV2Pane';
const STYLE_ID = 'rpgmap-token-v2-renderer-style';


function ensurePane(map, name, zIndex, { pointerEvents = null } = {}) {
  let pane = map.getPane?.(name);
  if (!pane) pane = map.createPane(name);
  if (pane) {
    pane.style.zIndex = String(zIndex);
    if (pointerEvents) pane.style.pointerEvents = pointerEvents;
  }
  return pane;
}

function installStyles(documentNode) {
  if (!documentNode?.head || documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpg-token-v2 { background:transparent !important; border:0 !important; overflow:visible !important; }
    .rpg-token-v2 .rpg-token-v2-core { position:relative; border:2px solid white; overflow:visible; box-shadow:0 0 0 1px #243c3e,0 2px 5px #17292980; transition:box-shadow 140ms; }
    .rpg-token-v2-core::after { content:''; position:absolute; inset:0; min-width:44px; min-height:44px; margin:auto; }
    @media(pointer:coarse){.rpg-token-v2-core::after { min-width:48px;min-height:48px; }}
    .rpg-token-v2 .rpg-token-v2-core.selected { box-shadow:0 0 0 3px #007768,0 0 0 4px white,0 0 0 5px #0e453a,0 3px 8px #0007; }
    .rpg-token-v2 .rpg-token-v2-core.selected.secondary { box-shadow:0 0 0 2px #4e8f96,0 0 0 3px white,0 2px 5px #0007; }
    .rpg-token-v2-core.rpgmap-combat-current-token::before { content:""; position:absolute; z-index:1; inset:-6px; border:3px solid #ffd484; box-shadow:0 0 0 1px #7f551f,0 2px 6px #35211188; border-radius:inherit; pointer-events:none; }
    .rpg-token-v2-core.rpgmap-combat-current-token.selected::before { inset:-10px; }
    .rpg-token-v2[data-stack]::after { content:attr(data-stack); position:absolute; bottom:0; right:-8px; min-width:18px; padding:0 3px; text-align:center; color:white; background:#15595b; border:1px solid white; border-radius:10px; font:700 11px/17px system-ui; pointer-events:none; }
    .rpg-token-v2.crowded .rpg-token-v2-flags { display:none; }
    .leaflet-tooltip.token-v2-tooltip { background:#fffe; color:#1e2e31; border-color:#0002; border-radius:4px; padding:3px 7px; }
    .token-stack-picker { position:fixed; z-index:4100; width:min(176px,80vw); background:white; padding:4px; border:1px solid #c8d3d5; border-radius:6px; box-shadow:0 4px 18px #092c3033; overflow:auto; }
    .token-stack-picker button { display:block; width:100%; text-align:left; padding:0 10px; height:42px; border:0; border-radius:3px; background:white; color:#203539; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .token-stack-picker button:is(:hover,:focus) { background:#e0f2f1; color:#006364; }
    .token-stack-picker[data-attack-picker] strong { display:block; padding:7px 10px; font-size:13px; color:#116860; }
    .rpg-token-v2 .rpg-token-v2-portrait { width:100%; height:100%; display:grid; place-items:center; border-radius:inherit; overflow:hidden; }
    .rpg-token-v2,.rpg-token-v2 * { user-select:none; -webkit-user-select:none; -webkit-user-drag:none; touch-action:none; }
    .rpg-token-v2 .rpg-token-v2-portrait img { width:100%; height:100%; object-fit:cover; -webkit-user-drag:none; pointer-events:none; }
    .rpg-token-v2-core[data-audience-visibility="allied-invisible"] { opacity:.48; filter:saturate(.55); }
    .rpg-token-v2-core[data-audience-visibility="vague"] .rpg-token-v2-portrait { opacity:.62; border:2px dashed #d9e0df; background:#7b8587; filter:grayscale(1); }
    .rpg-token-v2-core[data-gm-private="true"] .rpg-token-v2-portrait { opacity:.48; filter:saturate(.55); }
    .rpg-token-v2-flags { position:absolute; z-index:3; right:calc(100% + 6px); top:25%; display:flex; gap:3px; white-space:nowrap; pointer-events:none; }
    .rpg-token-v2-flag { padding:2px 4px; border-radius:4px; color:#fff; background:rgba(39,52,55,.92); font:700 9px/1.2 "Microsoft YaHei",sans-serif; }
    .rpg-token-v2-flag.invisible { background:rgba(75,92,112,.92); }
    .rpg-token-v2-core[data-health-state="dead"] .rpg-token-v2-portrait { filter:grayscale(1) brightness(.6); opacity:.78; }
    .rpg-token-v2-core[data-health-state="dying"] { box-shadow:0 0 0 2px #c82828,0 2px 6px #6b000080; }
    .rpg-token-v2-dead-x { position:absolute; inset:0; pointer-events:none; display:grid; place-items:center; color:#e03131; font:900 30px/1 system-ui,sans-serif; text-shadow:0 0 4px #fff,0 1px 3px #000; z-index:4; }
    .rpg-token-v2-health-badge { position:absolute; left:50%; bottom:-6px; transform:translateX(-50%); z-index:5; padding:1px 4px; border-radius:999px; border:1px solid #fff; font:600 11px/1.2 "Microsoft YaHei",system-ui,sans-serif; color:#fff; white-space:nowrap; pointer-events:none; box-shadow:0 1px 3px #0006; }
    .rpg-token-v2-health-badge.is-dead { background:#a61e24; }
    .rpg-token-v2-health-badge.is-injury, .selected-token-summary-body .token-injury { color:var(--injury-color); background:#13242d; border-color:currentColor; font-weight:600; }
    .selected-token-summary-body .token-injury { justify-self:start; padding:1px 6px; border-radius:4px; }
    .rpg-token-v2-health-badge.is-unconscious { background:#c27d14; }
    .rpg-token-v2-health-badge.is-disabled, .rpg-token-v2-health-badge.is-staggered { background:#495057; }
    .rpg-token-v2-core[data-floor-dimmed="true"] { opacity:.72; filter:brightness(.82) saturate(.82); }
    .rpg-token-v2-floor-badge { position:absolute; top:-6px; right:-6px; z-index:6; padding:1px 4px; border-radius:4px; border:1px solid #fff; background:#23494d; color:#fff; font:800 9px/1.15 system-ui,sans-serif; pointer-events:none; box-shadow:0 1px 3px #0006; }
    .token-v2-label-row { display:inline-flex; align-items:center; gap:5px; white-space:nowrap; }
    .token-v2-elevation-label { display:inline-flex; align-items:center; min-height:17px; padding:1px 4px; border-radius:4px; color:#eaf6f7; background:rgba(42,67,72,.92); font-size:9px; font-weight:800; line-height:1.2; }
    .token-v2-name-label { font:700 12px/16px system-ui,sans-serif; max-width:108px; overflow:hidden; text-overflow:ellipsis; }
    .rpgmap-token-status-v2-marker { background:transparent !important; border:0 !important; pointer-events:auto !important; overflow:visible !important; cursor:pointer; }
    .selected-token-summary { position:absolute; right:12px; bottom:max(12px,env(safe-area-inset-bottom)); z-index:1600; width:210px; min-height:92px; box-sizing:border-box; display:flex; align-items:center; gap:11px; padding:10px; border:1px solid rgba(38,60,62,.28); border-radius:8px; background:rgba(248,250,247,.96); box-shadow:0 10px 28px rgba(18,27,29,.24); pointer-events:none; }
    .selected-token-summary[hidden] { display:none !important; }
    .selected-token-summary-portrait { flex:0 0 72px; width:72px; height:72px; display:grid; place-items:center; overflow:hidden; border:3px solid var(--token-color,#3d9b63); border-radius:50%; background:var(--token-color,#3d9b63); color:white; font:800 28px/1 sans-serif; }
    .selected-token-summary-portrait img { width:100%; height:100%; object-fit:cover; -webkit-user-drag:none; }
    .selected-token-summary-body { min-width:0; display:grid; gap:4px; }
    .selected-token-summary-body strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:14px; color:#263638; }
    .selected-token-summary-body span { font-size:11px; color:#647174; }
    @media(max-width:650px){ .selected-token-summary{right:8px;bottom:76px;width:176px;min-height:76px;padding:8px}.selected-token-summary-portrait{flex-basis:56px;width:56px;height:56px;font-size:22px} }
  `;
  documentNode.head.append(style);
}



function renderSize(api, model) {
  return Math.max(model.selected ? 44 : 36, model.diameterMeters * pixelsPerMeter(api));
}

export function tokenIcon(api, model, currentTurn = false) {
  const size = renderSize(api, model);
  const map=api.mapPackage;
  const grid=map?.gridMode==='tactical' ? Number(map.gridSizeMeters) : 0;
  const side=grid>0 && Number.isFinite(grid) ? grid*pixelsPerMeter(api) : 0;
  const cells=side>=36 ? Math.ceil(model.diameterMeters/grid) : 0;
  const edge=cells*side;
  const angle=Number.isFinite(map?.gridRotationDeg)?map.gridRotationDeg:0;
  const footprint=edge>0 && map.gridSnap==='cell'
    ? `<span aria-hidden="true" class="token-grid-footprint" style="position:absolute;left:50%;top:50%;width:${edge}px;height:${edge}px;transform:translate(-50%,-50%) rotate(${angle}deg);pointer-events:none;box-sizing:border-box;border:1px dashed #4eabbb"></span>`
    : '';
  const portrait = model.avatarDataUrl
    ? `<img ${contentImageAttributes(model.avatarDataUrl, escapeHtml)} alt="" draggable="false">`
    : `<span>${escapeHtml((Array.from(model.name)[0] || '?').toUpperCase())}</span>`;
  const flags = model.gmViewer ? [
    ...(model.gmOnly ? ['<span class="rpg-token-v2-flag gm-only">GM 专属</span>'] : []),
    ...(model.invisible ? ['<span class="rpg-token-v2-flag invisible">隐身</span>'] : []),
  ].join('') : '';
  const gmPrivate = model.gmViewer && (model.gmOnly || model.invisible);
  const primaryId = model.selected && api.selection?.getPrimaryTokenId?.();
  const selectionClass = model.selected ? (primaryId && String(primaryId) !== String(model.id) ? ' selected secondary' : ' selected') : '';
  const hb = model.healthBadge || null;
  const deadOverlay = hb?.state === 'dead' ? '<span class="rpg-token-v2-dead-x" aria-hidden="true">×</span>' : '';
  const band = hb && normalizeHealthBand(hb.label);
  const healthBadgeHtml = hb ? `<span class="rpg-token-v2-health-badge is-${escapeHtml(hb.state)}${band ? ' is-injury' : ''}"${band ? ` style="--injury-color:${healthBandColor(band)}"` : ''}>${escapeHtml(hb.label)}</span>` : '';
  const floorBadgeHtml = model.floorBadge ? `<span class="rpg-token-v2-floor-badge">${escapeHtml(model.floorBadge)}</span>` : '';
  return L.divIcon({
    className: 'rpg-token-v2',
    html: `${footprint}<div class="rpg-token-v2-core${selectionClass}${currentTurn ? ' rpgmap-combat-current-token' : ''}" data-token-id="${escapeHtml(model.id)}" data-audience-visibility="${escapeHtml(model.audienceVisibility || '')}" data-gm-private="${gmPrivate}" data-health-state="${escapeHtml(hb?.state || '')}" data-floor-dimmed="${model.floorDimmed ? 'true' : 'false'}" style="--token-color:${model.color};--token-size:${size}px">${flags ? `<span class="rpg-token-v2-flags">${flags}</span>` : ''}${floorBadgeHtml}<div class="rpg-token-v2-portrait" style="transform:rotate(${model.rotation}deg)">${portrait}</div>${deadOverlay}${healthBadgeHtml}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function setTooltip(api, documentNode, view, model) {
  if (!model.showName) {
    if (view.getTooltip?.()) view.unbindTooltip();
    return;
  }
  const row = documentNode.createElement('span');
  row.className = 'token-v2-label-row';
  const elevation = documentNode.createElement('span');
  elevation.className = 'token-v2-elevation-label';
  elevation.textContent = `${formatMeters(model.elevationMeters)} m`;
  const name = documentNode.createElement('span');
  name.className = 'token-v2-name-label';
  name.textContent = model.name;
  if (model.elevationMeters) row.append(elevation, name);
  else row.append(name);
  const options = {
    permanent: true,
    direction: 'top',
    offset: [0, -(renderSize(api, model) / 2 + 8)],
    className: 'marker-tooltip token-v2-tooltip',
  };
  if (view.getTooltip?.()) view.unbindTooltip();
  view.bindTooltip(row, options);
}

export function createTokenRendererSystem() {
  return Object.freeze({
    register(api) {
      if (!api.tokens?.list || !api.tokens?.resolveActor) {
        throw new Error('Token Renderer V2 requires canonical Token Runtime V2');
      }

      const documentNode = api.map.getContainer().ownerDocument || document;
      const windowNode = documentNode.defaultView || globalThis;
      const motionQuery = windowNode.matchMedia?.('(prefers-reduced-motion: reduce)');
      const reducedMotion = () => motionQuery?.matches || documentNode.documentElement?.dataset?.reduceMotion === 'true';
      const requestFrame = callback => windowNode.requestAnimationFrame
        ? windowNode.requestAnimationFrame(callback)
        : windowNode.setTimeout(() => callback(windowNode.performance?.now?.() || Date.now()), 16);
      const cancelFrame = id => windowNode.cancelAnimationFrame
        ? windowNode.cancelAnimationFrame(id)
        : windowNode.clearTimeout(id);
      installStyles(documentNode);
      ensurePane(api.map, TOKEN_PANE, 515);
      ensurePane(api.map, STATUS_PANE, 540, { pointerEvents: 'auto' });

      const tokenLayer = L.layerGroup([], { pane: TOKEN_PANE }).addTo(api.map);
      const statusLayer = L.layerGroup([], { pane: STATUS_PANE }).addTo(api.map);
      const views = new Map();
      const statusViews = new Map();
      const models = new Map();
      const stacks = new Map();
      const stackFor = id => stacks.get(id) || [...stacks.values()].find(group => group.includes(id));
      let crowded = new Set();
      let layoutFrame = null;
      function layoutDetails() {
        if (layoutFrame !== null) return;
        layoutFrame = requestFrame(() => {
          layoutFrame = null;
          const previous = crowded;
          const prior = [...stacks.keys()];
          stacks.clear();
          crowded = models.size < 2 ? new Set() : crowdedTokenDetails(models, api.selection?.getPrimaryTokenId?.(), selectedIds, model => ({
            ...api.map.latLngToContainerPoint(worldToLatLng(model,api.mapPackage.height)),
            size:views.get(model.id).options.icon.options.iconSize[0],
          }), stacks);
          for (const id of new Set([...previous,...crowded,...prior,...stacks.keys()])) {
            const hidden = crowded.has(id);
            const view = views.get(id), marker = view?.getElement();
            if (!marker) continue;
            marker.classList.toggle('crowded', hidden);
            if (stacks.has(id)) marker.dataset.stack = stacks.get(id).length;
            else delete marker.dataset.stack;
            const offset = (selectedIds.has(id) ? 10000 : 0) + (stacks.has(id) ? 1000 : 0);
            if (view.options.zIndexOffset !== offset) view.setZIndexOffset(offset);
            const node = view.getTooltip()?.getElement?.();
            if (node) node.style.visibility = hidden ? 'hidden' : '';
            const badges = statusViews.get(id)?.getElement();
            if (badges) badges.style.visibility = hidden ? 'hidden' : '';
            if (previous.has(id) !== hidden) api.emit?.('token:details', { id });
          }
        });
      }
      const visualPoints = new Map();
      const animations = new Map();
      const preparedRoutes = new Map();
      let eventRenderFrame = null;
      const pendingRenderIds = new Set();
      let pendingFullRender = false;
      let turnTokenId = String(api.combat?.getTurnTokenId?.() ?? '');
      let selectedIds = new Set(api.selection?.getSelectedTokenIds?.() || []);
      let destroyed = false;
      const off = [];
      const summary = documentNode.createElement('aside');
      summary.className = 'selected-token-summary';
      summary.hidden = true;
      const summaryHost = api.map.getContainer().parentElement || documentNode.body;
      if (summaryHost && windowNode.getComputedStyle?.(summaryHost).position === 'static') summaryHost.style.position = 'relative';
      summaryHost.append(summary);

      const container = api.map.getContainer();
      let picker, press;
      function closePicker() {
        picker?.remove();
        picker = null;
      }

      function focus(id){
        const t=api.tokens.get(id), model=models.get(id);
        if(!t||!model||!tokenStackOptions([id],models,k=>api.tokens.get(k)).length)return;
        const {x,y}=api.map.getSize();
        const z=viewMetrics(api.mapPackage,api.map.getZoom(),x,y,model.diameterMeters).fit;
        api.map.setView(worldToLatLng(t,api.mapPackage.height),z,{animate:false});
      }
      function zoomToken(e){
        if(!['pan','inspect'].includes(api.getTool?.())||pixelsPerMeter(api)*1.5>=36)return;
        const id=iconId(e);
        if(!id)return;
        e.preventDefault();e.stopImmediatePropagation();
        if(!stackFor(id))focus(id);
      }
      container.addEventListener?.('dblclick',zoomToken,true);
      off.push(()=>container.removeEventListener?.('dblclick',zoomToken,true));
      function select(id) {
        const token = api.tokens.get(id);
        if (!token || token.placement !== 'map' || token.hidden || token.audienceVisibility === 'vague'
          || !models.has(id) || (token.visibility?.mode === 'gm' && !models.get(id).gmViewer)) return;
        api.emit?.('token:select', { id, tokenId: id, actorId: token.actorId });
      }

      function iconId(event) {
        return event.target.closest?.('.rpg-token-v2')?.querySelector('[data-token-id]')?.dataset.tokenId;
      }
      function openPicker(event) {
        const down = press;
        press = null;
        if (!stacks.size || (!down && event.type === 'click' && event.detail)
          || !['pan','inspect'].includes(api.getTool?.()) || api.world?.isSceneTransitionPending?.()
          || event.altKey || event.shiftKey || event.ctrlKey || event.metaKey
          || (down && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 3)) return;
        const id = down?.id || iconId(event);
        if (!views.has(id)) return;
        const ids = stackFor(id);
        if (!ids) return;
        const connection = readConnectionState(api);
        if (connection?.retainsServerState && !connection.connected) return;
        const items = tokenStackOptions(ids, models, key => !animations.has(key) && api.tokens.get(key));
        if (items.length < 2) return;
        if (event.type !== 'pointerup') {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        showPicker(id, items, select);
      }
      function showPicker(id, items, choose, attack = false) {
        closePicker();
        const box = container.getBoundingClientRect();
        const anchor = views.get(id).getElement().getBoundingClientRect();
        picker = documentNode.createElement('div');
        picker.className = 'token-stack-picker';
        picker.setAttribute('role', 'group');
        picker.setAttribute('aria-label', attack ? '选择攻击目标' : '选择棋子');
        if (attack) {
          picker.dataset.attackPicker = '';
          picker.dataset.keyboardTrap = '';
          const heading = documentNode.createElement('strong');
          heading.textContent = '选择攻击目标';
          picker.append(heading);
        }
        const current = picker;
        items.forEach(({ id: key, label }) => {
          const button = documentNode.createElement('button');
          button.type = 'button';
          button.textContent = label;
          button.onclick = () => {
            if (current !== picker) return;
            closePicker();
            choose(key);
            if(!attack && pixelsPerMeter(api)*1.5<36)focus(key);
          };
          button.onkeydown = event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) button.click();
          };
          picker.append(button);
        });
        documentNode.body.append(picker);
        picker.style.maxHeight = Math.min(224, box.height - 12) + 'px';
        picker.style.left = Math.max(box.left + 6, anchor.right + picker.offsetWidth + 14 < box.right
          ? anchor.right + 8 : anchor.left - picker.offsetWidth - 8) + 'px';
        picker.style.top = Math.max(box.top + 6, Math.min(anchor.top, box.bottom - picker.offsetHeight - 6)) + 'px';
        picker.onfocusout = e => { if (e.relatedTarget && !picker?.contains(e.relatedTarget)) closePicker(); };
        picker.querySelector('button').focus({ preventScroll: true });
      }

      // Aiming must never change the HUD's selected actor. Re-check the live
      // projection because its visibility can change before the next paint.
      function pickAttackTarget(id, casterId, choose) {
        press = null;
        const caster = api.tokens.get(casterId);
        const anchor = api.tokens.get(id);
        if (!caster || !anchor || !views.has(id) || anchor.hidden || anchor.audienceVisibility === 'vague'
            || animations.has(id) || api.getTool?.() !== 'action-aim') return false;
        const floor = resolveTokenFloorId(caster, api.mapPackage);
        const group = new Set(stackFor(id) || [id]);
        // Co-located tokens can already be painted while the stack index is
        // still waiting for a frame. Never auto-fire at a stale top marker.
        if (layoutFrame !== null) {
          for (const [key, model] of models) {
            if (model.x === anchor.x && model.y === anchor.y) group.add(key);
          }
        }
        const lookup = key => {
          if (key === casterId || animations.has(key) || !views.has(key)) return null;
          const token = api.tokens.get(key);
          if (!token || (token.audienceRestricted && token.audienceVisibility !== 'precise')
              || resolveTokenFloorId(token, api.mapPackage) !== floor) return null;
          // At low zoom even adjacent cells can overlap on screen. Clicking
          // oneself must not attack a neighbour sharing only a few pixels.
          if (id === casterId && (token.x !== anchor.x || token.y !== anchor.y)) return null;
          return token;
        };
        const items = tokenStackOptions(group, models, lookup);
        if (!items.length || (id !== casterId && !items.some(item => item.id === id))) return false;
        if (items.length === 1) choose(items[0].id);
        else showPicker(id, items, key => {
          if (tokenStackOptions([key], models, lookup).length) choose(key);
        }, true);
        return true;
      }

      function listen(target, type, fn) {
        target.addEventListener?.(type, fn, true);
        off.push(() => target.removeEventListener?.(type, fn, true));
      }
      listen(documentNode, 'pointerdown', e => {
        if (!picker?.contains(e.target)) closePicker();
        press = stacks.size && e.button === 0 && container.contains(e.target) && iconId(e)
          ? { id: iconId(e), pointer:e.pointerId, clientX:e.clientX, clientY:e.clientY } : null;
      });
      listen(documentNode, 'pointermove', e => {
        if (press && Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) > 3) press = null;
      });
      listen(documentNode, 'pointercancel', () => { press = null; });
      listen(windowNode, 'blur', event => {
        if (event.target === windowNode) press = null;
      });
      // Map pointer capture may suppress click. Let the movement controller
      // finish and the native click consume the press first if one arrives.
      listen(documentNode, 'pointerup', e => {
        const down = press;
        if (down && e.pointerId === down.pointer) requestFrame(() => {
          if (press === down && !destroyed) openPicker(e);
        });
      });
      listen(container, 'click', openPicker);
      listen(container, 'keydown', e => {
        if (e.key==='Enter' && iconId(e) && !stackFor(iconId(e)) && ['pan','inspect'].includes(api.getTool?.())){
          e.preventDefault();e.stopImmediatePropagation();focus(iconId(e));return;
        }
        if (e.key === 'Enter' || e.key === ' ') { press = null; openPicker(e); }
      });
      for (const name of ['tool:change','multiplayer:status','multiplayer:capabilities','vision:source-change',
        'token:visual-move-start','state:import','scene:switch-starting','scene:reset-starting','scene:activate','app:destroy']) {
        off.push(api.on(name, closePicker));
      }
      listen(documentNode, 'keydown', e => {
        if (picker && e.key === 'Escape') {
          e.stopImmediatePropagation();
          closePicker();
          container.focus({ preventScroll:true });
        }
      });
      api.map.on('movestart resize', closePicker);
      off.push(() => api.map.off('movestart resize', closePicker));

      function resolveModel(token, summaryOnly=false) {
        try {
          const multiplayer = readConnectionState(api) || {};
          const gmViewer = (!multiplayer.connected && !multiplayer.retainsServerState) || multiplayer.session?.role === 'gm' || multiplayer.role === 'gm';
          if (token.visibility?.mode === 'gm' && !gmViewer) return null;
          const viewerFloorId = api.floors?.getActiveFloorId?.() || null;
          const floorVis = (viewerFloorId && api.floors?.hasMultiFloor?.() && typeof classifyTokenFloorVisibility === 'function')
            ? classifyTokenFloorVisibility({ token, viewerFloorId, mapPackage: api.mapPackage, floorSlabHits: api.floors?.getSlabHits?.() })
            : { visibility: 'same-floor', floorLabel: '' };
          if (floorVis.visibility === 'hidden-other-floor') return null;
          if(!summaryOnly&&!inViewport(api,token,72))return null;
          const resolved = api.tokens.resolveActor(token.id);
          const statusSnapshot = token.audienceRestricted || resolved.actor.audienceRestricted || token.audienceVisibility === 'vague' ? { statuses: [] }
            : resolveStatusUiSnapshot(api, { actorId: token.actorId, tokenId: token.id });
          const healthBadge = api.health?.resolveToken && !isHealthRestricted(token, resolved.actor, resolved.baseActor)
            ? resolveTokenHealthBadge(api.health.resolveToken(token.id), api.ruleset) : null;
          return { model: createTokenViewModel({
            token,
            actor: resolved.actor,
            selected: selectedIds.has(String(token.id)),
            ruleset: api.ruleset,
            gmViewer,
            invisible: statusSnapshot.capabilities?.visibility === 'invisible',
            healthBadge,
            floorDimmed: floorVis.visibility === 'exterior-below',
            floorBadge: floorVis.visibility === 'exterior-below' ? floorVis.floorLabel : '',
          }), statusSnapshot };
        } catch (error) {
          console.warn('[RPGmap Token Renderer] cannot resolve Token Actor', token?.id, error);
          return null;
        }
      }

      function cancelMotion(id, { emitEnd = false } = {}) {
        const motion = animations.get(id);
        if (!motion) return;
        if (motion.frame !== null) cancelFrame(motion.frame);
        animations.delete(id);
        if (emitEnd) api.emit?.('token:visual-move-end', { id, tokenId: id, point: visualPoints.get(id) || null });
      }

      function removeStatus(tokenId) {
        const id = String(tokenId || '');
        const view = statusViews.get(id);
        if (view) statusLayer.removeLayer(view);
        statusViews.delete(id);
      }

      function renderStatus(model, token, snapshot) {
        if (!model || !token || model.audienceRestricted || animations.has(model.id)) {
          removeStatus(model?.id || token?.id);
          return;
        }
        // The fourth slot is reserved for a count when more than three are active.
        const badgeHtml = snapshot.statuses.length > 3
          ? renderTokenStatusBadges(snapshot.statuses, { limit: 3 })
          : renderTokenStatusBadges(snapshot.statuses, { limit: 4 });
        if (!badgeHtml) {
          removeStatus(model.id);
          return;
        }
        const tokenPixels = renderSize(api, model);
        const icon = L.divIcon({
          className: 'rpgmap-token-status-v2-marker',
          html: `<span data-token-id="${escapeHtml(token.id)}">${badgeHtml}</span>`,
          iconSize: [1, 1],
          iconAnchor: [-(tokenPixels / 2 + 3), tokenPixels / 2],
        });
        let view = statusViews.get(model.id);
        if (!view) {
          view = L.marker(worldToLatLng(model, api.mapPackage.height), {
            pane: STATUS_PANE, interactive: true, keyboard: false, icon, rpgTokenId: model.id,
          }).on('click', event => {
            L.DomEvent.stopPropagation(event);
            const tokenId = event.target?.options?.rpgTokenId;
            if (tokenId) void api.statusUi?.openQuickHud?.(tokenId, event.originalEvent || null);
          }).addTo(statusLayer);
          statusViews.set(model.id, view);
        } else {
          view.setLatLng(worldToLatLng(model, api.mapPackage.height));
          view.setIcon(icon);
        }
      }

      function isCombatHudActive() {
        return documentNode?.body?.dataset?.combatHudActive === 'true'
          || Boolean(api.combatHud?.getState?.()?.visible);
      }

      function renderSummary() {
        if (isCombatHudActive()) {
          summary.hidden = true;
          summary.replaceChildren();
          return;
        }
        const primaryId = String(api.selection?.getPrimaryTokenId?.() || '');
        const selected = primaryId && api.tokens.get?.(primaryId);
        const model = models.get(primaryId) || [...models.values()].find(item => item.selected)
          || (selected && resolveModel(selected, true)?.model);
        if (!model) {
          summary.hidden = true;
          summary.replaceChildren();
          return;
        }
        if (model.audienceVisibility === 'vague') {
          summary.hidden = true;
          summary.replaceChildren();
          return;
        }
        const portrait = models.has(model.id) && model.avatarDataUrl
          ? `<img ${contentImageAttributes(model.avatarDataUrl, escapeHtml)} alt="" draggable="false">`
          : escapeHtml((Array.from(model.name)[0] || '?').toUpperCase());
        let healthText = '';
        const token = api.tokens.get?.(model.id);
        if (!token || token.hidden || token.audienceVisibility === 'vague' || token.actorId !== model.actorId) {
          summary.hidden = true;
          summary.replaceChildren();
          return;
        }
        const restricted = model.audienceRestricted || isHealthRestricted(token);
        const health = restricted ? visibleTokenHealth(token) : api.health?.resolveToken?.(model.id);
        if (Number.isFinite(health?.current) && Number.isFinite(health?.max) && health.max > 0) {
          // A public pair is display-only. It has no private rule state to derive.
          const view = restricted ? null : describeHealth(health, { ruleset: api.ruleset });
          const text = view?.compactSummary || view?.summary || `${health.current} / ${health.max}`;
          healthText = `<span>生命 ${escapeHtml(text)}</span>`;
        } else if (restricted && token.audienceVisibility === 'precise') {
          const band = normalizeHealthBand(token.publicHealthBand);
          if (band) healthText = `<span class="token-injury" style="--injury-color:${healthBandColor(band)}">${band}</span>`;
        }
        summary.style.setProperty('--token-color', model.color);
        summary.innerHTML = `<div class="selected-token-summary-portrait">${portrait}</div><div class="selected-token-summary-body"><strong>${escapeHtml(model.name)}</strong><span>${restricted ? '公开摘要' : model.actorLink ? '共享角色' : '独立实例'}</span>${healthText}</div>`;
        summary.hidden = false;
      }

      const motionClock = () => windowNode.performance?.now?.() ?? performance.now();
      let frameStamp, frameClock;
      function beginSegment(motion, target) {
        motion.from = normalizeTokenPoint(visualPoints.get(motion.id) || motion.from || target);
        motion.target = normalizeTokenPoint(target);
        motion.startedAt = motionClock();
        motion.duration = tokenMoveDuration(motion.from, motion.target);
        const step = timestamp => {
          if (destroyed || animations.get(motion.id) !== motion) return;
          // A busy main thread can receive a frame stamped before this move
          // started. Sample the same clock as startedAt on entry, sharing one
          // instant across all tokens in this frame.
          if (timestamp !== frameStamp || !Number.isFinite(timestamp)) {
            frameStamp = timestamp;
            frameClock = motionClock();
          }
          const elapsed = Math.max(0, frameClock - motion.startedAt);
          const progress = motion.duration > 0 ? Math.min(1, elapsed / motion.duration) : 1;
          const point = interpolateTokenPoint(motion.from, motion.target, progress) || motion.target;
          visualPoints.set(motion.id, point);
          motion.view.setLatLng(worldToLatLng(point, api.mapPackage.height));
          api.emit?.('token:visual-position', { id: motion.id, tokenId: motion.id, point, predicted: motion.prediction === true });
          if (progress < 1) {
            motion.frame = requestFrame(step);
            return;
          }
          visualPoints.set(motion.id, motion.target);
          motion.view.setLatLng(worldToLatLng(motion.target, api.mapPackage.height));
          if (motion.queue.length) {
            const next = motion.queue.shift();
            beginSegment(motion, next);
            return;
          }
          animations.delete(motion.id);
          motion.frame = null;
          api.emit?.('token:visual-move-end', { id: motion.id, tokenId: motion.id, point: motion.target });
          const canonical = normalizeTokenPoint(api.tokens.get?.(motion.id));
          if (motion.prediction && sameTokenPoint(canonical, motion.target)) renderToken(motion.id);
        };
        motion.frame = requestFrame(step);
      }

      function moveView(model, view) {
        const id = model.id;
        const target = normalizeTokenPoint(model);
        if (!target) return;
        const current = visualPoints.get(id);
        if (!current) {
          visualPoints.set(id, target);
          view.setLatLng(worldToLatLng(target, api.mapPackage.height));
          return;
        }
        const active = animations.get(id);
        if (active && !preparedRoutes.has(id)) {
          active.view = view;
          if (sameTokenPoint(active.queue.at(-1) || active.target, target)) return;
        }
        // A newer committed destination supersedes the unfinished route. In particular,
        // returning to an earlier waypoint must not keep the old route's final endpoint.
        if (active) cancelMotion(id);
        if (sameTokenPoint(current, target) || reducedMotion()) {
          preparedRoutes.delete(id);
          visualPoints.set(id, target);
          if (!sameTokenPoint(current, target)) {
            const latlng = worldToLatLng(target, api.mapPackage.height);
            view.setLatLng(latlng);
            statusViews.get(id)?.setLatLng(latlng);
          }
          return;
        }
        let path = preparedRoutes.get(id) || [];
        preparedRoutes.delete(id);
        if (!path.length || !sameTokenPoint(path.at(-1), target)) path = [target];
        path = path.map(normalizeTokenPoint).filter(Boolean).filter((point, index, values) => {
          const previous = index ? values[index - 1] : current;
          return !sameTokenPoint(previous, point);
        });
        if (!path.length) path = [target];
        const [first, ...queue] = path;
        const motion = { id, view, from: current, target: first, queue, frame: null, startedAt: null, duration: 0, prediction: false };
        animations.set(id, motion);
        api.emit?.('token:visual-move-start', { id, tokenId: id, from: current, to: target });
        beginSegment(motion, first);
      }

      function removeToken(tokenId) {
        const id = String(tokenId || '');
        cancelMotion(id, { emitEnd: true });
        const view = views.get(id);
        if (view) tokenLayer.removeLayer(view);
        views.delete(id);
        if (models.delete(id)) api.emit?.('token:details', { id, accessChanged: true });
        visualPoints.delete(id);
        preparedRoutes.delete(id);
        removeStatus(id);
      }

      function renderToken(tokenId, { summary: updateSummary = true } = {}) {
        if (destroyed) return;
        layoutDetails();
        const id = String(tokenId || '');
        const token = api.tokens.get?.(id);
        const resolved = token ? resolveModel(token) : null;
        const model = resolved?.model || null;
        if (!model) {
          removeToken(id);
          if (updateSummary) renderSummary();
          return;
        }
        const previous = models.get(id);
        models.set(id, model);
        if (previous && (model.audienceRestricted !== previous.audienceRestricted
          || model.hasVisibleHealth !== previous.hasVisibleHealth || model.audienceVisibility !== previous.audienceVisibility)) {
          api.emit?.('token:details', { id, accessChanged: true });
        }
        let view = views.get(id);
        const icon = tokenIcon(api, model, id === turnTokenId && model.audienceVisibility !== 'vague');
        const oldIcon = view?.options.icon;
        if (!view) {
          const point = normalizeTokenPoint(model);
          view = L.marker(worldToLatLng(point, api.mapPackage.height), {
            icon, keyboard: true, pane: TOKEN_PANE,
            title: model.showName ? model.name : 'Token', rpgTokenId: id,
          }).addTo(tokenLayer);
          visualPoints.set(id, point);
          view.on('click', event => {
            L.DomEvent.stopPropagation(event);
            if (models.get(id)?.audienceVisibility !== 'vague') select(id);
          });
          view.on('contextmenu', event => {
            L.DomEvent.preventDefault(event);
            L.DomEvent.stopPropagation(event);
            if (event.originalEvent?.shiftKey) return api.elevation?.openTokenElevationEditor?.(id, event.originalEvent);
            void api.statusUi?.openQuickHud?.(id, event.originalEvent || null);
          });
          views.set(id, view);
          api.emit?.('token:details', { id });
        }
        moveView(model, view);
        if (previous?.selected !== model.selected) view.setZIndexOffset?.(model.selected ? 10000 : 0);
        if (oldIcon && oldIcon.options?.html !== icon.options?.html) view.setIcon(icon);
        const title = [model.showName ? model.name : 'Token', model.healthBadge?.label].filter(Boolean).join(' · ');
        if (view.options.title !== title) {
          view.options.title = title;
          const node = view.getElement?.();
          if (node) node.title = title;
        }
        if (!previous || previous.name !== model.name || previous.showName !== model.showName
          || previous.elevationMeters !== model.elevationMeters
          || oldIcon?.options?.iconSize[0] !== icon.options?.iconSize[0]) setTooltip(api, documentNode, view, model);
        renderStatus(model, token, resolved.statusSnapshot);
        if (updateSummary) renderSummary();
      }

      function renderTokenPosition(tokenId, knownToken = null) {
        const id = String(tokenId || '');
        const token = knownToken || api.tokens.get?.(id);
        const view = views.get(id);
        const model = models.get(id);
        if (!token || token.placement !== 'map' || !view || !model || !inViewport(api,token,72)) {
          renderToken(id, { summary: false });
          return;
        }
        const moved = { ...model, x: Number(token.x), y: Number(token.y) };
        models.set(id, moved);
        layoutDetails();
        moveView(moved, view);
      }

      function render() {
        if (destroyed) return;
        const tokens = api.tokens.list();
        const live = new Set(tokens.map(token => String(token.id)));
        for (const id of [...views.keys()]) if (!live.has(id)) removeToken(id);
        for (const token of tokens) renderToken(token.id, { summary: false });
        renderSummary();
      }

      function flushEventRender() {
        eventRenderFrame = null;
        if (pendingFullRender) render();
        else {
          for (const id of pendingRenderIds) renderToken(id, { summary: false });
          if (pendingRenderIds.size) renderSummary();
        }
        pendingRenderIds.clear();
        pendingFullRender = false;
      }

      function renderEventTokens(event) {
        const detail = event?.detail || {};
        const address = detail.document || {};
        if (address.type && !['Actor', 'Token', 'StatusDefinition'].includes(address.type)) return;
        closePicker();
        if (address.type === 'Token' && address.parent?.id !== api.tokens.getActiveSceneId?.()) return;
        const ids = new Set([
          detail.tokenId, detail.id, ...(detail.tokenIds || []),
          address.type === 'Token' ? address.id : null,
        ].filter(Boolean).map(String));
        const actorIds = new Set([
          detail.actorId, ...(detail.actorIds || []),
          address.type === 'Actor' ? address.id : null,
        ].filter(Boolean).map(String));
        if (actorIds.size) {
          for (const token of api.tokens.list()) if (actorIds.has(String(token.actorId))) ids.add(String(token.id));
        }
        if (!ids.size && actorIds.size) return;
        const fields = Array.isArray(detail.fields) ? detail.fields : Object.keys(detail.changed || {});
        const positionOnly = ids.size && !actorIds.size && fields.length
          && fields.every(field => ['x', 'y'].includes(String(field)));
        // A projection can lose its grant mid-frame. Drop cached numbers, status
        // tooltips and the selection summary before the next animation frame.
        if (ids.size && (event.type === 'token:delete' || (event.type === 'token:property-change' && !fields.length)
          || fields.some(field => ['audienceRestricted', 'audienceVisibility', 'visibleHealth', 'publicHealthBand', 'hidden', 'visibility'].includes(field)))) {
          for (const id of ids) renderToken(id, { summary: false });
          renderSummary();
          return;
        }
        if (!ids.size) pendingFullRender = true;
        else if (positionOnly) {
          for (const id of ids) {
            if (pendingRenderIds.has(id)) continue;
            const token = api.tokens.get?.(id), model = models.get(id);
            if (token && model && sameTokenPoint(token, model)) continue;
            // Begin from the current visual point as soon as the confirmed
            // position arrives; a later batch RAF would let the old route run.
            renderTokenPosition(id, token);
          }
        } else {
          for (const id of ids) pendingRenderIds.add(id);
        }
        if (eventRenderFrame === null && (pendingFullRender || pendingRenderIds.size))
          eventRenderFrame = requestFrame(flushEventRender);
      }

      const selectionOff = api.selection?.subscribe?.(snapshot => {
        const previous = selectedIds;
        selectedIds = new Set((snapshot?.ids || []).map(String));
        const changed = new Set([...previous, ...selectedIds]);
        for (const id of changed) renderToken(id, { summary: false });
        renderSummary();
      });
      if (selectionOff) off.push(selectionOff);

      for (const eventName of [
        'token:create', 'token:delete', 'token:move', 'token:size-change',
        'token:property-change', 'actor:change', 'health:change', 'status:change',
      ]) off.push(api.on(eventName, renderEventTokens));
      for (const eventName of ['document:create', 'document:update', 'document:delete', 'document:move']) {
        off.push(api.on(eventName, renderEventTokens));
      }
      for (const eventName of ['state:import', 'scene:activate', 'floor:change']) off.push(api.on(eventName, () => {
        press = null; closePicker();
        for (const id of [...animations.keys()]) cancelMotion(id);
        preparedRoutes.clear();
        visualPoints.clear();
        // A same-tick floor change already redraws all affected tokens.
        pendingRenderIds.clear();
        pendingFullRender = false;
        render();
      }));

      off.push(api.on('scene:content-change', event => {
        if (api.floors?.hasMultiFloor?.() && event.detail?.types?.includes('SceneEvent')) render();
      }));
      const onCombatHudLayout = () => renderSummary();
      windowNode.addEventListener?.('rpg:combat-hud-layout', onCombatHudLayout);
      function syncViewport(){
        if(destroyed)return;
        const positions=api.tokens.mapPositions?.() ?? api.tokens.list().filter(t=>t.placement==='map'&&!t.hidden);
        for(const token of positions){
          const id=String(token.id);
          if(inViewport(api,token,72)!==views.has(id))renderToken(id,{summary:false});
        }
      }
      api.map.on('moveend resize',syncViewport);
      api.map.on('zoomend', render);
      api.map.on('resize', render);
      off.push(api.on('app:destroy', () => {
        destroyed = true;
        windowNode.removeEventListener?.('rpg:combat-hud-layout', onCombatHudLayout);
        api.map.off('moveend resize',syncViewport);
        api.map.off('zoomend', render);
        api.map.off('resize', render);
        for (const id of [...animations.keys()]) cancelMotion(id);
        if (eventRenderFrame !== null) cancelFrame(eventRenderFrame);
        if (layoutFrame !== null) cancelFrame(layoutFrame);
        eventRenderFrame = null;
        preparedRoutes.clear();
        tokenLayer.clearLayers();
        statusLayer.clearLayers();
        statusViews.clear();
        models.clear(); views.clear(); visualPoints.clear(); pendingRenderIds.clear();
        stacks.clear(); crowded.clear(); selectedIds.clear();
        api.map.removeLayer?.(tokenLayer);
        api.map.removeLayer?.(statusLayer);
        summary.remove();
        off.splice(0).forEach(dispose => dispose?.());
      }));

      api.renderer = Object.freeze({
        canonicalSceneTokens: true,
        // The turn marker follows the portrait during movement. Its border
        // scales with the token and stays behind wound and floor labels.
        setTurnToken(tokenId) {
          const next = String(tokenId ?? '');
          if (next === turnTokenId) return;
          const previous = turnTokenId;
          turnTokenId = next;
          for (const id of [previous, next]) {
            if (id && views.has(id)) renderToken(id, { summary: false });
          }
        },
        hasTokenDetails(id, { health = false } = {}) {
          const model = models.get(id);
          return Boolean(model && !crowded.has(id) && model.audienceVisibility !== 'vague'
            && (!model.audienceRestricted || (health && model.hasVisibleHealth)));
        },
        renderTokens: render,
        getVisibleTokenIds() { return [...views.keys()]; },
        getVisualTokenPoint(tokenId) { return normalizeTokenPoint(visualPoints.get(String(tokenId))); },
        isTokenMoving(tokenId) { return animations.has(String(tokenId)); },
        focusToken:focus,
        compactToken(id){return models.has(id) && pixelsPerMeter(api)*1.5<36 && !stackFor(id);},
        isTokenStacked(tokenId) { return Boolean(stackFor(String(tokenId))); },
        pickAttackTarget,
        prepareTokenVisualRoute(tokenId, points = []) {
          const id = String(tokenId || '');
          if (!id) return false;
          const route = points.map(normalizeTokenPoint).filter(Boolean);
          if (route.length) preparedRoutes.set(id, route);
          else preparedRoutes.delete(id);
          return true;
        },
        predictTokenVisualRoute(tokenId, points = []) {
          if (reducedMotion()) return false;
          const id = String(tokenId || '');
          const view = views.get(id);
          const route = points.map(normalizeTokenPoint).filter(Boolean);
          const current = normalizeTokenPoint(visualPoints.get(id));
          if (!id || !view || !current || !route.length) return false;
          cancelMotion(id);
          const filtered = route.filter((point, index, values) => {
            const previous = index ? values[index - 1] : current;
            return !sameTokenPoint(previous, point);
          });
          if (!filtered.length) return true;
          const [first, ...queue] = filtered;
          const motion = { id, view, from: current, target: first, queue, frame: null, startedAt: null, duration: 0, prediction: true };
          animations.set(id, motion);
          api.emit?.('token:visual-move-start', { id, tokenId: id, from: current, to: filtered.at(-1), predicted: true });
          beginSegment(motion, first);
          return true;
        },
        rollbackTokenVisual(tokenId) {
          const id = String(tokenId || '');
          cancelMotion(id);
          const canonical = normalizeTokenPoint(api.tokens.get?.(id));
          if (!canonical) return false;
          preparedRoutes.set(id, [canonical]);
          renderToken(id);
          return true;
        },
      });
      render();
      // The map registers before the health controller. A restored scene can
      // already contain wounded tokens before its first health:change event.
      if (!api.health && models.size) off.push(api.on('runtime:ready', () => {
        const ids = [...models.values()].filter(model => !model.audienceRestricted).map(model => model.id);
        for (const { tokenId, health } of api.health?.resolveTokens?.(ids) || []) {
          if (resolveTokenHealthBadge(health, api.ruleset)) renderToken(tokenId, { summary: false });
        }
        renderSummary();
      }));
      api.emit?.('renderer:ready', { canonicalSceneTokens: true, count: views.size });
    },
  });
}
import { contentImageAttributes } from '../content/references.js';
