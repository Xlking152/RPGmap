import { primaryFloorId, resolveTokenFloorId } from './floors.js';
import { pointInPolygon } from './geometry.js';
import { terrainElevationAt } from '../elevation/model.js';

export const isRoof = floor => floor?.kind === 'roof' || floor?.isRoof === true;
export const floorBase = floor => Number(floor?.baseElevationMeters ?? floor?.zRange?.[0] ?? 0);
const regionsBySlab = new WeakMap();
export function slabRing(floor) {
  const regions = floor?.floorSlab?.regions;
  if (!regions?.length) return floor?.floorSlab?.polygon || floor?.cutoutPolygon || floor?.baseImage?.cutoutPolygon;
  if (!regionsBySlab.has(regions)) regionsBySlab.set(regions,regions.map(p => [p]));
  return regionsBySlab.get(regions);
}
export const groundLevel = floors => floors.find(f => f.kind !== 'basement') || floors[0];
export const airborne = token => token?.flying || token?.levitating || token?.movementMode === 'fly' || token?.movement?.mode === 'fly';
export function playableFloors(map) {
  const floors = (map.floors || []).filter(f => !isRoof(f));
  return floors.length ? floors.sort((a,b) => floorBase(a) - floorBase(b) || (a.floorIndex || 0) - (b.floorIndex || 0))
    : [{ id: primaryFloorId(map), baseElevationMeters: 0 }];
}

export function hasSlab(floor, point, hits) {
  const ring = slabRing(floor);
  return (!ring || pointInPolygon(point, ring)) &&
    !hits?.some(h => h.floorId === floor.id && pointInPolygon(point, h.polygon));
}

// Only descend. Entering the footprint of a higher floor never lifts a walker.
export function supportAt(point, map, derived, fromFloorId, floors = playableFloors(map)) {
  const start = floors.findIndex(f => f.id === fromFloorId);
  let breachedGround = false;
  const ground = groundLevel(floors);
  for (let i = start; i >= 0; --i) {
    if (floors[i] === ground) {
      if (i && derived.floorSlabHits?.some(h => h.floorId === ground.id && pointInPolygon(point,h.polygon))) {
        breachedGround = true;
        continue;
      }
      break;
    }
    if (hasSlab(floors[i], point, derived.floorSlabHits)) {
      return { floorId: floors[i].id, elevationMeters: floorBase(floors[i]) };
    }
  }
  if (breachedGround || floors[start]?.kind === 'basement')
    return {floorId:fromFloorId, elevationMeters:floorBase(floors[start]), unsupported:true};
  return { floorId: ground.id, elevationMeters: floorBase(ground) + terrainElevationAt(point, map, derived) };
}

// A solid intermediate floor shields a target, including across several storeys.
// Project each target onto the slab at its own XY. A hole elsewhere cannot expose it.
export function openColumn(point, fromId, toId, floors, hits, explicitHeight = false) {
  if (fromId === toId) return true;
  const a = floors.findIndex(f => f.id === fromId), b = floors.findIndex(f => f.id === toId);
  if (a < 0 || b < 0) return false;
  for (let i = Math.min(a,b) + 1; i <= Math.max(a,b); i++) {
    // Older maps sometimes declare only a list of levels. Explicit height
    // queries on them have no authored floor polygon to obstruct the blast.
    if (explicitHeight && !slabRing(floors[i])) continue;
    if (hasSlab(floors[i], point, hits)) return false;
  }
  return true;
}

export function impactFalls(tokens, map, derived, event) {
  const floors = playableFloors(map), falls = [];
  for (const t of tokens || []) {
    if (t.placement === 'feature' || airborne(t) || !Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
    const fromFloorId = resolveTokenFloorId(t, map);
    const hole = event.floorSlabHits?.find(h => h.floorId === fromFloorId && pointInPolygon(t, h.polygon));
    const pit = fromFloorId === groundLevel(floors).id && event.destructionTier === 'L0' &&
      event.craterPolygon && pointInPolygon(t, event.craterPolygon);
    if (!hole && !pit) continue;
    const base = floorBase(floors.find(f => f.id === fromFloorId));
    const target = supportAt(t, map, derived, fromFloorId, floors);
    const z = Number(t.elevationMeters) || base;
    if (fromFloorId === target.floorId && z <= target.elevationMeters) continue;
    falls.push({ tokenId: t.id, fromFloorId, toFloorId: target.floorId,
      fallHeightMeters: Math.max(0, Math.round((z - target.elevationMeters) * 1000) / 1000),
      targetElevationMeters: target.elevationMeters, breachId: hole?.id || event.id });
  }
  return falls;
}
