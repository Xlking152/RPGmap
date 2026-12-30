// Publish once from the editable master, then let the normal three-way
// blueprint merge keep local changes such as the stone stairs in house 14.
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import loft from '../素材库/百户夹楼.json' with { type:'json' };
import city from '../素材库/百户朱漆楼梯.json' with { type:'json' };
import { blueprintRequest, validateBlueprintProject } from '../src/map-editor/blueprint.js';
import { projected } from '../src/map-editor/blueprint-geometry.js';
import { compareVersion } from '../src/map-editor/design-diff.js';
import { projectArchiveParts } from '../src/map-editor/export.js';
import { inspectProject } from '../src/map-editor/inspection.js';
import { transformObjects } from '../src/map-editor/objects.js';
import { PROJECT_BYTES, translate } from '../src/map-editor/project.js';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { validateMapSource } from './validate-map-source.mjs';

const {mapId,blueprintId,sourceId,override}=loft;
const count=city.instances.length;
const isLoft=i=>i.blueprintId===blueprintId;
const {ownerId}=city.instances.find(row=>row.lot===override.lot);
const v2Bed=translate(loft.originalBed,loft.move);
const revision={fromVersion:loft.version,version:override.version,projectVersion:override.projectVersion,move:override.masterMove};

function linkedBeds(input,fromVersion) {
  const owners=input.instances?.filter(isLoft) || [];
  const beds=new Set(owners.map(i=>i.mapping[sourceId]));
  const linked=city.instances.every(row=>owners.some(i=>i.id===row.ownerId && i.mapping[loft.landing]===row.objectId));
  if(!linked || owners.length!==count || beds.size!==count || owners.some(i=>i.version!==fromVersion || !i.linked || i.pinned))
    throw Error('需要 18 户均关联原版夹楼蓝图且未固定版本。');
  return beds;
}

function localBed(input,edited) {
  if(input.id!==mapId || input.version!==(edited?override.localVersion:loft.projectVersion))
    throw Error('请核对百户夹楼的工程编号和版本。');
  const owner=input.instances.find(i=>i.id===ownerId);
  const source=input.blueprints.find(b=>b.id===blueprintId && b.version===loft.version);
  const expected=projected(v2Bed,owner);
  const bed=input.objects.find(o=>o.id===expected.id);
  if(!isDeepStrictEqual(source?.objects.find(o=>o.id===sourceId),v2Bed) ||
      owner.pins[sourceId] || !isDeepStrictEqual(bed,edited?translate(expected,override.localMove):expected))
    throw Error('第 14 户床位与本次调整不符，请先核对已有修改或固定项。');
  return bed;
}

export function editLoftBed(input) {
  linkedBeds(input,loft.version);
  const bed=localBed(input,false);
  const {objects}=transformObjects(input,new Set([bed.id]),'move',override.localMove);
  const edited={...input,version:override.localVersion,objects};
  validateBlueprintProject(edited);
  return structuredClone(edited);
}

export function updateCityLoft(input) {
  if(input.id!==mapId || compareVersion(input.version,loft.projectVersion)>=0)
    throw Error('请使用尚未升级的百户工程。');
  return publishBeds(input,loft);
}

export function updateLoftBeds(local) {
  return publishBeds(local,revision);
}

