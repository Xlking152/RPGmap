// Exercise the real ES modules in a local Chrome profile. No campaign, user
// database, extension or existing browser session is loaded by this check.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'vite';
import { closeOwnedBrowser, rejectPendingCdp } from './owned-browser-close.mjs';

const chrome = process.env.RPGMAP_SMOKE_BROWSER_EXECUTABLE || [process.env.ProgramFiles, process.env['ProgramFiles(x86)'],
  process.env.LOCALAPPDATA].filter(Boolean).map(base => join(base, 'Google/Chrome/Application/chrome.exe')).find(existsSync);
if (!chrome) throw new Error('Set RPGMAP_SMOKE_BROWSER_EXECUTABLE to the local Chrome executable');
const bundle = await build({ configFile:false, publicDir:false, logLevel:'error', build:{
  write:false, minify:false, cssCodeSplit:false,
  lib:{entry:resolve('tests/browser/card-studio.js'),formats:['es'],fileName:'check'},
} });
const outputs = new Map([bundle].flat().flatMap(result => result.output.map(file => ['/' + file.fileName,file])));
const entry = [...outputs].find(([,file]) => file.isEntry)[0];
const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  [...outputs.keys()].filter(name => name.endsWith('.css')).map(name => `<link rel="stylesheet" href="${name}">`).join('') +
  `<style>body{background:#e3edeb;margin:0}</style><script type="module" src="${entry}"></script>`;
