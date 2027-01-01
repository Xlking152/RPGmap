import { isDeepStrictEqual as equal } from 'node:util';
import { boundsOverlap, intersectionArea, pointInPolygon, polygonBounds } from '../engine/geometry.js';
import { sizeOf, alongWall, distance, doorOffset, round } from './project.js';
import { levelOf, levels, STREET } from './storeys.js';
import { flights } from './flights.js';
import { floorSource } from './floor-source.js';
import { openingEffect } from './effects.js';
import { MAX_SCENE_LIGHTS } from '../vision/lighting-model.js';
import { point, byId, requireInput } from './blueprint-geometry.js';

const same=(a,b)=>distance(a,b)<1e-5;
const midpoint=(a,b)=>a.map((v,k)=>round((v+b[k])/2));
const center=o=>o.at || o.points?.[0] || midpoint(o.start,o.end);
export const identicalWall=(a,b)=>a.kind==='wall' && b.kind==='wall' &&
  (same(a.start,b.start) && same(a.end,b.end) || same(a.start,b.end) && same(a.end,b.start));
const identicalLight=(a,b)=>a.kind==='light' && b.kind==='light' && same(a.at,b.at);
export function capacity(p) {
  const images=p.images || [];
  const floors=levels(p),lights=new Map();
  // A long luminous region may emit several rule lights. Count the same
  // anchors the archive will use, independent of decorative animation.
  const [w,h]=sizeOf(p.grid);
  const source={gridCols:w/p.grid.meters,gridRows:h/p.grid.meters,gridSizeMeters:p.grid.meters};
  const occupied=new Set(p.objects.filter(o=>o.terrain==='slab').map(levelOf));
  let supports;
  for (const o of p.objects) {
    if (o.kind==='light') lights.set(o.id,1);
    if (o.effect?.light) {
      supports ??= byId(floors.every(f=>f.id===STREET || occupied.has(f.id))?floorSource(p):floors);
      lights.set(o.id,openingEffect(o,source,supports.get(levelOf(o))).light.points.length);
    }
  }
  const count=list=>list.reduce((n,o)=>n+(lights.get(o.id) || 0),0);
  return {objects:p.objects.length,lights:count(p.objects),images:images.length,
    imageBytes:images.reduce((n,a)=>n+Buffer.byteLength(a.data,'base64'),0),
    floors:floors.map(f=>{
      const items=p.objects.filter(o=>levelOf(o)===f.id);
      return {id:f.id,name:f.label,objects:items.length,lights:count(items)};
    }),limits:{objects:2000,lights:MAX_SCENE_LIGHTS,images:64,imageBytes:21*1024*1024}};
}

function wallLine(a,b) {
  const d=distance(a.start,a.end);
  const x=doorOffset(a,b.start,null,false),y=doorOffset(a,b.end,null,false);
  if (!same(alongWall(a,x),b.start) || !same(alongWall(a,y),b.end)) return;
  const from=Math.max(0,Math.min(x,y)), to=Math.min(d,Math.max(x,y));
  return {width:to-from,at:alongWall(a,(from+to)/2)};
}

function joints(p,list) {
  const masters=new Map((p.blueprints || []).map(b=>[b.id+'@'+b.version,b]));
  const ends=new Map();
  for (const i of p.instances || []) {
    const bp=masters.get(i.blueprintId+'@'+i.version);
    for (const src of bp.connectors) {
      const at=point(i,src.at),floorId=i.floorMap[src.floorId || STREET] || STREET;
      const key=JSON.stringify([floorId,src.kind,...at.map(v=>Math.round(v*1e5))]);
      const c={...src,id:i.id,at,floorId,width:src.width*i.scale};
      const other=ends.get(key);
      if (!other || other.id===i.id) {ends.set(key,c);continue;}
      ends.delete(key);
      const warn=(kind,message,blocking)=>list.push({kind,id:c.id,otherId:other.id,at,floorId,message,blocking});
      if (Math.abs(other.width-c.width)>.001) warn('width','连接处净宽不同。',true);
      if (Math.abs((other.elevation ?? 0)-(c.elevation ?? 0))>.001) warn('height','连接处存在未处理的高差。',true);
      if (c.slope && other.slope && c.slope!==other.slope) warn('slope','坡向不一致，请确认水流方向。',false);
    }
  }
  for (const c of ends.values()) list.push({kind:'open-'+c.kind,id:c.id,at:c.at,floorId:c.floorId,
    message:(({wall:'墙端',road:'道路',water:'水沟'})[c.kind] || '接点')+'尚待连接。',blocking:false});
}

