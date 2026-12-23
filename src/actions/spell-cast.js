import { attackAreaToPolygon, pointInPolygon } from '../engine/geometry.js';
import { rollDice } from '../dice/evaluator.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { resolveAreaGeometry } from '../scene/area-resolution.js';
import { normalizeStatusDefinition, resolveStatuses } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { resolveCasting } from '../rulesets/pf1e/casting.js';
import { pf1eSpellProfile, isSupportedSpell, spellAutomation } from '../rulesets/pf1e/spells.js';
import { normalizeActionDefinition } from './model.js';
import { executeActionPipeline } from './pipeline.js';
import { isAlly, isTargetInActionRange, resolveActionTargets } from './targeting.js';
import {
  applyActionResolutionToState, buildActionResolutionData, consumeCasterResourceInState,
  formatActionSummaryText, inspectActionResourceCost, revertActionResolutionInState,
} from './resolution.js';

export { isSupportedSpell, spellAutomation };

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function spellScene(state, payload) {
  const world = state?.preferences?.worldV2;
  const scene = world?.scenes?.find(s => s.id === world.activeSceneId);
  if (!scene || payload.sceneId !== scene.id) fail('scene_not_active', '场景已切换，请重新预览');
  return { world, scene };
}

function planSpell(state, payload, context) {
  const { world, scene } = spellScene(state, payload);
  const { mapPackage: map, ruleset, source } = context;
  if (ruleset?.id !== 'pf1e' || world.ruleset?.id && world.ruleset.id !== ruleset.id) fail('spell_ruleset', '当前规则不支持此法术');
  const player = source?.role === 'player';
  const casterToken = scene.tokens.find(t => t.id === payload.casterTokenId);
  if (!casterToken || casterToken.placement !== 'map' || casterToken.audienceRestricted) fail('caster_not_found', '请选择地图上的施法者');
  const casterActor = resolveTokenActor(world, casterToken.id, { ruleset })?.actor;
  const learned = casterActor?.system?.actions?.find(a => a.id === payload.spellId && a.category === 'spell');
  if (!learned) fail('spell_not_learned', '施法者未学习该法术');
  if (!isSupportedSpell(learned, ruleset)) fail('spell_unsupported', '当前法术尚未配置结算规则');
  const { statuses: effects } = resolveStatuses({
    schemaVersion: 4, statusDefinitions: world.statusDefinitions || [], actors: [casterActor], tokens: [casterToken],
  }, { actor: casterActor, token: casterToken, ruleset });
  const { source: caster, level, selection, blocked, choices } = resolveCasting(
    ruleset.actor.derive(casterActor, { effects }).spellcasting, payload);
  const profile = pf1eSpellProfile(learned.id, caster, { spellLevel: level });
  if (!profile) fail('spell_unsupported', '当前法术尚未配置结算规则');
  const action = normalizeActionDefinition(profile.action);
  const resource = inspectActionResourceCost(action, casterActor, { ruleset, casting: selection });
  const errors = [];
  let code;
  const issue = (key, message) => { code ||= key; errors.push(message); };
  if (resource && !resource.sufficient) issue('insufficient_resource', resource.label + '不足');
  if (blocked) issue('spell_not_prepared', '请在角色卡中为所选职业准备该法术，或选择可用的准备位');
  const { mode } = action.targeting;
  const areaSpell = ['circle', 'cone', 'line', 'rect'].includes(mode);
  const origin = { x: casterToken.x, y: casterToken.y };
  const floorId = resolveTokenFloorId(casterToken, map);
  const ids = payload.targetIds ?? [];
  if (!Array.isArray(ids) || ids.length > 64 || ids.some(id => typeof id !== 'string' || !id)
    || new Set(ids).size !== ids.length) fail('invalid_spell_target', '请选择最多 64 个不同的目标');
  const point = profile.centered ? origin : payload.targetPoint;
  if (point && (![point.x, point.y].every(Number.isFinite) || point.x < 0 || point.y < 0 || point.x > map?.width || point.y > map?.height)) {
    issue('invalid_spell_point', '施法落点无效');
  }
  if (payload.headingDeg != null && !Number.isFinite(payload.headingDeg)) issue('invalid_spell_point', '施法方向无效');
  if (areaSpell && !player && !profile.alliesOnly && typeof payload.includeAllies === 'boolean') {
    action.targeting.includeAllies = payload.includeAllies;
    if (!payload.includeAllies) action.targeting.includeSelf = false;
  }
  if (player && (payload.areaId || payload.terrainEnabled)) issue('spell_gm_only', '仅 GM 可使用保存的范围或破坏地形');
  const terrainEnabled = !player && payload.terrainEnabled === true && action.terrain.enabled;
  const actorsById = new Map(world.actors.map(a => [a.id, a]));
  const tokens = scene.tokens.filter(t => t.placement === 'map' && !t.hidden
    && t.audienceVisibility !== 'vague' && (!floorId || resolveTokenFloorId(t, map) === floorId)
    && (!player || !context.spellVisibleTokenIds || context.spellVisibleTokenIds.has(t.id)));
  const stage = resolveActionTargets({ action, casterToken, casterActor, actorsById, scene: { ...scene, tokens },
    origin, targetPoint: point, headingDeg: payload.headingDeg, explicitTargetIds: ids, mapPackage: map });
  let area = stage.areaSnapshot;
  if (payload.areaId) {
    const saved = !player && scene.attackAreas?.find(a => a.id === payload.areaId);
    if (!saved || !area || profile.centered) issue('invalid_spell_area', '所选法术或范围无法使用该模板');
    else {
      area = resolveAreaGeometry(scene, map, saved, floorId);
      if (area.sourceFloorId && floorId && area.sourceFloorId !== floorId) issue('invalid_spell_area', '模板与施法者不在同一楼层');
    }
  } else if (area && !profile.centered) {
    if (!point && (['circle', 'rect'].includes(mode) || payload.headingDeg == null)) issue('spell_aim_required', '请指定法术落点或方向');
    if (mode === 'rect' && point) area.origin = { x: point.x, y: point.y };
  }
  let targets = stage.targets;
  if (area) {
    if (!isTargetInActionRange({ origin, targetPoint: area.origin, rangeMeters: action.rangeMeters, mapPackage: map }).inRange)
      issue('target_out_of_range', '施法落点超过射程');
    area = { ...area, sourceFloorId: floorId || null, destructionEnabled: terrainEnabled };
    const polygon = attackAreaToPolygon(area);
    targets = tokens.filter(token => {
      if (!pointInPolygon(token, polygon)) return false;
      if (token.id === casterToken.id) return action.targeting.includeSelf;
      const ally = isAlly(casterActor, actorsById.get(token.actorId), casterToken, token);
      return profile.alliesOnly ? ally : !ally || action.targeting.includeAllies;
    });
    if (ids.length && !player) targets = targets.filter(t => ids.includes(t.id));
  }
  if (stage.outOfRangeTargetIds.length) issue('target_out_of_range', '目标超过法术射程');
  if (ids.some(id => !targets.some(t => t.id === id))) issue('invalid_spell_target', '目标不在可用范围内，请重新选择');
  const linked = new Set();
  targets = targets.filter(t => t.actorLink === false || !linked.has(t.actorId) && linked.add(t.actorId));
  if (targets.length > 64) issue('spell_target_limit', '受影响目标超过 64 个');
  if (profile.spread && targets.some((origin, i) => targets.slice(i + 1).some(targetPoint =>
    !isTargetInActionRange({ origin, targetPoint, rangeMeters: profile.spread, mapPackage: map }).inRange))) {
    issue('spell_targets_apart', '任意两个目标的距离不能超过 ' + profile.spread + ' 米');
  }
  if (!targets.length && !terrainEnabled && !(area && !action.effects.damage.length && !action.effects.applyStatuses.length)) issue('spell_target_required', '请选择有效目标');
  const targetIds = targets.map(t => t.id);
  const preview = { action, area, resource, errors, targetIds, terrainEnabled, mode: profile.mode, gmNotes: profile.gmNotes,
    selection, ...selection, choices, spellLevel: level, sourceName: caster.name,
    dc: caster.dc[level], casterLevel: caster.casterLevel,
    centered: Boolean(profile.centered), alliesOnly: Boolean(profile.alliesOnly) };
  return { preview, code, profile, pipeline: {
    defenseFor: token => resolveTokenActor(world, token.id, { ruleset })?.actor?.system?.defense || {},
    action, casterToken, casterActor, actorsById, scene, mapPackage: map, ruleset, terrainEnabled, rng: context.rng,
    statusDefinitions: world.statusDefinitions || [], situationalModifiers: context.spellModifiers,
    resolvedTargets: { ...stage, areaSnapshot: area, targets, targetIds }, sharedAreaDamage: Boolean(area),
  } };
}

