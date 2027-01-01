import { createInitialActorDelta, normalizeActorDelta } from './actor.js';
import { normalizeTokenAccess } from './access.js';
import { normalizeMovementState } from '../movement/model.js';

const clone = structuredClone;

function text(value, fallback = '') {
  const result = typeof value === 'string' ? value.trim() : '';
  return result || fallback;
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

function newTokenId() {
  const value = globalThis.crypto?.randomUUID?.()
    || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `token-${value}`;
}

function activeSceneIndex(world) {
  const scenes = array(world?.scenes);
  const activeId = String(world?.activeSceneId ?? '');
  const index = scenes.findIndex(scene => String(scene?.id ?? '') === activeId);
  if (index < 0) throw new Error(`World has no active Scene: ${activeId || '(missing)'}`);
  return index;
}

function actorExists(world, actorId) {
  return array(world?.actors).some(actor => String(actor?.id ?? '') === String(actorId));
}

function actorById(world, actorId) {
  return array(world?.actors).find(actor => String(actor?.id ?? '') === String(actorId)) || null;
}

function tokenIndex(scene, tokenId) {
  return array(scene?.tokens).findIndex(token => String(token?.id ?? '') === String(tokenId));
}

function requireToken(scene, tokenId) {
  const index = tokenIndex(scene, tokenId);
  if (index < 0) throw new Error(`Unknown Token: ${tokenId}`);
  return { index, token: scene.tokens[index] };
}

function withActiveScene(world, update) {
  const next = clone(world);
  const index = activeSceneIndex(next);
  const scene = clone(next.scenes[index]);
  next.scenes[index] = update(scene, next) || scene;
  next.updatedAt = new Date().toISOString();
  return next;
}

function normalizeDelta(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? clone(value) : null;
}

function normalizeTexture(value) {
  const source = typeof value === 'string' ? { src: value } : object(value);
  return {
    ...clone(source),
    src: text(source.src) || null,
  };
}

export function normalizeTokenLight(value) {
  const source = object(value);
  const rangeMeters = Math.max(0, finite(source.rangeMeters, 0));
  const intensity = Math.max(0, Math.min(4, finite(source.intensity, 1)));
  const color = /^#[0-9a-f]{6}$/i.test(String(source.color || '')) ? String(source.color) : '#fff3c4';
  return {
    ...clone(source),
    enabled: source.enabled === true && rangeMeters > 0,
    rangeMeters,
    intensity,
    color,
    elevationOffsetMeters: Math.max(0, finite(source.elevationOffsetMeters, 0)),
    occlusion: source.occlusion === 'none' ? 'none' : 'scene',
  };
}

export function normalizeSceneToken(raw, { actorId, tokenId, actor = null, ruleset = null } = {}) {
  const source = object(raw);
  const placement = source.placement === 'feature' || source.featureId != null ? 'feature' : 'map';
  const access = normalizeTokenAccess(source, { actor });
  const actorLink = access.actorLink === false ? false : source.actorLink !== false;
  const extension = clone(source);
  delete extension.hidden;
  return {
    ...extension,
    id: text(tokenId ?? source.id, newTokenId()).slice(0, 160),
    actorId: text(actorId ?? source.actorId).slice(0, 160),
    actorLink,
    actorDelta: actorLink
      ? null
      : source.actorDelta
        ? normalizeActorDelta(actor, source.actorDelta, { ruleset })
        : createInitialActorDelta(actor, { ruleset }),
    placement,
    x: placement === 'map' ? finite(source.x, 0) : null,
    y: placement === 'map' ? finite(source.y, 0) : null,
    featureId: placement === 'feature' ? text(source.featureId).slice(0, 160) || null : null,
    texture: normalizeTexture(source.texture),
    color: text(source.color) || null,
    ...(source.sizeProfileVersion===2 && {sizeProfileVersion:2}),
    diameterMeters: Math.max(0.1, finite(source.diameterMeters ?? source.size, 1)),
    rotation: finite(source.rotation, 0),
    elevationMeters: finite(source.elevationMeters, 0),
    movement: normalizeMovementState(source.movement),
    light: normalizeTokenLight(source.light),
    controllerUserIds: access.controllerUserIds,
    visibility: access.visibility,
    vision: access.vision,
    locked: source.locked === true,
    showName: source.showName !== false,
    effects: clone(array(source.effects)),
    ...(typeof source.ownerActorId === 'string' && source.ownerActorId.trim()
      ? { ownerActorId: source.ownerActorId.trim().slice(0, 160) }
      : {}),
    ...(typeof source.controllerPlayerId === 'string' && source.controllerPlayerId.trim()
      ? { controllerPlayerId: source.controllerPlayerId.trim().slice(0, 160) }
      : {}),
    ...(() => {
      const aff = typeof source.affiliationType === 'string' ? source.affiliationType.trim() : '';
      if (!['companion', 'summon', 'follower', 'light_construct'].includes(aff)) return {};
      return {
        affiliationType: aff,
        blocksMovement: typeof source.blocksMovement === 'boolean' ? source.blocksMovement : aff !== 'light_construct',
        followOnTransition: typeof source.followOnTransition === 'boolean' ? source.followOnTransition : (aff === 'companion' || aff === 'follower'),
      };
    })(),
    ...(source.baseVision && typeof source.baseVision === 'object' && !Array.isArray(source.baseVision)
      ? { baseVision: clone(source.baseVision) }
      : {}),
  };
}

function detachTokenAreaAnchors(scene, token) {
  const tokenId = String(token?.id ?? '');
  if (!tokenId) return scene;
  scene.attackAreas = array(scene.attackAreas).map(area => {
    const anchor = object(area?.anchor);
    const canonical = anchor.type === 'token' && String(anchor.tokenId ?? '') === tokenId;
    if (!canonical) return area;
    const next = clone(area);
    next.anchor = { type: 'free', markerId: null };
    if (token.placement === 'map' && Number.isFinite(Number(token.x)) && Number.isFinite(Number(token.y))) {
      next.origin = { x: Number(token.x), y: Number(token.y) };
    }
    return next;
  });
  return scene;
}

export function listActiveSceneTokens(world) {
  const index = activeSceneIndex(world);
  return clone(array(world.scenes[index]?.tokens));
}

export function getActiveSceneToken(world, tokenId) {
  const index = activeSceneIndex(world);
  const token = array(world.scenes[index]?.tokens)
    .find(item => String(item?.id ?? '') === String(tokenId));
  return token ? clone(token) : null;
}

export function createSceneToken(world, {
  actorId,
  id: tokenId,
  name = null,
  x = 0,
  y = 0,
  floorId = null,
  featureId = null,
  actorLink = true,
  actorDelta = null,
  texture = null,
  color = null,
  diameterMeters = 1.5,
  sizeProfileVersion = 2,
  rotation = 0,
  elevationMeters = 0,
  movement = null,
  light = null,
  hidden = false,
  controllerUserIds = [],
  visibility = null,
  vision = null,
  locked = false,
  showName = true,
  effects = [],
} = {}, { ruleset = null } = {}) {
  const targetActorId = text(actorId).slice(0, 160);
  if (!targetActorId || !actorExists(world, targetActorId)) throw new Error(`Unknown Actor: ${actorId || '(missing)'}`);
  const candidateId = text(tokenId, newTokenId()).slice(0, 160);
  const actor = actorById(world, targetActorId);
  if (!candidateId) throw new Error('Token requires an id');

  let created = null;
  const next = withActiveScene(world, scene => {
    if (tokenIndex(scene, candidateId) >= 0) throw new Error(`Token already exists: ${candidateId}`);
    created = normalizeSceneToken({
      id: candidateId,
      actorId: targetActorId,
      name,
      actorLink,
      actorDelta,
      placement: featureId ? 'feature' : 'map',
      x,
      y,
      ...(floorId ? {floorId:text(floorId).slice(0,160)} : {}),
      featureId,
      texture,
      color,
      diameterMeters,sizeProfileVersion,
      rotation,
      elevationMeters,
      movement,
      light,
      hidden,
      controllerUserIds,
      visibility,
      vision,
      locked,
      showName,
      effects,
    }, { actor, ruleset });
    scene.tokens = [...array(scene.tokens), created];
    return scene;
  });
  return { world: next, token: clone(created) };
}

export function moveSceneToken(world, tokenId, { x, y } = {}, { ruleset = null } = {}) {
  let moved = null;
  const next = withActiveScene(world, scene => {
    const { index, token } = requireToken(scene, tokenId);
    moved = normalizeSceneToken({ ...token, placement: 'map', x: finite(x, token.x ?? 0), y: finite(y, token.y ?? 0), featureId: null }, {
      actor: actorById(world, token.actorId), ruleset,
    });
    scene.tokens[index] = moved;
    return scene;
  });
  return { world: next, token: clone(moved) };
}

export function placeSceneTokenInFeature(world, tokenId, featureId, { ruleset = null } = {}) {
  const targetFeatureId = text(featureId).slice(0, 160);
  if (!targetFeatureId) throw new Error('Feature placement requires featureId');
  let placed = null;
  const next = withActiveScene(world, scene => {
    const { index, token } = requireToken(scene, tokenId);
    placed = normalizeSceneToken({ ...token, placement: 'feature', featureId: targetFeatureId, x: null, y: null }, {
      actor: actorById(world, token.actorId), ruleset,
    });
    scene.tokens[index] = placed;
    return scene;
  });
  return { world: next, token: clone(placed) };
}

export function updateSceneToken(world, tokenId, changes = {}, { ruleset = null } = {}) {
  let updated = null;
  const next = withActiveScene(world, scene => {
    const { index, token } = requireToken(scene, tokenId);
    if (changes.actorId !== undefined && String(changes.actorId) !== String(token.actorId)) {
      const actorId = text(changes.actorId).slice(0, 160);
      if (!actorExists(world, actorId)) throw new Error(`Unknown Actor: ${changes.actorId}`);
    }
    const merged = {
      ...token,
      ...clone(object(changes)),
      id: token.id,
      actorId: changes.actorId === undefined ? token.actorId : text(changes.actorId).slice(0, 160),
      actorDelta: changes.actorDelta === undefined ? token.actorDelta : normalizeDelta(changes.actorDelta),
      effects: changes.effects === undefined ? token.effects : clone(array(changes.effects)),
    };
    updated = normalizeSceneToken(merged, {
      tokenId: token.id,
      actorId: merged.actorId,
      actor: actorById(world, merged.actorId),
      ruleset,
    });
    scene.tokens[index] = updated;
    return scene;
  });
  return { world: next, token: clone(updated) };
}

export function removeSceneToken(world, tokenId) {
  let removed = null;
  const next = withActiveScene(world, scene => {
    const { index, token } = requireToken(scene, tokenId);
    removed = clone(token);
    detachTokenAreaAnchors(scene, token);
    scene.tokens.splice(index, 1);
    return scene;
  });
  return { world: next, token: removed };
}
