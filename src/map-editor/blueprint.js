// Host only. Scene exports ask for provenance; object geometry and all
// battle state continue to live in the regular map and scene contracts.
import { byId, fingerprint, requireInput, deriveId } from './blueprint-geometry.js';
import { PROJECT_BYTES } from './project.js';
import { checkout, exportBlueprint, importBlueprint, listBlueprints, lookup,
  prepareBlueprint, publish, validateBlueprintProject } from './blueprint-library.js';
import { discover, markOriginal, place, relink } from './blueprint-instances.js';
import { sample } from './blueprint-sample.js';
import { restore, replace } from './blueprint-replace.js';
import { capacity, repairSeam, seams } from './blueprint-check.js';
import { control, inspectInstances, update } from './blueprint-update.js';
export { validateBlueprintProject } from './blueprint-library.js';

export function blueprintOwners(p) {
  const index=byId(p.instances || []), direct=new Map(), lots=new Map();
  const depth=i=>{
    let n=0;
    while (i?.parentId && n<12) {i=index.get(i.parentId);n++;}
    return n;
  };
  for (const i of [...index.values()].sort((a,b)=>depth(a)-depth(b))) {
    const {id,name,blueprintId,version,mirror,turn,angle}=i;
    const owner={id,name,blueprintId,version,mirror,turn,angle};
    for (const uid of Object.values(i.mapping)) direct.set(uid,owner);
    for (const group of i.buildingIds) lots.set(group,owner);
  }
  const result=new Map();
  for (const o of p.objects) {
    const owner=direct.get(o.id) || lots.get(o.buildingId);
    if (owner) result.set(o.id,owner);
  }
  return result;
}

function operation(p,r,report) {
  switch (r.action) {
    case 'sample': {
      const id=r.blueprintId || deriveId('blueprint',fingerprint(r).slice(0,12));
      let b=p.blueprints.find(b=>b.id===id && b.version===1);
      if (b) {
        requireInput(b.sampleKey===fingerprint(r),'此蓝图编号已有内容，请编辑原蓝图并发布新版。');
      } else {
        b=prepareBlueprint(p,sample(p,{...r,blueprintId:id},report));
        b.sampleKey=fingerprint(r);
        p.blueprints.push(b);
      }
      if (r.linkOriginal) markOriginal(p,b,r,report);
      return b;
    }
    case 'place':return place(p,r,report);
    case 'replace':return replace(p,r,report);
    case 'restore':return restore(p,r,report);
    case 'relink':return relink(p,r,report);
    case 'publish':return publish(p,r);
    case 'import':return importBlueprint(p,r.bundle);
    case 'seam':return repairSeam(p,r,report);
    case 'update':return update(p,r,report);
    case 'inspect':return inspectInstances(p,r,report);
    case 'pin':case 'reset':case 'unlink':case 'link':return control(p,r,report);
    default:throw new Error('暂不支持该蓝图操作。');
  }
}

// Nothing is written here. Preview and confirm run the same deterministic
// transaction against the supplied draft. The editor commits its result as
// one history entry, so undo also restores removed objects and link versions.
export function blueprintRequest(input,request) {
  validateBlueprintProject(input);
  const {confirm,...req}=request;
  const token=fingerprint([input,req]);
  requireInput(confirm===undefined || confirm===token,'预览已过期，工程、蓝图版本或参数有变化，请重新预览后确认。');
  const p=structuredClone(input);
  p.blueprints ??= [];p.instances ??= [];
  const report={notes:[],changes:[],updates:[],conflicts:[],skipped:[],added:[],changed:0,
    summary:{eligible:0,modified:0,conflicts:0,pinned:0},placements:new Map()};
  const result={};
  if (req.action==='list') {
    result.blueprints=listBlueprints(p,req);
    result.instances=p.instances;
  } else if (req.action==='export' || req.action==='checkout') {
    const b=lookup(p,req.blueprintId,req.version);
    return req.action==='export'?{project:input,blueprint:b,bundle:exportBlueprint(p,b)}:{project:checkout(p,b),blueprint:b};
  } else if (req.action==='discover') result.candidates=discover(p,req);
  else {
    const requests=req.action==='batch'?req.requests:[req];
    requireInput(Array.isArray(requests) && requests.length>0 && requests.length<=128,'请提交 1 至 128 个蓝图操作。');
    for (const step of requests) {
      requireInput(step && !step.confirm,'批量操作只能整批确认。');
      const b=operation(p,structuredClone(step),report);
      if (b) result.blueprint=b;
    }
  }
  validateBlueprintProject(p);
  requireInput(Buffer.byteLength(JSON.stringify(p))<=PROJECT_BYTES,'蓝图工程超过 32 MiB，请减少图片或未使用的蓝图版本。');
  const capacityReport=report.capacity=capacity(p), joins=seams(p);
  const past=joins.some(s=>s.blocking)?new Set(seams(input).map(key)):new Set();
  function key(s) {return JSON.stringify([s.kind,s.id,s.otherId,s.at]);}
  const blockers=joins.filter(s=>s.blocking && !past.has(key(s)));
  if (capacityReport.lights>capacityReport.limits.lights) {
    blockers.push({message:'全图需要 '+capacityReport.lights+' 盏灯，超过 '+capacityReport.limits.lights+' 盏上限。'});
  }
  report.notes.push(...blockers.map(b=>b.message));
  if (confirm!==undefined && blockers.length) throw new Error(blockers[0].message);
  const preview={token,ok:!blockers.length,confirmed:confirm!==undefined,
    placements:[...report.placements.values()],seams:joins};
  delete report.placements;
  return {...result,project:p,report,preview};
}
