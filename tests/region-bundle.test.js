import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REGION_BUNDLE_KIND,
  buildMapArchive,
  buildRegionBundleArchive,
  extractRegionBundleScene,
  inspectMapArchive,
  inspectRegionBundleArchive,
  registerRegionBundleScenes,
} from '../src/packages/map-archive.js';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';
import { createMcpRuntime } from '../mcp/src/runtime.mjs';
import { applyWorldOperations } from '../src/world/operations.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO_BUNDLE_PATH = path.join(ROOT, 'resources', 'bundled-maps', '北宋兰州城-1.3.0.rpgmap');
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

function makeMinimalSceneData(id, { portals = [], extraFeatures = [] } = {}) {
  return {
    id,
    version: '1.0.0',
    mapPackageApiVersion: 1,
    name: id,
    width: 20,
    height: 16,
    metersPerUnit: 1,
    gridSizeMeters: 2,
    layers: [
      { id: 'ground', role: 'base' },
      { id: 'structures', role: 'structure' },
    ],
    artAssets: {
      ground: 'assets/shared.png',
      ruins: {
        default: {
          normal: 'assets/shared.png',
          severe: 'assets/shared.png',
        },
      },
    },
    spawnPoints: [{ id: 'sp-entry', name: '入口', x: 10, y: 10, radiusMeters: 3 }],
    portals,
    features: extraFeatures,
  };
}

