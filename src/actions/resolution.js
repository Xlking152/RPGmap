import { performActorOperation } from '../actor/model.js';
import { findActorAmmoItem, isInfiniteAmmoEnabled, normalizeAmmoSpec } from '../actor/weapon-ammo.js';
import { describeHealth } from '../health/model.js';
import { commitDamageEvent, createDamagePreview, undoLastSceneEvent } from '../engine/state.js';
import { getStatusDefinitions, reduceStatusOperation } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { prepareManeuver, settleManeuver, undoManeuver } from './maneuver-effects.js';

const clone = structuredClone;
const VALID_WOUND_TYPES = new Set(['B', 'L', 'A']);

function plainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function finiteNonNegativeInt(value, fallback = 0, max = 1_000_000) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(num)));
}

function compactRoll(roll) {
  if (!roll || typeof roll !== 'object') return null;
  return {
    expression: String(roll.expression || roll.normalized || ''),
    normalized: String(roll.normalized || roll.expression || ''),
    total: Number.isFinite(Number(roll.total)) ? Number(roll.total) : 0,
    rolls: Array.isArray(roll.rolls) ? roll.rolls.slice(0, 100) : [],
    keptRolls: Array.isArray(roll.keptRolls) ? roll.keptRolls.slice(0, 100) : [],
    evaluation: roll.evaluation ? clone(roll.evaluation) : null,
  };
}

function compactCheck(check) {
  if (!check || typeof check !== 'object') return null;
  return {
    kind: String(check.kind || 'none'),
    ...(check.attackType ? { attackType: String(check.attackType) } : {}),
    ...(check.saveAbility ? { saveAbility: String(check.saveAbility) } : {}),
    ...(check.saveOutcome ? { saveOutcome: String(check.saveOutcome) } : {}),
    ...(check.saveSucceeded !== undefined ? { saveSucceeded: check.saveSucceeded === true } : {}),
    hit: check.hit === true,
    isCrit: check.isCrit === true,
    critThreat: check.critThreat === true,
    critConfirmed: check.critConfirmed === true,
    ...(Number.isFinite(Number(check.critMultiplier)) ? { critMultiplier: Number(check.critMultiplier) } : {}),
    damageMultiplier: Number.isFinite(Number(check.damageMultiplier)) ? Number(check.damageMultiplier) : 1,
    ...(check.natural !== undefined && check.natural !== null ? { natural: Number(check.natural) } : {}),
    ...(Number.isFinite(Number(check.total)) ? { total: Number(check.total) } : {}),
    ...(Number.isFinite(Number(check.modifier)) ? { modifier: Number(check.modifier) } : {}),
    ...(Number.isFinite(Number(check.baseModifier)) ? { baseModifier: Number(check.baseModifier) } : {}),
    ...(Number.isFinite(Number(check.situationalBonus)) ? { situationalBonus: Number(check.situationalBonus) } : {}),
    ...(check.situationalLabel ? { situationalLabel: String(check.situationalLabel) } : {}),
    ...(Array.isArray(check.modifierSources) && check.modifierSources.length ? {
      modifierSources: check.modifierSources.slice(0, 24).map(src => ({
        label: String(src?.label || '修正'),
        value: Math.trunc(Number(src?.value) || 0),
        ...(src?.type ? { type: String(src.type) } : {}),
      })),
    } : {}),
    ...(check.targetValue !== undefined && check.targetValue !== null ? { targetValue: Number(check.targetValue) } : {}),
    ...(check.defenseStat ? { defenseStat: String(check.defenseStat) } : {}),
    ...(check.defenseLabel ? { defenseLabel: String(check.defenseLabel) } : {}),
    ...(check.dc !== undefined && check.dc !== null ? { dc: Number(check.dc) } : {}),
    ...(check.confirmNatural !== undefined && check.confirmNatural !== null ? { confirmNatural: Number(check.confirmNatural) } : {}),
    ...(Number.isFinite(Number(check.confirmTotal)) ? { confirmTotal: Number(check.confirmTotal) } : {}),
    ...(Number.isFinite(Number(check.confirmModifier)) ? { confirmModifier: Number(check.confirmModifier) } : {}),
    outcome: String(check.outcome || ''),
    label: String(check.label || ''),
    roll: compactRoll(check.roll),
    confirmRoll: compactRoll(check.confirmRoll),
  };
}

/**
 * 将执行管线结果整理为适合存入 chatSystem.messages[].data 的紧凑战报结构。
 * 不直接嵌入庞大的 clipHits 多边形，落盘地形破坏时通过 areaSnapshot 权威重算。
 */
export function buildActionResolutionData(pipelineResult, {
  resolutionId,
  status = 'pending',
  mode = 'auto',
  resolvedAt = null,
  resolvedBy = null,
} = {}) {
  const { action, caster, targeting, targets, terrain, situationalModifiers } = pipelineResult;
  const terrainData = {
    enabled: terrain?.enabled === true,
    applied: false,
    damageValue: Number(terrain?.damageValue) || 0,
    affectsDoors: terrain?.affectsDoors === true,
    affectsWalls: terrain?.affectsWalls === true,
    affectsDestructible: terrain?.affectsDestructible === true,
    severeDamage: terrain?.severeDamage === true,
    craterEnabled: terrain?.craterEnabled === true,
    affectedFeatureIds: Array.isArray(terrain?.affectedFeatureIds) ? [...terrain.affectedFeatureIds].slice(0, 128) : [],
    counts: plainObject(terrain?.counts) ? clone(terrain.counts) : {},
    hits: Array.isArray(terrain?.hits) ? terrain.hits.slice(0, 64).map(hit => ({
      featureId: String(hit.featureId || ''),
      category: String(hit.category || ''),
      mode: String(hit.mode || ''),
      coverage: Number(hit.coverage) || 0,
    })) : [],
    areaSnapshot: terrain?.areaSnapshot ? clone(terrain.areaSnapshot) : null,
  };

  return {
    kind: 'action-resolution',
    resolutionId: String(resolutionId || ''),
    status, // 'pending' | 'applied' | 'dismissed'
    mode: mode === 'gm-review' ? 'gm-review' : 'auto',
    action: {
      id: action.id,
      name: action.name,
      category: action.category,
      description: action.description,
      rangeMeters: action.rangeMeters,
      targetingMode: action.targeting.mode,
      checkKind: action.check.kind,
      ...(action.cost ? { cost: clone(action.cost) } : {}),
    },
    ...(situationalModifiers ? { situationalModifiers: clone(situationalModifiers) } : {}),
    resourceConsumed: null,
    resourcesRefunded: false,
    caster: caster ? clone(caster) : null,
    targeting: {
      mode: targeting?.mode || action.targeting.mode,
      targetIds: Array.isArray(targeting?.targetIds) ? [...targeting.targetIds] : [],
      sizeMeters: action.targeting.sizeMeters,
    },
    targets: (targets || []).map(target => ({
      targetId: String(target.targetId),
      tokenId: String(target.tokenId || target.targetId),
      ...(target.actorId ? { actorId: String(target.actorId) } : {}),
      targetName: String(target.targetName || target.targetId),
      actorLink: target.actorLink !== false,
      check: compactCheck(target.check),
      ...(target.maneuver ? { maneuver:clone(target.maneuver) } : {}),
      ...(target.spellChecks ? { spellChecks: target.spellChecks.map(compactCheck) } : {}),
      ...(target.srCheck ? { srCheck: { natural: Number(target.srCheck.natural), total: Number(target.srCheck.total), passed: target.srCheck.passed === true } } : {}),
      damageSegments: (target.damageSegments || []).map(seg => ({
        label: String(seg.label || '伤害'),
        formula: String(seg.formula || ''),
        damageType: String(seg.damageType || ''),
        woundType: VALID_WOUND_TYPES.has(seg.woundType) ? seg.woundType : 'L',
        rawTotal: Number(seg.rawTotal) || 0,
        ...(Number.isFinite(Number(seg.baseTotal)) ? { baseTotal: Number(seg.baseTotal) } : {}),
        ...(Number.isFinite(Number(seg.situationalBonus)) ? { situationalBonus: Number(seg.situationalBonus) } : {}),
        ...(seg.situationalLabel ? { situationalLabel: String(seg.situationalLabel) } : {}),
        ...(Number.isFinite(Number(seg.statusDamageBonus)) && Number(seg.statusDamageBonus) !== 0 ? { statusDamageBonus: Number(seg.statusDamageBonus) } : {}),
        critMultiplier: Number(seg.critMultiplier) || 1,
        saveMultiplier: Number(seg.saveMultiplier) || 1,
        ...(seg.resisted ? { resisted: Number(seg.resisted) } : {}),
        amount: Number(seg.amount) || 0,
        source: String(seg.source || 'base'),
        ...(seg.conditionLabel ? { conditionLabel: String(seg.conditionLabel) } : {}),
        roll: compactRoll(seg.roll),
      })),
      totalDamage: Number(target.totalDamage) || 0,
      woundBreakdown: plainObject(target.woundBreakdown)
        ? { B: Number(target.woundBreakdown.B) || 0, L: Number(target.woundBreakdown.L) || 0, A: Number(target.woundBreakdown.A) || 0 }
        : { B: 0, L: 0, A: 0 },
      primaryWoundType: VALID_WOUND_TYPES.has(target.primaryWoundType) ? target.primaryWoundType : 'L',
      healing: target.healing ? {
        label: String(target.healing.label || '治疗'),
        formula: String(target.healing.formula || ''),
        woundType: VALID_WOUND_TYPES.has(target.healing.woundType) ? target.healing.woundType : 'L',
        amount: Number(target.healing.amount) || 0,
        roll: compactRoll(target.healing.roll),
      } : null,
      totalHealing: Number(target.totalHealing) || 0,
      conditionalTriggers: (target.conditionalTriggers || []).map(item => clone(item)),
      applyStatuses: (target.applyStatuses || []).map(op => clone(op)),
      removeStatuses: (target.removeStatuses || []).map(op => clone(op)),
      skipped: target.skipped === true,
      appliedDamage: null,
      appliedHealing: null,
      beforeHealth: null,
      afterHealth: null,
      appliedStatuses: [],
      removedStatuses: [],
      statusWarnings: [],
    })),
    terrain: terrainData,
    resolvedAt,
    resolvedBy: resolvedBy ? clone(resolvedBy) : null,
  };
}

