import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { innSource } from '../examples/ruin-surfaces/build-inn.mjs';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { previewSceneArea } from '../src/scene/area-impact.js';

const index = JSON.parse(await readFile(new URL('../素材库/资源索引.json', import.meta.url), 'utf8'));
const base = { id: 'test-l1', version: '1.0.0', name: '废墟分区测试', surfaceLayerVersion: 2,
  gridCols: 24, gridRows: 18, gridSizeMeters: 1.5, pixelsPerGrid: 128, spawnPoints: [{ id: 'spawn', x: 24, y: 16 }] };
const patch = { x: 3, y: 4, width: 5, height: 6, assetId: 'l1-market' };
const surface = svg => svg.match(/<pattern id="standard-l3-ruin"[^]*?<\/pattern>/)?.[0];

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'rpgmap-ruin-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return async (source, assetIndex = index) => {
    await writeFile(path.join(dir, 'map-source.json'), JSON.stringify({ ...base, ...source }));
    return buildStandardMapFromSource(dir, { assetIndex });
  };
}

test('18 generic tiles and one site-specific painting are indexed as non-blocking L1 textures', async () => {
  const names = 'inn keep brick-house thatch wharf marble mound meadow scree forest mud sand grey-tile rampart pavilion rammed-earth market paving'.split(' ');
  for (const name of [...names, 'inn-hall']) {
    const hall = name === 'inn-hall';
    const tile = index.resources.find(r => r.id === 'l1-' + name);
    assert.ok(tile, name);
    const bytes = await readFile(new URL('../' + tile.file, import.meta.url));
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), tile.sha256);
    assert.equal(bytes.length, tile.bytes);
    assert.deepEqual([tile.layer, tile.width, tile.height, tile.gridSize, tile.pixelsPerGrid],
      hall ? ['L1', 1672, 941, [16, 9], 128] : ['L1', 512, 512, [4, 4], 128]);
    assert.deepEqual([tile.seamlessTile, tile.ruinTerrainTag, tile.blocksMovement, tile.blocksVision,
      tile.blockingHeightFt, tile.defaultElevationFt], [!hall, 'rubble', false, false, 0, 0]);
  }
});

test('bundled inn 1.1.0 uses the approved zone layout and one pre-rendered surface, leaving 1.0.1 intact', async () => {
  const folder = new URL('../maps/frontier-tavern-inn/1.1.0/', import.meta.url);
  const source = JSON.parse(await readFile(new URL('map-source.json', folder), 'utf8'));
  const example = await innSource();
  assert.deepEqual(source, { ...example, id: 'frontier-tavern-inn', name: '边境酒馆旅店', version: '1.1.0',
    L1: { ...example.L1, bakedFile: 'assets/ruin-surface.webp' } });
  const old = JSON.parse(await readFile(new URL('../map-source.json', folder), 'utf8'));
  assert.equal(old.version, '1.0.1');
  const built = await buildStandardMapFromSource(fileURLToPath(folder), { assetIndex: index });
  const report = validateMapSource({ ...built, assetIndex: index });
  assert.deepEqual([report.errors, report.warnings], [[], []]);
  const archive = inspectMapArchive(buildMapArchive(built));
  const asset = source.L1.bakedFile;
  assert.equal(createHash('sha256').update(archive.files.get(asset)).digest('hex'),
    '30caca69e31384330940d7f94f973fd3e305af04df9c7dbaf62f6896c706328d');
  assert.equal(surface(archive.svg).match(/href="assets\/ruin-surface\.webp"/g)?.length, 1);
  // Keep the fallback meadow for pre-v2 scorch events. The four regional
  // source images are not shipped in addition to the baked surface.
  assert.match(archive.svg, /assets\/l1-meadow\.webp/);
  assert.doesNotMatch(archive.svg, /l1-(forest|inn-hall|scree|mound)\.webp/);
  assert.equal(archive.svg.match(/id="standard-l3-ruin"/g)?.length, 1);
  const map = prepareMapPackage({ ...archive.data, svg: archive.svg });
  assert.equal(map.id,'frontier-tavern-inn');
  assert.ok(map.portals.find(p => p.id === 'portal-tavern-stairs-up').stair);
  assert.equal(map.features.find(f => f.id === 'tavern-counter').capabilities.navigation.blocks, false);
});

