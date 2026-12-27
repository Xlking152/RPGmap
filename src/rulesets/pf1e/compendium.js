import { standardSkills, careerSkill, findSkill, skillAliases, canonicalSkillId, skillClasses } from './careers.js';
import { pfSheetChecks, trainingState } from './sheet-checks.js';
import { PF1E_CHARACTER_BUILDER } from './character-builder.js';
import { spellLevelFor } from './casting.js';
import { pf1eSpellMetadata } from './spell-index.js';
import { pf1eActionById } from './action-index.js';
import { MAX_ACTOR_ACTIONS } from '../../actions/model.js';

const { abilities, races } = PF1E_CHARACTER_BUILDER;
// The original toolbar assigned separate IDs to a few entries that are now
// published in full packs. Suppress only known pairs when both are present.
const oldIds = new Map([
  ['pf1e-hold-person','pf1e-spell-hold-person'], ['pf1e-cure-moderate-wounds','pf1e-spell-cure-moderate-wounds'],
  ['pf1e-bull-rush','chm-combat-bull-rush'], ['pf1e-disarm','chm-combat-disarm'],
  ['preset-longsword','gear-chm-weapon-长剑'], ['preset-longbow','gear-chm-weapon-长弓'], ['preset-arrows','gear-ammo-arrows'],
  ...Object.entries({ 'cure-light-wounds':'治疗轻伤', bless:'祝福术', 'protection-from-evil':'防护邪恶', web:'蛛网术',
    'scorching-ray':'灼热射线', barkskin:'树肤术', fireball:'火球术', 'lightning-bolt':'闪电束', haste:'加速术',
    'cone-of-cold':'寒冰锥' }).map(([id,name])=>['pf1e-'+id,'chm-spell-'+name]),
]);
const skills = Object.entries(standardSkills).map(([id, name]) => {
  const { ability } = careerSkill(name);
  const old = skillAliases[id];
  const { state } = trainingState({id,name});
  return { id, name, ability, training:state, aliases:old ? [old] : [],
    description: `关联属性为${abilities[ability]}。登记技能不会分配技能点，是否为本职技能取决于当前职业。` };
});

function raceSummary(race) {
  const stats = race.flexible ? '任一属性 +2' : Object.entries(race.adjustments || {})
    .map(([id,n])=>`${abilities[id]} ${n>0?'+':''}${n}`).join('、');
  return [stats, race.small ? '小型' : '中型', `速度 ${race.speed || 30} 尺`,
    race.lowLightVision && '昏暗视觉', race.darkvisionFeet && `黑暗视觉 ${race.darkvisionFeet} 尺`,
    '其他种族特性按建卡流程核定'].filter(Boolean).join(' · ');
}

// Reuse the same skill names, class keys and spell lists as the sheet.
function skillPlan(actor, id) {
  const key = canonicalSkillId(id);
  const skill = skills.find(row => row.id === key);
  if (!skill) return null;
  const system = actor.system;
  const existing = findSkill(system.skills || [], key);
  if (existing) return { held:true, label:'已登记' };
  const classSkill = skillClasses(system,skill).length > 0;
  return { label:classSkill ? '本职技能' : '未登记',
    note:`${abilities[skill.ability]} · ${classSkill?'本职技能':'非本职技能'} · 以 0 级登记，不增加技能点。`,
    operation:{ type:'skill.register', skillId:key } };
}

export function registerSkill(actor, id) {
  const plan = skillPlan(actor,id);
  if (!plan) return { changed:false, blocked:'invalid_skill_id' };
  if (plan.held) return { changed:false, blocked:'skill_already_known', message:'角色已登记此技能' };
  const row = { ...careerSkill(plan.operation.skillId), ranks:0, misc:0, classSkill:false };
  (actor.system.skills ||= []).push(row);
  return { changed:true, value:{...row} };
}

