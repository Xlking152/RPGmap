import { aggregateTypedBonuses } from '../../status/bonus-stacking.js';
import { resolveHealth } from './health.js';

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
    description: '对抗近战攻击 AC -4，对抗远程攻击 AC +4，近战攻击检定 -4；可触发偷袭。',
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
    id: 'pf1e-stunned',
    name: '晕眩',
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
    id: 'pf1e-haste',
    name: '加速',
    description: '攻击检定 +1（无类型）、反射豁免 +1 闪避、AC +1 闪避。',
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
]);

function finite(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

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

function effectSourcesForTarget(statuses, target) {
  return (Array.isArray(statuses) ? statuses : [])
    .filter(effect => effect && effect.enabled !== false)
    .flatMap(effect => (effect.changes || [])
      .filter(change => change?.target === target)
      .map(change => ({
        sourceId: String(effect.id || effect.definitionId || ''),
        label: String(effect.label || effect.name || effect.definitionId || 'Status'),
        priority: finite(change.priority ?? effect.priority, 0),
        mode: String(change.mode || 'add'),
        value: change.mode === 'add'
          ? finite(change.value) * Math.max(1, Math.floor(finite(effect.stacks, 1)))
          : finite(change.value),
        enabled: true,
        ...(change.bonusType ? { bonusType: change.bonusType } : {}),
      })));
}

export function derivePf1eStatuses(actor, { statuses = [] } = {}) {
  const system = actor?.system;
  if (!system || typeof system !== 'object') return [];
  const baseCon = finite(system.attributes?.con, 10);
  const conAgg = aggregateTypedBonuses(
    effectSourcesForTarget(statuses, 'system.attributes.con'),
    { baseValue: baseCon, enableBonusStacking: true, target: 'system.attributes.con' },
  );
  const conScore = Math.max(1, conAgg.result);

  const baseMax = Math.max(0, finite(system.health?.max, 0));
  const maxOverride = system.runtime?.health?.maxOverride;
  const maxInit = maxOverride === null || maxOverride === undefined
    ? []
    : [{ sourceId: 'runtime:health:max', label: '生命上限覆写', priority: -100, mode: 'set', value: maxOverride, enabled: true }];
  const maxAgg = aggregateTypedBonuses(
    [...maxInit, ...effectSourcesForTarget(statuses, 'system.health.max')],
    { baseValue: baseMax, minimum: 0, enableBonusStacking: true, target: 'system.health.max' },
  );
  const health = resolveHealth(system.runtime?.health, { max: maxAgg.result, conScore });
  const targetId = actor?.id;
  const disabledCaps = { canMove: false, canInteract: false, canActInCombat: false };

  if (health.dead) {
    return [derivedStatus('derived-dead', '死亡', {
      targetId, icon: 'skull', color: '#7f1d1d',
      description: `HP ${health.current} ≤ -体质(${health.conScore})，角色已死亡。`,
      capabilities: disabledCaps,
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