function makeMinimalSvg(features = []) {
  const polys = features.map(f => `<polygon data-feature-id="${f.id}" points="${f.geometry.points.map(p => p.join(',')).join(' ')}" fill="#666"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 16"><image href="assets/shared.png" width="20" height="16"/>${polys}</svg>`;
}

test('Region Bundle packs, deduplicates shared assets, validates fingerprint, and extracts scenes', () => {
  const archive1 = buildRegionBundleArchive({
    id: 'test-bundle',
    version: '1.0.0',
    title: '测试区域包',
    metadata: { generatedAt: '2026-01-01T00:00:00Z' },
    scenes: [
      {
        sceneKey: 'ov',
        role: 'overview',
        name: '总览',
        data: makeMinimalSceneData('test-ov', {
          portals: [{ id: 'p-hub', kind: 'scene', x: 10, y: 10, targetSceneKey: 'hub' }],
        }),
        svg: makeMinimalSvg(),
        assets: new Map([['assets/shared.png', PNG_1X1]]),
      },
      {
        sceneKey: 'hub',
        role: 'district-hub',
        parentSceneKey: 'ov',
        name: '街区',
        data: makeMinimalSceneData('test-hub', {
          portals: [{ id: 'p-tpl', kind: 'scene', spawnMode: 'lazy-template', x: 10, y: 10, templateSceneKey: 'tpl' }],
        }),
        svg: makeMinimalSvg(),
        assets: new Map([['assets/shared.png', PNG_1X1]]),
      },
      {
        sceneKey: 'tpl',
        role: 'template',
        parentSceneKey: 'hub',
        name: '民宅母版',
        data: makeMinimalSceneData('test-tpl'),
        svg: makeMinimalSvg(),
        assets: new Map([['assets/shared.png', PNG_1X1]]),
      },
    ],
  });

  const archive2 = buildRegionBundleArchive({
    id: 'test-bundle',
    version: '1.0.0',
    title: '测试区域包',
    metadata: { generatedAt: '2026-12-21T00:00:00Z' },
    scenes: [
      {
        sceneKey: 'ov',
        role: 'overview',
        name: '总览',
        data: makeMinimalSceneData('test-ov', {
          portals: [{ id: 'p-hub', kind: 'scene', x: 10, y: 10, targetSceneKey: 'hub' }],
        }),
        svg: makeMinimalSvg(),
        assets: new Map([['assets/shared.png', PNG_1X1]]),
      },
      {
        sceneKey: 'hub',
        role: 'district-hub',
        parentSceneKey: 'ov',
        name: '街区',
        data: makeMinimalSceneData('test-hub', {
          portals: [{ id: 'p-tpl', kind: 'scene', spawnMode: 'lazy-template', x: 10, y: 10, templateSceneKey: 'tpl' }],
        }),
        svg: makeMinimalSvg(),
        assets: new Map([['assets/shared.png', PNG_1X1]]),
      },
      {
        sceneKey: 'tpl',
        role: 'template',
        parentSceneKey: 'hub',
        name: '民宅母版',
        data: makeMinimalSceneData('test-tpl'),
        svg: makeMinimalSvg(),
        assets: new Map([['assets/shared.png', PNG_1X1]]),
      },
    ],
  });

  const inspected1 = inspectRegionBundleArchive(archive1);
  const inspected2 = inspectRegionBundleArchive(archive2);
  assert.equal(inspected1.manifest.kind, REGION_BUNDLE_KIND);
  assert.equal(inspected1.manifest.assetStats.rawCount, 3);
  assert.equal(inspected1.manifest.assetStats.dedupedCount, 1);
  assert.ok(inspected1.manifest.assetStats.savedBytes > 0);
  assert.equal(inspected1.fingerprint, inspected2.fingerprint);

  const extractedHub = extractRegionBundleScene(inspected1, 'hub');
  assert.equal(extractedHub.id, 'test-hub');
  assert.equal(extractedHub.role, 'district-hub');
  assert.equal(extractedHub.parentSceneKey, 'ov');
  assert.equal(extractedHub.bundle.id, 'test-bundle');
});

test('Region Bundle rejects circular parentSceneKey and dangling targetSceneKey/templateSceneKey', () => {
  assert.throws(() => buildRegionBundleArchive({
    id: 'bad-cycle',
    version: '1.0.0',
    scenes: [
      { sceneKey: 'a', role: 'overview', parentSceneKey: 'b', data: makeMinimalSceneData('a-1'), svg: makeMinimalSvg(), assets: { 'assets/shared.png': PNG_1X1 } },
      { sceneKey: 'b', role: 'district-hub', parentSceneKey: 'a', data: makeMinimalSceneData('b-1'), svg: makeMinimalSvg(), assets: { 'assets/shared.png': PNG_1X1 } },
    ],
  }), /circular parentSceneKey/);

  assert.throws(() => buildRegionBundleArchive({
    id: 'bad-target',
    version: '1.0.0',
    scenes: [
      {
        sceneKey: 'a',
        role: 'overview',
        data: makeMinimalSceneData('a-1', { portals: [{ id: 'p1', kind: 'scene', x: 5, y: 5, targetSceneKey: 'missing' }] }),
        svg: makeMinimalSvg(),
        assets: { 'assets/shared.png': PNG_1X1 },
      },
    ],
  }), /unknown targetSceneKey/);

  assert.throws(() => buildRegionBundleArchive({
    id: 'bad-tpl',
    version: '1.0.0',
    scenes: [
      {
        sceneKey: 'a',
        role: 'overview',
        data: makeMinimalSceneData('a-1', { portals: [{ id: 'p1', kind: 'scene', spawnMode: 'lazy-template', x: 5, y: 5, templateSceneKey: 'missing-tpl' }] }),
        svg: makeMinimalSvg(),
        assets: { 'assets/shared.png': PNG_1X1 },
      },
    ],
  }), /unknown templateSceneKey/);
});

test('Lanzhou Region Bundle imports cleanly, hides template, and completes full MCP portal loop', async () => {
  const bytes = await readFile(DEMO_BUNDLE_PATH);
  const inspected = inspectRegionBundleArchive(bytes);
  assert.equal(inspected.manifest.id, 'lanzhou-region');
  assert.ok(inspected.manifest.assetStats.dedupedCount >= 20, 'Realistic Song assets should be bundled');
  for (const key of ['overview', 'district-hub', 'house-template']) {
    const rec = inspected.scenes.get(key);
    assert.ok(rec, `Missing scene ${key}`);
    assert.ok(!rec.svg.includes('<text'), `Scene ${key} SVG must not contain hard-coded placeholder <text> labels`);
  }

  // Verify district-hub has 2 independent roofAutoHideZone IDs
  const hub = extractRegionBundleScene(inspected, 'district-hub');
  const roofFloor = hub.data.floors.find(f => f.id === 'L4-roof');
  assert.ok(roofFloor);
  assert.equal(roofFloor.roofAutoHideZones.length, 2);
  assert.notEqual(roofFloor.roofAutoHideZones[0].id, roofFloor.roofAutoHideZones[1].id);

  // Install into MapPackageStore and verify sub-scene resolution
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-region-bundle-test-'));
  try {
    const store = await new MapPackageStore({ root: tmpDir }).initialize();
    const installed = await store.install(bytes);
    assert.equal(installed.kind, 'region-bundle');
    assert.equal(installed.bundleGroupId, 'lanzhou-region');
    const legacy = { activeSceneId: 'old-id', scenes: [{ id: 'old-id', name: '自定义总览',
      mapPackage: { id: 'lanzhou-region-demo', version: installed.version }, tokens: [{ id: 'pc' }],
      featureStates: { gate: { open: true } }, lights: [] }] };
    const upgraded = store.completeRegionWorld(legacy);
    assert.deepEqual(store.completeRegionWorld(upgraded), upgraded);
    assert.equal(legacy.scenes.length, 1);
    assert.equal(upgraded.activeSceneId, 'old-id');
    assert.equal(upgraded.scenes[0].name, '自定义总览');
    assert.deepEqual(upgraded.scenes[0].tokens, legacy.scenes[0].tokens);
    assert.deepEqual(upgraded.scenes[0].featureStates, legacy.scenes[0].featureStates);
    assert.deepEqual(upgraded.scenes.map(scene => scene.sceneKey), ['overview', 'district-hub']);
    assert.equal(upgraded.regionBundleTemplates[installed.id]['house-template'].mapPackage.id, 'lanzhou-demo-house-tpl');
    assert.equal(installed.reused, false);
    const hubPkg = store.get({ id: 'lanzhou-demo-south-market', version: inspected.manifest.version });
    assert.equal(hubPkg.manifest.bundleGroupId, 'lanzhou-region');
    assert.equal(hubPkg.manifest.sceneKey, 'district-hub');

    // Register into a World v4
    const baseWorld = {
      schemaVersion: 4,
      id: 'w-lanzhou-test',
      name: '兰州示范战役',
      ruleset: { id: 'pf1e', version: '1.0.0' },
      activeSceneId: 'scene-lanzhou-region-overview',
      actors: [
        {
          id: 'actor-hero',
          name: '郭靖',
          type: 'pc',
          disposition: 'friendly',
          system: { hp: { value: 24, max: 24 } },
        },
      ],
      scenes: [],
    };
    const { world: regWorld, registeredScenes, registeredTemplates } = registerRegionBundleScenes(
      baseWorld,
      inspected,
      { activateSceneKey: 'overview' },
    );
    assert.equal(registeredScenes.length, 2);
    assert.equal(registeredTemplates.length, 1);
    assert.equal(regWorld.scenes.some(s => s.role === 'template'), false);
    assert.ok(regWorld.regionBundleTemplates['lanzhou-region']['house-template']);

    // Place PC near overview portal
    const overviewScene = regWorld.scenes.find(s => s.sceneKey === 'overview');
    overviewScene.tokens.push({
      id: 'tok-hero',
      actorId: 'actor-hero',
      actorLink: true,
      name: '郭靖',
      placement: 'map',
      x: 18,
      y: 12,
      diameterMeters: 1,
      elevationMeters: 0,
      visibility: { mode: 'public' },
    });

    // One party member is travelling. Only that member's opted-in companion should follow.
    for (const [id, ownerActorId, followOnTransition, affiliationType] of [
      ['pet', 'actor-hero', true, 'companion'],
      ['stay', 'actor-hero', false, 'summon'],
      ['orb', 'actor-hero', false, 'light_construct'],
      ['other', 'actor-other', true, 'follower'],
    ]) {
      regWorld.actors.push({ id: 'actor-' + id + '-aff', type: 'summon', name: id, disposition: 'friendly' });
      overviewScene.tokens.push({ ...overviewScene.tokens[0], id, actorId: 'actor-' + id + '-aff', actorLink: false,
        ownerActorId, affiliationType, followOnTransition, controllerUserIds: ['shared'] });
    }
    regWorld.actors.push({ id: 'actor-other', type: 'pc', name: '留守角色', disposition: 'friendly' });
    overviewScene.tokens[0].controllerUserIds = ['shared'];
    let worldState = {
      worldId: 'w-lanzhou-test',
      revision: 1,
      state: {
        preferences: {
          worldV2: regWorld,
          entitySystem: { actors: regWorld.actors, tokens: overviewScene.tokens, statusDefinitions: [] },
        },
        sceneEvents: [],
        markers: [],
        attackAreas: [],
      },
    };
    const ruleset = infiniteHorrorRuleset;
    const mcp = createMcpRuntime({
      getWorld: () => worldState,
      getMapForScene: scene => store.mapForScene(scene),
      getMapById: mapId => {
        try { return store.get({ id: mapId, version: inspected.manifest.version }); } catch { return null; }
      },
      getRuleset: () => ruleset,
      commitOperations: async (payload) => {
        const ops = Array.isArray(payload) ? payload : payload.operations;
        const applied = applyWorldOperations(worldState.state, ops, { ruleset });
        worldState = { ...worldState, revision: worldState.revision + 1, state: applied.state };
        return { revision: worldState.revision, results: applied.results };
      },
    });

    const callTool = async (name, args = {}) => {
      const res = await mcp.callTool(name, args);
      assert.ok(!res.isError, `MCP tool ${name} failed: ${res.content?.[0]?.text}`);
      return JSON.parse(res.content[0].text);
    };

    // 1. Check list_scene_portals includes region bundle metadata
    const ovPortals = await callTool('list_scene_portals');
    assert.equal(ovPortals.bundleGroupId, 'lanzhou-region');
    assert.equal(ovPortals.sceneKey, 'overview');
    assert.equal(ovPortals.role, 'overview');

    // 2. overview -> district-hub
    const toHub = await callTool('use_portal', { portalId: 'portal-to-south-market' });
    assert.equal(toHub.targetSceneId, 'scene-lanzhou-region-district-hub');

    // Move hero near courtyard house portal
    const hubScene = worldState.state.preferences.worldV2.scenes.find(s => s.id === toHub.targetSceneId);
    assert.deepEqual(hubScene.tokens.map(t => t.id).sort(), ['pet', 'tok-hero']);
    assert.deepEqual(worldState.state.preferences.worldV2.scenes.find(s => s.sceneKey === 'overview').tokens
      .map(t => t.id).sort(), ['orb', 'other', 'stay']);
    const heroInHub = hubScene.tokens.find(t => t.actorId === 'actor-hero');
    heroInHub.x = 27;
    heroInHub.y = 15.8;

    // 3. district-hub -> lazy clone house-template
    const enterHouse1 = await callTool('use_portal', { portalId: 'portal-enter-courtyard-house' });
    assert.equal(enterHouse1.templateInstance.created, true);
    const houseSceneId = enterHouse1.targetSceneId;
    const houseScene = worldState.state.preferences.worldV2.scenes.find(s => s.id === houseSceneId);
    assert.equal(houseScene.role, 'template-instance');
    assert.equal(houseScene.bundleGroupId, 'lanzhou-region');
    assert.equal(houseScene.parentSceneKey, 'district-hub');
    assert.equal(houseScene.tokens.filter(t => t.id === 'pet').length, 1);
    assert.ok(houseScene.dynamicPortals.some(p => p.isReturnPortal));

    // 4. Clean exit auto-recycles instance and marks exploredPortalIds
    const returnPortalId = houseScene.dynamicPortals.find(p => p.isReturnPortal).id;
    const exitClean = await callTool('use_portal', { portalId: returnPortalId });
    assert.equal(worldState.state.preferences.worldV2.scenes.flatMap(s => s.tokens).filter(t => t.id === 'pet').length, 1);
    assert.equal(exitClean.templateInstance.recycled, true);
    assert.equal(worldState.state.preferences.worldV2.scenes.some(s => s.id === houseSceneId), false);
    const hubAfterClean = worldState.state.preferences.worldV2.scenes.find(s => s.sceneKey === 'district-hub');
    assert.ok(hubAfterClean.exploredPortalIds.includes('portal-enter-courtyard-house'));

    // 5. Re-enter, GM pin, exit -> retained permanently!
    const enterHouse2 = await callTool('use_portal', { portalId: 'portal-enter-courtyard-house' });
    assert.equal(enterHouse2.templateInstance.created, true);
    const house2 = worldState.state.preferences.worldV2.scenes.find(s => s.id === enterHouse2.targetSceneId);
    house2.pinnedByGm = true;
    const ret2Id = house2.dynamicPortals.find(p => p.isReturnPortal).id;
    const exitPinned = await callTool('use_portal', { portalId: ret2Id });
    assert.equal(exitPinned.templateInstance.recycled, false);
    assert.equal(exitPinned.templateInstance.retained, true);
    assert.equal(exitPinned.templateInstance.reason, 'pinned-by-gm');
    assert.ok(worldState.state.preferences.worldV2.scenes.some(s => s.id === enterHouse2.targetSceneId));

    // Re-enter reuses retained instance
    const enterHouse3 = await callTool('use_portal', { portalId: 'portal-enter-courtyard-house' });
    assert.equal(enterHouse3.templateInstance.created, false);
    assert.equal(enterHouse3.targetSceneId, enterHouse2.targetSceneId);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('Single-scene .rpgmap archive remains 100% backward compatible', () => {
  const singleArchive = buildMapArchive({
    data: makeMinimalSceneData('legacy-single-map'),
    svg: makeMinimalSvg(),
    assets: new Map([['assets/shared.png', PNG_1X1]]),
  });
  const inspected = inspectMapArchive(singleArchive);
  assert.equal(inspected.manifest.id, 'legacy-single-map');
  assert.equal(inspected.manifest.kind, undefined);
  assert.equal(inspected.data.id, 'legacy-single-map');
});
