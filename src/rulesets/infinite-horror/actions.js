import { rollWithRules } from '../../dice/modes.js';
import { normalizeActionDefinition } from '../../actions/model.js';

// Approval only carries a reference. Never silently replace a player's
// custom action with a preset that happens to have the same ID.
export function catalogueActionPlan({source,id,item}) {
  if (source!=='builtin' && source!=='ruleset') return null;
  const action=INFINITE_HORROR_ACTION_PRESETS.find(a=>a.id===id);
  if (!action || item?.id!==id) return null;
  // The bundled examples predate the optional icon tone.
  const normalized=normalizeActionDefinition({...item,iconTone:item.iconTone ?? action.iconTone});
  // The pre-pool bundle serialized null as 2, even on attack/save/none.
  if (['attack','save','none'].includes(normalized.check.kind) && normalized.check.threshold === 2 &&
      action.check.threshold == null && !normalized.check.diceMode) normalized.check.threshold = null;
  if (JSON.stringify(normalized)!==JSON.stringify(normalizeActionDefinition(action))) return null;
  return {operation:{type:'action.register',actionId:id},note:'添加到角色动作栏，本次不发动招式，也不消耗精力。'};
}

/**
 * 无限跑团基础动作范例预设，供回归验证与动作管线演示使用。
 */
export const INFINITE_HORROR_ACTION_PRESETS = Object.freeze([
  Object.freeze(normalizeActionDefinition({
    id: 'ih-basic-strike',
    name: '近战突袭',
    description: '基础近战攻击范例，支持重击威胁与 B/L/A 伤势槽结算。',
    category: 'attack',
    icon: 'sem:combat.melee.slash',
    iconTone: 'martial',
    rangeMeters: 1.5,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 1.5, includeSelf: false, includeAllies: false },
    check: {
      kind: 'attack',
      attackType: 'melee',
      bonusFormula: '5',
      critThreatMin: 19,
      critMultiplier: 2,
      confirmCrit: true,
    },
    effects: {
      damage: [{ formula: '1d8+2', damageType: '挥砍', woundType: 'L', label: '武器伤害' }],
    },
  })),
  Object.freeze(normalizeActionDefinition({
    id: 'ih-explosive-burst',
    name: '爆燃冲击',
    description: '半径 6 m（20 ft）的范例范围攻击，附带燃烧状态与地形破坏联动。',
    category: 'spell',
    icon: 'sem:spell.fire.ball',
    iconTone: 'fire',
    rangeMeters: 18,
    cost: { type: 'action', resourceId: 'stamina', amount: 2, label: '2 精力' },
    targeting: { mode: 'circle', sizeMeters: 6, includeSelf: false, includeAllies: true },
    check: {
      kind: 'save',
      saveAbility: 'ref',
      dc: 14,
      saveOutcome: 'half',
    },
    effects: {
      damage: [{ formula: '2d6', damageType: '火焰', woundType: 'L', label: '爆燃伤害' }],
      conditionalEffects: [{
        label: '引燃增伤',
        whenTargetHasStatus: ['status-burning', '燃烧'],
        extraDamage: [{ formula: '1d6', damageType: '火焰', woundType: 'A', label: '烈焰引燃' }],
      }],
      applyStatuses: [{
        statusId: 'status-burning',
        stacks: 1,
        duration: { unit: 'turns', value: 3 },
        trigger: 'onSaveFail',
      }],
    },
    terrain: {
      enabled: true,
      damageValue: 10,
      affectsDoors: true,
      affectsWalls: false,
      affectsDestructible: true,
      craterEnabled: true,
    },
  })),
  Object.freeze(normalizeActionDefinition({
    id: 'ih-first-aid',
    name: '战地包扎',
    description: '基础恢复动作范例，用于回归验证治疗管线与移除流血状态。',
    category: 'ability',
    icon: 'sem:item.medical.*',
    iconTone: 'holy',
    rangeMeters: 1.5,
    cost: { type: 'action', label: '标准动作' },
    targeting: { mode: 'single', sizeMeters: 1.5, includeSelf: true, includeAllies: true },
    check: { kind: 'none' },
    effects: {
      healing: { formula: '1d4+1', woundType: 'L', label: '应急治疗' },
      removeStatuses: [{ statusId: 'status-bleeding', trigger: 'always' }],
    },
  })),
]);

export function resolveInfiniteHorrorActionModifier(request = {}) {
  const { kind, bonusFormula } = request;
  if (bonusFormula !== undefined && bonusFormula !== null && bonusFormula !== '' && /^[+-]?\d+$/.test(String(bonusFormula).trim())) {
    return Number(bonusFormula);
  }
  if (kind === 'save') {
    const ability = request.saveAbility;
    const saves = request.targetActor?.system?.checks?.saves || [];
    const aliases = {
      fort: ['强韧', 'fort', 'fortitude'],
      ref: ['反射', 'ref', 'reflex'],
      will: ['意志', 'will'],
    }[ability] || [];
    const matched = Array.isArray(saves)
      ? saves.find(entry => aliases.some(alias => String(entry?.name || '').toLowerCase().includes(alias)))
      : null;
    if (matched && Number.isFinite(Number(matched.totalBonus ?? matched.bonus))) {
      return Number(matched.totalBonus ?? matched.bonus);
    }
  }
  return null;
}

export function evaluateInfiniteHorrorActionCheck(request = {}) {
  if (request.kind !== 'ruleset_check') return null;
  const expr = request.action?.check?.expression || request.action?.check?.bonusFormula || '4d10';
  if (request.context?.previewAttack) return { kind: 'ruleset_check', expression: expr };
  const rolled = rollWithRules(expr, {
    ruleset: request.ruleset,
    mode: request.action?.check?.diceMode || 'infinite-horror',
    target: request.action?.check?.target ?? null,
    threshold: request.action?.check?.threshold ?? 7,
    rng: request.rng,
  });
  const outcome = rolled.evaluation?.outcome;
  const hit = outcome === 'success_pool' || outcome === null || outcome === undefined
    ? true
    : outcome === 'success' || outcome === 'critical_success';
  return {
    kind: 'ruleset_check',
    hit,
    isCrit: false,
    critThreat: false,
    critConfirmed: false,
    critMultiplier: 1,
    saveSucceeded: false,
    damageMultiplier: hit ? 1 : 0,
    total: rolled.evaluation?.displayValue ?? rolled.total,
    targetValue: request.action?.check?.target ?? null,
    outcome: outcome || (hit ? 'hit' : 'miss'),
    label: rolled.evaluation?.label || (hit ? '检定通过' : '检定失败'),
    roll: rolled,
    confirmRoll: null,
    dc: null,
  };
}
