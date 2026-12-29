import { stableHash } from '../status/stable-hash.js';
import { planSpellField } from '../scene/spell-field-plan.js';
import { spellFootprint } from '../scene/spell-footprint.js';
import { isTargetInActionRange } from './targeting.js';

const position = t => [t.id,t.x,t.y,t.floorId,t.elevationMeters,t.diameterMeters,t.actorId,t.actorLink];
const turn = c => c?.state==='active' ? [c.id,c.round,c.turnIndex,c.combatants?.[c.turnIndex]?.tokenId] : null;

// A client guard only covers the projected state. Always rebuild geometry and
// targets on the host, then bind any deferred approval to the private plan.
export function groundArea({state,world,scene,action,profile,casterToken,origin,point,floorId,
  visible,map,payload,player,host,issue,resource,selection}) {
  const spec=profile.ground, headingDeg=payload.headingDeg??0, avoidIds=payload.groundAvoidIds??[];
  const approval=world.settings?.combatResolutionMode==='gm-review'||player&&spec.requiresApproval;
  const ground={...spec,point,headingDeg,floorId,resource,requiresApproval:approval};
  const stage={mode:action.targeting.mode,origin,targetPoint:point};
  const result={ground,stage,targets:[]};
  if(!point || ![point.x,point.y,headingDeg].every(Number.isFinite)){
    issue('spell_aim_required','请在地图上选择施法落点');
    return result;
  }
  if(!Array.isArray(avoidIds)||avoidIds.length>64||new Set(avoidIds).size!==avoidIds.length
      ||avoidIds.some(id=>!id||typeof id!=='string')||avoidIds.length&&(player||spec.kind!=='pit')){
    issue('invalid_spell_ground','请由 GM 核对造坑避险对象');
    return result;
  }
  const {area,axis,outline,heatRings}=spellFootprint(spec,point,headingDeg,map.metersPerUnit||1);
  const ends=axis ? axis.map(([x,y])=>({x,y})) : [point];
  if (ends.some(targetPoint=>!isTargetInActionRange({origin,targetPoint,rangeMeters:action.rangeMeters,mapPackage:map}).inRange)){
    issue('target_out_of_range','请将整个施法落点或墙线放在射程内');
    return result;
  }
  result.area={...area,sourceFloorId:floorId};
  const time=turn(state.preferences.combatSystem?.combat);
  const key=[scene.id,scene.mapPackage?.id,scene.mapPackage?.version,action.id,selection,profile.dc,resource?.current,
    spec,position(casterToken),floorId,point.x,point.y,headingDeg,avoidIds,time];
  ground.guard=stableHash([key,approval,visible.map(position),scene.fields?.map(f=>[f.id,f.revision,f.remaining])||[],
    scene.sceneEvents?.map(e=>e.id)||[],scene.featureStates||{},scene.occlusionShapes]);
  // Hosted pointers draw the same footprint immediately, without including
  // the environment editor's damage simulator. A locked aim is checked on the
  // host, against exactly the information this player is permitted to see.
  if(typeof __RPGMAP_HOSTED__!=='undefined'&&__RPGMAP_HOSTED__){
    Object.assign(ground,{axis,outline,heatRings});
    return result;
  }
  const privatePlayer=player&&host;
  const report=(code,message)=>issue(code,privatePlayer?'当前落点无法完成施放，请由 GM 核对。':message);
  try {
    const resolutionId=payload.resolutionId||'preview';
    const plan=planSpellField({scene,map,id:'env-spell-'+stableHash([scene.id,resolutionId]),resolutionId,profile,
      casterToken,floorId,point,origin,headingDeg,avoidIds,area:result.area,player:player&&!host,issue:report,tokens:visible});
    // Tokens created from a template can omit their display name. Resolve
    // only the rows returned by this audience's placement calculation.
    const nameFor=t=>t.name || t.actorDelta?.name || world.actors.find(a=>a.id===t.actorId)?.name || t.id;
    for(const l of plan.landings){
      const token=scene.tokens.find(t=>t.id===l.tokenId);
      if(token)l.name=nameFor(token);
    }
    result.groundPlan=plan;
    result.targets=plan.targets;
    Object.assign(ground,plan.preview,{requiresApproval:approval});
    if(host){
      ground.affected=plan.targets.map(t=>({tokenId:t.id,name:nameFor(t)}));
      result.stamp=stableHash([key,scene.tokens.map(t=>[...position(t),t.placement,t.hidden]),scene.fields,
        scene.sceneEvents,scene.featureStates,scene.occlusionShapes,scene.fieldClock,scene.fieldJournal?.seq,plan.groups,plan.landings]);
    }
  } catch(error) {
    report(error.code||'invalid_spell_ground',error.message);
  }
  return result;
}

export function groundRecord({guard,outline,heatRings,axis,conflicts,...ground}){
  return ground;
}

// Do not persist arbitrary command fields in a pending combat message.
export function pendingGround(payload,stamp,source){
  const request={};
  for(const k of ['sceneId','resolutionId','casterTokenId','spellId','castingSourceId','preparedSlotId',
    'slotLevel','heighten','prepareOnCast','metamagic','headingDeg','ground','groundAvoidIds','forceTurnAction']){
    if(payload[k]!==undefined)request[k]=payload[k];
  }
  const {x,y}=payload.targetPoint;
  request.targetPoint={x,y};
  return {request:structuredClone(request),stamp,role:source.role,...(source.userId&&{userId:source.userId})};
}
