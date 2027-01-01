import {
  validateDoorInteraction,
  isDoorOpenable,
  nearestPointOnPolygon,
} from '../../src/interaction/door-authority.js';
import {
  distanceTokenToWindowMeters,
  listSceneWindows,
  resolveWindowTraversal,
  WINDOW_TRAVERSE_MAX_RANGE_METERS,
} from '../../src/interaction/window-authority.js';
import { featureForOcclusionDoor } from '../../src/world/occlusion-config.js';
import { effectiveFeatureOpen } from '../../src/world/feature-states.js';
import { listScenePortals, validatePortalUse } from '../../src/engine/portals.js';
import { isFeatureOnFloor, primaryFloorId, resolveTokenFloorId } from '../../src/engine/floors.js';
import { unsupportedOpenings } from '../../src/engine/opening-support.js';
import { deriveSceneState } from '../../src/engine/state.js';

export function doorFeatures(scene, map) {
  const features = new Map((map.features || []).filter(isDoorOpenable).map((f) => [String(f.id), f]));
  const shapes = new Set(
    [...(scene.occlusionShapes || []), ...(map.occlusionShapes || [])]
      .filter((s) => s.kind === 'door')
      .map((s) => String(s.featureId || s.id))
  );
  for (const id of shapes) {
    const door = featureForOcclusionDoor(map, scene, id);
    if (door) features.set(id, door);
  }
  const destroyed = new Set((deriveSceneState(scene.sceneEvents || []).destroyedObjectIds || []).map(String));
  for (const id of destroyed) features.delete(id);
  return features;
}

export function listSceneDoors(scene, map, features = doorFeatures(scene, map)) {
  const missing=unsupportedOpenings(map,deriveSceneState(scene.sceneEvents||[]));
  return Array.from(features, ([featureId, f]) => {
    const state = scene.featureStates?.[featureId] || {};
    const point = f.center || f.entrance;
    return {
      featureId,
      name: f.name || f.label || featureId,
      floorId: f.floorId || primaryFloorId(map),
      open: effectiveFeatureOpen(state, f),
      locked: state.locked ?? f.interaction?.locked ?? false,
      center: Array.isArray(point) && point.length >= 2 ? { x: Number(point[0]), y: Number(point[1]) } : null,
    };
  }).filter(f=>!missing.has(f.featureId));
}

function feasibility(result) {
  const reason = {
    door_destroyed: '门已摧毁',
    door_locked: '门已上锁',
    door_not_visible: '门不可见',
    door_line_of_sight_blocked: '视线受阻',
    door_not_openable: '不可开合',
  }[result.code];
  return {
    available: result.valid,
    ...(Number.isFinite(result.distanceMeters) ? { distanceMeters: Number(result.distanceMeters.toFixed(3)) } : {}),
    ...(Number.isFinite(result.rangeMeters) ? { rangeMeters: result.rangeMeters } : {}),
    ...(!result.valid ? { code: result.code, reason: reason || result.reason || result.code } : {}),
  };
}

export function interactionsForToken(scene, map, token) {
  if (token?.placement !== 'map' || !Number.isFinite(token.x) || !Number.isFinite(token.y)) {
    throw Object.assign(new Error('请选择已放在地图上的棋子'), { code: 'token_not_placed' });
  }
  const source = { role: 'player' }; // Use physical reach, not GM's remote override.
  const floorId = resolveTokenFloorId(token, map);
  const features = doorFeatures(scene, map);
  const doors = listSceneDoors(scene, map, features)
    .filter((d) => isFeatureOnFloor(features.get(d.featureId), floorId, map))
    .map((door) => {
      const feature = features.get(door.featureId);
      const action = door.open ? 'close' : 'open';
      return {
        ...door,
        action,
        ...feasibility(validateDoorInteraction({ scene, token, feature, mapPackage: map, action, source })),
      };
    });
  const windows = listSceneWindows(scene, map)
    .filter((w) => String(w.floorId) === String(floorId))
    .map((w) => {
      const feature = map.features.find((f) => String(f.id) === w.id);
      const result = resolveWindowTraversal({ scene, token, feature, mapPackage: map, source });
      const distanceMeters = distanceTokenToWindowMeters(token, feature, map.metersPerUnit || 1);
      const inReach = Number.isFinite(distanceMeters) && distanceMeters <= WINDOW_TRAVERSE_MAX_RANGE_METERS + 1e-6;
      return {
        featureId: w.id,
        name: w.name,
        shuttered: w.shuttered,
        transparent: w.transparent,
        canToggleShutter: !w.destroyed && inReach && result.code !== 'window_line_of_sight_blocked',
        direction: result.direction,
        ...feasibility({ ...result, distanceMeters, rangeMeters: WINDOW_TRAVERSE_MAX_RANGE_METERS }),
      };
    });
  const portals = listScenePortals({ mapPackage: map, scene, floorId }).map((portal) => ({
    portalId: portal.id,
    name: portal.name || portal.label || portal.id,
    x: portal.x,
    y: portal.y,
    ...feasibility({
      ...validatePortalUse({ scene, mapPackage: map, tokens: [token], portal, isGm: true }),
      distanceMeters: Math.hypot(token.x - portal.x, token.y - portal.y) * (map.metersPerUnit || 1),
    }),
  }));
  const targets = (scene.tokens || [])
    .filter((t) => t.id !== token.id && t.placement === 'map' && resolveTokenFloorId(t, map) === floorId)
    .map((t) => ({
      tokenId: t.id,
      name: t.name,
      visibility: t.hidden ? 'gm' : t.visibility?.mode || 'public',
      meters: Math.round(Math.hypot(t.x - token.x, t.y - token.y) * (map.metersPerUnit || 1) * 100) / 100,
    }))
    .sort((a, b) => a.meters - b.meters);
  const triggers = (scene.triggers || [])
    .filter((t) => !t.floorId || t.floorId === floorId)
    .map((t) => ({ triggerId: t.id, name: t.name, mode: t.mode, enabled: t.enabled !== false, rect: t.rect }));
  return { tokenId: token.id, floorId, doors, windows, portals, triggers, targets, view: 'gm' };
}

