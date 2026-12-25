import { normalizeActionDefinition } from '../../actions/model.js';
import { checkSight } from './attack-sight.js';
import { monkWeapon } from './attack-series.js';
import { sharesSubtype } from './creatures.js';
import { hasFeat } from './gear.js';
import { rollMounted } from './reactions.js';
import { rollDice } from '../../dice/evaluator.js';
import { derivePf1eActor } from './actor.js';

function preset(def) {
  return Object.freeze(normalizeActionDefinition(def));
}

function rollD20WithModifier(bonus, { rng = undefined } = {}) {
  const mod = Math.trunc(Number(bonus) || 0);
  const expr = mod === 0 ? '1d20' : mod > 0 ? `1d20+${mod}` : `1d20${mod}`;
  const roll = rollDice(expr, rng ? { rng } : {});
  const natural = roll.rolls?.[0] ?? null;
  return { roll, natural, total: Number(roll.total) || 0, modifier: mod, expression: expr };
}

/**
 * PF1e 开箱即用武器、战技与经典 0–5 环法术预设（共 30 条）。
 * 所有距离均按 5 ft = 1.5 m 存储为底层米数。
 */
export const PF1E_ACTION_PRESETS = Object.freeze([
  // === 武器与战技（10 条） ===
  preset({
    id: 'pf1e-longsword',
    name: '长剑',
    description: '标准单手军用武器（19–20/×2，挥砍）。',
    category: 'attack',
    icon: 'sem:combat.melee.slash',
    iconTone: 'martial',
    rangeMeters: 1.5,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 1.5 },
    check: {
      kind: 'attack',
      attackType: 'melee',
      bonusFormula: '@combat.meleeAttack',
      critThreatMin: 19,
      critMultiplier: 2,
      confirmCrit: true,
      defenseStat: 'ac',
    },
    effects: {
      damage: [{ formula: '1d8+@abilities.str.mod', damageType: '挥砍', woundType: 'L', label: '长剑伤害' }],
    },
  }),
  preset({
    id: 'pf1e-greatsword',
    name: '巨剑',
    description: '双手重型军用武器（19–20/×2，挥砍）。力量加值通常 ×1.5。',
    category: 'attack',
    icon: 'sem:combat.melee.greatsword',
    iconTone: 'martial',
    rangeMeters: 1.5,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 1.5 },
    check: {
      kind: 'attack',
      attackType: 'melee',
      bonusFormula: '@combat.meleeAttack',
      critThreatMin: 19,
      critMultiplier: 2,
      confirmCrit: true,
      defenseStat: 'ac',
    },
    effects: {
      damage: [{ formula: '2d6+@abilities.str.mod', damageType: '挥砍', woundType: 'L', label: '巨剑伤害' }],
    },
  }),
  preset({
    id: 'pf1e-longbow',
    name: '长弓',
    description: '远程军用弓（20/×3，穿刺，射程增量 100 ft / 30 m）。',
    category: 'attack',
    icon: 'sem:combat.ranged.bow',
    iconTone: 'martial',
    rangeMeters: 30,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 30 },
    check: {
      kind: 'attack',
      attackType: 'ranged',
      bonusFormula: '@combat.rangedAttack',
      critThreatMin: 20,
      critMultiplier: 3,
      confirmCrit: true,
      defenseStat: 'ac',
    },
    effects: {
      damage: [{ formula: '1d8', damageType: '穿刺', woundType: 'L', label: '长弓伤害' }],
    },
  }),
  preset({
    id: 'pf1e-dagger',
    name: '匕首',
    description: '轻型简单武器（19–20/×2，穿刺或挥砍，可投掷 10 ft）。',
    category: 'attack',
    icon: 'sem:combat.melee.dagger',
    iconTone: 'martial',
    rangeMeters: 1.5,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 1.5 },
    check: {
      kind: 'attack',
      attackType: 'melee',
      bonusFormula: '@combat.meleeAttack',
      critThreatMin: 19,
      critMultiplier: 2,
      confirmCrit: true,
      defenseStat: 'ac',
    },
    effects: {
      damage: [{ formula: '1d4+@abilities.str.mod', damageType: '穿刺', woundType: 'L', label: '匕首伤害' }],
    },
  }),
  preset({
    id: 'pf1e-unarmed-strike',
    name: '徒手打击',
    description: '默认造成非致命钝击伤害（20/×2）。',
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
    effects: {
      damage: [{ formula: '1d3+@abilities.str.mod', damageType: '钝击/非致命', woundType: 'B', label: '徒手打击' }],
    },
  }),
  preset({
    id: 'pf1e-power-attack',
    name: '猛力攻击',
    description: '长剑示例。按基础攻击加值与持用方式自动结算猛力攻击。同一专长只计算一次。',
    category: 'attack',
    icon: 'sem:combat.melee.axe',
    iconTone: 'martial',
    rangeMeters: 1.5,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 1.5 },
    check: {
      kind: 'attack',
      attackType: 'melee',
      bonusFormula: '@combat.meleeAttack',
      critThreatMin: 19,
      critMultiplier: 2,
      confirmCrit: true,
      defenseStat: 'ac',
    },
    effects: {
      damage: [{ formula: '1d8+@abilities.str.mod', damageType: '挥砍', woundType: 'L', label: '猛力攻击伤害' }],
    },
  }),
  preset({
    id: 'pf1e-sneak-attack',
    name: '偷袭',
    description: '目标失敏或确认夹击时追加偷袭伤害，按职业等级条目取骰，示例卡默认 2d6，重击不翻倍。',
    category: 'attack',
    icon: 'sem:combat.melee.pierce',
    iconTone: 'shadow',
    rangeMeters: 1.5,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 1.5 },
    check: {
      kind: 'attack',
      attackType: 'melee',
      bonusFormula: '@combat.meleeAttack',
      critThreatMin: 19,
      critMultiplier: 2,
      confirmCrit: true,
      defenseStat: 'ac',
    },
    effects: {
      damage: [{ formula: '1d4+@abilities.str.mod', damageType: '穿刺', woundType: 'L', label: '基础武器伤害' }],
      conditionalEffects: [{
        label: '偷袭额外伤害',
        whenTargetHasStatus: ['pf1e-flat-footed', '措手不及'],
        extraDamage: [{ formula: '2d6', damageType: '精确', woundType: 'L', label: '偷袭伤害', multiplyOnCrit: false }],
      }],
    },
  }),
  preset({
    id: 'pf1e-trip',
    name: '战技：绊摔',
    description: 'CMB 对抗目标 CMD；命中后挂「倒地」状态。',
    category: 'ability',
    icon: 'sem:combat.maneuver.trip',
    iconTone: 'martial',
    rangeMeters: 1.5,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 1.5 },
    check: {
      kind: 'attack',
      attackType: 'melee',
      bonusFormula: '@combat.cmb',
      defenseStat: 'cmd',
      critThreatMin: 20,
      critMultiplier: 1,
      confirmCrit: false,
    },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-prone', stacks: 1, trigger: 'onHit', note: '被绊摔倒地' }],
    },
  }),
  preset({
    id: 'pf1e-bull-rush',
    name: '战技：冲撞',
    description: 'CMB 对抗目标 CMD；成功将目标击退 5 ft（1.5 m），每超出 CMD 5 点再多推 5 ft。',
    category: 'ability',
    icon: 'sem:combat.maneuver.charge',
    iconTone: 'martial',
    rangeMeters: 1.5,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 1.5 },
    check: {
      kind: 'attack',
      attackType: 'melee',
      bonusFormula: '@combat.cmb',
      defenseStat: 'cmd',
      critThreatMin: 20,
      critMultiplier: 1,
      confirmCrit: false,
    },
    effects: {},
  }),
  preset({
    id: 'pf1e-disarm',
    name: '战技：缴械',
    description: 'CMB 对抗目标 CMD；成功击落目标手持的一件武器，超出 10 点可击飞更远。',
    category: 'ability',
    icon: 'sem:combat.maneuver.trip',
    iconTone: 'martial',
    rangeMeters: 1.5,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 1.5 },
    check: {
      kind: 'attack',
      attackType: 'melee',
      bonusFormula: '@combat.cmb',
      defenseStat: 'cmd',
      critThreatMin: 20,
      critMultiplier: 1,
      confirmCrit: false,
    },
    effects: {},
  }),

  // === 0 环戏法（3 条） ===
  preset({
    id: 'pf1e-acid-splash',
    name: '酸液飞溅（0环）',
    description: '近距（25 ft + 5 ft/2CL）远程接触攻击，造成 1d3 强酸伤害。',
    category: 'spell',
    icon: 'sem:spell.acid.splash',
    iconTone: 'acid',
    rangeMeters: 9,
    cost: { type: 'none', spellLevel: 0, label: '0 环戏法' },
    targeting: { mode: 'single', sizeMeters: 9 },
    check: {
      kind: 'attack',
      attackType: 'ranged_touch',
      bonusFormula: '@combat.rangedAttack',
      defenseStat: 'touchAc',
      critThreatMin: 20,
      critMultiplier: 2,
      confirmCrit: true,
    },
    effects: {
      damage: [{ formula: '1d3', damageType: '强酸', woundType: 'L', label: '酸液飞溅' }],
    },
  }),
  preset({
    id: 'pf1e-ray-of-frost',
    name: '冻结射线（0环）',
    description: '远程接触攻击，造成 1d3 寒冷伤害。',
    category: 'spell',
    icon: 'sem:spell.frost.ray',
    iconTone: 'frost',
    rangeMeters: 9,
    cost: { type: 'none', spellLevel: 0, label: '0 环戏法' },
    targeting: { mode: 'single', sizeMeters: 9 },
    check: {
      kind: 'attack',
      attackType: 'ranged_touch',
      bonusFormula: '@combat.rangedAttack',
      defenseStat: 'touchAc',
      critThreatMin: 20,
      critMultiplier: 2,
      confirmCrit: true,
    },
    effects: {
      damage: [{ formula: '1d3', damageType: '寒冷', woundType: 'L', label: '冻结射线' }],
    },
  }),
  preset({
    id: 'pf1e-daze',
    name: '眩晕术（0环）',
    description: '目标通过意志豁免则无效，失败则晕眩 1 轮。',
    category: 'spell',
    icon: 'sem:spell.enchant.*',
    iconTone: 'arcane',
    rangeMeters: 9,
    cost: { type: 'none', spellLevel: 0, label: '0 环戏法' },
    targeting: { mode: 'single', sizeMeters: 9 },
    check: { kind: 'save', saveAbility: 'will', dc: 13, saveOutcome: 'negates' },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-stunned', stacks: 1, duration: { unit: 'rounds', value: 1 }, trigger: 'onSaveFail' }],
    },
  }),

  // === 1 环法术（8 条） ===
  preset({
    id: 'pf1e-magic-missile',
    name: '魔法飞弹（1环）',
    description: '必中力场飞弹（默认按 5 级施法者计 3 枚飞弹共 3d4+3；护盾术可免疫）。',
    category: 'spell',
    icon: 'sem:spell.force.missile',
    iconTone: 'arcane',
    rangeMeters: 45,
    cost: { type: 'spellSlot', spellLevel: 1, amount: 1, label: '1 环法术位' },
    targeting: { mode: 'single', sizeMeters: 45 },
    check: { kind: 'none' },
    effects: {
      damage: [{ formula: '3d4+3', damageType: '力场', woundType: 'L', label: '魔法飞弹', multiplyOnCrit: false }],
    },
  }),
  preset({
    id: 'pf1e-burning-hands',
    name: '燃烧之手（1环）',
    description: '15 ft（4.5 m）锥形火焰，反射豁免减半（默认按 3d4 火焰）。',
    category: 'spell',
    icon: 'sem:spell.fire.breath',
    iconTone: 'fire',
    rangeMeters: 4.5,
    cost: { type: 'spellSlot', spellLevel: 1, amount: 1, label: '1 环法术位' },
    targeting: { mode: 'cone', sizeMeters: 4.5, angleDeg: 90, includeSelf: false, includeAllies: true },
    check: { kind: 'save', saveAbility: 'ref', dc: 14, saveOutcome: 'half' },
    effects: {
      damage: [{ formula: '3d4', damageType: '火焰', woundType: 'L', label: '燃烧之手' }],
    },
  }),
  preset({
    id: 'pf1e-grease',
    name: '油腻术（1环）',
    description: '10 ft × 10 ft（3 m × 3 m）油脂区域，反射豁免失败者立即挂「倒地」。',
    category: 'spell',
    icon: 'sem:spell.conjuration.grease',
    iconTone: 'item',
    rangeMeters: 9,
    cost: { type: 'spellSlot', spellLevel: 1, amount: 1, label: '1 环法术位' },
    targeting: { mode: 'rect', sizeMeters: 3, widthMeters: 3, includeSelf: false, includeAllies: true },
    check: { kind: 'save', saveAbility: 'ref', dc: 15, saveOutcome: 'negates' },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-prone', stacks: 1, trigger: 'onSaveFail', note: '滑倒' }],
    },
  }),
  preset({
    id: 'pf1e-mage-armor',
    name: '法师护甲（1环）',
    description: '为目标提供 +4 护甲 AC 加值（与普通护甲同类取高不叠加）。',
    category: 'spell',
    icon: 'sem:spell.abjuration.ward',
    iconTone: 'arcane',
    rangeMeters: 1.5,
    cost: { type: 'spellSlot', spellLevel: 1, amount: 1, label: '1 环法术位' },
    targeting: { mode: 'single', sizeMeters: 1.5, includeSelf: true, includeAllies: true },
    check: { kind: 'none' },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-mage-armor', stacks: 1, trigger: 'always' }],
    },
  }),
  preset({
    id: 'pf1e-shield',
    name: '护盾术（1环）',
    description: '自身获得 +4 盾牌 AC 加值并免疫魔法飞弹（持续 1 分钟/CL）。',
    category: 'spell',
    icon: 'sem:spell.force.shield',
    iconTone: 'arcane',
    rangeMeters: 0,
    cost: { type: 'spellSlot', spellLevel: 1, amount: 1, label: '1 环法术位' },
    targeting: { mode: 'self', sizeMeters: 0, includeSelf: true, includeAllies: false },
    check: { kind: 'none' },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-shield', stacks: 1, duration: { unit: 'rounds', value: 10 }, trigger: 'always' }],
    },
  }),
  preset({
    id: 'pf1e-cure-light-wounds',
    name: '治疗轻伤（1环）',
    description: '正能量触及治疗，默认恢复 1d8+3 HP（同步消除等量非致命伤害）。',
    category: 'spell',
    icon: 'sem:spell.holy.heal',
    iconTone: 'holy',
    rangeMeters: 1.5,
    cost: { type: 'spellSlot', spellLevel: 1, amount: 1, label: '1 环法术位' },
    targeting: { mode: 'single', sizeMeters: 1.5, includeSelf: true, includeAllies: true },
    check: { kind: 'none' },
    effects: {
      healing: { formula: '1d8+3', woundType: 'L', label: '治疗轻伤' },
    },
  }),
  preset({
    id: 'pf1e-bless',
    name: '祝福术（1环）',
    description: '群体增益：50 ft（15 m）内所有友军获得「祝福」（攻击 +1 士气）。',
    category: 'spell',
    icon: 'sem:spell.holy.bless',
    iconTone: 'holy',
    rangeMeters: 15,
    cost: { type: 'spellSlot', spellLevel: 1, amount: 1, label: '1 环法术位' },
    targeting: { mode: 'circle', sizeMeters: 15, includeSelf: true, includeAllies: true },
    check: { kind: 'none' },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-bless', stacks: 1, duration: { unit: 'rounds', value: 10 }, trigger: 'always' }],
    },
  }),
  preset({
    id: 'pf1e-protection-from-evil',
    name: '防护邪恶（1环）',
    description: '目标获得 +2 偏斜 AC 与 +2 抗力豁免（持续 1 分钟/CL）。',
    category: 'spell',
    icon: 'sem:spell.abjuration.*',
    iconTone: 'holy',
    rangeMeters: 1.5,
    cost: { type: 'spellSlot', spellLevel: 1, amount: 1, label: '1 环法术位' },
    targeting: { mode: 'single', sizeMeters: 1.5, includeSelf: true, includeAllies: true },
    check: { kind: 'none' },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-protection-from-evil', stacks: 1, duration: { unit: 'rounds', value: 10 }, trigger: 'always' }],
    },
  }),

  // === 2 环法术（5 条） ===
  preset({
    id: 'pf1e-web',
    name: '蛛网术（2环）',
    description: '20 ft（6 m）半径蛛网区域，反射豁免失败者挂「纠缠」。',
    category: 'spell',
    icon: 'sem:spell.nature.entangle',
    iconTone: 'nature',
    rangeMeters: 45,
    cost: { type: 'spellSlot', spellLevel: 2, amount: 1, label: '2 环法术位' },
    targeting: { mode: 'circle', sizeMeters: 6, includeSelf: false, includeAllies: true },
    check: { kind: 'save', saveAbility: 'ref', dc: 16, saveOutcome: 'negates' },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-entangled', stacks: 1, duration: { unit: 'rounds', value: 10 }, trigger: 'onSaveFail' }],
    },
  }),
  preset({
    id: 'pf1e-cure-moderate-wounds',
    name: '治疗中伤（2环）',
    description: '正能量触及治疗，恢复 2d8+3 HP（同步消除等量非致命伤害）。',
    category: 'spell',
    icon: 'sem:spell.holy.heal',
    iconTone: 'holy',
    rangeMeters: 1.5,
    cost: { type: 'spellSlot', spellLevel: 2, amount: 1, label: '2 环法术位' },
    targeting: { mode: 'single', sizeMeters: 1.5, includeSelf: true, includeAllies: true },
    check: { kind: 'none' },
    effects: {
      healing: { formula: '2d8+3', woundType: 'L', label: '治疗中伤' },
    },
  }),
  preset({
    id: 'pf1e-scorching-ray',
    name: '灼热射线（2环）',
    description: '远程接触攻击，射出炽热光束造成 4d6 火焰伤害。',
    category: 'spell',
    icon: 'sem:spell.fire.ray',
    iconTone: 'fire',
    rangeMeters: 10.5,
    cost: { type: 'spellSlot', spellLevel: 2, amount: 1, label: '2 环法术位' },
    targeting: { mode: 'single', sizeMeters: 10.5 },
    check: {
      kind: 'attack',
      attackType: 'ranged_touch',
      bonusFormula: '@combat.rangedAttack',
      defenseStat: 'touchAc',
      critThreatMin: 20,
      critMultiplier: 2,
      confirmCrit: true,
    },
    effects: {
      damage: [{ formula: '4d6', damageType: '火焰', woundType: 'L', label: '灼热射线' }],
    },
  }),
  preset({
    id: 'pf1e-barkskin',
    name: '树肤术（2环）',
    description: '使目标皮肤化为坚韧树皮，获得 +2 天生护甲 AC（高 CL 可递增）。',
    category: 'spell',
    icon: 'sem:spell.transmutation.nature',
    iconTone: 'nature',
    rangeMeters: 1.5,
    cost: { type: 'spellSlot', spellLevel: 2, amount: 1, label: '2 环法术位' },
    targeting: { mode: 'single', sizeMeters: 1.5, includeSelf: true, includeAllies: true },
    check: { kind: 'none' },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-barkskin', stacks: 1, duration: { unit: 'rounds', value: 10 }, trigger: 'always' }],
    },
  }),
  preset({
    id: 'pf1e-hold-person',
    name: '定身术（2环）',
    description: '对类人生物施放，意志豁免失败则挂「麻痹」状态。',
    category: 'spell',
    icon: 'sem:spell.enchant.hold',
    iconTone: 'arcane',
    rangeMeters: 45,
    cost: { type: 'spellSlot', spellLevel: 2, amount: 1, label: '2 环法术位' },
    targeting: { mode: 'single', sizeMeters: 45 },
    check: { kind: 'save', saveAbility: 'will', dc: 16, saveOutcome: 'negates' },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-paralyzed', stacks: 1, duration: { unit: 'rounds', value: 3 }, trigger: 'onSaveFail' }],
    },
  }),

  // === 3 环法术（3 条） ===
  preset({
    id: 'pf1e-fireball',
    name: '火球术（3环）',
    description: '20 ft（6 m）半径爆炎，反射豁免减半（默认 5d6 火焰，并附带可选地形破坏）。',
    category: 'spell',
    icon: 'sem:spell.fire.ball',
    iconTone: 'fire',
    rangeMeters: 120,
    cost: { type: 'spellSlot', spellLevel: 3, amount: 1, label: '3 环法术位' },
    targeting: { mode: 'circle', sizeMeters: 6, includeSelf: false, includeAllies: true },
    check: { kind: 'save', saveAbility: 'ref', dc: 16, saveOutcome: 'half' },
    effects: {
      damage: [{ formula: '5d6', damageType: '火焰', woundType: 'L', label: '火球术' }],
    },
    terrain: {
      enabled: true,
      damageValue: 18,
      affectsDoors: true,
      affectsWalls: false,
      affectsDestructible: true,
      craterEnabled: true,
    },
  }),
  preset({
    id: 'pf1e-lightning-bolt',
    name: '闪电束（3环）',
    description: '120 ft（36 m）× 5 ft（1.5 m）线状雷电，反射豁免减半（默认 5d6 闪电）。',
    category: 'spell',
    icon: 'sem:spell.lightning.bolt',
    iconTone: 'lightning',
    rangeMeters: 36,
    cost: { type: 'spellSlot', spellLevel: 3, amount: 1, label: '3 环法术位' },
    targeting: { mode: 'line', sizeMeters: 36, widthMeters: 1.5, includeSelf: false, includeAllies: true },
    check: { kind: 'save', saveAbility: 'ref', dc: 16, saveOutcome: 'half' },
    effects: {
      damage: [{ formula: '5d6', damageType: '闪电', woundType: 'L', label: '闪电束' }],
    },
  }),
  preset({
    id: 'pf1e-haste',
    name: '加速术（3环）',
    description: '群体增益：范围内友军挂「加速」（攻击 +1 / 反射 +1 / AC +1 闪避）。',
    category: 'spell',
    icon: 'sem:spell.transmutation.haste',
    iconTone: 'lightning',
    rangeMeters: 10.5,
    cost: { type: 'spellSlot', spellLevel: 3, amount: 1, label: '3 环法术位' },
    targeting: { mode: 'circle', sizeMeters: 4.5, includeSelf: true, includeAllies: true },
    check: { kind: 'none' },
    effects: {
      applyStatuses: [{ statusId: 'pf1e-haste', stacks: 1, duration: { unit: 'rounds', value: 5 }, trigger: 'always' }],
    },
  }),

  // === 5 环法术（1 条） ===
  preset({
    id: 'pf1e-cone-of-cold',
    name: '寒冰锥（5环）',
    description: '60 ft（18 m）锥形极寒爆发，反射豁免减半（默认 9d6 寒冷）。',
    category: 'spell',
    icon: 'sem:spell.frost.cone',
    iconTone: 'frost',
    rangeMeters: 18,
    cost: { type: 'spellSlot', spellLevel: 5, amount: 1, label: '5 环法术位' },
    targeting: { mode: 'cone', sizeMeters: 18, angleDeg: 60, includeSelf: false, includeAllies: true },
    check: { kind: 'save', saveAbility: 'ref', dc: 18, saveOutcome: 'half' },
    effects: {
      damage: [{ formula: '9d6', damageType: '寒冷', woundType: 'L', label: '寒冰锥' }],
    },
  }),
]);

