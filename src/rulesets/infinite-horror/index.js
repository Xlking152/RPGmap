import { legacyInitiative } from '../../ruleset/context.js';
import { prepareRuleset } from '../../ruleset/contract.js';
import { declareRuleProfile } from '../../ruleset/execution-profile.js';
import { evaluateDiceCheck } from '../../dice/modes.js';
import { canonicalizeInfiniteHorrorAttributePath, createManualSystem, INFINITE_HORROR_ACTOR, INFINITE_HORROR_ACTOR_SYSTEM_VERSION } from './actor.js';
import { INFINITE_HORROR_RESOURCE_DEFS, INFINITE_HORROR_BAD_STATUS_DEFS } from './definitions.js';
import { INFINITE_HORROR_HEALTH } from './health.js';
import { deriveInfiniteHorrorStatuses, INFINITE_HORROR_STATUS_DEFINITIONS } from './statuses.js';
import {
  guessInfiniteHorrorFormName,
  parseInfiniteHorrorActorSheets,
  importInfiniteHorrorActorXlsx,
} from './importers/xlsx.js';
import {
  INFINITE_HORROR_ACTION_PRESETS,
  evaluateInfiniteHorrorActionCheck,
  resolveInfiniteHorrorActionModifier,
} from './actions.js';
import { INFINITE_HORROR_UI_CONFIG } from './ui-config.js';

const plain = value => Boolean(value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value)));

export const infiniteHorrorRuleset = declareRuleProfile(prepareRuleset({
  apiVersion: 1,
  id: 'infinite-horror',
  runtimeCapabilities: ['resources', 'forms', 'items'],
  initiative: legacyInitiative,
  title: '无限跑团',
  version: '1.1.0',
  catalogue: { tools: Object.freeze({ createSystem: createManualSystem }) },
  actor: INFINITE_HORROR_ACTOR,
  health: INFINITE_HORROR_HEALTH,
  statuses: {
    definitions: INFINITE_HORROR_STATUS_DEFINITIONS,
    derive: deriveInfiniteHorrorStatuses,
    canonicalizeChangeTarget: (_actor, path) => canonicalizeInfiniteHorrorAttributePath(path),
  },
  vision: {
    visionModel: 'infinite-horror',
    describe(actor, context = {}) {
      return INFINITE_HORROR_ACTOR.derive(actor, context)?.detection
        || Object.freeze({ enabled: false, rangeMeters: 0, preciseRangeMeters: 0, vagueRangeMeters: 0, senses: {} });
    },
  },
  movement: {
    describe(actor, context = {}) {
      const granted = {
        ...(actor?.system?.runtime?.movementCapabilities || {}),
        ...(context.token?.movement?.capabilities || {}),
      };
      return Object.freeze({
        walk: granted.walk !== false,
        swim: granted.swim !== false,
        waterWalk: granted.waterWalk === true,
        fly: granted.fly === true,
        swimCostMultiplier: Number.isFinite(Number(granted.swimSpeedMeters)) ? 1 : 2,
      });
    },
    calculateCost({ defaultCostMeters }) {
      return defaultCostMeters;
    },
  },
  calculations: {
    explain: INFINITE_HORROR_ACTOR.explainCalculation,
  },
  dice: {
    defaultMode: 'infinite-horror',
    defaultThreshold: 7,
    evaluateCheck(rollResult, options = {}) {
      return evaluateDiceCheck(rollResult, {
        ...options,
        mode: 'infinite-horror',
        threshold: options.threshold ?? 7,
      });
    },
  },
  actions: {
    presets: INFINITE_HORROR_ACTION_PRESETS,
    resolveActionModifier: resolveInfiniteHorrorActionModifier,
    evaluateActionCheck: evaluateInfiniteHorrorActionCheck,
  },
  ui: INFINITE_HORROR_UI_CONFIG,
  importers: {
    xlsx: {
      id: 'character-card-v1',
      title: '无限跑团 Excel 角色卡',
      guessFormName: guessInfiniteHorrorFormName,
      parse: parseInfiniteHorrorActorSheets,
      importFile: importInfiniteHorrorActorXlsx,
    },
  },
  metadata: {
    builtIn: true,
    description: 'RPGmap 内置无限跑团规则包。',
  },
}), {
  actorOnlyVision: true,
  readOnlyMovement: true,
  // Runtime grants survive normalization only for canonical linked actors.
  canReuseMovementActor(actor) {
    const system = actor.system;
    return !['forms', 'currentFormId', 'runtime'].some(key => Object.hasOwn(actor, key))
      && plain(system) && system.schemaVersion === INFINITE_HORROR_ACTOR_SYSTEM_VERSION
      && plain(system.runtime) && Array.isArray(system.forms)
      && (system.runtime.movementCapabilities == null || plain(system.runtime.movementCapabilities));
  },
  // Legacy forms without IDs acquire fresh generated IDs on normalization.
  canReuseAfterEffects(actor) {
    const forms = Array.isArray(actor.forms) ? actor.forms : actor.system?.forms;
    return !Array.isArray(forms) || !forms.some(form => form && (typeof form.id !== 'string' || !form.id.trim()));
  },
  validationTables: Object.freeze([INFINITE_HORROR_RESOURCE_DEFS, INFINITE_HORROR_BAD_STATUS_DEFS]),
});

export default infiniteHorrorRuleset;
