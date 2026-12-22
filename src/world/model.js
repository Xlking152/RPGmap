import { canonicalAttackAreas } from './attack-anchors.js';
import { normalizeActorDocument } from '../actor/index.js';
import { removeStaleItemLights } from '../actor/item-light.js';
import { createInitialActorDelta, normalizeActorDelta } from '../token/actor.js';
import { normalizeTokenAccess } from '../token/access.js';
import { normalizeTokenLight } from '../token/model.js';
import { normalizeFogState } from '../vision/fog.js';
import { normalizeOcclusionShapes } from '../vision/occlusion-model.js';
import { normalizeAmbientMode, normalizeMaxVisionMeters, normalizeSceneLights } from '../vision/lighting-model.js';
import { normalizeLightweightMarker } from '../marker/model.js';
import { normalizeFeatureStateRecords } from './feature-states.js';
import { WORLD_SCHEMA_VERSION, WORLD_STATE_KEY } from './constants.js';
import { STATUS_SCHEMA_VERSION } from '../status/model.js';
import { assertTemplateLibrary } from '../library/model.js';
import { normalizeMovementBudget, normalizeMovementState } from '../movement/model.js';
import { normalizeJournalCollection } from '../journal/model.js';
import { cloneWithReplacements } from '../engine/detached-metadata.js';
import { createDefaultSceneSettings } from './scene-defaults.js';

export { WORLD_SCHEMA_VERSION, WORLD_STATE_KEY } from './constants.js';

const clone = structuredClone;

