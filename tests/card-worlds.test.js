import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { selectDefinitions, splitLibraryPack } from '../src/rule-cards/format.js';
import { choiceKey, previewTransfer } from '../src/rule-cards/transfer.js';
import { withCardWorlds, cardCharacters } from './helpers/card-worlds.js';

const library = pf1eRuleset.actor.cardLibrary;
const sample = library.parse(await readFile(new URL('../文档/示例/武侠技能示例包.json',import.meta.url),'utf8'));
const hero = world => world.actors.find(a=>a.id==='hero');
const qi = actor => actor.system.runtime.customResources.find(pool=>pool.id==='res-training').current;
const items = actor => actor.system.cardLibrary?.[0]?.instances || [];
const get = (actor,cardId) => library.get(actor,items(actor).find(i=>i.cardId===cardId).id);
const plan = (actor,pack) => previewTransfer({target:'actor',actor,library,packs:[pack]});
async function install(gm,pack) {
  const world = await gm.world();
  const records = (world.ruleCardPacks || []).map(pack=>({pack,visibility:'players',source:'world'}));
  const review = previewTransfer({target:'world',library,records,packs:[pack]});
  assert.ok(review.ready,JSON.stringify(review.conflicts));
  await gm.apply(...review.changes.map(change=>({type:'world.ruleCard.install',payload:{worldId:world.id,...change}})));
}

test('PF1e: create, share, relearn and use cards in two independent saved worlds across restarts',async ()=>{
  const input = process.env.RPGMAP_CARD_FIXTURE ? library.parse(await readFile(process.env.RPGMAP_CARD_FIXTURE,'utf8')) : sample;
  assert.deepEqual(input,sample);
  await withCardWorlds(async ({a,b,activate})=>{
    const first = (await activate(a)).gm;
    await install(first,input);
    const exported = (await first.world()).ruleCardPacks[0];
    assert.deepEqual(exported,sample);
    const {gm} = await activate(b);
    const empty = await gm.world();
    assert.equal(empty.ruleCardPacks?.length || 0,0);
    const sceneId = empty.activeSceneId;
    await gm.apply(...cardCharacters(sceneId));
    await install(gm,exported);
    const player = await gm.invite('hero');
    const current = async ()=>hero(await gm.world());
    const shared = (await player.world()).ruleCardPacks[0];
    assert.deepEqual(shared,sample);
    const fresh = await current();
    assert.equal(items(fresh).length,0);

    const wanted = selectDefinitions(shared,['wind','snow']);
    const unbound = plan(fresh,wanted);
    assert.equal(unbound.ready,false);
    assert.deepEqual(unbound.operations,[]);
    assert.equal(unbound.choices[0].value,'');
    const options = new Map([[choiceKey(wanted,wanted.cards[0]),{resourceId:'res-training'}]]);
    const preview = previewTransfer({target:'actor',actor:fresh,library,packs:[wanted],options});
    assert.ok(preview.ready,JSON.stringify([preview.conflicts,preview.missing]));
    assert.equal(qi(fresh),6);
    const offer = () => player.edit('hero',preview.operations);
    const cancelled = await offer();
    assert.equal(cancelled.status,'pending',JSON.stringify(cancelled));
    assert.equal((await gm.decide(cancelled.requestId,'reject')).status,'rejected');
    assert.deepEqual(await current(),fresh);
    const request = await offer();
    assert.equal(request.status,'pending',JSON.stringify(request));
    assert.equal(items(await current()).length,0);
    assert.equal((await gm.decide(request.requestId)).status,'approved');
    const ready = await current();
    assert.deepEqual(items(ready).map(i=>i.cardId),['wind','snow']);
    assert.equal(ready.system.features.length,fresh.system.features.length+1);
    assert.equal(qi(ready),6);
    assert.equal(plan(ready,wanted).ready,false);
    const learned = get(ready,'wind');
    assert.equal(learned.card.description,sample.cards[0].description);
    assert.equal(learned.template.labels.use,'出招');
    assert.equal(learned.card.values.school,'演武堂');
    assert.equal(learned.template.icon,'sword');
    assert.equal(learned.instance.bindings.resourceId,'res-training');
    assert.equal(learned.definition.modules.active.cost.resourceId,'qi');
    const actionId = learned.instance.links.find(link=>link.collection==='actions').id;

    const payload = {sceneId,casterTokenId:'tok-hero',targetIds:['tok-dummy'],action:'resolve',actionId,resolutionId:'wind-1'};
    const blocked = await player.submit('world.operation',{operations:[{type:'scene.ability',payload}],
      baseRevision:(await player.snapshot()).revision});
    assert.equal(blocked.code,'invalid_spell_target');
    assert.equal(qi(await current()),6);
    // Acknowledging the vision source queues a separate fog commit. In this
    // fresh scene wait for that write before sending revision-bound operations.
    const vision = await player.vision('tok-hero');
    const deadline = Date.now() + 8000;
    let explored;
    do {
      explored = await gm.snapshot();
      if (explored.revision > vision.revision) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    } while (Date.now() < deadline);
    assert.ok(explored.revision > vision.revision, 'expected the vision worker to commit exploration');
    const fog = explored.state.preferences.worldV2.scenes.find(scene => scene.id === sceneId).fog;
    assert.ok(Object.keys(fog.exploredByParty).length > 0);
    await gm.apply({type:'token.access.patch',payload:{sceneId,tokenId:'tok-dummy',patch:{visibility:{mode:'public',userIds:[]}}}});
    const visible = (await player.world()).scenes.find(s=>s.id===sceneId).tokens;
    assert.ok(visible.some(t=>t.id==='tok-dummy'));
    await player.apply({type:'scene.ability',payload});
    assert.equal(qi(await current()),4);
    await gm.apply({type:'world.settings.patch',payload:{patch:{playerSheetEditMode:'direct'}}});
    const apply = async ops => {
      const response = await player.edit('hero',ops);
      assert.equal(response.status,'applied',JSON.stringify(response));
    };
    await apply(plan(await current(),selectDefinitions(shared,['swallow'])).operations);
    const change = library.change(await current(),learned.instance.id,'customize',
      {name:'我练习的剑法',values:{school:'本门'}}).operation;
    await apply([change]);
    const updated = structuredClone(shared);
    updated.revision='1.1.0';
    updated.cards[0].description+='（修订说明）';
    await install(gm,updated);
    const pending = await current();
    assert.equal(get(pending,'wind').revision,shared.revision);
    const upgrade = plan(pending,selectDefinitions(updated,['wind','snow','swallow']));
    assert.ok(upgrade.ready,JSON.stringify([upgrade.conflicts,upgrade.missing]));
    assert.ok(upgrade.rows.find(r=>r.card.id==='wind').fields.includes('description'));
    await apply(upgrade.operations);
    const saved = await current();
    assert.equal(qi(saved),4);
    assert.equal(saved.system.features.length,fresh.system.features.length+1);
    assert.equal(items(saved).length,3);
    const wind = get(saved,'wind');
    assert.equal(wind.instance.id,learned.instance.id);
    assert.equal(wind.instance.bindings.resourceId,'res-training');
    assert.ok(!JSON.stringify(library.exportActor(saved).packs).includes('res-training'));
    assert.equal(wind.card.name,'我练习的剑法');
    assert.equal(wind.card.values.school,'本门');
    assert.equal(wind.card.description,updated.cards[0].description);
    assert.equal(wind.revision,'1.1.0');
    assert.equal(JSON.stringify(library.exportActor(saved).packs).includes('本门'),false);
    assert.deepEqual(items(hero(await player.world())),items(saved));

    const restored = await (await activate()).gm.world();
    assert.equal(restored.id,b);
    assert.deepEqual(restored.ruleCardPacks,[updated]);
    assert.deepEqual(items(hero(restored)),items(saved));
    assert.deepEqual(get(hero(restored),'wind'),wind);
    assert.equal(qi(hero(restored)),4);
    const unchanged = await (await activate(a)).gm.world();
    assert.deepEqual(unchanged.ruleCardPacks,[sample]);
    assert.equal(hero(unchanged),undefined);
  },{resources:process.env.RPGMAP_CARD_RESOURCES});
});

