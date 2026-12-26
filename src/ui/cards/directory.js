import { checkCard } from '../../rule-cards/data.js';

const stale = '规则卡来源已变化，请刷新合集后重试';

// The search service returns ids only. Never apply a result to a different
// edition, even if another source uses the same pack and card identifiers.
export function fullTextKeys(records,matches) {
  const keys = new Set();
  for (const {source,packId,stamp,ids} of matches) {
    checkCard(records.some(r=>r.directory && r.source===source && r.pack.packId===packId && r.stamp===stamp),stale);
    for (const id of ids) keys.add(JSON.stringify([source,packId,id]));
  }
  return keys;
}

// Request just the chosen cards. Split on encoded URL length so long Unicode
// ids work through proxies without fetching the definitions of unrelated cards.
export async function readDefinitions(read,record,ids,signal) {
  const {source,stamp,pack,visibility} = record;
  const header = {view:'detail',source,packId:pack.packId,stamp};
  const directory = pack.cards.map(c=>c.id);
  const requested = ids ? directory.filter(id=>ids.has(id)) : directory;
  checkCard(requested.length && (!ids || ids.size === requested.length),stale);
  const batches = [new URLSearchParams(header)];
  if (ids && (requested.length === 1 || requested.length < directory.length)) {
    const start = String(batches[0]).length;
    let size = start;
    for (const id of requested) {
      const n = String(new URLSearchParams({cardId:id})).length+1;
      if (size+n > 6*1024) {
        batches.push(new URLSearchParams(header));
        size = start;
      }
      batches.at(-1).append('cardId',id);
      size += n;
    }
  }
  let full;
  const cards = new Map();
  for (const query of batches) {
    const {record:next} = await read(query,signal);
    checkCard(!next?.directory && next?.source===source && next.stamp===stamp && next.visibility===visibility &&
      next.pack.ruleset===pack.ruleset && next.pack.packId===pack.packId && next.pack.revision===pack.revision,stale);
    full = next.pack;
    for (const card of full.cards) cards.set(card.id,card);
  }
  checkCard(cards.size===requested.length && requested.every(id=>cards.has(id)),stale);
  return {...full,cards:requested.map(id=>cards.get(id))};
}

export function selectionRequests(index,selected,records,target) {
  const requests = new Map(), sources = new Set();
  for (const key of selected) {
    const row = index.byKey.get(key);
    checkCard(row,stale);
    sources.add(row.pack.packId);
    if (!row.record.directory) continue;
    if (!requests.has(row.record)) requests.set(row.record,new Set());
    requests.get(row.record).add(row.card.id);
  }
  // A replacement preview must also show deleted rows and the old text.
  if (target === 'compendium') for (const record of records) {
    if (record.directory && record.source===target && sources.has(record.pack.packId)) requests.set(record,null);
  }
  return requests;
}
