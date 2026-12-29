import { isDeepStrictEqual as equal } from 'node:util';
import { intersectionArea } from '../engine/geometry.js';
import { floorName, levelOf, storeys, viewOf } from './storeys.js';
import { lookup } from './blueprint-library.js';
import { byId, compose, deriveId, fingerprint, footprint, idOK, inverse, layout, objectAt,
  own, point, projected, requireInput, transform, unique } from './blueprint-geometry.js';

export function resolveInstance(p,id) {
  const i=p.instances.find(a=>a.id===id);
  requireInput(i,'找不到指定的实例 · '+id);
  return i;
}

export function descendants(p,root) {
  const result=[root], seen=new Set([root.id]);
  for (const parent of result) for (const child of p.instances) if (child.parentId===parent.id && !seen.has(child.id)) {
    result.push(child);seen.add(child.id);
  }
  return result;
}

export function placeFloors(p,b,i) {
  if (i.targetFloorId) {
    const target=storeys(p).find(f=>f.id===i.targetFloorId);
    const source=b.floors.find(f=>f.id===i.sourceFloorId);
    requireInput(target && source && b.objects.every(o=>levelOf(o)===source.id),
      '跨层放置需要选定单层蓝图和已有的目标层。');
    const mapped=own(i.floorMap,source.id);
    requireInput(!mapped || mapped===target.id,'标准层已关联其他楼层，请先核对目标层。');
    i.floorMap[source.id]=target.id;
    i.returnFlipped=!!((target.n-source.n)%2);
  }
  for (const src of b.floors) {
    // A different project may have different floor IDs. Match by ordinal
    // once, then preserve that pairing through insertions and renumbering.
    const mapped=own(i.floorMap,src.id);
    const f=storeys(p).find(a=>mapped?a.id===mapped:a.n===src.n);
    requireInput(!mapped || f,b.name+' 的 '+floorName(src.n)+' 原关联层已不存在，请先核对楼层。');
    if (f) {
      const retargeted=i.targetFloorId && src.id===i.sourceFloorId;
      requireInput(retargeted || f.n===src.n,
        b.name+' 的 '+floorName(src.n)+' 原关联层现为 '+floorName(f.n)+'，请先核对层序。');
      requireInput(f.height===src.height,b.name+' 的 '+src.n+' 层层高与目标楼层不一致。');
      i.floorMap[src.id]=f.id;
    } else {
      const id=storeys(p).some(a=>a.id===src.id)?deriveId('floor',b.id,src.id):src.id;
      p.floors=[...storeys(p),{...src,id}];
      i.floorMap[src.id]=id;
    }
  }
  for (const layer of b.backgrounds || []) requireInput(
    p.backgrounds?.some(a=>equal(a,layer)),b.name+' 使用原图切片，请先将切片换为独立贴图再跨图放置。');
}

export function bindSources(i,b,original=false) {
  const groups=unique(b.objects.map(o=>o.buildingId).filter(Boolean));
  for (const id of groups) if (!own(i.buildingMap,id)) i.buildingMap[id]=original?id:deriveId(i.id,id);
  i.buildingIds=groups.map(id=>i.buildingMap[id]);
  const ids=unique([...b.objects.map(o=>o.id),...b.children.flatMap(c=>Object.values(c.mapping))]);
  for (const id of ids) if (!own(i.mapping,id)) i.mapping[id]=original?id:deriveId(i.id,id);
}

export function newInstance(p,b,req,original=false) {
  const i={id:req.instanceId,name:req.name || b.name,blueprintId:b.id,version:b.version,linked:req.linked!==false,
    pinned:false,...transform(req),mapping:{},buildingIds:[],buildingMap:{},floorMap:{},pins:{}};
  requireInput(idOK(i.id) && !p.instances.some(a=>a.id===i.id),'实例编号无效或已被使用 · '+i.id);
  if (req.targetFloorId) {
    i.sourceFloorId=levelOf(b.objects[0]);
    i.targetFloorId=req.targetFloorId;
  }
  placeFloors(p,b,i);
  bindSources(i,b,original);
  return i;
}

export function markPlacement(b,i,report) {
  const item={id:i.id,name:i.name,blueprintId:b.id,version:b.version,linked:i.linked,pinned:i.pinned,
    ...transform(i),points:footprint(b).map(a=>point(i,a)),buildingIds:i.buildingIds,
    connectors:b.connectors.map(c=>({...c,at:point(i,c.at),...(c.floorId && {floorId:i.floorMap[c.floorId]}),
      ...(c.width && {width:c.width*i.scale})}))};
  if (i.batchId) item.batchId=i.batchId;
  if (i.seed!==undefined) item.seed=i.seed;
  if (b.entrance) item.entrance=point(i,b.entrance);
  report.placements.set(i.id,item);
  return item;
}

