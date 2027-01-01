// Exercise the renderer and the server of the supplied running desktop.
// The local authoring tool supplies only inputs and an independent reference.
// It does not run the renderer or server and cannot access the test World.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { inspectMapArchive } from '../src/packages/map-archive.js';

const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const timeout=15000;
const title='离线制图验收';

// NSIS sends --rpgmap-exit-existing to the default Electron single-instance
// lock, before the app switches to its data directory. Keep test data isolated
// throughout, and use a separate Chromium profile after the running update.
export function desktopAuditProfile(root, {editorAudit, installerHandoff}) {
  return {
    args: editorAudit && !installerHandoff ? ['--user-data-dir=' + join(root,'config')] : [],
    env: { RPGMAP_DATA_DIR: root, ...(editorAudit && { RPGMAP_DISCOVERY_DIR: join(root,'discovery') }) },
  };
}

export function verifyEditorSession({executable,installed,installer,hasBundledMaps,reuseData,
    legacyDirectory,preparing,sceneAudit,affiliationAudit,slabDropAudit,exerciseExistingInput}) {
  assert.ok(installer&&executable===installed&&hasBundledMaps&&!reuseData&&!legacyDirectory&&!preparing&&
    !sceneAudit&&!affiliationAudit&&!slabDropAudit&&!exerciseExistingInput,
    '--editor-audit requires the installed executable and a fresh, isolated bundled installer run');
}

export function checkEditorImport(before,after,expected) {
  assert.deepEqual(after.worlds,before.worlds,'Editor rehearsal must not change any managed World');
  assert.equal(after.activeWorldId,before.activeWorldId);
  assert.equal(after.maps.length,before.maps.length+1);
  const actual=after.maps.find(m=>m.id===expected.id&&m.version===expected.version);
  assert.equal(actual?.fingerprint,expected.fingerprint,'Re-imported package fingerprint');
  const byKey=maps=>new Map(maps.map(m=>[m.id+'@'+m.version,m]));
  assert.deepEqual(byKey(after.maps.filter(m=>m!==actual)),byKey(before.maps),'Original map catalogue must remain intact');
}

// Run the documented P7 CLI in an empty working directory. No fixture is
// checked in, preinstalled or fetched. The renderer only opens start and plan.
export async function prepareStreetSample(directory) {
  const cwd=await realpath(directory);
  assert.deepEqual(await readdir(cwd),[],'A25 requires an empty directory');
  const tool=fileURLToPath(new URL('./map-blueprints.mjs',import.meta.url));
  const {stdout}=await promisify(execFile)(process.execPath,[tool,'--sample','--out','.'],
    {cwd,windowsHide:true,encoding:'utf8',timeout:120000});
  const run=JSON.parse(stdout);
  const read=name=>readFile(join(cwd,name));
  const report=JSON.parse(await read('report.json'));
  const archive=await read('editor-p7-house-1.0.0.rpgmap');
  const {data,fingerprint}=inspectMapArchive(archive);
  assert.ok(run.ok&&report.ok&&report.validation.ok);
  assert.equal(fingerprint,run.fingerprint);
  assert.equal(fingerprint,report.fingerprint);
  assert.equal(data.portals.filter(s=>s.stair&&s.bidirectional).length,20);
  assert.deepEqual(run.issues,[]);
  assert.deepEqual(run.conflicts,[]);
  assert.deepEqual(run.counts,report.check.counts);
  const {objects,lights,stairs,slots,checked}=run.counts;
  assert.deepEqual([objects,lights,stairs,slots,checked],[374,35,20,6,20]);
  const lots=report.report.lots;
  assert.equal(lots.length,20);
  const shops=[7,14].map(n=>lots[n-1].name);
  assert.deepEqual(shops,['青瓦客栈','杏林药铺']);
  const source='start.rpgmap-project.json',plan='plan.json';
  return {source:join(cwd,source),plan:join(cwd,plan),name:JSON.parse(await read(source)).name,
    expected:{id:data.id,version:data.version,fingerprint,shops,buildings:lots.length,
      sourceSha256:sha256(await read(source)),planSha256:sha256(await read(plan)),
      projectSha256:sha256(await read('project.rpgmap-project.json')),archiveSha256:sha256(archive),
      counts:run.counts,issues:run.issues}};
}

