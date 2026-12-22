import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { installServerPackageFixtures } from './server-package-fixtures.mjs';
import { existsSync } from 'node:fs';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';

export const WAIT_MS = 60_000;
export const GM_SECRET = 'BENCHMARK-GM-SECRET';
export const JOIN_CODE = '246810';
export const benchmarkTmpRoot = path.resolve(String(process.env.RPGMAP_BENCHMARK_TMPDIR || '').trim() || tmpdir());

const decodedMessages = new WeakMap();
export function benchmarkMessage(event) {
  // Concurrent requests register separate predicates on the same socket. A
  // real client decodes each WebSocket message once, not once per predicate.
  // Keep timing the actual recipient events without multiplying JSON work.
  if (decodedMessages.has(event)) return decodedMessages.get(event);
  let message = null;
  try { message = JSON.parse(event.data); } catch { /* Ignore non-JSON frames. */ }
  decodedMessages.set(event, message);
  return message;
}

export function benchmarkPackagePaths(packageRoot) {
  const runtimeRelative = existsSync(path.join(packageRoot, 'server', 'VERSION.json')) ? 'server' : '';
  const runtimeDirectory = path.join(packageRoot, runtimeRelative);
  return { runtimeRelative, runtimeDirectory, serverPath: path.join(runtimeDirectory, 'server.mjs'), appDirectory: path.join(packageRoot, 'app') };
}

export async function installBrowserBenchmarkMap(root, mapDir, { archivePath = process.env.RPGMAP_BENCHMARK_MAP_PACKAGE } = {}) {
  const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
  const candidates = archivePath ? [path.resolve(archivePath)] : [
    path.join(root, 'artifact', 'content-packages', '北宋兰州城-1.2.0.rpgmap'),
    path.join(root, 'release', `RPGmap-v${version}`, 'Lanzhou-1.2.0.rpgmap'),
    path.join(root, 'artifact', `RPGmap-v${version}-验收`, '北宋兰州城-1.2.0.rpgmap'),
    path.join(root, 'release', `RPGmap-v${version}-验收`, '北宋兰州城-1.2.0.rpgmap'),
    path.join(root, 'artifact', 'content-packages', '北宋兰州城-1.1.5.rpgmap'),
    path.join(root, 'release', `RPGmap-v${version}`, 'Lanzhou-1.1.5.rpgmap'),
    path.join(root, 'artifact', `RPGmap-v${version}-验收`, '北宋兰州城-1.1.5.rpgmap'),
    path.join(root, 'release', `RPGmap-v${version}-验收`, '北宋兰州城-1.1.5.rpgmap'),
  ];
  const source = candidates.find(candidate => existsSync(candidate));
  if (!source) throw new Error('浏览器性能基准需要正式导出的兰州 .rpgmap；请先导出地图，或设置 RPGMAP_BENCHMARK_MAP_PACKAGE。');
  const bytes = await readFile(source);
  const store = await new MapPackageStore({ root: path.join(mapDir, 'packages', 'maps') }).initialize();
  const installed = await store.install(bytes);
  if (installed.id !== 'northern-song-lanzhou-1104' || !['1.1.5', '1.2.0'].includes(installed.version)) {
    throw new Error('浏览器性能基准要求兰州地图 northern-song-lanzhou-1104@1.2.0 (或兼容 1.1.5)。');
  }
  return { path: source, id: installed.id, version: installed.version, fingerprint: installed.fingerprint,
    sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
}

export async function benchmarkBuildInfo(root, packageRoot) {
  if (!packageRoot) return { sourceVersion: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version };
  const { runtimeDirectory, runtimeRelative } = benchmarkPackagePaths(packageRoot);
  const metadata = JSON.parse(await readFile(path.join(runtimeDirectory, 'VERSION.json'), 'utf8'));
  const fileHashes = {};
  // Both the server and the delivered browser code belong to the measured
  // build. Exclude map/ because it contains mutable user saves and jobs.
  const runtimeFiles = (await readdir(runtimeDirectory)).filter(file => file.endsWith('.mjs'))
    .map(file => runtimeRelative ? `${runtimeRelative}/${file}` : file).sort();
  const appFiles = [];
  async function collectAppFiles(relative) {
    const entries = await readdir(path.join(packageRoot, relative), { withFileTypes: true });
    for (const entry of entries) {
      const file = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await collectAppFiles(file);
      else if (entry.isFile()) appFiles.push(file);
    }
  }
  await collectAppFiles('app');
  for (const file of [...runtimeFiles, ...appFiles].sort()) {
    fileHashes[file] = createHash('sha256').update(await readFile(path.join(packageRoot, ...file.split('/')))).digest('hex');
  }
  return { metadata, fileHashes };
}

export class BenchmarkWebSocket {
  constructor(url) { this.socket = new WebSocket(url); }
  addEventListener(type, listener) { this.socket.addEventListener(type, listener); }
  removeEventListener(type, listener) { this.socket.removeEventListener(type, listener); }
  async open() {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error('WebSocket handshake timed out')); }, WAIT_MS);
      const cleanup = () => {
        clearTimeout(timer);
        this.removeEventListener('open', onOpen);
        this.removeEventListener('error', onError);
      };
      const onOpen = () => { cleanup(); resolve(); };
      const onError = event => { cleanup(); reject(event?.error || new Error('WebSocket handshake failed')); };
      this.addEventListener('open', onOpen);
      this.addEventListener('error', onError);
    });
  }
  send(message) { this.socket.send(JSON.stringify(message)); }
  close() { this.socket.close(); }
}

