import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cityArtFingerprint, cityArtVersion } from '../maps/lanzhou-25d/art-reference.js';
import { mapViewAdapter } from '../maps/lanzhou-25d/view-adapter.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { buildMapArchive, inspectMapArchive, rewriteMapArchiveResources } from '../src/packages/map-archive.js';

test('the official city map carries all visual assets as inert, fingerprinted files', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-city-export-'));
  try {
    const root = path.join(import.meta.dirname, '..');
    execFileSync(process.execPath, ['scripts/export-map-packages.mjs','--map-version',cityArtVersion,'--out',out], { cwd: root });
    const archive = inspectMapArchive(await readFile(path.join(out,`北宋兰州城-${cityArtVersion}.rpgmap`)));
    assert.equal(archive.fingerprint, cityArtFingerprint);
    const ref = { id: archive.manifest.id, version: archive.manifest.version };
    const map = { ...rewriteMapArchiveResources(archive, ref), fingerprint: archive.fingerprint };
    assert(mapViewAdapter.supports(map));
    assert(!mapViewAdapter.supports({ ...map, version: '1.1.0' }));
    assert(!mapViewAdapter.supports({ ...map, fingerprint: 'other-content' }));
    assert(!mapViewAdapter.supports({ ...map, artAssets: {} }));
    const art = map.artAssets.city25d;
    for (const name of ['architecture','villager','cart','roof','soil','street']) {
      const member = archive.data.artAssets.city25d[name];
      assert(archive.files.has(member), name);
      assert.equal(art[name], '/api/packages/maps/' + ref.id + '/' + ref.version + '/files/' + member);
    }
    assert.equal([...archive.files.keys()].filter(name=>name.endsWith('.glb')).length, 3);
    assert(![...archive.files.keys()].some(name=>/\.(?:[mc]?js|html|blend|py|wasm)$/i.test(name)));
  } finally { await rm(out, { recursive:true, force:true }); }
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

test('archive rejects external or malformed model resources before publication', () => {
  const pack = bytes => buildMapArchive({ data:createMinimalReferencePackage(), assets:new Map([['assets/test.glb',bytes]]) });
  const asset = { version:'2.0' }, plain = { asset, buffers:[{ byteLength:4 }] };
  assert.doesNotThrow(()=>pack(geometryContainer(plain)));
  for (const data of [Buffer.from('not a model'), geometryContainer({asset, buffers:[{byteLength:4,uri:'external.bin'}]}),
    geometryContainer({...plain,images:[{uri:'extra.png'}]}), geometryContainer({...plain,extensionsUsed:['unknown']}),
    geometryContainer({asset,buffers:[{byteLength:5}]}), geometryContainer(plain).subarray(0,-4)]) {
    assert.throws(()=>pack(data), { code:'map_archive_model_invalid' });
  }
});
