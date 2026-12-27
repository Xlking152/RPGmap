import { actionHealthTypes, damageDescription } from '../health-types.js';
import { formatDistance, normalizeDistanceUnit } from '../../measurement/units.js';
import { MAX_ACTOR_ACTIONS, normalizeActionDefinition, validateActionDefinition } from '../model.js';

export const ACTION_CATEGORY_LABELS = Object.freeze({
  attack: '攻击',
  spell: '法术',
  ability: '能力',
  item: '物品',
});

export const ACTION_TARGETING_LABELS = Object.freeze({
  self: '自身',
  single: '单体',
  multi: '多目标',
  circle: '圆形',
  cone: '锥形',
  line: '线状',
  rect: '矩形',
});

export const ACTION_CHECK_LABELS = Object.freeze({
  none: '必中',
  attack: '攻击检定',
  save: '豁免检定',
  ruleset_check: '规则检定',
});

// Disallow an unavailable target/check for execution, but leave existing
// definitions intact so that players can still inspect their descriptions.
export function allowsActionUi(ruleset, action) {
  if (!action) return false;
  const hud = ruleset?.ui?.hud;
  if (hud?.targetModes && !hud.targetModes.includes(action.targeting?.mode || 'single')) return false;
  if (hud?.checkKinds && !hud.checkKinds.includes(action.check?.kind || 'none')) return false;
  if (!ruleset?.ui?.layout) return true;
  const capability = { spellSlot: 'casting', resource: 'resources', ammo: 'items' }[action.cost?.type];
  return !capability || !!ruleset.capabilities?.[capability];
}

export const ACTION_SAVE_LABELS = Object.freeze({
  fort: '强韧',
  ref: '反射',
  will: '意志',
});

export const ACTION_SAVE_OUTCOME_LABELS = Object.freeze({
  half: '减半',
  negates: '无效',
  partial: '部分',
});

export const ACTION_TRIGGER_LABELS = Object.freeze({
  onHit: '命中时',
  onCrit: '重击时',
  onSaveFail: '豁免失败',
  always: '总是触发',
});

export const ACTION_EXPORT_SCHEMA_VERSION = 1;

export function serializeActionsJson(actions) {
  const list = (Array.isArray(actions) ? actions : [actions])
    .filter(Boolean)
    .map(normalizeActionDefinition);
  return JSON.stringify({
    schemaVersion: ACTION_EXPORT_SCHEMA_VERSION,
    actions: list,
  }, null, 2);
}

/**
 * 解析单条 ActionDefinition、数组，或 `{ schemaVersion, actions }` 格式的导入 JSON。
 */
export function parseActionsImportJson(rawText, { existingActions, maxActions = MAX_ACTOR_ACTIONS } = {}) {
  let parsed;
  try {
    parsed = typeof rawText === 'string' ? JSON.parse(rawText.replace(/^\uFEFF/, '')) : rawText;
  } catch (error) {
    return { valid: false, actions: [], errors: [`JSON 解析失败：${error?.message || error}`] };
  }
  const candidates = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === 'object' && Array.isArray(parsed.actions))
      ? parsed.actions
      : (parsed && typeof parsed === 'object')
        ? [parsed]
        : null;
  if (!candidates || !candidates.length) {
    return { valid: false, actions: [], errors: ['未找到有效的技能定义（需要对象、数组或含 actions 的 JSON）'] };
  }
  if (candidates.length > maxActions) {
    return { valid: false, actions: [], errors: [`一次最多导入 ${maxActions} 条动作，请分批导入`] };
  }
  const actions = [];
  const errors = [];
  const ids = existingActions && new Set(existingActions.map(item => String(item.id)));
  candidates.forEach((item, index) => {
    const result = validateActionDefinition(item);
    if (!result.valid) {
      errors.push(`第 ${index + 1} 条：${result.errors.join('；')}`);
    } else {
      // A retry starts with the live actor. Never reserve IDs on a failed write.
      const action = ids?.has(result.action.id) ? duplicateActionWithNewId(result.action, ids) : result.action;
      ids?.add(action.id);
      actions.push(action);
    }
  });
  return {
    valid: errors.length === 0 && actions.length > 0,
    actions,
    errors,
  };
}

