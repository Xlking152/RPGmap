import { formatDistance, metersToFeet, normalizeDistanceUnit } from '../measurement/units.js';
import { DEFAULT_FLOOR_ID, normalizeZRange, primaryFloorId, resolveFloorRecord } from '../engine/floors.js';

export const LIGHT_CELL_METERS = 1.5; // 1 cell = 1.5m = 5ft

export const LIGHT_PRESET_SPECS = Object.freeze({
  weak: Object.freeze({ brightCells: 2, dimCells: 4, brightRadiusMeters: 3.0, dimRadiusMeters: 6.0 }),    // 10 / 20 ft
  normal: Object.freeze({ brightCells: 4, dimCells: 8, brightRadiusMeters: 6.0, dimRadiusMeters: 12.0 }), // 20 / 40 ft
  strong: Object.freeze({ brightCells: 6, dimCells: 12, brightRadiusMeters: 9.0, dimRadiusMeters: 18.0 }), // 30 / 60 ft
});

// Total (dim) radius in meters for backward compatibility
export const LIGHT_PRESETS = Object.freeze({
  weak: LIGHT_PRESET_SPECS.weak.dimRadiusMeters,
  normal: LIGHT_PRESET_SPECS.normal.dimRadiusMeters,
  strong: LIGHT_PRESET_SPECS.strong.dimRadiusMeters,
});

export const LIGHT_PRESET_NAMES = Object.freeze(['weak', 'normal', 'strong', 'custom']);
export const LIGHT_STATES = Object.freeze(['lit', 'extinguished', 'destroyed']);
export const AMBIENT_MODES = Object.freeze(['bright', 'dim', 'dark']);
export const DEFAULT_AMBIENT_MODE = 'bright';
export const DEFAULT_LIGHT_COLOR = '#ffcf7a';
export const DEFAULT_MAX_VISION_METERS = 18; // 60 ft
export const DEFAULT_DARK_SELF_VISION_METERS = 1.5; // 5 ft
export const MAX_SCENE_LIGHTS = 512;

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const DANGEROUS_IDS = new Set(['__proto__', 'constructor', 'prototype']);

