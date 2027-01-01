import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const json=p=>JSON.parse(fs.readFileSync(p));
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const save=(p,obj)=>fs.writeFileSync(p,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
import {roads,navigator} from './routes.mjs';
import {inspectRegionBundleArchive,registerRegionBundleScenes} from '../../src/packages/map-archive.js';
import {buildLazyTemplateInstanceScene,validatePortalUse,planTemplateInstanceExit,isTemplateInstanceDirty} from '../../src/engine/portals.js';
import {walkingRoute} from '../../src/movement/support-route.js';
import {deriveSceneState} from '../../src/engine/state.js';
const dir=process.argv[2];
const studio=process.argv[4]==='--studio';
const recipe=studio?json(import.meta.dirname+'/../../maps/studio/lanzhou-region/routes.json'):null;
const receipt=studio?(await import('../development-maps.mjs')).town:json(dir+'/receipt.json');
const file=dir+'/'+(studio?receipt.filename:receipt.archivePath);
assert.equal(hash(file),receipt.sha256);
const pkg=inspectRegionBundleArchive(fs.readFileSync(file));
assert.equal(pkg.fingerprint,receipt.fingerprint);
import {prepareMapPackage} from '../../src/map-package/contract.js';
const prepared=new Map();
function data(k){
 if(!prepared.has(k)){
   const s=pkg.scenes.get(k);
   prepared.set(k,prepareMapPackage({...s.data,svg:s.svg}));
 }
 return prepared.get(k);
}
const {world}=registerRegionBundleScenes({scenes:[],actors:[]},pkg,{activateSceneKey:'overview'});
const cap=data('capital'),hub=data('district-hub'),street=recipe?.targets??json(dir+'/targets.json');
const coord=p=>[p.x,p.y],point=([x,y])=>({x,y});
const spawn=(m,id)=>m.spawnPoints.find(p=>p.id===id);
const failures=[],records=[],gates=[];
function check(v,id){if(!v)failures.push(id);return !!v}
const targets=street.flatMap(r=>r.service?[r,{...r,...r.service,building:r.id,route:[...r.route].reverse()}]:[r]);
const route=roads(cap,targets);
assert(!cap.features.some(f=>f.enterable||f.capabilities?.enterable),'仍可抽象入楼');
const open=navigator(cap),closed=navigator(cap,cap.navigation.gateways.map(g=>g.featureId));
for(const {featureId,polygon:p} of cap.navigation.gateways){
 const mid=(i,j)=>p[i].map((x,k)=>(x+p[j][k])/2);
 const a=mid(0,1),b=mid(2,3);
 gates.push({featureId,a,b,through:check(open.both(a,b),featureId+' 开启'),blocked:check(!closed.inspect(a,b).valid&&!closed.inspect(b,a).valid,featureId+' 关闭')});
}
const origins=route.targets.slice(0,4);
for(const s of origins)check(s.route,s.id);
const via=(nav,path)=>path.every((p,i)=>!i||nav.both(path[i-1],p));
const passages=[];
for(const key of ['capital','district-hub','overview']){
 const m=data(key),nav=navigator(m),scene=world.scenes.find(s=>s.sceneKey===key);
 for(const portal of m.portals){
  const id=portal.id,pt=coord(portal);
  const allow=(e,u,p=coord(e),map=m)=>validatePortalUse({portal:e,mapPackage:map,userId:u,tokens:[{id:'pc',controllerUserIds:['owner'],floorId:'L4-1',...point(p)}]}).valid;
  check(allow(portal,'owner')&&!allow(portal,'stranger')&&!allow(portal,'owner',[0,0]),id+' 权限');
  if(!portal.instanceKey){
   const other=data(portal.targetSceneKey),goal=coord(spawn(other,portal.targetSpawnPointId));
   passages.push({id,from:key,pt,to:portal.targetSceneKey,goal,valid:check(nav.both(pt,pt)&&navigator(other).both(goal,goal),id)});
   continue;
  }
  const t=data(portal.templateSceneKey),item=targets.find(x=>x.entry===id);
  const source=item?route.targets.find(q=>q.id===item.id).route:[[18,21],[18,17],...(portal.id==='south-west'?[[19,15]]:[]),pt];
  const before=failures.length;
  check(source&&via(nav,source),id+' 外部');
  const house=buildLazyTemplateInstanceScene({world,sourceScene:scene,sourceMap:m,portal,templateMapPackage:t});
  const door=house.dynamicPortals.find(e=>e.id==='return-'+id);
  const to=coord(spawn(t,portal.targetSpawnPointId));
  check(door&&door.targetSceneId===scene.id&&door.targetX===portal.x&&door.targetY===portal.y&&allow(door,'owner',to,t)&&!allow(door,'other',to,t),id+' 回程');
  const inner=navigator(t),path=[to,...(item?.route||[[10,10],[10,5]])];
  check(via(inner,path),id+' 内部');
  const stair=t.portals.find(p=>p.stair);
  let flight;
  if(stair){
   const pts=[[10.5,9.5],[10.5,11.5],[12.5,11.5],[10.5,11.5],[10.5,9.5],[8.5,9.5],[8.5,12.5],[10.5,12.5]];
   const res=walkingRoute(t,deriveSceneState([]),{...point(to),elevationMeters:0},pts.map(point),'L4-1',1);
   flight=res.waypoints;
   check(flight?.map(w=>w.floorId).join(',')==='L4-1,L4-2,L4-2,L4-2,L4-1,L4-1,L4-1,L4-1',id+' 跨层');
  }
  check(planTemplateInstanceExit({world,leavingScene:house}).recycled,id+' 清空户');
  const changes={fields:[{id:'test'}],objects:[{id:'box'}],fog:{exploredByParty:{a:{}}},settings:{ambientMode:'dark'},lights:[],featureStates:{wall:{open:true}},markers:[{id:'item'}],sceneEvents:[{id:'breach'}]};
  for(const [k,v] of Object.entries(changes)){
   const altered=structuredClone(house);altered[k]=v;
   check(isTemplateInstanceDirty(altered)&&!isTemplateInstanceDirty(house),id+' '+k);
  }
  records.push({id,building:item?.building??item?.id??portal.instanceKey,instance:house.instanceKey,block:item?.block??'城南坊市',point:pt,scene:portal.templateSceneKey,exit:door.id,to,source,path,flight,rooms:item?.rooms??['堂屋'],floors:t.floors.map(f=>f.id),passes:failures.length===before});
 }
}
const unique=[...new Map(records.map(r=>[r.instance,r])).values()];
const total={entries:records.length,buildings:unique.length,homes:unique.filter(r=>r.scene==='house-template').length,levels:unique.flatMap(r=>r.floors).length,rooms:unique.flatMap(r=>r.rooms).length};
const original=json(import.meta.dirname+'/../../maps/studio/lanzhou-region/routes.json').entries;
assert.equal(original.length,54);
for (const row of original) assert(street.some(t=>t.id===row.id && t.entry===row.entry),row.id);
assert.equal(new Set(street.map(r=>r.id)).size,64);
assert.equal(records.length,77);assert.equal(total.homes,20);
for(const a of street.filter(a=>a.service)){
 const pair=records.filter(t=>t.building===a.id);
 assert.equal(pair.length,2);
 assert.equal(pair[0].instance,pair[1].instance);
}
const normal=origins.flatMap(p=>records.filter(r=>r.source&&r.block!=='城南坊市').map(r=>({spawn:p.id,entry:r.id,connected:!!p.route&&r.passes})));
const tea=[[18,21],[18.5,18.5],[14.5,17.5],[8.5,17.5],[8.5,13.5],[8.5,10.5]];
check(!navigator(hub).both([16.5,10.5],[11.5,10.5]),'西茶肆不能横穿窗户');
check(via(navigator(hub),tea),'西茶肆');
check(via(navigator(data('overview')),[[18,12],[18,14],[18,18]])&&navigator(hub).both([18,21],[18,22]),'场景接缝');
const {streets}=await import('./streets.mjs');
const traffic=streets(cap);
check(traffic.bank.every(s=>!s.valid&&s.terrainCellCounts.water),'离桥不可涉水');
for(const s of traffic.samples)check(s.route,s.id);
for(const d of traffic.detours)for(const s of d.routes)check(s.route,d.featureId+' '+s.id);
for(const b of traffic.blocked)check(b.point||b.reason==='图外',b.id);
const report={traffic,tea,digest:receipt.sha256,total,normal,records,gates,passages,origins,failures};
console.log(total,normal.filter(r=>r.connected).length,failures.slice(0,20));
if(process.argv[3])save(process.argv[3],report);
assert.deepEqual(failures,[]);
