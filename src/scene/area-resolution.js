import { attackAreaToPolygon, pointInPolygon } from '../engine/geometry.js';
import { commitDamageEvent, commitProgressiveDamageEvent, createDamagePreview } from '../engine/state.js';
import { resolveTokenFloorId, resolveFallenTokensForSlabHits, resolveFloorZRange, zRangeCoversElevation } from '../engine/floors.js';
import { resolveEffectiveSceneLights } from '../vision/lighting-model.js';
import { stableHash } from '../status/model.js';
import { rollDice } from '../dice/evaluator.js';
import { applyActionResolutionToState, buildActionResolutionData, formatActionSummaryText, revertActionResolutionInState } from '../actions/resolution.js';

function position(item, map) {
  if (item?.placement === 'feature') {
    const center = map.features?.find(f => f.id === item.featureId)?.center;
    if (center) return { x: center[0], y: center[1] };
  } else if (Number.isFinite(item?.x) && Number.isFinite(item?.y)) return { x: item.x, y: item.y };
  return null;
}

export function resolveAreaGeometry(scene, map, area, floorId) {
  const anchor = area.anchor;
  const bound = anchor?.type === 'token' ? scene.tokens?.find(t => t.id === anchor.tokenId)
    : anchor?.type === 'marker' ? scene.markers?.find(m => m.id === anchor.markerId) : null;
  const out = { ...area, origin: position(bound, map) || area.origin, anchor: { type: 'free', markerId: null } };
  const mode = area.damageFloorMode;
  if (mode === 'all' || mode === 'custom') {
    delete out.sourceFloorId;
    if (mode === 'all') {
      const ranges = (map.floors || []).map(f => resolveFloorZRange(map, f.id)).filter(Boolean);
      if (ranges.length) out.zRange = [Math.min(...ranges.map(r => r[0])), Math.max(...ranges.map(r => r[1]))];
    }
  } else if (map.floors?.length > 1) {
    if (mode && mode !== 'auto') {
      out.sourceFloorId = mode;
      out.zRange = resolveFloorZRange(map, mode);
    } else if (floorId) {
      out.sourceFloorId = floorId;
      delete out.zRange;
    }
    if (out.sourceFloorId && !map.floors.some(f => f.id === out.sourceFloorId)) throw new Error('目标楼层不存在');
  }
  return out;
}

export function areaContainsToken(token, map, area, polygon, point = position(token, map)) {
  if (!point || !pointInPolygon(point, polygon)) return false;
  const floor = resolveTokenFloorId(token, map);
  if (area.sourceFloorId) return area.sourceFloorId === floor;
  return !area.zRange || zRangeCoversElevation(area.zRange, token.elevationMeters ?? resolveFloorZRange(map, floor)?.[0] ?? 0);
}

// No dice or state changes during preview. All geometry comes from the saved Scene.
export function previewSceneArea(scene, map, area, floorId) {
  const resolved = resolveAreaGeometry(scene, map, area, floorId);
  const enabled = resolved.destructionEnabled && resolved.destructionMode !== 'none';
  const categories = enabled ? resolved.destructionTargets : [];
  const before = { sceneEvents: scene.sceneEvents || [] };
  // The progressive reducer already computes all feature intersections.
  const simulation = enabled && (resolved.destructionMode || map.destructionRules)
    ? commitProgressiveDamageEvent(before, resolved, map.features || [], categories, {
      ...map, lights: resolveEffectiveSceneLights({ lights: scene.lights ?? map.lights }, before.sceneEvents),
    }) : null;
  const preview = simulation?.preview ?? createDamagePreview(enabled ? resolved : { ...resolved, destructionMode: 'none' }, map.features || [], categories, map);
  const next = simulation?.state ?? (enabled ? commitDamageEvent(before, resolved, preview) : before);
  const event = next !== before ? next.sceneEvents.at(-1) : null;
  const polygon = attackAreaToPolygon(resolved);
  const targets = (scene.tokens || []).filter(t => t.actorId && areaContainsToken(t, map, resolved, polygon));
  const { fallenTokens } = resolveFallenTokensForSlabHits({ tokens: scene.tokens, floorSlabHits: event?.floorSlabHits, mapPackage: map });
  // Draft and committed events are created at different times. Compare their effects instead.
  const impacts = e => e && [e.id, e.type, e.areaSnapshot?.id, e.targetEventId, e.objectIds,
    e.clipHits?.map(h => h.featureId), e.destroyedLightIds, e.destructionTier, e.layerOps,
    e.floorSlabHits?.map(h => h.floorId), e.roofBreaches?.map(h => h.floorId)];
  const guard = stableHash([scene.id, preview.signature, before.sceneEvents.map(impacts), impacts(event),
    targets.map(t => [t.id, t.actorId, t.actorLink !== false, position(t, map), t.floorId, t.elevationMeters]), fallenTokens.map(f => f.tokenId)]);
  return { ...preview, areaId: area.id, event, guard, fallenTokens, targetIds: targets.map(t => t.id),
    craterPolygon: event?.craterPolygon || null, objectIds: event?.objectIds || [], clipHits: event?.clipHits || [] };
}

