import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultActor, performActorOperation, previewActorOperation } from '../src/actor/model.js';
import { createActorDelta, mergeActorDelta, normalizeActorDelta } from '../src/token/actor.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { pf1eSpellEntries } from '../src/rulesets/pf1e/spell-index.js';
import { pf1eActionEntries } from '../src/rulesets/pf1e/action-index.js';
import { readFile } from 'node:fs/promises';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import { libraryDirectory, bookNames, initialPath, folders, selectRows, levelOf } from '../src/ui/compendium/directory.js';
import { copyLibraryItem, renderRows } from '../src/ui/compendium/view.js';
import { renderIconBadge } from '../src/ui/icon-badge.js';

const pack=(packId,source,rows)=>({packId,source,name:packId,rows});
const pc=ruleset=>createDefaultActor({id:'hero',type:'pc',ruleset,name:'练习者'});

test('folder and list modes share one identity, scope, filters and spell ranks',()=>{
  const original={category:'spells',id:'old',name:'护盾',book:'CRB',spellLevel:1,spellLevels:{法师:1,牧师:2},school:'防护系',elements:['力场']};
  const second={...original,id:'next',name:'高等护盾',book:'APG',spellLevel:2,spellLevels:{法师:2,牧师:3}};
  const lists=[pack('user','user',[{...original,name:'自定义护盾'}]),pack('base','builtin',[original,second]),
    pack('misc','builtin',[{category:'items',kind:'magic',name:'护符',id:'amulet'},
      {category:'features',kind:'trait',name:'城里人',id:'city'}])];
  const rule={id:pf.id,title:pf.title,catalogue:pf.catalogue};
  const rows=libraryDirectory(rule,lists,{actions:[{id:'world-a',name:'共享动作'}]});
  const home=initialPath(pf,bookNames(rows,pf));
  const type={...home,mode:'type'};
  assert.equal(home.book,'CRB');
  assert.equal(folders(selectRows(rows,home),pf).find(f=>f.id==='skills').count,35);
  assert.equal(selectRows(rows,{...home,folder:'spells'}).length,1);
  assert.equal(selectRows(rows,{...type,folder:'spells'}).length,2);
  assert.equal(selectRows(rows,{...type,folder:'magic'})[0].id,'amulet');
  assert.equal(selectRows(rows,{...type,folder:'traits'})[0].id,'city');
  const filters={spellClass:'牧师',level:'2',school:'防护系',element:'力场'};
  const result=selectRows(rows,{...type,filters});
  assert.equal(result.length,1);
  assert.equal(result[0].name,'自定义护盾');
  assert.equal(levelOf(result[0],filters),2);
  assert.equal(selectRows(rows,{...type,scope:'world'})[0].name,'共享动作');
  assert.equal(selectRows(rows,{...type,pack:'base'})[0].name,'护盾');
  const expanded=selectRows(rows,{...home,q:'高等护盾'})[0];
  const keys=[expanded.key,'unavailable',result[0].key];
  for (const scope of ['recent','favorites']) {
    assert.deepEqual(selectRows(rows,{...home,scope},{[scope]:keys}).map(r=>r.id),['next','old']);
  }
  assert.deepEqual(selectRows(rows,{...home,q:'full-text'},{hits:new Set([expanded.key])}),[expanded]);
  const captions={'icon.skills.heal':{aliases:['医术']},'icon.spells.old':{aliases:['法盾']}};
  assert.deepEqual(selectRows(rows,{...home,q:'医疗 医术'},{captions}).map(r=>r.id),['heal']);
  assert.deepEqual(selectRows(rows,{...home,q:'法盾'},{captions}),[]);
  assert.deepEqual(selectRows(rows,{...home,pack:'base',q:'法盾'},{captions}).map(r=>r.id),['old']);
});

test('PF1e registration uses a known career key and preserves aliases, ranks and custom skills',()=>{
  const actor=pc(pf);
  const operation={type:'skill.register',skillId:'climb',ranks:22,classSkill:true};
  const context={ruleset:pf};
  const preview=previewActorOperation(actor,operation,context);
  assert.equal(preview.preview.system.skills[0].ranks,0);
  assert.equal(actor.system.skills.length,0);
  assert.equal(performActorOperation(actor,operation,context).changed,true);
  assert.equal(actor.system.skills[0].classSkill,false);
  actor.system.skills[0].ranks=4;
  actor.system.skills.push({id:'legacy',name:'体操',ability:'dex',ranks:2,misc:3,classSkill:true});
  const saved=structuredClone(actor);
  for (const skillId of ['climb','acrobatics','unknown']) {
    assert.equal(performActorOperation(actor,{...operation,skillId},context).changed,false);
  }
  assert.deepEqual(actor,saved);
  const alias=pf.catalogue.compendium.canonicalId('pf1e-fireball');
  const rows=libraryDirectory(pf,[pack('starter','builtin',[{id:alias,name:'火球术',category:'spells'}])]);
  assert.equal(rows.filter(row=>pf.catalogue.compendium.canonicalId(row.id)===alias).length,1);
});

