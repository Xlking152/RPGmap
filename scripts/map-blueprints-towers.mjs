// 双阙临池 · Build and exercise two linked 20-storey towers offline.
import assert from 'node:assert/strict';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { buildPrefabProject } from './map-prefabs.mjs';
import { buildStandardMapFromSource, editorProjectReference, EDITOR_PROJECT_FILE } from './build-standard-map.mjs';
import { validateMapSource } from './validate-map-source.mjs';
import { planProject } from '../src/map-editor/architecture.js';
import { rectangle, validateProject } from '../src/map-editor/project.js';
import { levelOf, STREET } from '../src/map-editor/storeys.js';
import { blueprintRequest as bp } from '../src/map-editor/blueprint.js';
import { blueprintStudioRequest as studio } from '../deployment/local-server/blueprint-studio.mjs';
import { projectMapSource, buildProjectArchive } from '../src/map-editor/export.js';
import { inspectProject } from '../src/map-editor/inspection.js';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { createMovementAuthority } from '../src/movement/authority.js';

const header={id:'editor-p7-twin-towers',version:'1.0.0',name:'双阙临池',theme:'song-east',
  grid:{cols:35,rows:21,meters:1.5}};
const standard='bp-gallery', blueprintId='bp-tower';
const mirror=x=>header.grid.cols*header.grid.meters-x;
const digits=n=>String(n).padStart(2,'0');
const floor=n=>n===1?STREET:'level-'+digits(n);
const member=(n,id)=>n===1?id:'f'+digits(n)+'-'+id;
const rect=(preset,id,a,b,extra={})=>({preset,id,points:rectangle(a,b),...extra});
const at=(preset,id,x,y,extra={})=>({preset,id,at:[x,y],...extra});
const wall=(preset,id,label,start,end,extra={})=>({preset,id,label,start,end,...extra});
const copy=value=>JSON.parse(JSON.stringify(value));
const text=value=>JSON.stringify(value,null,2)+'\n';

// All dimensions are in metres. Both stair axes and the three bays across
// the south gallery are on grid centres. The upper galleries are supported,
// and have a low rail instead of a drop outside the doors and windows.
const architecture=[
  rect('floor-song','hall',[3,4.5],[22.5,16.5],{label:'青砖楼板'}),
  wall('kit-slate','north','北山墙',[3,4.5],[22.5,4.5]),
  wall('kit-slate','west','西侧外墙',[3,4.5],[3,16.5]),
  wall('kit-slate','east','东侧外墙',[22.5,4.5],[22.5,16.5]),
  wall('kit-beam','gallery','南廊朱漆木墙',[3,13.5],[22.5,13.5],{thickness:.4}),
  wall('kit-beam','rail','回廊栏杆',[3,16.25],[22.5,16.25],{thickness:.26,height:.95}),
  wall('kit-beam','study','内室木隔墙',[15,4.5],[15,13.5]),
  {preset:'kit-song-door',id:'gate',label:'南廊铜环门',wallId:'gallery',offset:9.75,width:2.25},
  {preset:'kit-song-door',id:'study-door',label:'内室门',wallId:'study',offset:5.25,width:1.8,open:true},
  {preset:'kit-song-shutters',id:'screen-left',label:'梯间格窗',wallId:'gallery',offset:3.75,width:1.8},
  {preset:'kit-song-shutters',id:'screen-right',label:'内室格窗',wallId:'gallery',offset:15.75,width:1.8},
  {preset:'kit-stair-rose',id:'stairs',label:'朱木折返梯',start:[9.75,11.25],end:[9.75,6.75],
    width:2.25,returnGap:.75,rise:'return'},
  at('kit-palace','stair-light',3.6,10.5,{label:'梯间宫灯',fixtureId:'west'}),
  at('kit-palace','study-light',21.9,10.5,{label:'内室宫灯',fixtureId:'east',bright:4,dim:8}),
  rect('se-l4-song-roof-grey-tile-cutout','roof',[2.45,3.95],[23.05,17.05],{label:'灰瓦歇山顶'}),
];

