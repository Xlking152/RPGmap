import { readConnectionState } from "../multiplayer/connection-state.js";
import { FOG_CELL_SIZE_METERS, normalizeFogState, mergeSpans } from './fog.js';
import { computeVisibilityRowsAsync } from './visibility.js';
import { sceneVisionContext, releaseVisionContexts } from './context.js';
import { createVisionBackground } from './background.js';
import { createVisionViewport, visionZoomTransform } from './viewport.js';
import { createFogFinish } from './fog-finish.js';
import { createContinuousMaskRenderer, copyViewportCanvas, sightCoversViewport } from './mask-renderer.js';
import { readRuntimeState } from '../engine/state-access.js';
import { ruleProfile } from '../ruleset/execution-profile.js';
import { classifyVisionChange, tokenVisionLight, visionStatusTargets, visionScene as runtimeScene } from './invalidation.js';
import {
  sphereGroundRadiusMeters,
  visionIgnoresOcclusion,
} from '../spatial/kernel.js';
import { createLightSpillLayer } from './light-spill-layer.js';
import {
  ambientModeToSceneLighting,
  resolveSceneAmbientMode,
  resolveTokenMaxVisionMeters,
} from './lighting-model.js';

const FOG_PANE = 'fogVisionPane';
export const FOG_PALETTE = Object.freeze({
  unexplored: 'rgb(14,19,23)',
  explored: 'rgba(16,25,29,0.84)',
  vague: 'rgba(25,42,47,0.54)',
});
function independentScenePerception(ruleset) {
  return ruleProfile(ruleset)?.actorOnlyVision === true;
}

function exploredRows(fog, partyIds, floorId = null) {
  const byRow = new Map();
  const floorBucket = floorId && fog?.exploredByFloor && typeof fog.exploredByFloor === 'object'
    ? fog.exploredByFloor[String(floorId)]
    : null;
  const sourceMap = floorBucket && typeof floorBucket === 'object' ? floorBucket : fog?.exploredByParty;
  for (const partyId of partyIds) {
    const rows = sourceMap?.[String(partyId)]?.rows || {};
    for (const [row, spans] of Object.entries(rows)) {
      byRow.set(row, [...(byRow.get(row) || []), ...(Array.isArray(spans) ? spans : [])]);
    }
  }
  return new Map([...byRow].map(([row, spans]) => [row, mergeSpans(spans)]));
}

function mergeDirtyBounds(left, right) {
  if (left === null || right === null) return null;
  if (!left) return right;
  if (!right) return left;
  return {
    minX: Math.min(Number(left.minX), Number(right.minX)),
    minY: Math.min(Number(left.minY), Number(right.minY)),
    maxX: Math.max(Number(left.maxX), Number(right.maxX)),
    maxY: Math.max(Number(left.maxY), Number(right.maxY)),
  };
}

export function resolveVisionAudience(connected, serverAudience, localAudience) {
  return connected ? serverAudience || null : localAudience;
}

export function resolveLiveAudienceVision(audience, scene, sourceTokenId = undefined, visualPoint = null) {
  if (!audience || typeof audience !== 'object') return null;
  const requestedTokenId = sourceTokenId === undefined ? audience.source?.tokenId : sourceTokenId;
  const tokenId = String(requestedTokenId ?? '').trim();
  if (!tokenId) return { ...audience, source: null };
  const token = scene?.tokens?.find(item => String(item?.id ?? '') === tokenId);
  if (!token || token.placement !== 'map') return { ...audience, source: null };
  const visualX = Number(visualPoint?.x);
  const visualY = Number(visualPoint?.y);
  const visualElevation = Number(visualPoint?.elevationMeters);
  const hasVisualPoint = Number.isFinite(visualX) && Number.isFinite(visualY);
  return {
    ...audience,
    source: {
      ...(audience.source || {}),
      tokenId,
      x: hasVisualPoint ? visualX : Number(token.x),
      y: hasVisualPoint ? visualY : Number(token.y),
      elevationMeters: Number.isFinite(visualElevation)
        ? Math.max(0, visualElevation)
        : Number(token.elevationMeters) || 0,
    },
  };
}

