import { turnUsage } from './model.js';
import { feetToMeters } from '../measurement/units.js';
import { movementTurnKey, normalizeMovementBudget, sameMovementRound } from '../movement/model.js';
import { resolveStatuses } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { resolveSceneAmbientMode } from '../vision/lighting-model.js';

const labels = new Map([
  ['standard', '标准动作'], ['move', '移动动作'], ['full', '整轮动作'],
  ['swift', '迅捷动作'], ['reaction', '直觉动作'], ['opportunity', '借机攻击'],
]);
const eps = 1e-9;
const combatOf = state => state?.preferences?.combatSystem?.combat;
const memberOf = (combat, id) => combat?.state === 'active' && combat.combatants?.find(c => c.tokenId === id);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

export function movementSpeedMeters(actor, movement) {
  const sheet = actor?.system;
  const feet = movement.speedFeet ?? sheet?.combat?.speedFeet ?? sheet?.combat?.speed;
  const meters = movement.speedMeters ?? sheet?.movement?.speedMeters ?? sheet?.combat?.speedMeters ??
    (feet != null && Number.isFinite(Number(feet)) ? feetToMeters(Number(feet)) : null);
  return meters != null && Number.isFinite(Number(meters)) ? Math.max(0, Number(meters)) : null;
}

// Movement is accounted for by the existing authoritative movement receipt.
// Never charge it a second time in actionUsage. Undo restores the receipt and
// thereby releases exactly the actions that were paying for that distance.
export function movementAllowance(state, { token, scene, ruleset, speedMeters, walking = true, canMove = true, effects = [] }) {
  const policy = ruleset?.combat?.actionBudget;
  const combat = combatOf(state);
  const member = policy && memberOf(combat, token.id);
  const binding = state?.preferences?.worldV2?.ruleset;
  if (!member || binding && binding.id !== ruleset.id) return null;
  const usage = turnUsage(member.actionUsage, combat.round);
  const previous = token.movement?.turnKey;
  const sameRound = sameMovementRound(previous, combat);
  const turnKey = sameRound ? previous : movementTurnKey(combat);
  const spentMeters = sameRound ? Math.max(0, Number(token.movement.spentMeters) || 0) : 0;
  const traveledMeters = sameRound && Number.isFinite(token.movement.traveledMeters)
    ? Math.max(0, token.movement.traveledMeters) : 0;
  // A change of speed affects only the unspent fraction of each movement
  // action. Older receipts carry only distance, so use the best known speed.
  const recorded = token.movement?.speedUnits;
  const speedUnits = !spentMeters ? 0 : Number.isFinite(recorded) && recorded > 0
    ? recorded : speedMeters > 0 ? spentMeters / speedMeters : 2;
  const grant = usage.standard && usage.move &&
    policy.includedMovement?.({ effects, scene, token, combat, spentMeters, traveledMeters, usage });
  const included = grant?.speeds === 1 || grant?.speeds === 2 ? grant : null;
  const step = policy.stepMeters;
  const stepped = !included && spentMeters > eps && token.movement?.fiveFootStep === true && spentMeters <= step + eps;
  const fiveFootStep = !included && canMove && walking && !spentMeters && speedMeters > step &&
    resolveSceneAmbientMode(scene) !== 'dark';
  const restriction = policy.movementLimit?.(effects);
  const singleAction = !!restriction;
  const moveOnly = restriction === 'move';
  let move = Number(!usage.move && !(singleAction && usage.standard));
  let standard = Number(!moveOnly && !usage.standard && !(singleAction && usage.move));
  const slots = included?.speeds ?? (singleAction ? Math.max(move, standard) : move + standard);
  const limit = normalizeMovementBudget(scene.settings?.movementBudgetMetersPerTurn);
  const max = !canMove ? 0 : !slots && fiveFootStep ? step :
    spentMeters + Math.max(0, slots * speedMeters - speedUnits * speedMeters);
  const budgetMeters = Math.min(max, limit ?? Infinity);
  if (spentMeters > eps && !stepped) {
    if (singleAction || !move || speedUnits > 1 + eps) standard = 0;
    move = 0;
  }
  return {
    standard, move, singleAction, moveOnly, turnKey, speedMeters, speedUnits, spentMeters, traveledMeters, budgetMeters,
    ...(included && { included, includedAttack: Number(!!included.attackTargetId && !usage.includedAttack) }),
    remainingMeters: Math.max(0, budgetMeters - spentMeters),
    fiveFootStep: fiveFootStep && budgetMeters > eps, stepped, stepOnly: !slots && fiveFootStep,
  };
}

