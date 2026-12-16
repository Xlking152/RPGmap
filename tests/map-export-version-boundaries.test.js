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

test('map export accepts only the frozen published and art candidate identities', () => {
  assert.equal(resolveLanzhouExportPreset().version, '1.1.0');
  assert.equal(resolveLanzhouExportPreset('1.1.0').published, true);
  assert.equal(resolveLanzhouExportPreset('1.1.1').published, false);
  assert.equal(resolveLanzhouExportPreset('1.1.1').snapshot, '1.1.1');
  assert.equal(resolveLanzhouExportPreset('1.1.2').snapshot, null);
  assert.equal(resolveLanzhouExportPreset('1.1.3').published, false);
  assert.equal(resolveLanzhouExportPreset('1.1.4').published, false);
  assert.equal(resolveLanzhouExportPreset('1.1.5').published, true);
  assert.equal(resolveLanzhouExportPreset('1.1.5').sourceMapVersion, '1.1.0');
  for (const version of ['1.1.6', '3.0.0', 'latest', '', '__proto__']) {
    assert.throws(() => resolveLanzhouExportPreset(version), { code: 'map_export_version_unknown' });
  }
});

test('fingerprint validation rejects changed published content and relabeled candidate content', () => {
  const published = resolveLanzhouExportPreset('1.1.0'), candidate = resolveLanzhouExportPreset('1.1.1');
  const identity = version => ({ id: 'northern-song-lanzhou-1104', version });
  assert.throws(() => verifyLanzhouExportReceipt({ manifest: identity('1.1.0'), fingerprint: candidate.fingerprint }, published),
    { code: 'map_release_fingerprint_mismatch' });
  assert.throws(() => verifyLanzhouExportReceipt({ manifest: identity('1.1.5'), fingerprint: published.fingerprint }, resolveLanzhouExportPreset('1.1.5')),
    { code: 'map_release_fingerprint_mismatch' });
  assert.throws(() => verifyLanzhouExportReceipt({ manifest: identity('1.1.1'), fingerprint: candidate.fingerprint }, published),
    { code: 'map_export_identity_mismatch' });
  assert.throws(() => verifyLanzhouExportReceipt({ manifest: identity('1.1.1'), fingerprint: published.fingerprint }, candidate),
    { code: 'map_candidate_fingerprint_mismatch' });
});

test('explicit published export retains the original content and excludes candidate textures', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-map-version-'));
  try {
    await run(process.execPath, ['scripts/export-map-packages.mjs', '--out', directory, '--map-version', '1.1.0'], { cwd: root, windowsHide: true });
    const archive = inspectMapArchive(await readFile(path.join(directory, '北宋兰州城-1.1.0.rpgmap')));
    assert.equal(archive.fingerprint, '9a8de38844f6b6f5e528d507bf38bd134045d27f24c948f1e82ad1c0ea87c947');
    assert.equal(archive.files.has('assets/tree-elm-canopy-v2.webp'), false);
    assert.equal(archive.files.has('assets/loess-terrain-v2.webp'), false);
    assert.equal(archive.files.has('assets/loess-terrain.webp'), true);
    assert.equal([...archive.files.keys()].filter(name => name.endsWith('.webp')).length, 29);
    assert.equal(Object.hasOwn(archive.manifest, 'sourceMapVersion'), false);
    assert.doesNotMatch(archive.svg, /data-tree-art-for/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('unknown export versions fail before creating output artifacts', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-map-version-'));
  const output = path.join(directory, 'must-not-exist');
  try {
    await assert.rejects(run(process.execPath, ['scripts/export-map-packages.mjs', '--out', output, '--map-version', '1.1.6'], { cwd: root, windowsHide: true }),
      error => error.stderr.includes('map_export_version_unknown'));
    await assert.rejects(access(output), { code: 'ENOENT' });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('the installed first art candidate remains frozen after the second art candidate is added', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-map-version-'));
  try {
    await run(process.execPath, ['scripts/export-map-packages.mjs', '--out', directory, '--map-version', '1.1.1'], { cwd: root, windowsHide: true });
    const archive = inspectMapArchive(await readFile(path.join(directory, '北宋兰州城-1.1.1.rpgmap')));
    assert.equal(archive.fingerprint, '053bfb332654867f7134565d06ae8035b4397b34e2caa14c78a4eebe23063795');
    assert.equal([...archive.files.keys()].filter(name => name.endsWith('.webp')).length, 30);
    assert.equal(archive.files.has('assets/street-stone-v3.webp'), false);
    assert.equal(archive.files.has('assets/courtyard-ground-v3.webp'), false);
    assert.doesNotMatch(archive.svg, /parcel-surface-|generated-street-paving/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('the street candidate preserves the complete 1.1.2 gameplay map and resolves all 42 new resources', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-street-'));
  try {
    async function exportVersion(version) {
      await run(process.execPath, ['scripts/export-map-packages.mjs', '--out', directory, '--map-version', version], { cwd: root, windowsHide: true });
      const bytes = await readFile(path.join(directory, `北宋兰州城-${version}.rpgmap`));
      assert.ok(bytes.length <= 7 * 1024 * 1024);
      return inspectMapArchive(bytes);
    }
    const old = await exportVersion('1.1.2');
    assert.equal(old.fingerprint, '9679e39503f2ae13ba27e726ef10b1d45db860eb545929829cb2586841f87610');
    assert.equal(old.data.ambience, undefined);
    assert.doesNotMatch(old.svg, /assets\/street\/|data-awning=|data-ripple=/);
    const current = await exportVersion('1.1.3');
    assert.equal(current.fingerprint, '9579f920f2cca894a8bad8429a963a2cfafb63fcf2c3d2803e552d0fbcfe5bb5');
    const features = old.data.features.map(feature => feature.id === 'gate-north' ? { ...feature, name: '北门（推定）' } : feature);
    assert.deepEqual(old.data.initialView, [250, 150, 5750, 4700]);
    assert.deepEqual(current.data, { ...old.data, features, initialView: [3080, 1545, 3660, 1875],
      version: '1.1.3', ambience: current.data.ambience });
    assert.match(current.svg, /data-label-anchor="gate-north">北门<\/text>/);
    const map = rewriteMapArchiveResources(current, { id: current.data.id, version: '1.1.3' });
    const paths = [...current.files.keys()].filter(file => file.startsWith('assets/street/'));
    assert.equal(paths.length, 42);
    assert.equal(map.ambience.sprites.length, 8);
    for (const file of paths) {
      const url = `/api/packages/maps/${map.id}/1.1.3/files/${file}`;
      assert.equal(current.files.get(file).subarray(8, 12).toString(), 'WEBP');
      assert.ok(map.svg.includes(url) || map.ambience.sprites.includes(url), file);
    }
    assert.match(map.svg, /data-ripple=/);
    assert.match(map.svg, /data-awning=/);
    assert.doesNotMatch(map.svg, /__RPGMAP_ASSET_|\.glb\b/);
    assert.equal(map.ambience.routes.reduce((total, route) => total + route.people, 0), 18);
    assert.equal(map.ambience.routes.reduce((total, route) => total + route.carts, 0), 3);
    assert.deepEqual(map.ambience.routes.map(route => route.barrierId), [undefined, 'gate-north', 'yellow-river-pontoon-bridge']);

    const gate = map.features.find(feature => feature.id === 'gate-north');
    getFeatureInteractionState(setFeatureOpenState(createInitialState(map), gate.id, true), gate);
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
