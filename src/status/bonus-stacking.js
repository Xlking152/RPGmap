/**
 * 同类加值不叠加聚合引擎（PF1e 风格），完全向后兼容未声明 bonusType 或未启用同类去重的规则集。
 */

export const STATUS_BONUS_TYPES = Object.freeze([
  'untyped',
  'dodge',
  'circumstance',
  'penalty',
  'enhancement',
  'morale',
  'luck',
  'deflection',
  'armor',
  'shield',
  'naturalArmor',
  'naturalEnhancement',
  'naturalIncrease',
  'racial',
  'sacred',
  'profane',
  'insight',
  'alchemical',
  'competence',
  'trait',
  'resistance',
  'size',
]);

export const STATUS_BONUS_TYPE_SET = new Set(STATUS_BONUS_TYPES);

/** 这些加值类型即使为正值也会全部叠加（所有负值与 penalty 同样全部叠加）。 */
export const STACKABLE_BONUS_TYPES = Object.freeze(new Set([
  'untyped',
  'dodge',
  'circumstance',
  'penalty',
]));

export const BONUS_TYPE_LABELS = Object.freeze({
  untyped: '无类型',
  trait: '背景',
  dodge: '闪避',
  circumstance: '环境',
  penalty: '减值',
  enhancement: '增强',
  morale: '士气',
  luck: '幸运',
  deflection: '偏斜',
  armor: '护甲',
  shield: '盾牌',
  naturalArmor: '天生护甲',
  naturalEnhancement: '天生护甲增强',
  naturalIncrease: '天生护甲增量',
  racial: '种族',
  sacred: '神圣',
  profane: '亵渎',
  insight: '洞察',
  alchemical: '炼金',
  competence: '能力',
  resistance: '抗力',
  size: '体型',
});

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function cleanText(value, fallback = '') {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || fallback;
}

export const STATUS_CHANGE_MODES = new Set(['add', 'set', 'multiply', 'min', 'max']);

export function normalizeBonusType(value) {
  if (value === undefined || value === null || value === '') return null;
  const text = cleanText(value);
  if (text === 'natural') return 'naturalArmor';
  return STATUS_BONUS_TYPE_SET.has(text) ? text : null;
}

export function isValidBonusType(value) {
  return typeof value === 'string' && STATUS_BONUS_TYPE_SET.has(value.trim());
}

export function bonusTypeLabel(bonusType) {
  const normalized = normalizeBonusType(bonusType);
  return normalized ? (BONUS_TYPE_LABELS[normalized] || normalized) : '';
}

function applyChangeMode(current, mode, rawValue) {
  const value = finite(rawValue);
  if (mode === 'set') return value;
  if (mode === 'multiply') return current * value;
  if (mode === 'min') return Math.min(current, value);
  if (mode === 'max') return Math.max(current, value);
  return current + value;
}

function sortSources(sources) {
  return [...sources].sort((left, right) => (
    finite(left?.priority) - finite(right?.priority)
    || String(left?.sourceId || '').localeCompare(String(right?.sourceId || ''))
  ));
}

function signedValue(value) {
  const num = finite(value);
  return num >= 0 ? `+${num}` : String(num);
}

/**
 * 纯函数加值聚合器，供 statuses.derive 与 calculations.explain 共同复用。
 *
 * 规则：
 * - enableBonusStacking !== true：保持现有线性累加行为不变。
 * - enableBonusStacking === true：
 *   - 未声明 bonusType 的条目视为线性叠加（兼容无限规则等无类型加值）。
 *   - untyped / dodge / circumstance / penalty 及所有负值均全部叠加。
 *   - 其他类型（enhancement、morale 等）的正值按 bonusType 分组取最大值，
 *     其余同组较低正值标记 applied=false、reason='superseded' 并附带 supersededBy 与被覆盖列表。
 */
