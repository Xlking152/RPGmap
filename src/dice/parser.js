const MAX_EXPRESSION_LENGTH = 200;
const MAX_DICE_PER_TERM = 100;
const MAX_SIDES = 1000;
const MAX_MODIFIER_VALUE = 1_000_000;
const MAX_TOKENS = 128;
const MAX_AST_DEPTH = 24;
const MAX_TERMS = 24;

export const DICE_LIMITS = Object.freeze({
  maxExpressionLength: MAX_EXPRESSION_LENGTH,
  maxDicePerTerm: MAX_DICE_PER_TERM,
  maxSides: MAX_SIDES,
  maxModifierValue: MAX_MODIFIER_VALUE,
  maxTotalDiceRolled: 500,
  maxExplosionsPerTerm: 50,
  maxTerms: MAX_TERMS,
});

function diceError(message, code = 'invalid_dice_expression') {
  return Object.assign(new Error(message), { code });
}

function parseOperator(source, state) {
  const pair = source.slice(state.pos, state.pos + 2);
  if (pair === '>=' || pair === '<=' || pair === '==') {
    state.pos += 2;
    return pair === '==' ? '=' : pair;
  }
  const ch = source[state.pos];
  if (ch === '>' || ch === '<' || ch === '=') {
    state.pos += 1;
    return ch;
  }
  return null;
}

function readDigits(source, state) {
  const start = state.pos;
  while (state.pos < source.length && source[state.pos] >= '0' && source[state.pos] <= '9') {
    state.pos += 1;
  }
  return source.slice(start, state.pos);
}

function formatComparisonModifier(type, op, target) {
  return `${type}${op}${target}`;
}

function parseDiceModifiers(source, state, count, sides) {
  const modifiers = [];
  const seenKeep = new Set();
  let hasExplode = false;
  let hasSuccess = false;

  while (state.pos < source.length) {
    const rest = source.slice(state.pos).toLowerCase();
    const keepMatch = /^(kh|kl|dh|dl)/.exec(rest);
    if (keepMatch) {
      const type = keepMatch[1];
      if (seenKeep.size > 0 && (seenKeep.has(type) || (seenKeep.has('kh') || seenKeep.has('kl')) && (type === 'kh' || type === 'kl'))) {
        throw diceError(`重复或冲突的保留/丢弃修饰符：${type}`);
      }
      state.pos += type.length;
      const digits = readDigits(source, state);
      const amount = digits ? Number(digits) : 1;
      if (!Number.isInteger(amount) || amount < 1 || amount > MAX_DICE_PER_TERM) {
        throw diceError(`保留/丢弃数量必须在 1–${MAX_DICE_PER_TERM} 之间：${type}${digits}`);
      }
      seenKeep.add(type);
      modifiers.push({ type, count: amount });
      continue;
    }

    if (rest.startsWith('cs')) {
      if (hasSuccess) throw diceError('同一骰组只能包含一个成功数修饰符（cs）');
      state.pos += 2;
      const op = parseOperator(source, state) || '>=';
      const digits = readDigits(source, state);
      if (!digits) throw diceError('成功数修饰符（cs）必须指定目标阈值，例如 cs>=7');
      const target = Number(digits);
      if (!Number.isSafeInteger(target) || target < 0 || target > MAX_SIDES) {
        throw diceError(`成功数阈值超出范围：cs${op}${digits}`);
      }
      hasSuccess = true;
      modifiers.push({ type: 'cs', op, target });
      continue;
    }

    if (rest.startsWith('x')) {
      if (hasExplode) throw diceError('同一骰组只能包含一个爆骰修饰符（x）');
      state.pos += 1;
      const op = parseOperator(source, state);
      const digits = readDigits(source, state);
      if (op && !digits) throw diceError(`爆骰修饰符（x${op}）缺少目标点数`);
      const target = digits ? Number(digits) : sides;
      const resolvedOp = op || '=';
      if (!Number.isSafeInteger(target) || target < 1 || target > sides) {
        throw diceError(`爆骰目标点数必须在 1–${sides} 之间：x${resolvedOp}${digits || target}`);
      }
      hasExplode = true;
      modifiers.push({ type: 'x', op: resolvedOp, target });
      continue;
    }

    break;
  }

  // 防御：如果有 kh/kl/dh/dl 与 cs 混用，保留顺序记录即可。
  return modifiers;
}

