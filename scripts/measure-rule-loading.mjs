import {currentStage} from './current-stage.mjs';
// Measure the staged app on loopback. Never attach to a running Chrome or
// inherit the user's active world, installed packages, books or credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';
import { buildRulesetPackage } from './build-ruleset.mjs';
import { closeOwnedBrowser, rejectPendingCdp } from './owned-browser-close.mjs';

const resources = await currentStage(process.env.RPGMAP_CARD_RESOURCES || 'artifact/desktop-stage/resources');
const script = join(resources,'server/server.mjs');
const app = join(resources,'app');
const chrome = process.env.RPGMAP_CHROME || join(process.env.ProgramFiles || 'C:/Program Files','Google/Chrome/Application/chrome.exe');
const env = Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^RPGMAP_/i.test(key)));
const manager = randomUUID(), gm = randomUUID();
const switching = process.argv.includes('--switch');
const control = process.argv.includes('--no-bfcache');
await Promise.all([script,chrome,join(app,'index.html')].map(file=>access(file)));
const root = await mkdtemp(join(tmpdir(),'rpgmap-load-'));
const data = join(root,'data');

async function serve(id,run) {
  const start = performance.now();
  const child = spawn(process.execPath,[script],{
    windowsHide:true,stdio:['ignore','pipe','pipe','ipc'],
    env:{...env,NODE_ENV:'test',HOST:'127.0.0.1',PORT:'0',RPGMAP_MANAGER_SECRET:manager,
      RPGMAP_GM_SECRET:gm,RPGMAP_DATA_DIR:data,RPGMAP_COMPENDIUMS_DIR:join(data,'compendiums'),
      RPGMAP_STATIC_DIR:app,RPGMAP_PUBLIC_DIR:app,RPGMAP_MCP_ENABLED:'0',...(id && {RPGMAP_WORLD_ID:id})},
  });
  const done = once(child,'exit');
  let timer,output = '';
  try {
    const origin = await new Promise((accept,reject)=>{
      const fail = () => reject(new Error('Test server did not start. ' + output.slice(-250)));
      timer = setTimeout(fail,15000);
      done.then(fail,reject);
      child.stderr.on('data',chunk=>{ output = (output + chunk).slice(-4096); });
      child.stdout.on('data',chunk=>{
        output = (output + chunk).slice(-4096);
        const match = output.match(/Local\s+: (http:\/\/127\.0\.0\.1:\d+)/);
        if (match) accept(match[1]);
      });
    });
    const request = async (route,input) => {
      const reply = await fetch(origin+'/api/manage/'+route,{method:'POST',headers:{Origin:origin,'x-rpgmap-manager':manager},
        body:input instanceof Uint8Array ? input : JSON.stringify(input)});
      const result = await reply.json();
      assert.ok(reply.ok,route+' '+(result.code || result.error));
      return result;
    };
    return await run(request,origin,Math.round(performance.now()-start));
  } finally {
    clearTimeout(timer);
    if (child.connected) child.send('rpgmap.shutdown');
    const kill = setTimeout(()=>child.kill(),6500);
    try { await done; } finally { clearTimeout(kill); }
  }
}

async function seed(request) {
  const {id,version} = await request('maps',buildMapArchive({data:createMinimalReferencePackage()}));
  const tiny = await request('rulesets',(await buildRulesetPackage(minimalRuleset)).bytes);
  const rooms = [];
  for (const ruleset of [{id:'pf1e',version:'1.0.0'},{id:'infinite-horror',version:'1.1.0'},{id:tiny.id,version:tiny.version}]) {
    const room = await request('worlds',{name:ruleset.id,ruleset,mapPackage:{id,version}});
    assert.ok(room.id);
    rooms.push({id:room.id,ruleset});
  }
  if (switching) await request('worlds/activate',{worldId:rooms[0].id});
  return rooms;
}