export function seams(p) {
  const list=[];
  const entries=p.objects.filter(o=>['light','wall'].includes(o.kind) || ['slab','paving','road','pond'].includes(o.terrain))
    .map(o=>({o,b:polygonBounds(o.points || (o.at?[o.at]:[o.start,o.end]))})).sort((a,b)=>a.b.minX-b.b.minX);
  for (let i=0;i<entries.length;i++) {
    const {o:a,b:box}=entries[i];
    for (let j=i+1;j<entries.length;j++) {
      const {o:b,b:other}=entries[j];
      if (other.minX>box.maxX+.15) break;
      if (levelOf(a)!==levelOf(b) || !boundsOverlap(box,other,.15)) continue;
      const issue=(kind,message,at=center(a),blocking=true)=>{
        requireInput(list.length<4096,'接缝异常过多，请先检查批次的间距和占地。');
        list.push({kind,id:a.id,otherId:b.id,at,floorId:levelOf(a),message,blocking});
      };
      if (identicalLight(a,b)) issue('light','灯光位置重复，可指定保留一盏。');
      if (a.kind==='wall' && b.kind==='wall') {
        const line=wallLine(a,b);
        if (!line) continue;
        if (line.width>.001) issue('wall',identicalWall(a,b)?'共墙重复，可指定保留一侧并重绑门窗。':'墙段部分重叠，请调整端点。',line.at);
        if (line.width<-.001 && line.width>-.15) issue('gap','墙端有 '+round(-line.width)+' 米窄缝。',line.at,false);
      }
      if (!a.points || !b.points || (a.buildingId && a.buildingId===b.buildingId && a.terrain!=='slab')) continue;
      const overlapX=Math.min(box.maxX,other.maxX)-Math.max(box.minX,other.minX);
      const overlapY=Math.min(box.maxY,other.maxY)-Math.max(box.minY,other.minY);
      if (overlapX>.001 && overlapY>.001) {
        if (a.terrain==='slab' || b.terrain==='slab') {
          if (intersectionArea(a.points,b.points)>.001) issue('slab',
            a.terrain===b.terrain?'同层楼板占地重叠。':'楼板挤占道路或水沟，请检查临街净宽。');
        }
      } else if (a.terrain===b.terrain && a.terrain!=='slab' && Math.max(overlapX,overlapY)>.1) {
        const gap=-Math.min(overlapX,overlapY);
        if (gap>.001 && gap<=.15) issue('gap',a.terrain==='pond'?'水沟不连续。':'道路接缝未铺满。',center(a),false);
        if (Math.abs((a.waterLevel ?? a.elevation ?? 0)-(b.waterLevel ?? b.elevation ?? 0))>.001)
          issue('height','路面或水沟接缝有落差。');
      }
    }
  }
  joints(p,list);
  return list;
}

export function repairSeam(p,{keepId,removeId},report) {
  const objects=byId(p.objects),a=objects.get(keepId),b=objects.get(removeId);
  requireInput(a && b && a!==b && levelOf(a)===levelOf(b) && !a.locked && !b.locked && (identicalWall(a,b) || identicalLight(a,b)),
    '请选择同层完全重叠且未锁定的两段共墙或两盏灯。');
  p.objects=p.objects.filter(o=>o.id!==b.id).map(o=>{
    if (o.wallId!==b.id && o.fixtureId!==b.id) return o;
    requireInput(!o.locked,'共墙上有锁定物件，请先解锁。');
    if (o.fixtureId) return {...o,fixtureId:a.id};
    return {...o,wallId:a.id,offset:same(a.start,b.start)?o.offset:round(distance(a.start,a.end)-o.offset)};
  });
  if (a.kind==='wall') for (const i of p.instances) {
    const ids=Object.values(i.mapping);
    if (ids.includes(a.id) || ids.includes(b.id)) (i.joints ??= []).push([a.id,b.id]);
  }
  report.changed++;
  report.notes.push('保留 '+a.id+'，移除重叠的 '+b.id+' 并重绑开口与灯具。');
}

