import test from 'node:test';
import assert from 'node:assert/strict';
import { createMcpRuntime } from '../mcp/index.mjs';
import { assertWorldV2 } from '../deployment/local-server/world-v2.mjs';
import { collectSceneAuras, evaluateAuraEffects, hasAuraStatusResidue } from '../src/aura/engine.js';
import { prepareMapPackage } from '../src/map-package/contract.js';

function makeMap(id, version, spawnPoints, extra = {}) {
  return prepareMapPackage({
    id,
    version,
    width: 100,
    height: 100,
    metersPerUnit: 1,
    layerPlan: [{ id: 'base', role: 'base', sourceLayers: ['base'] }],
    features: extra.features || [],
    liquidBodies: extra.liquidBodies || [],
    spawnPoints,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><g data-layer="base"/></svg>`,
  }, { source: 'unit-test' });
}

function makeBaseWorld() {
  const mapA = makeMap('map-a', '1.0.0', [
    { id: 'entry-a-west', name: '西门', x: 15, y: 50, elevationMeters: 0, defaultFormation: 'compact' },
    { id: 'entry-a-dock', name: '低洼渡口', x: 30, y: 70, elevationMeters: -1.5, facingDeg: 90, defaultFormation: 'spread' },
  ]);
  const mapB = makeMap('map-b', '1.0.0', [
    { id: 'entry-b-hall', name: '大殿入口', x: 50, y: 20, elevationMeters: 0, defaultFormation: 'compact' },
  ], {
    features: [
      {
        id: 'pillar-1',
        category: 'wall',
        geometry: { type: 'polygon', points: [[49, 19], [51, 19], [51, 21], [49, 21]] },
        capabilities: { navigation: { blocks: true } },
      },
    ],
  });
  const maps = new Map([
    ['scene-a', mapA],
    ['scene-b', mapB],
  ]);

  const world = {
    worldId: 'world-transition',
    revision: 1,
    state: {
      preferences: {
        combatSystem: {
          schemaVersion: 2,
          combat: {
            id: 'combat-a',
            state: 'active',
            round: 2,
            turnIndex: 0,
            combatants: [{ id: 'c1', tokenId: 'tok-p1', actorId: 'actor-p1', initiative: 18, order: 0 }],
            turnOrigin: null,
          },
        },
        entitySystem: { statusDefinitions: [] },
        worldV2: {
          schemaVersion: 4,
          id: 'world-transition',
          name: '跨图迁团测试',
          ruleset: { id: 'pf1e', version: '1.0.0' },
          activeSceneId: 'scene-a',
          statusDefinitions: [
            { id: 'heroism-perm', name: '长效祝福', category: 'buff', scopes: ['actor'], maxStacks: 1, changes: [] },
            { id: 'bless-short', name: '短时神恩', category: 'buff', scopes: ['actor'], maxStacks: 1, changes: [] },
            { id: 'barkskin-long', name: '树肤术', category: 'buff', scopes: ['actor'], maxStacks: 1, changes: [] },
            { id: 'rage-enc', name: '战意激昂', category: 'buff', scopes: ['actor'], maxStacks: 1, changes: [] },
            { id: 'magic-fang', name: '魔牙术', category: 'buff', scopes: ['actor'], maxStacks: 1, changes: [] },
            { id: 'haste', name: '加速术', category: 'buff', scopes: ['actor', 'token'], maxStacks: 1, changes: [] },
            { id: 'courage', name: '勇气光环', category: 'buff', scopes: ['actor', 'token'], maxStacks: 1, changes: [] },
          ],
          journals: [],
          templateLibrary: {},
          actors: [
            {
              id: 'actor-p1',
              name: '圣骑士',
              type: 'pc',
              partyId: 'party-alpha',
              disposition: 'friendly',
              auras: [{ id: 'aura-courage', name: '勇气光环', radiusMeters: 10, targets: 'allies', includeSelf: true }],
              prototypeToken: {
                texture: { src: null },
                color: '#3d9b63',
                diameterMeters: 1,
                showName: true,
                auras: [{ id: 'aura-proto', name: '守护微光', radiusMeters: 5, targets: 'allies' }],
              },
              system: {
                health: { current: 42, max: 50, temp: 8 },
                spells: { level1: { current: 2, max: 4 } },
                runtime: { customResources: [{ id: 'smite-evil', name: '破邪斩', current: 1, max: 2 }] },
              },
              effects: [
                { id: 'eff-perm', definitionId: 'heroism-perm', stacks: 1 },
                { id: 'eff-short', definitionId: 'bless-short', stacks: 1, duration: { unit: 'rounds', initial: 15, remaining: 15 } },
                { id: 'eff-long', definitionId: 'barkskin-long', stacks: 1, duration: { unit: 'rounds', initial: 30, remaining: 25 } },
                { id: 'eff-enc', definitionId: 'rage-enc', stacks: 1, encounterOnly: true },
              ],
            },
            {
              id: 'actor-p2',
              name: '法师',
              type: 'pc',
              partyId: 'party-alpha',
              disposition: 'friendly',
              system: {
                health: { current: 22, max: 24, temp: 0 },
                runtime: { customResources: [{ id: 'arcane-pool', name: '奥术池', current: 4, max: 5 }] },
              },
              effects: [],
            },
            {
              id: 'actor-wolf',
              name: '战狼伙伴',
              type: 'summon',
              partyId: 'party-alpha',
              disposition: 'friendly',
              system: { health: { current: 18, max: 18 } },
              effects: [],
            },
            {
              id: 'actor-npc',
              name: '城门守卫',
              type: 'npc',
              partyId: null,
              disposition: 'neutral',
              system: { health: { current: 16, max: 16 } },
              effects: [],
            },
          ],
          scenes: [
            {
              id: 'scene-a',
              name: '北宋兰州城',
              mapPackage: { id: 'map-a', version: '1.0.0' },
              tokens: [
                {
                  id: 'tok-p1', actorId: 'actor-p1', actorLink: true, actorDelta: null, name: '圣骑士',
                  placement: 'map', x: 20, y: 20, elevationMeters: 0, diameterMeters: 1, rotation: 0,
                  movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
                  light: { enabled: true, rangeMeters: 6, intensity: 1, color: '#fff3c4', elevationOffsetMeters: 0, occlusion: 'scene' },
                  controllerUserIds: ['u-p1'], visibility: { mode: 'public', userIds: [] },
                  vision: { enabled: true, preciseRangeOverrideMeters: 18, vagueRangeOverrideMeters: 30, overrideUserIds: [] },
                  locked: false, showName: true, effects: [],
                },
                {
                  id: 'tok-p2', actorId: 'actor-p2', actorLink: true, actorDelta: null, name: '法师',
                  placement: 'map', x: 22, y: 20, elevationMeters: 0, diameterMeters: 1, rotation: 0,
                  movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
                  light: { enabled: false, rangeMeters: 0, intensity: 1, color: '#fff3c4', elevationOffsetMeters: 0, occlusion: 'scene' },
                  controllerUserIds: ['u-p2'], visibility: { mode: 'public', userIds: [] },
                  vision: { enabled: true, preciseRangeOverrideMeters: null, vagueRangeOverrideMeters: null, overrideUserIds: [] },
                  locked: false, showName: true, effects: [{ id: 'eff-p2-aura', definitionId: 'courage', source: 'aura:tok-p1:aura-courage', isAura: true }],
                },
                {
                  id: 'tok-wolf', actorId: 'actor-wolf', actorLink: false, name: '战狼伙伴',
                  disposition: 'friendly',
                  auras: [{ id: 'aura-pack', name: '狼群压迫', radiusMeters: 3, targets: 'enemies' }],
                  actorDelta: {
                    system: { health: { current: 14, max: 18 } },
                    effects: [{ id: 'eff-wolf-buff', definitionId: 'magic-fang', stacks: 1, durationRounds: 10 }],
                  },
                  placement: 'map', x: 21, y: 22, elevationMeters: 0, diameterMeters: 1, rotation: 0,
                  movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
                  light: { enabled: true, rangeMeters: 4, intensity: 0.8, color: '#ffd166', elevationOffsetMeters: 0, occlusion: 'scene' },
                  controllerUserIds: ['u-p1'], visibility: { mode: 'party', userIds: [] },
                  vision: { enabled: true, preciseRangeOverrideMeters: 12, vagueRangeOverrideMeters: 20, overrideUserIds: [] },
                  locked: false, showName: true, effects: [{ id: 'eff-wolf-tok', definitionId: 'haste', stacks: 1, source: 'manual' }],
                },
                {
                  id: 'tok-guard', actorId: 'actor-npc', actorLink: false, name: '城门守卫',
                  disposition: 'neutral',
                  actorDelta: { system: { health: { current: 16, max: 16 } }, effects: [] },
                  placement: 'map', x: 24, y: 20, elevationMeters: 0, diameterMeters: 1, rotation: 0,
                  movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
                  light: { enabled: false, rangeMeters: 0, intensity: 1, color: '#fff3c4', elevationOffsetMeters: 0, occlusion: 'scene' },
                  controllerUserIds: [], visibility: { mode: 'public', userIds: [] },
                  vision: { enabled: true, preciseRangeOverrideMeters: null, vagueRangeOverrideMeters: null, overrideUserIds: [] },
                  locked: false, showName: true,
                  effects: [{ id: 'eff-guard-aura', definitionId: 'courage', source: 'aura:tok-p1:aura-courage', isAura: true }],
                  statuses: [{ id: 'aura-courage', statusId: 'aura-courage', source: 'aura:tok-p1:aura-courage', isAura: true }],
                },
              ],
              featureStates: { 'gate-north': { open: true } },
              markers: [{ id: 'm-1', kind: 'note', name: '线索', x: 18, y: 18, partyId: null, controllerUserIds: [], visibility: { mode: 'public', userIds: [] } }],
              attackAreas: [],
              sceneEvents: [
                { id: 'ev-crater-1', type: 'damage', objectIds: ['house-1'], clipHits: [], destructionTier: 'L0', craterPolygon: [{ x: 10, y: 10 }, { x: 14, y: 10 }, { x: 14, y: 14 }, { x: 10, y: 14 }] },
              ],
              fog: { schemaVersion: 1, cellSizeMeters: 5, exploredByParty: { 'party-alpha': { rows: { 4: [[2, 8]] } } } },
              settings: { gridVisible: true },
            },
            {
              id: 'scene-b',
              name: '地下大殿',
              mapPackage: { id: 'map-b', version: '1.0.0' },
              tokens: [],
              featureStates: {},
              markers: [],
              attackAreas: [],
              sceneEvents: [],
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
    getMapForScene: scene => maps.get(String(scene.id)) || mapA,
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
          const idx = sc.tokens.findIndex(t => t.id === op.payload.token.id);
          if (idx >= 0) sc.tokens[idx] = structuredClone(op.payload.token);
          else sc.tokens.push(structuredClone(op.payload.token));
        } else if (op.type === 'token.delete') {
          const sc = getScene(op.payload.sceneId);
          sc.tokens = sc.tokens.filter(t => t.id !== op.payload.tokenId);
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
      jsonrpc: '2.0',
      id: Math.floor(Math.random() * 10000),
      method: 'tools/call',
      params: { name, arguments: args },
    });
    assert.ok(!reply.error, reply.error?.message);
    assert.ok(!reply.result?.isError, reply.result?.content?.[0]?.text);
    return JSON.parse(reply.result.content[0].text);
  };

  return { world, callTool };
}

test('collectSceneAuras merges actor/prototype/token auras and evaluateAuraEffects clears orphan residues', () => {
  const { world } = makeBaseWorld();
  const worldV2 = world.state.preferences.worldV2;
  const sceneA = worldV2.scenes[0];
  const merged = collectSceneAuras(sceneA.tokens, worldV2.actors);
  assert.deepEqual(
    merged.map(a => `${a.sourceTokenId}:${a.id}`).sort(),
    ['tok-p1:aura-courage', 'tok-p1:aura-proto', 'tok-wolf:aura-pack'],
  );

  // When all aura sources leave the old scene, evaluateAuraEffects must still emit toRemove for orphan aura:* statuses.
  const guardOnly = [sceneA.tokens.find(t => t.id === 'tok-guard')];
  assert.equal(hasAuraStatusResidue(guardOnly), true);
  const diffs = evaluateAuraEffects({ tokens: guardOnly, auras: [], metersPerUnit: 1 });
  assert.deepEqual(diffs.toAdd, []);
  assert.equal(diffs.toRemove.length, 1);
  assert.equal(diffs.toRemove[0].tokenId, 'tok-guard');
  assert.equal(diffs.toRemove[0].source, 'aura:tok-p1:aura-courage');
});

test('get_map_state exposes spawnPoints for target scenes', async () => {
  const { callTool } = makeBaseWorld();
  const stateB = await callTool('get_map_state', { sceneId: 'scene-b' });
  assert.equal(stateB.spawnPoints.length, 1);
  assert.equal(stateB.spawnPoints[0].id, 'entry-b-hall');
  assert.equal(stateB.spawnPoints[0].label, '大殿入口');
  assert.equal(stateB.spawnPoints[0].defaultFormation, 'compact');
});

test('full party transition carries companions, PC state, auras, clears old-scene aura residue, and ends combat', async () => {
  const { world, callTool } = makeBaseWorld();
  const res = await callTool('transition_scene_tokens', {
    targetSceneId: 'scene-b',
    spawnPointId: 'entry-b-hall',
    scope: 'party',
    includeCompanions: true,
    tempBuffPolicy: 'keep',
  });
  assert.equal(res.sourceSceneId, 'scene-a');
  assert.equal(res.targetSceneId, 'scene-b');
  assert.equal(res.spawnPointId, 'entry-b-hall');
  assert.equal(res.activated, true);
  assert.equal(res.endedSourceCombat, true);
  assert.equal(res.migratedTokens.length, 3);
  assert.deepEqual(res.leftBehindTokenIds, ['tok-guard']);
  assert.equal(world.state.preferences.combatSystem.combat, null);

  const worldV2 = world.state.preferences.worldV2;
  const sceneA = worldV2.scenes[0];
  const sceneB = worldV2.scenes[1];
  assert.equal(worldV2.activeSceneId, 'scene-b');

  // Guard stays behind on scene-a with orphan aura from tok-p1 cleared.
  assert.deepEqual(sceneA.tokens.map(t => t.id), ['tok-guard']);
  assert.equal(sceneA.tokens[0].effects.length, 0);
  assert.equal(sceneA.tokens[0].statuses.length, 0);

  // PC canonical state + customResources + auras remain intact.
  const paladin = worldV2.actors.find(a => a.id === 'actor-p1');
  assert.deepEqual(paladin.system.health, { current: 42, max: 50, temp: 8 });
  assert.deepEqual(paladin.system.spells.level1, { current: 2, max: 4 });
  assert.deepEqual(paladin.system.runtime.customResources, [{ id: 'smite-evil', name: '破邪斩', current: 1, max: 2 }]);
  assert.equal(paladin.auras.length, 1);
  assert.equal(paladin.effects.length, 4);

  // Unlinked companion preserves actorDelta, effects, auras, vision, light, visibility, controllerUserIds, disposition.
  const wolf = sceneB.tokens.find(t => t.id === 'tok-wolf');
  assert.ok(wolf);
  assert.equal(wolf.actorLink, false);
  assert.equal(wolf.actorDelta.system.health.current, 14);
  assert.equal(wolf.actorDelta.effects[0].id, 'eff-wolf-buff');
  assert.equal(wolf.auras[0].id, 'aura-pack');
  assert.equal(wolf.light.enabled, true);
  assert.equal(wolf.vision.preciseRangeOverrideMeters, 12);
  assert.equal(wolf.visibility.mode, 'party');
  assert.deepEqual(wolf.controllerUserIds, ['u-p1']);
  assert.equal(wolf.disposition, 'friendly');

  // Companion aura keeps moving paladin's aura on mage when keep policy is active.
  const mage = sceneB.tokens.find(t => t.id === 'tok-p2');
  assert.equal(mage.effects.length, 1);

  // Spawn slots avoid pillar-1 at (50, 20).
  for (const tok of sceneB.tokens) {
    assert.ok(!(tok.x >= 49 && tok.x <= 51 && tok.y >= 19 && tok.y <= 21), `token ${tok.id} hit pillar-1`);
  }
});

test('selected split-party transition and includeCompanions=false leave unselected tokens behind', async () => {
  const { world, callTool } = makeBaseWorld();
  const res = await callTool('transition_scene_tokens', {
    targetSceneId: 'scene-b',
    spawnPointId: 'entry-b-hall',
    scope: 'selected',
    actorIds: ['actor-p2'],
    activateTargetScene: false,
  });
  assert.equal(res.activated, false);
  assert.equal(res.endedSourceCombat, false);
  assert.deepEqual(res.migratedTokens.map(t => t.actorId), ['actor-p2']);
  assert.deepEqual(res.leftBehindTokenIds.sort(), ['tok-guard', 'tok-p1', 'tok-wolf']);
  assert.equal(world.state.preferences.worldV2.activeSceneId, 'scene-a');

  const noComp = await callTool('transition_scene_tokens', {
    targetSceneId: 'scene-b',
    spawnPointId: 'entry-b-hall',
    scope: 'party',
    includeCompanions: false,
  });
  assert.deepEqual(noComp.migratedTokens.map(t => t.actorId), ['actor-p1']);
  assert.ok(noComp.leftBehindTokenIds.includes('tok-wolf'));
});

test('PF1e travel preserves duration until the next combat, explicit GM clear still applies', async () => {
  const { world, callTool } = makeBaseWorld();
  const sceneA = world.state.preferences.worldV2.scenes[0];
  const snapshotEvents = structuredClone(sceneA.sceneEvents);
  const snapshotDoors = structuredClone(sceneA.featureStates);
  const snapshotFog = structuredClone(sceneA.fog);
  const snapshotMarkers = structuredClone(sceneA.markers);

  // Travel minutes do not count as combat rounds.
  const toB = await callTool('transition_scene_tokens', {
    targetSceneId: 'scene-b',
    spawnPointId: 'entry-b-hall',
    tempBuffPolicy: 'advance_minutes',
    travelMinutes: 2,
  });
  const paladin = world.state.preferences.worldV2.actors.find(a => a.id === 'actor-p1');
  assert.equal(toB.durationPolicy, 'combat_only');
  assert.equal(toB.tempBuffPolicy, 'keep');
  assert.equal(paladin.effects.find(e => e.id === 'eff-short').duration.remaining, 15);
  assert.equal(paladin.effects.find(e => e.id === 'eff-long').duration.remaining, 25);
  assert.ok(paladin.effects.some(e => e.id === 'eff-perm'));
  assert.ok(!toB.clearedBuffs.some(b => b.reason === 'duration_expired'));

  // Plant a linked marker token back on scene-a to verify reuse without duplicating actorId tokens on return.
  sceneA.tokens.push({
    id: 'tok-p1-return-anchor', actorId: 'actor-p1', actorLink: true, actorDelta: null, name: '圣骑士',
    placement: 'map', x: 10, y: 10, elevationMeters: 0, diameterMeters: 1, rotation: 0,
    movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
    light: { enabled: false, rangeMeters: 0, intensity: 1, color: '#fff3c4', elevationOffsetMeters: 0, occlusion: 'scene' },
    controllerUserIds: ['u-p1'], visibility: { mode: 'public', userIds: [] },
    vision: { enabled: true, preciseRangeOverrideMeters: null, vagueRangeOverrideMeters: null, overrideUserIds: [] },
    locked: false, showName: true, effects: [],
  });

  // Return B -> A at negative-elevation spawn point with clear_encounter.
  const backA = await callTool('transition_scene_tokens', {
    targetSceneId: 'scene-a',
    spawnPointId: 'entry-a-dock',
    tempBuffPolicy: 'clear_encounter',
  });
  const p1Return = backA.migratedTokens.find(m => m.actorId === 'actor-p1');
  assert.equal(p1Return.reused, true);
  assert.equal(p1Return.tokenId, 'tok-p1-return-anchor');
  assert.equal(p1Return.elevationMeters, -1.5);
  assert.equal(p1Return.rotation, 90);
  assert.equal(sceneA.tokens.filter(t => t.actorId === 'actor-p1').length, 1);

  // clear_encounter removed remaining short-duration & encounterOnly buffs, kept permanent.
  const paladinAfterReturn = world.state.preferences.worldV2.actors.find(a => a.id === 'actor-p1');
  assert.deepEqual(paladinAfterReturn.effects.map(e => e.id), ['eff-perm']);
  assert.equal(world.state.preferences.worldV2.activeSceneId, 'scene-a');

  // Scene A destruction, doors, fog, and markers remain 100% intact.
  assert.deepEqual(sceneA.sceneEvents, snapshotEvents);
  assert.deepEqual(sceneA.featureStates, snapshotDoors);
  assert.deepEqual(sceneA.fog, snapshotFog);
  assert.deepEqual(sceneA.markers, snapshotMarkers);
});
test('selected owner takes only opted-in followers and returns without duplicates', async () => {
  const { world, callTool } = makeBaseWorld();
  const scene = world.state.preferences.worldV2.scenes[0];
  const wolf = scene.tokens.find(t => t.id === 'tok-wolf');
  Object.assign(wolf, { ownerActorId: 'actor-p1', affiliationType: 'companion', followOnTransition: true });
  scene.tokens.push({ ...structuredClone(wolf), id: 'orb', actorId: 'actor-p1', affiliationType: 'light_construct', followOnTransition: false });
  for (const [targetSceneId, spawnPointId] of [['scene-b','entry-b-hall'], ['scene-a','entry-a-dock']]) {
    const result = await callTool('transition_scene_tokens', { targetSceneId, spawnPointId, scope: 'selected', actorIds: ['actor-p1'] });
    assert.deepEqual(result.migratedTokens.map(t => t.actorId).sort(), ['actor-p1','actor-wolf']);
    const scenes = world.state.preferences.worldV2.scenes;
    assert.equal(scenes.flatMap(s => s.tokens).filter(t => t.id === 'tok-wolf').length, 1);
    assert.ok(scenes[0].tokens.some(t => t.id === 'orb'));
  }
});
