import polygonClipping from 'polygon-clipping';
import { boundsOverlap, polygonBounds } from './geometry.js';

export const DEFAULT_FLOOR_ID = 'L4-1';
export const ROOF_REVEAL_AREA_THRESHOLD_SQ_METERS = 0.25;

function toPointPair(pt) {
  if (Array.isArray(pt) && pt.length >= 2) {
    const x = Number(pt[0]);
    const y = Number(pt[1]);
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
  }
  if (pt && typeof pt === 'object') {
    const x = Number(pt.x);
    const y = Number(pt.y);
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
  }
  return null;
}

export function normalizePolygonRing(raw) {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const pts = [];
  for (const item of raw) {
    const pair = toPointPair(item);
    if (!pair) return null;
    pts.push(pair);
  }
  if (pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) {
    pts.pop();
  }
  return pts.length >= 3 ? pts : null;
}

export function isPointInPolygon(x, y, polygon) {
  return pointInRing(x,y,normalizePolygonRing(polygon));
}

function pointInRing(x,y,ring) {
  if (!ring) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = (yi > y) !== (yj > y)
      && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function polygonArea(polygon) {
  const ring = normalizePolygonRing(polygon);
  if (!ring) return 0;
  let twice = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    twice += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(twice) * 0.5;
}

function closedRing(ring) {
  if (ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) return ring;
  return [...ring, ring[0]];
}

function multiPolygonArea(multi) {
  if (!Array.isArray(multi)) return 0;
  let total = 0;
  for (const poly of multi) {
    if (!Array.isArray(poly) || !poly.length) continue;
    total += polygonArea(poly[0]);
    for (let h = 1; h < poly.length; h += 1) {
      total -= polygonArea(poly[h]);
    }
  }
  return Math.max(0, total);
}

export function polygonIntersectionAreaSqMeters(polyA, polyB, metersPerUnit = 1) {
  const ringA = normalizePolygonRing(polyA);
  const ringB = normalizePolygonRing(polyB);
  if (!ringA || !ringB) return 0;
  try {
    const clipped = polygonClipping.intersection([[closedRing(ringA)]], [[closedRing(ringB)]]);
    const scale = Math.max(1e-6, Number(metersPerUnit) || 1);
    return multiPolygonArea(clipped) * scale * scale;
  } catch {
    return 0;
  }
}

export function listMapFloors(mapPackage) {
  return Array.isArray(mapPackage?.floors) ? mapPackage.floors : [];
}

export function hasMultiFloorStack(mapPackage) {
  return listMapFloors(mapPackage).length > 1;
}

export function primaryFloorId(mapPackage) {
  const floors = listMapFloors(mapPackage);
  if (!floors.length) return DEFAULT_FLOOR_ID;
  const firstPlayable = floors.find((floor) => floor.kind !== 'roof' && floor.isRoof !== true);
  return firstPlayable?.id || floors[0].id || DEFAULT_FLOOR_ID;
}

export function resolveFloorRecord(mapPackage, floorId = null) {
  const floors = listMapFloors(mapPackage);
  if (!floors.length) return null;
  if (floorId) {
    const exact = floors.find((floor) => floor.id === String(floorId));
    if (exact) return exact;
  }
  const fallbackId = primaryFloorId(mapPackage);
  return floors.find((floor) => floor.id === fallbackId) || floors[0];
}

export function resolveTokenFloorId(token, mapPackage = null, fallback = null) {
  const explicit = typeof token?.floorId === 'string' ? token.floorId.trim() : '';
  const floors = listMapFloors(mapPackage);
  if (explicit) {
    if (!floors.length || floors.some((floor) => floor.id === explicit)) return explicit;
  }
  if (floors.length > 1 && Number.isFinite(Number(token?.elevationMeters))) {
    const elev = Number(token.elevationMeters);
    const playable = floors.filter((floor) => floor.kind !== 'roof' && floor.isRoof !== true);
    const matched = playable.find((floor) => Array.isArray(floor.zRange)
      && elev >= floor.zRange[0] - 0.05 && elev < floor.zRange[1] - 0.05);
    if (matched) return matched.id;
  }
  return fallback || primaryFloorId(mapPackage);
}

export function isFeatureOnFloor(feature, floorId, mapPackage = null) {
  const floors = listMapFloors(mapPackage);
  if (floors.length <= 1 || !floorId) return true;
  const target = String(floorId);
  const declared = typeof feature?.floorId === 'string' && feature.floorId.trim()
    ? feature.floorId.trim()
    : primaryFloorId(mapPackage);
  return declared === target;
}

export function resolveFloorBaseImageRef(floor) {
  if (!floor) return null;
  if (typeof floor.baseImage === 'string' && floor.baseImage.trim()) return floor.baseImage.trim();
  if (floor.baseImage && typeof floor.baseImage === 'object' && typeof floor.baseImage.assetRef === 'string') {
    const ref = floor.baseImage.assetRef.trim();
    return ref || null;
  }
  return null;
}

export function resolveFloorCutoutPolygon(floor) {
  if (!floor) return null;
  return normalizePolygonRing(floor.cutoutPolygon || floor.baseImage?.cutoutPolygon) || null;
}

export function listRoofAutoHideZones(mapPackage) {
  const zones = [];
  for (const floor of listMapFloors(mapPackage)) {
    if (!Array.isArray(floor.roofAutoHideZones)) continue;
    floor.roofAutoHideZones.forEach((rawZone, idx) => {
      if (Array.isArray(rawZone)) {
        const polygon = normalizePolygonRing(rawZone);
        if (polygon) {
          zones.push({
            id: `${floor.id}-zone-${idx + 1}`,
            floorId: floor.id,
            revealsFloorId: primaryFloorId(mapPackage),
            polygon,
          });
        }
      } else if (rawZone && typeof rawZone === 'object') {
        const polygon = normalizePolygonRing(rawZone.polygon);
        if (polygon) {
          zones.push({
            id: String(rawZone.id || `${floor.id}-zone-${idx + 1}`),
            floorId: floor.id,
            revealsFloorId: String(rawZone.revealsFloorId || primaryFloorId(mapPackage)),
            polygon,
          });
        }
      }
    });
  }
  return zones;
}

/**
 * Compute per-zone roof hiding state for independent multi-building courtyards.
 * A zone is revealed when:
 * - forceMode === 'reveal-interior', OR
 * - legacy map viewing an upper interior, or GM inspecting an occupied floor, OR
 * - forceMode === 'auto' AND (any observer point is inside zone.polygon
 *   OR any 2D visibility polygon intersects zone.polygon by > 0.25 m^2).
 */
export function evaluateRoofAutoHideZones({
  mapPackage,
  activeFloorId = null,
  observerPoints = [],
  visibilityPolygons = [],
  forceMode = 'auto',
  browseFloor = false,
  thresholdSqMeters = ROOF_REVEAL_AREA_THRESHOLD_SQ_METERS,
} = {}) {
  const zones = listRoofAutoHideZones(mapPackage);
  const hiddenZoneIds = new Set();
  if (!zones.length) return { zones, hiddenZoneIds };

  const activeFloor = resolveFloorRecord(mapPackage, activeFloorId);
  const isViewingRoof = activeFloor?.kind === 'roof' || activeFloor?.isRoof === true;
  const isViewingUpperInterior = Boolean(activeFloor && !isViewingRoof && Number(activeFloor.floorIndex || 0) > 0);

  if (forceMode === 'show-roof' || isViewingRoof) {
    return { zones, hiddenZoneIds };
  }
  if (forceMode === 'reveal-interior' || isViewingUpperInterior && !mapPackage.interiorDetails?.length) {
    for (const zone of zones) hiddenZoneIds.add(zone.id);
    return { zones, hiddenZoneIds };
  }

  const metersPerUnit = Math.max(1e-6, Number(mapPackage?.metersPerUnit) || 1);
  const activeId = activeFloor?.id || primaryFloorId(mapPackage);

  // Free GM browsing has no observer on the target storey. Reveal only
  // buildings represented there, keeping shorter neighbours under cover.
  if (browseFloor && Array.isArray(mapPackage.interiorDetails) && mapPackage.interiorDetails.length) {
    const ids = new Set(mapPackage.features.filter(f => f.floorId === activeId).map(f => f.id));
    for (const detail of mapPackage.interiorDetails) {
      if (detail?.zone && ids.has(detail.id)) hiddenZoneIds.add(detail.zone);
    }
    return { zones, hiddenZoneIds };
  }

  for (const zone of zones) {
    let revealed = false;
    for (const pt of observerPoints || []) {
      const obsFloor = pt?.floorId ? String(pt.floorId) : activeId;
      if (mapPackage.interiorDetails?.length && obsFloor!==activeId) continue;
      if (obsFloor !== zone.revealsFloorId && obsFloor !== activeId) continue;
      // listRoofAutoHideZones already validated this ring once per zone.
      if (pointInRing(Number(pt.x), Number(pt.y), zone.polygon)) {
        revealed = true;
        break;
      }
    }
    if (!revealed && Array.isArray(visibilityPolygons) && visibilityPolygons.length) {
      for (const visPoly of visibilityPolygons) {
        if (polygonIntersectionAreaSqMeters(visPoly, zone.polygon, metersPerUnit) > thresholdSqMeters) {
          revealed = true;
          break;
        }
      }
    }
    if (revealed) hiddenZoneIds.add(zone.id);
  }
  return { zones, hiddenZoneIds };
}

/**
 * Compute localized roof peek cutout polygons by intersecting observer V_los
 * polygons with closed (non-hidden) roofAutoHideZones.
 * - Closed doors, opaque windows (transparent: false), and shuttered windows
 *   already clip V_los outside the building so zero interior leaks through.
 * - Open doors and transparent unshuttered windows let V_los enter as a fan;
 *   only that visible fan is punched out of L4-roof while unseen corners stay covered.
 */
export function computeRoofPeekPolygons({
  mapPackage,
  zones = null,
  hiddenZoneIds = new Set(),
  visibilityPolygons = [],
  minAreaSqMeters = 0.02,
} = {}) {
  const targetZones = Array.isArray(zones) ? zones : listRoofAutoHideZones(mapPackage);
  if (!targetZones.length || !Array.isArray(visibilityPolygons) || !visibilityPolygons.length) return [];
  const hidden = hiddenZoneIds instanceof Set ? hiddenZoneIds : new Set(hiddenZoneIds || []);
  const scale = Math.max(1e-6, Number(mapPackage?.metersPerUnit) || 1);
  const peekPolygons = [];
  // A moving eye may see just one opening in a whole street. Do not
  // rebuild the same sight polygon for every closed roof on the map.
  const views = visibilityPolygons.map(normalizePolygonRing).filter(Boolean)
    .map(ring => ({ bounds: polygonBounds(ring), shape: [[closedRing(ring)]] }));
  for (const zone of targetZones) {
    if (hidden.has(zone.id)) continue;
    const zRing = normalizePolygonRing(zone.polygon);
    if (!zRing) continue;
    const closedZone = [[closedRing(zRing)]];
    const bounds = polygonBounds(zRing);
    for (const view of views) {
      if (!boundsOverlap(bounds, view.bounds)) continue;
      try {
        const clipped = polygonClipping.intersection(view.shape, closedZone);
        if (!Array.isArray(clipped) || !clipped.length) continue;
        for (const poly of clipped) {
          if (!Array.isArray(poly) || !poly.length) continue;
          const outer = poly[0];
          if (polygonArea(outer) * scale * scale >= minAreaSqMeters) {
            peekPolygons.push({ zoneId: zone.id, floorId: zone.floorId, rings: poly });
          }
        }
      } catch {
        // Ignore degenerate clip inputs cleanly
      }
    }
  }
  return peekPolygons;
}

/**
 * Compute LRU window of mounted non-roof floor IDs (currentFloor +/- radius)
 * plus active roof floor so 18-story buildings keep bounded DOM & memory.
 */
export function computeMountedFloorIds(mapPackage, activeFloorId, radius = 1) {
  const floors = listMapFloors(mapPackage);
  if (!floors.length) return new Set([DEFAULT_FLOOR_ID]);
  const active = resolveFloorRecord(mapPackage, activeFloorId);
  const activeIdx = Number.isFinite(Number(active?.floorIndex))
    ? Number(active.floorIndex)
    : Math.max(0, floors.findIndex((f) => f.id === active?.id));
  const mounted = new Set();
  for (let i = 0; i < floors.length; i += 1) {
    const floor = floors[i];
    const idx = Number.isFinite(Number(floor.floorIndex)) ? Number(floor.floorIndex) : i;
    if (floor.kind === 'roof' || floor.isRoof === true) {
      mounted.add(floor.id);
    } else if (Math.abs(idx - activeIdx) <= radius) {
      mounted.add(floor.id);
    }
  }
  return mounted;
}

/**
 * Determine whether a token at (x, y, floorId) is rendered on the current viewer floor:
 * - 'same-floor': full opacity & normal interaction
 * - 'exterior-below': upper-floor viewer looking down at exterior shared ground;
 *   dimmed with floor badge, remains clickable & targetable
 * - 'hidden-other-floor': closed interior on another floor; hidden & pointer-events disabled
 */
export function classifyTokenFloorVisibility({
  token,
  viewerFloorId,
  mapPackage,
  floorSlabHits = [],
} = {}) {
  const floors = listMapFloors(mapPackage);
  if (floors.length <= 1 || !viewerFloorId) {
    return { visibility: 'same-floor', tokenFloorId: DEFAULT_FLOOR_ID, floorLabel: '' };
  }
  const viewerFloor = resolveFloorRecord(mapPackage, viewerFloorId);
  const primaryId = primaryFloorId(mapPackage);
  const tokenFloorId = resolveTokenFloorId(token, mapPackage, primaryId);
  const tokenFloor = resolveFloorRecord(mapPackage, tokenFloorId);
  const floorLabel = tokenFloor?.label || tokenFloor?.name || tokenFloorId;

  if (tokenFloorId === viewerFloor?.id) {
    return { visibility: 'same-floor', tokenFloorId, floorLabel };
  }

  const viewerIdx = Number(viewerFloor?.floorIndex ?? 0);
  const tokenIdx = Number(tokenFloor?.floorIndex ?? 0);
  const viewerIsRoof = viewerFloor?.kind === 'roof' || viewerFloor?.isRoof === true;

  if (viewerIdx > tokenIdx && !viewerIsRoof && floorSlabHits.length) {
    const between = floors.filter(f => !f.isRoof && f.kind !== 'roof' && f.floorIndex > tokenIdx && f.floorIndex <= viewerIdx);
    if (between.length && between.every(f => floorSlabHits.some(h => h.floorId === f.id &&
      isPointInPolygon(token.x, token.y, h.polygon)))) {
      return { visibility: 'exterior-below', tokenFloorId, floorLabel: (tokenIdx + 1) + 'F' };
    }
  }
  // Looking down from an upper floor or roof onto the exterior shared ground (L4-1 outside indoor footprints)
  if ((viewerIdx > 0 || viewerIsRoof) && tokenFloorId === primaryId) {
    const indoorZones = [];
    for (const floor of floors) {
      const cutout = resolveFloorCutoutPolygon(floor);
      if (cutout) indoorZones.push(cutout);
      if (Array.isArray(floor.roofAutoHideZones)) {
        for (const z of floor.roofAutoHideZones) {
          const poly = normalizePolygonRing(Array.isArray(z) ? z : z?.polygon);
          if (poly) indoorZones.push(poly);
        }
      }
    }
    const tx = Number(token?.x);
    const ty = Number(token?.y);
    const insideClosedGroundInterior = indoorZones.some((poly) => isPointInPolygon(tx, ty, poly));
    if (!insideClosedGroundInterior) {
      return { visibility: 'exterior-below', tokenFloorId, floorLabel: `${tokenIdx + 1}F` };
    }
  }

  return { visibility: 'hidden-other-floor', tokenFloorId, floorLabel };
}

export function normalizeZRange(raw) {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const a = Number(raw[0]);
  const b = Number(raw[1]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return a <= b ? [a, b] : [b, a];
}

export function zRangesOverlap(rangeA, rangeB, epsilon = 1e-6) {
  const a = normalizeZRange(rangeA);
  const b = normalizeZRange(rangeB);
  if (!a || !b) return true;
  return Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > epsilon;
}

export function zRangeCoversElevation(zRange, elevation, tolerance = 0.25) {
  const range = normalizeZRange(zRange);
  const elev = Number(elevation);
  if (!range || !Number.isFinite(elev)) return false;
  return elev >= range[0] - tolerance && elev <= range[1] + tolerance;
}

export function resolveFloorZRange(mapPackage, floorId) {
  const floor = resolveFloorRecord(mapPackage, floorId);
  if (!floor) return null;
  const declared = normalizeZRange(floor.zRange);
  if (declared) return declared;
  const base = Number.isFinite(Number(floor.baseElevationMeters)) ? Number(floor.baseElevationMeters) : 0;
  return [base, base + 3.0];
}

export function resolveFeatureZRange(feature, mapPackage = null) {
  const explicit = normalizeZRange(feature?.zRange);
  if (explicit) return explicit;
  const floors = listMapFloors(mapPackage);
  if (floors.length <= 1) return null;
  const floorId = typeof feature?.floorId === 'string' && feature.floorId.trim()
    ? feature.floorId.trim()
    : primaryFloorId(mapPackage);
  const floor = floors.find((f) => f.id === floorId);
  if (!floor) return null;
  const base = Number.isFinite(Number(floor.baseElevationMeters)) ? Number(floor.baseElevationMeters) : 0;
  const blockingHeight = Number(feature?.blockingHeightMeters);
  if (Number.isFinite(blockingHeight) && blockingHeight > 0) {
    return [base, base + blockingHeight];
  }
  return resolveFloorZRange(mapPackage, floor.id);
}

export function resolveBelowFloor(mapPackage, floorId) {
  const floors = listMapFloors(mapPackage);
  if (floors.length <= 1) return null;
  const current = floors.find((f) => f.id === String(floorId));
  if (!current) return null;
  const currentIdx = Number.isFinite(Number(current.floorIndex)) ? Number(current.floorIndex) : 0;
  const currentElev = Number.isFinite(Number(current.baseElevationMeters)) ? Number(current.baseElevationMeters) : 0;
  const candidates = floors.filter((f) => {
    if (f.id === current.id || f.kind === 'roof' || f.isRoof === true) return false;
    const fIdx = Number.isFinite(Number(f.floorIndex)) ? Number(f.floorIndex) : 0;
    const fElev = Number.isFinite(Number(f.baseElevationMeters)) ? Number(f.baseElevationMeters) : 0;
    return fIdx < currentIdx || fElev < currentElev - 0.05;
  });
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const idxDiff = Number(b.floorIndex ?? 0) - Number(a.floorIndex ?? 0);
    if (idxDiff !== 0) return idxDiff;
    return Number(b.baseElevationMeters ?? 0) - Number(a.baseElevationMeters ?? 0);
  });
  return candidates[0];
}

