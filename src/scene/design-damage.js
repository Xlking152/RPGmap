// Host-only design migration. The event sequence stays linear so that ordinary
// undo can still remove the last actual hit or repair. Never fire an area again.
import { deriveSceneState } from '../engine/state.js';
import { featureToPolygon, normalizePolygonGeometry } from '../engine/geometry.js';
import { groundLevel, playableFloors } from '../engine/support.js';
import { addDamage, clip, createDamageLedger, cut, damageFrame, locateDamage, merge,
  reframeDamage, simpleRings, substantial } from '../engine/damage-space.js';
import { resolveEffectiveOcclusionShapes, occlusionShapeFloor } from '../vision/occlusion-model.js';
import { stairProxies } from './environment-plan.js';
import { damageBasis, recordAreaHit } from './environment-projection.js';
import { checkDesignConnections, flightId } from './design-damage-checks.js';
import { apertureProjection } from './design-damage-levels.js';

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ringOf=shape=>normalizePolygonGeometry(shape)[0][0];
const winding=shape=>{
  const r=ringOf(shape);
  return r.slice(1).reduce((sum,[x,y],i)=>sum+x*r[i][1]-y*r[i][0],0)<0;
};
const mirrored=frame=>frame.u[0]*frame.n[1]<frame.u[1]*frame.n[0];
const floorOf=(side,f)=>f.floorId||side.street;
const kindOf=(side,f)=>side.flights.has(f.id)?'stair':f.supportSurface?'slab':
  f.bridgeOverWater?'bridge':f.category||f.kind||'object';
const host=f=>f?.interaction?.hostFeatureId||f?.hostFeatureId;
const keys=(a,b)=>new Set([...a.keys(),...b.keys()]);

function index(scene,map,conflict) {
  const features=new Map(),flights=new Map(),shapeOwners=new Map(),shapeIds=new Map();
  const street=groundLevel(playableFloors(map)).id;
  for(const s of map.portals||[])if(s.stair&&s.kind==='floor'){
    const id=flightId(s);
    if(flights.has(id))conflict(id,'多段楼梯使用同一标识，请先确认对应关系。');
    flights.set(id,s);
  }
  for(const f of [...map.features||[],...stairProxies(map)])features.set(f.id,f);
  const shapes=resolveEffectiveOcclusionShapes(map,scene);
  for(const s of shapes){
    if(!s.enabled)continue;
    if(!s.featureId)features.set(s.id,{id:s.id,category:s.kind,polygon:s.points,shape:true,
      hostFeatureId:s.hostShapeId,floorId:occlusionShapeFloor(s,map,shapes)});
    const owner=s.featureId||s.id;
    shapeOwners.set(s.id,owner);
    if(!shapeIds.has(owner))shapeIds.set(owner,[]);
    shapeIds.get(owner).push(s.id);
  }
  return {scene,map,features,flights,street,shapeOwners,shapeIds,scale:map.metersPerUnit||1};
}

function compare(before,after,transforms) {
  const changed=new Set(),moved=new Set();
  for(const id of keys(before.features,after.features)){
    const prior=before.features.get(id),next=after.features.get(id);
    if(!prior||!next||before.scale!==after.scale||Object.hasOwn(transforms,id)||
      floorOf(before,prior)!==floorOf(after,next)||kindOf(before,prior)!==kindOf(after,next)||
      host(prior)!==host(next)||!same(before.shapeIds.get(id),after.shapeIds.get(id))||
      !same(featureToPolygon(prior),featureToPolygon(next)))moved.add(id);
    if(moved.has(id)||!same(prior?.capabilities?.navigation,next?.capabilities?.navigation))changed.add(id);
  }
  for(const id of keys(before.flights,after.flights)){
    if(!same(before.flights.get(id),after.flights.get(id)))changed.add(id);
  }
  return {moved,changed};
}

function eventIds(event,before) {
  return new Set([...(event.precision?.items||[]).map(i=>i.id),...event.objectIds||[],
    ...(event.clipHits||[]).map(h=>h.featureId),...(event.shapeIds||[]).map(id=>before.shapeOwners.get(id)),
    ...(event.floorSlabHits||[]).map(h=>h.slabFeatureId)].filter(Boolean));
}

