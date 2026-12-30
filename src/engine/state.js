import { structurePlan } from './structural-damage.js';
import {
  attackAreaToPolygon,
  boundsOverlap,
  featureToPolygon,
  hitTestFeatures,
  intersectionArea,
  polygonBounds,
  normalizePolygonGeometry,
  polygonDifference,
  polygonIntersection,
  polygonArea,
} from './geometry.js';
import {
  normalizeZRange,
  primaryFloorId,
  resolveBelowFloor,
  resolveFeatureZRange,
  resolveFloorZRange,
  zRangeCoversElevation,
  zRangesOverlap,
} from './floors.js';
import { findLightsAttachedToFeatures, hitTestLightsInPolygon, resolveEffectiveSceneLights } from '../vision/lighting-model.js';

export const SAVE_VERSION = 2;
export const DESTRUCTION_LAYERS = Object.freeze({
  L0: 'L0', // 完全破坏区（深炸坑、裸露基岩，重复命中每次加深 -5 ft / -1.524 m）
  L1: 'L1', // 轻型破坏区（焦土、龟裂地表、浅坑）
  L2: 'L2', // 标准地表层（常规地表与水体）
  L3: 'L3', // 实体专属废墟层（无遮挡、无高度、可通行，terrainTag: 'rubble'）
  L4: 'L4', // 完好实体层（建筑、墙体、树木、山丘/岩壁、桥梁）
});
export const DESTRUCTION_DEPTH_STEP_FEET = 5;
export const DESTRUCTION_DEPTH_STEP_METERS = 1.524;
const DESTRUCTION_TIER_SET = new Set(['L0', 'L1', 'L2', 'L3', 'L4', 'water']);
export const DESTRUCTION_MODES = Object.freeze(['none', 'progressive', 'to_rubble', 'obliterate']);
const DESTRUCTION_MODE_SET = new Set(DESTRUCTION_MODES);
export const CRATER_DAMAGE_TYPES = Object.freeze(['fire', 'bludgeoning', 'force', 'acid', 'cold', 'lightning']);
const CRATER_DAMAGE_TYPE_SET = new Set(CRATER_DAMAGE_TYPES);
const MATERIAL_TIERS = { fragile: 0, glass: 0, wood: 1, earth: 1, stone: 2, brick: 2, cliff: 3, rock: 3, metal: 3 };
const normalizeDestructionMode = (v) => { const s = typeof v === 'string' ? v.trim().toLowerCase() : ''; return DESTRUCTION_MODE_SET.has(s) ? s : 'progressive'; };
const normalizeCraterDamageType = (v) => { const s = typeof v === 'string' ? v.trim().toLowerCase() : ''; return CRATER_DAMAGE_TYPE_SET.has(s) ? s : ''; };
const parseMaterialTier = (v) => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v).trim().toLowerCase();
  return Object.hasOwn(MATERIAL_TIERS, s) ? MATERIAL_TIERS[s] : (Number.isFinite(Number(s)) ? Number(s) : null);
};
const canDamageMaterial = (material, maxTier) => {
  const limit = parseMaterialTier(maxTier);
  if (limit === null) return true;
  const tier = parseMaterialTier(material) ?? 1;
  return tier <= limit;
};

/**
 * 5 层递进打穿状态机纯函数：
 * - 水体区域（isWater: true）：L2 拦截跳过陆地破坏
 * - 桥梁（bridgeOverWater: true）：第 1 击打穿 L4 直露 L2 水面（无 L3 废墟与陆地坑）
 * - destructionMode: 'none' | 'progressive'（默认） | 'to_rubble' | 'obliterate'
 */
export function computeDestructionTransition({
  currentTier = null,
  hasEntity = false,
  isWater = false,
  bridgeOverWater = false,
  destructionMode = 'progressive',
  material = null,
  maxMaterialTier = null,
} = {}) {
  const mode = normalizeDestructionMode(destructionMode);
  if (mode === 'none') return { nextTier: currentTier || (hasEntity ? 'L4' : 'L2'), skipped: true, reason: 'mode_none', exposesWater: false, createsRubble: false, deepensCrater: false };
  if (isWater && !bridgeOverWater) {
    return { nextTier: 'L2', skipped: true, reason: 'water_immune', exposesWater: true, createsRubble: false, deepensCrater: false };
  }
  const tier = currentTier || (hasEntity ? 'L4' : 'L2');
  if (hasEntity && !canDamageMaterial(material, maxMaterialTier)) {
    return { nextTier: tier, skipped: true, reason: 'material_resisted', exposesWater: false, createsRubble: false, deepensCrater: false };
  }
  if (bridgeOverWater && tier === 'L4') {
    return { nextTier: 'L2', skipped: false, reason: 'bridge_collapsed', exposesWater: true, createsRubble: false, deepensCrater: false };
  }
  if (bridgeOverWater && tier === 'L2') {
    return { nextTier: 'L2', skipped: true, reason: 'water_immune', exposesWater: true, createsRubble: false, deepensCrater: false };
  }
  if (mode === 'to_rubble') {
    if (tier === 'L4') return { nextTier: 'L3', skipped: false, exposesWater: false, createsRubble: true, deepensCrater: false, terrainTag: 'rubble' };
    return { nextTier: tier, skipped: true, reason: 'stops_at_rubble', exposesWater: false, createsRubble: false, deepensCrater: false };
  }
  if (mode === 'obliterate') {
    return { nextTier: 'L0', skipped: false, exposesWater: false, createsRubble: false, deepensCrater: true, depthDeltaMeters: -DESTRUCTION_DEPTH_STEP_METERS, depthDeltaFeet: -DESTRUCTION_DEPTH_STEP_FEET };
  }
  if (tier === 'L4') return { nextTier: 'L3', skipped: false, exposesWater: false, createsRubble: true, deepensCrater: false, terrainTag: 'rubble' };
  if (tier === 'L3') return { nextTier: 'L1', skipped: false, exposesWater: false, createsRubble: false, deepensCrater: false };
  if (tier === 'L2') return { nextTier: 'L1', skipped: false, exposesWater: false, createsRubble: false, deepensCrater: false };
  if (tier === 'L1') return { nextTier: 'L0', skipped: false, exposesWater: false, createsRubble: false, deepensCrater: true, depthDeltaMeters: -DESTRUCTION_DEPTH_STEP_METERS, depthDeltaFeet: -DESTRUCTION_DEPTH_STEP_FEET };
  return { nextTier: 'L0', skipped: false, exposesWater: false, createsRubble: false, deepensCrater: true, depthDeltaMeters: -DESTRUCTION_DEPTH_STEP_METERS, depthDeltaFeet: -DESTRUCTION_DEPTH_STEP_FEET };
}

function flattenMultiPolygons(multi) {
  const result = [];
  for (const poly of (multi || [])) {
    if (!Array.isArray(poly) || !poly.length) continue;
    const outer = poly[0];
    if (Array.isArray(outer) && outer.length >= 3 && polygonArea(poly) > 1e-6) {
      result.push(poly.length === 1 ? outer : poly);
    }
  }
  return result;
}

/**
 * 将按顺序叠加的 L0 炸坑多边形精确切分为不重叠的深度带（每次重叠加深 -5 ft / -1.524 m）。
 */
export function deriveL0DepthBands(l0Entries = []) {
  return extendDepthBands([], l0Entries).map(({ polygon, hitCount, depthFeet, depthMeters }) => ({
    polygon, hitCount, depthFeet, depthMeters,
  }));
}

// Keep only three recent numeric geometry snapshots for append and linear undo.
// No World, event or caller-owned polygon is retained or returned by reference.
const recentDepthBands = [];
function replayDepthBands(craters) {
  if (!craters.length) return [];
  const keys = craters.map(c => JSON.stringify([c.polygon, c.deepenMeters, c.pitDepthMeters, c.hits]));
  const previous = recentDepthBands.find(item => item.keys.length <= keys.length
    && item.keys.every((key, i) => key === keys[i]));
  const start = previous?.keys.length || 0;
  const bands = extendDepthBands(previous?.bands || [], craters.slice(start));
  if (start !== keys.length) {
    recentDepthBands.unshift({ keys, bands });
    if (recentDepthBands.length > 3) recentDepthBands.pop();
  }
  return bands.map(({ polygon, hitCount, depthFeet, depthMeters }) => ({
    polygon: structuredClone(polygon), hitCount, depthFeet, depthMeters,
  }));
}

function depthFor(entry, previous) {
  const increment = entry.deepenMeters ?? DESTRUCTION_DEPTH_STEP_METERS;
  const minimum = entry.pitDepthMeters ?? DESTRUCTION_DEPTH_STEP_METERS;
  const depth = Math.max(minimum, previous ? -previous.depthMeters + increment : 0);
  return { depthMeters: Math.round(-depth * 1000) / 1000 || 0, depthFeet: Math.round(-depth / 0.3048 * 1000) / 1000 || 0 };
}

function extendDepthBands(bands, l0Entries) {
  for (const entry of l0Entries) {
    const poly = entry?.polygon ?? entry;
    if (!poly) continue;
    const incomingBounds = polygonBounds(poly);
    if (!incomingBounds) continue;
    let remaining = [poly];
    const nextBands = [];
    for (const band of bands) {
      if (!boundsOverlap(band.bounds, incomingBounds)) {
        nextBands.push(band);
        continue;
      }
      const nextRemaining = [];
      let hitBand = false;
      for (const rem of remaining) {
        const remBounds = polygonBounds(rem);
        if (!boundsOverlap(remBounds, band.bounds)) {
          nextRemaining.push(rem);
          continue;
        }
        let overlap = [];
        try { overlap = flattenMultiPolygons(polygonIntersection(band.polygon, rem)); } catch { overlap = []; }
        if (!overlap.length) {
          nextRemaining.push(rem);
          continue;
        }
        hitBand = true;
        const nextCount = band.hitCount + 1;
        for (const oPoly of overlap) {
          nextBands.push({
            polygon: oPoly,
            bounds: polygonBounds(oPoly),
            hitCount: nextCount,
            ...depthFor(entry, band),
          });
        }
        let bandOnly = [];
        try { bandOnly = flattenMultiPolygons(polygonDifference(band.polygon, rem)); } catch { bandOnly = []; }
        for (const bPoly of bandOnly) {
          nextBands.push({ ...band, polygon: bPoly, bounds: polygonBounds(bPoly) });
        }
        let remOnly = [];
        try { remOnly = flattenMultiPolygons(polygonDifference(rem, band.polygon)); } catch { remOnly = []; }
        nextRemaining.push(...remOnly);
      }
      if (!hitBand) nextBands.push(band);
      remaining = nextRemaining;
    }
    for (const rem of remaining) {
      const b = polygonBounds(rem);
      if (b) {
        nextBands.push({
          polygon: rem,
          bounds: b,
          hitCount: entry.hits || 1,
          ...depthFor(entry, null),
        });
      }
    }
    bands = nextBands;
  }
  return bands;
}

// `reset` and `undo` are retained as legacy import/replay types. New saves use
// a linear history containing only damage and restore records.
const ACTION_EVENT_TYPES = new Set(['damage', 'restore', 'reset']);
const DANGEROUS_IDS = new Set(['__proto__', 'prototype', 'constructor']);
const DEFAULT_MARKER_COLOR = '#3498db';
const DEFAULT_ATTACK_COLOR = '#c00000';
const MAX_NAME_LENGTH = 80;
const MAX_MARKERS = 5000;
const MAX_CHARACTERS = 250;
const MAX_ATTACK_AREAS = 1000;
const MAX_SCENE_EVENTS = 5000;
const MAX_REFERENCES = 10000;
const MAX_POLYGON_POINTS = 512;
const MAX_CATEGORIES = 64;
const SAFE_HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const WHOLE_OBJECT_COVERAGE = 0.95;
const WALL_LIKE_CATEGORIES = new Set(['wall', 'gate', 'pass-wall', 'pass-gate']);
const MAX_AVATAR_BYTES = 96 * 1024;
const MAX_AVATAR_TOTAL_BYTES = 3 * 1024 * 1024;
const SAFE_AVATAR_DATA_URL = /^data:image\/webp;base64,([a-zA-Z0-9+/]+={0,2})$/;

function validationError(message) {
    return new TypeError(`Invalid RPG map state: ${message}`);
}

function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function asObject(value, label) {
    if (!isPlainObject(value)) throw validationError(`${label} must be an object`);
    return value;
}

function assertArrayLimit(value, maximum, label) {
    if (!Array.isArray(value)) throw validationError(`${label} must be an array`);
    if (value.length > maximum) {
        throw validationError(`${label} exceeds maximum item count ${maximum}`);
    }
    return value;
}

function asFiniteNumber(value, label) {
    const number = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(number)) throw validationError(`${label} must be finite`);
    return number;
}

function asPositiveNumber(value, label) {
    const number = asFiniteNumber(value, label);
    if (number <= 0) throw validationError(`${label} must be greater than zero`);
    return number;
}

function asId(value, label) {
    if (typeof value !== 'string' && typeof value !== 'number') {
        throw validationError(`${label} must be a string or number`);
    }
    const id = String(value).trim();
    if (!id || DANGEROUS_IDS.has(id)) throw validationError(`${label} is invalid`);
    return id;
}

function optionalString(value, fallback = '') {
    return typeof value === 'string' ? value.trim() : fallback;
}

function normalizeName(value, fallback) {
    const name = optionalString(value, fallback) || fallback;
    // Names remain plain text. Rendering code must continue to use textContent;
    // retaining characters such as < and > is safe and avoids corrupting names.
    return name.slice(0, MAX_NAME_LENGTH);
}

function normalizeColor(value, fallback, label) {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value !== 'string' || !SAFE_HEX_COLOR.test(value)) {
        throw validationError(`${label} must be a safe six-digit hex color`);
    }
    return value;
}

function normalizeCreatedAt(value, label) {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value))) {
        throw validationError(`${label} must be a valid ISO timestamp`);
    }
    return value;
}

function createdAtNow() {
    return new Date().toISOString();
}

