import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import { createDefaultActor, normalizeActorDocument, deriveActorDocument, performActorOperation, previewActorOperation } from '../src/actor/model.js';
import { HUD_BAR_LIMIT, HUD_GROUP_LIMIT, HUD_CONDITION_LIMIT, normalizeHudSlot, validHudLayoutOperation } from '../src/actor/hud-layout.js';
import { defaultExtractItemsBySource, resolvePrimaryWeaponAction } from '../src/ui/combat-hud.js';
import { battleModel, insertReference, referenceForLibraryRow, shortcutEdit } from '../src/ui/battle/model.js';
import { pinCandidate } from '../src/ui/cards/reader-actions.js';
import { initialView, pageSize, battlePage } from '../src/ui/battle/pages.js';
import { resourceMeters, meterMarkup } from '../src/ui/battle/meters.js';
import { parseCondition, formatCondition, trialCondition } from '../src/ui/battle/conditions.js';
import { bindShortcutDrop, shortcutTarget, shortcutOwner } from '../src/ui/battle/transfer.js';
import { describeLearnedSpell, isSupportedSpell, spellAutomation } from '../src/actions/spell-cast.js';
import { registerPf1eSpells, pf1eSpellEntries } from '../src/rulesets/pf1e/spell-index.js';
import { skillFavorite } from '../src/entities/sheet/check-table.js';

const actorFor = ruleset => createDefaultActor({ ruleset, id:'hero', name:'银鸢' });
const operate = (ruleset,actor,op) => performActorOperation(actor,op,{ruleset});
const project = (ruleset,actor) => deriveActorDocument(actor,{ruleset,includeStandardSkills:true});
function modelFor(ruleset,actor,options={}) {
  const derived = project(ruleset,actor);
  const groups = defaultExtractItemsBySource(actor,derived,[{source:'actions',filter:{splitWeapons:true}},{source:'spells'}],null,ruleset);
  const primary = resolvePrimaryWeaponAction(actor,{ruleset,itemsBySource:groups});
  return battleModel({actor,derived},{ruleset},{groups,primary,macros:actor.system.hudMacros,
    status:{definitions:ruleset.statuses.definitions},...options});
}
const pageFor = (model,tab,state={},size=8,api={}) => battlePage(api,model,{...initialView(),tab,...state},size);
const pack = (name,ruleset=pf) => JSON.parse(readFileSync(new URL('../packs/'+ruleset.id+'/'+name+'.json',import.meta.url))).items;
const bar = (id,color='#f2bd73',sheet=true,hud=true) => ({id,color,sheet,hud});
const slot = (index,value,before=null) => ({type:'hud.slot',index,slot:value,before});
const bars = (entries,before=[]) => ({type:'hud.bars',entries,before});
const single = {type:'single',label:'普攻',refs:['primary']};
const custom = {type:'resource.add-custom',resourceId:'qi',name:'内力',max:9,current:6,color:'#e98',showInHud:false};

function commit(ruleset,actor,op) {
  const result=operate(ruleset,actor,op);
  assert.equal(result.changed,true,result.blocked || op.type);
  return result.value;
}

test('HUD accepts four slots with references or bounded groups, never a roll, arbitrary action, loop or unchecked edit',()=>{
  const group={type:'group',label:'常用',refs:['primary','action:fire','item:kit','skill:climb','script:2']};
  const limit=Array.from({length:HUD_GROUP_LIMIT},(_,i)=>'action:'+i);
  assert.ok(validHudLayoutOperation(slot(3,{...group,refs:limit})));
  const bad=[
    slot(-1,single),slot(4,single),slot(1.5,single),slot('1',single),slot(2,group),
    {type:'hud.slot',index:0,slot:single}, {...slot(0,single),actorId:'also-write'},
    slot(0,{...single,refs:['script:1']}),slot(0,{...single,refs:['primary','skill:climb']}),
    slot(0,{...group,refs:[]}),slot(0,{...group,refs:['primary','primary']}),
    slot(0,{...group,refs:['script:4']}),slot(0,{...group,refs:[...limit,'item:overflow']}),
    slot(0,{...single,refs:['item:']}),slot(0,{...single,refs:['1d20+100']}),
    slot(0,{...single,refs:['action:ok\nbad']}),slot(0,{...single,label:'技'.repeat(33)}),
    slot(0,{...single,operation:{type:'item.consume'}}),slot(0,null,{...single,expression:'2d6'}),
    bars([bar('hp'),bar('hp')]),bars([bar('resource:x'),bar('hp')]),bars([bar('hp','#aa88ff',false)]),
    bars([bar('hp','#aa88ff',true,false)]),bars([bar('hp','#abc;background:red')]),
    bars([bar('slot:mage:3','#123456',1)]),bars([bar('inventory:x')]),bars([{...bar('hp'),current:100}]),
    bars(Array.from({length:HUD_BAR_LIMIT+1},(_,i)=>bar('resource:'+i))),
  ];
  for (const op of bad) assert.equal(validHudLayoutOperation(op),false,JSON.stringify(op));
});

