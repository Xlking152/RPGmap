import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { builtinCardProvider } from '../deployment/local-server/pf1e-card-catalogue.mjs';
import { RuleCardStore } from '../deployment/local-server/rule-card-store.mjs';
import { createDefaultActor, normalizeActorDocument } from '../src/actor/model.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { PF1E_ACTION_PRESETS } from '../src/rulesets/pf1e/actions.js';
import { registerPf1eActions } from '../src/rulesets/pf1e/action-index.js';
import { registerPf1eSpells } from '../src/rulesets/pf1e/spell-index.js';
import { classRules } from '../src/rulesets/pf1e/class-library.js';
import { featureCatalogue, featureRule } from '../src/rulesets/pf1e/gear.js';
import { legacyPfSkills } from './fixtures/legacy-pf1e-skills.js';
import { standardSkills, skillKey } from '../src/rulesets/pf1e/careers.js';
import { castingDefinition } from '../src/rulesets/pf1e/casting-lists.js';
import { spellLevelFor } from '../src/rulesets/pf1e/casting.js';
import { selectDefinitions } from '../src/rule-cards/format.js';
import { catalogue } from '../src/rule-cards/catalogue.js';
import { stringifyCardFile } from '../src/rule-cards/data.js';
import { escapeHtml } from '../src/ui/html.js';
import { cardView, renderCardFace } from '../src/ui/cards/detail.js';

const root = join(tmpdir(),randomUUID());
const store = new CompendiumStore({userDir:root,includeLocal:false});
registerPf1eActions(await store.pf1eActionIndex());
registerPf1eSpells(await store.pf1eSpellIndex());
const builtin = builtinCardProvider(store);
const service = new RuleCardStore({root,builtin});
const rows = await store.builtinEntries('pf1e');
const { records } = await service.list(pf,{role:'player'});
const library = pf.actor.cardLibrary;
const wizard = () => pf.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'wiz'});
const fresh = () => createDefaultActor({ruleset:pf,id:'empty',name:'测试',type:'pc'});
const index = catalogue(records,library);
const pack = name => records.find(r => r.pack.packId === 'builtin.pf1e.' + name).pack;
const ids = items => new Set(items.map(r => r.id));
const reload = actor => normalizeActorDocument(JSON.parse(JSON.stringify(actor)),{ruleset:pf});

test('published PF1e catalogue is public, cached, matches source identities and round-trips in 14 independent files',async () => {
  assert.equal(records.length,14);
  assert.ok(records.every(r => r.source === 'builtin' && r.visibility === 'players'));
  assert.equal(await builtin(pf),await builtin(pf));
  assert.deepEqual(await builtin({id:'infinite-horror'}),[]);
  assert.equal(index.rows.length,2678);
  assert.equal(index.byKey.size,2678);
  for (const r of records) assert.deepEqual(library.parse(stringifyCardFile(r.pack)),r.pack);
  for (const [kind,category,count] of [['spell','spells',1749],['active','actions',128]]) {
    const items = new Map(rows.filter(r=>r.category===category).map(r=>[r.item.id,r.item]));
    const all = index.search({kind});
    assert.equal(all.length,count);
    assert.deepEqual(ids(all.map(r=>r.card)),new Set(items.keys()));
    for (const {card} of all) {
      assert.equal(card.description,items.get(card.id).description);
      assert.equal(card.modules[kind].ref,card.id);
    }
  }
  const mapped = rows.filter(r=>r.category==='features').map(r=>featureRule(r.item)).filter(Boolean);
  assert.equal(ids(mapped).size,116);
  const feats = pack('features').cards;
  const executable = feats.filter(c=>c.modules?.passive);
  assert.deepEqual(ids(executable),ids(featureCatalogue()));
  assert.equal(executable.filter(c=>!ids(mapped).has(c.id)).length,314);
  assert.deepEqual(feats.filter(c=>!c.modules).map(c=>c.name),['践踏']);
  for (const [category,count] of [['weapon',118],['maneuver',10],['feat',178],['trait',252]]) {
    assert.equal(index.search({category}).length,count);
  }
  assert.deepEqual(['automatic','assisted','manual'].map(mode=>index.search({kind:'spell',mode}).length),[39,943,767]);
  assert.equal(index.rows.find(r=>r.card.id==='pf1e-spell-wall-of-stone').mode,'assisted');
  await assert.rejects(service.install(pf,{pack:pack('skills')},{role:'gm'}),/规则提供/);
});

