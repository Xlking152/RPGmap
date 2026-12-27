import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { legacyPfSkills } from './fixtures/legacy-pf1e-skills.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import { createDefaultActor, normalizeActorDocument, validateActorDocument } from '../src/actor/model.js';
import { applyPf1eLevelUp, previewPf1eLevelUp, revertPf1eLastLevelUp } from '../src/rulesets/pf1e/progression.js';
import { standardSkills, selectableSkills, findSkill } from '../src/rulesets/pf1e/careers.js';
import { powerChecks } from '../src/rulesets/pf1e/power-checks.js';
import { featureChoice } from '../src/rulesets/pf1e/feature-cards.js';
import { renderModernChecksTab } from '../src/entities/sheet/modern-tabs.js';
import { skillFavorite } from '../src/entities/sheet/check-table.js';
import { preferences, toggleFavorite } from '../src/ui/compendium/preferences.js';
import { nativeSkillRecord, resourceKey } from '../src/ui/compendium/directory.js';

const config=pf.catalogue.compendium;
const checks=config.checks;
const make=()=>createDefaultActor({ruleset:pf,id:'legacy-actor',name:'迁移副本'});
const copy=value=>JSON.parse(JSON.stringify(value));
const reload=actor=>normalizeActorDocument(copy(actor),{ruleset:pf});
const rows=actor=>checks.rows(actor,pf.actor.derive(actor,{includeStandardSkills:true}));
const key=id=>JSON.stringify(['ruleset','@ruleset.skills',id]);
const oldIds=legacyPfSkills.map(s=>s.id);
const newIds=oldIds.map(id=>id.replace(/_([a-z])/g,(_,c)=>c.toUpperCase()));
const checkPack={
  kind:'rule-card-pack',version:3,packId:'legacy.checks',revision:'1.0',ruleset:'pf1e',templates:[],
  cards:legacyPfSkills.map(({id,name})=>({id,name,templateId:'check',modules:{check:{ref:id}}})),
};

test('the original 17 checks point to 17 distinct members of the same 35 used by new characters',()=>{
  const actor=make();
  assert.equal(new Set(newIds).size,17);
  assert.equal(config.skills.length,35);
  assert.deepEqual(pf.ui.skillPresets,[]);
  assert.deepEqual(selectableSkills(actor.system).map(s=>s.id),Object.keys(standardSkills));
  const builder=pf.progression.characterBuilder;
  const draft=builder.prepare(actor,builder.defaults('建卡')).actor;
  assert.deepEqual(draft.system.skills.map(s=>s.id),Object.keys(standardSkills));
  for (const [i,{id,name,ability}] of legacyPfSkills.entries()) {
    const canonical=newIds[i], record=nativeSkillRecord(pf,id);
    assert.equal(record.id,canonical);
    assert.equal(record.item.ability,ability);
    assert.ok(record.name===name || record.item.aliases.includes(name));
    assert.equal(checks.canonicalRef('skill:'+id),'skill:'+canonical);
    assert.equal(checks.canonicalRef('action:'+id),'action:'+id);
    assert.equal(config.skillPlan(actor,id).operation.skillId,canonical);
    assert.equal(pf.actor.applyRuntimeOperation(actor,{type:'skill.register',skillId:id}).value.id,canonical);
    assert.equal(config.skillPlan(actor,canonical).held,true);
    assert.equal(pf.actor.applyRuntimeOperation(actor,{type:'skill.register',skillId:id}).blocked,'skill_already_known');
  }
  assert.equal(checks.canonicalRef('skill:知识（地城）'),'skill:knowledgeDungeons');
  assert.equal(checks.canonicalRef('skill:personal-A'),'skill:personal-A');
  assert.equal(actor.system.skills.length,17);
  assert.equal(rows(actor).length,35);
  for (const [searchQuery,id] of [['体操','acrobatics'],['潜行','stealth'],['欺骗','bluff'],['disable_device','disableDevice']]) {
    const html=renderModernChecksTab({actor,ruleset:pf,derived:pf.actor.derive(actor),searchQuery});
    assert.ok(html.includes('data-sheet-part="skill-'+id+'"'));
    assert.equal(html.match(/data-check-state=/g)?.length,1);
  }
  assert.ok(actor.system.skills.every(s=>s.ranks===0));
  assert.equal(pf.actor.applyRuntimeOperation(actor,{type:'skill.register',skillId:'constructor'}).changed,false);
  const unknown=copy(checkPack);
  unknown.cards[0].modules.check.ref='s_t_e_a_l_t_h';
  assert.throws(()=>pf.actor.cardLibrary.preview(actor,unknown),/未登记的标准检定技能/);
});

