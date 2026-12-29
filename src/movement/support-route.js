import { playableFloors, floorBase, slabRing, hasSlab, supportAt, groundLevel } from '../engine/support.js';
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
function stairsAlong(start, end, map, derived, floors, cuts, diameter) {
  const steps = new Map();
  for (const s of map.portals || []) {
    if (!s.stair || s.kind !== 'floor' || s.locked) continue;
    const flight = s.stairFeatureId || 'stair:'+s.id;
    if (derived.destroyedObjectIds?.includes(flight) || derived.clipHits?.some(h=>h.featureId===flight)) continue;
    const dx = s.targetX - s.x, dy = s.targetY - s.y, length = Math.hypot(dx,dy);
    if (!(length > 0)) continue;
    const distance = p => ((p.x-s.x)*dx + (p.y-s.y)*dy)/length;
    const before = distance(start), after = distance(end);
    const scale = map.metersPerUnit || 1;
    if (Math.abs(after-before) < Math.hypot(end.x-start.x,end.y-start.y)*0.55 || before === after) continue;
    const landing = length - Math.min(length * 0.25, 0.45 / scale);
    const t = (landing - before)/(after-before);
    // A waypoint on the landing belongs to the segment arriving there.
    if (t <= 1e-9 || t > 1 || (before > after && s.bidirectional !== true)) continue;
    const x = start.x + t*(end.x-start.x), y = start.y + t*(end.y-start.y);
    const lateral = Math.abs((x-s.x)*dy - (y-s.y)*dx)/length * scale;
    if (lateral * 2 + (s.widthMeters == null ? 0 : diameter) > (s.widthMeters || 1.5) + 1e-7) continue;
    const upper = floors.find(f => f.id === s.targetFloorId);
    const lower = floors.find(f => f.id === s.floorId);
    if (!upper || !lower || !hasSlab(lower, s, derived.floorSlabHits) ||
      !hasSlab(lower, {x,y}, derived.floorSlabHits) || !hasSlab(upper, {x,y}, derived.floorSlabHits) ||
      !hasSlab(upper, {x:s.targetX,y:s.targetY}, derived.floorSlabHits) ||
      derived.structuralCuts?.some(c => !c.precise && ['L0','L1'].includes(c.tier) && pointInPolygon(s,c.polygon))) continue;
    cuts.add(t);
    // Stacked flights can have exactly the same XY intercept. Keep candidates
    // by departure floor until earlier crossings have resolved the walker.
    if (!steps.has(t)) steps.set(t,new Map());
    const [from,to] = after > before ? [s.floorId,upper] : [s.targetFloorId,lower];
    const old = steps.get(t).get(from);
    if (!old || lateral < old.lateral || (lateral === old.lateral && s.id < old.id))
      steps.get(t).set(from,{id:s.id,lateral,to,landing: after > before ? [s.targetX,s.targetY] : [s.x,s.y]});
  }
  return steps;
}

export function walkingRoute(map, derived, origin, waypoints, floorId, diameter = 0) {
  const floors = playableFloors(map);
  const ground = groundLevel(floors);
  // Legacy breaches keep their original explicit drop action and collision rules.
  if (derived.floorSlabHits?.some(h => !h.physical)) {
    derived = { ...derived, floorSlabHits: derived.floorSlabHits.filter(h => h.physical) };
  }
  const pits = derived.l0DepthBands?.filter(b => b.depthMeters < 0) || [];
  const steps = [];
  let from = origin;
  let level = { floorId, elevationMeters: origin.elevationMeters };
  const result = [];
  let stairLanding = false;
  for (const [index, end] of waypoints.entries()) {
    const cuts = new Set([0,1]);
    for (const f of floors) if (f !== ground && slabRing(f)) crossings(from,end,slabRing(f),cuts);
    for (const hit of derived.floorSlabHits || []) crossings(from,end,hit.polygon,cuts);
    for (const pit of pits) crossings(from,end,pit.polygon,cuts);
    const stairs = stairsAlong(from,end,map,derived,floors,cuts,diameter);
    const ts = [...cuts].sort((a,b) => a-b);
    const at = t => ({x:from.x+(end.x-from.x)*t, y:from.y+(end.y-from.y)*t});
    let segmentStart = { ...from, ...level };
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i], sample = at(i+1 < ts.length ? (t+ts[i+1])/2 : t);
      const stair = stairs.get(t)?.get(level.floorId);
      const stairTarget = stair?.to;
      let target = stairTarget ? {floorId: stairTarget.id, elevationMeters: floorBase(stairTarget)} : level;
      if (target.floorId !== ground.id || pits.length || ground !== floors[0]) {
        const next = supportAt(sample, map, derived, target.floorId, floors);
        if (next.unsupported) return {code:'path_blocked',error:'地下层边界外没有可用的落脚面。'};
        if (next.floorId !== target.floorId || (target.floorId === ground.id &&
            (target.elevationMeters < 0 || pits.some(p => pointInPolygon(sample,p.polygon))))) target = next;
      }
      if (!stairTarget && level.floorId === ground.id && level.elevationMeters < 0 && target.elevationMeters > level.elevationMeters)
        return { error: '离开深坑需要使用爬坑操作' };
      if (target.floorId === level.floorId && target.elevationMeters === level.elevationMeters) continue;
      const edge = at(t);
      const tip = { ...edge, ...level };
      steps.push({ start: segmentStart, end: tip, index });
      // Permit a precise stair endpoint only when the last segment really
      // crosses its working flight and the landing still has support.
      stairLanding = index === waypoints.length-1 && !!stair && stairTarget.id === target.floorId &&
        Math.hypot(end.x-stair.landing[0],end.y-stair.landing[1]) <= 2e-6;
      level = target;
      segmentStart = { ...edge, ...level };
    }
    from = { ...end, ...level };
    steps.push({ start: segmentStart, end: from, index });
    result.push(from);
  }
  return { steps, waypoints: result, stairLanding };
}
