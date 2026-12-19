import { createStatusController } from './controller.js';

export {
  MAX_STACKS,
  STATUS_SCHEMA_VERSION,
  STATUS_ICON_NAMES,
  STATUS_BONUS_TYPES,
  STATUS_BONUS_TYPE_SET,
  STACKABLE_BONUS_TYPES,
  BONUS_TYPE_LABELS,
  aggregateTypedBonuses,
  bonusTypeLabel,
  formatBonusCalculationSummary,
  isValidBonusType,
  normalizeBonusType,
  deriveActorStatuses,
  getStatusDefinitions,
  normalizeEntityStatusState,
  normalizeStatusDefinition,
  reduceStatusOperation,
  resolveStatusCapabilities,
  resolveStatuses,
  statusStateFingerprint,
} from './model.js';
export { applyStatusOperationsToState, createStatusController } from './controller.js';
export * from './ui.js';

export function createStatusSystem() {
  return createStatusController();
}

export default createStatusSystem;
