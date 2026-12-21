import { normalizeOcclusionShapes, resolveEffectiveOcclusionShapes } from '../vision/occlusion-model.js';
import { normalizeRuinsAssets } from './ruins-assets.js';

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
  const passageTile = source.passageTile === 'road' || source.passageTile === 'open'
    ? source.passageTile
    : null;
  return Object.freeze({
    blocks: source.blocks === true,
    collisionGroup: typeof source.collisionGroup === 'string'
      ? source.collisionGroup.trim().slice(0, 64) || null
      : null,
    passableWhenOpen: source.passableWhenOpen === true,
    passableWhenDestroyed: source.passableWhenDestroyed == null
      ? defaultPassableWhenDestroyed : source.passableWhenDestroyed === true,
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
      ? (!explicitOccluder && navigation?.passableWhenOpen === true)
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
  const navigation = normalizeNavigationCapability(feature, declared, defaultPassableWhenDestroyed);
  const vision = normalizeVisionCapability(feature, declared, navigation);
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
  return Object.freeze({ ...feature, id, category, capabilities });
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

const preparedMapPackages = new WeakSet();

// Receipt for the plain, frozen object produced here, never a caller's Proxy.
export function isPreparedMapPackage(value) {
  return Boolean(value && typeof value === 'object' && preparedMapPackages.has(value));
}

export function prepareMapPackage(rawPackage, { source = 'unknown' } = {}) {
  if (!rawPackage || typeof rawPackage !== 'object') throw new TypeError('Invalid MapPackage: object expected');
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
  const features = Object.freeze(sourceFeatures.map((feature, index) => normalizeFeature(feature, index, destructibleCategories)));
  const featureIds = features.map((feature) => feature.id);
  if (new Set(featureIds).size !== featureIds.length) throw new TypeError('Invalid MapPackage: feature IDs must be unique');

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
    ...(liquidBodies === undefined ? {} : { liquidBodies }),
    ...(spawnPoints === undefined ? {} : { spawnPoints }),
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
