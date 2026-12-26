import { MAX_ACTOR_ACTIONS } from '../actions/model.js';
import { checkCard, sameData } from './data.js';
import { grantCollections, holdings } from './links.js';

// Only adapters produce grants. A content file never gets to name a storage
// path. One native row can serve several cards or predate all of them.
const conflict = 'document_field_conflict';

function otherLink(system, instance, link) {
  for (const { instance: other } of holdings(system)) {
    if (other === instance) continue;
    const match = other.links.find(l => l.collection === link.collection && l.id === link.id);
    if (match) return match;
  }
}

export function attachGrants(system, instance, grants) {
  const notes = [];
  for (const { collection, item, matches, compatible } of grants) {
    checkCard(grantCollections.includes(collection) && item?.id, '无法定位卡片效果');
    const rows = system[collection] ||= [];
    const existing = rows.find(row => row.id === item.id || matches?.(row));
    const link = { collection, id: item.id };
    if (existing) {
      checkCard(compatible ? compatible(existing) : sameData(existing, item),
        '已有同编号但内容不同的能力 ' + item.id, conflict);
      link.id = existing.id;
      notes.push('沿用已有的' + (existing.name || existing.id) + (existing.enabled === false ? '（仍为停用）' : ''));
    } else {
      if (collection === 'actions') checkCard(rows.length < MAX_ACTOR_ACTIONS, '角色动作达到上限', 'actor_action_limit');
      rows.push(item);
      // Only the creator records the original. Never remove a pre-existing
      // skill or overwrite an actor's later edits on disable or removal.
      link.original = structuredClone(item);
    }
    instance.links.push(link);
  }
  // Some trusted ruleset operations require the native entry to exist first
  // (learning a spell in a book). This still runs on the disposable draft.
  for (const grant of grants) grant.afterAttach?.();
  return notes;
}

export function releaseGrants(system, instance, keep) {
  for (const link of instance.links) {
    if (!link.original) continue;
    checkCard(grantCollections.includes(link.collection) && link.id === link.original.id, '卡片的来源记录无效');
    const borrower = otherLink(system, instance, link);
    if (borrower) {
      borrower.original = link.original;
      continue;
    }
    const rows = system[link.collection] || [];
    const i = rows.findIndex(row => row.id === link.id);
    if (i === -1) continue;
    if (keep?.(system, link)) continue;
    // A zero-rank skill that has since been trained belongs to the character.
    if (link.collection === 'skills' && !sameData(rows[i], link.original)) continue;
    checkCard(sameData(rows[i], link.original), '关联能力已经修改，请重新核对 ' + link.id, conflict);
    rows.splice(i, 1);
  }
  instance.links = [];
}
