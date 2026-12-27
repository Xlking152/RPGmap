export const HEALTH_MODE_HP = 'hp';
export const DAMAGE_LETHAL = 'lethal';
export const DAMAGE_NONLETHAL = 'nonlethal';
export const HEAL_HP = 'hp';
export const HEAL_NONLETHAL = 'nonlethal';
export const HEAL_TEMP = 'temp';

function intOr(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

function nonNegInt(value, fallback = 0) {
  return Math.max(0, intOr(value, fallback));
}

function optionalNonNegInt(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.trunc(num)) : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalizeDamageKind(rawType) {
  const key = String(rawType || DAMAGE_LETHAL).trim().toLowerCase();
  if (key === 'nonlethal' || key === 'b' || key === '非致命' || key === '非致命伤害') {
    return DAMAGE_NONLETHAL;
  }
  return DAMAGE_LETHAL;
}

function normalizeHealKind(rawType) {
  const key = String(rawType || HEAL_HP).trim().toLowerCase();
  if (key === 'nonlethal' || key === 'b' || key === '非致命') return HEAL_NONLETHAL;
  if (key === 'temp' || key === '临时') return HEAL_TEMP;
  return HEAL_HP;
}

export function defaultHealthMode() {
  return HEALTH_MODE_HP;
}

export function createHealthRuntime({
  max = 0,
  current = max,
  simpleCurrent = current,
  temp = 0,
  nonlethal = 0,
  maxOverride = null,
} = {}) {
  const limit = nonNegInt(max);
  const resolvedCurrent = clamp(intOr(current ?? simpleCurrent, limit), -10_000, limit);
  return {
    mode: HEALTH_MODE_HP,
    maxOverride: optionalNonNegInt(maxOverride),
    current: resolvedCurrent,
    temp: nonNegInt(temp),
    nonlethal: nonNegInt(nonlethal),
  };
}

export function storedHitPoints(...values) {
  for (const value of values) {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) continue;
    if (Number.isFinite(Number(value))) return Math.trunc(Number(value));
  }
}

export function normalizeHealthRuntime(raw, {
  max = 0,
  current = max,
  simpleCurrent = current,
  legacyMaxOverride = null,
} = {}) {
  const limit = nonNegInt(max);
  const maxOverride = optionalNonNegInt(raw?.maxOverride, optionalNonNegInt(legacyMaxOverride));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createHealthRuntime({ max: limit, current: simpleCurrent, maxOverride });
  }
  // Old generic editors sometimes wrote a track as well as HP. An actual
  // HP value, including zero and negatives, always wins over that copy.
  const stored = storedHitPoints(raw.current, raw.simpleCurrent);
  let fallback = intOr(simpleCurrent, limit);
  if (stored === undefined && raw.mode === 'wound-track' && raw.wounds) {
    const lost = ['bashing','lethal','aggravated'].reduce((sum, key) => sum + nonNegInt(raw.wounds[key]), 0);
    fallback = Math.max(0, (maxOverride ?? limit) - lost);
  }
  // Remove only retired fields. Worlds can carry independent module metadata.
  const runtime = structuredClone(raw);
  for (const key of ['simpleCurrent','wounds','healthy','bashing','lethal','aggravated','weightedDamage','injury','deteriorating']) {
    delete runtime[key];
  }
  return {
    ...runtime,
    mode: HEALTH_MODE_HP,
    maxOverride,
    current: clamp(intOr(stored, fallback), -10_000, limit),
    temp: nonNegInt(raw.temp, 0),
    nonlethal: nonNegInt(raw.nonlethal, 0),
  };
}