export function waitForMessage(socket, predicate, label = 'message', { operationId, timeoutMs = WAIT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(`${label} timed out`)); }, timeoutMs);
    const onMessage = event => {
      const message = benchmarkMessage(event);
      if (!message) return;
      if (message.type === 'error' || (operationId && message.operationId === operationId && message.type.endsWith('.denied'))) {
        cleanup();
        return reject(new Error(`${label} rejected: ${JSON.stringify(message)}`));
      }
      if (!predicate(message)) return;
      cleanup();
      resolve(message);
    };
    const onError = event => { cleanup(); reject(event?.error || new Error(`${label} failed`)); };
    const onClose = () => { cleanup(); reject(new Error(`${label} socket closed`)); };
    const cleanup = () => {
      clearTimeout(timer);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('error', onError);
      socket.removeEventListener('close', onClose);
    };
    socket.addEventListener('message', onMessage);
    socket.addEventListener('error', onError);
    socket.addEventListener('close', onClose);
  });
}

export async function startBenchmarkServer(root, { packageRoot = null, env = {}, nodeArgs = [], mapArchive = null } = {}) {
  const mapDir = await mkdtemp(path.join(benchmarkTmpRoot, 'rpgmap-lan-benchmark-'));
  const mapPackageEvidence = mapArchive ? await installBrowserBenchmarkMap(root, mapDir, { archivePath: mapArchive }) : null;
  if (!mapArchive) await installServerPackageFixtures(mapDir);
  const packagedPaths = packageRoot ? benchmarkPackagePaths(packageRoot) : null;
  const serverPath = packagedPaths?.serverPath || path.join(root, 'deployment', 'local-server', 'server.mjs');
  const child = spawn(process.execPath, [...nodeArgs, serverPath], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'test', RPGMAP_TEST_ALLOW_MISSING_ORIGIN: '1',
      RPGMAP_GM_SECRET: GM_SECRET, RPGMAP_JOIN_CODE: JOIN_CODE, RPGMAP_DATA_DIR: '', RPGMAP_MAP_DIR: mapDir, RPGMAP_PACKAGE_DATA_DIR: mapDir,
      RPGMAP_PUBLIC_DIR: packagedPaths?.appDirectory || mapDir, RPGMAP_STATIC_DIR: packagedPaths?.appDirectory || mapDir, PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => {
    stderr += chunk;
    if (process.argv.includes('--debug')) process.stderr.write(chunk);
  });
  try {
    const port = await new Promise((resolve, reject) => {
      let stdout = '';
      const timer = setTimeout(() => reject(new Error(`Server start timed out\n${stderr}`)), WAIT_MS);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        stdout += chunk;
        const match = stdout.match(/Local\s+: http:\/\/127\.0\.0\.1:(\d+)/);
        if (match) { clearTimeout(timer); resolve(Number(match[1])); }
      });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}\n${stderr}`)); });
    });
    return { child, mapDir, sockets: [], serverPath, mapPackageEvidence, httpUrl: `http://127.0.0.1:${port}`, wsUrl: `ws://127.0.0.1:${port}/ws`, stderr: () => stderr };
  } catch (error) {
    await stopBenchmarkServer({ child, mapDir });
    throw error;
  }
}

