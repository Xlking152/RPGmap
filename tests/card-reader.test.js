import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { createDefaultActor } from '../src/actor/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { cardView } from '../src/ui/cards/detail.js';
import { readerModel } from '../src/ui/cards/reader-model.js';
import { readerPage, readerHero, tabs } from '../src/ui/cards/reader-content.js';
import { readerCopy, pinCandidate, referenceId, loadReference } from '../src/ui/cards/reader-actions.js';

const store=new CompendiumStore({includeLocal:false,userDir:join(tmpdir(),randomUUID())});
ruleset.catalogue.registerActions(await store.pf1eActionIndex());
ruleset.catalogue.registerSpells(await store.pf1eSpellIndex());
const fire=await store.getItem({rulesetId:'pf1e',itemId:'chm-spell-火球术',reader:true});
const {cardLibrary:library}=ruleset.actor;
const make=()=>createDefaultActor({ruleset,type:'pc',name:'读者',id:'demo'});
const display=(request,record=request.record)=>{
  const ctx={ruleset,reader:true,...request};
  return readerModel(cardView(ctx),ctx,record);
};
const page=(model,tab)=>readerPage(model,{id:'reader',tab});
const fromBook=(actor,options={})=>display({collection:'spells',record:fire,item:fire.item,actor,...options});

function caster(second=false) {
  const actor=make(), s=actor.system;
  Object.assign(s.attributes,{int:18,cha:16});
  s.identity.level=second?13:7;
  s.actions.push(structuredClone(fire.item));
  s.classes=[{id:'wizard',classPackId:'wizard',name:'法师',level:7,hitDie:'d6',classSkills:[]}];
  s.spellcasting={sources:[{id:'wizard',classId:'wizard',name:'法师',casterLevel:7,progressionLevel:7,
    spellbook:[fire.id],spellSlots:{3:3},preparedSlots:[{id:'prep',spellId:fire.id,level:3}]}]};
  if (second) {
    s.classes.push({id:'sorcerer',classPackId:'sorcerer',name:'术士',level:6,hitDie:'d6',classSkills:[]});
    s.spellcasting.sources.push({id:'sorcerer',classId:'sorcerer',type:'spontaneous',ability:'cha',name:'术士',
      casterLevel:6,progressionLevel:6,knownSpellIds:[fire.id],spellSlots:{3:4}});
  }
  return actor;
}

test('the four reader pages keep book text, fixed dice caps and derived caster data separate',()=>{
  const actor=caster(), snapshot=structuredClone(actor);
  const model=fromBook(actor);
  assert.deepEqual(tabs.map(t=>t[1]),['规则原文','规则效果','角色应用','规则设置']);
  assert.equal(model.excerpt.text,fire.item.description);
  assert.equal(model.locator,fire.item.sourceFile+'#'+fire.item.sourceAnchor);
  assert.deepEqual(model.metrics.map(v=>v.value),['7d6','DC 17','6 米']);
  assert.equal(model.spell.prepared,1);
  assert.match(page(model,'effect'),/最高 10d6/);
  assert.match(page(model,'effect'),/每格 1.5 米/);
  assert.match(page(model,'actor'),/4 个标准格/);
  assert.match(page(model,'settings'),/伤害上限/);
  assert.match(page(model,'settings'),/内置卡 · 只读/);
  assert.doesNotMatch(page(model,'settings'),/7d6|DC 17/);
  const imperial=fromBook(actor,{unit:'ft'});
  assert.match(page(imperial,'effect'),/每格 5 英尺/);
  assert.equal(imperial.metrics[2].value,'20 英尺');
  assert.equal(imperial.excerpt.text,model.excerpt.text);
  const unowned=fromBook();
  assert.equal(unowned.metrics.length,0);
  assert.match(page(unowned,'actor'),/尚未选择角色/);
  assert.doesNotMatch(page(unowned,'effect'),/DC [0-9]/);
  assert.match(page(unowned,'settings'),/10d6/);
  assert.deepEqual(actor,snapshot);
});

test('a multiclass preview selects a source without learning, binding, preparing or paying',()=>{
  const actor=caster(true), snapshot=structuredClone(actor);
  const initial=fromBook(actor);
  assert.match(page(initial,'actor'),/请选择施法职业/);
  assert.doesNotMatch(page(initial,'actor'),/DC \d/);
  const wizard=fromBook(actor,{bindings:{castingSourceId:'wizard'}});
  const sorcerer=fromBook(actor,{bindings:{castingSourceId:'sorcerer'}});
  assert.deepEqual(wizard.metrics.map(m=>m.value),['7d6','DC 17','6 米']);
  assert.deepEqual(sorcerer.metrics.map(m=>m.value),['6d6','DC 16','6 米']);
  assert.match(page(sorcerer,'actor'),/自发施法/);
  assert.doesNotMatch(page(sorcerer,'actor'),/已准备 1 次/);
  assert.match(page(wizard,'actor'),/已准备 1 次/);
  assert.deepEqual(actor,snapshot);
  assert.equal(pinCandidate(wizard,{actor}),fire.id);
  assert.equal(pinCandidate(wizard,{actor,synthetic:true}),'');
  assert.equal(pinCandidate(wizard,{actor:make()}),'');
});