export function createVisionFogSystem() {
  return Object.freeze({
    register(api) {
      if (!api?.map || api.vision) return;
      let snapshotRevision = -1, cachedState = null, cachedSubject = null, spatial = null;
      function visionState() {
        const revision = api.getStateRevision?.();
        if (!cachedState || revision === undefined || revision !== snapshotRevision) {
          cachedState = readRuntimeState(api); snapshotRevision = revision;
          cachedSubject = null; spatial = null;
        }
        return cachedState;
      }
      const documentNode = api.map.getContainer().ownerDocument || document;
      const multipleFloors = api.floors?.hasMultiFloor?.() === true;
      const readback = multipleFloors ? { willReadFrequently: true } : undefined;
      const continuousMasks = createContinuousMaskRenderer(documentNode, readback);
      const lightSpillLayer = createLightSpillLayer(api, documentNode);
      const pane = api.map.getPane?.(FOG_PANE) || api.map.createPane(FOG_PANE);
      pane.style.zIndex = '510';
      pane.style.pointerEvents = 'none';
      const createCanvas = (layer, blendMode = '') => {
        const canvas = documentNode.createElement('canvas');
        canvas.className = `rpgmap-vision-fog-canvas rpgmap-vision-fog-${layer} leaflet-zoom-animated`;
        canvas.dataset.fogLayer = layer;
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.position = 'absolute';
        canvas.style.transformOrigin = '0 0';
        canvas.style.pointerEvents = 'none';
        if (blendMode) canvas.style.mixBlendMode = blendMode;
        pane.append(canvas);
        return canvas;
      };
      const explorationCanvas = createCanvas('exploration-cache');
      explorationCanvas.style.display = 'none';
      const perceptionCanvas = createCanvas('perception');
      // This mask travels with the map. Zooming out or panning exposes
      // pixels beyond its old viewport until the next complete paint.
      perceptionCanvas.style.boxShadow = '0 0 0 3200vmax ' + FOG_PALETTE.unexplored;
      const finish = createFogFinish(api.map.getContainer());
      const canvases = [explorationCanvas, perceptionCanvas];
      let localSourceTokenId = null;
      let lastLocalVision = null;
      let localExploreChain = Promise.resolve();
      let explorationGeneration = 0;
      let connectedClearPending = false;
      let renderFrame = 0;
      let pendingDirtyBounds;
      let explorationDirty = true;
      let exploredDirty = true, exploredCache = [], exploredParties = '', exploredFogReference = null;
      let visibilityRowsCache = null;
      // Re-entering a stair landing can reuse the exact previous sight calculation.
      // Keys include source, coordinates, geometry, lighting, and observer abilities.
      const lastFloorViews = new Map();
      let displayedVisibilityFrame = null;
      // The floor image belongs to one worker answer only. It never
      // enters the per-floor cache, the world state or player projections.
      let roomImage = null, roomImageKey, roomRects, backdropRevision = 0;
      const prepareRooms = !!api.mapPackage?.interiorDetails?.length && typeof OffscreenCanvas === 'function';
      let visibilityBackground = createVisionBackground({ diagnostics: api.diagnostics });
      let visibilityPending = false;
      let latestVisibilityRequest = null;
      let visibilityGeneration = 0;
      let visibilityContext = '';
      let visibilitySignature = '';
      let visibilityAbort = null;
      let destroyed = false;
      let transitionPaused = false;
      let animatedZoom = null;
      const positionCanvases = () => {
        const transform = visionZoomTransform(api.map, api.mapPackage.height, animatedZoom);
        canvases.forEach(canvas => { canvas.style.transform = transform; });
      };

      function cancelVisibility() {
        visibilityGeneration += 1;
        roomImage?.bitmap.close();
        roomImage = null;
        visibilityRowsCache = null;
        displayedVisibilityFrame = null;
        latestVisibilityRequest = null;
        visibilitySignature = '';
        visibilityAbort?.abort();
        visibilityAbort = null;
        // Reject the old task and cancel its work, retaining the initialized
        // Worker for the next scene geometry rather than paying startup again.
        visibilityBackground?.cancel({ terminate: false });
      }

      function requestVisibility(request) {
        latestVisibilityRequest = request;
        if (visibilityPending) return;
        const next = latestVisibilityRequest;
        latestVisibilityRequest = null;
        visibilityPending = true;
        const generation = visibilityGeneration;
        const controller = new AbortController();
        visibilityAbort = controller;
        const run = async () => {
          if (!visibilityBackground) return computeVisibilityRowsAsync(next.input, { signal: controller.signal });
          const background = visibilityBackground;
          try { return await background.run(next.input); }
          catch (error) {
            if (destroyed || generation !== visibilityGeneration || controller.signal.aborted) throw error;
            background.dispose();
            if (visibilityBackground === background) visibilityBackground = null;
            return computeVisibilityRowsAsync(next.input, { signal: controller.signal });
          }
        };
        run().then(({frame, ...result}) => {
          if (destroyed || generation !== visibilityGeneration || controller.signal.aborted) {
            frame?.bitmap.close();
            return;
          }
          roomImage?.bitmap.close();
          roomImage = frame;
          roomImageKey = next.input.roomView?.key;
          // There is only one running task. Its completed frame is newer than
          // the displayed frame even when movement has queued a later sample;
          // source/geometry generations still reject invalidated results.
          visibilityRowsCache = { signature: next.signature, source: next.input.source,
            requestedAt: next.requestedAt, stateRevision: next.stateRevision, feedbackRecorded: false, ...result };
          if (multipleFloors && next.floorId) {
            lastFloorViews.set(next.floorId, visibilityRowsCache);
            if (lastFloorViews.size > 3) lastFloorViews.delete(lastFloorViews.keys().next().value);
          }
          // Replace the complete mask at the next frame, coalescing Worker,
          // animation, Fog and viewport updates into one atomic paint.
          scheduleRender(null);
        }).catch(error => {
          if (!destroyed && generation === visibilityGeneration && !controller.signal.aborted)
            api.showToast?.(error.message, 'error');
        }).finally(() => {
          if (visibilityAbort === controller) visibilityAbort = null;
          visibilityPending = false;
          if (!destroyed && !transitionPaused && latestVisibilityRequest && latestVisibilityRequest.signature !== visibilityRowsCache?.signature) {
            requestVisibility(latestVisibilityRequest);
          }
        });
      }
      const off = [];
      const retain = dispose => { if (typeof dispose === 'function') off.push(dispose); };

      function localVisionSubject() {
        if (!localSourceTokenId) return null;
        const world = visionState().preferences?.worldV2;
        if (cachedSubject?.tokenId === localSourceTokenId) return cachedSubject;
        const scene = world?.scenes?.find(item => String(item.id) === String(world.activeSceneId));
        const token = scene?.tokens?.find(item => String(item.id) === String(localSourceTokenId));
        const actor = token && world?.actors?.find(item => String(item.id) === String(token.actorId));
        if (!token || !actor || token.placement !== 'map') return null;
        const resolved = api.tokens?.resolveActor?.(token.id)?.actor || actor;
        const ambientMode = resolveSceneAmbientMode(scene);
        const sceneLighting = ambientModeToSceneLighting(ambientMode);
        const maxVisionMeters = resolveTokenMaxVisionMeters(token, scene);
        const descriptionLighting = api.ruleset?.vision?.usesSceneLighting
          ? sceneLighting
          : 'normal';
        const description = api.ruleset?.vision?.describe?.(resolved, {
          token, scene, lighting: descriptionLighting,
        }) || {};
        const legacyOverride = token.vision?.rangeOverrideMeters;
        const preciseOverride = token.vision?.preciseRangeOverrideMeters ?? legacyOverride;
        const vagueOverride = token.vision?.vagueRangeOverrideMeters ?? legacyOverride;
        let preciseRangeMeters = preciseOverride === null || preciseOverride === undefined
          ? Number(description.preciseRangeMeters ?? description.rangeMeters) || 0
          : Number(preciseOverride) || 0;
        let vagueRangeMeters = vagueOverride === null || vagueOverride === undefined
          ? Math.max(preciseRangeMeters, Number(description.vagueRangeMeters ?? preciseRangeMeters) || 0)
          : Math.max(preciseRangeMeters, Number(vagueOverride) || 0);
        const hasExplicitMaxVision = scene?.lighting?.ambientMode !== undefined || scene?.settings?.ambientMode !== undefined
          || token.maxVisionMeters !== undefined
          || scene?.defaultMaxVisionMeters !== undefined
          || scene?.lighting?.defaultMaxVisionMeters !== undefined;
        if (hasExplicitMaxVision) {
          preciseRangeMeters = Math.min(preciseRangeMeters || maxVisionMeters, maxVisionMeters);
          vagueRangeMeters = Math.min(vagueRangeMeters || maxVisionMeters, maxVisionMeters);
        }
        const capabilities = api.status?.resolveCapabilities?.({ tokenId: token.id }) || {};
        if (capabilities.visionPrecision === 'vague') {
          vagueRangeMeters = Math.max(vagueRangeMeters, preciseRangeMeters);
          preciseRangeMeters = 0;
        }
        return cachedSubject = {
          sceneId: String(scene.id), tokenId: String(token.id),
          x: Number(token.x),
          y: Number(token.y),
          elevationMeters: Number(token.elevationMeters) || 0,
          rangeMeters: preciseRangeMeters,
          preciseRangeMeters, vagueRangeMeters,
          maxVisionMeters,
          preciseGroundRangeMeters: sphereGroundRadiusMeters(preciseRangeMeters, token.elevationMeters) ?? 0,
          vagueGroundRangeMeters: sphereGroundRadiusMeters(vagueRangeMeters, token.elevationMeters) ?? 0,
          senses: structuredClone(description.senses || {}), lighting: sceneLighting, ambientMode,
          lineOfSightEnabled: true,
          partyId: actor.partyId ? String(actor.partyId) : null,
        };
      }

      function localVisionState() {
        const subject = localVisionSubject();
        if (!subject) return null;
        return {
          schemaVersion: 1,
          source: {
            tokenId: subject.tokenId, x: subject.x, y: subject.y,
            elevationMeters: subject.elevationMeters,
            rangeMeters: subject.rangeMeters,
            preciseRangeMeters: subject.preciseRangeMeters,
            vagueRangeMeters: subject.vagueRangeMeters,
            preciseGroundRangeMeters: subject.preciseGroundRangeMeters,
            vagueGroundRangeMeters: subject.vagueGroundRangeMeters,
            senses: subject.senses,
            lighting: subject.lighting,
            lineOfSightEnabled: subject.lineOfSightEnabled,
          },
          partyIds: subject.partyId ? [subject.partyId] : [],
          gmPreview: true,
        };
      }

      function queueLocalExploration(subject, previous = null) {
        if (previous && api.world?.queuesConfirmedExploration) return Promise.resolve(null);
        if (!subject?.partyId || subject.vagueGroundRangeMeters <= 0) return Promise.resolve(null);
        const generation = explorationGeneration;
        const payload = previous && previous.sceneId === subject.sceneId
          ? {
              sceneId: subject.sceneId, partyId: subject.partyId,
              visionSourceTokenId: subject.tokenId,
              from: { x: previous.x, y: previous.y, elevationMeters: previous.elevationMeters },
              to: { x: subject.x, y: subject.y, elevationMeters: subject.elevationMeters },
              radiusMeters: subject.vagueGroundRangeMeters,
            }
          : {
              sceneId: subject.sceneId, partyId: subject.partyId,
              visionSourceTokenId: subject.tokenId,
              x: subject.x, y: subject.y, elevationMeters: subject.elevationMeters,
              radiusMeters: subject.vagueGroundRangeMeters,
            };
        localExploreChain = localExploreChain.catch(() => null).then(() => {
          const current = localVisionSubject();
          if (generation !== explorationGeneration || readConnectionState(api)?.connected || !current
            || current.sceneId !== subject.sceneId || current.tokenId !== subject.tokenId) return null;
          return api.world.performOperations([
            { type: 'scene.fog.explore', payload },
          ], { source: 'vision:explore' });
        });
        return localExploreChain;
      }

      function confirmedSourceTokenId() {
        if (readConnectionState(api)?.connected) {
          return api.multiplayer?.getVisionSource?.() || null;
        }
        return localSourceTokenId;
      }

      function liveVisionState({ animated = true } = {}) {
        const state = visionState();
        const connected = readConnectionState(api)?.connected === true;
        const audience = resolveVisionAudience(connected, state.preferences?.audienceVision,
          connected ? null : localVisionState());
        const sourceTokenId = confirmedSourceTokenId();
        const visualPoint = animated && sourceTokenId
          ? api.renderer?.getVisualTokenPoint?.(sourceTokenId) || null
          : null;
        const scene = runtimeScene(state);
        const live = resolveLiveAudienceVision(audience, scene, sourceTokenId, visualPoint);
        if (!live?.source || !api.floors?.hasMultiFloor?.()) return live;
        const eye = scene.tokens.find(t => t.id===live.source.tokenId);
        if (!eye || api.floors.canObserve?.(eye)===false) return {...live,source:null};
        // A GM browsing another floor has no eye there. Never project the
        // previous observer onto that floor or record fog for the new view.
        if (api.floors.onActiveFloor?.(eye)===false)
          return api.floors.isBrowsing?.() ? null : {...live,source:null};
        return live;
      }

      function clearUnavailableConnectedSource() {
        if (!readConnectionState(api)?.connected || connectedClearPending) return;
        const tokenId = api.multiplayer?.getVisionSource?.();
        if (!tokenId) return;
        const scene = runtimeScene(visionState());
        const token = scene?.tokens?.find(item => String(item?.id ?? '') === String(tokenId));
        const canControl = token && token.placement === 'map'
          && api.multiplayer?.canControlToken?.(tokenId) === true;
        if (canControl) return;
        connectedClearPending = true;
        api.multiplayer.setVisionSource(null)
          .catch(error => api.showToast?.(error.message, 'error'))
          .finally(() => { connectedClearPending = false; });
      }

      function synchronizeLocalVision() {
        if (readConnectionState(api)?.connected || !localSourceTokenId) return false;
        const subject = localVisionSubject();
        if (!subject) {
          localSourceTokenId = null;
          lastLocalVision = null;
          api.emit?.('vision:source-change', { tokenId: null });
          return true;
        }
        const previous = lastLocalVision;
        const moved = previous
          && previous.tokenId === subject.tokenId
          && previous.sceneId === subject.sceneId
          && (previous.x !== subject.x || previous.y !== subject.y
            || previous.elevationMeters !== subject.elevationMeters);
        const changed = JSON.stringify(previous) !== JSON.stringify(subject);
        lastLocalVision = subject;
        if (moved) queueLocalExploration(subject, previous).catch(error => api.showToast?.(error.message, 'error'));
        return changed;
      }

      function render(dirtyBounds = null) {
        if (destroyed || transitionPaused || api.world?.isSceneTransitionPending?.()) return;
        const renderStarted = performance.now();
        const audience = liveVisionState();
        if (!audience) {
          lightSpillLayer?.clear();
          api.floors?.presentFieldMask?.(null);
          canvases.forEach(canvas => { canvas.hidden = true; });
          finish.reset();
          return;
        }
        const authoritativeScene = runtimeScene(visionState());
        const scene = api.occlusionEditor?.getPreviewScene?.(authoritativeScene) || authoritativeScene;
        if (!scene) return;
        canvases.forEach(canvas => { canvas.hidden = false; });
        const size = api.map.getSize();
        const dpr = Math.max(1, Math.min(2, Number(documentNode.defaultView?.devicePixelRatio) || 1));
        let resized = false;
        for (const canvas of canvases) {
          if (canvas.width !== Math.ceil(size.x * dpr) || canvas.height !== Math.ceil(size.y * dpr)) {
            resized = true;
            canvas.width = Math.ceil(size.x * dpr);
            canvas.height = Math.ceil(size.y * dpr);
            canvas.style.width = `${size.x}px`;
            canvas.style.height = `${size.y}px`;
          }
        }
        positionCanvases();
        // The label mask reads back the composited fog on level changes.
        // Keep both buffers CPU-readable so switching levels does not stall on the GPU.
        const exploration = explorationCanvas.getContext('2d', readback);
        const perception = perceptionCanvas.getContext('2d', readback);
        for (const context of [exploration, perception]) {
          context.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        const metersPerUnit = Math.max(0.000001, Number(api.mapPackage?.metersPerUnit) || 1);
        const cellUnits = FOG_CELL_SIZE_METERS / metersPerUnit;
        const activeFloorId = api.floors?.getActiveFloorId?.() || null;
        if (lightSpillLayer) {
          spatial ||= sceneVisionContext(api.mapPackage, scene, null, { floorId: activeFloorId, world: visionState().preferences?.worldV2 });
          lightSpillLayer.update({
            scene,
            observer: audience.source || null,
            maxVisionMeters: resolveTokenMaxVisionMeters(
              audience.source?.tokenId ? scene.tokens?.find(t => String(t.id) === String(audience.source.tokenId)) : null,
              scene,
            ),
            lights: spatial.lights,
            occluders: spatial.occluders,
            metersPerUnit,
            activeFloorId,
            geometryVersion: spatial.geometryVersion,
            lightVersion: spatial.lightVersion,
          });
        }
        const partyKey = JSON.stringify([audience.partyIds || [], activeFloorId]);
        if (exploredDirty || scene.fog !== exploredFogReference || partyKey !== exploredParties) {
          exploredCache = [...exploredRows(normalizeFogState(scene.fog), audience.partyIds || [], activeFloorId)];
          exploredParties = partyKey; exploredFogReference = scene.fog; exploredDirty = false; explorationDirty = true;
        }
        const rows = exploredCache;
        const viewport = createVisionViewport(api.map, api.mapPackage.height);
        const { zero, scaleX, scaleY } = viewport;
        const worldRect = viewport.rectangle;
        const rowMin = Math.floor(Math.min(-zero.y / scaleY, (size.y - zero.y) / scaleY) / cellUnits) - 1;
        const rowMax = Math.ceil(Math.max(-zero.y / scaleY, (size.y - zero.y) / scaleY) / cellUnits) + 1;
        const colMin = Math.floor(Math.min(-zero.x / scaleX, (size.x - zero.x) / scaleX) / cellUnits) - 1;
        const colMax = Math.ceil(Math.max(-zero.x / scaleX, (size.x - zero.x) / scaleX) / cellUnits) + 1;
        const clip = dirtyBounds && !resized
          ? worldRect(
              Number(dirtyBounds.minX), Number(dirtyBounds.minY),
              Number(dirtyBounds.maxX) - Number(dirtyBounds.minX),
              Number(dirtyBounds.maxY) - Number(dirtyBounds.minY),
            )
          : null;
        perception.save();
        if (clip) {
          const x = Math.max(0, Math.floor(clip.x) - 2);
          const y = Math.max(0, Math.floor(clip.y) - 2);
          const width = Math.min(size.x - x, Math.ceil(clip.width) + 4);
          const height = Math.min(size.y - y, Math.ceil(clip.height) + 4);
          perception.beginPath();
          perception.rect(x, y, Math.max(0, width), Math.max(0, height));
          perception.clip();
          perception.clearRect(x, y, Math.max(0, width), Math.max(0, height));
        } else {
          perception.clearRect(0, 0, size.x, size.y);
        }
        const drawRows = (context, rowEntries, rects) => {
          for (const [row, spans] of rowEntries) {
            if (Number(row) < rowMin || Number(row) > rowMax) continue;
            for (const [rawStart, rawEnd] of spans) {
              const start = Math.max(rawStart, colMin), end = Math.min(rawEnd, colMax);
              if (end < start) continue;
              const rect = worldRect(start * cellUnits, Number(row) * cellUnits, (end - start + 1) * cellUnits, cellUnits);
              // Adjacent cells must share one device edge: overdrawing translucent
              // memory by even one pixel produces stripes across the whole map.
              const x = Math.round(rect.x * dpr), y = Math.round(rect.y * dpr);
              const w = (Math.round((rect.x + rect.width) * dpr) - x) / dpr;
              const h = (Math.round((rect.y + rect.height) * dpr) - y) / dpr;
              context.fillRect(x / dpr, y / dpr, w, h);
              if (rects && rects.length <= 4096) rects.push(x / dpr, y / dpr, w, h);
            }
          }
        };
        const source = audience.source;
        const moving = source && api.renderer?.isTokenMoving?.(source.tokenId);
        let roomPainted = false;
        const drawCurrentCircle = (context, rawRange) => {
          const range = Number(rawRange) || 0;
          if (!source || range <= 0) return;
          const center = viewport.project(Number(source.x), Number(source.y));
          context.beginPath();
          context.arc(center.x, center.y, Math.abs(range / metersPerUnit * scaleX), 0, Math.PI * 2);
          context.fill();
        };
        let currentPrepared = false;
        const drawCurrent = (context, rawRange, kind) => {
          const rangeMeters = Number(rawRange) || 0;
          if (!source || rangeMeters <= 0) return;
          spatial ||= sceneVisionContext(api.mapPackage, scene, null, { floorId: activeFloorId, world: visionState().preferences?.worldV2 });
          const { lights, occluders, geometryVersion, lightVersion } = spatial;
          const ignoresOcclusion = visionIgnoresOcclusion(source);
          if ((!source.lineOfSightEnabled || ignoresOcclusion) && (kind !== 'precise'
            || ((source.lighting || 'normal') === 'normal' && !lights.length))) {
            drawCurrentCircle(context, rangeMeters); return;
          }
          if (!currentPrepared) {
            currentPrepared = true;
            const contextKey = JSON.stringify({ geometryVersion, lightVersion, tokenId: confirmedSourceTokenId(),
              ...source, x: undefined, y: undefined });
            if (contextKey !== visibilityContext) {
              visibilityContext = contextKey;
              cancelVisibility();
            }
            const signature = contextKey + ':' + source.x + ':' + source.y;
            const signatureChanged = signature !== visibilitySignature;
            visibilitySignature = signature;
            const prior = lastFloorViews.get(activeFloorId);
            if (!visibilityRowsCache && prior?.signature === signature) {
              visibilityRowsCache = { ...prior, stateRevision: api.getStateRevision?.() ?? null, feedbackRecorded: true };
            }
            if (!visibilityRowsCache || visibilityRowsCache.signature !== signature) {
              const input = { kind: 'visibility', source, occluders, lights, ignoresOcclusion, continuous: true,
                contextVersion: geometryVersion, lightVersion,
                map: { width: api.mapPackage.width, height: api.mapPackage.height, metersPerUnit } };
              if (roomKey) input.roomView = { key: roomKey, width:size.x, height:size.y, dpr,
                scaleX, scaleY, zero, rects:roomRects, palette:FOG_PALETTE, radiusUnits:rangeMeters / metersPerUnit };
              if (signatureChanged || (!visibilityPending && !latestVisibilityRequest))
                requestVisibility({ signature, input, floorId: activeFloorId, requestedAt: performance.now(), stateRevision: api.getStateRevision?.() ?? null });
            }
            api.diagnostics?.record('vision.cacheHit', spatial.cacheHit ? 1 : 0);
            api.diagnostics?.record('vision.cacheSize', spatial.cacheSize);
          }
          // While the next position is computing, keep the last complete mask
          // for this context. Context/source changes already clear the cache.
          // This avoids an all-fog frame between movement samples.
          if (visibilityRowsCache) {
            if (context===perception && roomKey && roomImage && roomImageKey === roomKey) {
              context.globalCompositeOperation = 'copy';
              copyViewportCanvas(context, roomImage.bitmap, size.x, size.y, dpr);
              roomPainted = true;
              return;
            }
            const geometry = visibilityRowsCache.continuous;
            if (geometry && !geometry.fallback && !(kind === 'precise' && geometry.illumination.regions.some(region => region.fallback))) {
              continuousMasks.draw(context, { key: `${kind}:${rangeMeters}:${visibilityRowsCache.signature}:${zero.x}:${zero.y}:${scaleX}:${scaleY}:${size.x}:${size.y}:${dpr}`, geometry, source: visibilityRowsCache.source,
                lightingKey: `${geometryVersion}:${lightVersion}:${zero.x}:${zero.y}:${scaleX}:${scaleY}:${size.x}:${size.y}:${dpr}`,
                radiusUnits: rangeMeters / metersPerUnit, kind, viewport, width: size.x, height: size.y, dpr });
            } else drawRows(context, visibilityRowsCache[kind] || []);
          }
        };

        if (explorationDirty || resized) {
          backdropRevision++;
          roomRects = prepareRooms ? [] : null;
          exploration.clearRect(0, 0, size.x, size.y);
          exploration.globalCompositeOperation = 'source-over';
          exploration.fillStyle = FOG_PALETTE.unexplored;
          exploration.fillRect(0, 0, size.x, size.y);
          exploration.globalCompositeOperation = 'destination-out';
          exploration.fillStyle = '#000';
          drawRows(exploration, rows, roomRects);
          exploration.globalCompositeOperation = 'source-over';
          exploration.fillStyle = FOG_PALETTE.explored;
          drawRows(exploration, rows);
          explorationDirty = false;
        }

        perception.globalCompositeOperation = 'source-over';
        copyViewportCanvas(perception, explorationCanvas, size.x, size.y, dpr);
        const preciseRange = Number(source?.preciseGroundRangeMeters ?? source?.preciseRangeMeters ?? source?.rangeMeters) || 0;
        const vagueRange = Number(source?.vagueGroundRangeMeters ?? source?.vagueRangeMeters ?? source?.rangeMeters) || 0;
        // With full ambient precision, the precise pass clears every vague
        // pixel inside the same range. Avoid constructing and tinting that
        // completely overwritten mask, without changing either sight range.
        const preciseCoversVague = preciseRange >= vagueRange && source?.lighting === 'normal';
        // OffscreenCanvas and the document differ at antialiased circle
        // boundaries. Only transfer full, aligned, daylight room frames.
        // Large backing stores and complex fog lists use the local path.
        const roomKey = preciseCoversVague && roomRects?.length <= 4096
          && Number.isInteger(size.x * dpr) && Number.isInteger(size.y * dpr)
          && size.x * size.y * dpr * dpr <= 3000000
          && sightCoversViewport(viewport, source, preciseRange / metersPerUnit, size.x, size.y, dpr)
          ? [activeFloorId,backdropRevision,zero.x,zero.y,scaleX,scaleY,size.x,size.y,dpr].join(':') : null;
        if (!preciseCoversVague) {
          perception.globalCompositeOperation = 'destination-out';
          perception.fillStyle = '#000';
          drawCurrent(perception, vagueRange, 'vague');
          perception.globalCompositeOperation = 'source-over';
          perception.fillStyle = FOG_PALETTE.vague;
          drawCurrent(perception, vagueRange, 'vague');
        }
        perception.globalCompositeOperation = 'destination-out';
        perception.fillStyle = '#000';
        drawCurrent(perception, preciseRange, 'precise');
        if(scene.fields?.length)api.floors?.presentFieldMask?.(ctx=>drawCurrent(ctx,preciseRange,'precise'));
        perception.globalCompositeOperation = 'source-over';
        if (roomPainted) finish.updateLabels(moving ? null : roomImage.labels, size.x, size.y);
        else finish.paint(perception, perceptionCanvas, size.x, size.y, moving);
        perception.restore();
        if (visibilityRowsCache && !visibilityRowsCache.feedbackRecorded) {
          visibilityRowsCache.feedbackRecorded = true;
          api.diagnostics?.record('vision.feedback', performance.now() - visibilityRowsCache.requestedAt);
        }
        if (visibilityRowsCache) displayedVisibilityFrame = visibilityRowsCache;
        api.diagnostics?.record('vision.draw', performance.now() - renderStarted);
      }

      function scheduleRender(dirtyBounds = null) {
        if (destroyed || transitionPaused || api.world?.isSceneTransitionPending?.()) return;
        pendingDirtyBounds = pendingDirtyBounds === undefined
          ? dirtyBounds
          : mergeDirtyBounds(pendingDirtyBounds, dirtyBounds);
        if (renderFrame) return;
        const requestFrame = documentNode.defaultView?.requestAnimationFrame || (callback => setTimeout(callback, 16));
        renderFrame = requestFrame(flushScheduledRender);
      }

      function flushScheduledRender() {
        if (renderFrame) {
          const cancelFrame = documentNode.defaultView?.cancelAnimationFrame || clearTimeout;
          cancelFrame(renderFrame);
          renderFrame = 0;
        }
        const bounds = pendingDirtyBounds;
        pendingDirtyBounds = undefined;
        if (!destroyed) render(bounds);
      }

      api.vision = {
        refreshStreetMask() { scheduleRender(null); },
        async setSource(tokenId = null) {
          cachedSubject = null;
          exploredDirty = true;
          explorationGeneration += 1;
          lastFloorViews.clear();
          cancelVisibility();
          if (readConnectionState(api)?.connected) return api.multiplayer.setVisionSource(tokenId);
          localSourceTokenId = tokenId == null ? null : String(tokenId);
          const subject = localVisionSubject();
          if (localSourceTokenId && !subject) {
            localSourceTokenId = null;
            lastLocalVision = null;
            const error = new Error('Vision source Token is unavailable in the active Scene');
            error.code = 'vision_source_unavailable';
            throw error;
          }
          api.emit?.('vision:source-change', { tokenId: localSourceTokenId });
          lastLocalVision = subject;
          if (subject) queueLocalExploration(subject).catch(error => { if (!destroyed) api.showToast?.(error.message, 'error'); });
          scheduleRender();
          return { tokenId: localSourceTokenId };
        },
        getSource() {
          return confirmedSourceTokenId();
        },
        getVisibleRegion() {
          return structuredClone(liveVisionState()?.source || null);
        },
        readMapAudience() {
          return structuredClone(liveVisionState({ animated: false }));
        },
        getFeedbackState() {
          // A later Worker completion can be waiting for RAF while the prior
          // complete frame remains on Canvas. Report the frame actually drawn.
          const feedback = displayedVisibilityFrame || visibilityRowsCache;
          if (!feedback) return null;
          const { signature, source, requestedAt, stateRevision, feedbackRecorded } = feedback;
          return { signature, source: structuredClone(source), requestedAt, stateRevision, rendered: feedbackRecorded === true };
        },
        routeKnowledge(){
          const audience=liveVisionState({animated:false});
          const scene=runtimeScene(visionState());
          const floor=api.floors?.getActiveFloorId?.();
          const rows=exploredRows(normalizeFogState(scene?.fog),audience?.partyIds||[],floor);
          return (x,y)=>rows.get(String(y))?.some(([a,b])=>x>=a&&x<=b)===true;
        },
        getExplored(partyId) {
          return structuredClone(normalizeFogState(runtimeScene(visionState())?.fog).exploredByParty[String(partyId)] || { rows: {} });
        },
        resetExplored(partyId, { sceneId = null } = {}) {
          return api.world.performOperations([{ type: 'scene.fog.reset', payload: {
            sceneId: sceneId || api.world.get().activeSceneId, partyId,
          } }], { source: 'scene.fog.reset' });
        },
        hideExplored(partyId, circle, { sceneId = null } = {}) {
          return api.world.performOperations([{ type: 'scene.fog.hide', payload: {
            sceneId: sceneId || api.world.get().activeSceneId, partyId, ...circle,
          } }], { source: 'scene.fog.hide' });
        },
        render,
      };
      retain(api.selection?.subscribe?.(snapshot => {
        if (!['single', 'add', 'replace', 'external-replace'].includes(String(snapshot?.reason || ''))) return;
        const tokenId = snapshot?.primaryId;
        if (!tokenId) return;
        const multiplayer = readConnectionState(api);
        const canControl = !multiplayer?.connected
          || api.multiplayer?.canControlToken?.(tokenId) === true;
        if (!canControl) return;
        api.vision.setSource(tokenId).catch(error => api.showToast?.(error.message, 'error'));
      }));
      let observedState = visionState();
      let observedSourceTokenId = confirmedSourceTokenId();
      const eventDetail = event => event?.detail || event || {};
      function observeStateChange(changeSet = null) {
        const next = readRuntimeState(api);
        const sourceTokenId = confirmedSourceTokenId();
        const invalidation = classifyVisionChange({ beforeState: observedState, afterState: next,
          changeSet, sourceTokenId, previousSourceTokenId: observedSourceTokenId,
          connected: readConnectionState(api)?.connected === true });
        cachedState = next;
        snapshotRevision = api.getStateRevision?.();
        // Ruleset descriptions receive the Scene, including its ambient light.
        const samePerceptionContext = !invalidation.unknown && independentScenePerception(api.ruleset)
          && runtimeScene(observedState)?.settings === runtimeScene(next)?.settings;
        if (invalidation.sourceChanged || invalidation.spatialChanged && !samePerceptionContext) cachedSubject = null;
        if (invalidation.spatialChanged) spatial = null;
        if (invalidation.exploredChanged) { exploredDirty = true; explorationDirty = true; }
        else if (exploredFogReference === runtimeScene(observedState)?.fog) {
          // A different party's COW Fog branch must not force normalization or
          // repainting our unchanged exploration during the next animation.
          exploredFogReference = runtimeScene(next)?.fog || null;
        }
        if (invalidation.resetVisibility) cancelVisibility();
        observedState = next;
        observedSourceTokenId = sourceTokenId;
        const changed = (invalidation.sourceChanged || invalidation.spatialChanged) && synchronizeLocalVision();
        clearUnavailableConnectedSource();
        if (changed || invalidation.render) scheduleRender(invalidation.dirtyBounds);
      }
      retain(api.on?.('state:commit', event => observeStateChange(eventDetail(event).changeSet)));
      for (const eventName of ['scene:switch-starting', 'scene:reset-starting']) {
        retain(api.on?.(eventName, () => {
          transitionPaused = true; explorationGeneration++;
          lastFloorViews.clear();
          cancelVisibility(); cachedSubject = null; spatial = null;
          if (renderFrame) {
            const cancelFrame = documentNode.defaultView?.cancelAnimationFrame || clearTimeout;
            cancelFrame(renderFrame); renderFrame = 0;
          }
          pendingDirtyBounds = undefined;
        }));
      }
      const resumeSceneVisibility = () => {
        transitionPaused = false;
        cachedState = readRuntimeState(api); snapshotRevision = api.getStateRevision?.();
        cachedSubject = null; spatial = null;
        observedState = cachedState; observedSourceTokenId = confirmedSourceTokenId();
        synchronizeLocalVision(); clearUnavailableConnectedSource();
        exploredDirty = true; explorationDirty = true;
        scheduleRender();
      };
      for (const eventName of ['scene:switch-complete', 'scene:switch-failed', 'scene:environment-reset', 'scene:cleared', 'scene:reset-failed']) {
        retain(api.on?.(eventName, resumeSceneVisibility));
      }
      for (const eventName of ['state:import', 'scene:activate']) {
        retain(api.on?.(eventName, () => {
          transitionPaused = false;
          explorationGeneration += 1;
          lastFloorViews.clear();
          cancelVisibility();
          cachedState = readRuntimeState(api); snapshotRevision = api.getStateRevision?.();
          cachedSubject = null; spatial = null;
          observedState = cachedState; observedSourceTokenId = confirmedSourceTokenId();
          synchronizeLocalVision();
          clearUnavailableConnectedSource();
          exploredDirty = true; explorationDirty = true;
          scheduleRender();
        }));
      }
      retain(api.on?.('vision:source-change', () => {
        lightSpillLayer?.clear();
        observedState = visionState(); observedSourceTokenId = confirmedSourceTokenId();
        scheduleRender(null);
      }));
      retain(api.on?.('vision:exploration-cancel', () => { explorationGeneration += 1; }));
      retain(api.on?.('token:visual-move-end', event => {
        if (eventDetail(event).id === confirmedSourceTokenId()) scheduleRender(null);
      }));
      retain(api.on?.('state:patch', event => observeStateChange(eventDetail(event).changeSet)));
      // The runtime emits these notifications before its complete state:patch.
      // Classify that patch once, retaining the BEFORE snapshot for removed lights.
      retain(api.on?.('token:delete', event => {
        const detail = eventDetail(event);
        if (detail.canonical) return;
        const id = detail.tokenId || detail.id;
        observeStateChange(id ? { tokens: [{ sceneId: detail.sceneId, removeIds: [String(id)] }] } : null);
      }));
      retain(api.on?.('feature:state-change', event => {
        const detail = eventDetail(event);
        if (detail.canonical) return;
        if (detail.sceneId && String(detail.sceneId) !== String(runtimeScene(visionState())?.id)) return;
        spatial = null; scheduleRender(null);
      }));
      retain(api.on?.('occlusion:preview', () => { spatial = null; cancelVisibility(); scheduleRender(null); }));
      retain(api.on?.('floor:change', () => { spatial = null; cancelVisibility(); exploredDirty = true; scheduleRender(null); }));
      retain(api.on?.('scene:content-change', event => {
        const detail = eventDetail(event);
        if (detail.canonical) return;
        observeStateChange({ sceneContent: [{ sceneId: detail.sceneId, types: detail.types }] });
      }));
      retain(api.on?.('token:visual-position', event => {
        const detail = eventDetail(event), id = String(detail.tokenId || '');
        if (!id) return;
        if (detail.sceneId && String(detail.sceneId) !== String(runtimeScene(visionState())?.id)) return;
        if (id === String(confirmedSourceTokenId() || '')) { scheduleRender(null); return; }
        const token = runtimeScene(readRuntimeState(api))?.tokens?.find(item => String(item.id) === id);
        if (tokenVisionLight(token)) scheduleRender(null);
      }));
      const observeStatus = event => {
        const detail = eventDetail(event);
        if (detail.canonical || (detail.type === 'state.sync'
          && ['state:patch', 'state:commit', 'state:import'].includes(detail.source))) return;
        const scene = runtimeScene(visionState()), id = confirmedSourceTokenId();
        const token = scene?.tokens?.find(item => String(item.id) === String(id || ''));
        const targets = visionStatusTargets(detail);
        if (targets) {
          if (!targets.tokenIds.some(value => String(value) === String(id || ''))
            && !targets.actorIds.some(value => String(value) === String(token?.actorId || ''))) return;
        } else { observeStateChange(); return; }
        cachedSubject = null;
        synchronizeLocalVision();
        scheduleRender();
      };
      retain(api.on?.('status:change', observeStatus));
      retain(api.on?.('status:definitions-change', observeStatus));
      retain(api.on?.('actor:change', observeStatus));
      retain(api.on?.('fog:change', event => {
        const detail = eventDetail(event);
        if (detail.canonical) return;
        observeStateChange({ fog: [{ sceneId: detail.sceneId, dirtyBounds: detail.dirtyBounds ?? null }] });
      }));
      retain(api.on?.('multiplayer:capabilities', () => {
        lightSpillLayer?.clear();
        lastFloorViews.clear();
        cancelVisibility();
        observeStateChange();
        scheduleRender(null);
      }));
      const scheduleViewportRender = () => {
        explorationDirty = true;
        scheduleRender(null);
      };
      // Leaflet resets the pixel origin before move, then emits viewreset
      // after zoomend. Reposition on a standalone reset without redrawing
      // the mask that was already committed for this camera.
      api.map.on?.('move zoom resize', scheduleViewportRender);
      api.map.on?.('viewreset', positionCanvases);
      const animateViewport = event => { animatedZoom = { center: event.center, zoom: event.zoom }; positionCanvases(); };
      // Leaflet can snap directly to a new scale within the current frame.
      // The SVG is already at its destination. A deferred draw would expose
      // the previous sight opening over different terrain for one paint.
      const finishViewport = () => {
        animatedZoom = null;
        explorationDirty = true;
        flushScheduledRender();
      };
      api.map.on?.('zoomanim', animateViewport);
      api.map.on?.('zoomend', finishViewport);
      render();
      api.on?.('app:destroy', () => {
        destroyed = true;
        cachedState = null; observedState = null; cachedSubject = null; spatial = null; exploredCache = []; exploredFogReference = null;
        displayedVisibilityFrame = null; visibilityRowsCache = null;
        roomImage?.bitmap.close();
        roomImage = roomRects = null;
        releaseVisionContexts(api.mapPackage);
        visibilityAbort?.abort();
        visibilityBackground?.dispose();
        continuousMasks.dispose();
        lightSpillLayer?.dispose();
        explorationGeneration += 1;
        off.forEach(dispose => dispose());
        api.map.off?.('move zoom resize', scheduleViewportRender);
        api.map.off?.('viewreset', positionCanvases);
        api.map.off?.('zoomanim', animateViewport);
        api.map.off?.('zoomend', finishViewport);
        if (renderFrame) {
          const cancelFrame = documentNode.defaultView?.cancelAnimationFrame || clearTimeout;
          cancelFrame(renderFrame);
          renderFrame = 0;
        }
        canvases.forEach(canvas => canvas.remove());
        finish.reset();
      });
    },
  });
}
