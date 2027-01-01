import {freeAction} from '../interaction/free-action.js';
import { bindWorldRules } from '../ruleset/context.js';
import { deriveWorldOperations } from "./operation-intents.js";
export { deriveWorldOperations } from "./operation-intents.js";
import {
  applyFeatureStateMergePatch,
  assertFeatureStatePatch,
  isPlainObject as isFeatureStateObject,
  migrateLegacySceneFeatureStates,
  stripLegacyFeatureStateProjection,
} from './feature-states.js';
import { AFFILIATION_TYPES, createAffiliationTokenDraft, syncInventoryItemLight } from '../vision/token-vision.js';
import { normalizeStatusDefinition, stableHash } from '../status/model.js';
import { guardedResolution, retainOldResolutions } from './settlements.js';
import { resetFields } from '../scene/field-config.js';
import { editField, fieldBatch, needsFieldBatch, checkFieldTurn } from '../scene/field-session.js';
import { firstPartyEntry, applyMovementTriggers, changeTrigger } from '../scene/triggers.js';
import { applyPartyRequest, playerSceneId, routeMessage, validateGroups } from './scene-parties.js';
import { applySceneArea, undoSceneArea } from '../scene/area-resolution.js';
import { normalizeSceneLights } from '../vision/lighting-model.js';
import { changePreset, resetEnvironment } from '../scene/environment-presets.js';
import { dueSpellEffects, applySpellRounds, stabilizeParticipant } from '../actions/spell-round.js';
import { applyAbilityCastToState, applySpellCastToState, undoSpellCast } from '../actions/spell-cast.js';
import { applyReaction, replaceReactionCards } from '../actions/reaction-window.js';
import { retainChat } from '../chat/model.js';
import { groupCheck } from '../dice/group-check.js';
import { resolveActorEffects, resolveStatuses } from '../status/model.js';
import { applySceneWeapon } from '../actions/weapon-attack.js';
import { applySceneManeuver } from '../actions/combat-maneuver.js';
import { createDefaultActor, normalizeActorDocument, performActorOperation } from '../actor/model.js';
import { normalizeActorPublicProfile } from '../actor/public-profile.js';
import { itemLightDepleted } from '../actor/item-light.js';
import {
  ACTOR_DISPOSITIONS,
  actorUsesIndependentInstances,
  normalizeActorClassification,
  parseExplicitDisposition,
} from '../actor/classification.js';
import {
  createActorDelta,
  createInitialActorDelta,
  mergeActorDelta,
  normalizeActorDelta,
  rebaseActorDelta,
  resolveTokenActor,
} from '../token/actor.js';
import { normalizeTokenAccess } from '../token/access.js';
import { deriveDynamicSlabBreachPortals, resolveTokenFloorId } from '../engine/floors.js';
import { deriveSceneState } from '../engine/state.js';
import { planFloorPortalTransfer, validatePortalUse } from '../engine/portals.js';
import { normalizeSceneToken } from '../token/model.js';
import {
  computeFogExploration,
  computeFogExplorationAsync,
  hideFogCircle,
  normalizeFogState,
  resetFogParty,
  resetImmutableFogParty,
  createImmutableFogResetScope,
} from '../vision/fog.js';
import { sceneVisionContext } from '../vision/context.js';
import { normalizeOcclusionShape, normalizeOcclusionShapes } from '../vision/occlusion-model.js';
import { assertOcclusionReferences, normalizeOcclusionConfiguration, exportOcclusionConfiguration, featureForOcclusionDoor } from './occlusion-config.js';
import { visionIgnoresOcclusion, validateSceneOcclusionGeometry } from '../spatial/kernel.js';
import { migrateWorldSchema3State } from './migration.js';
import { normalizeLightweightMarker } from '../marker/model.js';
import { advanceStatusDurations, STATUS_SCHEMA_VERSION } from '../status/model.js';
import { DOCUMENT_OPERATION_SCHEMA_VERSION } from '../documents/protocol.js';
import { movementCapabilityFailure, normalizeMovementBudget } from '../movement/model.js';
export { createMovementHistory } from '../movement/history.js';
import { setCombatTurnOrigin } from '../combat/model.js';
import { validateDoorInteraction } from '../interaction/door-authority.js';
import { canSeeWindowFace, resolveWindowTraversal, listSceneWindows, distanceTokenToWindowMeters, WINDOW_TRAVERSE_MAX_RANGE_METERS } from '../interaction/window-authority.js';
import { normalizeJournalEntry } from '../journal/model.js';
import { isCurrentRuntimeOperationInput } from '../engine/state-access.js';
import { ruleProfile } from '../ruleset/execution-profile.js';
import { legacyInstanceVariants } from './package-upgrades.js';
import { createDefaultSceneSettings } from './scene-defaults.js';
import { assertWorldPacks, editWorldPacks } from '../rule-cards/revisions.js';
import { MAX_ACTOR_ACTIONS, validateActionDefinition } from '../actions/model.js';
import {
  DEFAULT_LIGHT_COLOR,
  MAX_SCENE_LIGHTS,
  ambientModeToSceneLighting,
  assertValidSceneLight,
  canUserControlLight,
  inferLightPreset,
  normalizeAmbientMode,
  normalizeLightColor,
  normalizeLightPreset,
  normalizeLightState,
  normalizeMaxVisionMeters,
  resolveLightRadiiMeters,
  resolveLightRadiusMeters,
} from '../vision/lighting-model.js';

export {
  DOCUMENT_BATCH_LIMIT,
  DOCUMENT_MOVE_POINT_LIMIT,
  assertDocumentBatchMessage,
  createDocumentChanges,
  documentWritesToWorldOperations,
  normalizeDocumentWrite,
} from '../documents/protocol.js';
export { createFogDocumentChanges } from '../documents/changes.js';

export {
  assertFeatureStatePatch,
  isFeatureStateObject as isPlainObject,
  migrateLegacySceneFeatureStates,
  stripLegacyFeatureStateProjection,
  migrateWorldSchema3State,
};

import { normalizeLibraryEntry, normalizeTemplateOrganization, assertTemplateLibrary, copyActorTemplate } from '../library/model.js';
export { assertTemplateLibrary } from '../library/model.js';

export const WORLD_OPERATION_SCHEMA_VERSION = DOCUMENT_OPERATION_SCHEMA_VERSION;
export const WORLD_OPERATION_BATCH_LIMIT = 64;
export const WORLD_OPERATION_CACHE_LIMIT = 512;

const OPERATION_TYPES = new Set([
  'world.rename',
  'world.settings.patch',
  'world.ruleCard.install', 'world.ruleCard.remove',
  'world.action.upsert',
  'world.action.remove',
  'world.folder.upsert',
  'world.folder.remove',
  'world.library.upsert',
  'world.library.delete',
  'journal.upsert',
  'journal.delete',
  'actor.copy',
  'actor.organization.update',
  'actor.upsert',
  'actor.metadata.update',
  'actor.portrait.update',
  'actor.publicProfile.update',
  'actor.delete',
  'actor.runtime.perform',
  'actor.action.upsert',
  'actor.action.remove',
  'actor.instances.detach',
  'token.affiliation.spawn',
  'token.affiliation.share',
  'token.affiliation.dismiss',
  'actor.itemLight',
  'token.create',
  'token.upsert',
  'token.move',
  'token.slabDrop',
  'token.reposition',
  'token.movePath',
  'token.undoMove',
  'token.actorDelta.replace',
  'token.delete',
  'token.access.patch',
  'marker.upsert',
  'marker.move',
  'marker.delete',
  'scene.upsert',
  'scene.trigger',
  'scene.environment.preset',
  'scene.field',
  'scene.party',
  'scene.activate',
  'scene.delete',
  'scene.content.replace',
  'scene.area.resolve',
  'scene.area.undo',
  'scene.spell.cast',
  'scene.reaction',
  'scene.maneuver',
  'scene.weapon',
  'scene.ability',
  'scene.freeAction',
  'scene.groupCheck',
  'scene.spell.undo',
  'scene.reset',
  'scene.environment.reset',
  'scene.clear',
  'scene.settings.patch',
  'scene.door.use',
  'scene.window.shutter',
  'window.traverse',
  'scene.featureState.patch',
  'light.place',
  'light.move',
  'light.update',
  'light.remove',
  'scene.occlusionShape.upsert',
  'scene.occlusionShape.delete',
  'scene.occlusion.configure',
  'scene.fog.explore',
  'scene.fog.reset',
  'scene.fog.hide',
  'combat.replace',
  'combat.advance',
  'chat.append',
  'chat.clear',
  'status.apply',
  'status.remove',
  'status.setStacks',
  'status.definition.upsert',
  'status.definition.delete',
  'status.definition.import',
  'status.batch',
]);

const STATUS_TYPES = new Set([...OPERATION_TYPES].filter(type => type.startsWith('status.')));
const CHAT_TYPES = new Set(['chat.append', 'chat.clear']);
const CHAT_STATE_HOOKS = ['prepareOperation', 'onOperationApplied', 'applyStatus',
  'validateTokenMovePath', 'describeVision', 'mapForScene', 'computeFogExploration'];
const COPY_ON_WRITE_TYPES = new Set([
  'world.settings.patch',
  'world.ruleCard.install', 'world.ruleCard.remove',
  'world.action.upsert',
  'world.action.remove',
  'world.folder.upsert',
  'world.folder.remove',
  'actor.action.upsert',
  'actor.action.remove',
  'token.move', 'token.reposition', 'token.movePath', 'scene.settings.patch',
  'scene.door.use', 'scene.window.shutter', 'window.traverse', 'scene.featureState.patch', 'scene.activate',
  'light.place', 'light.move', 'light.update', 'light.remove',
  'scene.occlusionShape.upsert', 'scene.occlusionShape.delete', 'scene.occlusion.configure',
  'scene.fog.explore', 'scene.fog.hide', 'scene.fog.reset',
  ...CHAT_TYPES,
]);
const TOKEN_POSITION_TYPES = new Set(['token.move', 'token.reposition']);
const GRANULAR_OPERATION_TYPES = new Set([
  'world.settings.patch',
  'world.ruleCard.install', 'world.ruleCard.remove',
  'world.action.upsert',
  'world.action.remove',
  'world.folder.upsert',
  'world.folder.remove',
  'actor.action.upsert',
  'actor.action.remove',
  'token.move', 'token.reposition', 'token.movePath', 'scene.settings.patch', 'scene.door.use', 'scene.window.shutter', 'window.traverse', 'scene.featureState.patch', 'scene.activate',
  'light.place', 'light.move', 'light.update', 'light.remove',
  'scene.occlusionShape.upsert', 'scene.occlusionShape.delete', 'scene.occlusion.configure',
  'scene.fog.explore', 'scene.fog.hide', 'scene.fog.reset',
  'status.apply', 'status.remove', 'status.setStacks', 'status.batch',
  'status.definition.upsert', 'status.definition.delete', 'status.definition.import',
  'chat.append', 'chat.clear',
]);

const clone = structuredClone;
const immutableFogResetScopeKey = Symbol('immutable Fog reset scope');

function immutableFogResetContext(context) {
  return context.trustedOperationHooks === true
    && typeof context.isCanonicalData === 'function'
    && ruleProfile(context.ruleset)?.actorOnlyVision === true;
}

function cloneProjection(value) {
  if (Array.isArray(value)) return value.map(cloneProjection);
  if (!plainObject(value)) return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) result[key] = cloneProjection(item);
  return result;
}

function plainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function object(value, label) {
  if (!plainObject(value)) fail(`${label} must be an object`);
  return value;
}

function array(value, label) {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  return value;
}

