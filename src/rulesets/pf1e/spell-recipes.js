import { addArmaments } from './spell-arms.js';
import { addEncounterSpells } from './spell-encounters.js';
import { addFieldSpells } from './spell-field.js';
import { addHarm } from './spell-harm.js';
import { addSkillSpells } from './spell-skills.js';
import { isForm } from './forms.js';
import { addBursts } from './spell-bursts.js';
import { addImpacts } from './spell-impact.js';
import { addEnhancements } from './spell-enhancements.js';
import { structuredRecipe } from './spell-structure.js';

// Build-time only. Only a reviewed, exact SRD anchor can select a recipe.
// Neither flavor text nor a sheet's editable action is a source of effects.
const reviewed = /* @__PURE__ */ buildReviewedRules();
function buildReviewedRules() {
  const reviewed = new Map();
  function define(keys, range, rule, note) {
    for (const key of keys.split(' ')) reviewed.set('pf1e-spell-' + key, { range, ...rule, note });
  }
  const touch = { attack: 'touch' };
  const ray = { attack: 'ranged_touch' };
  const circle = size => ({ mode: 'circle', size });
  const group = { mode: 'multi', spread: 9 };
  const stun = { status: 'stunned', rounds: 1 };
  const dice = (element, die, cap, divisor) => ({ element, die, cap, divisor });
  const fixed = (element, formula) => ({ element, formula });

  define('globe-of-invulnerability-lesser globe-of-invulnerability', 0,
    { mode: 'self', boost: true, ward: true, marker: true, perRound: 1, noSr: true },
    '以施法时位置为固定中心，半径 10 尺内按法术有效环级阻挡新效果。跨层、区域边界和解除由 GM 核对。');
  for (const name of ['globe-of-invulnerability-lesser','globe-of-invulnerability']) {
    reviewed.get('pf1e-spell-' + name).status = 'spell-' + name;
  }
  define('doom', 'medium', { save: 'will', status: 'shaken', perRound: 10, fear: true },
    '战栗的命中、技能和豁免减值自动生效。请确认目标为活物。');
  define('cause-fear', 'close', { save: 'will', status: 'frightened', roundDice: '1d4', saveStatus: 'shaken', maxHd: 5, fear: true },
    '5 HD 以内的活物失败惊惧 1d4 轮，成功战栗 1 轮。逃离路线由 GM 处理。');
  define('scare', 'medium', { ...group, targetDivisor: 3, save: 'will', status: 'frightened', perRound: 1, saveStatus: 'shaken', maxHd: 5, fear: true },
    '每 3 级一名不超过 5 HD 的活物。成功仅战栗 1 轮，逃离路线由 GM 处理。');
  define('fear', 9, { mode: 'cone', size: 9, save: 'will', status: 'panicked', perRound: 1, saveStatus: 'shaken', fear: true },
    '失败恐慌，成功战栗 1 轮。请核对活物、逃离路线及掉落物品。');
  define('remove-fear', 'close', { ...group, targetBase: 1, targetDivisor: 4, boost: true, status: 'remove-fear', rounds: 100 },
    '压制恐惧减值，给予抗恐惧豁免 +4 士气加值。逃离和反制例外请核对。');
  define('touch-of-fatigue', 1.5, { ...touch, afterAttack: 'fort', negate: true, status: 'fatigued', perRound: 1, skipIf: 'fatigued' },
    '触摸命中后强韧失败则疲乏，对已疲乏者无效。请核对负能量免疫。');
  define('waves-of-fatigue', 9, { mode: 'cone', size: 9, status: 'fatigued', skipIf: 'fatigued' }, '仅影响活物，疲乏持续到解除。');
  define('waves-of-exhaustion', 18, { mode: 'cone', size: 18, status: 'exhausted', skipIf: 'exhausted' }, '仅影响活物，力竭持续到解除。');
  define('ray-of-exhaustion', 'close', { ...ray, afterAttack: 'fort', status: 'exhausted', perRound: 10, saveStatus: 'fatigued', skipIf: 'exhausted' },
    '命中后强韧成功改为疲乏。原已疲乏者仍力竭，免疫由 GM 核对。');
  define('daze-monster', 'medium', { status:'dazed', rounds:1, maxHd:6, save:'will' }, '请核实活物及重复生效限制。');
  define('daze-mass', 'medium', { ...group, maxTargets:64, status:'dazed', rounds:1, maxHd:4, save:'will' }, '请核实类人生物及重复生效限制。');
  define('sanctuary', 1.5, { boost: true, noSr: true, status: 'spell-sanctuary', marker: true, perRound: 1 },
    '记录防护时间。由尝试攻击者进行意志豁免，成功者对本次效果免疫。');

  // CRB. Special cases that require decisions are called out before spending.
  define('slow', 'close', { ...group, save: 'will', status: 'slow', perRound: 1, opposite: 'haste' },
    '自动限制全回合攻击。请核对本轮只用移动或标准动作之一。');
  define('bane', 15, { ...circle(15), centered: true, enemiesOnly: true, save: 'will', status: 'bane', fear: true, opposite: 'bless', perRound: 10 });
  define('prayer', 12, { ...circle(12), centered: true, status: 'prayer', foeStatus: 'prayer-foe', perRound: 1 });
  define('shocking-grasp', 1.5, { ...touch, ...dice('电击', 6, 5) }, '对金属目标的 +3 接触加值请另计。');
  define('acid-arrow', 'far', { ...ray, ...fixed('强酸','2d4'), noSr:true, ongoing:'hit' },
    '每 3 个施法者等级多持续 1 轮，最多追加 6 轮。酸液中和后移除持续状态。');

  define('searing-light', 'medium', { ...ray, ...dice('神圣', 8, 5, 2), against:'searing' },
    '按目标类型和亚种区分普通、构装体、不死生物与阳光易伤的不死生物。物品另计。');
  define('sunbeam',18,{ mode:'line', size:18, ...fixed('阳炎','4d6'), save:'ref', status:'blinded', indefinite:true, against:'sunbeam',repeat:{divisor:3,cap:6} },
    '每轮可选择一道射线，阳光摧毁和特殊光敏请核对。');
  define('horrid-wilting','far',{ mode:'multi',maxTargets:64,spread:18,save:'fort',...dice('无类型',6,20), against:'wilting',requires:'living' },
    '同组共用伤害骰，植物与登记水元素改用 d8。请核实特殊生物。');
  define('ray-of-enfeeblement','close',{...ray,afterAttack:'fort',against:'feebleness',perRound:1,variable:true},
    '命中后力量减值 1d6 + 每两级 1（最多 +5），强韧减半。同法术只取最重减值，最低力量 1。');
  define('vampiric-touch',1.5,{ ...touch, ...dice('负能量',6,10,2), requires:'living', drain:true },
    '命中活物后，实际伤害转为施法者临时生命，不超过目标当前生命与体质之和，持续 600 战斗轮。');
  define('touch-of-idiocy',1.5,{...touch,against:'idiocy',requires:'living',perRound:100,variable:true},
    '对活物的智力、感知、魅力同时减 1d6，最低 1。法术资格变化请核对。');
  define('color-spray',4.5,{mode:'cone',size:4.5,save:'will',against:'colors',variable:true},
    '按生命骰分段计算昏迷、倒地、目盲和震慑。无视觉和影响心灵免疫请核实。');
  for (const [id,range,hdBudget] of [['sleep','medium',4],['deep-slumber','close',10]]) {
    define(id,range,{ ...circle(3),hdBudget,save:'will',perRound:10,status:'sleeping',against:'sleep' },
      '按生命骰从低到高、同骰优先靠近落点，最多 ' + hdBudget + ' HD。受伤后自动唤醒，人为唤醒请移除睡眠。');
  }
  define('power-word-blind','close',{against:'word-blind',maxHp:200,variable:true},
    '按当前生命分档，50 或更低持续至解除，51–100 为 1d4+1 分钟，101–200 为 1d4+1 轮。请核实心灵免疫。');
  define('power-word-stun','close',{against:'word-stun',maxHp:150,variable:true},
    '按当前生命分档，最多震慑 4d4 轮。请核实心灵免疫。');
  define('blindness-deafness','medium',{ save:'fort', indefinite:true, requires:'living',
    effectOptions:[{id:'blind',name:'目盲',rule:{status:'blinded'}},{id:'deaf',name:'耳聋',rule:{status:'deafened'}}] },
    '仅限活物，强韧失败持续到解除。');
  define('sound-burst', 'close', { ...circle(3), ...fixed('音波', '1d8'), ...stun, save: 'fort', fullDamage: true }, '强韧只抵消震慑。无听觉目标请移除震慑。');
  define('shout', 9, { mode: 'cone', size: 9, ...fixed('音波', '5d6'), save: 'fort', elemental: true, status: 'deafened', roundDice: '2d6' },
    '自动结算耳聋和持续时间。晶体生物和易碎物单独裁定。');
  define('shout-greater', 18, { mode: 'cone', size: 18, ...fixed('音波', '10d6'), ...stun, save: 'fort', elemental: true,
    extraStatus: 'deafened', extraRounds: '4d6', halfDuration: true }, '自动结算震慑和耳聋，强韧成功耳聋时间减半。晶体生物和物品另计。');
  define('chain-lightning', 'far', { ...dice('电击', 6, 20), save: 'ref', mode: 'multi',
    chain: true, targetBase: 1, targetCap: 21 }, '第一个目标为主目标。其余目标须在主目标 9 米内，共用伤害骰，反射 DC 低 2。');
  define('delayed-blast-fireball', 'far', { ...circle(6), ...dice('火焰', 6, 20), save: 'ref', elemental: true }, '按立即引爆结算。选择延迟时请等到引爆轮再确认。');
  define('ice-storm', 'far', { ...circle(6), ...fixed('钝击', '3d6'), cold: '2d6', noSr: false, elemental: true }, '仅首次降雹造成伤害。视听与困难地形由 GM 跟踪，每等级 1 轮。');
  define('flame-strike', 'medium', { ...circle(3), ...dice('火焰', 6, 15), divineHalf: true, save: 'ref', elemental: true }, '按地面投影结算，半数伤害来自神力。请核对柱体内的高度。');
  define('finger-of-death', 'close', { flatPerLevel: 10, element: '死亡', save: 'fort', savedDice: '3d6+CL' }, '请先核对死亡效果免疫。');
  define('destruction', 'close', { flatPerLevel: 10, element: '死亡', save: 'fort', savedDice: '10d6' }, '请先核对死亡效果免疫，目标死亡时由 GM 处理遗体。');
  define('slay-living', 1.5, { ...touch, ...fixed('死亡', '12d6+CL'), afterAttack: 'fort', savedDice: '3d6+CL' }, '请确认目标为活物且不免疫死亡效果。');
  define('glitterdust', 'medium', { ...circle(3), save: 'will', status: 'blinded', perRound: 1, noSr: true }, '意志失败目盲，每轮末可再豁免。显形和潜行惩罚由 GM 处理。');
  define('entangle', 'far', { ...circle(12), save: 'ref', status: 'entangled', perRound: 10, noSr: true }, '请确认有植物。后续移动、再次豁免、脱困和困难地形由 GM 处理。');
  // These use the same save, duration and status presets as a custom card.
  // End conditions that need scene information remain explicit at preview.
  const confusion = { save:'will', status:'confused' };
  const confusionNote = '标记困惑。回合开始时的具体行为、被攻击后的反应由 GM 判定。';
  define('confusion', 'medium', { ...circle(4.5), ...confusion, perRound:1 }, confusionNote);
  define('confusion-lesser', 'close', { ...confusion, rounds:1, requires:'living' }, confusionNote);
  define('insanity', 'medium', { ...confusion, indefinite:true, requires:'living' }, confusionNote + '按法术要求解除。');
  define('flesh-to-stone','medium',{ save:'fort', status:'petrified', indefinite:true },
    '确认目标为血肉之躯。石像损伤与恢复另行裁定。');
  define('stone-to-flesh', 'medium', { boost:true, cleanse:'petrified' },
    '为已石化且通过存活检定的自愿目标解除石化。请先核实强韧 DC 15 与特殊材质。');
  define('ghoul-touch',1.5,{ ...touch, afterAttack:'fort', negate:true, requires:'humanoid',
    status:'paralyzed', roundDice:'1d6+2' }, '限活的类人生物。周围生物的恶臭豁免与恶心另判。');
  define('dust-of-twilight','medium',{ ...circle(3), noSr:true, save:'fort', status:'fatigued', indefinite:true },
    '光源的熄灭与驱散另判。休息恢复后解除疲乏。');
  define('litany-of-weakness','close',{ status:'fatigued', rounds:1 },'请先核对是否已有祷言。');
  define('litany-of-entanglement','close',{ save:'will', status:'entangled', rounds:1 },
    '目标需站在坚实地面上。请先核对是否已有祷言。');
  for (const mass of [false,true]) {
    define('cacophonous-call' + (mass ? '-mass' : ''),'close',
      { ...(mass && group), save:'will', status:'nauseated', perRound:1 }, '请先核对影响心灵与音波免疫。');
  }
  define('hold-animal','medium',{ requires:'animal', save:'will', status:'paralyzed', perRound:1 },
    '限动物。目标每轮可再豁免，成功后解除麻痹。');
  for (const [key, kind] of [['hold-person','类人生物'], ['hold-monster','活物']]) {
    const rule = { save: 'will', status: 'paralyzed', perRound: 1 };
    const note = '请先确认目标为' + kind + '。目标每轮可重新豁免，成功后移除麻痹。';
    define(key, 'medium', rule, note);
    define(key + '-mass', 'medium', { ...rule, ...group, maxTargets: 64 }, note);
  }

  const living = '按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。';
  for (const [i, key] of ['light', 'moderate', 'serious', 'critical'].entries()) {
    for (const mass of [false, true]) {
      const suffix = key + '-wounds' + (mass ? '-mass' : '');
      const rule = { wounds: i + 1, cap: (i + 1) * 5 + (mass ? 20 : 0), ...mass && group };
      const range = mass ? 'close' : 1.5;
      define('cure-' + suffix, range, { ...rule, boost: true, polarity:'positive' }, living);
      define('inflict-' + suffix, range, { ...rule, polarity:'negative', element: '负能量', ...mass ? { save: 'will' } : { ...touch, afterAttack: 'will' } }, living);
    }
  }
  const heal = { boost: true, polarity:'positive', majorHeal:true, restore:'damage', cleanse: 'ongoing-poison blinded deafened dazzled dazed exhausted fatigued nauseated sickened stunned', flatPerLevel: 10 };
  const cleanseNote = living + '自动解除常见异常，同时恢复属性伤害。疾病与其他特殊效果由 GM 核对。';
  define('heal', 1.5, { ...heal, cap: 15 }, cleanseNote);
  define('heal-mass', 'close', { ...heal, ...group, maxTargets: 64, cap: 25 }, cleanseNote);
  define('remove-paralysis', 'close', { boost: true, cleanse: 'paralyzed' }, '自动解除单个目标的麻痹。多目标时改由 GM 裁定额外豁免。');
  define('remove-blindness-deafness', 1.5, { boost: true, cleanse: 'blinded deafened' }, '目标同时目盲和耳聋时需选一项，默认先解除目盲。');

  // APG / UM. Explicit timings for staggered and dazed markers, distinct
  // from stunned, which has additional mechanical consequences in PF1e.
  define('corrosive-touch', 1.5, { ...touch, ...dice('强酸', 4, 5) });
  define('cold-ice-strike', 9, { mode: 'line', size: 9, ...dice('寒冷', 6, 15), save: 'ref', elemental: true });
  define('thundering-drums', 4.5, { mode: 'cone', size: 4.5, ...dice('音波', 8, 5), save: 'fort', status: 'prone' });
  define('chord-of-shards', 4.5, { mode: 'cone', size: 4.5, ...fixed('穿刺', '2d6'), save: 'ref', negate: true, noSr: true }, '请先确认施法者正在进行吟游表演。');
  define('disrupt-undead', 'close', { ...ray, requires:'undead', ...fixed('正能量', '1d6') }, '请仅选择不死生物。');
  define('repair-undead', 1.5, { requires:'negative', boost: true, wounds: 1, cap: 5 }, '请仅选择不死生物或可受负能量治疗的目标。');
  define('repair-undead-mass', 'close', { ...group, requires:'negative', boost: true, wounds: 1, cap: 20 }, '请仅选择不死生物或可受负能量治疗的目标。');
  addImpacts(define);
  addBursts(define);
  define('stone-call', 'medium', { ...circle(12), ...fixed('钝击', '2d6'), noSr: true, elemental: true }, '仅结算落石。困难地形每等级持续 1 轮，由 GM 标记。');
  define('stormbolts', 9, { ...circle(9), ...dice('电击', 8, 20), ...stun, centered: true, excludeSelf: true, save: 'fort' }, '默认排除施法者，确认前请核对免受影响的目标。');
  define('force-punch', 1.5, { ...touch, ...dice('力场', 4, 10), afterAttack: 'fort', fullDamage: true }, '强韧失败时 GM 按体型、等级和障碍物处理击退。');
  define('frigid-touch', 1.5, { ...touch, ...fixed('寒冷','4d6'), status: 'staggered', rounds: 1, critRounds: 10 }, '自动计时恍惚，重击时持续 10 轮。行动限制由 GM 执行。');
  define('ear-piercing-scream', 'close', { ...dice('音波', 6, 5, 2), status: 'dazed', rounds: 1, save: 'fort' }, '自动计时晕眩，行动限制由 GM 执行。');

  function mark(keys, range, duration, note, extra = {}) {
    for (const key of keys.split(' ')) define(key, range, {
      status: 'spell-' + key, marker: true, boost: true, ...range === 0 && { mode: 'self' },
      ...duration, ...extra,
    }, '自动计时。' + note);
  }
  // Resolve only trusted, structured level scaling. The resulting numeric
  // effects use the same typed changes as player-authored active cards.
  const change = (target, value, bonusType = 'untyped') => ({ target: 'system.' + target, mode: 'add', value, bonusType });
  function timed(key, range, duration, modifiers, note, extra = {}) {
    define(key, range, {
      status: 'spell-' + key, boost: true, ...range === 0 && { mode: 'self' },
      ...duration, modifiers, ...extra,
    }, note);
  }
  const morale = n => ['combat.attack', 'saves.all', 'checks.skills'].map(path => change(path, n, 'morale'));
  const favor = { base: 0, divisor: 3, min: 1, max: 3 };
  timed('divine-favor', 0, { rounds: 10 }, ['combat.attack', 'combat.weaponDamage'].map(path => change(path, favor, 'luck')));
  timed('expeditious-retreat', 0, { perRound: 10 }, [change('combat.speedFeet', 30, 'enhancement')]);
  timed('longstrider', 0, { perRound: 600 }, [change('combat.speedFeet', 10, 'enhancement')]);
  timed('longstrider-greater',0,{perRound:600},[change('combat.speedFeet',20,'enhancement')],
    '其他已有的移动方式按法术另计。');
  timed('aspect-of-the-bear',0,{perRound:10},[change('defense.ac',2,'naturalEnhancement'),change('combat.cmb',2,'enhancement')],
    '冲撞、擒抱、闯越不引发借机攻击。');
  timed('aspect-of-the-wolf',0,{perRound:10},['str','dex'].map(key=>change('attributes.'+key,4,'enhancement')),
    '嗅觉、迅捷摔绊及摔绊专属 +2 请另计。');
  timed('resistance', 1.5, { rounds: 10 }, [change('saves.all', 1, 'resistance')]);
  timed('spell-resistance', 1.5, { perRound: 10 }, [change('defense.sr', { base: 12, divisor: 1 })]);
  timed('shield-of-faith', 1.5, { perRound: 10 }, [change('defense.ac', { base: 2, divisor: 6, max: 5 }, 'deflection')]);
  timed('heroism', 1.5, { perRound: 100 }, morale(2));
  timed('heroism-greater', 1.5, { perRound: 10 }, morale(4), undefined, { temp: { cap: 20 } });
  timed('good-hope', 'medium', { perRound: 10 }, [...morale(2), change('combat.weaponDamage', 2, 'morale')],
    '仅影响活物。属性检定的 +2 士气加值由 GM 处理。', group);
  timed('resist-energy', 1.5, { perRound: 100 }, [], '选择一种能量，自动计算角色抗力。先消耗防护能量伤害的额度，装备保护请核对。', { chooseEnergy: true });
  for (const [key, stat] of Object.entries({
    'bulls-strength': 'str', 'cats-grace': 'dex', 'bears-endurance': 'con',
    'owls-wisdom': 'wis', 'eagles-splendor': 'cha', 'foxs-cunning': 'int',
  })) {
    const modifiers = [change('attributes.' + stat, 4, 'enhancement')];
    timed(key, 1.5, { perRound: 10 }, modifiers);
    timed(key + '-mass', 'close', { perRound: 10 }, modifiers, undefined, group);
  }

  const despair = ['combat.attack','saves.all','checks.skills','combat.weaponDamage'].map(target => change(target, -2, 'penalty'));
  timed('crushing-despair', 9, { perRound: 10 }, despair, '自动扣除攻击、武器伤害、豁免和技能。属性检定另计。',
    { save: 'will', boost: false, mode: 'cone', size: 9, counters: 'good-hope' });
  reviewed.get('pf1e-spell-good-hope').counters = 'crushing-despair';
  timed('divine-power', 0, { perRound: 1 }, ['combat.attack', 'combat.weaponDamage'].map(path =>
    change(path, { base: 0, divisor: 3, max: 6 }, 'luck')), '自动处理命中、武器伤害、力量技能、临时生命与额外攻击。独立力量检定另计。',
  { temp: {} });
  timed('aid', 1.5, { perRound: 10 }, [change('combat.attack', 1, 'morale')], '攻击与抗恐惧豁免 +1 士气。请核实活物。',
    { temp: { dice: '1d8', cap: 10 } });
  addEnhancements({ define, change, timed, mark, group });
  mark('true-strike', 0, { rounds:2 }, '下一次攻击获得 +20 洞察并忽略隐蔽失手率，命中或失手都会消耗。若已到下回合结束，请移除。',
    { strike:true, noSr:true });
  mark('guidance', 1.5, { rounds:10 }, '先选本次用途。攻击选项在下次攻击时自动消耗，选择豁免或技能时由 GM 在检定前套用 +1 表现并移除此标记。',
    { effectOptions:[{ id:'attack', name:'下一次攻击 +1', rule:{strike:true} },
      { id:'other', name:'留作豁免或技能检定', rule:{} }] });
  mark('invisibility-purge', 0, { perRound: 10 }, '显形效果请另计。');
  mark('see-invisibility comprehend-languages', 0, { perRound: 100 }, '观察与语言信息由 GM 揭示。');
  for (const greater of [false, true]) {
    const key = greater ? 'false-life-greater' : 'false-life';
    define(key, 0, { mode: 'self', status: 'spell-' + key, marker: true, boost: true, perRound: 600,
      temp: { dice: greater ? '2d10' : '1d10', cap: greater ? 20 : 10 },
      cleanse: greater ? 'spell-false-life' : 'spell-false-life-greater' });
  }
  define('virtue', 1.5, { status: 'spell-virtue', boost: true, marker: true, rounds: 10, temp: { fixed: 1 } });
  mark('displacement', 1.5, { perRound: 1 }, '自动检定 50% 失手率，特殊感官与叠加例外由 GM 核对。');
  mark('death-ward', 1.5, { perRound: 10 }, '自动免疫已标记的负能量，抵御死亡效果豁免 +4 士气。负向等级与原本无豁免的效果请核对。');
  mark('blur', 1.5, { perRound: 10 }, '攻击时检定 20% 失手率，其他隐蔽环境请核对。');
  mark('true-seeing', 1.5, { perRound: 10 }, '120 尺内攻击可看穿镜像、朦胧、隐形和移位。场景的信息揭示由 GM 决定。');
  mark('freedom-of-movement air-walk', 1.5, { perRound: 100 }, '移动方式、高度和体型限制由 GM 处理。');
  timed('protection-from-energy', 1.5, { perRound: 100 }, [],
    '选择能量。先消耗吸收额度，再适用抗力。手动扣血请填写减免后的数值。', { chooseEnergy: true, protection: 'energy' });
  mark('nondetection', 1.5, { perRound: 600 }, '材料与对抗检定由 GM 处理。');
  mark('water-walk', 1.5, { perRound: 100 }, '移动和对非自愿目标的豁免由 GM 处理。', { mode: 'multi' });

  addSkillSpells({timed,change,group});
  addHarm(define);
  addFieldSpells(define);
  addEncounterSpells(define);
  addArmaments(define);
  return reviewed;
}

export function spellRecipe(item) {
  if (isForm(item.id)) {
    const touch = ['pf1e-spell-polymorph','pf1e-spell-polymorph-greater'].includes(item.id);
    return {range:touch?1.5:0,mode:touch?'single':'self',boost:true,form:true,perRound:10,
      note:'选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。'};
  }
  return reviewed.get(item.id) || structuredRecipe(item);
}

export function schoolGlyph(school = '') {
  const text = String(school);
  const energy = ['火', '寒冷', '电', '音波', '强酸', '医疗', '力场'].findIndex(key => text.includes(key));
  if (energy >= 0) return 44 + energy;
  const schoolIndex = ['防护','咒法','预言','惑控','塑能','幻术','死灵','变化'].findIndex(key => text.startsWith(key));
  return schoolIndex < 0 ? 43 : 35 + schoolIndex;
}
