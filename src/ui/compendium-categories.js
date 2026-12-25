// The campaign directory and full browser share category IDs and labels.
export const CATEGORY_TABS = Object.freeze([
  { id: 'all', label: '全部' },
  { id: 'spells', label: '法术' },
  { id: 'actions', label: '动作' },
  { id: 'items', label: '物品' },
  { id: 'features', label: '专长与特质' },
  { id: 'classes', label: '职业' },
  { id: 'archetypes', label: '变体' },
  { id: 'actors', label: '角色' },
  { id: 'monsters', label: '怪物' },
  { id: 'statuses', label: '状态' },
]);
export const CATEGORY_LABELS = Object.freeze(Object.fromEntries(CATEGORY_TABS.map(({ id, label }) => [id, label])));