const ATTACK_ATTR_RE = /@(?:combat\.)?(?:meleeAttack|rangedAttack|cmb|attack|bab)\b/;

function hydratedEffects(request, actor, key) {
  if (Array.isArray(request?.[key])) return request[key];
  if (Array.isArray(request?.context?.[key])) return request.context[key];
  return Array.isArray(actor?.effects) ? actor.effects : [];
}

export function resolvePf1eActionModifier(request = {}) {
  const { kind, bonusFormula, casterActor, targetActor, saveAbility } = request;
  if (kind === 'save') {
    if (!targetActor || !saveAbility) return null;
    const derived = request.targetDerived || derivePf1eActor(targetActor, { effects: hydratedEffects(request, targetActor, 'targetEffects'), fear: request.context?.fear === true,
      saveTags: request.context?.saveTags, lighting: request.context?.lighting });
    return derived?.saves?.[saveAbility] ?? null;
  }
  if (kind === 'save_dc') {
    if (typeof bonusFormula === 'number' && Number.isFinite(bonusFormula)) return bonusFormula;
    if (bonusFormula != null && /^\d+$/.test(String(bonusFormula).trim())) return Number(bonusFormula);
    return null;
  }
  if (kind === 'attack') {
    const raw = bonusFormula == null ? '' : String(bonusFormula).trim();
    const casterEffects = hydratedEffects(request, casterActor, 'casterEffects');
    if (!raw || /^[+-]?0$/.test(raw)) {
      if (!casterActor) return 0;
      const derived = derivePf1eActor(casterActor, { effects: casterEffects, attackType: request.context?.attackType, meters: request.context?.meters });
      if (!derived) return 0;
      const attackType = request.action?.check?.attackType || 'melee';
      const defenseStat = request.action?.check?.defenseStat || 'ac';
      if (defenseStat === 'cmd') return derived.combat.cmb;
      if (attackType === 'ranged' || attackType === 'ranged_touch') return derived.combat.rangedAttack;
      return derived.combat.meleeAttack;
    }
    if (ATTACK_ATTR_RE.test(raw)) return null;
    if (/^[+-]?\d+$/.test(raw)) {
      const base = Number(raw);
      if (!casterActor) return base;
      const derived = derivePf1eActor(casterActor, { effects: casterEffects, attackType: request.context?.attackType, meters: request.context?.meters });
      if (!derived) return base;
      const attackType = request.action?.check?.attackType || 'melee';
      const defenseStat = request.action?.check?.defenseStat || 'ac';
      if (defenseStat === 'cmd') return base + (derived.combat.attackBonus || 0);
      const sizeMod = derived.defense.calculations.ac.sources.find(s => s.sourceId === 'base:size')?.value || 0;
      const attackDelta = (attackType === 'ranged' || attackType === 'ranged_touch')
        ? (derived.combat.rangedAttack - (derived.combat.bab + derived.abilities.dex.mod + sizeMod))
        : (derived.combat.meleeAttack - (derived.combat.bab + derived.abilities.str.mod + sizeMod));
      return base + attackDelta;
    }
    return null;
  }
  return null;
}

