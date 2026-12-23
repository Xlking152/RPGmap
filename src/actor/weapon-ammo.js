const VALID_ATTACK_TYPES = new Set(['melee', 'ranged', 'touch', 'ranged_touch']);

function cleanStr(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

function posInt(value, fallback = 1, max = 999) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(max, n);
}

export function isStaffLikeName(name) {
  return /法杖|木杖|长杖|quarterstaff|staff/i.test(String(name || ''));
}

/**
 * 规范化可选武器战斗参数（仅在显式提供对象时调用；不污染旧存档物品）。
 */
export function normalizeWeaponSpec(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const spec = {};
  const damageFormula = cleanStr(raw.damageFormula, 80);
  if (damageFormula) spec.damageFormula = damageFormula;
  const damageType = cleanStr(raw.damageType, 40);
  if (damageType) spec.damageType = damageType;
  const attackType = cleanStr(raw.attackType, 24).toLowerCase();
  if (VALID_ATTACK_TYPES.has(attackType)) spec.attackType = attackType;
  if (raw.rangeMeters !== undefined && raw.rangeMeters !== null && raw.rangeMeters !== '') {
    const r = Number(raw.rangeMeters);
    if (Number.isFinite(r) && r >= 0) spec.rangeMeters = Math.round(r * 100) / 100;
  }
  if (raw.critThreatMin !== undefined && raw.critThreatMin !== null && raw.critThreatMin !== '') {
    const c = Math.trunc(Number(raw.critThreatMin));
    if (Number.isFinite(c) && c >= 2 && c <= 20) spec.critThreatMin = c;
  }
  if (raw.critMultiplier !== undefined && raw.critMultiplier !== null && raw.critMultiplier !== '') {
    const m = Math.trunc(Number(raw.critMultiplier));
    if (Number.isFinite(m) && m >= 1 && m <= 6) spec.critMultiplier = m;
  }
  const icon = cleanStr(raw.icon, 160);
  if (icon) spec.icon = icon;
  const ammoItemId = cleanStr(raw.ammoItemId, 120);
  if (ammoItemId) spec.ammoItemId = ammoItemId;
  const ammoName = cleanStr(raw.ammoName, 120);
  if (ammoName) spec.ammoName = ammoName;
  if (raw.ammoPerShot !== undefined && raw.ammoPerShot !== null && raw.ammoPerShot !== '') {
    spec.ammoPerShot = posInt(raw.ammoPerShot, 1);
  }
  if (typeof raw.infiniteAmmo === 'boolean') {
    spec.infiniteAmmo = raw.infiniteAmmo;
  }
  return Object.keys(spec).length ? spec : null;
}

export function normalizeAmmoSpec(raw, { allowEmpty = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const itemId = cleanStr(raw.itemId ?? raw.ammoItemId, 120);
  const itemName = cleanStr(raw.itemName ?? raw.ammoName, 120);
  const infinite = raw.infinite === true || raw.infiniteAmmo === true;
  if (!allowEmpty && !itemId && !itemName && !infinite && raw.perShot === undefined && raw.ammoPerShot === undefined) {
    return null;
  }
  const perShot = posInt(raw.perShot ?? raw.ammoPerShot ?? raw.amount, 1);
  return {
    ...(itemId ? { itemId } : {}),
    ...(itemName ? { itemName } : {}),
    perShot,
    ...(infinite ? { infinite: true } : {}),
  };
}

export function findPrimaryWeaponItem(actor) {
  const inventory = Array.isArray(actor?.system?.inventory) ? actor.system.inventory : [];
  let firstEquipped = null;
  for (const item of inventory) {
    if (!item || typeof item !== 'object') continue;
    if (String(item.category) !== 'weapon' || item.equipped !== true) continue;
    if ((Number(item.quantity) || 0) <= 0) continue;
    if (item.isPrimary === true) return item;
    if (!firstEquipped) firstEquipped = item;
  }
  return firstEquipped;
}

export function findActorAmmoItem(actor, ammoSpec) {
  if (!actor || !ammoSpec || typeof ammoSpec !== 'object') return null;
  const inventory = Array.isArray(actor?.system?.inventory) ? actor.system.inventory : [];
  const itemId = cleanStr(ammoSpec.itemId ?? ammoSpec.ammoItemId, 120);
  if (itemId) {
    const byId = inventory.find(entry => entry && String(entry.id) === itemId);
    if (byId) return byId;
  }
  const itemName = cleanStr(ammoSpec.itemName ?? ammoSpec.ammoName, 120).toLowerCase();
  if (itemName) {
    const byAmmoName = inventory.find(entry => entry && String(entry.category) === 'ammo' && String(entry.name || '').trim().toLowerCase() === itemName);
    if (byAmmoName) return byAmmoName;
    const byAnyName = inventory.find(entry => entry && String(entry.name || '').trim().toLowerCase() === itemName);
    if (byAnyName) return byAnyName;
  }
  return null;
}

export function isInfiniteAmmoEnabled({ ammoSpec = null, worldSettings = null } = {}) {
  return Boolean(ammoSpec?.infinite === true || ammoSpec?.infiniteAmmo === true || worldSettings?.infiniteAmmo === true);
}

export function weaponItemUsesAmmo(item) {
  const w = item?.weapon;
  if (!w || typeof w !== 'object') return false;
  return Boolean(w.ammoItemId || w.ammoName || w.infiniteAmmo === true || Number(w.ammoPerShot) > 0);
}

export function buildWeaponSummary(item, actor, { worldSettings = null } = {}) {
  if (!item || typeof item !== 'object') return null;
  const w = item.weapon && typeof item.weapon === 'object' ? item.weapon : {};
  const isStaff = !w.damageFormula && isStaffLikeName(item.name);
  const usesAmmo = weaponItemUsesAmmo(item);
  const ammoSpec = usesAmmo ? normalizeAmmoSpec({
    itemId: w.ammoItemId,
    itemName: w.ammoName,
    perShot: w.ammoPerShot ?? 1,
    infinite: w.infiniteAmmo === true || item.unlimited === true,
  }, { allowEmpty: true }) : null;
  const matchedAmmo = ammoSpec ? findActorAmmoItem(actor, ammoSpec) : null;
  const infinite = ammoSpec ? matchedAmmo?.unlimited === true || isInfiniteAmmoEnabled({ ammoSpec, worldSettings }) : false;
  const remaining = matchedAmmo ? Math.max(0, Math.floor(Number(matchedAmmo.quantity) || 0)) : 0;
  return {
    id: String(item.id || ''),
    name: String(item.name || item.id || '武器'),
    damageFormula: w.damageFormula || (isStaff ? '1d6' : '1d4'),
    damageType: w.damageType || (isStaff ? '钝击' : '挥砍'),
    attackType: w.attackType || 'melee',
    rangeMeters: Number.isFinite(Number(w.rangeMeters)) ? Number(w.rangeMeters) : 1.5,
    ...(w.ammoItemId ? { ammoItemId: w.ammoItemId } : {}),
    ...(w.ammoName ? { ammoName: w.ammoName } : {}),
    ...(ammoSpec ? {
      ammoPerShot: ammoSpec.perShot,
      ammoRemaining: remaining,
      infiniteAmmo: infinite,
      ammoSufficient: infinite || remaining >= ammoSpec.perShot,
    } : {}),
  };
}
