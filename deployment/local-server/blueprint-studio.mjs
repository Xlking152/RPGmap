// The offline authoring CLI and the authenticated editor use this same
// stateless boundary. No world, campaign, filesystem or network operations.
import { PROJECT_BYTES, validateProject } from '../../src/map-editor/project.js';
import { inspectProject } from '../../src/map-editor/inspection.js';
import { blueprintRequest } from '../../src/map-editor/blueprint.js';
import { buildingAddresses } from '../../src/map-editor/building-addresses.js';

const informational = new Set(['list','checkout','discover','export']);
const critical=i=>i.blocking || /梯口|梯宽不足|双向|缺少安全落点/.test(i.message);
const signature=i=>[i.id,i.floorId,i.message].join('|');

// Number each physical lot once even when both a block and its children own
// it. Keep the stable id as the edit target if a house changes its use.
function lotLabels(p) {
  const addresses=buildingAddresses(p);
  const lots=new Map(),blueprints=new Map(p.blueprints?.map(b=>[b.id+'@'+b.version,b.name]));
  for(const i of p.instances || []) for(const id of i.buildingIds) {
    const prior=lots.get(id);
    if(prior && prior.direct) continue;
    const number=addresses.get(id);
    const name=blueprints.get(i.blueprintId+'@'+i.version) || i.name;
    lots.set(id,{id,number,name,instanceId:i.id,blueprintId:i.blueprintId,version:i.version,
      direct:i.buildingIds.length===1,label:'第 '+number+' 户'});
  }
  return [...lots.values()].sort((a,b)=>a.number-b.number);
}

function context(project,issue) {
  const object=project.objects.find(o=>o.id===issue.id);
  const matches=(project.instances||[]).filter(i=>Object.values(i.mapping).includes(issue.id)
    || object?.buildingId && i.buildingIds.includes(object.buildingId));
  if(!matches.length) return issue;
  const instance=matches.find(i=>i.parentId) || matches[0];
  return {...issue,instanceId:instance.id,blueprintId:instance.blueprintId,version:instance.version,
    buildingId:object?.buildingId,path:matches.map(i=>i.name || i.id)};
}

// Geometry checks catch occupied endpoints. A complete walk can additionally
// reveal a wall halfway up a flight or a sealed landing. Re-plan once from the
// untouched input only when each new issue names a uniquely changed object.
// Mixed operations, shared structures and failures in the second pass remain
// blocking. The original token is checked by blueprintRequest before this.
async function deferBlockedInstances(project,request,result,added,before,diameter) {
  const steps=request.action==='batch'?request.requests:[request];
  if(!result.preview.ok || !steps.every(s=>s.action==='update')) return;
  const held=new Map();
  for(const issue of added) {
    const changed=result.report.updates.filter(u=>u.id===issue.id);
    if(!issue.id || changed.length!==1) return;
    const update=changed[0];
    const owner=project.instances.find(i=>i.id===update.instanceId);
    if(!owner || owner.joints?.length) return;
    if(!held.has(owner.id)) held.set(owner.id,{owner,update,issue});
  }
  const requests=steps.map(s=>{
    const scope=s.instanceIds || project.instances.filter(i=>i.linked && i.blueprintId===s.blueprintId).map(i=>i.id);
    const {confirm,...step}=s;
    return {...step,instanceIds:scope.filter(id=>!held.has(id))};
  });
  const next=blueprintRequest(project,{action:'batch',requests});
  if(!next.preview.ok) return;
  const check=await inspectProject(next.project,diameter);
  if(check.issues.some(i=>critical(i) && !before.has(signature(i)))) return;
  next.check={...check,issues:check.issues.map(i=>context(next.project,i))};
  next.report.lots=lotLabels(next.project);
  next.preview.token=result.preview.token;
  next.preview.confirmed=result.preview.confirmed;
  const prior=blueprintRequest(project,{action:'inspect'}).preview.placements;
  next.preview.placements.push(...prior.filter(i=>held.has(i.id)));
  for(const {owner,update,issue} of held.values()) {
    next.report.conflicts.push({...update,key:owner.id+':'+issue.id+':walk',field:'结构',
      message:issue.name+' · '+issue.message});
    next.report.skipped.push(owner.name+' 保留 v'+owner.version+'，请处理通行问题后重试。');
    next.report.summary.conflicts++;
  }
  return next;
}

export async function blueprintStudioRequest({project,request}) {
  validateProject(project);
  if(!request || typeof request.action!=='string') throw Error('请指定蓝图操作。');
  // Reuse exact image references from this same request. Large illustrated
  // blueprints otherwise transmit the original byte strings twice on publish.
  if(request.action==='publish' && Array.isArray(request.checkout?.images)) {
    const known=new Map((project.images || []).map(a=>[a.id,a]));
    request={...request,checkout:{...request.checkout,images:request.checkout.images.map(a=>
      Object.keys(a).length===1 && known.has(a.id)?known.get(a.id):a)}};
  }
  const diameter=request.diameter ?? 1;
  if(![1,1.5,5,10,20].includes(diameter)) throw Error('不支持的棋子体型。');
  const result=blueprintRequest(project,request);
  if(informational.has(request.action)) return result;

  const candidate=result.project || project;
  validateProject(candidate);
  if(result.report) result.report.lots=lotLabels(candidate);
  if(Buffer.byteLength(JSON.stringify(candidate))>PROJECT_BYTES) throw Error('蓝图工程超过 32 MiB，请分批或减少图片。');
  const check=await inspectProject(candidate,diameter);
  const issues=check.issues.map(i=>context(candidate,i));
  result.check={...check,issues};
  // Keep the editor usable on incomplete floors. Only newly introduced
  // obstacles can block a placement; pre-existing issues stay in the report.
  if(result.preview && issues.some(critical)) {
    const before=new Set((await inspectProject(project,diameter)).issues.map(signature));
    const added=issues.filter(i=>critical(i) && !before.has(signature(i)));
    if(added.length) {
      const partial=await deferBlockedInstances(project,request,result,added,before,diameter);
      if(partial) return partial;
      result.preview.ok=false;
      result.check.blocked=added;
      if(request.confirm) throw Error(added[0].name+' · '+added[0].message);
    }
  }
  return result;
}
