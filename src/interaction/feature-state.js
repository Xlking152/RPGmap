import { featureSceneStatus } from '../engine/feature-selection.js';
import { isFeatureWindow } from '../vision/lighting-model.js';
import {
  FEATURE_STATE_KEY,
  LEGACY_FEATURE_INTERACTION_STATE_KEY,
  applyFeatureStateMergePatch,
  effectiveFeatureOpen,
  effectiveFeatureShuttered,
} from '../world/feature-states.js';

export { FEATURE_STATE_KEY, LEGACY_FEATURE_INTERACTION_STATE_KEY };

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function cloneRecord(value) {
  return isPlainObject(value) ? structuredClone(value) : {};
}

function initialCustom(feature) {
  const source = feature?.interaction?.initialState?.custom
    ?? feature?.interaction?.customState
    ?? feature?.initialState?.custom;
  return cloneRecord(source);
}

function persistedState(state, featureId) {
  const world = state?.preferences?.worldV2;
  const scene = world?.scenes?.find(item => String(item?.id ?? '') === String(world?.activeSceneId ?? ''));
  const canonical = scene?.featureStates?.[featureId];
  if (isPlainObject(canonical)) return canonical;
  const preferences = state?.preferences;
  if (!isPlainObject(preferences)) return {};
  const current = preferences[FEATURE_STATE_KEY]?.[featureId];
  if (isPlainObject(current)) return current;
  const legacy = preferences[LEGACY_FEATURE_INTERACTION_STATE_KEY]?.[featureId];
  return isPlainObject(legacy) ? legacy : {};
}

export function getFeatureState(state, feature, derivedScene = null) {
  if (!feature?.id) throw new TypeError('Feature State requires a Feature with an id');
  const saved = persistedState(state, String(feature.id));
  const status = derivedScene
    ? derivedScene.destroyedObjectIds.includes(String(feature.id)) ? 'destroyed'
      : derivedScene.surfaceMarks?.[feature.id] || derivedScene.clipHits.some(hit => String(hit.featureId) === String(feature.id)) ? 'partial' : 'intact'
    : featureSceneStatus(feature.id, state?.sceneEvents || []);
  const open = effectiveFeatureOpen(saved, feature);
  const custom = Object.freeze({
    ...initialCustom(feature),
    ...cloneRecord(saved.custom),
  });
  return Object.freeze({
    open,
    ...(saved.locked===true || saved.locked!==false && feature.interaction?.locked===true ? {locked:true} : {}),
    ...(isFeatureWindow(feature) ? { shuttered: effectiveFeatureShuttered(saved, feature) } : {}),
    status,
    damaged: status !== 'intact',
    destroyed: status === 'destroyed',
    custom,
  });
}

export function patchFeatureState(state, featureId, patch = {}) {
  if (!state || typeof state !== 'object') throw new TypeError('Feature State requires a state object');
  const id = String(featureId ?? '').trim();
  if (!id) throw new TypeError('Feature State requires featureId');
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new TypeError('Feature State patch must be an object');
  }

  const next = structuredClone(state);
  next.preferences ||= {};
  const world = next.preferences.worldV2;
  const scene = world?.scenes?.find(item => String(item?.id ?? '') === String(world?.activeSceneId ?? ''));
  const legacy = next.preferences[LEGACY_FEATURE_INTERACTION_STATE_KEY]?.[id];
  const current = scene?.featureStates?.[id] ?? next.preferences[FEATURE_STATE_KEY]?.[id];
  const record = {
    ...(isPlainObject(legacy) ? legacy : {}),
    ...(isPlainObject(current) ? current : {}),
  };

  if (Object.prototype.hasOwnProperty.call(patch, 'open')) {
    if (typeof patch.open !== 'boolean') throw new TypeError('Feature State open must be boolean');
    record.open = patch.open;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'custom') && patch.custom !== null && !isPlainObject(patch.custom)) {
    throw new TypeError('Feature State custom must be an object or null');
  }
  const merged = applyFeatureStateMergePatch(record, patch);
  if (scene) {
    scene.featureStates = isPlainObject(scene.featureStates) ? scene.featureStates : {};
    if (merged === null || Object.keys(merged).length === 0) delete scene.featureStates[id];
    else scene.featureStates[id] = merged;
    next.preferences[FEATURE_STATE_KEY] = structuredClone(scene.featureStates);
    delete next.preferences[LEGACY_FEATURE_INTERACTION_STATE_KEY];
  } else {
    next.preferences[FEATURE_STATE_KEY] ||= {};
    next.preferences[FEATURE_STATE_KEY][id] = merged;
  }
  return next;
}

export function setFeatureCustomState(state, featureId, custom) {
  return patchFeatureState(state, featureId, { custom });
}
