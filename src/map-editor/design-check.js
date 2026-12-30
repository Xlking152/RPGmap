import { pointInPolygon, intersectionArea } from '../engine/geometry.js';
import { isOpening } from './project.js';
import { levelOf, levels, STREET } from './storeys.js';
import { centerOf,objectLabel } from './objects.js';
import { MAX_SCENE_LIGHTS } from '../vision/lighting-model.js';

export function record(issues,o,message,blocking=false) {
  issues.push({id:o?.id,floorId:levelOf(o),name:o ? objectLabel(o) : '地图',message,blocking});
}

export function inspectDesign(p) {
  const issues = [], floors = levels(p);
  if (p.sourceDigest) record(issues,null,'旧图的规则由配对装配器校验。请使用「导出游玩包」并在独立场景试跑。',true);
  const slabs = p.objects.filter(o => o.terrain==='slab');
  const openings = p.objects.filter(o => isOpening(o.kind));
  const roof = p.objects.filter(o => o.terrain==='roof');
  const lamps = p.objects.filter(o => o.kind==='light');
  const waters = p.objects.filter(o => o.terrain==='pond');
  for (const f of floors) {
    const parts = slabs.filter(o => levelOf(o)===f.id);
    if (f.id!==STREET && !parts.length) issues.push({floorId:f.id,name:f.label,message:'本层缺少承重楼板。',blocking:true});
    if (!floors.some(a => a.n===f.n-Math.sign(f.n-1))) {
      issues.push({floorId:f.id,name:f.label,message:'中间缺层，楼梯不会跨层接通。',blocking:true});
    }
    for (const o of p.objects) {
      if (levelOf(o)!==f.id || slabOrRoof(o) || isOpening(o.kind)) continue;
      if (f.id!==STREET) {
        const hasFloor = p => parts.some(s => pointInPolygon(p,s.points));
        if (!hasFloor(o.at || centerOf(o))) record(issues,o,'中心没有楼板支撑。',true);
        else if (o.start && (!hasFloor(o.start) || !hasFloor(o.end))) record(issues,o,'至少一端没有楼板支撑。',o.kind==='stair');
        if (['hill','depression','pond','ruinZone'].includes(o.terrain)) record(issues,o,'需要放在地表层。',true);
      }
      if (o.terrain==='bridge' && !waters.some(w => intersectionArea(o.points,w.points)>.01))
        record(issues,o,'桥面下方没有水体。');
    }
  }
  for (const o of roof) if (!slabs.some(s => levelOf(s)===levelOf(o) &&
      (!o.buildingId || !s.buildingId || o.buildingId===s.buildingId) && intersectionArea(o.points,s.points)>.01))
    record(issues,o,'屋顶下没有同栋楼板。');
  if (lamps.length>MAX_SCENE_LIGHTS) record(issues,lamps[MAX_SCENE_LIGHTS],'光源超过 '+MAX_SCENE_LIGHTS+' 盏，请减少后导出。',true);
  if (p.objects.length>1800 || lamps.length>460) record(issues,null,'已接近对象或光源上限。');
  return {issues, floors,counts:{objects:p.objects.length,lights:lamps.length,openings:openings.length,
    roofs:roof.length,floors:floors.length,images:(p.images || []).length}};
}

const slabOrRoof = o => o.terrain==='slab' || o.terrain==='roof';
