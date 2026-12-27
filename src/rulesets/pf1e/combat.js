import * as casting from './spell-cast.js';
import * as rounds from './spell-round.js';
import { planWeapon, rollWeapon } from './weapon-attack.js';
import { learnedWeapon, normalizeModifiers, validateAttackOptions } from './attack-options.js';
import { resolveCritical } from './critical.js';
import { rollEffectDice } from './metamagic.js';
import { poolDeltas, restoreProtection, spendProtection } from './wards.js';
import { maneuverProfile } from './maneuvers.js';
import { activeFeatures } from './gear.js';
import { includedMovement } from './reactions.js';

function adjustCheck(baseCheck, tactical) {
  const normalMin = baseCheck.critThreatMin || 20;
  return tactical?.keen || tactical?.falcon ? { ...baseCheck,
    critThreatMin:Math.min(tactical.falcon ? 19 : normalMin,tactical.keen ? Math.max(2,21-2*(21-normalMin)) : normalMin),
    critMultiplier:tactical.falcon ? Math.max(3,baseCheck.critMultiplier || 2) : baseCheck.critMultiplier,
  } : baseCheck;
}

function prepareSave({ ability, dc, context, targetToken, targetDerived, saveOutcome }) {
  if (context.chainPrimary && context.chainPrimary !== targetToken.id) dc -= 2;
  if (context.focusedTargetId && context.focusedTargetId === targetToken.id) dc += 2;
  const savePenalty = context.savePenalty?.targetId && context.savePenalty.targetId!==targetToken.id
    ? null : context.savePenalty;
  const evasion = ability === 'ref' && saveOutcome === 'half' ? targetDerived?.defense?.evasion || 0 : 0;
  return { dc, savePenalty, evasion, rerollOnSuccess: context.metamagic?.includes('persistent') && '顽强法术' };
}

function damagePlan({ action, effectsCfg, tactical, check, context }) {
  const damageRows = tactical?.weaponDice ? effectsCfg.damage.map((row, i) =>
    i ? row : { ...row, formula: row.formula.replace(/^\d+d\d+/i, tactical.weaponDice) }) : effectsCfg.damage;
  if (tactical?.nonlethal && damageRows.length) damageRows[0] = { ...damageRows[0],woundType:'B' };
  if (tactical?.lethalUnarmed && damageRows.length) {
    damageRows[0] = { ...damageRows[0],woundType:'L',damageType:'钝击' };
  }
  const conditions = context.pairedArrow ? [] : tactical?.replaceSneak
    ? effectsCfg.conditionalEffects.filter(row => row.label !== '偷袭额外伤害')
    : [...effectsCfg.conditionalEffects];
  for (const rider of tactical?.riders || []) {
    if (rider.critOnly && !check.isCrit) continue;
    conditions.push({ label:rider.label,auto:{id:'weapon-effect',label:rider.label},
      extraDamage:[rider],applyStatuses:[],removeStatuses:[] });
  }
  if (!context.pairedArrow && tactical?.vitalDice) conditions.push({ label:'要害打击',auto:{id:'vital-strike',label:'攻击动作'},
    extraDamage:[{...damageRows[0],formula:tactical.vitalDice,label:'要害打击',multiplyOnCrit:false}],
    applyStatuses:[],removeStatuses:[] });
  if (!context.pairedArrow && tactical?.precision && (!tactical.nonlethal || effectsCfg.damage[0]?.woundType==='B' && action.id==='pf1e-unarmed-strike')) conditions.push({ label: '偷袭额外伤害', auto: tactical.precision.trigger,
    extraDamage: [{ formula: tactical.precision.formula, damageType: '精确', label: '偷袭伤害', woundType:damageRows[0]?.woundType, multiplyOnCrit: false }],
    applyStatuses: [], removeStatuses: [] });
  return { damageRows, conditions };
}

function beforeMitigation({ tactical, check, damageSegments, context }) {
  if (tactical?.smite && check.hit && damageSegments.length) {
    const mark = tactical.smite;
    damageSegments[0].smite = mark;
    context.protectionLedger?.set(mark.resolutionId + ':' + mark.effectId, 0);
  }
}

function afterMitigation({ tactical, targetDerived, targetToken, check, damageSegments, context }) {
  if (tactical?.bloodthirsty && targetDerived?.health && check.hit) {
    const key = 'remaining-hp:' + targetToken.id;
    const before = context.protectionLedger?.get(key) ?? (targetDerived.health.current + (targetDerived.health.temp || 0));
    let after = before - damageSegments.reduce((n,s) => n + (s.woundType !== 'B' ? s.amount : 0),0);
    if (!check.isCrit && before >= 0 && after < 0 && damageSegments[0]?.woundType !== 'B') {
      damageSegments[0].amount += 1;
      damageSegments[0].bloodthirsty = true;
      after--;
    }
    context.protectionLedger?.set(key,after);
  }
}

