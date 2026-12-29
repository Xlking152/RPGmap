import { spellFootprint } from './spell-footprint.js';
import { clip, cut, substantial, merge } from '../engine/damage-space.js';
import { deriveSceneState } from '../engine/state.js';
import { airborne, playableFloors, groundLevel, slabRing, supportAt } from '../engine/support.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { createNavigationBase, createNavigationGrid, inspectDirectNavigationPath } from '../engine/navigation.js';
import { tokenDiameterMeters } from '../elevation/model.js';
import { standingCheck } from '../interaction/standing.js';
import { stableHash } from '../status/stable-hash.js';
import { environmentOccupancy, previewEnvironment } from './environment-change.js';
import { activeFields, containsField, spellContacts } from './field-space.js';
import { beginFields, undoLanding } from './field-session.js';

const check=(ok,message)=>{if(!ok)throw Object.assign(Error(message),{code:'invalid_spell_ground'})};
const activeScene=state=>{
  const world=state.preferences.worldV2;
  return world.scenes.find(s=>s.id===world.activeSceneId);
};
const positions=scene=>stableHash(scene.tokens.map(t=>[t.id,t.actorId,t.actorLink,t.placement,t.floorId,t.x,t.y,t.elevationMeters]));

// A save is a move to the nearest clear edge, not permission to float above
// the hole. Test the original route and the new footprint; reserve each
// selected landing before looking for the next one.
function evade(scene,map,old,next,floorId,outline,landings,ids,conflicts){
  const reserved=scene.tokens.filter(t=>t.placement==='map'&&resolveTokenFloorId(t,map)===floorId&&
    !airborne(t)&&!landings.some(l=>l.tokenId===t.id));
  const base=createNavigationBase(map),scale=map.metersPerUnit||1;
  const path=createNavigationGrid(map,old,base,{fields:scene.fields,
    appState:{sceneEvents:scene.sceneEvents||[],preferences:scene},moverContext:{floorId,resolveSupport:true}});
  for(const landing of landings){
    if(!ids.has(landing.tokenId))continue;
    const t=scene.tokens.find(t=>t.id===landing.tokenId);
    const d=tokenDiameterMeters(t), radius=d/2/scale;
    const stand=standingCheck(map,scene,next,floorId,d,base);
    const candidates=[];
    for(let i=1;i<outline.length;i++){
      const [x,y]=outline[i-1],[u,v]=outline[i],len=Math.hypot(u-x,v-y);
      const dx=(u-x)/len,dy=(v-y)/len;
      const along=(t.x-x)*dx+(t.y-y)*dy;
      const away=Math.sign((t.x-x)*dy-(t.y-y)*dx||1)*(radius+.01/scale);
      for(const n of [along,len/2,0,len]){
        const p={x:x+dx*n-dy*away,y:y+dy*n+dx*away};
        candidates.push({...p,distance:Math.hypot(p.x-t.x,p.y-t.y)});
      }
    }
    const spot=candidates.sort((a,b)=>a.distance-b.distance).find(p=>
      reserved.every(r=>Math.hypot(r.x-p.x,r.y-p.y)*scale>=(d+tokenDiameterMeters(r))/2)&&
      stand(p)&&inspectDirectNavigationPath(path,t,p,{diameterMeters:d,allowBlockedStartEscape:false}).valid);
    if(!spot){conflicts.push({tokenId:t.id,message:landing.name+' 周围没有可用的避险落点。'});continue}
    const {x,y}=spot;
    reserved.push({...t,x,y});
    const elevationMeters=supportAt(spot,map,next,floorId).elevationMeters;
    Object.assign(landing,{x,y,avoided:true,elevationMeters,targetElevationMeters:elevationMeters,fallHeightMeters:0});
  }
}

