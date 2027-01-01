import { attackAreaToPolygon, featureToPolygon, hitTestFeatures, pointInPolygon, polygonIntersection, polygonArea } from './geometry.js';
import { occlusionShapeFloor } from '../vision/occlusion-model.js';
import { floorBase, isRoof, playableFloors, slabRing, groundLevel } from './support.js';

function intersections(poly, ring) {
  if (!ring) return [poly];
  return polygonIntersection(poly, ring).filter(parts => polygonArea(parts) > 1e-7).map(parts => parts[0]);
}

// Physical layers are independent of damage magnitude and the legacy material progression.
// Save the cut and the affected IDs, never a copy of the artwork.
export function structurePlan(area, features, map, eventId) {
  const floors = playableFloors(map);
  const street = groundLevel(floors);
  const source = area.sourceFloorId || street.id;
  const start = floors.findIndex(f => f.id === source);
  if (start < 0) throw new Error('请选择可站立的起始楼层');
  const layers = area.destructionLayers ?? 1;
  const mode = area.destructionMode || 'progressive';
  if (mode === 'progressive' && layers > start + 1) throw new Error('超出起始楼层可破坏的层数');
  // Different JS engines can differ by a few ulps on sin/cos. Snap the
  // generated outline at the geometry tolerance before clipping so the GM
  // preview and server agree on the same cuts. Keep the original area exact.
  const ring = attackAreaToPolygon(area).map(([x, y]) => [Math.round(x * 1e9) / 1e9, Math.round(y * 1e9) / 1e9]);
  const polygon = ring.map(([x,y]) => ({x,y}));
  const surface = mode==='progressive' && source===street.id;
  const policy = surface && layers===1 ? area.bridgePolicy : null;
  const only = policy==='only', protect = policy==='protect';
  const bridge = only || (!policy && surface && features.some(f =>
    f.bridgeOverWater && (f.floorId || street.id) === source && pointInPolygon(area.origin, featureToPolygon(f))));
  const local = area.damageFloorMode === "local";
  const clear = !local && !bridge && !protect && (mode !== 'progressive' || layers === start + 1);
  const first = local ? start : clear ? 0 : start - layers + 1;
  const last = clear ? floors.length - 1 : start;
  const below = floors[Math.max(0, first - 1)];
  const tier = mode === 'obliterate' ? 'L0' : bridge ? 'water' : clear ? 'L1' : 'L4';
  const floorSlabHits = [], roofBreaches = [];
  const supports = features.filter(f => f.supportSurface===true);
  const selected = new Set(floors.slice(first, last + 1).map(f => f.id));
  for (let i = Math.max(1, first); !local && !bridge && !protect && i <= last; i++) {
    const floor = floors[i];
    // A street slab is a basement ceiling only within the basement footprint.
    const footprint = floor===street ? slabRing(floors[i-1]) : slabRing(floor);
    for (const clipped of intersections(ring, footprint)) {
      const support = supports.find(f => f.floorId===floor.id && pointInPolygon(clipped[0],featureToPolygon(f)));
      floorSlabHits.push({ id: eventId + '-slab-' + floorSlabHits.length, floorId: floor.id,
        ...(support ? {slabFeatureId:support.id} : {}),
        createsDropTo: below.id, polygon: clipped, fallHeightMeters: Math.max(0, floorBase(floor) - floorBase(below)) });
    }
  }
  if (last === floors.length - 1 && (clear || floorSlabHits.length)) {
    for (const floor of (map.floors || []).filter(isRoof)) {
      selected.add(floor.id);
      for (const clipped of intersections(ring, slabRing(floor))) {
        roofBreaches.push({ id: eventId + '-roof-' + roofBreaches.length, floorId: floor.id,
          belowFloorId: below.id, polygon: clipped });
      }
    }
  }
  const applies = item => selected.has(item.floorId || street.id);
  const candidates = bridge ? features.filter(f => applies(f) && (f.bridgeOverWater || !only && f.layer === 'L5'))
    : protect ? features.filter(f => applies(f) && !f.bridgeOverWater && !f.isWater && f.layer!=='L3' && !f.supportSurface)
    : clear ? features : features.filter(f=>applies(f) && !(local && f.supportSurface));
  const hits = hitTestFeatures(ring, candidates, null, map);
  const clipHits = [], objectIds = [], counts = {}, featureIds = [], layerOps = [];
  for (const h of hits) {
    const id = h.featureId;
    if (!id || h.intersectionArea <= 0) continue;
    featureIds.push(id);
    counts[h.category] = (counts[h.category] || 0) + 1;
    if (h.coverage >= 1 - 1e-9) objectIds.push(id);
    else clipHits.push({featureId: id, polygon});
    layerOps.push({featureId: id, fromTier: h.feature.layer || 'L4', toTier: tier});
  }
  const shapes = bridge ? [] : (map.occlusionShapes || []).filter(s => s.enabled !== false &&
    (clear || selected.has(occlusionShapeFloor(s, map, map.occlusionShapes))) && s.points?.length && polygonArea(polygonIntersection(ring, s.points)) > 1e-7);
  const bridges = only || protect ? new Set(features.filter(f => f.bridgeOverWater).map(f => f.id)) : null;
  const lights = (map.lights || []).filter(l => l.state !== 'destroyed' && !l.tokenId &&
    (!bridges || bridges.has(l.attachedFeatureId)===only) &&
    (clear || applies(l)) && Number.isFinite(l.x) && Number.isFinite(l.y) &&
    (pointInPolygon(l, ring) || objectIds.includes(l.attachedFeatureId)));
  return { tier, floorSlabHits, roofBreaches, lights, shapeIds: shapes.map(s => s.id),
    layerOps, clipHits, objectIds, featureIds, counts, craterPolygon: clear ? polygon : null,
    hits: hits.map(h => ({ featureId:h.featureId, category:h.category, mode:h.mode, coverage:h.coverage })) };
}
