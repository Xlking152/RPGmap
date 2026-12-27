import { normalizeActorDocument } from '../actor/index.js';

const clone = structuredClone;

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function isObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergeValue(base, delta) {
  if (delta === undefined) return clone(base);
  if (Array.isArray(delta)) return clone(delta);
  if (!isObject(delta)) return clone(delta);

  const result = isObject(base) ? clone(base) : {};
  for (const [key, value] of Object.entries(delta)) {
    result[key] = mergeValue(result[key], value);
  }
  return result;
}

function diffValue(base, current) {
  if (same(base, current)) return undefined;
  if (Array.isArray(current)) return clone(current);
  if (!isObject(current)) return clone(current);

  const result = {};
  const baseObject = isObject(base) ? base : {};
  for (const [key, value] of Object.entries(current)) {
    const difference = diffValue(baseObject[key], value);
    if (difference !== undefined) result[key] = difference;
  }
  return Object.keys(result).length ? result : undefined;
}

export function mergeActorDelta(baseActor, actorDelta) {
  if (!baseActor || typeof baseActor !== 'object') throw new Error('Synthetic Actor requires a Base Actor');
  const merged = mergeValue(baseActor, object(actorDelta));
  // A Token delta may customize instance data but never changes which World
  // Actor is its template. Keep the canonical Actor id invariant intact.
  merged.id = baseActor.id;
  return merged;
}

export function createActorDelta(baseActor, resolvedActor, { ruleset = null, currentDelta = null } = {}) {
  if (!baseActor || typeof baseActor !== 'object') throw new Error('ActorDelta requires a Base Actor');
  if (!resolvedActor || typeof resolvedActor !== 'object') throw new Error('ActorDelta requires a resolved Actor');
  if (ruleset?.actor?.instances?.supported) {
    return clone(ruleset.actor.instances.fromResolved(baseActor, resolvedActor, {
      ruleset,
      currentDelta,
    }));
  }
  const delta = object(diffValue(baseActor, resolvedActor));
  // Never persist identity rebinding in a Token delta.
  delete delta.id;
  return delta;
}

export function createInitialActorDelta(baseActor, { ruleset = null } = {}) {
  if (!baseActor || typeof baseActor !== 'object') throw new Error('ActorDelta requires a Base Actor');
  if (ruleset?.actor?.instances?.supported) {
    return clone(ruleset.actor.instances.createDelta(baseActor, { ruleset }));
  }
  return {};
}

export function normalizeActorDelta(baseActor, actorDelta, { ruleset = null } = {}) {
  if (!baseActor || typeof baseActor !== 'object') throw new Error('ActorDelta requires a Base Actor');
  if (ruleset?.actor?.instances?.supported) {
    return clone(ruleset.actor.instances.normalizeDelta(baseActor, actorDelta, { ruleset }));
  }
  return clone(object(actorDelta));
}

export function rebaseActorDelta(previousBaseActor, nextBaseActor, actorDelta, { ruleset = null } = {}) {
  if (ruleset?.actor?.instances?.supported) {
    return clone(ruleset.actor.instances.rebaseDelta(
      previousBaseActor,
      nextBaseActor,
      actorDelta,
      { ruleset },
    ));
  }
  const resolved = mergeActorDelta(previousBaseActor, actorDelta);
  return createActorDelta(nextBaseActor, resolved);
}

export function resolveTokenActor(world, tokenId, { ruleset } = {}) {
  const scenes = Array.isArray(world?.scenes) ? world.scenes : [];
  const scene = scenes.find(item => String(item?.id ?? '') === String(world?.activeSceneId ?? ''));
  if (!scene) throw new Error(`World has no active Scene: ${world?.activeSceneId || '(missing)'}`);
  const token = (scene.tokens || []).find(item => String(item?.id ?? '') === String(tokenId));
  if (!token) throw new Error(`Unknown Token: ${tokenId}`);
  const rawBaseActor = (world?.actors || []).find(actor => String(actor?.id ?? '') === String(token.actorId));
  if (!rawBaseActor) throw new Error(`Token ${tokenId} references missing Actor: ${token.actorId}`);

  return resolveTokenActorDocuments(rawBaseActor, token, { ruleset });
}

export function resolveTokenActorDocuments(rawBaseActor, token, { ruleset } = {}, baseActors) {
  if (!token || typeof token !== 'object') throw new Error('Synthetic Actor resolution requires a Token');
  if (!rawBaseActor || typeof rawBaseActor !== 'object') {
    throw new Error(`Token ${token.id || '(missing)'} references missing Actor: ${token.actorId || '(missing)'}`);
  }

  const synthetic = token.actorLink === false;
  const actorOptions = ruleset ? { ruleset } : {};
  // The runtime owns this index only until its next document revision.
  // Always apply this Token's own delta and detach both returned Actors.
  const cached = baseActors?.get(rawBaseActor);
  const hit = cached && cached.ruleset === ruleset;
  const baseActor = hit ? cached.actor : normalizeActorDocument(rawBaseActor, actorOptions);
  if (!hit) baseActors?.set(rawBaseActor, { ruleset, actor: baseActor });
  const actor = synthetic
    ? normalizeActorDocument(mergeActorDelta(rawBaseActor, normalizeActorDelta(rawBaseActor, token.actorDelta, { ruleset })), actorOptions)
    : baseActor;
  return {
    token: clone(token),
    baseActor: clone(baseActor),
    actor: clone(actor),
    synthetic,
    actorLink: !synthetic,
  };
}

export function mergeActorDeltaPatch(currentDelta, patch) {
  return mergeValue(object(currentDelta), object(patch));
}
