import { floorPassage, passageLabels } from '../movement/floor-passage.js';
import {unsupportedOpenings} from '../engine/opening-support.js';
import L from 'leaflet';
import { guardMapPress } from '../interaction/action-press.js';
import { openingIcon } from '../interaction/opening-art.js';
import { isDoorOpenable, doorControl } from '../interaction/door-authority.js';
import { worldToLatLng } from '../engine/geometry.js';
import { readRuntimeState } from '../engine/state-access.js';
import { isMapGm, mapActionGate } from '../interaction/map-action.js';
import { featureForOcclusionDoor } from '../world/occlusion-config.js';
import { isFeatureWindow, resolveSceneAmbientMode } from '../vision/lighting-model.js';
import { isPointVisibleInFvttLighting } from '../vision/lighting-composer.js';
import { sceneVisionContext } from '../vision/context.js';
import { windowControl } from '../interaction/window-authority.js';
import { deriveVisionOccluders } from '../spatial/kernel.js';
import { deriveSceneState } from '../engine/state.js';
import { primaryFloorId } from '../engine/floors.js';
import { resolvePitMove } from '../movement/pit.js';

function escapeHtml(text) {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function titleAttr(text) {
  const label = escapeHtml(text);
  return `title="${label}" aria-label="${label}"`;
}

function symbol(path) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
}

const jumpIcon = symbol('M4 20h16M12 3v13m-5-5 5 5 5-5');
const climbIcon = symbol('M9 21V3m10 18V3M9 7h10M9 12h10M9 17h10M5 16V5m-3 3 3-3 3 3');
const passIcon = reverse => symbol(reverse ? 'M12 4h8v16h-8M3 12h13M8 7l-5 5 5 5' : 'M12 4H4v16h8M21 12H8m8-5 5 5-5 5');

function button(attrs, hint, icon, disabled = false) {
  return `<button type="button" class="rpgmap-portal-marker" ${attrs} ${titleAttr(hint)}${disabled ? ' aria-disabled="true"' : ''}>${icon}</button>`;
}

function menu(attrs, hint, icon, actions) {
  return `<details class="rpgmap-window-capsule-group" ${attrs}><summary ${titleAttr(hint)}>${icon}</summary><span class="window-actions">${actions}</span></details>`;
}

function jumpMenu(attrs, hint, height) {
  return menu(attrs, hint, jumpIcon, button('data-confirm-jump', hint, `确认跳下 ${height} m`));
}

