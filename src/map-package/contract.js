import { normalizeOcclusionShapes, resolveEffectiveOcclusionShapes } from '../vision/occlusion-model.js';
import { normalizeRuinsAssets } from './ruins-assets.js';
import { applySurfaceLayers } from './surface-layers.js';
import { throughWallOpening } from '../engine/opening-frame.js';

export const MAP_PACKAGE_API_VERSION = 1;
export const MAP_PACKAGE_FORMAT = 'rpgmap-map-package-v1';

export const MAP_LAYER_ROLES = Object.freeze([
  'base',
  'terrain',
  'liquid',
  'structure',
  'special',
  'destructible',
  'labels',
]);

export const FEATURE_INTERACTION_ACTIONS = Object.freeze([
  'inspect',
  'enter',
  'exit',
  'damage',
  'restore',
  'open',
  'close',
]);

const ROLE_SET = new Set(MAP_LAYER_ROLES);
const DISCRETE_STRUCTURE_CATEGORIES = new Set(['building', 'wall', 'gate', 'pass-wall', 'pass-gate', 'door']);

function asNonEmptyString(value, label) {
  const text = String(value ?? '').trim();
  if (!text) throw new TypeError(`Invalid MapPackage: ${label} is required`);
  return text;
}

function asPositiveNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new TypeError(`Invalid MapPackage: ${label} must be greater than zero`);
  }
  return number;
}

function asOptionalFiniteNumber(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new TypeError(`Invalid MapPackage: ${label} must be a finite number`);
  }
  return number;
}

function asOptionalNonNegativeNumber(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new TypeError(`Invalid MapPackage: ${label} must be a non-negative finite number`);
  }
  return number;
}

function defaultLayerRole(id) {
  if (ROLE_SET.has(id)) return id;
  if (id === 'damage' || id === 'flood' || id === 'effects') return 'special';
  return 'special';
}

function normalizeLayerDescriptor(entry, index) {
  if (typeof entry === 'string') {
    const id = asNonEmptyString(entry, `layers[${index}]`);
    return Object.freeze({ id, role: defaultLayerRole(id), sourceLayers: Object.freeze([id]) });
  }
  if (!entry || typeof entry !== 'object') {
    throw new TypeError(`Invalid MapPackage: layerPlan[${index}] must be a string or object`);
  }
  const id = asNonEmptyString(entry.id, `layerPlan[${index}].id`);
  const role = asNonEmptyString(entry.role ?? defaultLayerRole(id), `layerPlan[${index}].role`);
  if (!ROLE_SET.has(role)) {
    throw new TypeError(`Invalid MapPackage: layer role "${role}" is not supported`);
  }
  const sourceLayers = Array.isArray(entry.sourceLayers) && entry.sourceLayers.length
    ? entry.sourceLayers.map((value, sourceIndex) => asNonEmptyString(value, `layerPlan[${index}].sourceLayers[${sourceIndex}]`))
    : [id];
  return Object.freeze({
    id,
    role,
    sourceLayers: Object.freeze(sourceLayers),
    description: entry.description ? String(entry.description) : '',
  });
}

function normalizeLayerPlan(mapPackage) {
  const configured = Array.isArray(mapPackage.layerPlan) && mapPackage.layerPlan.length
    ? mapPackage.layerPlan
    : mapPackage.layers;
  if (!Array.isArray(configured) || configured.length === 0) {
    throw new TypeError('Invalid MapPackage: layers or layerPlan is required');
  }
  const plan = configured.map(normalizeLayerDescriptor);
  const ids = plan.map((entry) => entry.id);
  if (new Set(ids).size !== ids.length) throw new TypeError('Invalid MapPackage: logical layer IDs must be unique');
  return Object.freeze(plan);
}

function normalizeStringMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return Object.freeze({});
  return Object.freeze(Object.fromEntries(
    Object.entries(value)
      .map(([key, label]) => [String(key), String(label ?? '').trim()])
      .filter(([, label]) => Boolean(label)),
  ));
}

function normalizeFeatureTaxonomy(mapPackage) {
  const source = mapPackage.featureTaxonomy && typeof mapPackage.featureTaxonomy === 'object'
    ? mapPackage.featureTaxonomy
    : {};
  return Object.freeze({
    categories: normalizeStringMap(source.categories),
    subtypes: normalizeStringMap(source.subtypes),
    detailFields: normalizeStringMap(source.detailFields),
  });
}

