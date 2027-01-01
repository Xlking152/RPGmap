/**
 * 通用技能 / 法术声明式数据模型（ActionDefinition）。
 * 兼容 PF1e（d20 攻击 / 重击威胁与确认 / 强韧反射意志豁免）与无限跑团（B/L/A 伤势槽 / d10 成功池）。
 */

import { MAX_STATUS_DURATION } from '../status/limits.js';
// A single player may maintain a large spellbook and multiple loadouts.
export const MAX_ACTOR_ACTIONS = 4096;
export const ACTION_CATEGORIES = Object.freeze(['attack', 'spell', 'ability', 'item']);
export const ACTION_TARGETING_MODES = Object.freeze(['self', 'single', 'multi', 'circle', 'cone', 'line', 'rect']);
export const ACTION_CHECK_KINDS = Object.freeze(['none', 'attack', 'save', 'ruleset_check']);
export const ACTION_ATTACK_TYPES = Object.freeze(['melee', 'ranged', 'touch', 'ranged_touch']);
export const ACTION_SAVE_ABILITIES = Object.freeze(['fort', 'ref', 'will']);
export const ACTION_SAVE_OUTCOMES = Object.freeze(['half', 'negates', 'partial']);
export const ACTION_EFFECT_TRIGGERS = Object.freeze(['onHit', 'onCrit', 'onSaveFail', 'always']);
export const ACTION_WOUND_TYPES = Object.freeze(['B', 'L', 'A']);
export const ACTION_DURATION_UNITS = Object.freeze(['turns', 'rounds']);
export const ACTION_COST_TYPES = Object.freeze(['none', 'action', 'spellSlot', 'resource', 'ammo']);
export const ICON_TONES = Object.freeze(['fire', 'frost', 'lightning', 'acid', 'holy', 'arcane', 'martial', 'nature', 'shadow', 'tech', 'item', 'neutral']);

const CATEGORY_SET = new Set(ACTION_CATEGORIES);
const TARGETING_MODE_SET = new Set(ACTION_TARGETING_MODES);
const CHECK_KIND_SET = new Set(ACTION_CHECK_KINDS);
const ATTACK_TYPE_SET = new Set(ACTION_ATTACK_TYPES);
const SAVE_ABILITY_SET = new Set(ACTION_SAVE_ABILITIES);
const SAVE_OUTCOME_SET = new Set(ACTION_SAVE_OUTCOMES);
const TRIGGER_SET = new Set(ACTION_EFFECT_TRIGGERS);
const WOUND_TYPE_SET = new Set(ACTION_WOUND_TYPES);
const DURATION_UNIT_SET = new Set(ACTION_DURATION_UNITS);
const ICON_TONE_SET = new Set(ICON_TONES);
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function plainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function cleanText(value, fallback = '', maxLength = 240) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLength);
  return trimmed || fallback;
}

function finite(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function nonNegative(value, fallback = 0) {
  return Math.max(0, finite(value, fallback));
}

function normalizeDuration(raw) {
  if (raw == null) return null;
  if (Number.isInteger(Number(raw)) && Number(raw) > 0 && typeof raw !== 'object') {
    const val = Math.min(MAX_STATUS_DURATION, Math.floor(Number(raw)));
    return { unit: 'rounds', value: val };
  }
  if (!plainObject(raw)) return null;
  const unit = DURATION_UNIT_SET.has(String(raw.unit || 'rounds')) ? String(raw.unit || 'rounds') : null;
  const value = Math.floor(finite(raw.value ?? raw.initial, 0));
  if (!unit || value <= 0 || value > MAX_STATUS_DURATION) return null;
  return { unit, value };
}

function normalizeFormula(raw) {
  if (raw === undefined || raw === null || raw === '') return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160);
}

