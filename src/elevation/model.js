import { featureToPolygon, pointInPolygon } from '../engine/geometry.js';

const decksByFeatures = new WeakMap();
function onIntactBridge(point, map, state) {
  const features=map?.features;
  if(!Array.isArray(features))return false;
  let decks=decksByFeatures.get(features);
  if(!decks){
    const ids=new Set(map.navigation?.bridgeFeatureIds);
    decks=features.filter(f=>f.bridgeOverWater||ids.has(f.id)).map(f=>({id:f.id,polygon:featureToPolygon(f)}));
    decksByFeatures.set(features,decks);
  }
  return decks.some(d=>pointInPolygon(point,d.polygon)&&!state?.destroyedObjectIds?.includes(d.id)
    &&!state?.clipHits?.some(h=>h.featureId===d.id&&pointInPolygon(point,h.polygon)));
}

export const CRATER_DEPTH_STEP_FEET = 5;
export const CRATER_DEPTH_STEP_METERS = 1.524;

function finiteOr(value, fallback = 0) {
  const number = Number(value);
  if (Number.isFinite(number)) return number;
  const fallbackNumber = Number(fallback);
  return Number.isFinite(fallbackNumber) ? fallbackNumber : 0;
}

export const TOKEN_DIAMETERS_METERS = Object.freeze([1, 1.5, 5, 10, 20]);

export function normalizeTokenDiameterMeters(value, fallback = 1) {
  const candidate = Number(value);
  if (TOKEN_DIAMETERS_METERS.includes(candidate)) return candidate;
  const fallbackCandidate = Number(fallback);
  return TOKEN_DIAMETERS_METERS.includes(fallbackCandidate) ? fallbackCandidate : 1;
}

function optionalFiniteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function normalizeElevationMeters(value, fallback = 0) {
  return finiteOr(value, fallback);
}

export function normalizeBlockingHeightMeters(value, fallback = null) {
  const normalized = optionalFiniteNumber(value);
  if (normalized !== null) return normalized;
  return optionalFiniteNumber(fallback);
}

export function tokenElevationMeters(token) {
  return normalizeElevationMeters(token?.elevationMeters, 0);
}

export function tokenDiameterMeters(token) {
  // `size` was an unused V1.5 field. Only exact supported legacy values are
  // accepted during one-way normalization, so an old visual scale never turns
  // a Token into a giant.
  if(Number(token?.diameterMeters??token?.size)===1.5 && token?.sizeProfileVersion!==2)return 1;
  return normalizeTokenDiameterMeters(token?.diameterMeters ?? token?.size, 1);
}

export function featureBlockingHeightMeters(feature, featureState = null) {
  const override = featureState?.custom?.blockingHeightMeters;
  if (override !== undefined && override !== null && override !== '') {
    const normalizedOverride = normalizeBlockingHeightMeters(override);
    if (normalizedOverride !== null) return normalizedOverride;
  }
  return normalizeBlockingHeightMeters(
    feature?.capabilities?.navigation?.blockingHeightMeters
      ?? feature?.navigation?.blockingHeightMeters,
  );
}

/**
 * 连续地表高程采样：叠加地图原生 `terrainElevationZones[]`（支持负高程洼地与正高程山丘）
 * 与派生 L0 深坑（旧事件每次加深 5 英尺，新事件按指定深度）。
 */
export function terrainElevationAt(point, mapPackage = null, sceneState = null) {
  const px = Number(point?.x);
  const py = Number(point?.y);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return 0;
  let base = 0;
  let matchedZone = false;
  const zones = Array.isArray(mapPackage?.terrainElevationZones) ? mapPackage.terrainElevationZones : [];
  for (const zone of zones) {
    if (!zone || !Array.isArray(zone.polygon) || zone.polygon.length < 3) continue;
    try {
      if (pointInPolygon({ x: px, y: py }, zone.polygon, true)) {
        const z = normalizeElevationMeters(zone.elevationMeters, 0);
        if (!matchedZone) { base = z; matchedZone = true; }
        else if (z < 0 && base <= 0) base = Math.min(base, z);
        else if (z > 0 && base >= 0) base = Math.max(base, z);
        else base = z;
      }
    } catch { /* ignore invalid optional zone */ }
  }
  if (base && sceneState?.structuralCuts?.some(c => (c.tier === 'L1' || c.tier === 'L0') &&
      pointInPolygon({ x:px, y:py }, c.polygon, true))) base = 0;
  const bands = Array.isArray(sceneState?.l0DepthBands) ? sceneState.l0DepthBands : [];
  let maxDepth = 0;
  for (const band of bands) {
    if (!band?.polygon) continue;
    try {
      if (pointInPolygon({ x: px, y: py }, band.polygon, true)) {
        const d = Math.abs(finiteOr(band.depthMeters, CRATER_DEPTH_STEP_METERS * (Number(band.hitCount) || 1)));
        if (d > maxDepth) maxDepth = d;
      }
    } catch { /* ignore invalid band */ }
  }
  // A walkable bridge hides the bed below. Only an actual gap exposes
  // the negative elevation within the damaged part of the deck.
  if(base-maxDepth<0&&onIntactBridge({x:px,y:py},mapPackage,sceneState))return 0;
  return Math.round((base - maxDepth) * 1000) / 1000;
}

/**
 * 观察者有效高程 = max(棋子当前高程, 所在位置地表高程)。
 */
export function effectiveObserverElevationMeters(source, mapPackage = null, sceneState = null) {
  const tokenElev = normalizeElevationMeters(source?.elevationMeters, 0);
  if (!mapPackage && !sceneState) return tokenElev;
  const terrainElev = terrainElevationAt(source, mapPackage, sceneState);
  return Math.max(tokenElev, terrainElev);
}

/**
 * Generic 2.5D obstacle rule.
 *
 * A Feature without a declared finite blocking height behaves like the legacy
 * 2D obstacle and always blocks. For a height-aware Feature, strict greater
 * than is required to clear it: elevationMeters === blockingHeightMeters still blocks.
 */
export function featureBlocksMover(feature, featureState = null, moverContext = null) {
  const navigation = feature?.capabilities?.navigation || feature?.navigation;
  if (!navigation?.blocks) return false;
  const blockingHeight = featureBlockingHeightMeters(feature, featureState);
  if (blockingHeight === null) return true;
  const elevationMeters = normalizeElevationMeters(moverContext?.elevationMeters, 0);
  return elevationMeters <= blockingHeight;
}

export function formatMeters(value) {
  const normalized = normalizeElevationMeters(value, 0);
  return Number.isInteger(normalized) ? String(normalized) : normalized.toFixed(1).replace(/\.0$/, '');
}

// Compatibility exports for extensions compiled against the pre-v2.4 API.
export const normalizeElevationFt = normalizeElevationMeters;
export const normalizeBlockingHeightFt = normalizeBlockingHeightMeters;
export const tokenElevationFt = tokenElevationMeters;
export const featureBlockingHeightFt = featureBlockingHeightMeters;
export const formatFt = formatMeters;
