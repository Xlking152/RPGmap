import { fieldVision } from '../scene/field-space.js';
import { deriveSceneState } from '../engine/state.js';
import { deriveVisionOccluders, deriveSceneLightSources, releaseOcclusionGeometryCache } from '../spatial/kernel.js';
import { isImmutableVisionData as immutable } from './immutable-data.js';

import { resolveObserverLights } from './token-vision.js';

export function carriesLight(token) {
  return token?.light?.enabled === true || token?.effects?.some?.(effect => effect?.lightSource) === true
    || token?.actorDelta?.effects?.some?.(effect => effect?.lightSource) === true;
}

const contexts = new WeakMap();
const mapGeometrySignatures = new WeakMap();
const explorationContexts = new WeakMap();
let version = 0;

function fixedLightInput(owner, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key);
  if (descriptor) return Object.hasOwn(descriptor, 'value') && descriptor.value === value
    && descriptor.configurable === false && descriptor.writable === false;
  if (value !== undefined || !Object.isFrozen(owner)) return false;
  for (let prototype = Object.getPrototypeOf(owner); prototype; prototype = Object.getPrototypeOf(prototype)) {
    if (Object.getOwnPropertyDescriptor(prototype, key)) return false;
  }
  return true;
}

function mapGeometrySignature(map, refs) {
  const reusable = refs.every(reference => immutable(reference));
  const previous = reusable && mapGeometrySignatures.get(map);
  if (previous && refs.every((reference, index) => reference === previous.refs[index])) return previous.key;
  const key = JSON.stringify(refs);
  if (reusable) mapGeometrySignatures.set(map, { refs, key });
  else mapGeometrySignatures.delete(map);
  return key;
}
// Two scene geometries per map; no Actor permissions or audience results live here.
export function sceneVisionContext(map, scene = {}, isCanonicalData = null, options = {}) {
  const immutableInput = reference => immutable(reference, isCanonicalData);
  const floorId = Array.isArray(map?.floors) && map.floors.length > 1
    && typeof options?.floorId === 'string' && options.floorId.trim()
    ? options.floorId.trim()
    : null;
  let entries = contexts.get(map);
  if (!entries) { entries = new Map(); contexts.set(map, entries); }
  const mapRefs = [map.features, map.visionOccluders, map.occlusionShapes, map.metersPerUnit, map.floors];
  const mapKey = mapGeometrySignature(map, mapRefs);
  const geometryRefs = [scene.id, scene.featureStates, scene.sceneEvents, scene.occlusionShapes, scene.fields, floorId];
  const immutableGeometry = geometryRefs.slice(0, 5).every(immutableInput);
  let value = immutableGeometry ? [...entries.values()].find(entry => entry.geometryRefs
    && entry.mapKey === mapKey && geometryRefs.every((reference, index) => reference === entry.geometryRefs[index])) : null;
  let derivedScene = null, key = null, effectiveKey = null;
  if (!value) {
    const fields=fieldVision(scene.fields);
    key = JSON.stringify([scene.id, scene.featureStates || {}, scene.sceneEvents || [], scene.occlusionShapes || [], fields, floorId]);
    if (immutableGeometry && mapRefs.every(reference => immutable(reference))
      && ['id', 'featureStates', 'sceneEvents', 'occlusionShapes', 'fields']
        .every((field, index) => fixedLightInput(scene, field, geometryRefs[index]))
      && ['features', 'visionOccluders', 'occlusionShapes', 'metersPerUnit', 'floors']
        .every((field, index) => fixedLightInput(map, field, mapRefs[index]))) {
      derivedScene = deriveSceneState(scene.sceneEvents || []);
      effectiveKey = JSON.stringify([scene.id, scene.featureStates || {}, scene.occlusionShapes || [],
        derivedScene.destroyedObjectIds, derivedScene.destroyedLightIds || [], fields,
        ...(fields?.length?[derivedScene.floorSlabHits,derivedScene.l0DepthBands]:[]),
        derivedScene.clipHits.map(hit => [hit.featureId, hit.polygon]), floorId,
        (derivedScene.structuralCuts || []).filter(cut => cut.shapeIds?.length || cut.featureIds?.length)]);
    }
  }
  value ||= entries.get(key);
  if (value?.mapKey !== mapKey) value = null;
  if (effectiveKey && value && !value.effectiveKey) value = null;
  if (!value && effectiveKey) value = [...entries.values()].find(entry => entry.mapKey === mapKey && entry.effectiveKey === effectiveKey);
  const hit = Boolean(value);
  if (!value) {
    value = { mapKey, key, effectiveKey, geometryVersion: ++version,
      occluders: Object.freeze(deriveVisionOccluders(map, scene, derivedScene || deriveSceneState(scene.sceneEvents || []), floorId ? { floorId } : {})) };
    entries.set(key, value);
    if (entries.size > (floorId ? 4 : 2)) entries.delete(entries.keys().next().value);
  } else if (key !== null && key !== value.key) {
    entries.delete(value.key); entries.set(key, value); value.key = key;
  }
  value.geometryRefs = immutableGeometry ? geometryRefs : null;
  const lightRefs = [scene.tokens, map.lights, scene.lights];
  const world = options.world;
  const definitions = world?.statusDefinitions || [];
  const lightDefinitions = definitions.filter(d => d?.lightSource);
  const emittingActors = world?.actors?.filter(actor => actor?.effects?.some(effect => effect?.lightSource)
    || actor?.statuses?.some(effect => effect?.lightSource) || lightDefinitions.length) || [];
  const hasWorldLights = emittingActors.length || lightDefinitions.length;
  const immutableLighting = !hasWorldLights && immutableInput(lightRefs[0]) && immutableInput(lightRefs[1])
    && (lightRefs[2] === undefined || immutableInput(lightRefs[2]));
  if (!immutableLighting || !value.lightRefs || !lightRefs.every((reference, index) => reference === value.lightRefs[index])) {
    // Most moves replace a non-luminous Token. Keep only the exact immutable
    // light-bearing documents, in their original order; no per-Token temporary
    // arrays or light normalization are needed when those inputs are unchanged.
    const lightTokens = immutableLighting ? (Array.isArray(scene.tokens) ? scene.tokens : [])
      .filter(token => token?.placement === 'map' && carriesLight(token)) : null;
    const sameLightInputs = lightTokens && value.lightRefs && value.lightRefs[1] === map.lights
      && value.lightRefs[2] === scene.lights
      && value.lightTokens?.length === lightTokens.length
      && lightTokens.every((token, index) => token === value.lightTokens[index]);
    const proofEligible = immutableLighting && fixedLightInput(scene, 'tokens', lightRefs[0])
      && fixedLightInput(map, 'lights', lightRefs[1])
      && (lightRefs[2] === undefined ? fixedLightInput(scene, 'lights', undefined) : fixedLightInput(scene, 'lights', lightRefs[2]));
    const proof = proofEligible && value.lastImmutableLightProof;
    const sameVerifiedLights = proof && proof.mapLights === lightRefs[1] && proof.sceneLights === lightRefs[2]
      && proof.key === value.lightKey
      && proof.lightTokens.length === lightTokens.length
      && lightTokens.every((token, index) => token === proof.lightTokens[index]);
    if (!sameLightInputs && !sameVerifiedLights) {
      const lights = deriveSceneLightSources(map, scene, floorId ? { floorId } : {});
      const actors = new Map(emittingActors.map(actor => [String(actor.id), actor]));
      for (const token of lightTokens || scene.tokens || []) {
        if (token?.placement !== 'map' || (floorId && (token.floorId || 'L4-1') !== floorId)) continue;
        const actor = token.actorLink === false ? token.actorDelta : actors.get(String(token.actorId));
        if (!actor && !token.effects?.length) continue;
        lights.push(...resolveObserverLights({ token, actor, statusDefinitions: lightDefinitions }));
      }
      const lightKey = floorId ? JSON.stringify([floorId, lights]) : JSON.stringify(lights);
      if (lightKey !== value.lightKey) Object.assign(value, { lightKey, lights: Object.freeze(lights), lightVersion: ++version });
    }
    // A mutable transaction still derives every time, but cannot erase the
    // last accepted light inputs. Keep only luminous documents, never its
    // Token collection or World; a changed current key prevents stale reuse.
    if (proofEligible) value.lastImmutableLightProof = { mapLights: lightRefs[1], sceneLights: lightRefs[2], lightTokens, key: value.lightKey };
    value.lightTokens = lightTokens;
    value.lightRefs = immutableLighting ? lightRefs : null;
  }
  return { geometryVersion: value.geometryVersion, occluders: value.occluders,
    lightKey: value.lightKey, lights: value.lights, lightVersion: value.lightVersion,
    cacheHit: hit, cacheSize: entries.size };
}
// Persisted exploration uses the same public geometry/light snapshot, with
// unbounded height represented as null so JSON round-trips preserve its rule.
// Retain only two derived versions per map; jobs keep their accepted snapshot.
export function sceneExplorationContext(map, scene = {}, spatial = sceneVisionContext(map, scene)) {
  let entries = explorationContexts.get(map);
  if (!entries) { entries = new Map(); explorationContexts.set(map, entries); }
  const ambient = scene.settings?.lighting || 'normal';
  const key = JSON.stringify([spatial.geometryVersion, spatial.lightVersion, ambient,
    map.id, map.version, map.width, map.height, map.metersPerUnit || 1]);
  let context = entries.get(key);
  if (!context) {
    context = Object.freeze({
      map: Object.freeze({ id: map.id, version: map.version, width: map.width, height: map.height,
        metersPerUnit: map.metersPerUnit || 1 }),
      occluders: Object.freeze(spatial.occluders.map(occluder => Object.freeze({ ...occluder,
        blockingHeightMeters: Number.isFinite(occluder.blockingHeightMeters) ? occluder.blockingHeightMeters : null }))),
      lights: spatial.lights, ambient,
    });
    entries.set(key, context);
    if (entries.size > 2) entries.delete(entries.keys().next().value);
  }
  return context;
}

export function releaseVisionContexts(map) {
  contexts.delete(map); mapGeometrySignatures.delete(map); explorationContexts.delete(map); releaseOcclusionGeometryCache(map);
}
