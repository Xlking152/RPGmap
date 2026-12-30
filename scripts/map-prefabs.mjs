// Local, data-only authoring. No HTTP server, credentials or world access.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import inn from '../素材库/楼梯外观.json' with {type:'json'};
import city from '../素材库/百户朱漆楼梯.json' with {type:'json'};
import loft from '../素材库/百户夹楼.json' with {type:'json'};
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { newProject, validateProject } from '../src/map-editor/project.js';
import { prefabs, preparePrefab, prefabPatch } from '../src/map-editor/prefabs.js';
import { assembleProject } from '../src/map-editor/export.js';
import { inspectProject } from '../src/map-editor/inspection.js';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { validateMapSource } from './validate-map-source.mjs';
import { atlasAsset, atlasLocation, describeLights, doorBindings, doorRecipe, lightBindings, lightRecipe,
  mapAtlas, recipeSlots } from './map-atlas.mjs';

const stairs=new Map([inn,city].map(sheet=>[sheet.recipeId,sheet]));

function matchesBinding(id,query) {
  const stair=stairs.get(id);
  if (!stair && id!==loft.assetId) return false;
  const seq=/^#?(\d+)$/.exec(query), cell=query.replace(/\s+/g,' ').toUpperCase();
  if (id===loft.assetId) return query===loft.sourceId || loft.atlas.page+' '+loft.atlas.cell===cell ||
    !!seq && loft.atlas.seq===Number(seq[1]);
  if (seq) return Object.values(stair.assets).some(a=>a.seq===Number(seq[1]));
  const lot=/^第\s*(\d+)\s*户$/.exec(query);
  return stair.name.includes(query) || stair.mapId===query || stair.portal?.id===query
    || stair.blueprint?.id===query || stair.instances?.some(i=>i.objectId===query || i.portalId===query
      || i.ownerId===query || i.buildingId===query || (lot && i.lot===Number(lot[1])))
    || Object.values(stair.slots).some(s=>s.objectId===query || s.action.includes(query))
    || Object.entries(stair.assets).some(([id,a])=>id===query || a.label.includes(query) || a.page+' '+a.cell===cell);
}

function stairAppearance(stair,files,byId) {
  if (!stair) return;
  const {mapId,name,revision,portal,assets,slots,states,art}=stair;
  // Preserve the single-portal response. The street lists each landing with its own portal.
  const info=structuredClone(portal ? {mapId,name,revision,portalId:portal.id,assets,slots,states,art} : stair);
  for (const [key,{assetId,sourceId}] of Object.entries(slots)) {
    const row=byId.get(assetId), asset=info.assets[assetId];
    if (files[key]!==assetId || !assets[sourceId] || !row?.imageId ||
        row.width!==asset?.pixels[0] || row.height!==asset.pixels[1])
      throw Error('楼梯外观与编辑器素材不一致 · '+assetId);
    asset.imageId=row.imageId;
  }
  return info;
}

export async function catalogue({theme,group,query='',atlas=false,map}={}) {
  const rows=await editorMaterials(), byId=new Map(rows.map(r=>[r.id,r]));
  const term=query.toLowerCase().trim();
  const requested=atlasAsset(query),light=lightRecipe(requested||query),door=doorRecipe(requested||query);
  const scope=map===undefined ? null : (await mapAtlas({map,query:light||door?query:undefined})).assets;
  // A shared ruin texture alone is not evidence that a map uses its parent.
  const available=scope && new Set(scope.flatMap(a=>a.recipes.filter(r=>r.slot!=='ruin' ||
    a.doorBindings?.some(d=>d.recipeId===r.id)).map(r=>r.id)));
  // Only declared source-to-slot substitutions may bridge a legacy image.
  const binding=requested && Object.values(inn.slots).find(s=>s.sourceId===requested);
  const matches=p=>{
    if (available && !available.has(p.id)) return false;
    if (light) return p.files.texture===light;
    if (door) return p.id===door;
    if (atlas) return !query || (requested && (binding?p.id===inn.recipeId:
      p.preview===requested || Object.values(p.files).includes(requested)));
    return (p.name+p.id+p.info+p.group).toLowerCase().includes(term) || matchesBinding(p.id,term);
  };
  return prefabs(rows).filter(p=>(!theme || !p.theme || p.theme===theme) && (!group || p.group===group)
      && matches(p))
    .map(p=>{
      const appearance=stairAppearance(stairs.get(p.id),p.files,byId);
      const doors=doorBindings(p.id);
      const positions=scope
        ? scope.find(a=>a.lightBindings?.[0]?.assetId===p.files.texture)?.lightBindings||[]
        : lightBindings(p.files.texture,light&&!requested?query:undefined);
      const art=Object.entries(recipeSlots(p)).map(([state,id])=>{
        const {width,height,layer,material,seamlessTile}=byId.get(id);
        return {state,id,width,height,layer,material,seamlessTile,
          ...(id===p.unlit && {linkedLightOnly:true}),
          ...((atlas || positions.length || doors.length || id===loft.assetId) && {atlas:atlasLocation(id)})};
      });
      return {...p,art,...(appearance && {appearance}),...(positions.length&&{lightBindings:positions}),
        ...(doors.length&&{doorBindings:doors})};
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
    if (['texture','ruin','underlay','alternate','leaf','lift','slide','kind','terrain'].some(k=>k in o))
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
  const {values:args}=parseArgs({options:{list:bool,json:bool,atlas:bool,map:str,theme:str,group:str,query:str,input:str,out:str}});
  if (args.input) {
    if (!args.out) throw Error('请用 --out 指定新工程的输出目录。');
    console.log(JSON.stringify(await exportPrefabPlan(JSON.parse(await readFile(args.input,'utf8')),args.out),null,2));
  } else {
    const rows=await catalogue(args);
    console.log(args.json ? JSON.stringify(rows,null,2) : rows.map(r=>{
      const source=r.lightBindings?.[0]?.source;
      const note=r.doorBindings ? r.info+'　'+r.doorBindings[0].objectId+' · 原门仅更新外观' :
        source==='attached-feature' ? '新放置默认值 · '+r.info+'　'+describeLights(r.lightBindings) :
        source==='candle-glow' ? '新放置默认值 · '+r.info+'　酒馆灯位保留各自原有照明范围' : r.info;
      return [r.id,r.name,r.group,r.theme || '通用',r.stamp?.join(' × ') || r.item.kind,note].join('\t');
    }).join('\n'));
  }
}
