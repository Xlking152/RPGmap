import { attackAreaToPolygon, pointInPolygon } from '../engine/geometry.js';
import { commitDamageEvent, commitProgressiveDamageEvent, createDamagePreview, deriveSceneState } from '../engine/state.js';
import { resolveTokenFloorId, resolveFloorZRange, zRangeCoversElevation } from '../engine/floors.js';
import { openColumn, playableFloors, impactFalls } from '../engine/support.js';
import { resolveEffectiveSceneLights } from '../vision/lighting-model.js';
import { resolveEffectiveOcclusionShapes } from '../vision/occlusion-model.js';
import { stableHash } from '../status/model.js';

function position(item, map) {
  if (item?.placement === 'feature') {
    const center = map.features?.find(f => f.id === item.featureId)?.center;
    if (center) return { x: center[0], y: center[1] };
  } else if (Number.isFinite(item?.x) && Number.isFinite(item?.y)) return { x: item.x, y: item.y };
  return null;
}

export function resolveAreaGeometry(scene, map, area, floorId) {
  const anchor = area.anchor;
  const bound = anchor?.type === 'token' ? scene.tokens?.find(t => t.id === anchor.tokenId)
    : anchor?.type === 'marker' ? scene.markers?.find(m => m.id === anchor.markerId) : null;
  const out = { ...area, origin: position(bound, map) || area.origin, anchor: { type: 'free', markerId: null } };
  const mode = area.damageFloorMode || 'auto';
  const floors = playableFloors(map);
  if (map.floors?.length) {
    const selected = !['all', 'auto', 'local', 'custom'].includes(mode) ? mode : null;
    out.sourceFloorId = selected || bound?.floorId || area.sourceFloorId || floorId || floors[0].id;
    if (!floors.some(f => f.id === out.sourceFloorId)) {
      if (!map.floors.some(f => f.id === out.sourceFloorId)) throw new Error('目标楼层不存在');
      out.sourceFloorId = floors.at(-1).id;
    }
    if (selected) out.damageFloorMode = 'local';
  }
  if (mode === 'all' || mode === 'local') delete out.zRange;
  if (out.destructionEnabled && out.maxMaterialTier == null && (out.destructionMode || out.destructionLayers || map.destructionRules || floors.length > 1)) {
    out.destructionVersion = 2;
  }
  return out;
}

export function areaContainsToken(token, map, area, polygon, point = position(token, map), slabHits = [], floors = playableFloors(map)) {
  if (!point || !pointInPolygon(point, polygon)) return false;
  if (area.damageFloorMode === 'all') return true;
  const floor = resolveTokenFloorId(token, map);
  if (area.zRange && !zRangeCoversElevation(area.zRange, token.elevationMeters ?? resolveFloorZRange(map, floor)?.[0] ?? 0)) return false;
  const from = area.sourceFloorId || floors[0].id;
  if (from === floor) return true;
  if (floors.length === 1) return !area.sourceFloorId;
  if (area.damageFloorMode === 'local') return false;
  return openColumn(point, from, floor, floors, slabHits, !!area.zRange);
}

// Compute the new holes before targeting. Positions are still those from before the blast.
export function previewSceneArea(scene, map, area, floorId) {
  const resolved = resolveAreaGeometry(scene, map, area, floorId);
  const enabled = resolved.destructionEnabled && resolved.destructionMode !== 'none';
  const categories = enabled ? resolved.destructionTargets : [];
  const before = { sceneEvents: scene.sceneEvents || [] };
  const simulation = enabled && (resolved.destructionVersion === 2 || resolved.destructionMode || map.destructionRules)
    ? commitProgressiveDamageEvent(before, resolved, map.features || [], categories, {
      ...map, lights: resolveEffectiveSceneLights({ lights: scene.lights ?? map.lights }, before.sceneEvents),
      occlusionShapes: scene.occlusionShapes?.length || map.occlusionShapes?.length ? resolveEffectiveOcclusionShapes(map, scene) : [],
    }) : null;
  const preview = simulation?.preview ?? createDamagePreview(enabled ? resolved : { ...resolved, destructionMode: 'none' }, map.features || [], categories, map);
  const next = simulation?.state ?? (enabled ? commitDamageEvent(before, resolved, preview) : before);
  const event = next !== before ? next.sceneEvents.at(-1) : null;
  const polygon = attackAreaToPolygon(resolved);
  const floors = playableFloors(map);
  const derived = floors.length > 1 || event ? deriveSceneState(next.sceneEvents) : {};
  const targets = (scene.tokens || []).filter(t => t.actorId &&
    areaContainsToken(t, map, resolved, polygon, position(t, map), derived.floorSlabHits, floors));
  const fallenTokens = event ? impactFalls(scene.tokens, map, derived, event) : [];
  const impacts = e => e && [e.id, e.type, e.areaSnapshot?.id, e.targetEventId, e.objectIds,
    e.clipHits?.map(h => h.featureId), e.destroyedLightIds, e.destructionTier, e.layerOps,
    e.areaSnapshot?.deepenMeters, e.areaSnapshot?.pitDepthMeters, e.craterPolygon,
    e.floorSlabHits, e.roofBreaches, e.shapeIds];
  const guard = stableHash([scene.id, preview.signature, before.sceneEvents.map(impacts), impacts(event),
    targets.map(t => [t.id, t.actorId, t.actorLink !== false, position(t, map), t.floorId, t.elevationMeters]), fallenTokens]);
  return { ...preview, areaId: area.id, event, guard, fallenTokens, targetIds: targets.map(t => t.id),
    craterPolygon: event?.craterPolygon || null, objectIds: event?.objectIds || [], clipHits: event?.clipHits || [] };
}

export function applyAreaTerrain(scene, map, preview, undo) {
  const { event, fallenTokens } = preview;
  if (!event) return [];
  scene.sceneEvents = [...(scene.sceneEvents || []), event];
  undo.terrainEventId = event.id;
  undo.terrainCreatedAt = event.createdAt;
  const byId = new Map(fallenTokens.map(f => [f.tokenId, f]));
  undo.falls = [];
  if (byId.size) scene.tokens = scene.tokens.map(token => {
    const f = byId.get(token.id);
    if (!f) return token;
    undo.falls.push({ ...f, x: token.x, y: token.y, elevationMeters: token.elevationMeters ?? null, floorId: token.floorId ?? null });
    return { ...token, floorId: f.toFloorId, elevationMeters: f.targetElevationMeters };
  });
  return undo.falls;
}
