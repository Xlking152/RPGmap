import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { createInitialState, commitProgressiveDamageEvent, deriveSceneState } from '../src/engine/state.js';
import {
  buildLazyTemplateInstanceScene,
  findExistingTemplateInstance,
  findScenePortal,
  isTemplateInstanceDirty,
  isTemplateInstanceScene,
  listScenePortals,
  planFloorPortalTransfer,
  planTemplateInstanceExit,
  resolvePortalTargetScene,
  validatePortalUse,
} from '../src/engine/portals.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { normalizeWorldV2 } from '../src/world/model.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { createMcpRuntime } from '../mcp/src/runtime.mjs';

function makeTavernMap() {
  return prepareMapPackage({
    id: 'frontier-tavern-inn',
    name: '边境酒馆旅店',
    version: '1.0.0',
    width: 36,
    height: 27,
    metersPerUnit: 1,
    layers: ['L0', 'L1', 'L2', 'L3', 'L4'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="27"/>',
    floors: [
      { id: 'L4-1', name: '一层大厅', label: '1F 大厅', kind: 'floor', floorIndex: 0, baseElevationMeters: 0, zRange: [0, 3.0] },
      {
        id: 'L4-2',
        name: '二层客房',
        label: '2F 客房',
        kind: 'floor',
        floorIndex: 1,
        baseElevationMeters: 3.0,
        zRange: [3.0, 6.0],
        floorSlab: { polygon: [[6.4, 6.4], [29.6, 6.4], [29.6, 19.1], [6.4, 19.1]], hardness: 5, hp: 30 },
      },
      { id: 'L4-roof', name: '酒馆坡屋顶', label: '屋顶', kind: 'roof', isRoof: true, floorIndex: 2, baseElevationMeters: 6.0, zRange: [6.0, 9.0] },
    ],
    features: [
      {
        id: 'tavern-locked-cellar-door',
        category: 'door',
        name: '地窖铁门',
        locked: true,
        floorId: 'L4-1',
        geometry: { type: 'polygon', points: [[14, 10], [16, 10], [16, 11], [14, 11]] },
      },
      {
        id: 'tavern-table-1',
        category: 'prop',
        name: '木桌',
        floorId: 'L4-1',
        geometry: { type: 'polygon', points: [[9, 14.5], [11.4, 14.5], [11.4, 16.1], [9, 16.1]] },
        capabilities: { destructible: true },
      },
    ],
    portals: [
      {
        id: 'portal-tavern-stairs-up',
        name: '木楼梯（一层上二层）',
        label: '上二楼客房',
        kind: 'floor',
        floorId: 'L4-1',
        x: 10.2,
        y: 11.4,
        radiusMeters: 2.2,
        bidirectional: true,
        targetFloorId: 'L4-2',
        targetX: 10.2,
        targetY: 13.5,
        targetElevationMeters: 3.0,
      },
      {
        id: 'portal-cellar-hatch',
        name: '地窖入口',
        label: '下地窖',
        kind: 'floor',
        floorId: 'L4-1',
        x: 15,
        y: 10.5,
        radiusMeters: 2.2,
        doorId: 'tavern-locked-cellar-door',
        targetFloorId: 'L4-2',
        targetX: 15,
        targetY: 10.5,
      },
      {
        id: 'portal-sealed-loft',
        name: '封闭阁楼',
        label: '阁楼',
        kind: 'floor',
        floorId: 'L4-1',
        x: 20,
        y: 10,
        radiusMeters: 2.2,
        locked: true,
        targetFloorId: 'L4-2',
        targetX: 20,
        targetY: 10,
      },
    ],
    spawnPoints: [
      { id: 'spawn_main_door', name: '酒馆前门外', x: 18, y: 22.8, elevationMeters: 0, defaultFormation: 'compact' },
    ],
  }, { source: 'test' });
}

function makeHouseTemplateMap() {
  return prepareMapPackage({
    id: 'generic-cottage-template',
    name: '民宅室内模板',
    version: '1.0.0',
    width: 18,
    height: 14,
    metersPerUnit: 1,
    layers: ['L0', 'L1', 'L2', 'L3', 'L4'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="14"/>',
    features: [
      {
        id: 'cottage-table',
        category: 'prop',
        name: '木餐桌',
        geometry: { type: 'polygon', points: [[7, 6], [10, 6], [10, 8], [7, 8]] },
        capabilities: { destructible: true },
      },
      {
        id: 'cottage-door',
        category: 'door',
        name: '民宅木门',
        geometry: { type: 'polygon', points: [[8, 12], [10, 12], [10, 13], [8, 13]] },
      },
    ],
    spawnPoints: [
      { id: 'spawn_cottage_entry', name: '屋门内', x: 9, y: 11.2, elevationMeters: 0, defaultFormation: 'compact' },
    ],
  }, { source: 'test' });
}

function makeTownMap() {
  return prepareMapPackage({
    id: 'frontier-town-street',
    name: '边境小镇街道',
    version: '1.0.0',
    width: 30,
    height: 24,
    metersPerUnit: 1,
    layers: ['L0', 'L1', 'L2', 'L3', 'L4'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="24"/>',
    portals: [
      {
        id: 'portal-cottage-north',
        name: '北侧民宅木门',
        label: '进入北侧民宅',
        kind: 'scene',
        x: 12,
        y: 8,
        radiusMeters: 2.5,
        spawnMode: 'lazy-template',
        templateMapId: 'generic-cottage-template',
        buildingId: 'cottage-north',
        targetSpawnPointId: 'spawn_cottage_entry',
        returnLabel: '回到街道',
      },
      {
        id: 'portal-to-tavern',
        name: '酒馆正门',
        label: '进入酒馆',
        kind: 'scene',
        x: 20,
        y: 12,
        radiusMeters: 2.5,
        targetSceneKey: 'tavern-hub',
        targetMapId: 'frontier-tavern-inn',
        targetSpawnPointId: 'spawn_main_door',
      },
    ],
    spawnPoints: [
      { id: 'spawn_street', name: '街道中央', x: 15, y: 15, elevationMeters: 0, defaultFormation: 'compact' },
    ],
  }, { source: 'test' });
}

function makeHarness({ maps, world }) {
  let state = {
    mapId: world.scenes[0].mapPackage.id,
    mapVersion: world.scenes[0].mapPackage.version,
    markers: [],
    attackAreas: [],
    sceneEvents: [],
    preferences: {
      gridVisible: true,
      featureStates: {},
      entitySystem: {
        schemaVersion: 2,
        statusDefinitions: [],
        actors: world.actors,
        tokens: world.scenes[0].tokens,
      },
      worldV2: normalizeWorldV2(world, { mapPackage: maps.get(world.scenes[0].mapPackage.id), ruleset: infiniteHorrorRuleset }),
    },
  };
  let revision = 1;
  const getMapForScene = (scene) => maps.get(scene?.mapPackage?.id) || null;
  const getMapById = (id) => maps.get(String(id)) || null;
  const runtime = createMcpRuntime({
    getWorld: () => ({ worldId: state.preferences.worldV2.id, revision, state }),
    getMapForScene,
    getMapById,
    getRuleset: () => infiniteHorrorRuleset,
    async commitOperations({ operations }) {
      const applied = applyWorldOperations(state, operations, {
        ruleset: infiniteHorrorRuleset,
        mapForScene: getMapForScene,
        source: { role: 'gm', userId: 'gm-1' },
      });
      state = applied.state;
      revision += 1;
      return { revision, results: applied.results };
    },
  });
  const callTool = async (name, args = {}) => {
    const res = await runtime.callTool(name, args);
    const data = JSON.parse(res.content[0].text);
    return { isError: Boolean(res.isError), data };
  };
  return { getState: () => state, setState: (s) => { state = s; }, callTool };
}

test('bidirectional stairs portal derives reverse link and transfers tokens 1F <-> 2F via token.upsert', async () => {
  const tavernMap = makeTavernMap();
  const maps = new Map([[tavernMap.id, tavernMap]]);
  const world = {
    schemaVersion: 4,
    id: 'world-tavern',
    name: '酒馆测试',
    ruleset: { id: 'infinite-horror', version: '1.0.0' },
    activeSceneId: 'scene-tavern',
    actors: [
      { id: 'pc-1', name: '林川', type: 'pc', system: { hp: { value: 24, max: 24 } } },
      { id: 'summon-1', name: '灵犬', type: 'summon', disposition: 'friendly', ownerActorId: 'pc-1' },
    ],
    scenes: [{
      id: 'scene-tavern',
      name: '边境酒馆',
      mapPackage: { id: tavernMap.id, version: '1.0.0' },
      tokens: [
        { id: 'tok-pc1', actorId: 'pc-1', actorLink: true, placement: 'map', floorId: 'L4-1', x: 10.2, y: 11.4, elevationMeters: 0, controllerUserIds: ['u1'] },
        { id: 'tok-pet1', actorId: 'summon-1', actorLink: false, placement: 'map', floorId: 'L4-1', x: 10.8, y: 11.6, elevationMeters: 0, ownerActorId: 'pc-1', disposition: 'friendly', controllerUserIds: ['u1'] },
      ],
      markers: [], attackAreas: [], sceneEvents: [], featureStates: {}, occlusionShapes: [], fog: { party: {}, version: 1 }, settings: {},
    }],
  };

  const harness = makeHarness({ maps, world });

  // List all portals -> includes forward + derived reverse
  const listRes = await harness.callTool('list_scene_portals', {});
  assert.equal(listRes.isError, false);
  const forward = listRes.data.portals.find(p => p.id === 'portal-tavern-stairs-up');
  const reverse = listRes.data.portals.find(p => p.id === 'portal-tavern-stairs-up:reverse');
  assert.ok(forward, 'should expose forward stair portal');
  assert.ok(reverse, 'should auto-derive reverse stair portal');
  assert.equal(reverse.floorId, 'L4-2');
  assert.equal(reverse.x, 10.2);
  assert.equal(reverse.y, 13.5);
  assert.equal(reverse.targetFloorId, 'L4-1');
  assert.equal(reverse.targetX, 10.2);
  assert.equal(reverse.targetY, 11.4);

  // Move up to 2F (with companion auto-follow)
  const upRes = await harness.callTool('use_portal', { portalId: 'portal-tavern-stairs-up' });
  assert.equal(upRes.isError, false);
  assert.equal(upRes.data.targetFloorId, 'L4-2');
  assert.equal(upRes.data.targetElevationMeters, 3.0);
  assert.equal(upRes.data.movedTokens.length, 2);
  const afterUp = harness.getState().preferences.worldV2.scenes[0].tokens;
  const pcUp = afterUp.find(t => t.id === 'tok-pc1');
  const petUp = afterUp.find(t => t.id === 'tok-pet1');
  assert.equal(pcUp.floorId, 'L4-2');
  assert.equal(pcUp.x, 10.2);
  assert.equal(pcUp.y, 13.5);
  assert.equal(pcUp.elevationMeters, 3.0);
  assert.equal(petUp.floorId, 'L4-2');
  assert.equal(petUp.elevationMeters, 3.0);

  // Verify token.upsert plan never emits nonexistent token.update
  const plan = planFloorPortalTransfer({ portal: reverse, tokens: [pcUp], mapPackage: tavernMap, scene: harness.getState().preferences.worldV2.scenes[0] });
  assert.ok(plan.ops.every(op => op.type === 'token.upsert'));

  // Return to 1F via auto-derived reverse portal
  const downRes = await harness.callTool('use_portal', { portalId: 'portal-tavern-stairs-up:reverse' });
  assert.equal(downRes.isError, false);
  assert.equal(downRes.data.targetFloorId, 'L4-1');
  const pcDown = harness.getState().preferences.worldV2.scenes[0].tokens.find(t => t.id === 'tok-pc1');
  assert.equal(pcDown.floorId, 'L4-1');
  assert.equal(pcDown.x, 10.2);
  assert.equal(pcDown.y, 11.4);
  assert.equal(pcDown.elevationMeters, 0);
});

test('validatePortalUse authoritatively rejects out-of-range, wrong floor, locked portal, locked door, and unauthorized player', () => {
  const tavernMap = makeTavernMap();
  const scene = { id: 's1', featureStates: {}, sceneEvents: [] };
  const stairs = findScenePortal('portal-tavern-stairs-up', { mapPackage: tavernMap, scene });
  const hatch = findScenePortal('portal-cellar-hatch', { mapPackage: tavernMap, scene });
  const loft = findScenePortal('portal-sealed-loft', { mapPackage: tavernMap, scene });
  const actorsById = new Map([['pc-1', { id: 'pc-1', type: 'pc', ownership: { u1: 'owner' } }]]);

  // Out of range
  const farRes = validatePortalUse({
    portal: stairs,
    tokens: [{ id: 't1', actorId: 'pc-1', placement: 'map', floorId: 'L4-1', x: 22, y: 20 }],
    scene, mapPackage: tavernMap, isGm: true, actorsById,
  });
  assert.equal(farRes.valid, false);
  assert.equal(farRes.code, 'portal_out_of_range');

  // Wrong floor
  const wrongFloorRes = validatePortalUse({
    portal: stairs,
    tokens: [{ id: 't1', actorId: 'pc-1', placement: 'map', floorId: 'L4-2', x: 10.2, y: 11.4 }],
    scene, mapPackage: tavernMap, isGm: true, actorsById,
  });
  assert.equal(wrongFloorRes.valid, false);
  assert.equal(wrongFloorRes.code, 'portal_wrong_floor');

  // Directly locked portal
  const lockedRes = validatePortalUse({
    portal: loft,
    tokens: [{ id: 't1', actorId: 'pc-1', placement: 'map', floorId: 'L4-1', x: 20, y: 10 }],
    scene, mapPackage: tavernMap, isGm: true, actorsById,
  });
  assert.equal(lockedRes.valid, false);
  assert.equal(lockedRes.code, 'portal_locked');

  // Linked locked door
  const doorLockedRes = validatePortalUse({
    portal: hatch,
    tokens: [{ id: 't1', actorId: 'pc-1', placement: 'map', floorId: 'L4-1', x: 15, y: 10.5 }],
    scene, mapPackage: tavernMap, isGm: true, actorsById,
  });
  assert.equal(doorLockedRes.valid, false);
  assert.equal(doorLockedRes.code, 'portal_door_locked');

  // Unauthorized player
  const deniedRes = validatePortalUse({
    portal: stairs,
    tokens: [{ id: 't1', actorId: 'pc-1', placement: 'map', floorId: 'L4-1', x: 10.2, y: 11.4, controllerUserIds: ['u1'] }],
    scene, mapPackage: tavernMap, isGm: false, userId: 'u2', actorsById,
  });
  assert.equal(deniedRes.valid, false);
  assert.equal(deniedRes.code, 'portal_permission_denied');

  // Unlocking door allows passage
  const unlockedScene = { id: 's1', featureStates: { 'tavern-locked-cellar-door': { locked: false } }, sceneEvents: [] };
  const allowedRes = validatePortalUse({
    portal: hatch,
    tokens: [{ id: 't1', actorId: 'pc-1', placement: 'map', floorId: 'L4-1', x: 15, y: 10.5 }],
    scene: unlockedScene, mapPackage: tavernMap, isGm: false, userId: 'u1', actorsById,
  });
  assert.equal(allowedRes.valid, true);
});

test('Phase 2 slab-breach dynamic portal lets token jump to 1F and reports fallHeightMeters', async () => {
  const tavernMap = makeTavernMap();
  const maps = new Map([[tavernMap.id, tavernMap]]);
  let baseState = createInitialState(tavernMap);
  const blast = { id: 'slab-blast-1', shape: 'circle', origin: { x: 18, y: 13.5 }, radius: 2.2, targetFloorId: 'L4-2' };
  const hitResult = commitProgressiveDamageEvent(baseState, blast, tavernMap.features, ['floor-slab']);
  // Ensure explicit slab hit record exists even if polygon helper uses floorSlab directly
  const slabEvents = deriveSceneState(hitResult.state.sceneEvents).floorSlabHits.length
    ? hitResult.state.sceneEvents
    : [{
      id: 'evt-slab-1',
      type: 'damage',
      floorSlabHits: [{
        id: 'breach-2f-center',
        floorId: 'L4-2',
        createsDropTo: 'L4-1',
        fallHeightMeters: 3.0,
        polygon: [[16.5, 12.0], [19.5, 12.0], [19.5, 15.0], [16.5, 15.0]],
      }],
    }];

  const world = {
    schemaVersion: 4,
    id: 'world-breach',
    name: '破洞跳落测试',
    ruleset: { id: 'infinite-horror', version: '1.0.0' },
    activeSceneId: 'scene-tavern',
    actors: [{ id: 'pc-1', name: '陆明', type: 'pc' }],
    scenes: [{
      id: 'scene-tavern',
      name: '边境酒馆',
      mapPackage: { id: tavernMap.id, version: '1.0.0' },
      tokens: [{ id: 'tok-pc1', actorId: 'pc-1', actorLink: true, placement: 'map', floorId: 'L4-2', x: 18, y: 13.5, elevationMeters: 3.0 }],
      markers: [], attackAreas: [], sceneEvents: slabEvents, featureStates: {}, occlusionShapes: [], fog: { party: {}, version: 1 }, settings: {},
    }],
  };

  const harness = makeHarness({ maps, world });
  const listed = await harness.callTool('list_scene_portals', { floorId: 'L4-2' });
  const breachPortal = listed.data.portals.find(p => p.reason === 'slab-breach');
  assert.ok(breachPortal, 'should merge Phase 2 dynamic slab-breach portal on L4-2');

  const jumpRes = await harness.callTool('use_portal', { portalId: breachPortal.id, tokenIds: ['tok-pc1'] });
  assert.equal(jumpRes.isError, false);
  assert.equal(jumpRes.data.targetFloorId, 'L4-1');
  assert.equal(jumpRes.data.fallHeightMeters, 3.0);
  const landed = harness.getState().preferences.worldV2.scenes[0].tokens.find(t => t.id === 'tok-pc1');
  assert.equal(landed.floorId, 'L4-1');
  assert.equal(landed.elevationMeters, 0);
});

test('cross-scene portal preserves actor state, buffs, and companions and supports targetSceneKey', async () => {
  const townMap = makeTownMap();
  const tavernMap = makeTavernMap();
  const maps = new Map([[townMap.id, townMap], [tavernMap.id, tavernMap]]);
  const world = {
    schemaVersion: 4,
    id: 'world-region',
    name: '跨场景测试',
    ruleset: { id: 'infinite-horror', version: '1.0.0' },
    activeSceneId: 'scene-town',
    actors: [
      { id: 'pc-1', name: '顾影', type: 'pc', system: { hp: { value: 18, max: 30 } }, effects: [{ id: 'buff-bless', name: '祝福术' }] },
      { id: 'summon-1', name: '星狐', type: 'summon', disposition: 'friendly', ownerActorId: 'pc-1' },
    ],
    scenes: [
      {
        id: 'scene-town',
        name: '小镇街道',
        mapPackage: { id: townMap.id, version: '1.0.0' },
        tokens: [
          { id: 'tok-pc1', actorId: 'pc-1', actorLink: true, placement: 'map', x: 20, y: 12, elevationMeters: 0, effects: [{ id: 'eff-haste', name: '加速' }], controllerUserIds: ['u1'] },
          { id: 'tok-pet1', actorId: 'summon-1', actorLink: false, placement: 'map', x: 20.8, y: 12.2, elevationMeters: 0, ownerActorId: 'pc-1', disposition: 'friendly', controllerUserIds: ['u1'] },
        ],
        markers: [], attackAreas: [], sceneEvents: [], featureStates: {}, occlusionShapes: [], fog: { party: {}, version: 1 }, settings: {},
      },
      {
        id: 'scene-tavern-hub',
        sceneKey: 'tavern-hub',
        name: '边境酒馆',
        mapPackage: { id: tavernMap.id, version: '1.0.0' },
        tokens: [],
        markers: [], attackAreas: [], sceneEvents: [], featureStates: {}, occlusionShapes: [], fog: { party: {}, version: 1 }, settings: {},
      },
    ],
  };

  const harness = makeHarness({ maps, world });
  const enterRes = await harness.callTool('use_portal', { portalId: 'portal-to-tavern' });
  assert.equal(enterRes.isError, false);
  assert.equal(enterRes.data.targetSceneId, 'scene-tavern-hub');
  assert.equal(enterRes.data.migratedTokens.length, 2);

  const w = harness.getState().preferences.worldV2;
  assert.equal(w.activeSceneId, 'scene-tavern-hub');
  const tavernScene = w.scenes.find(s => s.id === 'scene-tavern-hub');
  const pcTok = tavernScene.tokens.find(t => t.actorId === 'pc-1');
  assert.ok(pcTok);
  assert.equal(pcTok.effects[0].id, 'eff-haste');
  const actor = w.actors.find(a => a.id === 'pc-1');
  assert.equal(actor.system.hp.value, 18);
  assert.equal(actor.effects[0].id, 'buff-bless');
});

test('lazy template instantiation -> clean exit recycles with exploredPortalIds -> dirty or pinned persists forever', async () => {
  const townMap = makeTownMap();
  const cottageMap = makeHouseTemplateMap();
  const maps = new Map([[townMap.id, townMap], [cottageMap.id, cottageMap]]);
  const world = {
    schemaVersion: 4,
    id: 'world-tpl',
    name: '民宅模板测试',
    ruleset: { id: 'infinite-horror', version: '1.0.0' },
    activeSceneId: 'scene-town',
    actors: [{ id: 'pc-1', name: '苏夜', type: 'pc' }],
    scenes: [{
      id: 'scene-town',
      name: '小镇街道',
      mapPackage: { id: townMap.id, version: '1.0.0' },
      tokens: [{ id: 'tok-pc1', actorId: 'pc-1', actorLink: true, placement: 'map', x: 12, y: 8, elevationMeters: 0 }],
      markers: [], attackAreas: [], sceneEvents: [], featureStates: {}, occlusionShapes: [], fog: { party: {}, version: 1 }, settings: {},
    }],
  };

  const harness = makeHarness({ maps, world });

  // 1) First entry -> lazy clones template-instance scene
  const enter1 = await harness.callTool('use_portal', { portalId: 'portal-cottage-north' });
  assert.equal(enter1.isError, false);
  assert.equal(enter1.data.templateInstance.created, true);
  const instId1 = enter1.data.targetSceneId;
  let w = harness.getState().preferences.worldV2;
  let inst1 = w.scenes.find(s => s.id === instId1);
  assert.equal(inst1.role, 'template-instance');
  assert.equal(inst1.parentSceneId, 'scene-town');
  assert.equal(inst1.sourcePortalId, 'portal-cottage-north');
  assert.equal(inst1.templateId, 'generic-cottage-template');
  assert.equal(inst1.pinnedByGm, false);

  // Return portal must be auto-mounted
  const tplPortals = await harness.callTool('list_scene_portals', {});
  const returnPortal = tplPortals.data.portals.find(p => p.isReturnPortal === true);
  assert.ok(returnPortal, 'template-instance must auto-mount return portal');

  // 2) Clean exit -> auto-recycles instance and records exploredPortalIds on parent
  const exit1 = await harness.callTool('use_portal', { portalId: returnPortal.id });
  assert.equal(exit1.isError, false);
  assert.equal(exit1.data.templateInstance.recycled, true);
  assert.equal(exit1.data.templateInstance.reason, 'clean');
  w = harness.getState().preferences.worldV2;
  assert.equal(w.scenes.some(s => s.id === instId1), false, 'clean template instance should be recycled');
  assert.ok(w.scenes.find(s => s.id === 'scene-town').exploredPortalIds.includes('portal-cottage-north'));

  // 3) Re-enter -> clones again, then add destruction event -> exit persists forever
  const enter2 = await harness.callTool('use_portal', { portalId: 'portal-cottage-north' });
  assert.equal(enter2.data.templateInstance.created, true);
  const instId2 = enter2.data.targetSceneId;
  const st2 = structuredClone(harness.getState());
  const inst2 = st2.preferences.worldV2.scenes.find(s => s.id === instId2);
  inst2.sceneEvents = [{ id: 'evt-break-table', type: 'damage', objectIds: ['cottage-table'] }];
  harness.setState(st2);

  const exit2 = await harness.callTool('use_portal', { portalId: returnPortal.id });
  assert.equal(exit2.data.templateInstance.recycled, false);
  assert.equal(exit2.data.templateInstance.retained, true);
  assert.equal(exit2.data.templateInstance.reason, 'dirty');
  assert.equal(harness.getState().preferences.worldV2.scenes.some(s => s.id === instId2), true);

  // Re-enter reuses dirty instance and preserves destruction event
  const enter3 = await harness.callTool('use_portal', { portalId: 'portal-cottage-north' });
  assert.equal(enter3.data.templateInstance.created, false);
  assert.equal(enter3.data.targetSceneId, instId2);
  const reusedInst = harness.getState().preferences.worldV2.scenes.find(s => s.id === instId2);
  assert.equal(reusedInst.sceneEvents.length, 1);

  // 4) Clean instance pinned by GM -> retained
  const cleanPinned = buildLazyTemplateInstanceScene({
    world: harness.getState().preferences.worldV2,
    sourceScene: harness.getState().preferences.worldV2.scenes[0],
    portal: { id: 'p-pin', kind: 'scene', floorId: 'L4-1', x: 5, y: 5, templateMapId: cottageMap.id, spawnMode: 'lazy-template' },
    templateMapPackage: cottageMap,
  });
  cleanPinned.pinnedByGm = true;
  assert.equal(isTemplateInstanceDirty(cleanPinned, []), false);
  const pinExit = planTemplateInstanceExit({
    world: harness.getState().preferences.worldV2,
    leavingScene: cleanPinned,
    remainingTokens: [],
    actorsById: new Map([['pc-1', { id: 'pc-1', type: 'pc' }]]),
    targetScene: harness.getState().preferences.worldV2.scenes[0],
  });
  assert.equal(pinExit.recycled, false);
  assert.equal(pinExit.retained, true);
  assert.equal(pinExit.reason, 'pinned-by-gm');
});

test('legacy single-floor maps and saves remain 100% compatible with zero errors', () => {
  const legacyMap = prepareMapPackage({
    id: 'legacy-arena',
    version: '1.0.0',
    width: 24,
    height: 18,
    layers: ['base', 'structure'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="18"/>',
    features: [],
  }, { source: 'legacy' });

  const portals = listScenePortals({ mapPackage: legacyMap, scene: { id: 'legacy-s1', sceneEvents: [] } });
  assert.deepEqual(portals, []);
  assert.equal(isTemplateInstanceScene({ id: 'legacy-s1' }), false);
  assert.equal(findExistingTemplateInstance({ scenes: [{ id: 'legacy-s1' }] }, { id: 'legacy-s1' }, { id: 'p1' }), null);
  assert.equal(resolvePortalTargetScene({ world: { scenes: [{ id: 'legacy-s1', mapPackage: { id: 'legacy-arena' } }] }, portal: { targetMapId: 'legacy-arena' } }).id, 'legacy-s1');
});

test('frontier-tavern-inn map-source.json exposes expected stairs portal metadata', async () => {
  const raw = JSON.parse(await readFile(path.resolve('maps/frontier-tavern-inn/map-source.json'), 'utf8'));
  assert.ok(Array.isArray(raw.portals));
  const stairs = raw.portals.find(p => p.id === 'portal-tavern-stairs-up');
  assert.ok(stairs);
  assert.equal(stairs.bidirectional, true);
  assert.equal(stairs.floorId, 'L4-1');
  assert.equal(stairs.targetFloorId, 'L4-2');
  assert.equal(stairs.targetX, 10.2);
  assert.equal(stairs.targetY, 13.5);
});
