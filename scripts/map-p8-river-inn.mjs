// River Inn is an editor recipe, never a ninth bundled map. The receiving
// install gets only the archive emitted by the sender's installed editor.
import assert from 'node:assert/strict';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { decorate, streetProject } from './map-blueprints-sample.mjs';
import { buildPrefabProject } from './map-prefabs.mjs';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { brushPoints, checkStroke, wallSegments } from '../src/map-editor/brush.js';
import { newProject, rectangle, validateProject } from '../src/map-editor/project.js';

const grid={cols:112,rows:48,meters:1};
const box=(x,y,w,h)=>rectangle([x,y],[x+w,y+h]);
const get=(p,id)=>p.objects.find(o=>o.id===id);
const cabin=anchor=>({action:'place',blueprintId:'guest',version:1,instanceId:'annex',
  batchId:'annex-batch',turn:1,anchor});
function commit(project,requests) {
  const r={action:'batch',requests};
  const {preview,report}=blueprintRequest(project,r);
  assert.ok(preview.ok&&!report.conflicts.length,JSON.stringify({seams:preview.seams,conflicts:report.conflicts}));
  return blueprintRequest(project,{...r,confirm:preview.token}).project;
}

function sketch(shape,stroke) {
  const points=brushPoints(shape,stroke,grid,{tolerance:.1});
  checkStroke(points,grid,true);
  return points;
}

async function guestRoom(header) {
  const seed=streetProject('inn');
  const outline=sketch('polygon',box(3.2,3.2,9.6,9.6));
  const stone=wallSegments(outline,'stone',.25).map((wall,i)=>({
    ...wall,id:'hall-'+['north','east','south','west'][i],buildingId:'inn',
    // Preserve the host direction used by the street kit for door offsets.
    ...(i>=2&&{start:wall.end,end:wall.start}),
  }));
  const inside=seed.objects.filter(o=>o.kind!=='wall'||o.id.startsWith('loft-')).map(o=>{
    if(o.id==='loft') return {...o,points:box(3,3,10,13)};
    if(o.id==='guest-bed') return {...o,floorId:'upper'};
    return o;
  });
  const room=await decorate({...header,objects:[...stone,...inside]});
  const upstairs=['gate','shutter'].map(id=>({...get(room,id),id:'upper-'+id,
    wallId:'loft-south',floorId:'upper',label:id==='gate'?'客房门':'客房窗'}));
  return {...room,objects:[...room.objects,...upstairs]};
}

async function shop() {
  const p=await decorate(streetProject('shop'));
  const r=blueprintRequest(p,{action:'sample',blueprintId:'bp-shop',name:'杏林药铺',
    ids:p.objects.map(o=>o.id),anchor:[2,2],entrance:[8.5,12.8],boundary:'expand'});
  return blueprintRequest(r.project,{action:'export',blueprintId:'bp-shop',version:1}).bundle;
}

export async function riverInnProject() {
  const header={id:'editor-p8-river-inn',name:'河边旅店',grid,theme:'song-east',
    floors:[{id:'L4-1',n:1,height:3},{id:'upper',n:2,height:3}]};
  const blank={...newProject(),...header};
  const room=await guestRoom(blank);
  const features=await buildPrefabProject({...header,surface:'L2-01',placements:[
    {id:'hearth',preset:'kit-coals',at:[4.5,5],label:'厅中篝火',buildingId:'inn'},
    {id:'bedside',preset:'kit-palace',at:[4,6.5],label:'床头灯',buildingId:'inn',floorId:'upper'},
    {id:'street',preset:'v4-l2-quay',points:box(2,17,40,5),label:'沿河街'},
    {id:'street-lamp',preset:'kit-palace',at:[13.5,17.5],label:'临街灯'},
    {id:'bank',preset:'kit-marsh',points:box(48,28,19,10),label:'泥岸'},
    {id:'paving',preset:'v4-l2-quay',points:box(46,31,22,4),label:'岸上石板路'},
    {id:'pond',preset:'L2-04',label:'河湾',points:sketch('freehand',
      [[2,28],[5,27],[18,27],[26,29],[34,27],[42,31],[37,36],[20,34],[12,35],[3,35],[1,31]])},
    {id:'bridge',preset:'L4-03B',points:box(7,25,3,12),tileAngle:90,textureMode:'cover',label:'石桥'},
    {id:'oak',preset:'L4-04A',points:box(84,28,6,6),trunk:1,label:'岸边树'},
    {id:'table',preset:'se-l4-song-baxian-table',points:box(86,39,4,4),label:'茶桌'},
    {id:'arrival',preset:'spawn',at:[8.5,40.5],radius:2.5,label:'桥南'},
  ]});
  const hill={id:'hill',kind:'ground',terrain:'hill',label:'观河丘',elevation:3,
    points:sketch('freehand',[[71,28],[74,26],[77,27],[78,26],[81,29],[80,33],[77,35],[73,34],[70,31]])};
  const suite=[...room.objects,...features.objects.filter(o=>o.buildingId==='inn')];
  const p=validateProject({...blank,finishes:features.finishes,
    images:[...new Map([...room.images,...features.images].map(image=>[image.id,image])).values()],
    objects:[...suite,...features.objects.filter(o=>!o.buildingId),hill]});
  return commit(p,[
    {action:'import',bundle:await shop()},
    {action:'sample',blueprintId:'guest',name:'河边旅店客房',ids:suite.map(o=>o.id),
      anchor:[2,2],entrance:[8.5,12.8],boundary:'expand',linkOriginal:true,instanceId:'guest201'},
    {action:'place',blueprintId:'guest',version:1,batchId:'guest',count:2,columns:2,step:[12,0],anchor:[14,2]},
    {action:'sample',blueprintId:'block',name:'沿河街段',points:box(2,2,40,21),anchor:[2,2],
      boundary:'expand',linkOriginal:true,instanceId:'west'},
    {action:'place',blueprintId:'block',version:1,instanceId:'east',anchor:[46,2]},
    {action:'replace',instanceId:'east',buildingIndex:2,blueprintId:'bp-shop',version:1,mode:'full'},
    cabin([103,3]),
  ]);
}

