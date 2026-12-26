import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { publicRuleAssets } from '../scripts/build-ruleset.mjs';
import { CompendiumStore, createCompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { exportCompendiumPackJson, parseCompendiumPackJson } from '../src/content/exchange-format.js';

const assets = await publicRuleAssets(pf.id);
const directoryPath = assets.resources.compendiumDirectory;
const directory = JSON.parse(assets.files.get(directoryPath));
const fingerprint = 'a'.repeat(64);
const ref = {id:pf.id,version:pf.version,fingerprint};
async function fixture(t, {legacy = false} = {}) {
  const userDir = await mkdtemp(join(tmpdir(),'compendium-directory-'));
  t.after(()=>rm(userDir,{recursive:true,force:true,maxRetries:5}));
  const resources = {...assets.resources};
  if (legacy) delete resources.compendiumDirectory;
  const files = new Map(assets.files), reads = [];
  const ruleset = {...pf,metadata:{...pf.metadata,packageFingerprint:fingerprint,bundled:true,resources}};
  const packages = { async readAsset(rule,file) {
    assert.deepEqual(rule,ref);
    reads.push(file);
    return Buffer.from(files.get(file));
  } };
  const service = createCompendiumStore({userDir,ruleset,packages,authenticate:req=>req.gm});
  const baseline = new CompendiumStore({userDir,includeLocal:false});
  return {service,store:service.store,baseline,reads,files};
}
const fileFor = packId => assets.resources['compendium.'+packId];

test('the catalogue loads only headers, then the visible page or one requested source',async t=>{
  const {store,baseline,reads} = await fixture(t);
  const list = await store.listPacks(pf.id);
  assert.deepEqual(list,await baseline.listPacks(pf.id));
  assert.deepEqual(reads,[directoryPath]);
  const page = {rulesetId:pf.id,offset:list[0].count,limit:1};
  assert.deepEqual(await store.search(page),await baseline.search(page));
  assert.deepEqual(reads,[directoryPath,fileFor(list[1].packId)]);
  const remote = directory.packs.find(p=>p.packId === list.at(-1).packId);
  const query = {rulesetId:pf.id,itemId:remote.ids[0],builtin:true};
  const item = await baseline.getItem(query);
  assert.deepEqual(await Promise.all([store.getItem(query),store.getItem(query)]),[item,item]);
  assert.deepEqual(reads,[directoryPath,fileFor(list[1].packId),fileFor(remote.packId)]);
  assert.deepEqual(await store.getPack(pf.id,remote.packId),await baseline.getPack(pf.id,remote.packId));
  assert.equal(reads.length,3);
  assert.deepEqual(await store.listPacks('infinite-horror'),[]);
  assert.deepEqual(await store.actionIndexFor('infinite-horror'),[]);
  assert.equal(await store.getItem({...query,rulesetId:'infinite-horror'}),null);
  assert.equal(reads.length,3);
});

test('only installed mechanics feed the room and public endpoint, including legacy archives',async t=>{
  for (const legacy of [false,true]) {
    const {store,baseline,service,reads} = await fixture(t,{legacy});
    const index = kind => directory.packs.map(row=>fileFor(row.packId))
      .filter(file=>pf.catalogue.indexKind(basename(file)) === kind);
    const spells = await store.spellIndexFor(pf.id);
    assert.deepEqual(spells,await baseline.spellIndexFor(pf.id));
    const headers = legacy ? [] : [directoryPath];
    assert.deepEqual(reads.toSorted(),[...headers,...index('spells')].sort());
    const actions = await store.actionIndexFor(pf.id);
    assert.deepEqual(actions,await baseline.actionIndexFor(pf.id));
    const loaded = [...headers,...index('spells'),...index('actions')].sort();
    assert.deepEqual(reads.toSorted(),loaded);
    let response;
    await service.handle({url:pf.catalogue.clientIndexUrl,method:'GET'},{},async (_res,status,data)=>{
      await new Promise(resolve=>setImmediate(resolve));
      response = {status,data};
    });
    assert.deepEqual(response,{status:200,data:{spells,actions}});
    assert.deepEqual(reads.toSorted(),loaded);
  }
});

test('a local book opens only matching public sources and never crosses into the public cache',async t=>{
  const {service,store,reads} = await fixture(t);
  const activate = async category=>{
    const source = directory.packs.find(p=>p.category === category);
    const revision = randomUUID();
    const root = join(store.userDir,'.reference');
    const target = join(root,revision,pf.id);
    const pack = exportCompendiumPackJson({rulesetId:pf.id,packId:'personal',category,
      items:[{id:source.ids[0],name:'个人笔记',description:'仅主持人可见'}]});
    await mkdir(target,{recursive:true});
    await writeFile(join(target,'notes.json'),JSON.stringify(pack));
    await writeFile(join(root,'active.json'),JSON.stringify({current:revision}));
    return source;
  };
  for (const category of ['features','spells']) {
    const source = await activate(category);
    const url = '/api/compendiums/item/personal/' + encodeURIComponent(source.ids[0]) + '?rulesetId=' + pf.id;
    for (const gm of [true,false]) {
      let result;
      await service.handle({method:'GET',url,gm},{},(_,status,data)=>{result = {status,data};});
      assert.equal(result.status,gm ? 200 : 404);
      if (gm) assert.equal(result.data.item.description,'仅主持人可见');
    }
    assert.equal(reads.at(-1),fileFor(source.packId));
  }
  assert.equal(reads.length,3);
});

test('paged search preserves overrides, filters and pack precedence while skipping unrelated categories',async t=>{
  const {store,baseline,reads} = await fixture(t);
  const features = await store.builtinEntries(pf.id,'features');
  assert.deepEqual(features,await baseline.builtinEntries(pf.id,'features'));
  assert.ok(reads.slice(1).every(file=>basename(file).startsWith('features')));
  const id = features[0].id;
  const override = exportCompendiumPackJson({rulesetId:pf.id,packId:'house',category:'items',items:[{id,name:'自订'}]});
  await store.importPack(override);
  for (const options of [{limit:4},{category:'features',includeIndex:true},{category:'classes_archetypes',offset:38},
    {category:'actors_monsters',includeIndex:true},{category:'spells',school:'塑能',spellLevel:3,limit:7}]) {
    const query = {rulesetId:pf.id,...options};
    assert.deepEqual(await store.search(query),await baseline.search(query));
  }
  assert.ok(!reads.some(file=>basename(file).startsWith('items')));
  assert.equal((await store.getItem({rulesetId:pf.id,itemId:id})).source,'user');
  await store.deletePack(pf.id,override.packId);
  assert.equal((await store.getItem({rulesetId:pf.id,itemId:id})).source,'builtin');
});

test('directory identity, stale headers and transient read failures never yield another item',async t=>{
  const {store,files} = await fixture(t);
  files.set(directoryPath,JSON.stringify({...directory,rulesetId:'other'}));
  await assert.rejects(store.listPacks(pf.id),/目录无效/);
  files.set(directoryPath,assets.files.get(directoryPath));
  const [pack] = await store.listPacks(pf.id);
  const path = fileFor(pack.packId);
  const data = JSON.parse(files.get(path));
  data.items[0].id = 'wrong';
  files.set(path,JSON.stringify(data));
  await assert.rejects(store.getPack(pf.id,pack.packId),/目录不符/);
  files.set(path,assets.files.get(path));
  assert.equal((await store.getPack(pf.id,pack.packId)).pack.packId,pack.packId);
});

test('reading a compendium envelope alone keeps caller-owned objects isolated',()=>{
  const pack = exportCompendiumPackJson({rulesetId:pf.id,category:'items',items:[{id:'first',name:'原名'}]});
  const parsed = parseCompendiumPackJson(pack,pf.id,{includeBuckets:false});
  assert.equal(Object.hasOwn(parsed,'buckets'),false);
  parsed.items[0].name = '改名';
  assert.equal(pack.items[0].name,'原名');
  const full = parseCompendiumPackJson(JSON.stringify(pack),pf.id);
  full.buckets.items[0].name = '改名';
  assert.equal(full.items[0].name,'原名');
});
