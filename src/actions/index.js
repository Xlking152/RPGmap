export {
  ACTION_CATEGORIES,
  ACTION_TARGETING_MODES,
  ACTION_CHECK_KINDS,
  ACTION_ATTACK_TYPES,
  ACTION_SAVE_ABILITIES,
  ACTION_SAVE_OUTCOMES,
  ACTION_EFFECT_TRIGGERS,
  ACTION_WOUND_TYPES,
  ACTION_DURATION_UNITS,
  ACTION_COST_TYPES,
  normalizeCost,
  normalizeActionDefinition,
  validateActionDefinition,
} from './model.js';

export {
  buildActionAreaSnapshot,
  isTargetInActionRange,
  resolveActionTargets,
} from './targeting.js';

export {
  normalizeSituationalModifiers,
  executeActionPipeline,
} from './pipeline.js';

export {
  buildActionResolutionData,
  formatActionSummaryText,
  normalizeTargetOverrides,
  inspectActionResourceCost,
  consumeCasterResourceInState,
  spendAttackCharges,
  refundCasterResourceInState,
  applyActionResolutionToState,
  revertActionResolutionInState,
} from './resolution.js';