export function formatActionSummaryText(resolutionData) {
  const casterName = resolutionData?.caster?.name || '施放者';
  const actionName = resolutionData?.action?.name || '技能';
  const targets = Array.isArray(resolutionData?.targets) ? resolutionData.targets : [];
  const targetNames = targets.map(item => String(item?.targetName || item?.tokenId || item?.targetId || '').trim()).filter(Boolean);
  const targetPart = targetNames.length === 1
    ? ` → ${targetNames[0]}`
    : targetNames.length > 1
      ? ` → ${targetNames.slice(0, 2).join('、')}${targetNames.length > 2 ? `等 ${targetNames.length} 个目标` : ''}`
      : ' · 无目标';
  const status = resolutionData?.status;
  const statusText = status === 'pending'
    ? '（待 GM 审批）'
    : status === 'dismissed'
      ? (resolutionData?.resourcesRefunded ? '（已取消 · 已返还资源）' : '（已取消）')
      : status === 'reverted'
        ? (resolutionData?.resourcesRefunded ? '（已撤回 · 已返还资源）' : '（已撤回）')
        : '（已结算）';
  if (targets[0]?.maneuver) {
    const note = status === 'applied' && !targets[0].skipped ? targets[0].maneuver.note : '';
    return `${casterName}${targetPart} · 【${actionName}】${statusText} ${note}`.trim();
  }
  return `${casterName}${targetPart} · 施放【${actionName}】${statusText}`.trim();
}

function readSpellSlotCurrentMax(actor, level, ruleset, casting = null) {
  const key = String(level);
  if (typeof ruleset?.actor?.derive === 'function') {
    try {
      const info = ruleset.actor.derive(actor, { effects: actor?.effects || [] })?.spellcasting;
      if (info?.migrationRequired || !casting && info?.sources?.length > 1) return { current: 0, max: 0, unavailable: true };
      if (casting) {
        const source = info?.sources?.find(s => s.id === casting.castingSourceId);
        const pool = casting.poolId ? source?.pools.find(p => p.id === casting.poolId) : source;
        if (!pool || source.period !== casting.period) return { current: 0, max: 0, unavailable: true };
        return pool.spellSlots[level];
      }
      const slot = info?.spellSlots?.[level];
      if (slot) return { current: finiteNonNegativeInt(slot.current, 0), max: finiteNonNegativeInt(slot.max, 0) };
    } catch { /* fallback to raw */ }
  }
  if (casting) return { current: 0, max: 0, unavailable: true };
  const baseMax = finiteNonNegativeInt(actor?.system?.spellcasting?.spellSlots?.[key]?.max, 0);
  const rt = actor?.system?.runtime?.spellSlots?.[key];
  const max = rt?.maxOverride != null ? finiteNonNegativeInt(rt.maxOverride, baseMax) : baseMax;
  const current = Math.min(max, finiteNonNegativeInt(rt?.current, max));
  return { current, max };
}

function readActorResourceCurrentMax(actor, resourceId, ruleset) {
  if (typeof ruleset?.actor?.derive === 'function') {
    try {
      const res = ruleset.actor.derive(actor, { effects: actor?.effects || [] })?.resources
        ?.find(item => String(item?.id) === String(resourceId));
      if (res) return { current: Math.max(0, Number(res.current) || 0), max: Math.max(0, Number(res.max) || 0), name: res.name || resourceId };
    } catch { /* fallback to raw */ }
  }
  const custom = (actor?.system?.runtime?.customResources || []).find(item => String(item?.id) === String(resourceId));
  if (custom) return { current: Math.max(0, Number(custom.current) || 0), max: Math.max(0, Number(custom.max) || 0), name: custom.name || resourceId };
  const builtIn = (actor?.system?.resources || []).find(item => String(item?.id) === String(resourceId));
  if (builtIn) {
    const rt = actor?.system?.runtime?.resources?.[resourceId];
    const max = rt?.maxOverride != null ? finiteNonNegativeInt(rt.maxOverride, builtIn.max) : finiteNonNegativeInt(builtIn.max, 0);
    return { current: Math.max(0, Number(rt?.current ?? max) || 0), max, name: builtIn.name || resourceId };
  }
  return null;
}

export function resolveActionAmmoSpec(action) {
  if (!action || typeof action !== 'object') return null;
  if (action.cost?.type === 'ammo') {
    return normalizeAmmoSpec({
      itemId: action.cost.itemId,
      itemName: action.cost.itemName || (action.cost.label && action.cost.label !== '弹药' ? action.cost.label : ''),
      perShot: action.cost.perShot ?? action.cost.amount ?? 1,
      infinite: action.cost.infinite === true,
    }, { allowEmpty: true });
  }
  if (action.ammo && typeof action.ammo === 'object') {
    return normalizeAmmoSpec(action.ammo, { allowEmpty: false });
  }
  return null;
}

