import { calibratedGrid, gridCenter } from '../src/engine/tactical-grid.js';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:net';
import { readFile, readdir, mkdir, mkdtemp, rm, writeFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDefaultActor } from '../src/actor/model.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { movementMetersPerPixel, recommendedMovementStep, snapMovementPoint } from '../src/movement/snap.js';
import { applyDocumentChanges } from '../src/documents/changes.js';
import { OriginWebSocket } from './desktop-origin-websocket.mjs';
import { createWorldWal, worldWalChecksum } from '../deployment/local-server/world-wal.mjs';
import { applyWorldOperationPatch } from '../src/world/operations.js';
import { runDesktopSceneLifecycleAudit, validateSceneLifecycleOptions } from './desktop-scene-lifecycle-audit.mjs';
import { withoutMovementDialog, createDesktopPlayerBrowserAudit, validatePlayerBrowserOptions } from './desktop-player-browser-audit.mjs';
import { expectedUpgradeFixture, selectInstalledMap, upgradeFixtureState, verifyBundledCatalogue } from './desktop-map-selection.mjs';
import { checkEditorImport, desktopAuditProfile, prepareStreetSample, runDesktopEditorAudit, verifyEditorSession } from './desktop-editor-audit.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argumentsByName = new Map(process.argv.slice(2).map(argument => {
  const at = argument.indexOf('='); return at < 0 ? [argument, true] : [argument.slice(0, at), argument.slice(at + 1)];
}));
// The development app ignores RPGMAP_DATA_DIR and uses its own persistent profile.
if (process.env.GITHUB_ACTIONS !== 'true' && !argumentsByName.get('--exe')) {
  throw Error('本机实装验收请用 --exe= 指定正式候选程序。临时开发试跑请用 npm run dev:desktop。');
}
const executable = path.resolve(argumentsByName.get('--exe') || path.join(root, 'artifact', 'desktop', 'win-unpacked', 'RPGmap.exe'));
const dataRoot = path.join(root, 'artifact', 'desktop-smoke', 'UserData');
const evidenceRoot = path.join(root, 'artifact', 'desktop-smoke', 'evidence');
const mapFile = argumentsByName.get('--map') ? path.resolve(argumentsByName.get('--map')) : null;
const reuseData = argumentsByName.has('--reuse-data');
const installer = argumentsByName.get('--installer') ? path.resolve(argumentsByName.get('--installer')) : null;
const captureScreenshots = argumentsByName.has('--screenshots');
const legacyDirectory = argumentsByName.get('--legacy-directory') ? path.resolve(argumentsByName.get('--legacy-directory')) : null;
const prepareUpgradeFixture = argumentsByName.has('--prepare-upgrade-fixture');
const verifyUpgradeFixture = argumentsByName.has('--verify-upgrade-fixture');
const exerciseExistingInput = argumentsByName.has('--exercise-input');
const verifyBundledLifecycle = argumentsByName.has('--verify-bundled-lifecycle');
const sceneAudit = argumentsByName.has('--scene-audit');
const sceneLifecycleAudit = argumentsByName.has('--scene-lifecycle-audit');
const playerBrowserAudit = argumentsByName.has('--player-browser-audit');
const minimalMapFile = argumentsByName.get('--minimal-map') ? path.resolve(argumentsByName.get('--minimal-map')) : null;
const expectedSource = argumentsByName.get('--expected-source') || process.env.RPGMAP_SMOKE_EXPECTED_SOURCE_COMMIT;
const bundledMapsDir = path.join(path.dirname(executable), 'resources', 'bundled-maps');
const bundledMapFiles = await readdir(bundledMapsDir).then(entries => entries.filter(name => name.endsWith('.rpgmap'))).catch(() => []);
const hasBundledMaps = bundledMapFiles.length > 0;
if (installer && !reuseData && !mapFile && !hasBundledMaps) throw new Error('A running-application installer smoke requires --map or bundled maps to exercise a persisted World.');
if (prepareUpgradeFixture && (reuseData || installer || legacyDirectory || verifyBundledLifecycle)) throw new Error('Upgrade preparation is a separate, normally closed fixture run.');
if (verifyUpgradeFixture && (!reuseData || !exerciseExistingInput)) throw new Error('--verify-upgrade-fixture requires --reuse-data and --exercise-input');
if (verifyBundledLifecycle && (reuseData || sceneAudit || legacyDirectory || !hasBundledMaps)) throw new Error('--verify-bundled-lifecycle requires fresh disposable data and bundled maps.');
if (sceneAudit && (!mapFile || !minimalMapFile || reuseData || prepareUpgradeFixture)) throw new Error('--scene-audit requires --map and --minimal-map in a new disposable World.');
if (minimalMapFile && !sceneAudit) throw new Error('--minimal-map requires --scene-audit; it cannot be silently ignored.');
validateSceneLifecycleOptions({ enabled: sceneLifecycleAudit, sceneAudit, reuseData, installer, legacyDirectory, prepareUpgradeFixture });
validatePlayerBrowserOptions({ enabled: playerBrowserAudit, sceneAudit, reuseData, installer, legacyDirectory, prepareUpgradeFixture });
if (argumentsByName.has('--player-browser-exe')&&!playerBrowserAudit) throw new Error('--player-browser-exe requires --player-browser-audit');
if (!dataRoot.startsWith(`${path.join(root, 'artifact')}${path.sep}`)) throw new Error('Unsafe test data directory');
async function resolvedDestination(file) {
  try { return await realpath(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return path.join(await resolvedDestination(path.dirname(file)), path.basename(file)); }
}
const realArtifactRoot = await realpath(path.join(root, 'artifact'));
const realWorkspaceRoot = await realpath(root);
assert(realArtifactRoot.toLowerCase().startsWith(`${realWorkspaceRoot}${path.sep}`.toLowerCase()), 'Artifact directory cannot resolve outside this workspace');
const resolvedDataRoot = await resolvedDestination(dataRoot);
assert.equal(resolvedDataRoot.toLowerCase(), path.join(realArtifactRoot, 'desktop-smoke', 'UserData').toLowerCase(), 'Test data cannot follow a junction into another directory');
if (legacyDirectory) {
  const legacyRoot = await realpath(legacyDirectory);
  assert(!legacyRoot.toLowerCase().startsWith(`${resolvedDataRoot}${path.sep}`.toLowerCase())
    && !resolvedDataRoot.toLowerCase().startsWith(`${legacyRoot}${path.sep}`.toLowerCase())
    && legacyRoot.toLowerCase() !== resolvedDataRoot.toLowerCase(), 'Legacy source and disposable test data cannot overlap');
}
async function ensureNoExistingDesktop() {
  if (process.platform !== 'win32') return;
  const output = await new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '@(Get-Process -Name RPGmap -ErrorAction SilentlyContinue).Count'],
    { windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(stdout)));
  assert.equal(Number(String(output).trim()), 0, 'An existing RPGmap process must remain untouched; close it before this isolated test');
}
await ensureNoExistingDesktop();
async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
const installationManifest = await readFile(path.join(path.dirname(executable), 'resources', 'INSTALL-MANIFEST.json'));
const manifest = JSON.parse(installationManifest.toString('utf8'));
const buildSource = manifest.source;
const { checkoutIdentity, assertCandidate } = await import('./local-acceptance.mjs');
assert.equal(manifest.appId, 'org.rpgmap.desktop', '实装验收仅可启动正式候选程序，避免写入持久开发数据。');
if (prepareUpgradeFixture) assert.ok(argumentsByName.get('--exe') && argumentsByName.get('--expected-source'),
  '升级夹具需要显式指定旧程序和已核对的提交。');
assertCandidate(manifest, checkoutIdentity(root), {
  channel: 'release', fixtureCommit: prepareUpgradeFixture ? expectedSource : undefined,
});
if (expectedSource) assert.equal(buildSource.commit, expectedSource, 'The installed executable must come from the frozen source commit');
assert.equal(buildSource.sourceDirty, false, 'Desktop acceptance requires a clean frozen application build');
const manifestSha256 = createHash('sha256').update(installationManifest).digest('hex');
const executableSha256 = await sha256(executable);
const mapSha256 = mapFile ? await sha256(mapFile) : null;
const minimalMapSha256 = minimalMapFile ? await sha256(minimalMapFile) : null;
const installerSha256 = installer ? await sha256(installer) : null;
const driverSha256 = await sha256(fileURLToPath(import.meta.url));
const observerTransportSha256 = sceneAudit ? await sha256(fileURLToPath(new URL('./desktop-origin-websocket.mjs', import.meta.url))) : null;
const lifecycleDriverSha256 = sceneLifecycleAudit ? await sha256(fileURLToPath(new URL('./desktop-scene-lifecycle-audit.mjs', import.meta.url))) : null;
const playerBrowserDriverSha256 = playerBrowserAudit ? await sha256(fileURLToPath(new URL('./desktop-player-browser-audit.mjs', import.meta.url))) : null;
const affiliationAudit = argumentsByName.has('--affiliation-audit');
const slabDropAudit = argumentsByName.has('--slab-drop-audit');
const editorAudit = argumentsByName.has('--editor-audit');
const streetAudit = argumentsByName.has('--street-audit');
if (streetAudit) assert.ok(editorAudit && verifyBundledLifecycle, 'A25 requires an isolated installed editor run');
const riverExport = argumentsByName.has('--river-inn-export');
const riverImport = argumentsByName.has('--river-inn-import');
if (riverExport || riverImport) {
  assert.ok(editorAudit && riverExport !== riverImport && verifyBundledLifecycle,
    'A01 requires an isolated installed editor run, in exactly one direction');
}
if (editorAudit) verifyEditorSession({ executable, installer, hasBundledMaps, reuseData, legacyDirectory,
  installed: path.resolve(root, 'artifact', 'desktop-install-smoke', 'program', 'RPGmap.exe'),
  preparing: prepareUpgradeFixture, sceneAudit, affiliationAudit, slabDropAudit, exerciseExistingInput });
