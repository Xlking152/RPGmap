import { DICE_LIMITS, formatDiceTerm, parseDiceExpression } from './parser.js';

function defaultRng(min, maxExclusive) {
  const span = maxExclusive - min;
  if (!Number.isInteger(span) || span <= 0) throw new Error('Invalid RNG bounds');
  if (span === 1) return min;
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buffer = new Uint32Array(1);
    const maxRange = 0x1_0000_0000;
    const limit = maxRange - (maxRange % span);
    let sample;
    do {
      cryptoObj.getRandomValues(buffer);
      sample = buffer[0];
    } while (sample >= limit);
    return min + (sample % span);
  }
  return min + Math.floor(Math.random() * span);
}

function compareValue(value, op, target) {
  if (op === '>=') return value >= target;
  if (op === '>') return value > target;
  if (op === '<=') return value <= target;
  if (op === '<') return value < target;
  return value === target;
}

function roundResult(value) {
  if (!Number.isFinite(value)) throw Object.assign(new Error('掷骰结果超出有效数值范围'), { code: 'invalid_dice_expression' });
  if (Math.abs(value - Math.round(value)) < 1e-9) return Math.round(value);
  return Number(value.toFixed(4));
}

function applyKeepDrop(dice, modifiers) {
  const indexed = dice.map((die, index) => ({ index, value: die.value }));
  const sortedAsc = [...indexed].sort((a, b) => a.value - b.value || a.index - b.index);
  const sortedDesc = [...indexed].sort((a, b) => b.value - a.value || a.index - b.index);

  for (const mod of modifiers) {
    if (mod.type === 'kh') {
      const keepCount = Math.min(mod.count, dice.length);
      const keepIndices = new Set(sortedDesc.slice(0, keepCount).map(item => item.index));
      dice.forEach((die, index) => {
        if (!keepIndices.has(index)) {
          die.active = false;
          die.kept = false;
          die.dropped = true;
        }
      });
    } else if (mod.type === 'kl') {
      const keepCount = Math.min(mod.count, dice.length);
      const keepIndices = new Set(sortedAsc.slice(0, keepCount).map(item => item.index));
      dice.forEach((die, index) => {
        if (!keepIndices.has(index)) {
          die.active = false;
          die.kept = false;
          die.dropped = true;
        }
      });
    } else if (mod.type === 'dh') {
      const activeDesc = sortedDesc.filter(item => dice[item.index].active);
      const dropCount = Math.min(mod.count, activeDesc.length);
      for (let i = 0; i < dropCount; i += 1) {
        const die = dice[activeDesc[i].index];
        die.active = false;
        die.kept = false;
        die.dropped = true;
      }
    } else if (mod.type === 'dl') {
      const activeAsc = sortedAsc.filter(item => dice[item.index].active);
      const dropCount = Math.min(mod.count, activeAsc.length);
      for (let i = 0; i < dropCount; i += 1) {
        const die = dice[activeAsc[i].index];
        die.active = false;
        die.kept = false;
        die.dropped = true;
      }
    }
  }
}

function evaluateDiceNode(node, sign, context) {
  const modifiers = (node.modifiers || []).map(mod => ({ ...mod }));
  if (context.explodeOnTen && node.sides === 10 && !modifiers.some(mod => mod.type === 'x')) {
    modifiers.push({ type: 'x', op: '=', target: 10 });
  }
  const explodeMod = modifiers.find(mod => mod.type === 'x') || null;
  const successMod = modifiers.find(mod => mod.type === 'cs') || null;

  const dice = [];
  let explosions = 0;
  let capped = false;

  const rollOne = (isExplodedRoll = false) => {
    context.totalDiceRolled += 1;
    if (context.totalDiceRolled > DICE_LIMITS.maxTotalDiceRolled) {
      throw Object.assign(new Error(`单次掷骰总颗数超过上限（${DICE_LIMITS.maxTotalDiceRolled}）`), { code: 'dice_limit_exceeded' });
    }
    const value = context.rng(1, node.sides + 1);
    const die = {
      value,
      active: true,
      kept: true,
      dropped: false,
      exploded: false,
      isExplodedRoll,
      success: false,
      critSuccess: value === node.sides,
      critFail: value === 1,
    };
    dice.push(die);
    return die;
  };

  for (let i = 0; i < node.count; i += 1) {
    let current = rollOne(false);
    while (explodeMod && compareValue(current.value, explodeMod.op, explodeMod.target)) {
      if (explosions >= DICE_LIMITS.maxExplosionsPerTerm) {
        capped = true;
        break;
      }
      current.exploded = true;
      explosions += 1;
      current = rollOne(true);
    }
  }

  const keepDropMods = modifiers.filter(mod => ['kh', 'kl', 'dh', 'dl'].includes(mod.type));
  if (keepDropMods.length > 0) {
    applyKeepDrop(dice, keepDropMods);
  }

  let rawTotal = 0;
  if (successMod) {
    for (const die of dice) {
      if (die.active && compareValue(die.value, successMod.op, successMod.target)) {
        die.success = true;
        rawTotal += 1;
      }
    }
  } else {
    for (const die of dice) {
      if (die.active) rawTotal += die.value;
    }
  }

  const rolls = dice.map(die => die.value);
  const keptRolls = dice.filter(die => die.kept).map(die => die.value);
  const term = {
    kind: 'dice',
    sign,
    expression: formatDiceTerm({ count: node.count, sides: node.sides, modifiers }),
    count: node.count,
    sides: node.sides,
    modifiers,
    dice,
    rolls,
    keptRolls,
    explodedCount: explosions,
    capped,
    isSuccessCount: Boolean(successMod),
    subtotal: sign * rawTotal,
  };
  context.terms.push(term);
  return rawTotal;
}

