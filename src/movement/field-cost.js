import { normalizePolygonGeometry, polygonBounds } from '../engine/geometry.js';
import { groundLevel, playableFloors } from '../engine/support.js';
import { insideIntervals } from '../scene/field-space.js';

// Account by travelled metres, not the number of 1 m cells touched. An
// override cancels only L1 debris. Added difficult fields, pits and authored
// zones remain independent, so a cancellation cannot erase a second source.
export function fieldCost(active,map,derived,grid,from,to,floorId,mode) {
  if(mode==='fly')return;
  const authored=map.difficultTerrainZones?.length;
  const charged=(active||[]).filter(f=>f.floorId===floorId&&(f.difficult||f.clearRubble));
  if(!charged.length&&!authored)return;
  const a={...from,floorId},b={...to,floorId},parts=[];
  const add=(f,type)=>{
    for(const [lo,hi] of insideIntervals(f,a,b,mode))parts.push({lo,hi,type});
  };
  const staticRegion=(polygon,type)=>{
    const region=normalizePolygonGeometry(polygon);
    if(region.length)add({floorId,base:-1e6,height:2e6,region,bounds:polygonBounds(region)},type);
  };
  const street=groundLevel(playableFloors(map)).id;
  for(const f of charged){
    if(f.clearRubble)add(f,-1);
    if(f.difficult)add(f,1);
  }
  if(!parts.length&&!authored)return;
  if(floorId===street) {
    for(const r of derived.craterRegions||[])staticRegion(r.polygon,1);
    for(const r of derived.l1Regions||[])staticRegion(r.polygon,0);
  }
  for(const zone of map.difficultTerrainZones||[])if((zone.floorId||street)===floorId)staticRegion(zone.polygon,1);
  const flags=grid.queryCellFlags(true),stops=[0,1,...parts.flatMap(p=>[p.lo,p.hi])];
  for(const key of ['x','y']){
    const x=a[key]/grid.cellSize,y=b[key]/grid.cellSize;
    for(let n=Math.floor(Math.min(x,y))+1;n<Math.max(x,y);n++)stops.push((n-x)/(y-x));
  }
  stops.sort((p,q)=>p-q);
  const counts={normal:0,difficult:0,water:0,difficultWater:0};
  for(let i=1;i<stops.length;i++){
    const span=stops[i]-stops[i-1];
    if(span<=1e-10)continue;
    const t=stops[i]-span/2,at=key=>Math.floor((a[key]+(b[key]-a[key])*t)/grid.cellSize);
    const water=flags({x:at('x'),y:at('y')})&4;
    let hard=false,rubble=false,clear=false;
    for(const p of parts)if(p.lo<t&&t<p.hi){
      if(p.type===0)rubble=true;
      else if(p.type<0)clear=true;
      else hard=true;
    }
    counts[hard||rubble&&!clear?water?'difficultWater':'difficult':water?'water':'normal']+=span;
  }
  return counts;
}
