import { assertStatusState, STATUS_SCHEMA_VERSION } from './status-operations.mjs';
import { assertSharedPacks, assertHeldCards } from './card-records.mjs';
import { assertFeatureStatePatch, assertTemplateLibrary, isPlainObject } from './world-operations.mjs';
import { MAX_ACTOR_ACTIONS, validateActionDefinition } from '../../src/actions/model.js';

const ACTOR_TYPES = new Set(['pc', 'monster', 'npc', 'summon', 'other']);
const ACTOR_DISPOSITIONS = new Set(['friendly', 'neutral', 'hostile']);
const VISIBILITY_MODES = new Set(['public', 'party', 'gm', 'users']);

export const WORLD_V2_SCHEMA_VERSION = 4;
export const WORLD_V2_STATE_KEY = 'worldV2';

function fail(message, code = 'invalid_world_v2') {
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

function cleanId(value, label) {
  const result = String(value ?? '').trim();
  if (!result) fail(`${label} requires an id`);
  if (result.length > 160) fail(`${label} id is too long`, 'world_limit');
  return result;
}

function finite(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) fail(`${label} must be finite`);
  return number;
}

function unique(items, label) {
  const seen = new Set();
  array(items, label).forEach((entry, index) => {
    const value = cleanId(object(entry, `${label}[${index}]`).id, `${label}[${index}].id`);
    if (seen.has(value)) fail(`${label} contains duplicate id: ${value}`, 'duplicate_id');
    seen.add(value);
  });
  return seen;
}

function isObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function mergeValue(base, delta) {
  if (delta === undefined) return structuredClone(base);
  if (Array.isArray(delta)) return structuredClone(delta);
  if (!isObject(delta)) return structuredClone(delta);
  const result = isObject(base) ? structuredClone(base) : {};
  for (const [key, value] of Object.entries(delta)) result[key] = mergeValue(result[key], value);
  return result;
}

function syntheticActor(baseActor, actorDelta) {
  const actor = mergeValue(baseActor, actorDelta || {});
  actor.id = baseActor.id;
  return actor;
}