export async function stopBenchmarkServer(runtime) {
  for (const socket of runtime.sockets || []) socket.close();
  if (runtime.child.exitCode === null) {
    const exited = new Promise(resolve => runtime.child.once('exit', resolve));
    if (runtime.child.connected) runtime.child.send('rpgmap.shutdown');
    else runtime.child.kill('SIGTERM');
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3000))]);
    if (runtime.child.exitCode === null) { runtime.child.kill('SIGKILL'); await exited; }
  }
  // Delete only the absolute directory returned by this helper's mkdtemp.
  const relative = path.relative(benchmarkTmpRoot, path.resolve(runtime.mapDir));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !path.basename(relative).startsWith('rpgmap-lan-benchmark-')) {
    throw new Error(`Refusing to remove unexpected benchmark directory: ${runtime.mapDir}`);
  }
  await rm(runtime.mapDir, { recursive: true, force: true, maxRetries: 6 });
}

export async function connectBenchmarkClient(runtime, schemas, hello) {
  const socket = new BenchmarkWebSocket(runtime.wsUrl);
  await socket.open();
  runtime.sockets.push(socket);
  const welcome = waitForMessage(socket, message => message.type === 'welcome', 'welcome');
  socket.send({ type: 'hello', capabilities: { occlusion: 1 }, ...hello, ...schemas, joinCode: JOIN_CODE });
  return { socket, welcome: await welcome };
}

export function summarizeLatency(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const percentile = quantile => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * quantile) - 1)];
  return { count: sorted.length, medianMs: Number(percentile(0.5).toFixed(3)), p95Ms: Number(percentile(0.95).toFixed(3)) };
}