export async function runDesktopEditorAudit({client,downloads,initial,screenshot,riverOutput,street}) {
  assert.deepEqual(await readdir(downloads),[],'Isolated editor download directory must be empty');
  const directory=await realpath(downloads);
  const send=(name,params)=>client.call(name,params);
  const evaluate=expression=>client.evaluate(expression);
  const invoke=(fn,...args)=>evaluate('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  const origin=await evaluate('location.origin');
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  const catalog=()=>evaluate("fetch('/api/manage/catalog').then(r=>r.json())");

  async function wait(label,read) {
    const until=performance.now()+timeout;
    do {
      const result=await read();
      if(result)return result;
      await delay(40);
    } while(performance.now()<until);
    const detail=await evaluate("document.querySelector('.map-editor')?.innerText.slice(-200)");
    throw Error('Editor smoke timed out at '+label+' '+(detail||''));
  }
  const has=text=>wait(text,()=>invoke(v=>document.querySelector('.map-editor')?.innerText.includes(v),text));
  async function click(which,button=false,u=.5,v=.5) {
    const [x,y]=await wait(which,()=>invoke((q,button,u,v)=>{
      const element=button?[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.getClientRects().length&&
        (b.textContent.trim()===q||b.getAttribute('aria-label')===q)):document.querySelector(q);
      if(!element||element.disabled)return;
      if(!element.closest('svg.map-drawing'))element.scrollIntoView({block:'nearest',inline:'nearest'});
      const box=element.getBoundingClientRect(),x=box.left+u*box.width,y=box.top+v*box.height;
      if(box.width&&box.height&&element.contains(document.elementFromPoint(x,y)))return [x,y];
    },which,button,u,v));
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
    for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',
      {type,x,y,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
  }
  const button=name=>click(name,true);
  const draw=(u,v)=>click('svg.map-drawing',false,u,v);
  const consumed=new Set();
  async function download(suffix) {
    const filename=await wait(suffix,async()=>(await readdir(directory)).find(s=>s.endsWith(suffix)&&!consumed.has(s)));
    consumed.add(filename);
    const file=join(directory,filename);
    assert.ok((await lstat(file)).isFile());
    assert.equal(await realpath(file),file);
    return {file,bytes:await readFile(file)};
  }
  const pawn=()=>invoke(()=>{
    const token=document.querySelector('svg.map-drawing circle[data-pawn="probe-0"]');
    return token&&[token.cx.baseVal.value,token.cy.baseVal.value];
  });
  const management=[],external=[],interceptErrors=[];
  let picker;
  const stop=client.on((method,p)=>{
    if(method==='Page.fileChooserOpened')picker=p;
    if(method!=='Fetch.requestPaused')return;
    const url=new URL(p.request.url);
    const same=url.origin===origin;
    if(!same)external.push(url.origin);
    else if(url.pathname.startsWith('/api/manage/'))management.push(p.request.method+' '+url.pathname);
    const command=same?'Fetch.continueRequest':'Fetch.failRequest';
    void send(command,{requestId:p.requestId,...(!same&&{errorReason:'BlockedByClient'})})
      .catch(e=>interceptErrors.push(e.message));
  });
  let intercept=false,enabled=false;
  async function pickFile(action,file) {
    picker=null;
    await send('Page.setInterceptFileChooserDialog',{enabled:true});
    intercept=true;
    await button(action);
    const chooser=await wait(action+' file control',()=>picker);
    assert.ok(chooser.backendNodeId&&chooser.mode==='selectSingle');
    await send('DOM.setFileInputFiles',{backendNodeId:chooser.backendNodeId,files:[file]});
    await send('Page.setInterceptFileChooserDialog',{enabled:false});
    intercept=false;
  }
  async function openProject(file,name) {
    await button('地图编辑');
    await has('对象 · 0');
    await pickFile('打开工程',file);
    await wait(name,()=>invoke(expected=>document.querySelector('.map-editor input[aria-label="地图名称"]')?.value===expected,name));
  }
  try {
    await send('Page.enable');
    await send('DOM.enable');
    // Electron uses a dedicated persistent session. The browser-wide
    // download setting targets its default context, not this renderer.
    await send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:directory});
    await send('Fetch.enable',{patterns:['http://*','https://*'].map(urlPattern=>({urlPattern}))});
    enabled=true;
    await button('地图');
    await button('地图编辑');
    await has('对象 · 0');
    await click('.map-editor input[aria-label="地图名称"]');
    for(const type of ['rawKeyDown','keyUp'])await send('Input.dispatchKeyEvent',
      {type,key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2});
    await send('Input.insertText',{text:title});
    await button('出生点');
    await draw(.5,.5);
    await has('对象 · 1');
    await button('预制库');
    // The dialog centres again when its first page of thumbnails arrives.
    // Wait until the controls have settled before typing the search term.
    await wait('material catalogue',()=>evaluate("!!document.querySelector('.map-prefabs [data-kit]')"));
    await click('input[aria-label="检索预制件"]');
    await wait('material search focus',()=>evaluate("document.activeElement?.getAttribute('aria-label')==='检索预制件'"));
    await send('Input.insertText',{text:'kit-palace'});
    await click('[data-kit="kit-palace"]');
    await button('开始放置');
    await wait('material loaded',()=>evaluate("!document.querySelector('.map-prefabs[open]')"));
    await draw(.62,.44);
    await has('对象 · 2');
    await button('保存工程');
    const saved=await download('.rpgmap-project.json');
    await has('已保留最近保存的工程');
    const project=JSON.parse(saved.bytes);
    assert.equal(project.name,title);
    assert.equal(project.objects.length,2);
    const [spawn,lamp]=project.objects;
    assert.equal(spawn.kind,'spawn');
    assert.equal(lamp.kind,'light');
    assert.ok(lamp.lit&&lamp.texture&&lamp.alternate&&lamp.texture!==lamp.alternate);
    const art=[lamp.texture,lamp.alternate];
    for(const id of art) {
      const file=project.images.find(f=>f.id===id);
      assert.equal('img-'+sha256(Buffer.from(file.data,'base64')),id);
    }
    await button('关闭地图编辑');
    await openProject(saved.file,title);
    await has('对象 · 2');
    await button('导出游玩包');
    const archive=await download('.rpgmap');
    const {data,files,fingerprint}=inspectMapArchive(archive.bytes);
    assert.equal(data.id,project.id);
    assert.equal(data.version,project.version);
    assert.equal(data.spawnPoints.length,1);
    assert.equal(data.spawnPoints[0].id,spawn.id);
    assert.deepEqual([data.spawnPoints[0].x,data.spawnPoints[0].y],spawn.at);
    assert.equal(data.lights.length,1);
    const [light]=data.lights;
    assert.equal(light.attachedFeatureId,lamp.id);
    assert.equal(light.state,'lit');
    assert.deepEqual([light.x,light.y,light.brightRadiusMeters,light.dimRadiusMeters],[...lamp.at,lamp.bright,lamp.dim]);
    for(const id of art)assert.equal('img-'+sha256(files.get('assets/'+id+'.webp')),id);
    assert.deepEqual((await catalog()).maps,initial.maps,'Export alone must not install a package');
    const imported=await invoke(async bytes=>{
      const response=await fetch('/api/manage/maps',{method:'POST',headers:{'Content-Type':'application/octet-stream'},
        body:Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))});
      if(!response.ok)throw Error('Editor import failed with HTTP '+response.status);
      return response.json();
    },archive.bytes.toString('base64'));
    const reference={id:data.id,version:data.version,fingerprint};
    assert.equal(imported.fingerprint,fingerprint);
    assert.equal(imported.id,reference.id);
    await button('试跑');
    await has('试跑 0 步 · 6 / 6 人 · 1 盏灯');
    const start=await pawn();
    assert.ok(start);
    await draw(.61,.59);
    await has('试跑 1 步');
    await has('移动消耗');
    const end=await pawn();
    assert.ok(end);
    assert.notDeepEqual(end,start);
    if(screenshot)await writeFile(screenshot,Buffer.from((await send('Page.captureScreenshot',
      {format:'png',captureBeyondViewport:false})).data,'base64'));
    await button('撤回一步');
    await has('试跑 0 步');
    assert.deepEqual(await pawn(),start);
    await button('退出试跑');
    await has('已退出试跑，工程保持原样');
    await button('关闭地图编辑');
    await wait('close editor',()=>evaluate("!document.querySelector('dialog.map-editor[open]')"));
    let riverInn,streetAudit;
    if(riverOutput) {
      riverInn=await exportRiverInn({directory,output:riverOutput,button,has,invoke,openProject,
        downloadProject:()=>download('.rpgmap-project.json'),
        downloadArchive:()=>download('.rpgmap')});
    }
    if(street) {
      streetAudit=await trialStreet(street,{button,has,invoke,openProject,pickFile,download,pawn,draw});
    }
    checkEditorImport(initial,await catalog(),reference);
    for(const endpoint of ['GET /api/manage/maps/materials','POST /api/manage/maps/inspect-image',
      'POST /api/manage/maps/export-project','POST /api/manage/maps','POST /api/manage/maps/studio']) {
      assert.ok(management.includes(endpoint),'Expected offline request '+endpoint);
    }
    assert.equal(management.filter(s=>s==='POST /api/manage/maps').length,1);
    assert.deepEqual(external,[],'Editor must work without external web resources');
    assert.deepEqual(interceptErrors,[]);
    return {reference,...(riverInn&&{riverInn}),...(streetAudit&&{street:streetAudit}),
      projectSha256:sha256(saved.bytes),archiveSha256:sha256(archive.bytes),
      projectBytes:saved.bytes.length,archiveBytes:archive.bytes.length,art,start,end,
      externalRequests:external.length,requests:management.reduce((counts,k)=>{
        counts[k]=(counts[k]||0)+1;return counts;
      },{})};
  } finally {
    if(intercept)await send('Page.setInterceptFileChooserDialog',{enabled:false});
    if(enabled)await send('Fetch.disable');
    stop();
    await send('Page.setDownloadBehavior',{behavior:'default'});
  }
}

