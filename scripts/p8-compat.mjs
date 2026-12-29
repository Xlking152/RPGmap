// Historical acceptance needs a full checkout including the v4.3.0 tag.
// No production directory, downloaded release, managed credentials or Git worktree is used.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { active, checkout, operation as op, pin, startHost, switchHost, worldOf } from './p8-compat-host.mjs';

const invoke=(program,args,input)=>execFileSync(program,args,{input,cwd:checkout,maxBuffer:64*1024*1024,windowsHide:true});
const version='v4.3.0';
const commit=invoke('git',['rev-parse',version+'^{commit}']).toString().trim();
assert.equal(commit,'6b4b20d5666bbaef5fde97dc54dcdafe69a2a191');
const fixture=file=>invoke('git',['show',commit+':resources/bundled-maps/'+file]);
const tavern=fixture('边境酒馆旅店-1.0.1.rpgmap');
const city=fixture('北宋兰州城-1.3.0.rpgmap');
const door='tavern-main-door',actorId='legacy-scout',tokenId='legacy-token';
const digest=data=>createHash('sha256').update(data).digest('hex');
async function signature(directory) {
  const entries=await readdir(directory,{recursive:true,withFileTypes:true});
  const files=entries.filter(v=>v.isFile()).map(v=>join(v.parentPath,v.name)).sort();
  const hash=createHash('sha256');
  for(const file of files) hash.update(file.slice(directory.length)).update(digest(await readFile(file)));
  return hash.digest('hex');
}
const parent=join(checkout,'output','p8-compat-myb');
await mkdir(parent,{recursive:true});
const run=await mkdtemp(join(parent,'accept-'));
const source=join(run,'v430'), old=join(run,'original'), copy=join(run,'upgrade');
const legacy=file=>import(pathToFileURL(join(source,file)));
const report={version,commit,node:process.version,tavern:digest(tavern),city:digest(city),cases:[]};
const pinScene=scene=>({map:pin(scene.mapPackage),door:scene.featureStates[door]?.open,
  tokens:scene.tokens.map(({id,x,y,floorId,actorId})=>({id,x,y,floorId,actorId})),
  events:scene.sceneEvents.map(({id,type,floorSlabHits})=>({id,type,floorSlabHits}))});
