import { castingOperation } from './casting.js';
import { normalizeActionDefinition } from '../../actions/model.js';
import { createDefaultPf1eActor } from './actor.js';
import { PF1E_ACTION_PRESETS } from './actions.js';

const actionById = new Map(PF1E_ACTION_PRESETS.map(action => [action.id, action]));

// Keep shared catalogue entries as references plus sparse overrides. Resolve
// them through the same normalizer for native, exported and bundled clients.
const actionRef = (id, overrides = {}) => ({ id, overrides });
function cloneAction({ id, overrides }) {
  const base = actionById.get(id);
  if (!base) throw new Error(`Missing PF1e preset action: ${id}`);
  return normalizeActionDefinition({
    ...structuredClone(base),
    ...overrides,
    targeting: overrides.targeting ? { ...base.targeting, ...overrides.targeting } : base.targeting,
    check: overrides.check ? { ...base.check, ...overrides.check } : base.check,
    effects: overrides.effects ? { ...base.effects, ...overrides.effects } : base.effects,
  });
}

function escapeXml(text) {
  return String(text).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

/**
 * 零外链轻量 SVG 徽章 Token（通过 isSafeInlineSvgBadgeDataUrl 校验）。
 */
export function makePf1eBadgeSvg({ bg, accent, glyph, ring = '#f8fafc', large = false }) {
  const strokeWidth = large ? 5 : 3;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">`
    + `<circle cx="32" cy="32" r="29" fill="${escapeXml(bg)}" stroke="${escapeXml(ring)}" stroke-width="${strokeWidth}"/>`
    + `<circle cx="32" cy="32" r="23" fill="none" stroke="${escapeXml(accent)}" stroke-width="2" opacity="0.85"/>`
    + `<text x="32" y="42" text-anchor="middle" font-size="28" font-family="sans-serif" font-weight="700" fill="${escapeXml(ring)}">${escapeXml(glyph)}</text>`
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const PF1E_ACTOR_TEMPLATES = [
  // ======================== 4 张 PC 预设卡 ========================
  {
    id: 'pf1e-preset-human-fighter-1',
    name: '人类战士（1级）',
    type: 'pc',
    defaultActorLink: true,
    tags: ['PC', '战士', '1级', '近战', '前排'],
    summary: 'HP 12 · AC 19 · 鳞甲+重盾 · 长剑/巨剑/猛力攻击/绊摔/长弓',
    badge: { bg: '#1e3a8a', accent: '#93c5fd', glyph: '战' },
    system: {
      identity: { race: '人类', className: '战士', level: 1, alignment: '守序中立', size: 'medium', subtitle: '人类战士' },
      attributes: { str: 16, dex: 13, con: 14, int: 10, wis: 12, cha: 8 },
      health: { max: 12 },
      defense: { armorBonus: 5, shieldBonus: 2 },
      combat: { bab: 1, speedFeet: 30, reachFeet: 5, miscInitiative: 4 },
      saves: { baseFort: 2, baseRef: 0, baseWill: 0 },
      resources: [{ id: 'second-wind', name: '战术调整（每日提醒）', current: 1, max: 1 }],
      skills: [
        { id: 'climb', name: '攀爬', ability: 'str', ranks: 1, classSkill: true, misc: 0 },
        { id: 'intimidate', name: '威吓', ability: 'cha', ranks: 1, classSkill: true, misc: 0 },
        { id: 'perception', name: '察觉', ability: 'wis', ranks: 1, classSkill: false, misc: 0 },
      ],
      senses: { normalVisionFeet: 120, lowLightVision: false, darkvisionFeet: 0, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '专长：猛力攻击、精通先攻、武器专攻（长剑）。鳞甲(5)+重盾(2)提供高前排 AC。',
      tokenAppearance: { color: '#1e3a8a', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-longsword', { check: { bonusFormula: '@combat.meleeAttack+1' } }),
        actionRef('pf1e-greatsword'),
        actionRef('pf1e-power-attack'),
        actionRef('pf1e-trip'),
        actionRef('pf1e-longbow'),
      ],
    },
  },
  {
    id: 'pf1e-preset-elf-wizard-5',
    name: '精灵法师（5级）',
    type: 'pc',
    defaultActorLink: true,
    tags: ['PC', '法师', '5级', '奥术', '施法者'],
    summary: 'HP 22 · AC 12（法师护甲16）· CL 5 · 0–3环法术位 · 火球/闪电/加速',
    badge: { bg: '#4c1d95', accent: '#c4b5fd', glyph: '法' },
    system: {
      identity: { race: '精灵', className: '法师', level: 5, alignment: '中立善良', size: 'medium', subtitle: '精灵法师' },
      classes: [{ id: 'wizard', classPackId: 'wizard', name: '法师', level: 5, hitDie: 'd6',
        babBonus: 2, fortBonus: 1, refBonus: 1, willBonus: 4 }],
      attributes: { str: 8, dex: 14, con: 12, int: 18, wis: 12, cha: 10 },
      health: { max: 22 },
      defense: {},
      combat: { bab: 2, speedFeet: 30, reachFeet: 5 },
      saves: { baseFort: 1, baseRef: 1, baseWill: 4 },
      spellcasting: {
        casterLevel: 5,
        ability: 'int',
        spellSlots: {
          0: { current: 4, max: 4 },
          1: { current: 4, max: 4 },
          2: { current: 3, max: 3 },
          3: { current: 2, max: 2 },
        },
      },
      resources: [
        { id: 'arcane-bond', name: '奥术联结（每日1次）', current: 1, max: 1 },
        { id: 'school-power', name: '学派能力', current: 7, max: 7 },
      ],
      skills: [
        { id: 'spellcraft', name: '法术辨识', ability: 'int', ranks: 5, classSkill: true, misc: 0 },
        { id: 'knowledge-arcana', name: '知识（奥秘）', ability: 'int', ranks: 5, classSkill: true, misc: 0 },
        { id: 'perception', name: '察觉', ability: 'wis', ranks: 5, classSkill: false, misc: 2 },
      ],
      senses: { normalVisionFeet: 120, lowLightVision: true, darkvisionFeet: 0, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '开战前常驻法师护甲(+4护甲)与护盾术(+4盾牌)；具备精灵昏暗视觉。',
      tokenAppearance: { color: '#4c1d95', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-fireball'),
        actionRef('pf1e-lightning-bolt'),
        actionRef('pf1e-haste'),
        actionRef('pf1e-magic-missile'),
        actionRef('pf1e-burning-hands'),
        actionRef('pf1e-grease'),
        actionRef('pf1e-web'),
        actionRef('pf1e-mage-armor'),
        actionRef('pf1e-shield'),
        actionRef('pf1e-dagger'),
      ],
    },
  },
  {
    id: 'pf1e-preset-dwarf-cleric-3',
    name: '矮人牧师（3级）',
    type: 'pc',
    defaultActorLink: true,
    tags: ['PC', '牧师', '3级', '神术', '治疗'],
    summary: 'HP 24 · AC 18 · CL 3 · 引导正能量 4/日 · 治疗/祝福/定身/防护邪恶',
    badge: { bg: '#0f766e', accent: '#5eead4', glyph: '牧' },
    system: {
      identity: { race: '矮人', className: '牧师', level: 3, alignment: '守序善良', size: 'medium', subtitle: '矮人牧师' },
      classes: [{ id: 'cleric', classPackId: 'cleric', name: '牧师', level: 3, hitDie: 'd8',
        babBonus: 2, fortBonus: 3, refBonus: 1, willBonus: 3 }],
      attributes: { str: 14, dex: 10, con: 14, int: 10, wis: 16, cha: 12 },
      health: { max: 24 },
      defense: { armorBonus: 6, shieldBonus: 2 },
      combat: { bab: 2, speedFeet: 20, reachFeet: 5 },
      saves: { baseFort: 3, baseRef: 1, baseWill: 3 },
      spellcasting: {
        casterLevel: 3,
        ability: 'wis',
        spellSlots: {
          0: { current: 4, max: 4 },
          1: { current: 3, max: 3 },
          2: { current: 2, max: 2 },
        },
      },
      resources: [
        { id: 'channel-energy', name: '引导正能量（2d6）', current: 4, max: 4 },
      ],
      skills: [
        { id: 'heal', name: '医疗', ability: 'wis', ranks: 3, classSkill: true, misc: 0 },
        { id: 'sense-motive', name: '察言观色', ability: 'wis', ranks: 3, classSkill: true, misc: 0 },
        { id: 'religion', name: '知识（宗教）', ability: 'int', ranks: 3, classSkill: true, misc: 0 },
      ],
      senses: { normalVisionFeet: 120, lowLightVision: false, darkvisionFeet: 60, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '矮人暗视 60 ft，穿胸甲速度保持 20 ft (6 m)；对抗毒素/法术/类法术豁免 +2 种族加值。',
      tokenAppearance: { color: '#0f766e', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-cure-light-wounds'),
        actionRef('pf1e-cure-moderate-wounds'),
        actionRef('pf1e-bless'),
        actionRef('pf1e-protection-from-evil'),
        actionRef('pf1e-hold-person'),
        actionRef('pf1e-longsword', { id: 'pf1e-warhammer', name: '战锤', check: { critThreatMin: 20, critMultiplier: 3 }, effects: { damage: [{ formula: '1d8+@abilities.str.mod', damageType: '钝击', woundType: 'L', label: '战锤伤害' }] } }),
      ],
    },
  },
  {
    id: 'pf1e-preset-halfling-rogue-3',
    name: '半身人游荡者（3级）',
    type: 'pc',
    defaultActorLink: true,
    tags: ['PC', '游荡者', '3级', '小型', '偷袭'],
    summary: 'HP 21 · AC 17 · 小型 · 偷袭 +2d6 · 高敏捷/反射/绊摔缴械',
    badge: { bg: '#b45309', accent: '#fcd34d', glyph: '贼' },
    system: {
      identity: { race: '半身人', className: '游荡者', level: 3, alignment: '混乱中立', size: 'small', subtitle: '半身人游荡者' },
      attributes: { str: 10, dex: 18, con: 12, int: 14, wis: 10, cha: 12 },
      health: { max: 21 },
      defense: { armorBonus: 2 },
      combat: { bab: 2, speedFeet: 20, reachFeet: 5 },
      saves: { baseFort: 1, baseRef: 3, baseWill: 1, miscFort: 1, miscRef: 1, miscWill: 1 },
      resources: [
        { id: 'rogue-talent', name: '反射闪避标记', current: 1, max: 1 },
      ],
      skills: [
        { id: 'stealth', name: '潜行', ability: 'dex', ranks: 3, classSkill: true, misc: 4 },
        { id: 'acrobatics', name: '特技', ability: 'dex', ranks: 3, classSkill: true, misc: 2 },
        { id: 'disable-device', name: '解除装置', ability: 'dex', ranks: 3, classSkill: true, misc: 0 },
        { id: 'perception', name: '察觉', ability: 'wis', ranks: 3, classSkill: true, misc: 2 },
      ],
      senses: { normalVisionFeet: 120, lowLightVision: false, darkvisionFeet: 0, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '半身人全豁免 +1、潜行 +4、察觉 +2；目标失去敏捷加值或确认夹击时，偷袭动作触发额外 2d6 精确伤害。',
      tokenAppearance: { color: '#b45309', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-sneak-attack', { check: { bonusFormula: '@combat.bab+@abilities.dex.mod+@combat.attack+1' } }),
        actionRef('pf1e-dagger', { check: { bonusFormula: '@combat.bab+@abilities.dex.mod+@combat.attack+1' } }),
        actionRef('pf1e-longbow', { name: '短弓', rangeMeters: 18, check: { critThreatMin: 20, critMultiplier: 3 }, effects: { damage: [{ formula: '1d6', damageType: '穿刺', woundType: 'L', label: '短弓伤害' }] } }),
        actionRef('pf1e-disarm'),
        actionRef('pf1e-trip'),
      ],
    },
  },

  // ======================== 8 只通用怪物预设模板 ========================
  {
    id: 'pf1e-preset-goblin-warrior',
    name: '地精战士',
    type: 'monster',
    defaultActorLink: false,
    tags: ['怪物', '类人生物', '小型', 'CR 1/3'],
    summary: 'CR 1/3 · HP 6 · AC 16 · 小型 · 30 ft · 短剑/标枪 · 暗视 60 ft',
    badge: { bg: '#3f6212', accent: '#bef264', glyph: '地' },
    system: {
      identity: { race: '地精', className: '战士NPC', cr: '1/3', alignment: '中立邪恶', size: 'small', subtitle: '小型类人生物' },
      attributes: { str: 11, dex: 15, con: 12, int: 10, wis: 9, cha: 6 },
      health: { max: 6 },
      defense: { armorBonus: 2, shieldBonus: 1 },
      combat: { bab: 1, speedFeet: 30, reachFeet: 5, miscInitiative: 4 },
      saves: { baseFort: 2, baseRef: 0, baseWill: 0 },
      skills: [
        { id: 'stealth', name: '潜行', ability: 'dex', ranks: 1, classSkill: true, misc: 4 },
        { id: 'ride', name: '骑术', ability: 'dex', ranks: 1, classSkill: true, misc: 4 },
      ],
      senses: { normalVisionFeet: 120, lowLightVision: false, darkvisionFeet: 60, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '典型炮灰小怪，建议批量作为非链接实例投放。',
      tokenAppearance: { color: '#3f6212', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-dagger', { id: 'goblin-shortsword', name: '短剑', effects: { damage: [{ formula: '1d4', damageType: '穿刺', woundType: 'L', label: '短剑伤害' }] } }),
        actionRef('pf1e-longbow', { id: 'goblin-shortbow', name: '短弓', rangeMeters: 18, effects: { damage: [{ formula: '1d4', damageType: '穿刺', woundType: 'L', label: '短弓伤害' }] } }),
      ],
    },
  },
  {
    id: 'pf1e-preset-skeleton',
    name: '骷髅兵',
    type: 'monster',
    defaultActorLink: false,
    tags: ['怪物', '亡灵', 'CR 1/3', 'DR'],
    summary: 'CR 1/3 · HP 4 · AC 16 · DR 5/钝击 · 免疫寒冷 · 弯刀/爪击',
    badge: { bg: '#475569', accent: '#cbd5e1', glyph: '骷' },
    system: {
      identity: { race: '人类骷髅', className: '亡灵', cr: '1/3', alignment: '中立邪恶', size: 'medium', subtitle: '中型亡灵' },
      attributes: { str: 15, dex: 14, con: 10, int: 0, wis: 10, cha: 10 },
      health: { max: 4 },
      defense: { armorBonus: 2, naturalArmorBonus: 2, dr: '5/钝击', resistances: { cold: 99 } },
      combat: { bab: 0, speedFeet: 30, reachFeet: 5, miscInitiative: 4 },
      saves: { baseFort: 0, baseRef: 0, baseWill: 2 },
      senses: { normalVisionFeet: 120, lowLightVision: false, darkvisionFeet: 60, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '亡灵特性：免疫寒冷与影响心灵效果；DR 5/钝击。',
      tokenAppearance: { color: '#475569', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-longsword', { id: 'skeleton-scimitar', name: '破损弯刀', check: { critThreatMin: 18, critMultiplier: 2 }, effects: { damage: [{ formula: '1d6+2', damageType: '挥砍', woundType: 'L', label: '弯刀伤害' }] } }),
        actionRef('pf1e-unarmed-strike', { id: 'skeleton-claw', name: '爪击', effects: { damage: [{ formula: '1d4+2', damageType: '挥砍/钝击', woundType: 'L', label: '爪击伤害' }] } }),
      ],
    },
  },
  {
    id: 'pf1e-preset-orc-warrior',
    name: '兽人勇士',
    type: 'monster',
    defaultActorLink: false,
    tags: ['怪物', '类人生物', 'CR 1/3', '狂暴'],
    summary: 'CR 1/3 · HP 6 · AC 13 · 弯刃大刀 2d4+4（18–20/×2）· 标枪',
    badge: { bg: '#7f1d1d', accent: '#fca5a5', glyph: '兽' },
    system: {
      identity: { race: '兽人', className: '战士NPC', cr: '1/3', alignment: '混乱邪恶', size: 'medium', subtitle: '中型类人生物' },
      attributes: { str: 17, dex: 11, con: 12, int: 7, wis: 8, cha: 6 },
      health: { max: 6 },
      defense: { armorBonus: 3 },
      combat: { bab: 1, speedFeet: 30, reachFeet: 5 },
      saves: { baseFort: 2, baseRef: 0, baseWill: 0 },
      senses: { normalVisionFeet: 120, lowLightVision: false, darkvisionFeet: 60, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '兽人凶暴：HP 降至 0 以下但未死时仍可奋战 1 轮（需留意光敏减值）。',
      tokenAppearance: { color: '#7f1d1d', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-greatsword', { id: 'orc-falchion', name: '弯刃大刀', check: { critThreatMin: 18, critMultiplier: 2 }, effects: { damage: [{ formula: '2d4+4', damageType: '挥砍', woundType: 'L', label: '弯刃大刀' }] } }),
        actionRef('pf1e-longbow', { id: 'orc-javelin', name: '标枪', rangeMeters: 9, check: { critThreatMin: 20, critMultiplier: 2 }, effects: { damage: [{ formula: '1d6+3', damageType: '穿刺', woundType: 'L', label: '标枪伤害' }] } }),
      ],
    },
  },
  {
    id: 'pf1e-preset-wolf',
    name: '灰狼',
    type: 'monster',
    defaultActorLink: false,
    tags: ['怪物', '动物', 'CR 1', '绊摔'],
    summary: 'CR 1 · HP 13 · AC 14 · 速度 50 ft (15 m) · 咬击附带绊摔',
    badge: { bg: '#57534e', accent: '#e7e5e4', glyph: '狼' },
    system: {
      identity: { race: '灰狼', className: '动物', cr: '1', alignment: '绝对中立', size: 'medium', subtitle: '中型动物' },
      attributes: { str: 13, dex: 15, con: 15, int: 2, wis: 12, cha: 6 },
      health: { max: 13 },
      defense: { naturalArmorBonus: 2 },
      combat: { bab: 1, speedFeet: 50, reachFeet: 5 },
      saves: { baseFort: 3, baseRef: 3, baseWill: 0 },
      skills: [{ id: 'perception', name: '察觉', ability: 'wis', ranks: 2, classSkill: true, misc: 4 }],
      senses: { normalVisionFeet: 120, lowLightVision: true, darkvisionFeet: 0, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '灵敏嗅觉 + 昏暗视觉。咬击命中后可免费发动绊摔战技。',
      tokenAppearance: { color: '#57534e', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-unarmed-strike', {
          id: 'wolf-bite',
          name: '咬击（附带绊摔）',
          description: '1d6+1 伤害，命中后直接挂「倒地」提示（或另行掷绊摔 CMB）。',
          effects: {
            damage: [{ formula: '1d6+1', damageType: '穿刺/挥砍/钝击', woundType: 'L', label: '狼咬伤害' }],
            applyStatuses: [{ statusId: 'pf1e-prone', stacks: 1, trigger: 'onHit', note: '灰狼咬击绊摔' }],
          },
        }),
        actionRef('pf1e-trip', { id: 'wolf-trip', name: '绊摔（CMB）' }),
      ],
    },
  },
  {
    id: 'pf1e-preset-ogre',
    name: '食人魔',
    type: 'monster',
    defaultActorLink: false,
    tags: ['怪物', '类人生物', '大型', 'CR 3'],
    summary: 'CR 3 · 大型体型 (10 ft) · HP 30 · AC 17 · 巨棒 2d8+7',
    badge: { bg: '#713f12', accent: '#fde047', glyph: '魔', large: true },
    system: {
      identity: { race: '食人魔', className: '类人生物', cr: '3', alignment: '混乱邪恶', size: 'large', subtitle: '大型类人生物' },
      attributes: { str: 21, dex: 8, con: 15, int: 6, wis: 10, cha: 7 },
      health: { max: 30 },
      defense: { armorBonus: 4, naturalArmorBonus: 5 },
      combat: { bab: 3, speedFeet: 40, reachFeet: 10 },
      saves: { baseFort: 4, baseRef: 1, baseWill: 1 },
      senses: { normalVisionFeet: 120, lowLightVision: true, darkvisionFeet: 60, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '大型体型（AC/攻击 -1，CMB/CMD +1），占据 10 ft × 10 ft（3 m），触及范围 10 ft。',
      tokenAppearance: { color: '#713f12', diameterMeters: 3 },
      actions: [
        actionRef('pf1e-greatsword', { id: 'ogre-greatclub', name: '巨棒', rangeMeters: 3, check: { critThreatMin: 20, critMultiplier: 2 }, effects: { damage: [{ formula: '2d8+7', damageType: '钝击', woundType: 'L', label: '巨棒重击' }] } }),
        actionRef('pf1e-longbow', { id: 'ogre-javelin', name: '巨型标枪', rangeMeters: 9, check: { critThreatMin: 20, critMultiplier: 2 }, effects: { damage: [{ formula: '1d8+5', damageType: '穿刺', woundType: 'L', label: '巨型标枪' }] } }),
      ],
    },
  },
  {
    id: 'pf1e-preset-fire-elemental',
    name: '中型火元素',
    type: 'monster',
    defaultActorLink: false,
    tags: ['怪物', '异界生物', '火焰', 'CR 3', '点燃'],
    summary: 'CR 3 · HP 30 · AC 17 · 速度 50 ft · 免疫火焰 · 挥击附带点燃',
    badge: { bg: '#c2410c', accent: '#fed7aa', glyph: '火' },
    system: {
      identity: { race: '火元素', className: '异界生物', cr: '3', alignment: '绝对中立', size: 'medium', subtitle: '中型元素' },
      attributes: { str: 12, dex: 17, con: 14, int: 4, wis: 11, cha: 11 },
      health: { max: 30 },
      defense: { naturalArmorBonus: 4, resistances: { fire: 99 } },
      combat: { bab: 4, speedFeet: 50, reachFeet: 5, miscInitiative: 4 },
      saves: { baseFort: 4, baseRef: 4, baseWill: 1 },
      senses: { normalVisionFeet: 120, lowLightVision: false, darkvisionFeet: 60, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '火焰亚种：免疫火焰、受寒冷伤害 +50%；命中目标附带点燃（持续燃烧 1d6/轮）。',
      tokenAppearance: { color: '#c2410c', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-unarmed-strike', {
          id: 'fire-elemental-slam',
          name: '挥击（附带点燃）',
          description: '1d6+1 钝击 + 1d6 火焰伤害，命中后挂「点燃」状态。',
          effects: {
            damage: [
              { formula: '1d6+1', damageType: '钝击', woundType: 'L', label: '挥击' },
              { formula: '1d6', damageType: '火焰', woundType: 'L', label: '烈焰灼烧' },
            ],
            applyStatuses: [{ statusId: 'pf1e-burning', stacks: 1, duration: { unit: 'rounds', value: 3 }, trigger: 'onHit', note: '火元素点燃' }],
          },
        }),
      ],
    },
  },
  {
    id: 'pf1e-preset-gargoyle',
    name: '石像鬼',
    type: 'monster',
    defaultActorLink: false,
    tags: ['怪物', '魔法兽', '飞行', 'DR', 'CR 4'],
    summary: 'CR 4 · HP 42 · AC 16 · DR 10/魔法 · 飞行 60 ft · 双爪/咬击',
    badge: { bg: '#334155', accent: '#94a3b8', glyph: '鬼' },
    system: {
      identity: { race: '石像鬼', className: '类人魔法兽', cr: '4', alignment: '混乱邪恶', size: 'medium', subtitle: '中型魔法兽' },
      attributes: { str: 15, dex: 14, con: 18, int: 6, wis: 11, cha: 7 },
      health: { max: 42 },
      defense: { naturalArmorBonus: 4, dr: '10/魔法' },
      combat: {
        bab: 5,
        speedFeet: 40,
        reachFeet: 5,
        movementCapabilities: { walk: true, swim: true, fly: true, flySpeedFeet: 60 },
      },
      saves: { baseFort: 1, baseRef: 4, baseWill: 4 },
      senses: { normalVisionFeet: 120, lowLightVision: false, darkvisionFeet: 60, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '静止时可伪装成石雕；DR 10/魔法；飞行速度 60 ft（18 m）。',
      tokenAppearance: { color: '#334155', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-unarmed-strike', { id: 'gargoyle-claws', name: '爪击', effects: { damage: [{ formula: '1d6+2', damageType: '挥砍', woundType: 'L', label: '爪击伤害' }] } }),
        actionRef('pf1e-unarmed-strike', { id: 'gargoyle-bite', name: '咬击', effects: { damage: [{ formula: '1d4+2', damageType: '穿刺/挥砍/钝击', woundType: 'L', label: '咬击伤害' }] } }),
        actionRef('pf1e-unarmed-strike', { id: 'gargoyle-gore', name: '抵撞', effects: { damage: [{ formula: '1d4+2', damageType: '穿刺', woundType: 'L', label: '抵撞伤害' }] } }),
      ],
    },
  },
  {
    id: 'pf1e-preset-city-guard',
    name: '城卫兵',
    type: 'monster',
    defaultActorLink: false,
    tags: ['怪物', 'NPC', '守卫', 'CR 1/2'],
    summary: 'CR 1/2 · HP 11 · AC 16 · 链甲衫+小盾 · 长剑/长戟/轻弩',
    badge: { bg: '#0369a1', accent: '#bae6fd', glyph: '卫' },
    system: {
      identity: { race: '人类', className: '城卫兵', cr: '1/2', alignment: '守序中立', size: 'medium', subtitle: '中型类人生物' },
      attributes: { str: 13, dex: 11, con: 12, int: 9, wis: 10, cha: 10 },
      health: { max: 11 },
      defense: { armorBonus: 4, shieldBonus: 2 },
      combat: { bab: 1, speedFeet: 30, reachFeet: 5 },
      saves: { baseFort: 2, baseRef: 0, baseWill: 0 },
      skills: [{ id: 'perception', name: '察觉', ability: 'wis', ranks: 1, classSkill: false, misc: 2 }],
      senses: { normalVisionFeet: 120, lowLightVision: false, darkvisionFeet: 0, blindsenseFeet: 0, blindsightFeet: 0, tremorsenseFeet: 0 },
      notes: '城镇治安标准兵卒模板，可直接批量作为非链接实例拖拽部署。',
      tokenAppearance: { color: '#0369a1', diameterMeters: 1 },
      actions: [
        actionRef('pf1e-longsword'),
        actionRef('pf1e-trip', { id: 'guard-halberd-trip', name: '长戟绊摔（CMB）' }),
        actionRef('pf1e-longbow', { id: 'guard-crossbow', name: '轻弩', rangeMeters: 24, check: { critThreatMin: 19, critMultiplier: 2 }, effects: { damage: [{ formula: '1d8', damageType: '穿刺', woundType: 'L', label: '弩矢伤害' }] } }),
      ],
    },
  },
];

const presetRecords = PF1E_ACTOR_TEMPLATES.map(item => {
  const img = makePf1eBadgeSvg(item.badge);
  return { ...item, img, system: { ...item.system, actions: item.system.actions.map(cloneAction) } };
});

const presetMap = new Map(presetRecords.map(item => [item.id, item]));

export const PF1E_ACTOR_PRESETS = Object.freeze(presetRecords.map(item => Object.freeze({
  id: item.id,
  name: item.name,
  type: item.type,
  actorLinkDefault: item.defaultActorLink,
  tags: Object.freeze([...item.tags]),
  summary: item.summary,
  img: item.img,
})));

export function createPf1eActorFromPreset(presetId, context = {}) {
  const entry = presetMap.get(String(presetId || ''));
  if (!entry) throw new Error(`Unknown PF1e preset: ${presetId}`);
  const base = createDefaultPf1eActor({
    name: context.name || (entry.type === 'pc' ? entry.name.replace(/（\d+级）$/, '') : entry.name),
    img: entry.img,
    color: entry.system.tokenAppearance.color,
    diameterMeters: entry.system.tokenAppearance.diameterMeters,
    size: entry.system.identity.size,
    system: structuredClone(entry.system),
  });
  const source = base.system.spellcasting.sources?.[0];
  const daily = {
    wizard: ['magic-missile', 'shield', 'burning-hands', 'mage-armor', 'web', 'fireball', 'lightning-bolt'],
    cleric: ['cure-light-wounds', 'bless', 'protection-from-evil', 'cure-moderate-wounds', 'hold-person'],
  };
  // The preset's 3/2 regular slots are 2/1 base plus 1/1 for WIS 16.
  // Reserve the two domain slots separately. A GM chooses the actual domain spells.
  if (source?.id === 'cleric') castingOperation(base.system, {
    type:'casting.pool', castingSourceId:source.id, poolId:'class-bonus', name:'领域位',
    spellIds:[], maxByLevel:{ 1:1, 2:1 },
  });
  for (const name of daily[source?.id] || []) {
    castingOperation(base.system, { type: 'casting.prepare', castingSourceId: source.id, spellId: 'pf1e-' + name });
  }
  const id = context.id || `actor-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`;
  return {
    id,
    name: base.name,
    type: entry.type,
    partyId: entry.type === 'pc' ? (context.partyId ?? null) : null,
    img: entry.img,
    prototypeToken: {
      ...base.prototypeToken,
      texture: { src: entry.img },
      diameterMeters: entry.system.tokenAppearance.diameterMeters,
      color: entry.system.tokenAppearance.color,
      showName: true,
    },
    organization: { tags: entry.tags.filter(tag => entry.type !== 'pc' || !/^\d+级$/.test(tag)), archived: false },
    system: base.system,
    effects: [],
    notes: entry.system.notes || '',
  };
}
