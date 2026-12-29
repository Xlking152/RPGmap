// Four lots per section. The two shops are library entries, never hidden
// buildings on the canvas. No scene, bundled map or user project is modified.
import { rectangle, validateProject } from '../src/map-editor/project.js';

const floors=[{id:'L4-1',n:1,height:3},{id:'upper',n:2,height:3}];
const ground=(id,terrain,a,b,label)=>({id,kind:'ground',terrain,points:rectangle(a,b),label});
const lamp=(id,at,label)=>({id,kind:'light',at,preset:'lamp',label,lit:true,bright:4,dim:8,color:'#ffd782'});

function house(type) {
  const inn=type==='inn', shop=type==='shop';
  const label=inn?'青瓦客栈':shop?'杏林药铺':'双层民宅';
  const rooms=floors.flatMap(({id:floorId,n})=>{
    const prefix=n===1?'hall':'loft';
    const wall=(id,start,end)=>({kind:'wall',id:prefix+'-'+id,start,end,thickness:.25,
      material:n===2 || inn?'wood':shop?'stone':'brick'});
    return [
      ground(prefix,'slab',[3,3],[13,13],label+(n===1?' · 一层':' · 二层')),
      wall('south',[3.2,12.8],[12.8,12.8]), wall('north',[3.2,3.2],[12.8,3.2]),
      wall('east',[12.8,3.2],[12.8,12.8]), wall('west',[3.2,3.2],[3.2,12.8]),
    ].map(o=>({...o,floorId}));
  });
  const furnishings=inn ? [
    ground('counter','prop',[4,8],[7,9],'柜台'),ground('guest-bed','prop',[4,4],[7,6],'客床'),
    ground('guest-table','table',[5,10],[6.5,11.5],'客桌'),
  ] : shop ? [
    ground('counter','prop',[4,7],[7.5,8],'药柜'),ground('shelf','prop',[4,3.6],[8,4.5],'百子柜'),
  ] : [ground('table','table',[5,7],[6.5,8.5],'方桌')];
  return [...rooms,
    {kind:'door',id:'gate',wallId:'hall-south',offset:5.3,width:1.8,open:false,label:label+'入口'},
    {kind:'window',id:'shutter',wallId:'hall-south',offset:2.3,width:1.4,open:false,label:'临街窗'},
    {kind:'stair',id:'stairs',start:[10.5,10.5],end:[10.5,6.5],width:1.6,rise:'straight',label:'内梯'},
    {...lamp('sconce',[3.75,8],'壁灯'),fixtureId:'hall-west'},
    {...ground('roof','roof',[2.7,2.7],[13.3,13.3],'瓦顶'),floorId:'upper'},
    ...furnishings,
  ].map(o=>({...o,buildingId:type}));
}

export function streetProject(type='house') {
  const objects=house(type);
  if(type==='house') objects.push(
    ground('street','paving',[2,16],[50,22],'六米青石路'),
    ground('north-drain','pond',[2,15.5],[50,16],'北沟'),
    ground('south-drain','pond',[2,22],[50,22.5],'南沟'),
    ...[0,1,2,3].map(i=>ground('crossing-'+i,'bridge',[7+i*12,15],[10+i*12,16.5],'门前小桥')),
    ...[0,1,2].map(i=>lamp('lantern-'+i,[12+i*16,15],'街灯')),
    {kind:'spawn',id:'arrival',at:[6.5,19.5],radius:2.4,label:'街口'},
  );
  return validateProject({id:'editor-p7-'+type,name:'青石街',theme:'song-east',format:'rpgmap-project',
    schemaVersion:1,version:'1.0.0',grid:{cols:244,rows:26,meters:1},floors:structuredClone(floors),objects});
}

// Resolve only the required assets. The exact same geometry without art is
// used for quick tests and on machines without the repository's art index.
export async function decorate(project) {
  const {buildPrefabProject}=await import('./map-prefabs.mjs');
  const recipes={gate:'kit-song-door',shutter:'kit-song-shutters',stairs:'kit-stair-rose',
    roof:'se-l4-song-roof-grey-tile-cutout',hall:'floor-song',loft:'floor-song',street:'v4-l2-quay',
    table:'se-l4-song-baxian-table','guest-table':'se-l4-song-baxian-table','guest-bed':'se-l4-song-bed-carved',
    counter:'se-l4-song-tea-counter',shelf:'se-l4-song-wardrobe-bookshelf'};
  const placements=project.objects.flatMap(o=>{
    const preset=recipes[o.id] || (o.kind==='wall' ? (o.material==='wood'?'kit-beam':'kit-slate')
      : o.kind==='light'?'kit-palace':o.terrain==='pond'?'L2-04':o.terrain==='bridge'?'L4-03B':null);
    if(!preset) return [];
    const {kind,terrain,preset:role,...data}=o;
    // The crossing runs north–south. Fit the middle of the longer stone span
    // to the existing 3 m deck; its walkable area and endpoints do not move.
    return [{...data,preset,...(terrain==='bridge'?{tileAngle:90,textureMode:'cover'}:{})}];
  });
  const {objects,images}=await buildPrefabProject({id:project.id,theme:project.theme,grid:project.grid,floors,placements});
  const decorated=new Map(objects.map(o=>[o.id,o]));
  return validateProject({...project,images,objects:project.objects.map(o=>({...decorated.get(o.id),...o}))});
}

const sampleHouse=(type,name)=>({
  action:'sample',blueprintId:'bp-'+type,name,tags:['宋风',name,'入口朝南'],anchor:[2,2],entrance:[8.5,12.8],
  ids:house(type).map(o=>o.id),boundary:'expand',
});

export function streetLayout({replace=true}={}) {
  const requests=[
    {...sampleHouse('house','双层民宅'),linkOriginal:true,instanceId:'home-1'},
    {action:'place',blueprintId:'bp-house',version:1,batchId:'home-copy',anchor:[14,2],
      count:3,columns:3,step:[12,0],linked:true},
    {action:'sample',blueprintId:'bp-street',name:'四户街段',anchor:[2,2],points:rectangle([2,2],[50,23]),
      boundary:'expand',tags:['宋风','街段'],connectors:[[2,19],[50,19]].map(at=>({kind:'road',at,width:6})),
      linkOriginal:true,instanceId:'row-1'},
    {action:'place',blueprintId:'bp-street',version:1,batchId:'row-copy',anchor:[50,2],
      count:4,columns:4,step:[48,0],linked:true},
  ];
  if(replace) requests.push(
    {action:'replace',instanceId:'row-copy-1',buildingIndex:3,blueprintId:'bp-inn',version:1,mode:'full'},
    {action:'replace',instanceId:'row-copy-3',buildingIndex:2,blueprintId:'bp-shop',version:1,mode:'full'},
  );
  return {action:'batch',requests};
}

export async function streetSample({art=false,replace=true}={}) {
  const {blueprintRequest:run}=await import('../src/map-editor/blueprint.js');
  const source=type=>art?decorate(streetProject(type)):streetProject(type);
  let project=await source('house');
  for (const [type,name] of [['inn','青瓦客栈'],['shop','杏林药铺']]) {
    const saved=run(await source(type),sampleHouse(type,name));
    const {bundle}=run(saved.project,{action:'export',blueprintId:'bp-'+type,version:1});
    project=run(project,{action:'import',bundle}).project;
  }
  return {project,request:streetLayout({replace})};
}

export async function completedSample(options) {
  const {blueprintRequest:run}=await import('../src/map-editor/blueprint.js');
  const {project,request}=await streetSample(options);
  const {preview}=run(project,request);
  return run(project,{...request,confirm:preview.token}).project;
}
