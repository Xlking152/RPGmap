import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkEditorImport, desktopAuditProfile, prepareStreetSample, verifyEditorSession } from '../scripts/desktop-editor-audit.mjs';
import { blueprintStudioRequest } from '../deployment/local-server/blueprint-studio.mjs';
import { studioRequest } from '../src/map-editor/rehearsal.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { completedSample } from '../scripts/map-blueprints-sample.mjs';

test('P8 desktop: only the fresh, installed application can report an editor acceptance',()=>{
  const session={executable:'installed/RPGmap.exe',installed:'installed/RPGmap.exe',installer:'frozen.exe',hasBundledMaps:true};
  assert.doesNotThrow(()=>verifyEditorSession(session));
  for(const bad of [{executable:'win-unpacked/RPGmap.exe'},{installer:null},{hasBundledMaps:false},
    {reuseData:true},{legacyDirectory:'legacy'},{preparing:true},{sceneAudit:true},
    {affiliationAudit:true},{slabDropAudit:true},{exerciseExistingInput:true}]) {
    assert.throws(()=>verifyEditorSession({...session,...bad}),/isolated bundled installer/);
  }
});

test('P8 desktop: NSIS reaches the running instance while editor and recipient data stay isolated',()=>{
  const root=join(tmpdir(),'P8 desktop','UserData');
  const env={RPGMAP_DATA_DIR:root,RPGMAP_DISCOVERY_DIR:join(root,'discovery')};
  assert.deepEqual(desktopAuditProfile(root,{editorAudit:true,installerHandoff:true}),{args:[],env});
  for(const dir of [root,join(root,'river-reader')]){
    const profile=desktopAuditProfile(dir,{editorAudit:true});
    assert.deepEqual(profile.args,['--user-data-dir='+join(dir,'config')]);
    assert.deepEqual(profile.env,{RPGMAP_DATA_DIR:dir,RPGMAP_DISCOVERY_DIR:join(dir,'discovery')});
  }
  assert.deepEqual(desktopAuditProfile(root,{editorAudit:false}),{args:['--user-data-dir='+join(root,'config')],env});
});

test('P8 desktop: an editor import adds exactly its package and leaves the pre-existing World alone',()=>{
  const prior={id:'old-map',version:'1.0.1',fingerprint:'old'};
  const next={id:'new-map',version:'1.0.0',fingerprint:'new'};
  const before={activeWorldId:'old',worlds:[{id:'old',name:'旧团'}],maps:[prior]};
  const after={...before,maps:[next,prior]};
  checkEditorImport(before,after,next);
  for(const bad of [{worlds:[]},{activeWorldId:'other'},{maps:[next,prior,next]},
    {maps:[next,{...prior,fingerprint:'changed'}]},{maps:[prior,{...next,fingerprint:'other'}]}]) {
    assert.throws(()=>checkEditorImport(before,{...after,...bad},next));
  }
});

test('P8 desktop: the installed NSIS run invokes the editor driver with the real application',async()=>{
  const read=file=>readFile(new URL('../scripts/'+file,import.meta.url),'utf8');
  const installer=await read('desktop-installer-smoke.ps1'),driver=await read('desktop-browser-smoke.mjs');
  assert.match(installer,/\$browserArguments = @\('scripts\/desktop-browser-smoke\.mjs', \('--exe=' \+ \$program\), \('--installer=' \+ \$Installer\)\)/);
  assert.match(installer,/\$browserArguments \+= '--editor-audit'[\s\S]*& node @browserArguments/);
  assert.match(driver,/await launch\(dataRoot, \{ installerHandoff: Boolean\(installer\) \}\);/);
  assert.match(driver,/desktopAuditProfile\(profileRoot, \{ editorAudit, installerHandoff \}\)/);
  assert.match(driver,/await runDesktopEditorAudit\(\{ client: debuggerClient/);
  assert.match(driver,/await closeDesktop\(\);\s+await launch\(\);\s+const reopened = await catalogue\(\);\s+checkEditorImport/);
  assert.match(driver,/await sourceInventory\(worlds\), before/);
  assert.match(installer,/RPGMAP_P8_INN_EXPORT -eq '1'[^}]+--street-audit/);
  assert.match(driver,/streetAudit \? await prepareStreetSample\(await mkdtemp/);
  assert.match(driver,/if \(streetAudit\) assert.ok\(editor.street\?\.trial.undo/);
});

test('P8 A25 · 工作目录为空时由本机制图工具生成，清单和工程单独足以复现街道与跨缝试跑',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'p8-street-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  const {source,plan,expected}=await prepareStreetSample(dir);
  await assert.rejects(prepareStreetSample(dir),/empty directory/);
  const project=JSON.parse(await readFile(source)), request=JSON.parse(await readFile(plan));
  assert.equal(request.confirm,undefined);
  const preview=await blueprintStudioRequest({project,request});
  assert.equal(preview.preview.ok,true);
  const applied=await blueprintStudioRequest({project,request:{...request,confirm:preview.preview.token}});
  assert.equal(applied.preview.confirmed,true);
  assert.deepEqual(applied.check.counts,expected.counts);
  assert.deepEqual(applied.check.issues,expected.issues);
  assert.deepEqual(Buffer.from(await buildProjectArchive(applied.project)),
    await readFile(join(dir,expected.id+'-'+expected.version+'.rpgmap')));
  const trial=steps=>studioRequest({project:applied.project,request:{action:'trial',steps}});
  const first=await trial([]);
  assert.equal(first.lights.length,35);
  assert.ok(first.tokens[0].x<50);
  const next=await trial([{action:'walk',floorId:'L4-1',token:first.tokens[0].id,point:[52.5,19.5]}]);
  assert.deepEqual([next.tokens[0].x,next.tokens[0].y],[52.5,19.5]);
});

test('P8 A25 · 同名街屋缺图、旧版丢失或门宽冲突时定位到实际实例，不泄露文件路径',async()=>{
  const street=await completedSample({replace:true});
  const inn=street.instances.find(i=>i.blueprintId==='bp-inn');
  const other=street.instances.find(i=>i.blueprintId==='bp-house');
  inn.name=other.name='同名街屋';
  const missing='img-'+'f'.repeat(64);
  const check=async(change,pattern,object=false)=>{
    const project=structuredClone(street);
    const gate=project.objects.find(o=>o.id===inn.mapping.gate);
    change(project,gate);
    await assert.rejects(blueprintStudioRequest({project,request:{action:'inspect'}}),error=>{
      assert.match(error.message,pattern);
      assert.ok(error.message.includes(inn.id),error.message);
      assert.ok(!error.message.includes(other.id),error.message);
      if(object)assert.ok(error.message.includes(gate.id),error.message);
      assert.doesNotMatch(error.message,/private-assets/);
      return true;
    });
  };
  await check((p,g)=>{g.texture=missing;},/缺少对应图片.*img-fff/,true);
  await check((p,g)=>{g.texture='C:/private-assets/gate.webp';},/缺少对应图片/,true);
  await check(p=>p.blueprints.find(b=>b.id===inn.blueprintId).dependencies.push(missing),/bp-inn@1.*缺少对应图片/);
  await check(p=>{p.instances.find(i=>i.id===inn.id).version=99;},/缺少蓝图版本/);
  await check((p,g)=>{g.width=9;},/超出墙端/,true);
  await check((p,g)=>{g.width=0;},/门窗宽度/,true);
});
