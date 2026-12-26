function fail(message, code = 'invalid_world') {
  throw Object.assign(new Error(message), { code });
}

export function worldRulesetReference(rawWorld) {
  if (!rawWorld || typeof rawWorld !== 'object' || Array.isArray(rawWorld)) fail('worldV2 must be an object');
  const world = rawWorld;
  if (!world.ruleset || typeof world.ruleset !== 'object' || Array.isArray(world.ruleset)) {
    fail('worldV2.ruleset is required', 'world_ruleset_missing');
  }
  const reference = world.ruleset;
  const id = reference.id == null ? '' : String(reference.id).trim();
  const version = typeof reference.version === 'string' ? reference.version.trim() : '';
  if (!id || !version) fail('worldV2.ruleset id and version are required', 'world_ruleset_missing');
  return Object.freeze({ id, version });
}

export function assertWorldRuleset(rawWorld, ruleset) {
  const reference = worldRulesetReference(rawWorld);
  if (!ruleset?.id || String(ruleset.id) !== reference.id) {
    fail(`World requires ruleset ${reference.id}`, 'world_ruleset_reload_required');
  }
  if (String(ruleset.version || '') !== reference.version) {
    fail(
      `World requires ruleset ${reference.id} v${reference.version}; installed version is ${ruleset.version || '(missing)'}`,
      'ruleset_version_incompatible',
    );
  }
  if (rawWorld.ruleset.fingerprint != null && rawWorld.ruleset.fingerprint !== ruleset.metadata?.packageFingerprint) {
    fail('World ruleset fingerprint does not match the selected package', 'ruleset_package_version_conflict');
  }
  return reference;
}

// The host supplies both objects. Neither the operation nor its payload selects a rule.
export function bindWorldRules(world, ruleset) {
  const ref = assertWorldRuleset(world, ruleset);
  return Object.freeze({
    worldId: world.id, id: ref.id, version: ref.version, ruleset, capabilities: ruleset.capabilities,
  });
}

// Preserve the original v1 d10 convention for modules without a capability declaration.
export function legacyInitiative(actor, { ruleset, effects }) {
  let derived;
  try { derived = actor && ruleset?.actor?.derive?.(actor, { effects }); } catch {}
  return {
    die: '1d10',
    bonus: Number(derived?.combat?.initiative ?? derived?.initiative) || actor?.system?.combat?.initiative || actor?.system?.initiative || 0,
    dex: derived?.abilities?.dex?.score ?? derived?.attributes?.dex ?? derived?.attributes?.agility ?? 0,
  };
}

const domains = Object.freeze({
  resource: 'resources', variant: 'forms', item: 'items', spellSlot: 'casting', casting: 'casting',
  health: 'health', status: 'statuses', ruleCard: 'cards', progression: 'progression',
});

// Legacy v1 modules still decide which operations they support. A declaration never
// grants a player permission to submit that operation.
export function missingOperationCapability(ruleset, type) {
  if (!ruleset?.runtimeCapabilities) return null;
  const key = String(type || '').split('.')[0];
  const domain = Object.hasOwn(domains, key) ? domains[key] : null;
  return domain && !ruleset.capabilities[domain] ? domain : null;
}
