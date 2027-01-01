// Drive only a new local Chrome profile and a disposable desktop service.
// Never send test operations to a running game or an installed data directory.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { closeOwnedBrowser, rejectPendingCdp } from './owned-browser-close.mjs';
import { benchmarkPackagePaths } from './lan-benchmark-support.mjs';

export async function waitFor(fn, label, ms = 30000) {
  const end = Date.now() + ms;
  let error;
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value; }
    catch (e) { error = e; }
    await delay(55);
  }
  throw Error(label + ' timed out' + (error ? ': ' + error.message : ''));
}

function chromePath() {
  const configured = process.env.RPGMAP_BENCHMARK_BROWSER_EXECUTABLE;
  const candidates = configured ? [configured] : [process.env.ProgramFiles, process.env.LOCALAPPDATA, process.env['ProgramFiles(x86)']]
    .filter(Boolean).map(base => path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  const file = candidates.find(f => path.isAbsolute(f) && existsSync(f));
  if (!file) throw Error('Local Chrome not found. Set RPGMAP_BENCHMARK_BROWSER_EXECUTABLE.');
  return file;
}

function temporaryHost(resources, root, seedBundled) {
  const { serverPath, appDirectory } = benchmarkPackagePaths(resources);
  const gm = randomUUID(), manager = randomUUID();
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^RPGMAP_/i.test(k)));
  let child, origin;
  async function start() {
    if (!existsSync(serverPath) || !existsSync(path.join(appDirectory, 'index.html'))) throw Error('Build the desktop runtime first.');
    child = spawn(process.execPath, [serverPath], { cwd: path.dirname(serverPath), windowsHide: true,
      stdio: ['ignore','pipe','pipe','ipc'], env: { ...cleanEnv,
        HOST:'127.0.0.1', PORT:'0', NODE_ENV:'test', RPGMAP_GM_SECRET:gm, RPGMAP_MANAGER_SECRET:manager,
        RPGMAP_DATA_DIR:path.join(root,'data'), RPGMAP_DISCOVERY_DIR:path.join(root,'discovery'),
        RPGMAP_STATIC_DIR:appDirectory, RPGMAP_PUBLIC_DIR:appDirectory, RPGMAP_BUNDLED_MAPS_DIR:seedBundled?path.resolve(resources,'bundled-maps'):'' } });
    let log = '';
    child.stderr.resume();
    child.stdout.setEncoding('utf8').on('data', s => {
      if (log.length < 24000) log += s;
    });
    const port = await waitFor(() => log.match(/Local\s+: http:\/\/127\.0\.0\.1:(\d+)/)?.[1], 'desktop service');
    origin = 'http://127.0.0.1:' + port;
  }
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode) return;
    if (child.connected) child.send('rpgmap.shutdown');
    try { await waitFor(() => child.exitCode !== null, 'service shutdown', 12000); }
    catch (error) { child.kill(); throw error; }
  }
  async function api(route, body) {
    const res = await fetch(origin+'/api/manage/'+route,{method:body===undefined?'GET':'POST',
      headers:{origin,'X-RPGmap-Manager':manager,'Content-Type':Buffer.isBuffer(body)?'application/octet-stream':'application/json'},
      body:body===undefined?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
    const result=await res.json();
    if(!res.ok)throw Error(route+' '+res.status+' '+(result.message||result.error?.message||result.code));
    return result;
  }
  async function activate(mapFile, ruleset) {
    const ref = await api('maps',await readFile(mapFile));
    const created = await api('worlds',{name:'P8 本机回归',mapPackage:{id:ref.id,version:ref.version},ruleset});
    const change = await api('worlds/activate',{worldId:created.id});
    if (change.restartRequired !== false) await waitFor(() => child.exitCode !== null, 'world activation');
    if (child.exitCode !== null) await start();
    return {id:ref.id,version:ref.version,fingerprint:ref.fingerprint};
  }
  return { start, stop, activate, api, gm, manager, get origin(){return origin;} };
}

export async function openChrome(profile, {headless, width, height, paired=false, activate=true}) {
  // Use a specific display on a multi-monitor desk without changing any
  // system settings. The measured page size is fixed independently below.
  const position=headless?'0,0':process.env.RPGMAP_P8_WINDOW_POSITION||'0,0';
  if(!/^-?\d{1,6},-?\d{1,6}$/.test(position))throw Error('Expected x,y for RPGMAP_P8_WINDOW_POSITION');
  const chrome = spawn(chromePath(), [
    ...(headless ? ['--headless=new'] : paired ? [
      '--disable-background-timer-throttling','--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows','--disable-features=CalculateNativeWinOcclusion',
    ] : []), '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking','--force-device-scale-factor=1',
    '--user-data-dir='+profile, '--remote-debugging-port=0','--window-position='+position,
    '--window-size='+(width+16)+','+(height+125),headless?'about:blank':'--app=about:blank'
  ], {stdio:'ignore',windowsHide:!!headless});
  let ws, serial = 1;
  const pending = new Map(), listeners = new Set(), issues = [];
  try {
    const port = await waitFor(async () => Number((await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]), 'Chrome');
    const endpoint = 'http://127.0.0.1:'+port;
    const target = await waitFor(async () => (await (await fetch(endpoint+'/json/list')).json()).find(t=>t.type==='page'), 'Chrome tab');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve,reject) => { ws.onopen=resolve; ws.onerror=reject; });
    ws.onclose=() => rejectPendingCdp(pending, 'CDP closed');
    ws.onmessage=e => {
      const msg=JSON.parse(e.data);
      const p=pending.get(msg.id);
      if (p) {
        clearTimeout(p.timer);
        pending.delete(msg.id);
        if (msg.error) p.reject(Error(msg.error.message)); else p.resolve(msg.result);
      } else {
        if (msg.method==='Runtime.exceptionThrown')
          issues.push(msg.params.exceptionDetails?.exception?.description||'Script exception');
        if (msg.method==='Network.responseReceived' && msg.params.response.status>=400)
          issues.push(new URL(msg.params.response.url).pathname+' '+msg.params.response.status);
        for (const fn of listeners) fn(msg.method,msg.params);
      }
    };
    const send=(method,params={},ms=45000)=>new Promise((resolve,reject)=>{
      const id=serial++;
      const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timed out'));},ms);
      pending.set(id,{resolve,reject,timer});
      ws.send(JSON.stringify({id,method,params}));
    });
    const evaluate=async (expression,timeoutMs=100000)=>{
      const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},timeoutMs);
      if (r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
      return r.result?.value;
    };
    const invoke=(fn,...args)=>evaluate('('+fn+')(document.querySelector("#app")?.rpgMapApp,...'+JSON.stringify(args)+')');
    const on=fn=>{listeners.add(fn);return ()=>listeners.delete(fn);};
    const size=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    const screen=async file=>{
      const {data}=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
      return writeFile(file,Buffer.from(data,'base64'));
    };
    const mouse=(type,x,y,other={})=>send('Input.dispatchMouseEvent',{type,x,y,...other});
    const click=async (x,y)=>{
      await mouse('mouseMoved',x,y);
      await mouse('mousePressed',x,y,{button:'left',buttons:1,clickCount:1});
      await mouse('mouseReleased',x,y,{button:'left',clickCount:1});
    };
    const hit=async (target,byName=false)=>{
      const coords=await waitFor(()=>invoke((a,q,name)=>{
        const el=name?Array.from(document.querySelectorAll('button')).find(e=>!e.disabled&&e.getClientRects().length&&
          (e.textContent.trim()===q||e.getAttribute('aria-label')===q)):document.querySelector(q);
        if (!el || el.disabled) return null;
        if(!el.closest('#map,svg.map-drawing')) el.scrollIntoView({block:'nearest'});
        const r=el.getBoundingClientRect();
        return r.width&&r.height?[r.left+r.width/2,r.top+r.height/2]:null;
      },target,byName),target,12000);
      await click(...coords);
    };
    const view=async ([x,y],zoom=5)=> {
      await invoke((a,x,y,z)=>{a.map.setView({lng:x,lat:a.mapPackage.height-y},z,{animate:false});},x,y,zoom);
      await delay(250);
    };
    await Promise.all(['Page.enable','Runtime.enable','Network.enable'].map(m=>send(m)));
    await size(width,height);
    if (!headless && activate) await send('Page.bringToFront');
    return {send,evaluate,invoke,on,size,screen,mouse,click,hit,view,issues,
      button:label=>hit(label,true),version:(await send('Browser.getVersion')).product,
      async close(){
        try { await closeOwnedBrowser({process:chrome,send,pending,timeoutMs:12000}); }
        catch (error) { if(chrome.exitCode===null)chrome.kill(); throw error; }
      }};
  } catch(e) { ws?.close(); if(chrome.exitCode===null)chrome.kill(); throw e; }
}