function finite(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export function normalizeLightColor(value, fallback = DEFAULT_LIGHT_COLOR) {
  if (typeof value === 'string' && HEX_COLOR_RE.test(value.trim())) return value.trim().toLowerCase();
  return fallback;
}

export function normalizeLightPreset(value, fallback = 'normal') {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return LIGHT_PRESET_NAMES.includes(key) ? key : fallback;
}

export function normalizeLightState(value, fallback = 'lit') {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return LIGHT_STATES.includes(key) ? key : fallback;
}

export function resolveLightRadiiMeters(preset, options = null) {
  const opts = typeof options === 'number'
    ? { radiusMeters: options }
    : (options && typeof options === 'object' ? options : {});
  const norm = normalizeLightPreset(preset, 'normal');
  if (norm !== 'custom' && LIGHT_PRESET_SPECS[norm]) {
    const spec = LIGHT_PRESET_SPECS[norm];
    return {
      brightRadiusMeters: spec.brightRadiusMeters,
      dimRadiusMeters: spec.dimRadiusMeters,
      radiusMeters: spec.dimRadiusMeters,
    };
  }
  const hasBrightCells = opts.brightCells !== undefined && opts.brightCells !== null && opts.brightCells !== '';
  const hasDimCells = opts.dimCells !== undefined && opts.dimCells !== null && opts.dimCells !== '';
  const rawDim = hasDimCells
    ? Number(opts.dimCells) * LIGHT_CELL_METERS
    : Number(opts.dimRadiusMeters ?? opts.rangeMeters ?? opts.radiusMeters);
  const dimRadiusMeters = Number.isFinite(rawDim) && rawDim > 0
    ? Number(rawDim.toFixed(4))
    : LIGHT_PRESET_SPECS.normal.dimRadiusMeters;
  const rawBright = hasBrightCells
    ? Number(opts.brightCells) * LIGHT_CELL_METERS
    : Number(opts.brightRadiusMeters);
  const brightRadiusMeters = Number.isFinite(rawBright) && rawBright >= 0
    ? Number(Math.min(dimRadiusMeters, rawBright).toFixed(4))
    : Number((dimRadiusMeters * 0.5).toFixed(4));
  return { brightRadiusMeters, dimRadiusMeters, radiusMeters: dimRadiusMeters };
}

export function resolveLightRadiusMeters(preset, customRadiusMeters = null) {
  return resolveLightRadiiMeters(preset, customRadiusMeters).dimRadiusMeters;
}

export function inferLightPreset(radiusMeters, brightRadiusMeters = null) {
  const r = Number(radiusMeters);
  if (!Number.isFinite(r) || r <= 0) return 'normal';
  const hasBright = brightRadiusMeters !== null && brightRadiusMeters !== undefined && Number.isFinite(Number(brightRadiusMeters));
  const b = hasBright ? Number(brightRadiusMeters) : null;
  for (const name of ['weak', 'normal', 'strong']) {
    const spec = LIGHT_PRESET_SPECS[name];
    if (Math.abs(r - spec.dimRadiusMeters) < 0.01 && (!hasBright || Math.abs(b - spec.brightRadiusMeters) < 0.01)) {
      return name;
    }
  }
  return 'custom';
}

export function normalizeAmbientMode(value, fallback = DEFAULT_AMBIENT_MODE) {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (key === 'bright' || key === 'normal' || key === 'day') return 'bright';
  if (key === 'dim' || key === 'twilight' || key === 'dusk') return 'dim';
  if (key === 'dark' || key === 'night') return 'dark';
  return AMBIENT_MODES.includes(fallback) ? fallback : DEFAULT_AMBIENT_MODE;
}

export function ambientModeToSceneLighting(mode) {
  const norm = normalizeAmbientMode(mode, 'bright');
  return norm === 'bright' ? 'normal' : norm;
}

export function resolveSceneAmbientMode(scene) {
  if (scene?.lighting && typeof scene.lighting === 'object' && scene.lighting.ambientMode !== undefined) {
    return normalizeAmbientMode(scene.lighting.ambientMode, DEFAULT_AMBIENT_MODE);
  }
  if (typeof scene?.lighting === 'string') {
    return normalizeAmbientMode(scene.lighting, DEFAULT_AMBIENT_MODE);
  }
  if (scene?.settings?.ambientMode !== undefined) {
    return normalizeAmbientMode(scene.settings.ambientMode, DEFAULT_AMBIENT_MODE);
  }
  if (scene?.settings?.lighting !== undefined) {
    return normalizeAmbientMode(scene.settings.lighting, DEFAULT_AMBIENT_MODE);
  }
  return DEFAULT_AMBIENT_MODE;
}

export function normalizeMaxVisionMeters(value, fallback = DEFAULT_MAX_VISION_METERS) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Number(num.toFixed(4));
}

export function resolveSceneDefaultMaxVisionMeters(scene) {
  if (scene?.defaultMaxVisionMeters !== undefined && scene?.defaultMaxVisionMeters !== null) {
    return normalizeMaxVisionMeters(scene.defaultMaxVisionMeters, DEFAULT_MAX_VISION_METERS);
  }
  if (scene?.lighting && typeof scene.lighting === 'object' && scene.lighting.defaultMaxVisionMeters !== undefined) {
    return normalizeMaxVisionMeters(scene.lighting.defaultMaxVisionMeters, DEFAULT_MAX_VISION_METERS);
  }
  if (scene?.settings?.defaultMaxVisionMeters !== undefined) {
    return normalizeMaxVisionMeters(scene.settings.defaultMaxVisionMeters, DEFAULT_MAX_VISION_METERS);
  }
  return DEFAULT_MAX_VISION_METERS;
}

