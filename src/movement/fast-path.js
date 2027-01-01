import { knownRoute, explorationPrefix } from './distance.js';
import { FOG_CELL_SIZE_METERS } from '../vision/fog.js';
import { tokenElevationMeters } from '../elevation/model.js';
import { createMovementAuthority } from './authority.js';
import { normalizeMovementMode } from './model.js';
import { readRuntimeState } from '../engine/state-access.js';
import { assertWorldRuleset } from '../ruleset/context.js';

const clone = structuredClone;

function finitePoint(value) {
  const x = Number(value?.x);
  const y = Number(value?.y);
  const elevationMeters = Number(value?.elevationMeters);
  return Number.isFinite(x) && Number.isFinite(y)
    ? { x, y, ...(Number.isFinite(elevationMeters) ? { elevationMeters } : {}) }
    : null;
}

function tokenPoint(token) {
  return token?.placement === 'map' ? finitePoint(token) : null;
}

function failure(code, reason, details = {}) {
  const messages = {
    path_blocked: '路径被建筑或其他障碍阻挡',
    token_locked: '此 Token 已锁定，无法移动',
    party_movement_locked: 'GM 已锁定队伍移动',
    movement_budget_exceeded: '移动消耗超过本回合剩余额度',
    status_movement_forbidden: '当前状态禁止移动',
    entity_conflict: 'Token 位置已更新，请重新拖动',
    world_state_stale: '地图状态已更新，请重新拖动',
  };
  return Object.freeze({ ...clone(details), valid: false, code,
    reason: /[\u3400-\u9fff]/.test(reason || '') ? reason : messages[code] || '移动未能完成，请重试' });
}

