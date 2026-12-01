// Anchor texture courses to map metres so a restored wall and its cut faces meet cleanly.
export function mapWallCourses(geometry) {
  const { position, uv, normal } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i), y = position.getY(i);
    if (Math.abs(normal.getY(i)) > .7) uv.setXY(i, x / 86, z / 86);
    else uv.setXY(i, (Math.abs(normal.getX(i)) > Math.abs(normal.getZ(i)) ? z : x) / 86, y / 51);
  }
  return geometry;
}
