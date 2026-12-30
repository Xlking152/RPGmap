// Local-only editor operations. A plan is JSON data, never a module or a
// command. Write exclusively into an empty destination, including on undo.
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { blueprintStudioRequest } from '../deployment/local-server/blueprint-studio.mjs';
import { PROJECT_BYTES, outline, sizeOf, translate, validateProject } from '../src/map-editor/project.js';
import { levelOf, STREET } from '../src/map-editor/storeys.js';
import { projectMapSource } from '../src/map-editor/export.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { checkEditorArchive, buildStandardMapFromSource, EDITOR_PROJECT_FILE, editorProjectReference } from './build-standard-map.mjs';
import { validateMapSource } from './validate-map-source.mjs';
import { streetSample } from './map-blueprints-sample.mjs';

const call=(project,request)=>blueprintStudioRequest({project,request});
const text=value=>JSON.stringify(value,null,2)+'\n';
const xml=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
async function read(file) {
  if((await stat(file)).size>PROJECT_BYTES) throw Error('文件超过 32 MiB。');
  return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
}

async function output(dir) {
  if(!dir) throw Error('请指定 --out 新目录。');
  await mkdir(dir,{recursive:true});
  if((await readdir(dir)).length) throw Error('输出目录已有文件，请换一个空目录。');
  return (name,bytes)=>writeFile(join(dir,name),bytes,{flag:'wx'});
}

export function previewDrawing(project,preview={},lots=[]) {
  const [width,height]=sizeOf(project.grid);
  const nodes=['<svg xmlns="http://www.w3.org/2000/svg" width="1800" viewBox="-1 -1 '+(width+2)+' '+(height+2)+'">',
    '<title>'+xml(project.name)+' · 一层铺排</title>','<rect width="100%" height="100%" x="-1" y="-1" fill="#eee8da"/>'];
  const byId=new Map(project.objects.map(o=>[o.id,o]));
  const paint={slab:'#cfb391',paving:'#adb4b2',wall:'#41474b',pond:'#77afbc',door:'#af5932',
    window:'#89cbd4',bridge:'#ad8253',stair:'#a56e46',light:'#ed9d21',spawn:'#228454'};
  const order=o=>o.kind==='ground' && o.terrain!=='bridge'?0:o.kind==='light'||o.wallId?2:1;
  for(const o of project.objects.filter(o=>levelOf(o)===STREET && o.terrain!=='roof').sort((a,b)=>order(a)-order(b))) {
    const label=xml(o.label || o.id);
    nodes.push('<g fill="'+(paint[o.terrain || o.kind] || '#c49c7a')+'"><title>'+label+'</title>',
      o.at?'<circle cx="'+o.at[0]+'" cy="'+o.at[1]+'" r=".33"/>':
      '<polygon points="'+outline(o,byId.get(o.wallId),project.grid).join(' ')+'"/>','</g>');
  }
  for(const {points,entrance,name,id} of preview.placements || []) {
    if(points) nodes.push('<polygon fill="none" stroke="#18665c" stroke-width=".08" stroke-dasharray=".24 .18" points="'+points.join(' ')+'"><title>'+xml(name || id)+'</title></polygon>');
    if(entrance) nodes.push('<circle fill="#18665c" cx="'+entrance[0]+'" cy="'+entrance[1]+'" r=".29"/>');
  }
  for(const s of preview.seams || []) if(s.at) nodes.push('<circle fill="none" stroke="#b52b33" stroke-width=".15" cx="'+s.at[0]+'" cy="'+s.at[1]+'" r=".48"><title>'+xml(s.message)+'</title></circle>');
  for(const lot of lots) {
    const slab=project.objects.find(o=>o.buildingId===lot.id && o.terrain==='slab' && levelOf(o)===STREET);
    if(!slab) continue;
    const x=slab.points.map(p=>p[0]),y=slab.points.map(p=>p[1]);
    const size=Math.min(1.3,(Math.max(...x)-Math.min(...x))/8);
    const label=lot.number+' · '+lot.name;
    nodes.push('<text x="'+((Math.min(...x)+Math.max(...x))/2)+'" y="'+(Math.min(...y)+size*1.5)+'" font-size="'+size+
      '" text-anchor="middle" paint-order="stroke" stroke="#fff5e1" stroke-width=".22" fill="#1e3331">'+xml(label)+'</text>');
  }
  return nodes.join('\n')+'\n</svg>\n';
}

