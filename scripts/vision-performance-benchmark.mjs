import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { captureVisionSourceProof, assertVisionSourceProofUnchanged } from './vision-source-proof.mjs';
import { visionSourceAtCommit } from './performance-evidence.mjs';

const root = path.resolve(process.argv.find(v => v.startsWith('--repo='))?.slice(7) || '.');
const execFileAsync = promisify(execFile);
const studio = !process.argv.includes('--legacy');
if (studio && process.env.RPGMAP_BASELINE_COMMIT) throw Error('Historical baseline requires --legacy');
const modernSource = studio || existsSync(path.join(root, 'maps/lanzhou/runtime.json'));
const proof = modernSource ? await captureVisionSourceProof(root,studio) : null;
const sourceCommit = proof?.sourceCommit || process.env.RPGMAP_BASELINE_COMMIT || (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
const committed = proof || await visionSourceAtCommit(root, sourceCommit);
const sourceFileHashes = Object.fromEntries(await Promise.all(Object.keys(committed.sourceFileHashes).map(async file => {
  const hash = createHash('sha256').update((await readFile(path.join(root, file), 'utf8')).replaceAll('\r\n', '\n')).digest('hex');
  if (hash !== committed.sourceFileHashes[file]) throw new Error(`Measured archive differs from claimed baseline: ${file}`);
  return [file, hash];
})));
const load = file => import(pathToFileURL(path.join(root, file)).href);
const { deriveVisionOccluders } = await load('src/spatial/kernel.js');
const { deriveSceneState } = await load('src/engine/state.js');
const { computeVisibilityRows } = await load('src/vision/visibility.js');
const { exploreFogVisibleSweep } = await load('src/vision/fog.js');
async function cityInput() {
  const { STUDIO_MAPS } = await load('scripts/studio-catalogue.mjs');
  const target = STUDIO_MAPS.find(m => m.id === 'm7-layout-capital');
  if (!target) throw Error('No continuous city in the current catalogue');
  const { buildMap } = await load('scripts/map-studio/build.mjs');
  const { archive } = await buildMap(target.id,{sourceCommit,root});
  const { id,version } = archive.manifest;
  if (id!==target.id || version!==target.version || archive.fingerprint!==target.fingerprint)
    throw Error('Rebuilt city differs from the current catalogue');
  return {map:archive.data, mapIdentity:{mode:'studio',id,version,fingerprint:archive.fingerprint}};
}
async function legacyInput() {
  const map = JSON.parse(await readFile(path.join(root, modernSource ? 'maps/lanzhou/runtime.json' : 'reference/maps/lanzhou/runtime.json'), 'utf8'));
  return {map,mapIdentity:{mode:'legacy',id:'lanzhou-runtime',version:map.version || 'legacy',
    fingerprint:createHash('sha256').update(JSON.stringify(map)).digest('hex')}};
}
const {map,mapIdentity} = await (studio ? cityInput() : legacyInput());
const scene = { featureStates: {}, sceneEvents: [], tokens: [] };
const derived = deriveSceneState([]);
const occluders = deriveVisionOccluders(map, scene, derived);
function measure(callback) {
  callback();
  const times = []; let result;
  for (let i = 0; i < 5; i++) {
    const start = performance.now(); result = callback(); times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { medianMs: times[2], p95Ms: times.at(-1), samplesMs: times, maxMs: times.at(-1),
    hash: createHash('sha256').update(JSON.stringify(result)).digest('hex') };
}
const report = { root, mapIdentity, version: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version,
  sourceCommit, sourceHashEncoding: 'utf8-lf', sourceFileHashes, occluders: occluders.length,
  prepare: measure(() => deriveVisionOccluders(map, scene, derived)),
  transferClone: measure(() => structuredClone(occluders)), visibility: {} };
for (const range of [120, 500, 1000, 10000]) {
  report.visibility[range] = measure(() => computeVisibilityRows({ map, occluders, lights: [],
    source: { x: 2940, y: 2500, elevationMeters: 0, preciseRangeMeters: range, vagueRangeMeters: range,
      lineOfSightEnabled: true, lighting: 'normal' } }));
}
if (Object.hasOwn(scene, 'occlusionShapes') || (await import('node:fs')).existsSync(path.join(root, 'src/vision/continuous.js'))) {
  report.continuous = {};
  for (const range of [120, 500, 1000, 10000]) {
    report.continuous[range] = measure(() => computeVisibilityRows({ map, occluders, lights: [], continuous: true,
      source: { tokenId: 'benchmark-source', x: 2940, y: 2500, elevationMeters: 0,
        preciseRangeMeters: range, vagueRangeMeters: range, lineOfSightEnabled: true, lighting: 'normal' } }));
  }
}
const lights = [
  { id: 'lantern-west', x: 2890, y: 2480, elevationMeters: 3, rangeMeters: 150, intensity: 1.4, occlusion: 'scene' },
  { id: 'lantern-east', x: 3000, y: 2510, elevationMeters: 2, rangeMeters: 180, intensity: 1.1, occlusion: 'scene' },
  { id: 'lantern-south', x: 2945, y: 2570, elevationMeters: 4, rangeMeters: 130, intensity: 1.8, occlusion: 'scene' },
];
report.multiLight500 = measure(() => computeVisibilityRows({ map, occluders, lights,
  source: { x: 2940, y: 2500, elevationMeters: 0, preciseRangeMeters: 500, vagueRangeMeters: 500,
    lineOfSightEnabled: true, lighting: 'dark' } }));
if (report.continuous) report.continuous.multiLight1000 = measure(() => computeVisibilityRows({ map, occluders, lights, continuous: true,
  source: { tokenId: 'benchmark-source', x: 2940, y: 2500, elevationMeters: 0,
    preciseRangeMeters: 1000, vagueRangeMeters: 1000, lineOfSightEnabled: true, lighting: 'dark' } }));
report.sweep = measure(() => exploreFogVisibleSweep({}, 'party',
  { x: 2940, y: 2500, elevationMeters: 0 }, { x: 3365, y: 2500, elevationMeters: 0 }, 1000, map, { occluders }));
for (const [file, hash] of Object.entries(sourceFileHashes)) {
  if (createHash('sha256').update((await readFile(path.join(root, file), 'utf8')).replaceAll('\r\n', '\n')).digest('hex') !== hash) {
    throw new Error(`Vision benchmark source changed during measurement: ${file}`);
  }
}
if (proof) await assertVisionSourceProofUnchanged(proof, root,studio);
if (!process.env.RPGMAP_BASELINE_COMMIT && (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim() !== sourceCommit) {
  throw new Error('Vision benchmark source commit changed during measurement');
}
console.log(JSON.stringify(report, null, 2));