export function createMovementFastPathSystem() {
  return Object.freeze({
    register(api) {
      if (!api.movement?.canonicalSceneTokens) throw new Error('Movement fast path requires canonical Movement Runtime');

      const authoritativeValidate = createMovementAuthority(() => api.mapPackage);
      const grids = new Map();
      let generation = 0;
      const readWorld = () => readRuntimeState(api)?.preferences?.worldV2 || api.world.get();
      const sceneIdentity = (world = readWorld()) => {
        const scene = world?.scenes?.find(item => String(item.id) === String(world.activeSceneId));
        return JSON.stringify([world?.id, world?.activeSceneId, scene?.mapPackage?.id, scene?.mapPackage?.version]);
      };
      let observedScene = sceneIdentity();
      const transitionFailure = () => failure('scene_content_conflict', '当前场景已切换或重置，请重新规划移动');
      const captureScene = () => {
        // Capture only scalar values from a single revision. Never retain the
        // live world across validation or a pending network acknowledgement.
        const world = readWorld();
        if (api.ruleset) assertWorldRuleset(world, api.ruleset);
        return { generation, identity: sceneIdentity(world), sceneId: String(world?.activeSceneId || '') };
      };
      const isCurrent = context => context.generation === generation && context.identity === sceneIdentity()
        && api.world?.isSceneTransitionPending?.() !== true;

      function routeIsKnown(tokenId, destinations) {
        if (api.multiplayer?.getCapabilities?.()?.role !== 'player') return true;
        const known = api.vision?.routeKnowledge?.();
        const token = api.tokens?.get?.(tokenId);
        const origin = tokenPoint(token);
        if (!origin || !known || api.floors?.onActiveFloor?.(token) === false) return false;
        const cell = FOG_CELL_SIZE_METERS / (api.mapPackage.metersPerUnit || 1);
        return knownRoute([origin, ...destinations], cell, known);
      }

      function inspectTokenPath(tokenId, destinations, options = {}) {
        if (!routeIsKnown(tokenId, destinations)) {
          return failure('movement_unknown', '未探索路线，无法预估', {unknown:true});
        }
        return validateForCommit(tokenId, destinations, options);
      }

      function validateForCommit(tokenId, destinations, options = {}) {
        if (api.world?.isSceneTransitionPending?.()) return transitionFailure();
        const destination = destinations.at(-1);
        if (!destination || destinations.length > 64) return failure('invalid_move_path', '移动路径必须包含 1-64 个节点');
        const access = api.movement.inspectMovementAccess?.(tokenId, destination, options);
        if (!access?.valid) return access || failure('movement_access_denied', '当前 Token 无法移动');
        const movementMode = normalizeMovementMode(options.movementMode,
          api.movement?.getPreferredMode?.(tokenId) || access.token.movement?.mode || 'walk');
        const state = readRuntimeState(api);
        const world = state.preferences?.worldV2 || api.world.get();
        const scene = world.scenes?.find(item => item.id === world.activeSceneId) || api.world?.getActiveScene?.();
        const authoritative = authoritativeValidate({
          state, world, scene, token: access.token, includeSegments: true, checkLanding: true,
          origin: { ...access.from, elevationMeters: access.from.elevationMeters ?? tokenElevationMeters(access.token) },
          waypoints: destinations.map(point => ({ ...point, elevationMeters: point.elevationMeters ?? tokenElevationMeters(access.token) })),
          ruleset: api.ruleset, movementMode, verticalAction: options.verticalAction,
        });
        if (authoritative.valid) return clone({ valid: true, code: 'ok', points: [access.from, ...destinations],
          distance: authoritative.costMeters, destination: authoritative.supportedRoute?.at(-1) || access.destination, ...authoritative });
        return failure(authoritative.code || 'path_blocked', authoritative.reason, authoritative);
      }

      async function validateTokenMove(tokenId, destination, options = {}) {
        return inspectTokenPath(tokenId, [destination], options);
      }

      async function moveTokenTo(tokenId, destination) {
        return moveTokenPath([tokenId], tokenId, [destination], { method: 'drag' });
      }

      async function moveTokenPath(rawTokenIds, leaderId, rawWaypoints, { method = 'drag', movementMode = null, verticalAction = null } = {}) {
        const context = captureScene();
        if (!isCurrent(context)) return transitionFailure();
        const tokenIds = [...new Set((Array.isArray(rawTokenIds) ? rawTokenIds : []).map(String).filter(Boolean))];
        const leader = api.tokens?.get?.(leaderId);
        movementMode ||= api.movement?.getPreferredMode?.(leaderId) || leader?.movement?.mode || 'walk';
        const leaderOrigin = tokenPoint(leader);
        let waypoints = (Array.isArray(rawWaypoints) ? rawWaypoints : []).map(finitePoint).filter(Boolean);
        if (!leader || !leaderOrigin || !tokenIds.length || tokenIds.length > 64 || !tokenIds.includes(String(leaderId))) {
          return failure('invalid_move_group', '移动目标无效');
        }
        if (!waypoints.length || waypoints.length > 64) return failure('invalid_move_path', '移动路径必须包含 1-64 个节点');
        let exploring = false;
        if (api.multiplayer?.getCapabilities?.()?.role === 'player') {
          const members = [];
          for (const id of tokenIds) {
            const t=api.tokens.get(id), at=tokenPoint(t);
            if (!at || !api.multiplayer.canControlToken?.(id) || api.floors?.onActiveFloor?.(t)===false)
              return failure('movement_access_denied','当前不能移动所选棋子');
            members.push({dx:at.x-leaderOrigin.x,dy:at.y-leaderOrigin.y});
          }
          const known=api.vision?.routeKnowledge?.();
          const plan=known && explorationPrefix(leaderOrigin,waypoints,members,
            FOG_CELL_SIZE_METERS/(api.mapPackage.metersPerUnit||1),known);
          if (!plan) return failure('movement_unknown','未探索路线，无法预估',{unknown:true});
          if (plan.unknown) {
            exploring=true;
            if (method==='drag' && !globalThis.confirm?.('路线经过未探索区域，无法预估。确认沿原路探索到共同可达的下一处停点？余程须重新确认。'))
              return failure('movement_cancelled','已取消探索');
            waypoints=plan.waypoints;
          }
        }
        const expectedOrigins = {};
        let distance = 0;
        let costMeters = 0;
        let longRoute=false;
        const steps=waypoints.map(()=>1);
        try {
          for (const tokenId of tokenIds) {
            const token = api.tokens.get(tokenId);
            const origin = tokenPoint(token);
            if (!token || !origin) return failure('token_not_on_map', `Token ${tokenId} 当前不在地图上`);
            const offset = {
              x: origin.x - leaderOrigin.x,
              y: origin.y - leaderOrigin.y,
              elevationMeters: (origin.elevationMeters || 0) - (leaderOrigin.elevationMeters || 0),
            };
            const route = waypoints.map(point => ({
              x: point.x + offset.x,
              y: point.y + offset.y,
              elevationMeters: (point.elevationMeters ?? leaderOrigin.elevationMeters ?? 0) + offset.elevationMeters,
            }));
            // Validate the whole path against one turn budget, including all bends.
            const known = routeIsKnown(tokenId, route);
            const validation = await validateForCommit(tokenId, route, { from: origin, movementMode, verticalAction });
            if (!known && !validation.valid) return failure('movement_unknown','未探索路线，无法预估',{unknown:true});
            if (!isCurrent(context)) return transitionFailure();
            if (!validation.valid) return validation;
            if (!(validation.speedMeters>0) || validation.costMeters>validation.speedMeters+1e-9) longRoute=true;
            if (validation.speedMeters>0 && api.mapPackage.gridSnap!=='cell' &&
                !validation.supportedRoute && !verticalAction) {
              validation.segments?.forEach((segment,i)=>{
                steps[i]=Math.max(steps[i],Math.ceil(segment.costMeters/validation.speedMeters-1e-9));
              });
            }
            if (tokenId === String(leaderId)) {
              distance = validation.segments.reduce((sum, segment) => sum + segment.distanceMeters, 0);
              costMeters = validation.costMeters;
            }
            expectedOrigins[tokenId] = token.floorId ? { ...origin, floorId: token.floorId } : origin;
          }
          // Both offline and LAN animation starts from committed document changes.
          // A render during prediction could otherwise enqueue the old canonical origin.
          if (!isCurrent(context)) return transitionFailure();
          const sceneId = context.sceneId;
          const dispatch = (route,origins,journey) => api.documents.dispatch({
            action: 'move',
            document: { type: 'Token', id: String(leaderId), parent: { type: 'Scene', id: sceneId } },
            intent: 'token.movePath',
            data: { tokenIds, waypoints:route, ...(journey && {journey}), method: method === 'keyboard' ? 'keyboard' : 'drag',
              movementMode: normalizeMovementMode(movementMode, leader.movement?.mode || 'walk'), verticalAction },
            precondition: { expectedOrigins:origins },
          });
          let result;
          const hosted=api.multiplayer?.getStatus?.()?.connected;
          if (hosted && longRoute && method==='drag' && !verticalAction &&
              readRuntimeState(api).preferences?.combatSystem?.combat?.state!=='active' &&
              typeof globalThis.confirm==='function') {
            if (steps.reduce((n,s)=>n+s,0)>64)
              return failure('invalid_move_path','长程分段超过 64 个节点，请缩短路线');
            if (!exploring && !globalThis.confirm('确认开始长程移动？途中遇阻或开战时全队停止。'))
              return failure('movement_cancelled','已取消长程移动');
            const id=String(api.multiplayer.getStatus().revision)+'-'+globalThis.crypto.randomUUID();
            let origins=expectedOrigins;
            const points=waypoints.flatMap((point,i)=>{
              const a=waypoints[i-1] || leaderOrigin;
              return Array.from({length:steps[i]},(_,j)=> j+1===steps[i]?point:{
                x:a.x+(point.x-a.x)*(j+1)/steps[i],y:a.y+(point.y-a.y)*(j+1)/steps[i]
              });
            });
            let totalCost=0,totalDistance=0;
            for(const [seq,p] of points.entries()){
              if (api.multiplayer?.getCapabilities?.()?.role==='player' &&
                  tokenIds.some(id=>!api.multiplayer.canControlToken?.(id)))
                return failure('movement_permission_changed','移动权限已变化，行程已停止。');
              if(!isCurrent(context) || !api.multiplayer.getStatus().connected ||
                 readRuntimeState(api).preferences?.combatSystem?.combat?.state==='active')return transitionFailure();
              result=await dispatch([p],origins,{id,seq,points});
              const receipt=result?.results?.find(r=>r.action==='token.movePath');
              if(!receipt?.motion?.length)break;
              const leaderMove=receipt.motion.find(m=>m.tokenId===leaderId);
              if(!leaderMove)break;
              totalCost+=leaderMove.costMeters;
              totalDistance+=Math.hypot(leaderMove.to.x-leaderMove.from.x,leaderMove.to.y-leaderMove.from.y)*(api.mapPackage.metersPerUnit||1);
              api.movement.invalidateNavigation?.();
              api.emit?.('movement:committed',{results:result.results});
              if(receipt.triggered || !receipt.moveId || leaderMove.to.x!==p.x || leaderMove.to.y!==p.y || seq===points.length-1){
                if(leaderMove.to.floorId)api.floors?.syncFromToken?.(api.tokens.get(leaderId));
                return {valid:true,committed:true,code:'ok',distance:totalDistance,costMeters:totalCost,destination:leaderMove.to,result};
              }
              origins=Object.fromEntries(receipt.motion.map(m=>[m.tokenId,m.to]));
              await new Promise(done=>setTimeout(done,0));
            }
            return failure('movement_receipt_missing','未收到完整移动回执，已停止后续路段');
          } else result=await dispatch(waypoints,expectedOrigins);
          api.movement.invalidateNavigation?.();
          if (isCurrent(context)) api.emit?.('movement:committed', { results: result?.results || [] });
          const motion=result?.results?.find(r=>r.action==='token.movePath')?.motion?.find(m=>m.tokenId===leaderId);
          const final=motion?.to;
          if(Number.isFinite(motion?.costMeters))costMeters=motion.costMeters;
          if(motion?.waypoints?.length){
            let p=motion.from;
            distance=0;
            for(const q of motion.waypoints){
              distance+=Math.hypot((q.x-p.x)*api.mapPackage.metersPerUnit,(q.y-p.y)*api.mapPackage.metersPerUnit,
                (q.elevationMeters||0)-(p.elevationMeters||0));
              p=q;
            }
          }
          if (final?.floorId) api.floors?.syncFromToken?.(api.tokens.get(leaderId));
          return { valid: true, code: 'ok', committed: true, distance, costMeters, destination: final || waypoints.at(-1), result };
        } catch (error) {
          api.emit?.('token:move-cancelled', {
            id: String(leaderId), tokenId: String(leaderId), tokenIds,
            code: error?.code || 'movement_failed', reason: error?.message || String(error || 'movement cancelled'),
          });
          return failure(error?.code || 'movement_failed', error?.message || 'Token 移动失败');
        }
      }

      function inspectTokenMove(tokenId, destination, options = {}) {
        return inspectTokenPath(tokenId, [destination], options);
      }

      api.movementFast = Object.freeze({
        inspectTokenPath,
        validateTokenMove,
        inspectTokenMove,
        moveTokenTo,
        moveTokenPath,
        clearNavigationCache() { grids.clear(); },
        getNavigationCacheSize() { return grids.size; },
      });

      for (const eventName of ['scene:damage', 'scene:restore', 'scene:undo', 'state:import']) {
        api.on?.(eventName, () => grids.clear());
      }
      for (const eventName of ['scene:switch-starting', 'scene:reset-starting', 'scene:activate', 'state:import', 'app:destroy']) {
        api.on?.(eventName, () => { generation++; grids.clear(); });
      }
      api.on?.('state:commit', () => {
        const next = sceneIdentity();
        if (next !== observedScene) { generation++; grids.clear(); observedScene = next; }
      });
      api.on?.('scene:content-change', event => {
        if (event.detail?.types?.includes('SceneEvent')) grids.clear();
      });
    },
  });
}
