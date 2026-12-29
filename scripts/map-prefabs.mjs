// Local, data-only authoring. No HTTP server, credentials or world access.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { newProject, validateProject } from '../src/map-editor/project.js';
import { prefabs, preparePrefab, prefabPatch } from '../src/map-editor/prefabs.js';
import { assembleProject } from '../src/map-editor/export.js';
import { inspectProject } from '../src/map-editor/inspection.js';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { validateMapSource } from './validate-map-source.mjs';

export async function catalogue({theme,group,query=''}={}) {
  const rows=await editorMaterials(), byId=new Map(rows.map(r=>[r.id,r]));
  return prefabs(rows).filter(p=>(!theme || !p.theme || p.theme===theme) && (!group || p.group===group)
      && (p.name+p.id+p.info+p.group).toLowerCase().includes(query.toLowerCase().trim()))
    .map(p=>{
      const art=Object.entries(p.preview ? {preview:p.preview,...p.files} : p.files).map(([state,id])=>{
        const {width,height,layer,material,seamlessTile}=byId.get(id);
        return {state,id,width,height,layer,material,seamlessTile};
      });
      return {...p,art};
    });
}

export async function buildPrefabProject({placements,surface,...header}) {
  if (!Array.isArray(placements) || placements.length>2000) throw Error('请提供至多 2000 项 placements。');
  if (!header.id || Object.keys(header).some(k=>!['id','name','version','grid','theme','floors'].includes(k)))
    throw Error('请指定 editor- 开头的工程编号并检查工程字段。');
  let p=validateProject({...newProject(),...header});
  const rows=await editorMaterials(), kits=new Map(prefabs(rows).map(k=>[k.id,k])), ready=new Map();
  const store={material:async e=>({...await editorMaterials(e.id),label:e.purpose.slice(0,96)})};
  if (surface) {
    const entry=rows.find(e=>e.id===surface && e.layer==='L2' && e.seamlessTile);
    if (!entry) throw Error('请使用可平铺的 L2 地表编号。');
    p={...p,finishes:{surface:entry.imageId},images:[await store.material(entry)]};
  }
  for (const [index,{preset,...placement}] of placements.entries()) {
    const o={id:'piece-'+(index+1),...placement};
    if (['texture','ruin','underlay','alternate','leaf','kind','terrain'].some(k=>k in o))
      throw Error('物件类型和图片由预制编号确定。');
    if (preset==='spawn') { p.objects.push({...o,kind:'spawn'}); continue; }
    const kit=kits.get(preset);
    if (!kit) throw Error('未收录的预制编号 '+preset);
    if (!ready.has(preset)) ready.set(preset,await preparePrefab(rows,store,kit));
    const data=ready.get(preset);
    if (o.effect && kit.item.effect) o.effect={...kit.item.effect,...o.effect};
    p={...p,...prefabPatch(p,data,[o])};
  }
  return validateProject(p);
}

export async function exportPrefabPlan(plan,out) {
  const p=await buildPrefabProject(plan);
  const check=await inspectProject(p);
  if (check.issues.some(i=>i.blocking)) throw Error(JSON.stringify(check.issues));
  const source=await assembleProject(p);
  const {ok,errors}=validateMapSource(source);
  if (!ok) throw Error(JSON.stringify(errors));
  const bytes=await buildMapArchive(source), {fingerprint}=inspectMapArchive(bytes);
  await mkdir(out,{recursive:true});
  const base=join(out,p.id);
  await writeFile(base+'.rpgmap-project.json',JSON.stringify(p),{flag:'wx'});
  await writeFile(base+'.rpgmap',bytes,{flag:'wx'});
  return {id:p.id,name:p.name,fingerprint,...check.counts,issues:check.issues};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const str={type:'string'}, bool={type:'boolean'};
  const {values:args}=parseArgs({options:{list:bool,json:bool,theme:str,group:str,query:str,input:str,out:str}});
  if (args.input) {
    if (!args.out) throw Error('请用 --out 指定新工程的输出目录。');
    console.log(JSON.stringify(await exportPrefabPlan(JSON.parse(await readFile(args.input,'utf8')),args.out),null,2));
  } else {
    const rows=await catalogue(args);
    console.log(args.json ? JSON.stringify(rows,null,2) :
      rows.map(r=>[r.id,r.name,r.group,r.theme || '通用',r.stamp?.join(' × ') || r.item.kind,r.info].join('\t')).join('\n'));
  }
}