export function inspectActionResourceCost(action, casterActor = null, {
  ruleset = null,
  casting = null,
  worldSettings = null,
  perShotOverride = null,
  forceInfiniteAmmo = false,
} = {}) {
  const ammoSpec = resolveActionAmmoSpec(action);
  if (ammoSpec) {
    const perShot = perShotOverride !== null && perShotOverride !== undefined && Number(perShotOverride) >= 1
      ? Math.max(1, Math.floor(Number(perShotOverride)))
      : ammoSpec.perShot;
    const matched = casterActor ? findActorAmmoItem(casterActor, ammoSpec) : null;
    const current = matched ? finiteNonNegativeInt(matched.quantity, 0) : 0;
    const infinite = forceInfiniteAmmo === true || matched?.unlimited === true || isInfiniteAmmoEnabled({ ammoSpec, worldSettings });
    const label = matched?.name || ammoSpec.itemName || action?.cost?.label || '弹药';
    return {
      type: 'ammo',
      spellLevel: null,
      resourceId: null,
      itemId: matched?.id ? String(matched.id) : (ammoSpec.itemId || ''),
      itemName: matched?.name || ammoSpec.itemName || '弹药',
      amount: perShot,
      perShot,
      label,
      current,
      max: Math.max(current, perShot),
      infinite,
      sufficient: infinite || current >= perShot,
    };
  }
  const cost = action?.cost;
  if (!cost || typeof cost !== 'object') return null;
  const type = String(cost.type || '');
  if (type === 'spellSlot') {
    const spellLevel = Number(cost.spellLevel);
    if (!Number.isInteger(spellLevel) || spellLevel < 1 || spellLevel > 9) return null;
    const amount = Math.max(1, Math.floor(Number(cost.amount ?? 1) || 1));
    const slot = casterActor ? readSpellSlotCurrentMax(casterActor, spellLevel, ruleset, casting) : { current: 0, max: 0 };
    return {
      type: 'spellSlot',
      ...(casting || {}),
      spellLevel,
      resourceId: null,
      amount,
      label: cost.label || `${spellLevel} 环法术位`,
      current: slot.current,
      max: slot.max,
      sufficient: slot.current >= amount,
    };
  }
  if (type === 'resource' && cost.resourceId) {
    const amount = Math.max(1, Math.floor(Number(cost.amount ?? 1) || 1));
    const info = casterActor ? readActorResourceCurrentMax(casterActor, cost.resourceId, ruleset) : null;
    const current = info ? info.current : 0;
    const max = info ? info.max : 0;
    return {
      type: 'resource',
      spellLevel: null,
      resourceId: String(cost.resourceId),
      amount,
      label: cost.label || info?.name || String(cost.resourceId),
      current,
      max,
      sufficient: current >= amount,
    };
  }
  return null;
}

function syncEntitySystemMirror(state, world, scene) {
  state.preferences.entitySystem = {
    ...(plainObject(state.preferences.entitySystem) ? state.preferences.entitySystem : {}),
    schemaVersion: 4,
    statusDefinitions: clone(world.statusDefinitions || []),
    actors: clone(world.actors || []),
    tokens: clone(scene.tokens || []),
  };
}

export function consumeCasterResourceInState(rawState, {
  casting = null,
  casterTokenId = null,
  casterActorId = null,
  action = null,
  force = false,
  ruleset = null,
  perShotOverride = null,
  forceInfiniteAmmo = false,
} = {}) {
  const state = clone(rawState);
  const world = state?.preferences?.worldV2;
  if (!plainObject(world) || !Array.isArray(world.scenes)) {
    throw Object.assign(new Error('World 尚未初始化'), { code: 'world_v2_required' });
  }
  const scene = world.scenes.find(item => String(item?.id) === String(world.activeSceneId));
  if (!scene) throw Object.assign(new Error('活动场景不存在'), { code: 'scene_not_found' });

  const token = casterTokenId
    ? (scene.tokens || []).find(item => String(item?.id) === String(casterTokenId)) || null
    : null;
  let actor = null;
  let actorLink = true;
  if (token) {
    actorLink = token.actorLink !== false;
    try {
      actor = clone(resolveTokenActor({ ...world, activeSceneId: scene.id }, token.id, { ruleset })?.actor || null);
    } catch {
      actor = null;
    }
  }
  if (!actor && casterActorId) {
    const base = (world.actors || []).find(item => String(item?.id) === String(casterActorId));
    if (base) actor = clone(base);
  }

  const check = inspectActionResourceCost(action, actor, {
    ruleset,
    casting,
    worldSettings: world.settings || null,
    perShotOverride,
    forceInfiniteAmmo,
  });
  if (!check) return { state, resourceConsumed: null };
  if (!actor) {
    if (force || check.infinite) return { state, resourceConsumed: null };
    throw Object.assign(new Error(`${check.label}不足（找不到施放者角色）`), { code: 'insufficient_resource' });
  }
  if (!check.sufficient && !force) {
    const errMsg = check.type === 'ammo'
      ? `${check.label}不足（当前 ${check.current}，需要 ${check.amount}）`
      : `${check.label}不足（当前 ${check.current}/${check.max}）`;
    throw Object.assign(
      new Error(errMsg),
      { code: 'insufficient_resource', resource: check },
    );
  }

  const beforeCurrent = check.current;
  const deductAmount = check.infinite ? 0 : Math.min(beforeCurrent, check.amount);
  let afterCurrent = beforeCurrent;
  if (deductAmount > 0) {
    if (check.type === 'ammo') {
      const targetItem = findActorAmmoItem(actor, { itemId: check.itemId, itemName: check.itemName });
      if (targetItem) {
        const nextQty = Math.max(0, finiteNonNegativeInt(targetItem.quantity, 0) - deductAmount);
        const result = performActorOperation(actor, { type: 'item.upsert', item: { ...targetItem, quantity: nextQty } }, { ruleset });
        if (result?.changed) {
          afterCurrent = nextQty;
          if (token) {
            writeResolvedActorBack({ world, scene, token, actor, ruleset });
          } else {
            const idx = (world.actors || []).findIndex(item => String(item?.id) === String(actor.id));
            if (idx >= 0) world.actors[idx] = actor;
          }
          syncEntitySystemMirror(state, world, scene);
        }
      }
    } else {
      const op = check.type === 'spellSlot'
        ? casting ? { ...casting, type: 'casting.spend', spellId: action.id, level: check.spellLevel }
          : { type: 'spellSlot.step', level: check.spellLevel, amount: -deductAmount }
        : { type: 'resource.step', resourceId: check.resourceId, amount: -deductAmount };
      const result = performActorOperation(actor, op, { ruleset });
      if (result?.changed) {
        afterCurrent = Number.isFinite(Number(result.value)) ? Number(result.value) : Math.max(0, beforeCurrent - deductAmount);
        if (token) {
          writeResolvedActorBack({ world, scene, token, actor, ruleset });
        } else {
          const idx = (world.actors || []).findIndex(item => String(item?.id) === String(actor.id));
          if (idx >= 0) world.actors[idx] = actor;
        }
        syncEntitySystemMirror(state, world, scene);
      }
    }
  }

  const resourceConsumed = {
    casterTokenId: token ? String(token.id) : null,
    casterActorId: String(token?.actorId || actor.id || ''),
    actorLink,
    type: check.type,
    ...(check.type === 'spellSlot' ? { spellLevel: check.spellLevel } : {}),
    ...(casting && check.type === 'spellSlot' ? { ...casting, spellId: action.id } : {}),
    ...(check.type === 'resource' ? { resourceId: check.resourceId } : {}),
    ...(check.type === 'ammo' ? {
      itemId: check.itemId,
      itemName: check.itemName,
      perShot: check.perShot,
      deducted: beforeCurrent - afterCurrent,
      ...(check.infinite ? { infinite: true } : {}),
    } : {}),
    amount: check.amount,
    label: check.label,
    beforeCurrent,
    afterCurrent,
    max: check.max,
    ...(force && !check.sufficient ? { forced: true } : {}),
  };
  return { state, resourceConsumed };
}

