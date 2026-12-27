// Only the built-in pack loader (server) and its read-only index (browser)
// register records here. Sheet actions and user packs never enter this map.
const spellIndex = new Map();

export function pf1eSpellIndexItem(item) {
  const { id, name, spellLevels, spellLevel, school, spellMode, spellNotes, spellGlyph, spellRule, spellResistance } = item;
  const { rangeText, targetText, areaText, effectText, saveText, duration } = item;
  return { rangeText, targetText, areaText, effectText, saveText, duration, id, name, spellLevels, spellLevel, school, spellMode, spellNotes, spellGlyph, spellRule, spellResistance,
    ...(typeof item.icon==='string' && item.icon.startsWith('sem:') && { icon:item.icon }),
    ...(item.materialGp && {materialGp:item.materialGp}), ...(item.focusGp && {focusGp:item.focusGp}),
    ...(item.materialOrDivine && {materialOrDivine:true}),
    ...(item.components && { components:item.components }), ...(item.castingTime && {castingTime:item.castingTime}),
    ...(item.widenable || /爆发|发散|扩散|弥漫/.test(item.areaText || '') ? { widenable:true } : {}),
    ...(item.instantaneous || /^(?:立即|瞬间|瞬时|即时)/.test(item.duration || '') ? {instantaneous:true} : {}),
    ...(item.untimed || /^(立即|瞬间|永久|专注)/.test(item.duration || '') && !/轮|分钟|小时/.test(item.duration) ? { untimed:true } : {}),
    ...(item.damageSpell || item.effects?.damage?.length ? { damageSpell: true } : {}),
    ...(item.minClassLevels ? { minClassLevels:item.minClassLevels } : {}) };
}

function freezeRule(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) freezeRule(child);
}

export function registerPf1eSpells(items) {
  const validated = new Map();
  for (const item of items) {
    const record = structuredClone(pf1eSpellIndexItem(item));
    if (!record.id || !record.name || validated.has(record.id)) throw new Error('法术索引缺少标识或重名 ' + record.id);
    if (record.spellRule && !['automatic', 'assisted', 'manual'].includes(record.spellMode)) throw new Error('法术结算类型无效 ' + record.id);
    freezeRule(record.spellRule);
    if (record.spellLevels) Object.freeze(record.spellLevels);
    if (record.minClassLevels) Object.freeze(record.minClassLevels);
    if (record.spellNotes) Object.freeze(record.spellNotes);
    validated.set(record.id, Object.freeze(record));
  }
  spellIndex.clear();
  for (const [id, record] of validated) spellIndex.set(id, record);
}

const legacyPresetIds = new Map([
  ['pf1e-hold-person', 'pf1e-spell-hold-person'],
  ['pf1e-cure-moderate-wounds', 'pf1e-spell-cure-moderate-wounds'],
]);
export const pf1eSpellMetadata = id => spellIndex.get(legacyPresetIds.get(id) || id) || null;

export function pf1eSpellEntries() {
  return spellIndex.values();
}

export function pf1eSpellClasses() {
  const keys = new Set();
  for (const record of spellIndex.values()) {
    for (const key of Object.keys(record.spellLevels || {})) keys.add(key);
  }
  return [...keys].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}