function normalizeNavigationPolygon(value, label) {
  if (!Array.isArray(value) || value.length < 3) return null;
  const points = value.map((point, index) => {
    const x = Number(point?.[0]);
    const y = Number(point?.[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new TypeError(`Invalid MapPackage: ${label}[${index}] must contain finite coordinates`);
    }
    return Object.freeze([x, y]);
  });
  return Object.freeze(points);
}

function normalizeNavigationCapability(feature, declared, defaultPassableWhenDestroyed = false) {
  const source = declared.navigation ?? feature.navigation;
  if (!source || typeof source !== 'object') return null;
  // Early regional windows declare blocksMovement on the sill. Opening the
  // shutter changes light and sight, never the need to climb over the sill.
  const legacyWindow = (feature.kind === 'window' || feature.category === 'window' || feature.interaction?.kind === 'window')
    && source.blocks == null && (source.blocksMovement ?? feature.blocksMovement) === true;
  const passageTile = source.passageTile === 'road' || source.passageTile === 'open'
    ? source.passageTile
    : null;
  return Object.freeze({
    blocks: source.blocks === true || legacyWindow,
    collisionGroup: typeof source.collisionGroup === 'string'
      ? source.collisionGroup.trim().slice(0, 64) || null
      : null,
    passableWhenOpen: source.passableWhenOpen === true,
    passableWhenDestroyed: source.passableWhenDestroyed == null
      ? (defaultPassableWhenDestroyed || (legacyWindow && declared.destructible === true)) : source.passableWhenDestroyed === true,
    damageCreatesPassage: source.damageCreatesPassage === true,
    blockingHeightMeters: asOptionalNonNegativeNumber(source.blockingHeightMeters, 'feature navigation blockingHeightMeters'),
    blockingPolygon: normalizeNavigationPolygon(source.blockingPolygon, 'feature navigation blockingPolygon'),
    passageTile,
    passagePolygon: normalizeNavigationPolygon(source.passagePolygon, 'feature navigation passagePolygon'),
  });
}

function normalizeVisionCapability(feature, declared, navigation) {
  const requested = declared.vision ?? feature.vision;
  const source = requested && typeof requested === 'object' ? requested : {};
  const inheritedFromStructure = navigation?.blocks === true && navigation?.collisionGroup === 'structure';
  if (source.occluder === false || (source.occluder !== true && !inheritedFromStructure)) return null;
  const explicitOccluder = source.occluder === true;
  // A closed door is an occluder. Older standard maps specify its open
  // behaviour only on navigation. Respect explicit vision overrides.
  const door = feature.interaction?.kind === 'door' || ['door', 'gate'].includes(feature.category);
  return Object.freeze({
    ...source,
    occluder: true,
    blockingHeightMeters: asOptionalNonNegativeNumber(
      Object.hasOwn(source, 'blockingHeightMeters') ? source.blockingHeightMeters : navigation?.blockingHeightMeters,
      'feature vision blockingHeightMeters',
    ),
    polygon: normalizeNavigationPolygon(
      source.polygon ?? navigation?.blockingPolygon ?? feature.geometry?.points,
      'feature vision polygon',
    ),
    passableWhenOpen: source.passableWhenOpen == null
      ? ((!explicitOccluder || door) && navigation?.passableWhenOpen === true)
      : source.passableWhenOpen === true,
    passableWhenDestroyed: source.passableWhenDestroyed == null
      ? (explicitOccluder ? true : navigation?.passableWhenDestroyed === true)
      : source.passableWhenDestroyed !== false,
  });
}

function normalizeLightDescriptor(value, index) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`Invalid MapPackage: lights[${index}] must be an object`);
  }
  const x = Number(value.x);
  const y = Number(value.y);
  const elevationMeters = asOptionalFiniteNumber(value.elevationMeters, `lights[${index}].elevationMeters`) ?? 0;
  const rangeMeters = asOptionalNonNegativeNumber(value.rangeMeters, `lights[${index}].rangeMeters`) ?? 0;
  const intensity = Number(value.intensity ?? 1);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(intensity) || intensity < 0 || intensity > 4) {
    throw new TypeError(`Invalid MapPackage: lights[${index}] has invalid coordinates or intensity`);
  }
  const color = /^#[0-9a-f]{6}$/i.test(String(value.color || '')) ? String(value.color) : '#fff3c4';
  return Object.freeze({
    ...value,
    id: asNonEmptyString(value.id, `lights[${index}].id`),
    x, y, elevationMeters, rangeMeters, intensity, color,
    enabled: value.enabled !== false && rangeMeters > 0,
    occlusion: value.occlusion === 'none' ? 'none' : 'scene',
  });
}

function normalizeStatusIdList(value, label) {
  if (value == null) return Object.freeze([]);
  if (!Array.isArray(value) || value.length > 64) {
    throw new TypeError(`Invalid MapPackage: ${label} must be an array with at most 64 entries`);
  }
  const result = value.map((entry, index) => asNonEmptyString(entry, `${label}[${index}]`));
  if (new Set(result).size !== result.length) {
    throw new TypeError(`Invalid MapPackage: ${label} entries must be unique`);
  }
  return Object.freeze(result);
}

function normalizeStatusMutation(value, label, action) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`Invalid MapPackage: ${label} must be an object`);
  }
  const statusId = asNonEmptyString(value.statusId ?? value.definitionId, `${label}.statusId`);
  const scope = value.scope == null ? 'actor' : asNonEmptyString(value.scope, `${label}.scope`);
  if (scope !== 'actor' && scope !== 'token') {
    throw new TypeError(`Invalid MapPackage: ${label}.scope must be actor or token`);
  }
  const normalized = { statusId, scope };
  if (action === 'apply') {
    const stacks = Number(value.stacks ?? 1);
    if (!Number.isInteger(stacks) || stacks < 1 || stacks > 99) {
      throw new TypeError(`Invalid MapPackage: ${label}.stacks must be an integer from 1 to 99`);
    }
    normalized.stacks = stacks;
    if (value.note != null) normalized.note = String(value.note).slice(0, 4000);
  }
  return Object.freeze(normalized);
}

