// Deterministic P8 loads, built only from in-repo editor blueprints.
// No server, installed map, campaign, browser profile or network access.
import assert from 'node:assert/strict';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { lanzhouExample } from './map-blueprints-lanzhou.mjs';
import { towersExample } from './map-blueprints-towers.mjs';
import { buildPrefabProject } from './map-prefabs.mjs';
import { validateMapSource } from './validate-map-source.mjs';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { capacity } from '../src/map-editor/blueprint-check.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { inspectProject } from '../src/map-editor/inspection.js';
import { rectangle, round, validateProject } from '../src/map-editor/project.js';
import { STREET } from '../src/map-editor/storeys.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';

export const P8_KINDS=Object.freeze(['small','city10','city20','city50','city100','mixed','towers']);
const counts={small:2,city10:10,city20:20,city50:50,city100:100,mixed:20};
const upper='level-02',base='lanzhou-east-house',duplex='east-loft';
const byId=(list,id)=>{
  const o=list.find(o=>o.id===id);
  assert.ok(o,'Missing editor object '+id);
  return o;
};
const imagesOf=(...lists)=>[...new Map(lists.flat().map(o=>[o.id,o])).values()];
const rect=(x,y,w,h)=>rectangle([x,y],[round(x+w),round(y+h)]);
const json=v=>JSON.stringify(v,null,2)+'\n';

function apply(project,requests) {
  const request={action:'batch',requests};
  const {preview,report}=blueprintRequest(project,request);
  assert.ok(preview.ok&&!report.conflicts.length,JSON.stringify({joins:preview.seams,issues:report.conflicts}));
  return blueprintRequest(project,{...request,confirm:preview.token}).project;
}

// Keep the original shell, window sizes and front door of the 12 × 10 m
// Lanzhou dwelling. Free its eastern sleeping bay for a straight staircase.
// The second storey is a separate blueprint, not a phantom global level.
function duplexBlueprint(src,stair) {
  const shell=src.objects.filter(o=>o.buildingId==='east-house'&&o.id!=='bed');
  const items=shell.map(o=>o.id==='roof'?{...o,floorId:upper}:o.id==='coals'?{...o,at:[31.5,12.5]}:o);
  items.push({...stair,buildingId:'east-house'});
  for(const id of ['hall','north','west','east','south','shutter','lantern','bed','table']) {
    const o=byId(src.objects,id);
    // Recess the upstairs front to leave a usable 1.5 m veranda instead
    // of opening the upstairs window over an unsupported drop.
    const inset=([x,y])=>[x,round(y-1.5)];
    const wall=id==='south'?{start:inset(o.start),end:inset(o.end)}:
      ['west','east'].includes(id)?{end:inset(o.end)}:{};
    items.push({...o,...wall,id:'upper-'+id,floorId:upper,...(o.wallId&&{wallId:'upper-'+o.wallId})});
  }
  const house=validateProject({...src,objects:items,instances:[],blueprints:[],
    floors:[{id:STREET,n:1,height:3},{id:upper,n:2,height:3}]});
  const saved=apply(house,[{action:'sample',blueprintId:duplex,name:'东院 · 夹楼',
    ids:items.map(o=>o.id),anchor:[21,5],entrance:[27,14.55],boundary:'expand'}]);
  return blueprintRequest(saved,{action:'export',blueprintId:duplex}).bundle;
}

// Equal camera routes on the first row. Add buildings southward rather
// than spreading out the same row, so a larger total and a wider view
// can be tested independently.
function avenues(src,columns,rows,width) {
  const street=byId(src.objects,'south-street'),alley=byId(src.objects,'alley-0');
  const lamp=byId(src.objects,'street-lamp-west-0'),tree=byId(src.objects,'elm-0-0');
  const stall=byId(src.objects,'stall-0-0');
  const result=[];
  for(let j=0;j<rows;j++){
    const y=j*24;
    result.push({...street,id:'street-'+j,points:rect(0,y+15.7,width,5.2)});
    for(let i=0;i<columns/2;i++){
      result.push({...lamp,id:'street-lamp-'+j+'-'+i,at:[round(14.9+36*i),round(y+15.8)]});
    }
    result.push({...tree,id:'elm-'+j,points:rect(.4,y+.6,3.8,3.8)},
      {...stall,id:'stall-'+j,points:rect(3.5,round(y+21.2),3.4,2.4)});
  }
  for(let i=0;i<columns/2;i++)result.push({...alley,id:'alley-'+i,
    points:rect(round(15.2+i*36),0,5.6,rows*24)});
  return result;
}

function basement(p) {
  // B1 is limited to the tower's east study. The street and neighbouring
  // courtyards must not acquire a global floor below them.
  const tower=byId(p.instances,'pavilion'),map=tower.mapping;
  const part=(id,key)=>({...byId(p.objects,map[id]),id:'cellar-'+key,floorId:'cellar'});
  return validateProject({...p,floors:[...p.floors,{id:'cellar',n:0,height:3,name:'B1 · 地窖'}],
    objects:[...p.objects,
      {...part('hall','hall'),label:'地窖石板',points:rect(196.5,4,6,8)},
      {...part('stairs','stairs'),label:'地窖木梯',rise:'straight',width:1.8,start:[201,5.8],end:[201,10.3]},
      {...part('porch-west','lamp'),label:'地窖灯',at:[197.5,8.3]}]});
}

