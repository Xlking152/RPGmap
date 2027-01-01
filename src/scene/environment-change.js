import {changedOpenings,openingWarnings} from '../engine/opening-support.js';
import {deriveSceneState} from '../engine/state.js';
import {pointInPolygon,polygonArea,polygonBounds,boundsOverlap} from '../engine/geometry.js';
import {createNavigationBase,createNavigationGrid,inspectDirectNavigationPath} from '../engine/navigation.js';
import {addDamage,createDamageLedger,damageFrame,locateDamage,mendDamage,cut,clip,join,merge,
  simpleRings,substantial} from '../engine/damage-space.js';
import {airborne,floorBase,isRoof,slabRing,supportAt} from '../engine/support.js';
import {resolveTokenFloorId} from '../engine/floors.js';
import {tokenDiameterMeters} from '../elevation/model.js';
import {stableHash} from '../status/model.js';
import {damageBasis} from './environment-projection.js';
import {previewField,permanentSurface} from './field-plan.js';
import {environmentScope,selectEnvironment} from './environment-plan.js';

const EPS=1e-7;
const round=n=>Math.round(n*1e6)/1e6;
const shapeCuts=(state,id)=>state.structuralCuts?.filter(c=>c.shapeIds?.includes(id)).map(c=>c.polygon)||[];
const difference=(a,b)=>join(cut(a,b),cut(b,a));


export function damageFor(record,derived){
  const {polygon,info:{id},feature,shapeId}=record;
  if(derived.destroyedObjectIds.includes(id))return clip(polygon,polygon);
  const hits=feature.shape?shapeCuts(derived,id):derived.clipHits.filter(h=>h.featureId===id).map(h=>h.polygon);
  if(!hits.length&&shapeId)hits.push(...shapeCuts(derived,shapeId));
  return clip(merge(hits),polygon);
}

function planItems(scope,selection,scene,before,base,op) {
  const {mode,edit,scale,type,repair,decorative}=scope;
  const items=[],anchors=[],changed=[];
  let displaced=false;
  const active=new Set(before.activeSceneEventIds);
  for(const record of selection.selected) {
    const {info,polygon,overlap,feature,shapeId}=record;
    const {id,floorId,kind}=info;
    const whole=(mode==='remove'||edit.entire===true&&scope.scope==='one')&&!edit.subtract?.length&&!record.clipped;
    const area=whole?clip(polygon,polygon):overlap;
    const old=damageFor(record,before);
    const previousMarks=before.surfaceMarks?.[id]||[];
    const target=repair&&base?clip(damageFor(record,base),area):[];
    const removed=repair?cut(clip(old,area),target):[];
    const fresh=repair?cut(target,old):cut(area,old);
    let effect=decorative?fresh:join(removed,fresh);
    const marks=[];
    for(const mark of previousMarks){
      const hit=clip(mark.polygon,area);
      effect=join(effect,hit);
      for(const ring of simpleRings(cut(mark.polygon,area)))marks.push({...mark,polygon:ring});
    }
    if(decorative) {
      if(feature.shape)continue;
      for(const ring of simpleRings(fresh))marks.push({grade:mode,polygon:ring});
    }
    if(repair&&base)for(const mark of base.surfaceMarks?.[id]||[]) {
      for(const ring of simpleRings(clip(mark.polygon,area))) {
        effect=join(effect,ring);
        marks.push({...mark,polygon:ring});
      }
    }
    if(!substantial(effect)&&!(mode==='remove'&&!before.destroyedObjectIds.includes(id)))continue;
    const historic=damageBasis(scene.sceneEvents||[],active,id,{outline:polygon,scale})?.anchor;
    const frame=historic?.frame || damageFrame(feature,scale);
    let ledger=historic?.ledger;
    if(!ledger) {
      ledger=createDamageLedger();
      if(substantial(old))ledger=addDamage(frame,ledger,polygon,old,'prior:'+op);
    }
    if(!decorative){
      if(repair)ledger=mendDamage(frame,ledger,polygon,area).ledger;
      const add=repair?target:mode==='remove'?area:fresh;
      if(substantial(add))ledger=addDamage(frame,ledger,polygon,add,op);
    }
    const projected=locateDamage(frame,ledger,polygon);
    if(projected.conflicts.length)throw Error(info.name+' · '+projected.conflicts.join('，'));
    let expected=decorative?old:repair?join(cut(old,area),target):join(old,area);
    if(!repair&&!decorative&&historic?.ledger.seams.length&&substantial(difference(expected,projected.geometry))){
      // Destroying a separating patch releases the old mouths' temporary
      // offsets. Verify that exact displacement, then recheck occupancy.
      const prior=locateDamage(frame,{parts:historic.ledger.parts,seams:ledger.seams},polygon);
      expected=join(prior.geometry,fresh);
      effect=join(effect,difference(old,prior.geometry));
      displaced=true;
    }
    if(substantial(difference(expected,projected.geometry)))throw Error(info.name+' 损伤归属不明确，请缩小选区。');
    const total=!feature.shape&&!substantial(cut(polygon,projected.geometry))&&
      (mode==='remove'||['door','window','prop','stair'].includes(kind)||before.destroyedObjectIds.includes(id)
      ||repair&&base?.destroyedObjectIds.includes(id));
    const entry={id,floorId,rings:projected.regions,...(total?{whole:true}:{}),...(feature.shape?{shape:true}:{}),
      ...(shapeId?{shapeIds:[shapeId]}:{}),...(marks.length?{marks}:{}),tier:type};
    items.push(entry);
    // The construction quantity belongs to the act of mending. Account for the
    // actual missing material once, even where several cuts overlap. Moving the
    // design later must never re-price the repair against the new outline.
    const work=repair&&substantial(removed)?{operationId:op,material:info.material,
      areaMeters2:round(polygonArea(removed)*scale*scale),rings:simpleRings(removed)}:null;
    if(ledger.parts.length||marks.length||work)anchors.push({id,frame,ledger,...(work?{work}:{})});
    const rings=simpleRings(effect);
    const change={...info,rings,area:round(polygonArea(effect)*scale*scale),whole:!!total};
    changed.push(change);
    record.change=change;
    record.effect=effect;
  }
  return {items,anchors,changed,displaced};
}