export function refundCasterResourceInState(rawState, resourceConsumed, { ruleset = null } = {}) {
  const state = clone(rawState);
  if (!plainObject(resourceConsumed)) return { state, refunded: false, refundAmount: 0 };
  const world = state?.preferences?.worldV2;
  if (!plainObject(world) || !Array.isArray(world.scenes)) return { state, refunded: false, refundAmount: 0 };
  const scene = world.scenes.find(item => String(item?.id) === String(world.activeSceneId)) || world.scenes[0];
  if (!scene) return { state, refunded: false, refundAmount: 0 };

  if (resourceConsumed.infinite === true) return { state, refunded: true, refundAmount: 0 };
  const actualSpent = Math.max(0, Number(resourceConsumed.beforeCurrent) - Number(resourceConsumed.afterCurrent));
  const requested = Number.isFinite(actualSpent)
    ? (resourceConsumed.forced || resourceConsumed.type === 'ammo' ? actualSpent : Math.max(actualSpent, finiteNonNegativeInt(resourceConsumed.amount, 0)))
    : finiteNonNegativeInt(resourceConsumed.amount, 0);
  if (requested <= 0) return { state, refunded: true, refundAmount: 0 };

  const token = resourceConsumed.casterTokenId
    ? (scene.tokens || []).find(item => String(item?.id) === String(resourceConsumed.casterTokenId)) || null
    : null;
  if (resourceConsumed.quickSpell && (!token || token.actorId !== resourceConsumed.casterActorId
    || (token.actorLink !== false) !== resourceConsumed.actorLink)) throw new Error('施法者已变化，无法返还法术位');
  let actor = null;
  if (token) {
    try {
      actor = clone(resolveTokenActor({ ...world, activeSceneId: scene.id }, token.id, { ruleset })?.actor || null);
    } catch {
      actor = null;
    }
  }
  if (!actor && resourceConsumed.casterActorId) {
    const base = (world.actors || []).find(item => String(item?.id) === String(resourceConsumed.casterActorId));
    if (base) actor = clone(base);
  }
  if (!actor) return { state, refunded: false, refundAmount: 0 };

  if (resourceConsumed.type === 'ammo') {
    const targetItem = findActorAmmoItem(actor, { itemId: resourceConsumed.itemId, itemName: resourceConsumed.itemName });
    if (!targetItem) return { state, refunded: false, refundAmount: 0 };
    const curQty = finiteNonNegativeInt(targetItem.quantity, 0);
    const nextQty = curQty + requested;
    const result = performActorOperation(actor, { type: 'item.upsert', item: { ...targetItem, quantity: nextQty } }, { ruleset });
    if (result?.changed) {
      if (token) writeResolvedActorBack({ world, scene, token, actor, ruleset });
      else {
        const idx = (world.actors || []).findIndex(item => String(item?.id) === String(actor.id));
        if (idx >= 0) world.actors[idx] = actor;
      }
      syncEntitySystemMirror(state, world, scene);
    }
    return { state, refunded: true, refundAmount: requested, beforeCurrent: curQty, afterCurrent: nextQty };
  }

  let beforeCurrent = 0;
  let effectiveMax = 0;
  if (resourceConsumed.type === 'spellSlot') {
    const info = readSpellSlotCurrentMax(actor, resourceConsumed.spellLevel, ruleset,
      resourceConsumed.castingSourceId ? resourceConsumed : null);
    if (info.unavailable) return { state, refunded: false, refundAmount: 0 };
    beforeCurrent = info.current;
    effectiveMax = info.max;
  } else if (resourceConsumed.type === 'resource' && resourceConsumed.resourceId) {
    const info = readActorResourceCurrentMax(actor, resourceConsumed.resourceId, ruleset);
    if (!info) return { state, refunded: false, refundAmount: 0 };
    beforeCurrent = info.current;
    effectiveMax = info.max;
  } else {
    return { state, refunded: false, refundAmount: 0 };
  }

  const refundAmount = effectiveMax > 0 ? Math.max(0, Math.min(requested, effectiveMax - beforeCurrent)) : requested;
  if (refundAmount > 0) {
    const op = resourceConsumed.type === 'spellSlot'
      ? resourceConsumed.castingSourceId
        ? { ...resourceConsumed, type: 'casting.refund', level: resourceConsumed.spellLevel }
        : { type: 'spellSlot.step', level: resourceConsumed.spellLevel, amount: refundAmount }
      : { type: 'resource.step', resourceId: resourceConsumed.resourceId, amount: refundAmount };
    const result = performActorOperation(actor, op, { ruleset });
    if (!result?.changed) return { state, refunded: false, refundAmount: 0 };
    if (result?.changed) {
      if (token) {
        writeResolvedActorBack({ world, scene, token, actor, ruleset });
      } else {
        const idx = (world.actors || []).findIndex(item => String(item?.id) === String(actor.id));
        if (idx >= 0) world.actors[idx] = actor;
      }
      syncEntitySystemMirror(state, world, scene);
    }
  }

  return {
    state,
    refunded: true,
    refundAmount,
    beforeCurrent,
    afterCurrent: beforeCurrent + refundAmount,
  };
}

export function normalizeTargetOverrides(rawOverrides) {
  const map = new Map();
  if (!rawOverrides) return map;
  const entries = Array.isArray(rawOverrides)
    ? rawOverrides.map(item => [String(item?.targetId ?? item?.tokenId ?? ''), item])
    : plainObject(rawOverrides)
      ? Object.entries(rawOverrides)
      : [];
  for (const [key, raw] of entries) {
    const id = String(key || '').trim();
    if (!id || !plainObject(raw)) continue;
    const entry = {};
    if (typeof raw.skip === 'boolean') entry.skip = raw.skip;
    if (raw.damage !== undefined && raw.damage !== null && raw.damage !== '') {
      entry.damage = finiteNonNegativeInt(raw.damage, 0);
    }
    if (raw.healing !== undefined && raw.healing !== null && raw.healing !== '') {
      entry.healing = finiteNonNegativeInt(raw.healing, 0);
    }
    if (typeof raw.woundType === 'string' && VALID_WOUND_TYPES.has(raw.woundType.toUpperCase())) {
      entry.woundType = raw.woundType.toUpperCase();
    }
    if (Array.isArray(raw.applyStatuses)) entry.applyStatuses = clone(raw.applyStatuses.slice(0, 12));
    if (Array.isArray(raw.removeStatuses)) entry.removeStatuses = clone(raw.removeStatuses.slice(0, 12));
    map.set(id, entry);
  }
  return map;
}

function resolveStatusScope(definition, token) {
  const scopes = Array.isArray(definition?.scopes) ? definition.scopes : ['actor'];
  const supportsActor = scopes.includes('actor');
  const supportsToken = scopes.includes('token');
  if (token?.actorLink === false) {
    if (supportsActor) return { scope: 'syntheticActor', targetId: String(token.id) };
    if (supportsToken) return { scope: 'token', targetId: String(token.id) };
    return null;
  }
  if (supportsActor) return { scope: 'actor', targetId: String(token.actorId) };
  if (supportsToken) return { scope: 'token', targetId: String(token.id) };
  return null;
}

