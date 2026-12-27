import { standardSkillId, standardSkillOwners, standardSkills, skillAliases, skillKey } from './careers.js';
import { namedSkillId } from './skill-checks.js';

const training = new Set(['disableDevice','handleAnimal','linguistics','profession','sleightOfHand','spellcraft','useMagicDevice']);
const exceptions = {
  handleAnimal: '未受训时，驱使或指挥家养动物可另作魅力检定。',
  sleightOfHand: '未受训时可另作敏捷检定，一般限 DC 10 以内，藏匿随身物品例外。',
};
export function trainingState(skill) {
  const key = namedSkillId(skill);
  if (skill.ranks > 0) return { state:'已受训' };
  if (skill.allowUntrained) return { state:'可免受训', note:'已计入允许未受训检定的能力。' };
  if (key?.startsWith('knowledge')) return { state:'限用途', note:'未受训的知识检定通常限 DC 10 及以下。利用对应藏书研究时，由 GM 核实耗时和限制。' };
  if (training.has(key)) return { state:'需受训', locked:true,
    note:'此技能需至少投入 1 级，或获得允许未受训检定的能力。'+(exceptions[key] || '') };
  return { state:'未投入', note:'允许未受训检定。' };
}

export function skillRoll(skill, status=trainingState(skill), use) {
  if (status.locked) return null;
  const total=(use || skill).total;
  return {
    expression:'1d20'+(total > 0 ? '+'+total : total < 0 ? total : ''),
    kind:'skill', skillId:skill.id, ...(use && { useId:use.id }),
    label:skill.name+'检定'+(use?' · '+use.label:'')+(status.state==='限用途'?' · 未受训知识 · 通常限 DC 10':''),
  };
}

// Field operations travel through the ordinary approval and undo path. Keep
// unrelated columns (including changes made while the request was in flight).
export function skillAdjustment(row,field,value) {
  if (!row || !['ranks','classSkill','misc'].includes(field)) return;
  if (field==='classSkill' && (row.classSkillSources?.length || typeof value!=='boolean')) return;
  if (field!=='classSkill' && (!Number.isSafeInteger(value) || (field==='ranks' && value<0))) return;
  if (row[field]===value) return;
  return { type:'skill.adjust', skillId:row.id, field, value, before:row[field] };
}

export function pfSheetChecks(abilities) {
  return {
    kind:'ranks', tabs:{}, abilities,
    canonicalRef(ref) {
      if (typeof ref!=='string' || !ref.startsWith('skill:')) return ref;
      const id=ref.slice(6);
      const key=standardSkillId({id,name:id});
      return key ? 'skill:'+key : ref;
    },
    hasSkill: (actor,name) => Boolean(standardSkillId({name,id:name}) ||
      actor.system.skills?.some(s=>skillKey(s.name)===skillKey(name))),
    canQuickRoll:skill=>!skill.virtual && !trainingState(skill).locked,
    saveRoll: s => ({ expression:'1d20'+(s.totalBonus>0?'+'+s.totalBonus:s.totalBonus || ''),label:s.name+'豁免',kind:'save',save:s.id }),
    initiativeRoll: ({initiative:n}) => Number.isFinite(n) ? {expression:'1d20'+(n>0?'+'+n:n || ''),label:'先攻检定',kind:'initiative'} : null,
    rows(actor, derived, ruleset) {
      const held = new Set(actor.system.skills?.map(item => item.id));
      let skills = derived.checks?.skills || [];
      // Standalone renderers may supply an ordinary combat projection. Keep
      // its actor-specific modifiers while filling only missing rows.
      if (!derived.checks?.includesStandardSkills && ruleset?.actor?.derive) {
        const projected = ruleset.actor.derive(actor, {includeStandardSkills:true});
        const existing = new Map(skills.map(s=>[s.id,s]));
        skills = projected.checks.skills.map(s=>existing.get(s.id)||s);
      }
      const owners=standardSkillOwners(skills);
      return skills.map(skill => {
        const { name, id, ability, ranks, misc, total, classBonus, abilityMod } = skill;
        const nativeId = namedSkillId(skill);
        const standardId = owners.get(nativeId)===skill ? nativeId : undefined;
        const status = trainingState(skill);
        const terms = [[abilities[ability] || ability, abilityMod], ['等级',ranks], ['本职',classBonus], ['杂项',misc]];
        const delta = total - abilityMod - ranks - classBonus - misc;
        if (delta) terms.push(['其他',delta]);
        return {
          ...skill, ...status, standardId, nativeId, stored:held.has(id),
          alias:standardId && [standardSkills[standardId],skillAliases[standardId]].join(' '),
          abilityLabel:abilities[ability] || ability,
          group:ability, invested:ranks>0, terms, sources:skill.calculation?.sources,
          roll:skillRoll(skill,status),
          uses:(skill.uses || []).map(use => ({ ...use, roll:skillRoll(skill,status,use) })),
        };
      });
    },
    change: (_actor,row,field,value) => skillAdjustment(row,field,value),
  };
}
