import { performActorOperation } from '../actor/model.js';
import { describeHealth } from '../health/model.js';
import { commitDamageEvent, createDamagePreview } from '../engine/state.js';
import { getStatusDefinitions, reduceStatusOperation } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';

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
  const { action, caster, targeting, targets, terrain } = pipelineResult;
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
    },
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
      damageSegments: (target.damageSegments || []).map(seg => ({
        label: String(seg.label || '伤害'),
        formula: String(seg.formula || ''),
        damageType: String(seg.damageType || ''),
        woundType: VALID_WOUND_TYPES.has(seg.woundType) ? seg.woundType : 'L',
        rawTotal: Number(seg.rawTotal) || 0,
        critMultiplier: Number(seg.critMultiplier) || 1,
        saveMultiplier: Number(seg.saveMultiplier) || 1,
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
  const targetCount = Array.isArray(resolutionData?.targets) ? resolutionData.targets.length : 0;
  const statusText = resolutionData?.status === 'pending'
    ? '（待 GM 审批）'
    : resolutionData?.status === 'dismissed'
      ? '（已取消）'
      : '（已结算）';
  return `${casterName} 施放【${actionName}】· ${targetCount} 个目标 ${statusText}`.trim();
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

  for (const targetEntry of resolution.targets || []) {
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

    let entityState = {
      schemaVersion: 4,
      statusDefinitions: world.statusDefinitions || [],
      actors: world.actors || [],
      tokens: scene.tokens || [],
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
      try {
        const reduced = reduceStatusOperation(entityState, {
          type: 'status.remove',
          target: targetSpec,
          statusId,
        }, { now, source });
        entityState = reduced.state;
        world.actors = entityState.actors;
        scene.tokens = entityState.tokens;
        removedStatuses.push({ statusId, label: def.label || def.name || statusId });
        summary.statusesRemoved += 1;
      } catch (error) {
        warnings.push(`移除状态 ${statusId} 失败：${error?.message || error}`);
      }
    }

    targetEntry.appliedStatuses = appliedStatuses;
    targetEntry.removedStatuses = removedStatuses;
    targetEntry.statusWarnings = warnings;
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
        scene.sceneEvents = afterEvents.sceneEvents;
        state.sceneEvents = clone(scene.sceneEvents);
        resolution.terrain.applied = true;
        resolution.terrain.affectedFeatureIds = [...(preview.featureIds || [])];
        summary.terrainApplied = true;
        summary.terrainAffectedFeatureIds = [...(preview.featureIds || [])];
      }
    }
  } else if (applyTerrain === false && resolution.terrain) {
    resolution.terrain.applied = false;
  }

  // 同步 runtime mirror
  state.preferences.entitySystem = {
    ...(plainObject(state.preferences.entitySystem) ? state.preferences.entitySystem : {}),
    schemaVersion: 4,
    statusDefinitions: clone(world.statusDefinitions || []),
    actors: clone(world.actors || []),
    tokens: clone(scene.tokens || []),
  };

  resolution.status = 'applied';
  resolution.resolvedAt = String(now);
  resolution.resolvedBy = resolvedBy ? clone(resolvedBy) : clone(source || null);

  return { state, resolution, summary };
}
