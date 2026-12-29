import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { designReferences, requiredDesigns, packDesignFiles, unpackDesignFiles, installDesignFiles }
  from '../deployment/local-server/design-files.mjs';
import { createWorldWal } from '../deployment/local-server/world-wal.mjs';
import { exportContentArchive, readContentArchive } from '../src/content/archive.js';
import { readStoredZip, writeStoredZip } from '../src/content/zip-store.js';
import { readMapArchiveFiles, writeMapArchiveFiles, buildMapArchive, mapFileHash } from '../src/packages/map-archive.js';
import { projectArchiveParts } from '../src/map-editor/export.js';
import { designExportKey, designDependencies } from '../src/scene/design-references.js';
import { captureEnvironment, materializeEnvironment, previewPreset } from '../src/scene/environment-presets.js';
import { createEmptyWorldScene } from '../src/world/model.js';
import { createDefaultActor } from '../src/actor/model.js';
import { infiniteHorrorRuleset as ruleset } from '../src/rulesets/infinite-horror/index.js';
import { createWorldOperationPatch, applyWorldOperationPatch, applyWorldOperations } from '../src/world/operations.js';
import { withCardWorlds } from './helpers/card-worlds.js';
import { artwork, pin, project, revised, rule, sceneOf, stores, worldOf } from './helpers/p7-files.js';

