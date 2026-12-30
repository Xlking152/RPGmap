import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {releaseMapsFor,STANDARD_BUNDLED_MAPS} from '../scripts/release-map.mjs';
import {sceneRecipes,currentProject,importScene,developmentArchive} from '../scripts/map-import.mjs';
import {pairedExport} from '../deployment/local-server/paired-export.mjs';
import {inspectMapArchive} from '../src/packages/map-archive.js';
import {MapPackageStore} from '../deployment/local-server/package-store.mjs';
import {createBundledMapManager} from '../deployment/local-server/bundled-maps.mjs';
import {installedMapView,followBundledArt} from '../deployment/local-server/map-appearance.mjs';

test('4.4.1 ships seven new appearances, keeps the region and round-trips both editor generations',async()=>{
  const previous=releaseMapsFor('4.4.0'),current=releaseMapsFor('4.4.1');
  assert.deepEqual(current[0],previous[0]);
  assert.deepEqual(current,releaseMapsFor('4.4.1-rc.1'));
  assert.equal(current.length,8);
  const {maps,index}=await sceneRecipes({bundled:true});
  for(const [i,entry] of maps.entries()){
    const {bundle,spec}=entry;
    assert.equal(bundle.id,spec.id);
    assert.equal(bundle.fingerprint,current[i+1].fingerprint);
    assert.equal(spec.fingerprint,previous[i+1].fingerprint);
    assert.equal(bundle.version,i?'1.1.0':'1.2.0');
    const original=await developmentArchive(bundle),parent=await developmentArchive(spec);
    assert.equal(original.fingerprint,bundle.fingerprint);
    assert.equal(original.manifest.appearanceSource,spec.fingerprint);
    assert.deepEqual(original.data,{...parent.data,version:bundle.version});
    for(const [name,bytes] of parent.files)if(name.startsWith('assets/'))
      assert.ok(Buffer.from(bytes).equals(original.files.get(name)),name);
    const load=async()=>({...entry,original,index});
    const {project}=await importScene(spec.id);
    const currentProjectData=await currentProject(spec.id);
    for(const [p,fp] of [[project,spec.fingerprint],[currentProjectData,bundle.fingerprint]]){
      const result=await pairedExport(p,load);
      assert.equal(inspectMapArchive(result.archive).fingerprint,fp);
    }
  }
});

test('a hand-edited package occupying the new version survives seeding, restart and restore',async t=>{
  const root=await mkdtemp(join(tmpdir(),'p5-conflict-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const bundledDir=join(root,'bundled'),stateFile=join(root,'state.json');
  await mkdir(bundledDir);
  const spec=STANDARD_BUNDLED_MAPS[0],p=await currentProject(spec.id);
  const official=await pairedExport(p);
  await writeFile(join(bundledDir,spec.filename),official.archive);
  const stair=p.objects.find(o=>o.label==='tavern-1f-stairs');
  const {editorMaterials}=await import('../deployment/local-server/map-materials.mjs');
  const stone=await editorMaterials('kit-stair-stone');
  p.images.push({...stone,label:'石阶'});
  stair.texture=stone.id;
  stair.locked=false;
  const hand=await pairedExport(p);
  const store=()=>new MapPackageStore({root:join(root,'installed')}).initialize();
  const ref=await (await store()).install(hand.archive);
  assert.notEqual(ref.fingerprint,spec.fingerprint);
  for(let i=0;i<2;i++){
    const mapPackages=await store();
    const manager=createBundledMapManager({bundledDir,stateFile,mapPackages,logger:null});
    assert.equal((await manager.seedMissing()).conflicts.length,1);
    assert.equal((await manager.listStatus())[0].conflict,true);
    await assert.rejects(manager.restore({id:spec.id,version:spec.version}),{code:'map_package_version_conflict'});
    const map=mapPackages.get(ref);
    assert.equal(manager.artworkFor(map),null);
    const view=await installedMapView(map,ref);
    assert.ok(view.svg.includes(stone.id+'.webp'));
    assert.ok(!view.svg.includes('data-landing-for='));
    assert.equal(mapPackages.list()[0].fingerprint,ref.fingerprint);
  }
});
test('old campaigns follow only unchanged slots, including siblings sharing the same original texture',async t=>{
  const root=await mkdtemp(join(tmpdir(),'p5-appearance-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store=await new MapPackageStore({root}).initialize();
  const {editorMaterials}=await import('../deployment/local-server/map-materials.mjs');
  const pin=await editorMaterials('kit-stair-stone');
  for(const [i,spec] of STANDARD_BUNDLED_MAPS.entries()){
    const {project}=await importScene(spec.id);
    const updated=await currentProject(spec.id);
    const old=store.get(await store.install((await pairedExport(project)).archive));
    const next=store.get(await store.install((await pairedExport(updated)).archive));
    const original=await installedMapView(old,old,{original:true});
    const url='/'+spec.version+'/files/assets/img-';
    const count=map=>map.svg.split(url).length-1;
    const before=await installedMapView(old,old);
    const view=followBundledArt(before,next);
    assert.equal(count(original),0);
    assert.equal(count(view),[4,2,3,3,4,2,3][i]);
    assert.equal(view.version,old.version);
    assert.strictEqual(view.features,before.features);
    const slot=project.objects.find((o,j)=>o.texture!==updated.objects[j].texture);
    slot.texture=pin.id;
    project.images.push({...pin,label:'手改'});
    project.version='1.0.9';
    const hand=store.get(await store.install((await pairedExport(project)).archive));
    const custom=followBundledArt(await installedMapView(hand,hand),next);
    assert.ok(custom.svg.includes(pin.id+'.webp'));
    assert.equal(count(custom),count(view)-1,spec.id);
    assert.strictEqual(followBundledArt(view,null),view);
  }
});