function pitPlan(scene,map,id,spec,edit,before,avoidIds){
  const {floorId}=edit;
  const p=previewEnvironment(scene,map,{...edit,version:4,mode:'pit',depth:spec.depthMeters,bridge:'protect'},id);
  const event=p.event;
  check(event?.precision?.ground?.length&&!substantial(cut(p.outline,merge(event.precision.ground.map(r=>r.polygon)))),
    '请在完整陆地上造坑。');
  const ring=p.outline[0];
  // The timed opening is an independent P4 surface. Preserve pre-existing
  // craters and rubble so ending only this cast restores the previous depth.
  event.precision.ground=[{tier:'L0',pitDepthMeters:spec.depthMeters,polygon:ring,hits:1,damageType:''}];
  event.precision.trimGround=[];
  const after=deriveSceneState([...scene.sceneEvents||[],event]);
  const {landings,conflicts}=environmentOccupancy(scene,map,before,after,{eventId:event.id});
  if(landings.some(l=>scene.fieldTasks?.some(t=>t.tokenId===l.tokenId)))
    conflicts.push({message:'坑内有棋子尚未完成区域裁定，请先处理。'});
  const ids=new Set(avoidIds);
  check(ids.size===avoidIds.length&&[...ids].every(id=>landings.some(l=>l.tokenId===id)),'避险对象已变化，请重新预览。');
  for(const l of landings)Object.assign(l,{fromX:l.x,fromY:l.y,floorId:l.toFloorId,elevationMeters:l.targetElevationMeters,avoided:false});
  if(ids.size)evade(scene,map,before,after,floorId,ring,landings,ids,conflicts);
  return {event,landings,conflicts};
}

// Geometry and rule values are reconstructed by the host. Only point,
// heading and approved avoiders come from the placement request.
export function planSpellField({scene,map,id,resolutionId,profile,floorId,point,headingDeg=0,
  avoidIds=[],player=false,tokens=[],issue}){
  const spec=profile.ground;
  const {kind,lengthMeters:length,widthMeters:width,rounds,duration,heightMeters}=spec;
  const fire=kind==='fireWall',water=kind==='waterWall',wall=kind==='stoneWall'||fire||water,pit=kind==='pit';
  const extra=water||kind==='difficult'||kind==='fire';
  check(wall||pit||kind==='oil'||extra,'未声明此种地图效果。');
  if(extra){
    check(duration==='rounds'&&(!water||length<=spec.maxLengthMeters),'请核对持续时间和允许尺寸。');
    if(spec.contact)check(Array.isArray(spec.contact.when)&&!spec.contact.when.includes('create'),'创建时的效果须由施法动作结算。');
  }
  check(Array.isArray(avoidIds)&&(!avoidIds.length||pit&&!player),'只有主持人可以确认造坑避险。');
  check(point&&[point.x,point.y,headingDeg].every(Number.isFinite),'请指定地图落点与方向。');
  if(player)scene={...scene,tokens};
  const scale=map.metersPerUnit||1;
  const heading=headingDeg%360;
  const {area,axis,outline:[region]}=spellFootprint(spec,point,heading,scale);
  const {origin}=area;
  area.sourceFloorId=floorId;
  check(region.every(([x,y])=>x>=-1e-8&&x<=map.width+1e-8&&y>=-1e-8&&y<=map.height+1e-8),'请将完整施法范围放在地图内。');
  const floors=playableFloors(map),floor=floors.find(f=>f.id===floorId);
  const before=deriveSceneState(scene.sceneEvents||[]),ground=groundLevel(floors);
  check(floor&&(!pit||floor===ground),'临时坑只能施放在地表层。');
  const slab=floor!==ground&&slabRing(floor);
  check(!(slab&&substantial(cut(region,slab)))&&
    !before.floorSlabHits.some(h=>h.floorId===floorId&&substantial(clip(h.polygon,region)))&&
    !(floor===ground&&before.craterRegions.some(c=>substantial(clip(c.polygon,region)))),
    '请避开楼板缺口和已有深坑，保证整片区域有支撑。');
  const edit={version:5,mode:'field',floorId,origin,shape:wall?'line':'rectangle',distance:length,width,heading,
    ...(wall&&{points:axis})};
  const name=profile.action.name;
  const config={kind:pit?'difficult':kind,name,source:name+' · '+id.slice(-8),duration,rounds,
    height:heightMeters,thickness:width,difficult:kind==='difficult',breakable:kind==='stoneWall',
    ...(water&&{blocksMovement:spec.blocksMovement,blocksVision:spec.blocksVision}),
    ...(extra&&spec.contact&&{consequence:'damage',amount:spec.contact.amount,damageType:spec.contact.damageType,
      when:spec.contact.when,frequency:spec.contact.frequency}),
    ...(fire&&{blocksVision:true,when:['enter','stay'],frequency:'event',consequence:'gm',
      [spec.hotSide==='left'?'heatLeft':'heatRight']:spec.farMeters}),
    ...(kind==='oil'&&{when:['enter'],frequency:'event',consequence:'gm'})};
  const p=previewEnvironment(scene,map,{...edit,config},id);
  p.warnings=p.warnings.filter(w=>!w.includes(config.source));
  if(wall&&p.conflicts.length)p.conflicts=[{message:'墙线占用棋子所在位置，请调整落点、方向或长度。'}];
  const field=p.field;
  const spell={sourceId:resolutionId||id};
  field.spell=spell;
  if(fire)Object.assign(spell,{formulas:spec.formulas,nearMeters:spec.nearMeters,rounds});
  let landings=[],event,targets=[],groups={};
  if(pit){
    const result=pitPlan(scene,map,id,spec,edit,before,avoidIds);
    event=result.event;
    landings=result.landings;
    field.kind='pit';
    spell.pitEventId=event.id;
    p.conflicts.push(...result.conflicts);
    p.warnings.push('避险与坠落伤害由主持人裁定。到期前请清空坑底。');
  }else if(fire||kind==='oil'){
    const contacts=spellContacts(activeFields([field],before,map)[0],scene.tokens,map);
    targets=contacts.map(c=>c.token);
    if(fire)groups=Object.fromEntries(contacts.map(c=>[c.token.id,c.group]));
  }
  if(p.conflicts.length)issue?.('spell_ground_conflict',p.conflicts[0].message);
  const preview={...spec,floorId,outline:p.outline,heatRings:p.heatRings,groups,landings,
    ...(wall&&{axis}),warnings:p.warnings,conflicts:p.conflicts};
  return {sceneId:scene.id,preview,targets,groups,area,field,event,landings};
}

