import {
  createNavigationBase,
  createNavigationGrid,
  findDirectNavigationPath,
  inspectDirectNavigationPath,
  nearestWalkablePoint,
} from '../engine/navigation.js';
import { deriveSceneState } from '../engine/state.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { tokenDiameterMeters, tokenElevationMeters } from '../elevation/model.js';
import { legacyMovementWrites } from './legacy-writes.js';
export { applyMovementStatusMutations } from './legacy-writes.js';
import { createMovementAuthority } from './authority.js';
import { readRuntimeState } from '../engine/state-access.js';
import { movementTurnKey } from './model.js';

const clone = structuredClone;


function array(value) {
  return Array.isArray(value) ? value : [];
}

function finitePoint(value) {
  const x = Number(value?.x);
  const y = Number(value?.y);
  const elevationMeters = Number(value?.elevationMeters);
  return Number.isFinite(x) && Number.isFinite(y) ? {
    x, y, ...(Number.isFinite(elevationMeters) ? { elevationMeters } : {}),
  } : null;
}

function samePoint(a, b) {
  return Boolean(a && b && Number(a.x) === Number(b.x) && Number(a.y) === Number(b.y));
}


function tokenMapPoint(token) {
  if (!token || token.placement !== 'map') return null;
  return finitePoint(token);
}

function featureById(mapPackage, featureId) {
  return array(mapPackage?.features).find(feature => String(feature?.id) === String(featureId)) || null;
}

function featurePoint(feature) {
  if (Array.isArray(feature?.center) && feature.center.length >= 2) {
    const point = finitePoint({ x: feature.center[0], y: feature.center[1] });
    if (point) return point;
  }
  if (Array.isArray(feature?.entrance) && feature.entrance.length >= 2) {
    return finitePoint({ x: feature.entrance[0], y: feature.entrance[1] });
  }
  return null;
}


function movementStatusContext(api, token) {
  try {
    return api.status?.resolve?.({ tokenId: token.id, actorId: token.actorId }) || null;
  } catch {
    return null;
  }
}

function moverContext(api, token, movementMode) {
  const status = movementStatusContext(api, token);
  return Object.freeze({
    tokenId: String(token.id),
    floorId: resolveTokenFloorId(token, api.mapPackage),
    movementMode,
    resolveSupport: movementMode === 'walk',
    elevationMeters: tokenElevationMeters(token),
    diameterMeters: tokenDiameterMeters(token),
    statusVersion: status?.statusVersion || 'none',
    collisionBypassGroups: Object.freeze([...(status?.capabilities?.collisionBypassGroups || [])]),
  });
}

function movementCapability(api, token) {
  const snapshot = movementStatusContext(api, token);
  return snapshot?.capabilities || { canMove: true, canInteract: true, reasons: [] };
}

function movementFailure(code, reason, details = {}) {
  return Object.freeze({ valid: false, code, reason, ...clone(details) });
}

function movementError(failure) {
  const error = new Error(failure?.reason || 'Token 移动失败');
  error.code = failure?.code || 'movement_failed';
  error.details = clone(failure);
  return error;
}

function activeCombatTokenId(api) {
  const combat = readRuntimeState(api).preferences?.combatSystem?.combat;
  if (!combat || combat.state !== 'active' || !Array.isArray(combat.combatants) || !combat.combatants.length) return null;
  const index = Math.max(0, Math.min(combat.combatants.length - 1, Number(combat.turnIndex) || 0));
  return combat.combatants[index]?.tokenId == null ? null : String(combat.combatants[index].tokenId);
}


export function createMovementTokenRuntimeSystem() {
  return movementTokenRuntime(legacyMovementWrites);
}

export function createOperationMovementTokenRuntimeSystem() {
  return movementTokenRuntime(null);
}