function text(value, fallback = '') {
  const result = typeof value === 'string' ? value.trim() : '';
  return result || fallback;
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function id(value, fallback = '') {
  return text(value == null ? '' : String(value), fallback).slice(0, 160);
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

function rulesetStatusDefinitions(value, ruleset) {
  const source = array(value);
  const builtIns = array(ruleset?.statuses?.definitions).map(definition => ({ ...clone(definition), builtIn: true }));
  if (!builtIns.length) return clone(source);
  const builtInIds = new Set(builtIns.map(definition => String(definition.id)));
  const custom = source
    .filter(definition => definition && !builtInIds.has(String(definition.id)))
    .map(definition => ({ ...clone(definition), builtIn: false }));
  return [...builtIns, ...custom];
}

function mapMetadata(mapPackage = {}) {
  const manifest = object(mapPackage.manifest);
  const mapId = id(mapPackage.mapId ?? mapPackage.id ?? manifest.mapId ?? manifest.id, 'default-map');
  const version = text(mapPackage.mapVersion ?? mapPackage.version ?? manifest.mapVersion ?? manifest.version, '1');
  return { id: mapId, version };
}

function runtimeEntityState(state) {
  return object(state?.preferences?.entitySystem);
}

function sceneIdForMap(mapId) {
  const slug = String(mapId || 'default-map').replace(/[^A-Za-z0-9._:-]+/g, '-').slice(0, 120);
  return `scene-${slug || 'default'}`;
}

function normalizeWorldToken(raw, actorIds, { rawActorsById = new Map(), actorsById = new Map(), ruleset = null } = {}) {
  const token = object(raw);
  const tokenId = id(token.id);
  const actorId = id(token.actorId);
  if (!tokenId || !actorId || !actorIds.has(actorId)) return null;
  const placement = token.placement === 'feature' || token.featureId != null ? 'feature' : 'map';
  const actor = actorsById.get(actorId) || rawActorsById.get(actorId) || null;
  const access = normalizeTokenAccess(token, { actor });
  const actorLink = access.actorLink === false ? false : token.actorLink !== false;
  let actorDelta = null;
  if (!actorLink && actor) {
    actorDelta = token.actorDelta && typeof token.actorDelta === 'object' && !Array.isArray(token.actorDelta)
      ? normalizeActorDelta(actor, token.actorDelta, { ruleset })
      : createInitialActorDelta(actor, { ruleset });
  }
  const extension = clone(token);
  delete extension.hidden;
  const normalizedFloorId = typeof token.floorId === 'string' && token.floorId.trim()
    ? token.floorId.trim()
    : undefined;
  delete extension.floorId;
  const maxVisionOverride = token.maxVisionMeters !== undefined && token.maxVisionMeters !== null
    && Number.isFinite(Number(token.maxVisionMeters)) && Number(token.maxVisionMeters) > 0
    ? Number(token.maxVisionMeters)
    : undefined;
  delete extension.maxVisionMeters;
  return {
    ...extension,
    id: tokenId,
    actorId,
    actorLink,
    actorDelta,
    placement,
    x: placement === 'map' ? finite(token.x, 0) : null,
    y: placement === 'map' ? finite(token.y, 0) : null,
    featureId: placement === 'feature' ? id(token.featureId) : null,
    diameterMeters: Math.max(0.1, finite(token.diameterMeters ?? token.size, 1)),
    rotation: finite(token.rotation, 0),
    elevationMeters: finite(token.elevationMeters, 0),
    ...(normalizedFloorId ? { floorId: normalizedFloorId } : {}),
    ...(maxVisionOverride !== undefined ? { maxVisionMeters: maxVisionOverride } : {}),
    movement: normalizeMovementState(token.movement),
    light: normalizeTokenLight(token.light),
    controllerUserIds: access.controllerUserIds,
    visibility: access.visibility,
    vision: access.vision,
    locked: token.locked === true,
    showName: token.showName !== false,
    effects: clone(array(token.effects)),
    ...(Array.isArray(token.auras) ? { auras: clone(token.auras) } : {}),
  };
}

function normalizeScene(raw, {
  mapPackage = null,
  actorIds = new Set(),
  rawActorsById = new Map(),
  actorsById = new Map(),
  ruleset = null,
} = {}) {
  const source = object(raw);
  const fallbackMap = mapMetadata(mapPackage || {});
  const mapRef = object(source.mapPackage);
  const mapId = id(mapRef.id ?? mapRef.mapId, fallbackMap.id);
  const mapVersion = text(mapRef.version ?? mapRef.mapVersion, fallbackMap.version);
  const settingDefaults = createDefaultSceneSettings();
  const seen = new Set();
  const tokens = [];
  for (const candidate of array(source.tokens)) {
    const token = normalizeWorldToken(candidate, actorIds, { rawActorsById, actorsById, ruleset });
    if (!token || seen.has(token.id)) continue;
    seen.add(token.id);
    tokens.push(token);
  }
  const authoredLights = mapId === fallbackMap.id && mapVersion === fallbackMap.version
    ? mapPackage?.lights?.filter(light => light?.state !== undefined && light.enabled !== false) : null;
  const normalizedLights = Array.isArray(source.lights)
    ? normalizeSceneLights(source.lights)
    : authoredLights?.length ? normalizeSceneLights(authoredLights) : undefined;
  const normalizedLighting = source.lighting && typeof source.lighting === 'object' && !Array.isArray(source.lighting)
    ? {
        ambientMode: normalizeAmbientMode(source.lighting.ambientMode, 'bright'),
        ...(source.lighting.defaultMaxVisionMeters !== undefined
          ? { defaultMaxVisionMeters: normalizeMaxVisionMeters(source.lighting.defaultMaxVisionMeters) }
          : {}),
      }
    : (typeof source.lighting === 'string' ? { ambientMode: normalizeAmbientMode(source.lighting, 'bright') } : undefined);
  const normalizedDefaultMaxVision = source.defaultMaxVisionMeters !== undefined && source.defaultMaxVisionMeters !== null
    ? normalizeMaxVisionMeters(source.defaultMaxVisionMeters)
    : undefined;
  return cloneWithReplacements(source, {
    id: id(source.id, sceneIdForMap(mapId)),
    name: text(source.name, text(mapPackage?.title ?? mapPackage?.name, mapId)),
    mapPackage: { ...clone(mapRef), id: mapId, version: mapVersion },
    tokens,
    markers: array(source.markers).map(marker => normalizeLightweightMarker(marker)).filter(marker => marker.id),
    attackAreas: canonicalAttackAreas(source.attackAreas),
    sceneEvents: clone(array(source.sceneEvents)),
    featureStates: normalizeFeatureStateRecords(source.featureStates),
    occlusionShapes: [...normalizeOcclusionShapes(source.occlusionShapes)],
    ...(normalizedLights !== undefined ? { lights: normalizedLights } : {}),
    ...(normalizedLighting !== undefined ? { lighting: normalizedLighting } : {}),
    ...(normalizedDefaultMaxVision !== undefined ? { defaultMaxVisionMeters: normalizedDefaultMaxVision } : {}),
    fog: normalizeFogState(source.fog),
    settings: {
      ...clone(object(source.settings)),
      gridVisible: (source.settings?.gridVisible ?? settingDefaults.gridVisible) !== false,
      lineOfSightEnabled: (source.settings?.lineOfSightEnabled ?? settingDefaults.lineOfSightEnabled) === true,
      movementBudgetMetersPerTurn: normalizeMovementBudget(source.settings?.movementBudgetMetersPerTurn ?? settingDefaults.movementBudgetMetersPerTurn),
      defaultDoorInteractionRangeMeters: Math.max(0, finite(source.settings?.defaultDoorInteractionRangeMeters, settingDefaults.defaultDoorInteractionRangeMeters)),
    },
  });
}

export function normalizeWorldV2(raw, { mapPackage = null, ruleset = null } = {}) {
  const source = object(raw);
  assertTemplateLibrary(source.templateLibrary);
  const rawActors = array(source.actors).filter(Boolean);
  const actors = rawActors
    .map(actor => normalizeActorDocument(actor, ruleset ? { ruleset } : {}));
  for (const actor of actors) removeStaleItemLights(actor);
  const actorIds = new Set(actors.map(actor => id(actor?.id)).filter(Boolean));
  const rawActorsById = new Map(rawActors.map(actor => [id(actor?.id), actor]));
  const actorsById = new Map(actors.map(actor => [id(actor?.id), actor]));
  const scenes = array(source.scenes).map(scene => normalizeScene(scene, {
    mapPackage, actorIds, rawActorsById, actorsById, ruleset,
  }));
  const fallbackMap = mapMetadata(mapPackage || {});
  if (!scenes.length) {
    scenes.push(normalizeScene({
      id: sceneIdForMap(fallbackMap.id),
      mapPackage: fallbackMap,
    }, { mapPackage, actorIds, rawActorsById, actorsById, ruleset }));
  }
  const sceneIds = new Set(scenes.map(scene => scene.id));
  const activeSceneId = sceneIds.has(id(source.activeSceneId)) ? id(source.activeSceneId) : scenes[0].id;
  const rulesetRef = object(source.ruleset);
  const now = new Date().toISOString();
  const rulesetDefaultUnit = ruleset?.metadata?.defaultDistanceUnit;
  const worldSettings = object(source.settings);
  const nextWorldSettings = (rulesetDefaultUnit === 'ft' || rulesetDefaultUnit === 'm')
    && worldSettings.distanceUnit !== 'ft' && worldSettings.distanceUnit !== 'm'
    ? { ...clone(worldSettings), distanceUnit: rulesetDefaultUnit }
    : (Object.keys(worldSettings).length ? clone(worldSettings) : undefined);
  return cloneWithReplacements(source, {
    schemaVersion: WORLD_SCHEMA_VERSION,
    id: id(source.id, 'world-default'),
    name: text(source.name, `${text(ruleset?.title, 'RPGmap')} World`),
    ruleset: {
      ...clone(rulesetRef),
      id: id(rulesetRef.id, id(ruleset?.id, 'infinite-horror')),
      version: text(rulesetRef.version, text(ruleset?.version, '1.0.0')),
    },
    ...(nextWorldSettings ? { settings: nextWorldSettings } : {}),
    activeSceneId,
    actors,
    statusDefinitions: rulesetStatusDefinitions(source.statusDefinitions, ruleset),
    journals: normalizeJournalCollection(source.journals),
    scenes,
    createdAt: text(source.createdAt, now),
    updatedAt: text(source.updatedAt, now),
  });
}

export function activeWorldScene(world) {
  const normalized = object(world);
  return array(normalized.scenes).find(scene => String(scene?.id) === String(normalized.activeSceneId))
    || array(normalized.scenes)[0]
    || null;
}

/**
 * Construct a new World from the modern reducer shell. Legacy Character input
 * is converted before this boundary by src/legacy/save-v2.js.
 */
export function createWorldV2FromRuntimeState(state, { mapPackage, ruleset, worldId = 'world-default', worldName = '' } = {}) {
  const entity = runtimeEntityState(state);
  const actors = array(entity.actors).filter(Boolean)
    .map(actor => normalizeActorDocument(actor, ruleset ? { ruleset } : {}));
  const actorIds = new Set(actors.map(actor => id(actor?.id)).filter(Boolean));
  const tokens = array(entity.tokens)
    .map(token => normalizeWorldToken(token, actorIds, {
      rawActorsById: new Map(actors.map(actor => [id(actor?.id), actor])),
      actorsById: new Map(actors.map(actor => [id(actor?.id), actor])),
      ruleset,
    }))
    .filter(Boolean);
  const mapRef = mapMetadata(mapPackage || {});
  const sceneId = sceneIdForMap(mapRef.id);
  const now = new Date().toISOString();
  return normalizeWorldV2({
    schemaVersion: WORLD_SCHEMA_VERSION,
    id: worldId,
    name: worldName || `${text(ruleset?.title, 'RPGmap')} World`,
    ruleset: { id: ruleset?.id, version: ruleset?.version },
    activeSceneId: sceneId,
    actors,
    statusDefinitions: clone(array(entity.statusDefinitions)),
    journals: [],
    scenes: [{
      id: sceneId,
      name: text(mapPackage?.title ?? mapPackage?.name, mapRef.id),
      mapPackage: mapRef,
      ...(mapPackage?.lighting ? { lighting: clone(mapPackage.lighting) } : {}),
      tokens,
      markers: clone(array(state?.markers)),
      attackAreas: canonicalAttackAreas(state?.attackAreas),
      sceneEvents: clone(array(state?.sceneEvents)),
      featureStates: {},
      fog: normalizeFogState(),
      settings: { gridVisible: state?.preferences?.gridVisible !== false },
    }],
    createdAt: now,
    updatedAt: now,
  }, { mapPackage, ruleset });
}

/** Compatibility helper retained for old callers. Runtime projections are
 * read-only; only new-World creation may seed canonical data from a projection. */
export function synchronizeWorldV2FromRuntimeState(state, { mapPackage, ruleset, existingWorld = null } = {}) {
  const base = existingWorld || state?.preferences?.[WORLD_STATE_KEY];
  if (!base) return createWorldV2FromRuntimeState(state, { mapPackage, ruleset });
  return normalizeWorldV2(base, { mapPackage, ruleset });
}

function runtimeTokenFromWorld(token) {
  return {
    ...clone(token),
    id: token.id,
    actorId: token.actorId,
    actorLink: token.actorLink !== false,
    actorDelta: token.actorDelta ? clone(token.actorDelta) : null,
    placement: token.placement,
    x: token.placement === 'map' ? finite(token.x, 0) : null,
    y: token.placement === 'map' ? finite(token.y, 0) : null,
    featureId: token.placement === 'feature' ? token.featureId : null,
    diameterMeters: token.diameterMeters,
    rotation: token.rotation,
    elevationMeters: token.elevationMeters,
    movement: clone(token.movement),
    light: clone(token.light),
    controllerUserIds: clone(token.controllerUserIds || []),
    visibility: clone(token.visibility || {}),
    vision: clone(token.vision || {}),
    locked: token.locked,
    showName: token.showName,
    effects: clone(array(token.effects)),
    ...(Array.isArray(token.auras) ? { auras: clone(token.auras) } : {}),
  };
}

export function projectWorldV2ToRuntimeState(state, rawWorld, { mapPackage, ruleset } = {}) {
  const world = normalizeWorldV2(rawWorld, { mapPackage, ruleset });
  const scene = activeWorldScene(world);
  if (!scene) return clone(state);
  const currentMap = mapMetadata(mapPackage || {});
  if (scene.mapPackage.id !== currentMap.id || scene.mapPackage.version !== currentMap.version) {
    const error = new Error(`Scene ${scene.id} requires MapPackage ${scene.mapPackage.id}@${scene.mapPackage.version}; current runtime loaded ${currentMap.id}@${currentMap.version}`);
    error.code = 'world_scene_map_reload_required';
    throw error;
  }
  const actorIds = new Set(world.actors.map(actor => String(actor?.id)));
  const tokens = scene.tokens.filter(token => actorIds.has(String(token.actorId)));
  const entitySystem = cloneWithReplacements(object(state?.preferences?.entitySystem), {
    schemaVersion: STATUS_SCHEMA_VERSION,
    statusDefinitions: clone(world.statusDefinitions),
    actors: clone(world.actors),
    tokens: tokens.map(runtimeTokenFromWorld),
  });
  const preferences = cloneWithReplacements(state?.preferences || {}, {
    gridVisible: scene.settings?.gridVisible !== false,
    featureStates: clone(scene.featureStates || {}),
    featureInteractions: undefined,
    entitySystem,
    [WORLD_STATE_KEY]: clone(world),
  }, { preserveContainer: true });
  delete preferences.featureInteractions;
  const next = cloneWithReplacements(state || {}, {
    mapId: currentMap.id,
    mapVersion: currentMap.version,
    markers: clone(scene.markers),
    attackAreas: canonicalAttackAreas(scene.attackAreas),
    sceneEvents: clone(scene.sceneEvents),
    preferences,
  }, { preserveContainer: true });
  delete next.characters;
  return next;
}

export function attachWorldV2(state, world) {
  const next = clone(state || {});
  delete next.characters;
  next.preferences ||= {};
  next.preferences[WORLD_STATE_KEY] = clone(world);
  return next;
}

export function createEmptyWorldScene(world, { mapPackage, ruleset = null, id: sceneId, name = '' } = {}) {
  const normalized = normalizeWorldV2(world, { mapPackage, ruleset });
  const mapRef = mapMetadata(mapPackage || {});
  const candidate = id(sceneId, sceneIdForMap(`${mapRef.id}-${normalized.scenes.length + 1}`));
  if (normalized.scenes.some(scene => scene.id === candidate)) throw new Error(`Scene already exists: ${candidate}`);
  const scene = normalizeScene({
    id: candidate,
    name: name || `Scene ${normalized.scenes.length + 1}`,
    mapPackage: mapRef,
    ...(mapPackage?.lighting ? { lighting: clone(mapPackage.lighting) } : {}),
    tokens: [], markers: [], attackAreas: [], sceneEvents: [], featureStates: {}, fog: normalizeFogState(),
    settings: createDefaultSceneSettings(),
  }, { mapPackage, ruleset, actorIds: new Set(normalized.actors.map(actor => String(actor.id))) });
  return normalizeWorldV2({ ...normalized, scenes: [...normalized.scenes, scene], updatedAt: new Date().toISOString() }, { mapPackage, ruleset });
}
