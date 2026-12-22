import { inspectLineOfSight, normalizeVisionOccluder, visionOccludersForSource } from '../spatial/kernel.js';
import { queryOccluders } from '../spatial/index.js';
import {
  DEFAULT_DARK_SELF_VISION_METERS,
  DEFAULT_LIGHT_COLOR,
  DEFAULT_MAX_VISION_METERS,
  normalizeAmbientMode,
  normalizeLightColor,
} from './lighting-model.js';

const ANGLE_EPS = 0.00025;
const RAY_DIST_EPS = 1e-7;
const DEFAULT_CIRCLE_SAMPLES = 72;

// Cache light polygons keyed by occluder array identity and per-light signature
const lightPolyCache = new WeakMap();

function collectSegments(origin, radiusUnits, occluders) {
  const minX = origin.x - radiusUnits;
  const maxX = origin.x + radiusUnits;
  const minY = origin.y - radiusUnits;
  const maxY = origin.y + radiusUnits;
  const segments = [];
  const vertices = [];
  const candidates = queryOccluders(occluders, [minX, minY, maxX, maxY]);
  for (const raw of candidates) {
    const obstacle = normalizeVisionOccluder(raw);
    if (!obstacle) continue;
    // Height check: skip obstacles strictly lower than source elevation
    const sourceElev = Number(origin.elevationMeters) || 0;
    if (Number.isFinite(obstacle.blockingHeightMeters) && sourceElev > obstacle.blockingHeightMeters + 1e-6) {
      continue;
    }
    for (const rings of obstacle.polygons) {
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i += 1) {
          const a = ring[i];
          const b = ring[(i + 1) % ring.length];
          if (Math.max(a[0], b[0]) < minX - 1e-6 || Math.min(a[0], b[0]) > maxX + 1e-6) continue;
          if (Math.max(a[1], b[1]) < minY - 1e-6 || Math.min(a[1], b[1]) > maxY + 1e-6) continue;
          segments.push([a[0], a[1], b[0], b[1]]);
          if (a[0] >= minX - 1e-6 && a[0] <= maxX + 1e-6 && a[1] >= minY - 1e-6 && a[1] <= maxY + 1e-6) {
            vertices.push(a);
          }
        }
      }
    }
  }
  return { segments, vertices };
}

function raySegmentDistance(ox, oy, dx, dy, maxDist, ax, ay, bx, by) {
  const sx = bx - ax;
  const sy = by - ay;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) <= 1e-11) return maxDist;
  const qpx = ax - ox;
  const qpy = ay - oy;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * dy - qpy * dx) / denom;
  if (t >= -RAY_DIST_EPS && t <= maxDist && u >= -1e-7 && u <= 1 + 1e-7) {
    return t < 0 ? 0 : t;
  }
  return maxDist;
}

/**
 * Compute a closed 2D visibility or illumination polygon clipped by occluders and radius.
 */
export function computeVisibilityPolygon({
  source,
  radiusUnits,
  occluders = [],
  metersPerUnit = 1,
  circleSamples = DEFAULT_CIRCLE_SAMPLES,
  applyHostExemption = false,
} = {}) {
  const ox = Number(source?.x);
  const oy = Number(source?.y);
  const radius = Number(radiusUnits);
  if (!Number.isFinite(ox) || !Number.isFinite(oy) || !Number.isFinite(radius) || radius <= 0) {
    return [];
  }
  const effectiveOccluders = applyHostExemption
    ? visionOccludersForSource({ ...source, allowHostExemption: true }, occluders, metersPerUnit)
    : occluders;

  const { segments, vertices } = collectSegments(
    { x: ox, y: oy, elevationMeters: Number(source?.elevationMeters) || 0 },
    radius,
    effectiveOccluders,
  );

  if (!segments.length) {
    const circle = [];
    for (let i = 0; i < circleSamples; i += 1) {
      const a = (i / circleSamples) * Math.PI * 2;
      circle.push([ox + Math.cos(a) * radius, oy + Math.sin(a) * radius]);
    }
    return circle;
  }

  const angles = [];
  for (let i = 0; i < circleSamples; i += 1) {
    angles.push(-Math.PI + (i / circleSamples) * Math.PI * 2);
  }
  for (let i = 0; i < vertices.length; i += 1) {
    const vx = vertices[i][0] - ox;
    const vy = vertices[i][1] - oy;
    if (vx * vx + vy * vy > radius * radius * 1.04) continue;
    const base = Math.atan2(vy, vx);
    angles.push(base - ANGLE_EPS, base, base + ANGLE_EPS);
  }
  angles.sort((a, b) => a - b);

  // Deduplicate very close angles
  const uniqueAngles = [];
  for (let i = 0; i < angles.length; i += 1) {
    if (!uniqueAngles.length || angles[i] - uniqueAngles[uniqueAngles.length - 1] > 1e-6) {
      uniqueAngles.push(angles[i]);
    }
  }

  const points = [];
  for (let i = 0; i < uniqueAngles.length; i += 1) {
    const angle = uniqueAngles[i];
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let closest = radius;
    for (let s = 0; s < segments.length; s += 1) {
      const seg = segments[s];
      const d = raySegmentDistance(ox, oy, dx, dy, closest, seg[0], seg[1], seg[2], seg[3]);
      if (d < closest) closest = d;
    }
    points.push([ox + dx * closest, oy + dy * closest]);
  }
  return points;
}

