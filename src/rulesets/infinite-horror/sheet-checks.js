import { INFINITE_HORROR_SKILL_PRESETS as skills } from './ui-config.js';

// These are navigation groups for the eleven built-ins. Named workbook
// categories, specializations and stored check values take precedence.
const groups = { str:'生理', dex:'生理', int:'心智', wit:'心智', pre:'社交' };
const fields = ['level','bonus','specialties'];
function canAdjust(row) {
  return row.id && Number.isFinite(row.level) && Number.isFinite(row.bonus)
    && (row.checkValue == null || row.checkValue === row.level + row.bonus);
}
function valid(field,value) {
  if (!fields.includes(field)) return false;
  if (field === 'specialties') return typeof value === 'string' && value.length <= 240;
  return Number.isSafeInteger(value) && (field !== 'level' || value >= 0);
}

export function adjustSkill(form, operation, context) {
  const { formId, skillId, field, value, before } = operation;
  const row = form?.checks?.skills?.find(s => s.id === skillId);
  if (!form || !formId || formId !== form.id || !row || !canAdjust(row) ||
      context.synthetic || context.token?.actorLink === false || !valid(field,value)) {
    return { changed:false, blocked:'invalid_skill_target', message:'技能或形态不允许此修改' };
  }
  if ((row[field] ?? '') !== before) return { changed:false, blocked:'document_field_conflict', message:'技能已变化，请重新核对' };
  row[field] = value;
  if (field !== 'specialties') row.checkValue = row.level + row.bonus;
  return { changed:true, value:{...row} };
}

export function horrorSheetChecks(makeRoll) {
  return {
    kind:'pool', tabs:{actions:'战斗', inventory:'装备', features:'血统与特质'},
    attributeRoll: (value,label) => makeRoll(value,label+'检定','ability'),
    initiativeRoll: combat => makeRoll(combat.initiative,'先攻检定','initiative'),
    rows(actor, derived) {
      const held = derived.checks?.skills || [];
      const formId = derived.currentVariantId;
      const unseen = skills.filter(s => !held.some(r => r.id === s.id || r.name === s.name));
      return [...held,...unseen].map((skill,index) => {
        const preset = skills.find(s => s.id === skill.id || s.name === skill.name);
        const stored = index < held.length;
        const { name, level=0, bonus=0, specialties='' } = skill;
        const id = skill.id || 'import-'+index;
        const category = skill.category && skill.category !== '技能' ? skill.category : groups[preset?.ability] || '其他';
        const value = skill.checkValue ?? (Number(level) + Number(bonus));
        const spec = stored ? makeRoll(value, name+'检定', 'skill') : null;
        const state = !stored ? '未习得' : !spec ? (level ? '无骰池' : '未习得') : level ? '已习得' : '附加可用';
        return {
          ...skill, id, level, bonus, specialties, category, group:category, stored, formId,
          standardId:preset?.id, nativeId:preset?.id, editable:stored && canAdjust(skill),
          invested:level > 0, locked:!spec, state, total:value, roll:spec && { ...spec, skillId:id, formId },
          terms:value === Number(level)+Number(bonus) ? [['等级',level],['附加',bonus]] : [['记录检定值',value]],
          note:!stored ? '当前形态未登记，可从合集库登记技能。' : !spec ? '当前形态没有可用骰池。' :
            !canAdjust(skill) ? '沿用形态记录中的独立检定值。' : '',
        };
      });
    },
    change(actor,row,field,value) {
      if (!row?.editable || !valid(field,value) || value === row[field]) return;
      return { type:'skill.adjust', formId:row.formId, skillId:row.id, field, value, before:row[field] ?? '' };
    },
  };
}