const server = createServer((req,res) => {
  if (req.url === '/') { res.setHeader('Content-Type','text/html'); return res.end(html); }
  const file = outputs.get(req.url);
  if (!file) { res.writeHead(404); return res.end(); }
  res.setHeader('Content-Type',file.type === 'chunk' ? 'text/javascript' : 'text/css');
  res.end(file.code || file.source);
});
const profile = await mkdtemp(join(tmpdir(),'rpgmap-check-cards-'));
const pending = new Map(), exceptions = [];
let socket, child, seq = 0;
async function retry(fn) {
  const until = Date.now() + 30000;
  let last;
  do {
    try { const value = await fn(); if (value) return value; } catch (err) { last = err; }
    await delay(120);
  } while (Date.now() < until);
  throw last || new Error('Chrome did not finish ' + exceptions.join('\n'));
}
function send(method,params = {}) {
  return new Promise((resolve,reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Timeout ' + method)); },30000);
    pending.set(id,{resolve,reject,timer});
    socket.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression) {
  const output = await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if (output.exceptionDetails) throw new Error(output.exceptionDetails.exception?.description || output.exceptionDetails.text);
  return output.result.value;
}
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  child = spawn(chrome,['--headless=new','--disable-background-networking','--disable-extensions','--no-first-run',
    '--no-default-browser-check','--remote-debugging-port=0','--user-data-dir=' + profile, url],{windowsHide:true,stdio:'ignore'});
  const endpoint = await retry(async () => {
    const port = Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);
    if (!port) return;
    const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    return list.find(t => t.type === 'page' && t.url === url)?.webSocketDebuggerUrl;
  });
  socket = new WebSocket(endpoint);
  await once(socket,'open');
  socket.onclose = () => rejectPendingCdp(pending,'Chrome disconnected');
  socket.onmessage = e => {
    const msg = JSON.parse(e.data);
    if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    const item = pending.get(msg.id);
    if (!item) return;
    pending.delete(msg.id);
    clearTimeout(item.timer);
    if (msg.error) item.reject(new Error(msg.error.message)); else item.resolve(msg.result);
  };
  await send('Runtime.enable');
  await retry(() => evaluate("typeof window.runCardChecks === 'function'"));
  let exported;
  for (const method of ['Card','Template','Catalogue','Legacy','Transfer','Extension','Portable','Journey']) for (const [width,height] of [[1366,850],[390,844]]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    const downloadPath = join(profile,'exports-' + width);
    if (method==='Journey') await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath});
    const result = await evaluate('window.run' + method + 'Checks()');
    if (method==='Journey') {
      const data = await retry(()=>readFile(join(downloadPath,'pf1e-rule-cards.json'),'utf8'));
      exported = JSON.parse(data);
      result.roundtrip = await evaluate('window.verifyJourney(' + JSON.stringify(data) + ')');
      if (process.env.RPGMAP_CARD_SHOTS) await writeFile(join(process.env.RPGMAP_CARD_SHOTS,'journey-'+width+'.json'),data);
    }
    if (exceptions.length) throw new Error(exceptions.join('\n'));
    console.log(JSON.stringify({ width, ...result }));
    if (process.env.RPGMAP_CARD_SHOTS) {
      const { data } = await send('Page.captureScreenshot',{format:'png'});
      await writeFile(join(process.env.RPGMAP_CARD_SHOTS,method + '-' + width + '.png'),Buffer.from(data,'base64'));
    }
  }
  if (process.env.RPGMAP_CARD_PRACTICE) {
    const { practiceCheck } = await import('../tests/browser/card-practice.mjs');
    const file = pathToFileURL(resolve(process.env.RPGMAP_CARD_PRACTICE)).href;
    await send('Emulation.setDeviceMetricsOverride',{width:1366,height:900,deviceScaleFactor:1,mobile:false});
    await send('Page.navigate',{url:file});
    await retry(()=>evaluate("location.href === " + JSON.stringify(file) + " && document.querySelector('#pile button') !== null"));
    try {
      console.log(JSON.stringify(await evaluate('('+practiceCheck.toString()+')()')));
      if (exceptions.length) throw new Error(exceptions.join('\n'));
    } finally {
      if (process.env.RPGMAP_CARD_SHOTS) {
        const {data} = await send('Page.captureScreenshot',{format:'png'});
        await writeFile(join(process.env.RPGMAP_CARD_SHOTS,'Practice.png'),Buffer.from(data,'base64'));
      }
    }
  }
  if (process.argv.includes('--infinite-worker')) {
    const { checkInfiniteRoom } = await import('../tests/browser/infinite-room.mjs');
    await checkInfiniteRoom({ resources:process.env.RPGMAP_CARD_RESOURCES || 'artifact/desktop-stage/resources', send, evaluate });
    if (exceptions.length) throw new Error(exceptions.join('\n'));
  }
  if (process.argv.includes('--rule-interfaces')) {
    const { checkRuleInterfaces } = await import('../tests/browser/ruleset-room.mjs');
    await checkRuleInterfaces({ resources:process.env.RPGMAP_CARD_RESOURCES || 'artifact/desktop-stage/resources', send, evaluate });
    if (exceptions.length) throw new Error(exceptions.join('\n'));
    const { checkReactionRoom } = await import('../tests/browser/reaction-room.mjs');
    await checkReactionRoom({ resources:process.env.RPGMAP_CARD_RESOURCES || 'artifact/desktop-stage/resources', send, evaluate });
    if (exceptions.length) throw new Error(exceptions.join('\n'));
  }
  if (process.argv.includes('--room')) {
    const { cardRoomCheck } = await import('../tests/browser/card-room.mjs');
    await cardRoomCheck({resources:process.env.RPGMAP_CARD_RESOURCES || 'artifact/desktop-stage/resources',pack:exported,
      send,evaluate,capture:async role=>{
        if (!process.env.RPGMAP_CARD_SHOTS) return;
        const {data} = await send('Page.captureScreenshot',{format:'png'});
        await writeFile(join(process.env.RPGMAP_CARD_SHOTS,'Room-'+role+'.png'),Buffer.from(data,'base64'));
      }});
    if (exceptions.length) throw new Error(exceptions.join('\n'));
  }
} finally {
  server.close();
  if (child?.pid && child.exitCode == null) {
    if (socket?.readyState === 1) await closeOwnedBrowser({process:child,send,pending,label:'Card checks'});
    else { const exited = once(child,'exit'); child.kill(); await exited; }
  }
  socket?.close();
  // This path is the unique empty directory created by mkdtemp above.
  await rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:150});
}