for (const rule of [pf,ih]) {
  test(`${rule.id} saves each shortcut separately, protects concurrent edits and keeps old pins and macros`,()=>{
    const actor=actorFor(rule);
    const pins=['skill:old'],macros=[{label:'旧宏',formula:'1d6'}];
    commit(rule,actor,{type:'hud.setPins',pins});
    commit(rule,actor,{type:'hud.setMacros',macros});
    const before=structuredClone(actor);
    const add=slot(0,single);
    assert.deepEqual(previewActorOperation(actor,add,{ruleset:rule}).preview.system.hudSlots,[single,null,null,null]);
    assert.deepEqual(actor,before);
    const second={type:'group',label:'探索',refs:['skill:old','primary']};
    commit(rule,actor,slot(3,second));
    commit(rule,actor,add);
    const saved=structuredClone(actor);
    assert.equal(operate(rule,actor,slot(0,second)).blocked,'document_field_conflict');
    assert.equal(operate(rule,actor,slot(4,single)).blocked,'invalid_hud_operation');
    assert.deepEqual(actor,saved);
    const restored=normalizeActorDocument(JSON.parse(JSON.stringify(actor)),{ruleset:rule});
    assert.deepEqual(restored.system.hudSlots,[single,null,null,second]);
    assert.deepEqual(restored.system.hudMacros,macros);
    assert.deepEqual(restored.system.hudPins,pins);
    const specials=pageFor(modelFor(rule,restored),'special',{filter:'快捷宏'});
    assert.equal(specials.visible[0].name,macros[0].label);
    commit(rule,restored,slot(0,null,single));
    assert.deepEqual(restored.system.hudSlots,[null,null,null,second]);
  });

  test(`${rule.id} meter preferences change color and visibility without copying or overwriting runtime pools`,()=>{
    const actor=actorFor(rule);
    const energy=()=>resourceMeters(actor,project(rule,actor)).find(m=>m.id==='resource:qi');
    commit(rule,actor,custom);
    assert.equal(energy().hud,false);
    assert.equal(energy().color,'#ee9988');
    assert.equal(operate(rule,actor,custom).blocked,'duplicate_resource_id');
    assert.equal(operate(rule,actor,{...custom,resourceId:'hp'}).blocked,'reserved_resource_id');
    const pools=structuredClone(actor.system.runtime);
    const entries=[bar('hp','#60dd87'),bar('resource:qi','#1177ff',false,true)];
    commit(rule,actor,bars(entries));
    assert.deepEqual(actor.system.runtime,pools);
    assert.equal(operate(rule,actor,bars([])).blocked,'document_field_conflict');
    assert.equal(operate(rule,actor,bars([{...bar('hp'),max:100}],entries)).blocked,'invalid_hud_operation');
    assert.deepEqual(actor.system.hudBars,entries);
    assert.equal(energy().sheet,false);
    assert.equal(energy().hud,true);
    assert.equal(energy().color,'#1177ff');
    for (const [amount,value] of [[-1,5],[8,9],[-12,0]]) {
      commit(rule,actor,{type:'resource.customDelta',resourceId:'qi',amount});
      assert.equal(energy().current,value);
      assert.equal(energy().max,9);
    }
    commit(rule,actor,{type:'resource.remove-custom',resourceId:'qi'});
    assert.equal(energy(),undefined);
    assert.deepEqual(actor.system.hudBars,entries.slice(0,1));
  });
}

test('zero health is always first, with no duplicate legacy HP resource or division by zero',()=>{
  const meters=resourceMeters({}, {health:{current:0,max:0},resources:[
    {id:'hp',name:'旧生命值',current:22,max:22},{id:'broken',current:Infinity,max:7}]});
  assert.deepEqual(meters.map(r=>[r.id,r.current,r.hud,r.sheet]),[['hp',0,true,true]]);
  assert.match(meterMarkup(meters[0],String,'meter'),/width:0%/);
});

test('native meters remain available on a blank infinite horror form without inventing starting points',()=>{
  const actor=actorFor(ih);
  const form=actor.system.forms[0];
  form.healthBase={baseMax:0};
  form.resourceBases={stamina:{id:'stamina',name:'精力',baseMax:0},willpower:{id:'willpower',name:'意志力',baseMax:0}};
  actor.system.runtime.resources={};
  const meters=resourceMeters(actor,project(ih,actor));
  assert.deepEqual(meters.filter(r=>r.hud && r.sheet).map(r=>[r.id,r.current,r.max]),
    [['hp',0,0],['resource:stamina',0,0],['resource:willpower',0,0]]);
});

test('a built-in PF1e pool remains linked when its position changes and cannot be shadowed by a custom pool',()=>{
  const actor=actorFor(pf);
  actor.system.resources=[{id:'arcane',name:'奥能力池',max:7}];
  commit(pf,actor,custom);
  assert.equal(operate(pf,actor,{...custom,resourceId:'arcane'}).blocked,'reserved_resource_id');
  commit(pf,actor,bars([bar('resource:qi'),bar('resource:arcane','#d68de9')]));
  commit(pf,actor,{type:'resource.step',resourceId:'arcane',amount:-1});
  const meters=modelFor(pf,actor).meters;
  assert.deepEqual(meters.map(r=>r.id),['hp','resource:qi','resource:arcane']);
  assert.equal(meters[1].current,6);
  assert.deepEqual([meters[2].current,meters[2].max,meters[2].color],[6,7,'#d68de9']);
});

function survivor() {
  const actor=actorFor(ih), {forms,runtime}=actor.system;
  const base=forms[0];
  base.name='常态';
  base.healthBase={baseMax:14};
  runtime.health.current=12;
  base.resourceBases={stamina:{id:'stamina',name:'精力',baseMax:16},willpower:{id:'willpower',name:'意志力',baseMax:7}};
  runtime.resources={stamina:{current:10,maxOverride:null,policy:'preserve'},willpower:{current:5,maxOverride:null,policy:'preserve'}};
  base.checks.skills=[
    {id:'move',name:'运动',level:4,bonus:1,checkValue:5,total:9,specialties:'攀爬'},
    {id:'look',name:'调查',level:3,checkValue:3},
  ];
  const second=structuredClone(base);
  second.id='second';
  second.name='解放';
  second.healthBase.baseMax=18;
  second.checks.skills=[{...base.checks.skills[0],checkValue:6}];
  forms.push(second);
  actor.system.actions=pack('actions',ih);
  commit(ih,actor,custom);
  return actor;
}

test('switching battle presentation follows the rule descriptor, even if imported data still carries ranks',()=>{
  const actor=survivor();
  const derived=project(ih,actor);
  derived.spellcasting={sources:[{id:'previous',name:'旧来源',spellSlots:[{level:3,max:2,current:1}]}]};
  const groups={spells:[{...actor.system.actions[0],spellLevel:3}]};
  const ruleset={...ih,catalogue:{...ih.catalogue,compendium:{...ih.catalogue.compendium,
    battle:{unranked:true,spellTab:'奇术',spellLabel:'心灵奇术',spellHint:'不分环位'}}}};
  const model=battleModel({actor,derived},{ruleset},{groups});
  const page=pageFor(model,'spells',{sourceId:'previous',filter:'3'});
  assert.equal(model.spellTab,'奇术');
  assert.equal(model.spellHint,'不分环位');
  assert.deepEqual([page.filter,page.sourceId,page.filters,page.sources],['','',[],[]]);
  assert.equal(page.visible[0].type,'心灵奇术');
  assert.equal(page.visible[0].level,null);
  assert.ok(!model.meters.some(r=>r.id.startsWith('slot:')));
  assert.equal(modelFor(pf,actorFor(pf)).spellLabel,'法术');
});

