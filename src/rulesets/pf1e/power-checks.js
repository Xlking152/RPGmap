import { skillKey } from './careers.js';
import { rollDice } from '../../dice/evaluator.js';
import { namedSkillId, skillPaths } from './skill-checks.js';

const signed = (value) => (value > 0 ? '+' + value : value < 0 ? String(value) : '');
export const allSkillPaths = [...skillPaths.keys()].filter((id) => !skillPaths.get(id).purpose);
const needTraining = new Set([
  'disableDevice',
  'handleAnimal',
  'linguistics',
  'spellcraft',
  'useMagicDevice',
  'sleightOfHand',
]);
const die = (label, bonus, dice = '2d20kh1') => ({ label, bonus, expression: dice + signed(bonus) });

// Only the ID goes back over the wire. Rebuild all bonuses on the authority,
// including ranks, variant uses, ability substitution and active penalties.
export function powerChecks(mode, stats, selected) {
  const options = [];
  const add = (id, label, value, dice) =>
    options.push({ id, name: label + ' ' + (value >= 0 ? '+' : '') + value, ...die(label, value, dice) });
  if (mode === 'dream') {
    for (const s of stats.checks.saves) add(s.id, s.name, s.totalBonus);
    return options;
  }
  if (mode === 'any' || mode === 'logic') {
    for (const a of stats.attributes) {
      if (mode === 'logic' && a.id !== 'int') continue;
      add('ability-' + a.id, a.name + '检定', a.mod - (stats.health.negativeLevels || 0));
    }
  }
  for (const s of stats.checks.skills) {
    const key = namedSkillId(s);
    if ((mode === 'logic' && s.ability !== 'int') || (mode === 'untrained' && s.ranks > 0)) continue;
    if (mode === 'insight' && key !== 'senseMotive') continue;
    if (mode === 'alchemy' && (key !== 'craft' || !/炼金/.test(s.name))) continue;
    if (
      mode === 'lore' &&
      (!key?.startsWith('knowledge') || (s.id !== selected && skillKey(s.name) !== skillKey(selected)))
    )
      continue;
    if (mode !== 'lore' && !s.ranks && !s.allowUntrained && needTraining.has(key)) continue;
    for (const use of [s, ...(s.uses || [])]) {
      const id = 'skill-' + s.id + (s === use ? '' : ':' + use.id);
      const label = s.name + (s === use ? '' : ' · ' + use.label);
      const trait = Math.max(
        0,
        ...(use.calculation?.activeBonuses || []).filter((b) => b.bonusType === 'trait').map((b) => b.value)
      );
      if (mode === 'lore' || mode === 'alchemy') {
        const amount = mode === 'alchemy' ? stats.abilities.cha.mod : s.ranks ? 2 : 0;
        add(id, label, use.total + Math.max(0, amount - trait), '1d20');
      } else if (mode === 'insight') add(id, label + ' · 评估气氛', use.total, '2d20kl1');
      else add(id, label, use.total);
    }
  }
  return options;
}

export function configurePowerCheck(profile, mode, stats, choice, learned) {
  const list = powerChecks(mode, stats, learned);
  profile.effectOptions = list.map(({ id, name }) => ({ id, name }));
  if (!list.length) profile.gmNotes.push('当前没有适用的检定，请先在角色卡登记相关技能。');
  const selected = list.find((o) => o.id === choice) || (choice == null && list.length === 1 ? list[0] : null);
  if (selected) {
    profile.effectChoice = selected.id;
    profile.powerCheck = selected;
  }
}

export function rollPowerCheck(row, spec, rng) {
  const roll = rollDice(spec.expression, { rng });
  const natural = roll.keptRolls[0];
  const hit =
    spec.dc == null || (spec.attack && (natural === 20 || natural === 1) ? natural === 20 : roll.total >= spec.dc);
  row.check = {
    kind: 'skill',
    label: spec.label,
    roll,
    hit,
    natural,
    total: roll.total,
    modifier: spec.bonus,
    ...(spec.dc != null && { targetValue: spec.dc, outcome: hit ? 'success' : 'failure' }),
  };
  if (!hit) {
    row.applyStatuses = [];
    if (spec.craft && roll.total <= spec.dc - 5) {
      row.check.label += ' · 低于 DC 至少 5 点，核对诅咒物品';
      row.check.outcome = 'cursed';
    }
  }
}
