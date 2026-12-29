import { distance, newId, rectangle, round, sizeOf, isOpening, snapGrid, doorOffset, alongWall } from './project.js';
import { checkPolygon, segmentsIntersect } from '../map-package/polygon-validation.js';
import { snapToImage } from './calibration.js';
import { contours, withContours } from './regions.js';
import { polygonUnion } from '../engine/geometry.js';

export const openBrush = shape => ['line','polyline','pen','path'].includes(shape);
export const handBrush = shape => ['freehand','pen','path'].includes(shape);
export const boundedBrush = shape => ['rectangle','ellipse','square','circle','sector'].includes(shape);

export function ellipse(a, b) {
  const halfX = (b[0] - a[0]) / 2, halfY = (b[1] - a[1]) / 2;
  return Array.from({ length: 48 }, (_, i) => {
    const angle = i * Math.PI / 24;
    return [round(a[0] + halfX * (1 + Math.cos(angle))), round(a[1] + halfY * (1 + Math.sin(angle)))];
  });
}

// Make hand-drawn contours independent of pointer event frequency. Preserve
// corners, without producing one physical wall per mousemove.
export function simplifyStroke(points, tolerance) {
  if (points.length <= 2) return points;
  const indices = new Set([0, points.length - 1]);
  const pending = [[0, points.length - 1]];
  while (pending.length) {
    const [start, end] = pending.pop();
    const a = points[start], b = points[end], dx = b[0] - a[0], dy = b[1] - a[1];
    let furthest = tolerance, split;
    for (let i = start + 1; i < end; i++) {
      const p = points[i];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
      if (d > furthest) { furthest = d; split = i; }
    }
    if (split !== undefined) {
      indices.add(split);
      pending.push([start, split], [split, end]);
    }
  }
  return [...indices].sort((a, b) => a - b).map(i => points[i]);
}

export function brushPoints(shape, points, grid, options = {}) {
  if (points.length < 2) return points;
  const a = points[0], b = points.at(-1);
  if (shape === 'rectangle') return rectangle(points[0], points.at(-1));
  if (shape === 'ellipse') return ellipse(points[0], points.at(-1));
  if (shape === 'square') {
    const side = Math.max(Math.abs(b[0]-a[0]),Math.abs(b[1]-a[1]));
    return rectangle(a,a.map((v,i) => round(v + (v > b[i] ? -side : side))));
  }
  if (shape === 'circle' || shape === 'sector') {
    const circle = shape === 'circle', radius = distance(a,b);
    const span = circle ? Math.PI * 2 : (options.angle || 60) * Math.PI / 180;
    const start = circle ? 0 : Math.atan2(b[1]-a[1],b[0]-a[0])-span/2;
    const n = Math.max(circle ? 8 : 2, Math.min(Math.ceil(span*24/Math.PI),Math.floor(radius*span/0.105)));
    const arc = Array.from({ length:n + Number(!circle) },(_,i) => {
      const angle = start + span*i/n;
      return [round(a[0]+radius*Math.cos(angle)), round(a[1]+radius*Math.sin(angle))];
    });
    return circle ? arc : [a,...arc];
  }
  const line = handBrush(shape) ? simplifyStroke(points, options.tolerance ?? Math.max(0.1, grid.meters / 10)) : points;
  if (line.length > 2 && !openBrush(shape) && distance(line[0], line.at(-1)) < 0.00001) return line.slice(0, -1);
  return line;
}

export function checkStroke(points, grid, closed, allowCross = false) {
  if (points.length > 512) throw new Error('轮廓超过 512 个顶点，请加大简化距离或分段描绘。');
  if (points.length < (closed ? 3 : 2)) throw new Error('请继续绘制轮廓。');
  const size = sizeOf(grid);
  if (!closed) {
    if (points.some((point,i) => point.some((v,n) => v < 0 || v > size[n]) || (i && distance(point,points[i-1]) < .00001))) {
      throw new Error('线段越界或端点重复，请调整。');
    }
    if (!allowCross) for (let i=1;i<points.length;i++) {
      for (let j=1;j<i-1;j++) if (segmentsIntersect(points[j-1],points[j],points[i-1],points[i])) {
        throw new Error('第 '+j+' 和 '+i+' 段自相交，请回退或移动端点。');
      }
    }
    return;
  }
  const errors = [];
  checkPolygon(points,'轮廓',...size,errors);
  if (errors.length) throw new Error(errors[0].message);
}