test('Horror retains health above independent energy pools and recomputes configured checks on form and resource changes',()=>{
  const actor=survivor();
  assert.equal(operate(ih,actor,{...custom,resourceId:'stamina'}).blocked,'reserved_resource_id');
  const order=[bar('hp'),bar('resource:willpower','#ba6fe2'),bar('resource:stamina','#80c1f2'),bar('resource:qi','#ebab47')];
  commit(ih,actor,bars(order));
  const read=()=>modelFor(ih,actor);
  assert.deepEqual(read().meters.filter(m=>m.hud).map(r=>[r.name,r.current,r.max]),[
    ['生命值',12,14],['意志力',5,7],['精力',10,16],['内力',6,9],
  ]);
  const burst=pageFor(read(),'spells');
  assert.deepEqual(burst.filters,[]);
  assert.equal(burst.visible[0].name,'爆燃冲击');
  assert.equal(burst.visible[0].level,null);
  const script=parseCondition('形态("解放") || 资源("内力") >= 5 ? 检定("运动") : 检定("调查")',read(),'探索');
  assert.equal(script.match,'any');
  assert.deepEqual(parseCondition(formatCondition(script,read()),read(),'探索'),script);
  commit(ih,actor,slot(2,script));
  const trial=()=>read().byRef.get('script:2').trial;
  const saved=structuredClone(actor);
  assert.equal(trial().expression,'5d10');
  assert.deepEqual(actor,saved);
  commit(ih,actor,{type:'resource.customDelta',resourceId:'qi',amount:-2});
  assert.equal(trial().expression,'3d10');
  const original=actor.system.currentFormId;
  commit(ih,actor,{type:'variant.set',variantId:'second',expectedValue:original});
  assert.equal(read().meters[0].max,18);
  assert.equal(trial().expression,'6d10');
  assert.equal(read().byRef.get('form:second').blocked,'当前形态');
  assert.ok(read().byRef.get('skill:investigation').blocked);
  assert.ok(trialCondition({...script,then:script.otherwise},read()).error);
  assert.deepEqual(actor.system.hudBars,order);
  assert.equal(operate(ih,actor,{type:'variant.set',variantId:original,expectedValue:original}).blocked,'document_field_conflict');
});

test('PF1e scripts select only eligible actor checks, and an unresolved status cannot count as absent',()=>{
  const actor=actorFor(pf);
  actor.system.attributes.str=16;
  const invisible={id:'effect-1',definitionId:'pf1e-invisible',name:'隐形'};
  const read=(statuses=[],resolved=true)=>modelFor(pf,actor,{status:{definitions:pf.statuses.definitions,statuses,resolved}});
  const before=structuredClone(actor);
  const m=read();
  assert.equal(m.byRef.get('ability:str').roll.expression,'1d20+3');
  assert.equal(m.byRef.get('skill:climb').roll.expression,'1d20+3');
  assert.equal(m.byRef.get('save:will').name,'意志');
  assert.ok(m.byRef.get('skill:disableDevice').blocked);
  assert.equal(m.options.check.some(c=>c.id==='skill:disableDevice'),false);
  const script=parseCondition('状态("隐形") && 资源("生命值") != 0 ? 检定("隐匿") : 检定("攀爬")',m);
  assert.equal(script.then,'skill:stealth');
  assert.deepEqual(parseCondition(formatCondition(script,m),m),script);
  assert.equal(trialCondition(script,read([invisible])).target.ref,'skill:stealth');
  assert.equal(trialCondition(script,read([{...invisible,enabled:false}])).target.ref,'skill:climb');
  assert.equal(trialCondition(script,m).expression,'1d20+3');
  assert.ok(trialCondition(script,read([],false)).error);
  assert.ok(trialCondition({...script,otherwise:'skill:disableDevice'},m).error);
  assert.ok(trialCondition({...script,otherwise:'skill:deleted'},m).error);
  assert.ok(trialCondition({...script,conditions:[{field:'resource',id:'resource:gone',op:'>',value:0}]},m).error);
  assert.deepEqual(actor,before);
});

test('script syntax rejects untrusted input, ambiguous names, invalid branches, and excess conditions',()=>{
  const model=modelFor(pf,actorFor(pf));
  const condition='!状态("隐形")', branch=' ? 检定("力量") : 检定("反射")';
  const check=parseCondition(condition+branch,model);
  assert.equal(check.conditions[0].op,'not');
  assert.equal(check.then,'ability:str');
  assert.equal(check.otherwise,'save:ref');
  const repeat=n=>Array(n).fill(condition).join(' && ')+branch;
  assert.equal(parseCondition(repeat(HUD_CONDITION_LIMIT),model).conditions.length,HUD_CONDITION_LIMIT);
  for (const invalid of [
    'globalThis.run()'+branch,condition+branch+'; run()',condition+' ? 检定("4d6") : 检定("力量")',
    condition+' ? 攻击("长剑") : 检定("力量")',condition+' ? 检定("解除装置") : 检定("力量")',
    '资源("生命值") >= Infinity'+branch, condition+' && '+condition+' || '+condition+branch,
    repeat(HUD_CONDITION_LIMIT+1),'状态("'+ 'x'.repeat(2001)+'")'+branch,
  ]) assert.throws(()=>parseCondition(invalid,model));
  assert.equal(normalizeHudSlot({...check,then:'action:attack'}),null);
  assert.equal(normalizeHudSlot({...check,conditions:[{...check.conditions[0],op:'>'}]}),null);
  assert.equal(normalizeHudSlot({...check,conditions:[{field:'resource',id:'hp',op:'>=',value:NaN}]}),null);
  model.options.status.push({id:'other',name:'隐形',active:false});
  assert.throws(()=>parseCondition(condition+branch,model),/唯一/);
  assert.deepEqual(parseCondition(formatCondition(check,model),model),check);
});

