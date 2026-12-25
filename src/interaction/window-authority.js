import { deriveSceneState } from '../engine/state.js';
import { isPointInPolygon, listRoofAutoHideZones, primaryFloorId } from '../engine/floors.js';
import { effectiveFeatureClimbable, effectiveFeatureShuttered, effectiveFeatureTransparent } from '../world/feature-states.js';
import { isFeatureWindow } from '../vision/lighting-model.js';

export const WINDOW_TRAVERSE_MAX_RANGE_METERS = 1.8;

function polygonForWindow(feature) {
  const poly = feature?.capabilities?.navigation?.blockingPolygon || feature?.geometry?.points;
  return Array.isArray(poly) && poly.length >= 3 ? poly : [];
}

function windowBox(polygon) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pt of polygon) {
    const x = Array.isArray(pt) ? Number(pt[0]) : Number(pt?.x);
    const y = Array.isArray(pt) ? Number(pt[1]) : Number(pt?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY, width: Math.max(0.05, maxX - minX), height: Math.max(0.05, maxY - minY), cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function closestPointOnSegment(point, a, b) {
  const ax = Array.isArray(a) ? Number(a[0]) : Number(a?.x);
  const ay = Array.isArray(a) ? Number(a[1]) : Number(a?.y);
  const bx = Array.isArray(b) ? Number(b[0]) : Number(b?.x);
  const by = Array.isArray(b) ? Number(b[1]) : Number(b?.y);
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (!lenSq) return { x: ax, y: ay };
  const t = Math.max(0, Math.min(1, ((point.x - ax) * dx + (point.y - ay) * dy) / lenSq));
  return { x: ax + t * dx, y: ay + t * dy };
}

export function distanceTokenToWindowMeters(token, feature, metersPerUnit = 1) {
  const polygon = polygonForWindow(feature);
  const scale = Math.max(1e-6, Number(metersPerUnit) || 1);
  const point = { x: Number(token?.x), y: Number(token?.y) };
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !polygon.length) return Number.POSITIVE_INFINITY;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < polygon.length; i += 1) {
    const c = closestPointOnSegment(point, polygon[i], polygon[(i + 1) % polygon.length]);
    const d = Math.hypot(point.x - c.x, point.y - c.y);
    if (d < best) best = d;
  }
  const radius = Math.max(0, Number(token?.diameterMeters || 1) / 2);
  return Math.max(0, best * scale - radius);
}

/**
 * Resolve window traversal target and authorization for both same-map multi-floor
 * buildings and cross-scene portal-bound windows (e.g. spawn_window_*).
 */
