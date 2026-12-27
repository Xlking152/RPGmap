import { readRuntimeState } from '../engine/state-access.js';

// Numeric keys, open dialogs and deferred clicks cannot outlive their owner.
// Include the scene: independent actors can share IDs on different maps.
export function combatScope(api) {
  const world = readRuntimeState(api).preferences?.worldV2;
  const ref = world?.ruleset, rules = api.ruleset;
  if ((ref?.id && ref.id !== rules?.id) || (ref?.version && ref.version !== rules?.version)
    || (ref?.fingerprint && ref.fingerprint !== rules?.metadata?.packageFingerprint)) return null;
  return JSON.stringify([world?.id, world?.activeSceneId, rules?.id, rules?.version, rules?.metadata?.packageFingerprint]);
}

// Ordinary movement and edits are turn-locked. An owner may still respond
// to an incoming attack or open the HUD to make a verified opportunity.
export function canRespond(api, token) {
  if (api.multiplayer?.canControlToken?.(token.id)) return true;
  if (token.affiliationType || token.audienceRestricted ||
      api.multiplayer?.getActorAccessLevel?.(token.actorId) !== 'owner') return false;
  return readRuntimeState(api).preferences?.worldV2?.actors?.some(a => a.id === token.actorId && a.type === 'pc');
}

export function watchCombatScope(api, close) {
  if (!api?.on) return () => {};
  const origin = combatScope(api);
  const check = () => { if (origin !== combatScope(api)) close(); };
  const off = [api.on('state:import', check), api.on('world:change', check),
    api.on('scene:activate', close), api.on('app:destroy', close)];
  return () => off.splice(0).forEach(dispose => dispose?.());
}

export function readPath(obj, path) {
  if (!obj || !path) return undefined;
  return String(path).split('.').reduce((value, part) => value != null && Object.hasOwn(value, part) ? value[part] : undefined, obj);
}

export function collectHudResources(derived, hud = {}) {
  const result = [];
  const add = (label, current, max) => {
    if (Number(max) > 0 && Number.isFinite(Number(current))) result.push({ label, current: Number(current), max: Number(max) });
  };
  for (const { filter } of hud.commandMenus || []) {
    const slots = readPath(derived, filter?.slots);
    if (Array.isArray(slots)) for (const slot of slots) add(slot.level + '环', slot.current, slot.max);
    const resources = readPath(derived, filter?.resources);
    if (Array.isArray(resources)) for (const res of resources) {
      if (!res.custom) add(res.name, res.current, res.max);
    }
  }
  return result;
}