export function resolveHealth(runtime, { max = 0, conScore = 10 } = {}) {
  const limit = nonNegInt(max);
  const con = Math.max(1, nonNegInt(conScore, 10));
  const current = clamp(intOr(runtime?.current, limit), -10_000, limit);
  const temp = nonNegInt(runtime?.temp, 0);
  const nonlethal = nonNegInt(runtime?.nonlethal, 0);
  const dead = limit > 0 && current <= -con;
  const dying = !dead && limit > 0 && current < 0;
  const disabled = !dead && !dying && limit > 0 && current === 0;
  const nonlethalUnconscious = !dead && !dying && limit > 0 && nonlethal > Math.max(0, current);
  const staggered = !dead && !dying && !disabled && !nonlethalUnconscious && limit > 0 && nonlethal > 0 && nonlethal === current;
  const unconscious = dying || nonlethalUnconscious;
  const proneSuggested = unconscious;

  let status = 'normal';
  let statusLabel = '正常';
  if (limit <= 0) {
    status = 'unconfigured';
    statusLabel = '未配置';
  } else if (dead) {
    status = 'dead';
    statusLabel = '死亡';
  } else if (dying) {
    status = 'dying';
    statusLabel = '濒死（昏迷 / 倒地）';
  } else if (nonlethalUnconscious) {
    status = 'unconscious';
    statusLabel = '昏迷 / 倒地（非致命）';
  } else if (disabled) {
    status = 'disabled';
    statusLabel = '受创边缘（0 HP）';
  } else if (staggered) {
    status = 'staggered';
    statusLabel = '恍惚（非致命等于当前 HP）';
  }

  return {
    mode: HEALTH_MODE_HP,
    max: limit,
    current,
    temp,
    nonlethal,
    healthy: Math.max(0, current),
    conScore: con,
    dead,
    dying,
    disabled,
    staggered,
    unconscious,
    proneSuggested,
    status,
    statusLabel,
    deteriorating: dying,
  };
}

export function applyHealthDamage({
  runtime,
  max = 0,
  amount = 0,
  type = DAMAGE_LETHAL,
  conScore = 10,
} = {}) {
  const limit = nonNegInt(max);
  const requested = nonNegInt(amount);
  const kind = normalizeDamageKind(type);
  const next = normalizeHealthRuntime(runtime, { max: limit });

  if (requested === 0) {
    const state = resolveHealth(next, { max: limit, conScore });
    return { runtime: next, current: state.current, state, applied: 0, absorbedByTemp: 0, overflow: 0, blocked: null };
  }

  if (kind === DAMAGE_NONLETHAL) {
    next.nonlethal += requested;
    const state = resolveHealth(next, { max: limit, conScore });
    return { runtime: next, current: state.current, state, applied: requested, absorbedByTemp: 0, overflow: 0, blocked: null };
  }

  const absorbedByTemp = Math.min(next.temp, requested);
  next.temp -= absorbedByTemp;
  const remaining = requested - absorbedByTemp;
  next.current -= remaining;
  const state = resolveHealth(next, { max: limit, conScore });
  return {
    runtime: next,
    current: state.current,
    state,
    applied: requested,
    absorbedByTemp,
    overflow: 0,
    blocked: null,
  };
}