// Drive the actual blueprint preview, confirmation and rehearsal controls.
// The candidate and the .rpgmap must each match the separately built CLI copy.
async function trialStreet({source,plan,name,expected},{button,has,invoke,openProject,pickFile,download,pawn,draw}) {
  await openProject(source,name);
  await button('蓝图');
  await pickFile('载入清单',plan);
  await has('当前候选 · 374 件 · 35 盏灯 · 梯段双向 20 / 20 · 出生位 6');
  await button('确认应用');
  await has('已应用，整批变更可以一次撤销');
  await button('保存工程');
  const saved=await download('.rpgmap-project.json');
  await has('已保留最近保存的工程');
  assert.equal(sha256(saved.bytes),expected.projectSha256,'A25 placement or image bytes differ');
  await button('导出游玩包');
  const archive=await download('.rpgmap');
  const installedArchiveSha256=sha256(archive.bytes);
  assert.equal(installedArchiveSha256,expected.archiveSha256,'A25 installed and offline exports differ');
  const {fingerprint}=inspectMapArchive(archive.bytes);
  assert.equal(fingerprint,expected.fingerprint);
  await button('关闭地图编辑');
  // Re-enter using the installed editor's saved project alone. No reference
  // archive, source map or material-library path goes into the project.
  await openProject(saved.file,name);
  const check=await invoke(async project=>{
    const response=await fetch('/api/manage/maps/studio',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({project,request:{action:'inspect'}})});
    if(!response.ok)throw Error('A25 installed studio failed '+response.status);
    const {counts,issues}=await response.json();
    return {counts,issues};
  },JSON.parse(saved.bytes));
  assert.deepEqual(check.counts,expected.counts);
  assert.deepEqual(check.issues,expected.issues);
  await button('试跑');
  await has('试跑 0 步 · 6 / 6 人 · 35 盏灯');
  const start=await pawn();
  assert.ok(start&&start[0]<50,'A25 must start west of the first street seam');
  // Project the exact cell through the live SVG viewport. The drawing's
  // letterboxing differs across runner resolutions and Windows scale factors.
  const destination=[52.5,19.5];
  const [u,v]=await invoke(([x,y])=>{
    const svg=document.querySelector('svg.map-drawing'),box=svg.getBoundingClientRect();
    const point=new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
    return [(point.x-box.left)/box.width,(point.y-box.top)/box.height];
  },destination);
  assert.ok(u>0&&v>0&&u<1&&v<1);
  await draw(u,v);
  await has('试跑 1 步');
  await has('移动消耗');
  const end=await pawn();
  assert.deepEqual(end,destination);
  await button('撤回一步');
  await has('试跑 0 步');
  assert.deepEqual(await pawn(),start);
  await button('退出试跑');
  await has('已退出试跑，工程保持原样');
  await button('关闭地图编辑');
  assert.equal(sha256(await readFile(source)),expected.sourceSha256);
  assert.equal(sha256(await readFile(plan)),expected.planSha256);
  assert.equal(sha256(await readFile(saved.file)),expected.projectSha256);
  return {...expected,installedArchiveSha256,installedProjectSha256:sha256(saved.bytes),
    installedCheck:check,trial:{start,end,seamX:50,undo:true}};
}

