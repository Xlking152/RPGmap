import { isDeepStrictEqual as equal } from 'node:util';
import { polygonArea, polygonDifference, pointInPolygon } from '../engine/geometry.js';
import { alongWall, distance, doorOffset, round } from './project.js';
import { levelOf } from './storeys.js';
import { lookup } from './blueprint-library.js';
import { markPlacement, newInstance, resolveInstance } from './blueprint-instances.js';
import { byId, deriveId, limits, objectAt, point, projected, requireInput, transform } from './blueprint-geometry.js';

const appearance=['label','texture','textureMode','tileAngle','tileSize','material','ruin','underlay','alternate','leaf','lift','slide','color'];
const same=(p,q)=>distance(p,q)<1e-5;

function target(p,req) {
  const parent=resolveInstance(p,req.instanceId), lot=req.buildingId || parent.buildingIds[(req.buildingIndex ?? 1)-1];
  requireInput(lot && parent.buildingIds.includes(lot),'请先指定街段内需要替换的那一户。');
  const existing=parent.replacements?.find(r=>r.lot===lot);
  const child=p.instances.find(i=>i.parentId===parent.id && i.buildingIds.includes(lot) && i.buildingIds.length===1);
  return {parent,lot,existing,owner:child || parent};
}

function exterior(objects) {
  const edge=new Set();
  const slabs=objects.filter(o=>o.terrain==='slab');
  for (const o of objects) {
    if (['slab','roof'].includes(o.terrain)) edge.add(o.id);
    if (o.kind!=='wall') continue;
    const near=(a,b,p)=>{
      const length=distance(a,b);
      if (!length) return false;
      const wall={start:a,end:b},offset=doorOffset(wall,p,null,false);
      return distance(p,alongWall(wall,Math.max(0,Math.min(length,offset))))<=.5+o.thickness/2;
    };
    if (slabs.some(s=>levelOf(s)===levelOf(o) && s.points.some((a,k)=>{
      const b=s.points[(k+1)%s.points.length];
      return near(a,b,o.start) && near(a,b,o.end);
    }))) edge.add(o.id);
  }
  for (const o of objects) if (edge.has(o.wallId)) edge.add(o.id);
  return edge;
}

function doorway(objects) {
  const door=objects.find(o=>o.kind==='door'), host=door && objects.find(o=>o.id===door.wallId);
  return host && alongWall(host,door.offset);
}

function align(bp,current,owner) {
  const t=transform({...owner,anchor:[0,0]});
  const dest=doorway(current), source=bp.entrance || doorway(bp.objects);
  if (dest && source) {
    const entry=point(t,source);
    t.anchor=dest.map((x,k)=>round(x-entry[k]));
  } else {
    const {bounds:a}=limits(current);
    const {bounds:b}=limits(bp.objects.map(o=>objectAt(o,t)));
    t.anchor=a.slice(0,2).map((x,k)=>round(x-b[k]));
  }
  return t;
}

const inLot=(item,lot)=>item.buildingId===lot;
function originalSet(p,owner,lot) {
  return lookup(p,owner.blueprintId,owner.version).objects.map(o=>projected(o,owner)).filter(o=>inLot(o,lot));
}

export function restore(p,req,report) {
  const {parent,lot,existing}=target(p,req);
  requireInput(existing,'这一户没有需要还原的替换。');
  const saved=existing.before, old=structuredClone(saved);
  const items=byId(originalSet(p,old,lot));
  for (const id of existing.removed) items.delete(id);
  for (const o of existing.edits) items.set(o.id,o);
  const now=p.objects.filter(o=>inLot(o,lot));
  requireInput(!now.some(o=>o.locked),'这一户有锁定对象，请先解锁。');
  p.objects=p.objects.filter(o=>!inLot(o,lot)).concat([...items.values()]);
  const remaining=parent.replacements.filter(v=>v!==existing);
  if (remaining.length) parent.replacements=remaining; else delete parent.replacements;
  if (existing.created) p.instances=p.instances.filter(i=>i.id!==existing.created);
  if (old.id!==parent.id || existing.self) p.instances=p.instances.map(i=>i.id===old.id?old:i);
  report.changed+=now.length;
  report.notes.push('还原 '+lot+' 的原蓝图及替换前手改。');
  markPlacement(lookup(p,old.blueprintId,old.version),old,report);
}