function normalizeDamageEntry(raw, fallbackLabel = '伤害') {
  if (raw == null) return null;
  if (typeof raw === 'string' || typeof raw === 'number') {
    const formula = normalizeFormula(raw);
    if (!formula) return null;
    return {
      formula,
      damageType: '',
      woundType: 'L',
      label: fallbackLabel,
      multiplyOnCrit: true,
    };
  }
  if (!plainObject(raw)) return null;
  const formula = normalizeFormula(raw.formula ?? raw.expression ?? raw.amount);
  if (!formula) return null;
  const rawWound = cleanText(raw.woundType ?? raw.slot ?? 'L', 'L', 4).toUpperCase();
  return {
    formula,
    damageType: cleanText(raw.damageType ?? raw.type, '', 40),
    woundType: WOUND_TYPE_SET.has(rawWound) ? rawWound : 'L',
    label: cleanText(raw.label ?? raw.name, fallbackLabel, 60),
    multiplyOnCrit: raw.multiplyOnCrit !== false,
  };
}

function normalizeHealing(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'string' || typeof raw === 'number') {
    const formula = normalizeFormula(raw);
    return formula ? { formula, woundType: 'L', label: '治疗' } : null;
  }
  if (!plainObject(raw)) return null;
  const formula = normalizeFormula(raw.formula ?? raw.expression ?? raw.amount);
  if (!formula) return null;
  const rawWound = cleanText(raw.woundType ?? raw.slot ?? 'L', 'L', 4).toUpperCase();
  return {
    formula,
    woundType: WOUND_TYPE_SET.has(rawWound) ? rawWound : 'L',
    label: cleanText(raw.label ?? raw.name, '治疗', 60),
  };
}

function normalizeStatusOp(raw, defaultTrigger = 'onHit') {
  if (typeof raw === 'string') {
    const statusId = cleanText(raw, '', 160);
    return statusId ? {
      statusId,
      stacks: 1,
      duration: null,
      trigger: TRIGGER_SET.has(defaultTrigger) ? defaultTrigger : 'onHit',
      note: '',
    } : null;
  }
  if (!plainObject(raw)) return null;
  const statusId = cleanText(raw.statusId ?? raw.definitionId ?? raw.id, '', 160);
  if (!statusId || DANGEROUS_KEYS.has(statusId)) return null;
  const trigger = TRIGGER_SET.has(String(raw.trigger || defaultTrigger))
    ? String(raw.trigger || defaultTrigger)
    : defaultTrigger;
  const stacks = Math.max(1, Math.min(99, Math.floor(finite(raw.stacks, 1))));
  return {
    statusId,
    stacks,
    duration: raw.indefinite === true ? null : normalizeDuration(raw.duration),
    ...(raw.indefinite === true && { indefinite: true }),
    trigger,
    note: cleanText(raw.note, '', 240),
  };
}

function normalizeRemoveStatusOp(raw, defaultTrigger = 'onHit') {
  if (typeof raw === 'string') {
    const statusId = cleanText(raw, '', 160);
    return statusId ? { statusId, trigger: TRIGGER_SET.has(defaultTrigger) ? defaultTrigger : 'onHit' } : null;
  }
  if (!plainObject(raw)) return null;
  const statusId = cleanText(raw.statusId ?? raw.definitionId ?? raw.id, '', 160);
  if (!statusId || DANGEROUS_KEYS.has(statusId)) return null;
  const trigger = TRIGGER_SET.has(String(raw.trigger || defaultTrigger))
    ? String(raw.trigger || defaultTrigger)
    : defaultTrigger;
  return { statusId, trigger };
}

function normalizeConditionalEffect(raw) {
  if (!plainObject(raw)) return null;
  const rawMatch = raw.whenTargetHasStatus ?? raw.statusId ?? raw.status;
  const list = Array.isArray(rawMatch) ? rawMatch : rawMatch ? [rawMatch] : [];
  const whenTargetHasStatus = [...new Set(list.map(item => cleanText(String(item ?? ''), '', 160)).filter(Boolean))].slice(0, 16);
  if (!whenTargetHasStatus.length) return null;
  const extraDamage = (Array.isArray(raw.extraDamage) ? raw.extraDamage : (raw.extraDamage ? [raw.extraDamage] : []))
    .slice(0, 8)
    .map(item => normalizeDamageEntry(item, '条件附加伤害'))
    .filter(Boolean);
  const applyStatuses = (Array.isArray(raw.applyStatuses) ? raw.applyStatuses : [])
    .slice(0, 8)
    .map(item => normalizeStatusOp(item, 'always'))
    .filter(Boolean);
  const removeStatuses = (Array.isArray(raw.removeStatuses) ? raw.removeStatuses : [])
    .slice(0, 8)
    .map(item => normalizeRemoveStatusOp(item, 'always'))
    .filter(Boolean);
  if (!extraDamage.length && !applyStatuses.length && !removeStatuses.length) return null;
  return {
    label: cleanText(raw.label ?? raw.name, '状态联动', 80),
    whenTargetHasStatus,
    extraDamage,
    applyStatuses,
    removeStatuses,
  };
}

