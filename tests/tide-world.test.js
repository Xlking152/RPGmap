import assert from 'node:assert/strict';
import test from 'node:test';
import { bundleRuleset } from '../scripts/bundle-rule-entry.mjs';
import { buildRulesetArchive } from '../deployment/local-server/ruleset-store.mjs';
import { createDefaultActor, performActorOperation, validateActorDocument } from '../src/actor/model.js';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { expectation, previewTransfer } from '../src/rule-cards/transfer.js';
import { withCardWorlds } from './helpers/card-worlds.js';
import { tideAssets } from '../examples/tide/tide-ui.js';
import tide, { tidePack, tideExpansion } from '../examples/tide/tide-ruleset.js';

const rule = prepareRuleset(tide);
const ref = { id: rule.id, version: rule.version };
const library = rule.actor.cardLibrary;
const cast = skillId => ({ type: 'skill.use', skillId });

async function archive() {
  const entry = await bundleRuleset(new URL('../examples/tide/tide-entry.js', import.meta.url));
  assert.ok(entry.moduleIds.every(path => !/[/\\]src[/\\]rulesets[/\\]/.test(path)));
  for (const pack of [tidePack, tideExpansion]) assert.ok(!entry.code.includes(pack.packId));
  const filename = 'assets/rule-cards/tide.json';
  return buildRulesetArchive({ ruleset: tide, entry: entry.code,
    files: { ...tideAssets.files, [filename]: JSON.stringify(tidePack) }, metadata: { ...tideAssets.metadata, cardPacks: [filename] } });
}

test('Tide has its own three attributes, two resources, two forms, five skill costs and a single passive', () => {
  const actor = createDefaultActor({ id: 'pilot', ruleset: rule });
  assert.deepEqual(validateActorDocument(actor, { ruleset: rule }), []);
  assert.deepEqual(actor.system.attributes, { force: 3, agility: 4, sense: 2 });
  assert.deepEqual(actor.system.resources, { water: 6, breath: 3 });
  const sheet = rule.actor.derive(actor);
  assert.equal(sheet.skills.length, 5);
  assert.equal(sheet.passives.length, 1);
  assert.equal(sheet.initiative.bonus, 5);
  const apply = operation => performActorOperation(actor, operation, { ruleset: rule });
  assert.ok(apply({ type: 'variant.set', variantId: 'deep' }).changed);
  assert.equal(rule.actor.derive(actor).initiative.bonus, 7);
  assert.equal(rule.actor.derive(actor, { effects: [{ definitionId: 'tailwind' }] }).initiative.bonus, 8);
  for (const skillId of ['surge', 'veil', 'break', 'dive', 'echo']) assert.ok(apply(cast(skillId)).changed);
  assert.deepEqual(actor.system.resources, { water: 0, breath: 0 });
  const before = structuredClone(actor);
  assert.equal(apply(cast('surge')).blocked, 'insufficient_resource');
  assert.equal(apply(cast('unknown')).blocked, 'unknown_skill');
  assert.equal(apply({ type: 'variant.set', variantId: 'unknown' }).blocked, 'invalid_form');
  assert.deepEqual(actor, before);
});

