import { isDeepStrictEqual as equal } from 'node:util';
import { fieldRules } from '../scene/field-config.js';
import { validateProject, alongWall, round } from './project.js';
import { projectResources } from './image-source.js';
import { oppositeFlight } from './architecture.js';
import { bindNewObjects } from './blueprint-sample.js';
import { levelOf, storeys, viewOf } from './storeys.js';
import { byId, compose, fingerprint, idOK, inverse, limits, objectAt, own, pair, requireInput, transform, unique } from './blueprint-geometry.js';

export function lookup(p,id,version) {
  const list=(p.blueprints || []).filter(b=>b.id===id && (!Number.isInteger(version) || b.version===version));
  requireInput(list.length && (version===undefined || Number.isInteger(version)),'找不到蓝图 '+id+' 的版本 '+(version ?? '最新')+'。');
  return list.reduce((a,b)=>b.version>a.version?b:a);
}

function facing(b) {
  if (!b.entrance) return;
  const [x,y]=b.entrance,[left,top,right,bottom]=b.bounds;
  const gaps=[y-top,right-x,bottom-y,x-left].map(Math.abs);
  return ['north','east','south','west'][gaps.indexOf(Math.min(...gaps))];
}

export function listBlueprints(p,{query='',filters={}}) {
  return (p.blueprints || []).filter(b=>{
    if (![b.id,b.name,...b.tags].join(' ').toLowerCase().includes(String(query).toLowerCase())) return false;
    const f=filters;
    return (!f.tags || f.tags.every(tag=>b.tags.includes(tag))) && (!f.version || b.version===f.version)
      && (!f.theme || b.theme===f.theme) && (!f.purpose || b.tags.includes(f.purpose))
      && (!f.facing || facing(b)===f.facing)
      && (!f.maxWidth || b.width<=f.maxWidth) && (!f.maxHeight || b.height<=f.maxHeight)
      && (!f.floors || b.floors.length===f.floors) && (!f.dependency || b.dependencies.includes(f.dependency))
      && (!f.connector || b.connectors.some(c=>c.kind===f.connector))
      && (!f.roadWidth || b.connectors.some(c=>c.kind==='road' && c.width>=f.roadWidth));
  });
}

const imageKeys=['texture','underlay','ruin','alternate','leaf'];
const imageRefs=b=>unique([...Object.values(b.finishes || {}),...(b.backgrounds || []).map(l=>l.assetId),
  ...b.objects.flatMap(o=>imageKeys.map(k=>o[k]).filter(Boolean))]).sort();

// Field configuration is an open object in older editor drafts. Never copy a
// combat timer, GM decision, damage roll, actor or spell binding into a kit.
function authoredEffect(config) {
  const rules=fieldRules(config,config.kind);
  const clean=Object.fromEntries(Object.entries(config).filter(([k])=>Object.hasOwn(rules,k) || k==='thickness'));
  if (config.light) {
    const keys=['preset','bright','dim','color','height','lit','point'];
    clean.light=Object.fromEntries(Object.entries(config.light).filter(([k])=>keys.includes(k)));
  }
  return clean;
}

function checkoutOffset(b) {
  // Fit the largest legal source as well as tiny pieces at the map edge.
  const {bounds:[x,y],width,height,meters}=b;
  return transform({anchor:[round(Math.min(1,(256*meters-width)/2)-x),round(Math.min(1,(256*meters-height)/2)-y)]});
}

export function checkout(p,b) {
  const shift=checkoutOffset(b);
  const cells=m=>Math.min(256,Math.max(4,Math.ceil((m+2)/b.meters)));
  return validateProject({
    format:'rpgmap-project',schemaVersion:1,id:'editor-'+fingerprint([b.id,b.version]).slice(0,24),
    name:b.name.slice(0,64),version:'1.0.0',grid:{cols:cells(b.width),rows:cells(b.height),meters:b.meters},
    objects:b.objects.map(o=>objectAt(o,shift)),floors:b.floors,finishes:b.finishes || {},
    images:(p.images || []).filter(a=>b.dependencies.includes(a.id)),...(b.theme && {theme:b.theme}),
    // objectAt already translated the slice's offset relative to its image.
    backgrounds:b.backgrounds || [],
  });
}

export function prepareBlueprint(p,b) {
  b.objects=b.objects.map(o=>o.effect?{...o,effect:authoredEffect(o.effect)}:o);
  const old=b.backgrounds || [];
  b.backgrounds=unique(b.objects.map(o=>o.backdrop).filter(Boolean)).map(id=>{
    const layer=old.find(l=>l.id===id) || p.backgrounds?.find(l=>l.id===id);
    requireInput(layer,b.name+' 缺少原图切片的底图 · '+id);
    return layer;
  });
  b.dependencies=imageRefs(b);
  return b;
}

