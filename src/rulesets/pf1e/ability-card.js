import { MAX_STATUS_DURATION } from '../../status/limits.js';
import { cardShape as shape, checkCard as requireField } from '../../actions/rule-card-pack.js';
import {
  ACTION_ATTACK_TYPES,
  ACTION_SAVE_ABILITIES,
  ACTION_TARGETING_MODES,
  normalizeActionDefinition,
} from '../../actions/model.js';
import { DICE_LIMITS, parseDiceExpression } from '../../dice/index.js';
import { parseRuleCard, cardTargets, CARD_CONDITIONS } from './rule-cards.js';
import { describeChanges, timedModifierDefinition } from './timed-modifier.js';
import { PF1E_STATUS_CHANGE_LABELS } from './ui-config.js';
import { PF1E_STATUS_DEFINITIONS } from './statuses.js';

export const elements = ['挥砍', '穿刺', '钝击', '火焰', '寒冷', '电击', '强酸', '音波', '力场', '无类型'];
export const abilityStatuses = new Map(
  PF1E_STATUS_DEFINITIONS.filter((s) => s.scopes.includes('actor')).map((s) => [s.id, s.name])
);
const isInteger = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const distance = (n) => Number.isFinite(n) && n > 0 && n <= 100000;
const signed = (n) => (n > 0 ? '+' + n : n < 0 ? String(n) : '');

function formula(raw) {
  requireField(
    typeof raw === 'string' &&
      raw.length <= 60 &&
      /^(?:[1-9]\d*d[1-9]\d*|\d+)(?:[+-](?:[1-9]\d*d[1-9]\d*|\d+))*$/i.test(raw),
    '请填写数值或骰式，例如 6、1d8+3'
  );
  try {
    parseDiceExpression(raw);
  } catch {
    requireField(false, '无效或超出骰子范围的公式');
  }
  return raw;
}

function targetingFor(t) {
  const mode = t?.mode;
  requireField(ACTION_TARGETING_MODES.includes(mode), '请选择目标形式');
  const area = ['circle', 'cone', 'line', 'rect'].includes(mode);
  const width = mode === 'rect' || mode === 'line';
  shape(
    t,
    ['mode'],
    [
      ...(mode === 'self' ? [] : ['includeSelf', 'includeAllies']),
      ...(area ? ['sizeMeters'] : []),
      ...(width ? ['widthMeters'] : []),
      ...(mode === 'cone' ? ['angleDeg'] : []),
      ...(mode === 'multi' ? ['maxTargets'] : []),
    ],
    '目标'
  );
  if (mode === 'self') return { mode };
  for (const key of ['includeSelf', 'includeAllies']) {
    if (Object.hasOwn(t, key)) requireField(typeof t[key] === 'boolean', '目标筛选应为布尔值');
  }
  if (area) requireField(distance(t.sizeMeters), '范围尺寸须为正数');
  if (width) requireField(distance(t.widthMeters), '范围宽度须为正数');
  if (mode === 'cone') requireField(isInteger(t.angleDeg, 1, 359), '锥形角度须在 1 到 359 度之间');
  if (mode === 'multi') requireField(isInteger(t.maxTargets, 1, 64), '目标数须在 1 到 64 之间');
  return {
    mode,
    includeAllies: !!t.includeAllies,
    includeSelf: !!t.includeSelf,
    ...(area && { sizeMeters: t.sizeMeters }),
    ...(width && { widthMeters: t.widthMeters }),
    ...(mode === 'cone' && { angleDeg: t.angleDeg }),
    ...(mode === 'multi' && { maxTargets: t.maxTargets }),
  };
}

function checkFor(check) {
  const kind = check?.kind;
  if (kind === 'attack') {
    shape(check, ['kind', 'attackType'], ['bonus', 'critThreatMin', 'critMultiplier'], '攻击判定');
    const { attackType, bonus = 0, critThreatMin = 20, critMultiplier = 2 } = check;
    requireField(ACTION_ATTACK_TYPES.includes(attackType), '未知攻击方式');
    requireField(
      isInteger(bonus, -999, 999) && isInteger(critThreatMin, 2, 20) && isInteger(critMultiplier, 1, 6),
      '请核对命中修正、重击威胁范围和倍率'
    );
    return { kind, attackType, bonus, critThreatMin, critMultiplier };
  }
  if (kind === 'save') {
    shape(check, ['kind', 'saveAbility', 'dc', 'saveOutcome'], [], '豁免');
    requireField(
      ACTION_SAVE_ABILITIES.includes(check.saveAbility) &&
        isInteger(check.dc, 1, 999) &&
        ['half', 'negates'].includes(check.saveOutcome),
      '请核对豁免类型、DC 和豁免成功效果'
    );
    return { kind, saveAbility: check.saveAbility, dc: check.dc, saveOutcome: check.saveOutcome };
  }
  shape(check, ['kind'], [], '判定');
  requireField(kind === 'none', '未知判定方式');
  return { kind };
}