test('learnable, known and prepared labels honor the selected source',()=>{
  const actor=pc(pf), spell='chm-spell-火球术', state=pf.catalogue.compendium.spellState;
  assert.equal(state(actor,spell).canLearn,false);
  const book={id:'wizard',classId:'wizard',name:'法师',spellListKey:'法师',type:'prepared',progressionLevel:6,spellbook:[],preparedSlots:[]};
  actor.system.spellcasting.sources=[book];
  assert.equal(state(actor,spell,'法师').canLearn,true);
  assert.equal(state(actor,spell,'牧师').canLearn,false);
  book.spellbook.push(spell);
  assert.equal(state(actor,spell).label,'已登记');
  book.preparedSlots.push({spellId:spell,spent:false});
  assert.equal(state(actor,spell).label,'已准备');
  book.preparedSlots[0].spent=true;
  assert.equal(state(actor,spell).label,'已登记');
  actor.system.spellcasting.sources=[{...book,classId:'sorcerer',name:'术士',type:'spontaneous',knownLimit:{3:0},knownSpellIds:[]}];
  assert.equal(state(actor,spell).canLearn,false);
});

test('recent spell ranks follow the recipient and class filter, including multi-class casters',()=>{
  const actor=pc(pf), id='chm-spell-加速术';
  const row={id,name:'加速术',category:'spells',source:'builtin',folder:'spells',key:'haste',spellLevels:{法师:3,召唤师:2},spellLevel:2};
  const render=filters=>renderRows([row],{ruleset:pf,path:{filters},view:'grid',favorites:[],
    state:()=>pf.catalogue.compendium.spellState(actor,id,filters.spellClass),canDrop:()=>true},true);
  const caster=(id,name)=>({id,classId:id,name,spellListKey:name,type:'prepared',progressionLevel:7,spellbook:[],preparedSlots:[]});
  actor.system.spellcasting.sources=[caster('wizard','法师')];
  assert.match(render({}),/法术 · 3 环/);
  actor.system.spellcasting.sources.push(caster('summoner','召唤师'));
  assert.match(render({}),/法术 · 2 \/ 3 环/);
  assert.match(render({spellClass:'法师'}),/法术 · 3 环/);
  assert.match(render({level:'2'}),/法术 · 2 环/);
});

test('shared copies use stable icon keys and explicit artwork always wins',t=>{
  const previous=[...pf1eSpellEntries()];
  t.after(()=>pf.catalogue.registerSpells(previous));
  const packageFingerprint='b'.repeat(64);
  const assetBase=`/api/packages/rulesets/${pf.id}/${pf.version}/content/${packageFingerprint}/files/`;
  const ruleset={...pf,metadata:{assetBase,packageFingerprint,resources:{
    'icon.spells.chm-spell-火球术':'assets/icons/fire.webp', 'icon.skills.heal':'assets/icons/herbs.webp'}}};
  const original={category:'spell',name:'火球术',id:'chm-spell-火球术',icon:'sem:spell.fire.ball'};
  pf.catalogue.registerSpells([pf.catalogue.spellIndexItem(original)]);
  const row={id:original.id,item:original,category:'spells',icon:original.icon,source:'builtin'};
  const copy=copyLibraryItem(row,ruleset);
  assert.equal(copy.icon,'resource:icon.spells.chm-spell-火球术');
  assert.equal(original.icon,'sem:spell.fire.ball');
  assert.match(renderIconBadge(original,{ruleset}),/icons\/fire\.webp/);
  assert.doesNotMatch(renderIconBadge({...original,icon:'sem:spell.frost.ray'},{ruleset}),/icons\/fire\.webp/);
  for (const icon of ['resource:icon.skills.heal','pack:house/fire.png','builtin:star']) {
    const item={...original,icon};
    assert.equal(copyLibraryItem({...row,item,icon},ruleset).icon,icon);
    assert.doesNotMatch(renderIconBadge(item,{ruleset}),/icons\/fire\.webp/);
  }
  assert.deepEqual(copyLibraryItem({...row,source:'user'},ruleset),original);
});