export function resolveTokenMaxVisionMeters(token, scene) {
  if (token?.maxVisionMeters !== undefined && token?.maxVisionMeters !== null) {
    const override = Number(token.maxVisionMeters);
    if (Number.isFinite(override) && override > 0) return override;
  }
  return resolveSceneDefaultMaxVisionMeters(scene);
}

export function normalizeSceneLight(raw, index = 0, options = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rawId = raw.id == null ? `light-${index + 1}` : String(raw.id).trim();
  if (!rawId || rawId.length > 160 || DANGEROUS_IDS.has(rawId)) return null;
  const x = Number(raw.x);
  const y = Number(raw.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  const defaultFloorId = options.defaultFloorId || DEFAULT_FLOOR_ID;
  const floorId = typeof raw.floorId === 'string' && raw.floorId.trim()
    ? raw.floorId.trim().slice(0, 160)
    : defaultFloorId;

  const inferredPreset = inferLightPreset(raw.dimRadiusMeters ?? raw.radiusMeters, raw.brightRadiusMeters);
  const rawPreset = raw.preset !== undefined
    ? normalizeLightPreset(raw.preset, 'custom')
    : inferredPreset;
  const radii = resolveLightRadiiMeters(rawPreset, raw);
  const brightRadiusMeters = radii.brightRadiusMeters;
  const dimRadiusMeters = radii.dimRadiusMeters;
  const radiusMeters = dimRadiusMeters;

  // Floor-bound sources use absolute world heights, including below street level.
  const elevationMeters = raw.floorId ? finite(raw.elevationMeters,0) : Math.max(0,finite(raw.elevationMeters,0));
  const state = normalizeLightState(raw.state, 'lit');
  const createdByRole = String(raw.createdByRole || '').trim().toLowerCase() === 'player' ? 'player' : 'gm';
  const ownerId = raw.ownerId == null || String(raw.ownerId).trim() === ''
    ? (createdByRole === 'gm' ? 'gm' : '')
    : String(raw.ownerId).trim().slice(0, 160);
  const color = normalizeLightColor(raw.color, DEFAULT_LIGHT_COLOR);

  const normalized = {
    id: rawId,
    x,
    y,
    floorId,
    elevationMeters,
    preset: rawPreset,
    brightRadiusMeters,
    dimRadiusMeters,
    radiusMeters,
    state,
    ownerId,
    createdByRole,
    color,
  };
  if (typeof raw.name === 'string' && raw.name.trim()) {
    normalized.name = raw.name.trim().slice(0, 80);
  }
  if (typeof raw.attachedFeatureId === 'string' && raw.attachedFeatureId.trim()) {
    normalized.attachedFeatureId = raw.attachedFeatureId.trim().slice(0, 160);
  }
  if (typeof raw.fixtureAssetId === 'string' && raw.fixtureAssetId.trim()) {
    normalized.fixtureAssetId = raw.fixtureAssetId.trim().slice(0, 160);
  }
  return normalized;
}

export function normalizeSceneLights(raw, options = {}) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const result = [];
  for (let i = 0; i < raw.length && result.length < MAX_SCENE_LIGHTS; i += 1) {
    const item = normalizeSceneLight(raw[i], i, options);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

export function assertValidSceneLight(raw, label = 'light', options = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Object.assign(new TypeError(`${label} must be an object`), { code: 'invalid_light' });
  }
  const id = raw.id == null ? '' : String(raw.id).trim();
  if (!id || id.length > 160 || DANGEROUS_IDS.has(id)) {
    throw Object.assign(new TypeError(`${label}.id is invalid`), { code: 'invalid_light' });
  }
  const x = Number(raw.x), y = Number(raw.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw Object.assign(new TypeError(`${label} requires finite x and y`), { code: 'invalid_light' });
  }
  const dimRaw = raw.dimRadiusMeters ?? raw.radiusMeters;
  const radius = Number(dimRaw);
  if (!Number.isFinite(radius) || radius <= 0) {
    throw Object.assign(new TypeError(`${label}.radiusMeters must be positive`), { code: 'invalid_light' });
  }
  if (raw.brightRadiusMeters !== undefined) {
    const bright = Number(raw.brightRadiusMeters);
    if (!Number.isFinite(bright) || bright < 0 || bright > radius + 1e-6) {
      throw Object.assign(new TypeError(`${label}.brightRadiusMeters must be between 0 and dimRadiusMeters`), { code: 'invalid_light' });
    }
  }
  if (raw.state !== undefined && !LIGHT_STATES.includes(String(raw.state).toLowerCase())) {
    throw Object.assign(new TypeError(`${label}.state is invalid`), { code: 'invalid_light' });
  }
  if (raw.preset !== undefined && !LIGHT_PRESET_NAMES.includes(String(raw.preset).toLowerCase())) {
    throw Object.assign(new TypeError(`${label}.preset is invalid`), { code: 'invalid_light' });
  }
  return normalizeSceneLight(raw, 0, options);
}

export function canUserControlLight(light, { role = 'gm', userId = '' } = {}) {
  const normRole = String(role || '').trim().toLowerCase();
  if (normRole === 'gm' || normRole === 'offline' || !normRole) return true;
  if (!light || typeof light !== 'object') return false;
  const uid = String(userId || '').trim();
  if (!uid) return false;
  return light.createdByRole === 'player' && String(light.ownerId || '') === uid;
}

export function resolveLightDisplayRadius(radiusMeters, unit = 'm') {
  const normalizedUnit = normalizeDistanceUnit(unit);
  const meters = Math.max(0, Number(radiusMeters) || 0);
  if (normalizedUnit === 'ft') {
    return `${formatDistance(meters, 'ft', { decimals: 1, showKm: false })}`;
  }
  return formatDistance(meters, 'm', { decimals: 1, showKm: false });
}

export function formatLightPresetLabel(preset, radiusMeters, unit = 'cell', brightRadiusMeters = null) {
  if (preset === 'weak') return '弱 2/4格';
  if (preset === 'normal') return '中 4/8格';
  if (preset === 'strong') return '强 6/12格';
  const dim = Math.max(0, Number(radiusMeters) || 0);
  const bright = brightRadiusMeters !== null && brightRadiusMeters !== undefined && Number.isFinite(Number(brightRadiusMeters))
    ? Math.max(0, Math.min(dim, Number(brightRadiusMeters)))
    : dim * 0.5;
  if (unit === 'ft') return `自定义 ${Math.round(metersToFeet(bright))}/${Math.round(metersToFeet(dim))}ft`;
  if (unit === 'm') return `自定义 ${Number(bright.toFixed(1))}/${Number(dim.toFixed(1))}m`;
  const bCells = Number((bright / LIGHT_CELL_METERS).toFixed(1));
  const dCells = Number((dim / LIGHT_CELL_METERS).toFixed(1));
  return `自定义 ${bCells}/${dCells}格`;
}

// ---------- Window semantics ----------

export function isFeatureWindow(feature) {
  if (!feature || typeof feature !== 'object') return false;
  return feature.kind === 'window'
    || feature.category === 'window'
    || feature.interaction?.kind === 'window';
}

export function effectiveFeatureShuttered(state, feature) {
  if (typeof state?.shuttered === 'boolean') return state.shuttered;
  if (typeof feature?.shuttered === 'boolean') return feature.shuttered;
  if (typeof feature?.interaction?.initialState?.shuttered === 'boolean') {
    return feature.interaction.initialState.shuttered;
  }
  return false;
}

export function effectiveFeatureTransparent(state, feature, isDestroyed = false) {
  if (isDestroyed) return true;
  if (effectiveFeatureShuttered(state, feature)) return false;
  if (typeof state?.transparent === 'boolean') return state.transparent;
  if (typeof feature?.transparent === 'boolean') return feature.transparent;
  if (typeof feature?.interaction?.initialState?.transparent === 'boolean') {
    return feature.interaction.initialState.transparent;
  }
  return true;
}

export function effectiveFeatureClimbable(state, feature, isDestroyed = false) {
  if (isDestroyed) return true;
  if (typeof state?.climbable === 'boolean') return state.climbable;
  if (typeof feature?.climbable === 'boolean') return feature.climbable;
  if (typeof feature?.interaction?.initialState?.climbable === 'boolean') {
    return feature.interaction.initialState.climbable;
  }
  return true;
}

export function featureBlocksLight(feature, state = null, isDestroyed = false) {
  if (!feature || isDestroyed) return false;
  if (isFeatureWindow(feature)) {
    return !effectiveFeatureTransparent(state, feature, isDestroyed);
  }
  if (feature.blocksLight === false) return false;
  if (feature.capabilities?.vision?.blocksLight === false) return false;
  return feature.capabilities?.vision?.occluder === true || feature.capabilities?.vision?.blocksSight === true;
}

export function featureBlocksVision(feature, state = null, isDestroyed = false) {
  if (!feature || isDestroyed) return false;
  if (isFeatureWindow(feature)) {
    return !effectiveFeatureTransparent(state, feature, isDestroyed);
  }
  if (feature.blocksVision === false) return false;
  if (feature.capabilities?.vision?.blocksVision === false) return false;
  return feature.capabilities?.vision?.occluder === true || feature.capabilities?.vision?.blocksSight === true;
}

export function featureBlocksMovement(feature, state = null, isDestroyed = false) {
  if (!feature || isDestroyed) return false;
  if (isFeatureWindow(feature)) {
    if (typeof feature.blocksMovement === 'boolean') return feature.blocksMovement;
    if (typeof feature.capabilities?.navigation?.blocks === 'boolean') return feature.capabilities.navigation.blocks;
    return true;
  }
  if (typeof feature.blocksMovement === 'boolean') return feature.blocksMovement;
  return feature.capabilities?.navigation?.blocks === true;
}

// ---------- Destruction hit test for lights ----------

function pointInPolygonRing(x, y, polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = Array.isArray(polygon[i]) ? Number(polygon[i][0]) : Number(polygon[i]?.x);
    const yi = Array.isArray(polygon[i]) ? Number(polygon[i][1]) : Number(polygon[i]?.y);
    const xj = Array.isArray(polygon[j]) ? Number(polygon[j][0]) : Number(polygon[j]?.x);
    const yj = Array.isArray(polygon[j]) ? Number(polygon[j][1]) : Number(polygon[j]?.y);
    const intersect = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function hitTestLightsInPolygon(lights, polygon, {
  sourceFloorId = null,
  zRange = null,
  mapPackage = null,
  epsilon = 0.25,
} = {}) {
  if (!Array.isArray(lights) || !lights.length || !Array.isArray(polygon) || polygon.length < 3) return [];
  const defaultFloorId = primaryFloorId(mapPackage);
  const range = normalizeZRange(zRange);
  const hits = [];
  for (const light of lights) {
    if (!light || light.state === 'destroyed') continue;
    const lx = Number(light.x);
    const ly = Number(light.y);
    if (!Number.isFinite(lx) || !Number.isFinite(ly)) continue;
    const lFloor = typeof light.floorId === 'string' && light.floorId.trim()
      ? light.floorId.trim()
      : defaultFloorId;
    if (sourceFloorId && lFloor !== String(sourceFloorId)) continue;
    if (range) {
      const floorRec = resolveFloorRecord(mapPackage, lFloor);
      const baseElev = Number.isFinite(Number(floorRec?.baseElevationMeters)) ? Number(floorRec.baseElevationMeters) : 0;
      const lightElev = Number.isFinite(Number(light.elevationMeters)) ? Number(light.elevationMeters) : baseElev;
      if (lightElev < range[0] - epsilon || lightElev > range[1] + epsilon) continue;
    }
    if (pointInPolygonRing(lx, ly, polygon)) hits.push(light);
  }
  return hits;
}

export function findLightsAttachedToFeatures(lights, featureIds) {
  if (!Array.isArray(lights) || !lights.length) return [];
  const targetSet = featureIds instanceof Set
    ? featureIds
    : new Set((Array.isArray(featureIds) ? featureIds : []).map(id => String(id)));
  if (!targetSet.size) return [];
  return lights.filter(light => (
    light
    && light.state !== 'destroyed'
    && typeof light.attachedFeatureId === 'string'
    && targetSet.has(String(light.attachedFeatureId))
  ));
}

export function resolveEffectiveSceneLights(scene, events = null) {
  const baseLights = Array.isArray(scene?.lights) ? scene.lights : [];
  if (!baseLights.length) return [];
  if (!Array.isArray(events) || !events.length) return baseLights;
  // Build active destroyed set from events honoring undo
  const undone = new Set();
  for (const evt of events) {
    if (evt?.type === 'undo' && evt.targetEventId) undone.add(String(evt.targetEventId));
  }
  const destroyedByEvents = new Set();
  for (const evt of events) {
    if (!evt || evt.type === 'undo' || undone.has(String(evt.id))) continue;
    if (evt.type === 'reset') { destroyedByEvents.clear(); continue; }
    if (evt.type === 'restore' && Array.isArray(evt.lightIds)) {
      for (const id of evt.lightIds) destroyedByEvents.delete(String(id));
    }
    if ((evt.type === 'damage' || evt.type === 'restore' && evt.precision) && Array.isArray(evt.destroyedLightIds)) {
      for (const id of evt.destroyedLightIds) destroyedByEvents.add(String(id));
    }
  }
  if (!destroyedByEvents.size) return baseLights;
  return baseLights.map(light => (
    destroyedByEvents.has(String(light.id)) ? { ...light, state: 'destroyed' } : light
  ));
}

export function toSpatialLightSource(light, defaultFloorId = DEFAULT_FLOOR_ID) {
  if (!light || light.state !== 'lit') return null;
  const dimRadius = Number(light.dimRadiusMeters ?? light.rangeMeters ?? light.radiusMeters);
  if (!Number.isFinite(dimRadius) || dimRadius <= 0) return null;
  const rawBright = Number(light.brightRadiusMeters);
  const brightRadius = Number.isFinite(rawBright) && rawBright >= 0
    ? Math.min(dimRadius, rawBright)
    : Number((dimRadius * 0.5).toFixed(4));
  return {
    id: `scene-light:${light.id}`,
    sceneLightId: String(light.id),
    x: Number(light.x),
    y: Number(light.y),
    elevationMeters: Number(light.elevationMeters) || 0,
    floorId: typeof light.floorId === 'string' && light.floorId.trim() ? light.floorId.trim() : defaultFloorId,
    brightRadiusMeters: brightRadius,
    dimRadiusMeters: dimRadius,
    rangeMeters: dimRadius,
    radiusMeters: dimRadius,
    preset: light.preset || inferLightPreset(dimRadius, brightRadius),
    intensity: 1,
    color: normalizeLightColor(light.color, DEFAULT_LIGHT_COLOR),
    occlusion: 'scene',
    enabled: true,
    isSceneLight: true,
    ...(typeof light.attachedFeatureId === 'string' && light.attachedFeatureId.trim()
      ? { attachedFeatureId: light.attachedFeatureId.trim() }
      : {}),
    ...(typeof light.fixtureAssetId === 'string' && light.fixtureAssetId.trim()
      ? { fixtureAssetId: light.fixtureAssetId.trim() }
      : {}),
  };
}
