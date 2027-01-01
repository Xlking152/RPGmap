import { MOVEMENT_STEPS, normalizeMovementStep } from './snap.js';
export const MOVEMENT_DISTANCE_STEPS = MOVEMENT_STEPS;
export const normalizeMovementDistanceStep = normalizeMovementStep;

export function movementDisplayCost(distance, step = 5) {
  const normalizedStep = normalizeMovementStep(step);
  const meters = Math.max(0, Number(distance) || 0);
  if (!meters) return 0;
  return Math.ceil((meters - 1e-9) / normalizedStep) * normalizedStep;
}
function copyPoint(point) { return { x: Number(point.x), y: Number(point.y) }; }
function pointDistance(a, b) { return Math.hypot(Number(b.x) - Number(a.x), Number(b.y) - Number(a.y)); }
export function polylineDistance(points, metersPerUnit = 1) {
  let distance = 0;
  for (let index = 1; index < (points?.length || 0); index += 1) distance += pointDistance(points[index - 1], points[index]);
  return distance * Number(metersPerUnit || 1);
}
export function pointAlongPolyline(points, fraction = 0.5) {
  if (!points?.length) return null;
  if (points.length === 1) return copyPoint(points[0]);
  const lengths = [];
  let total = 0;
  for (let index = 1; index < points.length; index += 1) { const length = pointDistance(points[index - 1], points[index]); lengths.push(length); total += length; }
  if (!total) return copyPoint(points[0]);
  const target = Math.max(0, Math.min(1, Number(fraction))) * total;
  let walked = 0;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index];
    if (walked + length >= target) {
      const local = length ? (target - walked) / length : 0;
      const from = points[index]; const to = points[index + 1];
      return { x: Number(from.x) + (Number(to.x) - Number(from.x)) * local, y: Number(from.y) + (Number(to.y) - Number(from.y)) * local };
    }
    walked += length;
  }
  return copyPoint(points.at(-1));
}
function nearestForwardIndex(points, point, startIndex) {
  let bestIndex = startIndex; let bestDistance = Infinity;
  for (let index = startIndex; index < points.length; index += 1) {
    const distance = pointDistance(points[index], point);
    if (distance < bestDistance) { bestDistance = distance; bestIndex = index; }
  }
  return bestIndex;
}
export function splitRouteByWaypoints(routePoints, waypoints = [], metersPerUnit = 1) {
  const points = (routePoints || []).map(copyPoint);
  if (points.length < 2) return [];
  const boundaries = [0];
  let searchFrom = 1;
  for (const waypoint of waypoints) {
    const index = nearestForwardIndex(points, waypoint, searchFrom);
    const last = boundaries.at(-1);
    if (index <= last || index >= points.length - 1) continue;
    boundaries.push(index);
    searchFrom = Math.min(points.length - 1, index + 1);
  }
  boundaries.push(points.length - 1);
  const segments = [];
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const fromIndex = boundaries[index]; const toIndex = boundaries[index + 1];
    if (toIndex <= fromIndex) continue;
    const segmentPoints = points.slice(fromIndex, toIndex + 1);
    const distance = polylineDistance(segmentPoints, metersPerUnit);
    if (distance <= 1e-9) continue;
    segments.push({ index: segments.length, points: segmentPoints, distance, midpoint: pointAlongPolyline(segmentPoints, 0.5) });
  }
  return segments;
}
export function summarizeMovementSegments(segments, step = 5) {
  const normalizedStep = normalizeMovementStep(step);
  const rows = (segments || []).map(segment => ({ ...segment, displayCost: movementDisplayCost(segment.distance, normalizedStep) }));
  return {
    step: normalizedStep,
    segments: rows,
    actualDistance: rows.reduce((sum, segment) => sum + segment.distance, 0),
    displayCost: rows.reduce((sum, segment) => sum + segment.displayCost, 0),
  };
}

