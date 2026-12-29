// Door leaves, shutters and the landing on either side of a window share
// these local axes. A rotated opening is not its world-aligned bounding box.
export function openingFrame(points, widthEdge = false) {
  if (!Array.isArray(points) || points.length < 3) return null;
  const xy = points.map(p => Array.isArray(p) ? p : [p?.x, p?.y]);
  if (!xy.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) return null;
  let span = 0, dx = 0, dy = 0;
  for (let i = 0; i < (widthEdge ? 1 : xy.length); i++) {
    const [x, y] = xy[i], [a, b] = xy[(i + 1) % xy.length];
    const length = Math.hypot(a - x, b - y);
    if (length <= span) continue;
    span = length; dx = (a - x) / span; dy = (b - y) / span;
  }
  if (!span) return null;
  const u = xy.map(([x, y]) => x * dx + y * dy);
  const v = xy.map(([x, y]) => y * dx - x * dy);
  const start = Math.min(...u), face = Math.min(...v);
  const width = Math.max(...u) - start, depth = Math.max(...v) - face;
  if (!width || !depth) return null;
  return { dx, dy, start, face, width, depth,
    cx: (start + width / 2) * dx - (face + depth / 2) * dy,
    cy: (start + width / 2) * dy + (face + depth / 2) * dx };
}

// Older maps sometimes inset a door leaf inside a slightly thicker wall.
// Only extend a centred rectangular opening through its own straight wall.
// Keep the artist's footprint and the clear width unchanged.
export function throughWallOpening(leaf, wall, widthEdgeFirst = false) {
  if (!Array.isArray(leaf) || !Array.isArray(wall) || leaf.length !== 4 || wall.length !== 4) return null;
  const door = openingFrame(leaf, widthEdgeFirst), host = openingFrame(wall);
  const epsilon = 1e-7;
  if (!door || !host || door.depth >= host.depth - epsilon) return null;
  const { dx, dy, cx, cy, width, depth } = host;
  const u = (x, y) => (x - cx) * dx + (y - cy) * dy;
  const v = (x, y) => (y - cy) * dx - (x - cx) * dy;
  const offset = u(door.cx, door.cy);
  if (Math.abs(offset) + door.width / 2 > width / 2 + epsilon) return null;
  const corners = (points, frame, center) => points.every(p => Array.isArray(p)
    && Math.abs(Math.abs(u(p[0], p[1]) - center) - frame.width / 2) < epsilon
    && Math.abs(Math.abs(v(p[0], p[1])) - frame.depth / 2) < epsilon);
  if (!corners(wall, host, 0) || !corners(leaf, door, offset)) return null;
  return leaf.map(([x, y]) => {
    const shift = host.face + (v(x, y) > 0 ? depth : 0) - (y * dx - x * dy);
    return [x - dy * shift, y + dx * shift];
  });
}
