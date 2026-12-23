import { assertSceneTriggers } from '../scene/triggers.js';
import { validateGroups } from './scene-parties.js';
import { WORLD_SCHEMA_VERSION } from './constants.js';
import { assertFeatureStatePatch, isPlainObject } from './feature-states.js';
import { normalizeOcclusionShapes } from '../vision/occlusion-model.js';
import { AMBIENT_MODES, assertValidSceneLight, MAX_SCENE_LIGHTS } from '../vision/lighting-model.js';

const ACTOR_TYPES = new Set(['pc', 'monster', 'npc', 'summon', 'other']);
const VISIBILITY_MODES = new Set(['public', 'party', 'gm', 'users']);

function fail(message, code = 'invalid_world') {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`);
  return value;
}

function array(value, label) {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  return value;
}

function identifier(value, label) {
  const result = value == null ? '' : String(value).trim();
  if (!result) fail(`${label} requires an id`);
  return result;
}

function uniqueIds(items, label) {
  const seen = new Set();
  for (const [index, item] of array(items, label).entries()) {
    const value = identifier(object(item, `${label}[${index}]`).id, `${label}[${index}].id`);
    if (seen.has(value)) fail(`${label} contains duplicate id: ${value}`, 'duplicate_id');
    seen.add(value);
  }
  return seen;
}

function stringIds(value, label) {
  const seen = new Set();
  for (const [index, item] of array(value, label).entries()) {
    const id = identifier(item, `${label}[${index}]`);
    if (seen.has(id)) fail(`${label} contains duplicate id: ${id}`, 'duplicate_id');
    seen.add(id);
  }
}

function assertFog(value, label) {
  const fog = object(value, label);
  if (Number(fog.schemaVersion) !== 1 || Number(fog.cellSizeMeters) !== 5) fail(`${label} schema is incompatible`, 'fog_schema_incompatible');
  const parties = object(fog.exploredByParty, `${label}.exploredByParty`);
  for (const [partyId, record] of Object.entries(parties)) {
    identifier(partyId, `${label}.partyId`);
    const rows = object(object(record, `${label}.${partyId}`).rows, `${label}.${partyId}.rows`);
    for (const [rowId, spans] of Object.entries(rows)) {
      if (!/^\d+$/.test(rowId)) fail(`${label}.${partyId}.rows contains an invalid row`);
      let previousEnd = -2;
      for (const span of array(spans, `${label}.${partyId}.rows.${rowId}`)) {
        if (!Array.isArray(span) || span.length !== 2) fail(`${label} contains an invalid span`);
        const [start, end] = span.map(Number);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start <= previousEnd + 1) {
          fail(`${label} contains a non-canonical span`);
        }
        previousEnd = end;
      }
    }
  }
}

function assertCurrentActor(actor, label) {
  if (!ACTOR_TYPES.has(String(actor.type))) fail(`${label}.type is invalid`);
  if (actor.partyId !== null && typeof actor.partyId !== 'string') fail(`${label}.partyId must be a string or null`);
}

function assertCurrentToken(token, actor, label) {
  if (typeof token.actorLink !== 'boolean') fail(`${label}.actorLink must be boolean`);
  if (['monster', 'npc', 'summon'].includes(String(actor.type)) && token.actorLink !== false) fail(`${label} cannot link an independent Actor`, 'instance_link_forbidden');
  stringIds(token.controllerUserIds, `${label}.controllerUserIds`);
  const visibility = object(token.visibility, `${label}.visibility`);
  if (!VISIBILITY_MODES.has(String(visibility.mode))) fail(`${label}.visibility.mode is invalid`);
  stringIds(visibility.userIds, `${label}.visibility.userIds`);
  const vision = object(token.vision, `${label}.vision`);
  if (typeof vision.enabled !== 'boolean') fail(`${label}.vision.enabled must be boolean`);
  const legacyRange = Object.hasOwn(vision, 'rangeOverrideMeters');
  if (legacyRange && (Object.hasOwn(vision, 'preciseRangeOverrideMeters')
    || Object.hasOwn(vision, 'vagueRangeOverrideMeters'))) fail(`${label}.vision mixes range formats`);
  for (const field of legacyRange
    ? ['rangeOverrideMeters']
    : ['preciseRangeOverrideMeters', 'vagueRangeOverrideMeters']) {
    const value = Number(vision[field]);
    if (vision[field] !== null && (!Number.isFinite(value) || value < 0)) fail(`${label}.vision range is invalid`);
  }
  if (!legacyRange && vision.preciseRangeOverrideMeters !== null && vision.vagueRangeOverrideMeters !== null
    && Number(vision.vagueRangeOverrideMeters) < Number(vision.preciseRangeOverrideMeters)) {
    fail(`${label}.vision vague range cannot be smaller than precise range`);
  }
  stringIds(vision.overrideUserIds, `${label}.vision.overrideUserIds`);
  if (Object.hasOwn(token, 'hidden')) fail(`${label}.hidden is legacy-only`, 'legacy_token_hidden_forbidden');
  if (Object.hasOwn(token, 'elevationFt')) fail(`${label}.elevationFt is legacy-only`, 'legacy_height_forbidden');
  if (!Number.isFinite(Number(token.elevationMeters))) fail(`${label}.elevationMeters is invalid`);
}

function assertMarker(marker, label) {
  if (!['trap', 'target', 'area', 'note'].includes(String(marker.kind))) fail(`${label}.kind is invalid`);
  if (!Number.isFinite(Number(marker.x)) || !Number.isFinite(Number(marker.y))) fail(`${label} requires finite x/y`);
  stringIds(marker.controllerUserIds, `${label}.controllerUserIds`);
  const visibility = object(marker.visibility, `${label}.visibility`);
  if (!VISIBILITY_MODES.has(String(visibility.mode))) fail(`${label}.visibility.mode is invalid`);
  stringIds(visibility.userIds, `${label}.visibility.userIds`);
  if (marker.partyId !== null && typeof marker.partyId !== 'string') fail(`${label}.partyId must be a string or null`);
}

export function worldRulesetReference(rawWorld) {
  const world = object(rawWorld, 'worldV2');
  if (!world.ruleset || typeof world.ruleset !== 'object' || Array.isArray(world.ruleset)) {
    fail('worldV2.ruleset is required', 'world_ruleset_missing');
  }
  const reference = world.ruleset;
  const id = reference.id == null ? '' : String(reference.id).trim();
  const version = typeof reference.version === 'string' ? reference.version.trim() : '';
  if (!id || !version) fail('worldV2.ruleset id and version are required', 'world_ruleset_missing');
  return Object.freeze({ id, version });
}

export function assertWorldRuleset(rawWorld, ruleset) {
  const reference = worldRulesetReference(rawWorld);
  if (!ruleset?.id || String(ruleset.id) !== reference.id) {
    fail(`World requires ruleset ${reference.id}`, 'world_ruleset_reload_required');
  }
  if (String(ruleset.version || '') !== reference.version) {
    fail(
      `World requires ruleset ${reference.id} v${reference.version}; installed version is ${ruleset.version || '(missing)'}`,
      'ruleset_version_incompatible',
    );
  }
  return reference;
}

export function assertPersistedWorldV2(rawWorld, { acceptedSchemaVersions = [2, 3, WORLD_SCHEMA_VERSION] } = {}) {
  const world = object(rawWorld, 'worldV2');
  const accepted = new Set(acceptedSchemaVersions.map(Number));
  if (!accepted.has(Number(world.schemaVersion))) {
    fail(`worldV2.schemaVersion must be one of: ${[...accepted].join(', ')}`, 'world_schema_incompatible');
  }
  identifier(world.id, 'worldV2.id');
  worldRulesetReference(world);
  const actorIds = uniqueIds(world.actors, 'worldV2.actors');
  if (world.sceneRouting?.homeSceneId) validateGroups(world);
  const actorsById = new Map(world.actors.map(actor => [String(actor.id), actor]));
  if (Number(world.schemaVersion) === WORLD_SCHEMA_VERSION) {
    world.actors.forEach((actor, index) => assertCurrentActor(actor, `worldV2.actors[${index}]`));
  }
  const sceneIds = uniqueIds(world.scenes, 'worldV2.scenes');
  const activeSceneId = identifier(world.activeSceneId, 'worldV2.activeSceneId');
  if (!sceneIds.has(activeSceneId)) {
    fail(`worldV2.activeSceneId references missing Scene: ${activeSceneId}`, 'invalid_reference');
  }

  for (const [sceneIndex, rawScene] of world.scenes.entries()) {
    const scene = object(rawScene, `worldV2.scenes[${sceneIndex}]`);
    const mapPackage = object(scene.mapPackage, `worldV2.scenes[${sceneIndex}].mapPackage`);
    identifier(mapPackage.id, `worldV2.scenes[${sceneIndex}].mapPackage.id`);
    if (typeof mapPackage.version !== 'string' || !mapPackage.version.trim()) {
      fail(`worldV2.scenes[${sceneIndex}].mapPackage.version is required`);
    }
    assertSceneTriggers(scene);
    if (scene.featureStates !== undefined) {
      if (!isPlainObject(scene.featureStates)) fail(`worldV2.scenes[${sceneIndex}].featureStates must be an object`);
      for (const [featureId, state] of Object.entries(scene.featureStates)) {
        identifier(featureId, `worldV2.scenes[${sceneIndex}].featureStates key`);
        if (!isPlainObject(state)) fail(`worldV2.scenes[${sceneIndex}].featureStates.${featureId} must be an object`);
        assertFeatureStatePatch(state);
      }
    }
    if (scene.occlusionShapes !== undefined) normalizeOcclusionShapes(scene.occlusionShapes);
    if (scene.lights !== undefined) {
      if (!Array.isArray(scene.lights) || scene.lights.length > MAX_SCENE_LIGHTS) {
        fail(`worldV2.scenes[${sceneIndex}].lights must be an array of at most ${MAX_SCENE_LIGHTS} items`);
      }
      const lightIds = new Set();
      scene.lights.forEach((rawLight, lightIndex) => {
        const normalizedLight = assertValidSceneLight(rawLight, `worldV2.scenes[${sceneIndex}].lights[${lightIndex}]`);
        if (lightIds.has(normalizedLight.id)) {
          fail(`worldV2.scenes[${sceneIndex}].lights contains duplicate id: ${normalizedLight.id}`);
        }
        lightIds.add(normalizedLight.id);
      });
    }
    if (scene.lighting !== undefined) {
      if (typeof scene.lighting === 'string') {
        if (!['bright', 'normal', 'dim', 'dark'].includes(scene.lighting)) {
          fail(`worldV2.scenes[${sceneIndex}].lighting is invalid`);
        }
      } else {
        const lightingObj = object(scene.lighting, `worldV2.scenes[${sceneIndex}].lighting`);
        if (lightingObj.ambientMode !== undefined && !AMBIENT_MODES.includes(String(lightingObj.ambientMode))) {
          fail(`worldV2.scenes[${sceneIndex}].lighting.ambientMode is invalid`);
        }
        if (lightingObj.defaultMaxVisionMeters !== undefined
          && (!Number.isFinite(Number(lightingObj.defaultMaxVisionMeters)) || Number(lightingObj.defaultMaxVisionMeters) <= 0)) {
          fail(`worldV2.scenes[${sceneIndex}].lighting.defaultMaxVisionMeters must be positive`);
        }
      }
    }
    if (scene.defaultMaxVisionMeters !== undefined && scene.defaultMaxVisionMeters !== null
      && (!Number.isFinite(Number(scene.defaultMaxVisionMeters)) || Number(scene.defaultMaxVisionMeters) <= 0)) {
      fail(`worldV2.scenes[${sceneIndex}].defaultMaxVisionMeters must be positive`);
    }
    uniqueIds(scene.tokens, `worldV2.scenes[${sceneIndex}].tokens`);
    for (const [tokenIndex, rawToken] of scene.tokens.entries()) {
      const token = object(rawToken, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}]`);
      const actorId = identifier(token.actorId, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].actorId`);
      if (!actorIds.has(actorId)) {
        fail(`World V2 Token references missing Actor: ${actorId}`, 'invalid_reference');
      }
      if (Number(world.schemaVersion) === WORLD_SCHEMA_VERSION) {
        assertCurrentToken(token, actorsById.get(actorId), `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}]`);
      }
    }
    if (Number(world.schemaVersion) === WORLD_SCHEMA_VERSION) assertFog(scene.fog, `worldV2.scenes[${sceneIndex}].fog`);
    if (Number(world.schemaVersion) === WORLD_SCHEMA_VERSION) {
      uniqueIds(scene.markers, `worldV2.scenes[${sceneIndex}].markers`);
      scene.markers.forEach((marker, markerIndex) => assertMarker(marker, `worldV2.scenes[${sceneIndex}].markers[${markerIndex}]`));
    }
  }
  return world;
}
