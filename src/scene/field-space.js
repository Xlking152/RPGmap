// One polygon model for movement, vision, P4 cuts, area contact and painting.
// A field is public geometry. Its actor bindings, rolls and undo data live elsewhere.
import { normalizePolygonGeometry, pointInPolygon, polygonBounds } from '../engine/geometry.js';
import { groundLevel, playableFloors } from '../engine/support.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { terrainElevationAt } from '../elevation/model.js';
import { cut, merge } from '../engine/damage-space.js';

export const fieldTimings={create:'生成时',enter:'进入',cross:'穿越',leave:'离开',start:'回合开始',end:'回合结束',stay:'每轮停留'};
export const fieldKinds = { difficult:'困难地形', rubble:'碎石', oil:'油面', ice:'冰面', fire:'火场',
  stoneWall:'石墙', fireWall:'火墙', waterWall:'水墙' };
export const isWall = kind => kind?.endsWith('Wall');
export const partId = (field,index) => 'field-'+field.surface+'-'+index;

// A countdown, a contact roll and the label on a hazard are not new
// occluders. Share one spatial signature between invalidation and caching.
export function fieldVision(fields) {
  if(!Array.isArray(fields))return fields;
  const list=fields.filter(f=>f.blocksVision||f.light?.lit).map(f=>[
    f.id,f.surface,f.kind,f.floorId,f.rings,f.base,f.height,f.blocksVision,f.light
  ]);
  return list.length?list:undefined;
}

export function fieldFeatures(fields, wallsOnly=false) {
  const items=[];
  for(const field of fields||[]) {
    // A temporary pit is drawn, entered and exited by the actual P4 crater.
    // Its field is the private clock for that event, never another surface.
    if(field.kind==='pit')continue;
    const wall=isWall(field.kind);
    if(wallsOnly&&!wall)continue;
    field.rings.forEach((points,index)=>{
      const navigation={blocks:field.blocksMovement,blockingHeightMeters:field.height,
        collisionGroup:'structure',passableWhenDestroyed:true,damageCreatesPassage:true};
      const vision={occluder:field.blocksVision,blockingHeightMeters:field.height,polygon:points,passableWhenDestroyed:true};
      items.push({id:partId(field,index),name:field.name,floorId:field.floorId,fieldId:field.id,
        category:wall?'wall':'field',layer:wall?'L4':'L2',material:field.kind==='stoneWall'?'stone':field.kind,
        destructible:field.breakable,geometry:{type:'polygon',points},capabilities:{navigation,vision}});
    });
  }
  return items;
}

export function liveGeometry(field,derived) {
  const pieces=[];
  for(const [index,ring] of field.rings.entries()){
    const id=partId(field,index);
    if(derived?.destroyedObjectIds?.includes(id))continue;
    let shape=normalizePolygonGeometry(ring);
    for(const hit of derived?.clipHits||[])if(hit.featureId===id)shape=cut(shape,hit.polygon);
    if(shape.length)pieces.push(shape);
  }
  let region=pieces.length===1?pieces[0]:merge(pieces);
  if(!isWall(field.kind))for(const hole of derived?.floorSlabHits||[]) {
    if(hole.floorId===field.floorId)region=cut(region,hole.polygon);
  }
  return region;
}

// Terrain varies by XY only on the ground floor. The support sampler and
// boundary rings are transient inputs for the host and route preview.
function terrainProfile(map,derived) {
  if(!map||!(map.terrainElevationZones?.length||derived?.l0DepthBands?.length))return;
  const shapes=[...map.terrainElevationZones||[],...derived?.l0DepthBands||[],...derived?.structuralCuts||[]];
  return {floor:groundLevel(playableFloors(map)).id,edges:shapes.flatMap(s=>normalizePolygonGeometry(s.polygon)),
    at:p=>terrainElevationAt(p,map,derived)};
}

export function activeFields(fields,derived,map) {
  const active=[],terrain=terrainProfile(map,derived);
  for(const field of fields||[]) {
    if(field.kind==='pit')continue;
    const region=liveGeometry(field,derived);
    if(region.length)active.push({...field,region,bounds:polygonBounds(region),
      ...(terrain&&field.floorId===terrain.floor&&!isWall(field.kind)&&{terrain})});
  }
  return active;
}