const fire='chm-spell-火球术',haste='chm-spell-加速术',frost='pf1e-ray-of-frost';
const spellsApi={ruleset:pf,actions:{quickSpell:(item,casting)=>isSupportedSpell(item,pf)
  ? (casting?describeLearnedSpell(item,casting,pf):spellAutomation(item.id,pf)) : null}};

function caster(t) {
  const actor=actorFor(pf);
  const previous=[...pf1eSpellEntries()];
  const list=[...pack('spells'),...pack('spells-extended-crb')];
  registerPf1eSpells(list);
  t.after(()=>registerPf1eSpells(previous));
  const known=[fire,'chm-spell-闪电束','chm-spell-飞行术',haste,'chm-spell-解除魔法',
    'pf1e-spell-arcane-sight','pf1e-spell-stinking-cloud','pf1e-spell-flame-arrow','pf1e-spell-blink',
    'pf1e-spell-magic-weapon-greater','pf1e-spell-slow',frost];
  actor.system.actions=[...known,'chm-spell-蛛网术'].map(id=>list.find(s=>s.id===id));
  const source=(id,name,level,spellbook,remaining)=>({
    id,classId:id,name,casterLevel:level,progressionLevel:level,spellbook,
    spellSlots:{0:4,1:5,2:4,3:remaining},preparedSlots:[{id:'prepared-'+id,spellId:fire,level:3}],
  });
  actor.system.spellcasting={sources:[
    source('magus','魔战士',7,known,2),source('wizard','法师',5,[fire],1),
    source('arcanist','奥能师',7,[fire],3),
    {id:'summoner',name:'召唤师',classId:'summoner',casterLevel:4,knownSpellIds:[haste],spellSlots:{2:2}},
  ]};
  return normalizeActorDocument(actor,{ruleset:pf});
}

test('PF1e filters by the selected spell list and rank, pages before preview, and never spends during search',t=>{
  const actor=caster(t);
  const before=structuredClone(actor);
  const model=modelFor(pf,actor);
  const list=(state,size=8)=>pageFor(model,'spells',{sourceId:'magus',filter:'3',...state},size,spellsApi);
  const first=list(),second=list({page:1});
  assert.deepEqual([first.total,first.pages,first.visible.length,second.visible.length],[11,2,8,3]);
  assert.equal(new Set([...first.visible,...second.visible].map(row=>row.ref)).size,11);
  assert.equal(first.filters.find(f=>f.id==='3').remaining,'2/2');
  assert.equal(first.filters.find(f=>f.id==='0').remaining,'');
  assert.equal(first.visible[0].castingSourceId,'magus');
  assert.deepEqual(first.visible[0].info.damage,['7d6']);
  assert.equal(first.visible[0].count,1);
  assert.equal(first.visible[1].count,0);
  assert.match(first.visible[1].resource,/未准备/);
  const narrow=list({},pageSize(390));
  assert.ok(narrow.visible.length<first.visible.length && narrow.pages>first.pages);
  const search=list({page:1,query:' 火球 '});
  assert.equal(search.page,0);
  assert.deepEqual(search.visible.map(row=>row.ref),['action:'+fire]);
  const wizard=list({sourceId:'wizard'});
  assert.equal(wizard.filters.find(f=>f.id==='3').remaining,'1/1');
  assert.equal(wizard.visible[0].castingSourceId,'wizard');
  assert.deepEqual(wizard.visible[0].info.damage,['5d6']);
  const hybrid=list({sourceId:'arcanist'}).visible[0];
  assert.equal(hybrid.info.prepared,1);
  assert.equal(hybrid.count,3);
  const summon=list({sourceId:'summoner',filter:'2'}).visible[0];
  assert.equal(summon.ref,'action:'+haste);
  assert.equal(summon.level,2);
  assert.equal(summon.count,2);
  assert.equal(first.visible.find(r=>r.ref===summon.ref).level,3);
  assert.match(list({sourceId:'other',filter:''}).visible[0].blocked,/登记/);
  assert.deepEqual(actor,before);
});

test('PF1e distinguishes an unprepared cantrip from unlimited use and links only requested slot meters',t=>{
  const actor=caster(t);
  const cantrip=()=>pageFor(modelFor(pf,actor),'spells',{sourceId:'magus',filter:'0'},8,spellsApi).visible[0];
  assert.equal(cantrip().count,0);
  assert.match(cantrip().resource,/未准备/);
  actor.system.spellcasting.sources[0].preparedSlots.push({id:'ice',spellId:frost,level:0});
  assert.equal(cantrip().count,'∞');
  assert.match(cantrip().resource,/不限次数/);
  assert.ok(!modelFor(pf,actor).meters.some(r=>r.id.startsWith('slot:') && (r.sheet || r.hud)));
  commit(pf,actor,bars([bar('slot:magus:3','#cc99ff',true,false),bar('slot:wizard:3','#9873ab',false,true)]));
  const read=()=>modelFor(pf,actor).meters.filter(m=>m.id.startsWith('slot:') && (m.sheet || m.hud));
  assert.deepEqual(read().map(r=>[r.id,r.current,r.sheet,r.hud]),[
    ['slot:magus:3',2,true,false],['slot:wizard:3',1,false,true],
  ]);
  actor.system.spellcasting.sources[1].spellSlots[3].current=0;
  assert.deepEqual(read().map(m=>m.current),[2,0]);
  const spent=pageFor(modelFor(pf,actor),'spells',{sourceId:'wizard',filter:'3'},8,spellsApi);
  assert.equal(spent.visible[0].count,0);
  assert.match(spent.visible[0].resource,/已用尽/);
});