test('all card faces resolve without changing an actor, including class references and manual actions',() => {
  const actor = wizard(), before = structuredClone(actor), derived = pf.actor.derive(actor);
  for (const {pack,card,mode} of index.rows) {
    const view = cardView({ruleset:pf,actor,pack,card,derived});
    assert.equal(view.mode,mode,card.id);
    if (card.description) assert.equal(view.description,card.description);
    assert.ok(renderCardFace(view).includes(escapeHtml(view.description)),card.id);
  }
  assert.deepEqual(actor,before);
});

test('one card per class binding, no synthetic grants by replay, alias or disabled import',() => {
  const classes = pack('classes');
  const source = rows.filter(r=>r.category==='classes').flatMap(r=>(r.item.classFeatures || []).map(f=>[f.id,[r.item.name,f.level]]));
  const expected = new Map(source);
  assert.equal(classes.cards.length,335);
  assert.deepEqual(ids(classes.cards),new Set(classRules.keys()));
  const found = index.search({state:'limited'});
  assert.equal(found.length,335);
  assert.ok(index.search({query:'陷阱感知',state:'limited'}).length>1);
  const actor = fresh(), before = structuredClone(actor);
  for (const card of classes.cards) {
    const [owner,level] = expected.get(card.id);
    assert.ok(card.source.includes(owner) && card.source.includes(level+' 级'));
    assert.equal(card.access.ref,card.id);
    assert.throws(()=>library.preview(actor,selectDefinitions(classes,[card.id])),/职业成长/);
  }
  const originals = rows.filter(r=>r.category==='classes').flatMap(r=>r.item.classFeatures || [])
    .filter(f=>f.description && classRules.has(f.id));
  assert.equal(originals.length,30);
  for (const original of originals) {
    const card = classes.cards.find(c=>c.id===original.id);
    const description = cardView({ruleset:pf,card,pack:classes});
    const native = cardView({ruleset:pf,collection:'features',item:original});
    assert.equal(description.description,original.description);
    assert.equal(description.effect,classRules.get(card.id).hint);
    assert.equal(native.description,description.description);
    assert.equal(native.effect,description.effect);
  }
  const one = selectDefinitions(classes,[classes.cards[0].id]);
  const card = one.cards[0];
  assert.throws(()=>library.preview(actor,one,{selections:[{enabled:false}]}),/职业成长/);
  const attack = {type:'ruleCard.import',pack:one,instances:[{id:'card-test',cardId:card.id,enabled:true,bindings:{},overrides:{}}]};
  assert.equal(library.apply(actor,attack).changed,false);
  assert.throws(()=>library.parse({...one,cards:[{...card,access:{type:'classFeature',ref:'wrong'}}]}),/职业能力/);
  assert.throws(()=>library.parse({...one,cards:[{id:card.id,name:'伪造',templateId:'passive',modules:{passive:{ref:card.id}}}]}),/内置被动/);
  assert.deepEqual(actor,before);
});

test('all learnable built-ins survive one-card learning, save, native link lookup, disabling, enabling and removal',()=>{
  // Each spell gets an eligible list. This checks registration, not casting,
  // damage or automatic adjudication of manual effects.
  const lists = new Set(rows.filter(r=>r.category==='spells').flatMap(r=>Object.keys(r.item.spellLevels || {})));
  const people = [...lists].map(name=>castingDefinition({name})).filter(Boolean).map(def=>{
    const actor = fresh();
    actor.system.spellcasting.sources = [{...def,classId:def.id,casterLevel:20,progressionLevel:20}];
    return reload(actor);
  });
  const defaultActor = wizard();
  let checked = 0;
  for (const {pack,card} of index.rows) {
    if (card.access) continue;
    const base = card.modules?.spell ? people.find(a=>spellLevelFor(a.system.spellcasting.sources[0],card.id)!=null) : defaultActor;
    assert.ok(base,card.id);
    const actor = structuredClone(base), file = selectDefinitions(pack,[card.id]);
    const bindings = Object.fromEntries(library.bindingFields(actor,card).map(c=>[c.key,c.options[0]?.[0]]));
    const plan = library.preview(actor,file,{selections:[{bindings,enabled:true}]});
    assert.ok(library.apply(actor,plan.operation).changed,card.id);
    const saved = reload(actor), id = plan.rows[0].id;
    assert.equal(library.get(saved,id).definition.id,card.id);
    for (const link of library.get(saved,id).instance.links) {
      const current = saved.system[link.collection].find(r=>r.id===link.id);
      assert.ok(current,card.id);
      if (link.original) assert.deepEqual(current,link.original,card.id);
    }
    for (const action of ['disable','enable','remove']) {
      assert.ok(library.apply(saved,library.change(saved,id,action).operation).changed,card.id);
    }
    assert.deepEqual(saved.system.cardLibrary,[]);
    checked++;
  }
  assert.equal(checked,2343);
});

