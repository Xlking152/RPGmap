import { publicFeatures as feats } from './public-features.js';
import { classRules } from './class-library.js';
import { featureLibrary } from './feature-library.js';
import { skillKey, skillName } from './careers.js';

// Rule IDs are code-owned. Prose and imported modifier guesses are not used
// to decide whether a conditional feat or a consumable may run.
const equipment = new Map();
const mod = (target, value, bonusType = 'untyped') => ({ target, value, bonusType, mode: 'add' });
const aliases = new Map([['preset-improved-init','精通先攻'],['preset-iron-will','钢铁意志'],
  ['preset-lightning-reflexes','闪电反射'],['preset-great-fortitude','强韧加强'],
  ['preset-dodge','闪避'],['preset-toughness','健壮'],['preset-power-attack','猛力攻击']]);
// Explicit aliases for published class options. A free-form title is not a rule.
for (const [id, name] of [
  ['feat-dodge', '闪避'], ['feat-power-attack', '猛力攻击'], ['feat-point-blank', '近距射击'],
  ['fighter-feat-8', '武器专攻'], ['feat-weapon-focus', '武器专攻'],
  ['fighter-feat-10', '精准射击'], ['feat-precise-shot', '精准射击'],
  ['fighter-feat-1', '猛力攻击'], ['fighter-feat-3', '闪避'], ['fighter-feat-4', '健壮'],
  ['fighter-feat-5', '寓守于攻'], ['fighter-feat-6', '精通先攻'], ['fighter-feat-9', '近距射击'],
]) aliases.set(id, name);

export function featureRule(feature) {
  const id = typeof feature === 'string' ? feature : feature?.ruleId || feature?.id;
  return feats.get(aliases.has(id) ? 'chm-feat-' + aliases.get(id) : id) || featureLibrary.get(id) || classRules.get(id);
}

export function reviewedRuleId(name, category) {
  if (category === 'drawback') category = 'trait';
  if (!['feat', 'trait'].includes(category)) return '';
  return featureRule(`chm-${category}-${name}`)?.id || '';
}

export const BRAVERY_IDS = Object.freeze(['ftr-bravery', 'fighter-6-2', 'fighter-10-2', 'fighter-14-2', 'fighter-18-2']);
export const ARMOR_TRAINING_IDS = Object.freeze(['ftr-armor-training-1', 'fighter-7-1', 'fighter-11-1', 'fighter-15-1']);

export function trainingRank(actor, ids) {
  const active = new Set(actor?.system?.features?.filter(f => f.enabled !== false).map(f => f.id));
  return ids.reduce((rank, id, i) => active.has(id) ? i + 1 : rank, 0);
}
export function featureCatalogue() { return [...feats.values(), ...featureLibrary.values()]; }
export function featureKey(entry, rule = featureRule(entry)) {
  return rule ? rule.id + (rule.weapon ? ':' + (entry.weaponActionId || '') : rule.select && !['investments','recovery'].includes(rule.select) ? ':' + (entry.choice || '') : '') : entry.id;
}
export function activeFeatures(system) {
  const used = new Set(), result = [];
  for (const entry of system?.features || []) {
    if (entry.enabled === false || entry.ruleCard || entry.invalidRuleCard) continue;
    const rule = featureRule(entry);
    if (!rule) continue;
    const key = featureKey(entry, rule);
    if (used.has(key)) continue;
    used.add(key);
    result.push({ rule, entry });
  }
  return result;
}
// The public book generator has a separate, deliberately limited allowlist.
export function reviewedFeatures() { return [...feats.values()]; }
export const hasFeat = (actor, name) => actor?.system?.features?.some(entry =>
  entry.enabled !== false && featureRule(entry)?.name === name);
export const tacticalStep = system => 1 + Math.floor(Math.max(0, system?.combat?.bab || 0) / 4);
export function featModifiers(system, entry) {
  const rule = featureRule(entry);
  if (!rule) return /^(?:chm-feat-|chm-trait-)/.test(entry.id) ? [] : entry.modifiers;
  if (rule.toughness) return [mod('health.max', Math.max(3, system.identity.level))];
  if (rule.name === '寓守于攻') return [mod('defense.ac', tacticalStep(system), 'dodge'), mod('combat.meleeAttack', -tacticalStep(system), 'penalty')];
  return rule.modifiers;
}