function fail(message, code = 'invalid_world_operation') {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function identifier(value, label) {
  const result = String(value ?? '').trim();
  if (!result) fail(`${label} requires an id`);
  if (result.length > 160) fail(`${label} id is too long`, 'world_operation_limit');
  return result;
}

function finite(value, label) {
  const result = Number(value);
  if (!Number.isFinite(result)) fail(`${label} must be finite`);
  return result;
}

function same(left, right) {
  if (left === right) return true;
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function sameSceneContent(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object'
    || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every(key => Object.hasOwn(right, key) && sameSceneContent(left[key], right[key]));
}

function mapById(items = []) {
  return new Map((Array.isArray(items) ? items : [])
    .filter(item => item?.id != null)
    .map(item => [String(item.id), item]));
}

function worldFromState(state) {
  const world = state?.preferences?.worldV2;
  if (!plainObject(world) || ![2, 3, 4].includes(Number(world.schemaVersion))) {
    fail('World operation requires initialized World V2', 'world_v2_required');
  }
  return world;
}

function operationMapForScene(context, scene) {
  if (typeof context.mapForScene === 'function') {
    const map = context.mapForScene(scene);
    if (!plainObject(map)) fail(`MapPackage is unavailable for Scene ${scene.id}`, 'map_package_not_found');
    return map;
  }
  return plainObject(context.mapPackage) ? context.mapPackage
    : plainObject(context.mapMetrics) ? context.mapMetrics : {};
}

export function markMovementAdjudicationRequired(state, ruleset, prepareActor = null) {
  if (!ruleset?.movement?.describe) return false;
  const world = worldFromState(state);
  const linkedActors = new Map();
  let changed = false;
  for (let sceneIndex = 0; sceneIndex < (world.scenes || []).length; sceneIndex++) {
    let scene = world.scenes[sceneIndex];
    let sceneCopied = false;
    for (let index = 0; index < (scene.tokens || []).length; index += 1) {
      const token = scene.tokens[index];
      const movement = token?.movement || {};
      let actor;
      try {
        const key = String(token.actorId);
        actor = token.actorLink !== false ? linkedActors.get(key) : null;
        if (!actor) {
          actor = token.actorLink !== false && typeof prepareActor === 'function'
            ? prepareActor({ world, scene, token, ruleset }) : null;
          if (!actor) actor = resolveTokenActor({ ...world, activeSceneId: scene.id }, token.id, { ruleset })?.actor;
          if (token.actorLink !== false) linkedActors.set(key, actor);
        }
      }
      catch { continue; }
      const descriptor = ruleset.movement.describe(actor, { token, scene, world }) || {};
      const unavailable = Boolean(movementCapabilityFailure(descriptor, movement.mode || 'walk'))
        || (Number(token.elevationMeters) > 0 && descriptor.fly !== true);
      if (!unavailable || movement.adjudicationRequired === true) continue;
      if (!changed) { world.scenes = world.scenes.slice(); changed = true; }
      if (!sceneCopied) {
        scene = { ...scene, tokens: scene.tokens.slice() };
        world.scenes[sceneIndex] = scene; sceneCopied = true;
      }
      scene.tokens[index] = { ...token, movement: { ...structuredClone(movement), adjudicationRequired: true } };
    }
  }
  return changed;
}

function privateSceneEventsInput(rawState, operations, context) {
  if (operations.length !== 1 || operations[0].type !== 'scene.content.replace'
    || !isCurrentRuntimeOperationInput(context.runtimeOperationInputProof, rawState, context)) return false;
  // Unknown Rulesets may mutate the Actor/Scene supplied to their describer.
  if (ruleProfile(context.ruleset)?.actorOnlyVision !== true
    || context.source?.role !== 'offline'
    || (context.source.source !== undefined && typeof context.source.source !== 'string')
    || Object.keys(context.source).some(key => !['role', 'source'].includes(key))) return false;
  const payload = operations[0].payload;
  const allowed = new Set(['sceneId', 'expectedActiveSceneId', 'expectedSceneEvents', 'sceneEvents']);
  if (Object.keys(payload).some(key => !allowed.has(key))
    || !Array.isArray(payload.sceneEvents) || !Array.isArray(payload.expectedSceneEvents)) return false;
  const preferences = rawState?.preferences, world = preferences?.worldV2;
  if (world?.schemaVersion !== 4 || !Array.isArray(world.scenes)) return false;
  const scene = world.scenes.find(item => String(item?.id ?? '') === String(world.activeSceneId ?? ''));
  const entity = preferences?.entitySystem;
  // Alias equality is a projection synchrony check, not a validator. Only an
  // exact registered private snapshot can reach it; imported/public snapshots
  // and the initial independently copied projection keep the complete path.
  return Boolean(scene && String(payload.sceneId) === String(scene.id)
    && String(payload.expectedActiveSceneId) === String(world.activeSceneId)
    && entity?.schemaVersion === STATUS_SCHEMA_VERSION
    && entity.actors === world.actors && entity.tokens === scene.tokens
    && entity.statusDefinitions === world.statusDefinitions
    && rawState.markers === scene.markers && rawState.attackAreas === scene.attackAreas
    && rawState.sceneEvents === scene.sceneEvents && preferences.featureStates === scene.featureStates
    && !Object.hasOwn(preferences, 'featureInteractions')
    && (scene.settings?.gridVisible === undefined || preferences.gridVisible === (scene.settings.gridVisible !== false)));
}

function cloneOperationInput(rawState, operations, context, privateEvents = false) {
  if (operations.some(op => op.type === 'scene.activate')) return clone(rawState);
  // A legacy trigger can edit other Tokens, doors and notices. A single
  // canonical field route has a smaller write set, even if it hits a hazard.
  let fieldRoute = false;
  if (operations.some(op => ['token.move','token.movePath','token.reposition','window.traverse'].includes(op.type))) {
    const scenes = rawState?.preferences?.worldV2?.scenes;
    if (scenes?.some(scene => scene.triggers?.some(t => t.enabled))) return clone(rawState);
    if (scenes?.some(scene => scene.fields?.length || scene.fieldTasks?.length)) {
      if (operations.length !== 1 || operations[0].type !== 'token.movePath'
        || context.trustedOperationHooks !== true || typeof context.isCanonicalData !== 'function'
        || context.isCanonicalData(rawState) !== true) return clone(rawState);
      // Cosmetic/cost-only regions cannot trigger a field write.
      fieldRoute = scenes.some(needsFieldBatch);
    }
  }
  if (!privateEvents && operations.some(operation => !COPY_ON_WRITE_TYPES.has(operation.type) && !STATUS_TYPES.has(operation.type))) return clone(rawState);
  const hasChat = operations.some(operation => CHAT_TYPES.has(operation.type));
  const chatOnly = hasChat && operations.every(operation => CHAT_TYPES.has(operation.type));
  // Chat historically cloned the complete transaction input. Share unchanged
  // documents only with the server's proof of accepted immutable JSON; generic
  // callers retain structuredClone's accessor, Proxy and failure behavior.
  if (hasChat && (!chatOnly || typeof context.isCanonicalData !== 'function' || context.isCanonicalData(rawState) !== true)) return clone(rawState);
  // Existing external hooks may mutate any part of their private transaction.
  // Accepted input does not prove those hooks obey the server's COW contract.
  if (hasChat && context.trustedOperationHooks !== true
    && (context.ruleset != null || CHAT_STATE_HOOKS.some(key => typeof context[key] === 'function'))) return clone(rawState);
  const source = object(rawState, 'state');
  const preferences = { ...object(source.preferences, 'state.preferences') };
  const rawWorld = object(preferences.worldV2, 'state.preferences.worldV2');
  const world = { ...rawWorld, scenes: chatOnly ? array(rawWorld.scenes, 'world.scenes') : [...array(rawWorld.scenes, 'world.scenes')] };
  const state = { ...source, preferences };
  preferences.worldV2 = world;
  preferences.entitySystem = plainObject(preferences.entitySystem)
    ? { ...preferences.entitySystem }
    : preferences.entitySystem;
  if (fieldRoute) world.actors = [...rawWorld.actors];
  if ((hasChat || fieldRoute) && plainObject(preferences.chatSystem)) {
    preferences.chatSystem = { ...preferences.chatSystem,
      messages: Array.isArray(preferences.chatSystem.messages) ? [...preferences.chatSystem.messages] : preferences.chatSystem.messages };
  }
  const sceneChanges = new Map();
  let currentSceneId = String(world.activeSceneId || '');
  for (const operation of operations) {
    if (CHAT_TYPES.has(operation.type)) continue;
    if (operation.type === 'scene.activate') {
      currentSceneId = String(operation.payload?.sceneId || '');
      continue;
    }
    const sceneId = String(operation.payload?.sceneId || currentSceneId);
    const entry = sceneChanges.get(sceneId) || { tokens: false, featureStates: false, settings: false, occlusionShapes: false, lights: false };
    if (['token.move', 'token.reposition', 'token.movePath', 'window.traverse'].includes(operation.type)) entry.tokens = true;
    if (operation.type === 'scene.featureState.patch' || operation.type === 'scene.door.use' || operation.type === 'scene.window.shutter') entry.featureStates = true;
    if (operation.type === 'scene.settings.patch') entry.settings = true;
    if (operation.type.startsWith('light.')) entry.lights = true;
    if (operation.type.startsWith('scene.occlusion')) entry.occlusionShapes = true;
    if (operation.type === 'scene.occlusion.configure') entry.featureStates = true;
    sceneChanges.set(sceneId, entry);
  }
  for (const [sceneId, changes] of sceneChanges) {
    const index = world.scenes.findIndex(scene => String(scene?.id ?? '') === sceneId);
    if (index < 0) continue;
    const scene = { ...world.scenes[index] };
    if (changes.tokens) scene.tokens = [...(scene.tokens || [])];
    if (fieldRoute) {
      // fieldImpact replaces linked Actors or writes a moving Token's delta.
      // Only tasks and the undo journal are mutated below their top level.
      const ids = operations[0].payload?.tokenIds;
      const moving = new Set(Array.isArray(ids) ? ids.map(id => String(id).trim()) : []);
      for (const [i, token] of scene.tokens.entries()) {
        if (token.actorLink === false && moving.has(String(token.id))) scene.tokens[i] = { ...token };
      }
      if (scene.fieldTasks) scene.fieldTasks = clone(scene.fieldTasks);
      if (scene.fieldJournal) scene.fieldJournal = clone(scene.fieldJournal);
    }
    if (changes.featureStates) scene.featureStates = { ...(scene.featureStates || {}) };
    if (changes.settings) scene.settings = { ...(scene.settings || {}) };
    if (changes.lights) scene.lights = [...(scene.lights || [])];
    if (changes.occlusionShapes) scene.occlusionShapes = [...(scene.occlusionShapes || [])];
    world.scenes[index] = scene;
  }
  if (operations.some(operation => STATUS_TYPES.has(operation.type))) {
    const activeIndex = world.scenes.findIndex(scene => String(scene?.id ?? '') === String(world.activeSceneId ?? ''));
    if (activeIndex >= 0 && world.scenes[activeIndex] === rawWorld.scenes[activeIndex]) {
      world.scenes[activeIndex] = { ...world.scenes[activeIndex] };
    }
  }
  if ([...sceneChanges.values()].some(change => change.tokens)
    && Array.isArray(preferences.entitySystem?.tokens)) {
    preferences.entitySystem.tokens = [...preferences.entitySystem.tokens];
  }
  if ([...sceneChanges.values()].some(change => change.featureStates)) {
    preferences.featureStates = { ...(preferences.featureStates || {}) };
  }
  return state;
}

function activeScene(world) {
  const scene = (Array.isArray(world.scenes) ? world.scenes : [])
    .find(item => String(item?.id ?? '') === String(world.activeSceneId ?? ''));
  if (!scene) fail(`World has no active Scene: ${world.activeSceneId || '(missing)'}`, 'invalid_reference');
  return scene;
}

function sceneById(world, sceneId) {
  const targetId = sceneId == null ? String(world.activeSceneId ?? '') : identifier(sceneId, 'sceneId');
  const scene = (Array.isArray(world.scenes) ? world.scenes : [])
    .find(item => String(item?.id ?? '') === targetId);
  if (!scene) fail(`Unknown Scene: ${targetId}`, 'scene_not_found');
  return scene;
}

function tokenById(scene, tokenId) {
  const targetId = identifier(tokenId, 'tokenId');
  const index = (Array.isArray(scene.tokens) ? scene.tokens : [])
    .findIndex(token => String(token?.id ?? '') === targetId);
  if (index < 0) fail(`Unknown Token: ${targetId}`, 'token_not_found');
  return { index, token: scene.tokens[index] };
}

function actorById(world, actorId) {
  const targetId = identifier(actorId, 'actorId');
  const index = (Array.isArray(world.actors) ? world.actors : [])
    .findIndex(actor => String(actor?.id ?? '') === targetId);
  if (index < 0) fail(`Unknown Actor: ${targetId}`, 'actor_not_found');
  return { index, actor: world.actors[index] };
}

function normalizedToken(raw, actor, context = {}) {
  const token = clone(object(raw, 'token'));
  const independent = actorUsesIndependentInstances(actor);
  if (independent && token.actorLink === true) {
    fail(`${actor.type} Token instances cannot link to their Actor template`, 'instance_link_forbidden');
  }
  return normalizeSceneToken(token, {
    actorId: token.actorId, tokenId: token.id, actor, ruleset: context.ruleset,
  });
}

function allActorTokens(world, actorId) {
  return (world.scenes || []).flatMap(scene => (scene.tokens || [])
    .filter(token => String(token?.actorId ?? '') === String(actorId))
    .map(token => ({ scene, token })));
}

function assertVariantsRemainUsable(previousActor, nextActor, tokens, ruleset) {
  const hooks = ruleset?.actor?.instances;
  const variants = hooks?.variantIds && hooks?.selectedVariantId ? hooks : legacyInstanceVariants;
  const ids = actor => new Set(variants.variantIds(actor).map(id => String(id ?? '')));
  const previousIds = ids(previousActor), nextIds = ids(nextActor);
  const removed = new Set([...previousIds].filter(id => id && !nextIds.has(id)));
  if (!removed.size) return;
  const used = tokens.find(({ token }) => token.actorLink === false
    && removed.has(String(variants.selectedVariantId(token.actorDelta) ?? '')));
  if (used) fail(`Variant is used by Token ${used.token.id}`, 'variant_in_use');
}

function normalizeMarker(raw) {
  const source = object(raw, 'marker');
  identifier(source.id, 'marker.id');
  finite(source.x, 'marker.x');
  finite(source.y, 'marker.y');
  return normalizeLightweightMarker(source);
}

function reprice(context,state,world,scene,actors,token,route,payload){
  const unchanged={...scene,tokens:scene.tokens.map(t=>t.id===token.id?token:t)};
  const original={...world,actors,scenes:world.scenes.map(s=>s.id===scene.id?unchanged:s)};
  const result=context.validateTokenMovePath?.({state,world:original,scene:unchanged,token,
    origin:{x:token.x,y:token.y,elevationMeters:token.elevationMeters},
    waypoints:(payload.movementMode||token.movement?.mode||'walk')==='walk'&&!payload.verticalAction
      ? route.map(({x,y})=>({x,y,elevationMeters:token.elevationMeters||0})):clone(route),
    method:payload.method,movementMode:payload.movementMode,verticalAction:payload.verticalAction});
  if(result===false||result?.valid===false)fail(result?.reason||'请重新选择路线。',result?.code||'path_blocked');
  return result;
}

function updateTokenAnchors(scene, tokenId, point) {
  if (!point || !scene.attackAreas?.some(area => area?.anchor?.type === 'token' && String(area.anchor.tokenId) === tokenId)) return;
  scene.attackAreas = scene.attackAreas.map(area => area?.anchor?.type === 'token' && String(area.anchor.tokenId) === tokenId
    ? { ...area, origin: { x: point.x, y: point.y }, anchor: { type: 'token', tokenId } } : area);
}

function detachTokenAnchors(scene, token) {
  const tokenId = String(token?.id ?? '');
  scene.attackAreas = (Array.isArray(scene.attackAreas) ? scene.attackAreas : []).map(area => {
    const anchor = plainObject(area?.anchor) ? area.anchor : {};
    const matches = anchor.type === 'token' && String(anchor.tokenId ?? '') === tokenId;
    if (!matches) return area;
    const next = clone(area);
    next.anchor = { type: 'free', markerId: null };
    if (token.placement === 'map' && Number.isFinite(Number(token.x)) && Number.isFinite(Number(token.y))) {
      next.origin = { x: Number(token.x), y: Number(token.y) };
    }
    return next;
  });
}

function pruneCombatReferences(state) {
  const world = worldFromState(state);
  const actorIds = new Set((world.actors || []).map(actor => String(actor?.id ?? '')));
  const tokenIds = new Set((activeScene(world).tokens || []).map(token => String(token?.id ?? '')));
  const combatSystem = state.preferences?.combatSystem;
  const combat = combatSystem?.combat;
  if (!plainObject(combat) || !Array.isArray(combat.combatants)) return;
  const combatants = combat.combatants.filter(item => tokenIds.has(String(item?.tokenId ?? ''))
    && (item?.actorId == null || actorIds.has(String(item.actorId))));
  state.preferences.combatSystem = { ...combatSystem, combat: combatants.length
    ? { ...combat, combatants, turnIndex: Math.max(0, Math.min(combatants.length - 1, Number(combat.turnIndex) || 0)) }
    : null };
}

function mergeRuntimeToken(canonical, runtime) {
  if (!runtime || String(runtime.id ?? '') !== String(canonical.id ?? '')) return clone(canonical);
  const next = clone(canonical);
  for (const key of ['actorLink', 'actorDelta', 'sizeProfileVersion', 'diameterMeters', 'rotation', 'elevationMeters', 'movement', 'light', 'controllerUserIds', 'visibility', 'vision', 'locked', 'showName', 'effects']) {
    if (runtime[key] !== undefined) next[key] = clone(runtime[key]);
  }
  return next;
}

function applyStatusProjectionToWorld(state, operation) {
  const world = worldFromState(state);
  const entity = state.preferences?.entitySystem;
  if (!plainObject(entity)) return;
  const actorIds = [];
  const tokenIds = [];
  const items = operation.type === 'status.batch'
    ? operation.payload.operations
    : [operation.payload];
  for (const item of items) {
    const target = item.target || item;
    const id = String(target.targetId ?? target.id).trim();
    if (target.scope === 'actor') actorIds.push(id);
    else if (target.scope) tokenIds.push(id);
  }
  if (actorIds.length) {
    const actors = mapById(entity.actors || []);
    world.actors = (world.actors || []).map(actor => actorIds.includes(actor.id)
      ? { ...actor, effects: clone(actors.get(actor.id).effects || []) }
      : actor);
  }
  if (operation.type.includes('.definition.') && Array.isArray(entity.statusDefinitions)) {
    world.statusDefinitions = clone(entity.statusDefinitions);
  }
  const scene = activeScene(world);
  if (tokenIds.length) {
    const tokens = mapById(entity.tokens || []);
    scene.tokens = (scene.tokens || []).map(token => tokenIds.includes(token.id)
      ? mergeRuntimeToken(token, tokens.get(token.id))
      : token);
  }
}

// Only the active scene uses the legacy combat slot. Other scenes retain
// their own combat records. Token IDs need only be unique within a scene.
export function activateStateScene(state, sceneId) {
  const world = worldFromState(state);
  if (world.activeSceneId === sceneId) return state;
  const oldScene = activeScene(world);
  const nextScene = sceneById(world, sceneId);
  // In shared legacy games a portal transfer may have moved combatants
  // before scene.activate. Carry only movers, never a reused local token ID.
  const system = state.preferences.combatSystem;
  const moved = !world.sceneRouting && system?.combat?.combatants?.filter(c =>
    !oldScene.tokens.some(t => t.id === c.tokenId) && nextScene.tokens.some(t => t.id === c.tokenId));
  if (state.preferences.combatSystem?.combat) oldScene.combatSystem = state.preferences.combatSystem;
  else delete oldScene.combatSystem;
  state.preferences.combatSystem = nextScene.combatSystem || (moved?.length
    ? { ...system, combat: { ...system.combat, combatants: moved } } : { schemaVersion: 1, combat: null });
  delete nextScene.combatSystem;
  world.activeSceneId = nextScene.id;
  return projectWorldOperationState(state);
}

export function stateForScene(state, sceneId) {
  return activateStateScene(clone(state), sceneId);
}

export function projectWorldOperationState(rawState) {
  const state = rawState;
  const world = worldFromState(state);
  const scene = activeScene(world);
  state.preferences ||= {};
  const entity = plainObject(state.preferences.entitySystem) ? state.preferences.entitySystem : {};
  entity.schemaVersion = STATUS_SCHEMA_VERSION;
  entity.actors = clone(world.actors || []);
  entity.tokens = clone(scene.tokens || []);
  entity.statusDefinitions = clone(world.statusDefinitions || []);
  state.preferences.entitySystem = entity;
  state.markers = clone(scene.markers || []);
  state.attackAreas = clone(scene.attackAreas || []);
  state.sceneEvents = clone(scene.sceneEvents || []);
  state.preferences.featureStates = clone(scene.featureStates || {});
  delete state.preferences.featureInteractions;
  if (plainObject(scene.settings) && scene.settings.gridVisible !== undefined) {
    state.preferences.gridVisible = scene.settings.gridVisible !== false;
  }
  pruneCombatReferences(state);
  return state;
}

function projectGranularOperationState(state, operations, privateEvents = false, sharedPositionTokens = false) {
  if (privateEvents) {
    const scene = activeScene(worldFromState(state));
    // Unchanged projections remain internal read-only leaves. Only the replaced
    // history needs a fresh projection; the public reducer never uses this path.
    state.sceneEvents = clone(scene.sceneEvents || []);
    delete state.preferences.featureInteractions;
    if (scene.settings?.gridVisible !== undefined) state.preferences.gridVisible = scene.settings.gridVisible !== false;
    pruneCombatReferences(state);
    return state;
  }
  if (operations.some(operation => !GRANULAR_OPERATION_TYPES.has(operation.type))) {
    return projectWorldOperationState(state);
  }
  const world = worldFromState(state);
  const scene = activeScene(world);
  state.preferences ||= {};
  const entity = plainObject(state.preferences.entitySystem) ? state.preferences.entitySystem : {};
  entity.schemaVersion = STATUS_SCHEMA_VERSION;
  state.preferences.entitySystem = entity;
  if (operations.some(operation => operation.type === 'scene.activate')) {
    entity.tokens = cloneProjection(scene.tokens || []);
    state.markers = cloneProjection(scene.markers || []);
    state.attackAreas = cloneProjection(scene.attackAreas || []);
    state.sceneEvents = cloneProjection(scene.sceneEvents || []);
    state.preferences.featureStates = cloneProjection(scene.featureStates || {});
    if (plainObject(scene.settings) && scene.settings.gridVisible !== undefined) {
      state.preferences.gridVisible = scene.settings.gridVisible !== false;
    }
    pruneCombatReferences(state);
    return state;
  }
  for (const operation of operations) {
    const payload = operation.payload || {};
    if ((TOKEN_POSITION_TYPES.has(operation.type) || operation.type === 'window.traverse')
      && String(payload.sceneId || world.activeSceneId) === String(world.activeSceneId)) {
      const tokenId = String(payload.tokenId ?? '');
      const sceneIndex = scene.tokens?.findIndex(item => String(item?.id ?? '') === tokenId) ?? -1;
      const token = sceneIndex >= 0 ? scene.tokens[sceneIndex] : null;
      const index = String(entity.tokens?.[sceneIndex]?.id ?? '') === tokenId
        ? sceneIndex
        : (entity.tokens?.findIndex(item => String(item?.id ?? '') === tokenId) ?? -1);
      if (token && index >= 0) entity.tokens[index] = sharedPositionTokens ? token : clone(token);
      state.attackAreas = clone(scene.attackAreas || []);
    }
    if (operation.type === 'token.movePath' && String(payload.sceneId || world.activeSceneId) === String(world.activeSceneId)) {
      for (const tokenId of payload.tokenIds || []) {
        const token = scene.tokens?.find(item => String(item?.id ?? '') === String(tokenId));
        const index = entity.tokens?.findIndex(item => String(item?.id ?? '') === String(tokenId)) ?? -1;
        if (token && index >= 0) entity.tokens[index] = sharedPositionTokens ? token : clone(token);
      }
      state.attackAreas = clone(scene.attackAreas || []);
    }
    if ((operation.type === 'scene.featureState.patch' || operation.type === 'scene.door.use' || operation.type === 'scene.window.shutter')
      && String(payload.sceneId || world.activeSceneId) === String(world.activeSceneId)) {
      state.preferences.featureStates = plainObject(state.preferences.featureStates)
        ? state.preferences.featureStates
        : {};
      const featureId = String(payload.featureId || '');
      if (Object.hasOwn(scene.featureStates || {}, featureId)) {
        state.preferences.featureStates[featureId] = clone(scene.featureStates[featureId]);
      } else delete state.preferences.featureStates[featureId];
    }
    if (operation.type === 'scene.occlusion.configure'
      && String(operation.payload?.sceneId || world.activeSceneId) === String(world.activeSceneId)) {
      state.preferences.featureStates = clone(scene.featureStates || {});
    }
    if (operation.type === 'scene.settings.patch'
      && String(payload.sceneId || world.activeSceneId) === String(world.activeSceneId)) {
      state.preferences.gridVisible = scene.settings?.gridVisible !== false;
    }
  }
  delete state.preferences.featureInteractions;
  return state;
}

export function assertWorldOperationId(value) {
  const operationId = identifier(value, 'operationId');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(operationId)) {
    fail('operationId may only contain letters, numbers, dot, underscore, colon, and hyphen', 'invalid_operation_id');
  }
  return operationId;
}

export function normalizeWorldOperation(value, label = 'operation') {
  const source = object(value, label);
  const type = String(source.type || '').trim();
  if (!OPERATION_TYPES.has(type)) fail(`Unknown World operation: ${type || '(missing)'}`, 'unknown_world_operation');
  return Object.freeze({ type, payload: clone(plainObject(source.payload) ? source.payload : {}) });
}

export function assertWorldOperationMessage(message) {
  const source = object(message, 'message');
  if (source.type !== 'world.operation') fail('message.type must be world.operation', 'unknown_message');
  const operationId = assertWorldOperationId(source.operationId);
  if (!Number.isSafeInteger(source.baseRevision) || source.baseRevision < 0) {
    fail('world.operation requires a non-negative integer baseRevision', 'invalid_revision');
  }
  const values = Array.isArray(source.operations) ? source.operations : [source.operation];
  if (!values.length || values.length > WORLD_OPERATION_BATCH_LIMIT) {
    fail(`world.operation must contain 1-${WORLD_OPERATION_BATCH_LIMIT} operations`, 'world_operation_limit');
  }
  const operations = values.map((value, index) => normalizeWorldOperation(value, `operations[${index}]`));
  return Object.freeze({ operationId, baseRevision: source.baseRevision, operations });
}

function ensureVisionDefinition(world, id, scope, name) {
  const definitions = world.statusDefinitions ??= [];
  const existing = definitions.find(def => def.id === id);
  if (!existing) definitions.push(normalizeStatusDefinition({ id, scopes: [scope], name, category: 'buff',
    icon: id === 'rpgmap.vision-share' ? 'eye' : 'flame', color: '#ffb357' }));
  else if (!existing.scopes?.includes(scope) || existing.changes?.length) fail('Incompatible effect definition', 'invalid_status_reference');
}

function applyCanonicalOperation(state, operation, context = {}) {
  const world = worldFromState(state);
  const payload = operation.payload;
  const type = operation.type;
  const player = context.source?.role === 'player';
  if (player && ['token.move', 'token.movePath', 'token.slabDrop', 'token.undoMove', 'window.traverse'].includes(type)
    && sceneById(world, payload.sceneId).settings?.partyMovementLocked === true) {
    fail('GM 已锁定队伍移动', 'party_movement_locked');
  }

  if (['token.move','token.movePath','window.traverse'].includes(type)){
    const combat=state.preferences.combatSystem?.combat;
    if(combat?.state==='active'){
      const current=combat.combatants?.[combat.turnIndex];
      if(!current?.tokenId || current.tokenId!==payload.tokenId ||
        type==='token.movePath' && payload.tokenIds?.length!==1)
        fail('战斗中仅当前棋子可单独移动','combat_turn_locked');
      const scene=sceneById(world,payload.sceneId);
      const actor=scene.tokens.find(t=>t.id===payload.tokenId)?.actorId;
      if(!actor||actor!==current.actorId||!world.actors.some(a=>a.id===actor)||
          !context.validateTokenMovePath||!context.ruleset?.combat?.actionBudget||
          world.ruleset?.id!==context.ruleset.id||world.ruleset?.version!==context.ruleset.version)
        fail('缺少有效战斗绑定或移动策略','movement_policy_missing');
    }
  }

  if (type === 'actor.itemLight') {
    const { actor } = actorById(world, payload.actorId);
    const inventory = actor.system?.inventory;
    const item = Array.isArray(inventory) && inventory.find(i => i.id === payload.itemId);
    const light = item && (item.lighting || item.lightSource);
    if (!light || typeof payload.active !== 'boolean') fail('Unknown light item', 'item_not_found');
    if (payload.active && itemLightDepleted(item)) fail('Light item is depleted', 'item_depleted');
    const itemId = String(item.id);
    const updated = syncInventoryItemLight(actor, { ...item, lightSource: light }, payload.active);
    actor.effects = updated.effects.filter(e => e.id !== 'item-light-' + itemId);
    if (payload.active) {
      const effect = actor.effects.find(e => e.lightSource?.sourceItemId === itemId);
      if (!effect) fail('Invalid light settings', 'invalid_light');
      effect.definitionId = 'rpgmap.item-light.' + stableHash(itemId);
      ensureVisionDefinition(world, effect.definitionId, 'actor', '装备照明');
    }
    item.lighting = { ...light, lit: payload.active };
    item.lightActive = payload.active;
    return { action: type, actorId: actor.id, itemId };
  }

  if (type.startsWith('token.affiliation.')) {
    const scene = sceneById(world, payload.sceneId);
    const tokenId = identifier(payload.tokenId, 'tokenId');
    if (scene.id !== world.activeSceneId) fail('Inactive scene', 'scene_not_active');
    if (type === 'token.affiliation.spawn') {
      const owner = tokenById(scene, payload.ownerTokenId).token;
      const kind = payload.affiliationType;
      if (owner.affiliationType || owner.placement !== 'map' || !AFFILIATION_TYPES.includes(kind)) fail('Invalid owner or type', 'invalid_affiliation');
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(tokenId) || scene.tokens.some(t => t.id === tokenId)) fail('Invalid or duplicate Token', 'token_exists');
      const actorId = 'aff-' + tokenId;
      if (world.actors.some(a => a.id === actorId)) fail('Actor already exists', 'actor_exists');
      const map = operationMapForScene(context, scene);
      const orb = kind === 'light_construct';
      const name = String(payload.name || (orb ? '光球' : '召唤物')).trim().slice(0, 80);
      const controller = context.source?.role === 'player' ? context.source.userId : null;
      const draft = createAffiliationTokenDraft({
        id: tokenId, name, affiliationType: kind, ownerActorId: owner.actorId, controllerPlayerId: controller,
        x: Math.min((map.width || Infinity) - 0.5, owner.x + 1.5 / (map.metersPerUnit || 1)), y: owner.y, floorId: owner.floorId,
        baseVision: orb ? null : payload.baseVision, lightSource: orb ? payload.lightSource : null,
        visionShare: !orb && ['add', 'replace'].includes(payload.mode) ? { targetActorId: owner.actorId, mode: payload.mode } : null,
      });
      for (const effect of draft.effects) ensureVisionDefinition(world, effect.definitionId, 'token', orb ? '魔法光球' : '共享视野');
      const actor = createDefaultActor({ id: actorId, name, type: 'summon', disposition: 'friendly', ruleset: context.ruleset });
      actor.affiliationTokenId = tokenId;
      world.actors.push(actor);
      scene.tokens.push(normalizedToken({ ...draft, actorId, actorLink: false, placement: 'map',
        controllerUserIds: controller ? [controller] : [], visibility: { mode: 'public', userIds: [] },
        diameterMeters: 1, elevationMeters: owner.elevationMeters,
        followOnTransition: !orb && Boolean(payload.followOnTransition),
      }, actor, context));
      return { action: type, sceneId: scene.id, tokenId, actorId, created: true };
    }
    const { token } = tokenById(scene, tokenId);
    if (!AFFILIATION_TYPES.includes(token.affiliationType)) fail('Not an affiliation', 'invalid_affiliation');
    if (type === 'token.affiliation.dismiss') {
      const result = applyCanonicalOperation(state, { type: 'token.delete', payload: { sceneId: scene.id, tokenId } }, context);
      const actor = world.actors.find(a => a.id === token.actorId);
      if (actor?.affiliationTokenId === tokenId && !allActorTokens(world, actor.id).length) world.actors.splice(world.actors.indexOf(actor), 1);
      return { ...result, action: type };
    }
    if (token.affiliationType === 'light_construct' || !token.ownerActorId || !['add','replace','off'].includes(payload.mode)) fail('Invalid vision share', 'invalid_affiliation');
    token.effects = token.effects.filter(e => !e.visionShare);
    if (payload.mode !== 'off') {
      ensureVisionDefinition(world, 'rpgmap.vision-share', 'token', '共享视野');
      token.effects.push({ id: 'aff-share-' + token.id, definitionId: 'rpgmap.vision-share', enabled: true, stacks: 1,
        visionShare: { targetActorId: token.ownerActorId, mode: payload.mode } });
    }
    return { action: type, sceneId: scene.id, tokenId };
  }

  if (type === 'world.rename') {
    const name = String(payload.name || '').trim();
    if (!name) fail('world.rename requires name');
    world.name = name.slice(0, 160);
    return { action: type, worldId: String(world.id) };
  }

  if (type === 'world.settings.patch') {
    const patch = object(payload.patch, 'world.settings.patch.patch');
    const allowed = new Set(['combatResolutionMode', 'distanceUnit', 'playerSheetEditMode', 'infiniteAmmo', 'reactionCards', 'swiftConversion']);
    for (const key of Object.keys(patch)) {
      if (!allowed.has(key)) fail(`Unsupported World setting: ${key}`, 'world_setting_forbidden');
    }
    const next = { ...(plainObject(world.settings) ? world.settings : {}) };
    if (Object.hasOwn(patch, 'swiftConversion')) {
      if (!['gm','offline'].includes(context.source?.role) || !context.ruleset?.combat?.actionBudget ||
          typeof patch.swiftConversion !== 'boolean') fail('不可设置此房规', 'world_setting_forbidden');
      next.swiftConversion = patch.swiftConversion;
    }
    if (Object.hasOwn(patch, 'reactionCards')) {
      next.reactionCards = replaceReactionCards(state, patch.reactionCards, context);
    }
    if (Object.hasOwn(patch, 'combatResolutionMode')) {
      const mode = String(patch.combatResolutionMode || '').trim();
      if (!['auto', 'gm-review'].includes(mode)) {
        fail('combatResolutionMode must be auto or gm-review', 'world_setting_invalid');
      }
      next.combatResolutionMode = mode;
    }
    if (Object.hasOwn(patch, 'distanceUnit')) {
      const unit = String(patch.distanceUnit || '').trim();
      if (!['m', 'ft'].includes(unit)) {
        fail('distanceUnit must be m or ft', 'world_setting_invalid');
      }
      next.distanceUnit = unit;
    }
    if (Object.hasOwn(patch, 'playerSheetEditMode')) {
      const editMode = String(patch.playerSheetEditMode || '').trim();
      if (!['approval', 'direct'].includes(editMode)) {
        fail('playerSheetEditMode must be approval or direct', 'world_setting_invalid');
      }
      next.playerSheetEditMode = editMode;
    }
    if (Object.hasOwn(patch, 'infiniteAmmo')) {
      if (typeof patch.infiniteAmmo !== 'boolean') {
        fail('infiniteAmmo must be a boolean', 'world_setting_invalid');
      }
      next.infiniteAmmo = patch.infiniteAmmo;
    }
    world.settings = next;
    return { action: type, worldId: String(world.id), settings: clone(next) };
  }

  if (type === 'world.ruleCard.install' || type === 'world.ruleCard.remove') {
    if (!['gm','offline'].includes(context.source?.role)) fail('仅 GM 可以管理世界共享卡包','permission_denied');
    const changed = editWorldPacks(world,payload,context.ruleset,type === 'world.ruleCard.remove');
    return { action:type, worldId:world.id, packId:payload.packId || payload.pack?.packId, changed };
  }

  if (type === 'world.action.upsert') {
    const validated = validateActionDefinition(payload.action);
    if (!validated.valid) fail(validated.errors.join('; '), 'invalid_action');
    const list = Array.isArray(world.actions) ? world.actions.map(item => clone(item)) : [];
    const index = list.findIndex(item => String(item?.id) === validated.action.id);
    if (index < 0) {
      if (list.length >= 200) fail('World actions limit reached (200)', 'world_action_limit');
      list.push(validated.action);
    } else {
      list[index] = validated.action;
    }
    world.actions = list;
    return { action: type, actionId: validated.action.id, created: index < 0 };
  }

  if (type === 'world.action.remove') {
    const actionId = identifier(payload.actionId, 'actionId');
    const list = Array.isArray(world.actions) ? world.actions.map(item => clone(item)) : [];
    const index = list.findIndex(item => String(item?.id) === actionId);
    if (index < 0) return { action: type, actionId, removed: false };
    list.splice(index, 1);
    world.actions = list;
    return { action: type, actionId, removed: true };
  }

  if (type === 'world.folder.upsert') {
    const folder = object(payload.folder, 'world.folder.upsert.folder');
    const folderId = identifier(folder.id, 'folder.id');
    const name = String(folder.name || '').trim().slice(0, 60);
    if (!name) fail('Folder name is required', 'invalid_folder');
    const category = String(folder.category || '').trim();
    if (!['pc', 'npc', 'monster', 'action', 'marker'].includes(category)) {
      fail(`Invalid folder category: ${category}`, 'invalid_folder');
    }
    const list = Array.isArray(world.folders) ? world.folders.map(item => clone(item)) : [];
    const entry = {
      id: folderId,
      name,
      category,
      ...(typeof folder.sort === 'number' && Number.isFinite(folder.sort) ? { sort: Math.trunc(folder.sort) } : {}),
    };
    const index = list.findIndex(item => String(item?.id) === folderId);
    if (index >= 0 && list[index].category !== category) fail('不能跨分类移动文件夹', 'invalid_folder');
    const parentId = Object.hasOwn(folder, 'parentId') ? folder.parentId : list[index]?.parentId;
    if (parentId) {
      entry.parentId = identifier(parentId, 'folder.parentId');
      const seen = new Set([folderId]);
      for (let id = entry.parentId; id;) {
        if (seen.has(id)) fail('不能将文件夹移到自身或下级目录', 'invalid_folder');
        seen.add(id);
        const parent = list.find(item => item.id === id);
        if (!parent || parent.category !== category) fail('上级文件夹不存在或不在同一分类', 'invalid_folder');
        id = parent.parentId;
      }
    }
    if (index < 0) {
      if (list.length >= 200) fail('World folders limit reached (200)', 'world_folder_limit');
      list.push(entry);
    } else {
      list[index] = entry;
    }
    world.folders = list;
    return { action: type, folderId, created: index < 0 };
  }

  if (type === 'world.folder.remove') {
    const folderId = identifier(payload.folderId, 'folderId');
    const list = Array.isArray(world.folders) ? world.folders.map(item => clone(item)) : [];
    const index = list.findIndex(item => String(item?.id) === folderId);
    if (index >= 0) {
      const [removed] = list.splice(index, 1);
      for (const child of list) if (child?.parentId === folderId) {
        if (removed.parentId) child.parentId = removed.parentId;
        else delete child.parentId;
      }
      world.folders = list;
    }
    // 清理引用该子文件夹的角色与共享技能归属，保留条目回到分类根目录
    if (Array.isArray(world.actors)) {
      world.actors = world.actors.map(actor => (
        actor && String(actor.folder || '') === folderId
          ? { ...actor, folder: null }
          : actor
      ));
    }
    if (Array.isArray(world.actions)) {
      world.actions = world.actions.map(action => (
        action && String(action.folder || '') === folderId
          ? { ...action, folder: null }
          : action
      ));
    }
    return { action: type, folderId, removed: index >= 0 };
  }

  if (type === 'actor.action.upsert' || type === 'actor.action.remove') {
    const requestedId = String(type === 'actor.action.upsert' ? payload.action?.id : payload.actionId).trim();
    if (context.ruleset?.combat?.grantedAction?.(requestedId))
      fail('资源授予的能力随来源更新，请调整对应特性', 'card_edit_required');
    const tokenId = payload.tokenId == null || payload.tokenId === '' ? null : identifier(payload.tokenId, 'tokenId');
    const scene = tokenId ? (payload.sceneId ? sceneById(world, payload.sceneId) : activeScene(world)) : null;
    const tokenRecord = tokenId ? tokenById(scene, tokenId) : null;
    const syntheticToken = tokenRecord?.token?.actorLink === false ? tokenRecord.token : null;
    const actorId = payload.actorId == null || payload.actorId === ''
      ? (tokenRecord ? String(tokenRecord.token.actorId) : '')
      : identifier(payload.actorId, 'actorId');
    if (!actorId) fail(`${type} requires actorId or tokenId`);
    if (tokenRecord && String(tokenRecord.token.actorId) !== actorId) {
      fail('Actor does not own this token', 'actor_token_mismatch');
    }

    const library = context.ruleset?.actor?.cardLibrary;
    if (library) {
      const cardLibrary = syntheticToken?.actorDelta?.system?.cardLibrary ?? actorById(world, actorId).actor.system?.cardLibrary;
      if (library.linkedCard({ cardLibrary }, 'actions', requestedId)) {
        fail('请通过持有的通用规则卡调整此动作', 'card_edit_required');
      }
    }

    let targetContainer = null;
    if (syntheticToken) {
      const nextToken = clone(syntheticToken);
      nextToken.actorDelta = plainObject(nextToken.actorDelta) ? nextToken.actorDelta : {};
      nextToken.actorDelta.system = plainObject(nextToken.actorDelta.system) ? nextToken.actorDelta.system : {};
      // The first instance edit forks the inherited action list. An explicit
      // empty array means the instance has deliberately removed all actions.
      const actions = nextToken.actorDelta.system.actions ?? actorById(world, actorId).actor.system?.actions;
      const list = Array.isArray(actions) ? clone(actions) : [];
      targetContainer = {
        list,
        commit(updatedList) {
          nextToken.actorDelta.system.actions = updatedList;
          const sceneIndex = world.scenes.findIndex(item => String(item?.id) === String(scene.id));
          world.scenes = world.scenes.slice();
          world.scenes[sceneIndex] = { ...scene, tokens: scene.tokens.slice() };
          world.scenes[sceneIndex].tokens[tokenRecord.index] = nextToken;
          if (String(scene.id) === String(world.activeSceneId) && state.preferences?.entitySystem?.tokens) {
            const entityTokens = state.preferences.entitySystem.tokens.slice();
            const eIdx = entityTokens.findIndex(item => String(item?.id) === String(nextToken.id));
            if (eIdx >= 0) entityTokens[eIdx] = clone(nextToken);
            state.preferences.entitySystem = { ...state.preferences.entitySystem, tokens: entityTokens };
          }
        },
      };
    } else {
      const actorIndex = (world.actors || []).findIndex(item => String(item?.id) === actorId);
      if (actorIndex < 0) fail(`Actor does not exist: ${actorId}`, 'actor_not_found');
      const nextActor = clone(world.actors[actorIndex]);
      nextActor.system = plainObject(nextActor.system) ? nextActor.system : {};
      const list = Array.isArray(nextActor.system.actions) ? nextActor.system.actions.map(item => clone(item)) : [];
      targetContainer = {
        list,
        commit(updatedList) {
          nextActor.system.actions = updatedList;
          nextActor.updatedAt = String(context.now || new Date().toISOString());
          world.actors = world.actors.slice();
          world.actors[actorIndex] = nextActor;
          if (state.preferences?.entitySystem?.actors) {
            const entityActors = state.preferences.entitySystem.actors.slice();
            const eIdx = entityActors.findIndex(item => String(item?.id) === actorId);
            if (eIdx >= 0) entityActors[eIdx] = clone(nextActor);
            state.preferences.entitySystem = { ...state.preferences.entitySystem, actors: entityActors };
          }
        },
      };
    }

    if (type === 'actor.action.upsert') {
      const validated = validateActionDefinition(payload.action);
      if (!validated.valid) fail(validated.errors.join('; '), 'invalid_action');
      const idx = targetContainer.list.findIndex(item => String(item?.id) === validated.action.id);
      if (idx < 0) {
        if (targetContainer.list.length >= MAX_ACTOR_ACTIONS) fail('角色动作数量超过 ' + MAX_ACTOR_ACTIONS, 'actor_action_limit');
        targetContainer.list.push(validated.action);
      } else {
        targetContainer.list[idx] = validated.action;
      }
      targetContainer.commit(targetContainer.list);
      return { action: type, actorId, tokenId: syntheticToken ? tokenId : null, actionId: validated.action.id, created: idx < 0 };
    }

    const actionId = identifier(payload.actionId, 'actionId');
    const idx = targetContainer.list.findIndex(item => String(item?.id) === actionId);
    if (idx < 0) return { action: type, actorId, tokenId: syntheticToken ? tokenId : null, actionId, removed: false };
    targetContainer.list.splice(idx, 1);
    targetContainer.commit(targetContainer.list);
    return { action: type, actorId, tokenId: syntheticToken ? tokenId : null, actionId, removed: true };
  }

  if (type === 'world.library.upsert' || type === 'world.library.delete') {
    if (payload.worldId != null && payload.worldId !== world.id) fail('Library World target mismatch', 'document_target_mismatch');
    const id = identifier(payload.entry?.id ?? payload.entryId, 'entryId');
    const previous = world.templateLibrary?.[id] ?? null;
    if (!Object.hasOwn(payload, 'expectedBodyRef') || payload.expectedBodyRef !== (previous?.bodyRef ?? null)) fail('Library entry changed', 'document_field_conflict');
    if (!Object.hasOwn(payload, 'expectedEntry') || !same(payload.expectedEntry, previous)) fail('Library metadata changed', 'document_field_conflict');
    world.templateLibrary = { ...world.templateLibrary };
    if (type === 'world.library.delete') delete world.templateLibrary[id];
    else world.templateLibrary[id] = normalizeLibraryEntry(payload.entry);
    assertTemplateLibrary(world.templateLibrary);
    return { changed: true };
  }

  if (type === 'journal.upsert' || type === 'journal.delete') {
    const journalId = identifier(payload.journal?.id ?? payload.journalId, 'journalId');
    const index = (world.journals || []).findIndex(entry => String(entry?.id) === journalId);
    const previous = index < 0 ? null : world.journals[index];
    if (!Object.hasOwn(payload, 'expected') || !same(payload.expected, previous)) {
      fail('Journal changed since editing began', 'document_field_conflict');
    }
    world.journals = [...(world.journals || [])];
    if (type === 'journal.delete') {
      if (index < 0) fail('Journal is missing', 'journal_not_found');
      world.journals.splice(index, 1);
    } else {
      const entry = normalizeJournalEntry(payload.journal);
      if (entry.id !== journalId) fail('Journal target mismatch', 'document_target_mismatch');
      if (index < 0) world.journals.push(entry);
      else world.journals[index] = entry;
    }
    return { action: type, journalId, created: type === 'journal.upsert' && index < 0 };
  }

  if (type === 'actor.copy') {
    const { actor: source } = actorById(world, identifier(payload.actorId, 'actorId'));
    const id = identifier(payload.newActorId, 'newActorId');
    if (world.actors.some(actor => actor.id === id)) fail('Actor already exists', 'duplicate_id');
    world.actors.push(copyActorTemplate(source, { id, name: payload.name || source.name, ruleset: context.ruleset }));
    return { changed: true };
  }

  if (type === 'actor.organization.update') {
    const { actor } = actorById(world, identifier(payload.actorId, 'actorId'));
    if (!Object.hasOwn(payload, 'expected') || !same(payload.expected, actor.organization || {})) fail('Template organization changed', 'document_field_conflict');
    actor.organization = normalizeTemplateOrganization(payload.organization);
    return { changed: true };
  }

  if (type === 'actor.upsert') {
    let actor = clone(object(payload.actor, 'actor.upsert.actor'));
    const actorId = identifier(actor.id, 'actor.id');
    const index = (world.actors || []).findIndex(item => String(item?.id ?? '') === actorId);
    if (context.ruleset) actor = normalizeActorDocument(actor, { ruleset: context.ruleset });
    else Object.assign(actor, normalizeActorClassification(actor));
    if (index >= 0) {
      const previous = world.actors[index];
      const instances = allActorTokens(world, actorId);
      if (actorUsesIndependentInstances(actor) && instances.some(({ token }) => token.actorLink !== false)) {
        fail('Independent Actor templates require detached Token instances', 'instance_detach_required');
      }
      assertVariantsRemainUsable(previous, actor, instances, context.ruleset);
      for (const { token } of instances) {
        if (token.actorLink !== false) continue;
        token.actorDelta = rebaseActorDelta(previous, actor, token.actorDelta, { ruleset: context.ruleset });
      }
    }
    if (index < 0) world.actors.push(actor);
    else world.actors[index] = actor;
    return { action: type, actorId, created: index < 0 };
  }

  if (type === 'actor.portrait.update') {
    const actorId = identifier(payload.actorId, 'actorId');
    const record = actorById(world, actorId);
    const portrait = context.ruleset?.actor?.portrait;
    if (!portrait) fail('Actor portrait contract is unavailable', 'actor_portrait_unsupported');
    if (payload.reference !== null && !/^asset:[a-f0-9]{64}$/.test(payload.reference)) fail('Portrait requires a persisted image reference', 'invalid_content_reference');
    if (!Object.hasOwn(payload, 'expectedReference') || !Object.hasOwn(payload, 'variantId')) fail('Portrait requires its previous reference and variant', 'field_precondition_required');
    const current = portrait.describe(record.actor);
    if ((current.reference || null) !== payload.expectedReference || (current.variantId || null) !== payload.variantId) fail('Portrait or variant changed since editing began', 'document_field_conflict');
    portrait.update(record.actor, { reference: payload.reference });
    record.actor.updatedAt = String(context.now || new Date().toISOString());
    return { action: type, actorId };
  }

  if (type === 'actor.metadata.update') {
    const actorId = identifier(payload.actorId, 'actorId');
    const record = actorById(world, actorId);
    const changes = object(payload.changes, 'actor.metadata.update.changes');
    const fields = Object.keys(changes);
    if (!fields.length || fields.some(key => !['name', 'type', 'partyId', 'disposition', 'folder'].includes(key))) fail('Actor metadata fields are not allowed', 'actor_metadata_field_forbidden');
    const expected = object(payload.expected, 'actor.metadata.update.expected');
    if (Object.keys(expected).some(key => !fields.includes(key)) || fields.some(key => !Object.hasOwn(expected, key))) fail('Each metadata field requires its previous value', 'field_precondition_required');
    for (const key of fields) {
      if (String(record.actor[key] ?? '') !== String(expected[key] ?? '')) fail('Actor field changed since editing began', 'document_field_conflict');
      if (changes[key] !== null && typeof changes[key] !== 'string') fail('Actor metadata must be text');
    }
    const next = { ...record.actor, ...changes };
    next.name = String(next.name || '').trim().slice(0, 80) || '未命名角色';
    if (Object.hasOwn(changes, 'type') && !['pc', 'npc', 'monster', 'summon', 'other'].includes(next.type)) fail('Unknown Actor classification');
    if (Object.hasOwn(changes, 'partyId')) next.partyId = String(next.partyId || '').trim().slice(0, 80) || null;
    if (Object.hasOwn(changes, 'disposition')) {
      if (changes.disposition === null || changes.disposition === '') {
        next.disposition = normalizeActorClassification({ type: next.type }).disposition;
      } else {
        const parsed = parseExplicitDisposition(changes.disposition);
        if (!parsed || !ACTOR_DISPOSITIONS.includes(parsed)) fail('Unknown Actor disposition');
        next.disposition = parsed;
      }
    }
    if (Object.hasOwn(changes, 'folder')) next.folder = String(changes.folder || '').trim().slice(0, 160) || null;
    if (actorUsesIndependentInstances(next) && allActorTokens(world, actorId).some(({ token }) => token.actorLink !== false)) fail('Independent templates require instance conversion', 'instance_detach_required');
    next.updatedAt = String(context.now || new Date().toISOString());
    world.actors[record.index] = next;
    return { action: type, actorId };
  }

  if (type === 'actor.publicProfile.update') {
    const actorId = identifier(payload.actorId, 'actorId');
    const record = actorById(world, actorId);
    const statusDefinitionIds = (world.statusDefinitions || []).map(definition => String(definition?.id || '')).filter(Boolean);
    if (payload.expected !== undefined) {
      const current = normalizeActorPublicProfile(record.actor.publicProfile, { statusDefinitionIds });
      const expected = object(payload.expected, 'actor.publicProfile.update.expected');
      for (const key of Object.keys(object(payload.publicProfile, 'publicProfile'))) {
        if (!Object.hasOwn(current, key) || !Object.hasOwn(expected, key)) fail('Public profile field requires its previous value', 'field_precondition_required');
        if (JSON.stringify(current[key]) !== JSON.stringify(expected[key])) fail('Public profile field changed since editing began', 'document_field_conflict');
      }
    }
    record.actor.publicProfile = normalizeActorPublicProfile(
      { ...record.actor.publicProfile, ...object(payload.publicProfile, 'actor.publicProfile.update.publicProfile') },
      { statusDefinitionIds },
    );
    record.actor.updatedAt = String(context.now || new Date().toISOString());
    return { action: type, actorId };
  }

  if (type === 'actor.runtime.perform') {
    const scene = sceneById(world, payload.sceneId);
    const runtimeOperation = object(payload.operation, 'actor.runtime.perform.operation');
    if (!context.ruleset) fail('Actor runtime operation requires Ruleset', 'ruleset_required');
    const scope = bindWorldRules(world, context.ruleset);
    // Resolve the current scoped actor after prior operations in this transaction.
    const applyRuntime = (actor, token) => performActorOperation(actor, runtimeOperation, {
      ...context, scope, actor, token, effects: resolveActorEffects(actor, world.statusDefinitions),
    });
    if (payload.tokenId != null) {
      const { index, token } = tokenById(scene, payload.tokenId);
      if (payload.actorId && payload.actorId !== token.actorId) fail('棋子对应的角色已变化', 'actor_token_mismatch');
      const baseRecord = actorById(world, token.actorId);
      if (token.actorLink === false) {
        const currentDelta = normalizeActorDelta(baseRecord.actor, token.actorDelta, { ruleset: context.ruleset });
        const resolved = normalizeActorDocument(mergeActorDelta(baseRecord.actor, currentDelta), { ruleset: context.ruleset });
        const applied = applyRuntime(resolved, token);
        if (!applied.changed) fail('Actor runtime operation was rejected', applied.blocked || 'actor_operation_blocked');
        scene.tokens[index] = {
          ...token,
          actorDelta: createActorDelta(baseRecord.actor, resolved, {
            ruleset: context.ruleset,
            currentDelta,
          }),
        };
        return { action: type, sceneId: String(scene.id), tokenId: String(token.id), actorId: String(token.actorId), synthetic: true };
      }
      const applied = applyRuntime(baseRecord.actor, token);
      if (!applied.changed) fail('Actor runtime operation was rejected', applied.blocked || 'actor_operation_blocked');
      world.actors[baseRecord.index] = baseRecord.actor;
      return { action: type, sceneId: String(scene.id), tokenId: String(token.id), actorId: String(token.actorId), synthetic: false };
    }
    const record = actorById(world, payload.actorId);
    if (actorUsesIndependentInstances(record.actor)) {
      fail('Monster, NPC, and summon runtime operations require tokenId', 'instance_target_required');
    }
    const applied = applyRuntime(record.actor);
    if (!applied.changed) fail('Actor runtime operation was rejected', applied.blocked || 'actor_operation_blocked');
    world.actors[record.index] = record.actor;
    return { action: type, actorId: String(record.actor.id), synthetic: false };
  }

  if (type === 'actor.instances.detach') {
    const record = actorById(world, payload.actorId);
    if (Object.hasOwn(payload, 'expectedType') && payload.expectedType !== record.actor.type) fail('Actor classification changed since editing began', 'document_field_conflict');
    if (payload.actorType !== undefined) {
      record.actor.type = normalizeActorClassification({
        ...record.actor,
        type: payload.actorType,
        partyId: payload.partyId === undefined ? record.actor.partyId : payload.partyId,
        disposition: payload.disposition === undefined ? record.actor.disposition : payload.disposition,
      }).type;
      if (payload.partyId !== undefined) record.actor.partyId = normalizeActorClassification({
        ...record.actor, partyId: payload.partyId,
      }).partyId;
    }
    if (payload.disposition !== undefined) {
      const parsed = parseExplicitDisposition(payload.disposition);
      if (payload.disposition !== null && payload.disposition !== '' && !parsed) fail('Unknown Actor disposition');
      record.actor.disposition = parsed || normalizeActorClassification({ type: record.actor.type }).disposition;
    }
    let converted = 0;
    for (const { token } of allActorTokens(world, record.actor.id)) {
      if (token.actorLink === false) {
        token.actorDelta = normalizeActorDelta(record.actor, token.actorDelta, { ruleset: context.ruleset });
        continue;
      }
      token.actorLink = false;
      token.actorDelta = createInitialActorDelta(record.actor, { ruleset: context.ruleset });
      converted += 1;
    }
    return { action: type, actorId: String(record.actor.id), converted };
  }

  if (type === 'actor.delete') {
    const actorId = identifier(payload.actorId, 'actorId');
    const index = (world.actors || []).findIndex(actor => String(actor?.id ?? '') === actorId);
    if (index < 0) fail(`Unknown Actor: ${actorId}`, 'actor_not_found');
    const tokenIds = [];
    const owed=context.ruleset?.combat?.pendingObligation;
    if(owed&&(owed(world.actors[index])||world.scenes.some(s=>s.tokens.some(t=>t.actorId===actorId&&owed(t.actorDelta)))))
      fail('请先结清持续状态','pending_obligation');
    for (const scene of world.scenes || []) {
      const removed = (scene.tokens || []).filter(token => String(token?.actorId ?? '') === actorId);
      removed.forEach(token => {
        tokenIds.push(String(token.id));
        detachTokenAnchors(scene, token);
      });
      scene.tokens = (scene.tokens || []).filter(token => String(token?.actorId ?? '') !== actorId);
    }
    world.actors.splice(index, 1);
    return { action: type, actorId, tokenIds };
  }

  if (type.startsWith('token.')) {
    const scene = sceneById(world, payload.sceneId);
    if (type === 'token.create' || type === 'token.upsert') {
      const token = clone(object(payload.token, `${type}.token`));
      if (token.sizeProfileVersion !== undefined &&
          (token.sizeProfileVersion !== 2 || ![1,1.5,5,10,20].includes(token.diameterMeters)))
        fail('未知体型版本或无效直径','invalid_size_profile');
      const tokenId = identifier(token.id, 'token.id');
      const actorId = identifier(token.actorId, 'token.actorId');
      const actor = actorById(world, actorId).actor;
      const normalized = normalizedToken(token, actor, context);
      const index = (scene.tokens || []).findIndex(item => String(item?.id ?? '') === tokenId);
      if (type === 'token.create' && index >= 0) fail(`Token already exists: ${tokenId}`, 'token_exists');
      if (index < 0) scene.tokens.push(normalized);
      else scene.tokens[index] = normalized;
      return { action: type, sceneId: String(scene.id), tokenId, created: index < 0 };
    }
    if (type === 'token.movePath') {
      const leaderId = identifier(payload.tokenId, 'tokenId');
      const tokenIds = [...new Set(array(payload.tokenIds, 'tokenIds').map((value, index) => identifier(value, `tokenIds[${index}]`)))];
      if (!tokenIds.length || tokenIds.length > WORLD_OPERATION_BATCH_LIMIT || !tokenIds.includes(leaderId)) {
        fail('token.movePath requires 1-64 Token ids including the leader', 'world_operation_limit');
      }
      const waypoints = array(payload.waypoints, 'waypoints').map((point, index) => ({
        x: finite(point?.x, `waypoints[${index}].x`),
        y: finite(point?.y, `waypoints[${index}].y`),
        ...(point?.elevationMeters === undefined ? {} : { elevationMeters: finite(point.elevationMeters, `waypoints[${index}].elevationMeters`) }),
      }));
      if (!waypoints.length || waypoints.length > 64) fail('token.movePath requires 1-64 waypoints', 'world_operation_limit');
      const expectedOrigins = plainObject(payload.expectedOrigins) ? payload.expectedOrigins : {};
      if (payload.journey && !context.verifiedJourney) fail('需要宿主确认长程计划','journey_unavailable');
      const leaderRecord = tokenById(scene, leaderId);
      if (leaderRecord.token.placement !== 'map') fail('Movement leader is not on the map', 'token_not_on_map');
      const leaderOrigin = { x: Number(leaderRecord.token.x), y: Number(leaderRecord.token.y), elevationMeters: Number(leaderRecord.token.elevationMeters) || 0 };
      const motion = [];
      const records = tokenIds.map(tokenId => {
        const record = tokenById(scene, tokenId);
        const token = record.token;
        if (token.placement !== 'map') fail(`Token ${tokenId} is not on the map`, 'token_not_on_map');
        const origin = { x: Number(token.x), y: Number(token.y), elevationMeters: Number(token.elevationMeters) || 0 };
        const expected = expectedOrigins[tokenId];
        if (!plainObject(expected)
          || !Number.isFinite(expected.x) || !Number.isFinite(expected.y)
          || Math.abs(Number(expected.x) - origin.x) > 0.000001
          || Math.abs(Number(expected.y) - origin.y) > 0.000001
          || (expected.floorId !== undefined && expected.floorId !== token.floorId)
          || (expected.elevationMeters !== undefined
            && Math.abs(Number(expected.elevationMeters) - origin.elevationMeters) > 0.000001)) {
          const error = new Error(`Token ${tokenId} moved since this route was planned`);
          error.code = 'entity_conflict';
          error.conflictIds = [tokenId];
          throw error;
        }
        const offset = { x: origin.x - leaderOrigin.x, y: origin.y - leaderOrigin.y, elevationMeters: origin.elevationMeters - leaderOrigin.elevationMeters };
        const route = waypoints.map(point => ({
          x: point.x + offset.x,
          y: point.y + offset.y,
          elevationMeters: (point.elevationMeters ?? leaderOrigin.elevationMeters) + offset.elevationMeters,
        }));
        const operationMap = operationMapForScene(context, scene);
        for (const [index, point] of route.entries()) {
          const width = Number(operationMap.width);
          const height = Number(operationMap.height);
          if ((Number.isFinite(width) && (point.x < 0 || point.x > width))
            || (Number.isFinite(height) && (point.y < 0 || point.y > height))) {
            fail(`Token ${tokenId} waypoint ${index + 1} is outside the Scene`, 'movement_out_of_bounds');
          }
        }
        if (payload.journey && context.verifiedJourney) {
          const remaining = payload.journey.points.slice(payload.journey.seq).map(p=>({
            x:p.x+offset.x,y:p.y+offset.y,elevationMeters:origin.elevationMeters
          }));
          const whole=context.validateTokenMovePath({state,world,scene,token,origin:clone(origin),
            waypoints:remaining,movementMode:payload.movementMode,checkLanding:true});
          if (!whole?.valid) fail('剩余路线不可用',whole?.code||'path_blocked');
        }
        const validation = context.validateTokenMovePath?.({
          state, world, scene, token, origin: clone(origin), waypoints: clone(route), method: payload.method, checkLanding: true,
          movementMode: payload.movementMode, verticalAction: payload.verticalAction,
        });
        if (validation === false || validation?.valid === false) {
          fail(validation?.reason || `Token ${tokenId} route is not allowed`, validation?.code || 'path_blocked');
        }
        if (validation?.supportedRoute) {
          origin.floorId = resolveTokenFloorId(token, operationMap);
          return { ...record, tokenId, origin, route: validation.supportedRoute, validation };
        }
        return { ...record, tokenId, origin, route, validation };
      });
      if (records.length > 1 && scene.triggers?.some(t => t.enabled)) {
        const stop = firstPartyEntry(world, scene, records);
        if (stop) {
          const {index,t} = stop;
          for (const record of records) {
            const a = record.route[index-1] || record.origin, b = record.route[index];
            if (!b || record.route.length !== waypoints.length) fail('路径分层不一致','path_blocked');
            const u = Math.min(1, t + 1e-7 / Math.max(1, Math.hypot(b.x-a.x,b.y-a.y)));
            const dest = {x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,elevationMeters:a.elevationMeters};
            const prefix = [...record.route.slice(0,index),dest];
            const value = reprice(context,state,world,scene,world.actors,record.token,prefix,payload);
            record.route = value?.supportedRoute || prefix;
            record.validation = value;
          }
        }
      }
      const batch=scene.fields?.length||scene.fieldTasks?.length?fieldBatch(state,scene,operationMapForScene(context,scene),context,'move'):null;
      const priorActors=batch&&world.actors.slice();
      if(batch && records.length>1)batch.moveParty(records,payload.movementMode||'walk');
      for (const record of records) {
        if(batch) {
          const token={...record.token};
          const short=records.length>1?record.partyPrefix:batch.move(record.token,record.route,record.validation?.movementMode||payload.movementMode||'walk',false,record.validation?.contactRoute);
          if(short){
            record.route=short;
            record.validation=reprice(context,state,world,scene,priorActors,token,short,payload);
          }
        }
        const destination = record.route.at(-1);
        if (payload.journey && record.validation?.movementState) {
          const spentMeters = record.validation.costMeters + (context.journeyCosts?.[record.tokenId] || 0);
          const cap=scene.settings?.movementBudgetMetersPerTurn;
          if (scene.settings?.explorationMode!=='free' && cap!=null && spentMeters>cap+1e-9)
            fail('长程累计耗费超出限制','movement_budget_exceeded');
          record.validation={...record.validation,movementState:{...record.validation.movementState,spentMeters}};
        }
        scene.tokens[record.index] = {
          ...record.token,
          placement: 'map', x: destination.x, y: destination.y,
          elevationMeters: destination.elevationMeters,
          ...(destination.floorId ? { floorId: destination.floorId } : {}),
          ...(record.validation?.movementState || record.token.movement
            ? { movement: clone(record.validation?.movementState || record.token.movement) }
            : {}),
          featureId: null,
        };
        updateTokenAnchors(scene, record.tokenId, destination);
        motion.push({
          tokenId: record.tokenId,
          from: clone(record.origin),
          waypoints: clone(record.route),
          to: clone(destination),
          method: payload.method === 'keyboard' ? 'keyboard' : 'drag',
          movementMode: record.validation?.movementMode || payload.movementMode || 'walk',
          costMeters: Number(record.validation?.costMeters) || 0,
        });
      }
      const legacy = applyMovementTriggers(world, scene, motion, context);
      const triggered=batch?.finish({irreversible:legacy})||legacy;
      return { action: type, sceneId: String(scene.id), tokenId: leaderId, tokenIds, motion,
        ...(triggered ? { triggered: true } : context.movementHistory ? { moveId: context.movementHistory.nextId() } : {}) };
    }
    if (type === 'token.undoMove') {
      if (Object.keys(payload).some(k => !['sceneId', 'tokenId', 'moveId'].includes(k))) {
        fail('撤销移动只接受原移动标识', 'invalid_world_operation');
      }
      const members = context.movementHistory?.read(state, scene, payload, context.source, context.sessionId);
      if (!members?.length || !context.validateTokenMovePath) fail('该移动已失效，请检查场景或回合变化', 'movement_undo_stale');
      const motion = members.map(member => {
        const { token, index } = tokenById(scene, member.id);
        const from = { x: token.x, y: token.y, elevationMeters: token.elevationMeters ?? 0 };
        const to = member.waypoints.at(-1);
        // A reversal restores the prior spend. Recheck the reverse path for
        // obstacles and capabilities without charging the movement budget twice.
        // A fall cannot be walked in reverse. Revalidate the original path from its
        // trusted receipt, including the floor transitions, before restoring it.
        const replay = to.floorId && (to.floorId !== token.floorId || to.elevationMeters !== from.elevationMeters);
        const args = replay ? {
          token: { ...token, ...to }, origin: to,
          waypoints: [...member.waypoints.slice(0,-1).reverse(), from].map(p => ({ x:p.x, y:p.y, elevationMeters:to.elevationMeters })),
        } : { token, origin: from, waypoints: member.waypoints };
        const validation = context.validateTokenMovePath({ state, world, ...args, operationType: 'token.undoMove',
          scene: { ...scene, settings: { ...scene.settings, movementBudgetMetersPerTurn: null } },
          movementMode: member.movementMode });
        if (replay && (validation?.supportedRoute?.at(-1)?.floorId !== token.floorId ||
            validation.supportedRoute.at(-1).elevationMeters !== from.elevationMeters))
          fail('落点或楼层已变化', 'movement_undo_stale');
        if (!validation?.valid) fail(validation?.reason || '当前无法撤销移动', validation?.code || 'movement_undo_blocked');
        const restored = { ...token, ...to };
        if (member.previous === undefined) delete restored.movement;
        else restored.movement = member.previous;
        scene.tokens[index] = restored;
        updateTokenAnchors(scene, member.id, to);
        return { tokenId: member.id, from, waypoints: member.waypoints, to, method: 'undo', costMeters: 0 };
      });
      return { action: type, sceneId: scene.id, tokenId: payload.tokenId, tokenIds: members.map(m => m.id), motion };
    }
    const { index, token } = tokenById(scene, payload.tokenId);
    if (type === 'token.slabDrop') {
      if (Object.keys(payload).some(key => !['sceneId', 'tokenId', 'portalId'].includes(key))
        || ![payload.sceneId, payload.tokenId, payload.portalId].every(id => typeof id === 'string' && id.trim())) {
        fail('A slab drop accepts only Scene, Token and breach IDs', 'portal_invalid_payload');
      }
      if (token.locked) fail('Token is locked', 'token_locked');
      const mapPackage = operationMapForScene(context, scene);
      const hits = deriveSceneState(scene.sceneEvents || []).floorSlabHits;
      const portal = deriveDynamicSlabBreachPortals(hits, mapPackage).find(p => p.id === payload.portalId);
      // Control and combat turn are checked by the caller against the current session.
      const use = validatePortalUse({ portal, tokens: [token], scene, mapPackage, isGm: true });
      if (!use.valid) fail(use.reason, use.code);
      const plan = planFloorPortalTransfer({ portal, tokens: [token], mapPackage, scene });
      const next = plan.ops[0].payload.token;
      const validation = context.validateTokenMovePath?.({ state, world, scene, token,
        origin: { x: token.x, y: token.y, elevationMeters: token.elevationMeters }, destination: next, operationType: type });
      if (validation === false || validation?.valid === false) fail(validation?.reason || 'Movement is not allowed', validation?.code || 'path_blocked');
      const landing=fieldBatch(state,scene,mapPackage,context,'fall');
      landing?.move(token,[next],'walk',true);
      if(token.actorLink===false)next.actorDelta=token.actorDelta;
      scene.tokens[index] = next;
      updateTokenAnchors(scene, token.id, next);
      landing?.finish();
      return { action: type, sceneId: scene.id, tokenId: token.id, portalId: portal.id, ...plan.movedTokens[0] };
    }
    if (type === 'token.move' || type === 'token.reposition') {
      if (type === 'token.reposition' && !['gm', 'offline'].includes(context.source?.role)) {
        fail('Only the GM can reposition Tokens', 'token_reposition_gm_only');
      }
      if (type === 'token.reposition' && payload.placement === 'feature') fail('Reposition requires a map destination', 'invalid_destination');
      const next = { ...token };
      if (payload.placement === 'feature') {
        next.placement = 'feature';
        next.featureId = identifier(payload.featureId, 'featureId');
        next.x = null;
        next.y = null;
      } else {
        next.placement = 'map';
        next.x = finite(payload.x, 'x');
        next.y = finite(payload.y, 'y');
        if (payload.elevationMeters !== undefined) next.elevationMeters = finite(payload.elevationMeters, 'elevationMeters');
        next.featureId = null;
        const operationMap = operationMapForScene(context, scene);
        if ((Number.isFinite(operationMap.width) && (next.x < 0 || next.x > operationMap.width))
          || (Number.isFinite(operationMap.height) && (next.y < 0 || next.y > operationMap.height))) {
          fail('Movement destination is outside the Scene', 'movement_out_of_bounds');
        }
      }
      if ((payload.passageId!=null || /^(?:stairs|pit|chimney)-/.test(payload.verticalAction)) && !context.validateTokenMovePath)
        fail('当前环境无法验证通道', 'invalid_passage_destination');
      const validation = context.validateTokenMovePath?.({ state, world, scene, token, passageId:payload.passageId,
        origin: { x: token.x, y: token.y, elevationMeters: token.elevationMeters }, destination: next, operationType: type, checkLanding: true,
        movementMode: payload.movementMode, verticalAction: payload.verticalAction });
      if (validation === false || validation?.valid === false) {
        fail(validation?.reason || 'Movement is not allowed', validation?.code || 'path_blocked');
      }
      for (const operation of validation?.statusOperations || []) context.enqueueStatusOperation(operation);
      if (validation?.supportedRoute) Object.assign(next, validation.supportedRoute.at(-1));
      if (validation?.movementState) next.movement = clone(validation.movementState);
      const batch=(scene.fields?.length||scene.fieldTasks?.length)&&token.placement==='map'&&next.placement==='map'?
        fieldBatch(state,scene,operationMapForScene(context,scene),context,type==='token.reposition'?'reposition':'move'):null;
      if(batch){
        const actors=world.actors.slice(),original={...token};
        const short=batch.move(token,validation?.supportedRoute||[next],validation?.movementMode||payload.movementMode||'walk',
          type==='token.reposition'||payload.passageId!=null||payload.verticalAction==='pit-jump'||payload.verticalAction==='pit-climb',validation?.contactRoute);
        if(short){
          const changed=reprice(context,state,world,scene,actors,original,short,payload);
          Object.assign(next,short.at(-1));
          if(validation?.anchorPoint)validation.anchorPoint=short.at(-1);
          if(changed?.movementState)next.movement=clone(changed.movementState);
        }
        if(token.actorLink===false)next.actorDelta=token.actorDelta;
      }
      scene.tokens[index] = next;
      updateTokenAnchors(scene, String(token.id), validation?.anchorPoint || (next.placement === 'map' ? next : null));
      const legacy=type === 'token.move' && token.placement === 'map' && next.placement === 'map'
        && applyMovementTriggers(world, scene, [{ tokenId: token.id, from: token, waypoints: [next] }], context);
      if (batch?.finish({irreversible:legacy})||legacy) {
        return { action: type, sceneId: String(scene.id), tokenId: String(token.id), triggered: true };
      }
      return { action: type, sceneId: String(scene.id), tokenId: String(token.id) };
    }
    if (type === 'token.actorDelta.replace') {
      if (token.actorLink !== false) fail('Linked Token cannot store actorDelta', 'token_actor_linked');
      if (payload.actorDelta !== null && !plainObject(payload.actorDelta)) fail('actorDelta must be an object or null');
      const actor = actorById(world, token.actorId).actor;
      scene.tokens[index] = {
        ...token,
        actorDelta: normalizeActorDelta(actor, payload.actorDelta || {}, { ruleset: context.ruleset }),
      };
      return { action: type, sceneId: String(scene.id), tokenId: String(token.id), actorId: String(token.actorId) };
    }
    if (type === 'token.access.patch') {
      const patch = object(payload.patch, 'token.access.patch.patch');
      const allowed = new Set(['controllerUserIds', 'visibility', 'vision']);
      if (Object.keys(patch).some(key => !allowed.has(key))) fail('token.access.patch contains unsupported fields');
      const actor = actorById(world, token.actorId).actor;
      const merged = { ...token, ...clone(patch) };
      if (plainObject(patch.visibility)) merged.visibility = { ...clone(token.visibility || {}), ...clone(patch.visibility) };
      if (plainObject(patch.vision)) merged.vision = { ...clone(token.vision || {}), ...clone(patch.vision) };
      scene.tokens[index] = normalizedToken(merged, actor, context);
      return { action: type, sceneId: String(scene.id), tokenId: String(token.id) };
    }
    if (type === 'token.delete') {
      const owed=context.ruleset?.combat?.pendingObligation;
      if(owed&&owed(token.actorLink===false?token.actorDelta:world.actors.find(a=>a.id===token.actorId)))
        fail('请先结清持续状态','pending_obligation');
      detachTokenAnchors(scene, token);
      scene.tokens.splice(index, 1);
      return { action: type, sceneId: String(scene.id), tokenId: String(token.id), actorId: String(token.actorId) };
    }
  }

  if (type.startsWith('marker.')) {
    const scene = sceneById(world, payload.sceneId);
    scene.markers = Array.isArray(scene.markers) ? scene.markers : [];
    if (type === 'marker.upsert') {
      const marker = normalizeMarker(payload.marker);
      const index = scene.markers.findIndex(item => String(item?.id ?? '') === marker.id);
      if (index < 0) scene.markers.push(marker);
      else scene.markers[index] = marker;
      return { action: type, sceneId: String(scene.id), markerId: marker.id, created: index < 0 };
    }
    const markerId = identifier(payload.markerId, 'markerId');
    const index = scene.markers.findIndex(item => String(item?.id ?? '') === markerId);
    if (index < 0) fail(`Unknown Marker: ${markerId}`, 'marker_not_found');
    if (type === 'marker.move') {
      scene.markers[index] = { ...scene.markers[index], x: finite(payload.x, 'x'), y: finite(payload.y, 'y') };
    } else scene.markers.splice(index, 1);
    return { action: type, sceneId: String(scene.id), markerId };
  }

  if (type === 'scene.party') {
    if (!['gm', 'offline'].includes(context.source?.role)) fail('仅主持人可管理分队', 'permission_denied');
    return applyPartyRequest(world, payload, scene => operationMapForScene(context, scene));
  }

  if(type==='scene.field'){
    const scene=activeScene(world);
    return editField(state,scene,operationMapForScene(context,scene),payload,context);
  }

  if (type === 'scene.environment.preset') {
    if (!['gm','offline'].includes(context.source?.role)) fail('只有 GM 可管理预设','permission_denied');
    const scene=activeScene(world);
    if(scene.id!==payload.sceneId)fail('当前场景已切换','scene_content_conflict');
    return {action:type,...changePreset(world,scene,payload,context,s=>operationMapForScene(context,s))};
  }

  if (type === 'scene.trigger') {
    if (!['gm', 'offline'].includes(context.source?.role)) fail('仅主持人可管理触发器', 'permission_denied');
    const scene = sceneById(world, payload.sceneId);
    if (scene.id !== world.activeSceneId) fail('请先切换到目标场景', 'scene_context_mismatch');
    return changeTrigger(scene, payload, operationMapForScene(context, scene));
  }

  if (type === 'scene.upsert') {
    const scene = clone(object(payload.scene, 'scene.upsert.scene'));
    const sceneId = identifier(scene.id, 'scene.id');
    const index = (world.scenes || []).findIndex(item => String(item?.id ?? '') === sceneId);
    const previous = world.scenes[index];
    if (!same(previous?.mapDesign, scene.mapDesign) ||
        previous?.mapDesign && !same(previous.mapPackage, scene.mapPackage)) {
      fail('请通过场景菜单预览并同步地图修正。', 'map_design_changed');
    }
    if (index < 0) {
      context.seedSceneTriggers?.(scene);
      world.scenes.push(scene);
    }
    else world.scenes[index] = scene;
    return { action: type, sceneId, created: index < 0 };
  }

  if (type === 'scene.activate') {
    const scene = sceneById(world, payload.sceneId);
    activateStateScene(state, scene.id);
    return { action: type, sceneId: String(scene.id) };
  }

  if (type === 'scene.delete') {
    const sceneId = identifier(payload.sceneId, 'sceneId');
    if (String(world.activeSceneId) === sceneId) fail('Active Scene cannot be deleted', 'scene_active_delete_forbidden');
    const index = (world.scenes || []).findIndex(scene => String(scene?.id ?? '') === sceneId);
    if (index < 0) fail(`Unknown Scene: ${sceneId}`, 'scene_not_found');
    world.scenes.splice(index, 1);
    validateGroups(world);
    return { action: type, sceneId };
  }

  if (type === 'scene.reset') {
    if (!['gm', 'offline'].includes(context.source?.role)) {
      fail('Only the GM can reset the Scene', 'scene_reset_gm_only');
    }
    const scene = sceneById(world, payload.sceneId);
    const tokenIds = (scene.tokens || []).map(token => String(token.id));
    for (const token of scene.tokens || []) detachTokenAnchors(scene, token);
    scene.tokens = [];
    scene.sceneEvents = [];
    resetFields(scene,operationMapForScene(context,scene));
    return { action: type, sceneId: String(scene.id), tokenIds };
  }

  if (type === 'scene.environment.reset' || type === 'scene.clear') {
    if (!['gm', 'offline'].includes(context.source?.role)) {
      fail('Only the GM can reset the Scene', 'scene_reset_gm_only');
    }
    const scene = sceneById(world, payload.sceneId);
    if (payload.expectedActiveSceneId !== undefined
      && (String(world.activeSceneId) !== identifier(payload.expectedActiveSceneId, 'expectedActiveSceneId')
        || String(scene.id) !== String(world.activeSceneId))) {
      fail('当前场景已切换，请重新操作', 'scene_content_conflict');
    }
    if(type==='scene.environment.reset'&&payload.restore){
      if(scene.id!==world.activeSceneId)fail('当前场景已切换','scene_content_conflict');
      resetEnvironment(world,scene,operationMapForScene(context,scene),payload);
      if(payload.restore==='original')scene.fog=normalizeFogState();
    }else{
      const map=operationMapForScene(context,scene);
      scene.sceneEvents = [];
      resetFields(scene,map);
      scene.featureStates = {};
      scene.occlusionShapes = [];
      scene.fog = normalizeFogState();
      if(scene.lights||map.lights)scene.lights=normalizeSceneLights((map.lights||[]).filter(l=>l.enabled!==false&&l.state!==undefined));
      delete scene.lighting;
    }
    const tokenIds = type === 'scene.clear' ? (scene.tokens || []).map(token => String(token.id)) : [];
    if (type === 'scene.clear') {
      scene.tokens = [];
      scene.markers = [];
      scene.attackAreas = [];
      scene.settings = createDefaultSceneSettings();
    }
    const positionConflicts = [];
    if (type === 'scene.environment.reset' && typeof context.validateTokenMovePath === 'function') {
      for (const token of scene.tokens || []) {
        if (token.placement !== 'map') continue;
        const position = { placement: 'map', x: Number(token.x), y: Number(token.y),
          elevationMeters: Number(token.elevationMeters) || 0 };
        // Use reposition validation to ignore locks and action restrictions.
        // This checks the restored geometry without moving or rewriting a Token.
        const validation = context.validateTokenMovePath({ state, world, scene, token,
          origin: position, destination: position, waypoints: [position], operationType: 'token.reposition' });
        if (validation?.valid === false && validation.code === 'path_blocked') positionConflicts.push(String(token.id));
      }
    }
    return { action: type, sceneId: String(scene.id), tokenIds,
      positionConflicts,
      resetScope: type === 'scene.clear' ? 'scene' : 'environment' };
  }

  if (type === 'scene.freeAction') {
    const scene=activeScene(world);
    return freeAction(state,scene,operationMapForScene(context,scene),payload,context,
      op=>guardedResolution(state,op,()=>applyCanonicalOperation(state,op,context)));
  }
  if (type === 'scene.groupCheck') {
    // Resolve on the transaction draft, after preceding buffs, movements or equipment changes.
    if (!['gm', 'offline'].includes(context.source?.role)) fail('仅 GM 可以发起团检', 'group_check_gm_only');
    const scene = activeScene(world);
    if (scene.id !== payload.sceneId) fail('当前场景已切换', 'scene_content_conflict');
    const { tokenIds, check, formula, dc, fear } = payload;
    const { ruleset, rng } = context;
    if (!Array.isArray(tokenIds) || !tokenIds.length || tokenIds.length > 32 || new Set(tokenIds).size !== tokenIds.length) {
      fail('请选择 1 至 32 个不同的棋子', 'invalid_group_check');
    }
    const members = tokenIds.map(tokenId => {
      const { token } = tokenById(scene, tokenId);
      const actor = resolveTokenActor(world, token.id, { ruleset }).actor;
      const { statuses: effects } = resolveStatuses({ schemaVersion: 4, actors: [actor], tokens: [token],
        statusDefinitions: world.statusDefinitions || [] }, { actor, token, ruleset });
      return { tokenId, actor, effects, name: token.name || actor.name || tokenId };
    });
    const rolled = groupCheck(members, ruleset, { formula, check, dc, rng, fear: fear === true });
    applyCanonicalOperation(state, { type: 'chat.append', payload: {
      event: 'roll', text: rolled.text, data: { tokenIds },
    } }, context);
    return { action: type, resolutionId: identifier(payload.resolutionId, 'resolutionId'), ...rolled };
  }
  if (type === 'scene.maneuver' || type === 'scene.weapon' || type === 'scene.ability') {
    const mapPackage = operationMapForScene(context, activeScene(world));
    const apply = type === 'scene.ability' ? applyAbilityCastToState : type === 'scene.weapon' ? applySceneWeapon : applySceneManeuver;
    const applied = apply(state, payload, { ...context, mapPackage });
    Object.assign(state, applied.state);
    return applied.result;
  }
  if (type === 'scene.reaction' || type === 'scene.spell.cast' || type === 'scene.spell.undo') {
    const mapPackage = operationMapForScene(context, activeScene(world));
    const apply = type === 'scene.reaction' ? applyReaction : type === 'scene.spell.cast' ? applySpellCastToState : undoSpellCast;
    const applied = apply(state, payload, { ...context, mapPackage });
    Object.assign(state, applied.state);
    const featureIds = applied.resolution.terrain?.affectedFeatureIds;
    if (featureIds?.length) validateSceneOcclusionGeometry(mapPackage, activeScene(worldFromState(state)), { featureIds });
    return applied.result;
  }

  if (type === 'scene.area.resolve' || type === 'scene.area.undo') {
    if (!['gm', 'offline'].includes(context.source?.role)) fail('只有 GM 可以结算范围', 'area_gm_only');
    const scene = activeScene(world);
    if (scene.id !== payload.sceneId) fail('当前场景已切换', 'scene_content_conflict');
    const resolutionId = identifier(payload.resolutionId, 'resolutionId');
    if (type === 'scene.area.undo') {
      Object.assign(state, undoSceneArea(state, scene, resolutionId, { ...context, mapPackage: operationMapForScene(context,scene) }));
      return { action: type, resolutionId };
    }
    const map = operationMapForScene(context, scene);
    const applied = applySceneArea(state, scene, map, { ...payload, resolutionId }, context);
    Object.assign(state, applied.state);
    const featureIds = applied.resolution.terrain?.affectedFeatureIds;
    if (featureIds?.length) validateSceneOcclusionGeometry(map, activeScene(worldFromState(state)), { featureIds });
    applyCanonicalOperation(state, { type: 'chat.append', payload: {
      event: 'combat', text: applied.text, data: applied.resolution,
    } }, context);
    return { action: type, resolutionId, amount: applied.amount, targetIds: applied.resolution.targeting.targetIds };
  }

  if (type === 'scene.content.replace') {
    const scene = sceneById(world, payload.sceneId);
    if (payload.expectedActiveSceneId !== undefined
      && String(world.activeSceneId) !== identifier(payload.expectedActiveSceneId, 'expectedActiveSceneId')) {
      fail('当前场景已切换，请重新操作', 'scene_content_conflict');
    }
    // A queued absolute replacement may be sent at a newer network revision
    // than the snapshot it was built from. Reject it before changing any field
    // or applying later status effects in this transaction.
    for (const [field, expected] of [['sceneEvents', 'expectedSceneEvents'], ['attackAreas', 'expectedAttackAreas']]) {
      if (payload[expected] === undefined) continue;
      const previous = array(payload[expected], expected);
      if (!sameSceneContent(scene[field] || [], previous)) {
        fail(field === 'sceneEvents' ? '场景破坏历史已更新，请重新操作' : '场景范围已更新，请重新编辑', 'scene_content_conflict');
      }
    }
    if (payload.sceneEvents !== undefined) {
      // Timed pits and their recovery records belong to the linked cast.
      const pits = events => events.filter(e => String(e?.id).startsWith('cut-env-spell-'));
      if (!sameSceneContent(pits(scene.sceneEvents || []),pits(array(payload.sceneEvents,'sceneEvents'))))
        fail('临时坑须从来源效果结束，或从施法战报撤回。','scene_content_conflict');
    }
    const priorEvents = new Map((scene.sceneEvents || []).map(event => [String(event.id), event]));
    for (const key of ['markers', 'attackAreas', 'sceneEvents']) {
      if (payload[key] !== undefined) scene[key] = clone(array(payload[key], key));
    }
    if (payload.settings !== undefined) scene.settings = clone(object(payload.settings, 'settings'));
    if (payload.sceneEvents !== undefined) {
      const changedDamage = (scene.sceneEvents || []).filter(event => String(event.type ?? '').toLowerCase() === 'damage'
        && !same(event, priorEvents.get(String(event.id))));
      const featureIds = [...new Set(changedDamage.flatMap(event => [
        ...(event.objectIds || []), ...(event.clipHits || []).map(hit => hit.featureId),
      ]).map(String))];
      if (featureIds.length) {
        validateSceneOcclusionGeometry(operationMapForScene(context, scene), scene, { featureIds });
      }
    }
    return { action: type, sceneId: String(scene.id) };
  }

  if (type === 'scene.settings.patch') {
    const scene = sceneById(world, payload.sceneId);
    const patch = object(payload.patch, 'scene.settings.patch.patch');
    const allowed = new Set([
      'gridVisible', 'lineOfSightEnabled', 'movementBudgetMetersPerTurn', 'partyMovementLocked','explorationMode',
      'defaultDoorInteractionRangeMeters', 'distanceUnit', 'ambientMode', 'defaultMaxVisionMeters',
    ]);
    for (const key of Object.keys(patch)) {
      if (!allowed.has(key)) fail(`Unsupported Scene setting: ${key}`, 'scene_setting_forbidden');
    }
    const next = { ...(plainObject(scene.settings) ? scene.settings : {}) };
    if (Object.hasOwn(patch,'explorationMode')||Object.hasOwn(patch,'movementBudgetMetersPerTurn')){
      if(player || !['gm','offline'].includes(context.source?.role??'offline')||state.preferences.combatSystem?.combat?.state==='active')
        fail('仅 GM 可在探索时修改移动策略','movement_policy_locked');
      const limit=Object.hasOwn(patch,'movementBudgetMetersPerTurn')?patch.movementBudgetMetersPerTurn:next.movementBudgetMetersPerTurn;
      next.explorationMode=Object.hasOwn(patch,'explorationMode')?patch.explorationMode:limit==null?'free':'limited';
      if(!['free','limited'].includes(next.explorationMode)||next.explorationMode==='limited'&&(!Number.isFinite(limit)||limit<0))
        fail('受限探索需要有效额度','scene_setting_invalid');
    }
    if (Object.hasOwn(patch, 'partyMovementLocked')) {
      if (!['offline', 'gm'].includes(context.source?.role)) fail('只有 GM 可以锁定队伍移动', 'party_movement_gm_only');
      if (typeof patch.partyMovementLocked !== 'boolean') fail('队伍锁必须为布尔值', 'scene_setting_invalid');
      next.partyMovementLocked = patch.partyMovementLocked;
    }
    if (Object.hasOwn(patch, 'gridVisible')) next.gridVisible = patch.gridVisible !== false;
    if (Object.hasOwn(patch, 'lineOfSightEnabled')) next.lineOfSightEnabled = patch.lineOfSightEnabled === true;
    if (Object.hasOwn(patch, 'movementBudgetMetersPerTurn')) {
      try { next.movementBudgetMetersPerTurn = normalizeMovementBudget(patch.movementBudgetMetersPerTurn); }
      catch (error) { fail(error.message, error.code); }
    }
    if (Object.hasOwn(patch, 'defaultDoorInteractionRangeMeters')) {
      const range = finite(patch.defaultDoorInteractionRangeMeters, 'defaultDoorInteractionRangeMeters');
      if (range < 0) fail('defaultDoorInteractionRangeMeters must be non-negative', 'scene_setting_invalid');
      next.defaultDoorInteractionRangeMeters = range;
    }
    if (Object.hasOwn(patch, 'distanceUnit')) {
      const unit = String(patch.distanceUnit || '').trim();
      if (!['m', 'ft'].includes(unit)) fail('distanceUnit must be m or ft', 'scene_setting_invalid');
      next.distanceUnit = unit;
    }
    if (Object.hasOwn(patch, 'ambientMode')) {
      const role = String(context.source?.role || '').toLowerCase();
      if (role && !['gm', 'offline'].includes(role)) {
        fail('Only GM can change scene ambientMode', 'permission_denied');
      }
      const mode = normalizeAmbientMode(patch.ambientMode, 'bright');
      scene.lighting = {
        ...(plainObject(scene.lighting) ? scene.lighting : {}),
        ambientMode: mode,
      };
      next.lighting = ambientModeToSceneLighting(mode);
      next.ambientMode = mode;
    }
    if (Object.hasOwn(patch, 'defaultMaxVisionMeters')) {
      const role = String(context.source?.role || '').toLowerCase();
      if (role && !['gm', 'offline'].includes(role)) {
        fail('Only GM can change scene defaultMaxVisionMeters', 'permission_denied');
      }
      const meters = Number(patch.defaultMaxVisionMeters);
      if (!Number.isFinite(meters) || meters <= 0) {
        fail('defaultMaxVisionMeters must be positive', 'scene_setting_invalid');
      }
      const normalizedMeters = normalizeMaxVisionMeters(meters);
      scene.defaultMaxVisionMeters = normalizedMeters;
      scene.lighting = {
        ...(plainObject(scene.lighting) ? scene.lighting : {}),
        defaultMaxVisionMeters: normalizedMeters,
      };
    }
    scene.settings = next;
    return { action: type, sceneId: String(scene.id), settings: clone(next) };
  }

  if (type === 'scene.door.use') {
    const scene = sceneById(world, payload.sceneId);
    const featureId = identifier(payload.featureId, 'featureId');
    const isGm = ['gm', 'offline'].includes(String(context.source?.role || '').toLowerCase());
    const tokenId = payload.tokenId == null || payload.tokenId === '' ? null : identifier(payload.tokenId, 'tokenId');
    const action = String(payload.action || '');
    if (!['open', 'close'].includes(action)) fail('Door action must be open or close', 'door_action_invalid');
    const token = tokenId ? tokenById(scene, tokenId).token : null;
    if (!isGm && !token) fail('Door interaction requires a controlled Token', 'door_actor_required');
    const mapPackage = operationMapForScene(context, scene);
    const feature = featureForOcclusionDoor(mapPackage, scene, featureId)
      || mapPackage?.features?.find(item => String(item?.id ?? '') === featureId) || null;
    const validation = validateDoorInteraction({ scene, token, feature, mapPackage, action, source: context.source });
    if (!validation.valid) fail(validation.reason, validation.code);
    scene.featureStates = plainObject(scene.featureStates) ? scene.featureStates : {};
    scene.featureStates[featureId] = {
      ...(plainObject(scene.featureStates[featureId]) ? scene.featureStates[featureId] : {}),
      open: action === 'open',
    };
    return {
      action: type, sceneId: String(scene.id), featureId, tokenId,
      open: action === 'open', distanceMeters: validation.distanceMeters,
    };
  }

  if (type === 'window.traverse') {
    const scene = sceneById(world, payload.sceneId);
    const featureId = identifier(payload.featureId, 'featureId');
    const tokenId = identifier(payload.tokenId, 'tokenId');
    const tokenEntry = tokenById(scene, tokenId);
    const token = tokenEntry.token;
    const mapPackage = operationMapForScene(context, scene);
    const feature = mapPackage?.features?.find(item => String(item?.id ?? '') === featureId) || null;
    const resolved = resolveWindowTraversal({ scene, token, feature, mapPackage, source: context.source || {} });
    if (!resolved.valid) fail(resolved.reason, resolved.code);
    if (resolved.kind === 'same-map') {
      const move = context.validateTokenMovePath?.({state,world,scene,token,origin:token,
        waypoints:[resolved.to],movementMode:'walk',operationType:'window.traverse',checkLanding:true});
      if (move === false || move?.valid === false) fail(move?.reason || '翻窗超出移动限制',move?.code || 'path_blocked');
      const batch=scene.fields?.length||scene.fieldTasks?.length?fieldBatch(state,scene,mapPackage,context,'window'):null;
      batch?.move(token,[resolved.to],'walk',true);
      scene.tokens = scene.tokens.map((item, idx) => (
        idx === tokenEntry.index
          ? { ...item, placement: 'map', x: resolved.to.x, y: resolved.to.y, floorId: resolved.to.floorId, ...(move?.movementState && {movement:clone(move.movementState)}) }
          : item
      ));
      updateTokenAnchors(scene, tokenId, resolved.to);
      batch?.finish();
    }
    return {
      action: type,
      sceneId: String(scene.id),
      featureId,
      tokenId,
      kind: resolved.kind,
      direction: resolved.direction,
      ...(resolved.from ? { from: resolved.from, to: resolved.to } : {}),
      ...(resolved.portal ? { portal: resolved.portal } : {}),
      distanceMeters: resolved.distanceMeters,
    };
  }

  if (type === 'scene.window.shutter') {
    const scene = sceneById(world, payload.sceneId);
    const featureId = identifier(payload.featureId, 'featureId');
    const map = operationMapForScene(context, scene);
    const win = listSceneWindows(scene, map).find(item => item.id === featureId);
    if (!win || win.destroyed || typeof payload.shuttered !== 'boolean') fail('Invalid window or shutter state', 'invalid_window');
    if (context.source?.role === 'player') {
      const { token } = tokenById(scene, identifier(payload.tokenId, 'tokenId'));
      const feature = map.features.find(item => String(item.id) === featureId);
      if (token.placement !== 'map' || (token.floorId || 'L4-1') !== win.floorId ||
          distanceTokenToWindowMeters(token, feature, map.metersPerUnit) > WINDOW_TRAVERSE_MAX_RANGE_METERS + 1e-6) {
        fail('Window out of reach', 'window_out_of_range');
      }
      if (!canSeeWindowFace(scene, token, feature, map)) fail('Window not visible', 'window_line_of_sight_blocked');
    }
    const shuttered = payload.shuttered;
    scene.featureStates = plainObject(scene.featureStates) ? scene.featureStates : {};
    scene.featureStates[featureId] = {
      ...(plainObject(scene.featureStates[featureId]) ? scene.featureStates[featureId] : {}),
      shuttered,
    };
    return { action: type, sceneId: String(scene.id), featureId, shuttered };
  }

  if (type === 'light.place') {
    const scene = sceneById(world, payload.sceneId);
    const rawLight = object(payload.light || payload, 'light.place.light');
    const sourceRole = String(context.source?.role || '').toLowerCase();
    const isGm = !sourceRole || sourceRole === 'gm' || sourceRole === 'offline';
    const userId = String(context.source?.userId || (isGm ? 'gm' : ''));
    const hasExplicitDim = rawLight.dimRadiusMeters !== undefined || rawLight.dimCells !== undefined || rawLight.radiusMeters !== undefined;
    const preset = rawLight.preset !== undefined
      ? normalizeLightPreset(rawLight.preset, 'normal')
      : inferLightPreset(rawLight.dimRadiusMeters ?? rawLight.radiusMeters, rawLight.brightRadiusMeters);
    const radii = resolveLightRadiiMeters(
      preset === 'custom' || (rawLight.preset === undefined && hasExplicitDim) ? 'custom' : preset,
      rawLight,
    );
    const lightId = String(rawLight.id || context.randomId?.() || `light-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`).trim();
    const candidate = assertValidSceneLight({
      id: lightId,
      x: rawLight.x,
      y: rawLight.y,
      floorId: rawLight.floorId || 'L4-1',
      elevationMeters: rawLight.elevationMeters ?? 0,
      preset,
      brightRadiusMeters: radii.brightRadiusMeters,
      dimRadiusMeters: radii.dimRadiusMeters,
      radiusMeters: radii.dimRadiusMeters,
      state: normalizeLightState(rawLight.state, 'lit'),
      ownerId: isGm ? String(rawLight.ownerId || 'gm') : userId,
      createdByRole: isGm ? (rawLight.createdByRole === 'player' ? 'player' : 'gm') : 'player',
      color: normalizeLightColor(rawLight.color, DEFAULT_LIGHT_COLOR),
      ...(rawLight.name ? { name: rawLight.name } : {}),
      ...(typeof rawLight.attachedFeatureId === 'string' && rawLight.attachedFeatureId.trim() ? { attachedFeatureId: rawLight.attachedFeatureId.trim() } : {}),
      ...(typeof rawLight.fixtureAssetId === 'string' && rawLight.fixtureAssetId.trim() ? { fixtureAssetId: rawLight.fixtureAssetId.trim() } : {}),
    }, 'light');
    const lights = Array.isArray(scene.lights) ? [...scene.lights] : [];
    if (lights.length + (scene.fields||[]).reduce((n,f)=>n+(f.light?.points.length||0),0) >= MAX_SCENE_LIGHTS) fail('Scene light limit exceeded', 'light_limit');
    if (lights.some(item => String(item?.id) === candidate.id)) {
      fail(`Light already exists: ${candidate.id}`, 'light_duplicate');
    }
    lights.push(candidate);
    scene.lights = lights;
    return { action: type, sceneId: String(scene.id), lightId: candidate.id, light: clone(candidate) };
  }

  if (type === 'light.move') {
    const scene = sceneById(world, payload.sceneId);
    const lightId = identifier(payload.lightId, 'lightId');
    const x = finite(payload.x, 'light.move.x');
    const y = finite(payload.y, 'light.move.y');
    const lights = Array.isArray(scene.lights) ? [...scene.lights] : [];
    const idx = lights.findIndex(item => String(item?.id) === lightId);
    if (idx < 0) fail(`Unknown light: ${lightId}`, 'light_not_found');
    const current = lights[idx];
    if (!canUserControlLight(current, context.source || {})) {
      fail('Only the owner or GM can move this light', 'permission_denied');
    }
    const next = {
      ...current,
      x,
      y,
      ...(payload.floorId !== undefined ? { floorId: String(payload.floorId || 'L4-1').trim() || 'L4-1' } : {}),
      ...(payload.elevationMeters !== undefined ? { elevationMeters: Math.max(0, finite(payload.elevationMeters, 'elevationMeters')) } : {}),
    };
    lights[idx] = next;
    scene.lights = lights;
    return { action: type, sceneId: String(scene.id), lightId, light: clone(next) };
  }

  if (type === 'light.update') {
    const scene = sceneById(world, payload.sceneId);
    const rawIds = Array.isArray(payload.lightIds) && payload.lightIds.length
      ? payload.lightIds
      : (payload.lightId !== undefined ? [payload.lightId] : []);
    if (!rawIds.length) fail('light.update requires lightId or lightIds', 'invalid_world_operation');
    const targetIds = new Set(rawIds.map(id => identifier(id, 'lightId')));
    const patch = plainObject(payload.patch) ? payload.patch : payload;
    const sourceRole = String(context.source?.role || '').toLowerCase();
    const isGm = !sourceRole || sourceRole === 'gm' || sourceRole === 'offline';
    const lights = Array.isArray(scene.lights) ? [...scene.lights] : [];
    const updatedIds = [];
    for (let i = 0; i < lights.length; i += 1) {
      const current = lights[i];
      if (!targetIds.has(String(current?.id))) continue;
      if (!canUserControlLight(current, context.source || {})) {
        fail(`Permission denied for light: ${current.id}`, 'permission_denied');
      }
      const next = { ...current };
      const hasRadiiPatch = patch.radiusMeters !== undefined || patch.dimRadiusMeters !== undefined
        || patch.brightRadiusMeters !== undefined || patch.dimCells !== undefined || patch.brightCells !== undefined;
      if (patch.preset !== undefined) {
        const nextPreset = normalizeLightPreset(patch.preset, current.preset || 'normal');
        next.preset = nextPreset;
        if (nextPreset !== 'custom') {
          const radii = resolveLightRadiiMeters(nextPreset);
          next.brightRadiusMeters = radii.brightRadiusMeters;
          next.dimRadiusMeters = radii.dimRadiusMeters;
          next.radiusMeters = radii.dimRadiusMeters;
        } else if (hasRadiiPatch) {
          const radii = resolveLightRadiiMeters('custom', patch);
          if (radii.dimRadiusMeters <= 0) fail('radiusMeters must be positive', 'invalid_light');
          next.brightRadiusMeters = radii.brightRadiusMeters;
          next.dimRadiusMeters = radii.dimRadiusMeters;
          next.radiusMeters = radii.dimRadiusMeters;
        }
      } else if (hasRadiiPatch) {
        const radii = resolveLightRadiiMeters('custom', {
          brightRadiusMeters: patch.brightRadiusMeters ?? current.brightRadiusMeters,
          dimRadiusMeters: patch.dimRadiusMeters ?? patch.radiusMeters ?? current.dimRadiusMeters ?? current.radiusMeters,
          brightCells: patch.brightCells,
          dimCells: patch.dimCells,
        });
        if (radii.dimRadiusMeters <= 0) fail('radiusMeters must be positive', 'invalid_light');
        next.brightRadiusMeters = radii.brightRadiusMeters;
        next.dimRadiusMeters = radii.dimRadiusMeters;
        next.radiusMeters = radii.dimRadiusMeters;
        next.preset = inferLightPreset(next.dimRadiusMeters, next.brightRadiusMeters);
      }
      if (patch.color !== undefined) {
        next.color = normalizeLightColor(patch.color, current.color || DEFAULT_LIGHT_COLOR);
      }
      if (patch.attachedFeatureId !== undefined) {
        if (typeof patch.attachedFeatureId === 'string' && patch.attachedFeatureId.trim()) {
          next.attachedFeatureId = patch.attachedFeatureId.trim().slice(0, 160);
        } else {
          delete next.attachedFeatureId;
        }
      }
      if (patch.fixtureAssetId !== undefined) {
        if (typeof patch.fixtureAssetId === 'string' && patch.fixtureAssetId.trim()) {
          next.fixtureAssetId = patch.fixtureAssetId.trim().slice(0, 160);
        } else {
          delete next.fixtureAssetId;
        }
      }
      if (patch.state !== undefined || patch.toggle === true) {
        // Resolve a relative toggle here so earlier operations in the same batch are visible.
        const desiredState = patch.state === undefined
          ? (current.state === 'lit' ? 'extinguished' : 'lit')
          : normalizeLightState(patch.state, current.state);
        // Destroyed lights cannot be re-lit by normal toggle; only GM repair or Undo restores them.
        if (current.state === 'destroyed' && desiredState !== 'destroyed') {
          if (!isGm || patch.repair !== true) {
            fail('Destroyed lights cannot be turned on without GM repair or Undo', 'light_destroyed');
          }
        }
        next.state = desiredState;
      } else if (patch.repair === true && current.state === 'destroyed') {
        if (!isGm) fail('Only GM can repair destroyed lights', 'permission_denied');
        next.state = 'extinguished';
      }
      lights[i] = next;
      updatedIds.push(String(next.id));
    }
    if (!updatedIds.length) fail('No matching lights found', 'light_not_found');
    scene.lights = lights;
    return {
      action: type, sceneId: String(scene.id), lightIds: updatedIds,
      ...(patch.toggle === true && {
        lightStates: lights.filter(light => targetIds.has(String(light?.id))).map(({ id, state }) => ({ id, state })),
      }),
    };
  }

  if (type === 'light.remove') {
    const scene = sceneById(world, payload.sceneId);
    const rawIds = Array.isArray(payload.lightIds) && payload.lightIds.length
      ? payload.lightIds
      : (payload.lightId !== undefined ? [payload.lightId] : []);
    if (!rawIds.length) fail('light.remove requires lightId or lightIds', 'invalid_world_operation');
    const targetIds = new Set(rawIds.map(id => identifier(id, 'lightId')));
    const lights = Array.isArray(scene.lights) ? scene.lights : [];
    const removedIds = [];
    const kept = [];
    for (const current of lights) {
      if (!targetIds.has(String(current?.id))) {
        kept.push(current);
        continue;
      }
      if (!canUserControlLight(current, context.source || {})) {
        fail(`Permission denied to remove light: ${current.id}`, 'permission_denied');
      }
      removedIds.push(String(current.id));
    }
    if (!removedIds.length) fail('No matching lights found', 'light_not_found');
    scene.lights = kept;
    return { action: type, sceneId: String(scene.id), lightIds: removedIds };
  }

  if (type === 'scene.featureState.patch') {
    const scene = sceneById(world, payload.sceneId);
    const featureId = identifier(payload.featureId, 'featureId');
    const patch = payload.patch === null ? null : object(payload.patch, 'scene.featureState.patch.patch');
    scene.featureStates = plainObject(scene.featureStates) ? scene.featureStates : {};
    const next = applyFeatureStateMergePatch(scene.featureStates[featureId], patch);
    if (next === null || Object.keys(next).length === 0) delete scene.featureStates[featureId];
    else scene.featureStates[featureId] = next;
    return { action: type, sceneId: String(scene.id), featureId, removed: next === null };
  }

  if (type.startsWith('scene.occlusion')) {
    const scene = sceneById(world, payload.sceneId);
    const role = context.source?.role;
    if (role != null && !['gm', 'offline'].includes(String(role).toLowerCase())) {
      fail('Only GM can edit occlusion configuration', 'permission_denied');
    }
    const mapPackage = operationMapForScene(context, scene);
    if (type === 'scene.occlusion.configure') {
      if (payload.expectedConfiguration !== undefined
        && !same(exportOcclusionConfiguration(mapPackage, scene), payload.expectedConfiguration)) {
        fail('Occlusion configuration changed while editing; reload the draft before applying', 'occlusion_configuration_conflict');
      }
      const config = normalizeOcclusionConfiguration(payload.configuration, mapPackage, scene);
      scene.occlusionShapes = config.occlusionShapes;
      const records = { ...(scene.featureStates || {}) };
      for (const [featureId, record] of Object.entries(records)) {
        if (!Object.hasOwn(record, 'vision')) continue;
        records[featureId] = { ...record };
        delete records[featureId].vision;
        if (!Object.keys(records[featureId]).length) delete records[featureId];
      }
      for (const [featureId, vision] of Object.entries(config.featureVision)) records[featureId] = { ...records[featureId], vision };
      scene.featureStates = records;
      return { action: type, sceneId: String(scene.id), shapeIds: config.occlusionShapes.map(shape => shape.id) };
    }
    if (type === 'scene.occlusionShape.upsert') {
      const shape = normalizeOcclusionShape(payload.shape, { map: mapPackage });
      const values = new Map((scene.occlusionShapes || []).map(value => [value.id, value]));
      values.set(shape.id, shape);
      scene.occlusionShapes = [...normalizeOcclusionShapes([...values.values()])];
      assertOcclusionReferences(scene.occlusionShapes, mapPackage, scene);
      return { action: type, sceneId: String(scene.id), shapeId: shape.id };
    }
    const shapeId = identifier(payload.shapeId, 'shapeId');
    const defaults = new Map((mapPackage.occlusionShapes || []).map(value => [String(value.id), value]));
    const values = new Map([...defaults, ...(scene.occlusionShapes || []).map(value => [value.id, value])]);
    if (!values.has(shapeId)) fail(`Unknown occlusion shape: ${shapeId}`, 'invalid_reference');
    const removed = new Set([shapeId]);
    for (const value of values.values()) if (value.hostShapeId === shapeId) removed.add(value.id);
    const next = (scene.occlusionShapes || []).filter(value => !removed.has(value.id));
    for (const id of removed) if (defaults.has(id)) next.push({ ...defaults.get(id), enabled: false });
    scene.occlusionShapes = [...normalizeOcclusionShapes(next)];
    return { action: type, sceneId: String(scene.id), shapeId, removedShapeIds: [...removed] };
  }

  if (type.startsWith('scene.fog.')) {
    const { scene, partyId, dirtyBounds, input } = context.preparedFog || prepareFogOperation(state, operation, context);
    if (type === 'scene.fog.reset') scene.fog = immutableFogResetContext(context)
      ? resetImmutableFogParty(scene.fog, partyId, context.isCanonicalData, context[immutableFogResetScopeKey] || null)
      : resetFogParty(scene.fog, partyId);
    else if (type === 'scene.fog.hide') scene.fog = hideFogCircle(scene.fog, partyId, input.payload, input.map);
    else scene.fog = (context.computeFogExploration || computeFogExploration)(input, scene.fog);
    return { action: type, sceneId: String(scene.id), partyId, dirtyBounds };
  }

  if ((type === 'combat.advance' || type === 'combat.replace') &&
      state.preferences.combatSystem?.combat?.state === 'active' &&
      state.preferences.chatSystem?.messages?.some(({ data }) => data?.sceneId === world.activeSceneId &&
        data.status === 'pending' && data.reactionWindow && !data.reactionWindow.closed)) {
    fail('尚有反应未处理，请先在战报中回应或由 GM 直接结算', 'reaction_pending');
  }
  if (type === 'combat.replace') {
    const previous=state.preferences.combatSystem?.combat;
    state.preferences.combatSystem = clone(object(payload.combatSystem, 'combatSystem'));
    const combat=state.preferences.combatSystem.combat;
    const first=combat?.combatants?.[combat.turnIndex??0]?.tokenId;
    const local=activeScene(world);
    const owed=context.ruleset?.combat?.pendingObligation;
    if(owed&&previous?.state==='active'){
      for(const {tokenId} of previous.combatants||[]){
        if(combat?.state==='active'&&combat.id===previous.id&&combat.round===previous.round&&
          combat.combatants?.some(c=>c.tokenId===tokenId))continue;
        const t=local.tokens.find(t=>t.id===tokenId);
        if(t&&owed(t.actorLink===false?t.actorDelta:world.actors.find(a=>a.id===t.actorId)))
          fail('请先结清持续状态','pending_obligation');
      }
    }
    if(first&&combat.state==='active'&&previous?.state!=='active'&&local.fields?.length)
      checkFieldTurn(state,local,operationMapForScene(context,local),context,null,first,false);
    return { action: type };
  }

  if (type === 'combat.advance') {
    const combatSystem = plainObject(state.preferences.combatSystem)
      ? state.preferences.combatSystem
      : null;
    const combat = combatSystem?.combat;
    if (!plainObject(combat) || combat.state !== 'active' || !Array.isArray(combat.combatants) || !combat.combatants.length) {
      fail('combat.advance requires active Combat', 'combat_not_active');
    }
    const previousToken=combat.combatants[combat.turnIndex]?.tokenId;
    const previousRound = Math.max(1, Math.floor(Number(combat.round) || 1));
    combat.turnIndex = Math.max(0, Math.floor(Number(combat.turnIndex) || 0)) + 1;
    if (combat.turnIndex >= combat.combatants.length) {
      combat.turnIndex = 0;
      combat.round = previousRound + 1;
    } else combat.round = previousRound;
    const scene = activeScene(world);
    const current = scene.tokens?.find(token => token.id === combat.combatants[combat.turnIndex]?.tokenId);
    setCombatTurnOrigin(combat, current?.placement === 'map' && !current.hidden ? current : null);
    const due = combat.round > previousRound ? dueSpellEffects(world, scene, combat, context.ruleset) : [];
    const advanced = advanceStatusDurations({
      schemaVersion: 4,
      actors: world.actors || [],
      tokens: scene.tokens || [],
      statusDefinitions: world.statusDefinitions || [],
    }, {
      roundAdvanced: combat.round > previousRound,
      ...(context.ruleset?.combat?.combatantDurationsOnly && { combatantTokenIds: new Set(combat.combatants.map(c => c.tokenId)) }),
      now: String(context.now || new Date().toISOString()),
      round: combat.round,
      turn: combat.turnIndex,
    });
    // A turn advances only effects on actors participating in this scene.
    if (world.sceneRouting) {
      const localActors = new Set(scene.tokens.filter(token => token.actorLink !== false).map(token => token.actorId));
      const advancedActors = new Map(advanced.state.actors.map(actor => [actor.id, actor]));
      world.actors = world.actors.map(actor => localActors.has(actor.id) ? advancedActors.get(actor.id) || actor : actor);
    } else world.actors = advanced.state.actors;
    scene.tokens = advanced.state.tokens;
    world.statusDefinitions = advanced.state.statusDefinitions;
    const check = stabilizeParticipant(state,combat,context);
    const receipts = due.length ? applySpellRounds(state, due, context) : [];
    if (check) receipts.unshift(check);
    const local=activeScene(worldFromState(state));
    if(local.fields?.length)checkFieldTurn(state,local,operationMapForScene(context,local),context,previousToken,current?.id,combat.round>previousRound);
    return {
      ...(receipts.length && { ongoing: receipts }),
      action: type,
      round: combat.round,
      turnIndex: combat.turnIndex,
      expiredCount: advanced.expiredEffectIds.length,
    };
  }

  if (type === 'chat.append') {
    if (payload.data?.kind === 'action-resolution' && (payload.data.groundIntent || payload.data.ground || payload.data.undoSnapshot?.ground))
      fail('地图施法战报由宿主生成。', 'invalid_chat');
    if (payload.data?.kind === 'free-action') fail('自由行动由宿主生成','invalid_chat');
    if (payload.data?.kind === 'field-result') fail('区域战报由宿主结算生成。', 'invalid_chat');
    const text = String(payload.text || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 4_000);
    if (!text) fail('chat.append requires non-empty text', 'invalid_chat');
    const createMessage = typeof context.createChatMessage === 'function'
      ? context.createChatMessage
      : input => ({
        id: String(context.randomId?.() || `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`),
        type: String(input.event || 'chat'),
        text: input.text,
        createdAt: String(context.now || new Date().toISOString()),
        sender: clone(context.sender || { id: 'offline', name: '本地 GM', role: 'gm' }),
        data: plainObject(input.data) ? clone(input.data) : null,
      });
    const message = object(createMessage({
      text,
      event: String(payload.event || 'chat'),
      data: plainObject(payload.data) ? clone(payload.data) : null,
    }), 'chat message');
    identifier(message.id, 'chat.id');
    if (world.sceneRouting || payload.channel) routeMessage(world, message, payload, context.source);
    state.preferences.chatSystem = plainObject(state.preferences.chatSystem)
      ? state.preferences.chatSystem
      : { schemaVersion: 1, messages: [] };
    const messages = Array.isArray(state.preferences.chatSystem.messages)
      ? state.preferences.chatSystem.messages
      : [];
    if(messages.length>=500)retainOldResolutions(world,messages);
    messages.push(clone(message));
    retainChat(messages);
    state.preferences.chatSystem.messages = messages;
    return { action: type, chatId: String(message.id) };
  }

  if (type === 'chat.clear') {
    retainOldResolutions(world,state.preferences.chatSystem?.messages);
    state.preferences.chatSystem = { schemaVersion: 1, messages: retainChat([...(state.preferences.chatSystem?.messages || [])], true) };
    return { action: type };
  }

  fail(`Unsupported World operation: ${type}`, 'unknown_world_operation');
}