function planLevels(scope,selection,before,base) {
  const {floors,street,selected,repair,scale,mode,masks}=scope;
  const levels=[],changed=[];
  const slabRecords=[...new Set(selection.groups.values())].filter(g=>g.info.kind==='slab');
  for(const floor of selected) {
    const roof=isRoof(floor),index=floors.indexOf(floor);
    const key=roof?'roofBreaches':'floorSlabHits',kind=roof?'roof':'slab';
    const fid=floor.id;
    if(!roof&&index<1)continue;
    const surfaces=slabRecords.filter(g=>g.info.floorId===fid);
    const below=roof?floors.at(-1):floors[index-1];
    const footprint=floor===street?slabRing(below):slabRing(floor);
    let region=footprint?clip(scope.region,footprint):scope.region;
    if(!roof) {
      if(scope.scope==='one'||masks.only.length||surfaces.length){
        const hit=surfaces.filter(g=>!g.reason).map(g=>
          !scope.edit.subtract?.length&&!g.clipped&&(mode==='remove'||scope.edit.entire&&scope.scope==='one')?g.polygon:g.overlap);
        region=clip(merge(hit),footprint||scope.region);
      } else if(!scope.slab)continue;
    }
    if(!substantial(region))continue;
    const info={id:fid,floorId:fid,name:(floor.label||floor.name||fid)+(roof?'开口':'承重面'),kind};
    if(scope.scope!=='one')selection.candidates.push(info);
    if(masks.exclude.includes(fid)||masks.categories.includes(kind)){
      selection.skipped.push({...info,reason:'保护',rings:simpleRings(region)});
      continue;
    }
    const overlaps=d=>d?.[key]?.filter(h=>h.floorId===fid&&substantial(clip(h.polygon,region)))||[];
    const past=overlaps(before);
    const old=merge(past.map(h=>h.polygon));
    const target=repair?clip(merge(overlaps(base).map(h=>h.polygon)),region):region;
    const missing=cut(target,old),repaired=repair?cut(clip(old,region),target):[];
    const change=join(missing,repaired);
    if(!substantial(change))continue;
    const trim=repair?past.filter(h=>substantial(clip(h.polygon,repaired)))
      .map(h=>({id:h.id,rings:simpleRings(cut(h.polygon,repaired))})):[];
    const parts=[];
    const add=(shape,owner)=>{
      for(const polygon of simpleRings(shape)){
        parts.push(roof ? {polygon,belowFloorId:below.id}
          : {polygon,createsDropTo:below.id,fallHeightMeters:floorBase(floor)-floorBase(below),
            ...(owner?{slabFeatureId:owner}:{})});
      }
    };
    let remaining=missing;
    for(const g of surfaces)if(!g.reason&&substantial(remaining)){
      add(clip(remaining,g.polygon),g.info.id);
      remaining=cut(remaining,g.polygon);
    }
    add(remaining);
    levels.push({floorId:fid,roof,parts,trim});
    changed.push({...info,
      rings:simpleRings(change),area:round(polygonArea(change)*scale*scale)});
  }
  return {levels,changed};
}