// P3 creates transient editor IDs. Give this fixture stable and readable IDs
// by walking its actual source links before it acquires any blueprint history.
function buildFloors(base) {
  const {patch}=planProject(base,{action:'generate',source:'hall',first:2,last:20,height:3});
  const ids=new Map(patch.floors.map(f=>[f.id,floor(f.n)]));
  for (const link of patch.links) {
    const f=patch.floors.find(f=>f.id===link.floorId);
    ids.set(link.id,'standard-'+digits(f.n));
    for (const e of link.entries) ids.set(e.base.id,member(f.n,e.source));
  }
  const rename=o=>{
    const result={...o};
    for (const k of ['id','wallId','fixtureId','floorId']) if (ids.has(o[k])) result[k]=ids.get(o[k]);
    return result;
  };
  const names={1:'1F · 门厅',10:'10F · 听雨轩',20:'20F · 望远阁'};
  const floors=patch.floors.map(f=>({...rename(f),...(names[f.n] && {name:names[f.n]})}));
  const links=patch.links.map(l=>({...rename(l),entries:l.entries.map(e=>({...e,base:rename(e.base)}))}));
  const project=validateProject({...base,floors,objects:patch.objects.map(rename),links});
  const first=bp(project,{action:'sample',blueprintId:standard,name:'临池阁 · 标准层',tags:['宋风','标准层','折返梯'],
    ids:['hall'],floorIds:[STREET],boundary:'expand',anchor:[3,4.5]}).project;
  const {candidates}=bp(first,{action:'discover',blueprintId:standard});
  assert.equal(candidates.length,19);
  const linked=bp(first,{action:'batch',requests:candidates.map(c=>c.request)}).project;
  assert.equal(linked.links.length,0);
  assert.deepEqual(linked.objects,project.objects);
  return linked;
}

const accents=[
  at('kit-palace','porch-west',10.1,16.1,{label:'门前宫灯',bright:3,dim:6}),
  at('kit-palace','porch-east',15.4,16.1,{label:'门前宫灯',bright:3,dim:6}),
  at('se-l4-song-screen-altar','lobby-screen',18.75,5.85,{label:'门厅屏风'}),
  at('se-l4-song-woven-mat-round','f10-mat',18.75,9,{floorId:floor(10),label:'听雨轩 · 草席'}),
  at('se-l4-song-baxian-table','f20-table',18.75,9,{floorId:floor(20),label:'望远阁 · 茶席'}),
];

const garden=[
  rect('v4-l2-quay','avenue',[0,22.5],[52.5,28.5],{label:'临池大街',feather:true}),
  rect('se-l2-song-interior-brick-floor','west-path',[10.5,16.5],[15,22.5],{label:'西阁甬道'}),
  rect('se-l2-song-interior-brick-floor','east-path',[37.5,16.5],[42,22.5],{label:'东阁甬道'}),
  {preset:'L2-04',id:'pool',label:'半月池',points:[[25.4,5.9],[27.2,6.3],[28.45,8.3],[28.2,10.6],
    [28.6,12.4],[27.6,14.15],[26.1,15.1],[24.5,14.1],[23.9,12.5],[24.35,10.25],[23.9,8.1]]},
  at('kit-rock','pool-rock-a',24.25,7.55), at('kit-rock','pool-rock-b',28.15,13.75),
  at('kit-reeds','reeds-a',27.9,7.3),at('kit-reeds','reeds-b',24.55,13.5),
  at('kit-flowers','pool-flowers',26.15,15.75),
  at('L4-04A','garden-north',26.25,3.1),
  ...[[5,19.75],[19.45,20.15],[33.35,19.75],[47.2,20.1],[7.5,2.3],[44.8,2.4]]
    .map(([x,y],i)=>at('L4-04A','garden-tree-'+i,x,y)),
  ...[[3.2,18.2],[7.25,20.45],[17.6,19.1],[21.7,20.6],[31.25,20.95],[35.45,18.8],[45,20.7],[49.1,19.2],
    [2.5,2.75],[14.15,2.25],[38.2,2.8],[48,2.35],[4.25,30.1],[48,30.05]]
    .map(([x,y],i)=>at('L4-04D','hedge-'+i,x,y)),
  ...[[8.8,20.3],[21.45,19.45],[31.2,19.8],[43.75,20.65],[6.5,29.85],[46,30.05]]
    .map(([x,y],i)=>at('kit-flowers','flowers-'+i,x,y)),
  at('kit-palace','road-light-a',23.25,21.6,{label:'临池街灯'}),
  at('kit-palace','road-light-b',29.25,21.6,{label:'临池街灯'}),
  at('spawn','arrival',26.25,24.75,{label:'临池大街 · 两阁之间',radius:4.5}),
];

