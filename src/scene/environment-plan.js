import {attackAreaToPolygon, featureToPolygon, pointInPolygon, polygonArea, polygonBounds, boundsOverlap} from '../engine/geometry.js';
import {floorBase,groundLevel,isRoof,playableFloors,slabRing} from '../engine/support.js';
import {occlusionShapeFloor,resolveEffectiveOcclusionShapes} from '../vision/occlusion-model.js';
import {checkPolygon} from '../map-package/polygon-validation.js';
import {box,clip,cut,damageFrame,merge,substantial,simpleRings} from '../engine/damage-space.js';
import {fieldFeatures} from './field-space.js';
import {environmentArea,modes} from './environment.js';
const fail = text=>{throw Error(text)};
const list = input=>{
  if(input===undefined)return [];
  if(!Array.isArray(input)||input.length>2000||input.some(id=>typeof id!=='string'||!id||id.length>180))fail('选择项无效');
  return [...new Set(input)];
};
const checked = (points,map)=>{
  const errors=[];
  if(!Array.isArray(points)||points.length<3||points.length>256||
    points.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))) fail('轮廓需要 3 至 256 个有效顶点。');
  checkPolygon(points,'选区',map.width,map.height,errors);
  if(errors.length)fail(errors[0].message);
  return points;
};
// Standard buildings use the wall axis as the roof edge. Include the full wall
// where that axis belongs to this building, without buffering neighbouring plots.
function buildingBoundary(target,map) {
  const faces=[target];
  const bounds=polygonBounds(target);
  for(const feature of map.features||[]) {
    if(!['wall','door','window'].includes(feature.category))continue;
    const ring=featureToPolygon(feature);
    if(!boundsOverlap(bounds,polygonBounds(ring))||!substantial(clip(ring,target)))continue;
    const {origin,u,n,w,h}=damageFrame(feature);
    if([0,.5,1].every(t=>pointInPolygon(origin.map((v,i)=>v+t*w*u[i]+.5*h*n[i]),target)))faces.push(ring);
  }
  return merge(faces);
}

const validMeters = n=>Number.isFinite(n)&&n>=0&&n<=1000;
const round = x=>Math.round(x*1e9)/1e9;

