/**
 * RPGmap v3.5.0 3D 物理骰子契约层（纯逻辑，零 DOM / WebGL 依赖）。
 * 负责定义标准多面体规格、d100 双骰拆分、以及将通用骰子引擎结果拆解为 3D 投掷任务队列。
 */

export const MAX_3D_DICE_PER_ROLL = 24;

export const SUPPORTED_3D_DICE_SIDES = Object.freeze([4, 6, 8, 10, 12, 20, 100]);

const D10_LABELS = Object.freeze(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
const D100_TENS_LABELS = Object.freeze(['00', '10', '20', '30', '40', '50', '60', '70', '80', '90']);
const D100_ONES_LABELS = Object.freeze(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);

function rangeLabels(n) {
  return Object.freeze(Array.from({ length: n }, (_, index) => String(index + 1)));
}

export const DICE3D_SPECS = Object.freeze({
  d4: Object.freeze({
    id: 'd4',
    sides: 4,
    geometry: 'tetrahedron',
    faceCount: 4,
    labels: rangeLabels(4),
    readMode: 'bottom',
    radius: 0.92,
  }),
  d6: Object.freeze({
    id: 'd6',
    sides: 6,
    geometry: 'box',
    faceCount: 6,
    labels: rangeLabels(6),
    readMode: 'top',
    radius: 0.78,
  }),
  d8: Object.freeze({
    id: 'd8',
    sides: 8,
    geometry: 'octahedron',
    faceCount: 8,
    labels: rangeLabels(8),
    readMode: 'top',
    radius: 0.9,
  }),
  d10: Object.freeze({
    id: 'd10',
    sides: 10,
    geometry: 'pentagonal-trapezohedron',
    faceCount: 10,
    labels: D10_LABELS,
    readMode: 'top',
    radius: 0.92,
  }),
  d12: Object.freeze({
    id: 'd12',
    sides: 12,
    geometry: 'dodecahedron',
    faceCount: 12,
    labels: rangeLabels(12),
    readMode: 'top',
    radius: 0.94,
  }),
  d20: Object.freeze({
    id: 'd20',
    sides: 20,
    geometry: 'icosahedron',
    faceCount: 20,
    labels: rangeLabels(20),
    readMode: 'top',
    radius: 1.0,
  }),
  d100: Object.freeze({
    id: 'd100',
    sides: 100,
    composite: true,
    parts: Object.freeze(['d100-tens', 'd100-ones']),
  }),
  'd100-tens': Object.freeze({
    id: 'd100-tens',
    sides: 10,
    geometry: 'pentagonal-trapezohedron',
    faceCount: 10,
    labels: D100_TENS_LABELS,
    readMode: 'top',
    percentileRole: 'tens',
    radius: 0.94,
  }),
  'd100-ones': Object.freeze({
    id: 'd100-ones',
    sides: 10,
    geometry: 'pentagonal-trapezohedron',
    faceCount: 10,
    labels: D100_ONES_LABELS,
    readMode: 'top',
    percentileRole: 'ones',
    radius: 0.88,
  }),
});

export function isSupported3dSides(sides) {
  return SUPPORTED_3D_DICE_SIDES.includes(Number(sides));
}

export function getDice3dSpec(dieType) {
  return DICE3D_SPECS[String(dieType || '')] || null;
}

/**
 * 将 d100 点数（1..100）拆分为十位骰（00..90）与个位骰（0..9）。
 * 规则：100 -> 00 + 0；7 -> 00 + 7；40 -> 40 + 0；73 -> 70 + 3。
 */
export function splitPercentileValue(rawValue) {
  const num = Math.trunc(Number(rawValue));
  const clamped = Number.isFinite(num) ? Math.min(100, Math.max(1, num)) : 100;
  const normalized = clamped === 100 ? 0 : clamped;
  const tensDigit = Math.floor(normalized / 10);
  const onesDigit = normalized % 10;
  return {
    originalValue: clamped,
    tensValue: tensDigit * 10,
    onesValue: onesDigit,
    tensLabel: D100_TENS_LABELS[tensDigit],
    onesLabel: D100_ONES_LABELS[onesDigit],
    tensFaceIndex: tensDigit,
    onesFaceIndex: onesDigit,
  };
}

/**
 * 将标准骰子数值转换为对应面的索引与文本标签。
 */
export function resolveTargetFace(dieType, value) {
  const spec = getDice3dSpec(dieType);
  if (!spec || spec.composite) return null;
  const num = Math.trunc(Number(value));
  if (dieType === 'd100-tens') {
    const normalized = Number.isFinite(num) ? ((Math.floor(num / 10) % 10) + 10) % 10 : 0;
    return { faceIndex: normalized, label: spec.labels[normalized] };
  }
  if (dieType === 'd100-ones') {
    const normalized = Number.isFinite(num) ? ((num % 10) + 10) % 10 : 0;
    return { faceIndex: normalized, label: spec.labels[normalized] };
  }
  const clamped = Number.isFinite(num) ? Math.min(spec.sides, Math.max(1, num)) : 1;
  const faceIndex = clamped - 1;
  return { faceIndex, label: spec.labels[faceIndex] };
}

function collectRollObjects(payload) {
  if (!payload || typeof payload !== 'object') return [];
  if (payload.kind === 'dice-roll-batch' && Array.isArray(payload.results)) {
    return payload.results.filter(item => item && typeof item === 'object');
  }
  if (payload.kind === 'dice-roll' && payload.roll && typeof payload.roll === 'object') {
    return [payload.roll];
  }
  if (payload.roll && typeof payload.roll === 'object') {
    return [payload.roll];
  }
  if (Array.isArray(payload.results) && payload.results.length) {
    return payload.results.filter(item => item && typeof item === 'object');
  }
  if (Array.isArray(payload.terms)) {
    return [payload];
  }
  return [];
}

/**
 * 将通用骰子引擎结果（kind: 'dice-roll' 或 'dice-roll-batch'）拆解为 3D 投掷任务队列。
 * 保留 value / dropped / isExplodedRoll / critSuccess / critFail 标记，单次同屏默认上限 24 颗。
 */
export function extractDice3dRollQueue(payload, { maxDice = MAX_3D_DICE_PER_ROLL } = {}) {
  const limit = Number.isInteger(maxDice) && maxDice > 0 ? maxDice : MAX_3D_DICE_PER_ROLL;
  const rolls = collectRollObjects(payload);
  const items = [];
  let totalExtracted = 0;
  let pairSeq = 0;

  for (let rollIndex = 0; rollIndex < rolls.length; rollIndex += 1) {
    const roll = rolls[rollIndex];
    const terms = Array.isArray(roll.terms) ? roll.terms : [];
    const rollLabel = String(roll.label || payload?.label || '');

    for (let termIndex = 0; termIndex < terms.length; termIndex += 1) {
      const term = terms[termIndex];
      if (!term || term.kind !== 'dice') continue;
      const sides = Number(term.sides);
      if (!isSupported3dSides(sides)) continue;

      const rawDice = Array.isArray(term.dice) && term.dice.length
        ? term.dice
        : (Array.isArray(term.rolls) ? term.rolls.map(value => ({ value })) : []);

      for (let dieIndex = 0; dieIndex < rawDice.length; dieIndex += 1) {
        const die = rawDice[dieIndex];
        const value = Math.trunc(Number(die?.value));
        if (!Number.isFinite(value)) continue;

        const flags = {
          dropped: Boolean(die?.dropped),
          isExplodedRoll: Boolean(die?.isExplodedRoll),
          exploded: Boolean(die?.exploded),
          success: Boolean(die?.success),
          critSuccess: Boolean(die?.critSuccess),
          critFail: Boolean(die?.critFail),
        };
        const wave = flags.isExplodedRoll ? 1 : 0;

        if (sides === 100) {
          totalExtracted += 2;
          if (items.length + 2 > limit) continue;
          const split = splitPercentileValue(value);
          pairSeq += 1;
          const pairId = `d100-${pairSeq}`;
          items.push(
            {
              id: `die-${items.length}`,
              dieType: 'd100-tens',
              sides: 100,
              value: split.tensValue,
              originalValue: split.originalValue,
              targetLabel: split.tensLabel,
              targetFaceIndex: split.tensFaceIndex,
              pairId,
              percentileRole: 'tens',
              wave,
              rollIndex,
              termIndex,
              label: rollLabel,
              ...flags,
            },
            {
              id: `die-${items.length + 1}`,
              dieType: 'd100-ones',
              sides: 100,
              value: split.onesValue,
              originalValue: split.originalValue,
              targetLabel: split.onesLabel,
              targetFaceIndex: split.onesFaceIndex,
              pairId,
              percentileRole: 'ones',
              wave,
              rollIndex,
              termIndex,
              label: rollLabel,
              ...flags,
            },
          );
        } else {
          totalExtracted += 1;
          if (items.length >= limit) continue;
          const dieType = `d${sides}`;
          const target = resolveTargetFace(dieType, value);
          if (!target) continue;
          items.push({
            id: `die-${items.length}`,
            dieType,
            sides,
            value,
            originalValue: value,
            targetLabel: target.label,
            targetFaceIndex: target.faceIndex,
            pairId: null,
            percentileRole: null,
            wave,
            rollIndex,
            termIndex,
            label: rollLabel,
            ...flags,
          });
        }
      }
    }
  }

  return {
    items,
    totalExtracted,
    truncated: totalExtracted > items.length,
    omittedCount: Math.max(0, totalExtracted - items.length),
    hasExplodedWave: items.some(item => item.wave > 0),
  };
}