// Split caches:
// - staticLightCache: fixed scene lights cached by (occluders, floorId, staticSignature).
//   Ordinary token movement NEVER recomputes static lights.
// - dynamicLightCache: carried Buff lights & movable light_construct tokens recomputed incrementally.
const staticLightCache = new WeakMap();
let staticCacheHits = 0;
let staticCacheMisses = 0;

export function getStaticLightCacheStats() {
  return { hits: staticCacheHits, misses: staticCacheMisses };
}

export function resetStaticLightCacheStats() {
  staticCacheHits = 0;
  staticCacheMisses = 0;
}

function isDynamicLight(light) {
  return Boolean(light?.isBuffLight || light?.ownerTokenId || light?.dynamic === true);
}

function buildLightPolygonEntry(light, occluders, scale, floorId) {
  const dimRadiusMeters = Number(light.dimRadiusMeters ?? light.rangeMeters ?? light.radiusMeters);
  if (!Number.isFinite(dimRadiusMeters) || dimRadiusMeters <= 0) return null;
  const rawBright = Number(light.brightRadiusMeters);
  const brightRadiusMeters = Number.isFinite(rawBright) && rawBright >= 0
    ? Math.min(dimRadiusMeters, rawBright)
    : dimRadiusMeters * 0.5;
  const id = String(light.sceneLightId || light.id || `${light.x},${light.y},${dimRadiusMeters}`);
  const polygon = computeVisibilityPolygon({
    source: {
      x: Number(light.x),
      y: Number(light.y),
      elevationMeters: Number(light.elevationMeters) || 0,
    },
    radiusUnits: dimRadiusMeters / scale,
    occluders: light.occlusion === 'none' ? [] : occluders,
    metersPerUnit: scale,
    circleSamples: 64,
    applyHostExemption: false,
  });
  return {
    id,
    x: Number(light.x),
    y: Number(light.y),
    brightRadiusMeters,
    brightRadiusUnits: brightRadiusMeters / scale,
    dimRadiusMeters,
    dimRadiusUnits: dimRadiusMeters / scale,
    radiusMeters: dimRadiusMeters,
    radiusUnits: dimRadiusMeters / scale,
    color: normalizeLightColor(light.color, DEFAULT_LIGHT_COLOR),
    polygon,
    floorId: light.floorId || floorId || null,
    isDynamic: isDynamicLight(light),
  };
}

/**
 * Incrementally cached illumination polygons P(L_i) for all lit lights on a floor.
 * Separates static fixture/scene lights (cached in `staticLightCache`, immune to token moves)
 * from dynamic carried/construct lights (recomputed only when moved or geometry changes).
 */
