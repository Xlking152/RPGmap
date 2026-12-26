import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RuleCardStore } from '../deployment/local-server/rule-card-store.mjs';
import { assertWorldV2 } from '../deployment/local-server/world-v2.mjs';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { createDefaultActor, normalizeActorDocument } from '../src/actor/model.js';
import { applyActorEditPatchToState, summarizeActorEditPatch } from '../src/actor/edit-patch.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations, createWorldOperationPatch, applyWorldOperationPatch } from '../src/world/operations.js';
import { createDocumentChanges, applyDocumentChanges } from '../src/documents/changes.js';
import { documentWritesToWorldOperations, worldOperationsToDocumentWrites } from '../src/documents/protocol.js';
import { projectStateForAudience } from '../src/vision/audience.js';
import { choiceKey, previewTransfer, expectation } from '../src/rule-cards/transfer.js';
import { catalogue } from '../src/rule-cards/catalogue.js';
import { selectDefinitions, splitLibraryPack } from '../src/rule-cards/format.js';

const library = ruleset.actor.cardLibrary;
const sample = library.parse(await readFile(new URL('../文档/示例/武侠技能示例包.json',import.meta.url),'utf8'));
const note = {...selectDefinitions(sample,['swallow']),packId:'practice'};
const gm = {role:'gm'}, player = {role:'player',userId:'viewer',user:{ownership:{}}};
const mapPackage = {id:'test',version:'1',width:100,height:100,metersPerUnit:1};
const fresh = () => {
  const actor = createDefaultActor({id:'actor',name:'练习者',type:'pc',ruleset});
  actor.system.runtime.customResources.push({id:'qi',name:'气',current:3,max:6});
  return actor;
};
const world = state => state.preferences.worldV2;
function fixture(worldId = 'first',actor = fresh()) {
  const state = {preferences:{entitySystem:{actors:[actor],tokens:[],statusDefinitions:[]}}};
  const value = createWorldV2FromRuntimeState(state,{worldId,mapPackage,ruleset});
  return projectWorldV2ToRuntimeState(state,value,{mapPackage,ruleset});
}
const install = (pack,expected) => ({type:'world.ruleCard.install',payload:{worldId:'first',pack,...(expected && {expected})}});
const commit = (state,ops,source = gm) => applyWorldOperations(state,ops,{ruleset,source}).state;
const plan = (actor,packs = [sample],options) => previewTransfer({target:'actor',actor,packs,library,options});
const edit = (state,operations) => applyActorEditPatchToState(state,{actorId:'actor',patch:{operations}},{ruleset});
const revision = () => {
  const pack = structuredClone(sample);
  pack.revision = '2.0';
  pack.templates[0].fields[0].default = '新门派';
  pack.cards[0].description = '新版破风斩';
  pack.cards[0].modules.active.cost.amount = 3;
  return pack;
};

test('world sharing is a GM-only addressed transaction, survives changes, patch replay and player projection, never grants cards',() => {
  const first = fixture(), other = fixture('second');
  const writes = worldOperationsToDocumentWrites([install(sample)],{worldId:'first'});
  const operations = documentWritesToWorldOperations(writes);
  assert.throws(()=>commit(first,operations,player),{code:'permission_denied'});
  assert.throws(()=>commit(other,operations),/世界/);
  const after = commit(first,operations);
  const expected = [sample];
  assert.deepEqual(world(after).ruleCardPacks,expected);
  assert.deepEqual(world(after).actors,world(first).actors);
  assert.equal(world(other).ruleCardPacks,undefined);
  assertWorldV2(world(after));
  const changes = createDocumentChanges(first,after);
  assert.equal(changes.length,1);
  assert.deepEqual(world(applyDocumentChanges(first,changes)).ruleCardPacks,expected);
  assert.deepEqual(world(applyWorldOperationPatch(first,createWorldOperationPatch(first,after))).ruleCardPacks,expected);
  assert.deepEqual(world(projectStateForAudience(after,player)).ruleCardPacks,expected);
  const remove = { type:'world.ruleCard.remove', payload:{worldId:'first',packId:sample.packId,revision:sample.revision} };
  assert.throws(()=>commit(after,[remove],player),/GM/);
  assert.deepEqual(world(commit(after,[remove],{role:'offline'})).ruleCardPacks,[]);
  assert.throws(()=>commit(after,[install(revision())]),/版本/);
  const upgrade = install(revision(),{revision:sample.revision,visibility:'players'});
  const upgraded = commit(after,[upgrade]);
  assert.throws(()=>commit(upgraded,[remove]),/版本/);
  assert.throws(()=>commit(upgraded,[upgrade]),/预览后/);
  assert.deepEqual(world(upgraded).ruleCardPacks,[revision()]);
});