test('a renamed old check borrows its original row through import, five save cycles, removal and rollback',()=>{
  const before=make();
  before.system.skills=legacyPfSkills.map((s,i)=>({...s,ranks:1,classSkill:false,misc:i===10?-1:0}));
  const device=before.system.skills.find(s=>s.id==='disable_device');
  Object.assign(device,{name:'旧档开锁',icon:'pack:mine:lock'});
  before.system.attributes.dex=14;
  before.system.classes=[{id:'old',name:'旧职业',level:1,classSkills:['disable_device']}];
  before.system.features=[{id:'old-bonus',name:'训练',enabled:true,category:'feat',modifiers:[
    {target:'system.checks.skill.disable_device',mode:'add',bonusType:'untyped',value:2},
    {target:'system.skills.disable_device',mode:'add',bonusType:'untyped',value:1},
  ]}];
  before.system.hudPins=['skill:disable_device','skill:knowledge_nature'];
  before.system.hudSlots=[
    {type:'group',label:'原快捷组',refs:['skill:disable_device','skill:sense_motive']},
    {type:'check',label:'检定',match:'all',conditions:[{field:'status',id:'hidden',op:'is'}],
      then:'skill:knowledge_arcana',otherwise:'skill:disable_device'},null,null,
  ];
  const backup=JSON.stringify(before);
  const restore=()=>normalizeActorDocument(JSON.parse(backup),{ruleset:pf});
  let actor=restore();
  const start=copy(actor), library=pf.actor.cardLibrary;
  const trial=library.preview(actor,checkPack);
  assert.deepEqual(copy(actor),start);
  assert.equal(library.apply(actor,copy(trial.operation)).imported,17);
  const stable=copy(reload(actor));
  for (let i=0;i<5;i++) {
    actor=reload(actor);
    assert.deepEqual(validateActorDocument(actor,{ruleset:pf}),[]);
    assert.deepEqual(copy(actor),stable);
    assert.deepEqual(actor.system.skills,start.system.skills);
    assert.deepEqual(actor.system.hudPins,before.system.hudPins);
    assert.deepEqual(actor.system.hudSlots,before.system.hudSlots);
    assert.equal(library.preview(actor,checkPack).skipped,17);
    assert.deepEqual(library.exportActor(actor).packs,[checkPack]);
    assert.equal(config.skillPlan(actor,'disableDevice').held,true);
    const shown=rows(actor);
    assert.equal(shown.length,35);
    const row=shown.find(s=>s.standardId==='disableDevice');
    assert.equal(row.id,'disable_device');
    assert.equal(row.icon,device.icon);
    assert.equal(row.name,device.name);
    assert.equal(row.classBonus,3);
    assert.equal(row.total,2+1+3-1+2+1);
    assert.equal(pf.actor.resolveAttribute(actor,'system.checks.skill.disable_device'),row.total);
    assert.equal(pf.actor.resolveAttribute(actor,'system.checks.skill.disableDevice'),row.total);
    assert.equal(pf.actor.resolveAttribute(actor,'system.skills.disable_device'),row.total);
    assert.equal(pf.actor.resolveAttribute(actor,'system.skills.disableDevice'),null);
    assert.equal(skillFavorite(pf,actor,row),key('disableDevice'));
  }
  const op={type:'skill.upsert',skill:{...device,id:'disableDevice',ranks:0}};
  assert.equal(pf.actor.applyRuntimeOperation(actor,op).blocked,'skill_already_known');
  for (const entry of trial.rows) assert.equal(library.apply(actor,library.change(actor,entry.id,'remove').operation).changed,true);
  assert.deepEqual(reload(actor).system.skills,start.system.skills);
  assert.deepEqual(copy(restore()),start);
  assert.equal(JSON.stringify(before),backup);
});

