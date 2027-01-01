import { assertMeleeReach } from './targeting.js';
import { parseDiceExpression, rollDice, rollWithRules } from '../dice/index.js';
import { createDamagePreview } from '../engine/state.js';
import { resolveStatuses } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { normalizeActionDefinition } from './model.js';
import { attachDefenseReplay } from './reaction-defense.js';
import { resolveActionTargets, isTargetInActionRange } from './targeting.js';
import { resolveTokenFloorId } from '../engine/floors.js';

// The hosted client inspects the same attack modifiers and damage expressions
// as the host. Only the host may roll, settle targets or plan destruction.
const hostedPreview = typeof __RPGMAP_HOSTED__ !== 'undefined' && __RPGMAP_HOSTED__;

function finite(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function cleanText(value, fallback = '') {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || fallback;
}

export function normalizeSituationalModifiers(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const checkBonus = Math.trunc(finite(raw.checkBonus, 0));
  const damageBonus = Math.trunc(finite(raw.damageBonus, 0));
  const label = cleanText(raw.label, '', 60);
  const hand = ['main', 'off', 'two'].includes(raw.hand) ? raw.hand : null;
  const toggles = {};
  if (Number.isSafeInteger(raw.movementSquare) && raw.movementSquare>0) toggles.movementSquare=raw.movementSquare;
  if (['double','run'].includes(raw.mounted)) toggles.mounted = raw.mounted;
  if (raw.criticalFeats !== undefined) toggles.criticalFeats = raw.criticalFeats;
  for (const key of ['powerAttack', 'deadlyAim', 'flanking', 'opportunity', 'duel', 'surprise', 'vitalStrike', 'lethalUnarmed','nonlethal','singleAdjacent','movingOpportunity']) if (typeof raw[key] === 'boolean') toggles[key] = raw[key];
  const weaponDamageType = cleanText(raw.weaponDamageType);
  if (checkBonus === 0 && damageBonus === 0 && !label && !hand && !raw.targetInMelee && !Object.keys(toggles).length && !weaponDamageType) return null;
  return {
    ...(hand ? { hand } : {}),
    ...toggles,
    ...(weaponDamageType ? { weaponDamageType } : {}),
    ...(raw.targetInMelee === true ? { targetInMelee: true } : {}),
    checkBonus: Math.max(-99, Math.min(99, checkBonus)),
    damageBonus: Math.max(-99, Math.min(99, damageBonus)),
    label: label || '临时修正',
  };
}

function normalizeSignedFormula(expr) {
  let text = String(expr ?? '').replace(/\s+/g, '');
  if (!text) return '0';
  let prev = '';
  while (prev !== text) {
    prev = text;
    text = text.replace(/\+\-/g, '-').replace(/\-\+/g, '-').replace(/\-\-/g, '+').replace(/\+\+/g, '+');
  }
  return text.startsWith('+') ? text.slice(1) : text;
}

function resolveSimpleAttributePlaceholder(formula, actor, ruleset, effects = undefined, context = {}) {
  const raw = String(formula ?? '').trim();
  if (!raw) return '0';
  const ctx = { attackType: context.attackType, meters: context.meters, ...(Array.isArray(effects) ? { effects } : {}) };
  const substituted = raw.replace(/@([\p{L}\p{N}_.]+(?:-[\p{L}\p{N}_.]+)*)/gu, (_match, identifier) => {
    // Retain numeric suffixes in known skill IDs, resource IDs and direct
    // attributes. In all other cases “-1” is an arithmetic operator and value.
    let path = identifier;
    while (/-\d+(?:d\d+)?$/i.test(path)) {
      const skill = /^(?:system\.)?skills\.(.+)$/.exec(path);
      if ((skill && actor?.system?.skills?.some(s => s.id === skill[1])) ||
          Object.hasOwn(actor?.system?.attributes || {}, path.replace(/^(?:system\.)?attributes\./, ''))) break;
      path = path.replace(/-\d+(?:d\d+)?$/i, '');
    }
    const suffix = identifier.slice(path.length);
    if (!actor) return '0' + suffix;
    let value = null;
    if (typeof ruleset?.actor?.resolveAttribute === 'function') {
      try {
        value = ruleset.actor.resolveAttribute(actor, path, ctx);
        if (value == null) value = ruleset.actor.resolveAttribute(actor, `system.attributes.${path}`, ctx);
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
    if (context.previewAttack && (value == null || !Number.isFinite(Number(value)))) {
      throw Object.assign(new Error(`无法解析攻击属性 @${path}`), { code: 'invalid_attack_formula' });
    }
    return (Number.isFinite(Number(value)) ? String(Number(value)) : '0') + suffix;
  });
  return normalizeSignedFormula(substituted);
}

function evaluateBonusValue(formula, { actor = null, ruleset = null, rng = undefined, context = {}, effects = undefined } = {}) {
  const text = cleanText(formula == null ? '' : String(formula), '0');
  if (/^[+-]?\d+$/.test(text)) return { value: Number(text), formula: text, roll: null };
  const substituted = resolveSimpleAttributePlaceholder(text, actor, ruleset, effects, context);
  if (hostedPreview || context.previewAttack) {
    parseDiceExpression(substituted);
    if (/[dD]/.test(substituted)) throw Object.assign(new Error('命中加值含额外随机骰，需由 GM 确认'), { code: 'random_attack_bonus' });
  }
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

function evaluateFormulaValue(formula, { actor = null, ruleset = null, rng = undefined, effects = undefined, context } = {}) {
  const raw = cleanText(formula == null ? '' : String(formula), '0');
  const expr = resolveSimpleAttributePlaceholder(raw, actor, ruleset, effects, context);
  const rolled = ruleset?.combat?.rollEffectDice
    ? ruleset.combat.rollEffectDice(expr || '0', rng, context?.metamagic)
    : rollDice(expr || '0', rng ? { rng } : {});
  return {
    expression: expr,
    roll: rolled,
    total: context?.weaponDamage ? Math.round(finite(rolled.total, 0)) : Math.max(0, Math.round(finite(rolled.total, 0))),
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

function extractModifierSources(calc, { extraSources = [], skipBase = false } = {}) {
  const result = [];
  const activeById = new Map();
  if (Array.isArray(calc?.activeBonuses)) {
    for (const item of calc.activeBonuses) {
      if (item?.sourceId) activeById.set(String(item.sourceId), item);
    }
  }
  if (Array.isArray(calc?.sources)) {
    for (const src of calc.sources) {
      if (!src || src.applied === false) continue;
      if (skipBase && /^base:(bab|str|dex|size)$/i.test(String(src.sourceId || ''))) continue;
      const val = Number(src.value);
      if (!Number.isFinite(val) || val === 0) continue;
      const active = src.sourceId ? activeById.get(String(src.sourceId)) : null;
      const rawType = active?.bonusTypeLabel || src.bonusTypeLabel || '';
      const type = rawType && rawType !== '无类型' && rawType !== 'untyped' ? String(rawType) : '';
      result.push({
        label: String(src.label || src.sourceId || '修正'),
        value: Math.trunc(val),
        ...(type ? { type } : {}),
      });
    }
  }
  for (const extra of extraSources) {
    if (!extra) continue;
    const val = Number(extra.value);
    if (!Number.isFinite(val) || val === 0) continue;
    result.push({
      label: String(extra.label || '调整'),
      value: Math.trunc(val),
      ...(extra.type ? { type: String(extra.type) } : {}),
    });
  }
  return result;
}

function runCheckStage({
  action,
  casterActor,
  casterDerived = null,
  casterEffects = [],
  targetToken,
  targetActor,
  targetEffects = [],
  targetDerived = null,
  tactical = null,
  ruleset,
  rng,
  context,
  situationalModifiers = null,
}) {
  const baseCheck = action.check || { kind: 'none' };
  const checkCfg = ruleset?.combat?.adjustCheck?.(baseCheck, tactical) ?? baseCheck;
  const sitCheckBonus = situationalModifiers ? Math.trunc(finite(situationalModifiers.checkBonus, 0)) : 0;
  const sitLabel = situationalModifiers?.label || '';
  const customEval = typeof ruleset?.actions?.evaluateActionCheck === 'function'
    ? ruleset.actions.evaluateActionCheck
    : null;
  const resolveModifier = typeof ruleset?.actions?.resolveActionModifier === 'function'
    ? ruleset.actions.resolveActionModifier
    : null;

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
        casterEffects,
        targetActor,
        targetEffects,
        targetToken,
        bonusFormula: checkCfg.bonusFormula,
        ruleset,
        context,
      });
      if (resolved !== null && resolved !== undefined && Number.isFinite(Number(resolved))) modifierBonus = Number(resolved);
      else if (resolved && resolved.value !== null && resolved.value !== undefined && Number.isFinite(Number(resolved.value))) modifierBonus = Number(resolved.value);
    }
    const evaluatedBonus = modifierBonus !== null
      ? { value: modifierBonus, formula: String(modifierBonus), roll: null }
      : evaluateBonusValue(checkCfg.bonusFormula || '0', { actor: casterActor, ruleset, rng, effects: casterEffects, context });
    const baseModifier = Math.trunc(finite(evaluatedBonus.value, 0));
    const iterative = context?.iterativePenalty || 0;
    const effectiveModifier = baseModifier + sitCheckBonus + (tactical?.attack || 0) + iterative;
    const targetAc = readTargetDefense(targetActor, targetDerived, checkCfg.defenseStat || 'ac', 10);

    const rawBonusFormula = String(checkCfg.bonusFormula ?? '').trim();
    const attackType = checkCfg.attackType || 'melee';
    const defenseStat = checkCfg.defenseStat || 'ac';
    const attackCalc = defenseStat === 'cmd'
      ? casterDerived?.combat?.calculations?.cmb
      : (attackType === 'ranged' || attackType === 'ranged_touch')
        ? casterDerived?.combat?.calculations?.rangedAttack
        : casterDerived?.combat?.calculations?.meleeAttack;
    const isFixedNumeric = Boolean(rawBonusFormula) && !/^[+-]?0$/.test(rawBonusFormula) && /^[+-]?\d+$/.test(rawBonusFormula);
    const extraModSources = [];
    if (iterative) extraModSources.push({ label: '连续攻击', value: iterative });
    if (tactical?.sources) {
      for (const source of tactical.sources) if (source.attack) extraModSources.push({ label: source.label, value: source.attack });
    } else if (tactical?.attack) extraModSources.push({ label: '战技与专长', value: tactical.attack });
    if (sitCheckBonus !== 0) extraModSources.push({ label: sitLabel || '临时修正', value: sitCheckBonus });
    let modifierSources = [];
    if (isFixedNumeric) {
      const fixedVal = Math.trunc(Number(rawBonusFormula));
      modifierSources = extractModifierSources(attackCalc, {
        skipBase: true,
        extraSources: [{ label: '基础加值', value: fixedVal }, ...extraModSources],
      });
    } else if (attackCalc && Number.isFinite(Number(attackCalc.result))) {
      const formulaDiff = baseModifier - Math.trunc(Number(attackCalc.result));
      const extras = formulaDiff !== 0
        ? [{ label: formulaDiff > 0 ? '公式/专长调整' : '公式/减值调整', value: formulaDiff }, ...extraModSources]
        : extraModSources;
      modifierSources = extractModifierSources(attackCalc, { extraSources: extras });
    } else if (extraModSources.length > 0 || baseModifier !== 0) {
      modifierSources = [
        ...(baseModifier !== 0 ? [{ label: '攻击加值', value: baseModifier }] : []),
        ...extraModSources,
      ];
    }

    if (customEval) {
      const customResult = customEval({
        action,
        kind: 'attack',
        casterActor,
        casterEffects,
        targetActor,
        targetEffects, targetDerived,
        targetToken,
        modifier: effectiveModifier,
        targetValue: targetAc,
        defenseBonus: tactical?.defense || 0,
        critThreatMin: checkCfg.critThreatMin,
        critMultiplier: checkCfg.critMultiplier,
        confirmCrit: tactical?.blessed ? false : checkCfg.confirmCrit,
        confirmBonus: tactical?.confirmBonus,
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
          ...(modifierSources.length ? { modifierSources } : {}),
          ...(sitCheckBonus !== 0 ? {
            baseModifier,
            situationalBonus: sitCheckBonus,
            situationalLabel: sitLabel || '临时修正',
          } : {}),
        };
      }
    }

    if (hostedPreview || context.previewAttack) {
      return { kind: 'attack', attackType, modifier: effectiveModifier, modifierSources,
        critThreatMin: checkCfg.critThreatMin };
    }
    const attack = rollD20WithModifier(effectiveModifier, { rng });
    const nat1 = attack.natural === 1;
    const nat20 = attack.natural === 20;
    const critThreat = !targetDerived?.defense?.immuneCrit && !nat1 && (nat20 || (attack.natural !== null && attack.natural >= checkCfg.critThreatMin));
    const hit = !nat1 && (nat20 || attack.total >= targetAc);

    let confirmRoll = null;
    let confirmNatural = null;
    let confirmTotal = null;
    let confirmModifier = null;
    let critConfirmed = false;
    let isCrit = false;
    if (hit && critThreat) {
      if (checkCfg.confirmCrit) {
        const confirm = rollD20WithModifier(effectiveModifier, { rng });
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
      ...(modifierSources.length ? { modifierSources } : {}),
      ...(sitCheckBonus !== 0 ? {
        baseModifier,
        situationalBonus: sitCheckBonus,
        situationalLabel: sitLabel || '临时修正',
      } : {}),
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
    if (hostedPreview || context.previewAttack) return { kind:'save', saveAbility:checkCfg.saveAbility };
    const ability = checkCfg.saveAbility || 'ref';
    const abilityLabel = { fort: '强韧', ref: '反射', will: '意志' }[ability] || ability;
    let dc = null;
    if (resolveModifier) {
      const resolvedDc = resolveModifier({
        action,
        kind: 'save_dc',
        casterActor,
        casterEffects,
        targetActor,
        targetEffects,
        targetToken,
        bonusFormula: checkCfg.dc,
        ruleset,
        context,
      });
      if (resolvedDc !== null && resolvedDc !== undefined && Number.isFinite(Number(resolvedDc))) dc = Number(resolvedDc);
      else if (resolvedDc && resolvedDc.value !== null && resolvedDc.value !== undefined && Number.isFinite(Number(resolvedDc.value))) dc = Number(resolvedDc.value);
    }
    if (dc === null) {
      dc = checkCfg.dc === null ? 10 : evaluateBonusValue(String(checkCfg.dc), { actor: casterActor, ruleset, rng, effects: casterEffects }).value;
    }

    const saveOutcome = checkCfg.saveOutcome || 'negates';
    const settings = ruleset?.combat?.prepareSave?.({ ability, dc, context, targetToken, targetDerived, saveOutcome });
    dc = settings?.dc ?? dc;
    let saveBonus = null;
    if (resolveModifier) {
      const resolvedSave = resolveModifier({
        action,
        kind: 'save',
        saveAbility: ability,
        casterActor,
        casterEffects,
        targetActor,
        targetEffects, targetDerived,
        targetToken,
        ruleset,
        context,
      });
      if (resolvedSave !== null && resolvedSave !== undefined && Number.isFinite(Number(resolvedSave))) saveBonus = Number(resolvedSave);
      else if (resolvedSave && resolvedSave.value !== null && resolvedSave.value !== undefined && Number.isFinite(Number(resolvedSave.value))) saveBonus = Number(resolvedSave.value);
    }
    if (saveBonus === null) saveBonus = readTargetSaveBonus(targetActor, targetDerived, ability);

    const { savePenalty, evasion = 0, rerollOnSuccess } = settings || {};
    if (savePenalty) saveBonus += savePenalty.value;
    const passed = roll => roll.natural === 20 || (roll.natural !== 1 && roll.total >= dc);
    const initial = rollD20WithModifier(saveBonus, { rng });
    const repeat = passed(initial) && rerollOnSuccess;
    const rolled = repeat ? rollD20WithModifier(saveBonus, { rng }) : initial;
    const saveSucceeded = passed(rolled);
    const avoids = evasion > 0 && saveSucceeded;
    const reduces = evasion === 2 && !saveSucceeded;
    const damageMultiplier = avoids ? 0 : reduces ? 0.5 : !saveSucceeded
      ? 1
      : saveOutcome === 'half'
        ? 0.5
        : saveOutcome === 'partial'
          ? checkCfg.partialMultiplier
          : 0;
    const hit = !saveSucceeded || damageMultiplier > 0;
    const outcome = avoids ? 'save_negated' : reduces ? 'save_half' : saveSucceeded
      ? (saveOutcome === 'negates' ? 'save_negated' : saveOutcome === 'half' ? 'save_half' : 'save_partial')
      : 'save_failed';
    const label = avoids || reduces
      ? `${evasion === 2 ? '精通' : ''}反射闪避（${rolled.total} vs DC ${dc} · ${avoids ? '免伤' : '失败减半'}）`
      : saveSucceeded
      ? `${abilityLabel}豁免成功（${rolled.total} vs DC ${dc} · ${saveOutcome === 'negates' ? '免伤' : saveOutcome === 'half' ? '减半' : '部分生效'}）`
      : `${abilityLabel}豁免失败（${rolled.total} vs DC ${dc}）`;

    const saveCalc = targetDerived?.saves?.details?.[ability]?.calculation || null;
    const saveModifierSources = extractModifierSources(saveCalc);
    if (savePenalty) saveModifierSources.push({...savePenalty,applied:true});
    return {
      kind: 'save',
      saveAbility: ability,
      saveOutcome,
      ...(avoids || reduces ? { evasion } : {}),
      saveSucceeded,
      ...(repeat && { initialSave:{ natural:initial.natural, total:initial.total } }),
      hit,
      isCrit: false,
      critThreat: false,
      critConfirmed: false,
      damageMultiplier,
      natural: rolled.natural,
      total: rolled.total,
      modifier: rolled.modifier,
      ...(saveModifierSources.length ? { modifierSources: saveModifierSources } : {}),
      dc,
      targetValue: dc,
      outcome,
      label: repeat ? `${rerollOnSuccess} · 首次 ${initial.total} 通过，重掷 · ${label}` : label,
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
  if (hostedPreview || context.previewAttack) return { kind: 'ruleset_check', expression: expr };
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
  resolvedTargets = null,
  sharedAreaDamage = false,
  casterToken = null,
  casterActor = null,
  origin = null,
  targetPoint = null,
  headingDeg = null,
  explicitTargetIds = [],
  scene = null,
  terrainScene = scene,
  actorsById = new Map(),
  statusDefinitions = [],
  ruleset = null,
  rng = undefined,
  mapPackage = null,
  terrainEnabled = undefined,
  situationalModifiers: rawSituational = null,
  context = {},
} = {}) {
  if (hostedPreview && !context.previewAttack) throw Error('请连接主持人结算动作。');
  const maneuver = ruleset?.actions?.maneuverProfile?.(rawAction, casterActor);
  const action = maneuver || normalizeActionDefinition(rawAction);
  const situationalModifiers = normalizeSituationalModifiers(rawSituational);
  const choices = ruleset?.actions?.weaponDamageTypes?.(action) || [];
  const selectedType = situationalModifiers?.weaponDamageType;
  if (selectedType && !choices.includes(selectedType)) {
    throw Object.assign(new Error('此武器不支持指定的伤害类型'), { code: 'invalid_weapon_options' });
  }
  if (choices.length) action.effects.damage[0].damageType = selectedType || choices[0];
  ruleset?.combat?.normalizeModifiers?.(situationalModifiers);
  const sitDamageBonus = situationalModifiers ? Math.trunc(finite(situationalModifiers.damageBonus, 0)) : 0;
  const reach = ruleset?.actions?.weaponRange?.(action,casterActor);
  const melee=!maneuver && action.category==='attack' && action.check?.attackType==='melee'
    && ['single','multi'].includes(action.targeting.mode) && casterToken;
  const targetStage = resolvedTargets || resolveActionTargets({
    action: reach != null && reach !== action.rangeMeters ? { ...action, rangeMeters: reach } : action,
    casterToken,
    casterActor,
    origin:melee ? casterToken : origin,
    targetPoint,
    headingDeg,
    explicitTargetIds,
    scene,
    terrainScene,
    actorsById,
    mapPackage,
    terrainEnabled,
  });

  if(melee && !context.previewAttack){
    if(targetStage.outOfRangeTargetIds?.length)throw Object.assign(Error('近战目标超出触及范围'),{code:'target_out_of_range'});
    for(const t of targetStage.targets)assertMeleeReach(scene,mapPackage,casterToken,t,reach??action.rangeMeters);
  }
  if (targetStage.pathBlocked) throw new Error('施法路径被实体阻挡，请重新选择落点。');
  if (maneuver) {
    const target = targetStage.targets[0];
    const scale = mapPackage?.metersPerUnit || 1;
    const range = Math.hypot((target?.x - casterToken?.x)*scale, (target?.y - casterToken?.y)*scale,
      (target?.elevationMeters || 0) - (casterToken?.elevationMeters || 0));
    const radii = ((target?.diameterMeters || 1) + (casterToken?.diameterMeters || 1)) / 2;
    if (targetStage.targets.length !== 1 || !casterToken || target?.id === casterToken.id ||
        !Number.isFinite(range) || range > action.rangeMeters + radii + 1e-6 ||
        (mapPackage && resolveTokenFloorId(casterToken,mapPackage) !== resolveTokenFloorId(target,mapPackage))) {
      throw Object.assign(new Error('战技需要一个同层、触及范围内的目标'), { code:'invalid_maneuver_target' });
    }
  }
  const actorMap = actorsById instanceof Map ? actorsById : new Map(Object.entries(actorsById || {}));
  const checkCfg = action.check;
  const effectsCfg = action.effects;
  const casterEffects = safeResolveTargetStatuses(casterToken, casterActor, statusDefinitions, ruleset);
  const derivedByCondition = new Map();
  function deriveCaster(attackType, meters) {
    if (!casterActor || !ruleset?.actor?.derive) return null;
    const key = attackType ? attackType + ':' + meters : 'base';
    if (!derivedByCondition.has(key)) {
      derivedByCondition.set(key, ruleset.actor.derive(casterActor, { effects: casterEffects, attackType, meters }));
    }
    return derivedByCondition.get(key);
  }

  const sharedRolls = context.sharedVitality || [];
  let sharedHealing;
  const selfStatuses = new Set();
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
    const meters = casterToken && mapPackage?.metersPerUnit > 0
      ? Math.hypot(casterToken.x - targetToken.x, casterToken.y - targetToken.y) * mapPackage.metersPerUnit
      : Infinity;
    const rider = p=>{
      const token=scene?.tokens?.find(t=>t.id===p.rider && t.placement==='map' && t.actorId===p.actorId && (t.actorLink!==false)===p.linked);
      if (!token || !mapPackage || resolveTokenFloorId(token,mapPackage)!==resolveTokenFloorId(targetToken,mapPackage)
        || !isTargetInActionRange({origin:token,targetPoint:targetToken,casterToken:token,targetToken,rangeMeters:1.5,mapPackage}).inRange) return;
      const linked={actors:[...actorMap.values()],scenes:[scene],activeSceneId:scene.id};
      const actor=resolveTokenActor(linked,token.id,{ruleset}).actor;
      const effects=safeResolveTargetStatuses(token,actor,statusDefinitions,ruleset);
      return {actor,stats:ruleset.actor.derive(actor,{effects})};
    };
    const sight = ruleset?.actions?.attackSight?.(action,casterActor,targetActor,casterEffects,statuses,meters,
      {...context,casterToken,targetToken,sceneId:scene?.id,rider});
    let targetDerived = null;
    if (targetActor && ruleset?.actor?.derive) {
      targetDerived = ruleset.actor.derive(targetActor, { effects: statuses, fear: context.fear,
        aidedDefense:sight?.aidDefense?.value, ignoreShield:sight?.opening,
        singleAdjacent:situationalModifiers?.singleAdjacent, movingOpportunity:situationalModifiers?.opportunity && situationalModifiers?.movingOpportunity,
        attackerToken:casterToken,attacker:casterActor, spellSave:action.category === 'spell', unseen:sight?.unseen, attackerEffects:casterEffects, defenderToken:targetToken, sceneId:scene?.id,
        saveTags: context.saveTags, lighting: context.lighting || scene?.settings?.lighting });
    }
    const attackType = action.category === 'attack' && checkCfg.kind === 'attack' ? checkCfg.attackType : null;
    const casterDerived = deriveCaster(attackType, meters);
    const casterDamageBonus = Math.trunc(finite(casterDerived?.combat?.damageBonus, 0));
    const damageContext = { ...context, attackType, meters, weaponDamage: !!attackType && !!ruleset?.actions?.mitigateWeaponDamage };
    const tactical = ruleset?.actions?.contextualAttack?.(action, casterActor, targetActor, meters, {
      ...situationalModifiers, sight, casterToken, casterEffects, targetEffects:statuses, sceneId:scene?.id, ledger:context.protectionLedger,
      strMod: casterDerived?.abilities?.str?.mod, dexMod: casterDerived?.abilities?.dex?.mod,
      shieldPenalty: casterDerived?.combat?.shieldPenalty, fullAttack: context.fullAttack, explain: true,
      combat: casterDerived?.combat, defense: targetDerived?.defense,
    });
    const check = context.noSaveFor?.has(targetToken.id) ? {kind:'none',label:'无豁免',hit:true,damageMultiplier:1}
      : context.pairedArrow ? { ...context.pairedArrow, isCrit:false, critConfirmed:false, critThreat:false } : runCheckStage({
      tactical,
      action,
      casterActor,
      casterDerived,
      casterEffects,
      targetToken,
      targetActor,
      targetEffects: statuses, targetDerived,
      ruleset,
      rng,
      context: { ...context, attackType, meters, sight },
      situationalModifiers,
    });

    if (sight?.aidDefense?.uses?.length) check.aidDefense=sight.aidDefense.uses;
    const { damageRows, conditions } = ruleset?.combat?.damagePlan?.({ action, effectsCfg, tactical, check, context })
      ?? { damageRows: effectsCfg.damage, conditions: effectsCfg.conditionalEffects };
    if (tactical?.selfStatus) selfStatuses.add(tactical.selfStatus);
    const firstDamageBonus = check.kind === 'attack' ? casterDamageBonus + (tactical?.damage || 0) : 0;
    if (hostedPreview || context.previewAttack) {
      const segmentInfo = (segment, bonus = 0) => {
        const formula = resolveSimpleAttributePlaceholder(segment.formula, casterActor, ruleset, casterEffects, damageContext);
        parseDiceExpression(formula);
        return { label: segment.label, formula, bonus, damageType: segment.damageType, multiplyOnCrit: segment.multiplyOnCrit !== false };
      };
      const damage = damageRows.map((segment, i) => segmentInfo(segment, i === 0 ? firstDamageBonus + sitDamageBonus : 0));
      for (const condition of conditions) {
        if (condition.auto || statuses.some(s => statusMatchesAny(s, condition.whenTargetHasStatus))) {
          damage.push(...condition.extraDamage.map(seg => segmentInfo(seg)));
        }
      }
      return { tokenId: targetToken.id, targetName, check, damage, meters, ...(tactical?.firstAttack && { firstAttack:tactical.firstAttack }), tacticalSources: tactical?.sources || [], tacticalNotes: tactical?.notes || [] };
    }
    const damageSegments = [];
    const damageRolls = (segment, first, factor, bonus) => {
      const results = [first];
      if (ruleset?.actions?.rerollCriticalDamage) {
        for (let i = 1; i < factor; i++) results.push(evaluateFormulaValue(segment.formula, {
          actor: casterActor, ruleset, rng, effects: casterEffects, context: damageContext,
        }));
      }
      const totals = results.map(roll => roll.total + bonus);
      const sum = results.length === 1 ? totals[0] * factor : totals.reduce((n, v) => n + v, 0);
      return { sum, details: results.length > 1 ? {
        criticalTotals: totals,
        criticalDice: results.map(r => Array.isArray(r.roll?.rolls) ? [...r.roll.rolls] : []),
      } : {} };
    };
    const conditionalTriggers = [];
    const criticalOnly = new Set();
    const queuedApply = [];
    const queuedRemove = [];

    const canDealDamage = check.kind === 'save'
      ? check.damageMultiplier > 0
      : (check.hit === true);

    if (canDealDamage) {
      const mult = check.kind === 'save' ? check.damageMultiplier : 1;
      for (const [segIndex, segment] of damageRows.entries()) {
        const rolled = sharedRolls[segIndex] || evaluateFormulaValue(segment.formula, { actor: casterActor, ruleset, rng, effects: casterEffects, context: damageContext });
        if (sharedAreaDamage) sharedRolls[segIndex] = rolled;
        const segSitBonus = segIndex === 0 ? sitDamageBonus : 0;
        const segStatusDamageBonus = segIndex === 0 ? firstDamageBonus : 0;
        const critFactor = check.isCrit && segment.multiplyOnCrit !== false
          ? Math.max(1, finite(check.critMultiplier ?? checkCfg.critMultiplier, 2))
          : 1;
        const adjustedTotal = Math.max(0, rolled.total + segSitBonus + segStatusDamageBonus);
        const critical = damageRolls(segment, rolled, critFactor, segSitBonus + segStatusDamageBonus);
        const criticalExtra = check.isCrit && !segIndex && tactical?.criticalBonus ? check.critMultiplier : 0;
        const preSaveAmount = critical.sum + criticalExtra;
        const finalAmount = Math.max(0, Math.floor(preSaveAmount * mult));
        damageSegments.push({
          label: segment.label,
          formula: rolled.expression,
          damageType: segment.damageType,
          woundType: segment.woundType || 'L',
          rawTotal: adjustedTotal,
          ...critical.details,
          ...(criticalExtra && { criticalExtra }),
          ...(segSitBonus !== 0 ? {
            baseTotal: rolled.total,
            situationalBonus: segSitBonus,
            situationalLabel: situationalModifiers?.label || '临时修正',
          } : {}),
          ...(segStatusDamageBonus !== 0 ? {
            statusDamageBonus: segStatusDamageBonus,
          } : {}),
          critMultiplier: critFactor,
          saveMultiplier: mult,
          amount: finalAmount,
          roll: rolled.roll,
          source: 'base',
        });
      }
    }

    // 条件 Buff 联动：目标带有指定 Buff ID / 名称 / 标签时触发额外伤害或附加状态
    for (const conditional of conditions) {
      const matched = conditional.auto || statuses.find(status => statusMatchesAny(status, conditional.whenTargetHasStatus));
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
          const rolled = evaluateFormulaValue(extra.formula, { actor: casterActor, ruleset, rng, effects: casterEffects, context: damageContext });
          const critFactor = check.isCrit && extra.multiplyOnCrit !== false
            ? Math.max(1, finite(check.critMultiplier ?? checkCfg.critMultiplier, 2))
            : 1;
          const critical = damageRolls(extra, rolled, critFactor, 0);
          const amount = Math.max(0, Math.floor(critical.sum * mult));
          triggerRecord.extraDamage += amount;
          if (extra.critOnly) criticalOnly.add(damageSegments.length);
          damageSegments.push({
            label: extra.label || conditional.label,
            formula: rolled.expression,
            damageType: extra.damageType,
            woundType: extra.woundType || 'L',
            rawTotal: rolled.total,
            ...critical.details,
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
      const rolled = sharedHealing || context.sharedVitality?.[0] || evaluateFormulaValue(effectsCfg.healing.formula, { actor: casterActor, ruleset, rng, effects: casterEffects, context });
      if (sharedAreaDamage) sharedHealing = rolled;
      if (context.sharedVitality) context.sharedVitality[0] = rolled;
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
    const outcome = maneuver && ruleset.actions.maneuverOutcome(action, casterActor, targetActor, check);
    if (outcome?.status) queuedApply.push({ statusId: outcome.status, trigger:'onHit', stacks:1,
      ...(outcome.rounds ? { duration:{unit:'rounds',value:outcome.rounds} } : {}) });

    // Capture the rolled amounts before DR, resistance and finite wards. A
    // pending AC reaction may free a ward for a later hit in the same attack.
    const rawDamage = check.kind === 'attack' ? damageSegments.map(({ amount, woundType }) => ({ amount, woundType })) : null;
    function mitigate(check, damageSegments, context, tactical) {
      ruleset?.combat?.beforeMitigation?.({ tactical, check, damageSegments, context });
      const mitigation = ruleset?.actions?.mitigateWeaponDamage?.({
        action, segments: damageSegments, check, damageTraits:tactical?.damageTraits, penetration:tactical?.penetration, bypassDR:tactical?.bypassDR, protectionLedger: context.protectionLedger,
        activeAbility: context.activeAbility === true,
        defense: targetActor && damageSegments.length && (action.category === 'attack' || context.activeAbility)
          ? targetDerived?.defense : null,
      });
      ruleset?.combat?.afterMitigation?.({ tactical, targetDerived, targetToken, check, damageSegments, context });
      return mitigation;
    }
    const mitigation = mitigate(check, damageSegments, context, tactical);
    const totalDamage = damageSegments.reduce((sum, seg) => sum + finite(seg.amount, 0), 0);
    const beforeRiders = tactical?.onHit?.length && check.isCrit ? structuredClone(queuedApply) : null;
    if (tactical?.onHit?.length) ruleset.actions.resolveWeaponRiders?.({
      effects:tactical.onHit,check,totalDamage,defense:targetDerived?.defense,applied:queuedApply,rng,
      save:(ability,dc)=>runCheckStage({
        action:{...action,check:{kind:'save',saveAbility:ability,dc,saveOutcome:'negates'}},
        casterActor,casterDerived,casterEffects,targetToken,targetActor,targetEffects:statuses,
        targetDerived,ruleset,rng,context:{},
      }),
    });
    if (check.isCrit && tactical?.critical?.length && ruleset?.combat?.resolveCritical) {
      queuedApply.push(...ruleset.combat.resolveCritical({
        selected:tactical.critical, check, action, target:targetActor, defense:targetDerived.defense,
        effects:statuses, combat:casterDerived.combat, rng,
        save:dc => runCheckStage({
          action:{ ...action, check:{kind:'save',saveAbility:'fort',dc,saveOutcome:'negates'} },
          casterActor, casterDerived, casterEffects, targetToken, targetActor, targetEffects:statuses,
          targetDerived, ruleset, rng, context:{},
        }),
      }));
    }
    const woundBreakdown = { B: 0, L: 0, A: 0 };
    for (const seg of damageSegments) {
      const slot = ['B', 'L', 'A'].includes(seg.woundType) ? seg.woundType : 'L';
      woundBreakdown[slot] += finite(seg.amount, 0);
    }
    const primaryWoundType = damageSegments[0]?.woundType || 'L';

    const row = {
      targetId: String(targetToken.id),
      tokenId: String(targetToken.id),
      actorId: targetToken.actorId ? String(targetToken.actorId) : null,
      targetName,
      actorLink: targetToken.actorLink !== false,
      ...(outcome ? { maneuver: outcome } : {}),
      check,
      damageSegments,
      ...mitigation,
      ...(tactical?.sources ? { tacticalSources: tactical.sources } : {}),
      ...(tactical?.notes ? { tacticalNotes: tactical.notes } : {}),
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
    if (rawDamage) attachDefenseReplay(row, {
      rawDamage, criticalOnly, mitigate, context, tactical, sight, statuses, beforeRiders,
      resolveRiders: ruleset?.actions?.resolveWeaponRiders, defense: targetDerived?.defense,
    });
    return row;
  });

  if (hostedPreview) return { targets: targetResults };
  if (selfStatuses.size && !context.previewAttack && casterToken) {
    const token = casterToken;
    targetResults.push({tokenId:token.id,targetId:token.id,actorId:token.actorId,actorLink:token.actorLink !== false,
      targetName:token.name || casterActor.name, check:{kind:'none',label:'攻击后的状态'},
      applyStatuses:[...selfStatuses].map(statusId=>({statusId,stacks:1,trigger:'always',duration:{unit:'rounds',value:1}}))});
  }

  // 第 4 段：Terrain（地形破坏预计算，复用 createDamagePreview）
  const shouldRunTerrain = terrainEnabled === false || action.environmentDestruction?.mode === 'none'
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
  if (shouldRunTerrain && targetStage.areaTerrain) {
    terrain = targetStage.areaTerrain;
  } else if (shouldRunTerrain && targetStage.areaSnapshot && Array.isArray(mapPackage?.features)) {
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
      ...(melee && {meleeReach:reach??action.rangeMeters}),
      origin: targetStage.origin,
      targetPoint: targetStage.targetPoint,
      targetIds: targetStage.targetIds,
      outOfRangeTargetIds: targetStage.outOfRangeTargetIds || [],
      outOfRangeTargets: targetStage.outOfRangeTargets || [],
      ...(targetStage.targetPointOutOfRange ? {
        targetPointOutOfRange: true,
        targetPointDistanceMeters: targetStage.targetPointDistanceMeters,
      } : {}),
      areaSnapshot: targetStage.areaSnapshot,
      ...(targetStage.path && { path: targetStage.path }),
      ...(targetStage.review === true && { review: true }),
    },
    targets: targetResults,
    terrain,
    ...(situationalModifiers ? { situationalModifiers } : {}),
  };
}
