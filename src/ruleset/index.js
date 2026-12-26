import { RulesetRegistry } from './registry.js';
import { developmentRules } from './source-defaults.js';

export { RULESET_API_VERSION, prepareRuleset } from './contract.js';
export { RulesetRegistry } from './registry.js';

export const rulesetRegistry = new RulesetRegistry(developmentRules);
// Internal read-only implementation identity, captured before any extension
// can replace a registry entry with another Ruleset using the same ID.
export const registeredInfiniteHorrorRuleset = rulesetRegistry.get('infinite-horror');
export const registeredPf1eRuleset = rulesetRegistry.get('pf1e');

let activeRulesetReference = developmentRules[0] ?? null;

export function listRulesets() {
  return rulesetRegistry.list();
}

export function getActiveRuleset() {
  return activeRulesetReference ? rulesetRegistry.resolveReference(activeRulesetReference) : null;
}

export function setActiveRuleset(reference) {
  const ruleset = typeof reference === 'string' ? rulesetRegistry.require(reference) : rulesetRegistry.resolveReference(reference);
  activeRulesetReference = { id: ruleset.id, version: ruleset.version };
  return ruleset;
}

export function resolveRulesetReference(reference) {
  return rulesetRegistry.resolveReference(reference);
}

export function activeRulesetIdValue() {
  return activeRulesetReference?.id ?? '';
}