// A local pit edit needs only intersecting bands. L1's paint order, however,
// is resolved against the entire L0 union. Keep that decomposition unchanged
// whenever an L1 region can reach this edit, or when exporting a full preset.
export function surfaceState(state,region) {
  const layers=[];
  if(!state)return layers;
  const bounds=region&&polygonBounds(region);
  const needsL1=state.l1Regions.some(l=>!bounds||boundsOverlap(bounds,polygonBounds(l.polygon),EPS));
  const craterBounds=state.craterRegions.map(r=>polygonBounds(r.polygon));
  for(const b of state.l0DepthBands){
    const box=polygonBounds(b.polygon);
    if(bounds&&!needsL1&&!boundsOverlap(bounds,box,EPS))continue;
    // Classify the whole band, never just its intersection with the brush.
    const last=state.craterRegions.findLast((r,i)=>boundsOverlap(box,craterBounds[i],EPS)
      &&substantial(clip(b.polygon,r.polygon)));
    layers.push({tier:'L0',polygon:b.polygon,pitDepthMeters:Math.abs(b.depthMeters),
      hits:b.hitCount,damageType:last?.damageType||''});
  }
  if(!needsL1)return layers;
  let filled=merge(layers.map(l=>l.polygon));
  for(const l of state.l1Regions.slice().reverse()) {
    for(const polygon of simpleRings(cut(l.polygon,filled)))layers.push({tier:'L1',polygon,damageType:l.damageType||''});
    filled=join(filled,l.polygon);
  }
  return layers;
}

// Keep the original order, depth increments and flood behaviour outside the
// edited patch. Only material inside the footprint is converted into new bands.
function planGround(scope,selection,history,base,scene) {
  if(!scope.ground)return {};
  const before=permanentSurface(scene,history);
  let region=selection.groundSelection;
  const bounds=polygonBounds(region);
  const near=row=>boundsOverlap(bounds,polygonBounds(row.polygon),EPS);
  if(scope.mode==='deepen'||scope.mode==='to_rubble'){
    const pits=merge(before.craterRegions.filter(near).map(r=>r.polygon));
    region=scope.mode==='deepen'?clip(region,pits):cut(region,pits);
  }
  if(!substantial(region))return {};
  const ground=[],changed=[];
  const write=(data,shape)=>{
    for(const polygon of simpleRings(shape)){
      ground.push({...data,polygon});
      changed.push(polygon);
    }
  };
  let outside=region;
  for(const prev of surfaceState(before,region)){
    const overlap=clip(prev.polygon,region);
    if(!substantial(overlap))continue;
    if(scope.repair)changed.push(...simpleRings(overlap));
    else if(prev.tier==='L0'&&scope.type==='L0'){
      const depth=scope.mode==='deepen'?round(prev.pitDepthMeters+scope.depth):Math.max(prev.pitDepthMeters,scope.depth);
      if(depth>1000)throw Error('重叠区坑深超过 1000 米，请缩小加深量。');
      write({...prev,pitDepthMeters:depth,hits:(prev.hits||1)+1,damageType:scope.edit.residue||prev.damageType},overlap);
      outside=cut(outside,overlap);
    }
  }
  if(scope.repair){
    for(const prev of surfaceState(base,region))write(prev,clip(prev.polygon,region));
  }else if(scope.mode!=='deepen')write({tier:scope.type,damageType:scope.edit.residue||'',
    ...(scope.type==='L0'?{pitDepthMeters:scope.depth,hits:1}:{})},outside);
  if(!changed.length)return {};
  const trimGround=[];
  for(const [tier,rows] of [['L0',history.craterRegions],['L1',history.l1Regions]]){
    for(const [index,row] of rows.entries()){
      if(before!==history&&scene.fields.some(f=>f.spell?.pitEventId===row.eventId))continue;
      // Keep original history indices for replay and undo, even when most
      // rows are outside the brush.
      if(!near(row)||!substantial(clip(row.polygon,region)))continue;
      trimGround.push({tier,index,eventId:row.eventId,rings:simpleRings(cut(row.polygon,region))});
    }
  }
  return {ground,trimGround,changed:{id:'ground',name:scope.repair?'地表修复':scope.type==='L1'?'废墟':'坑洞',
    floorId:scope.street.id,kind:'ground',rings:changed,area:round(polygonArea(merge(changed))*scope.scale**2)}};
}