export function polygonCentroid(polygon) {
  const ring = normalizePolygonRing(polygon);
  if (!ring) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const [x, y] of ring) {
    sx += x;
    sy += y;
  }
  return { x: sx / ring.length, y: sy / ring.length };
}

export function deriveDynamicSlabBreachPortals(floorSlabHits = [], mapPackage = null) {
  if (!Array.isArray(floorSlabHits) || !floorSlabHits.length) return [];
  const portals = [];
  for (const hit of floorSlabHits) {
    if (!hit || hit.physical || !hit.floorId || !Array.isArray(hit.polygon) || hit.polygon.length < 3) continue;
    const ring = normalizePolygonRing(hit.polygon);
    if (!ring) continue;
    const belowFloor = hit.createsDropTo
      ? resolveFloorRecord(mapPackage, hit.createsDropTo)
      : resolveBelowFloor(mapPackage, hit.floorId);
    const targetFloorId = String(hit.createsDropTo || belowFloor?.id || primaryFloorId(mapPackage));
    const currentFloor = resolveFloorRecord(mapPackage, hit.floorId);
    const targetBaseElev = Number.isFinite(Number(belowFloor?.baseElevationMeters)) ? Number(belowFloor.baseElevationMeters) : 0;
    const currentBaseElev = Number.isFinite(Number(currentFloor?.baseElevationMeters)) ? Number(currentFloor.baseElevationMeters) : 3.0;
    const fallHeightMeters = Number.isFinite(Number(hit.fallHeightMeters))
      ? Number(hit.fallHeightMeters)
      : Math.max(0, Number((currentBaseElev - targetBaseElev).toFixed(3)));
    const center = polygonCentroid(ring);
    let maxDist = 0;
    for (const [px, py] of ring) {
      const dist = Math.hypot(px - center.x, py - center.y);
      if (dist > maxDist) maxDist = dist;
    }
    const targetLabel = belowFloor?.label || belowFloor?.name || targetFloorId;
    const id = String(hit.id || `${hit.eventId || 'evt'}-${hit.floorId}`);
    portals.push({
      id: `dynamic-portal-breach-${id}`,
      name: `楼板破洞（${hit.floorId} → ${targetFloorId}）`,
      label: `跳落至 ${targetLabel}`,
      kind: 'floor',
      reason: 'slab-breach',
      dynamic: true,
      breachId: id,
      floorId: String(hit.floorId),
      targetFloorId,
      x: Number(center.x.toFixed(4)),
      y: Number(center.y.toFixed(4)),
      targetX: Number(center.x.toFixed(4)),
      targetY: Number(center.y.toFixed(4)),
      targetElevationMeters: targetBaseElev,
      fallHeightMeters,
      radiusMeters: Math.max(0.8, Number(maxDist.toFixed(3))),
      bidirectional: false,
      polygon: ring,
    });
  }
  return portals;
}

