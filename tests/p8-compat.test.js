import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm, cp, readdir, realpath } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { active, operation as op, pin, startHost, switchHost, worldOf } from '../scripts/p8-compat-host.mjs';
import { buildRulesetArchive } from '../deployment/local-server/ruleset-store.mjs';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';
import { createBundledMapManager } from '../deployment/local-server/bundled-maps.mjs';
import { ManagedWorldStore } from '../deployment/local-server/managed-worlds.mjs';
import { createDefaultActor } from '../src/actor/model.js';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { mayEditEnvironment } from '../src/scene/environment.js';
import { buildMapArchive, inspectMapArchive, readMapArchiveFiles, writeMapArchiveFiles } from '../src/packages/map-archive.js';

const door='tavern-main-door', mainFloor='L4-1';
test('P8 A37: intentional disconnect clears hosted edit capability without disabling offline editing',()=>{
  const connection={connected:false,retainsServerState:false};
  const caps={connected:false,role:'offline',canManageStructure:true};
  const api={world:{},multiplayer:{getConnectionState:()=>connection,getCapabilities:()=>caps}};
  assert.equal(mayEditEnvironment(api),true);
  api.world.requiresConnection=true;
  assert.equal(mayEditEnvironment(api),false);
  caps.connected=connection.connected=true;
  caps.role='gm';
  assert.equal(mayEditEnvironment(api),true);
  caps.role='player';
  assert.equal(mayEditEnvironment(api),false);
});
const tavern=()=>readFile(new URL('../resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap', import.meta.url));
const changed=bytes=>{
  const files=readMapArchiveFiles(bytes),manifest=JSON.parse(files.get('manifest.json'));
  manifest.name='错误的替代图';
  files.set('manifest.json',Buffer.from(JSON.stringify(manifest)));
  const other=writeMapArchiveFiles(files);
  assert.notEqual(inspectMapArchive(other).fingerprint,inspectMapArchive(bytes).fingerprint);
  return other;
};
async function temporary(t) {
  const d=await mkdtemp(join(tmpdir(),'rpgmap-p8-compat-'));
  t.after(async()=>{
    if(dirname(await realpath(d))===await realpath(tmpdir()))await rm(d,{recursive:true,force:true,maxRetries:5});
  });
  return d;
}
async function create(t) {
  let host;
  t.after(()=>host?.stop());
  const root=await temporary(t);
  host=await startHost(root);
  const bytes=await tavern();
  const map=await host.manage('maps',bytes);
  async function open(rule=pf1eRuleset) {
    const world=await host.manage('worlds',{name:'兼容测试',ruleset:pin(rule),mapPackage:pin(map)});
    host=await switchHost(host,root,world.id);
    const gm=await host.connect(),sceneId=active(await gm.snapshot()).id;
    return {host,gm,sceneId,worldId:world.id};
  }
  async function restart(dir=root){
    await host.stop();
    host=await startHost(dir);
    return host;
  }
  return {root,bytes,map,host,open,restart};
}