// Merge the stroke and its joints once, at pointer-up. Preserve empty islands
// if the author has circled back around an interior space.
export function paintPath(points,width) {
  const pieces = points.slice(1).map((b,i) => {
    const a = points[i], len = distance(a,b);
    if (len < .001) throw new Error('笔迹端点过近。');
    const offset = [a[1]-b[1],b[0]-a[0]].map(n => n*width/(2*len));
    return [a,b,b,a].map((p,n) => p.map((v,k) => round(v+(n<2 ? 1 : -1)*offset[k])));
  });
  for (const [x,y] of points.slice(1,-1)) {
    pieces.push(Array.from({ length:12 },(_,i) =>
      [x+width/2*Math.cos(i*Math.PI/6),y+width/2*Math.sin(i*Math.PI/6)]));
  }
  let shapes = pieces;
  while (shapes.length > 1) {
    const next = [];
    for (let i=0; i<shapes.length; i+=2) next.push(shapes[i+1] ? polygonUnion(shapes[i],shapes[i+1]) : shapes[i]);
    shapes = next;
  }
  if (pieces.length === 1) return { points:pieces[0] };
  return withContours({},shapes[0].map(poly => poly.map(ring => ring.slice(0,-1).map(p => p.map(round)))));
}

export function snapPoint(point, state, delta = false) {
  if (state.pixel && state.layer) return snapToImage(state.layer,point,delta).map(round);
  return snapGrid(point,state.step,state.project?.grid || {},delta);
}

export function snapEdge(point, objects, margin, ignore) {
  let closest, segment, gap = margin;
  for (const wall of objects) {
    if (wall.kind !== 'wall' || wall.id === ignore) continue;
    for (const p of [wall.start,wall.end]) {
      const d = distance(point,p);
      if (d <= margin) { closest = p; margin = d; }
    }
    const t = doorOffset(wall,point,null,false);
    if (t > 0 && t < distance(wall.start,wall.end)) {
      const p = alongWall(wall,t), d = distance(point,p);
      if (d <= gap) { segment = p; gap = d; }
    }
  }
  return closest || segment;
}

export function moveHandle(item, { part, ring, index, edge }, xy, remove = false) {
  const wall = !!item.start;
  if (isOpening(item.kind) || item.at) throw new Error('请先选择墙或地块。');
  const paths = wall ? [[[item.start,item.end]]] : contours(item).map(p => p.map(r => [...r]));
  const points = paths[part][ring];
  if (remove) points.splice(index,1);
  else if (edge) {
    const next = (index+1)%points.length;
    for (const i of [index,next]) points[i] = points[i].map((n,k) => round(n+xy[k]));
  } else points[index] = xy;
  return wall ? { ...item, start:points[0], end:points[1] } : withContours(item,paths);
}

export function wallSegments(points, material, thickness, close = true) {
  if (points.length < (close ? 3 : 2)) throw new Error('请先画出完整的轮廓。');
  for (let i=0; i<points.length-(close ? 0 : 1); i++) {
    const p = points[i], b = points[(i+1)%points.length];
    if (distance(p,b) < .1) throw new Error('第 '+(i+1)+' 段墙短于 0.1 米，请减少顶点或提高简化距离。');
    if (close || i) {
      const a = points[(points.length+i-1)%points.length];
      const dot = (a[0]-p[0])*(b[0]-p[0]) + (a[1]-p[1])*(b[1]-p[1]);
      if (dot > .999 * distance(a,p)*distance(p,b)) throw new Error('第 '+(i+1)+' 个墙角过窄，请移动转角。');
    }
  }
  return points.slice(0, close ? points.length : -1).map((start, i) => ({
    kind: 'wall', id: newId('wall'), material, thickness, start, end: points[(i + 1) % points.length],
  }));
}
