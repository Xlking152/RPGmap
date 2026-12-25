import { skillTargets, skillResult } from './skill-checks.js';
import { canonicalizePf1eAttributePath as canonical } from './modifier-path.js';
import { PF1E_BONUS_TYPE_OPTIONS, PF1E_MODIFIER_TARGET_OPTIONS, PF1E_RESISTANCE_OPTIONS } from './ui-config.js';
import { featureChoice } from './feature-cards.js';
import { ARMOR_TRAINING_IDS, BRAVERY_IDS, featureKey, featureRule } from './gear.js';
import { normalizeBonusType } from '../../status/bonus-stacking.js';

export const CARD_SOURCES = Object.freeze({
  feat: '专长',
  classFeature: '职业特性',
  trait: '背景特质',
  background: '背景',
  skill: '技能附带被动',
  item: '装备附带被动',
});
export const CARD_CONDITIONS = Object.freeze({
  always: '始终生效',
  melee: '近战武器攻击',
  ranged: '远程武器攻击',
  pointBlank: '远程攻击且不超过 30 尺',
  fear: '对抗恐惧的豁免',
});

const bonusTypes = new Map(PF1E_BONUS_TYPE_OPTIONS);
const baseTargets = new Map([
  ...PF1E_MODIFIER_TARGET_OPTIONS.map(([key, name]) => [canonical(key), name]),
  ['system.combat.attack', '攻击命中'],
  ['system.health.max', '生命上限'],
  ['system.defense.sr', '法术抗力 SR'],
  ['system.defense.dr', '物理减伤 DR /—'],
  ...PF1E_RESISTANCE_OPTIONS.map(([type, title]) => ['system.defense.resistances.' + type, title + '抗力']),
]);
const prototypeSkills = new Map([
  ['perception', '察觉'],
  ['stealth', '隐匿'],
  ['climb', '攀爬'],
]);
const attackPaths = new Set(['attack', 'meleeAttack', 'rangedAttack', 'damage'].map((k) => canonical('combat.' + k)));
const acTypes = new Set([
  'armor',
  'shield',
  'naturalArmor',
  'naturalEnhancement',
  'naturalIncrease',
  'deflection',
  'dodge',
]);
export const isProtectionTarget = (key) =>
  key === 'system.defense.dr' || key === 'system.defense.sr' || key.startsWith('system.defense.resistances.');

export function cardTargets(actor) {
  const skills = new Map(prototypeSkills);
  for (const skill of actor?.system?.skills || []) {
    if (/^[\p{L}\p{N}_-]{1,80}$/u.test(skill.id)) skills.set(skill.id, skill.name || skill.id);
  }
  return [
    ...baseTargets,
    ...Array.from(skills, ([id, name]) => ['system.skills.' + id, '个人技能 · ' + name]),
    ...skillTargets,
  ];
}

// Numeric status/legacy modifiers additionally support collective and contextual
// targets. The narrower v1 card format only lists directly previewable fields.
export function modifierTargets(actor) {
  const skills = new Set((actor?.system?.skills || []).map((s) => 'system.skills.' + s.id));
  const targets = new Map(
    cardTargets(actor).filter(([path]) => !path.startsWith('system.skills.') || skills.has(path))
  );
  for (const [path, label] of [
    ['system.checks.skills', '全技能'],
    ['system.saves.all', '全豁免'],
    ['system.defense.meleeAc', '近战 AC'],
    ['system.defense.rangedAc', '远程 AC'],
    ['system.defense.loseDexToAc', '失去敏捷 AC'],
    ['system.defense.ac.extra', '额外 AC'],
  ])
    targets.set(path, label);
  for (const res of [...(actor?.system?.resources || []), ...(actor?.system?.runtime?.customResources || [])]) {
    targets.set(`system.resources.${res.id}.current`, res.name + ' · 当前');
    targets.set(`system.resources.${res.id}.max`, res.name + ' · 最大');
  }
  return targets;
}

export function equipmentState(card, actor) {
  if (!card?.itemId) return null;
  const item = actor?.system?.inventory?.find((i) => i.id === card.itemId);
  const label = item?.name || card.itemId;
  const reason = !item
    ? '找不到绑定的装备'
    : !(item.quantity > 0)
      ? '装备数量为零'
      : !item.equipped
        ? '尚未穿戴'
        : '';
  return { label, active: !reason, reason };
}

