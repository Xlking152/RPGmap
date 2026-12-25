import { normalizeActionDefinition } from './model.js';
import {
  findPrimaryWeaponItem,
  isStaffLikeName,
  normalizeAmmoSpec,
  weaponItemUsesAmmo,
} from '../actor/weapon-ammo.js';

const GENERIC_UNARMED_ACTION = Object.freeze({
  id: 'default-unarmed-strike',
  name: '徒手打击',
  description: '基础近战徒手打击。',
  category: 'attack',
  icon: 'sem:combat.melee.unarmed',
  iconTone: 'martial',
  rangeMeters: 1.5,
  cost: { type: 'action', label: '标准动作' },
  targeting: { mode: 'single', sizeMeters: 1.5 },
  check: {
    kind: 'attack',
    attackType: 'melee',
    bonusFormula: '@combat.meleeAttack',
    critThreatMin: 20,
    critMultiplier: 2,
    confirmCrit: true,
    defenseStat: 'ac',
  },
  effects: { damage: [{ formula: '1d3', damageType: '钝击', woundType: 'B', label: '徒手打击' }] },
});

/**
 * 解析当前角色已装备主武器对应的攻击动作；未装备武器时回退到规则集默认徒手打击（100% 规则无关）。
 */
export function resolvePrimaryWeaponAction(
  actor,
  { ruleset = null, itemsBySource = {}, inferIcon = () => undefined, worldSettings = null } = {}
) {
  const primaryItem = findPrimaryWeaponItem(actor);
  if (primaryItem) {
    const allActions = [
      ...(Array.isArray(itemsBySource?.actions) ? itemsBySource.actions : []),
      ...(Array.isArray(actor?.system?.actions) ? actor.system.actions : []),
      ...(Array.isArray(ruleset?.actions?.presets) ? ruleset.actions.presets : []),
    ];
    const w = primaryItem.weapon && typeof primaryItem.weapon === 'object' ? primaryItem.weapon : {};
    const ammoSpec = weaponItemUsesAmmo(primaryItem)
      ? normalizeAmmoSpec(
          {
            itemId: w.ammoItemId,
            itemName: w.ammoName,
            perShot: w.ammoPerShot ?? 1,
            infinite: w.infiniteAmmo === true || primaryItem.unlimited === true,
          },
          { allowEmpty: true }
        )
      : null;
    const icon = primaryItem.icon || w.icon || inferIcon({ ...primaryItem, category: 'weapon' });
    const linked = primaryItem.actionId
      ? allActions.find((a) => a && String(a.id) === String(primaryItem.actionId))
      : null;
    if (linked) {
      const unlimited = primaryItem.unlimited || w.infiniteAmmo;
      const merged = normalizeActionDefinition({
        ...linked,
        name: primaryItem.name || linked.name,
        icon: linked.icon || icon,
        ...(unlimited && linked.cost?.type === 'ammo' ? { cost: { ...linked.cost, infinite: true } } : {}),
        ...(unlimited && linked.ammo ? { ammo: { ...linked.ammo, infinite: true } } : {}),
        ...(ammoSpec && !linked.ammo && linked.cost?.type !== 'ammo'
          ? {
              ammo: ammoSpec,
              cost: { type: 'ammo', ...ammoSpec, amount: ammoSpec.perShot, label: ammoSpec.itemName || '弹药' },
            }
          : {}),
      });
      return { ...merged, _weaponItemId: primaryItem.id };
    }
    const isStaff = !w.damageFormula && isStaffLikeName(primaryItem.name);
    const damageFormula = w.damageFormula || (isStaff ? '1d6' : '1d4');
    const damageType = w.damageType || (isStaff ? '钝击' : '挥砍');
    const attackType = w.attackType || 'melee';
    const isRanged = attackType === 'ranged' || attackType === 'ranged_touch';
    const rangeMeters = Number.isFinite(Number(w.rangeMeters)) ? Number(w.rangeMeters) : isRanged ? 15 : 1.5;
    const critThreatMin = Number.isFinite(Number(w.critThreatMin)) ? Number(w.critThreatMin) : 20;
    const critMultiplier = Number.isFinite(Number(w.critMultiplier)) ? Number(w.critMultiplier) : 2;
    const built = normalizeActionDefinition({
      // Keep catalogue identity for focus, training and grip without learning a second copy.
      id: primaryItem.actionId || `weapon:${primaryItem.id}`,
      name: primaryItem.name || '主武器攻击',
      description: primaryItem.description || '',
      category: 'attack',
      icon: isStaff && !primaryItem.icon && !w.icon ? 'sem:combat.melee.staff' : icon,
      ...(primaryItem.iconTone ? { iconTone: primaryItem.iconTone } : {}),
      rangeMeters,
      cost: ammoSpec
        ? { type: 'ammo', ...ammoSpec, amount: ammoSpec.perShot, label: ammoSpec.itemName || '弹药' }
        : { type: 'action', label: '标准动作' },
      ...(ammoSpec ? { ammo: ammoSpec } : {}),
      targeting: { mode: 'single', sizeMeters: rangeMeters || 1.5 },
      check: {
        kind: 'attack',
        attackType,
        bonusFormula: isRanged ? '@combat.rangedAttack' : '@combat.meleeAttack',
        critThreatMin,
        critMultiplier,
        confirmCrit: true,
        defenseStat: 'ac',
      },
      effects: {
        damage: [
          {
            formula: damageFormula,
            damageType,
            woundType: isStaff || /[/／]非致命$/.test(damageType) ? 'B' : 'L',
            label: primaryItem.name || '武器伤害',
          },
        ],
      },
    });
    return {
      ...built,
      _weaponItemId: primaryItem.id,
      _isPrimaryWeapon: true,
      _worldSettings: worldSettings || undefined,
    };
  }
  const fallbackRaw = ruleset?.ui?.hud?.defaultUnarmedAction || GENERIC_UNARMED_ACTION;
  return { ...normalizeActionDefinition(fallbackRaw), _isUnarmedFallback: true };
}
