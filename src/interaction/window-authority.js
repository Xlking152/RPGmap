import { adjacentLandings, bodyWidth, reachesOpening, vacant } from '../movement/passage.js';
import { calibratedGrid } from '../engine/tactical-grid.js';
import {unsupportedOpenings} from '../engine/opening-support.js';
import { deriveSceneState } from '../engine/state.js';
import { isPointInPolygon, listRoofAutoHideZones, primaryFloorId, resolveFloorRecord } from '../engine/floors.js';
import { effectiveFeatureClimbable, effectiveFeatureShuttered, effectiveFeatureTransparent } from '../world/feature-states.js';
import { isFeatureWindow } from '../vision/lighting-model.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../spatial/kernel.js';
import { floorBase } from '../engine/support.js';
import { openingFrame } from '../engine/opening-frame.js';
import { standingCheck } from './standing.js';

export const WINDOW_TRAVERSE_MAX_RANGE_METERS = 1.8;

function polygonForWindow(feature) {
  const poly = feature?.capabilities?.navigation?.blockingPolygon || feature?.geometry?.points;
  return Array.isArray(poly) && poly.length >= 3 ? poly : [];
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

function nearestWindowFace(token, feature) {
  const polygon = polygonForWindow(feature);
  const point = { x: Number(token?.x), y: Number(token?.y) };
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !polygon.length) return null;
  let best = null;
  for (let i = 0; i < polygon.length; i += 1) {
    const c = closestPointOnSegment(point, polygon[i], polygon[(i + 1) % polygon.length]);
    const d = Math.hypot(point.x - c.x, point.y - c.y);
    if (Number.isFinite(d) && (!best || d < best.distance)) best = { point: c, distance: d };
  }
  return best;
}

function windowDistance(token, best, metersPerUnit) {
  const scale = Math.max(1e-6, Number(metersPerUnit) || 1);
  if (!best) return Infinity;
  const radius = Math.max(0, Number(token?.diameterMeters || 1) / 2);
  return Math.max(0, best.distance * scale - radius);
}

export function distanceTokenToWindowMeters(token, feature, metersPerUnit = 1) {
  return windowDistance(token, nearestWindowFace(token, feature), metersPerUnit);
}

export function canSeeWindowFace(scene, token, feature, map, derived = deriveSceneState(scene.sceneEvents || [])) {
  return windowSight(scene, token, feature, map, derived, nearestWindowFace(token, feature));
}

function windowSight(scene, token, feature, map, derived, nearest, view) {
  if (feature.hidden || feature.visibility?.mode === 'gm' || !nearest) return false;
  const floorId = token.floorId || primaryFloorId(map);
  const base = floorBase(resolveFloorRecord(map, floorId));
  return inspectLineOfSight({
    from: { x: token.x, y: token.y, elevationMeters: token.elevationMeters ?? base, allowHostExemption: true },
    to: { ...nearest.point, elevationMeters: base }, metersPerUnit: map.metersPerUnit || 1,
    occluders: view?.occluders(floorId) ?? deriveVisionOccluders(map, scene, derived, { floorId }),
    excludedFeatureIds: [String(feature.id)], applySourceHostExemption: true,
  }).clear;
}

/**
 * Resolve window traversal target and authorization for both same-map multi-floor
 * buildings and cross-scene portal-bound windows (e.g. spawn_window_*).
 */
export function resolveWindowTraversal(options = {}) {
  return traverse(options);
}

