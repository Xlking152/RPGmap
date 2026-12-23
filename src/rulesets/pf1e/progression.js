import { abilityModifier, derivePf1eActor, normalizePf1eSystem, PF1E_ABILITY_IDS } from './actor.js';
import { MAX_LEVEL_HISTORY } from '../../progression/level-up-engine.js';

import { careerPool, careerSkill, checkCareer, checkChoices, findSkill, grantPool, legacyClass, promoteClassSkills,
  resolveAdvancement, resolveArchetypes, restorePool } from './careers.js';
import { previewMythic, applyMythic, revertMythic } from './mythic.js';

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
  const targetId = cleanText(plan.mythicPathId || plan.classId);
  const catalog = Array.isArray(context.classes) ? context.classes : [];
  return catalog.find(item => String(item?.id) === targetId || String(item?.name) === targetId) || null;
}

function resolveFeaturesForLevel(classDef, archetypes, classLevel) {
  const autoFeatures = [];
  const choices = [];
  const replaced = archetypes.replaces.filter(r=>r?.level==null || Number(r.level)===classLevel);
  const replacedIds = new Set(replaced.map(r=>typeof r==='string'?r:r.id||r.featureId||r.name));
  const base = (classDef.classFeatures||[]).filter(f=>!replacedIds.has(f.id) && !replacedIds.has(f.name));
  for (const feat of [...base,...archetypes.grants]) {
    if (Number(feat.level)!==classLevel) continue;
    const id = cleanText(feat.id || feat.name);
    const name = cleanText(feat.name,id);
    const group = feat.choiceGroup;
    const chooseCount = nonNegInt(group?.chooseCount??feat.chooseCount);
    if (chooseCount>0) {
      const options = [];
      const dynamic = feat.choiceRef ? classDef.optionGroups?.[feat.choiceRef] : [];
      for (const opt of [...(group?.options||[]),...(dynamic||[])]) {
        if (!options.some(item=>item.name===opt.name || item.id===opt.id)) options.push(clone(opt));
      }
      choices.push({id,name,chooseCount,options,kind:group?.kind||feat.choiceRef||'feature',optional:feat.optional===true});
    } else {
      autoFeatures.push({ id,name,category:'classFeature',description:cleanText(feat.description),
        enabled:true,modifiers:Array.isArray(feat.modifiers)?clone(feat.modifiers):[] });
    }
  }
  return {autoFeatures,choices,replacedFeatureIds:[...replacedIds]};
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

// Class-specific level records, used by prestige selection independently of
// aggregate legacy spell slots. Per-day casting uses these same source ids.
function castingRecords(system,def,preview,context) {
  const sources = clone(system.spellcasting.sources||[]);
  const targets = preview.castingSourceIds.length ? preview.castingSourceIds : def.spellcasting?.ability ? [def.id] : [];
  const delta = {}, changes=[];
  for (const id of targets) {
    const index=sources.findIndex(s=>s.id===id);
    const old=sources[index];
    const target=id===def.id?def:context.classes?.find(c=>c.id===(old?.classId||id));
    if (!target?.spellcasting?.ability) continue;
    const rule=target.spellcasting;
    const level=old?.effectiveLevel??(id===def.id ? preview.prevClassLevel : old?.casterLevel||0);
    const next=level+1;
    const slots=target.spellSlotsByLevel?.[next]||{};
    const diff=computeSpellSlotsDelta(target,level,next);
    for (const [key,value] of Object.entries(diff)) delta[key]=(delta[key]||0)+value;
    const source={...old,id,classId:target.id,name:target.name,spellListKey:target.spellListKey||target.name,
      ability:rule.ability,tradition:rule.tradition,type:rule.type,effectiveLevel:next,
      casterLevel:Math.max(0,next+(rule.casterLevelOffset||0)),
      spellSlots:Object.fromEntries(Object.entries(slots).map(([key,max])=>[key,{max,current:Math.min(max,(old?.spellSlots?.[key]?.current??0)+(diff[key]||0))}]))};
    if (index===-1) sources.push(source); else sources[index]=source;
    changes.push({id,name:target.name,before:level,after:next});
  }
  return {sources,delta,changes};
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

  if (classDef.kind==='mythic') return previewMythic(system,classDef,plan);
  const migratedClass = legacyClass(system,context,classDef);
  if (migratedClass) system.classes.push(migratedClass);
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

  checkCareer(classDef,system,nextClassLevel,plan,errors,warnings);
  const archetypes = resolveArchetypes(classDef,existingClass,plan,context.archetypes,errors,warnings);
  const archetypeId = archetypes.ids[0] || null;
  const advancement = resolveAdvancement(classDef,nextClassLevel,system,plan,errors);

  // BAB & Saves delta from class progression
  const babProg = cleanText(classDef.babProgression, 'medium');
  const saveProgs = plainObject(classDef.saveProgressions);
  const fortProg = cleanText(saveProgs.fort, 'poor');
  const refProg = cleanText(saveProgs.ref, 'poor');
  const willProg = cleanText(saveProgs.will, 'poor');

  // Prestige progressions use their own tables, including nonstandard saves.
  const row = level=>classDef.levelTable?.[level-1];
  const gain = (key,fn,style)=>(row(nextClassLevel)?.[key]??fn(style,nextClassLevel)) -
    (row(prevClassLevel)?.[key]??fn(style,prevClassLevel));
  const babDelta = gain('bab',babAtLevel,babProg);
  const fortDelta = gain('fort',saveAtLevel,fortProg);
  const refDelta = gain('ref',saveAtLevel,refProg);
  const willDelta = gain('will',saveAtLevel,willProg);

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
  const canFavor = classDef.kind!=='prestige' && (!system.classes.some(c=>c.favoredClass) || existingClass?.favoredClass);
  const favoredBonus = cleanText(plan.favoredBonus,canFavor?'hp':'none');
  if (!['none','skill','hp'].includes(favoredBonus) || (!canFavor && favoredBonus!=='none')) errors.push('此职业不可获得偏爱职业奖励');
  const favoredHp = favoredBonus === 'hp' ? 1 : 0;
  const favoredSkill = favoredBonus === 'skill' ? 1 : 0;
  const retroactiveHp = prevTotalLevel*(conMod-abilityModifier(system.attributes.con));
  const hpGain = Math.max(1, rawDieHp + conMod) + favoredHp + retroactiveHp;

  // Skill points (int mod uses updated score if int bumped)
  const nextIntScore = abilityBump === 'int' ? system.attributes.int + 1 : system.attributes.int;
  const intMod = abilityModifier(nextIntScore);
  const skillRanksPerLevel = Math.max(1, nonNegInt(classDef.skillRanksPerLevel, 2) + intMod) + favoredSkill +
    prevTotalLevel*(intMod-abilityModifier(system.attributes.int));
  const skillAllocations = plainObject(plan.skillAllocations);
  const allocations = new Set();
  for (const [id,value] of Object.entries(skillAllocations)) {
    const skill = findSkill(system.skills,id);
    const key = skill?.id||careerSkill(id).name;
    if (!id.trim() || !Number.isInteger(value) || value<0 || ['__proto__','prototype','constructor'].includes(id)) errors.push('无效的技能点分配');
    if (allocations.has(key)) errors.push('同一技能只能分配一次');
    allocations.add(key);
    if ((skill?.ranks||0)+value>nextTotalLevel) errors.push('技能等级不能超过人物等级 '+nextTotalLevel);
  }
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
  const { autoFeatures, choices, replacedFeatureIds } = resolveFeaturesForLevel(classDef,archetypes,nextClassLevel);
  const requiredFeatureChoices = choices.reduce((sum,ch)=>sum+(ch.optional?0:ch.chooseCount),0);
  const chosenFeatures = normalizeChoiceList(plan.chosenFeatures);
  checkChoices(choices,chosenFeatures,plan.enforceChoices,errors,plan.allowExtraFeatures);
  const selectedSkills = choices.filter(ch=>ch.kind==='skills').flatMap(ch=>ch.options.filter(o=>ch.selected.includes(o.id)).map(o=>o.name));
  const classSkills = [...new Set([...(existingClass?.classSkills||[]),...(classDef.classSkills||[]),...selectedSkills])];
  const nextScores = {...system.attributes};
  if (abilityBump && PF1E_ABILITY_IDS.includes(abilityBump)) nextScores[abilityBump]++;
  const pool = careerPool(classDef,nextClassLevel,archetypes,nextScores);

  // Spell slots delta
  const records=castingRecords(system,classDef,{castingSourceIds:advancement.selected,prevClassLevel},context);
  const spellSlotsDelta = records.changes.length?records.delta:computeSpellSlotsDelta(classDef, prevClassLevel, nextClassLevel);
  const isSpellcaster = Boolean(records.changes.length || classDef.spellcasting?.ability || Object.keys(spellSlotsDelta).length);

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
    archetypeName: archetypes.name||null,
    archetypeIds:archetypes.ids,
    alteredFeatures:archetypes.alters,
    castingChoices:advancement.choices,
    castingSourceIds:advancement.selected,
    castingChanges:records.changes,
    classSkills,
    canFavor,
    pool,
    support:classDef.support||'assisted',
    prerequisites:nextClassLevel===1?classDef.prerequisites:null,
    migratedClass,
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
  if (preview.mythic) return applyMythic(nextActor,sys,preview);
  const classDef = findClassDef(plan,context);
  const previousIdentity = {level:sys.identity.level,className:sys.identity.className};
  if (preview.migratedClass) sys.classes.push(preview.migratedClass);
  const addedFeatureIds = [];
  const addedSkillIds = [];
  let addedClass = false;
  const prevSpellAbility = sys.spellcasting.ability;
  const prevCasterLevel = sys.spellcasting.casterLevel;

  // 1. Update or append class entry
  const existingIdx = sys.classes.findIndex(item => item.id === preview.classId || item.classPackId === preview.classId);
  const previousClass = existingIdx>=0 ? clone(sys.classes[existingIdx]) : null;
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

  const entry = existingIdx>=0 ? sys.classes[existingIdx] : sys.classes.at(-1);
  if (preview.archetypeIds.length) entry.archetypeIds = preview.archetypeIds;
  if (preview.favoredBonus!=='none') entry.favoredClass=true;
  entry.classSkills = preview.classSkills;
  entry.careerChoices = [...(entry.careerChoices||[]),...preview.choices.filter(g=>g.selected.length)
    .map(g=>({level:entry.level,featureId:g.id,optionIds:g.selected}))];

  // 2. Identity & core combat/saves/hp
  sys.identity.level = preview.after.totalLevel;
  const names = sys.classes.map(c=>c.name);
  if (!preview.migratedClass && addedClass && sys.classes.length===1 && previousIdentity.level && previousIdentity.className) names.unshift(previousIdentity.className);
  sys.identity.className = names.join(' / ');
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
    const found = findSkill(sys.skills,skillId);
    if (found) {
      found.ranks += delta;
    } else {
      sys.skills.push({
        ...careerSkill(skillId),
        ranks: delta,
        classSkill: false,
        misc: 0,
      });
      addedSkillIds.push(skillId);
    }
  }

  const promotedSkillIds = promoteClassSkills(sys,sys.classes.flatMap(c=>c.classSkills||[]));
  const poolHistory = grantPool(sys,preview.pool);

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
  // Multiclass casting hook: advanceCasting(sys, classDef, preview, plan, context)
  // Preserve the legacy pool for packs that have no per-class casting table.
  const priorSources=sys.spellcasting.sources;
  if (preview.castingChanges.length) sys.spellcasting.sources=castingRecords(sys,classDef,preview,context).sources;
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
      ...(preview.castingChanges.length?{priorSources:priorSources||null}:{}),
      promotedSkillIds,
      previousClass,
      previousIdentity,
      migratedClassId:preview.migratedClass?.id,
      poolHistory,
      archetypeIds:preview.archetypeIds,
      castingSourceIds:preview.castingSourceIds,
      prerequisitesConfirmed:plan.prerequisitesConfirmed===true,
      usedMilestone:sys.progression?.track==='milestone' && sys.progression?.milestoneLevels>0,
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

export function revertPf1eLastLevelUp(actor, options={}) {
  const nextActor = clone(actor);
  const sys = normalizePf1eSystem(nextActor.system);
  if (options.mythic) return revertMythic(nextActor,sys);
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
    if (meta.previousClass) {
      sys.classes[clsIdx]=meta.previousClass;
    } else if (meta.addedClass || cls.level <= 1) {
      sys.classes.splice(clsIdx, 1);
    } else {
      cls.level = Math.max(1, cls.level - 1);
      cls.babBonus -= intOr(meta.babDelta, 0);
      cls.fortBonus -= intOr(meta.fortDelta, 0);
      cls.refBonus -= intOr(meta.refDelta, 0);
      cls.willBonus -= intOr(meta.willDelta, 0);
    }
  }

  if (meta.migratedClassId) sys.classes = sys.classes.filter(c=>c.id!==meta.migratedClassId);
  restorePool(sys,meta.poolHistory);
  // Restore identity, HP, BAB, saves
  sys.identity.level = meta.previousIdentity?.level ?? Math.max(0, nonNegInt(sys.identity.level, 0) - 1);
  sys.identity.className = meta.previousIdentity?.className ?? sys.classes.map(c => c.name).join(' / ');
  sys.health.max = Math.max(0, sys.health.max - intOr(last.hpGain, 0));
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
    const idx = sys.skills.indexOf(findSkill(sys.skills,skillId));
    if (idx < 0) continue;
    sys.skills[idx].ranks = Math.max(0, sys.skills[idx].ranks - nonNegInt(delta, 0));
    if (addedSkillSet.has(skillId) && sys.skills[idx].ranks === 0) {
      sys.skills.splice(idx, 1);
    }
  }

  for (const skill of sys.skills) if (meta.promotedSkillIds?.includes(skill.id)) skill.classSkill=false;

  // Remove features added by this level
  const addedFeatSet = new Set(Array.isArray(meta.addedFeatureIds) ? meta.addedFeatureIds : []);
  if (addedFeatSet.size) {
    sys.features = sys.features.filter(item => !addedFeatSet.has(item.id));
  }

  // Restore spellcasting & spell slots. Multiclass hook: revertCasting(sys, meta.castingHistory)
  if (meta.priorSources) sys.spellcasting.sources=clone(meta.priorSources);
  else if (meta.priorSources===null) delete sys.spellcasting.sources;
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
  const nextMilestone = sys.progression.track === 'milestone' && meta.usedMilestone!==false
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
