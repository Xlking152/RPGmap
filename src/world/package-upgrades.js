const clone = structuredClone;

function plainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function upgradeBuiltInRulesetReference(reference, schemaVersion = null) {
  const source = plainObject(reference) ? reference : {};
  if ([2, 3].includes(Number(schemaVersion)) && source.id === 'infinite-horror' && source.version === '1.0.0') {
    return Object.freeze({ ...clone(source), version: '1.1.0' });
  }
  return Object.freeze(clone(source));
}

// Read the same reference the schema migrator will write. Resolve it only
// after WAL replay, before choosing the rule's built-in status definitions.
export function resolveWorldRulesetReference(world) {
  return upgradeBuiltInRulesetReference(world?.ruleset, world?.schemaVersion);
}

// Format-1 packages released before variant selectors stored the selection
// directly in the actor delta. Preserve the deletion guard for those saves.
export const legacyInstanceVariants = Object.freeze({
  variantIds: actor => Array.isArray(actor?.system?.forms) ? actor.system.forms.map(form => form?.id) : [],
  selectedVariantId: delta => delta?.system?.currentFormId,
});

export function upgradeBuiltInMapReference(reference, schemaVersion = null) {
  const source = plainObject(reference) ? reference : {};
  if (Number(schemaVersion) < 4 && source.id === 'northern-song-lanzhou-1104'
    && ['1.0.5', '1.0.6'].includes(String(source.version))) {
    return Object.freeze({ ...clone(source), version: '1.1.0' });
  }
  return Object.freeze(clone(source));
}
