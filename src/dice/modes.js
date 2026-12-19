import { rollDice } from './evaluator.js';

export const DICE_MODES = Object.freeze(['raw', 'high-roll', 'low-roll', 'infinite-horror']);

export const DICE_MODE_LABELS = Object.freeze({
  raw: '纯掷骰',
  'high-roll': '高者胜',
  'low-roll': '低者胜',
  'infinite-horror': '无限成功数',
});

function finiteNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function diceTermsOf(rollResult) {
  return (Array.isArray(rollResult?.terms) ? rollResult.terms : []).filter(term => term.kind === 'dice');
}

function modifierSumOf(rollResult) {
  return (Array.isArray(rollResult?.terms) ? rollResult.terms : [])
    .filter(term => term.kind === 'modifier')
    .reduce((sum, term) => sum + (Number(term.subtotal) || 0), 0);
}

function evaluateHighRoll(rollResult, target) {
  const d20Term = diceTermsOf(rollResult).find(term => term.sides === 20);
  const keptD20 = d20Term?.dice?.filter(die => die.kept) || [];
  const natural = keptD20.length === 1 ? keptD20[0].value : null;
  const critSuccess = natural === 20;
  const critFail = natural === 1;
  let outcome = null;
  let badge = null;
  let label = '纯总值';
  const details = [];

  if (natural !== null) details.push(`自然 ${natural}`);
  if (target !== null) {
    details.push(`目标 ${target}`);
    if (critSuccess) {
      outcome = 'critical_success';
      badge = 'critical_success';
      label = '自然 20 · 大成功';
    } else if (critFail) {
      outcome = 'critical_failure';
      badge = 'critical_failure';
      label = '自然 1 · 大失败';
    } else if (rollResult.total >= target) {
      outcome = 'success';
      badge = 'success';
      label = '成功';
    } else {
      outcome = 'failure';
      badge = 'failure';
      label = '失败';
    }
  } else if (critSuccess) {
    outcome = 'critical_success';
    badge = 'critical_success';
    label = '自然 20 · 大成功';
  } else if (critFail) {
    outcome = 'critical_failure';
    badge = 'critical_failure';
    label = '自然 1 · 大失败';
  }

  return {
    mode: 'high-roll',
    modeLabel: DICE_MODE_LABELS['high-roll'],
    target,
    threshold: null,
    outcome,
    badge,
    label,
    detail: details.join(' · '),
    natural,
    critSuccess,
    critFail,
    successCount: null,
    displayValue: rollResult.total,
  };
}

function evaluateLowRoll(rollResult, target) {
  const total = rollResult.total;
  const isD100Roll = diceTermsOf(rollResult).some(term => term.sides === 100);
  const critSuccess = isD100Roll && total === 1;
  const critFail = isD100Roll && (total === 100 || (target !== null && target < 50 && total >= 96));

  let outcome = null;
  let badge = null;
  let label = '纯总值';
  let thresholds = null;
  const details = [];

  if (target !== null) {
    const regular = Math.floor(target);
    const hard = Math.floor(target / 2);
    const extreme = Math.floor(target / 5);
    thresholds = { regular, hard, extreme };
    details.push(`常规≤${regular}`, `困难≤${hard}`, `极难≤${extreme}`);

    if (critSuccess) {
      outcome = 'critical_success';
      badge = 'critical_success';
      label = '大成功';
    } else if (critFail) {
      outcome = 'critical_failure';
      badge = 'critical_failure';
      label = '大失败';
    } else if (total <= extreme) {
      outcome = 'extreme_success';
      badge = 'extreme_success';
      label = '极难成功';
    } else if (total <= hard) {
      outcome = 'hard_success';
      badge = 'hard_success';
      label = '困难成功';
    } else if (total <= regular) {
      outcome = 'regular_success';
      badge = 'success';
      label = '常规成功';
    } else {
      outcome = 'failure';
      badge = 'failure';
      label = '失败';
    }
  } else if (critSuccess) {
    outcome = 'critical_success';
    badge = 'critical_success';
    label = '大成功';
  } else if (critFail) {
    outcome = 'critical_failure';
    badge = 'critical_failure';
    label = '大失败';
  }

  return {
    mode: 'low-roll',
    modeLabel: DICE_MODE_LABELS['low-roll'],
    target,
    threshold: null,
    outcome,
    badge,
    label,
    detail: details.join(' · '),
    thresholds,
    critSuccess,
    critFail,
    successCount: null,
    displayValue: total,
  };
}