test('P8 A14: absent package or texture never blocks management or mutates the old world, explicit repair preserves evidence',
  {timeout:90000},async t=>{
    const {root,bytes,map,open,restart}=await create(t);
    const {host,gm,sceneId,worldId}=await open();
    const conflict=changed(bytes);
    await host.manage('maps',conflict,{error:'map_package_version_conflict'});
    await gm.apply(op('scene.featureState.patch',{sceneId,featureId:door,patch:{open:true}}));
    await host.stop();
    const resource=inspectMapArchive(bytes).manifest.files.find(v=>v.path.startsWith('assets/')).path;
    for(const absent of [map.id,resource,'package.rpgmap']){
      const other=await temporary(t);
      await cp(root,other,{recursive:true,filter:p=>!p.endsWith(join(...absent.split('/')))});
      const path=join(other,'worlds',worldId);
      const records=async()=>Promise.all(['world.json','world.operations.ndjson'].map(f=>readFile(join(path,f))));
      const saved=await records();
      let h=await restart(other);
      const cat=await h.manage('catalog');
      assert.equal(cat.activeWorldId,null);
      assert.equal(cat.connection.mcpEnabled,false);
      assert.equal(cat.maps.length,0);
      assert.deepEqual(cat.worlds[0].missingDependencies.map(pin),[pin(map)]);
      await h.manage('worlds/activate',{worldId},{error:'map_package_not_found'});
      if(absent!==map.id){
        assert.equal(cat.unavailableMaps[0].fingerprint,map.fingerprint);
        await h.manage('maps',bytes,{token:'not-a-manager',error:'manager_required'});
        await h.manage('maps',conflict,{error:'map_package_version_conflict'});
        assert.equal((await h.manage('catalog')).unavailableMaps.length,1);
      }
      const result=await h.manage('maps',bytes);
      assert.equal(result.fingerprint,map.fingerprint);
      if(absent!==map.id){
        assert.equal(result.repaired,true);
        const base=join(other,'packages','maps');
        const held=(await readdir(base)).find(v=>v.startsWith('.damaged-'));
        assert.ok(held);
        assert.deepEqual(await readFile(join(base,held,'manifest.json')),readMapArchiveFiles(bytes).get('manifest.json'));
      }
      const repaired=await h.manage('catalog');
      assert.equal(repaired.unavailableMaps.length,0);
      assert.deepEqual(repaired.worlds[0].missingDependencies,[]);
      await h.stop();
      assert.deepEqual(await records(),saved);
      h=await restart(other);
      assert.equal(active(await(await h.connect()).snapshot()).featureStates[door].open,true);
      await h.stop();
    }
  });

test('P8 A14: damaged backups never hide the manager or allow a partial restore or delete',async t=>{
  const {root,open,map}=await create(t);
  const {host,worldId,gm,sceneId}=await open();
  const saved=await host.manage('worlds/backup',{worldId});
  await gm.apply(op('scene.featureState.patch',{sceneId,featureId:door,patch:{open:true}}));
  const path=join(root,'backups',saved.id+'.json');
  const original=await readFile(path);
  const corrupt=join(root,'backups','bad.json');
  for (const [content,error] of [['{"broken"','backup_unreadable'],[JSON.stringify({
    checksum:'bad',record:{...JSON.parse(original).record,id:'stale-identity'}
  }),'backup_checksum_invalid']]){
    await writeFile(corrupt,content);
    const catalog=await host.manage('catalog');
    assert.deepEqual(catalog.unreadableBackups,['bad.json']);
    assert.equal(catalog.activeWorldId,worldId);
    assert.ok(catalog.worlds[0].backups.some(v=>v.id===saved.id));
    assert.ok(!catalog.worlds[0].backups.some(v=>v.id==='stale-identity'));
    await host.manage('worlds/restore',{worldId,backupId:saved.id},{error});
    await host.manage('maps?id='+map.id+'&version='+map.version,undefined,{method:'DELETE',error});
    await host.manage('worlds?id='+worldId,undefined,{method:'DELETE',error});
    assert.equal(active(await gm.snapshot()).featureStates[door].open,true);
    assert.deepEqual(await readFile(path),original);
    assert.equal(await readFile(corrupt,'utf8'),content);
  }
  await rm(corrupt);
  assert.deepEqual((await host.manage('catalog')).unreadableBackups,[]);
  // A rejected delete must not permanently close the active checkpoint.
  let revision=(await gm.snapshot()).revision;
  const end=revision+100-revision%100;
  let doorOpen=true;
  while(revision<end){
    doorOpen=!doorOpen;
    const ack=await gm.submit([op('scene.featureState.patch',{sceneId,featureId:door,patch:{open:doorOpen}})],{baseRevision:revision});
    assert.equal(ack.revision,++revision);
  }
  const dir=join(root,'worlds',worldId);
  const wal=()=>readFile(join(dir,'world.operations.ndjson'));
  for(let retry=0;retry<100&&(await wal()).length;retry++)await delay(50);
  assert.equal((await wal()).length,0);
  const final=JSON.parse(await readFile(join(dir,'world.json')));
  assert.equal(final.revision,end);
  assert.equal(active(final).featureStates[door].open,doorOpen);
  await host.stop();
  const store=await new ManagedWorldStore({root}).initialize();
  const count=(await store.backups(worldId)).length;
  assert.ok(count>=1);
  assert.equal((await store.remove(worldId)).removedBackups,count);
  assert.deepEqual(await store.backups(worldId),[]);
  assert.deepEqual(store.list(),[]);
});