function normalizeTargeting(raw) {
  const source = plainObject(raw) ? raw : {};
  const mode = TARGETING_MODE_SET.has(String(source.mode || 'single'))
    ? String(source.mode || 'single')
    : 'single';
  const sizeMeters = nonNegative(source.sizeMeters ?? source.radiusMeters ?? source.rangeMeters ?? source.lengthMeters, 0);
  const widthRaw = source.widthMeters ?? source.width;
  const widthMeters = widthRaw === undefined || widthRaw === null || widthRaw === ''
    ? (mode === 'line' ? 1.5 : mode === 'rect' ? Math.max(1.5, sizeMeters) : 0)
    : nonNegative(widthRaw, 0);
  const angleDeg = Math.max(1, Math.min(359, finite(source.angleDeg, 60)));
  const maxTargetsRaw = source.maxTargets;
  const maxTargets = maxTargetsRaw === undefined || maxTargetsRaw === null || maxTargetsRaw === ''
    ? null
    : Math.max(1, Math.min(64, Math.floor(finite(maxTargetsRaw, 1))));
  return {
    mode,
    sizeMeters,
    widthMeters,
    angleDeg,
    includeAllies: source.includeAllies === true,
    includeSelf: typeof source.includeSelf === 'boolean' ? source.includeSelf : mode === 'self',
    maxTargets,
  };
}

function normalizeCheck(raw) {
  const source = plainObject(raw) ? raw : {};
  const kind = CHECK_KIND_SET.has(String(source.kind || 'none'))
    ? String(source.kind || 'none')
    : 'none';
  const attackType = ATTACK_TYPE_SET.has(String(source.attackType || ''))
    ? String(source.attackType)
    : (kind === 'attack' ? 'melee' : null);
  const critThreatRaw = Math.floor(finite(source.critThreatMin, 20));
  const critThreatMin = Math.max(2, Math.min(20, critThreatRaw));
  const critMultRaw = Math.floor(finite(source.critMultiplier, 2));
  const critMultiplier = Math.max(1, Math.min(6, critMultRaw));
  const saveAbility = SAVE_ABILITY_SET.has(String(source.saveAbility || ''))
    ? String(source.saveAbility)
    : (kind === 'save' ? 'ref' : null);
  const saveOutcome = SAVE_OUTCOME_SET.has(String(source.saveOutcome || 'negates'))
    ? String(source.saveOutcome || 'negates')
    : 'negates';
  const partialMultiplierRaw = Number(source.partialMultiplier);
  const partialMultiplier = Number.isFinite(partialMultiplierRaw) && partialMultiplierRaw >= 0 && partialMultiplierRaw <= 1
    ? partialMultiplierRaw
    : 0.5;
  const dc = source.dc === undefined || source.dc === null || source.dc === ''
    ? null
    : (typeof source.dc === 'number' && Number.isFinite(source.dc) ? source.dc : normalizeFormula(source.dc));
  const targetRaw = source.target;
  const target = targetRaw === undefined || targetRaw === null || targetRaw === ''
    ? null
    : (Number.isFinite(Number(targetRaw)) ? Number(targetRaw) : null);

  return {
    kind,
    attackType,
    bonusFormula: normalizeFormula(source.bonusFormula ?? source.attackBonus ?? source.modifier ?? ''),
    critThreatMin,
    critMultiplier,
    confirmCrit: source.confirmCrit !== false,
    defenseStat: cleanText(source.defenseStat, attackType === 'touch' || attackType === 'ranged_touch' ? 'touchAc' : 'ac', 40),
    saveAbility,
    dc,
    saveOutcome,
    partialMultiplier,
    diceMode: cleanText(source.diceMode, '', 24) || null,
    target,
    threshold: source.threshold!=null && source.threshold!=='' && Number.isFinite(Number(source.threshold)) ? Math.max(2, Math.min(10, Math.floor(Number(source.threshold)))) : null,
    ...(typeof source.explodeOnTen==='boolean'&&{explodeOnTen:source.explodeOnTen}),
    ...(typeof source.extraSuccessOnTen==='boolean'&&{extraSuccessOnTen:source.extraSuccessOnTen}),
    expression: normalizeFormula(source.expression ?? ''),
  };
}