function layout(project,request,preview,lots) {
  const operations=request.requests || [request];
  return {
    name:project.name,grid:project.grid,seed:request.seed,lots,
    library:(project.blueprints || []).map(({id,name,version,tags,width,height,meters,entrance,dependencies,connectors})=>
      ({id,name,version,tags,width,height,meters,entrance,dependencies,connectors})),
    instances:(project.instances || []).map(({id,name,parentId,batchId,blueprintId,version,anchor,turn,angle,mirror,scale,linked,pinned,buildingIds})=>
      ({id,name,parentId,batchId,blueprintId,version,anchor,turn,angle,mirror,scale,linked,pinned,buildingIds})),
    replacements:operations.filter(r=>r.action==='replace'||r.action==='restore'),
    seams:preview.seams,placements:preview.placements,
  };
}

async function saveProject(p,out,write,info) {
  const document=JSON.stringify(p);
  await write(EDITOR_PROJECT_FILE,document);
  try {
    await write('map-source.json',text({...projectMapSource(p),editorProject:editorProjectReference(document)}));
    const source=await buildStandardMapFromSource(out);
    const {ok,warnings,errors}=validateMapSource(source);
    info.validation={ok,warnings,errors};
    if(!ok) throw Error('装配结果未通过源校验。');
    const bytes=buildMapArchive(source);
    info.fingerprint=(await checkEditorArchive(bytes,source.metadata.composition)).fingerprint;
    await write(p.id+'-'+p.version+'.rpgmap',bytes);
    return {fingerprint:info.fingerprint};
  } catch(error) {
    info.ok=false;
    info.exportError=error.message;
    return {ok:false,exportError:info.exportError};
  }
}

export async function runBlueprintPlan({project,request,out,previewOnly=false,confirm}) {
  if(request?.confirm!==undefined) throw Error('清单不能附带确认令牌。请重新预览。');
  const result=await call(project,request);
  const {preview,report,check}=result;
  if(!preview || ['list','discover','inspect'].includes(request.action)) {
    const {project:candidate,...summary}=result;
    if(out) {
      const write=await output(out);
      if(request.action==='checkout') await write('checkout.rpgmap-project.json',JSON.stringify(candidate));
      else await write(result.bundle?'blueprint.json':'result.json',text(result.bundle || summary));
    }
    return summary;
  }
  if(confirm && confirm!==preview.token) throw Error('预览已过期，请重新核对清单或工程。');
  const write=await output(out);
  const candidate=result.project || project;
  await write('start.rpgmap-project.json',JSON.stringify(project));
  await write('plan.json',text(request));
  await write('preview.svg',previewDrawing(candidate,preview,report.lots));
  await write('layout.json',text(layout(candidate,request,preview,report.lots)));
  const info={ok:preview.ok,token:preview.token,report,check};
  const summary={ok:preview.ok,token:preview.token,counts:check.counts,issues:check.issues,
    conflicts:report.conflicts,seams:preview.seams};
  if(!previewOnly && preview.ok) {
    const applied=await call(project,{...request,confirm:preview.token});
    Object.assign(summary,await saveProject(applied.project,out,write,info));
  }
  await write('report.json',text(info));
  return summary;
}

