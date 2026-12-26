import { escapeHtml } from '../../ui/html.js';
import { metersToFeet } from '../../measurement/units.js';

const PF1E_SENSE_FIELDS = Object.freeze([
  ['normalVisionFeet', '正常视距', 'ft'],
  ['darkvisionFeet', '黑暗视觉', 'ft'],
  ['blindsenseFeet', '盲感', 'ft'],
  ['blindsightFeet', '盲视', 'ft'],
  ['tremorsenseFeet', '震颤感知', 'ft'],
]);

const PF1E_SENSE_NUMBER_KEYS = new Set(PF1E_SENSE_FIELDS.map(([key]) => key));

function normalizePf1ePanelSenses(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const normalRaw = source.normalVisionFeet;
  const toFeet = (val, fallback) => {
    const num = Number(val);
    return Number.isFinite(num) ? Math.max(0, Math.trunc(num)) : fallback;
  };
  return {
    normalVisionFeet: normalRaw !== undefined && normalRaw !== null ? toFeet(normalRaw, 120) : 120,
    lowLightVision: source.lowLightVision === true,
    darkvisionFeet: toFeet(source.darkvisionFeet, 0),
    blindsenseFeet: toFeet(source.blindsenseFeet, 0),
    blindsightFeet: toFeet(source.blindsightFeet, 0),
    tremorsenseFeet: toFeet(source.tremorsenseFeet, 0),
  };
}

function describe({ sourceActor, described, region, lighting }) {
  const senses = normalizePf1ePanelSenses(sourceActor.system?.senses || described.senses || region?.senses);
  const preciseMeters = Number(described.preciseRangeMeters ?? region?.preciseRangeMeters ?? region?.rangeMeters) || 0;
  const vagueMeters = Number(described.vagueRangeMeters ?? region?.vagueRangeMeters ?? preciseMeters) || 0;
  const effectiveVisionFeet = Number.isFinite(Number(described.effectiveVisionFeet))
    ? Number(described.effectiveVisionFeet)
    : Math.round(metersToFeet(preciseMeters));
  const effectiveRangeFeet = Number.isFinite(Number(described.effectiveRangeFeet))
    ? Number(described.effectiveRangeFeet)
    : Math.round(metersToFeet(vagueMeters));
  return {
    lighting,
    effectiveVisionFeet,
    effectiveRangeFeet,
    preciseRangeMeters: preciseMeters,
    vagueRangeMeters: vagueMeters,
    senses,
  };
}

function operation(field, value) {
  if (field === 'lowLightVision') return { type: 'senses.set', field, value: value === true || value === 'true' };
  if (!PF1E_SENSE_NUMBER_KEYS.has(field)) throw new Error('未知 PF1e 感官字段：' + field);
  const num = Number(value);
  const feet = Number.isFinite(num) ? Math.max(0, Math.trunc(num)) : (field === 'normalVisionFeet' ? 120 : 0);
  return { type: 'senses.set', field, value: feet };
}

function render(state, busy) {
  const pf1eData = state.pf1eVision;
  const summary = (pf1eData || state.region
      ? (() => {
        const effFeet = pf1eData ? pf1eData.effectiveVisionFeet : Math.round(metersToFeet(Number(state.region?.preciseRangeMeters ?? state.region?.rangeMeters) || 0));
        const maxFeet = pf1eData ? pf1eData.effectiveRangeFeet : Math.round(metersToFeet(Number(state.region?.vagueRangeMeters ?? state.region?.rangeMeters) || 0));
        const elevM = Number(state.region?.elevationMeters) || 0;
        const elevFt = Math.round(metersToFeet(elevM));
        return `<dl class="vision-range" data-pf1e-vision-summary><div><dt>清晰可视</dt><dd>${effFeet}<small>ft</small></dd></div><div><dt>${state.lighting === 'dim' && !pf1eData?.senses?.lowLightVision ? '昏暗轮廓' : '感官上限'}</dt><dd>${maxFeet}<small>ft</small></dd></div><div><dt>高度</dt><dd>${elevFt}<small>ft</small></dd></div></dl>`;
      })()
      : '');
  const form = pf1eData
    ? `<section class="vision-panel-section vision-pf1e-senses" data-pf1e-senses-form><h3>PF1e 感官参数</h3><div class="vision-pf1e-senses-grid">${PF1E_SENSE_FIELDS.map(([key, label, unit]) => `<label><span>${escapeHtml(label)}</span><span class="vision-pf1e-sense-input"><input type="number" min="0" step="5" value="${escapeHtml(String(pf1eData.senses[key] ?? 0))}" data-vision-sense data-pf1e-sense="${escapeHtml(key)}" ${busy || !state.canEditSourceSenses ? 'disabled' : ''}><small>${escapeHtml(unit)}</small></span></label>`).join('')}</div><label class="vision-pf1e-sense-check"><input type="checkbox" data-vision-sense data-pf1e-sense="lowLightVision" ${pf1eData.senses.lowLightVision ? 'checked' : ''} ${busy || !state.canEditSourceSenses ? 'disabled' : ''}><span>昏暗视觉（昏暗光照视距 ×2）</span></label></section>`
    : '';
  const legend = `<footer class="vision-legend"><span><i data-vision-level="precise"></i>可视</span><span><i data-vision-level="vague"></i>昏暗/盲感</span><span><i data-vision-level="explored"></i>已探索</span><span><i data-vision-level="unknown"></i>未探索</span></footer>`;
  return { summary, form, legend, normalLight: '明亮' };
}

export const visionPanel = Object.freeze({
  describe, operation, render,
  stateKey: 'pf1eVision',
  source: 'vision:pf1e-senses',
  field: element => element.dataset.pf1eSense,
});