function normalizeEffects(raw) {
  const source = plainObject(raw) ? raw : {};
  const damage = [];
  if (source.primaryDamage != null) {
    const primary = normalizeDamageEntry(source.primaryDamage, '主伤害');
    if (primary) damage.push(primary);
  }
  if (Array.isArray(source.damage)) {
    for (const [index, entry] of source.damage.slice(0, 12).entries()) {
      const normalized = normalizeDamageEntry(entry, index === 0 && !damage.length ? '主伤害' : `附加伤害 ${index + 1}`);
      if (normalized) damage.push(normalized);
    }
  } else if (source.damage != null && !source.primaryDamage) {
    const single = normalizeDamageEntry(source.damage, '主伤害');
    if (single) damage.push(single);
  }
  if (Array.isArray(source.bonusDamage)) {
    for (const entry of source.bonusDamage.slice(0, 8)) {
      const normalized = normalizeDamageEntry(entry, '附加伤害');
      if (normalized) damage.push(normalized);
    }
  }
  const healing = normalizeHealing(source.healing);
  const conditionalEffects = (Array.isArray(source.conditionalEffects) ? source.conditionalEffects : [])
    .slice(0, 12)
    .map(normalizeConditionalEffect)
    .filter(Boolean);
  const applyStatuses = (Array.isArray(source.applyStatuses) ? source.applyStatuses : [])
    .slice(0, 12)
    .map(item => normalizeStatusOp(item, 'onHit'))
    .filter(Boolean);
  const removeStatuses = (Array.isArray(source.removeStatuses) ? source.removeStatuses : [])
    .slice(0, 12)
    .map(item => normalizeRemoveStatusOp(item, 'onHit'))
    .filter(Boolean);
  return {
    damage,
    healing,
    conditionalEffects,
    applyStatuses,
    removeStatuses,
  };
}

function normalizeTerrain(raw) {
  if (raw == null) {
    return {
      enabled: false,
      damageValue: 0,
      affectsDoors: false,
      affectsWalls: false,
      affectsDestructible: false,
      severeDamage: false,
      craterEnabled: false,
      categories: [],
    };
  }
  const source = plainObject(raw) ? raw : {};
  const damageValue = nonNegative(source.damageValue ?? source.terrainDamage ?? source.damage, 0);
  const affectsDoors = source.affectsDoors === true;
  const affectsWalls = source.affectsWalls === true;
  const affectsDestructible = source.affectsDestructible !== false && (source.affectsDestructible === true || (!affectsDoors && !affectsWalls));
  const explicitCategories = Array.isArray(source.categories)
    ? [...new Set(source.categories.map(item => cleanText(String(item ?? ''), '', 40)).filter(Boolean))]
    : [];
  const derivedCategories = explicitCategories.length ? explicitCategories : [
    ...(affectsDoors ? ['door'] : []),
    ...(affectsWalls ? ['wall', 'building'] : []),
    ...(affectsDestructible ? ['terrain', 'vegetation', 'bridge'] : []),
  ];
  const enabled = source.enabled !== false && damageValue > 0;
  return {
    enabled,
    damageValue,
    affectsDoors,
    affectsWalls,
    affectsDestructible,
    severeDamage: source.severeDamage === true,
    craterEnabled: source.craterEnabled === true,
    categories: derivedCategories,
  };
}

