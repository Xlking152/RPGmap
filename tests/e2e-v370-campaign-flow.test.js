import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, copyFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMcpRuntime } from '../mcp/index.mjs';
import { releaseMapsFor } from '../scripts/release-map.mjs';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import {
  createInitialState,
  commitProgressiveDamageEvent,
  deriveSceneState,
  deriveFloodRegions,
} from '../src/engine/state.js';
import { assertWorldV2 } from '../deployment/local-server/world-v2.mjs';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';
import { createBundledMapManager } from '../deployment/local-server/bundled-maps.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('v3.7.0 end-to-end PF1e campaign flow across all 5 bundled .rpgmap archives', async t => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-v370-e2e-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));

  const exportDir = path.join(workDir, 'exported');
  execFileSync(process.execPath, ['scripts/export-map-packages.mjs', '--all-bundled', '--out', exportDir], {
    cwd: root,
    windowsHide: true,
    stdio: 'pipe',
  });

  // 1. Verify all 5 .rpgmap packages pass inspectMapArchive + validateMapSource + pinned fingerprints.
  const expectedMaps = releaseMapsFor('3.7.0');
  assert.equal(expectedMaps.length, 5);
  const assetIndex = JSON.parse(await readFile(path.join(root, '素材库', '资源索引.json'), 'utf8'));
  const preparedById = new Map();
  const archiveBytesByFilename = new Map();

  for (const spec of expectedMaps) {
    const bytes = await readFile(path.join(exportDir, spec.localized));
    archiveBytesByFilename.set(spec.filename, bytes);
    const inspected = inspectMapArchive(bytes);
    assert.equal(inspected.manifest.id, spec.id);
    assert.equal(inspected.manifest.version, spec.version);
    assert.equal(inspected.fingerprint, spec.fingerprint, `fingerprint mismatch for ${spec.id}`);
    const report = validateMapSource({
      data: inspected.data,
      svg: inspected.svg,
      assets: inspected.files,
      assetIndex,
    });
    assert.equal(report.ok, true, `${spec.id} validation failed: ${JSON.stringify(report.errors)}`);
    preparedById.set(spec.id, prepareMapPackage({ ...inspected.data, svg: inspected.svg }, { source: 'archive' }));
  }

  const tavernMap = preparedById.get('frontier-tavern-inn');
  const bridgeMap = preparedById.get('forest-ambush-bridge');
  const ruinsMap = preparedById.get('ancient-ruins-camp');
  const caveMap = preparedById.get('cave-entrance-dungeon');
  const sceneMaps = new Map([
    ['scene-tavern', tavernMap],
    ['scene-bridge', bridgeMap],
    ['scene-ruins', ruinsMap],
    ['scene-cave', caveMap],
  ]);

  const world = {
    worldId: 'world-v370-e2e',
    revision: 1,
    state: {
      preferences: {
        combatSystem: { schemaVersion: 2, combat: null },
        entitySystem: { statusDefinitions: [] },
        worldV2: {
          schemaVersion: 4,
          id: 'world-v370-e2e',
          name: 'PF1e 跨图远征',
          ruleset: { id: 'pf1e', version: '1.0.0' },
          activeSceneId: 'scene-tavern',
          statusDefinitions: [
            { id: 'heroism', name: '英雄气概', category: 'buff', scopes: ['actor'], maxStacks: 1, changes: [] },
            { id: 'bless', name: '祝福术', category: 'buff', scopes: ['actor'], maxStacks: 1, changes: [] },
            { id: 'courage', name: '勇气光环', category: 'buff', scopes: ['actor', 'token'], maxStacks: 1, changes: [] },
          ],
          journals: [],
          templateLibrary: {},
          actors: [
            {
              id: 'pc-paladin',
              name: '瓦伦丁（圣武士）',
              type: 'pc',
              partyId: 'party-pf',
              disposition: 'friendly',
              auras: [{ id: 'aura-paladin-courage', name: '勇气光环', radiusMeters: 6, targets: 'allies', includeSelf: true }],
              system: {
                health: { current: 54, max: 60, temp: 10 },
                spells: { level1: { current: 2, max: 3 } },
                runtime: { customResources: [{ id: 'lay-on-hands', name: '圣疗术', current: 3, max: 5 }] },
              },
              effects: [{ id: 'eff-heroism', definitionId: 'heroism', stacks: 1 }],
            },
            {
              id: 'pc-scout',
              name: '艾拉（游侠斥候）',
              type: 'pc',
              partyId: 'party-pf',
              disposition: 'friendly',
              system: {
                health: { current: 38, max: 42, temp: 0 },
                spells: { level1: { current: 1, max: 2 } },
                runtime: { customResources: [{ id: 'favored-focus', name: '追踪专注', current: 2, max: 2 }] },
              },
              effects: [{ id: 'eff-bless', definitionId: 'bless', stacks: 1, duration: { unit: 'rounds', initial: 20, remaining: 20 } }],
            },
            {
              id: 'comp-wolf',
              name: '灰牙（动物伙伴）',
              type: 'summon',
              partyId: 'party-pf',
              disposition: 'friendly',
              system: { health: { current: 26, max: 26 } },
              effects: [],
            },
            {
              id: 'npc-innkeeper',
              name: '酒馆老板',
              type: 'npc',
              partyId: null,
              disposition: 'neutral',
              system: { health: { current: 12, max: 12 } },
              effects: [],
            },
          ],
          scenes: [
            {
              id: 'scene-tavern',
              name: '边境酒馆旅店',
              mapPackage: { id: tavernMap.id, version: tavernMap.version },
              tokens: [
                {
                  id: 'tok-paladin', actorId: 'pc-paladin', actorLink: true, actorDelta: null, name: '瓦伦丁',
                  placement: 'map', x: 18, y: 22.8, elevationMeters: 0, diameterMeters: 1, rotation: 0,
                  movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
                  light: { enabled: false, rangeMeters: 0, intensity: 1, color: '#fff3c4', elevationOffsetMeters: 0, occlusion: 'scene' },
                  controllerUserIds: ['u-gm'], visibility: { mode: 'public', userIds: [] },
                  vision: { enabled: true, preciseRangeOverrideMeters: 18, vagueRangeOverrideMeters: 30, overrideUserIds: [] },
                  locked: false, showName: true, effects: [],
                },
                {
                  id: 'tok-scout', actorId: 'pc-scout', actorLink: true, actorDelta: null, name: '艾拉',
                  placement: 'map', x: 19.5, y: 22.8, elevationMeters: 0, diameterMeters: 1, rotation: 0,
                  movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
                  light: { enabled: false, rangeMeters: 0, intensity: 1, color: '#fff3c4', elevationOffsetMeters: 0, occlusion: 'scene' },
                  controllerUserIds: ['u-scout'], visibility: { mode: 'public', userIds: [] },
                  vision: { enabled: true, preciseRangeOverrideMeters: 24, vagueRangeOverrideMeters: 36, overrideUserIds: [] },
                  locked: false, showName: true, effects: [],
                },
                {
                  id: 'tok-wolf', actorId: 'comp-wolf', actorLink: false, name: '灰牙',
                  disposition: 'friendly',
                  auras: [{ id: 'aura-pack-tactics', name: '群狼协同', radiusMeters: 3, targets: 'allies' }],
                  actorDelta: { system: { health: { current: 24, max: 26 } }, effects: [] },
                  placement: 'map', x: 16.5, y: 22.8, elevationMeters: 0, diameterMeters: 1, rotation: 0,
                  movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
                  light: { enabled: false, rangeMeters: 0, intensity: 1, color: '#fff3c4', elevationOffsetMeters: 0, occlusion: 'scene' },
                  controllerUserIds: ['u-scout'], visibility: { mode: 'public', userIds: [] },
                  vision: { enabled: true, preciseRangeOverrideMeters: 18, vagueRangeOverrideMeters: 30, overrideUserIds: [] },
                  locked: false, showName: true, effects: [],
                },
                {
                  id: 'tok-innkeeper', actorId: 'npc-innkeeper', actorLink: false, name: '酒馆老板',
                  disposition: 'neutral',
                  actorDelta: { system: { health: { current: 12, max: 12 } }, effects: [] },
                  placement: 'map', x: 26, y: 12, elevationMeters: 0, diameterMeters: 1, rotation: 0,
                  movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
                  light: { enabled: false, rangeMeters: 0, intensity: 1, color: '#fff3c4', elevationOffsetMeters: 0, occlusion: 'scene' },
                  controllerUserIds: [], visibility: { mode: 'public', userIds: [] },
                  vision: { enabled: true, preciseRangeOverrideMeters: null, vagueRangeOverrideMeters: null, overrideUserIds: [] },
                  locked: false, showName: true,
                  effects: [{ id: 'eff-inn-aura', definitionId: 'courage', source: 'aura:tok-paladin:aura-paladin-courage', isAura: true }],
                  statuses: [{ id: 'aura-paladin-courage', statusId: 'aura-paladin-courage', source: 'aura:tok-paladin:aura-paladin-courage', isAura: true }],
                },
              ],
              featureStates: { 'tavern-main-door': { open: true } },
              markers: [{ id: 'm-tavern', kind: 'note', name: '悬赏公告', x: 18, y: 16, partyId: null, controllerUserIds: [], visibility: { mode: 'public', userIds: [] } }],
              attackAreas: [],
              sceneEvents: [],
              fog: { schemaVersion: 1, cellSizeMeters: 5, exploredByParty: { 'party-pf': { rows: { 3: [[2, 6]] } } } },
              settings: { gridVisible: true },
            },
            {
              id: 'scene-bridge',
              name: '林间官道与伏击木桥',
              mapPackage: { id: bridgeMap.id, version: bridgeMap.version },
              tokens: [], featureStates: {}, markers: [], attackAreas: [], sceneEvents: [],
              fog: { schemaVersion: 1, cellSizeMeters: 5, exploredByParty: {} },
              settings: { gridVisible: true },
            },
            {
              id: 'scene-ruins',
              name: '荒野古遗址营地',
              mapPackage: { id: ruinsMap.id, version: ruinsMap.version },
              tokens: [], featureStates: {}, markers: [], attackAreas: [], sceneEvents: [],
              fog: { schemaVersion: 1, cellSizeMeters: 5, exploredByParty: {} },
              settings: { gridVisible: true },
            },
            {
              id: 'scene-cave',
              name: '洞穴入口与小型地城',
              mapPackage: { id: caveMap.id, version: caveMap.version },
              tokens: [], featureStates: {}, markers: [], attackAreas: [], sceneEvents: [],
              fog: { schemaVersion: 1, cellSizeMeters: 5, exploredByParty: {} },
              settings: { gridVisible: true },
            },
          ],
        },
      },
    },
  };

  const runtime = createMcpRuntime({
    getWorld: () => world,
    getMapForScene: scene => sceneMaps.get(String(scene.id)) || tavernMap,
    async commitOperations({ operations }) {
      const worldV2 = world.state.preferences.worldV2;
      const getScene = sid => worldV2.scenes.find(s => s.id === (sid || worldV2.activeSceneId));
      for (const op of operations) {
        if (op.type === 'actor.upsert') {
          const idx = worldV2.actors.findIndex(a => a.id === op.payload.actor.id);
          if (idx >= 0) worldV2.actors[idx] = structuredClone(op.payload.actor);
          else worldV2.actors.push(structuredClone(op.payload.actor));
        } else if (op.type === 'token.upsert') {
          const sc = getScene(op.payload.sceneId);
          const idx = sc.tokens.findIndex(tok => tok.id === op.payload.token.id);
          if (idx >= 0) sc.tokens[idx] = structuredClone(op.payload.token);
          else sc.tokens.push(structuredClone(op.payload.token));
        } else if (op.type === 'token.delete') {
          const sc = getScene(op.payload.sceneId);
          sc.tokens = sc.tokens.filter(tok => tok.id !== op.payload.tokenId);
        } else if (op.type === 'scene.activate') {
          worldV2.activeSceneId = op.payload.sceneId;
        } else if (op.type === 'combat.replace') {
          world.state.preferences.combatSystem = structuredClone(op.payload.combatSystem);
        }
      }
      assertWorldV2(worldV2);
      world.revision += 1;
      return { revision: world.revision, results: operations.map(op => ({ action: op.type })) };
    },
  });

  const callTool = async (name, args = {}) => {
    const reply = await runtime.handleRpcMessage({
      jsonrpc: '2.0', id: Math.floor(Math.random() * 100000),
      method: 'tools/call', params: { name, arguments: args },
    });
    assert.ok(!reply.error, reply.error?.message);
    assert.ok(!reply.result?.isError, reply.result?.content?.[0]?.text);
    return JSON.parse(reply.result.content[0].text);
  };

  // 2. Tavern indoor progressive destruction: table L4 -> L3 -> L1 -> L0.
  const sceneTavern = world.state.preferences.worldV2.scenes[0];
  let tavernState = createInitialState(tavernMap);
  const tableBlast = { id: 'blast-table', shape: 'circle', origin: { x: 10.1, y: 15.2 }, radius: 1.8 };
  tavernState = commitProgressiveDamageEvent(tavernState, tableBlast, tavernMap.features, ['prop']).state;
  assert.equal(deriveSceneState(tavernState.sceneEvents).featureLayers['tavern-table-1'], 'L3');
  tavernState = commitProgressiveDamageEvent(tavernState, { ...tableBlast, id: 'blast-table-2' }, tavernMap.features, ['prop']).state;
  assert.equal(deriveSceneState(tavernState.sceneEvents).featureLayers['tavern-table-1'], 'L1');
  tavernState = commitProgressiveDamageEvent(tavernState, { ...tableBlast, id: 'blast-table-3' }, tavernMap.features, ['prop']).state;
  assert.equal(deriveSceneState(tavernState.sceneEvents).featureLayers['tavern-table-1'], 'L0');
  sceneTavern.sceneEvents = structuredClone(tavernState.sceneEvents);
  const savedTavernEvents = structuredClone(sceneTavern.sceneEvents);
  const savedTavernFog = structuredClone(sceneTavern.fog);

  // 3. Party transition tavern -> forest-ambush-bridge with companion & state inheritance.
  const toBridge = await callTool('transition_scene_tokens', {
    targetSceneId: 'scene-bridge',
    spawnPointId: 'spawn_south_road',
    scope: 'party',
    includeCompanions: true,
    tempBuffPolicy: 'keep',
  });
  assert.equal(toBridge.migratedTokens.length, 3);
  assert.deepEqual(toBridge.leftBehindTokenIds, ['tok-innkeeper']);
  assert.equal(sceneTavern.tokens.find(tok => tok.id === 'tok-innkeeper').effects.length, 0);
  assert.equal(sceneTavern.tokens.find(tok => tok.id === 'tok-innkeeper').statuses.length, 0);

  const paladin = world.state.preferences.worldV2.actors.find(a => a.id === 'pc-paladin');
  assert.deepEqual(paladin.system.health, { current: 54, max: 60, temp: 10 });
  assert.deepEqual(paladin.system.spells.level1, { current: 2, max: 3 });
  assert.deepEqual(paladin.system.runtime.customResources, [{ id: 'lay-on-hands', name: '圣疗术', current: 3, max: 5 }]);
  assert.equal(paladin.auras.length, 1);

  // Bridge destruction -> L2 water, and riverbank depression blast -> L0 -> static flood BFS!
  const sceneBridge = world.state.preferences.worldV2.scenes[1];
  let bridgeState = createInitialState(bridgeMap);
  bridgeState = commitProgressiveDamageEvent(
    bridgeState,
    { id: 'blast-bridge', shape: 'circle', origin: { x: 18.75, y: 26 }, radius: 3.5 },
    bridgeMap.features,
    ['bridge'],
    { liquidBodies: bridgeMap.liquidBodies },
  ).state;
  assert.equal(deriveSceneState(bridgeState.sceneEvents).featureLayers['ambush-wood-bridge'], 'L2');

  // Blast in north-bank-basin (elevation -1.5m < waterLevel 0m) adjacent to ambush-river (y=23) to reach L0.
  const basinBlast = { id: 'blast-basin-1', shape: 'circle', origin: { x: 30, y: 22 }, radius: 2.5 };
  bridgeState = commitProgressiveDamageEvent(bridgeState, basinBlast, bridgeMap.features, [], { liquidBodies: bridgeMap.liquidBodies }).state;
  bridgeState = commitProgressiveDamageEvent(bridgeState, { ...basinBlast, id: 'blast-basin-2' }, bridgeMap.features, [], { liquidBodies: bridgeMap.liquidBodies }).state;
  const bridgeDerived = deriveSceneState(bridgeState.sceneEvents);
  const floodRegions = deriveFloodRegions(
    bridgeDerived,
    bridgeMap.liquidBodies,
    bridgeMap.features,
    bridgeMap.floodRules,
    bridgeMap.metersPerUnit,
    bridgeMap.terrainElevationZones,
  );
  assert.ok(floodRegions.length >= 1, 'static flood BFS should flood depression below river waterLevelMeters=0');
  assert.ok(floodRegions.some(r => r.terrainTag === 'flooded'));
  sceneBridge.sceneEvents = structuredClone(bridgeState.sceneEvents);
  const savedBridgeEvents = structuredClone(sceneBridge.sceneEvents);

  // Inject aura residue on bridge's wolf before scout splits out, verifying cleanup when source leaves.
  const bridgePaladin = sceneBridge.tokens.find(tok => tok.actorId === 'pc-paladin');
  bridgePaladin.effects.push({ id: 'eff-scout-link', definitionId: 'courage', source: 'aura:tok-scout:aura-scout-ping', isAura: true });

  // 4. Split-party scout to cave-entrance-dungeon.
  const toCave = await callTool('transition_scene_tokens', {
    targetSceneId: 'scene-cave',
    spawnPointId: 'spawn_cave_mouth',
    scope: 'selected',
    actorIds: ['pc-scout'],
    activateTargetScene: true,
  });
  assert.deepEqual(toCave.migratedTokens.map(m => m.actorId), ['pc-scout']);
  assert.ok(toCave.leftBehindTokenIds.includes('tok-paladin'));
  assert.ok(toCave.leftBehindTokenIds.includes('tok-wolf'));
  assert.equal(sceneBridge.tokens.find(tok => tok.actorId === 'pc-paladin').effects.length, 0);

  // 5. Round-trip return: scout -> bridge, then whole party -> tavern (reusing existing token IDs!).
  const scoutBack = await callTool('transition_scene_tokens', {
    targetSceneId: 'scene-bridge',
    spawnPointId: 'spawn_north_road',
    scope: 'selected',
    actorIds: ['pc-scout'],
    activateTargetScene: true,
  });
  assert.equal(scoutBack.migratedTokens[0].actorId, 'pc-scout');
  assert.deepEqual(sceneBridge.sceneEvents, savedBridgeEvents);

  // Pre-seed a return anchor token on scene-tavern for pc-paladin to prove linked token reuse (reused: true).
  sceneTavern.tokens.push({
    id: 'tok-paladin-anchor', actorId: 'pc-paladin', actorLink: true, actorDelta: null, name: '瓦伦丁',
    placement: 'map', x: 10, y: 10, elevationMeters: 0, diameterMeters: 1, rotation: 0,
    movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
    light: { enabled: false, rangeMeters: 0, intensity: 1, color: '#fff3c4', elevationOffsetMeters: 0, occlusion: 'scene' },
    controllerUserIds: ['u-gm'], visibility: { mode: 'public', userIds: [] },
    vision: { enabled: true, preciseRangeOverrideMeters: 18, vagueRangeOverrideMeters: 30, overrideUserIds: [] },
    locked: false, showName: true, effects: [],
  });
  const backTavern = await callTool('transition_scene_tokens', {
    targetSceneId: 'scene-tavern',
    spawnPointId: 'spawn_back_alley',
    scope: 'party',
    includeCompanions: true,
    tempBuffPolicy: 'keep',
  });
  const paladinEntry = backTavern.migratedTokens.find(m => m.actorId === 'pc-paladin');
  assert.equal(paladinEntry.reused, true);
  assert.equal(paladinEntry.tokenId, 'tok-paladin-anchor');
  assert.equal(sceneTavern.tokens.filter(tok => tok.actorId === 'pc-paladin').length, 1);
  assert.deepEqual(sceneTavern.sceneEvents, savedTavernEvents);
  assert.deepEqual(sceneTavern.fog, savedTavernFog);
  assert.deepEqual(sceneBridge.sceneEvents, savedBridgeEvents);
  assert.equal(world.state.preferences.worldV2.activeSceneId, 'scene-tavern');

  // 6. Multi-bundled-map seed / uninstall / no-reflow / restore-all test with BundledMapManager.
  const bundledDir = path.join(workDir, 'bundled-maps');
  const dataRoot = path.join(workDir, 'user-data');
  await mkdir(bundledDir, { recursive: true });
  for (const spec of expectedMaps) {
    await copyFile(path.join(exportDir, spec.localized), path.join(bundledDir, spec.filename));
  }
  const mapPackages = await new MapPackageStore({ root: path.join(dataRoot, 'packages', 'maps') }).initialize();
  const stateFile = path.join(dataRoot, 'config', 'bundled-content.json');
  const manager1 = createBundledMapManager({ bundledDir, stateFile, mapPackages });
  const seeded1 = await manager1.seedMissing();
  assert.equal(seeded1.seeded.length, 5);
  assert.equal(mapPackages.list().length, 5);

  // Remove 2 maps, restart manager, verify no automatic reflow.
  await mapPackages.remove({ id: 'frontier-tavern-inn', version: '1.0.0' });
  await mapPackages.remove({ id: 'ancient-ruins-camp', version: '1.0.0' });
  assert.equal(mapPackages.list().length, 3);

  const manager2 = createBundledMapManager({ bundledDir, stateFile, mapPackages });
  const seeded2 = await manager2.seedMissing();
  assert.equal(seeded2.seeded.length, 0);
  assert.equal(seeded2.skipped.length, 5);
  assert.equal(mapPackages.list().length, 3);

  // Restore all missing bundled maps in one call without overwriting existing 3.
  const restored = await manager2.restore({});
  assert.equal(restored.restored.length, 2);
  assert.equal(mapPackages.list().length, 5);
});