test('starter combat actions can go through approval by reference, with no silent custom replacements',async t=>{
  const previous=[...pf1eActionEntries()];
  t.after(()=>pf.catalogue.registerActions(previous));
  const {items}=JSON.parse(await readFile(new URL('../packs/pf1e/actions.json',import.meta.url),'utf8'));
  pf.catalogue.registerActions(items);
  const actor=pc(pf);
  for (const item of items) {
    const grant=pf.actor.ruleCards.grant(actor,'actions',item);
    assert.equal(grant?.changed,1,item.id);
    assert.equal(grant.operation.type,'ruleCard.import');
    assert.equal(pf.actor.ruleCards.grant(actor,'actions',{...item,name:'自定义动作'}),null);
    const changed={...item,check:{...item.check,threshold:3}};
    assert.equal(pf.actor.ruleCards.grant(actor,'actions',changed),null,item.id);
    if (item.check.threshold==null)
      assert.equal(pf.actor.ruleCards.grant(actor,'actions',{...item,check:{...item.check,threshold:2}}),null,item.id);
  }
  assert.equal(actor.system.actions.length,0);
});

test('infinite horror only registers a catalogue skill on the selected form',()=>{
  const actor=pc(ih), context={ruleset:ih};
  const rows=libraryDirectory(ih,[]);
  const skillRows=rows.filter(r=>r.folder==='skills');
  const groups=folders(rows,ih);
  assert.equal(groups.find(f=>f.id==='features').label,'血统与特质');
  assert.equal(groups.find(f=>f.id==='magic').label,'补给道具');
  assert.equal(rows.find(r=>r.name==='主神空间止血喷雾').folder,'magic');
  assert.equal(rows.find(r=>r.name==='爆燃冲击').folder,'actions');
  assert.match(skillRows.find(s=>s.id==='medicine').summary,/智力/);
  assert.equal(skillRows.length,11);
  const form=actor.system.forms[0];
  const op=ih.catalogue.compendium.skillPlan(actor,'medicine').operation;
  const before=structuredClone(actor);
  const independent={...context,token:{actorLink:false}};
  assert.match(ih.catalogue.compendium.skillPlan(actor,'medicine',{synthetic:true}).blocked,/继承模板/);
  assert.equal(performActorOperation(actor,op,independent).blocked,'invalid_skill_target');
  assert.equal(performActorOperation(actor,{...op,formId:'not-the-current-form'},context).changed,false);
  assert.deepEqual(actor,before);
  assert.equal(performActorOperation(actor,op,context).changed,true);
  assert.equal(performActorOperation(actor,op,context).changed,false);
  const skills=actor.system.forms.find(f=>f.id===form.id).checks.skills;
  assert.equal(skills.find(s=>s.id==='medicine').level,0);
  assert.equal(skills.some(s=>s.id==='heal'),false);
});

test('infinite horror approvals resolve trusted moves by ID and keep changes on a single instance',async()=>{
  const {items}=JSON.parse(await readFile(new URL('../packs/infinite-horror/actions.json',import.meta.url),'utf8'));
  const {actionPlan}=ih.catalogue.compendium, base=pc(ih), actor=structuredClone(base);
  const context={ruleset:ih,token:{actorLink:false}};
  assert.equal(performActorOperation(actor,{type:'action.register',actionId:'missing'},context).blocked,'invalid_action');
  for (const item of items) {
    const row={id:item.id,item,source:'builtin'};
    assert.equal(actionPlan({...row,source:'user'}),null);
    assert.equal(actionPlan({...row,item:{...item,name:'自定义招式'}}),null);
    assert.equal(actionPlan({...row,item:{...item,rangeMeters:500}}),null);
    const {operation}=actionPlan(row);
    assert.deepEqual(operation,{type:'action.register',actionId:item.id});
    const before=structuredClone(actor);
    const preview=previewActorOperation(actor,operation,context);
    assert.equal(preview.blocked,null);
    assert.equal(preview.preview.system.actions.at(-1).id,item.id);
    assert.deepEqual(actor,before);
    const result=performActorOperation(actor,{...operation,action:{name:'不会被采用'}},context);
    assert.equal(result.changed,true);
    assert.equal(actor.system.actions.at(-1).name,item.name);
    assert.equal(performActorOperation(actor,operation,context).blocked,'action_already_known');
  }
  assert.deepEqual(actor.system.runtime,base.system.runtime);
  const delta=normalizeActorDelta(base,createActorDelta(base,actor,context),context);
  assert.equal(delta.system.forms,undefined);
  assert.deepEqual(mergeActorDelta(base,delta).system.actions,actor.system.actions);
  assert.deepEqual(mergeActorDelta(base,{}).system.actions||[],[]);
  assert.deepEqual(base.system.actions||[],[]);
});