function evaluateInfiniteHorror(rollResult, options = {}) {
  const target = finiteNumberOrNull(options.target);
  const rawThreshold = finiteNumberOrNull(options.threshold);
  const threshold = rawThreshold !== null ? Math.max(2, Math.min(10, Math.floor(rawThreshold))) : 7;
  const explodeOnTen = options.explodeOnTen === true;
  const extraSuccessOnTen = options.extraSuccessOnTen === true;

  const diceTerms = diceTermsOf(rollResult);
  const d10Terms = diceTerms.filter(term => term.sides === 10);

  if (rollResult.isSuccessCount) {
    const successCount = rollResult.total;
    const outcome = target !== null ? (successCount >= target ? 'success' : 'failure') : 'success_pool';
    const badge = target !== null ? (successCount >= target ? 'success' : 'failure') : 'info';
    const label = target !== null ? (successCount >= target ? `${successCount} 成功 · 达标` : `${successCount} 成功 · 未达标`) : `${successCount} 成功`;
    const details = ['使用公式内成功数条件'];
    if (target !== null) details.push(`需要 ${target} 成功`);
    return {
      mode: 'infinite-horror',
      modeLabel: DICE_MODE_LABELS['infinite-horror'],
      target,
      threshold,
      explodeOnTen,
      extraSuccessOnTen,
      outcome,
      badge,
      label,
      detail: details.join(' · '),
      critSuccess: false,
      critFail: false,
      successCount,
      displayValue: successCount,
    };
  }

  // 非 d10 池（如 5d5、2d6+3）不强行按 d10>=7 算成 0 成功，退回总值展示。
  if (!d10Terms.length) {
    return {
      mode: 'infinite-horror',
      modeLabel: DICE_MODE_LABELS['infinite-horror'],
      target,
      threshold,
      explodeOnTen,
      extraSuccessOnTen,
      outcome: null,
      badge: 'info',
      label: `总值 ${rollResult.total}`,
      detail: '非 d10 骰池 · 显示原始总值',
      critSuccess: false,
      critFail: false,
      successCount: null,
      displayValue: rollResult.total,
    };
  }

  let successCount = 0;
  let bonusTens = 0;
  for (const term of d10Terms) {
    if (term.isSuccessCount) {
      successCount += term.subtotal;
      continue;
    }
    for (const die of term.dice || []) {
      if (!die.active) continue;
      if (die.value >= threshold) {
        die.success = true;
        successCount += term.sign < 0 ? -1 : 1;
        if (extraSuccessOnTen && die.value === 10) {
          bonusTens += term.sign < 0 ? -1 : 1;
        }
      } else {
        die.success = false;
      }
    }
  }
  const modifier = modifierSumOf(rollResult);
  successCount = successCount + bonusTens + modifier;

  const details = [`阈值 d10≥${threshold}`];
  if (explodeOnTen) details.push('10 重骰');
  if (extraSuccessOnTen) details.push('10 双成功');
  if (modifier !== 0) details.push(`修正 ${modifier > 0 ? '+' : ''}${modifier}`);
  if (target !== null) details.push(`目标 ${target} 成功`);

  const allBotch = d10Terms.every(term => (term.dice || []).every(die => !die.active || die.value === 1)) && successCount <= 0;
  let outcome = 'success_pool';
  let badge = 'info';
  let label = `${successCount} 成功`;
  if (allBotch) {
    outcome = 'critical_failure';
    badge = 'critical_failure';
    label = `${successCount} 成功 · 大失败`;
  } else if (target !== null) {
    if (successCount >= target) {
      outcome = 'success';
      badge = 'success';
      label = `${successCount} 成功 · 通过`;
    } else {
      outcome = 'failure';
      badge = 'failure';
      label = `${successCount} 成功 · 失败`;
    }
  }

  return {
    mode: 'infinite-horror',
    modeLabel: DICE_MODE_LABELS['infinite-horror'],
    target,
    threshold,
    explodeOnTen,
    extraSuccessOnTen,
    outcome,
    badge,
    label,
    detail: details.join(' · '),
    critSuccess: false,
    critFail: allBotch,
    successCount,
    displayValue: successCount,
  };
}