export function generateActionId(base = 'action', existingIds = new Set()) {
  const slug = String(base || 'action')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'action';
  if (!existingIds.has(slug)) return slug;
  let seq = 2;
  while (existingIds.has(`${slug}-${seq}`) && seq < 10_000) seq += 1;
  return `${slug}-${seq}`;
}

export function duplicateActionWithNewId(action, existingIds = new Set()) {
  const normalized = normalizeActionDefinition(action);
  const copyId = generateActionId(`${normalized.id}-copy`, existingIds);
  return {
    ...structuredClone(normalized),
    id: copyId,
    name: `${normalized.name}（副本）`.slice(0, 120),
  };
}

export function summarizeActionCard(rawAction, unit = 'm', ruleset) {
  const action = normalizeActionDefinition(rawAction);
  const resolvedUnit = normalizeDistanceUnit(unit);
  const categoryLabel = ACTION_CATEGORY_LABELS[action.category] || '能力';
  const rangeText = action.rangeMeters > 0
    ? formatDistance(action.rangeMeters, resolvedUnit, { showKm: false })
    : (action.targeting.mode === 'self' ? '自身' : '触及');

  const shapeLabel = ACTION_TARGETING_LABELS[action.targeting.mode] || action.targeting.mode;
  const sizeText = ['circle', 'cone', 'line', 'rect'].includes(action.targeting.mode) && action.targeting.sizeMeters > 0
    ? ` ${formatDistance(action.targeting.sizeMeters, resolvedUnit, { showKm: false })}`
    : '';
  const targetingLabel = `${shapeLabel}${sizeText}`;

  let checkLabel = ACTION_CHECK_LABELS[action.check.kind] || '必中';
  if (action.check.kind === 'attack') {
    const bonus = action.check.bonusFormula ? ` ${String(action.check.bonusFormula).startsWith('-') ? '' : '+'}${action.check.bonusFormula}` : '';
    const crit = action.check.critThreatMin < 20 || action.check.critMultiplier > 2
      ? `（${action.check.critThreatMin}/×${action.check.critMultiplier}）`
      : '';
    checkLabel = `攻击${bonus}${crit}`;
  } else if (action.check.kind === 'save') {
    const ability = ACTION_SAVE_LABELS[action.check.saveAbility] || action.check.saveAbility || '豁免';
    const dc = action.check.dc != null ? ` DC ${action.check.dc}` : '';
    const out = ACTION_SAVE_OUTCOME_LABELS[action.check.saveOutcome] || '';
    checkLabel = `${ability}${dc}${out ? ` · ${out}` : ''}`;
  }

  const parts = [];
  if (action.effects.damage.length) {
    parts.push(...action.effects.damage.map(seg => {
      const tag = damageDescription(seg, ruleset);
      return `${seg.formula}${tag ? ` ${tag}` : ''}`;
    }));
  }
  if (action.effects.healing) {
    const tag = actionHealthTypes(ruleset, 'healing').tag(action.effects.healing.woundType);
    parts.push(`治疗 ${action.effects.healing.formula}${tag ? ' ' + tag : ''}`);
  }
  if (action.effects.applyStatuses.length) {
    parts.push(`挂状态×${action.effects.applyStatuses.length}`);
  }
  if (action.terrain.enabled) {
    parts.push(`地形破坏 ${action.terrain.damageValue}`);
  }

  const cost = action.cost;
  let costText = '';
  if (cost && typeof cost === 'object') {
    if (cost.type === 'spellSlot') {
      const lvl = Number.isInteger(cost.spellLevel) ? cost.spellLevel : 1;
      costText = lvl === 0 ? '0 环戏法' : (cost.label || `${lvl} 环法术位`);
    } else if (cost.type === 'resource' && cost.resourceId) {
      costText = `${cost.label || cost.resourceId} ×${cost.amount ?? 1}`;
    } else if (cost.label) {
      costText = cost.label;
    }
  }

  return {
    categoryLabel,
    rangeText,
    targetingLabel,
    checkLabel,
    costText,
    effectSummary: parts.join(' · ') || '自定义效果',
  };
}
