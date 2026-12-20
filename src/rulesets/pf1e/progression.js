import { abilityModifier, derivePf1eActor, normalizePf1eSystem, PF1E_ABILITY_IDS } from './actor.js';
import { MAX_LEVEL_HISTORY } from '../../progression/level-up-engine.js';

const clone = structuredClone;

// Official Pathfinder 1e Character Advancement XP tables (levels 1 to 20).
export const PF1E_XP_TRACKS = Object.freeze({
  fast: Object.freeze([
    0, 1300, 3300, 6000, 10000,
    15000, 23000, 34000, 50000, 71000,
    105000, 145000, 210000, 295000, 425000,
    600000, 850000, 1200000, 1700000, 2400000,
  ]),
  medium: Object.freeze([
    0, 2000, 5000, 9000, 15000,
    23000, 35000, 51000, 75000, 105000,
    155000, 220000, 315000, 445000, 635000,
    890000, 1300000, 1800000, 2550000, 3600000,
  ]),
  slow: Object.freeze([
    0, 3000, 7500, 14000, 23000,
    35000, 53000, 77000, 115000, 160000,
    235000, 330000, 475000, 665000, 955000,
    1350000, 1900000, 2700000, 3850000, 5350000,
  ]),
  milestone: Object.freeze([]),
});

export const PF1E_HIT_DIE_MAX = Object.freeze({
  d6: 6,
  d8: 8,
  d10: 10,
  d12: 12,
});

export const PF1E_HIT_DIE_AVERAGE = Object.freeze({
  d6: 4,
  d8: 5,
  d10: 6,
  d12: 7,
});

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function cleanText(value, fallback = '') {
  const result = typeof value === 'string' ? value.trim() : '';
  return result || fallback;
}

function nonNegInt(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.trunc(num)) : fallback;
}

