// Keep the catalogue page boundary independent of the content files.
// Item order and fallback IDs must match normalizePackEntries, including
// duplicate IDs and the spell-level marker used by the browser filters.
const text = value => typeof value === 'string' ? value.trim() : '';

export function entryId(pack, item, index) {
  return text(item.id) || text(item.name) || pack.packId + '-item-' + (index + 1);
}

export function extractSpellLevel(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const raw = item.cost?.spellLevel ?? item.spellLevel ?? item.system?.spellLevel;
  if (raw === undefined || raw === null || raw === '') return null;
  const level = Number(raw);
  return Number.isInteger(level) && level >= 0 && level <= 9 ? level : null;
}

export function describeCompendium(pack) {
  const ids = [], levels = [];
  for (const [i,item] of pack.items.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    ids.push(entryId(pack,item,i));
    levels.push(extractSpellLevel(item) === null ? '0' : '1');
  }
  const {packId, name, category, version} = pack;
  return {packId, name, category, version, description:text(pack.description), ids, levels:levels.join('')};
}
