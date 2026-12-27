// For the initiating player only. A full check contains target defenses,
// private effects and hidden inputs that must not travel in the receipt.
function publicRoll(check) {
  const roll = { kind: check.kind === 'ruleset_check' ? 'ruleset_check' : 'attack' };
  for (const key of ['natural', 'modifier', 'total', 'confirmNatural', 'confirmModifier', 'confirmTotal']) {
    if (Number.isFinite(check[key])) roll[key] = check[key];
  }
  for (const key of ['hit', 'isCrit', 'critThreat', 'critConfirmed']) roll[key] = check[key] === true;
  return roll;
}

export function attackRollSummary(target) {
  const checks = (Array.isArray(target?.attackChecks) ? target.attackChecks : [target?.check])
    .filter(check => typeof check?.hit === 'boolean').map(publicRoll);
  if (!checks.length) return null;
  return { check: checks[0], ...(checks.length > 1 && { attackChecks: checks }) };
}
