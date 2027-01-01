import { floorPassage, passageLabels } from './floor-passage.js';
import { createNavigationBase, createNavigationGrid, createRouteGrid, inspectDirectNavigationPath, nearestWalkablePoint } from '../engine/navigation.js';
import { deriveSceneState } from '../engine/state.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { calibratedGrid, gridCenter, gridFootprintFits } from '../engine/tactical-grid.js';
import { activeFields, contactArea, routeContacts, fieldTimings } from '../scene/field-space.js';
import { fieldCost } from './field-cost.js';
import { walkingRoute } from './support-route.js';
import { terrainElevationAt, tokenDiameterMeters, tokenElevationMeters } from '../elevation/model.js';
import { resolvePitMove } from './pit.js';
import { movementAllowance, movementSpeedMeters } from '../combat/action-budget.js';
import { resolveTokenActor } from '../token/actor.js';
import { resolveStatuses, getStatusDefinitions } from '../status/model.js';
import { getFeatureState } from '../interaction/feature-state.js';
import { evaluateFeatureStatusRule, featureStatusMutations } from '../interaction/status-rules.js';
import {
  movementCapabilityFailure,
  movementTerrainCostMeters,
  movementTurnKey,
  nextMovementState,
  normalizeMovementBudget,
  normalizeMovementMode,
  spatialDistanceMeters,
} from './model.js';

const failure = (code, reason = code, detail = {}) => ({ valid: false, code, reason, ...detail });
const point = value => value && Number.isFinite(value.x) && Number.isFinite(value.y) ? { x: value.x, y: value.y } : null;
const spatialPoint = (value, fallbackElevation = 0) => {
  const base = point(value);
  if (!base) return null;
  const elevation = value?.elevationMeters === undefined ? Number(fallbackElevation) : Number(value.elevationMeters);
  return Number.isFinite(elevation) ? { ...base, elevationMeters: elevation } : null;
};
const featurePoint = feature => Array.isArray(feature?.entrance) ? point({ x: feature.entrance[0], y: feature.entrance[1] }) : null;

function statusForActor(world, token, actor, ruleset) {
  return resolveStatuses({
    schemaVersion: 4, actors: [actor], tokens: [token], statusDefinitions: world.statusDefinitions || [],
  }, { actorId: token.actorId, tokenId: token.id, ruleset });
}

export function resolveMovementStatus(world, scene, token, ruleset) {
  const resolved = resolveTokenActor({ ...world, activeSceneId: scene.id, scenes: [scene] }, token.id, { ruleset });
  return statusForActor(world, token, resolved.actor, ruleset);
}

