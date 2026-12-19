import { attackAreaToPolygon, pointInPolygon } from '../engine/geometry.js';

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

function isAlly(casterActor, targetActor, casterToken, targetToken) {
  if (!casterActor || !targetActor) return false;
  if (casterToken && targetToken && String(casterToken.id) === String(targetToken.id)) return true;
  if (casterActor.partyId && targetActor.partyId && String(casterActor.partyId) === String(targetActor.partyId)) {
    return true;
  }
  if (!casterActor.partyId && !targetActor.partyId && casterActor.type === 'pc' && targetActor.type === 'pc') {
    return true;
  }
  return false;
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
  actorsById = new Map(),
  mapPackage = null,
} = {}) {
  const tokens = Array.isArray(scene?.tokens) ? scene.tokens : [];
  const tokenMap = new Map(tokens.map(token => [String(token.id), token]));
  const mode = action?.targeting?.mode || 'single';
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
  if (mode === 'self') {
    if (casterToken) selected = [casterToken];
  } else if (mode === 'single' || mode === 'multi') {
    const ids = [...new Set((Array.isArray(explicitTargetIds) ? explicitTargetIds : []).map(String).filter(Boolean))];
    const candidates = ids.map(id => tokenMap.get(id)).filter(Boolean);
    const filtered = candidates.filter(token => {
      if (mode === 'single' && ids.length === 1 && casterToken && String(token.id) === String(casterToken.id)) {
        return includeSelf;
      }
      return allowToken(token);
    });
    const maxTargets = mode === 'single' ? 1 : (action.targeting.maxTargets || filtered.length);
    selected = filtered.slice(0, maxTargets);
  } else if (areaSnapshot) {
    let polygon = null;
    try {
      polygon = attackAreaToPolygon(areaSnapshot);
    } catch {
      polygon = null;
    }
    if (polygon) {
      const inside = tokens.filter(token => {
        const point = tokenPoint(token);
        if (!point) return false;
        return pointInPolygon(point, polygon);
      });
      selected = inside.filter(allowToken);
      if (action.targeting.maxTargets && selected.length > action.targeting.maxTargets) {
        selected = selected.slice(0, action.targeting.maxTargets);
      }
    }
  }

  return {
    mode,
    origin: resolvedOrigin,
    targetPoint: targetPoint || resolvedOrigin,
    areaSnapshot,
    targets: selected,
    targetIds: selected.map(token => String(token.id)),
  };
}