function normalizeHeading(value) {
    const heading = asFiniteNumber(value ?? 0, 'headingDeg');
    return ((heading % 360) + 360) % 360;
}

function normalizePoint(value, label = 'point') {
    const point = asObject(value, label);
    const x = point.x ?? point.lng ?? point.longitude;
    const y = point.y ?? point.lat ?? point.latitude;
    return {
        x: asFiniteNumber(x, `${label}.x`),
        y: asFiniteNumber(y, `${label}.y`),
    };
}

function pointSource(raw, label) {
    const source = raw.position ?? raw.center ?? raw.origin ?? raw.latlng;
    if (source !== undefined) return normalizePoint(source, label);
    return normalizePoint(raw, label);
}

function sanitizeJsonValue(value, label = 'value', depth = 0) {
    if (depth > 20) throw validationError(`${label} is nested too deeply`);
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw validationError(`${label} contains a non-finite number`);
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((entry, index) => sanitizeJsonValue(entry, `${label}[${index}]`, depth + 1));
    }
    if (!isPlainObject(value)) throw validationError(`${label} is not JSON-safe`);
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
        if (DANGEROUS_IDS.has(key)) throw validationError(`${label} contains a forbidden key`);
        result[key] = sanitizeJsonValue(entry, `${label}.${key}`, depth + 1);
    }
    return result;
}

export function deepFreeze(value) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
    return value;
}

function uniqueIds(values, label) {
    assertArrayLimit(values, MAX_REFERENCES, label);
    const seen = new Set();
    const result = [];
    for (let index = 0; index < values.length; index += 1) {
        const id = asId(values[index], `${label}[${index}]`);
        if (!seen.has(id)) {
            seen.add(id);
            result.push(id);
        }
    }
    return result;
}

function assertUnique(items, label) {
    const seen = new Set();
    for (const item of items) {
        if (seen.has(item.id)) throw validationError(`duplicate ${label} id "${item.id}"`);
        seen.add(item.id);
    }
}

function getMapMetadata(mapPackage) {
    const pkg = asObject(mapPackage, 'mapPackage');
    const manifest = isPlainObject(pkg.manifest) ? pkg.manifest : {};
    const mapId = asId(pkg.mapId ?? pkg.id ?? manifest.mapId ?? manifest.id, 'mapPackage.mapId');
    const versionValue = pkg.mapVersion ?? pkg.version ?? manifest.mapVersion ?? manifest.version;
    if (versionValue === undefined || versionValue === null || String(versionValue).trim() === '') {
        throw validationError('mapPackage.mapVersion is required');
    }
    return { mapId, mapVersion: String(versionValue) };
}

function getCompatibleMapVersions(mapPackage, currentVersion) {
    const manifest = isPlainObject(mapPackage.manifest) ? mapPackage.manifest : {};
    const configured = mapPackage.compatibleMapVersions
        ?? mapPackage.compatibleVersions
        ?? manifest.compatibleMapVersions
        ?? [];
    assertArrayLimit(configured, 32, 'mapPackage.compatibleMapVersions');
    return new Set([
        currentVersion,
        ...configured.map((version, index) => {
            const normalized = String(version ?? '').trim();
            if (!normalized) {
                throw validationError(`mapPackage.compatibleMapVersions[${index}] is invalid`);
            }
            return normalized;
        }),
    ]);
}

function getMapDimensions(mapPackage) {
    const manifest = isPlainObject(mapPackage.manifest) ? mapPackage.manifest : {};
    const rawWidth = mapPackage.width ?? manifest.width;
    const rawHeight = mapPackage.height ?? manifest.height;
    if (rawWidth === undefined || rawHeight === undefined) return null;
    return {
        width: asPositiveNumber(rawWidth, 'mapPackage.width'),
        height: asPositiveNumber(rawHeight, 'mapPackage.height'),
    };
}

function mapFeatures(mapPackage) {
    const candidates = [
        mapPackage.features,
        mapPackage.scene?.features,
        mapPackage.manifest?.features,
    ];
    return candidates.find(Array.isArray) ?? [];
}

function getMapFeatureIds(mapPackage) {
    const features = mapFeatures(mapPackage);
    const ids = new Set();
    for (let index = 0; index < features.length; index += 1) {
        const feature = features[index];
        if (!isPlainObject(feature)) continue;
        const value = feature.id ?? feature.featureId;
        if (value !== undefined) ids.add(asId(value, `mapPackage.features[${index}].id`));
    }
    return ids;
}

export function normalizeMarker(raw, index = 0) {
    const marker = asObject(raw, `markers[${index}]`);
    const id = asId(marker.id ?? marker.markerId ?? `marker-${index + 1}`, `markers[${index}].id`);
    const position = pointSource(marker, `markers[${index}].position`);
    const name = normalizeName(marker.name, `标记 ${index + 1}`);
    const color = normalizeColor(marker.color, DEFAULT_MARKER_COLOR, `markers[${index}].color`);
    return {
        id,
        name,
        x: position.x,
        y: position.y,
        color,
        visible: marker.visible !== false,
    };
}

function normalizeAvatarDataUrl(value, label) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') throw validationError(`${label} must be a WebP data URL`);
    const match = SAFE_AVATAR_DATA_URL.exec(value);
    if (!match) throw validationError(`${label} must be a WebP data URL`);
    const padding = (match[1].match(/=*$/)?.[0].length ?? 0);
    const byteLength = Math.floor(match[1].length * 3 / 4) - padding;
    if (byteLength > MAX_AVATAR_BYTES) {
        throw validationError(`${label} exceeds maximum ${MAX_AVATAR_BYTES} bytes`);
    }
    return value;
}

export function normalizeCharacter(raw, index = 0, knownFeatureIds = null) {
    const character = asObject(raw, `characters[${index}]`);
    const id = asId(character.id ?? character.characterId ?? `character-${index + 1}`, `characters[${index}].id`);
    const locationSource = character.location ?? character.position ?? character;
    const locationValue = asObject(locationSource, `characters[${index}].location`);
    const inferredType = locationValue.featureId !== undefined || locationValue.buildingId !== undefined
        ? 'building'
        : 'map';
    const locationType = optionalString(locationValue.type, inferredType).toLowerCase();
    let location;
    if (locationType === 'map') {
        const point = pointSource(locationValue, `characters[${index}].location`);
        location = { type: 'map', x: point.x, y: point.y };
    } else if (locationType === 'building') {
        const featureId = asId(
            locationValue.featureId ?? locationValue.buildingId,
            `characters[${index}].location.featureId`,
        );
        if (knownFeatureIds?.size && !knownFeatureIds.has(featureId)) {
            throw validationError(`characters[${index}] references unknown feature "${featureId}"`);
        }
        location = { type: 'building', featureId };
    } else {
        throw validationError(`characters[${index}].location.type is unsupported`);
    }
    return {
        id,
        name: normalizeName(character.name, `角色 ${index + 1}`),
        color: normalizeColor(character.color, DEFAULT_MARKER_COLOR, `characters[${index}].color`),
        avatarDataUrl: normalizeAvatarDataUrl(character.avatarDataUrl ?? character.avatar, `characters[${index}].avatarDataUrl`),
        visible: character.visible !== false,
        location,
    };
}

function normalizeAnchor(raw, label) {
    const source = raw.anchor ?? raw.binding ?? (raw.markerId !== undefined
        ? { type: 'marker', markerId: raw.markerId }
        : null);
    if (source === null || source === undefined || source === false) {
        return { type: 'free', markerId: null };
    }
    const anchor = asObject(source, label);
    const inferredType = anchor.characterId !== undefined
        ? 'character'
        : anchor.markerId !== undefined || anchor.id !== undefined ? 'marker' : 'free';
    const type = optionalString(anchor.type, inferredType).toLowerCase();
    if (type === 'free' || type === 'none') return { type: 'free', markerId: null };
    if (type === 'character') {
        return {
            type: 'character',
            characterId: asId(anchor.characterId ?? anchor.id, `${label}.characterId`),
        };
    }
    if (type !== 'marker') throw validationError(`${label}.type is unsupported`);
    return {
        type: 'marker',
        markerId: asId(anchor.markerId ?? anchor.id, `${label}.markerId`),
    };
}

function normalizeCategories(value, label) {
    if (value === undefined || value === null) return [];
    assertArrayLimit(value, MAX_CATEGORIES, label);
    return [...new Set(value.map((entry, index) => asId(entry, `${label}[${index}]`)))].sort();
}

export function normalizeAttackArea(raw, index = 0) {
    const area = asObject(raw, `attackAreas[${index}]`);
    const aliases = { fan: 'sector', cone: 'sector', rect: 'rectangle', box: 'rectangle' };
    const sourceShape = optionalString(area.shape ?? area.type, '').toLowerCase();
    const shape = aliases[sourceShape] ?? sourceShape;
    if (!['circle', 'sector', 'rectangle'].includes(shape)) {
        throw validationError(`attackAreas[${index}].shape is unsupported`);
    }

    const id = asId(area.id ?? area.areaId ?? `area-${index + 1}`, `attackAreas[${index}].id`);
    const opacity = asFiniteNumber(area.opacity ?? 0.18, `attackAreas[${index}].opacity`);
    if (opacity < 0 || opacity > 1) {
        throw validationError(`attackAreas[${index}].opacity must be between 0 and 1`);
    }
    const normalized = {
        id,
        name: normalizeName(area.name, `攻击范围 ${index + 1}`),
        shape,
        origin: pointSource(area, `attackAreas[${index}].origin`),
        anchor: normalizeAnchor(area, `attackAreas[${index}].anchor`),
        radius: asPositiveNumber(area.radius ?? 100, `attackAreas[${index}].radius`),
        range: asPositiveNumber(area.range ?? area.distance ?? 200, `attackAreas[${index}].range`),
        angleDeg: asPositiveNumber(area.angleDeg ?? area.angle ?? 60, `attackAreas[${index}].angleDeg`),
        length: asPositiveNumber(area.length ?? area.height ?? area.distance ?? 300, `attackAreas[${index}].length`),
        width: asPositiveNumber(area.width ?? 80, `attackAreas[${index}].width`),
        headingDeg: normalizeHeading(area.headingDeg ?? area.heading ?? area.rotation ?? 0),
        color: normalizeColor(area.color, DEFAULT_ATTACK_COLOR, `attackAreas[${index}].color`),
        opacity,
        visible: area.visible !== false,
        destructionEnabled: area.destructionEnabled === true,
        severeDamage: area.severeDamage === true,
        craterEnabled: area.craterEnabled === true,
        destructionTargets: normalizeCategories(
            area.destructionTargets ?? area.targetCategories ?? area.categories,
            `attackAreas[${index}].destructionTargets`,
        ),
    };
    if (area.destructionVersion === 2) normalized.destructionVersion = 2;
    if (['only','protect','include'].includes(area.bridgePolicy)) normalized.bridgePolicy = area.bridgePolicy;
    if (area.damageFloorMode) normalized.damageFloorMode = asId(area.damageFloorMode, 'damageFloorMode');
    if (area.destructionLayers !== undefined) {
        const layers = area.destructionLayers;
        if (!Number.isSafeInteger(layers) || layers < 1) throw validationError('破坏层数必须为正整数');
        normalized.destructionLayers = layers;
    }
    for (const key of ['deepenMeters', 'pitDepthMeters']) {
        if (area[key] === undefined) continue;
        const v = area[key];
        if (!Number.isFinite(v) || v < 0 || v > 1000) throw validationError('坑深须在 0 到 1000 米之间');
        normalized[key] = v;
    }
    const sourceFloorId = optionalString(area.sourceFloorId ?? area.floorId, '');
    if (sourceFloorId) normalized.sourceFloorId = sourceFloorId;
    const zRange = normalizeZRange(area.zRange);
    if (zRange) normalized.zRange = zRange;
    if (area.damageAmount !== undefined && area.damageAmount !== null && Number.isFinite(Number(area.damageAmount))) {
        normalized.damageAmount = Math.max(0, Number(area.damageAmount));
    }
    if (area.slabDamage !== undefined && area.slabDamage !== null && Number.isFinite(Number(area.slabDamage))) {
        normalized.slabDamage = Math.max(0, Number(area.slabDamage));
    }
    if (area.breachSlab === true) normalized.breachSlab = true;
    const dMode = area.destructionMode !== undefined ? normalizeDestructionMode(area.destructionMode) : null;
    if (dMode && dMode !== 'progressive') normalized.destructionMode = dMode;
    const dType = normalizeCraterDamageType(area.damageType);
    if (dType) normalized.damageType = dType;
    if (parseMaterialTier(area.maxMaterialTier) !== null) normalized.maxMaterialTier = area.maxMaterialTier;
    if (normalized.angleDeg > 359) {
        throw validationError(`attackAreas[${index}].angleDeg must not exceed 359`);
    }

    return normalized;
}

export function damagePreviewSignature(area, categories = null) {
    const normalized = normalizeAttackArea(area);
    const selectedCategories = categories === null || categories === undefined
        ? normalized.destructionTargets
        : normalizeCategories(categories instanceof Set ? [...categories] : categories, 'preview categories');
    const geometry = {
        areaId: normalized.id,
        shape: normalized.shape,
        origin: [normalized.origin.x, normalized.origin.y],
        severeDamage: normalized.severeDamage,
        craterEnabled: normalized.craterEnabled,
        destructionMode: normalized.destructionMode,
        damageType: normalized.damageType,
        maxMaterialTier: normalized.maxMaterialTier,
        categories: selectedCategories,
    };
    for (const key of ['destructionVersion', 'destructionLayers', 'deepenMeters', 'pitDepthMeters', 'damageFloorMode', 'bridgePolicy']) {
        if (normalized[key] !== undefined) geometry[key] = normalized[key];
    }
    if (normalized.sourceFloorId) geometry.sourceFloorId = normalized.sourceFloorId;
    if (normalized.zRange) geometry.zRange = normalized.zRange;
    if (normalized.damageAmount !== undefined) geometry.damageAmount = normalized.damageAmount;
    if (normalized.slabDamage !== undefined) geometry.slabDamage = normalized.slabDamage;
    if (normalized.breachSlab === true) geometry.breachSlab = true;
    if (normalized.destructionMode) geometry.destructionMode = normalized.destructionMode;
    if (normalized.damageType) geometry.damageType = normalized.damageType;
    if (normalized.maxMaterialTier !== undefined) geometry.maxMaterialTier = normalized.maxMaterialTier;
    if (normalized.shape === 'circle') geometry.radius = normalized.radius;
    if (normalized.shape === 'sector') {
        geometry.range = normalized.range;
        geometry.angleDeg = normalized.angleDeg;
        geometry.headingDeg = normalized.headingDeg;
    }
    if (normalized.shape === 'rectangle') {
        geometry.length = normalized.length;
        geometry.width = normalized.width;
        geometry.headingDeg = normalized.headingDeg;
    }
    return JSON.stringify(geometry);
}