function traverse({
  scene,
  token,
  feature,
  mapPackage,
  source = {},
  maxRangeMeters = WINDOW_TRAVERSE_MAX_RANGE_METERS,
}, view, nearest) {
  const fail = (code, reason = code) => Object.freeze({ valid: false, code, reason });
  if (!scene || !feature || !mapPackage) return fail('window_target_invalid', '窗户目标无效');
  if (!isFeatureWindow(feature)) return fail('not_a_window', '目标地物不是窗户');
  if (!token || token.placement !== 'map') return fail('window_actor_required', '需要地图上的有效棋子才能翻窗');
  const defaultFloor = primaryFloorId(mapPackage);
  if ((token.floorId || defaultFloor) !== (feature.floorId || defaultFloor)) {
    return fail('window_out_of_range', '棋子和窗户不在同一楼层');
  }

  const fid = String(feature.id);
  const state = scene.featureStates?.[fid] || {};
  const derived = view?.derived ?? deriveSceneState(scene.sceneEvents || []);
  if ((view?.missing??unsupportedOpenings(mapPackage,derived)).has(fid)) return fail('window_unsupported','窗洞已随墙体消失');
  const isDestroyed = view?.destroyed.has(fid) ?? (derived.destroyedObjectIds || []).map(String).includes(fid);
  const climbable = effectiveFeatureClimbable(state, feature, isDestroyed);
  const shuttered = effectiveFeatureShuttered(state, feature);
  const transparent = effectiveFeatureTransparent(state, feature, isDestroyed);

  const metersPerUnit = Math.max(1e-6, Number(mapPackage.metersPerUnit) || 1);
  nearest ??= nearestWindowFace(token, feature);
  const distanceMeters = windowDistance(token, nearest, metersPerUnit);
  if (!reachesOpening(token,nearest?.point,mapPackage) || distanceMeters > maxRangeMeters + 1e-6) {
    return fail('window_out_of_range', `距离窗户过远，请先移到入口邻格（当前 ${distanceMeters.toFixed(2)} m）`);
  }

  if (!windowSight(scene, token, feature, mapPackage, derived, nearest, view)) {
    return fail('window_line_of_sight_blocked', '看不到窗户');
  }
  if (!climbable) return fail('window_not_climbable', '该窗户已被封死或装有铁栏，无法翻越');
  if (shuttered && !isDestroyed) return fail('window_shuttered', '请先打开窗板');

  const frame = openingFrame(polygonForWindow(feature), feature.interaction?.widthEdgeFirst);
  if (!frame) return fail('window_geometry_invalid', '窗户几何无效');
  const diameter=bodyWidth(token);
  if (frame.width*metersPerUnit + 1e-6 < diameter) return fail('window_too_narrow','窗户净宽不足。');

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

  const { cx, cy, dx, dy, depth } = frame;
  const side = (token.x-cx)*dy-(token.y-cy)*dx > 0 ? -1 : 1;
  const normal = {x:side*dy,y:-side*dx};
  const clearance = Math.max(0,(frame.width-diameter/metersPerUnit)/2);
  const tangent = Math.max(-clearance,Math.min(clearance,(token.x-cx)*dx+(token.y-cy)*dy));
  const face = {x:cx+normal.x*depth/2+tangent*dx, y:cy+normal.y*depth/2+tangent*dy};
  const entry = {x:face.x-normal.x*depth,y:face.y-normal.y*depth};
  if (!reachesOpening(token,entry,mapPackage)) return fail('window_out_of_range','距离窗户过远，请靠近窗洞。');
  if (!windowSight(scene,token,feature,mapPackage,derived,{point:entry},view))
    return fail('window_line_of_sight_blocked','窗前有障碍物。');
  const offset = Math.max(.95/metersPerUnit-depth/2, (diameter/2+.35)/metersPerUnit);
  const dest = {x:face.x+normal.x*offset,y:face.y+normal.y*offset};
  const floorId = token.floorId || feature.floorId || defaultFloor;
  if (mapPackage.gridSnap==='cell' && !calibratedGrid(mapPackage))
    return fail('movement_grid_invalid', '地图格距无效，请先检查标定。');
  // Cross the opening on its own axis. Sweep any lateral correction only
  // after clearing the jamb, including for a rotated unaligned window.
  const bounded = Number.isFinite(mapPackage.width) && Number.isFinite(mapPackage.height);
  const stand = view?.canStand ?? (bounded && standingCheck(mapPackage,scene,derived,floorId,diameter));
  if (view) view.canStand = stand;
  const landing = (!stand || stand(dest)) && adjacentLandings(mapPackage,token,face,dest,normal)
    .find(p => vacant(scene,mapPackage,token,p,floorId) && (!stand || stand(p,{landingFrom:dest})));
  if (!landing) return fail('window_landing_blocked','窗户另一侧没有安全落点。');
  const {x:targetX,y:targetY} = landing;

  const zones = listRoofAutoHideZones(mapPackage);
  const targetInside = zones.some(z => isPointInPolygon(targetX, targetY, z.polygon));
  const originInside = zones.some(z => isPointInPolygon(Number(token.x), Number(token.y), z.polygon));
  const direction = targetInside && !originInside ? 'enter' : (!targetInside && originInside ? 'exit' : 'traverse');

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

function describeWindow(scene, mapPackage, feature, destroyedSet) {
  const id = String(feature.id);
  const state = scene?.featureStates?.[id] || {};
  const destroyed = destroyedSet.has(id);
  const box = openingFrame(polygonForWindow(feature), feature.interaction?.widthEdgeFirst);
  return {
    id,
    name: String(feature.name || id),
    floorId: feature.floorId || primaryFloorId(mapPackage),
    center: box ? { x: box.cx, y: box.cy } : (Array.isArray(feature.center) ? { x: Number(feature.center[0]), y: Number(feature.center[1]) } : null),
    transparent: effectiveFeatureTransparent(state, feature, destroyed),
    shuttered: effectiveFeatureShuttered(state, feature),
    climbable: effectiveFeatureClimbable(state, feature, destroyed),
    destroyed,
    ...(feature.portal || feature.interaction?.portal ? { portal: feature.portal || feature.interaction?.portal } : {}),
  };
}

export function listSceneWindows(scene, mapPackage) {
  const derived = deriveSceneState(scene?.sceneEvents || []);
  const destroyedSet = new Set((derived.destroyedObjectIds || []).map(String));
  const features = Array.isArray(mapPackage?.features) ? mapPackage.features : [];
  const missing = unsupportedOpenings(mapPackage,derived);
  return features.filter(f=>isFeatureWindow(f) && !missing.has(f.id)).map(feature => describeWindow(scene, mapPackage, feature, destroyedSet));
}

// Skip distant windows before reading their state. A GM without an observer
// may operate shutters remotely but still needs a nearby pawn to traverse.
export function windowControl(view, feature) {
  const { scene, mapPackage, token, source } = view;
  const nearest = token && nearestWindowFace(token, feature);
  const dist = windowDistance(token, nearest, mapPackage.metersPerUnit);
  const nearby = token && (token.floorId || primaryFloorId(mapPackage)) === (feature.floorId || primaryFloorId(mapPackage))
    && dist <= WINDOW_TRAVERSE_MAX_RANGE_METERS + 1e-6;
  if (dist > view.range || (!nearby && source.role === 'player')) return;
  if ((view.missing??unsupportedOpenings(mapPackage,view.derived)).has(feature.id)) return;
  const win = describeWindow(scene, mapPackage, feature, view.destroyed);
  if (!win.center || (!nearby && win.destroyed)) return;
  const resolved = nearby && traverse({ scene, token, feature, mapPackage, source }, view, nearest);
  if (resolved?.code === 'window_line_of_sight_blocked' || (!resolved?.valid && win.destroyed)) return;
  return { win, nearby, dist, resolved };
}
