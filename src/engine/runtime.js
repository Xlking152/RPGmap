import {viewMetrics} from './view-metrics.js';
import { readConnectionState } from "../multiplayer/connection-state.js";
import { designExportKey } from '../scene/design-references.js';
import L from 'leaflet';
import { worldToLatLng } from './geometry.js';
import { featureBounds } from './feature-selection.js';
import {
  commitResetSceneEvent,
  commitRestoreEvent,
  deepFreeze,
  deriveSceneState,
  undoLastSceneEvent,
} from './state.js';
import {
  exportRuntimeState,
  prepareRuntimeState,
  validateRuntimeState,
} from './runtime-state.js';
import { createMapPresentation } from '../render/map-presentation.js';
import { followArtwork } from '../render/artwork-viewport.js';
import { createMapGridRenderer, createMapViewportScheduler } from '../render/map-grid.js';
import { createSceneRenderer } from '../render/scene-renderer.js';
import { applyDocumentChanges, documentChangeSet } from '../documents/changes.js';
import { registerRuntimeStateReader } from './state-access.js';
import { occlusionGeometryCacheStats } from '../spatial/kernel.js';
import { activateSidebarPanel } from '../ui/sidebar-navigation.js';
import {
  deriveDynamicSlabBreachPortals,
  evaluateRoofAutoHideZones,
  computeRoofPeekPolygons,
  hasMultiFloorStack,
  listMapFloors,
  primaryFloorId,
  resolveTokenFloorId,
} from './floors.js';
import {
  findScenePortal,
  isTemplateInstanceScene,
  listScenePortals,
  includePortalCompanions,
  planFloorPortalTransfer,
  planScenePortalTransfer,
  validatePortalUse,
} from './portals.js';

const MAX_SAVE_FILE_BYTES = 5 * 1024 * 1024;

const clone = structuredClone;

// These snapshots belong to the runtime. Keep the two definition lists
// distinct for legacy saves. Status resolvers can then share their immutable
// definition tables while resolving actor deltas and effects on every query.
function prepareStatusDefinitions(snapshot) {
  deepFreeze(snapshot.preferences?.worldV2?.statusDefinitions);
  deepFreeze(snapshot.preferences?.entitySystem?.statusDefinitions);
  return snapshot;
}

function parseSvg(markup) {
  const parser = new DOMParser();
  const documentNode = parser.parseFromString(markup, 'image/svg+xml');
  const error = documentNode.querySelector('parsererror');
  if (error) throw new Error('地图 SVG 解析失败');
  return documentNode.documentElement;
}

function shellMarkup() {
  return `
    <div class="app-shell runtime-v2-shell">
      <header class="topbar">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">R</span>
          <span class="brand-copy">
            <h1>RPGmap</h1>
          </span>
        </div>
        <div class="workspace-context"><span data-role="app-title"></span></div>
        <div class="toolbar-right"></div>
      </header>
      <main class="workspace">
        <aside class="tool-rail"><nav class="toolbar" aria-label="地图工具"></nav></aside>
        <section class="map-card">
          <div id="map"></div>
          <div class="map-status" data-role="map-status">浏览模式</div>
        </section>
        <aside class="sidebar">
          <div class="tabbar" role="tablist"></div>
          <div class="panel-stack">
            <section class="panel active" data-panel="actors" data-canonical-panel-owner="true"></section>
            <section class="panel" data-panel="current" data-canonical-panel-owner="true"></section>
            <section class="panel" data-panel="inspect" data-canonical-panel-owner="true"></section>
            <section class="panel" data-panel="areas" data-canonical-panel-owner="true"></section>
            <section class="panel" data-panel="environment" data-canonical-panel-owner="true"></section>
            <section class="panel" data-panel="markers" data-canonical-panel-owner="true"></section>
            <section class="panel" data-panel="vision" data-canonical-panel-owner="true"></section>
          </div>
        </aside>
      </main>
      <footer class="workspace-footer"><span data-ui-selection-label>未选择棋子</span><span data-ui-save-label role="status"></span><span data-ui-connection-label>本地模式</span></footer>
      <div class="toast-stack" data-role="toasts"></div>
      <div data-role="modal-root"></div>
    </div>
  `;
}

function inside(point, mapPackage) {
  return point.x >= 0 && point.y >= 0 && point.x <= mapPackage.width && point.y <= mapPackage.height;
}