function snapshotAttackArea(area) {
    const snapshot = normalizeAttackArea(area);
    // The resolved center is authoritative for a historical attack. A live marker
    // binding must never move already-committed damage.
    snapshot.anchor = { type: 'free', markerId: null };
    return deepFreeze(snapshot);
}

function validateSaveSpatialBounds(markers, characters, attackAreas, mapPackage) {
    const dimensions = getMapDimensions(mapPackage);
    if (!dimensions) return;
    const { width, height } = dimensions;
    markers.forEach((marker, index) => {
        if (marker.x < 0 || marker.x > width || marker.y < 0 || marker.y > height) {
            throw validationError(
                `markers[${index}] lies outside map bounds 0..${width} × 0..${height}`,
            );
        }
    });
    characters.forEach((character, index) => {
        if (character.location.type !== 'map') return;
        const { x, y } = character.location;
        if (x < 0 || x > width || y < 0 || y > height) {
            throw validationError(
                `characters[${index}] lies outside map bounds 0..${width} × 0..${height}`,
            );
        }
    });

    const maxAttackSize = Math.max(width, height) * 4;
    attackAreas.forEach((area, index) => {
        for (const field of ['radius', 'range', 'length', 'width']) {
            if (area[field] > maxAttackSize) {
                throw validationError(
                    `attackAreas[${index}].${field} exceeds maximum ${maxAttackSize}`,
                );
            }
        }
    });
}

function coordinatePoint(coordinate, label) {
    if (Array.isArray(coordinate)) {
        if (coordinate.length < 2) throw validationError(`${label} must contain x and y`);
        return {
            x: asFiniteNumber(coordinate[0], `${label}[0]`),
            y: asFiniteNumber(coordinate[1], `${label}[1]`),
        };
    }
    return normalizePoint(coordinate, label);
}

function coordinateRing(ring, label) {
    if (!Array.isArray(ring) || ring.length < 3) return [];
    const points = ring.map((coordinate, index) => coordinatePoint(coordinate, `${label}[${index}]`));
    if (points.length > 3) {
        const first = points[0];
        const last = points[points.length - 1];
        if (first.x === last.x && first.y === last.y) points.pop();
    }
    return points;
}

function categorySet(categories) {
    if (categories === undefined || categories === null) return null;
    const list = categories instanceof Set ? [...categories] : categories;
    if (!Array.isArray(list)) throw validationError('categories must be an array or Set');
    return new Set(list.map((entry, index) => asId(entry, `categories[${index}]`)));
}

function resolveEventZRange(areaOrEvent, mapPackage) {
    const explicit = normalizeZRange(areaOrEvent?.zRange);
    if (explicit) return explicit;
    const floors = Array.isArray(mapPackage?.floors) ? mapPackage.floors : [];
    if (floors.length > 1 && areaOrEvent?.sourceFloorId) {
        return resolveFloorZRange(mapPackage, areaOrEvent.sourceFloorId);
    }
    return null;
}

function toPointPairs(poly) {
    if (!Array.isArray(poly)) return [];
    return poly.map((pt) => (Array.isArray(pt) ? [Number(pt[0]), Number(pt[1])] : [Number(pt.x), Number(pt.y)]));
}

function computeVerticalBreaches(areaSnapshot, attackPoly, eventZRange, options = {}) {
    const floors = Array.isArray(options?.floors) ? options.floors : [];
    const floorSlabHits = [];
    const roofBreaches = [];
    if (floors.length <= 1 || !eventZRange) return { floorSlabHits, roofBreaches };
    const attackRing = toPointPairs(attackPoly);
    if (attackRing.length < 3) return { floorSlabHits, roofBreaches };

    for (const floor of floors) {
        if (!floor?.id) continue;
        const baseElev = Number.isFinite(Number(floor.baseElevationMeters)) ? Number(floor.baseElevationMeters) : 0;
        const isRoof = floor.isRoof === true || floor.kind === 'roof';

        if (!isRoof && floor.floorSlab && Array.isArray(floor.floorSlab.polygon) && floor.floorSlab.polygon.length >= 3) {
            if (!zRangeCoversElevation(eventZRange, baseElev, 0.25)) continue;
            const slabRing = toPointPairs(floor.floorSlab.polygon);
            let clipped = [];
            try { clipped = flattenMultiPolygons(polygonIntersection(attackRing, slabRing)); } catch { clipped = []; }
            if (!clipped.length) continue;
            const hardness = Math.max(0, Number(floor.floorSlab.hardness ?? 5));
            const hp = Math.max(1, Number(floor.floorSlab.hp ?? 30));
            const rawDamage = areaSnapshot.slabDamage ?? areaSnapshot.damageAmount ?? options.damageAmount;
            const hasExplicitDamage = rawDamage !== undefined && rawDamage !== null && Number.isFinite(Number(rawDamage));
            const breaches = areaSnapshot.breachSlab === true
                || areaSnapshot.destructionMode === 'obliterate'
                || (hasExplicitDamage ? (Number(rawDamage) - hardness >= hp) : (areaSnapshot.severeDamage === true || hardness + hp <= 35));
            if (!breaches) continue;
            const belowFloor = resolveBelowFloor(options, floor.id);
            if (!belowFloor) continue;
            const belowElev = Number.isFinite(Number(belowFloor.baseElevationMeters)) ? Number(belowFloor.baseElevationMeters) : 0;
            const fallHeightMeters = Math.max(0, Number((baseElev - belowElev).toFixed(3)));
            clipped.forEach((poly, idx) => {
                const outer = Array.isArray(poly[0]?.[0]) ? poly[0] : poly;
                floorSlabHits.push({
                    id: `${areaSnapshot.id}-${floor.id}-slab-${idx}`,
                    floorId: String(floor.id),
                    polygon: outer.map((pt) => [Number(pt[0]), Number(pt[1])]),
                    createsDropTo: String(belowFloor.id),
                    fallHeightMeters,
                });
            });
        } else if (isRoof) {
            if (!zRangeCoversElevation(eventZRange, baseElev, 0.25)) continue;
            const roofZones = [];
            if (Array.isArray(floor.cutoutPolygon) && floor.cutoutPolygon.length >= 3) {
                roofZones.push(toPointPairs(floor.cutoutPolygon));
            } else if (Array.isArray(floor.roofAutoHideZones)) {
                for (const zone of floor.roofAutoHideZones) {
                    const zPoly = Array.isArray(zone) ? zone : zone?.polygon;
                    if (Array.isArray(zPoly) && zPoly.length >= 3) roofZones.push(toPointPairs(zPoly));
                }
            }
            const belowFloor = resolveBelowFloor(options, floor.id);
            const belowFloorId = String(belowFloor?.id || primaryFloorId(options));
            roofZones.forEach((zRing, zIdx) => {
                let clipped = [];
                try { clipped = flattenMultiPolygons(polygonIntersection(attackRing, zRing)); } catch { clipped = []; }
                clipped.forEach((poly, idx) => {
                    const outer = Array.isArray(poly[0]?.[0]) ? poly[0] : poly;
                    roofBreaches.push({
                        id: `${areaSnapshot.id}-${floor.id}-roof-${zIdx}-${idx}`,
                        floorId: String(floor.id),
                        polygon: outer.map((pt) => [Number(pt[0]), Number(pt[1])]),
                        belowFloorId,
                    });
                });
            });
        }
    }
    return { floorSlabHits, roofBreaches };
}

function normalizeFloorSlabHits(raw, label) {
    if (!Array.isArray(raw)) return [];
    return raw.map((hit, index) => {
        const obj = asObject(hit, `${label}[${index}]`);
        return {
            id: asId(obj.id ?? `${obj.floorId}-${index}`, `${label}[${index}].id`),
            floorId: asId(obj.floorId, `${label}[${index}].floorId`),
            polygon: normalizePolygon(obj.polygon, `${label}[${index}].polygon`).map((p) => [p.x, p.y]),
            createsDropTo: asId(obj.createsDropTo, `${label}[${index}].createsDropTo`),
            ...(obj.slabFeatureId ? {slabFeatureId:asId(obj.slabFeatureId,`${label}[${index}].slabFeatureId`)} : {}),
            fallHeightMeters: Math.max(0, asFiniteNumber(obj.fallHeightMeters ?? 0, `${label}[${index}].fallHeightMeters`)),
        };
    });
}

function normalizeRoofBreaches(raw, label) {
    if (!Array.isArray(raw)) return [];
    return raw.map((hit, index) => {
        const obj = asObject(hit, `${label}[${index}]`);
        return {
            id: asId(obj.id ?? `${obj.floorId}-roof-${index}`, `${label}[${index}].id`),
            floorId: asId(obj.floorId, `${label}[${index}].floorId`),
            polygon: normalizePolygon(obj.polygon, `${label}[${index}].polygon`).map((p) => [p.x, p.y]),
            belowFloorId: asId(obj.belowFloorId, `${label}[${index}].belowFloorId`),
        };
    });
}

function canCreateGroundCrater(areaSnapshot, eventZRange, options = {}) {
    if (!areaSnapshot.craterEnabled) return false;
    const floors = Array.isArray(options?.floors) ? options.floors : [];
    if (floors.length > 1 && eventZRange) {
        const pId = primaryFloorId(options);
        const pFloor = floors.find((f) => f.id === pId);
        const pElev = Number.isFinite(Number(pFloor?.baseElevationMeters)) ? Number(pFloor.baseElevationMeters) : 0;
        return eventZRange[0] <= pElev + 0.25;
    }
    return true;
}

export function createDamagePreview(area, features, categories, options = {}) {
    const areaSnapshot = normalizeAttackArea(area);
    if (!Array.isArray(features)) throw validationError('features must be an array');
    const mode = normalizeDestructionMode(options.destructionMode ?? areaSnapshot.destructionMode);
    const maxMat = options.maxMaterialTier ?? areaSnapshot.maxMaterialTier ?? null;
    const damageType = normalizeCraterDamageType(options.damageType ?? areaSnapshot.damageType);
    const allowedCategories = categorySet(categories);
    if (mode === 'none') {
        return {
            areaId: areaSnapshot.id, areaSnapshot, categories: allowedCategories ? [...allowedCategories].sort() : null,
            signature: damagePreviewSignature(areaSnapshot, allowedCategories),
            objectIds: [], clipHits: [], featureIds: [], counts: {}, hits: [], craterPolygon: null,
            destructionMode: 'none', ...(damageType ? { damageType } : {}),
        };
    }
    if (areaSnapshot.destructionVersion === 2) {
        const plan = structurePlan(areaSnapshot, features, options, options.eventId || 'preview');
        const { lights, ...impact } = plan;
        return { ...impact, areaId: areaSnapshot.id, areaSnapshot, destructionMode: mode,
            signature: damagePreviewSignature(areaSnapshot, allowedCategories), hitLights: lights };
    }
    const hasMultiFloor = Array.isArray(options?.floors) && options.floors.length > 1;
    const eventZRange = resolveEventZRange(areaSnapshot, options);
    const eligibleFeatures = features.filter((feature) => {
        const destructible = (typeof feature?.capabilities?.destructible === 'boolean'
            ? feature.capabilities.destructible
            : (feature?.destructible?.enabled ?? feature?.destructible)) !== false
            && feature?.hitTest !== false;
        if (!destructible) return false;
        if (!canDamageMaterial(feature?.material, maxMat)) return false;
        if (hasMultiFloor && eventZRange) {
            const featureZRange = resolveFeatureZRange(feature, options);
            if (featureZRange && !zRangesOverlap(eventZRange, featureZRange)) return false;
        }
        return true;
    });
    // Severe-only ground features are always eligible when severe damage is
    // enabled, regardless of the selected category chips.
    const severeOnlyFeatures = areaSnapshot.severeDamage === true
        ? eligibleFeatures.filter((feature) => feature.severeOnly === true)
        : [];
    const normalFeatures = eligibleFeatures.filter((feature) => feature.severeOnly !== true);
    const polygon = attackAreaToPolygon(areaSnapshot);
    const geometryHits = [
        ...hitTestFeatures(polygon, normalFeatures, allowedCategories, options),
        ...(severeOnlyFeatures.length ? hitTestFeatures(polygon, severeOnlyFeatures, null, options) : []),
    ];
    const objectIds = [];
    const clipHits = [];
    const counts = {};
    const hits = [];
    const seen = new Set();

    for (const hit of geometryHits) {
        const feature = asObject(hit.feature, 'damage hit feature');
        const featureId = asId(hit.featureId ?? feature.id ?? feature.featureId, 'damage hit feature id');
        if (seen.has(featureId)) throw validationError(`duplicate feature id "${featureId}"`);
        seen.add(featureId);
        const category = asId(hit.category ?? feature.category ?? 'uncategorized', 'damage hit category');
        const policy = optionalString(
            hit.mode ?? feature.mode ?? feature.damageMode ?? feature.destructionMode ?? feature.damagePolicy,
            'object',
        ).toLowerCase();
        if (policy === 'none' || policy === 'indestructible') continue;
        const discreteStructure = category === 'building' || WALL_LIKE_CATEGORIES.has(category);
        const localized = !discreteStructure && (policy === 'clip' || policy === 'precise' || policy === 'exact'
            || category === 'terrain' || feature.severeOnly === true);
        const coverage = asFiniteNumber(hit.coverage ?? 0, `hit ${featureId} coverage`);
        if (localized || coverage + 1e-9 < WHOLE_OBJECT_COVERAGE) {
            clipHits.push({
                featureId,
                // Keeping the attack polygon, rather than a mutable SVG path, lets
                // the renderer recompute masks and unions after restore/undo.
                polygon: polygon.map((point) => coordinatePoint(point, 'attack polygon point')),
            });
        } else {
            objectIds.push(featureId);
        }
        counts[category] = (counts[category] ?? 0) + 1;
        hits.push({
            featureId,
            category,
            mode: policy,
            coverage,
            centerHit: hit.centerHit === true,
            intersectionArea: asFiniteNumber(hit.intersectionArea ?? 0, `hit ${featureId} intersectionArea`),
        });
    }

    const { floorSlabHits, roofBreaches } = mode === 'to_rubble'
        ? { floorSlabHits: [], roofBreaches: [] }
        : computeVerticalBreaches(areaSnapshot, polygon, eventZRange, options);
    const craterPolygon = mode !== 'to_rubble' && canCreateGroundCrater(
        mode === 'obliterate' ? { ...areaSnapshot, craterEnabled: true } : areaSnapshot, eventZRange, options)
        ? polygon.map((point) => coordinatePoint(point, 'crater polygon point'))
        : null;

    objectIds.sort();
    clipHits.sort((left, right) => left.featureId.localeCompare(right.featureId));
    const featureIds = [...objectIds, ...clipHits.map((hit) => hit.featureId)].sort();
    return {
        areaId: areaSnapshot.id,
        areaSnapshot,
        categories: allowedCategories ? [...allowedCategories].sort() : null,
        signature: damagePreviewSignature(areaSnapshot, allowedCategories),
        objectIds,
        clipHits,
        featureIds,
        counts,
        hits,
        craterPolygon,
        ...(mode !== 'progressive' ? { destructionMode: mode } : {}),
        ...(damageType ? { damageType } : {}),
        ...(maxMat !== null ? { maxMaterialTier: maxMat } : {}),
        ...(areaSnapshot.sourceFloorId ? { sourceFloorId: areaSnapshot.sourceFloorId } : {}),
        ...(eventZRange ? { zRange: eventZRange } : {}),
        ...(floorSlabHits.length ? { floorSlabHits } : {}),
        ...(roofBreaches.length ? { roofBreaches } : {}),
    };
}