function planLights(scope,selection,scene,map,before,base) {
  if(scope.pit||scope.decorative)return [];
  const lights=[];
  for(const l of scene.lights||map.lights||[]) {
    if(l.tokenId||l.actorId||l.itemId||l.spellId||l.state==='destroyed'||scope.masks.exclude.includes(l.attachedFeatureId))continue;
    const host=selection.groups.get(l.attachedFeatureId);
    if(host?.reason||!scope.scopeIds.includes(l.floorId||scope.street.id))continue;
    if((l.floorId||scope.street.id)===scope.street.id&&selection.protectedWater.length&&pointInPolygon(l,selection.protectedWater))continue;
    if(!host&& (scope.scope==='one'||scope.masks.only.length||scope.bridge==='only'))continue;
    if(!host?.change?.whole && !(host?.change && (scope.mode==='remove'||scope.edit.entire))&&!pointInPolygon(l,scope.region))continue;
    const info={id:l.id,name:l.name||l.id,kind:'light',floorId:l.floorId||scope.street.id};
    if(scope.scope!=='one')selection.candidates.push(info);
    if(scope.masks.exclude.includes(l.id)||scope.masks.categories.includes('light')){
      selection.skipped.push({...info,rings:[],reason:'保护'});
      continue;
    }
    const destroyed=before.destroyedLightIds.includes(l.id);
    const wantDestroyed=!scope.repair||!!base?.destroyedLightIds.includes(l.id);
    if(destroyed===wantDestroyed)continue;
    lights.push({...l,wantDestroyed});
  }
  return lights;
}
function changesAt(scope,selection,before,base,scene,map,op) {
  const features=planItems(scope,selection,scene,before,base,op);
  const upper=planLevels(scope,selection,before,base);
  const terrain=planGround(scope,selection,before,base,scene);
  const lights=planLights(scope,selection,scene,map,before,base);
  const changed=[...features.changed,...upper.changed,...(terrain.changed?[terrain.changed]:[])];
  const precision={version:1,items:features.items,levels:upper.levels,
    ...(terrain.ground?{ground:terrain.ground,trimGround:terrain.trimGround}:{})};
  return {changed,lights,precision,anchors:features.anchors,displaced:features.displaced};
}

// Compare actual movement footprints, including open doors, drawn geometry and
// host cutouts. A pre-existing obstruction elsewhere must not veto a repair.
function occupancyProbe(map) {
  let base;
  const grids=new Map();
  return (scene,derived,token,floorId,elevationMeters)=>{
    const movementMode=airborne(token)?'fly':'walk';
    let levels=grids.get(derived);
    if(!levels)grids.set(derived,levels=new Map());
    const key=JSON.stringify([floorId,elevationMeters,movementMode]);
    if(!levels.has(key)){
      base??=createNavigationBase(map);
      levels.set(key,createNavigationGrid(map,derived,base,{
        fields:scene.fields,appState:{preferences:{featureStates:scene.featureStates,occlusionShapes:scene.occlusionShapes}},
        moverContext:{floorId,elevationMeters,movementMode}
      }));
    }
    const point={x:token.x,y:token.y,elevationMeters};
    const result=inspectDirectNavigationPath(levels.get(key),point,point,{diameterMeters:tokenDiameterMeters(token)});
    return result.valid ? null : result.blockingFeatureId||result.reason;
  };
}

