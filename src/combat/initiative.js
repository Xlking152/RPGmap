import { rollDice } from '../dice/evaluator.js';
import { bindWorldRules, legacyInitiative } from '../ruleset/context.js';
import { resolveStatuses } from '../status/model.js';

export function formatSignedBonus(bonus) {
  const num = Math.trunc(Number(bonus) || 0);
  if (num === 0) return '';
  return num > 0 ? ` + ${num}` : ` - ${Math.abs(num)}`;
}

export function hydrateCombatantStatuses(actor, token, world, ruleset) {
  const definitions = Array.isArray(world?.statusDefinitions) ? world.statusDefinitions : [];
  if (!definitions.length && !actor?.effects?.length && !token?.effects?.length) return [];
  try {
    const resolved = resolveStatuses({
      schemaVersion: 4,
      statusDefinitions: definitions,
      actors: actor ? [actor] : [],
      tokens: token ? [token] : [],
    }, {
      actor,
      token,
      ruleset,
    });
    return Array.isArray(resolved.statuses) ? resolved.statuses : [];
  } catch {
    return [
      ...(Array.isArray(actor?.effects) ? actor.effects : []),
      ...(Array.isArray(token?.effects) ? token.effects : []),
    ].filter(effect => effect && effect.enabled !== false);
  }
}

export function rollInitiativeForActor({ actor = null, token = null, world = null, ruleset = null, rng = undefined } = {}) {
  if (world?.ruleset && ruleset) bindWorldRules(world, ruleset);
  const effects = hydrateCombatantStatuses(actor, token, world, ruleset);
  if (!ruleset?.initiative && ruleset?.runtimeCapabilities) return null;
  const spec = ruleset?.initiative
    ? ruleset.initiative(actor, { effects, token, ruleset }) : legacyInitiative(actor, { effects, ruleset });
  if (!/^1d[1-9]\d{0,3}$/.test(spec?.die)) return null;
  const bonus = Math.trunc(Number(spec.bonus) || 0);
  const expression = spec.die + (bonus > 0 ? '+' + bonus : bonus || '');
  const roll = rollDice(expression, rng ? { rng } : {});
  return {
    die: spec.die, expression, natural: roll.rolls?.[0] ?? null, bonus,
    dex: Number(spec.dex) || 0, total: Number(roll.total) || 0, roll,
  };
}
