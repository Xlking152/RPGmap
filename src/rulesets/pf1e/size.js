import { activeForm, isForm } from './forms.js';

export const sizeOrder = ['fine', 'diminutive', 'tiny', 'small', 'medium', 'large', 'huge', 'gargantuan', 'colossal'];
const larger = new Set(['enlarge-person', 'enlarge-person-mass', 'animal-growth', 'righteous-might']);
const smaller = new Set(['reduce-person', 'reduce-person-mass']);
const keyOf = (e) => e.source?.actionId?.replace(/^pf1e-spell-/, '');
const live = (e) => e.enabled !== false && e.duration?.remaining !== 0;
const growth = (key) => (larger.has(key) ? 1 : smaller.has(key) ? -1 : 0);

export function effectiveSize(system, effects = []) {
  const start = sizeOrder.indexOf(system.identity?.size || 'medium');
  const form = effects.find((e) => live(e) && growth(keyOf(e)));
  const shape = activeForm(effects);
  const step = shape ? sizeOrder.indexOf(shape.size) - start : form ? growth(keyOf(form)) : 0;
  const end = Math.max(0, Math.min(8, start + step));
  const size = sizeOrder[end];
  const reach = system.combat?.reachFeet ?? 5;
  // Keep a custom reach. Use the tall-creature reach progression only for
  // characters with the normal value for their original size.
  const tall = [0, 0, 0, 5, 5, 10, 15, 20, 30];
  const long = ['animal', 'magic', 'dragon', 'vermin', 'ooze'].includes(shape?.kind);
  const adjusted = long && end >= 5 ? tall[end - 1] : tall[end];
  const reachFeet =
    (shape ? adjusted : step && reach === tall[start] ? tall[end] : reach) +
    (effects.some((e) => live(e) && keyOf(e) === 'long-arm') ? 5 : 0);
  return { size, steps: end - start, reachFeet };
}

export function sizeConflict(id, effects, nextId) {
  const key = id.replace(/^pf1e-spell-/, '');
  const shape = activeForm(effects);
  if (isForm(id)) {
    const before = shape?.effect || effects.find((f) => live(f) && growth(keyOf(f)));
    return before && before.definitionId !== nextId ? { replace: before.definitionId } : null;
  }
  if (!growth(key)) return null;
  if (shape) return { blocked: true };
  const other = effects.find((e) => live(e) && growth(keyOf(e)));
  if (!other) return null;
  if (key.endsWith('person') || key.endsWith('person-mass')) {
    if (keyOf(other).includes('person') && growth(key) !== growth(keyOf(other)))
      return { cancel: other.definitionId };
  }
  return key === keyOf(other) ? null : { blocked: true };
}

const up = {
  1: '1d2',
  '1d2': '1d3',
  '1d3': '1d4',
  '1d4': '1d6',
  '1d6': '1d8',
  '1d8': '2d6',
  '1d10': '2d8',
  '1d12': '3d6',
  '2d4': '2d6',
  '2d6': '3d6',
  '2d8': '3d8',
  '2d10': '4d8',
  '3d6': '4d6',
  '3d8': '4d8',
  '4d6': '6d6',
  '4d8': '6d8',
  '6d6': '8d6',
  '6d8': '8d8',
  '8d6': '12d6',
  '8d8': '12d8',
};
const down = {
  '1d2': '1',
  '1d3': '1d2',
  '1d4': '1d3',
  '1d6': '1d4',
  '1d8': '1d6',
  '1d10': '1d8',
  '1d12': '1d10',
  '2d4': '1d6',
  '2d6': '1d10',
  '2d8': '2d6',
  '2d10': '2d8',
  '3d6': '2d6',
  '3d8': '2d8',
  '4d6': '3d6',
  '4d8': '3d8',
};
const bows = new Set([
  'pf1e-longbow',
  ...'短弓 复合长弓 复合短弓 手弩 双发弩 轻弩 重弩 连发重弩 连发轻弩 袖箭'.split(' ').map((n) => 'chm-weapon-' + n),
]);

export const bowWeapon = (action) => bows.has(action.id);

export function sizeDice(action, combat, dice, rangedProjectile, enlarge = 0) {
  const melee = action.check.attackType === 'melee';
  const bow = bows.has(action.id);
  const change = combat.sizeChange || 0;
  const actual = melee || (rangedProjectile && change < 0) ? change : 0;
  const apparent = Math.max(enlarge, (melee && combat.leadBlades) || (bow && combat.gravityBow) ? 1 : 0);
  if (!actual && !apparent) return null;
  let size = sizeOrder.indexOf(combat.size) - change;
  let value =
    dice ||
    /^(\d+d\d+)(?=$|[+-])/i.exec(action.effects?.damage?.[0]?.formula?.replace(/\s/g, ''))?.[1]?.toLowerCase();
  for (const shift of [actual, apparent]) {
    for (let i = 0; i < Math.abs(shift); i++) {
      if (shift < 0)
        value = size > 4 ? { '2d6': '1d8', '2d8': '1d10', '3d6': '2d6' }[value] || down[value] : down[value];
      else value = size < 4 ? { '1d8': '1d10', '1d10': '2d6', '2d6': '2d8' }[value] || up[value] : up[value];
      if (!value) return { note: '体型变化 · 非标准武器骰请核对' };
      size += Math.sign(shift);
    }
  }
  return { dice: value, note: '武器体型调整 · ' + value };
}