/** Shared offline/LAN validator; only the host provides MapPackage and Ruleset data. */
export function createMovementAuthority(resolveMapPackage, { prepareActorInputs = null } = {}) {
  const bases = new WeakMap();
  const navigationCaches = new WeakMap();
  return ({ state, world = state?.preferences?.worldV2, scene, token, origin, waypoints = [], destination = null,
    operationType = 'token.movePath', ruleset, capabilities = null, status = null,
    movementMode = null, verticalAction = null, passageId = null, isCanonicalData = null, canonicalMovementRuleset = null,
    includeSegments = false, checkLanding = false } = {}) => {
    const reposition = operationType === 'token.reposition';
    if (!reposition && token?.locked === true) return failure('token_locked');
    const actorWorld = { ...world, activeSceneId: scene.id, scenes: [scene] };
    let resolvedActor = null;
    let actorResolved = false;
    const preparedInputs = !status && !capabilities
      ? prepareActorInputs?.({ world, scene, token, ruleset, isCanonicalData, canonicalMovementRuleset }) : null;
    if (!status && !capabilities) {
      resolvedActor = preparedInputs?.actor || resolveTokenActor(actorWorld, token.id, { ruleset }).actor;
      actorResolved = true;
    }
    const snapshot = status || (capabilities ? { capabilities } : preparedInputs?.status || statusForActor(world, token, resolvedActor, ruleset));
    const effective = snapshot.capabilities || {};
    if (!reposition && effective.canMove === false) return failure('status_movement_forbidden', effective.reasons?.[0]);
    const mapPackage = resolveMapPackage(scene);
    if (!actorResolved) {
      try { resolvedActor = resolveTokenActor(actorWorld, token.id, { ruleset })?.actor || null; }
      catch { resolvedActor = null; }
    }
    const requestedMode = normalizeMovementMode(movementMode, token?.movement?.mode || 'walk');
    const movement = ruleset?.movement?.describe?.(resolvedActor, { token, scene, world, status: snapshot, movementMode:requestedMode }) || {};
    const capabilityFailure = reposition ? null : movementCapabilityFailure(movement, requestedMode, verticalAction);
    if (capabilityFailure) return failure(capabilityFailure);
    // A validated breach connects two floors, not a walkable path across the hole.
    if (operationType === 'token.slabDrop') return { valid: true };
    const transition = destination && (destination.placement === 'feature' || token.placement === 'feature');
    if (!mapPackage) return failure('movement_map_unavailable');
    if (!bases.has(mapPackage)) bases.set(mapPackage, createNavigationBase(mapPackage));
    const geometryKey = JSON.stringify([scene.id, scene.sceneEvents || [], scene.featureStates || {}, scene.occlusionShapes || [],scene.fields]);
    let cache = navigationCaches.get(mapPackage);
    if (!cache || cache.geometryKey !== geometryKey) {
      // Lazy chunks must never read the caller's old, subsequently mutated scene
      // when a different request has the same geometry as the original one.
      const geometry = structuredClone({ sceneEvents: scene.sceneEvents || [], preferences: {
        fields: scene.fields, featureStates: scene.featureStates || {}, occlusionShapes: scene.occlusionShapes || [],
      } });
      cache = { geometryKey, geometry, grids: new Map(), derived: deriveSceneState(geometry.sceneEvents) };
      if (scene.fields?.length) cache.fields = activeFields(geometry.preferences.fields, cache.derived, mapPackage);
      navigationCaches.set(mapPackage, cache);
    }
    const derived = cache.derived;
    const resolveSupport = operationType !== 'window.traverse' && !reposition && !transition && requestedMode === 'walk' && !verticalAction &&
      !token.flying && !token.levitating && (mapPackage.floors?.length > 1 || derived.structuralCuts?.some(c => c.tier === 'L0')) === true;
    const appState = { ...state, sceneEvents: scene.sceneEvents || [], preferences: { ...state?.preferences,
      worldV2: { ...world, activeSceneId: scene.id, scenes: [scene] }, featureStates: scene.featureStates || {}, occlusionShapes: scene.occlusionShapes || [] } };
    const baseMoverContext = {
      tokenId: token.id, elevationMeters: tokenElevationMeters(token), diameterMeters: tokenDiameterMeters(token),
      floorId: resolveTokenFloorId(token, mapPackage), resolveSupport,
      statusVersion: snapshot.statusVersion || '', collisionBypassGroups: effective.collisionBypassGroups || [],
      movementMode: requestedMode,
    };
    const navigationFor = moverContext => {
      if (moverContext.elevationAtPoint) return createNavigationGrid(mapPackage, derived, bases.get(mapPackage), { appState, moverContext });
      // Only derived collision geometry is shared. Token permissions and status
      // are checked above, and their effective bypass groups enter this key.
      const key = JSON.stringify([moverContext.floorId, moverContext.elevationMeters, moverContext.diameterMeters,
        moverContext.movementMode, moverContext.resolveSupport, [...new Set(moverContext.collisionBypassGroups)].sort()]);
      let navigation = cache.grids.get(key);
      if (!navigation || navigation.loadedChunkCount > 128) {
        navigation = createRouteGrid(bases.get(mapPackage), derived, cache.geometry,
          { ...moverContext, tokenId: null, statusVersion: '' });
        cache.grids.set(key, navigation);
        if (cache.grids.size > 4) cache.grids.delete(cache.grids.keys().next().value);
      }
      return navigation;
    };
    const navigation = navigationFor(baseMoverContext);
    let from = spatialPoint(origin, tokenElevationMeters(token));
    let route = waypoints.map(value => spatialPoint(value, from?.elevationMeters ?? tokenElevationMeters(token)));
    let anchorPoint = null;
    let statusOperations = [];
    if (reposition) {
      if (destination?.placement !== 'map') return failure('invalid_destination');
      from = spatialPoint(destination, tokenElevationMeters(token)); route = [from];
    } else if (transition) {
      if (String(scene.id) !== String(world.activeSceneId)) return failure('scene_not_active');
      const entering = destination.placement === 'feature';
      if (entering && token.placement !== 'map') return failure('token_not_on_map');
      const featureId = entering ? destination.featureId : token.featureId;
      const feature = mapPackage.features?.find(item => String(item.id) === String(featureId));
      const action = entering ? 'enter' : 'exit';
      if (!feature || (feature.capabilities?.actions?.[action] ?? feature.capabilities?.enterable ?? feature.enterable) !== true) {
        return failure('feature_transition_forbidden');
      }
      const access = evaluateFeatureStatusRule({ feature, action, tokenId: token.id, resolveStatus: () => snapshot });
      if (!access.ok) return failure('feature_status_forbidden', access.reason);
      const entrance = featurePoint(feature);
      if (!entrance) return failure('feature_entrance_missing');
      statusOperations = featureStatusMutations({ feature, action, tokenId: token.id,
        state: { preferences: { entitySystem: { tokens: [token] } } },
        definitions: getStatusDefinitions({ statusDefinitions: world.statusDefinitions || [] }),
      }).map(({ type, ...payload }) => ({ type, payload: {
        ...payload,
        source: { type: 'feature', featureId: String(feature.id), action },
        ...(payload.scope === 'actor' && token.actorLink === false ? { scope: 'syntheticActor', targetId: token.id } : {}),
      } }));
      if (entering) {
        const featureState = getFeatureState(appState, feature, derived);
        if (featureState.destroyed) return failure('feature_destroyed');
        const openable = feature.capabilities?.actions?.open ?? feature.capabilities?.openable ?? feature.openable;
        if (openable && !featureState.open) return failure('feature_closed');
        route = [spatialPoint(entrance, tokenElevationMeters(token))];
        anchorPoint = Array.isArray(feature.center) ? point({ x: feature.center[0], y: feature.center[1] }) : entrance;
      } else {
        // Exit has one authoritative safe endpoint, not a caller-chosen teleport.
        const safe = nearestWalkablePoint(navigation, entrance, 120);
        if (!safe) return failure('feature_exit_blocked');
        const target = point(destination);
        if (!target || Math.hypot(target.x - safe.x, target.y - safe.y) > 1e-6) return failure('feature_exit_destination_invalid');
        from = spatialPoint(safe, tokenElevationMeters(token)); route = [from]; anchorPoint = point(safe);
      }
    } else if (destination) {
      if (token.placement !== 'map' || destination.placement !== 'map') return failure('token_not_on_map');
      route = [spatialPoint(destination, tokenElevationMeters(token))];
    }
    if (!from || !route.length || route.some(value => !point(value))) return failure('invalid_destination');
    const initialElevation = tokenElevationMeters(token);
    const finalElevation = route.at(-1).elevationMeters;
    const changesElevation = route.some(p => Math.abs(p.elevationMeters - initialElevation) > 1e-9);
    const pitAction = verticalAction === 'pit-jump' || verticalAction === 'pit-climb';
    let link;
    if (passageLabels.has(verticalAction) || passageId!=null) {
      const passage=mapPackage.portals?.find(s=>s.id===passageId);
      link=passage && operationType==='token.move' && requestedMode==='walk' && !transition &&
        floorPassage(token,mapPackage,scene,derived,passage);
      if (!link?.landing || link.action!==verticalAction || !destination || link.landing.x!==destination.x ||
          link.landing.y!==destination.y || link.landing.elevationMeters!==finalElevation)
        return failure('invalid_passage_destination',link?.reason || '通道、方向或落点已变化，请从入口邻格重新选择。');
    } else if (pitAction) {
      let blocked;
      const expected = operationType === 'token.move' && !transition && requestedMode === 'walk'
        && resolvePitMove(token, mapPackage, derived, (_,reason)=>{ blocked=reason; },scene);
      if (blocked) return failure('path_blocked',blocked);
      if (!expected || expected.verticalAction !== verticalAction || !destination
        || expected.x !== destination.x || expected.y !== destination.y || expected.elevationMeters !== finalElevation) {
        return failure('invalid_pit_destination', '深坑或棋子位置已变化，请重新选择落点');
      }
    } else if (route.some(p => p.elevationMeters < 0 && (p.elevationMeters !== initialElevation ||
      terrainElevationAt(p, mapPackage, derived) !== p.elevationMeters &&
      !(resolveSupport && mapPackage.floors?.some(f => f.id === baseMoverContext.floorId &&
        f.kind === 'basement' && f.baseElevationMeters === initialElevation))))) {
      return failure('invalid_destination');
    }
    if (!reposition && !link && !pitAction && changesElevation && movement.fly !== true) return failure('movement_flight_forbidden');
    if (!reposition && !link && !pitAction && changesElevation && requestedMode !== 'fly' && verticalAction !== 'landing') {
      return failure('movement_vertical_mode_required');
    }
    if (!reposition && verticalAction === 'takeoff' && !(initialElevation === 0 && finalElevation > 0)) {
      return failure('movement_takeoff_invalid');
    }
    if (!reposition && verticalAction === 'landing' && finalElevation !== 0) return failure('movement_landing_invalid');
    let costMeters = 0, traveledMeters = 0;
    const speedMeters = movementSpeedMeters(resolvedActor, movement);
    const voluntary = !reposition && operationType !== 'token.undoMove' && operationType !== 'token.forcedMove';
    const allowance = movementAllowance(state, {
      token, scene, ruleset, speedMeters, effects: snapshot.statuses,
      walking: requestedMode === 'walk' && !verticalAction && !changesElevation && !transition,
    });
    let budgetMeters = voluntary
      ? allowance?.budgetMeters ?? normalizeMovementBudget(scene.settings?.movementBudgetMetersPerTurn) : null;
    if(voluntary){
      const inCombat=state?.preferences?.combatSystem?.combat?.state==='active';
      if(!inCombat){
        const mode=scene.settings?.explorationMode??(budgetMeters==null?'free':'limited');
        if(mode==='free')budgetMeters=null;
        else if(mode!=='limited'||budgetMeters==null)return failure('movement_policy_missing');
      }
      if(speedMeters===0 || inCombat && allowance && !(speedMeters>0))return failure('movement_speed_invalid');
    }
    const turnKey = allowance?.turnKey ?? movementTurnKey(state?.preferences?.combatSystem?.combat);
    let canStep = voluntary && !!allowance?.fiveFootStep;
    const profile = includeSegments ? {
      segments: [], budgetMeters,
      spentMeters: turnKey && token.movement?.turnKey === turnKey ? Number(token.movement.spentMeters) || 0 : 0,
      speedMeters,
      ...(allowance && { speedUnits: allowance.speedUnits }),
    } : null;
    const walk = link ?? (resolveSupport && !changesElevation && route.every(p => p.elevationMeters === initialElevation)
      ? walkingRoute(mapPackage, derived, from, route, baseMoverContext.floorId, baseMoverContext.diameterMeters) : null);
    if (walk?.error) return failure(walk.code || 'invalid_pit_destination', walk.error);
    // The caller marks an ordinary requested destination. Internal collision
    // probes, stair crossings and repricing a forced stop are not destinations.
    const end = route.at(-1);
    if (checkLanding && voluntary && !transition && !link && !pitAction && !walk?.stairLanding &&
        mapPackage.gridSnap === 'cell' && (end.x !== from.x || end.y !== from.y)) {
      const grid = calibratedGrid(mapPackage);
      if (!grid) return failure('movement_grid_invalid', '地图格距无效，请先检查标定。');
      const span = Math.ceil(baseMoverContext.diameterMeters / mapPackage.gridSizeMeters);
      const snapped = gridCenter(end,grid,1,span);
      if (Math.hypot(end.x-snapped.x,end.y-snapped.y) > 2e-6) {
        return failure('movement_grid_misaligned', '终点应对齐棋子的占格中心，请重新选择落点。');
      }
      if (!gridFootprintFits(mapPackage,grid,end,baseMoverContext.diameterMeters)) {
        return failure('movement_out_of_bounds', '终点占格超出地图边界。');
      }
    }
    const steps = walk?.steps || route.map((end, index) => ({ end, index }));
    for (const [stepIndex, { index, start, end: waypoint }] of steps.entries()) {
      if (start) from = start;
      const dx = waypoint.x - from.x;
      const dy = waypoint.y - from.y;
      const denominator = dx * dx + dy * dy;
      const elevationAtPoint = current => {
        const ratio = denominator <= Number.EPSILON ? 1
          : Math.max(0, Math.min(1, ((current.x - from.x) * dx + (current.y - from.y) * dy) / denominator));
        return from.elevationMeters + (waypoint.elevationMeters - from.elevationMeters) * ratio;
      };
      const level = from.elevationMeters === waypoint.elevationMeters;
      const segmentNavigation = navigationFor({
        ...baseMoverContext,
        floorId: start?.floorId || baseMoverContext.floorId,
        elevationMeters: Math.max(from.elevationMeters, waypoint.elevationMeters),
        ...(level ? {} : { elevationAtPoint,
          heightProfileKey: `${from.x},${from.y},${from.elevationMeters}:${waypoint.x},${waypoint.y},${waypoint.elevationMeters}` }),
      });
      // Only the operation layer resolves a legal window and its exact landing.
      // The crossed sill is not a walkable segment. Price the full displacement.
      const vault = operationType === 'window.traverse';
      const inspection = inspectDirectNavigationPath(segmentNavigation, vault ? waypoint : from, waypoint, {
        diameterMeters: tokenDiameterMeters(token), allowBlockedStartEscape: !vault && stepIndex === 0,
      });
      if (segmentNavigation.loadedChunkCount > 128) {
        for (const [key, value] of cache.grids) if (value === segmentNavigation) cache.grids.delete(key);
      }
      if (!inspection.valid) return failure('path_blocked', 'Route is blocked', {
        ...profile,
        segmentIndex: index, blockedCell: inspection.blockedCell || inspection.blockingCell || null, blockingFlags: inspection.blockingFlags || 0,
      });
      const distanceMeters = spatialDistanceMeters(from, waypoint, mapPackage.metersPerUnit ?? 1);
      traveledMeters += distanceMeters;
      const counts=fieldCost(cache.fields,mapPackage,derived,segmentNavigation,from,waypoint,start?.floorId||baseMoverContext.floorId,requestedMode);
      if(counts) {
        inspection.terrainCellCounts=counts;
        inspection.encounteredFlags=(inspection.encounteredFlags&~8)|(counts.difficult+counts.difficultWater>1e-9?8:0);
      }
      if (canStep && (inspection.encounteredFlags & 8 || !level)) {
        canStep = false;
        if (allowance.stepOnly) {
          budgetMeters = 0;
          if (profile) profile.budgetMeters = 0;
        }
      }
      const defaultCostMeters = movementTerrainCostMeters(distanceMeters, inspection.terrainCellCounts, {
        difficult: Boolean(inspection.encounteredFlags & 8),
        water: Boolean(inspection.encounteredFlags & 4),
        mode: requestedMode,
        swimCostMultiplier: movement.swimCostMultiplier,
      });
      const calculated = Number(ruleset?.movement?.calculateCost?.({
        actor: resolvedActor, token, scene, world, mode: requestedMode,
        distanceMeters, defaultCostMeters, encounteredFlags: inspection.encounteredFlags,
      }) ?? defaultCostMeters);
      if (!Number.isFinite(calculated) || calculated < 0) return failure('movement_cost_invalid');
      costMeters += calculated;
      if (profile) {
        const segment = profile.segments[index] ??= { distanceMeters: 0, costMeters: 0 };
        segment.distanceMeters += distanceMeters;
        segment.costMeters += calculated;
      }
      from = point(waypoint);
      from.elevationMeters = waypoint.elevationMeters;
    }
    let movementState;
    try {
      movementState = nextMovementState(token.movement, {
        costMeters, budgetMeters, turnKey,
        mode: verticalAction === 'landing' ? 'walk' : requestedMode,
        capabilityAvailable: true,
      });
      if (voluntary && allowance && costMeters > 1e-9) {
        const fiveFootStep = canStep && costMeters <= ruleset.combat.actionBudget.stepMeters + 1e-9;
        // A solitary step stays free. Save its pace in case further travel
        // converts the step to ordinary walking later in this round.
        const speedUnits = allowance.speedUnits + costMeters / speedMeters;
        movementState = Object.freeze({ ...movementState, fiveFootStep, speedUnits,
          traveledMeters: allowance.traveledMeters + traveledMeters });
      }
    } catch (error) {
      return failure(error.code || 'movement_budget_exceeded', error.message, {
        ...profile,
        costMeters: error.costMeters, spentMeters: error.spentMeters, budgetMeters: error.budgetMeters,
      });
    }
    // The client supplies user waypoints. A stair or a breach can split
    // one of them into two runs and an instantaneous change of support.
    // Keep those runs for contacts, not as extra billed waypoints.
    const contactRoute=walk&&walk.steps.length>walk.waypoints.length&&cache.fields?.some(f=>f.when.length)
      ? walk.steps.flatMap(({start,end,index})=>[{...start,index},{...end,index}]):null;
    if(profile&&cache.fields?.length){
      const floorId=baseMoverContext.floorId;
      const path=(contactRoute||walk?.waypoints||route).map(p=>({...p,floorId:p.floorId||floorId}));
      const start={...origin,elevationMeters:initialElevation,floorId};
      const contacts=routeContacts(cache.fields.map(contactArea),start,path,requestedMode,{landing:reposition||pitAction});
      if(contacts.length)profile.contacts=contacts.map(({field:f,phase})=>({
        id:f.id,name:f.name,when:fieldTimings[phase],consequence:f.consequence,source:f.source,remaining:f.remaining
      }));
    }
    return { valid: true, collisionValidation: 'server', ...(anchorPoint ? { anchorPoint } : {}),
      movementMode: requestedMode, costMeters, movementState, ...profile,
      ...(contactRoute&&{contactRoute}),
      ...(walk?.waypoints.some(p => p.floorId !== baseMoverContext.floorId || p.elevationMeters !== initialElevation)
        ? { supportedRoute: walk.waypoints } : {}),
      ...(statusOperations.length ? { statusOperations } : {}) };
  };
}