function intOr(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

function normalizeHitDie(raw) {
  const token = String(raw || 'd8').trim().toLowerCase();
  if (PF1E_HIT_DIE_MAX[token]) return token;
  if (/^(6|8|10|12)$/.test(token)) return `d${token}`;
  return 'd8';
}

export function babAtLevel(progression, level) {
  const lvl = nonNegInt(level, 0);
  if (progression === 'full' || progression === 'high') return lvl;
  if (progression === 'medium' || progression === '3_4' || progression === '3/4') return Math.floor((lvl * 3) / 4);
  return Math.floor(lvl / 2);
}

export function saveAtLevel(progression, level) {
  const lvl = nonNegInt(level, 0);
  if (lvl <= 0) return 0;
  if (progression === 'good' || progression === 'high') return 2 + Math.floor(lvl / 2);
  return Math.floor(lvl / 3);
}

function totalActorLevel(actor) {
  const classes = Array.isArray(actor?.system?.classes) ? actor.system.classes : [];
  const fromClasses = classes.reduce((sum, item) => sum + nonNegInt(item?.level, 0), 0);
  return Math.max(fromClasses, nonNegInt(actor?.system?.identity?.level, 0));
}

function resolveLevelForXp(xp, track) {
  const table = PF1E_XP_TRACKS[track];
  if (!Array.isArray(table) || !table.length) return 1;
  let lvl = 1;
  for (let i = 0; i < table.length; i += 1) {
    if (xp >= table[i]) lvl = i + 1;
  }
  return Math.min(20, lvl);
}

export function resolvePf1eXpStatus(actor) {
  const prog = plainObject(actor?.system?.progression);
  const track = Object.prototype.hasOwnProperty.call(PF1E_XP_TRACKS, String(prog.track))
    ? String(prog.track)
    : 'medium';
  const xp = nonNegInt(prog.xp, 0);
  const currentLevel = totalActorLevel(actor);

  if (track === 'milestone') {
    const milestoneLevels = nonNegInt(prog.milestoneLevels, 0);
    const pendingLevels = milestoneLevels;
    return {
      xp,
      currentLevel,
      targetLevel: Math.min(20, currentLevel + pendingLevels),
      prevLevelXp: 0,
      nextLevelXp: null,
      pendingLevels,
      track,
      canLevelUp: pendingLevels > 0 && currentLevel < 20,
      supported: true,
    };
  }

  const table = PF1E_XP_TRACKS[track];
  const unlockedLevel = resolveLevelForXp(xp, track);
  const pendingLevels = Math.max(0, unlockedLevel - currentLevel);
  const prevLevelXp = table[Math.min(table.length - 1, Math.max(0, currentLevel - 1))] ?? 0;
  const nextLevelXp = currentLevel < 20 ? (table[currentLevel] ?? null) : null;
  return {
    xp,
    currentLevel,
    targetLevel: unlockedLevel,
    prevLevelXp,
    nextLevelXp,
    pendingLevels,
    track,
    canLevelUp: pendingLevels > 0 && currentLevel < 20,
    supported: true,
  };
}

function findClassDef(plan, context = {}) {
  if (plainObject(plan.classDef).id || plainObject(plan.classDef).name) {
    return plan.classDef;
  }
  const targetId = cleanText(plan.classId);
  const catalog = Array.isArray(context.classes) ? context.classes : [];
  return catalog.find(item => String(item?.id) === targetId || String(item?.name) === targetId) || null;
}

function findArchetypeDef(plan, context = {}) {
  if (plainObject(plan.archetypeDef).id || plainObject(plan.archetypeDef).name) {
    return plan.archetypeDef;
  }
  const targetId = cleanText(plan.archetypeId);
  if (!targetId) return null;
  const catalog = Array.isArray(context.archetypes) ? context.archetypes : [];
  return catalog.find(item => String(item?.id) === targetId || String(item?.name) === targetId) || null;
}

function resolveFeaturesForLevel(classDef, archetypeDef, classLevel) {
  const autoFeatures = [];
  const choices = [];
  const replacedIds = new Set();

  if (archetypeDef) {
    for (const rep of Array.isArray(archetypeDef.replaces) ? archetypeDef.replaces : []) {
      const repLevel = rep?.level === undefined || rep?.level === null ? null : nonNegInt(rep.level, 0);
      if (repLevel === null || repLevel === classLevel) {
        const ref = typeof rep === 'string' ? rep : cleanText(rep?.id || rep?.featureId || rep?.name);
        if (ref) replacedIds.add(ref);
      }
    }
  }

  for (const feat of Array.isArray(classDef?.classFeatures) ? classDef.classFeatures : []) {
    if (nonNegInt(feat?.level, 0) !== classLevel) continue;
    const featId = cleanText(feat?.id || feat?.name);
    if (replacedIds.has(featId) || replacedIds.has(cleanText(feat?.name))) continue;
    if (feat?.choiceGroup && nonNegInt(feat.choiceGroup.chooseCount, 0) > 0) {
      choices.push({
        id: featId,
        name: cleanText(feat.name, featId),
        chooseCount: nonNegInt(feat.choiceGroup.chooseCount, 1),
        options: Array.isArray(feat.choiceGroup.options) ? clone(feat.choiceGroup.options) : [],
        kind: cleanText(feat.choiceGroup.kind, 'feature'),
      });
    } else {
      autoFeatures.push({
        id: featId,
        category: 'classFeature',
        name: cleanText(feat.name, featId),
        description: cleanText(feat.description),
        enabled: true,
        modifiers: Array.isArray(feat.modifiers) ? clone(feat.modifiers) : [],
      });
    }
  }

  if (archetypeDef) {
    for (const grant of Array.isArray(archetypeDef.grants) ? archetypeDef.grants : []) {
      if (nonNegInt(grant?.level, 0) !== classLevel) continue;
      const grantId = cleanText(grant?.id || grant?.name);
      if (grant?.choiceGroup && nonNegInt(grant.choiceGroup.chooseCount, 0) > 0) {
        choices.push({
          id: grantId,
          name: cleanText(grant.name, grantId),
          chooseCount: nonNegInt(grant.choiceGroup.chooseCount, 1),
          options: Array.isArray(grant.choiceGroup.options) ? clone(grant.choiceGroup.options) : [],
          kind: cleanText(grant.choiceGroup.kind, 'feature'),
        });
      } else {
        autoFeatures.push({
          id: grantId,
          category: 'classFeature',
          name: cleanText(grant.name, grantId),
          description: cleanText(grant.description),
          enabled: true,
          modifiers: Array.isArray(grant.modifiers) ? clone(grant.modifiers) : [],
        });
      }
    }
  }

  return { autoFeatures, choices, replacedFeatureIds: [...replacedIds] };
}

function spellSlotsAtClassLevel(classDef, classLevel) {
  const table = classDef?.spellSlotsByLevel;
  if (!table || typeof table !== 'object') return {};
  const row = table[String(classLevel)] ?? (Array.isArray(table) ? table[classLevel - 1] : null);
  if (!row || typeof row !== 'object') return {};
  const result = {};
  for (const [lvlKey, count] of Object.entries(row)) {
    const val = nonNegInt(count, 0);
    if (val > 0) result[String(lvlKey)] = val;
  }
  return result;
}

function computeSpellSlotsDelta(classDef, prevClassLevel, nextClassLevel) {
  const before = prevClassLevel > 0 ? spellSlotsAtClassLevel(classDef, prevClassLevel) : {};
  const after = spellSlotsAtClassLevel(classDef, nextClassLevel);
  const delta = {};
  for (let lvl = 0; lvl <= 9; lvl += 1) {
    const key = String(lvl);
    const diff = nonNegInt(after[key], 0) - nonNegInt(before[key], 0);
    if (diff !== 0) delta[key] = diff;
  }
  return delta;
}

function normalizeChoiceList(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map(item => (typeof item === 'string' ? item.trim() : cleanText(item?.id || item?.name))).filter(Boolean);
}

export function previewPf1eLevelUp(actor, plan = {}, context = {}) {
  const errors = [];
  const warnings = [];
  const system = normalizePf1eSystem(actor?.system);
  const beforeDerived = derivePf1eActor({ ...actor, system });
  const classDef = findClassDef(plan, context);

  if (!classDef) {
    return {
      ok: false,
      blocked: 'class_not_found',
      errors: [`未找到职业定义：${cleanText(plan.classId, '(未指定)')}`],
    };
  }

  const classId = cleanText(classDef.id);
  const className = cleanText(classDef.name, classId);
  const existingClass = system.classes.find(item => item.id === classId || item.classPackId === classId);
  const prevClassLevel = existingClass ? nonNegInt(existingClass.level, 0) : 0;
  const nextClassLevel = prevClassLevel + 1;
  const prevTotalLevel = totalActorLevel({ ...actor, system });
  const nextTotalLevel = prevTotalLevel + 1;

  if (nextTotalLevel > 20) {
    errors.push('PF1e 基础等级上限为 20 级');
  }

  const archetypeId = cleanText(plan.archetypeId) || cleanText(existingClass?.archetypeId) || null;
  let archetypeDef = null;
  if (archetypeId) {
    archetypeDef = findArchetypeDef({ ...plan, archetypeId }, context);
    if (!archetypeDef) {
      errors.push(`未找到变体定义：${archetypeId}`);
    } else if (cleanText(archetypeDef.baseClassId) && cleanText(archetypeDef.baseClassId) !== classId) {
      errors.push(`变体「${archetypeDef.name || archetypeId}」与主职业「${className}」不匹配`);
    } else if (existingClass?.archetypeId && existingClass.archetypeId !== archetypeId) {
      errors.push(`该职业已绑定变体「${existingClass.archetypeName || existingClass.archetypeId}」，无法中途替换`);
    }
  }

  // BAB & Saves delta from class progression
  const babProg = cleanText(classDef.babProgression, 'medium');
  const saveProgs = plainObject(classDef.saveProgressions);
  const fortProg = cleanText(saveProgs.fort, 'poor');
  const refProg = cleanText(saveProgs.ref, 'poor');
  const willProg = cleanText(saveProgs.will, 'poor');

  const babDelta = babAtLevel(babProg, nextClassLevel) - babAtLevel(babProg, prevClassLevel);
  const fortDelta = saveAtLevel(fortProg, nextClassLevel) - saveAtLevel(fortProg, prevClassLevel);
  const refDelta = saveAtLevel(refProg, nextClassLevel) - saveAtLevel(refProg, prevClassLevel);
  const willDelta = saveAtLevel(willProg, nextClassLevel) - saveAtLevel(willProg, prevClassLevel);

  // Hit Die & HP gain
  const hitDie = normalizeHitDie(classDef.hitDie);
  const hitDieMax = PF1E_HIT_DIE_MAX[hitDie];
  const hitDieAvg = PF1E_HIT_DIE_AVERAGE[hitDie];
  const hpMode = cleanText(plan.hpMode, nextTotalLevel === 1 ? 'max' : 'average');
  let rawDieHp = hitDieAvg;
  if (hpMode === 'max') rawDieHp = hitDieMax;
  else if (hpMode === 'average') rawDieHp = hitDieAvg;
  else if (hpMode === 'roll' || hpMode === 'fixed') {
    const rolled = intOr(plan.hpRoll ?? plan.hpDieValue, hitDieAvg);
    rawDieHp = Math.max(1, Math.min(hitDieMax, rolled));
  }

  // Ability bump every 4 total levels
  const abilityBumpAllowed = nextTotalLevel % 4 === 0;
  const abilityBump = cleanText(plan.abilityBump).toLowerCase() || null;
  if (abilityBump && !PF1E_ABILITY_IDS.includes(abilityBump)) {
    errors.push(`无效的属性加点目标：${abilityBump}`);
  }
  if (abilityBump && !abilityBumpAllowed) {
    errors.push(`当前总等级 Lv.${nextTotalLevel} 不允许属性加点（仅 4/8/12/16/20 级触发）`);
  }

  const nextConScore = abilityBump === 'con' ? system.attributes.con + 1 : system.attributes.con;
  const conMod = abilityModifier(nextConScore);
  const favoredBonus = cleanText(plan.favoredBonus, 'hp'); // 'hp' | 'skill' | 'none'
  const favoredHp = favoredBonus === 'hp' ? 1 : 0;
  const favoredSkill = favoredBonus === 'skill' ? 1 : 0;
  const hpGain = Math.max(1, rawDieHp + conMod) + favoredHp;

  // Skill points (int mod uses updated score if int bumped)
  const nextIntScore = abilityBump === 'int' ? system.attributes.int + 1 : system.attributes.int;
  const intMod = abilityModifier(nextIntScore);
  const skillRanksPerLevel = Math.max(1, nonNegInt(classDef.skillRanksPerLevel, 2) + intMod) + favoredSkill;
  const skillAllocations = plainObject(plan.skillAllocations);
  const allocatedSkillRanks = Object.values(skillAllocations).reduce((sum, v) => sum + nonNegInt(v, 0), 0);
  if (allocatedSkillRanks > skillRanksPerLevel) {
    errors.push(`技能点分配超出上限：已分配 ${allocatedSkillRanks}，可用 ${skillRanksPerLevel}`);
  }

  // General feat slot on odd total levels (1, 3, 5, ..., 19)
  const generalFeatSlots = nextTotalLevel % 2 === 1 ? 1 : 0;
  const chosenFeats = normalizeChoiceList(plan.chosenFeats);
  if (chosenFeats.length > generalFeatSlots && !plan.allowExtraFeats) {
    errors.push(`常规专长数量超出上限：最多可选 ${generalFeatSlots} 项，实际传入 ${chosenFeats.length} 项`);
  }

  // Class features & archetype replacements
  const { autoFeatures, choices, replacedFeatureIds } = resolveFeaturesForLevel(classDef, archetypeDef, nextClassLevel);
  const requiredFeatureChoices = choices.reduce((sum, ch) => sum + ch.chooseCount, 0);
  const chosenFeatures = normalizeChoiceList(plan.chosenFeatures);
  if (plan.enforceChoices && requiredFeatureChoices > 0 && chosenFeatures.length < requiredFeatureChoices) {
    errors.push(`还有 ${requiredFeatureChoices - chosenFeatures.length} 项职业特性（N 选 K）尚未选择`);
  }
  if (requiredFeatureChoices > 0 && chosenFeatures.length > requiredFeatureChoices && !plan.allowExtraFeatures) {
    errors.push(`可选职业特性数量超出上限：最多可选 ${requiredFeatureChoices} 项，实际传入 ${chosenFeatures.length} 项`);
  }

  // Spell slots delta
  const spellSlotsDelta = computeSpellSlotsDelta(classDef, prevClassLevel, nextClassLevel);
  const isSpellcaster = Boolean(classDef.spellcasting?.ability || Object.keys(spellSlotsDelta).length);

  if (abilityBumpAllowed && !abilityBump) {
    warnings.push(`Lv.${nextTotalLevel} 可获得 +1 属性点，尚未选择`);
  }
  if (generalFeatSlots > 0 && chosenFeats.length < generalFeatSlots) {
    warnings.push(`Lv.${nextTotalLevel} 可获得 ${generalFeatSlots} 个常规专长位，尚未选择`);
  }

  const before = {
    totalLevel: prevTotalLevel,
    hpMax: beforeDerived.health.max,
    bab: beforeDerived.combat.bab,
    fort: beforeDerived.saves.fort,
    ref: beforeDerived.saves.ref,
    will: beforeDerived.saves.will,
    casterLevel: beforeDerived.spellcasting.casterLevel,
  };
  const after = {
    totalLevel: nextTotalLevel,
    hpMax: beforeDerived.health.max + hpGain,
    bab: beforeDerived.combat.bab + babDelta,
    fort: beforeDerived.saves.fort + fortDelta + (abilityBump === 'con' ? abilityModifier(nextConScore) - beforeDerived.abilities.con.mod : 0),
    ref: beforeDerived.saves.ref + refDelta + (abilityBump === 'dex' ? abilityModifier(system.attributes.dex + 1) - beforeDerived.abilities.dex.mod : 0),
    will: beforeDerived.saves.will + willDelta + (abilityBump === 'wis' ? abilityModifier(system.attributes.wis + 1) - beforeDerived.abilities.wis.mod : 0),
    casterLevel: beforeDerived.spellcasting.casterLevel + (isSpellcaster ? 1 : 0),
  };

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    classId,
    className,
    icon: cleanText(classDef.icon, 'sem:class.martial'),
    isMulticlass: prevClassLevel === 0 && prevTotalLevel > 0,
    prevClassLevel,
    nextClassLevel,
    archetypeId,
    archetypeName: cleanText(archetypeDef?.name) || null,
    hitDie,
    hpMode,
    rawDieHp,
    conMod,
    favoredBonus,
    hpGain,
    abilityBumpAllowed,
    abilityBump,
    skillRanksPerLevel,
    allocatedSkillRanks,
    skillAllocations,
    generalFeatSlots,
    chosenFeats,
    autoFeatures,
    choices,
    requiredFeatureChoices,
    chosenFeatures,
    replacedFeatureIds,
    spellSlotsDelta,
    spellcastingAbility: cleanText(classDef.spellcasting?.ability) || null,
    delta: {
      bab: babDelta,
      fort: fortDelta,
      ref: refDelta,
      will: willDelta,
      hp: hpGain,
      casterLevel: isSpellcaster ? 1 : 0,
    },
    before,
    after,
  };
}