export const modifierTargets = cardTargets().filter(([target]) => !target.startsWith('system.skills.'));
const modifierNames = new Map(modifierTargets);

export function describeModifier(modifier) {
  return [
    modifier.recipient === 'caster' && '赋予自己',
    modifier.name,
    modifier.when && modifier.when !== 'always' && CARD_CONDITIONS[modifier.when],
    describeChanges(modifier.changes),
    modifier.rounds === null ? '直到解除' : modifier.rounds + ' 轮',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function abilityModifierDefinition(card) {
  const effect = card.effects.modifier;
  if (!effect) return null;
  const scoped = effect.when && effect.when !== 'always';
  const changes = scoped ? effect.changes.map((m) => ({ ...m, when: effect.when })) : effect.changes;
  const definition = timedModifierDefinition(card.id, effect.name || card.name, changes);
  if (scoped) definition.description = CARD_CONDITIONS[effect.when] + ' · ' + definition.description;
  return definition;
}

function effectsFor(effects, check) {
  shape(effects, [], ['damage', 'healing', 'applyStatuses', 'removeStatuses', 'modifier'], '技能效果');
  const result = {};
  for (const key of ['damage', 'applyStatuses', 'removeStatuses']) {
    if (!Object.hasOwn(effects, key)) continue;
    requireField(
      Array.isArray(effects[key]) && effects[key].length > 0 && effects[key].length <= 12,
      '每类效果可填 1 到 12 项'
    );
    result[key] = effects[key].map((item) => {
      if (key === 'damage') {
        shape(item, ['formula', 'damageType'], ['multiplyOnCrit'], '伤害');
        requireField(elements.includes(item.damageType), '请选择伤害类型');
        if (Object.hasOwn(item, 'multiplyOnCrit'))
          requireField(typeof item.multiplyOnCrit === 'boolean', '重击倍率开关应为布尔值');
        return {
          formula: formula(item.formula),
          damageType: item.damageType,
          multiplyOnCrit: item.multiplyOnCrit ?? check.kind === 'attack',
        };
      }
      const apply = key === 'applyStatuses';
      shape(item, ['statusId', 'trigger'], apply ? ['rounds'] : [], '状态');
      requireField(abilityStatuses.has(item.statusId), '请选择已登记的角色状态');
      const triggers =
        check.kind === 'attack' ? ['onHit', 'onCrit'] : check.kind === 'save' ? ['onSaveFail'] : ['always'];
      requireField(triggers.includes(item.trigger), '状态触发时机与判定方式不匹配');
      if (apply)
        requireField(
          item.rounds === null || isInteger(item.rounds, 1, MAX_STATUS_DURATION),
          '状态持续 1 到 ' + MAX_STATUS_DURATION + ' 轮'
        );
      return { statusId: item.statusId, trigger: item.trigger, ...(apply && { rounds: item.rounds }) };
    });
  }
  if (Object.hasOwn(effects, 'modifier')) {
    shape(effects.modifier, ['trigger', 'rounds', 'changes'], ['name', 'when', 'recipient'], '赋予被动');
    const { recipient = 'target' } = effects.modifier;
    requireField(recipient === 'target' || recipient === 'caster', '被动只能赋予目标或施放者');
    const { trigger, rounds } = effects.modifier;
    const allowed =
      check.kind === 'attack' ? ['onHit', 'onCrit'] : check.kind === 'save' ? ['onSaveFail'] : ['always'];
    requireField(allowed.includes(trigger), '限时属性的触发时机与判定不匹配');
    requireField(
      rounds === null || isInteger(rounds, 1, MAX_STATUS_DURATION),
      '请填写持续 1 至 ' + MAX_STATUS_DURATION + ' 轮'
    );
    requireField((result.applyStatuses?.length || 0) < 12, '请为限时属性预留一个状态位置');
    const { name = '附加被动', when = 'always' } = effects.modifier;
    const passive = parseRuleCard({
      version: 1,
      ruleset: 'pf1e',
      source: 'skill',
      name,
      when,
      enabled: true,
      changes: effects.modifier.changes,
    });
    requireField(
      passive.changes.every((m) => modifierNames.has(m.target)),
      '赋予的被动只支持通用属性，不能引用个人技能 ID'
    );
    result.modifier = {
      trigger,
      rounds,
      changes: passive.changes,
      ...(recipient === 'caster' && { recipient }),
      ...(effects.modifier.name !== undefined && { name: passive.name }),
      ...(when !== 'always' && { when }),
    };
  }
  if (Object.hasOwn(effects, 'healing')) {
    requireField(check.kind === 'none' && !result.damage, '治疗请使用无检定的独立技能');
    result.healing = formula(effects.healing);
  }
  requireField(Object.keys(result).length, '请至少指定一项伤害、治疗或状态效果');
  requireField(check.saveOutcome !== 'half' || result.damage, '豁免减半需要伤害，请改用豁免无效');
  return result;
}

function costFor(cost) {
  if (cost === undefined) return undefined;
  shape(cost, ['type', 'resourceId', 'amount'], [], '消耗');
  requireField(
    cost.type === 'resource' &&
      typeof cost.resourceId === 'string' &&
      /^[\p{L}\p{N}_.:-]{1,120}$/u.test(cost.resourceId) &&
      !['constructor', '__proto__', 'prototype'].includes(cost.resourceId) &&
      isInteger(cost.amount, 1, 99999),
    '请核对角色资源及消耗量'
  );
  return { type: 'resource', resourceId: cost.resourceId, amount: cost.amount };
}

// Ability cards compile to the existing ActionDefinition. Only the ruleset may
// produce attribute expressions. A custom ability cannot buy a named spell ID.
// Fixed, declarative operands only. Store the choice, never a value computed
// during import. In particular, a temporary ability bonus affects the next cast.
export const scalingAbilities = Object.freeze(
  Object.fromEntries(
    ['str', 'dex', 'con', 'int', 'wis', 'cha'].map((id) => [id, PF1E_STATUS_CHANGE_LABELS['system.attributes.' + id]])
  )
);
export const scalingLevels = Object.freeze({ full: '角色等级', half: '半级（向下取整）' });
export const scalingLabels = Object.freeze({ dc: '豁免 DC', damage: '首段伤害', healing: '治疗' });

function parseScaling(value, check, effects) {
  if (value === undefined) return;
  const available = Object.keys(scalingLabels).filter((key) =>
    key === 'dc' ? check.kind === 'save' : !!effects[key]
  );
  shape(value, [], available, '数值联动');
  requireField(Object.keys(value).length, '请选择一项要联动的数值');
  const result = {};
  for (const key of available) {
    if (!Object.hasOwn(value, key)) continue;
    shape(value[key], [], ['ability', 'level', 'levelCap', ...(key !== 'dc' ? ['dice'] : [])], scalingLabels[key]);
    const { ability, level, levelCap, dice } = value[key];
    if (ability !== undefined)
      requireField(typeof ability === 'string' && Object.hasOwn(scalingAbilities, ability), '请选择有效属性');
    if (level !== undefined)
      requireField(typeof level === 'string' && Object.hasOwn(scalingLevels, level), '请选择有效的等级算法');
    if (levelCap !== undefined)
      requireField(level && isInteger(levelCap, 1, 999), '等级加值上限要与等级算法一起设置，范围为 1 至 999');
    if (dice !== undefined) {
      shape(dice, ['perLevels', 'sides', 'maxDice'], [], '等级加骰');
      requireField(
        isInteger(dice.perLevels, 1, 999) &&
          isInteger(dice.sides, 2, DICE_LIMITS.maxSides) &&
          isInteger(dice.maxDice, 1, DICE_LIMITS.maxDicePerTerm),
        `每 1 至 999 级加一颗，骰面 2 至 ${DICE_LIMITS.maxSides}，最多追加 ${DICE_LIMITS.maxDicePerTerm} 颗`
      );
    }
    requireField(ability || level || dice, '请为' + scalingLabels[key] + '选择数值联动');
    result[key] = {
      ...(ability && { ability }),
      ...(level && { level }),
      ...(levelCap && { levelCap }),
      ...(dice && { dice: { perLevels: dice.perLevels, sides: dice.sides, maxDice: dice.maxDice } }),
    };
  }
  return result;
}

export function describeScaling(scaling) {
  return Object.entries(scaling || {})
    .map(
      ([key, { ability, level, levelCap, dice }]) =>
        scalingLabels[key] +
        ' 另加' +
        [
          ability && scalingAbilities[ability] + '调整值',
          level && scalingLevels[level] + (levelCap ? '（最多 +' + levelCap + '）' : ''),
          dice && `每 ${dice.perLevels} 级 1d${dice.sides}（最多 ${dice.maxDice} 颗）`,
        ]
          .filter(Boolean)
          .join('与')
    )
    .join('，');
}

function scaleAbility(action, scaling, derived) {
  const rank = derived.identity.level;
  for (const [key, { ability, level, levelCap, dice }] of Object.entries(scaling)) {
    const adjustment =
      (ability ? derived.abilities[ability].mod : 0) +
      (level ? Math.min(levelCap ?? Infinity, Math.floor(rank / (level === 'half' ? 2 : 1))) : 0);
    requireField(Number.isSafeInteger(adjustment), '无法读取角色属性或等级');
    if (key === 'dc') {
      action.check.dc += adjustment;
      requireField(action.check.dc > 0 && Number.isSafeInteger(action.check.dc), '联动后的豁免 DC 应为正整数');
    } else {
      const effect = key === 'damage' ? action.effects.damage[0] : action.effects.healing;
      if (dice) {
        const count = Math.min(dice.maxDice, Math.floor(rank / dice.perLevels));
        requireField(Number.isSafeInteger(count) && count >= 0, '无法读取角色等级');
        if (count) effect.formula = (effect.formula === '0' ? '' : effect.formula + '+') + count + 'd' + dice.sides;
      }
      effect.formula += signed(adjustment);
      try {
        parseDiceExpression(effect.formula);
      } catch {
        requireField(false, '联动后的骰式超出范围，请简化骰式或核对角色数值');
      }
    }
  }
}

export function scalingPreview(card, derived) {
  if (!card?.scaling || !derived) return '';
  try {
    const { action } = resolveAbilityProfile(card, () => derived);
    return (
      '当前 ' +
      derived.identity.level +
      ' 级 · ' +
      [
        card.scaling.dc && 'DC ' + action.check.dc,
        card.scaling.damage && '首段伤害 ' + action.effects.damage[0].formula,
        card.scaling.healing && '治疗 ' + action.effects.healing.formula,
      ]
        .filter(Boolean)
        .join(' · ')
    );
  } catch (error) {
    if (error.code !== 'invalid_rule_card') throw error;
    return '暂不可用 · ' + error.message;
  }
}

export function parseAbility(entry) {
  shape(
    entry,
    ['mode', 'type', 'id', 'name', 'rangeMeters', 'targeting', 'check', 'effects'],
    ['cost', 'scaling'],
    '自定义技能'
  );
  const { mode, type, id, rangeMeters } = entry;
  requireField(
    mode === 'active' && type === 'ability' && typeof id === 'string' && /^rc-[\p{L}\p{N}_-]{1,100}$/u.test(id),
    '自定义技能 ID 须以 rc- 开头并使用字母、数字、中文、横线或下划线'
  );
  requireField(
    typeof entry.name === 'string' &&
      entry.name.trim() &&
      entry.name.length <= 60 &&
      !/[\u0000-\u001f]/.test(entry.name),
    '请填写 1 到 60 字的技能名称'
  );
  const targeting = targetingFor(entry.targeting);
  requireField(
    targeting.mode === 'self' ? rangeMeters === 0 : distance(rangeMeters),
    '自身技能距离填 0，其他技能距离须为正数'
  );
  const check = checkFor(entry.check);
  const effects = effectsFor(entry.effects, check);
  const cost = costFor(entry.cost);
  const scaling = parseScaling(entry.scaling, check, effects);
  return {
    mode,
    type,
    id,
    name: entry.name.trim(),
    rangeMeters,
    targeting,
    check,
    effects,
    ...(cost && { cost }),
    ...(scaling && { scaling }),
  };
}

const durationOf = (rounds) =>
  rounds === null ? { indefinite: true } : { duration: { unit: 'rounds', value: rounds } };
export function abilityAction(card) {
  const { id, name, rangeMeters, targeting, check, effects, cost } = card;
  const attack = check.kind === 'attack';
  const base = check.attackType?.startsWith('ranged') ? '@combat.rangedAttack' : '@combat.meleeAttack';
  const ability = normalizeActionDefinition({
    id,
    name,
    category: attack ? 'attack' : 'ability',
    rangeMeters,
    targeting,
    check: attack ? { ...check, bonusFormula: base + signed(check.bonus) } : check,
    effects: {
      ...effects,
      applyStatuses: effects.applyStatuses?.map(({ rounds, ...op }) => ({ ...op, ...durationOf(rounds) })),
    },
    cost,
  });
  if (card.scaling) ability.cardScaling = structuredClone(card.scaling);
  if (effects.modifier) ability.cardModifier = structuredClone(effects.modifier);
  return ability;
}

export function resolveAbilityProfile(card, getDerived) {
  const action = abilityAction(card);
  if (card.scaling) scaleAbility(action, card.scaling, getDerived());
  const definition = abilityModifierDefinition(card);
  if (definition) {
    const { rounds, trigger } = card.effects.modifier;
    action.effects.applyStatuses.push({ statusId: definition.id, trigger, ...durationOf(rounds) });
  }
  const grantCaster = card.effects.modifier?.recipient === 'caster';
  return {
    action,
    definition,
    mode: 'automatic',
    grantCaster,
    gmNotes: grantCaster ? ['触发后将被动赋予施放者，多目标只赋予一次。'] : [],
  };
}

export const sameAction = (a, b) =>
  JSON.stringify(normalizeActionDefinition(a)) === JSON.stringify(normalizeActionDefinition(b)) &&
  JSON.stringify(a.cardModifier) === JSON.stringify(b.cardModifier) &&
  JSON.stringify(a.cardScaling) === JSON.stringify(b.cardScaling);

export function abilityFromAction(action) {
  if (!action.id?.startsWith('rc-')) return null;
  const { id, name, rangeMeters, targeting: t, check: c, effects: e, cost } = normalizeActionDefinition(action);
  const { mode } = t;
  const targeting = {
    mode,
    ...(mode !== 'self' && { includeAllies: t.includeAllies, includeSelf: t.includeSelf }),
    ...(['circle', 'cone', 'line', 'rect'].includes(mode) && { sizeMeters: t.sizeMeters }),
    ...(['rect', 'line'].includes(mode) && { widthMeters: t.widthMeters }),
    ...(mode === 'cone' && { angleDeg: t.angleDeg }),
    ...(mode === 'multi' && { maxTargets: t.maxTargets }),
  };
  const check = { kind: c.kind };
  if (c.kind === 'attack')
    Object.assign(check, {
      attackType: c.attackType,
      bonus: Number(c.bonusFormula.match(/[+-]\d+$/)?.[0] || 0),
      critThreatMin: c.critThreatMin,
      critMultiplier: c.critMultiplier,
    });
  if (c.kind === 'save') Object.assign(check, { saveAbility: c.saveAbility, dc: c.dc, saveOutcome: c.saveOutcome });
  const effects = {};
  if (action.cardModifier) effects.modifier = action.cardModifier;
  if (e.damage.length)
    effects.damage = e.damage.map(({ formula, damageType, multiplyOnCrit }) => ({
      formula,
      damageType,
      multiplyOnCrit,
    }));
  if (e.healing) effects.healing = e.healing.formula;
  if (e.applyStatuses.length)
    effects.applyStatuses = e.applyStatuses.map((s) => ({
      statusId: s.statusId,
      trigger: s.trigger,
      rounds: s.indefinite ? null : s.duration?.value,
    }));
  if (e.removeStatuses.length)
    effects.removeStatuses = e.removeStatuses.map(({ statusId, trigger }) => ({ statusId, trigger }));
  const resource =
    cost?.type === 'resource' ? { type: cost.type, resourceId: cost.resourceId, amount: cost.amount } : undefined;
  try {
    const card = parseAbility({
      mode: 'active',
      type: 'ability',
      id,
      name,
      rangeMeters,
      targeting,
      check,
      effects,
      cost: resource,
      scaling: action.cardScaling,
    });
    return sameAction(action, abilityAction(card)) ? card : null;
  } catch {
    return null;
  }
}