test('standard skills borrow the 17 old aliases and retain ranks, ids and training on reload and removal',() => {
  const actor = fresh(), skills = pack('skills');
  assert.deepEqual(ids(skills.cards),new Set(Object.keys(standardSkills)));
  actor.system.skills = legacyPfSkills.map((s,i)=>({...s,ranks:i+1,classSkill:true,misc:1}));
  const before = structuredClone(actor.system.skills);
  const original = catalogue(records,library,actor);
  assert.equal(original.search({state:'owned',kind:'check'}).length,17);
  const plan = library.preview(actor,skills);
  assert.equal(library.apply(actor,plan.operation).imported,35);
  const saved = reload(actor);
  assert.equal(new Set(saved.system.skills.map(s=>skillKey(s.name))).size,35);
  assert.equal(saved.system.skills.length,35);
  assert.deepEqual(saved.system.skills.slice(0,17).map(s=>[s.id,s.ranks]),before.map(s=>[s.id,s.ranks]));
  assert.ok(saved.system.skills.slice(17).every(s=>s.ranks===0));
  assert.equal(library.preview(saved,skills).skipped,35);
  const link = plan.rows.find(r=>r.cardId==='stealth');
  assert.ok(library.apply(saved,library.change(saved,link.id,'remove').operation).changed);
  assert.equal(saved.system.skills.find(s=>s.id==='stealth').ranks,2);
});

test('explicit spell learning registers a known spell exactly once and protects preparation when the link is removed',() => {
  const actor = wizard(), before = structuredClone(actor);
  const ref = 'pf1e-spell-adhesive-blood';
  const file = selectDefinitions(pack('spells.ACG'),[ref]);
  assert.ok(file.cards[0].modules.spell.learn);
  assert.throws(()=>library.preview(fresh(),file),/施法来源/);
  const plan = library.preview(actor,file);
  const disabled = library.preview(actor,file,{selections:[{enabled:false}]});
  assert.deepEqual(actor,before);
  assert.ok(library.apply(actor,disabled.operation).changed);
  assert.deepEqual(actor.system.spellcasting,before.system.spellcasting);
  const id = disabled.rows[0].id;
  assert.ok(library.apply(actor,library.change(actor,id,'enable').operation).changed);
  assert.equal(library.apply(actor,plan.operation).changed,false);
  const saved = reload(actor);
  assert.ok(saved.system.actions.find(a=>a.id===ref));
  const source = saved.system.spellcasting.sources[0];
  assert.equal(source.spellbook.filter(id=>id===ref).length,1);
  assert.deepEqual(source.preparedSlots,before.system.spellcasting.sources[0].preparedSlots);
  assert.deepEqual(source.spellSlots,before.system.spellcasting.sources[0].spellSlots);
  const casting = structuredClone(saved.system.spellcasting);
  assert.ok(library.apply(saved,library.change(saved,id,'remove').operation).changed);
  assert.deepEqual(saved.system.spellcasting,casting);
  assert.ok(saved.system.actions.find(a=>a.id===ref));
});

test('legacy detail lookup cannot use merged user content, even for a matching spell id',async () => {
  const real = new CompendiumStore({userDir:root});
  real._loadMergedPacks = real._pf1eReference = () => { throw Error('private source consulted'); };
  const result = await real.getItem({rulesetId:'pf1e',itemId:'chm-spell-火球术',packId:'*',builtin:true});
  assert.equal(result.source,'builtin');
  assert.ok(result.item.description.length>100);
  assert.equal((await builtinCardProvider(real)(pf)).length,14);
});