async function town(kind,getTowers) {
  const units=counts[kind],columns=Math.min(units,10),rows=units/columns;
  const high=kind==='mixed',width=columns*18+(high?27:0);
  const {project:raw,report}=await lanzhouExample();
  const extra=await buildPrefabProject({id:'editor-p8-furniture',theme:raw.theme,grid:raw.grid,
    placements:[
      {id:'stairs',preset:'kit-stair-rose',label:'夹楼内梯',start:[30,11.8],end:[30,7.3],width:1.8},
      {id:'counter',preset:'se-l4-song-tea-counter',label:'茶坊柜台',at:[26,10.75]},
    ]});
  const src={...raw,images:imagesOf(raw.images,extra.images)};
  const grid={...src.grid,cols:width/1.5,rows:rows*16};
  const spawn={...byId(src.objects,'sp-market-gate'),at:[18,19.3]};
  const name='东院 · '+units+' 户'+(high?'与临池阁':units>20?'混合街区':'青石街');
  let p=validateProject({...src,grid,id:'editor-p8-'+kind,name,instances:[],
    objects:[...avenues(src,columns,rows,width),spawn]});
  const requests=[];
  if(units>20)requests.push({action:'import',bundle:duplexBlueprint(src,extra.objects[0])});
  for(let i=0;i<columns;i++) {
    const loft=units>20&&(i===3||i===6);
    const place=(batchId,blueprintId,start,count)=>({action:'place',blueprintId,version:1,
      batchId:batchId+i,count,columns:1,step:[0,24],anchor:[3+i*18,5+start*24]});
    requests.push(place('home-',base,0,loft?1:rows));
    if(loft)requests.push(place('loft-',duplex,1,rows-1));
  }
  if(high)requests.push({action:'import',bundle:(await getTowers()).bundle},
    {action:'place',blueprintId:'bp-tower',version:1,anchor:[183.75,3.55],instanceId:'pavilion',batchId:'high'});
  p=apply(p,requests);
  if(high)p=basement(p);
  const lots=p.instances.filter(i=>[base,duplex].includes(i.blueprintId))
    .sort((a,b)=>a.anchor[1]-b.anchor[1]||a.anchor[0]-b.anchor[0]);
  assert.equal(lots.length,units);
  // A real counter image found in exactly one room, never used on a
  // facade. Observer position and light sources can stay fixed while a
  // hidden occupant takes damage. No extra stand-in scene or placeholder.
  const rare=byId(p.objects,lots.at(-1).mapping.table);
  rare.texture=extra.objects[1].texture;
  rare.label='街尾茶坊柜台';
  assert.equal(p.objects.filter(o=>o.texture===rare.texture).length,1);
  return {project:validateProject(p),rare,lots,source:report.source,columns};
}

function houseMeta(map,i,n) {
  const [x,y]=byId(map.features,i.mapping.gate).center;
  const at=dy=>round(y+dy);
  const lightIds=['lantern','coals','upper-lantern'].filter(k=>i.mapping[k]).map(k=>'light-'+i.mapping[k]);
  const wallId=i.mapping.east,windowId=i.mapping.shutter;
  const window=byId(map.features,windowId).center;
  const breach=[byId(map.features,wallId).center[0],at(-4.05)];
  const [bx,by]=breach;
  return {lot:n+1,instanceId:i.id,buildingId:i.buildingIds[0],roofId:i.mapping.roof,
    doorId:i.mapping.gate,windowId,wallId,lightIds,door:[x,y],
    outside:[x,at(1.75)],inside:[x,at(-1.25)],street:[x,at(4.75)],
    window,windowPath:[[window[0],at(1.25)],[window[0],at(-1.25)]],breach,
    breachPath:[[round(bx-2.05),by],[round(bx+1.95),by]],
    breachPolygon:rect(round(bx-.75),round(by-.9),1.5,1.8),
    ...(i.mapping.stairs&&{stairs:flight(map,i.mapping.stairs)})};
}

function flight(map,id) {
  const step=map.portals.find(p=>p.stairFeatureId===id);
  assert.ok(step?.bidirectional);
  return {id,portalId:step.id,from:[step.x,step.y],to:[step.targetX,step.targetY],
    floorId:step.floorId,targetFloorId:step.targetFloorId};
}