export function createPortalControlsSystem() {
  return Object.freeze({
    register(api) {
      if (!api?.map || !api?.portals) return;
      const doc = api.map.getContainer().ownerDocument || document;

      let pane = api.map.getPane('portalPane');
      if (!pane) {
        pane = api.map.createPane('portalPane');
        pane.style.zIndex = '645';
      }
      guardMapPress(pane);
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

      const isGmViewer = () => isMapGm(api);
      const run = mapActionGate(api);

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
        if (!isGmViewer()) return;
        try {
          const next = !(api.portals.isPinned?.() === true);
          await api.portals.setPinned(next);
          api.showToast?.(next ? '已钉选此室内实例，离开后将永久保留' : '已取消钉选，干净离开后将自动回收', 'success');
          renderPin();
        } catch (err) {
          api.showToast?.(err?.message || '操作失败', 'error');
        }
      };

      let clearPreview;
      const dismissWindows = event => {
        for (const entry of pane.querySelectorAll('.rpgmap-window-capsule-group[open]')) {
          if (event.type === 'keydown') {
            if (event.key !== 'Escape' || !entry.contains(event.target)) continue;
            event.preventDefault();
            event.stopPropagation();
            entry.querySelector('summary')?.focus();
          } else if (entry.contains(event.target)) continue;
          entry.open = false;
          clearPreview?.();
        }
      };
      doc.addEventListener('pointerdown', dismissWindows, true);
      doc.addEventListener('focusin', dismissWindows, true);
      doc.addEventListener('keydown', dismissWindows, true);

      let layout, sourcePass;
      const refreshLayout = () => layout?.();
      const render = (event, selectedPrimaryId) => {
        const previous = sourcePass;
        sourcePass = null;
        const activeFloorId = api.floors?.getActiveFloorId?.() || null;
        const world = readRuntimeState(api).preferences?.worldV2;
        const activeScene = world?.scenes?.find(s => s.id === world.activeSceneId);
        const tokens = activeScene?.tokens || [];
        const isGm = isGmViewer();
        const canUse = t => isGm || api.multiplayer?.canControlToken?.(t.id);
        const available = tokens.filter(t => t?.placement === 'map'
          && (!activeFloorId || (t.floorId || primaryFloorId(api.mapPackage)) === activeFloorId));
        const selectedIds = api.selection?.getSelectedTokenIds?.() || [];
        const sourceId = api.vision?.getSource?.();
        const tokenControls = !isGm || Boolean(sourceId);
        const activeToken = available.find(t => (sourceId ? t.id === sourceId : selectedIds.includes(t.id)) && canUse(t));
        const map = api.mapPackage;
        const eye = sourceId && activeToken && api.vision?.getVisibleRegion?.();
        const range = eye?.preciseRangeMeters ?? eye?.rangeMeters ?? Infinity;
        // Local selection synchronously sets the eye before its own notification.
        // Pair only those two calls, after rechecking control and current vision.
        const sourceChanged = event?.type === 'vision:source-change';
        const revision = sourceId && activeToken && (sourceChanged || (previous && selectedPrimaryId === sourceId))
          ? api.getStateRevision?.() : null;
        const pass = Number.isSafeInteger(revision) && [revision,map,activeScene,activeFloorId,isGm,sourceId,activeToken,eye?.tokenId,range];
        if (pass && previous && !sourceChanged && pass.every((v,i) => v === previous[i])) return;
        layout = null;
        clearPreview = null;
        layer.clearLayers();
        if(['action-aim','aoe'].includes(api.getTool?.())){
          api.featureControls?.useTokenControls?.(true,new Map());
          return;
        }
        const drawn = new Map();
        for (const shape of [...(map.occlusionShapes || []), ...(activeScene?.occlusionShapes || [])]) {
          if (shape.kind !== 'door') continue;
          const id = String(shape.featureId || shape.id);
          const door = featureForOcclusionDoor(map, activeScene, id);
          if (door) drawn.set(id, door);
        }
        api.featureControls?.useTokenControls?.(tokenControls, drawn);
        renderPin();
        if (!activeScene || (tokenControls && !activeToken)) return;
        if (range <= 0 || (eye?.tokenId && eye.tokenId !== activeToken?.id)) return;
        const scale = Math.max(1e-6, Number(map.metersPerUnit) || 1);
        const latLng = p => worldToLatLng(p, map.height);
        const ok = f => f.presentation?.control !== false && f.presentation?.control?.enabled !== false;
        const distance = p => Math.hypot(p.x - activeToken.x, p.y - activeToken.y) * scale;
        const sceneId = activeScene.id;
        const tokenId = activeToken?.id;
        let spatial;
        const inSight = p => !tokenControls || (distance(p) <= range && isPointVisibleInFvttLighting({
          ...(spatial ??= sceneVisionContext(map, activeScene, null, { floorId:activeFloorId, world })),
          observer:activeToken, target:{ ...p, floorId:activeToken.floorId, elevationMeters:activeToken.elevationMeters },
          ambientMode:resolveSceneAmbientMode(activeScene), metersPerUnit:scale,
        }));
        const operate = (type, payload, source) => api.world.performOperations([{ type, payload: { sceneId, ...payload } }], { source });
        // Keep both the actor and visible targets free for selection. Prefer
        // the nearest unoccupied slot on either side before stacking labels.
        let occupied, size;
        const offsetFor = (point, expandable) => {
          if (point.x < 0 || point.y < 0 || point.x > size.x || point.y > size.y) return '';
          occupied ??= available.filter(t => !t.hidden).map(t => ({
            ...api.map.latLngToContainerPoint(worldToLatLng(t, api.mapPackage.height)), halfWidth: 32, halfHeight: 48,
          }));
          // Reserve space for a window's choices or fall confirmation too.
          const halfWidth = expandable ? 64 : 16, side = halfWidth + 40;
          for (let row = 0; row < 12; row++) {
            for (const [dx, dy] of [[0,38], [-side,0], [side,0], [0,-38]]) {
              const x = Math.max(halfWidth, Math.min(size.x - halfWidth, point.x + dx));
              const y = point.y + dy + (dy > 0 ? 1 : -1) * row * 35;
              if (y < 16 || y > size.y - 16) continue;
              const below=y > size.y - 62 ? -36 : 34;
              const cy=expandable ? y+below/2 : y, halfHeight=expandable ? 36 : 17;
              if (occupied.some(b => Math.abs(x - b.x) < halfWidth + b.halfWidth
                && Math.abs(cy - b.y) < halfHeight + b.halfHeight)) continue;
              occupied.push({ x, y:cy, halfWidth, halfHeight });
              return `left:${x - point.x}px;--portal-offset-y:${y - 16 - point.y}px;--inset:${Math.max(68 - x, Math.min(0, size.x - 68 - x))}px;--below:${below}px`;
            }
          }
          return '';
        };
        // Panning does not change permissions, actions or door state. Keep
        // Leaflet's markers, including an open menu, while their anchors stay
        // on screen. World and viewer changes rebuild the authorized list.
        const anchors = [];
        layout = () => {
          size = api.map.getSize();
          occupied = null;
          for (const row of anchors) {
            const p = api.map.latLngToContainerPoint(row.lat);
            if (p.x < -72 || p.y < -72 || p.x > size.x + 72 || p.y > size.y + 72) {
              if (row.node) {
                if (row.landing) clearPreview?.();
                layer.removeLayer(row.marker);
                row.node = row.marker = null;
              }
              continue;
            }
            const style = offsetFor(p, row.landing);
            if (!row.node) mount(row, style);
            else if (row.style !== style) row.node.lastElementChild.setAttribute('style', style);
            row.style = style;
          }
        };
        function mark(key, at, content, execute, landing, via) {
          anchors.push({key, lat:latLng(at), content, execute, landing, via});
        }
        function mount(row, style) {
          const {key, lat, content, execute, landing, via} = row;
          const node = row.node = doc.createElement('div');
          node.innerHTML = `<span class="rpgmap-portal-anchor" aria-hidden="true"></span>` + content(`style="${style}"`);
          // Keep the native button/summary as the sole keyboard target. Stop
          // Leaflet marker clicks, map dragging and the underlying token click.
          node.onpointerdown = node.onmousedown = node.ontouchstart = e => e.stopPropagation();
          node.ondblclick = node.oncontextmenu = e => {
            e.preventDefault();
            e.stopPropagation();
          };
          node.onkeydown = e => {
            if (e.key === 'Escape') clearPreview?.();
            if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
            e.stopPropagation();
          };
          node.onclick = e => {
            e.stopPropagation();
            const btn = e.target.closest('button');
            if (!btn || btn.closest('details')?.open === false || btn.hasAttribute('aria-disabled') || !node.isConnected || isGmViewer() !== isGm
              || (activeToken && !canUse(activeToken)) || e.detail > 1) return;
            void run(key, () => execute(btn.dataset));
          };
          const icon = L.divIcon({ className: 'rpgmap-portal-icon-host', iconSize: [0,0], html: node });
          row.marker = L.marker(lat, { pane:'portalPane', keyboard:false, icon }).addTo(layer);
          if (!landing) return;
          let preview;
          const end = latLng(landing);
          node.onpointerenter = node.onfocusin = () => {
            if (preview || !node.isConnected) return;
            clearPreview?.();
            const opts = { pane:'portalPane', interactive:false, color:'#ffbe53', weight:2 };
            const points = via ? [latLng(activeToken),latLng(via),end] : [latLng(activeToken),end];
            preview = L.layerGroup([L.polyline(points, { ...opts, dashArray:'4 4' }),
              L.circleMarker(end, { ...opts, radius:8 }),
              ...(via ? [L.circleMarker(points[1], { ...opts, radius:3 })] : [])]).addTo(layer);
            clearPreview = () => {
              layer.removeLayer(preview);
              preview = clearPreview = null;
            };
          };
          node.onpointerleave = node.onfocusout = e => {
            if (preview && node.isConnected && !node.contains(e.relatedTarget)) clearPreview?.();
          };
        }

        const features = new Map((map.features || []).map(f => [String(f.id), f]));
        for (const portal of api.portals.list(activeFloorId)) {
          if (portal.stair || portal.chimney || !activeToken || distance(portal) > portal.radiusMeters + 1e-6) continue;
          const hidden = p => p?.hidden || p?.visibility?.mode === 'gm';
          if (tokenControls && (hidden(portal) || hidden(features.get(portal.doorId)) || !inSight(portal))) continue;
          const breach = portal.reason === 'slab-breach';
          const height = Number(Number(portal.fallHeightMeters || 0).toFixed(1));
          const label = breach ? `跳下楼板破口 · 坠落 ${height} m` : portal.label || portal.name || portal.id;
          const hint = (!isGm && portal.kind === 'scene' ? '申请 · ' : '') + label + ` · ${distance(portal).toFixed(1)} m`
            + (portal.locked ? ' · ' + (portal.lockReason || '已锁定') : '');
          mark('portal:' + portal.id, portal, style => {
            const attrs = `${style} data-portal-id="${escapeHtml(portal.id)}" data-portal-kind="${escapeHtml(portal.kind)}"`;
            if (portal.locked) return button(attrs, hint, openingIcon('door', 'locked'), true);
            if (breach) return jumpMenu(attrs + ' data-portal-reason="slab-breach"', hint, height);
            return button(attrs, hint, portal.kind === 'scene' ? passIcon(portal.isReturnPortal)
              : portal.derivedReverse ? jumpIcon : climbIcon);
          }, async () => {
            const res = await api.portals.use(portal.id, { tokenIds: sourceId ? [tokenId] : selectedIds });
            if (res.pending) return;
            if (res.kind === 'floor') {
              api.showToast?.(breach ? `跳落至 ${res.targetFloorId}（坠落 ${height}m）` : `已切换至 ${label}`, 'success');
            } else if (res.templateInstance?.recycled) {
              api.showToast?.('已返回原场景（干净室内实例已自动回收）', 'success');
            } else if (res.templateInstance?.created) {
              api.showToast?.(`已进入「${label}」（独立房间）`, 'success');
            }
          }, breach && { x:portal.targetX ?? portal.x, y:portal.targetY ?? portal.y });
        }

        // One synchronous pass, never a cache of permissions across events.
        // Recreate the geometry even for in-place changes to editable inputs.
        const derived = deriveSceneState(activeScene.sceneEvents || []);
        const sight = new Map();
        const view = {
          scene:activeScene, mapPackage:map, token:activeToken, range, derived,
          missing:unsupportedOpenings(map,derived),
          destroyed:new Set(derived.destroyedObjectIds.map(String)),
          source:{ role:tokenControls ? 'player' : 'gm' },
          occluders(floorId) {
            if (!sight.has(floorId)) sight.set(floorId, deriveVisionOccluders(map, activeScene, derived, { floorId }));
            return sight.get(floorId);
          },
        };
        const doors = drawn.size ? new Map([...features, ...drawn]) : features;
        let visible;
        const covered = feature => !tokenControls && feature.interiorZoneId &&
          !(visible ??= api.floors?.getState?.().hiddenZoneIds)?.has(feature.interiorZoneId);
        for (const [id, feature] of doors) {
          if (!isDoorOpenable(feature) || isFeatureWindow(feature) || !ok(feature) || covered(feature)) continue;
          if (!tokenControls && !drawn.has(id) && api.featureControls?.hasControl?.(id)) continue;
          if (activeFloorId && (feature.floorId || primaryFloorId(map)) !== activeFloorId) continue;
          const door = doorControl(view, feature);
          if (!door) continue;
          const { action, locked } = door;
          const state = locked ? 'locked' : action === 'close' ? 'open' : 'closed';
          const hint = `${feature.name || id} · ${locked ? '已上锁' : action === 'open' ? '门已关，点击开门' : '门已开，点击关门'}`
            + (tokenControls ? ` · ${door.distanceMeters.toFixed(1)} m` : '');
          mark(id, door.target, style => button(`${style} data-door-id="${escapeHtml(id)}" data-opening-state="${state}"`,
            hint, openingIcon('door', state), locked), () => operate('scene.door.use',
            { featureId:id, tokenId:tokenControls ? tokenId : null, action }, drawn.has(id) ? 'occlusion:door' : 'door:use'));
        }

        for (const feature of features.values()) {
          if (!isFeatureWindow(feature) || !ok(feature) || covered(feature)) continue;
          if (activeFloorId && (feature.floorId || primaryFloorId(map)) !== activeFloorId) continue;
          const control = windowControl(view, feature);
          if (!control) continue;
          const { win, nearby, dist, resolved } = control;
          const state = win.destroyed ? 'broken' : win.shuttered ? 'closed' : 'open';
          const hint = win.name + (nearby ? ` · ${activeToken.name || '当前棋子'} · ${dist.toFixed(1)} m` : '')
            + (win.destroyed ? ' · 破窗' : win.shuttered ? ' · 窗已关' : ' · 窗已开');
          const id = escapeHtml(win.id);
          mark(win.id, win.center, style => {
            const attrs = `${style} data-window-id="${id}" data-opening-state="${state}"`;
            const glyph = openingIcon('window', state);
            const shutter = `data-window-shutter-id="${id}" data-window-shutter-next="${!win.shuttered}"`;
            if (!resolved?.valid) return button(`${attrs} ${shutter}`, hint + (win.shuttered ? ' · 开窗板' : ' · 关窗板')
              + (resolved && !win.shuttered ? ' · ' + resolved.reason : ''), glyph);
            const exit = resolved.direction === 'exit';
            const traverse = button(`${win.destroyed ? attrs : ''} data-window-traverse-id="${id}" data-window-direction="${resolved.direction}"`,
              hint + (exit ? ' · 翻窗退出' : resolved.direction === 'enter' ? ' · 翻窗进入' : ' · 翻窗'), passIcon(exit));
            return win.destroyed ? traverse : menu(attrs, hint + ' · 翻窗或关闭',
              glyph, traverse + button(shutter, hint + ' · 关窗板', openingIcon('window','closed')));
          }, async data => {
            if (data.windowShutterId) {
              await operate('scene.window.shutter', { featureId:win.id, ...(nearby ? { tokenId } : {}), shuttered:!win.shuttered }, 'window:shutter');
              api.showToast?.(win.shuttered ? '已打开窗板（恢复透光与视野）' : '已关闭窗板（遮挡透光与视野）', 'success');
            } else if (resolved?.valid && data.windowTraverseId) {
              await operate('window.traverse', { featureId:win.id, tokenId }, 'window:traverse');
              api.showToast?.('已翻窗', 'success');
            }
          }, resolved?.to, win.center);
        }

        if (activeToken) for (const portal of map.portals || []) {
          if (!portal.stair && !portal.chimney || portal.hidden || portal.visibility?.mode==='gm') continue;
          const link=floorPassage(activeToken,map,activeScene,derived,portal);
          if (!link || !inSight(link.entry)) continue;
          const {entry,landing,action,reason}=link;
          const label=passageLabels.get(action);
          const hint=reason ? label+' · '+reason : label;
          const icon=portal.chimney ? passIcon(action==='chimney-out') : action==='stairs-up' ? climbIcon : jumpIcon;
          mark('passage:'+portal.id,entry,style=>button(style+' data-passage="'+action+'"',hint,icon),async ()=>{
            if (!landing) return api.showToast?.(hint,'warning');
            await operate('token.move',{tokenId,placement:'map',movementMode:'walk',passageId:portal.id,
              verticalAction:action,x:landing.x,y:landing.y,elevationMeters:landing.elevationMeters},action);
            api.showToast?.('已'+label,'success');
          },landing,entry);
        }
        let rim,blockedPit;
        const pit = activeToken && resolvePitMove(activeToken, map, derived, (point,reason) => { rim=point;blockedPit=reason; },activeScene);
        if (blockedPit && inSight(rim)) mark('pit:'+tokenId,rim,style=>button(style,blockedPit,climbIcon),
          ()=>api.showToast?.(blockedPit,'warning'));
        if (pit && (pit.verticalAction === 'pit-climb' || inSight(rim || pit))) {
          const climb = pit.verticalAction === 'pit-climb';
          const label = climb ? '爬出深坑' : '跳入深坑';
          const height = Number(Math.abs(pit.elevationMeters - (activeToken.elevationMeters || 0)).toFixed(3));
          const hint = `${label} · ${climb ? '攀爬' : '坠落'} ${height} m · 距离 ${distance(pit).toFixed(1)} m`;
          mark('pit:' + tokenId, climb ? activeToken : rim || activeToken, style => climb
            ? button(`${style} data-pit-action="climb"`, hint, climbIcon)
            : jumpMenu(`${style} data-pit-action="jump"`, hint, height), async () => {
            await operate('token.move', { tokenId, placement:'map', movementMode:'walk', ...pit }, climb ? 'pit:climb-out' : 'pit:jump-in');
            api.showToast?.(`已${label}（高程 ${pit.elevationMeters}m）`, 'success');
          }, pit, rim);
        }
        layout();
        if (pass && sourceChanged) {
          sourcePass = pass;
          queueMicrotask(() => { sourcePass = null; });
        }
      };

      render();
      const events = [
        'floor:change',
        'vision:source-change',
        'feature:state-change',
        'state:commit',
        'state:patch',
        'state:import',
        'scene:activate',
        'scene:content-change',
        'portal:used',
        'portal:template-pin-change',
        'multiplayer:status',
        'multiplayer:capabilities',
        'tool:change',
      ];
      const off = events.map((name) => api.on?.(name, render));
      off.push(api.selection?.subscribe?.(selection => render(null, selection?.primaryId)));
      api.map.on('move resize', refreshLayout);
      off.push(api.on?.('app:destroy', () => {
        off.forEach((fn) => fn?.());
        layer.clearLayers();
        api.map.off('move resize', refreshLayout);
        api.map.removeLayer(layer);
        doc.removeEventListener('pointerdown', dismissWindows, true);
        doc.removeEventListener('focusin', dismissWindows, true);
        doc.removeEventListener('keydown', dismissWindows, true);
        pinWrap.remove();
      }));
    },
  });
}