function spellState(actor, id, className) {
  const sources = actor.system.spellcasting?.sources || [];
  const matching = sources.filter(s=>!className || s.name===className || s.spellListKey===className);
  let learned = false, canLearn = false, prepared=false;
  const ranks=[];
  for (const s of matching) {
    const level = spellLevelFor(s,id);
    if (level == null) continue;
    const spontaneous = s.type === 'spontaneous';
    const known = (spontaneous ? s.knownSpellIds : s.spellbook) || [];
    if (!ranks.includes(level)) ranks.push(level);
    if (s.preparedSlots?.some(slot=>!slot.spent && slot.spellId===id)) prepared=true;
    if (known.includes(id)) learned = true;
    else if (known.length < MAX_ACTOR_ACTIONS && (!spontaneous || !s.knownLimit ||
      known.filter(k=>spellLevelFor(s,k)===level).length < s.knownLimit[level])) canLearn = true;
  }
  const action = actor.system.actions?.some(a=>a.id===id || oldIds.get(a.id)===id);
  return { label:prepared ? '已准备' : learned ? '已登记' : action ? '已有动作' : '未学习',
    held:learned || prepared, canLearn, ranks };
}

// Only replace the original default marker. Custom, packed and explicitly
// selected icons must survive both reading and copying old actions.
function actionIcon(item) {
  const spell=item.category==='spell';
  if (!spell && !['attack','ability'].includes(item.category)) return '';
  const id=oldIds.get(item.id)||item.id;
  const base=spell ? pf1eSpellMetadata(id) : pf1eActionById(id);
  if (!base || item.icon && item.icon!==base.icon) return '';
  return 'icon.'+(spell?'spells.':'actions.')+id;
}

export const compendium = {
  checks:pfSheetChecks(abilities),
  // Health conditions are read-only. Keep them available to predicates even
  // when their effects are absent, without making them manually applicable.
  battle:{attack:{badge:'PF1e',weaponTitle:'本次武器',singleLabel:'标准动作'},derivedStatuses:[
    {id:'derived-disabled',name:'瘫痪边缘（0 HP）'},
    {id:'derived-dying',name:'濒死（昏迷 / 倒地）'},
    {id:'derived-unconscious',name:'昏迷 / 倒地'},
    {id:'derived-staggered',name:'恍惚（非致命伤害）'},
    {id:'derived-dead',name:'死亡'},
  ]},
  title:'PF1e', home:'CRB', skills, skillPlan, spellState, actionIcon, canonicalId:id=>oldIds.get(id) || id,
  // Extended spell packs contain generated summaries. A book/file locator
  // alone is not evidence that an entry includes prose from the book.
  excerpt(record) {
    const {source,packId,item,category}=record;
    if (!item?.sourceFile || !item.description) return null;
    if (source==='local') return {text:item.description, label:'本机规则书'};
    if (category!=='spells' || source!=='builtin' || packId!=='pf1e-starter-spells' ||
        !item.id.startsWith('chm-spell-') || item.id==='chm-spell-高等隐形术') return null;
    return {text:item.description, label:'规则书摘录', partial:['chm-spell-传送术','chm-spell-解除魔法'].includes(item.id)};
  },
  introductory:packId=>packId.startsWith('pf1e-starter-'),
  races:races.map(r=>({...r,description:raceSummary(r)})),
  books:{ CRB:'核心规则书', APG:'进阶玩家指南', UM:'终极魔法', UC:'终极战斗', BEST:'怪物图鉴',
    ACG:'进化职业手册', ARG:'进阶种族手册', UI:'极限诡道', OA:'异能魔法', TG:'科技指南', SUP:'补遗',
    EXTRA:'扩展资料', OTHER:'其他资料' },
  // A shelf is navigation, never a citation. Only the source field on
  // the record may be used as a book reference in rules text or exports.
  shelf(row) {
    if (row.book) return row.book;
    if (!['builtin','ruleset'].includes(row.source)) return 'OTHER';
    if (row.category === 'monsters') return 'BEST';
    if (row.category === 'classes') return row.kind==='core' ? 'CRB' : 'EXTRA';
    if (row.category === 'archetypes' || row.kind==='trait') return 'EXTRA';
    if (['skills','races','actions','features','items'].includes(row.category)) return 'CRB';
    return 'OTHER';
  },
};