export function applyHealthHealing({
  runtime,
  max = 0,
  amount = 0,
  type = HEAL_HP,
  conScore = 10,
} = {}) {
  const limit = nonNegInt(max);
  const requested = nonNegInt(amount);
  const kind = normalizeHealKind(type);
  const next = normalizeHealthRuntime(runtime, { max: limit });
  const before = resolveHealth(next, { max: limit, conScore });

  if (kind === HEAL_TEMP) {
    const prevTemp = next.temp;
    next.temp = Math.max(next.temp, requested);
    const applied = Math.max(0, next.temp - prevTemp);
    const state = resolveHealth(next, { max: limit, conScore });
    return { runtime: next, current: state.current, state, applied, overflow: Math.max(0, requested - applied), blocked: null };
  }

  if (kind === HEAL_NONLETHAL) {
    const applied = Math.min(next.nonlethal, requested);
    next.nonlethal -= applied;
    const state = resolveHealth(next, { max: limit, conScore });
    return { runtime: next, current: state.current, state, applied, overflow: Math.max(0, requested - applied), blocked: null };
  }

  if (before.dead) {
    return { runtime: next, current: before.current, state: before, applied: 0, overflow: requested, blocked: 'dead' };
  }

  // PF1e 核心规则：常规治疗同时恢复等量致命与非致命伤害。
  const afterCurrent = Math.min(limit, next.current + requested);
  const hpHealed = Math.max(0, afterCurrent - next.current);
  const nonlethalRemoved = Math.min(next.nonlethal, requested);
  next.current = afterCurrent;
  next.nonlethal -= nonlethalRemoved;
  const effectiveApplied = Math.max(hpHealed, nonlethalRemoved);
  const state = resolveHealth(next, { max: limit, conScore });
  return {
    runtime: next,
    current: state.current,
    state,
    applied: effectiveApplied,
    hpHealed,
    nonlethalRemoved,
    overflow: Math.max(0, requested - hpHealed),
    blocked: null,
  };
}

function formatSummary(state) {
  if (!state) return '—';
  const extras = [];
  if (state.temp > 0) extras.push(`临时 +${state.temp}`);
  if (state.nonlethal > 0) extras.push(`非致命 ${state.nonlethal}`);
  return `${state.current} / ${state.max}${extras.length ? `（${extras.join(' · ')}）` : ''}`;
}

function healthField(id, label, value, operation, options = {}) {
  return {
    id,
    label,
    value,
    ...(options.min === undefined ? { min: 0 } : { min: options.min }),
    ...(options.max === undefined ? {} : { max: options.max }),
    operation,
  };
}

function describeHealth(state) {
  const summary = formatSummary(state);
  const status = state?.statusLabel || '未知';
  const minCurrent = state ? -(Math.max(10, state.conScore || 10) + 20) : -30;
  return {
    summary,
    status,
    danger: Boolean(state?.dead || state?.unconscious || state?.dying || state?.disabled),
    title: '生命值（PF1e HP）',
    help: '致命伤害先扣除临时 HP，可扣至负值（0 HP 瘫痪边缘，负值濒死昏迷/倒地，≤ -体质 死亡）；常规治疗同步消除等量非致命伤害。',
    segments: state ? [
      { id: 'current', label: '当前 HP', value: Math.max(0, state.current), color: '#4b9f69' },
      ...(state.temp > 0 ? [{ id: 'temp', label: '临时 HP', value: state.temp, color: '#3b82f6' }] : []),
      ...(state.nonlethal > 0 ? [{ id: 'nonlethal', label: '非致命', value: state.nonlethal, color: '#d99f2b' }] : []),
    ] : [],
    fields: state ? [
      healthField('current', '当前 HP', state.current, value => ({ type: 'set-current', value }), { min: minCurrent, max: state.max }),
      healthField('max', 'HP 上限', state.max, value => ({ type: 'set-max', value }), { min: 0 }),
      healthField('temp', '临时 HP', state.temp, value => ({ type: 'set-temp', value }), { min: 0 }),
      healthField('nonlethal', '非致命伤害', state.nonlethal, value => ({ type: 'set-nonlethal', value }), { min: 0 }),
    ] : [],
  };
}

const DAMAGE_TYPES = Object.freeze([
  Object.freeze({ id: DAMAGE_LETHAL, label: '致命伤害', actionSlot: 'L', actionTag: '' }),
  Object.freeze({ id: DAMAGE_NONLETHAL, label: '非致命伤害', actionSlot: 'B', actionTag: '非致命' }),
]);

const HEALING_TYPES = Object.freeze([
  Object.freeze({ id: HEAL_HP, label: '生命治疗（同步消除非致命）', actionSlot: 'L', actionTag: '' }),
  Object.freeze({ id: HEAL_NONLETHAL, label: '仅消除非致命', actionSlot: 'B', actionTag: '仅非致命' }),
  Object.freeze({ id: HEAL_TEMP, label: '给予临时 HP' }),
]);