export function applyPf1eLevelUp(actor, plan = {}, context = {}) {
  const preview = previewPf1eLevelUp(actor, plan, context);
  if (!preview.ok) {
    return {
      ok: false,
      changed: false,
      blocked: preview.blocked || 'level_up_invalid',
      errors: preview.errors,
      preview,
    };
  }

  const nextActor = clone(actor);
  const sys = normalizePf1eSystem(nextActor.system);
  const addedFeatureIds = [];
  const addedSkillIds = [];
  let addedClass = false;
  const prevSpellAbility = sys.spellcasting.ability;
  const prevCasterLevel = sys.spellcasting.casterLevel;

  // 1. Update or append class entry
  const existingIdx = sys.classes.findIndex(item => item.id === preview.classId || item.classPackId === preview.classId);
  if (existingIdx >= 0) {
    const cls = sys.classes[existingIdx];
    cls.level = preview.nextClassLevel;
    cls.babBonus += preview.delta.bab;
    cls.fortBonus += preview.delta.fort;
    cls.refBonus += preview.delta.ref;
    cls.willBonus += preview.delta.will;
    cls.classPackId = preview.classId;
    if (preview.archetypeId) {
      cls.archetypeId = preview.archetypeId;
      cls.archetypeName = preview.archetypeName || preview.archetypeId;
    }
    if (!cls.icon && preview.icon) cls.icon = preview.icon;
  } else {
    addedClass = true;
    sys.classes.push({
      id: preview.classId,
      classPackId: preview.classId,
      name: preview.className,
      level: 1,
      hitDie: preview.hitDie,
      babBonus: preview.delta.bab,
      fortBonus: preview.delta.fort,
      refBonus: preview.delta.ref,
      willBonus: preview.delta.will,
      icon: preview.icon,
      ...(preview.archetypeId ? { archetypeId: preview.archetypeId, archetypeName: preview.archetypeName || preview.archetypeId } : {}),
      notes: '',
      modifiers: [],
    });
  }

  // 2. Identity & core combat/saves/hp
  sys.identity.level = preview.after.totalLevel;
  sys.identity.className = sys.classes.map(c => c.name).join(' / ');
  sys.health.max = Math.max(1, sys.health.max + preview.hpGain);
  sys.runtime.health.current = Math.min(sys.health.max, sys.runtime.health.current + preview.hpGain);
  sys.combat.bab += preview.delta.bab;
  sys.saves.baseFort += preview.delta.fort;
  sys.saves.baseRef += preview.delta.ref;
  sys.saves.baseWill += preview.delta.will;

  // 3. Ability bump
  if (preview.abilityBump && PF1E_ABILITY_IDS.includes(preview.abilityBump)) {
    sys.attributes[preview.abilityBump] += 1;
  }

  // 4. Skill allocations
  const skillRanksDelta = {};
  for (const [skillId, rawDelta] of Object.entries(preview.skillAllocations)) {
    const delta = nonNegInt(rawDelta, 0);
    if (delta <= 0) continue;
    skillRanksDelta[skillId] = delta;
    const found = sys.skills.find(item => item.id === skillId || item.name === skillId);
    if (found) {
      found.ranks += delta;
    } else {
      sys.skills.push({
        id: skillId,
        name: skillId,
        ability: 'int',
        ranks: delta,
        classSkill: false,
        misc: 0,
      });
      addedSkillIds.push(skillId);
    }
  }

  // 5. Auto features, chosen features & chosen feats
  const pushFeature = (feat) => {
    const fid = cleanText(feat.id, `feat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
    if (sys.features.some(existing => existing.id === fid)) return;
    sys.features.push({
      id: fid,
      category: cleanText(feat.category, 'classFeature'),
      name: cleanText(feat.name, fid),
      description: cleanText(feat.description),
      enabled: true,
      modifiers: Array.isArray(feat.modifiers) ? clone(feat.modifiers) : [],
    });
    addedFeatureIds.push(fid);
  };

  for (const feat of preview.autoFeatures) {
    pushFeature(feat);
  }
  const choiceOptionMap = new Map();
  for (const ch of preview.choices) {
    for (const opt of ch.options || []) {
      const oid = cleanText(opt?.id || opt?.name);
      if (oid) choiceOptionMap.set(oid, opt);
      if (opt?.name) choiceOptionMap.set(cleanText(opt.name), opt);
    }
  }
  for (const ref of preview.chosenFeatures) {
    const opt = choiceOptionMap.get(ref);
    pushFeature({
      id: cleanText(opt?.id, `choice-${ref}`),
      category: 'classFeature',
      name: cleanText(opt?.name, ref),
      description: cleanText(opt?.description),
      modifiers: Array.isArray(opt?.modifiers) ? opt.modifiers : [],
    });
  }
  for (const featRef of preview.chosenFeats) {
    const featCatalog = Array.isArray(context.feats) ? context.feats : [];
    const found = featCatalog.find(item => String(item?.id) === featRef || String(item?.name) === featRef);
    pushFeature({
      id: cleanText(found?.id, `feat-${featRef}`),
      category: 'feat',
      name: cleanText(found?.name, featRef),
      description: cleanText(found?.description),
      modifiers: Array.isArray(found?.modifiers) ? found.modifiers : [],
    });
  }

  // 6. Spell slots & caster level
  if (preview.delta.casterLevel > 0) {
    sys.spellcasting.casterLevel += preview.delta.casterLevel;
    if (!sys.spellcasting.ability && preview.spellcastingAbility && PF1E_ABILITY_IDS.includes(preview.spellcastingAbility)) {
      sys.spellcasting.ability = preview.spellcastingAbility;
    }
  }
  for (const [lvlKey, diff] of Object.entries(preview.spellSlotsDelta)) {
    const slot = sys.spellcasting.spellSlots[lvlKey];
    if (!slot) continue;
    slot.max = Math.max(0, slot.max + diff);
    slot.current = Math.max(0, Math.min(slot.max, slot.current + diff));
    if (sys.runtime.spellSlots[lvlKey]) {
      sys.runtime.spellSlots[lvlKey].current = Math.max(
        0,
        Math.min(slot.max, sys.runtime.spellSlots[lvlKey].current + diff),
      );
    }
  }

  // 7. Audit record in system.progression.levelHistory
  const audit = {
    id: `lvl-${preview.after.totalLevel}-${Date.now().toString(36)}`,
    totalLevel: preview.after.totalLevel,
    classId: preview.classId,
    className: preview.className,
    classLevel: preview.nextClassLevel,
    archetypeId: preview.archetypeId,
    hpGain: preview.hpGain,
    abilityBump: preview.abilityBump,
    chosenFeats: [...preview.chosenFeats],
    chosenFeatures: [...preview.chosenFeatures],
    skillRanksDelta,
    spellSlotsDelta: { ...preview.spellSlotsDelta },
    timestamp: new Date().toISOString(),
    meta: {
      addedClass,
      addedFeatureIds,
      addedSkillIds,
      babDelta: preview.delta.bab,
      fortDelta: preview.delta.fort,
      refDelta: preview.delta.ref,
      willDelta: preview.delta.will,
      casterLevelDelta: preview.delta.casterLevel,
      prevSpellAbility,
      prevCasterLevel,
    },
  };

  const prevProg = plainObject(sys.progression);
  const track = Object.prototype.hasOwnProperty.call(PF1E_XP_TRACKS, String(prevProg.track))
    ? String(prevProg.track)
    : 'medium';
  const prevHistory = Array.isArray(prevProg.levelHistory) ? prevProg.levelHistory : [];
  const nextMilestone = track === 'milestone' ? Math.max(0, nonNegInt(prevProg.milestoneLevels, 0) - 1) : nonNegInt(prevProg.milestoneLevels, 0);
  sys.progression = {
    xp: nonNegInt(prevProg.xp, 0),
    track,
    ...(nextMilestone > 0 ? { milestoneLevels: nextMilestone } : {}),
    levelHistory: [...prevHistory, audit].slice(-MAX_LEVEL_HISTORY),
  };

  nextActor.system = sys;
  return {
    ok: true,
    changed: true,
    actor: nextActor,
    audit,
    preview,
  };
}

export function revertPf1eLastLevelUp(actor) {
  const nextActor = clone(actor);
  const sys = normalizePf1eSystem(nextActor.system);
  const history = Array.isArray(sys.progression?.levelHistory) ? [...sys.progression.levelHistory] : [];
  if (!history.length) {
    return { ok: false, changed: false, blocked: 'no_level_history', errors: ['没有可撤销的升级记录'] };
  }

  const last = history.pop();
  const meta = plainObject(last.meta);

  // Restore class entry
  const clsIdx = sys.classes.findIndex(item => item.id === last.classId || item.classPackId === last.classId);
  if (clsIdx >= 0) {
    const cls = sys.classes[clsIdx];
    if (meta.addedClass || cls.level <= 1) {
      sys.classes.splice(clsIdx, 1);
    } else {
      cls.level = Math.max(1, cls.level - 1);
      cls.babBonus -= intOr(meta.babDelta, 0);
      cls.fortBonus -= intOr(meta.fortDelta, 0);
      cls.refBonus -= intOr(meta.refDelta, 0);
      cls.willBonus -= intOr(meta.willDelta, 0);
    }
  }

  // Restore identity, HP, BAB, saves
  sys.identity.level = Math.max(0, nonNegInt(sys.identity.level, 0) - 1);
  sys.identity.className = sys.classes.map(c => c.name).join(' / ');
  sys.health.max = Math.max(1, sys.health.max - intOr(last.hpGain, 0));
  sys.runtime.health.current = Math.min(sys.health.max, Math.max(0, sys.runtime.health.current - intOr(last.hpGain, 0)));
  sys.combat.bab -= intOr(meta.babDelta, 0);
  sys.saves.baseFort -= intOr(meta.fortDelta, 0);
  sys.saves.baseRef -= intOr(meta.refDelta, 0);
  sys.saves.baseWill -= intOr(meta.willDelta, 0);

  // Restore ability bump
  if (last.abilityBump && PF1E_ABILITY_IDS.includes(last.abilityBump)) {
    sys.attributes[last.abilityBump] = Math.max(0, sys.attributes[last.abilityBump] - 1);
  }

  // Restore skill ranks
  const addedSkillSet = new Set(Array.isArray(meta.addedSkillIds) ? meta.addedSkillIds : []);
  for (const [skillId, delta] of Object.entries(plainObject(last.skillRanksDelta))) {
    const idx = sys.skills.findIndex(item => item.id === skillId || item.name === skillId);
    if (idx < 0) continue;
    sys.skills[idx].ranks = Math.max(0, sys.skills[idx].ranks - nonNegInt(delta, 0));
    if (addedSkillSet.has(skillId) && sys.skills[idx].ranks === 0) {
      sys.skills.splice(idx, 1);
    }
  }

  // Remove features added by this level
  const addedFeatSet = new Set(Array.isArray(meta.addedFeatureIds) ? meta.addedFeatureIds : []);
  if (addedFeatSet.size) {
    sys.features = sys.features.filter(item => !addedFeatSet.has(item.id));
  }

  // Restore spellcasting & spell slots
  const clDelta = intOr(meta.casterLevelDelta, 0);
  if (clDelta > 0) {
    sys.spellcasting.casterLevel = Math.max(0, sys.spellcasting.casterLevel - clDelta);
    if (Object.hasOwn(meta, 'prevSpellAbility')) {
      sys.spellcasting.ability = meta.prevSpellAbility || null;
    }
  }
  for (const [lvlKey, diff] of Object.entries(plainObject(last.spellSlotsDelta))) {
    const slot = sys.spellcasting.spellSlots[lvlKey];
    if (!slot) continue;
    slot.max = Math.max(0, slot.max - intOr(diff, 0));
    slot.current = Math.min(slot.max, slot.current);
    if (sys.runtime.spellSlots[lvlKey]) {
      sys.runtime.spellSlots[lvlKey].current = Math.min(slot.max, sys.runtime.spellSlots[lvlKey].current);
    }
  }

  // Restore milestone pool if milestone track
  const nextMilestone = sys.progression.track === 'milestone'
    ? nonNegInt(sys.progression.milestoneLevels, 0) + 1
    : nonNegInt(sys.progression.milestoneLevels, 0);
  sys.progression = {
    xp: nonNegInt(sys.progression.xp, 0),
    track: sys.progression.track || 'medium',
    ...(nextMilestone > 0 ? { milestoneLevels: nextMilestone } : {}),
    levelHistory: history,
  };

  nextActor.system = sys;
  return {
    ok: true,
    changed: true,
    actor: nextActor,
    reverted: last,
  };
}

export const PF1E_PROGRESSION = Object.freeze({
  tracks: PF1E_XP_TRACKS,
  resolveXpStatus: resolvePf1eXpStatus,
  previewLevelUp: previewPf1eLevelUp,
  applyLevelUp: applyPf1eLevelUp,
  revertLastLevelUp: revertPf1eLastLevelUp,
});
