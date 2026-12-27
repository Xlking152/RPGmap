import { ACTION_WOUND_TYPES } from './model.js';

// The action file format predates native health operations. Keep its compact
// codes at the storage boundary so old actions and pending rolls still work.
export function actionHealthTypes(ruleset, operation) {
  const spec = ruleset?.health?.presentation?.operations?.[operation];
  const types = (spec?.types || []).filter(t => ACTION_WOUND_TYPES.includes(t.actionSlot ?? t.id));
  const fallback = types.find(t => t.id === spec.defaultType) || types[0];
  const find = value => value && types.find(t => value === t.id || value === t.actionSlot) || fallback;
  return {
    types,
    code(value) {
      const item = find(value);
      return item?.actionSlot ?? item?.id ?? value;
    },
    native(value) { return find(value)?.id ?? value; },
    tag(value) {
      const item = find(value);
      return item?.actionTag ?? item?.label ?? '';
    },
  };
}

export function damageDescription(segment, ruleset) {
  const type = segment.damageType || '';
  const tag = actionHealthTypes(ruleset, 'damage').tag(segment.woundType);
  return [type, tag && !type.includes(tag) && tag].filter(Boolean).join(' · ');
}
