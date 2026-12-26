import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { createDefaultActor, normalizeActorDocument, performActorOperation } from '../src/actor/model.js';
import textRules from './helpers/text-card-ruleset.js';
import { bundleRuleset } from '../scripts/bundle-rule-entry.mjs';
import { catalogue } from '../src/rule-cards/catalogue.js';
import { RulesetPackageStore, buildRulesetArchive, inspectRulesetArchive } from '../deployment/local-server/ruleset-store.mjs';
import { inspectContentPackage } from '../deployment/local-server/package-inspection.mjs';
import { RuleCardStore, createRuleCardEndpoint } from '../deployment/local-server/rule-card-store.mjs';
import { builtinCardProvider } from '../deployment/local-server/pf1e-card-catalogue.mjs';
import { attachRuleCards } from '../scripts/attach-rule-cards.mjs';

const sample = JSON.parse(await readFile(new URL('../文档/示例/武侠技能示例包.json',import.meta.url),'utf8'));
const gm = {role:'gm'}, player = {role:'player'};
const library = pf.actor.cardLibrary;
const loaded = library.parse(sample);
const file = 'assets/cards/wuxia.json';
const pfEntry = await bundleRuleset(new URL('../src/rulesets/pf1e/index.js',import.meta.url));
const archive = (pack = sample, paths = [file], entry = pfEntry.code) =>
  buildRulesetArchive({ruleset:pf,entry,files:{[file]:JSON.stringify(pack)},metadata:{cardPacks:paths}});