export function environmentScope(edit,map,resolutionId) {
  if(edit?.version!==4 || !Object.hasOwn(modes,edit.mode))fail('无法识别的环境操作。');
  for(const key of ['entire','collapse','ground','slabs','roof']) {
    if(edit[key]!==undefined&&typeof edit[key]!=='boolean')fail('请使用有效的勾选项。');
  }
  const {mode,origin,floorId,scope='current',layers=1,shape='circle',distance=1.5,width=3,heading=0,
    angle=60,depth=0,residue='',bridge='include'}=edit;
  if(!validMeters(depth)||mode==='deepen'&&!depth)fail('请填写有效的坑深或加深量。');
  const column=['to_rubble','obliterate'].includes(mode),pit=['pit','deepen'].includes(mode);
  const decorative=mode==='minor'||mode==='severe',repair=mode==='repair';
  const floors=playableFloors(map),street=groundLevel(floors),roofs=(map.floors||[]).filter(isRoof);
  const start=floors.findIndex(f=>f.id===floorId);
  if(start<0)fail('操作楼层不存在。');
  if(!['current','up','down','custom','one','building'].includes(scope)||!['only','protect','include'].includes(bridge))
    fail('无效的楼层或桥岸选择。');
  if(!Number.isInteger(layers)||layers<1||layers>floors.length)fail('层数超出范围，起始层计入层数。');
  const all=column||edit.collapse===true||scope==='building';
  let selected=[floors[start]];
  if(all)selected=floors;
  else if(scope==='custom'){
    const chosen=list(edit.floors);
    selected=floors.filter(f=>chosen.includes(f.id));
    if(selected.length!==chosen.length||!chosen.length&&!edit.roof&&!edit.ground)fail('请逐层选择有效楼层。');
  } else if(scope==='up'||scope==='down'){
    const low=scope==='up'?start:start-layers+1;
    if(low<0||low+layers>floors.length)fail('层数超出范围，请减少层数或改变方向。');
    selected=floors.slice(low,low+layers);
  }
  if(pit)selected=[street];
  if(mode==='remove'&&scope!=='one')fail('整件移除需要明确选择一个构件。');
  if((column||pit)&&scope==='one')fail('整列和坑洞操作不适用于单个构件。');
  if(scope==='one'&&(edit.collapse||edit.roof||edit.slabs))fail('单个构件不能同时连带整列或附加楼板、屋顶。');
  if(mode==='remove'&&edit.subtract?.length)fail('需要保留部分轮廓时请使用局部开口。');
  if(edit.baseline!==undefined&&!['original','opening'].includes(edit.baseline))fail('恢复基准无效。');
  if(scope==='one'&&edit.featureId!==undefined&&typeof edit.featureId!=='string')fail('构件编号无效。');
  if(bridge==='only'&&(pit||column))fail('只拆桥面不能同时挖坑或摧毁整列。');
  const area=environmentArea({origin,floorId,mode:mode==='obliterate'?mode:mode==='to_rubble'?mode:'progressive',
    shape:shape==='polygon'?'circle':shape,distance,width,heading,angle,layers:1,residue,depth},map,resolutionId);
  const outline=shape==='polygon'?checked(edit.points,map):attackAreaToPolygon(area).map(p=>p.map(round));
  let region=clip(outline,box(0,0,map.width,map.height));
  let building;
  if(scope==='building') {
    const roofsHere=roofs.flatMap(f=>f.roofAutoHideZones||[]).map(z=>z.polygon).filter(Boolean);
    const buildings=[...roofsHere,...(map.features||[]).filter(f=>f.supportSurface&&f.floorId===floorId).map(featureToPolygon)];
    const target=buildings.filter(r=>pointInPolygon(origin,r)).sort((a,b)=>polygonArea(a)-polygonArea(b))[0];
    if(!target)fail('请点在有独立楼板或屋顶分区的建筑内部。');
    building=target;
    region=clip(buildingBoundary(target,map),box(0,0,map.width,map.height));
  }
  const protectedRings=[];
  if(edit.subtract!==undefined) {
    if(!Array.isArray(edit.subtract)||edit.subtract.length>16)fail('每次最多排除 16 块选区。');
    for(const p of edit.subtract) {
      const valid=checked(p,map);
      protectedRings.push(...simpleRings(clip(region,valid)));
      region=cut(region,valid);
    }
  }
  if(!substantial(region))fail('选区为空，请调整范围。');
  const slab=!decorative&&!pit&&bridge!=='only'&&(all||edit.slabs===true);
  const roof=!decorative&&!pit&&bridge!=='only'&&(all||edit.roof===true);
  const ground=!decorative&&bridge!=='only'&&(column||pit||repair&&edit.ground===true&&scope!=='one');
  const effective=[...selected,...(roof?roofs:[])];
  const type=mode==='pit'||mode==='deepen'?'L0':column?(mode==='obliterate'?'L0':'L1'):'L4';
  area.name='环境编辑 · '+modes[mode];
  if(mode==='deepen')area.deepenMeters=depth;
  if(mode==='pit')area.pitDepthMeters=depth;
  const exclude=list(edit.exclude),categories=list(edit.categories),materials=list(edit.materials);
  const only=list(edit.only);
  const scopeIds=effective.map(f=>f.id);
  const targetRegion=simpleRings(region);
  return {edit,area,floors,street,selected:effective,floorId,scopeIds,scope,mode,origin,region,building,outline:targetRegion,protectedRings,
    masks:{exclude,categories,materials,only},bridge,decorative,repair,column,pit,all,slab,roof,ground,type,depth,
    scale:map.metersPerUnit||1};
}

// Old inns attach a staircase to a floor connector only. Give that connector
// its own identity; neither the upper landing nor a ceiling cut implies a broken flight.
export function stairProxies(map) {
  return (map.portals||[]).filter(s=>s.stair&&!s.stairFeatureId&&s.kind==='floor').flatMap(s=>{
    const dx=s.targetX-s.x,dy=s.targetY-s.y,len=Math.hypot(dx,dy);
    if(!(len>0))return [];
    const d=(s.widthMeters||1.5)/(2*(map.metersPerUnit||1)*len);
    const p=(x,y,k)=>[x-k*d*dy,y+k*d*dx];
    return [{id:'stair:'+s.id,name:s.name||'楼梯',category:'stair',floorId:s.floorId,
      polygon:[p(s.x,s.y,1),p(s.targetX,s.targetY,1),p(s.targetX,s.targetY,-1),p(s.x,s.y,-1)],proxy:true}];
  });
}

