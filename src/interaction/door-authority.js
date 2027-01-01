import {unsupportedOpenings} from '../engine/opening-support.js';
import { isFeatureOnFloor, resolveFloorRecord, resolveTokenFloorId } from '../engine/floors.js';
import { deriveSceneState } from '../engine/state.js';
import { floorBase } from '../engine/support.js';
import { effectiveFeatureOpen } from '../world/feature-states.js';
import { shapeDamagePolygons } from '../vision/occlusion-model.js';
import { polygonDifference } from '../engine/geometry.js';
import {
  deriveVisionOccluders,
  inspectLineOfSight,
} from '../spatial/kernel.js';

function polygonForFeature(feature) {
  const polygon = feature?.capabilities?.navigation?.blockingPolygon
    || feature?.geometry?.points;
  return Array.isArray(polygon) && polygon.length >= 3 ? polygon : [];
}

function closestPointOnSegment(point, first, second) {
  const dx = Number(second[0]) - Number(first[0]);
  const dy = Number(second[1]) - Number(first[1]);
  const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return { x: Number(first[0]), y: Number(first[1]) };
  const t = Math.max(0, Math.min(1, ((point.x - Number(first[0])) * dx + (point.y - Number(first[1])) * dy) / lengthSquared));
  return { x: Number(first[0]) + t * dx, y: Number(first[1]) + t * dy };
}

export function nearestPointOnPolygon(point, polygon) {
  if (polygon.length < 3) return null;
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const [x1, y1] = polygon[index];
    const [x2, y2] = polygon[previous];
    if ((Number(y1) > point.y) !== (Number(y2) > point.y)
      && point.x < ((Number(x2) - Number(x1)) * (point.y - Number(y1)) / ((Number(y2) - Number(y1)) || 1e-12)) + Number(x1)) inside = !inside;
  }
  let nearest = null;
  let distance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < polygon.length; index += 1) {
    const candidate = closestPointOnSegment(point, polygon[index], polygon[(index + 1) % polygon.length]);
    const candidateDistance = Math.hypot(point.x - candidate.x, point.y - candidate.y);
    if (candidateDistance < distance) {
      distance = candidateDistance;
      nearest = candidate;
    }
  }
  if (!nearest) return null;
  return { point: nearest, distance: inside ? 0 : distance };
}

function pointForFeature(feature) {
  const point = Array.isArray(feature?.entrance) && feature.entrance.length >= 2
    ? feature.entrance
    : feature?.center;
  return Array.isArray(point) && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1]))
    ? { x: Number(point[0]), y: Number(point[1]), elevationMeters: 0 }
    : null;
}

function failure(code, reason = code) {
  return Object.freeze({ valid: false, code, reason });
}

export function isDoorOpenable(feature) {
  return feature?.capabilities?.openable === true || feature?.capabilities?.actions?.open === true
    || feature?.capabilities?.actions?.close === true;
}

export function isDoorDestroyed(feature, derived, mapPackage, missing=unsupportedOpenings(mapPackage,derived)) {
  if (missing.has(feature.id)) return true;
  if ((derived.destroyedObjectIds || []).some(id => String(id) === String(feature.id))) return true;
  let remaining = polygonForFeature(feature);
  if (!remaining.length) return false;
  const cuts = (derived.clipHits || []).filter(hit => hit.featureId === feature.id).map(hit => hit.polygon);
  if (feature.occlusionShapeId) cuts.push(...shapeDamagePolygons(feature.occlusionShapeId, feature.floorId, derived));
  for (const cut of cuts) {
    remaining = polygonDifference(remaining, cut, { metersPerUnit: mapPackage.metersPerUnit });
    if (!remaining.length) return true;
  }
  return false;
}

function doorReach(scene, token, feature, mapPackage) {
  const actorPoint = token
    ? { x: Number(token.x), y: Number(token.y), elevationMeters: Number(token.elevationMeters) || 0 }
    : null;
  const nearest = actorPoint && nearestPointOnPolygon(actorPoint, polygonForFeature(feature));
  const target = nearest?.point || pointForFeature(feature);
  if (!actorPoint) return { target, distanceMeters: 0, rangeMeters: 0 };
  const rangeMeters = Math.max(0, Number(scene.settings?.defaultDoorInteractionRangeMeters) || 2);
  const metersPerUnit = Math.max(0.000001, Number(mapPackage.metersPerUnit) || 1);
  const nearestDistanceUnits = nearest?.distance ?? (target
    ? Math.hypot(actorPoint.x - target.x, actorPoint.y - target.y)
    : Number.POSITIVE_INFINITY);
  const diameterMeters = Math.max(0, Number(token.diameterMeters) || 0);
  const distanceMeters = Math.max(0, nearestDistanceUnits - diameterMeters / (2 * metersPerUnit)) * metersPerUnit;
  return { target, actorPoint, metersPerUnit, distanceMeters, rangeMeters,
    outside: !Number.isFinite(distanceMeters) || distanceMeters > rangeMeters + 1e-9 };
}