export function normalizeCost(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'string') return { label: cleanText(raw, '', 80) };
  if (!plainObject(raw)) return null;
  const cost = {};
  const rawType = raw.type !== undefined ? cleanText(String(raw.type), '', 32) : '';
  // Preserve unknown names in imported cards so automatic payment can reject them.
  if (rawType) cost.type = rawType;

  const hasSpellLevel = raw.spellLevel !== undefined && raw.spellLevel !== null && raw.spellLevel !== '';
  let spellLevel = null;
  if (hasSpellLevel) {
    const parsedLevel = Number(raw.spellLevel);
    if (Number.isFinite(parsedLevel)) {
      spellLevel = Math.max(0, Math.min(9, Math.trunc(parsedLevel)));
      cost.spellLevel = spellLevel;
    }
  } else if (cost.type === 'spellSlot') {
    spellLevel = 1;
    cost.spellLevel = 1;
  }

  if (raw.resourceId !== undefined && raw.resourceId !== null && raw.resourceId !== '') {
    cost.resourceId = cleanText(String(raw.resourceId), '', 80);
  }
  if (raw.itemId !== undefined && raw.itemId !== null && raw.itemId !== '') {
    cost.itemId = cleanText(String(raw.itemId), '', 120);
  }
  if (raw.itemName !== undefined && raw.itemName !== null && raw.itemName !== '') {
    cost.itemName = cleanText(String(raw.itemName), '', 120);
  }
  if (cost.type === 'ammo') {
    const perShot = Math.max(1, Math.floor(finite(raw.perShot ?? raw.amount, 1) || 1));
    cost.perShot = perShot;
    cost.amount = perShot;
    if (raw.infinite === true) cost.infinite = true;
  } else if (raw.amount !== undefined && raw.amount !== null && raw.amount !== '') {
    cost.amount = nonNegative(raw.amount, 1);
  } else if (cost.type === 'spellSlot' || cost.type === 'resource') {
    cost.amount = (cost.type === 'spellSlot' && spellLevel === 0) ? 0 : 1;
  }

  if (raw.label !== undefined && raw.label !== null && raw.label !== '') {
    cost.label = cleanText(String(raw.label), '', 80);
  } else if (cost.type === 'spellSlot' && spellLevel !== null) {
    cost.label = spellLevel === 0 ? '0 环戏法' : `${spellLevel} 环法术位`;
  } else if (cost.type === 'resource' && cost.resourceId) {
    cost.label = cost.resourceId;
  } else if (cost.type === 'ammo') {
    cost.label = cost.itemName || '弹药';
  }

  return Object.keys(cost).length ? cost : null;
}