export function applySpellField(state,plan,context){
  const scene=activeScene(state),map=context.mapPackage;
  const {field,event,landings}=plan;
  check(scene?.id===plan.sceneId&&!plan.preview.conflicts.length&&!scene.fields?.some(f=>f.id===field.id),
    '地图效果已变化，请重新预览。');
  const batch=beginFields(state,scene,map,context,'spell',field.id);
  scene.fields=[...(scene.fields||[]),field];
  if(event){
    batch.appendEvent({...event,createdAt:context.now||new Date().toISOString()});
    for(const l of landings){
      const t=scene.tokens.find(o=>o.id===l.tokenId);
      batch.watch(t);
      const {x,y,floorId,elevationMeters}=l;
      Object.assign(t,{x,y,floorId,elevationMeters});
      for(const item of scene.attackAreas||[])if(item.anchor?.type==='token'&&item.anchor.tokenId===t.id)item.origin={x,y};
      for(const f of batch.regions()){
        if(f.when.includes('enter')&&containsField(f,t,'walk')&&!containsField(f,{x:l.fromX,y:l.fromY,
          floorId:l.fromFloorId,elevationMeters:l.fromElevationMeters},'walk'))batch.apply(t,f,'enter');
      }
    }
  }
  // Initial targets have already been resolved by the action pipeline.
  // No second create/enter pulse and no separate GM-undoable map change.
  batch.finish({linked:field.id,force:true});
  return {sceneId:scene.id,id:field.id,positions:positions(scene)};
}

export function undoSpellField(state,undo,context){
  const scene=activeScene(state);
  check(scene?.id===undo.sceneId&&positions(scene)===undo.positions,'棋子已移动，请检查施法后的变化。');
  undoLanding(state,scene,context.mapPackage,undo.id);
}
