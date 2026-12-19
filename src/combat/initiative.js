import { rollDice } from '../dice/evaluator.js';
import { derivePf1eActor } from '../rulesets/pf1e/actor.js';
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
  const effects = hydrateCombatantStatuses(actor, token, world, ruleset);
  const rulesetId = String(ruleset?.id || '');
  const isPf1e = rulesetId === 'pf1e';
  if (isPf1e) {
    const derived = actor ? derivePf1eActor(actor, { effects }) : null;
    const bonus = Math.trunc(Number(derived?.combat?.initiative) || 0);
    const dex = Number(derived?.abilities?.dex?.score) || 10;
    const expr = bonus === 0 ? '1d20' : bonus > 0 ? `1d20+${bonus}` : `1d20${bonus}`;
    const rolled = rollDice(expr, rng ? { rng } : {});
    const natural = rolled.rolls?.[0] ?? null;
    return {
      die: '1d20',
      expression: expr,
      natural,
      bonus,
      dex,
      total: Number(rolled.total) || 0,
      roll: rolled,
    };
  }

  let bonus = 0;
  let dex = 0;
  if (actor && typeof ruleset?.actor?.derive === 'function') {
    try {
      const derived = ruleset.actor.derive(actor, { effects });
      const rawInit = derived?.combat?.initiative ?? derived?.initiative;
      if (Number.isFinite(Number(rawInit))) bonus = Math.trunc(Number(rawInit));
      const rawDex = derived?.abilities?.dex?.score ?? derived?.attributes?.dex ?? derived?.attributes?.agility;
      if (Number.isFinite(Number(rawDex))) dex = Number(rawDex);
    } catch {}
  }
  const initRaw = actor?.system?.combat?.initiative ?? actor?.system?.initiative;
  if (bonus === 0 && Number.isFinite(Number(initRaw))) bonus = Math.trunc(Number(initRaw));
  const expr = bonus === 0 ? '1d10' : bonus > 0 ? `1d10+${bonus}` : `1d10${bonus}`;
  const rolled = rollDice(expr, rng ? { rng } : {});
  const natural = rolled.rolls?.[0] ?? null;
  return {
    die: '1d10',
    expression: expr,
    natural,
    bonus,
    dex,
    total: Number(rolled.total) || 0,
    roll: rolled,
  };
}
