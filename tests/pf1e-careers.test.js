import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizePf1eSystem, applyPf1eActorOperation } from '../src/rulesets/pf1e/actor.js';
import { previewPf1eLevelUp,applyPf1eLevelUp,revertPf1eLastLevelUp } from '../src/rulesets/pf1e/progression.js';
import { careerContext,loadCareerCatalog } from '../src/progression/career-catalog.js';

const data = file=>JSON.parse(readFileSync(new URL('../packs/pf1e/'+file,import.meta.url),'utf8'));
const packs=data('manifest.json').packs.filter(p=>['classes','archetypes','features'].includes(p.category));
const load = id=>data(packs.find(p=>p.packId===id).file);
const catalog=await loadCareerCatalog(packs,load);
const careers=catalog.classes.filter(c=>c.kind!=='mythic');
const mythic=catalog.classes.filter(c=>c.kind==='mythic');
const baseSkills=[...new Set(careers.flatMap(c=>c.classSkills))];
const byId=id=>careers.find(c=>c.id===id);
const actor = (system={})=>({id:'career-test',type:'pc',name:'职业测试',rulesetId:'pf1e',
  system:normalizePf1eSystem({identity:{level:0},health:{max:0},attributes:{str:14,dex:14,con:14,int:16,wis:16,cha:16},...system})});
function entry(c) {
  if (c.kind!=='prestige') return actor();
  const sources=['wizard','cleric','alchemist','witch','sorcerer','psychic'].map(id=>{
    const def=byId(id);
    return {id,classId:id,name:def.name,spellListKey:def.spellListKey,...def.spellcasting,
      casterLevel:9,effectiveLevel:9,spellSlots:{9:{current:1,max:1}}};
  });
  return actor({identity:{level:9},combat:{bab:12},health:{max:50},spellcasting:{sources},
    skills:baseSkills.map(id=>({id,name:id,ranks:15})),features:(c.prerequisites?.feats||[]).map(name=>({id:name,name}))});
}
function success(result,c) {assert.equal(result.ok,true,c+' '+(result.errors||[]).join(' / '));}
test('career packs include user overrides, all profession groups and explicit lookup-only entries',async()=>{
  const loaded=await loadCareerCatalog([{packId:'local',category:'classes'},...packs],id=>id==='local'?{items:[{id:'wizard',name:'我的法师'}]}:load(id));
  assert.equal(loaded.classes.find(c=>c.id==='wizard').name,'我的法师');
  assert.equal(loaded.classes.length,catalog.classes.length);
  for (const [k,n] of Object.entries({core:11,base:11,hybrid:10,unchained:4,occult:6,other:4,npc:5,prestige:112})) {
    assert.equal(careers.filter(c=>c.kind===k).length,n,k);
  }
  assert.equal(mythic.length,6);
  assert.ok(catalog.archetypes.length>1000);
  assert.equal(new Set(catalog.archetypes.map(a=>a.id)).size,catalog.archetypes.length);
  for (const a of catalog.archetypes) {
    const c=byId(a.baseClassId);
    assert.ok(c,a.id);
    if (a.support==='reference') {assert.ok(a.missing.length,a.id);continue;}
    for (const f of [...a.replaces,...a.alters]) {
      assert.ok(c.classFeatures.some(x=>x.id===f.id && x.level===f.level),a.id+' '+f.id);
    }
    assert.ok(a.grants.every(f=>f.level>=1&&f.level<=c.maxLevel));
  }
  for (const c of careers.filter(c=>c.support==='reference')) {
    assert.ok(c.missing.length);
    assert.equal(previewPf1eLevelUp(actor(),{classId:c.id},catalog).ok,false);
  }
});

test('every buildable career advances through its own cap and reverses every rank',()=>{
  let count=0,steps=0;
  for (const c of careers.filter(c=>c.support!=='reference')) {
    count++;
    const start=entry(c);
    let a=start;
    for (let level=1;level<=c.maxLevel;level++) {
      steps++;
      const plan={classId:c.id,prerequisitesConfirmed:true,favoredBonus:'none',enforceChoices:true};
      const preview=previewPf1eLevelUp(a,plan,catalog);
      plan.chosenFeatures=preview.choices.flatMap(g=>g.options.slice(0,g.chooseCount).map(o=>o.id));
      plan.castingSourceIds=preview.castingChoices.map(g=>g.options[0]?.id);
      const result=applyPf1eLevelUp(a,plan,catalog);
      success(result,c.id+' '+level);
      a=result.actor;
      const cls=a.system.classes.find(x=>x.id===c.id);
      assert.equal(cls.level,level);
      const row=c.levelTable[level-1];
      for (const k of ['bab','fort','ref','will']) assert.equal(cls[k+'Bonus'],row[k],c.name+' '+level+' '+k);
    }
    assert.equal(previewPf1eLevelUp(a,{classId:c.id},catalog).ok,false);
    for (let level=c.maxLevel;level>=1;level--) {
      const r=revertPf1eLastLevelUp(a);
      success(r,c.name+' 回退 '+level);
      a=r.actor;
    }
    for (const k of ['identity','health','combat','saves','attributes','classes','resources','skills','features']) {
      assert.deepEqual(a.system[k],start.system[k],c.name+' '+k);
    }
    assert.equal(a.system.progression.levelHistory.length,0);
  }
  assert.equal(count,158);
  assert.ok(steps>=2000);
});

