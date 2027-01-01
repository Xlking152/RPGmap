import { abilityHarm, damageId, drainId, applyInjuryLimits, recoverInjuries } from './ability-harm.js';
import { activeForm, normalizeFormStats } from './forms.js';
import { effectiveSize } from './size.js';
import { markedBy, isDemon } from './creatures.js';
import { indexSkillEffects, namedSkillId, skillResult } from './skill-checks.js';
import { skillAdjustment, skillRoll } from './sheet-checks.js';
import { bindSkillChoices, canonicalSkillId, careerSkill, findSkill, grantedSkills, sheetSkills, skillClasses, standardSkillId } from './careers.js';
import { classBenefits } from './class-benefits.js';
import { cardMatches, modifierTargets, equipmentState, exportRuleCard, parseRuleCard, ruleCardFeature, applyRuleCardOperation } from './rule-cards.js';
import { canonicalizePf1eAttributePath } from './modifier-path.js';
export { canonicalizePf1eAttributePath };
import { concentrationBonus } from './casting-benefits.js';
import { castingOperation, derivedCasting, normalizeCasting, restCasting } from './casting.js';
import { feetToMeters } from '../../measurement/units.js';
import { catalogueWeaponId } from './weapon-training.js';
import { applyHudLayoutOperation, HUD_OPERATIONS, normalizeHudPreferences } from '../../actor/hud-layout.js';
import { steppedResourceValue } from '../../actor/resource-step.js';
import { normalizeWeaponSpec } from '../../actor/weapon-ammo.js';
import { BRAVERY_IDS, featureRule, featModifiers, equipmentModifiers, hasFeat, equipmentBlock, equipmentLimits, activeFeatures, featureKey, skillBenefits, healingRoll, trainingRank } from './gear.js';
import {
  aggregateTypedBonuses,
  formatBonusCalculationSummary,
  normalizeBonusType, STATUS_CHANGE_MODES,
} from '../../status/bonus-stacking.js';
import { syncPowers } from './granted-powers.js';
import { PF1E_HEALTH, storedHitPoints } from './health.js';
import { availablePools, temporaryHp, spendTemporaryHp } from './wards.js';
import { PF1E_XP_TRACKS, applyPf1eLevelUp, resolvePf1eXpStatus, revertPf1eLastLevelUp } from './progression.js';

export const PF1E_ACTOR_SYSTEM_VERSION = 1;

export const PF1E_ABILITIES = Object.freeze([
  Object.freeze({ id: 'str', label: '力量', short: 'STR' }),
  Object.freeze({ id: 'dex', label: '敏捷', short: 'DEX' }),
  Object.freeze({ id: 'con', label: '体质', short: 'CON' }),
  Object.freeze({ id: 'int', label: '智力', short: 'INT' }),
  Object.freeze({ id: 'wis', label: '感知', short: 'WIS' }),
  Object.freeze({ id: 'cha', label: '魅力', short: 'CHA' }),
]);

export const PF1E_ABILITY_IDS = Object.freeze(PF1E_ABILITIES.map(item => item.id));

export const PF1E_SIZES = Object.freeze({
  fine: Object.freeze({ label: '超微', acAttackMod: 8, specialMod: -8, diameterMeters: 0.5 }),
  diminutive: Object.freeze({ label: '微型', acAttackMod: 4, specialMod: -4, diameterMeters: 0.5 }),
  tiny: Object.freeze({ label: '超小', acAttackMod: 2, specialMod: -2, diameterMeters: 0.75 }),
  small: Object.freeze({ label: '小型', acAttackMod: 1, specialMod: -1, diameterMeters: 1 }),
  medium: Object.freeze({ label: '中型', acAttackMod: 0, specialMod: 0, diameterMeters: 1 }),
  large: Object.freeze({ label: '大型', acAttackMod: -1, specialMod: 1, diameterMeters: 3 }),
  huge: Object.freeze({ label: '巨型', acAttackMod: -2, specialMod: 2, diameterMeters: 4.5 }),
  gargantuan: Object.freeze({ label: '超巨', acAttackMod: -4, specialMod: 4, diameterMeters: 6 }),
  colossal: Object.freeze({ label: '巨像', acAttackMod: -8, specialMod: 8, diameterMeters: 9 }),
});

const RESISTANCE_LABELS = Object.freeze({
  fire: '火焰',
  cold: '寒冷',
  electricity: '闪电',
  acid: '强酸',
  sonic: '音波',
});

const SAVE_DEFS = Object.freeze([
  Object.freeze({ id: 'fort', label: '强韧', ability: 'con' }),
  Object.freeze({ id: 'ref', label: '反射', ability: 'dex' }),
  Object.freeze({ id: 'will', label: '意志', ability: 'wis' }),
]);

const NON_TOUCH_AC_TYPES = new Set(['armor', 'shield', 'naturalArmor', 'naturalEnhancement', 'naturalIncrease']);
const NON_FLAT_FOOTED_AC_TYPES = new Set(['dodge']);
const CMD_AC_BONUS_TYPES = new Set([
  'deflection', 'dodge', 'insight', 'luck', 'morale',
  'profane', 'sacred', 'circumstance', 'penalty', 'untyped',
]);

