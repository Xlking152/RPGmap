import { resolveActorDisposition } from '../actor/classification.js';
import { normalizeSceneLights } from '../vision/lighting-model.js';
import { normalizeFogState } from '../vision/fog.js';
import { deriveSceneState } from './state.js';
import {
  DEFAULT_FLOOR_ID,
  deriveDynamicSlabBreachPortals,
  primaryFloorId,
  resolveFloorRecord,
  resolveTokenFloorId,
} from './floors.js';

const clone = structuredClone;
const DEFAULT_PORTAL_RADIUS_METERS = 2.2;

// An affiliation has its own opt-in and owner. Its synthetic "summon"
// actor and shared controller must never enlist it in a different party.
export function followsPortalParty(token, actor, moverActorIds, controllers) {
  const owner = token.ownerActorId || actor.ownerActorId;
  if (token.affiliationType) {
    return token.followOnTransition === true && Boolean(token.ownerActorId)
      && moverActorIds.has(String(token.ownerActorId));
  }
  if (token.followOnTransition === false) return false;
  if (owner) return moverActorIds.has(String(owner));
  return actor.type === 'summon' || (token.controllerUserIds || []).some(id => controllers.has(String(id)));
}

export function includePortalCompanions({ portal, sourceTokens, mapPackage, movers, actorsById }) {
  const moverIds = new Set(movers.map((t) => String(t.id)));
  const moverActorIds = new Set(movers.map((t) => String(t.actorId)));
  const controllers = new Set(movers.flatMap((t) => (t.controllerUserIds || []).map(String)));
  for (const tok of sourceTokens) {
    if (!tok || moverIds.has(String(tok.id)) || tok.actorLink !== false) continue;
    const actor = actorsById.get(String(tok.actorId));
    if (!actor || resolveActorDisposition(actor, tok) !== 'friendly') continue;
    const sameFloor = resolveTokenFloorId(tok, mapPackage, primaryFloorId(mapPackage))
      === String(portal.floorId || primaryFloorId(mapPackage));
    if (!sameFloor) continue;
    if (followsPortalParty(tok, actor, moverActorIds, controllers)) {
      moverIds.add(String(tok.id));
      movers.push(tok);
    }
  }
}