test('legacy aliases resolve public text by trusted id and link to the original prepared action', () => {
  const actual = PF1E_ACTION_PRESETS.filter(a=>a.category==='spell' || pf.actor.ruleCards.pack.active.maneuverKey(a.id));
  assert.equal(actual.length,23);
  for (const item of actual) {
    const view = cardView({ruleset:pf,collection:'actions',item});
    const row = rows.find(r=>r.item.id===view.builtin);
    assert.ok(row?.item.description,item.id);
    assert.equal(row.category,item.category==='spell' ? 'spells' : 'actions');
  }
  const actor = wizard(), before = structuredClone(actor);
  const cardId = 'chm-spell-火球术', actionId = 'pf1e-fireball';
  const entry = index.rows.find(r=>r.card.id===cardId);
  const file = selectDefinitions(entry.pack,[cardId]);
  assert.equal(library.native(actor)(file.cards[0]),true);
  const original = cardView({ruleset:pf,actor,collection:'actions',id:actionId});
  assert.equal(original.builtin,cardId);
  const plan = library.preview(actor,file);
  assert.equal(library.apply(actor,plan.operation).changed,true);
  const id = plan.rows[0].id;
  assert.deepEqual(library.get(actor,id).instance.links,[{collection:'actions',id:actionId}]);
  const linked = cardView({ruleset:pf,actor,collection:'actions',id:actionId});
  assert.equal(linked.description,entry.card.description);
  assert.equal(linked.available,original.available);
  assert.equal(linked.resource,original.resource);
  assert.deepEqual(actor.system.spellcasting,before.system.spellcasting);
  assert.deepEqual(actor.system.actions,before.system.actions);
  assert.equal(library.preview(actor,file).skipped,1);
  assert.ok(library.apply(actor,library.change(actor,id,'remove').operation).changed);
  assert.deepEqual(actor.system.spellcasting,before.system.spellcasting);
  assert.deepEqual(actor.system.actions,before.system.actions);
});

test('spell faces retain source constraints across every mode and compute DC only for the selected caster', () => {
  const actor = wizard(), derived = pf.actor.derive(actor);
  const spells = new Map(rows.filter(row => row.item.category === 'spell' || row.category === 'spells')
    .map(row => [row.item.id,row.item]));
  const byId = id => index.rows.find(r => r.card.id === id);
  const face = (id, extra) => cardView({ruleset:pf, ...byId(id), ...extra});
  const manual = face('pf1e-spell-alter-musical-instrument',{actor});
  assert.equal(manual.range,'近距');
  assert.equal(manual.target,'一件乐器');
  assert.match(manual.check,/强韧.*物体/);
  assert.doesNotMatch(manual.check,/必中/);
  assert.match(manual.requirements,/1小时\/等级/);
  const fire = face('chm-spell-火球术',{actor});
  assert.match(fire.range,/远距.*180 m/);
  assert.match(fire.check,/反射.*DC 17/);
  assert.equal(fire.check,face('chm-spell-火球术',{actor,derived}).check);
  for (const [id,feature] of [['pf1e-grease','易滑油面'],['pf1e-spell-wall-of-fire','侧放热'],
    ['pf1e-spell-wall-of-stone','永久石墙'],['pf1e-spell-create-pit','临时坑']]) {
    assert.ok(face(id,{actor,derived}).effect.includes(feature),id);
  }
  assert.doesNotMatch(face('chm-spell-火球术').check,/DC \d+/);
  assert.doesNotMatch(face('chm-spell-加速术',{actor}).check,/必中/);
  assert.equal(spells.size,1749);
  for (const {pack,card} of index.search({kind:'spell'})) {
    const raw = spells.get(card.id);
    const v = cardView({ruleset:pf,card,pack,actor,derived});
    for (const [field, key] of [['targetText','target'],['areaText','target'],['rangeText','range'],['saveText','check'],['duration','requirements'],['effectText','effect']]) {
      if (raw[field]) assert.ok(v[key]?.includes(raw[field]),card.id + ' ' + field);
    }
  }
});
