// A conversion exercise on a new, stand-alone project. The released region
// remains the authority for the old entrances, measurements and artwork.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { buildPrefabProject } from './map-prefabs.mjs';
import { validateMapSource } from './validate-map-source.mjs';
import { inspectEditorImage } from '../src/map-editor/image-source.js';
import { rectangle, round, validateProject } from '../src/map-editor/project.js';
import { inspectProject } from '../src/map-editor/inspection.js';
import { projectArchiveParts } from '../src/map-editor/export.js';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { buildMapArchive, inspectMapArchive, mapFileHash } from '../src/packages/map-archive.js';
import { featureToPolygon, polygonBounds } from '../src/engine/geometry.js';

const source=fileURLToPath(new URL('../maps/lanzhou-region/',import.meta.url));
const requireValue=(ok,message)=>{if(!ok)throw Error(message)};
const byId=(list,id)=>{
  const record=list.find(r=>r.id===id);
  requireValue(record,'缺少兰州原图对象 '+id);
  return record;
};
const bounds=(map,id)=>polygonBounds(featureToPolygon(byId(map.features,id)));
const point=p=>[p.x,p.y];
const midpoint=({minX,minY,maxX,maxY})=>[round((minX+maxX)/2),round((minY+maxY)/2)];
const rect=(x,y,w,h)=>rectangle([x,y],[round(x+w),round(y+h)]);
const width=b=>round(b.maxX-b.minX);
const height=b=>round(b.maxY-b.minY);
const houseId='lanzhou-east-house',streetId='lanzhou-four-houses';

async function originals(){
  const records=[];
  async function json(file){
    const bytes=await readFile(join(source,file));
    records.push({file,sha256:mapFileHash(bytes)});
    return JSON.parse(bytes);
  }
  const bundle=await json('bundle.json'),market=await json('district-hub/map.json'),hall=await json('house-template/map.json');
  const portal=byId(market.portals,'portal-enter-courtyard-house');
  const shell=byId(market.floors.find(f=>f.isRoof).roofAutoHideZones,'roof-east-house');
  const lot=polygonBounds(shell.polygon),north=bounds(market,'market-east-house-wall');
  const main=bounds(market,'market-east-house-door-closed');
  const west=bounds(market,'market-east-win-street'),south=bounds(market,'market-east-win-south');
  const original=polygonBounds(hall.features.flatMap(f=>featureToPolygon(f)));
  const hallDoor=byId(hall.spawnPoints,portal.targetSpawnPointId);
  requireValue(bundle.id==='lanzhou-region'&&bundle.version==='1.3.0'&&portal.spawnMode==='lazy-template'&&
    portal.templateSceneKey==='house-template'&&market.gridSizeMeters===1.5&&market.metersPerUnit===1&&
    width(lot)===12&&height(lot)===10&&width(original)===16&&height(original)===12&&
    midpoint(main)[0]===27&&midpoint(west)[1]===11.8&&midpoint(south)[0]===23.7,
    '原区域包或开口基准已改变，请重新核对临街尺寸。');
  return {market,hall,lot,north,main,west,south,portal,original,hallDoor,records};
}

function lamp(market,old,id,label,shift=0){
  const l=byId(market.lights,old);
  const coals=old.includes('brazier');
  return {preset:coals?'kit-coals':'kit-palace',id,label,at:[round(l.x+shift),l.y],mountHeight:l.elevationMeters,
    color:l.color,bright:l.brightRadiusMeters,dim:l.dimRadiusMeters,lit:l.state==='lit',size:coals?1.5:1.2};
}