export function actionBudget(state, tokenId, { ruleset, mapPackage, attackerToken } = {}) {
  const policy = ruleset?.combat?.actionBudget;
  const combat = combatOf(state);
  const member = policy && memberOf(combat, tokenId);
  const world = state?.preferences?.worldV2;
  if (!member || world?.ruleset && world.ruleset.id !== ruleset.id) return null;
  const scene = world?.scenes?.find(s => s.id === world.activeSceneId);
  const token = scene?.tokens?.find(t => t.id === tokenId);
  if (!token || token.audienceRestricted || !world.actors?.some(a => a.id === token.actorId)) return null;
  const { actor } = resolveTokenActor(world, tokenId, { ruleset });
  const status = resolveStatuses({
    schemaVersion: 4, actors: [actor], tokens: [token], statusDefinitions: world.statusDefinitions || [],
  }, { actor, token, ruleset });
  const movementMode = token.movement?.mode || 'walk';
  const movement = ruleset.movement.describe(actor, { token, scene, world, mapPackage, status, movementMode });
  const canAct = status.capabilities.canActInCombat !== false;
  const distance = movementAllowance(state, {
    token, scene, ruleset, effects: status.statuses, speedMeters: movementSpeedMeters(actor, movement), walking: movementMode === 'walk',
    canMove: !token.locked && status.capabilities.canMove !== false && movement[movementMode] !== false,
  });
  const usage = turnUsage(member.actionUsage, combat.round);
  const index = combat.combatants.indexOf(member);
  const ownTurn = !combat.turnHidden && index === combat.turnIndex;
  const upcoming = combat.turnHidden ? !member.turnEnded : index >= combat.turnIndex;
  const reactionRound = combat.round + Number(!upcoming);
  const reactionReserved = usage.reactionRound === reactionRound;
  const flatFooted = policy.flatFooted({
    actor, effects: status.statuses, scene,
    beforeFirstTurn: combat.round === 1 && upcoming && !ownTurn,
    attackerToken: attackerToken || (!combat.turnHidden && scene.tokens.find(t => t.id === combat.combatants[combat.turnIndex]?.tokenId)),
  });
  const swift = Number(canAct && !usage.swift && !reactionReserved);
  const swiftConversion = canAct && world.settings?.swiftConversion === true && !!distance.standard && !swift && !reactionReserved;
  const reaction = Number(canAct && !flatFooted && !reactionReserved && (!ownTurn || swift));
  const opportunity = policy.opportunity?.({ actor, effects: status.statuses, flatFooted, ruleset });
  const canSpendMove = canAct || distance.moveOnly && status.capabilities.canMove !== false;
  return {
    ...distance, ...(!canSpendMove && { standard: 0, move: 0 }), combatId: combat.id, round: combat.round, tokenId,
    ownTurn, canAct, canSpendMove,
    swift, reaction, swiftConversion, flatFooted, reactionReserved, reactionRound,
    ...(opportunity && {
      opportunityMax: opportunity.max, opportunityWarning: opportunity.warning,
      opportunity: canAct && !opportunity.warning ? Math.max(0, opportunity.max - (usage.opportunity || 0)) : 0,
    }),
  };
}

