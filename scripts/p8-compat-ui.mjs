// Public UI + real input in disposable local Chrome profiles. This is a
// functional check; wall-clock and rendering tests use the separate P8 suite.
import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { withLocalGM, waitFor, openChrome } from './p8-chrome.mjs';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { checkout, pin } from './p8-compat-host.mjs';
import { createDefaultActor } from '../src/actor/model.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';

const resources=process.argv[2];
if(!resources)throw Error('node scripts/p8-compat-ui.mjs <desktop-stage/resources> [setup|gm]');
const options={resources:resolve(resources),headless:true,width:1366,height:768};
const fixture=join(checkout,'resources','bundled-maps','边境酒馆旅店-1.0.1.rpgmap');
const proof=join(checkout,'output','p8-compat-myb','ui-'+Date.now());
await mkdir(proof,{recursive:true});
const log=(name,detail={})=>console.log(JSON.stringify({name,...detail}));
log('P8 UI',{resources,proof});
async function key(b,key,modifiers=0) {
  const code=key.length===1?'Key'+key.toUpperCase():key;
  const windowsVirtualKeyCode=({Escape:27,Tab:9,Enter:13,ArrowDown:40,ArrowUp:38})[key]||key.toUpperCase().charCodeAt(0);
  for(const type of ['rawKeyDown','keyUp']) await b.send('Input.dispatchKeyEvent',{type,key,code,modifiers,windowsVirtualKeyCode});
}
async function fill(b,q,text) {
  await b.hit(q);
  await key(b,'a',2);
  await b.send('Input.insertText',{text});
  await key(b,'Tab');
}
const visible=(b,q)=>b.invoke((_,q)=>!!document.querySelector(q)?.getClientRects().length,q);
const wait=(b,q)=>waitFor(()=>visible(b,q),q,7000);
const reduced=async b=>{
  await b.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  assert.equal(await b.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"),true);
};
async function frame(b,name) {
  await delay(100);
  await b.screen(join(proof,name+'.png'));
  const size=await b.evaluate('[innerWidth,innerHeight,document.documentElement.scrollWidth]');
  assert.ok(size[2]<=size[0]+1,'horizontal document overflow '+name+' '+size);
  log(name,{size});
}
// document.scrollWidth alone misses a tool strip that makes a grid track
// wider than an overflow:hidden editor. Check the button faces before CDP
// can scroll them into view and conceal a clipped initial layout.
async function editorLayout(b,width,height) {
  await b.size(width,height);
  const label=width===960?'A14-draft':'A38-editor-'+width;
  await frame(b,label);
  const result=await b.invoke(()=>{
    const dialog=document.querySelector('dialog.map-editor[open]');
    const bounds=dialog.getBoundingClientRect();
    const close=dialog.querySelector('.map-editor-head > button');
    const blueprint=dialog.querySelector('[data-map-tool="blueprint"]');
    const selector='.map-editor-head button,.map-editor-tools button,.map-grid-tools select,'+
      '.map-editor-side,.map-editor-stage,footer,.map-scale,.map-coordinate';
    const visible=[...dialog.querySelectorAll(selector)].filter(e=>e.getClientRects().length);
    const checked=visible.map(el=>{
      const r=el.getBoundingClientRect();
      const control=el.matches('button,select');
      const face=control&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      const name=el.title||el.textContent.trim().slice(0,15)||el.className;
      const sides=[r.left-bounds.left,r.top-bounds.top,bounds.right-r.right,bounds.bottom-r.bottom];
      return {name,sides,inside:Math.min(...sides)>=-.5&&(!control||el.contains(face))};
    });
    const rect=el=>({left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right});
    return {width:dialog.clientWidth,scroll:dialog.scrollWidth,checked:checked.length,
      close:visible.includes(close)&&rect(close),blueprint:visible.includes(blueprint)&&rect(blueprint),
      clipped:checked.filter(c=>!c.inside)};
  });
  log(label+'-geometry',result);
  assert.ok(result.close&&result.blueprint,'editor controls missing');
  assert.ok(result.scroll<=result.width+1,'editor overflow '+width);
  assert.deepEqual(result.clipped,[]);
}
// Phone-width layout intentionally scrolls the tool row independently of
// the canvas. Verify both ends with trusted horizontal wheel events.
async function narrowEditor(b,width,height){
  await b.size(width,height);
  await frame(b,'A38-small-'+width);
  const toolbar=await b.invoke(()=>{
    const dialog=document.querySelector('dialog.map-editor[open]');
    const strip=dialog.querySelector('[data-map-tool="blueprint"]').parentElement;
    const rect=strip.getBoundingClientRect();
    const close=dialog.querySelector('.map-editor-head > button');
    const at=close.getBoundingClientRect();
    return {x:rect.left+strip.clientWidth/2,y:rect.top+strip.clientHeight/2,
      dialogWidth:dialog.clientWidth,dialogScroll:dialog.scrollWidth,
      canvasHeight:dialog.querySelector('svg.map-drawing').getBoundingClientRect().height,
      closeHit:close.contains(document.elementFromPoint(at.x+at.width/2,at.y+at.height/2))};
  });
  assert.ok(toolbar.closeHit&&toolbar.dialogWidth===toolbar.dialogScroll&&toolbar.canvasHeight>100);
  for(const [name,deltaX] of [['blueprint',1200],['select',-1200]]){
    await b.mouse('mouseWheel',toolbar.x,toolbar.y,{deltaX,deltaY:0});
    await waitFor(()=>b.invoke((_,tool)=>{
      const button=document.querySelector('dialog.map-editor button[data-map-tool="'+tool+'"]');
      const r=button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    },name),'scroll to '+name,3000);
    await b.hit('dialog.map-editor button[data-map-tool="'+name+'"]');
    await waitFor(()=>b.invoke((_,tool)=>document.querySelector('dialog.map-editor button[data-map-tool="'+tool+'"]')
      ?.getAttribute('aria-pressed')==='true',name),'activate '+name,3000);
    if(name==='blueprint')await frame(b,'A38-small-blueprint-'+width);
  }
  log('A38-small-'+width+'-geometry',toolbar);
}
async function downloaded(b,extension) {
  const path=await waitFor(async()=>(await readdir(b.downloads)).find(s=>s.endsWith(extension)),extension,8000);
  return readFile(join(b.downloads,path));
}
const editorName='.map-editor input[aria-label="地图名称"]';
const slot=(b,name)=>b.invoke(async(_,name)=>{
  if(!(await indexedDB.databases()).some(v=>v.name==='rpgmap-editor'))return;
  return new Promise(resolve=>{
    const db=indexedDB.open('rpgmap-editor');
    db.onsuccess=()=>{
      const tx=db.result.transaction('projects','readonly'),read=tx.objectStore('projects').get(name);
      tx.oncomplete=()=>{db.result.close();resolve(read.result?.name)};
    };
  });
},name);
async function setup(b){
  const title='中断后恢复的城门';
  await reduced(b);
  const catalog=await b.api('catalog');
  assert.equal(catalog.worlds.length,0);
  assert.equal(catalog.maps.length,0);
  for(const tab of ['世界','规则','恢复点','设置','地图'])await b.button(tab);
  const open=async()=>{
    await b.button('地图编辑');
    await wait(b,'dialog.map-editor[open]');
    await wait(b,'svg.map-drawing');
  };
  await open();
  const view=()=>b.evaluate("document.querySelector('svg.map-drawing').viewBox.baseVal.width");
  const full=await view();
  await b.button('放大');
  assert.ok(await view()<full);
  await b.button('适合画布');
  assert.equal(await view(),full);
  await b.button('出生点');
  await b.hit('svg.map-drawing');
  await waitFor(()=>b.evaluate("document.body.innerText.includes('对象 · 1')"),'spawn',4000);
  await key(b,'z',2);
  await waitFor(()=>b.evaluate("document.body.innerText.includes('对象 · 0')"),'undo',3000);
  await key(b,'y',2);
  await waitFor(()=>b.evaluate("document.body.innerText.includes('对象 · 1')"),'redo',3000);
  await fill(b,editorName,title);
  await waitFor(async()=>await slot(b,'recovery')===title,'automatic draft',6000);
  assert.ok(!await slot(b,'saved'));
  log('A14 自动保存含出生点的未手动保存工程',{chrome:b.version});
  // Reload while dirty, accepting the browser's own beforeunload warning.
  const accept=b.on((method,p)=>{
    if(method==='Page.javascriptDialogOpening'&&p.type==='beforeunload')void b.send('Page.handleJavaScriptDialog',{accept:true});
  });
  const original=await b.evaluate('performance.timeOrigin');
  await b.send('Page.reload',{ignoreCache:true});
  await waitFor(()=>b.invoke((_,old)=>performance.timeOrigin!==old&&!document.querySelector('dialog.map-editor')&&
      document.querySelectorAll('.setup-button').length>0,original),'setup reload',5000);
  accept();
  await b.button('地图');
  await open();
  await b.button('恢复自动草稿');
  const isRecovered=()=>b.invoke((_,query,title)=>document.querySelector(query)?.value===title&&
    document.body.innerText.includes('对象 · 1'),editorName,title);
  await waitFor(isRecovered,'recovered content',5000);
  await key(b,'s',2);
  const project=JSON.parse(await downloaded(b,'.rpgmap-project.json'));
  assert.equal(project.name,title);
  assert.equal(project.objects.length,1);
  assert.equal(project.objects[0].kind,'spawn');
  await waitFor(async()=>await slot(b,'saved')===title,'saved slot');
  for(const width of [1366,1041,1040,1024,960,941,940,900,768,681])
    await editorLayout(b,width,width>1024?768:width===1024?720:640);
  for(const width of [640,450,375])await narrowEditor(b,width,812);
  await b.size(960,640);
  await b.button('关闭地图编辑');
  await waitFor(()=>b.evaluate("document.activeElement.textContent.trim()==='地图编辑'"),'editor focus',3000);
  const originalMap=await b.api('maps',await readFile(fixture));
  await b.api('worlds',{name:'未更改的旧团',ruleset:{id:'pf1e',version:'1.0.0'},mapPackage:pin(originalMap)});
  const before=await b.api('catalog');
  await open();
  await b.button('最近保存');
  await waitFor(isRecovered,'saved project');
  await b.button('导出游玩包');
  const archive=inspectMapArchive(await downloaded(b,'.rpgmap'));
  assert.equal(archive.data.spawnPoints.length,1);
  assert.equal(archive.data.spawnPoints[0].id,project.objects[0].id);
  assert.notEqual(archive.manifest.id,originalMap.id);
  await key(b,'Escape');
  await waitFor(()=>b.evaluate("!document.querySelector('dialog.map-editor')&&document.activeElement.textContent.trim()==='地图编辑'"),'escape focus',3000);
  const after=await b.api('catalog');
  assert.deepEqual(after.worlds,before.worlds);
  assert.deepEqual(after.maps,before.maps);
  assert.deepEqual(b.issues,[]);
  log('A37 空库制图、键盘撤销重做、恢复草稿、重开工程和导出，不改原包和既有世界',{spawn:archive.data.spawnPoints.length});
  // The malformed receipt lives only in the helper's empty test profile.
  const worldId=before.worlds[0].id;
  await b.api('worlds/backup',{worldId});
  const broken='p8-broken.json';
  await writeFile(join(b.root,'data','backups',broken),'{broken',{flag:'wx'});
  assert.deepEqual((await b.api('catalog')).unreadableBackups,[broken]);
  const previous=await b.evaluate('performance.timeOrigin');
  await b.send('Page.reload',{ignoreCache:true});
  await waitFor(()=>b.invoke((_,start)=>performance.timeOrigin!==start&&
    document.querySelectorAll('.setup-button').length>0,previous),'recovery catalog reload',5000);
  for(const [tab,panel] of [['世界','worlds'],['恢复点','backups']]){
    await b.button(tab);
    await waitFor(()=>b.invoke((_,panel,broken)=>{
      const view=document.querySelector('.setup-view-'+panel);
      return !!view&&!view.hidden&&view.innerText.includes(broken)&&view.innerText.includes('未更改的旧团');
    },panel,broken),'recovery warning '+tab,5000);
  }
  await wait(b,'.setup-backup-row');
  await frame(b,'A14-backup');
  assert.deepEqual(b.issues,[]);
}

async function select(b,q,value){
  const distance=await b.invoke((_,q,target)=>{
    const el=document.querySelector(q);
    el.scrollIntoView({block:'nearest'});el.focus();
    const index=[...el.options].findIndex(v=>v.value===target);
    if(index===-1)throw Error('missing option '+target);
    return index-el.selectedIndex;
  },q,value);
  for(let i=0;i<Math.abs(distance);i++)await key(b,distance>0?'ArrowDown':'ArrowUp');
  assert.equal(await b.invoke((_,q)=>document.querySelector(q).value,q),value);
}
const mode='[data-panel="environment"] select[name="mode"]';
const envButton='button[data-main-tool="environment"]';
async function enterEnvironment(b){
  await b.hit(envButton);
  await wait(b,mode);
  assert.ok(await b.invoke((a,q)=>a.getTool()==='environment'&&document.activeElement===document.querySelector(q),mode));
  await delay(320);
}
async function wall(b) {
  const pos=await b.invoke(a=>{
    const host=a.map.getContainer(),rect=host.getBoundingClientRect();
    const p=a.map.latLngToContainerPoint({lat:a.mapPackage.height-19.05,lng:14.4});
    return [rect.left+p.x*rect.width/host.offsetWidth,rect.top+p.y*rect.height/host.offsetHeight];
  });
  await b.click(...pos);
  await waitFor(()=>b.invoke(a=>!!a.environmentEditor.getPreview()?.event),'wall preview',4800);
}
const noPreview=b=>b.invoke(a=>!a.environmentEditor.getPreview());
const sceneEvents=b=>b.invoke(a=>a.world.getActiveScene().sceneEvents?.length??0);
const leaveCheck=b=>waitFor(()=>b.invoke((a,btn)=>!a.environmentEditor.getPreview()&&a.getTool()!=='environment'&&
  a.getActivePanel()!=='environment'&&document.activeElement===document.querySelector(btn),envButton),'environment focus',4000);
async function playerUI(b) {
  await b.hit('button[aria-label^="联机房间与玩家权限"]');
  await wait(b,'[data-mp-create-user] [name="userName"]');
  await fill(b,'[data-mp-create-user] [name="userName"]','灰衣斥候');
  await select(b,'[data-mp-create-user] [name="defaultActorId"]','scout');
  await b.button('创建玩家并生成密钥');
  const claim=await waitFor(()=>b.evaluate("document.querySelector('.multiplayer-key-value')?.textContent"),'claim',6000);
  await b.hit('[data-mp-close]');
  const player=await openChrome(join(b.root,'player'),{headless:true,width:1024,height:700});
  try {
    await player.send('Page.navigate',{url:await b.evaluate('location.origin')+'/'});
    await waitFor(()=>player.invoke(a=>!!a?.multiplayer),'player runtime',12000);
    await player.invoke((a,playerKey)=>a.multiplayer.connect({name:'灰衣斥候',requestedRole:'player',playerKey}),claim);
    await waitFor(()=>player.invoke(a=>a.multiplayer.getStatus().connected&&
      a.multiplayer.getStatus().session?.role==='player'&&a.multiplayer.canControlActor('scout')),'player owner',10000);
    assert.equal(await visible(player,envButton),false);
    await player.invoke(a=>a.environmentEditor.open());
    assert.notEqual(await player.invoke(a=>a.getTool()),'environment');
    for(const tool of ['aoe','inspect']){
      await player.hit('button[data-main-tool="'+tool+'"]');
      assert.equal(await player.invoke(a=>a.getTool()),tool);
    }
    await player.button('我的角色卡');
    await wait(player,'.entity-sheet[data-actor-id="scout"]');
    await player.hit('.entity-sheet[data-actor-id="scout"] [data-sheet-action="close"]');
    assert.deepEqual(player.issues,[]);
    log('A37 玩家独立登录、打开自有角色卡、范围与检查可用，环境编辑不可用');
  } finally {await player.close()}
}
async function gm(b){
  await reduced(b);
  const actor=createDefaultActor({id:'scout',name:'灰衣斥候',type:'pc',ruleset:pf1eRuleset});
  const sceneId=await b.invoke(a=>a.world.getActiveScene().id);
  const token={id:'pilot',actorId:actor.id,actorLink:true,placement:'map',floorId:'L4-1',x:18,y:22.5,diameterMeters:1,
    effects:[],visibility:{mode:'public',userIds:[]}};
  await b.invoke(async(a,actor,token,sceneId)=>{
    await a.world.performOperations([{type:'actor.upsert',payload:{actor}},{type:'token.create',payload:{sceneId,token}}],
      {source:'p8:ui-fixture'});
  },actor,token,sceneId);
  const position=()=>b.invoke(a=>{
    const {x,y,floorId}=a.tokens.get('pilot');
    return {x,y,floorId,actor:a.world.get().actors.find(v=>v.id==='scout')};
  });
  const initial=await position();
  await enterEnvironment(b);
  await wall(b);
  await b.button('取消预览');
  assert.ok(await noPreview(b));
  assert.equal(await sceneEvents(b),0);
  await wall(b);
  await key(b,'Escape');
  assert.ok(await noPreview(b));
  await key(b,'Escape');
  await leaveCheck(b);
  assert.equal(await sceneEvents(b),0);
  await enterEnvironment(b);
  await wall(b);
  await frame(b,'A37-preview');
  await b.button('确认修改');
  await key(b,'Enter');
  await waitFor(async()=>await sceneEvents(b)===1&&await noPreview(b),'commit exactly once',5000);
  await select(b,mode,'repair');
  await wall(b);
  await b.button('确认修复');
  await waitFor(async()=>await sceneEvents(b)===2&&await noPreview(b),'repair',5000);
  await b.button('退出');
  await leaveCheck(b);
  assert.deepEqual(await position(),initial);
  log('A37 GM 在旅店预览、取消、Esc 两级退出、确认和修复，棋子和角色卡没有变化',{events:await sceneEvents(b)});
  if(!await visible(b,'button[data-ui-panel="actors"]'))await b.button('展开侧栏');
  await b.hit('button[data-ui-panel="actors"]');
  await b.invoke(async a=>{await a.entities.openActor('scout')});
  await wait(b,'.entity-sheet[data-actor-id="scout"]');
  await b.hit('.entity-sheet[data-actor-id="scout"] [data-sheet-action="close"]');
  await b.hit('button[data-ui-sidebar="chat"]');
  await wait(b,'[data-chat-log]');
  assert.ok(await b.evaluate("document.querySelector('[data-chat-log]').innerText.includes('环境')"));
  await b.hit('button[data-ui-panel="current"]');
  await b.hit('summary[aria-label="管理与设置"]');
  assert.equal(await b.evaluate("document.querySelector('.ui-display [name=fieldMotion]').checked"),false);
  await b.hit('.ui-display [name=motion]');
  await select(b,'.ui-display [name=scale]','125');
  assert.equal(await b.evaluate("document.documentElement.dataset.reduceMotion"),'true');
  assert.equal(await b.evaluate("document.querySelector('.app-shell').style.getPropertyValue('--ui-scale')"),'1.25');
  await b.hit('summary[aria-label="管理与设置"]');
  await b.size(960,640);
  await enterEnvironment(b);
  await select(b,mode,'breach');
  await select(b,'[data-panel="environment"] select[name="scope"]','current');
  await frame(b,'A38-narrow');
  await wall(b);
  await key(b,'Escape');
  await key(b,'Escape');
  await leaveCheck(b);
  assert.equal(await sceneEvents(b),2);
  assert.deepEqual(await position(),initial);
  log('A38 角色卡、记录、设置、减少动态、125% 缩放与窄屏鼠标键盘');
  await b.size(1366,768);
  await b.hit('summary[aria-label="管理与设置"]');
  await select(b,'.ui-display [name=scale]','100');
  await b.hit('summary[aria-label="管理与设置"]');
  await playerUI(b);
  const room=await b.invoke(async a=>(await a.scenes.create({name:'空白副本'})).id);
  await enterEnvironment(b);
  await wall(b);
  await b.invoke(async(a,id)=>{await a.scenes.activate(id)},room);
  await waitFor(()=>b.invoke((a,id)=>a.world.getActiveScene().id===id&&a.getTool()!=='environment'&&
    !a.environmentEditor.getPreview()&&!document.activeElement.closest('[data-panel="environment"]'),room),'scene switch',5000);
  assert.equal(await sceneEvents(b),0);
  await enterEnvironment(b);
  await wall(b);
  await b.invoke(a=>a.multiplayer.disconnect());
  await waitFor(()=>b.invoke(a=>a.getTool()!=='environment'&&!a.environmentEditor.getPreview()&&
    !document.activeElement.closest('[data-panel="environment"]')),'disconnect',5000);
  assert.equal(await visible(b,envButton),false);
  assert.deepEqual(b.issues,[]);
  log('A37 切场与断线清除选区和编辑焦点');
}
async function run(config,fn){
  await withLocalGM(config,async b=>{
    try {await fn(b)}
    catch(err){
      console.error('step',fn.name,'issues',b.issues,await b.invoke(a=>({focus:document.activeElement.tagName,
        tool:a?.getTool(),panel:a?.getActivePanel(),modal:!!document.querySelector('dialog[open]'),
        tabs:[...document.querySelectorAll('.ui-sidebar-tab')].map(v=>[v.title,v.textContent,v.getClientRects().length]),
        status:document.querySelector('.preview-summary')?.innerText.slice(0,120)})));
      throw err;
    }
  });
}
if(!process.argv[3]||process.argv[3]==='setup')await run(options,setup);
if(!process.argv[3]||process.argv[3]==='gm')await run({...options,mapFile:fixture},gm);