function installChildren(p,b,parent,original) {
  const ids=new Map(b.children.map(i=>[i.id,original?i.id:deriveId(parent.id,'child',i.id)]));
  const remap=(a,table)=>Object.fromEntries(Object.entries(a).map(([src,id])=>[src,own(table,id) || id]));
  for (const child of b.children) {
    const id=ids.get(child.id),parentId=ids.get(child.parentId) || parent.id;
    if (original) {
      const i=resolveInstance(p,id);
      requireInput(!i.parentId || i.parentId===parentId,i.name+' 已属于另一个街段，请先选取完整上级街段。');
      Object.assign(i,{parentId,slot:i.slot || child.id});
      continue;
    }
    requireInput(!p.instances.some(a=>a.id===id),'子实例编号与已有记录重复 · '+id);
    const nested={...structuredClone(child),id,parentId,slot:child.id,name:(parent.name+' · '+child.name).slice(0,96),
      ...compose(parent,child),linked:parent.linked && child.linked,
      mapping:remap(child.mapping,parent.mapping),floorMap:remap(child.floorMap,parent.floorMap),
      buildingMap:remap(child.buildingMap,parent.buildingMap),
      buildingIds:child.buildingIds.map(g=>own(parent.buildingMap,g) || g)};
    if (nested.targetFloorId) nested.targetFloorId=nested.floorMap[nested.sourceFloorId];
    delete nested.batchId;
    if (nested.joints) nested.joints=nested.joints.filter(pair=>pair.every(id=>own(parent.mapping,id)))
      .map(pair=>pair.map(id=>parent.mapping[id]));
    p.instances.push(nested);
  }
}

export function markOriginal(p,b,req,report) {
  const instanceId=req.instanceId || deriveId(b.id,'original');
  const old=p.instances.find(i=>i.id===instanceId);
  if (old) {
    requireInput(old.blueprintId===b.id,'原件已关联到了不同的蓝图。');
    return markPlacement(lookup(p,b.id,old.version),old,report);
  }
  const i=newInstance(p,b,{instanceId,anchor:b.origin,name:req.instanceName},true);
  const source=byId(b.objects);
  p.objects=p.objects.map(o=>{
    const lot=source.get(o.id)?.buildingId;
    return lot && !o.buildingId?{...o,buildingId:lot}:o;
  });
  p.instances.push(i);
  installChildren(p,b,i,true);
  markPlacement(b,i,report);
}

function moveExisting(p,i,where,report) {
  if (equal(transform(i),transform(where))) return;
  const delta=compose(where,inverse(i)), tree=descendants(p,i);
  const ids=new Set(tree.flatMap(child=>Object.values(child.mapping)));
  const lots=new Set(tree.flatMap(child=>child.buildingIds));
  requireInput(tree.every(child=>!child.joints?.some(pair=>!pair.every(id=>ids.has(id)))),
    '本栋与邻居共墙，移动时请选取共墙两侧的完整街段。');
  p.objects=p.objects.map(o=>{
    if (!ids.has(o.id) && (!lots.has(o.buildingId) || i.targetFloorId && viewOf(o)!==i.targetFloorId)) return o;
    requireInput(!o.locked,i.name+' 存在锁定物件，不能移动整栋。');
    report.changed++;
    return objectAt(o,delta);
  });
  for (const child of tree) {
    Object.assign(child,compose(delta,child));
    for (const r of child.replacements || []) {
      Object.assign(r.before,compose(delta,r.before));
      r.edits=r.edits.map(o=>objectAt(o,delta));
    }
  }
  Object.assign(i,transform(where));
}