export function inspectTurnAction(state, tokenId, kind, options = {}) {
  if (kind === 'free') return null;
  const budget = actionBudget(state, tokenId, options);
  if (!budget) return null;
  const strike = kind === 'standard' && budget.includedAttack && typeof options.meleeTargetId === 'string' &&
    options.meleeTargetId === budget.included.attackTargetId;
  const label = strike ? budget.included.label || '整轮内近战攻击' : labels.get(kind);
  if (!label) fail('action_kind_invalid', '无法识别动作类型');
  if (strike) kind = 'includedAttack';
  const { combatId, round, ownTurn, reactionRound } = budget;
  let slots = [kind], warning = '';
  if (kind === 'full') slots = ['standard', 'move'];
  if (kind === 'move' && !budget.move && budget.standard) slots = ['standard'];
  if (kind === 'swift' && budget.swiftConversion) slots = ['standard'];
  if (kind === 'reaction' && ownTurn) slots = ['swift'];
  if (kind === 'move' ? !budget.canSpendMove : !budget.canAct) warning = '角色当前状态不允许战斗行动';
  else if (kind === 'full' && budget.singleAction) warning = '当前状态只能选一个标准或移动动作';
  else if (kind === 'reaction' && budget.flatFooted) warning = '措手不及时不能使用直觉动作';
  else if (kind === 'opportunity' && budget.opportunityWarning) warning = budget.opportunityWarning;
  else if ((kind === 'reaction' || kind === 'swift') && budget.reactionReserved)
    warning = '已用直觉动作预占迅捷动作，需等自己的回合结束';
  else if (slots.some(slot => !budget[slot]))
    warning = kind === 'full' ? '整轮动作需要同时保留标准和移动动作' : '本轮没有可用的' + label;
  return {
    kind, label, combatId, round, tokenId, slots, forced: !!warning && options.force === true, warning,
    ...(strike && budget.included.parentCast && { parentCast: budget.included.parentCast }),
    ...(slots[0] === 'reaction' && { reactionRound }),
    ...(kind === 'opportunity' && budget.opportunityMax != null && {
      remaining: budget.opportunity, limit: budget.opportunityMax,
    }),
  };
}

export function spendTurnAction(state, tokenId, kind, options) {
  const receipt = inspectTurnAction(state, tokenId, kind, options);
  if (!receipt) return null;
  if (receipt.warning && !receipt.forced) fail('action_budget_insufficient', receipt.warning);
  const member = memberOf(combatOf(state), tokenId);
  const usage = turnUsage(member.actionUsage, receipt.round);
  if (receipt.reactionRound && usage.reactionRound !== receipt.reactionRound) {
    usage.reaction = 0;
    usage.reactionRound = receipt.reactionRound;
  }
  for (const slot of receipt.slots) usage[slot] = (usage[slot] || 0) + 1;
  member.actionUsage = usage;
  return receipt;
}

export function refundTurnAction(state, receipt) {
  const combat = combatOf(state);
  const member = receipt && memberOf(combat, receipt.tokenId);
  if (!member || receipt.combatId !== combat.id || !Array.isArray(receipt.slots) || !receipt.slots.length) return false;
  const usage = turnUsage(member.actionUsage, combat.round);
  if (receipt.reactionRound) {
    if (receipt.reactionRound !== usage.reactionRound || receipt.slots.length !== 1 || receipt.slots[0] !== 'reaction') return false;
  } else if (receipt.round !== combat.round) return false;
  for (const slot of receipt.slots) {
    if (!['standard', 'move', 'swift', 'reaction', 'opportunity', 'includedAttack'].includes(slot) || !usage[slot]) return false;
    usage[slot]--;
  }
  if (!usage.reaction) delete usage.reactionRound;
  if (!usage.opportunity) delete usage.opportunity;
  if (!usage.includedAttack) delete usage.includedAttack;
  if (usage.standard || usage.move || usage.swift || usage.reaction || usage.opportunity || usage.includedAttack) member.actionUsage = usage;
  else delete member.actionUsage;
  return true;
}