function writeResolvedActorBack({ world, scene, token, actor, ruleset }) {
  if (token.actorLink === false) {
    const baseActor = (world.actors || []).find(item => String(item?.id) === String(token.actorId));
    if (!baseActor) return false;
    const fromResolved = ruleset?.actor?.instances?.fromResolved;
    if (typeof fromResolved === 'function') {
      token.actorDelta = fromResolved(baseActor, actor, { currentDelta: token.actorDelta || {} });
    } else {
      token.actorDelta = {
        ...(plainObject(token.actorDelta) ? clone(token.actorDelta) : {}),
        system: clone(actor.system || {}),
        effects: clone(Array.isArray(actor.effects) ? actor.effects : []),
      };
    }
    return true;
  }
  const idx = (world.actors || []).findIndex(item => String(item?.id) === String(token.actorId));
  if (idx < 0) return false;
  world.actors[idx] = actor;
  return true;
}

/**
 * 原子化将结算结果应用到 World state 的克隆副本上：
 * 扣血/治疗、Buff 增删（带持续轮数接入回合递减）、可选地形破坏（复用 commitDamageEvent）。
 */
export function applyActionResolutionToState(rawState, rawResolution, {
  now = new Date().toISOString(),
  ruleset = null,
  mapPackage = null,
  source = { role: 'gm' },
  targetOverrides = null,
  applyTerrain = undefined,
  resolvedBy = null,
} = {}) {
  const state = clone(rawState);
  const world = state?.preferences?.worldV2;
  if (!plainObject(world) || !Array.isArray(world.scenes)) {
    throw Object.assign(new Error('World 尚未初始化'), { code: 'world_v2_required' });
  }
  const activeSceneIndex = world.scenes.findIndex(item => String(item?.id) === String(world.activeSceneId));
  if (activeSceneIndex < 0) {
    throw Object.assign(new Error('活动场景不存在'), { code: 'scene_not_found' });
  }
  const scene = world.scenes[activeSceneIndex];
  const resolution = clone(rawResolution);
  const overrides = normalizeTargetOverrides(targetOverrides);
  if (resolution.quickSpell && resolution.sceneId !== scene.id) throw new Error('请返回施法场景后再结算');
  const maneuver = prepareManeuver(resolution, world, scene, overrides, ruleset);
  const statusDefs = getStatusDefinitions({ statusDefinitions: world.statusDefinitions || [] });
  const defById = new Map(statusDefs.map(def => [String(def.id), def]));

  const summary = {
    appliedTargets: 0,
    skippedTargets: 0,
    totalDamageApplied: 0,
    totalHealingApplied: 0,
    statusesApplied: 0,
    statusesRemoved: 0,
    terrainApplied: false,
    terrainAffectedFeatureIds: [],
  };
  const undoSnapshot = {
    version: 1,
    targets: [],
    resourceConsumed: plainObject(resolution.resourceConsumed) ? clone(resolution.resourceConsumed) : null,
    terrainEventId: null,
  };

  const resolving = [...(resolution.targets || [])];
  if (maneuver?.self) resolving.push(maneuver.self);
  for (const targetEntry of resolving) {
    const tokenId = String(targetEntry.tokenId || targetEntry.targetId || '');
    const override = overrides.get(tokenId) || overrides.get(String(targetEntry.targetId || '')) || {};
    const skip = override.skip === true || (override.skip === undefined && targetEntry.skipped === true);
    targetEntry.skipped = skip;
    if (skip) {
      targetEntry.appliedDamage = 0;
      targetEntry.appliedHealing = 0;
      summary.skippedTargets += 1;
      continue;
    }

    const tokenIndex = (scene.tokens || []).findIndex(item => String(item?.id) === tokenId);
    if (tokenIndex < 0) {
      targetEntry.skipped = true;
      targetEntry.statusWarnings = [...(targetEntry.statusWarnings || []), '目标棋子已不在当前场景'];
      summary.skippedTargets += 1;
      continue;
    }
    const token = scene.tokens[tokenIndex];
    if (resolution.quickSpell && (token.actorId !== targetEntry.actorId || (token.actorLink !== false) !== targetEntry.actorLink))
      throw new Error('法术目标已变化，请重新施放');
    let resolved;
    try {
      resolved = resolveTokenActor({ ...world, activeSceneId: scene.id }, token.id, { ruleset });
    } catch {
      resolved = null;
    }
    if (!resolved?.actor) {
      targetEntry.skipped = true;
      targetEntry.statusWarnings = [...(targetEntry.statusWarnings || []), '找不到目标 Actor'];
      summary.skippedTargets += 1;
      continue;
    }
    const actor = clone(resolved.actor);
    const woundType = override.woundType || (VALID_WOUND_TYPES.has(targetEntry.primaryWoundType) ? targetEntry.primaryWoundType : 'L');
    const desiredDamage = override.damage !== undefined ? override.damage : finiteNonNegativeInt(targetEntry.totalDamage, 0);
    const desiredHealing = override.healing !== undefined ? override.healing : finiteNonNegativeInt(targetEntry.totalHealing, 0);

    let healthChanged = false;
    let beforeHealth = null;
    let afterHealth = null;
    let appliedDamage = 0;
    let appliedHealing = 0;

    if (desiredDamage > 0) {
      const breakdown = plainObject(targetEntry.woundBreakdown) ? targetEntry.woundBreakdown : null;
      const slots = breakdown
        ? ['B', 'L', 'A']
          .map(slot => [slot, finiteNonNegativeInt(breakdown[slot], 0)])
          .filter(([, amount]) => amount > 0)
        : [];
      const useMultiSlot = override.damage === undefined && slots.length > 1;
      if (useMultiSlot) {
        for (const [slot, amount] of slots) {
          const dmgRes = performActorOperation(actor, {
            type: 'health.damage',
            amount,
            damageType: slot,
          }, { ruleset });
          beforeHealth ||= dmgRes.before || null;
          afterHealth = dmgRes.value || afterHealth;
          appliedDamage += Number(dmgRes.applied) || 0;
          healthChanged ||= Boolean(dmgRes.changed);
        }
      } else {
        const singleType = override.damage === undefined && slots.length === 1
          ? slots[0][0]
          : woundType;
        const dmgRes = performActorOperation(actor, {
          type: 'health.damage',
          amount: desiredDamage,
          damageType: singleType,
        }, { ruleset });
        beforeHealth ||= dmgRes.before || null;
        afterHealth = dmgRes.value || afterHealth;
        appliedDamage = Number(dmgRes.applied) || 0;
        healthChanged ||= Boolean(dmgRes.changed);
      }
    }

    if (desiredHealing > 0) {
      const healType = override.woundType || (VALID_WOUND_TYPES.has(targetEntry.healing?.woundType) ? targetEntry.healing.woundType : woundType);
      const healRes = performActorOperation(actor, {
        type: 'health.healing',
        amount: desiredHealing,
        damageType: healType,
      }, { ruleset });
      beforeHealth ||= healRes.before || null;
      afterHealth = healRes.value || afterHealth;
      appliedHealing = Number(healRes.applied) || 0;
      healthChanged ||= Boolean(healRes.changed);
    }

    if (healthChanged) {
      writeResolvedActorBack({ world, scene, token, actor, ruleset });
    }

    let healthDelta = null;
    let woundDelta = null;
    if (healthChanged && beforeHealth && afterHealth) {
      const hasWoundMap = (plainObject(afterHealth.wounds) && Object.keys(afterHealth.wounds).length > 0)
        || (plainObject(beforeHealth.wounds) && Object.keys(beforeHealth.wounds).length > 0);
      if (hasWoundMap || (afterHealth.mode && afterHealth.mode !== 'hp' && afterHealth.mode !== 'simple')) {
        const beforeWounds = plainObject(beforeHealth.wounds) ? beforeHealth.wounds : beforeHealth;
        const afterWounds = plainObject(afterHealth.wounds) ? afterHealth.wounds : afterHealth;
        const runtimeWoundKeys = plainObject(actor.system?.runtime?.health?.wounds)
          ? Object.keys(actor.system.runtime.health.wounds)
          : [];
        const keys = [...new Set([
          ...runtimeWoundKeys,
          ...(plainObject(afterHealth.wounds) ? Object.keys(afterHealth.wounds) : []),
          ...(plainObject(beforeHealth.wounds) ? Object.keys(beforeHealth.wounds) : []),
        ])];
        if (keys.length) {
          const map = {};
          for (const key of keys) {
            map[key] = (Number(afterWounds[key]) || 0) - (Number(beforeWounds[key]) || 0);
          }
          woundDelta = map;
        }
      }
      if (!woundDelta) {
        healthDelta = {
          current: (Number(afterHealth.current) || 0) - (Number(beforeHealth.current) || 0),
          temp: (Number(afterHealth.temp) || 0) - (Number(beforeHealth.temp) || 0),
          nonlethal: (Number(afterHealth.nonlethal) || 0) - (Number(beforeHealth.nonlethal) || 0),
        };
      }
    }

    targetEntry.beforeHealth = beforeHealth ? describeHealth(beforeHealth, { ruleset }).summary : null;
    targetEntry.afterHealth = afterHealth ? describeHealth(afterHealth, { ruleset }).summary : null;
    targetEntry.appliedDamage = override.damage !== undefined ? desiredDamage : appliedDamage;
    targetEntry.appliedHealing = override.healing !== undefined ? desiredHealing : appliedHealing;
    if (override.damage !== undefined) targetEntry.totalDamage = override.damage;
    if (override.healing !== undefined) targetEntry.totalHealing = override.healing;
    targetEntry.primaryWoundType = woundType;
    summary.appliedTargets += 1;
    summary.totalDamageApplied += appliedDamage;
    summary.totalHealingApplied += appliedHealing;

    // 同步 Buff 增删（复用 reduceStatusOperation，自动带 duration 接入 combat.advance）
    const applyOps = override.applyStatuses !== undefined ? override.applyStatuses : (targetEntry.applyStatuses || []);
    const removeOps = override.removeStatuses !== undefined ? override.removeStatuses : (targetEntry.removeStatuses || []);
    const warnings = [];
    const appliedStatuses = [];
    const removedStatuses = [];
    const undoAppliedStatusIds = [];
    const undoRemovedStatuses = [];

    let entityState = {
      schemaVersion: 4,
      statusDefinitions: world.statusDefinitions || [],
      actors: world.actors || [],
      tokens: scene.tokens || [],
    };

    const readTargetEffects = spec => {
      if (spec.scope === 'actor') {
        return entityState.actors.find(item => String(item?.id) === spec.targetId)?.effects || [];
      }
      const tok = entityState.tokens.find(item => String(item?.id) === spec.targetId);
      return spec.scope === 'syntheticActor' ? (tok?.actorDelta?.effects || []) : (tok?.effects || []);
    };

    for (const op of applyOps) {
      const statusId = String(op?.statusId || '').trim();
      const def = defById.get(statusId);
      if (!def) {
        warnings.push(`状态定义不存在：${statusId}`);
        continue;
      }
      const targetSpec = resolveStatusScope(def, token);
      if (!targetSpec) {
        warnings.push(`状态 ${statusId} 不适用于该目标类型`);
        continue;
      }
      const existingBefore = readTargetEffects(targetSpec).find(fx => String(fx?.definitionId || fx?.statusId) === statusId) || null;
      const stacksBefore = existingBefore ? Math.max(1, Math.floor(Number(existingBefore.stacks) || 1)) : 0;
      const durationBefore = existingBefore?.duration ? clone(existingBefore.duration) : null;
      const duration = op.duration && Number(op.duration.value) > 0
        ? { unit: op.duration.unit === 'turns' ? 'turns' : 'rounds', initial: Math.floor(Number(op.duration.value)), remaining: Math.floor(Number(op.duration.value)) }
        : undefined;
      try {
        const reduced = reduceStatusOperation(entityState, {
          type: 'status.apply',
          target: targetSpec,
          statusId,
          stacks: Math.max(1, Math.min(99, Math.floor(Number(op.stacks) || 1))),
          ...(duration ? { duration } : {}),
          ...(op.note ? { note: String(op.note) } : {}),
          source: { ...source, actionId: resolution.action?.id || null, resolutionId: resolution.resolutionId || null },
        }, { now, source });
        entityState = reduced.state;
        world.actors = entityState.actors;
        scene.tokens = entityState.tokens;
        const afterEffect = readTargetEffects(targetSpec).find(fx => String(fx?.definitionId || fx?.statusId) === statusId) || null;
        if ((resolution.quickSpell || maneuver) && existingBefore && afterEffect) {
          if (duration && duration.remaining >= (afterEffect.duration?.remaining || 0)) afterEffect.duration = duration;
          afterEffect.source = { ...source, actionId: resolution.action.id, resolutionId: resolution.resolutionId };
        }
        const stacksAfter = afterEffect ? Math.max(1, Math.floor(Number(afterEffect.stacks) || 1)) : stacksBefore;
        undoAppliedStatusIds.push({
          scope: targetSpec.scope,
          targetId: targetSpec.targetId,
          statusId,
          effectId: afterEffect?.id ? String(afterEffect.id) : null,
          resolutionId: resolution.resolutionId || null,
          createdNew: !existingBefore,
          ...((resolution.quickSpell || maneuver) && existingBefore ? { previous: clone(existingBefore) } : {}),
          stackedDelta: Math.max(0, stacksAfter - stacksBefore),
          stacksBefore,
          ...(durationBefore ? { durationBefore } : {}),
        });
        appliedStatuses.push({
          statusId,
          label: def.label || def.name || statusId,
          stacks: Math.max(1, Math.floor(Number(op.stacks) || 1)),
          ...(duration ? { duration: { unit: duration.unit, remaining: duration.remaining } } : {}),
        });
        summary.statusesApplied += 1;
      } catch (error) {
        warnings.push(`施加状态 ${statusId} 失败：${error?.message || error}`);
      }
    }

    for (const op of removeOps) {
      const statusId = String(op?.statusId || '').trim();
      const def = defById.get(statusId);
      if (!def) {
        warnings.push(`状态定义不存在：${statusId}`);
        continue;
      }
      const targetSpec = resolveStatusScope(def, token);
      if (!targetSpec) continue;
      const existingBefore = readTargetEffects(targetSpec).find(fx => String(fx?.definitionId || fx?.statusId) === statusId) || null;
      try {
        const reduced = reduceStatusOperation(entityState, {
          type: 'status.remove',
          target: targetSpec,
          statusId,
        }, { now, source });
        entityState = reduced.state;
        world.actors = entityState.actors;
        scene.tokens = entityState.tokens;
        if (existingBefore) {
          undoRemovedStatuses.push({
            scope: targetSpec.scope,
            targetId: targetSpec.targetId,
            statusId,
            stacks: Math.max(1, Math.floor(Number(existingBefore.stacks) || 1)),
            ...(existingBefore.duration ? { duration: clone(existingBefore.duration) } : {}),
            ...(existingBefore.note ? { note: String(existingBefore.note) } : {}),
            ...(existingBefore.source ? { source: clone(existingBefore.source) } : {}),
            effectId: existingBefore.id ? String(existingBefore.id) : null,
          });
        }
        removedStatuses.push({ statusId, label: def.label || def.name || statusId });
        summary.statusesRemoved += 1;
      } catch (error) {
        warnings.push(`移除状态 ${statusId} 失败：${error?.message || error}`);
      }
    }

    targetEntry.appliedStatuses = appliedStatuses;
    targetEntry.removedStatuses = removedStatuses;
    targetEntry.statusWarnings = warnings;
    undoSnapshot.targets.push({
      tokenId,
      ...(token.actorId ? { actorId: String(token.actorId) } : {}),
      actorLink: token.actorLink !== false,
      appliedDamage: targetEntry.appliedDamage,
      appliedHealing: targetEntry.appliedHealing,
      woundBreakdown: plainObject(targetEntry.woundBreakdown) ? clone(targetEntry.woundBreakdown) : { B: 0, L: 0, A: 0 },
      ...(healthDelta ? { healthDelta } : {}),
      ...(woundDelta ? { woundDelta } : {}),
      appliedStatusIds: undoAppliedStatusIds,
      removedStatuses: undoRemovedStatuses,
    });
  }

  if (maneuver) {
    undoSnapshot.maneuver = settleManeuver(state, world, scene, maneuver, ruleset, mapPackage, writeResolvedActorBack);
    if (state.preferences.entitySystem) state.preferences.entitySystem.statusDefinitions = clone(world.statusDefinitions);
  }
  // 可选地形破坏（复用 createDamagePreview + commitDamageEvent 权威链路）
  const shouldApplyTerrain = applyTerrain === undefined
    ? resolution.terrain?.enabled === true
    : applyTerrain === true;
  if (shouldApplyTerrain && resolution.terrain?.areaSnapshot && Array.isArray(mapPackage?.features)) {
    const areaSnapshot = {
      ...resolution.terrain.areaSnapshot,
      destructionEnabled: true,
    };
    const preview = createDamagePreview(areaSnapshot, mapPackage.features, areaSnapshot.destructionTargets || null, mapPackage);
    const hasChanges = (preview.objectIds?.length || 0) > 0
      || (preview.clipHits?.length || 0) > 0
      || Boolean(preview.craterPolygon);
    if (hasChanges) {
      const beforeEvents = { sceneEvents: Array.isArray(scene.sceneEvents) ? scene.sceneEvents : [] };
      const afterEvents = commitDamageEvent(beforeEvents, areaSnapshot, preview);
      if (afterEvents !== beforeEvents) {
        const appendedEvent = afterEvents.sceneEvents[afterEvents.sceneEvents.length - 1] || null;
        scene.sceneEvents = afterEvents.sceneEvents;
        state.sceneEvents = clone(scene.sceneEvents);
        resolution.terrain.applied = true;
        resolution.terrain.affectedFeatureIds = [...(preview.featureIds || [])];
        if (appendedEvent?.id) {
          resolution.terrain.eventId = String(appendedEvent.id);
          undoSnapshot.terrainEventId = String(appendedEvent.id);
        }
        summary.terrainApplied = true;
        summary.terrainAffectedFeatureIds = [...(preview.featureIds || [])];
      }
    }
  } else if (applyTerrain === false && resolution.terrain) {
    resolution.terrain.applied = false;
  }

  if (resolution.quickSpell) {
    if (resolution.targets.some(t => t.statusWarnings?.length)) throw new Error('法术目标或状态已变化，无法完整结算');
    if (!resolution.targets.length && resolution.automation !== 'manual' && !summary.terrainApplied) throw new Error('范围内没有可破坏的地形');
    undoSnapshot.spellSceneId = scene.id;
    if (undoSnapshot.terrainEventId) undoSnapshot.terrainCreatedAt = scene.sceneEvents.at(-1)?.createdAt;
  }
  // 同步 runtime mirror
  syncEntitySystemMirror(state, world, scene);

  resolution.undoSnapshot = undoSnapshot;
  resolution.status = 'applied';
  resolution.resolvedAt = String(now);
  resolution.resolvedBy = resolvedBy ? clone(resolvedBy) : clone(source || null);

  return { state, resolution, summary };
}

