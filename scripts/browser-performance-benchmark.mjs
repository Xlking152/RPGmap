import {currentStage} from './current-stage.mjs';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { benchmarkBuildInfo, benchmarkPackagePaths, installBrowserBenchmarkMap } from './lan-benchmark-support.mjs';
import { browserBenchmarkMovementTarget, browserBenchmarkMoveToken, browserBenchmarkPhaseOperations } from './browser-benchmark-movement.mjs';
import { withinMillisecondsBudget } from './performance-budget.mjs';
import { closeOwnedBrowser, rejectPendingCdp } from './owned-browser-close.mjs';
import { runIncrementalEnvironmentAudit } from './v3-incremental-environment-audit.mjs';
import { completeBrowserBenchmarkReport, finishBrowserBenchmarkReport } from './browser-benchmark-report.mjs';
import { createBrowserBenchmarkFixture, BROWSER_BENCHMARK_ACTOR_COUNT as ACTOR_COUNT,
  BROWSER_BENCHMARK_TIMESTAMP } from './browser-benchmark-fixture.mjs';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';
import { browserBenchmarkLongTaskRecorder, startBrowserDiagnosticTrace, finishBrowserDiagnosticTraces } from './browser-benchmark-profile.mjs';

if (process.platform !== 'win32') throw new Error('Browser performance benchmark requires Windows');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const browserName = String(process.env.RPGMAP_BENCHMARK_BROWSER || 'chrome').toLowerCase();
const headless = process.env.RPGMAP_BROWSER_BENCHMARK_HEADLESS === '1';
const phaseSeconds = Math.max(5, Number(process.env.RPGMAP_BROWSER_BENCHMARK_SECONDS) || 60);
const shouldAssert = process.argv.includes('--assert');
const profileSessionIndex = process.env.RPGMAP_BROWSER_BENCHMARK_PROFILE_SESSION === undefined
  ? null : Number(process.env.RPGMAP_BROWSER_BENCHMARK_PROFILE_SESSION);
const GM_SECRET = 'BROWSER-BENCHMARK-GM';
const JOIN_CODE = '246810';
const TOKEN_COUNT = Math.max(1, Math.min(500, Number(process.env.RPGMAP_BROWSER_BENCHMARK_TOKENS) || 500));
const SESSION_COUNT = Math.max(1, Math.min(7, Number(process.env.RPGMAP_BROWSER_BENCHMARK_SESSIONS) || 1));
if (profileSessionIndex !== null && (!Number.isInteger(profileSessionIndex)
  || profileSessionIndex < 0 || profileSessionIndex >= SESSION_COUNT)) {
  throw new Error('Diagnostic profile session index is invalid');
}
if (shouldAssert && profileSessionIndex !== null) throw new Error('Diagnostic profiles cannot be used for acceptance');
const packageRoot = await currentStage(process.env.RPGMAP_BENCHMARK_PACKAGE
  || path.join(root, 'artifact', 'desktop-stage', 'resources'));
const packagePaths = benchmarkPackagePaths(packageRoot);
const WAIT_MS = 60_000;
const SETUP_WAIT_MS = 20_000;
const CDP_WAIT_MS = Math.max(10_000, Number(process.env.RPGMAP_BROWSER_BENCHMARK_CDP_TIMEOUT_MS) || 60_000);

function browserExecutable() {
  const override = process.env.RPGMAP_BENCHMARK_BROWSER_EXECUTABLE;
  if (override) {
    if (!existsSync(override)) throw new Error('Configured benchmark browser executable was not found');
    return path.resolve(override);
  }
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const suffixes = browserName === 'chrome'
    ? [['Google', 'Chrome', 'Application', 'chrome.exe']]
    : [['Microsoft', 'Edge', 'Application', 'msedge.exe']];
  for (const base of roots) for (const suffix of suffixes) {
    const candidate = path.join(base, ...suffix);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`${browserName} executable was not found`);
}

async function reservePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function retry(task, label, timeoutMs = WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await task();
      if (value) return value;
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`${label} timed out${lastError ? `: ${lastError.message}` : ''}`);
}