function normalizeStatusRule(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`Invalid MapPackage: ${label} must be an object`);
  }
  const onSuccessSource = value.onSuccess && typeof value.onSuccess === 'object' && !Array.isArray(value.onSuccess)
    ? value.onSuccess
    : {};
  const apply = Array.isArray(onSuccessSource.apply) ? onSuccessSource.apply : [];
  const remove = Array.isArray(onSuccessSource.remove) ? onSuccessSource.remove : [];
  if (apply.length > 64 || remove.length > 64) {
    throw new TypeError(`Invalid MapPackage: ${label}.onSuccess has too many status mutations`);
  }
  return Object.freeze({
    requiresAll: normalizeStatusIdList(value.requiresAll, `${label}.requiresAll`),
    forbidsAny: normalizeStatusIdList(value.forbidsAny, `${label}.forbidsAny`),
    onSuccess: Object.freeze({
      apply: Object.freeze(apply.map((entry, index) => normalizeStatusMutation(entry, `${label}.onSuccess.apply[${index}]`, 'apply'))),
      remove: Object.freeze(remove.map((entry, index) => normalizeStatusMutation(entry, `${label}.onSuccess.remove[${index}]`, 'remove'))),
    }),
  });
}

function normalizeStatusRulesCapability(declared) {
  const source = declared.statusRules;
  if (source == null) return Object.freeze({});
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new TypeError('Invalid MapPackage: capabilities.statusRules must be an object');
  }
  const rules = {};
  for (const action of FEATURE_INTERACTION_ACTIONS) {
    if (source[action] == null) continue;
    rules[action] = normalizeStatusRule(source[action], `capabilities.statusRules.${action}`);
  }
  return Object.freeze(rules);
}

function normalizeFeature(feature, index, destructibleCategories) {
  if (!feature || typeof feature !== 'object') {
    throw new TypeError(`Invalid MapPackage: features[${index}] must be an object`);
  }
  const id = asNonEmptyString(feature.id ?? feature.featureId, `features[${index}].id`);
  const category = String(feature.category ?? 'generic');
  const declared = feature.capabilities && typeof feature.capabilities === 'object' ? feature.capabilities : {};
  const declaredActions = declared.actions && typeof declared.actions === 'object' ? declared.actions : {};

  const destructible = declared.destructible
    ?? feature.destructible?.enabled
    ?? feature.destructible
    ?? destructibleCategories.has(category);
  const enterable = declared.enterable ?? feature.enterable === true;
  const inspectable = declared.inspectable ?? feature.inspectable !== false;
  const openable = declared.openable
    ?? feature.openable
    ?? feature.interactions?.openable
    ?? declaredActions.open
    ?? declaredActions.close
    ?? false;

  const actions = Object.freeze({
    inspect: Boolean(declaredActions.inspect ?? inspectable),
    enter: Boolean(declaredActions.enter ?? enterable),
    exit: Boolean(declaredActions.exit ?? enterable),
    damage: Boolean(declaredActions.damage ?? destructible),
    restore: Boolean(declaredActions.restore ?? destructible),
    open: Boolean(declaredActions.open ?? openable),
    close: Boolean(declaredActions.close ?? openable),
  });
  const interactive = declared.interactive
    ?? feature.interactive
    ?? Object.values(actions).some(Boolean);
  const defaultPassableWhenDestroyed = Boolean(destructible)
    && (DISCRETE_STRUCTURE_CATEGORIES.has(category) || Boolean(openable));
  const decoration = feature.layer === 'L5';
  const navigation = decoration ? Object.freeze({ blocks: false })
    : normalizeNavigationCapability(feature, declared, defaultPassableWhenDestroyed);
  const vision = decoration ? null : normalizeVisionCapability(feature, declared, navigation);
  const statusRules = normalizeStatusRulesCapability(declared);

  const capabilities = Object.freeze({
    ...declared,
    inspectable: Boolean(inspectable),
    interactive: Boolean(interactive),
    enterable: Boolean(enterable),
    destructible: Boolean(destructible),
    openable: Boolean(openable),
    actions,
    navigation,
    vision,
    statusRules,
  });
  const rawFloorId = feature.floorId;
  const floorId = typeof rawFloorId === 'string' && rawFloorId.trim()
    ? rawFloorId.trim()
    : undefined;
  let zRange;
  if (feature.zRange !== undefined && feature.zRange !== null) {
    if (!Array.isArray(feature.zRange) || feature.zRange.length !== 2) {
      throw new TypeError(`Invalid MapPackage: features[${index}].zRange must be [zMin, zMax]`);
    }
    const zMin = Number(feature.zRange[0]);
    const zMax = Number(feature.zRange[1]);
    if (!Number.isFinite(zMin) || !Number.isFinite(zMax) || zMax <= zMin) {
      throw new TypeError(`Invalid MapPackage: features[${index}].zRange must satisfy zMin < zMax`);
    }
    zRange = Object.freeze([zMin, zMax]);
  }

  return Object.freeze({
    ...feature,
    id,
    category,
    ...(floorId ? { floorId } : {}),
    ...(zRange ? { zRange } : {}),
    capabilities,
  });
}

