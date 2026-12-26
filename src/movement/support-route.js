import { playableFloors, floorBase, slabRing, hasSlab, supportAt } from '../engine/support.js';
import { normalizePolygonGeometry, pointInPolygon } from '../engine/geometry.js';

// Split at exact polygon edges so a single long drag cannot skip a small hole.
function crossings(start, end, geometry, cuts) {
  const dx = end.x - start.x, dy = end.y - start.y;
  for (const polygon of normalizePolygonGeometry(geometry)) for (const ring of polygon) {
    for (let i = 1; i < ring.length; i++) {
      const x = ring[i-1][0], y = ring[i-1][1];
      const ex = ring[i][0] - x, ey = ring[i][1] - y;
      const det = dx * ey - dy * ex;
      if (Math.abs(det) < 1e-12) continue;
      const t = ((x-start.x)*ey - (y-start.y)*ex) / det;
      const u = ((x-start.x)*dy - (y-start.y)*dx) / det;
      if (u >= 0 && u <= 1 && t > 0 && t < 1) cuts.add(t);
    }
  }
}

// A staircase is a narrow path with a landing, not a radius around an entrance.
// Cross the landing in the direction of the steps. Walking across the hall does nothing.
function stairsAlong(start, end, map, derived, floors, cuts) {
  const steps = new Map();
  for (const s of map.portals || []) {
    if (!s.stair || s.kind !== 'floor' || s.locked) continue;
    const dx = s.targetX - s.x, dy = s.targetY - s.y, length = Math.hypot(dx,dy);
    if (!(length > 0)) continue;
    const distance = p => ((p.x-s.x)*dx + (p.y-s.y)*dy)/length;
    const before = distance(start), after = distance(end);
    const scale = map.metersPerUnit || 1;
    if (Math.abs(after-before) < Math.hypot(end.x-start.x,end.y-start.y)*0.55 || before === after) continue;
    const landing = length - Math.min(length * 0.25, 0.45 / scale);
    const t = (landing - before)/(after-before);
    if (t < 0 || t > 1 || (before > after && s.bidirectional !== true)) continue;
    const x = start.x + t*(end.x-start.x), y = start.y + t*(end.y-start.y);
    if (Math.abs((x-s.x)*dy - (y-s.y)*dx)/length * scale > (s.widthMeters || 1.5)/2) continue;
    const upper = floors.find(f => f.id === s.targetFloorId);
    if (!upper || !hasSlab(upper, {x,y}, derived.floorSlabHits) ||
      !hasSlab(upper, {x:s.targetX,y:s.targetY}, derived.floorSlabHits) ||
      derived.structuralCuts?.some(c => c.tier !== 'L4' && pointInPolygon(s,c.polygon))) continue;
    cuts.add(t);
    steps.set(t, after > before ? [s.floorId, s.targetFloorId] : [s.targetFloorId, s.floorId]);
  }
  return steps;
}

export function walkingRoute(map, derived, origin, waypoints, floorId) {
  const floors = playableFloors(map);
  // Legacy breaches keep their original explicit drop action and collision rules.
  if (derived.floorSlabHits?.some(h => !h.physical)) {
    derived = { ...derived, floorSlabHits: derived.floorSlabHits.filter(h => h.physical) };
  }
  const pits = derived.l0DepthBands?.filter(b => b.depthMeters < 0) || [];
  const steps = [];
  let from = origin;
  let level = { floorId, elevationMeters: origin.elevationMeters };
  const result = [];
  for (const [index, end] of waypoints.entries()) {
    const cuts = new Set([0,1]);
    for (const f of floors.slice(1)) if (slabRing(f)) crossings(from,end,slabRing(f),cuts);
    for (const hit of derived.floorSlabHits || []) crossings(from,end,hit.polygon,cuts);
    for (const pit of pits) crossings(from,end,pit.polygon,cuts);
    const stairs = stairsAlong(from,end,map,derived,floors,cuts);
    const ts = [...cuts].sort((a,b) => a-b);
    const at = t => ({x:from.x+(end.x-from.x)*t, y:from.y+(end.y-from.y)*t});
    let segmentStart = { ...from, ...level };
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i], sample = at(i+1 < ts.length ? (t+ts[i+1])/2 : t);
      const stair = stairs.get(t);
      const stairTarget = stair?.[0] === level.floorId && floors.find(f => f.id === stair[1]);
      let target = stairTarget ? {floorId: stairTarget.id, elevationMeters: floorBase(stairTarget)} : level;
      if (target.floorId !== floors[0].id || pits.length) {
        const next = supportAt(sample, map, derived, target.floorId, floors);
        if (next.floorId !== target.floorId || (target.floorId === floors[0].id &&
            (target.elevationMeters < 0 || pits.some(p => pointInPolygon(sample,p.polygon))))) target = next;
      }
      if (!stairTarget && level.elevationMeters < 0 && target.elevationMeters > level.elevationMeters)
        return { error: '离开深坑需要使用爬坑操作' };
      if (target.floorId === level.floorId && target.elevationMeters === level.elevationMeters) continue;
      const edge = at(t);
      const tip = { ...edge, ...level };
      steps.push({ start: segmentStart, end: tip, index });
      level = target;
      segmentStart = { ...edge, ...level };
    }
    from = { ...end, ...level };
    steps.push({ start: segmentStart, end: from, index });
    result.push(from);
  }
  return { steps, waypoints: result };
}
