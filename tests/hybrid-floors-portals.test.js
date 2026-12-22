import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareMapPackage, resolveFeatureFloorId } from '../src/map-package/contract.js';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { createInitialState, commitProgressiveDamageEvent, deriveSceneState } from '../src/engine/state.js';

const TINY_WEBP_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="27"><rect width="36" height="27" fill="#7c8f63"/></svg>',
  'utf8',
);

test('prepareMapPackage stays backward-compatible when floors/portals are omitted and normalizes them when provided', () => {
  const legacy = prepareMapPackage({
    id: 'legacy-map',
    version: '1.0.0',
    width: 30,
    height: 20,
    layers: ['base', 'structure'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"/>',
    features: [
      { id: 'w1', category: 'wall', geometry: { type: 'polygon', points: [[2, 2], [6, 2], [6, 3], [2, 3]] } },
    ],
  }, { source: 'test' });
  assert.equal(legacy.floors, undefined);
  assert.equal(legacy.portals, undefined);
  assert.equal(legacy.features[0].floorId, undefined);
  assert.equal(resolveFeatureFloorId(legacy.features[0]), 'L4-1');

  const multiFloor = prepareMapPackage({
    id: 'inn-test',
    version: '1.0.0',
    width: 36,
    height: 27,
    layers: ['L0', 'L1', 'L2', 'L3', 'L4'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="27"/>',
    floors: [
      { id: 'L4-1', name: '一楼大厅', baseElevationMeters: 0, baseImage: 'assets/floor1.webp' },
      { id: 'L4-2', name: '二楼客房', baseElevationMeters: 3.5, baseImage: 'assets/floor2.webp' },
      {
        id: 'L4-roof',
        name: '木瓦屋顶',
        baseElevationMeters: 7.0,
        baseImage: 'assets/roof.webp',
        roofAutoHideZones: [[[6, 6], [30, 6], [30, 19.5], [6, 19.5]]],
      },
    ],
    features: [
      {
        id: 'wall-f1',
        category: 'wall',
        floorId: 'L4-1',
        geometry: { type: 'polygon', points: [[6, 6], [16, 6], [16, 7], [6, 7]] },
      },
      {
        id: 'wall-f2',
        category: 'wall',
        floorId: 'L4-2',
        geometry: { type: 'polygon', points: [[8, 8], [14, 8], [14, 9], [8, 9]] },
      },
    ],
    portals: [
      {
        id: 'stairs-up',
        kind: 'floor',
        label: '上二楼',
        x: 22,
        y: 16,
        floorId: 'L4-1',
        targetFloorId: 'L4-2',
        targetX: 22,
        targetY: 14,
      },
      {
        id: 'exit-to-street',
        kind: 'scene',
        label: '返回大街',
        x: 18,
        y: 23,
        targetMapId: 'lanzhou-song-city',
        targetSpawnId: 'spawn_inn_gate',
      },
    ],
  }, { source: 'test' });

  assert.equal(multiFloor.floors.length, 3);
  assert.equal(multiFloor.floors[2].kind, 'roof');
  assert.equal(multiFloor.floors[2].roofAutoHideZones.length, 1);
  assert.equal(multiFloor.features[0].floorId, 'L4-1');
  assert.equal(multiFloor.features[1].floorId, 'L4-2');
  assert.equal(multiFloor.portals.length, 2);
  assert.equal(multiFloor.portals[0].targetElevationMeters, 3.5);
  assert.equal(multiFloor.portals[1].floorId, 'L4-1');
  assert.equal(multiFloor.portals[1].targetMapId, 'lanzhou-song-city');
});

test('prepareMapPackage rejects duplicate floors, unknown targetFloorId, and invalid portal kind', () => {
  assert.throws(() => prepareMapPackage({
    id: 'bad-floors',
    version: '1.0.0',
    width: 20,
    height: 20,
    layers: ['L4'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    floors: [{ id: 'L4-1' }, { id: 'L4-1' }],
  }), /duplicate floor id/);

  assert.throws(() => prepareMapPackage({
    id: 'bad-portal-floor',
    version: '1.0.0',
    width: 20,
    height: 20,
    layers: ['L4'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    floors: [{ id: 'L4-1' }],
    portals: [{ id: 'p1', kind: 'floor', x: 5, y: 5, targetFloorId: 'L4-9', targetX: 5, targetY: 5 }],
  }), /not declared in floors/);

  assert.throws(() => prepareMapPackage({
    id: 'bad-portal-kind',
    version: '1.0.0',
    width: 20,
    height: 20,
    layers: ['L4'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    portals: [{ id: 'p1', kind: 'teleport-invalid', x: 5, y: 5 }],
  }), /must be "floor" or "scene"/);
});

test('buildStandardMapFromSource supports Painted Base clipping, multi-floor overlays, portals, and progressive destruction', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-hybrid-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  await writeFile(path.join(dir, 'floor1.svg'), TINY_WEBP_SVG);
  await writeFile(path.join(dir, 'floor2.svg'), TINY_WEBP_SVG);
  await writeFile(path.join(dir, 'roof.svg'), TINY_WEBP_SVG);

  const mapSource = {
    id: 'hybrid-inn-sample',
    name: '混合管线酒馆测试',
    version: '1.0.0',
    gridCols: 24,
    gridRows: 18,
    gridSizeMeters: 1.5,
    pixelsPerGrid: 128,
    floors: [
      { id: 'L4-1', name: '一楼大厅', baseElevationMeters: 0, baseImage: 'floor1.svg' },
      { id: 'L4-2', name: '二楼客房', baseElevationMeters: 3.5, baseImage: 'floor2.svg', defaultVisible: false },
      {
        id: 'L4-roof',
        name: '木瓦屋顶',
        kind: 'roof',
        baseElevationMeters: 7.0,
        baseImage: 'roof.svg',
        roofAutoHideZones: [[[6, 6], [30, 6], [30, 19.5], [6, 19.5]]],
      },
    ],
    L4: [
      {
        id: 'north-wall',
        name: '北侧石墙',
        category: 'wall',
        material: 'stone',
        floorId: 'L4-1',
        x: 6,
        y: 6,
        width: 12,
        height: 1,
      },
      {
        id: 'hall-table',
        name: '木桌',
        category: 'prop',
        material: 'fragile',
        floorId: 'L4-1',
        x: 12,
        y: 12,
        width: 3,
        height: 2,
      },
      {
        id: 'upper-partition',
        name: '二楼木隔断',
        category: 'wall',
        material: 'wood',
        floorId: 'L4-2',
        x: 14,
        y: 8,
        width: 1,
        height: 6,
      },
    ],
    portals: [
      {
        id: 'stairs-1f-to-2f',
        kind: 'floor',
        label: '上二楼',
        x: 24,
        y: 15,
        floorId: 'L4-1',
        targetFloorId: 'L4-2',
        targetX: 24,
        targetY: 13,
      },
      {
        id: 'door-to-street',
        kind: 'scene',
        label: '返回大街',
        x: 18,
        y: 22.5,
        targetMapId: 'lanzhou-song-city',
        targetSpawnId: 'spawn_inn_gate',
      },
    ],
    spawnPoints: [
      { id: 'spawn_front', name: '前门外', x: 18, y: 22.5, elevationMeters: 0, defaultFormation: 'compact' },
    ],
  };

  await writeFile(path.join(dir, 'map-source.json'), JSON.stringify(mapSource, null, 2), 'utf8');

  const built = await buildStandardMapFromSource(dir, { assetIndex: { formatVersion: 2, resources: [] } });
  assert.equal(built.data.floors.length, 3);
  assert.equal(built.data.portals.length, 2);
  assert.ok(built.svg.includes('id="base-painted-l2"'), 'Should render painted base image on L2');
  assert.ok(built.svg.includes('data-base-slice="true"'), 'Should slice L4 entities from painted base via clipPath');
  assert.ok(built.svg.includes('id="base-slice-north-wall-clip-'), 'Should generate clipPath for north-wall');
  assert.ok(built.svg.includes('id="layer-floor-L4-2"'), 'Should emit L4-2 floor overlay layer');
  assert.ok(built.svg.includes('id="layer-floor-L4-roof"'), 'Should emit L4-roof overlay layer');

  const report = validateMapSource({ data: built.data, svg: built.svg, assets: built.assets });
  assert.equal(report.ok, true, JSON.stringify(report.errors));

  const archiveBytes = buildMapArchive({
    data: built.data,
    svg: built.svg,
    assets: built.assets,
    metadata: { author: 'unit-test' },
  });
  const inspected = inspectMapArchive(archiveBytes);
  const prepared = prepareMapPackage({ ...inspected.data, svg: inspected.svg }, { source: 'archive' });
  assert.equal(prepared.floors.length, 3);
  assert.equal(prepared.portals.length, 2);

  // Fireball hitting hall-table should transition it cleanly to L3 ruins.
  let scene = createInitialState(prepared);
  const blast = { id: 'fb1', shape: 'circle', origin: { x: 13.5, y: 13 }, radius: 4 };
  scene = commitProgressiveDamageEvent(scene, blast, prepared.features, ['prop']).state;
  const derived = deriveSceneState(scene.sceneEvents);
  assert.equal(derived.featureLayers['hall-table'], 'L3');
});

test('validateMapSource catches invalid floorId, out-of-bounds auto-hide zones, missing floor baseImage, and bad portals', () => {
  const report = validateMapSource({
    data: {
      id: 'invalid-multi-floor',
      name: '非法多楼层测试',
      version: '1.0.0',
      width: 30,
      height: 20,
      metersPerUnit: 1,
      layerPlan: [{ id: 'L4', role: 'structure', sourceLayers: ['L4'] }],
      artAssets: { ruins: { default: { normal: 'assets/ruin.svg', severe: 'assets/ruin.svg' } } },
      floors: [
        {
          id: 'L4-1',
          name: '1F',
          baseImage: 'assets/missing-floor1.webp',
        },
        {
          id: 'L4-roof',
          name: '屋顶',
          roofAutoHideZones: [[[5, 5], [35, 5], [35, 15], [5, 15]]],
        },
      ],
      features: [
        {
          id: 'bad-floor-wall',
          category: 'wall',
          floorId: 'L4-99',
          geometry: { type: 'polygon', points: [[2, 2], [6, 2], [6, 3], [2, 3]] },
          capabilities: { destructible: true },
        },
      ],
      portals: [
        { id: 'bad-p1', kind: 'floor', x: 10, y: 10, targetFloorId: 'L4-missing', targetX: 40, targetY: 10 },
        { id: 'bad-p2', kind: 'scene', x: 10, y: 10, targetMapId: '' },
      ],
    },
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><g data-layer="L4"/></svg>',
    assets: new Map([['assets/ruin.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8')]]),
  });

  assert.equal(report.ok, false);
  assert.ok(report.errors.some(e => e.code === 'missing_asset_file'));
  assert.ok(report.errors.some(e => e.code === 'polygon_out_of_bounds'));
  assert.ok(report.errors.some(e => e.code === 'unknown_feature_floor_id'));
  assert.ok(report.errors.some(e => e.code === 'unknown_portal_target_floor'));
  assert.ok(report.errors.some(e => e.code === 'portal_target_out_of_bounds'));
  assert.ok(report.errors.some(e => e.code === 'invalid_portal_target_scene'));
});
