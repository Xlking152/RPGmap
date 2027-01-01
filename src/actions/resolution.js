import { assertMeleeReach } from './targeting.js';
import { performActorOperation } from '../actor/model.js';
import { refundTurnAction } from '../combat/action-budget.js';
import { MAX_DEFINITIONS } from '../status/model.js';
import { installDefenseBasis } from './reaction-defense.js';
import { findActorAmmoItem, isInfiniteAmmoEnabled, normalizeAmmoSpec } from '../actor/weapon-ammo.js';
import { describeHealth } from '../health/model.js';
import { commitDamageEvent, createDamagePreview, undoLastSceneEvent } from '../engine/state.js';
import { getStatusDefinitions, reduceStatusOperation, resolveActorEffects, resolveStatuses } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { bindWorldRules, missingOperationCapability } from '../ruleset/context.js';
import { ACTION_COST_TYPES, ACTION_WOUND_TYPES } from './model.js';
import { beginFields, undoLanding } from '../scene/field-session.js';
import { checkTerrainUndo } from '../scene/environment-change.js';
import { prepareManeuver, settleManeuver, undoManeuver } from './maneuver-effects.js';
import { checkAreaPath, commitActionArea } from './area-impact.js';
import { resolveGroundRequest } from './spell-cast.js';
import { applySpellField, undoSpellField } from '../scene/spell-field-plan.js';
import { inspectAttackTemporaryCost, listAttackResources, overCapRefundOperation } from './attack-temporary-cost.js';
import { actionHealthTypes } from './health-types.js';

const clone = structuredClone;
const VALID_WOUND_TYPES = new Set(ACTION_WOUND_TYPES);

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
    rolls: Array.isArray(roll.rolls) ? roll.rolls.slice() : [],
    keptRolls: Array.isArray(roll.keptRolls) ? roll.keptRolls.slice() : [],
    ...(roll.metamagic && { metamagic: clone(roll.metamagic) }),
    evaluation: roll.evaluation ? clone(roll.evaluation) : null,
  };
}