export function fieldLights(fields,derived,floorId,map) {
  const lights=[],terrain=terrainProfile(map,derived);
  for(const field of fields||[]) {
    const light=field.light;
    if(!light?.lit||floorId&&field.floorId!==floorId)continue;
    const region=liveGeometry(field,derived);
    if(!region.length)continue;
    for(const [i,[x,y]] of light.points.entries())if(pointInPolygon([x,y],region)) {
      lights.push({id:'field-light-'+field.id+'-'+i,x,y,floorId:field.floorId,
        elevationMeters:field.base+light.height+(terrain?.floor===field.floorId&&!isWall(field.kind)?terrain.at({x,y}):0),
        brightRadiusMeters:light.bright,dimRadiusMeters:light.dim,
        rangeMeters:light.dim,color:light.color,occlusion:'scene'});
    }
  }
  return lights;
}

const EPS=1e-8;
const eq=(a,b)=>Math.abs(a-b)<=EPS;
export function along(a,b,t) {
  const lo=a.elevationMeters||0;
  return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,elevationMeters:lo+((b.elevationMeters??lo)-lo)*t,
    floorId:t===1?b.floorId||a.floorId:a.floorId||b.floorId};
}

export function containsField(field,p,mode) {
  if(!field.region.length||field.floorId!==p.floorId)return false;
  let z=(p.elevationMeters??field.base)-field.base;
  // Ordinary walkers at nominal elevation zero follow the floor. A flier
  // and a token with explicit elevation use their true height above it.
  if(field.terrain&&(mode==='fly'||Math.abs(z)>EPS))z-=field.terrain.at(p);
  if(z< -EPS||z>=field.height-EPS)return false;
  if(!isWall(field.kind)&&!['fire'].includes(field.kind)&&mode==='fly'&&z>EPS)return false;
  return pointInPolygon(p,field.region,false);
}

// The line, not its one-sided heat projection, causes crossing damage.
// Stationary contacts use the intact axis after cuts, and one strongest
// group for linked copies of the same actor on this floor.
export function spellContacts(field,tokens,map) {
  const area=contactArea(field), selected=new Map();
  const priority={through:3,near:2,far:1};
  for(const t of tokens){
    if(t.placement!=='map'||!t.actorId)continue;
    const p={x:t.x,y:t.y,floorId:resolveTokenFloorId(t,map),elevationMeters:t.elevationMeters};
    if(!containsField(area,p,t.movement?.mode))continue;
    let group;
    if(field.kind==='fireWall'){
      const [[x,y],[a,b]]=field.axis;
      const distance=Math.abs((p.x-x)*(b-y)-(p.y-y)*(a-x))*field.scale/Math.hypot(a-x,b-y)-field.thickness/2;
      group=distance<=1e-8?'through':distance<=field.spell.nearMeters+1e-8?'near':'far';
    }
    const key=t.actorLink===false?'t:'+t.id:'a:'+t.actorId;
    if(!selected.has(key)||priority[group]>priority[selected.get(key).group])selected.set(key,{token:t,group});
  }
  return [...selected.values()];
}