class JsonSocket {
  constructor(url) { this.socket = new WebSocket(url); }
  async open() {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket open timed out')), WAIT_MS);
      this.socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket open failed')); }, { once: true });
    });
  }
  send(value) { this.socket.send(JSON.stringify(value)); }
  wait(predicate, label) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error(`${label} timed out`)); }, WAIT_MS);
      const message = event => {
        let value;
        try { value = JSON.parse(String(event.data)); } catch { return; }
        if (!predicate(value)) return;
        cleanup(); resolve(value);
      };
      const closed = () => { cleanup(); reject(new Error(`${label} socket closed`)); };
      const cleanup = () => {
        clearTimeout(timer);
        this.socket.removeEventListener('message', message);
        this.socket.removeEventListener('close', closed);
      };
      this.socket.addEventListener('message', message);
      this.socket.addEventListener('close', closed);
    });
  }
  close() { try { this.socket.close(); } catch {} }
}

async function launchServer({ port, mapDir }) {
  const mapImportStartedAt = performance.now();
  const mapPackage = await installBrowserBenchmarkMap(root, mapDir,{packageRoot});
  const mapImportMs = performance.now() - mapImportStartedAt;
  const startedAt = performance.now();
  const child = spawn(process.execPath, [packagePaths.serverPath], {
    cwd: packagePaths.runtimeDirectory,
    env: {
      ...process.env, NODE_ENV: 'test', RPGMAP_TEST_ALLOW_MISSING_ORIGIN: '1',
      RPGMAP_GM_SECRET: GM_SECRET, RPGMAP_JOIN_CODE: JOIN_CODE,
      RPGMAP_DATA_DIR: '', RPGMAP_MAP_DIR: mapDir, RPGMAP_PACKAGE_DATA_DIR: mapDir,
      RPGMAP_PUBLIC_DIR: packagePaths.appDirectory, RPGMAP_STATIC_DIR: packagePaths.appDirectory, PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  });
  let output = '';
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  await retry(async () => {
    if (child.exitCode !== null) throw new Error(`Server exited ${child.exitCode}: ${output.slice(-2000)}`);
    // The listening line belongs to this child; an old process still shutting
    // down on the same port must never satisfy the new server's health check.
    if (!output.includes(`Local   : http://127.0.0.1:${port}`)
      && !new RegExp(`Local\\s+: http://127\\.0\\.0\\.1:${port}(?:\\s|$)`).test(output)) return false;
    const response = await fetch(`http://127.0.0.1:${port}/api/health`).catch(() => null);
    return response?.ok;
  }, 'benchmark server');
  return { child, output: () => output, startupMs: performance.now() - startedAt, mapPackage, mapImportMs };
}

async function stopServer(server) {
  const startedAt = performance.now();
  if (!server || server.child.exitCode !== null) return { shutdownMs: 0, forcedKill: false };
  const exited = new Promise(resolve => server.child.once('exit', resolve));
  if (server.child.connected) server.child.send('rpgmap.shutdown', () => {});
  else server.child.kill('SIGTERM');
  await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3000))]);
  const forcedKill = server.child.exitCode === null;
  if (forcedKill) { server.child.kill('SIGKILL'); await exited; }
  return { shutdownMs: performance.now() - startedAt, forcedKill };
}