function fitHostedOpening(feature, byId) {
  const { interaction, capabilities, geometry } = feature;
  if (interaction?.kind !== 'door' && interaction?.kind !== 'window') return feature;
  const wall = byId.get(interaction.hostFeatureId);
  const { navigation, vision } = capabilities;
  if (wall?.category !== 'wall' || wall.floorId !== feature.floorId || !navigation?.blocks
    || navigation.blockingPolygon || wall.capabilities.navigation?.blockingPolygon) return feature;
  // Hand-drawn sight and movement boundaries are authoritative.
  const sameSight = (shape, points) => !shape?.polygon || (shape.polygon.length === points?.length
    && shape.polygon.every(([x, y], i) => x === points[i]?.[0] && y === points[i]?.[1]));
  if (!sameSight(vision, geometry?.points) || !sameSight(wall.capabilities.vision, wall.geometry?.points)) return feature;
  const opening = throughWallOpening(geometry?.points, wall.geometry?.points, interaction.widthEdgeFirst);
  if (!opening) return feature;
  const polygon = normalizeNavigationPolygon(opening, 'wall opening');
  return Object.freeze({ ...feature, capabilities: Object.freeze({ ...capabilities,
    navigation: Object.freeze({ ...navigation, blockingPolygon: polygon }),
    vision: vision && Object.freeze({ ...vision, polygon }),
  }) });
}

function normalizeViewpoints(entries, width, height) {
  const reject = () => {
    throw Object.assign(new TypeError('Invalid MapPackage: invalid viewpoints'), { code: 'map_viewpoints_invalid' });
  };
  if (!Array.isArray(entries) || !entries.length || entries.length > 32) reject();
  const ids = new Set();
  return Object.freeze(Array.from(entries, entry => {
    const { id, name, bounds } = entry || {};
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id) || ids.has(id)
      || typeof name !== 'string' || !name.trim() || name.length > 64 || /[\x00-\x1f\x7f]/.test(name)
      || !Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isFinite)
      || !(0 <= bounds[0] && bounds[0] < bounds[2] && bounds[2] <= width
        && 0 <= bounds[1] && bounds[1] < bounds[3] && bounds[3] <= height)) reject();
    ids.add(id);
    return Object.freeze({ ...entry, bounds: Object.freeze([...bounds]) });
  }));
}

function normalizeTerrainElevationZones(rawZones) {
  if (rawZones === undefined || rawZones === null) return undefined;
  if (!Array.isArray(rawZones)) {
    throw new TypeError('Invalid MapPackage: terrainElevationZones must be an array');
  }
  return Object.freeze(rawZones.map((zone, index) => {
    if (!zone || typeof zone !== 'object') {
      throw new TypeError(`Invalid MapPackage: terrainElevationZones[${index}] must be an object`);
    }
    const id = asNonEmptyString(zone.id ?? `elev-zone-${index + 1}`, `terrainElevationZones[${index}].id`);
    const elevationMeters = asOptionalFiniteNumber(zone.elevationMeters, `terrainElevationZones[${index}].elevationMeters`) ?? 0;
    const polygon = normalizeNavigationPolygon(zone.polygon, `terrainElevationZones[${index}].polygon`);
    if (!polygon) throw new TypeError(`Invalid MapPackage: terrainElevationZones[${index}].polygon requires at least 3 points`);
    const kind = typeof zone.kind === 'string' && zone.kind.trim() ? zone.kind.trim() : (elevationMeters < 0 ? 'depression' : elevationMeters > 0 ? 'hill' : 'flat');
    return Object.freeze({ id, kind, elevationMeters, polygon, ...(typeof zone.name === 'string' && zone.name.trim() ? { name: zone.name.trim() } : {}) });
  }));
}

function normalizeDifficultTerrainZones(zones, floors, width, height) {
  if (zones == null) return undefined;
  if (!Array.isArray(zones)) throw new TypeError('Invalid MapPackage: difficultTerrainZones must be an array');
  const seen = new Set();
  const ids = new Set(floors?.length ? floors.map(floor => floor.id) : ['L4-1']);
  return Object.freeze(zones.map((zone, index) => {
    const label = `difficultTerrainZones[${index}]`;
    const id = asNonEmptyString(zone?.id ?? `difficult-${index + 1}`, label + '.id');
    const floorId = zone?.floorId == null ? null : asNonEmptyString(zone.floorId, label + '.floorId');
    const polygon = normalizeNavigationPolygon(zone?.polygon, label + '.polygon');
    if (seen.has(id) || (floorId && !ids.has(floorId)) || !polygon
      || polygon.some(([x, y]) => x < 0 || y < 0 || x > width || y > height)) {
      throw new TypeError('Invalid MapPackage: ' + label);
    }
    seen.add(id);
    return Object.freeze({ id, ...(floorId ? { floorId } : {}), polygon });
  }));
}

function normalizeLiquidBodies(rawBodies) {
  if (!Array.isArray(rawBodies)) return undefined;
  return Object.freeze(rawBodies.map((body, index) => {
    if (!body || typeof body !== 'object') return body;
    const waterLevelMeters = asOptionalFiniteNumber(body.waterLevelMeters, `liquidBodies[${index}].waterLevelMeters`);
    return Object.freeze({
      ...body,
      isWater: body.isWater !== false,
      ...(waterLevelMeters !== null ? { waterLevelMeters } : {}),
    });
  }));
}

