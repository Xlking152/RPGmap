import L from 'leaflet';
import { attackAreaToPolygon, latLngToWorld, worldToLatLng } from '../engine/geometry.js';
import { readRuntimeState } from '../engine/state-access.js';
import { applyAreaHandleDrag, areaHandlePoints } from './area-handle-geometry.js';
import { stateWithAreaDraft } from './area-state.js';

const STYLE_ID = 'rpgmap-scene-area-handle-style';
const MAX_AREA_SCALE = 4;

const clone = structuredClone;

function installStyles(documentNode) {
  if (!documentNode?.head || documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpgmap-area-handle-marker { background:transparent !important; border:0 !important; }
    .rpgmap-area-handle {
      min-width:30px; height:22px; padding:0 6px; box-sizing:border-box;
      display:grid; place-items:center; border:2px solid rgba(255,255,255,.96);
      border-radius:11px; background:rgba(32,43,47,.92); color:#fff;
      font:600 11px/1 sans-serif; white-space:nowrap; cursor:grab;
      box-shadow:0 2px 7px rgba(0,0,0,.36); transform:translate(-50%,-50%);
      user-select:none;
    }
    .rpgmap-area-handle.secondary { background:rgba(23,109,118,.94); }
    .rpgmap-area-handle-marker.leaflet-drag-target .rpgmap-area-handle { cursor:grabbing; }
  `;
  documentNode.head.append(style);
}

function handleIcon(label, secondary = false) {
  const text = String(label || '●').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
  return L.divIcon({
    className: 'rpgmap-area-handle-marker',
    html: `<span class="rpgmap-area-handle${secondary ? ' secondary' : ''}">${text}</span>`,
    iconSize: [1, 1],
    iconAnchor: [0, 0],
  });
}

function resolvedOrigin(api, area) {
  if (area?.anchor?.type === 'marker') {
    const marker = (readRuntimeState(api).markers || []).find(item => String(item.id) === String(area.anchor.markerId));
    if (marker) return { x: Number(marker.x), y: Number(marker.y) };
  }
  if (area?.anchor?.type === 'token') {
    const token = api.tokens?.get?.(area.anchor.tokenId);
    if (token?.placement === 'map') return { x: Number(token.x), y: Number(token.y) };
    if (token?.placement === 'feature' && token.featureId) {
      const feature = (api.mapPackage?.features || []).find(item => String(item.id) === String(token.featureId));
      const anchor = feature?.center || feature?.entrance;
      if (Array.isArray(anchor)) return { x: Number(anchor[0]), y: Number(anchor[1]) };
    }
  }
  return { x: Number(area?.origin?.x) || 0, y: Number(area?.origin?.y) || 0 };
}

function resolvedArea(api, area) {
  return { ...clone(area), origin: resolvedOrigin(api, area) };
}

export function createSceneAreaHandleSystem() {
  return Object.freeze({
    register(api) {
      if (!api.sceneAreas?.getSelected || (!api.sceneAreas.update && !api.world?.performOperations && !api.commitState)) {
        throw new Error('Scene area handles require SceneAreaSystem');
      }
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      installStyles(documentNode);
      const handleLayer = L.layerGroup([], { pane: 'handlePane' }).addTo(api.map);
      let aoePane = api.map.getPane?.('aoePane');
      if (!aoePane) aoePane = api.map.createPane('aoePane');
      aoePane.style.zIndex = '390';
      const previewLayer = L.layerGroup([], { pane: 'aoePane' }).addTo(api.map);
      const handles = new Map();
      const off = [];
      let draft = null;
      let dragBase = null;
      let selectedAreaId = null;
      let dragging = false;
      let saving = false;
      let destroyed = false;
      let renderTimer = null;
      let draftPolygon = null;

      const maxSize = Math.max(Number(api.mapPackage.width) || 1, Number(api.mapPackage.height) || 1) * MAX_AREA_SCALE;

      function clearRenderTimer() {
        if (renderTimer) clearTimeout(renderTimer);
        renderTimer = null;
      }

      function resetPreview() {
        draftPolygon = null;
        previewLayer.clearLayers();
      }

      function drawPreview(area) {
        if (!area) return;
        let points;
        try { points = attackAreaToPolygon(area); }
        catch { resetPreview(); return; }
        const coords = points.map(([x, y]) => worldToLatLng({ x, y }, api.mapPackage.height));
        if (draftPolygon) return draftPolygon.setLatLngs?.(coords);
        draftPolygon = L.polygon(coords, {
          pane: 'aoePane',
          color: '#176d76',
          weight: 3,
          opacity: .98,
          fillColor: '#176d76',
          fillOpacity: .14,
          dashArray: '7 5',
          interactive: false,
          className: 'scene-area-drag-preview',
        }).addTo(previewLayer);
      }

      function setHandlePositions(area) {
        const descriptors = new Map(areaHandlePoints(area).map(item => [item.kind, item]));
        for (const [kind, marker] of handles) {
          const descriptor = descriptors.get(kind);
          if (!descriptor) continue;
          marker.setLatLng(worldToLatLng(descriptor.point, api.mapPackage.height));
        }
      }

      async function commitDraft() {
        if (!draft || !selectedAreaId) return false;
        if (typeof api.sceneAreas.update === 'function') {
          return api.sceneAreas.update(selectedAreaId, draft, {
            ...dragBase?.guards, source: 'scene-area:drag', reportError: false,
          });
        }
        const next = stateWithAreaDraft(dragBase?.state || api.getState(), selectedAreaId, draft);
        if (!next) return false;
        if (typeof api.world?.performOperations === 'function') {
          if (!dragBase?.guards?.sceneId) throw Object.assign(new Error('当前场景已切换，请重新操作'), { code: 'scene_content_conflict' });
          await api.world.performOperations([{ type: 'scene.content.replace', payload: {
            ...dragBase.guards, attackAreas: next.attackAreas,
          } }], { source: 'scene-area:drag', render: true });
        } else {
          // Legacy runtimes have no canonical Scene transaction port.
          const current = stateWithAreaDraft(api.getState(), selectedAreaId, draft);
          if (!current) return false;
          await Promise.resolve(api.commitState(current, { source: 'scene-area:drag', render: true }));
        }
        api.sceneAreas.select?.(selectedAreaId);
        return true;
      }

      function beginDrag(kind) {
        if (saving || destroyed || api.world?.isSceneTransitionPending?.()) return false;
        const selected = api.sceneAreas.getSelected();
        if (!selected) return false;
        const state = readRuntimeState(api);
        const world = state.preferences?.worldV2;
        const scene = world?.scenes?.find(item => String(item.id) === String(world.activeSceneId));
        const attackAreas = clone(scene?.attackAreas || state.attackAreas || []);
        const canonical = attackAreas.find(item => String(item.id) === String(selected.id));
        if (!canonical) return false;
        dragBase = { state: { ...state, attackAreas }, guards: {
          ...(scene ? { sceneId: scene.id, expectedActiveSceneId: scene.id } : {}),
          expectedAttackAreas: attackAreas,
        } };
        selectedAreaId = String(selected.id);
        draft = resolvedArea(api, canonical);
        if (kind === 'origin') draft.anchor = clone(canonical.anchor || { type: 'free', markerId: null });
        dragging = true;
        drawPreview(draft);
        api.setStatus?.('拖动范围控制点 · 松开后保存');
        return true;
      }

      function dragHandle(kind, marker) {
        if (!dragging || !draft) return;
        const point = latLngToWorld(marker.getLatLng(), api.mapPackage.height);
        draft = applyAreaHandleDrag(draft, kind, point, { maxSize });
        setHandlePositions(draft);
        drawPreview(draft);
      }

      async function endDrag(kind, marker) {
        if (!dragging || !draft) return;
        dragHandle(kind, marker);
        dragging = false;
        saving = true;
        api.setStatus?.('正在保存范围…');
        try {
          const committed = await commitDraft();
          if (committed) api.setStatus?.('范围已更新');
          else throw new Error('范围已不存在，请重新选择');
        } catch (error) {
          const message = `范围保存失败：${error.message || error}`;
          api.setStatus?.(message);
          api.showToast?.(message, 'error');
        } finally {
          saving = false;
          resetPreview();
          draft = null;
          dragBase = null;
          api.sceneAreas.render?.();
          render();
        }
      }

      function addHandle(descriptor) {
        const marker = L.marker(worldToLatLng(descriptor.point, api.mapPackage.height), {
          pane: 'handlePane',
          draggable: true,
          keyboard: true,
          icon: handleIcon(descriptor.label, descriptor.secondary),
          title: descriptor.title,
          riseOnHover: true,
        }).addTo(handleLayer);
        marker.on('dragstart', () => beginDrag(descriptor.kind));
        marker.on('drag', () => dragHandle(descriptor.kind, marker));
        marker.on('dragend', () => { void endDrag(descriptor.kind, marker); });
        handles.set(descriptor.kind, marker);
      }

      function render() {
        if (destroyed || dragging || saving) return;
        handleLayer.clearLayers();
        handles.clear();
        resetPreview();
        const selected = api.sceneAreas.getSelected();
        if (!selected || selected.visible === false) {
          selectedAreaId = null;
          return;
        }
        selectedAreaId = String(selected.id);
        const area = resolvedArea(api, selected);
        for (const descriptor of areaHandlePoints(area)) addHandle(descriptor);
      }

      function renderSoon() {
        clearRenderTimer();
        renderTimer = setTimeout(() => {
          renderTimer = null;
          render();
        }, 0);
      }

      mapElement.addEventListener('click', renderSoon, true);
      const panel = api.uiPanels?.get?.('areas');
      panel?.addEventListener('click', renderSoon, true);
      for (const name of ['state:commit', 'state:import', 'scene:activate', 'area:create']) {
        off.push(api.on?.(name, renderSoon));
      }
      for (const name of ['scene:switch-starting', 'scene:reset-starting']) {
        off.push(api.on?.(name, () => {
          clearRenderTimer(); dragging = false; draft = null; dragBase = null; selectedAreaId = null;
          handleLayer.clearLayers(); resetPreview(); handles.clear();
        }));
      }
      off.push(api.on?.('scene:content-change', event => {
        if (!event.detail?.types?.some(type => type === 'AttackArea' || type === 'Marker')) return;
        const activeSceneId = readRuntimeState(api)?.preferences?.worldV2?.activeSceneId;
        if (event.detail.sceneId != null && activeSceneId != null
          && String(event.detail.sceneId) !== String(activeSceneId)) return;
        renderSoon();
      }));
      for (const name of ['token:move', 'token:delete', 'marker:move', 'marker:delete']) {
        const kind = name.startsWith('token') ? 'token' : 'marker';
        off.push(api.on?.(name, event => {
          const selected = api.sceneAreas.getSelected();
          const targetId = String(event?.detail?.tokenId || event?.detail?.markerId || event?.detail?.id || '');
          if (targetId && selected?.anchor?.type === kind
            && String(selected.anchor?.[`${kind}Id`] || '') === targetId) renderSoon();
        }));
      }
      off.push(api.on?.('app:destroy', () => {
        destroyed = true;
        clearRenderTimer();
        mapElement.removeEventListener('click', renderSoon, true);
        panel?.removeEventListener('click', renderSoon, true);
        handleLayer.clearLayers();
        resetPreview();
        api.map.removeLayer?.(handleLayer);
        api.map.removeLayer?.(previewLayer);
        off.splice(0).forEach(dispose => dispose?.());
      }));

      api.sceneAreaHandles = Object.freeze({
        draggable: true,
        render,
        get selectedAreaId() { return selectedAreaId; },
      });
      render();
    },
  });
}
