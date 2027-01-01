import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {releaseMapsFor,releaseMapFor} from '../scripts/release-map.mjs';
import {targets,verifySelection} from '../scripts/desktop-studio-audit.mjs';
import {desktopRecipes} from '../scripts/map-studio/desktop-recipes.mjs';
import {buildMap} from '../scripts/map-studio/build.mjs';
import {pairedExport,installedSceneRecipe} from '../deployment/local-server/paired-export.mjs';
import {inspectMapArchive} from '../src/packages/map-archive.js';
import {createBundledMapManager} from '../deployment/local-server/bundled-maps.mjs';

test('4.5.1 requires every reviewed scene and refuses an eight-map substitution',()=>{
  const current=releaseMapsFor('4.5.1');
  assert.equal(releaseMapFor('4.5.1').id,'m7-layout-capital');
  assert.deepEqual(current.map(m=>[m.id,m.version,m.fingerprint]),targets.map(([id,v,,h])=>[id,v,h]));
  const items=current.map(m=>m.id+'@'+m.version);
  verifySelection(items);
  for(const wrong of ['lanzhou-region@1.5.0',items[1],'m7-layout-capital@0.3.0'])
    assert.throws(()=>verifySelection([wrong,...items.slice(1)]));
});

test('installed studio recipes round trip both generations and reject damaged caches',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'rpgmap-delivery-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const maps=releaseMapsFor('4.5.1'),output=new Map();
  const files=join(dir,'seed.json');
  const load=()=>createBundledMapManager({bundledDir:dir,stateFile:files,expected:maps,
    mapPackages:{list:()=>maps}}).seedMissing();
  for(const spec of maps) {
    const built=await buildMap(spec.id);
    output.set(spec.id,built);
    await writeFile(join(dir,spec.filename),built.bytes);
  }
  await load();
  const recipes=JSON.parse(JSON.stringify(await desktopRecipes(dir)));
  for(const entry of recipes.maps) {
    const {id}=entry.bundle;
    const actual=output.get(id);
    const recipe=(_,digest)=>installedSceneRecipe(recipes,entry,actual.archive,digest);
    for(const base of [actual,await buildMap(id,{studio:false})]) {
      const project=base.designs.get(id);
      const roundTrip=await pairedExport(project,recipe);
      assert.equal(inspectMapArchive(roundTrip.archive).fingerprint,base.archive.fingerprint,id);
    }
  }
  const city=join(dir,maps[0].filename);
  await rm(city);
  await assert.rejects(load(),{code:'bundled_content_mismatch'});
  await writeFile(city,output.get(maps[1].id).bytes);
  await assert.rejects(load(),{code:'bundled_content_mismatch'});
  const bytes=Buffer.from(output.get(maps[0].id).bytes);
  bytes[Math.floor(bytes.length/2)]^=1;
  await writeFile(city,bytes);
  await assert.rejects(load());
});