const clone = structuredClone;

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function finite(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function intOr(value, fallback = 0) {
  return Math.trunc(finite(value, fallback));
}

function nonNegInt(value, fallback = 0) {
  return Math.max(0, intOr(value, fallback));
}

function cleanText(value, fallback = '') {
  const result = typeof value === 'string' ? value.trim() : '';
  return result || fallback;
}

function defaultIdFactory(prefix) {
  const value = globalThis.crypto?.randomUUID?.()
    || `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  return `${prefix}-${value}`;
}

function signed(value) {
  const num = intOr(value, 0);
  return num >= 0 ? `+${num}` : String(num);
}

export function buildPf1eCheckFormula(bonus) {
  const num = intOr(bonus, 0);
  if (num === 0) return '1d20';
  return num > 0 ? `1d20+${num}` : `1d20${num}`;
}

export function buildPf1eRollSpec(bonus, label, kind = 'check') {
  return {
    expression: buildPf1eCheckFormula(bonus),
    label: cleanText(label, '检定'),
    mode: 'high-roll',
    kind,
  };
}

export function abilityModifier(score) {
  return Math.floor((finite(score, 10) - 10) / 2);
}

function mergeValue(base, patch) {
  if (patch === undefined) return clone(base);
  if (Array.isArray(patch)) return clone(patch);
  if (!patch || typeof patch !== 'object') return clone(patch);
  const result = base && typeof base === 'object' && !Array.isArray(base) ? clone(base) : {};
  for (const [key, value] of Object.entries(patch)) result[key] = mergeValue(result[key], value);
  return result;
}

function defaultSpellSlots() {
  const slots = {};
  for (let level = 0; level <= 9; level += 1) {
    slots[String(level)] = { current: 0, max: 0 };
  }
  return slots;
}

function normalizeSpellSlots(raw) {
  const source = plainObject(raw);
  const slots = defaultSpellSlots();
  for (let level = 0; level <= 9; level += 1) {
    const key = String(level);
    const entry = source[key];
    if (typeof entry === 'number') {
      const max = nonNegInt(entry, 0);
      slots[key] = { current: max, max };
    } else if (entry && typeof entry === 'object') {
      const max = nonNegInt(entry.max, 0);
      const current = Math.min(max, nonNegInt(entry.current, max));
      slots[key] = { current, max };
    }
  }
  return slots;
}

const VALID_RESOURCE_EFFECTS = new Set(['liquid', 'energy', 'flame', 'calm']);

function normalizeResources(raw, { runtime = false } = {}) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item === 'object').map((item, index) => {
    const id = cleanText(item.id, `res-${index + 1}`);
    const max = nonNegInt(item.max, 0);
    const color = typeof item.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(item.color.trim())
      ? item.color.trim()
      : undefined;
    const effect = VALID_RESOURCE_EFFECTS.has(String(item.effect || ''))
      ? String(item.effect)
      : undefined;
    return {
      id,
      name: cleanText(item.name || item.label, id),
      max,
      // Stored counters can be uncapped or carry an explicit GM override.
      // Deriving or reopening the actor must not silently spend that balance.
      current: runtime ? nonNegInt(item.current, max) : Math.min(max, nonNegInt(item.current, max)),
      ...(color ? { color } : {}),
      ...(effect ? { effect } : {}),
      ...(item.showInHud !== undefined ? { showInHud: item.showInHud !== false } : {}),
    };
  });
}

function normalizeSkills(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item === 'object').map((item, index) => {
    const id = cleanText(item.id, `skill-${index + 1}`);
    const name = cleanText(item.name || item.label,'');
    const ability = PF1E_ABILITY_IDS.includes(item.ability) ? item.ability : '';
    const key = (!name || !ability) && standardSkillId({id,name});
    const defaults = key && careerSkill(key);
    return {
      id,
      name: name || defaults?.name || id,
      ability: ability || defaults?.ability || 'int',
      ranks: nonNegInt(item.ranks, 0),
      classSkill: item.classSkill === true,
      misc: intOr(item.misc, 0),
      ...(typeof item.icon==='string' && item.icon.trim() ? {icon:item.icon.trim()} : {}),
    };
  });
}

function normalizeResistances(raw) {
  const source = plainObject(raw);
  const result = {};
  for (const key of Object.keys(RESISTANCE_LABELS)) {
    result[key] = nonNegInt(source[key], 0);
  }
  return result;
}

const PF1E_SENSE_NUMBER_FIELDS = Object.freeze([
  'normalVisionFeet',
  'darkvisionFeet',
  'blindsenseFeet',
  'blindsightFeet',
  'tremorsenseFeet',
]);

function normalizeSenses(raw) {
  const source = plainObject(raw);
  const normalVisionFeet = source.normalVisionFeet !== undefined && source.normalVisionFeet !== null
    ? nonNegInt(source.normalVisionFeet, 120)
    : 120;
  return {
    normalVisionFeet,
    lowLightVision: source.lowLightVision === true,
    darkvisionFeet: nonNegInt(source.darkvisionFeet, 0),
    blindsenseFeet: nonNegInt(source.blindsenseFeet, 0),
    blindsightFeet: nonNegInt(source.blindsightFeet, 0),
    tremorsenseFeet: nonNegInt(source.tremorsenseFeet, 0),
  };
}

export function resolvePf1eVision(senses = {}, rawLighting = 'normal') {
  const normalized = normalizeSenses(senses);
  const lightToken = String(rawLighting || 'normal').trim().toLowerCase();
  const lighting = (lightToken === 'dark' || lightToken === 'darkness')
    ? 'dark'
    : lightToken === 'dim'
      ? 'dim'
      : 'normal';

  const specialPreciseFeet = Math.max(normalized.blindsightFeet, normalized.tremorsenseFeet);
  let visualPreciseFeet = 0;
  let visualVagueFeet = 0;
  if (lighting === 'normal') {
    visualPreciseFeet = normalized.normalVisionFeet;
    visualVagueFeet = normalized.normalVisionFeet;
  } else if (lighting === 'dim') {
    if (normalized.lowLightVision) {
      visualPreciseFeet = normalized.normalVisionFeet * 2;
      visualVagueFeet = visualPreciseFeet;
    } else {
      visualPreciseFeet = 0;
      visualVagueFeet = normalized.normalVisionFeet;
    }
  } else {
    visualPreciseFeet = 0;
    visualVagueFeet = 0;
  }

  const effectivePreciseFeet = Math.max(visualPreciseFeet, normalized.darkvisionFeet, specialPreciseFeet);
  const effectiveVagueFeet = Math.max(effectivePreciseFeet, visualVagueFeet, normalized.blindsenseFeet);
  const preciseRangeMeters = feetToMeters(effectivePreciseFeet);
  const vagueRangeMeters = feetToMeters(effectiveVagueFeet);

  return Object.freeze({
    visionModel: 'pf1e',
    enabled: preciseRangeMeters > 0 || vagueRangeMeters > 0,
    rangeMeters: preciseRangeMeters,
    preciseRangeMeters,
    vagueRangeMeters,
    lighting,
    effectiveVisionFeet: effectivePreciseFeet,
    effectiveRangeFeet: effectiveVagueFeet,
    senses: Object.freeze({
      ...normalized,
      darkvision: normalized.darkvisionFeet > 0,
      blindsight: normalized.blindsightFeet > 0,
      tremorsense: normalized.tremorsenseFeet > 0,
    }),
  });
}

function normalizeMovementCapabilities(raw) {
  const source = plainObject(raw);
  return {
    walk: source.walk !== false,
    swim: source.swim !== false,
    waterWalk: source.waterWalk === true,
    fly: source.fly === true,
    flySpeedFeet: nonNegInt(source.flySpeedFeet, 0),
    swimCostMultiplier: finite(source.swimCostMultiplier, 2) || 2,
  };
}

const PF1E_FEATURE_CATEGORIES = new Set(['feat', 'trait', 'classFeature', 'background']);
const PF1E_ITEM_CATEGORIES = new Set(['gear', 'consumable', 'magic', 'valuable', 'weapon', 'ammo']);
const PF1E_FEATURE_PREFIX = Object.freeze({
  feat: '专长',
  trait: '特质',
  classFeature: '职业特性',
  background: '背景',
});
const PF1E_ITEM_PREFIX = Object.freeze({
  magic: '魔法物品',
  gear: '装备',
  consumable: '消耗品',
  valuable: '物品',
  weapon: '武器',
  ammo: '弹药',
});

const PF1E_HEAVY_LOAD_TABLE = Object.freeze([
  0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100,
  115, 130, 150, 175, 200, 230, 260, 300, 350, 400,
  460, 520, 600, 700, 800, 920, 1040, 1200, 1400,
]);

export function pf1eHeavyLoadForStrength(strScore) {
  const score = Math.max(0, Math.floor(finite(strScore, 0)));
  if (score <= 0) return 0;
  if (score < PF1E_HEAVY_LOAD_TABLE.length) return PF1E_HEAVY_LOAD_TABLE[score];
  let reduced = score;
  let multiplier = 1;
  while (reduced >= 30) {
    reduced -= 10;
    multiplier *= 4;
  }
  return (PF1E_HEAVY_LOAD_TABLE[reduced] || 0) * multiplier;
}

export function computePf1eEncumbrance(strScore, inventory = []) {
  const heavyMax = pf1eHeavyLoadForStrength(strScore);
  const lightMax = Math.floor(heavyMax / 3);
  const mediumMax = Math.floor((heavyMax * 2) / 3);
  let rawWeight = 0;
  for (const item of (Array.isArray(inventory) ? inventory : [])) {
    if (!item || typeof item !== 'object') continue;
    const qty = nonNegInt(item.quantity, 0);
    const weight = Math.max(0, finite(item.weight, 0));
    rawWeight += qty * weight;
  }
  const totalWeight = Math.round(rawWeight * 100) / 100;
  let loadLevel = 'light';
  if (totalWeight > heavyMax) loadLevel = 'overloaded';
  else if (totalWeight > mediumMax) loadLevel = 'heavy';
  else if (totalWeight > lightMax) loadLevel = 'medium';
  return { totalWeight, lightMax, mediumMax, heavyMax, loadLevel };
}

export function normalizePf1eModifier(raw = {}, index = 0) {
  const src = plainObject(raw);
  const target = canonicalizePf1eAttributePath(src.target);
  if (!target) return null;
  return {
    id: cleanText(src.id, `mod-${index + 1}`),
    target,
    value: finite(src.value, 0),
    bonusType: normalizeBonusType(src.bonusType) || 'untyped',
    mode: STATUS_CHANGE_MODES.has(src.mode) ? src.mode : 'add',
    label: cleanText(src.label, ''),
  };
}

export function normalizePf1eModifiers(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(item => item && typeof item === 'object')
    .map((item, index) => normalizePf1eModifier(item, index))
    .filter(Boolean);
}

function normalizePf1eClasses(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item === 'object').map((item, index) => {
    const id = cleanText(item.id, `class-${index + 1}`);
    const classPackId = cleanText(item.classPackId, '');
    const archetypeId = cleanText(item.archetypeId, '');
    const archetypeName = cleanText(item.archetypeName, '');
    const icon = cleanText(item.icon, '');
    return {
      id,
      name: cleanText(item.name, id),
      level: nonNegInt(item.level, 1),
      hitDie: cleanText(String(item.hitDie ?? 'd8'), 'd8'),
      babBonus: intOr(item.babBonus, 0),
      fortBonus: intOr(item.fortBonus, 0),
      refBonus: intOr(item.refBonus, 0),
      willBonus: intOr(item.willBonus, 0),
      notes: typeof item.notes === 'string' ? item.notes : '',
      ...(classPackId ? { classPackId } : {}),
      ...(archetypeId ? { archetypeId } : {}),
      ...(Array.isArray(item.archetypeIds) ? { archetypeIds: [...new Set(item.archetypeIds.filter(id=>typeof id==='string' && id))] } : {}),
      ...(Array.isArray(item.careerChoices) ? { careerChoices: clone(item.careerChoices) } : {}),
      ...(Array.isArray(item.classSkills) ? { classSkills: item.classSkills.filter(id=>typeof id==='string') } : {}),
      ...(archetypeName ? { archetypeName } : {}),
      ...(icon ? { icon } : {}),
      ...(item.favoredClass === true ? { favoredClass: true } : {}),
      modifiers: normalizePf1eModifiers(item.modifiers),
    };
  });
}

function normalizePf1eFeatures(raw, system = {}) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item === 'object').map((item, index) => {
    const id = cleanText(item.id, `feature-${index + 1}`);
    if (item.ruleCard || item.invalidRuleCard) {
      try {
        if (!/^card-[a-zA-Z0-9_-]{1,100}$/.test(id) || item.invalidRuleCard || item.ruleCard.version !== 1
          || !item.ruleCard.when || !item.ruleCard.source || typeof item.enabled !== 'boolean'
          || Object.keys(item.ruleCard).some(key => !['version', 'when', 'source', 'itemId'].includes(key))) throw new Error('unknown_rule_card');
        return ruleCardFeature(parseRuleCard(exportRuleCard(item), { system }), id);
      } catch {
        // Never promote an unknown condition to a permanent bonus on load.
        return { id, name: cleanText(item.name, id), category: 'feat', modifiers: [], enabled: false,
          description: '规则卡格式或属性不兼容，已停用并保留原始数据。', invalidRuleCard: true,
          originalCard: item.originalCard ?? JSON.stringify({ ruleCard: item.ruleCard, enabled: item.enabled, modifiers: item.modifiers }) };
      }
    }
    const category = item.category === 'drawback' ? 'trait' : PF1E_FEATURE_CATEGORIES.has(String(item.category)) ? String(item.category) : 'feat';
    return {
      id,
      category,
      name: cleanText(item.name, id),
      description: typeof item.description === 'string' ? item.description : '',
      ...(featureRule(item) ? { ruleId: featureRule(item).id } : {}),
      ...(typeof item.choice === 'string' && cleanText(item.choice) ? { choice: cleanText(item.choice).slice(0, 180) } : {}),
      ...(cleanText(item.weaponActionId) ? { weaponActionId: cleanText(item.weaponActionId) } : {}),
      enabled: item.enabled !== false,
      modifiers: normalizePf1eModifiers(item.modifiers),
    };
  });
}

function normalizeItemCharges(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const max = nonNegInt(raw.max, 0);
  if (max <= 0) return null;
  const current = Math.min(max, nonNegInt(raw.current ?? max, max));
  return { current, max };
}

function normalizePf1eInventory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item === 'object').map((item, index) => {
    const id = cleanText(item.id, `item-${index + 1}`);
    const category = PF1E_ITEM_CATEGORIES.has(String(item.category)) ? String(item.category) : 'gear';
    const actionId = cleanText(item.actionId, '') || (category === 'weapon' && item.weapon ? catalogueWeaponId(id) : null);
    const usable = typeof item.usable === 'boolean' ? item.usable : category === 'consumable';
    const charges = normalizeItemCharges(item.charges);
    const useEffect = typeof item.useEffect === 'string' ? item.useEffect.trim() : '';
    const icon = typeof item.icon === 'string' && item.icon.trim() ? item.icon.trim() : '';
    const iconTone = typeof item.iconTone === 'string' && item.iconTone.trim() ? item.iconTone.trim() : '';
    const weapon = normalizeWeaponSpec(item.weapon);
    const light = item.lighting ?? item.lightSource;
    return {
      id,
      name: cleanText(item.name, id),
      category,
      quantity: nonNegInt(item.quantity, 1),
      weight: Math.max(0, finite(item.weight, 0)),
      valueGp: Math.max(0, finite(item.valueGp, 0)),
      equipped: item.equipped === true,
      ...(cleanText(item.slot, '') ? { slot: cleanText(item.slot, '').slice(0, 48) } : {}),
      usable,
      ...(item.unlimited === true ? { unlimited: true } : {}),
      charges,
      useEffect,
      description: typeof item.description === 'string' ? item.description : '',
      ...(actionId ? { actionId } : {}),
      ...(icon ? { icon } : {}),
      ...(iconTone ? { iconTone } : {}),
      ...(typeof item.isPrimary === 'boolean' ? { isPrimary: item.isPrimary } : {}),
      ...(weapon ? { weapon } : {}),
      ...(light && typeof light === 'object' && !Array.isArray(light)
        ? { lighting: { ...clone(light), lit: (light.lit ?? item.lightActive) === true } } : {}),
      modifiers: normalizePf1eModifiers(item.modifiers),
    };
  });
}

function normalizePf1eCurrency(raw) {
  const src = plainObject(raw);
  return {
    pp: nonNegInt(src.pp, 0),
    gp: nonNegInt(src.gp, 0),
    sp: nonNegInt(src.sp, 0),
    cp: nonNegInt(src.cp, 0),
  };
}

export function normalizePf1eSystem(rawSystem = {}) {
  const source = clone(plainObject(rawSystem));
  const rawAttrs = plainObject(source.attributes);
  const attributes = {};
  for (const id of PF1E_ABILITY_IDS) {
    attributes[id] = Math.max(0, intOr(rawAttrs[id], 10));
  }

  const rawDefense = plainObject(source.defense);
  const defense = {
    armorBonus: intOr(rawDefense.armorBonus, 0),
    shieldBonus: intOr(rawDefense.shieldBonus, 0),
    naturalArmorBonus: intOr(rawDefense.naturalArmorBonus ?? rawDefense.naturalArmor, 0),
    deflectionBonus: intOr(rawDefense.deflectionBonus ?? rawDefense.deflection, 0),
    dodgeBonus: intOr(rawDefense.dodgeBonus ?? rawDefense.dodge, 0),
    miscAcBonus: intOr(rawDefense.miscAcBonus, 0),
    dr: cleanText(rawDefense.dr, ''),
    sr: nonNegInt(rawDefense.sr, 0),
    resistances: normalizeResistances(rawDefense.resistances),
  };

  const rawCombat = plainObject(source.combat);
  const speedFeet = nonNegInt(rawCombat.speedFeet, 30);
  const combat = {
    bab: intOr(rawCombat.bab, 0),
    miscInitiative: intOr(rawCombat.miscInitiative, 0),
    speedFeet,
    speedMeters: feetToMeters(speedFeet),
    reachFeet: nonNegInt(rawCombat.reachFeet, 5),
    miscAttack: intOr(rawCombat.miscAttack, 0),
    miscCmb: intOr(rawCombat.miscCmb, 0),
    miscCmd: intOr(rawCombat.miscCmd, 0),
    movementCapabilities: normalizeMovementCapabilities(rawCombat.movementCapabilities),
  };

  const rawSaves = plainObject(source.saves);
  const saves = {
    baseFort: intOr(rawSaves.baseFort ?? rawSaves.fort, 0),
    baseRef: intOr(rawSaves.baseRef ?? rawSaves.ref, 0),
    baseWill: intOr(rawSaves.baseWill ?? rawSaves.will, 0),
    miscFort: intOr(rawSaves.miscFort, 0),
    miscRef: intOr(rawSaves.miscRef, 0),
    miscWill: intOr(rawSaves.miscWill, 0),
  };

  const rawSpell = plainObject(source.spellcasting);
  const spellAbility = PF1E_ABILITY_IDS.includes(String(rawSpell.ability)) ? String(rawSpell.ability) : null;
  const spellcasting = {
    casterLevel: nonNegInt(rawSpell.casterLevel, 0),
    ...(Array.isArray(rawSpell.sources) ? { sources:clone(rawSpell.sources.filter(s=>s && typeof s.id==='string')) } : {}),
    ability: spellAbility,
    concentrationMisc: intOr(rawSpell.concentrationMisc, 0),
    spellSlots: normalizeSpellSlots(rawSpell.spellSlots),
  };

  const rawHealth = plainObject(source.health);
  const healthBaseMax = nonNegInt(rawHealth.max, 10);

  const rawRuntime = plainObject(source.runtime);
  const runtimeResources = clone(plainObject(rawRuntime.resources));
  const resourceDefs = normalizeResources(source.resources);
  for (const res of resourceDefs) {
    const existing = plainObject(runtimeResources[res.id]);
    const maxOverride = existing.maxOverride === null || existing.maxOverride === undefined
      ? null
      : nonNegInt(existing.maxOverride, res.max);
    runtimeResources[res.id] = {
      current: intOr(existing.current, res.current),
      ...(existing.featCapacity > 0 && { featCapacity: nonNegInt(existing.featCapacity) }),
      ...(existing.usedExtra > 0 && { usedExtra: nonNegInt(existing.usedExtra) }),
      ...(typeof existing.grantedBy === 'string' && { grantedBy: existing.grantedBy }),
      maxOverride,
    };
  }

  // Pre-runtime character imports kept the active values next to health.max.
  const storedHealth = plainObject(rawRuntime.health);
  const currentHp = storedHitPoints(storedHealth.current, storedHealth.simpleCurrent, rawHealth.current, rawHealth.simpleCurrent);
  if (currentHp != null) storedHealth.current = currentHp;
  for (const key of ['temp','nonlethal','maxOverride','stabilizedAt','mode','wounds']) {
    if (rawHealth[key] != null && !Object.hasOwn(storedHealth, key)) storedHealth[key] = rawHealth[key];
  }
  const healthStorageMax = Math.max(
    healthBaseMax,
    nonNegInt(storedHealth.maxOverride, 0),
    currentHp ?? 0,
  );

  const size = PF1E_SIZES[String(source.identity?.size || source.size || 'medium')]
    ? String(source.identity?.size || source.size || 'medium')
    : 'medium';

  const identity = {
    ...clone(plainObject(source.identity)),
    race: cleanText(source.identity?.race, ''),
    className: cleanText(source.identity?.className, ''),
    level: nonNegInt(source.identity?.level, 0),
    cr: cleanText(source.identity?.cr, ''),
    alignment: cleanText(source.identity?.alignment, ''),
    ...(source.identity?.creatureType !== undefined && { creatureType:cleanText(source.identity.creatureType, '') }),
    ...(source.identity?.subtypes !== undefined && { subtypes:cleanText(source.identity.subtypes, '') }),
    ...(source.identity?.negativeAffinity !== undefined && { negativeAffinity:source.identity.negativeAffinity === true }),
    background: cleanText(source.identity?.background, ''),
    size,
    subtitle: cleanText(source.identity?.subtitle, ''),
  };

  const tokenAppearance = {
    color: cleanText(source.tokenAppearance?.color, '#2b6cb0'),
    diameterMeters: Math.max(0.5, finite(source.tokenAppearance?.diameterMeters, PF1E_SIZES[size].diameterMeters)),
  };

  return syncPowers(normalizeCasting({
    ...source,
    schemaVersion: PF1E_ACTOR_SYSTEM_VERSION,
    identity,
    attributes,
    health: { max: healthBaseMax },
    defense,
    combat,
    saves,
    spellcasting,
    resources: resourceDefs,
    skills: normalizeSkills(source.skills),
    classes: normalizePf1eClasses(source.classes),
    features: normalizePf1eFeatures(source.features, source),
    inventory: normalizePf1eInventory(source.inventory),
    currency: normalizePf1eCurrency(source.currency),
    senses: normalizeSenses(source.senses),
    actions: Array.isArray(source.actions) ? clone(source.actions) : [],
    ...(source.progression && typeof source.progression === 'object' && !Array.isArray(source.progression)
      ? {
        progression: {
          xp: nonNegInt(source.progression.xp, 0),
          track: Object.prototype.hasOwnProperty.call(PF1E_XP_TRACKS, String(source.progression.track))
            ? String(source.progression.track)
            : 'medium',
          ...(nonNegInt(source.progression.milestoneLevels, 0) > 0
            ? { milestoneLevels: nonNegInt(source.progression.milestoneLevels, 0) }
            : {}),
          levelHistory: Array.isArray(source.progression.levelHistory)
            ? clone(source.progression.levelHistory.slice(-40))
            : [],
        },
      }
      : {}),
    tokenAppearance,
    ...normalizeHudPreferences(source),
    notes: typeof source.notes === 'string' ? source.notes : '',
    runtime: {
      ...rawRuntime,
      attributeAdjustments: clone(plainObject(rawRuntime.attributeAdjustments)),
      resources: runtimeResources,
      customResources: normalizeResources(rawRuntime.customResources, { runtime: true }),
      spellSlots: runtimeSpellSlots(rawRuntime.spellSlots, spellcasting.spellSlots),
      health: PF1E_HEALTH.normalizeRuntime(storedHealth, {
        max: healthStorageMax,
        current: healthBaseMax,
      }),
    },
  }, rawSpell));
}

function runtimeSpellSlots(rawRuntimeSlots, baseSlots) {
  const source = plainObject(rawRuntimeSlots);
  const result = {};
  for (let level = 0; level <= 9; level += 1) {
    const key = String(level);
    const entry = source[key];
    const base = baseSlots[key] || { current: 0, max: 0 };
    if (entry && typeof entry === 'object') {
      const maxOverride = entry.maxOverride === null || entry.maxOverride === undefined
        ? null
        : nonNegInt(entry.maxOverride, base.max);
      const effectiveMax = maxOverride ?? base.max;
      result[key] = {
        current: Math.min(effectiveMax, nonNegInt(entry.current, base.current)),
        maxOverride,
      };
    } else {
      result[key] = { current: base.current, maxOverride: null };
    }
  }
  return result;
}

export function createDefaultPf1eActor(context = {}) {
  const name = cleanText(context.name, '新角色');
  const size = PF1E_SIZES[String(context.size)] ? String(context.size) : 'medium';
  const avatar = typeof context.img === 'string' ? context.img : null;
  const color = cleanText(context.color, '#2b6cb0');
  const freshMedium = context.fromImport !== true && size === 'medium'
    && context.diameterMeters == null && context.system?.tokenAppearance?.diameterMeters == null;
  const diameterMeters = freshMedium ? 1.5 : Math.max(0.5, finite(
    context.diameterMeters ?? context.system?.tokenAppearance?.diameterMeters, PF1E_SIZES[size].diameterMeters));
  const system = normalizePf1eSystem({
    identity: { size },
    tokenAppearance: { color, diameterMeters },
    ...(plainObject(context.system)),
  });
  return {
    name,
    img: avatar,
    prototypeToken: {
      texture: { src: avatar },
      color,
      diameterMeters,
      ...(freshMedium && {sizeProfileVersion:2}),
      showName: true,
    },
    system,
  };
}

export function createPf1eActorFromImport(imported = {}, context = {}) {
  const src = plainObject(imported);
  return createDefaultPf1eActor({
    ...context, fromImport:true,
    name: cleanText(context.name, cleanText(src.name || src.identity?.name, '新角色')),
    img: src.img ?? src.avatarDataUrl ?? context.img ?? null,
    color: src.color ?? src.tokenAppearance?.color ?? context.color,
    system: src.system && typeof src.system === 'object' ? src.system : src,
  });
}

export function migratePf1eActor(rawActor = {}) {
  const actor = plainObject(rawActor);
  const system = normalizePf1eSystem(actor.system);
  const img = Object.prototype.hasOwnProperty.call(actor, 'img') ? actor.img : null;
  const prototypeToken = Object.prototype.hasOwnProperty.call(actor, 'prototypeToken')
    ? clone(actor.prototypeToken)
    : {
      texture: { src: img },
      color: system.tokenAppearance.color,
      diameterMeters: system.tokenAppearance.diameterMeters,
      showName: true,
    };
  return {
    name: cleanText(actor.name, '未命名角色'),
    img,
    prototypeToken,
    system,
  };
}

export function validatePf1eSystem(system) {
  const errors = [];
  if (Number(system?.schemaVersion) !== PF1E_ACTOR_SYSTEM_VERSION) {
    errors.push(`system.schemaVersion must be ${PF1E_ACTOR_SYSTEM_VERSION}`);
  }
  if (!system?.attributes || typeof system.attributes !== 'object') {
    errors.push('system.attributes must be an object');
  }
  if (!system?.runtime || typeof system.runtime !== 'object' || Array.isArray(system.runtime)) {
    errors.push('system.runtime must be an object');
  }
  if (!system?.health || typeof system.health !== 'object') {
    errors.push('system.health must be an object');
  }
  return errors;
}

export function copyPf1eTemplateSystem(actor) {
  const system = normalizePf1eSystem(actor?.system);
  const maxHp = system.runtime.health.maxOverride ?? system.health.max;
  system.runtime.health = PF1E_HEALTH.createRuntime({
    max: maxHp,
    current: maxHp,
    temp: 0,
    nonlethal: 0,
    maxOverride: system.runtime.health.maxOverride,
  });
  for (const res of system.resources) {
    const prior = system.runtime.resources[res.id] || {};
    const max = (prior.maxOverride ?? res.max) + (prior.featCapacity || 0);
    delete prior.usedExtra;
    system.runtime.resources[res.id] = { ...prior, current: max, maxOverride: prior.maxOverride ?? null };
  }
  system.runtime.customResources = system.runtime.customResources.map(res => ({
    ...clone(res),
    current: res.max,
  }));
  for (let level = 0; level <= 9; level += 1) {
    const key = String(level);
    const prior = system.runtime.spellSlots[key] || {};
    const baseMax = system.spellcasting.spellSlots[key]?.max ?? 0;
    const max = prior.maxOverride ?? baseMax;
    system.runtime.spellSlots[key] = { current: max, maxOverride: prior.maxOverride ?? null };
  }
  restCasting(system);
  return system;
}

function formatPassiveLabel(prefix, entryLabel, ownerName) {
  const base = cleanText(entryLabel, cleanText(ownerName, prefix));
  if (!prefix) return base;
  if (base.startsWith(`${prefix}·`)) return base;
  return `${prefix}·${base}`;
}

function contextualTarget(target, when) {
  if (!when || when === 'always' || target !== 'system.combat.attack') return target;
  return when === 'melee' ? 'system.combat.meleeAttack' : 'system.combat.rangedAttack';
}

function collectPassiveSources(actor, context) {
  const system = actor?.system;
  if (!system || typeof system !== 'object') return [];
  const result = [];

  const pushMod = (sourceId, label, mod, priority) => {
    const modTarget = canonicalizePf1eAttributePath(mod?.target);
    if (!modTarget) return;
    const entry = {
      sourceId,
      label,
      priority,
      mode: STATUS_CHANGE_MODES.has(mod?.mode) ? mod.mode : 'add',
      value: finite(mod?.value, 0),
      enabled: true,
      target: modTarget,
    };
    const bonusType = normalizeBonusType(mod?.bonusType);
    if (bonusType) entry.bonusType = bonusType;
    result.push(entry);
  };

  if (Array.isArray(system.classes)) {
    for (const cls of system.classes) {
      if (!cls || !Array.isArray(cls.modifiers)) continue;
      for (const mod of cls.modifiers) {
        pushMod(
          `class:${cls.id}:${mod.id}`,
          formatPassiveLabel('职业', mod.label, cls.name),
          mod,
          -30,
        );
      }
    }
  }

  if (Array.isArray(system.features)) {
    const usedFeatures = new Set();
    for (const feat of system.features) {
      if (!feat || feat.enabled === false || !Array.isArray(feat.modifiers)) continue;
      if (feat.ruleCard && (!cardMatches(feat.ruleCard.when, context) || equipmentState(feat.ruleCard, actor)?.active === false)) continue;
      const canonical = featureKey(feat);
      if (usedFeatures.has(canonical)) continue;
      usedFeatures.add(canonical);
      const prefix = ({ item: '装备', skill: '技能' })[feat.ruleCard?.source] || PF1E_FEATURE_PREFIX[feat.category] || '专长';
      for (const mod of featModifiers(system, feat)) {
        // A weapon-only modifier never becomes a global attack or CMB bonus,
        // even while deriving the actor for a matching attack.
        const when = feat.ruleCard?.when;
        const scoped = { ...mod, target: contextualTarget(mod.target, when) };
        pushMod(
          `feature:${feat.id}:${mod.id}`,
          formatPassiveLabel(prefix, mod.label, feat.name),
          scoped,
          -25,
        );
      }
    }
  }

  if (Array.isArray(system.inventory)) {
    for (const item of system.inventory) {
      if (!item || item.equipped !== true || nonNegInt(item.quantity, 0) <= 0 || !Array.isArray(item.modifiers)) continue;
      const prefix = PF1E_ITEM_PREFIX[item.category] || '装备';
      for (const mod of equipmentModifiers(item)) {
        if (context.form?.mergedGear && ['armor','shield'].includes(mod.bonusType)) continue;
        const shield = mod.bonusType === 'shield' && mod.value > 0 && mod.mode === 'add';
        const boost = shield ? Number(!!hasFeat(actor, '盾牌专攻')) + Number(!!hasFeat(actor, '高等盾牌专攻')) : 0;
        pushMod(
          `item:${item.id}:${mod.id}`,
          formatPassiveLabel(prefix, mod.label, item.name) + (boost ? ' · 盾牌专攻 +' + boost : ''),
          boost ? { ...mod, value: mod.value + boost } : mod,
          -20,
        );
      }
    }
  }

  return result;
}

const fearConditions = ['pf1e-panicked', 'pf1e-frightened', 'pf1e-shaken'];

function activeEffectIds(effects) {
  return new Set(effects.filter(e => e.enabled !== false)
    .flatMap(e => [e.definitionId || e.statusId || e.id, e.source?.actionId]).filter(Boolean));
}

function indexSources(actor, context) {
  const effects = context.effects || [];
  const statuses = context.statuses || activeEffectIds(effects);
  const strongestFear = !statuses.has('pf1e-remove-fear') && !statuses.has('pf1e-spell-heroism-greater')
    && fearConditions.find(id => statuses.has(id));
  // Suppression ends with the protecting effect. Keep the original clocks intact.
  const strongest = new Map();
  for (const fx of effects) {
    if (fx.enabled === false || !['pf1e-spell-ray-of-enfeeblement','pf1e-spell-touch-of-idiocy','pf1e-spell-blasphemy'].includes(fx.source?.actionId)) continue;
    const prev = strongest.get(fx.source.actionId);
    if (!prev || fx.changes?.[0]?.value < prev.changes?.[0]?.value) strongest.set(fx.source.actionId,fx);
  }
  const form = context.form || activeForm(effects);
  const adjust = form && normalizeFormStats(actor.system.identity?.size);
  const statusSources = effects
    .filter(effect => {
      if (strongest.has(effect.source?.actionId) && strongest.get(effect.source.actionId) !== effect) return false;
      const id = effect.definitionId || effect.statusId || effect.id;
      if (fearConditions.includes(id)) return id === strongestFear;
      if (id === 'pf1e-fatigued') return !statuses.has('pf1e-exhausted');
      return !(context.uncanny || context.flankGuard || context.watch) || id !== 'pf1e-flat-footed';
    })
    .flatMap(effect => (effect === form?.effect ? [...(effect.changes || []), ...adjust] : effect?.changes || [])
      .filter(change => cardMatches(change.when, context)).map(change => {
      const entry = {
        sourceId: String(effect.id || effect.definitionId || effect.statusId || ''),
        label: cleanText(effect.label || effect.name || effect.definitionId || effect.statusId, '状态'),
        priority: finite(change?.priority ?? effect?.priority, 0),
        mode: String(change?.mode || 'add'),
        value: change?.mode === 'add'
          ? (finite(change?.value) + (effect.source?.encouraging && change.bonusType === 'morale' && change.value > 0 ? 1 : 0)) * Math.max(1, Math.floor(finite(effect?.stacks, 1)))
          : finite(change?.value),
        enabled: effect?.enabled !== false,
        target: contextualTarget(canonicalizePf1eAttributePath(change?.target), change.when),
      };
      const bonusType = normalizeBonusType(change?.bonusType);
      if (bonusType) entry.bonusType = bonusType;
      return entry;
    }));
  const indexed = new Map();
  const improveLuck = hasFeat(actor, '天佑者');
  for (const entry of [...collectPassiveSources(actor, { ...context,form }), ...statusSources]) {
    if (improveLuck && entry.bonusType === 'luck' && entry.mode === 'add' && entry.value > 0) entry.value++;
    if (!indexed.has(entry.target)) indexed.set(entry.target, []);
    indexed.get(entry.target).push(entry);
  }
  return indexed;
}

function effectSourcesFor(actor, target, context = {}) {
  const indexed = context.sources || indexSources(actor, { ...context, effects: context.effects || actor?.effects });
  return indexed.get(canonicalizePf1eAttributePath(target)) || [];
}

function aggregateFor(actor, target, baseValue, initialSources = [], context = {}, minimum = null) {
  const canonicalTarget = canonicalizePf1eAttributePath(target);
  const sources = [...initialSources, ...effectSourcesFor(actor, canonicalTarget, context)];
  const aggregated = aggregateTypedBonuses(sources, {
    baseValue: finite(baseValue),
    minimum,
    enableBonusStacking: true,
    target: canonicalTarget,
  });
  return {
    ...aggregated,
    summary: formatBonusCalculationSummary(aggregated),
  };
}

function isDexLostToAc(actor, context = {}) {
  const sources = effectSourcesFor(actor, 'system.defense.loseDexToAc', context);
  return sources.some(src => src.enabled && finite(src.value) > 0);
}

function filterAcBaseSources(sources, { excludeTypes = new Set(), allowedTypes = null } = {}) {
  return sources.filter(src => {
    const type = normalizeBonusType(src.bonusType) || 'untyped';
    if (excludeTypes.has(type)) return false;
    if (allowedTypes && !allowedTypes.has(type)) return false;
    return true;
  });
}

// Share the same effective Constitution, HP cap and HP changes between
// status badges and the combat sheet. Do not derive checks/spellbooks here.
const underSpell = effects => effects.some(e=>e.enabled !== false && e.duration?.remaining !== 0 &&
  /^(?:pf1e|chm)-spell-/.test(e.source?.actionId));

function deriveVitals(normalizedActor, effectCtx, sizeChange, healthOnly = false) {
  const {system} = normalizedActor;
  const {effects, form} = effectCtx;
  const diehard = hasFeat(normalizedActor,'顽强') && system.features.find(f=>f.enabled !== false && featureRule(f)?.name === '顽强');
  const gunner = hasFeat(normalizedActor,'不屈魂') && system.features.find(f=>f.enabled !== false && featureRule(f)?.name === '不屈魂');
  const wisdomThreshold = diehard && gunner?.choice === '感知阈值';
  // 六维属性与调整值
  const abilities = {};
  let conHp = 0;
  const {active:harm,levels} = abilityHarm(effects);
  const checkPenalty=levels+Number(effects.some(e=>e.definitionId==='pf1e-stumble' && e.enabled!==false));
  for (const def of PF1E_ABILITIES) {
    const damage = harm.get(damageId(def.id)) || 0;
    const drain = harm.get(drainId(def.id)) || 0;
    const woundPenalty = Math.floor(damage/2);
    if (healthOnly && def.id !== 'con' && !(def.id === 'wis' && wisdomThreshold) && !damage && !drain) continue;
    const base = intOr(system.attributes[def.id], 10);
    const adj = intOr(system.runtime.attributeAdjustments?.[def.id], 0);
    const initSources = adj === 0 ? [] : [{
      sourceId: `runtime:${def.id}`,
      label: '临时调整',
      priority: -100,
      mode: 'add',
      value: adj,
      bonusType: 'untyped',
      enabled: true,
    }];
    const floor = base && (sizeChange && ['str','dex'].includes(def.id) || effects.some(e => e.enabled !== false &&
      (e.source?.actionId === 'pf1e-spell-bestow-curse' && e.source.effectChoice === def.id ||
        ['pf1e-spell-ray-of-enfeeblement','pf1e-spell-touch-of-idiocy'].includes(e.source?.actionId) &&
        e.changes?.some(c => c.target === 'system.attributes.' + def.id)))) ? 1 : 0;
    const calculation = aggregateFor(normalizedActor, `system.attributes.${def.id}`, base, initSources, effectCtx, floor);
    if (def.id === 'con') {
      // A temporary Constitution effect changes actual HP, not expendable
      // temporary HP. Compute the net modifier after typed bonus stacking.
      const changing = new Set(effects.filter(e => e.enabled !== false &&
        (e === form?.effect || e.changes?.some(c => c.target === 'system.attributes.con'))).map(e => e.id || e.definitionId || e.statusId));
      if (changing.size) {
        const sources = new Map(effectCtx.sources);
        const key = 'system.attributes.con';
        sources.set(key, (sources.get(key) || []).filter(s => !changing.has(s.sourceId)));
        const permanent = aggregateFor(normalizedActor, key, base, initSources, { ...effectCtx, sources }, 0);
        conHp = (abilityModifier(calculation.result) - abilityModifier(permanent.result)) * system.identity.level;
      }
    }
    if (def.id==='con' && woundPenalty) conHp -= woundPenalty * system.identity.level;
    const mod = abilityModifier(calculation.result) - woundPenalty;
    abilities[def.id] = {
      id: def.id,
      label: def.label,
      short: def.short,
      base,
      adjustment: adj,
      score: calculation.result,
      value: calculation.result,
      mod,
      ...(damage && {damage,woundPenalty}), ...(drain && {drain}), ...(checkPenalty && {checkMod:mod-checkPenalty}),
      calculation,
    };
  }

  // 生命值
  const maxOverride = system.runtime.health.maxOverride;
  const maxInit = maxOverride === null || maxOverride === undefined ? [] : [{
    sourceId: 'runtime:health:max',
    label: 'HP 上限覆写',
    priority: -100,
    mode: 'set',
    value: maxOverride,
    enabled: true,
  }];
  if (conHp) maxInit.push({ sourceId: 'status:constitution', label: '临时体质 × 生命骰', mode: 'add',
    bonusType: 'untyped', value: conHp, enabled: true });
  if (levels) {
    conHp -= 5 * levels;
    maxInit.push({sourceId:'status:negativeLevels',label:'负向等级 × 5',mode:'add',
      value:-5*levels,bonusType:'penalty',enabled:true});
  }
  const healthMaxCalc = aggregateFor(normalizedActor, 'system.health.max', system.health.max, maxInit, effectCtx, 0);
  const tempFromEffects = temporaryHp(normalizedActor.effects || effects);
  const normalizedHealth = PF1E_HEALTH.normalizeRuntime({
    ...system.runtime.health, current: system.runtime.health.current + conHp,
    temp: system.runtime.health.temp + tempFromEffects,
  }, {
    max: healthMaxCalc.result,
    current: healthMaxCalc.result,
  });
  const health = {
    ...PF1E_HEALTH.resolve(normalizedHealth, { max: healthMaxCalc.result, conScore: Math.max(1, abilities[wisdomThreshold ? 'wis' : 'con'].score) }),
    ...(wisdomThreshold && {thresholdAbility:'wis'}),
    calculation: healthMaxCalc,
    ...(conHp && { conHp }), ...(tempFromEffects && { tempFromEffects }),
  };

  if (effects.some(f=>f.enabled !== false && f.definitionId === 'pf1e-slain')) {
    Object.assign(health,{dead:true,dying:false,disabled:false,slain:true,deteriorating:false,status:'dead',statusLabel:'死亡'});
  } else if (health.dying) {
    const magic = hasFeat(normalizedActor,'法化命') && underSpell(effects);
    const awake = (diehard || gunner)?.choice === '保持清醒';
    const stable = diehard || gunner || magic || normalizedHealth.stabilizedAt === system.runtime.health.current ||
      effects.some(f=>f.enabled !== false && f.definitionId === 'pf1e-stabilized');
    if (stable) {
      Object.assign(health,{dying:false,stable:true,deteriorating:false,disabled:awake,
        unconscious:!awake,proneSuggested:!awake,status:awake ? 'disabled' : 'stable',
        statusLabel:awake ? '伤势稳定（受限行动）' : '伤势稳定（昏迷）',
        ...(awake && gunner && !diehard && {firearmsOnly:true})});
    } else {
      const penalty = Math.floor(-health.current / (hasFeat(normalizedActor,'难以杀死') ? 2 : 1));
      health.stabilize = {dc:10,modifier:(abilities.con.checkMod ?? abilities.con.mod) - penalty,penalty};
    }
  }
  applyInjuryLimits(health,abilities,levels,system.identity.level);
  return { abilities, health };
}

export function derivePf1eHealth(actor, effects = []) {
  const normalized = { ...actor, system:normalizePf1eSystem(actor.system) };
  const effectCtx = { effects, form:activeForm(effects), sources:indexSources(normalized, {effects}) };
  return deriveVitals(normalized,effectCtx,0,true).health;
}

export function derivePf1eActor(actor, context = {}) {
  if (!actor) return null;
  const system = normalizePf1eSystem(actor.system);
  const normalizedActor = { ...actor, system };
  const effects = Array.isArray(context.effects) ? context.effects : (Array.isArray(actor.effects) ? actor.effects : []);
  const statuses = activeEffectIds(effects);
  const haste = statuses.has('pf1e-haste');
  const slow = statuses.has('pf1e-slow');
  const active = activeFeatures(system);
  const concentration = concentrationBonus(system, statuses, context);
  const form = activeForm(effects);
  const flankGuard = effects.some(e => e.enabled!==false && e.source?.actionId==='pf1e-power-aid' && e.source.pool?.cover);
  const watch=effects.some(e=>e.enabled!==false && e.source?.actionId==='pf1e-power-watch' &&
    e.source.pool?.sceneId===context.sceneId && e.source.pool?.against===context.attackerToken?.id && !!context.attackerToken);
  if (flankGuard || watch) statuses.delete('pf1e-flat-footed');
  const effectCtx = { ...context, effects, statuses, form, flankGuard, watch, fear: context.fear || new Set(context.saveTags || []).has('恐惧'), uncanny: active.some(({ rule }) => rule.uncanny) };
  effectCtx.sources = indexSources(normalizedActor, effectCtx);

  const {size:sizeKey, steps:sizeChange, reachFeet} = effectiveSize(system,effects);
  const sizeInfo = PF1E_SIZES[sizeKey];

  const { abilities, health } = deriveVitals(normalizedActor, effectCtx, sizeChange);
  const strMod = abilities.str.mod;
  const dexMod = abilities.dex.mod;
  const conMod = abilities.con.mod;
  const wisMod = abilities.wis.mod;

  const gear = form?.mergedGear ? {maxDex:Infinity,penalty:0,shieldPenalty:0,armor:0,shield:false} : equipmentLimits(normalizedActor);
  const encumbrance = computePf1eEncumbrance(abilities.str.score + (hasFeat(normalizedActor, '肌肉男') ? 2 : 0), system.inventory);
  const saveTags = new Set(context.saveTags || []);
  if (context.fear === true) saveTags.add('恐惧');
  if (saveTags.has('死亡') && underSpell(effects)) saveTags.add('魔法中死亡');
  if (saveTags.has('影响心灵') && isDemon(context.attacker)) saveTags.add('恶魔心灵');
  if (['dim','dark','darkness'].includes(context.lighting || context.scene?.settings?.lighting)) saveTags.add('暗处');
  if (health.current * 2 < health.max) saveTags.add('半血以下');
  const role = classBenefits(system, active, {
    gear, abilities, statuses, health, load: encumbrance.loadLevel, saveTags, context, sources: effectCtx.sources,
  });

  // AC 派生（严格同类加值不叠加）
  const loseDex = isDexLostToAc(normalizedActor, effectCtx) || Boolean(context.unseen && !effectCtx.uncanny);
  const acEquipmentSources = [];
  if (!form?.mergedGear && system.defense.armorBonus !== 0) {
    acEquipmentSources.push({
      sourceId: 'base:armor', label: '护甲', priority: -50, mode: 'add',
      value: system.defense.armorBonus, bonusType: 'armor', enabled: true,
    });
  }
  if (!form?.mergedGear && system.defense.shieldBonus !== 0) {
    acEquipmentSources.push({
      sourceId: 'base:shield', label: '盾牌', priority: -49, mode: 'add',
      value: system.defense.shieldBonus, bonusType: 'shield', enabled: true,
    });
  }
  if (system.defense.naturalArmorBonus !== 0) {
    acEquipmentSources.push({
      sourceId: 'base:naturalArmor', label: '天生护甲', priority: -48, mode: 'add',
      value: system.defense.naturalArmorBonus, bonusType: 'naturalArmor', enabled: true,
    });
  }
  if (system.defense.deflectionBonus !== 0) {
    acEquipmentSources.push({
      sourceId: 'base:deflection', label: '偏斜', priority: -47, mode: 'add',
      value: system.defense.deflectionBonus, bonusType: 'deflection', enabled: true,
    });
  }
  if (system.defense.dodgeBonus !== 0) {
    acEquipmentSources.push({
      sourceId: 'base:dodge', label: '闪避', priority: -46, mode: 'add',
      value: system.defense.dodgeBonus, bonusType: 'dodge', enabled: true,
    });
  }
  if (sizeInfo.acAttackMod !== 0) {
    acEquipmentSources.push({
      sourceId: 'base:size', label: `体型（${sizeInfo.label}）`, priority: -45, mode: 'add',
      value: sizeInfo.acAttackMod, bonusType: 'size', enabled: true,
    });
  }
  if (system.defense.miscAcBonus !== 0) {
    acEquipmentSources.push({
      sourceId: 'base:miscAc', label: '其他 AC 修正', priority: -44, mode: 'add',
      value: system.defense.miscAcBonus, bonusType: 'untyped', enabled: true,
    });
  }

  if (context.movingOpportunity && hasFeat(normalizedActor,'灵活移动')) acEquipmentSources.push({ sourceId:'feat:mobility', label:'灵活移动',
    mode:'add', value:4, bonusType:'dodge', enabled:true });
  const smite = markedBy(context.attackerEffects, context.defenderToken, context.sceneId);
  if (smite?.source.pool.attack) acEquipmentSources.push({ sourceId:smite.id, label:'制裁 · 偏斜', priority:-47,
    mode:'add', value:smite.source.pool.attack, bonusType:'deflection', enabled:true });
  const acEffectSources = effectSourcesFor(normalizedActor, 'system.defense.ac', effectCtx);
  if (context.aidedDefense>0) acEquipmentSources.push({sourceId:'aid:ac',label:'协助防御',bonusType:'untyped',mode:'add',value:context.aidedDefense,enabled:true});
  const bashed = context.ignoreShield || effects.some(e => e.enabled !== false && (e.definitionId || e.statusId || e.id) === 'pf1e-bash');
  const allAcSources = [...acEquipmentSources, ...acEffectSources].filter(s =>
    !bashed || s.bonusType !== 'shield' || !(s.sourceId === 'base:shield' || String(s.sourceId).startsWith('item:')));
  const dexWithStatus = loseDex ? Math.min(0, dexMod) : dexMod;
  const effectiveDexForAc = Math.min(dexWithStatus, gear.maxDex);
  const dexAcSource = effectiveDexForAc === 0 ? [] : [{
    sourceId: 'base:dex', label: loseDex ? '敏捷（失敏保留负值）' : '敏捷修正', priority: -43, mode: 'add',
    value: effectiveDexForAc, bonusType: 'untyped', enabled: true,
  }];
  const totalAcInput = [
    ...dexAcSource,
    ...(loseDex ? filterAcBaseSources(allAcSources, { excludeTypes: NON_FLAT_FOOTED_AC_TYPES }) : allAcSources),
    ...(!loseDex && context.singleAdjacent && hasFeat(normalizedActor,'决斗专家')
      ? [{sourceId:'trait:duelist',label:'决斗专家',mode:'add',value:1,bonusType:'trait',enabled:true}] : []),
    ...effectSourcesFor(normalizedActor, 'system.defense.ac.extra', effectCtx),
  ];
  const acCalc = aggregateTypedBonuses(totalAcInput, {
    baseValue: 10, enableBonusStacking: true, target: 'system.defense.ac',
  });
  acCalc.summary = formatBonusCalculationSummary(acCalc);

  const touchAcInput = [
    ...dexAcSource,
    ...filterAcBaseSources(allAcSources, {
      excludeTypes: loseDex ? new Set([...NON_TOUCH_AC_TYPES, ...NON_FLAT_FOOTED_AC_TYPES]) : NON_TOUCH_AC_TYPES,
    }),
    ...effectSourcesFor(normalizedActor, 'system.defense.touchAc', effectCtx),
  ];
  const touchAcCalc = aggregateTypedBonuses(touchAcInput, {
    baseValue: 10, enableBonusStacking: true, target: 'system.defense.touchAc',
  });
  touchAcCalc.summary = formatBonusCalculationSummary(touchAcCalc);

  const flatFootedDexSource = Math.min(0, dexMod) === 0 ? [] : [{
    sourceId: 'base:dex-negative', label: '敏捷负值', priority: -43, mode: 'add',
    value: Math.min(0, dexMod), bonusType: 'untyped', enabled: true,
  }];
  const flatFootedInput = [
    ...flatFootedDexSource,
    ...filterAcBaseSources(allAcSources, { excludeTypes: NON_FLAT_FOOTED_AC_TYPES }),
    ...effectSourcesFor(normalizedActor, 'system.defense.flatFootedAc', effectCtx),
  ];
  const flatFootedAcCalc = aggregateTypedBonuses(flatFootedInput, {
    baseValue: 10, enableBonusStacking: true, target: 'system.defense.flatFootedAc',
  });
  flatFootedAcCalc.summary = formatBonusCalculationSummary(flatFootedAcCalc);

  // A resistance rating is a floor, not another stackable bonus. Explicit
  // overrides and penalties still follow the normal effect priority order.
  const protection = (target, base) => {
    const sources = effectSourcesFor(normalizedActor, target, effectCtx).map(source =>
      source.mode === 'add' && source.value >= 0 ? { ...source, mode: 'max' } : source);
    return aggregateTypedBonuses(sources, { baseValue: base, minimum: 0, target });
  };
  const sr = protection('system.defense.sr', system.defense.sr);
  const dr = protection('system.defense.dr', 0);
  const resistances = Object.fromEntries(Object.keys(RESISTANCE_LABELS).map(key =>
    [key, protection('system.defense.resistances.' + key, system.defense.resistances[key])]));

  if (hasFeat(normalizedActor, '无伤者')) {
    for (const calc of Object.values(resistances)) {
      if (calc.result <= 0) continue;
      calc.result += 2;
      calc.sources.push({ sourceId: 'feature:chm-trait-无伤者', label: '无伤者', mode: 'add', value: 2, applied: true, enabled: true });
      calc.summary = formatBonusCalculationSummary(calc);
    }
  }
  const meleeAcCalc = aggregateFor(
    normalizedActor,
    'system.defense.meleeAc',
    acCalc.result,
    [{ sourceId: 'base:ac', label: '总 AC', priority: -200, mode: 'set', value: acCalc.result, enabled: true }],
    effectCtx,
  );
  const rangedAcCalc = aggregateFor(
    normalizedActor,
    'system.defense.rangedAc',
    acCalc.result,
    [{ sourceId: 'base:ac', label: '总 AC', priority: -200, mode: 'set', value: acCalc.result, enabled: true }],
    effectCtx,
  );

  // 战斗、先攻、攻击、伤害、CMB/CMD
  const bab = intOr(system.combat.bab, 0);
  const attackBonusCalc = aggregateFor(
    normalizedActor,
    'system.combat.attack',
    system.combat.miscAttack,
    [],
    effectCtx,
  );
  const damageBonusCalc = aggregateFor(
    normalizedActor,
    'system.combat.damage',
    0,
    ['melee', 'ranged'].includes(context.attackType)
      ? effectSourcesFor(normalizedActor, 'system.combat.weaponDamage', effectCtx) : [],
    effectCtx,
  );
  const attackEffectSources = effectSourcesFor(normalizedActor, 'system.combat.attack', effectCtx);
  const meleeAttackCalc = aggregateTypedBonuses([
    { sourceId: 'base:bab', label: 'BAB', priority: -100, mode: 'add', value: bab, bonusType: 'untyped', enabled: true },
    { sourceId: 'base:str', label: '力量修正', priority: -99, mode: 'add', value: strMod, bonusType: 'untyped', enabled: true },
    ...(sizeInfo.acAttackMod ? [{ sourceId: 'base:size', label: `体型（${sizeInfo.label}）`, priority: -98, mode: 'add', value: sizeInfo.acAttackMod, bonusType: 'size', enabled: true }] : []),
    ...(system.combat.miscAttack ? [{ sourceId: 'base:miscAttack', label: '其他攻击加值', priority: -97, mode: 'add', value: system.combat.miscAttack, bonusType: 'untyped', enabled: true }] : []),
    ...attackEffectSources,
    ...effectSourcesFor(normalizedActor, 'system.combat.meleeAttack', effectCtx),
  ], { baseValue: 0, enableBonusStacking: true, target: 'system.combat.meleeAttack' });
  meleeAttackCalc.summary = formatBonusCalculationSummary(meleeAttackCalc);

  const rangedAttackCalc = aggregateTypedBonuses([
    { sourceId: 'base:bab', label: 'BAB', priority: -100, mode: 'add', value: bab, bonusType: 'untyped', enabled: true },
    { sourceId: 'base:dex', label: '敏捷修正', priority: -99, mode: 'add', value: dexMod, bonusType: 'untyped', enabled: true },
    ...(sizeInfo.acAttackMod ? [{ sourceId: 'base:size', label: `体型（${sizeInfo.label}）`, priority: -98, mode: 'add', value: sizeInfo.acAttackMod, bonusType: 'size', enabled: true }] : []),
    ...(system.combat.miscAttack ? [{ sourceId: 'base:miscAttack', label: '其他攻击加值', priority: -97, mode: 'add', value: system.combat.miscAttack, bonusType: 'untyped', enabled: true }] : []),
    ...attackEffectSources,
    ...effectSourcesFor(normalizedActor, 'system.combat.rangedAttack', effectCtx),
  ], { baseValue: 0, enableBonusStacking: true, target: 'system.combat.rangedAttack' });
  rangedAttackCalc.summary = formatBonusCalculationSummary(rangedAttackCalc);

  const agile = hasFeat(normalizedActor, '灵巧武艺') ||
    (sizeInfo.specialMod <= -2 && dexMod > strMod);
  const cmbCalc = aggregateTypedBonuses([
    { sourceId: 'base:bab', label: 'BAB', priority: -100, mode: 'add', value: bab, bonusType: 'untyped', enabled: true },
    { sourceId: agile ? 'base:dex' : 'base:str', label: agile ? '敏捷修正' : '力量修正', priority: -99, mode: 'add', value: agile ? dexMod : strMod, bonusType: 'untyped', enabled: true },
    ...(sizeInfo.specialMod ? [{ sourceId: 'base:specialSize', label: `特殊体型（${sizeInfo.label}）`, priority: -98, mode: 'add', value: sizeInfo.specialMod, bonusType: 'size', enabled: true }] : []),
    ...(system.combat.miscCmb ? [{ sourceId: 'base:miscCmb', label: '其他 CMB', priority: -97, mode: 'add', value: system.combat.miscCmb, bonusType: 'untyped', enabled: true }] : []),
    ...attackEffectSources,
    ...effectSourcesFor(normalizedActor, 'system.combat.cmb', effectCtx),
  ], { baseValue: 0, enableBonusStacking: true, target: 'system.combat.cmb' });
  cmbCalc.summary = formatBonusCalculationSummary(cmbCalc);

  const cmdDefSources = filterAcBaseSources(
    loseDex ? filterAcBaseSources(allAcSources, { excludeTypes: NON_FLAT_FOOTED_AC_TYPES }) : allAcSources,
    { allowedTypes: CMD_AC_BONUS_TYPES },
  );
  const cmdCalc = aggregateTypedBonuses([
    { sourceId: 'base:bab', label: hasFeat(normalizedActor, '防御式战斗训练') ? '生命骰' : 'BAB', priority: -100,
      mode: 'add', value: hasFeat(normalizedActor, '防御式战斗训练') ? system.identity.level || bab : bab, bonusType: 'untyped', enabled: true },
    { sourceId: 'base:str', label: '力量修正', priority: -99, mode: 'add', value: strMod, bonusType: 'untyped', enabled: true },
    { sourceId: 'base:dex', label: loseDex ? '敏捷（失敏保留负值）' : '敏捷修正', priority: -98, mode: 'add', value: dexWithStatus, bonusType: 'untyped', enabled: true },
    ...(sizeInfo.specialMod ? [{ sourceId: 'base:specialSize', label: `特殊体型（${sizeInfo.label}）`, priority: -97, mode: 'add', value: sizeInfo.specialMod, bonusType: 'size', enabled: true }] : []),
    ...(system.combat.miscCmd ? [{ sourceId: 'base:miscCmd', label: '其他 CMD', priority: -96, mode: 'add', value: system.combat.miscCmd, bonusType: 'untyped', enabled: true }] : []),
    ...cmdDefSources,
    ...effectSourcesFor(normalizedActor, 'system.combat.cmd', effectCtx),
  ], { baseValue: 10, enableBonusStacking: true, target: 'system.combat.cmd' });
  cmdCalc.summary = formatBonusCalculationSummary(cmdCalc);

  const initiativeCalc = aggregateTypedBonuses([
    { sourceId: 'base:dex', label: '敏捷修正', priority: -100, mode: 'add', value: dexMod, bonusType: 'untyped', enabled: true },
    ...(system.combat.miscInitiative ? [{ sourceId: 'base:miscInit', label: '其他先攻', priority: -99, mode: 'add', value: system.combat.miscInitiative, bonusType: 'untyped', enabled: true }] : []),
    ...effectSourcesFor(normalizedActor, 'system.combat.initiative', effectCtx),
  ], { baseValue: 0, enableBonusStacking: true, target: 'system.combat.initiative' });
  initiativeCalc.summary = formatBonusCalculationSummary(initiativeCalc);

  // 三项豁免（强韧/反射/意志）
  const saves = {};
  const saveRules = active.filter(({ rule: { save } }) => save &&
    !saveTags.has(save.except) && save.tags.some(tag => saveTags.has(tag)));
  const wardSaves = [];
  if (saveTags.has('睡眠') && statuses.has('pf1e-spell-lullaby')) wardSaves.push({
    sourceId:'status:lullaby',label:'催眠曲',mode:'add',value:-2,bonusType:'penalty',
  });
  if ((saveTags.has('恶臭') || saveTags.has('气味')) && statuses.has('pf1e-spell-bloodhound')) wardSaves.push({
    sourceId:'status:bloodhound',label:'猎犬嗅觉',mode:'add',value:-4,bonusType:'penalty',
  });
  if (form?.mind && (saveTags.has('影响心灵') || form.kind === 'ooze' && saveTags.has('毒素'))) {
    wardSaves.push({sourceId:form.effect.id,label:'变形抗力',value:form.mind,mode:'add',bonusType:'resistance'});
  }
  if (context.spellSave && statuses.has('pf1e-spell-protection-from-spells')) {
    wardSaves.push({sourceId:'status:protection',label:'防护法术',value:8,mode:'add',bonusType:'resistance'});
  }
  if (saveTags.has('死亡') && statuses.has('pf1e-spell-death-ward')) {
    wardSaves.push({ sourceId: 'status:pf1e-spell-death-ward', label: '防死结界', value: 4, mode: 'add', bonusType: 'morale' });
  }
  if (saveTags.has('影响心灵') && statuses.has('pf1e-mind-blank')) {
    wardSaves.push({ sourceId: 'status:pf1e-mind-blank', label: '心灵屏障', value: 8, mode: 'add', bonusType: 'resistance' });
  }
  if (saveTags.has('恐惧') || saveTags.has('魅惑')) {
    for (const fx of effects.filter(e => e.enabled !== false && e.source?.actionId === 'pf1e-power-courage')) {
      const bonus = fx.changes?.find(c => c.target === 'system.combat.attack');
      if (bonus) wardSaves.push({ sourceId: fx.id, label: '激发勇气', value: bonus.value, mode:'add', bonusType:'morale' });
    }
  }
  const fearSources = [];
  if (saveTags.has('恐惧')) {
    const morale = id => effects.some(fx=>fx.enabled!==false && fx.source?.encouraging &&
      (fx.source.actionId === id || fx.definitionId === id)) ? 2 : 1;
    if (statuses.has('pf1e-spell-aid')) fearSources.push({ sourceId: 'status:aid', label: '援助术 · 恐惧',
      value: morale('pf1e-spell-aid'), mode: 'add', bonusType: 'morale' });
    const bravery = trainingRank(normalizedActor, BRAVERY_IDS);
    if (bravery) fearSources.push({ sourceId: 'class:ftr-bravery', label: '无畏 · 恐惧', value: bravery, mode: 'add', bonusType: 'untyped' });
    if (effects.some(e => e.enabled !== false && [e.definitionId, e.statusId, e.id].includes('pf1e-bless'))) {
      fearSources.push({ sourceId: 'status:pf1e-bless', label: '祝福 · 恐惧', value: morale('pf1e-bless'), mode: 'add', bonusType: 'morale' });
    }
  }
  for (const def of SAVE_DEFS) {
    const baseKey = `base${def.id[0].toUpperCase()}${def.id.slice(1)}`;
    const miscKey = `misc${def.id[0].toUpperCase()}${def.id.slice(1)}`;
    const baseSave = intOr(system.saves[baseKey], 0);
    const miscSave = intOr(system.saves[miscKey], 0);
    const abMod = abilities[def.ability].mod;
    const calc = aggregateTypedBonuses([
      { sourceId: `base:${def.id}`, label: `基础${def.label}`, priority: -100, mode: 'add', value: baseSave, bonusType: 'untyped', enabled: true },
      { sourceId: `base:${def.ability}`, label: `${abilities[def.ability].label}修正`, priority: -99, mode: 'add', value: abMod, bonusType: 'untyped', enabled: true },
      ...(miscSave ? [{ sourceId: `base:${miscKey}`, label: '其他加值', priority: -98, mode: 'add', value: miscSave, bonusType: 'untyped', enabled: true }] : []),
      ...saveRules.filter(({ rule: { save } }) => !save.types || save.types.includes(def.id)).map(({ rule }) => ({
        sourceId: 'feature:' + rule.id, label: rule.name, value: rule.save.amount, mode: 'add',
        bonusType: rule.save.amount < 0 ? 'penalty' : 'trait', enabled: true,
      })),
      ...wardSaves,
      ...fearSources.filter(source => def.id === 'will' || source.sourceId !== 'class:ftr-bravery'),
      ...effectSourcesFor(normalizedActor, 'system.saves.all', effectCtx),
      ...effectSourcesFor(normalizedActor, `system.saves.${def.id}`, effectCtx).filter(s => !loseDex || s.bonusType !== 'dodge'),
    ], { baseValue: 0, enableBonusStacking: true, target: `system.saves.${def.id}` });
    calc.summary = formatBonusCalculationSummary(calc);
    saves[def.id] = {
      id: def.id,
      label: def.label,
      ability: def.ability,
      base: baseSave,
      abilityMod: abMod,
      misc: miscSave,
      total: calc.result,
      totalBonus: calc.result,
      calculation: calc,
    };
  }

  // 施法与法术位
  const spellAbilityMod = system.spellcasting.ability ? abilities[system.spellcasting.ability].mod : 0;
  const spellSlots = [];
  const spellDc = {};
  for (let level = 0; level <= 9; level += 1) {
    const key = String(level);
    const base = system.spellcasting.spellSlots[key] || { current: 0, max: 0 };
    const runtimeSlot = system.runtime.spellSlots?.[key] || { current: base.current, maxOverride: null };
    const max = runtimeSlot.maxOverride ?? base.max;
    const current = Math.min(max, nonNegInt(runtimeSlot.current, max));
    const dc = 10 + spellAbilityMod + level;
    spellDc[key] = dc;
    spellSlots.push({ level, key, current, max, dc });
  }

  // 职业资源池（狂暴/气池/引导次数等）
  const resources = system.resources.map(res => {
    const runtime = system.runtime.resources?.[res.id] || { current: res.current, maxOverride: null };
    const maxInitSources = runtime.maxOverride === null || runtime.maxOverride === undefined ? [] : [{
      sourceId: `runtime:${res.id}:max`, label: '上限覆写', priority: -100, mode: 'set', value: runtime.maxOverride, enabled: true,
    }];
    if (runtime.featCapacity) maxInitSources.push({ sourceId: 'feat:' + res.id, label: '额外次数专长',
      priority: 0, mode: 'add', value: runtime.featCapacity, enabled: true });
    const maxCalc = aggregateFor(normalizedActor, `system.resources.${res.id}.max`, res.max, maxInitSources, effectCtx, 0);
    const currentCalc = aggregateFor(normalizedActor, `system.resources.${res.id}.current`, intOr(runtime.current, maxCalc.result), [], effectCtx);
    return {
      id: res.id,
      name: res.name,
      current: currentCalc.result,
      max: maxCalc.result,
      custom: false,
      calculations: { max: maxCalc, current: currentCalc },
    };
  });
  for (const custom of system.runtime.customResources) {
    const maxCalc = aggregateFor(normalizedActor, `system.resources.${custom.id}.max`, custom.max, [], effectCtx, 0);
    const currentCalc = aggregateFor(normalizedActor, `system.resources.${custom.id}.current`, custom.current, [], effectCtx);
    resources.push({
      id: custom.id,
      name: custom.name,
      current: currentCalc.result,
      max: maxCalc.result,
      custom: true,
      calculations: { max: maxCalc, current: currentCalc },
    });
  }

  // 技能检定
  const globalSkillSources = effectSourcesFor(normalizedActor, 'system.checks.skills', effectCtx);
  const skillGlobalPenalty = aggregateFor(normalizedActor, 'system.checks.skills', 0, [], effectCtx).result;
  const named = indexSkillEffects(effectCtx.sources,form,context.previewSkillPaths,active);
  const knownSkills = grantedSkills(system, role.skills, named);
  const choices = bindSkillChoices(role.skills,knownSkills);
  const skills = (context.includeStandardSkills ? sheetSkills(knownSkills) : knownSkills).map(skill => {
    const name = namedSkillId(skill);
    const applied = named.size && named.get(name);
    const benefits = skillBenefits(role.skills, skill, abilities, gear.penalty, choices.get(skill));
    const careerSources = skillClasses(system, skill);
    const classSkill = careerSources.length > 0 || benefits.classSkill;
    if (skill.ranks && name?.startsWith('knowledge') && statuses.has('pf1e-spell-heightened-awareness')) {
      benefits.sources.push({sourceId:'status:heightened-awareness',label:'警觉 · 受训知识',value:2,mode:'add',bonusType:'competence'});
    }
    if (sizeChange && ['stealth','fly'].includes(name)) {
      benefits.sources.push({ sourceId:'size:skill',label:'体型变化',mode:'add',bonusType:'size',
        value: -sizeChange * (name === 'stealth' ? 4 : 2) });
    }
    if (statuses.has('pf1e-power-ki-stealth') && name === 'stealth') {
      benefits.sources.push({ sourceId:'power:ki-stealth', label:'气 · 隐匿', value:4, mode:'add', bonusType:'insight' });
    }
    const abMod = abilities[benefits.ability]?.mod ?? 0;
    if (benefits.ability === 'str' && statuses.has('pf1e-spell-divine-power')) {
      for (const e of effects.filter(f => f.enabled !== false && f.source?.actionId === 'pf1e-spell-divine-power')) {
        const bonus = e.changes?.find(c => c.target === 'system.combat.attack');
        if (bonus) benefits.sources.push({ ...bonus, sourceId: e.id, label: '神能 · 力量' });
      }
    }
    const classBonus = classSkill && skill.ranks > 0 ? 3 : 0;
    const baseTotal = abMod + skill.ranks + classBonus + skill.misc;
    const normal = [...globalSkillSources, ...benefits.sources, ...(applied?.general || [])];
    const calculate = sources=>aggregateFor(normalizedActor, `system.skills.${skill.id}`, baseTotal,sources,effectCtx);
    const skillCalc = calculate(normal);
    const uses = applied?.specific?.size ? Array.from(applied.specific.values(),({id,label,sources})=>{
      const calculation = calculate([...normal,...sources]);
      return {id,label,total:calculation.result,calculation};
    }) : null;
    return {
      ...(uses && {uses}),
      ...skill,
      ...((benefits.trained.length || careerSources.length) && {
        classSkill, baseClassSkill: skill.classSkill, classSkillSources: [...new Set([...careerSources, ...benefits.trained])],
      }),
      ...(benefits.allowUntrained && { allowUntrained: true }),
      ...(benefits.ability !== skill.ability && { ability: benefits.ability, baseAbility: skill.ability }),
      abilityMod: abMod,
      classBonus,
      statusPenalty: skillGlobalPenalty,
      total: skillCalc.result,
      calculation: skillCalc,
    };
  });

  // PF1e 真实视野与特殊感官（单位 ft，按 5 ft = 1.5 m 换算为底层米数）
  const lighting = context.lighting || context.scene?.settings?.lighting || 'normal';
  const detection = resolvePf1eVision({...system.senses,
    ...(form?.darkvision && {darkvisionFeet:Math.max(system.senses.darkvisionFeet,form.darkvision)}),
    ...(statuses.has('pf1e-power-tremor') && {tremorsenseFeet:Math.max(system.senses.tremorsenseFeet,60)}),
    ...(statuses.has('pf1e-spell-keen-senses') && {lowLightVision:true}),
  }, lighting);
  const encumbered = gear.armor>=2 || encumbrance.loadLevel!=='light';
  const brisk = (...names) => effects.some(fx=>fx.enabled!==false && fx.source?.brisk && names.includes(fx.source.actionId)) ? 10 : 0;
  const flight = Math.max(system.combat.movementCapabilities.flySpeedFeet || 0,
    statuses.has('pf1e-fly') || statuses.has('chm-spell-飞行术') ? (encumbered?40:60)+brisk('pf1e-fly','chm-spell-飞行术') : 0,
    statuses.has('pf1e-spell-overland-flight') ? (encumbered?30:40)+brisk('pf1e-spell-overland-flight') : 0,
    form?.kind==='dragon' ? 30+30*form.tier : form?.kind==='air' ? ({small:60,medium:60,large:60,huge:120})[form.size] : 0);
  const baseSpeed = context.movementMode === 'fly' && flight || context.movementMode === 'swim' &&
    statuses.has('pf1e-spell-touch-of-the-sea') && 30+brisk('pf1e-spell-touch-of-the-sea') || form?.baseSpeed || system.combat.speedFeet;

  const speedFeetCalc = aggregateFor(normalizedActor, 'system.combat.speedFeet', baseSpeed, haste ? [{
    sourceId: 'status:pf1e-haste', label: '加速', mode: 'add', value: Math.min(30, baseSpeed),
    bonusType: 'enhancement', enabled: true,
  }] : [], effectCtx, 0);
  for (const condition of ['slow','lame','spike-wound']) {
    if (!statuses.has('pf1e-' + condition)) continue;
    const value = Math.floor(speedFeetCalc.result / 10) * 5;
    speedFeetCalc.sources.push({ sourceId: 'status:pf1e-' + condition, label: (condition === 'slow' ? '缓慢' : condition === 'lame' ? '跛行' : '尖刺足伤') + ' · 速度减半向下取整至 5 尺', mode: 'set', value, applied: true, enabled: true });
    speedFeetCalc.result = value;
    speedFeetCalc.summary = formatBonusCalculationSummary(speedFeetCalc);
  }
  const speedFeet = speedFeetCalc.result;
  const speedMeters = feetToMeters(speedFeet);

  return {
    id: String(actor.id || ''),
    name: cleanText(actor.name, '未命名角色'),
    size: sizeKey,
    sizeLabel: sizeInfo.label,
    identity: clone(system.identity),
    abilities,
    attributes: PF1E_ABILITIES.map(def => ({ ...abilities[def.id], name: def.label })),
    health,
    defense: {
      ac: acCalc.result,
      touchAc: touchAcCalc.result,
      flatFootedAc: (effectCtx.uncanny || flankGuard || watch) && !loseDex ? acCalc.result : flatFootedAcCalc.result,
      meleeAc: meleeAcCalc.result,
      rangedAc: rangedAcCalc.result,
      loseDexToAc: loseDex, ...(flankGuard && {flankGuard}),
      ...(availablePools(effects, 'stone').length && { stoneskin: availablePools(effects, 'stone')[0] }),
      ...(availablePools(effects, 'energy').length && { energyWards: availablePools(effects, 'energy') }),
      evasion: role.evasion, immunities: role.immunities, dodgeLevel: role.dodgeLevel,
      ...(form?.immuneCrit && {immuneCrit:true}), ...(form?.immuneBleed && {immuneBleed:true}),
      ...(form?.immune && {energyImmune:[form.immune]}), ...(form?.vulnerable && {vulnerable:[form.vulnerable]}),
      dr: [system.defense.dr, role.dr, form?.dr, ...effects.filter(e => e.enabled !== false && e.source?.actionId === 'pf1e-spell-righteous-might').map(e =>
        (e.source.effectLevel >= 15 ? '10' : '5') +
          (e.source.effectChoice?.endsWith('negative') ? '/善良' : '/邪恶')), dr.result > 0 ? dr.result + '/—' : ''].filter(Boolean).join(', '),
      sr: sr.result,
      resistances: Object.fromEntries(Object.entries(resistances).map(([key, calc]) => [key, calc.result])),
      calculations: {
        ac: acCalc, sr, dr, resistances,
        touchAc: touchAcCalc,
        flatFootedAc: flatFootedAcCalc,
        meleeAc: meleeAcCalc,
        rangedAc: rangedAcCalc,
      },
    },
    combat: {
      bab,
      initiative: initiativeCalc.result,
      attackBonus: attackBonusCalc.result,
      damageBonus: damageBonusCalc.result,
      meleeAttack: meleeAttackCalc.result,
      rangedAttack: rangedAttackCalc.result,
      ac: acCalc.result,
      touchAc: touchAcCalc.result,
      flatFootedAc: (effectCtx.uncanny || flankGuard || watch) && !loseDex ? acCalc.result : flatFootedAcCalc.result,
      meleeAc: meleeAcCalc.result,
      rangedAc: rangedAcCalc.result,
      cmb: cmbCalc.result,
      cmd: cmdCalc.result,
      speedFeet,
      speedMeters,
      sneak: role.sneak, rogueLevel: role.rogueLevel, unarmed: role.unarmed,
      raging:['barbarian','unchained-barbarian','bloodrager'].find(key=>statuses.has('pf1e-power-'+key)),
      ...(statuses.has('pf1e-power-brutality') && {brutality:Math.max(0,conMod)}),
      ...(statuses.has('pf1e-power-defense') && {defending:effects.find(e=>e.enabled!==false &&
        e.source?.actionId==='pf1e-power-defense')?.source.effectChoice}),
      arcaneStrike: statuses.has('pf1e-power-arcane-strike') || effects.some(f => f.enabled !== false && f.source?.actionId === 'pf1e-power-arcane-strike'),
      opportunities: 1 + (hasFeat(normalizedActor,'战斗反射') ? Math.max(0,dexMod) : 0),
      canReactFlatFooted:hasFeat(normalizedActor,'战斗反射'),
      shieldPenalty: gear.shieldPenalty,
      rapidShot: !!hasFeat(normalizedActor, '快速射击'),
      kiAttack: statuses.has('pf1e-power-ki-strike-ninja') ? 'ninja'
        : statuses.has('pf1e-power-ki-strike-monk') ? 'monk'
        : statuses.has('pf1e-power-ki-strike-unchained-monk') ? 'unchained-monk' : null,
      extraFullAttack: haste || statuses.has('pf1e-divine-power') || statuses.has('pf1e-spell-divine-power'),
      limitedActions: slow || statuses.has('pf1e-staggered') || statuses.has('derived-staggered'),
      size:sizeKey, sizeChange, ...(statuses.has('pf1e-spell-aspect-of-the-falcon') && {falcon:true}), leadBlades:statuses.has('pf1e-spell-lead-blades'), gravityBow:statuses.has('pf1e-spell-gravity-bow'),
      reachFeet, reachMeters: feetToMeters(reachFeet),
      calculations: {
        initiative: initiativeCalc,
        attack: attackBonusCalc,
        damage: damageBonusCalc,
        meleeAttack: meleeAttackCalc,
        rangedAttack: rangedAttackCalc,
        cmb: cmbCalc,
        cmd: cmdCalc,
        speedFeet: speedFeetCalc,
      },
    },
    saves: {
      fort: saves.fort.total,
      ref: saves.ref.total,
      will: saves.will.total,
      details: saves,
    },
    checks: {
      ...(context.includeStandardSkills && { includesStandardSkills:true }),
      saves: SAVE_DEFS.map(def => ({
        id: def.id,
        name: def.label,
        totalBonus: saves[def.id].total,
        bonus: saves[def.id].total,
        checkValue: signed(saves[def.id].total),
      })),
      skills,
    },
    spellcasting: {
      casterLevel: Math.max(0,system.spellcasting.casterLevel - (health.negativeLevels || 0)),
      ability: system.spellcasting.ability,
      abilityMod: spellAbilityMod,
      concentration: Math.max(0,system.spellcasting.casterLevel - (health.negativeLevels || 0)) + spellAbilityMod + system.spellcasting.concentrationMisc + concentration,
      spellSlots,
      dc: spellDc,
      ...derivedCasting(system, abilities, concentration, health.negativeLevels),
    },
    resources,
    classes: clone(system.classes),
    features: clone(system.features),
    inventory: clone(system.inventory),
    currency: clone(system.currency),
    encumbrance,
    movement: {
      walk: system.combat.movementCapabilities.walk,
      swim: system.combat.movementCapabilities.swim || statuses.has('pf1e-spell-touch-of-the-sea') || form?.kind==='water',
      waterWalk: system.combat.movementCapabilities.waterWalk || statuses.has('pf1e-spell-water-walk'),
      fly: system.combat.movementCapabilities.fly || statuses.has('pf1e-fly') || statuses.has('chm-spell-飞行术') ||
        statuses.has('pf1e-spell-overland-flight') || ['air','dragon'].includes(form?.kind),
      swimCostMultiplier: statuses.has('pf1e-spell-touch-of-the-sea') || form?.kind==='water' ? 1 :
        system.combat.movementCapabilities.swimCostMultiplier,
      speedFeet,
      speedMeters,
    },
    detection,
    system,
  };
}

export function explainPf1eCalculation(actor, request = {}) {
  const context = request.context && typeof request.context === 'object' ? request.context : {};
  const target = canonicalizePf1eAttributePath(request.target);
  const derived = derivePf1eActor(actor, context);
  if (!derived) return null;

  if (target.startsWith('system.checks.skill.')) return clone(skillResult(derived.checks,target)?.calculation || null);
  if (target === 'system.health.max') return clone(derived.health.calculation);
  if (target === 'system.defense.ac') return clone(derived.defense.calculations.ac);
  if (target === 'system.defense.touchAc') return clone(derived.defense.calculations.touchAc);
  if (target === 'system.defense.flatFootedAc') return clone(derived.defense.calculations.flatFootedAc);
  if (target === 'system.defense.meleeAc') return clone(derived.defense.calculations.meleeAc);
  if (target === 'system.defense.rangedAc') return clone(derived.defense.calculations.rangedAc);
  if (target === 'system.combat.initiative') return clone(derived.combat.calculations.initiative);
  if (target === 'system.combat.attack') return clone(derived.combat.calculations.attack);
  if (target === 'system.combat.damage') return clone(derived.combat.calculations.damage);
  if (target === 'system.combat.meleeAttack') return clone(derived.combat.calculations.meleeAttack);
  if (target === 'system.combat.rangedAttack') return clone(derived.combat.calculations.rangedAttack);
  if (target === 'system.combat.cmb') return clone(derived.combat.calculations.cmb);
  if (target === 'system.combat.cmd') return clone(derived.combat.calculations.cmd);
  if (target === 'system.combat.speedFeet') return clone(derived.combat.calculations.speedFeet);

  let match = /^system\.attributes\.([a-z]+)$/.exec(target);
  if (match && derived.abilities[match[1]]) return clone(derived.abilities[match[1]].calculation);

  match = /^system\.saves\.(fort|ref|will)$/.exec(target);
  if (match) return clone(derived.saves.details[match[1]].calculation);

  match = /^system\.resources\.([^.]+)\.(current|max)$/.exec(target);
  if (match) return clone(derived.resources.find(item => item.id === match[1])?.calculations?.[match[2]] || null);

  return null;
}

export function pf1eAttributePaths(actor) {
  if (!actor) return [];
  const targets = modifierTargets({ system: normalizePf1eSystem(actor.system) });
  return Array.from(targets, ([path, label]) => ({ path, label, kind: 'number' }));
}

export function resolvePf1eAttribute(actor, path, context = {}) {
  const value = canonicalizePf1eAttributePath(path);
  const derived = derivePf1eActor(actor, context);
  if (!derived) return null;

  if (value.startsWith('system.checks.skill.')) return skillResult(derived.checks,value)?.total ?? null;
  if (value.startsWith('system.skills.')) return derived.checks.skills.find(s => s.id === value.slice('system.skills.'.length))?.total ?? null;
  if (value === 'system.health.current') return derived.health.current;
  if (value === 'system.health.max') return derived.health.max;
  if (value === 'system.health.temp') return derived.health.temp;
  if (value === 'system.health.nonlethal') return derived.health.nonlethal;
  if (value === 'system.defense.sr') return derived.defense.sr;
  if (value === 'system.defense.dr') return derived.defense.calculations.dr.result;
  if (value.startsWith('system.defense.resistances.')) return derived.defense.resistances[value.split('.')[3]] ?? null;
  if (value === 'system.defense.ac') return derived.defense.ac;
  if (value === 'system.defense.touchAc') return derived.defense.touchAc;
  if (value === 'system.defense.flatFootedAc') return derived.defense.flatFootedAc;
  if (value === 'system.defense.meleeAc') return derived.defense.meleeAc;
  if (value === 'system.defense.rangedAc') return derived.defense.rangedAc;
  if (value === 'system.combat.bab') return derived.combat.bab;
  if (value === 'system.combat.attack') return derived.combat.attackBonus;
  if (value === 'system.combat.damage') return derived.combat.damageBonus;
  if (value === 'system.combat.meleeAttack') return derived.combat.meleeAttack;
  if (value === 'system.combat.rangedAttack') return derived.combat.rangedAttack;
  if (value === 'system.combat.cmb') return derived.combat.cmb;
  if (value === 'system.combat.cmd') return derived.combat.cmd;
  if (value === 'system.combat.initiative') return derived.combat.initiative;
  if (value === 'system.combat.speedFeet') return derived.combat.speedFeet;
  if (value === 'system.combat.speedMeters') return derived.combat.speedMeters;
  if (value === 'system.saves.fort') return derived.saves.fort;
  if (value === 'system.saves.ref') return derived.saves.ref;
  if (value === 'system.saves.will') return derived.saves.will;
  if (value === 'system.spellcasting.casterLevel') return derived.spellcasting.casterLevel;

  let match = /^system\.attributes\.([a-z]+)$/.exec(value);
  if (match && derived.abilities[match[1]]) return derived.abilities[match[1]].score;

  match = /^system\.abilities\.([a-z]+)\.mod$/.exec(value);
  if (match && derived.abilities[match[1]]) return derived.abilities[match[1]].mod;

  match = /^system\.spellcasting\.dc\.([0-9])$/.exec(value);
  if (match) return derived.spellcasting.dc[match[1]] ?? null;

  match = /^system\.resources\.([^.]+)\.(current|max)$/.exec(value);
  if (match) return derived.resources.find(item => item.id === match[1])?.[match[2]] ?? null;

  return null;
}

function explicitInstanceDelta(baseActor, resolvedActor, context = {}) {
  const prior = clone(plainObject(context.currentDelta));
  const system = normalizePf1eSystem(resolvedActor?.system || baseActor?.system);
  const delta = { ...prior };
  delete delta.id;
  delete delta.name;
  delete delta.img;
  delete delta.prototypeToken;
  delete delta.type;
  delete delta.partyId;
  const baseSystem = normalizePf1eSystem(baseActor?.system);
  const diffFields = {};
  for (const key of [
    'identity', 'attributes', 'health', 'defense', 'combat', 'saves', 'spellcasting',
    'skills', 'classes', 'features', 'inventory', 'currency', 'senses', 'notes',
    'progression', 'mythic', 'resources',
  ]) {
    if (JSON.stringify(system[key]) !== JSON.stringify(baseSystem[key])) {
      // A removed optional field (e.g. last mythic rank) must not inherit the base value.
      diffFields[key] = system[key] === undefined ? null : clone(system[key]);
    } else if (prior.system) {
      // Reverting a level can return several fields to their template values at once.
      delete prior.system[key];
    }
  }
  // Zero is omitted by normalization. Override the inherited milestone count on deep merge.
  if (diffFields.progression && baseSystem.progression?.milestoneLevels && !system.progression?.milestoneLevels) {
    diffFields.progression.milestoneLevels = 0;
  }
  for (const key of ['actions', 'cardLibrary']) {
    const rows = resolvedActor?.system?.[key];
    if (!Array.isArray(rows)) continue;
    if (JSON.stringify(rows) !== JSON.stringify(baseSystem[key] || [])) {
      diffFields[key] = clone(rows);
    } else if (prior.system) delete prior.system[key];
  }
  delta.system = {
    ...clone(plainObject(prior.system)),
    ...diffFields,
    runtime: clone(system.runtime),
  };
  delta.effects = clone(Array.isArray(resolvedActor?.effects) ? resolvedActor.effects : []);
  return delta;
}

function normalizePf1eInstanceDelta(baseActor, delta, context = {}) {
  const merged = mergeValue(baseActor, plainObject(delta));
  // A detached legacy record describes this instance. Resolve it before an
  // inherited HP value can mask the instance's own remaining health.
  const own = delta?.system?.runtime?.health;
  if (own && storedHitPoints(own.current) == null &&
      (storedHitPoints(own.simpleCurrent) != null || (own.mode === 'wound-track' && own.wounds))) {
    merged.system.runtime.health = clone(own);
  }
  merged.id = baseActor.id;
  merged.system = normalizePf1eSystem(merged.system);
  // Stored effect references do not contain their world definitions. Clamping a
  // detached actor here would throw away HP earned under a live max-HP bonus.
  // normalizePf1eSystem preserves storage. Derive and healthResult enforce the
  // effective cap with the scoped effects when reading or changing health.
  return explicitInstanceDelta(baseActor, merged, { ...context, currentDelta: delta });
}

function pf1eTemplateFingerprint(actor) {
  const copy = clone(plainObject(actor));
  const system = clone(plainObject(copy.system));
  delete system.runtime;
  copy.system = system;
  delete copy.effects;
  return copy;
}

function healthResult(actor, operation, context = {}) {
  const beforeDerived = derivePf1eActor(actor, context);
  const before = beforeDerived.health;
  const max = before.max;
  const conScore = Math.max(1, beforeDerived.abilities.con.score);
  const conHp = before.conHp || 0;
  const baseTemp = actor.system.runtime.health.temp;
  const runtime = PF1E_HEALTH.normalizeRuntime({ ...actor.system.runtime.health,
    current: before.current, temp: operation.type === 'health.damage' ? before.temp : baseTemp }, { max, current: max });

  if (operation.type === 'health.set-mode') {
    return { changed: false, blocked: 'single_mode', before, value: before };
  }
  if (operation.type === 'health.runtime') {
    const result = PF1E_HEALTH.applyRuntimeOperation(runtime, operation.operation, { max, conScore });
    if (!result.changed) return { changed: false, blocked: result.blocked || 'unsupported', before, value: result.state };
    result.runtime.current -= conHp;
    actor.system.runtime.health = result.runtime;
    return { changed: true, before, value: derivePf1eActor(actor, context).health };
  }
  const method = operation.type === 'health.damage' ? 'applyDamage' : 'applyHealing';
  const result = PF1E_HEALTH[method]({ runtime, max, amount: operation.amount, type: operation.damageType, conScore });
  result.runtime.current -= conHp;
  if (operation.type === 'health.damage') {
    result.runtime.temp = baseTemp - spendTemporaryHp(actor, result.absorbedByTemp || 0);
  }
  actor.system.runtime.health = result.runtime;
  if (result.runtime.current + conHp !== before.current) {
    delete result.runtime.stabilizedAt;
    if (operation.type === 'health.healing' && !before.dead && result.runtime.current + conHp < 0) {
      result.runtime.stabilizedAt = result.runtime.current;
    }
    // Action resolution owns status removal and its undo snapshot.
    if (!context.resolvingAction && actor.effects) {
      actor.effects = actor.effects.filter(e=>e.definitionId !== 'pf1e-stabilized');
      if (context.effects) context = {...context,effects:context.effects.filter(e=>e.definitionId !== 'pf1e-stabilized')};
    }
  }
  const after = derivePf1eActor(actor, context).health;
  const changed = after.current !== before.current || after.temp !== before.temp || after.nonlethal !== before.nonlethal;
  return {
    changed,
    before,
    value: after,
    applied: result.applied || 0,
    overflow: result.overflow || 0,
    blocked: result.blocked || null,
  };
}

function fieldOperationValue(actor, operation) {
  const runtime = actor.system.runtime;
  if (operation.type === 'casting.configure') {
    const source = actor.system.spellcasting.sources?.find(s => s.id === operation.castingSourceId);
    return source?.[operation.field];
  }
  if (operation.type === 'attribute.set-adjustment') return runtime.attributeAdjustments[operation.attributeId] || 0;
  if (['resource.set-current', 'resource.set-max'].includes(operation.type)) {
    const field = operation.type === 'resource.set-current' ? 'current' : 'max';
    return resolvePf1eAttribute(actor, `system.resources.${operation.resourceId}.${field}`);
  }
  if (['spellSlot.set-current', 'spellSlot.set-max'].includes(operation.type)) {
    const key = String(operation.level);
    if (operation.castingSourceId) {
      const source = actor.system.spellcasting.sources?.find(s => s.id === operation.castingSourceId);
      const pool = operation.poolId ? source?.pools.find(p => p.id === operation.poolId) : source;
      const row = pool?.spellSlots[key];
      return operation.type === 'spellSlot.set-current' ? row?.current : (row?.maxOverride ?? row?.max);
    }
    const baseMax = actor.system.spellcasting.spellSlots[key]?.max ?? 0;
    const slot = runtime.spellSlots[key] || { current: baseMax, maxOverride: null };
    return operation.type === 'spellSlot.set-current' ? slot.current : (slot.maxOverride ?? baseMax);
  }
  if (operation.type === 'senses.set') {
    const field = String(operation.field || '');
    if (field === 'lowLightVision') return actor.system.senses.lowLightVision === true;
    if (PF1E_SENSE_NUMBER_FIELDS.includes(field)) return nonNegInt(actor.system.senses[field], field === 'normalVisionFeet' ? 120 : 0);
  }
  return undefined;
}

export function applyPf1eActorOperation(actor, operation = {}, context = {}) {
  actor.system = normalizePf1eSystem(actor.system);
  const type = String(operation?.type || '');
  if (Object.hasOwn(operation, 'expectedValue')) {
    const current = fieldOperationValue(actor, operation);
    if (current === undefined) return { changed: false, blocked: 'field_precondition_unsupported' };
    if (String(current ?? '') !== String(operation.expectedValue ?? '')) {
      return { changed: false, blocked: 'document_field_conflict' };
    }
  }
  if (HUD_OPERATIONS.includes(type)) return applyHudLayoutOperation(actor.system, operation);
  if (type.startsWith('casting.') || type.startsWith('spellSlot.') && (actor.system.spellcasting.sources?.length
    || actor.system.spellcasting.migrationRequired || operation.castingSourceId)) {
    return castingOperation(actor.system, operation, context);
  }
  if (type === 'health.resolve') return { changed: false, value: derivePf1eActor(actor, context).health };
  if (['health.set-mode', 'health.runtime', 'health.damage', 'health.healing'].includes(type)) {
    return healthResult(actor, operation, context);
  }
  if (type === 'attribute.set-adjustment') {
    const id = String(operation.attributeId || '');
    if (!PF1E_ABILITY_IDS.includes(id)) return { changed: false, blocked: 'unknown_attribute' };
    const value = intOr(operation.value, 0);
    if (!value) delete actor.system.runtime.attributeAdjustments[id];
    else actor.system.runtime.attributeAdjustments[id] = value;
    return { changed: true, value };
  }
  if (type === 'resource.set-current' || type === 'resource.step' || type === 'resource.set-max') {
    const resourceId = String(operation.resourceId || '');
    const custom = actor.system.runtime.customResources.find(item => item.id === resourceId);
    const builtIn = actor.system.resources.find(item => item.id === resourceId);
    if (!custom && !builtIn) return { changed: false, blocked: 'resource_not_found' };
    if (type === 'resource.step') {
      const pool = derivePf1eActor(actor, context).resources.find(res => res.id === resourceId);
      const saved = custom || actor.system.runtime.resources[resourceId];
      if (!pool || !saved) return { changed: false, blocked: 'resource_not_found' };
      const next = steppedResourceValue(saved.current, pool, intOr(operation.amount, 0));
      if (next === null) return { changed: false, blocked: 'resource_step_modified' };
      saved.current = next;
      return { changed: true, value: saved.current };
    }
    if (custom) {
      if (type === 'resource.set-current') custom.current = nonNegInt(operation.value, custom.current);
      else custom.max = nonNegInt(operation.value, custom.max);
      return { changed: true, value: type === 'resource.set-max' ? custom.max : custom.current };
    }
    actor.system.runtime.resources[resourceId] ||= { current: builtIn.max, maxOverride: null };
    const rt = actor.system.runtime.resources[resourceId];
    if (type === 'resource.set-current') { rt.current = nonNegInt(operation.value, rt.current); delete rt.usedExtra; }
    else rt.maxOverride = operation.value === '' || operation.value == null ? null : nonNegInt(operation.value, builtIn.max);
    return { changed: true, value: type === 'resource.set-max' ? (rt.maxOverride ?? builtIn.max) : rt.current };
  }
  if (type === 'resource.add-custom' || type === 'resource.customUpsert') {
    const raw = operation.resource && typeof operation.resource === 'object' ? operation.resource : operation;
    const resourceId = cleanText(raw.resourceId ?? raw.id, (context.idFactory || defaultIdFactory)('res'));
    if (resourceId === 'hp' || actor.system.resources.some(item => item.id === resourceId)) {
      return { changed: false, blocked: 'reserved_resource_id' };
    }
    const existingIndex = actor.system.runtime.customResources.findIndex(item => item.id === resourceId);
    if (existingIndex >= 0 && type === 'resource.add-custom') return { changed:false, blocked:'duplicate_resource_id' };
    const existing = existingIndex >= 0 ? actor.system.runtime.customResources[existingIndex] : null;
    const max = nonNegInt(raw.max, existing?.max ?? 1);
    const currentRaw = raw.current !== undefined ? nonNegInt(raw.current, existing?.current ?? max) : (existing?.current ?? max);
    const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.color.trim())
      ? raw.color.trim() : (existing?.color || '#38bdf8');
    const effect = VALID_RESOURCE_EFFECTS.has(String(raw.effect || ''))
      ? String(raw.effect) : (existing?.effect || 'liquid');
    const showInHud = raw.showInHud !== undefined ? raw.showInHud !== false : (existing?.showInHud !== false);
    const resource = {
      id: resourceId,
      name: cleanText(raw.name, existing?.name || '职业资源'),
      max,
      current: Math.max(0, max > 0 ? Math.min(max, currentRaw) : currentRaw),
      color,
      effect,
      showInHud,
    };
    if (existingIndex >= 0 && type === 'resource.customUpsert') {
      actor.system.runtime.customResources[existingIndex] = resource;
    } else {
      actor.system.runtime.customResources.push(resource);
    }
    return { changed: true, value: clone(resource) };
  }
  if (type === 'resource.customDelta') {
    const resourceId = String(operation.resourceId ?? operation.id ?? '');
    const custom = actor.system.runtime.customResources.find(item => item.id === resourceId);
    if (!custom) return { changed: false, blocked: 'resource_not_found' };
    const delta = intOr(operation.amount ?? operation.delta, 0);
    const pool = derivePf1eActor(actor, context).resources.find(res => res.id === resourceId && res.custom);
    const next = steppedResourceValue(custom.current, pool || custom, delta);
    if (next === null) return { changed: false, blocked: 'resource_step_modified' };
    custom.current = next;
    return { changed: true, value: custom.current };
  }
  if (type === 'resource.remove-custom' || type === 'resource.customRemove') {
    const resourceId = String(operation.resourceId ?? operation.id ?? '');
    const before = actor.system.runtime.customResources.length;
    actor.system.runtime.customResources = actor.system.runtime.customResources.filter(item => item.id !== resourceId);
    const changed = actor.system.runtime.customResources.length !== before;
    if (changed && actor.system.hudBars) {
      actor.system.hudBars = actor.system.hudBars.filter(entry => entry.id !== `resource:${resourceId}`);
    }
    return { changed };
  }
  if (type === 'spellSlot.set-current' || type === 'spellSlot.step' || type === 'spellSlot.set-max') {
    const level = intOr(operation.level, -1);
    if (level < 0 || level > 9) return { changed: false, blocked: 'invalid_spell_level' };
    const key = String(level);
    const baseMax = actor.system.spellcasting.spellSlots[key]?.max ?? 0;
    actor.system.runtime.spellSlots[key] ||= { current: baseMax, maxOverride: null };
    const slot = actor.system.runtime.spellSlots[key];
    if (type === 'spellSlot.set-max') {
      slot.maxOverride = operation.value === '' || operation.value == null ? null : nonNegInt(operation.value, baseMax);
      const effectiveMax = slot.maxOverride ?? baseMax;
      slot.current = Math.min(slot.current, effectiveMax);
      return { changed: true, value: effectiveMax };
    }
    const effectiveMax = slot.maxOverride ?? baseMax;
    if (type === 'spellSlot.set-current') slot.current = Math.max(0, Math.min(effectiveMax, nonNegInt(operation.value, slot.current)));
    else slot.current = Math.max(0, Math.min(effectiveMax, slot.current + intOr(operation.amount, 0)));
    return { changed: true, value: slot.current };
  }
  if (type === 'senses.set') {
    const field = String(operation.field || '');
    if (field === 'lowLightVision') {
      const nextValue = operation.value === true || operation.value === 'true';
      actor.system.senses.lowLightVision = nextValue;
      return { changed: true, value: nextValue };
    }
    if (PF1E_SENSE_NUMBER_FIELDS.includes(field)) {
      const nextValue = nonNegInt(operation.value, field === 'normalVisionFeet' ? 120 : 0);
      actor.system.senses[field] = nextValue;
      return { changed: true, value: nextValue };
    }
    return { changed: false, blocked: 'unknown_sense_field' };
  }
  if (type === 'rest.short') {
    // One hour of rest naturally removes nonlethal damage only.
    const health = actor.system.runtime.health;
    const nonlethalCleared = Math.min(health.nonlethal, Math.max(1, actor.system.identity.level));
    if (!nonlethalCleared) return { changed: false, blocked: 'already_rested' };
    health.nonlethal -= nonlethalCleared;
    return { changed: true, value: { nonlethalCleared } };
  }
  if (type === 'rest.long') {
    const derived = derivePf1eActor(actor, context);
    const maxHp = derived.health.max - (derived.health.conHp || 0);
    const prevHp = actor.system.runtime.health.current;
    const prevNonlethal = actor.system.runtime.health.nonlethal;
    const injuries = recoverInjuries(actor);
    let changed = prevHp !== maxHp || prevNonlethal !== 0 || injuries>0;
    actor.system.runtime.health = {
      ...actor.system.runtime.health,
      current: maxHp,
      nonlethal: 0,
    };
    delete actor.system.runtime.health.stabilizedAt;
    let slotsRestored = 0;
    if (actor.system.spellcasting.sources?.length) {
      changed ||= actor.system.spellcasting.sources.some(s => s.preparedSlots.some(slot => slot.spent));
      slotsRestored = restCasting(actor.system);
      changed ||= slotsRestored > 0;
    } else if (!actor.system.spellcasting.migrationRequired) for (let level = 0; level <= 9; level += 1) {
      const key = String(level);
      const baseMax = actor.system.spellcasting.spellSlots[key]?.max ?? 0;
      actor.system.runtime.spellSlots[key] ||= { current: baseMax, maxOverride: null };
      const slot = actor.system.runtime.spellSlots[key];
      const effectiveMax = slot.maxOverride ?? baseMax;
      if (slot.current !== effectiveMax) {
        slotsRestored += Math.max(0, effectiveMax - slot.current);
        slot.current = effectiveMax;
        changed = true;
      }
    }
    let resourcesRestored = 0;
    for (const builtIn of actor.system.resources) {
      actor.system.runtime.resources[builtIn.id] ||= { current: builtIn.max, maxOverride: null };
      const rt = actor.system.runtime.resources[builtIn.id];
      const effectiveMax = (rt.maxOverride ?? builtIn.max) + (rt.featCapacity || 0);
      if (rt.usedExtra) { delete rt.usedExtra; changed = true; }
      if (rt.current !== effectiveMax) {
        resourcesRestored += Math.max(0, effectiveMax - rt.current);
        rt.current = effectiveMax;
        changed = true;
      }
    }
    for (const custom of actor.system.runtime.customResources) {
      const effectiveMax = nonNegInt(custom.max, 0);
      if (custom.current !== effectiveMax) {
        resourcesRestored += Math.max(0, effectiveMax - custom.current);
        custom.current = effectiveMax;
        changed = true;
      }
    }
    let chargesRestored = 0;
    for (const item of actor.system.inventory || []) {
      if (item.id.startsWith('preset-wand-') || item.slot === '法杖') continue;
      if (item?.charges && item.charges.max > 0 && item.charges.current < item.charges.max) {
        chargesRestored += item.charges.max - item.charges.current;
        item.charges.current = item.charges.max;
        changed = true;
      }
    }
    if (!changed) return { changed: false, blocked: 'already_rested', value: { hpCurrent: maxHp, hpMax: maxHp, slotsRestored: 0, resourcesRestored: 0, chargesRestored: 0 } };
    return {
      changed: true,
      value: {
        hpBefore: prevHp,
        hpCurrent: maxHp,
        hpMax: maxHp,
        chargesRestored,
        nonlethalCleared: prevNonlethal,
        slotsRestored,
        resourcesRestored,
      },
    };
  }
  if (type === 'avatar.set') {
    const ref = typeof operation.avatarDataUrl === 'string' ? operation.avatarDataUrl : null;
    actor.img = ref;
    if (actor.prototypeToken?.texture) actor.prototypeToken.texture.src = ref;
    return { changed: true, value: ref };
  }
  if (type === 'profile.patch') {
    const patch = plainObject(operation.patch ?? operation);
    if (typeof patch.name === 'string' && patch.name.trim()) {
      actor.name = patch.name.trim().slice(0, 120);
    }
    const idPatch = plainObject(patch.identity ?? patch);
    const idKeys = ['race', 'className', 'level', 'cr', 'size', 'creatureType', 'subtypes', 'negativeAffinity', 'alignment', 'background', 'subtitle'];
    for (const key of idKeys) {
      if (!Object.hasOwn(idPatch, key)) continue;
      if (key === 'negativeAffinity') actor.system.identity.negativeAffinity = idPatch[key] === true || idPatch[key] === 'true';
      else if (key === 'level') actor.system.identity.level = nonNegInt(idPatch.level, actor.system.identity.level);
      else if (key === 'size') {
        const nextSize = String(idPatch.size || '').trim();
        if (PF1E_SIZES[nextSize]) actor.system.identity.size = nextSize;
      } else {
        actor.system.identity[key] = cleanText(idPatch[key], '');
      }
    }
    if (Object.hasOwn(patch, 'notes') && typeof patch.notes === 'string') {
      actor.system.notes = patch.notes;
    }
    actor.system = normalizePf1eSystem(actor.system);
    return { changed: true, value: { name: actor.name, identity: clone(actor.system.identity), notes: actor.system.notes } };
  }
  if (type === 'stats.patch') {
    const patch = plainObject(operation.patch ?? operation);
    if (typeof patch.name === 'string' && patch.name.trim()) {
      actor.name = patch.name.trim().slice(0, 120);
    }
    if (patch.identity && typeof patch.identity === 'object') {
      applyPf1eActorOperation(actor, { type: 'profile.patch', patch: { identity: patch.identity } }, context);
    }
    if (Object.hasOwn(patch, 'notes') && typeof patch.notes === 'string') {
      actor.system.notes = patch.notes;
    }
    if (patch.attributes && typeof patch.attributes === 'object') {
      for (const id of PF1E_ABILITY_IDS) {
        if (Object.hasOwn(patch.attributes, id)) {
          actor.system.attributes[id] = Math.max(0, intOr(patch.attributes[id], actor.system.attributes[id]));
        }
      }
    }
    if (patch.health && typeof patch.health === 'object' && Object.hasOwn(patch.health, 'max')) {
      actor.system.health.max = nonNegInt(patch.health.max, actor.system.health.max);
    }
    if (patch.defense && typeof patch.defense === 'object') {
      const d = patch.defense;
      for (const key of ['armorBonus', 'shieldBonus', 'naturalArmorBonus', 'deflectionBonus', 'dodgeBonus', 'miscAcBonus']) {
        if (Object.hasOwn(d, key)) actor.system.defense[key] = intOr(d[key], actor.system.defense[key]);
      }
      if (Object.hasOwn(d, 'dr')) actor.system.defense.dr = cleanText(d.dr, '');
      if (Object.hasOwn(d, 'sr')) actor.system.defense.sr = nonNegInt(d.sr, 0);
      if (d.resistances && typeof d.resistances === 'object') {
        actor.system.defense.resistances = normalizeResistances({ ...actor.system.defense.resistances, ...d.resistances });
      }
    }
    if (patch.combat && typeof patch.combat === 'object') {
      const c = patch.combat;
      for (const key of ['bab', 'miscInitiative', 'miscAttack', 'miscCmb', 'miscCmd']) {
        if (Object.hasOwn(c, key)) actor.system.combat[key] = intOr(c[key], actor.system.combat[key]);
      }
      if (Object.hasOwn(c, 'speedFeet')) {
        actor.system.combat.speedFeet = nonNegInt(c.speedFeet, actor.system.combat.speedFeet);
        actor.system.combat.speedMeters = feetToMeters(actor.system.combat.speedFeet);
      }
      if (Object.hasOwn(c, 'reachFeet')) {
        actor.system.combat.reachFeet = nonNegInt(c.reachFeet, actor.system.combat.reachFeet);
      }
    }
    if (patch.saves && typeof patch.saves === 'object') {
      const s = patch.saves;
      if (Object.hasOwn(s, 'baseFort') || Object.hasOwn(s, 'fort')) actor.system.saves.baseFort = intOr(s.baseFort ?? s.fort, actor.system.saves.baseFort);
      if (Object.hasOwn(s, 'baseRef') || Object.hasOwn(s, 'ref')) actor.system.saves.baseRef = intOr(s.baseRef ?? s.ref, actor.system.saves.baseRef);
      if (Object.hasOwn(s, 'baseWill') || Object.hasOwn(s, 'will')) actor.system.saves.baseWill = intOr(s.baseWill ?? s.will, actor.system.saves.baseWill);
      if (Object.hasOwn(s, 'miscFort')) actor.system.saves.miscFort = intOr(s.miscFort, actor.system.saves.miscFort);
      if (Object.hasOwn(s, 'miscRef')) actor.system.saves.miscRef = intOr(s.miscRef, actor.system.saves.miscRef);
      if (Object.hasOwn(s, 'miscWill')) actor.system.saves.miscWill = intOr(s.miscWill, actor.system.saves.miscWill);
    }
    if (patch.spellcasting && typeof patch.spellcasting === 'object') {
      const sp = patch.spellcasting;
      if (actor.system.spellcasting.migrationRequired || actor.system.spellcasting.sources?.length > 1) {
        return { changed: false, blocked: 'casting_source_required' };
      }
      if (Object.hasOwn(sp, 'ability')) {
        actor.system.spellcasting.ability = PF1E_ABILITY_IDS.includes(String(sp.ability)) ? String(sp.ability) : null;
      }
      if (Object.hasOwn(sp, 'casterLevel')) {
        actor.system.spellcasting.casterLevel = nonNegInt(sp.casterLevel, 0);
      }
      if (Object.hasOwn(sp, 'concentrationMisc')) {
        actor.system.spellcasting.concentrationMisc = intOr(sp.concentrationMisc, 0);
      }
      if (sp.spellSlots && typeof sp.spellSlots === 'object') {
        const mergedSlots = clone(actor.system.spellcasting.spellSlots);
        for (const [lvl, entry] of Object.entries(sp.spellSlots)) {
          if (!mergedSlots[lvl]) continue;
          const nextMax = typeof entry === 'number' ? nonNegInt(entry, 0) : nonNegInt(entry?.max, mergedSlots[lvl].max);
          mergedSlots[lvl] = { current: Math.min(nextMax, nonNegInt(entry?.current, nextMax)), max: nextMax };
          if (actor.system.runtime.spellSlots[lvl]) {
            actor.system.runtime.spellSlots[lvl].current = Math.min(nextMax, actor.system.runtime.spellSlots[lvl].current);
          }
        }
        actor.system.spellcasting.spellSlots = mergedSlots;
      }
    }
    if (patch.currency && typeof patch.currency === 'object') {
      actor.system.currency = normalizePf1eCurrency({ ...actor.system.currency, ...patch.currency });
    }
    actor.system = normalizePf1eSystem(actor.system);
    return { changed: true, value: derivePf1eActor(actor, context) };
  }
  if (type === 'skill.adjust') {
    const { field, value, before, skillId } = operation;
    const rows = derivePf1eActor(actor,{...context,includeStandardSkills:true}).checks.skills;
    const row = rows.find(s=>s.id===skillId);
    if (!row) return {changed:false,blocked:'invalid_skill_target'};
    if (row[field]!==before) return {changed:false,blocked:'document_field_conflict'};
    if (!skillAdjustment(row,field,value)) return {changed:false,blocked:'invalid_skill_adjustment'};
    let skill=actor.system.skills.find(s=>s.id===row.id);
    if (!skill) {
      // Materialize only the row the user edited. Derived ability swaps and
      // automatic class bonuses must not turn into permanent base values.
      skill={id:row.id,name:row.name,ability:row.baseAbility || row.ability,
        classSkill:false, ranks:row.ranks, misc:row.misc};
      actor.system.skills.push(skill);
    }
    skill[field]=value;
    return {changed:true,value:clone(skill)};
  }
  if (type === 'skill.upsert') {
    const raw = plainObject(operation.skill ?? operation);
    const id = cleanText(raw.id, (context.idFactory || defaultIdFactory)('skill'));
    const next = normalizeSkills([{ ...raw, id }])[0];
    const index = actor.system.skills.findIndex(item => item.id === id);
    if (index<0 && canonicalSkillId(id) && findSkill(actor.system.skills,id)) {
      return {changed:false,blocked:'skill_already_known',message:'角色已登记此技能，请调整原有记录'};
    }
    if (index < 0) actor.system.skills.push(next);
    else actor.system.skills[index] = next;
    return { changed: true, value: clone(next) };
  }
  if (type === 'skill.delete') {
    const id = cleanText(operation.skillId ?? operation.id, '');
    if (!id) return { changed: false, blocked: 'invalid_skill_id' };
    const before = actor.system.skills.length;
    actor.system.skills = actor.system.skills.filter(item => item.id !== id);
    return { changed: actor.system.skills.length !== before };
  }
  if (type === 'class.upsert') {
    const raw = plainObject(operation.classEntry ?? operation.item ?? operation);
    const id = cleanText(raw.id, (context.idFactory || defaultIdFactory)('class'));
    const index = actor.system.classes.findIndex(item => item.id === id);
    const next = normalizePf1eClasses([{ ...actor.system.classes[index], ...raw, id }])[0];
    if (index < 0) actor.system.classes.push(next);
    else actor.system.classes[index] = next;
    return { changed: true, value: clone(next) };
  }
  if (type === 'class.delete') {
    const id = cleanText(operation.classId ?? operation.id, '');
    if (!id) return { changed: false, blocked: 'invalid_class_id' };
    const before = actor.system.classes.length;
    actor.system.classes = actor.system.classes.filter(item => item.id !== id);
    return { changed: actor.system.classes.length !== before };
  }
  if (type === 'ruleCard.upsert' || type === 'ruleCard.delete') return applyRuleCardOperation(actor, operation, context.idFactory || defaultIdFactory);
  if (type === 'feature.upsert') {
    const raw = plainObject(operation.feature ?? operation.item ?? operation);
    const id = cleanText(raw.id, (context.idFactory || defaultIdFactory)('feature'));
    const index = actor.system.features.findIndex(item => item.id === id);
    const old = actor.system.features[index];
    if (old?.invalidRuleCard) return { changed: false, blocked: 'invalid_rule_card' };
    if (old?.ruleCard || raw.ruleCard) {
      if (!old?.ruleCard || !raw.ruleCard) return { changed: false, blocked: 'invalid_rule_card' };
      return applyRuleCardOperation(actor, { cardId: id, card: exportRuleCard(raw) }, defaultIdFactory);
    }
    const next = normalizePf1eFeatures([{ ...old, ...raw, id }])[0];
    if (index < 0) actor.system.features.push(next);
    else actor.system.features[index] = next;
    syncPowers(actor.system);
    return { changed: true, value: clone(next) };
  }
  if (type === 'feature.delete') {
    const id = cleanText(operation.featureId ?? operation.id, '');
    if (!id) return { changed: false, blocked: 'invalid_feature_id' };
    const before = actor.system.features.length;
    actor.system.features = actor.system.features.filter(item => item.id !== id);
    syncPowers(actor.system);
    return { changed: actor.system.features.length !== before };
  }
  if (type === 'item.upsert') {
    const raw = plainObject(operation.item ?? operation);
    const id = cleanText(raw.id, (context.idFactory || defaultIdFactory)('item'));
    const next = normalizePf1eInventory([{ ...raw, id }])[0];
    const index = actor.system.inventory.findIndex(item => item.id === id);
    if (operation.grant === true && index >= 0) {
      const previous = actor.system.inventory[index];
      if (previous.charges || next.charges) return { changed: false, blocked: 'charged_item_already_owned' };
      previous.quantity = Math.min(1_000_000, previous.quantity + next.quantity);
      return { changed: true, value: clone(previous) };
    }
    const blocked = next.equipped && equipmentBlock(actor.system.inventory, next);
    if (blocked) return { changed: false, blocked };
    if (index < 0) actor.system.inventory.push(next);
    else actor.system.inventory[index] = next;
    return { changed: true, value: clone(next) };
  }
  if (type === 'item.delete') {
    const id = cleanText(operation.itemId ?? operation.id, '');
    if (!id) return { changed: false, blocked: 'invalid_item_id' };
    const before = actor.system.inventory.length;
    actor.system.inventory = actor.system.inventory.filter(item => item.id !== id);
    return { changed: actor.system.inventory.length !== before };
  }
  if (type === 'item.toggle-equip') {
    const id = cleanText(operation.itemId ?? operation.id, '');
    const item = actor.system.inventory.find(entry => entry.id === id);
    if (!item) return { changed: false, blocked: 'item_not_found' };
    const nextEquipped = typeof operation.equipped === 'boolean' ? operation.equipped : !item.equipped;
    const blocked = nextEquipped && equipmentBlock(actor.system.inventory, item);
    if (blocked) return { changed: false, blocked };
    item.equipped = nextEquipped;
    return { changed: true, value: clone(item) };
  }
  if (type === 'item.use') {
    const item = actor.system.inventory.find(entry => entry.id === operation.itemId);
    if (!item?.usable) return { changed: false, blocked: 'item_not_usable' };
    if (item.quantity < 1 && !item.unlimited) return { changed: false, blocked: 'insufficient_quantity' };
    const used = applyPf1eActorOperation(actor, { type: 'item.consume', itemId: item.id, amount: 1 }, context);
    if (!used.changed) return used;
    const roll = healingRoll(item, context.rng);
    if (!roll) return used;
    const healed = healthResult(actor, { type: 'health.healing', amount: roll.amount }, context);
    return { ...used, healing: { ...roll, applied: healed.applied } };
  }
  if (type === 'item.consume') {
    const id = cleanText(operation.itemId ?? operation.id, '');
    const item = actor.system.inventory.find(entry => entry.id === id);
    if (!item) return { changed: false, blocked: 'item_not_found' };
    const amount = Math.max(1, nonNegInt(operation.amount, 1));
    // A use is accepted by the runtime, but no inventory cost is charged.
    if (item.unlimited === true) return { changed: true, value: clone(item), consumed: 0, mode: 'unlimited' };
    if (item.charges && item.charges.max > 0) {
      if (item.charges.current < amount) return { changed: false, blocked: 'insufficient_charges', value: clone(item) };
      item.charges.current = Math.max(0, item.charges.current - amount);
      return { changed: true, value: clone(item), consumed: amount, mode: 'charges' };
    }
    if (item.quantity < amount) return { changed: false, blocked: 'insufficient_quantity', value: clone(item) };
    item.quantity -= amount;
    if (item.quantity <= 0) {
      item.quantity = 0;
      if (item.category !== 'ammo') item.equipped = false;
    }
    return { changed: true, value: clone(item), consumed: amount, mode: 'quantity' };
  }
  if (type === 'currency.patch') {
    const patch = plainObject(operation.currency ?? operation.patch ?? operation);
    actor.system.currency = normalizePf1eCurrency({ ...actor.system.currency, ...patch });
    return { changed: true, value: clone(actor.system.currency) };
  }
  if (type === 'progression.awardXp') {
    const prev = plainObject(actor.system.progression);
    const track = cleanText(operation.track, Object.prototype.hasOwnProperty.call(PF1E_XP_TRACKS, String(prev.track)) ? String(prev.track) : 'medium');
    if (!Object.prototype.hasOwnProperty.call(PF1E_XP_TRACKS, track)) {
      return { changed: false, blocked: 'invalid_track' };
    }
    const mode = cleanText(operation.mode, operation.milestoneLevels !== undefined ? 'milestone' : 'xp');
    const amount = intOr(operation.amount, 0);
    const nextProg = {
      xp: nonNegInt(prev.xp, 0),
      track,
      ...(nonNegInt(prev.milestoneLevels, 0) > 0 ? { milestoneLevels: nonNegInt(prev.milestoneLevels, 0) } : {}),
      levelHistory: Array.isArray(prev.levelHistory) ? clone(prev.levelHistory.slice(-40)) : [],
    };
    let changed = track !== (prev.track || 'medium');
    if (mode === 'milestone' || track === 'milestone') {
      const addLevels = nonNegInt(operation.milestoneLevels, amount > 0 ? amount : 1);
      if (addLevels > 0) {
        nextProg.milestoneLevels = nonNegInt(nextProg.milestoneLevels, 0) + addLevels;
        changed = true;
      }
    } else if (amount !== 0) {
      nextProg.xp = Math.max(0, nextProg.xp + amount);
      changed = true;
    }
    actor.system.progression = nextProg;
    return { changed, value: resolvePf1eXpStatus(actor) };
  }
  if (type === 'progression.applyLevelUp') {
    const result = applyPf1eLevelUp(actor, plainObject(operation.plan ?? operation), plainObject(operation.context ?? context));
    if (!result.ok) {
      return { changed: false, blocked: result.blocked || 'level_up_invalid', errors: result.errors };
    }
    actor.system = syncPowers(clone(result.actor.system));
    return { changed: true, value: { audit: result.audit, preview: result.preview, status: resolvePf1eXpStatus(actor) } };
  }
  if (type === 'progression.revertLastLevelUp') {
    const result = revertPf1eLastLevelUp(actor, { mythic: operation.mythic === true });
    if (!result.ok) {
      return { changed: false, blocked: result.blocked || 'revert_failed', errors: result.errors };
    }
    actor.system = syncPowers(clone(result.actor.system));
    return { changed: true, value: { reverted: result.reverted, status: resolvePf1eXpStatus(actor) } };
  }
  return { changed: false, blocked: 'unknown_actor_operation' };
}

export function describePf1eActor(actor, context = {}) {
  const derived = derivePf1eActor(actor, context);
  const idInfo = derived?.identity || {};
  const labelParts = [
    idInfo.subtitle || [idInfo.race, idInfo.className].filter(Boolean).join(''),
    idInfo.level > 0 ? `${idInfo.level}级` : (idInfo.cr ? `CR ${idInfo.cr}` : ''),
    derived?.sizeLabel && derived.size !== 'medium' ? derived.sizeLabel : '',
  ].filter(Boolean);
  return {
    name: cleanText(actor?.name, '未命名角色'),
    avatarDataUrl: actor?.img || null,
    color: cleanText(actor?.prototypeToken?.color || actor?.system?.tokenAppearance?.color, '#2b6cb0'),
    variantLabel: labelParts.join(' · ') || 'PF1e',
  };
}

export function describePf1eActorSheet(actor, context = {}) {
  const derived = derivePf1eActor(actor, context);
  const def = derived.defense;
  const cmb = derived.combat;
  const resistancesText = Object.entries(def.resistances)
    .filter(([, value]) => value > 0)
    .map(([key, value]) => `${RESISTANCE_LABELS[key] || key} ${value}`)
    .join(' · ');

  const resourceItems = derived.resources.map(res => ({
    id: res.id,
    label: res.name,
    current: res.current,
    max: res.max,
    custom: res.custom,
    currentOperation: { type: 'resource.set-current', resourceId: res.id },
    maxOperation: { type: 'resource.set-max', resourceId: res.id },
    decrementOperation: { type: 'resource.step', resourceId: res.id, amount: -1 },
    deleteOperation: res.custom ? { type: 'resource.remove-custom', resourceId: res.id } : null,
    explanation: res.calculations?.max?.summary || '',
  }));

  const abilityItems = PF1E_ABILITIES.map(item => {
    const ab = derived.abilities[item.id];
    return {
      id: item.id,
      label: `${item.label} (${item.short})`,
      value: `${ab.score} (${signed(ab.mod)})`,
      base: ab.base,
      detail: ab.calculation.summary,
      adjustment: ab.adjustment,
      operation: { type: 'attribute.set-adjustment', attributeId: item.id },
      roll: buildPf1eRollSpec(ab.checkMod ?? ab.mod, `${item.label}检定`, 'ability'),
    };
  });

  const activeSpellSlots = derived.spellcasting.spellSlots.filter(slot => slot.max > 0 || derived.spellcasting.casterLevel > 0);
  const quickRolls = [
    { label: `先攻 ${signed(cmb.initiative)}`, roll: buildPf1eRollSpec(cmb.initiative, '先攻检定', 'initiative') },
    { label: `CMB ${signed(cmb.cmb)}`, roll: buildPf1eRollSpec(cmb.cmb, 'CMB 战技检定', 'cmb') },
    { label: `强韧 ${signed(derived.saves.fort)}`, roll: buildPf1eRollSpec(derived.saves.fort, '强韧豁免', 'save') },
    { label: `反射 ${signed(derived.saves.ref)}`, roll: buildPf1eRollSpec(derived.saves.ref, '反射豁免', 'save') },
    { label: `意志 ${signed(derived.saves.will)}`, roll: buildPf1eRollSpec(derived.saves.will, '意志豁免', 'save') },
  ];

  return {
    actorId: String(actor?.id || ''),
    avatarDataUrl: actor?.img || null,
    color: cleanText(actor?.prototypeToken?.color || actor?.system?.tokenAppearance?.color, '#2b6cb0'),
    headerActions: [{
      id: 'short-rest',
      label: '短休',
      confirm: '短休一小时？按角色等级恢复非致命伤害，生命、法术位与资源保持不变。',
      operation: { type: 'rest.short' },
    }, {
      id: 'long-rest',
      label: '长休恢复',
      confirm: '执行长休恢复？将补满 HP、清零非致命伤害，并重置全部 0–9 环法术位与职业资源。',
      operation: { type: 'rest.long' },
    }],
    summary: {
      type: String(actor?.type || 'other'),
      subtitle: [
        derived.identity.race,
        derived.identity.className,
        derived.identity.level > 0 ? `${derived.identity.level}级` : (derived.identity.cr ? `CR ${derived.identity.cr}` : ''),
      ].filter(Boolean).join(' · '),
      tags: [
        `AC ${def.ac}`,
        `HP ${derived.health.current}/${derived.health.max}`,
        `速度 ${cmb.speedFeet}ft (${cmb.speedMeters}m)`,
      ],
    },
    variants: [],
    currentVariantId: null,
    tabs: [
      {
        id: 'overview',
        label: '概览',
        sections: [
          {
            id: 'combat-snapshot',
            type: 'table',
            title: '核心数值',
            quickRolls,
            columns: ['项目', '数值', '说明'],
            rows: [
              ['总 AC / 接触 / 措手不及', `${def.ac} / ${def.touchAc} / ${def.flatFootedAc}`, def.calculations.ac.summary],
              ['先攻 / 速度', {
                value: `${signed(cmb.initiative)} / ${cmb.speedFeet} ft (${cmb.speedMeters} m)`,
                rolls: [{ label: `先攻 ${signed(cmb.initiative)}`, roll: buildPf1eRollSpec(cmb.initiative, '先攻检定', 'initiative') }],
              }, `体型：${derived.sizeLabel} · 触及 ${cmb.reachFeet} ft`],
              ['BAB / CMB / CMD', {
                value: `${signed(cmb.bab)} / ${signed(cmb.cmb)} / ${cmb.cmd}`,
                rolls: [{ label: `CMB ${signed(cmb.cmb)}`, roll: buildPf1eRollSpec(cmb.cmb, 'CMB 战技检定', 'cmb') }],
              }, `近战 ${signed(cmb.meleeAttack)} · 远程 ${signed(cmb.rangedAttack)}`],
              ['强韧 / 反射 / 意志', {
                value: `${signed(derived.saves.fort)} / ${signed(derived.saves.ref)} / ${signed(derived.saves.will)}`,
                rolls: [
                  { label: `强韧 ${signed(derived.saves.fort)}`, roll: buildPf1eRollSpec(derived.saves.fort, '强韧豁免', 'save') },
                  { label: `反射 ${signed(derived.saves.ref)}`, roll: buildPf1eRollSpec(derived.saves.ref, '反射豁免', 'save') },
                  { label: `意志 ${signed(derived.saves.will)}`, roll: buildPf1eRollSpec(derived.saves.will, '意志豁免', 'save') },
                ],
              }, '含属性修正与抗力/闪避/减值'],
              ['DR / 法术抗力 / 能量抗力', `${def.dr || '无'} / SR ${def.sr}`, resistancesText || '无能量抗力'],
            ],
          },
          {
            id: 'resources',
            type: 'resources',
            title: '职业资源池',
            items: resourceItems,
            actions: [{
              label: '+ 添加资源池（狂暴/气池/引导等）',
              prompts: [
                { key: 'name', label: '资源名称：', defaultValue: '引导能量' },
                { key: 'max', label: '每日上限：', defaultValue: '3', number: true },
                { key: 'current', label: '当前剩余：', defaultFrom: 'max', number: true },
              ],
              operation: { type: 'resource.add-custom' },
            }],
            help: '用于跟踪狂暴轮数、气池、引导能量次数或奥术联结等 PF1e 职业资源。',
          },
          {
            id: 'pf1e-senses',
            type: 'detection',
            title: 'PF1e 视野与感官（单位 ft）',
            unit: 'ft',
            hideBase: true,
            ranges: [
              { id: 'normalVisionFeet', label: '正常视距', value: derived.system.senses.normalVisionFeet, base: derived.system.senses.normalVisionFeet, note: `${feetToMeters(derived.system.senses.normalVisionFeet)} m`, operation: { type: 'senses.set', field: 'normalVisionFeet' } },
              { id: 'darkvisionFeet', label: '黑暗视觉', value: derived.system.senses.darkvisionFeet, base: derived.system.senses.darkvisionFeet, note: `${feetToMeters(derived.system.senses.darkvisionFeet)} m`, operation: { type: 'senses.set', field: 'darkvisionFeet' } },
              { id: 'blindsenseFeet', label: '盲感', value: derived.system.senses.blindsenseFeet, base: derived.system.senses.blindsenseFeet, note: `${feetToMeters(derived.system.senses.blindsenseFeet)} m`, operation: { type: 'senses.set', field: 'blindsenseFeet' } },
              { id: 'blindsightFeet', label: '盲视', value: derived.system.senses.blindsightFeet, base: derived.system.senses.blindsightFeet, note: `${feetToMeters(derived.system.senses.blindsightFeet)} m`, operation: { type: 'senses.set', field: 'blindsightFeet' } },
              { id: 'tremorsenseFeet', label: '震颤感知', value: derived.system.senses.tremorsenseFeet, base: derived.system.senses.tremorsenseFeet, note: `${feetToMeters(derived.system.senses.tremorsenseFeet)} m`, operation: { type: 'senses.set', field: 'tremorsenseFeet' } },
            ],
            senses: [
              { id: 'lowLightVision', label: '昏暗视觉（昏暗光照视距 ×2）', value: derived.system.senses.lowLightVision, base: derived.system.senses.lowLightVision, operation: { type: 'senses.set', field: 'lowLightVision' } },
            ],
            help: `当前光照有效视距：${derived.detection.effectiveVisionFeet} ft（${derived.detection.preciseRangeMeters} m）· 最大感知 ${derived.detection.effectiveRangeFeet} ft（${derived.detection.vagueRangeMeters} m）。换算比例 5 ft = 1.5 m。`,
          },
          ...(derived.system.notes ? [{
            id: 'notes',
            type: 'text',
            title: '特性与备注',
            blocks: [derived.system.notes],
          }] : []),
        ],
      },
      {
        id: 'attributes',
        label: '六维',
        sections: [{
          id: 'abilities',
          type: 'stats',
          title: '六维属性与调整值',
          items: abilityItems,
          help: '调整值自动按 floor((属性值 - 10) / 2) 派生；同类加值严格按 PF1e 规则取最高正值不叠加。',
        }],
      },
      {
        id: 'combat',
        label: '战斗',
        sections: [
          {
            id: 'ac-breakdown',
            type: 'table',
            title: '防御与 AC 拆分（同类不叠加）',
            columns: ['防御项', '数值', '计算明细'],
            rows: [
              ['总 AC', def.ac, def.calculations.ac.summary],
              ['接触 AC', def.touchAc, def.calculations.touchAc.summary],
              ['措手不及 AC', def.flatFootedAc, def.calculations.flatFootedAc.summary],
              ['近战 AC / 远程 AC', `${def.meleeAc} / ${def.rangedAc}`, def.loseDexToAc ? '当前失去敏捷 AC 加值' : '含倒地等姿势修正'],
            ],
          },
          {
            id: 'offense-saves',
            type: 'table',
            title: '攻击、战技与三豁免',
            columns: ['项目', '数值', '计算明细'],
            rows: [
              ['近战攻击', { value: signed(cmb.meleeAttack), roll: buildPf1eRollSpec(cmb.meleeAttack, '近战攻击', 'attack') }, cmb.calculations.meleeAttack.summary],
              ['远程攻击', { value: signed(cmb.rangedAttack), roll: buildPf1eRollSpec(cmb.rangedAttack, '远程攻击', 'attack') }, cmb.calculations.rangedAttack.summary],
              ['CMB（战技加值）', { value: signed(cmb.cmb), roll: buildPf1eRollSpec(cmb.cmb, 'CMB 战技检定', 'cmb') }, cmb.calculations.cmb.summary],
              ['CMD（战技防御）', cmb.cmd, cmb.calculations.cmd.summary],
              ['强韧豁免 (Fort)', { value: signed(derived.saves.fort), roll: buildPf1eRollSpec(derived.saves.fort, '强韧豁免', 'save') }, derived.saves.details.fort.calculation.summary],
              ['反射豁免 (Ref)', { value: signed(derived.saves.ref), roll: buildPf1eRollSpec(derived.saves.ref, '反射豁免', 'save') }, derived.saves.details.ref.calculation.summary],
              ['意志豁免 (Will)', { value: signed(derived.saves.will), roll: buildPf1eRollSpec(derived.saves.will, '意志豁免', 'save') }, derived.saves.details.will.calculation.summary],
            ],
          },
        ],
      },
      {
        id: 'spells',
        label: '施法',
        sections: [
          {
            id: 'spell-slots',
            type: 'table',
            title: `每日法术位（CL ${derived.spellcasting.casterLevel}）`,
            columns: ['环阶', 'DC', '当前剩余', '每日上限'],
            rows: activeSpellSlots.map(slot => [
              `${slot.level} 环`,
              slot.dc,
              {
                value: slot.current,
                input: true,
                min: 0,
                operation: { type: 'spellSlot.set-current', level: slot.level },
              },
              {
                value: slot.max,
                input: true,
                min: 0,
                operation: { type: 'spellSlot.set-max', level: slot.level },
              },
            ]),
            emptyMessage: '当前角色未配置施法者等级或每日法术位。',
            help: '0–9 环法术位支持直接编辑；DC 自动按 10 + 施法属性调整值 + 法术环阶计算。',
          },
        ],
      },
      {
        id: 'checks',
        label: '技能',
        sections: [
          {
            id: 'pf1e-skills',
            type: 'table',
            title: '技能表',
            columns: ['技能', '关键属性', '总值', '受训级数', '本职'],
            rows: derived.checks.skills.map(skill => {
              const spec = skillRoll(skill);
              const roll = spec && { ...spec, mode:'high-roll' };
              return [
                { value: skill.name, roll },
                skill.ability.toUpperCase(),
                { value: signed(skill.total), roll },
                skill.ranks,
                skill.classBonus ? signed(skill.classBonus) : '—',
              ];
            }),
            emptyMessage: '尚未录入技能等级。',
          },
        ],
      },
    ],
  };
}

export const PF1E_ACTOR_BASE = Object.freeze({
  itemUseOperation: 'item.use',
  resourceDefinitions: Object.freeze([]),
  createDefault: createDefaultPf1eActor,
  createFromImport: createPf1eActorFromImport,
  migrateLegacy: migratePf1eActor,
  normalizeSystem: normalizePf1eSystem,
  validateSystem: validatePf1eSystem,
  derive: derivePf1eActor,
  attributePaths: pf1eAttributePaths,
  resolveAttribute: resolvePf1eAttribute,
  explainCalculation: explainPf1eCalculation,
  applyRuntimeOperation: applyPf1eActorOperation,
  portrait: Object.freeze({
    describe(actor) {
      return { variantId: null, reference: actor?.img || null };
    },
    update(actor, { reference }) {
      actor.img = reference;
      if (actor.prototypeToken?.texture) actor.prototypeToken.texture.src = reference;
    },
  }),
  instances: Object.freeze({
    createDelta: baseActor => explicitInstanceDelta(baseActor, baseActor),
    normalizeDelta: normalizePf1eInstanceDelta,
    fromResolved: (baseActor, resolvedActor, context = {}) => (
      normalizePf1eInstanceDelta(baseActor, explicitInstanceDelta(baseActor, resolvedActor, context), context)
    ),
    rebaseDelta: (_previousBase, nextBase, delta, context = {}) => (
      normalizePf1eInstanceDelta(nextBase, delta, context)
    ),
    templateFingerprint: pf1eTemplateFingerprint,
  }),
  presentation: Object.freeze({
    describe: describePf1eActor,
    describeSheet: describePf1eActorSheet,
  }),
});