test('PF1e active and inactive passives stay distinct from attacks, inventory, favorites and legacy pins',()=>{
  const actor=actorFor(pf);
  actor.system.actions=pack('actions').filter(a=>['pf1e-longsword','pf1e-longbow'].includes(a.id));
  actor.system.skills=[{id:'disable_device',name:'解除装置',ability:'dex',ranks:1}];
  actor.system.features=pack('features').filter(r=>['preset-power-attack','preset-dodge','chm-trait-无畏者'].includes(r.id));
  actor.system.features.push({id:'magus-1-1',name:'奥能力池',category:'classFeature'});
  actor.system.inventory=pack('items').filter(r=>['preset-potion-clw','preset-wand-clw'].includes(r.id));
  actor.system.inventory.find(r=>r.id==='preset-potion-clw').quantity=0;
  commit(pf,actor,{type:'hud.setPins',pins:['skill:disable_device','pf1e-longsword']});
  const skill=modelFor(pf,actor).byRef.get('skill:disableDevice');
  const m=modelFor(pf,actor,{favorites:[skillFavorite(pf,actor,skill.item)]});
  const refs=(tab,filter)=>pageFor(m,tab,{filter}).visible.map(r=>r.ref);
  assert.deepEqual(refs('attack','远程'),['action:pf1e-longbow']);
  assert.ok(refs('attack','近战').includes('primary'));
  assert.deepEqual(refs('passive','职业特性'),['feature:magus-1-1']);
  assert.deepEqual(refs('passive','背景'),['feature:chm-trait-无畏者']);
  assert.equal(m.byRef.get('feature:preset-power-attack').tone,'off');
  assert.equal(m.byRef.get('feature:preset-dodge').tone,'on');
  assert.deepEqual(refs('special','置顶'),[skill.ref,'action:pf1e-longsword']);
  assert.deepEqual(refs('special','收藏'),[skill.ref]);
  assert.equal(m.byRef.get('item:preset-wand-clw').count,50);
  assert.ok(m.byRef.get('item:preset-potion-clw').blocked);
});

test('a mixed group reorders by stable reference, handles missing entries and defers ambiguous spell sources',t=>{
  const actor=caster(t);
  const refs=['primary','action:'+fire,'skill:climb','script:2','item:old'];
  const group={type:'group',label:'常用',refs};
  commit(pf,actor,slot(2,parseCondition('状态("隐形") ? 检定("隐匿") : 检定("察觉")',modelFor(pf,actor))));
  commit(pf,actor,slot(0,group));
  const moved=insertReference(refs,'skill:climb','primary');
  assert.deepEqual(moved,['skill:climb','primary','action:'+fire,'script:2','item:old']);
  assert.deepEqual(insertReference(moved,'skill:climb','skill:climb'),moved);
  assert.equal(refs[0],'primary');
  commit(pf,actor,slot(0,{...group,refs:moved},group));
  const model=modelFor(pf,actor);
  const open=(state={})=>pageFor(model,'group:0',state,4,spellsApi);
  assert.deepEqual(open().visible.map(r=>r.ref),moved.slice(0,4));
  assert.equal(open().visible[2].castingSourceId,undefined);
  assert.equal(open().visible[3].trial.target.ref,'skill:perception');
  assert.ok(open({page:1}).visible[0].blocked);
  assert.equal(open({page:1}).canAdd,true);
  assert.equal(open({query:'常见'}).canAdd,false);
  commit(pf,actor,slot(0,null,{...group,refs:moved}));
  assert.equal(pageFor(modelFor(pf,actor),'group:0').tab,'attack');
});

test('old shortcuts resolve exact skill ids first and round-trip groups, scripts, pins and rollback without rewriting owners',async t=>{
  const actor=actorFor(pf);
  const old='skill:knowledge_arcana',current='skill:knowledgeArcana';
  actor.system.skills=[
    {id:'knowledgeArcana',name:'知识（奥秘）',ability:'int',ranks:2},
    {id:'craft-a',name:'手艺（木工）',ability:'int',ranks:1},
    {id:'craft-b',name:'手艺（木工）',ability:'int',ranks:3},
  ];
  actor.system.hudPins=[old,'skill:craft-b',current,'skill:craft-a'];
  const group={type:'group',label:'常用',refs:[old,'skill:craft-b','skill:craft-a']};
  const script={type:'check',label:'判断',match:'all',conditions:[{field:'resource',id:'hp',op:'>=',value:0}],
    then:old,otherwise:'skill:craft-b'};
  actor.system.hudSlots=[{type:'single',refs:[old],label:'奥秘'},group,script,null];
  const saved=structuredClone(actor);
  const model=modelFor(pf,actor);
  assert.deepEqual(model.pinned.map(r=>r.ref),[current,'skill:craft-b','skill:craft-a']);
  assert.deepEqual(model.pinned[0].pinIds,[old,current]);
  assert.equal(pinCandidate({ruleset:pf,item:{},skill:{id:'knowledgeArcana'},view:{reader:{derived:project(pf,actor)}}},{actor}),old);
  const rows=pageFor(model,'group:1').visible;
  assert.deepEqual(rows.map(r=>r.roll.expression),['1d20+2','1d20+3','1d20+1']);
  assert.equal(trialCondition(script,model).target.ref,current);
  assert.equal(parseCondition(formatCondition(script,model),model).then,current);
  const deck=await testDeck(t,actor,{ruleset:pf});
  deck.press(0);
  deck.press(2);
  assert.deepEqual(deck.rolls.map(r=>r.expression),['1d20+2','1d20+2']);
  assert.deepEqual(actor,saved);
  const next=shortcutEdit(model,1,{...model.slots[1],refs:[...model.slots[1].refs].reverse()});
  assert.deepEqual(next.before,group);
  assert.deepEqual(next.slot.refs,['skill:craft-a','skill:craft-b',old]);
  assert.equal(shortcutEdit(model,2,{...model.slots[2],label:'改名'}).slot.then,old);
  commit(pf,actor,next);
  assert.equal(operate(pf,actor,next).blocked,'document_field_conflict');
  const restored=normalizeActorDocument(JSON.parse(JSON.stringify(actor)),{ruleset:pf});
  assert.deepEqual(restored.system.hudSlots[1],next.slot);
  assert.deepEqual(restored.system.hudSlots[2],script);
  commit(pf,restored,slot(1,group,next.slot));
  assert.deepEqual(restored.system.hudSlots,saved.system.hudSlots);
  assert.deepEqual(restored.system.hudPins,saved.system.hudPins);

  // If the original and canonical ids both exist, keep the two independent
  // checks and their own source totals, even if both have the same label.
  restored.system.skills.unshift({id:'knowledge_arcana',name:'知识（奥秘）',ability:'int',ranks:4});
  const both=modelFor(pf,restored);
  assert.equal(both.slots[0].refs[0],old);
  assert.equal(both.byRef.get('script:2').trial.target.ref,old);
  assert.equal(both.byRef.get(old).roll.expression,'1d20+4');
  assert.equal(both.byRef.get(current).roll.expression,'1d20+2');
  assert.deepEqual(both.pinned.map(r=>r.ref),saved.system.hudPins);
});

