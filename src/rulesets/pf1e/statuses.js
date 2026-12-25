import { affectsVitals, injuryDefinitions } from './ability-harm.js';
import { derivePf1eHealth } from './actor.js';

function statusDef(def) {
  return Object.freeze({
    ...def,
    label: def.label || def.name,
    scopes: Object.freeze(def.scopes || ['actor']),
    maxStacks: def.maxStacks ?? 1,
    changes: Object.freeze((def.changes || []).map(change => Object.freeze({ ...change }))),
    capabilities: Object.freeze({ ...(def.capabilities || {}) }),
    ...(def.defaultDuration ? { defaultDuration: Object.freeze({ ...def.defaultDuration }) } : {}),
    builtIn: true,
  });
}

export const PF1E_STATUS_DEFINITIONS = Object.freeze([

  statusDef({
    id: 'pf1e-grappled', name: '受擒', icon: 'lock', category: 'debuff', color: '#92400e',
    description: '敏捷 -4，攻击和非擒抱战技 -2。维持与脱离由 GM 检定。',
    changes: [
      { target: 'system.attributes.dex', mode:'add', value:-4, bonusType:'penalty' },
      { target: 'system.combat.attack', mode:'add', value:-2, bonusType:'penalty' },
    ],
    capabilities: { canMove:false },
  }),
  statusDef({
    id: 'pf1e-flat-footed',
    name: '措手不及',
    description: '失去敏捷加值对 AC 的贡献（负敏捷修正仍生效），并可触发游荡者偷袭。',
    icon: 'shield-alert',
    color: '#b45309',
    category: 'debuff',
    scopes: ['actor'],
    changes: [
      { target: 'system.defense.loseDexToAc', mode: 'set', value: 1 },
    ],
  }),
  statusDef({
    id: 'pf1e-prone',
    name: '倒地',
    description: '对抗近战攻击 AC -4，对抗远程攻击 AC +4，近战攻击检定 -4。倒地本身不会触发偷袭。',
    icon: 'footprints',
    color: '#9a3412',
    category: 'debuff',
    scopes: ['actor'],
    changes: [
      { target: 'system.defense.meleeAc', mode: 'add', value: -4, bonusType: 'penalty' },
      { target: 'system.defense.rangedAc', mode: 'add', value: 4, bonusType: 'circumstance' },
      { target: 'system.combat.meleeAttack', mode: 'add', value: -4, bonusType: 'penalty' },
    ],
  }),
  ...['frightened','panicked'].map((key, index) => statusDef({
    id: 'pf1e-' + key, name: index ? '恐慌' : '惊惧', category: 'debuff', icon: 'triangle-alert', color: '#92400e',
    description: '命中、豁免和技能 −2。逃离和物品掉落按现场情况处理。',
    changes: ['combat.attack','saves.all','checks.skills'].map(target => ({
      target: 'system.' + target, mode: 'add', value: -2, bonusType: 'penalty',
    })),
  })),
  statusDef({
    id: 'pf1e-remove-fear', name: '移除恐惧', category: 'buff', icon: 'shield', color: '#0f766e',
    description: '在持续时间内压制恐惧的数值减值，对抗恐惧的豁免 +4 士气加值。',
    changes: [{ target: 'system.saves.all', mode: 'add', value: 4, bonusType: 'morale', when: 'fear' }],
  }),
  statusDef({
    id: 'pf1e-shaken',
    name: '战栗',
    description: '所有攻击检定、豁免检定与技能检定承受 -2 减值。',
    icon: 'triangle-alert',
    color: '#a16207',
    category: 'debuff',
    scopes: ['actor'],
    changes: [
      { target: 'system.combat.attack', mode: 'add', value: -2, bonusType: 'penalty' },
      { target: 'system.saves.fort', mode: 'add', value: -2, bonusType: 'penalty' },
      { target: 'system.saves.ref', mode: 'add', value: -2, bonusType: 'penalty' },
      { target: 'system.saves.will', mode: 'add', value: -2, bonusType: 'penalty' },
      { target: 'system.checks.skills', mode: 'add', value: -2, bonusType: 'penalty' },
    ],
  }),
  statusDef({
    id: 'pf1e-blinded',
    name: '目盲',
    description: 'AC -2 并失去敏捷加值对 AC 的贡献，精确视觉降为模糊视觉。',
    icon: 'eye-off',
    color: '#475569',
    category: 'debuff',
    scopes: ['actor'],
    changes: [
      { target: 'system.defense.ac', mode: 'add', value: -2, bonusType: 'penalty' },
      { target: 'system.defense.loseDexToAc', mode: 'set', value: 1 },
    ],
    capabilities: { visionPrecision: 'vague' },
  }),
  statusDef({
    id: 'pf1e-entangled',
    name: '纠缠',
    description: '攻击检定 -2，敏捷 -4（移动速度减半请由主持人结合地形裁定）。',
    icon: 'anchor',
    color: '#3f6212',
    category: 'debuff',
    scopes: ['actor'],
    changes: [
      { target: 'system.combat.attack', mode: 'add', value: -2, bonusType: 'penalty' },
      { target: 'system.attributes.dex', mode: 'add', value: -4, bonusType: 'penalty' },
    ],
  }),
  statusDef({
    id: 'pf1e-fatigued',
    name: '疲乏',
    description: '无法冲锋或奔跑，力量与敏捷承受 -2 减值。',
    icon: 'activity',
    color: '#78716c',
    category: 'debuff',
    scopes: ['actor'],
    changes: [
      { target: 'system.attributes.str', mode: 'add', value: -2, bonusType: 'penalty' },
      { target: 'system.attributes.dex', mode: 'add', value: -2, bonusType: 'penalty' },
    ],
  }),
  statusDef({
    id: 'pf1e-exhausted',
    name: '力竭',
    description: '速度减半，力量与敏捷承受 -6 减值。',
    icon: 'circle-alert',
    color: '#57534e',
    category: 'debuff',
    scopes: ['actor'],
    changes: [
      { target: 'system.attributes.str', mode: 'add', value: -6, bonusType: 'penalty' },
      { target: 'system.attributes.dex', mode: 'add', value: -6, bonusType: 'penalty' },
    ],
  }),
  statusDef({
    id: 'pf1e-deafened', name: '耳聋', icon: 'waves', category: 'debuff', color: '#92400e',
    description: '先攻 −4。听觉、言语成分与交流限制请核对。',
    changes: [{ target: 'system.combat.initiative', mode: 'add', value: -4, bonusType: 'penalty' }],
  }),
  statusDef({
    id: 'pf1e-dazzled', name: '目眩', icon: 'eye-off', category: 'debuff', color: '#92400e',
    description: '命中 −1。视觉相关察觉检定 −1。',
    changes: [{ target: 'system.combat.attack', mode: 'add', value: -1, bonusType: 'penalty' }],
  }),
  statusDef({
    id:'pf1e-bleed',name:'出血',icon:'droplet',category:'debuff',color:'#991b1b',maxStacks:99,
    description:'每轮受到等于层数的伤害。重复施加取最高，魔法治疗后解除。'
  }),
  statusDef({
    id: 'pf1e-bleeding-critical', name:'重击出血', icon:'droplet', category:'debuff', color:'#991b1b', maxStacks:50,
    description:'每层每战斗轮 2d6 出血。获得魔法治疗后解除，医疗检定成功后可由 GM 移除。',
  }),
  statusDef({
    id:'pf1e-rider-ready',name:'骑乘战斗 · 已准备',icon:'shield',category:'buff',color:'#0f766e',
    description:'本轮已同意为指定坐骑尝试一次骑术反应。离开坐骑或本状态解除后反应失效。',
  }),
  statusDef({
    id:'pf1e-bash', name:'盾击 · 失去盾牌防御', icon:'shield-alert', category:'debuff', color:'#92400e',
    description:'盾牌猛击后到下个回合，失去持盾的防御加值。',
  }),
  statusDef({
    id:'pf1e-wrath', name:'怒战狂', icon:'swords', category:'buff', color:'#9f1239',
    changes:[{target:'system.combat.attack',mode:'add',value:1,bonusType:'trait'}],
  }),
  statusDef({
    id:'pf1e-cleave', name:'顺势斩 · 破绽', icon:'shield-alert', category:'debuff', color:'#92400e',
    description:'使出顺势斩后，AC −2 至下轮。',
    changes:[{target:'system.defense.ac',value:-2,bonusType:'penalty',mode:'add'}],
  }),
  statusDef({
    id:'pf1e-spike-wound',name:'尖刺足伤',category:'debuff',icon:'footprints',color:'#92400e',
    description:'移速减半。治疗生命值或成功急救后解除。'
  }),
  statusDef({
    id:'pf1e-trapped',name:'陷入地面',category:'debuff',icon:'triangle-alert',color:'#92400e',
    description:'落入裂缝、泥沼或流沙。脱困和掩埋请由 GM 核对。',capabilities:{canMove:false},
  }),
  statusDef({
    id:'pf1e-illuminated',name:'轮廓光',category:'debuff',icon:'sparkles',color:'#ca8a04',
    description:'显示轮廓。'
  }),
  statusDef({
    id:'pf1e-stumble',name:'失衡',category:'debuff',icon:'footprints',color:'#92400e',
    description:'各种检定和投骰 −1。',
    changes:['combat.attack','combat.cmd','combat.initiative','combat.damage','saves.all','checks.skills']
      .map(key=>({target:'system.'+key,mode:'add',bonusType:'penalty',value:-1})),
  }),
  statusDef({
    id:'pf1e-orb',name:'水牢束缚',category:'debuff',icon:'waves',color:'#2563eb',
    description:'如同纠缠。下次续用时重新反射逃脱。',capabilities:{canMove:false},
    changes:['attributes.dex','combat.attack'].map(key=>({target:'system.'+key,mode:'add',bonusType:'penalty',
      value:key==='attributes.dex'?-4:-2})),
  }),
  statusDef({
    id:'pf1e-whisper',name:'神圣低语',category:'buff',icon:'sparkles',color:'#ca8a04',
    changes:['combat.attack','combat.damage'].map(key=>({target:'system.'+key,mode:'add',bonusType:'sacred',value:2})),
  }),
  statusDef({
    id:'pf1e-whirled',name:'卷入旋风',category:'debuff',icon:'activity',color:'#64748b',
    description:'每轮续用时受到伤害，甩出后解除。',capabilities:{canMove:false},
  }),
  statusDef({
    id: 'pf1e-lame', name:'跛行', icon:'footprints', category:'debuff', color:'#92400e',
    description:'地面移动速度减半。',
  }),
  statusDef({
    id: 'pf1e-sickened', name: '恶心', icon: 'circle-alert', category: 'debuff', color: '#92400e',
    description: '命中、武器伤害、豁免、技能与属性检定 −2。',
    changes: ['combat.attack','combat.weaponDamage','saves.all','checks.skills'].map(target =>
      ({ target: 'system.' + target, mode: 'add', value: -2, bonusType: 'penalty' })),
  }),
  statusDef({
    id: 'pf1e-nauseated', name: '反胃', icon: 'circle-alert', category: 'debuff', color: '#92400e',
    description: '每轮只能进行一次移动动作，不可攻击或施法。',
    capabilities: { canActInCombat: false },
  }),
  statusDef({
    id: 'pf1e-dazed', name: '晕眩', icon: 'ban', category: 'debuff', color: '#92400e',
    description: '无法行动。保留正常 AC。',
    capabilities: { canMove: false, canInteract: false, canActInCombat: false },
  }),
  statusDef({
    id: 'pf1e-staggered', name: '恍惚', icon: 'footprints', category: 'debuff', color: '#b45309',
    description: '每轮只能选择一个标准动作或一个移动动作。不能进行全回合攻击。',
  }),
  statusDef({
    id: 'pf1e-stunned',
    name: '震慑',
    description: '无法行动、AC -2 并失去敏捷加值对 AC 的贡献。',
    icon: 'ban',
    color: '#991b1b',
    category: 'debuff',
    scopes: ['actor'],
    changes: [
      { target: 'system.defense.ac', mode: 'add', value: -2, bonusType: 'penalty' },
      { target: 'system.defense.loseDexToAc', mode: 'set', value: 1 },
    ],
    capabilities: { canMove: false, canInteract: false, canActInCombat: false },
    defaultDuration: { unit: 'rounds', value: 1 },
  }),
  statusDef({
    id:'pf1e-confused', name:'困惑', icon:'circle-alert', category:'debuff', color:'#6b21a8',
    description:'根据每回合的困惑行为检定决定行动。请由 GM 处理被攻击后的行为及可用目标。',
  }),
  ...[['slain','即死','skull'],['petrified','石化','lock'],['banished','移至异界','ghost']].map(([id,name,icon]) => statusDef({
    id:'pf1e-' + id, name, icon, color:'#7f1d1d', category:'debuff',
    description:'当前场景中无法行动。请在复活、解除石化或返回后撤销相应状态。',
    capabilities:{ canMove:false, canInteract:false, canActInCombat:false },
  })),
  ...[['sleeping','睡眠'],['unconscious','昏迷']].map(([id,name]) => statusDef({
    id:'pf1e-' + id, name, icon:'moon', color:'#475569', category:'debuff',
    description:'无法移动与行动，失去敏捷 AC。请按无助目标处理近战和致命一击。',
    changes:[{target:'system.defense.loseDexToAc',mode:'set',value:1}],
    capabilities:{ canMove:false, canInteract:false, canActInCombat:false },
  })),
  statusDef({
    id: 'pf1e-paralyzed',
    name: '麻痹',
    description: '无法移动与行动，失去敏捷 AC，有效力量与敏捷视为 0（修正 -5）。',
    icon: 'lock',
    color: '#7f1d1d',
    category: 'debuff',
    scopes: ['actor'],
    changes: [
      { target: 'system.defense.loseDexToAc', mode: 'set', value: 1 },
      { target: 'system.attributes.str', mode: 'set', value: 0 },
      { target: 'system.attributes.dex', mode: 'set', value: 0 },
    ],
    capabilities: { canMove: false, canInteract: false, canActInCombat: false },
    defaultDuration: { unit: 'rounds', value: 3 },
  }),
  statusDef({
    id: 'pf1e-burning',
    name: '点燃',
    description: '身上起火，每回合开始通常承受 1d6 火焰伤害（需反射豁免扑灭）。',
    icon: 'flame',
    color: '#ea580c',
    category: 'debuff',
    scopes: ['actor', 'token'],
    maxStacks: 99,
    defaultDuration: { unit: 'rounds', value: 3 },
  }),
  statusDef({
    id: 'pf1e-invisible',
    name: '隐形',
    description: '仅 GM、控制者、队友或获授权玩家可见该 Token。',
    icon: 'eye-off',
    color: '#0f766e',
    category: 'buff',
    scopes: ['actor', 'token'],
    capabilities: { visibility: 'invisible' },
  }),
  statusDef({
    id: 'pf1e-bless',
    name: '祝福',
    description: '攻击检定 +1 士气加值（对抗恐惧豁免 +1 士气）。',
    icon: 'sparkles',
    color: '#ca8a04',
    category: 'buff',
    scopes: ['actor'],
    changes: [
      { target: 'system.combat.attack', mode: 'add', value: 1, bonusType: 'morale' },
    ],
    defaultDuration: { unit: 'rounds', value: 10 },
  }),
  statusDef({
    id: 'pf1e-bane', name: '绝望', icon: 'ban', category: 'debuff', color: '#9a3412',
    description: '攻击检定和对抗恐惧的豁免 −1。',
    changes: [
      { target: 'system.combat.attack', mode: 'add', value: -1, bonusType: 'penalty' },
      { target: 'system.saves.all', mode: 'add', value: -1, bonusType: 'penalty', when: 'fear' },
    ],
  }),
  ...[1, -1].map(value => statusDef({
    id: value > 0 ? 'pf1e-prayer' : 'pf1e-prayer-foe', name: '祈祷 · ' + (value > 0 ? '友方' : '敌方'),
    icon: 'sparkles', category: value > 0 ? 'buff' : 'debuff', color: value > 0 ? '#ca8a04' : '#9a3412',
    description: '攻击检定、武器伤害、全豁免和技能检定' + (value > 0 ? ' +1 幸运加值' : ' −1 减值'),
    changes: ['combat.attack', 'combat.weaponDamage', 'saves.all', 'checks.skills'].map(path => ({
      target: 'system.' + path, mode: 'add', value, bonusType: value > 0 ? 'luck' : 'penalty',
    })),
  })),
  statusDef({
    id: 'pf1e-slow', name: '缓慢', icon: 'footprints', category: 'debuff', color: '#64748b',
    description: '攻击、AC、反射 −1，移速减半并向下取整到 5 尺。每轮仅能移动或执行一个标准动作。',
    changes: ['combat.attack', 'defense.ac', 'saves.ref'].map(path => ({
      target: 'system.' + path, mode: 'add', value: -1, bonusType: 'penalty',
    })),
  }),
  statusDef({
    id: 'pf1e-haste',
    name: '加速',
    description: '攻击 +1，AC 和反射 +1 闪避。速度增强 30 尺，最多翻倍。全回合攻击以最高加值多攻击一次。',
    icon: 'sparkles',
    color: '#0284c7',
    category: 'buff',
    scopes: ['actor'],
    changes: [
      { target: 'system.combat.attack', mode: 'add', value: 1, bonusType: 'untyped' },
      { target: 'system.saves.ref', mode: 'add', value: 1, bonusType: 'dodge' },
      { target: 'system.defense.ac', mode: 'add', value: 1, bonusType: 'dodge' },
    ],
    defaultDuration: { unit: 'rounds', value: 5 },
  }),
  statusDef({
    id: 'pf1e-mage-armor',
    name: '法师护甲',
    description: '提供 +4 护甲 AC 加值（与普通护甲取较高值，不叠加）。',
    icon: 'shield',
    color: '#2563eb',
    category: 'buff',
    scopes: ['actor'],
    changes: [
      { target: 'system.defense.ac', mode: 'add', value: 4, bonusType: 'armor' },
    ],
  }),
  statusDef({
    id: 'pf1e-shield',
    name: '护盾术',
    description: '提供 +4 盾牌 AC 加值（可与护甲/闪避叠加，并免疫魔法飞弹）。',
    icon: 'shield',
    color: '#4f46e5',
    category: 'buff',
    scopes: ['actor'],
    changes: [
      { target: 'system.defense.ac', mode: 'add', value: 4, bonusType: 'shield' },
    ],
    defaultDuration: { unit: 'rounds', value: 10 },
  }),
  statusDef({
    id: 'pf1e-barkskin',
    name: '树肤术',
    description: '提供 +2 天生护甲 AC 加值（同类天生护甲取高值）。',
    icon: 'shield',
    color: '#15803d',
    category: 'buff',
    scopes: ['actor'],
    changes: [
      { target: 'system.defense.ac', mode: 'add', value: 2, bonusType: 'naturalArmor' },
    ],
    defaultDuration: { unit: 'rounds', value: 10 },
  }),
  statusDef({
    id: 'pf1e-protection-from-evil',
    name: '防护邪恶',
    description: '提供 +2 偏斜 AC 加值与三项豁免 +2 抗力加值。',
    icon: 'shield',
    color: '#0891b2',
    category: 'buff',
    scopes: ['actor'],
    changes: [
      { target: 'system.defense.ac', mode: 'add', value: 2, bonusType: 'deflection' },
      { target: 'system.saves.fort', mode: 'add', value: 2, bonusType: 'resistance' },
      { target: 'system.saves.ref', mode: 'add', value: 2, bonusType: 'resistance' },
      { target: 'system.saves.will', mode: 'add', value: 2, bonusType: 'resistance' },
    ],
    defaultDuration: { unit: 'rounds', value: 10 },
  }),
  ...injuryDefinitions().map(statusDef),
  ...['fire','acid'].map(key=>statusDef({
    id:'pf1e-burn-'+key,name:'燃烧法术 · '+(key==='fire' ? '火焰' : '强酸'),category:'debuff',
    icon:key==='fire' ? 'flame' : 'droplet',color:'#b45309',description:'下个战斗轮开始追加同类伤害。',
  })),
  statusDef({
    id:'pf1e-stabilized',name:'伤势稳定',icon:'heart-pulse',category:'buff',color:'#02845b',
    description:'负生命时不再失去生命。生命变化后重新判定。',
  }),
]);

