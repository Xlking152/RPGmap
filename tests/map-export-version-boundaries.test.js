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

test('map export defaults to the frozen 1.2.0 published identity while keeping 1.1.5 registered', () => {
  const current = resolveLanzhouExportPreset();
  assert.equal(current.version, '1.2.0');
  assert.equal(current.published, true);
  assert.equal(current.snapshot, null);
  assert.equal(current.sourceMapVersion, '1.2.0');
  assert.equal(current.fingerprint, '82096099e2cdff3c1104b65cb3ccbc980eeacf1bef71431778d4f084deb18e43');
  assert.deepEqual(resolveLanzhouExportPreset('1.2.0'), current);
  assert.equal(resolveLanzhouExportPreset('1.1.5').fingerprint, '6b4c7c7fe7bf2a09fcb4d2ab147c3046f70c1b5ec47ae07f3b8ff07f324a78b3');
  for (const version of ['1.1.0', '1.1.1', '1.1.2', '1.1.3', '1.1.4', '1.1.6', '1.2.1', '3.0.0', 'latest', '', '__proto__']) {
    assert.throws(() => resolveLanzhouExportPreset(version), { code: 'map_export_version_unknown' });
  }
});

test('fingerprint validation rejects changed published content and mismatched versions', () => {
  const published = resolveLanzhouExportPreset('1.2.0');
  const identity = version => ({ id: 'northern-song-lanzhou-1104', version });
  const inspected = { manifest: identity('1.2.0'), fingerprint: published.fingerprint };
  assert.equal(verifyLanzhouExportReceipt(inspected, published), inspected);
  assert.throws(() => verifyLanzhouExportReceipt({ manifest: identity('1.2.0'), fingerprint: '0'.repeat(64) }, published),
    { code: 'map_release_fingerprint_mismatch' });
  assert.throws(() => verifyLanzhouExportReceipt({ manifest: identity('1.1.0'), fingerprint: published.fingerprint }, published),
    { code: 'map_export_identity_mismatch' });
});

test('default export builds the frozen 1.2.0 Lanzhou package with preview, 142 static assets and zero resident ambience', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-map-version-'));
  try {
    await run(process.execPath, ['scripts/export-map-packages.mjs', '--map-version', '1.2.0', '--out', directory], { cwd: root, windowsHide: true });
    const bytes = await readFile(path.join(directory, '北宋兰州城-1.2.0.rpgmap'));
    assert.ok(bytes.length <= 7 * 1024 * 1024);
    const archive = inspectMapArchive(bytes);
    assert.equal(archive.fingerprint, '82096099e2cdff3c1104b65cb3ccbc980eeacf1bef71431778d4f084deb18e43');
    assert.equal(archive.manifest.sourceMapVersion, '1.2.0');
    assert.equal(archive.files.has('preview.webp'), true);
    assert.equal(archive.files.get('preview.webp').subarray(8, 12).toString(), 'WEBP');
    assert.equal(archive.data.features.length, 103);
    assert.deepEqual(archive.data.initialView, [3080, 1545, 3660, 1875]);
    assert.match(archive.svg, /data-label-anchor="gate-north">北门(?:〔推定〕)?<\/text>/);
    const assetPaths = [...archive.files.keys()].filter(name => name.startsWith('assets/'));
    assert.equal(assetPaths.length, 142);
    const map = rewriteMapArchiveResources(archive, { id: archive.data.id, version: '1.2.0' });
    const streetPaths = assetPaths.filter(file => file.startsWith('assets/street/'));
    assert.equal(streetPaths.length, 4);
    assert.equal(map.ambience, undefined);
    for (const file of streetPaths) {
      const url = `/api/packages/maps/${map.id}/1.2.0/files/${file}`;
      assert.equal(archive.files.get(file).subarray(8, 12).toString(), 'WEBP');
      assert.ok(map.svg.includes(url), file);
    }
    assert.doesNotMatch(map.svg, /data-ripple=|data-awning=/);
    assert.doesNotMatch(map.svg, /__RPGMAP_ASSET_|\.glb\b/);
    let state = createInitialState(map);
    const grid = createNavigationGrid(map, deriveSceneState([]));
    assert.equal(grid.tileAt({ x: 3370, y: 1774 }), NAVIGATION_TILES.road);
    assert.equal(map.spawnPoints.length, 4);
    for (const spawn of map.spawnPoints) {
      assert.notEqual(grid.tileAt(spawn), NAVIGATION_TILES.blocked, `Blocked spawn point ${spawn.id}`);
    }
    const northGate = map.features.find(feature => feature.id === 'gate-north');
    state = setFeatureOpenState(state, northGate.id, true);
    assert.equal(getFeatureInteractionState(state, northGate).open, true);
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
