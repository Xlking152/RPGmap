import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { releaseMapFor } from '../scripts/release-map.mjs';
import { resolveLanzhouExportPreset } from '../scripts/map-export-presets.mjs';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { buildMapArchive, inspectMapArchive, mapFileHash, rewriteMapArchiveResources, writeMapArchiveFiles } from '../src/packages/map-archive.js';

test('the previous 1.1.2 city remains exportable with its original static art and fingerprint', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-city-export-'));
  try {
    const root = path.join(import.meta.dirname, '..');
    const candidate = resolveLanzhouExportPreset('1.1.2');
    assert.equal(candidate.version, '1.1.2');
    assert.throws(() => resolveLanzhouExportPreset('1.2.0'), { code: 'map_export_version_unknown' });
    execFileSync(process.execPath, ['scripts/export-map-packages.mjs','--map-version',candidate.version,'--out',out], { cwd: root });
    const archive = inspectMapArchive(await readFile(path.join(out,'北宋兰州城-1.1.2.rpgmap')));
    assert.equal(archive.fingerprint, '9679e39503f2ae13ba27e726ef10b1d45db860eb545929829cb2586841f87610');
    const ref = { id: archive.manifest.id, version: archive.manifest.version };
    const map = rewriteMapArchiveResources(archive, ref);
    assert.equal(map.features.length, 103);
    assert.match(map.svg, /data-building-art-for/);
    assert.match(map.svg, /data-tree-art-for/);
    const assets = [...archive.files.keys()].filter(name => name.startsWith('assets/'));
    assert.equal(assets.length, 32);
    const urls = JSON.stringify(map.artAssets);
    for (const name of assets) {
      assert.match(name, /^assets\/[\w-]+\.webp$/);
      assert.ok(urls.includes('/api/packages/maps/' + ref.id + '/' + ref.version + '/files/' + name));
    }
    assert.deepEqual([...archive.files.keys()].filter(name => !assets.includes(name)).sort(),
      ['README.md', 'manifest.json', 'map.json', 'map.svg']);
  } finally { await rm(out, { recursive:true, force:true }); }
});

test('the official 2D city carries all SVG and WebP assets without bundled models or executable files', async t => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-full-city-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  const release = releaseMapFor('3.1.0');
  assert.equal(release.version, '1.1.5');
  execFileSync(process.execPath, ['scripts/export-map-packages.mjs', '--map-version', release.version, '--out', out],
    { cwd: path.join(import.meta.dirname, '..'), windowsHide: true });
  const archive = inspectMapArchive(await readFile(path.join(out, release.localized)));
  assert.equal(archive.fingerprint, '6b4c7c7fe7bf2a09fcb4d2ab147c3046f70c1b5ec47ae07f3b8ff07f324a78b3');
  assert.equal(archive.manifest.sourceMapVersion, '1.1.0');
  const map = rewriteMapArchiveResources(archive, archive.manifest);
  assert.equal(map.features.length, 103);
  assert.match(map.svg, /data-building-art-for/);
  assert.match(map.svg, /data-tree-art-for/);
  const urls = JSON.stringify(map);
  const assets = [...archive.files.keys()].filter(name => name.startsWith('assets/'));
  assert.equal(assets.length, 178);
  for (const name of assets) {
    assert.match(name, /^assets\/(?:(?:city|street|quarters)\/)?[\w-]+\.webp$/);
    assert.ok(urls.includes(`/api/packages/maps/${map.id}/${release.version}/files/${name}`), name);
  }
  assert.deepEqual([...archive.files.keys()].filter(name => !assets.includes(name)).sort(),
    ['README.md', 'manifest.json', 'map.json', 'map.svg', 'preview.webp']);
});

function geometryContainer(model) {
  const text = Buffer.from(JSON.stringify(model));
  const length = (text.length + 3) & ~3;
  const data = Buffer.alloc(32 + length);
  data.write('glTF'); data.writeUInt32LE(2,4); data.writeUInt32LE(data.length,8);
  data.writeUInt32LE(length,12); data.write('JSON',16); data.fill(32,20,20+length); text.copy(data,20);
  data.writeUInt32LE(4,20+length); data.write('BIN\0',24+length);
  return data;
}

test('new map exports cannot include models even if the legacy reader accepts them', () => {
  const bytes = geometryContainer({ asset: {version:'2.0'}, buffers: [{byteLength:4}] });
  for (const name of ['assets/test.glb', 'assets/test.GLB']) {
    assert.throws(() => buildMapArchive({ data: createMinimalReferencePackage(), assets: new Map([[name, bytes]]) }),
      { code:'map_archive_file_unsupported' });
  }
});

test('legacy map compatibility still rejects external or malformed embedded models', () => {
  const current = inspectMapArchive(buildMapArchive({ data: createMinimalReferencePackage() }));
  const inspectLegacy = bytes => {
    const path = 'assets/test.glb';
    const files = new Map(current.files);
    const manifest = structuredClone(current.manifest);
    manifest.files.push({ path, size: bytes.length, sha256: mapFileHash(bytes) });
    files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
    files.set(path, bytes);
    return inspectMapArchive(writeMapArchiveFiles(files));
  };
  const asset = { version:'2.0' }, plain = { asset, buffers:[{ byteLength:4 }] };
  const legacy = inspectLegacy(geometryContainer(plain));
  assert.deepEqual(legacy.data, current.data);
  assert.equal(legacy.svg, current.svg);
  for (const data of [Buffer.from('not a model'), geometryContainer({asset, buffers:[{byteLength:4,uri:'external.bin'}]}),
    geometryContainer({...plain,images:[{uri:'extra.png'}]}), geometryContainer({...plain,extensionsUsed:['unknown']}),
    geometryContainer({asset,buffers:[{byteLength:5}]}), geometryContainer(plain).subarray(0,-4)]) {
    assert.throws(()=>inspectLegacy(data), { code:'map_archive_model_invalid' });
  }
});
