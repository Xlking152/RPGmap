import { readConnectionState } from "../multiplayer/connection-state.js";
import L from 'leaflet';
import { worldToLatLng } from './geometry.js';
import { featureBounds } from './feature-selection.js';
import {
  commitResetSceneEvent,
  commitRestoreEvent,
  deriveSceneState,
  undoLastSceneEvent,
} from './state.js';
import {
  exportRuntimeState,
  prepareRuntimeState,
  validateRuntimeState,
} from './runtime-state.js';
import { createMapPresentation } from '../render/map-presentation.js';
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
  buildLazyTemplateInstanceScene,
  findExistingTemplateInstance,
  findScenePortal,
  isLazyTemplatePortal,
  isTemplateInstanceScene,
  listScenePortals,
  followsPortalParty,
  planFloorPortalTransfer,
  planTemplateInstanceExit,
  resolvePortalTargetScene,
  resolveRegionBundleTemplateScene,
  validatePortalUse,
} from './portals.js';
import { resolveActorDisposition } from '../actor/classification.js';

const MAX_SAVE_FILE_BYTES = 5 * 1024 * 1024;

const clone = structuredClone;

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
    maxZoom: 5,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 90,
    doubleClickZoom: false,
    attributionControl: false,
    preferCanvas: false,
  });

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
  L.svgOverlay(baseSvg, baseBounds, { pane: 'basePane', interactive: false }).addTo(map);
  const gridLayer = L.layerGroup([], { pane: 'gridPane' }).addTo(map);
  let activeFloorId = primaryFloorId(mapPackage);
  let roofMode = 'auto';
  let latestVisibilityPolygons = [];
  let latestPeekPolygons = [];

  function computeFloorViewState() {
    if (!hasMultiFloorStack(mapPackage)) {
      return { activeFloorId, roofMode, hiddenZoneIds: new Set(), peekPolygons: [] };
    }
    const world = state?.preferences?.worldV2;
    const activeScene = world?.scenes?.find((s) => String(s?.id) === String(world.activeSceneId));
    const tokens = Array.isArray(activeScene?.tokens) ? activeScene.tokens : [];
    const selectedIds = new Set(api?.selection?.getSelectedTokenIds?.() || []);
    const observerTokens = selectedIds.size
      ? tokens.filter((t) => selectedIds.has(String(t?.id)))
      : tokens.filter((t) => t?.placement === 'map' && !t?.hidden && t?.visibility?.mode !== 'gm');
    const observerPoints = observerTokens
      .filter((t) => t?.placement === 'map')
      .map((t) => ({
        x: Number(t.x),
        y: Number(t.y),
        floorId: resolveTokenFloorId(t, mapPackage, primaryFloorId(mapPackage)),
      }));
    const { zones, hiddenZoneIds } = evaluateRoofAutoHideZones({
      mapPackage,
      activeFloorId,
      observerPoints,
      visibilityPolygons: latestVisibilityPolygons,
      forceMode: roofMode,
    });
    const peekPolygons = roofMode === 'auto' && latestPeekPolygons.length
      ? computeRoofPeekPolygons({ mapPackage, zones, hiddenZoneIds, visibilityPolygons: latestPeekPolygons })
      : [];
    return { activeFloorId, roofMode, hiddenZoneIds, peekPolygons };
  }

  const sceneRenderer = createSceneRenderer({
    baseSvg,
    mapPackage,
    getSceneEvents: () => state?.sceneEvents || [],
    getDamagePreview: () => api.sceneAreas?.getPreview?.() || null,
    getFloorViewState: computeFloorViewState,
  });
  const mapPresentation = createMapPresentation({ map, baseSvg, mapPackage });

  function emit(type, detail) {
    bus.dispatchEvent(new CustomEvent(type, { detail }));
  }

  function on(type, listener) {
    bus.addEventListener(type, listener);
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
    const zoom = map.getZoom();
    if (zoom >= 2.5) return 1;
    if (zoom >= 1.2) return 5;
    if (zoom >= 0) return 20;
    if (zoom >= -1.5) return 100;
    return 500;
  }

  const renderGrid = createMapGridRenderer({ map, mapPackage, layer: gridLayer, leaflet: L, getSpacing: gridSpacing });
  const viewportScheduler = createMapViewportScheduler({ map, presentation: mapPresentation, renderGrid });

  function renderScene() {
    if (destroyed) return;
    sceneRenderer.render();
    viewportScheduler.schedule();
  }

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
    elements.map.style.cursor = ['inspect', 'aoe'].includes(currentTool) ? 'crosshair' : '';
    emit('tool:change', { tool: currentTool });
    return currentTool;
  }

  function getTool() {
    return currentTool;
  }

  function normalizeState(nextState) {
    return validateRuntimeState(nextState, { mapPackage, ruleset });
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
        const positionOnly = fields?.length && fields.every(field => ['x', 'y', 'elevationMeters'].includes(field));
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
    state = applyDocumentChanges(state, changes, { updatedAt });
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
    const blob = api.content
      ? await (await import('../content/archive.js')).exportContentArchive(payload, api.content)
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
      getRoofMode: () => roofMode,
      getState: () => computeFloorViewState(),
      setActiveFloor(floorId) {
        const floors = listMapFloors(mapPackage);
        if (!floors.length) return activeFloorId;
        const target = floors.find((f) => f.id === String(floorId));
        if (!target || target.id === activeFloorId) return activeFloorId;
        activeFloorId = target.id;
        renderScene();
        emit('floor:change', { activeFloorId, roofMode });
        return activeFloorId;
      },
      setRoofMode(mode) {
        const next = ['auto', 'show-roof', 'reveal-interior'].includes(mode) ? mode : 'auto';
        if (next === roofMode) return roofMode;
        roofMode = next;
        renderScene();
        emit('floor:change', { activeFloorId, roofMode });
        return roofMode;
      },
      updateVisibilityPolygons(polygons = []) {
        latestVisibilityPolygons = Array.isArray(polygons) ? polygons : [];
        if (hasMultiFloorStack(mapPackage)) renderScene();
      },
      updatePeekPolygons(polygons = []) {
        latestPeekPolygons = Array.isArray(polygons) ? polygons : [];
        if (hasMultiFloorStack(mapPackage)) renderScene();
      },
      syncFromToken(token) {
        if (!hasMultiFloorStack(mapPackage) || !token) return;
        const target = resolveTokenFloorId(token, mapPackage, primaryFloorId(mapPackage));
        if (target && target !== activeFloorId) {
          activeFloorId = target;
          renderScene();
          emit('floor:change', { activeFloorId, roofMode });
        }
      },
      getDynamicPortals() {
        const sceneState = deriveSceneState(state?.sceneEvents || []);
        return deriveDynamicSlabBreachPortals(sceneState.floorSlabHits || [], mapPackage);
      },
    }),
    portals: Object.freeze({
      list(floorId = null) {
        const world = state?.preferences?.worldV2;
        const scene = world?.scenes?.find((s) => String(s?.id) === String(world.activeSceneId)) || { sceneEvents: state?.sceneEvents || [] };
        return listScenePortals({ mapPackage, scene, floorId });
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
        const canControlToken = playerDrop && typeof api.multiplayer?.canControlToken === 'function'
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
        if (!playerDrop && options.includeCompanions !== false && movers.length) {
          const moverIds = new Set(movers.map((t) => String(t.id)));
          const moverActorIds = new Set(movers.map((t) => String(t.actorId)));
          const controllers = new Set(movers.flatMap((t) => (t.controllerUserIds || []).map(String)));
          for (const tok of sourceTokens) {
            if (!tok || moverIds.has(String(tok.id)) || tok.actorLink !== false) continue;
            const actor = actorsById.get(String(tok.actorId));
            if (!actor || resolveActorDisposition(actor, tok) !== 'friendly') continue;
            const sameFloor = resolveTokenFloorId(tok, mapPackage, primaryFloorId(mapPackage))
              === String(portal.floorId || primaryFloorId(mapPackage));
            if (!sameFloor) continue;
            if (followsPortalParty(tok, actor, moverActorIds, controllers)) {
              moverIds.add(String(tok.id));
              movers.push(tok);
            }
          }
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
          requireAllInRange: playerDrop || options.requireAllInRange === true,
        });
        if (!validation.valid) {
          throw Object.assign(new Error(validation.reason), {
            code: validation.code,
            distanceMeters: validation.distanceMeters,
            radiusMeters: validation.radiusMeters,
          });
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

        // Cross-scene portal (including lazy template instantiation & clean recycling)
        let targetScene = resolvePortalTargetScene({ world, portal, sourceScene, explicitTargetSceneId: options.targetSceneId });
        let targetMap = options.targetMapPackage || null;
        let templateCreated = false;
        const ops = [];

        if (!targetScene && isLazyTemplatePortal(portal)) {
          targetScene = findExistingTemplateInstance(world, sourceScene, portal);
          if (!targetScene) {
            if (!targetMap && typeof options.loadTemplateMapPackage === 'function') {
              targetMap = await options.loadTemplateMapPackage(portal);
            }
            const templateScene = resolveRegionBundleTemplateScene(world, sourceScene, portal);
            if (!targetMap && templateScene?.mapPackage && loadPortalMap) {
              targetMap = await loadPortalMap(templateScene.mapPackage);
            }
            if (!targetMap && portal.templateSceneKey && sourceScene.bundleGroupId) {
              throw Object.assign(new Error('找不到区域房间模板'), { code: 'map_package_not_found' });
            }
            targetMap ??= mapPackage;
            targetScene = buildLazyTemplateInstanceScene({
              world,
              sourceScene,
              portal,
              templateMapPackage: targetMap,
              templateScene,
            });
            ops.push({ type: 'scene.upsert', payload: { scene: targetScene } });
            templateCreated = true;
          }
        }
        if (!targetScene) {
          throw Object.assign(new Error(`找不到传送门目标场景：${portal.targetSceneId || portal.targetSceneKey || portal.targetMapId}`), { code: 'scene_not_found' });
        }
        if (!targetMap && loadPortalMap && targetScene.mapPackage) targetMap = await loadPortalMap(targetScene.mapPackage);
        if (!targetMap) {
          targetMap = (String(targetScene.mapPackage?.id) === String(mapPackage.id) ? mapPackage : null)
            || { width: mapPackage.width, height: mapPackage.height, metersPerUnit: mapPackage.metersPerUnit || 1, features: [] };
        }

        const targetTokens = Array.isArray(targetScene.tokens) ? targetScene.tokens : [];
        const existingByActor = new Map();
        for (const tok of targetTokens) {
          if (tok.actorLink !== false && tok.actorId != null && !existingByActor.has(String(tok.actorId))) {
            existingByActor.set(String(tok.actorId), tok);
          }
        }

        const spawnId = portal.targetSpawnPointId || portal.targetSpawnId;
        const spawnPoint = (spawnId && Array.isArray(targetMap.spawnPoints)
          ? targetMap.spawnPoints.find((sp) => String(sp.id) === String(spawnId))
          : null) || {
          x: Number.isFinite(Number(portal.targetX)) ? Number(portal.targetX) : (Number(targetMap.width) || 20) / 2,
          y: Number.isFinite(Number(portal.targetY)) ? Number(portal.targetY) : (Number(targetMap.height) || 20) / 2,
          elevationMeters: Number.isFinite(Number(portal.targetElevationMeters)) ? Number(portal.targetElevationMeters) : 0,
          radiusMeters: 4.5,
          defaultFormation: 'compact',
        };
        const targetFloorId = portal.targetFloorId || primaryFloorId(targetMap);
        const metersPerUnit = Math.max(1e-6, Number(targetMap.metersPerUnit) || 1);
        const ringStep = (spawnPoint.defaultFormation === 'spread' ? 3.0 : 1.5) / metersPerUnit;
        const maxW = Number(targetMap.width) || 0;
        const maxH = Number(targetMap.height) || 0;
        const slots = movers.map((_, i) => {
          if (i === 0) return { x: spawnPoint.x, y: spawnPoint.y, elevationMeters: spawnPoint.elevationMeters || 0, rotation: 0 };
          const a = ((i - 1) * Math.PI * 2) / Math.max(1, movers.length - 1);
          const rx = spawnPoint.x + Math.cos(a) * ringStep;
          const ry = spawnPoint.y + Math.sin(a) * ringStep;
          return {
            x: maxW > 0 ? Math.max(0.5, Math.min(maxW - 0.5, rx)) : rx,
            y: maxH > 0 ? Math.max(0.5, Math.min(maxH - 0.5, ry)) : ry,
            elevationMeters: spawnPoint.elevationMeters || 0,
            rotation: 0,
          };
        });

        const moverIds = new Set(movers.map((t) => String(t.id)));
        const remaining = sourceTokens.filter((t) => !moverIds.has(String(t?.id)));
        const exitPlan = planTemplateInstanceExit({
          world,
          leavingScene: sourceScene,
          remainingTokens: remaining,
          actorsById,
          targetScene,
        });
        const transferOps = [];
        const migratedTokens = [];
        for (let i = 0; i < movers.length; i += 1) {
          const srcTok = movers[i];
          const isLinked = srcTok.actorLink !== false;
          const existing = isLinked ? existingByActor.get(String(srcTok.actorId)) : null;
          const nextId = existing ? String(existing.id) : String(srcTok.id);
          const slot = slots[i] || { x: spawnPoint.x, y: spawnPoint.y, elevationMeters: spawnPoint.elevationMeters || 0, rotation: 0 };
          const nextToken = {
            ...clone(existing || srcTok),
            id: nextId,
            actorId: String(srcTok.actorId),
            actorLink: isLinked,
            actorDelta: isLinked ? null : clone(srcTok.actorDelta || {}),
            placement: 'map',
            featureId: null,
            floorId: targetFloorId,
            x: slot.x,
            y: slot.y,
            elevationMeters: Number.isFinite(Number(portal.targetElevationMeters)) ? Number(portal.targetElevationMeters) : (slot.elevationMeters ?? 0),
            rotation: slot.rotation ?? srcTok.rotation ?? 0,
          };
          transferOps.push({ type: 'token.delete', payload: { sceneId: String(sourceScene.id), tokenId: String(srcTok.id) } });
          transferOps.push({ type: 'token.upsert', payload: { sceneId: String(targetScene.id), token: nextToken } });
          migratedTokens.push({
            tokenId: nextId,
            actorId: String(srcTok.actorId),
            floorId: targetFloorId,
            x: nextToken.x,
            y: nextToken.y,
            elevationMeters: nextToken.elevationMeters,
            reused: Boolean(existing),
          });
        }

        ops.push(...(exitPlan.preOps || []));
        ops.push(...transferOps);
        ops.push({ type: 'scene.activate', payload: { sceneId: String(targetScene.id) } });
        ops.push(...(exitPlan.postOps || []));

        await commitOps(ops, 'portal:scene');
        if (String(targetScene.mapPackage?.id) === String(mapPackage.id) && hasMultiFloorStack(mapPackage)) {
          api.floors.setActiveFloor(targetFloorId);
        }
        const result = {
          ok: true,
          kind: 'scene',
          portalId: portal.id,
          sourceSceneId: String(sourceScene.id),
          targetSceneId: String(targetScene.id),
          targetFloorId,
          migratedTokens,
          templateInstance: {
            created: templateCreated,
            recycled: exitPlan.recycled,
            retained: exitPlan.retained,
            reason: templateCreated ? 'lazy-cloned' : exitPlan.reason,
            sceneId: templateCreated ? String(targetScene.id) : (isTemplateInstanceScene(sourceScene) ? String(sourceScene.id) : null),
          },
        };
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
      persistence.cancel();
      persistNow();
      persistence.dispose();
      viewportScheduler.dispose();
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