function envelope({market,lot,north,main,west,south}){
  const {minX:left,minY:top,maxX:right}=lot;
  const facade=midpoint(main)[1],garden=midpoint(west)[0];
  const side=bounds(market,'market-east-house-east-wall');
  const wall=(id,start,end,thickness,label)=>({preset:'kit-slate',id,start,end,thickness,label});
  const prop=(type,id,x,y)=>({preset:'se-l4-song-'+type,id,at:[x,y]});
  return [
    {preset:'floor-song',id:'hall',label:'堂屋青砖地',points:rect(left,top,width(lot),height(lot))},
    {preset:'se-l4-song-roof-grey-tile-cutout',id:'roof',points:rect(left,top,width(lot),height(lot))},
    wall('north',[left,midpoint(north)[1]],[right,midpoint(north)[1]],height(north),'北墙'),
    wall('west',[garden,north.maxY],[garden,main.minY],width(west),'临巷西墙'),
    wall('east',[midpoint(side)[0],north.maxY],[midpoint(side)[0],main.minY],width(side),'东墙'),
    wall('south',[left,facade],[right,facade],height(main),'临街南墙'),
    {preset:'kit-song-door',id:'gate',label:'堂屋正门',wallId:'south',offset:round(midpoint(main)[0]-left),width:width(main)},
    {preset:'kit-song-shutters',id:'lattice',label:'临巷花格窗',wallId:'west',
      offset:round(midpoint(west)[1]-north.maxY),width:height(west),open:true},
    {preset:'kit-song-shutters',id:'shutter',label:'南向支摘窗',wallId:'south',offset:24-left,width:width(south),open:true},
    {preset:'kit-beam',id:'partition',label:'卧榻隔扇',start:[28.45,6],end:[28.45,9.3],thickness:.25},
    prop('screen-altar','altar',25.9,6.85),prop('bed-carved','bed',30.3,7.7),
    prop('wardrobe-bookshelf','wardrobe',23.35,8.6),prop('woven-mat-round','mat',26,10.75),
    prop('baxian-table','table',26,10.75),
    lamp(market,'east-house-lantern-light','lantern','门廊宫灯'),
    lamp(market,'east-house-brazier-light','coals','铜炭盆'),
  ].map(item=>({...item,buildingId:'east-house'}));
}

// Use the released scene's street and courtyard textures unchanged. Market
// stalls are ordinary passable furnishings. Only elm trunks block the street.
async function frontage(project,units){
  const images=project.images.slice(),street=[];
  async function image(name,label){
    const {asset}=inspectEditorImage(await readFile(join(source,'assets',name+'.webp')),'image/webp');
    if(!images.some(i=>i.id===asset.id))images.push({...asset,label});
    return asset.id;
  }
  const surface=await image('courtyard-ground-v3','坊市院土'),stone=await image('street-stone-v3','坊市青石路');
  const elm=await image('tree-elm-canopy-v2','榆树'),stalls=[];
  for(let n=1;n<=3;n++)stalls.push(await image('stall-0'+n,'南街摊位 '+n));
  const road=(id,x,y,w,h,label)=>({id,label,kind:'ground',terrain:'paving',texture:stone,
    points:rect(x,y,w,h),textureMode:'tile',tileSize:4,tileOrigin:[0,0],feather:true});
  street.push(road('south-street',0,15.7,units*18,5.2,'青石横街'));
  for(let j=0;j<units/2;j++){
    const dx=j*36;
    street.push(road('alley-'+j,dx+15.2,0,5.6,27,'院间小巷'));
    for(const [i,x] of [3.5,7.8,24.5].entries())street.push({
      id:'stall-'+j+'-'+i,kind:'ground',terrain:'prop',label:'坊市摊位',texture:stalls[i],
      textureMode:'contain',points:rect(round(dx+x),21.2,3.4,2.4)});
    for(const [i,[x,y,w]] of [[.2,.6,3.8],[31.8,.6,4],[.3,22.2,3.1],[30.4,21,4.2]].entries()){
      street.push({id:'elm-'+j+'-'+i,kind:'ground',terrain:'tree',label:'街边榆树',
        texture:elm,textureMode:'contain',trunk:.6,points:rect(round(dx+x),y,w,w)});
    }
  }
  return validateProject({...project,images,finishes:{...project.finishes,surface},objects:[...street,...project.objects]});
}

function checked(project,request){
  const {preview,report}=blueprintRequest(project,request);
  requireValue(preview.ok&&!report.conflicts.length,JSON.stringify({seams:preview.seams,conflicts:report.conflicts}));
  return blueprintRequest(project,{...request,confirm:preview.token});
}