function tokenize(expression) {
  if (typeof expression !== 'string') throw diceError('骰子表达式必须是字符串');
  const original = expression.trim();
  if (!original) throw diceError('骰子表达式不能为空');
  if (original.length > MAX_EXPRESSION_LENGTH) {
    throw diceError(`骰子表达式长度不能超过 ${MAX_EXPRESSION_LENGTH} 个字符`);
  }
  const compact = original.replace(/\s+/g, '');
  const state = { pos: 0 };
  const tokens = [];

  while (state.pos < compact.length) {
    if (tokens.length >= MAX_TOKENS) throw diceError('骰子表达式过长或项数过多');
    const ch = compact[state.pos];
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '(' || ch === ')') {
      tokens.push({ type: 'op', value: ch });
      state.pos += 1;
      continue;
    }

    const numStart = state.pos;
    const digits = readDigits(compact, state);
    const nextChar = compact[state.pos];

    if (nextChar === 'd' || nextChar === 'D') {
      const count = digits ? Number(digits) : 1;
      if (!Number.isInteger(count) || count < 1 || count > MAX_DICE_PER_TERM) {
        throw diceError(`骰子数量必须在 1–${MAX_DICE_PER_TERM} 之间：${digits || 1}d`);
      }
      state.pos += 1;
      const sidesDigits = readDigits(compact, state);
      if (!sidesDigits) {
        throw diceError(`无效的骰子表达式（缺少面数）：「${original}」`);
      }
      const sides = Number(sidesDigits);
      if (!Number.isInteger(sides) || sides < 2 || sides > MAX_SIDES) {
        throw diceError(`骰子面数必须在 2–${MAX_SIDES} 之间：d${sidesDigits}`);
      }
      const modifiers = parseDiceModifiers(compact, state, count, sides);
      const rawText = compact.slice(numStart, state.pos).toLowerCase();
      tokens.push({
        type: 'dice',
        count,
        sides,
        modifiers,
        raw: rawText,
        normalized: `${count}d${sides}${modifiers.map(mod => {
          if (mod.type === 'cs' || mod.type === 'x') return formatComparisonModifier(mod.type, mod.op, mod.target);
          return `${mod.type}${mod.count === 1 ? '1' : mod.count}`;
        }).join('')}`,
      });
      continue;
    }

    if (digits) {
      const value = Number(digits);
      if (!Number.isSafeInteger(value) || value > MAX_MODIFIER_VALUE) {
        throw diceError(`修正值超出范围：${digits}`);
      }
      tokens.push({ type: 'number', value, raw: digits });
      continue;
    }

    throw diceError(`无效的骰子表达式：「${original}」`);
  }

  return { original, compact, tokens };
}

export function formatDiceTerm(term) {
  const modText = (term.modifiers || []).map(mod => {
    if (mod.type === 'cs' || mod.type === 'x') return formatComparisonModifier(mod.type, mod.op, mod.target);
    return `${mod.type}${mod.count}`;
  }).join('');
  return `${term.count}d${term.sides}${modText}`;
}

export function formatAst(node, parentPrecedence = 0) {
  if (node.kind === 'number') return String(node.value);
  if (node.kind === 'dice') return formatDiceTerm(node);
  if (node.kind === 'unary') {
    const inner = formatAst(node.operand, 3);
    return node.operator === '-' ? `-${inner}` : inner;
  }
  const precedence = node.operator === '+' || node.operator === '-' ? 1 : 2;
  const left = formatAst(node.left, precedence);
  const right = formatAst(node.right, precedence + (node.operator === '-' || node.operator === '/' ? 1 : 0));
  const combined = `${left}${node.operator}${right}`;
  return precedence < parentPrecedence ? `(${combined})` : combined;
}

export function parseDiceExpression(rawExpression) {
  const { original, tokens } = tokenize(rawExpression);
  let index = 0;
  let termCount = 0;

  const peek = () => tokens[index] || null;
  const consume = () => tokens[index++] || null;

  function parseAdd(depth) {
    if (depth > MAX_AST_DEPTH) throw diceError('骰子表达式括号嵌套过深');
    let left = parseMul(depth);
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const operator = consume().value;
      const right = parseMul(depth);
      left = { kind: 'binary', operator, left, right };
    }
    return left;
  }

  function parseMul(depth) {
    if (depth > MAX_AST_DEPTH) throw diceError('骰子表达式括号嵌套过深');
    let left = parseUnary(depth);
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const operator = consume().value;
      const right = parseUnary(depth);
      if (operator === '/' && right.kind === 'number' && right.value === 0) {
        throw diceError('掷骰公式不能除以 0');
      }
      left = { kind: 'binary', operator, left, right };
    }
    return left;
  }

  function parseUnary(depth) {
    if (depth > MAX_AST_DEPTH) throw diceError('骰子表达式括号嵌套过深');
    if (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const operator = consume().value;
      const operand = parseUnary(depth + 1);
      return { kind: 'unary', operator, operand };
    }
    return parsePrimary(depth);
  }

  function parsePrimary(depth) {
    const token = peek();
    if (!token) throw diceError(`无效的骰子表达式（表达式不完整）：「${original}」`);
    if (token.type === 'op' && token.value === '(') {
      consume();
      if (peek()?.type === 'op' && peek().value === ')') {
        throw diceError(`无效的骰子表达式（空括号）：「${original}」`);
      }
      const inner = parseAdd(depth + 1);
      const closing = consume();
      if (!closing || closing.type !== 'op' || closing.value !== ')') {
        throw diceError(`无效的骰子表达式（括号未闭合）：「${original}」`);
      }
      return inner;
    }
    if (token.type === 'dice') {
      consume();
      termCount += 1;
      if (termCount > MAX_TERMS) throw diceError(`单条骰子表达式最多支持 ${MAX_TERMS} 项`);
      return {
        kind: 'dice',
        count: token.count,
        sides: token.sides,
        modifiers: token.modifiers.map(mod => ({ ...mod })),
      };
    }
    if (token.type === 'number') {
      consume();
      termCount += 1;
      if (termCount > MAX_TERMS) throw diceError(`单条骰子表达式最多支持 ${MAX_TERMS} 项`);
      return { kind: 'number', value: token.value };
    }
    throw diceError(`无效的骰子表达式：「${original}」`);
  }

  const ast = parseAdd(0);
  if (index !== tokens.length) {
    throw diceError(`无效的骰子表达式（缺少运算符或存在多余符号）：「${original}」`);
  }
  const normalized = formatAst(ast);
  return {
    expression: original,
    normalized,
    ast,
  };
}