test('A standalone Tide package survives world switches and server restarts with scoped permissions and optional content', async () => {
  const bytes = await archive();
  await withCardWorlds(async ({ a, activate }) => {
    const setup = await activate(a);
    const api = async ({ origin, gm }, route, body) => {
      const response = await fetch(origin + '/api/' + route, {
        headers: { Origin: origin, Authorization: 'Bearer ' + gm.token }, signal: AbortSignal.timeout(15000),
        ...(body && { method: 'POST', body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
      });
      const data = await response.json();
      assert.ok(response.ok, route + ' ' + JSON.stringify(data).slice(0, 300));
      return data;
    };
    const initial = await setup.gm.world();
    const mapPackage = initial.scenes[0].mapPackage;
    const installed = await api(setup, 'manage/rulesets', bytes);
    assert.equal(installed.builtIn, false);
    const created = await api(setup, 'manage/worlds', { name: '潮汐', ruleset: ref, mapPackage });
    const room = await activate(created.id);
    const { gm } = room;
    const world = await gm.world();
    assert.deepEqual(world.ruleset, ref);
    const catalogue = await api(room, 'compendiums/cards');
    assert.deepEqual(catalogue.records.map(row => row.source), ['ruleset']);
    assert.deepEqual(catalogue.records[0].pack, tidePack);
    const pilot = createDefaultActor({ id: 'pilot', ruleset: rule });
    const other = createDefaultActor({ id: 'other', ruleset: rule });
    const runtime = (operation, actorId = pilot.id) => ({
      type: 'actor.runtime.perform', payload: { sceneId: world.activeSceneId, actorId, operation },
    });
    const submit = async (user, ...operations) => user.submit('world.operation', {
      baseRevision: (await user.snapshot()).revision, operations,
    });
    await gm.apply(...[pilot, other].map(actor => ({ type: 'actor.upsert', payload: { actor } })));
    const player = await gm.invite(pilot.id);
    const deduct = { type: 'resource.step', resourceId: 'breath', amount: -1 };
    assert.equal((await submit(player, runtime(deduct, other.id))).code, 'actor_not_owned');
    assert.equal((await submit(player, runtime(cast('surge')))).code, 'actor_runtime_operation_forbidden');
    await player.apply(runtime(deduct));
    await gm.apply(runtime({ type: 'variant.set', variantId: 'deep' }), runtime(cast('surge')),
      runtime(library.preview(pilot, catalogue.records[0].pack).operation));
    const sailor = async user => (await user.world()).actors.find(actor => actor.id === pilot.id);
    const learned = await sailor(gm);
    assert.deepEqual(learned.system.resources, { water: 4, breath: 2 });
    assert.equal(learned.system.form, 'deep');
    assert.deepEqual((await sailor(player)).system, learned.system);
    assert.deepEqual(library.exportActor(learned).packs, [tidePack]);
    assert.equal(rule.actor.derive(learned).initiative.bonus, 7);
    const rejected = await submit(gm, runtime(cast('break')), runtime(cast('break')));
    assert.equal(rejected.code, 'insufficient_resource');
    assert.deepEqual((await sailor(gm)).system, learned.system);

    await gm.apply({ type: 'world.ruleCard.install', payload: { worldId: world.id, pack: tideExpansion } });
    const optional = (await player.world()).ruleCardPacks[0];
    assert.deepEqual(optional, tideExpansion);
    await gm.apply(runtime(library.preview(learned, optional).operation));
    const saved = await sailor(gm);
    assert.deepEqual(library.exportActor(saved).packs, [tidePack, tideExpansion]);
    // The optional independent pack uses a resource of this exact rule,
    // and the attached manual. Its learned snapshot survives withdrawal.
    const extension = {
      kind:'rule-card-extension',version:1,ruleset:rule.id,rulesetVersion:rule.version,
      packId:'harbour',revision:'1',title:'港口笔记',resources:['wave'],
      dependencies:[{packId:tidePack.packId,revision:tidePack.revision}],
      categories:[{id:'route',name:'航线',skills:[{id:'inlet',name:'水道',icon:'wave',description:'落潮后走东侧。'}]}],
    };
    const edit = async (pack,expected)=>api(room,'compendiums/cards',{pack,visibility:'players',expected});
    const published = async ()=> (await api(room,'compendiums/cards')).records.find(row=>row.source==='compendium');
    assert.equal((await edit(extension)).imported,1);
    const installedPack = await published();
    const learn = previewTransfer({ruleset:{...rule,metadata:tideAssets.metadata},library,target:'actor',
      actor:saved,records:[...catalogue.records,installedPack],packs:[installedPack.pack]});
    assert.equal(learn.ready,true);
    await gm.apply(...learn.operations.map(op=>runtime(op)));
    const original = await sailor(gm);
    const instance = original.system.cardLibrary.at(-1).instances[0];
    await gm.apply(runtime(library.change(original,instance.id,'customize',{name:'我的航线'}).operation));
    const personalized = await sailor(gm);
    const newer = {...extension,revision:'2',title:'新版港口笔记'};
    assert.equal((await edit(newer,expectation(installedPack))).changed,true);
    assert.deepEqual((await sailor(gm)).system,personalized.system);
    const withdraw = async ()=>api(room,'compendiums/cards',{remove:extension.packId,expected:expectation(await published())});
    await withdraw();
    await edit(newer);
    await withdraw();
    const preserved = await sailor(player);
    assert.deepEqual(preserved.system,personalized.system);
    assert.deepEqual(preserved.system.resources,{water:4,breath:2});
    assert.equal(preserved.system.form,'deep');
    assert.equal(library.get(preserved,instance.id).card.name,'我的航线');
    assert.equal(library.get(preserved,instance.id).revision,'1');
    assert.deepEqual(preserved.system.cardLibrary.at(-1).pack.compatibility.resources,['wave']);
    const back = await activate(a);
    assert.deepEqual((await back.gm.world()).ruleset, initial.ruleset);
    assert.deepEqual((await back.gm.world()).actors, initial.actors);
    const restored = await activate(created.id);
    const resumed = await restored.gm.world();
    assert.deepEqual(resumed.ruleset, ref);
    assert.deepEqual(resumed.ruleCardPacks, [tideExpansion]);
    assert.deepEqual((await api(restored, 'compendiums/cards')).records, catalogue.records);
    assert.deepEqual((await sailor(restored.gm)).system, preserved.system);
    const icon = await fetch(restored.origin + installed.assetBase + tideAssets.metadata.resources.wave);
    assert.equal(icon.status,200);
    assert.equal(await icon.text(),tideAssets.files['assets/wave.svg']);
    assert.deepEqual(resumed.actors.find(actor => actor.id === other.id).system, other.system);
    await restored.gm.apply(runtime(cast('echo')));
    assert.deepEqual((await sailor(restored.gm)).system.resources, { water: 4, breath: 0 });
  }, { resources: process.env.RPGMAP_CARD_RESOURCES });
});
