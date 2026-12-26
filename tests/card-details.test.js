import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { registerPf1eActions } from '../src/rulesets/pf1e/action-index.js';
import { registerPf1eSpells } from '../src/rulesets/pf1e/spell-index.js';
import { createDefaultActor } from '../src/actor/model.js';
import { cardView, renderCardFace } from '../src/ui/cards/detail.js';
import { renderActorActionsTab } from '../src/actions/ui/sheet-panel.js';
import { detailSlot } from '../src/ui/cards/controls.js';
import { archiveAsText } from '../src/rule-cards/format.js';
import { stringifyCardFile } from '../src/rule-cards/data.js';

const store = new CompendiumStore({ userDir: join(tmpdir(), randomUUID()), includeLocal: false });
registerPf1eActions(await store.pf1eActionIndex());
registerPf1eSpells(await store.pf1eSpellIndex());
const library = ruleset.actor.cardLibrary;
const pack = cards => ({ kind:'rule-card-pack', version:3, ruleset:'pf1e', packId:'test', revision:'1', cards });
const actorForTest = () => createDefaultActor({ ruleset, name:'测试', id:'actor', type:'pc' });
const text = { id:'read', templateId:'text', name:'只读', description:'起始\n\n' + '🌱 <img onerror="x">'.repeat(1200) + '\n结尾',
  source:'独立示例', rules:'规则原文', instructions:'先阅读', requirements:'GM 确认' };
const active = { ...text, id:'cast', templateId:'active', name:'治疗', modules:{
  active:{ type:'ability', rangeMeters:0, targeting:{mode:'self'}, check:{kind:'none'},
    effects:{healing:'1d6'}, cost:{ type:'resource',resourceId:'qi',amount:2 } },
} };
const learn = (actor, card) => {
  const plan = library.preview(actor,pack([card]));
  assert.ok(library.apply(actor,plan.operation).changed);
  return plan.rows[0].id;
};

test('a long text card has identical full, escaped read-only detail before and after learning', () => {
  const actor = actorForTest();
  const id = learn(actor,text);
  const before = structuredClone(actor);
  const a = cardView({ ruleset, actor, pack: pack([text]), card:text });
  const b = cardView({ ruleset, actor, instanceId:id });
  assert.deepEqual(a,b);
  const html = renderCardFace(b);
  assert.match(html,/起始\n\n/);
  assert.match(html,/结尾/);
  assert.match(html,/规则原文/);
  assert.match(html,/先阅读/);
  assert.match(html,/GM 确认/);
  assert.match(html,/手动裁定/);
  assert.doesNotMatch(html,/<img |<button|<input|data-actor-action-btn/);
  const sheet = renderActorActionsTab({ actor, cardPack:ruleset.actor.ruleCards.pack, cardLibrary:library });
  assert.match(sheet,/data-sheet-detail="held"/);
  assert.doesNotMatch(sheet,/data-sheet-change|data-sheet-card-export/);
  assert.deepEqual(actor,before);
  const saved = library.exportActor(actor).packs.find(p => p.version === 3);
  assert.deepEqual(library.parse(stringifyCardFile(saved),actor).cards,[text]);
});

test('action links, HUD slot and a personalized instance show the same description without spending', () => {
  const actor = actorForTest();
  const request = { ruleset, actor, card:active, pack:pack([active]) };
  assert.match(cardView(request).available,/未绑定资源/);
  assert.throws(() => library.preview(actor,request.pack),/资源/);
  actor.system.runtime.customResources.push({ id:'qi',name:'气',current:1,max:5 });
  const instanceId = learn(actor,active);
  const view = library.get(actor,instanceId);
  const id = view.instance.links[0].id;
  const { operation } = library.change(actor,instanceId,'customize',{ name:'自用', description:'只给本角色看' });
  assert.ok(library.apply(actor,operation).changed);
  const before = structuredClone(actor);
  const held = cardView({ruleset, actor, instanceId});
  const action = cardView({ruleset, actor, collection:'actions', id});
  assert.deepEqual(action,held);
  assert.equal(held.description,'只给本角色看');
  assert.match(held.available,/不足/);
  assert.match(held.resource,/气.*2.*1/);
  assert.match(held.effect,/1d6/);
  assert.equal(held.mode,'automatic');
  const bar = detailSlot('<button data-hud-action-id="a">施放</button>',id,active.name);
  assert.match(bar,/<\/button><button[^>]*data-rc-shortcut/);
  const sheet = renderActorActionsTab({ actor, cardPack:ruleset.actor.ruleCards.pack, cardLibrary:library, canEdit:true, canEditCards:true });
  assert.ok(sheet.includes('data-sheet-detail="actions"'));
  assert.ok(!sheet.includes('data-sheet-active-card="' + id + '"'));
  const exported = library.exportActor(actor).packs.find(p => p.version === 3);
  assert.deepEqual(exported.cards,[active]);
  assert.deepEqual(actor,before);
});