function normalizeSpawnPoints(rawSpawns) {
  if (rawSpawns === undefined || rawSpawns === null) return undefined;
  if (!Array.isArray(rawSpawns)) throw new TypeError('Invalid MapPackage: spawnPoints must be an array');
  return Object.freeze(rawSpawns.map((pt, index) => {
    if (!pt || typeof pt !== 'object') throw new TypeError(`Invalid MapPackage: spawnPoints[${index}] must be an object`);
    const id = asNonEmptyString(pt.id, `spawnPoints[${index}].id`);
    const x = Number(pt.x), y = Number(pt.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError(`Invalid MapPackage: spawnPoints[${index}] coordinates must be finite`);
    const rawName = typeof pt.name === 'string' && pt.name.trim() ? pt.name.trim() : undefined;
    const rawLabel = typeof pt.label === 'string' && pt.label.trim() ? pt.label.trim() : rawName;
    const radiusRaw = asOptionalFiniteNumber(pt.radiusMeters, `spawnPoints[${index}].radiusMeters`);
    const radiusMeters = radiusRaw !== null && radiusRaw > 0 ? radiusRaw : 4.5;
    const facingRaw = asOptionalFiniteNumber(pt.facingDeg, `spawnPoints[${index}].facingDeg`);
    const defaultFormation = pt.defaultFormation === 'spread' ? 'spread' : 'compact';
    return Object.freeze({
      ...pt,
      id,
      x,
      y,
      ...(rawName ? { name: rawName } : {}),
      ...(rawLabel ? { label: rawLabel } : {}),
      radiusMeters,
      ...(facingRaw !== null ? { facingDeg: ((facingRaw % 360) + 360) % 360 } : {}),
      defaultFormation,
      ...(pt.elevationMeters !== undefined ? { elevationMeters: asOptionalFiniteNumber(pt.elevationMeters, `spawnPoints[${index}].elevationMeters`) ?? 0 } : {}),
    });
  }));
}

function normalizeZRange(rawRange, label) {
  if (rawRange === undefined || rawRange === null) return undefined;
  if (!Array.isArray(rawRange) || rawRange.length !== 2) {
    throw new TypeError(`Invalid MapPackage: ${label} must be [zMin, zMax]`);
  }
  const zMin = Number(rawRange[0]);
  const zMax = Number(rawRange[1]);
  if (!Number.isFinite(zMin) || !Number.isFinite(zMax) || zMax <= zMin) {
    throw new TypeError(`Invalid MapPackage: ${label} must satisfy zMin < zMax`);
  }
  return Object.freeze([zMin, zMax]);
}

function normalizeFloorBaseImage(rawBaseImage, label) {
  if (rawBaseImage === undefined || rawBaseImage === null) return undefined;
  if (typeof rawBaseImage === 'string') {
    const trimmed = rawBaseImage.trim();
    return trimmed || undefined;
  }
  if (typeof rawBaseImage === 'object' && !Array.isArray(rawBaseImage)) {
    const assetRef = asNonEmptyString(rawBaseImage.assetRef ?? rawBaseImage.href ?? rawBaseImage.url, `${label}.assetRef`);
    const cutoutPolygon = rawBaseImage.cutoutPolygon === undefined || rawBaseImage.cutoutPolygon === null
      ? undefined
      : normalizeNavigationPolygon(rawBaseImage.cutoutPolygon, `${label}.cutoutPolygon`);
    const bounds = Array.isArray(rawBaseImage.bounds) && rawBaseImage.bounds.length === 2
      ? Object.freeze(rawBaseImage.bounds.map(pt => Object.freeze([Number(pt[0]), Number(pt[1])])))
      : undefined;
    return Object.freeze({
      assetRef,
      ...(bounds ? { bounds } : {}),
      ...(cutoutPolygon ? { cutoutPolygon } : {}),
    });
  }
  throw new TypeError(`Invalid MapPackage: ${label} must be a string or object`);
}

function normalizeFloorSlab(rawSlab, label) {
  if (rawSlab === undefined || rawSlab === null) return undefined;
  if (!rawSlab || typeof rawSlab !== 'object' || Array.isArray(rawSlab)) {
    throw new TypeError(`Invalid MapPackage: ${label} must be an object`);
  }
  const polygon = normalizeNavigationPolygon(rawSlab.polygon, `${label}.polygon`);
  if (!polygon) throw new TypeError(`Invalid MapPackage: ${label}.polygon requires at least 3 points`);
  const hardness = asOptionalFiniteNumber(rawSlab.hardness, `${label}.hardness`) ?? 5;
  const regions = rawSlab.regions;
  if (regions != null && (!Array.isArray(regions) || !regions.length || regions.length > 2000))
    throw new TypeError('Invalid floor slab regions');
  const hp = asOptionalFiniteNumber(rawSlab.hp, `${label}.hp`) ?? 30;
  const ruinAssetRef = typeof rawSlab.ruinAssetRef === 'string' && rawSlab.ruinAssetRef.trim()
    ? rawSlab.ruinAssetRef.trim()
    : undefined;
  return Object.freeze({
    polygon,
    ...(regions ? {regions:Object.freeze(regions.map((r,i) => {
      const part = normalizeNavigationPolygon(r,`${label}.regions[${i}]`);
      if (!part) throw new TypeError('Invalid floor slab region');
      return part;
    }))} : {}),
    hardness: Math.max(0, hardness),
    hp: Math.max(1, hp),
    ...(ruinAssetRef ? { ruinAssetRef } : {}),
  });
}

function normalizeFloors(rawFloors) {
  if (rawFloors === undefined || rawFloors === null) return undefined;
  if (!Array.isArray(rawFloors)) {
    throw new TypeError('Invalid MapPackage: floors must be an array');
  }
  const seenIds = new Set();
  return Object.freeze(rawFloors.map((floor, index) => {
    if (!floor || typeof floor !== 'object' || Array.isArray(floor)) {
      throw new TypeError(`Invalid MapPackage: floors[${index}] must be an object`);
    }
    const id = asNonEmptyString(floor.id, `floors[${index}].id`);
    if (seenIds.has(id)) {
      throw new TypeError(`Invalid MapPackage: duplicate floor id "${id}"`);
    }
    seenIds.add(id);
    const label = typeof floor.label === 'string' && floor.label.trim()
      ? floor.label.trim()
      : (typeof floor.name === 'string' && floor.name.trim() ? floor.name.trim() : id);
    const name = typeof floor.name === 'string' && floor.name.trim() ? floor.name.trim() : label;
    const rawKind = typeof floor.kind === 'string' && floor.kind.trim() ? floor.kind.trim().toLowerCase() : '';
    const isRoof = floor.isRoof === true || rawKind === 'roof' || (!rawKind && (/roof/i.test(id) || name.includes('屋顶')));
    const kind = isRoof ? 'roof' : (rawKind === 'basement' ? 'basement' : 'floor');
    const floorIndex = Number.isInteger(floor.floorIndex) ? floor.floorIndex : index;
    const baseElevationMeters = asOptionalFiniteNumber(
      floor.baseElevationMeters,
      `floors[${index}].baseElevationMeters`,
    ) ?? 0;
    const zRange = normalizeZRange(floor.zRange, `floors[${index}].zRange`);
    const baseImage = normalizeFloorBaseImage(floor.baseImage, `floors[${index}].baseImage`);
    const cutoutPolygon = floor.cutoutPolygon === undefined || floor.cutoutPolygon === null
      ? undefined
      : normalizeNavigationPolygon(floor.cutoutPolygon, `floors[${index}].cutoutPolygon`);
    const floorSlab = normalizeFloorSlab(floor.floorSlab, `floors[${index}].floorSlab`);
    let roofAutoHideZones;
    if (floor.roofAutoHideZones !== undefined && floor.roofAutoHideZones !== null) {
      if (!Array.isArray(floor.roofAutoHideZones)) {
        throw new TypeError(`Invalid MapPackage: floors[${index}].roofAutoHideZones must be an array`);
      }
      roofAutoHideZones = Object.freeze(floor.roofAutoHideZones.map((zone, zoneIndex) => {
        if (Array.isArray(zone)) {
          const poly = normalizeNavigationPolygon(zone, `floors[${index}].roofAutoHideZones[${zoneIndex}]`);
          if (!poly) {
            throw new TypeError(`Invalid MapPackage: floors[${index}].roofAutoHideZones[${zoneIndex}] requires at least 3 points`);
          }
          return poly;
        }
        const poly = normalizeNavigationPolygon(zone?.polygon, `floors[${index}].roofAutoHideZones[${zoneIndex}].polygon`);
        if (!poly) {
          throw new TypeError(`Invalid MapPackage: floors[${index}].roofAutoHideZones[${zoneIndex}] requires at least 3 points`);
        }
        const zoneId = typeof zone?.id === 'string' && zone.id.trim()
          ? zone.id.trim()
          : `${id}-zone-${zoneIndex + 1}`;
        const revealsFloorId = typeof zone?.revealsFloorId === 'string' && zone.revealsFloorId.trim()
          ? zone.revealsFloorId.trim()
          : undefined;
        return Object.freeze({
          id: zoneId,
          polygon: poly,
          ...(revealsFloorId ? { revealsFloorId } : {}),
        });
      }));
    }
    return Object.freeze({
      id,
      name,
      label,
      kind,
      isRoof,
      floorIndex,
      baseElevationMeters,
      defaultVisible: floor.defaultVisible !== false,
      ...(floor.isExteriorShared === true ? { isExteriorShared: true } : {}),
      ...(zRange ? { zRange } : {}),
      ...(baseImage ? { baseImage } : {}),
      ...(cutoutPolygon ? { cutoutPolygon } : {}),
      ...(floorSlab ? { floorSlab } : {}),
      ...(roofAutoHideZones ? { roofAutoHideZones } : {}),
    });
  }));
}

function normalizePortals(rawPortals, floors) {
  if (rawPortals === undefined || rawPortals === null) return undefined;
  if (!Array.isArray(rawPortals)) {
    throw new TypeError('Invalid MapPackage: portals must be an array');
  }
  const floorIdSet = Array.isArray(floors) ? new Set(floors.map((f) => f.id)) : null;
  const seenIds = new Set();
  return Object.freeze(rawPortals.map((portal, index) => {
    if (!portal || typeof portal !== 'object' || Array.isArray(portal)) {
      throw new TypeError(`Invalid MapPackage: portals[${index}] must be an object`);
    }
    const id = asNonEmptyString(portal.id, `portals[${index}].id`);
    if (seenIds.has(id)) {
      throw new TypeError(`Invalid MapPackage: duplicate portal id "${id}"`);
    }
    seenIds.add(id);
    const kind = asNonEmptyString(portal.kind, `portals[${index}].kind`);
    if (kind !== 'floor' && kind !== 'scene') {
      throw new TypeError(`Invalid MapPackage: portals[${index}].kind must be "floor" or "scene"`);
    }
    const x = Number(portal.x);
    const y = Number(portal.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new TypeError(`Invalid MapPackage: portals[${index}] coordinates must be finite`);
    }
    const radiusRaw = asOptionalFiniteNumber(portal.radiusMeters, `portals[${index}].radiusMeters`);
    const radiusMeters = radiusRaw !== null && radiusRaw > 0 ? radiusRaw : 2.2;
    const name = typeof portal.name === 'string' && portal.name.trim() ? portal.name.trim() : id;
    const label = typeof portal.label === 'string' && portal.label.trim() ? portal.label.trim() : name;
    const floorId = typeof portal.floorId === 'string' && portal.floorId.trim()
      ? portal.floorId.trim()
      : (floorIdSet ? 'L4-1' : undefined);
    const doorId = typeof portal.doorId === 'string' && portal.doorId.trim() ? portal.doorId.trim() : undefined;
    const returnLabel = typeof portal.returnLabel === 'string' && portal.returnLabel.trim() ? portal.returnLabel.trim() : undefined;
    const buildingId = typeof portal.buildingId === 'string' && portal.buildingId.trim() ? portal.buildingId.trim() : undefined;
    const instanceKey = typeof portal.instanceKey === 'string' && portal.instanceKey.trim() ? portal.instanceKey.trim() : undefined;
    const common = {
      id,
      kind,
      name,
      label,
      x,
      y,
      radiusMeters,
      bidirectional: portal.bidirectional === true,
      ...(floorId ? { floorId } : {}),
      ...(portal.locked === true ? { locked: true } : {}),
      ...(doorId ? { doorId } : {}),
      ...(returnLabel ? { returnLabel } : {}),
      ...(buildingId ? { buildingId } : {}),
      ...(instanceKey ? { instanceKey } : {}),
    };
    if (kind === 'floor') {
      const targetFloorId = asNonEmptyString(portal.targetFloorId, `portals[${index}].targetFloorId`);
      if (floorIdSet && !floorIdSet.has(targetFloorId)) {
        throw new TypeError(`Invalid MapPackage: portals[${index}].targetFloorId "${targetFloorId}" is not declared in floors`);
      }
      const targetX = Number(portal.targetX);
      const targetY = Number(portal.targetY);
      if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) {
        throw new TypeError(`Invalid MapPackage: portals[${index}] targetX/targetY must be finite`);
      }
      const targetElevationMeters = asOptionalFiniteNumber(
        portal.targetElevationMeters,
        `portals[${index}].targetElevationMeters`,
      );
      const targetFloor = Array.isArray(floors) ? floors.find((f) => f.id === targetFloorId) : null;
      const width = portal.stair === true && portal.widthMeters != null
        ? asOptionalFiniteNumber(portal.widthMeters, `portals[${index}].widthMeters`) : null;
      if (portal.stair && ((floorIdSet && !floorIdSet.has(floorId)) || targetFloorId === floorId ||
          (width !== null && !(width > 0)) || (targetX === x && targetY === y))) {
        throw new TypeError(`Invalid MapPackage: portals[${index}] requires distinct stair landings and positive widthMeters`);
      }
      return Object.freeze({
        ...common,
        ...(portal.stair === true ? { stair: true } : {}),
        ...(width !== null ? { widthMeters: width } : {}),
        ...(portal.stair === true && typeof portal.stairFeatureId === 'string' ? { stairFeatureId:portal.stairFeatureId } : {}),
        targetFloorId,
        targetX,
        targetY,
        targetElevationMeters: targetElevationMeters ?? targetFloor?.baseElevationMeters ?? 0,
      });
    }
    const optStr = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const targetMapId = optStr(portal.targetMapId);
    const targetSceneId = optStr(portal.targetSceneId);
    const targetSceneKey = optStr(portal.targetSceneKey);
    const templateMapId = optStr(portal.templateMapId);
    const templateSceneKey = optStr(portal.templateSceneKey);
    const templateId = optStr(portal.templateId);
    const spawnMode = optStr(portal.spawnMode);
    if (!targetMapId && !targetSceneId && !targetSceneKey && !templateMapId && !templateSceneKey) {
      throw new TypeError(`Invalid MapPackage: portals[${index}].targetMapId is required`);
    }
    const targetSpawnId = optStr(portal.targetSpawnId ?? portal.targetSpawnPointId);
    const targetSpawnPointId = optStr(portal.targetSpawnPointId ?? portal.targetSpawnId);
    const targetFloorId = optStr(portal.targetFloorId);
    const targetX = asOptionalFiniteNumber(portal.targetX, `portals[${index}].targetX`);
    const targetY = asOptionalFiniteNumber(portal.targetY, `portals[${index}].targetY`);
    const targetElevationMeters = asOptionalFiniteNumber(
      portal.targetElevationMeters,
      `portals[${index}].targetElevationMeters`,
    );
    return Object.freeze({
      ...common,
      ...(targetMapId ? { targetMapId } : {}),
      ...(targetSceneId ? { targetSceneId } : {}),
      ...(targetSceneKey ? { targetSceneKey } : {}),
      ...(templateMapId ? { templateMapId } : {}),
      ...(templateSceneKey ? { templateSceneKey } : {}),
      ...(templateId ? { templateId } : {}),
      ...(spawnMode ? { spawnMode } : {}),
      ...(targetSpawnId ? { targetSpawnId } : {}),
      ...(targetSpawnPointId ? { targetSpawnPointId } : {}),
      ...(targetFloorId ? { targetFloorId } : {}),
      ...(targetX !== null ? { targetX } : {}),
      ...(targetY !== null ? { targetY } : {}),
      ...(targetElevationMeters !== null ? { targetElevationMeters } : {}),
    });
  }));
}