async function makeProject() {
  let p=buildFloors(await buildPrefabProject({...header,surface:'L2-01',placements:architecture}));
  const extra=await buildPrefabProject({...header,floors:p.floors,placements:[...accents,...garden]});
  p.images=[...new Map([...p.images,...extra.images].map(a=>[a.id,a])).values()];
  p.objects=p.objects.filter(o=>o.id!=='rail');
  p.objects.push(...extra.objects.slice(0,accents.length).map(o=>({...o,buildingId:'hall'})));
  const requests=[
    {action:'sample',blueprintId,instanceId:'tower-west',name:'临池阁 · 二十层',instanceName:'西阁',
      tags:['宋风','高楼','带回廊','折返梯'],linkOriginal:true,points:rectangle([2.25,3.75],[23.25,17.25]),
      anchor:[3,4.5],entrance:[12.75,13.5]},
    {action:'place',blueprintId,version:1,instanceId:'tower-east',name:'东阁',batchId:'pair',
      anchor:[mirror(3),4.5],linked:true,mirror:true},
  ];
  const request={action:'batch',requests};
  const {preview}=bp(p,request);
  assert.ok(preview.ok);
  p=bp(p,{...request,confirm:preview.token}).project;
  p.instances.find(i=>i.id==='tower-east').name='东阁';
  p.objects.push(...extra.objects.slice(accents.length));
  return validateProject(copy(p));
}

// Check the compiled map. Every gallery has an operable closed door, and
// every study has an open inner door. Test both towers from the same spawn.
function walkthrough(map,instance) {
  const authority=createMovementAuthority(()=>map);
  function walk(points,n,featureStates={}) {
    const [x,y]=points[0], token={id:'probe',actorId:'hero',placement:'map',x,y,floorId:floor(n),
      diameterMeters:1,elevationMeters:(n-1)*3};
    const scene={id:'trial',mapPackage:{id:map.id,version:map.version},tokens:[token],featureStates,sceneEvents:[]};
    const world={activeSceneId:scene.id,scenes:[scene],actors:[]};
    const waypoints=points.slice(1).map(([x,y])=>({x,y,elevationMeters:token.elevationMeters}));
    return authority({state:{preferences:{worldV2:world}},world,scene,token,origin:token,waypoints,
      capabilities:{canMove:true},includeSegments:true});
  }
  const x=instance.mirror?mirror:v=>v;
  const pick=(n,id)=>instance.mapping[member(n,id)];
  const spawn=map.spawnPoints[0], gateX=x(12.75);
  const path=[[spawn.x,spawn.y],[gateX,spawn.y],[gateX,14.25],[gateX,12.75],[gateX,11.25]];
  for (let n=1;n<=20;n++) {
    const door=pick(n,'gate');
    const gallery=[[gateX,11.25],[gateX,14.25],[gateX,11.25]];
    assert.equal(walk(gallery,n).valid,false);
    assert.ok(walk(gallery,n,{[door]:{open:true}}).valid);
    assert.ok(walk([[gateX,11.25],[gateX,9.75],[x(17.25),9.75],[gateX,9.75],[gateX,11.25]],n).valid);
    if (n===20) break;
    const step=map.portals.find(p=>p.stairFeatureId===pick(n,'stairs'));
    assert.equal(step.bidirectional,true);
    assert.equal(step.floorId,floor(n));
    assert.equal(step.targetFloorId,floor(n+1));
    assert.equal(step.widthMeters,2.25);
    path.push([step.x,step.y],[step.targetX,step.targetY]);
  }
  path.push([gateX,6.75],[gateX,12.75],[gateX,14.25]);
  const gates={[pick(1,'gate')]:{open:true},[pick(20,'gate')]:{open:true}};
  const trip=(points,from,to)=>{
    const result=walk(points,from,gates);
    assert.ok(result.valid,instance.name+' '+from+'F → '+to+'F '+result.reason);
    const last=result.supportedRoute.at(-1);
    assert.equal(last.floorId,floor(to));
    assert.deepEqual([last.x,last.y],points.at(-1));
    assert.equal(last.elevationMeters,(to-1)*3);
    const passed=[...new Set(result.supportedRoute.map(p=>p.floorId))];
    assert.deepEqual(passed,Array.from({length:20},(_,k)=>floor(from+k*Math.sign(to-from))));
    return {valid:true,floors:passed,destination:last};
  };
  return {name:instance.name,id:instance.id,mirror:instance.mirror,
    tested:{closedDoors:20,openDoors:20,innerRooms:20,bidirectionalStairs:19},
    openForTrip:Object.keys(gates),waypointsMeters:path,up:trip(path,1,20),down:trip([...path].reverse(),20,1)};
}