export function environmentOccupancy(scene,map,before,after,{eventId,repair=false,target=scene,unbury=false,returning,targetMap=map}={}) {
  const conflicts=[],fallenTokens=[],landings=[];
  const blocked=occupancyProbe(map);
  const nextBlocked=map===targetMap?blocked:occupancyProbe(targetMap);
  for(const token of scene.tokens||[]) {
    if(token.placement==='feature'||!Number.isFinite(token.x)||!Number.isFinite(token.y))continue;
    const floorId=resolveTokenFloorId(token,map),name=token.name||token.id;
    const old=supportAt(token,map,before,floorId),next=supportAt(token,targetMap,after,floorId);
    // On undo, a fallen token already has its original floor back. If its
    // height was implicit use that restored floor, not the bottom of the hole.
    const returned=returning?.has(token.id);
    const z=token.elevationMeters??(returned?next:old).elevationMeters;
    const hovering=airborne(token);
    if(repair) {
      const hit=nextBlocked(target,after,token,floorId,z);
      if(hit && (returned||hit!==blocked(scene,before,token,floorId,z)))
        conflicts.push({id:hit,tokenId:token.id,message:name+' 占用待恢复的位置，请先移开或缩小修补范围。'});
    }
    if(old.floorId===next.floorId&&Math.abs(old.elevationMeters-next.elevationMeters)<EPS&&!next.unsupported)continue;
    if(hovering&&!(unbury&&next.elevationMeters>z+EPS))continue;
    if(next.unsupported||next.elevationMeters>z+EPS){
      conflicts.push({tokenId:token.id,message:name+(next.unsupported?' 下方没有有效支撑。':' 会被埋入修好的地面，请先调整落点。')});
      continue;
    }
    if(next.floorId===floorId&&Math.abs(next.elevationMeters-z)<EPS)continue;
    if(next.floorId!==floorId&&nextBlocked(target,after,token,next.floorId,next.elevationMeters)){
      conflicts.push({tokenId:token.id,message:name+' 下方落点受阻，请先调整位置或修改范围。'});
      continue;
    }
    const hit=after.floorSlabHits.find(h=>h.floorId===floorId&&pointInPolygon(token,h.polygon));
    const fall={tokenId:token.id,fromFloorId:floorId,toFloorId:next.floorId,targetElevationMeters:next.elevationMeters,
      fallHeightMeters:round(Math.max(0,z-next.elevationMeters)),breachId:hit?.id||eventId};
    fallenTokens.push(fall);
    landings.push({...fall,name,x:token.x,y:token.y,fromElevationMeters:z});
  }
  return {conflicts,fallenTokens,landings};
}

export function checkTerrainUndo(scene,map,events,falls) {
  if(!(map?.width>0&&map.height>0))return;
  const returning=new Set(falls?.map(t=>t.tokenId));
  const restored=deriveSceneState(scene.sceneEvents);
  const active=new Set(restored.activeSceneEventIds);
  const checked=new Set();
  for(const e of scene.sceneEvents)for(const a of e.anchors||[]){
    if(!a.undoConflict||checked.has(a.id))continue;
    checked.add(a.id);
    const reason=damageBasis(scene.sceneEvents,active,a.id)?.anchor?.undoConflict;
    if(reason)throw Error('撤销后'+reason+'，请先调整该构件的设计。');
  }
  const check=environmentOccupancy(scene,map,deriveSceneState(events),restored,
    {repair:true,unbury:true,returning});
  if(check.conflicts.length||check.fallenTokens.some(t=>!returning.has(t.tokenId)))
    throw Error('后续占位已改变，撤销会使角色失去支撑或卡入物件。请先处理占位。');
}