// Use the same five support probes as standingCheck for a 1 m walker. This
// catches a changed slab even when both stair centrelines are untouched.
function landingSupported(slabs,step,floor,at) {
  if (floor===STREET) return true;
  const parts=slabs.filter(s=>levelOf(s)===floor && (!s.buildingId || !step.buildingId || s.buildingId===step.buildingId));
  return [[0,0],[.5,0],[-.5,0],[0,.5],[0,-.5]].every(([dx,dy])=>
    parts.some(s=>pointInPolygon([at[0]+dx,at[1]+dy],s.points)));
}

// Flights derive their landing and slab cutout at export. Reject an isolated
// merge if a moved endpoint loses support or a local fixture occupies it.
export function flightObstruction(before,after,affected) {
  const old=byId(before.objects), previously=flights(before),now=flights(after);
  const floors=levels(after);
  const prevSlabs=before.objects.filter(o=>o.terrain==='slab'), slabs=after.objects.filter(o=>o.terrain==='slab');
  const supportChanges=new Set([...prevSlabs,...slabs].filter(o=>affected.has(o.id)).map(levelOf));
  for (const step of after.objects) {
    if (step.kind!=='stair' || step.disabled) continue;
    const prev=old.get(step.id), src=levelOf(step),dest=now.up.get(step.id);
    const changed=affected.has(step.id) && !equal(step,prev);
    if (!dest) {
      const f=floors.find(f=>f.id===src);
      const upper=floors.find(u=>u.n===f.n+1);
      // P3 keeps a dormant stair on the top storey for future extensions.
      // An extra level in the neighbouring tower cannot activate that stub.
      if (previously.up.has(step.id) || changed && upper && slabs.some(o=>levelOf(o)===upper.id
        && (!step.buildingId || o.buildingId===step.buildingId)))
        return step.id+' 的上层平台缺少同栋楼板。';
      continue;
    }
    const oldTarget=previously.up.get(step.id);
    for (const [floor,at,was,prior] of [[src,step.start,prev?.start,levelOf(prev)],[dest.id,step.end,prev?.end,oldTarget?.id]]) {
      const f=floors.find(f=>f.id===floor);
      if ((changed || supportChanges.has(floor)) && !landingSupported(slabs,step,floor,at)
        && (!prev || !prior || landingSupported(prevSlabs,prev,prior,was)))
        return step.id+' 在 '+f.label+' 的梯口没有足够的楼板支撑。';
      if (changed && step.width<1 && (!prev || prev.width>=1)) return step.id+' 的楼梯净宽不足 1 米。';
      for (const obj of after.objects) {
        if (levelOf(obj)!==floor || (!changed && !affected.has(obj.id))) continue;
        if (!changed && equal(old.get(obj.id),obj)) continue;
        const blocks=(o,pt)=>{
          if (!o || !pt) return false;
          if (o.kind==='wall') {
            const offset=Math.max(0,Math.min(distance(o.start,o.end),doorOffset(o,pt,null,false)));
            return distance(pt,alongWall(o,offset))<.5+o.thickness/2-1e-6;
          }
          return ['tree','prop','table'].includes(o.terrain) && pointInPolygon(pt,o.points);
        };
        if (blocks(obj,at) && (!oldTarget || !blocks(old.get(obj.id),was)))
          return step.id+' 梯口被 '+(obj.label || obj.id)+' 占用，请先调整落点或陈设。';
      }
    }
  }
}