export function cardMatches(when, context = {}) {
  if (!when || when === 'always') return true;
  if (when === 'fear') return context.fear === true;
  if (when === 'pointBlank')
    return (
      context.attackType === 'ranged' && Number.isFinite(context.meters) && context.meters >= 0 && context.meters <= 9
    );
  return (when === 'melee' || when === 'ranged') && context.attackType === when;
}

function requireField(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { code: 'invalid_rule_card' });
}
function shape(data, fields, label, optional = []) {
  requireField(data && typeof data === 'object' && !Array.isArray(data), label + '应为对象');
  for (const key of Object.keys(data))
    requireField(fields.includes(key) || optional.includes(key), label + '不支持字段 ' + key.slice(0, 60));
  for (const key of fields) requireField(Object.hasOwn(data, key), label + '缺少字段 ' + key);
}

// JSON v1 is data only. Neither the generic expression parser nor arbitrary object
// paths are reachable through the import, player-edit or MCP card operations.
export function parseRuleCard(input, actor) {
  let card = input;
  if (typeof input === 'string') {
    requireField(input.length <= 16384, '规则卡过大');
    try {
      card = JSON.parse(input.replace(/^\uFEFF/, ''));
    } catch {
      requireField(false, 'JSON 格式错误，请检查双引号、逗号与括号');
    }
  }
  shape(card, ['version', 'ruleset', 'name', 'source', 'enabled', 'when', 'changes'], '规则卡', ['itemId']);
  requireField(card.version === 1 && card.ruleset === 'pf1e', '仅接受 PF1e 第 1 版规则卡');
  requireField(
    typeof card.name === 'string' && card.name.trim() && card.name.length <= 36 && !/[\u0000-\u001f]/.test(card.name),
    '名称需要 1 到 36 个字符'
  );
  requireField(typeof card.enabled === 'boolean', '启用状态必须是布尔值');
  requireField(typeof card.source === 'string' && Object.hasOwn(CARD_SOURCES, card.source), '未知的被动来源');
  if (Object.hasOwn(card, 'itemId')) {
    requireField(
      card.source === 'item' &&
        typeof card.itemId === 'string' &&
        card.itemId === card.itemId.trim() &&
        card.itemId.length > 0 &&
        card.itemId.length <= 160 &&
        !/[\u0000-\u001f]/.test(card.itemId),
      '绑定物品需要有效的装备 ID'
    );
  }
  requireField(typeof card.when === 'string' && Object.hasOwn(CARD_CONDITIONS, card.when), '不支持此触发条件');
  requireField(
    Array.isArray(card.changes) && card.changes.length >= 1 && card.changes.length <= 6,
    '一张规则卡可填 1 到 6 项修正'
  );
  const targets = new Map(cardTargets(actor));
  const changes = card.changes.map((row, i) => {
    const label = `第 ${i + 1} 行 · `;
    shape(row, ['target', 'mode', 'value', 'bonusType'], label);
    requireField(typeof row.target === 'string' && row.target.length < 128, label + '属性格式错误');
    const target = canonical(row.target);
    requireField(targets.has(target), label + '未登记的属性 ' + row.target);
    requireField(row.mode === 'add', label + '仅支持 add 加减修正');
    requireField(Number.isInteger(row.value) && Math.abs(row.value) <= 99, label + '请输入 −99 至 99 的整数');
    const bonusType = normalizeBonusType(row.bonusType);
    requireField(bonusTypes.has(bonusType), label + '加值类型无效');
    if (acTypes.has(bonusType)) requireField(target === 'system.defense.ac', label + '请把此类加值用于普通 AC');
    if (isProtectionTarget(target))
      requireField(row.value >= 0 && bonusType === 'untyped', label + '抗力和减伤填写 0 到 99 的无类型数值');
    if (card.when === 'fear') requireField(target.startsWith('system.saves.'), label + '恐惧条件仅适用于豁免');
    else if (card.when !== 'always') {
      requireField(attackPaths.has(target), label + '武器条件仅适用于攻击与伤害');
      requireField(
        card.when === 'melee' ? !target.endsWith('rangedAttack') : !target.endsWith('meleeAttack'),
        label + '攻击方式与属性不符'
      );
    }
    return { target, mode: 'add', value: row.value, bonusType };
  });
  return {
    version: 1,
    ruleset: 'pf1e',
    name: card.name.trim(),
    source: card.source,
    enabled: card.enabled,
    when: card.when,
    ...(card.itemId ? { itemId: card.itemId } : {}),
    changes,
  };
}