// The recipe is an authoring input. Save/reopen and the final .rpgmap are
// from the installed renderer. Replay the full route and move the annex
// through that same installation's studio, including preview/confirm.
async function exportRiverInn({directory,output,button,has,invoke,openProject,downloadProject,downloadArchive}) {
  const {riverInnProject,riverMoveRequest,verifyRiverMove,riverTrial}=await import('./map-p8-river-inn.mjs');
  const {verifyRiverArchive}=await import('./desktop-river-inn.mjs');
  const source=await riverInnProject(),name=source.name;
  const input=join(directory,'river-source.json'),updated=join(directory,'river-after-move.json');
  const inputBytes=Buffer.from(JSON.stringify(source));
  await writeFile(input,inputBytes,{flag:'wx'});
  await openProject(input,name);
  await button('保存工程');
  const saved=await downloadProject();
  await has('已保留最近保存的工程');
  const project=JSON.parse(saved.bytes);
  assert.equal(project.id,source.id);
  assert.deepEqual(project.objects,JSON.parse(inputBytes).objects);
  await button('关闭地图编辑');
  await openProject(saved.file,name);
  await button('试跑');
  await has('试跑 0 步 · 6 / 6 人 · 15 盏灯');
  const post=(request,blueprint=false)=>invoke(async body=>{
    const response=await fetch('/api/manage/maps/studio',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok)throw Error('River studio '+response.status+' '+data.message);
    return data;
  },{project,request,...(blueprint&&{kind:'blueprint'})});
  const trial=await riverTrial(post);
  await button('退出试跑');
  await has('已退出试跑，工程保持原样');
  const request=riverMoveRequest();
  const plan=await post(request,true);
  assert.equal(plan.preview.ok,true);
  assert.deepEqual(plan.report.conflicts,[]);
  const result=await post({...request,confirm:plan.preview.token},true);
  assert.equal(result.preview.confirmed,true);
  assert.deepEqual(result.check.issues.filter(o=>o.blocking),[]);
  verifyRiverMove(project,result.project);
  await writeFile(updated,JSON.stringify(result.project),{flag:'wx'});
  await button('关闭地图编辑');
  await openProject(updated,name);
  await button('导出游玩包');
  const archive=await downloadArchive();
  const reference=verifyRiverArchive(archive.bytes,sha256(archive.bytes));
  await button('关闭地图编辑');
  assert.equal(sha256(await readFile(input)),sha256(inputBytes));
  assert.equal(sha256(await readFile(saved.file)),sha256(saved.bytes));
  await writeFile(output,archive.bytes,{flag:'wx'});
  return {...reference,trial,sourceSha256:sha256(inputBytes),projectSha256:sha256(saved.bytes),
    movedSha256:sha256(await readFile(updated))};
}