export function resolveFallenTokensForSlabHits({ tokens = [], floorSlabHits = [], mapPackage = null } = {}) {
  const fallenTokens = [];
  if (!Array.isArray(tokens) || !tokens.length || !Array.isArray(floorSlabHits) || !floorSlabHits.length) {
    return { fallenTokens, updatedTokens: Array.isArray(tokens) ? tokens : [] };
  }
  const primaryId = primaryFloorId(mapPackage);
  const fallenById = new Map();

  for (const token of tokens) {
    if (!token || token.placement === 'feature') continue;
    const isAirborne = token.flying === true
      || token.levitating === true
      || token.movement?.mode === 'fly'
      || token.movementMode === 'fly';
    if (isAirborne) continue;
    const tx = Number(token.x);
    const ty = Number(token.y);
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;
    const tokenFloorId = resolveTokenFloorId(token, mapPackage, primaryId);

    for (const hit of floorSlabHits) {
      if (!hit || String(hit.floorId) !== String(tokenFloorId)) continue;
      if (!isPointInPolygon(tx, ty, hit.polygon)) continue;
      const belowFloor = hit.createsDropTo
        ? resolveFloorRecord(mapPackage, hit.createsDropTo)
        : resolveBelowFloor(mapPackage, hit.floorId);
      const toFloorId = String(hit.createsDropTo || belowFloor?.id || primaryId);
      if (toFloorId === tokenFloorId) continue;
      const tokenFloor = resolveFloorRecord(mapPackage, tokenFloorId);
      const fromElev = Number.isFinite(Number(token?.elevationMeters))
        ? Number(token.elevationMeters)
        : (Number.isFinite(Number(tokenFloor?.baseElevationMeters)) ? Number(tokenFloor.baseElevationMeters) : 0);
      const toElev = Number.isFinite(Number(belowFloor?.baseElevationMeters)) ? Number(belowFloor.baseElevationMeters) : 0;
      const fallHeightMeters = Number.isFinite(Number(hit.fallHeightMeters))
        ? Number(hit.fallHeightMeters)
        : Math.max(0, Number((fromElev - toElev).toFixed(3)));
      const record = {
        tokenId: String(token.id),
        fromFloorId: tokenFloorId,
        toFloorId,
        fallHeightMeters,
        targetElevationMeters: toElev,
        breachId: String(hit.id || ''),
      };
      fallenById.set(String(token.id), record);
      fallenTokens.push(record);
      break;
    }
  }

  const updatedTokens = tokens.map((token) => {
    const record = fallenById.get(String(token?.id));
    if (!record) return token;
    return {
      ...token,
      floorId: record.toFloorId,
      elevationMeters: record.targetElevationMeters,
    };
  });

  return { fallenTokens, updatedTokens };
}