test('shortcut aliases never grant a missing spell, another resource kind or an untrained check',async t=>{
  const actor=caster(t);
  actor.system.hudPins=['pf1e-fireball'];
  const refs=['action:pf1e-fireball','item:pf1e-fireball','skill:disable_device','action:pf1e-hold-person'];
  actor.system.hudSlots=[{type:'group',label:'引用',refs},{type:'single',label:'未受训',refs:[refs[2]]}];
  const before=structuredClone(actor);
  const model=modelFor(pf,actor);
  const rows=pageFor(model,'group:0',{},8,spellsApi).visible;
  assert.equal(rows[0].ref,'action:'+fire);
  assert.equal(model.pinned[0],model.byRef.get('action:'+fire));
  assert.equal(rows[1].type,'缺少引用');
  assert.match(rows[2].blocked,/受训|投入/);
  assert.equal(rows[3].type,'缺少引用');
  const deck=await testDeck(t,actor,spellsApi);
  deck.press(1);
  assert.equal(deck.rolls.length,0);
  assert.equal(deck.calls.length,0);
  assert.match(deck.warnings[0],/受训|投入/);
  assert.deepEqual(actor,before);
});

test('library drops bind only an attached HUD and resolve owned rows by category without granting them',()=>{
  const actor=actorFor(pf);
  actor.system.actions=pack('actions').filter(r=>r.id==='pf1e-longsword');
  actor.system.skills=[{id:'disable_device',name:'解除装置',ability:'dex',ranks:1}];
  const before=structuredClone(actor);
  const model=modelFor(pf,actor);
  const root={},button={dataset:{bdCustom:'3'},closest:s=>s==='[data-combat-hud]'?root:null};
  const target={closest:s=>s==='[data-bd-custom]'?button:null};
  assert.equal(shortcutTarget(target),null);
  const calls=[];
  const remove=bindShortcutDrop(root,(row,i,commit)=>{
    calls.push([i,commit]);
    return referenceForLibraryRow(model,row,pf)?.ref || null;
  });
  const drop=shortcutTarget(target);
  assert.equal(drop({category:'skills',id:'climb'}),null);
  assert.equal(drop({category:'spells',id:fire}),null);
  assert.equal(drop({category:'items',id:'pf1e-longsword'}),null);
  assert.equal(drop({category:'actions',id:'pf1e-longsword'}),'action:pf1e-longsword');
  assert.equal(drop({category:'skills',id:'disableDevice'},true),'skill:disableDevice');
  assert.deepEqual(calls.at(-1),[3,true]);
  remove();
  assert.equal(shortcutTarget(target),null);
  assert.deepEqual(actor,before);
});

test('primary ranged attacks use equipped item art and match owned legacy weapons by canonical library ID',async()=>{
  const {PF1E_ITEM_PRESETS}=await import('../src/rulesets/pf1e/ui-config.js');
  const {INFINITE_HORROR_ITEM_PRESETS}=await import('../src/rulesets/infinite-horror/ui-config.js');
  for (const [ruleset,items,id,artId] of [
    [pf,PF1E_ITEM_PRESETS,'preset-longbow','gear-chm-weapon-长弓'],
    [ih,INFINITE_HORROR_ITEM_PRESETS,'preset-ih-pistol','preset-ih-pistol']
  ]) {
    const item=items.find(row=>row.id===id);
    for (const attackType of ['ranged','ranged_touch']) {
      const input=actorFor(ruleset);
      const icon='resource:icon.skills.climb';
      input.system.inventory=[{...item,weapon:{...item.weapon,attackType},quantity:1,isPrimary:true,equipped:true,icon}];
      const actor=normalizeActorDocument(input,{ruleset});
      const before=structuredClone(actor);
      const model=modelFor(ruleset,actor);
      const row=model.byRef.get('primary');
      assert.equal(row.item.check.attackType,attackType);
      assert.equal(row.item._weaponItemId,id);
      assert.deepEqual([row.category,row.artId,row.icon,row.type],['items',artId,icon,'远程']);
      const page=pageFor(model,'attack',{filter:'远程'});
      assert.equal(page.filter,'远程');
      assert.ok(page.visible.includes(row));
      assert.equal(referenceForLibraryRow(model,{category:'items',id:artId},ruleset)?.ref,'item:'+id);
      assert.deepEqual(actor,before);
    }
  }
});

test('a full last shortcut page never creates an extra page for the add button',()=>{
  for (const size of [pageSize(390),pageSize(1200)]) {
    for (const pages of [1,2]) {
      const actor=actorFor(pf);
      const refs=modelFor(pf,actor).rows.filter(r=>r.roll).slice(0,pages*size).map(r=>r.ref);
      assert.equal(refs.length,pages*size);
      commit(pf,actor,slot(0,{type:'group',label:'常用检定',refs}));
      const last=pageFor(modelFor(pf,actor),'group:0',{page:99},size);
      assert.equal(last.pages,pages);
      assert.equal(last.page,pages-1);
      assert.deepEqual(last.visible.map(r=>r.ref),refs.slice(-size));
      assert.equal(last.canAdd,false);
    }
  }
});

