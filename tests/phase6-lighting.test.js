import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_AMBIENT_MODE,
  DEFAULT_LIGHT_COLOR,
  DEFAULT_MAX_VISION_METERS,
  LIGHT_PRESETS,
  canUserControlLight,
  formatLightPresetLabel,
  normalizeSceneLight,
  resolveLightDisplayRadius,
  resolveLightRadiusMeters,
  resolveSceneAmbientMode,
  resolveSceneDefaultMaxVisionMeters,
  resolveTokenMaxVisionMeters,
} from '../src/vision/lighting-model.js';
import {
  computeCachedLightPolygons,
  computeVisibilityPolygon,
  getStaticLightCacheStats,
  isPointVisibleInFvttLighting,
  buildLightSpillRenderData,
  resetStaticLightCacheStats,
} from '../src/vision/lighting-composer.js';
import {
  collectEffectiveObservers,
  createAffiliationTokenDraft,
  extinguishActorLightByItemId,
  isTargetVisibleToObservers,
  resolveObserverLights,
  resolveTokenVision,
  syncInventoryItemLight,
} from '../src/vision/token-vision.js';
import { deriveSceneLightSources, deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { normalizeWorldV2 } from '../src/world/model.js';
import { assertPersistedWorldV2 } from '../src/world/validation.js';
import { undoLastSceneEvent, commitProgressiveDamageEvent, createInitialState, deriveSceneState } from '../src/engine/state.js';
import { projectStateForAudience } from '../src/vision/audience.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { createMcpRuntime } from '../mcp/src/runtime.mjs';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { computeRoofPeekPolygons } from '../src/engine/floors.js';
import { listSceneWindows, resolveWindowTraversal } from '../src/interaction/window-authority.js';
import { createNavigationGrid, NAVIGATION_CELL_FLAGS } from '../src/engine/navigation.js';

function baseWorld({ lights = [], lighting = undefined, defaultMaxVisionMeters = undefined, featureStates = {}, sceneEvents = [] } = {}) {
  const scene = {
    id: 'scene-test',
    name: 'Test Scene',
    mapPackage: { id: 'map-test', version: '1.0.0' },
    tokens: [
      { id: 'tok-pc', actorId: 'act-pc', actorLink: true, placement: 'map', x: 10, y: 10, diameterMeters: 1, elevationMeters: 0, controllerUserIds: ['u-p1'], visibility: { mode: 'public', userIds: [] }, vision: { enabled: true } },
      { id: 'tok-enemy', actorId: 'act-enemy', actorLink: true, placement: 'map', x: 20, y: 10, diameterMeters: 1, elevationMeters: 0, visibility: { mode: 'public', userIds: [] }, vision: { enabled: true } },
    ],
    markers: [],
    attackAreas: [],
    sceneEvents,
    featureStates,
    occlusionShapes: [],
    fog: { schemaVersion: 1, exploredByParty: {} },
    settings: { gridVisible: true, lineOfSightEnabled: true },
    ...(lights !== undefined ? { lights } : {}),
    ...(lighting !== undefined ? { lighting } : {}),
    ...(defaultMaxVisionMeters !== undefined ? { defaultMaxVisionMeters } : {}),
  };
  return {
    schemaVersion: 4,
    id: 'w-p6',
    name: 'Phase 6 Test World',
    ruleset: { id: 'infinite-horror', version: '1.0.0' },
    activeSceneId: 'scene-test',
    actors: [
      { id: 'act-pc', name: 'Hero', type: 'pc', partyId: 'party-1', system: {} },
      { id: 'act-enemy', name: 'Goblin', type: 'monster', partyId: null, system: {} },
    ],
    statusDefinitions: [],
    journals: [],
    scenes: [scene],
  };
}

function wallWithWindowMap() {
  return {
    id: 'map-test',
    version: '1.0.0',
    width: 30,
    height: 20,
    metersPerUnit: 1,
    features: [
      {
        id: 'wall-south',
        name: '南墙',
        category: 'wall',
        layer: 'L4',
        geometry: { type: 'polygon', points: [[0, 9.5], [30, 9.5], [30, 10.5], [0, 10.5]] },
        capabilities: {
          navigation: { blocks: true, blockingHeightMeters: 3.5, passableWhenDestroyed: true },
          vision: { occluder: true, blockingHeightMeters: 3.5 },
        },
      },
      {
        id: 'win-south',
        name: '南窗',
        kind: 'window',
        category: 'window',
        layer: 'L4',
        blocksMovement: true,
        blocksLight: false,
        blocksVision: false,
        geometry: { type: 'polygon', points: [[9, 9.5], [12, 9.5], [12, 10.5], [9, 10.5]] },
        capabilities: {
          navigation: { blocks: true, blockingHeightMeters: 2.4, passableWhenDestroyed: true },
          vision: { occluder: false, blocksLight: false, blocksVision: false, blockingHeightMeters: 2.4 },
        },
        interaction: {
          kind: 'window',
          hostFeatureId: 'wall-south',
          initialState: { shuttered: false },
        },
      },
    ],
  };
}

test('1. 光源预设档位（弱2/4格 / 中4/8格 / 强6/12格 / 自定义）与房间单位换算', () => {
  assert.equal(resolveLightRadiusMeters('weak'), 6.0);
  assert.equal(resolveLightRadiusMeters('normal'), 12.0);
  assert.equal(resolveLightRadiusMeters('strong'), 18.0);
  assert.equal(resolveLightRadiusMeters('custom', 6.2), 6.2);
  assert.equal(LIGHT_PRESETS.weak, 6.0);
  assert.equal(LIGHT_PRESETS.normal, 12.0);
  assert.equal(LIGHT_PRESETS.strong, 18.0);
  assert.equal(resolveLightDisplayRadius(1.5, 'ft'), '5 ft');
  assert.equal(resolveLightDisplayRadius(3.0, 'ft'), '10 ft');
  assert.equal(resolveLightDisplayRadius(4.5, 'ft'), '15 ft');
  assert.equal(resolveLightDisplayRadius(3.0, 'm'), '3 m');
  assert.equal(formatLightPresetLabel('weak', 6.0, 'cell'), '弱 2/4格');
  assert.equal(formatLightPresetLabel('normal', 12.0, 'cell'), '中 4/8格');
  assert.equal(formatLightPresetLabel('strong', 18.0, 'cell'), '强 6/12格');
  assert.equal(formatLightPresetLabel('custom', 6.0, 'cell', 3.0), '自定义 2/4格');

  const normalized = normalizeSceneLight({ id: 'l1', x: 5, y: 6, preset: 'strong' });
  assert.equal(normalized.floorId, 'L4-1');
  assert.equal(normalized.brightRadiusMeters, 9.0);
  assert.equal(normalized.dimRadiusMeters, 18.0);
  assert.equal(normalized.radiusMeters, 18.0);
  assert.equal(normalized.state, 'lit');
  assert.equal(normalized.color, DEFAULT_LIGHT_COLOR);

  // Legacy compatibility: radiusMeters only -> dimRadiusMeters=radiusMeters, brightRadiusMeters=0.5*radiusMeters
  const legacy = normalizeSceneLight({ id: 'l-old', x: 1, y: 2, radiusMeters: 5.0 });
  assert.equal(legacy.dimRadiusMeters, 5.0);
  assert.equal(legacy.brightRadiusMeters, 2.5);
});

test('2. 向后兼容 World schema 4 与 ambientMode=bright 默认零回归', () => {
  const legacyWorld = baseWorld({ lights: undefined });
  delete legacyWorld.scenes[0].lights;
  const normalized = normalizeWorldV2(legacyWorld, { mapPackage: wallWithWindowMap(), ruleset: infiniteHorrorRuleset });
  assertPersistedWorldV2(normalized);
  assert.equal(normalized.schemaVersion, 4);
  assert.equal(resolveSceneAmbientMode(normalized.scenes[0]), DEFAULT_AMBIENT_MODE);
  assert.equal(resolveSceneDefaultMaxVisionMeters(normalized.scenes[0]), DEFAULT_MAX_VISION_METERS);
  assert.equal(resolveTokenMaxVisionMeters({ id: 't1' }, normalized.scenes[0]), 18);
  assert.equal(resolveTokenMaxVisionMeters({ id: 't1', maxVisionMeters: 9 }, normalized.scenes[0]), 9);
  assert.equal(DEFAULT_AMBIENT_MODE, 'bright');
});

test('3. 实墙挡光 + 窗户透光外溢 + shuttered 关窗板挡光 + 破坏后重新透光', () => {
  const map = wallWithWindowMap();
  const indoorLight = { x: 10.5, y: 8.0, elevationMeters: 0 };
  const outsideBehindWindow = { x: 10.5, y: 12.0, elevationMeters: 0 };
  const outsideBehindWall = { x: 20.0, y: 12.0, elevationMeters: 0 };

  // 未关窗板：实墙挡光，窗户透光外溢！
  const occOpen = deriveVisionOccluders(map, { featureStates: {}, sceneEvents: [] }, deriveSceneState([]));
  assert.equal(inspectLineOfSight({ from: indoorLight, to: outsideBehindWindow, occluders: occOpen }).clear, true, '光线应透过未关窗板的窗户射出墙外');
  assert.equal(inspectLineOfSight({ from: indoorLight, to: outsideBehindWall, occluders: occOpen }).clear, false, '实墙必须严格挡光');

  // 关窗板 shuttered: true -> 窗户同墙体一样挡光挡视线
  const occShuttered = deriveVisionOccluders(map, { featureStates: { 'win-south': { shuttered: true } }, sceneEvents: [] }, deriveSceneState([]));
  assert.equal(inspectLineOfSight({ from: indoorLight, to: outsideBehindWindow, occluders: occShuttered }).clear, false, '关窗板时窗户必须严格挡光');

  // 关窗板的窗户被破坏 -> 强制重新透光透视
  const destroyedEvents = [{ id: 'evt-1', type: 'damage', objectIds: ['win-south'], clipHits: [] }];
  const occDestroyed = deriveVisionOccluders(map, { featureStates: { 'win-south': { shuttered: true } }, sceneEvents: destroyedEvents }, deriveSceneState(destroyedEvents));
  assert.equal(inspectLineOfSight({ from: indoorLight, to: outsideBehindWindow, occluders: occDestroyed }).clear, true, '窗户被破坏后即使原本 shuttered 也必须透光透视');

  // 破坏前后光照多边形外溢面积差异：窗板打开时 P(L_i) 能延伸到 y > 10.5
  const polyOpen = computeVisibilityPolygon({ source: indoorLight, radiusUnits: 6, occluders: occOpen, metersPerUnit: 1 });
  const polyShuttered = computeVisibilityPolygon({ source: indoorLight, radiusUnits: 6, occluders: occShuttered, metersPerUnit: 1 });
  assert.ok(polyOpen.some(([, y]) => y > 11.5), '透光时室内光束应溢出到窗外地面');
  assert.ok(polyShuttered.every(([, y]) => y <= 9.6), '关窗板时室内光束严禁漏出窗外');
});

test('4. FVTT 无遮挡见光视野与 maxVisionMeters 截断 + 闭合屋顶不吞窗外溢光', () => {
  const map = wallWithWindowMap();
  const occ = deriveVisionOccluders(map, { featureStates: {}, sceneEvents: [] }, deriveSceneState([]));
  const lights = [
    { id: 'l-outside', x: 20, y: 14, elevationMeters: 0, radiusMeters: 3.0, rangeMeters: 3.0, state: 'lit', enabled: true },
    { id: 'l-hidden', x: 20, y: 5, elevationMeters: 0, radiusMeters: 4.5, rangeMeters: 4.5, state: 'lit', enabled: true },
  ];
  const observer = { x: 10, y: 14, elevationMeters: 0 };

  // 无遮挡处远处点灯处（距离 10m <= maxVisionMeters 18m）：暗房内依然可见！
  assert.equal(isPointVisibleInFvttLighting({
    observer, target: { x: 20, y: 14, elevationMeters: 0 },
    ambientMode: 'dark', lights, occluders: occ, metersPerUnit: 1, maxVisionMeters: 18,
  }), true);

  // 超出 maxVisionMeters（8m < 10m）即使目标亮灯也不可见！
  assert.equal(isPointVisibleInFvttLighting({
    observer, target: { x: 20, y: 14, elevationMeters: 0 },
    ambientMode: 'dark', lights, occluders: occ, metersPerUnit: 1, maxVisionMeters: 8,
  }), false);

  // 墙后暗/亮目标（被实墙隔断 V_los）不可见！
  assert.equal(isPointVisibleInFvttLighting({
    observer, target: { x: 20, y: 5, elevationMeters: 0 },
    ambientMode: 'dark', lights, occluders: occ, metersPerUnit: 1, maxVisionMeters: 18,
  }), false);

  // 暗处无人照明且超过自身视野的目标不可见
  assert.equal(isPointVisibleInFvttLighting({
    observer, target: { x: 15, y: 14, elevationMeters: 0 },
    ambientMode: 'dark', lights, occluders: occ, metersPerUnit: 1, maxVisionMeters: 18,
  }), false);

  // bright 模式下只要在 V_los 与 maxVisionMeters 内均可见（老地图零回归）
  assert.equal(isPointVisibleInFvttLighting({
    observer, target: { x: 15, y: 14, elevationMeters: 0 },
    ambientMode: 'bright', lights: [], occluders: occ, metersPerUnit: 1, maxVisionMeters: 18,
  }), true);

  // 闭合屋顶时室内光源的 P(L_i) 依然参与渲染（不被粗暴剔除），且携带 closedRoofPolygons 供 SVG mask 抠除室内
  const spillData = buildLightSpillRenderData({
    observer,
    maxVisionMeters: 18,
    lights: [{ id: 'l-in', x: 10.5, y: 8, elevationMeters: 0, rangeMeters: 5, state: 'lit' }],
    occluders: occ,
    metersPerUnit: 1,
    floorId: 'L4-1',
    closedRoofPolygons: [[[0, 0], [30, 0], [30, 10], [0, 10]]],
    ambientMode: 'dark',
  });
  assert.equal(spillData.lightPolygons.length, 1);
  assert.ok(spillData.lightPolygons[0].polygon.some(([, y]) => y > 11), '闭合屋顶下窗外溢光扇形必须保留');
  assert.equal(spillData.closedRoofPolygons.length, 1);

  // 增量缓存验证：同输入二次调用返回相同 polygon 引用
  const cachedA = computeCachedLightPolygons({ lights: [lights[0]], occluders: occ, metersPerUnit: 1, floorId: 'L4-1' });
  const cachedB = computeCachedLightPolygons({ lights: [lights[0]], occluders: occ, metersPerUnit: 1, floorId: 'L4-1' });
  assert.equal(cachedA[0].polygon, cachedB[0].polygon);
});

test('5. 权威操作、批量开关、权限隔离与 destroyed 不可直接点亮', () => {
  const map = wallWithWindowMap();
  const state0 = { preferences: { worldV2: baseWorld() }, markers: [], attackAreas: [], sceneEvents: [] };
  const ctxGm = { mapForScene: () => map, ruleset: infiniteHorrorRuleset, source: { role: 'gm', userId: 'gm' } };
  const ctxP1 = { mapForScene: () => map, ruleset: infiniteHorrorRuleset, source: { role: 'player', userId: 'u-p1' } };
  const ctxP2 = { mapForScene: () => map, ruleset: infiniteHorrorRuleset, source: { role: 'player', userId: 'u-p2' } };

  // GM 放置光源 & 玩家放置光源
  let res = applyWorldOperations(state0, [
    { type: 'light.place', payload: { sceneId: 'scene-test', light: { id: 'l-gm', x: 5, y: 5, preset: 'weak' } } },
    { type: 'light.place', payload: { sceneId: 'scene-test', light: { id: 'l-p1', x: 10, y: 12, preset: 'normal' } } },
  ], ctxGm);
  assert.equal(res.results[0].sceneId, 'scene-test');

  res = applyWorldOperations(res.state, [
    { type: 'light.place', payload: { sceneId: 'scene-test', light: { id: 'l-p1-own', x: 11, y: 12, preset: 'strong' } } },
  ], ctxP1);
  const p1Own = res.state.preferences.worldV2.scenes[0].lights.find(l => l.id === 'l-p1-own');
  assert.equal(p1Own.createdByRole, 'player');
  assert.equal(p1Own.ownerId, 'u-p1');
  assert.equal(canUserControlLight(p1Own, { role: 'player', userId: 'u-p1' }), true);
  assert.equal(canUserControlLight(p1Own, { role: 'player', userId: 'u-p2' }), false);

  // 玩家不能操作 GM 光源或其他玩家光源
  assert.throws(() => applyWorldOperations(res.state, [
    { type: 'light.update', payload: { sceneId: 'scene-test', lightId: 'l-gm', patch: { state: 'extinguished' } } },
  ], ctxP1), /owner or GM|Permission denied/i);
  assert.throws(() => applyWorldOperations(res.state, [
    { type: 'light.remove', payload: { sceneId: 'scene-test', lightId: 'l-p1-own' } },
  ], ctxP2), /Permission denied/i);

  // 批量开关 + 改档位 + 毁灭
  res = applyWorldOperations(res.state, [
    { type: 'light.update', payload: { sceneId: 'scene-test', lightIds: ['l-gm', 'l-p1'], patch: { state: 'extinguished', preset: 'custom', radiusMeters: 5.5 } } },
  ], ctxGm);
  const sceneAfterBatch = res.state.preferences.worldV2.scenes[0];
  assert.equal(sceneAfterBatch.lights.find(l => l.id === 'l-gm').state, 'extinguished');
  assert.equal(sceneAfterBatch.lights.find(l => l.id === 'l-p1').radiusMeters, 5.5);

  res = applyWorldOperations(res.state, [
    { type: 'light.update', payload: { sceneId: 'scene-test', lightId: 'l-p1-own', patch: { state: 'destroyed' } } },
  ], ctxP1);
  // destroyed 光源无法被普通开关点亮（即使 GM 未传 repair: true 也不行）
  assert.throws(() => applyWorldOperations(res.state, [
    { type: 'light.update', payload: { sceneId: 'scene-test', lightId: 'l-p1-own', patch: { state: 'lit' } } },
  ], ctxGm), /Destroyed lights/i);
  // GM 传 repair: true 可以修复并点亮
  res = applyWorldOperations(res.state, [
    { type: 'light.update', payload: { sceneId: 'scene-test', lightId: 'l-p1-own', patch: { state: 'lit', repair: true } } },
  ], ctxGm);
  assert.equal(res.state.preferences.worldV2.scenes[0].lights.find(l => l.id === 'l-p1-own').state, 'lit');

  // GM 修改 ambientMode 与 defaultMaxVisionMeters
  res = applyWorldOperations(res.state, [
    { type: 'scene.settings.patch', payload: { sceneId: 'scene-test', patch: { ambientMode: 'dark', defaultMaxVisionMeters: 12 } } },
  ], ctxGm);
  assert.equal(resolveSceneAmbientMode(res.state.preferences.worldV2.scenes[0]), 'dark');
  assert.equal(resolveSceneDefaultMaxVisionMeters(res.state.preferences.worldV2.scenes[0]), 12);
  // 玩家不可修改 ambientMode
  assert.throws(() => applyWorldOperations(res.state, [
    { type: 'scene.settings.patch', payload: { sceneId: 'scene-test', patch: { ambientMode: 'bright' } } },
  ], ctxP1), /Only GM/i);
});

test('6. 法术破坏毁灭同层光源并支持 Undo 恢复', () => {
  const map = wallWithWindowMap();
  const baseLights = [
    { id: 'l-floor1-hit', x: 10, y: 12, floorId: 'L4-1', elevationMeters: 0, preset: 'normal', radiusMeters: 3, state: 'lit', ownerId: 'gm', createdByRole: 'gm', color: DEFAULT_LIGHT_COLOR },
    { id: 'l-floor2-safe', x: 10, y: 12, floorId: 'L4-2', elevationMeters: 3, preset: 'normal', radiusMeters: 3, state: 'lit', ownerId: 'gm', createdByRole: 'gm', color: DEFAULT_LIGHT_COLOR },
  ];
  const init = { ...createInitialState(map), lights: baseLights };
  const dmg = commitProgressiveDamageEvent(init, {
    id: 'evt-fire-light',
    shape: 'circle',
    origin: { x: 10, y: 12 },
    radius: 2,
    sourceFloorId: 'L4-1',
    zRange: [0, 2.5],
    destructionEnabled: true,
    destructionMode: 'obliterate',
    damageType: 'fire',
  }, map.features, ['wall', 'window', 'terrain'], { floors: [{ id: 'L4-1', baseElevationMeters: 0, zRange: [0, 3] }, { id: 'L4-2', baseElevationMeters: 3, zRange: [3, 6] }] });
  assert.deepEqual(dmg.destroyedLightIds, ['l-floor1-hit']);
  assert.equal(dmg.state.lights.find(l => l.id === 'l-floor1-hit').state, 'destroyed');
  assert.equal(dmg.state.lights.find(l => l.id === 'l-floor2-safe').state, 'lit');

  assert.deepEqual(undoLastSceneEvent(dmg.state).lights, baseLights);
  // Undo 后 deriveSceneState 与 deriveSceneLightSources 自动恢复点亮！
  const withUndo = [...dmg.state.sceneEvents, { id: 'undo-1', type: 'undo', targetEventId: dmg.event.id }];
  assert.deepEqual(deriveSceneState(withUndo).destroyedLightIds, []);
  const sceneLightsAfterDamage = deriveSceneLightSources(map, { lights: baseLights, sceneEvents: dmg.state.sceneEvents });
  assert.equal(sceneLightsAfterDamage.length, 1);
  const sceneLightsAfterUndo = deriveSceneLightSources(map, { lights: baseLights, sceneEvents: withUndo });
  assert.equal(sceneLightsAfterUndo.length, 2);
});

test('7. 边境酒馆示范图已接入真实窗户且 MCP manage_lights / get_map_state 正常工作', async () => {
  const bytes = await readFile(path.resolve('resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap'));
  const tavern = inspectMapArchive(bytes);
  const windows = tavern.data.features.filter(f => f.kind === 'window' || f.category === 'window');
  assert.ok(windows.length >= 3, `边境酒馆应至少有 3 扇窗户，实际为 ${windows.length}`);
  for (const win of windows) {
    assert.equal(win.blocksMovement, true);
    assert.equal(win.blocksLight, false);
    assert.equal(win.blocksVision, false);
    assert.ok(win.interaction?.hostFeatureId);
  }

  let worldSnapshot = {
    worldId: 'w-mcp',
    revision: 1,
    state: { preferences: { worldV2: baseWorld() }, markers: [], attackAreas: [], sceneEvents: [] },
  };
  const mcp = createMcpRuntime({
    getWorld: () => worldSnapshot,
    getMapForScene: () => tavern.data,
    getRuleset: () => infiniteHorrorRuleset,
    commitOperations: async (payload) => {
      const ops = Array.isArray(payload) ? payload : payload.operations;
      const applied = applyWorldOperations(worldSnapshot.state, ops, { mapForScene: () => tavern.data, ruleset: infiniteHorrorRuleset });
      worldSnapshot = { ...worldSnapshot, revision: worldSnapshot.revision + 1, state: applied.state };
      return { revision: worldSnapshot.revision, results: applied.results };
    },
  });
  await mcp.callTool('manage_lights', { action: 'place', lightId: 'm1', x: 10, y: 15, preset: 'weak' });
  await mcp.callTool('manage_lights', { action: 'place', lightId: 'm2', x: 14, y: 15, preset: 'strong' });
  await mcp.callTool('manage_lights', { action: 'toggle', lightIds: ['m1', 'm2'], state: 'extinguished' });
  const mapState = JSON.parse((await mcp.callTool('get_map_state', {})).content[0].text);
  assert.equal(mapState.ambientMode, 'bright');
  assert.equal(mapState.defaultMaxVisionMeters, 18);
  assert.equal(mapState.lights.length, 2);
  assert.ok(mapState.lights.every(l => l.state === 'extinguished'));
  const lights = async args => JSON.parse((await mcp.callTool('manage_lights', args)).content[0].text);
  const toggle = { action: 'toggle', lightId: 'm1' };
  assert.equal((await lights(toggle)).state, 'lit');
  const mixed = await lights({ action: 'toggle', lightIds: ['m1', 'm2'] });
  assert.deepEqual(mixed.lightStates, [{ id: 'm1', state: 'extinguished' }, { id: 'm2', state: 'lit' }]);
  assert.equal(mixed.state, undefined);
  await assert.rejects(lights({ ...toggle, state: 'destroyed' }), { code: 'invalid_argument' });
  await lights({ action: 'destroy', lightId: 'm1' });
  await assert.rejects(lights(toggle), { code: 'light_destroyed' });
  await lights({ action: 'repair', lightId: 'm1' });
  const batch = await mcp.callTool('execute_operations', {
    calls: [1, 2].map(() => ({ tool: 'manage_lights', arguments: toggle })),
  });
  assert.deepEqual(JSON.parse(batch.content[0].text).steps.map(s => s.state), ['extinguished', 'lit']);
});

test('8. audience.js 暗房模式下敌方棋子可见性同步遵循 FVTT 无遮挡见光合成', () => {
  const map = wallWithWindowMap();
  const world = baseWorld({
    lighting: { ambientMode: 'dark' },
    defaultMaxVisionMeters: 18,
    lights: [],
  });
  // pc at (10,14), enemy at (20,14) outside wall in dark with no lights -> hidden
  world.scenes[0].tokens[0].x = 10; world.scenes[0].tokens[0].y = 14;
  world.scenes[0].tokens[1].x = 20; world.scenes[0].tokens[1].y = 14;
  const rawDark = { preferences: { worldV2: world }, markers: [], attackAreas: [], sceneEvents: [] };
  const projDark = projectStateForAudience(rawDark, {
    role: 'player', userId: 'u-p1', user: { ownership: { 'act-pc': 'owner' } },
    visionSourceTokenId: 'tok-pc', mapPackage: map, ruleset: infiniteHorrorRuleset,
  });
  assert.ok(!projDark.preferences.worldV2.scenes[0].tokens.some(t => t.id === 'tok-enemy'), '无光暗处敌方棋子应不可见');

  // 给敌人旁边点一盏普通灯 -> 敌人立刻可见！
  world.scenes[0].lights = [{ id: 'l-enemy', x: 20, y: 15, floorId: 'L4-1', elevationMeters: 0, preset: 'normal', radiusMeters: 3, state: 'lit', ownerId: 'gm', createdByRole: 'gm', color: '#ffcf7a' }];
  const projLit = projectStateForAudience(rawDark, {
    role: 'player', userId: 'u-p1', user: { ownership: { 'act-pc': 'owner' } },
    visionSourceTokenId: 'tok-pc', mapPackage: map, ruleset: infiniteHorrorRuleset,
  });
  assert.ok(projLit.preferences.worldV2.scenes[0].tokens.some(t => t.id === 'tok-enemy'), '亮灯照亮的敌方棋子在 V_los 内应可见');
});

test('9. Phase 6.1：透明窗/敞开门触发屋顶局部 Peek 挖空；transparent:false 与 shuttered:true 严密屏蔽透视', () => {
  const map = wallWithWindowMap();
  const roofZones = [{ id: 'z1', floorId: 'L4-roof', revealsFloorId: 'L4-1', polygon: [[0, 0], [30, 0], [30, 10], [0, 10]] }];
  const observer = { x: 10.5, y: 11.6, elevationMeters: 0 };

  // 透明且未关窗板：视线透过南窗进入室内，computeRoofPeekPolygons 生成局部扇形挖空
  const occTransparent = deriveVisionOccluders(map, { featureStates: {}, sceneEvents: [] }, deriveSceneState([]));
  const vLosOpen = computeVisibilityPolygon({ source: observer, radiusUnits: 12, occluders: occTransparent, metersPerUnit: 1 });
  const peekOpen = computeRoofPeekPolygons({ mapPackage: map, zones: roofZones, hiddenZoneIds: new Set(), visibilityPolygons: [vLosOpen] });
  assert.ok(peekOpen.length >= 1, '透明窗应触发屋顶局部 Peek 挖空');
  // 墙角 (1, 1) 远远在扇形外（未泄密）：检查 peek 环不会覆盖 x=1 处墙角
  const peekXs = peekOpen.flatMap(p => p.rings[0].map(([x]) => x));
  assert.ok(Math.min(...peekXs) > 2 && Math.max(...peekXs) < 28, 'Peek 挖空应局限于窗户视线扇形，不得泄露两侧墙角');

  // transparent: false -> 严密挡光挡视线，Peek 挖空为空
  const occOpaque = deriveVisionOccluders(map, { featureStates: { 'win-south': { transparent: false } }, sceneEvents: [] }, deriveSceneState([]));
  const vLosOpaque = computeVisibilityPolygon({ source: observer, radiusUnits: 12, occluders: occOpaque, metersPerUnit: 1 });
  const peekOpaque = computeRoofPeekPolygons({ mapPackage: map, zones: roofZones, hiddenZoneIds: new Set(), visibilityPolygons: [vLosOpaque] });
  assert.equal(peekOpaque.length, 0, 'transparent: false 时严禁透视屋顶');

  // shuttered: true -> 严密挡光挡视线，Peek 挖空为空
  const occShuttered = deriveVisionOccluders(map, { featureStates: { 'win-south': { shuttered: true } }, sceneEvents: [] }, deriveSceneState([]));
  const vLosShuttered = computeVisibilityPolygon({ source: observer, radiusUnits: 12, occluders: occShuttered, metersPerUnit: 1 });
  const peekShuttered = computeRoofPeekPolygons({ mapPackage: map, zones: roofZones, hiddenZoneIds: new Set(), visibilityPolygons: [vLosShuttered] });
  assert.equal(peekShuttered.length, 0, 'shuttered: true 时严禁透视屋顶');

  // 破坏后强制 transparent: true 重新恢复透视
  const dmgEvents = [{ id: 'e-break-win', type: 'damage', objectIds: ['win-south'], clipHits: [] }];
  const occBroken = deriveVisionOccluders(map, { featureStates: { 'win-south': { transparent: false, shuttered: true } }, sceneEvents: dmgEvents }, deriveSceneState(dmgEvents));
  const vLosBroken = computeVisibilityPolygon({ source: observer, radiusUnits: 12, occluders: occBroken, metersPerUnit: 1 });
  const peekBroken = computeRoofPeekPolygons({ mapPackage: map, zones: roofZones, hiddenZoneIds: new Set(), visibilityPolygons: [vLosBroken] });
  assert.ok(peekBroken.length >= 1, '窗户破坏后应强制 transparent: true 恢复透视');
});

test('10. Phase 6.1：翻窗进出 window.traverse 权威校验、封死拦截、普通寻路隔离与 MCP traverse_window', async () => {
  const map = {
    ...wallWithWindowMap(),
    floors: [
      { id: 'L4-1', kind: 'floor', floorIndex: 0, baseElevationMeters: 0, zRange: [0, 3], defaultVisible: true },
      { id: 'L4-roof', kind: 'roof', isRoof: true, floorIndex: 1, baseElevationMeters: 3, roofAutoHideZones: [{ id: 'z1', polygon: [[0, 0], [30, 0], [30, 10], [0, 10]], revealsFloorId: 'L4-1' }] },
    ],
  };
  const winFeature = map.features.find(f => f.id === 'win-south');

  // 普通步行寻路严禁直接穿行未破坏窗户（cellFlags 接收整数 1m 网格坐标；win-south 覆盖 y: 9.5..10.5, x: 9..12 -> cell (10, 9) 中心在 (10.5, 9.5)）
  const nav = createNavigationGrid(map, { sceneEvents: [], featureStates: {} });
  assert.equal((nav.cellFlags({ x: 10, y: 9 }) & NAVIGATION_CELL_FLAGS.blocked) !== 0, true, '未破坏窗户在普通步行寻路中必须不可直接穿行');
  const navBroken = createNavigationGrid(map, { destroyedObjectIds: ['win-south', 'wall-south'], clipHits: [], craterRegions: [] });
  assert.equal((navBroken.cellFlags({ x: 10, y: 9 }) & NAVIGATION_CELL_FLAGS.blocked) !== 0, false, '被破坏窗户与墙洞后应允许步行穿过');

  // 贴近窗户 <= 1.8m：允许翻窗进入室内
  const world = baseWorld();
  world.scenes[0].tokens[0].x = 10.5;
  world.scenes[0].tokens[0].y = 11.4;
  const state0 = { preferences: { worldV2: world }, markers: [], attackAreas: [], sceneEvents: [] };
  const ctxP1 = { mapForScene: () => map, ruleset: infiniteHorrorRuleset, source: { role: 'player', userId: 'u-p1' } };

  const traversed = applyWorldOperations(state0, [
    { type: 'window.traverse', payload: { sceneId: 'scene-test', featureId: 'win-south', tokenId: 'tok-pc' } },
  ], ctxP1);
  assert.equal(traversed.results[0].direction, 'enter');
  const movedTok = traversed.state.preferences.worldV2.scenes[0].tokens[0];
  assert.ok(movedTok.y < 9.5, `翻窗进入后应落到室内 (y < 9.5)，实际 y=${movedTok.y}`);

  // 距离过远 (> 1.8m) 玩家被拦截
  const farState = structuredClone(state0);
  farState.preferences.worldV2.scenes[0].tokens[0].y = 15.0;
  assert.throws(() => applyWorldOperations(farState, [
    { type: 'window.traverse', payload: { sceneId: 'scene-test', featureId: 'win-south', tokenId: 'tok-pc' } },
  ], ctxP1), /距离窗户过远|window_out_of_range/);

  // climbable: false (铁栏/封死窗) 拦截翻越；破坏后强制 climbable: true
  const barredState = structuredClone(state0);
  barredState.preferences.worldV2.scenes[0].featureStates = { 'win-south': { climbable: false } };
  assert.equal(resolveWindowTraversal({
    scene: barredState.preferences.worldV2.scenes[0],
    token: barredState.preferences.worldV2.scenes[0].tokens[0],
    feature: winFeature,
    mapPackage: map,
    source: { role: 'player' },
  }).valid, false);
  barredState.preferences.worldV2.scenes[0].sceneEvents = [{ id: 'e-bar', type: 'damage', objectIds: ['win-south'], clipHits: [] }];
  assert.equal(resolveWindowTraversal({
    scene: barredState.preferences.worldV2.scenes[0],
    token: barredState.preferences.worldV2.scenes[0].tokens[0],
    feature: winFeature,
    mapPackage: map,
    source: { role: 'player' },
  }).valid, true);

  // 绑定 cross-scene portal 的窗户识别为 kind: 'portal'
  const portalWin = { ...winFeature, portal: { targetSceneId: 'scene-interior', spawnPointId: 'spawn_window_1' } };
  const portalRes = resolveWindowTraversal({
    scene: state0.preferences.worldV2.scenes[0],
    token: state0.preferences.worldV2.scenes[0].tokens[0],
    feature: portalWin,
    mapPackage: map,
    source: { role: 'player' },
  });
  assert.equal(portalRes.kind, 'portal');
  assert.equal(portalRes.portal.spawnPointId, 'spawn_window_1');

  // MCP get_map_state 返回 windows[] 且 traverse_window 可执行
  let snap = { worldId: 'w-win', revision: 1, state: state0 };
  const mcp = createMcpRuntime({
    getWorld: () => snap,
    getMapForScene: () => map,
    getRuleset: () => infiniteHorrorRuleset,
    commitOperations: async (payload) => {
      const ops = Array.isArray(payload) ? payload : payload.operations;
      const applied = applyWorldOperations(snap.state, ops, { mapForScene: () => map, ruleset: infiniteHorrorRuleset });
      snap = { ...snap, revision: snap.revision + 1, state: applied.state };
      return { revision: snap.revision, results: applied.results };
    },
  });
  const mState = JSON.parse((await mcp.callTool('get_map_state', {})).content[0].text);
  assert.equal(mState.windows.length, 1);
  assert.equal(mState.windows[0].transparent, true);
  assert.equal(mState.windows[0].climbable, true);
  assert.equal(listSceneWindows(state0.preferences.worldV2.scenes[0], map)[0].shuttered, false);

  for (const shuttered of [true, false]) {
    const result = await mcp.callTool('set_window_shutter', { featureId: 'win-south', shuttered });
    assert.ok(!result.isError, result.content[0].text);
    const state = JSON.parse((await mcp.callTool('get_map_state', {})).content[0].text);
    assert.equal(state.windows[0].shuttered, shuttered);
  }
  const mTrav = JSON.parse((await mcp.callTool('traverse_window', { featureId: 'win-south', tokenId: 'tok-pc' })).content[0].text);
  assert.equal(mTrav.direction, 'enter');
});

test('11. Phase 6.2：灯具素材 defaultLight 强绑定与破坏灯具连带熄灯 + Undo 恢复', async () => {
  const index = JSON.parse(await readFile(path.resolve('素材库/资源索引.json'), 'utf8'));
  const fixtureIds = [
    'se-l4-song-lantern-stand',
    'se-l4-song-brazier-bronze',
    'cf-l4-tavern-hearth-stone',
    'cf-l4-nightstand-candle',
    'cf-l4-candelabra-torch',
  ];
  for (const id of fixtureIds) {
    const entry = index.resources.find(r => r.id === id);
    assert.ok(entry, `索引中缺少灯具素材 ${id}`);
    assert.ok(entry.defaultLight && typeof entry.defaultLight === 'object', `${id} 必须包含 defaultLight`);
    assert.ok(entry.defaultLight.brightCells >= 0 && entry.defaultLight.dimCells >= entry.defaultLight.brightCells);
  }

  const map = wallWithWindowMap();
  map.features.push({
    id: 'lamp-stand-1',
    name: '锻铁烛台',
    category: 'prop',
    layer: 'L4',
    mode: 'object',
    geometry: { type: 'polygon', points: [[4, 4], [5, 4], [5, 5], [4, 5]] },
    center: [4.5, 4.5],
    destructible: { enabled: true, maxHp: 20, material: 'stone' },
    capabilities: { destructible: true, navigation: { blocks: true } },
  });
  const boundLight = normalizeSceneLight({
    id: 'auto-light-lamp-stand-1',
    x: 4.5,
    y: 4.5,
    floorId: 'L4-1',
    preset: 'normal',
    state: 'lit',
    attachedFeatureId: 'lamp-stand-1',
    fixtureAssetId: 'cf-l4-candelabra-torch',
  });
  assert.equal(boundLight.attachedFeatureId, 'lamp-stand-1');
  assert.equal(boundLight.fixtureAssetId, 'cf-l4-candelabra-torch');

  // 爆炸范围故意落在灯具贴图边缘但命中 lamp-stand-1：通过 attachedFeatureId 连带毁灭绑定光源
  const init = { ...createInitialState(map), lights: [boundLight] };
  const dmg = commitProgressiveDamageEvent(init, {
    id: 'evt-smash-lamp',
    shape: 'circle',
    origin: { x: 4.05, y: 4.5 },
    radius: 0.4,
    sourceFloorId: 'L4-1',
    destructionEnabled: true,
    destructionMode: 'obliterate',
    damageType: 'bludgeoning',
  }, map.features, ['prop', 'wall', 'window'], { lights: [boundLight] });
  assert.ok(dmg.destroyedLightIds.includes('auto-light-lamp-stand-1'), '破坏灯具 feature 必须连带销毁绑定光源');
  assert.equal(dmg.state.lights[0].state, 'destroyed');

  // Undo 恢复灯具与绑定光源
  const withUndo = [...dmg.state.sceneEvents, { id: 'undo-lamp', type: 'undo', targetEventId: dmg.event.id }];
  assert.deepEqual(deriveSceneState(withUndo).destroyedLightIds, []);
  assert.equal(deriveSceneLightSources(map, { lights: [boundLight], sceneEvents: withUndo }).length, 1);
});

test('12. Phase 6.2：背包照明装备与自定义 lightSource Buff 双向同步', () => {
  const torchItem = {
    id: 'item-torch-1',
    name: '木制火把',
    lightSource: { preset: 'normal', brightCells: 4, dimCells: 8, color: '#ffb357' },
    lightActive: false,
  };
  let actor = { id: 'act-hero', name: '主角', inventory: [torchItem], effects: [] };
  actor = syncInventoryItemLight(actor, torchItem, true);
  assert.equal(actor.inventory[0].lightActive, true);
  assert.equal(actor.effects.length, 1);
  assert.equal(actor.effects[0].lightSource.sourceItemId, 'item-torch-1');
  const carriedLights = resolveObserverLights({
    token: { id: 'tok-hero', actorId: 'act-hero', placement: 'map', x: 5, y: 5, floorId: 'L4-1' },
    actor,
  });
  assert.equal(carriedLights.length, 1);
  assert.equal(carriedLights[0].brightRadiusMeters, 6.0);
  assert.equal(carriedLights[0].dimRadiusMeters, 12.0);

  // GM 在光源图层反向熄灭随身光源 -> 状态与物品同步关闭
  actor = extinguishActorLightByItemId(actor, 'item-torch-1');
  assert.equal(actor.inventory[0].lightActive, false);
  assert.equal(actor.effects.length, 0);
});

test('13. Phase 6.2：可移动火焰附属物 light_construct 权限、不卡位且无独立视野（防透视）', () => {
  const orb = createAffiliationTokenDraft({
    id: 'tok-orb',
    name: '浮动光球',
    ownerActorId: 'act-hero',
    controllerPlayerId: 'u-p1',
    affiliationType: 'light_construct',
    x: 20,
    y: 5,
  });
  assert.equal(orb.affiliationType, 'light_construct');
  assert.equal(orb.blocksMovement, false, '光球/火焰造物默认不得卡位');
  assert.equal(orb.followOnTransition, false, '临时火焰光源默认不随全队切图');
  assert.equal(orb.effects.length, 1);
  assert.ok(orb.effects[0].lightSource);
  assert.equal(orb.effects[0].visionShare, undefined, 'light_construct 严禁默认挂载 visionShare');

  const observers = collectEffectiveObservers({
    actorId: 'act-hero',
    sceneTokens: [
      { id: 'tok-hero', actorId: 'act-hero', placement: 'map', x: 2, y: 2 },
      { ...orb, actorId: 'act-orb', placement: 'map' },
    ],
  });
  assert.equal(observers.length, 1, 'light_construct 不得作为主角远程摄像头');
  assert.equal(observers[0].token.id, 'tok-hero');
});

test('14. Phase 6.2：召唤物挂载 visionShare (add/replace) 独立结算黑暗/昏暗/真视破隐且不串属性给主角', () => {
  const hero = { id: 'tok-hero', actorId: 'act-hero', placement: 'map', x: 2, y: 2 };
  const owlAdd = createAffiliationTokenDraft({
    id: 'tok-owl',
    name: '猫头鹰魔宠',
    ownerActorId: 'act-hero',
    controllerPlayerId: 'u-p1',
    affiliationType: 'summon',
    x: 20,
    y: 2,
    baseVision: { darkvisionCells: 12, lowLight: true, truesightCells: 6 },
    visionShare: { targetActorId: 'act-hero', mode: 'add' },
  });
  owlAdd.actorId = 'act-owl';
  owlAdd.placement = 'map';

  const obsAdd = collectEffectiveObservers({ actorId: 'act-hero', sceneTokens: [hero, owlAdd] });
  assert.equal(obsAdd.length, 2);
  const heroVision = obsAdd.find(o => o.role === 'self').vision;
  const owlVision = obsAdd.find(o => o.role === 'shared_add').vision;
  assert.equal(heroVision.darkvisionCells, 0, '严禁把召唤物的黑暗视觉串加给主角');
  assert.equal(heroVision.truesightCells, 0, '严禁把召唤物的真视串加给主角');
  assert.equal(owlVision.darkvisionCells, 12);
  assert.equal(owlVision.lowLight, true);
  assert.equal(owlVision.truesightCells, 6);

  // replace 模式（附身借眼）：仅取召唤物作为有效观察者
  const owlReplace = {
    ...owlAdd,
    effects: [{ id: 'e-rep', visionShare: { targetActorId: 'act-hero', mode: 'replace' } }],
  };
  const obsRep = collectEffectiveObservers({ actorId: 'act-hero', sceneTokens: [hero, owlReplace] });
  assert.equal(obsRep.length, 1);
  assert.equal(obsRep[0].role, 'shared_replace');

  // 无光黑暗中：猫头鹰真视 6 格（9m）可破隐发现隐身敌人；主角自己看不到
  const hiddenEnemy = { x: 25, y: 2, invisible: true };
  const byHeroOnly = isTargetVisibleToObservers({
    observers: [{ token: hero, role: 'self', vision: resolveTokenVision({ token: hero }) }],
    target: hiddenEnemy,
    ambientMode: 'dark',
    lights: [],
    occluders: [],
  });
  assert.equal(byHeroOnly.visible, false);
  const byUnion = isTargetVisibleToObservers({
    observers: obsAdd,
    target: hiddenEnemy,
    ambientMode: 'dark',
    lights: [],
    occluders: [],
  });
  assert.equal(byUnion.visible, true);
  assert.equal(byUnion.sense, 'truesight');
  assert.equal(byUnion.revealedInvisible, true);
  assert.equal(byUnion.observerRole, 'shared_add');
});

test('15. Phase 6.3：staticLightCache 静态光源缓存命中验证与动态光源按需重算', () => {
  const map = wallWithWindowMap();
  const occluders = deriveVisionOccluders(map, { featureStates: {}, sceneEvents: [] }, deriveSceneState([]));
  const staticLight = { id: 'static-hearth', x: 5, y: 5, floorId: 'L4-1', brightRadiusMeters: 6, dimRadiusMeters: 12, state: 'lit', color: '#ff9e4a' };
  const dynamicTorchA = { id: 'dyn-torch-hero', x: 10, y: 12, floorId: 'L4-1', brightRadiusMeters: 6, dimRadiusMeters: 12, state: 'lit', color: '#ffb357', isBuffLight: true, ownerTokenId: 'tok-hero' };
  const dynamicTorchB = { ...dynamicTorchA, x: 12, y: 14 };

  resetStaticLightCacheStats();
  // 首次计算：静态缓存未命中（miss = 1）
  const r1 = computeCachedLightPolygons({ lights: [staticLight, dynamicTorchA], occluders, metersPerUnit: 1, floorId: 'L4-1' });
  assert.equal(r1.length, 2);
  assert.deepEqual(getStaticLightCacheStats(), { hits: 0, misses: 1 });

  // 角色普通移动导致随身动态光源变化：静态光源缓存必须命中（hits = 1, misses = 1）
  const r2 = computeCachedLightPolygons({ lights: [staticLight, dynamicTorchB], occluders, metersPerUnit: 1, floorId: 'L4-1' });
  assert.equal(r2.length, 2);
  assert.deepEqual(getStaticLightCacheStats(), { hits: 1, misses: 1 });
  // 静态多边形引用复用，动态多边形随位置更新
  assert.equal(r2[0].polygon, r1[0].polygon);
  assert.notEqual(r2[1].polygon, r1[1].polygon);

  // 再次仅变化动态光源/观察者：继续命中静态缓存（hits = 2, misses = 1）
  const r3 = computeCachedLightPolygons({ lights: [staticLight, { ...dynamicTorchB, x: 14 }], occluders, metersPerUnit: 1, floorId: 'L4-1' });
  assert.equal(r3.length, 2);
  assert.deepEqual(getStaticLightCacheStats(), { hits: 2, misses: 1 });
});

test('floor isolation includes dynamic lighting, ordinary sight and borrowed sight', async () => {
  const { isTargetVisibleToObservers } = await import('../src/vision/token-vision.js');
  const observer = { x: 0, y: 0, floorId: 'L4-2' };
  const target = { x: 8, y: 0, floorId: 'L4-2' };
  const lights = [{ id: 'down', x: 8, y: 0, radiusMeters: 10, floorId: 'L4-1' }];
  const observers = [{ token: observer, role: 'shared_replace', vision: { maxVisionMeters: 18 } }];
  assert.equal(isTargetVisibleToObservers({ observers, target, lights, ambientMode: 'dark' }).visible, false);
  assert.equal(isPointVisibleInFvttLighting({ observer, target, lights, ambientMode: 'dark' }), false);
  assert.equal(computeCachedLightPolygons({ lights, floorId: 'L4-2', occluders: [] }).length, 0);
  target.floorId = 'L4-1';
  assert.equal(isPointVisibleInFvttLighting({ observer, target, ambientMode: 'bright' }), false);
  assert.equal(isTargetVisibleToObservers({ observers, target }).visible, false);
});

test('player projection evaluates shared add and replace sight from the pet position', () => {
  const map = wallWithWindowMap();
  const world = baseWorld({ lighting: { ambientMode: 'dark' }, defaultMaxVisionMeters: 18, lights: [] });
  const scene = world.scenes[0];
  const [owner, enemy] = scene.tokens;
  Object.assign(owner, { x: 10, y: 14 });
  Object.assign(enemy, { x: 20, y: 14 });
  const pet = { ...owner, id: 'pet', actorId: 'pet-actor', ownerActorId: owner.actorId,
    affiliationType: 'companion', x: 19, effects: [{ id: 'share', visionShare: { targetActorId: owner.actorId, mode: 'add' } }] };
  world.actors.push({ ...world.actors[0], id: pet.actorId });
  scene.tokens.push(pet);
  const visible = () => projectStateForAudience({ preferences: { worldV2: world }, markers: [], attackAreas: [] }, {
    role: 'player', userId: 'u-p1', user: { ownership: { 'act-pc': 'owner' } },
    visionSourceTokenId: owner.id, mapPackage: map, ruleset: infiniteHorrorRuleset,
  }).preferences.worldV2.scenes[0].tokens.some(token => token.id === enemy.id);
  assert.equal(visible(), true);
  enemy.x = 11;
  assert.equal(visible(), true);
  pet.effects[0].visionShare.mode = 'replace';
  assert.equal(visible(), false);
});

test('legacy inline light instances keep independent sources and normalize idempotently', async () => {
  const { normalizeEntityStatusState } = await import('../src/status/model.js');
  const effects = ['torch-a','torch-b'].map(id => ({ id, name: 'Torch', category: 'buff',
    lightSource: { sourceItemId: id, brightCells: 2, dimCells: 4 } }));
  const state = normalizeEntityStatusState({ actors: [{ id: 'hero', effects }] });
  assert.equal(state.statusDefinitions.length, 2);
  assert.deepEqual(state.actors[0].effects.map(e => e.lightSource.sourceItemId), ['torch-a','torch-b']);
  assert.deepEqual(normalizeEntityStatusState(state).actors, state.actors);
});