export async function lanzhouExample({houses=2,courtyard=false}={}){
  requireValue([2,4,20,100].includes(houses),'东院样例支持 2、4、20 或 100 户。');
  const data=await originals();
  const {market,hall,main,west,south,portal,hallDoor,records,lot,original}=data;
  const units=Math.min(4,houses),gate=byId(market.spawnPoints,'sp-market-gate');
  // Keep the 100-house stress fixture within the editor budget.
  const placements=envelope(data).filter(o=>houses!==100 || !['mat','wardrobe','altar'].includes(o.id));
  for(let j=0;j<units/2;j++)for(const side of ['west','east'])
    placements.push(lamp(market,'street-lantern-'+side,'street-lamp-'+side+'-'+j,'街边宫灯',j*36));
  placements.push({preset:'spawn',id:gate.id,at:point(gate),label:gate.name,radius:gate.radiusMeters},
    {preset:'spawn',id:hallDoor.id,at:[27,13.3],label:'东院门内',radius:hallDoor.radiusMeters});
  const base=await buildPrefabProject({id:'editor-lanzhou-east'+(houses===2?'':'-'+houses),
    name:houses===2?'兰州坊市 · 东院与邻宅':'兰州坊市 · '+houses+' 户青石街',theme:'song-east',
    version:'1.0.0',grid:{cols:Math.min(houses,20)*12,rows:houses===100?90:18,meters:market.gridSizeMeters,origin:[.75,.55]},placements});
  const requests=[
    {action:'sample',blueprintId:houseId,name:'兰州东院',tags:['宋代','民宅','南门'],boundary:'expand',
      points:rect(21,5,12,10),anchor:[21,5],entrance:midpoint(main),linkOriginal:true,
      instanceId:'east-original',instanceName:'东院'},
    {action:'place',blueprintId:houseId,version:1,anchor:[3,5],instanceId:'west-copy',name:'邻宅',batchId:'west-row'},
  ];
  if(units>2)requests.push({action:'place',blueprintId:houseId,version:1,anchor:[39,5],
    count:2,step:[18,0],batchId:'east-row'});
  const row=checked(base,{action:'batch',requests});
  let project=await frontage(row.project,units),seams=row.preview.seams;
  if(units===4){
    const repeat=[
      {action:'sample',blueprintId:streetId,name:'兰州四户街段',boundary:'expand',linkOriginal:true,
        instanceId:'original-street',points:rect(0,0,72,27),anchor:[0,0],tags:['宋代','街道','民宅'],
        connectors:[0,72].map(x=>({kind:'road',at:[x,18.3],width:5.2}))},
    ];
    if(houses>4)repeat.push({action:'place',blueprintId:streetId,version:1,anchor:[72,0],
      count:Math.min(houses,20)/4-1,step:[72,0],batchId:'market-row'});
    if(houses===100)for(let row=1;row<5;row++)repeat.push({
      action:'place',blueprintId:streetId,version:1,anchor:[0,row*27],
      count:5,step:[72,0],batchId:'market-row-'+row});
    const expanded=checked(project,{action:'batch',requests:repeat});
    project=expanded.project;
    seams=expanded.preview.seams;
  }
  if(courtyard){
    // Instance-only additions after sampling. Never propagate this side entry
    // to ordinary houses or the four-house street master.
    const gate=byId(project.objects,'gate');
    const partition=byId(project.objects,'partition');
    project={...project,id:project.id+'-court',name:project.name+' · 东院双门',
      objects:[...project.objects,
        {...gate,id:'east-side',label:'东院巷门',wallId:'east',offset:4.3,width:2.1},
        {...partition,id:'alcove',label:'东厢短墙',start:[28.45,9.3],end:[32.1,9.3]},
        {...gate,id:'alcove-gate',label:'东厢房门',wallId:'alcove',offset:1.55,width:1.75}]};
  }
  const instances=project.instances.filter(i=>i.blueprintId===houseId);
  requireValue(instances.length===houses,'东院蓝图实例数不符。');
  const report={
    source:records,projectId:project.id,version:project.version,households:instances.length,
    streetSegments:project.instances.filter(i=>i.blueprintId===streetId).length,seams,
    dimensions:{hall:[width(original),height(original)],courtyard:[width(lot),height(lot)],metersPerCell:project.grid.meters},
    entrance:{oldPortalId:portal.id,oldInstanceKey:portal.instanceKey,oldPoint:point(portal),door:midpoint(main),
      openingMeters:width(main),oldSpawn:point(hallDoor),inside:[27,13.3],outside:[27,16.3],streetSpawn:point(gate)},
    windows:{template:hall.features.filter(o=>o.category==='window').map(f=>f.id),
      south:{from:midpoint(south),to:[24,14.55],width:width(south)},west:{from:midpoint(west),to:midpoint(west),width:height(west)}},
    lights:hall.lights.map(l=>({id:l.id,from:point(l),to:point(byId(market.lights,
      l.id.includes('brazier')?'east-house-brazier-light':'east-house-lantern-light'))})),
    differences:[
      '用东院原有 12 × 10 米外墙容纳 16 × 12 米堂屋。东北保留卧榻并加短隔扇，西侧放书柜，供桌靠北，八仙桌与草席避开南门。',
      '保留西窗和南窗，堂屋东窗及第二扇南窗不另开洞。沿南墙将南窗中心向东调 0.3 米，门心仍为第 27 米，门净宽 2.76 米。',
      '堂屋宫灯和炭盆沿用东院原灯位及 3 米强光、6 米微光。街灯沿用 9 米强光、18 米微光。',
      '门内落点改为东院门槛，出门直接步行到街面。原团角色和战役状态留在原区域包，副本不设置跨图入口。',
      '西茶肆在演练副本中换成同源邻宅。纵巷净宽 5.6 米，南侧加 1 米院地以容纳完整网格。出生点独立于建筑蓝图。',
    ],
  };
  if(houses===100) report.differences.push('五排各二十户，普通堂屋省略草席、书柜、供桌。');
  if(courtyard) report.differences.push('仅东院增设巷门、东厢短墙和独立房门，两个外门通向同一堂屋。');
  return {project,report};
}

