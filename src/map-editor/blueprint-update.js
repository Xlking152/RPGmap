// Compare three concrete values in the instance's own frame. Maps keep one
// master per version. A deleted local object keeps its source-to-ID mapping.
import { isDeepStrictEqual as equal } from 'node:util';
import { validateProject } from './project.js';
import { levelOf } from './storeys.js';
import { byId, own, projected, requireInput, unique } from './blueprint-geometry.js';
import { localMember, lookup } from './blueprint-library.js';
import { bindSources, descendants, markPlacement, placeFloors, resolveInstance } from './blueprint-instances.js';
import { flightObstruction, seams } from './blueprint-check.js';
import { inspectDesign } from './design-check.js';

const fields=(a,b)=>unique([...Object.keys(a),...Object.keys(b)]).filter(k=>!equal(a[k],b[k]));
const host=o=>o?.wallId || o?.fixtureId;
const copy=(dst,src,k)=>{if (Object.hasOwn(src,k)) dst[k]=src[k];else delete dst[k];};
const hasPin=(i,source,k)=>own(i.pins,source)?.includes(k);
// Sliding and lifting doors use guides and debris instead of a hinged leaf. Switching
// between them, as with stair landings, is one indivisible appearance change.
const linkedArt={
  stair:{title:'上下层贴图',fields:['texture','alternate']},
  door:{title:'成套外观',fields:['texture','alternate','leaf','ruin','lift','slide']},
};
const geometry={
  stair:['start','end','floorId'],
  ground:['points','holes','islands','floorId'],
  wall:['start','end','floorId'],
  door:['offset','wallId','floorId'],
  window:['offset','wallId','floorId'],
  light:['at','floorId','fixtureId'],
};
function related(o,key) {
  const art=linkedArt[o.kind]?.fields;
  if (art?.includes(key)) return art;
  return geometry[o.kind]?.includes(key)?geometry[o.kind]:[key];
}

function pinFields(i,source,keys,value) {
  const set=new Set(own(i.pins,source) || []);
  for (const k of keys) {
    if (value) set.add(k); else set.delete(k);
  }
  if (set.size) i.pins[source]=[...set];else delete i.pins[source];
}

function describe(i,source,before,local,changed) {
  const o=local || before;
  return {instanceId:i.id,id:o.id,name:i.name,source,fields:changed,before,local,
    floorId:levelOf(o),label:o.label || o.id,pinned:own(i.pins,source) || []};
}

function localDifferences(p,i,b) {
  const current=byId(p.objects), results=[], known=new Set(Object.values(i.mapping));
  const inherited=new Set(b.objects.map(o=>i.mapping[o.id]));
  const local=localMember(i,b);
  for (const source of b.objects) {
    const expected=projected(source,i), actual=current.get(expected.id);
    const different=actual?fields(expected,actual):['删除'];
    const all=unique([...different,...(own(i.pins,source.id) || [])]);
    if (all.length) results.push(describe(i,source.id,expected,actual,all));
  }
  for (const o of p.objects) if (!inherited.has(o.id) && (known.has(o.id) || local(o)))
    results.push(describe(i,o.id,undefined,o,['新增']));
  return results;
}

function conflict(r,report,i,id,field,message,before,local,next) {
  const key=i.id+':'+id+':'+field;
  const resolution=r.resolutions?.[key] ?? r.resolution ?? 'skip';
  requireInput(['skip','master','local'].includes(resolution),'请选择保留本栋、采用新版或跳过本栋。');
  if (resolution==='skip') report.conflicts.push({key,instanceId:i.id,id,field,message:i.name+' · '+message,before,local,next});
  return resolution;
}