function normalizePolygon(raw, label) {
    assertArrayLimit(raw, MAX_POLYGON_POINTS + 1, label);
    const polygon = coordinateRing(raw, label);
    if (polygon.length < 3) throw validationError(`${label} must contain at least three points`);
    return polygon;
}

function normalizeClipHits(raw, label, knownFeatureIds = null) {
    assertArrayLimit(raw, MAX_REFERENCES, label);
    const seen = new Set();
    const result = [];
    for (let index = 0; index < raw.length; index += 1) {
        const hit = asObject(raw[index], `${label}[${index}]`);
        const featureId = asId(hit.featureId ?? hit.id, `${label}[${index}].featureId`);
        if (knownFeatureIds?.size && !knownFeatureIds.has(featureId)) {
            throw validationError(`${label}[${index}] references unknown feature "${featureId}"`);
        }
        if (seen.has(featureId)) throw validationError(`${label} repeats feature "${featureId}"`);
        seen.add(featureId);
        result.push({
            featureId,
            polygon: normalizePolygon(hit.polygon ?? hit.geometry, `${label}[${index}].polygon`),
        });
    }
    return result;
}

function nextEventId(events) {
    const used = new Set(events.map((event) => event.id));
    let sequence = events.length + 1;
    let id = `scene-${String(sequence).padStart(6, '0')}`;
    while (used.has(id)) {
        sequence += 1;
        id = `scene-${String(sequence).padStart(6, '0')}`;
    }
    return id;
}

function stateEvents(state) {
    const value = asObject(state, 'state');
    if (!Array.isArray(value.sceneEvents)) throw validationError('state.sceneEvents must be an array');
    return value.sceneEvents;
}

function appendEvent(state, event) {
    const events = stateEvents(state);
    return {
        ...state,
        sceneEvents: [...events, deepFreeze(event)],
    };
}

function sceneLightsForHistory(state) {
    const world = state.preferences?.worldV2;
    const scene = world?.scenes?.find(entry => entry.id === world.activeSceneId);
    return scene?.lights ?? state.lights ?? [];
}

// World operations commit only the history. Standalone scenes also keep a
// materialized light list, so both paths need the same previous-state records.
function appendDamageEvent(state, event, hitLights) {
    if (!hitLights.length) return appendEvent(state, event);
    const destroyedLightIds = hitLights.map(light => String(light.id)).sort();
    const lightStateSnapshots = hitLights.map(light => ({ id: String(light.id), previousState: light.state || 'lit' }));
    const next = appendEvent(state, { ...event, destroyedLightIds, lightStateSnapshots });
    if (!Array.isArray(state.lights)) return next;
    const hitSet = new Set(destroyedLightIds);
    return {
        ...next,
        lights: state.lights.map(light => hitSet.has(String(light?.id)) ? { ...light, state: 'destroyed' } : light),
    };
}

/**
 * Append a damage event and return a new state. Both call orders are accepted:
 *   commitDamageEvent(state, area, preview)       (public specification)
 *   commitDamageEvent(state, preview, area?)      (UI convenience)
 */
export function commitDamageEvent(state, areaOrPreview, previewOrArea) {
    const events = stateEvents(state);
    const secondLooksLikePreview = isPlainObject(areaOrPreview)
        && (Array.isArray(areaOrPreview.objectIds) || Array.isArray(areaOrPreview.clipHits));
    const preview = secondLooksLikePreview ? areaOrPreview : previewOrArea;
    const area = secondLooksLikePreview
        ? (previewOrArea ?? areaOrPreview.areaSnapshot)
        : areaOrPreview;
    const value = asObject(preview, 'preview');
    if (!area) throw validationError('an attack area is required to commit damage');
    const hasLiveArea = !secondLooksLikePreview || previewOrArea !== undefined;
    const currentCategories = hasLiveArea
        ? (area.destructionTargets
            ?? area.targetCategories
            ?? area.categories
            ?? value.categories)
        : value.categories;
    const expectedSignature = damagePreviewSignature(area, currentCategories);
    if (value.signature !== expectedSignature) {
        throw validationError('damage preview is stale; preview the current area again');
    }
    const objectIds = uniqueIds(value.objectIds ?? [], 'preview.objectIds');
    const clipHits = normalizeClipHits(value.clipHits ?? [], 'preview.clipHits');
    const overlap = new Set(objectIds);
    for (const hit of clipHits) {
        if (overlap.has(hit.featureId)) {
            throw validationError(`preview contains both object and clip damage for "${hit.featureId}"`);
        }
    }
    const craterPolygon = value.craterPolygon
        ? normalizePolygon(value.craterPolygon, 'preview.craterPolygon')
        : null;
    const floorSlabHits = normalizeFloorSlabHits(value.floorSlabHits, 'preview.floorSlabHits');
    const roofBreaches = normalizeRoofBreaches(value.roofBreaches, 'preview.roofBreaches');
    if (objectIds.length === 0 && clipHits.length === 0 && !craterPolygon && floorSlabHits.length === 0 && roofBreaches.length === 0) return state;
    const rawTier = typeof area.destructionTier === 'string' && DESTRUCTION_TIER_SET.has(area.destructionTier)
        ? area.destructionTier
        : null;
    const damageType = normalizeCraterDamageType(value.damageType ?? area.damageType);
    const dMode = normalizeDestructionMode(value.destructionMode ?? area.destructionMode);
    const sourceFloorId = optionalString(value.sourceFloorId ?? area.sourceFloorId ?? area.floorId, '');
    const zRange = normalizeZRange(value.zRange ?? area.zRange);
    const event = {
        id: nextEventId(events),
        type: 'damage',
        createdAt: createdAtNow(),
        areaSnapshot: snapshotAttackArea(area),
        objectIds,
        clipHits,
        ...(craterPolygon ? { craterPolygon } : {}),
        ...(rawTier ? { destructionTier: rawTier } : {}),
        ...(dMode !== 'progressive' ? { destructionMode: dMode } : {}),
        ...(damageType ? { damageType } : {}),
        ...(sourceFloorId ? { sourceFloorId } : {}),
        ...(zRange ? { zRange } : {}),
        ...(floorSlabHits.length ? { floorSlabHits } : {}),
        ...(roofBreaches.length ? { roofBreaches } : {}),
    };
    const lights = resolveEffectiveSceneLights({ lights: sceneLightsForHistory(state) }, events);
    const fixtures = [...objectIds, ...clipHits.map(hit => hit.featureId)];
    return appendDamageEvent(state, event, findLightsAttachedToFeatures(lights, fixtures));
}

function pointInsideAnyPolygon(point, polygons = []) {
    return polygons.some((poly) => {
        try {
            const multi = poly?.polygon ?? poly;
            if (!multi) return false;
            const b = polygonBounds(multi);
            if (!b || point.x < b.minX || point.x > b.maxX || point.y < b.minY || point.y > b.maxY) return false;
            return intersectionArea([
                [point.x - 0.1, point.y - 0.1],
                [point.x + 0.1, point.y - 0.1],
                [point.x + 0.1, point.y + 0.1],
                [point.x - 0.1, point.y + 0.1],
            ], multi) > 0;
        } catch { return false; }
    });
}

/**
 * 执行严格递进的 5 层破坏事件：
 * - L4 普通实体：第 1 击 L4->L3（废墟），第 2 击 L3->L1（轻破坏），第 3 击 L1->L0（深坑），再击持续加深 -5ft
 * - 桥梁（bridgeOverWater: true）：第 1 击 L4->L2（露出水面，不生成废墟或陆地坑）
 * - 空地 L2：第 1 击 L2->L1，第 2 击 L1->L0，再击加深 -5ft
 * - 水体（isWater: true / liquidBodies）：在 L2 拦截跳过陆地破坏
 */