export function prepareFogOperation(state, rawOperation, context = {}) {
  const { type, payload } = normalizeWorldOperation(rawOperation);
  const world = worldFromState(state);
  const scene = sceneById(world, payload.sceneId);
  const partyId = identifier(payload.partyId, 'partyId');
  const map = operationMapForScene(context, scene);
  const radiusMeters = type === 'scene.fog.reset' ? 0 : Math.max(0, finite(payload.radiusMeters, 'radiusMeters'));
  const radiusUnits = radiusMeters / Math.max(0.000001, Number(map.metersPerUnit) || 1);
  const dirtyBounds = type === 'scene.fog.reset' ? null : (payload.from && payload.to ? [payload.from, payload.to] : [payload])
    .reduce((bounds, point) => ({
      minX: Math.min(bounds.minX, finite(point.x, 'x') - radiusUnits),
      minY: Math.min(bounds.minY, finite(point.y, 'y') - radiusUnits),
      maxX: Math.max(bounds.maxX, finite(point.x, 'x') + radiusUnits),
      maxY: Math.max(bounds.maxY, finite(point.y, 'y') + radiusUnits),
    }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  const sourceId = payload.visionSourceTokenId == null ? '' : String(payload.visionSourceTokenId);
  const sourceToken = sourceId ? scene.tokens?.find(token => String(token?.id || '') === sourceId) : null;
  const sourceActor = sourceToken && world.actors?.find(actor => String(actor?.id || '') === String(sourceToken.actorId || ''));
  const sourceResolvedActor = sourceToken && sourceActor && sourceToken.actorLink === false
    ? mergeActorDelta(sourceActor, sourceToken.actorDelta)
    : sourceActor;
  const sourceVision = sourceToken && sourceResolvedActor
    ? (context.describeVision || context.ruleset?.vision?.describe)?.(sourceResolvedActor, { token: sourceToken, scene, world })
    : null;
  const lineOfSightEnabled = !visionIgnoresOcclusion(sourceVision);
  const spatial = type === 'scene.fog.explore' ? sceneVisionContext(map, scene) : null;
  const occluders = lineOfSightEnabled ? spatial?.occluders || [] : [];

  return { scene, partyId, dirtyBounds, input: { partyId,
    payload: { ...payload, radiusMeters,
      ...(payload.from && payload.to ? {} : { elevationMeters: Math.max(0, finite(payload.elevationMeters ?? 0, 'elevationMeters')) }) },
    lineOfSightEnabled, occluders, contextVersion: spatial?.geometryVersion,
    map: { width: map.width, height: map.height, metersPerUnit: map.metersPerUnit } } };
}

function* worldOperationSteps(rawState, rawOperations, context = {}) {
  const origin = rawState?.preferences?.worldV2;
  const assigned = origin?.sceneRouting && context.source?.role === 'player'
    ? playerSceneId(origin, context.source.userId) : null;
  if (assigned && assigned !== origin.activeSceneId) rawState = stateForScene(rawState, assigned);
  const operations = array(rawOperations, 'operations').map((operation, index) =>
    normalizeWorldOperation(operation, `operations[${index}]`));
  if (assigned && operations.some(op => op.type === 'scene.activate' || (op.payload?.sceneId && op.payload.sceneId !== assigned))) {
    fail('当前操作不属于所在分队场景', 'scene_not_active');
  }
  if (operations.length !== 1 && operations.some(op => op.type === 'token.undoMove')) {
    fail('撤销移动必须独立提交', 'invalid_world_operation');
  }
  if (!operations.length || operations.length > WORLD_OPERATION_BATCH_LIMIT) {
    fail(`operations must contain 1-${WORLD_OPERATION_BATCH_LIMIT} items`, 'world_operation_limit');
  }
  const privateEvents = privateSceneEventsInput(rawState, operations, context);
  const state = cloneOperationInput(rawState, operations, context, privateEvents);
  worldFromState(state);
  const results = [];
  let entityProjectionDirty = false;
  let immutableFogResetScope = null, immutableFogResetReceipt = null, immutableFogResetRuleset = null;
  for (let index = 0; index < operations.length; index += 1) {
    const operation = operations[index];
    const prepared = context.prepareOperation?.({ state, operation, index });
    const resultOffset = results.length;
    if (STATUS_TYPES.has(operation.type)) {
      if (typeof context.applyStatus !== 'function') fail('Status operation handler is unavailable', 'status_handler_unavailable');
      if (entityProjectionDirty) {
        const canonical = worldFromState(state);
        state.preferences.entitySystem = {
          ...state.preferences.entitySystem,
          schemaVersion: STATUS_SCHEMA_VERSION,
          actors: clone(canonical.actors),
          tokens: clone(activeScene(canonical).tokens),
          statusDefinitions: clone(canonical.statusDefinitions || []),
        };
        entityProjectionDirty = false;
      }
      const applied = context.applyStatus(state, { ...clone(operation.payload), type: operation.type }, context);
      if (!plainObject(applied?.state)) fail('Status operation handler returned invalid state', 'status_handler_invalid');
      if (applied.state !== state) {
        Object.keys(state).forEach(key => delete state[key]);
        Object.assign(state, clone(applied.state));
      }
      applyStatusProjectionToWorld(state, operation);
      results.push(...(Array.isArray(applied.results) ? clone(applied.results) : []));
    } else {
      const generated = [];
      let fogContext = {};
      if (operation.type === 'scene.fog.explore' && !context.computeFogExploration) {
        const preparedFog = prepareFogOperation(state, operation, context);
        const computed = yield { input: preparedFog.input, fog: preparedFog.scene.fog };
        fogContext = { preparedFog, computeFogExploration: () => computed };
      }
      const operationContext = { ...context, ...fogContext, operationIndex:index, enqueueStatusOperation(value) {
        const status = normalizeWorldOperation(value);
        if (!STATUS_TYPES.has(status.type)) fail('Movement may only generate status operations', 'invalid_world_operation');
        generated.push(status);
      } };
      if (operation.type === 'scene.fog.reset' && immutableFogResetContext(operationContext)) {
        if (!immutableFogResetScope || immutableFogResetReceipt !== operationContext.isCanonicalData
          || immutableFogResetRuleset !== operationContext.ruleset) {
          immutableFogResetReceipt = operationContext.isCanonicalData;
          immutableFogResetRuleset = operationContext.ruleset;
          immutableFogResetScope = createImmutableFogResetScope(immutableFogResetReceipt);
        }
        operationContext[immutableFogResetScopeKey] = immutableFogResetScope;
      }
      results.push(guardedResolution(state, operation, () => applyCanonicalOperation(state, operation, operationContext)));
      if (operation.type==='scene.field'||operation.type.startsWith('actor.') || operation.type.startsWith('token.') || operation.type.startsWith('scene.area.') || operation.type.startsWith('scene.spell.')
        || ['scene.activate', 'scene.upsert', 'scene.delete', 'scene.reset', 'scene.clear', 'scene.maneuver', 'scene.weapon', 'scene.ability', 'scene.reaction'].includes(operation.type)) {
        entityProjectionDirty = true;
      }
      if (generated.length) {
        if (operations.length + generated.length > WORLD_OPERATION_BATCH_LIMIT) fail('Generated operations exceed batch limit', 'world_operation_limit');
        // Feature effects use the just-committed canonical placement, not an old Entity projection.
        const canonical = worldFromState(state);
        state.preferences.entitySystem = { ...state.preferences.entitySystem,
          schemaVersion: STATUS_SCHEMA_VERSION, actors: clone(canonical.actors),
          tokens: clone(activeScene(canonical).tokens), statusDefinitions: clone(canonical.statusDefinitions || []),
        };
        entityProjectionDirty = false;
        operations.splice(index + 1, 0, ...generated);
      }
    }
    // These callbacks prepare derived exploration inputs synchronously from
    // this operation's actual state. Callers retain inputs, never this mutable
    // transaction state, and apply their side effects only after full success.
    context.onOperationApplied?.({ state, operation, index, prepared, results: results.slice(resultOffset) });
  }
  const shouldRecheckMovement = operations.some(operation => operation.type.startsWith('actor.')
    || operation.type.startsWith('scene.spell.')
    || operation.type === 'scene.weapon' || operation.type === 'scene.ability' || operation.type === 'scene.reaction'
    || operation.type.startsWith('status.')
    || ['token.actorDelta.replace', 'token.upsert', 'token.create'].includes(operation.type));
  const movementAdjudicationChanged = shouldRecheckMovement
    && markMovementAdjudicationRequired(state, context.ruleset, context.prepareMovementAdjudicationActor);
  const world = worldFromState(state);
  world.updatedAt = String(context.now || new Date().toISOString());
  // The server immediately validates and freezes this result. Its position-only
  // transaction may share changed Token leaves between the two read projections;
  // arrays stay separate. Generated status operations must retain full cloning.
  const sharedPositionTokens = context.trustedOperationHooks === true
    && operations.every(operation => TOKEN_POSITION_TYPES.has(operation.type) || operation.type === 'token.movePath')
    && typeof context.isCanonicalData === 'function' && context.isCanonicalData(rawState) === true;
  if (movementAdjudicationChanged || results.some(result => result?.triggered)) projectWorldOperationState(state);
  else projectGranularOperationState(state, operations, privateEvents, sharedPositionTokens);
  if (assigned && assigned !== origin.activeSceneId) activateStateScene(state, origin.activeSceneId);
  return {
    state,
    operations,
    results,
  };
}

export function applyWorldOperations(...args) {
  const iterator = worldOperationSteps(...args);
  let step = iterator.next();
  while (!step.done) step = iterator.next(computeFogExploration(step.value.input, step.value.fog));
  return step.value;
}

export async function applyWorldOperationsAsync(...args) {
  const iterator = worldOperationSteps(...args);
  let step = iterator.next();
  while (!step.done) step = iterator.next(await computeFogExplorationAsync(step.value.input, step.value.fog));
  return step.value;
}

function diffById(beforeItems = [], afterItems = []) {
  if (beforeItems === afterItems) return { upsert: [], remove: [] };
  const before = mapById(beforeItems);
  const after = mapById(afterItems);
  const upsert = [];
  const remove = [];
  for (const [id, value] of after) if (!before.has(id) || !same(before.get(id), value)) upsert.push(clone(value));
  for (const id of before.keys()) if (!after.has(id)) remove.push(id);
  return { upsert, remove };
}

// The private field journal rolls forward at every contact. Keep its
// unchanged window in place in the save log, even at the 8/80 entry caps.
// Initial imports and unusual rewrites can always fall back to replacement.
function journalWindow(oldRows=[],rows=[]) {
  let skip=0;
  if(rows.length&&typeof rows[0]==='object')skip=Math.max(0,oldRows.findIndex(r=>r.id===rows[0].id));
  let keep=0;
  while(keep<rows.length&&keep+skip<oldRows.length&&same(oldRows[keep+skip],rows[keep]))keep++;
  return {skip,keep,append:clone(rows.slice(keep))};
}

function fieldDelta(previous,scene) {
  const delta={};
  for(const key of ['fieldClock','fieldTasks'])if(!same(previous[key],scene[key]))delta[key]=clone(scene[key]??null);
  if(!same(previous.fields,scene.fields)){
    // Order breaks ties for simultaneous contacts. Restoring a removed middle
    // object must put it back between the same neighbours.
    delta.fields=scene.fields?{...diffById(previous.fields,scene.fields),order:scene.fields.map(f=>f.id)}:null;
  }
  const old=previous.fieldJournal,next=scene.fieldJournal;
  if(!same(old,next)){
    delta.journal=next?{seq:next.seq}:null;
    if(next)for(const key of ['undo','log','spent'])delta.journal[key]=journalWindow(old?.[key],next[key]);
  }
  return Object.keys(delta).length?{sceneId:scene.id,...delta}:null;
}

function replayFields(scene,delta) {
  for(const key of ['fieldClock','fieldTasks']){
    if(delta[key]===null)delete scene[key];
    else if(delta[key]!==undefined)scene[key]=clone(delta[key]);
  }
  if(delta.fields===null)delete scene.fields;
  else if(delta.fields){
    const fields=mapById(applyIdPatch(scene.fields||[],delta.fields));
    scene.fields=delta.fields.order.map(id=>{
      if(!fields.has(id))fail('Missing field in scene patch','invalid_reference');
      return fields.get(id);
    });
  }
  if(delta.journal===null)delete scene.fieldJournal;
  else if(delta.journal){
    const journal={seq:delta.journal.seq};
    for(const key of ['undo','log','spent']){
      const {skip,keep,append}=delta.journal[key],rows=scene.fieldJournal?.[key]||[];
      if(skip+keep>rows.length)fail('Missing field journal entries','invalid_reference');
      journal[key]=rows.slice(skip,skip+keep).concat(clone(append));
    }
    scene.fieldJournal=journal;
  }
}

function sceneMetadata(scene) {
  if (!plainObject(scene)) return scene;
  const { tokens, markers, attackAreas, sceneEvents, featureStates, occlusionShapes, fog, settings, fields, fieldClock, fieldTasks, fieldJournal, ...metadata } = scene;
  return clone(metadata);
}

function sceneContent(scene) {
  return {
    markers: clone(scene?.markers || []),
    attackAreas: clone(scene?.attackAreas || []),
    sceneEvents: clone(scene?.sceneEvents || []),
    settings: clone(scene?.settings || {}),
  };
}

export function createWorldOperationPatch(beforeState, afterState, { trustedCanonical = false } = {}) {
  const beforeWorld = worldFromState(beforeState);
  const afterWorld = worldFromState(afterState);
  const patch = { schemaVersion: WORLD_OPERATION_SCHEMA_VERSION, world: {} };
  if (String(beforeWorld.name ?? '') !== String(afterWorld.name ?? '')) patch.world.name = String(afterWorld.name ?? '');
  if (String(beforeWorld.activeSceneId ?? '') !== String(afterWorld.activeSceneId ?? '')) {
    patch.world.activeSceneId = String(afterWorld.activeSceneId ?? '');
  }
  patch.world.updatedAt = String(afterWorld.updatedAt || new Date().toISOString());
  // Review mode and ammunition policy belong to the World, not the scene.
  // They must survive a restart before the next full WAL checkpoint.
  // A new cast after a restart must resolve the same world definition,
  // including overrides and removals that predate the latest receipt.
  if (!same(beforeWorld.actions, afterWorld.actions)) patch.world.actions = clone(afterWorld.actions ?? null);
  if (!same(beforeWorld.settings, afterWorld.settings)) patch.world.settings = clone(afterWorld.settings ?? null);
  if (!same(beforeWorld.sceneRouting, afterWorld.sceneRouting)) patch.world.sceneRouting = clone(afterWorld.sceneRouting || null);
  if (beforeWorld.ruleCardPacks !== afterWorld.ruleCardPacks && !same(beforeWorld.ruleCardPacks,afterWorld.ruleCardPacks)) {
    patch.world.ruleCardPacks = clone(afterWorld.ruleCardPacks || []);
  }
  if(beforeWorld.resolutionBook!==afterWorld.resolutionBook&&!same(beforeWorld.resolutionBook,afterWorld.resolutionBook)){
    patch.world.resolutionBook=diffById(beforeWorld.resolutionBook,afterWorld.resolutionBook);
  }
  if (!same(beforeWorld.environmentPresets,afterWorld.environmentPresets)) {
    patch.world.environmentPresets = diffById(beforeWorld.environmentPresets,afterWorld.environmentPresets);
  }
  if (!same(beforeWorld.templateLibrary, afterWorld.templateLibrary)) {
    patch.world.templateLibrary = diffById(Object.values(beforeWorld.templateLibrary || {}), Object.values(afterWorld.templateLibrary || {}));
  }
  const journals = diffById(beforeWorld.journals || [], afterWorld.journals || []);
  if (journals.upsert.length || journals.remove.length) patch.world.journals = journals;
  const actors = diffById(beforeWorld.actors, afterWorld.actors);
  if (actors.upsert.length || actors.remove.length) patch.world.actors = actors;
  if (!same(beforeWorld.statusDefinitions, afterWorld.statusDefinitions)) {
    patch.world.statusDefinitions = clone(afterWorld.statusDefinitions || []);
  }
  const beforeScenes = mapById(beforeWorld.scenes);
  const afterScenes = mapById(afterWorld.scenes);
  const scenes = { upsert: [], remove: [], tokens: [], content: [], featureStates: [], occlusionShapes: [], fog: [] };
  for (const [sceneId, scene] of afterScenes) {
    const previous = beforeScenes.get(sceneId);
    if (!previous || !same(sceneMetadata(previous), sceneMetadata(scene))) {
      scenes.upsert.push(clone(scene));
      continue;
    }
    const fields = fieldDelta(previous, scene);
    if (fields) (scenes.fieldData ??= []).push(fields);
    const tokens = diffById(previous.tokens, scene.tokens);
    if (tokens.upsert.length || tokens.remove.length) scenes.tokens.push({ sceneId, ...tokens });
    // Only the server's validated immutable stream may reuse all four content
    // fields. Public callers keep their original clone and accessor behavior.
    const unchangedContent = trustedCanonical === true && previous.markers === scene.markers
      && previous.attackAreas === scene.attackAreas && previous.sceneEvents === scene.sceneEvents
      && previous.settings === scene.settings;
    if (!unchangedContent && !same(sceneContent(previous), sceneContent(scene))) {
      scenes.content.push({ sceneId, ...sceneContent(scene) });
    }
    const featureStates = diffById(
      Object.entries(previous.featureStates || {}).map(([id, state]) => ({ id, state })),
      Object.entries(scene.featureStates || {}).map(([id, state]) => ({ id, state })),
    );
    if (featureStates.upsert.length || featureStates.remove.length) scenes.featureStates.push({ sceneId, ...featureStates });
    const shapes = diffById(previous.occlusionShapes || [], scene.occlusionShapes || []);
    if (shapes.upsert.length || shapes.remove.length) scenes.occlusionShapes.push({ sceneId, ...shapes });
    if (!same(previous.fog, scene.fog)) scenes.fog.push({ sceneId,
      // The server's validated, deeply frozen canonical stream already contains
      // normalized Fog. Retain that immutable value in private WAL/resume data;
      // mutable callers and the default import/replay path still normalize it.
      fog: trustedCanonical && Object.isFrozen(scene.fog) ? scene.fog : normalizeFogState(scene.fog) });
  }
  for (const sceneId of beforeScenes.keys()) if (!afterScenes.has(sceneId)) scenes.remove.push(sceneId);
  if (scenes.fieldData?.length || scenes.upsert.length || scenes.remove.length || scenes.tokens.length || scenes.content.length || scenes.featureStates.length || scenes.occlusionShapes.length || scenes.fog.length) {
    patch.world.scenes = scenes;
  }
  if (!same(beforeState?.preferences?.combatSystem, afterState?.preferences?.combatSystem)) {
    patch.combatSystem = clone(afterState?.preferences?.combatSystem || { schemaVersion: 1, combat: null });
  }
  if (!same(beforeState?.preferences?.chatSystem, afterState?.preferences?.chatSystem)) {
    patch.chatSystem = clone(afterState?.preferences?.chatSystem || { schemaVersion: 1, messages: [] });
  }
  if (!same(beforeState?.preferences?.audienceVision, afterState?.preferences?.audienceVision)) {
    patch.audienceVision = afterState?.preferences?.audienceVision === undefined
      ? null
      : clone(afterState.preferences.audienceVision);
  }
  return patch;
}

function applyIdPatch(items, patch) {
  const values = mapById(items);
  for (const id of patch?.remove || []) values.delete(String(id));
  for (const value of patch?.upsert || []) values.set(identifier(value?.id, 'patch item id'), clone(value));
  return [...values.values()];
}

export function applyWorldOperationPatch(rawState, rawPatch, { mutate = false, project = true, acceptedSchemaVersions = [WORLD_OPERATION_SCHEMA_VERSION] } = {}) {
  const state = mutate ? object(rawState, 'state') : clone(object(rawState, 'state'));
  const patch = object(rawPatch, 'patch');
  if (!acceptedSchemaVersions.includes(Number(patch.schemaVersion))) {
    fail('Unsupported World operation patch schema', 'operation_patch_incompatible');
  }
  state.preferences = mutate
    ? { ...object(state.preferences, 'state.preferences') }
    : clone(object(state.preferences, 'state.preferences'));
  const world = worldFromState(state);
  const worldPatch = object(patch.world, 'patch.world');
  if (worldPatch.name !== undefined) world.name = String(worldPatch.name);
  if (worldPatch.activeSceneId !== undefined) world.activeSceneId = String(worldPatch.activeSceneId);
  if (worldPatch.updatedAt !== undefined) world.updatedAt = String(worldPatch.updatedAt);
  if (worldPatch.actions === null) delete world.actions;
  else if (worldPatch.actions !== undefined) world.actions = clone(array(worldPatch.actions, 'patch.world.actions'));
  if (worldPatch.settings === null) delete world.settings;
  else if (worldPatch.settings !== undefined) world.settings = clone(object(worldPatch.settings, 'patch.world.settings'));
  if (worldPatch.sceneRouting === null) delete world.sceneRouting;
  else if (worldPatch.sceneRouting) world.sceneRouting = clone(worldPatch.sceneRouting);
  if (worldPatch.ruleCardPacks !== undefined) {
    assertWorldPacks(worldPatch.ruleCardPacks,world.ruleset.id);
    world.ruleCardPacks = clone(worldPatch.ruleCardPacks);
  }
  if(worldPatch.resolutionBook)world.resolutionBook=applyIdPatch(world.resolutionBook||[],worldPatch.resolutionBook);
  if(worldPatch.environmentPresets)world.environmentPresets=applyIdPatch(world.environmentPresets||[],worldPatch.environmentPresets);
  if (worldPatch.templateLibrary) {
    world.templateLibrary = Object.fromEntries(applyIdPatch(Object.values(world.templateLibrary || {}), worldPatch.templateLibrary).map(entry => [entry.id, entry]));
    assertTemplateLibrary(world.templateLibrary);
  }
  if (worldPatch.actors) world.actors = applyIdPatch(world.actors, worldPatch.actors);
  if (worldPatch.journals) world.journals = applyIdPatch(world.journals || [], worldPatch.journals);
  if (worldPatch.statusDefinitions !== undefined) world.statusDefinitions = clone(array(worldPatch.statusDefinitions, 'statusDefinitions'));
  if (worldPatch.scenes) {
    world.scenes = applyIdPatch(world.scenes, worldPatch.scenes);
    const scenes = mapById(world.scenes);
    for (const delta of worldPatch.scenes.fieldData || []) {
      const scene = scenes.get(identifier(delta.sceneId, 'sceneId'));
      if (!scene) fail('Missing field scene', 'invalid_reference');
      replayFields(scene, delta);
    }
    for (const tokenPatch of worldPatch.scenes.tokens || []) {
      const scene = scenes.get(identifier(tokenPatch.sceneId, 'sceneId'));
      if (!scene) fail(`Patch references missing Scene: ${tokenPatch.sceneId}`, 'invalid_reference');
      scene.tokens = applyIdPatch(scene.tokens, tokenPatch);
    }
    for (const content of worldPatch.scenes.content || []) {
      const scene = scenes.get(identifier(content.sceneId, 'sceneId'));
      if (!scene) fail(`Patch references missing Scene: ${content.sceneId}`, 'invalid_reference');
      scene.markers = clone(content.markers || []);
      scene.attackAreas = clone(content.attackAreas || []);
      scene.sceneEvents = clone(content.sceneEvents || []);
      scene.settings = clone(content.settings || {});
    }
    for (const featurePatch of worldPatch.scenes.featureStates || []) {
      const scene = scenes.get(identifier(featurePatch.sceneId, 'sceneId'));
      if (!scene) fail(`Patch references missing Scene: ${featurePatch.sceneId}`, 'invalid_reference');
      scene.featureStates = plainObject(scene.featureStates) ? scene.featureStates : {};
      for (const featureId of featurePatch.remove || []) delete scene.featureStates[identifier(featureId, 'featureId')];
      for (const item of featurePatch.upsert || []) {
        const featureId = identifier(item?.id, 'featureId');
        const value = object(item?.state, 'featureState');
        assertFeatureStatePatch(value);
        scene.featureStates[featureId] = clone(value);
      }
    }
    for (const shapePatch of worldPatch.scenes.occlusionShapes || []) {
      const scene = scenes.get(identifier(shapePatch.sceneId, 'sceneId'));
      if (!scene) fail(`Patch references missing Scene: ${shapePatch.sceneId}`, 'invalid_reference');
      scene.occlusionShapes = [...normalizeOcclusionShapes(applyIdPatch(scene.occlusionShapes || [], shapePatch))];
    }
    for (const fogPatch of worldPatch.scenes.fog || []) {
      const scene = scenes.get(identifier(fogPatch.sceneId, 'sceneId'));
      if (!scene) fail(`Patch references missing Scene: ${fogPatch.sceneId}`, 'invalid_reference');
      scene.fog = normalizeFogState(fogPatch.fog);
    }
  }
  if (patch.combatSystem !== undefined) state.preferences.combatSystem = clone(patch.combatSystem);
  if (patch.chatSystem !== undefined) state.preferences.chatSystem = clone(patch.chatSystem);
  if (patch.chatAppend !== undefined) {
    const appended = array(patch.chatAppend, 'chatAppend').map(message => clone(object(message, 'chat message')));
    const current = plainObject(state.preferences.chatSystem)
      ? state.preferences.chatSystem
      : { schemaVersion: 1, messages: [] };
    const byId = new Map((current.messages || []).map(message => [String(message?.id || ''), message]));
    for (const message of appended) byId.set(identifier(message.id, 'chat message id'), message);
    state.preferences.chatSystem = { ...current, messages: [...byId.values()] };
  }
  if (patch.audienceVision === null) delete state.preferences.audienceVision;
  else if (patch.audienceVision !== undefined) state.preferences.audienceVision = clone(object(patch.audienceVision, 'audienceVision'));
  if (!project) return state;
  return mutate ? projectPatchedOperationState(state, patch) : projectWorldOperationState(state);
}

function projectPatchedOperationState(state, patch) {
  const world = worldFromState(state);
  const worldPatch = patch.world || {};
  const scenePatch = worldPatch.scenes || {};
  if (worldPatch.activeSceneId !== undefined || scenePatch.upsert?.length || scenePatch.remove?.length) {
    return projectWorldOperationState(state);
  }
  const scene = activeScene(world);
  const entity = plainObject(state.preferences.entitySystem)
    ? { ...state.preferences.entitySystem }
    : { schemaVersion: STATUS_SCHEMA_VERSION, actors: [], tokens: [], statusDefinitions: [] };
  state.preferences.entitySystem = entity;
  if (worldPatch.actors) entity.actors = applyIdPatch(entity.actors || [], worldPatch.actors);
  if (worldPatch.statusDefinitions !== undefined) entity.statusDefinitions = clone(world.statusDefinitions || []);
  for (const tokenPatch of scenePatch.tokens || []) {
    if (String(tokenPatch.sceneId) === String(world.activeSceneId)) {
      entity.tokens = applyIdPatch(entity.tokens || [], tokenPatch);
    }
  }
  for (const content of scenePatch.content || []) {
    if (String(content.sceneId) !== String(world.activeSceneId)) continue;
    state.markers = clone(scene.markers || []);
    state.attackAreas = clone(scene.attackAreas || []);
    state.sceneEvents = clone(scene.sceneEvents || []);
    if (plainObject(scene.settings) && scene.settings.gridVisible !== undefined) {
      state.preferences.gridVisible = scene.settings.gridVisible !== false;
    }
  }
  for (const featurePatch of scenePatch.featureStates || []) {
    if (String(featurePatch.sceneId) === String(world.activeSceneId)) {
      state.preferences.featureStates = clone(scene.featureStates || {});
    }
  }
  delete state.preferences.featureInteractions;
  pruneCombatReferences(state);
  return state;
}







export function isStatusWorldOperation(operation) {
  return STATUS_TYPES.has(String(operation?.type || ''));
}