if (slabDropAudit) {
  if (affiliationAudit || sceneAudit || reuseData || mapFile || installer || legacyDirectory || prepareUpgradeFixture
    || !hasBundledMaps || verifyBundledLifecycle) throw new Error('--slab-drop-audit requires a separate fresh bundled World');
  if (argumentsByName.has('--bundled-map-id')) assert.equal(argumentsByName.get('--bundled-map-id'), 'frontier-tavern-inn');
  argumentsByName.set('--bundled-map-id', 'frontier-tavern-inn');
}
if (affiliationAudit && (reuseData || mapFile || installer || legacyDirectory || prepareUpgradeFixture || !hasBundledMaps)) {
  throw new Error('--affiliation-audit requires an independent clean, bundled desktop run');
}
if (!reuseData) await rm(dataRoot, { recursive: true, force: true, maxRetries: 6 });
await mkdir(evidenceRoot, { recursive: true });
const mode = slabDropAudit ? 'desktop-slab-drop' : affiliationAudit ? 'desktop-affiliation-audit' : playerBrowserAudit ? sceneLifecycleAudit ? 'desktop-scene-lifecycle-player-browser-audit' : 'desktop-scene-player-browser-audit' : sceneLifecycleAudit ? 'desktop-scene-lifecycle-audit' : sceneAudit ? 'desktop-scene-audit' : prepareUpgradeFixture ? 'desktop-upgrade-fixture' : exerciseExistingInput ? 'desktop-upgraded-smoke' : legacyDirectory ? 'desktop-legacy-smoke' : reuseData ? 'desktop-reuse-smoke' : 'desktop-smoke';
const recordFile = path.join(evidenceRoot, `${mode}.json`);
await rm(recordFile, { force: true });
const findings = [];
let child;
let debuggerClient;
let logs = '';
let runFailure = null;
const browserExceptions = [];
let lifecycleResult = null;
let playerBrowser = null, playerBrowserResult = null;

async function delay(ms) { await new Promise(resolve => setTimeout(resolve, ms)); }
async function eventually(work, { timeoutMs = 60000, intervalMs = 250 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try { const result = await work(); if (result) return result; }
    catch (error) { last = error; }
    await delay(intervalMs);
  }
  throw last || new Error('Timed out waiting for desktop state');
}

async function freePort() {
  const listener = createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  return port;
}

class DevTools {
  constructor(socket) {
    this.socket = socket; this.next = 0; this.pending = new Map();
    this.listeners = new Set();
    socket.addEventListener('message', event => {
      const packet = JSON.parse(event.data);
      if (packet.method) for (const listener of this.listeners) listener(packet.method, packet.params);
      if (packet.method === 'Runtime.exceptionThrown') {
        const exception = packet.params.exceptionDetails;
        browserExceptions.push({ text: exception.text, description: exception.exception?.description, url: exception.url, lineNumber: exception.lineNumber });
      }
      const request = this.pending.get(packet.id);
      if (!request) return;
      this.pending.delete(packet.id); clearTimeout(request.timeout);
      if (packet.error) request.reject(new Error(packet.error.message)); else request.resolve(packet.result);
    });
    socket.addEventListener('close', () => { for (const request of this.pending.values()) { clearTimeout(request.timeout); request.reject(new Error('Debugger disconnected')); } this.pending.clear(); });
  }
  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  call(method, params = {}) {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.pending.delete(id); reject(new Error(`DevTools timeout: ${method}`)); }, 70000);
      this.pending.set(id, { resolve, reject, timeout });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ': ' + (result.exceptionDetails.exception?.description || ''));
    return result.result?.value;
  }
  close() { this.socket.close(); }
}

