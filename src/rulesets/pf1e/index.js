import { prepareRuleset } from '../../ruleset/contract.js';
import { evaluateDiceCheck } from '../../dice/modes.js';
import { feetToMeters } from '../../measurement/units.js';
import { PF1E_ACTOR_BASE, derivePf1eActor, copyPf1eTemplateSystem } from './actor.js';
import { PF1E_HEALTH } from './health.js';
import { contextualAttack, maneuverOutcome, maneuverProfile } from './maneuvers.js';
import { PF1E_STATUS_DEFINITIONS, derivePf1eStatuses } from './statuses.js';
import {
  PF1E_ACTION_PRESETS,
  evaluatePf1eActionCheck,
  resolvePf1eActionModifier,
} from './actions.js';
import { PF1E_ACTOR_PRESETS, createPf1eActorFromPreset } from './presets.js';
import { PF1E_PROGRESSION } from './progression.js';
import { PF1E_CHARACTER_BUILDER } from './character-builder.js';
import { PF1E_UI_CONFIG } from './ui-config.js';
import { parsePf1eDnnActorSheets, importPf1eDnnActorXlsx } from './importers/xlsx.js';

export const pf1eRuleset = prepareRuleset({
  apiVersion: 1,
  id: 'pf1e',
  title: 'Pathfinder 1e',
  version: '1.0.0',
  actor: {
    ...PF1E_ACTOR_BASE,
    templates: {
      copySystem: copyPf1eTemplateSystem,
      presets: PF1E_ACTOR_PRESETS,
      createFromPreset: createPf1eActorFromPreset,
    },
  },
  health: PF1E_HEALTH,
  statuses: {
    definitions: PF1E_STATUS_DEFINITIONS,
    derive: derivePf1eStatuses,
    bonusStacking: true,
  },
  vision: {
    visionModel: 'pf1e',
    describe(actor, context = {}) {
      return derivePf1eActor(actor, context)?.detection
        || Object.freeze({
          visionModel: 'pf1e',
          enabled: false,
          rangeMeters: 0,
          preciseRangeMeters: 0,
          vagueRangeMeters: 0,
          lighting: context.lighting || context.scene?.settings?.lighting || 'normal',
          effectiveVisionFeet: 0,
          effectiveRangeFeet: 0,
          senses: {},
        });
    },
  },
  movement: {
    describe(actor, context = {}) {
      const derived = derivePf1eActor(actor, context);
      const granted = context.token?.movement?.capabilities || {};
      const speedFeet = derived?.combat?.speedFeet ?? 30;
      const speedMeters = feetToMeters(speedFeet);
      return Object.freeze({
        walk: granted.walk !== false && derived?.movement?.walk !== false,
        swim: granted.swim !== false && derived?.movement?.swim !== false,
        waterWalk: granted.waterWalk === true || derived?.movement?.waterWalk === true,
        fly: granted.fly === true || derived?.movement?.fly === true,
        swimCostMultiplier: derived?.movement?.swimCostMultiplier ?? 2,
        speedFeet,
        speedMeters,
      });
    },
    calculateCost({ defaultCostMeters }) {
      return defaultCostMeters;
    },
  },
  calculations: {
    explain: PF1E_ACTOR_BASE.explainCalculation,
  },
  dice: {
    defaultMode: 'high-roll',
    evaluateCheck(rollResult, options = {}) {
      return evaluateDiceCheck(rollResult, {
        ...options,
        mode: 'high-roll',
      });
    },
  },
  actions: {
    contextualAttack, maneuverOutcome, maneuverProfile,
    presets: PF1E_ACTION_PRESETS,
    resolveActionModifier: resolvePf1eActionModifier,
    evaluateActionCheck: evaluatePf1eActionCheck,
  },
  progression: { ...PF1E_PROGRESSION, characterBuilder:PF1E_CHARACTER_BUILDER },
  ui: PF1E_UI_CONFIG,
  importers: {
    xlsx: {
      id: 'dnn-pf1e-v2',
      title: 'PF1e【DNN】Excel 人物卡 v2.0',
      parse: parsePf1eDnnActorSheets,
      importFile: importPf1eDnnActorXlsx,
    },
  },
  metadata: {
    builtIn: true,
    defaultDistanceUnit: 'ft',
    description: 'RPGmap 内置 Pathfinder 1e（d20 高者胜、同类加值不叠加、30 条动作法术与 12 套角色怪物预设）。',
  },
});

export default pf1eRuleset;
