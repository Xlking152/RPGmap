// A test-only opt-in contract for a system that supports no executable
// card modules. Keep the shipped minimal and infinite-horror rules unchanged.
import { minimalRuleset as base } from '../../src/rulesets/minimal/index.js';
import { createCardLibrary } from '../../src/rule-cards/library.js';

const cardLibrary = createCardLibrary({ruleset:base.id, rulesetVersion:base.version});

export default {
  ...base,
  actor: {
    ...base.actor,
    cardLibrary,
    normalizeSystem(system, context) {
      const normalized = base.actor.normalizeSystem(system, context);
      if (Array.isArray(system?.cardLibrary)) normalized.cardLibrary = structuredClone(system.cardLibrary);
      return normalized;
    },
    applyRuntimeOperation(actor, operation, context) {
      if (cardLibrary.handles(operation)) return cardLibrary.apply(actor, operation);
      return base.actor.applyRuntimeOperation(actor, operation, context);
    },
  },
};