test('a malformed second package rolls back earlier pending operations in either target',async t => {
  const root = await mkdtemp(join(tmpdir(),'cards-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store = new RuleCardStore({root});
  const bad = {...note,cards:[{...note.cards[0],script:'unsafe'}]};
  const state = fixture();
  assert.throws(()=>commit(state,[install(sample),install(bad)]),/script/);
  assert.equal(world(state).ruleCardPacks,undefined);
  const actor = fresh();
  const before = structuredClone(actor);
  const blocked = plan(actor,[sample,bad]);
  assert.equal(blocked.ready,false);
  assert.deepEqual(blocked.operations,[]);
  assert.deepEqual(actor,before);
  await assert.rejects(store.install(ruleset,{changes:[{pack:sample},{pack:bad}]},gm),/script/);
  assert.equal((await store.list(ruleset,gm)).records.length,0);
  const ok = previewTransfer({target:'compendium',library,packs:[sample,note]});
  assert.ok(ok.ready);
  await store.install(ruleset,{changes:ok.changes},gm);
  const records = (await store.list(ruleset,gm)).records;
  assert.equal(records.length,2);
  assert.equal((await store.list(ruleset,player)).records.length,0);
  const updated = previewTransfer({target:'compendium',library,packs:[revision()],records,visibility:'players'});
  assert.equal(updated.rows.filter(r=>r.disposition==='update').length,5);
  assert.ok(updated.ready);
  const stale = updated.changes[0];
  const restarted = new RuleCardStore({root});
  await restarted.install(ruleset,stale,gm);
  await assert.rejects(store.install(ruleset,stale,gm),/预览后/);
  const visible = (await store.list(ruleset,player)).records;
  assert.deepEqual(visible.map(r=>r.pack),[revision()]);
  await assert.rejects(store.install(ruleset,{...stale,expected:expectation(visible[0]),pack:{...revision(),title:'同版改名'}},gm),/版本/);
  const remove = {remove:sample.packId,expected:expectation(visible[0])};
  await assert.rejects(store.install(ruleset,remove,player),/GM/);
  await store.install(ruleset,remove,gm);
  assert.deepEqual((await restarted.list(ruleset,gm)).records.map(r=>r.pack),[note]);
});

test('role preview and replay are atomic across packs, exclude duplicates and never accept spoofed approval summaries',() => {
  const actor = fresh(), before = structuredClone(actor);
  const a = plan(actor,[sample,note]);
  assert.ok(a.ready,JSON.stringify(a.conflicts));
  assert.equal(a.operations.length,2);
  assert.deepEqual(actor,before);
  const state = fixture('first',actor);
  const {state:after,cardLines} = edit(state,a.operations);
  assert.equal(cardLines.length,7);
  const saved = world(after).actors[0];
  assert.equal(saved.system.runtime.customResources[0].current,3);
  assert.equal(saved.system.cardLibrary.length,2);
  assert.equal(saved.system.features.length,3);
  assert.equal(plan(saved,[sample,note]).ready,false);
  const subset = selectDefinitions(sample,['snow','swallow']);
  const first = edit(state,plan(actor,[subset]).operations).state;
  const rest = plan(world(first).actors[0]);
  assert.equal(rest.operations[0].pack.cards.length,4);
  assert.equal(rest.rows.filter(r=>r.disposition==='skip').length,2);
  const damaged = structuredClone(a.operations);
  damaged[1].instances[0].cardId = 'bogus';
  assert.throws(()=>edit(state,damaged));
  assert.equal(world(state).actors[0].system.cardLibrary,undefined);
  assert.ok(!summarizeActorEditPatch({operations:a.operations},['隐藏改动'],ruleset).join('').includes('隐藏'));
});

test('version updates preserve ids, overrides, bindings, disabled flags and remaining resources, including approval replay',() => {
  const actor = fresh();
  const first = plan(actor);
  assert.ok(library.apply(actor,first.operations[0]).changed);
  const [wind,sword] = actor.system.cardLibrary[0].instances.map(i=>i.id);
  assert.ok(library.apply(actor,library.change(actor,wind,'customize',{name:'私人',description:'原描述',values:{school:'分堂'}}).operation).changed);
  assert.ok(library.apply(actor,library.change(actor,sword,'disable').operation).changed);
  actor.system.runtime.customResources[0].current = 1;
  const before = structuredClone(actor);
  const update = plan(actor,[revision()]);
  assert.ok(update.ready,JSON.stringify([update.conflicts,update.missing]));
  assert.deepEqual(actor,before);
  const [op] = update.operations;
  assert.equal(op.type,'ruleCard.update');
  const {state:after} = edit(fixture('first',actor),[op]);
  const saved = normalizeActorDocument(JSON.parse(JSON.stringify(world(after).actors[0])),{ruleset});
  const view = library.get(saved,wind);
  assert.equal(view.definition.description,'新版破风斩');
  assert.deepEqual(view.instance.overrides,{name:'私人',description:'原描述',values:{school:'分堂'}});
  assert.deepEqual(view.instance.bindings,library.get(actor,wind).instance.bindings);
  assert.equal(library.get(saved,sword).instance.enabled,false);
  assert.equal(saved.system.runtime.customResources[0].current,1);
  assert.equal(saved.system.actions[0].cost.amount,3);
  assert.equal(saved.system.features.length,3);
  const bad = selectDefinitions(revision(),['swallow']);
  assert.match(plan(actor,[bad]).missing.join(''),/破风斩/);
  assert.ok(library.apply(actor,library.change(actor,sword,'enable').operation).changed);
  const changed = structuredClone(actor);
  assert.equal(library.apply(actor,op).blocked,'document_field_conflict');
  assert.deepEqual(actor,changed);
});

test('targets expose binding choices and unbound resource conflicts before enabling confirmation',() => {
  const actor = fresh();
  actor.system.runtime.customResources = [];
  assert.match(plan(actor,[note,sample]).missing.join(''),/资源/);
  const next = {...note,cards:[{id:'focus',name:'专攻',templateId:'passive',modules:{passive:{ref:'chm-feat-武器专攻'}}}]};
  actor.system.inventory.push({id:'bow',category:'weapon',name:'长弓'});
  const first = plan(actor,[next]);
  assert.equal(first.ready,false);
  const [choice] = first.choices;
  assert.equal(choice.field,'weaponActionId');
  const saved = plan(actor,[next],new Map([[choiceKey(next,next.cards[0]),{weaponActionId:'weapon:bow'}]]));
  assert.ok(saved.ready);
  const op = saved.operations[0];
  assert.equal(op.instances[0].bindings.weaponActionId,'weapon:bow');
  actor.system.inventory = [];
  assert.ok(!library.apply(actor,op).changed);
});


test('split selections from two compatible sources reuse a single template tree, conflicting identities are never hidden',async () => {
  const records = ['world','compendium'].map(source=>({source,visibility:'players',pack:sample}));
  const index = catalogue(records,library);
  const picks = index.rows.filter(r=>r.card.id==='swallow' || r.source==='world' && r.card.id==='wind' ||
    r.source==='compendium' && r.card.id==='snow');
  const files = index.select(picks.map(r=>r.key));
  assert.equal(files.length,1);
  assert.deepEqual(new Set(files[0].cards.map(c=>c.id)),new Set(['swallow','wind','snow']));
  assert.equal(files[0].templates.length,2);
  assert.equal(plan(fresh(),files).operations.length,1);
  const bad = catalogue([records[0],{...records[1],pack:revision()}],library);
  assert.throws(()=>bad.select(bad.rows.map(r=>r.key)),/版本|变化/);
  const hide = previewTransfer({library,records,target:'compendium',packs:[sample]});
  assert.equal(hide.sources[0].fromVisibility,'players');
  assert.deepEqual(hide.changes[0].expected,{visibility:'players',revision:sample.revision,counts:[6,3,3]});
});

test('a legacy skill edit can train a linked check but cannot remove or replace the check, even on approval', () => {
  for (const borrowed of [false, true]) {
    const actor = fresh();
    if (borrowed) actor.system.skills.push({id:'personal',name:'潜行',ability:'dex',classSkill:true,ranks:2,misc:0});
    const file = selectDefinitions(sample,['snow']);
    const {operations:[op]} = plan(actor,[file]);
    assert.ok(library.apply(actor,op).changed);
    const [skill] = actor.system.skills;
    const id = actor.system.cardLibrary[0].instances[0].id;
    const perform = operation => ruleset.actor.applyRuntimeOperation(actor,operation,{ruleset});
    assert.ok(perform({type:'skill.upsert',skill:{...skill,ranks:4,misc:1}}).changed);
    const trained = structuredClone(actor);
    for (const command of [{type:'skill.delete',skillId:skill.id},{type:'skill.upsert',skill:{...skill,name:'察觉'}}]) {
      assert.equal(perform(command).blocked,'card_edit_required');
    }
    const submit = skills => applyActorEditPatchToState(fixture('first',actor),{actorId:'actor',patch:{skills}},{ruleset});
    assert.throws(()=>submit([]),{code:'card_edit_required'});
    assert.throws(()=>submit([{...skill,name:'察觉'}]),{code:'card_edit_required'});
    assert.doesNotThrow(()=>submit([{...skill,ranks:6}]));
    assert.deepEqual(actor,trained);
    assert.ok(library.apply(actor,library.change(actor,id,'remove').operation).changed);
    assert.equal(actor.system.skills[0].ranks,4);
    assert.ok(perform({type:'skill.delete',skillId:skill.id}).changed);
  }
});

test('a later resource with the declared id cannot duplicate a mapped card or take over payment',()=>{
  const actor = fresh();
  actor.system.runtime.customResources[0].id = 'local';
  const file = selectDefinitions(sample,['wind']);
  const options = new Map([[choiceKey(file,file.cards[0]),{resourceId:'local'}]]);
  const first = plan(actor,[file],options);
  assert.ok(library.apply(actor,first.operations[0]).changed);
  const id = actor.system.cardLibrary[0].instances[0].id;
  actor.system.runtime.customResources.push({id:'qi',name:'另一资源',max:5,current:5});
  for (const entry of [plan(actor,[file]),plan(actor,[file],options)]) {
    assert.equal(entry.ready,false);
    assert.equal(entry.rows[0].disposition,'skip');
  }
  assert.equal(library.preview(actor,file).changed,0);
  assert.equal(library.preview(actor,file,{selections:[{bindings:{resourceId:'local'}}]}).skipped,1);
  assert.ok(library.apply(actor,library.change(actor,id,'disable').operation).changed);
  assert.equal(library.preview(actor,file).changed,0);
  assert.ok(library.apply(actor,library.change(actor,id,'enable').operation).changed);
  assert.equal(actor.system.actions.length,1);
  assert.equal(actor.system.actions[0].cost.resourceId,'local');
  assert.equal(actor.system.runtime.customResources[0].current,3);
});

test('disjoint imports of the same edition extend both libraries, preserving previous cards and visibility',async t=>{
  const root = await mkdtemp(join(tmpdir(),'card-parts-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const first = selectDefinitions(sample,['snow','swallow']);
  const second = selectDefinitions(sample,['swallow','focus']);
  const third = selectDefinitions(sample,['iron']);
  for (const target of ['world','compendium']) {
    const isWorld = target === 'world';
    let state = fixture();
    const saved = () => new RuleCardStore({root});
    const read = async () => isWorld ?
      (world(state).ruleCardPacks || []).map(pack=>({source:'world',visibility:'players',pack})) :
      (await saved().list(ruleset,gm)).records;
    const inspect = async (pack,visibility=isWorld ? 'players' : 'gm') =>
      previewTransfer({library,target,packs:[pack],records:await read(),visibility});
    const apply = async change => {
      if (isWorld) state=commit(state,[install(change.pack,change.expected)]);
      else return saved().install(ruleset,change,gm);
    };
    await apply((await inspect(first)).changes[0]);
    const a = await inspect(second), stale = await inspect(third);
    assert.equal(a.ready,true,JSON.stringify(a.conflicts));
    assert.deepEqual(a.rows.map(r=>r.disposition).sort(),['add','skip']);
    assert.equal(a.sources[0].retained,1);
    await apply(a.changes[0]);
    await assert.rejects(apply(stale.changes[0]),/预览后|变化/);
    const after = (await read())[0].pack;
    assert.equal(after.cards.length,3);
    assert.equal(after.templates.length,3);
    assert.deepEqual(after.cards.slice(0,2),first.cards);
    assert.ok(library.parse(after));
    const retry = await inspect(second);
    assert.ok(!retry.ready);
    assert.equal(retry.rows.filter(r=>r.disposition==='skip').length,2);
    assert.equal(retry.rows.some(r=>r.disposition==='remove'),false);
    const bad = structuredClone(second);
    bad.cards[0].description = '同版本改写';
    assert.ok((await inspect(bad)).conflicts.length);
    if (!isWorld) {
      const publish = await inspect(third,'players');
      assert.equal(publish.ready,false);
      assert.match(publish.conflicts.join(''),/可见范围/);
      await assert.rejects(apply({pack:third,visibility:'players',expected:expectation((await read())[0])}),/可见范围/);
      assert.deepEqual((await saved().list(ruleset,player)).records,[]);
    }
    assert.deepEqual((await read())[0].pack,after);
  }
});

test('saved v3 cards reject broken templates, duplicate instances and forged ownership before reopening the sheet',()=>{
  const actor = fresh();
  assert.ok(library.apply(actor,plan(actor).operations[0]).changed);
  const valid = world(commit(fixture('first',actor),[install(sample)]));
  assert.doesNotThrow(()=>assertWorldV2(valid));
  for (const invalidate of [
    (g,w)=>{ w.ruleCardPacks[0].cards[0].templateId='not-found'; },
    g=>{ g.pack.cards.push(g.pack.cards[0]); },
    g=>{ g.pack.ruleset='other'; },
    g=>{ g.instances[0].links[0].collection='runtime'; },
    g=>{ g.instances[0].links[0].original.id='wrong'; },
    g=>{ g.instances[0].enabled=false; },
    g=>{ g.instances[0].cardId='missing'; },
    g=>{ g.instances[0].overrides={modules:{}}; },
    g=>{ g.instances[0].id=g.instances[1].id; },
    g=>{ g.instances[0].generation=0; },
    g=>{ g.instances=null; },
  ]) {
    const broken = structuredClone(valid);
    invalidate(broken.actors[0].system.cardLibrary[0],broken);
    assert.throws(()=>assertWorldV2(broken),{code:'invalid_rule_card'});
  }
  const legacy = structuredClone(valid);
  delete legacy.actors[0].system.cardLibrary;
  delete legacy.ruleCardPacks;
  assert.doesNotThrow(()=>assertWorldV2(legacy));
});

test('multipart exports preserve unused metadata and reunite after sequential or batch transfer to all three targets', async t=>{
  const root = await mkdtemp(join(tmpdir(),'card-volumes-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const book = {...sample,packId:'journey',categories:[{id:'future',name:'待编'}],
    templates:[{id:'future',name:'备用',extends:'text',category:'future'}],
    cards:Array.from({length:18},(_,i)=>({id:'story'+i,name:'长篇'+i,templateId:'text',description:'书'.repeat(44000)}))};
  assert.throws(()=>library.parse(book),/超过/);
  assert.throws(()=>library.parse(JSON.stringify(book)),/超过/);
  const parts = splitLibraryPack(book).map(p=>library.parse(JSON.stringify(p)));
  assert.equal(parts.length,3);
  assert.deepEqual(parts[0].templates,book.templates);
  assert.deepEqual(parts[0].categories,book.categories);
  let state = fixture();
  const read = async()=> (await new RuleCardStore({root}).list(ruleset,gm)).records;
  for (const part of parts) {
    const {changes,ready} = previewTransfer({library,target:'compendium',packs:[part],records:await read()});
    assert.ok(ready);
    await new RuleCardStore({root}).install(ruleset,{changes},gm);
  }
  const records = await read();
  assert.deepEqual(records[0].pack,book);
  const screen = catalogue(records,library);
  const selected = screen.select(screen.rows.map(r=>r.key));
  const shared = previewTransfer({library,target:'world',packs:selected});
  assert.ok(shared.ready,shared.conflicts.join());
  assert.equal(shared.changes.length,1);
  state = commit(state,[install(shared.changes[0].pack)]);
  assertWorldV2(world(state));
  assert.deepEqual(world(state).ruleCardPacks[0],book);
  const actor = fresh(), preview = plan(actor,selected);
  assert.ok(preview.ready,preview.conflicts.join());
  for(const op of preview.operations) assert.ok(library.apply(actor,op).changed);
  assert.equal(actor.system.cardLibrary[0].instances.length,18);
  assert.deepEqual(library.exportActor(actor).packs.flatMap(p=>p.cards),book.cards);
  const conflict = [...parts,{...parts[0],revision:'other'}];
  assert.equal(plan(actor,conflict).ready,false);
  assert.equal(previewTransfer({library,target:'world',packs:conflict}).changes.length,0);
});
