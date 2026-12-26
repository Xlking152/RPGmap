import { createHash } from 'node:crypto';
import { checkCard, checkId, sameData } from '../../src/rule-cards/data.js';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const conflict = 'document_field_conflict';

// Only identifiers needed for native ownership, limits and mode filters.
// Never send execution parameters or the description in a directory row.
export function compactCardPack(pack) {
  const cards = pack.cards.map(({id,name,templateId,category,icon,tags,access,modules}) => {
    const card = {id,name,templateId};
    if (category) card.category = category;
    if (icon) card.icon = icon;
    if (tags) card.tags = tags;
    if (access) card.access = access;
    if (modules) card.refs = Object.fromEntries(Object.entries(modules).map(([key,part])=>{
      const ref = {};
      for (const field of ['ref','type','learn']) if (Object.hasOwn(part,field)) ref[field] = part[field];
      return [key,ref];
    }));
    return card;
  });
  return {...pack,cards};
}

const descriptors = new WeakMap();
function describe(ruleset,record) {
  if (record.directory) return record;
  const {source,visibility,pack} = record;
  const identity = [ruleset.id,ruleset.version,ruleset.metadata?.packageFingerprint,source,visibility];
  // Immutable rule data is shared by every reader of this world. Personal
  // files are parsed afresh; weak keys cannot keep a withdrawn edition alive.
  const key = JSON.stringify(identity);
  const hit = descriptors.get(pack);
  if (hit?.key === key) return hit.row;
  const row = {source,visibility,pack:compactCardPack(pack),directory:true,stamp:digest([...identity,pack])};
  descriptors.set(pack,{key,row});
  return row;
}

export function directoryRecords(ruleset,records) {
  return records.map(record=>describe(ruleset,record));
}

const searchText = new WeakMap();
export function searchableCards(pack) {
  if (!searchText.has(pack)) {
    searchText.set(pack,pack.cards.map(c => [c.id,[c.summary,c.description,c.instructions,c.rules,c.source,c.requirements]
      .filter(Boolean).join('\n').normalize('NFKC').toLowerCase()]));
  }
  return searchText.get(pack);
}

// Read a fresh, authorized snapshot for every request. A stamp only guards
// a selection against replacement, never grants access to that selection.
export async function readCardView(store,ruleset,session,params,closed = () => false) {
  const view = params.get('view');
  if (!view) return store.list(ruleset,session);
  checkCard(['directory','detail','search'].includes(view),'未知的规则卡视图');
  const snapshot = await store.list(ruleset,session,{directory:true});
  const {records,...info} = snapshot;
  if (view === 'directory') return {...info,records:directoryRecords(ruleset,records)};
  const load = async (record,ids) => {
    if (!record.directory) return record;
    const pack = await store.builtin.detail(ruleset,record.pack.packId,ids,record.pack);
    checkCard(pack && pack.revision === record.pack.revision,'规则卡版本已变化，请刷新合集',conflict);
    return {source:record.source,visibility:record.visibility,pack};
  };
  if (view === 'search') {
    const q = params.get('q');
    checkCard(q && q.length <= 512,'请输入 1 到 512 个字符');
    const query = q.normalize('NFKC').toLowerCase();
    const matches = [];
    for (const record of records) {
      // Yield between packs so a superseded query need not load further groups.
      if (record.directory) await new Promise(resolve => setImmediate(resolve));
      if (closed()) return;
      const {packId} = record.pack;
      const rows = record.directory && store.builtin.searchRows
        ? await store.builtin.searchRows(ruleset,packId)
        : searchableCards((await load(record)).pack);
      if (closed()) return;
      if (record.directory) checkCard(rows.length === record.pack.cards.length &&
        rows.every(([id],i)=>id === record.pack.cards[i].id),'规则卡检索结果与目录不符',conflict);
      const ids = rows.filter(([,text])=>text.includes(query)).map(([id])=>id);
      if (ids.length) matches.push({source:record.source,packId,stamp:describe(ruleset,record).stamp,ids});
    }
    return {...info,matches};
  }
  const source = params.get('source'), packId = params.get('packId');
  checkId(packId);
  const row = records.find(r=>r.source === source && r.pack.packId === packId);
  const stamp = params.get('stamp');
  checkCard(row && stamp && stamp === describe(ruleset,row).stamp,'规则卡来源已变化，请刷新合集',conflict);
  const ids = new Set(params.getAll('cardId'));
  for (const id of ids) checkId(id);
  const select = pack => {
    if (!ids.size) return pack;
    const cards = pack.cards.filter(card=>ids.has(card.id));
    checkCard(cards.length === ids.size,'所选卡片已变化，请刷新合集',conflict);
    return {...pack,cards};
  };
  // A packaged directory and its content may have been exported at different
  // times. Reject a stale selection even when its revision label was reused.
  const header = row.directory && select(row.pack);
  const record = await load(row,ids);
  const pack = select(record.pack);
  checkCard(!header || sameData(header,compactCardPack(pack)),'规则卡详情与目录不符',conflict);
  return {...info,record:{...record,stamp,pack}};
}