export function ruleCardFeature(card, id) {
  const { version, source, when, enabled, name, changes } = card;
  return {
    id,
    name,
    category: ['skill', 'item'].includes(source) ? 'classFeature' : source,
    enabled,
    ruleCard: { version, source, when, ...(card.itemId ? { itemId: card.itemId } : {}) },
    description: '',
    modifiers: changes.map((m, i) => ({ ...m, id: 'mod-' + (i + 1), label: '' })),
  };
}

export function exportRuleCard(feature) {
  return {
    version: feature.ruleCard?.version ?? 1,
    ruleset: 'pf1e',
    name: feature.name,
    source: feature.ruleCard?.source || feature.category || 'feat',
    enabled: feature.enabled !== false,
    when: feature.ruleCard?.when || 'always',
    ...(feature.ruleCard && Object.hasOwn(feature.ruleCard, 'itemId') ? { itemId: feature.ruleCard.itemId } : {}),
    changes: (feature.modifiers || []).map(({ target, mode, value, bonusType }) => ({
      target,
      mode: mode || 'add',
      value,
      bonusType: bonusType || 'untyped',
    })),
  };
}

export function applyRuleCardOperation(actor, operation, idFactory) {
  const features = actor.system.features;
  const updating = Boolean(operation.cardId) && operation.create !== true;
  const id = operation.cardId || idFactory('card');
  if (typeof id !== 'string' || !/^card-[a-zA-Z0-9_-]{1,100}$/.test(id))
    return { changed: false, blocked: 'invalid_card_id' };
  const index = features.findIndex((f) => f.id === id);
  const old = features[index];
  if (updating && !old?.ruleCard) return { changed: false, blocked: 'rule_card_not_found' };
  if (!updating && old) return { changed: false, blocked: 'duplicate_rule_card' };
  try {
    if (
      operation.expectedCard &&
      (!old || JSON.stringify(parseRuleCard(operation.expectedCard, actor)) !== JSON.stringify(exportRuleCard(old)))
    ) {
      return { changed: false, blocked: 'document_field_conflict' };
    }
    if (operation.type === 'ruleCard.delete') {
      if (!updating || !operation.expectedCard) return { changed: false, blocked: 'document_field_conflict' };
      features.splice(index, 1);
      return { changed: true, cardId: id, removed: true };
    }
    const card = parseRuleCard(operation.card, actor);
    if (features.some((f) => f.id !== id && f.ruleCard?.source === card.source && f.name === card.name)) {
      return { changed: false, blocked: 'duplicate_rule_card' };
    }
    const feature = ruleCardFeature(card, id);
    if (updating) features[index] = feature;
    else features.push(feature);
    return { changed: true, cardId: id, card };
  } catch (error) {
    if (error?.code !== 'invalid_rule_card') throw error;
    return { changed: false, blocked: error.code, message: error.message };
  }
}

function valueFor(derived, key) {
  const [, group, field, energy] = key.split('.');
  if (group === 'attributes') return derived.abilities[field]?.score;
  if (group === 'checks' && field === 'skill') return skillResult(derived.checks, key)?.total;
  if (group === 'skills') return derived.checks.skills.find((s) => s.id === field)?.total;
  if (group === 'combat' && ['attack', 'damage'].includes(field)) return derived.combat[field + 'Bonus'];
  if (field === 'resistances') return derived.defense.resistances[energy];
  if (field === 'dr') return derived.defense.dr || '无';
  return derived[group]?.[field];
}