const check=(name,result)=>{report.cases.push({name,...result});console.error('ok',name)};
let host;
try {
  await mkdir(source);
  const tar=invoke('git',['archive','--format=tar',commit,'--','src','package.json','deployment/local-server','mcp','packs','scripts']);
  invoke('tar',['-xf','-','-C',source],tar);
  assert.equal(JSON.parse(await readFile(join(source,'package.json'))).version,'4.3.0');
  const {createDefaultActor}=await legacy('src/actor/model.js');
  const {pf1eRuleset}=await legacy('src/rulesets/pf1e/index.js');
  const {commitProgressiveDamageEvent}=await legacy('src/engine/state.js');
  const {exportRuntimeState}=await legacy('src/engine/runtime-state.js');
  const {exportContentArchive}=await legacy('src/content/archive.js');
  host=await startHost(old,{source});
  const map=await host.manage('maps',tavern);
  const region=await host.manage('maps',city);
  const name='旧团实测',ruleset=pin(pf1eRuleset);
  const world=await host.manage('worlds',{name,ruleset,mapPackage:pin(map)});
  const cityWorld=await host.manage('worlds',{name:'旧兰州',ruleset,mapPackage:pin(region)});
  const cityScenes=(await host.manage('catalog')).worlds.find(v=>v.id===cityWorld.id).scenes;
  assert.ok(cityScenes.length>=2);
  host=await switchHost(host,old,world.id,{source});
  let gm=await host.connect(), snap=await gm.snapshot();
  const sceneId=active(snap).id;
  const data=await host.request('/api/packages/maps/'+map.id+'/'+map.version);
  const blast=commitProgressiveDamageEvent(active(snap),{id:'legacy',shape:'circle',origin:{x:18,y:15.5},radius:.5,
    sourceFloorId:'L4-2',zRange:[3,6],damageAmount:45,destructionEnabled:true,destructionMode:'obliterate'},data.features,['prop'],data);
  assert.equal(blast.state.sceneEvents[0].floorSlabHits.length,1);
  const actor=createDefaultActor({id:actorId,name:'旧团斥候',type:'pc',ruleset:pf1eRuleset});
  const token={id:tokenId,actorId,actorLink:true,actorDelta:null,placement:'map',x:18.15,y:22.55,
    floorId:'L4-1',featureId:null,diameterMeters:1,rotation:0,elevationMeters:0,effects:[],controllerUserIds:[],
    visibility:{mode:'public',userIds:[]},vision:{enabled:false},locked:false,showName:true};
  await gm.apply(op('actor.upsert',{actor}),op('token.upsert',{sceneId,token}));
  const damage=await gm.apply(op('scene.content.replace',{sceneId,expectedSceneEvents:[],sceneEvents:blast.state.sceneEvents}));
  const player=await host.connect({claimCode:await gm.claim(actorId)});
  const login=player.login;
  assert.ok(login?.authToken&&login?.userId);
  assert.equal((await host.tool('use_door',{featureId:door,action:'open'})).status,'committed');
  snap=await gm.snapshot();
  const expected=pinScene(active(snap));
  assert.equal(expected.door,true);
  assert.equal(expected.tokens[0].x,18.15);
  assert.equal(expected.tokens[0].y,22.55);
  const backup=await host.manage('worlds/backup',{worldId:world.id});
  const prepared=exportRuntimeState(snap.state,{mapPackage:data,ruleset:pf1eRuleset});
  const blob=await exportContentArchive(prepared,{get:async()=>assert.fail('unexpected old blob')});
  const zip=Buffer.from(await blob.arrayBuffer());
  const patch=gm.captures.find(c=>c.operationId===damage.operationId);
  assert.ok(patch?.changeBytes>2);
  check('4.3.0 写入旧楼板破坏、离格棋子、玩家凭据、MCP 门和恢复点',{zipBytes:zip.length,patch});
  await host.stop();
  const original=await signature(old);
  await cp(old,copy,{recursive:true});
  host=await startHost(copy);
  gm=await host.connect();
  assert.deepEqual(pinScene(active(await gm.snapshot())),expected);
  const rejoined=await host.connect(login);
  assert.equal(active(await rejoined.snapshot()).id,sceneId);
  assert.equal((await host.tool('get_map_state')).worldId,world.id);
  check('当前宿主读取旧世界和玩家凭据',{});
  const {id:imported}=await host.manage('worlds/import',zip,{zip:true});
  assert.notEqual(imported,world.id);
  assert.equal((await host.tool('use_door',{featureId:door,action:'close'})).status,'committed');
  assert.equal(active(await gm.snapshot()).featureStates[door]?.open??false,false);
  await host.manage('worlds/restore',{worldId:world.id,backupId:'missing-backup'},{error:'backup_not_found'});
  assert.equal(active(await gm.snapshot()).featureStates[door]?.open??false,false);
  await host.manage('worlds/restore',{worldId:world.id,backupId:backup.id});
  await host.stop();
  host=await startHost(copy);
  assert.deepEqual(pinScene(active(await(await host.connect()).snapshot())),expected);
  await host.connect(login);
  check('无效恢复点被拒绝，恢复 4.3.0 快照与原玩家权限',{});
  host=await switchHost(host,copy,imported);
  assert.deepEqual(pinScene(active(await(await host.connect()).snapshot())),expected);
  check('旧版 ZIP 导入到独立世界',{});
  host=await switchHost(host,copy,cityWorld.id);
  const cityState=worldOf(await(await host.connect()).snapshot());
  assert.deepEqual(cityState.scenes.map(v=>({id:v.id,mapPackage:pin(v.mapPackage)})),cityScenes);
  await host.manage('maps?id='+region.id+'&version='+region.version,undefined,{method:'DELETE',error:'map_package_in_use'});
  check('兰州城 1.3.0 区域图和子场景，旧团仍引用时禁止卸载',{count:cityScenes.length});
  const baseline=join(checkout,'artifact','baseline370','artifact','desktop-stage','resources','bundled-maps');
  for(const file of ['FrontierTavernInn-1.0.0.rpgmap','Lanzhou-1.2.0.rpgmap']){
    let bytes;
    try {bytes=await readFile(join(baseline,file))}
    catch(e){if(e.code!=='ENOENT')throw e;check(file,{skipped:'本地无历史夹具'});continue}
    const historical=await host.manage('maps',bytes);
    const legacyWorld=await host.manage('worlds',{name:'历史 '+file,ruleset,mapPackage:pin(historical)});
    host=await switchHost(host,copy,legacyWorld.id);
    const opened=worldOf(await(await host.connect()).snapshot());
    assert.equal(opened.id,legacyWorld.id);
    assert.equal(opened.scenes[0].mapPackage.version,historical.version);
    check(file,{sha256:digest(bytes),scenes:opened.scenes.length});
  }
  await host.stop();
  assert.equal(await signature(old),original);
  const rollback=join(run,'rollback');
  await cp(old,rollback,{recursive:true});
  host=await startHost(rollback,{source});
  assert.deepEqual(pinScene(active(await(await host.connect()).snapshot())),expected);
  await host.connect(login);
  assert.equal(await signature(old),original);
  check('升级前副本零改动，4.3.0 原宿主重开该副本及玩家身份',{});
  console.log(JSON.stringify(report,null,2));
} finally {
  await host?.stop();
  if(dirname(await realpath(run))===await realpath(parent))await rm(run,{recursive:true,force:true,maxRetries:4});
}