test('duplicate captions and independent specialties retain their own ids, bonuses and personal favorites',()=>{
  const actor=make();
  actor.system.skills=[
    {id:'craft-a',name:'工艺（制弓）',ranks:1,ability:'int'},
    {id:'craft-b',name:'工艺（制弓）',ranks:4,ability:'int'},
    {id:'disable_device',name:'解除装置',ranks:2,ability:'dex'},
    {id:'disableDevice',name:'解除装置',ranks:5,ability:'dex'},
    {id:'private',name:'自建检定',ranks:3,ability:'cha'},
  ];
  const saved=reload(reload(actor));
  const list=rows(saved), byId=id=>list.find(row=>row.id===id);
  assert.equal(list.length,39);
  assert.equal(new Set(list.map(row=>skillFavorite(pf,saved,row))).size,39);
  assert.equal(byId('craft-a').standardId,undefined);
  assert.equal(byId('craft-b').standardId,undefined);
  assert.equal(byId('craft').ranks,0);
  assert.equal(byId('disableDevice').standardId,'disableDevice');
  assert.equal(byId('disable_device').standardId,undefined);
  assert.equal(findSkill(list,'disable_device').ranks,2);
  assert.equal(findSkill(list,'解除装置').ranks,5);
  assert.equal(findSkill(list,'craft-b').ranks,4);
  assert.equal(findSkill(list,'private').ranks,3);
  assert.equal(pf.actor.resolveAttribute(saved,'system.checks.skill.craft'),null);
  assert.equal(pf.actor.resolveAttribute(saved,'system.checks.skill.disable_device'),byId('disableDevice').total);
  const edit=checks.change(saved,byId('craft-b'),'ranks',6);
  assert.equal(pf.actor.applyRuntimeOperation(saved,edit).changed,true);
  assert.deepEqual(reload(saved).system.skills.map(s=>s.ranks),[1,6,2,5,3]);
});

test('skill focus follows one specialty and counts duplicate aliases of the same feat just once',()=>{
  const actor=make();
  actor.system.skills=[
    {id:'craft-a',name:'工艺（制弓）',ranks:1,ability:'int'},
    {id:'craft-b',name:'工艺（制弓）',ranks:4,ability:'int'},
    {id:'disable_device',name:'旧档开锁',ranks:1,ability:'dex'},
  ];
  const ruleId='chm-feat-技能专攻';
  const {options}=featureChoice(actor,ruleId);
  assert.deepEqual(options.filter(([,label])=>label.startsWith('工艺（制弓）')).map(([id])=>id),['工艺（制弓）','craft-b']);
  assert.ok(options.some(([id,label])=>id==='解除装置' && label==='旧档开锁'));
  actor.system.features=['craft-b','disable_device','解除装置'].map((choice,index)=>({
    id:'skill-focus-'+index,ruleId,name:'技能专攻',category:'feat',choice,enabled:true,
  }));
  const saved=reload(reload(actor));
  assert.deepEqual(pf.actor.derive(saved).checks.skills.map(s=>[s.id,s.total-s.ranks-s.abilityMod]),[
    ['craft-a',0],['craft-b',3],['disable_device',3],
  ]);
});