export function computeCachedLightPolygons({
  lights = [],
  occluders = [],
  metersPerUnit = 1,
  floorId = null,
} = {}) {
  const scale = Math.max(1e-6, Number(metersPerUnit) || 1);
  const cacheBucketKey = String(floorId || '__default__');

  const staticLights = [];
  const dynamicLights = [];
  for (const light of lights) {
    if (!light || light.enabled === false) continue;
    if (floorId && (light.floorId || 'L4-1') !== floorId) continue;
    if (light.state !== undefined && light.state !== 'lit') continue;
    if (isDynamicLight(light)) dynamicLights.push(light);
    else staticLights.push(light);
  }

  // 1) Static light cache keyed by occluders array + floorId + static light signature
  let byFloorStatic = staticLightCache.get(occluders);
  if (!byFloorStatic) {
    byFloorStatic = new Map();
    staticLightCache.set(occluders, byFloorStatic);
  }
  const staticSig = `${scale}|` + staticLights.map(l => {
    const dim = Number(l.dimRadiusMeters ?? l.rangeMeters ?? l.radiusMeters) || 0;
    const br = Number.isFinite(Number(l.brightRadiusMeters)) ? Number(l.brightRadiusMeters) : dim * 0.5;
    return `${l.sceneLightId || l.id}:${l.x}:${l.y}:${l.elevationMeters || 0}:${br}:${dim}:${l.color || ''}:${l.occlusion || ''}`;
  }).join(';');
  const cachedStatic = byFloorStatic.get(cacheBucketKey);
  let staticPolygons;
  if (cachedStatic && cachedStatic.sig === staticSig) {
    staticPolygons = cachedStatic.polygons;
    staticCacheHits += 1;
  } else {
    staticPolygons = staticLights
      .map(l => buildLightPolygonEntry(l, occluders, scale, floorId))
      .filter(Boolean);
    byFloorStatic.set(cacheBucketKey, { sig: staticSig, polygons: staticPolygons });
    staticCacheMisses += 1;
  }

  if (!dynamicLights.length) {
    lightPolyCache.get(occluders)?.delete(cacheBucketKey);
    return staticPolygons;
  }

  // 2) Dynamic light cache per individual moving light
  let byFloorDyn = lightPolyCache.get(occluders);
  if (!byFloorDyn) {
    byFloorDyn = new Map();
    lightPolyCache.set(occluders, byFloorDyn);
  }
  let entryMap = byFloorDyn.get(cacheBucketKey);
  if (!entryMap) {
    entryMap = new Map();
    byFloorDyn.set(cacheBucketKey, entryMap);
  }
  const activeDynIds = new Set();
  const dynamicPolygons = [];
  for (const light of dynamicLights) {
    const dim = Number(light.dimRadiusMeters ?? light.rangeMeters ?? light.radiusMeters);
    if (!Number.isFinite(dim) || dim <= 0) continue;
    const br = Number.isFinite(Number(light.brightRadiusMeters)) ? Math.min(dim, Math.max(0, Number(light.brightRadiusMeters))) : dim * 0.5;
    const id = String(light.sceneLightId || light.id || `${light.x},${light.y},${dim}`);
    activeDynIds.add(id);
    const lightKey = `${light.x}:${light.y}:${light.elevationMeters || 0}:${br}:${dim}:${scale}:${light.color || ''}:${light.occlusion || ''}`;
    let cached = entryMap.get(id);
    if (!cached || cached.key !== lightKey) {
      const built = buildLightPolygonEntry(light, occluders, scale, floorId);
      if (!built) continue;
      cached = { key: lightKey, entry: built };
      entryMap.set(id, cached);
    }
    dynamicPolygons.push(cached.entry);
  }
  for (const id of entryMap.keys()) {
    if (!activeDynIds.has(id)) entryMap.delete(id);
  }
  return [...staticPolygons, ...dynamicPolygons];
}

/**
 * FVTT-style visibility check:
 * - In 'bright' mode: visible iff inside observer maxVisionMeters and clear LOS.
 * - In 'dim' / 'dark' mode: visible iff inside V_los AND
 *   (within selfVisionRangeMeters OR illuminated by at least one lit same-floor light with clear ray).
 */
