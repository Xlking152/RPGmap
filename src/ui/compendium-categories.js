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

// These are read-only package declarations, not actor grants or persisted packs.
export function compendiumTabs(ruleset) {
  const layout = ruleset?.ui?.layout;
  if (!layout) return CATEGORY_TABS;
  const { aliases } = layout;
  const native = [
    { id:'skills', label:aliases.skills || '技能' },
    { id:'passives', label:aliases.passives || '被动' },
  ].filter(tab => layout[tab.id].length);
  return [CATEGORY_TABS[0], ...native, ...CATEGORY_TABS.slice(1).filter(tab => {
    switch (tab.id) {
      case 'spells': return ruleset.ui.features.spellSlots || ruleset.actor.cardLibrary?.modules.includes('spell');
      case 'actions': return ruleset.actions.presets.length || layout.tabs.some(t => t.id === 'actions');
      case 'items': return ruleset.ui.itemPresets?.length || layout.tabs.some(t => t.id === 'inventory');
      case 'features': return ruleset.ui.featPresets?.length;
      case 'classes': case 'archetypes': return ruleset.ui.features.classes;
      case 'statuses': return ruleset.statuses.definitions.length;
      default: return true;
    }
  }).map(tab => ({ ...tab, label:aliases[tab.id] || tab.label }))];
}

export function nativeEntries(ruleset, category, query) {
  const layout = ruleset?.ui?.layout;
  if (!layout) return [];
  const q = String(query || '').trim().toLocaleLowerCase();
  return ['skills','passives'].flatMap(id => category === 'all' || category === id
    ? layout[id].filter(item => !q || [item.name,item.id,item.description].join(' ').toLocaleLowerCase().includes(q))
      .map(item => ({
        item, name:item.name || item.id, id:item.id, icon:item.icon, source:'ruleset',
        packId:'@layout.' + id, packName:ruleset.title, category:id, spellLevel:null, summary:item.description.slice(0,80),
      })) : []);
}
