import { areaBarriers } from '../scene/area-barriers.js';
import { attackAreaToPolygon, distanceMeters, pointInPolygon } from '../engine/geometry.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { previewActionArea } from './area-impact.js';
import {
  defaultDispositionForActorType,
  normalizeDisposition,
  parseExplicitDisposition,
  resolveActorDisposition,
} from '../actor/classification.js';

export {
  defaultDispositionForActorType,
  normalizeDisposition,
  resolveActorDisposition,
};

function finite(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function tokenPoint(token) {
  if (!token || token.placement !== 'map') return null;
  const x = Number(token.x);
  const y = Number(token.y);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function tokenRadiusMeters(token) {
  if (!token) return 0;
  return Math.max(0, finite(token.diameterMeters, 1) / 2);
}

/**
 * 统一的射程判定辅助函数：
 * - 当同时传入 casterToken 与 targetToken 时，按棋子边缘有效距离计算（兼容大/巨型棋子触及）：
 *   effectiveDistanceMeters = Math.max(0, centerDistanceMeters - (casterRadiusMeters + targetRadiusMeters))
 * - 当 targetToken 为空（如 AoE 落点校验）时，按 origin 到 targetPoint 的中心距离计算。
 */
export function isTargetInActionRange({
  origin = null,
  targetPoint = null,
  rangeMeters = 0,
  casterToken = null,
  targetToken = null,
  mapPackage = null,
} = {}) {
  const scale = Math.max(1e-6, finite(mapPackage?.metersPerUnit, 1) || 1);
  const from = origin || tokenPoint(casterToken);
  const to = targetPoint || tokenPoint(targetToken);
  const normalizedRange = Math.max(0, finite(rangeMeters, 0));
  if (!from || !to) {
    return {
      inRange: true,
      centerDistanceMeters: 0,
      effectiveDistanceMeters: 0,
      rangeMeters: normalizedRange,
    };
  }
  const centerDist = distanceMeters(from, to, scale);
  const radiiSum = (casterToken && targetToken)
    ? (tokenRadiusMeters(casterToken) + tokenRadiusMeters(targetToken))
    : 0;
  const effectiveDist = Math.max(0, centerDist - radiiSum);
  const inRange = normalizedRange <= 0 || effectiveDist <= normalizedRange + 1e-6;
  return {
    inRange,
    centerDistanceMeters: centerDist,
    effectiveDistanceMeters: effectiveDist,
    rangeMeters: normalizedRange,
  };
}

// Recheck from canonical positions, including elevation and surviving solids.
export function assertMeleeReach(scene,map,caster,target,reach){
  const invalid=()=>{throw Object.assign(Error('近战目标不在同层触及范围内或被阻挡'),{code:'target_out_of_range'});};
  if(!tokenPoint(caster)||!tokenPoint(target)||!Number.isFinite(reach)||reach<0)invalid();
  const floor=resolveTokenFloorId(caster,map);
  if(floor!==resolveTokenFloorId(target,map))invalid();
  const result=isTargetInActionRange({casterToken:caster,targetToken:target,rangeMeters:reach,mapPackage:map});
  const radius=tokenRadiusMeters(caster)+tokenRadiusMeters(target);
  const distance=Math.hypot(result.centerDistanceMeters,(caster.elevationMeters||0)-(target.elevationMeters||0));
  if(distance>reach+radius+1e-6 || areaBarriers(scene,map||{},floor,null,[caster,target])?.(caster,target))invalid();
  return {...result,effectiveDistanceMeters:Math.max(0,distance-radius)};
}

export function isAlly(casterActor, targetActor, casterToken = null, targetToken = null) {
  if (!casterActor || !targetActor) return false;
  if (casterToken && targetToken && String(casterToken.id) === String(targetToken.id)) return true;
  const explicitCaster = parseExplicitDisposition(casterToken?.disposition)
    || parseExplicitDisposition(casterActor?.disposition);
  const explicitTarget = parseExplicitDisposition(targetToken?.disposition)
    || parseExplicitDisposition(targetActor?.disposition);
  const casterDisp = resolveActorDisposition(casterActor, casterToken);
  const targetDisp = resolveActorDisposition(targetActor, targetToken);
  const hasExplicit = Boolean(explicitCaster || explicitTarget);
  if (hasExplicit) {
    if (casterDisp === 'neutral' || targetDisp === 'neutral') {
      return Boolean(
        casterActor.partyId
        && targetActor.partyId
        && String(casterActor.partyId) === String(targetActor.partyId),
      );
    }
    return casterDisp === targetDisp;
  }
  if (casterActor.partyId && targetActor.partyId) {
    return String(casterActor.partyId) === String(targetActor.partyId);
  }
  if (casterDisp === 'neutral' || targetDisp === 'neutral') return false;
  return casterDisp === targetDisp;
}

function computeHeadingDeg(from, to, fallback = 0) {
  if (!from || !to) return ((finite(fallback) % 360) + 360) % 360;
  const dx = Number(to.x) - Number(from.x);
  const dy = Number(to.y) - Number(from.y);
  if (Math.hypot(dx, dy) < 1e-6) return ((finite(fallback) % 360) + 360) % 360;
  // 与 src/engine/geometry.js 一致：y 向下，headingDeg=0 朝上（0, -1），顺时针增加
  const rad = Math.atan2(dx, -dy);
  return (((rad * 180) / Math.PI) % 360 + 360) % 360;
}

export function buildActionAreaSnapshot({ action, origin, targetPoint = null, headingDeg = null, mapPackage = null } = {}) {
  const mode = action?.targeting?.mode;
  if (!['circle', 'cone', 'line', 'rect'].includes(mode)) return null;
  const scale = Math.max(1e-6, finite(mapPackage?.metersPerUnit, 1) || 1);
  const sizeMeters = Math.max(0.5, finite(action.targeting.sizeMeters, 5));
  const widthMeters = Math.max(0.5, finite(action.targeting.widthMeters, mode === 'line' ? 1.5 : sizeMeters));
  const angleDeg = Math.max(1, Math.min(359, finite(action.targeting.angleDeg, 60)));
  const anchorPoint = mode === 'circle'
    ? (targetPoint || origin || { x: 0, y: 0 })
    : (origin || targetPoint || { x: 0, y: 0 });
  const heading = headingDeg !== null && headingDeg !== undefined
    ? ((finite(headingDeg) % 360) + 360) % 360
    : computeHeadingDeg(origin || anchorPoint, targetPoint, 0);

  const terrain = action.terrain || {};
  const base = {
    id: `action-area-${action.id}`,
    name: action.name || action.id,
    origin: { x: finite(anchorPoint.x), y: finite(anchorPoint.y) },
    anchor: { type: 'free', markerId: null },
    headingDeg: heading,
    opacity: 0.2,
    color: '#d63d32',
    destructionEnabled: terrain.enabled === true,
    severeDamage: terrain.severeDamage === true,
    craterEnabled: terrain.craterEnabled === true,
    destructionTargets: Array.isArray(terrain.categories) && terrain.categories.length
      ? [...terrain.categories]
      : ['terrain', 'vegetation', 'bridge'],
  };

  if (mode === 'circle') {
    return {
      ...base,
      shape: 'circle',
      radius: sizeMeters / scale,
    };
  }
  if (mode === 'cone') {
    return {
      ...base,
      shape: 'sector',
      range: sizeMeters / scale,
      angleDeg,
    };
  }
  return {
    ...base,
    shape: 'rectangle',
    length: sizeMeters / scale,
    width: widthMeters / scale,
  };
}

/**
 * 第 1 段：目标解析（Targeting）。
 * 支持 self / single / multi / circle / cone / line / rect。
 */
export function resolveActionTargets({
  action,
  casterToken = null,
  casterActor = null,
  origin = null,
  targetPoint = null,
  headingDeg = null,
  explicitTargetIds = [],
  scene = null,
  terrainScene = scene,
  actorsById = new Map(),
  mapPackage = null,
  terrainEnabled = undefined,
  geometryOnly = false,
} = {}) {
  const tokens = Array.isArray(scene?.tokens) ? scene.tokens : [];
  const tokenMap = new Map(tokens.map(token => [String(token.id), token]));
  const mode = action?.targeting?.mode || 'single';
  const rangeMeters = Math.max(0, finite(action?.rangeMeters, 0));
  const includeSelf = action?.targeting?.includeSelf === true;
  const includeAllies = action?.targeting?.includeAllies === true;
  const resolvedOrigin = origin || tokenPoint(casterToken) || { x: 0, y: 0 };
  const areaSnapshot = buildActionAreaSnapshot({
    action,
    origin: resolvedOrigin,
    targetPoint,
    headingDeg,
    mapPackage,
  });

  const actorFor = token => actorsById.get(String(token?.actorId ?? '')) || null;
  const allowToken = token => {
    if (!token) return false;
    const isSelf = casterToken && String(token.id) === String(casterToken.id);
    if (isSelf) return includeSelf;
    if (!includeAllies && casterActor && isAlly(casterActor, actorFor(token), casterToken, token)) {
      return false;
    }
    return true;
  };

  let selected = [];
  let polygon = null;
  let areaTerrain, path, review, pathBlocked;
  const outOfRangeTargetIds = [];
  const outOfRangeTargets = [];
  let targetPointOutOfRange = false;
  let targetPointDistanceMeters = 0;

  if (mode === 'self') {
    if (casterToken) selected = [casterToken];
  } else if (mode === 'single' || mode === 'multi') {
    const ids = [...new Set((Array.isArray(explicitTargetIds) ? explicitTargetIds : []).map(String).filter(Boolean))];
    const candidates = ids.map(id => tokenMap.get(id)).filter(Boolean);
    const filtered = candidates.filter(token => {
      const isSelf = casterToken && String(token.id) === String(casterToken.id);
      if (mode === 'single' && ids.length === 1 && isSelf) {
        return includeSelf;
      }
      if (!allowToken(token)) return false;
      if (isSelf) return true;
      if (rangeMeters > 0) {
        const check = isTargetInActionRange({
          origin: resolvedOrigin,
          targetPoint: tokenPoint(token),
          rangeMeters,
          casterToken,
          targetToken: token,
          mapPackage,
        });
        if (!check.inRange) {
          outOfRangeTargetIds.push(String(token.id));
          outOfRangeTargets.push({
            tokenId: String(token.id),
            distanceMeters: check.effectiveDistanceMeters,
            centerDistanceMeters: check.centerDistanceMeters,
            rangeMeters: check.rangeMeters,
          });
          return false;
        }
      }
      return true;
    });
    const maxTargets = mode === 'single' ? 1 : (action.targeting.maxTargets || filtered.length);
    selected = filtered.slice(0, maxTargets);
  } else if (areaSnapshot) {
    if (mode === 'circle' && targetPoint && rangeMeters > 0) {
      const pointCheck = isTargetInActionRange({
        origin: resolvedOrigin,
        targetPoint,
        rangeMeters,
        casterToken: null,
        targetToken: null,
        mapPackage,
      });
      targetPointDistanceMeters = pointCheck.effectiveDistanceMeters;
      if (!pointCheck.inRange) {
        targetPointOutOfRange = true;
      }
    }
    if (!geometryOnly) polygon = attackAreaToPolygon(areaSnapshot);
    if (!geometryOnly && !targetPointOutOfRange) {
      const floor = casterToken && resolveTokenFloorId(casterToken, mapPackage);
      const layered = mapPackage && (mapPackage.floors?.length > 1 || mapPackage.destructionRules || action.environmentDestruction);
      const impact = (layered || mapPackage && action.effects?.damage?.length) && previewActionArea({
        scene: terrainScene || { tokens }, map: mapPackage, action, area: layered ? areaSnapshot : { ...areaSnapshot },
        casterToken, floorId: floor,
        terrainEnabled: !!layered && terrainEnabled !== false && !!action.terrain?.enabled && action.terrain.damageValue > 0 &&
          action.environmentDestruction?.mode !== 'none',
      });
      pathBlocked = impact?.blocked;
      areaTerrain = impact?.areaTerrain;
      path = impact?.path;
      selected = tokens.filter(token => {
        const point = tokenPoint(token);
        if (!point || token.hidden === true || !allowToken(token)) return false;
        if (impact?.review?.has(token.id)) {
          review = true;
          return false;
        }
        return impact ? impact.targetIds.has(token.id) :
          (!floor || resolveTokenFloorId(token, mapPackage) === floor) && pointInPolygon(point, polygon);
      });
      if (action.targeting.maxTargets) selected = selected.slice(0, action.targeting.maxTargets);
    }
  }

  return {
    mode,
    origin: resolvedOrigin,
    targetPoint: targetPoint || resolvedOrigin,
    areaSnapshot,
    ...(areaTerrain && { areaTerrain }),
    ...(path && { path }),
    ...(pathBlocked && { pathBlocked }),
    ...(review && { review }),
    polygon,
    targets: selected,
    targetIds: selected.map(token => String(token.id)),
    outOfRangeTargetIds,
    outOfRangeTargets,
    ...(targetPointOutOfRange ? { targetPointOutOfRange: true, targetPointDistanceMeters } : {}),
  };
}
