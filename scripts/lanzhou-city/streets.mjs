import {roads,navigator} from './routes.mjs';
export function streets(map) {
 const nav=navigator(map), samples=[],blocked=[];
 for(const road of map.navigation.roads){
  for(const [j,curve] of road.curves.entries()){
   for(let i=0;i<=8;i++){
    const t=i/8,d=1-t,w=[d**3,3*t*d*d,3*t*t*d,t**3];
    const p=[0,1].map(k=>Math.round(curve.reduce((s,a,n)=>s+w[n]*a[k],0)*100)/100);
    const id=[road.id,j,i].join('/');
    if(p.some((c,k)=>c<1||c>[map.width,map.height][k]-1)){blocked.push({id,p,reason:'图外'});continue}
    let point;
    for(let r=0;r<=150&&!point;r+=5){
     for(let angle=0;angle<6.28;angle+=Math.PI/8){
      const q=[p[0]+r*Math.cos(angle),p[1]+r*Math.sin(angle)];
      if(nav.both(q,q)){point=q;break}
     }
    }
    if(!point||p[0]!==point[0]||p[1]!==point[1])blocked.push({id,p,point,reason:'中心受阻'});
    if(point)samples.push({id,point});
   }
  }
 }
 for(const point of [[10,10],[5990,10],[10,4990],[5990,4990]]) samples.push({id:'edge-'+point.join('-'),point});
 const exterior=[
  {id:'layer-ruins',point:[3000,3350]},{id:'north-landing',point:[3416,870]},{id:'south-landing',point:[3496,1310]},
  ...map.features.filter(f=>f.id.startsWith('field-')||f.id==='yellow-river-pontoon-bridge').map(f=>({id:f.id,point:f.center})),
  ...map.terrainElevationZones.map(({id,polygon:p})=>({id,point:p.reduce((q,[x,y])=>[q[0]+x/p.length,q[1]+y/p.length],[0,0])}))
 ];
 for(const q of exterior)if(!Array.isArray(q.point))q.point=[q.point.x,q.point.y];
 const graph=roads(map,[...samples,...exterior]);
 const water=[[500,780],[500,1500]];
 const bank=water.map((q,i)=>nav.inspect(q,water[1-i]));
 const detours=map.navigation.gateways.map(({featureId})=>{
  const network=roads(map,[{id:'square',point:[3268,2195]}],[featureId]);
  return {featureId,routes:network.targets.map(({id,route})=>({id,route}))};
 });
 return {water,bank,samples:graph.targets.slice(map.spawnPoints.length),blocked,detours};
}
