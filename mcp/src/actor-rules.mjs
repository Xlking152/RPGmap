import { resolveStatuses } from '../../src/status/model.js';

// Resolve definitions on the already scoped actor (including detached token delta).
// Sending the stored effect references straight to derive() drops numeric changes.
export function activeEffects(actor, token, ruleset, definitions) {
  if (!actor) return [];
  return resolveStatuses(
    {
      schemaVersion: 4,
      actors: [actor],
      tokens: token ? [token] : [],
      statusDefinitions: Array.from(definitions.values()),
    },
    { actor, token, ruleset }
  ).statuses;
}

function changes(calc) {
  return (calc?.sources || [])
    .filter((s) => s.applied || s.reason === 'superseded')
    .map((s) => ({
      source: s.sourceId,
      label: s.label,
      value: s.value,
      mode: s.mode,
      applied: s.applied,
      ...(s.bonusType ? { bonusType: s.bonusType } : {}),
      ...(s.supersededBy ? { supersededBy: s.supersededBy.sourceId } : {}),
    }));
}

export function actorNumbers(d, detailed = false) {
  if (!d?.defense?.calculations || !d.combat) return {};
  const { ac, touchAc, flatFootedAc, meleeAc, rangedAc, dr, sr, resistances, loseDexToAc } = d.defense;
  const { bab, meleeAttack, rangedAttack, attackBonus, damageBonus, cmb, cmd, speedFeet, reachFeet } = d.combat;
  const result = {
    defense: { ac, touchAc, flatFootedAc, meleeAc, rangedAc, dr, sr, resistances, loseDexToAc },
    combat: { bab, meleeAttack, rangedAttack, attackBonus, damageBonus, cmb, cmd, speedFeet, reachFeet },
  };
  if (detailed) {
    const entries = new Map([['health.max', d.health?.calculation]]);
    for (const [key, calc] of Object.entries(d.combat.calculations || {})) entries.set('combat.' + key, calc);
    for (const [key, calc] of Object.entries(d.defense.calculations)) {
      if (key === 'resistances') {
        for (const [energy, row] of Object.entries(calc)) entries.set('defense.resistances.' + energy, row);
      } else entries.set('defense.' + key, calc);
    }
    for (const [key, data] of Object.entries(d.saves?.details || {})) entries.set('saves.' + key, data.calculation);
    for (const [key, data] of Object.entries(d.abilities || {})) entries.set('attributes.' + key, data.calculation);
    for (const skill of d.checks?.skills || []) entries.set('skills.' + skill.id, skill.calculation);
    result.sources = Object.fromEntries(
      [...entries]
        .filter(([, calc]) => calc?.sources?.length)
        .map(([name, calc]) => [name, { base: calc.baseValue, result: calc.result, sources: changes(calc) }])
    );
  }
  return result;
}