// Reimport the exported bundle into a blank street containing only a spawn.
// The dependency closure has to supply the other nineteen floors.
async function blueprintTrial(project,towers,bundle) {
  const target={...header,format:'rpgmap-project',schemaVersion:1,objects:project.objects.filter(o=>o.kind==='spawn')};
  const imported=bp(target,{action:'import',bundle:copy(bundle)}).project;
  const solo=bp(imported,{action:'place',blueprintId,anchor:[3,4.5],instanceId:'trial',
    batchId:'placement',version:1}).project;
  const isolated=await inspectProject(solo);
  assert.equal(isolated.counts.checked,19);
  assert.equal(isolated.counts.floors,20);
  assert.equal(isolated.issues.length,0);

  // Prove the two instances follow the same design without publishing v2 into
  // the delivered project. A one-cell correction on 9F and 10F must mirror.
  const draft=bp(project,{action:'checkout',blueprintId}).project;
  for (const o of draft.objects) if (o.kind==='stair' && [floor(9),floor(10)].includes(levelOf(o))) {
    o.start[0]+=1.5;
    o.end[0]+=1.5;
  }
  const release=bp(project,{action:'publish',blueprintId,checkout:draft}).project;
  const request={action:'update',blueprintId};
  const {preview}=await studio({project:release,request});
  assert.ok(preview.ok);
  const linked=await studio({project:release,request:{...request,confirm:preview.token}});
  assert.equal(linked.report.summary.eligible,2);
  assert.equal(linked.report.changed,4);
  assert.equal(linked.check.counts.checked,38);
  assert.equal(linked.check.issues.length,0);
  for (const i of towers) for (const n of [9,10]) {
    const id=i.mapping[member(n,'stairs')];
    const before=project.objects.find(o=>o.id===id), after=linked.project.objects.find(o=>o.id===id);
    for (const endpoint of ['start','end']) {
      assert.equal(after[endpoint][0]-before[endpoint][0],i.mirror?-1.5:1.5);
      assert.equal(after[endpoint][1],before[endpoint][1]);
    }
  }
  return {reimport:isolated.counts,updateTrial:{saved:false,floors:[9,10],lateralShiftMeters:[1.5,-1.5],
    ...linked.report.summary,changedStairs:linked.report.changed,verifiedStairs:linked.check.counts.checked}};
}

