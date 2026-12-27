import { applyArmaments } from './weapon-spells.js';
import { selectCritical } from './critical.js';
import { bowWeapon, effectiveSize, sizeDice, sizeOrder as sizes } from './size.js';
import { markedBy, creatureKind, sharesSubtype } from './creatures.js';
import { kiStrikeTraits, lightWeapons } from './attack-series.js';
import { cardMatches, CARD_CONDITIONS, equipmentState } from './rule-cards.js';
import { attackHand, weaponTraining } from './weapon-training.js';
import { activeFeatures, hasFeat, tacticalStep } from './gear.js';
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
  const size = actor => sizes.indexOf(effectiveSize(actor?.system || {},actor?.effects || []).size);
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

const thrown = new Set('标枪 飞镖 飞轮 重标枪 回力镖 绳镖'.split(' ').map(s => 'chm-weapon-' + s));
const projectiles = new Set(['pf1e-longbow', ...'吹箭 重弩 轻弩 水下重弩 水下轻弩 投石索 长弓 兽人角弓 复合长弓 复合短弓 短弓 袖箭 双发弩 手弩 连发手弩 连发重弩 连发轻弩'.split(' ').map(s => 'chm-weapon-' + s)]);
const bladeWeapons = new Set(['pf1e-longsword','pf1e-dagger',
  ...'短剑 细剑 长剑 反曲刀 弯刀 双手巨剑 匕首 拳剑 刺剑 蝴蝶双刀 单手半剑 武士刀 钢铁大刀 折剑匕首'.split(' ').map(s => 'chm-weapon-' + s)]);
const finesse = new Set(['pf1e-dagger','pf1e-unarmed-strike', ...('短剑 黄铜指虎 拳套 铁手套 轻型硬头锤 拳刃 镰刀 带刺铁手套 木桩 蝴蝶双刀 手斧 反曲刀 轻锤 轻型镐 闷棍 甲刺 旋棍 细剑 双节棍 拳剑 折剑匕首 手甲钩 长鞭 刺链').split(' ').map(s => 'chm-weapon-' + s)]);

// The stored range of a catalogue bow or thrown weapon is one increment.
// Unrecognized actions and special weapons retain their supplied limit.
function rangeIncrement(action, actor) {
  return action.rangeMeters + (action.rangeMeters > 0 && projectiles.has(action.id) && hasFeat(actor,'游猎射程') ? 1.5 : 0);
}
export function weaponRange(action, actor) {
  if (action.category === 'attack' && action.check?.attackType === 'melee' && actor?.effects?.length) {
    const { reachFeet } = effectiveSize(actor.system,actor.effects);
    const delta = reachFeet - (actor.system?.combat?.reachFeet ?? 5);
    if (delta) return Math.max(.01, action.rangeMeters + delta * .3);
  }
  if (action.category !== 'attack' || action.check?.attackType !== 'ranged') return action.rangeMeters;
  const count = thrown.has(action.id) ? 5 : projectiles.has(action.id) ? 10 : 1;
  return rangeIncrement(action, actor) * count;
}

// Both the per-attack card and the roll use this rule. Legacy fixed Power
// Attack actions may already contain part of it in their saved formulas.
export function weaponTradeoff(step, hand, ranged) {
  return { attack: -step, damage: step * (ranged ? 2 : hand === 'two' ? 3 : hand === 'off' ? 1 : 2) };
}

export function vitalWeaponDice(action, adjustedDice) {
  return /^(\d+)d(\d+)/i.exec(adjustedDice || action.effects?.damage?.[0]?.formula?.trim() || '');
}