export function normalizeActionDefinition(raw = {}) {
  const source = plainObject(raw) ? raw : {};
  const id = cleanText(source.id, '', 120) || 'action-unnamed';
  const name = cleanText(source.name ?? source.label, id, 120);
  const category = CATEGORY_SET.has(String(source.category || 'ability'))
    ? String(source.category || 'ability')
    : 'ability';
  const terrainInput = source.terrain ?? (source.terrainDamage !== undefined ? { damageValue: source.terrainDamage } : null);
  const rawIcon = cleanText(source.icon, '', 160);
  const rawIconTone = cleanText(source.iconTone, '', 24).toLowerCase();
  const iconTone = ICON_TONE_SET.has(rawIconTone) ? rawIconTone : '';
  const rawAmmo = plainObject(source.ammo) ? source.ammo : null;
  let ammo = null;
  if (rawAmmo) {
    const ammoItemId = cleanText(rawAmmo.itemId, '', 120);
    const ammoItemName = cleanText(rawAmmo.itemName ?? rawAmmo.ammoName, '', 120);
    const ammoInfinite = rawAmmo.infinite === true;
    if (ammoItemId || ammoItemName || ammoInfinite || rawAmmo.perShot !== undefined) {
      ammo = {
        ...(ammoItemId ? { itemId: ammoItemId } : {}),
        ...(ammoItemName ? { itemName: ammoItemName } : {}),
        perShot: Math.max(1, Math.floor(finite(rawAmmo.perShot, 1) || 1)),
        ...(ammoInfinite ? { infinite: true } : {}),
      };
    }
  }
  const rawEnvDestruct = plainObject(source.environmentDestruction) ? source.environmentDestruction : null;
  const envMode = rawEnvDestruct && ['none', 'progressive', 'to_rubble', 'obliterate'].includes(String(rawEnvDestruct.mode || '').toLowerCase())
    ? String(rawEnvDestruct.mode).toLowerCase()
    : null;
  const environmentDestruction = rawEnvDestruct ? {
    ...(envMode ? { mode: envMode } : {}),
    ...(envMode === 'obliterate' && Number.isFinite(rawEnvDestruct.pitDepthMeters)
      ? { pitDepthMeters: Math.max(0, Math.min(1000, rawEnvDestruct.pitDepthMeters)) } : {}),
    ...(cleanText(rawEnvDestruct.damageType, '', 24) ? { damageType: cleanText(rawEnvDestruct.damageType, '', 24).toLowerCase() } : {}),
    ...(rawEnvDestruct.maxMaterialTier !== undefined && rawEnvDestruct.maxMaterialTier !== null && rawEnvDestruct.maxMaterialTier !== ''
      ? { maxMaterialTier: rawEnvDestruct.maxMaterialTier }
      : {}),
  } : null;
  return {
    id,
    name,
    description: cleanText(source.description, '', 1_000),
    category,
    ...(rawIcon ? { icon: rawIcon } : {}),
    ...(iconTone ? { iconTone } : {}),
    ...(ammo ? { ammo } : {}),
    ...(environmentDestruction && Object.keys(environmentDestruction).length ? { environmentDestruction } : {}),
    rangeMeters: nonNegative(source.rangeMeters,
      category==='attack' && source.check?.attackType==='melee' ? 1.5 : 0),
    cost: normalizeCost(source.cost),
    targeting: normalizeTargeting(source.targeting),
    check: normalizeCheck(source.check),
    effects: normalizeEffects(source.effects),
    terrain: normalizeTerrain(terrainInput),
  };
}

export function validateActionDefinition(raw) {
  const errors = [];
  if (!plainObject(raw)) {
    return { valid: false, errors: ['ActionDefinition must be an object'], action: null };
  }
  if (typeof raw.id !== 'string' || !raw.id.trim()) errors.push('action.id is required');
  if (typeof (raw.name ?? raw.label) !== 'string' || !(raw.name ?? raw.label).trim()) errors.push('action.name is required');
  if (raw.category !== undefined && !CATEGORY_SET.has(String(raw.category))) {
    errors.push(`Invalid action.category: ${raw.category}`);
  }
  if (raw.targeting?.mode !== undefined && !TARGETING_MODE_SET.has(String(raw.targeting.mode))) {
    errors.push(`Invalid action.targeting.mode: ${raw.targeting.mode}`);
  }
  if (raw.check?.kind !== undefined && !CHECK_KIND_SET.has(String(raw.check.kind))) {
    errors.push(`Invalid action.check.kind: ${raw.check.kind}`);
  }
  if (raw.check?.attackType !== undefined && raw.check.attackType !== null && !ATTACK_TYPE_SET.has(String(raw.check.attackType))) {
    errors.push(`Invalid action.check.attackType: ${raw.check.attackType}`);
  }
  if (raw.check?.saveAbility !== undefined && raw.check.saveAbility !== null && !SAVE_ABILITY_SET.has(String(raw.check.saveAbility))) {
    errors.push(`Invalid action.check.saveAbility: ${raw.check.saveAbility}`);
  }
  if (raw.check?.saveOutcome !== undefined && !SAVE_OUTCOME_SET.has(String(raw.check.saveOutcome))) {
    errors.push(`Invalid action.check.saveOutcome: ${raw.check.saveOutcome}`);
  }
  if (plainObject(raw.cost) && raw.cost.spellLevel !== undefined && raw.cost.spellLevel !== null && raw.cost.spellLevel !== '') {
    const lvl = Number(raw.cost.spellLevel);
    if (!Number.isInteger(lvl) || lvl < 0 || lvl > 9) {
      errors.push(`Invalid action.cost.spellLevel: ${raw.cost.spellLevel}`);
    }
  }
  return {
    valid: errors.length === 0,
    errors,
    action: errors.length === 0 ? normalizeActionDefinition(raw) : null,
  };
}