function calculationFor(d, key) {
  const [, group, field, energy] = key.split('.');
  if (group === 'attributes') return d.abilities[field]?.calculation;
  if (group === 'health') return d.health.calculation;
  if (group === 'checks' && field === 'skill') return skillResult(d.checks, key)?.calculation;
  if (group === 'skills') return d.checks.skills.find((s) => s.id === field)?.calculation;
  if (group === 'saves') return d.saves.details[field]?.calculation;
  if (field === 'resistances') return d.defense.calculations.resistances[energy];
  return d[group]?.calculations?.[field];
}

// A non-mutating inventory for legacy sheets. Keep user labels separate from
// rule identifiers. A display name is never enough to attach a new effect.
function reviewFeatures(actor) {
  const features = actor?.system?.features || [];
  const targets = modifierTargets(actor);
  const byName = new Map(),
    active = new Set();
  for (const entry of features) {
    const name = entry.name?.trim();
    if (name) byName.set(name, (byName.get(name) || 0) + 1);
  }
  return features.map((entry) => {
    const { id, name } = entry;
    const rule = featureRule(entry);
    const notes = [];
    let kind = 'manual',
      detail = '仅有说明，需 GM 裁定';
    if (entry.invalidRuleCard) {
      kind = 'invalid';
      detail = '旧卡格式不支持，已停用并保留原数据';
      notes.push('需核对版本和属性');
    } else if (entry.ruleCard) {
      kind = 'card';
      detail = CARD_CONDITIONS[entry.ruleCard.when];
      const gear = equipmentState(entry.ruleCard, actor);
      if (gear?.reason) notes.push(gear.label + ' · ' + gear.reason);
    } else if (rule) {
      kind = rule.mode === 'automatic' ? 'builtIn' : 'assisted';
      detail = rule.hint;
      if (rule.weapon && !entry.weaponActionId) notes.push('编辑后选择专攻武器，当前不提供对应武器加值');
      if (rule.select) {
        const choice = featureChoice(actor, rule);
        const option = choice.options.find(([key]) => key === entry.choice);
        if (option) detail = option[1] + ' · ' + detail;
        else notes.push('请编辑并选择' + choice.label + '，对应效果暂未启用');
      }
      const key = featureKey(entry, rule);
      if (entry.enabled !== false) {
        if (active.has(key)) notes.push('相同内置规则已生效，不重复计算');
        active.add(key);
      }
    } else if (BRAVERY_IDS.includes(id) || ARMOR_TRAINING_IDS.includes(id)) {
      kind = 'builtIn';
      detail = BRAVERY_IDS.includes(id) ? '仅对抗恐惧的意志豁免' : '穿戴已登记盔甲时调整敏捷上限与防具检定减值';
    } else if (/^fighter-fighter-(?:[1-9]|1[0-5])$/.test(id)) {
      kind = 'assisted';
      detail = '仅匹配职业选择记录和已登记武器组';
      if (!actor.system.classes?.some((cls) => cls.careerChoices?.some((choice) => choice.optionIds?.includes(id)))) {
        notes.push('缺少武器组选择记录，当前不加值');
      }
    } else if (entry.modifiers?.length && !/^chm-(feat|trait)-/.test(id)) {
      kind = 'modifiers';
      detail = '按原修正计算，未根据名称补写内置规则';
    }
    if (byName.get(name?.trim()) > 1) notes.push('存在同名条目，请核对来源');
    if (kind === 'modifiers' || kind === 'card') {
      for (const row of entry.modifiers || []) {
        const target = canonical(row.target);
        if (
          target.startsWith('system.skills.') &&
          !actor.system.skills?.some((skill) => 'system.skills.' + skill.id === target)
        ) {
          notes.push('缺少技能 ' + (targets.get(target) || target));
        } else if (!targets.has(target)) {
          notes.push('需核对原修正路径 ' + row.target);
        }
      }
    }
    return { id, name, kind, detail, enabled: entry.enabled !== false, ...(rule ? { ruleId: rule.id } : {}), notes };
  });
}