export function commitProgressiveDamageEvent(state, area, features = [], categories = null, options = {}) {
    const events = stateEvents(state);
    const liquidBodies = Array.isArray(options.liquidBodies) ? options.liquidBodies : [];
    const areaSnapshot = normalizeAttackArea(area);
    const mode = normalizeDestructionMode(options.destructionMode ?? areaSnapshot.destructionMode);
    const maxMat = options.maxMaterialTier ?? areaSnapshot.maxMaterialTier ?? null;
    const damageType = normalizeCraterDamageType(options.damageType ?? areaSnapshot.damageType);
    if (mode === 'none') {
        return { state, transition: { nextTier: 'L2', skipped: true, reason: 'mode_none', destructionMode: 'none' } };
    }
    const attackPoly = attackAreaToPolygon(areaSnapshot).map((pt) => coordinatePoint(pt, 'attack polygon point'));
    if (areaSnapshot.destructionVersion === 2) {
        const id = nextEventId(events);
        const preview = createDamagePreview({ ...areaSnapshot, destructionMode: mode }, features, categories,
            { ...options, destructionMode: mode, eventId: id });
        const { tier, objectIds, clipHits, layerOps, floorSlabHits, roofBreaches, shapeIds, craterPolygon, hitLights } = preview;
        if (!craterPolygon && !objectIds.length && !clipHits.length && !floorSlabHits.length && !shapeIds.length && !hitLights.length)
            return { state, preview, transition: { skipped: true, reason: 'no_effect' } };
        const next = appendDamageEvent(state, {
            id, type: 'damage', createdAt: createdAtNow(), areaSnapshot: snapshotAttackArea(preview.areaSnapshot),
            destructionTier: tier, objectIds, clipHits, layerOps,
            ...(mode !== 'progressive' ? { destructionMode: mode } : {}),
            ...(damageType ? { damageType } : {}),
            ...(areaSnapshot.sourceFloorId ? { sourceFloorId: areaSnapshot.sourceFloorId } : {}),
            ...(shapeIds.length ? { shapeIds } : {}),
            ...(craterPolygon ? { craterPolygon } : {}),
            ...(floorSlabHits.length ? { floorSlabHits } : {}),
            ...(roofBreaches.length ? { roofBreaches } : {}),
        }, hitLights);
        return { state: next, preview, event: next.sceneEvents.at(-1), transition: { nextTier: tier } };
    }
    const preview = createDamagePreview(areaSnapshot, features, categories, { ...options, destructionMode: mode, maxMaterialTier: maxMat, damageType });
    const canCraterGround = canCreateGroundCrater({ ...areaSnapshot, craterEnabled: true }, preview.zRange || null, options);
    const currentScene = deriveSceneState(events);
    const featureById = new Map((features || []).map((f) => [String(f.id), f]));
    const center = areaSnapshot.origin;

    const hitFeatureIds = [...preview.featureIds];
    const layerOps = [];
    const objectIds = [];
    const clipHits = [];
    let craterPolygon = null;
    let chosenTier = null;

    if (hitFeatureIds.length > 0) {
        const hitFeatures = hitFeatureIds.map((id) => featureById.get(id)).filter(Boolean);
        const allWater = hitFeatures.length > 0 && hitFeatures.every((f) => f.isWater === true && f.bridgeOverWater !== true);
        if (allWater) return { state, preview, transition: { nextTier: 'L2', skipped: true, reason: 'water_immune' } };
        for (const feature of hitFeatures) {
            const fid = String(feature.id);
            if (feature.isWater === true && feature.bridgeOverWater !== true) {
                layerOps.push({ featureId: fid, fromTier: 'L2', toTier: 'L2', skipped: true, reason: 'water_immune' });
                continue;
            }
            let curState = currentScene.featureLayers?.[fid] || 'L4';
            // A partial hit does not consume the next damage step for the
            // whole wall. A fresh section must still be able to breach.
            if (curState !== 'L4' && !currentScene.destroyedObjectIds.includes(fid)) {
                let fresh = polygonIntersection(featureToPolygon(feature), attackPoly);
                for (const cut of currentScene.clipHits) {
                    if (!fresh.length) break;
                    if (cut.featureId === fid) fresh = polygonDifference(fresh, cut.polygon);
                }
                if (fresh.length && polygonArea(fresh) > 1e-6) curState = 'L4';
            }
            const transition = computeDestructionTransition({
                currentTier: curState,
                hasEntity: true,
                isWater: false,
                bridgeOverWater: feature.bridgeOverWater === true,
                destructionMode: mode,
                material: feature.material,
                maxMaterialTier: maxMat,
            });
            layerOps.push({
                featureId: fid,
                fromTier: curState,
                toTier: transition.nextTier,
                ...(transition.skipped ? { skipped: true, reason: transition.reason } : {}),
                ...(transition.exposesWater ? { exposesWater: true } : {}),
                ...(transition.createsRubble ? { createsRubble: true, terrainTag: 'rubble' } : {}),
                ...(transition.deepensCrater ? { deepensCrater: true } : {}),
            });
            if (transition.skipped) continue;
            if (transition.nextTier === 'L3' || transition.exposesWater) {
                if (preview.objectIds.includes(fid)) objectIds.push(fid);
                else clipHits.push({ featureId: fid, polygon: attackPoly });
            } else if (transition.nextTier === 'L1') {
                chosenTier = chosenTier === 'L0' ? 'L0' : 'L1';
                if (canCraterGround && !craterPolygon) craterPolygon = attackPoly;
            } else if (transition.nextTier === 'L0') {
                if (mode === 'obliterate') {
                    if (preview.objectIds.includes(fid)) objectIds.push(fid);
                    else clipHits.push({ featureId: fid, polygon: attackPoly });
                }
                chosenTier = 'L0';
                if (canCraterGround) craterPolygon = attackPoly;
            }
        }
    } else if (mode !== 'to_rubble') {
        const hitWater = pointInsideAnyPolygon(center, liquidBodies.map((b) => b.polygon));
        if (hitWater) return { state, preview, transition: { nextTier: 'L2', skipped: true, reason: 'water_immune' } };
        if (canCraterGround) {
            // 空地递进：查当前重叠区最高已破坏层级（L0 优先 > L1 > L2）
            const inL0 = pointInsideAnyPolygon(center, currentScene.l0DepthBands || []);
            const inL1 = pointInsideAnyPolygon(center, currentScene.l1Regions || []);
            const curTier = inL0 ? 'L0' : inL1 ? 'L1' : 'L2';
            const transition = computeDestructionTransition({ currentTier: curTier, hasEntity: false, isWater: false, destructionMode: mode });
            chosenTier = transition.nextTier;
            craterPolygon = attackPoly;
            layerOps.push({ featureId: null, fromTier: curTier, toTier: transition.nextTier, ...(transition.deepensCrater ? { deepensCrater: true } : {}) });
        }
    }

    const floorSlabHits = mode === 'to_rubble' ? [] : (preview.floorSlabHits || []);
    const roofBreaches = mode === 'to_rubble' ? [] : (preview.roofBreaches || []);
    const candidateLights = Array.isArray(options.lights)
      ? options.lights
      : (Array.isArray(options.sceneLights) ? options.sceneLights : sceneLightsForHistory(state));
    const polyHitLights = candidateLights.length > 0
      ? hitTestLightsInPolygon(candidateLights, attackPoly, {
          sourceFloorId: areaSnapshot.sourceFloorId || null,
          zRange: preview.zRange || null,
          mapPackage: options.floors ? { floors: options.floors } : options.mapPackage || null,
        })
      : [];
    const damagedFixtureIds = new Set([
      ...objectIds.map((id) => String(id)),
      ...clipHits.map((hit) => String(hit?.featureId || '')).filter(Boolean),
    ]);
    const attachedHitLights = candidateLights.length > 0 && damagedFixtureIds.size > 0
      ? findLightsAttachedToFeatures(candidateLights, damagedFixtureIds)
      : [];
    const hitLightsById = new Map();
    for (const light of [...polyHitLights, ...attachedHitLights]) {
      if (light?.id != null) hitLightsById.set(String(light.id), light);
    }
    const hitLights = [...hitLightsById.values()];
    if (!objectIds.length && !clipHits.length && !craterPolygon && !floorSlabHits.length && !roofBreaches.length
      && !hitLights.length && !layerOps.some((op) => !op.skipped)) {
        return { state, preview, transition: { nextTier: 'L2', skipped: true, reason: mode === 'to_rubble' ? 'stops_at_rubble' : 'no_effect' } };
    }
    const event = {
        id: nextEventId(events),
        type: 'damage',
        createdAt: createdAtNow(),
        areaSnapshot: snapshotAttackArea(areaSnapshot),
        objectIds: [...new Set(objectIds)].sort(),
        clipHits,
        ...(craterPolygon ? { craterPolygon } : {}),
        ...(chosenTier ? { destructionTier: chosenTier } : {}),
        ...(mode !== 'progressive' ? { destructionMode: mode } : {}),
        ...(damageType ? { damageType } : {}),
        ...(maxMat !== null ? { maxMaterialTier: maxMat } : {}),
        ...(areaSnapshot.sourceFloorId ? { sourceFloorId: areaSnapshot.sourceFloorId } : {}),
        ...(preview.zRange ? { zRange: preview.zRange } : {}),
        ...(floorSlabHits.length ? { floorSlabHits } : {}),
        ...(roofBreaches.length ? { roofBreaches } : {}),
        progressive: true,
        layerOps,
    };
    const nextState = appendDamageEvent(state, event, hitLights);
    const committed = nextState.sceneEvents.at(-1);
    return {
        state: nextState,
        preview,
        event: committed,
        destroyedLightIds: committed.destroyedLightIds || [],
        lightStateSnapshots: committed.lightStateSnapshots || [],
        transition: layerOps[0] || { nextTier: chosenTier || 'L3', skipped: false },
    };
}

export function commitRestoreEvent(state, featureIds) {
    const events = stateEvents(state);
    const requested = uniqueIds(featureIds, 'featureIds');
    const derived = deriveSceneState(events);
    const currentlyDamaged = new Set(derived.damagedFeatureIds);
    const effective = requested.filter((featureId) => currentlyDamaged.has(featureId)).sort();
    if (effective.length === 0) return state;
    const lightIds = sceneLightsForHistory(state).filter(light => effective.includes(light.attachedFeatureId)
        && derived.destroyedLightIds.includes(light.id)).map(light => light.id);
    return appendEvent(restoreLightSnapshots(state, events, lightIds), {
        id: nextEventId(events),
        type: 'restore',
        ...(lightIds.length ? { lightIds } : {}),
        createdAt: createdAtNow(),
        featureIds: effective,
    });
}

function restoreLightSnapshots(state, events, ids) {
    if (!ids?.length || !Array.isArray(state.lights)) return state;
    const previous = new Map();
    for (const event of events) {
        for (const snapshot of event.lightStateSnapshots || []) previous.set(snapshot.id, snapshot.previousState);
    }
    return { ...state, lights: state.lights.map(light => light.state === 'destroyed' &&
        ids.includes(light.id) && previous.has(light.id) ? { ...light, state: previous.get(light.id) } : light) };
}

export function commitResetSceneEvent(state) {
    const events = stateEvents(state);
    if (events.length === 0) return state;
    return {
        ...restoreLightSnapshots(state, events, deriveSceneState(events).destroyedLightIds),
        // Reset is a destructive format of scene history, not an undoable
        // action. No reset record is retained in the save.
        sceneEvents: [],
    };
}

function eventIdAndType(event, index) {
    const value = asObject(event, `sceneEvents[${index}]`);
    return {
        value,
        id: asId(value.id ?? value.eventId, `sceneEvents[${index}].id`),
        type: optionalString(value.type, '').toLowerCase(),
    };
}

// The host has already clipped these per-object replacements. Never intersect a
// historical blast with today's map. Only the records named here are replaced.
function trimGroundRegions(source,tier,patch,id,cuts) {
    const changes=patch.trimGround.filter(t=>t.tier===tier);
    if (!changes.length) return;
    const prior=[...source.values()].sort((a,b)=>a.eventId.localeCompare(b.eventId));
    const edits=new Map();
    for(const change of changes){
        const row=prior[change.index];
        if (!row || row.eventId!==change.eventId) throw validationError('地表记录顺序已变化');
        edits.set(row,change.rings);
    }
    // Keep any wall/shape cuts made by the older blast independent of its
    // ground. Physical surface masks correspond to the source rows in order.
    const masks=new Map();
    for(const c of cuts)if(c.tier===tier) {
        if(!masks.has(c.eventId))masks.set(c.eventId,[]);
        masks.get(c.eventId).push(c);
    }
    const original=[...source];
    source.clear();
    let n=0;
    for(const [key,row] of original){
        const candidates=masks.get(row.eventId);
        const mask=candidates?.length===1?candidates[0]:candidates?.find(c=>c.polygon===row.polygon);
        if(!edits.has(row)){source.set(key,row);continue}
        if(mask)mask.tier='mask';
        for(const polygon of edits.get(row)){
            source.set(id+'-outside-'+n++,{...row,polygon});
            if(mask)cuts.push({...mask,tier,polygon,featureIds:[],shapeIds:[]});
        }
    }
}

function applyPrecision(patch, id, stores) {
    const { objectSources, clipSources, structuralCuts, slabHitSources, roofBreachSources,
        craterSources, l1Sources, featureLayers, marks } = stores;
    if (patch.version !== 1) throw validationError('不支持的环境记录版本');
    const items = patch.items || [];
    const ids = new Set(items.filter(o => !o.shape).map(o => o.id));
    const shapes = new Set(items.flatMap(o => o.shapeIds || []));
    for (const cut of structuralCuts) {
        cut.featureIds = cut.featureIds.filter(key => !ids.has(key));
        cut.shapeIds = cut.shapeIds.filter(key => !shapes.has(key));
        if (patch.ground && !patch.trimGround && ['L0','L1'].includes(cut.tier)) cut.tier = 'mask';
    }
    for (const item of items) {
        const { id:featureId, floorId, rings, shapeIds = [] } = item;
        if (!item.shape) {
            objectSources.delete(featureId);
            clipSources.delete(featureId);
            marks.delete(featureId);
            delete featureLayers[featureId];
            if (item.whole) objectSources.set(featureId,new Set([id]));
            else if (rings.length) clipSources.set(featureId,rings.map(polygon=>({polygon,featureId,eventId:id})));
            if (item.marks?.length) marks.set(featureId,item.marks);
            if (rings.length) featureLayers[featureId] = item.tier || 'L4';
        }
        for (const polygon of rings) structuralCuts.push({tier:'L4',floorId,polygon,shapeIds,
            featureIds:item.shape ? [] : [featureId], eventId:id, precise:true});
    }
    for (const level of patch.levels || []) {
        const target = level.roof ? roofBreachSources : slabHitSources;
        if(level.trim){
            for(const [i,part] of level.trim.entries()){
                const original=target.get(part.id);
                if(original?.floorId!==level.floorId)throw validationError('楼板记录已变化');
                target.delete(part.id);
                for(const [n,polygon] of part.rings.entries()){
                    const key=id+'-remaining-'+level.floorId+'-'+i+'-'+n;
                    target.set(key,{...original,id:key,polygon});
                }
            }
        }else{
            for(const [k,h] of target) if (h.floorId===level.floorId) target.delete(k);
        }
        for (const [i,h] of level.parts.entries()) {
            const key = id+'-'+level.floorId+'-'+i;
            target.set(key,{...h,id:key,eventId:id,floorId:level.floorId,physical:true});
        }
    }
    if (patch.ground) {
        if(patch.trimGround){
            trimGroundRegions(craterSources,'L0',patch,id,structuralCuts);
            trimGroundRegions(l1Sources,'L1',patch,id,structuralCuts);
        }else{
            craterSources.clear();
            l1Sources.clear();
        }
        for (const [i,entry] of patch.ground.entries()) {
            const {tier,polygon} = entry;
            const source = tier === 'L0' ? craterSources : l1Sources;
            source.set(id+'-'+i,{...entry,eventId:id,deepenMeters:0});
            structuralCuts.push({tier,polygon,eventId:id,shapeIds:[],featureIds:[],precise:true});
        }
    }
}

