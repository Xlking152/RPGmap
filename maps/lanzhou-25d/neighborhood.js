const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function neighborhoodFootprint(x, z, width, depth, angle = 0, padding = 0) {
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const px = a * (width / 2 + padding), pz = b * (depth / 2 + padding);
    return [x + cosine * px + sine * pz, z - sine * px + cosine * pz];
  });
}

function pointInside([x, z], points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function neighborhoodPolygonsOverlap(left, right) {
  if (left.some(point => pointInside(point, right)) || right.some(point => pointInside(point, left))) return true;
  for (let a = 0; a < left.length; a++) for (let b = 0; b < right.length; b++) {
    const p = left[a], q = left[(a + 1) % left.length], r = right[b], s = right[(b + 1) % right.length];
    if (cross(p, q, r) * cross(p, q, s) < 0 && cross(r, s, p) * cross(r, s, q) < 0) return true;
  }
  return false;
}

function frameOf(feature) {
  const [a, b, c] = feature.geometry.points;
  return {
    x: feature.center[0], z: feature.center[1],
    width: Math.hypot(b[0] - a[0], b[1] - a[1]),
    depth: Math.hypot(c[0] - b[0], c[1] - b[1]),
    angle: -Math.atan2(b[1] - a[1], b[0] - a[0]),
  };
}

function localPoint(frame, x, z) {
  return { x: frame.x + Math.cos(frame.angle) * x + Math.sin(frame.angle) * z,
    z: frame.z - Math.sin(frame.angle) * x + Math.cos(frame.angle) * z };
}

function polygonSamples(polygon) {
  return [...polygon, ...polygon.map((point, index) => {
    const next = polygon[(index + 1) % polygon.length];
    return [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2];
  })];
}

function wornPatch(x, z, width, depth, angle, seed) {
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  return Array.from({ length: 12 }, (_, index) => {
    const phase = index * Math.PI / 6;
    const radius = .86 + .12 * Math.sin(index * 2.7 + seed);
    const px = Math.cos(phase) * width / 2 * radius, pz = Math.sin(phase) * depth / 2 * radius;
    return [x + cosine * px + sine * pz, z - sine * px + cosine * pz];
  });
}

/** Pure scenic placement. No IDs, geometry or state are added to the MapPackage. */
export function planNeighborhood(map, { routes = {}, marketStalls = [] } = {}) {
  const blockers = map.features.filter(feature => feature.category !== 'terrain').map(feature => feature.geometry.points);
  const water = (map.liquidBodies || []).map(body => body.polygon);
  const occupied = marketStalls.map(stall => neighborhoodFootprint(stall.x, stall.z, stall.width, stall.depth, stall.angle, 6));
  const roadKinds = new Map((map.navigation?.roads || []).map(road => [road.id, road.kind]));
  const corridors = [];
  for (const [id, points] of Object.entries(routes)) {
    const span = ({ major: 52, country: 42, secondary: 34, alley: 25 })[roadKinds.get(id)] || 60;
    for (let index = 1; index < points.length; index++) {
      const a = points[index - 1], b = points[index], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      corridors.push(neighborhoodFootprint((a[0] + b[0]) / 2, (a[1] + b[1]) / 2,
        length + 12, span + 16, -Math.atan2(b[1] - a[1], b[0] - a[0])));
    }
  }
  const props = [], patches = [], stones = [];
  const dry = point => !water.some(polygon => pointInside(point, polygon));
  const wet = point => water.some(polygon => pointInside(point, polygon));
  function safe(footprint, zone = 'land', reserve = true) {
    const samples = polygonSamples(footprint);
    if (samples.some(([x, z]) => x < 0 || z < 0 || x > map.width || z > map.height)) return false;
    if (blockers.some(polygon => neighborhoodPolygonsOverlap(footprint, polygon))
      || corridors.some(polygon => neighborhoodPolygonsOverlap(footprint, polygon))) return false;
    if (reserve && occupied.some(polygon => neighborhoodPolygonsOverlap(footprint, polygon))) return false;
    if (zone === 'land' && !samples.every(dry)) return false;
    if (zone === 'water' && !samples.every(wet)) return false;
    return true;
  }
  function add(kind, x, z, width, height, depth, angle = 0, metadata = {}) {
    const footprint = neighborhoodFootprint(x, z, width, depth, angle, 3);
    const zone = metadata.zone || 'land';
    if (!safe(footprint, zone)) return false;
    occupied.push(footprint);
    props.push({ kind, x, z, width, height, depth, angle, footprint, zone, ...metadata });
    return true;
  }

  for (const feature of map.features.filter(item => item.category === 'building' && item.subtype === 'market')) {
    const frame = frameOf(feature);
    const sourceFeatureId = feature.id;
    const left = localPoint(frame, -frame.width * .31, frame.depth / 2 + 12);
    const right = localPoint(frame, frame.width * .28, frame.depth / 2 + 25);
    add('Rack', left.x, left.z, 25, 18, 11, frame.angle, { sourceFeatureId, district: 'market' });
    add('Stall', right.x, right.z, 32, 22, 23, frame.angle, { sourceFeatureId, district: 'market' });
    const step = localPoint(frame, 0, frame.depth / 2 + 12);
    add('Stair', step.x, step.z, 18, 4.5, 14, frame.angle, { sourceFeatureId, district: 'market' });
  }

  for (const [kind, x, z, width, height, depth, angle, district] of [
    ['Arbor', 3288, 1840, 54, 34, 34, -.03, 'market'],
    ['Arbor', 3444, 1718, 48, 32, 30, -.03, 'north-gate'],
    ['Arbor', 3436, 1636, 48, 32, 30, -.03, 'north-gate'],
    ['Well', 3210, 2140, 22, 24, 22, 0, 'market'],
    ['Well', 3400, 2250, 22, 24, 22, 0, 'market'],
    ['Well', 3296, 1640, 20, 22, 20, 0, 'north-gate'],
    ['Rack', 3445, 1668, 25, 18, 11, -.03, 'north-gate'],
  ]) add(kind, x, z, width, height, depth, angle, { district });

  for (const id of ['barracks-01', 'barracks-02', 'residence-08', 'residence-05']) {
    const feature = map.features.find(item => item.id === id);
    if (!feature) continue;
    const frame = frameOf(feature), wallWidth = clamp(frame.width * .29, 34, 60);
    for (const side of [-1, 1]) {
      const point = localPoint(frame, side * frame.width * .35, frame.depth / 2 + 42);
      add('CourtyardWall', point.x, point.z, wallWidth, 17, 7, frame.angle,
        { sourceFeatureId: id, district: 'courtyard' });
      const returnWall = localPoint(frame, side * (frame.width / 2 + 12), frame.depth / 2 + 20);
      add('CourtyardWall', returnWall.x, returnWall.z, 28, 17, 7, frame.angle + Math.PI / 2,
        { sourceFeatureId: id, district: 'courtyard' });
    }
  }

  // These freestanding objects describe nearby uses, never new doors or blockers.
  // Try frontage shoulders first and omit an object if neither side is clear.
  const entrancePads = map.features.filter(f => Array.isArray(f.entrance))
    .map(f => neighborhoodFootprint(...f.entrance, 21, 21));
  function frontage(feature, kind, width, height, depth, district, direction = 1) {
    const frame = frameOf(feature);
    for (const [lateral, forward] of [[.34, 14], [-.34, 14], [.42, 29], [-.42, 29], [.68, 2], [-.68, 2]]) {
      const point = localPoint(frame, direction * frame.width * lateral, frame.depth / 2 + depth / 2 + forward);
      const pad = neighborhoodFootprint(point.x, point.z, width, depth, frame.angle, 3);
      if (entrancePads.some(entrance => neighborhoodPolygonsOverlap(pad, entrance))) continue;
      if (add(kind, point.x, point.z, width, height, depth, frame.angle,
        { sourceFeatureId:feature.id, district })) return;
    }
  }
  for (const feature of map.features) {
    const index = Number(feature.id.split('-').at(-1)) || 0;
    const place = (kind,w,h,d,area,sign) => frontage(feature,kind,w,h,d,area,sign);
    if (feature.subtype === 'granary' || feature.id === 'market-storehouse') {
      place('GrainStack', 27, 12, 17, 'granary', index % 2 ? -1 : 1);
    } else if (feature.subtype === 'barracks') {
      place(index % 2 ? 'Rack' : 'Trough', 26, index % 2 ? 17 : 8, 11, 'barracks');
    } else if (feature.subtype === 'stable') {
      place('Trough', 31, 9, 12, 'barracks');
    } else if (feature.subtype === 'workshop') {
      place('ToolBench', 26, 13, 13, 'craft', index % 2 ? 1 : -1);
    } else if (feature.subtype === 'residence') {
      place(index % 3 ? 'LaundryFrame' : 'Well', index % 3 ? 24 : 16, 14, index % 3 ? 7 : 16, 'residences', index % 2 ? 1 : -1);
    } else if (feature.subtype === 'temple' || feature.id === 'yamen-main-hall' || feature.id === 'yamen-gate') {
      place('Stele', 15, 24, 9, feature.subtype === 'temple' ? 'shrine' : 'yamen');
      place('Stele', 15, 24, 9, feature.subtype === 'temple' ? 'shrine' : 'yamen', -1);
    } else if (feature.id === 'market-office') {
      place('GrainStack', 26, 13, 16, 'exchange');
      place('BasketStall', 25, 18, 13, 'exchange', -1);
    } else if (['gate-west','gate-east','gate-south','jincheng-gatehouse'].includes(feature.id)) {
      place(feature.id === 'gate-east' ? 'Rack' : 'Arbor', 33, 20, 19, feature.id);
      place(feature.id === 'jincheng-gatehouse' ? 'Stele' : 'Trough', 20, 14, 12, feature.id, -1);
    }
  }

  function shoreAt(x, side) {
    const crossings = [];
    for (const polygon of water) for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      if ((a[0] <= x && b[0] > x) || (b[0] <= x && a[0] > x)) {
        crossings.push(a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]));
      }
    }
    return crossings.length ? (side < 0 ? Math.min(...crossings) : Math.max(...crossings)) : null;
  }
  for (const [x, side] of [[3740, -1], [3810, 1]]) {
    const shore = shoreAt(x, side);
    if (shore === null) continue;
    const intoWater = -side;
    add('Jetty', x, shore + intoWater * 16, 30, 18, 70, side > 0 ? Math.PI : 0,
      { district: 'riverbank', zone: 'shore', elevation: -5 });
    add('HarborBoat', x + 36, shore + intoWater * 72, 28, 20, 86, side > 0 ? Math.PI : 0,
      { district: 'riverbank', zone: 'water', elevation: -2 });
  }
  for (const side of [-1, 1]) for (let index = 0; index < 17; index++) {
    const x = 2580 + index * 98, shore = shoreAt(x, side);
    if (shore === null) continue;
    const before = shoreAt(x - 15, side), after = shoreAt(x + 15, side);
    const angle = -Math.atan2(after - before, 30);
    const inward = -side;
    for (const [kind, offset, width, depth, zone] of [['shallow', 17 * inward, 125, 22, 'water'], ['sand', -20 * inward, 107, 26, 'land']]) {
      const polygon = wornPatch(x, shore + offset, width, depth, angle, index * 3 + side);
      if (safe(polygon, zone, false)) patches.push({ kind, polygon });
    }
    for (let rock = 0; rock < 3; rock++) {
      const px = x - 27 + rock * 23, pz = shore - inward * (10 + (index * 7 + rock * 11) % 19);
      const width = 5 + (index + rock * 3) % 7, depth = 4 + (index * 3 + rock) % 5;
      const footprint = neighborhoodFootprint(px, pz, width, depth, angle);
      if (safe(footprint, 'land')) {
        occupied.push(footprint);
        stones.push({ x: px, z: pz, width, height: 3 + rock, depth, angle, footprint });
      }
    }
  }
  return { props, patches, stones, roadCorridors: corridors };
}
