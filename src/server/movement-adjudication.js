import { ruleProfile } from '../ruleset/execution-profile.js';

// The fixed server movement descriptor reads only runtime movement grants and
// the current Token grants. Its Actor normalizer preserves those runtime grants.
// Reuse an already accepted immutable linked Actor for that descriptor alone;
// effects, permissions, vision and final World validation keep their own paths.
export function createServerMovementAdjudicationActorResolver({ isCanonicalData } = {}) {
  const acceptedSystems = new WeakMap();
  return ({ world, token, ruleset } = {}) => {
    const profile = ruleProfile(ruleset);
    if (typeof profile?.canReuseMovementActor !== 'function'
      || typeof isCanonicalData !== 'function' || world?.schemaVersion !== 4
      || world.ruleset?.id !== ruleset.id || world.ruleset?.version !== ruleset.version
      || token?.actorLink !== true || !Array.isArray(world.actors)) return null;
    try {
      // Keep the public resolver's first matching Actor precedence. Changed
      // Actor documents have no accepted proof and use the original resolver.
      const actor = world.actors.find(candidate => String(candidate?.id ?? '') === String(token.actorId));
      if (!actor || !Object.isFrozen(actor) || isCanonicalData(actor) !== true
        || !profile.canReuseMovementActor(actor)) return null;
      const system = actor.system;
      // The canonical proof covers the complete system graph. Reuse only a
      // successful validation of that exact immutable system and fixed contract;
      // imports and Actor edits with a new system still validate normally.
      if (acceptedSystems.get(system) !== ruleset) {
        if (ruleset.actor.validateSystem(system).length) return null;
        acceptedSystems.set(system, ruleset);
      }
      return actor;
    } catch {
      // Qualification cannot suppress the original resolution/error behavior.
      return null;
    }
  };
}
