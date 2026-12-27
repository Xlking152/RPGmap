import { findActorAmmoItem, findPrimaryWeaponItem, weaponItemUsesAmmo } from '../actor/weapon-ammo.js';
import { ACTION_COST_TYPES, normalizeActionDefinition } from './model.js';
import { resolveWeaponItemAction } from './primary-weapon.js';

const rows = value => Array.isArray(value) ? value : [];

export function isTouchWeapon(action) {
  return Boolean(action?._weaponItemId) && action.check?.kind === 'attack'
    && ['touch', 'ranged_touch'].includes(action.check.attackType);
}

function singleDamage(action, { unarmed = false, item = null } = {}) {
  const { check, cost, effects, targeting, terrain } = action;
  const standard = check.kind === 'attack' && ['melee', 'ranged'].includes(check.attackType);
  if (!standard && !(unarmed && check.kind === 'ruleset_check') && !(item && isTouchWeapon(action))) return false;
  return action.category === 'attack' &&
    targeting.mode === 'single' && check.defenseStat !== 'cmd' &&
    cost?.type !== 'spellSlot' && !terrain.enabled && effects.damage.length > 0 &&
    !effects.healing && !effects.applyStatuses.length && !effects.removeStatuses.length &&
    !effects.conditionalEffects.some(c => c.applyStatuses.length || c.removeStatuses.length);
}

export function isWeaponAction(raw) {
  return raw?.category === 'attack' && singleDamage(normalizeActionDefinition(raw));
}

// Distinct item IDs may legitimately use the same catalogue action. Repeated
// IDs in the same collection, however, cannot be addressed unambiguously.
function uniqueById(entries, key = entry => entry?.id) {
  const map = new Map();
  for (const entry of entries) {
    const id = key(entry);
    if (typeof id !== 'string' || !id || id.trim() !== id) continue;
    map.set(id, map.has(id) ? null : entry);
  }
  return map;
}

function weaponIndex(actor) {
  const items = rows(actor.system.inventory);
  const inventory = uniqueById(items);
  const actions = uniqueById(rows(actor.system.actions));
  // Include depleted and ambiguous bindings so their learned templates
  // cannot reappear as free attacks. Legacy custom weapons also generate IDs.
  const bindings = uniqueById(items.filter(item => item?.category === 'weapon'),
    item => item.actionId || (item.id && ('weapon:' + item.id).slice(0, 120)));
  return { inventory, actions, bindings };
}

function usableWeapon(item, inventory) {
  return item?.category === 'weapon' && inventory.get(item.id) === item &&
    Number.isSafeInteger(Number(item.quantity)) && Number(item.quantity) > 0;
}

// An action ID alone cannot disambiguate inventory copies. Off-hand choices
// need either an independent learned attack or exactly one valid binding.
export function listLearnedWeaponActions(actor) {
  if (!actor?.system || actor.audienceRestricted) return [];
  const { inventory, actions, bindings } = weaponIndex(actor);
  const result = [];
  for (const [id, learned] of actions) {
    if (!isWeaponAction(learned)) continue;
    const item = bindings.get(id);
    if (item === undefined) result.push(learned);
    else if (usableWeapon(item, inventory) && item.actionId === id) result.push(resolveWeaponItemAction(actor, item));
  }
  return result;
}

// Build choices from the caster's own data. Presets can describe a real
// weapon, but are never a free-standing list of attacks available to players.
export function listAttackWeapons(actor, { ruleset, worldSettings = null } = {}) {
  if (!actor?.system || actor.audienceRestricted) return [];
  const options = { ruleset, worldSettings };
  const primary = findPrimaryWeaponItem(actor);
  const { inventory, actions, bindings } = weaponIndex(actor);
  const choices = [];
  function add(ref, action, item = null, isPrimary = false) {
    if (!singleDamage(action, { unarmed: ref === 'unarmed', item })) return;
    if (ruleset?.combat?.isSupportedSpell?.(action, ruleset) || ruleset?.actions?.maneuverProfile?.(action, actor) ||
      ruleset?.actor?.ruleCards?.pack?.active?.fromAction?.(action)?.type === 'ability') return;
    const cost = action.cost;
    if (cost?.type && !ACTION_COST_TYPES.includes(cost.type)) return;
    // The host can pay one cost per action. Never silently replace a
    // resource with ammunition or debit the first of two duplicate IDs.
    if (cost?.type === 'resource' && (action.ammo || weaponItemUsesAmmo(item))) return;
    const ammo = cost?.type === 'ammo' ? cost : action.ammo;
    if (ammo && inventory.get(findActorAmmoItem(actor, ammo)?.id) === null) return;
    const row = { ref, action, item, primary: isPrimary };
    if (isPrimary) choices.unshift(row);
    else choices.push(row);
  }
  for (const item of inventory.values()) {
    if (!usableWeapon(item, inventory)) continue;
    if (item.actionId && actions.get(item.actionId) === null) continue;
    const action = resolveWeaponItemAction(actor, item, options);
    add('item:' + item.id, action, item, primary === item);
  }
  const unarmed = !ruleset?.ui?.layout || ruleset.ui.hud?.defaultUnarmedAction
    ? resolveWeaponItemAction(actor, null, options) : null;
  for (const entry of actions.values()) {
    if (entry?.category !== 'attack' || entry.id === unarmed?.id || bindings.has(entry.id)) continue;
    if (ruleset?.combat?.learnedWeapon?.(entry) === false) continue;
    add('action:' + entry.id, normalizeActionDefinition(entry));
  }
  if (unarmed) add('unarmed', unarmed, null, !primary);
  return choices;
}

export function resolveAttackWeapon(actor, ref, options) {
  if (typeof ref !== 'string' || !ref) return null;
  return listAttackWeapons(actor, options).find(row => row.ref === ref) || null;
}