export function aggregateTypedBonuses(rawSources = [], {
  baseValue = 0,
  minimum = null,
  enableBonusStacking = false,
  target = '',
} = {}) {
  const base = finite(baseValue);
  const min = minimum === null || minimum === undefined ? null : finite(minimum);
  const ordered = sortSources(Array.isArray(rawSources) ? rawSources : []);

  const supersededByIndex = new Map();
  const winnerByType = new Map();
  const groupedByType = new Map();

  if (enableBonusStacking === true) {
    // 第一轮：按 bonusType 选出各不可叠加类型的最高正值赢家。
    for (let index = 0; index < ordered.length; index += 1) {
      const source = ordered[index];
      if (!source || source.enabled === false) continue;
      const mode = String(source.mode || 'add');
      if (mode !== 'add') continue;
      const bonusType = normalizeBonusType(source.bonusType);
      if (!bonusType || STACKABLE_BONUS_TYPES.has(bonusType)) continue;
      const value = finite(source.value);
      if (value <= 0) continue; // 负值与 0 不参与「取最高正值」竞争（负值全叠加）

      const currentWinner = winnerByType.get(bonusType);
      if (!currentWinner || value > currentWinner.value) {
        winnerByType.set(bonusType, {
          index,
          sourceId: String(source.sourceId || ''),
          label: cleanText(source.label, String(source.sourceId || 'Modifier')),
          bonusType,
          value,
        });
      }
    }

    // 第二轮：标记被覆盖来源并记录分组信息。
    for (let index = 0; index < ordered.length; index += 1) {
      const source = ordered[index];
      if (!source || source.enabled === false) continue;
      const mode = String(source.mode || 'add');
      if (mode !== 'add') continue;
      const bonusType = normalizeBonusType(source.bonusType);
      if (!bonusType || STACKABLE_BONUS_TYPES.has(bonusType)) continue;
      const value = finite(source.value);
      if (value <= 0) continue;

      const winner = winnerByType.get(bonusType);
      let group = groupedByType.get(bonusType);
      if (!group) {
        group = { bonusType, label: bonusTypeLabel(bonusType), winning: null, superseded: [] };
        groupedByType.set(bonusType, group);
      }
      if (winner && winner.index !== index) {
        const ref = {
          sourceId: winner.sourceId,
          label: winner.label,
          bonusType: winner.bonusType,
          value: winner.value,
        };
        supersededByIndex.set(index, ref);
        group.superseded.push({
          sourceId: String(source.sourceId || ''),
          label: cleanText(source.label, String(source.sourceId || 'Modifier')),
          bonusType,
          bonusTypeLabel: bonusTypeLabel(bonusType),
          value,
          supersededBy: ref,
        });
      } else if (winner && winner.index === index) {
        group.winning = {
          sourceId: winner.sourceId,
          label: winner.label,
          bonusType,
          bonusTypeLabel: bonusTypeLabel(bonusType),
          value,
        };
      }
    }
  }

  let result = base;
  const superseded = [];
  const activeBonuses = [];
  const sources = ordered.map((source, index) => {
    const before = result;
    const enabled = source?.enabled !== false;
    const mode = String(source?.mode || 'add');
    const value = finite(source?.value);
    const bonusType = normalizeBonusType(source?.bonusType);
    const winner = supersededByIndex.get(index) || null;
    const applied = enabled && !winner;
    let reason = null;
    if (!enabled) reason = 'disabled';
    else if (winner) reason = 'superseded';

    if (applied) {
      result = applyChangeMode(result, mode, value);
    }
    if (min !== null) result = Math.max(min, result);

    const entry = {
      sourceId: String(source?.sourceId || ''),
      label: cleanText(source?.label, String(source?.sourceId || 'Modifier')),
      priority: finite(source?.priority),
      mode,
      value,
      before,
      after: result,
      applied,
      reason,
    };
    if (bonusType) entry.bonusType = bonusType;
    if (winner) {
      entry.supersededBy = winner;
      superseded.push({
        sourceId: entry.sourceId,
        label: entry.label,
        bonusType,
        bonusTypeLabel: bonusTypeLabel(bonusType),
        value,
        supersededBy: winner,
      });
    } else if (applied && mode === 'add') {
      activeBonuses.push({
        sourceId: entry.sourceId,
        label: entry.label,
        ...(bonusType ? { bonusType, bonusTypeLabel: bonusTypeLabel(bonusType) } : {}),
        value,
      });
    }
    return entry;
  });

  const byType = Object.fromEntries([...groupedByType.entries()].map(([type, group]) => [
    type,
    {
      ...group,
      superseded: [...group.superseded],
    },
  ]));

  return {
    target: cleanText(target),
    baseValue: base,
    result,
    totalBonus: result - base,
    sources,
    activeBonuses,
    superseded,
    byType,
  };
}

/**
 * 格式化公式解释摘要；存在 bonusType / 被覆盖来源时自动输出如「增强 +4（覆盖 +2）」。
 */
export function formatBonusCalculationSummary(calculation) {
  if (!calculation) return '';
  const sources = Array.isArray(calculation.sources) ? calculation.sources : [];
  const supersededByWinner = new Map();
  for (const source of sources) {
    if (!source || source.applied || source.reason !== 'superseded' || !source.supersededBy) continue;
    const key = `${source.supersededBy.sourceId}::${source.bonusType || ''}`;
    const list = supersededByWinner.get(key) || [];
    list.push(source.value);
    supersededByWinner.set(key, list);
  }
  const applied = sources.filter(source => source?.applied).map(source => {
    const sign = source.mode === 'add' && Number(source.value) >= 0 ? '+' : '';
    const typeLabel = source.bonusType ? bonusTypeLabel(source.bonusType) : '';
    const name = typeLabel && !String(source.label || '').includes(typeLabel)
      ? `${source.label}（${typeLabel}）`
      : String(source.label || '');
    const overridden = source.bonusType
      ? (supersededByWinner.get(`${source.sourceId}::${source.bonusType}`) || [])
      : [];
    const overrideSuffix = overridden.length
      ? `（覆盖 ${overridden.map(signedValue).join('、')}）`
      : '';
    return `${name} ${sign}${source.value}${overrideSuffix}`;
  });
  const ignored = sources
    .filter(source => !source?.applied && source?.reason !== 'superseded')
    .map(source => `${source.label}（未生效）`);
  return [`基础 ${calculation.baseValue}`, ...applied, ...ignored, `结果 ${calculation.result}`].join(' · ');
}