export function validateBlueprintProject(p) {
  validateProject(p);
  const images=new Set((p.images || []).map(a=>a.id));
  const checkMapping=i=>{
    const bp=lookup(p,i.blueprintId,i.version);
    requireInput(bp.objects.every(o=>own(i.mapping,o.id)),i.name+' 的来源对象对应表不完整。');
    requireInput(bp.objects.every(o=>!o.buildingId || i.buildingIds.includes(own(i.buildingMap,o.buildingId))),
      i.name+' 的楼栋对应表不完整。');
    requireInput(bp.floors.every(f=>own(i.floorMap,f.id)),i.name+' 的楼层对应表不完整。');
  };
  for (const b of p.blueprints || []) {
    try {
      requireInput(b.objects.every(o=>o.kind!=='spawn') && equal(imageRefs(b),b.dependencies)
        && b.dependencies.every(id=>images.has(id)),'蓝图不能包含出生点，且必须列出全部素材依赖。');
      requireInput(b.objects.every(o=>!o.effect || equal(o.effect,authoredEffect(o.effect))),'区域含非制图属性，请重新取样。');
      requireInput(!b.region || Array.isArray(b.region) && b.region.length>=3 && b.region.length<=512 && b.region.every(pair),
        '取样边界无效。');
      const ext=limits(b.objects,b.region);
      requireInput(equal(ext.bounds,b.bounds) && ext.width===b.width && ext.height===b.height,'实际轮廓与标记尺寸不符。');
      requireInput(!b.entrance || pair(b.entrance),'入口位置无效。');
      requireInput(b.connectors.every(c=>(c.width===undefined || Number.isFinite(c.width) && c.width>0)
        && (c.elevation===undefined || Number.isFinite(c.elevation))
        && (!c.floorId || b.floors.some(f=>f.id===c.floorId))),'接点宽度、标高或楼层无效。');
      const children=byId(b.children);
      for (const child of b.children) {
        checkMapping(child);
        const visited=new Set();
        for (let row=child;row?.parentId;row=children.get(row.parentId)) {
          requireInput(!visited.has(row.id) && children.has(row.parentId),'子实例上级丢失或循环 · '+row.id);
          visited.add(row.id);
        }
      }
      checkout(p,b);
    } catch (e) {throw new Error(b.name+' · '+b.id+' v'+b.version+' · '+e.message);}
  }
  for (const i of p.instances || []) checkMapping(i);
  return p;
}

export function exportBlueprint(p,b) {
  const blueprints=[], seen=new Set();
  function visit(master) {
    if (seen.has(master)) return;
    seen.add(master);
    for (const i of master.children) visit(lookup(p,i.blueprintId,i.version));
    blueprints.push(master);
  }
  visit(b);
  const images=new Set(blueprints.flatMap(a=>a.dependencies));
  return {format:'rpgmap-blueprint',schemaVersion:1,blueprintId:b.id,version:b.version,
    blueprints,images:(p.images || []).filter(a=>images.has(a.id))};
}

function mergeImages(p,images) {
  if (!images?.length) return;
  projectResources({images});
  const present=byId(p.images || []);
  for (const img of images) {
    const old=present.get(img.id);
    requireInput(!old || old.data===img.data,'素材编号相同但内容不同 · '+img.id);
    if (!old) { (p.images ??= []).push(img);present.set(img.id,img); }
  }
}

export function importBlueprint(p,bundle) {
  requireInput(bundle?.format==='rpgmap-blueprint' && bundle.schemaVersion===1 && Array.isArray(bundle.blueprints)
    && bundle.blueprints.length<=512 && Array.isArray(bundle.images) && bundle.images.length<=64
    && idOK(bundle.blueprintId) && Number.isSafeInteger(bundle.version),'请选择有效的离线蓝图包。');
  // Validate in isolation. A broken package must not silently borrow its
  // missing image or template from the author's current project.
  const offline={...p,blueprints:bundle.blueprints,images:bundle.images,objects:[],instances:[],
    links:[],backgrounds:[],finishes:{}};
  validateBlueprintProject(offline);
  const root=lookup(offline,bundle.blueprintId,bundle.version);
  const closure=exportBlueprint(offline,root);
  requireInput(closure.images.length===bundle.images.length && closure.blueprints.length===bundle.blueprints.length,
    '离线蓝图包含未使用的模板或图片，请重新导出。');
  mergeImages(p,bundle.images);
  for (const b of bundle.blueprints) {
    const old=p.blueprints.find(v=>v.id===b.id && v.version===b.version);
    requireInput(!old || equal(old,b),'同一蓝图版本已有不同内容 · '+b.id+' v'+b.version);
    if (!old) p.blueprints.push(b);
  }
  validateBlueprintProject(p);
  return lookup(p,bundle.blueprintId,bundle.version);
}