export function previewSpellCast(state, payload, context) {
  return planSpell(state, payload, context).preview;
}

// SR is checked once per target, before any hits or saves. Multiple rays
// roll separately but share one cost and one reversible target delta.
function rollSpell(pipeline, profile) {
  const original = pipeline.resolvedTargets;
  const defenses = new Map();
  const targets = original.targets.filter(token => {
    const { sr, resistances } = pipeline.defenseFor(token);
    const entry = { resistances };
    defenses.set(token.id, entry);
    if (profile.checkSr && sr > 0 && token.id !== pipeline.casterToken.id) {
      const natural = rollDice('1d20', { rng: pipeline.rng }).total;
      const total = natural + profile.casterLevel;
      entry.srCheck = { natural, total, passed: total >= sr };
      return entry.srCheck.passed;
    }
    return true;
  });
  pipeline = { ...pipeline, resolvedTargets: { ...original, targets } };
  const result = executeActionPipeline(pipeline);
  const first = result.targets[0];
  if (first && profile.rays > 1) {
    first.spellChecks = [first.check];
    for (let i = 1; i < profile.rays; i++) {
      const ray = executeActionPipeline(pipeline).targets[0];
      first.spellChecks.push(ray.check);
      first.damageSegments.push(...ray.damageSegments);
      first.totalDamage += ray.totalDamage;
    }
  }
  if ((profile.disintegrate || profile.afterAttack) && first?.check.hit) {
    const save = executeActionPipeline({ ...pipeline, action: {
      ...pipeline.action, check: { kind: 'save', saveAbility: profile.afterAttack || 'fort', dc: profile.dc,
        saveOutcome: profile.afterAttack === 'will' ? 'half' : 'partial' },
      effects: {},
    } }).targets[0].check;
    first.spellChecks = [first.check, save];
    if (save.saveSucceeded && !profile.fullDamage && !profile.disintegrate && !profile.savedDice) {
      for (const seg of first.damageSegments) {
        seg.saveMultiplier = .5;
        seg.amount = Math.floor(seg.amount / 2);
      }
    }
  }
  const savedDice = profile.disintegrate ? '5d6' : profile.savedDice;
  if (savedDice && (first?.spellChecks?.at(-1) || first?.check)?.saveSucceeded) {
    first.damageSegments = executeActionPipeline({ ...pipeline, action: {
      ...pipeline.action, check: { kind: 'none' }, effects: { damage: [{ ...pipeline.action.effects.damage[0], formula: savedDice }] },
    } }).targets[0].damageSegments;
  }
  if (first?.check.isCrit && profile.critRounds) {
    for (const op of first.applyStatuses) op.duration = { unit: 'rounds', value: profile.critRounds };
  }
  const resolved = new Map(result.targets.map(entry => [entry.tokenId, entry]));
  result.targets = original.targets.map(token => {
    const { srCheck, resistances } = defenses.get(token.id);
    const target = resolved.get(token.id);
    if (!target) return { targetId: token.id, tokenId: token.id, actorId: token.actorId, targetName: token.name,
      actorLink: token.actorLink, check: { kind: 'none' }, srCheck, skipped: true };
    if (srCheck) target.srCheck = srCheck;
    for (const seg of target.damageSegments) {
      const key = energyType[seg.damageType];
      const resisted = Math.min(resistances?.[key] || 0, profile.divineHalf ? Math.floor(seg.amount / 2) : seg.amount);
      if (resisted) { seg.resisted = resisted; seg.amount -= resisted; }
    }
    target.totalDamage = target.damageSegments.reduce((total, seg) => total + seg.amount, 0);
    target.woundBreakdown.L = target.totalDamage;
    return target;
  });
  if (result.terrain.error) fail('spell_terrain_failed', result.terrain.error);
  return result;
}

