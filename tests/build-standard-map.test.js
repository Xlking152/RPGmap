import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { allocateSpawnSlots } from '../src/spatial/kernel.js';
import { createInitialState, commitProgressiveDamageEvent, deriveSceneState } from '../src/engine/state.js';

test('buildStandardMapFromSource produces valid .rpgmap with 5-layer destruction, bridge, elevation, door, and spawn slots', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-std-map-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const mapSource = {
    id: 'test-valley-crossing',
    name: '测试溪谷木桥',
    version: '1.0.0',
    theme: 'neutral-nature',
    gridCols: 24,
    gridRows: 18,
    gridSizeMeters: 1.5,
    pixelsPerGrid: 128,
    L2: {
      fill: '#c7c4ae',
      waterBodies: [
        {
          id: 'stream-1',
          name: '溪流',
          isWater: true,
          waterLevelMeters: 0,
          polygon: [[0, 11], [36, 11], [36, 15], [0, 15]],
        },
      ],
    },
    terrainElevationZones: [
      {
        id: 'north-hill',
        name: '北坡高地',
        kind: 'hill',
        elevationMeters: 4,
        polygon: [[2, 1], [14, 1], [14, 7], [2, 7]],
      },
    ],
    L4: [
      {
        id: 'wood-bridge',
        name: '跨溪木桥',
        category: 'bridge',
        material: 'wood',
        bridgeOverWater: true,
        blocksMovement: false,
        blocksVision: false,
        x: 15,
        y: 10.5,
        width: 6,
        height: 5,
      },
      {
        id: 'guard-house',
        name: '石砌哨屋',
        category: 'building',
        material: 'stone',
        blockingHeightMeters: 4,
        x: 24,
        y: 3,
        width: 6,
        height: 5,
        showLabel: true,
        doors: [
          {
            id: 'guard-house-door',
            name: '哨屋木门',
            x: 26,
            y: 7.4,
            width: 1.5,
            height: 0.7,
          },
        ],
      },
    ],
    spawnPoints: [
      {
        id: 'spawn_south',
        name: '南岸大道',
        x: 18,
        y: 21,
        elevationMeters: 0,
        defaultFormation: 'compact',
      },
      {
        id: 'spawn_hill',
        name: '北坡营地',
        x: 8,
        y: 4,
        defaultFormation: 'spread',
      },
    ],
  };

  await writeFile(path.join(dir, 'map-source.json'), JSON.stringify(mapSource, null, 2), 'utf8');

  const built = await buildStandardMapFromSource(dir, { assetIndex: { formatVersion: 2, resources: [] } });
  assert.equal(built.data.width, 36);
  assert.equal(built.data.height, 27);
  assert.equal(built.data.floodRules.enabled, true);
  assert.equal(built.data.floodRules.mode, 'static-bfs');
  assert.equal(built.data.destructionRules.progressive, true);

  const report = validateMapSource({ data: built.data, svg: built.svg, assets: built.assets });
  assert.equal(report.ok, true, JSON.stringify(report.errors));

  const archiveBytes = buildMapArchive({
    data: built.data,
    svg: built.svg,
    assets: built.assets,
    metadata: { author: 'unit-test' },
  });
  const inspected = inspectMapArchive(archiveBytes);
  assert.equal(inspected.manifest.id, 'test-valley-crossing');
  assert.equal(inspected.data.features.length, 3);

  const prepared = prepareMapPackage({ ...inspected.data, svg: inspected.svg }, { source: 'archive' });
  const hillSlots = allocateSpawnSlots(prepared, { sceneEvents: [], featureStates: {}, tokens: [] }, prepared.spawnPoints[1], 4);
  assert.equal(hillSlots.length, 4);
  for (const slot of hillSlots) assert.equal(slot.elevationMeters, 4);

  // Verify progressive 5-layer destruction works cleanly on assembled guard-house and bridgeOverWater.
  let scene = createInitialState(prepared);
  const houseBlast = { id: 'b1', shape: 'circle', origin: { x: 27, y: 5.5 }, radius: 5 };
  scene = commitProgressiveDamageEvent(scene, houseBlast, prepared.features, ['building']).state;
  let derived = deriveSceneState(scene.sceneEvents);
  assert.equal(derived.featureLayers['guard-house'], 'L3');

  const bridgeBlast = { id: 'b2', shape: 'circle', origin: { x: 18, y: 13 }, radius: 4 };
  scene = commitProgressiveDamageEvent(scene, bridgeBlast, prepared.features, ['bridge']).state;
  derived = deriveSceneState(scene.sceneEvents);
  assert.equal(derived.featureLayers['wood-bridge'], 'L2');
});
