import { formatRollSummary, parseDiceExpression, rollWithRules } from './index.js';

const normalized = value => String(value ?? '').trim().replace(/(检定|豁免)$/u, '').toLowerCase();

export function actorChecks(actor, ruleset, context = {}) {
  const sheet = ruleset?.actor?.presentation?.describeSheet?.(actor, context);
  const rolls = new Map();
  const seen = new WeakSet();
  function visit(entry) {
    if (!entry || typeof entry !== 'object' || seen.has(entry)) return;
    seen.add(entry);
    const spec = entry.roll;
    if (spec?.label && spec.expression && !rolls.has(normalized(spec.label))) {
      rolls.set(normalized(spec.label), spec);
    }
    for (const value of Object.values(entry)) visit(value);
  }
  visit(sheet);
  return rolls;
}

export function groupCheck(participants, ruleset, { formula, check, dc, rng, fear = false } = {}) {
  const expression = String(formula ?? '').trim();
  const label = String(check ?? '').trim();
  const target = dc == null || String(dc).trim() === '' ? null : Number(dc);
  if (!participants?.length || participants.length > 32) throw new Error('请选择 1 至 32 名参与者');
  if (Boolean(expression) === Boolean(label)) throw new Error('请填写一项检定名称或一个骰式');
  if (target !== null && !Number.isFinite(target)) throw new Error('难度必须是数字');
  const alias = ruleset?.actor?.ruleCards ? new Map([['ref', '反射'], ['fort', '强韧'], ['will', '意志']]) : new Map();
  const key = alias.get(normalized(label)) || normalized(label);
  const planned = participants.map(({ actor, name = actor?.name, tokenId, effects }) => {
    const spec = expression ? { expression, mode: 'auto' } : actorChecks(actor, ruleset, { effects, fear }).get(key);
    if (!spec) throw new Error((name || '角色') + ' 未配置「' + label + '」检定');
    parseDiceExpression(spec.expression);
    return { name, tokenId, spec };
  });
  const results = planned.map(({ name, tokenId, spec }) => {
    const roll = rollWithRules(spec.expression, { ...spec, ruleset, target, rng });
    return { name, tokenId, total: roll.total, evaluation: roll.evaluation, summary: formatRollSummary(roll, { label: name }) };
  });
  const heading = '团体检定 · ' + (label || expression) + (target == null ? '' : ' · DC ' + target);
  return { text: [heading, ...results.map(result => result.summary)].join('\n'), results };
}