async function launch(profileRoot = dataRoot, { installerHandoff = false } = {}) {
  await ensureNoExistingDesktop();
  assert.equal(await sha256(path.join(path.dirname(executable), 'resources', 'INSTALL-MANIFEST.json')), manifestSha256, 'Restart must use the same frozen manifest');
  assert.equal(await sha256(executable), executableSha256, 'Restart must use the same frozen executable');
  const startedAt = performance.now();
  const port = await freePort();
  const profile = desktopAuditProfile(profileRoot, { editorAudit, installerHandoff });
  child = spawn(executable, [`--remote-debugging-port=${port}`, ...profile.args], {
    cwd: path.dirname(executable), windowsHide: true,
    // Real pointer acceptance uses a visible window and active animation frames.
    env: { ...process.env, ...profile.env, ELECTRON_RUN_AS_NODE: undefined, RPGMAP_PORT: '0', NODE_ENV: 'test', RPGMAP_TEST_HIDE_WINDOW: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', chunk => { logs += String(chunk).slice(-20000); });
  child.stderr.on('data', chunk => { logs += String(chunk).slice(-20000); });
  const target = await eventually(async () => {
    if (child.exitCode !== null) throw new Error(`Desktop exited: ${child.exitCode}\n${logs}`);
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    return (await response.json()).find(item => item.type === 'page' && /^http:\/\/127\.0\.0\.1:/.test(item.url));
  });
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  debuggerClient = new DevTools(socket);
  await debuggerClient.call('Runtime.enable');
  await debuggerClient.call('Page.bringToFront');
  await eventually(() => debuggerClient.evaluate(`document.querySelector('.setup-content')?.children.length > 0`));
  findings.push({ test: 'measured packaged process spawn to populated management page', passed: true, milliseconds: Math.round(performance.now() - startedAt) });
  return target;
}

async function catalogue() {
  return debuggerClient.evaluate(`fetch('/api/manage/catalog').then(async response => { if(!response.ok) throw new Error(await response.text()); return response.json(); })`);
}

async function importAuditMap(file, expectedHash) {
  const transport = path.join(dataRoot, `transport-${path.basename(file)}`);
  assert.notEqual(path.resolve(file).toLowerCase(), transport.toLowerCase(), 'The removable transport copy cannot be the delivered archive');
  await writeFile(transport, await readFile(file));
  assert.equal(await sha256(transport), expectedHash);
  try {
    const archive = (await readFile(transport)).toString('base64');
    const installed = await debuggerClient.evaluate(`fetch('/api/manage/maps',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:Uint8Array.from(atob(${JSON.stringify(archive)}),c=>c.charCodeAt(0))}).then(async response=>{if(!response.ok)throw new Error(await response.text());return response.json();})`);
    assert.ok(installed.id || installed.map?.id);
    return installed;
  } finally {
    await rm(transport, { force: true });
    await assert.rejects(readFile(transport), { code: 'ENOENT' });
    assert.equal(await sha256(file), expectedHash, 'The delivered map bytes must remain untouched');
  }
}

async function sourceInventory(directory, prefix = '') {
  const files = [];
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error('Legacy smoke source contains a symlink');
    if (entry.isDirectory()) files.push(...await sourceInventory(path.join(directory, entry.name), relative));
    else if (entry.isFile()) {
      const bytes = await readFile(path.join(directory, entry.name));
      files.push({ path: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
  }
  return files;
}

async function establishMapToken(actorId, tokenId, name, ruleset = infiniteHorrorRuleset) {
  await eventually(() => debuggerClient.evaluate(`Boolean(document.querySelector('#app')?.rpgMapApp?.multiplayer?.getStatus()?.connected)`));
  const actor = createDefaultActor({ id: actorId, name, ruleset });
  return debuggerClient.evaluate(`(async () => {
    const api = document.querySelector('#app').rpgMapApp;
    const actor = ${JSON.stringify(actor)};
    const preferred = api.mapPackage.id==='m7-layout-capital' ? {x:3399.75,y:2409.75} : ${affiliationAudit} ? {x:18,y:12} : {x:Math.floor(Math.min(700, api.mapPackage.width / 4) / 10) * 10 + .5, y:Math.floor(Math.min(450, api.mapPackage.height / 4) / 10) * 10 + .5};
    const candidates = [preferred];
    for(let ring=1;ring<=12;ring++) for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]) {
      candidates.push({x:preferred.x+dx*ring*25,y:preferred.y+dy*ring*25});
    }
    const point=candidates.find(candidate=>candidate.x>=.5&&candidate.y>=.5&&candidate.x<=api.mapPackage.width-.5&&candidate.y<=api.mapPackage.height-.5
      && api.inspectTokenPlacement(null,candidate,{diameterMeters:1,elevationMeters:0}).valid);
    if(!point)throw new Error('No physically valid desktop Token fixture position was found');
    const token = {id:${JSON.stringify(tokenId)}, actorId:actor.id, actorLink:true, actorDelta:null, placement:'map', ...point,
      featureId:null, diameterMeters:1, rotation:0, elevationMeters:0, effects:[], controllerUserIds:[], visibility:{mode:'public',userIds:[]}, vision:{enabled:${affiliationAudit}}, locked:false, showName:true};
    await api.world.performOperations([{type:'actor.upsert',payload:{actor}}, {type:'token.upsert',payload:{sceneId:api.world.getActiveScene().id,token}}], {source:'desktop-smoke'});
    api.map.setView({lat:api.mapPackage.height-point.y,lng:point.x}, 1, {animate:false});
    return point;
  })()`);
}

function desktopKeyboardDiagnostic(event, token) {
  const key = String(event.key || '').toLowerCase(), code = String(event.code || '');
  if (!['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift', 'control', 'alt', 'meta'].includes(key)
    && !['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) return null;
  return { type: event.type, key: event.key, code: event.code, repeat: event.repeat === true, isTrusted: event.isTrusted === true,
    targetTag: event.target?.tagName || null, at: Date.now(), tokenPosition: token ? { x: token.x, y: token.y } : null };
}

function desktopMovementWalResults(records, tokenId, afterRevision) {
  const movements = [];
  for (const record of records) {
    if (record.revision <= afterRevision) continue;
    const current = record.results?.find(result => result.operationId === record.operationId && result.revision === record.revision);
    const results = current?.results || record.results || [];
    for (const result of results) for (const motion of result.motion || []) {
      if (motion.tokenId === tokenId) movements.push({ revision: record.revision, operationId: record.operationId,
        tokenId, method: motion.method, from: motion.from, to: motion.to });
    }
  }
  return movements;
}

async function desktopMovementWalDiagnostics(worldId, tokenId, afterRevision) {
  const text = await readFile(path.join(dataRoot, 'worlds', worldId, 'world.operations.ndjson'), 'utf8');
  const complete = text.endsWith('\n') ? text : text.slice(0, text.lastIndexOf('\n') + 1);
  const records = complete.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  for (const record of records) assert.equal(record.checksum, worldWalChecksum(record), 'Movement diagnostic WAL records must retain valid checksums');
  return { afterRevision, records: desktopMovementWalResults(records, tokenId, afterRevision) };
}

async function liveUpgradeFixture() {
  await eventually(() => debuggerClient.evaluate(`Boolean(document.querySelector('#app')?.rpgMapApp?.multiplayer?.getStatus()?.connected)`));
  return debuggerClient.evaluate(`(${upgradeFixtureState.toString()})(document.querySelector('#app').rpgMapApp.world.get())`);
}

async function checkMapInput(worldId, historical = null) {
  const tokenId = historical ? 'upgrade-smoke-token' : 'desktop-smoke-token';
  const label = historical ? '升级保留验收' : '桌面拖动验收';
  let start;
  if (historical) {
    const recovered = await liveUpgradeFixture();
    assert.deepEqual(recovered, historical, 'Upgrade changed the historical scene, map, actor or token');
    start = recovered.point;
    await debuggerClient.evaluate(`(() => {
      const api = document.querySelector('#app').rpgMapApp;
      api.map.setView({lat:api.mapPackage.height-${start.y}, lng:${start.x}}, 1, {animate:false});
    })()`);
  } else start = await establishMapToken('desktop-smoke-actor', tokenId, label);
  await eventually(() => debuggerClient.evaluate(`Boolean(document.querySelector('[data-token-id="${tokenId}"]'))`));
  // A successful command dispatch alone does not prove foreground input.
  await debuggerClient.call('Page.bringToFront');
  await eventually(() => debuggerClient.evaluate("document.visibilityState === 'visible' && document.hasFocus()"),
    { timeoutMs: 10000 });
  await debuggerClient.evaluate(`(() => {
    window.__foregroundLost = false;
    const lost = () => { window.__foregroundLost = true; };
    window.addEventListener('blur', lost, { once: true });
    document.addEventListener('visibilitychange', lost, { once: true });
  })()`);
  const zoomBefore = await debuggerClient.evaluate(`document.querySelector('#app').rpgMapApp.map.getZoom()`);
  const zoomButton = await debuggerClient.evaluate(`(() => {const r=document.querySelector('.leaflet-control-zoom-in').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await debuggerClient.call('Input.dispatchMouseEvent', { type: 'mousePressed', ...zoomButton, button: 'left', buttons: 1, clickCount: 1 });
  await debuggerClient.call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...zoomButton, button: 'left', buttons: 0, clickCount: 1 });
  await eventually(() => debuggerClient.evaluate(`document.querySelector('#app').rpgMapApp.map.getZoom() > ${zoomBefore}`));
  await eventually(() => debuggerClient.evaluate(`!document.querySelector('#app').rpgMapApp.map._animatingZoom`));
  await eventually(() => debuggerClient.evaluate(`Boolean([...document.querySelectorAll('.token-v2-tooltip')].find(node => node.textContent.includes(${JSON.stringify(label)}) && node.getBoundingClientRect().width > 0))`));
  const metersPerPixel = await debuggerClient.evaluate(`(${movementMetersPerPixel.toString()})(document.querySelector('#app').rpgMapApp.map, document.querySelector('#app').rpgMapApp.mapPackage)`);
  const movementStep = recommendedMovementStep({ metersPerPixel });
  const grid = calibratedGrid(await debuggerClient.evaluate(`(() => {
    const m=document.querySelector('#app').rpgMapApp.mapPackage;
    return m.gridSnap==='cell'?{gridMode:m.gridMode,gridSizeMeters:m.gridSizeMeters,gridRotationDeg:m.gridRotationDeg,gridOrigin:m.gridOrigin,metersPerUnit:m.metersPerUnit}:null;
  })()`));
  const snap = point => grid ? gridCenter(point,grid) : snapMovementPoint(point,movementStep);
  const routeCandidates = [30, 15, 10, 5].flatMap(distance => [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]].map(([dx,dy]) => {
    const destination = { x: start.x + dx * distance, y: start.y + dy * distance };
    return { destination, expectedDestination: snap(destination) };
  })).filter(route => route.expectedDestination.x !== start.x || route.expectedDestination.y !== start.y);
  const fixture = await debuggerClient.evaluate(`(() => {
    const api=document.querySelector('#app').rpgMapApp, routes=${JSON.stringify(routeCandidates)};
    const placement=api.inspectTokenPlacement('${tokenId}',${JSON.stringify(start)});
    if(!placement.valid)return {placement};
    for(const route of routes){
      const destinationPlacement=api.inspectTokenPlacement('${tokenId}',route.expectedDestination);
      if(!destinationPlacement.valid)continue;
      const move=api.movementFast.inspectTokenMove('${tokenId}',route.expectedDestination);
      if(move.valid)return {placement,destinationPlacement,move,...route};
    }
    return {placement,move:{valid:false,code:'fixture_route_not_found',reason:'No physically valid direct test route was found'}};
  })()`);
  findings.push({ test: 'Token fixture placement and direct route obey actual map physics', passed: fixture.placement?.valid === true && fixture.move?.valid === true, fixture });
  assert.equal(fixture.placement?.valid, true, 'the fixture start must pass physical placement checks');
  assert.equal(fixture.move?.valid, true, 'the fixture route must pass real movement and collision checks');
  const { destination, expectedDestination } = fixture;
  await eventually(() => debuggerClient.evaluate(`(() => {
    const api=document.querySelector('#app').rpgMapApp, r=document.querySelector('[data-token-id="${tokenId}"]').getBoundingClientRect(), box=api.map.getContainer().getBoundingClientRect();
    const p=api.map.latLngToContainerPoint({lat:api.mapPackage.height-${start.y},lng:${start.x}});
    return Math.abs(r.x+r.width/2-box.x-p.x)<3 && Math.abs(r.y+r.height/2-box.y-p.y)<3;
  })()`));
  const drag = await debuggerClient.evaluate(`(() => {
    const api=document.querySelector('#app').rpgMapApp, node=document.querySelector('[data-token-id="${tokenId}"]'), r=node.getBoundingClientRect();
    const p=api.map.latLngToContainerPoint({lat:api.mapPackage.height-${destination.y},lng:${destination.x}}), box=api.map.getContainer().getBoundingClientRect();
    return {from:{x:r.x+r.width/2,y:r.y+r.height/2},to:{x:box.x+p.x,y:box.y+p.y}};
  })()`);
  const hit = await debuggerClient.evaluate(`(() => {
    const api=document.querySelector('#app').rpgMapApp, node=document.elementFromPoint(${drag.from.x},${drag.from.y});
    return {tokenId:node?.closest('[data-token-id]')?.dataset.tokenId, access:api.movement.inspectMovementAccess('${tokenId}',${JSON.stringify(start)})};
  })()`);
  assert.equal(hit.tokenId, tokenId, 'CDP drag must start on the actual Token hit target');
  assert.notEqual(hit.access?.valid, false, 'the standard fixture must be movable through the regular permission and rule checks');
  const dragBaseRevision = (await sceneAuditDurableWorld(worldId)).revision;
  await debuggerClient.evaluate(`(() => {
    const api=document.querySelector('#app').rpgMapApp;
    window.__desktopSmokePointerTrace=[];
    window.__desktopSmokeKeyboardTrace=[];
    const keyboardDiagnostic=(${desktopKeyboardDiagnostic.toString()});
    for(const type of ['keydown','keyup']) window.addEventListener(type,event=>{
      const item=keyboardDiagnostic(event,api.tokens.get('${tokenId}'));
      if(item)window.__desktopSmokeKeyboardTrace.push(item);
    },{capture:true,passive:true});
    window.__desktopSmokeGeometry=()=>{
      const box=api.map.getContainer().getBoundingClientRect(),size=api.map.getSize(),origin=api.map.getPixelOrigin();
      return {box:{x:box.x,y:box.y,width:box.width,height:box.height},size:{x:size.x,y:size.y},origin:{x:origin.x,y:origin.y},center:api.map.getCenter()};
    };
    window.__desktopSmokeDragBefore={zoom:api.map.getZoom(),animatingZoom:Boolean(api.map._animatingZoom),hasFocus:document.hasFocus(),visibility:document.visibilityState,tool:api.getTool?.(),movement:api.movementUi?.getState?.(),selection:api.selection?.getSelectedTokenIds?.()};
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel','blur']) window.addEventListener(type,event=>{
      const item={type,x:event.clientX,y:event.clientY,button:event.button,buttons:event.buttons,pointerId:event.pointerId,targetTokenId:event.target?.closest?.('[data-token-id]')?.dataset.tokenId};
      item.geometry=window.__desktopSmokeGeometry();
      if(Number.isFinite(event.clientX)&&Number.isFinite(event.clientY)){
        const point=api.map.containerPointToLatLng([event.clientX-item.geometry.box.x,event.clientY-item.geometry.box.y]);
        item.pointerWorld={x:point.lng,y:api.mapPackage.height-point.lat};
      }
      queueMicrotask(()=>{item.defaultPrevented=event.defaultPrevented;item.movement=api.movementUi?.getState?.();item.status=document.querySelector('[data-role="map-status"]')?.textContent;item.dragging=api.map.getContainer().classList.contains('fvtt-token-dragging');});
      if(window.__desktopSmokePointerTrace.length<60)window.__desktopSmokePointerTrace.push(item);
    },true);
  })()`);
  await debuggerClient.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...drag.from });
  await debuggerClient.call('Input.dispatchMouseEvent', { type: 'mousePressed', ...drag.from, button: 'left', buttons: 1, clickCount: 1 });
  for (let step = 1; step <= 8; step += 1) {
    await debuggerClient.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: drag.from.x + (drag.to.x - drag.from.x) * step / 8, y: drag.from.y + (drag.to.y - drag.from.y) * step / 8, button: 'left', buttons: 1 });
    await delay(30);
  }
  // First selection updates the HUD/header and can move the map container.
  // Target the same prevalidated World position through the current transform,
  // retaining a real pointer drag and the original strict coordinate assertion.
  const finalPointer = await debuggerClient.evaluate(`(() => {
    const api=document.querySelector('#app').rpgMapApp,box=api.map.getContainer().getBoundingClientRect();
    const point=api.map.latLngToContainerPoint({lat:api.mapPackage.height-${expectedDestination.y},lng:${expectedDestination.x}});
    const world=api.map.containerPointToLatLng([point.x,point.y]);
    return {x:box.x+point.x,y:box.y+point.y,world:{x:world.lng,y:api.mapPackage.height-world.lat},geometry:window.__desktopSmokeGeometry()};
  })()`);
  assert.deepEqual(snap(finalPointer.world), expectedDestination, 'the final pointer must map to the independently prevalidated World target');
  await debuggerClient.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: finalPointer.x, y: finalPointer.y, button: 'left', buttons: 1 });
  await delay(80);
  assert.equal(await debuggerClient.evaluate("window.__foregroundLost === false && document.hasFocus() && document.visibilityState === 'visible'"),
    true, 'Desktop lost foreground during zoom or token drag');
  findings.push({ test: 'Visible focused zoom and token drag up to release', passed: true });
  await debuggerClient.call('Page.enable');
  try {
    await withoutMovementDialog(debuggerClient, async () => {
      await debuggerClient.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: finalPointer.x, y: finalPointer.y, button: 'left', buttons: 0, clickCount: 1 });
      return eventually(() => debuggerClient.evaluate(`(() => {const token=document.querySelector('#app').rpgMapApp.tokens.get('${tokenId}');return token?.x===${expectedDestination.x} && token?.y===${expectedDestination.y};})()`));
    });
  } catch (error) {
    const diagnostic = await debuggerClient.evaluate(`(() => {const api=document.querySelector('#app').rpgMapApp,token=api.tokens.get('${tokenId}'),node=document.querySelector('[data-token-id="${tokenId}"]');return {before:window.__desktopSmokeDragBefore,events:window.__desktopSmokePointerTrace,movementKeyEvents:window.__desktopSmokeKeyboardTrace,movementKeyEventCount:window.__desktopSmokeKeyboardTrace.length,token:{x:token?.x,y:token?.y,movement:token?.movement},movement:api.movementUi?.getState?.(),selection:api.selection?.getSelectedTokenIds?.(),status:document.querySelector('[data-role="map-status"]')?.textContent,zoom:api.map.getZoom(),animatingZoom:Boolean(api.map._animatingZoom),hasFocus:document.hasFocus(),marker:node?{x:node.getBoundingClientRect().x,y:node.getBoundingClientRect().y,width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height}:null};})()`);
    diagnostic.movementWal = await desktopMovementWalDiagnostics(worldId, tokenId, dragBaseRevision).catch(failure => ({ error: failure.message }));
    findings.push({ test: 'strict CDP Token drag diagnostics', passed: false, drag, finalPointer, destination, expectedDestination, movementStep, fixture, diagnostic, browserExceptions });
    throw error;
  } finally {
    await debuggerClient.call('Page.disable');
  }
  await eventually(() => debuggerClient.evaluate(`(() => {
    const api=document.querySelector('#app').rpgMapApp, r=document.querySelector('[data-token-id="${tokenId}"]').getBoundingClientRect(), box=api.map.getContainer().getBoundingClientRect();
    const p=api.map.latLngToContainerPoint({lat:api.mapPackage.height-${expectedDestination.y},lng:${expectedDestination.x}}), svg=api.map.getContainer().querySelector('svg');
    return Math.abs(r.x+r.width/2-box.x-p.x)<3 && Math.abs(r.y+r.height/2-box.y-p.y)<3 && svg?.getBoundingClientRect().width>0;
  })()`));
  const backup = await debuggerClient.evaluate(`fetch('/api/manage/worlds/backup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({worldId:${JSON.stringify(worldId)}})}).then(async response=>{if(!response.ok)throw new Error(await response.text());return response.json();})`);
  const saved = JSON.parse(await readFile(path.join(dataRoot, 'backups', `${backup.id}.json`), 'utf8')).record.snapshot.state.preferences.worldV2;
  const persisted = saved.scenes.find(scene => scene.id === saved.activeSceneId).tokens.find(token => token.id === tokenId);
  assert.equal(persisted.x, expectedDestination.x); assert.equal(persisted.y, expectedDestination.y);
  const keyboardDiagnostic = await debuggerClient.evaluate(`({movementKeyEvents:window.__desktopSmokeKeyboardTrace,movementKeyEventCount:window.__desktopSmokeKeyboardTrace.length})`);
  const movementWal = await desktopMovementWalDiagnostics(worldId, tokenId, dragBaseRevision);
  findings.push({ test: 'production Leaflet zoom, permanent Tooltip, CDP Token drag and server-persisted map position', passed: true, tokenId, from: start, pointerDestination: destination, to: expectedDestination, finalPointer, movementStep,
    ...keyboardDiagnostic, movementWal });
}

// Compare all persisted Scene content, excluding World timestamps and unrelated
// projection metadata. Matching only a Scene ID would miss state leaking across maps.
function sceneAuditContent(scene) {
  return structuredClone({
    id: scene.id, name: scene.name, mapPackage: scene.mapPackage,
    tokens: scene.tokens, markers: scene.markers, attackAreas: scene.attackAreas,
    sceneEvents: scene.sceneEvents, featureStates: scene.featureStates,
    occlusionShapes: scene.occlusionShapes, fog: scene.fog, settings: scene.settings,
  });
}

function sceneAuditExplorationSettled(snapshot, sceneId, partyId) {
  const scene = snapshot?.state?.preferences?.worldV2?.scenes?.find(item => item.id === sceneId);
  return Boolean(partyId && snapshot?.exploration?.jobs
    && !Object.keys(snapshot.exploration.jobs).length
    && Object.keys(scene?.fog?.exploredByParty?.[partyId]?.rows || {}).length);
}

async function sceneAuditDurableWorld(worldId) {
  const directory = path.join(dataRoot, 'worlds', worldId);
  const snapshot = JSON.parse(await readFile(path.join(directory, 'world.json'), 'utf8'));
  const wal = createWorldWal({ filePath: path.join(directory, 'world.operations.ndjson'),
    applyPatch: (state, patch) => applyWorldOperationPatch(state, patch, { project: false }) });
  return wal.replay(snapshot, { repairTail: false });
}

function socketMessage(socket, type) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(new Error(`Scene observer timeout: ${type}`)); }, 10000);
    const listener = event => {
      const message = JSON.parse(String(event.data));
      if (message.type !== type && message.type !== 'error') return;
      cleanup();
      if (message.type === 'error') reject(new Error(message.code || 'scene_observer_error'));
      else resolve(message);
    };
    const failed = event => { cleanup(); reject(event.error || new Error('Scene observer transport failed')); };
    const closed = () => { cleanup(); reject(new Error(`Scene observer closed while waiting for ${type}`)); };
    const cleanup = () => {
      clearTimeout(timeout); socket.removeEventListener('message', listener);
      socket.removeEventListener('error', failed); socket.removeEventListener('close', closed);
    };
    socket.addEventListener('message', listener);
    socket.addEventListener('error', failed); socket.addEventListener('close', closed);
  });
}

async function createSceneObserver() {
  const origin = await debuggerClient.evaluate('location.origin');
  const { health, catalog } = await debuggerClient.evaluate(`Promise.all([fetch('/api/health').then(r=>r.json()),fetch('/api/manage/catalog').then(r=>r.json())]).then(([health,catalog])=>({health,catalog}))`);
  const sockets = [], events = [];
  let latest = null, failure = null;
  async function connect(requestedRole, identity, observe = false) {
    const socket = new OriginWebSocket(`${origin.replace('http:', 'ws:')}/ws`, origin);
    sockets.push(socket);
    socket.addEventListener('error', event => { failure = event.error || new Error('Scene observer transport failed'); });
    await socket.open();
    if (observe) socket.addEventListener('message', event => {
      try {
        const message = JSON.parse(String(event.data));
        if (message.type === 'welcome') latest = message.world?.state || null;
        else if (['world.snapshot', 'audience.snapshot'].includes(message.type)) latest = message.state;
        else if (['world.operation.committed', 'document.batch.committed'].includes(message.type)) {
          if (!latest) throw new Error('Player received a patch without its initial snapshot');
          latest = applyDocumentChanges(latest, message.changes, { updatedAt: message.updatedAt });
        }
        if (latest && ['welcome', 'world.snapshot', 'audience.snapshot', 'world.operation.committed', 'document.batch.committed'].includes(message.type)) {
          const world = latest.preferences?.worldV2;
          const scene = world?.scenes?.find(item => item.id === world.activeSceneId);
          events.push({ type: message.type, revision: message.revision ?? message.world?.revision,
            activeSceneId: world?.activeSceneId, mapPackage: scene?.mapPackage });
        }
      } catch (error) { failure = error; }
    });
    const welcome = socketMessage(socket, 'welcome');
    socket.send(JSON.stringify({ type: 'hello', requestedRole, name: 'Desktop Scene audit', capabilities: { occlusion: 1 },
      operationSchema: health.operationSchema, statusSchema: health.statusSchema, accessSchema: health.accessSchema, ...identity }));
    return { socket, welcome: await welcome };
  }
  try {
    const gmSecret = new URL(catalog.connection.localUrl).hash.slice(1);
    const gm = await connect('gm', { gmSecret: new URLSearchParams(gmSecret).get('gmSecret') });
    const claim = socketMessage(gm.socket, 'access.claim');
    gm.socket.send(JSON.stringify({ type: 'access.user.create', name: 'Desktop Scene audit Player' }));
    const created = await claim;
    const player = await connect('player', { claimCode: created.claimCode, joinCode: catalog.connection.joinCode }, true);
    assert.equal(player.welcome.identity?.status, 'active');
    assert.equal(player.welcome.session?.role, 'player');
    return { userId: created.user.id, events,
      async expectScene(sceneId, mapPackage) {
        await eventually(() => {
          if (failure) throw failure;
          const world = latest?.preferences?.worldV2;
          const active = world?.scenes?.find(scene => scene.id === world.activeSceneId);
          return world?.activeSceneId === sceneId && active?.mapPackage?.id === mapPackage.id
            && active.mapPackage.version === mapPackage.version;
        }, { timeoutMs: 15000, intervalMs: 100 });
      }, close() { sockets.forEach(socket => socket.close()); } };
  } catch (error) { sockets.forEach(socket => socket.close()); throw error; }
}

async function checkScenes(worldId, minimalMap) {
  const observer = await createSceneObserver();
  const readWorld = () => debuggerClient.evaluate(`document.querySelector('#app').rpgMapApp.world.get()`);
  const waitActive = (sceneId, mapPackage) => eventually(() => debuggerClient.evaluate(`(() => {
    const api=document.querySelector('#app')?.rpgMapApp;
    return api?.multiplayer?.getStatus()?.connected && api.world.getActiveScene()?.id===${JSON.stringify(sceneId)}
      && api.mapPackage.id===${JSON.stringify(mapPackage.id)} && api.mapPackage.version===${JSON.stringify(mapPackage.version)}
      && Boolean(document.querySelector('.leaflet-pane svg'));
  })()`));
  const activate = async (sceneId, mapPackage) => {
    const previousMap=await debuggerClient.evaluate(`({id:document.querySelector('#app').rpgMapApp.mapPackage.id,version:document.querySelector('#app').rpgMapApp.mapPackage.version})`);
    const startedAt=performance.now();
    await debuggerClient.evaluate(`document.querySelector('#app').rpgMapApp.scenes.activate(${JSON.stringify(sceneId)})`)
      .catch(error => { if (!/context|disconnected|navigated|closed/i.test(error.message)) throw error; });
    await waitActive(sceneId, mapPackage);
    await observer.expectScene(sceneId, mapPackage);
    const gmElapsedMs=performance.now()-startedAt;
    const playerResult=await playerBrowser?.afterSceneActivated({startedAt,expectReload:previousMap.id!==mapPackage.id||previousMap.version!==mapPackage.version});
    findings.push({test:'measured actual GM Scene switch and optional real Player Runtime readiness',passed:true,sceneId,mapPackage,gmElapsedMs,
      ...(playerResult?{playerReadyElapsedMs:playerResult.playerReadyElapsedMs}: {})});
  };
  try {
    const before = await readWorld(), sceneA = before.scenes.find(scene => scene.id === before.activeSceneId);
    assert.equal(before.id, worldId);
    const created = await debuggerClient.evaluate(`(async () => {
      const api=document.querySelector('#app').rpgMapApp;
      const b=await api.scenes.create({name:'兰州独立场景 B',mapPackage:${JSON.stringify(sceneA.mapPackage)}});
      const c=await api.scenes.create({name:'最小地图场景 C',mapPackage:${JSON.stringify(minimalMap)}});
      return {b,c,activeSceneId:api.world.getActiveScene().id};
    })()`);
    assert.equal(created.activeSceneId, sceneA.id);
    const bInitial = sceneAuditContent(created.b), cInitial = sceneAuditContent(created.c);
    assert.equal(bInitial.tokens.length, 0); assert.equal(cInitial.tokens.length, 0);
    const mutation = await debuggerClient.evaluate(`(async () => {
      const api=document.querySelector('#app').rpgMapApp;
      const door=api.mapPackage.features.find(feature=>api.interaction.actionsForFeature(feature.id).some(action=>action.id==='open'&&action.enabled));
      const building=api.mapPackage.features.find(feature=>feature.id!==door?.id&&api.interaction.actionsForFeature(feature.id).some(action=>action.id==='damage'&&action.enabled));
      if(!door||!building)throw new Error('Lanzhou Scene audit needs a real openable door and destructible feature');
      const opened=await api.interaction.open(door.id);
      if(!opened.ok)throw new Error(opened.reason||'Door did not open');
      const damaged=await api.interaction.damage(building.id);
      if(!damaged.ok)throw new Error(damaged.reason||'Feature was not damaged');
      const token=api.tokens.get('desktop-smoke-token');
      const sceneId=api.world.getActiveScene().id;
      const actor=api.world.get().actors.find(item=>item.id===token.actorId);
      if(!actor?.partyId)throw new Error('Scene audit vision Token requires its real Actor party');
      await api.world.performOperations([
        {type:'token.upsert',payload:{sceneId,token:{...token,vision:{...token.vision,enabled:true,preciseRangeOverrideMeters:15,vagueRangeOverrideMeters:15}}}},
        {type:'scene.settings.patch',payload:{sceneId,patch:{lineOfSightEnabled:true}}},
      ],{source:'desktop-scene-audit-vision'});
      await api.multiplayer.setVisionSource(token.id);
      return {doorId:door.id,buildingId:building.id,tokenId:token.id,partyId:actor.partyId,
        doorState:api.interaction.stateForFeature(door.id),buildingState:api.interaction.stateForFeature(building.id)};
    })()`);
    await eventually(async () => sceneAuditExplorationSettled(await sceneAuditDurableWorld(worldId), sceneA.id, mutation.partyId),
      { timeoutMs: 20000, intervalMs: 100 });
    await debuggerClient.evaluate(`(async () => {
      const api=document.querySelector('#app').rpgMapApp;
      await api.multiplayer.setVisionSource(null);
      const token=api.tokens.get(${JSON.stringify(mutation.tokenId)});
      await api.world.performOperations([{type:'token.upsert',payload:{sceneId:api.world.getActiveScene().id,
        token:{...token,vision:{...token.vision,enabled:false}}}}],{source:'desktop-scene-audit-vision-stop'});
      await api.multiplayer.setVisionSource(null);
    })()`);
    const settled = await eventually(async () => {
      const durable = await sceneAuditDurableWorld(worldId);
      if (!sceneAuditExplorationSettled(durable, sceneA.id, mutation.partyId)) return false;
      const current = await readWorld();
      assert.deepEqual(sceneAuditContent(current.scenes.find(scene => scene.id === sceneA.id)),
        sceneAuditContent(durable.state.preferences.worldV2.scenes.find(scene => scene.id === sceneA.id)),
        'Scene A must display the same completed exploration as its read-only durable WAL prefix');
      return { world: current, durableRevision: durable.revision };
    }, { timeoutMs: 20000, intervalMs: 100 });
    const changed = settled.world, aChanged = sceneAuditContent(changed.scenes.find(scene => scene.id === sceneA.id));
    assert.equal(mutation.doorState.open, true);
    assert.notEqual(aChanged.sceneEvents.length, sceneA.sceneEvents.length);
    assert.ok(Object.keys(aChanged.fog?.exploredByParty?.[mutation.partyId]?.rows || {}).length, 'Scene A must contain genuine server-computed exploration for its Actor party');
    assert.notDeepEqual(aChanged.fog, sceneA.fog, 'Selecting a real vision source must produce new server-computed Fog');
    assert.equal(aChanged.tokens.find(token => token.id === mutation.tokenId).vision.enabled, false);
    assert.deepEqual(sceneAuditContent(changed.scenes.find(scene => scene.id === created.b.id)), bInitial);
    assert.deepEqual(sceneAuditContent(changed.scenes.find(scene => scene.id === created.c.id)), cInitial);
    findings.push({ test: 'formal Scene creation and A door/destruction/Fog changes keep same-map B and other-map C independent', passed: true,
      sceneIds: [sceneA.id, created.b.id, created.c.id], mapPackages: [sceneA.mapPackage, minimalMap], doorId: mutation.doorId, buildingId: mutation.buildingId,
      exploration: { partyId: mutation.partyId, sourceTokenId: mutation.tokenId, durableRevision: settled.durableRevision,
        pendingJobs: 0, sourceClearedAndDisabledBeforeSwitch: true, trigger: 'official Token vision and vision.source.set' } });
    await activate(created.b.id, created.b.mapPackage);
    assert.deepEqual(sceneAuditContent((await readWorld()).scenes.find(scene => scene.id === created.b.id)), bInitial);
    await activate(created.c.id, created.c.mapPackage);
    assert.deepEqual(sceneAuditContent((await readWorld()).scenes.find(scene => scene.id === created.c.id)), cInitial);
    if (captureScreenshots) {
      const screenshot = await debuggerClient.call('Page.captureScreenshot', { format: 'png' });
      await writeFile(path.join(evidenceRoot, `${mode}-scene-c.png`), Buffer.from(screenshot.data, 'base64'));
    }
    await activate(sceneA.id, sceneA.mapPackage);
    const returned = await readWorld();
    assert.deepEqual(sceneAuditContent(returned.scenes.find(scene => scene.id === sceneA.id)), aChanged);
    assert.deepEqual(returned.actors, changed.actors, 'Shared World Actors must survive cross-map Runtime reconstruction');
    if (captureScreenshots) {
      const screenshot = await debuggerClient.call('Page.captureScreenshot', { format: 'png' });
      await writeFile(path.join(evidenceRoot, `${mode}-scene-a-returned.png`), Buffer.from(screenshot.data, 'base64'));
    }
    findings.push({ test: 'GM switches same-map B to external C and returns to A through actual Runtime reloads with exact package versions and preserved content', passed: true });
    findings.push({ test: 'approved Player WebSocket receives the same active Scene and map versions across GM switches', passed: true,
      userId: observer.userId, transport: 'Node WebSocket observer; not a Player browser', events: observer.events });
    const refused = await debuggerClient.evaluate(`fetch('/api/manage/maps?id='+encodeURIComponent(${JSON.stringify(minimalMap.id)})+'&version='+encodeURIComponent(${JSON.stringify(minimalMap.version)}),{method:'DELETE'}).then(async response=>({ok:response.ok,status:response.status,body:await response.json()}))`);
    assert.equal(refused.ok, false); assert.equal(refused.body.error, 'map_package_in_use');
    assert.ok((await catalogue()).maps.some(map => map.id === minimalMap.id && map.version === minimalMap.version));
    findings.push({ test: 'formal uninstall refuses an installed map still referenced by a Scene', passed: true, mapPackage: minimalMap, status: refused.status });
    await checkMapInput(worldId);
    findings.push({ test: 'a real Token drag remains usable immediately after cross-map return', passed: true });
    return { activeSceneId: sceneA.id, mapPackage: sceneA.mapPackage, sceneIds: [sceneA.id, created.b.id, created.c.id],
      expectedScene: sceneAuditContent((await readWorld()).scenes.find(scene => scene.id === sceneA.id)) };
  } finally { observer.close(); }
}

async function verifyRestartedScenes(worldId, expected) {
  await closeDesktop();
  await launch();
  const recovered = await catalogue();
  assert.equal(recovered.maps.length, expected.mapCount);
  assert.equal(recovered.activeWorldId, worldId);
  await debuggerClient.evaluate(`window.rpgmapDesktop.launchWorld(${JSON.stringify(worldId)})`).catch(error => { if (!/context|disconnected|navigated|closed/i.test(error.message)) throw error; });
  await eventually(() => debuggerClient.evaluate(`(() => {
    const api=document.querySelector('#app')?.rpgMapApp;
    return api?.multiplayer?.getStatus()?.connected && api.world.getActiveScene()?.id===${JSON.stringify(expected.activeSceneId)}
      && api.mapPackage.id===${JSON.stringify(expected.mapPackage.id)} && api.mapPackage.version===${JSON.stringify(expected.mapPackage.version)};
  })()`));
  const world = await debuggerClient.evaluate(`document.querySelector('#app').rpgMapApp.world.get()`);
  assert.deepEqual(sceneAuditContent(world.scenes.find(scene => scene.id === expected.activeSceneId)), expected.expectedScene);
  assert.deepEqual(world.scenes.map(scene => scene.id), expected.sceneIds);
  await playerBrowser?.afterDesktopReady({reason:'all three Scenes restored after normal desktop process restart'});
  findings.push({ test: 'normal process restart restores the common active Scene and all three independently persisted Scenes without transport archives', passed: true });
}

async function closeDesktop(upgradeInstaller) {
  const running = child;
  const origin = await debuggerClient.evaluate('location.origin');
  const ended = new Promise(resolve => running.once('exit', resolve));
  let installerEnded;
  if (upgradeInstaller) {
    const installProcess = spawn(upgradeInstaller, ['/S', `/D=${path.dirname(executable)}`], { windowsHide: true, stdio: 'ignore' });
    installerEnded = new Promise((resolve, reject) => {
      installProcess.once('error', reject);
      installProcess.once('exit', code => code === 0 ? resolve() : reject(new Error(`Installer while running exited: ${code}`)));
    });
  } else await debuggerClient.evaluate('window.rpgmapDesktop.exit()').catch(() => {});
  let timeout;
  try {
    // Surface an early installer error without accepting installer completion as a desktop exit.
    const limit = upgradeInstaller ? 45000 : 20000;
    const action = upgradeInstaller ? 'NSIS running update' : 'normal exit';
    const exitCode = await Promise.race([
      ended,
      ...(installerEnded ? [installerEnded.then(() => ended)] : []),
      new Promise((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`Desktop did not shut down gracefully during ${action} (${limit} ms)`)), limit);
      }),
    ]);
    assert.equal(exitCode, 0, 'desktop exit must complete normally before an update can count as passed');
  }
  finally { clearTimeout(timeout); }
  debuggerClient.close(); debuggerClient = null; child = null;
  await assert.rejects(fetch(`${origin}/api/health`));
  await playerBrowser?.desktopStopped(origin);
  if (installerEnded) {
    let installerTimeout;
    try { await Promise.race([installerEnded, new Promise((_resolve, reject) => { installerTimeout = setTimeout(() => reject(new Error('Running-application upgrade did not complete')), 90000); })]); }
    finally { clearTimeout(installerTimeout); }
    findings.push({ test: 'NSIS requests a graceful running-application shutdown before replacing program files', passed: true });
  }
}

