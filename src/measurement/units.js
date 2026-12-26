/**
 * 距离显示单位换算工具（底层物理与存储严格使用米 m）。
 * 约定标准桌游比例：5 ft = 1.5 m（1 ft = 0.3 m）。
 */

import { readRuntimeState } from '../engine/state-access.js';

export const DISTANCE_UNITS = Object.freeze(['m', 'ft']);
export const DEFAULT_DISTANCE_UNIT = 'm';
export const METERS_PER_5FT = 1.5;
export const FEET_PER_5FT = 5;
export const METERS_PER_FOOT = METERS_PER_5FT / FEET_PER_5FT; // 0.3
export const FEET_PER_METER = FEET_PER_5FT / METERS_PER_5FT; // 3.333...
export const DISTANCE_UNIT_STORAGE_KEY = 'rpgmap:distance-unit';

function finiteNonNegative(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, num);
}

function cleanFloat(value, digits = 6) {
  const rounded = Number(Number(value).toFixed(digits));
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function normalizeDistanceUnit(unit, fallback = DEFAULT_DISTANCE_UNIT) {
  const raw = typeof unit === 'string' ? unit.trim().toLowerCase() : '';
  if (raw === 'ft' || raw === 'feet' || raw === 'foot' || raw === '英尺') return 'ft';
  if (raw === 'm' || raw === 'meter' || raw === 'meters' || raw === 'metre' || raw === 'metres' || raw === '米') return 'm';
  return fallback === 'ft' ? 'ft' : DEFAULT_DISTANCE_UNIT;
}

export function isValidDistanceUnit(unit) {
  return unit === 'm' || unit === 'ft';
}

export function metersToFeet(meters) {
  const value = Number(meters);
  if (!Number.isFinite(value)) throw new TypeError('meters must be a finite number');
  return cleanFloat((value / METERS_PER_5FT) * FEET_PER_5FT, 6);
}

export function feetToMeters(feet) {
  const value = Number(feet);
  if (!Number.isFinite(value)) throw new TypeError('feet must be a finite number');
  return cleanFloat((value / FEET_PER_5FT) * METERS_PER_5FT, 6);
}

function formatCompactNumber(value, maxDecimals = 1) {
  const abs = Math.abs(value);
  if (abs >= 100) return String(Math.round(value));
  const factor = 10 ** maxDecimals;
  const rounded = Math.round(value * factor) / factor;
  return Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(maxDecimals);
}

/**
 * 将底层米数格式化为 'm' 或 'ft' 文本。
 * options.style: 'short' (默认: '9 m' / '30 ft') | 'zh' ('9米' / '30英尺')
 * options.showKm: 是否在 >= 1000m 时显示 km/公里（默认 true）
 * options.decimals: 小数位（默认 1）
 */
export function formatDistance(meters, unit = DEFAULT_DISTANCE_UNIT, options = {}) {
  const raw = Number(meters);
  if (!Number.isFinite(raw)) throw new TypeError('meters must be a finite number');
  if (raw < 0) throw new RangeError('meters must not be negative');
  const resolvedUnit = normalizeDistanceUnit(unit);
  const style = options.style === 'zh' ? 'zh' : 'short';
  const showKm = options.showKm !== false;
  const decimals = Number.isInteger(options.decimals) && options.decimals >= 0 ? options.decimals : 1;

  if (resolvedUnit === 'ft') {
    const feet = metersToFeet(raw);
    const numText = formatCompactNumber(feet, decimals);
    return style === 'zh' ? `${numText}英尺` : `${numText} ft`;
  }

  if (showKm && raw >= 1000) {
    const km = raw / 1000;
    const kmText = style === 'zh'
      ? km.toFixed(2)
      : (km >= 10 ? km.toFixed(1) : km.toFixed(2));
    return style === 'zh' ? `${kmText}公里` : `${kmText} km`;
  }
  const numText = style === 'zh'
    ? String(Math.round(raw))
    : formatCompactNumber(raw, decimals);
  return style === 'zh' ? `${numText}米` : `${numText} m`;
}

export function distanceUnitLabel(unit = DEFAULT_DISTANCE_UNIT) {
  return normalizeDistanceUnit(unit) === 'ft' ? 'ft' : 'm';
}

export function distanceUnitDisplayName(unit = DEFAULT_DISTANCE_UNIT) {
  return normalizeDistanceUnit(unit) === 'ft' ? '英尺 (ft)' : '米 (m)';
}

export function readStoredDistanceUnit(storage = globalThis.localStorage) {
  try {
    const stored = storage?.getItem?.(DISTANCE_UNIT_STORAGE_KEY);
    return isValidDistanceUnit(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function writeStoredDistanceUnit(unit, storage = globalThis.localStorage) {
  const normalized = normalizeDistanceUnit(unit);
  try {
    storage?.setItem?.(DISTANCE_UNIT_STORAGE_KEY, normalized);
  } catch {}
  return normalized;
}

/**
 * 按优先级解析当前显示单位：本机覆盖 > 当前场景设置 > World 设置 > 规则默认 > 'm'。
 */
export function resolveActiveDistanceUnit(api = null) {
  if (api?.measurement?.getUnit) {
    const explicit = api.measurement.getUnit();
    if (isValidDistanceUnit(explicit)) return explicit;
  }
  const stored = readStoredDistanceUnit();
  if (stored) return stored;
  return resolveSceneDistanceUnit(api);
}

export function resolveSceneDistanceUnit(api) {
  const world = api && readRuntimeState(api).preferences?.worldV2;
  const scene = Array.isArray(world?.scenes)
    ? world.scenes.find(item => String(item?.id ?? '') === String(world.activeSceneId ?? ''))
    : null;
  if (isValidDistanceUnit(scene?.settings?.distanceUnit)) return scene.settings.distanceUnit;
  if (isValidDistanceUnit(world?.settings?.distanceUnit)) return world.settings.distanceUnit;
  const rulesetDefault = api?.ruleset?.metadata?.defaultDistanceUnit;
  if (isValidDistanceUnit(rulesetDefault)) return rulesetDefault;
  return DEFAULT_DISTANCE_UNIT;
}

export function convertMetersForDisplay(meters, unit = DEFAULT_DISTANCE_UNIT) {
  const value = finiteNonNegative(meters);
  return normalizeDistanceUnit(unit) === 'ft' ? metersToFeet(value) : value;
}

export function convertDisplayToMeters(value, unit = DEFAULT_DISTANCE_UNIT) {
  const num = finiteNonNegative(value);
  return normalizeDistanceUnit(unit) === 'ft' ? feetToMeters(num) : num;
}