test('the example inn keeps stairs and props, embeds only the five requested materials and uses a single SVG surface', async t => {
  const build = await fixture(t);
  const source = await innSource();
  const built = await build(source);
  const report = validateMapSource({ ...built, assetIndex: index });
  assert.deepEqual([report.errors, report.warnings], [[], []]);
  const archive = inspectMapArchive(buildMapArchive(built));
  const map = prepareMapPackage({ ...archive.data, svg: archive.svg });
  assert.notEqual(map.id, 'frontier-tavern-inn');
  assert.ok(map.portals.find(p => p.id === 'portal-tavern-stairs-up').stair);
  assert.equal(map.features.find(f => f.id === 'tavern-counter').capabilities.navigation.blocks, false);
  const names = ['forest', 'inn-hall', 'meadow', 'mound', 'scree'].map(k => 'assets/l1-' + k + '.webp');
  assert.deepEqual([...archive.files.keys()].filter(k => k.startsWith('assets/l1-')).sort(), names);
  assert.equal(archive.svg.match(/id="standard-l3-ruin"/g)?.length, 1);
  for (const file of names) assert.equal(archive.svg.split('href="' + file + '"').length, 2);
  assert.match(surface(archive.svg), /width="36" height="27" patternUnits="userSpaceOnUse"/);
  assert.match(surface(archive.svg), /stroke-opacity/);
  assert.match(archive.svg, /<image x="5.84" y="5.84" width="24.32" height="13.82" href="assets\/l1-inn-hall.webp"/);
  assert.equal((await build(source)).svg, archive.svg);
  const plain = structuredClone(source);
  plain.L1 = { assetId: 'l1-inn' };
  for (const region of [...plain.L2.patches, ...plain.L4]) delete region.ruinAssetId;
  const control = await build(plain);
  const scene = { id: 'inn', tokens: [], sceneEvents: [] };
  const blast = { id: 'blast', shape: 'circle', origin: { x: 9, y: 18.7 }, radius: 4.5,
    sourceFloorId: 'L4-1', destructionEnabled: true, destructionMode: 'to_rubble', destructionVersion: 2 };
  const view = (m, a) => previewSceneArea(scene, m, a);
  const old = prepareMapPackage({ ...control.data, svg: control.svg });
  const result = view(map, blast);
  assert.equal(result.event.destructionTier, 'L1');
  assert.equal(result.guard, view(old, blast).guard);
  assert.equal(JSON.stringify(result.event).includes('l1-inn'), false);
  assert.equal(view(map, { ...blast, destructionMode: 'obliterate' }).event.destructionTier, 'L0');
  assert.equal(view(map, { ...blast, sourceFloorId: 'L4-2', destructionMode: 'progressive', destructionLayers: 1 }).event.destructionTier, 'L4');
  assert.equal(view(map, { ...blast, sourceFloorId: 'L4-2', destructionMode: 'progressive', destructionLayers: 2 }).event.destructionTier, 'L1');
});