// Same editor batch and stable local IDs. Reposition the entire rotated
// building after reopening the saved project, without a second duplicate.
export function moveRiverAnnex(project) {
  const moved=commit(project,riverMoveRequest().requests);
  verifyRiverMove(project,moved);
  return moved;
}

export const riverMoveRequest=()=>({action:'batch',requests:[cabin([105,4])]});

export function verifyRiverMove(project,moved) {
  assert.notDeepEqual(get(moved,'annex-stairs').start,get(project,'annex-stairs').start);
  assert.deepEqual(get(moved,'annex-stairs').start,[96.5,12.5]);
  assert.deepEqual(moved.objects.map(o=>o.id).sort(),project.objects.map(o=>o.id).sort());
  const fixed=p=>p.objects.filter(o=>!o.id.startsWith('annex-'));
  assert.deepEqual(fixed(moved),fixed(project));
}

// Executed both against the local studio and over the installed editor's
// authenticated /studio endpoint. No tokens or events go into the archive.
export async function riverTrial(request) {
  const step=(action,point,id)=>({action,point,id,floorId:'L4-1',token:'probe-0',free:true});
  const walk=(x,y)=>step('walk',[x,y]);
  const route=[walk(8.5,31.5),walk(8.5,23.5),walk(5.5,13.5),step('toggle',null,'shutter'),
    walk(8.5,13.5),step('toggle',null,'gate'),walk(8.5,10.5),walk(10.5,10.5),walk(10.5,6.5)];
  const trial=(steps,token='probe-0')=>request({action:'trial',steps,token});
  const upstairs=await trial(route),street=await trial(route,'probe-1');
  assert.equal(upstairs.tokens.length,6);
  assert.deepEqual(upstairs.tokens,street.tokens);
  assert.deepEqual([upstairs.floorId,street.floorId],['upper','L4-1']);
  assert.deepEqual(upstairs.tokens.map(t=>t.floorId),['upper',...Array(5).fill('L4-1')]);
  assert.ok(upstairs.open.shutter&&upstairs.open.gate);
  assert.ok(upstairs.los?.length&&street.los?.length);
  assert.notDeepEqual(upstairs.los,street.los);
  assert.ok(upstairs.lights.length&&street.lights.length);
  const damage=[...route,{...step('blast',[3.2,10]),radius:2}];
  const damaged=await trial(damage);
  assert.ok(damaged.damage['hall-west']?.length);
  const repaired=await trial([...damage,step('restore',null,'hall-west')]);
  assert.equal(repaired.damage['hall-west'],undefined);
  assert.deepEqual(repaired.tokens,upstairs.tokens);
  assert.ok(repaired.open.gate&&repaired.open.shutter);
  assert.deepEqual(repaired.damage.loft,damaged.damage.loft);
  return {steps:route.length,party:upstairs.tokens.length,arrival:upstairs.tokens[0],
    groundLights:street.lights.length,upperLights:upstairs.lights.length,
    damaged:'hall-west',repairEvents:repaired.events};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {values:{out}}=parseArgs({options:{out:{type:'string'}}});
  assert.ok(out,'Use --out DIR');
  const folder=resolve(out);
  await mkdir(folder,{recursive:true});
  assert.deepEqual(await readdir(folder),[],'Use an empty folder');
  const {studioRequest}=await import('../src/map-editor/rehearsal.js');
  const {buildProjectArchive}=await import('../src/map-editor/export.js');
  const initial=await riverInnProject(),project=moveRiverAnnex(initial);
  const report=await riverTrial(request=>studioRequest({project,request}));
  const save=(name,bytes)=>writeFile(join(folder,name),bytes,{flag:'wx'});
  await save('original.rpgmap-project.json',JSON.stringify(initial));
  await save('moved.rpgmap-project.json',JSON.stringify(project));
  await save('river-inn.rpgmap',await buildProjectArchive(project));
  console.log(JSON.stringify(report));
}