function derivedStatus(definitionId, label, options = {}) {
  return {
    id: `${definitionId}:derived`,
    definitionId,
    name: label,
    label,
    description: options.description || '',
    icon: options.icon || 'circle-alert',
    color: options.color || '#64748b',
    category: 'derived',
    scope: 'derived',
    targetId: options.targetId == null ? null : String(options.targetId),
    stacks: 1,
    maxStacks: 1,
    enabled: true,
    derived: true,
    readOnly: true,
    readonly: true,
    capabilities: { ...(options.capabilities || {}) },
    changes: [],
    builtIn: true,
  };
}

export function derivePf1eStatuses(actor, { statuses = [] } = {}) {
  const system = actor?.system;
  if (!system || typeof system !== 'object') return [];
  const raw = system.runtime?.health;
  // A healthy character without HP/Constitution effects cannot acquire a
  // wound condition. Avoid a second actor normalization on that common path.
  if (raw && raw.current > (raw.nonlethal || 0) && (raw.maxOverride ?? system.health?.max) >= raw.current &&
      !statuses.some(fx => fx.enabled !== false && affectsVitals(fx))) return [];
  const health = derivePf1eHealth(actor, statuses);
  const targetId = actor?.id;
  const disabledCaps = { canMove: false, canInteract: false, canActInCombat: false };

  if (health.dead) {
    return [derivedStatus('derived-dead', '死亡', {
      targetId, icon: 'skull', color: '#7f1d1d',
      description: health.injury || (health.slain ? '受到即死效果。' : `HP ${health.current} ≤ -${health.thresholdAbility === 'wis' ? '感知' : '体质'}(${health.conScore})，角色已死亡。`),
      capabilities: disabledCaps,
    })];
  }
  if (health.injury && health.unconscious) {
    return [derivedStatus('derived-unconscious',health.statusLabel,{
      targetId,icon:'moon',color:'#475569',description:health.injury+'，昏迷倒地。',capabilities:disabledCaps,
    })];
  }
  if (health.stable) {
    const rest = health.firearmsOnly ? '仅能进行火器相关行动。' : health.disabled ? '受限行动，剧烈行动后请扣 1 HP。' : '保持昏迷。';
    return [derivedStatus(health.disabled ? 'derived-disabled' : 'derived-unconscious', health.statusLabel, {
      targetId,icon:health.disabled ? 'circle-alert' : 'moon',color:'#475569',
      description:`HP ${health.current}，伤势稳定。${rest}`, ...(!health.disabled && {capabilities:disabledCaps}),
    })];
  }
  if (health.dying) {
    return [derivedStatus('derived-dying', '濒死（昏迷 / 倒地）', {
      targetId, icon: 'moon', color: '#991b1b',
      description: `HP ${health.current}，处于濒死状态，自动提示昏迷与倒地。`,
      capabilities: disabledCaps,
    })];
  }
  if (health.unconscious) {
    return [derivedStatus('derived-unconscious', '昏迷 / 倒地', {
      targetId, icon: 'moon', color: '#475569',
      description: `非致命伤害（${health.nonlethal}）超过当前 HP（${health.current}），角色昏迷倒地。`,
      capabilities: disabledCaps,
    })];
  }
  if (health.disabled) {
    return [derivedStatus('derived-disabled', '瘫痪边缘（0 HP）', {
      targetId, icon: 'circle-alert', color: '#b45309',
      description: 'HP 为 0，每轮仅能执行一个移动或标准动作（剧烈动作将转入濒死）。',
    })];
  }
  if (health.staggered) {
    return [derivedStatus('derived-staggered', '恍惚', {
      targetId, icon: 'triangle-alert', color: '#a16207',
      description: `非致命伤害（${health.nonlethal}）等于当前 HP（${health.current}），处于恍惚状态。`,
    })];
  }
  return [];
}