export function evaluatePf1eActionCheck(request = {}) {
  if (request.kind !== 'attack') return null;
  const action = request.action || {};
  const checkCfg = action.check || {};
  const attackType = checkCfg.attackType || 'melee';
  const defenseStat = checkCfg.defenseStat || (attackType === 'touch' || attackType === 'ranged_touch' ? 'touchAc' : 'ac');
  const critThreatMin = Math.max(2, Math.min(20, Math.floor(Number(request.critThreatMin ?? checkCfg.critThreatMin ?? 20))));
  const critMultiplier = Math.max(1, Math.min(6, Math.floor(Number(request.critMultiplier ?? checkCfg.critMultiplier ?? 2))));
  const confirmCrit = request.confirmCrit !== false && checkCfg.confirmCrit !== false;

  let targetDefense = Number.isFinite(Number(request.targetValue)) ? Number(request.targetValue) : 10;
  let effectiveDefenseLabel = 'AC';
  if (request.targetActor) {
    const targetDerived = request.targetDerived || derivePf1eActor(request.targetActor, {
      effects: hydratedEffects(request, request.targetActor, 'targetEffects'),
    });
    if (targetDerived) {
      if (defenseStat === 'cmd') {
        targetDefense = targetDerived.combat.cmd + (request.defenseBonus || 0);
        effectiveDefenseLabel = 'CMD';
      } else if (defenseStat === 'touchAc' || attackType === 'touch' || attackType === 'ranged_touch') {
        targetDefense = targetDerived.defense.touchAc;
        effectiveDefenseLabel = '接触 AC';
      } else if (defenseStat === 'flatFootedAc') {
        targetDefense = targetDerived.defense.flatFootedAc;
        effectiveDefenseLabel = '措手不及 AC';
      } else if (attackType === 'ranged') {
        targetDefense = targetDerived.defense.rangedAc;
        effectiveDefenseLabel = targetDerived.defense.rangedAc !== targetDerived.defense.ac ? '远程 AC' : 'AC';
      } else {
        targetDefense = targetDerived.defense.meleeAc;
        effectiveDefenseLabel = targetDerived.defense.meleeAc !== targetDerived.defense.ac ? '近战 AC' : 'AC';
      }
    }
  }

  const modifier = Math.trunc(Number(request.modifier) || 0);
  const confirmSources = [['重击专攻', 4]].filter(([name]) => hasFeat(request.casterActor, name));
  if (monkWeapon(request.action?.id) && hasFeat(request.casterActor, '秘册使')) confirmSources.push(['秘册使',2]);
  else if (hasFeat(request.casterActor, '解剖师')) confirmSources.unshift(['解剖师',1]);
  else if (hasFeat(request.casterActor, '创痕裔') && sharesSubtype(request.casterActor, request.targetActor)) confirmSources.unshift(['创痕裔',1]);
  if (request.confirmBonus) confirmSources.push([request.confirmBonus.name,request.confirmBonus.value]);
  const confirmBonus = confirmSources.reduce((sum, [, amount]) => sum + amount, 0);
  if (request.context?.previewAttack === true) {
    return { kind: 'attack', attackType, modifier, targetValue: targetDefense, defenseStat,
      ...(request.context.sight?.chance && { missChance:request.context.sight.chance }),
      defenseLabel: effectiveDefenseLabel, critThreatMin, critMultiplier, confirmCrit,
      ...(confirmCrit ? { confirmModifier: modifier + confirmBonus, ...(confirmBonus ? { confirmSource: confirmSources.map(([name]) => name).join('、') } : {}) } : {}) };
  }
  const attack = rollD20WithModifier(modifier, { rng: request.rng });
  const nat1 = attack.natural === 1;
  const nat20 = attack.natural === 20;
  const critThreat = critMultiplier > 1 && !nat1 && (nat20 || (attack.natural !== null && attack.natural >= critThreatMin));
  const onTarget = !nat1 && (nat20 || attack.total >= targetDefense);
  const sight = checkSight(request.context?.sight,request.context?.protectionLedger,onTarget,attack.total-targetDefense,request.rng);
  const ride=onTarget && !sight.miss && rollMounted(request.context?.sight?.ride,attack.total,
    request.context?.protectionLedger,request.rng);
  if (ride?.avoided) sight.miss='骑乘战斗 · 骑术检定 '+ride.total+' 高于攻击 '+attack.total;
  const hit = onTarget && !sight.miss;

  let confirmRoll = null;
  let confirmNatural = null;
  let confirmTotal = null;
  let confirmModifier = null;
  let critConfirmed = false;
  let isCrit = false;
  if (hit && critThreat) {
    if (confirmCrit) {
      const confirm = rollD20WithModifier(modifier + confirmBonus, { rng: request.rng });
      confirmRoll = confirm.roll;
      confirmNatural = confirm.natural;
      confirmTotal = confirm.total;
      confirmModifier = confirm.modifier;
      critConfirmed = confirm.natural === 20 || (confirm.natural !== 1 && confirm.total >= targetDefense);
      isCrit = critConfirmed;
    } else {
      critConfirmed = true;
      isCrit = true;
    }
  }

  const vsLabel = `${attack.total} vs ${effectiveDefenseLabel} ${targetDefense}`;
  const label = sight.miss || (!hit
    ? (nat1 ? '自然 1 · 未命中' : `未命中（${vsLabel}）`)
    : isCrit
      ? `重击命中 ×${critMultiplier}（${vsLabel}）`
      : critThreat && !critConfirmed
        ? `命中（重击未确认 · ${vsLabel}）`
        : `命中（${vsLabel}）`);

  return {
    kind: 'attack',
    attackType,
    hit,
    isCrit,
    critThreat,
    critConfirmed,
    critMultiplier: isCrit ? critMultiplier : 1,
    saveSucceeded: false,
    damageMultiplier: hit ? 1 : 0,
    ...(ride && {ride}),
    ...(sight.image && { image:sight.image }),
    ...(sight.concealment && { concealment:sight.concealment }),
    natural: attack.natural,
    total: attack.total,
    modifier: attack.modifier,
    targetValue: targetDefense,
    defenseStat,
    defenseLabel: effectiveDefenseLabel,
    outcome: !hit ? (nat1 ? 'critical_miss' : 'miss') : (isCrit ? 'critical_hit' : 'hit'),
    label,
    roll: attack.roll,
    confirmRoll,
    confirmNatural,
    confirmTotal,
    confirmModifier,
    dc: null,
  };
}