export function previewEnvironment(scene,map,environment,resolutionId,world) {
  if(environment?.version===5)return previewField(scene,map,environment,resolutionId,environmentOccupancy);
  const scope=environmentScope(environment,map,resolutionId);
  const events=scene.sceneEvents||[];
  if(events.length>=5000)throw Error('场景记录已达上限，请新建场景。');
  if(events.some(e=>e.operationId===resolutionId))throw Error('这次修改已提交。');
  const before=deriveSceneState(events),selection=selectEnvironment(scope,map,scene);
  const base=scope.repair&&environment.baseline==='opening'?deriveSceneState(scene.openingEnvironment?.sceneEvents||[]):null;
  const {changed,lights,precision,anchors,displaced}=scope.mode==='none'?{changed:[],lights:[]}:changesAt(scope,selection,before,base,scene,map,resolutionId);
  const featureIds=precision?.items.filter(f=>!f.shape).map(f=>f.id)||[];
  const ids=lights.filter(l=>l.wantDestroyed).map(l=>l.id),id='cut-'+resolutionId;
  const event=changed.length||lights.length?{id,operationId:resolutionId,type:scope.repair?'restore':'damage',
    areaSnapshot:scope.area,destructionTier:scope.type,precision,
    ...(anchors.length?{anchors}:{}),
    ...(scope.repair?{featureIds:[],lightIds:lights.filter(l=>!l.wantDestroyed).map(l=>l.id),
      ...(ids.length?{destroyedLightIds:ids}:{})}:{objectIds:[],clipHits:[],destroyedLightIds:ids,
      lightStateSnapshots:lights.map(l=>({id:l.id,previousState:l.state||'lit'}))})}:null;
  if(event&&JSON.stringify(event).length>2400000)throw Error('单次修改过大，请缩小选区或分层处理。');
  const after=event?deriveSceneState([...events,event]):before;
  const openings=event?changedOpenings(map,before,after).filter(id=>!featureIds.includes(id)):[];
  featureIds.push(...openings);
  const occupancy=environmentOccupancy(scene,map,before,after,{eventId:id,repair:scope.repair||displaced});
  const warnings=openingWarnings(map,before,after,changed,scope.repair);
  if(openings.length)warnings.push((scope.repair?'恢复支撑':'失去支撑')+'的门窗数：'+openings.length);
  if(!scope.all&&!scope.repair&&!scope.decorative&&selection.selected.some(g=>g.change&&g.info.kind==='wall'
      &&scope.floors.some(f=>floorBase(f)>floorBase(scope.floors.find(l=>l.id===g.info.floorId))&&
        !scope.scopeIds.includes(f.id)&&(!slabRing(f)||substantial(clip(g.overlap,slabRing(f))))))) {
    warnings.push('上层结构可能悬空。需要连带坍塌时请明确勾选。');
  }
  if(occupancy.landings.length)warnings.push('只更新落点，坠落伤害由主持人裁定。');
  const guard=stableHash([scene.id,scene.mapPackage,map.fingerprint,environment,events,scene.featureStates,scene.occlusionShapes,
    scene.lights,scene.fields,scope.scopeIds,event,occupancy,(scene.tokens||[]).map(t=>[t.id,t.actorId,t.x,t.y,t.elevationMeters,t.floorId,airborne(t),tokenDiameterMeters(t)])]);
  // Resolve display labels only after sealing the geometry and positions.
  // Changing an actor's display name cannot change a fall or its receipt.
  const floorName=id=>{const f=scope.floors.find(f=>f.id===id);return f?.label||f?.name||id};
  for(const f of occupancy.landings){
    const actorId=scene.tokens.find(t=>t.id===f.tokenId)?.actorId;
    if(f.name===f.tokenId)f.name=world?.actors?.find(a=>a.id===actorId)?.name||f.name;
    f.fromLabel=floorName(f.fromFloorId);
    f.toLabel=floorName(f.toFloorId);
  }
  const ground=precision?.ground?.filter(row=>row.tier==='L0'&&substantial(clip(row.polygon,scope.region)))||[];
  return {event,guard,areaId:resolutionId,areaSnapshot:scope.area,featureIds,changed,skipped:selection.skipped,
    picked:selection.picked,candidates:selection.candidates,outline:scope.outline,protectedRings:scope.protectedRings,floorIds:scope.scopeIds,lights:lights.map(l=>l.name||l.id),
    targetIds:[],warnings,...occupancy,depths:[...new Set(ground.map(g=>g.pitDepthMeters))],
    areaMeters:round(polygonArea(merge(changed.flatMap(c=>c.rings)))*scope.scale**2)};
}