function movementTokenRuntime(legacyWrites) {
  return Object.freeze({
    register(api) {
      if (!api || api.movement?.canonicalSceneTokens === true) return;
      if (!api.tokens?.get || !api.world?.get || (legacyWrites && !api.world?.commit)) {
        throw new Error('Movement Token Runtime requires Token Runtime V2 and World V2');
      }
      const operationPort = () => {
        if (typeof api.world.performOperations === 'function') return true;
        if (legacyWrites) return false;
        throw Object.assign(new Error('Hosted movement requires the World operation port'), { code: 'world_operation_unavailable' });
      };
      operationPort();

      const staticBase = createNavigationBase(api.mapPackage);
      const authoritativeValidate = createMovementAuthority(() => api.mapPackage);
      let navigationGrid = null;
      let navigationRevision = null;
      let pendingPlan = null;
      let pendingGroupPlan = null;
      let movementGeneration = 0;
      const movementContext = () => {
        const world = api.world.get(), scene = world?.scenes?.find(item => String(item.id) === String(world.activeSceneId));
        return { generation: movementGeneration, identity: JSON.stringify([world?.id, world?.activeSceneId,
          scene?.mapPackage?.id, scene?.mapPackage?.version]) };
      };
      let observedSceneIdentity = movementContext().identity;
      const currentContext = context => context?.generation === movementGeneration
        && context.identity === movementContext().identity && !api.world.isSceneTransitionPending?.();
      const requireContext = context => {
        if (!currentContext(context)) throw Object.assign(new Error('当前场景已切换或重置，请重新规划移动'), { code: 'scene_content_conflict' });
      };
      const preferredModes = new Map();
      const activeScene = () => {
        const world = readRuntimeState(api).preferences?.worldV2;
        return world?.scenes?.find(s => s.id === world.activeSceneId) || api.world.getActiveScene?.();
      };
      const canManageParty = () => {
        const status = api.multiplayer?.getStatus?.();
        const role = status?.session?.role || status?.role || (status?.connected ? 'player' : 'offline');
        return role === 'gm' || role === 'offline';
      };
      const isPartyLocked = () => activeScene()?.settings?.partyMovementLocked === true;
      let lastLock = isPartyLocked();
      function refreshLock() {
        const locked = isPartyLocked();
        if (lastLock === locked) return;
        lastLock = locked;
        lastMove = null;
        api.emit?.('movement:party-lock-change', { locked, blocked: locked && !canManageParty() });
        api.emit?.('movement:history-change', { available: false });
      }
      const currentTurn = () => movementTurnKey(readRuntimeState(api).preferences?.combatSystem?.combat);
      let lastMove = null;
      let undoPending = false;
      function getUndoMove() {
        if (!lastMove || undoPending || api.world.isSceneTransitionPending?.()
          || currentTurn() !== lastMove.turn || activeScene()?.id !== lastMove.sceneId
          || (!canManageParty() && isPartyLocked())) return null;
        for (const entry of lastMove.motion) {
          const token = api.tokens.get(entry.tokenId);
          if (!token || token.locked || token.placement !== 'map' || !samePoint(token, entry.to)
            || tokenElevationMeters(token) !== Number(entry.to.elevationMeters || 0)) return null;
        }
        const { sceneId, tokenId, tokenIds, moveId } = lastMove;
        return { sceneId, tokenId, tokenIds: [...tokenIds], moveId };
      }
      function recordMove(result) {
        const receipt = result?.results?.find(item => item.action === 'token.movePath' && item.moveId);
        if (!receipt && !lastMove) return;
        lastMove = receipt ? { ...clone(receipt), turn: currentTurn() } : null;
        api.emit?.('movement:history-change', { available: Boolean(getUndoMove()) });
      }
      async function setPartyLocked(locked) {
        if (!canManageParty() || typeof locked !== 'boolean') throw new Error('只有 GM 可以设置队伍移动锁');
        const sceneId = activeScene()?.id;
        if (!sceneId || api.world.isSceneTransitionPending?.()) throw new Error('当前场景无法设置移动锁');
        const result = await api.world.performOperations([{ type: 'scene.settings.patch',
          payload: { sceneId, patch: { partyMovementLocked: locked } } }], { source: 'movement:lock', kind: 'scene' });
        refreshLock();
        return result;
      }
      async function undoLastMove() {
        const receipt = getUndoMove();
        if (!receipt) throw new Error('当前没有可撤销的移动');
        const { sceneId, tokenId, moveId } = receipt;
        for (const id of receipt.tokenIds) {
          const access = inspectMovementAccess(id, api.tokens.get(id));
          if (!access.valid) throw movementError(access);
        }
        undoPending = true;
        try {
          const result = await api.world.performOperations([{ type: 'token.undoMove', payload: { sceneId, tokenId, moveId } }],
            { source: 'movement:undo', kind: 'token' });
          invalidateNavigation();
          if (lastMove?.moveId === moveId) lastMove = null;
          return result;
        } catch (error) {
          if (error.code === 'movement_undo_stale' && lastMove?.moveId === moveId) lastMove = null;
          throw error;
        } finally {
          undoPending = false;
          api.emit?.('movement:history-change', { available: Boolean(getUndoMove()) });
        }
      }

      const getPreferredMode = tokenId => preferredModes.get(String(tokenId))
        || api.tokens.get(tokenId)?.movement?.mode || 'walk';
      const setPreferredMode = (tokenId, mode) => {
        const value = ['walk', 'swim', 'waterWalk', 'fly'].includes(String(mode)) ? String(mode) : 'walk';
        preferredModes.set(String(tokenId), value);
        api.emit?.('movement:mode-change', { tokenId: String(tokenId), mode: value });
        return value;
      };

      function navigation(token, movementMode = null) {
        const state = api.getState?.() || {};
        const scene = api.world.getActiveScene?.() || null;
        const context = moverContext(api, token, movementMode);
        const revision = JSON.stringify({
          sceneId: scene?.id || null, fields:scene?.fields,
          sceneEvents: scene?.sceneEvents || state.sceneEvents || [],
          featureStates: scene?.featureStates || state.preferences?.featureStates || {},
          occlusionShapes: scene?.occlusionShapes || [],
          context,
        });
        if (!navigationGrid || navigationRevision !== revision) {
          const started = api.diagnostics?.enabled ? performance.now() : null;
          navigationGrid = createNavigationGrid(
            api.mapPackage,
            deriveSceneState(scene?.sceneEvents || state.sceneEvents || []),
            staticBase,
            { appState: state, fields:scene?.fields, moverContext: context, occlusionShapes: scene?.occlusionShapes },
          );
          navigationRevision = revision;
          if (started !== null) api.diagnostics.record('navigation.prepare', performance.now() - started);
        } else api.diagnostics?.record('navigation.cacheHit', 1);
        return navigationGrid;
      }

      function inspectTokenPlacement(tokenId, value, options = {}) {
        const point = finitePoint(value);
        if (!point) return movementFailure('invalid_destination', 'Token 放置位置无效');
        const current = tokenId ? api.tokens.get(tokenId) : null;
        const token = current || {
          id: tokenId || 'placement', actorId: null,
          floorId: options.floorId || value.floorId || api.floors?.getActiveFloorId?.(),
          diameterMeters: options.diameterMeters, elevationMeters: options.elevationMeters,
        };
        const inspected = inspectDirectNavigationPath(navigation(token), point, point, {
          diameterMeters: tokenDiameterMeters(token), allowBlockedStartEscape: false,
        });
        if (inspected.valid) return { valid: true, code: 'ok' };
        const outside = inspected.reason === 'outside-map';
        return movementFailure(outside ? 'placement_outside_map' : 'placement_blocked',
          outside ? 'Token 放置位置超出地图范围' : 'Token 放置位置与不可通行区域重叠');
      }

      function invalidateNavigation() {
        navigationGrid = null;
        navigationRevision = null;
      }

      function emitMoved(token, { from = null, to = null, arrival = null, reason = 'token.move' } = {}) {
        api.emit?.('token:move', {
          id: token.id,
          tokenId: token.id,
          actorId: token.actorId,
          token: clone(token),
          from: clone(from),
          to: clone(to),
          arrival: clone(arrival),
          reason,
        });
      }

      function emitCancelled(tokenId, error) {
        api.emit?.('token:move-cancelled', {
          id: tokenId,
          tokenId,
          code: error?.code || 'movement_failed',
          reason: error?.message || String(error || 'movement cancelled'),
        });
      }

      function inspectMovementAccess(tokenId, destination, { from = null } = {}) {
        if (api.world.isSceneTransitionPending?.()) return movementFailure('scene_transition_pending', '场景正在切换或重置，请稍后操作');
        const token = api.tokens.get(tokenId);
        const start = finitePoint(from) || tokenMapPoint(token);
        const to = finitePoint(destination);
        if (!token) return movementFailure('token_not_found', '找不到要移动的 Token');
        if (token.locked === true) return movementFailure('token_locked', 'Token 已锁定');
        if (!start) return movementFailure('token_not_on_map', 'Token 当前不在地图上');
        if (!to) return movementFailure('invalid_destination', '移动终点无效');

        if (!canManageParty()) {
          if (isPartyLocked()) return movementFailure('party_movement_locked', 'GM 已锁定队伍移动');
          if (api.permissions?.can
            ? !api.permissions.can('token.control', { token, tokenId: token.id })
            : api.multiplayer?.canControlToken?.(token.id) === false) {
            return movementFailure('movement_permission_denied', '当前身份没有该 Token 的移动权限');
          }
          const activeTokenId = activeCombatTokenId(api);
          if (activeTokenId && activeTokenId !== String(token.id)) {
            return movementFailure('combat_turn_locked', '战斗中只能移动当前回合的 Token', { activeTokenId });
          }
        }

        const capability = movementCapability(api, token);
        if (capability.canMove === false) {
          return movementFailure('status_movement_forbidden', capability.reasons?.[0] || '当前状态禁止 Token 移动');
        }
        return { valid: true, token, from: start, destination: to };
      }

      function inspectTokenMove(tokenId, destination, options = {}) {
        const access = inspectMovementAccess(tokenId, destination, options);
        if (!access.valid) return access;
        const state = api.getState?.() || {};
        const validated = authoritativeValidate({
          state,
          world: api.world.get(),
          scene: api.world.getActiveScene(),
          token: access.token,
          origin: { ...access.from, elevationMeters: tokenElevationMeters(access.token) },
          waypoints: [{
            ...access.destination,
            elevationMeters: access.destination.elevationMeters ?? tokenElevationMeters(access.token),
          }],
          ruleset: api.ruleset,
          movementMode: options.movementMode || getPreferredMode(tokenId),
          verticalAction: options.verticalAction,
          status: movementStatusContext(api, access.token),
        });
        return validated.valid
          ? clone({ code: 'ok', ...validated })
          : movementFailure(validated.code || 'path_blocked', validated.reason || '路径不可通行', validated);
      }

      async function validateTokenMove(tokenId, destination, options = {}) {
        const access = inspectMovementAccess(tokenId, destination, options);
        if (!access.valid) return access;
        const inspected = inspectTokenMove(tokenId, destination, options);
        if (!inspected.valid) return inspected;
        return clone({
          valid: true,
          code: 'ok',
          points: [access.from, access.destination],
          destination: access.destination,
          distance: inspected.costMeters,
          ...inspected,
        });
      }

      async function planTokenMove(tokenId, destination, arrival = null, options = {}) {
        const context = movementContext();
        const movementMode = options.movementMode || getPreferredMode(tokenId);
        const result = await validateTokenMove(tokenId, destination, { ...options, movementMode });
        if (!result.valid || !currentContext(context)) {
          pendingPlan = null;
          return null;
        }
        const token = api.tokens.get(tokenId);
        const from = tokenMapPoint(token);
        const to = finitePoint(destination);
        pendingPlan = {
          context,
          tokenId: token.id,
          actorId: token.actorId,
          from,
          destination: clone(result.destination || to),
          route: clone(result),
          arrival: clone(arrival),
          movementMode,
          verticalAction: options.verticalAction || null,
        };
        return clone({ ...result, arrival });
      }

      async function executePlan(plan) {
        requireContext(plan.context);
        const current = api.tokens.get(plan.tokenId);
        const from = tokenMapPoint(current);
        const route = await validateTokenMove(plan.tokenId, plan.destination, {
          movementMode: plan.movementMode, verticalAction: plan.verticalAction,
        });
        requireContext(plan.context);
        if (!route.valid) throw movementError(route);

        const world = api.world.get();
        let reason = 'token.move';
        let anchorPoint = route.destination || plan.destination;
        if (plan.arrival?.type === 'feature') {
          const featureId = String(plan.arrival.featureId || '');
          const feature = featureById(api.mapPackage, featureId);
          if (!feature) throw new Error(`Feature 不存在：${featureId}`);
          const action = api.interaction?.actionsForFeature?.(featureId, { tokenId: current.id })
            ?.find?.(entry => entry.id === 'enter');
          if (action?.enabled === false) throw new Error(action.reason || '当前无法进入 Feature');
          anchorPoint = featurePoint(feature) || anchorPoint;
          reason = `feature.enter:${featureId}`;
        }

        if (operationPort()) {
          const payload = { sceneId: world.activeSceneId, tokenId: current.id };
          const result = await api.world.performOperations([plan.arrival?.type === 'feature'
            ? { type: 'token.move', payload: { ...payload, placement: 'feature', featureId: plan.arrival.featureId } }
            : { type: 'token.movePath', payload: { ...payload, tokenIds: [current.id],
              expectedOrigins: { [current.id]: from }, waypoints: [anchorPoint], method: 'drag',
              movementMode: plan.movementMode, verticalAction: plan.verticalAction } }],
          { source: reason.startsWith('feature.') ? 'feature:enter' : 'movement:token', kind: 'token' });
          recordMove(result);
        } else {
          const next = legacyWrites.move(world, current.id, {
            position: route.destination || plan.destination, anchor: anchorPoint,
            featureId: plan.arrival?.type === 'feature' ? String(plan.arrival.featureId) : null,
            mutations: plan.arrival?.statusMutations,
            statusSource: { type: 'feature', featureId: plan.arrival?.featureId || null, action: plan.arrival?.featureAction || 'enter' },
          });
          await api.world.commit(next, {
            source: reason.startsWith('feature.') ? 'feature:enter' : 'movement:token', reason, render: true,
          });
        }
        invalidateNavigation();
        const committed = api.tokens.get(current.id);
        emitMoved(committed, { from, to: anchorPoint, arrival: plan.arrival, reason });
        return committed;
      }

      function commitTokenMove() {
        if (!pendingPlan) return false;
        const plan = pendingPlan;
        pendingPlan = null;
        void executePlan(plan).catch(error => emitCancelled(plan.tokenId, error));
        return true;
      }

      async function moveTokenTo(tokenId, destination, arrival = null, options = {}) {
        const context = movementContext();
        const movementMode = options.movementMode || getPreferredMode(tokenId);
        const result = await validateTokenMove(tokenId, destination, { ...options, movementMode });
        if (!result.valid) return result;
        if (!currentContext(context)) return movementFailure('scene_content_conflict', '当前场景已切换或重置，请重新规划移动');
        const token = api.tokens.get(tokenId);
        try {
          await executePlan({
            context,
            tokenId: token.id,
            actorId: token.actorId,
            from: tokenMapPoint(token),
            destination: clone(result.destination || destination),
            route: clone(result),
            arrival: clone(arrival),
            movementMode,
            verticalAction: options.verticalAction || null,
          });
          return clone({ ...result, committed: true });
        } catch (error) {
          emitCancelled(tokenId, error);
          return movementFailure(error?.code || 'movement_failed', error?.message || 'Token 移动失败');
        }
      }

      function groupMemberPath(origin, leaderStart, leaderPoints) {
        return leaderPoints.map(point => ({
          x: origin.x + point.x - leaderStart.x,
          y: origin.y + point.y - leaderStart.y,
        }));
      }

      async function validateGroupPlan(plan) {
        requireContext(plan.context);
        for (const member of plan.members) {
          const token = api.tokens.get(member.tokenId);
          const current = tokenMapPoint(token);
          if (!token || !current || !samePoint(current, member.origin)) throw new Error('群组位置已变化，请重新规划移动');
          const points = groupMemberPath(member.origin, plan.leaderStart, plan.leaderPoints);
          const access = inspectMovementAccess(member.tokenId, points[1] || points[0], { from: current });
          if (!access.valid) throw movementError(access);
          // A stair or a fall changes the active collision field for the rest
          // of a route. Validate all waypoints together when authority is live.
          if (api.movementFast?.inspectTokenPath) {
            const inspection = api.movementFast.inspectTokenPath(member.tokenId, points.slice(1),
              { from: current, movementMode: getPreferredMode(plan.leaderId) });
            if (!inspection.valid) throw movementError(inspection);
            continue;
          }
          for (let index = 0; index < points.length - 1; index += 1) {
            if (!await findDirectNavigationPath(navigation(token, getPreferredMode(token.id)), points[index], points[index + 1])) {
              throw new Error(`Token ${member.tokenId} 的第 ${index + 1} 段路径已不可通行`);
            }
            requireContext(plan.context);
          }
        }
      }

      async function planTokenGroupMove(tokenIds, leaderId, rawPoints) {
        const context = movementContext();
        pendingGroupPlan = null;
        const ids = [...new Set(array(tokenIds).map(String).filter(Boolean))];
        if (ids.length < 2 || ids.length > 64 || !ids.includes(String(leaderId))) return null;
        const leader = api.tokens.get(leaderId);
        const leaderStart = tokenMapPoint(leader);
        if (!leaderStart) return null;
        let leaderPoints = array(rawPoints).map(finitePoint).filter(Boolean);
        if (!leaderPoints.length) return null;
        if (!samePoint(leaderPoints[0], leaderStart)) leaderPoints = [leaderStart, ...leaderPoints];
        if (leaderPoints.length < 2) return null;
        const members = ids.map(tokenId => {
          const token = api.tokens.get(tokenId);
          const origin = tokenMapPoint(token);
          return token && origin ? { tokenId: String(token.id), actorId: String(token.actorId), origin } : null;
        });
        if (members.some(member => !member)) return null;
        const plan = { context, leaderId: String(leaderId), leaderStart, leaderPoints, members };
        try {
          await validateGroupPlan(plan);
        } catch {
          return null;
        }
        pendingGroupPlan = clone(plan);
        return { valid: true, tokenIds: ids, destination: clone(leaderPoints.at(-1)) };
      }

      async function executeGroupPlan(plan) {
        await validateGroupPlan(plan);
        let world = api.world.get();
        const moves = [];
        for (const member of plan.members) {
          const points = groupMemberPath(member.origin, plan.leaderStart, plan.leaderPoints);
          const target = points.at(-1);
          moves.push({ ...member, points, target });
          api.renderer?.prepareTokenVisualRoute?.(member.tokenId, points.slice(1));
          if (!operationPort()) {
            world = legacyWrites.groupMember(world, member.tokenId, target);
          }
        }
        try {
          if (operationPort()) {
            const result = await api.world.performOperations([{ type: 'token.movePath', payload: {
              sceneId: world.activeSceneId, tokenId: plan.leaderId, tokenIds: plan.members.map(member => member.tokenId),
              expectedOrigins: Object.fromEntries(plan.members.map(member => [member.tokenId, member.origin])),
              waypoints: plan.leaderPoints.slice(1), method: 'drag', movementMode: getPreferredMode(plan.leaderId),
            } }], { source: 'movement:group', kind: 'token' });
            recordMove(result);
          } else await api.world.commit(world, { source: 'movement:group', reason: 'token.group-move', render: true });
        } catch (error) {
          moves.forEach(move => api.renderer?.prepareTokenVisualRoute?.(move.tokenId, []));
          throw error;
        }
        invalidateNavigation();
        for (const move of moves) {
          const committed = api.tokens.get(move.tokenId);
          emitMoved(committed, { from: move.origin, to: move.target, reason: 'token.group-move' });
        }
        api.emit?.('token:group-move', { leaderId: plan.leaderId, tokenIds: moves.map(move => move.tokenId) });
        return moves.map(move => api.tokens.get(move.tokenId));
      }

      function commitTokenGroupMove() {
        if (!pendingGroupPlan) return false;
        const plan = pendingGroupPlan;
        pendingGroupPlan = null;
        void executeGroupPlan(plan).catch(error => {
          api.emit?.('token:group-move-cancelled', {
            leaderId: plan.leaderId,
            tokenIds: plan.members.map(member => member.tokenId),
            reason: error?.message || String(error || 'group movement cancelled'),
          });
        });
        return true;
      }

      async function exitFeature(tokenId, options = {}) {
        if (!canManageParty() && isPartyLocked()) return false;
        const token = api.tokens.get(tokenId);
        if (!token || token.placement !== 'feature' || !token.featureId) return false;
        const capability = movementCapability(api, token);
        if (capability.canMove === false || capability.canInteract === false) return false;
        const feature = featureById(api.mapPackage, token.featureId);
        if (!feature) return false;
        const target = Array.isArray(feature.entrance)
          ? { x: Number(feature.entrance[0]), y: Number(feature.entrance[1]) }
          : featurePoint(feature);
        if (!target) return false;
        const safe = nearestWalkablePoint(navigation(token), target, 120);
        if (!safe) return false;

        try {
          if (operationPort()) {
            await api.world.performOperations([{ type: 'token.move', payload: {
              sceneId: api.world.get().activeSceneId, tokenId: token.id, placement: 'map', x: safe.x, y: safe.y,
            } }], { source: 'feature:exit', kind: 'token' });
          } else {
            const world = legacyWrites.move(api.world.get(), token.id, {
              position: safe, anchor: safe, mutations: options.statusMutations,
              statusSource: options.source || { type: 'feature', featureId: feature.id, action: 'exit' },
            });
            await api.world.commit(world, { source: 'feature:exit', reason: `feature.exit:${feature.id}`, render: true });
          }
        } catch (error) {
          emitCancelled(token.id, error);
          return false;
        }
        invalidateNavigation();
        const committed = api.tokens.get(token.id);
        emitMoved(committed, {
          from: { placement: 'feature', featureId: feature.id },
          to: safe,
          reason: `feature.exit:${feature.id}`,
        });
        api.emit?.('token:exit-feature', { id: token.id, tokenId: token.id, featureId: feature.id, token: clone(committed) });
        return true;
      }

      api.inspectTokenPlacement = inspectTokenPlacement;
      api.movement = Object.freeze({
        canonicalSceneTokens: true,
        isPartyLocked, setPartyLocked, getUndoMove, undoLastMove,
        inspectMovementAccess,
        validateTokenMove,
        planTokenMove,
        commitTokenMove,
        moveTokenTo,
        planTokenGroupMove,
        commitTokenGroupMove,
        getPreferredMode,
        setPreferredMode,
        inspectTokenMove,
        exitFeature,
        cancelPending() { movementGeneration++; pendingPlan = null; pendingGroupPlan = null; },
        invalidateNavigation,
        getPendingPlan() { return clone(pendingGroupPlan || pendingPlan); },
      });

      for (const eventName of ['scene:damage', 'scene:restore', 'scene:undo', 'state:import', 'status:change', 'token:size-change', 'elevation:token-change']) {
        api.on?.(eventName, invalidateNavigation);
      }
      for (const eventName of ['scene:switch-starting', 'scene:reset-starting', 'scene:activate', 'state:import', 'app:destroy']) {
        api.on?.(eventName, () => { api.movement.cancelPending(); invalidateNavigation(); recordMove(null); });
      }
      api.on?.('movement:committed', event => recordMove(event.detail));
      for (const name of ['state:patch', 'state:commit', 'state:import', 'scene:activate']) api.on?.(name, refreshLock);
      api.on?.('state:patch', () => { if (lastMove && !undoPending && !getUndoMove()) recordMove(null); });
      api.on?.('state:commit', () => {
        const next = movementContext().identity;
        if (next !== observedSceneIdentity) {
          observedSceneIdentity = next; api.movement.cancelPending(); invalidateNavigation();
        }
      });
      api.on?.('scene:content-change', event => {
        if (event.detail?.types?.includes('SceneEvent')) invalidateNavigation();
      });
      api.emit?.('movement:token-runtime-ready', { schemaVersion: 2, canonical: 'Scene.tokens[]' });
    },
  });
}
