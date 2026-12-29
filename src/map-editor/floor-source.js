import { levelOf, levels, STREET, ROOF } from './storeys.js';
import { outline, rectangle, round, sizeOf } from './project.js';
import { MAX_SCENE_LIGHTS } from '../vision/lighting-model.js';

function slabShape(slabs) {
  return { polygon:slabs[0].points,
    ...(slabs.length>1 ? {regions:slabs.map(o => o.points)} : {}) };
}

export function floorSource(p) {
  const storeys = levels(p);
  const slabs = p.objects.filter(o => o.terrain==='slab');
  const roofs = p.objects.filter(o => o.terrain==='roof');
  const floors = [];
  for (const f of storeys) {
    const parts = slabs.filter(o => levelOf(o)===f.id);
    if (f.id !== STREET && !parts.length) throw new Error(f.label+' 缺少楼板，请先指定承重范围。');
    const z = f.baseElevationMeters;
    floors.push({id:f.id,name:p.floors ? f.label : '地面',floorIndex:f.n-1,kind:f.n<1 ? 'basement' : 'floor',
      baseElevationMeters:z,zRange:[z,round(z+f.height)],
      ...(f.id !== STREET ? {floorSlab:slabShape(parts)} : {}) });
  }
  // Legacy clients use the first playable floor as the entry level.
  const first = floors.findIndex(f => f.id===STREET);
  floors.unshift(...floors.splice(first,1));
  if (roofs.length) {
    const top = storeys.at(-1);
    const z = round(top.baseElevationMeters+top.height);
    floors.push({ id:ROOF,name:'屋顶',isRoof:true,kind:'roof',floorIndex:top.n,
      baseElevationMeters:z,zRange:[z,z+1],floorSlab:slabShape(roofs),
      roofAutoHideZones:roofs.map(o => ({id:o.id,polygon:o.points,revealsFloorId:STREET})) });
  }
  return floors;
}

export function addFixture(source,p,item,floor,bindings,stairs) {
  const { id,kind } = item;
  const floorId = floor.id;
  let polygon;
  if (kind==='stair') {
    const target = stairs.up.get(id);
    if (!target) return;
    polygon = outline(item,null,p.grid);
    (source.portals ??= []).push({ id:'flight-'+id,kind:'floor',floorId,stair:true,stairFeatureId:id,
      x:item.start[0],y:item.start[1],targetFloorId:target.id,targetX:item.end[0],targetY:item.end[1],
      bidirectional:true,widthMeters:item.width });
  } else {
    const [x,y] = item.at;
    if ((source.lights?.length || 0) >= MAX_SCENE_LIGHTS) throw new Error('光源不能超过 '+MAX_SCENE_LIGHTS+' 盏。');
    (source.lights ??= []).push({id:'light-'+id,name:item.label || '灯光',x,y,floorId,
      attachedFeatureId:item.fixtureId || id,elevationMeters:round(floor.baseElevationMeters+(item.mountHeight ?? .8)),
      brightRadiusMeters:item.bright,dimRadiusMeters:item.dim,color:item.color,
      state:item.lit ? 'lit' : 'extinguished',preset:'custom' });
    if (item.fixtureId && !item.texture) return;
    const [w,h] = sizeOf(p.grid);
    const r = item.size ? item.size/2 : item.preset==='campfire' ? .42 : .21;
    polygon = rectangle([Math.max(0,x-r),Math.max(0,y-r)],[Math.min(w,x+r),Math.min(h,y+r)]);
  }
  bindings.set(id,item);
  source.L4.push({id,name:item.label || (kind==='stair' ? '楼梯' : '灯具'),category:'building',floorId,
    polygon,blocksMovement:false,blocksVision:false});
}
