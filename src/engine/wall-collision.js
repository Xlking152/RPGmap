import {installedOpening,unsupportedOpenings} from '../engine/opening-support.js';
import { normalizePolygonGeometry, polygonDifference, polygonBounds, boundsOverlap } from './geometry.js';
import { featureBlockingHeightMeters } from '../elevation/model.js';
import { floorBase } from './support.js';
import { occlusionShapeFloor, resolveEffectiveOcclusionShapes, shapeDamagePolygons } from '../vision/occlusion-model.js';

const STRUCTURES = new Set(['wall', 'building', 'door', 'window', 'tree', 'gate', 'pass-wall', 'pass-gate']);

export function isPhysicalStructure(feature) {
  return STRUCTURES.has(feature.category) || STRUCTURES.has(feature.kind)
    || feature.capabilities?.openable || feature.capabilities?.navigation?.collisionGroup === 'structure';
}

// A physical cut removes the entire local surface, including legacy features
// with passableWhenDestroyed=false. Keep unrelated legacy damage independent.
export function structuralMasksByFeature(scene) {
  const masks = new Map();
  for (const cut of scene?.structuralCuts || []) for (const id of cut.featureIds || []) {
    if (!masks.has(id)) masks.set(id, []);
    masks.get(id).push(cut.polygon);
  }
  return masks;
}