// Optional developer rehearsal. The actual installer job imports the driver
// above and always supplies its already launched, manifest-checked client.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {values:{resources,output,'river-inn':river}}=parseArgs({options:{
    resources:{type:'string'},output:{type:'string'},'river-inn':{type:'boolean'}}});
  assert.ok(resources&&output,'Staging only: --resources DIR --output DIR');
  const {withLocalGM}=await import('./p8-chrome.mjs');
  const folder=resolve(output);
  const riverOutput=river?join(folder,'river-inn.rpgmap'):undefined;
  await mkdir(folder,{recursive:true});
  assert.deepEqual(await readdir(folder),[],'Use a fresh output directory');
  const report=await withLocalGM({resources,headless:true,width:1366,height:768},async b=>{
    const map=await b.api('maps',await readFile(join(resources,'bundled-maps','FrontierTavernInn-1.2.0.rpgmap')));
    await b.api('worlds',{name:'借宿旧团',mapPackage:{id:map.id,version:map.version},ruleset:{id:'pf1e',version:'1.0.0'}});
    const initial=await b.api('catalog');
    assert.equal(initial.worlds.length,1);
    const result=await runDesktopEditorAudit({client:{call:b.send,on:b.on,evaluate:b.evaluate},
      downloads:b.downloads,initial,screenshot:join(folder,'trial.png'),riverOutput});
    await b.restartHost();
    checkEditorImport(initial,await b.api('catalog'),result.reference);
    assert.deepEqual(b.issues,[]);
    return {scope:'staging-chrome',installerTested:false,chrome:b.version,result};
  });
  if(river) {
    const {riverTransfer,verifyRiverWorld,verifyRiverRecovery}=await import('./desktop-river-inn.mjs');
    const {reference}=await riverTransfer(riverOutput,report.result.riverInn.sha256);
    report.freshHost=await withLocalGM({resources,mapFile:riverOutput,headless:true},async b=>{
      const result=await verifyRiverWorld({evaluate:b.evaluate,call:b.send,on:b.on},reference);
      await b.restartHost();
      result.recovered=await verifyRiverRecovery({evaluate:b.evaluate},reference);
      assert.deepEqual(b.issues,[]);
      return result;
    });
  }
  await writeFile(join(folder,'staging.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(report));
}
