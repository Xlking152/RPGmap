import { sameData } from './data.js';

// Read-only helpers shared with the old editors. A link to an ability that
// already existed on the character is not ownership of that ability.
export const grantCollections = Object.freeze(['actions', 'features', 'skills']);

export function* holdings(system) {
  for (const group of system.cardLibrary || []) {
    for (const instance of group.instances) yield { group, instance };
  }
}

export function ownsGrant(system, collection, id) {
  if (!id) return false;
  for (const { instance } of holdings(system)) {
    if (instance.links.some(link => link.original && link.collection === collection && link.id === id)) return true;
  }
  return false;
}

// A borrowed row can be trained or toggled by its owner. Its identity must
// stay valid until every active card has released it.
export function linkedCard(system, collection, id) {
  if (!id) return;
  let borrower;
  for (const { instance } of holdings(system)) {
    const link = instance.links.find(l => l.collection === collection && l.id === id);
    if (!link || !instance.enabled) continue;
    if (link.original) return instance;
    borrower ||= instance;
  }
  return borrower;
}

export function allowsLinkedEdit(system, collection, row, next) {
  if (!linkedCard(system, collection, row.id)) return true;
  if (!next || row.id !== next.id) return false;
  if (collection === 'skills') return next.name === row.name && next.ability === row.ability;
  if (collection === 'features' && !ownsGrant(system, collection, row.id) && typeof next.enabled === 'boolean') {
    return sameData({...row, enabled:next.enabled}, next);
  }
  return sameData(row,next);
}

export function withoutOwnedGrants(actor) {
  if (!actor.system.cardLibrary?.length) return actor;
  const system = { ...actor.system };
  const owned = new Map();
  for (const { instance } of holdings(system)) {
    for (const link of instance.links) {
      if (!link.original) continue;
      if (!owned.has(link.collection)) owned.set(link.collection, new Set());
      owned.get(link.collection).add(link.id);
    }
  }
  for (const [key, ids] of owned) {
    if (grantCollections.includes(key)) system[key] = (system[key] || []).filter(row => !ids.has(row.id));
  }
  delete system.cardLibrary;
  return { ...actor, system };
}
