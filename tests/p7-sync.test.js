import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {completedSample,streetProject} from '../scripts/map-blueprints-sample.mjs';
import {assembleProject,buildProjectArchive} from '../src/map-editor/export.js';
import {buildMapArchive,inspectMapArchive} from '../src/packages/map-archive.js';
import {normalizeSceneLight} from '../src/vision/lighting-model.js';
import {MapPackageStore} from '../deployment/local-server/package-store.mjs';
import {createDesignSync} from '../deployment/local-server/design-sync.mjs';

const copy=value=>structuredClone(value);
const pin=({id,version,fingerprint})=>({id,version,fingerprint});
const part=(p,id)=>p.objects.find(o=>o.id===id);
const stairPositions=map=>map.portals.map(o=>o.x).sort((a,b)=>a-b);
const deskX=map=>map.features.find(o=>o.id==='table').center[0];
const table=p=>part(p,'table').points.forEach(v=>v[0]++);
const move=(p,version='1.1.0',dx=-1)=>{
  const next=copy(p);
  next.version=version;
  for(const o of next.objects.filter(o=>o.kind==='stair')) {
    o.start[0]+=dx;
    o.end[0]+=dx;
  }
  return next;
};
const actor=x=>({id:'npc',name:'守卫',placement:'map',x,y:10.5,floorId:'L4-1',diameterMeters:1,elevationMeters:0});

