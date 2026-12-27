import test from 'node:test';
import assert from 'node:assert/strict';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { createDefaultActor, deriveActorDocument, performActorOperation } from '../src/actor/model.js';
import { battleModel } from '../src/ui/battle/model.js';
import { parseCondition, trialCondition, formatCondition } from '../src/ui/battle/conditions.js';
import { resolveStatusUiSnapshot } from '../src/status/ui.js';

function projection(actor,resolved=true) {
  const derived=deriveActorDocument(actor,{ruleset:pf,includeStandardSkills:true});
  const api={ruleset:pf,status:{
    getDefinitions:()=>pf.statuses.definitions,
    resolve:()=>resolved ? {derivedStatuses:pf.statuses.derive(actor,{ruleset:pf})} : null,
  }};
  const status=resolveStatusUiSnapshot(api,{actorId:actor.id});
  return battleModel({actor,derived},api,{groups:{},status});
}

const script=(label,model)=>parseCondition(`状态("${label}") ? 检定("力量") : 检定("敏捷")`,model);

test('PF1e held conditions keep both check branches when a wound clears and returns',()=>{
  const actor=createDefaultActor({ruleset:pf,id:'hero',name:'银鸢'});
  const health=actor.system.runtime.health;
  health.current=0;
  const slot=script('瘫痪边缘（0 HP）',projection(actor));
  assert.equal(slot.conditions[0].id,'derived-disabled');
  assert.equal(performActorOperation(actor,{type:'hud.slot',index:0,slot,before:null},{ruleset:pf}).changed,true);
  for (const [hp,ref] of [[0,'ability:str'],[1,'ability:dex'],[0,'ability:str']]) {
    actor.system.runtime.health.current=hp;
    const model=projection(actor);
    assert.equal(model.byRef.get('script:0').trial.target.ref,ref);
    assert.deepEqual(parseCondition(formatCondition(slot,model),model),slot);
  }
  assert.match(projection(actor,false).byRef.get('script:0').blocked,/尚未读取/);
  const missing={...slot,conditions:[{field:'status',id:'deleted-custom-status',op:'not'}]};
  assert.match(trialCondition(missing,projection(actor)).error,/缺少指定的状态/);
});

test('PF1e health conditions can be selected while healthy and remain distinct from manual effects',()=>{
  const actor=createDefaultActor({ruleset:pf,id:'hero',name:'银鸢'});
  const healthy=projection(actor);
  for (const [hp,nonlethal,id] of [[0,0,'disabled'],[-1,0,'dying'],[-10,0,'dead'],[5,5,'staggered'],[5,6,'unconscious']]) {
    const key='derived-'+id;
    assert.ok(!pf.statuses.definitions.some(s=>s.id===key));
    const choice=healthy.options.status.find(s=>s.id===key);
    assert.equal(choice.active,false);
    const slot=script(choice.name,healthy);
    assert.equal(slot.conditions[0].id,key);
    Object.assign(actor.system.runtime.health,{current:hp,nonlethal});
    const injured=projection(actor);
    assert.equal(trialCondition(slot,injured).target.ref,'ability:str');
    assert.equal(script(choice.name,injured).conditions[0].id,key);
    if (id==='staggered') assert.equal(script('恍惚',injured).conditions[0].id,'pf1e-staggered');
  }
});
