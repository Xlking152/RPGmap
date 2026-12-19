import { createRulerController } from './controller.js';

export { RulerSession } from './session.js';
export { summarizeRulerPath, segmentMidpoint, formatRulerDistance } from './distance.js';
export {
  DISTANCE_UNITS,
  DEFAULT_DISTANCE_UNIT,
  METERS_PER_5FT,
  FEET_PER_5FT,
  METERS_PER_FOOT,
  FEET_PER_METER,
  DISTANCE_UNIT_STORAGE_KEY,
  normalizeDistanceUnit,
  isValidDistanceUnit,
  metersToFeet,
  feetToMeters,
  formatDistance,
  distanceUnitLabel,
  distanceUnitDisplayName,
  readStoredDistanceUnit,
  writeStoredDistanceUnit,
  resolveActiveDistanceUnit,
  convertMetersForDisplay,
  convertDisplayToMeters,
} from './units.js';
export { createRulerController } from './controller.js';

export function createMeasurementSystem() {
  return {
    register(api) {
      createRulerController().register(api);
    },
  };
}
