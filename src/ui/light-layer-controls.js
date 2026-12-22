import { readRuntimeState } from '../engine/state-access.js';
import { latLngToWorld, worldToLatLng } from '../engine/geometry.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { feetToMeters, metersToFeet, normalizeDistanceUnit, resolveActiveDistanceUnit } from '../measurement/units.js';
import {
  DEFAULT_LIGHT_COLOR,
  canUserControlLight,
  formatLightPresetLabel,
  resolveLightRadiiMeters,
  resolveSceneDefaultMaxVisionMeters,
  resolveEffectiveSceneLights,
} from '../vision/lighting-model.js';

const STYLE_ID = 'rpgmap-light-layer-style';

function installStyles(doc) {
  if (!doc?.head || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    [data-light-layer-active="true"] .rpg-token-v2,
    [data-light-layer-active="true"] .leaflet-marker-icon,
    [data-light-layer-active="true"] [data-feature-id] { pointer-events: none !important; }
    .rpgmap-light-layer-markers { position:absolute; inset:0; z-index:545; pointer-events:none; }
    [data-light-layer-active="true"] .rpgmap-light-layer-markers { pointer-events:auto; cursor:crosshair; touch-action:none; }
    .rpgmap-light-token-dot {
      position:absolute; width:26px; height:26px; border-radius:50%; transform:translate(-50%,-50%);
      display:flex; align-items:center; justify-content:center; font-size:12px; font-weight:800;
      border:2px solid rgba(255,255,255,.75); box-shadow:0 2px 10px rgba(0,0,0,.45);
      cursor:pointer; user-select:none; pointer-events:auto; transition:transform 100ms,box-shadow 100ms;
    }
    .rpgmap-light-token-dot[data-state="lit"] { background:rgba(255,207,122,.72); color:#3a2400; border-color:#fff2cc; }
    .rpgmap-light-token-dot[data-state="extinguished"] { background:rgba(110,118,128,.62); color:#e2e8f0; border-color:#cbd5e1; }
    .rpgmap-light-token-dot[data-state="destroyed"] { background:rgba(120,32,32,.72); color:#ffb3b3; border-color:#ef4444; }
    .rpgmap-light-token-dot.selected { transform:translate(-50%,-50%) scale(1.2); box-shadow:0 0 0 3px #38bdf8, 0 4px 16px rgba(0,0,0,.55); }
    .rpgmap-light-token-dot .light-dot-tag {
      position:absolute; top:28px; left:50%; transform:translateX(-50%);
      background:rgba(15,23,32,.88); color:#f1f5f9; font-size:10px; padding:1px 5px;
      border-radius:4px; white-space:nowrap; pointer-events:none;
    }
    .rpgmap-light-marquee {
      position:absolute; border:1.5px dashed #38bdf8; background:rgba(56,189,248,.16);
      pointer-events:none; z-index:550;
    }
    .vision-text-command[data-vision-lights][aria-pressed=true] { background:var(--ui-accent); color:white; }
    .rpgmap-light-toolbar { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:8px; }
    .rpgmap-light-toolbar small { width:100%; color:var(--ui-muted); font-size:12px; }
    .rpgmap-light-toolbar :is(button,select,input) { min-height:30px; border:1px solid var(--ui-line); padding:4px 6px; color:inherit; background:var(--ui-surface); border-radius:4px; font-size:12px; }
    .rpgmap-light-toolbar input { max-width:64px; }
    .rpgmap-light-toolbar button:not(:disabled):hover { border-color:var(--ui-accent); }
    .rpgmap-light-toolbar button[aria-pressed=true] { background:var(--ui-accent); color:white; }
    .rpgmap-light-toolbar .danger { color:#ac3540; }
  `;
  doc.head.append(style);
}

function activeSceneFromApi(api) {
  const state = readRuntimeState(api);
  const world = state?.preferences?.worldV2 || api.world?.get?.() || {};
  return world.scenes?.find(s => String(s?.id) === String(world.activeSceneId)) || null;
}

function viewerIdentity(api) {
  const conn = readConnectionState(api) || {};
  const role = String(conn.session?.role || conn.role || 'gm').toLowerCase();
  const userId = String(conn.session?.userId || conn.userId || (role === 'gm' ? 'gm' : ''));
  const isGm = (!conn.connected && !conn.retainsServerState) || role === 'gm' || role === 'offline';
  return { role: isGm ? 'gm' : role, userId, isGm };
}

export function createLightLayerController(api) {
  const mapContainer = api.map.getContainer();
  const doc = mapContainer.ownerDocument || document;
  installStyles(doc);

  let active = false;
  let preset = 'normal'; // 'weak' | 'normal' | 'strong' | 'custom'
  let fixtureAssetId = ''; // '' = invisible pure light; otherwise fixture asset ID
  let customBrightCells = 2;
  let customDimCells = 4;
  let customColor = DEFAULT_LIGHT_COLOR;
  let selectedIds = new Set();
  let dragStart = null;
  let marqueeEl = null;

  const overlayRoot = doc.createElement('div');
  overlayRoot.className = 'rpgmap-light-layer-markers';
  overlayRoot.dataset.rpgmapLightOverlay = 'true';
  overlayRoot.hidden = true;
  mapContainer.append(overlayRoot);

  const toolbar = doc.createElement('div');
  toolbar.className = 'rpgmap-light-toolbar';
  toolbar.dataset.rpgmapLightToolbar = 'true';
  toolbar.dataset.keyboardTrap = 'true';
  toolbar.hidden = true;


  const getUnit = () => normalizeDistanceUnit(resolveActiveDistanceUnit(api));
  const currentFloorId = () => api.floors?.getActiveFloorId?.() || 'L4-1';
  const radiiFromControls = () => {
    if (preset === 'custom') {
      const brightCells = Math.max(0, Number(customBrightCells) || 0);
      const dimCells = Math.max(Math.max(0.5, brightCells), Number(customDimCells) || Math.max(1, brightCells));
      return resolveLightRadiiMeters('custom', { brightCells, dimCells });
    }
    return resolveLightRadiiMeters(preset);
  };

  async function runOps(operations, source = 'light-layer') {
    try {
      await api.world.performOperations(operations, { source });
    } catch (error) {
      api.showToast?.(`光源操作失败：${error.message}`, 'error');
    }
  }

  function renderMarkers() {
    if (!active) { overlayRoot.hidden = true; return; }
    overlayRoot.hidden = false;
    overlayRoot.replaceChildren();
    const scene = activeSceneFromApi(api);
    const floorId = currentFloorId();
    const viewer = viewerIdentity(api);
    const lights = resolveEffectiveSceneLights(scene, scene?.sceneEvents)
      .filter(l => (!l.floorId || l.floorId === floorId) && canUserControlLight(l, viewer));
    selectedIds = new Set(lights.map(l => String(l.id)).filter(id => selectedIds.has(id)));
    for (const light of lights) {
      const pt = api.map.latLngToContainerPoint(worldToLatLng({ x: light.x, y: light.y }, api.mapPackage.height));
      const dot = doc.createElement('div');
      dot.className = `rpgmap-light-token-dot${selectedIds.has(String(light.id)) ? ' selected' : ''}`;
      dot.dataset.lightId = String(light.id);
      dot.dataset.state = light.state || 'lit';
      dot.style.left = `${pt.x}px`;
      dot.style.top = `${pt.y}px`;

      const label = formatLightPresetLabel(light.preset, light.dimRadiusMeters ?? light.radiusMeters, 'cell', light.brightRadiusMeters);
      dot.title = `${label} · ${light.state}`;
      dot.textContent = light.state === 'destroyed' ? '✕' : light.state === 'lit' ? '☀' : '○';
      const tag = doc.createElement('span');
      tag.className = 'light-dot-tag';
      tag.textContent = label;
      dot.append(tag);
      dot.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = String(light.id);
        if (ev.ctrlKey || ev.metaKey) {
          if (selectedIds.has(id)) selectedIds.delete(id);
          else selectedIds.add(id);
        } else {
          selectedIds = new Set([id]);
        }
        render();
      });
      overlayRoot.append(dot);
    }
  }

  function renderToolbar() {
    if (!active) { toolbar.hidden = true; return; }
    toolbar.hidden = false;
    toolbar.replaceChildren();
    const scene = activeSceneFromApi(api);
    const unit = getUnit();
    const viewer = viewerIdentity(api);
    const maxVision = resolveSceneDefaultMaxVisionMeters(scene);
    const sceneId = scene?.id;
    const fixtures = [
      ['', '无形光源'], ['cf-l4-candelabra-torch', '火把烛台'],
      ['se-l4-song-lantern-stand', '宫灯架'], ['se-l4-song-brazier-bronze', '铜炭盆'],
      ['cf-l4-nightstand-candle', '床头烛台'],
    ];
    const presets = [['weak', '弱 2/4'], ['normal', '中 4/8'], ['strong', '强 6/12'], ['custom', '自定义']];
    toolbar.innerHTML = `
      <small>点击空地放置，拖动框选，Ctrl 点击多选</small>
      <small>明亮半径 / 昏暗总半径（格）</small>
      ${presets.map(([id, title]) => `<button type="button" data-light-preset="${id}" aria-pressed="${preset === id}">${title}</button>`).join('')}
      ${preset === 'custom' ? `<label>明亮 <input type="number" data-light-custom-bright min="0" step="0.5" value="${customBrightCells}"></label>
      <label>昏暗 <input type="number" data-light-custom-dim min="0.5" step="0.5" value="${customDimCells}"></label>` : ''}
      <select data-light-fixture-select aria-label="灯具">${fixtures.map(([id, label]) => `<option value="${id}" ${id === fixtureAssetId ? 'selected' : ''}>${label}</option>`).join('')}</select>
      <input type="color" value="${customColor}" aria-label="光色" data-light-color>
      ${viewer.isGm ? `<label>视野上限 <input type="number" data-light-vision min="1" value="${unit === 'ft' ? Math.round(metersToFeet(maxVision)) : Number(maxVision.toFixed(1))}"> ${unit}</label>` : ''}
      <small>已选 ${selectedIds.size} 个光源</small>`;
    toolbar.onclick = event => {
      const next = event.target.dataset.lightPreset;
      if (next) { preset = next; renderToolbar(); }
    };
    toolbar.onchange = ({target}) => {
      if (target.matches('[data-light-color]')) customColor = target.value;
      if (target.matches('[data-light-fixture-select]')) fixtureAssetId = target.value;
      if (target.matches('[data-light-custom-bright],[data-light-custom-dim]')) {
        const bright = toolbar.querySelector('[data-light-custom-bright]');
        const dim = toolbar.querySelector('[data-light-custom-dim]');
        customBrightCells = Math.max(0, Number(bright.value));
        customDimCells = Math.max(0.5, customBrightCells, Number(dim.value));
        bright.value = String(customBrightCells);
        dim.value = String(customDimCells);
      }
      if (viewer.isGm && target.matches('[data-light-vision]') && Number(target.value) > 0) {
        const value = Number(target.value);
        void runOps([{ type: 'scene.settings.patch', payload: { sceneId, patch: { defaultMaxVisionMeters: unit === 'ft' ? feetToMeters(value) : value } } }]);
      }
    };
    const hasSelection = selectedIds.size > 0;

    const mkBatchBtn = (label, cls, onClick) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = cls;
      btn.disabled = !hasSelection;
      btn.textContent = label;
      btn.onclick = onClick;
      return btn;
    };
    toolbar.append(
      mkBatchBtn('开启', '', () => runOps([{
        type: 'light.update',
        payload: { sceneId, lightIds: [...selectedIds], patch: { state: 'lit' } },
      }])),
      mkBatchBtn('关闭', '', () => runOps([{
        type: 'light.update',
        payload: { sceneId, lightIds: [...selectedIds], patch: { state: 'extinguished' } },
      }])),
      mkBatchBtn('应用范围和颜色', '', () => runOps([{
        type: 'light.update',
        payload: { sceneId, lightIds: [...selectedIds], patch: { preset, ...radiiFromControls(), color: customColor } },
      }])),
      mkBatchBtn('损毁', 'danger', () => runOps([{
        type: 'light.update',
        payload: { sceneId, lightIds: [...selectedIds], patch: { state: 'destroyed' } },
      }])),
      mkBatchBtn('删除', 'danger', async () => {
        const ids = [...selectedIds];
        selectedIds.clear();
        await runOps([{ type: 'light.remove', payload: { sceneId, lightIds: ids } }]);
        render();
      }),
    );
    if (viewer.isGm) {
      toolbar.append(mkBatchBtn('修复', '', () => runOps([{
        type: 'light.update',
        payload: { sceneId, lightIds: [...selectedIds], patch: { state: 'lit', repair: true } },
      }])));
    }

  }

  function render() {
    renderMarkers();
    renderToolbar();
  }

  // Click empty overlay to place light; drag to marquee multi-select
  function onOverlayPointerDown(ev) {
    if (!active || ev.button !== 0 || !ev.isPrimary) return;
    ev.stopPropagation();
    ev.preventDefault();
    if (ev.target.closest('.rpgmap-light-token-dot')) return;
    overlayRoot.setPointerCapture(ev.pointerId);
    const rect = overlayRoot.getBoundingClientRect();
    dragStart = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  function onOverlayPointerMove(ev) {
    if (!active || !dragStart || !ev.isPrimary) return;
    const rect = overlayRoot.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    if (Math.hypot(x - dragStart.x, y - dragStart.y) < 6) return;
    if (!marqueeEl) {
      marqueeEl = doc.createElement('div');
      marqueeEl.className = 'rpgmap-light-marquee';
      overlayRoot.append(marqueeEl);
    }
    marqueeEl.style.left = `${Math.min(dragStart.x, x)}px`;
    marqueeEl.style.top = `${Math.min(dragStart.y, y)}px`;
    marqueeEl.style.width = `${Math.abs(x - dragStart.x)}px`;
    marqueeEl.style.height = `${Math.abs(y - dragStart.y)}px`;
  }

  function onOverlayPointerUp(ev) {
    if (!active || !dragStart || !ev.isPrimary) return;
    const rect = overlayRoot.getBoundingClientRect();
    const endX = ev.clientX - rect.left;
    const endY = ev.clientY - rect.top;
    const start = dragStart;
    dragStart = null;
    if (marqueeEl) {
      marqueeEl.remove();
      marqueeEl = null;
      const minX = Math.min(start.x, endX), maxX = Math.max(start.x, endX);
      const minY = Math.min(start.y, endY), maxY = Math.max(start.y, endY);
      const scene = activeSceneFromApi(api);
      const floorId = currentFloorId();
      const nextSel = ev.ctrlKey || ev.metaKey ? new Set(selectedIds) : new Set();
      for (const light of (scene?.lights || [])) {
        if ((light.floorId && light.floorId !== floorId) || !canUserControlLight(light, viewerIdentity(api))) continue;
        const pt = api.map.latLngToContainerPoint(worldToLatLng({ x: light.x, y: light.y }, api.mapPackage.height));
        if (pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY) nextSel.add(String(light.id));
      }
      selectedIds = nextSel;
      render();
      return;
    }
    // Single click on empty space -> place transparent light token
    const scene = activeSceneFromApi(api);
    if (!scene || endX < 0 || endX > rect.width || endY < 0 || endY > rect.height) return;
    const latlng = api.map.containerPointToLatLng([endX, endY]);
    const worldPt = latLngToWorld(latlng, api.mapPackage.height);
    if (worldPt.x < 0 || worldPt.x > api.mapPackage.width || worldPt.y < 0 || worldPt.y > api.mapPackage.height) {
      api.showToast?.('请在地图范围内放置光源', 'warning');
      return;
    }
    const radii = radiiFromControls();
    void runOps([{
      type: 'light.place',
      payload: {
        sceneId: scene.id,
        light: {
          x: Number(worldPt.x.toFixed(3)),
          y: Number(worldPt.y.toFixed(3)),
          floorId: currentFloorId(),
          preset,
          brightRadiusMeters: radii.brightRadiusMeters,
          dimRadiusMeters: radii.dimRadiusMeters,
          radiusMeters: radii.dimRadiusMeters,
          state: 'lit',
          color: customColor || DEFAULT_LIGHT_COLOR,
          ...(fixtureAssetId ? { fixtureAssetId } : {}),
        },
      },
    }]);
  }

  overlayRoot.addEventListener('pointerdown', onOverlayPointerDown);
  overlayRoot.addEventListener('pointermove', onOverlayPointerMove);
  overlayRoot.addEventListener('pointerup', onOverlayPointerUp);
  overlayRoot.addEventListener('pointercancel', cancelDrag);
  for (const name of ['click', 'dblclick', 'mousedown']) overlayRoot.addEventListener(name, e => e.stopPropagation());

  function cancelDrag() {
    dragStart = null;
    marqueeEl?.remove();
    marqueeEl = null;
  }

  function setActive(next) {
    if (active === Boolean(next)) return active;
    active = Boolean(next);
    if (active) {
      // Pan owns pointer capture for token selection. Use a dedicated tool for light placement.
      api.setTool('lights');
      mapContainer.dataset.lightLayerActive = 'true';
    } else {
      delete mapContainer.dataset.lightLayerActive;
      cancelDrag();
      selectedIds.clear();
      if (api.getTool() === 'lights') api.setTool('pan');
    }
    render();
    api.emit?.('light-layer:mode-change', { active });
    return active;
  }

  const off = [
    api.on?.('state:commit', render),
    api.on?.('state:patch', render),
    api.on?.('floor:change', () => { cancelDrag(); selectedIds.clear(); render(); }),
    api.on?.('tool:change', ({ detail }) => { if (detail.tool !== 'lights') setActive(false); }),
    api.on?.('scene:switch-starting', () => setActive(false)),
    api.on?.('multiplayer:capabilities', render),
    api.on?.('measurement:unit-change', render),
  ];
  const onMapMove = () => renderMarkers();
  api.map.on?.('move zoom resize viewreset', onMapMove);

  function destroy() {
    setActive(false);
    off.forEach(fn => fn?.());
    api.map.off?.('move zoom resize viewreset', onMapMove);
    overlayRoot.removeEventListener('pointerdown', onOverlayPointerDown);
    overlayRoot.removeEventListener('pointermove', onOverlayPointerMove);
    overlayRoot.removeEventListener('pointerup', onOverlayPointerUp);
    overlayRoot.remove();
    toolbar.remove();
  }
  api.on?.('app:destroy', destroy);

  return {
    toolbar,
    isActive: () => active,
    setActive,
    toggle: () => setActive(!active),
    getSelectedIds: () => [...selectedIds],
    destroy,
  };
}
