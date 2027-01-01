import { activeFields, contactArea, containsField, routeContacts, along, spellContacts } from './field-space.js';
import { fieldTimings, pitClosure } from './field-plan.js';
import { previewEnvironment, environmentOccupancy } from './environment-change.js';
import { deriveSceneState } from '../engine/state.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { stableHash } from '../status/stable-hash.js';
import { createMessage } from '../chat/model.js';
import { fieldImpact } from './field-impact.js';

const clone=structuredClone;
const reject=(message,code='field_conflict')=>{throw Object.assign(Error(message),{code})};
const bound=t=>[t.id,t.actorId,t.actorLink!==false];
const target=t=>[...bound(t),t.x,t.y,t.floorId,t.elevationMeters];
const subject=t=>t.actorLink===false?'token:'+t.id:'actor:'+t.actorId;
const actorOf=(w,id)=>w.actors.find(a=>a.id===id);
const combatOf=st=>st.preferences.combatSystem?.combat;
const origin=(t,map)=>({x:t.x,y:t.y,elevationMeters:t.elevationMeters||0,floorId:resolveTokenFloorId(t,map)});
const findToken=(scene,id)=>scene.tokens.find(t=>t.id===id);
const phaseKey=(scene,state)=>[scene.id,scene.mapPackage,scene.sceneEvents,scene.featureStates,scene.occlusionShapes,
  scene.fieldClock||{round:1,seen:[]},scene.fields||[],scene.fieldTasks||[],
  combatOf(state)?.round,combatOf(state)?.turnIndex,combatOf(state)?.state];
const snapshot=s=>({fields:s.fields||[],clock:clone(s.fieldClock||{round:1,seen:[]}),tasks:clone(s.fieldTasks||[])});
const afterKey=(state,scene,undo)=>stableHash([phaseKey(scene,state),
  undo.tokens.map(t=>findToken(scene,t.id)),undo.actors.map(a=>actorOf(state.preferences.worldV2,a.id))]);
const keyFor=(context,kind)=>context.operationId?kind+':'+context.operationId+':'+(context.operationIndex||0):null;
const cloneIndex=(items,item)=>{if(item&&!items.some(t=>t.id===item.id))items.push(clone(item))};

// afterKey protects all the current values used as references here. Store
// only the original order, the old countdown or an actually replaced object.
// Never retain an entire map of polygons per contact in the undo history.
function packFields(before,fields) {
  const current=new Map(fields?.map(f=>[f.id,f]));
  before.fields=before.fields.map(f=>{
    const next=current.get(f.id);
    if(!next||next.revision!==f.revision)return f;
    return f.remaining===next.remaining?f.id:[f.id,f.remaining];
  });
}

function restore(state,scene,map,undo,linked) {
  const world=state.preferences.worldV2;
  if(!undo||undo.linked!==linked||undo.after!==afterKey(state,scene,undo))
    reject('已有后续变化，请检查站位、状态和最近一次区域操作。');
  const current=new Map(scene.fields?.map(f=>[f.id,f]));
  const fields=undo.before.fields.map(f=>typeof f==='string'?current.get(f):
    Array.isArray(f)?{...current.get(f[0]),remaining:f[1]}:f);
  const tokens=scene.tokens.map(t=>undo.tokens.find(old=>old.id===t.id)||t);
  const sceneEvents=undo.eventCount==null?scene.sceneEvents:scene.sceneEvents.slice(0,undo.eventCount);
  const returning=undo.eventCount!=null&&linked?new Set(undo.tokens.map(t=>t.id)):null;
  const {conflicts,fallenTokens}=environmentOccupancy({...scene,tokens},map,deriveSceneState(scene.sceneEvents||[]),
    deriveSceneState(sceneEvents||[]),{repair:true,unbury:undo.eventCount!=null,returning,target:{...scene,fields,tokens,sceneEvents}});
  if(conflicts.length)reject(conflicts[0].message);
  if(fallenTokens.some(t=>!returning?.has(t.tokenId)))reject('撤销会使棋子失去支撑，请先处理占位。');
  if(undo.eventCount!=null){
    scene.sceneEvents=sceneEvents;
    state.sceneEvents=clone(sceneEvents);
  }
  scene.tokens=tokens;
  world.actors=world.actors.map(a=>undo.actors.find(old=>old.id===a.id)||a);
  scene.fields=fields;
  scene.fieldTasks=undo.before.tasks;
  scene.fieldClock=undo.before.clock;
  for(const t of undo.tokens)for(const item of scene.attackAreas||[]){
    if(item.anchor?.type==='token'&&item.anchor.tokenId===t.id)item.origin={x:t.x,y:t.y};
  }
  const journal=scene.fieldJournal;
  journal.undo.pop();
  const receipt=journal.log.find(r=>r.id===undo.id);
  if(receipt)receipt.status='reverted';
  for(const msg of state.preferences.chatSystem?.messages||[]){
    if(msg.data?.kind==='field-result'&&msg.data.order===undo.id&&msg.data.sceneId===scene.id){
      msg.text='已撤销 · '+msg.text;
      msg.data.reverted=true;
    }
  }
}