export function resolveWindowTraversal({
  scene,
  token,
  feature,
  mapPackage,
  source = {},
  maxRangeMeters = WINDOW_TRAVERSE_MAX_RANGE_METERS,
} = {}) {
  const fail = (code, reason = code) => Object.freeze({ valid: false, code, reason });
  if (!scene || !feature || !mapPackage) return fail('window_target_invalid', '窗户目标无效');
  if (!isFeatureWindow(feature)) return fail('not_a_window', '目标地物不是窗户');
  const isGm = !source?.role || ['gm', 'offline'].includes(String(source.role).toLowerCase());
  if (!token || token.placement !== 'map') return fail('window_actor_required', '需要地图上的有效棋子才能翻窗');
  const defaultFloor = primaryFloorId(mapPackage);
  if (!isGm && (token.floorId || defaultFloor) !== (feature.floorId || defaultFloor)) {
    return fail('window_out_of_range', '棋子和窗户不在同一楼层');
  }

  const fid = String(feature.id);
  const state = scene.featureStates?.[fid] || {};
  const derived = deriveSceneState(scene.sceneEvents || []);
  const isDestroyed = (derived.destroyedObjectIds || []).map(String).includes(fid);
  const climbable = effectiveFeatureClimbable(state, feature, isDestroyed);
  const shuttered = effectiveFeatureShuttered(state, feature);
  const transparent = effectiveFeatureTransparent(state, feature, isDestroyed);
  if (!climbable) return fail('window_not_climbable', '该窗户已被封死或装有铁栏，无法翻越');

  const metersPerUnit = Math.max(1e-6, Number(mapPackage.metersPerUnit) || 1);
  const distanceMeters = distanceTokenToWindowMeters(token, feature, metersPerUnit);
  if (!isGm && (!Number.isFinite(distanceMeters) || distanceMeters > maxRangeMeters + 1e-6)) {
    return fail('window_out_of_range', `距离窗户过远（${distanceMeters.toFixed(2)} m > ${maxRangeMeters} m）`);
  }

  if (shuttered && !isDestroyed) return fail('window_shuttered', '请先打开窗板');

  // Bound cross-scene or explicit portal window
  const portalRef = feature.portal || feature.interaction?.portal || null;
  if (portalRef && (portalRef.portalId || portalRef.targetSceneId || portalRef.spawnPointId)) {
    return Object.freeze({
      valid: true,
      code: 'ok',
      kind: 'portal',
      portal: portalRef,
      featureId: fid,
      distanceMeters,
      direction: 'enter',
      climbable,
      shuttered,
      transparent,
      isDestroyed,
    });
  }

  const polygon = polygonForWindow(feature);
  const box = windowBox(polygon);
  if (!box) return fail('window_geometry_invalid', '窗户几何无效');

  const horiz = box.width >= box.height;
  const tokenRadiusUnits = Math.max(0.5, Number(token.diameterMeters || 1) / 2) / metersPerUnit;
  const offsetUnits = Math.max(0.95 / metersPerUnit, (horiz ? box.height : box.width) / 2 + tokenRadiusUnits + 0.35 / metersPerUnit);
  const sideA = horiz ? { x: box.cx, y: box.cy - offsetUnits } : { x: box.cx - offsetUnits, y: box.cy };
  const sideB = horiz ? { x: box.cx, y: box.cy + offsetUnits } : { x: box.cx + offsetUnits, y: box.cy };
  const distA = Math.hypot(Number(token.x) - sideA.x, Number(token.y) - sideA.y);
  const distB = Math.hypot(Number(token.x) - sideB.x, Number(token.y) - sideB.y);
  const dest = distA >= distB ? sideA : sideB;

  const mapW = Number(mapPackage.width) || Infinity;
  const mapH = Number(mapPackage.height) || Infinity;
  const targetX = Number(Math.max(0.25, Math.min(mapW - 0.25, dest.x)).toFixed(3));
  const targetY = Number(Math.max(0.25, Math.min(mapH - 0.25, dest.y)).toFixed(3));

  const zones = listRoofAutoHideZones(mapPackage);
  const targetInside = zones.some(z => isPointInPolygon(targetX, targetY, z.polygon));
  const originInside = zones.some(z => isPointInPolygon(Number(token.x), Number(token.y), z.polygon));
  const direction = targetInside && !originInside ? 'enter' : (!targetInside && originInside ? 'exit' : 'traverse');

  const floorId = typeof token.floorId === 'string' && token.floorId.trim()
    ? token.floorId.trim()
    : (typeof feature.floorId === 'string' && feature.floorId.trim() ? feature.floorId.trim() : primaryFloorId(mapPackage));

  return Object.freeze({
    valid: true,
    code: 'ok',
    kind: 'same-map',
    featureId: fid,
    distanceMeters,
    direction,
    from: { x: Number(token.x), y: Number(token.y), floorId, elevationMeters: Number(token.elevationMeters) || 0 },
    to: { x: targetX, y: targetY, floorId, elevationMeters: Number(token.elevationMeters) || 0 },
    climbable,
    shuttered,
    transparent,
    isDestroyed,
  });
}

export function listSceneWindows(scene, mapPackage) {
  const derived = deriveSceneState(scene?.sceneEvents || []);
  const destroyedSet = new Set((derived.destroyedObjectIds || []).map(String));
  const states = scene?.featureStates && typeof scene.featureStates === 'object' ? scene.featureStates : {};
  const features = Array.isArray(mapPackage?.features) ? mapPackage.features : [];
  return features.filter(isFeatureWindow).map(feature => {
    const id = String(feature.id);
    const state = states[id] || {};
    const destroyed = destroyedSet.has(id);
    const shuttered = effectiveFeatureShuttered(state, feature);
    const transparent = effectiveFeatureTransparent(state, feature, destroyed);
    const climbable = effectiveFeatureClimbable(state, feature, destroyed);
    const box = windowBox(polygonForWindow(feature));
    return {
      id,
      name: String(feature.name || id),
      floorId: feature.floorId || primaryFloorId(mapPackage),
      center: box ? { x: box.cx, y: box.cy } : (Array.isArray(feature.center) ? { x: Number(feature.center[0]), y: Number(feature.center[1]) } : null),
      transparent,
      shuttered,
      climbable,
      destroyed,
      ...(feature.portal || feature.interaction?.portal ? { portal: feature.portal || feature.interaction?.portal } : {}),
    };
  });
}
