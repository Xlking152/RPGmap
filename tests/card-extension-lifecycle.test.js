import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { expectation, previewTransfer } from '../src/rule-cards/transfer.js';
import { RuleCardStore } from '../deployment/local-server/rule-card-store.mjs';
import { withCardWorlds, cardCharacters } from './helpers/card-worlds.js';

const sample = async name => JSON.parse(await readFile(new URL('../文档/示例/演武' + name + '扩展.json',import.meta.url),'utf8'));
const [base,advanced] = await Promise.all(['基础','进阶'].map(sample));
const library = ruleset.actor.cardLibrary;
const gm = {role:'gm'}, player = {role:'player'};
const visible = pack => ({pack,visibility:'players'});
const record = pack => ({source:'compendium',...visible(library.parse(pack))});
const remove = pack => ({remove:pack.packId,expected:expectation(record(pack))});
const conflict = {code:'document_field_conflict'};
const preview = (packs,records=[],target='compendium',actor) =>
  previewTransfer({ruleset,library,packs,records,target,actor,visibility:'players'});

test('content-only examples install together, deduplicate volumes, reject divergent changes and withdraw atomically',async t=>{
  const root = await mkdtemp(join(tmpdir(),'card-index-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5}));
  const store = new RuleCardStore({root});
  const edit = (...changes)=>store.install(ruleset,{changes},gm);
  const list = async ()=> (await store.list(ruleset,player)).records;
  const blocked = preview([advanced]);
  assert.match(blocked.missing[0],/example.training@1/);
  assert.deepEqual(blocked.changes,[]);
  assert.match(preview([{...base,resources:['not-installed']}]).missing[0],/not-installed/);
  await assert.rejects(edit(visible(advanced)),conflict);
  await assert.rejects(edit(visible({...base,resources:['not-installed']})),conflict);
  const cycle = {...base,dependencies:[{packId:advanced.packId,revision:'1'}]};
  await assert.rejects(edit(visible(advanced),visible(cycle)),/循环/);
  await assert.rejects(edit(visible(advanced),{pack:base}),/仅 GM/);
  assert.deepEqual(await list(),[]);
  const first = preview([advanced,base,base]);
  assert.equal(first.ready,true);
  assert.equal(first.rows.length,3);
  assert.equal((await edit(...first.changes)).imported,3);
  const prior = await list();
  assert.deepEqual(prior,[record(advanced),record(base)]);
  assert.equal(preview([base,advanced],prior).ready,false);
  const read = ()=>readFile(join(store.directory(ruleset),'index.json'));
  const old = await read();
  for (const change of [remove(base),{pack:base,expected:expectation(record(base))},
    visible({...base,title:'同号改写'}),{...visible({...base,revision:'2'}),expected:expectation(record(base))}]) {
    await assert.rejects(edit(change),conflict);
    assert.deepEqual(await read(),old);
  }
  const second = {...base,revision:'2'};
  const revision = {...advanced,revision:'2',dependencies:[{packId:base.packId,revision:'2'}]};
  assert.equal(preview([second],prior).ready,false);
  const next = preview([revision,second],prior);
  assert.equal(next.ready,true);
  assert.equal((await edit(...next.changes)).changed,true);
  await assert.rejects(edit(remove(base)),conflict);
  assert.equal((await edit(remove(second),remove(revision))).removed,3);
  assert.deepEqual(await list(),[]);
  assert.equal((await edit(visible(base),visible(advanced))).imported,3);
  const restarted = new RuleCardStore({root});
  assert.deepEqual((await restarted.list(ruleset,player)).records,[record(base),record(advanced)]);
  assert.deepEqual((await restarted.rulesetReferences(ruleset)).map(ref=>ref.name),
    ['合集扩展 example.training@1','合集扩展 example.training.advanced@1']);
  assert.deepEqual(await restarted.rulesetReferences({...ruleset,version:'2.0.0'}),[]);
});

test('a broken personal file cannot provide a dependency or stop independent imports',async t=>{
  const root = await mkdtemp(join(tmpdir(),'damaged-extension-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5}));
  const store = new RuleCardStore({root});
  await store.install(ruleset,visible(base),gm);
  const file = join(store.directory(ruleset),'index.json');
  const index = JSON.parse(await readFile(file,'utf8'));
  index.files[0].pack.cards[0].templateId = 'missing';
  await writeFile(file,JSON.stringify(index));
  assert.deepEqual((await store.list(ruleset,player)).records,[]);
  assert.equal((await store.list(ruleset,gm)).warnings.length,1);
  await assert.rejects(store.install(ruleset,visible(advanced),gm),/缺少依赖/);
  await store.install(ruleset,visible({...base,packId:'custom'}),gm);
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')).files[0],index.files[0]);
  assert.deepEqual((await store.list(ruleset,player)).records.map(row=>row.pack.packId),['custom']);
  const wrong = {...library.parse(base),compatibility:{rulesetVersion:'2.0.0'}};
  await assert.rejects(store.validateWorld(ruleset,{ruleCardPacks:[wrong]}),/要求规则/);
  await assert.rejects(store.validateWorld(ruleset,{actors:[{system:{cardLibrary:[{pack:wrong}]}}]}),/要求规则/);
});

test('a pending character edit is rechecked at approval and a learned card protects only its actual dependencies',async ()=>{
  await withCardWorlds(async ({a,b,activate})=>{
    const room = await activate(a);
    const host = room.gm;
    const world = await host.world();
    await host.apply(...cardCharacters(world.activeSceneId));
    const user = await host.invite('hero');
    const hero = async (peer=host)=>(await peer.world()).actors.find(actor=>actor.id==='hero');
    const fresh = await hero();
    const post = async (body,status=200)=>{
      const response = await fetch(room.origin + '/api/compendiums/cards',{
        method:'POST',headers:{Origin:room.origin,Authorization:'Bearer ' + host.token},body:JSON.stringify(body),
      });
      const data = await response.json();
      assert.equal(response.status,status,JSON.stringify(data));
      return data;
    };
    const share = pack=>({type:'world.ruleCard.install',payload:{worldId:a,pack:library.parse(pack)}});
    const withdraw = pack=>({type:'world.ruleCard.remove',payload:{worldId:a,packId:pack.packId,revision:pack.revision}});
    const submit = async (...operations)=>host.submit('world.operation',{operations,baseRevision:(await host.snapshot()).revision});
    assert.equal((await submit(share(advanced))).code,conflict.code);
    assert.equal((await submit(share({...base,resources:['missing']}))).code,conflict.code);
    assert.equal((await host.world()).ruleCardPacks?.length || 0,0);
    await host.apply(share(advanced),share(base));
    assert.equal((await submit(withdraw(base))).code,conflict.code);
    await host.apply(withdraw(base),withdraw(advanced));
    assert.equal(preview([advanced,base],[],'actor',fresh).ready,false);
    await post(visible(base));
    const plan = preview([advanced],[record(base)],'actor',fresh);
    assert.equal(plan.ready,true);
    const pending = await user.edit('hero',plan.operations);
    assert.equal(pending.status,'pending',JSON.stringify(pending));
    await post(remove(base));
    const attempt = await host.decide(pending.requestId);
    assert.equal(attempt.code,conflict.code,JSON.stringify(attempt));
    assert.deepEqual(await hero(),fresh);
    await post(visible(base));
    assert.equal((await host.decide(pending.requestId)).status,'approved');
    const learned = await hero();
    assert.deepEqual(learned.system.cardLibrary[0].pack,library.parse(advanced));
    const refusal = await post(remove(base),409);
    assert.match(refusal.message,/习武者/);
    assert.match(refusal.message,/example.training@1/);
    await post(visible(advanced));
    await post(remove(advanced));
    await post(visible(advanced));
    assert.deepEqual((await hero(user)).system,learned.system);
    const other = await activate(b);
    assert.equal((await other.gm.world()).ruleCardPacks?.length || 0,0);
    const restored = await activate(a);
    assert.deepEqual((await hero(restored.gm)).system,learned.system);
  },{resources:process.env.RPGMAP_CARD_RESOURCES});
});