export async function withLocalGM({resources,mapFile,sampleData,seedBundled=false,mode='visible',width=1920,height=1080,headless=false,
  paired=false,ruleset={id:'pf1e',version:'1.0.0'}},test) {
  if (sampleData && mapFile) throw Error('Use a saved fixture or import a map, not both');
  const play=!!(mapFile||sampleData);
  const tmp=await realpath(tmpdir());
  const root=await mkdtemp(path.join(tmp,'rpgmap-p8-local-'));
  const label=randomUUID();
  await writeFile(path.join(root,'owner'),label,{flag:'wx'});
  const host=temporaryHost(path.resolve(resources),root,seedBundled);
  let browser;
  try {
    // Replay the snapshot and its operation log together. Never open the
    // fixture itself as the host's writable data directory or copy symlinks.
    if (sampleData) await cp(sampleData,path.join(root,'data'),{
      recursive:true,errorOnExist:true,force:false,
      async filter(file){
        const stat=await lstat(file);
        if (!stat.isDirectory()&&!stat.isFile()) throw Error('Invalid file in P8 sample data');
        return true;
      },
    });
    const started=performance.now();
    await host.start();
    const startupMs=performance.now()-started;
    const map=mapFile?await host.activate(mapFile,ruleset):null;
    browser=await openChrome(path.join(root,'chrome'),{headless,width,height,paired});
    const { send, invoke, evaluate }=browser;
    const downloads=path.join(root,'downloads');
    await mkdir(downloads);
    await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
    const authorize=()=>send('Network.setCookie',{url:host.origin,name:'rpgmap_manager',value:host.manager,httpOnly:true});
    await authorize();
    await send('Page.addScriptToEvaluateOnNewDocument',{source:
      'if(location.protocol==="http:"){localStorage.setItem("rpgmap.diagnostics.enabled","true");localStorage.setItem("rpgmap.diagnostics.rooms",'+JSON.stringify(mode)+')}'});
    const enter=async(query={})=>{
      const target=new URL(play?'/':'/setup',host.origin);
      target.search=new URLSearchParams(query);
      await send('Page.navigate',{url:target.href});
      if (play) {
        await waitFor(()=>evaluate('!!document.querySelector("#app")?.rpgMapApp?.multiplayer'),'game load');
        await invoke((a,gm)=>a.multiplayer.connect({requestedRole:'gm',name:'主持人',gmSecret:gm}),host.gm);
        await waitFor(()=>invoke(a=>a.multiplayer?.getStatus().connected && a.multiplayer.getStatus().session?.role==='gm'),'local GM');
        await invoke(a=>{a.diagnostics.setEnabled(true);a.diagnostics.reset();});
      } else await waitFor(()=>evaluate('location.pathname==="/setup"&&document.querySelector(".setup-panel, .setup-button")'),'setup');
    };
    const t0=performance.now();
    await enter();
    const loadMs=performance.now()-t0;
    const restartHost=async()=>{
      // Leave the previous origin before closing its server. In particular,
      // no pending client retry should survive into the restarted World.
      const start=performance.now(),previous=host.origin;
      await send('Page.navigate',{url:'about:blank'});
      await waitFor(()=>evaluate("location.href==='about:blank'"),'leave local GM');
      await host.stop();
      const stopped=performance.now();
      await host.start();
      await authorize();
      const ready=performance.now();
      await enter();
      return {shutdownMs:stopped-start,startupMs:ready-stopped,loadMs:performance.now()-ready,
        changedPort:previous!==host.origin};
    };
    return await test({...browser,root,map,downloads,startupMs,loadMs,api:host.api,enter,restartHost,headless});
  } finally {
    try { await browser?.close(); }
    finally {
      await host.stop();
      if (path.dirname(root)!==tmp || !path.basename(root).startsWith('rpgmap-p8-local-') ||
          path.relative(root,await realpath(root)) || (await readFile(path.join(root,'owner'),'utf8'))!==label) throw Error('Invalid temporary session');
      await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  }
}