export async function exportLanzhouExample(out,options){
  requireValue(out,'请用 --out 指定新的输出目录。');
  const path=resolve(out),delta=relative(source,path);
  requireValue(delta==='..'||delta.startsWith('..'+sep)||isAbsolute(delta),'输出目录不能位于原区域包中。');
  const {project,report}=await lanzhouExample(options);
  const check=await inspectProject(project);
  requireValue(!check.issues.some(i=>i.blocking),JSON.stringify(check.issues));
  const parts=await projectArchiveParts(project);
  const validation=validateMapSource(parts);
  requireValue(validation.ok,JSON.stringify(validation.errors));
  const bytes=await buildMapArchive(parts);
  const packed=inspectMapArchive(bytes);
  requireValue(packed.manifest.composition?.schema===1,'东院样例缺少战役修正所需的蓝图归属。');
  report.fingerprint=packed.fingerprint;
  report.inspection={counts:check.counts,issues:check.issues};
  const bundle=blueprintRequest(project,{action:'export',blueprintId:project.blueprints.at(-1).id}).bundle;
  await mkdir(path,{recursive:true});
  const file=join(path,project.id);
  const files=[['.rpgmap-project.json',JSON.stringify(project)],['.rpgmap',bytes],
    ['.blueprint.json',JSON.stringify(bundle)],['.report.json',JSON.stringify(report,null,2)]];
  const existing=new Set(await readdir(path));
  requireValue(!files.some(([suffix])=>existing.has(project.id+suffix)),'已有同名样例，请指定新目录。');
  for(const [suffix,data] of files)await writeFile(file+suffix,data,{flag:'wx'});
  return {file,...report};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const str={type:'string'};
  const {values:{out,houses='2',courtyard}}=parseArgs({options:{out:str,houses:str,courtyard:{type:"boolean"}}});
  const result=await exportLanzhouExample(out,{houses:Number(houses),courtyard});
  const {file,households,streetSegments,fingerprint,inspection}=result;
  console.log(JSON.stringify({file,households,streetSegments,fingerprint,inspection},null,2));
}