const temp = async t => {
  const root = await mkdtemp(join(tmpdir(),'rpgmap-packs-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
  return root;
};

test('card sources and mutations cannot cross versions with the same rule ID', async t => {
  const store = new RuleCardStore({ root: await temp(t) });
  const other = { ...pf, version: '2.0.0' };
  const builtin = builtinCardProvider({ builtinEntries() { assert.fail('unexpected built-in lookup'); } });
  assert.deepEqual(await builtin(other), []);
  assert.deepEqual(await builtin({ ...pf, metadata: { packageFingerprint: 'a'.repeat(64) } }), []);
  const pack = { ...sample, compatibility: { rulesetVersion: pf.version } };
  await store.install(pf, { pack, visibility: 'players' }, gm);
  assert.equal((await store.list(pf, player)).records.length, 1);
  const second = await store.list(other, gm);
  assert.deepEqual(second.records, []);
  assert.deepEqual(second.warnings, []);
  const expected = { revision: pack.revision, visibility: 'players' };
  for (const change of [{ remove: pack.packId, expected }, { pack, expected }]) {
    await assert.rejects(store.install(other, change, gm), { code: 'document_field_conflict' });
  }
  assert.equal((await store.list(pf, player)).records[0].pack.packId, pack.packId);
});

test('ruleset packaging attaches only declared JSON, keeping the trusted entry and other assets byte-identical',() => {
  const original = archive(sample,[],'throw Error("not executed by packer")');
  const next = inspectRulesetArchive(attachRuleCards(original,[sample]));
  const initial = inspectRulesetArchive(original);
  assert.equal(initial.cardPacks.length,0);
  assert.deepEqual(next.cardPacks,[loaded]);
  for (const name of ['entry.mjs',file]) assert.deepEqual(next.files.get(name),initial.files.get(name));
  assert.notEqual(next.fingerprint,initial.fingerprint);
  assert.throws(()=>attachRuleCards(original,[sample,sample]),/重复/);
});

test('the six martial cards share a functional and source index, declarations and learning costs stay intact',() => {
  const index = catalogue([{source:'compendium',pack:loaded}],library);
  assert.deepEqual(index.rows.map(r => r.card.name),['破风斩','回锋剑','凝神诀','铁布衫','踏雪无痕','燕子抄水']);
  assert.deepEqual(new Set(index.rows.map(r => r.folder)),new Set(['剑法','心法','身法']));
  assert.equal(index.search({kind:'check'})[0],index.search({category:'step',kind:'passive'})[0]);
  assert.equal(index.search({kind:'combo'}).length,1);
  assert.equal(index.search({template:'mind',mode:'automatic'}).length,2);
  assert.equal(index.search({mode:'manual',query:'借岸边'}).length,1);
  assert.equal(index.search({query:'专注'})[0].card.id,'focus');
  const one = index.search({query:'铁布衫'})[0];
  const selected = index.select([one.key,one.key])[0];
  assert.equal(selected.cards.length,1);
  assert.deepEqual(selected.templates.map(t=>t.id),['martial','mind']);
  const actor = createDefaultActor({ruleset:pf,id:'a',type:'pc',name:'练习'});
  const before = structuredClone(actor);
  assert.throws(()=>library.preview(actor,loaded),/资源/);
  assert.deepEqual(actor,before);
  actor.system.runtime.customResources.push({id:'qi',name:'气',current:3,max:6});
  const op = library.preview(actor,sample).operation;
  assert.equal(library.apply(actor,op).imported,6);
  assert.equal(library.preview(actor,sample).skipped,6);
  assert.equal(actor.system.runtime.customResources[0].current,3);
  assert.equal(catalogue([{source:'compendium',pack:loaded}],library,actor).search({state:'owned'}).length,6);
  assert.equal(actor.system.skills.find(s => s.name === '隐匿').ranks,0);
  assert.equal(actor.system.features.filter(f=>f.name === '踏雪无痕').length,1);
});

test('explicit ruleset assets are checked without executing entries, rebuilt on restart and version-scoped',async t => {
  const root = await temp(t);
  const setup = () => new RulesetPackageStore({root:join(root,'packages')}).initialize();
  const packages = await setup();
  const bytes = archive();
  assert.equal(inspectContentPackage('ruleset',archive(sample,[file],'throw Error("do not execute")')).cardPacks[0].count,6);
  const ref = await packages.install(bytes);
  assert.equal((await packages.install(bytes)).reused,true);
  assert.deepEqual(await packages.cardPacks(ref),[loaded]);
  assert.deepEqual(await packages.cardPacks({id:pf.id,version:'9.0'}),[]);
  const again = await setup();
  const store = new RuleCardStore({root:join(root,'cards'),packages:again});
  assert.equal((await store.list(pf,player)).records[0].source,'ruleset');
  const custom = {...sample,packId:'my.wuxia'};
  await store.install(pf,{pack:custom},gm);
  await assert.rejects(store.install(pf,{pack:sample},gm),/规则提供/);
  await again.remove(ref);
  assert.equal((await store.list(pf,player)).records.length,0);
  assert.deepEqual((await store.list(pf,gm)).records.map(r=>r.pack.packId),['my.wuxia']);
});

test('inspection and staged install reject missing, malformed, conflicting, disabled or unsafe package declarations',async t => {
  const root = await temp(t);
  const packages = await new RulesetPackageStore({root}).initialize();
  for (const paths of [['assets/other.json'],['entry.mjs'],[file,file],null])
    assert.throws(()=>inspectRulesetArchive(archive(sample,paths)));
  assert.throws(()=>inspectRulesetArchive(archive({...sample,ruleset:'different'})));
  assert.throws(()=>inspectRulesetArchive(archive({...sample,compatibility:{rulesetVersion:'99'}})));
  assert.throws(()=>library.parse({...sample,compatibility:{modules:['arbitrary']}}));
  assert.throws(()=>library.parse({...sample,compatibility:{rulesetVersion:'0.1'}}));
  assert.equal(library.parse({...sample,compatibility:{rulesetVersion:pf.version}}).cards.length,6);
  const bad = structuredClone(sample);
  bad.cards[0].modules.active.effects.damage[0].formula = 'unsafe';
  await assert.rejects(packages.install(archive(bad)));
  assert.equal(packages.list().length,0);
  await assert.rejects(packages.install(archive(sample,[file],
    'export default {apiVersion:1,id:"pf1e",title:"example",version:"1.0.0",actor:{createDefault:()=>({system:{}})}}')));
  assert.equal(packages.list().length,0);
  await packages.install(archive());
});

test('one atomic installation serializes concurrent imports, rejects changed access and hides private contents',async t => {
  const root = await temp(t);
  const store = new RuleCardStore({root});
  await assert.rejects(store.install(pf,{pack:sample},player),/GM/);
  await assert.rejects(store.install(pf,{pack:sample},gm,()=>player),/GM/);
  const results = await Promise.all([store.install(pf,{pack:sample},gm),store.install(pf,{pack:sample},gm)]);
  assert.deepEqual(results.map(r=>r.changed),[true,false]);
  await assert.rejects(store.install(pf,{pack:{...sample,title:'同号新内容'}},gm),/版本/);
  const publicPack = {...sample,packId:'public.card'};
  await store.install(pf,{pack:publicPack,visibility:'players'},gm);
  const restarted = new RuleCardStore({root});
  assert.equal((await restarted.list(pf,gm)).records.length,2);
  const publicResult = await restarted.list(pf,player);
  assert.equal(publicResult.records.length,1);
  assert.equal(publicResult.records[0].pack.packId,publicPack.packId);
  assert.ok(!JSON.stringify(publicResult).includes('example.wuxia'));
});

test('server store checks a fresh identity after reading the body and before publishing',async t => {
  let session = gm, change = true;
  const handle = createRuleCardEndpoint({
    root:await temp(t),getRuleset:()=>pf,authenticate:()=>session,
    readBody:async () => {
      if (change) session = player;
      return Buffer.from(JSON.stringify({pack:sample,visibility:'players'}));
    },
  });
  async function send(method) {
    let output;
    assert.ok(await handle({method,url:'/api/compendiums/cards'}, {},(res,status,data)=>{output = {status,data};}));
    return output;
  }
  assert.equal((await send('POST')).status,403);
  assert.equal((await send('GET')).data.records.length,0);
  session = null; assert.equal((await send('GET')).status,403);
  session = gm; change = false;
  assert.equal((await send('POST')).status,200);
  session = player;
  assert.equal((await send('GET')).data.records[0].pack.cards.length,6);
});


test('the same text pack runs in a separately installed text-only rule, without PF1e grants or changes to base counters', async t => {
  const root = await temp(t);
  const source = await readFile(new URL('../文档/示例/纯文字见闻包.json',import.meta.url),'utf8');
  const example = library.parse(source);
  const plain = {...example, ruleset:textRules.id};
  const { code } = await bundleRuleset(new URL('./helpers/text-card-ruleset.js',import.meta.url));
  const bytes = buildRulesetArchive({ruleset:textRules,entry:code});
  const setup = () => new RulesetPackageStore({root:join(root,'packages')}).initialize();
  const installed = await (await setup()).install(attachRuleCards(bytes,[plain]));
  const packages = await setup(), ruleset = await packages.get(installed);
  const cards = ruleset.actor.cardLibrary;
  assert.deepEqual(cards.modules,[]);
  assert.throws(()=>cards.parse(example),/规则集不一致/);
  assert.throws(()=>cards.parse({...sample,ruleset:textRules.id}),/模块/);
  const store = new RuleCardStore({root:join(root,'cards'),packages});
  const {records} = await store.list(ruleset,player);
  const index = catalogue(records,cards);
  assert.equal(index.search({category:'lore',kind:'text'})[0].card.name,'夜航');
  const actor = createDefaultActor({ruleset,id:'sailor',name:'领航员'});
  const operation = cards.preview(actor,records[0].pack).operation;
  const run = op=>performActorOperation(actor,op,{ruleset});
  assert.ok(run(operation).changed);
  assert.ok(run({type:'counter.increment'}).changed);
  const reloaded = normalizeActorDocument(JSON.parse(JSON.stringify(actor)),{ruleset});
  assert.equal(reloaded.system.counter,1);
  assert.deepEqual(Object.keys(reloaded.system).sort(),['cardLibrary','counter','limit']);
  assert.equal(cards.get(reloaded,operation.instances[0].id).card.values.port,'白帆港');
  assert.deepEqual(cards.exportActor(reloaded).packs,[plain]);
});
