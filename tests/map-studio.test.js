import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,cp,readFile,writeFile,mkdir,rm,realpath,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {buildMap,openMap} from '../scripts/map-studio/build.mjs';
import {openLibrary} from '../scripts/map-studio/library.mjs';
import {pairedExport} from '../deployment/local-server/paired-export.mjs';
import {inspectMapArchive,mapFileHash} from '../src/packages/map-archive.js';
import {translate} from '../src/map-editor/project.js';

const city='m7-layout-capital', region='lanzhou-region', forest='forest-ambush-bridge';
const snapshots=a=>a.scenes?[...a.scenes.values()]:[a];
const assetHashes=a=>new Set([...a.files].filter(([f])=>f.startsWith('assets/')).map(([,v])=>mapFileHash(v)));

test('each of nine editor sources builds alone with only its library and follows a checked material revision',async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'rpgmap-studio-'));
  t.after(async()=>{if(await realpath(root)===resolve(root))await rm(root,{recursive:true,maxRetries:4});});
  for(const name of ['资源索引.json','酒馆屋顶.json','地图共用'])await cp(join('素材库',name),join(root,'素材库',name),{recursive:true});
  const {resources}=JSON.parse(await readFile('素材库/资源索引.json'));
  for(const {file} of resources)if(file.startsWith('素材库/'))await cp(file,join(root,file));
  for(const {file} of Object.values(JSON.parse(await readFile('素材库/地图共用/索引.json'))))
    if(!file.startsWith('地图共用/'))await cp(join('素材库',file),join(root,'素材库',file));
  const override=join(root,'素材库/地图共用/替换.json');
  const change=replace=>writeFile(override,JSON.stringify({revision:1,replace}));
  await change({'L2-02':'l1-mud'});
  const replaced=await openLibrary(root);
  const stock=await openLibrary(root,{studio:false});
  const dirt=mapFileHash(await stock.read('L2-02')),mud=mapFileHash(await stock.read('l1-mud'));
  assert.notEqual(dirt,mud);
  const entries=(await readdir('maps/studio',{withFileTypes:true})).filter(e=>e.isDirectory());
  assert.equal(entries.length,9);
  for (const {name:id} of entries) {
    const dir=join(root,'maps/studio',id);
    await mkdir(join(root,'maps/studio'),{recursive:true});
    await cp(join('maps/studio',id),dir,{recursive:true});
    assert.deepEqual(await readdir(join(root,'maps/studio')),[id]);
    const result=await buildMap(id,{root,library:stock});
    const original=result.archive;
    const {archive:next}=await buildMap(id,{root,library:replaced});
    assert.equal(original.manifest.id,id);
    assert.ok(result.designs.size>0);
    if (id==='underground-temple') assert.equal(next.fingerprint,original.fingerprint);
    else {
      assert(assetHashes(original).has(dirt),id);
      assert(!assetHashes(next).has(dirt),id);
      assert(assetHashes(next).has(mud),id);
      assert.notEqual(next.fingerprint,original.fingerprint);
      assert.notEqual(next.manifest.version,original.manifest.version);
    }
    for(const {data,svg} of snapshots(original)){
      assert.doesNotMatch(svg,/assets\/legacy\/|street\/texture-\d+|crater-l0\.svg|ruins-l1\.svg|#b08a60|#aa8156|#928671/);
      const chunks=[...svg.matchAll(/<g data-art-bounds="([^"]+)" id="zone(\d+)-layer-l[45]"/g)];
      assert.equal(chunks.length,id===city?12:0);
      if(id===city||id===region)assert.doesNotMatch(JSON.stringify(data),/assets\/legacy\//);
      if(id==='frontier-tavern-inn')assert.doesNotMatch(svg,/data-interior-decor="tavern-roof-chimney"/);
      if(id===forest)assert.match(svg,/id="north-bank-dam"[^>]*><defs><pattern id="north-bank-masonry"[^>]*><image [^>]*href="assets\/img-[0-9a-f]{64}\.webp"\/><\/pattern><\/defs><polygon [^>]+url\(#north-bank-masonry\)/);
      if(id==='frontier-tavern-inn')assert.equal((svg.match(/data-lamp-for=/g)||[]).length,11);
    }
    const refs=snapshots(original).map(s=>s.svg+JSON.stringify(s.data)).join('');
    for(const path of original.files.keys())if(path.startsWith('assets/'))assert(refs.includes(path),path);
    if(id===city||id===region) {
      assert(![...original.files.keys()].some(k=>/street\/texture-|assets\/legacy\//.test(k)));
      if(id===region)assert.equal(original.scenes.size,50);
      const homes=id===city?original:original.scenes.get('room-yamen-main-hall');
      for (const f of homes.data.features.filter(f=>['window','door'].includes(f.interaction?.kind))) {
        const skin=homes.data.artAssets.joinery[f.id];
        assert(skin&&original.files.has(skin.closed)&&original.files.has(skin.open),f.id);
      }
    } else {
      const direct=await pairedExport(result.designs.get(id));
      assert.equal(direct.inherited,false);
      assert.equal(original.manifest.appearanceSource,undefined);
      assert.equal(inspectMapArchive(direct.archive).fingerprint,original.fingerprint);
    }
    await writeFile(override,JSON.stringify({revision:0,replace:{}}));
    const rain=await buildMap(id,{root,pack:'rain'});
    const reverted=await buildMap(id,{root});
    assert.equal(mapFileHash(reverted.bytes),mapFileHash(result.bytes),id);
    assert.notEqual(mapFileHash(rain.bytes),mapFileHash(result.bytes));
    const changed=assetHashes(rain.archive),before=assetHashes(original);
    assert([...changed].some(h=>!before.has(h))||[...before].some(h=>!changed.has(h)),id);
    for (const [i,{data:previous}] of snapshots(original).entries()) {
      const data=snapshots(rain.archive)[i].data;
      for (const field of ['features','navigation','portals','floors','lights','spawnPoints','difficultTerrainZones'])
        assert.deepEqual(data[field],previous[field],id+' '+field);
    }
    await rm(dir,{recursive:true});
  }
  await change({'L2-02':'L2-02'});
  await assert.rejects(openLibrary(root),/循环/);
  await change({'L2-02':'kit-slate'});
  await assert.rejects(openLibrary(root),/尺寸/);
  await change({'L2-02':'missing-id'});
  await assert.rejects(openLibrary(root),/未登记/);
  await writeFile(join(root,resources.find(e=>e.id==='L2-02').file),'tampered');
  await assert.rejects((await openLibrary(root,{studio:false})).read('L2-02'),/指纹/);
});

test('room editor changes only its furniture, preserves siblings and refuses stale editions',async()=>{
  const name='room-yamen-main-hall';
  const first=await buildMap(region);
  const project=structuredClone(first.designs.get(name));
  project.objects[0]=translate(project.objects[0],[.25,0]);
  const edits=new Map([[name,project]]);
  await assert.rejects(buildMap(region,{edits}),{code:'new_map_version_required'});
  const {archive}=await buildMap(region,{edits,version:'1.5.9'});
  for (const [key,scene] of first.archive.scenes) {
    const other=archive.scenes.get(key);
    assert.deepEqual(other.data.features,scene.data.features);
    assert.equal(scene.svg===other.svg,key!==name);
  }
  const scene=await openMap(forest);
  const edit=structuredClone(scene.designs.get(forest));
  edit.sourceDigest='0'.repeat(64);
  await assert.rejects(buildMap(forest,{edits:new Map([[forest,edit]])}),/来源/);
  await assert.rejects(openMap('../'+city),/无效/);
});