export function selectEnvironment(scope,map,scene) {
  const {scopeIds,street,edit,masks,bridge,region}=scope;
  const candidates=[],skipped=[],selected=[],features=map.features||[];
  const shapes=resolveEffectiveOcclusionShapes(map,scene).filter(s=>s.enabled);
  const byOwner=new Map(shapes.filter(s=>s.featureId).map(s=>[s.featureId,s]));
  const unbound=shapes.filter(s=>!s.featureId).map(s=>({id:s.id,name:s.name||s.id,category:s.kind,
    polygon:s.points,shape:true,hostFeatureId:s.hostShapeId,floorId:occlusionShapeFloor(s,map,shapes)}));
  const stairs=new Set((map.portals||[]).filter(s=>s.stair).map(s=>s.stairFeatureId));
  const excluded=new Set(masks.exclude);
  const bounds=polygonBounds(region),protectedGround=[];
  const footprint=f=>{try{return featureToPolygon(f)}catch{return null}};
  const source=[...features,...stairProxies(map),...unbound,...fieldFeatures(scene.fields)];
  const groups=new Map();
  for(const f of source) {
    const id=f.id, floorId=f.floorId||street.id;
    if(!scopeIds.includes(floorId)||scope.building&&f.center&&!pointInPolygon(f.center,scope.building))continue;
    const polygon=footprint(f);
    if(!polygon||!boundsOverlap(bounds,polygonBounds(polygon)))continue;
    const overlap=clip(region,polygon);
    if(!substantial(overlap))continue;
    const kind=f.supportSurface?'slab':stairs.has(id)?'stair':f.bridgeOverWater?'bridge':f.category||f.kind||'object';
    const water=f.isWater||f.layer==='L3'&&map.surfaceLayerVersion===2||f.layer==='L3'&&kind==='terrain';
    const material=f.material||f.destructible?.material||f.ruinStyle||'default';
    const info={id,floorId,kind,name:f.name||id,material,layer:f.layer||'L4'};
    const reason=excluded.has(id)||f.supportSurface&&excluded.has(floorId)||masks.categories.includes(kind)||masks.materials.includes(material)?'保护':
      bridge==='protect'&&(water||f.bridgeOverWater)?'保留桥水':
      bridge==='only'&&!f.bridgeOverWater?'未选桥面外':
      (f.hitTest===false || f.destructible===false || f.destructible?.enabled===false ||
        f.capabilities?.destructible===false)&&!scope.repair?'不可破坏':
      scope.pit?'仅地表':
      f.supportSurface&&!scope.slab&&scope.scope!=='one'?'保留楼板':
      scope.scope==='one'&&edit.featureId&&id!==edit.featureId||masks.only.length&&!masks.only.includes(id)?'未选中':'';
    const shapeId=f.shape?id:byOwner.get(id)?.id;
    const record={info,reason,feature:f,shapeId,polygon,overlap,water};
    groups.set(id,record);
    if(shapeId) groups.set(shapeId,record);
    candidates.push(info);
  }
  let picked;
  if(scope.scope==='one') {
    const nearby=[...new Set(groups.values())].filter(g=>!g.reason||g.info.id===edit.featureId)
      .sort((a,b)=>Number(pointInPolygon(scope.origin,b.polygon))-Number(pointInPolygon(scope.origin,a.polygon))||
        polygonArea(a.polygon)-polygonArea(b.polygon));
    picked=edit.featureId||nearby[0]?.info.id;
    if(!picked||!candidates.some(c=>c.id===picked))fail('请点在当前楼层可操作的构件上。');
    for(const record of nearby)if(record.info.id!==picked)record.reason='未选中';
  }
  const records=[...new Set(groups.values())];
  const protectedWater=bridge==='protect'?merge([
    ...(map.liquidBodies||[]).map(b=>b.polygon).filter(Boolean),
    ...records.filter(g=>g.info.floorId===street.id&&(g.water||g.feature.bridgeOverWater)).map(g=>g.polygon)
  ]):[];
  // A protected opening needs its installation footprint even on a whole-wall edit.
  if(!scope.repair)for(const item of records){
    if(!['保护','不可破坏'].includes(item.reason))continue;
    const f=item.feature;
    const host=groups.get(f.interaction?.hostFeatureId||f.hostFeatureId);
    if(!host||host.info.floorId!==item.info.floorId||!substantial(clip(host.overlap,item.polygon)))continue;
    host.overlap=cut(host.overlap,item.polygon);
    host.clipped=true;
    if(!substantial(host.overlap))host.reason='保护安装面';
  }
  for(const item of records){
    const {feature:f,info,overlap}=item;
    const host=groups.get(f.interaction?.hostFeatureId||f.hostFeatureId);
    if(host&&['保护','不可破坏','保留桥水'].includes(host.reason))item.reason='保护宿主';
    if(!item.reason&&protectedWater.length&&info.floorId===street.id){
      item.overlap=cut(overlap,protectedWater);
      if(!substantial(item.overlap))item.reason='保留桥水';
      else if(substantial(clip(overlap,protectedWater)))item.clipped=true;
    }
    if(item.reason) {
      if(!['未选中','仅地表','未选桥面外'].includes(item.reason))skipped.push({...info,reason:item.reason,rings:simpleRings(overlap)});
      if(['保护','保护宿主','保留桥水'].includes(item.reason)&&info.floorId===street.id)protectedGround.push(overlap);
    }else selected.push(item);
  }
  return {picked,candidates,skipped,selected,groups,protectedWater,
    groundSelection:cut(region,merge([...protectedGround,protectedWater]))};
}