export function isPointVisibleInFvttLighting({
  observer,
  target,
  ambientMode = 'bright',
  lights = [],
  occluders = [],
  metersPerUnit = 1,
  maxVisionMeters = DEFAULT_MAX_VISION_METERS,
  selfVisionRangeMeters = null,
  lineOfSightEnabled = true,
} = {}) {
  if (!observer || !target) return false;
  const floorId = observer.floorId || 'L4-1';
  if ((target.floorId || 'L4-1') !== floorId) return false;
  const ox = Number(observer.x), oy = Number(observer.y);
  const tx = Number(target.x), ty = Number(target.y);
  if (![ox, oy, tx, ty].every(Number.isFinite)) return false;

  const scale = Math.max(1e-6, Number(metersPerUnit) || 1);
  const distToTargetMeters = Math.hypot((tx - ox) * scale, (ty - oy) * scale);
  const effectiveMaxVision = Math.max(0, Number(maxVisionMeters) || DEFAULT_MAX_VISION_METERS);
  if (distToTargetMeters > effectiveMaxVision + 1e-6) return false;

  const fromPoint = { x: ox, y: oy, elevationMeters: Number(observer.elevationMeters) || 0 };
  const toPoint = { x: tx, y: ty, elevationMeters: Number(target.elevationMeters) || 0 };
  if (lineOfSightEnabled && !inspectLineOfSight({
    from: fromPoint,
    to: toPoint,
    occluders,
    metersPerUnit: scale,
    applySourceHostExemption: true,
  }).clear) {
    return false;
  }

  const mode = normalizeAmbientMode(ambientMode, 'bright');
  if (mode === 'bright') return true;

  // Dim/Dark mode: check self vision radius OR illumination by any lit light on same floor
  const selfRadius = selfVisionRangeMeters !== null && selfVisionRangeMeters !== undefined && Number.isFinite(Number(selfVisionRangeMeters))
    ? Math.max(0, Number(selfVisionRangeMeters))
    : (mode === 'dim' ? DEFAULT_DARK_SELF_VISION_METERS * 2 : DEFAULT_DARK_SELF_VISION_METERS);
  if (distToTargetMeters <= selfRadius + 1e-6) return true;

  for (const light of lights) {
    if (!light || light.enabled === false) continue;
    if (floorId && (light.floorId || 'L4-1') !== floorId) continue;
    if (light.state !== undefined && light.state !== 'lit') continue;
    const lr = Number(light.dimRadiusMeters ?? light.rangeMeters ?? light.radiusMeters);
    if (!Number.isFinite(lr) || lr <= 0) continue;
    const lx = Number(light.x), ly = Number(light.y);
    if (!Number.isFinite(lx) || !Number.isFinite(ly)) continue;
    const distFromLight = Math.hypot((tx - lx) * scale, (ty - ly) * scale);
    if (distFromLight > lr + 1e-6) continue;
    if (light.occlusion === 'none') return true;
    if (inspectLineOfSight({
      from: { x: lx, y: ly, elevationMeters: Number(light.elevationMeters) || 0 },
      to: toPoint,
      occluders,
      metersPerUnit: scale,
    }).clear) {
      return true;
    }
  }
  return false;
}

export function polygonToSvgPath(points) {
  if (!Array.isArray(points) || points.length < 3) return '';
  let d = `M ${points[0][0].toFixed(3)} ${points[0][1].toFixed(3)}`;
  for (let i = 1; i < points.length; i += 1) {
    d += ` L ${points[i][0].toFixed(3)} ${points[i][1].toFixed(3)}`;
  }
  return `${d} Z`;
}

export function polygonsToSvgPath(polygons) {
  if (!Array.isArray(polygons) || !polygons.length) return '';
  return polygons.map(polygonToSvgPath).filter(Boolean).join(' ');
}

export function buildLightSpillRenderData({
  observer = null,
  maxVisionMeters = DEFAULT_MAX_VISION_METERS,
  lights = [],
  occluders = [],
  metersPerUnit = 1,
  floorId = null,
  closedRoofPolygons = [],
  ambientMode = 'bright',
} = {}) {
  const scale = Math.max(1e-6, Number(metersPerUnit) || 1);
  const mode = normalizeAmbientMode(ambientMode, 'bright');
  const lightPolygons = computeCachedLightPolygons({ lights, occluders, metersPerUnit: scale, floorId });
  const vLosPolygon = observer && Number.isFinite(Number(observer.x)) && Number.isFinite(Number(observer.y))
    ? computeVisibilityPolygon({
        source: observer,
        radiusUnits: Math.max(0, Number(maxVisionMeters) || DEFAULT_MAX_VISION_METERS) / scale,
        occluders,
        metersPerUnit: scale,
        circleSamples: 96,
        applyHostExemption: true,
      })
    : null;
  return {
    ambientMode: mode,
    lightPolygons,
    vLosPolygon,
    closedRoofPolygons: Array.isArray(closedRoofPolygons) ? closedRoofPolygons : [],
  };
}