function removals({ actor, resolution, removeOps, healthDelta, appliedHealing, appliedDamage }) {
  const remove = (statusId, enabledOnly = false) => {
    if (actor.effects?.some(fx => fx.definitionId === statusId && (!enabledOnly || fx.enabled !== false)) &&
        !removeOps.some(op => op.statusId === statusId)) removeOps.push({ statusId, trigger: 'always' });
  };
  if (healthDelta?.current) remove('pf1e-stabilized');
  const healing = appliedHealing > 0 && (resolution.quickSpell || resolution.activeCard);
  if (healing) {
    for (const id of ['pf1e-bleed', 'pf1e-bleeding-critical', 'pf1e-ongoing-deadly-finale', 'pf1e-spike-wound']) remove(id);
  }
  if (appliedDamage > 0) remove('pf1e-sleeping', true);
  return healing || removeOps.length > 0;
}

function validateStabilization(actor, healthContext, stabilization) {
  const { health } = healthContext.ruleset.actor.derive(actor, healthContext);
  if (!health.dying || health.current !== stabilization.current) {
    throw Object.assign(new Error('稳定检定后伤势已改变，请取消旧检定'), { code:'stabilization_changed' });
  }
}

function maneuverEffect(outcome) {
  if (outcome.key === 'bull-rush' && outcome.meters) return {
    pushStep: 1.5,
    describe: moved => '冲撞实际推开 ' + moved + ' 米。' + (moved < outcome.meters ? '剩余位移受阻，由 GM 核对。' : ''),
  };
  if (outcome.key === 'disarm' && outcome.drop) return {
    dropLimit: outcome.drop,
    describe: count => count ? '已解除 ' + count + ' 件武器的装备。实物掉落位置由 GM 确认。' : '缴械成功。请 GM 指定掉落的手持物。',
  };
}

export const pf1eCombat = Object.freeze({
  ...casting,
  ...rounds,
  planWeapon, rollWeapon, learnedWeapon, validateAttackOptions, resolveCritical, rollEffectDice,
  adjustCheck, prepareSave, normalizeModifiers, damagePlan, beforeMitigation, afterMitigation,
  maneuver: (key, actor) => maneuverProfile({ id: 'chm-combat-' + key }, actor),
  maneuverEffect,
  poolDeltas, restoreProtection, spendProtection, validateStabilization, removals,
  attackCharges: true,
  actionBudget: Object.freeze({
    stepMeters: 1.5,
    includedMovement,
    movementLimit(effects) {
      if (effects.some(e => e.definitionId === 'pf1e-nauseated')) return 'move';
      return effects.some(e => ['pf1e-slow', 'pf1e-staggered', 'derived-staggered', 'derived-disabled'].includes(e.definitionId))
        ? 'either' : null;
    },
    opportunity({ actor, effects, flatFooted, ruleset }) {
      // Only Combat Reflexes needs a second sheet calculation for live Dexterity.
      const features = activeFeatures(actor.system);
      const combat = features.some(({ rule }) => rule.name === '战斗反射')
        ? ruleset.actor.derive(actor, { effects }).combat : null;
      let warning = '';
      if (flatFooted && !combat?.canReactFlatFooted) warning = '措手不及时不能进行借机攻击';
      else if (effects.some(e => e.definitionId === 'pf1e-grappled')) warning = '受擒时不能进行借机攻击';
      else if (effects.some(e => e.source?.actionId === 'pf1e-power-defense' && e.source.effectChoice === 'total') &&
        !features.some(({ rule }) => rule.name === '白鹤弹腿')) warning = '全防御时不能进行借机攻击';
      return { max: combat?.opportunities ?? 1, warning };
    },
    flatFooted({ actor, effects, beforeFirstTurn, scene, attackerToken }) {
      if (!beforeFirstTurn && !effects.some(e => e.definitionId === 'pf1e-flat-footed')) return false;
      if (activeFeatures(actor?.system).some(({ rule }) => rule.uncanny)) return false;
      return !effects.some(({ source }) =>
        source?.actionId === 'pf1e-power-aid' && source.pool?.cover ||
        source?.actionId === 'pf1e-power-watch' && attackerToken &&
        source.pool?.sceneId === scene.id && source.pool?.against === attackerToken.id);
    },
  }),
  combatantDurationsOnly: true,
  grantedAction: id => id.startsWith('pf1e-power-'),
  castingSnapshot: system => [system.spellcasting, system.runtime.spellSlots],
  restoreMissingDefinitions: true,
  keepStrongest: id => id === 'pf1e-bleed',
  extendDuration: op => op.note === '恶心重击',
});
