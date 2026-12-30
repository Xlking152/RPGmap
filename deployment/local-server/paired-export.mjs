import {basename,join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {assembleStandardMap} from '../../src/map-package/standard-assembly.js';
import {prepareMapPackage} from '../../src/map-package/contract.js';
import {rehearse} from '../../src/map-editor/rehearsal.js';
import {party} from '../../src/map-editor/inspection.js';
import {levels} from '../../src/map-editor/storeys.js';
import {validateProject} from '../../src/map-editor/project.js';
import {inspectMapArchive,buildMapArchive} from '../../src/packages/map-archive.js';
import {projectFromScene,applyScene} from './paired-scene.mjs';
import {matchesSceneSource} from './scene-inheritance.mjs';

const directory=fileURLToPath(new URL('.',import.meta.url));
let recipes;
async function loadInputs(id){
  if(basename(directory)==='local-server'){
    // Development only. The packaged host never resolves paths from a project.
    const mod=new URL('../../scripts/map-import.mjs',import.meta.url);
    const {sceneRecipes,developmentArchive}=await import(/* @vite-ignore */ mod.href);
    const {maps,index}=await sceneRecipes();
    const entry=maps.find(m=>m.spec.id===id);
    if(entry)return {...entry,index,original:await developmentArchive(entry.spec)};
  }else{
    recipes??=JSON.parse(await readFile(join(directory,'scene-recipes.json'),'utf8'));
    const entry=recipes.maps.find(m=>m.spec.id===id);
    if(entry)return {...entry,index:recipes.index,original:inspectMapArchive(await readFile(
      join(directory,'../bundled-maps',(entry.bundle??entry.spec).filename)))};
  }
  throw Error('未找到匹配的内置场景，请核对工程编号。');
}

async function compile(input,load,preview=false){
  validateProject(input);
  const {spec,bundle,source,index,original}=await load(input.id.slice('editor-'.length));
  // New bundles retain every parent asset. The recipe identity and editor
  // digest stay on the parent, while the file on disk must match the release.
  if(original.fingerprint!==(bundle??spec).fingerprint ||
     (bundle && (original.manifest.id!==spec.id || original.manifest.appearanceSource!==spec.fingerprint)))throw Error('内置地图与制作版本不一致。');
  const base=projectFromScene(spec,source,index,original);
  const edit=applyScene(base,input,{preview});
  // The recipe supplies geometry. Only the validated archive and checked
  // embedded images supply bytes, including the pre-baked ruin surface.
  const get=name=>edit.files.get(name)||original.files.get(name);
  const files={
    readBaked:get,exists:name=>!!get(name),
    load(name,assets){
      const path='assets/'+basename(name);
      const bytes=get(path);
      if(!bytes)return null;
      assets.set(path,bytes);
      return path;
    }
  };
  const built=await assembleStandardMap(edit.source,{files,assetIndex:index,archivedSurface:true});
  return {built,base,edit,spec};
}

export async function pairedExport(input,load=loadInputs){
  const {built,spec,edit}=await compile(input,load);
  const metadata={author:'RPGmap',...(edit.source.appearanceSource&&{appearanceSource:edit.source.appearanceSource})};
  const archive=buildMapArchive({...built,metadata});
  const check=inspectMapArchive(archive);
  if(input.version===spec.version&&check.fingerprint!==spec.fingerprint)
    throw Error('无改动工程的装配结果与正式包不一致。');
  return {archive,original:check.fingerprint===spec.fingerprint,inherited:matchesSceneSource(check)};
}


// Only translate IDs at the editor boundary. All movement, light and
// interaction decisions are made on the original runtime geometry.
export async function pairedStudio({project,request},load=loadInputs){
  const diameter=request.diameter??1;
  if(![1,5,10,20].includes(diameter))throw Error('不支持的棋子体型。');
  const {built,base}=await compile(project,load,true);
  const map=prepareMapPackage({...built.data,svg:built.svg});
  const rows=base.report.objects.filter(o=>o.id);
  const ids=new Map(rows.map(o=>[o.editorId,o.id]));
  const reverse=new Map(rows.map(o=>[o.id,o.editorId]));
  const floors=new Map(base.report.floors);
  const sourceFloors=new Map([...floors].map(([a,b])=>[b,a]));
  const local=id=>reverse.get(id)??id;
  const level=id=>floors.get(id)??id;
  const original=id=>sourceFloors.get(id)??id;
  if(request.action==='inspect'){
    const issues=[];
    let slots=0;
    for(const spawn of map.spawnPoints??[]){
      const n=party(map,spawn,diameter).length;
      slots+=n;
      if(n<6)issues.push({id:local(spawn.id),name:spawn.name,floorId:level(spawn.floorId),message:'出生点仅能容纳 '+n+' 人。'});
    }
    return {issues,floors:levels(project),counts:{paired:true,floors:levels(project).length,objects:project.objects.length,
      lights:map.lights?.length??0,images:project.images?.length??0,slots,openings:project.objects.filter(o=>o.openingState).length}};
  }
  const objects=project.objects.map(o=>{
    const id=ids.get(o.id)??o.id;
    if(!o.openingState)return {...o,id};
    const [kind,state]=o.openingState.split('-');
    return {id,kind,open:state==='open',wallId:map.features.find(f=>f.id===id)?.interaction?.hostFeatureId};
  });
  if(request.steps!==undefined&&(!Array.isArray(request.steps)||request.steps.length>128))throw Error('试跑步数无效。');
  const data=await rehearse({objects},{...request,view:original(request.view),floorId:original(request.floorId),
    spawnId:ids.get(request.spawnId),steps:request.steps?.map(s=>({...s,id:ids.get(s.id)??s.id,floorId:original(s.floorId)}))},map);
  const translateKeys=dict=>Object.fromEntries(Object.entries(dict).map(([key,value])=>[local(key),value]));
  return {...data,floorId:level(data.floorId),open:translateKeys(data.open),damage:translateKeys(data.damage),
    hidden:data.hidden.map(local),brokenLights:data.brokenLights.map(local),
    tokens:data.tokens.map(t=>({...t,floorId:level(t.floorId)})),
    controls:data.controls.map(c=>({...c,id:local(c.id)}))};
}