const bytesOf=async blob=>new Uint8Array(await blob.arrayBuffer());
const share=async(state,designs)=>bytesOf(await exportContentArchive(state,null,designs));
const partsOf=bytes=>readMapArchiveFiles(bytes,{validateFile:name=>assert.match(name,/^(?:maps|blobs)\//)});
const invalid={code:'invalid_map_design'};
const missing={code:'map_package_not_found'};
const noMap=(host,ref)=>assert.throws(()=>host.maps.get(ref),missing);
const mapRefs=host=>requiredDesigns(worldOf(host.two));
const keyOf=ref=>'maps/'+ref.fingerprint+'.json';
const backupMap=(host,ref)=>join(host.root,'backups','designs',ref.fingerprint+'.rpgmap');
async function inventory(host){
  const files=await readdir(host.maps.root,{recursive:true});
  return Promise.all(files.sort().map(async name=>{
    const path=join(host.maps.root,name),s=await stat(path,{bigint:true});
    return s.isFile()?[name,s.mtimeNs,mapFileHash(await readFile(path))]:[name];
  }));
}
async function verify(host,refs){
  for(const ref of refs){
    assert.deepEqual(pin(host.maps.get(ref)),ref);
    const pkg=await host.maps.verifiedMap(ref);
    assert.equal(pkg.fingerprint,ref.fingerprint);
    assert.deepEqual(await readFile(host.maps.file(ref,artwork)),pkg.files.get(artwork));
  }
}
async function wrongEdition(ref){
  const parts=await projectArchiveParts(project(5));
  parts.data.version=ref.version;
  parts.metadata.composition.sceneRevision=true;
  return buildMapArchive(parts);
}

function edit(host,snapshot,type,payload){
  const scene=sceneOf(snapshot);
  const {state}=applyWorldOperations(snapshot.state,[{type,payload:{sceneId:scene.id,...payload}}],
    {ruleset,mapPackage:host.maps.mapForScene(scene),mapForScene:s=>host.maps.mapForScene(s),source:{role:'gm'}});
  return {...snapshot,revision:snapshot.revision+1,state};
}

function openSavedRoom(host,snapshot){
  const [preset]=worldOf(snapshot).environmentPresets;
  const opened=edit(host,snapshot,'scene.environment.preset',{kind:'create',presetId:preset.id,
    revision:preset.revision,name:'旧城',newSceneId:'from-preset'});
  const room=worldOf(opened).scenes.find(s=>s.id==='from-preset');
  assert.deepEqual(pin(host.maps.mapForScene(room)),pin(preset.data.map));
  assert.deepEqual(room.openingEnvironment.map,preset.data.map);
  assert.deepEqual(room.lights,preset.data.lights);
  assert.deepEqual(sceneOf(opened),sceneOf(snapshot));
  return room;
}

test('P7 files: one texture across revisions, import into an empty store twice and reverse after restart',async t=>{
  const src=await revised(t),refs=mapRefs(src),world=worldOf(src.two);
  assert.deepEqual(refs,[src.base,pin(sceneOf(src.one).mapPackage),pin(sceneOf(src.two).mapPackage)]);
  const packed=await packDesignFiles(src.maps,refs),inner=partsOf(packed);
  const artHash=mapFileHash(await readFile(src.maps.file(src.base,artwork)));
  const expected=new Set();
  for(const ref of refs){
    expected.add(keyOf(ref));
    const manifest=JSON.parse(inner.get(keyOf(ref)));
    assert.equal(manifest.files.find(f=>f.path===artwork).sha256,artHash);
    for(const row of manifest.files)expected.add('blobs/'+row.sha256);
  }
  assert.deepEqual(new Set(inner.keys()),expected);
  assert.equal([...inner.values()].filter(data=>mapFileHash(data)===artHash).length,1);
  const entries=unpackDesignFiles(packed,refs);
  assert.equal(entries.length,3);
  assert.ok(entries.every(o=>o.files.get(artwork)===entries[0].files.get(artwork)));
  assert.ok(sceneOf(src.two).mapDesign.history.every(h=>!inner.has(keyOf(h.source))));
  const file=await share(src.two.state,packed);
  const archive=readContentArchive(file);
  assert.deepEqual(archive.state.preferences.worldV2,world);
  assert.deepEqual(Buffer.from(archive.designFiles),packed);

  const target=await stores(t);
  assert.deepEqual(await inventory(target),[]);
  async function load(){
    const {state,designFiles}=readContentArchive(file);
    await installDesignFiles(target.maps,designFiles,requiredDesigns(state.preferences.worldV2));
    return target.worlds.import(state);
  }
  const a=await load(),files=await inventory(target),b=await load();
  assert.equal(a.id,src.worldId);
  assert.notEqual(b.id,a.id);
  assert.deepEqual(await inventory(target),files);
  const reopened=await stores(t,target.root);
  await verify(reopened,refs);
  const imported=await reopened.worlds.readSnapshot(a.id),other=await reopened.worlds.readSnapshot(b.id);
  assert.equal(imported.revision,0);
  assert.deepEqual(sceneOf(imported),sceneOf(src.two));
  assert.deepEqual(sceneOf(other),sceneOf(src.two));
  const latest=sceneOf(imported).mapDesign.history.at(-1);
  const reverted=await reopened.change(imported,{undo:latest.id});
  assert.deepEqual(pin(sceneOf(reverted).mapPackage),refs[1]);
  assert.deepEqual(requiredDesigns(worldOf(reverted)),refs);
  assert.deepEqual(sceneOf(await reopened.worlds.readSnapshot(b.id)),sceneOf(src.two));
});

test('P7 files: preflight the last manifest, image bytes, local immutable conflicts and served files before any install',async t=>{
  const src=await revised(t),refs=mapRefs(src),tip=refs.at(-1);
  const packed=await packDesignFiles(src.maps,refs),dst=await stores(t);
  const original=partsOf(packed),last=JSON.parse(original.get(keyOf(tip)));
  const art='blobs/'+last.files.find(f=>f.path===artwork).sha256;
  const lastMap='blobs/'+last.files.find(f=>f.path==='map.json').sha256;
  const trials=[
    files=>files.delete(keyOf(tip)),
    files=>files.set(keyOf(tip),Buffer.from('{')),
    files=>files.set(keyOf(tip),original.get(keyOf(refs[1]))),
    files=>files.set(keyOf(tip),Buffer.from(JSON.stringify({...last,title:'changed'}))),
    files=>files.delete(lastMap),
    files=>files.set(art,Buffer.alloc(files.get(art).length)),
    files=>files.set('blobs/'+'a'.repeat(64),Buffer.from('unused')),
    files=>files.set('extra.json',Buffer.from('{}')),
  ];
  for(const change of trials){
    const files=new Map(original);
    change(files);
    await assert.rejects(installDesignFiles(dst.maps,writeMapArchiveFiles(files),refs),invalid);
    assert.deepEqual(await inventory(dst),[]);
  }
  const collision=pin(await dst.maps.install(await wrongEdition(tip)));
  assert.notEqual(collision.fingerprint,tip.fingerprint);
  const before=await inventory(dst);
  await assert.rejects(installDesignFiles(dst.maps,packed,refs),invalid);
  assert.deepEqual(await inventory(dst),before);
  assert.deepEqual(pin(dst.maps.get(tip)),collision);
  const other=await stores(t);
  await other.maps.install((await src.maps.verifiedMap(tip)).archive);
  await writeFile(other.maps.file(tip,artwork),'broken');
  const broken=await inventory(other);
  await assert.rejects(installDesignFiles(other.maps,packed,refs),{code:'map_design_corrupt'});
  await assert.rejects(packDesignFiles(other.maps,[tip]),{code:'map_design_corrupt'});
  assert.deepEqual(await inventory(other),broken);
  noMap(other,src.base);
});

test('P7 files: corrected scene or preset alone pins only its own edition and protects it against removal',async t=>{
  const src=await revised(t),tip=mapRefs(src).at(-1),map=src.maps.get(tip);
  const created=await src.worlds.create({name:'新的战役',ruleset:rule,mapPackage:tip});
  const fresh=await src.worlds.readSnapshot(created.id);
  assert.deepEqual(pin(sceneOf(fresh).mapPackage),tip);
  assert.equal(sceneOf(fresh).mapDesign,undefined);
  const copied=createEmptyWorldScene(worldOf(src.two),{mapPackage:map,id:'copy'});
  copied.scenes=copied.scenes.filter(s=>s.id==='copy');
  copied.activeSceneId='copy';
  const preset={id:'preset-spring',name:'春天',revision:1,data:captureEnvironment(sceneOf(src.two),map)};
  const alone={...worldOf(src.initial),environmentPresets:[preset]};
  for(const world of [copied,alone]){
    const state=src.publish(src.two.state,world),w=state.preferences.worldV2;
    assert.deepEqual(requiredDesigns(w),[tip]);
    const {scenes,presets}=designDependencies(w);
    assert.equal(scenes.length,world===copied?1:0);
    assert.equal(presets.length,world===alone?1:0);
    assert.equal(designExportKey(w)[0][1],tip.fingerprint);
    const packed=await packDesignFiles(src.maps,[tip]);
    const archive=readContentArchive(await share(state,packed));
    const dst=await stores(t);
    if(world===alone){
      await assert.rejects(dst.worlds.validateDependencies(archive.state,{incomingDesigns:[tip]}),missing);
      assert.deepEqual(await inventory(dst),[]);
      await dst.maps.install((await src.maps.verifiedMap(src.base)).archive);
    }
    await installDesignFiles(dst.maps,archive.designFiles,[tip]);
    const {id}=await dst.worlds.import(archive.state);
    const saved=await dst.worlds.readSnapshot(id);
    assert.deepEqual(requiredDesigns(worldOf(saved)),[tip]);
    const references=await dst.worlds.references(tip);
    assert.ok(references.some(r=>r.worldId===id&&r.fingerprint===tip.fingerprint));
    await assert.rejects(dst.maps.remove(tip,{references}),{code:'map_package_in_use'});
    const playable=dst.maps.playableMaps(worldOf(saved).scenes,worldOf(saved).environmentPresets);
    assert.equal(playable.filter(m=>m.fingerprint===tip.fingerprint).length,1);
    noMap(dst,mapRefs(src)[1]);
    if(world===alone){
      const data=worldOf(saved).environmentPresets[0].data;
      assert.deepEqual(data,preset.data);
      assert.ok(materializeEnvironment(data,dst.maps.get(tip)));
      assert.deepEqual(pin(openSavedRoom(dst,saved).mapPackage),tip);
    }else{
      noMap(dst,src.base);
      const updated=await dst.change(saved,{project:project(3)});
      assert.deepEqual(sceneOf(updated).mapDesign.base,tip);
      assert.equal(requiredDesigns(worldOf(updated)).length,2);
      const back=await dst.change(updated,{undo:sceneOf(updated).mapDesign.history[0].id});
      assert.deepEqual(pin(sceneOf(back).mapPackage),tip);
    }
  }
});

// Save a preset on the original map, then retire that entire scene and its
// correction chain. Only the preset can now explain why the base is needed.
async function survivingPreset(src){
  const {id}=await src.worlds.create({name:'城门灯火',ruleset:rule,mapPackage:src.base});
  const start=await src.worlds.readSnapshot(id);
  const lit=edit(src,start,'light.place',{light:{id:'gate-lantern',x:10,y:5,attachedFeatureId:'wall'}});
  const preset={kind:'save',name:'旧城门',id:'preset-before'};
  const {guard}=previewPreset(worldOf(lit),sceneOf(lit),src.maps.get(src.base),preset);
  const saved=edit(src,lit,'scene.environment.preset',{...preset,guard});
  const revisedScene=await src.change(saved,{project:project(2)});
  const mapPackage=src.maps.mapForScene(sceneOf(revisedScene));
  const scene=createEmptyWorldScene(worldOf(revisedScene),{mapPackage,ruleset,id:'new-town'}).scenes.at(-1);
  const added=edit(src,revisedScene,'scene.upsert',{scene});
  const switched=edit(src,added,'scene.activate',{sceneId:scene.id});
  const retired=edit(src,switched,'scene.delete',{sceneId:sceneOf(start).id});
  const state=src.publish(retired.state,worldOf(retired));
  assert.equal(state.preferences.worldV2.scenes.length,1);
  assert.equal(state.preferences.worldV2.scenes[0].mapDesign,undefined);
  return state;
}

test('P7 files: surviving original preset travels with the corrected edition after the source scene is deleted',async t=>{
  const src=await revised(t),state=await survivingPreset(src),world=state.preferences.worldV2;
  const tip=mapRefs(src).at(-1),refs=requiredDesigns(world);
  const [preset]=world.environmentPresets;
  assert.deepEqual(pin(preset.data.map),src.base);
  assert.deepEqual(designDependencies(world).presets,[preset]);
  assert.deepEqual(new Set(refs),new Set([tip,src.base]));
  assert.ok(designExportKey(world).some(([id,hash])=>id===preset.id&&hash===src.base.fingerprint));
  const dst=await stores(t);
  const incomplete=await packDesignFiles(src.maps,[tip]);
  await assert.rejects(installDesignFiles(dst.maps,incomplete,refs),invalid);
  assert.deepEqual(await inventory(dst),[]);
  await assert.rejects(dst.worlds.validateDependencies(state,{incomingDesigns:[tip]}),missing);
  const archive=readContentArchive(await share(state,await packDesignFiles(src.maps,refs)));
  await dst.worlds.validateDependencies(archive.state,{incomingDesigns:refs});
  await installDesignFiles(dst.maps,archive.designFiles,refs);
  const {id}=await dst.worlds.import(archive.state);
  const saved=await dst.worlds.readSnapshot(id);
  assert.deepEqual(pin(sceneOf(saved).mapPackage),tip);
  assert.equal(sceneOf(saved).lights?.length||0,0);
  const refsToBase=await dst.worlds.references(src.base);
  assert.ok(refsToBase.some(r=>r.worldId===id&&r.name===preset.name&&r.fingerprint===src.base.fingerprint));
  await assert.rejects(dst.maps.remove(src.base,{references:refsToBase}),{code:'map_package_in_use'});
  assert.equal(openSavedRoom(dst,saved).lights[0].attachedFeatureId,'wall');
  const backup=await dst.worlds.backup({worldId:id});
  await dst.maps.remove(src.base); // Simulate a missing package on the isolated receiver.
  await dst.worlds.restore({worldId:id,backupId:backup.id});
  await verify(dst,refs);
  const reopened=await stores(t,dst.root);
  assert.equal(openSavedRoom(reopened,await reopened.worlds.readSnapshot(id)).lights[0].id,'gate-lantern');
});

test('P7 files: only presets belonging to a revised map travel with it, unrelated maps remain protected',async t=>{
  const src=await revised(t),tip=mapRefs(src).at(-1);
  const outside=buildMapArchive(await projectArchiveParts({...project(),id:'editor-west-gate'}));
  const west=pin(await src.maps.install(outside));
  const world=worldOf(src.initial);
  const room=ref=>createEmptyWorldScene(world,{id:'other',mapPackage:src.maps.get(ref)}).scenes.at(-1);
  const preset=(name,ref)=>({id:'preset-'+name,name,revision:1,data:captureEnvironment(room(ref),src.maps.get(ref))});
  const original=preset('old',src.base),corrected=preset('new',tip),unrelated=preset('west',west);
  const plain={...world,environmentPresets:[original,unrelated]};
  assert.deepEqual(designExportKey(plain),[]);
  assert.deepEqual(requiredDesigns(plain),[]);
  // Neither source scene remains. A corrected preset alone must keep the
  // original of the same map with it, independent of preset order.
  const other={...world,activeSceneId:'other',scenes:[room(west)]};
  for(const environmentPresets of [[original,corrected],[corrected,original]]){
    const pair={...other,environmentPresets};
    assert.deepEqual(designDependencies(pair).presets,environmentPresets);
    assert.deepEqual(new Set(requiredDesigns(pair)),new Set([tip,src.base]));
  }
  const mixed={...world,activeSceneId:'other',scenes:[room(tip)],environmentPresets:[unrelated]};
  const state=src.publish(src.initial.state,mixed),refs=requiredDesigns(mixed);
  assert.deepEqual(refs,[tip]);
  assert.deepEqual(designDependencies(mixed).presets,[]);
  const dst=await stores(t);
  await assert.rejects(dst.worlds.validateDependencies(state,{incomingDesigns:refs}),missing);
  assert.deepEqual(await inventory(dst),[]);
  await dst.maps.install(outside);
  await dst.worlds.validateDependencies(state,{incomingDesigns:refs});
  await installDesignFiles(dst.maps,await packDesignFiles(src.maps,refs),refs);
  const saved=await dst.worlds.import(state);
  const references=await dst.worlds.references(west);
  assert.ok(references.some(r=>r.name===unrelated.name&&r.worldId===saved.id));
  await assert.rejects(dst.maps.remove(west,{references}),{code:'map_package_in_use'});
  assert.equal(openSavedRoom(dst,await dst.worlds.readSnapshot(saved.id)).mapPackage.id,west.id);
});

test('P7 files: reject broken revision chains and conflicting pins before a world or backup can be published',async t=>{
  const src=await revised(t),tip=mapRefs(src).at(-1);
  const target=await stores(t);
  const corrupt=[
    s=>s.mapDesign.history.splice(0),
    s=>s.mapDesign.history[1].before=s.mapDesign.base,
    s=>s.mapDesign.history[1].number=4,
    s=>s.mapDesign.history[1].id=s.mapDesign.history[0].id,
    s=>s.mapDesign.history[1].undo='unknown',
    s=>s.mapDesign.history[1].ids=['wall','wall'],
    s=>s.mapDesign.history[1].source.id='editor-other',
    s=>s.mapDesign.history[1].source.fingerprint='bad',
    s=>s.mapDesign.history[1].request='bad',
    s=>s.mapDesign.history[1].receipt.after=src.base,
    s=>s.mapDesign.history[1].receipt.revision++,
    s=>s.mapDesign.history[1].receipt.number++,
    s=>s.mapDesign.history[1].receipt.backupId='',
    s=>s.mapPackage={...tip,fingerprint:'0'.repeat(64)},
    s=>delete s.mapPackage.fingerprint,
  ];
  for(const change of corrupt){
    const bad=structuredClone(src.two);
    change(sceneOf(bad));
    assert.throws(()=>designReferences(sceneOf(bad)),invalid,String(change));
    assert.throws(()=>requiredDesigns(worldOf(bad)),invalid);
    await assert.rejects(target.worlds.import(bad),invalid);
    await assert.rejects(target.worlds.backup({worldId:src.worldId,snapshot:bad}),invalid);
  }
  assert.deepEqual(target.worlds.list(),[]);
  assert.deepEqual(await target.worlds.backups(),[]);
  assert.deepEqual(await inventory(target),[]);
  for(const ref of [{...tip,fingerprint:'0'.repeat(64)},{...tip,version:'design-'+'f'.repeat(32)}]){
    const w=structuredClone(worldOf(src.two));
    w.scenes.unshift({id:'conflicting',mapPackage:ref});
    assert.throws(()=>requiredDesigns(w),invalid);
  }
});

test('P7 files: recover every missing edition, reject a truncated list or wrong final backup without partial install',async t=>{
  const src=await revised(t),{worlds,maps,worldId}=src,refs=mapRefs(src);
  const backup=await worlds.backup({worldId});
  await worlds.backup({worldId});
  const receipts=await worlds.backups(worldId);
  assert.ok(receipts.some(b=>b.record.reason==='before-map-design'&&b.record.designMaps.length===1));
  const dir=join(src.root,'backups','designs');
  assert.deepEqual((await readdir(dir)).sort(),refs.map(r=>r.fingerprint+'.rpgmap').sort());
  const file=join(src.root,'backups',backup.id+'.json');
  const valid=await readFile(file);
  const {record}=JSON.parse(valid);
  assert.deepEqual(record.designMaps,refs);
  const changed=await src.change(src.two,{undo:sceneOf(src.two).mapDesign.history[1].id});
  assert.notEqual(sceneOf(changed).mapPackage.version,refs.at(-1).version);
  // Simulate loss of the installed files, independently of the manager's
  // normal reference protection. Nothing outside the isolated host is touched.
  for(const ref of refs)await maps.remove(ref);
  const dst=await stores(t,src.root);
  const before=await inventory(dst);
  const restore=()=>dst.worlds.restore({worldId,backupId:backup.id});
  record.designMaps.pop();
  const checksum=createHash('sha256').update(JSON.stringify(record)).digest('hex');
  await writeFile(file,JSON.stringify({record,checksum}));
  await assert.rejects(restore(),{code:'backup_map_invalid'});
  assert.deepEqual(await inventory(dst),before);
  await writeFile(file,valid);
  const last=backupMap(src,refs.at(-1)),original=await readFile(last);
  await writeFile(last,await readFile(backupMap(src,refs[0])));
  await assert.rejects(restore(),{code:'backup_map_invalid'});
  assert.deepEqual(await inventory(dst),before);
  assert.deepEqual(await dst.worlds.readSnapshot(worldId),changed);
  await writeFile(last,original);
  await dst.maps.install(await wrongEdition(refs.at(-1)));
  const collision=await inventory(dst);
  await assert.rejects(restore(),{code:'backup_map_invalid'});
  assert.deepEqual(await inventory(dst),collision);
  await dst.maps.remove(refs.at(-1));
  await restore();
  const reopened=await stores(t,src.root);
  await verify(reopened,refs);
  assert.deepEqual(await reopened.worlds.readSnapshot(worldId),src.two);
  assert.ok((await reopened.worlds.backups(worldId)).some(b=>b.record.reason==='before-restore'));
  const references=await reopened.worlds.references(refs[1]);
  assert.ok(references.some(r=>r.backupId===backup.id));
  assert.ok(references.some(r=>!r.backupId&&r.worldId===worldId));
  await assert.rejects(reopened.maps.remove(refs[1],{references}),{code:'map_package_in_use'});
});

test('P7 files: an inactive world can reference an edition from its journal and later only from a backup',async t=>{
  const src=await revised(t),tip=mapRefs(src).at(-1),dst=await stores(t);
  for(const ref of [src.base,tip])await dst.maps.install((await src.maps.verifiedMap(ref)).archive);
  const {id}=await dst.worlds.import(src.initial);
  const initial=await dst.worlds.readSnapshot(id);
  const preset={id:'preset-dawn',name:'天明',revision:1,
    data:captureEnvironment(sceneOf(src.two),src.maps.get(tip))};
  const changed=structuredClone(initial.state);
  changed.preferences.worldV2.environmentPresets=[preset];
  const wal=createWorldWal({filePath:join(dst.worlds.worldDirectory(id),'world.operations.ndjson'),
    applyPatch:applyWorldOperationPatch});
  await wal.append({baseRevision:0,revision:1,operationId:'save-preset',
    patch:createWorldOperationPatch(initial.state,changed)});
  const active=await dst.worlds.references(tip);
  assert.ok(active.some(r=>r.worldId===id&&r.name===preset.name));
  const backup=await dst.worlds.backup({worldId:id});
  await wal.append({baseRevision:1,revision:2,operationId:'remove-preset',
    patch:createWorldOperationPatch(changed,initial.state)});
  const reopened=await stores(t,dst.root);
  const references=await reopened.worlds.references(tip);
  assert.deepEqual(references.map(r=>r.backupId),[backup.id]);
  await assert.rejects(reopened.maps.remove(tip,{references}),{code:'map_package_in_use'});
  // Stand-alone presets back up their derived edition, but still require any
  // unrelated ordinary map used by the world. Check both before installing.
  await reopened.maps.remove(tip);
  await reopened.maps.remove(src.base);
  const before=await inventory(reopened);
  const restore=()=>reopened.worlds.restore({worldId:id,backupId:backup.id});
  await assert.rejects(restore(),missing);
  assert.deepEqual(await inventory(reopened),before);
  await reopened.maps.install((await src.maps.verifiedMap(src.base)).archive);
  await restore();
  assert.deepEqual(requiredDesigns(worldOf(await reopened.worlds.readSnapshot(id))),[tip]);
  await verify(reopened,[tip]);
});

test('P7 files: old worlds need no design ZIP and old map layout matching survives transfer',async t=>{
  const src=await revised(t,{legacy:true}),refs=mapRefs(src);
  const initial=worldOf(src.initial);
  assert.deepEqual(designExportKey(initial),[]);
  assert.deepEqual(requiredDesigns(initial),[]);
  const plain=readContentArchive(await share(src.initial.state));
  assert.equal(plain.designFiles,undefined);
  const dst=await stores(t);
  await dst.maps.install((await src.maps.verifiedMap(src.base)).archive);
  const imported=await dst.worlds.import(plain.state);
  const backup=await dst.worlds.backup({worldId:imported.id});
  assert.equal((await dst.worlds.backups())[0].record.designMaps,undefined);
  await dst.worlds.restore({worldId:imported.id,backupId:backup.id});
  const packed=await packDesignFiles(src.maps,refs);
  assert.equal(refs.length,4);
  const [first,last]=sceneOf(src.two).mapDesign.history;
  assert.deepEqual(refs[1],first.layoutBefore);
  const shared=await share(src.two.state,packed);
  const files=readStoredZip(shared);
  const noDesign={...files};
  delete noDesign['designs.zip'];
  assert.throws(()=>readContentArchive(writeStoredZip(noDesign)),/invalid_archive_design/);
  assert.throws(()=>readContentArchive(writeStoredZip({...files,'world.json':Buffer.from(JSON.stringify(src.initial.state))})),
    /invalid_archive_design/);
  const other=await stores(t),archive=readContentArchive(shared);
  await installDesignFiles(other.maps,archive.designFiles,refs);
  const copy=await other.worlds.import(archive.state);
  let snapshot=await other.worlds.readSnapshot(copy.id);
  snapshot=await other.change(snapshot,{undo:last.id});
  snapshot=await other.change(snapshot,{undo:first.id});
  assert.deepEqual(pin(sceneOf(snapshot).mapPackage),first.layoutBefore);
  assert.equal((await other.maps.verifiedMap(src.base)).manifest.composition,undefined);
  assert.deepEqual((await other.maps.verifiedMap(first.layoutBefore)).manifest.composition.layout.objects,project().objects);
});

async function post(host,route,input,{anonymous=false,success=true}={}){
  const zip=input instanceof Uint8Array;
  const res=await fetch(host.origin+'/api/manage/worlds/'+route,{method:'POST',headers:{
    Origin:host.origin,...(!anonymous&&{Authorization:'Bearer '+host.gm.token}),
    'Content-Type':zip?'application/zip':'application/json',
  },body:zip?input:JSON.stringify(input)});
  if(!success){
    assert.ok(res.status>=400&&res.status<500,'expected a client error, received '+res.status);
    return res.json();
  }
  if(!res.ok)assert.fail(await res.text());
  if(route==='design-files'){
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.equal(res.headers.get('content-type'),'application/zip');
    return Buffer.from(await res.arrayBuffer());
  }
  return res.json();
}

test('P7 files: manager validates before import, restores GM-only export, then reimports and reverses a revision',
  {timeout:60000},async t=>{
    const src=await revised(t),refs=mapRefs(src),packed=await packDesignFiles(src.maps,refs);
    const missingPreset=await share(await survivingPreset(src),await packDesignFiles(src.maps,[refs.at(-1)]));
    await withCardWorlds(async({request,activate,a})=>{
      const manager=await activate(a);
      const catalog=()=>request('/api/manage/catalog');
      const before=await catalog();
      assert.equal((await post(manager,'import',Buffer.from('broken zip'),{success:false})).error,'invalid_world_archive');
      const bad=structuredClone(src.two.state);
      bad.preferences.worldV2.scenes[0].mapDesign.history[0].number=4;
      const parts=partsOf(packed);
      parts.delete(keyOf(refs.at(-1)));
      const malformed=partsOf(packed);
      malformed.set(keyOf(refs.at(-1)),Buffer.from('{'));
      for(const file of [missingPreset,await share(bad,packed),await share(src.two.state,writeMapArchiveFiles(parts)),
        await share(src.two.state,writeMapArchiveFiles(malformed))]){
        const error=await post(manager,'import',file,{success:false});
        assert.equal(error.error,'invalid_map_design');
        const after=await catalog();
        assert.deepEqual(after.maps,before.maps);
        assert.deepEqual(after.worlds,before.worlds);
      }
      const missingMap=structuredClone(src.two.state);
      missingMap.preferences.worldV2.scenes.push({...sceneOf(src.initial),id:'elsewhere',
        mapPackage:{id:'editor-p7-uninstalled',version:'1.0.0'}});
      const rejected=await post(manager,'import',await share(missingMap,packed),{success:false});
      assert.equal(rejected.error,'map_package_not_found');
      assert.deepEqual((await catalog()).maps,before.maps);
      const {id}=await post(manager,'import',await share(src.two.state,packed));
      const host=await activate(id);
      await host.gm.apply({type:'actor.upsert',payload:{actor:createDefaultActor({id:'hero',ruleset,type:'pc',name:'信使'})}});
      const player=await host.gm.invite('hero');
      const snapshot=await host.gm.snapshot();
      const world=worldOf(snapshot),revisions=designExportKey(world);
      assert.deepEqual(revisions,designExportKey(worldOf(src.two)));
      const body={worldId:id,revisions};
      const denied=await post(host,'design-files',body,{anonymous:true,success:false});
      assert.equal(denied.error,'manager_required');
      const refused=await post({...host,gm:player},'design-files',body,{success:false});
      assert.equal(refused.error,'manager_required');
      const stale=await post(host,'design-files',{...body,revisions:[]},{success:false});
      assert.equal(stale.error,'map_design_changed');
      const archive=await post(host,'design-files',body);
      assert.deepEqual(archive,packed);
      const exported=src.publish(snapshot.state,world);
      const copy=await post(host,'import',await share(exported,archive));
      assert.notEqual(copy.id,id);
      const scene=sceneOf(snapshot),requestUndo={worldId:id,sceneId:scene.id,kind:'preview',
        current:pin(scene.mapPackage),undo:scene.mapDesign.history[1].id};
      const preview=await post(host,'design',requestUndo);
      const receipt=await post(host,'design',{...requestUndo,confirm:preview.confirm});
      assert.deepEqual(receipt.after,refs[1]);
      assert.equal((await post(host,'design-files',body,{success:false})).error,'map_design_changed');
      const peer=await activate(copy.id);
      assert.deepEqual(pin(sceneOf(await peer.gm.snapshot()).mapPackage),refs[2]);
    });
  });
