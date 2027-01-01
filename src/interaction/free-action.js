import {createMessage,retainChat} from '../chat/model.js';
import {deriveSceneState} from '../engine/state.js';
import {unsupportedOpenings} from '../engine/opening-support.js';
import {previewEnvironment} from '../scene/environment-change.js';
import {effectiveFeatureOpen} from '../world/feature-states.js';
import {isDoorDestroyed,validateDoorInteraction} from './door-authority.js';

const verdicts={question:'追问',withdraw:'已撤回',approve:'口头同意',partial:'部分同意',reject:'驳回',check:'要求检定',remove:'已移除门板',undo:'已撤销移除'};
const check=(ok,message='请重新核对场景、角色和目标')=>{
  if(!ok)throw Object.assign(Error(message),{code:'free_action_invalid'});
};
function normalizeTarget(target,map){
  if(typeof target?.featureId==='string' && target.featureId.length>0 && target.featureId.length<=180)return {featureId:target.featureId};
  const point=p=>{
    check(Number.isFinite(p?.x)&&Number.isFinite(p.y)&&p.x>=0&&p.y>=0&&p.x<=map.width&&p.y<=map.height);
    return {x:p.x,y:p.y};
  };
  if(!target?.points)return point(target);
  check(Array.isArray(target.points)&&target.points.length>=3&&target.points.length<=32);
  return {points:target.points.map(point)};
}

export function freeAction(state,scene,map,p,context,apply){
  const world=state.preferences.worldV2;
  const {requestId,action,sceneId}=p;
  check(sceneId===scene.id && p.worldId===world.id && typeof requestId==='string' && /^[a-zA-Z0-9-]{1,64}$/.test(requestId));
  const chat=state.preferences.chatSystem??={schemaVersion:1,messages:[]};
  const find=()=>state.preferences.chatSystem.messages.find(m=>m.data?.kind==='free-action'&&m.data.requestId===requestId);
  const previous=find()?.data;
  const userId=context.source?.userId||'offline';
  check(typeof action==='string');
  const receipt={action:'scene.freeAction',requestId,sceneId};
  const requesting=action==='request';
  const note=typeof p.text==='string'?p.text.trim().slice(0,400):'';
  if(requesting && previous){
    check(previous.userId===userId && previous.sceneId===sceneId && previous.worldId===world.id
      && previous.tokenId===p.tokenId && previous.requestText===note
      && JSON.stringify(previous.target)===JSON.stringify(normalizeTarget(p.target,map)),'申请编号已使用，请核对内容');
    return {...receipt,status:previous.status};
  }
  if(!requesting){
    check(previous?.sceneId===sceneId && previous.worldId===world.id && Object.hasOwn(verdicts,action));
    if(action==='withdraw')check(previous.userId===userId);
    else check(['gm','offline'].includes(context.source?.role));
    if(previous.status===action){
      check(action==='withdraw'||previous.events.at(-1)?.note===note,'同一裁定内容已改变');
      return {...receipt,status:action};
    }
    check(action==='undo'?previous.status==='remove':['pending','question','check'].includes(previous.status),'该申请已处理');
    if(action==='question')check(note,'请填写追问内容');
  }
  const target=requesting?normalizeTarget(p.target,map):previous.target;
  const token=scene.tokens.find(t=>t.id===(requesting?p.tokenId:previous.tokenId));
  const feature=target.featureId && map.features.find(f=>f.id===target.featureId);
  const pose=token?[token.x,token.y,token.elevationMeters??0,token.actorLink!==false]:null;
  const player=requesting?context.source?.role==='player':previous.player;
  if(!['reject','undo','withdraw'].includes(action)){
    if(!requesting){
      if(player && context.canConsent)check(context.canConsent(previous.userId,previous.tokenId),'申请人已失去角色控制权');
      check(JSON.stringify(previous.pose)===JSON.stringify(pose) && previous.fingerprint===(map.fingerprint??null),
        '角色或地图已变化，请重新申请');
    }
    check(token?.actorId && token.placement==='map' && (requesting ||
      token.actorId===previous.actorId && (token.floorId??null)===previous.floorId && previous.mapVersion===(map.version??null) && previous.mapId===(map.id??null)));
    if(target.featureId){
      const derived=deriveSceneState(scene.sceneEvents||[]);
      check(feature && (!player || (!feature.hidden && (feature.visibility?.mode??'public')==='public'))
        && (!feature.floorId || !token.floorId || feature.floorId===token.floorId)
        && !derived.destroyedObjectIds.includes(feature.id) && !unsupportedOpenings(map,derived).has(feature.id)
        && (feature.category!=='door'||!isDoorDestroyed(feature,derived,map)));
    }
  }
  const key='intent-'+requestId;
  if(requesting){
    check(note && !world.resolutionBook?.some(r=>r.id===key),'申请为空或编号已使用');
    check(chat.messages.filter(m=>m.data?.kind==='free-action' && ['pending','question','check'].includes(m.data.status)).length<100,'请先处理待裁定申请');
    const data={...receipt,pose,player,requestText:note,fingerprint:map.fingerprint??null,kind:'free-action',worldId:world.id,userId,tokenId:token.id,actorId:token.actorId,
      floorId:token.floorId??null,mapVersion:map.version??null,mapId:map.id??null,target,status:'pending',visibility:'requester-gm',
      door:feature?.category==='door',events:[],undoId:null};
    const text='自由行动 · '+(token.name||token.id)+' · '+(target.featureId||JSON.stringify(target))+' · '+note;
    chat.messages.push(createMessage({type:'combat',channel:'scene',sceneId,text,data,sender:context.sender}));
    retainChat(chat.messages);
    (world.resolutionBook??=[]).push({id:key,status:'pending',sceneId,targets:[]});
    return {...receipt,status:'pending'};
  }
  const resolutionId='env-free-'+requestId;
  if(action==='remove'){
    check(previous.door && feature.category==='door' && Array.isArray(feature.center));
    if(player){
      const open=effectiveFeatureOpen(scene.featureStates?.[feature.id],feature);
      const result=validateDoorInteraction({scene,token,feature,mapPackage:map,
        action:open?'close':'open',source:{role:'player'}});
      check(result.valid||result.code==='door_locked','玩家已无法触及或看见门板');
    }
    const [x,y]=feature.center;
    const environment={version:4,mode:'remove',scope:'one',featureId:feature.id,entire:true,
      origin:{x,y},floorId:feature.floorId||token.floorId};
    const {guard,event,conflicts}=previewEnvironment(scene,map,environment,resolutionId);
    check(event && !conflicts.length,'当前门板不能安全移除');
    apply({type:'scene.area.resolve',payload:{sceneId,resolutionId,guard,environment}});
  }
  if(action==='undo')apply({type:'scene.area.undo',payload:{sceneId,resolutionId:previous.undoId}});
  const message=find();
  check(message);
  message.data.status=action;
  message.data.events.push({action,note,eventId:message.id+'-'+action,...(['remove','undo'].includes(action)&&{resolutionId})});
  if(action==='remove')message.data.undoId=resolutionId;
  message.text+=' · '+verdicts[action]+(note?' · '+note:'');
  const row=state.preferences.worldV2.resolutionBook.find(r=>r.id===key);
  if(row)row.status=['question','check'].includes(action)?'pending':action==='undo'?'reverted':'applied';
  return {...receipt,status:action};
}
