import { reduceStatusOperation } from '../status/model.js';
import {
  getActiveSceneToken,
  moveSceneToken,
  placeSceneTokenInFeature,
} from '../token/model.js';
import { applySyntheticActorStatusOperation } from '../token/synthetic-status.js';

const clone = structuredClone;

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

function activeSceneIndex(world) {
  const scenes = array(world?.scenes);
  const activeId = String(world?.activeSceneId ?? '');
  const index = scenes.findIndex(scene => String(scene?.id ?? '') === activeId);
  if (index < 0) throw new Error(`World has no active Scene: ${activeId || '(missing)'}`);
  return index;
}

function updateAnchoredAreas(world, tokenId, point) {
  if (!point) return world;
  const next = clone(world);
  const index = activeSceneIndex(next);
  next.scenes[index].attackAreas = array(next.scenes[index].attackAreas).map(area => {
    const anchor = area?.anchor || {};
    if (anchor.type !== 'token' || String(anchor.tokenId) !== String(tokenId)) return area;
    return {
      ...area,
      origin: { x: Number(point.x), y: Number(point.y) },
      anchor: { type: 'token', tokenId: String(tokenId) },
    };
  });
  return next;
}

function applyStatusOperationToWorld(rawWorld, operation, context = {}) {
  const world = clone(rawWorld);
  const sceneIndex = activeSceneIndex(world);
  const entityState = {
    schemaVersion: 3,
    statusDefinitions: clone(array(world.statusDefinitions)),
    actors: clone(array(world.actors)),
    tokens: clone(array(world.scenes[sceneIndex]?.tokens)),
  };
  const reduced = reduceStatusOperation(entityState, operation, context);
  world.statusDefinitions = clone(reduced.state.statusDefinitions);
  world.actors = clone(reduced.state.actors);
  world.scenes[sceneIndex].tokens = clone(reduced.state.tokens);
  return world;
}

export function applyMovementStatusMutations(rawWorld, tokenId, mutations = [], context = {}) {
  let world = clone(rawWorld);
  for (const raw of array(mutations)) {
    const operation = clone(object(raw));
    if (!operation.type) continue;
    const token = getActiveSceneToken(world, tokenId);
    if (!token) throw new Error(`Unknown Token: ${tokenId}`);

    if (operation.scope === 'actor' && token.actorLink === false
      && String(operation.targetId ?? '') === String(token.actorId)) {
      const applied = applySyntheticActorStatusOperation(world, {
        ...operation,
        scope: 'syntheticActor',
        targetId: token.id,
      }, context);
      world = applied.world;
      continue;
    }

    world = applyStatusOperationToWorld(world, operation, context);
  }
  return world;
}

// Older embedded runtimes supply a World snapshot commit instead of an operation port.
export const legacyMovementWrites = {
  move(world, tokenId, { position, featureId, anchor, mutations, statusSource }) {
    let next = featureId == null ? moveSceneToken(world, tokenId, position).world
      : placeSceneTokenInFeature(world, tokenId, featureId).world;
    if (array(mutations).length) next = applyMovementStatusMutations(next, tokenId, mutations, { source: statusSource });
    return updateAnchoredAreas(next, tokenId, anchor);
  },
  groupMember(world, tokenId, point) {
    return updateAnchoredAreas(moveSceneToken(world, tokenId, point).world, tokenId, point);
  },
};
