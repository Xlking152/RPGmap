import { pointInPolygon, polygonArea, polygonIntersection } from '../engine/geometry.js';
import { checkPolygon } from '../map-package/polygon-validation.js';
import { round, sizeOf, distance, alongWall, doorOffset, terrainTypes, isOpening } from './project.js';
import { contours, withContours } from './regions.js';
import { levelOf, storeys, viewOf } from './storeys.js';
import { flights } from './flights.js';
import { requireInput, pair, byId, transform, point, objectAt, limits, intervals, deriveId } from './blueprint-geometry.js';

const complete={whole:true};
const open=r=>r.slice(0,-1).map(p=>p.map(round));
function inside(o,ring) {
  if (o.at) return pointInPolygon(o.at,ring)?complete:null;
  if (o.points) {
    const shape=contours(o), intersection=polygonIntersection(shape,ring);
    if (!intersection.length) return null;
    return polygonArea(shape)-polygonArea(intersection)<1e-6 ? complete : {intersection};
  }
  const parts=intervals(o,ring);
  if (!parts.length) return null;
  return parts.length===1 && parts[0][0]<1e-6 && distance(o.start,o.end)-parts[0][1]<1e-6?complete:{parts};
}

function cut(o,hit,connectors,notes) {
  notes.push(o.id+' 跨过边界。');
  if (o.kind==='wall') {
    const length=distance(o.start,o.end);
    return hit.parts.filter(([a,b])=>b-a>=.1).map(([a,b],n)=>{
      const start=alongWall(o,a),end=alongWall(o,b);
      if (a>1e-6) connectors.push({kind:'wall',at:start,width:o.thickness,floorId:levelOf(o)});
      if (b<length-1e-6) connectors.push({kind:'wall',at:end,width:o.thickness,floorId:levelOf(o)});
      return {...o,id:n?deriveId(o.id,'part',n):o.id,start,end};
    });
  }
  const category=terrainTypes[o.terrain]?.category;
  const canCutStructure=category==='building' && hit.intersection?.length===1 && hit.intersection[0].length===1;
  if (o.kind==='stair' || category && !canCutStructure || o.terrain==='trigger') {
    notes.push(o.id+' 必须保持完整，未纳入裁切。');
    return [];
  }
  const clipped=withContours(o,hit.intersection.map(poly=>poly.map(open)));
  if (['paving','road','pond'].includes(o.terrain)) {
    for (const [r] of contours(clipped)) for (let i=0;i<r.length;i++) {
      const a=r[i], b=r[(i+1)%r.length], at=a.map((v,j)=>round((v+b[j])/2));
      if (pointInPolygon(at,contours(o),false)) connectors.push({
        kind:o.terrain==='pond'?'water':'road',at,width:round(distance(a,b)),elevation:o.waterLevel ?? o.elevation ?? 0,
      });
    }
  }
  return [clipped];
}

// Some older hand-drawn houses have a slab but no group labels. Give their
// contained walls/fixtures a local lot. Never infer *lineage* from a shape.
function groups(objects) {
  const slabs=objects.filter(o=>o.terrain==='slab'), index=new Map();
  for (const o of objects) {
    if (o.buildingId) { index.set(o.id,o.buildingId); continue; }
    if (isOpening(o.kind)) continue;
    const pts=o.at?[o.at]:o.points || [o.start,o.end];
    const container=slabs.find(s=>levelOf(o)===levelOf(s) && pts.every(a=>pointInPolygon(a,s.points)));
    if (container) index.set(o.id,container.buildingId || container.id);
  }
  for (const o of objects) {
    const host=o.wallId || o.fixtureId;
    if (!index.has(o.id) && index.has(host)) index.set(o.id,index.get(host));
  }
  return index;
}