export function place(p,req,report) {
  const b=lookup(p,req.blueprintId,req.version);
  const batchId=req.batchId ?? deriveId('lot',fingerprint(req).slice(0,12));
  requireInput(idOK(batchId),'放置批次需要小写英文字母开头的稳定编号。');
  const plan=layout(b,req,p.grid.meters,report), regions=[];
  if (!plan.length) report.notes.push('路径不足以放下一份完整蓝图。');
  for (const [n,where] of plan.entries()) {
    const instanceId=plan.length===1 && req.instanceId || deriveId(batchId,n+1);
    const existing=p.instances.find(i=>i.id===instanceId);
    if (req.path) {
      const poly=footprint(b).map(a=>point(where,a));
      if (regions.some(previous=>intersectionArea(previous,poly)>.0001)) {
        report.skipped.push(instanceId+' 转角空间不足，已留空。');continue;
      }
      regions.push(poly);
    }
    if (existing) {
      const replaced=existing.replacements?.some(r=>r.self && r.before.blueprintId===b.id);
      requireInput(existing.batchId===batchId && (existing.blueprintId===b.id || replaced),'批次或实例编号已被占用 · '+instanceId);
      if (replaced) {
        markPlacement(lookup(p,existing.blueprintId,existing.version),existing,report);
        report.notes.push(existing.name+' 已单独替换，保留当前布局。');
        continue;
      }
      requireInput(req.targetFloorId===existing.targetFloorId,'原批次楼层不能静默改变，请使用新的批次号。');
      moveExisting(p,existing,where,report);
      if (existing.version!==b.version) report.notes.push(existing.name+' 保留已采用的 v'+existing.version+'，请使用联动更新切换版本。');
      markPlacement(lookup(p,b.id,existing.version),existing,report);
      continue;
    }
    const i=newInstance(p,b,{...where,instanceId,linked:req.linked,name:(req.name || b.name)+' '+(n+1),
      targetFloorId:req.targetFloorId});
    if (req.targetFloorId && req.buildingId) {
      requireInput(i.buildingIds.length===1 && idOK(req.buildingId),'指定原楼栋时，标准层须只包含一栋建筑。');
      i.buildingIds=[req.buildingId];
      i.buildingMap[Object.keys(i.buildingMap)[0]]=req.buildingId;
    }
    i.batchId=batchId;
    if (req.seed!==undefined) {
      requireInput(Number.isSafeInteger(req.seed) || typeof req.seed==='string' && req.seed.length<=96,'请使用可复现的放置种子。');
      i.seed=req.seed;
    }
    const items=b.objects.map(o=>projected(o,i));
    requireInput(p.objects.length+items.length<=2000,i.name+' 放置后将超过 2,000 个对象，请缩小批量范围。');
    const existingIds=byId(p.objects);
    for (const o of items) requireInput(!existingIds.has(o.id),'对象编号与已有内容重复 · '+o.id);
    p.objects.push(...items);
    p.instances.push(i);
    installChildren(p,b,i,false);
    report.added.push({id:i.id,name:i.name,count:items.length});
    report.changed+=items.length;
    markPlacement(b,i,report);
  }
}

// Only explicit source records qualify. Similar labels, street numbers and
// coincident geometry never qualify independently as identity evidence.
export function discover(p,req) {
  const b=lookup(p,req.blueprintId,req.version), result=[];
  for (const i of p.instances) if (!i.linked && i.blueprintId===b.id) {
    result.push({id:i.id,name:i.name,version:i.version,batchId:i.batchId,request:{action:'link',instanceId:i.id}});
  }
  for (const link of p.links || []) {
    const mapping=Object.fromEntries(link.entries.map(e=>[e.source,e.base.id]));
    if (!b.objects.every(o=>own(mapping,o.id))) continue;
    const at=transform({turn:link.turn,anchor:link.center.map((v,k)=>v+link.delta[k])});
    const anchor=point(at,b.origin.map((v,k)=>v-link.center[k]));
    result.push({id:link.id,name:link.name,version:b.version,request:{action:'relink',instanceId:link.id,
      name:link.name,blueprintId:b.id,version:b.version,anchor,turn:link.turn,mapping,legacyId:link.id,
      ...(link.kind==='floor' && {targetFloorId:link.floorId})}});
  }
  return result;
}

export function relink(p,req,report) {
  requireInput(Number.isInteger(req.version) && req.mapping && req.anchor,'补关联须指定旧版、锚点和完整的对象对应关系。');
  const b=lookup(p,req.blueprintId,req.version),actual=byId(p.objects);
  const i=newInstance(p,b,{...req,instanceId:req.instanceId || deriveId('prior',fingerprint(req.mapping).slice(0,12))});
  i.mapping={};
  const used=new Set(p.instances.flatMap(inst=>Object.values(inst.mapping))), groups=new Map();
  for (const o of b.objects) {
    const id=own(req.mapping,o.id),copy=actual.get(id);
    requireInput(idOK(id) && copy?.kind===o.kind && !used.has(id),'请确认旧副本对象的实际来源 · '+o.id);
    used.add(id);
    i.mapping[o.id]=id;
    if (o.buildingId && copy.buildingId) {
      requireInput(!groups.has(o.buildingId) || groups.get(o.buildingId)===copy.buildingId,'对应项来自不同楼栋 · '+id);
      groups.set(o.buildingId,copy.buildingId);
    } else if (o.buildingId) (i.ungrouped ??= []).push(o.id);
    requireInput(levelOf(copy)===i.floorMap[levelOf(o)],'楼层对应不一致 · '+id);
  }
  for (const [group,id] of Object.entries(i.buildingMap)) if (!groups.has(group)) groups.set(group,id);
  i.buildingMap=Object.fromEntries(groups);
  i.buildingIds=unique([...groups.values()]);
  if (req.legacyId) {
    const link=p.links?.find(l=>l.id===req.legacyId);
    requireInput(link && link.entries.every(e=>own(i.mapping,e.source)===e.base.id),'原建筑关联与新对应关系不匹配。');
    p.links=p.links.filter(l=>l!==link);
  }
  p.instances.push(i);
  markPlacement(b,i,report);
}