// Return a deliberately small allowlist from the server's existing audience projection.
// Never mix canonical actors, doors, covert triggers or GM metadata into a player view.
export function audienceSummary(projected, view, revision) {
  const world = projected?.preferences?.worldV2;
  const scene = world?.scenes?.find((s) => s.id === world.activeSceneId);
  if (!scene) throw Object.assign(new Error('无法获取所选视角'), { code: 'audience_unavailable' });
  const tokens = (scene.tokens || [])
    .filter((t) => !t.hidden && t.placement === 'map')
    .map((t) => ({
      ...(t.audienceVisibility === 'vague'
        ? { visibility: 'vague' }
        : { tokenId: t.id, name: t.name, visibility: 'precise' }),
      floorId: t.floorId,
      position: { x: t.x, y: t.y },
    }));
  return {
    revision,
    view,
    sceneId: scene.id,
    tokens,
    visionSourceTokenId: projected.preferences.audienceVision?.source?.tokenId || null,
  };
}

// Only use the player's projected scene and local interaction coordinates.
// Do not return destination metadata, hidden triggers or a GM target list.
export function playerInteractions(scene, map, tokenId, canSee) {
  const token = scene.tokens.find(
    (t) => t.id === tokenId && t.placement === 'map' && !t.hidden && t.audienceVisibility !== 'vague'
  );
  if (!token || typeof canSee !== 'function') return null;
  const floorId = resolveTokenFloorId(token, map);
  const source = { role: 'player' };
  const publicFeature = (object) =>
    object &&
    !object.hidden &&
    !object.secret &&
    (!object.visibility || object.visibility === 'public' || object.visibility.mode === 'public');
  const inSight = (object, center) => {
    if (!publicFeature(object)) return false;
    const polygon = object.geometry?.points;
    const point =
      Array.isArray(polygon) && polygon.length >= 3 ? nearestPointOnPolygon(token, polygon)?.point : center;
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    // Sample the near face. The blocking surface must not hide itself.
    const dx = token.x - point.x,
      dy = token.y - point.y;
    const step = Math.min(1, 0.02 / ((map.metersPerUnit || 1) * Math.hypot(dx, dy) || 1));
    return canSee({
      x: point.x + step * dx,
      y: point.y + step * dy,
      floorId,
      elevationMeters: token.elevationMeters || 0,
    });
  };
  const doors = [],
    windows = [],
    portals = [];
  const features = new Map((map.features || []).map((f) => [String(f.id), f]));
  for (const feature of features.values()) {
    if (!isDoorOpenable(feature) || !isFeatureOnFloor(feature, floorId, map) || !publicFeature(feature)) continue;
    const featureId = String(feature.id);
    const action = effectiveFeatureOpen(scene.featureStates?.[featureId], feature) ? 'close' : 'open';
    const check = validateDoorInteraction({ scene, token, feature, mapPackage: map, action, source });
    if ((!check.valid && check.code !== 'door_locked') || !inSight(feature, check.target)) continue;
    doors.push({ featureId, name: feature.name || '门', action, ...feasibility(check) });
  }
  for (const w of listSceneWindows(scene, map)) {
    const feature = features.get(w.id);
    if (!feature || w.floorId !== floorId) continue;
    const distanceMeters = distanceTokenToWindowMeters(token, feature, map.metersPerUnit || 1);
    if (!(distanceMeters <= WINDOW_TRAVERSE_MAX_RANGE_METERS + 1e-6) || !inSight(feature, w.center)) continue;
    const check = resolveWindowTraversal({ scene, token, feature, mapPackage: map, source });
    if (!check.valid && w.destroyed) continue;
    windows.push({
      featureId: w.id,
      name: w.name,
      shuttered: w.shuttered,
      canToggleShutter: !w.destroyed,
      ...feasibility({ ...check, distanceMeters, rangeMeters: WINDOW_TRAVERSE_MAX_RANGE_METERS }),
    });
  }
  for (const portal of listScenePortals({ mapPackage: map, scene, floorId })) {
    if (!publicFeature(portal)) continue;
    const check = validatePortalUse({
      scene,
      mapPackage: map,
      tokens: [token],
      portal,
      isGm: false,
      canControlToken: (id) => id === tokenId,
    });
    if (check.valid && inSight(portal, portal))
      portals.push({ portalId: portal.id, label: portal.isReturnPortal ? '返回' : '入口' });
  }
  return { view: 'player', tokenId, floorId, doors, windows, portals };
}