export const PF1E_HEALTH = Object.freeze({
  supportedModes: Object.freeze([HEALTH_MODE_HP]),
  defaultModeForSource: defaultHealthMode,
  createRuntime: createHealthRuntime,
  normalizeRuntime: normalizeHealthRuntime,
  resolve: resolveHealth,
  switchMode(runtime, _nextMode, { max = 0, conScore = 10 } = {}) {
    const next = normalizeHealthRuntime(runtime, { max });
    return { runtime: next, state: resolveHealth(next, { max, conScore }) };
  },
  applyRuntimeOperation(runtime, operation = {}, { max = 0, conScore = 10 } = {}) {
    const before = resolveHealth(runtime, { max, conScore });
    if (operation?.type === 'set-current') {
      const next = normalizeHealthRuntime({ ...runtime, current: intOr(operation.value, before.current) }, { max: before.max });
      const state = resolveHealth(next, { max: before.max, conScore });
      return { runtime: next, current: state.current, state, changed: state.current !== before.current, blocked: null };
    }
    if (operation?.type === 'set-max') {
      const nextMax = nonNegInt(operation.value, before.max);
      const next = normalizeHealthRuntime({ ...runtime, maxOverride: nextMax }, { max: nextMax, current: before.current });
      const state = resolveHealth(next, { max: nextMax, conScore });
      return { runtime: next, current: state.current, state, changed: nextMax !== before.max, blocked: null };
    }
    if (operation?.type === 'set-temp') {
      const nextTemp = nonNegInt(operation.value, before.temp);
      const next = normalizeHealthRuntime({ ...runtime, temp: nextTemp }, { max: before.max });
      const state = resolveHealth(next, { max: before.max, conScore });
      return { runtime: next, current: state.current, state, changed: nextTemp !== before.temp, blocked: null };
    }
    if (operation?.type === 'set-nonlethal') {
      const nextNonlethal = nonNegInt(operation.value, before.nonlethal);
      const next = normalizeHealthRuntime({ ...runtime, nonlethal: nextNonlethal }, { max: before.max });
      const state = resolveHealth(next, { max: before.max, conScore });
      return { runtime: next, current: state.current, state, changed: nextNonlethal !== before.nonlethal, blocked: null };
    }
    return { runtime, current: before.current, state: before, changed: false, blocked: 'unsupported' };
  },
  applyDamage: applyHealthDamage,
  applyHealing: applyHealthHealing,
  presentation: Object.freeze({
    modes: Object.freeze([Object.freeze({ id: HEALTH_MODE_HP, label: '标准 HP' })]),
    operations: Object.freeze({
      damage: Object.freeze({
        defaultType: DAMAGE_LETHAL,
        types: DAMAGE_TYPES,
        inputPlaceholder: '伤害点数',
        submitLabel: '应用到所选角色',
        unitLabel: 'HP 伤害',
        overflowLabel: '未造成有效伤害',
        help: '输入已完成 DR 与能量抗力减免后的伤害。致命伤害先扣临时 HP，低于 0 HP 将提示濒死/昏迷/倒地。',
      }),
      healing: Object.freeze({
        defaultType: HEAL_HP,
        types: HEALING_TYPES,
        inputPlaceholder: '恢复点数',
        submitLabel: '恢复所选角色',
        unitLabel: 'HP',
        overflowLabel: '已恢复至 HP 上限',
        noEffectMessage: '恢复生命：所选角色已满血且无非致命伤害',
        blockedMessages: Object.freeze({ dead: '恢复生命：目标已死亡（HP ≤ -体质）；普通治疗无法复活' }),
        help: '常规治疗在恢复 HP 的同时也会等量消除非致命伤害。',
      }),
    }),
    describe: describeHealth,
  }),
});