function publishBeds(input,plan) {
  const {fromVersion,version,projectVersion,move}=plan;
  const beds=linkedBeds(input,fromVersion);
  const keep=fromVersion===loft.version && localBed(input,true);
  const source={blueprintId,version:fromVersion};
  const {project:draft,blueprint}=blueprintRequest(input,{action:'checkout',...source});
  const bed=blueprint.objects.find(o=>o.id===sourceId);
  if(!isDeepStrictEqual(bed,keep?v2Bed:loft.originalBed))
    throw Error('二楼床位与原版母版不一致，请先核对手改。');
  const checkout={...draft,...transformObjects(draft,new Set([sourceId]),'move',move)};
  const update={action:'update',blueprintId,version};
  const request={action:'batch',requests:[{action:'publish',...source,checkout},update]};
  let conflict;
  if(keep) {
    // Resolve just the actual three-way position conflict. The default skips
    // this entire house, which would leave it on the previous master.
    const review=blueprintRequest(input,request);
    const {conflicts}=review.report;
    conflict=conflicts[0];
    if(!review.preview.ok || conflicts.length!==1 || conflict.id!==keep.id || conflict.field!=='points' ||
        conflict.instanceId!==ownerId)
      throw Error('预览与第 14 户单项床位冲突不符，请先核对其他手改。');
    update.resolutions={[conflict.key]:'local'};
    beds.delete(keep.id);
  }
  const {preview,report}=blueprintRequest(input,request);
  if(!preview.ok || report.conflicts.length || report.skipped.length || report.summary.eligible!==count || report.changed!==beds.size)
    throw Error('未能安全更新全部 18 户床位。'+(report.conflicts[0]?.message || report.skipped[0] || report.notes[0] || ''));
  const result=blueprintRequest(input,{...request,confirm:preview.token});
  result.project.version=projectVersion;

  // Check the complete result, including the old master and unrelated overrides.
  // Only the editor's confirmed merge above supplies the outgoing project.
  const next={...blueprint,version,objects:blueprint.objects.map(o=>o===bed?translate(o,move):o)};
  const expected={...input,version:projectVersion,blueprints:[...input.blueprints,next],
    instances:input.instances.map(i=>{
      if(!isLoft(i))return i;
      if(i.id!==conflict?.instanceId)return {...i,version};
      return {...i,version,pins:{...i.pins,[sourceId]:['points','holes','islands','floorId']}};
    }),
    objects:input.objects.map(o=>beds.has(o.id)?translate(o,move):o)};
  if(!isDeepStrictEqual(result.project,expected))
    throw Error('检测到 18 张床位以外的变动，已取消导出。');
  return conflict?{...result,conflict}:result;
}

async function exportCityLoft(file,out,withOverride) {
  if(!file?.trim() || !out?.trim())throw Error('请指定 --project 工程文件和 --out 新目录。');
  const dir=resolve(out);
  if(existsSync(dir))throw Error('输出目录已存在，请用 --out 指定新目录。');
  if((await stat(file)).size>PROJECT_BYTES)throw Error('工程不能超过 32 MiB。');
  const input=JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
  const local=withOverride && editLoftBed(input);
  const {project,report,conflict}=local?updateLoftBeds(local):updateCityLoft(input);
  const {fromVersion,version,projectVersion,move}=local?revision:loft;
  const check=await inspectProject(project);
  const issue=check.issues.find(i=>i.blocking);
  if(issue)throw Error(issue.message);
  const parts=await projectArchiveParts(project);
  const validation=validateMapSource({...parts,options:{minPartySlots:6}});
  if(!validation.ok)throw Error(JSON.stringify(validation.errors.slice(0,4)));
  const archive=buildMapArchive(parts);
  const {fingerprint}=inspectMapArchive(archive);
  const {bundle}=blueprintRequest(project,{action:'export',blueprintId,version});
  const summary={mapId,projectVersion,fingerprint,blueprintId,fromVersion,version,sourceId,move,
    ...(conflict && {localVersion:local.version,localMove:override.localMove,conflict:conflict.key,resolution:'local'}),
    changed:report.changed,summary:report.summary,
    retained:report.changes.map(({id,fields})=>({id,fields}))};
  await mkdir(dirname(dir),{recursive:true});
  await mkdir(dir);
  const write=(name,bytes)=>writeFile(join(dir,name),bytes,{flag:'wx'});
  if(local)await write('city100-loft-local.rpgmap-project.json',JSON.stringify(local));
  await write('city100-loft.rpgmap-project.json',JSON.stringify(project));
  await write('city100-loft.rpgmap',archive);
  await write(blueprintId+'-v'+version+'.rpgmap-blueprint.json',JSON.stringify(bundle));
  await write('report.json',JSON.stringify(summary,null,2)+'\n');
  return summary;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const str={type:'string'};
  const {values}=parseArgs({options:{project:str,out:str,override:{type:'boolean'}}});
  console.log(JSON.stringify(await exportCityLoft(values.project,values.out,values.override),null,2));
}