export function deriveSceneState(events) {
    if (!Array.isArray(events)) throw validationError('events must be an array');
    const seen = new Map();
    const undoneEventIds = new Set();

    events.forEach((event, index) => {
        const { value, id, type } = eventIdAndType(event, index);
        if (seen.has(id)) throw validationError(`duplicate scene event id "${id}"`);
        if (type === 'undo') {
            const targetEventId = asId(value.targetEventId, `sceneEvents[${index}].targetEventId`);
            const target = seen.get(targetEventId);
            if (!target || !ACTION_EVENT_TYPES.has(target.type)) {
                throw validationError(`sceneEvents[${index}] has an invalid undo target`);
            }
            if (undoneEventIds.has(targetEventId)) {
                throw validationError(`sceneEvents[${index}] repeats an undo target`);
            }
            undoneEventIds.add(targetEventId);
        } else if (!ACTION_EVENT_TYPES.has(type)) {
            throw validationError(`sceneEvents[${index}].type is unsupported`);
        }
        seen.set(id, { type, value });
    });

    const objectSources = new Map();
    const clipSources = new Map();
    const craterSources = new Map();
    const l1Sources = new Map();
    const structuralCuts = [];
    const marks = new Map();
    const slabHitSources = new Map();
    const roofBreachSources = new Map();
    const destroyedLightSources = new Map();
    const featureLayers = {};
    const activeSceneEventIds = [];

    for (let index = 0; index < events.length; index += 1) {
        const { value, id, type } = eventIdAndType(events[index], index);
        if (type === 'undo' || undoneEventIds.has(id)) continue;
        activeSceneEventIds.push(id);
        if (type === 'reset') {
            objectSources.clear();
            clipSources.clear();
            craterSources.clear();
            l1Sources.clear();
            structuralCuts.length = 0;
            marks.clear();
            slabHitSources.clear();
            roofBreachSources.clear();
            destroyedLightSources.clear();
            for (const key of Object.keys(featureLayers)) delete featureLayers[key];
            continue;
        }
        if (value.precision) applyPrecision(value.precision,id,{ objectSources,clipSources,structuralCuts,slabHitSources,
            roofBreachSources,craterSources,l1Sources,featureLayers,marks });
        if (type === 'restore') {
            for (const featureId of uniqueIds(value.featureIds ?? [], `sceneEvents[${index}].featureIds`)) {
                objectSources.delete(featureId);
                clipSources.delete(featureId);
                marks.delete(featureId);
                delete featureLayers[featureId];
                for (const cut of structuralCuts) cut.featureIds = cut.featureIds.filter(id => id !== featureId);
                for (const [id,hit] of slabHitSources) if (hit.slabFeatureId===featureId) slabHitSources.delete(id);
            }
            if (Array.isArray(value.lightIds)) {
                for (const lightId of value.lightIds) destroyedLightSources.delete(String(lightId));
            }
            if (value.precision && Array.isArray(value.destroyedLightIds)) {
                for (const lightId of value.destroyedLightIds) destroyedLightSources.set(String(lightId),new Set([id]));
            }
            continue;
        }

        for (const featureId of uniqueIds(value.objectIds ?? [], `sceneEvents[${index}].objectIds`)) {
            if (!objectSources.has(featureId)) objectSources.set(featureId, new Set());
            objectSources.get(featureId).add(id);
        }
        const hits = normalizeClipHits(value.clipHits ?? [], `sceneEvents[${index}].clipHits`);
        for (const hit of hits) {
            if (!clipSources.has(hit.featureId)) clipSources.set(hit.featureId, []);
            clipSources.get(hit.featureId).push({
                eventId: id,
                featureId: hit.featureId,
                polygon: hit.polygon,
            });
        }
        const eventDmgType = normalizeCraterDamageType(value.damageType ?? value.areaSnapshot?.damageType);
        if (Array.isArray(value.floorSlabHits)) {
            for (const hit of normalizeFloorSlabHits(value.floorSlabHits, `sceneEvents[${index}].floorSlabHits`)) {
                slabHitSources.set(hit.id, { ...hit, eventId: id, ...(value.areaSnapshot?.destructionVersion === 2 ? { physical: true } : {}), ...(eventDmgType ? { damageType: eventDmgType } : {}) });
            }
        }
        if (Array.isArray(value.roofBreaches)) {
            for (const hit of normalizeRoofBreaches(value.roofBreaches, `sceneEvents[${index}].roofBreaches`)) {
                roofBreachSources.set(hit.id, { ...hit, eventId: id, ...(eventDmgType ? { damageType: eventDmgType } : {}) });
            }
        }
        if (Array.isArray(value.destroyedLightIds)) {
            for (const lightId of value.destroyedLightIds) {
                const key = String(lightId);
                if (!destroyedLightSources.has(key)) destroyedLightSources.set(key, new Set());
                destroyedLightSources.get(key).add(id);
            }
        }
        if (Array.isArray(value.layerOps)) {
            for (const op of value.layerOps) {
                if (op?.featureId && !op.skipped && DESTRUCTION_TIER_SET.has(op.toTier)) {
                    featureLayers[String(op.featureId)] = op.toTier;
                }
            }
        }
        const eventTier = typeof value.destructionTier === 'string' && DESTRUCTION_TIER_SET.has(value.destructionTier)
            ? value.destructionTier
            : null;
        const physical = value.areaSnapshot?.destructionVersion === 2;
        if (physical) {
            const shapeIds = uniqueIds(value.shapeIds || [], 'shapeIds');
            const featureIds = [...new Set([...(value.objectIds || []), ...hits.map(h => h.featureId)])];
            if (value.craterPolygon) structuralCuts.push({ tier: eventTier, polygon: value.craterPolygon, shapeIds, featureIds, eventId: id });
            else for (const h of value.floorSlabHits || []) {
                structuralCuts.push({ tier: 'L4', floorId: h.floorId, polygon: h.polygon, shapeIds, featureIds, eventId: id });
            }
        }
        if (value.craterPolygon) {
            const poly = normalizePolygon(value.craterPolygon, `sceneEvents[${index}].craterPolygon`);
            const dmgMeta = eventDmgType ? { damageType: eventDmgType } : {};
            if (eventTier === 'L1') {
                l1Sources.set(id, { eventId: id, polygon: poly, tier: 'L1', ...dmgMeta });
            } else {
                craterSources.set(id, { eventId: id, polygon: poly, ...(eventTier ? { tier: eventTier } : {}), ...dmgMeta,
                    ...(physical ? { deepenMeters: value.areaSnapshot.deepenMeters ?? 0, pitDepthMeters: value.areaSnapshot.pitDepthMeters ?? 0 } : {}) });
            }
        }
    }

    const destroyedObjectIds = [...objectSources.keys()].sort();
    const clipHits = [...clipSources.values()]
        .flat()
        .sort((left, right) => left.featureId.localeCompare(right.featureId)
            || left.eventId.localeCompare(right.eventId));
    const damagedFeatureIds = [...new Set([
        ...destroyedObjectIds,
        ...clipHits.map((hit) => hit.featureId),
        ...marks.keys(),
    ])].sort();
    const craterRegions = [...craterSources.values()].sort((left, right) => left.eventId.localeCompare(right.eventId));
    const l1Regions = [...l1Sources.values()].sort((left, right) => left.eventId.localeCompare(right.eventId));
    const l0DepthBands = replayDepthBands([...craterSources.values()]);
    const floorSlabHits = [...slabHitSources.values()].sort((left, right) => left.floorId.localeCompare(right.floorId)
        || left.eventId.localeCompare(right.eventId)
        || left.id.localeCompare(right.id));
    const roofBreaches = [...roofBreachSources.values()].sort((left, right) => left.floorId.localeCompare(right.floorId)
        || left.eventId.localeCompare(right.eventId)
        || left.id.localeCompare(right.id));

    return {
        destroyedObjectIds,
        ...(structuralCuts.length ? { structuralCuts: structuralCuts.filter(c=>!c.precise || c.tier!=='mask' && (c.tier!=='L4' || c.featureIds.length || c.shapeIds.length)) } : {}),
        ...(marks.size ? { surfaceMarks:Object.fromEntries(marks) } : {}),
        destroyedLightIds: [...destroyedLightSources.keys()].sort(),
        clipHits,
        damagedFeatureIds,
        craterRegions,
        l1Regions,
        l0DepthBands,
        floorSlabHits,
        roofBreaches,
        featureLayers,
        activeSceneEventIds,
        undoneEventIds: [...undoneEventIds].sort(),
    };
}

function tuple(point) {
    return Array.isArray(point) ? [Number(point[0]), Number(point[1])] : [Number(point.x), Number(point.y)];
}

function closestPointOnSegment(point, start, end) {
    const [px, py] = point;
    const [ax, ay] = start;
    const [bx, by] = end;
    const dx = bx - ax;
    const dy = by - ay;
    const scale = dx * dx + dy * dy;
    const t = scale <= 1e-9 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / scale));
    return [ax + dx * t, ay + dy * t];
}

// Repeated flood events usually keep the same river and crater boundaries.
// Cache geometry only, and retest blockers on every event (including Undo).
const recentConnections = new Map();
function polygonConnectionCandidates(left, right, maximumDistance) {
    const key = JSON.stringify([left.map(tuple), right.map(tuple), maximumDistance]);
    const previous = recentConnections.get(key);
    if (previous) return previous;
    const result = computeConnections(left, right, maximumDistance);
    if (recentConnections.size >= 128) recentConnections.delete(recentConnections.keys().next().value);
    if (key.length < 16384) recentConnections.set(key, result);
    return result;
}

function computeConnections(left, right, maximumDistance) {
    const a = left.map(tuple);
    const b = right.map(tuple);
    const candidates = [];
    const add = (from, to) => {
        const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
        if (distance <= maximumDistance + 1e-9) candidates.push({ from, to, distance });
    };
    for (let ai = 0; ai < a.length; ai += 1) {
        const aStart = a[ai];
        const aEnd = a[(ai + 1) % a.length];
        for (let bi = 0; bi < b.length; bi += 1) {
            const bStart = b[bi];
            const bEnd = b[(bi + 1) % b.length];
            add(aStart, closestPointOnSegment(aStart, bStart, bEnd));
            add(aEnd, closestPointOnSegment(aEnd, bStart, bEnd));
            const onAStart = closestPointOnSegment(bStart, aStart, aEnd);
            const onAEnd = closestPointOnSegment(bEnd, aStart, aEnd);
            add(onAStart, bStart);
            add(onAEnd, bEnd);
            // Sample intermediate points along the segment so a breach opened mid-wall is always found.
            for (const frac of [0.25, 0.5, 0.75]) {
                const pa = [aStart[0] + (aEnd[0] - aStart[0]) * frac, aStart[1] + (aEnd[1] - aStart[1]) * frac];
                add(pa, closestPointOnSegment(pa, bStart, bEnd));
                const pb = [bStart[0] + (bEnd[0] - bStart[0]) * frac, bStart[1] + (bEnd[1] - bStart[1]) * frac];
                add(closestPointOnSegment(pb, aStart, aEnd), pb);
            }
        }
    }
    return candidates
        .sort((leftCandidate, rightCandidate) => leftCandidate.distance - rightCandidate.distance)
        .filter((candidate, index, all) => index === 0
            || Math.hypot(candidate.from[0] - all[index - 1].from[0], candidate.from[1] - all[index - 1].from[1]) > 0.5
            || Math.hypot(candidate.to[0] - all[index - 1].to[0], candidate.to[1] - all[index - 1].to[1]) > 0.5)
        .slice(0, 64);
}

function connectorPolygon(start, end, width) {
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    if (length <= 1e-6) return null;
    const nx = -(dy / length) * width / 2;
    const ny = (dx / length) * width / 2;
    return [
        [start[0] + nx, start[1] + ny],
        [end[0] + nx, end[1] + ny],
        [end[0] - nx, end[1] - ny],
        [start[0] - nx, start[1] - ny],
    ];
}

function blockerPolygons(scene, features, breaches) {
    const destroyed = new Set(scene.destroyedObjectIds || []);
    const clipByFeature = new Map();
    for (const hit of scene.clipHits || []) {
        if (!hit?.featureId || !hit?.polygon) continue;
        if (!clipByFeature.has(hit.featureId)) clipByFeature.set(hit.featureId, []);
        clipByFeature.get(hit.featureId).push(hit.polygon);
    }
    const result = [];
    for (const feature of (features || [])) {
        if (!['building', 'wall', 'gate', 'pass-wall'].includes(feature.category)) continue;
        let poly;
        try { poly = featureToPolygon(feature); } catch { continue; }
        const cuts = clipByFeature.get(feature.id);
        if ((cuts?.length || destroyed.has(feature.id)) && feature.category === 'wall') breaches.push(poly);
        if (destroyed.has(feature.id)) continue;
        if (!cuts?.length) {
            result.push(poly);
            continue;
        }
        let remainders = [poly];
        for (const cut of cuts) {
            const next = [];
            for (const part of remainders) {
                try { next.push(...flattenMultiPolygons(polygonDifference(part, cut))); } catch { next.push(part); }
            }
            remainders = next;
        }
        result.push(...remainders);
    }
    return result;
}

function connectionIsClear(connector, blockers) {
    if (!connector) return true;
    const cBounds = polygonBounds(connector);
    return blockers.every(({polygon, bounds}) => {
        if (!boundsOverlap(cBounds, bounds)) return true;
        try { return intersectionArea(connector, polygon) <= 1e-6; } catch { return false; }
    });
}