function sanitizeSlug(value) {
  return String(value || 'instance')
    .replace(/[^A-Za-z0-9._:-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96) || 'instance';
}

function finite(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function portalLockedState(portal, scene, mapPackage) {
  if (!portal) return { locked: false, code: null, reason: '' };
  const featureStates = scene?.featureStates || {};
  const doorId = typeof portal.doorId === 'string' ? portal.doorId.trim() : '';
  if (doorId) {
    const doorState = featureStates[doorId];
    const doorFeature = findDoorFeature(mapPackage, doorId);
    const doorLocked = doorState?.locked === true
      || (doorState?.locked !== false && doorFeature?.locked === true);
    if (doorLocked) {
      const doorName = doorFeature?.name || doorId;
      return { locked: true, code: 'portal_door_locked', reason: `关联门「${doorName}」已上锁，无法通行` };
    }
  }
  const selfState = featureStates[portal.id];
  const rawSelfLocked = Object.hasOwn(portal, 'sourceLocked') ? portal.sourceLocked === true : portal.locked === true;
  if (selfState?.locked === true || (selfState?.locked !== false && rawSelfLocked)) {
    return { locked: true, code: 'portal_locked', reason: `传送门「${portal.label || portal.name || portal.id}」已锁定` };
  }
  return { locked: false, code: null, reason: '' };
}

function findDoorFeature(mapPackage, doorId) {
  const features = Array.isArray(mapPackage?.features) ? mapPackage.features : [];
  for (const feat of features) {
    if (String(feat?.id ?? '') === doorId) return feat;
    if (Array.isArray(feat?.doors)) {
      const nested = feat.doors.find(d => String(d?.id ?? '') === doorId);
      if (nested) return nested;
    }
  }
  return null;
}

function deriveReturnLabel(portal, sourceFloor) {
  if (typeof portal?.returnLabel === 'string' && portal.returnLabel.trim()) {
    return portal.returnLabel.trim();
  }
  const floorLabel = sourceFloor?.label || sourceFloor?.name || portal?.floorId || '一层';
  return `返回${floorLabel}`;
}

export function isTemplateInstanceScene(scene) {
  return scene?.role === 'template-instance';
}

export function isLazyTemplatePortal(portal) {
  if (!portal || portal.kind !== 'scene') return false;
  return portal.spawnMode === 'lazy-template'
    || Boolean(portal.templateMapId)
    || Boolean(portal.templateSceneKey);
}

export function resolveTemplateInstanceKey(portal, sourceScene = null) {
  const raw = portal?.instanceKey || portal?.buildingId || portal?.id || 'tpl';
  return sourceScene?.id ? `${sourceScene.id}:${raw}` : String(raw);
}

export function resolvePortalElevation(mapPackage, floorId, fallback = 0) {
  const floor = resolveFloorRecord(mapPackage, floorId);
  return floor && Number.isFinite(Number(floor.baseElevationMeters))
    ? Number(floor.baseElevationMeters)
    : finite(fallback, 0);
}

export function listScenePortals({
  mapPackage = null,
  scene = null,
  floorId = null,
  dynamicPortals = null,
} = {}) {
  const result = [];
  const seen = new Set();
  const defaultFloor = primaryFloorId(mapPackage);

  const pushPortal = (portal) => {
    if (!portal || !portal.id || seen.has(portal.id)) return;
    seen.add(portal.id);
    const lockInfo = portalLockedState(portal, scene, mapPackage);
    result.push({
      ...portal,
      floorId: portal.floorId || defaultFloor,
      radiusMeters: finite(portal.radiusMeters, DEFAULT_PORTAL_RADIUS_METERS) > 0
        ? finite(portal.radiusMeters, DEFAULT_PORTAL_RADIUS_METERS)
        : DEFAULT_PORTAL_RADIUS_METERS,
      sourceLocked: Object.hasOwn(portal, 'sourceLocked') ? portal.sourceLocked === true : portal.locked === true,
      locked: lockInfo.locked,
      ...(lockInfo.locked ? { lockCode: lockInfo.code, lockReason: lockInfo.reason } : {}),
    });
  };

  // 1. Static portals declared in mapPackage + auto-derived reverse portals for bidirectional floor links
  const staticPortals = Array.isArray(mapPackage?.portals) ? mapPackage.portals : [];
  for (const portal of staticPortals) {
    // Stair coordinates are consumed by the walk path. They must not also
    // offer an instant transfer through a destroyed flight of stairs.
    if (!portal || typeof portal !== 'object' || portal.stair === true || portal.chimney === true) continue;
    const entryFloorId = portal.floorId || defaultFloor;
    pushPortal({
      ...portal,
      floorId: entryFloorId,
      dynamic: false,
      derivedReverse: false,
    });

    if (portal.kind === 'floor' && portal.bidirectional === true && portal.targetFloorId) {
      const reverseId = `${portal.id}:reverse`;
      const sourceFloor = resolveFloorRecord(mapPackage, entryFloorId);
      const targetElevation = resolvePortalElevation(mapPackage, entryFloorId, 0);
      pushPortal({
        id: reverseId,
        sourcePortalId: portal.id,
        kind: 'floor',
        name: `${portal.name || portal.id}（返回）`,
        label: deriveReturnLabel(portal, sourceFloor),
        floorId: String(portal.targetFloorId),
        x: finite(portal.targetX, portal.x),
        y: finite(portal.targetY, portal.y),
        radiusMeters: portal.radiusMeters,
        bidirectional: false,
        derivedReverse: true,
        dynamic: false,
        targetFloorId: entryFloorId,
        targetX: finite(portal.x, 0),
        targetY: finite(portal.y, 0),
        targetElevationMeters: targetElevation,
        ...(portal.doorId ? { doorId: portal.doorId } : {}),
        ...(portal.locked !== undefined ? { locked: portal.locked === true } : {}),
      });
    }
  }

  // 2. Runtime dynamic portals attached to the scene (e.g. template-instance return portal)
  if (Array.isArray(scene?.dynamicPortals)) {
    for (const portal of scene.dynamicPortals) {
      if (!portal || typeof portal !== 'object') continue;
      pushPortal({ ...portal, dynamic: true });
    }
  }

  // 3. Phase 2 dynamic slab-breach drop portals
  const breachPortals = Array.isArray(dynamicPortals)
    ? dynamicPortals
    : deriveDynamicSlabBreachPortals(
      deriveSceneState(scene?.sceneEvents || []).floorSlabHits || [],
      mapPackage,
    );
  for (const portal of breachPortals) {
    if (!portal || typeof portal !== 'object') continue;
    pushPortal({ ...portal, dynamic: true });
  }

  if (floorId !== null && floorId !== undefined && String(floorId).trim() !== '') {
    const target = String(floorId).trim();
    return result.filter(p => String(p.floorId || DEFAULT_FLOOR_ID) === target);
  }
  return result;
}

export function findScenePortal(portalId, options = {}) {
  const id = String(portalId ?? '').trim();
  if (!id) return null;
  return listScenePortals(options).find(p => String(p.id) === id) || null;
}

export function actorOwnedByUser(actor, userId) {
  if (!actor || !userId) return false;
  const uid = String(userId);
  const ownership = actor.ownership;
  if (!ownership || typeof ownership !== 'object') return false;
  const level = ownership[uid];
  return level === 3 || level === 'owner' || level === 'OWNER' || level === 'controller';
}

export function canUserControlToken(token, { isGm = false, userId = null, actor = null } = {}) {
  if (isGm) return true;
  if (!token) return false;
  if (!userId) return false;
  const uid = String(userId);
  if (Array.isArray(token.controllerUserIds) && token.controllerUserIds.map(String).includes(uid)) {
    return true;
  }
  return actorOwnedByUser(actor, uid);
}

export function validatePortalUse({
  portal,
  tokens = [],
  scene = null,
  mapPackage = null,
  isGm = false,
  userId = null,
  actorsById = null,
  canControlToken = null,
  requireAllInRange = false,
} = {}) {
  if (!portal) {
    return { valid: false, code: 'portal_not_found', reason: '找不到指定传送门' };
  }
  const lockInfo = portalLockedState(portal, scene, mapPackage);
  if (lockInfo.locked) {
    return { valid: false, code: lockInfo.code, reason: lockInfo.reason };
  }
  const movers = Array.isArray(tokens) ? tokens.filter(Boolean) : [];
  if (!movers.length) {
    return { valid: false, code: 'portal_token_required', reason: '请先选择要传送的棋子' };
  }

  // Permission check
  if (!isGm) {
    for (const token of movers) {
      const actor = actorsById?.get?.(String(token.actorId)) || null;
      const controls = typeof canControlToken === 'function'
        ? canControlToken(String(token.id)) === true
        : canUserControlToken(token, { isGm, userId, actor });
      if (!controls) {
        return {
          valid: false,
          code: 'portal_permission_denied',
          reason: `无权操控棋子「${token.name || token.id}」`,
          tokenId: String(token.id),
        };
      }
    }
  }

  // Floor consistency check (every mover must be on the portal's entry floor)
  const expectedFloorId = String(portal.floorId || primaryFloorId(mapPackage));
  for (const token of movers) {
    const tokenFloorId = resolveTokenFloorId(token, mapPackage, primaryFloorId(mapPackage));
    if (String(tokenFloorId) !== expectedFloorId) {
      return {
        valid: false,
        code: 'portal_wrong_floor',
        reason: `棋子「${token.name || token.id}」不在传送门所在楼层（当前 ${tokenFloorId}，需要 ${expectedFloorId}）`,
        tokenId: String(token.id),
        tokenFloorId,
        expectedFloorId,
      };
    }
  }

  // Distance check (metersPerUnit scales raw coordinates)
  const metersPerUnit = Math.max(1e-6, finite(mapPackage?.metersPerUnit, 1));
  const radiusMeters = finite(portal.radiusMeters, DEFAULT_PORTAL_RADIUS_METERS) > 0
    ? finite(portal.radiusMeters, DEFAULT_PORTAL_RADIUS_METERS)
    : DEFAULT_PORTAL_RADIUS_METERS;
  const targetsToCheck = requireAllInRange ? movers : [movers[0]];
  for (const token of targetsToCheck) {
    if ((token.placement ?? 'map') !== 'map' || !Number.isFinite(Number(token.x)) || !Number.isFinite(Number(token.y))) {
      return {
        valid: false,
        code: 'portal_token_not_on_map',
        reason: `棋子「${token.name || token.id}」不在地图上`,
        tokenId: String(token.id),
      };
    }
    const distMeters = Math.hypot(Number(token.x) - finite(portal.x, 0), Number(token.y) - finite(portal.y, 0)) * metersPerUnit;
    if (distMeters > radiusMeters + 1e-6) {
      return {
        valid: false,
        code: 'portal_out_of_range',
        reason: `距离传送门过远（当前 ${distMeters.toFixed(1)}m，需 ≤ ${radiusMeters.toFixed(1)}m）`,
        tokenId: String(token.id),
        distanceMeters: Number(distMeters.toFixed(3)),
        radiusMeters,
      };
    }
  }

  return { valid: true, code: null, reason: '' };
}

function clampToMap(value, max) {
  const n = finite(value, 0);
  if (!Number.isFinite(max) || max <= 0) return n;
  return Math.max(0.5, Math.min(max - 0.5, n));
}

export function planFloorPortalTransfer({
  portal,
  tokens = [],
  mapPackage = null,
  scene = null,
} = {}) {
  const movers = Array.isArray(tokens) ? tokens.filter(Boolean) : [];
  const targetFloorId = String(portal.targetFloorId || primaryFloorId(mapPackage));
  const targetElev = Number.isFinite(Number(portal.targetElevationMeters))
    ? Number(portal.targetElevationMeters)
    : resolvePortalElevation(mapPackage, targetFloorId, 0);
  const baseX = finite(portal.targetX, portal.x);
  const baseY = finite(portal.targetY, portal.y);
  const mapW = Number(mapPackage?.width);
  const mapH = Number(mapPackage?.height);
  const metersPerUnit = Math.max(1e-6, finite(mapPackage?.metersPerUnit, 1));
  const ringOffset = 1.1 / metersPerUnit;

  const isSlabBreach = portal.reason === 'slab-breach';
  const ops = [];
  const movedTokens = [];
  let maxFallHeight = 0;

  for (let i = 0; i < movers.length; i += 1) {
    const token = movers[i];
    const fromFloorId = resolveTokenFloorId(token, mapPackage, primaryFloorId(mapPackage));
    const fromElev = Number.isFinite(Number(token.elevationMeters))
      ? Number(token.elevationMeters)
      : resolvePortalElevation(mapPackage, fromFloorId, 0);
    const angle = i === 0 ? 0 : ((i - 1) * Math.PI * 2) / Math.max(1, movers.length - 1);
    const nextX = i === 0 ? baseX : clampToMap(baseX + Math.cos(angle) * ringOffset, mapW);
    const nextY = i === 0 ? baseY : clampToMap(baseY + Math.sin(angle) * ringOffset, mapH);
    const nextToken = {
      ...clone(token),
      placement: 'map',
      featureId: null,
      floorId: targetFloorId,
      x: Number(nextX.toFixed(4)),
      y: Number(nextY.toFixed(4)),
      elevationMeters: targetElev,
    };
    const fallHeight = isSlabBreach
      ? (Number.isFinite(Number(portal.fallHeightMeters))
        ? Number(portal.fallHeightMeters)
        : Math.max(0, Number((fromElev - targetElev).toFixed(3))))
      : 0;
    if (fallHeight > maxFallHeight) maxFallHeight = fallHeight;

    ops.push({
      type: 'token.upsert',
      payload: {
        sceneId: String(scene?.id || ''),
        token: nextToken,
      },
    });
    movedTokens.push({
      tokenId: String(token.id),
      actorId: token.actorId ? String(token.actorId) : null,
      name: token.name || String(token.id),
      fromFloorId,
      floorId: targetFloorId,
      x: nextToken.x,
      y: nextToken.y,
      elevationMeters: targetElev,
      ...(isSlabBreach ? { fallHeightMeters: fallHeight } : {}),
    });
  }

  return {
    ops,
    movedTokens,
    targetFloorId,
    targetElevationMeters: targetElev,
    ...(isSlabBreach ? { fallHeightMeters: maxFallHeight } : {}),
  };
}

export function resolvePortalTargetScene({ world, portal, explicitTargetSceneId = null, sourceScene = null } = {}) {
  const scenes = Array.isArray(world?.scenes) ? world.scenes : [];
  const byId = (id) => scenes.find(s => String(s?.id) === String(id)) || null;
  const bundleGroupId = String(portal?.bundleGroupId || sourceScene?.bundleGroupId || '').trim();

  if (explicitTargetSceneId) {
    const exact = byId(explicitTargetSceneId);
    if (exact) return exact;
  }
  if (portal?.targetSceneKey) {
    const key = String(portal.targetSceneKey);
    if (bundleGroupId) {
      const scoped = scenes.find(s => String(s?.bundleGroupId || '') === bundleGroupId && String(s?.sceneKey || '') === key);
      return scoped || null;
    }
    const matched = scenes.find(s => String(s?.sceneKey || '') === key) || byId(key);
    if (matched) return matched;
  }
  if (portal?.targetSceneId) {
    const exact = byId(portal.targetSceneId);
    if (exact) return exact;
  }
  if (portal?.targetMapId) {
    const mapId = String(portal.targetMapId);
    if (bundleGroupId) {
      const scopedPreferred = scenes.find(s => !isTemplateInstanceScene(s) && String(s?.bundleGroupId || '') === bundleGroupId && String(s?.mapPackage?.id || '') === mapId);
      if (scopedPreferred) return scopedPreferred;
    }
    const preferred = scenes.find(s => !isTemplateInstanceScene(s) && String(s?.mapPackage?.id || '') === mapId);
    if (preferred) return preferred;
    return scenes.find(s => String(s?.mapPackage?.id || '') === mapId) || null;
  }
  return null;
}

export function resolveRegionBundleTemplateScene(world, sourceScene, portal) {
  const templateKey = String(portal?.templateSceneKey || '').trim();
  if (!templateKey) return null;
  const bundleGroupId = String(portal?.bundleGroupId || sourceScene?.bundleGroupId || '').trim();
  const templatesByGroup = world?.regionBundleTemplates && typeof world.regionBundleTemplates === 'object'
    ? world.regionBundleTemplates
    : {};
  if (bundleGroupId && templatesByGroup[bundleGroupId] && typeof templatesByGroup[bundleGroupId] === 'object') {
    const entry = templatesByGroup[bundleGroupId][templateKey];
    if (entry) return entry;
  }
  if (!bundleGroupId) for (const group of Object.values(templatesByGroup)) {
    if (group && typeof group === 'object' && group[templateKey]) return group[templateKey];
  }
  const scenes = Array.isArray(world?.scenes) ? world.scenes : [];
  if (bundleGroupId) {
    const scoped = scenes.find(s => String(s?.bundleGroupId || '') === bundleGroupId && String(s?.sceneKey || '') === templateKey);
    return scoped || null;
  }
  return scenes.find(s => String(s?.sceneKey || s?.id) === templateKey) || null;
}

export function findExistingTemplateInstance(world, sourceScene, portal) {
  const scenes = Array.isArray(world?.scenes) ? world.scenes : [];
  const key = resolveTemplateInstanceKey(portal, sourceScene);
  return scenes.find(s => isTemplateInstanceScene(s) &&
    (!s.parentSceneId || String(s.parentSceneId) === String(sourceScene?.id)) &&
    (!s.bundleGroupId || !sourceScene?.bundleGroupId || s.bundleGroupId === sourceScene.bundleGroupId) && (
    (s.instanceKey && String(s.instanceKey) === key)
    || (String(s.parentSceneId || '') === String(sourceScene?.id || '')
      && String(s.sourcePortalId || '') === String(portal?.id || ''))
  )) || null;
}

function snapshotBaselineTokens(tokens = []) {
  return tokens
    .filter(t => t && t.placement !== undefined)
    .map(t => ({
      id: String(t.id),
      x: Number(t.x ?? 0),
      y: Number(t.y ?? 0),
      floorId: t.floorId || null,
      locked: t.locked === true,
      actorDeltaHash: t.actorDelta ? JSON.stringify(t.actorDelta) : '',
      effectsHash: Array.isArray(t.effects) && t.effects.length ? JSON.stringify(t.effects) : '',
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function environmentOf(scene) {
  return JSON.stringify([scene.settings ?? {}, scene.fog ?? null, scene.lights ?? [],
    scene.fields ?? [], scene.objects ?? [], scene.items ?? [], scene.lighting ?? null,
    scene.fieldTasks ?? [], scene.defaultMaxVisionMeters ?? null]);
}

export function buildLazyTemplateInstanceScene({
  sourceMap = null,
  world,
  sourceScene,
  portal,
  templateMapPackage,
  templateScene = null,
  now = new Date().toISOString(),
} = {}) {
  const instanceKey = resolveTemplateInstanceKey(portal, sourceScene);
  const baseId = `scene-tpl-${sanitizeSlug(portal.instanceKey || portal.buildingId || portal.id)}`;
  const existingIds = new Set((world?.scenes || []).map(s => String(s?.id)));
  let sceneId = baseId;
  let suffix = 2;
  while (existingIds.has(sceneId)) {
    sceneId = `${baseId}-${suffix}`;
    suffix += 1;
  }

  const templateId = String(
    portal.templateId || portal.templateSceneKey || portal.templateMapId || templateMapPackage?.id || 'template',
  );
  const mapRef = {
    id: String(templateMapPackage?.id || portal.templateMapId || templateScene?.mapPackage?.id || ''),
    version: String(templateMapPackage?.version || templateScene?.mapPackage?.version || '1.0.0'),
  };

  const entryFloorId = String(portal.targetFloorId || primaryFloorId(templateMapPackage));
  const entrySpawn = Array.isArray(templateMapPackage?.spawnPoints)
    ? (portal.targetSpawnPointId || portal.targetSpawnId
      ? templateMapPackage.spawnPoints.find(sp => String(sp.id) === String(portal.targetSpawnPointId || portal.targetSpawnId))
      : templateMapPackage.spawnPoints[0])
    : null;
  const entryX = Number.isFinite(Number(portal.targetX))
    ? Number(portal.targetX)
    : finite(entrySpawn?.x, finite(templateMapPackage?.width, 20) / 2);
  const entryY = Number.isFinite(Number(portal.targetY))
    ? Number(portal.targetY)
    : finite(entrySpawn?.y, finite(templateMapPackage?.height, 20) / 2);
  const entryElev = Number.isFinite(Number(portal.targetElevationMeters))
    ? Number(portal.targetElevationMeters)
    : finite(entrySpawn?.elevationMeters, resolvePortalElevation(templateMapPackage, entryFloorId, 0));

  const clonedTokens = Array.isArray(templateScene?.tokens) ? clone(templateScene.tokens) : [];
  const sourceFloorId = String(portal.floorId || DEFAULT_FLOOR_ID);
  const returnPortal = {
    id: `return-${sanitizeSlug(portal.id)}`,
    name: `${portal.label || portal.name || '出口'}（返回）`,
    label: deriveReturnLabel(portal, { label: sourceScene?.name || '室外' }),
    kind: 'scene',
    isReturnPortal: true,
    dynamic: true,
    floorId: entryFloorId,
    x: entryX,
    y: entryY,
    radiusMeters: finite(portal.radiusMeters, DEFAULT_PORTAL_RADIUS_METERS),
    targetSceneId: String(sourceScene.id),
    ...(sourceScene?.mapPackage?.id ? { targetMapId: String(sourceScene.mapPackage.id) } : {}),
    targetFloorId: sourceFloorId,
    targetX: finite(portal.x, 0),
    targetY: finite(portal.y, 0),
    targetElevationMeters: finite(portal.sourceElevationMeters, 0),
  };

  const exits = [returnPortal];
  // Only explicitly paired, unconditional doors on the same source map.
  // Never infer an exit from a matching name or a different bundle.
  if (portal.instanceKey && portal.templateSceneKey && portal.targetSpawnPointId) {
    for (const other of sourceMap?.portals || []) {
      if (other.id === portal.id || !isLazyTemplatePortal(other)
          || other.instanceKey !== portal.instanceKey
          || other.templateSceneKey !== portal.templateSceneKey
          || !other.targetSpawnPointId || other.targetSpawnPointId === portal.targetSpawnPointId
          || other.doorId || other.locked || portalLockedState(other,sourceScene,sourceMap).locked) continue;
      const spawn = templateMapPackage.spawnPoints?.find(p=>p.id===other.targetSpawnPointId);
      if (!spawn || ![spawn.x,spawn.y,other.x,other.y].every(Number.isFinite)) continue;
      const id = 'return-'+sanitizeSlug(other.id);
      if (exits.some(e=>e.id===id)) continue;
      exits.push({...returnPortal,id,sourceDoorId:other.id,name: (other.label || other.name || other.id)+'（返回）',
        label:deriveReturnLabel(other,{label:sourceScene.name || '室外'}),
        floorId:other.targetFloorId || spawn.floorId || primaryFloorId(templateMapPackage),
        x:spawn.x,y:spawn.y,radiusMeters:finite(other.radiusMeters, DEFAULT_PORTAL_RADIUS_METERS),
        targetX:other.x,targetY:other.y,targetFloorId:other.floorId || DEFAULT_FLOOR_ID,
        targetElevationMeters:finite(other.sourceElevationMeters,0)});
    }
  }

  const bundleGroupId = sourceScene?.bundleGroupId || templateScene?.bundleGroupId || portal?.bundleGroupId || null;
  const bundleName = sourceScene?.bundleName || templateScene?.bundleName || null;
  const parentSceneKey = sourceScene?.sceneKey || null;

  const lamps = templateScene?.lights ?? templateMapPackage?.lights?.filter(l=>l.enabled!==false&&l.state!==undefined);
  const instance = {
    id: sceneId,
    name: String(portal.instanceName || portal.label || portal.name || templateMapPackage?.name || templateId),
    role: 'template-instance',
    parentSceneId: String(sourceScene.id),
    ...(parentSceneKey ? { parentSceneKey: String(parentSceneKey) } : {}),
    ...(bundleGroupId ? { bundleGroupId: String(bundleGroupId) } : {}),
    ...(bundleName ? { bundleName: String(bundleName) } : {}),
    sourcePortalId: String(portal.id),
    templateId,
    instanceKey,
    pinnedByGm: false,
    mapPackage: mapRef,
    tokens: clonedTokens,
    markers: Array.isArray(templateScene?.markers) ? clone(templateScene.markers) : [],
    attackAreas: Array.isArray(templateScene?.attackAreas) ? clone(templateScene.attackAreas) : [],
    sceneEvents: Array.isArray(templateScene?.sceneEvents) ? clone(templateScene.sceneEvents) : [],
    featureStates: templateScene?.featureStates ? clone(templateScene.featureStates) : {},
    occlusionShapes: Array.isArray(templateScene?.occlusionShapes) ? clone(templateScene.occlusionShapes) : [],
    fog: normalizeFogState(templateScene?.fog, templateMapPackage),
    settings: templateScene?.settings
      ? clone(templateScene.settings)
      : {
        gridVisible: true,
        lineOfSightEnabled: false,
        movementBudgetMetersPerTurn: null,
        defaultDoorInteractionRangeMeters: 2,
      },
    dynamicPortals: exits,
    ...(lamps && {lights:normalizeSceneLights(lamps)}),
    ...(templateScene?.lighting && {lighting:clone(templateScene.lighting)}),
    ...(templateScene?.fields && {fields:clone(templateScene.fields)}),
    templateBaseline: {
      createdAt: now,
      tokens: snapshotBaselineTokens(clonedTokens),
    },
  };
  instance.templateBaseline.environment = environmentOf(instance);
  return instance;
}

export function isTemplateInstanceDirty(scene, currentNonPcTokens = null) {
  if (!scene) return false;
  if (scene.templateBaseline?.environment !== undefined &&
      scene.templateBaseline.environment !== environmentOf(scene)) return true;
  if (scene.dirty === true || scene.npcModified === true) return true;
  if (Array.isArray(scene.sceneEvents) && scene.sceneEvents.length > 0) return true;
  if (scene.featureStates && typeof scene.featureStates === 'object' && Object.keys(scene.featureStates).length > 0) return true;
  if (Array.isArray(scene.markers) && scene.markers.length > 0) return true;
  if (Array.isArray(scene.attackAreas) && scene.attackAreas.length > 0) return true;
  if (Array.isArray(scene.occlusionShapes) && scene.occlusionShapes.length > 0) return true;

  if (Array.isArray(currentNonPcTokens)) {
    const baseline = Array.isArray(scene.templateBaseline?.tokens) ? scene.templateBaseline.tokens : [];
    const currentSnap = snapshotBaselineTokens(currentNonPcTokens);
    if (currentSnap.length !== baseline.length) return true;
    for (let i = 0; i < currentSnap.length; i += 1) {
      const cur = currentSnap[i];
      const base = baseline[i];
      if (!base || cur.id !== base.id
        || Math.abs(cur.x - base.x) > 1e-4
        || Math.abs(cur.y - base.y) > 1e-4
        || cur.floorId !== base.floorId
        || cur.locked !== base.locked
        || cur.actorDeltaHash !== base.actorDeltaHash
        || cur.effectsHash !== base.effectsHash) {
        return true;
      }
    }
  }
  return false;
}

export function planTemplateInstanceExit({
  world,
  leavingScene,
  exitId,
  remainingTokens = [],
  actorsById = new Map(),
  targetScene = null,
} = {}) {
  if (!isTemplateInstanceScene(leavingScene)) {
    return { ops: [], preOps: [], postOps: [], recycled: false, retained: false, reason: 'not-template-instance', exploredPortalIds: null, parentSceneId: null };
  }

  // Check if any linked PC tokens remain inside the template instance
  const remainingPc = remainingTokens.some((tok) => {
    if (!tok || tok.actorLink === false) return false;
    const actor = actorsById?.get?.(String(tok.actorId));
    return actor?.type === 'pc';
  });
  if (remainingPc) {
    return { ops: [], preOps: [], postOps: [], recycled: false, retained: true, reason: 'players-still-inside', exploredPortalIds: null, parentSceneId: leavingScene.parentSceneId || null };
  }

  const parentScene = (world?.scenes || []).find(s => String(s?.id) === String(leavingScene.parentSceneId))
    || targetScene;
  const preOps = [];
  const postOps = [];
  let exploredPortalIds = null;

  if (parentScene && leavingScene.sourcePortalId) {
    const existing = Array.isArray(parentScene.exploredPortalIds) ? parentScene.exploredPortalIds.map(String) : [];
    const portalKey = String(leavingScene.sourcePortalId);
    const actualExit = leavingScene.dynamicPortals?.find(p=>p.id===exitId && p.isReturnPortal);
    exploredPortalIds = [...new Set([...existing,portalKey,actualExit?.sourceDoorId || portalKey])];
    if (existing.length !== exploredPortalIds.length) {
      // Must run BEFORE token.upsert into parentScene so stale parent tokens never overwrite newly arrived tokens
      preOps.push({
        type: 'scene.upsert',
        payload: {
          scene: {
            ...clone(parentScene),
            exploredPortalIds,
          },
        },
      });
    }
  }

  if (leavingScene.pinnedByGm === true) {
    return {
      ops: [...preOps, ...postOps],
      preOps,
      postOps,
      recycled: false,
      retained: true,
      reason: 'pinned-by-gm',
      exploredPortalIds,
      parentSceneId: parentScene ? String(parentScene.id) : null,
    };
  }

  if (isTemplateInstanceDirty(leavingScene, remainingTokens)) {
    return {
      ops: [...preOps, ...postOps],
      preOps,
      postOps,
      recycled: false,
      retained: true,
      reason: 'dirty',
      exploredPortalIds,
      parentSceneId: parentScene ? String(parentScene.id) : null,
    };
  }

  // Clean instance: delete it AFTER scene.activate(targetScene.id)
  postOps.push({
    type: 'scene.delete',
    payload: { sceneId: String(leavingScene.id) },
  });
  return {
    ops: [...preOps, ...postOps],
    preOps,
    postOps,
    recycled: true,
    retained: false,
    reason: 'clean',
    exploredPortalIds,
    parentSceneId: parentScene ? String(parentScene.id) : null,
  };
}

// This planner is shared by offline/GM clicks and server-approved player requests.
export async function planScenePortalTransfer({ world, portal, sourceScene, mapPackage, movers, loadPortalMap, options = {} }) {
  const actorsById = new Map(world.actors.map(a => [String(a.id), a]));
  const sourceTokens = sourceScene.tokens || [];
  // Cross-scene portal (including lazy template instantiation & clean recycling)
  let targetScene = resolvePortalTargetScene({ world, portal, sourceScene, explicitTargetSceneId: options.targetSceneId });
  let targetMap = options.targetMapPackage || null;
  let templateCreated = false;
  const ops = [];

  if (!targetScene && isLazyTemplatePortal(portal)) {
    targetScene = findExistingTemplateInstance(world, sourceScene, portal);
    if (!targetScene) {
      if (!targetMap && typeof options.loadTemplateMapPackage === 'function') {
        targetMap = await options.loadTemplateMapPackage(portal);
      }
      const templateScene = resolveRegionBundleTemplateScene(world, sourceScene, portal);
      if (!targetMap && templateScene?.mapPackage && loadPortalMap) {
        targetMap = await loadPortalMap(templateScene.mapPackage);
      }
      if (!targetMap && portal.templateSceneKey && sourceScene.bundleGroupId) {
        throw Object.assign(new Error('找不到区域房间模板'), { code: 'map_package_not_found' });
      }
      targetMap ??= mapPackage;
      targetScene = buildLazyTemplateInstanceScene({
        world,
        sourceScene,
        portal,
        sourceMap: mapPackage,
        templateMapPackage: targetMap,
        templateScene,
      });
      ops.push({ type: 'scene.upsert', payload: { scene: targetScene } });
      templateCreated = true;
    }
  }
  if (!targetScene) {
    throw Object.assign(new Error(`找不到传送门目标场景：${portal.targetSceneId || portal.targetSceneKey || portal.targetMapId}`), { code: 'scene_not_found' });
  }
  if (!targetMap && loadPortalMap && targetScene.mapPackage) targetMap = await loadPortalMap(targetScene.mapPackage);
  if (!targetMap) {
    targetMap = (String(targetScene.mapPackage?.id) === String(mapPackage.id) ? mapPackage : null)
      || { width: mapPackage.width, height: mapPackage.height, metersPerUnit: mapPackage.metersPerUnit || 1, features: [] };
  }

  const targetTokens = Array.isArray(targetScene.tokens) ? targetScene.tokens : [];
  const existingByActor = new Map();
  for (const tok of targetTokens) {
    if (tok.actorLink !== false && tok.actorId != null && !existingByActor.has(String(tok.actorId))) {
      existingByActor.set(String(tok.actorId), tok);
    }
  }

  const spawnId = portal.targetSpawnPointId || portal.targetSpawnId;
  const spawnPoint = (spawnId && Array.isArray(targetMap.spawnPoints)
    ? targetMap.spawnPoints.find((sp) => String(sp.id) === String(spawnId))
    : null) || {
    x: Number.isFinite(Number(portal.targetX)) ? Number(portal.targetX) : (Number(targetMap.width) || 20) / 2,
    y: Number.isFinite(Number(portal.targetY)) ? Number(portal.targetY) : (Number(targetMap.height) || 20) / 2,
    elevationMeters: Number.isFinite(Number(portal.targetElevationMeters)) ? Number(portal.targetElevationMeters) : 0,
    radiusMeters: 4.5,
    defaultFormation: 'compact',
  };
  const targetFloorId = portal.targetFloorId || primaryFloorId(targetMap);
  const metersPerUnit = Math.max(1e-6, Number(targetMap.metersPerUnit) || 1);
  const ringStep = (spawnPoint.defaultFormation === 'spread' ? 3.0 : 1.5) / metersPerUnit;
  const maxW = Number(targetMap.width) || 0;
  const maxH = Number(targetMap.height) || 0;
  const slots = movers.map((_, i) => {
    if (i === 0) return { x: spawnPoint.x, y: spawnPoint.y, elevationMeters: spawnPoint.elevationMeters || 0, rotation: 0 };
    const a = ((i - 1) * Math.PI * 2) / Math.max(1, movers.length - 1);
    const rx = spawnPoint.x + Math.cos(a) * ringStep;
    const ry = spawnPoint.y + Math.sin(a) * ringStep;
    return {
      x: maxW > 0 ? Math.max(0.5, Math.min(maxW - 0.5, rx)) : rx,
      y: maxH > 0 ? Math.max(0.5, Math.min(maxH - 0.5, ry)) : ry,
      elevationMeters: spawnPoint.elevationMeters || 0,
      rotation: 0,
    };
  });

  const moverIds = new Set(movers.map((t) => String(t.id)));
  const remaining = sourceTokens.filter((t) => !moverIds.has(String(t?.id)));
  const exitPlan = planTemplateInstanceExit({
    world,
    leavingScene: sourceScene,
    exitId: portal.id,
    remainingTokens: remaining,
    actorsById,
    targetScene,
  });
  const transferOps = [];
  const migratedTokens = [];
  for (let i = 0; i < movers.length; i += 1) {
    const srcTok = movers[i];
    const isLinked = srcTok.actorLink !== false;
    const existing = isLinked ? existingByActor.get(String(srcTok.actorId)) : null;
    const nextId = existing ? String(existing.id) : String(srcTok.id);
    const slot = slots[i] || { x: spawnPoint.x, y: spawnPoint.y, elevationMeters: spawnPoint.elevationMeters || 0, rotation: 0 };
    const nextToken = {
      ...clone(existing || srcTok),
      id: nextId,
      actorId: String(srcTok.actorId),
      actorLink: isLinked,
      actorDelta: isLinked ? null : clone(srcTok.actorDelta || {}),
      placement: 'map',
      featureId: null,
      floorId: targetFloorId,
      x: slot.x,
      y: slot.y,
      elevationMeters: Number.isFinite(Number(portal.targetElevationMeters)) ? Number(portal.targetElevationMeters) : (slot.elevationMeters ?? 0),
      rotation: slot.rotation ?? srcTok.rotation ?? 0,
    };
    transferOps.push({ type: 'token.delete', payload: { sceneId: String(sourceScene.id), tokenId: String(srcTok.id) } });
    transferOps.push({ type: 'token.upsert', payload: { sceneId: String(targetScene.id), token: nextToken } });
    migratedTokens.push({
      tokenId: nextId,
      actorId: String(srcTok.actorId),
      floorId: targetFloorId,
      x: nextToken.x,
      y: nextToken.y,
      elevationMeters: nextToken.elevationMeters,
      reused: Boolean(existing),
    });
  }

  ops.push(...(exitPlan.preOps || []));
  ops.push(...transferOps);
  ops.push({ type: 'scene.activate', payload: { sceneId: String(targetScene.id) } });
  ops.push(...(exitPlan.postOps || []));

  return { ops, result: {
    ok: true,
    kind: 'scene',
    portalId: portal.id,
    sourceSceneId: String(sourceScene.id),
    targetSceneId: String(targetScene.id),
    targetFloorId,
    migratedTokens,
    templateInstance: {
      created: templateCreated,
      recycled: exitPlan.recycled,
      retained: exitPlan.retained,
      reason: templateCreated ? 'lazy-cloned' : exitPlan.reason,
      sceneId: templateCreated ? String(targetScene.id) : (isTemplateInstanceScene(sourceScene) ? String(sourceScene.id) : null),
    },
  } };
}