function compactCheck(check) {
  if (!check || typeof check !== 'object') return null;
  return {
    kind: String(check.kind || 'none'),
    ...(check.attackType ? { attackType: String(check.attackType) } : {}),
    ...(check.hand && {hand:check.hand,weaponName:check.weaponName}),
    ...(check.saveAbility ? { saveAbility: String(check.saveAbility) } : {}),
    ...(check.saveOutcome ? { saveOutcome: String(check.saveOutcome) } : {}),
    ...(check.saveSucceeded !== undefined ? { saveSucceeded: check.saveSucceeded === true } : {}),
    hit: check.hit === true,
    isCrit: check.isCrit === true,
    ...(check.criticalEffects?.length && {criticalEffects:clone(check.criticalEffects)}),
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
    ...(check.riderSaves?.length && {riderSaves:clone(check.riderSaves)}),
    ...(Number.isFinite(Number(check.confirmModifier)) ? { confirmModifier: Number(check.confirmModifier) } : {}),
    outcome: String(check.outcome || ''),
    label: String(check.label || ''),
    ...(check.initialSave && {initialSave:clone(check.initialSave)}),
    ...(check.manyshot && { manyshot:true }),
    ...(check.image && { image:clone(check.image) }),
    ...(check.ride && {ride:clone(check.ride)}),
    ...(check.aidDefense && {aidDefense:clone(check.aidDefense)}),
    ...(check.concealment && { concealment:clone(check.concealment) }),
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
  temporaryCost = null,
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
    ...(terrain?.impacts && { impacts: clone(terrain.impacts), destructionTier: terrain.destructionTier }),
  };

  const data = {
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
    ...(situationalModifiers || temporaryCost ? { situationalModifiers: {
      ...clone(situationalModifiers),
      ...(temporaryCost && { resourceCost: {
        resourceId: temporaryCost.resourceId, label: temporaryCost.label, amount: temporaryCost.amount,
        ...(temporaryCost.free && { free: true }),
      } }),
    } } : {}),
    resourceConsumed: null,
    resourcesRefunded: false,
    caster: caster ? clone(caster) : null,
    targeting: {
      mode: targeting?.mode || action.targeting.mode,
      ...(Number.isFinite(targeting?.meleeReach)&&{meleeReach:targeting.meleeReach}),
      targetIds: Array.isArray(targeting?.targetIds) ? [...targeting.targetIds] : [],
      sizeMeters: action.targeting.sizeMeters,
      ...(targeting?.path && { path: clone(targeting.path) }),
    },
    ...(targeting?.review && { gmNotes: ['本击新开破口后的波及请交 GM 裁定。'] }),
    targets: (targets || []).map(target => ({
      targetId: String(target.targetId),
      tokenId: String(target.tokenId || target.targetId),
      ...(target.actorId ? { actorId: String(target.actorId) } : {}),
      targetName: String(target.targetName || target.targetId),
      actorLink: target.actorLink !== false,
      check: compactCheck(target.check),
      ...(target.tacticalSources ? { tacticalSources: clone(target.tacticalSources) } : {}),
      ...(target.tacticalNotes?.length ? { tacticalNotes: target.tacticalNotes.map(String) } : {}),
      ...(target.unresolvedDR?.length ? { unresolvedDR: target.unresolvedDR.map(String) } : {}),
      ...(target.nonlethalDamage ? { nonlethalDamage: Number(target.nonlethalDamage) } : {}),
      ...(target.maneuver ? { maneuver:clone(target.maneuver) } : {}),
      ...(target.attackChecks ? { attackChecks: target.attackChecks.map(compactCheck) } : {}),
      ...(target.spellChecks ? { spellChecks: target.spellChecks.map(compactCheck) } : {}),
      ...(target.immune && { immune: target.immune }),
      ...(target.srCheck ? { srCheck: { natural: Number(target.srCheck.natural), total: Number(target.srCheck.total), passed: target.srCheck.passed === true,
        ...(target.srCheck.penetration && { penetration: target.srCheck.penetration }) } } : {}),
      damageSegments: (target.damageSegments || []).map(seg => ({
        label: String(seg.label || '伤害'),
        formula: String(seg.formula || ''),
        damageType: String(seg.damageType || ''),
        woundType: VALID_WOUND_TYPES.has(seg.woundType) ? seg.woundType : 'L',
        rawTotal: Number(seg.rawTotal) || 0,
        ...(seg.criticalTotals ? { criticalTotals: seg.criticalTotals.map(Number) } : {}),
        ...(seg.criticalDice ? { criticalDice: seg.criticalDice.map(dice => dice.map(Number)) } : {}),
        ...(seg.protection && { protection: clone(seg.protection) }),
        ...(seg.smite && { smite: clone(seg.smite) }),
        ...(seg.reduced ? { reduced: Number(seg.reduced) } : {}),
        ...(seg.minimumDamage ? { minimumDamage: true } : {}),
        ...(Number.isFinite(Number(seg.baseTotal)) ? { baseTotal: Number(seg.baseTotal) } : {}),
        ...(Number.isFinite(Number(seg.situationalBonus)) ? { situationalBonus: Number(seg.situationalBonus) } : {}),
        ...(seg.situationalLabel ? { situationalLabel: String(seg.situationalLabel) } : {}),
        ...(Number.isFinite(Number(seg.statusDamageBonus)) && Number(seg.statusDamageBonus) !== 0 ? { statusDamageBonus: Number(seg.statusDamageBonus) } : {}),
        ...(seg.criticalExtra && { criticalExtra: seg.criticalExtra }),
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
      ...(target.clearNonlethal && { clearNonlethal: true }),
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
  data.targets.forEach((target, index) => installDefenseBasis(target, targets[index]));
  return data;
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
  const reaction = resolutionData.reactionWindow;
  const extra = resolutionData.turnAction?.forced ? ` · 强制执行 · ${resolutionData.turnAction.warning}` : '';
  const statusText = (status === 'pending'
    ? reaction && !reaction.closed ? '（等待反应）' : '（待 GM 审批）'
    : status === 'dismissed'
      ? (resolutionData?.resourcesRefunded ? '（已取消 · 已返还资源）' : '（已取消）')
      : status === 'reverted'
        ? (resolutionData?.resourcesRefunded ? '（已撤回 · 已返还资源）' : '（已撤回）')
        : reaction?.countered ? '（已反制）' : '（已结算）') + extra;
  if (resolutionData.ground) return casterName+' · '+actionName+statusText+' · '+resolutionData.ground.summary;
  if (resolutionData.environmentReport) {
    const {features,lights,areaMeters,landings=[]}=resolutionData.environmentReport;
    const falls=landings.map(f=>f.name+' 从 '+(f.fromLabel||f.fromFloorId)+' 落至 '+(f.toLabel||f.toFloorId)+'（'+f.fallHeightMeters+' 米，伤害待裁定）');
    return [actionName+statusText,features+' 项 · '+areaMeters+' 平方米',lights?'灯光 '+lights+' 处':'',...falls].filter(Boolean).join(' · ');
  }
  if (resolutionData.stabilization) return `${casterName} · ${targets[0]?.check?.label || '稳定检定'}${statusText}`;
  if (resolutionData.directWeapon) {
    const strikes = targets[0]?.attackChecks;
    const summary = strikes ? ` · ${strikes.length} 击命中 ${strikes.filter(c => c.hit).length}` : '';
    return `${casterName}${targetPart} · 【${actionName}】${statusText}${summary}`;
  }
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

function readActorResourceCurrentMax(actor, resourceId, ruleset, effects) {
  const find = rows => Array.isArray(rows) && rows.find(item => String(item?.id) === String(resourceId));
  if (typeof ruleset?.actor?.derive === 'function') {
    try {
      const res = find(ruleset.actor.derive(actor, { effects: effects ?? actor?.effects ?? [] })?.resources);
      if (res) return { current: Math.max(0, Number(res.current) || 0), max: Math.max(0, Number(res.max) || 0), name: res.name || resourceId };
    } catch { /* fallback to raw */ }
  }
  const custom = find(actor?.system?.runtime?.customResources);
  if (custom) return { current: Math.max(0, Number(custom.current) || 0), max: Math.max(0, Number(custom.max) || 0), name: custom.name || resourceId };
  const builtIn = find(actor?.system?.resources);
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

function blockedCost(blocked = 'unsupported_action_cost') {
  return {
    type: 'unsupported', sufficient: false, blocked,
    label: blocked === 'ruleset_capability_missing' ? '当前规则未提供此项资源操作' : '不支持自动结算此项费用',
  };
}

function checkCostCapability(ruleset, type) {
  if (missingOperationCapability(ruleset, type === 'ammo' ? 'item.upsert' : type)) {
    return blockedCost('ruleset_capability_missing');
  }
}

export function inspectActionResourceCost(action, casterActor = null, {
  ruleset = null,
  casting = null,
  worldSettings = null,
  perShotOverride = null,
  forceInfiniteAmmo = false,
} = {}) {
  const cost = action?.cost;
  const type = String(cost?.type ?? '');
  if (type && !ACTION_COST_TYPES.includes(type)) return blockedCost();
  const spellLevel = Number(cost?.spellLevel);
  if (type === 'spellSlot' && (!Number.isInteger(spellLevel) || spellLevel < 0 || spellLevel > 9
    || cost.spellLevel == null || cost.spellLevel === '')) return blockedCost();
  if (type === 'resource' && !String(cost.resourceId ?? '').trim()) return blockedCost();
  const ammoSpec = resolveActionAmmoSpec(action);
  if (ammoSpec) {
    const perShot = perShotOverride !== null && perShotOverride !== undefined && Number(perShotOverride) >= 1
      ? Math.max(1, Math.floor(Number(perShotOverride)))
      : ammoSpec.perShot;
    const matched = casterActor ? findActorAmmoItem(casterActor, ammoSpec) : null;
    const current = matched ? finiteNonNegativeInt(matched.quantity, 0) : 0;
    const infinite = forceInfiniteAmmo === true || matched?.unlimited === true || isInfiniteAmmoEnabled({ ammoSpec, worldSettings });
    const denied = !infinite && checkCostCapability(ruleset, 'ammo');
    if (denied) return denied;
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
  if (!type || type === 'none' || type === 'action' || type === 'spellSlot' && !spellLevel) return null;
  const denied = checkCostCapability(ruleset, type);
  if (denied) return denied;
  const amount = Math.max(1, Math.floor(Number(cost.amount ?? 1) || 1));
  if (type === 'spellSlot') {
    const slot = casterActor ? readSpellSlotCurrentMax(casterActor, spellLevel, ruleset, casting) : { current: 0, max: 0 };
    return {
      ...(casting || {}),
      type,
      spellLevel,
      resourceId: null,
      amount,
      label: cost.label || `${spellLevel} 环法术位`,
      current: slot?.current ?? 0,
      max: slot?.max ?? 0,
      sufficient: slot?.current >= amount,
    };
  }
  const info = casterActor ? readActorResourceCurrentMax(casterActor, cost.resourceId, ruleset) : null;
  const current = info?.current ?? 0;
  return {
    type, spellLevel: null, resourceId: String(cost.resourceId), amount,
    label: cost.label || info?.name || String(cost.resourceId),
    current, max: info?.max ?? 0, sufficient: current >= amount,
  };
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

function rejectBlockedCost(check) {
  if (check?.blocked) throw Object.assign(new Error(check.label), { code: check.blocked });
}

function costFailed(refund) {
  throw Object.assign(new Error(refund ? '资源返还失败' : '资源扣除失败'), {
    code: refund ? 'resource_refund_failed' : 'resource_payment_failed',
  });
}

function readCostBalance(actor, cost, ruleset, effects) {
  if (cost.type === 'ammo') {
    // A receipt refers to the actual stack. Only older receipts may lack its id.
    const item = findActorAmmoItem(actor, cost.itemId ? { itemId: cost.itemId } : cost);
    return item && { current: finiteNonNegativeInt(item.quantity), item };
  }
  if (cost.type === 'spellSlot') {
    return readSpellSlotCurrentMax(actor, cost.spellLevel, ruleset, cost.castingSourceId ? cost : null);
  }
  if (cost.type === 'resource' && cost.resourceId) return readActorResourceCurrentMax(actor, cost.resourceId, ruleset, effects);
  return null;
}

// Mutate only the caller's detached state. A reported success is insufficient if
// the adapter or Token delta did not persist the exact debit or credit.
function changeCost({ state, world, scene, token, actor, ruleset, effects, restore }, cost, before, delta, casting) {
  const refund = delta > 0;
  const after = before + delta;
  let operation;
  if (cost.type === 'ammo') {
    const item = readCostBalance(actor, cost, ruleset)?.item;
    if (!item) costFailed(refund);
    operation = { type: 'item.upsert', item: { ...item, quantity: after } };
  } else if (cost.type === 'spellSlot') {
    operation = casting
      ? { ...casting, type: refund ? 'casting.refund' : 'casting.spend', level: cost.spellLevel }
      : { type: 'spellSlot.step', level: cost.spellLevel, amount: delta };
  } else {
    operation = restore ?? { type: 'resource.step', resourceId: cost.resourceId, amount: delta };
  }
  const scope = world.ruleset && bindWorldRules(world, ruleset);
  const result = performActorOperation(actor, operation, { ruleset, scope, token, effects });
  if (result?.changed !== true || result.blocked || !writeResolvedActorBack({ world, scene, token, actor, ruleset })) {
    costFailed(refund);
  }
  const saved = token ? resolveTokenActor(world, token.id, { ruleset }).actor : actor;
  const balance = readCostBalance(saved, cost, ruleset, effects);
  if (balance?.unavailable || balance?.current !== after) costFailed(refund);
  syncEntitySystemMirror(state, world, scene);
}

function attackResourceContext({ world, token, actor, ruleset }) {
  const { statuses: effects } = resolveStatuses({
    schemaVersion: 4, actors: [actor], tokens: [token], statusDefinitions: world.statusDefinitions || [],
  }, { actor, token, ruleset });
  return { token, effects, ruleset, derived: ruleset.actor.derive(actor, { effects }) };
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
  temporaryCost = null,
  waiveCost = false,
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
  const actor = token
    ? resolveTokenActor(world, token.id, { ruleset }).actor
    : casterActorId && (world.actors || []).find(item => String(item?.id) === String(casterActorId));

  let check = inspectActionResourceCost(action, actor, {
    ruleset,
    casting,
    worldSettings: world.settings || null,
    perShotOverride,
    forceInfiniteAmmo,
  });
  if (!check && temporaryCost == null) return { state, resourceConsumed: null };
  rejectBlockedCost(check);
  if (casterTokenId && (!token || casterActorId && String(casterActorId) !== String(token.actorId))) costFailed(false);
  if (temporaryCost != null && (!actor || !token)) costFailed(false);
  if (!actor) {
    if (force || check.infinite) return { state, resourceConsumed: null };
    throw Object.assign(new Error(`${check.label}不足（找不到施放者角色）`), { code: 'insufficient_resource' });
  }
  const input = { state, world, scene, token, actor, ruleset };
  const context = temporaryCost == null ? null : attackResourceContext(input);
  const extra = context && inspectAttackTemporaryCost(temporaryCost, actor, {
    ...context, baseCost: check, consumeResource: !waiveCost, forceConsume: force,
  });
  if (extra?.blocked) throw Object.assign(new Error(extra.blocked), { code: extra.code });
  if (waiveCost) return { state, resourceConsumed: null, temporaryCost: extra };

  // Both debits share the same detached state. If the second adapter fails
  // or cannot produce the exact balance, neither change can be committed.
  // Receipts already include the token id and link state. Keep the original
  // compact resource scope on disk and validate both bindings on refund.
  const rows = extra && listAttackResources(actor, { ruleset, derived: context.derived });
  if (extra && check?.type === 'resource') {
    const primary = rows.find(row => row.id === check.resourceId);
    if (!primary) costFailed(false);
    input.effects = context.effects;
    check = { ...check, current: primary.current, max: primary.max, sufficient: primary.current >= check.amount,
      resourceScope: primary.scope };
  }
  const receipt = check && payCost(input, check, force, casting && { ...casting, spellId: action.id });
  if (!extra) return { state, resourceConsumed: receipt };
  const current = receipt?.resourceId === extra.resourceId ? receipt.afterCurrent : extra.current;
  const paid = payCost({ ...input, effects: context.effects }, {
    ...extra, current, sufficient: current >= extra.amount, resourceScope: rows.find(row => row.id === extra.resourceId).scope,
  }, force);
  Object.assign(paid, { temporary: true, deducted: paid.beforeCurrent - paid.afterCurrent });
  if (receipt) receipt.temporaryCost = paid;
  return { state, resourceConsumed: receipt || paid, temporaryCost: extra };
}

function payCost(input, check, force, casting) {
  const { token, actor } = input;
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
  const afterCurrent = beforeCurrent - deductAmount;
  if (deductAmount > 0) {
    changeCost(input, check, beforeCurrent, -deductAmount, casting);
  }

  return {
    casterTokenId: token ? String(token.id) : null,
    casterActorId: String(token?.actorId || actor.id || ''),
    actorLink: token?.actorLink !== false,
    type: check.type,
    ...(check.type === 'spellSlot' ? { spellLevel: check.spellLevel } : {}),
    ...(casting && check.type === 'spellSlot' ? casting : {}),
    ...(check.type === 'resource' ? { resourceId: check.resourceId,
      ...(force && !check.sufficient && { deducted: beforeCurrent - afterCurrent }) } : {}),
    ...(check.resourceScope && { resourceScope: check.resourceScope }),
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
}

// Reserve "next attack" effects along with ammunition / spell slots when
// the die is rolled. A GM-pending attack cannot be used to repeat the bonus.
function changeAttackCharges(state, receipt, ruleset, refund) {
  const world = state.preferences.worldV2;
  const scene = world.scenes.find(s => s.id === world.activeSceneId);
  const token = scene?.tokens.find(t => t.id === receipt.casterTokenId);
  const conflict = () => { throw Object.assign(new Error('攻击者或下一击状态已经改变，请核对后重试'), {code:'attack_charge_conflict'}); };
  if (!token || token.actorId !== receipt.casterActorId || (token.actorLink !== false) !== receipt.actorLink) conflict();
  const actor = clone(resolveTokenActor(world, token.id, {ruleset}).actor);
  for (const {effectId, resolutionId} of receipt.attackCharges) {
    const fx = actor.effects.find(item => item.id === effectId && item.source?.resolutionId === resolutionId);
    // Never resurrect an expired or manually removed effect on refund.
    if (refund && (!fx || fx.duration?.remaining === 0)) continue;
    const pool = fx?.source?.pool;
    if (pool?.kind !== 'strike' || pool.remaining !== (refund ? 0 : 1)) conflict();
    pool.remaining = refund ? 1 : 0;
  }
  if (!writeResolvedActorBack({world, scene, token, actor, ruleset})) conflict();
  syncEntitySystemMirror(state, world, scene);
}

export function spendAttackCharges(paid, casterTokenId, ledger, ruleset) {
  const charges = ledger?.get('strike');
  if (!charges?.length || !ruleset?.combat?.attackCharges) return;
  const world = paid.state.preferences.worldV2;
  const token = world.scenes.find(s => s.id === world.activeSceneId).tokens.find(t => t.id === casterTokenId);
  paid.resourceConsumed ||= { type:'strike', label:'下一次攻击', amount:1, beforeCurrent:1, afterCurrent:0,
    casterTokenId, casterActorId:token.actorId, actorLink:token.actorLink !== false };
  paid.resourceConsumed.attackCharges = charges;
  changeAttackCharges(paid.state, paid.resourceConsumed, ruleset, false);
}

// Continuations use the original caster effect. Reserve a charge or time
// immediately, just like a slot. Only the latest use can be refunded.
export function spendRepeat(state, tokenId, use, targets, ruleset, refund = false) {
  const world = state.preferences.worldV2;
  const scene = world.scenes.find(s => s.id === world.activeSceneId);
  const token = scene?.tokens.find(t => t.id === tokenId);
  const conflict = () => { throw Object.assign(new Error('续用次数或施法者已经变化，请先撤回后续使用'), {code:'spell_repeat_conflict'}); };
  if (!token || refund && (token.actorId !== use.casterActorId || (token.actorLink !== false) !== use.actorLink)) conflict();
  const actor = clone(resolveTokenActor(world,token.id,{ruleset}).actor);
  const fx = actor.effects.find(e => e.id === use.id && e.source?.resolutionId === use.repeatOf);
  if (refund && (!fx || fx.duration?.remaining === 0 && !use.spentRounds)) return;
  const pool = fx?.source?.pool;
  if (pool?.kind !== 'repeat' || pool.remaining !== (refund ? use.afterCurrent : use.remaining)) conflict();
  const cost = pool.unlimited ? 0 : 1;
  if (pool.unlimited && (pool.serial||0) !== use.serial + Number(refund)) conflict();
  const spentRounds = pool.timeCost && fx.duration ? Math.min(pool.timeCost,fx.duration.remaining) : 0;
  if (refund && use.spentRounds && !fx.duration) conflict();
  const receipt = { type:'repeat', label:pool.unlimited?'续用':'续用次数', amount:cost, casterTokenId:tokenId, casterActorId:token.actorId,
    actorLink:token.actorLink !== false, id:use.id, repeatOf:use.repeatOf, beforeCurrent:pool.remaining,
    afterCurrent:pool.remaining-cost, lastRound:pool.lastRound, ...(pool.unique && { used:pool.used || [] }),
    ...(pool.priorTarget && {priorTarget:pool.priorTarget}), ...(spentRounds && {spentRounds}),
    ...(pool.unlimited && {serial:pool.serial||0}) };
  if (refund) {
    pool.remaining = use.beforeCurrent;
    pool.lastRound = use.lastRound;
    if (pool.unique) pool.used = use.used;
    if (use.priorTarget) pool.priorTarget = use.priorTarget;
    if (pool.unlimited) pool.serial--;
    if (use.spentRounds) fx.duration.remaining = Math.min(fx.duration.initial,fx.duration.remaining+use.spentRounds);
  } else {
    pool.remaining -= cost;
    if (pool.unlimited) pool.serial=(pool.serial||0)+1;
    if (pool.priorTarget) pool.priorTarget = targets[0];
    if (spentRounds) {
      fx.duration.remaining-=spentRounds;
      if (!fx.duration.remaining) pool.remaining=receipt.afterCurrent=0;
    }
    pool.lastRound = use.round;
    if (pool.unique) pool.used = [...(pool.used || []),...targets];
  }
  if (!writeResolvedActorBack({world,scene,token,actor,ruleset})) conflict();
  syncEntitySystemMirror(state,world,scene);
  return receipt;
}

export function refundCasterResourceInState(rawState, resourceConsumed, { ruleset = null } = {}) {
  const state = clone(rawState);
  if (!plainObject(resourceConsumed)) return { state, refunded: false, refundAmount: 0 };
  const world = state?.preferences?.worldV2;
  if (!plainObject(world) || !Array.isArray(world.scenes)) return { state, refunded: false, refundAmount: 0 };
  const scene = world.scenes.find(item => String(item?.id) === String(world.activeSceneId)) || world.scenes[0];
  if (!scene) return { state, refunded: false, refundAmount: 0 };

  if (world.ruleset) bindWorldRules(world, ruleset);
  const input = { state, world, scene, ruleset };
  const extra = resourceConsumed.temporaryCost;
  if (!extra) return refundCost(input, resourceConsumed);
  // Undo the second payment first. An unlimited ammunition stack still
  // leaves an independently refundable resource. Never return a partial
  // refund when one of the saved references has become invalid.
  if (extra.type !== 'resource' || !extra.temporary || !extra.resourceScope ||
      ['casterTokenId', 'casterActorId', 'actorLink'].some(k => extra[k] !== resourceConsumed[k])) costFailed(true);
  const temporary = refundCost(input, extra);
  const primary = refundCost(input, resourceConsumed);
  if (!temporary.refunded || !primary.refunded) costFailed(true);
  return { ...primary, temporaryRefundAmount: temporary.refundAmount };
}

function refundableAmount({ beforeCurrent: before, afterCurrent: after, amount, deducted }) {
  // Old receipts sometimes have only a nominal amount or a deducted count.
  return before != null && after != null
    ? Math.max(0, Number(before) - Number(after))
    : finiteNonNegativeInt(deducted ?? amount);
}

function refundCost({ state, world, scene, ruleset }, resourceConsumed) {
  if (resourceConsumed.attackCharges?.length) {
    changeAttackCharges(state, resourceConsumed, ruleset, true);
    if (resourceConsumed.type === 'strike') return { state, refunded: true, refundAmount: 1 };
  }
  if (resourceConsumed.type === 'repeat') {
    spendRepeat(state,resourceConsumed.casterTokenId,resourceConsumed,null,ruleset,true);
    return {state, refunded:true, refundAmount:1};
  }
  if (resourceConsumed.infinite === true) return { state, refunded: true, refundAmount: 0 };
  const { beforeCurrent: before, afterCurrent: after, casterActorId, actorLink, type } = resourceConsumed;
  const requested = refundableAmount(resourceConsumed);
  if (!Number.isFinite(requested)) costFailed(true);
  if (requested <= 0) return { state, refunded: true, refundAmount: 0 };
  rejectBlockedCost(checkCostCapability(ruleset, type));

  const token = resourceConsumed.casterTokenId
    ? (scene.tokens || []).find(item => String(item?.id) === String(resourceConsumed.casterTokenId)) || null
    : null;
  if (resourceConsumed.resourceScope && !token) costFailed(true);
  if ((resourceConsumed.quickSpell || resourceConsumed.activeCard) && (!token || token.actorId !== casterActorId
    || (token.actorLink !== false) !== actorLink)) throw new Error('施法者已变化，无法返还法术位');
  if (token && casterActorId && String(token.actorId) !== String(casterActorId)) costFailed(true);
  if (actorLink != null && (token?.actorLink !== false) !== actorLink) costFailed(true);
  const actor = token
    ? resolveTokenActor({ ...world, activeSceneId: scene.id }, token.id, { ruleset })?.actor
    : (world.actors || []).find(item => String(item?.id) === String(casterActorId));
  if (!actor) costFailed(true);

  const context = resourceConsumed.resourceScope && attackResourceContext({ world, token, actor, ruleset });
  if (context && !listAttackResources(actor, { ruleset, derived: context.derived }).some(row =>
    row.id === resourceConsumed.resourceId && row.scope === resourceConsumed.resourceScope)) costFailed(true);
  const info = readCostBalance(actor, resourceConsumed, ruleset, context?.effects);
  if (info?.unavailable) return { state, refunded: false, refundAmount: 0 };
  if (!info) costFailed(true);
  const { current: beforeCurrent, max } = info;
  let refundAmount = max > 0 ? Math.max(0, Math.min(requested, max - beforeCurrent)) : requested;
  let restore;
  if (context && refundAmount < requested) {
    if (max === resourceConsumed.max && before > max && beforeCurrent === after) {
      const pool = context.derived.resources.find(row => row.id === resourceConsumed.resourceId);
      restore = overCapRefundOperation(actor, pool, requested, context);
    }
    if (!restore) throw Object.assign(new Error('资源余额或上限已变化，无法完整返还，请先核对资源'), {
      code: 'resource_refund_failed',
    });
    refundAmount = requested;
  }
  if (refundAmount > 0) {
    changeCost({ state, world, scene, token, actor, ruleset, effects: context?.effects, restore }, resourceConsumed, beforeCurrent, refundAmount,
      resourceConsumed.castingSourceId ? resourceConsumed : null);
  }

  return {
    state,
    refunded: true,
    refundAmount,
    beforeCurrent,
    afterCurrent: beforeCurrent + refundAmount,
  };
}

export function closeReactionWindow(data) {
  const reaction = data.reactionWindow;
  if (!reaction) return;
  reaction.closed = true;
  for (const entry of reaction.entries) {
    if (entry.status === 'waiting' || entry.status === 'queued') entry.status = 'skipped';
    delete entry.defenseBasis;
    delete entry.cards;
  }
}

// Only cancellation can settle separate costs independently. Reverting an
// applied action and ordinary programmatic refunds still require one payment.
function pendingRefunds(payment) {
  const { temporaryCost, attackCharges, ...base } = payment;
  const parts = [];
  if (temporaryCost) parts.push(temporaryCost);
  for (const charge of attackCharges || []) parts.push({ ...base, type: 'strike', attackCharges: [charge] });
  if (base.type !== 'strike') parts.push(base);
  return parts;
}

function refundPendingCost(state, part, payer, payment, ruleset) {
  const special = part.type === 'strike' || part.type === 'repeat';
  const amount = refundableAmount(part);
  if (!special && (part.infinite === true || amount === 0)) return { state, refunded: true, refundAmount: 0 };
  const world = state.preferences.worldV2;
  const id = part.casterTokenId || payer?.tokenId;
  if (id) {
    const token = world.scenes.find(s => s.id === world.activeSceneId)?.tokens.find(t => t.id === id);
    if (!token || !world.actors.some(a => a.id === token.actorId) ||
        (payer?.tokenId && payer.tokenId !== id) || (payer?.actorId && payer.actorId !== token.actorId) ||
        (payer?.actorLink != null && payer.actorLink !== (token.actorLink !== false)) ||
        (part.casterActorId && token.actorId !== part.casterActorId) ||
        (part.actorLink != null && part.actorLink !== (token.actorLink !== false))) costFailed(true);
  }
  if (part === payment.temporaryCost && (part.type !== 'resource' || !part.temporary || !part.resourceScope ||
      ['casterTokenId', 'casterActorId', 'actorLink'].some(k => part[k] !== payment[k]))) costFailed(true);
  const paid = refundCasterResourceInState(state, part, { ruleset });
  if (!paid.refunded) costFailed(true);
  return { ...paid, short: !special && paid.refundAmount < amount };
}

function refundResolution(state, data, ruleset, primary = data.resourceConsumed, missing = null) {
  let refunded = false, refundAmount = 0;
  for (const record of [...(data.reactionWindow?.entries || [])].reverse().concat(data)) {
    const payer = record === data ? data.caster : record;
    const turn = record.turnAction;
    const member = turn && state.preferences.combatSystem?.combat?.combatants?.find(c => c.tokenId === turn.tokenId);
    // A pending record can be dismissed after a GM has replaced a combatant.
    // Release the old reservation only while it still belongs to its payer.
    if (member && (!member.actorId || !payer?.actorId || member.actorId === payer.actorId)) refundTurnAction(state, turn);
    const payment = record === data ? primary : record.resourceConsumed;
    if (!payment) continue;
    for (const part of missing ? pendingRefunds(payment) : [payment]) {
      try {
        const paid = missing ? refundPendingCost(state, part, payer, payment, ruleset)
          : refundCasterResourceInState(state, part, { ruleset });
        if (!paid.refunded && data.reactionWindow) costFailed(true);
        state = paid.state;
        refunded ||= paid.refunded && (!missing || paid.refundAmount > 0);
        if (record === data) refundAmount = paid.refundAmount;
        if (paid.short) costFailed(true);
      } catch (error) {
        if (!missing || !['resource_refund_failed', 'attack_charge_conflict', 'spell_repeat_conflict'].includes(error.code)) throw error;
        const who = record === data ? '发起方' : '反应 ' + (data.reactionWindow.entries.indexOf(record) + 1) + ' ';
        const what = part.temporary ? '临时修正资源' :
          ({ ammo: '弹药', spellSlot: '法术位', strike: '下一击次数', repeat: '续用次数' })[part.type] || '资源';
        missing.push(who + '的' + what);
      }
    }
  }
  return { state, refunded, refundAmount };
}

export function dismissResolution(original, raw, { now, ruleset, resolvedBy, source, allowUnrefunded = false }) {
  if (raw?.status !== 'pending') throw new Error('该战报已处理');
  const world = original.preferences.worldV2;
  if (world.ruleset) bindWorldRules(world, ruleset);
  const resolution = clone(raw);
  closeReactionWindow(resolution);
  delete resolution.pendingCastStatuses;
  delete resolution.groundIntent;
  delete resolution.targeting?.path;
  const missing = [];
  const { state, refunded } = refundResolution(clone(original), resolution, ruleset, resolution.resourceConsumed, missing);
  const note = [...new Set(missing)].join('、') + '未能返还，请 GM 手动核对。';
  if (missing.length && !(allowUnrefunded === true && ['gm', 'offline'].includes(source?.role ?? resolvedBy?.role)))
    throw Object.assign(new Error(note), { code: 'resolution_refund_conflict' });
  Object.assign(resolution, { status: 'dismissed', resolvedAt: now, resolvedBy,
    ...(missing.length
      ? { resourcesRefunded: false, refundIncomplete: true, refundNote: note + (refunded ? '其余可退费用已返还。' : '') }
      : refunded && { resourcesRefunded: true, refundNote: '已自动返还消耗资源' }) });
  return { state, resolution };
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
  if (token?.actorLink === false) {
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
  const idx = (world.actors || []).findIndex(item => String(item?.id) === String(token?.actorId ?? actor.id));
  if (idx < 0) return false;
  world.actors[idx] = actor;
  return true;
}

// A token id can outlive the actor or synthetic instance it represented.
// Compare the facts recorded at roll time, or at application time for undo.
// Older messages may omit actorLink, sceneId or an entire caster binding.
function checkResolutionBindings(scene, data, undo = null, refund = true) {
  const changed = () => { throw Object.assign(new Error(undo
    ? '场景或棋子绑定已变化，请恢复原绑定后再撤回'
    : '场景或棋子绑定已变化，请取消战报后重新选择'), {
    code: 'reaction_target_changed',
  }); };
  if (data.sceneId && data.sceneId !== scene.id) changed();
  const check = (row, link = row?.actorLink) => {
    const id = row?.tokenId || row?.targetId;
    if (!id || (!row.actorId && link == null)) return;
    const token = scene.tokens.find(t => t.id === id);
    if (!token || (!undo && token.placement && token.placement !== 'map') ||
        (row.actorId && token.actorId !== row.actorId) ||
        (link != null && (token.actorLink !== false) !== link)) changed();
  };
  for (const row of (undo || data).targets || []) check(row);
  if (!refund) return;
  const payment = undo?.resourceConsumed || data.resourceConsumed;
  const caster = data.caster;
  if (!undo || payment || data.turnAction) {
    check(caster, caster?.actorLink ?? data.reactionWindow?.casterLink ??
      (caster?.tokenId === payment?.casterTokenId ? payment?.actorLink : undefined));
  }
  if (undo) for (const row of data.reactionWindow?.entries || []) {
    if (row.turnAction || row.resourceConsumed) check(row);
  }
}

/**
 * 原子化将结算结果应用到 World state 的克隆副本上：
 * 扣血/治疗、Buff 增删（带持续轮数接入回合递减）、可选地形破坏（复用 commitDamageEvent）。
 */
export function applyActionResolutionToState(rawState, rawResolution, {
  now = new Date().toISOString(),
  ruleset = null,
  mapPackage = null,
  rng,
  source = { role: 'gm' },
  targetOverrides = null,
  applyTerrain = undefined,
  resolvedBy = null,
  groundAvoidIds, groundPlan, reaction,
} = {}) {
  if (rawResolution?.groundIntent) {
    if (applyTerrain!==undefined || normalizeTargetOverrides(targetOverrides).size)
      throw new Error('请单独审批地图施法，不可附加其他目标或破坏。');
    return resolveGroundRequest(rawState,rawResolution,{now,ruleset,mapPackage,source,resolvedBy,rng,groundAvoidIds,reaction});
  }
  if (rawResolution?.ground && !groundPlan) throw new Error('地图施法需要重新预览。');
  const state = clone(rawState);
  const world = state?.preferences?.worldV2;
  if (!plainObject(world) || !Array.isArray(world.scenes)) {
    throw Object.assign(new Error('World 尚未初始化'), { code: 'world_v2_required' });
  }
  if (world.ruleset) bindWorldRules(world, ruleset);
  const activeSceneIndex = world.scenes.findIndex(item => String(item?.id) === String(world.activeSceneId));
  if (activeSceneIndex < 0) {
    throw Object.assign(new Error('活动场景不存在'), { code: 'scene_not_found' });
  }
  const scene = world.scenes[activeSceneIndex];
  const resolution = clone(rawResolution);
  if (resolution.reactionWindow || resolution.directWeapon || resolution.turnAction || resolution.mode === 'gm-review')
    checkResolutionBindings(scene, resolution);
  if(Number.isFinite(resolution.targeting?.meleeReach)&&!resolution.reactionWindow?.countered){
    const get=id=>scene.tokens.find(t=>t.id===id);
    for(const t of resolution.targets)assertMeleeReach(scene,mapPackage,get(resolution.caster?.tokenId),
      get(t.tokenId||t.targetId),resolution.targeting.meleeReach);
  }
  closeReactionWindow(resolution);
  if (resolution.reactionWindow?.countered) {
    resolution.targets = [];
    resolution.terrain = null;
    applyTerrain = false;
  } else if (resolution.pendingCastStatuses) {
    const defs = world.statusDefinitions ||= [];
    for (const def of resolution.pendingCastStatuses) {
      const exists = defs.find(d => d.id === def.id);
      if (exists && JSON.stringify(exists) !== JSON.stringify(def)) throw new Error('反应期间状态定义已变化，请 GM 核对');
      if (!exists) {
        if (defs.length >= MAX_DEFINITIONS) throw new Error('状态定义过多，无法创建法术效果');
        defs.push(def);
      }
    }
  }
  delete resolution.pendingCastStatuses;
  const overrides = normalizeTargetOverrides(targetOverrides);
  checkAreaPath(scene, mapPackage, resolution, overrides, applyTerrain);
  delete resolution.targeting?.path;
  if ((resolution.quickSpell || resolution.activeCard) && resolution.sceneId !== scene.id) throw new Error('请返回施法场景后再结算');
  const maneuver = prepareManeuver(resolution, world, scene, overrides, ruleset);
  const combat = ruleset?.combat;
  if (combat?.restoreMissingDefinitions) {
    // Old saves may predate a built-in condition. Never replace a GM's definition.
    const defs = world.statusDefinitions ||= [];
    const known = new Set(defs.map(d=>d.id));
    for (const target of resolution.targets) for (const op of target.applyStatuses || []) {
      if (known.has(op.statusId)) continue;
      const def = ruleset.statuses?.definitions?.find(d=>d.id === op.statusId);
      if (def) { defs.push(clone(def)); known.add(def.id); }
    }
  }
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
    if ((resolution.quickSpell || resolution.activeCard) && (token.actorId !== targetEntry.actorId || (token.actorLink !== false) !== targetEntry.actorLink))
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
    const healthContext = { ruleset, resolvingAction:true, effects: resolveActorEffects(actor, world.statusDefinitions) };
    if (resolution.stabilization) combat?.validateStabilization?.(actor, healthContext, resolution.stabilization);
    const checks = targetEntry.attackChecks || targetEntry.spellChecks || [targetEntry.check];
    const spent = combat?.spendProtection?.(actor, [
      ...(override.damage === undefined ? targetEntry.damageSegments || [] : []),
      ...checks.filter(c => c?.image).map(c => ({ image:c.image })),
      ...checks.filter(c=>c?.ride?.use).map(c=>({ride:c.ride.use})),
      ...checks.flatMap(c => (c?.aidDefense || []).map(aid=>({aid}))),
    ]);
    const woundType = override.woundType || (VALID_WOUND_TYPES.has(targetEntry.primaryWoundType) ? targetEntry.primaryWoundType : 'L');
    const desiredDamage = override.damage !== undefined ? override.damage : finiteNonNegativeInt(targetEntry.totalDamage, 0);
    const oldStable = actor.system?.runtime?.health?.stabilizedAt;
    const desiredHealing = override.healing !== undefined ? override.healing : finiteNonNegativeInt(targetEntry.totalHealing, 0);

    let healthChanged = false;
    let beforeHealth = null;
    let afterHealth = null;
    let appliedDamage = 0;
    let appliedHealing = 0;

    if (desiredDamage > 0) {
      const breakdown = plainObject(targetEntry.woundBreakdown) ? targetEntry.woundBreakdown : null;
      const kinds = actionHealthTypes(ruleset, 'damage');
      const parts = new Map();
      if (breakdown && override.damage === undefined && !override.woundType) {
        for (const slot of ACTION_WOUND_TYPES) {
          const amount = finiteNonNegativeInt(breakdown[slot], 0);
          const kind = kinds.native(slot);
          if (amount) parts.set(kind, (parts.get(kind) || 0) + amount);
        }
      }
      if (!parts.size) parts.set(kinds.native(woundType), desiredDamage);
      for (const [damageType, amount] of parts) {
        const dmgRes = performActorOperation(actor, {
          type: 'health.damage',
          amount: parts.size === 1 ? desiredDamage : amount,
          damageType,
        }, healthContext);
        beforeHealth ||= dmgRes.before || null;
        afterHealth = dmgRes.value || afterHealth;
        appliedDamage += Number(dmgRes.applied) || 0;
        healthChanged ||= Boolean(dmgRes.changed);
      }
    }

    if (desiredHealing > 0) {
      const healType = override.woundType || (VALID_WOUND_TYPES.has(targetEntry.healing?.woundType) ? targetEntry.healing.woundType : woundType);
      const healRes = performActorOperation(actor, {
        type: 'health.healing',
        amount: desiredHealing,
        damageType: actionHealthTypes(ruleset, 'healing').native(healType),
      }, healthContext);
      beforeHealth ||= healRes.before || null;
      afterHealth = healRes.value || afterHealth;
      appliedHealing = Number(healRes.applied) || 0;
      healthChanged ||= Boolean(healRes.changed);
      if (resolution.quickSpell && targetEntry.clearNonlethal && afterHealth?.nonlethal > 0) {
        const rest = performActorOperation(actor, { type: 'health.runtime',
          operation: { type: 'set-nonlethal', value: 0 } }, healthContext);
        afterHealth = rest.value || afterHealth;
        healthChanged ||= Boolean(rest.changed);
      }
    }

    const pools = combat?.poolDeltas?.(resolved.actor, actor) ?? [];
    if (healthChanged || spent) {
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
          ...(combat?.validateStabilization && oldStable !== actor.system.runtime.health.stabilizedAt && { stableBefore:oldStable ?? null,stableAfter:actor.system.runtime.health.stabilizedAt ?? null }),
          current: (Number(afterHealth.current) || 0) - (Number(beforeHealth.current) || 0),
          temp: (Number(afterHealth.temp) || 0) - (Number(beforeHealth.temp) || 0)
            - (afterHealth.tempFromEffects || 0) + (beforeHealth.tempFromEffects || 0),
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
    const applyOps = override.applyStatuses !== undefined ? override.applyStatuses : (targetEntry.applyStatuses || []).filter(op => {
      if (!op.grantedByTargets) return true;
      const trigger = resolving.find(row => op.grantedByTargets.includes(row.tokenId) &&
        !(overrides.get(row.tokenId)?.skip ?? row.skipped));
      if (!trigger) return false;
      if (op.drainCap && op.pool?.kind === 'temp') {
        const amount = Math.min(op.drainCap,trigger.appliedDamage ?? trigger.totalDamage);
        if (!(amount > 0)) return false;
        op.pool.initial = op.pool.remaining = amount;
      }
      return true;
    });
    const removeOps = override.removeStatuses !== undefined ? override.removeStatuses : (targetEntry.removeStatuses || []);
    if (override.removeStatuses === undefined && combat?.removals?.({
      actor, resolution, removeOps, healthDelta, appliedHealing, appliedDamage,
    })) targetEntry.removeStatuses = removeOps;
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
      const keepStrongest = existingBefore && existingBefore.enabled !== false && combat?.keepStrongest?.(statusId);
      if (keepStrongest && op.stacks <= stacksBefore) continue;
      const durationBefore = existingBefore?.duration ? clone(existingBefore.duration) : null;
      const duration = op.duration && Number(op.duration.value) > 0
        ? { unit: op.duration.unit === 'turns' ? 'turns' : 'rounds', initial: Math.floor(Number(op.duration.value)), remaining: Math.floor(Number(op.duration.value)) }
        : undefined;
      try {
        if (duration && combat?.extendDuration?.(op) && durationBefore?.remaining) {
          duration.initial = duration.remaining += durationBefore.remaining;
        }
        const periodic = (resolution.quickSpell || resolution.activeCard) && override.applyStatuses === undefined && {
          ...(resolution.metamagic?.includes('encouraging') && {encouraging:true}),
          ...(resolution.metamagic?.includes('brisk') && {brisk:true}),
          ...(op.pulse && { pulse:op.pulse }), ...(op.followRoot && {followRoot:op.followRoot}), ...(op.effectChoice && { effectChoice:op.effectChoice, effectLevel:op.effectLevel, ...(op.effectDc && {effectDc:op.effectDc}) }),
        };
        const pool = (resolution.quickSpell || resolution.activeCard) && override.applyStatuses === undefined && op.pool
          ? clone(op.pool) : null;
        // A fresh application of the same spell never adds a second copy.
        if (pool?.kind === 'temp' && existingBefore?.source?.pool?.remaining > pool.remaining) {
          Object.assign(pool, existingBefore.source.pool);
        }
        const reduced = reduceStatusOperation(entityState, {
          type: 'status.apply',
          target: targetSpec,
          statusId,
          stacks: keepStrongest ?
            Math.max(0,(op.stacks || 1)-stacksBefore) : Math.max(1, Math.min(99, Math.floor(Number(op.stacks) || 1))),
          ...(op.indefinite === true ? { indefinite: true } : duration ? { duration } : {}),
          ...(op.note ? { note: String(op.note) } : {}),
          source: { ...source, actionId: resolution.action?.id || null, resolutionId: resolution.resolutionId || null,
            ...(resolution.quickSpell && override.applyStatuses === undefined && op.ward && { ward: op.ward }), ...periodic, ...(pool && { pool }) },
        }, { now, source });
        entityState = reduced.state;
        world.actors = entityState.actors;
        scene.tokens = entityState.tokens;
        const afterEffect = readTargetEffects(targetSpec).find(fx => String(fx?.definitionId || fx?.statusId) === statusId) || null;
        if ((resolution.quickSpell || resolution.activeCard || maneuver || op.trigger === 'onCrit') && existingBefore && afterEffect) {
          if (!afterEffect.indefinite && duration && duration.remaining >= (afterEffect.duration?.remaining || 0)) afterEffect.duration = duration;
          afterEffect.source = { ...source, actionId: resolution.action.id, resolutionId: resolution.resolutionId,
            ...(resolution.quickSpell && override.applyStatuses === undefined && op.ward && { ward: op.ward }), ...periodic, ...(pool && { pool }) };
        }
        const stacksAfter = afterEffect ? Math.max(1, Math.floor(Number(afterEffect.stacks) || 1)) : stacksBefore;
        if (resolution.quickSpell && override.applyStatuses === undefined && op.independent &&
            duration && afterEffect?.duration && durationBefore?.remaining > 0) {
          const prior = existingBefore.source?.stackRounds;
          const old = Array.isArray(prior) && prior.length===stacksBefore && prior.every(Number.isSafeInteger)
            ? prior : Array(stacksBefore).fill(durationBefore.remaining);
          afterEffect.source.stackRounds = old.concat(Array(Math.max(0,stacksAfter-stacksBefore)).fill(duration.remaining));
        }
        undoAppliedStatusIds.push({
          scope: targetSpec.scope,
          targetId: targetSpec.targetId,
          statusId,
          effectId: afterEffect?.id ? String(afterEffect.id) : null,
          ...(pool && { poolRemaining: pool.remaining, ...(pool.unlimited && {serial:pool.serial}) }),
          resolutionId: resolution.resolutionId || null,
          createdNew: !existingBefore,
          ...((resolution.quickSpell || resolution.activeCard || maneuver) && existingBefore ? { previous: clone(existingBefore) } : {}),
          ...(resolution.quickSpell && def.maxStacks > 1 && {stacksAfter}),
          stackedDelta: Math.max(0, stacksAfter - stacksBefore),
          stacksBefore,
          ...(durationBefore ? { durationBefore } : {}),
        });
        appliedStatuses.push({
          statusId,
          label: def.label || def.name || statusId,
          ...(pool && { pool: clone(pool) }),
          stacks: Math.max(1, Math.floor(Number(op.stacks) || 1)),
          ...(afterEffect?.indefinite ? { indefinite: true } : duration ? { duration: { unit: duration.unit, remaining: duration.remaining } } : {}),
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
        if (!existingBefore || op.fromResolution && existingBefore.source?.resolutionId!==op.fromResolution) continue;
        const partial = resolution.quickSpell && override.removeStatuses === undefined &&
          Number.isInteger(op.restoreStacks) && op.restoreStacks > 0;
        const left = partial ? (existingBefore.stacks || 1) - op.restoreStacks : 0;
        const reduced = reduceStatusOperation(entityState, {
          ...(left > 0 ? { type:'status.setStacks', stacks:left } : { type: 'status.remove' }),
          target: targetSpec,
          statusId,
        }, { now, source });
        entityState = reduced.state;
        world.actors = entityState.actors;
        scene.tokens = entityState.tokens;
        if (existingBefore) {
          undoRemovedStatuses.push({
            ...(left > 0 && {remainingAfter:left}),
            scope: targetSpec.scope,
            targetId: targetSpec.targetId,
            statusId,
            stacks: Math.max(1, Math.floor(Number(existingBefore.stacks) || 1)),
            ...(existingBefore.indefinite && { indefinite: true }),
            ...(existingBefore.duration ? { duration: clone(existingBefore.duration) } : {}),
            ...(existingBefore.note ? { note: String(existingBefore.note) } : {}),
            ...(existingBefore.source ? { source: clone(existingBefore.source) } : {}),
            effectId: existingBefore.id ? String(existingBefore.id) : null,
          });
        }
        removedStatuses.push({ statusId, label: def.label || def.name || statusId,
          ...(partial && {restored:Math.min(existingBefore.stacks || 1,op.restoreStacks),remaining:Math.max(0,left)}) });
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
      ...(resolution.directWeapon ? { healthAfter: weaponHealth(actor) } : {}),
      ...(healthDelta ? { healthDelta } : {}),
      ...(pools.length && { pools }),
      ...(woundDelta ? { woundDelta } : {}),
      appliedStatusIds: undoAppliedStatusIds,
      removedStatuses: undoRemovedStatuses,
    });
  }

  if (maneuver) {
    const change=undoSnapshot.maneuver = settleManeuver(state, world, scene, maneuver, ruleset, mapPackage, writeResolvedActorBack);
    if(change.after&&(scene.fields?.some(f=>f.when.length)||scene.fieldTasks?.length)){
      const token=scene.tokens.find(t=>t.id===maneuver.tokenId);
      const id='push-'+resolution.resolutionId;
      const batch=beginFields(state,scene,mapPackage,{ruleset,rng,source},'push',id);
      Object.assign(token,change.before);
      const stop=batch.move(token,[change.after],'walk');
      Object.assign(token,stop?.at(-1)||change.after);
      if(stop){
        change.after={x:token.x,y:token.y};
        const result=maneuver.outcome;
        result.movedMeters=Math.hypot(token.x-change.before.x,token.y-change.before.y)*mapPackage.metersPerUnit;
        result.note='击退 '+Number(result.movedMeters.toFixed(3))+' 米，在区域中停步。';
      }
      if(batch.finish({linked:id}))change.contact=id;
    }
    if (state.preferences.entitySystem) state.preferences.entitySystem.statusDefinitions = clone(world.statusDefinitions);
  }
  if (groundPlan && !resolution.reactionWindow?.countered) {
    undoSnapshot.ground=applySpellField(state,groundPlan,{mapPackage,ruleset,source,now,rng,resolutionId:resolution.resolutionId});
    summary.terrainApplied=true;
    resolution.ground.applied=true;
    resolution.ground.fieldId=undoSnapshot.ground.id;
  }

  // 可选地形破坏（复用 createDamagePreview + commitDamageEvent 权威链路）
  const shouldApplyTerrain = applyTerrain === undefined
    ? resolution.terrain?.enabled === true
    : applyTerrain === true;
  if (resolution.terrain?.impacts?.length) {
    commitActionArea(scene, mapPackage, resolution, undoSnapshot, summary, shouldApplyTerrain);
    if (summary.terrainApplied) state.sceneEvents = clone(scene.sceneEvents);
  } else if (shouldApplyTerrain && resolution.terrain?.areaSnapshot && Array.isArray(mapPackage?.features)) {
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

  if (resolution.quickSpell || resolution.activeCard) {
    if (resolution.targets.some(t => t.statusWarnings?.length)) throw new Error('动作目标或状态已变化，无法完整结算');
    if (!resolution.targets.length && resolution.automation !== 'manual' && resolution.terrain?.enabled && !summary.terrainApplied)
      throw new Error('范围内没有可破坏的地形');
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
function weaponHealth(actor) {
  const hp = actor?.system?.runtime?.health || {};
  return ['current', 'temp', 'nonlethal'].map(key => hp[key] ?? null);
}

export function revertActionResolutionInState(rawState, rawResolution, {
  refundResources = true,
  now = new Date().toISOString(),
  ruleset = null,
  mapPackage = null,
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
  if (world.ruleset) bindWorldRules(world, ruleset);
  const scene = world.scenes.find(item => String(item?.id) === String(world.activeSceneId));
  if (!scene) throw Object.assign(new Error('活动场景不存在'), { code: 'scene_not_found' });

  const resolution = clone(rawResolution);
  if (resolution.resolutionId && (state.preferences.chatSystem?.messages?.some(m =>
      m.data?.parentCast === resolution.resolutionId && ['applied', 'pending'].includes(m.data.status))
      || world.resolutionBook?.some(r=>r.parent===resolution.resolutionId&&['applied','pending'].includes(r.status)))) {
    throw Object.assign(new Error('请先撤销或驳回本次动作的后续战报'),
      { code: resolution.directWeapon ? 'weapon_undo_conflict' : 'spell_has_followups' });
  }
  const undo = plainObject(resolution.undoSnapshot) ? resolution.undoSnapshot : {};
  if (undo.areaSceneId && undo.fieldContact) undoLanding(state,scene,mapPackage,resolution.resolutionId);
  if (undo.ground) undoSpellField(state,undo.ground,{mapPackage,ruleset,source:revertedBy,now,resolutionId:resolution.resolutionId});
  if (resolution.directWeapon) {
    const conflict = () => { throw Object.assign(new Error('攻击后场景、棋子、生命或已用资源发生变化，请先撤回后续结算'), { code: 'weapon_undo_conflict' }); };
    if (scene.id !== resolution.sceneId) conflict();
    const read = (id, actorId, link) => {
      const token = scene.tokens.find(t => t.id === id);
      if (!token || token.actorId !== actorId || (token.actorLink !== false) !== link) conflict();
      return resolveTokenActor(world, token.id, { ruleset }).actor;
    };
    for (const snap of undo.targets) {
      const health = weaponHealth(read(snap.tokenId, snap.actorId, snap.actorLink));
      if (health.some((value, i) => value !== snap.healthAfter?.[i])) conflict();
    }
    const paid = undo.resourceConsumed;
    if (refundResources && paid && !paid.infinite && paid.type !== 'strike') {
      const caster = read(paid.casterTokenId, paid.casterActorId, paid.actorLink);
      const current = readCostBalance(caster, paid, ruleset);
      if (!current || current.current !== paid.afterCurrent) conflict();
    }
  }
  checkResolutionBindings(scene, resolution, undo, refundResources);
  if (undo.maneuver) {
    for (const snap of undo.targets) {
      const token = scene.tokens.find(t => t.id === snap.tokenId);
      if (!token || token.actorId !== snap.actorId || (token.actorLink !== false) !== snap.actorLink)
        throw new Error('战技目标已变化，无法完整撤销');
    }
    if(undo.maneuver.contact){
      if(!mapPackage)throw Error('撤销击退需要当前地图。');
      undoLanding(state,scene,mapPackage,undo.maneuver.contact);
      undoManeuver(world,scene,{...undo.maneuver,after:null},ruleset,writeResolvedActorBack);
    }else undoManeuver(world, scene, undo.maneuver, ruleset, writeResolvedActorBack);
  }
  const undoSceneId = undo.areaSceneId || undo.spellSceneId || undo.terrainSceneId;
  if (undoSceneId) {
    const last = scene.sceneEvents?.at(-1);
    const changed = undo.terrainEvents?.some(({ id, createdAt }, i, events) => {
      const event = scene.sceneEvents?.at(i - events.length);
      return event?.id !== id || event?.createdAt !== createdAt;
    });
    if (changed || scene.id !== undoSceneId || (undo.terrainEventId &&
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
    if (snap.pools?.length) {
      if (!ruleset?.combat?.restoreProtection) {
        throw Object.assign(new Error('当前规则无法恢复战报中的防护资源'), { code: 'ruleset_capability_missing' });
      }
      ruleset.combat.restoreProtection(actor, snap.pools);
      actorDirty = true;
    }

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
              const derived = ruleset.actor.derive(actor, { effects: resolveActorEffects(actor, world.statusDefinitions) })?.health;
            const derivedMax = derived?.max - (derived?.conHp || 0);
              if (Number.isFinite(Number(derivedMax))) maxHp = Number(derivedMax);
            } catch { /* keep fallback max */ }
          }
          const minHp = rtHealth.mode === 'simple' ? 0 : -10_000;
          const capHp = Number.isFinite(maxHp) ? maxHp : 10_000;
          if (dCur !== 0) {
            rtHealth.current = Math.max(minHp, Math.min(capHp, (Number(rtHealth.current) || 0) - dCur));
          }
          if (snap.healthDelta.stableBefore !== undefined && (rtHealth.stabilizedAt ?? null) === snap.healthDelta.stableAfter) {
            if (snap.healthDelta.stableBefore === null) delete rtHealth.stabilizedAt;
            else rtHealth.stabilizedAt = snap.healthDelta.stableBefore;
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
      if (appliedFx.poolRemaining != null && (effects[idx].source?.pool?.remaining !== appliedFx.poolRemaining ||
          appliedFx.serial!=null && effects[idx].source?.pool?.serial !== appliedFx.serial))
        throw new Error('防护余量已变化，请先撤销后续操作');
      if (appliedFx.stacksAfter && effects[idx].stacks !== appliedFx.stacksAfter)
        throw new Error('效果层数已变化，请先撤销后续操作');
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
      const already = effects.find(fx => String(fx?.definitionId || fx?.statusId) === String(removedFx.statusId));
      if (removedFx.remainingAfter) {
        if (!already || already.id !== removedFx.effectId || already.stacks !== removedFx.remainingAfter)
          throw new Error('剩余层数已改变，请先撤销后续操作');
        already.stacks = removedFx.stacks;
        summary.statusesRestored += 1;
        continue;
      }
      if (already) continue;
      effects.push({
        id: removedFx.effectId || `effect-restored-${removedFx.statusId}-${resolutionId || Date.now()}`,
        definitionId: removedFx.statusId,
        stacks: Math.max(1, Math.floor(Number(removedFx.stacks) || 1)),
        enabled: true,
        note: removedFx.note || '',
        source: removedFx.source ? clone(removedFx.source) : { role: 'gm', restoredFromUndo: resolutionId },
        createdAt: String(now),
        ...(removedFx.indefinite && { indefinite: true }),
        ...(removedFx.duration ? { duration: clone(removedFx.duration) } : {}),
      });
      summary.statusesRestored += 1;
    }

    summary.revertedTargets += 1;
  }

  const terrainEventId = undo.terrainEventId || resolution.terrain?.eventId || null;
  if (terrainEventId) {
    const prior = scene.sceneEvents;
    if (Array.isArray(scene.sceneEvents)) {
      if (undo.areaSceneId || undo.terrainSceneId) {
        for (let i = 0; i < (undo.terrainEvents?.length || 1); i++) Object.assign(scene, undoLastSceneEvent(scene));
      }
      else scene.sceneEvents = scene.sceneEvents.filter(ev => String(ev?.id || '') !== String(terrainEventId));
      if (scene.sceneEvents.length !== prior.length) {
        checkTerrainUndo(scene,mapPackage,prior,undo.falls);
        state.sceneEvents = clone(scene.sceneEvents);
        summary.terrainReverted = true;
      }
    }
    if (Array.isArray(state.damageEvents)) {
      const prevDamageLen = state.damageEvents.length;
      const ids = new Set(undo.terrainEvents?.map(e => e.id) || [String(terrainEventId)]);
      state.damageEvents = state.damageEvents.filter(ev => !ids.has(String(ev?.id || '')));
      if (state.damageEvents.length !== prevDamageLen) summary.terrainReverted = true;
    }
    if (resolution.terrain) resolution.terrain.applied = false;
  }

  const consumed = undo.resourceConsumed || resolution.resourceConsumed || null;
  let nextState = state;
  if (refundResources === true && (consumed || resolution.reactionWindow || resolution.turnAction)) {
    const refunded = refundResolution(nextState, resolution, ruleset, consumed);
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