test('prestige prerequisites and source selection are enforced, including two different traditions',()=>{
  const def=byId('mystic-theurge'), a=entry(def);
  const plan={classId:def.id,castingSourceIds:['wizard','cleric']};
  assert.equal(previewPf1eLevelUp(actor(),plan,catalog).ok,false);
  assert.equal(previewPf1eLevelUp(a,plan,catalog).ok,false);
  plan.prerequisitesConfirmed=true;
  for (const ids of [[],['wizard'],['wizard','wizard'],['cleric','wizard'],['wizard','sorcerer']]) {
    assert.equal(previewPf1eLevelUp(a,{...plan,castingSourceIds:ids},catalog).ok,false);
  }
  const result=applyPf1eLevelUp(a,plan,catalog);
  success(result,def.name);
  assert.equal(result.preview.castingSourceIds.length,2);
  for(const id of plan.castingSourceIds) assert.equal(result.actor.system.spellcasting.sources.find(s=>s.id===id).casterLevel,10);
  const undo=revertPf1eLastLevelUp(result.actor);
  assert.deepEqual(undo.actor.system.spellcasting.sources,a.system.spellcasting.sources);
});

test('multi-archetype conflicts and legacy class migrations round-trip without silently replacing prior grants',()=>{
  const a=actor({identity:{className:'战士',level:1},combat:{bab:1},health:{max:12}});
  const archer=catalog.archetypes.find(x=>x.id==='arch-archer');
  const addon={id:'trainer',name:'训练者',baseClassId:'fighter',grants:[{id:'tutor',level:2,name:'辅导'}]};
  const all={...catalog,archetypes:[...catalog.archetypes,addon]};
  const plan={classId:'fighter',archetypeIds:[archer.id,addon.id],chosenFeatures:['feat-precise-shot'],enforceChoices:true};
  const ctx=careerContext(a,plan,all);
  assert.equal(ctx.classes.length,1);
  assert.equal(ctx.archetypes.length,2);
  const applied=applyPf1eLevelUp(a,plan,ctx);
  success(applied,'变体');
  assert.equal(applied.actor.system.classes[0].level,2);
  assert.deepEqual(applied.actor.system.classes[0].archetypeIds,plan.archetypeIds);
  assert.ok(applied.actor.system.features.some(f=>f.id==='arc-hawkeye'));
  assert.ok(applied.actor.system.features.some(f=>f.id==='tutor'));
  assert.ok(!applied.actor.system.features.some(f=>f.id==='ftr-bravery'));
  assert.equal(previewPf1eLevelUp(applied.actor,{classId:'fighter',archetypeIds:[]},all).ok,false);
  const back=revertPf1eLastLevelUp(applied.actor).actor.system;
  assert.deepEqual(back.classes,[]);
  assert.deepEqual(back.identity,a.system.identity);
  const conflict=previewPf1eLevelUp(a,{...plan,archetypeIds:[archer.id,'arch-two-weapon-warrior']},all);
  assert.match(conflict.errors.join(''),/冲突/);
  assert.equal(previewPf1eLevelUp(actor({classes:[{id:'rogue',level:1}]}),{classId:'unchained-rogue'},all).ok,false);
});

test('domain choices, skills and daily resources apply and undo through actor operations',()=>{
  const a=actor({skills:[{id:'heal',name:'医疗',ranks:0,ability:'wis'}]});
  const plan={classId:'cleric',skillAllocations:{heal:1},enforceChoices:true};
  const opts=previewPf1eLevelUp(a,plan,catalog).choices[0].options;
  assert.ok(opts.length>=30);
  assert.equal(previewPf1eLevelUp(a,{...plan,chosenFeatures:[opts[0].id,opts[0].id]},catalog).ok,false);
  assert.equal(previewPf1eLevelUp(a,{...plan,chosenFeatures:['unknown',opts[0].id]},catalog).ok,false);
  plan.chosenFeatures=opts.slice(0,2).map(o=>o.id);
  const applied=applyPf1eActorOperation(a,{type:'progression.applyLevelUp',plan,context:careerContext(a,plan,catalog)});
  assert.equal(applied.changed,true);
  assert.equal(a.system.skills[0].classSkill,true);
  assert.equal(a.system.resources[0].max,6);
  assert.equal(a.system.classes[0].careerChoices[0].optionIds.length,2);
  assert.equal(applyPf1eActorOperation(a,{type:'progression.revertLastLevelUp'}).changed,true);
  assert.equal(a.system.skills[0].classSkill,false);
  assert.equal(a.system.resources.length,0);
});

test('all six mythic paths use a separate ten-rank history, pool, features and ability growth',()=>{
  for (const path of mythic) {
    let a=actor({identity:{level:20},health:{max:120}});
    for (let n=1;n<=10;n++) {
      const plan={classId:path.id,enforceChoices:true,abilityBump:n%2?'':'str'};
      const preview=previewPf1eLevelUp(a,plan,catalog);
      plan.chosenFeatures=[preview.choices[0].options[0].id];
      const result=applyPf1eLevelUp(a,plan,catalog);
      success(result,path.id);
      a=result.actor;
      assert.equal(a.system.mythic.rank,n);
      assert.equal(a.system.identity.level,20);
      assert.equal(a.system.classes.length,0);
      assert.equal(a.system.resources[0].max,3+n*2);
    }
    assert.equal(previewPf1eLevelUp(a,{classId:path.id},catalog).ok,false);
    assert.equal(a.system.attributes.str,24);
    for (let n=10;n>=1;n--) a=revertPf1eLastLevelUp(a,{mythic:true}).actor;
    assert.equal(a.system.mythic,undefined);
    assert.equal(a.system.health.max,120);
    assert.equal(a.system.attributes.str,14);
    assert.equal(a.system.resources.length,0);
  }
});
