import { lightWeapons, weaponSeries } from './attack-series.js';
import { abilityFromAction } from './ability-card.js';
import { selectCritical } from './critical.js';
import { weaponDamageTypes } from './damage.js';
import { hasFeat } from './gear.js';
import { powerReference } from './granted-powers.js';
import { maneuverKey, vitalWeaponDice } from './maneuvers.js';
import { attackHand } from './weapon-training.js';
import { isTouchWeapon, isWeaponAction, listLearnedWeaponActions } from '../../actions/attack-weapons.js';

const flags = new Set([
  'powerAttack', 'deadlyAim', 'flanking', 'targetInMelee', 'vitalStrike', 'lethalUnarmed', 'nonlethal',
  'opportunity', 'movingOpportunity', 'duel', 'surprise', 'singleAdjacent', 'flurry',
]);
const options = new Set([...flags, 'hand', 'weaponDamageType', 'mounted', 'movementSquare',
  'criticalFeats', 'checkBonus', 'damageBonus', 'label', 'offhandActionId']);

export function availableHands(action) {
  if (action.check?.attackType !== 'melee') return [];
  if (attackHand(action) === 'two') return ['two'];
  return lightWeapons.has(action.id) ? ['main', 'off'] : ['main', 'two', 'off'];
}

// A standalone combat maneuver or attack feat still has its own HUD
// action. Learning it does not put another weapon in the inventory.
export function learnedWeapon(action) {
  return !action.id.startsWith('chm-combat-') && action.id !== 'pf1e-power-attack' && action.id !== 'pf1e-sneak-attack';
}

function canUseOffhand(action) {
  return action?.category === 'attack' && availableHands(action).includes('off')
    && ['none', 'action'].includes(action.cost?.type) && !action.ammo
    && learnedWeapon(action) && isWeaponAction(action) && !maneuverKey(action.id) && !powerReference(action.id) && !abilityFromAction(action);
}

// Offhand requests identify an already learned action (not an item ref).
// Avoid ambiguous IDs and wielding the selected weapon twice.
export function availableOffhands(action, actor) {
  if (!availableHands(action).includes('main')) return [];
  return listLearnedWeaponActions(actor).filter(entry =>
    (entry.id !== action.id || entry.id === 'pf1e-unarmed-strike') && canUseOffhand(entry));
}

// The previous PF1e dialog sent -1/+2 in addition to selecting the feat.
export function normalizeModifiers(situationalModifiers) {
  if (situationalModifiers?.powerAttack &&
      situationalModifiers.checkBonus === -1 && situationalModifiers.damageBonus === 2) {
    situationalModifiers.checkBonus = situationalModifiers.damageBonus = 0;
  }
}

export function tradeoffRestriction(action, actor) {
  if (action.id === 'pf1e-power-attack') return '此动作自带猛力攻击，关闭时请改选普通武器';
  const ranged = action.check?.attackType === 'ranged';
  if (ranged && ['touch', 'touchAc'].includes(action.check.defenseStat)) return '接触攻击不能使用致命瞄准';
  const name = ranged ? '致命瞄准' : '猛力攻击';
  return hasFeat(actor, name) ? '' : '需先获得并启用「' + name + '」专长';
}

export function vitalRestriction(action, combat) {
  const dice = action.id === 'pf1e-unarmed-strike' && combat.unarmed;
  return vitalWeaponDice(action, dice) ? '' : '要害打击需要标准武器伤害骰';
}