export function replace(p,req,report) {
  const bp=lookup(p,req.blueprintId,req.version), mode=req.mode ?? 'full';
  requireInput(['full','interior','facade'].includes(mode),'请选择整栋、保留外墙或只换外观。');
  const {parent,lot,owner,existing}=target(p,req);
  if (existing) {
    if (existing.blueprintId===bp.id && existing.version===bp.version && existing.mode===mode) {
      markPlacement(lookup(p,owner.blueprintId,owner.version),owner,report);
      return;
    }
    restore(p,req,report);
    return replace(p,req,report);
  }
  const current=p.objects.filter(o=>inLot(o,lot));
  requireInput(current.length && !current.some(o=>o.locked),'目标楼栋为空或含锁定物件。');
  const t=align(bp,current,owner);
  const self=parent===owner && parent.buildingIds.length===1 && Object.values(owner.mapping).every(id=>
    !p.objects.some(o=>o.id===id && !inLot(o,lot)));
  const separate=parent===owner && !self;
  const tmp=newInstance(p,bp,{...t,instanceId:deriveId('replacement',parent.id,lot),name:owner.name});
  requireInput(tmp.buildingIds.length<=1 && !bp.children.length,'请选取一栋独立建筑替换对应地块。');
  tmp.buildingIds=[lot];
  for (const id of Object.keys(tmp.buildingMap)) tmp.buildingMap[id]=lot;
  const old=byId(current), previous=byId(originalSet(p,owner,lot));
  // Only deltas are kept for restoration. Unedited objects are recovered
  // from the actual version previously in use, not the latest catalogue.
  const before={...owner};
  if (separate) delete before.replacements;
  const record={lot,blueprintId:bp.id,version:bp.version,mode,before:structuredClone(before),self,
    removed:[...previous.keys()].filter(id=>!old.has(id)),edits:current.filter(o=>!equal(o,previous.get(o.id)))};
  const original=lookup(p,owner.blueprintId,owner.version);
  for (const obj of bp.objects) {
    const id=owner.mapping[obj.id];
    if (old.get(id)?.kind===obj.kind) tmp.mapping[obj.id]=id;
    else tmp.mapping[obj.id]=deriveId(parent.id,lot,obj.id);
  }
  const proposed=bp.objects.map(o=>({...projected(o,tmp),buildingId:lot}));
  const outer=exterior(current), incoming=exterior(proposed);
  const kept=mode==='full'?[]:current.filter(o=>mode==='facade' || outer.has(o.id));
  if (mode==='interior') record.kept=kept.map(o=>o.id);
  const replacements=new Map();
  for (const o of kept) {
    const other=proposed.find(v=>v.id===o.id && v.kind===o.kind) || proposed.find(v=>v.kind===o.kind &&
      levelOf(v)===levelOf(o) && v.terrain===o.terrain && (o.start?same(v.start,o.start) && same(v.end,o.end):
      o.at?same(o.at,v.at):o.points?equal(v.points,o.points):o.offset===v.offset));
    if (!other || mode!=='facade') {replacements.set(o.id,o);continue;}
    const changed={...o};
    for (const key of appearance) {
      if (Object.hasOwn(other,key)) changed[key]=other[key];
      else delete changed[key];
    }
    const source=Object.keys(owner.mapping).find(id=>owner.mapping[id]===o.id);
    if (source) {
      const overrides=appearance.filter(key=>!equal(changed[key],o[key]));
      if (overrides.length) owner.pins[source]=[...new Set([...(owner.pins[source] || []),...overrides])];
    }
    replacements.set(o.id,changed);
  }
  const slabs=current.filter(o=>o.terrain==='slab');
  const box=limits(current).bounds;
  for (const o of proposed) {
    if (mode==='facade' || mode==='interior' && incoming.has(o.id)) continue;
    if (slabs.length && o.terrain==='slab') {
      const support=slabs.find(s=>levelOf(s)===levelOf(o)) || slabs[0];
      const overflow=polygonDifference(o.points,support.points);
      requireInput(!overflow.length || polygonArea(overflow)<.001,lot+' 新楼板超出原占地，不能占用邻地或道路。');
    }
    const points=o.points || (o.at?[o.at]:o.start?[o.start,o.end]:[]);
    requireInput(points.every(([x,y])=>x>=box[0]-.001 && y>=box[1]-.001 && x<=box[2]+.001 && y<=box[3]+.001),
      lot+' 的 '+o.id+' 超出临街地块，需先调整占地。');
    if (mode==='interior' && slabs.length) requireInput(points.every(a=>slabs.some(s=>
      levelOf(s)===levelOf(o) && pointInPolygon(a,s.points))),lot+' 的 '+o.id+' 不在保留的原楼板内。');
    requireInput(!replacements.has(o.id),lot+' 的 '+o.id+' 与保留的外墙结构冲突。');
    replacements.set(o.id,o);
  }
  for (const o of p.objects) if (!inLot(o,lot) && (old.has(o.fixtureId) || old.has(o.wallId))) {
    requireInput(replacements.has(o.fixtureId || o.wallId),'替换将断开外部引用 · '+o.id);
  }
  const other=p.objects.filter(o=>!inLot(o,lot));
  p.objects=other.concat([...replacements.values()]);
  if (mode==='full') {
    if (separate) {
      tmp.parentId=parent.id; record.created=tmp.id;p.instances.push(tmp);
    } else {
      for (const key of ['parentId','slot','batchId']) if (owner[key]) tmp[key]=owner[key];
      tmp.id=owner.id;
      tmp.linked=owner.linked;
      Object.assign(owner,tmp);
    }
    markPlacement(bp,tmp,report);
  } else markPlacement(original,owner,report);
  (parent.replacements ??= []).push(record);
  report.changed+=replacements.size;
  report.notes.push(lot+' · '+original.name+' → '+bp.name+'，保留临街位置。');
}