// One batch covers all affected tokens, including simultaneous linked copies.
// All writes occur inside the private draft of applyWorldOperations.
export function beginFields(state,scene,map,context,kind,id=keyFor(context,kind)){
  const world=state.preferences.worldV2;
  const prior=scene.fieldJournal||{seq:0,spent:[],log:[],undo:[]};
  const seq=prior.seq+1;
  const order=id||'tick-'+seq;
  if(id&&prior.spent.includes(id))reject('该次区域操作已处理。','duplicate_resolution');
  const before=snapshot(scene);
  const clock=clone(before.clock);
  const undo={id:order,before,tokens:[],actors:[]};
  const hits=[],fired=new Map();
  let active;
  const regions=()=>active??=activeFields(scene.fields,deriveSceneState(scene.sceneEvents||[]),map)
    .map(f=>f.spell?.formulas?f:contactArea(f));
  function appendEvent(event){
    undo.eventCount??=scene.sceneEvents?.length||0;
    scene.sceneEvents=[...scene.sceneEvents||[],event];
    active=null;
  }
  const watch=t=>{
    cloneIndex(undo.tokens,t);
    if(t.actorLink!==false)cloneIndex(undo.actors,actorOf(world,t.actorId));
  };
  function apply(t,field,phase,decision=null,group){
    if(!t||t.placement!=='map')return;
    const key=JSON.stringify([field.id,subject(t),phase]);
    const period=field.frequency==='once'?0:clock.round;
    const lasting=field.frequency==='once'||field.frequency==='round';
    if(!decision){
      if(fired.has(key)&&(field.frequency!=='event'||fired.get(key)!==t.id))return;
      if(lasting&&clock.seen.some(s=>s.key===key&&s.period===period))return;
      fired.set(key,t.id);
      if(lasting)clock.seen.push({key,period,field:field.id});
    }
    if(hits.length>=512)reject('单次接触过多，请分批处理。');
    watch(t);
    const hitId='field-'+seq+'-'+(hits.length+1);
    const impact=fieldImpact(world,scene,t,field,hitId,context,decision,group);
    const row={id:hitId,tokenId:t.id,actorId:t.actorId,actorLink:t.actorLink!==false,fieldId:field.id,
      name:field.name,phase,round:clock.round,...impact};
    if(impact.pending) {
      if(decision)reject(impact.pending);
      const tasks=scene.fieldTasks??=[];
      if(tasks.length>=128)reject('请先完成未决的环境裁定。');
      tasks.push({id:hitId,tokenId:t.id,actorId:t.actorId,fieldId:field.id,phase,reason:impact.pending,
        name:field.name,revision:field.revision,binding:bound(t)});
    }
    hits.push(row);
    return impact;
  }
  function pulse(phase,tokenId,fieldId) {
    const recipients=new Set();
    for(const f of regions()){
      if((fieldId&&f.id!==fieldId)||!f.when.includes(phase))continue;
      if(f.spell?.formulas&&phase==='stay'){
        for(const {token,group} of spellContacts(f,scene.tokens,map))apply(token,f,phase,null,group);
        continue;
      }
      for(const t of scene.tokens){
        if(t.placement!=='map'||tokenId&&t.id!==tokenId||!containsField(f,origin(t,map),t.movement?.mode))continue;
        const key=f.id+'/'+subject(t);
        if(recipients.has(key))continue;
        recipients.add(key);
        apply(t,f,phase);
      }
    }
  }
  function remove(ids,expiring=false) {
    for(const f of scene.fields||[]){
      if(!ids.has(f.id)||!f.spell?.pitEventId)continue;
      const {event,conflicts}=pitClosure(scene,map,f,deriveSceneState(scene.sceneEvents||[]),environmentOccupancy);
      if(conflicts.length){
        if(!expiring)reject(conflicts[0].message);
        // An occupied pit cannot bury anyone or lock the combat clock.
        // Pause only this source and let the GM clear the landing.
        ids.delete(f.id);
        const {remaining,rounds,...held}=f;
        scene.fields=scene.fields.map(row=>row===f?
          {...held,revision:f.revision+1,duration:'manual',spell:{...f.spell,held:true}}:row);
      }else if(event)appendEvent(event);
    }
    // Expiry removes the terrain and its light. A judgment for contact that
    // already happened remains actionable even on the last tick.
    for(const task of scene.fieldTasks||[])if(ids.has(task.fieldId)&&!task.ended){
      const f=scene.fields.find(f=>f.id===task.fieldId);
      task.ended={id:f.id,name:f.name,source:f.source,revision:f.revision,frequency:f.frequency};
    }
    scene.fields=(scene.fields||[]).filter(f=>!ids.has(f.id));
    clock.seen=clock.seen.filter(row=>!ids.has(row.field));
    active=null;
  }
  function advance(){
    pulse('stay');
    clock.round++;
    clock.seen=clock.seen.filter(s=>!s.period);
    remove(new Set(scene.fields.filter(f=>f.remaining===1).map(f=>f.id)),true);
    scene.fields=scene.fields.map(f=>f.remaining?{...f,remaining:f.remaining-1}:f);
    active=null;
  }
  function turn(phase,tokenId){
    if(!tokenId)return;
    pulse(phase,tokenId);
    const ids=new Set(scene.fields.filter(f=>f.duration===phase&&f.untilTokenId===tokenId).map(f=>f.id));
    if(ids.size)remove(ids);
  }
  // Resolve contacts once in common path order. No preview rolls or per-token
  // commits. A later member can stop the entire group before the leader's hit.
  function moveParty(records,mode) {
    const events=[];
    for(const r of records){
      if(scene.fieldTasks?.some(row=>row.tokenId===r.token.id))reject('请等待区域裁定。','field_pending');
      const start=origin(r.token,map);
      const contacts=r.validation?.contactRoute;
      const points=(contacts||r.route).map(p=>({...p,floorId:p.floorId||start.floorId,
        elevationMeters:p.elevationMeters??start.elevationMeters}));
      for(const e of routeContacts(regions(),start,points,r.validation?.movementMode||mode)){
        const end=points[e.index], begin=e.index?points[e.index-1]:start;
        const i=contacts?end.index:e.index;
        const a=i?r.route[i-1]:start,b=r.route[i];
        const dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
        const project=t=>{
          if(!contacts||!den)return t;
          const p=along(begin,end,t);
          return Math.min(1,Math.max(0,((p.x-a.x)*dx+(p.y-a.y)*dy)/den));
        };
        events.push({r,e,i,t:project(e.t),through:project(e.through??1),length:Math.sqrt(den)*(map.metersPerUnit||1)});
      }
    }
    events.sort((a,b)=>a.i-b.i||a.t-b.t||a.r.tokenId.localeCompare(b.r.tokenId)||a.e.field.id.localeCompare(b.e.field.id));
    let halt;
    for(const item of events){
      if(halt&&(halt.i!==item.i||item.t-halt.t>1e-9))break;
      const hit=apply(item.r.token,item.e.field,item.e.phase);
      if(hit?.stop||hit?.pending)halt??=item;
    }
    if(!halt)return;
    const {i,t,length,through}=halt;
    const next=events.find(x=>x.i===i&&x.t>t)?.t??1;
    const u=t+Math.max(0,Math.min((Math.min(next,through)-t)/2,1e-5/Math.max(length,1e-8)));
    for(const r of records){
      const a=i?r.route[i-1]:origin(r.token,map), b=r.route[i];
      r.partyPrefix=[...r.route.slice(0,i),along(a,b,u)];
    }
  }
  function move(t,route,mode,landing=false,contactRoute=null){
    if(scene.fieldTasks?.some(row=>row.tokenId===t.id))reject('请等待主持人处理区域裁定。','field_pending');
    const start=origin(t,map);
    const points=(contactRoute||route).map(p=>({...p,floorId:p.floorId||start.floorId,elevationMeters:p.elevationMeters??start.elevationMeters}));
    const events=routeContacts(regions(),start,points,mode,{landing});
    let halted;
    for(const e of events){
      // Coincident boundaries have all been reached, even when one effect
      // stops the mover. Never apply a later portion of the requested path.
      if(halted&&(halted.index!==e.index||Math.abs(e.t-halted.t)>1e-9))break;
      const hit=apply(t,e.field,e.phase);
      if(!landing&&(hit?.stop||hit?.pending))halted??=e;
    }
    if(halted){
        const e=halted;
        const a=e.index?points[e.index-1]:start,b=points[e.index];
        // Settle just inside the reached interval so continuing after a save
        // does not count the same boundary twice. Never nudge past the next hit.
        const next=events.find(q=>q.index===e.index&&q.t>e.t)?.t??1;
        const length=Math.hypot(a.x-b.x,a.y-b.y)*(map.metersPerUnit||1);
        const t0=e.t+Math.min((Math.min(next,e.through??1)-e.t)/2,1e-5/Math.max(length,1e-8));
        return [...route.slice(0,contactRoute?b.index:e.index),along(a,b,t0)];
    }
  }
  function finish({linked,irreversible=false,force=false}={}){
    if(!hits.length&&!force)return false;
    if(undo.eventCount!=null)state.sceneEvents=clone(scene.sceneEvents);
    const journal=scene.fieldJournal??prior;
    scene.fieldJournal=journal;
    journal.seq=seq;
    if(id)journal.spent.push(id);
    scene.fieldClock=clock;
    for(const task of scene.fieldTasks||[]){
      if(!task.target)task.target=target(findToken(scene,task.tokenId));
    }
    const summary={id:order,kind,round:clock.round,status:'applied',hits};
    journal.log.push(summary);
    if(journal.log.length>80)journal.log.shift();
    if(irreversible)journal.undo=[];
    else {
      if(linked)undo.linked=linked;
      packFields(before,scene.fields);
      undo.after=afterKey(state,scene,undo);
      journal.undo.push(undo);
      while(journal.undo.length>8||journal.undo.length&&JSON.stringify(journal.undo).length>2500000)journal.undo.shift();
    }
    if(!hits.length)return true;
    const chat=state.preferences.chatSystem??={schemaVersion:1,messages:[]};
    const messages=chat.messages??=[];
    const bindings=new Map(scene.tokens.map(t=>[t.id,t]));
    for(const h of hits){
      const token=bindings.get(h.tokenId);
      const name=token?.name||actorOf(world,h.actorId)?.name||'棋子';
      const check=h.save?h.save.label+' '+h.save.total+' / '+h.save.dc+(h.save.passed?' 成功':' 失败'):'';
      const result=h.pending||[check,h.prone?'倒地':'',h.stop?'停步':'',h.formula,h.raw?'伤害 '+h.amount:'',h.decision?'已裁定':''].filter(Boolean).join(' · ');
      messages.push(createMessage({
        type:'combat',channel:'scene',sceneId:scene.id,text:[name,h.name,fieldTimings[h.phase],result].join(' · '),
        data:{kind:'field-result',sceneId:scene.id,order,tokenId:h.tokenId,actorId:h.actorId,actorLink:h.actorLink,
          ...(h.amount>0&&{impact:h.damageType})}}));
    }
    // A separate, small history for each target, so neither a room full of
    // NPCs nor a single repeating hazard can displace another player's log.
    const counts=new Map();
    let write=messages.length;
    for(let i=messages.length-1;i>=0;i--){
      const m=messages[i],d=m?.data;
      if(m?.type==='combat'&&d?.kind==='field-result'&&d.sceneId===scene.id){
        const t=bindings.get(d.tokenId),n=counts.get(d.tokenId)||0;
        if(n>=8||!t||t.actorId!==d.actorId||(t.actorLink!==false)!==d.actorLink)continue;
        counts.set(d.tokenId,n+1);
      }
      messages[--write]=m;
    }
    if(write)messages.splice(0,write);
    return true;
  }
  return {watch,regions,pulse,turn,advance,remove,move,moveParty,apply,finish,hits,order,appendEvent};
}

