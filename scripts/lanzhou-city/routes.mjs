import {createNavigationBase,createRouteGrid,inspectDirectNavigationPath} from '../../src/engine/navigation.js';
import {deriveSceneState} from '../../src/engine/state.js';
export function navigator(map,closed=[]){
 const featureStates=Object.fromEntries((map.navigation?.gateways??[]).map(g=>[g.featureId,{open:!closed.includes(g.featureId)}]));
 const grid=createRouteGrid(createNavigationBase(map),deriveSceneState([]),{sceneEvents:[],preferences:{featureStates,occlusionShapes:[]}},
 {floorId:'L4-1',diameterMeters:1,elevationMeters:0,movementMode:'walk',collisionBypassGroups:[]});
 const inspect=([x,y],[u,v])=>inspectDirectNavigationPath(grid,{x,y},{x:u,y:v},{diameterMeters:1,allowBlockedStartEscape:false});
 const both=(a,b)=>inspect(a,b).valid&&inspect(b,a).valid;
 return {inspect,both};
}
export function roads(map,goals,closed=[]){
 const {inspect,both}=navigator(map,closed);
 const origin=[3136,3070], queue=[origin], seen=new Map(),key=a=>a.join(',');
 seen.set(key(origin),null);
 const step=20;
 const dirs=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
 for(let i=0;i<queue.length;i++){
  const [x,y]=queue[i];
  for(const [dx,dy] of dirs){
   const pt=[x+step*dx,y+step*dy];
   if(pt[0]<1700||pt[0]>4400||pt[1]<500||pt[1]>3380||seen.has(key(pt))||!both(queue[i],pt))continue;
   queue.push(pt);seen.set(key(pt),queue[i]);
  }
 }
 const path=p=>{
  const near=queue.filter(q=>Math.abs(q[0]-p[0])<170&&Math.abs(q[1]-p[1])<170);
  const dist=q=>Math.hypot(q[0]-p[0],q[1]-p[1]);
  const candidates=near.length?near:queue.slice();
  const tip=candidates.sort((a,b)=>dist(a)-dist(b)).find(q=>both(q,p));
  if(!tip)return null;
  const route=[p];
  for(let a=tip;a;a=seen.get(key(a)))route.push(a);
  route.reverse();
  const simple=[route[0]];
  for(let i=1;i<route.length;i++){
    let j=i;
    while(j+1<route.length&&both(simple.at(-1),route[j+1]))j++;
    simple.push(route[j]);i=j;
  }
  return simple;
 };
 const targets=[...map.spawnPoints.map(s=>({id:s.id,point:[s.x,s.y]})),...goals];
 return {closed,nodes:seen.size,targets:targets.map(({id,point})=>{
   const route=path(point);
   return {id,point,route,blocked:route?null:inspect(point,point)};
 })};
}