// Resolve water immediately. The channel entry and phase describe a visual
// transition only. The polygon is authoritative for both navigation and display.
export function deriveFloodRegions(scene, liquidBodies = [], features = [], rules = {}, metersPerUnit = 1, terrainElevationZones = null) {
    if (!scene) return [];
    const scale = Number(metersPerUnit);
    if (!Number.isFinite(scale) || scale <= 0) throw new Error('flood map scale must be positive and finite');
    if (!liquidBodies?.length || rules.enabled === false) return [];
    liquidBodies = liquidBodies.filter(body => body.isWater !== false);
    if (!liquidBodies.length) return [];
    const elevZones = Array.isArray(terrainElevationZones)
        ? terrainElevationZones
        : (Array.isArray(rules?.terrainElevationZones) ? rules.terrainElevationZones : []);
    if (!scene.craterRegions?.length && !elevZones.length
        && (rules.mode === 'static-bfs' || (!scene.clipHits?.length && !scene.destroyedObjectIds?.length))) return [];
    if (scale !== 1) {
        // Evaluate distances, widths and numeric tolerances in meters; only
        // derived render geometry is converted back to map coordinates.
        const rescale = (polygon, factor) => polygon.map(point =>
            Array.isArray(point?.[0]) ? rescale(point, factor) : tuple(point).map(value => value * factor));
        const polygonInMeters = polygon => rescale(polygon, scale);
        const mapRegions = regions => (regions || []).map(region => ({ ...region, polygon: polygonInMeters(region.polygon) }));
        const metricFeatures = features.map(feature => {
            try { return { ...feature, geometry: { type: 'polygon', points: polygonInMeters(featureToPolygon(feature)) } }; }
            catch { return feature; }
        });
        const metricZones = elevZones.map(z => ({ ...z, polygon: polygonInMeters(z.polygon) }));
        return deriveFloodRegions({
            ...scene,
            structuralCuts: mapRegions(scene.structuralCuts),
            clipHits: mapRegions(scene.clipHits),
            craterRegions: mapRegions(scene.craterRegions),
            ...(scene.l0DepthBands ? { l0DepthBands: mapRegions(scene.l0DepthBands) } : {}),
        }, mapRegions(liquidBodies), metricFeatures, rules, 1, metricZones).map(region => ({
            ...region, polygon: rescale(region.polygon, 1 / scale),
            ...(region.entry ? { entry: region.entry.map(value => value / scale) } : {}),
            ...(region.mouth ? { mouth: rescale(region.mouth, 1 / scale) } : {}),
            ...(region.flowLine ? { flowLine: region.flowLine.map(point => tuple(point).map(value => value / scale)) } : {}),
        }));
    }
    // Tactical maps use real contact unless a map specifies an inlet range.
    // Preserve the legacy world-map distances for older content.
    const tactical = rules.mode === 'static-bfs';
    const maxGap = Number(rules.maxInflowGapMeters ?? (tactical ? 0 : 12));
    const inletWidth = Number(rules.inletWidthMeters ?? (tactical ? 1.5 : 6));
    const propagationGap = Number(rules.propagationGapMeters ?? (tactical ? 0 : 1));
    const featureById = new Map((features || []).map((feature) => [feature.id, feature]));
    const craterEventIds = new Set((scene.craterRegions || []).map((crater) => crater.eventId));
    const physicalIds = new Set((scene.structuralCuts || []).map(c => c.eventId));
    const removed = new Set((scene.structuralCuts || []).flatMap(c => c.featureIds || []));
    const cleared = (scene.structuralCuts || []).filter(c => c.tier === 'L0' || c.tier === 'L1')
        .map(c => ({ polygon: c.polygon, bounds: polygonBounds(c.polygon) }));
    // Only legacy basins can flood. Clip the original depressions before
    // propagation so they cannot carry water across cleared ground.
    const exposedSurface = polygon => {
        if (!cleared.length) return [polygon];
        const bounds = polygonBounds(polygon);
        let remainder = null;
        for (const cut of cleared) {
            if (!boundsOverlap(bounds, cut.bounds)) continue;
            remainder = polygonDifference(remainder || polygon, cut.polygon);
            if (!remainder.length) return [];
        }
        return remainder ? flattenMultiPolygons(remainder) : [polygon];
    };
    const legacyCandidates = [];
    if (!tactical) (scene.clipHits || []).forEach((hit, index) => {
        if (hit?.polygon && !physicalIds.has(hit.eventId) && !craterEventIds.has(hit.eventId)) {
            const feat = featureById.get(hit.featureId);
            if (feat?.bridgeOverWater) return;
            legacyCandidates.push({ id: `clip-${hit.eventId || index}`, polygon: hit.polygon, kind: 'legacy', elevationMeters: -DESTRUCTION_DEPTH_STEP_METERS });
        }
    });
    if (!tactical) (scene.destroyedObjectIds || []).forEach((id) => {
        const feature = featureById.get(id);
        if (!feature || feature.bridgeOverWater || removed.has(id)) return;
        try {
            const polygon = featureToPolygon(feature);
            if (polygon.length) legacyCandidates.push({ id: `object-${id}`, polygon, kind: 'legacy', elevationMeters: -DESTRUCTION_DEPTH_STEP_METERS });
        } catch {
            // A destroyed feature without usable geometry cannot flood.
        }
    });
    const depthLookup = (scene.l0DepthBands || [])
        .filter(band => band?.polygon && Number(band.depthMeters) < -DESTRUCTION_DEPTH_STEP_METERS)
        .map(band => ({ ...band, bounds: polygonBounds(band.polygon) }))
        .sort((a, b) => a.depthMeters - b.depthMeters);
    const craters = (scene.craterRegions || []).filter(c => !physicalIds.has(c.eventId)).map((crater) => {
        let minElev = -DESTRUCTION_DEPTH_STEP_METERS;
        const cBounds = polygonBounds(crater.polygon);
        if (!tactical) for (const band of depthLookup) {
            if (Number.isFinite(Number(crater.elevationMeters))) break;
            if (!boundsOverlap(cBounds, band.bounds)) continue;
            try {
                if (intersectionArea(crater.polygon, band.polygon) > 1e-6 && Number(band.depthMeters) < minElev) {
                    minElev = Number(band.depthMeters);
                    break;
                }
            } catch { /* ignore */ }
        }
        return {
            id: `crater-${crater.eventId}`,
            eventId: crater.eventId,
            polygon: crater.polygon,
            bounds: cBounds,
            elevationMeters: Number.isFinite(Number(crater.elevationMeters)) ? Number(crater.elevationMeters) : minElev,
            kind: 'crater',
        };
    });
    const depressions = elevZones
        .filter((zone) => zone && Array.isArray(zone.polygon) && zone.polygon.length >= 3 && Number(zone.elevationMeters) < Infinity)
        .map((zone, index) => ({
            id: `depression-${zone.id || index}`,
            eventId: null,
            polygon: zone.polygon,
            bounds: polygonBounds(zone.polygon),
            elevationMeters: Number(zone.elevationMeters) || 0,
            kind: 'depression',
        }));

    const breaches = [];
    const blockers = blockerPolygons(scene, features, breaches).map(polygon => ({polygon, bounds: polygonBounds(polygon)}));
    const hills = tactical ? depressions.filter(zone => zone.elevationMeters > 0) : [];
    // On a ridge only the deeper overlap of repeated hits may be below
    // water. Avoid lowering an entire crater to its deepest point.
    if (tactical && (hills.length || liquidBodies.some(body => body.waterLevelMeters < 0))) {
        depthLookup.forEach((band, i) => craters.push({ ...band, id: 'depth-' + i, kind: 'crater', elevationMeters: band.depthMeters }));
    }
    const flooded = new Map();
    const regions = [];
    const bfsQueue = [];
    // A wall spanning a low area can divide it into distinct basins. Only
    // components with an actual path to the water should get wet.
    const patchNodes = [...craters, ...depressions].flatMap(patch =>
        exposedSurface(patch.polygon).map((polygon, i) => polygon === patch.polygon ? patch
            : { ...patch, id: patch.id + '-part-' + i, polygon, bounds: polygonBounds(polygon) })
    ).flatMap(patch => {
        if (!tactical) return [patch];
        let surface = patch.polygon;
        for (const wall of blockers) {
            if (!boundsOverlap(patch.bounds, wall.bounds)) continue;
            surface = polygonDifference(surface, wall.polygon);
            if (!surface.length) return [];
        }
        const parts = [];
        function addParts(polygons, elevationMeters) {
            for (const polygon of flattenMultiPolygons(polygons)) {
                parts.push({ ...patch, id: parts.length ? patch.id + '-' + parts.length : patch.id,
                    polygon, bounds: polygonBounds(polygon), elevationMeters });
            }
        }
        if (patch.elevationMeters < 0) for (const hill of hills) {
            if (!boundsOverlap(patch.bounds, hill.bounds)) continue;
            if (patch.kind === 'crater') addParts(polygonIntersection(surface, hill.polygon), hill.elevationMeters + patch.elevationMeters);
            surface = polygonDifference(surface, hill.polygon);
            if (!surface.length) break;
        }
        if (surface === patch.polygon) return [patch];
        addParts(surface, patch.elevationMeters);
        return parts;
    });

    function connect(source, target, gap, width, throughDam = false) {
        const a = source.polygon;
        const b = target.polygon;
        if (!boundsOverlap(source.bounds, target.bounds, gap)) return;
        if (boundsOverlap(source.bounds, target.bounds)) {
            const shared = polygonIntersection(a, b);
            if (shared.length) return { entry: shared[0][0][0], mouth: shared };
        }
        const outer = p => Array.isArray(p[0]?.[0]) ? p[0] : p;
        for (const { from, to, distance } of polygonConnectionCandidates(outer(a), outer(b), gap)) {
            // Seat the opening slightly inside a curved bank, avoiding a dry
            // seam where the bank bends away from the tangent of the inlet.
            const start = tactical && distance > 1e-6
                ? from.map((v, i) => v + (v - to[i]) * .18 / distance) : from;
            const inlet = connectorPolygon(start, to, width);
            if (!connectionIsClear(inlet, blockers)) continue;
            if (!inlet) return { entry: to };
            if (throughDam && !breaches.some(wall => intersectionArea(inlet, wall) > 1e-6)) continue;
            // Riverbank art can extend into the water. Reveal the actual
            // source texture beneath it, strictly inside the river polygon.
            const back = from.map((v, i) => v + (v - to[i]) * 2 / distance);
            const mouth = tactical && polygonIntersection(connectorPolygon(back, to, width), a);
            return { entry: to, inlet, flowLine: [from, to], mouth };
        }
    }

    function fill(source, target, bodyId, waterLevelMeters, parent = null) {
        const prev = flooded.get(target.id);
        if (target.elevationMeters >= waterLevelMeters || (prev && prev.waterLevelMeters >= waterLevelMeters)) return;
        const dam = !parent && !maxGap && target.kind === 'depression' && breaches.length > 0;
        const link = connect(source, target, parent ? propagationGap : dam ? 12 : maxGap,
            parent ? Math.min(inletWidth, 2) : inletWidth, dam);
        if (!link) return;
        const phase = parent ? parent.phase + 1 : 0;
        flooded.set(target.id, { ...link, bodyId, waterLevelMeters, phase: phase + Number(Boolean(link.inlet)) });
        bfsQueue.push(target);
    }

    for (const body of liquidBodies) {
        const level = Number.isFinite(Number(body.waterLevelMeters)) ? Number(body.waterLevelMeters) : 0;
        const source = { polygon: body.polygon, bounds: polygonBounds(body.polygon) };
        for (const candidate of legacyCandidates) {
            if (!boundsOverlap(source.bounds, polygonBounds(candidate.polygon))) continue;
            const shared = polygonIntersection(candidate.polygon, body.polygon);
            if (shared.length && polygonArea(shared) / polygonArea(candidate.polygon) > .01) {
                flooded.set(candidate.id, { bodyId: body.id, waterLevelMeters: level, entry: shared[0][0][0], phase: 0 });
            }
        }
        for (const patch of patchNodes) fill(source, patch, body.id, level);
    }

    for (let head = 0; head < bfsQueue.length; head++) {
        const source = bfsQueue[head];
        const parent = flooded.get(source.id);
        for (const target of patchNodes) fill(source, target, parent.bodyId, parent.waterLevelMeters, parent);
    }

    const seen = new Set();
    for (const candidate of [...legacyCandidates, ...patchNodes]) {
        const info = flooded.get(candidate.id);
        if (!info) continue;
        const { entry, phase, waterLevelMeters, bodyId, inlet, flowLine, mouth } = info;
        const sourceArt = tactical && mouth?.length ? { mouth } : {};
        const common = { sourceBodyId: bodyId, waterLevelMeters, terrainTag: 'flooded', eventId: candidate.eventId || null };
        if (inlet) regions.push({
            ...common, id: `inlet-${bodyId}-${candidate.id}`, kind: 'inlet',
            polygon: inlet, flowLine, entry: (phase === 1 && sourceArt.mouth?.[0]?.[0]?.[0]) || flowLine[0],
            phase: phase - 1, ...(phase === 1 && sourceArt),
        });
        let remainder = normalizePolygonGeometry(candidate.polygon);
        const bounds = candidate.bounds || polygonBounds(candidate.polygon);
        for (const body of liquidBodies) {
            if (boundsOverlap(bounds, polygonBounds(body.polygon))) remainder = polygonDifference(remainder, body.polygon);
            if (!remainder.length) break;
        }
        flattenMultiPolygons(remainder).forEach((polygon, index) => {
            const key = JSON.stringify(polygon);
            if (seen.has(key)) return;
            seen.add(key);
            regions.push({
                ...common, id: `flood-${candidate.id}-${index}`, kind: candidate.kind, polygon, entry, phase,
                ...(phase === 0 && index === 0 && sourceArt),
            });
        });
    }
    return regions;
}

export function deriveFloodPolygons(scene, liquidBodies = [], features = [], rules = {}, metersPerUnit = 1) {
    return deriveFloodRegions(scene, liquidBodies, features, rules, metersPerUnit).map((region) => region.polygon);
}

export function undoLastSceneEvent(state) {
    const events = stateEvents(state);
    if (events.length === 0) return state;
    return {
        ...restoreLightSnapshots(state, [events.at(-1)], events.at(-1).destroyedLightIds),
        ...(!events.at(-1).precision && events.at(-1).type === 'restore' && events.at(-1).lightIds?.length && Array.isArray(state.lights)
            ? { lights: state.lights.map(light => events.at(-1).lightIds.includes(light.id) ? { ...light, state: 'destroyed' } : light) } : {}),
        // Linear history makes undo a real rollback: the last record is
        // removed instead of being shadowed by another event.
        sceneEvents: events.slice(0, -1),
    };
}

function canonicalizeLegacySceneEvents(events) {
    const undone = new Set();
    for (const event of events) {
        if (event.type === 'undo') undone.add(event.targetEventId);
    }

    const activeActions = events.filter(event => (
        ACTION_EVENT_TYPES.has(event.type) && !undone.has(event.id)
    ));
    let resetIndex = -1;
    for (let index = 0; index < activeActions.length; index += 1) {
        if (activeActions[index].type === 'reset') resetIndex = index;
    }

    // An active legacy reset erased everything before it. The reset record
    // itself is omitted because resets are no longer part of linear history.
    return activeActions
        .slice(resetIndex + 1)
        .filter(event => event.type === 'damage' || event.type === 'restore');
}