export function editField(state,scene,map,payload,context) {
  if(!['gm','offline'].includes(context.source?.role))reject('只有 GM 可以管理持续区域。','field_gm_only');
  const {environment:edit,resolutionId:id,guard}=payload;
  if(scene.id!==payload.sceneId||Object.keys(payload).some(k=>!['sceneId','environment','guard','resolutionId'].includes(k)))
    reject('请在当前场景单独操作区域。');
  if(scene.fieldJournal?.spent.includes(id))reject('该次区域操作已处理。','duplicate_resolution');
  const p=previewEnvironment(scene,map,edit,id);
  if(p.guard!==guard)reject('场景已变化，请重新预览。');
  if(p.conflicts.length)reject(p.conflicts[0].message);
  const {action,field}=p;
  const batch=beginFields(state,scene,map,context,action,id);
  if(field){
    if(scene.fieldTasks?.some(t=>t.fieldId===field.id))reject('该区域有尚未完成的裁定。');
    scene.fields=action==='create'?[...(scene.fields||[]),field]:scene.fields.map(f=>f.id===field.id?field:f);
    if(action==='create'&&field.when.includes('create'))batch.pulse('create',null,field.id);
  }else if(action==='remove')batch.remove(new Set([edit.fieldId]));
  else if(action==='advance'){
    if(combatOf(state)?.state==='active')reject('战斗中请使用下一回合推进时间。');
    if(!scene.fields?.length)reject('当前场景没有持续区域。');
    batch.advance();
  }else if(action==='endSource'){
    const ids=new Set((scene.fields||[]).filter(f=>['source','concentration'].includes(f.duration)&&f.source===edit.source).map(f=>f.id));
    if(!ids.size)reject('找不到待结束的来源。');
    scene.fields=scene.fields.map(f=>{
      const rounds=f.spell?.rounds;
      if(!rounds||!ids.delete(f.id))return f;
      for(const task of scene.fieldTasks||[])if(task.fieldId===f.id&&task.revision===f.revision)task.revision++;
      return {...f,duration:'rounds',rounds,remaining:rounds,revision:f.revision+1};
    });
    batch.remove(ids);
  }else if(action==='decide'){
    const task=scene.fieldTasks?.find(s=>s.id===edit.taskId);
    if(!task)reject('裁定已处理。');
    const t=findToken(scene,task.tokenId),f=task.ended||scene.fields?.find(o=>o.id===task.fieldId);
    if(edit.decision?.kind!=='dismiss'){
      if(!['pass','damage','prone'].includes(edit.decision?.kind)||!t||!f||t.placement!=='map'||f.revision!==task.revision||
        stableHash(target(t))!==stableHash(task.target))reject('未决对象已移动或绑定已变化，请驳回后重新裁定。');
      batch.apply(t,f,task.phase,edit.decision);
    }
    scene.fieldTasks=scene.fieldTasks.filter(s=>s!==task);
  }else if(action==='undo'){
    const journal=scene.fieldJournal,undo=journal?.undo.at(-1);
    if(!undo||edit.undoId!==undo.id||undo.linked)reject('请从关联操作撤销，或刷新后重试。');
    restore(state,scene,map,undo);
    journal.seq++;
    journal.spent.push(id);
    return {action:'scene.field',sceneId:scene.id,status:'reverted',resolutionId:id};
  }
  batch.finish({force:true});
  return {action:'scene.field',sceneId:scene.id,status:'applied',resolutionId:id,fieldId:field?.id||edit.fieldId||null};
}