class BrowserSession {
  constructor({ index, name, role, credential, url, outputRoot }) {
    this.index = index; this.name = name; this.role = role; this.credential = credential;
    this.url = url; this.outputRoot = outputRoot; this.failures = []; this.exceptions = [];
  }
  async launch() {
    this.port = await reservePort();
    this.profile = await mkdtemp(path.join(os.tmpdir(), `rpgmap-browser-benchmark-${this.index}-`));
    this.process = spawn(browserExecutable(), [
      ...(headless ? ['--headless=new'] : []),
      '--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion',
      '--window-size=1920,1080', `--window-position=${(this.index % 3) * 32},${Math.floor(this.index / 3) * 32}`,
      `--remote-debugging-port=${this.port}`, `--user-data-dir=${this.profile}`, this.url,
    ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: headless });
    this.stderr = '';
    this.process.stderr.setEncoding('utf8');
    this.process.stderr.on('data', chunk => { this.stderr += chunk; });
    const page = await retry(async () => {
      const response = await fetch(`http://127.0.0.1:${this.port}/json/list`);
      return (await response.json()).find(item => item.type === 'page' && item.webSocketDebuggerUrl);
    }, `${this.name} CDP`);
    this.socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name} CDP open timed out`)), 5000);
      this.socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error(`${this.name} CDP open failed`)); }, { once: true });
    });
    this.pending = new Map(); this.nextId = 1;
    this.socket.addEventListener('close', () => rejectPendingCdp(this.pending, `${this.name} CDP WebSocket closed`));
    this.socket.addEventListener('error', () => rejectPendingCdp(this.pending, `${this.name} CDP WebSocket failed`));
    this.socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id); this.pending.delete(message.id); clearTimeout(pending.timer);
        if (message.error) pending.reject(new Error(message.error.message)); else pending.resolve(message.result);
      } else if (message.method === 'Network.loadingFailed' && message.params?.errorText !== 'net::ERR_ABORTED') {
        this.failures.push(message.params?.errorText || 'request failed');
      } else if (message.method === 'Network.responseReceived' && Number(message.params?.response?.status) >= 400) {
        this.failures.push(`${message.params.response.status} ${message.params.response.url}`);
      } else if (message.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || 'runtime exception');
      } else if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
        this.exceptions.push((message.params.args || []).map(item => item.value ?? item.description ?? '').filter(Boolean).join(' ') || 'console error');
      }
    });
    await Promise.all([this.send('Runtime.enable'), this.send('Network.enable'), this.send('Log.enable')]);
  }
  send(method, params = {}, timeoutMs = CDP_WAIT_MS) {
    if (!this.socket || !this.pending) return Promise.reject(new Error(`${this.name} CDP transport is unavailable`));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${this.name} ${method} timed out`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket.send(JSON.stringify({ id, method, params })); }
      catch (error) { this.pending.delete(id); clearTimeout(timer); reject(error); }
    });
  }
  async evaluate(expression, timeoutMs = CDP_WAIT_MS) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, timeoutMs);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluation failed');
    return result.result?.value;
  }
  async connect() {
    console.error(`[browser-benchmark] ${this.name} waiting for Runtime`);
    try {
      await retry(() => this.evaluate(`Boolean(document.querySelector('#app')?.rpgMapApp?.multiplayer)`), `${this.name} Runtime`);
    } catch (error) {
      const targets = await fetch(`http://127.0.0.1:${this.port}/json/list`).then(response => response.json()).catch(() => []);
      throw new Error(`${error.message}; process=${this.process?.exitCode}; targets=${JSON.stringify(targets.map(target => ({ type: target.type, url: target.url, title: target.title })))}; stderr=${this.stderr.slice(-2000)}`);
    }
    const connection = this.role === 'player'
      ? { name: this.name, requestedRole: 'player', joinCode: JOIN_CODE, playerKey: this.credential }
      : { name: this.name, requestedRole: 'gm', gmSecret: this.credential };
    console.error(`[browser-benchmark] ${this.name} submitting connection`);
    await this.evaluate(`document.querySelector('#app').rpgMapApp.multiplayer.connect(${JSON.stringify(connection)})`);
    console.error(`[browser-benchmark] ${this.name} connection submitted`);
    await retry(() => this.evaluate(`document.querySelector('#app').rpgMapApp.multiplayer.getStatus().connected === true`), `${this.name} connection`);
    const tokenId = `browser-token-${Math.max(0, this.index - 1)}`;
    if (this.role === 'player') {
      await retry(() => this.evaluate(`Boolean(document.querySelector('#app').rpgMapApp.tokens.get('${tokenId}'))`), `${this.name} Token projection`);
      await this.evaluate(`document.querySelector('#app').rpgMapApp.vision.setSource('${tokenId}')`);
    }
    await this.evaluate(`document.querySelector('#app').rpgMapApp.entities.openToken('${tokenId}')`);
    await retry(() => this.evaluate(`Boolean(document.querySelector('.entity-sheet-v3'))`), `${this.name} Actor sheet`);
    await this.evaluate(`(() => { const api=document.querySelector('#app').rpgMapApp; api.diagnostics.setEnabled(true); api.diagnostics.reset(); })()`);
  }
  async resetDiagnostics() {
    await this.evaluate(`document.querySelector('#app').rpgMapApp.diagnostics.reset()`);
  }
  async snapshot() {
    return this.evaluate(`document.querySelector('#app').rpgMapApp.diagnostics.snapshot()`);
  }
  async stimulateInput() {
    return this.evaluate(`(() => {
      const input = document.querySelector('.entity-sheet-v3 input:not([type="checkbox"]):not([type="radio"])');
      if (!input) return false;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
  }
  async moveToken(tokenIndex) {
    return this.evaluate(`(async () => {
      const api = document.querySelector('#app').rpgMapApp;
      return (${browserBenchmarkMoveToken.toString()})(api, ${tokenIndex},
        ${browserBenchmarkMovementTarget.toString()});
    })()`);
  }
  async visionSnapshot(tokenIndex) {
    const tokenId = `browser-token-${tokenIndex}`;
    return this.evaluate(`(() => {
      const api = document.querySelector('#app').rpgMapApp;
      const explored = api.vision.getExplored('browser-party');
      const rows = Object.values(explored?.rows || {});
      const canvas = document.querySelector('.rpgmap-vision-fog-perception');
      return { tokenId: '${tokenId}', sourceTokenId: api.vision.getSource(),
        source: api.vision.getVisibleRegion(), feedback: api.vision.getFeedbackState(),
        token: api.tokens.get('${tokenId}'), fogRows: rows.length,
        fogSpans: rows.reduce((count, spans) => count + spans.length, 0),
        canvasReady: Boolean(canvas && !canvas.hidden && canvas.width > 0 && canvas.height > 0) };
    })()`);
  }
  async screenshot(label) {
    const capture = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile(path.join(this.outputRoot, `${label}-${this.name.replaceAll(' ', '-').toLowerCase()}.png`), Buffer.from(capture.data, 'base64'));
  }
  async close() {
    try {
      if (this.process) await closeOwnedBrowser({ process: this.process, send: method => this.send(method),
        pending: this.pending, label: this.name });
    } finally {
      this.socket?.close();
      if (this.process?.exitCode === null && this.process.signalCode === null) this.process.kill('SIGKILL');
      if (this.profile) await rm(this.profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }).catch(() => {});
    }
  }
}

function metric(snapshot, name) { return snapshot?.metrics?.[name] || null; }

function validatePhase(phase) {
  const expectedLighting = phase.name === 'los-light' ? 'dark' : 'normal';
  const expectedLights = phase.name === 'los-light' ? Math.min(3, TOKEN_COUNT) : 0;
  if (phase.actualMoves !== phase.operations || phase.scene?.lighting !== expectedLighting
    || phase.scene?.lineOfSightEnabled !== true || phase.scene?.enabledTokenLights !== expectedLights) {
    throw new Error(`${phase.name} movement/light fixture gate failed: ${JSON.stringify({
      operations: phase.operations, actualMoves: phase.actualMoves, scene: phase.scene,
    })}`);
  }
  for (const session of phase.sessions) {
    const frame = metric(session.diagnostics, 'frame');
    const input = metric(session.diagnostics, 'input.frame');
    const longtask = metric(session.diagnostics, 'longtask');
    if (!frame || session.diagnostics.averageFps < 58 || frame.p95 > 20) {
      throw new Error(`${phase.name}/${session.name} frame gate failed: ${JSON.stringify({ fps: session.diagnostics.averageFps, frame })}`);
    }
    if (session.inputStimuli !== phase.operations || !input || input.count < session.inputStimuli || !withinMillisecondsBudget(input.p95, 16.7)) {
      throw new Error(`${phase.name}/${session.name} input gate failed: ${JSON.stringify({ stimuli: session.inputStimuli, operations: phase.operations, input })}`);
    }
    if (longtask?.max > 100) throw new Error(`${phase.name}/${session.name} long task gate failed: ${JSON.stringify(longtask)}`);
    if (session.vision) {
      const { vision, moves } = session;
      const matches = (left, right) => Number.isFinite(Number(left)) && Number.isFinite(Number(right))
        && Math.abs(Number(left) - Number(right)) <= 1e-6;
      const drawCount = metric(session.diagnostics, 'vision.draw')?.count || 0;
      const workerCount = metric(session.diagnostics, 'vision.worker')?.count || 0;
      const feedbackCount = metric(session.diagnostics, 'vision.feedback')?.count || 0;
      if (!moves || session.sourceMismatches !== 0
        || vision.sourceTokenId !== vision.tokenId || vision.source?.tokenId !== vision.tokenId
        || vision.source?.lineOfSightEnabled !== true || vision.source?.lighting !== expectedLighting
        || !vision.canvasReady || vision.fogRows <= 0 || vision.fogSpans <= 0
        || !matches(vision.source?.x, vision.token?.x) || !matches(vision.source?.y, vision.token?.y)
        || vision.feedback?.rendered !== true || !matches(vision.feedback?.source?.x, vision.token?.x)
        || !matches(vision.feedback?.source?.y, vision.token?.y)
        || drawCount < Math.ceil(moves / 2) || workerCount < 1 || feedbackCount < 1) {
        throw new Error(`${phase.name}/${session.name} moving vision/Fog validity failed: ${JSON.stringify({
          moves, sourceMismatches: session.sourceMismatches, drawCount, workerCount, feedbackCount, vision,
        })}`);
      }
    }
  }
  const confirms = phase.sessions.map(session => metric(session.diagnostics, 'network.confirm')).filter(Boolean);
  if (!confirms.length || Math.max(...confirms.map(value => value.p95)) > 60) {
    throw new Error(`${phase.name} network confirmation gate failed: ${JSON.stringify(confirms)}`);
  }
}

const port = await reservePort();
const mapDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-browser-performance-world-'));
const outputRoot = process.env.RPGMAP_BROWSER_BENCHMARK_OUTPUT ? path.resolve(process.env.RPGMAP_BROWSER_BENCHMARK_OUTPUT)
  : path.join(root, 'output', 'playwright', profileSessionIndex === null
  ? `v${packageJson.version}-${SESSION_COUNT === 1 ? 'local-gm' : 'seven-session'}`
  : `v${packageJson.version}-diagnostic-profile-${profileSessionIndex}-${Date.now()}`);
await mkdir(outputRoot, { recursive: true });
console.error(`[browser-benchmark] output: ${outputRoot}`);
let server = null;
let setupSocket = null;
const sessions = [];
let benchmarkFailure = null;
let completedMeasurements = null;
const buildInfo = await benchmarkBuildInfo(root, packageRoot);

try {
  server = await launchServer({ port, mapDir });
  console.error(`[browser-benchmark] server ready on ${port}`);
  const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  const schemas = { operationSchema: health.operationSchema, statusSchema: health.statusSchema, accessSchema: health.accessSchema };
  setupSocket = new JsonSocket(`ws://127.0.0.1:${port}/ws`);
  await setupSocket.open();
  const welcome = setupSocket.wait(message => message.type === 'welcome', 'GM welcome');
  setupSocket.send({ type: 'hello', capabilities: { occlusion: 1 }, ...schemas, name: 'Benchmark Setup', requestedRole: 'gm', gmSecret: GM_SECRET, joinCode: JOIN_CODE });
  await welcome;
  console.error('[browser-benchmark] setup GM connected');
  const { INFINITE_HORROR_STATUS_DEFINITIONS } = await import(pathToFileURL(
    path.join(root, 'src', 'rulesets', 'infinite-horror', 'statuses.js'),
  ).href);
  const { infiniteHorrorRuleset } = await import(pathToFileURL(
    path.join(root, 'src', 'rulesets', 'infinite-horror', 'index.js'),
  ).href);
  const installedMaps = await new MapPackageStore({ root: path.join(mapDir, 'packages', 'maps') }).initialize();
  const mapPackage = installedMaps.get(server.mapPackage);
  if (mapPackage.fingerprint !== server.mapPackage.fingerprint) throw new Error('Fixture map fingerprint differs from the actual imported archive');
  const initialState = createBrowserBenchmarkFixture({ mapPackage, ruleset: infiniteHorrorRuleset,
    definitions: INFINITE_HORROR_STATUS_DEFINITIONS, tokenCount: TOKEN_COUNT });
  const imported = setupSocket.wait(message => message.type === 'world.snapshot' && message.revision === 1, 'World import');
  setupSocket.send({ type: 'world.push', baseRevision: 0, state: initialState, reason: 'file-import:browser-performance' });
  await imported;
  console.error(`[browser-benchmark] ${TOKEN_COUNT} Token World imported`);

  const playerKeys = [];
  for (let index = 0; index < SESSION_COUNT - 1; index += 1) {
    const claim = Promise.race([
      setupSocket.wait(message => message.type === 'access.claim', `Player ${index + 1} claim`),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`Player ${index + 1} claim timed out`)), SETUP_WAIT_MS)),
    ]);
    const actorId = `browser-actor-${index}`;
    setupSocket.send({ type: 'access.user.create', name: `Browser Player ${index + 1}`, defaultActorId: actorId, ownership: { [actorId]: 'owner' } });
    playerKeys.push((await claim).claimCode);
    console.error(`[browser-benchmark] Player ${index + 1} identity created`);
  }
  setupSocket.close();
  setupSocket = null;
  await new Promise(resolve => setTimeout(resolve, 250));

  const baseUrl = `http://127.0.0.1:${port}/`;
  sessions.push(new BrowserSession({ index: 0, name: 'Browser GM', role: 'gm', credential: GM_SECRET,
    url: baseUrl, outputRoot }));
  playerKeys.forEach((credential, index) => sessions.push(new BrowserSession({
    index: index + 1, name: `Browser Player ${index + 1}`, role: 'player', credential, url: baseUrl, outputRoot,
  })));
  for (const session of sessions) {
    await session.launch();
    await session.connect();
    console.error(`[browser-benchmark] ${session.name} ready`);
  }
  console.error(`[browser-benchmark] ${SESSION_COUNT} browser session${SESSION_COUNT === 1 ? '' : 's'} connected`);
  await new Promise(resolve => setTimeout(resolve, 5000));
  console.error('[browser-benchmark] foreground sessions warmed up');

  async function runPhase(name, lighting) {
    console.error(`[browser-benchmark] ${name} phase started (${phaseSeconds}s)`);
    const gm = sessions[0];
    await gm.evaluate(`(() => {
      const api = document.querySelector('#app').rpgMapApp;
      const world = api.world.get();
      const scene = world.scenes.find(item => item.id === world.activeSceneId);
      if(scene.mapPackage.id!==api.mapPackage.id||api.mapPackage.id!=='m7-layout-capital'||api.mapPackage.version!=='0.4.0'||!api.mapPackage.svg.includes('/api/packages/maps/m7-layout-capital/0.4.0/files/')) throw Error('Unexpected benchmark map or missing assets');
      const operations = (${browserBenchmarkPhaseOperations.toString()})(scene, ${TOKEN_COUNT}, '${lighting}');
      return api.world.performOperations(operations, { source: 'benchmark:${name}' });
    })()`);
    await new Promise(resolve => setTimeout(resolve, 1000));
    await Promise.all(sessions.map(session => session.resetDiagnostics()));
    const profiledSession = profileSessionIndex === null ? null : sessions[profileSessionIndex];
    let diagnosticTraces = null;
    if (profiledSession) {
      diagnosticTraces = await Promise.all(sessions.map(async session => ({
        index: session.index, stop: await startBrowserDiagnosticTrace(session),
      })));
      await Promise.all(sessions.map(session => session.evaluate(
        `(${browserBenchmarkLongTaskRecorder.toString()})('start', '${name}')`)));
      await profiledSession.send('Profiler.enable');
      await profiledSession.send('Profiler.setSamplingInterval', { interval: 1000 });
      await profiledSession.send('Profiler.start');
    }
    const started = performance.now();
    let step = 0;
    let actualMoves = 0;
    const movesBySession = new Map(sessions.map(session => [session.index, 0]));
    const sourceMismatchBySession = new Map(sessions.map(session => [session.index, 0]));
    const inputStimuliBySession = new Map(sessions.map(session => [session.index, 0]));
    const movementSamples = [];
    while (performance.now() - started < phaseSeconds * 1000) {
      const cycleStarted = performance.now();
      const session = sessions.length > 1 ? sessions[1 + (step % (sessions.length - 1))] : sessions[0];
      const tokenIndex = Math.max(0, session.index - 1);
      let moved;
      try { moved = await session.moveToken(tokenIndex); }
      catch (error) {
        // A rejected move ends the run. Keep its whole elapsed time and partial
        // diagnostics; never retry or discard a denied attempt to obtain a pass.
        const failure = { status: 'failed', completed: false, name, seconds: phaseSeconds,
          phaseElapsedMs: performance.now() - started, operations: step, actualMoves, movementSamples,
          failedMove: { session: session.name, tokenId: `browser-token-${tokenIndex}`,
            elapsedMs: performance.now() - cycleStarted, error: error.message },
          sessions: await Promise.all(sessions.map(async value => ({ name: value.name,
            diagnostics: await value.snapshot().catch(cause => ({ error: cause.message })),
            failures: value.failures, exceptions: value.exceptions }))),
        };
        await writeFile(path.join(outputRoot, `${name}-failure.json`), `${JSON.stringify(failure, null, 2)}\n`, 'utf8');
        throw error;
      }
      movementSamples.push({ session: session.name, ...moved });
      if (moved.from.x !== moved.to.x || moved.from.y !== moved.to.y) actualMoves += 1;
      movesBySession.set(session.index, movesBySession.get(session.index) + 1);
      if (session.role === 'player' && moved.sourceTokenId !== moved.tokenId) {
        sourceMismatchBySession.set(session.index, sourceMismatchBySession.get(session.index) + 1);
      }
      const stimulated = await Promise.all(sessions.map(value => value.stimulateInput()));
      stimulated.forEach((value, index) => {
        if (value) inputStimuliBySession.set(sessions[index].index, inputStimuliBySession.get(sessions[index].index) + 1);
      });
      step += 1;
      const wait = Math.max(0, 500 - (performance.now() - cycleStarted));
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
    if (profiledSession) {
      const longTasks = await Promise.all(sessions.map(async session => ({ name: session.name,
        ...(await session.evaluate(`(${browserBenchmarkLongTaskRecorder.toString()})('stop', '${name}')`)) })));
      const { profile } = await profiledSession.send('Profiler.stop');
      await writeFile(path.join(outputRoot, `${name}-browser-profile-${profileSessionIndex}.cpuprofile`),
        `${JSON.stringify(profile)}\n`, 'utf8');
      await profiledSession.send('Profiler.disable');
      // The owning process waits for every stream before it can close windows.
      await finishBrowserDiagnosticTraces(diagnosticTraces,
        index => path.join(outputRoot, `${name}-browser-trace-${index}.trace.json`));
      await writeFile(path.join(outputRoot, `${name}-native-long-tasks.json`),
        `${JSON.stringify(longTasks, null, 2)}\n`, 'utf8');
    }
    const sceneMetrics = await gm.evaluate(`(() => {
      const world = document.querySelector('#app').rpgMapApp.world.get();
      const scene = world.scenes.find(item => item.id === world.activeSceneId);
      return { lighting: scene?.settings?.lighting || 'normal', lineOfSightEnabled: scene?.settings?.lineOfSightEnabled === true,
        enabledTokenLights: (scene?.tokens || []).filter(token => token.light?.enabled === true).length };
    })()`);
    const measurements = await Promise.all(sessions.map(async session => ({
      name: session.name, moves: movesBySession.get(session.index),
      sourceMismatches: sourceMismatchBySession.get(session.index),
      inputStimuli: inputStimuliBySession.get(session.index),
      diagnostics: await session.snapshot(),
      vision: session.role === 'player' ? await session.visionSnapshot(session.index - 1) : null,
      failures: session.failures, exceptions: session.exceptions,
    })));
    const phase = { name, seconds: phaseSeconds, operations: step, actualMoves, movementSamples, scene: sceneMetrics, sessions: measurements };
    await writeFile(path.join(outputRoot, `${name}.json`), `${JSON.stringify(phase, null, 2)}\n`, 'utf8');
    console.error(`[browser-benchmark] ${name} phase completed`);
    return phase;
  }

  const phases = [await runPhase('normal', 'normal'), await runPhase('los-light', 'dark')];
  await sessions[0].screenshot('final');
  if (sessions[1]) await sessions[1].screenshot('final');

  const revisionsBefore = await Promise.all(sessions.map(session => session.evaluate(`document.querySelector('#app').rpgMapApp.multiplayer.getStatus().revision`)));
  const recoveryStateExpression = `(() => {
    const api = document.querySelector('#app').rpgMapApp;
    const world = api.world.get();
    const scene = world.scenes.find(item => item.id === world.activeSceneId);
    return { worldId: world.id, sceneId: scene?.id, sourceTokenId: api.vision.getSource(),
      tokens: scene?.tokens, fog: scene?.fog };
  })()`;
  const statesBefore = await Promise.all(sessions.map(session => session.evaluate(recoveryStateExpression)));
  const disconnectedAt = performance.now();
  const shutdown = await stopServer(server); server = null;
  await new Promise(resolve => setTimeout(resolve, 3000));
  server = await launchServer({ port, mapDir });
  const reconnectedAt = await Promise.all(sessions.map(async session => {
    await retry(() => session.evaluate(`(() => { const status = document.querySelector('#app').rpgMapApp.multiplayer.getStatus();
      return status.connected === true && status.resuming === false && status.applyingRemote === false; })()`),
    `${session.name} reconnect`, 10_000);
    return performance.now() - disconnectedAt;
  }));
  const recoveredMs = performance.now() - disconnectedAt;
  const revisionsAfter = await Promise.all(sessions.map(session => session.evaluate(`document.querySelector('#app').rpgMapApp.multiplayer.getStatus().revision`)));
  const statesAfter = await Promise.all(sessions.map(session => session.evaluate(recoveryStateExpression)));
  const projectionMatches = statesBefore.map((value, index) => isDeepStrictEqual(value, statesAfter[index]));
  const projectionDifferences = statesBefore.map((before, index) => {
    const after = statesAfter[index];
    const beforeTokens = new Map((before.tokens || []).map(token => [token.id, token]));
    const afterTokens = new Map((after.tokens || []).map(token => [token.id, token]));
    const changedTokens = [...new Set([...beforeTokens.keys(), ...afterTokens.keys()])].flatMap(id => {
      const left = beforeTokens.get(id), right = afterTokens.get(id);
      if (isDeepStrictEqual(left, right)) return [];
      const fields = [...new Set([...Object.keys(left || {}), ...Object.keys(right || {})])]
        .filter(field => !isDeepStrictEqual(left?.[field], right?.[field]));
      return [{ id, fields }];
    });
    return { worldIdMatches: before.worldId === after.worldId, sceneIdMatches: before.sceneId === after.sceneId,
      sourceBefore: before.sourceTokenId, sourceAfter: after.sourceTokenId,
      fogMatches: isDeepStrictEqual(before.fog, after.fog), changedTokens };
  });
  const recovery = { outageDelayMs: 3000, recoveredMs, ...shutdown, startupMs: server.startupMs,
    reconnectedAt, revisionsBefore, revisionsAfter, synchronizationComplete: true, projectionMatches, projectionDifferences };
  const report = await completeBrowserBenchmarkReport(outputRoot, {
    version: packageJson.version, browser: browserName, headless, browserExecutable: browserExecutable(),
    packageRoot, build: buildInfo, mapPackage: server.mapPackage,
    fixture: { sessions: SESSION_COUNT, actors: ACTOR_COUNT, tokens: TOKEN_COUNT, viewport: '1920x1080' },
    fixturePreparation: { normalization: 'normalizeWorldV2 + projectWorldV2ToRuntimeState before import',
      actorCreatedAt: BROWSER_BENCHMARK_TIMESTAMP, actorUpdatedAt: BROWSER_BENCHMARK_TIMESTAMP,
      mapFingerprint: server.mapPackage.fingerprint, ruleset: { id: infiniteHorrorRuleset.id, version: infiniteHorrorRuleset.version } },
    diagnosticProfileSession: profileSessionIndex,
    phases, recovery, generatedAt: new Date().toISOString(),
  }, { runAudit: process.env.RPGMAP_BROWSER_BENCHMARK_ENVIRONMENT_AUDIT === '1'
    ? () => runIncrementalEnvironmentAudit((expression, timeout) => sessions[0].evaluate(expression, timeout),
      { mapDir, expectedMap: server.mapPackage, progressPath: path.join(outputRoot, 'incremental-environment-progress.json') }) : null });
  completedMeasurements = report;
  if (JSON.stringify(await benchmarkBuildInfo(root, packageRoot)) !== JSON.stringify(buildInfo)) {
    throw new Error('Browser benchmark candidate changed during measurement');
  }
  if (shouldAssert) {
    for (const phase of phases) validatePhase(phase);
    if (recoveredMs > 13_000) throw new Error(`Reconnect gate failed: ${recoveredMs}ms including the 3 second outage`);
    if (revisionsBefore.some((value, index) => value !== revisionsAfter[index])) {
      throw new Error(`Reconnect changed revision without an operation: ${JSON.stringify(recovery)}`);
    }
    if (projectionMatches.some(value => !value)) throw new Error(`Reconnect changed source, Tokens or Fog: ${JSON.stringify(recovery)}`);
  }
  for (const session of sessions) {
    if (session.failures.length || session.exceptions.length) {
      throw new Error(`${session.name} browser errors: ${JSON.stringify({ failures: session.failures, exceptions: session.exceptions })}`);
    }
  }
  const finalReport = await finishBrowserBenchmarkReport(outputRoot, report, { asserted: shouldAssert });
  console.log(JSON.stringify(finalReport, null, 2));
} catch (error) {
  benchmarkFailure = error;
  if (completedMeasurements) await finishBrowserBenchmarkReport(outputRoot, completedMeasurements, { error });
  throw error;
} finally {
  setupSocket?.close();
  const shutdown = await Promise.allSettled(sessions.map(session => session.close()));
  await stopServer(server);
  await rm(mapDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }).catch(() => {});
  const failures = shutdown.filter(result => result.status === 'rejected').map(result => result.reason);
  if (failures.length) {
    const error = new AggregateError(benchmarkFailure ? [benchmarkFailure, ...failures] : failures,
      'Browser benchmark shutdown failed');
    if (completedMeasurements) await finishBrowserBenchmarkReport(outputRoot, completedMeasurements,
      { error, stage: 'browser-shutdown' });
    throw error;
  }
}
