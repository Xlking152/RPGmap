import { listRulesets, setActiveRuleset } from './index.js';

export const RULESET_BOOTSTRAP_STORAGE_KEY = 'rpgmap:ruleset-bootstrap:v1';

function safeParse(raw) {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

export function readRulesetBootstrap(storageAdapter) {
  const raw = storageAdapter?.get?.(RULESET_BOOTSTRAP_STORAGE_KEY);
  const value = safeParse(raw);
  const id = typeof value?.rulesetId === 'string' ? value.rulesetId.trim() : '';
  const matching = listRulesets().filter(rule => rule.id === id);
  if (!matching.length || (value.version != null && !matching.some(rule => rule.version === value.version))) return null;
  // The original ID-only shape remains valid for an unambiguous selection.
  if (matching.length === 1) return { rulesetId: id };
  return value.version ? { rulesetId: id, version: value.version } : null;
}

export function writeRulesetBootstrap(storageAdapter, rulesetId) {
  const ruleset = setActiveRuleset(rulesetId);
  storageAdapter?.set?.(RULESET_BOOTSTRAP_STORAGE_KEY, JSON.stringify({
    rulesetId: ruleset.id,
    version: ruleset.version,
  }));
  return ruleset;
}

// Read the original pre-map preference for offline callers only. Hosted
// sessions always take their exact rule from the managed world.
export function restoreRulesetBootstrap(storageAdapter) {
  const stored = readRulesetBootstrap(storageAdapter);
  if (!stored) return null;
  return setActiveRuleset(stored.version ? {id:stored.rulesetId,version:stored.version} : stored.rulesetId);
}