export function resolveFeatureFloorId(feature, fallback = 'L4-1') {
  const value = typeof feature?.floorId === 'string' ? feature.floorId.trim() : '';
  return value || fallback;
}

const preparedMapPackages = new WeakSet();

// Receipt for the plain, frozen object produced here, never a caller's Proxy.
export function isPreparedMapPackage(value) {
  return Boolean(value && typeof value === 'object' && preparedMapPackages.has(value));
}

export function prepareMapPackage(rawPackage, { source = 'unknown' } = {}) {
  if (!rawPackage || typeof rawPackage !== 'object') throw new TypeError('Invalid MapPackage: object expected');
  rawPackage = applySurfaceLayers(rawPackage);
  const id = asNonEmptyString(rawPackage.id ?? rawPackage.mapId, 'id');
  const version = asNonEmptyString(rawPackage.version ?? rawPackage.mapVersion, 'version');
  const width = asPositiveNumber(rawPackage.width, 'width');
  const height = asPositiveNumber(rawPackage.height, 'height');
  const render = typeof rawPackage.createSvg === 'function'
    ? rawPackage.createSvg
    : typeof rawPackage.svg === 'string'
      ? () => rawPackage.svg
      : null;
  if (!render) throw new TypeError('Invalid MapPackage: createSvg() or svg markup is required');

  const destructibleCategories = new Set(
    Array.isArray(rawPackage.destructibleCategories) ? rawPackage.destructibleCategories.map(String) : [],
  );
  const sourceFeatures = Array.isArray(rawPackage.features) ? rawPackage.features : [];
  const normalized = sourceFeatures.map((feature, index) => normalizeFeature(feature, index, destructibleCategories));
  const byId = new Map(normalized.map(feature => [feature.id, feature]));
  if (byId.size !== normalized.length) throw new TypeError('Invalid MapPackage: feature IDs must be unique');
  const features = Object.freeze(normalized.map(feature => fitHostedOpening(feature, byId)));

  const layerPlan = normalizeLayerPlan(rawPackage);
  const featureTaxonomy = normalizeFeatureTaxonomy(rawPackage);
  const svg = typeof rawPackage.svg === 'string' ? rawPackage.svg : render();
  if (!String(svg).includes('<svg')) throw new TypeError('Invalid MapPackage: renderer did not return SVG markup');
  const occlusionShapes = normalizeOcclusionShapes(rawPackage.occlusionShapes);
  resolveEffectiveOcclusionShapes({ features, occlusionShapes });
  const ruins = normalizeRuinsAssets(rawPackage.artAssets?.ruins);
  const terrainElevationZones = normalizeTerrainElevationZones(rawPackage.terrainElevationZones);
  const liquidBodies = rawPackage.liquidBodies === undefined ? undefined : normalizeLiquidBodies(rawPackage.liquidBodies);
  const spawnPoints = normalizeSpawnPoints(rawPackage.spawnPoints);
  const floors = normalizeFloors(rawPackage.floors);
  const difficultTerrainZones = normalizeDifficultTerrainZones(rawPackage.difficultTerrainZones, floors, width, height);
  const portals = normalizePortals(rawPackage.portals, floors);

  const prepared = Object.freeze({
    ...rawPackage,
    id,
    version,
    width,
    height,
    packageFormat: MAP_PACKAGE_FORMAT,
    mapPackageApiVersion: MAP_PACKAGE_API_VERSION,
    source: String(source),
    layerPlan,
    logicalLayers: Object.freeze(layerPlan.map((entry) => entry.id)),
    featureTaxonomy,
    features,
    ...(rawPackage.viewpoints === undefined ? {} : { viewpoints: normalizeViewpoints(rawPackage.viewpoints, width, height) }),
    ...(ruins === undefined ? {} : { artAssets: Object.freeze({ ...rawPackage.artAssets, ruins }) }),
    ...(terrainElevationZones === undefined ? {} : { terrainElevationZones }),
    ...(difficultTerrainZones === undefined ? {} : { difficultTerrainZones }),
    ...(liquidBodies === undefined ? {} : { liquidBodies }),
    ...(spawnPoints === undefined ? {} : { spawnPoints }),
    ...(floors === undefined ? {} : { floors }),
    ...(portals === undefined ? {} : { portals }),
    occlusionShapes,
    lights: Object.freeze((Array.isArray(rawPackage.lights) ? rawPackage.lights : []).map(normalizeLightDescriptor)),
    featureCount: features.length,
    svg,
    createSvg: render,
  });
  preparedMapPackages.add(prepared);
  return prepared;
}

export function mapPackageCapabilities(mapPackage) {
  const features = Array.isArray(mapPackage?.features) ? mapPackage.features : [];
  return Object.freeze({
    featureCount: features.length,
    interactiveCount: features.filter((feature) => feature.capabilities?.interactive).length,
    destructibleCount: features.filter((feature) => feature.capabilities?.destructible).length,
    enterableCount: features.filter((feature) => feature.capabilities?.enterable).length,
    openableCount: features.filter((feature) => feature.capabilities?.openable).length,
    navigationObstacleCount: features.filter((feature) => feature.capabilities?.navigation?.blocks).length,
    heightAwareObstacleCount: features.filter((feature) => Number.isFinite(feature.capabilities?.navigation?.blockingHeightMeters)).length,
  });
}
