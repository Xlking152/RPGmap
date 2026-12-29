import { polygonDifference, polygonIntersection, polygonUnion, polygonArea, pointInPolygon } from '../engine/geometry.js';

export const contours = item => [[item.points,...(item.holes || [])],...(item.islands || [])];
export const hasHoles = item => item.holes?.length || item.islands?.length;
const open = ring => {
  const [x,y] = ring[0];
  const p = x === ring.at(-1)[0] && y === ring.at(-1)[1] ? ring.slice(0,-1) : ring;
  return p.map(pair => pair.map(v => Math.round(v * 1e6) / 1e6));
};

export function withContours(item, paths) {
  if (!paths.length) throw new Error('选区为空，原地块保持不变。');
  const [[points,...holes],...islands] = paths;
  const next = { ...item, points };
  if (holes.length) next.holes = holes; else delete next.holes;
  if (islands.length) next.islands = islands; else delete next.islands;
  return next;
}

export function combineContours(item, operation, points) {
  const clip = { add:polygonUnion, subtract:polygonDifference, intersect:polygonIntersection }[operation];
  if (!clip) throw new Error('选区组合方式无效。');
  return withContours(item,clip(contours(item),points).map(rings => rings.map(open)));
}

export function containsPoint(item, point) {
  return contours(item).some(([outer,...holes]) =>
    pointInPolygon(point,outer) && !holes.some(hole => pointInPolygon(point,hole)));
}

export function verifyRings(paths) {
  for (let i=0; i<paths.length; i++) {
    const [outer,...holes] = paths[i];
    for (let j=0; j<holes.length; j++) {
      const hole = holes[j];
      if (hole.some(p => !pointInPolygon(p,outer,false)) || polygonDifference(hole,outer).length ||
          holes.slice(0,j).some(h => polygonIntersection(h,hole).length)) throw new Error('扣除区须在轮廓内，且不能相互覆盖。');
    }
    if (paths.slice(0,i).some(p => polygonIntersection(p,paths[i]).length)) throw new Error('分离的地块不能相互覆盖。');
  }
}

// The runtime consumes simple polygons. Split across an interior ring, never
// replace a concave shape with its bounding rectangle. Keep editable rings in
// the source project. Holes share one identity with their surrounding patch.
export function simpleRegions(item) {
  if (!hasHoles(item)) return [item.points];
  const pending = contours(item).slice(), out = [];
  const expected = polygonArea(pending);
  while (pending.length) {
    const part = pending.pop();
    if (part.length === 1) { out.push(open(part[0])); continue; }
    const xs = part[1].map(p => p[0]);
    const x = (Math.min(...xs)+Math.max(...xs))/2;
    const box = [[-1,-1],[x,-1],[x,1281],[-1,1281]];
    const pieces = [...polygonIntersection(part,box),...polygonDifference(part,box)];
    if (!pieces.length || pieces.some(p => p.length >= part.length) || pending.length+out.length+pieces.length > 256) {
      throw new Error('扣除区过于复杂，请拆成较小的地块。');
    }
    pending.push(...pieces);
  }
  if (Math.abs(expected-out.reduce((sum,poly) => sum+polygonArea(poly),0)) > Math.max(1e-5,expected*1e-6)) {
    throw new Error('拆分轮廓后面积不一致，请检查窄缝。');
  }
  return out;
}
