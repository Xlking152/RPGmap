import { rollDice } from '../../dice/evaluator.js';
import { activeFeatures, hasFeat } from './gear.js';
import { creatureKind } from './creatures.js';

export function criticalChoices(actor) {
  const options = activeFeatures(actor?.system)
    .filter((f) => f.rule.critical)
    .map((f) => f.rule.name);
  return { options, max: hasFeat(actor, '重击熟稔') ? 2 : 1 };
}

export function selectCritical(actor, chosen) {
  const { options, max } = criticalChoices(actor);
  if (chosen === undefined) return options.slice(0, max);
  if (
    !Array.isArray(chosen) ||
    chosen.length > max ||
    new Set(chosen).size !== chosen.length ||
    ![...chosen].every((name) => options.includes(name))
  ) {
    throw Object.assign(new Error('请从已启用的重击专长中选择至多 ' + max + ' 项'), {
      code: 'invalid_weapon_options',
    });
  }
  return chosen;
}

export function resolveCritical({ selected, check, action, target, defense, effects, combat, rng, save }) {
  const statuses = [];
  const active = new Set(effects.filter((f) => f.enabled !== false).map((f) => f.definitionId));
  const d4 = () => rollDice('1d4', { rng }).total;
  const mechanical = ['undead', 'construct'].includes(creatureKind(target));
  for (const name of selected) {
    const entry = { name };
    (check.criticalEffects ||= []).push(entry);
    const resisted = () => {
      entry.save = save(10 + (combat.bab || 0));
      return entry.save.saveSucceeded;
    };
    const put = (id, n) => {
      entry.statusId = 'pf1e-' + id;
      entry.rounds = n ?? null;
      statuses.push({
        statusId: entry.statusId,
        stacks: 1,
        trigger: 'onCrit',
        note: name,
        ...(n ? { duration: { unit: 'rounds', value: n } } : { indefinite: true }),
      });
    };
    const has = (id) => active.has('pf1e-' + id);
    if (name === '流血重击') {
      if (!mechanical && /挥砍|穿刺|斩击|slashing|piercing/i.test(action.effects.damage[0]?.damageType))
        put('bleeding-critical');
    } else if (name === '摔绊重击') {
      if (action.check.attackType === 'melee' && check.confirmTotal > defense.cmd) put('prone');
    } else if (name === '致盲重击' && !has('blinded')) {
      if (resisted()) put('dazzled', d4());
      else put('blinded');
    } else if (name === '致聋重击' && !has('deafened')) put('deafened', resisted() ? 1 : null);
    else if (name === '震慑重击' && !mechanical) put(resisted() ? 'staggered' : 'stunned', d4());
    else if (name === '恍惚重击') put('staggered', resisted() ? 1 : d4() + 1);
    else if (name === '致跛重击') put('lame', resisted() ? d4() : 10);
    else if (name === '恶心重击') put('sickened', 10);
    else if (!mechanical && !has('exhausted')) {
      if (name === '疲乏重击' && !has('fatigued')) put('fatigued');
      if (name === '力竭重击') put('exhausted');
    }
    if (!entry.statusId) entry.skipped = true;
    check.label += ' · ' + name + (entry.save ? '（' + entry.save.label + '）' : entry.skipped ? '（条件不符）' : '');
  }
  return statuses;
}