export function synchronizeWorldV2Mirror(state) {
  const raw = state?.preferences?.[WORLD_V2_STATE_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const world = structuredClone(raw);
  const scenes = Array.isArray(world.scenes) ? world.scenes : [];
  const activeSceneId = String(world.activeSceneId ?? '');
  const activeIndex = scenes.findIndex(scene => String(scene?.id ?? '') === activeSceneId);
  if (activeIndex >= 0) {
    const scene = scenes[activeIndex];
    const entity = state.preferences.entitySystem && typeof state.preferences.entitySystem === 'object'
      && !Array.isArray(state.preferences.entitySystem)
      ? state.preferences.entitySystem
      : {};
    state.preferences.entitySystem = {
      ...structuredClone(entity),
      schemaVersion: STATUS_SCHEMA_VERSION,
      actors: structuredClone(Array.isArray(world.actors) ? world.actors : []),
      statusDefinitions: structuredClone(Array.isArray(world.statusDefinitions) ? world.statusDefinitions : []),
      tokens: structuredClone(Array.isArray(scene.tokens) ? scene.tokens : []),
    };
    state.markers = structuredClone(Array.isArray(scene.markers) ? scene.markers : []);
    state.attackAreas = structuredClone(Array.isArray(scene.attackAreas) ? scene.attackAreas : []);
    state.sceneEvents = structuredClone(Array.isArray(scene.sceneEvents) ? scene.sceneEvents : []);
    state.preferences.featureStates = structuredClone(isPlainObject(scene.featureStates) ? scene.featureStates : {});
    delete state.preferences.featureInteractions;
    state.preferences.gridVisible = scene.settings?.gridVisible !== false;
  }
  return world;
}

function stringIds(value, label) {
  const seen = new Set();
  for (const [index, item] of array(value, label).entries()) {
    const id = cleanId(item, `${label}[${index}]`);
    if (seen.has(id)) fail(`${label} contains duplicate id: ${id}`, 'duplicate_id');
    seen.add(id);
  }
}

function assertFog(value, label) {
  const fog = object(value, label);
  if (Number(fog.schemaVersion) !== 1 || Number(fog.cellSizeMeters) !== 5) fail(`${label} schema is incompatible`, 'fog_schema_incompatible');
  for (const [partyId, record] of Object.entries(object(fog.exploredByParty, `${label}.exploredByParty`))) {
    cleanId(partyId, `${label}.partyId`);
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

function assertTokenAccess(token, actor, label) {
  if (['monster', 'npc', 'summon'].includes(String(actor.type)) && token.actorLink !== false) fail(`${label} cannot link an independent Actor`, 'instance_link_forbidden');
  stringIds(token.controllerUserIds, `${label}.controllerUserIds`);
  const visibility = object(token.visibility, `${label}.visibility`);
  if (!VISIBILITY_MODES.has(String(visibility.mode))) fail(`${label}.visibility.mode is invalid`);
  stringIds(visibility.userIds, `${label}.visibility.userIds`);
  const vision = object(token.vision, `${label}.vision`);
  if (typeof vision.enabled !== 'boolean') fail(`${label}.vision.enabled must be boolean`);
  for (const field of ['preciseRangeOverrideMeters', 'vagueRangeOverrideMeters']) {
    if (vision[field] !== null && (!Number.isFinite(Number(vision[field]))
      || Number(vision[field]) < 0)) fail(`${label}.vision.${field} is invalid`);
  }
  if (vision.preciseRangeOverrideMeters !== null && vision.vagueRangeOverrideMeters !== null
    && Number(vision.vagueRangeOverrideMeters) < Number(vision.preciseRangeOverrideMeters)) {
    fail(`${label}.vision vague range cannot be smaller than precise range`);
  }
  if (Object.hasOwn(vision, 'rangeOverrideMeters')) fail(`${label}.vision.rangeOverrideMeters is legacy-only`);
  stringIds(vision.overrideUserIds, `${label}.vision.overrideUserIds`);
  if (token.light !== undefined) {
    const light = object(token.light, `${label}.light`);
    if (typeof light.enabled !== 'boolean') fail(`${label}.light.enabled must be boolean`);
    for (const field of ['rangeMeters', 'intensity', 'elevationOffsetMeters']) {
      if (!Number.isFinite(Number(light[field])) || Number(light[field]) < 0) fail(`${label}.light.${field} is invalid`);
    }
    if (Number(light.intensity) > 4) fail(`${label}.light.intensity is invalid`);
    if (!/^#[0-9a-f]{6}$/i.test(String(light.color || ''))) fail(`${label}.light.color is invalid`);
    if (!['scene', 'none'].includes(String(light.occlusion))) fail(`${label}.light.occlusion is invalid`);
  }
  if (Object.hasOwn(token, 'hidden')) fail(`${label}.hidden is legacy-only`, 'legacy_token_hidden_forbidden');
  if (Object.hasOwn(token, 'elevationFt')) fail(`${label}.elevationFt is legacy-only`, 'legacy_height_forbidden');
  if (!Number.isFinite(Number(token.elevationMeters))) fail(`${label}.elevationMeters is invalid`);
}

function assertOptionalAuras(value, label) {
  if (value === undefined || value === null) return;
  const list = array(value, label);
  if (list.length > 64) fail(`${label} exceeds maximum length`, 'world_limit');
  for (let index = 0; index < list.length; index += 1) {
    const aura = object(list[index], `${label}[${index}]`);
    cleanId(aura.id, `${label}[${index}].id`);
  }
}

function assertMarker(marker, label) {
  if (!['trap', 'target', 'area', 'note'].includes(String(marker.kind))) fail(`${label}.kind is invalid`);
  finite(marker.x, `${label}.x`);
  finite(marker.y, `${label}.y`);
  stringIds(marker.controllerUserIds, `${label}.controllerUserIds`);
  const visibility = object(marker.visibility, `${label}.visibility`);
  if (!VISIBILITY_MODES.has(String(visibility.mode))) fail(`${label}.visibility.mode is invalid`);
  stringIds(visibility.userIds, `${label}.visibility.userIds`);
  if (marker.partyId !== null && typeof marker.partyId !== 'string') fail(`${label}.partyId must be a string or null`);
}

function validateWorldV2(value, documentCache = null) {
  if (!documentCache?.verified('templateLibrary', value?.templateLibrary)) {
    assertTemplateLibrary(value?.templateLibrary);
    documentCache?.stage('templateLibrary', value?.templateLibrary);
  }
  const world = object(value, 'worldV2');
  if (Number(world.schemaVersion) !== WORLD_V2_SCHEMA_VERSION) fail('worldV2.schemaVersion must be 4');
  cleanId(world.id, 'worldV2.id');
  if (world.settings !== undefined) {
    const settings = object(world.settings, 'worldV2.settings');
    if (settings.combatResolutionMode !== undefined && !['auto', 'gm-review'].includes(String(settings.combatResolutionMode))) {
      fail('worldV2.settings.combatResolutionMode must be auto or gm-review');
    }
    if (settings.distanceUnit !== undefined && !['m', 'ft'].includes(String(settings.distanceUnit))) {
      fail('worldV2.settings.distanceUnit must be m or ft');
    }
    if (settings.playerSheetEditMode !== undefined && !['approval', 'direct'].includes(String(settings.playerSheetEditMode))) {
      fail('worldV2.settings.playerSheetEditMode must be approval or direct');
    }
  }
  assertSharedPacks(world.ruleCardPacks,world.ruleset?.id,documentCache);
  if (world.actions !== undefined) {
    const actions = array(world.actions, 'worldV2.actions');
    if (actions.length > 200) fail('worldV2.actions exceeds maximum length', 'world_limit');
    const actionIds = new Set();
    for (let index = 0; index < actions.length; index += 1) {
      const checked = validateActionDefinition(actions[index]);
      if (!checked.valid) fail(`worldV2.actions[${index}]: ${checked.errors.join('; ')}`, 'invalid_action');
      if (actionIds.has(checked.action.id)) fail(`Duplicate world action id: ${checked.action.id}`, 'duplicate_id');
      actionIds.add(checked.action.id);
    }
  }
  const ruleset = object(world.ruleset, 'worldV2.ruleset');
  cleanId(ruleset.id, 'worldV2.ruleset.id');
  if (typeof ruleset.version !== 'string' || !ruleset.version.trim()) fail('worldV2.ruleset.version is required');
  const actorIndex = documentCache?.collection('worldActors', world.actors,ruleset.id);
  const actorIds = actorIndex?.ids || unique(world.actors, 'worldV2.actors');
  const journals = Array.isArray(world.journals) ? world.journals : [];
  unique(journals, 'worldV2.journals');
  journals.forEach((entry, index) => {
    const label = `worldV2.journals[${index}]`;
    const journal = object(entry, label);
    if (documentCache?.verified('journal', journal)) return;
    if (typeof journal.title !== 'string' || !journal.title.trim() || journal.title.length > 240) fail(`${label}.title is invalid`);
    if (!/^body:[a-f0-9]{64}$/.test(String(journal.bodyRef || ''))) fail(`${label}.bodyRef is invalid`);
    const visibility = object(journal.visibility, `${label}.visibility`);
    if (!VISIBILITY_MODES.has(String(visibility.mode))) fail(`${label}.visibility.mode is invalid`);
    stringIds(visibility.userIds, `${label}.visibility.userIds`);
    if (journal.partyId !== null && typeof journal.partyId !== 'string') fail(`${label}.partyId must be a string or null`);
    if (visibility.mode === 'party' && !journal.partyId) fail(`${label}.partyId is required`);
    documentCache?.stage('journal', journal);
  });
  // Preserve the existing distinction: uniqueness uses trimmed IDs, while
  // document lookup uses the original String(id) spelling.
  const actorById = actorIndex?.byId || new Map(world.actors.map(actor => [String(actor?.id ?? ''), actor]));
  if (!actorIndex) {
    world.actors.forEach((actor, index) => {
      if (documentCache?.verified('worldActor', actor,ruleset.id)) return;
      assertHeldCards(actor.system?.cardLibrary,ruleset.id,documentCache);
      if (!ACTOR_TYPES.has(String(actor.type))) fail(`worldV2.actors[${index}].type is invalid`);
      if (actor.partyId !== null && typeof actor.partyId !== 'string') fail(`worldV2.actors[${index}].partyId must be a string or null`);
      if (actor.disposition !== undefined && actor.disposition !== null && !ACTOR_DISPOSITIONS.has(String(actor.disposition))) {
        fail(`worldV2.actors[${index}].disposition is invalid`);
      }
      assertOptionalAuras(actor.auras, `worldV2.actors[${index}].auras`);
      if (actor.prototypeToken && typeof actor.prototypeToken === 'object') {
        assertOptionalAuras(actor.prototypeToken.auras, `worldV2.actors[${index}].prototypeToken.auras`);
      }
      if (actor.system?.actions !== undefined) {
        const actorActions = array(actor.system.actions, `worldV2.actors[${index}].system.actions`);
        if (actorActions.length > MAX_ACTOR_ACTIONS) fail(`worldV2.actors[${index}].system.actions exceeds maximum length`, 'world_limit');
        const seenActionIds = new Set();
        for (let actionIndex = 0; actionIndex < actorActions.length; actionIndex += 1) {
          const checked = validateActionDefinition(actorActions[actionIndex]);
          if (!checked.valid) fail(`worldV2.actors[${index}].system.actions[${actionIndex}]: ${checked.errors.join('; ')}`, 'invalid_action');
          if (seenActionIds.has(checked.action.id)) fail(`Duplicate actor action id: ${checked.action.id}`, 'duplicate_id');
          seenActionIds.add(checked.action.id);
        }
      }
      documentCache?.stage('worldActor', actor,ruleset.id);
    });
    documentCache?.stageCollection('worldActors', world.actors, { ids: actorIds, byId: actorById },ruleset.id);
  }
  const statusDefinitions = Array.isArray(world.statusDefinitions) ? world.statusDefinitions : [];
  const sceneIds = unique(world.scenes, 'worldV2.scenes');
  const activeSceneId = cleanId(world.activeSceneId, 'worldV2.activeSceneId');
  if (!sceneIds.has(activeSceneId)) fail(`worldV2.activeSceneId references missing Scene: ${activeSceneId}`, 'invalid_reference');

  for (const [sceneIndex, sceneRaw] of world.scenes.entries()) {
    const scene = object(sceneRaw, `worldV2.scenes[${sceneIndex}]`);
    if (scene.settings !== undefined && scene.settings !== null) {
      const sceneSettings = object(scene.settings, `worldV2.scenes[${sceneIndex}].settings`);
      if (sceneSettings.distanceUnit !== undefined && !['m', 'ft'].includes(String(sceneSettings.distanceUnit))) {
        fail(`worldV2.scenes[${sceneIndex}].settings.distanceUnit must be m or ft`);
      }
    }
    const mapPackage = object(scene.mapPackage, `worldV2.scenes[${sceneIndex}].mapPackage`);
    cleanId(mapPackage.id, `worldV2.scenes[${sceneIndex}].mapPackage.id`);
    if (typeof mapPackage.version !== 'string' || !mapPackage.version.trim()) {
      fail(`worldV2.scenes[${sceneIndex}].mapPackage.version is required`);
    }
    if (scene.featureStates !== undefined && !documentCache?.verified('featureStates', scene.featureStates)) {
      if (!isPlainObject(scene.featureStates)) fail(`worldV2.scenes[${sceneIndex}].featureStates must be an object`);
      for (const [featureId, state] of Object.entries(scene.featureStates)) {
        cleanId(featureId, `worldV2.scenes[${sceneIndex}].featureStates key`);
        if (!isPlainObject(state)) fail(`worldV2.scenes[${sceneIndex}].featureStates.${featureId} must be an object`);
        assertFeatureStatePatch(state);
      }
      documentCache?.stage('featureStates', scene.featureStates);
    }
    const acceptedTokens = documentCache?.collection('worldTokens', scene.tokens, world.actors, statusDefinitions,ruleset.id);
    const tokenIds = acceptedTokens || unique(scene.tokens, `worldV2.scenes[${sceneIndex}].tokens`);
    if (!acceptedTokens) for (const [tokenIndex, tokenRaw] of scene.tokens.entries()) {
      const token = object(tokenRaw, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}]`);
      const actorId = cleanId(token.actorId, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].actorId`);
      if (!actorIds.has(actorId)) fail(`World V2 Token references missing Actor: ${actorId}`, 'invalid_reference');
      const actor = actorById.get(actorId);
      if (documentCache?.verified('worldToken', token, actor, statusDefinitions,ruleset.id)) continue;
      if (typeof token.actorLink !== 'boolean') fail('worldV2 token.actorLink must be boolean');
      if (token.disposition !== undefined && token.disposition !== null && !ACTOR_DISPOSITIONS.has(String(token.disposition))) {
        fail(`worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].disposition is invalid`);
      }
      assertTokenAccess(token, actor, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}]`);
      assertOptionalAuras(token.auras, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].auras`);
      if (token.actorDelta !== null && token.actorDelta !== undefined
        && (!token.actorDelta || typeof token.actorDelta !== 'object' || Array.isArray(token.actorDelta))) {
        fail('worldV2 token.actorDelta must be an object or null');
      }

      if (token.actorLink === false && token.actorDelta) {
        assertHeldCards(token.actorDelta.system?.cardLibrary,ruleset.id,documentCache);
        if (token.actorDelta.system?.actions !== undefined) {
          const deltaActions = array(token.actorDelta.system.actions, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].actorDelta.system.actions`);
          if (deltaActions.length > MAX_ACTOR_ACTIONS) fail(`token.actorDelta.system.actions exceeds maximum length`, 'world_limit');
          const seenDeltaActionIds = new Set();
          for (let actionIndex = 0; actionIndex < deltaActions.length; actionIndex += 1) {
            const checked = validateActionDefinition(deltaActions[actionIndex]);
            if (!checked.valid) fail(`token.actorDelta.system.actions[${actionIndex}]: ${checked.errors.join('; ')}`, 'invalid_action');
            if (seenDeltaActionIds.has(checked.action.id)) fail(`Duplicate token action id: ${checked.action.id}`, 'duplicate_id');
            seenDeltaActionIds.add(checked.action.id);
          }
        }
        const baseActor = actorById.get(actorId);
        const resolved = syntheticActor(baseActor, token.actorDelta);
        try {
          assertStatusState({
            schemaVersion: STATUS_SCHEMA_VERSION,
            statusDefinitions: structuredClone(statusDefinitions),
            actors: [resolved],
            tokens: [],
          });
        } catch (error) {
          error.message = `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].actorDelta: ${error.message}`;
          throw error;
        }
      }

      if (token.placement === 'feature') {
        cleanId(token.featureId, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].featureId`);
      } else if (token.placement === 'map') {
        finite(token.x, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].x`);
        finite(token.y, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].y`);
      } else {
        fail(`worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].placement is invalid`);
      }
      finite(token.diameterMeters, `worldV2.scenes[${sceneIndex}].tokens[${tokenIndex}].diameterMeters`);
      if (Number(token.diameterMeters) <= 0) fail('worldV2 token.diameterMeters must be positive');
      documentCache?.stage('worldToken', token, actor, statusDefinitions,ruleset.id);
    }
    if (!acceptedTokens) documentCache?.stageCollection('worldTokens', scene.tokens, tokenIds, world.actors, statusDefinitions,ruleset.id);
    unique(scene.markers, `worldV2.scenes[${sceneIndex}].markers`);
    scene.markers.forEach((marker, markerIndex) => {
      if (documentCache?.verified('marker', marker)) return;
      assertMarker(marker, `worldV2.scenes[${sceneIndex}].markers[${markerIndex}]`);
      documentCache?.stage('marker', marker);
    });
    const attackAreas = array(scene.attackAreas, `worldV2.scenes[${sceneIndex}].attackAreas`);
    for (const [areaIndex, rawArea] of attackAreas.entries()) {
      const area = object(rawArea, `worldV2.scenes[${sceneIndex}].attackAreas[${areaIndex}]`);
      const anchor = area.anchor;
      if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) continue;
      if (anchor.type === 'token') {
        const tokenId = cleanId(anchor.tokenId, `worldV2.scenes[${sceneIndex}].attackAreas[${areaIndex}].anchor.tokenId`);
        if (!tokenIds.has(tokenId)) fail(`Attack area references missing Token: ${tokenId}`, 'invalid_reference');
      }
      if (anchor.type === 'character' || Object.hasOwn(anchor, 'characterId')) {
        fail('World V2 attack-area anchors must use tokenId', 'legacy_character_forbidden');
      }
    }
    array(scene.sceneEvents, `worldV2.scenes[${sceneIndex}].sceneEvents`);
    if (!documentCache?.verified('fog', scene.fog)) {
      assertFog(scene.fog, `worldV2.scenes[${sceneIndex}].fog`);
      documentCache?.stage('fog', scene.fog);
    }
  }
  return world;
}

export function assertWorldV2(value) {
  return validateWorldV2(value);
}

// Full validation remains the public entry; only the canonical server caller
// supplies a cache populated after an earlier complete, immutable validation.
export function assertCanonicalWorldV2(value, documentCache) {
  return validateWorldV2(value, documentCache);
}