async function clickSetupButton(labelSubstring) {
  const target = await debuggerClient.evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find(node => (node.textContent || '').includes(${JSON.stringify(labelSubstring)}));
    if (!button) return null;
    button.scrollIntoView({ block: 'center', behavior: 'instant' });
    const rect = button.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, disabled: button.disabled, width: rect.width, height: rect.height };
  })()`);
  assert.ok(target && !target.disabled && target.width > 0 && target.height > 0, `Expected visible enabled button containing: ${labelSubstring}`);
  await debuggerClient.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y });
  await debuggerClient.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: target.x, y: target.y, button: 'left', buttons: 1, clickCount: 1 });
  await debuggerClient.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y, button: 'left', buttons: 0, clickCount: 1 });
}

async function runBundledMapLifecycle(initial, upgradeInstaller, primary) {
  assert.ok(Array.isArray(initial.bundledMaps) && initial.bundledMaps.length > 0, 'Bundled desktop build must report bundledMaps in catalog');
  assert.equal(initial.maps.length, initial.bundledMaps.length, 'Fresh launch must auto-seed all bundled maps');
  assert.equal(initial.worlds.length, 0, 'Fresh launch must start with zero Worlds');
  const bundled = selectInstalledMap(initial.bundledMaps, primary);
  assert.equal(bundled.installed, true, 'Bundled map must be reported installed after first launch');
  const removed = await debuggerClient.evaluate(`fetch('/api/manage/maps?id='+encodeURIComponent(${JSON.stringify(bundled.id)})+'&version='+encodeURIComponent(${JSON.stringify(bundled.version)}),{method:'DELETE'}).then(async response=>{if(!response.ok)throw new Error(await response.text());return response.json();})`);
  assert.equal(removed.removed, true, 'Unreferenced bundled map must be uninstallable');
  const afterDelete = await catalogue();
  assert.equal(afterDelete.maps.length, initial.maps.length - 1, 'Uninstalling one bundled map must preserve all others');
  assert.equal(afterDelete.bundledMaps.find(item => item.id === bundled.id && item.version === bundled.version)?.installed, false);
  await closeDesktop(upgradeInstaller);
  await launch();
  const afterRestart = await catalogue();
  assert.equal(afterRestart.maps.length, initial.maps.length - 1, 'Restart or in-place update must not re-seed an uninstalled bundled map');
  assert.equal(afterRestart.bundledMaps.find(item => item.id === bundled.id && item.version === bundled.version)?.installed, false);
  await clickSetupButton('地图');
  await eventually(() => debuggerClient.evaluate(`[...document.querySelectorAll('button')].some(node => (node.textContent || '').includes('重装内置地图'))`));
  const restoreLabel = await debuggerClient.evaluate(`[...document.querySelectorAll('button')].find(node => (node.textContent || '').includes('重装内置地图'))?.textContent?.trim()`);
  assert.ok(restoreLabel?.includes(bundled.version));
  await clickSetupButton('重装内置地图');
  await eventually(() => debuggerClient.evaluate(`fetch('/api/manage/catalog').then(r=>r.json()).then(c=>c.maps.length===${initial.bundledMaps.length}&&c.bundledMaps.every(item=>item.installed))`));
  await eventually(() => debuggerClient.evaluate(`![...document.querySelectorAll('button')].some(node => (node.textContent || '').includes('重装内置地图'))`));
  findings.push({ test: 'bundled map auto-seeds on first launch, stays removed across update/restart, and restores via one-click UI button', passed: true, map: `${bundled.id}@${bundled.version}`, restoreLabel, updateExercised: Boolean(upgradeInstaller) });
}

try {
  await launch(dataRoot, { installerHandoff: Boolean(installer) });
  const privileges = await debuggerClient.evaluate(`({node: typeof require, process: typeof process, cookieVisible: document.cookie.includes('rpgmap_manager'), launcher: Object.keys(window.rpgmapDesktop)})`);
  assert.equal(privileges.node, 'undefined');
  assert.equal(privileges.process, 'undefined');
  assert.equal(privileges.cookieVisible, false);
  findings.push({ test: 'renderer privilege boundary and HttpOnly manager cookie', passed: true });
  const initial = await catalogue();
  if (captureScreenshots) {
    const setupScreenshot = await debuggerClient.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(evidenceRoot, sceneAudit ? `${mode}-setup.png` : reuseData ? 'desktop-setup-restored.png' : 'desktop-setup.png'), Buffer.from(setupScreenshot.data, 'base64'));
  }
  if (!reuseData) {
    assert.equal(initial.maps.length, hasBundledMaps ? bundledMapFiles.length : 0);
    assert.equal(initial.worlds.length, 0);
  } else {
    assert.ok(initial.maps.length);
    assert.ok(initial.worlds.length);
  }
  findings.push({ test: reuseData ? 'desktop reads the existing package and World catalogue' : hasBundledMaps ? 'real desktop opens /setup with bundled map auto-seeded' : 'real desktop opens /setup without any map installed', passed: true });
  const bundled = hasBundledMaps ? verifyBundledCatalogue(initial, buildSource.version, !reuseData) : [];
  if (verifyBundledLifecycle) await runBundledMapLifecycle(initial, installer, bundled[0]);
  let expectedMapCount = initial.maps.length;
  let slabResult;
  let worldId = reuseData ? initial.activeWorldId : null;
  if (reuseData && exerciseExistingInput) assert.ok(worldId, 'Input acceptance requires an active World');
  const historical = verifyUpgradeFixture
    ? expectedUpgradeFixture(JSON.parse(await readFile(path.join(evidenceRoot, 'desktop-upgrade-fixture.json'), 'utf8')), worldId)
    : null;
  let minimalReference = null, sceneAuditResult = null;
  if ((mapFile || hasBundledMaps) && !reuseData) {
    let mapReference = bundled[0];
    if (argumentsByName.has('--bundled-map-id')) {
      mapReference = bundled.find(map => map.id === argumentsByName.get('--bundled-map-id'));
      assert.ok(mapReference, 'Requested bundled map is absent from the release manifest');
    }
    if (mapFile) {
      const importStartedAt = performance.now();
      let installed;
      if (sceneAudit) installed = await importAuditMap(mapFile, mapSha256);
      else {
        const archive = (await readFile(mapFile)).toString('base64');
        installed = await debuggerClient.evaluate(`fetch('/api/manage/maps', {method:'POST',headers:{'Content-Type':'application/octet-stream'},body:Uint8Array.from(atob(${JSON.stringify(archive)}), c => c.charCodeAt(0))}).then(async response => { if(!response.ok) throw new Error(await response.text()); return response.json(); })`);
      }
      assert.ok(installed.id || installed.map?.id);
      mapReference = installed.map || installed;
      findings.push({ test: 'measured formal map import request through completed installation', passed: true, milliseconds: Math.round(performance.now() - importStartedAt) });
    }
    const updated = await catalogue();
    const map = selectInstalledMap(updated.maps, mapReference); const rule = updated.rulesets[0];
    expectedMapCount = updated.maps.length;
    assert.ok(map, 'A map must be installed before creating a World');
    const created = await debuggerClient.evaluate(`fetch('/api/manage/worlds', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify({ name: '桌面验收 World', ruleset: { id: rule.id, version: rule.version }, mapPackage: { id: map.id, version: map.version } })})}).then(async response => {if(!response.ok) throw new Error(await response.text()); return response.json();})`);
    worldId = created.id || created.world?.id || created.worldId;
    assert.ok(worldId);
    findings.push({ test: mapFile ? 'official map import and World creation' : 'bundled map out-of-the-box World creation', passed: true, worldId, map: `${map.id}@${map.version}` });
    if (sceneAudit) {
      const imported = await importAuditMap(minimalMapFile, minimalMapSha256);
      const installedMaps = (await catalogue()).maps;
      expectedMapCount += 1;
      assert.equal(installedMaps.length, expectedMapCount);
      const other = selectInstalledMap(installedMaps, imported.map || imported);
      assert.notEqual(other.id, map.id, 'The minimal map must be a different map identity');
      minimalReference = { id: other.id, version: other.version };
      findings.push({ test: 'formal independent Lanzhou and minimal-map import removes only disposable transport copies before Runtime loads', passed: true,
        mapSha256, minimalMapSha256, mapPackages: [{ id: map.id, version: map.version }, minimalReference] });
    }
  }
  if (worldId) {
    const firstMapStartedAt = performance.now();
    await debuggerClient.evaluate(`window.rpgmapDesktop.launchWorld(${JSON.stringify(worldId)})`).catch(error => { if (!/context|disconnected|navigated|closed/i.test(error.message)) throw error; });
    await eventually(() => debuggerClient.evaluate(`location.pathname !== '/setup' && Boolean(document.querySelector('.leaflet-container'))`));
    await eventually(() => debuggerClient.evaluate(`Boolean(document.querySelector('.leaflet-pane svg'))`));
    findings.push({ test: 'measured World launch request to first map SVG', passed: true, milliseconds: Math.round(performance.now() - firstMapStartedAt) });
    if (captureScreenshots) {
      const gameScreenshot = await debuggerClient.call('Page.captureScreenshot', { format: 'png' });
      await writeFile(path.join(evidenceRoot, sceneAudit ? `${mode}-game.png` : reuseData ? 'desktop-game-restored.png' : 'desktop-game.png'), Buffer.from(gameScreenshot.data, 'base64'));
    }
    findings.push({ test: 'supervised World launch into map UI', passed: true, worldId });
    if (slabDropAudit) {
      const { runSlabDrop } = await import('./desktop-slab-drop-audit.mjs');
      const actor = createDefaultActor({ id: 'slab-owner', name: '酒馆玩家', ruleset: infiniteHorrorRuleset });
      slabResult = await runSlabDrop({ gm: debuggerClient, actor, eventually, freePort, catalogue, evidenceRoot, findings,
        captureScreenshots, durableWorld: () => sceneAuditDurableWorld(worldId) });
    } else if (affiliationAudit) {
      const { runAffiliationAudit } = await import('./desktop-affiliation-audit.mjs');
      await establishMapToken('desktop-smoke-actor', 'desktop-smoke-token', '兰州民居玩家');
      await runAffiliationAudit({ gm: debuggerClient, eventually, freePort, catalogue, evidenceRoot, findings,
        captureScreenshots, durableWorld: () => sceneAuditDurableWorld(worldId) });
    } else if (!reuseData || exerciseExistingInput) {
      if (prepareUpgradeFixture) {
        const point = await establishMapToken('upgrade-smoke-actor', 'upgrade-smoke-token', '升级保留验收');
        const upgradeFixture = await liveUpgradeFixture();
        assert.deepEqual(upgradeFixture.point, point);
        findings.push({ test: 'historical release prepares a normal Document Actor and Token fixture without claiming drag acceptance', passed: true, worldId, upgradeFixture });
      } else await checkMapInput(worldId, historical);
      const identity = await debuggerClient.evaluate(`(async () => {
        const health = await fetch('/api/health').then(response => response.json());
        const catalog = await fetch('/api/manage/catalog').then(response => response.json());
        const gmSecret = new URL(catalog.connection.localUrl).hash.slice(1);
        const sockets = [];
        const next = (socket, type) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => { socket.removeEventListener('message', listener); reject(new Error('Identity fixture timeout: ' + type)); }, 10000);
          const listener = event => {
            const message = JSON.parse(event.data);
            if (message.type !== type && message.type !== 'error') return;
            clearTimeout(timer); socket.removeEventListener('message', listener);
            if (message.type === 'error') reject(new Error(message.code)); else resolve(message);
          };
          socket.addEventListener('message', listener);
        });
        const connect = async (requestedRole, identity) => {
          const socket = new WebSocket(location.origin.replace('http:', 'ws:') + '/ws'); sockets.push(socket);
          await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, {once:true}); socket.addEventListener('error', reject, {once:true}); });
          const welcome = next(socket, 'welcome');
          socket.send(JSON.stringify({ type:'hello', requestedRole, name:'Desktop permission smoke', capabilities:{occlusion:1}, operationSchema:health.operationSchema, statusSchema:health.statusSchema, accessSchema:health.accessSchema, ...identity }));
          return {socket, welcome:await welcome};
        };
        try {
          const gm = await connect('gm', {gmSecret:new URLSearchParams(gmSecret).get('gmSecret')});
          const claim = next(gm.socket, 'access.claim');
          gm.socket.send(JSON.stringify({type:'access.user.create', name:'Desktop smoke Player'}));
          const created = await claim;
          const player = await connect('player', {claimCode:created.claimCode, joinCode:catalog.connection.joinCode});
          if (player.welcome.identity.status !== 'active') throw new Error('Player was not approved');
          return {userId:created.user.id, role:player.welcome.session.role};
        } finally { sockets.forEach(socket => socket.close()); }
      })()`);
      assert.equal(identity.role, 'player');
      findings.push({ test: 'GM creates an approved Player and persists its identity before upgrade', passed: true, userId: identity.userId });
    }
    if (sceneAudit) {
      if (playerBrowserAudit) {
        playerBrowser=await createDesktopPlayerBrowserAudit({
          evaluate:expression=>debuggerClient.evaluate(expression),call:(method,parameters)=>debuggerClient.call(method,parameters),
          eventually,freePort,catalogue,durableWorld:sceneAuditDurableWorld,sceneContent:sceneAuditContent,
          worldId,evidenceRoot,captureScreenshots,getDesktopPid:()=>child.pid,
          browserExecutable:argumentsByName.get('--player-browser-exe')||null,
        });
        await playerBrowser.afterSceneActivated({reason:'initial real Player browser joins approved World'});
      }
      sceneAuditResult = await checkScenes(worldId, minimalReference);
      sceneAuditResult.mapCount = expectedMapCount;
      await verifyRestartedScenes(worldId, sceneAuditResult);
      if (sceneLifecycleAudit) lifecycleResult = await runDesktopSceneLifecycleAudit({
        evaluate: expression => debuggerClient.evaluate(expression),
        call: (method, parameters) => debuggerClient.call(method, parameters),
        getSocket: () => debuggerClient.socket,
        eventually, catalogue, durableWorld: sceneAuditDurableWorld, sceneContent: sceneAuditContent,
        importMap: importAuditMap, closeDesktop, launch, createSceneObserver,
        worldId, minimalMapFile, minimalMapSha256, sourceCommit: buildSource.commit,
        evidenceRoot, dataRoot, findings, captureScreenshots, screenshotPrefix: mode, playerBrowser,
      });
    }
  }
  if (legacyDirectory) {
    const original = await sourceInventory(legacyDirectory);
    const imported = await debuggerClient.evaluate(`fetch('/api/manage/worlds/import-directory',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({directory:${JSON.stringify(legacyDirectory)}})}).then(async response=>{if(!response.ok)throw new Error(await response.text());return response.json();})`);
    assert.equal(imported.originalPreserved, true);
    worldId = imported.id || imported.world?.id || imported.worldId;
    assert.ok(worldId);
    await debuggerClient.evaluate(`window.rpgmapDesktop.launchWorld(${JSON.stringify(worldId)})`).catch(error => { if (!/context|disconnected|navigated|closed/i.test(error.message)) throw error; });
    await eventually(() => debuggerClient.evaluate(`location.pathname !== '/setup' && Boolean(document.querySelector('.leaflet-pane svg')) && document.querySelector('#app')?.rpgMapApp?.multiplayer?.getStatus()?.connected`));
    assert.deepEqual(await sourceInventory(legacyDirectory), original, 'the actual old data directory must remain byte-for-byte unchanged');
    findings.push({ test: 'official actual legacy-directory import and packaged map launch preserve all original bytes', passed: true, worldId, sourceFiles: original.length, sourceInventorySha256: createHash('sha256').update(JSON.stringify(original)).digest('hex') });
  }
  await closeDesktop(verifyBundledLifecycle ? undefined : installer);
  findings.push({ test: 'normal exit closes main process and server HTTP listener', passed: true });
  await launch();
  let recovered = await catalogue();
  assert.equal(recovered.maps.length, sceneLifecycleAudit ? lifecycleResult.expectedMapCount : expectedMapCount);
  if (hasBundledMaps) verifyBundledCatalogue(recovered, buildSource.version, false);
  if (worldId) assert.equal(recovered.activeWorldId, worldId);
  if (slabDropAudit) {
    const { checkSlabRestart } = await import('./desktop-slab-drop-audit.mjs');
    await checkSlabRestart({ gm: debuggerClient, worldId, eventually, evidenceRoot, findings, captureScreenshots,
      durableWorld: () => sceneAuditDurableWorld(worldId), slabResult });
  } else if (affiliationAudit) {
    const saved = (await sceneAuditDurableWorld(worldId)).state.preferences.worldV2;
    assert.ok(saved.scenes.every(s => s.tokens.every(t => !t.affiliationType)));
    assert.ok(saved.actors.every(actor => !actor.affiliationTokenId));
    findings.push({ test: 'dismissed affiliations and synthetic actors stay absent on restart', passed: true });
  }
  findings.push({ test: 'process restart preserves imported package and active World', passed: true });
  if (riverExport || argumentsByName.has('--verify-studio')) {
    const {auditStudio}=await import('./desktop-studio-audit.mjs');
    await auditStudio({client:()=>debuggerClient,launch,closeDesktop,catalogue,eventually,clickSetupButton,
      establishMapToken,bundledMapsDir,original:recovered.activeWorldId,findings});
    recovered=await catalogue();
  }
  if (editorAudit) {
    assert.ok(recovered.activeWorldId, 'Offline editor isolation needs a live upgrade fixture');
    const downloads = path.join(dataRoot, 'editor-files');
    await mkdir(downloads);
    const worlds = path.join(dataRoot, 'worlds');
    const before = await sourceInventory(worlds);
    assert.ok(before.some(file => file.path.endsWith('/world.json')));
    const street = streetAudit ? await prepareStreetSample(await mkdtemp(path.join(path.dirname(dataRoot), 'street-'))) : undefined;
    const editor = await runDesktopEditorAudit({ client: debuggerClient, downloads, initial: recovered,
      street,
      riverOutput: riverExport ? path.join(evidenceRoot, 'river-inn.rpgmap') : undefined,
      screenshot: path.join(evidenceRoot, 'desktop-editor-trial.png') });
    assert.deepEqual(await sourceInventory(worlds), before, 'Offline editor changed saved campaign bytes');
    await closeDesktop();
    await launch();
    const reopened = await catalogue();
    checkEditorImport(recovered, reopened, editor.reference);
    verifyBundledCatalogue(reopened, buildSource.version, false);
    if (streetAudit) assert.ok(editor.street?.trial.undo, 'A25 installed street rehearsal did not finish');
    findings.push({ test: 'installed offline editor saves, reopens, exports, imports, rehearses and survives restart',
      passed: true, editor, unchangedWorldFiles: before.length,
      editorDriverSha256: await sha256(fileURLToPath(new URL('./desktop-editor-audit.mjs', import.meta.url))) });
    if (riverExport) {
      assert.equal(editor.riverInn.sha256, await sha256(path.join(evidenceRoot, 'river-inn.rpgmap')));
      findings.push({ test: 'installed riverside inn export', passed: true, riverInn: editor.riverInn });
    }
  }
  await closeDesktop();
  if (riverImport) {
    // The 4.3.0 upgrade and regular installation checks have already finished.
    // Start the same manifest-checked executable in a separate fresh profile.
    const { importRiverInn, verifyRiverRecovery } = await import('./desktop-river-inn.mjs');
    const recipient = await mkdtemp(path.join(dataRoot, 'river-reader-'));
    await launch(recipient);
    const before = await catalogue();
    verifyBundledCatalogue(before, buildSource.version, true);
    const riverInn = await importRiverInn({ client: debuggerClient, before, eventually,
      file: path.join(root, 'artifact', 'p8-in', 'river-inn.rpgmap'), expectedSha256: process.env.RPGMAP_P8_INN_SHA256 });
    await closeDesktop();
    await launch(recipient);
    const restarted = await catalogue();
    verifyBundledCatalogue(restarted, buildSource.version, false);
    assert.equal(restarted.maps.length, before.maps.length + 1);
    selectInstalledMap(restarted.maps, riverInn);
    assert.equal(restarted.activeWorldId, riverInn.worldId);
    assert.equal(restarted.worlds.length, 1);
    riverInn.recovered = await verifyRiverRecovery(debuggerClient, riverInn, eventually);
    await closeDesktop();
    findings.push({ test: 'installed riverside inn import', passed: true, riverInn });
  }
  if (playerBrowser) {
    playerBrowserResult=await playerBrowser.finish({expectedSceneIds:sceneAuditResult.sceneIds,requireVersions:sceneLifecycleAudit?['1.2.0','1.3.0']:[]});
    findings.push({test:'actual approved Chrome Player follows Scene/version Runtime reloads, submits durable authorized movement and recovers after desktop process restart',passed:true,
      observations:playerBrowserResult.observations.length,identityUserId:playerBrowserResult.userId});
  }
  assert.equal(browserExceptions.length, 0, 'Packaged map interaction must not emit unhandled Runtime exceptions');
  await writeFile(recordFile, `${JSON.stringify({ outcome: 'passed', mode, executable, executableSha256, mapFile, mapSha256, minimalMapFile, minimalMapSha256, sceneAudit, sceneLifecycleAudit, lifecycleResult, playerBrowserAudit, playerBrowserResult, reuseData, installer, installerSha256, buildSource, manifestSha256, driverSha256, observerTransportSha256, lifecycleDriverSha256, playerBrowserDriverSha256, at: new Date().toISOString(), findings, limitations: ['This tests the packaged executable on the development Windows host, not a clean Windows VM.', 'Map import uses the official management API; native file chooser selection is not automated.', ...(sceneAudit ? [playerBrowserAudit?'Scene synchronization is additionally exercised in a real local Chrome Player browser; this is not VPN multi-machine evidence.':'Player synchronization is observed through an approved Node WebSocket, not a separate Player browser or VPN machine.', ...(!sceneLifecycleAudit ? ['The two reset scopes and same-map ID with different package versions are not executed by this Scene audit.'] : lifecycleResult.limitations)] : []), ...(playerBrowserResult?.limitations||[]), ...(prepareUpgradeFixture ? ['This run prepares historical upgrade data; no Token drag or game-input acceptance is claimed.'] : [])] }, null, 2)}\n`);
  console.log(JSON.stringify(findings, null, 2));
} catch (error) {
  runFailure = error;
  if(playerBrowser&&!playerBrowserResult)playerBrowserResult=playerBrowser.snapshot();
  throw error;
} finally {
  if (runFailure && debuggerClient && child?.exitCode === null) {
    try { await closeDesktop(); findings.push({ test: 'failed acceptance still requests a normal desktop shutdown', passed: true }); }
    catch (shutdownError) { findings.push({ test: 'failed acceptance normal shutdown', passed: false, error: shutdownError.message }); }
  }
  debuggerClient?.close();
  let playerCleanupFailure=null;
  try {await playerBrowser?.close();} catch(error) {
    playerCleanupFailure=error;
    runFailure=runFailure?new AggregateError([runFailure,error],'Desktop acceptance and Player browser cleanup both failed'):error;
  }
  child?.kill();
  if (runFailure) await writeFile(recordFile, `${JSON.stringify({ outcome: 'failed', mode, executable, executableSha256, mapFile, mapSha256, minimalMapFile, minimalMapSha256, sceneAudit, sceneLifecycleAudit, lifecycleResult, playerBrowserAudit, playerBrowserResult, reuseData, installer, installerSha256, buildSource, manifestSha256, driverSha256, observerTransportSha256, lifecycleDriverSha256, playerBrowserDriverSha256, at: new Date().toISOString(), findings, error: runFailure.message.slice(0, 1000), ...(runFailure instanceof AggregateError?{errors:runFailure.errors.map(error=>error.message.slice(0,1000))}:{}) }, null, 2)}\n`);
  await writeFile(path.join(evidenceRoot, `${mode}-process.log`), logs);
  if(playerCleanupFailure)throw runFailure;
}