// Keep a second, independently playable edition of the same street. Publish
// each house type once so its instances, including the two shops, keep IDs.
async function sampleRevision(base) {
  const project=await read(join(base,EDITOR_PROJECT_FILE));
  const out=join(base,'revision'),write=await output(out);
  const blueprints=[];
  for(const {id,name,version} of project.blueprints) {
    const {bundle}=await call(project,{action:'export',blueprintId:id,version});
    const file=id+'.blueprint.json';
    await write(file,text(bundle));
    blueprints.push({id,name,version,file});
  }
  const types=['bp-house','bp-inn','bp-shop'];
  const requests=types.flatMap(blueprintId=>{
    const b=project.blueprints.find(o=>o.id===blueprintId);
    const objects=b.objects.map(o=>o.kind==='stair'?translate(o,[-1,0]):o);
    return [{action:'publish',blueprintId,version:b.version,objects},{action:'update',blueprintId}];
  });
  const request={action:'batch',requests};
  const {preview,report}=await call(project,request);
  if(!preview.ok || report.summary.eligible!==20 || report.conflicts.length)
    throw Error('青石街楼梯修订未覆盖全部 20 户，请检查楼栋和通路。');
  const {project:next}=await call(project,{...request,confirm:preview.token});
  next.version='1.1.0';
  // Deliberately keep one unrelated local change outside a stairs-only update.
  next.objects=next.objects.map(o=>o.id==='table'?translate(o,[1,0]):o);
  const {check}=await call(next,{action:'inspect'});
  const {counts,issues}=check;
  if(issues.length || counts.checked!==20) throw Error(issues[0]?.message || '青石街修订后存在未连通的楼梯。');
  const info={ok:true,version:next.version,from:project.version,blueprints,
    changes:{stairs:{blueprintIds:types,offset:[-1,0],count:counts.checked},table:{id:'table',offset:[1,0]}},
    check:{counts,issues},seams:preview.seams};
  await saveProject(next,out,write,info);
  await write('report.json',text(info));
  return info;
}

export async function undoPlan(dir,project,out) {
  const previous=validateProject(await read(join(dir,'start.rpgmap-project.json')));
  const committed=await read(join(dir,EDITOR_PROJECT_FILE));
  if(JSON.stringify(project)!==JSON.stringify(committed) || project.id!==previous.id)
    throw Error('工程已被修改，无法整批撤回。请先对比差异。');
  const write=await output(out);
  await write(EDITOR_PROJECT_FILE,JSON.stringify(previous));
  return {ok:true,id:previous.id,objects:previous.objects.length};
}

async function main() {
  const str={type:'string'},flag={type:'boolean'};
  const {values:a}=parseArgs({options:{
    project:str,plan:str,list:flag,query:str,filters:str,sample:flag,revision:flag,plain:flag,preview:flag,confirm:str,undo:str,out:str,
  }});
  if(a.revision && (!a.sample || a.preview)) throw Error('--revision 仅用于 --sample 生成完整样例，预览请先去掉 --revision。');
  if(!a.sample && !a.project) throw Error('请指定 --project 工程文件，或使用 --sample 创建青石街。');
  if(a.sample && (a.project || a.plan || a.undo || a.list)) throw Error('青石街样例使用独立工程与清单。');
  const sample=a.sample?await streetSample({art:!a.plain}):null;
  const project=sample?.project || await read(a.project);
  if(a.undo) return undoPlan(a.undo,project,a.out);
  const request=sample?.request || (a.list ? {action:'list',query:a.query,filters:a.filters && JSON.parse(a.filters)}
    : a.plan ? await read(a.plan) : {action:'inspect'});
  const result=await runBlueprintPlan({project,request,out:a.out,previewOnly:a.preview,confirm:a.confirm});
  if(sample) {
    for(const [name,replace] of [['homes',false],['shops',true]]) {
      const requests=request.requests.filter(r=>(r.action==='replace')===replace);
      await writeFile(join(a.out,'plan-'+name+'.json'),text({action:'batch',requests}),{flag:'wx'});
    }
    if(a.revision && result.ok) {
      result.revision=await sampleRevision(a.out);
      if(!result.revision.ok) result.ok=false;
    }
  }
  return result;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const result=await main();
    console.log(text(result));
    if(result.ok===false) process.exitCode=1;
  } catch(error) { console.error(error.message); process.exitCode=1; }
}
