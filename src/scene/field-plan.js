import { attackAreaToPolygon, polygonArea, polygonBounds } from '../engine/geometry.js';
import { box, clip, cut, simpleRings, substantial } from '../engine/damage-space.js';
import { playableFloors, groundLevel, slabRing, floorBase } from '../engine/support.js';
import { deriveSceneState } from '../engine/state.js';
import { MAX_SCENE_LIGHTS } from '../vision/lighting-model.js';
import { stableHash } from '../status/model.js';
import { environmentScope } from './environment-plan.js';
import { fieldKinds, isWall, liveGeometry, partId, fieldTimings, contactArea } from './field-space.js';

export { fieldTimings };
import { check, number, pick, stroke, fieldLight, fieldRules } from './field-config.js';

function draw(edit,map,id,floor,derived,wall,thickness){
  const line=edit.shape==='line';
  const points=edit.points;
  if(line){
    check(wall&&Array.isArray(points)&&points.length>=2&&points.length<=96,'墙线需要 2 至 96 个端点。');
    for(const p of points){
      check(Array.isArray(p)&&p.length===2,'墙线坐标无效。');
      number(p[0],0,map.width);number(p[1],0,map.height);
    }
  }
  const shape=line?'circle':edit.shape||'circle';
  const scope=environmentScope({version:4,mode:'breach',origin:edit.origin,floorId:floor.id,shape,points,
    distance:edit.distance,width:edit.width,heading:edit.heading,angle:edit.angle,
    subtract:wall?undefined:edit.subtract},map,id);
  let region=scope.region,protectedRings=scope.protectedRings,axis;
  if(wall){
    const rim=line?points:shape==='polygon'?points:attackAreaToPolygon(scope.area,{segments:48});
    axis=[...rim];
    if(!line&&(rim[0][0]!==rim.at(-1)[0]||rim[0][1]!==rim.at(-1)[1]))axis.push(rim[0]);
    region=clip(stroke(axis,thickness/(2*(map.metersPerUnit||1))),box(0,0,map.width,map.height));
    const masks=edit.subtract||[];
    check(Array.isArray(masks)&&masks.length<=16,'每次最多扣除 16 块选区。');
    for(const p of masks){
      const mask=environmentScope({version:4,mode:'breach',floorId:floor.id,shape:'polygon',origin:edit.origin,points:p},map,id).region;
      protectedRings.push(...simpleRings(clip(region,mask)));
      region=cut(region,mask);
    }
  }
  const ground=groundLevel(playableFloors(map));
  if(floor.id!==ground.id&&slabRing(floor))region=clip(region,slabRing(floor));
  if(!wall)for(const h of derived.floorSlabHits||[])if(h.floorId===floor.id)region=cut(region,h.polygon);
  check(substantial(region),'该层没有可用选区，请检查楼板和排除范围。');
  const rings=simpleRings(region);
  check(rings.length<=96&&rings.flat().length<=2048,'轮廓太复杂，请分段放置。');
  return {rings,protectedRings,axis};
}

export function fieldGuard(scene,edit,id) {
  return stableHash([scene.id,scene.mapPackage,edit,id,scene.sceneEvents,scene.fields,scene.fieldClock,scene.fieldJournal?.seq,
    scene.fieldTasks,scene.lights,scene.featureStates,scene.occlusionShapes,
    scene.tokens?.map(t=>[t.id,t.actorId,t.actorLink,t.floorId,t.x,t.y,t.elevationMeters,t.size,t.movement])]);
}

// Target only this source's surviving crater bands. Never replay the old
// ground over a newer blast or remove an earlier event from the log:
// following P4 trims address the historical band indices.
function pitEndRecord(before,ids) {
  const trimGround=[];
  before.craterRegions.forEach((row,index)=>{
    if(ids.has(row.eventId))trimGround.push({tier:'L0',index,eventId:row.eventId,rings:[]});
  });
  if(trimGround.length)return {id:trimGround[0].eventId+'-end',type:'restore',featureIds:[],lightIds:[],
    precision:{version:1,items:[],levels:[],ground:[],trimGround}};
}