// Real installed archives. Only the recovery and commit boundaries are
// replaceable so failures *between* the two can be exercised deterministically.
async function setup(t,p=streetProject(),{legacy=false}={}) {
  const root=await mkdtemp(join(tmpdir(),'p7-design-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  const open=async()=>new MapPackageStore({root}).initialize();
  let maps=await open(),apply;
  const bytes=legacy?buildMapArchive(await assembleProject(p)):await buildProjectArchive(p);
  const initial=pin(await maps.install(bytes));
  const scene={id:'main',name:'街道',mapPackage:initial,sceneEvents:[],tokens:[],featureStates:{},fields:[]};
  const hooks={};
  const world={id:'district',scenes:[scene,{...copy(scene),id:'other'}],activeSceneId:scene.id};
  const snap={revision:3,state:{preferences:{worldV2:world}}};
  const log=[];
  function connect(){
    apply=createDesignSync({maps,backup:async id=>{
      log.push('backup');
      assert.equal(id,scene.id);
      if(hooks.backup)return hooks.backup();
      return {id:'backup-'+snap.revision,checksum:'checked'};
    },commit:async (before,after,h)=>{
      assert.equal(snap,before);
      log.push('commit');
      if(hooks.commit)await hooks.commit();
      world.scenes[0]=JSON.parse(JSON.stringify(after));
      snap.revision=h.revision;
    }});
  }
  connect();
  const current=()=>world.scenes[0];
  const map=()=>maps.mapForScene(current());
  const run=(body,options)=>apply(snap,{worldId:world.id,sceneId:scene.id,...body},options);
  const request=extra=>({kind:'preview',current:pin(map()),...extra});
  const confirm=async extra=>{
    const input=request(extra),preview=await run(input);
    assert.ok(preview.confirm,JSON.stringify(preview.groups.slice(0,2)));
    const receipt=await run({...input,confirm:preview.confirm});
    return {input,preview,receipt};
  };
  return {maps:()=>maps,hooks,log,world,snap,current,initial,map,run,request,confirm,
    reopen:async()=>{maps=await open();connect()}};
}

test('P7 · 第 7 户有人占梯口，19 户先改、1 户补更。换店后按地址排序，保留柜台和无关改动',async t=>{
  const initial=await completedSample({replace:true});
  const revised=move(initial);
  table(revised);
  const c=await setup(t,initial);
  const other=copy(c.world.scenes[1]);
  const base=stairPositions(c.map());
  c.current().tokens=[actor(81.5)];
  const source=pin(await c.maps().install(await buildProjectArchive(revised)));
  const first=await c.confirm({source});
  const {preview}=first;
  assert.equal(preview.count,19);
  assert.equal(preview.skipped,1);
  assert.equal(preview.blocked,1);
  assert.equal(preview.buildings,19);
  assert.deepEqual(preview.groups[6].oldFloors,[['L4-1','upper']]);
  assert.deepEqual(preview.groups[6].nextFloors,[['L4-1','upper']]);
  assert.match(preview.groups[6].name,/第 7 栋 · 青瓦客栈/);
  assert.match(preview.groups[6].problems.join(' '),/守卫.*占用/);
  assert.match(preview.groups[13].name,/第 14 栋 · 杏林药铺/);
  assert.deepEqual(stairPositions(c.map()),base.map((x,i)=>i===6?x:x-1));
  assert.equal(deskX(c.map()),5.75);
  assert.deepEqual(c.current().tokens,[actor(81.5)]);
  c.current().tokens=[{...actor(81.5),y:19.5}];
  const second=await c.confirm({source});
  assert.equal(second.preview.count,1);
  assert.equal(second.preview.groups[0].id,preview.groups[6].id);
  assert.equal(second.preview.groups[0].name,preview.groups[6].name);
  assert.deepEqual(stairPositions(c.map()),base.map(x=>x-1));
  assert.deepEqual(c.world.scenes[1],other);
  assert.deepEqual(stairPositions(c.maps().get(c.initial)),base);
  const done=await c.run(c.request({source}));
  assert.equal(done.confirm,undefined);
  assert.equal(done.count,0);
  const {receipt:shop}=await c.confirm({source,scope:'all'});
  assert.equal(shop.objects,1);
  assert.equal(deskX(c.map()),6.75);
  await c.reopen();
  await c.confirm({undo:first.receipt.id});
  assert.equal(deskX(c.map()),6.75);
  assert.deepEqual(stairPositions(c.map()),base.map((x,i)=>i===6?x-1:x));
  assert.equal(c.log.filter(x=>x==='commit').length,4);
});

test('P7 · GM 仅勾选一组，反向撤回也检查新占位。迟交、错版、改勾选和未决法术均拒绝',async t=>{
  const initial=streetProject();
  const c=await setup(t,initial),project=move(initial);
  table(project);
  const input=c.request({project,scope:'all',groups:['stairs']});
  const before=copy(c.snap);
  const ticket=await c.run(input);
  assert.equal(ticket.count,1);
  assert.equal(ticket.groups.length,2);
  assert.deepEqual(c.snap,before);
  assert.deepEqual(c.log,[]);
  assert.equal(c.maps().list().length,1);
  const apply={...input,confirm:ticket.confirm};
  await assert.rejects(c.run(input,{authorize:()=>false}),/GM/);
  await assert.rejects(c.run({...input,worldId:'wrong'}),/GM/);
  await assert.rejects(c.run({...input,current:{...input.current,fingerprint:'bad'}}),/重新预览/);
  await assert.rejects(c.run({...input,project:{...project,version:'1.0.0'}}),/版本/);
  await assert.rejects(c.run({...input,groups:['stairs','stairs']}),/重复/);
  await assert.rejects(c.run({...apply,groups:['table']}),/重新预览/);
  c.world.resolutionBook=[{status:'pending',sceneId:'main'}];
  await assert.rejects(c.run(apply),/未决/);
  delete c.world.resolutionBook;
  c.snap.state.preferences.chatSystem={messages:[{data:{kind:'action-resolution',status:'pending'}}]};
  await assert.rejects(c.run(input),/未决/);
  delete c.snap.state.preferences.chatSystem;
  c.current().featureStates.gate={open:true};
  await assert.rejects(c.run(apply),/重新预览/);
  c.snap.revision++;
  await assert.rejects(c.run(apply),/重新预览/);
  assert.deepEqual(c.log,[]);
  const {receipt}=await c.confirm({project,scope:'all',groups:['stairs']});
  assert.equal(deskX(c.map()),5.75);
  c.current().tokens=[actor(10.5)];
  const blocked=await c.run(c.request({undo:receipt.id}));
  assert.equal(blocked.confirm,undefined);
  assert.equal(blocked.blocked,1);
  assert.deepEqual(c.current().featureStates.gate,{open:true});
  assert.deepEqual(stairPositions(c.map()),[9.5]);
});

test('P7 · 恢复点、会话和落盘失败时不开新现场。重送相同请求跨重启只返回原回执',async t=>{
  const p=streetProject(),c=await setup(t,p),input=c.request({project:move(p)});
  const ticket=await c.run(input),apply={...input,confirm:ticket.confirm};
  const before=copy(c.snap);
  c.hooks.backup=()=>null;
  await assert.rejects(c.run(apply),/恢复点/);
  assert.deepEqual(c.snap,before);
  assert.equal(c.maps().entries.size,1);
  let active=true;
  c.hooks.backup=()=>{active=false;return {id:'recovery',checksum:'ok'}};
  await assert.rejects(c.run(apply,{authorize:()=>active}),/权限/);
  assert.equal(c.maps().entries.size,1);
  delete c.hooks.backup;
  c.hooks.commit=()=>{throw Error('checkpoint failed')};
  await assert.rejects(c.run(apply),/checkpoint failed/);
  assert.deepEqual(c.snap,before);
  assert.equal(c.maps().list().length,1);
  assert.equal(c.maps().playableMaps(c.world.scenes).length,1);
  delete c.hooks.commit;
  await c.reopen();
  await assert.rejects(c.run(apply),/重新预览/);
  const {input:req,receipt}=await c.confirm({project:input.project});
  await c.reopen();
  const ops=c.log.length,again={...req,confirm:receipt.id};
  assert.deepEqual(await c.run(again),{...receipt,duplicate:true});
  assert.equal(c.log.length,ops);
  await assert.rejects(c.run({...again,scope:'all'}),/重新预览/);
  assert.equal(c.current().mapDesign.history.length,1);
  assert.equal(c.maps().playableMaps(c.world.scenes).length,2);
});

test('P7 · 已装来源或实际底图缺失时停止；同版本不同内容不能顶替已发布的修正',async t=>{
  const initial=streetProject(),project=move(initial);
  const c=await setup(t,initial);
  const source=pin(await c.maps().install(await buildProjectArchive(project)));
  const input=c.request({source}),ticket=await c.run(input);
  await assert.rejects(c.run({...input,source:{...source,fingerprint:'0'.repeat(64)}}),/指纹/);
  await assert.rejects(c.run(c.request({project:move(initial,'1.1.0',-2)})),/同一版本/);
  const svg=c.maps().file(source,'map.svg'), original=await readFile(svg);
  await writeFile(svg,'unavailable');
  await assert.rejects(c.run({...input,confirm:ticket.confirm}),/缺失/);
  assert.deepEqual(c.log,[]);
  await writeFile(svg,original);
  const receipt=await c.run({...input,confirm:ticket.confirm});
  assert.ok(receipt.id);
  assert.throws(()=>c.maps().file(receipt.after,'manifest.json'),/missing/);
});

test('P7 · 开场旧包必须逐项还原才能接收新版；不留制图工程也可以撤回',async t=>{
  const p=streetProject(),c=await setup(t,p,{legacy:true});
  const info=await c.run({kind:'list'});
  assert.equal(info.legacy,true);
  const project=move(p);
  await assert.rejects(c.run(c.request({project})),/结构记录/);
  const original=structuredClone(p);
  table(original);
  await assert.rejects(c.run(c.request({original,project})),/实际内容不符/);
  const {receipt}=await c.confirm({original:p,project});
  const h=c.current().mapDesign.history[0];
  assert.ok(h.layoutBefore);
  assert.deepEqual(h.before,c.initial);
  assert.equal(c.maps().list().length,1);
  assert.deepEqual(stairPositions(c.map()),[9.5]);
  await c.reopen();
  assert.equal((await c.run({kind:'list'})).legacy,false);
  await c.confirm({undo:receipt.id});
  assert.deepEqual(stairPositions(c.map()),[10.5]);
  assert.equal(c.current().mapDesign.history.length,2);
});

test('P7 · 按物件记住已采用版本，撤销较新修正后禁止从更早的工程误降级，独立装饰仍可选',async t=>{
  const p=streetProject(),c=await setup(t,p);
  const a=await c.confirm({project:move(p,'1.2.0',-1)});
  const b=await c.confirm({project:move(p,'1.3.0',-2)});
  const early=move(p,'1.1.0',-3);
  table(early);
  const denied=await c.run(c.request({undo:a.receipt.id}));
  assert.equal(denied.blocked,1);
  assert.match(denied.groups[0].problems.join(''),/之后的修正/);
  await c.confirm({undo:b.receipt.id});
  assert.deepEqual(stairPositions(c.map()),[9.5]);
  const other=await c.confirm({project:early,scope:'all'});
  assert.equal(other.preview.count,1);
  assert.equal(other.preview.blocked,1);
  assert.equal(deskX(c.map()),6.75);
  assert.deepEqual(stairPositions(c.map()),[9.5]);
  await c.reopen();
  const before=copy(c.current());
  // A newly created scene starts from a corrected edition, with no earlier
  // session to undo and no dependency on that session's event history.
  delete c.current().mapDesign;
  const catalogue=await c.run({kind:'list'});
  assert.equal(catalogue.baseVersion,'1.0.0');
  assert.equal(catalogue.legacy,false);
  const preview=await c.run(c.request({project:early}));
  assert.equal(preview.blocked,1);
  await c.confirm({project:move(p,'1.4.0',-2)});
  assert.equal(c.current().mapDesign.history.length,1);
  assert.deepEqual(c.current().mapDesign.base,before.mapPackage);
});

test('P7 · 环境灯移位保留团内熄灭与亮度，已移动的灯与已打开的门不会被覆盖或强删',async t=>{
  const p=streetProject(),c=await setup(t,p);
  c.current().lights=c.map().lights.map(l=>normalizeSceneLight(l));
  const light=c.current().lights.find(l=>l.id==='light-sconce');
  Object.assign(light,{state:'extinguished',brightRadiusMeters:2});
  c.current().featureStates={gate:{open:true,locked:false}};
  const project=move(p);
  part(project,'sconce').at[1]--;
  project.objects=project.objects.filter(o=>o.id!=='gate');
  const preview=await c.run(c.request({project,scope:'all'}));
  assert.ok(preview.groups.find(g=>g.id==='gate')?.problems.length);
  light.y++;
  const one=await c.confirm({project,scope:'all'});
  assert.equal(one.preview.blocked,2);
  assert.equal(one.preview.count,1);
  assert.deepEqual(c.current().featureStates,{gate:{open:true,locked:false}});
  assert.ok(c.map().features.some(o=>o.id==='gate'));
  c.current().lights.find(l=>l.id===light.id).y--;
  await c.confirm({project,scope:'all'});
  const after=c.current().lights.find(l=>l.id===light.id);
  assert.equal(after.y,7);
  assert.equal(after.state,'extinguished');
  assert.equal(after.brightRadiusMeters,2);
  assert.deepEqual(c.current().featureStates.gate,{open:true,locked:false});
  assert.equal(inspectMapArchive((await c.maps().verifiedMap(c.current().mapPackage)).archive).manifest.composition.sceneRevision,true);
});
