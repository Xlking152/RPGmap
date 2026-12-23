import { hasFeat, tacticalStep } from './gear.js';
import { normalizeActionDefinition } from '../../actions/model.js';

const definitions = {
  trip: ['绊摔','摔绊','成功使目标倒地。低于 CMD 至少 10 点则自己倒地。'],
  'bull-rush': ['冲撞','冲撞','成功沿直线推开目标 5 尺。每超过 CMD 5 点，再增加 5 尺。遇障碍停止。'],
  disarm: ['缴械','缴械','成功使目标放下手持物。超过 CMD 至少 10 点可选择两件。'],
  grapple: ['擒抱','擒抱','成功使双方受擒。后续维持、压制和脱离由 GM 处理。'],
  sunder: ['击破武器','击破','成功后由 GM 选择物品并核算硬度、物品生命和伤害。'],
  overrun: ['闯越','闯越','超过 CMD 至少 5 点使目标倒地。移动路线和避让由 GM 确认。'],
  'dirty-trick': ['阴招','阴招','默认采用目盲。持续 1 轮，每超过 CMD 5 点额外持续 1 轮。'],
  drag: ['拖拽','拖拽','成功后拉向自己。由 GM 核对自身后退路径和目标移动距离。'],
  reposition: ['移位','移位','成功后 GM 在触及范围内选择落点并核对危险地形。'],
  steal: ['盗取','盗取','由 GM 裁定指定物品可否取走及固定方式带来的调整。'],
};
const sizes = ['fine','diminutive','tiny','small','medium','large','huge','gargantuan','colossal'];
const largeLimit = new Set(['trip','bull-rush','drag','reposition','overrun']);

export function maneuverKey(id) {
  const key = String(id || '').match(/^(?:pf1e-|chm-combat-)([a-z-]+)$/)?.[1];
  return Object.hasOwn(definitions, key) ? key : null;
}
function canonical(key, id) {
  const [title,,description] = definitions[key];
  return normalizeActionDefinition({ id, category: 'ability', name: '战技：' + title,
    description, rangeMeters: 1.5, cost: { type:'action', label:'标准动作' },
    targeting: { mode:'single', maxTargets:1 }, check: { kind:'attack', attackType:'melee',
      bonusFormula:'@combat.cmb', defenseStat:'cmd', critMultiplier:1, confirmCrit:false },
    effects: key === 'trip' ? { applyStatuses:[{statusId:'pf1e-prone', trigger:'onHit'}] } : {} });
}
export const maneuverActions = () => Object.keys(definitions).map(key => canonical(key, 'chm-combat-' + key));
export function maneuverProfile(action, casterActor) {
  const key = maneuverKey(action?.id);
  if (!key) return null;
  const result = canonical(key, action.id);
  result.rangeMeters = Math.max(0, Number(casterActor?.system?.combat?.reachFeet ?? 5) * 0.3);
  return result;
}

export function maneuverOutcome(action, casterActor, targetActor, check) {
  const key = maneuverKey(action.id);
  if (!key) return null;
  const size = actor => sizes.indexOf(actor?.system?.identity?.size || 'medium');
  if (largeLimit.has(key) && size(targetActor) > size(casterActor) + 1) {
    throw Object.assign(new Error('目标体型超过该战技允许的上限'), { code:'maneuver_size' });
  }
  const margin = check.total - check.targetValue;
  const extra = Math.max(0, Math.floor(margin / 5));
  let note = check.hit ? definitions[key][2] : '战技未成功。';
  const result = { key, margin, note };
  if (!check.hit) {
    if (key === 'trip' && margin <= -10) {
      result.selfStatus = 'pf1e-prone';
      result.note = '绊摔失败，施动者倒地。';
    }
    if (key === 'disarm' && margin <= -10) result.note = '缴械失败，由 GM 核对施动者掉落的武器。';
    return result;
  }
  if (key === 'grapple') {
    result.status = 'pf1e-grappled';
    result.selfStatus = result.status;
  }
  if (key === 'overrun' && margin >= 5) result.status = 'pf1e-prone';
  if (key === 'dirty-trick') {
    result.status = 'pf1e-blinded';
    result.rounds = 1 + extra;
  }
  if (key === 'bull-rush') result.meters = 1.5 * (1 + extra);
  if (key === 'disarm') result.drop = margin >= 10 ? 2 : 1;
  return result;
}

export function contextualAttack(action, casterActor, targetActor, meters) {
  const key = maneuverKey(action.id);
  const result = { attack:0, damage:0, defense:0 };
  if (key) {
    const name = definitions[key][1];
    if (hasFeat(casterActor, '精通' + name)) result.attack += 2;
    if (hasFeat(casterActor, '高等' + name)) result.attack += 2;
    if (hasFeat(targetActor, '精通' + name)) result.defense += 2;
    return result;
  }
  const weapon = action.category === 'attack' && action.check.kind === 'attack' && action.id !== 'pf1e-power-attack';
  if (!weapon || !casterActor) return result;
  const ranged = action.check.attackType === 'ranged';
  if (ranged && meters <= 9 && hasFeat(casterActor,'近距射击')) {
    result.attack++;
    result.damage++;
  }
  if ((ranged && hasFeat(casterActor,'致命瞄准')) ||
      (action.check.attackType === 'melee' && hasFeat(casterActor,'猛力攻击'))) {
    const step = tacticalStep(casterActor.system);
    result.attack -= step;
    result.damage += step * 2;
  }
  return result;
}
