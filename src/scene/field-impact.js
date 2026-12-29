import { buildActionResolutionData, applyActionResolutionToState } from '../actions/resolution.js';
import { resolveTokenActorDocuments } from '../token/actor.js';
import { resolveStatuses } from '../status/model.js';
import { actorChecks } from '../dice/group-check.js';
import { rollWithRules } from '../dice/index.js';

// Resolve against a single actor and its token. Never load a picture, a view,
// a viewport index or a map here. Copy back only the resulting instance or
// shared actor. A raw energy amount and a GM's final amount are distinct.
export function fieldImpact(world,scene,token,field,id,context,decision,group='through') {
  const {ruleset,rng}=context;
  const index=world.actors.findIndex(a=>a.id===token.actorId);
  if(index<0)return {pending:'缺少角色绑定，请主持人核对。'};
  const base=world.actors[index];
  const {actor}=resolveTokenActorDocuments(base,token,{ruleset});
  const definitions=world.statusDefinitions||[];
  const {statuses:effects}=resolveStatuses({schemaVersion:4,actors:[actor],tokens:[token],statusDefinitions:definitions},{actor,token,ruleset});
  const hit={amount:0},statuses=[],segments=[];
  const formula=!decision&&field.spell?.formulas?.[group];
  const kind=decision?.kind||(formula?'damage':field.consequence);
  if(kind==='gm')return {pending:field.spell&&field.kind==='oil'?'入区后请由主持人核对平衡、倒地和剩余移动。':'等待主持人裁定。'};
  if(kind==='pass'||kind==='dismiss')return {...hit,decision:kind};
  if(kind==='slip'||kind==='prone'){
    const prone=ruleset.statuses?.definitions?.find(d=>d.id==='pf1e-prone')?.id;
    if(!prone)return {pending:'当前规则包未配置倒地，请主持人裁定。'};
    if(kind==='slip'){
      const spec=actorChecks(actor,ruleset,{effects}).get(field.save.replace(/(检定|豁免)$/u,'').toLowerCase());
      if(!spec)return {pending:'当前角色缺少对应检定，请主持人裁定。'};
      const roll=rollWithRules(spec.expression,{...spec,ruleset,target:field.dc,rng});
      const passed=['success','critical_success'].includes(roll.evaluation?.outcome);
      hit.save={label:field.save,total:roll.total,dc:field.dc,passed};
      if(passed)return hit;
    }
    statuses.push({statusId:prone,stacks:1});
    hit.prone=true;
    hit.stop=field.stop!==false;
  }else if(kind==='damage'){
    const damageType=decision?'final':formula?'fire':field.damageType;
    const defense=damageType==='final'?null:ruleset.actor.derive(actor,{effects})?.defense;
    const roll=formula&&ruleset.combat?.rollGroundDamage?.({formula,actor,defense,token,effects,rng});
    if(formula&&!roll)return {pending:'请主持人核对法术抗力和火焰伤害 '+formula+'。'};
    if(roll)Object.assign(hit,{group,formula:roll.formula});
    const amount=roll?roll.amount:decision?decision.amount:field.amount;
    if(!Number.isInteger(amount)||amount<1||amount>1e6)throw Error('伤害数值无效。');
    const seg={formula:roll?.formula||String(amount),rawTotal:amount,amount,damageType:damageType==='physical'?'钝击':damageType,woundType:'L'};
    if(damageType!=='final'){
      const mitigate=ruleset?.actions?.mitigateWeaponDamage;
      if(!mitigate)return {pending:'规则包不支持该减伤方式，请主持人给出最终伤害。'};
      const result=mitigate({action:{category:'custom'},check:{hit:true},activeAbility:true,segments:[seg],defense});
      if(result?.unresolvedDR?.length)return {pending:'减伤需要主持人裁定。'};
    }
    hit.raw=amount;
    hit.damageType=damageType;
    hit.mitigated=seg.amount;
    segments.push(seg);
  }else throw Error('未知的接触后果。');
  const data=buildActionResolutionData({
    action:{id:field.id,name:field.name,category:'custom',targeting:{mode:'single'},check:{kind:'none'}},
    caster:{name:field.source},targeting:{targetIds:[token.id]},targets:[{
      targetId:token.id,actorId:actor.id,actorLink:token.actorLink,targetName:token.name||actor.name,
      totalDamage:hit.mitigated||0,damageSegments:segments,applyStatuses:statuses,
    }],
  },{resolutionId:id,mode:'auto'});
  const slice={preferences:{worldV2:{id:world.id,ruleset:world.ruleset,activeSceneId:scene.id,
    actors:[base],scenes:[{id:scene.id,tokens:[token]}],statusDefinitions:definitions}}};
  const applied=applyActionResolutionToState(slice,data,context);
  const next=applied.state.preferences.worldV2;
  if(applied.summary.skippedTargets||statuses.length&&!applied.summary.statusesApplied)
    throw Error('接触结算失败，请检查角色绑定和状态。');
  if(token.actorLink===false)token.actorDelta=next.scenes[0].tokens[0].actorDelta;
  else world.actors[index]=next.actors[0];
  if(next.statusDefinitions.length!==definitions.length)world.statusDefinitions=next.statusDefinitions;
  hit.amount=applied.summary.totalDamageApplied;
  return hit;
}
