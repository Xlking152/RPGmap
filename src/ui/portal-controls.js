import L from 'leaflet';
import { worldToLatLng } from '../engine/geometry.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { listSceneWindows, resolveWindowTraversal, WINDOW_TRAVERSE_MAX_RANGE_METERS, distanceTokenToWindowMeters } from '../interaction/window-authority.js';
import { deriveSceneState } from '../engine/state.js';
import { primaryFloorId } from '../engine/floors.js';
import { resolvePitMove } from '../movement/pit.js';

const STYLE_ID = 'rpgmap-portal-controls-style';

function installStyles(doc) {
  if (!doc?.head || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpgmap-portal-icon-host {
      background:transparent; border:0; overflow:visible;
    }
    .rpgmap-portal-anchor {
      position:absolute; left:0; top:0;
      width:12px; height:12px; border-radius:50%;
      transform:translate(-50%,-50%);
      border:2px solid rgba(255,255,255,.92);
      background:rgba(13,110,102,.32);
      box-shadow:0 0 0 1px rgba(10,18,22,.45), 0 0 8px rgba(13,110,102,.45);
      pointer-events:none;
    }
    .rpgmap-portal-anchor.kind-reverse { background:rgba(30,107,138,.34); box-shadow:0 0 0 1px rgba(10,18,22,.45), 0 0 8px rgba(30,107,138,.45); }
    .rpgmap-portal-anchor.kind-scene { background:rgba(75,63,150,.36); box-shadow:0 0 0 1px rgba(10,18,22,.45), 0 0 8px rgba(75,63,150,.5); }
    .rpgmap-portal-anchor.kind-breach { background:rgba(185,66,34,.36); border-color:#ffd7b5; }
    .rpgmap-portal-anchor.is-locked { background:rgba(85,90,96,.38); border-style:dashed; }
    .rpgmap-portal-marker {
      position:absolute; left:0; top:0;
      display:inline-flex; align-items:center; gap:5px;
      padding:4px 9px; border-radius:999px;
      font:700 11px/1.15 "Microsoft YaHei",system-ui,sans-serif;
      white-space:nowrap; cursor:pointer;
      border:1.5px solid rgba(255,255,255,.88);
      box-shadow:0 3px 10px rgba(10,18,22,.42);
      transform:translate(-50%, var(--portal-offset-y, 24px));
      transition:transform 120ms ease, box-shadow 120ms ease;
      user-select:none;
    }
    .rpgmap-portal-marker:hover { transform:translate(-50%, var(--portal-offset-y, 24px)) scale(1.06); box-shadow:0 5px 14px rgba(10,18,22,.56); }
    .rpgmap-portal-marker.kind-floor { background:#0d6e66; color:#fff; }
    .rpgmap-portal-marker.kind-reverse { background:#1e6b8a; color:#fff; }
    .rpgmap-portal-marker.kind-scene { background:#4b3f96; color:#fff; }
    .rpgmap-portal-marker.kind-breach { background:#b94222; color:#fff; border-color:#ffd7b5; }
    .rpgmap-portal-marker.kind-window { background:#1d5f82; color:#fff; border-color:#bae6fd; }
    .rpgmap-portal-marker.kind-shutter { background:#6b4e2b; color:#fff; border-color:#f5d0a9; }
    .rpgmap-portal-marker.kind-pit { background:#7c2d12; color:#fff; border-color:#fdba74; }
    .rpgmap-portal-marker.is-locked { background:#555a60; color:#e6e8eb; border-style:dashed; }
    .rpgmap-window-capsule-group { display:inline-flex; align-items:center; gap:4px; transform:translate(-50%, var(--portal-offset-y, 24px)); }
    .rpgmap-window-capsule-group .rpgmap-portal-marker { position:relative; left:auto; top:auto; transform:none; }
    .rpgmap-window-capsule-group .rpgmap-portal-marker:hover { transform:scale(1.06); }
    .rpgmap-portal-dot {
      width:7px; height:7px; border-radius:50%; background:currentColor; opacity:.9; flex:0 0 auto;
    }
    .rpgmap-template-pin-wrap {
      position:absolute; right:14px; bottom:116px; z-index:1621; pointer-events:auto;
    }
    .rpgmap-template-pin-btn {
      display:inline-flex; align-items:center; gap:6px;
      padding:5px 11px; border-radius:999px;
      border:1px solid rgba(36,60,62,.28);
      background:rgba(248,250,247,.95);
      color:#274044;
      font:700 11px/1.2 "Microsoft YaHei",system-ui,sans-serif;
      box-shadow:0 4px 12px rgba(16,32,34,.18);
      cursor:pointer;
    }
    .rpgmap-template-pin-btn.active { background:#8a5a10; color:#fff; border-color:#694309; }
  `;
  doc.head.append(style);
}

function escapeHtml(text) {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function portalDisplayLabel(portal) {
  if (portal.reason === 'slab-breach') {
    const h = Number(portal.fallHeightMeters);
    const hLabel = Number.isFinite(h) ? `${Number(h.toFixed(1))}m` : '';
    return hLabel ? `跳下破洞 (${hLabel})` : '跳下破洞';
  }
  return portal.label || portal.name || portal.id;
}

function portalVisualClass(portal) {
  if (portal.locked) return 'is-locked';
  if (portal.reason === 'slab-breach') return 'kind-breach';
  if (portal.kind === 'scene') return 'kind-scene';
  if (portal.derivedReverse) return 'kind-reverse';
  return 'kind-floor';
}

function portalSymbol(portal) {
  if (portal.locked) return '🔒';
  if (portal.reason === 'slab-breach') return '⤓';
  if (portal.kind === 'scene') return '🚪';
  return portal.derivedReverse ? '↓' : '↑';
}

export function createPortalControlsSystem() {
  return Object.freeze({
    register(api) {
      if (!api?.map || !api?.portals) return;
      const doc = api.map.getContainer().ownerDocument || document;
      installStyles(doc);

      let pane = api.map.getPane('portalPane');
      if (!pane) {
        pane = api.map.createPane('portalPane');
        pane.style.zIndex = '645';
      }
      const layer = L.layerGroup([], { pane: 'portalPane' }).addTo(api.map);
      const host = api.map.getContainer().parentElement || doc.body;
      const pinWrap = doc.createElement('div');
      pinWrap.className = 'rpgmap-template-pin-wrap';
      pinWrap.hidden = true;
      const pinBtn = doc.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'rpgmap-template-pin-btn';
      pinBtn.dataset.portalTemplatePin = 'true';
      pinWrap.append(pinBtn);
      host.append(pinWrap);

      const isGmViewer = () => {
        const mp = readConnectionState(api) || {};
        return (!mp.connected && !mp.retainsServerState) || mp.session?.role === 'gm' || mp.role === 'gm';
      };

      const renderPin = () => {
        const isTpl = api.portals.isTemplateInstance?.() === true;
        const gm = isGmViewer();
        pinWrap.hidden = !(isTpl && gm);
        if (!pinWrap.hidden) {
          const pinned = api.portals.isPinned?.() === true;
          pinBtn.className = `rpgmap-template-pin-btn${pinned ? ' active' : ''}`;
          pinBtn.textContent = pinned ? '已钉选此室内实例（不会自动回收）' : '钉选此室内实例（防止离开后自动回收）';
          pinBtn.setAttribute('aria-pressed', String(pinned));
        }
      };

      pinBtn.onclick = async () => {
        try {
          const next = !(api.portals.isPinned?.() === true);
          await api.portals.setPinned(next);
          api.showToast?.(next ? '已钉选此室内实例，离开后将永久保留' : '已取消钉选，干净离开后将自动回收', 'success');
          renderPin();
        } catch (err) {
          api.showToast?.(err?.message || '操作失败', 'error');
        }
      };

      const resolveOffsetPx = (portal, activeFloorId) => {
        const defaultOffset = 24;
        const occupiedOffset = 34;
        try {
          const scene = api.world?.getActiveScene?.() || null;
          const tokens = Array.isArray(scene?.tokens)
            ? scene.tokens
            : (api.getState?.()?.preferences?.entitySystem?.tokens || []);
          const metersPerUnit = Math.max(1e-6, Number(api.mapPackage?.metersPerUnit) || 1);
          const near = tokens.some((tok) => {
            if (!tok || (tok.placement ?? 'map') !== 'map') return false;
            if (!Number.isFinite(Number(tok.x)) || !Number.isFinite(Number(tok.y))) return false;
            const tokFloor = tok.floorId || activeFloorId;
            if (activeFloorId && tokFloor && String(tokFloor) !== String(activeFloorId)) return false;
            const distMeters = Math.hypot(Number(tok.x) - Number(portal.x), Number(tok.y) - Number(portal.y)) * metersPerUnit;
            const radius = Math.max(0.5, Number(tok.diameterMeters || tok.size || 1) / 2);
            return distMeters <= radius + 1.25;
          });
          return near ? occupiedOffset : defaultOffset;
        } catch {
          return defaultOffset;
        }
      };

      const render = () => {
        layer.clearLayers();
        const activeFloorId = api.floors?.getActiveFloorId?.() || null;
        const portals = api.portals.list(activeFloorId);
        for (const portal of portals) {
          const label = portalDisplayLabel(portal);
          const cls = portalVisualClass(portal);
          const symbol = portalSymbol(portal);
          const offsetY = resolveOffsetPx(portal, activeFloorId);
          const latlng = worldToLatLng({ x: Number(portal.x), y: Number(portal.y) }, api.mapPackage.height);
          const icon = L.divIcon({
            className: 'rpgmap-portal-icon-host',
            iconSize: [0, 0],
            html: `<span class="rpgmap-portal-anchor ${cls}" aria-hidden="true"></span><button type="button" class="rpgmap-portal-marker ${cls}" style="--portal-offset-y:${offsetY}px" data-portal-id="${escapeHtml(portal.id)}" data-portal-kind="${escapeHtml(portal.kind)}" data-portal-offset-y="${offsetY}"${portal.reason ? ` data-portal-reason="${escapeHtml(portal.reason)}"` : ''} title="${escapeHtml(label)}"><span aria-hidden="true">${symbol}</span><span>${escapeHtml(label)}</span></button>`,
          });
          const marker = L.marker(latlng, { pane: 'portalPane', interactive: true, icon, keyboard: true });
          marker.on('click', async (event) => {
            L.DomEvent.stopPropagation(event);
            try {
              const res = await api.portals.use(portal.id);
              if (res.kind === 'floor' && res.reason === 'slab-breach' && Number.isFinite(res.fallHeightMeters)) {
                api.showToast?.(`跳落至 ${res.targetFloorId}（坠落 ${Number(res.fallHeightMeters.toFixed(1))}m）`, 'success');
              } else if (res.kind === 'floor') {
                api.showToast?.(`已切换至 ${label}`, 'success');
              } else if (res.templateInstance?.recycled) {
                api.showToast?.('已返回原场景（干净室内实例已自动回收）', 'success');
              } else if (res.templateInstance?.created) {
                api.showToast?.(`已进入「${label}」（已懒克隆独立实例）`, 'success');
              }
            } catch (err) {
              api.showToast?.(err?.message || '无法使用该传送门', 'error');
            }
          });
          marker.addTo(layer);
        }
        // Phase 6.1 / 6.4: show window traversal ("翻窗进入 / 翻出") and shutter toggle ("关窗板 / 开窗板") capsules near windows
        const activeScene = api.world?.getActiveScene?.() || null;
        if (activeScene && Array.isArray(api.mapPackage?.features)) {
          const tokens = Array.isArray(activeScene.tokens) ? activeScene.tokens : [];
          const selectedIds = api.selection?.getSelectedTokenIds?.() || [];
          const activeToken = tokens.find(t => selectedIds.includes(String(t?.id)))
            || tokens.find(t => t?.placement === 'map' && api.multiplayer?.canControlToken?.(t.id) === true)
            || null;
          if (activeToken && activeToken.placement === 'map') {
            const metersPerUnit = Math.max(1e-6, Number(api.mapPackage?.metersPerUnit) || 1);
            const isGm = isGmViewer();
            const windows = listSceneWindows(activeScene, api.mapPackage);
            for (const win of windows) {
              if (!win.center) continue;
              if (!isGm && (activeToken.floorId || primaryFloorId(api.mapPackage)) !== win.floorId) continue;
              if (activeFloorId && win.floorId && String(win.floorId) !== String(activeFloorId)) continue;
              const feature = api.mapPackage.features.find(f => String(f?.id) === win.id);
              if (!feature) continue;
              const distMeters = distanceTokenToWindowMeters(activeToken, feature, metersPerUnit);
              const inShutterRange = isGm || (Number.isFinite(distMeters) && distMeters <= WINDOW_TRAVERSE_MAX_RANGE_METERS + 1e-6);
              const resolved = win.climbable ? resolveWindowTraversal({
                scene: activeScene,
                token: activeToken,
                feature,
                mapPackage: api.mapPackage,
                source: { role: isGm ? 'gm' : 'player' },
                maxRangeMeters: WINDOW_TRAVERSE_MAX_RANGE_METERS,
              }) : { valid: false };
              if (!resolved.valid && !inShutterRange) continue;

              const offsetY = resolveOffsetPx(win.center, activeFloorId);
              const latlng = worldToLatLng(win.center, api.mapPackage.height);
              const groupParts = [];
              if (resolved.valid) {
                const label = resolved.direction === 'exit' ? '翻窗退出' : '翻窗进入';
                groupParts.push(`<button type="button" class="rpgmap-portal-marker kind-window" data-window-traverse-id="${escapeHtml(win.id)}" data-window-direction="${escapeHtml(resolved.direction)}" title="${escapeHtml(win.name)}"><span aria-hidden="true">🪟</span><span>${escapeHtml(label)}</span></button>`);
              }
              if (inShutterRange && !win.destroyed) {
                const nextShuttered = !win.shuttered;
                const shutterLabel = win.shuttered ? '开窗板' : '关窗板';
                groupParts.push(`<button type="button" class="rpgmap-portal-marker kind-shutter" data-window-shutter-id="${escapeHtml(win.id)}" data-window-shutter-next="${nextShuttered}" title="${escapeHtml(win.name)} · ${shutterLabel}"><span aria-hidden="true">${win.shuttered ? '☀' : '▓'}</span><span>${shutterLabel}</span></button>`);
              }
              if (!groupParts.length) continue;

              const winIcon = L.divIcon({
                className: 'rpgmap-portal-icon-host',
                iconSize: [0, 0],
                html: `<span class="rpgmap-portal-anchor" aria-hidden="true"></span><div class="rpgmap-window-capsule-group" style="--portal-offset-y:${offsetY}px">${groupParts.join('')}</div>`,
              });
              const winMarker = L.marker(latlng, { pane: 'portalPane', interactive: true, icon: winIcon, keyboard: true });
              winMarker.on('click', async (event) => {
                L.DomEvent.stopPropagation(event);
                const rawTarget = event.originalEvent?.target;
                const shutterBtn = rawTarget?.closest?.('[data-window-shutter-id]');
                if (shutterBtn) {
                  const nextShuttered = shutterBtn.dataset.windowShutterNext === 'true';
                  try {
                    await api.world.performOperations([{
                      type: 'scene.window.shutter',
                      payload: { sceneId: activeScene.id, featureId: win.id, tokenId: activeToken.id, shuttered: nextShuttered },
                    }], { source: 'window:shutter' });
                    api.showToast?.(nextShuttered ? '已关闭窗板（遮挡透光与视野）' : '已打开窗板（恢复透光与视野）', 'success');
                  } catch (err) {
                    api.showToast?.(err?.message || '无法操作窗板', 'error');
                  }
                  return;
                }
                const traverseBtn = rawTarget?.closest?.('[data-window-traverse-id]');
                if (traverseBtn && resolved.valid) {
                  const label = resolved.direction === 'exit' ? '翻窗退出' : '翻窗进入';
                  try {
                    await api.world.performOperations([{
                      type: 'window.traverse',
                      payload: { sceneId: activeScene.id, featureId: win.id, tokenId: activeToken.id },
                    }], { source: 'window:traverse' });
                    api.showToast?.(label === '翻窗退出' ? '已翻出窗外' : '已翻窗进入室内', 'success');
                  } catch (err) {
                    api.showToast?.(err?.message || '无法翻越该窗户', 'error');
                  }
                }
              });
              winMarker.addTo(layer);
            }

            const pit = resolvePitMove(activeToken, api.mapPackage, deriveSceneState(activeScene.sceneEvents || []));
            if (pit && (!activeFloorId || (activeToken.floorId || primaryFloorId(api.mapPackage)) === activeFloorId)) {
              const climb = pit.verticalAction === 'pit-climb';
              const label = climb ? '爬出深坑' : '跳入深坑';
              const depth = Number(pit.elevationMeters.toFixed(3));
              const latlng = worldToLatLng(climb ? activeToken : pit, api.mapPackage.height);
              const icon = L.divIcon({
                className: 'rpgmap-portal-icon-host',
                iconSize: [0, 0],
                html: `<button type="button" class="rpgmap-portal-marker kind-pit" style="--portal-offset-y:${climb ? 38 : 26}px" data-pit-action="${climb ? 'climb' : 'jump'}" title="${label}"><span aria-hidden="true">${climb ? '↑' : '⤓'}</span><span>${label}${climb ? '' : ' (' + depth + 'm)'}</span></button>`,
              });
              const marker = L.marker(latlng, { pane: 'portalPane', interactive: true, icon, keyboard: true });
              marker.on('click', async event => {
                L.DomEvent.stopPropagation(event);
                try {
                  await api.world.performOperations([{
                    type: 'token.move',
                    payload: { sceneId: activeScene.id, tokenId: activeToken.id, placement: 'map', movementMode: 'walk', ...pit },
                  }], { source: climb ? 'pit:climb-out' : 'pit:jump-in' });
                  api.showToast?.(`已${label}（高程 ${depth}m）`, 'success');
                } catch (err) {
                  api.showToast?.(err?.message || `无法${label}`, 'error');
                }
              });
              marker.addTo(layer);
            }
          }
        }
        renderPin();
      };

      render();
      const events = [
        'floor:change',
        'state:commit',
        'state:patch',
        'state:import',
        'scene:activate',
        'scene:content-change',
        'portal:used',
        'portal:template-pin-change',
        'multiplayer:status',
      ];
      const off = events.map((name) => api.on?.(name, render));
      off.push(api.selection?.subscribe?.(render));
      off.push(api.on?.('app:destroy', () => {
        off.forEach((fn) => fn?.());
        layer.clearLayers();
        api.map.removeLayer(layer);
        pinWrap.remove();
      }));
    },
  });
}
