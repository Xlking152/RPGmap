import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { inspectMapArchive } from '../src/packages/map-archive.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function minimalValidMap(overrides = {}) {
  return {
    data: {
      id: 'valid-test',
      name: '校验测试图',
      version: '1.0.0',
      width: 40,
      height: 40,
      metersPerUnit: 1,
      layerPlan: [{ id: 'base', role: 'base', sourceLayers: ['base'] }],
      artAssets: {
        ruins: { default: { normal: 'assets/ruin.svg', severe: 'assets/ruin.svg' } },
      },
      features: [
        {
          id: 'house-1',
          category: 'building',
          geometry: { type: 'polygon', points: [[10, 10], [16, 10], [16, 15], [10, 15]] },
          capabilities: { destructible: true, navigation: { blocks: true, blockingHeightMeters: 3 } },
        },
      ],
      spawnPoints: [
        { id: 'sp-1', name: '开阔地', x: 25, y: 25, defaultFormation: 'compact' },
      ],
    },
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><g data-layer="base"/></svg>',
    assets: new Map([['assets/ruin.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8')]]),
    ...overrides,
  };
}

test('Lanzhou 1.2.0 export passes validateMapSource with zero errors and preserves frozen fingerprint', async t => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-validate-lz-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  execFileSync(process.execPath, ['scripts/export-map-packages.mjs', '--map-version', '1.2.0', '--out', out], { cwd: root, windowsHide: true, stdio: 'pipe' });
  const archive = inspectMapArchive(await readFile(path.join(out, '北宋兰州城-1.2.0.rpgmap')));
  assert.equal(archive.fingerprint, '82096099e2cdff3c1104b65cb3ccbc980eeacf1bef71431778d4f084deb18e43');
  const assetIndex = JSON.parse(await readFile(path.join(root, '素材库', '资源索引.json'), 'utf8'));
  const report = validateMapSource({ data: archive.data, svg: archive.svg, assets: archive.files, assetIndex });
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.equal(report.errors.length, 0);
  assert.equal(report.stats.spawnPointCount, 4);
});

test('validateMapSource rejects missing L3 ruin mapping on destructible L4 buildings', () => {
  const input = minimalValidMap();
  input.data.artAssets = {};
  const report = validateMapSource(input);
  assert.equal(report.ok, false);
  assert.ok(report.errors.some(e => e.code === 'missing_l3_ruin_mapping'));
});

test('validateMapSource rejects self-intersecting polygons and out-of-bounds vertices', () => {
  const input = minimalValidMap();
  // Bowtie self-intersecting quad
  input.data.features.push({
    id: 'bad-bowtie',
    category: 'wall',
    geometry: { type: 'polygon', points: [[2, 2], [8, 8], [8, 2], [2, 8]] },
    capabilities: { destructible: true },
  });
  // Out-of-bounds feature
  input.data.features.push({
    id: 'bad-oob',
    category: 'wall',
    geometry: { type: 'polygon', points: [[35, 35], [45, 35], [45, 42], [35, 42]] },
    capabilities: { destructible: true },
  });
  const report = validateMapSource(input);
  assert.equal(report.ok, false);
  assert.ok(report.errors.some(e => e.code === 'polygon_self_intersecting'));
  assert.ok(report.errors.some(e => e.code === 'polygon_out_of_bounds'));
});

test('validateMapSource rejects blocked or waterlogged spawnPoints and duplicate spawnPoint IDs', () => {
  const input = minimalValidMap();
  input.data.liquidBodies = [
    { id: 'pond', isWater: true, waterLevelMeters: 0, polygon: [[2, 20], [10, 20], [10, 28], [2, 28]] },
  ];
  input.data.spawnPoints = [
    { id: 'sp-in-house', name: '卡墙点', x: 13, y: 12 },
    { id: 'sp-in-water', name: '落水点', x: 6, y: 24 },
    { id: 'sp-dup', name: '正常点1', x: 28, y: 28 },
    { id: 'sp-dup', name: '重名点2', x: 30, y: 30 },
  ];
  const report = validateMapSource(input);
  assert.equal(report.ok, false);
  const blocked = report.errors.filter(e => e.code === 'spawn_point_blocked');
  assert.equal(blocked.length, 2);
  assert.ok(report.errors.some(e => e.code === 'duplicate_spawn_point_id'));
});

test('validateMapSource rejects SVG scripts, external URLs, and paired L4/L3 size mismatches', () => {
  const scriptInput = minimalValidMap({
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>alert(1)</script><image href="https://evil.example/a.webp"/></svg>',
  });
  const scriptReport = validateMapSource(scriptInput);
  assert.equal(scriptReport.ok, false);
  assert.ok(scriptReport.errors.some(e => e.code === 'unsafe_svg_element'));
  assert.ok(scriptReport.errors.some(e => e.code === 'external_svg_reference'));

  const pairedInput = minimalValidMap();
  pairedInput.data.features[0].assetId = 'paired-hut-l4';
  const report = validateMapSource({
    ...pairedInput,
    assetIndex: {
      formatVersion: 2,
      resources: [
        { id: 'paired-hut-l4', file: 'x.webp', width: 256, height: 256, pairingMode: 'paired', ruinAssetId: 'paired-hut-l3' },
        { id: 'paired-hut-l3', file: 'y.webp', width: 256, height: 128 },
      ],
    },
  });
  assert.equal(report.ok, false);
  assert.ok(report.errors.some(e => e.code === 'paired_ruin_size_mismatch'));
});