export async function towersExample() {
  const project=await makeProject();
  const check=await inspectProject(project);
  assert.equal(check.issues.length,0,text(check.issues.slice(0,5)));
  assert.equal(check.counts.checked,38);
  const {bundle}=bp(project,{action:'export',blueprintId,version:1});
  assert.equal(bundle.blueprints.length,2);
  const bytes=await buildProjectArchive(project);
  const {manifest,data,files,svg,fingerprint}=inspectMapArchive(bytes);
  assert.equal(manifest.composition?.schema,1);
  const validation=validateMapSource({data,svg,assets:files,options:{minPartySlots:6}});
  assert.ok(validation.ok,text(validation.errors.slice(0,5)));
  const map=prepareMapPackage({...data,svg});
  assert.equal(map.portals.length,38);
  assert.equal(map.floors.length,21);
  assert.equal(map.floors.at(-1).isRoof,true);
  assert.equal(map.lights.length,86);
  assert.equal(map.spawnPoints.length,1);
  assert.equal(map.features.filter(f=>f.category==='door').length,80);
  const towers=project.instances.filter(i=>i.blueprintId===blueprintId);
  assert.equal(towers.length,2);
  assert.equal(project.instances.filter(i=>i.blueprintId===standard).length,38);
  const routes=towers.map(i=>walkthrough(map,i));
  const trial=await blueprintTrial(project,towers,bundle);
  const archiveName=project.id+'-'+project.version+'.rpgmap';
  const report={
    ok:true,identity:{name:project.name,id:project.id,version:project.version,fingerprint},
    files:{project:EDITOR_PROJECT_FILE,archive:archiveName,blueprint:'twin-towers.blueprint.json',source:'map-source.json'},
    entry:'从临池大街沿青砖甬道北行，打开南廊铜环门。西阁进门后左转，东阁进门后右转。每层在梯口横移两格，沿相邻梯段折返上楼。顶层可开门进入回廊。',
    landmarks:['1F · 门厅屏风','10F · 听雨轩草席','20F · 望远阁茶席'],
    editor:{counts:check.counts,issues:check.issues},
    blueprints:{id:blueprintId,version:bundle.version,dependency:standard,wholeTowers:2,linkedFloors:38,
      ...trial},
    validation,routes,method:'编辑器工程检查、地图包校验和 1 米棋子移动规则实测，不含浏览器画面或性能测试。'
  };
  assert.ok(JSON.stringify(project)===JSON.stringify(await makeProject()),'两次生成的工程内容或编号不一致。');
  return {project,bytes,bundle,report};
}

export async function exportTowersExample(out) {
  if (!out?.trim()) throw Error('请用 --out 指定新的空目录。');
  const path=resolve(out);
  await mkdir(path,{recursive:true});
  if ((await readdir(path)).length) throw Error('目标目录已含文件，请使用 --out 指定新的空目录。');
  const {project,bytes,bundle,report}=await towersExample();
  const write=(name,data)=>writeFile(join(path,name),data,{flag:'wx'});
  const document=JSON.stringify(project);
  await write(report.files.project,document);
  await write(report.files.source,text({...projectMapSource(project),editorProject:editorProjectReference(document)}));
  const source=await buildStandardMapFromSource(path);
  const checked=validateMapSource(source);
  assert.ok(checked.ok,text(checked.errors.slice(0,5)));
  assert.equal(inspectMapArchive(buildMapArchive(source)).fingerprint,report.identity.fingerprint);
  await write(report.files.archive,bytes);
  await write(report.files.blueprint,JSON.stringify(bundle));
  await write('report.json',text(report));
  return report;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {values:{out,check}}=parseArgs({options:{out:{type:'string'},check:{type:'boolean'}}});
  if (Boolean(check)===(out!==undefined)) throw Error('请选择 --check，或用 --out 指定新的空目录。');
  const report=check?(await towersExample()).report:await exportTowersExample(out);
  console.log(text({ok:true,saved:!check,identity:report.identity,
    counts:report.editor.counts,validatedRoutes:report.routes.length}));
}