function normalizeSceneEvents(rawEvents, knownFeatureIds) {
    assertArrayLimit(rawEvents, MAX_SCENE_EVENTS, 'sceneEvents');
    const normalized = [];
    const priorActions = new Map();
    const undone = new Set();

    for (let index = 0; index < rawEvents.length; index += 1) {
        const { value, id, type } = eventIdAndType(rawEvents[index], index);
        const createdAt = normalizeCreatedAt(value.createdAt, `sceneEvents[${index}].createdAt`);
        if (normalized.some((event) => event.id === id)) {
            throw validationError(`duplicate scene event id "${id}"`);
        }
        let event;
        if (type === 'damage') {
            const objectIds = uniqueIds(value.objectIds ?? [], `sceneEvents[${index}].objectIds`).sort();
            if (knownFeatureIds.size) {
                for (const featureId of objectIds) {
                    if (!knownFeatureIds.has(featureId)) {
                        throw validationError(`sceneEvents[${index}] references unknown feature "${featureId}"`);
                    }
                }
            }
            const clipHits = normalizeClipHits(
                value.clipHits ?? [],
                `sceneEvents[${index}].clipHits`,
                knownFeatureIds,
            );
            const objectSet = new Set(objectIds);
            if (clipHits.some((hit) => objectSet.has(hit.featureId))) {
                throw validationError(`sceneEvents[${index}] mixes object and clip damage`);
            }
            event = {
                id,
                type,
                ...(createdAt ? { createdAt } : {}),
                areaSnapshot: snapshotAttackArea(value.areaSnapshot),
                objectIds,
                clipHits,
                ...(value.craterPolygon
                    ? { craterPolygon: normalizePolygon(value.craterPolygon, `sceneEvents[${index}].craterPolygon`) }
                    : {}),
                ...(typeof value.destructionTier === 'string' && DESTRUCTION_TIER_SET.has(value.destructionTier)
                    ? { destructionTier: value.destructionTier }
                    : {}),
                ...(DESTRUCTION_MODE_SET.has(value.destructionMode) && value.destructionMode !== 'progressive'
                    ? { destructionMode: value.destructionMode }
                    : {}),
                ...(normalizeCraterDamageType(value.damageType)
                    ? { damageType: normalizeCraterDamageType(value.damageType) }
                    : {}),
                ...(value.progressive === true ? { progressive: true } : {}),
                ...(value.sourceFloorId ? { sourceFloorId: asId(value.sourceFloorId, 'sourceFloorId') } : {}),
                ...(value.zRange ? { zRange: normalizeZRange(value.zRange) } : {}),
                ...(value.shapeIds ? { shapeIds: uniqueIds(value.shapeIds, 'shapeIds') } : {}),
                ...(value.floorSlabHits ? { floorSlabHits: normalizeFloorSlabHits(value.floorSlabHits, 'floorSlabHits') } : {}),
                ...(value.roofBreaches ? { roofBreaches: normalizeRoofBreaches(value.roofBreaches, 'roofBreaches') } : {}),
                ...(value.destroyedLightIds ? { destroyedLightIds: uniqueIds(value.destroyedLightIds, 'destroyedLightIds') } : {}),
                ...(Array.isArray(value.lightStateSnapshots) ? { lightStateSnapshots: value.lightStateSnapshots.map(snapshot => ({
                    id: asId(snapshot.id, 'lightId'), previousState: asId(snapshot.previousState, 'previousState'),
                })) } : {}),
                ...(Array.isArray(value.layerOps) ? { layerOps: value.layerOps.map((op) => sanitizeJsonValue(op, `sceneEvents[${index}].layerOps`)) } : {}),
            };
        } else if (type === 'restore') {
            const featureIds = uniqueIds(value.featureIds ?? [], `sceneEvents[${index}].featureIds`).sort();
            if (knownFeatureIds.size) {
                for (const featureId of featureIds) {
                    if (!knownFeatureIds.has(featureId)) {
                        throw validationError(`sceneEvents[${index}] references unknown feature "${featureId}"`);
                    }
                }
            }
            event = { id, type, ...(createdAt ? { createdAt } : {}), featureIds,
                ...(value.precision && value.destroyedLightIds ? { destroyedLightIds: uniqueIds(value.destroyedLightIds, 'destroyedLightIds') } : {}),
                ...(value.lightIds ? { lightIds: uniqueIds(value.lightIds, 'lightIds') } : {}) };
        } else if (type === 'reset') {
            event = { id, type, ...(createdAt ? { createdAt } : {}) };
        } else if (type === 'undo') {
            const targetEventId = asId(value.targetEventId, `sceneEvents[${index}].targetEventId`);
            if (!priorActions.has(targetEventId) || undone.has(targetEventId)) {
                throw validationError(`sceneEvents[${index}] has an invalid undo target`);
            }
            undone.add(targetEventId);
            event = { id, type, ...(createdAt ? { createdAt } : {}), targetEventId };
        } else {
            throw validationError(`sceneEvents[${index}].type is unsupported`);
        }
        if (value.precision && (type === 'damage' || type === 'restore')) {
            event.precision = sanitizeJsonValue(value.precision, 'precision');
            if (value.anchors) event.anchors = sanitizeJsonValue(value.anchors, 'anchors');
            if (value.areaSnapshot) event.areaSnapshot = snapshotAttackArea(value.areaSnapshot);
            if (value.operationId) event.operationId = asId(value.operationId, 'operationId');
        }
        normalized.push(event);
        if (ACTION_EVENT_TYPES.has(type)) priorActions.set(id, type);
    }
    // Replay validation catches malformed legacy ordering. After validation,
    // compact append-only reset/undo logs into the new linear representation so
    // imports remain compatible while every subsequent export is canonical.
    deriveSceneState(normalized);
    const canonical = canonicalizeLegacySceneEvents(normalized);
    deriveSceneState(canonical);
    return canonical;
}

export function removeMarkers(state, markerIds) {
    const value = asObject(state, 'state');
    if (!Array.isArray(value.markers)) throw validationError('state.markers must be an array');
    if (!Array.isArray(value.attackAreas)) throw validationError('state.attackAreas must be an array');
    if (!Array.isArray(markerIds)) throw validationError('markerIds must be an array');

    const requestedIds = new Set(uniqueIds(markerIds, 'markerIds'));
    const removedMarkers = [];
    const removedById = new Map();
    value.markers.forEach((marker, index) => {
        const id = asId(marker.id, `state.markers[${index}].id`);
        if (!requestedIds.has(id)) return;
        const snapshot = { ...marker };
        removedMarkers.push({ marker: snapshot, index });
        removedById.set(id, snapshot);
    });

    if (!removedMarkers.length) {
        return { state: value, removedMarkers: [], detachedAreas: [], detachedAreaIds: [] };
    }

    const detachedAreas = [];
    const attackAreas = value.attackAreas.map((area) => {
        const markerId = area.anchor?.type === 'marker' ? String(area.anchor.markerId) : null;
        const marker = markerId ? removedById.get(markerId) : null;
        if (!marker) return area;
        detachedAreas.push({
            id: area.id,
            anchor: { ...area.anchor },
            origin: area.origin ? { ...area.origin } : { x: marker.x, y: marker.y },
        });
        return {
            ...area,
            origin: { x: marker.x, y: marker.y },
            anchor: { type: 'free', markerId: null },
        };
    });

    return {
        state: {
            ...value,
            markers: value.markers.filter(marker => !removedById.has(String(marker.id))),
            attackAreas,
            // Marker cleanup must never alter or synthesize scene-history events.
            sceneEvents: value.sceneEvents,
        },
        removedMarkers,
        detachedAreas,
        detachedAreaIds: detachedAreas.map(area => area.id),
    };
}

export function createInitialState(mapPackage) {
    const { mapId, mapVersion } = getMapMetadata(mapPackage);
    const defaults = mapPackage.defaultPreferences ?? mapPackage.preferences ?? {};
    return {
        saveVersion: SAVE_VERSION,
        mapId,
        mapVersion,
        markers: [],
        characters: [],
        attackAreas: [],
        sceneEvents: [],
        preferences: sanitizeJsonValue(defaults, 'mapPackage.defaultPreferences'),
    };
}

export function migrateSave(raw, mapPackage) {
    let parsed = raw;
    if (typeof raw === 'string') {
        try {
            parsed = JSON.parse(raw);
        } catch {
            throw validationError('save is not valid JSON');
        }
    }
    const originalSave = asObject(parsed, 'save');
    const schemaVersion = Number(originalSave.saveVersion ?? originalSave.schemaVersion ?? 1);
    if (![1, SAVE_VERSION].includes(schemaVersion)) {
        throw validationError(`unsupported save version "${schemaVersion}"`);
    }
    const schemaMigrated = schemaVersion === 1;
    const migratedEvents = schemaMigrated
        ? (originalSave.sceneEvents ?? []).map((event) => {
            if (!isPlainObject(event) || event.type !== 'damage' || event.craterPolygon) return event;
            const groundHit = Array.isArray(event.clipHits)
                ? event.clipHits.find((hit) => hit?.featureId === 'ground-terrain')
                : null;
            return groundHit?.polygon ? { ...event, craterPolygon: groundHit.polygon } : event;
        })
        : originalSave.sceneEvents;
    const save = schemaMigrated
        ? {
            ...originalSave,
            saveVersion: SAVE_VERSION,
            characters: [],
            attackAreas: (originalSave.attackAreas ?? []).map((area) => ({
                ...area,
                craterEnabled: area?.craterEnabled === true,
            })),
            sceneEvents: migratedEvents,
        }
        : originalSave;
    const metadata = getMapMetadata(mapPackage);
    const mapId = asId(save.mapId, 'save.mapId');
    if (mapId !== metadata.mapId) throw validationError('save.mapId does not match the map package');
    const fromVersion = String(save.mapVersion ?? '').trim();
    if (!fromVersion) throw validationError('save.mapVersion is required');
    const schemaWarning = schemaMigrated ? ['存档格式已从 SaveV1 迁移到 SaveV2'] : [];
    if (fromVersion === metadata.mapVersion) {
        return {
            save,
            migrated: schemaMigrated,
            fromVersion,
            toVersion: metadata.mapVersion,
            warnings: schemaWarning,
        };
    }
    if (!getCompatibleMapVersions(mapPackage, metadata.mapVersion).has(fromVersion)) {
        throw validationError('save.mapVersion does not match the map package');
    }
    return {
        save: { ...save, mapVersion: metadata.mapVersion },
        migrated: true,
        fromVersion,
        toVersion: metadata.mapVersion,
        warnings: [...schemaWarning, `地图存档已从 ${fromVersion} 迁移到 ${metadata.mapVersion}`],
    };
}

export function validateAndNormalizeSave(raw, mapPackage) {
    const migration = migrateSave(raw, mapPackage);
    const save = migration.save;
    const version = save.saveVersion ?? save.schemaVersion ?? SAVE_VERSION;
    if (version !== SAVE_VERSION) throw validationError(`unsupported save version "${version}"`);

    const metadata = getMapMetadata(mapPackage);
    const mapId = asId(save.mapId, 'save.mapId');
    const mapVersion = String(save.mapVersion ?? '');
    if (mapId !== metadata.mapId) throw validationError('save.mapId does not match the map package');
    if (mapVersion !== metadata.mapVersion) {
        throw validationError('save.mapVersion does not match the map package');
    }

    assertArrayLimit(save.markers, MAX_MARKERS, 'save.markers');
    assertArrayLimit(save.characters ?? [], MAX_CHARACTERS, 'save.characters');
    assertArrayLimit(save.attackAreas, MAX_ATTACK_AREAS, 'save.attackAreas');
    const markers = save.markers.map(normalizeMarker);
    const knownFeatureIds = getMapFeatureIds(mapPackage);
    const characters = (save.characters ?? []).map((character, index) => normalizeCharacter(
        character,
        index,
        knownFeatureIds,
    ));
    const attackAreas = save.attackAreas.map(normalizeAttackArea);
    assertUnique(markers, 'marker');
    assertUnique(characters, 'character');
    assertUnique(attackAreas, 'attack area');
    validateSaveSpatialBounds(markers, characters, attackAreas, mapPackage);

    const avatarBytes = characters.reduce((total, character) => {
        if (!character.avatarDataUrl) return total;
        const base64 = character.avatarDataUrl.slice(character.avatarDataUrl.indexOf(',') + 1);
        return total + Math.floor(base64.length * 3 / 4) - (base64.match(/=*$/)?.[0].length ?? 0);
    }, 0);
    if (avatarBytes > MAX_AVATAR_TOTAL_BYTES) {
        throw validationError(`character avatars exceed maximum ${MAX_AVATAR_TOTAL_BYTES} bytes`);
    }

    const featureById = new Map(mapFeatures(mapPackage).map((feature) => [String(feature.id), feature]));
    characters.forEach((character, index) => {
        if (character.location.type !== 'building') return;
        const feature = featureById.get(character.location.featureId);
        if (!feature || feature.category !== 'building' || feature.enterable !== true) {
            throw validationError(`characters[${index}] references a non-enterable building`);
        }
    });

    const markerIds = new Set(markers.map((marker) => marker.id));
    const characterIds = new Set(characters.map((character) => character.id));
    for (const area of attackAreas) {
        if (area.anchor.type === 'marker' && !markerIds.has(area.anchor.markerId)) {
            throw validationError(`attack area "${area.id}" references unknown marker "${area.anchor.markerId}"`);
        }
        if (area.anchor.type === 'character' && !characterIds.has(area.anchor.characterId)) {
            throw validationError(`attack area "${area.id}" references unknown character "${area.anchor.characterId}"`);
        }
    }

    const sceneEvents = normalizeSceneEvents(save.sceneEvents, knownFeatureIds);
    return {
        saveVersion: SAVE_VERSION,
        mapId,
        mapVersion,
        markers,
        characters,
        attackAreas,
        sceneEvents,
        preferences: sanitizeJsonValue(save.preferences ?? {}, 'save.preferences'),
    };
}

export function exportSave(state, mapPackage) {
    const value = asObject(state, 'state');
    const { mapId, mapVersion } = getMapMetadata(mapPackage);
    return validateAndNormalizeSave({
        saveVersion: SAVE_VERSION,
        mapId: value.mapId ?? mapId,
        mapVersion: value.mapVersion ?? mapVersion,
        markers: value.markers ?? [],
        characters: value.characters ?? [],
        attackAreas: value.attackAreas ?? [],
        sceneEvents: value.sceneEvents ?? [],
        preferences: value.preferences ?? {},
    }, mapPackage);
}