/**
 * 逆向撤回一条已结算（status === 'applied'）的战斗日志行为：
 * - 按健康差量精确恢复 HP / 临时 HP / 非致命伤或 B/L/A 伤势槽（保留后续回合其他伤害）；
 * - 优先按 source.resolutionId 移除本次施加的状态，并恢复本次移除的状态；
 * - 若存在 terrainEventId，从 scene.sceneEvents / state.sceneEvents（及兼容 damageEvents）移除对应事件；
 * - 若 refundResources === true 且存在 resourceConsumed，返还施放者资源（上限不超过有效 max）。
 */
export function revertActionResolutionInState(rawState, rawResolution, {
  refundResources = true,
  now = new Date().toISOString(),
  ruleset = null,
  revertedBy = null,
} = {}) {
  if (!plainObject(rawResolution) || rawResolution.status !== 'applied') {
    throw Object.assign(
      new Error(`战报当前状态为 ${rawResolution?.status || '未知'}，无法撤回`),
      { code: 'resolution_not_applied' },
    );
  }
  const state = clone(rawState);
  const world = state?.preferences?.worldV2;
  if (!plainObject(world) || !Array.isArray(world.scenes)) {
    throw Object.assign(new Error('World 尚未初始化'), { code: 'world_v2_required' });
  }
  const scene = world.scenes.find(item => String(item?.id) === String(world.activeSceneId));
  if (!scene) throw Object.assign(new Error('活动场景不存在'), { code: 'scene_not_found' });

  const resolution = clone(rawResolution);
  const undo = plainObject(resolution.undoSnapshot) ? resolution.undoSnapshot : {};
  if (undo.maneuver) {
    for (const snap of undo.targets) {
      const token = scene.tokens.find(t => t.id === snap.tokenId);
      if (!token || token.actorId !== snap.actorId || (token.actorLink !== false) !== snap.actorLink)
        throw new Error('战技目标已变化，无法完整撤销');
    }
    undoManeuver(world, scene, undo.maneuver, ruleset, writeResolvedActorBack);
  }
  if (undo.areaSceneId || undo.spellSceneId) {
    const last = scene.sceneEvents?.at(-1);
    if (scene.id !== (undo.areaSceneId || undo.spellSceneId) || (undo.terrainEventId &&
        (last?.id !== undo.terrainEventId || last?.createdAt !== undo.terrainCreatedAt))) {
      throw new Error('场景或破坏历史已改变，请先返回原场景并撤销后续破坏');
    }
    for (const target of undo.targets) {
      const token = scene.tokens.find(t => t.id === target.tokenId);
      if (!token || token.actorId !== target.actorId || (token.actorLink !== false) !== target.actorLink) throw new Error('受伤棋子已改变，无法完整撤销');
    }
    for (const fall of undo.falls || []) {
      const token = scene.tokens.find(t => t.id === fall.tokenId);
      if (!token || token.x !== fall.x || token.y !== fall.y || token.floorId !== fall.toFloorId
          || token.elevationMeters !== fall.targetElevationMeters) throw new Error('坠落棋子已移动，无法完整撤销');
      for (const key of ['floorId', 'elevationMeters']) {
        if (fall[key] == null) delete token[key];
        else token[key] = fall[key];
      }
    }
  }
  const resolutionId = String(resolution.resolutionId || '');
  const summary = {
    revertedTargets: 0,
    statusesRemoved: 0,
    statusesRestored: 0,
    terrainReverted: false,
    resourcesRefunded: false,
    refundAmount: 0,
  };

  for (const snap of (Array.isArray(undo.targets) ? undo.targets : [])) {
    const tokenId = String(snap?.tokenId || '');
    const token = tokenId ? (scene.tokens || []).find(item => String(item?.id) === tokenId) || null : null;
    if (!token) continue;
    let resolved = null;
    try {
      resolved = resolveTokenActor({ ...world, activeSceneId: scene.id }, token.id, { ruleset });
    } catch {
      resolved = null;
    }
    if (!resolved?.actor) continue;
    const actor = clone(resolved.actor);
    let actorDirty = false;

    const rtHealth = actor.system?.runtime?.health;
    if (rtHealth && plainObject(rtHealth)) {
      if (plainObject(snap.woundDelta) && rtHealth.wounds && plainObject(rtHealth.wounds)) {
        const nextWounds = { ...rtHealth.wounds };
        let woundChanged = false;
        for (const [key, rawDelta] of Object.entries(snap.woundDelta)) {
          const delta = Number(rawDelta) || 0;
          if (delta === 0) continue;
          nextWounds[key] = Math.max(0, (Number(nextWounds[key]) || 0) - delta);
          woundChanged = true;
        }
        if (woundChanged) {
          rtHealth.wounds = nextWounds;
          actorDirty = true;
        }
      } else if (plainObject(snap.healthDelta)) {
        const dCur = Number(snap.healthDelta.current) || 0;
        const dTemp = Number(snap.healthDelta.temp) || 0;
        const dNon = Number(snap.healthDelta.nonlethal) || 0;
        if (dCur !== 0 || dTemp !== 0 || dNon !== 0) {
          let maxHp = Number(actor.system?.runtime?.health?.maxOverride ?? actor.system?.health?.max);
          if (typeof ruleset?.actor?.derive === 'function') {
            try {
              const derivedMax = ruleset.actor.derive(actor, { effects: actor.effects || [] })?.health?.max;
              if (Number.isFinite(Number(derivedMax))) maxHp = Number(derivedMax);
            } catch { /* keep fallback max */ }
          }
          const minHp = rtHealth.mode === 'simple' ? 0 : -10_000;
          const capHp = Number.isFinite(maxHp) ? maxHp : 10_000;
          if (dCur !== 0) {
            rtHealth.current = Math.max(minHp, Math.min(capHp, (Number(rtHealth.current) || 0) - dCur));
          }
          if (rtHealth.temp !== undefined && dTemp !== 0) {
            rtHealth.temp = Math.max(0, (Number(rtHealth.temp) || 0) - dTemp);
          }
          if (rtHealth.nonlethal !== undefined && dNon !== 0) {
            rtHealth.nonlethal = Math.max(0, (Number(rtHealth.nonlethal) || 0) - dNon);
          }
          actorDirty = true;
        }
      }
    }

    if (actorDirty) {
      writeResolvedActorBack({ world, scene, token, actor, ruleset });
    }

    const getEffectsArray = (scope, targetId) => {
      if (scope === 'actor') {
        const target = (world.actors || []).find(item => String(item?.id) === String(targetId));
        if (!target) return null;
        target.effects = Array.isArray(target.effects) ? target.effects : [];
        return target.effects;
      }
      const targetTok = (scene.tokens || []).find(item => String(item?.id) === String(targetId));
      if (!targetTok) return null;
      if (scope === 'syntheticActor') {
        targetTok.actorDelta = plainObject(targetTok.actorDelta) ? targetTok.actorDelta : {};
        targetTok.actorDelta.effects = Array.isArray(targetTok.actorDelta.effects) ? targetTok.actorDelta.effects : [];
        return targetTok.actorDelta.effects;
      }
      targetTok.effects = Array.isArray(targetTok.effects) ? targetTok.effects : [];
      return targetTok.effects;
    };

    for (const appliedFx of (Array.isArray(snap.appliedStatusIds) ? snap.appliedStatusIds : [])) {
      const effects = getEffectsArray(appliedFx.scope, appliedFx.targetId);
      if (!effects) continue;
      let idx = -1;
      if (resolutionId) {
        idx = effects.findIndex(fx => String(fx?.source?.resolutionId || '') === resolutionId && String(fx?.definitionId || fx?.statusId) === String(appliedFx.statusId));
      }
      if (idx < 0 && appliedFx.effectId) {
        idx = effects.findIndex(fx => String(fx?.id || '') === String(appliedFx.effectId));
        if (idx >= 0 && (undo.spellSceneId || undo.maneuver)) throw new Error('同一状态已重新施放，请先撤销后续法术或战技');
      }
      if (idx < 0) continue;
      if (appliedFx.previous) {
        effects[idx] = clone(appliedFx.previous);
        summary.statusesRestored += 1;
      } else if (appliedFx.createdNew !== false) {
        effects.splice(idx, 1);
        summary.statusesRemoved += 1;
      } else if (appliedFx.stackedDelta > 0) {
        const nextStacks = Math.max(1, (Number(effects[idx].stacks) || 1) - Number(appliedFx.stackedDelta));
        effects[idx].stacks = nextStacks;
        if (appliedFx.durationBefore) effects[idx].duration = clone(appliedFx.durationBefore);
        summary.statusesRemoved += 1;
      }
    }

    for (const removedFx of (Array.isArray(snap.removedStatuses) ? snap.removedStatuses : [])) {
      const effects = getEffectsArray(removedFx.scope, removedFx.targetId);
      if (!effects) continue;
      const already = effects.some(fx => String(fx?.definitionId || fx?.statusId) === String(removedFx.statusId));
      if (already) continue;
      effects.push({
        id: removedFx.effectId || `effect-restored-${removedFx.statusId}-${resolutionId || Date.now()}`,
        definitionId: removedFx.statusId,
        stacks: Math.max(1, Math.floor(Number(removedFx.stacks) || 1)),
        enabled: true,
        note: removedFx.note || '',
        source: removedFx.source ? clone(removedFx.source) : { role: 'gm', restoredFromUndo: resolutionId },
        createdAt: String(now),
        ...(removedFx.duration ? { duration: clone(removedFx.duration) } : {}),
      });
      summary.statusesRestored += 1;
    }

    summary.revertedTargets += 1;
  }

  const terrainEventId = undo.terrainEventId || resolution.terrain?.eventId || null;
  if (terrainEventId) {
    const beforeLen = Array.isArray(scene.sceneEvents) ? scene.sceneEvents.length : 0;
    if (Array.isArray(scene.sceneEvents)) {
      if (undo.areaSceneId) Object.assign(scene, undoLastSceneEvent(scene));
      else scene.sceneEvents = scene.sceneEvents.filter(ev => String(ev?.id || '') !== String(terrainEventId));
      if (scene.sceneEvents.length !== beforeLen) {
        state.sceneEvents = clone(scene.sceneEvents);
        summary.terrainReverted = true;
      }
    }
    if (Array.isArray(state.damageEvents)) {
      const prevDamageLen = state.damageEvents.length;
      state.damageEvents = state.damageEvents.filter(ev => String(ev?.id || '') !== String(terrainEventId));
      if (state.damageEvents.length !== prevDamageLen) summary.terrainReverted = true;
    }
    if (resolution.terrain) resolution.terrain.applied = false;
  }

  const consumed = undo.resourceConsumed || resolution.resourceConsumed || null;
  let nextState = state;
  if (refundResources === true && consumed) {
    const refunded = refundCasterResourceInState(nextState, consumed, { ruleset });
    nextState = refunded.state;
    summary.resourcesRefunded = refunded.refunded;
    summary.refundAmount = refunded.refundAmount;
    resolution.resourcesRefunded = refunded.refunded;
  } else {
    resolution.resourcesRefunded = false;
  }

  const nextWorld = nextState.preferences.worldV2;
  const nextScene = nextWorld.scenes.find(item => String(item?.id) === String(nextWorld.activeSceneId)) || nextWorld.scenes[0];
  if (nextScene) syncEntitySystemMirror(nextState, nextWorld, nextScene);

  resolution.status = 'reverted';
  resolution.revertedAt = String(now);
  resolution.revertedBy = revertedBy ? clone(revertedBy) : null;

  return { state: nextState, resolution, summary };
}