function item(id, name, slot, valueGp, weight, hint, modifiers = [], rest = {}) {
  equipment.set(id, { id, name, slot, valueGp, weight, hint, modifiers, category: 'magic',
    mode: 'automatic', quantity: 1, equipped: false, usable: false, ...rest });
}
for (const [stat, label, slot] of [
  ['str','巨人力量腰带','腰部'],['dex','敏捷腰带','腰部'],['con','体质腰带','腰部'],
  ['int','智力头带','头饰'],['wis','感知头带','头饰'],['cha','魅力头带','头饰'],
]) for (const amount of [2,4,6]) {
  item(stat === 'str' && amount === 2 ? 'preset-belt-str-2' : 'gear-stat-' + stat + '-' + amount,
    '+' + amount + ' ' + label, slot, amount * amount * 1000, 1, '对应属性获得增强加值。', [mod('attributes.' + stat,amount,'enhancement')]);
}
for (let amount = 1; amount <= 5; amount++) {
  item(amount === 1 ? 'preset-cloak-resistance-1' : 'gear-resist-' + amount, '+' + amount + ' 抗力斗篷',
    '肩部', 1000 * amount * amount, 1, '三项豁免均获得抗力加值。', ['fort','ref','will'].map(key => mod('saves.' + key,amount,'resistance')));
  item(amount === 1 ? 'preset-ring-prot-1' : 'gear-protection-' + amount, '+' + amount + ' 防护戒指',
    '戒指', 2000 * amount * amount, 0, 'AC 获得偏斜加值。', [mod('defense.ac',amount,'deflection')]);
}
for (const [grade, name, dice, bonus, price] of [['clw','治疗轻伤',1,1,50],['cmw','治疗中伤',2,3,300],['csw','治疗重伤',3,5,750]]) {
  for (const wand of [false,true]) item('preset-' + (wand ? 'wand-' : 'potion-') + grade,
    name + (wand ? '魔杖' : '药水'), '', wand ? price * 15 : price, wand ? 1 : 0.1,
    '使用时为持有者恢复 ' + dice + 'd8+' + bonus + ' 点生命。特殊体质和施法资格由 GM 核对。', [], {
      category: wand ? 'magic' : 'consumable', usable: true, mode: 'assisted', heal: { dice, bonus },
      ...(wand ? { charges: { max: 50, current: 50 } } : {}),
    });
}
for (const [id,name,quantity,price,weight] of [['arrows','箭矢',20,1,3],['bolts','弩矢',10,1,1],['sling','投石索弹丸',10,0.1,5],
  ['bullets','火器子弹',1,1,0.01]]) {
  item('gear-ammo-' + id, name, '', price / quantity, weight / quantity, '按每发重量和价值记录。', [], { quantity, category:'ammo' });
}
export const gearRule = id => equipment.get(id);
export function reviewedItems() {
  return [...equipment.values()].map(({ hint, heal, mode, ...entry }) => ({ ...entry, modifiers: structuredClone(entry.modifiers),
    description: hint, useEffect: entry.usable ? hint : '', automation: mode }));
}
export function ammunitionFor(name) {
  const key = /弩/.test(name) ? 'bolts' : /长弓|短弓/.test(name) ? 'arrows' : /投石索/.test(name) ? 'sling' : '';
  return key ? { itemId: 'gear-ammo-' + key, itemName: equipment.get('gear-ammo-' + key).name, perShot: 1 } : null;
}