test('P8 A14: compatible fallback is preserved only when there is no damaged original',async t=>{
  const root=await temporary(t),original=await tavern();
  const maps=await new MapPackageStore({root}).initialize();
  const {data,svg,files}=inspectMapArchive(original);
  const other=buildMapArchive({data:{...data,version:'1.0.2',compatibleMapVersions:[data.version]},svg,
    assets:new Map([...files].filter(([name])=>!['map.json','map.svg','manifest.json'].includes(name)))});
  const available=await maps.install(other);
  assert.equal(maps.get(pin(data)).version,available.version);
  assert.equal(maps.referencesMap(available,pin(data)),true);
  await assert.rejects(maps.remove(available,{references:[pin(data)]}),{code:'map_package_in_use'});
  const ref=await maps.install(original);
  assert.equal(maps.get(pin(data)).version,ref.version);
  assert.equal(maps.referencesMap(available,pin(data)),false);
  await writeFile(join(root,ref.id,ref.version,'map.svg'),'broken');
  await maps.initialize({allowDamaged:true});
  assert.throws(()=>maps.get(pin(ref)),{code:'map_package_not_found'});
  const store=new ManagedWorldStore({root,maps});
  assert.deepEqual(store.missingMaps({scenes:[{mapPackage:pin(ref)}]}).map(pin),[pin(ref)]);
  assert.equal(maps.get(pin(available)).version,available.version);
  await maps.install(original,{repair:true});
  assert.equal(maps.get(pin(ref)).fingerprint,ref.fingerprint);
});

test('P8 A14: installed region ownership follows child scenes, legacy IDs and an unused archive can still be uninstalled', async t=>{
  const {host,map}=await create(t);
  const bytes=await readFile(new URL('../resources/bundled-maps/北宋兰州城-1.3.0.rpgmap',import.meta.url));
  const region=await host.manage('maps',bytes);
  const world=await host.manage('worlds',{name:'区域引用',ruleset:pin(pf1eRuleset),mapPackage:pin(region)});
  const catalog=await host.manage('catalog');
  const ids=catalog.worlds.find(w=>w.id===world.id).scenes.map(s=>s.mapPackage.id);
  assert.deepEqual(ids.sort(),['lanzhou-demo-overview','lanzhou-demo-south-market']);
  for(const id of [region.id,'lanzhou-region-demo']){
    const route='maps?id='+id+'&version='+region.version;
    await host.manage(route,undefined,{method:'DELETE',error:'map_package_in_use'});
  }
  const deleted=await host.manage('maps?id='+map.id+'&version='+map.version,undefined,{method:'DELETE'});
  assert.equal(deleted.removed,true);
  assert.deepEqual((await host.manage('catalog')).maps.map(pin),[pin(region)]);
});

test('P8 A14: independent opening preset needs its own package, broken inventories fail closed until verified',async t=>{
  const root=await temporary(t), bytes=await tavern(),conflict=changed(bytes);
  const maps=await new MapPackageStore({root}).initialize();
  const ref=await maps.install(bytes);
  const preset={id:'orphan',data:{map:{id:'missing-preset',version:'1.0.0'}}};
  const store=new ManagedWorldStore({root,maps});
  assert.deepEqual(store.missingMaps({scenes:[{mapPackage:pin(ref)}],environmentPresets:[preset]}).map(pin),[preset.data.map]);
  const dir=join(root,ref.id,ref.version);
  await writeFile(join(dir,'map.svg'),'damaged');
  await assert.rejects(new MapPackageStore({root}).initialize(),{code:'map_archive_corrupt'});
  await maps.initialize({allowDamaged:true});
  await assert.rejects(maps.install(bytes),{code:'map_package_version_conflict'});
  await writeFile(join(dir,'manifest.json'),readMapArchiveFiles(conflict).get('manifest.json'));
  await assert.rejects(maps.install(bytes,{repair:true}),{code:'map_package_version_conflict'});
  await maps.initialize({allowDamaged:true});
  assert.equal(maps.unavailable()[0].fingerprint,null);
  for(const candidate of [bytes,conflict])await assert.rejects(maps.install(candidate,{repair:true}),{code:'map_package_version_conflict'});
  assert.equal(await readFile(join(dir,'map.svg'),'utf8'),'damaged');
});

