const BOUND_EPSILON = 1e-3;
const AREA_EPSILON = 1e-6;

function normalizePoints(raw) {
  if (!Array.isArray(raw)) return null;
  let pts = raw.map(p => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p?.x), Number(p?.y)]));
  if (pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) {
    pts = pts.slice(0, -1);
  }
  return pts;
}

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a, b, p) {
  return Math.abs(cross(a, b, p)) <= 1e-9
    && p[0] >= Math.min(a[0], b[0]) - 1e-9
    && p[0] <= Math.max(a[0], b[0]) + 1e-9
    && p[1] >= Math.min(a[1], b[1]) - 1e-9
    && p[1] <= Math.max(a[1], b[1]) + 1e-9;
}

export function segmentsIntersect(a, b, c, d) {
  const c1 = cross(a, b, c);
  const c2 = cross(a, b, d);
  const c3 = cross(c, d, a);
  const c4 = cross(c, d, b);
  if (((c1 > 0 && c2 < 0) || (c1 < 0 && c2 > 0)) && ((c3 > 0 && c4 < 0) || (c3 < 0 && c4 > 0))) {
    return true;
  }
  return onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}

export function checkPolygon(rawPoints, label, width, height, errors) {
  const points = normalizePoints(rawPoints);
  if (!points || points.length < 3) {
    errors.push({ code: 'invalid_polygon_vertices', label, message: `${label} 顶点数必须 >= 3` });
    return;
  }
  for (let i = 0; i < points.length; i += 1) {
    const [x, y] = points[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      errors.push({ code: 'invalid_polygon_coordinate', label, message: `${label} 顶点 [${i}] 坐标非法` });
      return;
    }
    if (width > 0 && height > 0) {
      if (x < -BOUND_EPSILON || y < -BOUND_EPSILON || x > width + BOUND_EPSILON || y > height + BOUND_EPSILON) {
        errors.push({
          code: 'polygon_out_of_bounds',
          label,
          message: `${label} 顶点 [${i}] (${x}, ${y}) 超出地图边界 [0, ${width}] × [0, ${height}]`,
        });
        break;
      }
    }
  }
  let doubleArea = 0;
  let selfIntersecting = false;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-9) {
      errors.push({ code: 'degenerate_polygon_edge', label, message: `${label} 存在零长度重复边点` });
      return;
    }
    doubleArea += a[0] * b[1] - b[0] * a[1];
    for (let j = i + 2; j < points.length; j += 1) {
      if (i === 0 && j === points.length - 1) continue;
      if (segmentsIntersect(a, b, points[j], points[(j + 1) % points.length])) {
        selfIntersecting = true;
        break;
      }
    }
    if (selfIntersecting) break;
  }
  if (selfIntersecting) {
    errors.push({ code: 'polygon_self_intersecting', label, message: `${label} 多边形存在自相交` });
  }
  if (Math.abs(doubleArea) * 0.5 <= AREA_EPSILON) {
    errors.push({ code: 'polygon_zero_area', label, message: `${label} 多边形面积接近 0（退化几何）` });
  }
}
