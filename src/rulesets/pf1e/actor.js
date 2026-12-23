import { castingOperation, derivedCasting, normalizeCasting, restCasting } from './casting.js';
import { feetToMeters } from '../../measurement/units.js';
import { normalizeWeaponSpec } from '../../actor/weapon-ammo.js';
import { featureRule, featModifiers, equipmentModifiers, hasFeat, equipmentBlock, equipmentLimits, skillSources, healingRoll } from './gear.js';
import {
  aggregateTypedBonuses,
  formatBonusCalculationSummary,
  normalizeBonusType,
} from '../../status/bonus-stacking.js';
import { PF1E_HEALTH } from './health.js';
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

const NON_TOUCH_AC_TYPES = new Set(['armor', 'shield', 'naturalArmor']);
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

function normalizeHudPins(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const id = String(item || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 10) break;
  }
  return out;
}

function normalizeResources(raw) {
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
      current: Math.min(max, nonNegInt(item.current, max)),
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
    const ability = PF1E_ABILITY_IDS.includes(String(item.ability)) ? String(item.ability) : 'int';
    return {
      id,
      name: cleanText(item.name || item.label, id),
      ability,
      ranks: nonNegInt(item.ranks, 0),
      classSkill: item.classSkill === true,
      misc: intOr(item.misc, 0),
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

export function canonicalizePf1eAttributePath(path) {
  const raw = cleanText(String(path ?? ''));
  if (!raw) return '';
  if (PF1E_ABILITY_IDS.includes(raw)) return `system.attributes.${raw}`;
  const abilityScoreMatch = /^(?:system\.)?(?:abilities|attributes)\.(str|dex|con|int|wis|cha)(?:\.score)?$/i.exec(raw);
  if (abilityScoreMatch) return `system.attributes.${abilityScoreMatch[1].toLowerCase()}`;
  const abilityModMatch = /^(?:abilities\.)?(str|dex|con|int|wis|cha)\.mod$/i.exec(raw);
  if (abilityModMatch) return `system.abilities.${abilityModMatch[1].toLowerCase()}.mod`;
  const combatShortMatch = /^(meleeAttack|rangedAttack|bab|cmb|cmd|attack|damage|initiative|speedFeet|speed)$/i.exec(raw);
  if (combatShortMatch) {
    const key = {
      meleeattack: 'meleeAttack',
      rangedattack: 'rangedAttack',
      bab: 'bab',
      cmb: 'cmb',
      cmd: 'cmd',
      attack: 'attack',
      damage: 'damage',
      initiative: 'initiative',
      speedfeet: 'speedFeet',
      speed: 'speedFeet',
    }[combatShortMatch[1].toLowerCase()];
    if (key) return `system.combat.${key}`;
  }
  const defenseShortMatch = /^(ac|touchAc|flatFootedAc|meleeAc|rangedAc)$/i.exec(raw);
  if (defenseShortMatch) {
    const key = {
      ac: 'ac',
      touchac: 'touchAc',
      flatfootedac: 'flatFootedAc',
      meleeac: 'meleeAc',
      rangedac: 'rangedAc',
    }[defenseShortMatch[1].toLowerCase()];
    if (key) return `system.defense.${key}`;
  }
  const saveShortMatch = /^(fort|ref|will)$/i.exec(raw);
  if (saveShortMatch) return `system.saves.${saveShortMatch[1].toLowerCase()}`;
  if (raw.startsWith('system.')) return raw;
  if (/^(attributes|abilities|defense|combat|saves|health|spellcasting|resources|checks|skills)\./.test(raw)) {
    return `system.${raw}`;
  }
  return raw;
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
    mode: src.mode === 'set' ? 'set' : 'add',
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

function normalizePf1eFeatures(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item === 'object').map((item, index) => {
    const id = cleanText(item.id, `feature-${index + 1}`);
    const category = PF1E_FEATURE_CATEGORIES.has(String(item.category)) ? String(item.category) : 'feat';
    return {
      id,
      category,
      name: cleanText(item.name, id),
      description: typeof item.description === 'string' ? item.description : '',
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
    const actionId = cleanText(item.actionId, '') || null;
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
    naturalArmorBonus: intOr(rawDefense.naturalArmorBonus, 0),
    deflectionBonus: intOr(rawDefense.deflectionBonus, 0),
    dodgeBonus: intOr(rawDefense.dodgeBonus, 0),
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
      maxOverride,
    };
  }

  const runtimeHealthRaw = rawRuntime.health && typeof rawRuntime.health === 'object' ? rawRuntime.health : null;
  const healthStorageMax = Math.max(
    healthBaseMax,
    nonNegInt(runtimeHealthRaw?.maxOverride, 0),
    intOr(runtimeHealthRaw?.current, 0),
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
    background: cleanText(source.identity?.background, ''),
    size,
    subtitle: cleanText(source.identity?.subtitle, ''),
  };

  const tokenAppearance = {
    color: cleanText(source.tokenAppearance?.color, '#2b6cb0'),
    diameterMeters: Math.max(0.5, finite(source.tokenAppearance?.diameterMeters, PF1E_SIZES[size].diameterMeters)),
  };

  return normalizeCasting({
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
    features: normalizePf1eFeatures(source.features),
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
    ...(Array.isArray(source.hudPins) ? { hudPins: normalizeHudPins(source.hudPins) } : {}),
    notes: typeof source.notes === 'string' ? source.notes : '',
    runtime: {
      ...rawRuntime,
      attributeAdjustments: clone(plainObject(rawRuntime.attributeAdjustments)),
      resources: runtimeResources,
      customResources: normalizeResources(rawRuntime.customResources),
      spellSlots: runtimeSpellSlots(rawRuntime.spellSlots, spellcasting.spellSlots),
      health: PF1E_HEALTH.normalizeRuntime(runtimeHealthRaw, {
        max: healthStorageMax,
        current: healthBaseMax,
      }),
    },
  }, rawSpell);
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
  const diameterMeters = Math.max(0.5, finite(context.diameterMeters, PF1E_SIZES[size].diameterMeters));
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
      showName: true,
    },
    system,
  };
}

export function createPf1eActorFromImport(imported = {}, context = {}) {
  const src = plainObject(imported);
  return createDefaultPf1eActor({
    ...context,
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
    const max = prior.maxOverride ?? res.max;
    system.runtime.resources[res.id] = { current: max, maxOverride: prior.maxOverride ?? null };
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

function passiveModifierSourcesFor(actor, canonicalTarget) {
  const system = actor?.system;
  if (!system || typeof system !== 'object') return [];
  const result = [];

  const pushMod = (sourceId, label, mod, priority) => {
    const modTarget = canonicalizePf1eAttributePath(mod?.target);
    if (modTarget !== canonicalTarget) return;
    const entry = {
      sourceId,
      label,
      priority,
      mode: mod?.mode === 'set' ? 'set' : 'add',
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
      const canonical = featureRule(feat.id)?.id || feat.id;
      if (usedFeatures.has(canonical)) continue;
      usedFeatures.add(canonical);
      const prefix = PF1E_FEATURE_PREFIX[feat.category] || '专长';
      for (const mod of featModifiers(system, feat)) {
        pushMod(
          `feature:${feat.id}:${mod.id}`,
          formatPassiveLabel(prefix, mod.label, feat.name),
          mod,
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
        pushMod(
          `item:${item.id}:${mod.id}`,
          formatPassiveLabel(prefix, mod.label, item.name),
          mod,
          -20,
        );
      }
    }
  }

  return result;
}

function effectSourcesFor(actor, target, context = {}) {
  const effects = Array.isArray(context.effects) ? context.effects : (Array.isArray(actor?.effects) ? actor.effects : []);
  const canonicalTarget = canonicalizePf1eAttributePath(target);
  const statusSources = effects
    .flatMap(effect => (effect?.changes || []).map(change => {
      const entry = {
        sourceId: String(effect.id || effect.definitionId || effect.statusId || ''),
        label: cleanText(effect.label || effect.name || effect.definitionId || effect.statusId, '状态'),
        priority: finite(change?.priority ?? effect?.priority, 0),
        mode: String(change?.mode || 'add'),
        value: change?.mode === 'add'
          ? finite(change?.value) * Math.max(1, Math.floor(finite(effect?.stacks, 1)))
          : finite(change?.value),
        enabled: effect?.enabled !== false,
        target: canonicalizePf1eAttributePath(change?.target),
      };
      const bonusType = normalizeBonusType(change?.bonusType);
      if (bonusType) entry.bonusType = bonusType;
      return entry;
    }))
    .filter(change => change.target === canonicalTarget);
  const passiveSources = passiveModifierSourcesFor(actor, canonicalTarget);
  return [...passiveSources, ...statusSources];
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

export function derivePf1eActor(actor, context = {}) {
  if (!actor) return null;
  const system = normalizePf1eSystem(actor.system);
  const normalizedActor = { ...actor, system };
  const effects = Array.isArray(context.effects) ? context.effects : (Array.isArray(actor.effects) ? actor.effects : []);
  const effectCtx = { ...context, effects };

  const sizeKey = PF1E_SIZES[system.identity.size] ? system.identity.size : 'medium';
  const sizeInfo = PF1E_SIZES[sizeKey];

  // 六维属性与调整值
  const abilities = {};
  for (const def of PF1E_ABILITIES) {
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
    const calculation = aggregateFor(normalizedActor, `system.attributes.${def.id}`, base, initSources, effectCtx, 0);
    abilities[def.id] = {
      id: def.id,
      label: def.label,
      short: def.short,
      base,
      adjustment: adj,
      score: calculation.result,
      value: calculation.result,
      mod: abilityModifier(calculation.result),
      calculation,
    };
  }

  const strMod = abilities.str.mod;
  const dexMod = abilities.dex.mod;
  const conMod = abilities.con.mod;
  const wisMod = abilities.wis.mod;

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
  const healthMaxCalc = aggregateFor(normalizedActor, 'system.health.max', system.health.max, maxInit, effectCtx, 0);
  const normalizedHealth = PF1E_HEALTH.normalizeRuntime(system.runtime.health, {
    max: healthMaxCalc.result,
    current: healthMaxCalc.result,
  });
  const health = {
    ...PF1E_HEALTH.resolve(normalizedHealth, { max: healthMaxCalc.result, conScore: Math.max(1, abilities.con.score) }),
    calculation: healthMaxCalc,
  };

  // AC 派生（严格同类加值不叠加）
  const loseDex = isDexLostToAc(normalizedActor, effectCtx);
  const acEquipmentSources = [];
  if (system.defense.armorBonus !== 0) {
    acEquipmentSources.push({
      sourceId: 'base:armor', label: '护甲', priority: -50, mode: 'add',
      value: system.defense.armorBonus, bonusType: 'armor', enabled: true,
    });
  }
  if (system.defense.shieldBonus !== 0) {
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

  const acEffectSources = effectSourcesFor(normalizedActor, 'system.defense.ac', effectCtx);
  const allAcSources = [...acEquipmentSources, ...acEffectSources];
  const gear = equipmentLimits(normalizedActor);
  const dexWithStatus = loseDex ? Math.min(0, dexMod) : dexMod;
  const effectiveDexForAc = Math.min(dexWithStatus, gear.maxDex);
  const dexAcSource = effectiveDexForAc === 0 ? [] : [{
    sourceId: 'base:dex', label: loseDex ? '敏捷（失敏保留负值）' : '敏捷修正', priority: -43, mode: 'add',
    value: effectiveDexForAc, bonusType: 'untyped', enabled: true,
  }];
  const totalAcInput = [
    ...dexAcSource,
    ...(loseDex ? filterAcBaseSources(allAcSources, { excludeTypes: NON_FLAT_FOOTED_AC_TYPES }) : allAcSources),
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
    [],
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
      ...effectSourcesFor(normalizedActor, `system.saves.${def.id}`, effectCtx),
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
  const skillGlobalPenalty = aggregateFor(normalizedActor, 'system.checks.skills', 0, [], effectCtx).result;
  const skills = system.skills.map(skill => {
    const abMod = abilities[skill.ability]?.mod ?? 0;
    const classBonus = skill.classSkill && skill.ranks > 0 ? 3 : 0;
    const baseTotal = abMod + skill.ranks + classBonus + skill.misc + skillGlobalPenalty;
    const skillCalc = aggregateFor(normalizedActor, `system.skills.${skill.id}`, baseTotal,
      skillSources(normalizedActor, skill, gear.penalty), effectCtx);
    return {
      ...skill,
      abilityMod: abMod,
      classBonus,
      statusPenalty: skillGlobalPenalty,
      total: skillCalc.result,
      calculation: skillCalc,
    };
  });

  // PF1e 真实视野与特殊感官（单位 ft，按 5 ft = 1.5 m 换算为底层米数）
  const lighting = context.lighting || context.scene?.settings?.lighting || 'normal';
  const detection = resolvePf1eVision(system.senses, lighting);

  const speedFeetCalc = aggregateFor(normalizedActor, 'system.combat.speedFeet', system.combat.speedFeet, [], effectCtx, 0);
  const speedFeet = speedFeetCalc.result;
  const speedMeters = feetToMeters(speedFeet);
  const encumbrance = computePf1eEncumbrance(abilities.str.score, system.inventory);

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
      flatFootedAc: flatFootedAcCalc.result,
      meleeAc: meleeAcCalc.result,
      rangedAc: rangedAcCalc.result,
      loseDexToAc: loseDex,
      dr: system.defense.dr,
      sr: system.defense.sr,
      resistances: clone(system.defense.resistances),
      calculations: {
        ac: acCalc,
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
      flatFootedAc: flatFootedAcCalc.result,
      meleeAc: meleeAcCalc.result,
      rangedAc: rangedAcCalc.result,
      cmb: cmbCalc.result,
      cmd: cmdCalc.result,
      speedFeet,
      speedMeters,
      reachFeet: system.combat.reachFeet,
      reachMeters: feetToMeters(system.combat.reachFeet),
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
      casterLevel: system.spellcasting.casterLevel,
      ability: system.spellcasting.ability,
      abilityMod: spellAbilityMod,
      concentration: system.spellcasting.casterLevel + spellAbilityMod + system.spellcasting.concentrationMisc,
      spellSlots,
      dc: spellDc,
      ...derivedCasting(system, abilities),
    },
    resources,
    classes: clone(system.classes),
    features: clone(system.features),
    inventory: clone(system.inventory),
    currency: clone(system.currency),
    encumbrance,
    movement: {
      walk: system.combat.movementCapabilities.walk,
      swim: system.combat.movementCapabilities.swim,
      waterWalk: system.combat.movementCapabilities.waterWalk,
      fly: system.combat.movementCapabilities.fly,
      swimCostMultiplier: system.combat.movementCapabilities.swimCostMultiplier,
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
  const derived = derivePf1eActor(actor);
  if (!derived) return [];
  return [
    { path: 'system.health.max', label: '生命上限 (HP)', kind: 'number' },
    ...PF1E_ABILITIES.map(def => ({ path: `system.attributes.${def.id}`, label: def.label, kind: 'number' })),
    { path: 'system.defense.ac', label: '总 AC', kind: 'number' },
    { path: 'system.defense.touchAc', label: '接触 AC', kind: 'number' },
    { path: 'system.defense.flatFootedAc', label: '措手不及 AC', kind: 'number' },
    { path: 'system.combat.meleeAttack', label: '近战攻击加值', kind: 'number' },
    { path: 'system.combat.rangedAttack', label: '远程攻击加值', kind: 'number' },
    { path: 'system.combat.cmb', label: 'CMB', kind: 'number' },
    { path: 'system.combat.cmd', label: 'CMD', kind: 'number' },
    { path: 'system.combat.initiative', label: '先攻', kind: 'number' },
    { path: 'system.saves.fort', label: '强韧豁免', kind: 'number' },
    { path: 'system.saves.ref', label: '反射豁免', kind: 'number' },
    { path: 'system.saves.will', label: '意志豁免', kind: 'number' },
    ...derived.resources.flatMap(res => [
      { path: `system.resources.${res.id}.current`, label: `${res.name} · 当前`, kind: 'number' },
      { path: `system.resources.${res.id}.max`, label: `${res.name} · 最大`, kind: 'number' },
    ]),
  ];
}

export function resolvePf1eAttribute(actor, path, context = {}) {
  const value = canonicalizePf1eAttributePath(path);
  const derived = derivePf1eActor(actor, context);
  if (!derived) return null;

  if (value === 'system.health.current') return derived.health.current;
  if (value === 'system.health.max') return derived.health.max;
  if (value === 'system.health.temp') return derived.health.temp;
  if (value === 'system.health.nonlethal') return derived.health.nonlethal;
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
  if (Array.isArray(resolvedActor?.system?.actions) && JSON.stringify(resolvedActor.system.actions) !== JSON.stringify(baseSystem.actions)) {
    diffFields.actions = clone(resolvedActor.system.actions);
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
  merged.id = baseActor.id;
  merged.system = normalizePf1eSystem(merged.system);
  const derived = derivePf1eActor(merged, { effects: merged.effects });
  merged.system.runtime.health = PF1E_HEALTH.normalizeRuntime(merged.system.runtime.health, {
    max: derived.health.max,
    current: derived.health.max,
  });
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
  const runtime = PF1E_HEALTH.normalizeRuntime(actor.system.runtime.health, { max, current: max });

  if (operation.type === 'health.set-mode') {
    return { changed: false, blocked: 'single_mode', before, value: before };
  }
  if (operation.type === 'health.runtime') {
    const result = PF1E_HEALTH.applyRuntimeOperation(runtime, operation.operation, { max, conScore });
    if (!result.changed) return { changed: false, blocked: result.blocked || 'unsupported', before, value: result.state };
    actor.system.runtime.health = result.runtime;
    return { changed: true, before, value: derivePf1eActor(actor, context).health };
  }
  const method = operation.type === 'health.damage' ? 'applyDamage' : 'applyHealing';
  const result = PF1E_HEALTH[method]({ runtime, max, amount: operation.amount, type: operation.damageType, conScore });
  actor.system.runtime.health = result.runtime;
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
    if (custom) {
      if (type === 'resource.set-current') custom.current = nonNegInt(operation.value, custom.current);
      else if (type === 'resource.step') custom.current = Math.max(0, custom.current + intOr(operation.amount, 0));
      else custom.max = nonNegInt(operation.value, custom.max);
      return { changed: true, value: type === 'resource.set-max' ? custom.max : custom.current };
    }
    actor.system.runtime.resources[resourceId] ||= { current: builtIn.max, maxOverride: null };
    const rt = actor.system.runtime.resources[resourceId];
    if (type === 'resource.set-current') rt.current = nonNegInt(operation.value, rt.current);
    else if (type === 'resource.step') rt.current = Math.max(0, rt.current + intOr(operation.amount, 0));
    else rt.maxOverride = operation.value === '' || operation.value == null ? null : nonNegInt(operation.value, builtIn.max);
    return { changed: true, value: type === 'resource.set-max' ? (rt.maxOverride ?? builtIn.max) : rt.current };
  }
  if (type === 'resource.add-custom' || type === 'resource.customUpsert') {
    const raw = operation.resource && typeof operation.resource === 'object' ? operation.resource : operation;
    const resourceId = cleanText(raw.resourceId ?? raw.id, (context.idFactory || defaultIdFactory)('res'));
    const existingIndex = actor.system.runtime.customResources.findIndex(item => item.id === resourceId);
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
    const next = custom.current + delta;
    custom.current = Math.max(0, custom.max > 0 ? Math.min(custom.max, next) : next);
    return { changed: true, value: custom.current };
  }
  if (type === 'resource.remove-custom' || type === 'resource.customRemove') {
    const resourceId = String(operation.resourceId ?? operation.id ?? '');
    const before = actor.system.runtime.customResources.length;
    actor.system.runtime.customResources = actor.system.runtime.customResources.filter(item => item.id !== resourceId);
    return { changed: actor.system.runtime.customResources.length !== before };
  }
  if (type === 'hud.setPins') {
    actor.system.hudPins = normalizeHudPins(operation.pins);
    return { changed: true, value: [...actor.system.hudPins] };
  }
  if (type === 'hud.setMacros') {
    const raw = Array.isArray(operation.macros) ? operation.macros : [];
    actor.system.hudMacros = raw.slice(0, 8).map(m => (m && typeof m === 'object' ? { ...m } : null));
    return { changed: true, value: actor.system.hudMacros };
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
    const maxHp = derived.health.max;
    const prevHp = actor.system.runtime.health.current;
    const prevNonlethal = actor.system.runtime.health.nonlethal;
    let changed = prevHp !== maxHp || prevNonlethal !== 0;
    actor.system.runtime.health = {
      ...actor.system.runtime.health,
      current: maxHp,
      nonlethal: 0,
    };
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
      const effectiveMax = rt.maxOverride ?? builtIn.max;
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
    const idKeys = ['race', 'className', 'level', 'cr', 'size', 'alignment', 'background', 'subtitle'];
    for (const key of idKeys) {
      if (!Object.hasOwn(idPatch, key)) continue;
      if (key === 'level') actor.system.identity.level = nonNegInt(idPatch.level, actor.system.identity.level);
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
  if (type === 'skill.upsert') {
    const raw = plainObject(operation.skill ?? operation);
    const id = cleanText(raw.id, (context.idFactory || defaultIdFactory)('skill'));
    const next = normalizeSkills([{ ...raw, id }])[0];
    const index = actor.system.skills.findIndex(item => item.id === id);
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
  if (type === 'feature.upsert') {
    const raw = plainObject(operation.feature ?? operation.item ?? operation);
    const id = cleanText(raw.id, (context.idFactory || defaultIdFactory)('feature'));
    const next = normalizePf1eFeatures([{ ...raw, id }])[0];
    const index = actor.system.features.findIndex(item => item.id === id);
    if (index < 0) actor.system.features.push(next);
    else actor.system.features[index] = next;
    return { changed: true, value: clone(next) };
  }
  if (type === 'feature.delete') {
    const id = cleanText(operation.featureId ?? operation.id, '');
    if (!id) return { changed: false, blocked: 'invalid_feature_id' };
    const before = actor.system.features.length;
    actor.system.features = actor.system.features.filter(item => item.id !== id);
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
    actor.system = clone(result.actor.system);
    return { changed: true, value: { audit: result.audit, preview: result.preview, status: resolvePf1eXpStatus(actor) } };
  }
  if (type === 'progression.revertLastLevelUp') {
    const result = revertPf1eLastLevelUp(actor, { mythic: operation.mythic === true });
    if (!result.ok) {
      return { changed: false, blocked: result.blocked || 'revert_failed', errors: result.errors };
    }
    actor.system = clone(result.actor.system);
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
      roll: buildPf1eRollSpec(ab.mod, `${item.label}检定`, 'ability'),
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
              const roll = buildPf1eRollSpec(skill.total, `${skill.name}检定`, 'skill');
              return [
                { value: skill.name, roll },
                skill.ability.toUpperCase(),
                { value: signed(skill.total), roll },
                skill.ranks,
                skill.classSkill ? '+3' : '—',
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