// Native area attacks record explicit hits on the original map. Convert only
// those named hits, clipped to their own original feature. Generic old records
// with no geometry or provenance are not sufficient to infer a new location.
function areaRecord(event,id,before,previous) {
  if(event.areaSnapshot?.destructionVersion!==2)throw Error('缺少可核对的损伤定位记录。');
  const f=before.features.get(id),floorId=floorOf(before,f);
  const outline=featureToPolygon(f);
  const shapeIds=(event.shapeIds||[]).filter(key=>before.shapeOwners.get(key)===id);
  const hits=(event.clipHits||[]).filter(h=>h.featureId===id);
  const slabs=(event.floorSlabHits||[]).filter(h=>h.slabFeatureId===id);
  const destroyed=event.objectIds?.includes(id);
  const whole=!!(destroyed||previous?.item.whole);
  const pieces=hits.concat(slabs).map(h=>h.polygon);
  if(!pieces.length&&shapeIds.length){
    if(event.craterPolygon)pieces.push(event.craterPolygon);
    else for(const row of event.floorSlabHits||[])if(row.floorId===floorId)pieces.push(row.polygon);
  }
  const geometry=whole?outline:clip(merge(pieces),outline);
  if(!substantial(geometry))throw Error('命中记录与旧构件轮廓不符，请先确认损伤归属。');
  const anchor=recordAreaHit(id,previous?.anchor,outline,before.scale,geometry,event.id,whole);
  const rings=locateDamage(anchor.frame,anchor.ledger,outline).regions;
  const item={id,floorId,whole,rings,tier:event.destructionTier||'L4',...(f.shape?{shape:true}:{}),
    ...(shapeIds.length?{shapeIds}:{}),...(previous?.item.marks?{marks:previous.item.marks}:{})};
  return {item,anchor,raw:{destroyed:!!destroyed,hits,slabs,shapeIds}};
}

function originalRecord(event,id,before,previous) {
  const item=event.precision?.items?.find(i=>i.id===id);
  if(!item)return areaRecord(event,id,before,previous);
  let anchor=event.anchors?.find(a=>a.id===id);
  if(!anchor&&(item.rings.length||item.marks?.length||item.whole)){
    // A materialized opening has already been checked against this package.
    if(event.id!=='opening-environment')throw Error('缺少可核对的损伤定位记录。');
    const outline=featureToPolygon(before.features.get(id));
    const frame=damageFrame(outline,before.scale);
    const ledger=addDamage(frame,createDamageLedger(),outline,merge(item.rings),event.id);
    anchor={id,frame,ledger};
  }
  return {item,anchor};
}

// Once endpoint numbering changes, keep the index of the edge that still runs
// along the original A → B direction. The next resize no longer has the same
// footprint and cannot infer that earlier renumbering from shape equality.
function edgeAlong(outline,[u,v]) {
  const ring=ringOf(outline);
  for(let i=0;i+1<ring.length;i++){
    const x=ring[i+1][0]-ring[i][0],y=ring[i+1][1]-ring[i][1];
    if(x*u+y*v>0&&Math.abs(x*v-y*u)<1e-7*Math.hypot(x,y))return i;
  }
}

function projectRecord(record,before,after,transform,historical) {
  const {item,anchor,raw}=record,{id}=item;
  if(!anchor)return record;
  const next=after.features.get(id),outline=featureToPolygon(next),prior=featureToPolygon(before.features.get(id));
  const source=anchor.source||{mapId:before.map.id||'',version:before.map.version||'',fingerprint:before.map.fingerprint||'',
    outline:prior,item,frame:anchor.frame,ledger:anchor.ledger,...(raw?{raw}:{})};
  const options={...transform,historical};
  const frame={...source.frame,edge:anchor.frame.edge??edgeAlong(prior,anchor.frame.u)};
  if(!transform&&!same(outline,prior)&&!substantial(cut(outline,prior))&&!substantial(cut(prior,outline))){
    frame.edge=edgeAlong(outline,anchor.frame.u);
    if(frame.edge==null)options.axis=[[0,0],anchor.frame.u];
    options.mirror=mirrored(anchor.frame);
  }
  if(options.mirror==null)options.mirror=mirrored(anchor.frame)!==(winding(before.features.get(id))!==winding(outline));
  else if(transform)options.mirror=mirrored(anchor.frame)!==options.mirror;
  const result=reframeDamage(source.item,{id,frame,ledger:source.ledger},outline,after.scale,options);
  if(result.conflicts.length&&!historical)throw Error(result.conflicts.join('，'));
  result.anchor={...result.anchor,source,...(anchor.work?{work:anchor.work}:{})};
  if(result.conflicts.length)result.anchor.undoConflict=result.conflicts.join('，');
  if(after.shapeIds.has(id))result.item.shapeIds=after.shapeIds.get(id);
  else delete result.item.shapeIds;
  return result;
}