async function withChrome(run) {
  const profile = await mkdtemp(join(root,'chrome-'));
  const browser = spawn(chrome,['--headless=new',...(control ? ['--disable-features=BackForwardCache'] : []),
    '--disable-background-networking','--disable-extensions','--no-first-run',
    '--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],
    {windowsHide:true,stdio:'ignore'});
  const pending = new Map();
  let seq = 0, ws;
  const send = (method,params = {}) => new Promise((accept,reject)=>{
    const id = ++seq;
    const timer = setTimeout(()=>{ pending.delete(id); reject(Error('Timeout '+method)); },22000);
    pending.set(id,{accept,reject,timer});
    ws.send(JSON.stringify({id,method,params}));
  });
  try {
    let endpoint;
    for (let i=0; i<120 && !endpoint; i++) {
      await delay(60);
      try {
        const port = Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);
        if (!port) continue;
        const targets = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
        endpoint = targets.find(e=>e.type==='page' && e.url==='about:blank')?.webSocketDebuggerUrl;
      } catch { /* Chrome has not published its new profile's port yet. */ }
    }
    assert.ok(endpoint,'Isolated Chrome did not start');
    ws = new WebSocket(endpoint);
    await once(ws,'open');
    ws.onmessage = event => {
      const msg = JSON.parse(event.data), slot = pending.get(msg.id);
      if (!slot) return;
      clearTimeout(slot.timer);
      pending.delete(msg.id);
      if (msg.error) slot.reject(Error(msg.error.message));
      else slot.accept(msg.result);
    };
    ws.onclose = () => rejectPendingCdp(pending,'closed');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setCacheDisabled',{cacheDisabled:true});
    await send('Emulation.setDeviceMetricsOverride',{width:1366,height:850,deviceScaleFactor:1,mobile:false});
    return await run(send);
  } finally {
    if (ws?.readyState === 1) await closeOwnedBrowser({process:browser,send,pending,label:'Loading benchmark'});
    else if (browser.exitCode === null && !browser.signalCode) {
      const exit = once(browser,'exit');
      browser.kill();
      await exit;
    }
  }
}