test('library preferences merge only confirmed native aliases, on the next ordinary save',()=>{
  const independent=[JSON.stringify(['sheet','legacy-actor','','disable_device']),
    JSON.stringify(['user','@ruleset.skills','disable_device']),JSON.stringify(['ruleset','@ruleset.items','disable_device']),
    key('unknown'),'["ruleset","@ruleset.skills",','not-a-key'];
  const original={view:'list',favorites:[key('disable_device'),...independent,key('disableDevice')],
    recent:[key('knowledge_arcana'),key('knowledgeArcana'),key('sense_motive')]};
  const records=new Map();
  const api=ruleset=>({
    ruleset,world:{get:()=>({id:'world'})},
    map:{getContainer:()=>({ownerDocument:{defaultView:{localStorage:{
      getItem:k=>records.get(k) || JSON.stringify(original),setItem:(k,v)=>records.set(k,v),
    }}}})},
  });
  const owner=api(pf), first=preferences(owner);
  assert.equal(records.size,0);
  assert.deepEqual(first.prefs.favorites,[key('disableDevice'),...independent]);
  assert.deepEqual(first.prefs.recent,[key('knowledgeArcana'),key('senseMotive')]);
  assert.equal(first.prefs.view,'list');
  assert.equal(toggleFavorite(owner,key('disable_device')),false);
  assert.deepEqual(preferences(api(pf)).prefs.favorites,independent);
  assert.equal(toggleFavorite(owner,key('disableDevice')),true);
  assert.equal(preferences(api(pf)).prefs.favorites[0],resourceKey(nativeSkillRecord(pf,'disable_device')));
  assert.deepEqual(preferences(api(ih)).prefs,original);
  assert.equal(records.size,1);
});

test('the sole v1 external skill import remains available only without a modern check table or skill plan',()=>{
  const actor=make();
  const ui={skillPresets:[{id:'external',name:'航技',ability:'int'}],skillPresetLabel:'选择航技'};
  const render=ruleset=>renderModernChecksTab({actor,ruleset,derived:pf.actor.derive(actor),editable:true});
  const external={id:'other',ui};
  assert.match(render(external),/选择航技[\s\S]*航技（INT）/);
  assert.doesNotMatch(render({...external,catalogue:{compendium:{skillPlan:()=>({})}}}),/data-sheet-skill-preset/);
  assert.doesNotMatch(render({...pf,ui:{...pf.ui,...ui}}),/选择航技|data-sheet-skill-preset/);
  assert.match(render(pf),/自定义技能/);
});

test('level allocation by a modern id reuses an old row and undoes cleanly after reload',()=>{
  const actor=make();
  actor.system.identity.level=0;
  actor.system.skills=[{id:'knowledge_arcana',name:'旧知识',ability:'int',ranks:0,misc:1,classSkill:false}];
  const context={classes:JSON.parse(readFileSync(new URL('../packs/pf1e/classes.json',import.meta.url))).items};
  const plan={classId:'fighter',skillAllocations:{knowledgeArcana:1}};
  const repeated=previewPf1eLevelUp(actor,{...plan,skillAllocations:{knowledgeArcana:1,knowledge_arcana:1}},context);
  assert.match(repeated.errors.join(''),/同一技能/);
  const result=applyPf1eLevelUp(actor,plan,context);
  assert.equal(result.ok,true,result.errors?.join(' '));
  const saved=reload(reload(result.actor));
  assert.deepEqual(saved.system.skills,[{...actor.system.skills[0],ranks:1}]);
  const back=revertPf1eLastLevelUp(saved);
  assert.equal(back.ok,true,back.errors?.join(' '));
  assert.deepEqual(reload(back.actor).system.skills,actor.system.skills);
});

test('training checks and old named modifier previews share the same rule without mutating the actor',()=>{
  const actor=make();
  actor.system.skills=[{id:'disable_device',ranks:1},{id:'job',name:'专业（航海）',ability:'wis',ranks:0}];
  const original=copy(actor);
  const status=pf.actor.ruleCards.preview(actor,{version:1,ruleset:'pf1e',name:'开锁工具',source:'feat',
    when:'always',enabled:true,changes:[{target:'system.checks.skill.disable_device.lock',value:2,mode:'add',bonusType:'untyped'}]});
  const change=status.changes.find(row=>row.target==='system.checks.skill.disableDevice.lock');
  assert.equal(change.after-change.before,2);
  const stats=pf.actor.derive(actor);
  assert.equal(stats.checks.skills[0].ability,'dex');
  assert.equal(rows(actor).find(row=>row.id==='job').roll,null);
  const sheet=pf.actor.presentation.describeSheet(actor);
  const [device,job]=sheet.tabs.find(tab=>tab.id==='checks').sections[0].rows;
  assert.equal(device[0].roll.skillId,'disable_device');
  assert.equal(job[0].roll,null);
  assert.ok(!powerChecks('any',stats).some(row=>row.id==='skill-job'));
  assert.deepEqual(copy(actor),original);
});
