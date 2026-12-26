// Only the bundled loader transfers these optimization guarantees between
// separately compiled modules. IDs, metadata and object spreads are not proof.
const exportKey = Symbol.for('rpgmap.execution-profile');
const profiles = new WeakMap();

export function declareRuleProfile(prepared, value) {
  const profile = Object.freeze({ ...value, initialTables: JSON.stringify(value.validationTables) });
  const ruleset = { ...prepared };
  Object.defineProperty(ruleset, exportKey, {
    value: candidate => candidate === ruleset ? profile : null,
  });
  profiles.set(ruleset, profile);
  return Object.freeze(ruleset);
}

export function ruleProfile(ruleset) {
  return profiles.get(ruleset) || null;
}

// The registry can re-prepare a known immutable rule. Never consult a
// user-supplied symbol or getter while processing ordinary extensions.
export function preserveRuleProfile(raw, prepared) {
  const profile = ruleProfile(raw);
  if (profile) profiles.set(prepared, profile);
  return prepared;
}

// Called only after the trusted distribution archive and entry were verified.
export function inheritRuleProfile(raw, prepared) {
  const read = Object.getOwnPropertyDescriptor(raw, exportKey)?.value;
  if (typeof read !== 'function' || !Object.isFrozen(raw) || !Object.isFrozen(prepared)
    || raw.id !== prepared.id || raw.version !== prepared.version || raw.apiVersion !== prepared.apiVersion) return prepared;
  for (const section of ['actor', 'statuses', 'vision', 'movement']) {
    if (!Object.isFrozen(raw[section]) || !Object.isFrozen(prepared[section])) return prepared;
    for (const [key, hook] of Object.entries(raw[section])) {
      if (typeof hook === 'function' && prepared[section][key] !== hook) return prepared;
    }
  }
  const profile = read(raw);
  if (profile && Object.isFrozen(profile)) profiles.set(prepared, profile);
  return prepared;
}