function migrate(before,after,moved,transforms,conflict) {
  const events=before.scene.sceneEvents||[],active=new Set(before.state.activeSceneEventIds);
  const prior=new Map(),levels=apertureProjection(before,after,moved,conflict);
  const latest=new Map();
  for(const event of events)if(active.has(event.id)){
    if(event.type==='reset')latest.clear();
    for(const id of eventIds(event,before))if(moved.has(id))latest.set(id,event);
    for(const id of event.featureIds||[])latest.delete(id);
  }
  return events.map(event=>{
    if(!active.has(event.id))return event;
    if(event.type==='reset')prior.clear();
    const replacements=new Map(),converted=new Set();
    for(const id of eventIds(event,before)){
      if(!moved.has(id))continue;
      const a=before.features.get(id),b=after.features.get(id);
      if(!a||!b||kindOf(before,a)!==kindOf(after,b)||host(a)!==host(b)||
          floorOf(before,a)!==floorOf(after,b)){
        conflict(id,'受损构件被拆分、替换、换层或失去宿主，请先确认对应关系。');
        continue;
      }
      try{
        const source=originalRecord(event,id,before,prior.get(id));
        prior.set(id,source);
        const result=projectRecord(source,before,after,transforms[id],latest.get(id)!==event);
        replacements.set(id,result);
        if(source.raw)converted.add(id);
      }catch(error){conflict(id,error.message);}
    }
    for(const id of event.featureIds||[])prior.delete(id);
    let output=event;
    if(replacements.size){
      const precision=event.precision||{version:1,items:[],levels:[]};
      const items=(precision.items||[]).map(i=>replacements.get(i.id)?.item||i);
      for(const id of converted)items.push(replacements.get(id).item);
      const anchors=(event.anchors||[]).filter(a=>!replacements.has(a.id));
      for(const r of replacements.values())if(r.anchor)anchors.push(r.anchor);
      output={...event,precision:{...precision,items},anchors};
      if(converted.size){
        if(event.objectIds)output.objectIds=event.objectIds.filter(id=>!converted.has(id));
        if(event.clipHits)output.clipHits=event.clipHits.filter(h=>!converted.has(h.featureId));
        if(event.shapeIds)output.shapeIds=event.shapeIds.filter(id=>!converted.has(before.shapeOwners.get(id)));
      }
    }
    return levels(event,output);
  });
}

function damaged(side,id) {
  const f=side.features.get(id);
  if(!f)return [];
  const shape=featureToPolygon(f);
  if(side.state.destroyedObjectIds.includes(id))return normalizePolygonGeometry(shape);
  const hits=f.shape?(side.state.structuralCuts||[]).filter(c=>c.shapeIds?.includes(id)):
    side.state.clipHits.filter(h=>h.featureId===id);
  return clip(merge(hits.map(h=>h.polygon)),shape);
}

function checkOpenings(before,after,moved,conflict) {
  const seams=new Map();
  const repaired=(side,id,opening)=>{
    if(!opening||!side.features.has(id))return false;
    if(!seams.has(side))seams.set(side,new Map());
    const cache=seams.get(side);
    if(!cache.has(id)){
      const active=new Set(side.state.activeSceneEventIds);
      cache.set(id,damageBasis(side.scene.sceneEvents||[],active,id)?.anchor);
    }
    const anchor=cache.get(id);
    return anchor?.ledger.seams.length&&locateDamage(anchor.frame,anchor.ledger,featureToPolygon(side.features.get(id)),
      {obstacles:[featureToPolygon(opening)]}).conflicts.length;
  };
  for(const [id,f] of after.features){
    const wall=host(f);
    if(!wall||!moved.has(id)&&!moved.has(wall))continue;
    const old=before.features.get(id);
    const occupied=(side,opening)=>opening&&host(opening)===wall&&substantial(clip(damaged(side,wall),featureToPolygon(opening)));
    if(repaired(after,wall,f)&&!repaired(before,wall,old))
      conflict(wall,'补墙与门窗重叠，请先确认修补范围。',{ids:[wall,id]});
    else if(occupied(after,f)&&!occupied(before,old))
      conflict(wall,'调整后的洞口与门窗重叠，请确认门窗及宿主墙。',{ids:[wall,id]});
  }
}

export function projectDesignDamage(scene,beforeMap,afterMap,options={}) {
  const conflicts=[],seen=new Set(),changed=[],preserved=[];
  const conflict=(id,message,details={})=>{
    const key=JSON.stringify([id,message,details.tokenId]);
    if(seen.has(key))return;
    seen.add(key);
    conflicts.push({id,message,...details});
  };
  const before=index(scene,beforeMap,conflict),after=index(options.targetScene||scene,afterMap,conflict);
  const transforms=options.transforms||{};
  const diff=compare(before,after,transforms);
  before.state=deriveSceneState(scene.sceneEvents||[]);
  const sceneEvents=migrate(before,after,diff.moved,transforms,conflict);
  after.scene={...after.scene,sceneEvents};
  after.state=deriveSceneState(sceneEvents);
  checkOpenings(before,after,diff.moved,conflict);
  if(!options.skipChecks)checkDesignConnections(before,after,diff.changed,conflict,options.diameterMeters||1);
  const subjects=new Set([...before.state.damagedFeatureIds,...after.state.damagedFeatureIds]);
  for(const side of [before,after])for(const c of side.state.structuralCuts||[])
    for(const id of c.shapeIds||[])if(side.features.get(id)?.shape)subjects.add(id);
  for(const id of subjects){
    const f=after.features.get(id);
    if(!f)continue;
    const past=damaged(before,id),current=diff.moved.has(id)?damaged(after,id):past;
    (diff.moved.has(id)?changed:preserved).push({id,kind:kindOf(after,f),floorId:floorOf(after,f),
      whole:after.state.destroyedObjectIds.includes(id),rings:simpleRings(current),
      openings:current.length,previousOpenings:past.length});
  }
  return {sceneEvents,changed,preserved,conflicts};
}