test('a reference can enrich a held action without replacing its mechanics or exporting private prose',async()=>{
  const actor=caster(), action=actor.system.actions.at(-1);
  action.description='角色笔记';
  const ctx={ruleset,actor,collection:'actions',id:fire.id,reader:true};
  const view=cardView(ctx), snapshot=structuredClone(actor);
  assert.equal(referenceId(view,ctx),fire.id);
  assert.equal(referenceId(view,{...ctx,record:fire}),null);
  const local={...fire,source:'local',item:{...fire.item,description:'私有原文',check:{kind:'none'}}};
  const request=async data=>loadReference(fire.id,ctx,{fetch:async url=>{
    assert.match(url,/reader=1/);
    return {ok:true,json:async()=>data};
  }});
  for (const invalid of [{...local,source:'user'},{...local,rulesetId:'other'},{...local,id:'other'},
    {...local,item:{id:'other'}},{...local,category:'actors'}]) assert.equal(await request(invalid),null);
  const model=readerModel(view,ctx,await request(local));
  assert.equal(model.excerpt.text,local.item.description);
  assert.match(page(model,'origin'),/角色笔记/);
  assert.equal(model.metrics[1].value,'DC 17');
  const copy=readerCopy(model);
  assert.notEqual(copy.packId,local.packId);
  assert.doesNotMatch(JSON.stringify(copy),/私有原文|preparedSlots|castingSourceId|hudPins/);
  assert.equal(library.parse(copy).cards[0].modules.spell.ref,fire.id);
  assert.deepEqual(actor,snapshot);
});

test('only explicit original text is quoted, user HTML is escaped and a copy is independent',()=>{
  const actor=make();
  const card={id:'text',templateId:'text',name:'示例',rules:'第一段。 <img src=x onerror=alert(1)>\n第二段。',
    description:'补充说明',instructions:'主持人裁定'};
  const pack={kind:'rule-card-pack',version:3,ruleset:'pf1e',packId:'example',revision:'1',cards:[card,{...card,id:'other'}]};
  const plan=library.preview(actor,pack);
  assert.ok(library.apply(actor,plan.operation).changed);
  const instanceId=plan.rows[0].id;
  const change=library.change(actor,instanceId,'customize',{name:'保留自用名',description:'自用说明'});
  assert.ok(library.apply(actor,change.operation).changed);
  const snapshot=structuredClone(actor);
  const model=display({actor,instanceId});
  assert.equal(model.excerpt.text,card.rules);
  assert.match(page(model,'origin'),/&lt;img/);
  assert.doesNotMatch(page(model,'origin'),/<img/);
  assert.equal(model.settings.some(row=>row.id==='damage'),false);
  const exported=readerCopy(model);
  assert.equal(exported.cards.length,1);
  assert.notEqual(exported.cards[0].id,card.id);
  assert.equal(exported.cards[0].description,'自用说明');
  assert.equal(exported.cards[0].rules,card.rules);
  assert.deepEqual(actor,snapshot);
  assert.equal(readerCopy({...model,card:{...card,access:{type:'classFeature'}}}),null);
});

test('a summary, matching title, source code or school alone is not a book excerpt',async()=>{
  for (const id of ['pf1e-spell-adhesive-blood','chm-spell-高等隐形术']) {
    const record=await store.getItem({rulesetId:ruleset.id,itemId:id});
    const m=display({collection:'spells',record,item:record.item});
    assert.ok(!m.excerpt);
    assert.match(page(m,'origin'),/尚未收录规则书原文/);
    assert.match(page(m,'origin'),/规则包说明/);
    assert.equal(library.parse(readerCopy(m)).cards[0].modules.spell.ref,id);
  }
  const record={...fire,source:'user'};
  assert.ok(!display({collection:'spells',record,item:record.item}).excerpt);
  const partial=await store.getItem({rulesetId:ruleset.id,itemId:'chm-spell-传送术'});
  assert.match(page(display({collection:'spells',record:partial,item:partial.item}),'origin'),/节选/);
});

test('all PF1e library actions, features, spells and skills render with and without a selected character',async()=>{
  const actor=caster(),derived=ruleset.actor.derive(actor),snapshot=structuredClone(actor);
  for (const category of ['actions','features','spells','skills']) {
    const rows=category==='skills' ? ruleset.catalogue.compendium.skills.map(item=>({item,id:item.id,source:'ruleset',category}))
      : await store.builtinEntries(ruleset.id,category);
    assert.ok(rows.length);
    for (const record of rows) for (const owner of [undefined,actor]) {
      const m=display({collection:category,item:record.item,record,actor:owner,derived:owner && derived});
      const html=readerHero(m)+tabs.map(([key])=>page(m,key)).join('');
      assert.doesNotMatch(html,/\[object Object\]|\bNaN\b|\bundefined\b/,record.id);
      const copy=readerCopy(m);
      if (['spells','skills'].includes(category)) assert.ok(copy,record.id);
      if (copy) assert.equal(copy.cards.length,1);
    }
  }
  assert.deepEqual(actor,snapshot);
});