test('a prepared spell reports a missing source separately from automation, and never edits known spells', () => {
  const card = { id:'fire', name:'火球术', templateId:'spell', modules:{ spell:{ref:'chm-spell-火球术'} } };
  const request = { ruleset, card, pack:pack([card]) };
  const missing = cardView({ ...request, actor:actorForTest() });
  assert.match(missing.available,/施法来源/);
  assert.equal(missing.description,'来源未提供完整描述');
  const actor = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'wiz'});
  const instanceId = learn(actor,card);
  const before = structuredClone(actor);
  const view = cardView({ruleset,actor,instanceId,derived:ruleset.actor.derive(actor)});
  assert.ok(view.resource && view.type === '法术');
  assert.match(view.source,/施法者等级/);
  // A caster can have both native preset actions and grants in the same tab.
  const sheet = renderActorActionsTab({ actor, cardPack:ruleset.actor.ruleCards.pack, cardLibrary:library,
    token:{id:'wizard'}, canCast:true, canEdit:true, canEditCards:true });
  assert.match(sheet,/魔法飞弹/);
  assert.match(sheet,/火球术/);
  assert.match(sheet,/data-actor-action-btn="cast"/);
  assert.match(sheet,/data-sheet-detail="held"/);
  assert.deepEqual(actor,before);
});

test('unknown configuration only survives deliberate text recovery with no active links or permissions', () => {
  const actor = actorForTest();
  const future = pack([{ ...text, description:'只保留这个描述', templateId:'future', modules:{unknown:{power:7}} }]);
  assert.throws(() => library.parse(future,actor));
  const archive = library.parse(archiveAsText(future,ruleset.id),actor);
  const id = learn(actor,archive.cards[0]);
  assert.deepEqual(library.get(actor,id).instance.links,[]);
  assert.equal(JSON.parse(archive.cards[0].originalText).card.modules.unknown.power,7);
  assert.doesNotMatch(renderCardFace(cardView({ruleset,actor,instanceId:id})),/unknown|power/);
  assert.throws(() => library.parse(pack([{...active, originalText:'{}'}]),actor),/纯文字/);
  for (const key of ['script','permissions','operation']) {
    assert.throws(() => archiveAsText(pack([{...text,[key]:'x'}]),'pf1e'),/权限/);
  }
  assert.throws(() => archiveAsText(future, 'other'));
  assert.throws(() => archiveAsText('no json','pf1e'));
});


test('a different resource id needs an explicit actor-only selection, never a label guess or a changed price',()=>{
  const actor = actorForTest();
  actor.system.runtime.customResources.push({id:'res-x',name:'气',current:3,max:6},{id:'res-y',name:'气',current:1,max:3});
  const file = pack([active]);
  const [choice] = library.choices(actor,file,active.id);
  assert.equal(choice.key,'resourceId');
  assert.equal(choice.default,undefined);
  assert.throws(()=>library.preview(actor,file),/选择/);
  const bindings = {resourceId:'res-y'};
  const plan = library.preview(actor,file,{selections:[{bindings}]});
  const modified = structuredClone(plan.operation);
  modified.instances[0].bindings.resourceId='not-available';
  assert.equal(library.apply(actor,modified).changed,false);
  assert.equal(actor.system.cardLibrary,undefined);
  const check = context=>{
    const preview = cardView({ruleset,actor,...context});
    assert.match(preview.resource,/气.*2.*1/);
    assert.match(preview.available,/不足/);
    assert.ok(preview.blocked);
  };
  check({pack:file,card:active,bindings});
  assert.ok(library.apply(actor,plan.operation).changed);
  const instanceId = plan.rows[0].id;
  check({instanceId});
  actor.system.runtime.customResources.push({id:'qi',name:'他处的气',max:8,current:8});
  for (const action of ['disable','enable']) assert.ok(library.apply(actor,library.change(actor,instanceId,action).operation).changed);
  check({instanceId});
  const revised = structuredClone(file);
  revised.revision='2';
  revised.cards[0].modules.active.cost.resourceId='mana';
  assert.throws(()=>library.update(actor,revised),/重新绑定/);
  assert.equal(actor.system.runtime.customResources[1].current,1);
  assert.equal(library.get(actor,instanceId).definition.modules.active.cost.resourceId,'qi');
});

test('cost display reads the remaining runtime balance of an existing PF1e pool',()=>{
  const actor = actorForTest();
  actor.system.resources.push({id:'qi',name:'气',max:6,current:6});
  actor.system.runtime.resources.qi = {current:1};
  const instanceId = learn(actor,active);
  const held = cardView({ruleset,actor,instanceId});
  assert.match(held.resource,/气.*2.*1/);
  assert.ok(held.blocked);
});