test('P8 A14: bundled defaults never replace a damaged archive at startup, explicit reinstall retains the damaged bytes',async t=>{
  const root=await temporary(t), bundledDir=join(root,'bundled'),maps=join(root,'maps');
  const file='FrontierTavernInn-1.0.1.rpgmap',bytes=await tavern();
  await mkdir(bundledDir);
  const store=await new MapPackageStore({root:maps}).initialize();
  const ref=await store.install(bytes);
  const dir=join(maps,ref.id,ref.version);
  await writeFile(join(dir,'package.rpgmap'),'broken');
  await store.initialize({allowDamaged:true});
  const manager=()=>createBundledMapManager({bundledDir,mapPackages:store,stateFile:join(root,'config','bundled-content.json')});
  await writeFile(join(bundledDir,file),changed(bytes));
  const other=manager();
  assert.equal((await other.listStatus())[0].conflict,true);
  await assert.rejects(other.restore(pin(ref)),{code:'map_package_version_conflict'});
  await writeFile(join(bundledDir,file),bytes);
  const same=manager();
  assert.equal((await same.seedMissing()).seeded.length,0);
  assert.equal((await same.listStatus())[0].installed,false);
  assert.equal(await readFile(join(dir,'package.rpgmap'),'utf8'),'broken');
  assert.equal((await same.restore(pin(ref))).restored[0].repaired,true);
  assert.equal((await same.listStatus())[0].installed,true);
  assert.deepEqual(await readFile(join(dir,'package.rpgmap')),bytes);
  const preserved=(await readdir(maps)).find(v=>v.startsWith('.damaged-'));
  assert.equal(await readFile(join(maps,preserved,'package.rpgmap'),'utf8'),'broken');
});

async function field(host,key){
  const resolutionId='env-'+randomUUID(),environment={version:5,mode:'field',origin:{x:13,y:22},
    shape:'circle',distance:1.2,floorId:mainFloor,config:{kind:'difficult'}};
  const plan=await host.manage('worlds/environment-preview',{...key,environment,resolutionId});
  assert.deepEqual(plan.conflicts,[]);
  return op('scene.field',{sceneId:key.sceneId,resolutionId,environment,guard:plan.guard});
}
function metric(t,client,ack,name){
  const frames=client.captures.filter(v=>v.operationId===ack.operationId);
  assert.equal(frames.length,1);
  const [{type,bytes,changeBytes}]=frames;
  assert.equal(type,'document.batch.committed');
  assert.ok(bytes>changeBytes&&changeBytes>2);
  t.diagnostic(JSON.stringify({name,type,bytes,changeBytes}));
}
test('P8 A37: legacy door, MCP, field and actor round-trip under PF1e, Infinite Horror and an external rule package without map declarations',
  {timeout:90000},async t=>{
    const env=await create(t);
    const entry=await readFile(new URL('../src/rulesets/minimal/index.js',import.meta.url),'utf8');
    const installed=await env.host.manage('rulesets',buildRulesetArchive({ruleset:minimalRuleset,entry}));
    assert.deepEqual(pin(installed),pin(minimalRuleset));
    for(const rule of [pf1eRuleset,infiniteHorrorRuleset,prepareRuleset(minimalRuleset)]){
      const {host,gm,sceneId,worldId}=await env.open(rule);
      const actor=createDefaultActor({id:'scout',name:'侦察',type:'pc',ruleset:rule});
      await gm.apply(op('actor.upsert',{actor}));
      const write=await field(host,{sceneId,worldId});
      const ack=await gm.submit([write],{documents:true});
      const first=active(await gm.snapshot());
      assert.equal(first.fields.length,1);
      metric(t,gm,ack,rule.id+' GM field');
      assert.equal((await host.tool('get_map_state')).worldId,worldId);
      assert.equal((await host.tool('use_door',{featureId:door,action:'open'})).status,'committed');
      const opened=active(await gm.snapshot());
      assert.equal(opened.featureStates[door].open,true);
      assert.deepEqual(opened.fields,first.fields);
      await gm.apply(op('scene.featureState.patch',{sceneId,featureId:door,patch:{open:false}}));
      await gm.deny(write);
      const h=await env.restart();
      const reloaded=await(await h.connect()).snapshot(),current=active(reloaded);
      assert.deepEqual(pin(worldOf(reloaded).ruleset),pin(rule));
      assert.equal(worldOf(reloaded).actors[0].id,actor.id);
      assert.equal(current.featureStates[door].open,false);
      assert.deepEqual(current.fields,first.fields);
    }
  });