export function contextualAttack(action, casterActor, targetActor, meters, options = {}) {
  const key = maneuverKey(action.id);
  const result = { attack:0, damage:0, defense:0 };
  const sources = [];
  const add = (label, attack, damage = 0) => {
    if (attack || damage) sources.push({ label, attack, damage });
    result.attack += attack;
    result.damage += damage;
  };
  for (const { label, type, attack, all } of options.sight?.gifts || []) {
    const active = options.combat?.calculations?.attack?.activeBonuses || [];
    const same = Math.max(0,...active.filter(s => s.bonusType === type).map(s => s.value));
    const bonus = Math.max(0,attack - same);
    add(label + (all?' · 本轮':' · 仅首击'), bonus);
    if (!all) result.firstAttack = (result.firstAttack || 0) + bonus;
  }
  if (options.sight?.unseen) add('隐形攻击',2);
  const mark = markedBy(options.targetEffects, options.casterToken, options.sceneId);
  if (mark) {
    const { level, attack, remaining } = mark.source.pool;
    const id = mark.source.resolutionId + ':' + mark.id;
    const first = !key && (options.ledger?.get(id) ?? remaining) > 0;
    add('制裁' + (first ? ' · 首击' : ''), attack, key ? 0 : level * (first ? 2 : 1));
    result.bypassDR = true;
    if (first) result.smite = { effectId:mark.id, resolutionId:mark.source.resolutionId, before:1, amount:1 };
  }
  const power = casterActor && (options.powerAttack ?? hasFeat(casterActor, '猛力攻击'));
  const step = tacticalStep(casterActor?.system);
  if (action.check?.kind === 'attack' && hasFeat(casterActor,'恐虫') && creatureKind(targetActor) === 'vermin') add('恐虫',-2);
  if (key) {
    const name = definitions[key][1];
    const size = (actor,effects) => sizes.indexOf(effectiveSize(actor?.system || {},effects || actor?.effects || []).size);
    const gap = size(targetActor,options.targetEffects) - size(casterActor,options.casterEffects);
    if (gap >= 2 && hasFeat(casterActor,'一视同仁')) add('一视同仁',2);
    if (gap <= -2 && hasFeat(targetActor,'一视同仁')) result.defense += 2;
    if (power) add('猛力攻击', -step);
    if (hasFeat(casterActor, '精通' + name)) add('精通' + name, 2);
    if (hasFeat(casterActor, '高等' + name)) add('高等' + name, 2);
    if (sources.length && options.explain) result.sources = sources;
    if (hasFeat(targetActor, '精通' + name)) result.defense += 2;
    for (const { rule } of activeFeatures(targetActor?.system)) result.defense += rule.cmd?.[key] || 0;
    return result;
  }
  const weapon = action.category === 'attack' && action.check.kind === 'attack';
  if (!weapon || !casterActor) {
    if (sources.length && options.explain) result.sources = sources;
    return result;
  }
  const ranged = action.check.attackType === 'ranged';
  const melee = action.check.attackType === 'melee';
  const features = casterActor.system.features || [];
  const notes = [];
  const critical = selectCritical(casterActor,options.criticalFeats);
  if (critical.length) {
    result.critical = critical;
    notes.push('重击确认后判定 · '+critical.join('、'));
  }
  if (options.explain) {
    for (const entry of features) {
      if (entry.enabled === false) continue;
      const card = entry.ruleCard;
      if (!card || card.when === 'fear' || !entry.modifiers?.some(m => /^system\.combat\.(attack|meleeAttack|rangedAttack|damage)$/.test(m.target))) continue;
      const item = equipmentState(card, casterActor);
      if (item?.reason) notes.push(entry.name + ' · ' + item.reason);
      else if (!cardMatches(card.when, { attackType: action.check.attackType, meters })) notes.push(entry.name + ' · 需要' + CARD_CONDITIONS[card.when]);
    }
  }
  const hand = attackHand(action, options.hand);
  if (melee && hand !== 'main' && /(?:^|\+)@(?:system\.)?abilities\.str\.mod(?:$|[+-])/i.test(action.effects?.damage?.[0]?.formula || '')) {
    const str = Math.max(0, options.strMod || 0);
    const extra = hand === 'two' ? Math.floor(str / 2) : hasFeat(casterActor, '双重切割') ? 0 : Math.floor(str / 2) - str;
    add(hand === 'two' ? '双手持用力量调整' : '副手力量调整', 0, extra);
  }
  const rank = weaponTraining(casterActor, action.id);
  add('武器训练', rank, rank);
  if (!rank && features.some(f => f.enabled !== false && /^fighter-fighter-\d+$/.test(f.id))) notes.push('武器训练 · 武器组不匹配或缺少升级记录');
  const bound = activeFeatures(casterActor.system);
  const weaponId = action.id === 'pf1e-power-attack' ? 'pf1e-longsword' : action.id;
  let traitDamage = null, traitAttack = null;
  const combat = options.combat || {}, defense = options.defense || {};
  if (combat.falcon && bowWeapon(action)) {
    result.falcon = true;
    notes.push('隼之形 · 弓弩重击 19–20／×3');
  }
  const denied = defense.flankGuard || defense.dodgeLevel && (combat.rogueLevel || 0) < defense.dodgeLevel + 4;
  const flank = melee && options.flanking && !denied;
  if (melee && options.flanking && denied) notes.push((defense.flankGuard?'注意背后':'精通直觉闪避')+' · 阻止夹击');
  if (options.sight?.opening) notes.push('空门大开 · 忽略物理盾牌');
  if (options.sight?.aidDefense) notes.push('协助防御 · 目标 AC +'+options.sight.aidDefense.value);
  if (action.id === 'pf1e-unarmed-strike' && combat.unarmed) result.weaponDice = combat.unarmed;
  if (action.id === 'pf1e-unarmed-strike') {
    result.damageTraits = kiStrikeTraits(casterActor.system, bound);
    if (result.damageTraits.length) notes.push('斗气击 · 克服伤害减免时视为' + result.damageTraits.join('、'));
  }
  if (combat.arcaneStrike) {
    (result.damageTraits ||= []).push('魔法');
    notes.push('奥术打击 · 克服伤害减免时视为魔法武器');
  }
  if (options.lethalUnarmed && action.id === 'pf1e-unarmed-strike' && (combat.unarmed || hasFeat(casterActor,'精通徒手打击'))) {
    result.lethalUnarmed = true;
    notes.push('徒手打击 · 致命伤害');
  }
  const scimitar = weaponId === 'chm-weapon-弯刀';
  if (options.nonlethal) {
    if (!melee || options.lethalUnarmed) throw Object.assign(new Error('非致命攻击须使用近战武器且不能与致命徒手并用'), { code:'invalid_weapon_options' });
    result.nonlethal = true;
    if (action.effects.damage[0]?.woundType !== 'B') {
      if (scimitar && hasFeat(casterActor,'慈悲之刃')) notes.push('慈悲之刃 · 免除非致命攻击减值');
      else if (hasFeat(casterActor,'和平武器')) add('和平武器',-2);
      else add('非致命攻击',-4);
    }
  }
  if (ranged && options.mounted) {
    const trained = hasFeat(casterActor,'骑乘射击');
    add((trained ? '骑乘射击' : '骑乘') + (options.mounted === 'run' ? ' · 奔跑' : ' · 倍速移动'),
      (options.mounted === 'run' ? -8 : -4) / (trained ? 2 : 1));
  }
  if (options.singleAdjacent && hasFeat(targetActor,'决斗专家') && !defense.loseDexToAc &&
      !['touch','touchAc','flatFootedAc'].includes(action.check.defenseStat)) notes.push('决斗专家 · 目标仅邻接一名敌人，计算防御背景加值');
  if (/^chm-weapon-(轻型盾牌|带刺轻盾|重型盾牌|带刺重盾|矮人战盾)$/.test(weaponId)) {
    if (hasFeat(casterActor,'精通盾击')) notes.push('精通盾击 · 攻击后仍保留盾牌加值');
    else {
      notes.push('盾牌猛击 · 暂时失去盾牌加值');
      result.selfStatus='pf1e-bash';
    }
  }
  if (hasFeat(targetActor,'怒战狂')) (result.onHit ||= []).push({key:'wrath',name:'怒战狂'});
  if (hasFeat(casterActor,'血染双刀') && !defense.immuneBleed &&
      /挥砍|斩击|slashing/i.test(action.effects.damage[0]?.damageType)) {
    (result.onHit ||= []).push({key:'bloody',name:'血染双刀'});
    notes.push('血染双刀 · 重击后每轮流血 1');
  }
  if (scimitar && hasFeat(casterActor,'晨花焰')) {
    (result.riders ||= []).push({label:'晨花焰',formula:'2',damageType:'火焰',multiplyOnCrit:false,critOnly:true});
    notes.push('晨花焰 · 重击额外火焰伤害 2');
  }
  if (options.opportunity && options.movingOpportunity) {
    const protectedBy=(options.targetEffects || []).find(e=>{
      if (e.enabled===false) return false;
      if (e.source?.actionId==='pf1e-power-spring') return e.source.pool?.against===options.casterToken?.id && e.source.pool?.sceneId===options.sceneId;
      return e.source?.actionId==='pf1e-power-withdraw' && options.movementSquare<=2 && !options.sight?.unseen;
    });
    if (protectedBy) throw Object.assign(new Error(protectedBy.source.actionId==='pf1e-power-spring'
      ?'跳跃攻击期间，此目标的移动不引发你的借机攻击':'谨慎撤退起始两格不引发可见敌人的移动借机'),{code:'movement_protected'});
  }
  if (options.opportunity) notes.push('借机攻击 · 每轮 ' + (combat.opportunities || 1) + ' 次' + (combat.canReactFlatFooted ? '，措手不及时仍可用' : ''));
  applyArmaments(action,targetActor,options,result,notes,add);
  const adjusted = sizeDice(action, combat, result.weaponDice, projectiles.has(action.id),result.apparent);
  if (adjusted?.dice) result.weaponDice = adjusted.dice;
  if (adjusted) notes.push(adjusted.note);
  if (options.vitalStrike && !options.fullAttack && !options.opportunity) {
    const extra = Math.max(0,...bound.map(f=>f.rule.vital||0));
    const dice = vitalWeaponDice(action, result.weaponDice);
    if (extra && dice) {
      result.vitalDice = Number(dice[1])*extra + 'd' + dice[2];
      notes.push('要害打击 · 额外 ' + result.vitalDice + '，不乘算重击');
    } else throw Object.assign(new Error('要害打击需要对应专长与标准武器伤害骰'),{code:'invalid_weapon_options'});
  }
  if (bound.some(({rule,entry}) => rule.name === '武器专攻' && [weaponId,action.id].includes(entry.weaponActionId))) {
    result.penetration = (result.penetration || 0) + Math.max(0,...bound.map(f=>f.rule.penetration||0));
    if (result.penetration) notes.push('穿透打击 · 忽略有类别减免 ' + result.penetration + '，无类别 ' + (result.penetration===10?5:0));
  }
  const starter = action.id === 'pf1e-sneak-attack';
  const sneak = combat.sneak || (starter ? 2 : 0);
  if (starter) result.replaceSneak = true;
  if (options.sight?.label) notes.push(options.sight.label + (options.sight.chance ? ' · 失手率 ' + options.sight.chance + '%' + (options.sight.reroll ? ' · 盲斗重掷' : '') : ' · 忽略非全隐蔽'));
  if (options.sight?.images) notes.push('镜影术 · 剩余 ' + options.sight.images.source.pool.remaining);
  if (sneak && !defense.immuneCrit && !options.sight?.blocksPrecision && (flank || defense.loseDexToAc) && (melee || ranged && meters <= 9)) {
    result.precision = { formula: sneak + 'd6',
      trigger: flank ? { id: 'flanking', label: '夹击' } : { id: 'loseDexToAc', label: '目标失敏' } };
    notes.push('偷袭 +' + sneak + 'd6，重击不倍增。请核对特殊免疫及掩蔽。');
  }
  for (const { rule, entry } of bound) {
    const selected = entry.weaponActionId === weaponId || entry.weaponActionId === action.id;
    if (rule.undeadDamage && creatureKind(targetActor) === 'undead') traitDamage ||= rule;
    if (rule.name === '腹黑者' && options.surprise && sharesSubtype(casterActor,targetActor)) traitAttack ||= rule;
    if (rule.undeadOpportunity && options.opportunity && creatureKind(targetActor) === 'undead') {
      traitDamage ||= rule;
      traitAttack ||= rule;
    }
    if (rule.opportunity && melee && options.opportunity) {
      const ok = rule.opportunity === 'heirloom' ? selected : rule.opportunity === 'unarmed'
        ? action.id === 'pf1e-unarmed-strike' : bladeWeapons.has(weaponId);
      if (ok) traitAttack ||= rule;
    }
    if (rule.surprise === 'light' && options.surprise && lightWeapons.has(weaponId)) traitAttack ||= rule;
    if (rule.duelDamage && options.duel) traitDamage ||= rule;
    if (rule.weapon && selected) {
      if (rule.keen) result.keen = true;
      if (rule.category === 'trait' && rule.damage) traitDamage ||= rule;
      else add(rule.name, rule.attack || 0, rule.damage || 0);
    } else if (rule.weapon) {
      notes.push(rule.name + (entry.weaponActionId ? ' · 不是指定武器' : ' · 尚未指定武器'));
    }
    if (rule.flankDamage && flank) traitDamage ||= rule;
    if (rule.criticalDamage) result.criticalBonus = true;
  }
  if (flank) add('夹击', 2);
  if (traitAttack) add(traitAttack.name, 1);
  if (!traitDamage && hasFeat(casterActor,'嗜血徒')) {
    result.bloodthirsty = true;
    result.criticalBonus = true;
    notes.push('嗜血徒 · 重击或使目标生命降至负值时生效');
  }
  if (traitDamage) add(traitDamage.name, 0, traitDamage.damage || traitDamage.flankDamage || traitDamage.duelDamage || 1);
  if (melee && finesse.has(action.id) && (hasFeat(casterActor, '武器娴熟') || bound.some(f => f.rule.finesse))) {
    const delta = (options.dexMod || 0) - (options.strMod || 0) + (options.shieldPenalty || 0);
    if (delta > 0) add('武器娴熟', delta);
  }
  if (/^chm-weapon-(手弩|轻弩|重弩)$/.test(weaponId)) {
    const reload=bound.some(f=>f.rule.select==='reload' && 'chm-weapon-'+f.entry.choice===weaponId);
    notes.push((reload?'快速装填':'装填')+' · '+(weaponId.endsWith('重弩')?reload?'移动动作':'整轮动作':reload?'自由动作':'移动动作')+'，仍会引发借机');
  }
  if (ranged && options.fullAttack && hasFeat(casterActor, '快速射击')) add('快速射击', -2);
  if (ranged && action.rangeMeters > 0 && Number.isFinite(meters) && weaponRange(action) > action.rangeMeters) {
    const increment = rangeIncrement(action, casterActor);
    if (increment !== action.rangeMeters) notes.push('游猎射程 · 射程增量 +5 尺');
    const more = Math.max(0, Math.ceil(Math.min(meters,weaponRange(action,casterActor)) / increment - 1e-8) - 1);
    const far = hasFeat(casterActor, '远程射击');
    add((far ? '远程射击' : '射程增量') + ' ×' + more, -more * (far ? 1 : 2));
  }
  if (ranged && hasFeat(casterActor, '近距射击')) {
    if (meters <= 9) add('近距射击', 1, 1);
    else notes.push('近距射击 · 超出 30 尺或缺少距离');
  }
  if (ranged && options.targetInMelee) {
    if (hasFeat(casterActor, '精准射击')) notes.push('精准射击 · 免除射入近战的 −4 减值');
    else add('射入近战', -4);
  }
  const fixed = action.id === 'pf1e-power-attack';
  const choice = melee && !fixed ? ['猛力攻击', options.powerAttack] : ranged ? ['致命瞄准', options.deadlyAim] : null;
  if (choice?.[1] === false) notes.push(choice[0] + ' · 本次关闭');
  if (choice?.[1] === true && !hasFeat(casterActor, choice[0])) notes.push(choice[0] + ' · 临时指定，未匹配到已启用的专长，请 GM 核对');
  if (ranged && (options.deadlyAim ?? hasFeat(casterActor, '致命瞄准'))) {
    if (['touch', 'touchAc'].includes(action.check.defenseStat)) notes.push('致命瞄准 · 接触攻击不适用');
    else {
      const { attack, damage } = weaponTradeoff(step, hand, true);
      add('致命瞄准', attack, damage);
    }
  }
  if (combat.raging && combat.brutality && (melee && (fixed || power) || thrown.has(weaponId))) {
    const extra=Math.floor(combat.brutality * (hand==='two'?1.5:1));
    (result.riders ||= []).push({label:'狂暴猛击',formula:String(extra),damageType:action.effects.damage[0]?.damageType || '钝击',
      woundType:options.nonlethal?'B':action.effects.damage[0]?.woundType, multiplyOnCrit:false});
    notes.push('狂暴猛击 · 额外伤害 +'+extra+'，重击不翻倍');
  }
  if (melee && (fixed || power)) {
    // Old persisted actions contain a literal penalty/bonus. New ones do not.
    const hasPenalty = fixed && /^@(?:system\.)?combat\.meleeAttack-1$/.test(action.check.bonusFormula?.replace(/\s/g,''));
    const hasBonus = fixed && /^1d8\+@(?:system\.)?abilities\.str\.mod\+2$/.test(action.effects?.damage?.[0]?.formula?.replace(/\s/g,''));
    const { attack, damage } = weaponTradeoff(step, hand, false);
    add('猛力攻击', attack + Number(hasPenalty), damage - Number(hasBonus) * 2);
  }
  if (notes.length && options.explain) result.notes = notes;
  if (sources.length && options.explain) result.sources = sources;
  return result;
}