/**
 * 对 RollResult 执行规则感知结算（不重新掷骰）。
 */
export function evaluateDiceCheck(rollResult, options = {}) {
  const mode = DICE_MODES.includes(options.mode) ? options.mode : 'raw';
  const target = finiteNumberOrNull(options.target);
  if (mode === 'high-roll') return evaluateHighRoll(rollResult, target);
  if (mode === 'low-roll') return evaluateLowRoll(rollResult, target);
  if (mode === 'infinite-horror') return evaluateInfiniteHorror(rollResult, options);
  return {
    mode: 'raw',
    modeLabel: DICE_MODE_LABELS.raw,
    target: null,
    threshold: null,
    outcome: null,
    badge: null,
    label: '',
    detail: '',
    critSuccess: false,
    critFail: false,
    successCount: null,
    displayValue: rollResult.total,
  };
}

export function resolveDiceMode(requestedMode, ruleset) {
  if (requestedMode && requestedMode !== 'auto' && DICE_MODES.includes(requestedMode)) {
    return requestedMode;
  }
  const rulesetMode = ruleset?.dice?.defaultMode;
  return DICE_MODES.includes(rulesetMode) ? rulesetMode : 'raw';
}

export function formatRollSummary(rollResult, { label = '', blind = false } = {}) {
  const prefix = label ? `${label} · ` : '';
  const blindTag = blind ? '[暗骰] ' : '';
  const evaluation = rollResult.evaluation;
  const diceDetail = rollResult.rolls?.length ? ` [${rollResult.rolls.join(', ')}]` : '';
  if (evaluation?.successCount !== null && evaluation?.successCount !== undefined) {
    const verdict = evaluation.label ? ` → ${evaluation.label}` : '';
    return `${blindTag}${prefix}${rollResult.normalized}${diceDetail}${verdict}`;
  }
  const verdict = evaluation?.label ? `（${evaluation.label}）` : '';
  return `${blindTag}${prefix}${rollResult.normalized}${diceDetail} = ${rollResult.total}${verdict}`;
}

/**
 * 结合当前规则集执行完整的「解析 → 掷骰 → 规则结算」。
 */
export function rollWithRules(rawExpression, {
  ruleset = null,
  mode = 'auto',
  target = null,
  threshold = null,
  explodeOnTen = false,
  extraSuccessOnTen = false,
  rng = undefined,
} = {}) {
  const resolvedMode = resolveDiceMode(mode, ruleset);
  const useCustomRulesetEvaluator = (mode === 'auto' || !mode || mode === ruleset?.dice?.defaultMode)
    && typeof ruleset?.dice?.evaluateCheck === 'function';
  const effectiveThreshold = finiteNumberOrNull(threshold) ?? finiteNumberOrNull(ruleset?.dice?.defaultThreshold) ?? 7;

  const rollResult = rollDice(rawExpression, {
    ...(rng ? { rng } : {}),
    explodeOnTen: resolvedMode === 'infinite-horror' && explodeOnTen === true,
  });

  const evaluationOptions = {
    mode: resolvedMode,
    target: finiteNumberOrNull(target),
    threshold: effectiveThreshold,
    explodeOnTen: explodeOnTen === true,
    extraSuccessOnTen: extraSuccessOnTen === true,
  };
  const evaluation = useCustomRulesetEvaluator
    ? ruleset.dice.evaluateCheck(rollResult, evaluationOptions)
    : evaluateDiceCheck(rollResult, evaluationOptions);

  rollResult.evaluation = evaluation;
  return rollResult;
}
