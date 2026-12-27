import { cardShape, checkCard } from '../../actions/rule-card-pack.js';
import { selectableSkills, skillName, standardSkillId, standardSkillOwners } from './careers.js';
import { classRules } from './class-library.js';
import { featureRule, featureKey, featureCatalogue } from './gear.js';
import { pf1eSpellEntries } from './spell-index.js';

const labels = {
  reload: '弩的类型',
  investments: '已选取次数',
  classSkill: '本职技能',
  skill: '指定技能',
  spell: '指定法术',
  school: '专攻学派',
  recovery: '负生命处理',
  element: '能量类型',
  source: '施法职业',
  weapon: '指定武器',
};
const basic = ({ id, name }) => [id, name];

// Stored references contain the selected id, never a copy of the executable
// modifier. This keeps character packs portable when a calculation is fixed.
export function featureChoice(actor, feature, weapons = []) {
  const rule = featureRule(feature);
  if (!rule) return null;
  const type = rule.weapon ? 'weapon' : rule.select;
  if (!type) return null;
  const system = actor?.system || {};
  let options;
  if (type === 'skill') {
    const skills=selectableSkills(system);
    const owners=standardSkillOwners(skills), seen=new Set();
    options=[];
    for (const skill of skills) {
      const name=skillName(skill);
      const owner=owners.get(standardSkillId(skill));
      const personal=owner ? owner!==skill : seen.has(name);
      seen.add(name);
      if (rule.ability && !rule.ability.includes(skill.ability)) continue;
      if (rule.families && !rule.families.some(k=>name===k || name.startsWith(k+'（'))) continue;
      options.push(personal ? [skill.id,skill.name+' · '+skill.id] : [name,skill.name]);
    }
  } else if (type === 'source') {
    options = (system.spellcasting?.sources || []).map(basic);
  } else if (type === 'spell') {
    const known = new Set((system.actions || []).map((a) => a.id));
    options = [...pf1eSpellEntries()].sort((a, b) => Number(known.has(b.id)) - Number(known.has(a.id))).map(basic);
  } else if (type === 'weapon') {
    options = [
      ...(system.actions || []).filter((a) => a.category === 'attack' && a.check?.defenseStat !== 'cmd').map(basic),
      ...(system.inventory || [])
        .filter((i) => i.category === 'weapon')
        .map((i) => [i.actionId || 'weapon:' + i.id, i.name]),
      ...weapons.map((a) => [a.ref || a.id, a.name]),
    ];
  } else {
    options = rule.options.map((id) => [id, id]);
  }
  return { label: labels[type], key: rule.weapon ? 'weaponActionId' : 'choice', options: [...new Map(options)] };
}

function parseReference(entry, actor, weapons) {
  cardShape(entry, ['mode', 'ref'], ['choice', 'weaponActionId', 'enabled'], '内置被动卡');
  const rule = featureRule(entry.ref);
  checkCard(
    typeof entry.ref === 'string' && rule && rule.category !== 'classFeature',
    '找不到对应的内置被动，请核对资源 ID'
  );
  checkCard(entry.enabled === undefined || typeof entry.enabled === 'boolean', '被动开关必须为布尔值');
  const select = featureChoice(actor, rule, weapons);
  for (const key of ['choice', 'weaponActionId']) {
    if (!Object.hasOwn(entry, key)) continue;
    checkCard(
      select?.key === key &&
        typeof entry[key] === 'string' &&
        entry[key].length <= 180 &&
        select.options.some(([id]) => id === entry[key]),
      '请重新选择有效的' + (select?.label || '适用对象')
    );
  }
  return {
    mode: 'passive',
    ref: rule.id,
    ...(entry.choice && { choice: entry.choice }),
    ...(entry.weaponActionId && { weaponActionId: entry.weaponActionId }),
    enabled: entry.enabled ?? !rule.toggle,
  };
}

export function passiveReference(feature) {
  const rule = featureRule(feature);
  if (!rule || rule.category === 'classFeature' || feature?.ruleCard || feature?.invalidRuleCard) return null;
  return {
    mode: 'passive',
    ref: rule.id,
    ...(rule.select && feature?.choice && { choice: feature.choice }),
    ...(rule.weapon && feature?.weaponActionId && { weaponActionId: feature.weaponActionId }),
    enabled: typeof feature?.enabled === 'boolean' ? feature.enabled : !rule.toggle,
  };
}

export function defaultFeatureChoice(rule) {
  return rule.select === 'investments' ? '1' : rule.select === 'recovery' ? '昏迷' : undefined;
}

export function materializeFeature(card, id) {
  const rule = featureRule(card.ref);
  const { enabled, choice = defaultFeatureChoice(rule), weaponActionId } = card;
  return {
    id,
    ruleId: rule.id,
    name: rule.name,
    category: rule.category,
    enabled,
    description: rule.hint,
    modifiers: [],
    ...(choice && { choice }),
    ...(weaponActionId && { weaponActionId }),
  };
}

function installFeature(actor, card, { id }) {
  const rule = featureRule(card.ref);
  const feature = materializeFeature(card, id);
  const { enabled, choice, weaponActionId } = feature;
  const features = (actor.system.features ||= []);
  const key = featureKey(feature);
  const old = features.find((f) => featureKey(f) === key);
  const notes = [];
  if (!old) {
    checkCard(
      typeof id === 'string' && /^card-[a-zA-Z0-9_-]{1,100}$/.test(id) && !features.some((f) => f.id === id),
      '被动卡实例标识无效或重复'
    );
    features.push(feature);
  } else if (old.enabled !== enabled) notes.push('保留角色原有开关，未覆盖');
  if (old && rule.select === 'investments' && (old.choice || '1') !== choice)
    notes.push('已选取次数保留原值，修改请到专长页');
  const select = rule.select || rule.weapon ? featureChoice(actor, rule) : null;
  if (select && !feature[select.key]) notes.push('尚未指定' + select.label + '，相关效果暂停，请在专长编辑中选择');
  if (!enabled) notes.push('已关闭，按需在专长页启用');
  const picked = choice || weaponActionId;
  const label = select?.options.find(([k]) => k === picked)?.[1] || picked;
  return {
    name: rule.name,
    automation: rule.mode,
    disposition: old ? 'skip' : 'add',
    detail: (label ? label + ' · ' : '') + rule.hint,
    notes,
  };
}

export function featureCardService(weapons) {
  return {
    catalog: ({ includeClasses = false } = {}) =>
      [...featureCatalogue(), ...(includeClasses ? classRules.values() : [])].map((r) => ({
        ref: r.id,
        name: r.name,
        category: r.category,
        automation: r.mode,
        hint: r.hint,
        enabled: !r.toggle,
      })),
    choice: (actor, ref) => featureChoice(actor, ref, featureRule(ref)?.weapon ? weapons() : []),
    parseReference: (entry, actor) => parseReference(entry, actor, featureRule(entry.ref)?.weapon ? weapons() : []),
    reference: passiveReference,
    installFeature,
  };
}