// These functions run inside the real client. The page clock starts at navigation.
async function joinRoom(secret,worldId) {
  const until = performance.now()+12500;
  async function wait(check) {
    while (performance.now()<until) {
      if (check()) return;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    throw Error('GM connection timed out');
  }
  const app = () => document.querySelector('#app')?.rpgMapApp;
  await wait(()=>app()?.multiplayer);
  const ready = Math.round(performance.now()), api = app();
  await api.multiplayer.connect({name:'基线测试主持人',requestedRole:'gm',gmSecret:secret});
  await wait(()=>api.multiplayer.getStatus().connected && api.multiplayer.getStatus().session?.role==='gm'
    && api.world.get()?.id===worldId);
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  return {ready,joined:Math.round(performance.now()),rule:api.world.get().ruleset};
}

async function exercise(rule) {
  const app = document.querySelector('#app').rpgMapApp;
  async function wait(selector) {
    const end = performance.now()+5000;
    while (!document.querySelector(selector)) {
      if (performance.now()>end) throw Error('Timeout '+selector);
      await new Promise(resolve=>setTimeout(resolve,12));
    }
    return document.querySelector(selector);
  }
  const open = async selector => (await wait(selector)).click();
  const times = {};
  if (rule.id === 'pf1e') {
    const start = performance.now();
    await open('[data-compendium-browser-tool]');
    await wait('[data-cb-folder]');
    times.normal = Math.round(performance.now()-start);
    const opened = performance.now();
    await open('[data-cb-cards]');
    const row = await wait('.rc-catalogue[open] [data-row]');
    times.list = Math.round(performance.now()-opened);
    const selected = performance.now();
    row.click();
    await wait('.rc-catalogue [data-detail] .rc-face');
    times.detail = Math.round(performance.now()-selected);
    const studio = performance.now();
    await open('.rc-catalogue [data-rc=studio]');
    await wait('dialog[open][aria-label="制作规则卡"]');
    times.studio = Math.round(performance.now()-studio);
    await open('dialog[open][aria-label="制作规则卡"] [data-rc-close]');
    await open('.rc-catalogue[open] [data-rc-close]');
    await open('[data-cb-close]');
  }
  const start = performance.now();
  await app.dice3d.openAppearanceEditor();
  await open('[data-editor-close]');
  times.diceMs = Math.round(performance.now()-start);
  return times;
}

function resourcesUsed() {
  return performance.getEntriesByType('resource').map(e=>{
    const url = new URL(e.name);
    return {path:url.pathname,view:url.searchParams.get('view'),encoded:e.encodedBodySize,decoded:e.decodedBodySize};
  });
}

async function sample(send,origin,room,since) {
  const evaluate = async (fn,...args) => {
    const expression = '('+fn.toString()+')(...'+JSON.stringify(args)+')';
    const reply = await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  };
  async function heap() {
    await send('HeapProfiler.collectGarbage');
    return Math.round((await send('Runtime.getHeapUsage')).usedSize/1024);
  }
  await send('Page.navigate',{url:origin+'/'});
  for (let i=0; i<100; i++) {
    if (await evaluate(()=>location.origin).catch(()=>null) === origin) break;
    await delay(30);
  }
  const result = await evaluate(joinRoom,gm,room.id);
  if (since) result.switchMs = Math.round(performance.now()-since);
  const {id,version} = result.rule;
  assert.equal(id,room.ruleset.id);
  assert.equal(version,room.ruleset.version);
  const entries = await evaluate(resourcesUsed);
  const scripts = entries.filter(e=>/\.m?js$/.test(e.path));
  const ruleEntries = scripts.filter(e=>e.path.endsWith('/files/entry.mjs'));
  assert.equal(ruleEntries.length,1);
  assert.ok(ruleEntries[0].path.includes('/'+id+'/'+version+'/'));
  assert.ok(!scripts.some(e=>/\/(?:rule-card-editor|dice-3d-engine|compendium-browser|lazy-runtime-tools)-/.test(e.path)));
  assert.equal(entries.some(e=>e.path.endsWith('/pf1e-spell-index')),id==='pf1e');
  result.count = scripts.length;
  result.encoded = scripts.reduce((n,e)=>n+e.encoded,0);
  result.decoded = scripts.reduce((n,e)=>n+e.decoded,0);
  result.joinKiB = await heap();
  result.joinDom = await send('Memory.getDOMCounters');
  if (!switching) {
    result.use = await evaluate(exercise,result.rule);
    result.closedKiB = await heap();
    result.closedDom = await send('Memory.getDOMCounters');
    result.assets = await evaluate(resourcesUsed);
    if (id==='pf1e') {
      const cards = result.assets.filter(e=>e.path.endsWith('/compendiums/cards'));
      assert.deepEqual(cards.map(e=>e.view),['directory','detail']);
    }
    await evaluate(()=>{document.querySelector('#app').rpgMapApp.destroy();});
    await delay(140);
    result.afterKiB = await heap();
    result.afterDom = await send('Memory.getDOMCounters');
  }
  return result;
}

try {
  const rooms = await serve(null,seed), rows = [];
  if (switching) {
    // Keep one browser and tab. An activation that changes worlds requires
    // restarting the server. Include that in switchMs, exclude heap collection.
    await withChrome(async send=>{
      let since;
      for (let i=0; i<=9; i++) {
        await serve(null,async (request,origin,startup)=>{
          const result = await sample(send,origin,rooms[i%3],since);
          if (i) rows.push({startup,...result});
          if (i===9) return;
          since = performance.now();
          const change = await request('worlds/activate',{worldId:rooms[(i+1)%3].id});
          assert.equal(change.restartRequired,true);
        });
      }
    });
  } else {
    for (let i=0; i<3; i++) {
      for (const room of rooms.slice(i).concat(rooms.slice(0,i))) {
        await serve(room.id,async (_,origin,startup)=>{
          const result = await withChrome(send=>sample(send,origin,room));
          rows.push({startup,...result});
        });
      }
    }
  }
  console.log(JSON.stringify(rows,null,2));
} finally {
  assert.equal(resolve(root,'..'),resolve(tmpdir()));
  await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
