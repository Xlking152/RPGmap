// Project files contain no paths to a source tree. Resolve only release catalogue entries.
import {readFile,writeFile,mkdir,readdir,stat,copyFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {inspectEditorImage} from '../src/map-editor/image-source.js';
import {V440_BUNDLED_MAPS as maps,STANDARD_BUNDLED_MAPS} from './release-map.mjs';
import {buildStandardMapFromSource,EDITOR_PROJECT_FILE} from './build-standard-map.mjs';
import {buildMapArchive,inspectMapArchive} from '../src/packages/map-archive.js';
import {PROJECT_BYTES} from '../src/map-editor/project.js';
import {matchesSceneSource} from '../deployment/local-server/scene-inheritance.mjs';
import {applyScene,projectFromScene} from '../deployment/local-server/paired-scene.mjs';
export {applyScene};
import {previewDrawing} from './map-blueprints.mjs';
import {floorProject,STREET} from '../src/map-editor/storeys.js';
import {validateMapSource} from './validate-map-source.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const json=v=>JSON.stringify(v,null,2)+'\n';
const archive=built=>buildMapArchive({...built,metadata:built.metadata??{author:'RPGmap'}});
export async function importScene(id){
  const spec=maps.find(m=>m.id===id);
  if(!spec) throw Error('请选择正式清单内的场景编号。');
  const dir=join(root,spec.sourceDir);
  const index=JSON.parse(await readFile(join(root,'素材库','资源索引.json'),'utf8'));
  const built=await buildStandardMapFromSource(dir,{assetIndex:index});
  const original=inspectMapArchive(archive(built));
  if(original.fingerprint!==spec.fingerprint) throw Error(id+' 制作源与正式包不符。');
  return {...projectFromScene(spec,built.source,index,original),dir};
}

async function destination(dir){
  if(!dir)throw Error('请指定 --out 空目录。');
  await mkdir(dir,{recursive:true});
  if((await readdir(dir)).length)throw Error('请使用新目录，不覆盖已有文件。');
  return (file,bytes)=>writeFile(join(dir,file),bytes,{flag:'wx'});
}

export async function writeScene(id,out,input){
  const base=await importScene(id);
  const {project,report,spec,dir}=base;
  const {source,changes,files}=applyScene(base,input||project);
  const document=JSON.stringify(input||project);
  if(Buffer.byteLength(document)>PROJECT_BYTES)throw Error('工程超过 32 MiB。');
  const write=await destination(out);
  if(source.L1?.bakedFile){
    if(source.L1.bakedFile!=='assets/ruin-surface.webp')throw Error('未知烘焙文件。');
    await mkdir(join(out,'assets'));
    await copyFile(join(dir,source.L1.bakedFile),join(out,source.L1.bakedFile),constants.COPYFILE_EXCL);
  }
  if(files.size){
    await mkdir(join(out,'assets'),{recursive:true});
    for(const [name,bytes] of files)await write(name,bytes);
  }
  await write('map-source.json',json(source));
  const built=await buildStandardMapFromSource(out);
  const check=validateMapSource(built);
  if(!check.ok)throw Error(JSON.stringify(check.errors).slice(0,400));
  const bytes=archive(built),readback=inspectMapArchive(bytes);
  if(source.version===spec.version&&readback.fingerprint!==spec.fingerprint)throw Error(id+' 归档反读不一致。');
  const exact=readback.fingerprint===spec.fingerprint;
  const inherited=matchesSceneSource(readback);
  const warning=exact||inherited?null:'自定义副本未登记为官方版本，按原包素材显示。请复核楼梯、屋顶、门灯和装饰，勿替换默认包。';
  await write(EDITOR_PROJECT_FILE,document);
  await write(id+'-'+source.version+'.rpgmap',bytes);
  await write('report.json',json({...report,changes,inherited,warning,resultVersion:source.version,resultFingerprint:readback.fingerprint}));
  for(const [,floor] of report.floors){
    const p=floorProject(input||project,floor);
    const objects=p.objects.map(o=>({...o,floorId:STREET}));
    await write(floor+'.svg',previewDrawing({...p,objects}).replace('一层铺排',floor+' 结构定位'));
  }
  return {id,objects:project.objects.length,lights:report.lights.length,editable:base.targets.size,changes:changes.length,exact,inherited,warning};
}

// Keep the pre-upgrade source digest so earlier projects remain editable.
// The current package supplies only registered texture overrides.
export async function currentProject(id){
  const {project,artTargets}=await importScene(id);
  const spec=STANDARD_BUNDLED_MAPS.find(m=>m.id===id);
  const built=await buildStandardMapFromSource(join(root,spec.sourceDir));
  const current=inspectMapArchive(archive(built));
  if(current.fingerprint!==spec.fingerprint)throw Error(id+' 新版来源不符。');
  const files=new Map();
  function walk(o){
    if(!o||typeof o!=='object')return;
    const path=o.decorFile||o.file;
    if(o.id&&typeof path==='string'&&path.startsWith('assets/img-'))files.set(o.id,path);
    for(const value of Object.values(o))walk(value);
  }
  walk(built.source);
  for(const obj of project.objects){
    const target=artTargets.get(obj.id),file=files.get(target?.id);
    if(!file)continue;
    const image=inspectEditorImage(current.files.get(file)).asset;
    if(!project.images.some(i=>i.id===image.id))project.images.push({...image,label:target.id});
    obj.texture=image.id;
    files.delete(target.id);
  }
  if(files.size)throw Error('新版装饰未配对 '+[...files.keys()].join(','));
  project.version=spec.version;
  return project;
}

async function main(){
  const {values:v}=parseArgs({options:{map:{type:'string'},out:{type:'string'},apply:{type:'string'},all:{type:'boolean'}}});
  if(!v.out||(Boolean(v.map)===Boolean(v.all))||(v.all&&v.apply))throw Error('使用 --map 编号 [--apply 工程文件] 或 --all，并指定 --out 新目录。');
  if(v.all){
    await destination(v.out);
    for(const {id} of maps)console.log(JSON.stringify(await writeScene(id,join(v.out,id),await currentProject(id))));
  }else{
    if(v.apply&&(await stat(v.apply)).size>PROJECT_BYTES)throw Error('工程超过 32 MiB。');
    const input=v.apply?JSON.parse(await readFile(v.apply,'utf8')):undefined;
    if(v.apply&&!input)throw Error('工程为空。');
    console.log(JSON.stringify(await writeScene(v.map,v.out,input??await currentProject(v.map))));
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(e=>{console.error(e.message);process.exitCode=1;});


export async function sceneRecipes({bundled=false}={}){
  const index=JSON.parse(await readFile(join(root,'素材库','资源索引.json'),'utf8'));
  const entries=await Promise.all(maps.map(async spec=>({
    spec,...(bundled?{bundle:STANDARD_BUNDLED_MAPS.find(m=>m.id===spec.id)}:{}),source:JSON.parse(await readFile(join(root,spec.sourceDir,'map-source.json'),'utf8'))
  })));
  return {maps:entries,index};
}

export async function developmentArchive(spec){
  return inspectMapArchive(archive(await buildStandardMapFromSource(join(root,spec.sourceDir))));
}