function towerMeta(map,i,original) {
  const doorId=i.mapping.gate,topDoorId=i.mapping['f20-gate'];
  const door=byId(map.features,doorId).center;
  const stairs=Array.from({length:19},(_,k)=>flight(map,i.mapping[k?'f'+String(k+1).padStart(2,'0')+'-stairs':'stairs']));
  const route=original?.waypointsMeters || [
    [door[0],19.3],[door[0],13.3],[door[0],11.8],[door[0],10.3],
    ...stairs.flatMap(step=>[step.from,step.to]),
    [door[0],stairs.at(-1).to[1]],[door[0],11.8],[door[0],13.3],
  ];
  return {id:i.id,doorId,topDoorId,door,route,stairs,openForTrip:[doorId,topDoorId]};
}

function visitRoute(houses,columns) {
  const visit=[];
  for(let n=0;n<houses.length;n+=columns) {
    const row=houses.slice(n,n+columns),reverse=n/columns%2;
    if(reverse)row.reverse();
    if(n) {
      const [x,y]=row[0].street,turn=x+(reverse?-9:9);
      visit.push([turn,round(y-24)],[turn,y]);
    }
    for(const h of row)visit.push(h.street,h.outside,h.inside,h.outside,h.street);
  }
  return visit;
}

async function assemble(kind,getTowers) {
  assert.ok(P8_KINDS.includes(kind),'未知 P8 地图 '+kind);
  const source=kind==='towers'?await getTowers():await town(kind,getTowers);
  const {project,rare,columns,lots=[]}=source;
  const check=source.report?.editor || await inspectProject(project);
  assert.ok(!check.issues.some(e=>e.blocking),json(check.issues.slice(0,5)));
  const bytes=source.bytes||await buildProjectArchive(project);
  const {data:map,files,svg,fingerprint}=inspectMapArchive(bytes);
  const audit=validateMapSource({data:map,svg,assets:files,options:{minPartySlots:6}});
  assert.ok(audit.ok,json(audit.errors.slice(0,4)));
  const houses=lots.map((i,n)=>houseMeta(map,i,n));
  const towers=project.instances.filter(i=>i.blueprintId==='bp-tower')
    .map((i,k)=>towerMeta(map,i,source.report?.routes[k]));
  const origin=map.spawnPoints[0];
  const street=houses.length?houses.slice(0,columns).map(h=>h.street):[[12.75,24.75],[26.25,24.75],[39.75,24.75]];
  const spawn=[origin.x,origin.y],visit=visitRoute(houses,columns);
  const loop=[spawn,...(visit.length?visit:street)];
  if(loop.at(-1)[1]!==spawn[1])loop.push([spawn[0],loop.at(-1)[1]]);
  loop.push(spawn);
  const meta={schema:1,kind,id:map.id,version:map.version,name:project.name,fingerprint,width:map.width,height:map.height,
    grid:{origin:[0,0],...project.grid},spawn,floorId:STREET,
    floors:map.floors.filter(f=>!f.isRoof).map(f=>f.id),roofId:map.floors.find(f=>f.isRoof).id,
    street,houses,towers,visit,loop,
    ...(kind==='mixed'&&{basement:flight(map,'cellar-stairs')}),
    stats:{...check.counts,...capacity(project),features:map.features.length,
      archiveBytes:bytes.length,projectBytes:Buffer.byteLength(JSON.stringify(project))},
    warnings:check.issues,source:source.source};
  if(rare) {
    const path=[...files.keys()].find(k=>k.startsWith('assets/'+rare.texture+'.'));
    assert.ok(path&&map.interiorDetails.some(d=>d.id===rare.id&&d.zone===houses.at(-1).roofId));
    meta.rare={featureId:rare.id,path,inside:houses.at(-1).inside,roofId:houses.at(-1).roofId};
  }
  return {project,bytes,meta};
}

export function buildP8Fixture(kind) {
  return assemble(kind,towersExample);
}

export async function writeP8Fixtures(out,kinds=P8_KINDS) {
  assert.ok(typeof out==='string'&&out.trim(),'请指定空的 --out 目录。');
  assert.ok(kinds.length>0&&new Set(kinds).size===kinds.length&&kinds.every(k=>P8_KINDS.includes(k)),'请检查样图编号。');
  const root=resolve(out);
  await mkdir(root,{recursive:true});
  assert.equal((await readdir(root)).length,0,'输出目录须为空。');
  let pair;
  const getTowers=()=>pair??=towersExample();
  const records=[];
  for(const kind of kinds) {
    const {project,bytes,meta}=await assemble(kind,getTowers);
    const folder=join(root,kind);
    await mkdir(folder);
    const write=(name,value)=>writeFile(join(folder,name),value,{flag:'wx'});
    await write('map.rpgmap',bytes);
    await write('project.rpgmap-project.json',JSON.stringify(project));
    await write('meta.json',json(meta));
    records.push({kind,id:project.id,fingerprint:meta.fingerprint,stats:meta.stats});
  }
  return records;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {values:{out,kind}}=parseArgs({options:{out:{type:'string'},kind:{type:'string',multiple:true}}});
  const records=await writeP8Fixtures(out,kind);
  console.log(json(records.map(({kind,fingerprint,stats:{objects,lights,features,archiveBytes}})=>
    ({kind,fingerprint,objects,lights,features,archiveBytes}))));
}
