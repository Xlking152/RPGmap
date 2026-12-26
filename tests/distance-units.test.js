import test from 'node:test';
import assert from 'node:assert/strict';
import { registerRuntimeStateReader } from '../src/engine/state-access.js';
import {
  METERS_PER_5FT,
  METERS_PER_FOOT,
  metersToFeet,
  feetToMeters,
  formatDistance,
  normalizeDistanceUnit,
  convertMetersForDisplay,
  convertDisplayToMeters,
  resolveActiveDistanceUnit,
} from '../src/measurement/units.js';
import { formatRulerDistance } from '../src/measurement/distance.js';
import { formatDistance as formatGeometryDistance } from '../src/engine/geometry.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { createInitialState } from '../src/engine/state.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';

test('exact 5 ft = 1.5 m bidirectional conversions avoid floating-point drift', () => {
  assert.equal(METERS_PER_5FT, 1.5);
  assert.equal(METERS_PER_FOOT, 0.3);

  assert.equal(metersToFeet(0), 0);
  assert.equal(metersToFeet(1.5), 5);
  assert.equal(metersToFeet(3), 10);
  assert.equal(metersToFeet(4.5), 15);
  assert.equal(metersToFeet(9), 30);
  assert.equal(metersToFeet(18), 60);

  assert.equal(feetToMeters(0), 0);
  assert.equal(feetToMeters(1), 0.3);
  assert.equal(feetToMeters(3), 0.9);
  assert.equal(feetToMeters(5), 1.5);
  assert.equal(feetToMeters(10), 3);
  assert.equal(feetToMeters(30), 9);
  assert.equal(feetToMeters(60), 18);

  assert.equal(convertMetersForDisplay(9, 'ft'), 30);
  assert.equal(convertDisplayToMeters(30, 'ft'), 9);
  assert.equal(convertMetersForDisplay(9, 'm'), 9);
  assert.equal(convertDisplayToMeters(9, 'm'), 9);

  assert.equal(normalizeDistanceUnit('ft'), 'ft');
  assert.equal(normalizeDistanceUnit('FEET'), 'ft');
  assert.equal(normalizeDistanceUnit('英尺'), 'ft');
  assert.equal(normalizeDistanceUnit('m'), 'm');
  assert.equal(normalizeDistanceUnit('invalid'), 'm');
});

test('formatDistance and ruler/geometry helpers format both m and ft cleanly', () => {
  assert.equal(formatDistance(9, 'm'), '9 m');
  assert.equal(formatDistance(9, 'ft'), '30 ft');
  assert.equal(formatDistance(1.5, 'ft'), '5 ft');
  assert.equal(formatDistance(4.5, 'm'), '4.5 m');
  assert.equal(formatDistance(1250, 'm'), '1.25 km');
  assert.equal(formatDistance(36, 'ft'), '120 ft');
  assert.equal(formatDistance(9, 'm', { style: 'zh' }), '9米');
  assert.equal(formatDistance(9, 'ft', { style: 'zh' }), '30英尺');

  assert.equal(formatRulerDistance(37.44, 'm'), '37.4 m');
  assert.equal(formatRulerDistance(9, 'ft'), '30 ft');
  assert.equal(formatRulerDistance(1234, 'm'), '1.23 km');

  // 向后兼容 geometry.formatDistance 单参中文米/公里输出
  assert.equal(formatGeometryDistance(500), '500米');
  assert.equal(formatGeometryDistance(1250), '1.25公里');
  assert.equal(formatGeometryDistance(9, 'ft'), '30 ft');

  assert.throws(() => formatDistance(-1, 'm'), RangeError);
  assert.throws(() => formatDistance(NaN, 'ft'), TypeError);
});

test('distance readout sees fresh scene units without cloning the runtime on every patch', () => {
  const api = { getState() { assert.fail('unexpected full state copy'); } };
  const world = { activeSceneId: 'a', settings: { distanceUnit: 'm' },
    scenes: [{ id: 'a', settings: { distanceUnit: 'ft' } }, { id: 'b' }] };
  registerRuntimeStateReader(api, () => ({ preferences: { worldV2: world } }));
  assert.equal(resolveActiveDistanceUnit(api), 'ft');
  world.activeSceneId = 'b';
  assert.equal(resolveActiveDistanceUnit(api), 'm');
  api.measurement = { getUnit: () => 'ft' };
  assert.equal(resolveActiveDistanceUnit(api), 'ft');
  assert.equal(resolveActiveDistanceUnit(null), 'm');
});

test('world and scene settings support distanceUnit m/ft switching while keeping default m', () => {
  const mapPackage = createMinimalReferencePackage();
  const baseState = createInitialState(mapPackage);
  const world = createWorldV2FromRuntimeState(baseState, {
    mapPackage,
    ruleset: infiniteHorrorRuleset,
    worldId: 'w-units',
    worldName: 'Units World',
  });
  let state = projectWorldV2ToRuntimeState(baseState, world, { mapPackage, ruleset: infiniteHorrorRuleset });

  // 默认规则不指定时为 'm'
  assert.equal(resolveActiveDistanceUnit({ getState: () => state, ruleset: infiniteHorrorRuleset }), 'm');

  // World 设置切换为 'ft'
  const patchedWorld = applyWorldOperations(state, [{
    type: 'world.settings.patch',
    payload: { patch: { distanceUnit: 'ft' } },
  }], { ruleset: infiniteHorrorRuleset, mapPackage });
  state = patchedWorld.state;
  assert.equal(state.preferences.worldV2.settings.distanceUnit, 'ft');
  assert.equal(resolveActiveDistanceUnit({ getState: () => state, ruleset: infiniteHorrorRuleset }), 'ft');

  // Scene 级覆盖为 'm'
  const sceneId = state.preferences.worldV2.activeSceneId;
  const patchedScene = applyWorldOperations(state, [{
    type: 'scene.settings.patch',
    payload: { sceneId, patch: { distanceUnit: 'm' } },
  }], { ruleset: infiniteHorrorRuleset, mapPackage });
  assert.equal(patchedScene.state.preferences.worldV2.scenes[0].settings.distanceUnit, 'm');
  assert.equal(resolveActiveDistanceUnit({ getState: () => patchedScene.state, ruleset: infiniteHorrorRuleset }), 'm');

  // 非法单位必须拒绝
  assert.throws(() => applyWorldOperations(state, [{
    type: 'world.settings.patch',
    payload: { patch: { distanceUnit: 'yards' } },
  }], { ruleset: infiniteHorrorRuleset, mapPackage }), err => err.code === 'world_setting_invalid');
});