const reverse=record=>Object.fromEntries(Object.entries(record).map(([k,v])=>[v,k]));
// Publishing a street after its homes were updated must carry the adopted
// home versions, including new source IDs. Never copy world-space IDs over
// an existing local reference or publish a household's undo journal.
function localChildren(p,i,b) {
  const reverseObjects=reverse(i.mapping), reverseGroups=reverse(i.buildingMap), reverseFloors=reverse(i.floorMap);
  const table=(child,dst)=>Object.fromEntries(Object.entries(child).map(([k,v])=>[k,own(dst,v) || v]));
  const slots=new Map(p.instances.filter(child=>child.parentId===i.id).map(child=>[child.slot,child]));
  return b.children.map(template=>{
    const child=slots.get(template.id);
    if (!child || child.blueprintId!==template.blueprintId) return template;
    const current={...template,...compose(inverse(i),child),version:child.version,
      mapping:table(child.mapping,reverseObjects),buildingMap:table(child.buildingMap,reverseGroups),
      buildingIds:child.buildingIds.map(id=>own(reverseGroups,id) || id),floorMap:table(child.floorMap,reverseFloors)};
    // Optional local edits belong to the house inside this street. They are
    // not propagated back into the house catalogue entry.
    current.pins=child.pins;
    if (child.deleted) current.deleted=child.deleted;else delete current.deleted;
    return current;
  });
}

// The roof shares the top slab's support floor but lives in a separate
// editing view. It is not an addition to the repeated standard storey.
export function localMember(i,b) {
  const floors=new Set(b.objects.map(o=>i.floorMap[levelOf(o)]));
  return o=>i.buildingIds.includes(o.buildingId) &&
    (i.targetFloorId?viewOf(o)===i.targetFloorId:floors.has(levelOf(o)));
}

export function localObjects(p,i,b) {
  const unplace={...inverse(i),mapping:reverse(i.mapping),floorMap:reverse(i.floorMap),buildingMap:reverse(i.buildingMap)};
  const orig=byId(b.objects);
  const local=localMember(i,b);
  return p.objects.filter(o=>own(unplace.mapping,o.id) || local(o)).map(item=>{
    const o=objectAt(item,unplace);
    for (const key of ['id','wallId','fixtureId','floorId','buildingId']) if (o[key]) {
      const table=key==='buildingId'?unplace.buildingMap:key==='floorId'?unplace.floorMap:unplace.mapping;
      o[key]=own(table,o[key]) || o[key];
    }
    if (o.tileAngle===0 && orig.get(o.id)?.tileAngle===undefined) delete o.tileAngle;
    if (!o.buildingId && i.ungrouped?.includes(o.id) && orig.get(o.id)?.buildingId)
      o.buildingId=orig.get(o.id).buildingId;
    if (i.targetFloorId) {
      if (orig.get(o.id)?.floorId || !orig.has(o.id)) o.floorId=i.sourceFloorId;
      else delete o.floorId;
    }
    delete o.locked;
    return i.returnFlipped && o.kind==='stair' && o.rise==='return'?oppositeFlight(o):o;
  });
}

export function publish(p,req) {
  const prev=lookup(p,req.blueprintId);
  requireInput(req.version===undefined || req.version===prev.version,'蓝图已有更新版本，请重新编辑最新蓝图。');
  let objects=req.objects,floors=prev.floors,children=prev.children;
  if (req.checkout) {
    const draft=validateProject(req.checkout);
    requireInput(draft.id===checkout(p,prev).id,'编辑草稿的来源或蓝图版本已改变。');
    mergeImages(p,draft.images);
    objects=draft.objects.map(o=>objectAt(o,inverse(checkoutOffset(prev))));
    floors=storeys(draft);
  } else if (req.instanceId) {
    const i=p.instances.find(v=>v.id===req.instanceId);
    requireInput(i?.blueprintId===prev.id && i.version===prev.version,'请先确认来源实例使用最新版本。');
    objects=localObjects(p,i,prev);
    children=localChildren(p,i,prev);
  }
  requireInput(Array.isArray(objects) && objects.length,'蓝图版本需要保留至少一个可编辑对象。');
  objects=bindNewObjects(prev.objects,objects);
  const bp={...prev,objects,floors,children,...limits(objects,prev.region),name:req.name ?? prev.name,tags:req.tags ?? prev.tags,
    connectors:req.connectors ?? prev.connectors};
  if (req.entrance) bp.entrance=req.entrance;
  else if (prev.entrance) {
    // A front door that moves with a wall remains the preferred entrance.
    const first=byId(prev.objects),next=byId(objects);
    const door=prev.objects.find(o=>o.kind==='door' && equal(alongWall(first.get(o.wallId),o.offset),prev.entrance));
    const moved=next.get(door?.id);
    if (moved && next.has(moved.wallId)) bp.entrance=alongWall(next.get(moved.wallId),moved.offset);
  }
  prepareBlueprint(p,bp);
  if (equal(prev,bp)) return prev;
  bp.version++;
  p.blueprints.push(bp);
  return bp;
}
