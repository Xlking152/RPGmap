import { rulePanel } from '../ruleset/interface.js';
import { escapeHtml } from '../ui/html.js';
import { collectHudResources, readPath } from '../ui/combat-hud-resources.js';
import L from 'leaflet';
import { worldToLatLng } from '../engine/geometry.js';
import { tokenDiameterMeters } from '../elevation/model.js';
import { describeHealth } from './model.js';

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
    .rpgmap-token-healthbar > span { height:100%; min-width:0; filter:saturate(1.4) brightness(.86); }
    .rpgmap-token-healthbar-value { position:absolute; inset:0; display:grid; place-items:center; color:#fff; font:700 11px/14px system-ui,sans-serif; text-shadow:0 1px 2px #000; }
  `;
  documentNode.head.append(style);
}

function segment(width, color, label) {
  return width > 0
    ? `<span style="width:${Math.max(0, width)}%;background:${escapeHtml(color || '#4b9f69')}" title="${escapeHtml(label || '')}"></span>`
    : '';
}

export function barHtml(health, ruleset, band = null) {
  if (band) {
    const color = { 健康: '#20734e', 轻伤: '#856414', 重伤: '#a63b20', 危急: '#931f41', 倒地: '#475569' }[band];
    if (!color) return '';
    return `<div class="rpgmap-token-healthbar"><b class="rpgmap-token-healthbar-value" style="background:${color}">${escapeHtml(band)}</b></div>`;
  }
  const max = Math.max(0, Number(health?.max) || 0);
  if (!max) return '';
  const view = describeHealth(health, { ruleset });
  const pct = value => Math.max(0, Math.min(100, (Number(value) || 0) / max * 100));
  const segments = (view.segments || []).map(item => segment(pct(item.value), item.color, item.label)).join('');
  const compact = String(view.compactSummary || '').trim();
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
        if (token.audienceRestricted || token.publicHealthBand || api.selection?.getPrimaryTokenId?.() !== id) return '';
        if (api.multiplayer?.getStatus?.()?.connected && !api.multiplayer.canControlToken?.(id)) return '';
        const resolved = api.tokens.resolveActor?.(id);
        if (!resolved?.actor) return '';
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
        if (!token || token.hidden === true || token.placement !== 'map') { removeToken(id); return; }
        if ((token.audienceRestricted && !token.publicHealthBand) || token.audienceVisibility === 'vague' || api.renderer?.hasTokenDetails?.(id) === false
          || movingTokenIds.has(id) || api.renderer?.isTokenMoving?.(id)) { removeToken(id); return; }
        const x = Number(token.x);
        const y = Number(token.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) { removeToken(id); return; }
        const health = token.audienceRestricted ? null : resolvedHealth === undefined ? api.health?.resolveToken?.(id) : resolvedHealth;
        const html = barHtml(health, api.ruleset, token.audienceRestricted ? token.publicHealthBand : null);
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
        const tokens = api.tokens.list();
        const healthById = new Map((api.health?.resolveTokens?.(tokens.filter(token => !token.audienceRestricted).map(token => token.id)) || [])
          .map(entry => [String(entry.tokenId), entry.health]));
        for (const token of tokens) {
          const id = String(token?.id || '');
          if (!id) continue;
          live.add(id);
          upsertToken(id, token, healthById.get(id) || null);
        }
        for (const id of [...markers.keys()]) if (!live.has(id)) removeToken(id);
      }

      function scheduleFullRender() {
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
        if (!token || token.placement !== 'map' || !Number.isFinite(x) || !Number.isFinite(y)) {
          removeToken(id);
          return;
        }
        marker.setLatLng(worldToLatLng({ x, y }, api.mapPackage.height));
      }

      off.push(api.on('token:create', event => scheduleTokenRender(tokenIdFromEvent(event))));
      off.push(api.on('token:details', event => scheduleTokenRender(event.detail.id)));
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
