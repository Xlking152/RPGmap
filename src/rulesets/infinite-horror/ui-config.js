const ATTR_COM = 'attributes.' + 'com';
const SYS_ATTR_COM = 'system.attributes.' + 'com';

export const INFINITE_HORROR_MODIFIER_TARGET_OPTIONS = [
  ['attributes.int', '智力'],
  ['attributes.wit', '感知'],
  ['attributes.res', '决心'],
  ['attributes.str', '力量'],
  ['attributes.dex', '敏捷'],
  ['attributes.sta', '耐力'],
  ['attributes.pre', '风度'],
  ['attributes.man', '操控'],
  [ATTR_COM, '沉着'],
  ['combat.defense', '防御'],
  ['combat.initiative', '先攻'],
  ['combat.speed', '速度'],
];

export const INFINITE_HORROR_BONUS_TYPE_OPTIONS = [
  ['untyped', '无类型（可叠加）'],
  ['enhancement', '强化'],
  ['equipment', '装备'],
  ['bloodline', '血统'],
  ['penalty', '减值'],
];

export const INFINITE_HORROR_SKILL_PRESETS = [
  { id: 'athletics', name: '运动', ability: 'str' },
  { id: 'brawl', name: '肉搏', ability: 'str' },
  { id: 'firearms', name: '枪械', ability: 'dex' },
  { id: 'stealth', name: '潜行', ability: 'dex' },
  { id: 'weaponry', name: '白刃', ability: 'str' },
  { id: 'investigation', name: '调查', ability: 'int' },
  { id: 'medicine', name: '医学', ability: 'int' },
  { id: 'science', name: '科学', ability: 'int' },
  { id: 'persuasion', name: '说服', ability: 'pre' },
  { id: 'intimidation', name: '威吓', ability: 'pre' },
  { id: 'survival', name: '生存', ability: 'wit' },
];

export const INFINITE_HORROR_ITEM_PRESETS = [
  {
    id: 'preset-ih-medkit',
    name: '主神空间止血喷雾',
    category: 'consumable',
    quantity: 2,
    weight: 0.3,
    equipped: false,
    usable: true,
    charges: null,
    useEffect: '恢复 2 点轻伤或 1 点严重伤害',
    description: '主神兑换的高效战地医疗喷雾。',
    modifiers: [],
  },
  {
    id: 'preset-ih-t-serum',
    name: '高纯度恢复药剂',
    category: 'magic',
    quantity: 1,
    weight: 0.2,
    equipped: false,
    usable: true,
    charges: { current: 3, max: 3 },
    useEffect: '快速稳定伤势并恢复 1 点恶性/严重伤害',
    description: '可分次注射 3 剂的便携强化注射器。',
    modifiers: [],
  },
  {
    id: 'preset-ih-kevlar',
    name: '战术防弹衣',
    category: 'gear',
    quantity: 1,
    weight: 4,
    equipped: true,
    usable: false,
    description: '提供基础物理/枪械防护。',
    modifiers: [{ target: 'combat.defense', value: 1, bonusType: 'equipment', mode: 'add', label: '战术防弹衣' }],
  },
  {
    id: 'preset-ih-flashlight',
    name: '强光战术手电',
    category: 'gear',
    quantity: 1,
    weight: 0.4,
    equipped: false,
    usable: false,
    description: '普通照明装备，无需消耗次数。',
    modifiers: [],
  },
];

export const INFINITE_HORROR_FEAT_PRESETS = [
  {
    id: 'preset-ih-genelock-1',
    name: '第一阶基因锁',
    category: 'feat',
    enabled: false,
    description: '开启时战斗直觉与神经反射大幅提升。',
    modifiers: [{ target: 'combat.initiative', value: 2, bonusType: 'bloodline', mode: 'add', label: '第一阶基因锁' }],
  },
  {
    id: 'preset-ih-quick-draw',
    name: '快速拔枪',
    category: 'feat',
    enabled: true,
    description: '先攻检定获得 +2 加值。',
    modifiers: [{ target: 'combat.initiative', value: 2, bonusType: 'untyped', mode: 'add', label: '快速拔枪' }],
  },
];

export const INFINITE_HORROR_STATUS_CHANGE_LABELS = {
  'system.attributes.int': '智力',
  'system.attributes.wit': '感知',
  'system.attributes.res': '决心',
  'system.attributes.str': '力量',
  'system.attributes.dex': '敏捷',
  'system.attributes.sta': '耐力',
  'system.attributes.pre': '风度',
  'system.attributes.man': '操控',
  [SYS_ATTR_COM]: '沉着',
  'system.combat.defense': '防御',
  'system.combat.initiative': '先攻',
  'system.combat.speed': '速度',
  'system.combat.attack': '攻击',
  'system.combat.damage': '伤害',
  'system.defense.dodge': '闪避',
  'system.defense.armor': '护甲',
  'system.movement.speed': '移动速度',
  'system.vision.range': '视野范围',
};

export const INFINITE_HORROR_UI_CONFIG = {
  sheetStyle: 'rating',
  healthStyle: 'track',
  skillPresetLabel: '快捷添加技能…',
  radar: {
    scaleBase: 5,
    scaleStep: 5,
    showModifier: false,
    axisDefs: null,
  },
  features: {
    saves: false,
    resistances: false,
    spellSlots: false,
    classes: false,
    forms: true,
    currency: false,
    sensesRow: false,
    fullEditGrid: false,
    defaultRollMode: 'pool-d10',
  },
  dice: {
    defaultPresetId: 'crimson-obsidian',
    rollKindColors: {
      pool: { bodyColor: '#2b0d14', edgeColor: '#dc2626', labelColor: '#fde68a' },
      check: { bodyColor: '#1e1b4b', edgeColor: '#818cf8', labelColor: '#e0e7ff' },
      attack: { bodyColor: '#7f1d1d', edgeColor: '#ef4444', labelColor: '#fef2f2' },
      initiative: { bodyColor: '#134e4a', edgeColor: '#2dd4bf', labelColor: '#f0fdfa' },
    },
    damageTypeColors: {
      aggravated: { bodyColor: '#450a0a', edgeColor: '#f43f5e', labelColor: '#ffe4e6' },
      lethal: { bodyColor: '#7c2d12', edgeColor: '#f97316', labelColor: '#ffedd5' },
      bashing: { bodyColor: '#334155', edgeColor: '#94a3b8', labelColor: '#f1f5f9' },
    },
  },
  modifierTargetOptions: INFINITE_HORROR_MODIFIER_TARGET_OPTIONS,
  bonusTypeOptions: INFINITE_HORROR_BONUS_TYPE_OPTIONS,
  resistanceOptions: [],
  skillPresets: INFINITE_HORROR_SKILL_PRESETS,
  itemPresets: INFINITE_HORROR_ITEM_PRESETS,
  featPresets: INFINITE_HORROR_FEAT_PRESETS,
  statusChangeLabels: INFINITE_HORROR_STATUS_CHANGE_LABELS,
};
