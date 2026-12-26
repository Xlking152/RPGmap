import test from 'node:test';
import assert from 'node:assert/strict';
import { createTemplateIndex, resolveFieldValues, visibleFields, cardBlocks } from '../src/rule-cards/templates.js';
import { templateFile, validateWorkspace, importTemplates, retargetCard } from '../src/rule-cards/authoring.js';
import { categoryIndex } from '../src/rule-cards/directories.js';
import { selectDefinitions, splitLibraryPack } from '../src/rule-cards/format.js';
import { catalogue } from '../src/rule-cards/catalogue.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { createDefaultActor } from '../src/actor/model.js';
import { cardView, renderCardFace } from '../src/ui/cards/detail.js';

const library = pf.actor.cardLibrary;
const empty = { kind:'rule-card-pack', version:3, packId:'martial', ruleset:'pf1e', revision:'1', cards:[], templates:[] };
const fields = [
  {id:'requiresSchool',type:'boolean',label:'需要师承',default:false},
  {id:'school',type:'select',label:'门派',options:['内家','外家'],required:true,visibleWhen:{field:'requiresSchool',equals:true}},
  {id:'level',type:'number',label:'阶段',default:0,visibleWhen:{field:'school',equals:'内家'}},
  {id:'name',type:'text',label:'师傅',default:'佚名',visibleWhen:{field:'level',equals:0}},
];
const templates = [
  {id:'art',name:'武学',extends:'text',category:'common',fields,blocks:['fields','rules']},
  {id:'skill',name:'轻功',extends:'art',category:'light',blocks:['source'],order:['level','school']},
  {id:'other',name:'不用',category:'unrelated'},
];
const categories = [{id:'light',name:'身法',parent:'common'},{id:'common',name:'基础'},{id:'unrelated',name:'其他'}];
const card = {id:'one',name:'踏雪',templateId:'skill',description:'这是一段正文',rules:'原文'};
const work = { ...empty,templates,categories,cards:[card] };

test('whole exports keep spare templates and empty directories while selective exports carry dependencies only',()=>{
  const full = library.parse({...work,cards:[card,{...card,id:'two'}]});
  const index = catalogue([{pack:full,source:'file'}],library);
  assert.deepEqual(splitLibraryPack(full),[full]);
  assert.deepEqual(index.select(index.rows.map(r=>r.key)),[full]);
  const [one] = index.select([index.rows[0].key]);
  assert.deepEqual(one.templates,templates.slice(0,2));
  assert.deepEqual(one.categories,categories.slice(0,2));
  assert.deepEqual(library.parse(one),one);
});

test('template display conditions are typed and only visible fields are required',() => {
  const template = createTemplateIndex(templates).resolve('skill');
  assert.deepEqual(visibleFields(template).map(f=>f.id),['requiresSchool']);
  assert.throws(()=>resolveFieldValues(template,{requiresSchool:true}),/门派/);
  const values = resolveFieldValues(template,{requiresSchool:true,school:'内家'});
  assert.equal(values.level,0);
  assert.deepEqual(visibleFields(template,values).map(f=>f.id),['level','school','requiresSchool','name']);
  assert.equal(visibleFields(template,{...values,requiresSchool:false}).length,1);
  assert.throws(()=>resolveFieldValues(template,{requiresSchool:false,school:'无效'}));
  const view = cardView({ruleset:pf,pack:work,card});
  assert.deepEqual(view.fields,[['需要师承','否']]);
  const html = renderCardFace(view);
  assert.ok(html.indexOf('martial') < html.indexOf('需要师承'));
  assert.ok(html.indexOf('需要师承') < html.indexOf('这是一段正文'));
  assert.equal(new Set(template.blocks).size,cardBlocks.length);
  for (const k of cardBlocks) assert.ok(template.blocks.includes(k));
});