function canFlattenAdditive(node) {
  if (node.kind === 'number' || node.kind === 'dice') return true;
  if (node.kind === 'unary' && (node.operator === '+' || node.operator === '-')) {
    return canFlattenAdditive(node.operand);
  }
  if (node.kind === 'binary' && (node.operator === '+' || node.operator === '-')) {
    return canFlattenAdditive(node.left) && canFlattenAdditive(node.right);
  }
  return false;
}

function evaluateNode(node, sign, context, topLevelAdditive) {
  if (node.kind === 'number') {
    if (topLevelAdditive) {
      context.terms.push({
        kind: 'modifier',
        sign,
        expression: String(node.value),
        value: node.value,
        subtotal: sign * node.value,
      });
    }
    return node.value;
  }

  if (node.kind === 'dice') {
    return evaluateDiceNode(node, topLevelAdditive ? sign : 1, context);
  }

  if (node.kind === 'unary') {
    const innerSign = node.operator === '-' ? -sign : sign;
    const val = evaluateNode(node.operand, innerSign, context, topLevelAdditive);
    return topLevelAdditive ? val : (node.operator === '-' ? -val : val);
  }

  if (node.operator === '+' || node.operator === '-') {
    const leftVal = evaluateNode(node.left, sign, context, topLevelAdditive);
    const rightSign = node.operator === '-' ? -sign : sign;
    const rightVal = evaluateNode(node.right, rightSign, context, topLevelAdditive);
    if (topLevelAdditive) {
      // 当最外层扁平化时，subtotal 已带符号，返回总和需由外层按 terms 汇总。
      return 0;
    }
    return node.operator === '+' ? leftVal + rightVal : leftVal - rightVal;
  }

  const leftVal = evaluateNode(node.left, 1, context, false);
  const rightVal = evaluateNode(node.right, 1, context, false);
  if (node.operator === '*') return leftVal * rightVal;
  if (rightVal === 0) {
    throw Object.assign(new Error('掷骰公式不能除以 0'), { code: 'invalid_dice_expression' });
  }
  return leftVal / rightVal;
}

/**
 * 解析并求值通用掷骰公式，输出结构化 RollResult。
 * rng 签名为 (min, maxExclusive) => integer，与 node:crypto.randomInt 完全一致。
 */
export function rollDice(rawExpression, { rng = defaultRng, explodeOnTen = false } = {}) {
  const parsed = parseDiceExpression(rawExpression);
  const context = {
    rng,
    explodeOnTen: explodeOnTen === true,
    terms: [],
    totalDiceRolled: 0,
  };
  const flattened = canFlattenAdditive(parsed.ast);
  let total;
  if (flattened) {
    evaluateNode(parsed.ast, 1, context, true);
    total = context.terms.reduce((sum, term) => sum + term.subtotal, 0);
  } else {
    total = evaluateNode(parsed.ast, 1, context, false);
  }
  total = roundResult(total);

  const diceTerms = context.terms.filter(term => term.kind === 'dice');
  const rolls = diceTerms.flatMap(term => term.rolls);
  const keptRolls = diceTerms.flatMap(term => term.keptRolls);
  const isSuccessCount = diceTerms.length > 0 && diceTerms.every(term => term.isSuccessCount);

  return {
    expression: parsed.expression,
    normalized: parsed.normalized,
    isSuccessCount,
    total,
    rolls,
    keptRolls,
    terms: context.terms,
    evaluation: null,
  };
}
