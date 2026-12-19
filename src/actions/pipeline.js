import { rollDice, rollWithRules } from '../dice/index.js';
import { createDamagePreview } from '../engine/state.js';
import { resolveStatuses } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { normalizeActionDefinition } from './model.js';
import { resolveActionTargets } from './targeting.js';

function finite(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function cleanText(value, fallback = '') {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || fallback;
}

function resolveSimpleAttributePlaceholder(formula, actor, ruleset) {
  const raw = String(formula ?? '').trim();
  if (!raw) return '0';
  return raw.replace(/@([a-zA-Z0-9_.-]+)/g, (_match, path) => {
    if (!actor) return '0';
    let value = null;
    if (typeof ruleset?.actor?.resolveAttribute === 'function') {
      try {
        value = ruleset.actor.resolveAttribute(actor, path);
        if (value == null) value = ruleset.actor.resolveAttribute(actor, `system.attributes.${path}`);
      } catch {
        value = null;
      }
    }
    if (value == null && actor.system && typeof actor.system === 'object') {
      const segments = path.split('.');
      let cursor = actor.system;
      for (const seg of segments) {
        if (cursor && typeof cursor === 'object' && Object.hasOwn(cursor, seg)) {
          cursor = cursor[seg];
        } else {
          cursor = null;
          break;
        }
      }
      if (typeof cursor === 'number' || (typeof cursor === 'string' && cursor.trim() !== '')) {
        value = Number(cursor);
      }
    }
    return Number.isFinite(Number(value)) ? String(Number(value)) : '0';
  });
}

function evaluateBonusValue(formula, { actor = null, ruleset = null, rng = undefined, context = {} } = {}) {
  const text = cleanText(formula == null ? '' : String(formula), '0');
  if (/^[+-]?\d+$/.test(text)) return { value: Number(text), formula: text, roll: null };
  const substituted = resolveSimpleAttributePlaceholder(text, actor, ruleset);
  if (/^[+-]?\d+$/.test(substituted)) return { value: Number(substituted), formula: substituted, roll: null };
  try {
    const rolled = rollDice(substituted, rng ? { rng } : {});
    return { value: finite(rolled.total, 0), formula: rolled.normalized, roll: rolled };
  } catch {
    const fallback = Number(context.fallback);
    return { value: Number.isFinite(fallback) ? fallback : 0, formula: substituted, roll: null };
  }
}

function readTargetDefense(targetActor, targetDerived, defenseStat = 'ac', fallback = 10) {
  const candidates = [
    targetDerived?.combat?.[defenseStat],
    targetDerived?.[defenseStat],
    targetActor?.system?.defense?.[defenseStat],
    targetActor?.system?.combat?.[defenseStat],
    targetActor?.system?.[defenseStat],
  ];
  if (defenseStat === 'touchAc' || defenseStat === 'ranged_touch') {
    candidates.push(targetActor?.system?.defense?.touchAc, targetActor?.system?.touchAc);
  }
  candidates.push(targetActor?.system?.defense?.ac, targetActor?.system?.ac);
  for (const val of candidates) {
    if (val !== undefined && val !== null && val !== '' && Number.isFinite(Number(val))) {
      return Number(val);
    }
  }
  return fallback;
}

function readTargetSaveBonus(targetActor, targetDerived, saveAbility = 'ref') {
  const savesObj = targetActor?.system?.saves || targetDerived?.saves || null;
  if (savesObj && savesObj[saveAbility] !== undefined && Number.isFinite(Number(savesObj[saveAbility]))) {
    return Number(savesObj[saveAbility]);
  }
  const list = targetDerived?.checks?.saves || targetActor?.system?.checks?.saves || [];
  if (Array.isArray(list)) {
    const aliases = {
      fort: ['fort', 'fortitude', '强韧'],
      ref: ['ref', 'reflex', '反射'],
      will: ['will', '意志'],
    }[saveAbility] || [saveAbility];
    const match = list.find(entry => aliases.some(alias => (
      String(entry?.id || '').toLowerCase() === alias
      || String(entry?.name || '').toLowerCase().includes(alias)
    )));
    if (match && Number.isFinite(Number(match.totalBonus ?? match.bonus ?? match.checkValue))) {
      return Number(match.totalBonus ?? match.bonus ?? match.checkValue);
    }
  }
  return 0;
}

function rollD20WithModifier(bonus, { rng = undefined } = {}) {
  const mod = Math.trunc(finite(bonus, 0));
  const expr = mod === 0 ? '1d20' : mod > 0 ? `1d20+${mod}` : `1d20${mod}`;
  const roll = rollDice(expr, rng ? { rng } : {});
  const natural = roll.rolls?.[0] ?? null;
  return { roll, natural, total: finite(roll.total, 0), modifier: mod, expression: expr };
}

function evaluateFormulaValue(formula, { actor = null, ruleset = null, rng = undefined } = {}) {
  const raw = cleanText(formula == null ? '' : String(formula), '0');
  const substituted = resolveSimpleAttributePlaceholder(raw, actor, ruleset);
  const expr = substituted.startsWith('+') ? substituted.slice(1) : substituted;
  const rolled = rollDice(expr || '0', rng ? { rng } : {});
  return {
    expression: expr,
    roll: rolled,
    total: Math.max(0, Math.round(finite(rolled.total, 0))),
  };
}

function statusMatchesAny(status, matchers = []) {
  if (!status || !matchers.length) return false;
  const haystacks = new Set([
    status.definitionId,
    status.statusId,
    status.id,
    status.name,
    status.label,
    ...(Array.isArray(status.tags) ? status.tags : []),
  ].filter(Boolean).map(item => String(item).trim().toLowerCase()));
  return matchers.some(matcher => haystacks.has(String(matcher).trim().toLowerCase()));
}

function shouldTrigger(trigger, check) {
  if (trigger === 'always') return true;
  if (trigger === 'onCrit') return check.isCrit === true;
  if (trigger === 'onSaveFail') return check.kind === 'save' && check.saveSucceeded === false;
  if (trigger === 'onHit') {
    if (check.kind === 'save') return check.saveSucceeded === false;
    return check.hit === true;
  }
  return false;
}

function safeResolveTargetStatuses(targetToken, targetActor, statusDefinitions, ruleset) {
  if (!statusDefinitions?.length && !targetActor?.effects?.length && !targetToken?.effects?.length) {
    return [];
  }
  try {
    const resolved = resolveStatuses({
      schemaVersion: 4,
      statusDefinitions: statusDefinitions || [],
      actors: targetActor ? [targetActor] : [],
      tokens: targetToken ? [targetToken] : [],
    }, {
      actor: targetActor,
      token: targetToken,
      ruleset,
    });
    return Array.isArray(resolved.statuses) ? resolved.statuses : [];
  } catch {
    return [
      ...(Array.isArray(targetActor?.effects) ? targetActor.effects : []),
      ...(Array.isArray(targetToken?.effects) ? targetToken.effects : []),
    ].filter(effect => effect && effect.enabled !== false);
  }
}

function runCheckStage({
  action,
  casterActor,
  targetToken,
  targetActor,
  ruleset,
  rng,
  context,
}) {
  const checkCfg = action.check || { kind: 'none' };
  const customEval = typeof ruleset?.actions?.evaluateActionCheck === 'function'
    ? ruleset.actions.evaluateActionCheck
    : null;
  const resolveModifier = typeof ruleset?.actions?.resolveActionModifier === 'function'
    ? ruleset.actions.resolveActionModifier
    : null;

  let targetDerived = null;
  if (targetActor && typeof ruleset?.actor?.derive === 'function') {
    try { targetDerived = ruleset.actor.derive(targetActor, { effects: targetActor.effects || [] }); }
    catch { targetDerived = null; }
  }

  if (checkCfg.kind === 'none') {
    return {
      kind: 'none',
      hit: true,
      isCrit: false,
      critThreat: false,
      critConfirmed: false,
      saveSucceeded: false,
      damageMultiplier: 1,
      outcome: 'auto_hit',
      label: '自动命中',
      roll: null,
      confirmRoll: null,
      dc: null,
      targetValue: null,
    };
  }

  if (checkCfg.kind === 'attack') {
    let modifierBonus = null;
    if (resolveModifier) {
      const resolved = resolveModifier({
        action,
        kind: 'attack',
        casterActor,
        targetActor,
        targetToken,
        bonusFormula: checkCfg.bonusFormula,
        ruleset,
        context,
      });
      if (Number.isFinite(Number(resolved))) modifierBonus = Number(resolved);
      else if (resolved && Number.isFinite(Number(resolved.value))) modifierBonus = Number(resolved.value);
    }
    const evaluatedBonus = modifierBonus !== null
      ? { value: modifierBonus, formula: String(modifierBonus), roll: null }
      : evaluateBonusValue(checkCfg.bonusFormula || '0', { actor: casterActor, ruleset, rng });
    const targetAc = readTargetDefense(targetActor, targetDerived, checkCfg.defenseStat || 'ac', 10);

    if (customEval) {
      const customResult = customEval({
        action,
        kind: 'attack',
        casterActor,
        targetActor,
        targetToken,
        modifier: evaluatedBonus.value,
        targetValue: targetAc,
        critThreatMin: checkCfg.critThreatMin,
        critMultiplier: checkCfg.critMultiplier,
        confirmCrit: checkCfg.confirmCrit,
        rng,
        ruleset,
        context,
      });
      if (customResult && typeof customResult === 'object') {
        return {
          kind: 'attack',
          attackType: checkCfg.attackType || 'melee',
          damageMultiplier: 1,
          ...customResult,
        };
      }
    }

    const attack = rollD20WithModifier(evaluatedBonus.value, { rng });
    const nat1 = attack.natural === 1;
    const nat20 = attack.natural === 20;
    const critThreat = !nat1 && (nat20 || (attack.natural !== null && attack.natural >= checkCfg.critThreatMin));
    const hit = !nat1 && (nat20 || attack.total >= targetAc);

    let confirmRoll = null;
    let confirmNatural = null;
    let confirmTotal = null;
    let confirmModifier = null;
    let critConfirmed = false;
    let isCrit = false;
    if (hit && critThreat) {
      if (checkCfg.confirmCrit) {
        const confirm = rollD20WithModifier(evaluatedBonus.value, { rng });
        confirmRoll = confirm.roll;
        confirmNatural = confirm.natural;
        confirmTotal = confirm.total;
        confirmModifier = confirm.modifier;
        critConfirmed = confirm.natural === 20 || (confirm.natural !== 1 && confirm.total >= targetAc);
        isCrit = critConfirmed;
      } else {
        critConfirmed = true;
        isCrit = true;
      }
    }

    const label = !hit
      ? (nat1 ? '自然 1 · 未命中' : `未命中（${attack.total} vs AC ${targetAc}）`)
      : isCrit
        ? `重击命中 ×${checkCfg.critMultiplier}（${attack.total} vs AC ${targetAc}）`
        : critThreat && !critConfirmed
          ? `命中（重击未确认 · ${attack.total} vs AC ${targetAc}）`
          : `命中（${attack.total} vs AC ${targetAc}）`;

    return {
      kind: 'attack',
      attackType: checkCfg.attackType || 'melee',
      hit,
      isCrit,
      critThreat,
      critConfirmed,
      critMultiplier: isCrit ? checkCfg.critMultiplier : 1,
      saveSucceeded: false,
      damageMultiplier: hit ? 1 : 0,
      natural: attack.natural,
      total: attack.total,
      modifier: attack.modifier,
      targetValue: targetAc,
      defenseStat: checkCfg.defenseStat || 'ac',
      defenseLabel: 'AC',
      outcome: !hit ? (nat1 ? 'critical_miss' : 'miss') : (isCrit ? 'critical_hit' : 'hit'),
      label,
      roll: attack.roll,
      confirmRoll,
      confirmNatural,
      confirmTotal,
      confirmModifier,
      dc: null,
    };
  }

  if (checkCfg.kind === 'save') {
    const ability = checkCfg.saveAbility || 'ref';
    const abilityLabel = { fort: '强韧', ref: '反射', will: '意志' }[ability] || ability;
    let dc = null;
    if (resolveModifier) {
      const resolvedDc = resolveModifier({
        action,
        kind: 'save_dc',
        casterActor,
        targetActor,
        targetToken,
        bonusFormula: checkCfg.dc,
        ruleset,
        context,
      });
      if (Number.isFinite(Number(resolvedDc))) dc = Number(resolvedDc);
      else if (resolvedDc && Number.isFinite(Number(resolvedDc.value))) dc = Number(resolvedDc.value);
    }
    if (dc === null) {
      dc = checkCfg.dc === null ? 10 : evaluateBonusValue(String(checkCfg.dc), { actor: casterActor, ruleset, rng }).value;
    }

    let saveBonus = null;
    if (resolveModifier) {
      const resolvedSave = resolveModifier({
        action,
        kind: 'save',
        saveAbility: ability,
        casterActor,
        targetActor,
        targetToken,
        ruleset,
        context,
      });
      if (Number.isFinite(Number(resolvedSave))) saveBonus = Number(resolvedSave);
      else if (resolvedSave && Number.isFinite(Number(resolvedSave.value))) saveBonus = Number(resolvedSave.value);
    }
    if (saveBonus === null) saveBonus = readTargetSaveBonus(targetActor, targetDerived, ability);

    const rolled = rollD20WithModifier(saveBonus, { rng });
    const saveSucceeded = rolled.natural === 20 || (rolled.natural !== 1 && rolled.total >= dc);
    const saveOutcome = checkCfg.saveOutcome || 'negates';
    const damageMultiplier = !saveSucceeded
      ? 1
      : saveOutcome === 'half'
        ? 0.5
        : saveOutcome === 'partial'
          ? checkCfg.partialMultiplier
          : 0;
    const hit = !saveSucceeded || damageMultiplier > 0;
    const outcome = saveSucceeded
      ? (saveOutcome === 'negates' ? 'save_negated' : saveOutcome === 'half' ? 'save_half' : 'save_partial')
      : 'save_failed';
    const label = saveSucceeded
      ? `${abilityLabel}豁免成功（${rolled.total} vs DC ${dc} · ${saveOutcome === 'negates' ? '免伤' : saveOutcome === 'half' ? '减半' : '部分生效'}）`
      : `${abilityLabel}豁免失败（${rolled.total} vs DC ${dc}）`;

    return {
      kind: 'save',
      saveAbility: ability,
      saveOutcome,
      saveSucceeded,
      hit,
      isCrit: false,
      critThreat: false,
      critConfirmed: false,
      damageMultiplier,
      natural: rolled.natural,
      total: rolled.total,
      modifier: rolled.modifier,
      dc,
      targetValue: dc,
      outcome,
      label,
      roll: rolled.roll,
      confirmRoll: null,
    };
  }

  // kind === 'ruleset_check'
  if (customEval) {
    const customResult = customEval({
      action,
      kind: 'ruleset_check',
      casterActor,
      targetActor,
      targetToken,
      rng,
      ruleset,
      context,
    });
    if (customResult && typeof customResult === 'object') {
      return {
        kind: 'ruleset_check',
        critThreat: false,
        critConfirmed: false,
        saveSucceeded: false,
        confirmRoll: null,
        dc: null,
        ...customResult,
      };
    }
  }

  const expr = checkCfg.expression || checkCfg.bonusFormula || '1d20';
  const rolled = rollWithRules(expr, {
    ruleset,
    mode: checkCfg.diceMode || 'auto',
    target: checkCfg.target,
    threshold: checkCfg.threshold,
    rng,
  });
  const outcome = rolled.evaluation?.outcome;
  const hit = outcome === null || outcome === undefined || outcome === 'success_pool'
    ? true
    : ['success', 'critical_success', 'extreme_success', 'hard_success', 'regular_success'].includes(outcome);
  const isCrit = outcome === 'critical_success';
  return {
    kind: 'ruleset_check',
    hit,
    isCrit,
    critThreat: isCrit,
    critConfirmed: isCrit,
    critMultiplier: isCrit ? checkCfg.critMultiplier : 1,
    saveSucceeded: false,
    damageMultiplier: hit ? 1 : 0,
    total: rolled.evaluation?.displayValue ?? rolled.total,
    targetValue: checkCfg.target,
    outcome: outcome || (hit ? 'hit' : 'miss'),
    label: rolled.evaluation?.label || (hit ? '检定通过' : '检定失败'),
    roll: rolled,
    confirmRoll: null,
    dc: null,
  };
}

/**
 * 通用 4 段式技能/法术执行管线：
 * 1. Targeting（目标与几何范围）
 * 2. Check（命中/重击确认/豁免/规则检定）
 * 3. Effects（主/附加伤害、治疗、条件 Buff 联动、后置 Buff 增删）
 * 4. Terrain（可选地形破坏预计算，复用 createDamagePreview）
 */
export function executeActionPipeline({
  action: rawAction,
  casterToken = null,
  casterActor = null,
  origin = null,
  targetPoint = null,
  headingDeg = null,
  explicitTargetIds = [],
  scene = null,
  actorsById = new Map(),
  statusDefinitions = [],
  ruleset = null,
  rng = undefined,
  mapPackage = null,
  terrainEnabled = undefined,
  context = {},
} = {}) {
  const action = normalizeActionDefinition(rawAction);
  const targetStage = resolveActionTargets({
    action,
    casterToken,
    casterActor,
    origin,
    targetPoint,
    headingDeg,
    explicitTargetIds,
    scene,
    actorsById,
    mapPackage,
  });

  const actorMap = actorsById instanceof Map ? actorsById : new Map(Object.entries(actorsById || {}));
  const checkCfg = action.check;
  const effectsCfg = action.effects;

  const targetResults = targetStage.targets.map(targetToken => {
    const baseTargetActor = actorMap.get(String(targetToken.actorId)) || null;
    let targetActor = baseTargetActor;
    if (targetToken.actorLink === false && baseTargetActor) {
      try {
        const mergedEffects = [
          ...(Array.isArray(baseTargetActor.effects) ? baseTargetActor.effects : []),
          ...(Array.isArray(targetToken.actorDelta?.effects) ? targetToken.actorDelta.effects : []),
        ];
        targetActor = {
          ...baseTargetActor,
          ...(targetToken.actorDelta && typeof targetToken.actorDelta === 'object' ? targetToken.actorDelta : {}),
          id: baseTargetActor.id,
          system: {
            ...(baseTargetActor.system || {}),
            ...(targetToken.actorDelta?.system || {}),
          },
          effects: mergedEffects,
        };
        if (scene) {
          const resolvedSynthetic = resolveTokenActor({
            actors: [...actorMap.values()],
            scenes: [scene],
            activeSceneId: scene.id,
          }, targetToken.id, { ruleset });
          if (resolvedSynthetic?.actor) targetActor = resolvedSynthetic.actor;
        }
      } catch {
        // 保留上面的浅合并回退，确保最小 fixture 仍可正常执行
      }
    }
    const targetName = cleanText(targetToken.name || targetActor?.name, String(targetToken.id));
    const statuses = safeResolveTargetStatuses(targetToken, targetActor, statusDefinitions, ruleset);
    const check = runCheckStage({
      action,
      casterActor,
      targetToken,
      targetActor,
      ruleset,
      rng,
      context,
    });

    const damageSegments = [];
    const conditionalTriggers = [];
    const queuedApply = [];
    const queuedRemove = [];

    const canDealDamage = check.kind === 'save'
      ? check.damageMultiplier > 0
      : (check.hit === true);

    if (canDealDamage) {
      const mult = check.kind === 'save' ? check.damageMultiplier : 1;
      for (const segment of effectsCfg.damage) {
        const rolled = evaluateFormulaValue(segment.formula, { actor: casterActor, ruleset, rng });
        const critFactor = check.isCrit && segment.multiplyOnCrit !== false
          ? Math.max(1, finite(check.critMultiplier ?? checkCfg.critMultiplier, 2))
          : 1;
        const preSaveAmount = rolled.total * critFactor;
        const finalAmount = Math.max(0, Math.floor(preSaveAmount * mult));
        damageSegments.push({
          label: segment.label,
          formula: rolled.expression,
          damageType: segment.damageType,
          woundType: segment.woundType || 'L',
          rawTotal: rolled.total,
          critMultiplier: critFactor,
          saveMultiplier: mult,
          amount: finalAmount,
          roll: rolled.roll,
          source: 'base',
        });
      }
    }

    // 条件 Buff 联动：目标带有指定 Buff ID / 名称 / 标签时触发额外伤害或附加状态
    for (const conditional of effectsCfg.conditionalEffects) {
      const matched = statuses.find(status => statusMatchesAny(status, conditional.whenTargetHasStatus));
      if (!matched) continue;
      const triggerRecord = {
        label: conditional.label,
        matchedStatusId: String(matched.definitionId || matched.id || ''),
        matchedStatusLabel: cleanText(matched.label || matched.name, String(matched.definitionId || '')),
        extraDamage: 0,
        appliedStatuses: [],
        removedStatuses: [],
      };
      if (canDealDamage) {
        const mult = check.kind === 'save' ? check.damageMultiplier : 1;
        for (const extra of conditional.extraDamage) {
          const rolled = evaluateFormulaValue(extra.formula, { actor: casterActor, ruleset, rng });
          const critFactor = check.isCrit && extra.multiplyOnCrit !== false
            ? Math.max(1, finite(check.critMultiplier ?? checkCfg.critMultiplier, 2))
            : 1;
          const amount = Math.max(0, Math.floor(rolled.total * critFactor * mult));
          triggerRecord.extraDamage += amount;
          damageSegments.push({
            label: extra.label || conditional.label,
            formula: rolled.expression,
            damageType: extra.damageType,
            woundType: extra.woundType || 'L',
            rawTotal: rolled.total,
            critMultiplier: critFactor,
            saveMultiplier: mult,
            amount,
            roll: rolled.roll,
            source: 'conditional',
            conditionLabel: conditional.label,
          });
        }
      }
      for (const op of conditional.applyStatuses) {
        if (!shouldTrigger(op.trigger, check)) continue;
        queuedApply.push(op);
        triggerRecord.appliedStatuses.push(op.statusId);
      }
      for (const op of conditional.removeStatuses) {
        if (!shouldTrigger(op.trigger, check)) continue;
        queuedRemove.push(op);
        triggerRecord.removedStatuses.push(op.statusId);
      }
      conditionalTriggers.push(triggerRecord);
    }

    // 治疗效果
    let healing = null;
    if (effectsCfg.healing) {
      const rolled = evaluateFormulaValue(effectsCfg.healing.formula, { actor: casterActor, ruleset, rng });
      healing = {
        label: effectsCfg.healing.label || '治疗',
        formula: rolled.expression,
        woundType: effectsCfg.healing.woundType || 'L',
        amount: rolled.total,
        roll: rolled.roll,
      };
    }

    // 后置 Buff 增删（按 trigger 过滤）
    for (const op of effectsCfg.applyStatuses) {
      if (shouldTrigger(op.trigger, check)) queuedApply.push(op);
    }
    for (const op of effectsCfg.removeStatuses) {
      if (shouldTrigger(op.trigger, check)) queuedRemove.push(op);
    }

    const totalDamage = damageSegments.reduce((sum, seg) => sum + finite(seg.amount, 0), 0);
    const woundBreakdown = { B: 0, L: 0, A: 0 };
    for (const seg of damageSegments) {
      const slot = ['B', 'L', 'A'].includes(seg.woundType) ? seg.woundType : 'L';
      woundBreakdown[slot] += finite(seg.amount, 0);
    }
    const primaryWoundType = damageSegments[0]?.woundType || 'L';

    return {
      targetId: String(targetToken.id),
      tokenId: String(targetToken.id),
      actorId: targetToken.actorId ? String(targetToken.actorId) : null,
      targetName,
      actorLink: targetToken.actorLink !== false,
      check,
      damageSegments,
      totalDamage,
      woundBreakdown,
      primaryWoundType,
      healing,
      totalHealing: healing ? finite(healing.amount, 0) : 0,
      conditionalTriggers,
      applyStatuses: queuedApply.map(op => ({ ...op, ...(op.duration ? { duration: { ...op.duration } } : {}) })),
      removeStatuses: queuedRemove.map(op => ({ ...op })),
      skipped: false,
    };
  });

  // 第 4 段：Terrain（地形破坏预计算，复用 createDamagePreview）
  const shouldRunTerrain = terrainEnabled === false
    ? false
    : (action.terrain.enabled === true && action.terrain.damageValue > 0);
  let terrain = {
    enabled: false,
    damageValue: action.terrain.damageValue || 0,
    areaSnapshot: null,
    preview: null,
    affectedFeatureIds: [],
    counts: {},
    hits: [],
    severeDamage: action.terrain.severeDamage === true,
    craterEnabled: action.terrain.craterEnabled === true,
  };
  if (shouldRunTerrain && targetStage.areaSnapshot && Array.isArray(mapPackage?.features)) {
    const categories = action.terrain.categories.length
      ? action.terrain.categories
      : ['terrain', 'vegetation', 'bridge'];
    const areaSnapshot = {
      ...targetStage.areaSnapshot,
      destructionEnabled: true,
      destructionTargets: categories,
      severeDamage: action.terrain.severeDamage === true,
      craterEnabled: action.terrain.craterEnabled === true,
    };
    try {
      const preview = createDamagePreview(areaSnapshot, mapPackage.features, categories, mapPackage);
      terrain = {
        enabled: true,
        damageValue: action.terrain.damageValue,
        affectsDoors: action.terrain.affectsDoors === true,
        affectsWalls: action.terrain.affectsWalls === true,
        affectsDestructible: action.terrain.affectsDestructible === true,
        areaSnapshot,
        preview,
        affectedFeatureIds: [...(preview.featureIds || [])],
        counts: { ...(preview.counts || {}) },
        hits: (preview.hits || []).map(hit => ({
          featureId: hit.featureId,
          category: hit.category,
          mode: hit.mode,
          coverage: Number(hit.coverage.toFixed(3)),
        })),
        severeDamage: areaSnapshot.severeDamage,
        craterEnabled: areaSnapshot.craterEnabled,
      };
    } catch (error) {
      terrain = {
        ...terrain,
        enabled: false,
        error: error?.message || String(error),
      };
    }
  }

  return {
    action,
    caster: casterToken
      ? {
        tokenId: String(casterToken.id),
        actorId: casterToken.actorId ? String(casterToken.actorId) : null,
        name: cleanText(casterToken.name || casterActor?.name, String(casterToken.id)),
      }
      : (casterActor
        ? { tokenId: null, actorId: String(casterActor.id), name: cleanText(casterActor.name, String(casterActor.id)) }
        : null),
    targeting: {
      mode: targetStage.mode,
      origin: targetStage.origin,
      targetPoint: targetStage.targetPoint,
      targetIds: targetStage.targetIds,
      areaSnapshot: targetStage.areaSnapshot,
    },
    targets: targetResults,
    terrain,
  };
}
