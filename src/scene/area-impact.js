import {changedOpenings} from '../engine/opening-support.js';
import { attackAreaToPolygon, pointInPolygon } from '../engine/geometry.js';
import { commitDamageEvent, commitProgressiveDamageEvent, createDamagePreview, deriveSceneState } from '../engine/state.js';
import { resolveTokenFloorId, resolveFloorZRange, zRangeCoversElevation } from '../engine/floors.js';
import { openColumn, playableFloors, impactFalls, groundLevel } from '../engine/support.js';
import { resolveEffectiveSceneLights } from '../vision/lighting-model.js';
import { resolveEffectiveOcclusionShapes } from '../vision/occlusion-model.js';
import { stableHash } from '../status/model.js';
import { fieldFeatures } from './field-space.js';
import { areaBarriers } from './area-barriers.js';
import { clip, merge, simpleRings } from '../engine/damage-space.js';

// Legacy save readers validate objectIds/clipHits against the base package.
// Carry a runtime wall in the same P4 record that a GM cut would produce,
// including any earlier surviving holes on this particular surface.
function captureWallCuts(event,walls,derived){
  const hits=new Set([...event.objectIds,...event.clipHits.map(h=>h.featureId)]);
  const items=[];
  for(const wall of walls){
    const {id,floorId}=wall;
    if(!hits.has(id))continue;
    const whole=derived.destroyedObjectIds.includes(id),polygon=wall.geometry.points;
    const holes=derived.clipHits.filter(h=>h.featureId===id).map(h=>h.polygon);
    const rings=whole?[polygon]:simpleRings(clip(merge(holes),polygon));
    items.push({id,floorId,whole,rings,tier:'L4'});
  }
  if(!items.length)return event;
  const ids=new Set(items.map(f=>f.id));
  return {...event,objectIds:event.objectIds.filter(id=>!ids.has(id)),
    clipHits:event.clipHits.filter(h=>!ids.has(h.featureId)),precision:{version:1,items,levels:[]}};
}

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
    out.sourceFloorId = selected || bound?.floorId || area.sourceFloorId || floorId || groundLevel(floors).id;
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
  const from = area.sourceFloorId || groundLevel(floors).id;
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
  // Snapshot only the IDs of destructible walls that exist at impact.
  // Later placements, including a new wall in the same spot, stay intact.
  const walls=enabled&&scene.fields?.some(f=>f.breakable)
    ? fieldFeatures(scene.fields.filter(f=>f.breakable),true) : [];
  const features=walls.length?[...map.features||[],...walls]:map.features||[];
  const simulation = enabled && (resolved.destructionVersion === 2 || resolved.destructionMode || map.destructionRules)
    ? commitProgressiveDamageEvent(before, resolved, features, categories, {
      ...map, lights: resolveEffectiveSceneLights({ lights: scene.lights ?? map.lights }, before.sceneEvents),
      occlusionShapes: scene.occlusionShapes?.length || map.occlusionShapes?.length ? resolveEffectiveOcclusionShapes(map, scene) : [],
    }) : null;
  const preview = simulation?.preview ?? createDamagePreview(enabled ? resolved : { ...resolved, destructionMode: 'none' }, features, categories, map);
  const next = simulation?.state ?? (enabled ? commitDamageEvent(before, resolved, preview) : before);
  let event = next !== before ? next.sceneEvents.at(-1) : null;
  const polygon = attackAreaToPolygon(resolved);
  const floors = playableFloors(map);
  const derived = floors.length > 1 || event ? deriveSceneState(next.sceneEvents) : {};
  if(event){
    const openings=changedOpenings(map,deriveSceneState(before.sceneEvents),derived);
    if(openings.length)preview.featureIds=[...new Set([...(preview.featureIds||[]),...openings])];
  }
  if(event&&walls.length)event=captureWallCuts(event,walls,derived);
  const review = [];
  let beforeWall, afterWall;
  const targets = (scene.tokens || []).filter(t => {
    const at = position(t, map);
    if (!t.actorId || !areaContainsToken(t, map, resolved, polygon, at, derived.floorSlabHits, floors)) return false;
    if (beforeWall === undefined) beforeWall = areaBarriers(scene, map, resolved.sourceFloorId, null, [resolved.origin, polygon]);
    const target = t.placement === 'map' ? t : { ...t, ...at };
    if (!beforeWall?.(resolved.origin, target)) return true;
    if (!event) return false;
    if (afterWall === undefined) afterWall = areaBarriers(scene, map, resolved.sourceFloorId, derived, [resolved.origin, polygon]);
    if (afterWall?.(resolved.origin, target)) return false;
    // A new side opening permits a GM ruling, never an automatic extra hit.
    review.push(t.id);
    return true;
  });
  const fallenTokens = event ? impactFalls(scene.tokens, map, derived, event) : [];
  const impacts = e => e && [e.id, e.type, e.areaSnapshot?.id, e.targetEventId, e.objectIds,
    e.clipHits?.map(h => h.featureId), e.destroyedLightIds, e.destructionTier, e.layerOps,
    e.areaSnapshot?.deepenMeters, e.areaSnapshot?.pitDepthMeters, e.craterPolygon,
    e.floorSlabHits, e.roofBreaches, e.shapeIds, e.precision];
  const guard = stableHash([scene.id, preview.signature, before.sceneEvents.map(impacts), impacts(event),
    targets.map(t => [t.id, t.actorId, t.actorLink !== false, position(t, map), t.floorId, t.elevationMeters]), fallenTokens,
    ...review]);
  return { ...preview, areaId: area.id, event, guard, fallenTokens, targetIds: targets.map(t => t.id),
    ...(review.length && { review }),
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
