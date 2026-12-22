import L from 'leaflet';
import { validateDoorInteraction } from '../interaction/door-authority.js';
import { effectiveFeatureOpen } from '../world/feature-states.js';
import { worldToLatLng } from '../engine/geometry.js';
import { readRuntimeState } from '../engine/state-access.js';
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
    .rpgmap-portal-icon-host { background:transparent; border:0; overflow:visible; }
    .rpgmap-portal-anchor {
      position:absolute; left:-4px; top:-4px; width:8px; height:8px;
      border-radius:50%; background:#65d3c1; border:1px solid #102f33;
      box-shadow:0 0 0 2px #e3faf4b0; pointer-events:none;
    }
    .rpgmap-portal-marker,.rpgmap-window-capsule-group {
      position:absolute; left:0; top:0; transform:translate(-50%,var(--portal-offset-y,24px));
      display:inline-flex; align-items:center; white-space:nowrap;
      border:1px solid #abd4cf99; border-radius:8px;
      background:#152d34f5; box-shadow:0 2px 8px #06191f50;
    }
    .rpgmap-portal-marker {
      gap:6px; padding:6px 10px; color:#f5faf9; cursor:pointer;
      font:600 12px/1.2 "Microsoft YaHei",system-ui,sans-serif;
      transition:background 120ms; user-select:none;
    }
    .rpgmap-portal-marker span:first-child { color:#94e2cf; font:700 14px/1 system-ui; }
    .rpgmap-portal-marker.kind-breach,.rpgmap-portal-marker.kind-pit { background:#6c341c; border-color:#edb276; }
    .rpgmap-portal-marker.is-locked { opacity:.75; cursor:not-allowed; }
    .rpgmap-window-capsule-group .rpgmap-portal-marker {
      position:relative; transform:none; border:0; background:transparent; box-shadow:none;
    }
    .rpgmap-window-capsule-group .rpgmap-portal-marker + button { border-left:1px solid #ffffff45; }
    .rpgmap-portal-icon-host button:is(:hover,:focus-visible) { background:#176b63; color:white; }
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
  if (portal.kind === 'scene') return portal.isReturnPortal ? '↩' : '↪';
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

      const render = () => {
        layer.clearLayers();
        const activeFloorId = api.floors?.getActiveFloorId?.() || null;
        const world = readRuntimeState(api).preferences?.worldV2;
        const activeScene = world?.scenes?.find(s => s.id === world.activeSceneId);
        const tokens = activeScene?.tokens || [];
        const isGm = isGmViewer();
        const available = tokens.filter(t => t?.placement === 'map'
          && (!activeFloorId || (t.floorId || primaryFloorId(api.mapPackage)) === activeFloorId));
        const canUse = t => isGm || api.multiplayer?.canControlToken?.(t.id);
        const selectedIds = api.selection?.getSelectedTokenIds?.() || [];
        const sourceId = api.vision?.getSource?.();
        const activeToken = available.find(t => selectedIds.includes(t.id) && canUse(t))
          || available.find(t => t.id === sourceId && canUse(t)) || available.find(canUse);
        // Keep both the actor and visible targets free for selection. Prefer
        // the nearest unoccupied slot on either side before stacking labels.
        let occupied;
        const size = api.map.getSize();
        const offsetFor = (latlng, width) => {
          const point = api.map.latLngToContainerPoint(latlng);
          if (point.x < 0 || point.y < 0 || point.x > size.x || point.y > size.y) return '';
          occupied ??= available.filter(t => !t.hidden).map(t => ({
            ...api.map.latLngToContainerPoint(worldToLatLng(t, api.mapPackage.height)), halfWidth: 32, halfHeight: 48,
          }));
          const halfWidth = width / 2, side = halfWidth + 40;
          for (let row = 0; row < 12; row++) {
            for (const [dx, dy] of [[0,38], [-side,0], [side,0], [0,-38]]) {
              const x = Math.max(halfWidth, Math.min(size.x - halfWidth, point.x + dx));
              const y = point.y + dy + (dy > 0 ? 1 : -1) * row * 34;
              if (y < 16 || y > size.y - 16) continue;
              if (occupied.some(b => Math.abs(x - b.x) < halfWidth + b.halfWidth
                && Math.abs(y - b.y) < 17 + b.halfHeight)) continue;
              occupied.push({ x, y, halfWidth, halfHeight: 17 });
              return `left:${x - point.x}px;--portal-offset-y:${y - 14 - point.y}px`;
            }
          }
          return '';
        };
        for (const portal of api.portals.list(activeFloorId)) {
          const label = (!isGm && portal.kind === 'scene' ? '申请 · ' : '') + portalDisplayLabel(portal);
          const cls = portalVisualClass(portal);
          const symbol = portalSymbol(portal);
          const latlng = worldToLatLng({ x: Number(portal.x), y: Number(portal.y) }, api.mapPackage.height);
          const style = offsetFor(latlng, label.length * 13 + 48);
          const icon = L.divIcon({
            className: 'rpgmap-portal-icon-host',
            iconSize: [0, 0],
            html: `<span class="rpgmap-portal-anchor ${cls}" aria-hidden="true"></span><button type="button" class="rpgmap-portal-marker ${cls}" style="${style}" data-portal-id="${escapeHtml(portal.id)}" data-portal-kind="${escapeHtml(portal.kind)}"${portal.reason ? ` data-portal-reason="${escapeHtml(portal.reason)}"` : ''} title="${escapeHtml(label)}"><span aria-hidden="true">${symbol}</span><span>${escapeHtml(label)}</span></button>`,
          });
          const marker = L.marker(latlng, { pane: 'portalPane', interactive: true, icon, keyboard: true });
          marker.on('click', async (event) => {
            L.DomEvent.stopPropagation(event);
            try {
              const res = await api.portals.use(portal.id);
              if (res.pending) return;
              if (res.kind === 'floor' && res.reason === 'slab-breach' && Number.isFinite(res.fallHeightMeters)) {
                api.showToast?.(`跳落至 ${res.targetFloorId}（坠落 ${Number(res.fallHeightMeters.toFixed(1))}m）`, 'success');
              } else if (res.kind === 'floor') {
                api.showToast?.(`已切换至 ${label}`, 'success');
              } else if (res.templateInstance?.recycled) {
                api.showToast?.('已返回原场景（干净室内实例已自动回收）', 'success');
              } else if (res.templateInstance?.created) {
                api.showToast?.(`已进入「${label}」（独立房间）`, 'success');
              }
            } catch (err) {
              api.showToast?.(err?.message || '无法使用该传送门', 'error');
            }
          });
          marker.addTo(layer);
        }
        if (activeScene && Array.isArray(api.mapPackage?.features)) {
          if (activeToken) {
            const metersPerUnit = Math.max(1e-6, Number(api.mapPackage?.metersPerUnit) || 1);
            for (const feature of api.mapPackage.features) {
              if (!feature.capabilities?.openable && !feature.capabilities?.actions?.open) continue;
              if (feature.floorId && feature.floorId !== activeFloorId) continue;
              const action = effectiveFeatureOpen(activeScene.featureStates?.[feature.id], feature) ? 'close' : 'open';
              const door = validateDoorInteraction({ scene: activeScene, token: activeToken, feature,
                mapPackage: api.mapPackage, action, source: { role:'player' } });
              if (!door.valid) continue;
              const latlng = worldToLatLng(door.target, api.mapPackage.height);
              const icon = L.divIcon({ className:'rpgmap-portal-icon-host', iconSize:[0,0],
                html: `<button type="button" class="rpgmap-portal-marker" data-door-id="${escapeHtml(feature.id)}" style="${offsetFor(latlng,82)}" title="${escapeHtml(feature.name)}"><span aria-hidden="true">↪</span><span>${action === 'open' ? '开门' : '关门'}</span></button>` });
              L.marker(latlng, { pane:'portalPane', icon }).on('click', async event => {
                L.DomEvent.stopPropagation(event);
                try {
                  await api.world.performOperations([{ type:'scene.door.use', payload:{
                    sceneId: activeScene.id, featureId:feature.id, tokenId:activeToken.id, action,
                  } }], { source:'door:use' });
                } catch (error) { api.showToast?.(error.message, 'error'); }
              }).addTo(layer);
            }
            const windows = listSceneWindows(activeScene, api.mapPackage);
            for (const win of windows) {
              if (!win.center) continue;
              if ((activeToken.floorId || primaryFloorId(api.mapPackage)) !== win.floorId) continue;
              if (activeFloorId && win.floorId && String(win.floorId) !== String(activeFloorId)) continue;
              const feature = api.mapPackage.features.find(f => String(f?.id) === win.id);
              if (!feature) continue;
              const distMeters = distanceTokenToWindowMeters(activeToken, feature, metersPerUnit);
              if (!Number.isFinite(distMeters) || distMeters > WINDOW_TRAVERSE_MAX_RANGE_METERS + 1e-6) continue;
              const resolved = win.climbable ? resolveWindowTraversal({
                scene: activeScene,
                token: activeToken,
                feature,
                mapPackage: api.mapPackage,
                source: { role: isGm ? 'gm' : 'player' },
                maxRangeMeters: WINDOW_TRAVERSE_MAX_RANGE_METERS,
              }) : { valid: false };
              if (!resolved.valid && win.destroyed) continue;

              const latlng = worldToLatLng(win.center, api.mapPackage.height);
              const style = offsetFor(latlng, 186);
              const groupParts = [];
              if (resolved.valid) {
                const label = resolved.direction === 'exit' ? '翻窗退出' : resolved.direction === 'enter' ? '翻窗进入' : '翻窗';
                groupParts.push(`<button type="button" class="rpgmap-portal-marker kind-window" data-window-traverse-id="${escapeHtml(win.id)}" data-window-direction="${escapeHtml(resolved.direction)}" title="${escapeHtml(win.name)}"><span aria-hidden="true">⇄</span><span>${escapeHtml(label)}</span></button>`);
              }
              if (!win.destroyed) {
                const nextShuttered = !win.shuttered;
                const shutterLabel = win.shuttered ? '开窗板' : '关窗板';
                groupParts.push(`<button type="button" class="rpgmap-portal-marker kind-shutter" data-window-shutter-id="${escapeHtml(win.id)}" data-window-shutter-next="${nextShuttered}" title="${escapeHtml(win.name)} · ${shutterLabel}"><span aria-hidden="true">${win.shuttered ? '☼' : '▥'}</span><span>${shutterLabel}</span></button>`);
              }
              if (!groupParts.length) continue;

              const winIcon = L.divIcon({
                className: 'rpgmap-portal-icon-host',
                iconSize: [0, 0],
                html: `<span class="rpgmap-portal-anchor" aria-hidden="true"></span><div class="rpgmap-window-capsule-group" style="${style}">${groupParts.join('')}</div>`,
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
                  try {
                    await api.world.performOperations([{
                      type: 'window.traverse',
                      payload: { sceneId: activeScene.id, featureId: win.id, tokenId: activeToken.id },
                    }], { source: 'window:traverse' });
                    api.showToast?.('已翻窗', 'success');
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
                html: `<button type="button" class="rpgmap-portal-marker kind-pit" style="${offsetFor(latlng,132)}" data-pit-action="${climb ? 'climb' : 'jump'}" title="${label}"><span aria-hidden="true">${climb ? '↑' : '⤓'}</span><span>${label}${climb ? '' : ' (' + depth + 'm)'}</span></button>`,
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
      api.map.on('moveend resize', render);
      off.push(api.on?.('app:destroy', () => {
        off.forEach((fn) => fn?.());
        layer.clearLayers();
        api.map.off('moveend resize', render);
        api.map.removeLayer(layer);
        pinWrap.remove();
      }));
    },
  });
}