export function needsFieldBatch(scene) {
  return Boolean(scene.fieldTasks?.length || scene.fields?.some(f=>f.when.length));
}

export function fieldBatch(state,scene,map,context,kind) {
  return needsFieldBatch(scene)?beginFields(state,scene,map,context,kind):null;
}

export function checkFieldTurn(state,scene,map,context,previous,current,roundChanged) {
  if(!scene.fields?.length)return;
  const batch=beginFields(state,scene,map,context,'turn');
  batch.turn('end',previous);
  if(roundChanged)batch.advance();
  batch.turn('start',current);
  batch.finish({irreversible:true,force:true});
}

export function checkLandings(state,scene,map,context,falls,id){
  if(!falls?.length||!scene.fields?.some(f=>f.when.length))return false;
  const batch=beginFields(state,scene,map,context,'landing','land-'+id);
  const active=batch.regions();
  for(const {tokenId} of falls){
    const token=findToken(scene,tokenId);
    if(!token)continue;
    for(const f of active)if(f.when.includes('enter')&&containsField(f,origin(token,map),'walk'))batch.apply(token,f,'enter');
  }
  return batch.finish({linked:id});
}

export function undoLanding(state,scene,map,id){
  const undo=scene.fieldJournal?.undo.at(-1);
  if(!undo||undo.linked!==id)reject('落点已有其他变化，暂时不能撤销。');
  restore(state,scene,map,undo,id);
  scene.fieldJournal.seq++;
}