test('multiple volumes transfer through the room, approval and restart without truncation',async()=>{
  const pack = {kind:'rule-card-pack',version:3,ruleset:'pf1e',packId:'stories',revision:'1',
    templates:[{id:'spare',name:'备用',category:'future'}], categories:[{id:'future',name:'备用目录'}],
    cards:Array.from({length:18},(_,i)=>({id:'text'+i,name:'招式'+i,templateId:'text',description:'长'.repeat(44000)}))};
  const parts = splitLibraryPack(pack);
  assert.equal(parts.length,3);
  await withCardWorlds(async({a,activate})=>{
    const {gm} = await activate(a);
    await gm.apply(...cardCharacters((await gm.world()).activeSceneId));
    const player = await gm.invite('hero');
    const shared = previewTransfer({library,packs:parts,target:'world'});
    assert.equal(shared.ready,true);
    await gm.apply({type:'world.ruleCard.install',payload:{worldId:a,...shared.changes[0]}});
    const visible = await player.world();
    assert.deepEqual(visible.ruleCardPacks,[pack]);
    const actor = hero(visible);
    const preview = previewTransfer({library,packs:parts,actor,target:'actor'});
    assert.ok(preview.ready);
    const ticket = await player.edit(actor.id,preview.operations);
    assert.equal(ticket.status,'pending');
    assert.equal((await gm.decide(ticket.requestId)).status,'approved');
    assert.equal(items(hero(await player.world())).length,18);
    const reopened = await (await activate(a)).gm.world();
    assert.deepEqual(reopened.ruleCardPacks,[pack]);
    assert.equal(items(hero(reopened)).length,18);
    assert.deepEqual(library.exportActor(hero(reopened)).packs.flatMap(p=>p.cards),pack.cards);
  },{resources:process.env.RPGMAP_CARD_RESOURCES});
});