// Validate only choices for the one-off weapon selector. The pre-existing
// free-form GM dialog and MCP retain their independent adjudication options.
// The host resolves the actual weapon, viewer permissions and target first.
function checkOptions(action, actor, combat, m, fullAttack) {
  const touch = isTouchWeapon(action);
  if (!actor?.system || !combat || !action || action.category !== 'attack' || action.check?.kind !== 'attack'
      || (!touch && !['melee', 'ranged'].includes(action.check.attackType))) return '请选择角色可用的近战或远程武器';
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof fullAttack !== 'boolean') return '无效的本次攻击设置';
  for (const [key, value] of Object.entries(m)) {
    if (!options.has(key)) return '本次攻击包含不支持的选项';
    if (flags.has(key) && value !== undefined && typeof value !== 'boolean') return '无效的攻击选项开关';
  }
  if (m.label !== undefined && (typeof m.label !== 'string' || m.label.length > 60)) return '请使用不超过 60 字的临时修正名';
  if ([m.checkBonus, m.damageBonus].some(n => n !== undefined && (!Number.isSafeInteger(n) || Math.abs(n) > 99))) {
    return '临时修正须为 −99 至 +99 的整数';
  }
  if (touch && (fullAttack || Object.keys(m).some(key => !['checkBonus', 'damageBonus', 'label'].includes(key)))) {
    return '接触武器仅支持单次攻击和临时修正';
  }
  const melee = action.check.attackType === 'melee';
  if (!melee && (m.hand !== undefined || m.powerAttack !== undefined || m.flanking || m.opportunity ||
      m.nonlethal || m.lethalUnarmed || m.movingOpportunity)) return '当前武器不能使用近战选项';
  if (melee && (m.deadlyAim !== undefined || m.targetInMelee || m.mounted !== undefined)) return '当前武器不能使用远程选项';
  if (m.mounted !== undefined && !['double', 'run'].includes(m.mounted)) return '请选择坐骑的移动方式';
  if ((m.movingOpportunity || m.movementSquare !== undefined) &&
      (!m.opportunity || !m.movingOpportunity || !Number.isSafeInteger(m.movementSquare) || m.movementSquare < 1)) {
    return '移动格数仅适用移动借机攻击，请填正整数';
  }
  if (m.hand !== undefined && !availableHands(action).includes(m.hand)) return '该武器不能使用所选持用方式';
  if (m.weaponDamageType !== undefined && !weaponDamageTypes(action).includes(m.weaponDamageType)) return '该武器不支持所选伤害类型';
  if (action.id === 'pf1e-power-attack') {
    if (m.powerAttack === false) return tradeoffRestriction(action, actor);
  } else if (m.powerAttack || m.deadlyAim) {
    const reason = tradeoffRestriction(action, actor);
    if (reason) return reason;
  }
  if (m.lethalUnarmed && m.nonlethal) return '非致命攻击不能与致命徒手并用';
  if (m.vitalStrike) {
    const reason = vitalRestriction(action, combat);
    if (reason) return reason;
  }
  if (m.offhandActionId !== undefined && (!fullAttack || typeof m.offhandActionId !== 'string' || !m.offhandActionId.trim())) {
    return '请选择双持全回合攻击的副手武器';
  }
  if (fullAttack) {
    if (combat.limitedActions) return '缓慢或恍惚中，不能进行全回合攻击';
    if (m.opportunity) return '借机攻击仅能进行单次攻击';
    if (m.hand === 'off') return '请以主手武器发起全回合攻击';
    if (action.cost?.type === 'resource') return '带独立资源消耗的动作仅支持单次攻击';
    if (m.checkBonus || m.damageBonus) return '临时修正仅支持单次攻击';
  }
  return '';
}

export function inspectAttackOptions({ action, actor, derived, modifiers = {}, fullAttack = false, secondary }) {
  const combat = derived?.combat;
  const reason = checkOptions(action, actor, combat, modifiers, fullAttack);
  if (reason) return { reason };
  let off;
  if (modifiers.offhandActionId) {
    off = availableOffhands(action, actor).find(entry => entry.id === modifiers.offhandActionId);
    if (!off || secondary && (secondary.id !== off.id || !canUseOffhand(secondary))) {
      return { reason: '请选择已学、无独立消耗且与主手不同的副手近战武器' };
    }
  }
  try {
    if (modifiers.criticalFeats !== undefined) selectCritical(actor, modifiers.criticalFeats);
    const series = weaponSeries(action, actor, combat, { ...modifiers, fullAttack, secondary: off });
    return { reason: '', series, off };
  } catch (error) {
    if (error.code === 'invalid_weapon_options') return { reason: error.message };
    throw error;
  }
}

export function validateAttackOptions(input) {
  return inspectAttackOptions(input).reason;
}