for (const ruleset of [pf,ih]) {
  test(`${ruleset.id} steps respect both bounds, preserve above-cap balances and allow uncapped counters`,()=>{
    const actor=ruleset===ih?survivor():actorFor(pf);
    if (ruleset===pf) {
      actor.system.resources=[{id:'arcane',name:'奥能力池',max:7}];
      commit(pf,actor,custom);
    }
    const builtIn=ruleset===pf?'arcane':'willpower';
    for (const [resourceId,type] of [[builtIn,'resource.step'],['qi','resource.customDelta']]) {
      const meter=()=>resourceMeters(actor,project(ruleset,actor)).find(m=>m.id==='resource:'+resourceId);
      const {max}=meter();
      const step=amount=>operate(ruleset,actor,{type,resourceId,amount});
      step(max);
      step(1);
      assert.equal(meter().current,max);
      step(-2*max);
      step(-1);
      assert.equal(meter().current,0);
      commit(ruleset,actor,{type:'resource.set-current',resourceId,value:max+4});
      assert.equal(meter().current,max+4);
      step(1);
      assert.equal(meter().current,max+4);
      step(-1);
      assert.equal(meter().current,max+3);
      assert.match(meterMarkup(meter(),String,'meter'),/width:100%/);
      commit(ruleset,actor,{type:'resource.set-max',resourceId,value:0});
      step(6);
      assert.deepEqual([meter().current,meter().max],[max+9,0]);
    }
  });

  test(`${ruleset.id} uses effective values to cap successive steps without persisting the status bonus`,()=>{
    const actor=actorFor(ruleset);
    commit(ruleset,actor,custom);
    const context={ruleset,effects:[{id:'bonus',changes:[{target:'system.resources.qi.current',mode:'add',value:2}]}]};
    const value=options=>deriveActorDocument(actor,options).resources.find(r=>r.id==='qi').current;
    const step=amount=>performActorOperation(actor,{type:'resource.customDelta',resourceId:'qi',amount},context);
    assert.equal(value(context),8);
    step(5);
    step(1);
    assert.deepEqual([value(context),value({ruleset})],[9,7]);
    step(-1);
    assert.deepEqual([value(context),value({ruleset})],[8,6]);
  });
}

test('small resource thresholds round-trip as exponents and retain finite magnitude checks',()=>{
  const model=modelFor(pf,actorFor(pf));
  const read=value=>parseCondition(`资源("生命值") > ${value} ? 检定("力量") : 检定("敏捷")`,model);
  for (const value of ['0.0000001','-0.000000001']) {
    const script=read(value);
    assert.equal(script.conditions[0].value,Number(value));
    assert.deepEqual(parseCondition(formatCondition(script,model),model),script);
  }
  for (const value of ['1e999','-1e10','1e','1e-7 + 1']) assert.throws(()=>read(value));
});

// Drive the real deck dispatcher with in-memory actor selection and observable
// action/roll callbacks. No browser, world writes, or random dice are needed.
async function testDeck(t,actor,api) {
  const {createBattleDeck}=await import('../src/ui/battle/controller.js');
  const {ruleset}=api;
  const calls=[],rolls=[],warnings=[],pins=[],writes=[];
  const root={style:{setProperty(){}}};
  let target={actor,derived:project(ruleset,actor),token:{id:'token-a'},tokenId:'token-a',scope:'encounter',gm:true};
  const render=()=>deck.paint(target,false,null,1200);
  const deck=createBattleDeck({
    root,doc:{},win:{innerWidth:1400},render,live:()=>target,
    api:{...api,dice:{roll:spec=>rolls.push(spec)},setStatus:message=>warnings.push(message)},
    activate:(_,item,source)=>calls.push([item.id,source]),
    pin:id=>pins.push(id),apply:(_,op)=>writes.push(op),
    prepare:({actor,derived})=>{
      const groups=defaultExtractItemsBySource(actor,derived,[{source:'actions',filter:{splitWeapons:true}},{source:'spells'}],null,ruleset);
      return {groups,primary:resolvePrimaryWeaponAction(actor,{ruleset,itemsBySource:groups})};
    },
  });
  t.after(()=>deck.destroy());
  render();
  const click=dataset=>deck.click({target:{closest:()=>({dataset})}},target);
  return {calls,rolls,warnings,pins,writes,root,click,render,context:deck.context,
    select:patch=>{target={...target,...patch}},press:index=>click({bdCustom:String(index)})};
}

test('single and grouped spell shortcuts agree on unlisted, unique and ambiguous casting sources',async t=>{
  const actor=caster(t);
  const refs=['action:chm-spell-蛛网术','action:'+frost,'action:'+fire];
  refs.forEach((ref,i)=>commit(pf,actor,slot(i,{type:'single',label:'法术'+i,refs:[ref]})));
  commit(pf,actor,slot(3,{type:'group',label:'法术合集',refs}));
  const before=structuredClone(actor);
  const group=pageFor(modelFor(pf,actor),'group:3',{},8,spellsApi).visible;
  assert.match(group[0].blocked,/登记施法来源/);
  assert.equal(group[1].castingSourceId,'magus');
  assert.equal(group[2].castingSourceId,undefined);
  const deck=await testDeck(t,actor,spellsApi);
  deck.press(0);
  assert.deepEqual(deck.warnings,[group[0].blocked]);
  assert.deepEqual(deck.calls,[]);
  deck.press(1);
  deck.press(2);
  assert.deepEqual(deck.calls,[[frost,'magus'],[fire,undefined]]);
  assert.deepEqual(actor,before);
});

test('live script clicks recheck energy and stop on a stale token, role, form or missing reference',async t=>{
  const actor=survivor();
  const script=parseCondition('资源("内力") >= 5 ? 检定("运动") : 检定("调查")',modelFor(ih,actor));
  commit(ih,actor,slot(0,script));
  const deck=await testDeck(t,actor,{ruleset:ih});
  const refresh=()=>deck.select({derived:project(ih,actor)});
  deck.press(0);
  commit(ih,actor,{type:'resource.customDelta',resourceId:'qi',amount:-2});
  refresh();
  deck.press(0);
  assert.deepEqual(deck.rolls.map(r=>[r.expression,r.actorId,r.tokenId]),[
    ['5d10',actor.id,'token-a'],['3d10',actor.id,'token-a']]);
  deck.select({tokenId:'token-b',token:{id:'token-b'}});
  deck.press(0);
  deck.select({gm:false});
  deck.press(0);
  commit(ih,actor,{type:'variant.set',variantId:'second',expectedValue:actor.system.currentFormId});
  refresh();
  deck.press(0);
  assert.equal(deck.rolls.length,2);
  assert.equal(deck.warnings.length,0);
  deck.press(0);
  assert.equal(deck.warnings.length,1);
  commit(ih,actor,{type:'resource.remove-custom',resourceId:'qi'});
  refresh();
  deck.press(0);
  assert.match(deck.warnings.at(-1),/缺少指定的资源/);
  assert.equal(deck.rolls.length,2);
  assert.deepEqual(deck.calls,[]);
});