// Only the marker pass may discard distant doors before inspecting their state.
// Operations always derive from the current scene and preserve rejection order.
export function doorControl(view, feature) {
  const { scene, token, mapPackage, source } = view;
  const reach = doorReach(scene, source.role === 'player' && token, feature, mapPackage);
  if (!reach.target || reach.outside || reach.distanceMeters > view.range) return;
  const action = effectiveFeatureOpen(scene.featureStates?.[feature.id], feature) ? 'close' : 'open';
  const result = inspectDoor({ scene, token, feature, mapPackage, action, source }, view, reach);
  const locked = result.code === 'door_locked';
  if (result.valid || locked) return { action, locked, target:result.target, distanceMeters:result.distanceMeters };
}

export function validateDoorInteraction(options = {}) {
  return inspectDoor(options);
}

function inspectDoor({ scene, token, feature, mapPackage, action, source = {} }, view, reach) {
  if (!scene || !feature || !mapPackage) return failure('door_target_invalid');
  if (!['open', 'close'].includes(String(action))) return failure('door_action_invalid');
  const isGm = ['gm', 'offline'].includes(String(source.role || '').toLowerCase());
  if (!isGm && !token) return failure('door_actor_required');
  if (!isGm && token.placement !== 'map') return failure('door_actor_not_on_map');
  if (!isDoorOpenable(feature)) return failure('door_not_openable');
  if (!isGm && !isFeatureOnFloor(feature, resolveTokenFloorId(token, mapPackage), mapPackage)) {
    return failure('door_wrong_floor', '棋子和门不在同一楼层');
  }
  const state = scene.featureStates?.[String(feature.id)] || {};
  const derived = view?.derived ?? deriveSceneState(scene.sceneEvents || []);
  if (isDoorDestroyed(feature, derived, mapPackage,view?.missing)) return failure('door_destroyed');
  const locked = state.locked === true || (state.locked !== false && feature.interaction?.locked === true);
  if (!isGm) {
    const visibility = feature.visibility || {};
    if (feature.hidden === true || visibility.mode === 'gm') return failure('door_not_visible');
  }
  const currentlyOpen = effectiveFeatureOpen(state, feature);
  if ((action === 'open') === currentlyOpen) return failure('door_state_conflict');
  const { target, actorPoint, metersPerUnit, distanceMeters, rangeMeters, outside } =
    reach ?? doorReach(scene, !isGm && token, feature, mapPackage);
  const floor = resolveFloorRecord(mapPackage, feature.floorId);
  if (target) target.elevationMeters = floorBase(floor);
  if (!target && !isGm) return failure('door_position_missing');
  if (isGm) return Object.freeze({ valid: true, code: 'ok', distanceMeters: 0, rangeMeters: 0, target });
  if (outside) {
    return Object.freeze({ valid: false, code: 'door_out_of_range', distanceMeters, rangeMeters,
      reason: `距离门过远（当前 ${distanceMeters.toFixed(2)} m，需 ≤ ${rangeMeters} m）` });
  }
  if (!isGm) {
    const floorId = resolveTokenFloorId(token, mapPackage);
    const occluders = view?.occluders(floorId) ?? deriveVisionOccluders(mapPackage, scene, derived, { floorId });
    const sight = inspectLineOfSight({
      from: { ...actorPoint, allowHostExemption: true }, to: target, occluders, metersPerUnit,
      excludedFeatureIds: [String(feature.id)], applySourceHostExemption: true,
    });
    if (!sight.clear) return failure('door_line_of_sight_blocked');
    // Only show a lock to someone close enough to see and use this door.
    if (locked) return Object.freeze({ valid: false, code: 'door_locked', reason: '门已上锁', distanceMeters, rangeMeters, target });
  }
  return Object.freeze({ valid: true, code: 'ok', distanceMeters, rangeMeters, target });
}