export function createRuleCardService(derive) {
  function preview(actor, input, { cardId, effects, attackType, meters, fear, remove = false } = {}) {
    const card = parseRuleCard(input, actor);
    const context = { effects, attackType, meters, fear, previewSkillPaths: card.changes.map((m) => m.target) };
    const before = derive(actor, context);
    const copy = { ...actor, system: { ...actor.system, features: [...(actor.system.features || [])] } };
    let prospective = 'card-preview';
    for (let i = 1; !cardId && copy.system.features.some((f) => f.id === prospective); i++)
      prospective = 'card-preview-' + i;
    const result = applyRuleCardOperation(copy, { card, cardId }, () => prospective);
    if (!result.changed) {
      const message =
        result.blocked === 'duplicate_rule_card'
          ? '同来源中已有同名规则卡，请编辑原卡或改名'
          : '规则卡已变化，请重新打开';
      throw Object.assign(new Error(result.message || message), { code: result.blocked });
    }
    if (remove) copy.system.features = copy.system.features.filter((f) => f.id !== result.cardId);
    const after = derive(copy, context);
    const values = cardTargets(actor).map(([target, label]) => ({
      target,
      label,
      before: valueFor(before, target),
      after: valueFor(after, target),
    }));
    const missing = values
      .filter((v) => v.after == null && card.changes.some((m) => m.target === v.target))
      .map((v) => v.label);
    const changes = values.filter((v) => v.before !== v.after && v.before != null && v.after != null);
    const equipment = equipmentState(card, actor);
    const matches = equipment?.active !== false && cardMatches(card.when, context);
    const coverage = [];
    const prefix = 'feature:' + result.cardId + ':';
    for (const { target, label } of values) {
      const calc = calculationFor(after, target);
      for (const source of calc?.sources || []) {
        const own = source.sourceId?.startsWith(prefix);
        if (source.supersededBy && (own || source.supersededBy.sourceId?.startsWith(prefix))) {
          coverage.push({
            target,
            label,
            ignored: source.label,
            winner: source.supersededBy.label,
            value: source.supersededBy.value,
          });
        } else if (own && source.mode === 'max' && calc.result > source.value) {
          coverage.push({ target, label, ignored: source.label, winner: '更高的已有数值', value: calc.result });
        }
      }
    }
    const state = remove
      ? '移除规则卡'
      : !card.enabled
        ? '已停用'
        : equipment?.reason
          ? equipment.reason
          : !matches
            ? '当前条件未满足'
            : missing.length
              ? '角色尚无技能 · ' + missing.join('、')
              : changes.length
                ? '生效'
                : '数值不变，可能已被同类加值覆盖';
    return { card, matches, state, changes, missing, coverage, ...(equipment ? { equipment } : {}) };
  }
  const describe = (card, actor) => {
    const targets = new Map(cardTargets(actor));
    return [
      CARD_SOURCES[card.source],
      card.enabled ? CARD_CONDITIONS[card.when] : '停用',
      ...(card.itemId ? ['穿戴 ' + equipmentState(card, actor).label] : []),
      ...card.changes.map(
        (c) =>
          (targets.get(c.target) || c.target) +
          ' ' +
          (c.value > 0 ? '+' : '') +
          c.value +
          (c.bonusType === 'untyped' ? '' : '（' + bonusTypes.get(c.bonusType) + '）')
      ),
    ].join(' · ');
  };
  return Object.freeze({
    label: 'PF1e',
    fresh: () => ({
      version: 1,
      ruleset: 'pf1e',
      name: '自定义被动',
      source: 'feat',
      enabled: true,
      when: 'always',
      changes: [{ target: 'system.combat.attack', mode: 'add', value: 1, bonusType: 'untyped' }],
    }),
    nextChange: (when) => ({
      target: when === 'fear' ? 'system.saves.fort' : 'system.combat.damage',
      mode: 'add',
      value: 1,
      bonusType: 'untyped',
    }),
    sources: CARD_SOURCES,
    conditions: CARD_CONDITIONS,
    targets: cardTargets,
    bonusTypes: PF1E_BONUS_TYPE_OPTIONS,
    bonuses: (target) =>
      PF1E_BONUS_TYPE_OPTIONS.filter(([key]) =>
        isProtectionTarget(target) ? key === 'untyped' : target === 'system.defense.ac' || !acTypes.has(key)
      ),
    isProtectionTarget,
    equipmentState,
    review: reviewFeatures,
    requiresWeapon: (feature) => !!featureRule(feature)?.weapon,
    parse: parseRuleCard,
    export: exportRuleCard,
    preview,
    describe,
  });
}