test('context-menu pins respect the rendered reference and stop after changing actor on the same token',async t=>{
  const actor=survivor();
  const deck=await testDeck(t,actor,{ruleset:ih});
  deck.click({hudTab:'special'});
  const page=pageFor(modelFor(ih,actor),'special');
  const index=page.visible.findIndex(row=>row.ref==='skill:athletics');
  assert.ok(index>=0);
  const pin=ref=>deck.context({preventDefault(){},target:{
    closest:selector=>selector==='[data-bd-row]'?{dataset:{bdRow:String(index),ref}}:null,
  }});
  pin('skill:athletics');
  assert.deepEqual(deck.pins,['skill:move']);
  pin('skill:investigation');
  assert.equal(deck.pins.length,1);
  const other=actorFor(ih);
  other.id='other';
  deck.select({actor:other,derived:project(ih,other)});
  pin('skill:athletics');
  assert.deepEqual(deck.pins,['skill:move']);
});

test('a drop cannot follow a repainted shortcut bar to a different actor or independent token',async t=>{
  const actor=actorFor(pf);
  actor.system.actions=pack('actions').filter(r=>r.id==='pf1e-longsword');
  const deck=await testDeck(t,actor,{ruleset:pf});
  const doc={querySelector:()=>deck.root};
  const row={rulesetId:pf.id,category:'actions',id:'pf1e-longsword'};
  const button={dataset:{bdCustom:'0'},closest:()=>deck.root};
  const owner=shortcutOwner(doc);
  const drop=from=>shortcutTarget({closest:()=>button},from)(row,true);
  deck.select({token:{id:'token-a',actorLink:false}});
  deck.render();
  assert.match(drop(owner),/重新拖动/);
  const other={...actor,id:'another'};
  deck.select({actor:other,derived:project(pf,other),tokenId:'token-b',token:{id:'token-b'}});
  deck.render();
  assert.match(drop(owner),/重新拖动/);
  assert.deepEqual(deck.writes,[]);
  assert.equal(drop(shortcutOwner(doc)),'');
  assert.equal(deck.writes.length,1);
});

test('library drops recheck ownership, active actor and ruleset before saving only the reference',async t=>{
  const actor=actorFor(pf);
  actor.system.actions=pack('actions').filter(r=>r.id==='pf1e-longsword');
  const deck=await testDeck(t,actor,{ruleset:pf});
  const button={dataset:{bdCustom:'0'},closest:selector=>selector==='[data-combat-hud]'?deck.root:null};
  const receive=shortcutTarget({closest:selector=>selector==='[data-bd-custom]'?button:null});
  const row={rulesetId:pf.id,category:'actions',id:'pf1e-longsword',name:'外部显示名'};
  assert.equal(receive(row),'');
  assert.ok(receive({...row,rulesetId:ih.id},true));
  assert.ok(receive({...row,id:'pf1e-longbow'},true));
  const other={...actor,id:'other'};
  deck.select({actor:other,derived:project(pf,other)});
  assert.ok(receive(row,true));
  assert.deepEqual(deck.writes,[]);
  deck.select({actor,derived:project(pf,actor)});
  assert.equal(receive(row,true),'');
  assert.deepEqual(deck.writes,[slot(0,{type:'single',label:actor.system.actions[0].name,refs:['action:'+row.id]})]);
});

function stepFixture(ruleset,type,mode,value) {
  const actor=actorFor(ruleset);
  const resourceId=type==='resource.customDelta'?'qi':ruleset===pf?'arcane':'willpower';
  if (resourceId==='qi') commit(ruleset,actor,{...custom,current:4,showInHud:true});
  else {
    if (ruleset===pf) actor.system.resources=[{id:resourceId,name:'奥能力池',max:9}];
    else actor.system.forms[0].resourceBases[resourceId]={id:resourceId,name:'意志力',baseMax:9};
    commit(ruleset,actor,{type:'resource.set-current',resourceId,value:4});
  }
  const context={ruleset,effects:[{id:'boost',changes:[{target:'system.resources.'+resourceId+'.current',mode,value}]}]};
  const meter=()=>resourceMeters(actor,deriveActorDocument(actor,context)).find(r=>r.id==='resource:'+resourceId);
  const raw=()=>project(ruleset,actor).resources.find(r=>r.id===resourceId).current;
  const step=amount=>performActorOperation(actor,{type,resourceId,amount},context);
  return {meter,raw,step};
}

for (const ruleset of [pf,ih]) {
  for (const type of ['resource.customDelta','resource.step']) {
    for (const [mode,value] of [['multiply',2],['set',8]]) {
      for (const amount of [1,-1]) {
        test(`${ruleset.id} ${type} blocks an inexact ${amount} step under ${mode} and preserves the base`,()=>{
          const {meter,raw,step}=stepFixture(ruleset,type,mode,value);
          assert.deepEqual([meter().current,meter().max,raw()],[8,9,4]);
          assert.ok(meter().lockedSteps.includes(amount));
          const result=step(amount);
          assert.deepEqual([meter().current,raw(),result.changed],[8,4,false]);
          assert.ok(result.blocked);
        });
      }
    }

    test(`${ruleset.id} ${type} adjusts one point at a time under positive and negative additive effects`,()=>{
      for (const bonus of [4,-2]) {
        const {meter,raw,step}=stepFixture(ruleset,type,'add',bonus);
        assert.deepEqual([meter().current,raw()],[4+bonus,4]);
        assert.equal(step(1).changed,true);
        assert.deepEqual([meter().current,raw()],[5+bonus,5]);
        assert.equal(step(-1).changed,true);
        assert.deepEqual([meter().current,raw()],[4+bonus,4]);
      }
    });
  }
}
