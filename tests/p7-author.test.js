import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { link, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { completedSample, streetSample } from '../scripts/map-blueprints-sample.mjs';
import { runBlueprintPlan, undoPlan, previewDrawing } from '../scripts/map-blueprints.mjs';
import { blueprintStudioRequest } from '../deployment/local-server/blueprint-studio.mjs';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { buildStandardMapFromSource, editorProjectReference, EDITOR_PROJECT_FILE } from '../scripts/build-standard-map.mjs';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { validateProject, editHistory, newProject, translate } from '../src/map-editor/project.js';
import { usedImages } from '../src/map-editor/assets.js';
import { draftMap, walkingTest } from '../src/map-editor/inspection.js';
import { environmentArea } from '../src/scene/environment.js';
import { previewSceneArea, applyAreaTerrain } from '../src/scene/area-impact.js';
import { deriveSceneState, commitRestoreEvent } from '../src/engine/state.js';

const read=async (dir,name)=>JSON.parse(await readFile(join(dir,name),'utf8'));
const call=(project,request)=>blueprintStudioRequest({kind:'blueprint',project,request});
const homes=p=>p.instances.filter(i=>i.parentId).sort((a,b)=>a.anchor[0]-b.anchor[0]);

async function temporary(t) {
  const root=resolve(tmpdir());
  const dir=await mkdtemp(join(root,'rpgmap-blueprint-test-'));
  t.after(async ()=>{
    assert.equal(dirname(resolve(dir)),root);
    assert.match(basename(dir),/^rpgmap-blueprint-test-[a-zA-Z0-9]+$/);
    await rm(dir,{recursive:true});
  });
  return dir;
}

test('P7 A24–A25 · 同一份青石街清单保留原段并接四段，编辑器、AI、装配器和离线包一致',async t=>{
  const dir=await temporary(t);
  const {project,request}=await streetSample({art:true});
  const original=JSON.stringify(project);
  const review=await call(project,request);
  assert.deepEqual(review.check.issues,[]);
  assert.equal(review.check.counts.checked,20);
  assert.equal(review.check.counts.slots,6);
  assert.equal(review.check.counts.lights,35);
  assert.equal(review.check.counts.openings,40);
  assert.deepEqual(review.preview.seams.map(s=>[s.kind,s.at]),[['open-road',[2,19]],['open-road',[242,19]]]);
  const output=await runBlueprintPlan({project,request,out:dir,confirm:review.preview.token});
  assert.equal(output.ok,true,JSON.stringify(output));
  assert.equal(JSON.stringify(project),original);
  const p=validateProject(await read(dir,'project.rpgmap-project.json'));
  assert.deepEqual(p,JSON.parse(JSON.stringify(review.project)));
  assert.deepEqual(await read(dir,'start.rpgmap-project.json'),JSON.parse(original));
  assert.deepEqual(await read(dir,'plan.json'),request);
  assert.equal(homes(p).length,20);
  assert.equal(homes(p)[6].blueprintId,'bp-inn');
  assert.equal(homes(p)[13].blueprintId,'bp-shop');
  assert.equal(homes(p).filter(h=>h.blueprintId==='bp-house').length,18);
  for(const i of homes(p)) {
    const byId=new Map(p.objects.map(o=>[o.id,o]));
    assert.equal(byId.get(i.mapping.gate).wallId,i.mapping['hall-south']);
    assert.equal(byId.get(i.mapping.sconce).fixtureId,i.mapping['hall-west']);
  }
  assert.equal(p.objects.filter(o=>o.label==='街灯').length,15);
  assert.equal(p.objects.filter(o=>o.terrain==='paving').length,5);
  assert.equal(p.objects.filter(o=>o.terrain==='bridge' && o.texture && o.tileAngle===90).length,20);
  assert.equal(usedImages(project).length,project.images.length,'未放置商铺的素材也须保留');
  const layout=await read(dir,'layout.json');
  assert.equal(layout.instances.length,25);
  assert.equal(layout.replacements.length,2);
  assert.equal(layout.lots.length,20);
  assert.equal(layout.lots[6].name,'青瓦客栈');
  assert.equal(layout.lots[13].name,'杏林药铺');
  const previewSvg=await readFile(join(dir,'preview.svg'),'utf8');
  assert.match(previewSvg,/7 · 青瓦客栈/);
  assert.match(previewSvg,/14 · 杏林药铺/);
  assert.equal(layout.library.find(b=>b.id==='bp-street').connectors[0].width,6);
  const report=await read(dir,'report.json');
  assert.equal(report.validation.ok,true);
  assert.equal((await read(dir,'map-source.json')).id,p.id);
  const bytes=await readFile(join(dir,p.id+'-'+p.version+'.rpgmap'));
  const {data,fingerprint,manifest}=inspectMapArchive(bytes);
  assert.equal(fingerprint,output.fingerprint);
  assert.ok(manifest.composition.owners);
  const rebuilt=await buildStandardMapFromSource(dir,{assetIndex:null});
  assert.deepEqual(Buffer.from(buildMapArchive(rebuilt)),bytes);
  assert.deepEqual(Buffer.from(await buildProjectArchive(p)),bytes);
  assert.equal(data.portals.length,20);
  assert.equal(data.lights.length,35);
  assert.ok(!('blueprints' in data || 'instances' in data));
  const map=await draftMap(p),walk=walkingTest(map);
  for(const x of [50,98,146,194]) {
    const scene={id:'test',tokens:[],featureStates:{},sceneEvents:[],fields:[]};
    const pawn={id:'pawn',actorId:'hero',floorId:'L4-1',placement:'map',diameterMeters:1,x:x-2,y:19,elevationMeters:0};
    assert.equal(walk(scene,pawn,[x+2,19]).valid,true,'接缝 '+x);
  }
  const scene={id:'seam',tokens:[],sceneEvents:[],lights:map.lights};
  const area=environmentArea({origin:{x:50,y:12},shape:'circle',mode:'progressive',floorId:'L4-1',layers:1,
    distance:2.5,width:3,angle:60,heading:0,depth:1.5,residue:'fire',bridge:'auto'},map,'env-seam');
  applyAreaTerrain(scene,map,previewSceneArea(scene,map,area,'L4-1'),{});
  const hits=deriveSceneState(scene.sceneEvents).damagedFeatureIds;
  const left=hits.filter(id=>id.startsWith('home-copy-3-')),right=hits.filter(id=>id.startsWith('row-copy-1-'));
  assert.ok(left.includes('home-copy-3-hall-east') && right.includes('row-copy-1-hall-west'));
  assert.equal(hits.length,left.length+right.length);
  const repaired=commitRestoreEvent(scene,left);
  assert.deepEqual(deriveSceneState(repaired.sceneEvents).damagedFeatureIds,right);
  assert.deepEqual(deriveSceneState(scene.sceneEvents).damagedFeatureIds,hits);
  await assert.rejects(runBlueprintPlan({project,request,out:dir}),/空目录/);
  const undo=join(dir,'undo');
  await undoPlan(dir,p,undo);
  assert.deepEqual(await read(undo,'project.rpgmap-project.json'),JSON.parse(original));
  await assert.rejects(undoPlan(dir,{...p,name:'已改'},join(dir,'stale')),/已被修改/);
});

test('P7 --sample --revision 保留四份可独立导入的原版蓝图，修订版只移动二十段楼梯和首户方桌',async t=>{
  const dir=await temporary(t),rev=join(dir,'revision');
  const cli=(...args)=>promisify(execFile)(process.execPath,['scripts/map-blueprints.mjs',...args,'--out',dir],{windowsHide:true});
  await assert.rejects(cli('--revision'),/--sample/);
  await assert.rejects(cli('--sample','--revision','--preview'),/--preview|预览/);
  assert.deepEqual(await readdir(dir),[]);
  const {stdout}=await cli('--sample','--revision');
  const before=await read(dir,EDITOR_PROJECT_FILE),after=await read(rev,EDITOR_PROJECT_FILE);
  const report=await read(rev,'report.json');
  assert.deepEqual(JSON.parse(stdout).revision,report);
  assert.ok(report.ok && report.validation.ok);
  assert.deepEqual(report.check.issues,[]);
  assert.equal(report.check.counts.checked,20);
  assert.equal(before.version,'1.0.0');
  assert.equal(after.version,'1.1.0');
  assert.equal(homes(after).length,20);
  assert.ok(homes(after).every(i=>i.version===2));
  assert.deepEqual(after.blueprints.filter(b=>b.version===2).map(b=>b.id),['bp-house','bp-inn','bp-shop']);
  assert.deepEqual(after.objects,before.objects.map(o=>o.kind==='stair'?translate(o,[-1,0]):o.id==='table'?translate(o,[1,0]):o));
  assert.deepEqual(after.blueprints.filter(b=>b.version===1),before.blueprints);
  const bytes=await readFile(join(rev,'editor-p7-house-1.1.0.rpgmap'));
  assert.equal(report.fingerprint,inspectMapArchive(bytes).fingerprint);
  assert.deepEqual(bytes,Buffer.from(await buildProjectArchive(after)));
  assert.deepEqual(bytes,Buffer.from(buildMapArchive(await buildStandardMapFromSource(rev,{assetIndex:null}))));
  assert.deepEqual(await readFile(join(dir,'editor-p7-house-1.0.0.rpgmap')),Buffer.from(await buildProjectArchive(before)));

  const fresh=()=>({...newProject(),grid:{cols:64,rows:32,meters:1}});
  let group=fresh();
  assert.deepEqual(report.blueprints.map(b=>b.id).sort(),['bp-house','bp-inn','bp-shop','bp-street']);
  for(const {id,file} of report.blueprints) {
    assert.equal(file,id+'.blueprint.json');
    const bundle=await read(rev,file),empty=fresh(),request={action:'import',bundle};
    assert.equal(bundle.version,1);
    const plan=await call(empty,request);
    assert.equal(plan.preview.ok,true);
    const {project}=await call(empty,{...request,confirm:plan.preview.token});
    assert.deepEqual(project.blueprints.find(b=>b.id===id),before.blueprints.find(b=>b.id===id));
    assert.deepEqual((await call(project,request)).project,project);
    const placed=await call(project,{action:'place',blueprintId:id,version:1,anchor:[2,2],batchId:'demo'});
    assert.equal(placed.preview.ok,true);
    assert.equal(placed.check.counts.checked,id==='bp-street'?4:1);
    assert.equal(placed.check.counts.slots,0);
    group=(await call(group,request)).project;
    bundle.blueprints.find(b=>b.id===id).name+='（同号异稿）';
    await assert.rejects(call(group,request),/同一蓝图版本已有不同内容/);
  }
  assert.equal(group.blueprints.length,4);
  assert.equal(group.images.length,25);
});

test('P7 A25 · 可搜索本地版本，预览不导出，复用批次不覆盖第三户',async t=>{
  const dir=await temporary(t);
  const {project,request}=await streetSample();
  const preview=await runBlueprintPlan({project,request,out:dir,previewOnly:true});
  assert.equal(preview.ok,true);
  assert.ok((await readdir(dir)).includes('preview.svg'));
  assert.ok(!(await readdir(dir)).some(n=>n.endsWith('.rpgmap') || n==='project.rpgmap-project.json'));
  const history=editHistory((await call(project,request)).project);
  const third=homes(history.project)[2],item=history.project.objects.find(o=>o.id===third.mapping.stairs);
  history.replace({...item,label:'只改第三户'});
  const whole=history.project;
  const repeated=await call(whole,request);
  assert.equal(repeated.report.changed,0);
  assert.deepEqual(repeated.project,whole);
  const last=request.requests.at(-1);
  const only14=await call(whole,{...last,blueprintId:'bp-inn'});
  assert.equal(homes(only14.project)[13].blueprintId,'bp-inn');
  assert.equal(only14.project.objects.find(o=>o.id===item.id).label,'只改第三户');
  history.apply(only14.project);
  history.undo();assert.deepEqual(history.project,whole);
  history.redo();assert.deepEqual(history.project,only14.project);
  const found=await runBlueprintPlan({project:whole,request:{action:'list',query:'宋风',filters:{roadWidth:6,version:1}}});
  assert.deepEqual(found.blueprints.map(b=>b.id),['bp-street']);
  const houses=await runBlueprintPlan({project:whole,request:{action:'list',
    filters:{theme:'song-east',purpose:'双层民宅',facing:'south',maxWidth:12,floors:2}}});
  assert.deepEqual(houses.blueprints.map(b=>b.id),['bp-house']);
  await assert.rejects(runBlueprintPlan({project,request,out:dir,confirm:'stale'}),/过期/);
  await assert.rejects(runBlueprintPlan({project,request:{...request,confirm:preview.token},out:dir}),/确认令牌/);
  await assert.rejects(call(project,{action:'place',blueprintId:'bp-inn',version:99}),/bp-inn.*99/);
});

test('P7 A25 · 预览标题和物件名按纯文本输出，旧图仍可独立编辑',async()=>{
  const p=await completedSample({replace:false});
  assert.equal(homes(p).filter(i=>i.blueprintId==='bp-house').length,20);
  const svg=previewDrawing({...p,name:'<script> &',objects:[{...p.objects[0],label:'</title><script>'}]});
  assert.doesNotMatch(svg,/<script>/);
  assert.match(svg,/&lt;script&gt; &amp;/);
});

test('P7 工程装配只接受同目录固定文件、原始内容与相同几何，拒绝硬链接',async t=>{
  const dir=await temporary(t);
  const {project,request}=await streetSample();
  await runBlueprintPlan({project,request,out:dir});
  const path=join(dir,'map-source.json'),document=join(dir,EDITOR_PROJECT_FILE);
  const source=await read(dir,'map-source.json');
  const check=async (value,error)=>{
    await writeFile(path,JSON.stringify(value));
    await assert.rejects(buildStandardMapFromSource(dir),error);
  };
  await check({...source,editorProject:{...source.editorProject,file:'../other.json'}},/同目录/);
  await check({...source,gridCols:source.gridCols-1},/几何与工程不一致/);
  await check({...source,editorProject:editorProjectReference('changed')},/内容已更改/);
  await link(document,join(dir,'alias.json'));
  await check(source,/链接/);
});