test('P8 A37: split-party views, player denial, rejoin, isolated presets, old door writes and independent scene state',
  {timeout:90000},async t=>{
    const env=await create(t),{host,gm,sceneId,worldId}=await env.open();
    const key={sceneId,worldId},targetSceneId='annex',groupId='blue';
    const actor=createDefaultActor({id:'scout',name:'斥候',ruleset:pf1eRuleset,type:'pc'});
    const token={id:'pawn-scout',actorId:actor.id,actorLink:true,placement:'map',floorId:mainFloor,x:18,y:22.5,diameterMeters:1};
    await gm.apply(op('actor.upsert',{actor}),op('token.upsert',{sceneId,token}));
    let player=await host.connect({claimCode:await gm.claim(actor.id)});
    const login=player.login;
    const preset={kind:'save',id:'preset-old',name:'主持人的私有开场'};
    const preview=await host.manage('worlds/environment-preview',{...key,preset});
    const save=op('scene.environment.preset',{sceneId,...preset,guard:preview.guard});
    const write=await field(host,key);
    await host.manage('worlds/environment-preview',{...key,preset},{error:'manager_required',token:player.token});
    await player.deny(write);
    await player.deny(save);
    const doorOp=op('scene.featureState.patch',{sceneId,featureId:door,patch:{open:true}});
    await player.deny(doorOp);
    await gm.apply(save);
    await gm.apply(op('scene.environment.preset',{sceneId,kind:'create',name:'东厢',presetId:preset.id,revision:1,newSceneId:targetSceneId}));
    const protectedView=async(id)=>{
      const snap=await player.snapshot();
      assert.equal(active(snap).id,id);
      assert.doesNotMatch(JSON.stringify(snap),/主持人的私有开场|openingEnvironment|fieldJournal|mapDesign|backupId/);
      return active(snap);
    };
    await protectedView(sceneId);
    const split=op('scene.party',{action:'assign',groupId,name:'蓝队',userIds:[login.userId],tokenIds:[token.id],
      sceneId,targetSceneId,spawnPointId:'spawn_main_door'});
    await player.deny(split);
    await gm.apply(split);
    assert.equal((await protectedView(targetSceneId)).tokens[0].id,token.id);
    const doorAck=await gm.submit([doorOp],{documents:true});
    const changedScene=active(await gm.snapshot());
    assert.equal(changedScene.featureStates[door].open,true);
    metric(t,gm,doorAck,'GM door');
    assert.equal((await protectedView(targetSceneId)).featureStates[door]?.open??false,false);
    const newField=await field(host,key);
    await gm.submit([newField],{documents:true});
    assert.equal(active(await gm.snapshot()).fields.length,1);
    assert.equal((await protectedView(targetSceneId)).fields?.length??0,0);
    await player.close();
    player=await host.connect(login);
    await protectedView(targetSceneId);
    const back=op('scene.party',{action:'return',groupId});
    await player.deny(back);
    await gm.apply(back);
    assert.equal((await protectedView(sceneId)).tokens[0].id,token.id);
    const h=await env.restart();
    player=await h.connect(login);
    const final=await protectedView(sceneId);
    assert.equal(final.tokens[0].id,token.id);
    const result=worldOf(await(await h.connect()).snapshot());
    assert.equal(result.environmentPresets[0].id,preset.id);
    assert.equal(result.scenes.find(v=>v.id===targetSceneId).openingEnvironment.name,preset.name);
    assert.equal(result.scenes.find(v=>v.id===sceneId).fields.length,1);
  });
