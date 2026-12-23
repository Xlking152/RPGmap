// Rule IDs are code-owned. Prose and imported modifier guesses are not used
// to decide whether a conditional feat or a consumable may run.
const feats = new Map();
const equipment = new Map();
const mod = (target, value, bonusType = 'untyped') => ({ target, value, bonusType, mode: 'add' });
function feat(name, hint, modifiers = [], details = {}) {
  const id = 'chm-feat-' + name;
  feats.set(id, { id, name, category: 'feat', hint, modifiers, mode: 'automatic', ...details });
}
for (const [name, target, amount, hint] of [
  ['精通先攻','combat.initiative',4,'先攻 +4。'], ['钢铁意志','saves.will',2,'意志 +2。'],
  ['强韧加强','saves.fort',2,'强韧 +2。'], ['闪电反射','saves.ref',2,'反射 +2。'],
]) feat(name, hint, [mod(target, amount)]);
feat('闪避','可保留敏捷加值时，AC 获得 +1 闪避加值。',[mod('defense.ac',1,'dodge')]);
feat('健壮','生命上限增加角色等级，最低增加 3 点。',[],{ toughness: true });
feat('灵巧武艺','战技检定改用敏捷修正。');
feat('防御式战斗训练','战技防御计算中以生命骰数代替基础攻击加值。');
feat('近距射击','30 尺内的远程武器攻击和伤害各 +1。');
feat('猛力攻击','启用时，近战攻击减值随基础攻击加值提升。副手和双手武器倍率由 GM 核对。',[],{ mode: 'assisted', toggle: true });
feat('致命瞄准','启用时，远程武器攻击承受减值并提高伤害。接触攻击不适用。',[],{ toggle: true });
feat('寓守于攻','启用防御战术时按基础攻击加值扣近战命中并提高闪避 AC。',[],{ toggle: true });
for (const [name, skills] of Object.entries({
  特技专家:'特技 飞行', 警觉:'察觉 察言观色', 动物亲和:'驯养动物 骑术', 运动健将:'攀爬 游泳',
  诈欺师:'唬骗 易容', 妙手:'解除装置 巧手', 威逼:'唬骗 威吓', 魔法天赋:'法术辨识 使用魔法装置',
  谈判专家:'交涉 察言观色', 自给自足:'医疗 生存', 隐秘:'脱逃 隐匿',
})) feat(name, skills.replace(' ','、') + '检定 +2。单项技能达到 10 级时，该项提高到 +4。', [], { skills: skills.split(' ') });
for (const name of ['摔绊','冲撞','缴械','擒抱','击破','闯越','阴招','拖拽','移位','盗取']) {
  feat('精通'+name, '实施和对抗'+name+'时，分别获得 +2 战技检定和 +2 战技防御。');
  feat('高等'+name, '实施'+name+'时，战技检定再 +2。额外效果由 GM 处理。',[],{ mode:'assisted' });
}
for (const [name, hint, modifiers] of [
  ['应变者','先攻获得 +2 背景加值。',[mod('combat.initiative',2,'trait')]],
  ['自制力','先攻获得 +1 背景加值。专注加值由 GM 核对。',[mod('combat.initiative',1,'trait')]],
  ['战术家','先攻获得 +1 背景加值。每日借机攻击奖励需单独声明。',[mod('combat.initiative',1,'trait')]],
  ['解剖师','仅在确认重击时获得 +1 背景加值。',[]],
  ['甲胄士','穿着盔甲的防具检定减值减少 1，最低降到 0。',[]],
]) {
  const id = 'chm-trait-' + name;
  feats.set(id, { id, name, hint, category:'trait', modifiers, mode: ['战术家','自制力'].includes(name) ? 'assisted' : 'automatic' });
}
const aliases = new Map([['preset-improved-init','精通先攻'],['preset-iron-will','钢铁意志'],
  ['preset-lightning-reflexes','闪电反射'],['preset-great-fortitude','强韧加强'],
  ['preset-dodge','闪避'],['preset-toughness','健壮'],['preset-power-attack','猛力攻击']]);
export function featureRule(id) { return feats.get(aliases.has(id) ? 'chm-feat-' + aliases.get(id) : id); }
export function reviewedFeatures() { return [...feats.values()]; }
export const hasFeat = (actor, name) => actor?.system?.features?.some(entry =>
  entry.enabled !== false && featureRule(entry.id)?.name === name);
export const tacticalStep = system => 1 + Math.floor(Math.max(0, system?.combat?.bab || 0) / 4);
export function featModifiers(system, entry) {
  const rule = featureRule(entry.id);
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
  let maxDex = Infinity, penalty = 0;
  for (const item of actor.system.inventory) {
    if (!item.equipped || !item.quantity) continue;
    const key = armorId(item.id);
    const row = armor.get(key);
    if (!row) continue;
    maxDex = Math.min(maxDex, row[0] ?? Infinity);
    const relief = item.slot !== '盾牌' && hasFeat(actor,'甲胄士') ? 1 : 0;
    penalty += Math.min(0, row[1] + relief);
  }
  return { maxDex, penalty };
}
export function skillSources(actor, skill, penalty) {
  const sources = [];
  const seen = new Set();
  if (penalty && ['str','dex'].includes(skill.ability)) {
    sources.push({ sourceId: 'armor:check', label:'防具检定减值', mode:'add', value:penalty, bonusType:'penalty', enabled:true });
  }
  for (const feat of actor.system.features) {
    const rule = featureRule(feat.id);
    if (!feat.enabled || !rule?.skills?.includes(skill.name) || seen.has(rule.id)) continue;
    seen.add(rule.id);
    sources.push({ sourceId:'feature:' + rule.id, label:rule.name, mode:'add', value:skill.ranks >= 10 ? 4 : 2,
      bonusType:'untyped', enabled:true });
  }
  return sources;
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