test('layer priority is base, L2, hill, ground structure, explicit patches, with stable shared coordinates', async t => {
  const build = await fixture(t);
  const rect = { x: 4, y: 5, width: 2, height: 1 };
  const board = await build({
    L1: { assetId: 'l1-meadow', patches: [patch, { ...patch, polygon: [[2, 4], [8, 6], [3, 6]] }] },
    L2: { patches: [{ ...rect, ruinAssetId: 'l1-mud' }] },
    terrainElevationZones: [{ id: 'hill', kind: 'hill', elevationMeters: 1, ...rect, ruinAssetId: 'l1-mound' }],
    floors: [{ id: 'L4-1', floorIndex: 0 }, { id: 'L4-2', floorIndex: 1 }],
    L4: [{ id: 'hut', category: 'building', ...rect, ruinAssetId: 'l1-thatch' },
      { id: 'upstairs', category: 'wall', floorId: 'L4-2', ...rect, ruinAssetId: 'l1-pavilion' }],
    L5: [{ id: 'chair', ...rect, ruinAssetId: 'l1-wharf' }],
  });
  const combined = surface(board.svg);
  assert.deepEqual([...combined.matchAll(/fill="url\(#([^)]+)\)"/g)].map(m => m[1]), [
    'standard-l1-scorch', 'standard-l1-tile-1', 'standard-l1-tile-2', 'standard-l1-tile-3',
    'standard-l1-tile-4', 'standard-l1-tile-4',
  ]);
  assert.match(combined, /points="2,4 8,6 3,6"/);
  assert.doesNotMatch(combined, /stroke|filter|mask/);
  assert.equal(board.svg.match(/href="assets\/l1-market.webp"/g)?.length, 1);
  assert.doesNotMatch(board.svg, /l1-wharf|l1-pavilion/);
  assert.equal(board.data.difficultTerrainZones?.length || 0, 0);
  const simple = await build({ L1: { assetId: 'l1-meadow' } });
  assert.doesNotMatch(surface(simple.svg), /<polygon/);
});

test('a ground material can carry its own L1 pairing and a local patch can override it', async t => {
  const build = await fixture(t);
  const withPair = structuredClone(index);
  withPair.resources.find(r => r.id === 'L2-01').ruinAssetId = 'l1-meadow';
  const plain = { x: 1, y: 1, width: 2, height: 3, assetId: 'L2-01' };
  const board = await build({
    L2: { patches: [plain, { ...plain, x: 5, ruinAssetId: 'l1-mud' }] },
    terrainElevationZones: [{ ...plain, id: 'bank', y: 7, elevationMeters: .4 }],
  }, withPair);
  assert.equal(board.svg.match(/href="assets\/l1-meadow.webp"/g)?.length, 1);
  assert.equal(surface(board.svg).match(/#standard-l1-tile-1/g)?.length, 2);
  assert.equal(surface(board.svg).match(/#standard-l1-tile-2/g)?.length, 1);
  assert.match(board.svg, /href="assets\/l1-mud.webp"/);
});

test('authoring rejects invalid shapes, unknown or non-tile assets, and ambiguous legacy input', async t => {
  const build = await fixture(t);
  for (const [overrides, message] of [
    [{ assetId: 'l1-inn-hall' }, /expected a tileable L1/],
    [{ assetId: 'l1-inn-hall', fit: 'stretch' }, /fit must be tile or cover/],
    [{ assetId: 'L2-01', fit: 'cover' }, /expected an L1 asset/],
    [{ assetId: 'missing' }, /expected a tileable L1/],
    [{ assetId: 'L2-01' }, /expected a tileable L1/],
    [{ assetId: 'L1-rim-fire-embers' }, /expected a tileable L1/],
    [{ width: -1 }, /expected polygon/],
    [{ polygon: [[0, 0]] }, /expected polygon/],
    [{ polygon: [[2, 3], [5, 6], [2, 6], [5, 3]] }, /polygon_self_intersecting/],
    [{ x: 35 }, /polygon_out_of_bounds/],
  ]) await assert.rejects(build({ L1: { patches: [{ ...patch, ...overrides }] } }), message);
  await assert.rejects(build({ L1: { assetId: 'l1-inn-hall', patches: [patch] } }), /L1.assetId/);
  await assert.rejects(build({ L1: { patches: [patch], blendMeters: -1 } }), /blendMeters/);
  await assert.rejects(build({ surfaceLayerVersion: 1, L1: { patches: [patch] } }), /six-layer/);
});