// Editor walls often have several rectangular openings all the way through
// their thickness. Split those strips in one dimension. Keep the polygon
// clipper for arbitrary precision, holes, shared edges and overlapping cuts.
function rectangularWallParts(solid, openings) {
  function rectangle(polygons) {
    const ring = polygons.length === 1 && polygons[0].length === 1 && polygons[0][0];
    if (ring?.length !== 5) return null;
    const [[x, y], [u, v], [r, b], [s, t]] = ring;
    if (!(x === u && v === b && r === s && t === y || y === v && u === r && b === t && s === x)) return null;
    // Original coordinates only. A 0.001 gap at this magnitude is far
    // above the clipper's relative/zero snapping tolerance. Never round
    // an input onto the lattice to qualify it for this shortcut.
    if (![x, y, u, v, r, b, s, t].every(n => Math.abs(n) < 1e7
      && Math.round(n * 1000) / 1000 === n && !Object.is(n, -0))) return null;
    return polygonBounds(ring);
  }
  const wall = rectangle(solid);
  if (!wall) return null;
  const horizontal = wall.maxX - wall.minX >= wall.maxY - wall.minY;
  const intervals = [];
  for (const opening of openings) {
    const box = rectangle(opening);
    if (!box || (horizontal ? box.minY >= wall.minY || box.maxY <= wall.maxY
      : box.minX >= wall.minX || box.maxX <= wall.maxX)) return null;
    intervals.push(horizontal ? [box.minX, box.maxX] : [box.minY, box.maxY]);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  let start = horizontal ? wall.minX : wall.minY;
  const end = horizontal ? wall.maxX : wall.maxY;
  const parts = [];
  function append(stop) {
    const [x, y, r, b] = horizontal ? [start, wall.minY, stop, wall.maxY] : [wall.minX, start, wall.maxX, stop];
    parts.push([[[x, y], [r, y], [r, b], [x, b], [x, y]]]);
  }
  for (const [lo, hi] of intervals) {
    if (lo <= start || hi >= end) return null;
    append(lo);
    start = hi;
  }
  append(end);
  return parts;
}

// Damage ledgers round world coordinates to 1e-9. On a rotated face this
// can leave a hairline connecting two solid pieces. Extend only the matched
// boundary vertices on the collision copy, never the authored aperture.
function flushDamage(ring, host) {
  if (!Array.isArray(ring?.[0]) || typeof ring[0][0] !== 'number' || host.length !== 1) return ring;
  const outer = host[0][0];
  let winding = 0;
  for (let i=1;i<outer.length;i++) {
    const [x,y]=outer[i-1], [X,Y]=outer[i];
    winding += (x-outer[0][0])*(Y-y)-(y-outer[0][1])*(X-x);
  }
  return ring.map(([x,y]) => {
    let dx=0, dy=0;
    for (let i=1;i<outer.length;i++) {
      const [a,b]=outer[i-1], u=outer[i][0]-a, v=outer[i][1]-b;
      const n=Math.hypot(u,v), t=(x-a)*u+(y-b)*v;
      if (!n || t<0 || t>n*n || Math.abs((x-a)*v-(y-b)*u)>2e-9*n) continue;
      dx+=Math.sign(winding)*v/n;
      dy-=Math.sign(winding)*u/n;
    }
    return [x+dx*1e-8,y+dy*1e-8];
  });
}

// Static and drawn structures have the same runtime representation. The
// authored artwork remains untouched. Only solid portions are indexed.
export function buildCollisionField(base, scene, shapes, mover, stateFor, indexRegion, apertureCache = null) {
  const map = base.mapPackage;
  const ground = map.floors?.find(f => f.kind !== 'roof' && !f.isRoof)?.id || 'L4-1';
  const floor = mover.floorId || ground;
  const activeFloor = map.floors?.length > 1 ? floor : null;
  const drawn = shapes?.length || map.occlusionShapes?.length
    ? resolveEffectiveOcclusionShapes(map, { occlusionShapes: shapes }).filter(s => s.enabled) : [];
  const replaced = new Set(drawn.map(s => s.featureId).filter(Boolean));
  const alias = new Map(drawn.map(s => [s.id, s.featureId || s.id]));
  const entries = [];
  const openings = new Map();
  const missing = unsupportedOpenings(map,scene);
  const masks = structuralMasksByFeature(scene);
  function add(feature, id, kind, polygon, level, host, shape = null) {
    if (missing.has(id)) return;
    if (activeFloor && level !== activeFloor) return;
    // Both the solid and any aperture it contributes must intersect the
    // complete set of cast rays to matter for this one query.
    if (mover.areaBounds && !boundsOverlap(mover.areaBounds, polygonBounds(polygon), 1e-8)) return;
    if (host && (kind === 'door' || kind === 'window')) {
      const key = alias.get(host) || host;
      if (!openings.has(key)) openings.set(key, []);
      openings.get(key).push({ polygon, level });
    }
    const nav = feature.capabilities?.navigation || feature.navigation;
    if (!(shape?.blocksMovement ?? (shape && kind !== 'building' ? true : nav?.blocks))) return;
    if (nav?.collisionGroup && mover.collisionBypassGroups?.includes(nav.collisionGroup)) return;
    const state = stateFor(feature) || {};
    // Only an explicit scene choice can lift an authored shutter on a
    // bound outline. An open sash admits a ray but still requires a vault.
    if (mover.areaEffect && kind === 'window' &&
        !(base.featureStates?.[id]?.shuttered ?? (shape?.shuttered || state.shuttered))) return;
    if ((nav?.passableWhenOpen || kind === 'door') && state.open) return;
    const breakable = Boolean(shape || nav?.passableWhenDestroyed || nav?.damageCreatesPassage);
    const destroyed = state.destroyed || scene?.destroyedObjectIds?.includes(id);
    const support = destroyed && kind==='window' && host && map.features.find(f=>f.id===host);
    // Breaking just the sash still requires a vault. The missing-host check
    // above removes the sill when its actual installation is gone.
    const sill = support && !mover.areaEffect && (support.floorId||ground)===level && installedOpening(support,feature);
    if (!sill && (breakable || masks.has(id)) && destroyed) return;
    const height = shape ? shape.blockingHeightMeters : featureBlockingHeightMeters(feature, state);
    const baseFloor = map.floors?.find(f => f.id === level);
    const bottom = floorBase(baseFloor);
    const top = height == null ? Infinity : bottom + height;
    if (!mover.elevationAtPoint && mover.elevationMeters > top) return;
    entries.push({ id, level, polygon, top, breakable, sill, shape });
  }
  for (const feature of base.structures) {
    if (replaced.has(feature.id)) continue;
    const nav = feature.capabilities?.navigation || feature.navigation;
    const polygon = nav?.blockingPolygon || feature.geometry?.points || feature.polygon;
    const kind = feature.capabilities?.openable && feature.category !== 'window' ? 'door' : feature.category || feature.kind;
    if (polygon?.length >= 3) add(feature, feature.id, kind, polygon,
      feature.floorId || ground, feature.interaction?.hostFeatureId || feature.hostFeatureId);
  }
  for (const shape of drawn) {
    const id = shape.featureId || shape.id;
    const feature = shape.featureId && map.features?.find(item => item.id === shape.featureId);
    add(feature || { id }, id, shape.kind, shape.points, occlusionShapeFloor(shape, map, drawn),
      shape.hostShapeId || feature?.interaction?.hostFeatureId, shape);
  }
  const hits = new Map();
  for (const hit of scene?.clipHits || []) {
    if (!hits.has(hit.featureId)) hits.set(hit.featureId, []);
    hits.get(hit.featureId).push(hit.polygon);
  }
  const byChunk = new Map();
  for (const { id, level, polygon, top, breakable, sill, shape } of entries) {
    let solid = normalizePolygonGeometry(polygon);
    const cuts = sill ? [] : ((breakable ? hits : masks).get(id) || []).map(ring => flushDamage(ring,solid));
    if (shape) cuts.push(...shapeDamagePolygons(shape.id, level, scene));
    const pristine = !shape && !cuts.length;
    for (const opening of openings.get(id) || []) {
      if (opening.level === level) cuts.push(opening.polygon);
    }
    // Reuse only the geometry of intact walls with authored openings. Door
    // leaves, current elevation, permission groups and all damage are evaluated
    // afresh. Normalize the numeric rings before comparing mutable map edits.
    let signature, normalizedCuts;
    if (apertureCache && pristine && cuts.length && Array.isArray(polygon)
        && !('toJSON' in Array.prototype) && !('toJSON' in Object.prototype)) {
      try {
        normalizedCuts = cuts.map(normalizePolygonGeometry);
        signature = JSON.stringify([base.metersPerUnit, solid, normalizedCuts]);
      }
      catch { /* Preserve the clipping operation's original error handling. */ }
    }
    const previous = signature && apertureCache.get(polygon);
    if (previous && previous.signature === signature) solid = previous.solid;
    else {
      const parts = signature && rectangularWallParts(solid, normalizedCuts);
      if (parts) solid = parts;
      else {
        for (const cut of cuts) {
          if (!solid.length) break;
          solid = polygonDifference(solid, cut, { metersPerUnit: base.metersPerUnit });
        }
      }
      if (signature) apertureCache.set(polygon, { signature, solid });
    }
    for (const [outer, ...holes] of solid) {
      indexRegion(byChunk, { id, polygon: outer, holes, top, breakable });
    }
  }
  return { byChunk, replaced, masks };
}

// At altitude the relevant sweep stops at the wall top. The validated route
// interpolates height linearly between consecutive waypoints.
function belowTop(a, b, top, heightAt) {
  if (!heightAt || !Number.isFinite(top)) return [a, b];
  const first = heightAt(a), last = heightAt(b);
  if (first > top && last > top) return null;
  if (first <= top && last <= top) return [a, b];
  const t = (top - first) / (last - first);
  const crossing = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  return first > top ? [crossing, b] : [a, crossing];
}

function closest(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  const rx = x - ax - dx * t, ry = y - ay - dy * t;
  return { d2: rx * rx + ry * ry, rx, ry, t };
}

// Sweep the actual token disk, including diagonal corners and both sides of
// a narrow opening. A tangent is legal. A token overlapping a wall on import
// may back away, but may not use that recovery to cross the wall.
function contact(a, b, radius, region, allowEscape, inside) {
  const r2 = (radius - 1e-9) ** 2;
  const contains = p => inside(p.x, p.y, region.polygon) && !region.holes.some(h => inside(p.x, p.y, h));
  const trapped = contains(a);
  if (trapped && !allowEscape) return 0;
  let nearest = contains(b) ? 1 : Infinity;
  const dx = b.x - a.x, dy = b.y - a.y;
  let escaped = trapped, exit = null;
  for (const ring of [region.polygon, ...region.holes]) {
    for (let i = 1; i < ring.length; i++) {
      const [x, y] = ring[i - 1], [u, v] = ring[i];
      if (closest(b.x, b.y, x, y, u, v).d2 < r2) nearest = Math.min(nearest, 1);
      const first = closest(a.x, a.y, x, y, u, v);
      const divisor = dx * (v - y) - dy * (u - x);
      if (divisor) {
        const t = ((x - a.x) * (v - y) - (y - a.y) * (u - x)) / divisor;
        const edge = ((x - a.x) * dy - (y - a.y) * dx) / divisor;
        if (t > 0 && t <= 1 && edge >= 0 && edge <= 1) {
          // The first edge in polygon order may be the far side of a wall.
          if (!trapped || (exit !== null && Math.abs(t - exit) > 1e-9)) nearest = Math.min(nearest, t);
          else exit = t;
        }
      }
      if (trapped) continue;
      if (first.d2 < r2) {
        if (!allowEscape || first.rx * dx + first.ry * dy < -1e-9) return 0;
        escaped = true;
      } else {
        // With disjoint segments the minimum is attained at an endpoint of
        // one of them. The two path endpoints were already tested above.
        const start = closest(x, y, a.x, a.y, b.x, b.y);
        if (start.d2 < r2) nearest = Math.min(nearest, start.t);
        const end = closest(u, v, a.x, a.y, b.x, b.y);
        if (end.d2 < r2) nearest = Math.min(nearest, end.t);
      }
    }
  }
  return Number.isFinite(nearest) ? nearest : escaped ? -1 : null;
}

export function inspectBarrierSweep(field, from, to, radius, mover, allowEscape, chunkSpan, inside) {
  if (!field.byChunk.size) return null;
  const bounds = polygonBounds([from, to]);
  const seen = new Set();
  let escaped = false;
  let first = null, distanceSquared = Infinity;
  const minX = Math.floor((bounds.minX - radius) / chunkSpan), maxX = Math.floor((bounds.maxX + radius) / chunkSpan);
  const minY = Math.floor((bounds.minY - radius) / chunkSpan), maxY = Math.floor((bounds.maxY + radius) / chunkSpan);
  function inspect(entries) {
    for (const region of entries) {
      if (seen.has(region) || !boundsOverlap(bounds, region.bounds, radius)) continue;
      seen.add(region);
      const segment = belowTop(from, to, region.top, mover.elevationAtPoint);
      if (!segment) continue;
      const [a, b] = segment;
      const t = contact(a, b, radius, region, allowEscape && a === from, inside);
      if (t === -1) escaped = true;
      else if (t !== null) {
        const point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const d2 = (from.x - point.x) ** 2 + (from.y - point.y) ** 2;
        if (d2 < distanceSquared) {
          distanceSquared = d2;
          first = { id: region.id, breakable: region.breakable, point };
        }
      }
    }
  }
  // Long diagonals in sparse maps must not scan millions of empty chunks.
  if ((maxX - minX + 1) * (maxY - minY + 1) > field.byChunk.size) {
    for (const entries of field.byChunk.values()) inspect(entries);
  } else {
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const entries = field.byChunk.get(x + ':' + y);
      if (entries) inspect(entries);
    }
  }
  return first || (escaped ? { escaped: true } : null);
}
