import {
  createNavigationBase,
  createNavigationGrid,
  findDirectNavigationPath,
  inspectDirectNavigationPath,
} from '../engine/navigation.js';
import { deriveSceneState } from '../engine/state.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { tokenDiameterMeters, tokenElevationMeters } from '../elevation/model.js';

const clone = structuredClone;

function finitePoint(value) {
  const x = Number(value?.x);
  const y = Number(value?.y);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function movementStatusContext(api, token) {
  try {
    return api.status?.resolve?.({ tokenId: token.id, actorId: token.actorId }) || null;
  } catch {
    return null;
  }
}

function moverContext(api, token) {
  const status = movementStatusContext(api, token);
  const movementMode = api.movement?.getPreferredMode?.(token.id) || token.movement?.mode || 'walk';
  return Object.freeze({
    tokenId: String(token.id),
    floorId: resolveTokenFloorId(token, api.mapPackage),
    movementMode,
    resolveSupport: movementMode === 'walk',
    elevationMeters: tokenElevationMeters(token),
    diameterMeters: tokenDiameterMeters(token),
    statusVersion: status?.statusVersion || 'none',
    collisionBypassGroups: Object.freeze([...(status?.capabilities?.collisionBypassGroups || [])]),
  });
}

export function createMovementRouteInspector(api) {
  const staticBase = createNavigationBase(api.mapPackage);
  let navigationGrid = null;
  let navigationRevision = null;

  function navigation(token) {
    const state = api.getState?.() || {};
    const scene = api.world?.getActiveScene?.() || null;
    const context = moverContext(api, token);
    const revision = JSON.stringify({
      sceneId: scene?.id || null, fields:scene?.fields,
      sceneEvents: scene?.sceneEvents || state.sceneEvents || [],
      featureStates: scene?.featureStates || state.preferences?.featureStates || {},
      occlusionShapes: scene?.occlusionShapes || [],
      context,
    });
    if (!navigationGrid || navigationRevision !== revision) {
      navigationGrid = createNavigationGrid(
        api.mapPackage,
        deriveSceneState(scene?.sceneEvents || state.sceneEvents || []),
        staticBase,
        { appState: state, fields:scene?.fields, moverContext: context, occlusionShapes: scene?.occlusionShapes },
      );
      navigationRevision = revision;
    }
    return navigationGrid;
  }

  function invalidate() {
    navigationGrid = null;
    navigationRevision = null;
  }

  async function findSegment(tokenId, from, to) {
    const token = api.tokens?.get?.(tokenId);
    const start = finitePoint(from);
    const destination = finitePoint(to);
    if (!token || !start || !destination) return null;
    if (api.movement?.validateTokenMove) {
      const result = await api.movement.validateTokenMove(tokenId, destination, { from: start });
      return result?.valid ? clone(result) : null;
    }
    return clone(await findDirectNavigationPath(navigation(token), start, destination));
  }

  function inspectSegment(tokenId, from, to) {
    const token = api.tokens?.get?.(tokenId);
    const start = finitePoint(from);
    const destination = finitePoint(to);
    if (!token || !start || !destination) return { valid: false, reason: '无效移动端点' };
    if (api.movement?.inspectTokenMove) {
      return clone(api.movement.inspectTokenMove(tokenId, destination, { from: start }));
    }
    return clone(inspectDirectNavigationPath(navigation(token), start, destination));
  }

  return Object.freeze({ findSegment, inspectSegment, invalidate });
}
