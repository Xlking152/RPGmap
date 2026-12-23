export function readPath(obj, path) {
  if (!obj || !path) return undefined;
  return String(path).split('.').reduce((value, part) => value?.[part], obj);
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