export function applySceneArea(state, scene, map, payload, context) {
  const area = scene.attackAreas?.find(a => a.id === payload.areaId);
  if (!area) throw new Error('范围已移除');
  const preview = previewSceneArea(scene, map, area, payload.floorId);
  if (preview.guard !== payload.guard) throw new Error('范围或目标已变化，请重新预览');
  const selected = new Set(payload.targetIds || []);
  if ([...selected].some(id => !preview.targetIds.includes(id))) throw new Error('只能选择范围内的棋子');
  const linked = new Set();
  const targets = (scene.tokens || []).filter(t => {
    if (!selected.has(t.id)) return false;
    if (t.actorLink === false) return true;
    if (linked.has(t.actorId)) return false;
    linked.add(t.actorId);
    return true;
  });
  if (!targets.length && !preview.event) throw new Error('没有可结算的影响');
  const resolutionId = payload.resolutionId;
  if (!resolutionId || state.preferences.chatSystem?.messages?.some(m => m.data?.resolutionId === resolutionId)) {
    throw new Error('此范围已结算，请重新预览');
  }
  const formula = String(payload.formula || '').trim();
  const roll = targets.length ? rollDice(formula, { rng: context.rng }) : null;
  const amount = Math.max(0, Math.floor(roll?.total || 0));
  if (amount > 1000000) throw new Error('伤害超过上限');
  const data = buildActionResolutionData({
    action: { id: area.id, name: area.name || '范围伤害', category: 'custom', description: '', rangeMeters: 0,
      targeting: { mode: area.shape, sizeMeters: (area.shape === 'circle' ? area.radius : area.shape === 'sector' ? area.range : area.length) * (map.metersPerUnit || 1) },
      check: { kind: 'none' } },
    caster: { name: 'GM' }, targeting: { targetIds: targets.map(t => t.id) },
    targets: targets.map(t => ({ targetId: t.id, actorId: t.actorId, targetName: t.name || state.preferences.worldV2.actors.find(a => a.id === t.actorId)?.name,
      actorLink: t.actorLink, totalDamage: amount, primaryWoundType: payload.woundType,
      applyStatuses: payload.status ? [payload.status] : [],
      damageSegments: [{ formula, rawTotal: roll.total, amount, roll, woundType: payload.woundType }] })),
  }, { resolutionId, mode: 'auto' });
  const result = applyActionResolutionToState(state, data, context);
  if (result.summary.skippedTargets) throw new Error('目标角色已失效，请重新预览');
  if (payload.status && result.summary.statusesApplied !== targets.length) throw new Error('无法给所选目标施加状态');
  const { resolution } = result;
  const next = result.state.preferences.worldV2.scenes.find(s => s.id === scene.id);
  const undo = resolution.undoSnapshot;
  undo.areaSceneId = scene.id;
  if (preview.event) {
    const event = preview.event;
    next.sceneEvents = [...(next.sceneEvents || []), event];
    undo.terrainEventId = event.id;
    undo.terrainCreatedAt = event.createdAt;
    resolution.terrain = { enabled: true, applied: true, eventId: event.id, affectedFeatureIds: preview.featureIds };
    const { updatedTokens } = resolveFallenTokensForSlabHits({ tokens: next.tokens, floorSlabHits: event.floorSlabHits, mapPackage: map });
    undo.falls = preview.fallenTokens.map(f => {
      const token = next.tokens.find(t => t.id === f.tokenId);
      return { ...f, x: token.x, y: token.y, elevationMeters: token.elevationMeters ?? null, floorId: token.floorId ?? null };
    });
    next.tokens = updatedTokens;
  }
  return { state: result.state, resolution, text: formatActionSummaryText(resolution), amount };
}

export function undoSceneArea(state, scene, resolutionId, context) {
  const previous = state.preferences.chatSystem?.messages?.find(m => m.data?.resolutionId === resolutionId)?.data;
  if (previous?.undoSnapshot?.areaSceneId !== scene.id) throw new Error('找不到当前场景的范围战报');
  const result = revertActionResolutionInState(state, previous, { ...context, revertedBy: context.source });
  const msg = result.state.preferences.chatSystem.messages.find(m => m.data?.resolutionId === resolutionId);
  msg.data = result.resolution;
  msg.text = formatActionSummaryText(msg.data);
  return result.state;
}