// The optional conflict retry models an explicit client re-submission of the
// same uncommitted intent. Keep the original clock across every denied attempt.
function measureDocumentBatchWithConflictRetry(sender, recipients, request, maximumRetries) {
  const operationId = request.operationId, startedAt = performance.now();
  const revisionConflicts = [], delivered = new Map(), sockets = [...new Set([sender, ...recipients])];
  let acknowledgement = null, finished = false, submitted = request;
  return new Promise((resolve, reject) => {
    const listeners = new Map();
    const cleanup = () => {
      clearTimeout(timer);
      for (const [socket, handlers] of listeners) {
        for (const [type, handler] of Object.entries(handlers)) socket.removeEventListener(type, handler);
      }
    };
    const fail = error => { if (!finished) { finished = true; cleanup(); reject(error); } };
    const finish = () => {
      if (finished || !acknowledgement || delivered.size !== new Set(recipients).size) return;
      finished = true; cleanup();
      const results = recipients.map(socket => delivered.get(socket));
      resolve({ ackMs: acknowledgement.ms, fanoutMs: Math.max(...results.map(item => item.ms)),
        ack: acknowledgement.message, messages: results.map(item => item.message),
        initialBaseRevision: request.baseRevision, retryCount: revisionConflicts.length, revisionConflicts });
    };
    const timer = setTimeout(() => fail(new Error(`${operationId} conflict retry timed out`)), WAIT_MS);
    for (const socket of sockets) {
      const onMessage = event => {
        const message = benchmarkMessage(event);
        if (!message || finished) return;
        if (message.type === 'error') return fail(new Error(`${operationId} failed after submission: ${JSON.stringify(message)}`));
        if (message.operationId !== operationId) return;
        if (socket === sender && message.type.endsWith('.denied')) {
          if (message.code !== 'revision_conflict' || revisionConflicts.length >= maximumRetries
            || !Number.isSafeInteger(message.revision) || message.revision <= submitted.baseRevision) {
            return fail(new Error(`${operationId} rejected: ${JSON.stringify(message)}`));
          }
          revisionConflicts.push({ revision: message.revision, elapsedMs: performance.now() - startedAt });
          submitted = { ...request, baseRevision: message.revision };
          // No attempt has committed. Preserve operation ID and intent so the
          // server's idempotency check can never apply a status/chat twice.
          queueMicrotask(() => {
            if (finished) return;
            try { sender.send(submitted); } catch (error) { fail(error); }
          });
          return;
        }
        if (socket === sender && message.type === 'document.batch.ack') {
          acknowledgement ||= { message, ms: performance.now() - startedAt };
        }
        if (recipients.includes(socket) && message.type === 'document.batch.committed' && !delivered.has(socket)) {
          delivered.set(socket, { message, ms: performance.now() - startedAt });
        }
        finish();
      };
      const onError = event => fail(event?.error || new Error(`${operationId} socket failed`));
      const onClose = () => fail(new Error(`${operationId} socket closed`));
      const handlers = { message: onMessage, error: onError, close: onClose };
      listeners.set(socket, handlers);
      for (const [type, handler] of Object.entries(handlers)) socket.addEventListener(type, handler);
    }
    try { sender.send(submitted); } catch (error) { fail(error); }
  });
}

export async function measureDocumentBatch(sender, recipients, request, { revisionConflictRetries = 0 } = {}) {
  if (!Number.isSafeInteger(revisionConflictRetries) || revisionConflictRetries < 0 || revisionConflictRetries > 10) {
    throw new Error('revisionConflictRetries must be an integer from 0 to 10');
  }
  if (revisionConflictRetries) return measureDocumentBatchWithConflictRetry(sender, recipients, request, revisionConflictRetries);
  const { operationId } = request;
  const startedAt = performance.now();
  const acknowledged = waitForMessage(sender, message => message.type === 'document.batch.ack'
    && message.operationId === operationId, `${operationId} ACK`, { operationId })
    .then(message => ({ message, ms: performance.now() - startedAt }));
  const delivered = recipients.map((socket, index) => waitForMessage(socket,
    message => message.type === 'document.batch.committed' && message.operationId === operationId,
    `${operationId} recipient ${index + 1}`, { operationId })
    .then(message => ({ message, ms: performance.now() - startedAt })));
  let rejectFailure;
  const failed = new Promise((resolve, reject) => { rejectFailure = reject; });
  const onFailure = event => {
    const message = benchmarkMessage(event);
    if (!message) return;
    if (message.type === 'error') rejectFailure(new Error(`${operationId} fanout failed after submission: ${JSON.stringify(message)}`));
  };
  sender.addEventListener('message', onFailure);
  try {
    sender.send(request);
    const [ack, messages] = await Promise.race([Promise.all([acknowledged, Promise.all(delivered)]), failed]);
    return { ackMs: ack.ms, fanoutMs: Math.max(...messages.map(item => item.ms)), ack: ack.message,
      messages: messages.map(item => item.message) };
  } finally { sender.removeEventListener('message', onFailure); }
}
