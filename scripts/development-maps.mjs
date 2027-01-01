import { buildMap } from './map-studio/build.mjs';
import assert from 'node:assert/strict';
import { readFile, readdir, lstat } from 'node:fs/promises';
import path from 'node:path';
import { STANDARD_BUNDLED_MAPS } from './release-map.mjs';
import { inspectAnyMapArchive } from '../deployment/local-server/package-store.mjs';
import { mapFileHash } from '../src/packages/map-archive.js';

const root = path.resolve(import.meta.dirname, '..');
export const developmentDir = path.join(root, 'artifact', 'development-maps');
export const town = Object.freeze({
  id: 'lanzhou-region', version: '1.4.3', filename: 'Lanzhou-1.4.3.rpgmap',
  sourceDir: 'maps/studio/lanzhou-region',
  fingerprint: '49ff5d9dc711d24293a500e9d620bc5b68d3a930957792db471eb518bcf79657',
  sha256: '25366e09fe46ebfb5ff7e68b1c980300d20947e9e29da3d2ad75b79dc1e83cc8',
});
export const developmentMaps = Object.freeze([...STANDARD_BUNDLED_MAPS, town]);
assert.equal(new Set(developmentMaps.map(m=>m.id)).size, 8);

export function verifyIdentity(spec, inspected) {
  for (const key of ['id','version','fingerprint']) {
    assert.equal(key==='fingerprint' ? inspected.fingerprint : inspected.manifest[key],
      spec[key], spec.id+' '+key+' mismatch');
  }
}
export async function inspectDevelopmentFile(dir, spec) {
  const file = path.join(dir,spec.filename);
  assert((await lstat(file)).isFile(), '需要普通归档 '+file);
  const bytes = await readFile(file);
  const { inspected } = inspectAnyMapArchive(bytes);
  verifyIdentity(spec, inspected);
  const sha256 = mapFileHash(bytes);
  if (spec === town) {
    assert.equal(sha256, town.sha256);
    assert.equal(inspected.scenes.size, 50);
  }
  return {spec, bytes, inspected, sha256};
}
export async function townSource() {
  const {bytes,archive:inspected}=await buildMap(town.id,{studio:false});
  verifyIdentity(town,inspected);
  const sha256=mapFileHash(bytes);
  assert.equal(sha256,town.sha256);
  assert.equal(inspected.scenes.size,50);
  return {spec:town,bytes,inspected,sha256};
}
export async function discoverDevelopmentMaps(dir = developmentDir) {
  assert((await lstat(dir)).isDirectory(), '不接受映射目录 '+dir);
  const files = (await readdir(dir)).filter(f=>/\.rpgmap$/i.test(f)).sort();
  assert.deepEqual(files, developmentMaps.map(m=>m.filename).sort(), '开发八包缺失、重复或混入旧图 '+dir);
  const result=[];
  for (const spec of developmentMaps) result.push(await inspectDevelopmentFile(dir,spec));
  const receipt = JSON.parse(await readFile(path.join(dir,'地图打包记录.json'),'utf8'));
  assert.equal(receipt.packages.length,developmentMaps.length,'开发包记录数量不符');
  for (const {spec,sha256} of result) {
    const row = receipt.packages.find(r=>r.filename===spec.filename);
    assert(row && row.id===spec.id && row.version===spec.version && row.fingerprint===spec.fingerprint && row.sha256===sha256,
      '开发包记录与实际归档不符 '+spec.id);
  }
  return result;
}