const energyType = { 火焰: 'fire', 强酸: 'acid', 电击: 'electricity', 闪电: 'electricity', 寒冷: 'cold', 音波: 'sonic' };

function ensureSpellStatuses(state, profile, action, ruleset) {
  const world = state.preferences.worldV2;
  const definitions = world.statusDefinitions ||= [];
  for (const { statusId } of action.effects.applyStatuses) {
    if (definitions.some(def => def.id === statusId)) continue;
    const definition = profile.marker || ruleset.statuses?.definitions?.find(def => def.id === statusId);
    if (!definition) fail('spell_status_missing', '无法应用法术状态');
    definitions.push(normalizeStatusDefinition(definition));
  }
  if (state.preferences.entitySystem) state.preferences.entitySystem.statusDefinitions = structuredClone(definitions);
}

export function applySpellCastToState(state, payload, context) {
  const { world, scene } = spellScene(state, payload);
  const { resolutionId, casterTokenId, spellId } = payload;
  const { source, ruleset, now = new Date().toISOString() } = context;
  if (source?.role === 'player') {
    if (context.authorizedSpellCaster !== casterTokenId || !(context.spellVisibleTokenIds instanceof Set)
      || !context.spellVisibleTokenIds.has(casterTokenId)) fail('action_caster_forbidden', '无法使用该施法者');
    const combat = state.preferences.combatSystem?.combat;
    if (combat?.state === 'active' && combat.combatants[combat.turnIndex]?.tokenId !== casterTokenId)
      fail('combat_turn_locked', '当前不是施法者的回合');
  } else if (!['gm', 'offline'].includes(source?.role)) fail('permission_denied', '无法施放法术');
  if (typeof resolutionId !== 'string' || !resolutionId || resolutionId !== resolutionId.trim() || resolutionId.length > 160)
    fail('invalid_resolution_id', '请指定本次结算 ID');
  if (state.preferences.chatSystem?.messages?.some(m => m.data?.resolutionId === resolutionId))
    fail('duplicate_resolution', '本次法术已经提交');
  const { preview, profile, code, pipeline } = planSpell(state, payload, context);
  if (code) fail(code, preview.errors[0]);
  const { action, resource, targetIds, gmNotes } = preview;
  const paid = consumeCasterResourceInState(state, { casterTokenId, action, ruleset, casting: preview.selection });
  const castingInfo = { ...preview.selection, spellLevel: preview.spellLevel, sourceName: preview.sourceName,
    dc: preview.dc, casterLevel: preview.casterLevel };
  const { resourceConsumed } = paid;
  if (resourceConsumed) resourceConsumed.quickSpell = true;
  if (resource && resourceConsumed?.beforeCurrent - resourceConsumed?.afterCurrent !== resource.amount)
    fail('spell_slot_conflict', '法术位已变化，请重新预览');
  ensureSpellStatuses(paid.state, profile, action, ruleset);
  const mode = world.settings?.combatResolutionMode === 'gm-review' ? 'gm-review' : 'auto';
  const data = buildActionResolutionData(rollSpell(pipeline, profile), {
    resolutionId, mode, status: mode === 'auto' ? 'applied' : 'pending',
  });
  Object.assign(data, { ...castingInfo, sceneId: scene.id, quickSpell: true, gmNotes, automation: profile.mode, resourceConsumed });
  const sender = context.spellSender || { id: context.userId || 'offline', role: source.role === 'player' ? 'player' : 'gm',
    name: source.label || pipeline.casterActor.name || '施法者' };
  const applied = mode === 'auto'
    ? applyActionResolutionToState(paid.state, data, { now, ruleset, mapPackage: context.mapPackage,
      source: { ...source, authoritativeAction: true }, resolvedBy: sender })
    : { state: paid.state, resolution: data, summary: null };
  const { resolution, summary } = applied;
  const chat = applied.state.preferences.chatSystem ||= { schemaVersion: 1, messages: [] };
  chat.messages ||= [];
  chat.messages.push({ id: context.randomId?.() || globalThis.crypto.randomUUID(), type: 'combat',
    sceneId: scene.id, channel: 'scene',
    text: formatActionSummaryText(resolution), createdAt: now, sender, data: resolution });
  if (chat.messages.length > 500) chat.messages.splice(0, chat.messages.length - 500);
  return { ...applied, result: { action: 'scene.spell.cast', sceneId: scene.id, resolutionId, status: resolution.status,
    casterTokenId, spellId, targetIds, resourceConsumed, gmNotes, automation: profile.mode, summary, ...castingInfo } };
}

export function undoSpellCast(state, payload, context) {
  const { scene } = spellScene(state, payload);
  if (!['gm', 'offline'].includes(context.source?.role)) fail('action_undo_gm_only', '仅 GM 可撤回法术');
  const { resolutionId } = payload;
  const previous = state.preferences.chatSystem?.messages?.find(m => m.data?.resolutionId === resolutionId)?.data;
  if (!previous?.quickSpell || previous.sceneId !== scene.id) fail('resolution_not_found', '找不到当前场景的法术战报');
  const reverted = revertActionResolutionInState(state, previous, {
    now: context.now, ruleset: context.ruleset, revertedBy: context.source, refundResources: payload.refundResources !== false,
  });
  const message = reverted.state.preferences.chatSystem.messages.find(m => m.data?.resolutionId === resolutionId);
  message.data = reverted.resolution;
  message.text = formatActionSummaryText(message.data);
  return { ...reverted, result: { action: 'scene.spell.undo', sceneId: scene.id, resolutionId,
    status: 'reverted', spellId: previous.action.id, summary: reverted.summary } };
}