test('a bad parent edit cannot hide required mechanics, erase a child or partially modify the workspace',() => {
  const base = structuredClone(work);
  const invalid = [
    {blocks:['source','source']}, {blocks:['secret']},
    {fields:[{id:'school',visibleWhen:{field:'level',equals:0}}]},
    {fields:[{id:'school',visibleWhen:{field:'missing',equals:true}}]},
    {fields:[{id:'level',visibleWhen:{field:'requiresSchool',equals:0}}]},
    {fields:[{id:'school',visibleWhen:{field:'requiresSchool',equals:true,code:'run'}}]},
    {modules:['check']},
  ];
  for (const patch of invalid) {
    const changed = { ...work,templates:templates.map(t=> t.id === 'skill' ? {...t,...patch} : t) };
    assert.throws(()=>validateWorkspace(changed,library));
  }
  assert.deepEqual(work,base);
});

test('template-only file round trips ordered parent and nested category closure and rejects replacement',() => {
  const file = templateFile(work,['skill']);
  assert.deepEqual(file.categories,categories.slice(0,2));
  assert.deepEqual(file.templates,templates.slice(0,2));
  const next = importTemplates(JSON.stringify(file),empty,library);
  assert.deepEqual(importTemplates(file,next,library),next);
  const selected = selectDefinitions(work,['one']);
  assert.deepEqual(selected.categories,file.categories);
  assert.deepEqual(library.parse(selected),selected);
  assert.equal(categoryIndex(selected.categories).label('light'),'基础 / 身法');
  for (const changed of [
    {templates:[{...templates[0],name:'不同'}]}, {categories:[{id:'common',name:'变化'}]},
    {ruleset:'unknown'},{extra:'no'},{templates:[templates[1]]},
  ]) assert.throws(()=>importTemplates({...file,...changed},next,library));
  assert.equal(empty.templates.length,0);
  assert.equal(next.templates.length,2);
  for (const group of [[{id:'a',name:'a',parent:'a'}],[{id:'a',name:'a',parent:'b'}],[],[...categories,categories[0]]])
    assert.throws(()=>library.parse({...work,categories:group}));
});

test('independent card imports merge sibling directories, releasing the last card prunes only unused paths',() => {
  const actor = createDefaultActor({ruleset:pf,id:'actor',name:'甲',type:'pc'});
  const input = library.parse({...work,cards:[card,{...card,id:'two',templateId:'other'}]},actor);
  const ids = [];
  for (const definition of input.cards) {
    const plan = library.preview(actor,selectDefinitions(input,[definition.id]));
    assert.ok(library.apply(actor,plan.operation).changed);
    ids.push(plan.rows[0].id);
  }
  assert.equal(actor.system.cardLibrary[0].pack.categories.length,3);
  assert.ok(library.apply(actor,library.change(actor,ids[0],'remove').operation).changed);
  assert.deepEqual(actor.system.cardLibrary[0].pack.categories,[categories[2]]);
});


test('retargeting a card keeps inherited values and costs, and reports incompatible fields without modifying the original', () => {
  const index = createTemplateIndex([
    {id:'first',extends:'active',fields},
    {id:'copy',extends:'first',labels:{use:'出招'},fields:[{id:'school',label:'师承'}]},
    {id:'other',extends:'text',fields:[{id:'school',type:'select',label:'流派',options:['另一种']},fields[0]]},
  ]);
  const input = {...card,templateId:'first',values:{requiresSchool:true,school:'内家',level:0},
    modules:{active:{cost:{type:'resource',resourceId:'qi',amount:2}}}};
  const before = structuredClone(input);
  const same = retargetCard(input,index.resolve('first'),index.resolve('copy'));
  assert.deepEqual(same,{card:{...before,templateId:'copy'},removed:[]});
  const different = retargetCard(input,index.resolve('first'),index.resolve('other'));
  assert.deepEqual(different.removed,['active','门派','阶段']);
  assert.deepEqual(different.card.values,{requiresSchool:true});
  assert.ok(!different.card.modules);
  assert.deepEqual(input,before);
});
