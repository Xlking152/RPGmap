import { previewSceneArea, applyAreaTerrain } from './area-impact.js';
export { resolveAreaGeometry, areaContainsToken, previewSceneArea } from './area-impact.js';
import { rollDice } from '../dice/evaluator.js';
import { applyActionResolutionToState, buildActionResolutionData, formatActionSummaryText, revertActionResolutionInState } from '../actions/resolution.js';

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
    applyAreaTerrain(next, map, preview, undo);
    resolution.terrain = { enabled: true, applied: true, eventId: preview.event.id, affectedFeatureIds: preview.featureIds,
      ...(preview.event.areaSnapshot?.destructionVersion === 2 && {
        destructionTier: preview.event.destructionTier, areaSnapshot: preview.event.areaSnapshot,
      }) };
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
