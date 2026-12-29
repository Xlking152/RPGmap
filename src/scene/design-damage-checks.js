// Host-only probes for a design correction. No token is moved during preview.
import { featureToPolygon, polygonBounds, boundsOverlap } from '../engine/geometry.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { airborne, floorBase, playableFloors, supportAt } from '../engine/support.js';
import { tokenDiameterMeters } from '../elevation/model.js';
import { createNavigationBase, createNavigationGrid, inspectDirectNavigationPath } from '../engine/navigation.js';
import { standingCheck } from '../interaction/standing.js';
import { walkingRoute } from '../movement/support-route.js';
import { environmentOccupancy } from './environment-change.js';

export const flightId=s=>s.stairFeatureId || 'stair:'+s.id;
const landing=s=>({x:s.targetX,y:s.targetY,floorId:s.targetFloorId});
const sameEnds=(a,b)=>a&&b&&['x','y','targetX','targetY','floorId','targetFloorId','bidirectional','widthMeters','locked']
  .every(k=>a[k]===b[k]);
const near=(a,b,d)=>a.floorId===b.floorId && Math.hypot(a.x-b.x,a.y-b.y)<=d;

// Check the connection *as if the steps were repaired*, leaving every
// independent hole and all active spell effects in place. A broken flight
// itself is allowed to move, but a missing landing is a real conflict.
function connectionProbe({map,state,scene,flights},diameter) {
  const routeState={...state,destroyedObjectIds:state.destroyedObjectIds.filter(id=>!flights.has(id)),
    clipHits:state.clipHits.filter(h=>!flights.has(h.featureId))};
  const floors=playableFloors(map);
  const base=createNavigationBase(map),levels=new Map();
  function level(id) {
    if (!levels.has(id)) {
      const floor=floors.find(f=>f.id===id);
      if (!floor) return null;
      const z=floorBase(floor);
      const grid=createNavigationGrid(map,state,base,{fields:scene.fields,
        appState:{sceneEvents:scene.sceneEvents,preferences:{featureStates:scene.featureStates,occlusionShapes:scene.occlusionShapes}},
        moverContext:{floorId:id,elevationMeters:z,diameterMeters:diameter,movementMode:'walk',resolveSupport:true}});
      levels.set(id,{z,stand:standingCheck(map,scene,state,id,diameter,base),grid});
    }
    return levels.get(id);
  }
  const path=(a,b)=>{
    const origin={x:a.x,y:a.y,elevationMeters:level(a.floorId).z};
    const result=walkingRoute(map,routeState,origin,[{x:b.x,y:b.y}],a.floorId,diameter);
    return result.waypoints?.[0]?.floorId===b.floorId && result.steps.every(({start,end})=>
      inspectDirectNavigationPath(level(start.floorId).grid,start,end,
        {diameterMeters:diameter,allowBlockedStartEscape:false}).valid);
  };
  const canExit=(a,b)=>{
    const angle=Math.atan2(a.y-b.y,a.x-b.x);
    const d=Math.max(diameter,map.grid?.meters || 0)/(map.metersPerUnit || 1);
    return [0,2,-2,1,-1].some(turn=>{
      const theta=angle+turn*Math.PI/4;
      const p={floorId:a.floorId,x:a.x+d*Math.cos(theta),y:a.y+d*Math.sin(theta)};
      return level(a.floorId).stand(p)&&path(a,p);
    });
  };
  return s=>{
    const end=landing(s);
    if(!level(s.floorId)?.stand(s)||!level(end.floorId)?.stand(end))
      return '楼梯平台缺少支撑或已被障碍（含法术墙）占用。';
    if(!path(s,end)||s.bidirectional&&!path(end,s))return '梯段或途中支撑受阻，请检查缺口和法术墙。';
    if(!canExit(s,end)||!canExit(end,s))return '楼梯平台没有可走出的通道。';
  };
}

export function checkDesignConnections(before,after,changed,conflict,diameter=1) {
  const {scene,map}=before;
  const changedFloors=JSON.stringify(map.floors)!==JSON.stringify(after.map.floors);
  if(!changed.size&&!changedFloors)return;
  const scale=after.map.metersPerUnit||1;
  const affected=[];
  for(const id of changed)for(const side of [before,after]){
    const f=side.features.get(id);
    if(!f)continue;
    const bounds=polygonBounds(featureToPolygon(f));
    if(bounds)affected.push({id,floorId:f.floorId,bounds});
  }
  const nearby=(a,b,padding)=>{
    const region={minX:Math.min(a.x,b.x)-padding,minY:Math.min(a.y,b.y)-padding,
      maxX:Math.max(a.x,b.x)+padding,maxY:Math.max(a.y,b.y)+padding};
    return [...new Set(affected.filter(f=>(!f.floorId||f.floorId===a.floorId||f.floorId===b.floorId)&&
      boundsOverlap(region,f.bounds)).map(f=>f.id))];
  };
  const tokens=scene.tokens||[];
  if(tokens.length){
    const entries=new Map(tokens.map(t=>[t.id,t]));
    for(const t of tokens)if(t.placement==='feature'&&changed.has(t.featureId)&&!after.features.has(t.featureId))
      conflict(t.featureId,(t.name||t.id)+' 仍在将被移除的建筑内。',{tokenId:t.id});
    const check=environmentOccupancy(scene,map,before.state,after.state,
      {targetMap:after.map,target:after.scene,repair:true,unbury:true});
    for(const row of [...check.conflicts,...check.fallenTokens]){
      const t=entries.get(row.tokenId);
      const at={...t,floorId:resolveTokenFloorId(t,map)};
      const old=supportAt(t,map,before.state,at.floorId),next=supportAt(t,after.map,after.state,at.floorId);
      if(!row.id&&old.unsupported&&next.unsupported)continue;
      const ids=nearby(at,at,tokenDiameterMeters(t)/2/scale);
      const id=changed.has(row.id)?row.id:ids[0]||at.floorId;
      conflict(id,(t.name||t.id)+(row.id?' 将被卡入障碍，请先移开。':' 将失去落脚面或被埋入平台，请先调整位置。'),
        {tokenId:t.id,ids});
    }
  }
  let oldProbe,newProbe;
  for(const [id,s] of after.flights){
    const prior=before.flights.get(id),moved=!sameEnds(prior,s);
    const end=landing(s);
    const ids=nearby(s,end,(Math.max(diameter,after.map.grid?.meters||0)+diameter)/scale);
    if(!moved&&!changedFloors&&!ids.length)continue;
    if(prior&&(prior.floorId!==s.floorId||prior.targetFloorId!==s.targetFloorId)){
      conflict(id,'梯段改接其他楼层，请先确认对应关系。',{ids});
      continue;
    }
    if(moved)for(const t of tokens){
      if(t.placement==='feature'||airborne(t))continue;
      const at={...t,floorId:resolveTokenFloorId(t,map)},r=tokenDiameterMeters(t)/2/scale;
      if(!(near(at,s,r)||near(at,end,r))||prior&&(near(at,prior,r)||near(at,landing(prior),r)))continue;
      conflict(id,(t.name||t.id)+' 占用新梯位，请先移开。',{ids,tokenId:t.id});
    }
    newProbe??=connectionProbe(after,diameter);
    const reason=newProbe(s);
    if(!reason)continue;
    if(!moved){
      oldProbe??=connectionProbe(before,diameter);
      if(oldProbe(prior))continue;
    }
    conflict(id,reason,{ids});
  }
}