function mergeFields(i,source,prev,local,next,resolve,pinnedArt) {
  if (local.locked) return local;
  const result={...local}, done=new Set();
  for (const field of fields(prev,next)) {
    if (done.has(field)) continue;
    const group=related(prev,field);
    group.forEach(k=>done.add(k));
    const art=linkedArt[prev.kind];
    const grouped=group===art?.fields;
    if (grouped && pinnedArt) continue;
    if (group.some(k=>hasPin(i,source,k))) continue;
    if (group.every(k=>equal(local[k],next[k]))) continue;
    if (group.some(k=>!equal(local[k],prev[k]))) {
      const title=grouped?art.title:{start:'起点',end:'终点',width:'净宽',offset:'沿墙位置',points:'轮廓',at:'位置',label:'名称',
        texture:'贴图',floorId:'楼层',material:'材质',color:'灯光颜色',open:'开关状态',effect:'区域效果'}[field];
      const decision=resolve(local.id,field,(local.label || local.id)+' 的'+(title || '同一属性')+'在本栋与蓝图中均已修改。',prev,local,next);
      if (decision==='local') pinFields(i,source,group,true);
      if (decision!=='master') continue;
    }
    for (const k of group) copy(result,next,k);
  }
  return result;
}

// A parent revision can adopt a newer standard house. Reuse any child IDs
// already applied directly so that doing both updates never adds a second
// lamp or leaves the child pointing at its former baseline.
function alignChildren(draft,i,old,b) {
  if (!b.children.length) return;
  const previous=byId(old.children),next=byId(b.children);
  draft.instances=draft.instances.map(child=>{
    if (child.parentId!==i.id || child.pinned || !child.linked) return child;
    const slot=next.get(child.slot),prior=previous.get(child.slot);
    if (!slot || !prior || slot.blueprintId!==child.blueprintId || slot.version===prior.version
      || child.version>slot.version) return child;
    const result=structuredClone(child);
    for (const [source,alias] of Object.entries(slot.mapping)) {
      const id=own(result.mapping,source) || own(i.mapping,alias);
      requireInput(id,'街段中找不到子物件对应关系 · '+source);
      i.mapping[alias]=id;
      result.mapping[source]=id;
    }
    for (const [src,group] of Object.entries(slot.buildingMap)) {
      result.buildingMap[src]=own(i.buildingMap,group) || result.buildingMap[src];
    }
    for (const [src,floor] of Object.entries(slot.floorMap)) {
      result.floorMap[src]=own(i.floorMap,floor) || result.floorMap[src];
    }
    if (result.targetFloorId) result.targetFloorId=result.floorMap[result.sourceFloorId];
    result.buildingIds=unique(Object.values(result.buildingMap));
    result.version=slot.version;
    return result;
  });
}

