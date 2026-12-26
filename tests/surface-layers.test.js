import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { STANDARD_BUNDLED_MAPS } from '../scripts/release-map.mjs';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { createNavigationGrid, inspectDirectNavigationPath, NAVIGATION_CELL_FLAGS } from '../src/engine/navigation.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';

test('bundled tactical archives keep their release fingerprints and adapt decoration and stairs only at load', async () => {
  for (const spec of STANDARD_BUNDLED_MAPS) {
    const built = await buildStandardMapFromSource(spec.sourceDir);
    const archived = inspectMapArchive(buildMapArchive({ ...built, metadata: { author: 'RPGmap' } }));
    assert.equal(archived.fingerprint, spec.fingerprint, spec.id);
    const prepared = prepareMapPackage({ ...archived.data, svg: archived.svg });
    assert.equal(prepared.surfaceLayerVersion, 2);
    assert.deepEqual(prepared.destructionRules.layers, ['L0', 'L1', 'L2', 'L3', 'L4', 'L5']);
    const props = prepared.features.filter(f => f.layer === 'L5');
    assert.ok(props.length, spec.id);
    assert.ok(props.every(f => !f.capabilities.navigation.blocks && !f.capabilities.vision));
    if (spec.id === 'frontier-tavern-inn') {
      const table = 'tavern-table-1';
      assert.equal(archived.data.features.find(f => f.id === table).layer, 'L4');
      assert.equal(built.runtimeData.features.find(f => f.id === table).layer, 'L5');
      for (const id of [table, 'tavern-barrels-east', 'tavern-counter']) {
        assert.equal(props.find(f => f.id === id).floorId, 'L4-1');
      }
      assert.ok(prepared.portals.find(p => p.id === 'portal-tavern-stairs-up').stair);
      const from = { x: 8.5, y: 15.3 }, to = { x: 12, y: 15.3 };
      const path = inspectDirectNavigationPath(createNavigationGrid(prepared), from, to);
      assert.equal(path.valid, true);
      assert.equal(path.terrainCellCounts.difficult, 0);
      assert.equal(inspectLineOfSight({ from, to, occluders: deriveVisionOccluders(prepared) }).clear, true);
    }
    if (spec.id === 'forest-ambush-bridge') {
      const tree = prepared.features.find(f => f.id === 'tree-nw-1');
      assert.deepEqual(tree.geometry, archived.data.features.find(f => f.id === tree.id).geometry);
      assert.deepEqual(tree.capabilities.navigation.blockingPolygon, tree.capabilities.vision.polygon);
      const [x, y] = tree.center;
      const nav = createNavigationGrid(prepared);
      const occluders = deriveVisionOccluders(prepared);
      for (const dy of [0, 1]) {
        const from = { x: x - 2, y: y + dy }, to = { x: x + 2, y: y + dy };
        assert.equal(inspectDirectNavigationPath(nav, from, to).valid, dy === 1);
        assert.equal(inspectLineOfSight({ from, to, occluders }).clear, dy === 1);
      }
    }
  }
});

test('six-layer source separates liquid, physical structures, floor-specific props and optional difficult terrain', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-surfaces-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = {
    id: 'test-surfaces', version: '1.0.0', name: '分层测试', surfaceLayerVersion: 2,
    gridCols: 24, gridRows: 18, gridSizeMeters: 1.5, pixelsPerGrid: 128,
    floors: [
      { id: 'L4-1', floorIndex: 0, baseElevationMeters: 0 },
      { id: 'L4-2', floorIndex: 1, baseElevationMeters: 3,
        cutoutPolygon: [[3, 3], [20, 3], [20, 12], [3, 12]] },
    ],
    L2: { patches: [{ id: 'gravel', x: 18, y: 3, width: 2, height: 2, difficultTerrain: true }] },
    L3: { liquidBodies: [
      { id: 'lava', kind: 'lava', x: 0, y: 18, width: 8, height: 3 },
      { id: 'pool', kind: 'water', x: 18, y: 18, width: 6, height: 3 },
    ] },
    L4: [{ id: 'oak', category: 'tree', x: 26, y: 4, width: 4, height: 4, trunkDiameterMeters: 0.8 }],
    L5: [
      { id: 'table', floorId: 'L4-1', x: 5, y: 5, width: 3, height: 3, blocksMovement: true, blocksVision: true },
      { id: 'chest', floorId: 'L4-2', x: 5, y: 5, width: 3, height: 3, difficultTerrain: true },
    ],
    difficultTerrainZones: [{ id: 'mud', x: 10, y: 3, width: 2, height: 2 }],
    spawnPoints: [{ id: 'start', x: 26, y: 13 }],
  };
  await writeFile(path.join(dir, 'map-source.json'), JSON.stringify(source));
  const built = await buildStandardMapFromSource(dir, { assetIndex: { formatVersion: 2, resources: [] } });
  const report = validateMapSource(built);
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  const archived = inspectMapArchive(buildMapArchive(built));
  const map = prepareMapPackage({ ...archived.data, svg: archived.svg });
  assert.equal(map.layerPlan.find(l => l.id === 'L3').role, 'liquid');
  assert.deepEqual(map.liquidBodies.map(body => body.isWater), [false, true]);
  assert.match(built.svg, /id="layer-l3"[^>]*>.*#d15d25/);
  assert.match(built.svg, /id="layer-l5".*feature-chest.*data-floor-id="L4-2"/);
  assert.equal(map.features.find(f => f.id === 'oak').capabilities.vision.polygon[0][0], 28.4);
  const table = map.features.find(f => f.id === 'table');
  assert.equal(table.capabilities.navigation.blocks, false);
  assert.equal(table.capabilities.vision, null);
  assert.equal(map.difficultTerrainZones.length, 3);
  const difficult = (floorId, x, y) => Boolean(createNavigationGrid(map, {}, null,
    { moverContext: { floorId } }).cellFlags({ x, y }) & NAVIGATION_CELL_FLAGS.crater);
  assert.equal(difficult('L4-1', 6, 6), false);
  assert.equal(difficult('L4-2', 6, 6), true);
  assert.equal(difficult('L4-1', 10, 3), true);
  assert.equal(difficult('L4-1', 18, 3), true);
  const invalid = { ...built.data, difficultTerrainZones: [{ ...map.difficultTerrainZones[0], floorId: 'unknown' }] };
  assert.throws(() => prepareMapPackage({ ...invalid, svg: built.svg }), /difficultTerrainZones/);
  assert.ok(validateMapSource({ ...built, data: invalid }).errors.some(e => e.code === 'unknown_difficult_terrain_floor'));
});
