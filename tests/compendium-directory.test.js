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

test('library headings and filter rows are read without opening the books',async t=>{
  const {store,reads}=await fixture(t);
  const packs=await store.library(pf.id);
  assert.deepEqual(reads,[directoryPath,assets.resources.libraryDirectory]);
  assert.equal(packs.length,directory.packs.length);
  for (const pack of packs) {
    assert.equal(pack.rows.length,pack.count);
    assert.deepEqual(pack.rows.map(r=>r.id),directory.packs.find(p=>p.packId===pack.packId).ids);
    assert.ok(pack.rows.every(r=>!Object.hasOwn(r,'item') && !Object.hasOwn(r,'description') && !Object.hasOwn(r,'searchTokens')));
  }
  for (const [category, expected] of [['spells',35],['actions',15],['classes',11]]) {
    const starter=packs.find(p=>p.packId==='pf1e-starter-'+category);
    assert.equal(starter.rows.length,expected);
    for (const row of starter.rows) {
      const path=assets.resources['icon.'+category+'.'+row.id];
      assert.ok(path && path.endsWith('.webp') && assets.files.has(path),row.id);
    }
  }
  const captions=JSON.parse(assets.files.get(assets.resources.libraryIcons));
  assert.ok(captions['icon.skills.heal'].aliases.includes('医术'));
  assert.ok(captions['icon.skills.heal'].related.some(t=>t.name==='医学' && t.alternate));
  assert.equal(assets.resources['icon.skills.fly'],assets.resources['icon.spells.chm-spell-飞行术']);
  assert.ok(![...assets.files.keys()].some(path=>/ui-icons\/source|skills-\d+\.png/.test(path)));
  assert.deepEqual(await store.library(pf.id,{userOnly:true}),[]);
  const spells=packs.find(p=>p.packId==='pf1e-starter-spells');
  const row=spells.rows[0];
  assert.equal((await store.getItem({rulesetId:pf.id,packId:spells.packId,itemId:row.id})).name,row.name);
  assert.equal(reads.at(-1),fileFor(spells.packId));
  assert.equal(reads.length,3);
});

test('library searches and private book titles follow the active audience',async t=>{
  const {service,store}=await fixture(t);
  const revision=randomUUID(), root=join(store.userDir,'.reference'), target=join(root,revision,pf.id);
  const pack=exportCompendiumPackJson({rulesetId:pf.id,packId:'private-notebook',name:'私人笔记',category:'features',
    items:[{id:'private-id',name:'私有条目',description:'private-needle'}]});
  await mkdir(target,{recursive:true});
  await writeFile(join(target,'notes.json'),JSON.stringify(pack));
  await writeFile(join(root,'active.json'),JSON.stringify({current:revision}));
  const read=async(gm,extra='')=>{
    let result;
    const url='/api/compendiums?view=library&rulesetId=pf1e'+extra;
    await service.handle({url,method:'GET',gm},{},(_,status,body)=>{assert.equal(status,200);result=body;});
    return result.directory.find(p=>p.packId===pack.packId);
  };
  assert.equal((await read(true)).name,'私人笔记');
  assert.equal(await read(false),undefined);
  assert.deepEqual((await read(true,'&q=private-needle')).ids,['private-id']);
  assert.equal(await read(false,'&q=private-needle'),undefined);
  assert.equal(await read(true,'&userOnly=1'),undefined);
});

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

test('a reader prefers a manager’s book and never falls through to a same-id house rule',async t=>{
  const {service,store}=await fixture(t);
  const id='chm-spell-火球术',item=await store.getItem({rulesetId:pf.id,itemId:id,builtin:true});
  const pack=(packId,description)=>exportCompendiumPackJson({rulesetId:pf.id,packId,category:'spells',
    items:[{...item.item,description}]});
  await store.importPack(pack('house','自建包'));
  const root=join(store.userDir,'.reference'),current=randomUUID(),dir=join(root,current,pf.id);
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,'personal.json'),JSON.stringify(pack('personal','个人原文')));
  await writeFile(join(root,'active.json'),JSON.stringify({current}));
  async function get(gm,query) {
    const url='/api/compendiums/item/*/'+encodeURIComponent(id)+'?rulesetId=pf1e&'+query;
    let result;
    await service.handle({method:'GET',url,gm},{},(_,status,data)=>{result={status,data};});
    return result;
  }
  assert.equal((await get(true,'')).data.item.description,'自建包');
  assert.equal((await get(true,'reader=1')).data.item.description,'个人原文');
  assert.equal((await get(false,'reader=1')).data.item.description,item.item.description);
  assert.equal((await get(true,'reader=1&builtin=1')).data.source,'builtin');
  assert.equal((await get(true,'reader=1&userOnly=1')).status,404);
  assert.equal((await get(true,'reader=1')).data.source,'local');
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
