import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectMapArchive, rewriteMapArchiveResources } from '../src/packages/map-archive.js';
import { createNavigationGrid, isNavigationSegmentWalkable, NAVIGATION_TILES } from '../src/engine/navigation.js';
import { createInitialState, deriveSceneState } from '../src/engine/state.js';
import { getFeatureInteractionState, setFeatureOpenState } from '../src/interaction/model.js';
import { resolveLanzhouExportPreset, verifyLanzhouExportReceipt } from '../scripts/map-export-presets.mjs';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));

test('map export accepts only the frozen 1.1.5 published identity', () => {
  const current = resolveLanzhouExportPreset();
  assert.equal(current.version, '1.1.5');
  assert.equal(current.published, true);
  assert.equal(current.snapshot, null);
  assert.equal(current.sourceMapVersion, '1.1.0');
  assert.equal(current.fingerprint, '6b4c7c7fe7bf2a09fcb4d2ab147c3046f70c1b5ec47ae07f3b8ff07f324a78b3');
  assert.deepEqual(resolveLanzhouExportPreset('1.1.5'), current);
  for (const version of ['1.1.0', '1.1.1', '1.1.2', '1.1.3', '1.1.4', '1.1.6', '3.0.0', 'latest', '', '__proto__']) {
    assert.throws(() => resolveLanzhouExportPreset(version), { code: 'map_export_version_unknown' });
  }
});

test('fingerprint validation rejects changed published content and mismatched versions', () => {
  const published = resolveLanzhouExportPreset('1.1.5');
  const identity = version => ({ id: 'northern-song-lanzhou-1104', version });
  const inspected = { manifest: identity('1.1.5'), fingerprint: published.fingerprint };
  assert.equal(verifyLanzhouExportReceipt(inspected, published), inspected);
  assert.throws(() => verifyLanzhouExportReceipt({ manifest: identity('1.1.5'), fingerprint: '0'.repeat(64) }, published),
    { code: 'map_release_fingerprint_mismatch' });
  assert.throws(() => verifyLanzhouExportReceipt({ manifest: identity('1.1.0'), fingerprint: published.fingerprint }, published),
    { code: 'map_export_identity_mismatch' });
});

test('default export builds the frozen 1.1.5 Lanzhou package with preview, 178 assets and walkable routes', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-map-version-'));
  try {
    await run(process.execPath, ['scripts/export-map-packages.mjs', '--out', directory], { cwd: root, windowsHide: true });
    const bytes = await readFile(path.join(directory, '北宋兰州城-1.1.5.rpgmap'));
    assert.ok(bytes.length <= 7 * 1024 * 1024);
    const archive = inspectMapArchive(bytes);
    assert.equal(archive.fingerprint, '6b4c7c7fe7bf2a09fcb4d2ab147c3046f70c1b5ec47ae07f3b8ff07f324a78b3');
    assert.equal(archive.manifest.sourceMapVersion, '1.1.0');
    assert.equal(archive.files.has('preview.webp'), true);
    assert.equal(archive.files.get('preview.webp').subarray(8, 12).toString(), 'WEBP');
    assert.equal(archive.data.features.length, 103);
    assert.deepEqual(archive.data.initialView, [3080, 1545, 3660, 1875]);
    assert.match(archive.svg, /data-label-anchor="gate-north">北门<\/text>/);
    const assetPaths = [...archive.files.keys()].filter(name => name.startsWith('assets/'));
    assert.equal(assetPaths.length, 178);
    const map = rewriteMapArchiveResources(archive, { id: archive.data.id, version: '1.1.5' });
    const streetPaths = assetPaths.filter(file => file.startsWith('assets/street/'));
    assert.equal(streetPaths.length, 42);
    assert.equal(map.ambience.sprites.length, 8);
    for (const file of streetPaths) {
      const url = `/api/packages/maps/${map.id}/1.1.5/files/${file}`;
      assert.equal(archive.files.get(file).subarray(8, 12).toString(), 'WEBP');
      assert.ok(map.svg.includes(url) || map.ambience.sprites.includes(url), file);
    }
    assert.match(map.svg, /data-ripple=/);
    assert.match(map.svg, /data-awning=/);
    assert.doesNotMatch(map.svg, /__RPGMAP_ASSET_|\.glb\b/);
    let state = createInitialState(map);
    for (const barrierId of new Set(map.ambience.routes.map(route => route.barrierId).filter(Boolean))) {
      const barrier = map.features.find(feature => feature.id === barrierId);
      if (!barrier || barrier.category === 'bridge') continue;
      state = setFeatureOpenState(state, barrier.id, true);
      getFeatureInteractionState(state, barrier);
    }
    const grid = createNavigationGrid(map, deriveSceneState([]));
    assert.equal(grid.tileAt({ x: 3370, y: 1774 }), NAVIGATION_TILES.road);
    const point = ([x, y]) => ({ x, y });
    for (const { points } of map.ambience.routes) {
      for (let i = 1; i < points.length; i++) {
        assert.ok(isNavigationSegmentWalkable(grid, point(points[i - 1]), point(points[i])), `Blocked route at ${points[i]}`);
      }
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('unknown or retired export versions fail before creating output artifacts', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-map-version-'));
  try {
    for (const version of ['1.1.4', '1.1.6']) {
      const output = path.join(directory, `must-not-exist-${version}`);
      await assert.rejects(run(process.execPath, ['scripts/export-map-packages.mjs', '--out', output, '--map-version', version], { cwd: root, windowsHide: true }),
        error => error.stderr.includes('map_export_version_unknown'));
      await assert.rejects(access(output), { code: 'ENOENT' });
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