const armor = new Map([
  ['preset-chain-shirt',[4,-2]],['chm-armor-链甲衫',[4,-2]],['chm-armor-皮甲',[6,0]],
  ['chm-armor-镶嵌皮甲',[5,-1]],['chm-armor-胸甲',[3,-4]],['chm-armor-链甲',[2,-5]],
  ['chm-armor-鳞甲',[3,-4]],['chm-armor-全身甲',[1,-6]],['chm-armor-半身甲',[0,-7]],
  ['chm-armor-轻钢盾',[null,-1]],['chm-armor-轻木盾',[null,-1]],['chm-armor-小圆盾',[null,-1]],
  ['chm-armor-重木盾',[null,-2]],['chm-armor-重钢盾',[null,-2]],['chm-armor-塔盾',[2,-10]],
]);
const armorId = id => id.startsWith('chm-armor-') ? id.split('-（')[0].replace(/-[a-z]+(?:-[a-z0-9]+)*$/, '') : id;
const armorClass = new Map([
  ['preset-chain-shirt',4],['链甲衫',4],['皮甲',2],['镶嵌皮甲',3],['胸甲',6],['链甲',6],['鳞甲',5],['全身甲',9],['半身甲',8],
  ['轻钢盾',1],['轻木盾',1],['小圆盾',1],['重钢盾',2],['重木盾',2],['塔盾',4],
]);
export function equipmentModifiers(item) {
  const amount = armorClass.get(armorId(item.id).replace(/^chm-armor-/,''));
  if (amount) return [mod('defense.ac',amount,item.id.includes('盾') ? 'shield' : 'armor')];
  if (gearRule(item.id)) return gearRule(item.id).modifiers;
  if (item.id.startsWith('chm-armor-')) {
    // For local-only armors allow just a bounded, typed AC entry.
    const bonus = item.modifiers.find(m=>m.target.replace(/^system\./,'') === 'defense.ac'
      && ['armor','shield'].includes(m.bonusType) && Number.isInteger(m.value) && m.value > 0 && m.value <= 9);
    return bonus ? [mod('defense.ac',bonus.value,bonus.bonusType)] : [];
  }
  return /^(chm-item-|gear-chm-weapon-)/.test(item.id) ? [] : item.modifiers;
}
export function equipmentLimits(actor) {
  let maxDex = Infinity, penalty = 0, shieldPenalty = 0;
  let armorWeight = 0, hasShield = (actor.system.defense?.shieldBonus || 0) > 0;
  const armorTraining = trainingRank(actor, ARMOR_TRAINING_IDS);
  for (const item of actor.system.inventory) {
    if (!item.equipped || !item.quantity) continue;
    const key = armorId(item.id);
    const row = armor.get(key);
    const shield = item.slot === '盾牌' || key.startsWith('chm-armor-') && key.includes('盾');
    if (shield) hasShield = true;
    else if (row || key.startsWith('chm-armor-') || item.slot === '护甲') {
      const weight = /^(?:preset-chain-shirt|chm-armor-(?:皮甲|镶嵌皮甲|链甲衫|棉甲))$/.test(key) ? 1
        : /^chm-armor-(?:胸甲|链甲|鳞甲|兽皮甲)$/.test(key) ? 2 : 3;
      armorWeight = Math.max(armorWeight, weight);
    }
    if (!row) continue;
    const training = shield ? 0 : armorTraining;
    maxDex = Math.min(maxDex, (row[0] ?? Infinity) + training);
    const relief = training + (!shield && hasFeat(actor, '甲胄士') ? 1 : 0);
    if (shield) shieldPenalty += Math.min(0, row[1]);
    penalty += Math.min(0, row[1] + relief);
  }
  if (!armorWeight && actor.system.defense?.armorBonus > 0) armorWeight = 3; // weight not specified
  return { maxDex, penalty, shieldPenalty, armor: armorWeight, shield: hasShield };
}
const skillMatches = (name, key) => name === key || name.startsWith(key + '（');
export function skillBenefits(active, skill, abilities, penalty, choices) {
  const sources = [];
  const name = skillName(skill);
  const trained = new Set();
  let ability = skill.ability;
  let allowUntrained = false;
  for (const { rule, entry } of active) {
    const spec = rule.skill;
    if (spec?.minRanks && skill.ranks<spec.minRanks) continue;
    if (spec?.trained?.some(key => skillMatches(name, key))) trained.add(rule.name);
    if (rule.select === 'skill') {
      if (choices?.get(rule.id)!==entry || (rule.ability && !rule.ability.includes(skill.ability)) ||
          (rule.families && !rule.families.some(key => skillMatches(name, key)))) continue;
      if (rule.makeClass) trained.add(rule.name);
    } else if (spec) {
      const selected = entry.choice && (entry.choice === skill.id || name === skillKey(entry.choice));
      if (spec.choice && selected && rule.options.includes(skillKey(entry.choice))) trained.add(rule.name);
      if (spec.choice === 'one' && (!selected || !rule.options.includes(skillKey(entry.choice)))) continue;
      if (spec.matches && !spec.matches.some(key => skillMatches(name, key))) continue;
      if (spec.ability && skill.ability !== spec.ability || spec.untrained && skill.ranks) continue;
    } else if (!rule.skills?.includes(name)) continue;
    if (rule.substitute && abilities[rule.substitute].mod > abilities[ability].mod) ability = rule.substitute;
    if (rule.allowUntrained) allowUntrained = true;
    const value = rule.skills ? (skill.ranks >= 10 ? 4 : 2)
      : spec?.values && Object.hasOwn(spec.values, name) ? spec.values[name]
      : spec?.expert && skill.ranks >= 10 ? spec.expert : spec?.amount;
    if (value) sources.push({ sourceId: 'feature:' + rule.id, label: rule.name, mode: 'add', value,
      bonusType: value < 0 ? 'penalty' : rule.category === 'trait' ? 'trait' : spec?.bonusType || 'untyped', enabled: true });
  }
  if (penalty && ['str','dex'].includes(skill.ability)) {
    sources.push({ sourceId: 'armor:check', label:'防具检定减值', mode:'add', value:penalty, bonusType:'penalty', enabled:true });
  }
  return { sources, ability, allowUntrained, classSkill: skill.classSkill || trained.size > 0, trained: [...trained] };
}
function equipSlot(item) {
  const slot = gearRule(item.id)?.slot || item.slot;
  if (armor.has(armorId(item.id))) return item.id.includes('盾') ? '盾牌' : '护甲';
  if (slot && /盔甲|护甲/.test(slot)) return '护甲';
  return /^(?:戒指|盾牌|腕部|头部|头饰|眼部|肩部|手部|颈部|腰部|胸部|躯体|脚部)$/.test(slot) ? slot : null;
}
export function equipmentBlock(inventory, item) {
  if (!item.quantity) return 'insufficient_quantity';
  const slot = equipSlot(item);
  if (!slot) return null;
  const count = inventory.filter(other => other.id !== item.id && other.equipped && other.quantity && equipSlot(other) === slot).length;
  return count >= (slot === '戒指' ? 2 : 1) ? 'equipment_slot_full' : null;
}
export function healingRoll(item, rng) {
  const rule = gearRule(item.id)?.heal;
  if (!rule) return null;
  const dice = [];
  const roll = rng || ((min,max) => min + Math.floor(Math.random() * (max - min + 1)));
  for (let die = 0; die < rule.dice; die++) dice.push(Math.min(8, Math.max(1, Math.trunc(roll(1, 8)) || 1)));
  return { dice, bonus:rule.bonus, amount:dice.reduce((sum,value) => sum + value, rule.bonus) };
}
