import { cardShape, checkCard, checkId, sameData } from './data.js';
import { LIBRARY_KIND, LIBRARY_VERSION } from './format.js';
import { createTemplateIndex } from './templates.js';

const conflict = 'document_field_conflict';
const counts = pack => [pack.cards.length,pack.templates?.length || 0,pack.categories?.length || 0];
export const expectation = record => ({
  revision:record.pack.revision,visibility:record.visibility,counts:counts(record.pack),
  ...(record.source === 'compendium' && record.stamp && {stamp:record.stamp}),
});

export function checkExpected(current, expected) {
  // Older previews only recorded visibility and revision. New previews
  // also notice same-edition additions before a replace or removal.
  cardShape(expected,['revision','visibility'],['counts','stamp'],'原版本');
  checkCard(current && expected.revision === current.pack.revision && expected.visibility === current.visibility &&
    (expected.stamp === undefined || typeof expected.stamp === 'string' && expected.stamp === current.stamp) &&
    (expected.counts === undefined || sameData(expected.counts,counts(current.pack))),
    '预览后原包或可见范围已变化，请刷新',conflict);
}

// The label is editable, so always compare identifiers. Include inherited
// changes even when all of the leaf definitions are byte-for-byte unchanged.
export function definitionDiff(old, pack) {
  const byId = new Map(old?.cards.map(c => [c.id,c]) || []);
  const before = old && createTemplateIndex(old.templates);
  const after = createTemplateIndex(pack.templates);
  const rows = [];
  for (const card of pack.cards) {
    const previous = byId.get(card.id);
    byId.delete(card.id);
    const fields = previous ? [...new Set([...Object.keys(previous),...Object.keys(card)])]
      .filter(k => !sameData(previous[k],card[k])) : [];
    if (previous && !sameData(before.resolve(previous.templateId),after.resolve(card.templateId))) fields.push('template');
    rows.push({card,previous,fields,...(fields.length && {beforePack:old,afterPack:pack}),disposition:!previous ? 'add' : fields.length ? 'update' : 'skip'});
  }
  for (const card of byId.values()) rows.push({card,previous:card,fields:[],disposition:'remove'});
  return rows;
}

// The same check runs in the store and the World operation. Callers may
// explicitly confirm another revision, never overwrite modified content
// carrying the same id and revision. A scoped change can adjust visibility.
export function publication(library, current, request, target) {
  checkCard(library, '当前规则未启用通用规则卡');
  const shared = target === 'world';
  cardShape(request,['pack'],shared ? ['expected'] : ['expected','visibility'],'安装设置');
  const visibility = shared ? 'players' : request.visibility ?? 'gm';
  checkCard(['players','gm'].includes(visibility),'卡包可见范围无效');
  const {pack,status,retained = 0} = library.compare(request.pack,current ? [current.pack] : [],target);
  checkCard(!pack.packId.startsWith('builtin.'),'编号由内置规则提供，请另存为新包',conflict);
  const expected = request.expected;
  if (expected !== undefined) checkExpected(current,expected);
  checkCard(status !== 'conflict','同编号版本的内容不同，请修改版本后重新预览',conflict);
  checkCard(!retained || visibility === current.visibility,
    '请按原可见范围追加，调整可见范围须选齐原有卡片',conflict);
  const changed = status !== 'skip' || visibility !== current.visibility;
  checkCard(!current || !changed || expected,'同编号版本或可见范围已变化，请比较版本后更新',conflict);
  return { pack,visibility,changed,retained,status };
}

export function assertWorldPacks(packs, rulesetId) {
  if (packs === undefined) return;
  checkCard(Array.isArray(packs),'世界卡包目录无效');
  const ids = new Set();
  for (const pack of packs) {
    checkId(pack?.packId);
    checkId(pack.revision);
    checkCard(pack.kind === LIBRARY_KIND && pack.version === LIBRARY_VERSION && Array.isArray(pack.cards) &&
      pack.cards.length && pack.ruleset === rulesetId &&
      !ids.has(pack.packId) && !pack.packId.startsWith('builtin.'),'世界规则卡来源或编号无效');
    ids.add(pack.packId);
  }
}

export function editWorldPacks(world, payload, ruleset, remove) {
  checkCard(payload.worldId === world.id && ruleset?.id === world.ruleset.id,'目标世界或规则已切换',conflict);
  const list = [...(world.ruleCardPacks || [])];
  const {worldId,...request} = payload;
  const id = remove ? request.packId : request.pack?.packId;
  const index = list.findIndex(p => p.packId === id);
  const old = list[index];
  if (remove) {
    cardShape(request,['packId','revision'],['counts'],'取消共享');
    checkCard(old && old.revision === request.revision &&
      (request.counts === undefined || sameData(request.counts,counts(old))),'卡包版本已变化',conflict);
    list.splice(index,1);
  } else {
    const result = publication(ruleset.actor.cardLibrary,old && {pack:old,visibility:'players'},request,'world');
    if (!result.changed) return false;
    if (old) list[index] = result.pack;
    else list.push(result.pack);
  }
  world.ruleCardPacks = list;
  return true;
}
