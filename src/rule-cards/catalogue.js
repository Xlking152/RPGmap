import { categoryIndex } from './directories.js';
import { createTemplateIndex } from './templates.js';
import { holdings } from './links.js';
import { checkCard, sameData } from './data.js';
import { selectDefinitions, splitLibraryPack } from './format.js';
import { mergeDefinitions } from './library.js';

export const functions = { active:'主动', passive:'被动', spell:'法术', check:'检定', text:'纯文字', combo:'组合' };
export const scopes = { builtin:'内置规则', ruleset:'随规则安装', compendium:'合集库', world:'当前世界', file:'待导入' };

const lower = text => text.normalize('NFKC').toLowerCase();
const keyOf = (...parts) => JSON.stringify(parts);

// Filtering always uses references to the same row. A card in three branches
// is selected, counted and exported once, with its original stable identity.
export function catalogue(records, library, actor) {
  const owned = new Map(), rows = [], byKey = new Map();
  const native = actor?.system && library.native?.(actor);
  if (actor?.system) for (const {group,instance} of holdings(actor.system)) {
    const key = keyOf(group.pack.packId,instance.cardId);
    if (!owned.has(key)) owned.set(key,[]);
    owned.get(key).push(instance.id);
  }
  for (const record of records) {
    const {pack,source} = record;
    const index = createTemplateIndex(pack.templates);
    const resolved = new Map(index.list().map(t => [t.id,t]));
    const tree = categoryIndex(pack.categories);
    for (const card of pack.cards) {
      const identity = keyOf(pack.packId,card.id);
      const template = resolved.get(card.templateId);
      if (!template) throw new Error('找不到模板 ' + card.templateId);
      const category = card.category || template.category;
      const path = category && tree.path(category);
      const folder = category ? tree.label(category) : '未分类';
      const kinds = template.modules.length ? [...template.modules] : ['text'];
      if (kinds.length > 1) kinds.push('combo');
      const key = keyOf(source,pack.packId,card.id);
      // Directory rows only carry reference keys. Reconstruct a temporary
      // lookup for ownership and filters, never for display or operations.
      const lookup = record.directory ? {...card,modules:card.refs} : card;
      const info = library.summary?.(lookup,actor) || {};
      const row = { key, identity, card, pack, source, template, record, folder, kinds, category,
        ancestors:path?.length ? path : category ? [category] : [],
        owned:owned.get(identity) || (native?.(lookup) ? ['native'] : []), mode:info.mode || (kinds[0] === 'text' ? 'manual' : 'automatic'),
        limit:info.limit,
        search:lower([card.name,card.id,card.summary,card.description,card.instructions,card.rules,card.source,
          card.requirements,pack.title,pack.packId,folder,template.name,...(card.tags || [])].filter(Boolean).join('\n')) };
      rows.push(row);
      byKey.set(key,row);
    }
  }
  function search({ query, kind, template, mode, scope, packId, category, state } = {}, fullText) {
    const q = lower(String(query || '').trim());
    const extra = [];
    const direct = rows.filter(row => {
      const match = !q || row.search.includes(q);
      if (!match && !fullText?.has(row.key)) return false;
      const visible =
      (!kind || row.kinds.includes(kind)) && (!template || row.template.id === template) && (!mode || row.mode === mode) &&
      (!scope || row.source === scope) && (!packId || row.pack.packId === packId) &&
      (!category || row.ancestors.includes(category)) &&
      (!state || (state === 'owned' ? row.owned.length : state === 'limited' ? row.limit : !row.owned.length));
      if (!match && visible) extra.push(row);
      return match && visible;
    });
    // Late body matches must not move the checkbox currently under the cursor.
    return extra.length ? direct.concat(extra) : direct;
  }
  function select(keys, loaded = new Map()) {
    const sets = new Map(), seen = new Map();
    for (const key of new Set(keys)) {
      const item = byKey.get(key);
      checkCard(item,'选中的卡片已变化，请刷新');
      const row = item.record.directory ? {...item, pack:loaded.get(item.record)} : item;
      checkCard(row.pack,'卡片详情尚未读取');
      const old = seen.get(row.identity);
      if (old) {
        if (!sameData(selectDefinitions(old.pack,[old.card.id]),selectDefinitions(row.pack,[row.card.id]))) {
          throw new Error('不同来源包含同一编号的不同版本 ' + row.card.name);
        }
        continue;
      }
      seen.set(row.identity,row);
      if (!sets.has(row.pack)) sets.set(row.pack,{total:item.pack.cards.length,ids:[]});
      sets.get(row.pack).ids.push(row.card.id);
    }
    const merged = new Map();
    for (const [pack,{total,ids}] of sets) {
      const part = ids.length === total ? pack : selectDefinitions(pack,ids);
      merged.set(pack.packId,mergeDefinitions(merged.get(pack.packId),part));
    }
    return [...merged.values()].flatMap(splitLibraryPack);
  }
  return { rows,byKey,search,select };
}
