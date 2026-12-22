import { readRuntimeState } from '../engine/state-access.js';
import { latLngToWorld, worldToLatLng } from '../engine/geometry.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { feetToMeters, metersToFeet, normalizeDistanceUnit, resolveActiveDistanceUnit } from '../measurement/units.js';
import {
  DEFAULT_LIGHT_COLOR,
  DEFAULT_MAX_VISION_METERS,
  LIGHT_PRESETS,
  canUserControlLight,
  formatLightPresetLabel,
  resolveLightRadiiMeters,
  resolveLightRadiusMeters,
  resolveSceneAmbientMode,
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
    [data-light-layer-active="true"] .rpgmap-light-layer-markers { pointer-events:auto; cursor:crosshair; }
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
    .rpgmap-light-toolbar {
      position:absolute; top:56px; left:50%; transform:translateX(-50%); z-index:1660;
      display:flex; flex-wrap:wrap; align-items:center; gap:6px; padding:6px 10px;
      background:rgba(18,26,32,.95); color:#e8f1f0; border:1px solid rgba(255,207,122,.45);
      border-radius:10px; box-shadow:0 8px 28px rgba(0,0,0,.45); backdrop-filter:blur(8px);
      font:600 12px/1.2 "Microsoft YaHei",system-ui,sans-serif; max-width:94vw;
    }
    .rpgmap-light-toolbar .lt-sep { width:1px; height:20px; background:rgba(255,255,255,.16); margin:0 2px; }
    .rpgmap-light-toolbar .lt-btn {
      border:1px solid rgba(255,255,255,.22); background:rgba(255,255,255,.08); color:#e8f1f0;
      border-radius:6px; padding:4px 8px; font:600 11px/1.2 "Microsoft YaHei",system-ui,sans-serif; cursor:pointer;
    }
    .rpgmap-light-toolbar .lt-btn:hover { background:rgba(255,207,122,.22); }
    .rpgmap-light-toolbar .lt-btn.active { background:#d99a2b; color:#1f1300; border-color:#ffcf7a; }
    .rpgmap-light-toolbar .lt-btn.danger { border-color:rgba(239,68,68,.55); color:#fecaca; }
    .rpgmap-light-toolbar .lt-btn:disabled { opacity:.4; cursor:not-allowed; }
    .rpgmap-light-toolbar .lt-input {
      width:60px; padding:3px 5px; border-radius:5px; border:1px solid rgba(255,255,255,.25);
      background:rgba(0,0,0,.35); color:#f8fafc; font-size:11px;
    }
    .rpgmap-light-toolbar .lt-badge {
      font-size:11px; color:#ffcf7a; font-weight:700; padding:0 4px;
    }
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
  const host = mapContainer.parentElement || doc.body;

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
  toolbar.addEventListener('keydown', (ev) => {
    if (ev.target?.matches?.('input,select,textarea')) ev.stopPropagation();
  });
  host.append(toolbar);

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
    const lights = resolveEffectiveSceneLights(scene, scene?.sceneEvents).filter(l => !l.floorId || l.floorId === floorId);
    for (const light of lights) {
      const pt = api.map.latLngToContainerPoint(worldToLatLng({ x: light.x, y: light.y }, api.mapPackage.height));
      const dot = doc.createElement('div');
      dot.className = `rpgmap-light-token-dot${selectedIds.has(String(light.id)) ? ' selected' : ''}`;
      dot.dataset.lightId = String(light.id);
      dot.dataset.state = light.state || 'lit';
      dot.style.left = `${pt.x}px`;
      dot.style.top = `${pt.y}px`;
      dot.style.opacity = canUserControlLight(light, viewer) ? '1' : '0.55';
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
    const ambientMode = resolveSceneAmbientMode(scene);
    const defaultMaxVision = resolveSceneDefaultMaxVisionMeters(scene);
    const hasSelection = selectedIds.size > 0;
    const sceneId = scene?.id;

    const badge = doc.createElement('span');
    badge.className = 'lt-badge';
    badge.textContent = '光源图层（格）';
    toolbar.append(badge);

    // Preset buttons (1格 = 1.5m = 5ft)
    for (const [id, label] of [
      ['weak', '弱 2/4格'],
      ['normal', '中 4/8格'],
      ['strong', '强 6/12格'],
      ['custom', '自定义'],
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `lt-btn${preset === id ? ' active' : ''}`;
      btn.dataset.lightPreset = id;
      btn.textContent = label;
      btn.onclick = () => { preset = id; renderToolbar(); };
      toolbar.append(btn);
    }

    if (preset === 'custom') {
      const bLbl = doc.createElement('span');
      bLbl.textContent = '明亮';
      bLbl.style.fontSize = '11px';
      const bInput = doc.createElement('input');
      bInput.type = 'number';
      bInput.className = 'lt-input';
      bInput.min = '0';
      bInput.step = '0.5';
      bInput.value = String(customBrightCells);
      bInput.dataset.lightCustomBright = 'true';
      bInput.title = '明亮半径（格，1格=1.5m/5ft）';
      const dLbl = doc.createElement('span');
      dLbl.textContent = '昏暗';
      dLbl.style.fontSize = '11px';
      const dInput = doc.createElement('input');
      dInput.type = 'number';
      dInput.className = 'lt-input';
      dInput.min = '0.5';
      dInput.step = '0.5';
      dInput.value = String(customDimCells);
      dInput.dataset.lightCustomDim = 'true';
      dInput.title = '昏暗总半径（格，需 ≥ 明亮格数）';
      bInput.onchange = () => {
        customBrightCells = Math.max(0, Number(bInput.value) || 0);
        if (customDimCells < customBrightCells) {
          customDimCells = Math.max(0.5, customBrightCells);
          dInput.value = String(customDimCells);
        }
      };
      dInput.onchange = () => {
        customDimCells = Math.max(Math.max(0.5, customBrightCells), Number(dInput.value) || 0.5);
        dInput.value = String(customDimCells);
      };
      const u = doc.createElement('span');
      u.textContent = '格';
      u.style.fontSize = '11px';
      toolbar.append(bLbl, bInput, dLbl, dInput, u);
    }

    const colorInput = doc.createElement('input');
    colorInput.type = 'color';
    colorInput.value = customColor;
    colorInput.dataset.lightColor = 'true';
    colorInput.title = '光色';
    colorInput.style.cssText = 'width:26px;height:24px;padding:0;border:1px solid rgba(255,255,255,.3);border-radius:4px;background:transparent;cursor:pointer;';
    colorInput.oninput = () => { customColor = colorInput.value; };
    toolbar.append(colorInput);

    const fixtureSelect = doc.createElement('select');
    fixtureSelect.className = 'lt-input';
    fixtureSelect.style.width = 'auto';
    fixtureSelect.dataset.lightFixtureSelect = 'true';
    fixtureSelect.title = '放置模式：带灯具贴图或纯无形光源';
    for (const [val, label] of [
      ['', '无形光源'],
      ['cf-l4-candelabra-torch', '火把烛台'],
      ['se-l4-song-lantern-stand', '宫灯架'],
      ['se-l4-song-brazier-bronze', '铜炭盆'],
      ['cf-l4-nightstand-candle', '床头烛台'],
    ]) {
      const opt = doc.createElement('option');
      opt.value = val;
      opt.textContent = label;
      if (val === fixtureAssetId) opt.selected = true;
      fixtureSelect.append(opt);
    }
    fixtureSelect.onchange = () => { fixtureAssetId = fixtureSelect.value; };
    toolbar.append(fixtureSelect);

    const sep1 = doc.createElement('span'); sep1.className = 'lt-sep'; toolbar.append(sep1);

    // Batch actions for selected lights
    const mkBatchBtn = (label, cls, onClick) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `lt-btn${cls ? ` ${cls}` : ''}`;
      btn.disabled = !hasSelection;
      btn.textContent = label;
      btn.onclick = onClick;
      return btn;
    };
    toolbar.append(
      mkBatchBtn(`开启(${selectedIds.size})`, '', () => runOps([{
        type: 'light.update',
        payload: { sceneId, lightIds: [...selectedIds], patch: { state: 'lit' } },
      }])),
      mkBatchBtn('关闭', '', () => runOps([{
        type: 'light.update',
        payload: { sceneId, lightIds: [...selectedIds], patch: { state: 'extinguished' } },
      }])),
      mkBatchBtn('应用范围', '', () => runOps([{
        type: 'light.update',
        payload: { sceneId, lightIds: [...selectedIds], patch: { preset, ...radiiFromControls(), color: customColor } },
      }])),
      mkBatchBtn('毁灭', 'danger', () => runOps([{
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

    if (viewer.isGm) {
      const sep2 = doc.createElement('span'); sep2.className = 'lt-sep'; toolbar.append(sep2);
      for (const [m, label] of [['bright', '明亮'], ['dim', '昏暗'], ['dark', '黑暗']]) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `lt-btn${ambientMode === m ? ' active' : ''}`;
        btn.dataset.ambientMode = m;
        btn.textContent = label;
        btn.onclick = () => runOps([{ type: 'scene.settings.patch', payload: { sceneId, patch: { ambientMode: m } } }]);
        toolbar.append(btn);
      }
      const visLabel = doc.createElement('span');
      visLabel.style.fontSize = '11px';
      visLabel.textContent = '视野上限';
      toolbar.append(visLabel);
      const visInput = doc.createElement('input');
      visInput.type = 'number';
      visInput.className = 'lt-input';
      visInput.min = '1';
      visInput.step = unit === 'ft' ? '5' : '1';
      visInput.value = String(unit === 'ft' ? Math.round(metersToFeet(defaultMaxVision)) : Number(defaultMaxVision.toFixed(1)));
      visInput.onchange = () => {
        const raw = Number(visInput.value);
        if (!Number.isFinite(raw) || raw <= 0) return;
        const meters = unit === 'ft' ? feetToMeters(raw) : raw;
        void runOps([{ type: 'scene.settings.patch', payload: { sceneId, patch: { defaultMaxVisionMeters: meters } } }]);
      };
      toolbar.append(visInput);
    }

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lt-btn';
    closeBtn.textContent = '退出专层';
    closeBtn.onclick = () => setActive(false);
    toolbar.append(closeBtn);
  }

  function render() {
    renderMarkers();
    renderToolbar();
  }

  // Click empty overlay to place light; drag to marquee multi-select
  function onOverlayPointerDown(ev) {
    if (!active || ev.button !== 0 || ev.target.closest('.rpgmap-light-token-dot')) return;
    const rect = overlayRoot.getBoundingClientRect();
    dragStart = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  function onOverlayPointerMove(ev) {
    if (!active || !dragStart) return;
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
    if (!active || !dragStart) return;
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
        if (light.floorId && light.floorId !== floorId) continue;
        const pt = api.map.latLngToContainerPoint(worldToLatLng({ x: light.x, y: light.y }, api.mapPackage.height));
        if (pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY) nextSel.add(String(light.id));
      }
      selectedIds = nextSel;
      render();
      return;
    }
    // Single click on empty space -> place transparent light token
    const scene = activeSceneFromApi(api);
    if (!scene) return;
    const latlng = api.map.containerPointToLatLng([endX, endY]);
    const worldPt = latLngToWorld(latlng, api.mapPackage.height);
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

  function setActive(next) {
    active = Boolean(next);
    if (active) {
      mapContainer.dataset.lightLayerActive = 'true';
    } else {
      delete mapContainer.dataset.lightLayerActive;
      selectedIds.clear();
    }
    render();
    api.emit?.('light-layer:mode-change', { active });
  }

  const off = [
    api.on?.('state:commit', render),
    api.on?.('state:patch', render),
    api.on?.('floor:change', render),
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
    isActive: () => active,
    setActive,
    toggle: () => setActive(!active),
    getSelectedIds: () => [...selectedIds],
    destroy,
  };
}
