// Chat may be trimmed, cleared or redacted per viewer. A committed resolution
// stays spent for the life of the world, including after undo. Keep the small
// receipt indefinitely and retain a bounded set of recent undo documents.
const supported = new Set(['scene.area.resolve','scene.area.undo','scene.weapon','scene.ability',
  'scene.maneuver','scene.spell.cast','scene.spell.undo','scene.reaction']);
const conflict = (message,code='duplicate_resolution')=>{throw Object.assign(new Error(message),{code})};

export function retainResolution(world,data,origin) {
  if(data?.kind!=='action-resolution'||typeof data.resolutionId!=='string'||!data.resolutionId
    ||typeof data.status!=='string'||data.undoSnapshot?.targets!==undefined&&!Array.isArray(data.undoSnapshot.targets))return;
  const id=data.resolutionId,book=world.resolutionBook||[];
  const at=book.findIndex(row=>row.id===id);
  const prior=book[at];
  if(prior?.status===data.status)return;
  const row={id,status:data.status,...((origin||prior?.request)&&{request:origin||prior.request}),sceneId:data.sceneId||data.undoSnapshot?.areaSceneId||world.activeSceneId,
    ...(data.parentCast&&{parent:data.parentCast}),
    targets:(data.undoSnapshot?.targets||[]).filter(Boolean).map(t=>[t.tokenId,t.actorId||'',t.actorLink!==false,t.appliedDamage||0,t.appliedHealing||0])};
  if(data.status==='applied'&&data.undoSnapshot)row.undo=structuredClone(data);
  const next=book.slice();
  if(at<0)next.push(row);
  else next[at]=row;
  let remaining=32,bytes=2000000;
  for(let i=next.length-1;i>=0;--i){
    if(!next[i].undo)continue;
    const length=remaining?JSON.stringify(next[i].undo).length:Infinity;
    if(length>bytes){
      const {undo,...small}=next[i];
      next[i]=small;
    }else{
      remaining--;
      bytes-=length;
    }
  }
  world.resolutionBook=next;
}

export function guardedResolution(state,operation,apply) {
  const {type,payload}=operation;
  if(!supported.has(type))return apply();
  const id=payload.resolutionId,world=state.preferences.worldV2;
  const prior=world.resolutionBook?.find(r=>r.id===id);
  const undo=type.endsWith('.undo')||payload.action==='undo'&&['scene.weapon','scene.ability','scene.maneuver'].includes(type);
  const message=()=>state.preferences.chatSystem?.messages?.find(m=>m.data?.resolutionId===id);
  const existing=message();
  let temporary=false;
  if(prior&&!undo&&type!=='scene.reaction')conflict('本次操作已提交并已结算，请勿重复提交。');
  if(prior&&!existing&&type!=='scene.reaction'){
    if(prior.status==='reverted')conflict('本次操作已经撤回。','resolution_reverted');
    if(!prior.undo||prior.sceneId!==world.activeSceneId)conflict('当前场景已无可安全撤销的记录。','resolution_not_found');
    state.preferences.chatSystem??={schemaVersion:1,messages:[]};
    state.preferences.chatSystem.messages.push({data:structuredClone(prior.undo)});
    temporary=true;
  }
  const result=apply();
  const record=message();
  if(record)retainResolution(state.preferences.worldV2,record.data);
  if(temporary)state.preferences.chatSystem.messages=state.preferences.chatSystem.messages.filter(m=>m!==record);
  return result;
}

// Upgrade surviving legacy receipts before the first manual clear or trim.
// Only trusted combat records can establish an undo document.
export function retainOldResolutions(world,messages) {
  for(const message of messages||[]) {
    const data=message.data;
    if(message.type!=='combat'||data?.kind!=='action-resolution'||!data.undoSnapshot||message.sender?.role==='player')continue;
    if(!world.resolutionBook?.some(r=>r.id===data.resolutionId))retainResolution(world,data);
  }
}