// A checkout has no live instance selection, so a newly drawn fixture does
// not necessarily carry a buildingId yet. Respect existing grouping, then
// prefer the host over geometry. Street furniture outside every slab stays
// independent; touching two adjacent lots is not enough to choose one.
export function bindNewObjects(previous,objects) {
  const existing=byId(previous), lots=new Set(previous.map(o=>o.buildingId));
  const whole=lots.size===1?previous[0]?.buildingId:undefined;
  const slabs=objects.filter(o=>o.terrain==='slab' && o.buildingId);
  const next=objects.map(o=>{
    if (o.buildingId || existing.has(o.id) || isOpening(o.kind)) return o;
    const hits=new Set(slabs.filter(s=>levelOf(o)===levelOf(s) && inside(o,s.points)?.whole).map(s=>s.buildingId));
    const buildingId=hits.size===1?[...hits][0]:hits.size?null:whole;
    return buildingId?{...o,buildingId}:o;
  });
  const index=byId(next);
  return next.map((o,n)=>{
    if (existing.has(o.id) || objects[n].buildingId) return o;
    const buildingId=index.get(o.wallId || o.fixtureId)?.buildingId;
    return buildingId?{...o,buildingId}:o;
  });
}

export function sample(p,req,report) {
  const {ids,points:region,boundary='exclude',floorIds,kinds,terrains}=req;
  requireInput(['expand','exclude','clip'].includes(boundary) && (ids?.length || region),'请先选择对象或绘制蓝图范围。');
  for (const list of [ids,floorIds,kinds,terrains]) requireInput(list===undefined || Array.isArray(list),'选取条件应为列表。');
  if (region) {
    const errors=[];
    requireInput(Array.isArray(region) && region.length<=512 && region.every(pair),'取样轮廓格式无效。');
    checkPolygon(region,'取样范围',...sizeOf(p.grid),errors);
    requireInput(!errors.length,errors[0]?.message);
  }
  const originals=byId(p.objects), lots=groups(p.objects), chosen=new Set(ids), hits=new Map();
  const allowed=o=>o.kind!=='spawn' && (!floorIds || floorIds.includes(levelOf(o)) || floorIds.includes(viewOf(o))) && (!kinds || kinds.includes(o.kind))
    && (!terrains || o.kind!=='ground' || terrains.includes(o.terrain));
  const objects=p.objects.filter(allowed);
  for (const id of chosen) {
    const o=originals.get(id);
    requireInput(o,'选取对象不存在 · '+id);
    if ((o.wallId || o.fixtureId) && !region && !chosen.has(o.wallId || o.fixtureId)) {
      chosen.add(o.wallId || o.fixtureId);
      report.notes.push('一并选取宿主 '+(o.wallId || o.fixtureId)+'。');
    }
  }
  for (const o of objects) {
    if (isOpening(o.kind) || (chosen.size && !chosen.has(o.id))) continue;
    const hit=region?inside(o,region):complete;
    if (hit) hits.set(o.id,hit);
  }
  const partial=new Set(), selectedLots=new Set([...hits.keys()].map(id=>lots.get(id)).filter(Boolean));
  for (const o of objects) {
    if (isOpening(o.kind) || !selectedLots.has(lots.get(o.id))) continue;
    if (!hits.get(o.id)?.whole && (region || boundary==='expand')) partial.add(lots.get(o.id));
  }
  for (const lot of partial) {
    const behavior={exclude:'整栋排除',expand:'扩选所选楼层内全部成员',clip:'按边界拆分，失去整栋关联'};
    report.notes.push('范围截到楼栋 '+lot+'，'+behavior[boundary]+'。');
  }
  const selected=[], parts=new Map(), connectors=structuredClone(req.connectors || []);
  let clipped=false;
  for (const o of objects) {
    if (isOpening(o.kind)) continue;
    const hit=hits.get(o.id),lot=lots.get(o.id);
    if (partial.has(lot) && boundary==='exclude') continue;
    if (!hit && !(partial.has(lot) && boundary==='expand')) continue;
    let pieces=[o];
    if (hit && !hit.whole) {
      if (boundary==='exclude') {report.notes.push('排除跨界对象 '+o.id+'。');continue;}
      if (boundary==='clip') {pieces=cut(o,hit,connectors,report.notes);clipped=true;}
      else report.notes.push('扩选跨界对象 '+o.id+'。');
    }
    if (pieces.length) {
      parts.set(o.id,pieces);
      selected.push(...pieces);
    }
  }
  for (const o of objects) {
    if (!isOpening(o.kind)) continue;
    const wall=originals.get(o.wallId);
    const host=parts.get(o.wallId)?.find(w=>{
      const a=doorOffset(wall,w.start,null,false), b=doorOffset(wall,w.end,null,false);
      return o.offset-o.width/2>=a-1e-6 && o.offset+o.width/2<=b+1e-6;
    });
    if (host) {
      selected.push({...o,wallId:host.id,offset:round(o.offset-doorOffset(wall,host.start,null,false))});
      if (chosen.size && !chosen.has(o.id)) report.notes.push('随墙补入 '+o.id+'。');
    } else if (chosen.has(o.id) || parts.has(o.wallId) || region && pointInPolygon(alongWall(wall,o.offset),region))
      report.notes.push(o.id+' 的宿主或开口不完整，未纳入。');
  }
  const up=flights(p).up;
  for (const o of selected) if (up.has(o.id)) {
    const target=up.get(o.id);
    if (target.n!==1 && !selected.some(s=>s.terrain==='slab' && levelOf(s)===target.id
      && (!s.buildingId || !o.buildingId || s.buildingId===o.buildingId) && pointInPolygon(o.end,s.points)))
      report.notes.push('楼梯 '+o.id+' 未包含上层落点，需接入 '+target.n+' 层楼板。');
  }
  requireInput(selected.length,'没有可保存的对象。若选区裁到半栋建筑，请选择扩选或明确拆分。');
  requireInput(!(clipped && req.linkOriginal),'裁切后的片段不能替换原件，请取消关联原件后再保存。');
  const box=limits(selected,region);
  const origin=req.anchor ?? (region ? limits([],region).bounds : box.bounds).slice(0,2);
  requireInput(pair(origin),'蓝图原点无效。');
  const local=transform({anchor:origin.map(n=>-n)}), move=xy=>point(local,xy);
  const data=selected.map(obj=>{
    const o=objectAt(obj,local);
    if (lots.has(o.id)) o.buildingId=lots.get(o.id);
    if (o.fixtureId) {
      const wall=originals.get(o.fixtureId);
      const host=parts.get(o.fixtureId)?.find(w=>{
        if (wall.kind!=='wall') return true;
        const along=doorOffset(w,obj.at,null,false);
        return along>=-1e-6 && along<=distance(w.start,w.end)+1e-6;
      });
      if (host) o.fixtureId=host.id;
      else {report.notes.push(o.id+' 的灯座在框外，保留灯位并解除绑定。');delete o.fixtureId;}
    }
    delete o.locked;
    return o;
  });
  const sourceIds=new Set(data.map(o=>o.id));
  const children=(p.instances || []).filter(i=>{
    const existing=Object.values(i.mapping).filter(id=>originals.has(id));
    return existing.length && existing.every(id=>sourceIds.has(id)) && !clipped;
  }).map(i=>({...structuredClone(i),anchor:move(i.anchor)}));
  for (const i of children) {
    if (!children.some(parent=>parent.id===i.parentId)) delete i.parentId;
    // A second sample starts from the current result. Do not copy the older
    // street's restoration journal or its original world-space identities.
    delete i.replacements;
  }
  const levels=new Set(data.map(levelOf));
  const door=selected.find(o=>o.kind==='door' && levelOf(o)===storeys(p).find(f=>f.n===1)?.id);
  const entry=req.entrance ?? (door && alongWall(selected.find(o=>o.id===door.wallId),door.offset));
  requireInput(!entry || pair(entry),'蓝图入口坐标无效。');
  const b={id:req.blueprintId,name:req.name || '区域蓝图',version:1,objects:data,children,
    meters:p.grid.meters,origin,...limits(data,region?.map(move)),tags:req.tags || [],
    floors:storeys(p).filter(f=>levels.has(f.id) || f.n===1),connectors:connectors.map(c=>{
      requireInput(pair(c?.at),'请检查蓝图连接点。');
      return {...c,at:move(c.at)};
    }),...(entry && {entrance:move(entry)}),finishes:p.finishes || {},...(p.theme && {theme:p.theme})};
  if (region) b.region=region.map(move);
  return b;
}