// Color is advisory at the ruleset speed. Only an actual budget or collision
// prevents movement. A waypoint may straddle both cost thresholds.
export function movementRouteBands(route, inspection = {}, metersPerUnit = 1) {
  const budget = inspection.budgetMeters ?? Infinity;
  const spent = inspection.spentMeters || 0;
  const speed = inspection.speedMeters > 0 ? inspection.speedMeters : Infinity;
  const normalUntil = Number.isFinite(speed) && inspection.speedUnits > 0
    ? spent + Math.max(0, speed - inspection.speedUnits * speed) : speed;
  const bands = [], segments = [];
  let distance = 0, cost = 0;
  for (let i = 1; i < route.length; i++) {
    const from = route[i - 1], to = route[i];
    const segment = inspection.segments?.[i - 1];
    const length = segment?.distanceMeters ?? pointDistance(from, to) * metersPerUnit;
    const charge = segment?.costMeters ?? length;
    const blocked = !segment && inspection.valid === false;
    const start = spent + cost, end = start + charge;
    const cuts = [normalUntil, budget].filter(value => value > start && value < end)
      .map(value => (value - start) / charge).sort((a, b) => a - b);
    const at = fraction => ({ x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction });
    let left = 0;
    for (const right of [...cuts, 1]) {
      if (right <= left) continue;
      const mid = start + charge * (left + right) / 2;
      const kind = blocked || mid > budget ? 'blocked' : mid > normalUntil ? 'extended' : 'normal';
      const last = bands.at(-1);
      if (last?.kind === kind) last.points.push(at(right));
      else bands.push({ kind, points: [at(left), at(right)] });
      left = right;
    }
    segments.push({ midpoint: at(.5), distance: length, cost: blocked ? null : charge });
    distance += length;
    if (!blocked) cost += charge;
  }
  return { bands, segments, distance, cost, remaining: Number.isFinite(budget) ? Math.max(0, budget - spent) : null };
}

export function remainingSpeed({speedMeters:s,speedUnits,spentMeters=0,budgetMeters}={}){
  const budget=budgetMeters==null?Infinity:budgetMeters-spentMeters;
  const speed=s>0?s-(speedUnits==null?spentMeters:speedUnits*s):Infinity;
  const left=Math.min(budget,speed);
  return Number.isFinite(left)?Math.max(0,left):null;
}

// Test each cell interval (including corner grazes) before asking the
// movement engine for terrain, contacts or blocking geometry.
export function knownRoute(route,cell,known){
  for(let i=1;i<route.length;i++){
    const a=route[i-1],b=route[i],cuts=[0,1];
    for(const key of ['x','y']){
      const lo=Math.min(a[key],b[key]),hi=Math.max(a[key],b[key]);
      if(!Number.isFinite(hi-lo)||!(cell>0)||(hi-lo)/cell>10000)return false;
      for(let k=Math.floor(lo/cell)+1;k*cell<hi;k++)cuts.push((k*cell-a[key])/(b[key]-a[key]));
    }
    cuts.sort((a,b)=>a-b);
    const test=t=>known(Math.floor((a.x+(b.x-a.x)*t)/cell),Math.floor((a.y+(b.y-a.y)*t)/cell));
    if(!test(0)||!test(1)||cuts.some((v,j)=>j&&!test((v+cuts[j-1])/2)))return false;
  }
  return true;
}

// Only used for an actual exploration request. Intersect party knowledge before
// geometry queries. Never send the rest of the route across an unseen boundary.
export function explorationPrefix(origin, route, members, cell, known) {
  const prefix = [];
  let from = origin;
  for (const to of route) {
    const length = Math.hypot(to.x-from.x,to.y-from.y);
    const visible = (a,b) => members.every(({dx,dy}) => knownRoute([
      {x:a.x+dx,y:a.y+dy},{x:b.x+dx,y:b.y+dy}
    ],cell,known));
    if (visible(from,to)) {
      prefix.push(to);
      from = to;
      continue;
    }
    if (!(cell > 0) || !Number.isFinite(length) || length/cell > 10000) return null;
    // One exploration quantum beyond the last jointly known point, irrespective
    // of how much of the route precedes it. Preserve all bends before that.
    let low = 0, high = length;
    const point = d => d >= length ? to : {
      x:from.x+(to.x-from.x)*d/length, y:from.y+(to.y-from.y)*d/length,
      ...(Number.isFinite(to.elevationMeters) && {elevationMeters:
        (from.elevationMeters??0)+(to.elevationMeters-(from.elevationMeters??0))*d/length})
    };
    if (visible(from,from)) {
      for (let i=0; i<40 && high-low>1e-8; i++) {
        const mid=(low+high)/2;
        if (visible(from,point(mid))) low=mid;
        else high=mid;
      }
    }
    prefix.push(point(Math.min(length,low+cell)));
    return {waypoints:prefix,unknown:true};
  }
  return {waypoints:route,unknown:false};
}
