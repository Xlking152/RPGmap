export function itemLightDepleted(item) {
  return Number(item.quantity ?? 1) <= 0
    || (Number(item.charges?.max) > 0 && Number(item.charges.current) <= 0);
}

// Lighting is switched on only by actor.itemLight. Inventory edits may change
// an existing emitter or switch it off, never create one from a stale lit flag.
export function reconcileItemLight(actor, itemId, refreshSettings = false) {
  const item = actor.system.inventory?.find(entry => entry.id === itemId);
  const light = item?.lighting;
  const effect = actor.effects?.find(entry => entry?.lightSource?.sourceItemId === itemId);
  if (light && (!effect || itemLightDepleted(item))) light.lit = false;
  if (effect && !light?.lit) {
    actor.effects = actor.effects.filter(entry => entry?.lightSource?.sourceItemId !== itemId);
  } else if (effect && refreshSettings) {
    const source = { active: true, sourceItemId: itemId };
    for (const key of ['preset', 'brightCells', 'dimCells', 'color']) {
      if (light[key] != null) source[key] = light[key];
    }
    effect.lightSource = source;
  }
  return light;
}

// Old saves may have unrelated inline effects with a sourceItemId. Remove
// only the effects the equipment operation itself created.
export function removeStaleItemLights(actor) {
  if (!actor.effects?.some(effect => effect?.lightSource?.sourceItemId)) return;
  const inventory = new Map((actor.system.inventory || []).map(item => [item.id, item]));
  actor.effects = actor.effects.filter(effect => {
    const id = effect?.lightSource?.sourceItemId;
    if (!id || (effect.id !== 'item-light:' + id && effect.id !== 'item-light-' + id)) return true;
    const item = inventory.get(id);
    if (!item?.lighting?.lit) return false;
    if (!itemLightDepleted(item)) return true;
    item.lighting.lit = false;
    return false;
  });
}