// Split a directed segment exactly at all outer and inner boundaries, including
// the vertical limits. Sampling open intervals avoids tangencies and slivers.
export function insideIntervals(field,a,b,mode) {
  if(a.floorId!==field.floorId||!field.region.length)return [];
  const {minX,minY,maxX,maxY}=field.bounds;
  if(Math.min(a.x,b.x)>maxX||Math.max(a.x,b.x)<minX||Math.min(a.y,b.y)>maxY||Math.max(a.y,b.y)<minY)return [];
  const dx=b.x-a.x,dy=b.y-a.y,dz=(b.elevationMeters??a.elevationMeters??0)-(a.elevationMeters||0);
  const stops=[0,1];
  const add=t=>{if(t>EPS&&t<1-EPS)stops.push(t)};
  const boundaries=field.terrain?[...field.region,...field.terrain.edges]:field.region;
  for(const polygon of boundaries)for(const ring of polygon)for(let i=1;i<ring.length;i++){
    const [x,y]=ring[i-1],ex=ring[i][0]-x,ey=ring[i][1]-y,den=dx*ey-dy*ex;
    if(Math.abs(den)<1e-12)continue;
    const u=((x-a.x)*dy-(y-a.y)*dx)/den;
    if(u>=-EPS&&u<=1+EPS)add(((x-a.x)*ey-(y-a.y)*ex)/den);
  }
  stops.sort((x,y)=>x-y);
  if(Math.abs(dz)>EPS) {
    const count=stops.length;
    for(let i=1;i<count;i++) {
      const lo=stops[i-1],hi=stops[i];
      const base=field.base+(field.terrain?.at(along(a,b,(lo+hi)/2))||0);
      for(const h of [base,base+field.height]){
        const t=(h-(a.elevationMeters||0))/dz;
        if(t>lo&&t<hi)add(t);
      }
    }
    stops.sort((x,y)=>x-y);
  }
  const intervals=[];
  for(let i=1;i<stops.length;i++){
    const lo=stops[i-1],hi=stops[i];
    if(eq(lo,hi)||!containsField(field,along(a,b,(lo+hi)/2),mode))continue;
    if(intervals.length&&eq(intervals.at(-1)[1],lo))intervals.at(-1)[1]=hi;
    else intervals.push([lo,hi]);
  }
  return intervals;
}

export function routeContacts(fields,from,route,mode,{landing=false}={}) {
  const events=[];
  for(const field of fields){
    if(!field.when?.length)continue;
    let a=from,inside=containsField(field,a,mode),entered=false;
    function event(phase,index,t,b,through){
      if(!field.when.includes(phase))return;
      events.push({field,phase,index,t,point:along(a,b,t),through});
    }
    for(let i=0;i<route.length;i++){
      const b=route[i];
      if(landing||a.floorId!==b.floorId){
        const end=containsField(field,b,mode);
        if(inside&&!end)event('leave',i,1,b);
        if(end&&!inside)event('enter',i,1,b);
        inside=end;entered=false;a=b;continue;
      }
      if(eq(a.x,b.x)&&eq(a.y,b.y)&&eq(a.elevationMeters||0,b.elevationMeters||0)){a=b;continue}
      const runs=insideIntervals(field,a,b,mode);
      if(inside&&(!runs.length||!eq(runs[0][0],0))){
        event('leave',i,0,b);
        if(entered)event('cross',i,0,b);
        inside=entered=false;
      }
      for(const [lo,hi] of runs){
        if(!inside){
          event('enter',i,lo,b,hi);
          entered=true;
        }
        inside=eq(hi,1)&&(i<route.length-1||containsField(field,b,mode));
        if(!inside){
          event('leave',i,hi,b);
          if(entered)event('cross',i,hi,b);
          entered=false;
        }
      }
      a=b;
    }
  }
  const priority=e=>e.field.consequence==='slip'||e.field.consequence==='gm'?0:1;
  return events.sort((a,b)=>a.index-b.index||a.t-b.t||priority(a)-priority(b));
}

// World Y grows down the drawing. The left normal of a directed segment is
// (dy, -dx). Extend only the intact portions of the axis after a breach.
export function contactArea(field) {
  if(field.kind!=='fireWall'||!(field.heatLeft||field.heatRight))return field;
  const pieces=[field.region],units=field.scale||1;
  const left=(field.heatLeft+field.thickness/2)/units,right=(field.heatRight+field.thickness/2)/units;
  const point=([x,y])=>({x,y,elevationMeters:field.base,floorId:field.floorId});
  for(let i=1;i<field.axis.length;i++){
    const a=point(field.axis[i-1]),b=point(field.axis[i]),dx=b.x-a.x,dy=b.y-a.y;
    const len=Math.hypot(dx,dy);
    if(!len)continue;
    const side=(t,d)=>[a.x+t*dx+dy*d/len,a.y+t*dy-dx*d/len];
    for(const [lo,hi] of insideIntervals(field,a,b,'walk')){
      pieces.push([side(lo,left),side(hi,left),side(hi,-right),side(lo,-right),side(lo,left)]);
    }
  }
  const region=merge(pieces);
  return {...field,region,bounds:polygonBounds(region)};
}