export function createRpgMapRuntime({
  container,
  worldId = null,
  worldName = '',
  mapPackage,
  ruleset,
  storageAdapter,
  initialLoad = null,
  tools = [],
  runtimeAdapters,
  loadPortalMap,
} = {}) {
  if (!container) throw new Error('缺少应用容器');
  if (!mapPackage?.createSvg) throw new Error('地图包缺少 createSvg()');
  if (!ruleset?.id) throw new Error('Runtime 缺少 Ruleset');
  if (!storageAdapter) throw new Error('Runtime 缺少 storageAdapter');
  if (!runtimeAdapters?.persistence || !runtimeAdapters?.isolation) throw new Error('Runtime 缺少权威状态适配器');

  container.innerHTML = shellMarkup();
  const documentNode = container.ownerDocument || document;
  container.querySelector('[data-role="app-title"]').textContent = mapPackage.title || mapPackage.name || 'RPGmap';
  const elements = {
    map: container.querySelector('#map'),
    status: container.querySelector('[data-role="map-status"]'),
    toasts: container.querySelector('[data-role="toasts"]'),
    modalRoot: container.querySelector('[data-role="modal-root"]'),
    panels: Object.fromEntries([...container.querySelectorAll('[data-panel]')].map(node => [node.dataset.panel, node])),
  };

  const bus = new EventTarget();
  let state = null;
  let stateRevision = 0;
  let trustedSaveRevision = null;
  let currentTool = 'pan';
  let activePanel = 'actors';
  let selectedFeatureId = null;
  let destroyed = false;
  const subscriptions = new AbortController();
  let importPending = false;
  let recoveryBlocked = false;
  let remoteWorldIsolation = null;

  function assertWritable() {
    if (remoteWorldIsolation?.active && !readConnectionState(api)?.connected)
      throw Object.assign(new Error('请连接服务器后再编辑 World'), { code: 'world_reconnect_pending' });
    if (persistence.blocked) throw Object.assign(new Error('自动保存已暂停，请先恢复存储'), { code: 'world_persistence_blocked' });
    if (recoveryBlocked) throw Object.assign(new Error('storage_recovery_required'), { code: 'storage_recovery_required' });
    if (importPending) throw Object.assign(new Error('world_import_busy'), { code: 'world_import_busy' });
  }

  const persistence = runtimeAdapters.persistence({
    worldId,
    worldName,
    mapPackage,
    ruleset,
    storageAdapter,
    getState: () => state,
    getStateRevision: () => stateRevision,
    documentNode,
    getApi: () => api,
    onSaved: () => bus.dispatchEvent(new CustomEvent('state:saved')),
    onError: error => { bus.dispatchEvent(new CustomEvent('state:save-error')); showToast(`自动保存失败，已暂停后续写入：${error.message}`, 'error'); },
    initialLoad,
  });
  const loaded = persistence.load();
  state = loaded.state;
    stateRevision += 1;

  const map = L.map(elements.map, {
    crs: L.CRS.Simple,
    minZoom: -4,
    maxZoom: 12,
    zoomSnap: 0,
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 90,
    doubleClickZoom: false,
    attributionControl: false,
    preferCanvas: false,
  });

  // Leaflet rounds the projected origin to an integer. At 500 m scale
  // that loses up to 4 m per axis before the next wheel or touch event.
  // Retain subpixel precision only for this Simple CRS map (never globally).
  if (typeof map._getNewPixelOrigin === 'function' && typeof map._getMapPanePos === 'function') {
    map._getNewPixelOrigin = function (center, zoom) {
      return this.project(center, zoom).subtract(this.getSize().divideBy(2)).add(this._getMapPanePos());
    };
  }

  const paneSpecs = [
    ['basePane', 200, 'none'],
    ['gridPane', 280, 'none'],
    ['damagePane', 340, 'none'],
    ['measurePane', 440, null],
    ['selectionPane', 530, 'none'],
    ['handlePane', 560, null],
  ];
  for (const [name, zIndex, pointerEvents] of paneSpecs) {
    const pane = map.createPane(name);
    pane.style.zIndex = String(zIndex);
    if (pointerEvents) pane.style.pointerEvents = pointerEvents;
  }

  const baseSvg = parseSvg(mapPackage.createSvg());
  const baseBounds = L.latLngBounds(
    worldToLatLng({ x: 0, y: mapPackage.height }, mapPackage.height),
    worldToLatLng({ x: mapPackage.width, y: 0 }, mapPackage.height),
  );
  const gridLayer = L.layerGroup([], { pane: 'gridPane' }).addTo(map);
  let activeFloorId = primaryFloorId(mapPackage);
  let followFloor = true;
  let roofMode = 'auto';
  let latestPeekPolygons = [];

  function playerView() {
    const mp=readConnectionState(api);
    return (mp?.connected || mp?.retainsServerState) && (mp.session?.role || mp.role)!=='gm';
  }
  function floorActor() {
    const player=playerView();
    const id=(player && api.vision?.getSource?.()) || api.selection?.getPrimaryTokenId?.() || api.vision?.getSource?.();
    if (!id || player && !api.multiplayer?.canControlToken?.(id)) return null;
    return api.tokens?.get?.(id);
  }
  function showFloor(id) {
    if (id!==activeFloorId) {
      latestPeekPolygons=[];
      activeFloorId=id;
      renderScene();
      emit('floor:change',{activeFloorId,roofMode});
    }
    return activeFloorId;
  }

  let slabEvents, slabHits;
  function currentSlabHits(events = state.sceneEvents) {
    if (slabEvents !== events || !slabHits) {
      slabEvents = events;
      slabHits = deriveSceneState(slabEvents || []).floorSlabHits;
    }
    return slabHits;
  }
  function computeFloorViewState() {
    if (!hasMultiFloorStack(mapPackage)) {
      return { activeFloorId, roofMode, hiddenZoneIds: new Set(), peekPolygons: [] };
    }
    const world = state?.preferences?.worldV2;
    const activeScene = world?.scenes?.find((s) => String(s?.id) === String(world.activeSceneId));
    const tokens = Array.isArray(activeScene?.tokens) ? activeScene.tokens : [];
    // A visible enemy inside the house is a target, never the observer.
    const sourceId = api?.vision?.getSource?.();
    const selectedIds = new Set(sourceId ? [sourceId] : api?.selection?.getSelectedTokenIds?.() || []);
    const player = playerView();
    const observerTokens = selectedIds.size || player
      ? tokens.filter((t) => selectedIds.has(String(t?.id)))
      : tokens.filter((t) => t?.placement === 'map' && !t?.hidden && t?.visibility?.mode !== 'gm');
    const observerPoints = observerTokens
      .filter((t) => t?.placement === 'map' && (!player || api.multiplayer?.canControlToken?.(t.id)))
      .map((t) => ({
        x: Number(t.x),
        y: Number(t.y),
        floorId: resolveTokenFloorId(t, mapPackage, primaryFloorId(mapPackage)),
      }));
    const { zones, hiddenZoneIds } = evaluateRoofAutoHideZones({
      mapPackage,
      activeFloorId,
      observerPoints,
      forceMode: roofMode,
      browseFloor: !player && !followFloor && (selectedIds.size
        ? !observerPoints.some(o => o.floorId === activeFloorId)
        : activeFloorId !== primaryFloorId(mapPackage)),
    });
    const canPeek = !player && !sourceId || observerPoints.some(o => o.floorId===activeFloorId);
    const peekPolygons = canPeek && roofMode === 'auto' && latestPeekPolygons.length
      ? computeRoofPeekPolygons({ mapPackage, zones, hiddenZoneIds, visibilityPolygons: latestPeekPolygons })
      : [];
    return { activeFloorId, roofMode, hiddenZoneIds, peekPolygons };
  }

  function renderedScene() {
    const world=state?.preferences?.worldV2;
    return world?.scenes?.find(s=>s.id===world.activeSceneId);
  }
  const sceneRenderer = createSceneRenderer({
    map,
    baseSvg,
    mapPackage,
    getSceneEvents: () => state?.sceneEvents || [],
    getDamagePreview: () => api.environmentEditor?.getPreview?.() || api.sceneAreas?.getPreview?.() || null,
    getFloorViewState: computeFloorViewState,
    getFields:()=>renderedScene()?.fields,
    getLights:()=>renderedScene()?.lights,
    restrictFields:()=>playerView()||!!api.vision?.getSource?.(),
    allowRoomWarm:()=>{
      const mp=readConnectionState(api);
      return api.diagnostics?.enabled && mp?.connected && (mp.session?.role||mp.role)==='gm';
    },
  });
  const artwork = L.svgOverlay(baseSvg, baseBounds, { pane: 'basePane', interactive: false }).addTo(map);
  const mapPresentation = createMapPresentation({ map, baseSvg, mapPackage });

  function emit(type, detail) {
    bus.dispatchEvent(new CustomEvent(type, { detail }));
  }

  function on(type, listener) {
    bus.addEventListener(type, listener, { signal: subscriptions.signal });
    return () => bus.removeEventListener(type, listener);
  }

  function setStatus(message) {
    if (elements.status) elements.status.textContent = String(message || '');
  }

  function showToast(message, type = '') {
    const toast = documentNode.createElement('div');
    toast.className = `toast${type ? ` ${type}` : ''}`;
    toast.textContent = String(message || '');
    elements.toasts?.append(toast);
    setTimeout(() => toast.remove(), 4200);
  }

  function fitInitialView(animate = true) {
    const configured = mapPackage.initialView?.bounds || mapPackage.initialView;
    const bounds = Array.isArray(configured) && configured.length === 4
      ? configured
      : [0, 0, mapPackage.width, mapPackage.height];
    const southWest = worldToLatLng({ x: Number(bounds[0]), y: Number(bounds[3]) }, mapPackage.height);
    const northEast = worldToLatLng({ x: Number(bounds[2]), y: Number(bounds[1]) }, mapPackage.height);
    map.fitBounds([southWest, northEast], { padding: [24, 24], animate });
    return true;
  }

  function gridSpacing() {
    return metrics().major/(mapPackage.metersPerUnit||1);
  }
  function metrics(diameter){
    const {x,y}=map.getSize();
    return viewMetrics(mapPackage,map.getZoom(),x,y,diameter);
  }
  const ruler=documentNode.createElement('div');
  // Use the lower gutter. Only the caption needs an opaque background.
  // A full-width box covers the focused token and its health at zFit.
  ruler.className='rpg-map-ruler';
  ruler.style.cssText='position:absolute;bottom:24px;left:16px;height:0;z-index:650;pointer-events:none';
  const caption=documentNode.createElement('span');
  caption.style.cssText='position:absolute;left:0;bottom:-17px;background:white;color:#233;padding:0 4px;font:12px/16px system-ui;white-space:nowrap';
  const track=documentNode.createElement('span');
  track.style.cssText='position:absolute;left:0;top:18px;width:100%;height:3px;background:#355;outline:1px solid white';
  ruler.append(caption,track);
  elements.map.append(ruler);
  function syncScale(){
    const {major,pixels,fit}=metrics();
    if(!Number.isFinite(pixels))return;
    elements.map.classList.toggle('rpg-overview',1.5*pixels<36);
    caption.textContent=major+' m';
    const span=Math.min(major,(map.getSize().x-32)/pixels);
    ruler.style.width=span*pixels+'px';
    if(span<major)caption.textContent=span.toFixed(3)+' m';
    const max=Math.max(5,fit);
    if(map.getMaxZoom()!==max)map.setMaxZoom(max);
  }
  map.on('zoomend resize',syncScale);
  map.setMinZoom(Math.min(-4,Math.log2(.125*(mapPackage.metersPerUnit||1)),map.getBoundsZoom(baseBounds)));
  const renderGrid = createMapGridRenderer({ map, mapPackage, layer: gridLayer, leaflet: L, padding: 0.3, getSpacing: gridSpacing });
  const viewportScheduler = createMapViewportScheduler({ map, presentation: mapPresentation, renderGrid });

  // A drag can cross the whole map before moveend. Only reschedule on exit and re-entry.
  followArtwork(map, artwork, baseSvg, mapPackage, baseBounds, L.latLngBounds, viewportScheduler.schedule);

  function renderScene() {
    if (destroyed) return;
    sceneRenderer.render();
    viewportScheduler.schedule();
  }

  on('scene:preview', renderScene);

  function setActivePanel(name) {
    const target = String(name || '');
    if (!activateSidebarPanel(container, target)) return false;
    activePanel = target;
    emit('ui:panel-change', { panel: target });
    return true;
  }

  function setTool(tool) {
    currentTool = String(tool || 'pan');
    container.dataset.tool = currentTool;
    elements.map.style.cursor = ['inspect', 'aoe', 'environment'].includes(currentTool) ? 'crosshair' : '';
    emit('tool:change', { tool: currentTool });
    return currentTool;
  }

  function getTool() {
    return currentTool;
  }

  function normalizeState(nextState) {
    return prepareStatusDefinitions(validateRuntimeState(nextState, { mapPackage, ruleset }));
  }

  function commitState(nextState, { source = 'local', render = true } = {}) {
    assertWritable();
    state = normalizeState(nextState);
    stateRevision += 1;
    if (render) renderScene();
    persistence.schedule();
    emit('state:commit', { source, state: clone(state) });
    return true;
  }

  function emitAuthoritativeChanges({ source, changeSet = {}, revision = null } = {}) {
    const actorIds = Array.isArray(changeSet.actors)
      ? changeSet.actors.map(String)
      : [...(changeSet.actors?.upsertIds || []), ...(changeSet.actors?.removeIds || [])].map(String);
    const tokenChanges = Array.isArray(changeSet.tokens) ? changeSet.tokens : [];
    const changedTokenIds = [];
    for (const entry of tokenChanges) {
      if (entry.sceneId && String(entry.sceneId) !== String(state.preferences?.worldV2?.activeSceneId)) continue;
      for (const tokenId of entry?.removeIds || []) {
        emit('token:delete', { id: String(tokenId), tokenId: String(tokenId), source, canonical: true });
      }
      for (const tokenId of entry?.upsertIds || []) {
        const id = String(tokenId);
        const fields = entry.fields?.[id];
        // A level transition is a position update. Broadcasting unrelated HP
        // and status invalidations here forces another actor and UI rebuild.
        const positionOnly = fields?.length && fields.every(field => ['x', 'y', 'elevationMeters', 'floorId'].includes(field));
        if (!positionOnly) changedTokenIds.push(id);
        emit(positionOnly ? 'token:move' : 'token:property-change', { id, tokenId: id, fields, sceneId: entry.sceneId, source, canonical: true });
      }
    }
    if (actorIds.length) emit('actor:change', { actorIds, canonical: true });
    if (actorIds.length || changedTokenIds.length) {
      emit('health:change', { actorIds, tokenIds: changedTokenIds, canonical: true });
      emit('status:change', { actorIds, tokenIds: changedTokenIds, source, canonical: true });
    }
    if (changeSet.statusDefinitionsChanged) emit('status:definitions-change', { canonical: true });
    if (changeSet.combatChanged) emit('combat:change', { canonical: true });
    if (changeSet.chat?.appendedIds?.length || changeSet.chat?.cleared) {
      emit('chat:change', { ...clone(changeSet.chat), canonical: true });
    }
    for (const entry of changeSet.featureStates || []) {
      emit('feature:state-change', { sceneId: entry.sceneId, featureIds: clone(entry.featureIds || []), canonical: true });
    }
    for (const entry of changeSet.fog || []) {
      emit('fog:change', { sceneId: entry.sceneId, dirtyBounds: clone(entry.dirtyBounds || null), canonical: true });
    }
    for (const entry of changeSet.sceneContent || []) {
      if (String(entry.sceneId) !== String(state.preferences?.worldV2?.activeSceneId)) continue;
      if (entry.types.includes('SceneEvent')) renderScene();
      emit('scene:content-change', { ...entry, canonical: true });
    }
    if (changeSet.scenes?.activeSceneChanged) {
      renderScene();
      emit('scene:activate', { sceneId: state.preferences?.worldV2?.activeSceneId || null, source, canonical: true });
    } else if (changeSet.scenes?.upsertIds?.length || changeSet.scenes?.removeIds?.length) {
      if (changeSet.scenes.upsertIds?.includes(String(state.preferences?.worldV2?.activeSceneId))) renderScene();
      emit('scene:update', { sceneIds: [...(changeSet.scenes.upsertIds || []), ...(changeSet.scenes.removeIds || [])], source, canonical: true });
    }
    const detail = { source, revision, changeSet: clone(changeSet) };
    if (!String(source || '').startsWith('document.')) detail.state = clone(state);
    emit('state:patch', detail);
    return true;
  }

  function applyAuthoritativePatchState(nextState, {
    source = 'world.operation', changeSet = {}, revision = null, documentChanges = null,
  } = {}) {
    assertWritable();
    state = normalizeState(nextState);
    stateRevision += 1;
    if (Array.isArray(documentChanges)) api.documents?.applyCommitted?.(documentChanges, { revision, source });
    return emitAuthoritativeChanges({ source, changeSet, revision });
  }

  function applyAuthoritativeDocumentChanges(changes, {
    source = 'document.batch', revision = null, updatedAt = null, operationId = null,
  } = {}) {
    assertWritable();
    state = prepareStatusDefinitions(applyDocumentChanges(state, changes, { updatedAt }));
    stateRevision += 1;
    trustedSaveRevision = stateRevision;
    const changeSet = documentChangeSet(changes);
    api.documents?.applyCommitted?.(changes, { revision, operationId });
    return emitAuthoritativeChanges({ source, changeSet, revision });
  }

  async function commitAuthoritativeState(nextState, { source = 'authoritative-world', reason = source, render = true } = {}) {
    const normalized = normalizeState(nextState);
    const multiplayer = readConnectionState(api);
    if (multiplayer?.connected) {
      if (typeof api.multiplayer?.performStateOperation === 'function') {
        return api.multiplayer.performStateOperation(normalized, { reason });
      }
      if (typeof api.multiplayer?.performWorldOperation !== 'function') {
        throw new Error('当前局域网控制器不支持服务器确认提交');
      }
      return api.multiplayer.performWorldOperation(normalized, { reason });
    }
    commitState(normalized, { source, render });
    return { offline: true };
  }

  async function importState(raw, options = {}) {
    assertWritable();
    const local = options !== false && options.persist !== false && !readConnectionState(api)?.connected;
    if (local) importPending = true;
    // Fence pending saves before content preparation or IndexedDB can yield.
    persistence.cancel();
    try { return await importPreparedState(raw, options); }
    catch (error) {
      if (error.recoveryRequired) {
        recoveryBlocked = true;
        persistence.cancel();
        showToast('存档回退未完成，已暂停全部写入；请保留备份并重新载入恢复', 'error');
      }
      throw error;
    }
    finally { if (local) importPending = false; }
  }

  async function importPreparedState(raw, options) {
    const { source = 'file-import', persist = true, records = [] } = options === false ? { persist: false, source: 'server' } : options;
    const migrateContent = persist && api.content;
    const prepared = migrateContent ? await runtimeAdapters.prepareImport(raw, { mapPackage, ruleset }) : prepareRuntimeState(raw, { mapPackage, ruleset });
    const normalized = normalizeState(prepared.state);
    if (persist && readConnectionState(api)?.connected) {
      const { persistArchiveContent } = await import('../content/archive.js');
      const content = [...records, ...(prepared.records || []).map(record => ({ reference: `asset:${record.id}`, blob: new Blob([record.bytes], { type: record.type }) }))];
      await persistArchiveContent(content, api.content);
      await api.multiplayer.performWorldOperation(normalized, { reason: `file-import:${source}` });
      return true;
    }
    if (migrateContent) {
      if (!persistence.persistNow()) throw new Error('world_persistence_blocked');
      const beforeRaw = storageAdapter.get(persistence.storageKey);
      await runtimeAdapters.persistImport({ state: normalized, records: [...records, ...(prepared.records || [])], inputRaw: raw, beforeRaw,
        worldId, mapPackage, ruleset, storageAdapter, indexedDB: documentNode.defaultView.indexedDB });
    } else if (persist) persistence.replace(normalized);
    if (!persist && source === 'server') remoteWorldIsolation.enter();
    state = normalized;
    stateRevision += 1;
    selectedFeatureId = null;
    renderScene();
    emit('state:import', { source, state: clone(state), migrated: prepared.migrated === true, persist });
    if (prepared.migrated) {
      emit('state:migrate', {
        fromVersion: prepared.fromVersion,
        toVersion: prepared.toVersion,
        migratedCharacters: prepared.migratedCharacters || 0,
        warnings: [...(prepared.warnings || [])],
      });
    }
    return true;
  }

  function exportState() {
    return exportRuntimeState(state, { mapPackage, ruleset });
  }

  async function downloadState() {
    const payload = exportState();
    const world=payload.preferences?.worldV2;
    let designFiles;
    const revisions=designExportKey(world);
    if (api.content && revisions.length) {
      const res=await api.multiplayer.fetchManagement('/api/manage/worlds/design-files',{
        method:'POST',body:JSON.stringify({worldId:world.id,revisions})});
      designFiles=new Uint8Array(await res.arrayBuffer());
    }
    const blob = api.content
      ? await (await import('../content/archive.js')).exportContentArchive(payload, api.content, designFiles)
      : new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = documentNode.createElement('a');
    link.href = url;
    link.download = `${worldId || mapPackage.id}-world-${new Date().toISOString().slice(0, 10)}.${api.content ? 'zip' : 'json'}`;
    documentNode.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    showToast('World 存档已导出', 'success');
    return true;
  }

  async function importFile(file) {
    if (!file) return false;
    if (/\.zip$/i.test(file.name) || file.type === 'application/zip') {
      const { MAX_ARCHIVE_BYTES, readContentArchive } = await import('../content/archive.js');
      if (!api.content || file.size > MAX_ARCHIVE_BYTES) throw new Error('archive_size_exceeded');
      const archive = readContentArchive(new Uint8Array(await file.arrayBuffer()));
      if(archive.designFiles && archive.state.preferences?.worldV2?.scenes?.find(s=>s.id===archive.state.preferences.worldV2.activeSceneId)?.mapPackage?.version!==mapPackage.version)
        throw Error('此存档使用另一版地图。请在管理页导入世界，保留两份战役。');
      // Validate before writing any dependencies; publish the World only after
      // every immutable content record has committed successfully.
      prepareRuntimeState(archive.state, { mapPackage, ruleset });
      return importState(archive.state, { source: 'file-import', persist: true, records: archive.records });
    }
    if (file.size > MAX_SAVE_FILE_BYTES) throw new Error('存档文件超过 5 MB 上限');
    const text = await file.text();
    return importState(JSON.parse(text), { source: 'file-import', persist: true });
  }

  function focusFeatureIds(ids) {
    const bounds = featureBounds(ids, mapPackage.features || []);
    if (!bounds) return false;
    const leafletBounds = L.latLngBounds(
      worldToLatLng({ x: bounds.minX, y: bounds.minY }, mapPackage.height),
      worldToLatLng({ x: bounds.maxX, y: bounds.maxY }, mapPackage.height),
    );
    map.fitBounds(leafletBounds, { padding: [64, 64], maxZoom: 2.5, animate: true });
    return true;
  }

  function focusFeature(featureId) {
    return focusFeatureIds([featureId]);
  }

  function selectFeature(featureId, options = {}) {
    const feature = (mapPackage.features || []).find(item => String(item.id) === String(featureId));
    if (!feature) return false;
    selectedFeatureId = String(feature.id);
    if (options.switchTab !== false) setActivePanel('inspect');
    if (options.focus === true) focusFeature(feature.id);
    emit('feature:select', { id: feature.id, featureId: feature.id });
    return true;
  }

  function restoreFeatures(featureIds) {
    const before = state;
    const next = commitRestoreEvent(before, [...new Set(featureIds || [])]);
    if (next === before) return false;
    commitState(next, { source: 'scene:restore', render: true });
    emit('scene:restore', clone(state.sceneEvents?.at?.(-1) || null));
    return true;
  }

  function undoScene() {
    const before = state;
    const next = undoLastSceneEvent(before);
    if (next === before) return false;
    commitState(next, { source: 'scene:undo', render: true });
    emit('scene:undo', null);
    return true;
  }

  function resetScene() {
    const before = state;
    const next = commitResetSceneEvent(before);
    if (next === before) return false;
    commitState(next, { source: 'scene:reset', render: true });
    emit('scene:reset', null);
    return true;
  }

  function persistNow({ trustedWorldRevision = null } = {}) {
    if (importPending || recoveryBlocked) return false;
    // A concurrent validated Fog commit may advance the revision while a move
    // yields for paint. Its current Document state remains safe to serialize.
    const trusted = Number.isSafeInteger(trustedWorldRevision) && (trustedWorldRevision === stateRevision
      || (trustedWorldRevision < stateRevision && trustedSaveRevision === stateRevision));
    api.diagnostics?.record('world.persistTrusted', trusted ? 1 : 0);
    return trusted
      ? persistence.persistTrustedNow()
      : persistence.persistNow();
  }

  function persistValidatedAsync() {
    if (destroyed || importPending || recoveryBlocked) return Promise.resolve(false);
    api.diagnostics?.record('world.persistTrusted', 0);
    return persistence.persistValidatedAsync();
  }

  const uiPanels = Object.freeze({
    canonical: true,
    actors: elements.panels.actors,
    inspect: elements.panels.inspect,
    get(name) { return elements.panels[String(name)] || null; },
  });

  const api = {
    map,
    mapPackage,
    ruleset,
    uiPanels,
    getState: () => clone(state),
    getStateRevision: () => stateRevision,
    getTool,
    setTool,
    setActivePanel,
    getActivePanel: () => activePanel,
    getSelectedFeatureId: () => selectedFeatureId,
    commitState,
    applyAuthoritativePatchState,
    applyAuthoritativeDocumentChanges,
    commitAuthoritativeState,
    persistNow,
    persistValidatedAsync,
    getLocalExploration: () => persistence.getLocalExploration(),
    setLocalExploration: value => persistence.setLocalExploration(value),
    setLocalExplorationSnapshot: value => persistence.setLocalExplorationSnapshot(value),
    isLocalWorldActive: () => !remoteWorldIsolation.active,
    exportState,
    importState,
    downloadState,
    importFile,
    resetView: fitInitialView,
    selectFeature,
    focusFeature,
    focusFeatureIds,
    restoreFeatures,
    getSceneRenderDiagnostics: () => sceneRenderer.getDiagnostics?.() || {},
    getOcclusionGeometryCacheDiagnostics: () => occlusionGeometryCacheStats(mapPackage),
    undoScene,
    resetScene,
    setStatus,
    showToast,
    floors: Object.freeze({
      list: () => listMapFloors(mapPackage),
      hasMultiFloor: () => hasMultiFloorStack(mapPackage),
      getActiveFloorId: () => activeFloorId,
      onActiveFloor: token => !hasMultiFloorStack(mapPackage) ||
        resolveTokenFloorId(token,mapPackage,primaryFloorId(mapPackage))===activeFloorId,
      canObserve: token => !playerView() || !!api.multiplayer?.canControlToken?.(token?.id),
      isBrowsing: () => !followFloor && !playerView(),
      actorFloor() { const t=floorActor(); return t && resolveTokenFloorId(t,mapPackage); },
      returnToActor() {
        followFloor=true;
        return showFloor(api.floors.actorFloor() || activeFloorId);
      },
      reconcileAccess() {
        latestPeekPolygons=[];
        if (playerView()) {
          roofMode='auto'; followFloor=true;
          const id=api.floors.actorFloor() || primaryFloorId(mapPackage);
          if (id!==activeFloorId) return showFloor(id);
        } else if (followFloor) {
          const id = api.floors.actorFloor();
          if (id && id!==activeFloorId) return showFloor(id);
        }
        renderScene();
      },
      getSlabHits: () => currentSlabHits(),
      getRoofMode: () => roofMode,
      getState: () => computeFloorViewState(),
      setActiveFloor(floorId,manual=false) {
        const floors = listMapFloors(mapPackage);
        if (!floors.length) return activeFloorId;
        const target = floors.find((f) => f.id === String(floorId));
        if (!target || target.id === activeFloorId) return activeFloorId;
        if (playerView() && target.id!==api.floors.actorFloor()) return activeFloorId;
        followFloor=!manual;
        return showFloor(target.id);
      },
      setRoofMode(mode) {
        if (playerView()) return roofMode;
        const next = ['auto', 'show-roof', 'reveal-interior'].includes(mode) ? mode : 'auto';
        if (next === roofMode) return roofMode;
        roofMode = next;
        latestPeekPolygons=[];
        renderScene();
        emit('floor:change', { activeFloorId, roofMode });
        return roofMode;
      },
      presentFieldMask(draw){sceneRenderer.presentFieldMask(draw)},
      updateVisibilityPolygons(polygons) { api.floors.updatePeekPolygons(polygons); },
      updatePeekPolygons(polygons = []) {
        latestPeekPolygons = Array.isArray(polygons) ? polygons : [];
        // The eye moved, not the viewport. Rebuilding the label layout and
        // grid here would read back the entire SVG every animation frame.
        if (!destroyed && hasMultiFloorStack(mapPackage)) sceneRenderer.render();
      },
      syncFromToken(token,selected=false) {
        if (!hasMultiFloorStack(mapPackage) || !token) return;
        if (selected) followFloor=true;
        if (!followFloor || playerView() && token.id!==floorActor()?.id) return;
        const target = resolveTokenFloorId(token, mapPackage, primaryFloorId(mapPackage));
        if (target) showFloor(target);
      },
      getDynamicPortals() {
        return deriveDynamicSlabBreachPortals(currentSlabHits(), mapPackage);
      },
    }),
    portals: Object.freeze({
      list(floorId = null) {
        const world = state?.preferences?.worldV2;
        const scene = world?.scenes?.find((s) => String(s?.id) === String(world.activeSceneId)) || { sceneEvents: state?.sceneEvents || [] };
        const dynamicPortals = deriveDynamicSlabBreachPortals(currentSlabHits(scene.sceneEvents || []), mapPackage);
        return listScenePortals({ mapPackage, scene, floorId, dynamicPortals });
      },
      get(portalId) {
        const world = state?.preferences?.worldV2;
        const scene = world?.scenes?.find((s) => String(s?.id) === String(world.activeSceneId)) || { sceneEvents: state?.sceneEvents || [] };
        return findScenePortal(portalId, { mapPackage, scene });
      },
      isTemplateInstance(sceneId = null) {
        const world = state?.preferences?.worldV2;
        const id = sceneId || world?.activeSceneId;
        const scene = world?.scenes?.find((s) => String(s?.id) === String(id));
        return isTemplateInstanceScene(scene);
      },
      isPinned(sceneId = null) {
        const world = state?.preferences?.worldV2;
        const id = sceneId || world?.activeSceneId;
        const scene = world?.scenes?.find((s) => String(s?.id) === String(id));
        return scene?.pinnedByGm === true;
      },
      async setPinned(pinned, sceneId = null) {
        const world = state?.preferences?.worldV2;
        const id = sceneId || world?.activeSceneId;
        const scene = world?.scenes?.find((s) => String(s?.id) === String(id));
        if (!scene) throw Object.assign(new Error('找不到目标场景'), { code: 'scene_not_found' });
        const mp = readConnectionState(api) || {};
        const role = mp.session?.role ?? mp.role;
        if (mp.connected && role !== 'gm') {
          throw Object.assign(new Error('只有 GM 可以钉选室内实例'), { code: 'portal_permission_denied' });
        }
        const updatedScene = { ...clone(scene), pinnedByGm: Boolean(pinned) };
        const ops = [{ type: 'scene.upsert', payload: { scene: updatedScene } }];
        if (typeof api.world?.performOperations === 'function') {
          await api.world.performOperations(ops, { source: 'portal:template-pin', kind: 'world' });
        } else {
          const next = clone(state);
          const idx = next.preferences.worldV2.scenes.findIndex((s) => String(s?.id) === String(scene.id));
          if (idx >= 0) next.preferences.worldV2.scenes[idx] = updatedScene;
          commitState(next, { source: 'portal:template-pin', render: false });
        }
        emit('portal:template-pin-change', { sceneId: String(scene.id), pinnedByGm: Boolean(pinned) });
        return { ok: true, sceneId: String(scene.id), pinnedByGm: Boolean(pinned) };
      },
      async use(portalId, options = {}) {
        const world = state?.preferences?.worldV2;
        if (!world?.scenes?.length) {
          throw Object.assign(new Error('当前世界尚未初始化'), { code: 'world_uninitialized' });
        }
        const sourceScene = world.scenes.find((s) => String(s?.id) === String(world.activeSceneId));
        if (!sourceScene) throw Object.assign(new Error('找不到当前场景'), { code: 'scene_not_found' });

        const portal = findScenePortal(portalId, { mapPackage, scene: sourceScene });
        if (!portal) throw Object.assign(new Error(`找不到传送门：${portalId}`), { code: 'portal_not_found' });

        const mp = readConnectionState(api) || {};
        const role = options.role ?? mp.session?.role ?? mp.role ?? 'gm';
        const isGm = options.isGm !== undefined ? Boolean(options.isGm) : (!mp.connected || role === 'gm');
        const userId = options.userId ?? mp.session?.userId ?? mp.userId ?? null;
        const actorsById = new Map((world.actors || []).map((a) => [String(a?.id), a]));
        const sourceTokens = Array.isArray(sourceScene.tokens) ? sourceScene.tokens : [];
        const playerDrop = !isGm && portal.kind === 'floor' && portal.reason === 'slab-breach';
        const playerTravel = !isGm && portal.kind === 'scene';
        const canControlToken = (playerDrop || playerTravel) && typeof api.multiplayer?.canControlToken === 'function'
          ? id => api.multiplayer.canControlToken(id) : null;

        // Select movers: explicit tokenIds > active selection > closest PC on portal floor
        let explicitIds = Array.isArray(options.tokenIds) && options.tokenIds.length
          ? options.tokenIds.map(String)
          : (api.selection?.getSelectedTokenIds?.() || []).map(String);
        let movers = [];
        if (explicitIds.length) {
          const idSet = new Set(explicitIds);
          movers = sourceTokens.filter((t) => idSet.has(String(t?.id)));
        } else {
          const portalFloor = String(portal.floorId || primaryFloorId(mapPackage));
          const candidates = sourceTokens.filter((t) => {
            if (!t || (t.placement ?? 'map') !== 'map') return false;
            if (canControlToken && !canControlToken(t.id)) return false;
            const actor = actorsById.get(String(t.actorId));
            return actor?.type === 'pc' && resolveTokenFloorId(t, mapPackage, primaryFloorId(mapPackage)) === portalFloor;
          });
          candidates.sort((a, b) => (
            Math.hypot(Number(a.x) - portal.x, Number(a.y) - portal.y)
            - Math.hypot(Number(b.x) - portal.x, Number(b.y) - portal.y)
          ));
          if (candidates.length) movers = [candidates[0]];
        }

        // Optional companion auto-follow
        if (!playerDrop && !playerTravel && options.includeCompanions !== false && movers.length) {
          includePortalCompanions({ portal, sourceTokens, mapPackage, movers, actorsById });
        }

        const validation = validatePortalUse({
          portal,
          tokens: movers,
          scene: sourceScene,
          mapPackage,
          isGm,
          userId,
          actorsById,
          canControlToken,
          requireAllInRange: playerDrop || playerTravel || options.requireAllInRange === true,
        });
        if (!validation.valid) {
          throw Object.assign(new Error(validation.reason), {
            code: validation.code,
            distanceMeters: validation.distanceMeters,
            radiusMeters: validation.radiusMeters,
          });
        }

        if (playerTravel) {
          const sent = api.multiplayer?.requestPortal?.(sourceScene.id, portal.id, movers.map(t => t.id));
          if (!sent) throw new Error('请连接主持人后申请进出场景');
          return { pending: true, kind: 'scene', portalId: portal.id };
        }

        const commitOps = async (ops, source) => {
          if (typeof api.world?.performOperations === 'function') {
            await api.world.performOperations(ops, { source, kind: 'world' });
            return;
          }
          const next = clone(state);
          const w = next.preferences?.worldV2;
          if (!w?.scenes) return;
          const sceneAt = (sid) => w.scenes.find((s) => String(s?.id) === String(sid));
          for (const op of ops) {
            if (op.type === 'scene.upsert' && op.payload?.scene?.id) {
              const s = clone(op.payload.scene);
              const idx = w.scenes.findIndex((item) => String(item?.id) === String(s.id));
              if (idx >= 0) w.scenes[idx] = s; else w.scenes.push(s);
            } else if (op.type === 'token.delete') {
              const s = sceneAt(op.payload?.sceneId);
              if (s) s.tokens = (s.tokens || []).filter((t) => String(t?.id) !== String(op.payload?.tokenId));
            } else if (op.type === 'token.upsert' && op.payload?.token?.id) {
              const s = sceneAt(op.payload?.sceneId);
              if (s) {
                s.tokens = Array.isArray(s.tokens) ? s.tokens : [];
                const idx = s.tokens.findIndex((t) => String(t?.id) === String(op.payload.token.id));
                if (idx >= 0) s.tokens[idx] = clone(op.payload.token); else s.tokens.push(clone(op.payload.token));
              }
            } else if (op.type === 'scene.activate' && op.payload?.sceneId) {
              w.activeSceneId = String(op.payload.sceneId);
            } else if (op.type === 'scene.delete' && op.payload?.sceneId) {
              w.scenes = w.scenes.filter((s) => String(s?.id) !== String(op.payload.sceneId));
            }
          }
          commitState(next, { source, render: true });
        };

        if (portal.kind === 'floor') {
          const plan = planFloorPortalTransfer({ portal, tokens: movers, mapPackage, scene: sourceScene });
          if (playerDrop) {
            // The player never submits a Token snapshot or a landing position.
            const ops = movers.map(token => ({ type: 'token.slabDrop',
              payload: { sceneId: sourceScene.id, tokenId: token.id, portalId: portal.id } }));
            await api.world.performOperations(ops, { source: 'portal:floor', kind: 'world' });
            // Each individual drop lands at the breach, without the GM party spread.
            if (movers.length > 1) plan.movedTokens = movers.flatMap(token =>
              planFloorPortalTransfer({ portal, tokens: [token], mapPackage, scene: sourceScene }).movedTokens);
          } else {
            await commitOps(plan.ops, 'portal:floor');
          }
          if (hasMultiFloorStack(mapPackage)) {
            api.floors.setActiveFloor(plan.targetFloorId);
          } else {
            renderScene();
          }
          const result = {
            ok: true,
            kind: 'floor',
            portalId: portal.id,
            reason: portal.reason || 'floor-transfer',
            sourceFloorId: portal.floorId,
            targetFloorId: plan.targetFloorId,
            targetElevationMeters: plan.targetElevationMeters,
            movedTokens: plan.movedTokens,
            ...(plan.fallHeightMeters !== undefined ? { fallHeightMeters: plan.fallHeightMeters } : {}),
          };
          emit('portal:used', result);
          return result;
        }

        const { ops, result } = await planScenePortalTransfer({
          world, portal, sourceScene, mapPackage, movers, loadPortalMap, options,
        });
        if (state?.preferences?.worldV2 !== world) {
          throw Object.assign(new Error('场景已更新，请重新点击门口'), { code: 'portal_scene_changed' });
        }
        await commitOps(ops, 'portal:scene');
        if (result.targetSceneId === String(state?.preferences?.worldV2?.activeSceneId)
          && hasMultiFloorStack(mapPackage) && listMapFloors(mapPackage).some(floor => floor.id === result.targetFloorId)) {
          api.floors.setActiveFloor(result.targetFloorId);
        }
        emit('portal:used', result);
        return result;
      },
    }),
    on,
    emit,
    registerTool(tool) { tool?.register?.(api); },
    destroy() {
      if (destroyed) return false;
      destroyed = true;
      subscriptions.abort();
      if (container.rpgMapApp === api) delete container.rpgMapApp;
      persistence.cancel();
      persistNow();
      persistence.dispose();
      viewportScheduler.dispose();
      map.off('zoomend resize',syncScale);
      ruler.remove();
      mapPresentation.destroy();
      sceneRenderer.dispose?.();
      map.remove();
      container.replaceChildren();
      return true;
    },
  };

  registerRuntimeStateReader(api, () => state);
  remoteWorldIsolation = runtimeAdapters.isolation({ persistence, getState: () => state,
    restoreState(localState) { state = localState; stateRevision += 1; trustedSaveRevision = null; } });
  on('multiplayer:capabilities', () => {
    if (!remoteWorldIsolation.updateConnection(readConnectionState(api))) return;
    renderScene();
    emit('state:import', { source: 'offline:resume', persist: false, state: clone(state) });
  });
  container.rpgMapApp = api;
  fitInitialView(false);
  for (const tool of tools) tool?.register?.(api);
  renderScene();
  if (loaded.notice) showToast(loaded.notice.message, loaded.notice.type);
  emit('runtime:ready', { worldAuthority: 'World.scenes[].tokens[]' });
  return api;
}