function mergeInstance(p,placed,b,r,report) {
  const old=lookup(p,placed.blueprintId,placed.version);
  const i=structuredClone(placed), draft={...p,instances:p.instances.map(inst=>inst===placed?i:inst)};
  const previous=byId(old.objects), target=byId(b.objects), actual=byId(p.objects);
  const edited=new Map(actual), affected=new Set(), deleted=new Set(i.deleted || []);
  const resolve=(...args)=>conflict(r,report,i,...args);
  const start=report.conflicts.length;
  const record=(id,obj)=>{
    if (equal(actual.get(id),obj)) affected.delete(id);
    else affected.add(id);
    if (obj) edited.set(id,obj);else edited.delete(id);
  };
  const ancestors=parents(p,placed), children=descendants(p,placed).slice(1);
  // A street and a house can name the same object differently. Honour either
  // side's pin, including old projects that only fixed one of the images.
  const fixedArt=new Set();
  for (const owner of [...ancestors,...children]) for (const [source,pins] of Object.entries(owner.pins)) {
    const key=own(owner.mapping,source), art=linkedArt[actual.get(key)?.kind]?.fields;
    if (art && pins.some(k=>art.includes(k))) fixedArt.add(key);
  }
  const frozen=children.filter(child=>!child.linked || child.pinned);
  const fixed=new Set(frozen.flatMap(child=>Object.values(child.mapping)));
  const joined=new Set(i.joints?.flat());
  const protectedLots=new Set((i.replacements || []).filter(a=>!a.self && a.mode==='full').map(a=>a.lot));
  for (const child of frozen) if (!child.targetFloorId) for (const lot of child.buildingIds) protectedLots.add(lot);
  const partial=new Map([...ancestors,placed].flatMap(parent=>parent.replacements || [])
    .filter(a=>a.mode==='interior').map(a=>[a.lot,new Set(a.kept)]));
  placeFloors(draft,b,i);
  bindSources(i,b);
  alignChildren(draft,i,old,b);
  for (const id of unique([...previous.keys(),...target.keys()])) {
    const before=previous.has(id)?projected(previous.get(id),placed):undefined;
    const next=target.has(id)?projected(target.get(id),i):undefined;
    const key=i.mapping[id], current=actual.get(key);
    const pinnedArt=fixedArt.has(key);
    const lot=(before || next).buildingId;
    if (fixed.has(key) || protectedLots.has(lot) || partial.has(lot) && !partial.get(lot).has(key)) continue;
    if (joined.has(key) && (!before || !next || ['start','end','floorId','thickness','height'].some(k=>!equal(before[k],next[k]))))
      throw new Error('共墙 '+key+' 的结构变更需要两侧一起处理，原接缝保持不动。');
    if (!before) {
      if (deleted.has(id)) continue;
      if (current && !equal(current,next)) {
        const mode=resolve(key,'新增','新增对象编号与本地内容重叠。',undefined,current,next);
        if (mode!=='master' || current.locked) continue;
      }
      record(key,next);
    } else if (!current) {
      deleted.add(id);
    } else if (!next) {
      const attachment=p.objects.some(o=>host(o)===key && !Object.values(i.mapping).includes(o.id));
      if (!equal(before,current) || own(i.pins,id) || pinnedArt || attachment) {
        const mode=resolve(key,'删除','新版删除了含手改或外部绑定的对象。',before,current,undefined);
        if (mode!=='master' || current.locked) continue;
      }
      record(key,undefined);
    } else record(key,mergeFields(i,id,before,current,next,resolve,pinnedArt));
  }
  const sources=new Map(Object.entries(i.mapping).map(([local,id])=>[id,local]));
  for (const o of edited.values()) {
    const binding=host(o);
    if (!binding || edited.has(binding)) continue;
    const src=sources.get(binding);
    const before=previous.has(src)?projected(previous.get(src),placed):undefined;
    const future=target.has(src)?projected(target.get(src),i):undefined;
    const mode=resolve(o.id,o.wallId?'wallId':'fixtureId','门窗或灯光的宿主 '+binding+' 已删除。',before,actual.get(binding),future);
    if (mode==='master' && future) {record(binding,future);deleted.delete(src);}
    else if (mode==='local' && !actual.has(o.id)) {record(o.id,undefined);deleted.add(sources.get(o.id));}
    else if (mode==='local' && actual.has(binding)) record(binding,actual.get(binding));
  }
  if (start!==report.conflicts.length) return;
  if (deleted.size) i.deleted=[...deleted];else delete i.deleted;
  i.version=b.version;
  draft.objects=[...edited.values()];
  validateProject(draft);
  if (affected.size) {
    const obstruction=flightObstruction(p,draft,affected);
    requireInput(!obstruction,obstruction);
    const issueKey=s=>[s.kind,s.id,s.otherId].join('/');
    const introduced=seams(draft).filter(s=>s.blocking && (affected.has(s.id) || affected.has(s.otherId)));
    if (introduced.length) {
      const existed=new Set(seams(p).filter(s=>s.blocking).map(issueKey));
      const problem=introduced.find(s=>!existed.has(issueKey(s)));
      requireInput(!problem,problem?.message);
    }
    const problems=inspectDesign(draft).issues.filter(s=>s.blocking);
    if (problems.length) {
      const oldProblems=inspectDesign(p).issues;
      const issue=problems.find(s=>!oldProblems.some(v=>s.id===v.id && s.message===v.message));
      requireInput(!issue,issue?.message);
    }
  }
  // Two independent edits that converge no longer count as an override.
  // A hand-edited object kept after upstream removal is a local addition.
  const localChanges=localDifferences(draft,i,b);
  p.objects=draft.objects;
  p.instances=draft.instances;
  if (draft.floors) p.floors=draft.floors;
  report.changes.push(...localChanges);
  for (const id of affected) {
    const src=sources.get(id),before=previous.has(src)?projected(previous.get(src),placed):undefined;
    const next=target.has(src)?projected(target.get(src),i):undefined;
    report.updates.push({instanceId:i.id,id,source:src,before,local:actual.get(id),next,after:edited.get(id)});
  }
  report.changed+=affected.size;
  report.summary.eligible++;
  if (localChanges.length) report.summary.modified++;
  markPlacement(b,i,report);
}

function parents(p,i) {
  const path=[];
  while (i.parentId) {
    i=resolveInstance(p,i.parentId);
    path.push(i);
  }
  return path;
}

