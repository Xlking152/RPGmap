import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildRulesetPackage } from '../scripts/build-ruleset.mjs';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { expectation } from '../src/rule-cards/revisions.js';
import { RulesetPackageStore } from '../deployment/local-server/ruleset-store.mjs';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { builtinCardProvider } from '../deployment/local-server/pf1e-card-catalogue.mjs';
import { RuleCardStore, createRuleCardEndpoint } from '../deployment/local-server/rule-card-store.mjs';
import { compactCardPack, readCardView } from '../deployment/local-server/card-directory.mjs';

const gm = {role:'gm'}, player = {role:'player'};
const conflict = {code:'document_field_conflict'};
const directory = new URLSearchParams({view:'directory'});
const search = q => new URLSearchParams({view:'search',q});
function detail({source,pack,stamp},ids = []) {
  const params = new URLSearchParams({view:'detail',source,packId:pack.packId,stamp});
  for (const id of ids) params.append('cardId',id);
  return params;
}
async function folder(t) {
  const root = await mkdtemp(join(tmpdir(),'card-directory-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5}));
  return root;
}

test('after room mechanics load, the installed PF1e directory reads one asset and lazy groups match the legacy catalogue',async t=>{
  const root = await folder(t);
  const {bytes,receipt} = await buildRulesetPackage(pf);
  const packages = await new RulesetPackageStore({root:join(root,'rules')}).initialize();
  await packages.install(bytes);
  const rule = await packages.get(receipt);
  const reads = [];
  const data = new CompendiumStore({ruleset:rule,includeLocal:false,userDir:join(root,'empty'),packages:{
    async readAsset(ref,name) {
      assert.deepEqual(ref,{id:rule.id,version:rule.version,fingerprint:receipt.fingerprint});
      reads.push(name);
      return packages.readAsset(ref,name);
    },
  }});
  rule.catalogue.registerSpells(await data.spellIndexFor(rule.id));
  rule.catalogue.registerActions(await data.actionIndexFor(rule.id));
  const store = new RuleCardStore({root:join(root,'cards'),packages,builtin:builtinCardProvider(data)});
  const view = (params,session=player) => readCardView(store,rule,session,params);
  const indexFile = rule.metadata.resources.cardDirectory;
  assert.ok(indexFile && !reads.includes(indexFile));
  reads.length = 0;
  const [{records},other] = await Promise.all([view(directory),view(directory,gm)]);
  assert.deepEqual(reads,[indexFile]);
  assert.deepEqual(records,other.records);
  assert.equal(records.length,14);
  assert.equal(records.reduce((n,row)=>n+row.pack.cards.length,0),2678);
  for (const row of records) {
    assert.ok(row.directory && row.stamp && row.visibility === 'players' && row.source === 'builtin');
    assert.ok(row.pack.cards.every(c=>!('modules' in c || 'description' in c || 'instructions' in c)));
  }
  await assert.rejects(view(detail({...records[0],stamp:'expired'})),conflict);
  assert.equal(await readCardView(store,rule,player,search('火球术'),()=>true),undefined);
  const {packId,revision} = records[0].pack;
  const extension = dep => ({kind:'rule-card-pack',version:3,packId:'local',revision:'1',ruleset:rule.id,
    compatibility:{rulesetVersion:rule.version,extensions:[dep]},
    cards:[{id:'note',name:'笔记',templateId:'text',description:'依赖公开资料'}]});
  await assert.rejects(store.install(rule,{pack:extension({packId,revision:'old'})},gm),conflict);
  await store.install(rule,{pack:extension({packId,revision})},gm);
  await store.install(rule,{remove:'local',expected:{revision:'1',visibility:'gm'}},gm);
  assert.deepEqual(reads,[indexFile]);
  const groups = new Set();
  const fetched = [];
  for (const row of records) {
    const {packId,cards} = row.pack;
    const group = rule.catalogue.cardGroup(packId);
    groups.add(group);
    reads.length = 0;
    const ids = [cards.at(-1).id,cards[0].id,cards[0].id];
    const {record} = await view(detail(row,ids));
    assert.equal(record.stamp,row.stamp);
    assert.ok(reads.every(path=>path.startsWith('assets/compendium/'+group)));
    reads.length = 0;
    const complete = (await view(detail(row))).record.pack;
    assert.deepEqual(reads,[]);
    assert.deepEqual(record.pack,{...complete,cards:complete.cards.filter(card=>ids.includes(card.id))});
    assert.deepEqual(compactCardPack(complete),row.pack);
    fetched.push(complete);
  }
  assert.deepEqual(groups,new Set(['spells','actions','classes','skills','features']));
  await assert.rejects(view(detail(records[0],['not-found'])),conflict);
  const legacy = await view(new URLSearchParams());
  assert.deepEqual(fetched,legacy.records.map(row=>row.pack));
  assert.equal(createHash('sha256').update(JSON.stringify(fetched)).digest('hex'),
    'c5a5f5efdc6dc985db80c7361e179afdced795e16beefee8ffc1ec65bc714f76');
  const spell = fetched.flatMap(p=>p.cards).find(card=>card.id === 'chm-spell-火球术');
  const query = spell.description.slice(0,16);
  assert.ok(query && !JSON.stringify(records).includes(query));
  const result = await view(search(query));
  assert.ok(result.matches.some(match=>match.ids.includes(spell.id)));
  assert.ok(!JSON.stringify(result).includes(query));
  for (const match of result.matches) {
    assert.equal(match.stamp,records.find(r=>r.pack.packId===match.packId).stamp);
  }
  // A query before opening any pack takes the separate text-only index path.
  const fresh = new RuleCardStore({root:join(root,'cards'),packages,builtin:builtinCardProvider(data)});
  assert.deepEqual(await readCardView(fresh,rule,player,search(query)),result);
});

test('a generated index rejects duplicate or stale rows before serving the wrong definition',async t=>{
  const rule = {...pf,metadata:{packageFingerprint:'fixture',resources:{cardDirectory:'assets/index.json'}}};
  const original = {kind:'rule-card-pack',version:3,ruleset:pf.id,revision:'1',packId:'builtin.pf1e.skills',
    cards:[{id:'light',name:'灯光',templateId:'text',description:'照明'}]};
  const header = compactCardPack(original);
  const index = {version:1,ruleset:pf.id,rulesetVersion:pf.version,packs:[]};
  let opened = 0;
  const builtin = builtinCardProvider({ownsCatalogue:r=>r===rule,packages:{
    readAsset:async()=>Buffer.from(JSON.stringify(index)),
  }});
  builtin.detail = async () => { opened++; return original; };
  builtin.searchRows = async () => [['other','照明']];
  const store = new RuleCardStore({root:await folder(t),builtin});
  const view = params => readCardView(store,rule,player,params);
  for (const packs of [[header,header],[{...header,cards:[...header.cards,...header.cards]}]]) {
    index.packs = packs;
    await assert.rejects(view(directory),{code:'invalid_rule_card'});
  }
  index.packs = [{...header,cards:[{...header.cards[0],name:'旧名'}]}];
  const [row] = (await view(directory)).records;
  await assert.rejects(view(detail(row,['missing'])),conflict);
  assert.equal(opened,0);
  await assert.rejects(view(detail(row,['light'])),conflict);
  await assert.rejects(view(detail(row)),conflict);
  await assert.rejects(view(search('照明')),conflict);
});

test('directory stamps do not grant access and reject changed content even with identical revisions and counts',async t=>{
  const store = new RuleCardStore({root:await folder(t)});
  const view = (params,role=gm) => readCardView(store,pf,role,params);
  const pack = {kind:'rule-card-pack',version:3,packId:'personal',revision:'1',ruleset:pf.id,
    cards:[{id:'first',name:'月光',templateId:'text',description:'主持人笔记 ＡＢＣ'}]};
  await store.install(pf,{pack},gm);
  const [privateRow] = (await view(directory)).records;
  const disabled = {id:pf.id,version:'other',actor:{}};
  await assert.rejects(store.install(disabled,{remove:pack.packId,expected:{revision:'1',visibility:'gm'}},gm),/未启用/);
  assert.deepEqual((await view(directory,player)).records,[]);
  assert.deepEqual((await view(search('abc'),player)).matches,[]);
  assert.deepEqual((await view(search('abc'))).matches[0].ids,['first']);
  await assert.rejects(view(detail(privateRow),player),conflict);
  await assert.rejects(view(directory,null),{code:'rule_card_forbidden'});
  await store.install(pf,{pack,visibility:'players',expected:expectation(privateRow)},gm);
  await assert.rejects(view(detail(privateRow)),conflict);
  const [shared] = (await view(directory,player)).records;
  assert.deepEqual((await view(detail(shared),player)).record.pack.cards,pack.cards);
  await store.install(pf,{remove:pack.packId,expected:expectation(shared)},gm);
  await assert.rejects(view(detail(shared),player),conflict);
  const replacement = {...pack,cards:[{...pack.cards[0],description:'改写后的描述'}]};
  await store.install(pf,{pack:replacement,visibility:'players'},gm);
  const [latest] = (await view(directory,player)).records;
  assert.deepEqual(shared.pack,latest.pack);
  assert.notEqual(shared.stamp,latest.stamp);
  await assert.rejects(store.install(pf,{remove:pack.packId,expected:expectation(shared)},gm),conflict);
  await assert.rejects(store.install(pf,{pack:replacement,visibility:'gm',expected:expectation(shared)},gm),conflict);
  await assert.rejects(view(detail(shared),player),conflict);
  assert.deepEqual((await view(detail(latest),player)).record.pack.cards,replacement.cards);
  assert.equal(await readCardView(store,pf,gm,search('改写'),()=>true),undefined);
  await assert.rejects(view(search('')), {code:'invalid_rule_card'});
  await assert.rejects(view(search('a'.repeat(513))), {code:'invalid_rule_card'});
});

test('the card endpoint rechecks the session after the asynchronous response is prepared',async t=>{
  let session = gm;
  const handle = createRuleCardEndpoint({root:await folder(t),getRuleset:()=>pf,authenticate:()=>session});
  const sent = [];
  await handle({method:'GET',url:'/api/compendiums/cards?view=directory'},{},async (_,status,body,authorize)=>{
    if (status === 200) {
      await new Promise(resolve=>setImmediate(resolve));
      session = player;
      authorize();
    }
    sent.push({status,body});
  });
  assert.equal(sent.length,1);
  assert.equal(sent[0].status,403);
  assert.equal(sent[0].body.error,'rule_card_forbidden');
});