// A preset or an ordinary P4 edit records the permanent terrain underneath
// temporary openings, without copying the timed depth or cutting its bands.
export function permanentSurface(scene,before) {
  const ids=new Set(scene.fields?.map(f=>f.spell?.pitEventId).filter(Boolean));
  const event=ids.size&&pitEndRecord(before,ids);
  return event?deriveSceneState([...scene.sceneEvents,event]):before;
}

export function pitClosure(scene,map,field,before,occupancy) {
  const event=pitEndRecord(before,new Set([field.spell.pitEventId]));
  if(!event)return {conflicts:[]};
  const after=deriveSceneState([...scene.sceneEvents,event]);
  const {conflicts}=occupancy(scene,map,before,after,{repair:true,unbury:true});
  if(scene.sceneEvents.length>=5000)conflicts.push({message:'场景记录已达上限，无法关闭临时坑。'});
  return {event,conflicts};
}

export function previewField(scene,map,edit,id,occupancy) {
  check(edit?.version===5&&edit.mode==='field'&&/^env-[a-z0-9-]{1,72}$/i.test(id),'持续区域操作无效。');
  const action=pick(edit.action??'create',['create','update','redraw','remove','advance','endSource','undo','decide']);
  const old=scene.fields?.find(f=>f.id===edit.fieldId);
  const create=action==='create',redraw=create||action==='redraw';
  if(!create&&['update','redraw','remove'].includes(action))check(old,'效果已结束，请重新选择。');
  if(old?.spell)check(action!=='update'&&action!=='redraw','请移除法术后另建区域。');
  const warnings=[],conflicts=[],lights=[],changed=[],before=deriveSceneState(scene.sceneEvents||[]);
  let field,protectedRings=[],region=[],heatRings=[];
  const scale=map.metersPerUnit||1;
  if(redraw||action==='update'){
    const v=edit.config;
    check(!create||!edit.fieldId,'新建区域不接受已有对象编号。');
    check(v&&typeof v==='object'&&typeof v.kind==='string'&&Object.hasOwn(fieldKinds,v.kind),'请选择区域种类。');
    check(!create||(scene.fields?.length||0)<128,'每场最多 128 个持续区域。');
    check(!old||redraw||old.kind===v.kind,'更换种类时请重画轮廓。');
    const floorId=redraw?edit.floorId:old.floorId;
    const floor=playableFloors(map).find(f=>f.id===floorId);
    check(floor,'请指定有效楼层。');
    const rules=fieldRules(v,v.kind);
    if(rules.untilTokenId)check(scene.tokens?.some(t=>t.id===rules.untilTokenId),'结束时点需要本场的棋子。');
    const wall=isWall(v.kind),thickness=number(v.thickness??.4,.05,20);
    if(old&&!redraw&&wall)check(old.thickness===thickness,'改变厚度时请重画墙线。');
    const drawing=redraw?draw(edit,map,id,floor,before,wall,thickness):old;
    protectedRings=drawing.protectedRings||[];
    field={...rules,id:old?.id??id,surface:redraw?id:old.surface,revision:(old?.revision||0)+1,
      floorId,base:floorBase(floor),rings:drawing.rings,
      ...(wall&&{axis:drawing.axis,thickness,scale}),
      ...(rules.rounds&&{remaining:old?.rounds===rules.rounds?old.remaining:rules.rounds})};
    check(!create||!old,'重复的持续区域标识。');
    if(redraw)check(!field.rings.some((_,i)=>map.features?.some(f=>f.id===partId(field,i))),'构件编号冲突。');
    region=liveGeometry(field,before);
    check(substantial(region)||!redraw,'没有有效区域。');
    if(v.light) {
      field.light=fieldLight(v.light,old,region,scale,redraw);
      const nearby=[...(scene.lights||map.lights||[])];
      for(const f of scene.fields||[])if(f!==old&&f.light) {
        for(const [x,y] of f.light.points)nearby.push({x,y,floorId:f.floorId});
      }
      check(nearby.length+field.light.points.length<=MAX_SCENE_LIGHTS,'超出场景光源预算。');
      if(field.light.lit)lights.push(field.name+' × '+field.light.points.length);
      if(nearby.some(l=>(!l.floorId||l.floorId===floorId)&&field.light.points.some(([x,y])=>Math.hypot(x-l.x,y-l.y)*scale<1.5)))
        warnings.push('同层附近已有灯具，请检查是否要关闭附带光源。');
    }
    if(field.blocksMovement) {
      const target={...scene,fields:[...(scene.fields||[]).filter(f=>f!==old),field]};
      conflicts.push(...occupancy(scene,map,before,deriveSceneState([...scene.sceneEvents||[]]),{repair:true,target}).conflicts);
    }
    if(field.consequence!=='none')warnings.push(field.source+' · '+field.when.map(k=>fieldTimings[k]).join('、'));
    if(field.heatLeft||field.heatRight){
      const contact=contactArea({...field,region,bounds:polygonBounds(region)});
      heatRings=simpleRings(cut(clip(contact.region,box(0,0,map.width,map.height)),region));
      warnings.push('按绘制方向，左侧延伸 '+field.heatLeft+' 米，右侧 '+field.heatRight+' 米。橙色为额外接触区。');
    }
    if(field.difficult)warnings.push('困难路段按交集计费，重合部分只计一次。');
    if(old&&redraw)warnings.push('重新放置后使用新轮廓，旧位置的损伤不会带到新位置。');
  }else if(action==='remove')region=liveGeometry(old,before);
  if(action==='advance'||action==='remove'){
    for(const f of scene.fields||[]){
      if(!f.spell?.pitEventId||(action==='advance'?f.remaining!==1:f!==old))continue;
      conflicts.push(...pitClosure(scene,map,f,before,occupancy).conflicts);
    }
  }
  if(action==='advance')warnings.push('处理每轮停留并推进剩余期限。战斗中请使用下一回合。');
  if(action==='undo'){
    const undo=scene.fieldJournal?.undo.at(-1);
    const entry=scene.fieldJournal?.log.find(r=>r.id===undo?.id);
    if(!undo||undo.id!==edit.undoId||undo.linked)conflicts.push({message:'该次操作已不能单独撤销。'});
    else warnings.push('将恢复最近操作前的区域和时钟，涉及 '+undo.tokens.length+' 枚棋子、'+(entry?.hits.length||0)+' 次接触。');
  }
  if(action==='decide'){
    const task=scene.fieldTasks?.find(t=>t.id===edit.taskId);
    const t=scene.tokens?.find(t=>t.id===task?.tokenId);
    const title={pass:'通过',prone:'倒地',damage:'扣血 '+edit.decision?.amount,dismiss:'驳回'}[edit.decision?.kind];
    if(!task||!title)conflicts.push({message:'裁定对象无效。'});
    else warnings.push((t?.name||task.tokenId)+' · '+task.name+' · '+title);
  }
  if(action==='endSource'){
    const ending=scene.fields?.filter(f=>['source','concentration'].includes(f.duration)&&f.source===edit.source)||[];
    for(const f of ending){
      const r=liveGeometry(f,before);
      changed.push({id:f.id,name:f.name,floorId:f.floorId,area:polygonArea(r)*scale*scale,rings:simpleRings(r)});
    }
    for(const f of ending)if(f.spell?.rounds)warnings.push(f.name+' 结束专注后仍持续 '+f.spell.rounds+' 轮。');
    warnings.push('将结束 '+edit.source+' 的 '+ending.length+' 项来源，保留已结算的后果。');
  }
  const outline=simpleRings(region),display=field||old;
  const areaMeters=Number((polygonArea(region)*scale*scale+changed.reduce((sum,f)=>sum+f.area,0)).toFixed(3));
  if(display)changed.push({id:display.id,name:display.name,floorId:display.floorId,area:areaMeters,rings:outline});
  return {guard:fieldGuard(scene,edit,id),field,action,event:{type:'field',id},changed,outline,areaMeters,protectedRings,
    heatRings,skipped:[],candidates:[],landings:[],fallenTokens:[],floorIds:display?[display.floorId]:[...new Set(changed.map(c=>c.floorId))],depths:[],warnings,conflicts,lights};
}