export function update(p,r,report) {
  const bp=lookup(p,r.blueprintId,r.version);
  const chosen=r.instanceIds && new Set(r.instanceIds);
  const targets=p.instances.filter(i=>i.blueprintId===bp.id && i.linked && (!chosen || chosen.has(i.id)));
  for (const i of targets) {
    if (i.pinned || parents(p,i).some(parent=>parent.pinned)) {
      report.summary.pinned++;report.skipped.push(i.name+' 已固定版本。');continue;
    }
    if (i.version===bp.version) continue;
    const first=report.conflicts.length;
    try {
      mergeInstance(p,i,bp,r,report);
    } catch (e) {
      conflict({resolution:'skip'},report,i,i.id,'结构',e.message);
    }
    if (report.conflicts.length>first) {
      report.summary.conflicts++;
      report.skipped.push(i.name+' 保留 v'+i.version+'，请处理冲突后重试。');
      markPlacement(lookup(p,i.blueprintId,i.version),i,report);
    }
  }
  if (!targets.length) report.notes.push('当前范围没有跟随此蓝图的实例。');
}

export function inspectInstances(p,r,report) {
  const selected=r.instanceId?[resolveInstance(p,r.instanceId)]:p.instances;
  for (const i of selected) {
    const b=lookup(p,i.blueprintId,i.version), edits=localDifferences(p,i,b);
    report.changes.push(...edits);
    if (edits.length) report.summary.modified++;
    if (i.pinned) report.summary.pinned++;
    if (i.linked && !i.pinned && i.version!==lookup(p,i.blueprintId).version) report.summary.eligible++;
    markPlacement(b,i,report);
  }
}

export function control(p,r,report) {
  const i=resolveInstance(p,r.instanceId),b=lookup(p,i.blueprintId,i.version);
  if (['link','unlink'].includes(r.action)) {
    const group=descendants(p,i),linked=r.action==='link';
    if (!linked && i.linked) i.linksPaused=group.filter(child=>child.linked).map(child=>child.id);
    for (const child of group) if (!linked || !i.linksPaused || i.linksPaused.includes(child.id)) child.linked=linked;
    if (linked) delete i.linksPaused;
    markPlacement(b,i,report);
    return;
  }
  if (r.action==='pin' && !r.objectId) {
    requireInput(typeof r.pinned==='boolean','请选择固定或恢复跟随。');
    i.pinned=r.pinned;
  } else {
    const id=r.objectId, source=Object.keys(i.mapping).find(k=>i.mapping[k]===id);
    const current=p.objects.find(o=>o.id===id);
    requireInput(!current?.locked,'请先解锁物件再调整关联。');
    const original=b.objects.find(o=>o.id===source);
    if (!original) {
      requireInput(r.action==='reset' && current && (source || localMember(i,b)(current)),'该物件不属于此蓝图。');
      requireInput(!p.objects.some(o=>host(o)===id),'请先单独处理此物件上的灯光或门窗。');
      p.objects=p.objects.filter(o=>o.id!==id);
    } else {
      const baseline=projected(original,i);
      const art=linkedArt[baseline.kind]?.fields, pinnedArt=art?.some(k=>hasPin(i,source,k));
      const keys=r.field && r.field!=='删除'?related(baseline,r.field):
        unique([...Object.keys(baseline),...Object.keys(current || {}),...(pinnedArt?art:[])]);
      requireInput(!r.field || r.field==='删除' || Object.hasOwn(baseline,r.field) ||
        Object.hasOwn(current || {},r.field) || hasPin(i,source,r.field) || keys===art && pinnedArt,'找不到该属性。');
      if (r.action==='pin') {
        requireInput(typeof r.pinned==='boolean','请选择固定或恢复跟随。');
        pinFields(i,source,keys,r.pinned);
      } else {
        const next={...current};
        for (const k of keys) copy(next,baseline,k);
        if (!current) {
          p.objects.push(baseline);
          if (i.deleted) i.deleted=i.deleted.filter(src=>src!==source);
        } else p.objects=p.objects.map(o=>o.id===id?next:o);
        pinFields(i,source,keys,false);
      }
    }
  }
  report.changed++;
  markPlacement(b,i,report);
}
