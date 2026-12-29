import { rulePanel } from '../ruleset/interface.js';
import { escapeHtml } from '../ui/html.js';
import { collectHudResources, readPath } from '../ui/combat-hud-resources.js';
import L from 'leaflet';
import { worldToLatLng } from '../engine/geometry.js';
import { tokenDiameterMeters } from '../elevation/model.js';
import { describeHealth } from './model.js';
import { inViewport } from '../render/viewport.js';
import { healthBand, healthBandColor, isHealthRestricted, visibleTokenHealth } from './injury.js';

const PANE = 'healthBarPane';
const STYLE_ID = 'rpgmap-token-healthbar-v2-style';


function ensurePane(map) {
  let pane = map.getPane?.(PANE);
  if (!pane) pane = map.createPane(PANE);
  if (pane) {
    pane.style.zIndex = '525';
    pane.style.pointerEvents = 'none';
  }
}

function installStyles(documentNode) {
  if (documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpgmap-healthbar-marker { background:transparent !important; border:0 !important; pointer-events:none !important; }
    .rpgmap-token-resource { position:relative; display:table; left:50%; transform:translateX(-50%); margin-top:2px; padding:1px 4px; white-space:nowrap; color:#c6e9ff; border-radius:4px; background:#102438ed; font:600 10px/14px system-ui,sans-serif; }
    .rpgmap-token-healthbar { position:relative; width:54px; height:16px; display:flex; overflow:hidden; border:1px solid #182f28; border-radius:5px; background:#243536; box-shadow:0 1px 3px #0005; }
    .rpgmap-token-healthbar > span { height:100%; min-width:0; }
    .rpgmap-token-healthbar > span:not(.injury) { filter:saturate(1.4) brightness(.86); }
    .rpgmap-token-healthbar-value { position:absolute; inset:0; display:grid; place-items:center; color:#fff; font:700 11px/14px system-ui,sans-serif; text-shadow:0 1px 2px #000,0 0 3px #000; }
  `;
  documentNode.head.append(style);
}

function segment(width, color, label, band) {
  const fill = healthBandColor(band, color || '#4b9f69');
  return width > 0
    ? `<span${band && fill !== color ? ' class="injury"' : ''} style="width:${Math.max(0, width)}%;background:${escapeHtml(fill)}" title="${escapeHtml(label || '')}"></span>`
    : '';
}

export function barHtml(health, ruleset, publicBand = null) {
  // Older callers pass a public band as the third argument. Its only visual
  // representation now lives on the portrait, even if stale HP was supplied.
  if (publicBand != null) return '';
  const max = Math.max(0, Number(health?.max) || 0);
  if (!max || !Number.isFinite(max)) return '';
  const view = describeHealth(health, { ruleset });
  const band = healthBand(health);
  const pct = value => Math.max(0, Math.min(100, (Number(value) || 0) / max * 100));
  const segments = (view.segments || []).map((item, index) =>
    segment(pct(item.value), item.color, item.label, index === 0 ? band : null)).join('');
  let compact = String(view.compactSummary || '').trim();
  if (Number.isFinite(health.current) && (health.current < 0 || (!compact && view.segments?.length > 1))) {
    compact = `${health.current}/${max}`;
  }
  if (!segments && !compact) return '';
  return `<div class="rpgmap-token-healthbar" title="${escapeHtml(view.summary)}">${segments}${compact ? `<b class="rpgmap-token-healthbar-value">${escapeHtml(compact)}</b>` : ''}</div>`;
}

export function createHealthTokenBars() {
  return {
    register(api) {
      if (!api.tokens?.list) throw new Error('Token health bars require canonical Token Runtime V2');
      const documentNode = api.map.getContainer().ownerDocument || document;
      const windowNode = documentNode.defaultView || globalThis;
      const requestFrame = callback => windowNode.requestAnimationFrame
        ? windowNode.requestAnimationFrame(callback)
        : windowNode.setTimeout(callback, 16);
      const cancelFrame = id => windowNode.cancelAnimationFrame
        ? windowNode.cancelAnimationFrame(id)
        : windowNode.clearTimeout(id);
      ensurePane(api.map);
      installStyles(documentNode);
      const layer = L.layerGroup([], { pane: PANE }).addTo(api.map);
      const markers = new Map();
      const signatures = new Map();
      const pendingIds = new Set();
      let pendingFullRender = false;
      const movingTokenIds = new Set();
      let fullRenderFrame = null;
      let destroyed = false;
      const off = [];

      function pixelsPerMeter() {
        const origin = api.map.latLngToContainerPoint(worldToLatLng({ x: 0, y: 0 }, api.mapPackage.height));
        const unit = api.map.latLngToContainerPoint(worldToLatLng({ x: 1, y: 0 }, api.mapPackage.height));
        return Math.hypot(unit.x - origin.x, unit.y - origin.y) || 1;
      }

      function removeToken(tokenId) {
        const id = String(tokenId || '');
        const marker = markers.get(id);
        if (marker) layer.removeLayer(marker);
        markers.delete(id);
        signatures.delete(id);
      }

      function resourceHtml(token, id) {
        if (isHealthRestricted(token) || api.selection?.getPrimaryTokenId?.() !== id) return '';
        if (api.multiplayer?.getStatus?.()?.connected && !api.multiplayer.canControlToken?.(id)) return '';
        const resolved = api.tokens.resolveActor?.(id);
        if (!resolved?.actor || isHealthRestricted(token, resolved.actor, resolved.baseActor)) return '';
        const derived = resolved.derived || api.ruleset.actor.derive?.(resolved.actor, { token });
        if (!derived) return '';
        const hud = api.ruleset.ui?.hud;
        const panel = rulePanel(api.ruleset, derived);
        const resources = panel?.resources ?? collectHudResources(derived, hud);
        for (const res of panel ? [] : (hud?.primaryResources?.slice(1) || [])) {
          const current = readPath(derived, res.path);
          const max = readPath(derived, res.maxPath);
          if (Number.isFinite(current) && max > 0) resources.push({ label: res.label, current, max });
        }
        if (!resources.length) return '';
        const text = resources.slice(0, 3).map(r => r.label + ' ' + r.current + '/' + r.max).join(' · ');
        return `<div class="rpgmap-token-resource">${escapeHtml(text)}${resources.length > 3 ? ' +' + (resources.length - 3) : ''}</div>`;
      }

      function upsertToken(tokenId, resolvedToken = null, resolvedHealth = undefined) {
        if (destroyed) return;
        const id = String(tokenId || '');
        if (!id) return;
        const token = resolvedToken || api.tokens.get?.(id);
        if (!token || token.hidden === true || token.placement !== 'map' || !inViewport(api,token,72)) { removeToken(id); return; }
        // A public wound label belongs to the portrait, never a proportional
        // bar. Only an explicit pair on the projection can authorize a bar.
        const projected = visibleTokenHealth(token);
        if ((isHealthRestricted(token) && !projected) || api.renderer?.hasTokenDetails?.(id, { health: true }) === false
          || movingTokenIds.has(id) || api.renderer?.isTokenMoving?.(id)) { removeToken(id); return; }
        const x = Number(token.x);
        const y = Number(token.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) { removeToken(id); return; }
        const health = projected || (resolvedHealth === undefined ? api.health?.resolveToken?.(id) : resolvedHealth);
        const html = barHtml(health, projected ? null : api.ruleset);
        const resource = resourceHtml(token, id);
        if (!html && !resource) { removeToken(id); return; }
        const tokenPixels = Math.max(44, Math.min(144, tokenDiameterMeters(token) * pixelsPerMeter()));
        const barWidth = Math.max(58, Math.min(160, tokenPixels * 1.1));
        const point = worldToLatLng({ x, y }, api.mapPackage.height);
        const signature = `${tokenPixels}:${barWidth}:${html}:${resource}`;
        const existing = markers.get(id);
        if (existing && signatures.get(id) === signature) { existing.setLatLng(point); return; }
        const icon = L.divIcon({
          className: 'rpgmap-healthbar-marker',
          html: html.replace('class="rpgmap-token-healthbar"', `class="rpgmap-token-healthbar" style="width:${barWidth}px"`) + resource,
          iconSize: [barWidth, 16],
          iconAnchor: [barWidth / 2, -(tokenPixels / 2 + 6)],
        });
        signatures.set(id, signature);
        if (existing) { existing.setLatLng(point); existing.setIcon(icon); return; }
        const marker = L.marker(point, {
          pane: PANE,
          interactive: false,
          keyboard: false,
          icon,
        }).addTo(layer);
        markers.set(id, marker);
      }

      function renderAll() {
        fullRenderFrame = null;
        if (destroyed) return;
        const live = new Set();
        const tokens = api.tokens.list().filter(t=>t.placement==='map'&&!t.hidden&&inViewport(api,t,72)
          && api.renderer?.hasTokenDetails?.(String(t.id), { health:true }) !== false);
        const healthById = new Map((api.health?.resolveTokens?.(tokens.filter(token => !isHealthRestricted(token)).map(token => token.id)) || [])
          .map(entry => [String(entry.tokenId), entry.health]));
        for (const token of tokens) {
          const id = String(token?.id || '');
          if (!id) continue;
          live.add(id);
          upsertToken(id, token, healthById.get(id));
        }
        for (const id of [...markers.keys()]) if (!live.has(id)) removeToken(id);
      }

      function scheduleFullRender(event) {
        if (['state:import', 'scene:activate', 'floor:change'].includes(event?.type)) {
          for (const id of markers.keys()) removeToken(id);
        }
        pendingFullRender = true;
        scheduleTokenRender();
      }

      function scheduleTokenRender(id = null) {
        if (id) pendingIds.add(id);
        if (destroyed || fullRenderFrame !== null) return;
        fullRenderFrame = requestFrame(() => {
          fullRenderFrame = null;
          if (pendingFullRender) renderAll();
          else for (const tokenId of pendingIds) upsertToken(tokenId);
          pendingFullRender = false;
          pendingIds.clear();
        });
      }

      function tokenIdFromEvent(event) {
        return String(event?.detail?.tokenId || event?.detail?.id || '');
      }

      function tokenIdsFromEvent(event) {
        const detail = event?.detail || {};
        const ids = new Set([detail.tokenId, detail.id, ...(detail.tokenIds || [])].filter(Boolean).map(String));
        const actorIds = new Set([detail.actorId, ...(detail.actorIds || [])].filter(Boolean).map(String));
        if (actorIds.size) {
          for (const token of api.tokens.list()) if (actorIds.has(String(token.actorId))) ids.add(String(token.id));
        }
        return [...ids];
      }

      function moveTokenBar(event) {
        const id = tokenIdFromEvent(event);
        const marker = markers.get(id);
        if (!marker) return;
        const token = api.tokens.get?.(id);
        const x = Number(token?.x);
        const y = Number(token?.y);
        if (!token || token.hidden || token.placement !== 'map' || !inViewport(api,token,72) || (isHealthRestricted(token) && !visibleTokenHealth(token))
          || !Number.isFinite(x) || !Number.isFinite(y)) {
          removeToken(id);
          return;
        }
        marker.setLatLng(worldToLatLng({ x, y }, api.mapPackage.height));
      }

      off.push(api.on('token:create', event => scheduleTokenRender(tokenIdFromEvent(event))));
      off.push(api.on('token:details', event => {
        if (event.detail.accessChanged) removeToken(event.detail.id);
        scheduleTokenRender(event.detail.id);
      }));
      off.push(api.on('token:move', moveTokenBar));
      off.push(api.on('token:delete', event => removeToken(tokenIdFromEvent(event))));
      off.push(api.on('token:size-change', event => scheduleTokenRender(tokenIdFromEvent(event))));
      off.push(api.on('token:property-change', event => scheduleTokenRender(tokenIdFromEvent(event))));
      for (const eventName of ['health:change', 'status:change', 'actor:change']) {
        off.push(api.on(eventName, event => {
          const ids = tokenIdsFromEvent(event);
          if (ids.length) ids.forEach(id => scheduleTokenRender(id));
          else scheduleFullRender();
        }));
      }
      off.push(api.on('state:import', scheduleFullRender));
      off.push(api.on('scene:activate', scheduleFullRender));
      off.push(api.on('floor:change', scheduleFullRender));
      let primaryId = api.selection?.getPrimaryTokenId?.();
      if (api.selection?.subscribe) off.push(api.selection.subscribe(() => {
        if (primaryId) scheduleTokenRender(primaryId);
        primaryId = api.selection.getPrimaryTokenId?.();
        if (primaryId) scheduleTokenRender(primaryId);
      }));
      off.push(api.on('token:visual-move-start', event => {
        const id = tokenIdFromEvent(event);
        if (!id) return;
        movingTokenIds.add(id);
        removeToken(id);
      }));
      off.push(api.on('token:visual-move-end', event => {
        const id = tokenIdFromEvent(event);
        if (!id) return;
        movingTokenIds.delete(id);
        upsertToken(id);
      }));
      api.map.on('zoomend', scheduleFullRender);
      api.map.on('resize', scheduleFullRender);
      // Panning translates existing markers with Leaflet. The token layer
      // emits token:details for viewport entry/exit and crowding changes.
      off.push(api.on('app:destroy', () => {
        destroyed = true;
        if (fullRenderFrame !== null) cancelFrame(fullRenderFrame);
        fullRenderFrame = null;
        movingTokenIds.clear();
        markers.clear();
        signatures.clear(); pendingIds.clear();
        api.map.off('zoomend', scheduleFullRender);
        api.map.off('resize', scheduleFullRender);
        layer.clearLayers();
        api.map.removeLayer?.(layer);
        off.splice(0).forEach(dispose => dispose?.());
      }));
      renderAll();
    },
  };
}
