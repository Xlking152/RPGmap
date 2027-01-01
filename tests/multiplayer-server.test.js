import {bindMovementId, movementKind} from '../src/movement/operation-id.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createActorFromRulesetImport, createDefaultActor } from '../src/actor/index.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { INFINITE_HORROR_STATUS_DEFINITIONS } from '../src/rulesets/infinite-horror/statuses.js';
import { isFogCellExplored } from '../src/vision/fog.js';
import { WORLD_OPERATION_SCHEMA_VERSION, applyWorldOperationPatch } from '../src/world/operations.js';
import { applyDocumentChanges } from '../src/documents/changes.js';
import { STATUS_SCHEMA_VERSION } from '../src/status/model.js';
import { ACCESS_SCHEMA_VERSION } from '../src/permissions/model.js';
import { createWorldWal } from '../deployment/local-server/world-wal.mjs';
import { BUILT_IN_LANZHOU_MAP } from '../src/map-package/constants.js';
import { minimalReferencePackage } from '../maps/minimal/package.js';
import { createNavigationGrid, nearestWalkablePoint } from '../src/engine/navigation.js';
import { deriveSceneState } from '../src/engine/state.js';
import { installServerPackageFixtures } from '../scripts/server-package-fixtures.mjs';

// Construct the wire ID once, before attaching ACK and commit listeners.
function testOperationId(revision, nonce, type) {
  return movementKind([{type}]) === 'ordinary' ? bindMovementId(revision, nonce) : nonce;
}

const WEBSOCKET_WAIT_TIMEOUT_MS = 15_000;

function waitForMessage(ws, predicate, timeout = WEBSOCKET_WAIT_TIMEOUT_MS, label = 'matching WebSocket message') {
  return new Promise((resolve, reject) => {
    const recentMessages = [];
    const timer = setTimeout(() => {
      cleanup();
      const recent = recentMessages.length
        ? `\nRecent messages:\n${recentMessages.map(value => JSON.stringify(value)).join('\n')}`
        : '\nNo JSON messages were received while waiting.';
      reject(new Error(`${label} timeout after ${timeout}ms${recent}`));
    }, timeout);
    const handler = event => {
      let value;
      try { value = JSON.parse(String(event.data)); } catch { return; }
      recentMessages.push(value);
      if (recentMessages.length > 12) recentMessages.shift();
      if (!predicate(value)) return;
      cleanup();
      resolve(value);
    };
    function cleanup() {
      clearTimeout(timer);
      ws.removeEventListener('message', handler);
    }
    ws.addEventListener('message', handler);
  });
}

async function waitForJsonFile(filePath, predicate, timeout = 5000) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = JSON.parse(await readFile(filePath, 'utf8'));
      if (predicate(value)) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`JSON file did not reach expected state: ${filePath}${lastError ? ` (${lastError.message})` : ''}`);
}

async function waitForWalRecord(filePath, predicate, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const records = (await readFile(filePath, 'utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
      const match = records.find(predicate);
      if (match) return match;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`World WAL did not reach expected state: ${filePath}`);
}

async function waitForEmptyWal(filePath, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if ((await readFile(filePath, 'utf8')).trim() === '') return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`World WAL was not durably compacted: ${filePath}`);
}

async function openSocket(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('open timeout')), 5000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('websocket error')); }, { once: true });
  });
  return ws;
}

async function openAndHello(url, hello) {
  const ws = await openSocket(url);
  const welcomePromise = waitForMessage(ws, message => message.type === 'welcome');
  ws.send(JSON.stringify({
    type: 'hello', capabilities: { occlusion: 1 },
    operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
    statusSchema: STATUS_SCHEMA_VERSION,
    accessSchema: ACCESS_SCHEMA_VERSION,
    ...(hello.requestedRole === 'gm' ? { gmSecret: 'TEST-GM-SECRET' } : {}),
    ...hello,
  }));
  return { ws, welcome: await welcomePromise };
}

async function openAndClaim(url, { name, claimCode, visionSourceTokenId = null }) {
  const ws = await openSocket(url);
  const boundPromise = waitForMessage(ws, message => message.type === 'identity.bound');
  const welcomePromise = waitForMessage(ws, message => message.type === 'welcome');
  ws.send(JSON.stringify({
    type: 'hello', capabilities: { occlusion: 1 }, name, requestedRole: 'player', claimCode,
    operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
    statusSchema: STATUS_SCHEMA_VERSION,
    accessSchema: ACCESS_SCHEMA_VERSION,
    ...(visionSourceTokenId ? { visionSourceTokenId } : {}),
  }));
  const [bound, welcome] = await Promise.all([boundPromise, welcomePromise]);
  return { ws, bound, welcome };
}

async function startServer(extraEnv = {}, existingMapDir = null) {
  const mapDir = existingMapDir || await mkdtemp(path.join(tmpdir(), 'rpgmap-map-'));
  await installServerPackageFixtures(mapDir);
  const serverPath = fileURLToPath(new URL('../deployment/local-server/server.mjs', import.meta.url));
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, NODE_ENV: 'test', RPGMAP_TEST_ALLOW_MISSING_ORIGIN: '1', RPGMAP_VERIFY_PROJECTIONS: '1', RPGMAP_GM_SECRET: 'TEST-GM-SECRET', PORT: '0', RPGMAP_MAP_DIR: mapDir, RPGMAP_PACKAGE_DATA_DIR: mapDir, RPGMAP_PUBLIC_DIR: mapDir, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; if (process.env.RPGMAP_TEST_DEBUG === '1') process.stderr.write(chunk); });
  const port = await new Promise((resolve, reject) => {
    let stdout = '';
    const timer = setTimeout(() => reject(new Error('server start timeout\n' + stderr)), 5000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      stdout += chunk;
      const match = stdout.match(/Local\s+: http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`server exited ${code}\n${stderr}`));
    });
  });
  return { child, mapDir, url: `ws://127.0.0.1:${port}/ws`, httpUrl: `http://127.0.0.1:${port}` };
}

async function stopServer(runtime, { removeMap = true } = {}) {
  if (runtime.child.exitCode === null && runtime.child.signalCode === null) {
    const exited = new Promise(resolve => runtime.child.once('exit', resolve));
    if (runtime.shutdownRequested !== true) {
      runtime.shutdownRequested = true;
      if (runtime.child.connected) runtime.child.send('rpgmap.shutdown', () => {});
      else runtime.child.kill('SIGTERM');
    }
    const stopped = await Promise.race([
      exited.then(() => true),
      new Promise(resolve => setTimeout(() => resolve(false), 5_000)),
    ]);
    if (!stopped && runtime.child.exitCode === null && runtime.child.signalCode === null) {
      runtime.child.kill('SIGKILL');
      await Promise.race([
        exited,
        new Promise(resolve => setTimeout(resolve, 2_000)),
      ]);
    }
  }
  if (removeMap) await rm(runtime.mapDir, { recursive: true, force: true, maxRetries: 6 });
}

async function durableWorld(mapDir) {
  const snapshot = JSON.parse(await readFile(path.join(mapDir, 'world.json'), 'utf8'));
  const wal = createWorldWal({ filePath: path.join(mapDir, 'world.operations.ndjson'),
    applyPatch: (state, patch) => applyWorldOperationPatch(state, patch, { project: false }) });
  return wal.replay(snapshot, { repairTail: false });
}

async function waitForExplorationDrained(runtime, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await durableWorld(runtime.mapDir);
    if (!Object.keys(value.exploration?.jobs || {}).length) return value;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Durable exploration queue did not drain');
}

test('split parties isolate snapshots, private chat, duplicate token IDs, motion and reconnect replay', async () => {
  const runtime = await startServer({ RPGMAP_MCP_ENABLED:'1', RPGMAP_MCP_READONLY:'0', RPGMAP_MCP_SECRET:'test-party' });
  const clients = [];
  try {
    const gm = await openAndHello(runtime.url, { name:'GM', requestedRole:'gm' });
    clients.push(gm.ws);
    const state = initialTokenVisionWorld();
    const world = state.preferences.worldV2, home = world.scenes[0];
    home.mapPackage = { ...home.mapPackage, width:300, height:300, metersPerUnit:1 };
    home.tokens = [home.tokens[0]];
    const awayActor = rulesetActor({ id:'actor-b', name:'Hidden courier', type:'pc', partyId:'party-a' });
    world.actors[1] = awayActor;
    world.scenes.push({ ...clone(home), id:'away-vault', name:'Hidden vault',
      tokens:[accessToken({ id:'token-a', actor:awayActor, x:50, y:52 })] });
    state.preferences.entitySystem.actors = clone(world.actors);
    state.preferences.entitySystem.tokens = clone(home.tokens);
    const init = waitForMessage(gm.ws, msg => msg.type === 'world.snapshot' || msg.type === 'error');
    gm.ws.send(JSON.stringify({ type:'world.push', baseRevision:0, state, reason:'init' }));
    assert.equal((await init).revision,1);
    const claim = waitForMessage(gm.ws, msg => msg.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type:'access.user.create', name:'First', ownership:{ 'actor-a':'owner' } }));
    const a = await openAndClaim(runtime.url, { name:'First', claimCode:(await claim).claimCode, visionSourceTokenId:'token-a' });
    const b = await claimRosterPlayer(runtime, gm, 'Second', { ownership:{ 'actor-b':'owner' } });
    clients.push(a.ws,b.ws);
    const manage = async args => {
      const response = await fetch(runtime.httpUrl+'/mcp', { method:'POST', headers:{
        'Content-Type':'application/json', Authorization:'Bearer test-party' },
        body:JSON.stringify({jsonrpc:'2.0', id:1, method:'tools/call', params:{name:'manage_party',arguments:args}}) });
      const reply = await response.json();
      assert.ok(response.ok && reply.result && !reply.result.isError, JSON.stringify(reply));
      return JSON.parse(reply.result.content[0].text);
    };
    const list = await manage({action:'list'});
    assert.deepEqual(list.users, [{id:a.bound.userId,name:'First',online:true},{id:b.bound.userId,name:'Second',online:true}]);
    let revision = 1;
    async function commit(sender, operations) {
      const operationId = 'travel-' + revision;
      const ack = waitForMessage(sender.ws, msg => msg.operationId === operationId && /\.(ack|denied)$/.test(msg.type));
      sender.ws.send(JSON.stringify({ type:'world.operation', operationId, baseRevision:revision, operations }));
      const result = await ack;
      assert.equal(result.type,'world.operation.ack',JSON.stringify(result));
      revision = result.revision;
      return result;
    }
    const assign = (player, groupId, targetSceneId) => ({ type:'scene.party', payload:{
      action:'assign', groupId, targetSceneId, name:groupId, userIds:[player.bound.userId], tokenIds:[],
    } });
    const snapshot = player => waitForMessage(player.ws, msg => msg.type === 'audience.snapshot');
    const both = Promise.all([snapshot(a),snapshot(b)]);
    await commit(gm, [assign(a,'home-team',home.id), assign(b,'away-team','away-vault')]);
    const [first,second] = await both;
    assert.equal((await manage({action:'list'})).routing.groups[1].sceneId, 'away-vault');
    assert.equal(first.state.preferences.audienceVision.source.tokenId,'token-a');
    const concealed = /away-vault|away-team|Hidden vault|Hidden courier|only-second/;
    assert.doesNotMatch(JSON.stringify(first),concealed);
    assert.deepEqual(first.state.preferences.worldV2.sceneRouting.groups, [{ id:'home-team', name:'home-team', sceneId:home.id }]);
    assert.equal(second.state.preferences.worldV2.activeSceneId,'away-vault');
    assert.deepEqual(second.state.preferences.worldV2.scenes.map(s => s.id),['away-vault']);
    assert.equal(second.state.preferences.entitySystem.tokens[0].actorId,'actor-b');
    const packets = [];
    a.ws.addEventListener('message', e => packets.push(JSON.parse(e.data)));
    const say = (channel,text) => ({ type:'chat.append', payload:{ sceneId:'away-vault', channel,text } });
    await commit(b,[say('party','only-second-party'),say('scene','only-second-scene'),say('public','hello both')]);
    const projected = await requestWorldSnapshot(a.ws);
    assert.doesNotMatch(JSON.stringify([projected,packets]),concealed);
    assert.deepEqual(projected.state.preferences.chatSystem.messages.map(m => m.text),['hello both']);
    assert.equal((await requestWorldSnapshot(b.ws)).state.preferences.chatSystem.messages.length,3);
    const moved = waitForMessage(a.ws, msg => msg.type === 'document.batch.committed');
    const operationId = bindMovementId(revision, 'journey');
    const result = waitForMessage(b.ws, msg => msg.operationId === operationId && /\.(ack|denied)$/.test(msg.type));
    b.ws.send(JSON.stringify({ type:'document.batch', operationSchema:WORLD_OPERATION_SCHEMA_VERSION, operationId,
      baseRevision:revision, writes:[{ action:'update', intent:'token.move', document:{ type:'Token', id:'token-a',
        parent:{ type:'Scene', id:'away-vault' } }, data:{ sceneId:'away-vault', tokenId:'token-a', x:51, y:52, placement:'map' } }] }));
    const reply = await result;
    assert.equal(reply.type,'document.batch.ack',JSON.stringify(reply));
    revision = reply.revision;
    const change = await moved;
    assert.equal(change.motion,undefined);
    assert.doesNotMatch(JSON.stringify(change),concealed);
    assert.equal((await requestWorldSnapshot(a.ws)).state.preferences.entitySystem.tokens[0].x,10);
    const closed = new Promise(done => a.ws.addEventListener('close',done,{ once:true }));
    a.ws.close();
    await closed;
    const reconnect = { type:'hello', capabilities:{ occlusion:1 }, requestedRole:'player', name:'First',
      userId:a.bound.userId, authToken:a.bound.authToken, operationSchema:WORLD_OPERATION_SCHEMA_VERSION, visionSourceTokenId:'token-a',
      statusSchema:STATUS_SCHEMA_VERSION, accessSchema:ACCESS_SCHEMA_VERSION, resumeRevision:first.revision,
      audienceFingerprint:first.audienceFingerprint };
    const resumed = await openSocket(runtime.url);
    clients.push(resumed);
    const updates = [];
    resumed.addEventListener('message',e => updates.push(JSON.parse(e.data)));
    const complete = waitForMessage(resumed, msg => msg.type === 'resume.complete' || (msg.type === 'welcome' && !msg.resumeAccepted));
    resumed.send(JSON.stringify(reconnect));
    assert.equal((await complete).type,'resume.complete');
    assert.doesNotMatch(JSON.stringify(updates),concealed);
    assert.match(JSON.stringify(updates),/hello both/);
    assert.ok(!updates.some(update => update.motion));
    // The group made a round trip while offline. Equal endpoint fingerprints
    // cannot authorize either the intermediate Scene or its private messages.
    const gone = new Promise(done => resumed.addEventListener('close',done,{ once:true }));
    resumed.close();
    await gone;
    reconnect.resumeRevision = revision;
    await commit(gm,[assign(a,'home-team','away-vault')]);
    await commit(b,[say('scene','only-second-offline')]);
    await commit(gm,[assign(a,'home-team',home.id)]);
    const fresh = await openAndHello(runtime.url,reconnect);
    clients.push(fresh.ws);
    assert.equal(fresh.welcome.resumeAccepted,false);
    assert.doesNotMatch(JSON.stringify(fresh.welcome.world.state),concealed);
    assert.equal(fresh.welcome.world.revision,revision);
    const cleared = waitForMessage(fresh.ws, msg => msg.type === 'vision.source.ack');
    const switched = snapshot(fresh);
    await manage(assign(a,'home-team','away-vault').payload);
    assert.equal((await cleared).tokenId,null);
    assert.equal((await switched).state.preferences.audienceVision.source,null);
    await manage({action:'return',groupId:'home-team'});
    assert.equal((await manage({action:'list'})).routing.groups.length,1);
    await manage({action:'disband'});
    assert.equal((await manage({action:'list'})).routing,null);
  } finally {
    for (const socket of clients) socket.close();
    await stopServer(runtime);
  }
});

test('old clients are refused before receiving an occlusion World', async () => {
  const runtime = await startServer();
  try {
    const ws = await openSocket(runtime.url);
    const denied = waitForMessage(ws, value => value.type === 'error');
    ws.send(JSON.stringify({ type: 'hello', requestedRole: 'gm', gmSecret: 'TEST-GM-SECRET',
      operationSchema: WORLD_OPERATION_SCHEMA_VERSION, statusSchema: STATUS_SCHEMA_VERSION, accessSchema: ACCESS_SCHEMA_VERSION }));
    assert.equal((await denied).code, 'occlusion_capability_required');
    ws.close();
  } finally { await stopServer(runtime); }
});

test('confirmed large movement and private exploration survive an abrupt server crash without delaying other writes', async () => {
  let runtime = await startServer({ RPGMAP_TEST_PAUSE_EXPLORATION: '1' });
  const mapDir = runtime.mapDir;
  try {
    const gm = await openAndHello(runtime.url, { name: 'Queue GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld(), scene = state.preferences.worldV2.scenes[0];
    scene.mapPackage = { ...scene.mapPackage, width: 5000, height: 5000, metersPerUnit: 1 };
    scene.tokens.find(item => item.id === 'token-a').vision.rangeOverrideMeters = 1000;
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' })); await initialized;
    const claimPromise = waitForMessage(gm.ws, value => value.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Queue Player', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    const claim = await claimPromise;
    const player = await openAndClaim(runtime.url, { name: 'Queue Player', claimCode: claim.claimCode });
    const payloads = [];
    player.ws.addEventListener('message', event => { try { payloads.push(JSON.parse(String(event.data))); } catch {} });
    const sourceAck = waitForMessage(player.ws, value => value.type === 'vision.source.ack');
    player.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-a' }));
    assert.equal((await sourceAck).revision, 2);
    const started = performance.now();
    const moved = await sendWorldOperationsAndWait(player.ws, { type: 'world.operation', operationId: bindMovementId(2, 'crash-large-move'), baseRevision: 2,
      operations: [{ type: 'token.move', payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 435, y: 10 } }] });
    assert.equal(moved.ack.revision, 3);
    assert.ok(performance.now() - started < 1000, 'Movement acknowledgement waited for long exploration');
    assert.equal(moved.committed.changes.some(change => change.document.type === 'Fog'), false);
    const chatStarted = performance.now();
    const chat = await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'while-fog-pending', baseRevision: 3,
      operations: [{ type: 'chat.append', payload: { text: 'Other clients can still act' } }] });
    assert.equal(chat.ack.revision, 4);
    assert.ok(performance.now() - chatStarted < 1000, 'Another write was blocked by exploration');
    const durable = await durableWorld(mapDir);
    assert.equal(durable.state.preferences.worldV2.scenes[0].tokens.find(token => token.id === 'token-a').x, 435);
    assert.equal(Object.keys(durable.exploration.jobs).length, 2);
    assert.equal(durable.exploration.jobs[bindMovementId(2, 'crash-large-move') + ':0'].totalSamples, 171);
    assert.equal(JSON.stringify(payloads).includes('contextId'), false);
    assert.equal(JSON.stringify(payloads).includes('worldEpoch'), false);
    assert.equal(JSON.stringify(payloads).includes(bindMovementId(2, 'crash-large-move') + ':0'), false);
    assert.equal(Object.hasOwn(player.welcome.world, 'exploration'), false);
    const exited = new Promise(resolve => runtime.child.once('exit', resolve));
    runtime.child.kill('SIGKILL'); await exited;
    runtime = await startServer({}, mapDir);
    const resumed = await openAndHello(runtime.url, { name: 'Queue Recovered GM', requestedRole: 'gm' });
    const finished = await waitForExplorationDrained(runtime);
    assert.equal(Object.keys(finished.exploration.contexts).length, 0);
    const snapshot = await requestWorldSnapshot(resumed.ws);
    assert.equal(isFogCellExplored(snapshot.state.preferences.worldV2.scenes[0].fog, 'party-a', { x: 435, y: 10 }), true);
    assert.equal(snapshot.state.preferences.worldV2.scenes[0].tokens.find(token => token.id === 'token-a').x, 435);
    resumed.ws.close();
  } finally { await stopServer(runtime); }
});

test('an exploration Worker failure retains accepted jobs and does not block other clients before retrying', async () => {
  const runtime = await startServer();
  let gm;
  try {
    gm = await openAndHello(runtime.url, { name: 'Worker Recovery GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld(), scene = state.preferences.worldV2.scenes[0];
    scene.mapPackage = { ...scene.mapPackage, width: 5000, height: 5000, metersPerUnit: 1 };
    scene.tokens.find(item => item.id === 'token-a').vision.rangeOverrideMeters = 1000;
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' })); await initialized;
    const ack = waitForMessage(gm.ws, value => value.type === 'vision.source.ack');
    gm.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-a' })); await ack;
    const killed = new Promise(resolve => runtime.child.once('message', resolve));
    runtime.child.send('rpgmap.test.kill-exploration-worker');
    assert.equal((await killed).type, 'test.exploration-worker-killed');
    const retained = await durableWorld(runtime.mapDir);
    assert.ok(Object.keys(retained.exploration.jobs).length > 0, 'Worker exit removed uncommitted durable jobs');
    const started = performance.now();
    const chat = await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'during-worker-retry',
      baseRevision: retained.revision, operations: [{ type: 'chat.append', payload: { text: 'Reliable while Worker restarts' } }] });
    assert.ok(performance.now() - started < 1000, 'Worker retry blocked the authority transaction queue');
    assert.equal(chat.ack.revision, retained.revision + 1);
    const drained = await waitForExplorationDrained(runtime);
    assert.equal(Object.keys(drained.exploration.contexts).length, 0);
    assert.equal(isFogCellExplored(drained.state.preferences.worldV2.scenes[0].fog, 'party-a', { x: 10, y: 10 }), true);
  } finally { gm?.ws.close(); await stopServer(runtime); }
});

test('LAN trigger definitions stay GM-only during edit, duplicate ACK, player movement and reconnect', async () => {
  const runtime = await startServer({ RPGMAP_VERIFY_PROJECTIONS: '1', RPGMAP_TEST_PAUSE_EXPLORATION: '1' });
  let gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'Trigger GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld();
    const scene = state.preferences.worldV2.scenes[0];
    scene.mapPackage = { ...scene.mapPackage, width: 300, height: 300, metersPerUnit: 1 };
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await initialized;
    const claim = waitForMessage(gm.ws, value => value.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Trigger Player', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    player = await openAndClaim(runtime.url, { name: 'Trigger Player', claimCode: (await claim).claimCode });
    const secret = /private-gate|GM 隐藏陷阱|triggers|private-token/;
    const packets = [];
    player.ws.addEventListener('message', event => packets.push(String(event.data)));
    const trigger = { id: 'private-gate', name: 'GM 隐藏陷阱', enabled: true, mode: 'once',
      rect: { x1: 12, y1: 8, x2: 16, y2: 12 }, effects: [
        { type: 'handout', text: '密道开启' }, { type: 'sound', cue: 'chime' },
      ] };
    const message = { type: 'document.batch', operationSchema: WORLD_OPERATION_SCHEMA_VERSION, operationId: 'gm-zone-1', baseRevision: 1,
      writes: [{ action: 'update', document: { type: 'Scene', id: scene.id }, intent: 'scene.trigger',
        data: { sceneId: scene.id, action: 'upsert', trigger } }] };
    const reply = waitForMessage(gm.ws, value => value.operationId === message.operationId && /\.(ack|denied)$/.test(value.type));
    const change = waitForMessage(player.ws, value => value.operationId === message.operationId && value.type === 'document.batch.committed');
    gm.ws.send(JSON.stringify(message));
    const ack = await reply;
    assert.equal(ack.type, 'document.batch.ack', JSON.stringify(ack));
    assert.equal(ack.revision, 2);
    assert.doesNotMatch(JSON.stringify(await change), secret);
    const gmScene = (await requestWorldSnapshot(gm.ws)).state.preferences.worldV2.scenes[0];
    assert.equal(gmScene.triggers[0].id, trigger.id);
    const baseline = await requestWorldSnapshot(player.ws);
    assert.equal(baseline.state.preferences.worldV2.scenes[0].triggers, undefined);
    const forged = waitForMessage(player.ws, value => value.operationId === message.operationId && /\.(ack|denied)$/.test(value.type));
    player.ws.send(JSON.stringify(message));
    assert.equal((await forged).code, 'scene_trigger_gm_only');
    const repeated = waitForMessage(player.ws, value => value.operationId === message.operationId && value.type === 'world.operation.ack');
    player.ws.send(JSON.stringify({ type: 'world.operation', operationId: message.operationId, baseRevision: 2,
      operations: [{ type: 'chat.append', payload: { text: 'retry' } }] }));
    assert.deepEqual((await repeated).results, []);
    const denied = waitForMessage(player.ws, value => value.operationId === 'player-zone-1' && /\.(ack|denied)$/.test(value.type));
    player.ws.send(JSON.stringify({ type: 'world.operation', operationId: 'player-zone-1', baseRevision: 2,
      operations: [{ type: 'scene.trigger', payload: { sceneId: scene.id, action: 'delete', triggerId: trigger.id } }] }));
    assert.equal((await denied).code, 'scene_trigger_gm_only');
    const moved = await sendWorldOperationsAndWait(player.ws, { type: 'world.operation', operationId: bindMovementId(2, 'player-crossing'), baseRevision: 2,
      operations: [{ type: 'token.move', payload: { sceneId: scene.id, tokenId: 'token-a', placement: 'map', x: 14, y: 10 } }] });
    assert.equal(moved.ack.results[0].triggered, true);
    assert.equal(moved.ack.results[0].moveId, undefined);
    const updated = applyDocumentChanges(baseline.state, moved.committed.changes);
    const notices = updated.preferences.worldV2.scenes[0].triggerNotices;
    assert.ok(notices.some(notice => notice.text.includes('密道开启')));
    assert.ok(notices.some(notice => notice.cue === 'chime'));
    assert.doesNotMatch(packets.join('\n'), secret);
    const rejoin = waitForMessage(gm.ws, value => value.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Joining Player', ownership: {} }));
    const newcomer = await openAndClaim(runtime.url, { name: 'Joining Player', claimCode: (await rejoin).claimCode });
    try {
      assert.doesNotMatch(JSON.stringify(newcomer.welcome), secret);
      assert.doesNotMatch(JSON.stringify(await requestWorldSnapshot(newcomer.ws)), secret);
    } finally { newcomer.ws.close(); }
  } finally { gm?.ws.close(); player?.ws.close(); await stopServer(runtime); }
});

test('occlusion editing is GM-only, validates shape and Feature references, and replays tags with their shapes', async () => {
  let runtime = await startServer();
  const mapDir = runtime.mapDir;
  let gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'Occlusion GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld();
    state.preferences.worldV2.scenes[0].mapPackage = { id: BUILT_IN_LANZHOU_MAP.id, version: BUILT_IN_LANZHOU_MAP.version,
      width: 6000, height: 5000, metersPerUnit: 1 };
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' })); await initialized;
    const claimPromise = waitForMessage(gm.ws, value => value.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Occlusion Player', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    const claim = await claimPromise;
    player = await openAndClaim(runtime.url, { name: 'Occlusion Player', claimCode: claim.claimCode });
    const beforePush = await durableWorld(mapDir);
    const pushDenied = waitForMessage(player.ws, value => value.type === 'world.denied' && value.operationId === 'player-full-replace');
    player.ws.send(JSON.stringify({ type: 'world.push', operationId: 'player-full-replace', baseRevision: 1,
      state: { ...state, mapId: 'forged-map' }, reason: 'file-import:player' }));
    const replaced = await pushDenied;
    assert.equal(replaced.code, 'world_push_gm_only');
    assert.equal(JSON.stringify(replaced).includes('token-b2'), false, 'Denied Player full replacement leaked a hidden Token');
    assert.deepEqual(await durableWorld(mapDir), beforePush, 'Denied Player full replacement changed authoritative storage');
    const shape = { id: 'test-building-shape', kind: 'building', points: [[100, 100], [120, 100], [120, 120], [100, 120]],
      blockingHeightMeters: null, enabled: true };
    const playerDenied = waitForMessage(player.ws, value => value.type === 'world.operation.denied' && value.operationId === 'player-occlusion');
    player.ws.send(JSON.stringify({ type: 'world.operation', operationId: 'player-occlusion', baseRevision: 1,
      operations: [{ type: 'scene.occlusionShape.upsert', payload: { sceneId: 'scene-test', shape } }] }));
    assert.equal((await playerDenied).code, 'scene_occlusionShape_upsert_gm_only');
    const changed = await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'gm-occlusion', baseRevision: 1,
      operations: [{ type: 'scene.occlusionShape.upsert', payload: { sceneId: 'scene-test', shape } },
        { type: 'scene.featureState.patch', payload: { sceneId: 'scene-test', featureId: shape.id, patch: { vision: { occluder: false } } } }] });
    assert.equal(changed.ack.revision, 2);
    for (const [operationId, operation] of [
      ['missing-vision-feature', { type: 'scene.featureState.patch', payload: { sceneId: 'scene-test', featureId: 'unknown-feature', patch: { vision: { occluder: false } } } }],
      ['missing-door-host', { type: 'scene.occlusionShape.upsert', payload: { sceneId: 'scene-test', shape: { ...shape, id: 'orphan-door', kind: 'door', hostShapeId: 'unknown-building' } } }],
    ]) {
      const denied = waitForMessage(gm.ws, value => value.type === 'world.operation.denied' && value.operationId === operationId);
      gm.ws.send(JSON.stringify({ type: 'world.operation', operationId, baseRevision: 2, operations: [operation] }));
      assert.equal((await denied).code, 'invalid_reference');
    }
    assert.equal((await requestWorldSnapshot(gm.ws)).revision, 2);
    gm.ws.close(); gm = null; player.ws.close(); player = null;
    await stopServer(runtime, { removeMap: false }); runtime = await startServer({}, mapDir);
    const restored = await durableWorld(mapDir), scene = restored.state.preferences.worldV2.scenes[0];
    assert.equal(restored.revision, 2);
    assert.equal(scene.occlusionShapes[0].id, shape.id);
    assert.equal(scene.featureStates[shape.id].vision.occluder, false);
  } finally { gm?.ws.close(); player?.ws.close(); await stopServer(runtime); }
});

test('an observed hostile Actor becoming invisible removes its Tokens from incremental Player commits', async () => {
  const runtime = await startServer({ RPGMAP_TEST_PAUSE_EXPLORATION: '1' });
  let gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'Visibility GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld(), world = state.preferences.worldV2;
    const hostile = world.actors.find(item => item.id === 'actor-b');
    hostile.type = 'pc'; hostile.partyId = 'party-b';
    for (const token of world.scenes[0].tokens.filter(item => item.actorId === 'actor-b')) { token.actorLink = true; token.actorDelta = null; }
    state.preferences.entitySystem.actors = structuredClone(world.actors);
    state.preferences.entitySystem.tokens = structuredClone(world.scenes[0].tokens);
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' })); await initialized;
    const claimPromise = waitForMessage(gm.ws, value => value.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Visibility Player', defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner', 'actor-b': 'observer' } }));
    const claim = await claimPromise;
    player = await openAndClaim(runtime.url, { name: 'Visibility Player', claimCode: claim.claimCode, visionSourceTokenId: 'token-a' });
    const baseline = player.welcome.world.state;
    assert.ok(baseline.preferences.worldV2.scenes[0].tokens.some(item => item.id === 'token-b'));
    assert.equal(baseline.preferences.worldV2.actors.find(item => item.id === 'actor-b').audienceRestricted, undefined);
    const broadcast = waitForMessage(player.ws, value => value.type === 'world.operation.committed' && value.operationId === 'hostile-template-invisible');
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'hostile-template-invisible', baseRevision: 1,
      operations: [{ type: 'status.apply', payload: { scope: 'actor', targetId: 'actor-b', statusId: 'status-invisible' } }] });
    const committed = await broadcast;
    const projected = applyDocumentChanges(baseline, committed.changes);
    const fresh = await requestWorldSnapshot(player.ws);
    assert.equal(fresh.state.preferences.worldV2.scenes[0].tokens.some(item => item.id === 'token-b'), false);
    assert.deepEqual(projected.preferences.worldV2.scenes[0].tokens, fresh.state.preferences.worldV2.scenes[0].tokens);
  } finally { gm?.ws.close(); player?.ws.close(); await stopServer(runtime); }
});

test('batch Fog reset keeps only later movement, and feature exits and repositioning never explore a fabricated route', async () => {
  let runtime = await startServer({ RPGMAP_TEST_PAUSE_EXPLORATION: '1' });
  const mapDir = runtime.mapDir;
  let gm;
  try {
    gm = await openAndHello(runtime.url, { name: 'Ordered Fog GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld();
    state.preferences.worldV2.scenes[0].mapPackage = { id: minimalReferencePackage.id, version: minimalReferencePackage.version,
      width: 1000, height: 800, metersPerUnit: 1 };
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' })); await initialized;
    const source = waitForMessage(gm.ws, value => value.type === 'vision.source.ack');
    gm.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-a' })); await source;
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: bindMovementId(2, 'ordered-reset'), baseRevision: 2,
      operations: [{ type: 'token.move', payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 40, y: 10 } },
        { type: 'scene.fog.reset', payload: { sceneId: 'scene-test', partyId: 'party-a' } },
        { type: 'token.move', payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 70, y: 10 } }] });
    let durable = await durableWorld(mapDir);
    assert.deepEqual(Object.keys(durable.exploration.jobs), [bindMovementId(2, 'ordered-reset') + ':1']);
    assert.deepEqual(durable.exploration.jobs[bindMovementId(2, 'ordered-reset') + ':1'].path.map(point => point.x), [40, 70]);
    const stored = structuredClone((await requestWorldSnapshot(gm.ws)).state.preferences.worldV2.scenes[0].tokens.find(item => item.id === 'token-a'));
    Object.assign(stored, { placement: 'feature', featureId: 'demo-house', x: null, y: null });
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'enter-feature', baseRevision: 3,
      operations: [{ type: 'token.upsert', payload: { sceneId: 'scene-test', token: stored } }] });
    const navigation = createNavigationGrid(minimalReferencePackage, deriveSceneState([]), null, {
      appState: { preferences: { featureStates: {} } }, moverContext: { tokenId: 'token-a', elevationMeters: 0, diameterMeters: 1 } });
    const exit = nearestWalkablePoint(navigation, { x: 500, y: 470 }, 120);
    assert.ok(exit, 'Reference house has no safe exit');
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: bindMovementId(4, 'feature-exit'), baseRevision: 4,
      operations: [{ type: 'token.move', payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', ...exit } }] });
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: bindMovementId(5, 'teleport'), baseRevision: 5,
      operations: [{ type: 'token.reposition', payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 300, y: 10 } }] });
    const edited = structuredClone((await requestWorldSnapshot(gm.ws)).state.preferences.worldV2.scenes[0].tokens.find(item => item.id === 'token-a'));
    edited.x = 400;
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'gm-token-update', baseRevision: 6,
      operations: [{ type: 'token.upsert', payload: { sceneId: 'scene-test', token: edited } }] });
    durable = await durableWorld(mapDir);
    for (const id of [bindMovementId(4, 'feature-exit') + ':0', bindMovementId(5, 'teleport') + ':0', 'gm-token-update:0']) {
      assert.equal(durable.exploration.jobs[id].path.length, 1);
      assert.equal(durable.exploration.jobs[id].totalSamples, 1);
    }
    gm.ws.close(); gm = null; await stopServer(runtime, { removeMap: false }); runtime = await startServer({}, mapDir);
    const drained = await waitForExplorationDrained(runtime), fog = drained.state.preferences.worldV2.scenes[0].fog;
    for (const x of [40, 70, 300, 400]) assert.equal(isFogCellExplored(fog, 'party-a', { x, y: 10 }), true);
    // The navigation endpoint lies on the doorway boundary. Its 5m Fog cell
    // center remains behind the actual closed-door occluder, and must stay hidden.
    assert.equal(isFogCellExplored(fog, 'party-a', exit), false);
    for (const x of [0, 150, 250, 350]) assert.equal(isFogCellExplored(fog, 'party-a', { x, y: 10 }), false);
  } finally { gm?.ws.close(); await stopServer(runtime); }
});

test('mixed accepted paths retain their operation-time door geometry and perception statuses queue only needed circles', async () => {
  const runtime = await startServer({ RPGMAP_TEST_PAUSE_EXPLORATION: '1' });
  let gm;
  try {
    gm = await openAndHello(runtime.url, { name: 'Mixed Exploration GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld(), scene = state.preferences.worldV2.scenes[0];
    scene.occlusionShapes = [{ id: 'wall', kind: 'wall', points: [[100, 0], [110, 0], [110, 300], [100, 300]] },
      { id: 'door', kind: 'door', hostShapeId: 'wall', points: [[99, 40], [111, 40], [111, 60], [99, 60]] }];
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' })); await initialized;
    const source = waitForMessage(gm.ws, value => value.type === 'vision.source.ack');
    gm.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-a' })); await source;
    const mixed = await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: bindMovementId(2, 'mixed-door-path'), baseRevision: 2,
      operations: [
        { type: 'scene.featureState.patch', payload: { sceneId: scene.id, featureId: 'door', patch: { open: true } } },
        { type: 'token.move', payload: { sceneId: scene.id, tokenId: 'token-a', x: 80, y: 50 } },
        { type: 'scene.featureState.patch', payload: { sceneId: scene.id, featureId: 'door', patch: { open: false } } },
      ] });
    const durable = await durableWorld(runtime.mapDir);
    const movement = durable.exploration.jobs[bindMovementId(2, 'mixed-door-path') + ':1'], closed = durable.exploration.jobs[bindMovementId(2, 'mixed-door-path') + ':2'];
    assert.equal(movement.path.length, 2);
    assert.equal(movement.path[0].x, 10); assert.equal(movement.path[1].x, 80);
    assert.notEqual(movement.contextId, closed.contextId);
    assert.notDeepEqual(durable.exploration.contexts[movement.contextId].occluders,
      durable.exploration.contexts[closed.contextId].occluders);
    assert.equal(durable.state.preferences.worldV2.scenes[0].featureStates.door.open, false);
    const blinded = await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'blinded-circle', baseRevision: mixed.ack.revision,
      operations: [{ type: 'status.apply', payload: { scope: 'token', targetId: 'token-a', statusId: 'status-blinded' } }] });
    const statusQueue = await durableWorld(runtime.mapDir);
    assert.equal(statusQueue.exploration.jobs['blinded-circle:0'].path.length, 1);
    assert.equal(statusQueue.exploration.jobs[bindMovementId(2, 'mixed-door-path') + ':1'].contextId, movement.contextId);
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'burning-no-vision-circle', baseRevision: blinded.ack.revision,
      operations: [{ type: 'status.apply', payload: { scope: 'token', targetId: 'token-a', statusId: 'status-burning' } }] });
    assert.equal((await durableWorld(runtime.mapDir)).exploration.jobs['burning-no-vision-circle:0'], undefined);
  } finally { gm?.ws.close(); await stopServer(runtime); }
});

test('source and Scene switches retain confirmed paths and recover them only into their original Scene', async () => {
  let runtime = await startServer({ RPGMAP_TEST_PAUSE_EXPLORATION: '1' });
  const mapDir = runtime.mapDir;
  let gm;
  try {
    gm = await openAndHello(runtime.url, { name: 'Scene Queue GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld();
    const other = structuredClone(state.preferences.worldV2.scenes[0]);
    other.id = 'scene-other'; other.tokens = []; state.preferences.worldV2.scenes.push(other);
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' })); await initialized;
    let ack = waitForMessage(gm.ws, value => value.type === 'vision.source.ack');
    gm.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-a' })); await ack;
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: bindMovementId(2, 'before-scene-switch'), baseRevision: 2,
      operations: [{ type: 'token.move', payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 70, y: 10 } }] });
    ack = waitForMessage(gm.ws, value => value.type === 'vision.source.ack');
    gm.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: null })); await ack;
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'switch-active-scene', baseRevision: 3,
      operations: [{ type: 'scene.activate', payload: { sceneId: 'scene-other' } }] });
    const pending = await durableWorld(mapDir);
    assert.equal(Object.keys(pending.exploration.jobs).length, 2);
    assert.equal(pending.exploration.jobs[bindMovementId(2, 'before-scene-switch') + ':0'].sceneId, 'scene-test');
    gm.ws.close(); gm = null; await stopServer(runtime, { removeMap: false });
    runtime = await startServer({}, mapDir);
    const drained = await waitForExplorationDrained(runtime);
    assert.equal(drained.state.preferences.worldV2.activeSceneId, 'scene-other');
    const scenes = drained.state.preferences.worldV2.scenes;
    assert.equal(isFogCellExplored(scenes.find(item => item.id === 'scene-test').fog, 'party-a', { x: 70, y: 10 }), true);
    assert.deepEqual(scenes.find(item => item.id === 'scene-other').fog.exploredByParty, {});
  } finally { gm?.ws.close(); await stopServer(runtime); }
});

test('Fog reset during a running Worker discards its obsolete results and cannot restore hidden memory', async () => {
  const runtime = await startServer();
  let gm;
  try {
    gm = await openAndHello(runtime.url, { requestedRole: 'gm', name: 'Running Reset GM' });
    const state = initialTokenVisionWorld();
    state.preferences.worldV2.scenes[0].mapPackage = { ...state.preferences.worldV2.scenes[0].mapPackage,
      width: 5000, height: 5000, metersPerUnit: 1 };
    state.preferences.worldV2.scenes[0].tokens.find(item => item.id === 'token-a').vision.rangeOverrideMeters = 1000;
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' })); await initialized;
    const ack = waitForMessage(gm.ws, value => value.type === 'vision.source.ack');
    gm.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-a' })); await ack;
    const baseline = await waitForExplorationDrained(runtime);
    const moved = await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: bindMovementId(baseline.revision, 'move-before-running-reset'),
      baseRevision: baseline.revision, operations: [{ type: 'token.move', payload: { sceneId: 'scene-test',
        tokenId: 'token-a', placement: 'map', x: 4260, y: 10 } }] });
    assert.ok(Object.keys((await durableWorld(runtime.mapDir)).exploration.jobs).length > 0);
    // Background Fog can advance a revision while the test process is reading
    // the durable queue. Retry only this legitimate optimistic conflict; the
    // reset must still commit and invalidate the active Worker generation.
    let baseRevision = moved.ack.revision, reset;
    for (let attempt = 0; attempt < 5 && !reset; attempt += 1) {
      const operationId = `reset-running-worker-${attempt}`;
      const response = waitForMessage(gm.ws, value => value.operationId === operationId
        && ['world.operation.ack', 'world.operation.denied'].includes(value.type));
      gm.ws.send(JSON.stringify({ type: 'world.operation', operationId, baseRevision,
        operations: [{ type: 'scene.fog.reset', payload: { sceneId: 'scene-test', partyId: 'party-a' } }] }));
      const reply = await response;
      if (reply.type === 'world.operation.ack') reset = reply;
      else { assert.equal(reply.code, 'revision_conflict'); baseRevision = reply.revision; }
    }
    assert.ok(reset, 'Fog reset never acquired the current authoritative revision');
    await new Promise(resolve => setTimeout(resolve, 150));
    const durable = await durableWorld(runtime.mapDir);
    assert.equal(durable.revision, reset.revision);
    assert.deepEqual(durable.exploration.jobs, {});
    assert.deepEqual(durable.state.preferences.worldV2.scenes[0].fog.exploredByParty, {});
  } finally { gm?.ws.close(); await stopServer(runtime); }
});

test('Fog reset atomically cancels durable pending paths so a restart cannot restore hidden memory', async () => {
  let runtime = await startServer({ RPGMAP_TEST_PAUSE_EXPLORATION: '1' });
  const mapDir = runtime.mapDir;
  try {
    const gm = await openAndHello(runtime.url, { requestedRole: 'gm', name: 'Reset Queue GM' });
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialTokenVisionWorld(), reason: 'init' })); await initialized;
    const ack = waitForMessage(gm.ws, value => value.type === 'vision.source.ack');
    gm.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-a' })); await ack;
    assert.equal(Object.keys((await durableWorld(mapDir)).exploration.jobs).length, 1);
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'reset-pending', baseRevision: 2,
      operations: [{ type: 'scene.fog.reset', payload: { sceneId: 'scene-test', partyId: 'party-a' } }] });
    const reset = await durableWorld(mapDir);
    assert.equal(Object.keys(reset.exploration.jobs).length, 0);
    assert.equal(Object.keys(reset.exploration.contexts).length, 0);
    assert.equal(Object.values(reset.exploration.partyEpochs)[0], 1);
    gm.ws.close(); await stopServer(runtime, { removeMap: false });
    runtime = await startServer({}, mapDir);
    const recovered = await openAndHello(runtime.url, { requestedRole: 'gm', name: 'Reset Recovered GM' });
    assert.equal(recovered.welcome.world.state.preferences.worldV2.scenes[0].fog.exploredByParty['party-a'], undefined);
    assert.equal(Object.keys((await durableWorld(mapDir)).exploration.jobs).length, 0);
    recovered.ws.close();
  } finally { await stopServer(runtime); }
});

test('Local server graceful shutdown closes active sessions for immediate reconnect', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Shutdown GM', requestedRole: 'gm' });
    const closed = new Promise(resolve => gm.ws.addEventListener('close', resolve, { once: true }));
    const exited = new Promise(resolve => runtime.child.once('exit', resolve));
    runtime.shutdownRequested = true;
    runtime.child.send('rpgmap.shutdown', () => {});
    const event = await Promise.race([
      closed,
      new Promise((_, reject) => setTimeout(() => reject(new Error('graceful shutdown timeout')), 2000)),
    ]);
    assert.equal(event.code, 1012);
    await Promise.race([
      exited,
      new Promise((_, reject) => setTimeout(() => reject(new Error('server exit timeout')), 2000)),
    ]);
  } finally {
    await stopServer(runtime);
  }
});

test('Full World replacement refreshes the cached Access Actor catalog', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Replacement GM', requestedRole: 'gm' });
    const initial = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initial;

    const replacement = initialWorldV2();
    replacement.preferences.worldV2.actors[0].name = 'Replacement Actor';
    replacement.preferences.entitySystem.actors[0].name = 'Replacement Actor';
    const replaced = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 2);
    gm.ws.send(JSON.stringify({
      type: 'world.push', operationId: 'replacement-catalog', baseRevision: 1,
      state: replacement, reason: 'file-import:replacement-catalog',
    }));
    await replaced;

    const catalogPromise = waitForMessage(gm.ws, message => message.type === 'access.snapshot');
    gm.ws.send(JSON.stringify({ type: 'access.request' }));
    const catalog = await catalogPromise;
    assert.equal(catalog.actors.find(actor => actor.id === 'actor-a').name, 'Replacement Actor');
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

function initialWorld() {
  return {
    version: 2,
    mapId: 'test',
    characters: [
      { id: 'token-a', name: 'Alice', location: { type: 'map', x: 10, y: 10 }, visible: true },
      { id: 'token-b', name: 'Boss', location: { type: 'map', x: 20, y: 20 }, visible: true },
    ],
    preferences: {
      entitySystem: {
        schemaVersion: 1,
        actors: [
          { id: 'actor-a', name: 'Alice', runtime: { hp: 10 } },
          { id: 'actor-b', name: 'Boss', runtime: { hp: 20 } },
        ],
        tokens: [
          { id: 'token-a', characterId: 'token-a', actorId: 'actor-a' },
          { id: 'token-b', characterId: 'token-b', actorId: 'actor-b' },
        ],
      },
      combatSystem: { schemaVersion: 1, combat: null },
      chatSystem: { schemaVersion: 1, messages: [] },
    },
  };
}

function initialWorldV2() {
  const state = initialWorld();
  delete state.characters;
  state.preferences.entitySystem.schemaVersion = 3;
  const actors = structuredClone(state.preferences.entitySystem.actors);
  const tokens = state.preferences.entitySystem.tokens.map((token, index) => ({
    id: token.id,
    actorId: token.actorId,
    actorLink: true,
    actorDelta: null,
    diameterMeters: 1,
    rotation: 0,
    elevationMeters: 0,
    hidden: false,
    locked: false,
    showName: true,
    effects: [],
    x: 10 + index * 10,
    y: 10 + index * 10,
  }));
  state.preferences.entitySystem.tokens = structuredClone(tokens);
  state.preferences.entitySystem.statusDefinitions = structuredClone(INFINITE_HORROR_STATUS_DEFINITIONS);
  state.preferences.worldV2 = {
    schemaVersion: 2,
    id: 'world-test',
    name: 'Test World',
    ruleset: { id: 'infinite-horror', version: '1.1.0' },
    activeSceneId: 'scene-test',
    actors: structuredClone(actors),
    statusDefinitions: structuredClone(INFINITE_HORROR_STATUS_DEFINITIONS),
    scenes: [{
      id: 'scene-test',
      name: 'Test Scene',
      mapPackage: { id: 'test', version: '1' },
      tokens: tokens.map(token => ({
        ...structuredClone(token),
        placement: 'map',
        featureId: null,
      })),
      markers: [],
      attackAreas: [],
      sceneEvents: [],
      settings: { gridVisible: true },
    }],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  return state;
}

function rulesetActor({ id, name, type, partyId, health = 10, perception = null }) {
  return createActorFromRulesetImport({
    formName: 'Default',
    identity: { name },
    resources: { hp: { max: health }, stamina: { max: 5 }, willpower: { max: 5 } },
    attributes: perception === null ? [] : [{ id: 'perception', name: 'Perception', base: perception }],
    checks: { skills: [], saves: [] }, badStatuses: [],
    combat: { attacks: [], defenses: [] },
    tokenAppearance: { color: '#334455', scale: 1 },
    source: { type: 'manual' },
  }, {
    id, name, type, partyId, variantId: `${id}-form`, variantName: 'Default',
    ruleset: infiniteHorrorRuleset,
  });
}

function accessToken({ id, actor, x, y, visibility = 'public' }) {
  return {
    id, actorId: actor.id, actorLink: actor.type === 'pc',
    actorDelta: actor.type === 'pc' ? null : infiniteHorrorRuleset.actor.instances.createDelta(actor),
    placement: 'map', x, y, featureId: null,
    diameterMeters: 1, rotation: 0, elevationMeters: 0,
    controllerUserIds: [], visibility: { mode: visibility, userIds: [] },
    vision: { enabled: true, rangeOverrideMeters: null, overrideUserIds: [] },
    locked: false, showName: true, effects: [],
  };
}

function initialTokenVisionWorld() {
  const state = initialWorldV2();
  const pc = rulesetActor({
    id: 'actor-a', name: 'Scout', type: 'pc', partyId: 'party-a', health: 12, perception: 1,
  });
  pc.system.forms[0].detection = {
    configured: true,
    preciseRangeMeters: 10,
    vagueRangeMeters: 30,
    senses: {},
  };
  const npc = rulesetActor({
    id: 'actor-b', name: 'Hostile Template', type: 'npc', partyId: 'party-hostile', health: 20,
  });
  const tokens = [
    accessToken({ id: 'token-a', actor: pc, x: 10, y: 10, visibility: 'party' }),
    accessToken({ id: 'token-b', actor: npc, x: 20, y: 10, visibility: 'public' }),
    accessToken({ id: 'token-b2', actor: npc, x: 80, y: 80, visibility: 'gm' }),
  ];
  const world = state.preferences.worldV2;
  world.schemaVersion = 3;
  world.actors = [pc, npc];
  world.statusDefinitions = structuredClone(INFINITE_HORROR_STATUS_DEFINITIONS);
  world.scenes[0].tokens = tokens;
  world.scenes[0].featureStates = {};
  world.scenes[0].fog = { schemaVersion: 1, cellSizeMeters: 5, exploredByParty: {} };
  state.preferences.entitySystem = {
    schemaVersion: 3,
    actors: structuredClone(world.actors),
    tokens: structuredClone(tokens),
    statusDefinitions: structuredClone(world.statusDefinitions),
  };
  return state;
}

function clone(value) { return structuredClone(value); }

test('content HTTP credentials are bound to a live authenticated WebSocket session', async () => {
  const runtime = await startServer();
  const sockets = [];
  try {
    const gm = await openAndHello(runtime.url, { requestedRole: 'gm', name: 'GM' }); sockets.push(gm.ws);
    assert.match(gm.welcome.contentToken, /^[a-f0-9]{64}$/);
    assert.equal(gm.welcome.session.contentToken, undefined);
    const pending = await openAndHello(runtime.url, { requestedRole: 'player', name: 'Pending' }); sockets.push(pending.ws);
    assert.equal(pending.welcome.contentToken, null);
    const request = (headers = {}) => fetch(`${runtime.httpUrl}/api/content`, { headers });
    assert.equal((await request()).status, 401);
    const headers = { Authorization: `Bearer ${gm.welcome.contentToken}` };
    assert.equal((await request({ ...headers, Origin: 'http://hostile.example' })).status, 401);
    assert.equal((await request(headers)).status, 200);
    const closed = new Promise(resolve => gm.ws.addEventListener('close', resolve, { once: true }));
    gm.ws.close(); await closed;
    assert.equal((await request(headers)).status, 401);
  } finally { sockets.forEach(socket => socket.close()); await stopServer(runtime); }
});

test('LAN migrates inline images before startup, retains original bytes and does not repeat the upgrade', async () => {
  const mapDir = await mkdtemp(path.join(tmpdir(), 'rpgmap-inline-upgrade-'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOc8AAAAASUVORK5CYII=', 'base64');
  const state = initialWorldV2();
  state.preferences.worldV2.actors[0].img = `data:image/png;base64,${png.toString('base64')}`;
  state.preferences.worldV2.actors[0].notes = 'retain original notes';
  const original = JSON.stringify({ schemaVersion: 1, worldId: 'default', revision: 1, state });
  await writeFile(path.join(mapDir, 'world.json'), original);
  let runtime = await startServer({}, mapDir);
  try {
    const gm = await openAndHello(runtime.url, { requestedRole: 'gm', name: 'GM' });
    const snapshot = await requestWorldSnapshot(gm.ws);
    const actor = snapshot.state.preferences.worldV2.actors[0];
    assert.match(actor.img, /^asset:[a-f0-9]{64}$/);
    assert.equal(actor.notes, 'retain original notes');
    const request = await fetch(`${runtime.httpUrl}/api/content/${actor.img.slice(6)}`, { headers: { Authorization: `Bearer ${gm.welcome.contentToken}` } });
    assert.equal(request.status, 200);
    assert.deepEqual(Buffer.from(await request.arrayBuffer()), png);
    const backups = await readdir(path.join(mapDir, 'backups'));
    const checkpoint = backups.find(name => name.startsWith('upgrade-'));
    assert.equal(await readFile(path.join(mapDir, 'backups', checkpoint, 'before/world.json'), 'utf8'), original);
    const once = await readFile(path.join(mapDir, 'world.json'), 'utf8');
    gm.ws.close();
    await stopServer(runtime, { removeMap: false });
    runtime = await startServer({}, mapDir);
    assert.equal(await readFile(path.join(mapDir, 'world.json'), 'utf8'), once);
    assert.deepEqual(await readdir(path.join(mapDir, 'backups')), backups);
  } finally { await stopServer(runtime); }
});

test('LAN rejects damaged inline import without advancing revision or publishing partial content', async () => {
  const runtime = await startServer();
  const gm = await openAndHello(runtime.url, { requestedRole: 'gm', name: 'GM' });
  try {
    const state = initialWorldV2();
    state.preferences.worldV2.actors[0].img = 'data:image/png;base64,broken';
    const denied = waitForMessage(gm.ws, value => value.operationId === 'broken-image');
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, operationId: 'broken-image', state, reason: 'file-import:image' }));
    assert.equal((await denied).code, 'invalid_image_data_url');
    assert.equal((await (await fetch(`${runtime.httpUrl}/api/health`)).json()).world.initialized, false);
    assert.deepEqual(await readdir(path.join(runtime.mapDir, 'uploads')), []);
    assert.deepEqual(await readdir(path.join(runtime.mapDir, 'backups')), []);
    delete state.preferences.worldV2.actors[0].img;
    const accepted = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, operationId: 'valid-image', state, reason: 'file-import:image' }));
    await accepted;
  } finally { gm.ws.close(); await stopServer(runtime); }
});

test('a first GM push selects its own verified rule, rejects stale versions and initializes the matching catalogue', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name:'First', requestedRole:'gm' });
    const health = async () => (await (await fetch(runtime.httpUrl + '/api/health')).json()).world;
    const push = async (version) => {
      const state = initialWorldV2();
      const world = state.preferences.worldV2;
      world.ruleset = { id:'pf1e', version };
      world.actors = world.statusDefinitions = world.scenes[0].tokens = [];
      state.preferences.entitySystem = { schemaVersion:3, actors:[], statusDefinitions:[], tokens:[] };
      const answer = waitForMessage(gm.ws, m => m.type === 'world.snapshot' || m.type === 'error');
      gm.ws.send(JSON.stringify({type:'world.push', baseRevision:0, state, reason:'init'}));
      return answer;
    };
    assert.equal((await push('0.0.0')).code, 'ruleset_version_incompatible');
    assert.equal((await health()).initialized, false);
    assert.equal((await push('1.0.0')).revision, 1);
    assert.deepEqual((await health()).ruleset, {id:'pf1e',version:'1.0.0'});
    const { spells, actions } = await (await fetch(runtime.httpUrl + '/api/compendiums/pf1e-spell-index')).json();
    assert.equal(spells.length, 1749);
    assert.equal(actions.length, 128);
    gm.ws.close();
  } finally { await stopServer(runtime); }
});

test('health exposes only World bootstrap metadata for empty and initialized LAN state', async () => {
  const runtime = await startServer();
  try {
    const empty = await (await fetch(`${runtime.httpUrl}/api/health`)).json();
    assert.deepEqual(empty.world, {
      initialized: false,
      kind: 'empty',
      schemaVersion: null,
      worldId: 'default',
      name: null,
      activeSceneId: null,
      mapPackage: null,
      ruleset: null,
    });

    const gm = await openAndHello(runtime.url, { name: 'Bootstrap GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'bootstrap-init' }));
    await initialized;
    const health = await (await fetch(`${runtime.httpUrl}/api/health`)).json();
    assert.deepEqual(health.world, {
      initialized: true,
      kind: 'world-v2',
      schemaVersion: 4,
      worldId: 'world-test',
      name: 'Test World',
      activeSceneId: 'scene-test',
      mapPackage: { id: 'test', version: '1' },
      ruleset: { id: 'infinite-horror', version: '1.1.0' },
    });
    assert.equal(Object.hasOwn(health.world, 'state'), false);
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('health identifies a persisted pre-World SaveV2 as an explicit LAN legacy bootstrap', async () => {
  const mapDir = await mkdtemp(path.join(tmpdir(), 'rpgmap-legacy-bootstrap-'));
  await writeFile(path.join(mapDir, 'world.json'), JSON.stringify({
    schemaVersion: 1,
    worldId: 'default',
    revision: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    state: initialWorld(),
  }), 'utf8');
  const runtime = await startServer({}, mapDir);
  try {
    const health = await (await fetch(`${runtime.httpUrl}/api/health`)).json();
    assert.deepEqual(health.world, {
      initialized: true,
      kind: 'legacy',
      schemaVersion: null,
      worldId: 'default',
      name: null,
      activeSceneId: null,
      mapPackage: null,
      ruleset: null,
    });
  } finally {
    await stopServer(runtime);
  }
});

test('LAN startup migrates global Feature State once and backs up the original World', async () => {
  const mapDir = await mkdtemp(path.join(tmpdir(), 'rpgmap-feature-state-migration-'));
  const state = initialWorldV2();
  state.preferences.worldV2.scenes[0].featureStates = { gate: { open: true, custom: { source: 'scene' } } };
  state.preferences.featureStates = { gate: { open: true, custom: { source: 'scene', extension: 4 } } };
  await writeFile(path.join(mapDir, 'world.json'), JSON.stringify({
    schemaVersion: 1,
    worldId: 'default',
    revision: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    state,
  }), 'utf8');
  const runtime = await startServer({}, mapDir);
  try {
    const durable = JSON.parse(await readFile(path.join(mapDir, 'world.json'), 'utf8'));
    assert.equal(Object.hasOwn(durable.state.preferences, 'featureStates'), false);
    assert.equal(durable.state.preferences.worldV2.scenes[0].featureStates.gate.custom.extension, 4);
    const backups = await readdir(path.join(mapDir, 'backups'));
    const upgrade = backups.find(name => name.startsWith('upgrade-'));
    assert.ok(upgrade);
    const checkpoint = path.join(mapDir, 'backups', upgrade);
    const original = JSON.parse(await readFile(path.join(checkpoint, 'before', 'world.json'), 'utf8'));
    assert.deepEqual(original.state, state);
    const manifest = JSON.parse(await readFile(path.join(checkpoint, 'manifest.json'), 'utf8'));
    assert.deepEqual(manifest.before.map(record => record.path), ['world.json', 'users.json', 'world.operations.ndjson']);
    assert.equal(await readFile(path.join(mapDir, 'world.operations.ndjson'), 'utf8'), '');
  } finally {
    await stopServer(runtime);
  }
});

test('LAN replays old WAL semantics before migration and checkpoints all original files without repeat conversion', async () => {
  const mapDir = await mkdtemp(path.join(tmpdir(), 'rpgmap-wal-upgrade-'));
  const state = initialWorldV2();
  const snapshot = { schemaVersion: 1, worldId: 'default', revision: 1, updatedAt: null, state };
  const original = JSON.stringify(snapshot);
  await writeFile(path.join(mapDir, 'world.json'), original);
  const users = '{"schemaVersion":3,"users":[],"extension":{"retain":true}}';
  await writeFile(path.join(mapDir, 'users.json'), users);
  await mkdir(path.join(mapDir, 'uploads', 'content'), { recursive: true });
  await writeFile(path.join(mapDir, 'uploads', 'content', 'legacy.content'), 'retained dependency');
  const walFile = path.join(mapDir, 'world.operations.ndjson');
  const wal = createWorldWal({ filePath: walFile, applyPatch: state => state });
  const target = { ...state.preferences.worldV2.scenes[0].tokens[0], x: 44, hidden: true, extension: { newest: true } };
  await wal.append({ baseRevision: 1, revision: 2, operationId: 'legacy-durable-move', patch: {
    schemaVersion: 3, world: { scenes: { tokens: [{ sceneId: 'scene-test', upsert: [target], remove: [] }] } },
  }, results: [{ operationId: 'legacy-durable-move', revision: 2, results: [] }] });
  await appendFile(walFile, '{"torn":');
  const originalWal = await readFile(walFile);
  let runtime = await startServer({}, mapDir);
  try {
    const durable = JSON.parse(await readFile(path.join(mapDir, 'world.json'), 'utf8'));
    assert.equal(durable.revision, 2);
    assert.equal(durable.state.preferences.worldV2.schemaVersion, 4);
    const token = durable.state.preferences.worldV2.scenes[0].tokens[0];
    assert.equal(token.x, 44);
    assert.equal(token.visibility.mode, 'gm');
    assert.equal(Object.hasOwn(token, 'hidden'), false);
    assert.equal(token.extension.newest, true);
    assert.equal(durable.recentStatusOperations[0].operationId, 'legacy-durable-move');
    const backups = await readdir(path.join(mapDir, 'backups'));
    const checkpoint = path.join(mapDir, 'backups', backups.find(name => name.startsWith('upgrade-')), 'before');
    assert.equal(await readFile(path.join(checkpoint, 'world.json'), 'utf8'), original);
    assert.equal(await readFile(path.join(checkpoint, 'users.json'), 'utf8'), users);
    assert.deepEqual(await readFile(path.join(checkpoint, 'world.operations.ndjson')), originalWal);
    assert.equal(await readFile(path.join(checkpoint, 'uploads', 'content', 'legacy.content'), 'utf8'), 'retained dependency');
    await stopServer(runtime, { removeMap: false });
    runtime = await startServer({}, mapDir);
    assert.deepEqual(await readdir(path.join(mapDir, 'backups')), backups);
    assert.deepEqual(JSON.parse(await readFile(path.join(mapDir, 'world.json'), 'utf8')), durable);
  } finally { await stopServer(runtime); }
});

async function sendStatusAndWait(ws, message) {
  const operationId = message.operationId;
  const committedPromise = waitForMessage(ws, value =>
    value.type === 'world.operation.committed' && value.operationId === operationId, 1_000).catch(() => null);
  const ackPromise = waitForMessage(ws, value =>
    value.type === 'world.operation.ack' && value.operationId === operationId);
  const payload = structuredClone(message);
  delete payload.type;
  delete payload.operationId;
  delete payload.clientRevision;
  ws.send(JSON.stringify({
    type: 'world.operation',
    operationId,
    baseRevision: Number(message.clientRevision) || 0,
    operations: [{ type: message.type, payload }],
  }));
  const ack = await ackPromise;
  const committed = ack.duplicate ? null : await committedPromise;
  const snapshot = await requestWorldSnapshot(ws);
  return { snapshot, ack, committed };
}

async function sendWorldOperationsAndWait(ws, message) {
  const operationId = message.operationId;
  const committedPromise = waitForMessage(ws, value =>
    value.type === 'world.operation.committed' && value.operationId === operationId);
  const ackPromise = waitForMessage(ws, value =>
    value.type === 'world.operation.ack' && value.operationId === operationId);
  ws.send(JSON.stringify(message));
  const [committed, ack] = await Promise.all([committedPromise, ackPromise]);
  return { committed, ack };
}

async function requestWorldSnapshot(ws, reason = 'request') {
  const snapshotPromise = waitForMessage(ws, value => value.type === 'world.snapshot' && value.reason === reason);
  ws.send(JSON.stringify({ type: 'world.snapshot.request' }));
  return snapshotPromise;
}

test('LAN party lock stops player paths, then session-bound undo returns the party and rejects replay', async () => {
  const runtime = await startServer();
  let gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'Movement GM', requestedRole: 'gm' });
    const state = initialWorldV2();
    const scene = state.preferences.worldV2.scenes[0];
    scene.mapPackage = { id: BUILT_IN_LANZHOU_MAP.id, version: BUILT_IN_LANZHOU_MAP.version, width: 6000, height: 5000 };
    state.mapId = BUILT_IN_LANZHOU_MAP.id;
    scene.tokens.forEach((token, i) => { token.x = 3364 + i * 2; token.y = 1470; });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await initialized;
    const claimed = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Mover', defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner', 'actor-b': 'owner' } }));
    player = await openAndHello(runtime.url, { name: 'Mover', requestedRole: 'player', claimCode: (await claimed).claimCode });
    const message = (nonce, baseRevision, type, payload) => ({ type: 'world.operation', operationId: testOperationId(baseRevision, nonce, type), baseRevision,
      operations: [{ type, payload: { sceneId: scene.id, ...payload } }] });
    async function denied(value, code) {
      const pending = waitForMessage(player.ws, reply => reply.type === 'world.operation.denied' && reply.operationId === value.operationId);
      player.ws.send(JSON.stringify(value));
      const denial = await pending;
      assert.equal(denial.code, code);
      assert.equal(denial.revision, value.baseRevision);
    }
    const path = { tokenId: 'token-a', tokenIds: ['token-a', 'token-b'], method: 'drag',
      waypoints: [{ x: 3364, y: 1475 }, { x: 3367, y: 1475 }],
      expectedOrigins: { 'token-a': { x: 3364, y: 1470 }, 'token-b': { x: 3366, y: 1470 } } };
    await sendWorldOperationsAndWait(gm.ws, message('party-lock', 1, 'scene.settings.patch', { patch: { partyMovementLocked: true } }));
    assert.equal((await requestWorldSnapshot(player.ws)).state.preferences.worldV2.scenes[0].settings.partyMovementLocked, true);
    await denied(message('blocked-path', 2, 'token.movePath', path), 'party_movement_locked');
    await sendWorldOperationsAndWait(gm.ws, message('party-unlock', 2, 'scene.settings.patch', { patch: { partyMovementLocked: false } }));
    const { ack } = await sendWorldOperationsAndWait(player.ws, message('group-path', 3, 'token.movePath', path));
    const moveId = ack.results[0].moveId;
    assert.ok(moveId);
    const undo = { tokenId: 'token-a', moveId };
    await denied(message('bad-undo', 4, 'token.undoMove', { ...undo, moveId: 'wrong' }), 'movement_undo_stale');
    await sendWorldOperationsAndWait(player.ws, message('good-undo', 4, 'token.undoMove', undo));
    const restored = await requestWorldSnapshot(gm.ws);
    assert.deepEqual(restored.state.preferences.worldV2.scenes[0].tokens.map(token => [token.x, token.y]), [[3364, 1470], [3366, 1470]]);
    await denied(message('replay-undo', 5, 'token.undoMove', undo), 'movement_undo_stale');
  } finally {
    gm?.ws.close(); player?.ws.close();
    await stopServer(runtime);
  }
});

test('LAN validates closed gates and rolls back an entire group when one route hits a separate wall', async () => {
  const runtime = await startServer();
  let gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'Navigation GM', requestedRole: 'gm' });
    const state = initialWorldV2();
    const scene = state.preferences.worldV2.scenes[0];
    scene.mapPackage = { id: BUILT_IN_LANZHOU_MAP.id, version: BUILT_IN_LANZHOU_MAP.version, width: 6000, height: 5000 };
    scene.tokens[0].x = 3364;
    scene.tokens[1].x = 3420;
    for (const token of scene.tokens) token.y = 1470;
    const inactive = structuredClone(scene);
    inactive.id = 'scene-inactive';
    inactive.tokens[0].actorId = 'actor-b';
    state.preferences.worldV2.scenes.push(inactive);
    state.mapId = BUILT_IN_LANZHOU_MAP.id;
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await initialized;
    const claimed = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({
      type: 'access.user.create', name: 'Navigation Player', defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner', 'actor-b': 'owner' },
    }));
    player = await openAndHello(runtime.url, { name: 'Navigation Player', requestedRole: 'player', claimCode: (await claimed).claimCode });
    const move = (nonce, baseRevision, tokenIds = ['token-a']) => ({
      type: 'world.operation', operationId: bindMovementId(baseRevision, nonce), baseRevision, operations: [{
        type: 'token.movePath', payload: {
          sceneId: 'scene-test', tokenId: 'token-a', tokenIds, method: 'drag',
          waypoints: [{ x: 3364, y: 1630 }],
          expectedOrigins: { 'token-a': { x: 3364, y: 1470 }, 'token-b': { x: 3420, y: 1470 } },
        },
      }],
    });
    const reject = async (message, code = 'path_blocked') => {
      const pending = waitForMessage(player.ws, reply => reply.type === 'world.operation.denied' && reply.operationId === message.operationId);
      player.ws.send(JSON.stringify(message));
      const denied = await pending;
      assert.equal(denied.code, code);
      assert.equal(denied.revision, message.baseRevision);
      assert.equal(denied.state, undefined);
      assert.equal(denied.world, undefined);
    };
    await reject(move('closed-gate-route', 1));
    await reject({ type: 'world.operation', operationId: 'forged-scene-reset', baseRevision: 1,
      operations: [{ type: 'scene.reset', payload: { sceneId: scene.id } }] }, 'scene_reset_gm_only');
    const direct = { type: 'token.move', payload: { sceneId: scene.id, tokenId: 'token-a', placement: 'map', x: 3364, y: 1630 } };
    // Old and rebound IDs must fail before a normal move can be considered.
    await reject({ type: 'world.operation', operationId: 'v0-move', baseRevision: 1,
      operations: [direct] }, 'movement_revision_required');
    await reject({ type: 'world.operation', operationId: bindMovementId(0, 'prior-move'), baseRevision: 1,
      operations: [direct] }, 'movement_revision_mismatch');
    await reject({ type: 'world.operation', operationId: bindMovementId(1, 'closed-gate-legacy'), baseRevision: 1, operations: [direct] });
    await reject({ type: 'world.operation', operationId: bindMovementId(1, 'forged-reposition'), baseRevision: 1,
      operations: [{ ...direct, type: 'token.reposition' }] }, 'token_reposition_gm_only');
    await reject({ type: 'world.operation', operationId: bindMovementId(1, 'cross-scene-move'), baseRevision: 1,
      operations: [{ ...direct, payload: { ...direct.payload, sceneId: inactive.id } }] }, 'scene_not_active');
    const inactivePath = move('cross-scene-path', 1);
    inactivePath.operations[0].payload.sceneId = inactive.id;
    await reject(inactivePath, 'scene_not_active');
    // Both scenes have token-a. Ownership in the active scene must not
    // authorize an operation on its namesake or commit a partial batch.
    await reject({ type: 'world.operation', operationId: 'mixed-scene-runtime', baseRevision: 1, operations: [
      { type: 'chat.append', payload: { text: 'must roll back' } },
      { type: 'actor.runtime.perform', payload: {
        tokenId: 'token-a', sceneId: inactive.id, operation: { type: 'health.damage', amount: 1 },
      } },
    ] }, 'scene_not_active');
    await reject({ type: 'world.operation', operationId: 'cross-scene-access', baseRevision: 1, operations: [
      { type: 'token.access.patch', payload: {
        tokenId: 'token-a', sceneId: inactive.id, patch: { vision: { preciseRangeOverrideMeters: 12 } },
      } },
    ] }, 'scene_not_active');
    await reject({ type: 'world.operation', operationId: bindMovementId(1, 'forged-feature-entry'), baseRevision: 1,
      operations: [{ type: 'token.move', payload: { sceneId: scene.id, tokenId: 'token-a', placement: 'feature', featureId: 'gate-north' } }] }, 'feature_transition_forbidden');
    await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: 'open-navigation-gate', baseRevision: 1,
      operations: [{ type: 'scene.featureState.patch', payload: { sceneId: scene.id, featureId: 'gate-north', patch: { open: true } } }],
    });
    await reject(move('group-separate-wall', 2, ['token-a', 'token-b']));
    const unchanged = await requestWorldSnapshot(gm.ws);
    assert.equal(unchanged.revision, 2);
    assert.deepEqual(unchanged.state.preferences.worldV2.scenes[0].tokens.map(token => [token.x, token.y]), [[3364, 1470], [3420, 1470]]);
    const passed = await sendWorldOperationsAndWait(player.ws, move('open-gate-route', 2));
    assert.equal(passed.ack.revision, 3);
    const final = await requestWorldSnapshot(gm.ws);
    assert.deepEqual(final.state.preferences.worldV2.scenes[0].tokens.map(token => [token.x, token.y]), [[3364, 1630], [3420, 1470]]);
    const wal = await waitForWalRecord(path.join(runtime.mapDir, 'world.operations.ndjson'), record => record.revision === 3);
    assert.equal(wal.operationId, bindMovementId(2, 'open-gate-route'));
    const rooted = { type: 'status.apply', payload: { scope: 'token', targetId: 'token-a', statusId: 'status-rooted' } };
    await reject({ type: 'world.operation', operationId: bindMovementId(3, 'root-and-move'), baseRevision: 3,
      operations: [rooted, { ...direct, payload: { ...direct.payload, y: 1650 } }] }, 'status_movement_forbidden');
    assert.equal((await requestWorldSnapshot(gm.ws)).state.preferences.worldV2.scenes[0].tokens[0].effects.length, 0);
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: bindMovementId(3, 'gm-relocate'), baseRevision: 3,
      operations: [{ ...direct, type: 'token.reposition', payload: { ...direct.payload, y: 1470 } }] });
    const restored = await requestWorldSnapshot(gm.ws);
    assert.equal(restored.revision, 4);
    assert.equal(restored.state.preferences.worldV2.scenes[0].tokens[0].y, 1470);
    assert.deepEqual(restored.state.preferences.worldV2.scenes[1].tokens, unchanged.state.preferences.worldV2.scenes[1].tokens);
    await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId: 'gm-scene-reset', baseRevision: 4,
      operations: [{ type: 'scene.reset', payload: { sceneId: scene.id } }] });
    const reset = await requestWorldSnapshot(gm.ws);
    assert.deepEqual(reset.state.preferences.worldV2.scenes[0].tokens, []);
    assert.deepEqual(reset.state.preferences.worldV2.actors, restored.state.preferences.worldV2.actors);
    assert.deepEqual(reset.state.preferences.worldV2.scenes[1], restored.state.preferences.worldV2.scenes[1]);
    assert.deepEqual((await requestWorldSnapshot(player.ws)).state.preferences.worldV2.scenes[0].tokens, []);
    const resetWal = await waitForWalRecord(path.join(runtime.mapDir, 'world.operations.ndjson'), record => record.revision === 5);
    assert.equal(resetWal.operationId, 'gm-scene-reset');
  } finally {
    gm?.ws.close(); player?.ws.close();
    await stopServer(runtime);
  }
});

test('LAN library commits remain private, reject Player writes and replay indexes with their durable bodies', async () => {
  let runtime = await startServer(), gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'Library GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    const canonical = (await initialized).state.preferences.worldV2;
    const claim = waitForMessage(gm.ws, value => value.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Library Player', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    player = await openAndHello(runtime.url, { name: 'Library Player', requestedRole: 'player', claimCode: (await claim).claimCode });
    const body = { schemaVersion: 1, kind: 'actor-template', actor: createDefaultActor({ id: 'private-template', ruleset: infiniteHorrorRuleset }), ruleset: canonical.ruleset, statusDefinitions: [] };
    const uploaded = await fetch(`${runtime.httpUrl}/api/content`, { method: 'POST', headers: {
      Authorization: `Bearer ${gm.welcome.contentToken}`, 'Content-Type': 'application/vnd.rpgmap.actor-template+json',
    }, body: JSON.stringify(body) });
    assert.equal(uploaded.status, 201, await uploaded.clone().text());
    const content = await uploaded.json();
    const entry = { id: 'secret-library-entry', name: 'Private Library Title', type: 'pc', tags: [], archived: false,
      bodyRef: content.reference, ruleset: canonical.ruleset };
    const message = { type: 'document.batch', operationSchema: WORLD_OPERATION_SCHEMA_VERSION, operationId: 'library-create', baseRevision: 1,
      writes: [{ action: 'create', document: { type: 'World', id: canonical.id }, intent: 'world.library.upsert',
        data: { entry, expectedBodyRef: null, expectedEntry: null } }] };
    const ack = waitForMessage(gm.ws, value => value.type === 'document.batch.ack' && value.operationId === message.operationId);
    const change = waitForMessage(player.ws, value => value.type === 'document.batch.committed' && value.operationId === message.operationId);
    gm.ws.send(JSON.stringify(message));
    assert.equal((await ack).revision, 2);
    const playerChange = await change;
    assert.equal(playerChange.revision, 2); assert.deepEqual(playerChange.changes, []);
    for (const privateValue of [entry.id, entry.name, content.reference]) assert.equal(JSON.stringify(playerChange).includes(privateValue), false);
    const retryAck = waitForMessage(gm.ws, value => value.type === 'document.batch.ack' && value.operationId === message.operationId);
    gm.ws.send(JSON.stringify(message)); assert.equal((await retryAck).revision, 2);
    const denied = waitForMessage(player.ws, value => value.type === 'document.batch.denied' && value.operationId === 'forged-library');
    player.ws.send(JSON.stringify({ ...message, operationId: 'forged-library', baseRevision: 2 }));
    const rejected = await denied;
    assert.equal(rejected.code, 'world_library_upsert_gm_only');
    assert.equal(Object.hasOwn(rejected, 'state'), false);
    assert.equal(JSON.stringify(rejected).includes(entry.name), false);
    const snapshot = await requestWorldSnapshot(player.ws);
    assert.equal(snapshot.state.preferences.worldV2.templateLibrary, undefined);
    const owned = snapshot.state.preferences.worldV2.actors.find(actor => actor.id === 'actor-a');
    for (const [intent, data, code] of [
      ['actor.upsert', { actor: { ...owned, organization: { tags: ['forged'], archived: true } } }, 'actor_organization_gm_only'],
      ['actor.copy', { newActorId: 'forged-copy' }, 'actor_copy_gm_only'],
    ]) {
      const operationId = `deny-${intent}`;
      const response = waitForMessage(player.ws, value => value.type === 'document.batch.denied' && value.operationId === operationId);
      player.ws.send(JSON.stringify({ type: 'document.batch', operationSchema: WORLD_OPERATION_SCHEMA_VERSION, baseRevision: 2, operationId,
        writes: [{ action: 'update', document: { type: 'Actor', id: owned.id }, intent, data }] }));
      assert.equal((await response).code, code);
    }
    assert.equal((await fetch(`${runtime.httpUrl}/api/content/${content.id}`, { headers: { Authorization: `Bearer ${player.welcome.contentToken}` } })).status, 404);
    player.ws.close(); gm.ws.close();
    await stopServer(runtime, { removeMap: false });
    runtime = await startServer({}, runtime.mapDir);
    gm = await openAndHello(runtime.url, { name: 'Restored GM', requestedRole: 'gm' });
    const restored = await requestWorldSnapshot(gm.ws);
    assert.deepEqual(restored.state.preferences.worldV2.templateLibrary[entry.id], entry);
    assert.deepEqual(await (await fetch(`${runtime.httpUrl}/api/content/${content.id}`, { headers: { Authorization: `Bearer ${gm.welcome.contentToken}` } })).json(), body);
  } finally { player?.ws.close(); gm?.ws.close(); await stopServer(runtime); }
});

test('Document field edits revalidate ownership and compare field values at the current revision', async () => {
  const runtime = await startServer();
  let gm; let player;
  try {
    gm = await openAndHello(runtime.url, { name: 'Field GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initialized;
    const claim = waitForMessage(gm.ws, value => value.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Field Player', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    player = await openAndHello(runtime.url, { name: 'Field Player', requestedRole: 'player', claimCode: (await claim).claimCode });
    let revision = 1;
    async function submit(ws, operationId, actorId, changes, expected, code = null) {
      const response = waitForMessage(ws, value => value.type === (code ? 'document.batch.denied' : 'document.batch.ack') && value.operationId === operationId);
      const commit = code ? null : waitForMessage(ws, value => value.type === 'document.batch.committed' && value.operationId === operationId);
      ws.send(JSON.stringify({ type: 'document.batch', operationSchema: WORLD_OPERATION_SCHEMA_VERSION, operationId, baseRevision: revision, writes: [{ action: 'update', document: { type: 'Actor', id: actorId }, intent: 'actor.metadata.update', data: { changes, expected } }] }));
      const result = await response;
      if (code) {
        assert.equal(result.code, code); assert.equal(result.revision, revision);
        assert.equal(Object.hasOwn(result, 'state'), false);
      } else {
        const committed = await commit;
        assert.equal(committed.revision, ++revision);
        assert.equal(Object.hasOwn(committed, 'patch'), false);
        assert.deepEqual(committed.changes.find(change => change.document.type === 'Actor').changed.name, changes.name);
      }
    }
    const actorName = initialWorldV2().preferences.worldV2.actors[0].name;
    await submit(player.ws, 'owned-field', 'actor-a', { name: 'player edit' }, { name: actorName });
    await submit(gm.ws, 'concurrent-field', 'actor-a', { name: 'GM edit' }, { name: 'player edit' });
    await submit(player.ws, 'stale-field', 'actor-a', { name: 'stale overwrite' }, { name: 'player edit' }, 'document_field_conflict');
    await submit(player.ws, 'unowned-field', 'actor-b', { name: 'forged' }, { name: '' }, 'actor_not_owned');
    await submit(player.ws, 'classification-field', 'actor-a', { partyId: 'forged' }, { partyId: 'party-default' }, 'actor_classification_gm_only');
    await submit(player.ws, 'retry-field', 'actor-a', { name: 'explicit retry' }, { name: 'GM edit' });
  } finally { player?.ws.close(); gm?.ws.close(); await stopServer(runtime); }
});

function tokenRuntimeHealth(snapshot, tokenId) {
  const scene = snapshot.state.preferences.worldV2.scenes
    .find(item => item.id === snapshot.state.preferences.worldV2.activeSceneId);
  return scene.tokens.find(item => item.id === tokenId)?.actorDelta?.system?.runtime?.health || null;
}

test('generic World operations commit atomically, broadcast patches, and recover idempotently', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Operation GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    const initializedSnapshot = await initialized;

    const replacementDeniedPromise = waitForMessage(gm.ws, message =>
      message.type === 'world.denied' && message.operationId === 'ordinary-full-world-1');
    gm.ws.send(JSON.stringify({
      type: 'world.push', operationId: 'ordinary-full-world-1', baseRevision: 1,
      state: initializedSnapshot.state, reason: 'background-import-cache',
    }));
    const replacementDenied = await replacementDeniedPromise;
    assert.equal(replacementDenied.code, 'world_replace_explicit_only');
    assert.equal(replacementDenied.revision, 1);

    const actor = clone(initializedSnapshot.state.preferences.worldV2.actors[0]);
    actor.notes = 'updated through actor.upsert';
    const operation = {
      type: 'world.operation',
      operationId: bindMovementId(1, 'generic-batch-1'),
      baseRevision: 1,
      operations: [
        { type: 'actor.upsert', payload: { actor } },
        { type: 'token.move', payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 37, y: 41 } },
        { type: 'combat.replace', payload: { combatSystem: { schemaVersion: 1, combat: null } } },
      ],
    };
    const committed = await sendWorldOperationsAndWait(gm.ws, operation);
    assert.equal(committed.committed.baseRevision, 1);
    assert.equal(committed.committed.revision, 2);
    assert.equal(committed.ack.revision, 2);
    assert.equal(committed.ack.duplicate, false);
    assert.equal(Object.hasOwn(committed.committed, 'state'), false);
    assert.equal(Object.hasOwn(committed.committed, 'patch'), false);
    assert.equal(Object.hasOwn(committed.committed, 'changeSet'), false);
    assert.equal(committed.committed.changes.find(change => change.document.type === 'Actor').changed.notes, 'updated through actor.upsert');
    assert.equal(committed.committed.changes.find(change => change.document.type === 'Token').changed.x, 37);

    const requestedPromise = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.reason === 'request');
    gm.ws.send(JSON.stringify({ type: 'world.snapshot.request' }));
    const requested = await requestedPromise;
    assert.equal(requested.revision, 2);
    assert.equal(requested.state.preferences.worldV2.actors[0].notes, 'updated through actor.upsert');
    assert.equal(requested.state.preferences.worldV2.scenes[0].tokens[0].x, 37);
    assert.equal(requested.state.preferences.entitySystem.tokens[0].x, 37);

    const duplicateAckPromise = waitForMessage(gm.ws, message =>
      message.type === 'world.operation.ack' && message.operationId === operation.operationId && message.duplicate === true);
    gm.ws.send(JSON.stringify(operation));
    const duplicateAck = await duplicateAckPromise;
    assert.equal(duplicateAck.committedRevision, 2);
    const duplicateSnapshot = await requestWorldSnapshot(gm.ws);
    assert.equal(duplicateSnapshot.revision, 2);

    const stalePromise = waitForMessage(gm.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === 'generic-stale-1');
    gm.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'generic-stale-1', baseRevision: 1,
      operations: [{ type: 'world.rename', payload: { name: 'Stale name' } }],
    }));
    const stale = await stalePromise;
    assert.equal(stale.code, 'revision_conflict');
    assert.equal(stale.revision, 2);

    const status = await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: 'generic-status-1', baseRevision: 2,
      operations: [{
        type: 'status.apply',
        payload: { scope: 'actor', targetId: 'actor-a', statusId: 'status-rooted' },
      }],
    });
    assert.equal(status.committed.revision, 3);
    assert.equal(status.committed.changes.find(change => change.document.type === 'Actor').changed.effects[0].definitionId, 'status-rooted');

    const invalidPromise = waitForMessage(gm.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === 'generic-invalid-1');
    gm.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'generic-invalid-1', baseRevision: 3,
      operations: [{ type: 'actor.private-write', payload: {} }],
    }));
    const invalid = await invalidPromise;
    assert.equal(invalid.code, 'unknown_world_operation');
    assert.equal(invalid.revision, 3);

    const malformedPromise = waitForMessage(gm.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === bindMovementId(3, 'generic-malformed-1'));
    gm.ws.send(JSON.stringify({
      type: 'world.operation', operationId: bindMovementId(3, 'generic-malformed-1'), baseRevision: 3,
      operations: [{
        type: 'token.move', payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', y: 4 },
      }],
    }));
    const malformed = await malformedPromise;
    assert.equal(malformed.code, 'invalid_world_operation');
    assert.equal(malformed.revision, 3);

    const walRecord = await waitForWalRecord(path.join(runtime.mapDir, 'world.operations.ndjson'), value => value?.revision === 3);
    assert.equal(walRecord.operationId, 'generic-status-1');
    assert.match(walRecord.checksum, /^[0-9a-f]{64}$/);
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('generic World operations reuse Player ownership and status permission checks', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Permission GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initialized;

    const keyPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({
      type: 'access.user.create', name: 'Operation Player', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' },
    }));
    const key = await keyPromise;
    const player = await openAndHello(runtime.url, {
      name: 'Operation Player', requestedRole: 'player', claimCode: key.claimCode,
    });

    const moved = await sendWorldOperationsAndWait(player.ws, {
      type: 'world.operation', operationId: bindMovementId(1, 'player-owned-move-1'), baseRevision: 1,
      operations: [{
        type: 'token.move',
        payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 16, y: 18 },
      }],
    });
    assert.equal(moved.committed.revision, 2);
    assert.equal(moved.committed.changes.find(change => change.document.type === 'Token').changed.x, 16);

    const combat = await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: 'generic-combat-start-1', baseRevision: 2,
      operations: [{ type: 'combat.replace', payload: { combatSystem: {
        schemaVersion: 1,
        combat: {
          id: 'combat-generic', state: 'active', round: 1, turnIndex: 0,
          combatants: [
            { id: 'cb-b', tokenId: 'token-b', actorId: 'actor-b', initiative: 20, order: 0 },
            { id: 'cb-a', tokenId: 'token-a', actorId: 'actor-a', initiative: 10, order: 1 },
          ],
        },
      } } }],
    });
    assert.equal(combat.committed.revision, 3);

    const turnDeniedPromise = waitForMessage(player.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === bindMovementId(3, 'player-wrong-turn-1'));
    player.ws.send(JSON.stringify({
      type: 'world.operation', operationId: bindMovementId(3, 'player-wrong-turn-1'), baseRevision: 3,
      operations: [{
        type: 'token.move',
        payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 20, y: 22 },
      }],
    }));
    const turnDenied = await turnDeniedPromise;
    assert.equal(turnDenied.code, 'combat_turn_locked');
    assert.equal(turnDenied.revision, 3);

    const actorB = clone(initialWorldV2().preferences.worldV2.actors[1]);
    actorB.runtime.hp = 1;
    const unownedPromise = waitForMessage(player.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === 'player-unowned-1');
    player.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'player-unowned-1', baseRevision: 3,
      operations: [{ type: 'actor.upsert', payload: { actor: actorB } }],
    }));
    const unowned = await unownedPromise;
    assert.equal(unowned.code, 'actor_not_owned');
    assert.equal(unowned.revision, 3);

    const publicProfileDeniedPromise = waitForMessage(player.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === 'player-public-profile-1');
    player.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'player-public-profile-1', baseRevision: 3,
      operations: [{ type: 'actor.publicProfile.update', payload: {
        actorId: 'actor-a', publicProfile: { summary: 'forged public text' },
      } }],
    }));
    const publicProfileDenied = await publicProfileDeniedPromise;
    assert.equal(publicProfileDenied.code, 'actor_publicProfile_update_gm_only');
    assert.equal(publicProfileDenied.revision, 3);

    const playerStatus = await sendWorldOperationsAndWait(player.ws, {
      type: 'world.operation', operationId: 'player-status-generic-1', baseRevision: 3,
      operations: [{
        type: 'status.apply',
        payload: { scope: 'actor', targetId: 'actor-a', statusId: 'status-rooted' },
      }],
    });
    assert.equal(playerStatus.committed.revision, 4);
    assert.equal(playerStatus.committed.changes.find(change => change.document.type === 'Actor').changed.effects[0].definitionId, 'status-rooted');

    const featureStatePromise = waitForMessage(player.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === 'player-feature-state-1');
    player.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'player-feature-state-1', baseRevision: 4,
      operations: [{
        type: 'scene.featureState.patch',
        payload: { sceneId: 'scene-test', featureId: 'gate-a', patch: { open: true } },
      }],
    }));
    const deniedFeatureState = await featureStatePromise;
    assert.equal(deniedFeatureState.code, 'scene_feature_state_gm_only');
    assert.equal(deniedFeatureState.revision, 4);

    player.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('generic World operation idempotency survives a LAN server restart', async () => {
  let runtime = await startServer();
  const mapDir = runtime.mapDir;
  const operation = {
    type: 'world.operation', operationId: 'generic-restart-idempotency-1', baseRevision: 1,
    operations: [{ type: 'world.rename', payload: { name: 'Restart-safe World' } }],
  };
  try {
    const gm = await openAndHello(runtime.url, { name: 'Restart Operation GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initialized;
    const committed = await sendWorldOperationsAndWait(gm.ws, operation);
    assert.equal(committed.committed.revision, 2);
    assert.equal(committed.committed.changes.find(change => change.document.type === 'World').changed.name, 'Restart-safe World');
    gm.ws.close();

    await stopServer(runtime, { removeMap: false });
    runtime = await startServer({}, mapDir);
    const reconnected = await openAndHello(runtime.url, { name: 'Restart Operation GM', requestedRole: 'gm' });
    assert.equal(reconnected.welcome.world.revision, 2);
    assert.equal(reconnected.welcome.world.state.preferences.worldV2.name, 'Restart-safe World');

    const ackPromise = waitForMessage(reconnected.ws, message =>
      message.type === 'world.operation.ack' && message.operationId === operation.operationId);
    reconnected.ws.send(JSON.stringify({ ...operation, baseRevision: 2 }));
    const ack = await ackPromise;
    const snapshot = await requestWorldSnapshot(reconnected.ws);
    assert.equal(snapshot.revision, 2);
    assert.equal(snapshot.state.preferences.worldV2.name, 'Restart-safe World');
    assert.equal(ack.duplicate, true);
    assert.equal(ack.committedRevision, 2);
    reconnected.ws.close();
  } finally {
    await stopServer(runtime, { removeMap: true });
  }
});

test('LAN writes every revision to WAL and atomically compacts after 100 revisions', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Backup GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initialized;
    for (let index = 0; index < 98; index += 1) {
      await sendWorldOperationsAndWait(gm.ws, {
        type: 'world.operation', operationId: bindMovementId(index + 1, `backup-move-${index}`), baseRevision: index + 1,
        operations: [{ type: 'token.move', payload: {
          sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 10 + index, y: 10,
        } }],
      });
    }
    assert.deepEqual((await readdir(path.join(runtime.mapDir, 'backups'))).filter(name => name.startsWith('world.backup.')), []);
    await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: bindMovementId(99, 'backup-move-98'), baseRevision: 99,
      operations: [{ type: 'token.move', payload: {
        sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 40, y: 10,
      } }],
    });
    // ACK now confirms the WAL fsync. Maintenance publishes the complete
    // snapshot before its separate durable log truncation.
    const durable = await waitForJsonFile(path.join(runtime.mapDir, 'world.json'), value => value.revision === 100);
    await waitForEmptyWal(path.join(runtime.mapDir, 'world.operations.ndjson'));
    const backups = (await readdir(path.join(runtime.mapDir, 'backups'))).filter(name => name.startsWith('world.backup.'));
    assert.equal(backups.length, 1);
    assert.equal(durable.revision, 100);
    assert.equal(durable.state.preferences.worldV2.scenes[0].tokens.find(token => token.id === 'token-a').x, 40);
    assert.equal((await readFile(path.join(runtime.mapDir, 'world.operations.ndjson'), 'utf8')).trim(), '');
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('clearing shared chat preserves active combat and actor health in LAN World', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const state = initialWorldV2();
    state.preferences.entitySystem.actors[0].runtime.health = { mode: 'wound-track', wounds: { bashing: 2, lethal: 1, aggravated: 0 } };
    state.preferences.worldV2.actors[0].runtime.health = structuredClone(state.preferences.entitySystem.actors[0].runtime.health);
    state.preferences.combatSystem.combat = {
      id: 'combat-keep', state: 'active', round: 3, turnIndex: 1,
      combatants: [
        { id: 'cb-a', tokenId: 'token-a', actorId: 'actor-a', initiative: 12, order: 0 },
        { id: 'cb-b', tokenId: 'token-b', actorId: 'actor-b', initiative: 7, order: 1 },
      ],
    };
    state.preferences.chatSystem.messages.push({ id: 'log-1', type: 'combat', text: '旧战斗日志', createdAt: '2026-01-01T00:00:00.000Z' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await initialized;

    await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: 'chat-clear-1', baseRevision: 1,
      operations: [{ type: 'chat.clear', payload: {} }],
    });
    const cleared = await requestWorldSnapshot(gm.ws);
    assert.deepEqual(cleared.state.preferences.chatSystem.messages, []);
    assert.deepEqual(cleared.state.preferences.combatSystem.combat, state.preferences.combatSystem.combat);
    assert.deepEqual(cleared.state.preferences.entitySystem.actors[0].runtime.health, state.preferences.entitySystem.actors[0].runtime.health);
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('GM status protocol is authoritative, revisioned, durable, and idempotent', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Status GM', requestedRole: 'gm' });
    const state = initialWorldV2();
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await initialized;

    const keyPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Status Player', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    const keyMessage = await keyPromise;
    const player = await openAndHello(runtime.url, { name: 'Status Player', requestedRole: 'player', claimCode: keyMessage.claimCode });

    const playerDeniedPromise = waitForMessage(player.ws, message => message.type === 'world.operation.denied' && message.operationId === 'player-status-1');
    player.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'player-status-1', baseRevision: 1,
      operations: [{ type: 'status.apply', payload: {
        scope: 'actor', targetId: 'actor-b', statusId: 'status-rooted',
      } }],
    }));
    const playerDenied = await playerDeniedPromise;
    assert.equal(playerDenied.code, 'status_target_not_controlled');
    assert.equal(playerDenied.revision, 1);
    assert.equal(Object.hasOwn(playerDenied, 'state'), false);

    const invalidIdPromise = waitForMessage(gm.ws, message => message.type === 'world.operation.denied' && message.code === 'invalid_operation_id');
    gm.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'bad operation id', baseRevision: 1,
      operations: [{ type: 'status.apply', payload: {
        scope: 'actor', targetId: 'actor-a', statusId: 'status-rooted',
      } }],
    }));
    assert.equal((await invalidIdPromise).revision, 1);

    const definition = {
      id: 'status-focus', name: 'Focus', description: 'Stackable test status', icon: 'star',
      color: '#225588', category: 'buff', scopes: ['actor'], maxStacks: 5,
      changes: [], capabilities: {},
    };
    const stalePromise = waitForMessage(gm.ws, message => message.type === 'world.operation.denied' && message.operationId === 'definition-stale');
    gm.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'definition-stale', baseRevision: 0,
      operations: [{ type: 'status.definition.upsert', payload: { definition } }],
    }));
    const stale = await stalePromise;
    assert.equal(stale.code, 'revision_conflict');
    assert.equal(stale.revision, 1);

    const upsertMessage = {
      type: 'status.definition.upsert', operationId: 'definition-upsert-1', clientRevision: 1, definition,
    };
    const upsert = await sendStatusAndWait(gm.ws, upsertMessage);
    assert.equal(upsert.snapshot.revision, 2);
    assert.equal(upsert.committed.originSessionId, gm.welcome.session.id);
    assert.equal(upsert.snapshot.state.preferences.entitySystem.schemaVersion, STATUS_SCHEMA_VERSION);
    assert.equal(upsert.snapshot.state.preferences.entitySystem.statusDefinitions.some(item => item.id === 'status-focus'), true);
    assert.equal(upsert.ack.duplicate, false);

    const duplicate = await sendStatusAndWait(gm.ws, upsertMessage);
    assert.equal(duplicate.ack.duplicate, true);
    assert.equal(duplicate.ack.committedRevision, 2);
    assert.equal(duplicate.snapshot.revision, 2);
    assert.equal(duplicate.snapshot.reason, 'request');

    const forged = clone(upsert.snapshot.state);
    forged.preferences.entitySystem.actors[0].effects = [{
      id: 'forged-effect', definitionId: 'status-focus', stacks: 1, enabled: true,
    }];
    const forgedDeniedPromise = waitForMessage(player.ws, message => message.type === 'world.denied' && message.code === 'world_push_gm_only');
    player.ws.send(JSON.stringify({
      type: 'world.push', operationId: 'forged-world-status-1', baseRevision: 2, state: forged, reason: 'forged-status',
    }));
    const forgedDenied = await forgedDeniedPromise;
    assert.equal(forgedDenied.revision, 2);
    assert.equal(forgedDenied.operationId, 'forged-world-status-1');

    const applied = await sendStatusAndWait(gm.ws, {
      type: 'status.apply', operationId: 'status-apply-1', clientRevision: 2,
      scope: 'actor', targetId: 'actor-a', statusId: 'status-focus', stacks: 2,
    });
    assert.equal(applied.snapshot.revision, 3);
    assert.equal(applied.snapshot.state.preferences.entitySystem.actors[0].effects[0].stacks, 2);

    const stacked = await sendStatusAndWait(gm.ws, {
      type: 'status.setStacks', operationId: 'status-stacks-1', clientRevision: 3,
      scope: 'actor', targetId: 'actor-a', statusId: 'status-focus', stacks: 4,
      enabled: false, note: '等待解除',
    });
    assert.equal(stacked.snapshot.revision, 4);
    assert.equal(stacked.snapshot.state.preferences.entitySystem.actors[0].effects[0].stacks, 4);
    assert.equal(stacked.snapshot.state.preferences.entitySystem.actors[0].effects[0].enabled, false);
    assert.equal(stacked.snapshot.state.preferences.entitySystem.actors[0].effects[0].note, '等待解除');

    const batched = await sendStatusAndWait(gm.ws, {
      type: 'status.batch', operationId: 'status-batch-1', clientRevision: 4,
      operations: [
        { type: 'status.remove', scope: 'actor', targetId: 'actor-a', statusId: 'status-focus' },
        { type: 'status.apply', scope: 'token', targetId: 'token-a', statusId: 'status-spirit' },
      ],
    });
    assert.equal(batched.snapshot.revision, 5);
    assert.deepEqual(batched.snapshot.state.preferences.entitySystem.actors[0].effects, []);
    assert.equal(batched.snapshot.state.preferences.entitySystem.tokens[0].effects[0].definitionId, 'status-spirit');

    const removed = await sendStatusAndWait(gm.ws, {
      type: 'status.remove', operationId: 'status-remove-1', clientRevision: 5,
      scope: 'token', targetId: 'token-a', statusId: 'status-spirit',
    });
    assert.equal(removed.snapshot.revision, 6);
    assert.deepEqual(removed.snapshot.state.preferences.entitySystem.tokens[0].effects, []);

    const deleted = await sendStatusAndWait(gm.ws, {
      type: 'status.definition.delete', operationId: 'definition-delete-1', clientRevision: 6,
      definitionId: 'status-focus',
    });
    assert.equal(deleted.snapshot.revision, 7);
    assert.deepEqual(
      deleted.snapshot.state.preferences.entitySystem.statusDefinitions.map(item => item.id),
      INFINITE_HORROR_STATUS_DEFINITIONS.map(item => item.id),
    );

    const featureCommit = await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: bindMovementId(7, 'feature-world-1'), baseRevision: 7,
      operations: [
        { type: 'token.move', payload: { sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 42, y: 10 } },
        { type: 'status.apply', payload: { scope: 'actor', targetId: 'actor-a', statusId: 'status-rooted' } },
      ],
    });
    assert.equal(featureCommit.committed.originSessionId, gm.welcome.session.id);
    assert.equal(featureCommit.committed.revision, 8);
    assert.equal(featureCommit.committed.changes.find(change => change.document.type === 'Token').changed.x, 42);
    assert.equal(featureCommit.committed.changes.find(change => change.document.type === 'Actor').changed.effects[0].definitionId, 'status-rooted');

    const walRecord = await waitForWalRecord(path.join(runtime.mapDir, 'world.operations.ndjson'), value => value?.revision === 8);
    assert.equal(walRecord.operationId, bindMovementId(7, 'feature-world-1'));
    assert.match(walRecord.checksum, /^[0-9a-f]{64}$/);

    player.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('LAN Status V4 import is atomic and returns every conflicting definition ID', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Import GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initialized;

    const custom = {
      id: 'status-imported', name: 'Imported', category: 'neutral', scopes: ['actor'], maxStacks: 1,
      changes: [], capabilities: {}, defaultDuration: { unit: 'turns', value: 2 },
    };
    const deniedPromise = waitForMessage(gm.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === 'status-import-conflict');
    gm.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'status-import-conflict', baseRevision: 1,
      operations: [{ type: 'status.definition.import', payload: {
        statusSchemaVersion: STATUS_SCHEMA_VERSION,
        definitions: [custom, { ...custom }, {
          ...custom, id: 'status-rooted', name: 'Forged built-in replacement',
        }],
      } }],
    }));
    const denied = await deniedPromise;
    assert.equal(denied.code, 'status_definition_conflict');
    assert.deepEqual(new Set(denied.conflictIds), new Set(['status-imported', 'status-rooted']));
    assert.equal(denied.revision, 1);
    const unchanged = await requestWorldSnapshot(gm.ws);
    assert.equal(unchanged.state.preferences.entitySystem.statusDefinitions.some(item => item.id === custom.id), false);

    const committed = await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: 'status-import-ok', baseRevision: 1,
      operations: [{ type: 'status.definition.import', payload: {
        statusSchemaVersion: STATUS_SCHEMA_VERSION, definitions: [custom],
      } }],
    });
    assert.equal(committed.committed.revision, 2);
    const imported = await requestWorldSnapshot(gm.ws);
    assert.equal(imported.state.preferences.entitySystem.statusDefinitions.some(item => item.id === custom.id), true);
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('failed status persistence does not advance revision, broadcast, or consume idempotency key', async () => {
  let runtime = await startServer();
  const mapDir = runtime.mapDir;
  try {
    const gm = await openAndHello(runtime.url, { name: 'Status GM', requestedRole: 'gm' });
    const state = initialWorldV2();
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await initialized;

    const walFile = path.join(runtime.mapDir, 'world.operations.ndjson');
    await rm(walFile, { force: true });
    await mkdir(walFile);

    const message = {
      type: 'status.apply', operationId: 'status-persist-retry', clientRevision: 1,
      scope: 'actor', targetId: 'actor-a', statusId: 'status-rooted',
    };
    const deniedPromise = waitForMessage(gm.ws, value => value.type === 'world.operation.denied' && value.operationId === message.operationId);
    const forbiddenSnapshot = assert.rejects(
      waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.operationId === message.operationId, 500),
      /message timeout/,
    );
    gm.ws.send(JSON.stringify({
      type: 'world.operation', operationId: message.operationId, baseRevision: message.clientRevision,
      operations: [{ type: message.type, payload: {
        scope: message.scope, targetId: message.targetId, statusId: message.statusId,
      } }],
    }));
    const denied = await deniedPromise;
    assert.equal(denied.code, 'persist_failed');
    assert.equal(denied.revision, 1);
    assert.equal(Object.hasOwn(denied, 'state'), false);
    await forbiddenSnapshot;

    assert.equal((await fetch(`${runtime.httpUrl}/api/health`)).status, 503);
    // An uncertain append failure pauses writes until validated replay. Once
    // the filesystem is repaired, restart and retry the unconsumed key.
    gm.ws.close();
    await stopServer(runtime, { removeMap: false });
    await rm(walFile, { recursive: true, force: true });
    runtime = await startServer({}, mapDir);
    const recovered = await openAndHello(runtime.url, { name: 'Recovered GM', requestedRole: 'gm' });
    assert.equal(recovered.welcome.world.revision, 1);
    const retried = await sendStatusAndWait(recovered.ws, message);
    assert.equal(retried.ack.duplicate, false);
    assert.equal(retried.snapshot.revision, 2);
    assert.equal(retried.snapshot.state.preferences.entitySystem.actors[0].effects[0].definitionId, 'status-rooted');

    recovered.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('status operation idempotency survives a LAN server restart', async () => {
  let runtime = await startServer();
  const mapDir = runtime.mapDir;
  try {
    const gm = await openAndHello(runtime.url, { name: 'Restart GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initialized;

    const operation = {
      type: 'status.apply', operationId: 'restart-idempotency-1', clientRevision: 1,
      scope: 'actor', targetId: 'actor-a', statusId: 'status-rooted',
    };
    const committed = await sendStatusAndWait(gm.ws, operation);
    assert.equal(committed.snapshot.revision, 2);
    assert.equal(committed.snapshot.state.preferences.entitySystem.actors[0].effects[0].stacks, 1);
    gm.ws.close();

    await stopServer(runtime, { removeMap: false });
    runtime = await startServer({}, mapDir);
    const reconnected = await openAndHello(runtime.url, { name: 'Restart GM', requestedRole: 'gm' });
    assert.equal(reconnected.welcome.world.revision, 2);
    assert.equal(reconnected.welcome.world.state.preferences.entitySystem.actors[0].effects[0].stacks, 1);

    const duplicate = await sendStatusAndWait(reconnected.ws, { ...operation, clientRevision: 2 });
    assert.equal(duplicate.ack.duplicate, true);
    assert.equal(duplicate.ack.committedRevision, 2);
    assert.equal(duplicate.snapshot.revision, 2);
    assert.equal(duplicate.snapshot.state.preferences.entitySystem.actors[0].effects[0].stacks, 1);
    reconnected.ws.close();
  } finally {
    await stopServer(runtime, { removeMap: true });
  }
});

test('GM approves Player identity; controlled Token operations succeed while unowned and combat-locked operations fail', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'GM Tester', requestedRole: 'gm' });
    assert.equal(gm.welcome.session.role, 'gm');

    const state1 = initialWorldV2();
    // A positive combat move requires a ruleset with an action budget.
    const world = state1.preferences.worldV2;
    world.ruleset = { id: pf1eRuleset.id, version: pf1eRuleset.version };
    world.actors = world.actors.map(({id, name}) => createDefaultActor({id, name, ruleset: pf1eRuleset}));
    world.statusDefinitions = [];
    Object.assign(state1.preferences.entitySystem, {actors: world.actors, statusDefinitions: []});
    const initSnapshot = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: state1, reason: 'gm-init' }));
    await initSnapshot;

    const pendingNotice = waitForMessage(gm.ws, message => message.type === 'access.snapshot' && message.pending?.some(item => item.name === 'Alice Player'));
    const player = await openAndHello(runtime.url, { name: 'Alice Player', requestedRole: 'player' });
    assert.equal(player.welcome.identity.status, 'pending');
    assert.equal(player.welcome.world.state, null);
    const accessWithPending = await pendingNotice;
    const pending = accessWithPending.pending.find(item => item.name === 'Alice Player');
    assert.ok(pending?.id);

    const boundPromise = waitForMessage(player.ws, message => message.type === 'identity.bound');
    const activeWelcomePromise = waitForMessage(player.ws, message => message.type === 'welcome' && message.identity?.status === 'active');
    gm.ws.send(JSON.stringify({
      type: 'access.user.approve',
      sessionId: pending.id,
      name: 'Alice Player',
      defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner' },
    }));
    const bound = await boundPromise;
    const activeWelcome = await activeWelcomePromise;
    assert.match(bound.userId, /^[0-9a-f-]{36}$/i);
    assert.match(bound.authToken, /^[0-9A-F]{16}$/);
    assert.equal(activeWelcome.permissions.defaultActorId, 'actor-a');
    assert.deepEqual(activeWelcome.permissions.actorOwnerIds, ['actor-a']);
    assert.equal(activeWelcome.world.revision, 1);

    const owned = await sendWorldOperationsAndWait(player.ws, {
      type: 'world.operation', operationId: bindMovementId(1, 'owned-move-1'), baseRevision: 1,
      operations: [{ type: 'token.move', payload: {
        sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 12, y: 11,
      } }],
    });
    assert.equal(owned.committed.revision, 2);

    const unownedDenied = waitForMessage(player.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === bindMovementId(2, 'unowned-move-1'));
    player.ws.send(JSON.stringify({
      type: 'world.operation', operationId: bindMovementId(2, 'unowned-move-1'), baseRevision: 2,
      operations: [{ type: 'token.move', payload: {
        sceneId: 'scene-test', tokenId: 'token-b', placement: 'map', x: 19, y: 20,
      } }],
    }));
    const denied = await unownedDenied;
    assert.equal(denied.code, 'token_not_controlled');
    assert.equal(denied.revision, 2);

    const combat = await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: 'combat-start-1', baseRevision: 2,
      operations: [{ type: 'combat.replace', payload: { combatSystem: { schemaVersion: 1, combat: {
        id: 'combat-1', state: 'active', round: 1, turnIndex: 0,
        combatants: [
          { id: 'cb-b', tokenId: 'token-b', actorId: 'actor-b', initiative: 20, order: 0 },
          { id: 'cb-a', tokenId: 'token-a', actorId: 'actor-a', initiative: 10, order: 1 },
        ],
      } } } }],
    });
    assert.equal(combat.committed.revision, 3);

    const turnDenied = waitForMessage(player.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === bindMovementId(3, 'wrong-turn-1'));
    player.ws.send(JSON.stringify({
      type: 'world.operation', operationId: bindMovementId(3, 'wrong-turn-1'), baseRevision: 3,
      operations: [{ type: 'token.move', payload: {
        sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 14, y: 13,
      } }],
    }));
    assert.equal((await turnDenied).code, 'combat_turn_locked');

    await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: 'combat-turn-1', baseRevision: 3,
      operations: [{ type: 'combat.replace', payload: { combatSystem: { schemaVersion: 1, combat: {
        id: 'combat-1', state: 'active', round: 1, turnIndex: 1,
        combatants: [
          { id: 'cb-b', tokenId: 'token-b', actorId: 'actor-b', initiative: 20, order: 0 },
          { id: 'cb-a', tokenId: 'token-a', actorId: 'actor-a', initiative: 10, order: 1 },
        ],
      } } } }],
    });

    const allowed = await sendWorldOperationsAndWait(player.ws, {
      type: 'world.operation', operationId: bindMovementId(4, 'own-turn-1'), baseRevision: 4,
      operations: [{ type: 'token.move', payload: {
        sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 14, y: 13,
      } }],
    });
    assert.equal(allowed.committed.revision, 5);

    const accessData = await waitForJsonFile(
      path.join(runtime.mapDir, 'users.json'),
      value => value?.users?.length === 1 && Boolean(value.users[0]?.playerKeyHash),
    );
    assert.equal(accessData.users[0].defaultActorId, 'actor-a');
    assert.equal(accessData.users[0].ownership['actor-a'], 'owner');
    assert.match(accessData.users[0].tokenHash, /^[0-9a-f]{64}$/);
    assert.match(accessData.users[0].playerKeyHash, /^[0-9a-f]{64}$/);
    assert.equal(JSON.stringify(accessData).includes(bound.authToken), false);

    const walRecord = await waitForWalRecord(
      path.join(runtime.mapDir, 'world.operations.ndjson'),
      value => value?.revision === 5,
    );
    assert.equal(walRecord.revision, 5);

    player.ws.close();
    await new Promise(resolve => setTimeout(resolve, 80));
    const reconnected = await openAndHello(runtime.url, {
      name: 'Ignored Name', requestedRole: 'player', userId: bound.userId, authToken: bound.authToken,
    });
    assert.equal(reconnected.welcome.identity.status, 'active');
    assert.equal(reconnected.welcome.session.name, 'Alice Player');
    assert.equal(reconnected.welcome.permissions.defaultActorId, 'actor-a');
    reconnected.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('LAN HUD commands enforce owner and turn checks, inventory limits and resource bounds', async () => {
  const runtime = await startServer();
  let gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'HUD GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, reply => reply.type === 'world.snapshot' && reply.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initialized;
    player = await claimRosterPlayer(runtime, gm, 'HUD Player', { ownership: { 'actor-a': 'owner' } });
    let revision = 1;
    const action = (operation, tokenId = 'token-a') => ({
      type: 'actor.runtime.perform', payload: { sceneId: 'scene-test', ...(tokenId ? { tokenId } : { actorId: 'actor-a' }), operation },
    });
    async function commit(peer, operations) {
      const { committed } = await sendWorldOperationsAndWait(peer.ws, {
        type: 'world.operation', operationId: 'hud-' + revision, baseRevision: revision, operations,
      });
      assert.equal(committed.revision, ++revision);
    }
    async function reject(operation, code) {
      const operationId = 'hud-deny-' + code;
      const pending = waitForMessage(player.ws, m => m.type === 'world.operation.denied' && m.operationId === operationId);
      player.ws.send(JSON.stringify({ type: 'world.operation', operationId, baseRevision: revision, operations: [operation] }));
      const reply = await pending;
      assert.equal(reply.code, code);
      assert.equal(reply.revision, revision);
    }
    await commit(gm, [
      action({ type: 'resource.customUpsert', resourceId: 'ki', name: '气池', current: 2, max: 3 }),
      action({ type: 'item.upsert', item: { id: 'potion', name: '药水', usable: true, quantity: 1 } }),
    ]);
    const pins = { type: 'hud.setPins', pins: ['item:potion', 'sword'] };
    const consume = { type: 'item.consume', itemId: 'potion', amount: 1 };
    const delta = amount => action({ type: 'resource.customDelta', resourceId: 'ki', amount });
    const group={type:'group',label:'常用',refs:['primary','item:potion','script:1']};
    const slot={type:'hud.slot',index:0,slot:group,before:null};
    const script={type:'hud.slot',index:1,before:null,slot:{type:'check',label:'按气池检定',match:'all',
      conditions:[{field:'resource',id:'resource:ki',op:'>=',value:2}],then:'ability:str',otherwise:'ability:dex'}};
    const bars={type:'hud.bars',entries:[{id:'resource:ki',sheet:true,hud:true,color:'#8855cc'}],before:[]};
    await reject(action(pins, 'token-b'), 'token_not_controlled');
    await reject(action(slot,'token-b'), 'token_not_controlled');
    await reject(action({...slot,index:4}), 'invalid_hud_operation');
    await reject(action({...script,slot:{...script.slot,then:'resource.add-custom'}}),'invalid_hud_operation');
    await reject(action({...bars,entries:[{...bars.entries[0],current:200}]}),'invalid_hud_operation');
    await reject(action({ ...consume, amount: -1 }), 'invalid_hud_operation');
    await reject(action({ type: 'item.upsert', item: { id: 'potion', quantity: 5 } }), 'actor_runtime_operation_forbidden');
    const macros = [{ type: 'roll', payload: '1d20' }, ...Array(6).fill(null), { type: 'chat', payload: '保留第八格' }];
    const setMacros = { type: 'hud.setMacros', macros };
    await reject(action(setMacros, 'token-b'), 'token_not_controlled');
    await reject(action({ ...setMacros, macros: [...macros, null] }), 'invalid_hud_operation');
    await reject(action({ ...setMacros, macros: [{ type: 'script', payload: 'no' }] }), 'invalid_hud_operation');
    await commit(player, [action(pins), action(setMacros),
      action(slot),action(script),action(bars),action(consume),delta(-10)]);
    await reject(action({...slot,slot:null}),'document_field_conflict');
    const inspect = async () => (await requestWorldSnapshot(gm.ws)).state.preferences.worldV2.actors.find(a => a.id === 'actor-a').system;
    const after = await inspect();
    assert.deepEqual(after.hudPins, pins.pins);
    assert.deepEqual(after.hudMacros, macros);
    assert.deepEqual(after.hudSlots,[group,script.slot,null,null]);
    assert.deepEqual(after.hudBars,bars.entries);
    assert.equal(after.runtime.customResources[0].current, 0);
    assert.equal(after.inventory[0].quantity, 0);
    await reject(action(consume), 'insufficient_quantity');
    await commit(player, [delta(10)]);
    assert.equal((await inspect()).runtime.customResources[0].current, 3);
    await commit(gm, [{ type: 'combat.replace', payload: { combatSystem: { schemaVersion: 1, combat: {
      id: 'combat-hud', state: 'active', round: 1, turnIndex: 0,
      combatants: [
        { id: 'cb-b', tokenId: 'token-b', actorId: 'actor-b', initiative: 20, order: 0 },
        { id: 'cb-a', tokenId: 'token-a', actorId: 'actor-a', initiative: 10, order: 1 },
      ],
    } } } }]);
    await reject(delta(-1), 'combat_turn_locked');
    await reject(action({...slot,before:group,slot:null}),'combat_turn_locked');
    await reject(action({...bars,before:bars.entries,entries:[]},null),'token_target_required');
    await reject(action(consume, null), 'token_target_required');
  } finally {
    player?.ws.close();
    gm?.ws.close();
    await stopServer(runtime);
  }
});

test('LAN keeps same-template NPC Health isolated and requires a controlled Token target', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Instance GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialTokenVisionWorld(), reason: 'instance-init' }));
    await initialized;

    const claimPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Monster Controller' }));
    const claim = await claimPromise;
    const player = await openAndHello(runtime.url, {
      name: 'Monster Controller', requestedRole: 'player', claimCode: claim.claimCode,
    });

    await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: 'grant-npc-token', baseRevision: 1,
      operations: [{ type: 'token.access.patch', payload: {
        sceneId: 'scene-test', tokenId: 'token-b',
        patch: {
          controllerUserIds: [claim.user.id],
          visibility: { mode: 'public', userIds: [] },
        },
      } }],
    });

    const damaged = await sendWorldOperationsAndWait(player.ws, {
      type: 'world.operation', operationId: 'npc-instance-damage', baseRevision: 2,
      operations: [{ type: 'actor.runtime.perform', payload: {
        sceneId: 'scene-test', tokenId: 'token-b',
        operation: { type: 'health.damage', amount: 6, damageType: 'L' },
      } }],
    });
    assert.equal(damaged.committed.revision, 3);
    assert.equal(JSON.stringify(damaged.committed.changes).includes('token-b2'), false);

    const actorOnlyDenied = waitForMessage(player.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === 'npc-actor-only');
    player.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'npc-actor-only', baseRevision: 3,
      operations: [{ type: 'actor.runtime.perform', payload: {
        actorId: 'actor-b', operation: { type: 'health.damage', amount: 1 },
      } }],
    }));
    assert.equal((await actorOnlyDenied).code, 'instance_target_required');

    const canonical = await requestWorldSnapshot(gm.ws);
    assert.equal(tokenRuntimeHealth(canonical, 'token-b').current, 14);
    assert.equal(tokenRuntimeHealth(canonical, 'token-b2').current, 20);
    const template = canonical.state.preferences.worldV2.actors.find(item => item.id === 'actor-b');
    assert.equal(template.system.runtime.health.current, 20);

    player.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('disconnected Player resumes missed Document commits without a full World snapshot', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Resume GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({
      type: 'world.push', baseRevision: 0, state: initialTokenVisionWorld(), reason: 'resume-init',
    }));
    await initialized;

    const claimPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({
      type: 'access.user.create', name: 'Resume Player', defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner' },
    }));
    const claim = await claimPromise;
    const player = await openAndClaim(runtime.url, {
      name: 'Resume Player', claimCode: claim.claimCode, visionSourceTokenId: 'token-a',
    });
    const resumeRevision = player.welcome.world.revision;
    const resumeFingerprint = player.welcome.audienceFingerprint;
    const unrelatedClaim = waitForMessage(gm.ws, message => message.type === 'access.claim' && message.user?.name === 'Unrelated Player');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Unrelated Player', ownership: {} }));
    await unrelatedClaim;
    player.ws.close();
    await new Promise(resolve => setTimeout(resolve, 80));

    async function commitChat(operationId, baseRevision, text) {
      const committed = waitForMessage(gm.ws, message =>
        message.type === 'document.batch.committed' && message.operationId === operationId);
      const ack = waitForMessage(gm.ws, message =>
        message.type === 'document.batch.ack' && message.operationId === operationId);
      gm.ws.send(JSON.stringify({
        type: 'document.batch', operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
        operationId, baseRevision,
        writes: [{
          action: 'append',
          document: { type: 'ChatMessage', id: `${operationId}-message`, parent: null },
          intent: 'chat.append', data: { text }, precondition: {},
        }],
      }));
      const [commit] = await Promise.all([committed, ack]);
      return commit.revision;
    }
    const revisionTwo = await commitChat('resume-chat-1', 1, 'First missed message');
    const revisionThree = await commitChat('resume-chat-2', revisionTwo, 'Second missed message');
    assert.equal(revisionThree, 3);

    const socket = await openSocket(runtime.url);
    let snapshotReceived = false;
    socket.addEventListener('message', event => {
      try {
        if (JSON.parse(String(event.data)).type === 'world.snapshot') snapshotReceived = true;
      } catch {}
    });
    const welcomePromise = waitForMessage(socket, message => message.type === 'welcome');
    const firstCommitPromise = waitForMessage(socket, message =>
      message.type === 'document.batch.committed' && message.operationId === 'resume-chat-1');
    const secondCommitPromise = waitForMessage(socket, message =>
      message.type === 'document.batch.committed' && message.operationId === 'resume-chat-2');
    const completePromise = waitForMessage(socket, message => message.type === 'resume.complete');
    socket.send(JSON.stringify({
      type: 'hello', capabilities: { occlusion: 1 }, name: 'Resume Player', requestedRole: 'player',
      userId: player.bound.userId, authToken: player.bound.authToken,
      visionSourceTokenId: 'token-a', resumeRevision, audienceFingerprint: resumeFingerprint,
      operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
      statusSchema: STATUS_SCHEMA_VERSION,
      accessSchema: ACCESS_SCHEMA_VERSION,
    }));
    const [welcome, firstCommit, secondCommit, complete] = await Promise.all([
      welcomePromise, firstCommitPromise, secondCommitPromise, completePromise,
    ]);
    assert.equal(welcome.resumeAccepted, true);
    assert.equal(welcome.world.state, null);
    assert.equal(firstCommit.baseRevision, 1);
    assert.equal(firstCommit.revision, 2);
    assert.equal(secondCommit.baseRevision, 2);
    assert.equal(secondCommit.revision, 3);
    assert.equal(complete.revision, 3);
    assert.equal(snapshotReceived, false);
    socket.close();
    const revoked = waitForMessage(gm.ws, message => message.type === 'access.snapshot'
      && message.users?.some(user => user.id === player.bound.userId && !user.ownership?.['actor-a']));
    gm.ws.send(JSON.stringify({ type: 'access.user.update', userId: player.bound.userId,
      ownership: {}, defaultActorId: '' }));
    await revoked;
    const deniedResume = await openAndHello(runtime.url, { name: 'Revoked Resume Player', requestedRole: 'player',
      userId: player.bound.userId, authToken: player.bound.authToken, visionSourceTokenId: 'token-a',
      resumeRevision: 3, audienceFingerprint: resumeFingerprint });
    assert.equal(deniedResume.welcome.resumeAccepted, false);
    assert.equal(deniedResume.welcome.world.state.preferences.audienceVision.source, null);
    assert.equal(deniedResume.welcome.world.state.preferences.worldV2.actors.some(actor => actor.id === 'actor-a'), false);
    deniedResume.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('resume history eviction advances only its detached base and preserves current Player projections', async () => {
  const runtime = await startServer();
  const sockets = [];
  try {
    const gm = await openAndHello(runtime.url, { name: 'Eviction GM', requestedRole: 'gm' }); sockets.push(gm.ws);
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0,
      state: initialTokenVisionWorld(), reason: 'eviction-init' })); await initialized;
    const claimed = waitForMessage(gm.ws, value => value.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Eviction Player',
      defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    const claim = await claimed;
    const player = await openAndClaim(runtime.url, { name: 'Eviction Player',
      claimCode: claim.claimCode, visionSourceTokenId: 'token-a' }); sockets.push(player.ws);
    const credentials = { requestedRole: 'player', name: 'Eviction Player',
      userId: player.bound.userId, authToken: player.bound.authToken, visionSourceTokenId: 'token-a' };
    const live = await openAndHello(runtime.url, credentials); sockets.push(live.ws);
    const fingerprint = player.welcome.audienceFingerprint;
    const expiredRevision = player.welcome.world.revision;
    let revision = expiredRevision;
    async function commitChat(index) {
      const operationId = `eviction-chat-${index}`;
      const delivered = waitForMessage(live.ws, value => value.type === 'world.operation.committed'
        && value.operationId === operationId);
      const accepted = await sendWorldOperationsAndWait(gm.ws, { type: 'world.operation',
        operationId, baseRevision: revision,
        operations: [{ type: 'chat.append', payload: { text: `Eviction message ${index}` } }] });
      assert.equal((await delivered).revision, accepted.ack.revision);
      revision = accepted.ack.revision;
    }
    // Cross the actual 256-entry retention boundary; do not lower the limit for
    // the test. The base now advances in place while canonical state is frozen.
    for (let index = 0; index < 258; index++) await commitChat(index);
    const retained = await requestWorldSnapshot(player.ws);
    const closed = new Promise(resolve => player.ws.addEventListener('close', resolve, { once: true }));
    player.ws.close(); await closed;
    await commitChat(258); await commitChat(259);
    const canonicalBefore = await requestWorldSnapshot(gm.ws);
    const liveBefore = await requestWorldSnapshot(live.ws);
    const socket = await openSocket(runtime.url); sockets.push(socket);
    const replayed = [];
    let snapshotReceived = false;
    socket.addEventListener('message', event => {
      const value = JSON.parse(String(event.data));
      if (value.type === 'world.operation.committed') replayed.push(value);
      if (value.type === 'world.snapshot') snapshotReceived = true;
    });
    const welcomePromise = waitForMessage(socket, value => value.type === 'welcome');
    const completePromise = waitForMessage(socket, value => value.type === 'resume.complete');
    socket.send(JSON.stringify({ type: 'hello', capabilities: { occlusion: 1 }, ...credentials,
      resumeRevision: retained.revision, audienceFingerprint: fingerprint,
      operationSchema: WORLD_OPERATION_SCHEMA_VERSION, statusSchema: STATUS_SCHEMA_VERSION,
      accessSchema: ACCESS_SCHEMA_VERSION }));
    const [welcome, complete] = await Promise.all([welcomePromise, completePromise]);
    assert.equal(welcome.resumeAccepted, true);
    assert.equal(welcome.world.state, null);
    assert.equal(snapshotReceived, false);
    assert.equal(complete.revision, revision);
    assert.deepEqual(replayed.map(value => value.operationId), ['eviction-chat-258', 'eviction-chat-259']);
    let recovered = retained.state;
    for (const commit of replayed) recovered = applyDocumentChanges(recovered, commit.changes, { updatedAt: commit.updatedAt });
    // Document application maintains legacy mirrors and uses the commit's
    // timestamp; compare a fresh snapshot after the same client reconciliation.
    const fresh = applyDocumentChanges(liveBefore.state, [], { updatedAt: replayed.at(-1).updatedAt });
    assert.deepEqual(recovered, fresh, 'retained replay differs from a fresh projection after base eviction');
    assert.equal(JSON.stringify(replayed).includes('token-b2'), false, 'replay disclosed a GM-only Token');
    const expired = await openAndHello(runtime.url, { ...credentials,
      resumeRevision: expiredRevision, audienceFingerprint: fingerprint }); sockets.push(expired.ws);
    assert.equal(expired.welcome.resumeAccepted, false);
    assert.deepEqual(expired.welcome.world.state, liveBefore.state);
    assert.deepEqual((await requestWorldSnapshot(gm.ws)).state, canonicalBefore.state,
      'replaying the detached history base mutated canonical state');
    assert.deepEqual((await requestWorldSnapshot(live.ws)).state, liveBefore.state,
      'replaying history mutated another live session projection');
  } finally { sockets.forEach(socket => socket.close()); await stopServer(runtime); }
});

test('LAN placement grants expose a restricted template and server-initialize a controlled NPC instance', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Placement GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialTokenVisionWorld(), reason: 'placement-init' }));
    await initialized;

    const claimPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({
      type: 'access.user.create', name: 'Placement Player',
      placementGrants: { actorTypes: [], actorIds: ['actor-b'], markerKinds: ['trap'] },
    }));
    const claim = await claimPromise;
    const player = await openAndHello(runtime.url, {
      name: 'Placement Player', requestedRole: 'player', claimCode: claim.claimCode,
    });
    const catalogEntry = player.welcome.world.state.preferences.worldV2.actors.find(item => item.id === 'actor-b');
    assert.equal(catalogEntry.audienceRestricted, true);
    assert.equal(catalogEntry.type, 'npc');
    assert.deepEqual(catalogEntry.system, {});

    const placed = await sendWorldOperationsAndWait(player.ws, {
      type: 'world.operation', operationId: 'player-place-npc', baseRevision: 1,
      operations: [{ type: 'token.create', payload: {
        sceneId: 'scene-test',
        token: {
          id: 'player-npc', actorId: 'actor-b', actorLink: true,
          actorDelta: { system: { runtime: { health: { mode: 'simple', current: 1 } } } },
          placement: 'map', x: 30, y: 30,
        },
      } }],
    });
    assert.equal(placed.committed.revision, 2);
    const projectedToken = placed.committed.changes
      .find(item => item.document.type === 'Token' && item.document.id === 'player-npc').changed;
    assert.equal(projectedToken.actorLink, false);
    assert.deepEqual(projectedToken.controllerUserIds, [claim.user.id]);
    assert.deepEqual(projectedToken.visibility, { mode: 'users', userIds: [claim.user.id] });
    assert.equal(projectedToken.actorDelta.system.runtime.health.current, 20);

    const markerCommit = await sendWorldOperationsAndWait(player.ws, {
      type: 'world.operation', operationId: 'player-place-trap', baseRevision: 2,
      operations: [{ type: 'marker.upsert', payload: {
        sceneId: 'scene-test',
        marker: {
          id: 'player-trap', kind: 'trap', name: 'Hidden Trap', x: 32, y: 30,
          visibility: { mode: 'public', userIds: [] }, controllerUserIds: [],
        },
      } }],
    });
    assert.equal(markerCommit.committed.revision, 3);
    const projectedMarker = markerCommit.committed.changes
      .find(item => item.document.type === 'Marker' && item.document.id === 'player-trap').changed;
    assert.deepEqual(projectedMarker.controllerUserIds, [claim.user.id]);
    assert.deepEqual(projectedMarker.visibility, { mode: 'users', userIds: [claim.user.id] });

    const movedMarker = await sendWorldOperationsAndWait(player.ws, {
      type: 'world.operation', operationId: 'player-move-trap', baseRevision: 3,
      operations: [{ type: 'marker.move', payload: {
        sceneId: 'scene-test', markerId: 'player-trap', x: 36, y: 34,
      } }],
    });
    assert.equal(movedMarker.committed.revision, 4);

    const removedMarker = await sendWorldOperationsAndWait(player.ws, {
      type: 'world.operation', operationId: 'player-delete-trap', baseRevision: 4,
      operations: [{ type: 'marker.delete', payload: {
        sceneId: 'scene-test', markerId: 'player-trap',
      } }],
    });
    assert.equal(removedMarker.committed.revision, 5);

    const canonical = await requestWorldSnapshot(gm.ws);
    assert.equal(tokenRuntimeHealth(canonical, 'player-npc').current, 20);
    assert.equal(tokenRuntimeHealth(canonical, 'token-b').current, 20);
    assert.equal(canonical.state.preferences.worldV2.scenes[0].markers.some(item => item.id === 'player-trap'), false);

    player.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('hidden NPC commits advance Player revision without leaking canonical entities or runtime results', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'Projection Security GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialTokenVisionWorld(), reason: 'security-init' }));
    await initialized;

    const claimPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({
      type: 'access.user.create', name: 'Security Player', defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner' },
    }));
    const claim = await claimPromise;
    const player = await openAndClaim(runtime.url, { name: 'Security Player', claimCode: claim.claimCode });
    const initialProjection = JSON.stringify(player.welcome.world.state);
    assert.equal(initialProjection.includes('token-b2'), false);
    assert.equal(initialProjection.includes('Hostile Template'), false);

    const playerCommitPromise = waitForMessage(player.ws, message =>
      message.type === 'world.operation.committed' && message.operationId === 'hidden-npc-damage');
    await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: 'hidden-npc-damage', baseRevision: 1,
      operations: [{ type: 'actor.runtime.perform', payload: {
        sceneId: 'scene-test', tokenId: 'token-b2',
        operation: { type: 'health.damage', amount: 7, damageType: 'L' },
      } }],
    });
    const playerCommit = await playerCommitPromise;
    assert.equal(playerCommit.revision, 2);
    assert.equal(Object.hasOwn(playerCommit, 'results'), false);
    assert.deepEqual(playerCommit.changes, []);
    assert.equal(JSON.stringify(playerCommit).includes('token-b2'), false);
    assert.equal(JSON.stringify(playerCommit).includes('actor-b'), false);
    assert.equal(JSON.stringify(playerCommit).includes('Hostile Template'), false);

    const deniedPromise = waitForMessage(player.ws, message =>
      message.type === 'world.operation.denied' && message.operationId === 'forged-hidden-damage');
    player.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'forged-hidden-damage', baseRevision: 2,
      operations: [{ type: 'actor.runtime.perform', payload: {
        sceneId: 'scene-test', tokenId: 'token-b2',
        operation: { type: 'health.damage', amount: 1, damageType: 'L' },
      } }],
    }));
    const denied = await deniedPromise;
    assert.equal(denied.code, 'token_not_controlled');
    assert.equal(denied.revision, 2);
    assert.equal(Object.hasOwn(denied, 'state'), false);

    const playerSnapshot = await requestWorldSnapshot(player.ws);
    assert.equal(playerSnapshot.revision, 2);
    assert.equal(JSON.stringify(playerSnapshot.state).includes('token-b2'), false);
    const canonical = await requestWorldSnapshot(gm.ws);
    assert.equal(tokenRuntimeHealth(canonical, 'token-b2').current, 13);

    player.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('LAN access changes rebuild only the affected audience projection without changing World revision', async () => {
  const runtime = await startServer({ RPGMAP_TEST_PAUSE_EXPLORATION: '1' });
  try {
    const gm = await openAndHello(runtime.url, { name: 'Projection GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialTokenVisionWorld(), reason: 'projection-init' }));
    await initialized;

    const claimPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({
      type: 'access.user.create', name: 'Projection Player', defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner' },
    }));
    const claim = await claimPromise;
    const player = await openAndHello(runtime.url, {
      name: 'Projection Player', requestedRole: 'player', claimCode: claim.claimCode,
    });

    const sourceAck = waitForMessage(player.ws, message => message.type === 'vision.source.ack');
    const sourceSnapshot = waitForMessage(player.ws, message =>
      message.type === 'audience.snapshot' && message.reason === 'vision.source.set');
    player.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-a' }));
    assert.equal((await sourceAck).revision, 2);
    const visible = await sourceSnapshot;
    const restricted = visible.state.preferences.worldV2.actors.find(item => item.id === 'actor-b');
    assert.equal(restricted.audienceRestricted, true);
    assert.deepEqual(restricted.system, {});

    const grantedSnapshot = waitForMessage(player.ws, message =>
      message.type === 'audience.snapshot' && message.reason === 'access.permissions.updated');
    gm.ws.send(JSON.stringify({
      type: 'access.user.update', userId: claim.user.id,
      ownership: { 'actor-a': 'owner', 'actor-b': 'observer' }, defaultActorId: 'actor-a',
    }));
    const granted = await grantedSnapshot;
    assert.equal(granted.revision, 2);
    assert.ok(granted.audienceRevision > visible.audienceRevision);
    const fullActor = granted.state.preferences.worldV2.actors.find(item => item.id === 'actor-b');
    assert.equal(fullActor.audienceRestricted, undefined);
    assert.ok(fullActor.system.forms.length > 0);

    const revokedSnapshot = waitForMessage(player.ws, message =>
      message.type === 'audience.snapshot'
      && message.reason === 'access.permissions.updated'
      && message.audienceRevision > granted.audienceRevision);
    gm.ws.send(JSON.stringify({
      type: 'access.user.update', userId: claim.user.id,
      ownership: { 'actor-a': 'owner' }, defaultActorId: 'actor-a',
    }));
    const revoked = await revokedSnapshot;
    assert.equal(revoked.revision, 2);
    assert.equal(revoked.state.preferences.worldV2.actors.find(item => item.id === 'actor-b').audienceRestricted, true);

    player.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

async function exerciseHudAfterExploration(check) {
  const runtime = await startServer();
  let gm;
  try {
    gm = await openAndHello(runtime.url, { name:'Fog meters', requestedRole:'gm' });
    const state = initialTokenVisionWorld();
    for (const actor of [state.preferences.worldV2.actors[0],state.preferences.entitySystem.actors[0]]) {
      actor.system.forms.push({...structuredClone(actor.system.forms[0]),id:'boost',name:'第二形态'});
      actor.system.runtime.customResources = [{id:'qi',name:'内力',current:6,max:9,color:'#975baf',showInHud:true}];
    }
    const initialized = waitForMessage(gm.ws, m => m.type==='world.snapshot' && m.revision===1);
    gm.ws.send(JSON.stringify({type:'world.push',baseRevision:0,state,reason:'init'}));
    await initialized;
    const ack = waitForMessage(gm.ws, m => m.type==='vision.source.ack');
    gm.ws.send(JSON.stringify({type:'vision.source.set',tokenId:'token-a'}));
    const baseRevision = (await ack).revision;
    const drained = await waitForExplorationDrained(runtime);
    assert.ok(drained.revision > baseRevision);
    const submit = (operationId, operation, tokenId = null) => {
      const reply = waitForMessage(gm.ws, m => m.operationId===operationId &&
        ['document.batch.ack','document.batch.denied'].includes(m.type));
      const sceneId = state.preferences.worldV2.activeSceneId;
      const data = {actorId:'actor-a',sceneId,operation,...(tokenId && {tokenId})};
      const document = tokenId ? {type:'Token',id:tokenId,parent:{type:'Scene',id:sceneId}}
        : {type:'Actor',id:'actor-a',parent:null};
      gm.ws.send(JSON.stringify({type:'document.batch',operationSchema:WORLD_OPERATION_SCHEMA_VERSION,
        operationId,baseRevision,writes:[{action:'update',document,
          intent:'actor.runtime.perform',data,precondition:{}}]}));
      return reply;
    };
    const verify = await check(submit, state.preferences.worldV2.actors[0].system.currentFormId);
    const saved = await durableWorld(runtime.mapDir);
    verify(saved.state.preferences.worldV2.actors.find(a=>a.id==='actor-a').system);
    assert.deepEqual(saved.state.preferences.worldV2.scenes[0].fog,drained.state.preferences.worldV2.scenes[0].fog);
  } finally { gm?.ws.close(); await stopServer(runtime); }
}

test('HUD meter steps cross only background Fog, remain idempotent and reject a concurrent change', async () => {
  await exerciseHudAfterExploration(async submit => {
    const step = (id,amount) => submit(id,{type:'resource.customDelta',resourceId:'qi',amount});
    assert.equal((await step('too-large',-2)).code,'revision_conflict');
    const result = await step('meter',-1);
    assert.equal(result.type,'document.batch.ack',JSON.stringify(result).slice(0,300));
    assert.equal((await step('meter',-1)).duplicate,true);
    assert.equal((await step('concurrent',-1)).code,'revision_conflict');
    return system => assert.equal(system.runtime.customResources.find(r=>r.id==='qi').current,5);
  });
});

test('HUD form changes cross only background Fog with an explicit target and matching active form', async () => {
  await exerciseHudAfterExploration(async (submit,original) => {
    const set = (id,operation) => submit(id,operation,'token-a');
    const target = {type:'variant.set',variantId:'boost'};
    const change = {...target,expectedValue:original};
    assert.equal((await set('relative',{type:'variant.cycle',direction:1})).code,'revision_conflict');
    assert.equal((await set('unguarded',target)).code,'revision_conflict');
    assert.equal((await set('stale',{...target,expectedValue:'boost'})).code,'document_field_conflict');
    const result = await set('guarded',change);
    assert.equal(result.type,'document.batch.ack',JSON.stringify(result).slice(0,300));
    assert.equal((await set('guarded',change)).duplicate,true);
    assert.equal((await set('changed',{type:'variant.set',variantId:original,expectedValue:'boost'})).code,'revision_conflict');
    return system => assert.equal(system.currentFormId,'boost');
  });
});

async function withPlayerAfterExploration(check) {
  const runtime = await startServer();
  let gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'Fog Rebase GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, value => value.type === 'world.snapshot' && value.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialTokenVisionWorld(), reason: 'init' }));
    await initialized;
    const claimPromise = waitForMessage(gm.ws, value => value.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Fog Rebase Player', defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner' } }));
    const claim = await claimPromise;
    player = await openAndClaim(runtime.url, { name: 'Fog Rebase Player', claimCode: claim.claimCode });
    const sourceAck = waitForMessage(gm.ws, value => value.type === 'vision.source.ack');
    gm.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-a' }));
    const staleBase = (await sourceAck).revision;
    const drained = await waitForExplorationDrained(runtime);
    assert.ok(drained.revision > staleBase, 'the test must cross actual durable background Fog commits');
    await check({runtime, player, staleBase, drained});
  } finally { gm?.ws.close(); player?.ws.close(); await stopServer(runtime); }
}

test('a player saving a custom action can cross only background Fog with the same target and operation ID', async () => {
  await withPlayerAfterExploration(async ({runtime, player, staleBase, drained}) => {
    const submit = (operationId, actorId, name = '震荡打击') => {
      const reply = waitForMessage(player.ws, m => m.operationId === operationId &&
        ['document.batch.ack', 'document.batch.denied'].includes(m.type));
      const action = {id:'health-probe', name, category:'attack', targeting:{mode:'single'},
        check:{kind:'attack',attackType:'melee'}, effects:{damage:[{formula:'1d6',woundType:'A'}]}};
      player.ws.send(JSON.stringify({type:'document.batch', operationSchema:WORLD_OPERATION_SCHEMA_VERSION,
        operationId, baseRevision:staleBase, writes:[{action:'update', intent:'actor.action.upsert',
          document:{type:'Actor',id:actorId,parent:null}, data:{actorId,action}, precondition:{}}]}));
      return reply;
    };
    assert.equal((await submit('action-unowned','actor-b')).code,'instance_target_required');
    const result = await submit('action-save','actor-a');
    assert.equal(result.type,'document.batch.ack',JSON.stringify(result).slice(0,200));
    assert.equal(result.revision,drained.revision+1);
    assert.equal((await submit('action-save','actor-a')).duplicate,true);
    assert.equal((await submit('action-conflict','actor-a','过期修改')).code,'revision_conflict');
    const saved = await waitForExplorationDrained(runtime);
    const world = saved.state.preferences.worldV2;
    assert.equal(saved.revision,result.revision,'editing an unchanged vision source must not commit extra Fog');
    assert.deepEqual(world.scenes[0].fog,drained.state.preferences.worldV2.scenes[0].fog);
    const actions = world.actors.find(row=>row.id==='actor-a').system.actions.filter(a=>a.id==='health-probe');
    assert.deepEqual(actions.map(a=>a.name),['震荡打击']);
  });
});

test('Status document rebasing across background Fog keeps current permissions, durable state and idempotency', async () => {
  await withPlayerAfterExploration(async ({runtime, player, staleBase, drained}) => {
    const write = targetId => ({ action: 'update', document: { type: 'Status', id: targetId, parent: null },
      intent: 'status.apply', data: { scope: 'actor', targetId, statusId: 'status-rooted' }, precondition: {} });
    const submit = (operationId, targetId) => player.ws.send(JSON.stringify({ type: 'document.batch',
      operationSchema: WORLD_OPERATION_SCHEMA_VERSION, operationId, baseRevision: staleBase, writes: [write(targetId)] }));
    const unauthorized = waitForMessage(player.ws, value => value.operationId === 'fog-rebase-unowned' && value.type === 'document.batch.denied');
    submit('fog-rebase-unowned', 'actor-b');
    assert.equal((await unauthorized).code, 'status_target_not_controlled');
    const committed = waitForMessage(player.ws, value => value.operationId === 'fog-rebase-owned' && value.type === 'document.batch.committed');
    const acknowledged = waitForMessage(player.ws, value => value.operationId === 'fog-rebase-owned' && value.type === 'document.batch.ack');
    submit('fog-rebase-owned', 'actor-a');
    const [commit, ack] = await Promise.all([committed, acknowledged]);
    assert.equal(commit.baseRevision, drained.revision);
    assert.equal(ack.revision, drained.revision + 1);
    const durable = await durableWorld(runtime.mapDir);
    assert.equal(durable.revision, ack.revision);
    assert.deepEqual(durable.state.preferences.worldV2.scenes[0].fog, drained.state.preferences.worldV2.scenes[0].fog);
    const effects = durable.state.preferences.worldV2.actors.find(actor => actor.id === 'actor-a').effects;
    assert.equal(effects.filter(effect => effect.definitionId === 'status-rooted').length, 1);
    const duplicate = waitForMessage(player.ws, value => value.operationId === 'fog-rebase-owned' && value.type === 'document.batch.ack');
    submit('fog-rebase-owned', 'actor-a');
    assert.equal((await duplicate).duplicate, true);
    const stale = waitForMessage(player.ws, value => value.operationId === 'fog-rebase-after-status' && value.type === 'document.batch.denied');
    submit('fog-rebase-after-status', 'actor-a');
    assert.equal((await stale).code, 'revision_conflict', 'another Status change must retain optimistic conflicts');
  });
});

test('LAN shares explored fog by party while keeping realtime vision per session across reconnect and restart', async () => {
  let runtime = await startServer();
  const mapDir = runtime.mapDir;
  try {
    const gm = await openAndHello(runtime.url, { name: 'Fog GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialTokenVisionWorld(), reason: 'fog-init' }));
    await initialized;

    const claimAPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({
      type: 'access.user.create', name: 'Fog Player A', defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner' },
    }));
    const claimA = await claimAPromise;
    const claimBPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({
      type: 'access.user.create', name: 'Fog Player B', defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner' },
    }));
    const claimB = await claimBPromise;
    const playerA = await openAndClaim(runtime.url, { name: 'Fog Player A', claimCode: claimA.claimCode });
    const playerB = await openAndClaim(runtime.url, { name: 'Fog Player B', claimCode: claimB.claimCode });

    const sourceAck = waitForMessage(playerA.ws, message => message.type === 'vision.source.ack');
    const sourceSnapshot = waitForMessage(playerA.ws, message =>
      message.type === 'audience.snapshot' && message.reason === 'vision.source.set');
    const teammateFogCommit = waitForMessage(playerB.ws, message =>
      message.type === 'document.batch.committed' && message.changes.some(change => change.document.type === 'Fog'));
    playerA.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-a' }));
    const [ack, source, teammateCommit] = await Promise.all([sourceAck, sourceSnapshot, teammateFogCommit]);
    assert.equal(ack.revision, 2);
    assert.equal(source.state.preferences.audienceVision.source.tokenId, 'token-a');
    assert.ok(teammateCommit.changes.some(change => change.document.type === 'Fog'));

    await waitForExplorationDrained(runtime);
    const teammateBeforeMove = await requestWorldSnapshot(playerB.ws);
    assert.equal(teammateBeforeMove.state.preferences.audienceVision.source, null);
    const sharedRows = teammateBeforeMove.state.preferences.worldV2.scenes[0]
      .fog.exploredByParty['party-a'].rows;
    assert.ok(Object.keys(sharedRows).length > 0);
    assert.equal(isFogCellExplored(teammateBeforeMove.state.preferences.worldV2.scenes[0].fog,
      'party-a', { x: 10, y: 35 }), true);

    const teammateMoveCommit = waitForMessage(playerB.ws, message =>
      message.type === 'world.operation.committed' && message.operationId === bindMovementId(teammateBeforeMove.revision, 'fog-source-move'));
    const move = await sendWorldOperationsAndWait(playerA.ws, {
      type: 'world.operation', operationId: bindMovementId(teammateBeforeMove.revision, 'fog-source-move'), baseRevision: teammateBeforeMove.revision,
      operations: [{ type: 'token.move', payload: {
        sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 45, y: 10,
      } }],
    });
    const teammateMove = await teammateMoveCommit;
    assert.equal(move.committed.revision, teammateMove.revision);
    assert.equal(teammateMove.changes.some(change => change.document.type === 'Fog'), false);
    await waitForExplorationDrained(runtime);
    const sourceAfterMove = await requestWorldSnapshot(playerA.ws);
    assert.equal(sourceAfterMove.state.preferences.audienceVision.source.x, 45);
    assert.equal(sourceAfterMove.state.preferences.audienceVision.source.y, 10);

    const deniedSource = waitForMessage(playerB.ws, message => message.type === 'vision.source.denied');
    playerB.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'token-b' }));
    assert.equal((await deniedSource).code, 'vision_source_not_controlled');

    const teammateAfterMove = await requestWorldSnapshot(playerB.ws);
    assert.equal(teammateAfterMove.state.preferences.audienceVision.source, null);
    assert.ok(Object.keys(teammateAfterMove.state.preferences.worldV2.scenes[0]
      .fog.exploredByParty['party-a'].rows).length >= Object.keys(sharedRows).length);

    const concurrentRevision = (await requestWorldSnapshot(playerA.ws)).revision;
    const concurrentCommitA = waitForMessage(playerA.ws, message =>
      message.type === 'world.operation.committed'
      && [bindMovementId(concurrentRevision, 'fog-concurrent-a'), bindMovementId(concurrentRevision, 'fog-concurrent-b')].includes(message.operationId));
    const concurrentResultA = waitForMessage(playerA.ws, message =>
      ['world.operation.ack', 'world.operation.denied'].includes(message.type)
      && message.operationId === bindMovementId(concurrentRevision, 'fog-concurrent-a'));
    const concurrentCommitB = waitForMessage(playerB.ws, message =>
      message.type === 'world.operation.committed'
      && [bindMovementId(concurrentRevision, 'fog-concurrent-a'), bindMovementId(concurrentRevision, 'fog-concurrent-b')].includes(message.operationId));
    const concurrentResultB = waitForMessage(playerB.ws, message =>
      ['world.operation.ack', 'world.operation.denied'].includes(message.type)
      && message.operationId === bindMovementId(concurrentRevision, 'fog-concurrent-b'));
    const concurrentOperationA = {
      type: 'world.operation', operationId: bindMovementId(concurrentRevision, 'fog-concurrent-a'), baseRevision: concurrentRevision,
      operations: [{ type: 'token.move', payload: {
        sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 100, y: 10,
      } }],
    };
    const concurrentOperationB = {
      type: 'world.operation', operationId: bindMovementId(concurrentRevision, 'fog-concurrent-b'), baseRevision: concurrentRevision,
      operations: [{ type: 'token.move', payload: {
        sceneId: 'scene-test', tokenId: 'token-a', placement: 'map', x: 45, y: 100,
      } }],
    };
    // Send B first so the local path exercises the opposite winner from the
    // original test. The assertions remain order-independent for CI races.
    playerB.ws.send(JSON.stringify(concurrentOperationB));
    playerA.ws.send(JSON.stringify(concurrentOperationA));
    const [commitA, resultA, commitB, resultB] = await Promise.all([
      concurrentCommitA, concurrentResultA, concurrentCommitB, concurrentResultB,
    ]);
    const results = [resultA, resultB];
    const acknowledged = results.find(message => message.type === 'world.operation.ack');
    const denied = results.find(message => message.type === 'world.operation.denied');
    assert.ok(acknowledged);
    assert.ok(denied);
    assert.notEqual(acknowledged.operationId, denied.operationId);
    assert.equal(commitA.revision, concurrentRevision + 1);
    assert.equal(commitB.revision, concurrentRevision + 1);
    assert.equal(commitA.operationId, acknowledged.operationId);
    assert.equal(commitB.operationId, acknowledged.operationId);
    assert.equal(acknowledged.revision, concurrentRevision + 1);
    assert.ok(denied.revision >= concurrentRevision + 1);
    assert.equal(commitB.changes.some(change => change.document.type === 'Fog'), false);
    const finalDurable = await waitForExplorationDrained(runtime);
    assert.equal(denied.code, 'revision_conflict');
    assert.equal(Object.hasOwn(denied, 'state'), false);
    const deniedSocket = denied.operationId === bindMovementId(concurrentRevision, 'fog-concurrent-a') ? playerA.ws : playerB.ws;
    const deniedState = (await requestWorldSnapshot(deniedSocket)).state;
    const deniedVisionSource = deniedState.preferences.audienceVision.source;
    if (denied.operationId === bindMovementId(concurrentRevision, 'fog-concurrent-a')) assert.equal(deniedVisionSource.tokenId, 'token-a');
    else assert.equal(deniedVisionSource, null);

    playerA.ws.close();
    playerB.ws.close();
    gm.ws.close();
    await stopServer(runtime, { removeMap: false });
    runtime = await startServer({}, mapDir);

    const reconnected = await openAndHello(runtime.url, {
      name: 'Fog Player A', requestedRole: 'player',
      userId: playerA.bound.userId, authToken: playerA.bound.authToken,
      visionSourceTokenId: 'token-a',
    });
    assert.equal(reconnected.welcome.world.revision, finalDurable.revision);
    assert.equal(reconnected.welcome.world.state.preferences.audienceVision.source.tokenId, 'token-a');
    assert.ok(Object.keys(reconnected.welcome.world.state.preferences.worldV2.scenes[0]
      .fog.exploredByParty['party-a'].rows).length > 0);
    reconnected.ws.close();
  } finally {
    await stopServer(runtime, { removeMap: true });
  }
});

test('LAN movement and Fog fast path matches a fresh private Audience projection', async () => {
  const runtime = await startServer({ RPGMAP_TEST_PAUSE_EXPLORATION: '1' });
  try {
    const gm = await openAndHello(runtime.url, { name: 'Projection GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld();
    const world = state.preferences.worldV2;
    const actor = world.actors.find(item => item.id === 'actor-a');
    const source = world.scenes[0].tokens.find(item => item.id === 'token-a');
    const companion = { ...structuredClone(source), id: 'token-a2', x: 14 };
    world.actors = [actor];
    world.scenes[0].tokens = [source, companion];
    state.preferences.entitySystem.actors = structuredClone(world.actors);
    state.preferences.entitySystem.tokens = structuredClone(world.scenes[0].tokens);
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'projection-fast-path-init' }));
    await initialized;

    const claimPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({
      type: 'access.user.create', name: 'Projection Player', defaultActorId: actor.id,
      ownership: { [actor.id]: 'owner' },
    }));
    const claim = await claimPromise;
    const player = await openAndClaim(runtime.url, {
      name: 'Projection Player', claimCode: claim.claimCode, visionSourceTokenId: source.id,
    });
    const before = player.welcome.world.state;
    const moved = await sendWorldOperationsAndWait(player.ws, {
      type: 'world.operation', operationId: bindMovementId(1, 'projection-fast-path-move'), baseRevision: 1,
      operations: [{ type: 'token.move', payload: {
        sceneId: world.activeSceneId, tokenId: source.id, placement: 'map', x: 12, y: 10,
      } }],
    });
    const projected = applyDocumentChanges(before, moved.committed.changes);
    const fresh = await requestWorldSnapshot(player.ws);
    assert.deepEqual(
      projected.preferences.worldV2.scenes[0].tokens,
      fresh.state.preferences.worldV2.scenes[0].tokens,
    );
    assert.deepEqual(
      projected.preferences.worldV2.scenes[0].fog,
      fresh.state.preferences.worldV2.scenes[0].fog,
    );
    assert.deepEqual(projected.preferences.audienceVision, fresh.state.preferences.audienceVision);
    assert.equal(projected.preferences.audienceVision.source.x, 12);
    assert.equal(projected.preferences.worldV2.scenes[0].fog.exploredByParty['party-a'], undefined);
    assert.equal(Object.keys((await durableWorld(runtime.mapDir)).exploration.jobs).length, 1);

    player.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('a host can retrieve a player-only invitation and decline a waiting guest without creating a user', async () => {
  const runtime = await startServer({ RPGMAP_JOIN_CODE: '741852' });
  try {
    const gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const invite = waitForMessage(gm.ws, message => message.type === 'access.invite');
    gm.ws.send(JSON.stringify({ type: 'access.invite.request' }));
    const guestInvite = await invite;
    assert.equal(guestInvite.joinCode, '741852');
    assert.deepEqual(Object.keys(guestInvite).sort(), ['joinCode', 'type', 'urls']);
    const guest = await openAndHello(runtime.url, { name: 'Guest', requestedRole: 'player', joinCode: guestInvite.joinCode });
    assert.equal(guest.welcome.identity.status, 'pending');
    const refused = waitForMessage(guest.ws, message => message.type === 'error');
    gm.ws.send(JSON.stringify({ type: 'access.user.decline', sessionId: guest.welcome.session.id }));
    assert.equal((await refused).code, 'join_declined');
    const snapshot = waitForMessage(gm.ws, message => message.type === 'access.snapshot');
    gm.ws.send(JSON.stringify({ type: 'access.request' }));
    assert.equal((await snapshot).users.some(user => user.name === 'Guest'), false);
    gm.ws.close();
  } finally { await stopServer(runtime); }
});

test('GM can pre-create a User and Player can bind it with a reusable Player Key', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const state = initialWorld();
    const init = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await init;

    const keyPromise = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Prepared Player', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    const keyMessage = await keyPromise;
    assert.match(keyMessage.claimCode, /^[0-9A-F]{16}$/);

    const player = await openAndHello(runtime.url, { name: 'Anything', requestedRole: 'player', claimCode: keyMessage.claimCode });
    assert.equal(player.welcome.identity.status, 'active');
    assert.equal(player.welcome.session.name, 'Prepared Player');
    assert.equal(player.welcome.permissions.defaultActorId, 'actor-a');
    player.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

async function claimRosterPlayer(runtime, gm, name, settings = {}) {
  const claim = waitForMessage(gm.ws, m => m.type === 'access.claim' && m.user?.name === name);
  gm.ws.send(JSON.stringify({ type: 'access.user.create', name, ...settings }));
  return openAndClaim(runtime.url, { name, claimCode: (await claim).claimCode });
}

test('combat messages with token or actor lists remain audience safe in document commits and snapshots', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, m => m.type === 'world.snapshot' && m.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initialized;
    const observer = await claimRosterPlayer(runtime, gm, 'Unassigned');
    const owner = await claimRosterPlayer(runtime, gm, 'Owner', { ownership: { 'actor-a': 'owner' } });
    const peers = [gm, owner, observer];
    const operationId = 'combat-roster-append';
    const messages = [
      { text: 'Public message' },
      { text: 'Private combat arrival', event: 'combat', data: { event: 'enter', tokenIds: ['token-a'] } },
      { text: 'Private combat addition', event: 'combat', data: { event: 'add', roster: { targetActorIds: ['actor-a'] } } },
      { text: 'Deleted target', event: 'combat', data: { event: 'add', tokenIds: ['token-a','deleted-token'] } },
    ];
    const commits = peers.map(({ws}) => waitForMessage(ws, m =>
      m.type === 'document.batch.committed' && m.operationId === operationId));
    const ack = waitForMessage(gm.ws, m => m.type === 'document.batch.ack' && m.operationId === operationId);
    gm.ws.send(JSON.stringify({
      type: 'document.batch', operationSchema: WORLD_OPERATION_SCHEMA_VERSION, operationId, baseRevision: 1,
      writes: messages.map((data, i) => ({
        action: 'append', document: { type: 'ChatMessage', id: 'combat-' + i, parent: null },
        intent: 'chat.append', data, precondition: {},
      })),
    }));
    assert.equal((await ack).revision, 2);
    const raw = await Promise.all(commits);
    const snapshots = await Promise.all(peers.map(({ws}) => requestWorldSnapshot(ws)));
    for (const [i,count] of [4,3,1].entries()) {
      assert.equal(raw[i].revision, 2);
      const expected = messages.slice(0,count).map(m => m.text);
      const rows = raw[i].changes.filter(change => change.document.type === 'ChatMessage');
      assert.deepEqual(rows.map(row => row.changed.text), expected);
      assert.deepEqual(snapshots[i].state.preferences.chatSystem.messages.map(m => m.text), expected);
    }
    assert.doesNotMatch(JSON.stringify(raw[2]), /Private combat|token-a|actor-a|deleted-token/);
    for (const peer of peers) peer.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('only GM and self receive actor bindings in online presence and offline access snapshots', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initialized;
    const observer = await claimRosterPlayer(runtime, gm, 'Unassigned');
    const owner = await claimRosterPlayer(runtime, gm, 'Owner', { ownership: { 'actor-a': 'owner' }, defaultActorId: 'actor-a',
      placementGrants: { actorIds: ['actor-a'] } });
    const id = owner.welcome.session.userId;
    assert.ok(id);
    assert.equal(owner.welcome.session.defaultActorId, 'actor-a');
    assert.equal(observer.welcome.session.defaultActorId, null);
    const findUser = snapshot => snapshot.users.find(user => user.id === id);
    const findClient = message => message.clients.find(client => client.userId === id);
    const nextRoster = ({ws}) => Promise.all([
      waitForMessage(ws, m => m.type === 'presence' && findClient(m)),
      waitForMessage(ws, m => m.type === 'access.snapshot' && findUser(m)?.online),
    ]);
    const rosters = [gm, owner, observer].map(nextRoster);
    // Broadcast to all three current connections in one transaction.
    owner.ws.send(JSON.stringify({ type: 'access.self.default', actorId: 'actor-a' }));
    const [gmRoster, ownerRoster, observerRoster] = await Promise.all(rosters);
    for (const [presence, access] of [gmRoster, ownerRoster]) {
      assert.equal(findClient(presence).defaultActorId, 'actor-a');
      assert.equal(findUser(access).defaultActorId, 'actor-a');
      assert.equal(findUser(access).ownership['actor-a'], 'owner');
    }
    const limited = findClient(observerRoster[0]);
    assert.equal(limited.name, 'Owner');
    assert.equal(Object.hasOwn(limited,'defaultActorId'), false);
    const offline = [gm, observer].map(({ws}) => waitForMessage(ws, m =>
      m.type === 'access.snapshot' && findUser(m)?.online === false));
    owner.ws.close();
    const [gmOffline, observerOffline] = await Promise.all(offline);
    assert.equal(findUser(gmOffline).defaultActorId, 'actor-a');
    for (const snapshot of [observerRoster[1], observerOffline]) {
      const profile = findUser(snapshot);
      assert.equal(profile.name, 'Owner');
      for (const key of ['defaultActorId','ownership','placementGrants']) assert.equal(Object.hasOwn(profile,key), false);
      assert.doesNotMatch(JSON.stringify(profile), /actor-a/);
    }
    observer.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('Actor ownership batch API is atomic, revisioned, and protects default OWNER', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialWorldV2(), reason: 'init' }));
    await initialized;

    const firstClaim = waitForMessage(gm.ws, message => message.type === 'access.claim' && message.user?.name === 'Observer');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Observer', ownership: {} }));
    const first = await firstClaim;
    const secondClaim = waitForMessage(gm.ws, message => message.type === 'access.claim' && message.user?.name === 'Owner');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Owner', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    const second = await secondClaim;

    const snapshotPromise = waitForMessage(gm.ws, message => message.type === 'access.snapshot' && message.users?.length === 2);
    gm.ws.send(JSON.stringify({ type: 'access.request' }));
    const snapshot = await snapshotPromise;
    assert.ok(snapshot.revision >= 2);

    const ackPromise = waitForMessage(gm.ws, message => message.type === 'access.actor-ownership.ack' && message.operationId === 'ownership-1');
    gm.ws.send(JSON.stringify({
      type: 'access.actor-ownership.update', operationId: 'ownership-1', baseRevision: snapshot.revision,
      actorId: 'actor-a', changes: [{ userId: first.user.id, level: 'limited' }],
    }));
    const ack = await ackPromise;
    assert.equal(ack.revision, snapshot.revision + 1);
    assert.deepEqual(ack.results, [{ userId: first.user.id, level: 'limited' }]);

    const stalePromise = waitForMessage(gm.ws, message => message.type === 'access.actor-ownership.denied' && message.operationId === 'ownership-stale');
    gm.ws.send(JSON.stringify({
      type: 'access.actor-ownership.update', operationId: 'ownership-stale', baseRevision: snapshot.revision,
      actorId: 'actor-a', changes: [{ userId: first.user.id, level: 'observer' }],
    }));
    assert.equal((await stalePromise).code, 'access_revision_conflict');

    const defaultOwnerPromise = waitForMessage(gm.ws, message => message.type === 'access.actor-ownership.denied' && message.operationId === 'ownership-default');
    gm.ws.send(JSON.stringify({
      type: 'access.actor-ownership.update', operationId: 'ownership-default', baseRevision: ack.revision,
      actorId: 'actor-a', changes: [{ userId: second.user.id, level: 'observer' }],
    }));
    assert.equal((await defaultOwnerPromise).code, 'default_actor_owner_required');

    const finalSnapshotPromise = waitForMessage(gm.ws, message => message.type === 'access.snapshot' && message.revision === ack.revision);
    gm.ws.send(JSON.stringify({ type: 'access.request' }));
    const finalSnapshot = await finalSnapshotPromise;
    assert.equal(finalSnapshot.users.find(user => user.id === first.user.id).ownership['actor-a'], 'limited');
    assert.equal(finalSnapshot.users.find(user => user.id === second.user.id).ownership['actor-a'], 'owner');
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('GM public profile update reaches a connected LIMITED player as a safe patch', async () => {
  const runtime = await startServer();
  try {
    const gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: initialTokenVisionWorld(), reason: 'init' }));
    await initialized;

    const claimPromise = waitForMessage(gm.ws, message => message.type === 'access.claim' && message.user?.name === 'Limited Viewer');
    gm.ws.send(JSON.stringify({
      type: 'access.user.create', name: 'Limited Viewer', defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner', 'actor-b': 'limited' },
    }));
    const claim = await claimPromise;
    const player = await openAndClaim(runtime.url, {
      name: 'Limited Viewer', claimCode: claim.claimCode, visionSourceTokenId: 'token-a',
    });
    const initialRestricted = player.welcome.world.state.preferences.worldV2.actors
      .find(actor => actor.id === 'actor-b');
    assert.equal(initialRestricted.audienceRestricted, true);
    assert.deepEqual(initialRestricted.system, {});

    const playerCommitPromise = waitForMessage(player.ws, message =>
      message.type === 'world.operation.committed' && message.operationId === 'public-profile-live-1');
    const gmCommitPromise = waitForMessage(gm.ws, message =>
      message.type === 'world.operation.committed' && message.operationId === 'public-profile-live-1');
    gm.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'public-profile-live-1', baseRevision: 1,
      operations: [{ type: 'actor.publicProfile.update', payload: {
        actorId: 'actor-b', publicProfile: {
          summary: '城门附近的已知敌人', appearance: '披着灰色斗篷', knownFacts: ['行动谨慎'],
          visibleStatusDefinitionIds: ['status-invisible'],
        },
      } }],
    }));
    const [playerCommit, gmCommit] = await Promise.all([playerCommitPromise, gmCommitPromise]);
    assert.equal(gmCommit.revision, 2);
    const projectedActor = applyDocumentChanges(player.welcome.world.state, playerCommit.changes)
      .preferences.worldV2.actors.find(actor => actor.id === 'actor-b');
    assert.deepEqual(projectedActor.publicProfile, {
      schemaVersion: 1, summary: '城门附近的已知敌人', appearance: '披着灰色斗篷',
      knownFacts: ['行动谨慎'], visibleStatusDefinitionIds: ['status-invisible'],
    });
    assert.deepEqual(projectedActor.system, {});
    assert.deepEqual(projectedActor.effects, []);
    assert.equal(JSON.stringify(projectedActor).includes('health'), false);
    player.ws.close();
    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('GM Secret is mandatory; duplicate World IDs and client-forged system chat are rejected', async () => {
  const runtime = await startServer({
    RPGMAP_JOIN_CODE: '654321',
    RPGMAP_GM_SECRET: 'GM-TEST-SECRET',
  });
  try {
    const missingSecret = await openSocket(runtime.url);
    const missingSecretError = waitForMessage(missingSecret, message => message.type === 'error');
    missingSecret.send(JSON.stringify({
      type: 'hello', capabilities: { occlusion: 1 }, name: 'No Secret', requestedRole: 'gm',
      operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
      statusSchema: STATUS_SCHEMA_VERSION,
      accessSchema: ACCESS_SCHEMA_VERSION,
    }));
    assert.equal((await missingSecretError).code, 'gm_secret_required');
    missingSecret.close();

    const gm = await openAndHello(runtime.url, { name: 'LAN GM', requestedRole: 'gm', gmSecret: 'GM-TEST-SECRET', joinCode: '' });
    assert.equal(gm.welcome.session.role, 'gm');

    const world = initialWorldV2();
    world.preferences.chatSystem.messages = Array.from({ length: 500 }, (_, index) => ({
      id: `old-${index}`, type: 'chat', text: `old ${index}`, createdAt: '2026-01-01T00:00:00.000Z',
    }));
    const initialized = waitForMessage(gm.ws, message => message.type === 'world.snapshot' && message.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state: world, reason: 'init' }));
    await initialized;

    const duplicate = clone(world);
    duplicate.preferences.worldV2.actors.push(clone(duplicate.preferences.worldV2.actors[0]));
    const duplicateDenied = waitForMessage(gm.ws, message => message.type === 'error');
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 1, state: duplicate, reason: 'file-import:duplicate-id' }));
    assert.equal((await duplicateDenied).code, 'duplicate_id');

    await sendWorldOperationsAndWait(gm.ws, {
      type: 'world.operation', operationId: 'chat-append-1', baseRevision: 1,
      operations: [{ type: 'chat.append', payload: { event: 'system', text: 'server-owned event' } }],
    });
    const appended = await requestWorldSnapshot(gm.ws);
    assert.equal(appended.state.preferences.chatSystem.messages.length, 500);
    assert.equal(appended.state.preferences.chatSystem.messages.some(message => message.id === 'old-0'), false);
    assert.equal(appended.state.preferences.chatSystem.messages.at(-1).sender.name, 'LAN GM');

    const claim = waitForMessage(gm.ws, message => message.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'LAN Player', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    const playerKey = await claim;
    const player = await openAndHello(runtime.url, { name: 'LAN Player', requestedRole: 'player', joinCode: '654321', claimCode: playerKey.claimCode });
    const forgedSystem = waitForMessage(player.ws, message => message.type === 'world.operation.denied');
    player.ws.send(JSON.stringify({
      type: 'world.operation', operationId: 'forged-chat-1', baseRevision: 2,
      operations: [{ type: 'chat.append', payload: {
        event: 'system', text: 'forged system entry', sender: { name: 'fake' },
      } }],
    }));
    assert.equal((await forgedSystem).code, 'chat_type_forbidden');
    player.ws.close();

    const badPlayer = await openSocket(runtime.url);
    const errorPromise = waitForMessage(badPlayer, message => message.type === 'error');
    badPlayer.send(JSON.stringify({
      type: 'hello', capabilities: { occlusion: 1 }, name: 'Bad Player', requestedRole: 'player', joinCode: '000000',
      operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
      statusSchema: STATUS_SCHEMA_VERSION,
      accessSchema: ACCESS_SCHEMA_VERSION,
    }));
    assert.equal((await errorPromise).code, 'invalid_join_code');
    badPlayer.close();

    gm.ws.close();
  } finally {
    await stopServer(runtime);
  }
});

test('LAN validates Lanzhou house entry, return, recycling and re-entry against installed maps', async () => {
  const { MapPackageStore } = await import('../deployment/local-server/package-store.mjs');
  const { buildLazyTemplateInstanceScene, planTemplateInstanceExit } = await import('../src/engine/portals.js');
  const dir = await mkdtemp(path.join(tmpdir(), 'rpgmap-house-'));
  let runtime, gm;
  try {
    const maps = await new MapPackageStore({ root: path.join(dir, 'packages', 'maps') }).initialize();
    const bundle = await maps.install(await readFile(new URL('../resources/bundled-maps/北宋兰州城-1.3.0.rpgmap', import.meta.url)));
    const market = maps.getRegionBundleScene(bundle, 'district-hub');
    const templateMapPackage = maps.getRegionBundleScene(bundle, 'house-template');
    const portal = market.portals.find(p => p.templateSceneKey === 'house-template');
    const state = initialWorldV2();
    const seed = state.preferences.worldV2.scenes[0];
    seed.mapPackage = { id: market.id, version: bundle.version };
    Object.assign(seed.tokens[0], { x: portal.x, y: portal.y, floorId: portal.floorId });
    seed.tokens.length = 1;
    state.preferences.entitySystem.tokens = structuredClone(seed.tokens);
    state.preferences.worldV2 = maps.completeRegionWorld(state.preferences.worldV2);
    runtime = await startServer({}, dir);
    gm = await openAndHello(runtime.url, { name: 'Portal GM', requestedRole: 'gm' });
    const ready = waitForMessage(gm.ws, m => m.type === 'world.snapshot' || m.type === 'world.denied');
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    const initial = await ready;
    assert.equal(initial.type, 'world.snapshot', initial.code);
    let world = initial.state.preferences.worldV2;
    let revision = initial.revision;
    const active = () => world.scenes.find(s => s.id === world.activeSceneId);
    async function transfer(target, point, before, after = []) {
      const source = active(), token = source.tokens[0];
      const operationId = 'lan-house-' + revision;
      const reply = waitForMessage(gm.ws, m => m.operationId === operationId
        && ['world.operation.ack', 'world.operation.denied'].includes(m.type));
      gm.ws.send(JSON.stringify({ type: 'world.operation', operationId, baseRevision: revision, operations: [
        ...before,
        { type: 'token.delete', payload: { sceneId: source.id, tokenId: token.id } },
        { type: 'token.upsert', payload: { sceneId: target.id, token: { ...token, x: point.x, y: point.y, floorId: point.floorId } } },
        { type: 'scene.activate', payload: { sceneId: target.id } },
        ...after,
      ] }));
      const result = await reply;
      assert.equal(result.type, 'world.operation.ack', result.code + ' ' + result.message);
      const snapshot = await requestWorldSnapshot(gm.ws);
      assert.equal(snapshot.revision, ++revision);
      world = snapshot.state.preferences.worldV2;
      assert.equal(world.activeSceneId, target.id);
      assert.equal(active().tokens[0].id, token.id);
      assert.equal(world.scenes.flatMap(s => s.tokens).filter(t => t.id === token.id).length, 1);
    }
    for (let i = 0; i < 2; i++) {
      const parent = active();
      const templateScene = structuredClone(world.regionBundleTemplates[bundle.id]['house-template']);
      if (i) templateScene.fog = { party: {}, version: 1 };
      const house = buildLazyTemplateInstanceScene({ world, sourceScene: parent, portal, templateScene, templateMapPackage });
      const back = house.dynamicPortals[0];
      assert.equal(back.targetSceneId, parent.id);
      await transfer(house, back, [{ type: 'scene.upsert', payload: { scene: house } }]);
      assert.equal(active().fog.schemaVersion, 1);
      assert.equal(active().fog.cellSizeMeters, 5);
      assert.ok(active().fog.exploredByParty);
      const plan = planTemplateInstanceExit({ world, leavingScene: active(), remainingTokens: [] });
      assert.ok(plan.recycled);
      await transfer(parent, portal, plan.preOps, plan.postOps);
      assert.ok(!world.scenes.some(s => s.id === house.id));
      assert.deepEqual(active().exploredPortalIds, [portal.id]);
    }
    assert.equal((await durableWorld(dir)).revision, revision);
  } finally {
    gm?.ws.close();
    if (runtime) await stopServer(runtime);
    else await rm(dir, { recursive: true, force: true, maxRetries: 6 });
  }
});

test('LAN house requests require GM review, revalidate movers, and return to the original market entrance', async t => {
  const { MapPackageStore } = await import('../deployment/local-server/package-store.mjs');
  const dir = await mkdtemp(path.join(tmpdir(), 'rpgmap-portal-review-'));
  const maps = await new MapPackageStore({ root: path.join(dir, 'packages', 'maps') }).initialize();
  const bundle = await maps.install(await readFile(new URL('../resources/bundled-maps/北宋兰州城-1.3.0.rpgmap', import.meta.url)));
  const market = maps.getRegionBundleScene(bundle, 'district-hub');
  const portal = market.portals.find(p => p.templateSceneKey === 'house-template');
  const state = initialTokenVisionWorld();
  const seed = state.preferences.worldV2.scenes[0];
  seed.mapPackage = { id: market.id, version: bundle.version };
  seed.settings.lineOfSightEnabled = true;
  const [scout, enemy] = seed.tokens;
  seed.tokens.length = 2;
  Object.assign(scout, { x: 23.7, y: 15.7, floorId: portal.floorId });
  Object.assign(enemy, { x: 23.7, y: 12.5, floorId: portal.floorId });
  state.preferences.entitySystem.tokens = structuredClone(seed.tokens);
  state.preferences.worldV2 = maps.completeRegionWorld(state.preferences.worldV2);
  const runtime = await startServer({ RPGMAP_MCP_ENABLED:'1', RPGMAP_MCP_READONLY:'1', RPGMAP_MCP_SECRET:'test-map-view' }, dir);
  let gm, player;
  t.after(async () => { gm?.ws.close(); player?.ws.close(); await stopServer(runtime); });
  gm = await openAndHello(runtime.url, { name: 'Portal GM', requestedRole: 'gm' });
  const ready = waitForMessage(gm.ws, m => m.type === 'world.snapshot' || m.type === 'world.denied');
  gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
  assert.equal((await ready).type, 'world.snapshot');
  const claim = waitForMessage(gm.ws, m => m.type === 'access.claim');
  gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Scout', defaultActorId: scout.actorId, ownership: { [scout.actorId]: 'owner' } }));
  const scoutAccess = await claim;
  player = await openAndClaim(runtime.url, { name: 'Scout', claimCode: scoutAccess.claimCode });
  async function playerView(focusTokenId, refused = false) {
    const response = await fetch(runtime.httpUrl + '/mcp', { method: 'POST', headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer test-map-view' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'get_map_state', arguments: { view: 'player', viewerUserId: scoutAccess.user.id, focusTokenId } } }) });
    const reply = await response.json();
    assert.equal(Boolean(reply.result?.isError), refused);
    return JSON.parse(reply.result.content[0].text);
  }
  const source = waitForMessage(player.ws, m => m.type === 'vision.source.ack');
  player.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: scout.id }));
  await source;
  const active = async client => {
    const { state: snapshot } = await requestWorldSnapshot(client.ws);
    const w = snapshot.preferences.worldV2;
    return w.scenes.find(s => s.id === w.activeSceneId);
  };
  let seq = 0;
  async function mutate(type, data) {
    await waitForExplorationDrained(runtime);
    const { revision } = await requestWorldSnapshot(gm.ws);
    const operationId = testOperationId(revision, 'portal-test-' + (++seq), type);
    const reply = waitForMessage(gm.ws, m => m.operationId === operationId && /\.(ack|denied)$/.test(m.type));
    gm.ws.send(JSON.stringify({ type: 'world.operation', operationId, baseRevision: revision,
      operations: [{ type, payload: { sceneId: seed.id, ...data } }] }));
    const result = await reply;
    assert.equal(result.type, 'world.operation.ack', result.message);
  }
  const visible = async () => (await active(player)).tokens.some(t => t.id === enemy.id);
  for (const shuttered of [true, false, true, false]) {
    await mutate('scene.window.shutter', { featureId: 'market-east-win-south', shuttered });
    assert.equal(await visible(), !shuttered, 'enemy visibility behind the east courtyard window');
    const result = await playerView(scout.id);
    assert.equal(result.tokens.some(t => t.tokenId === enemy.id), !shuttered);
    assert.equal(result.tokens.find(t => t.tokenId === scout.id).controlled, true);
    assert.equal(result.interactions.windows.length, 1);
    const nearby = result.interactions.windows[0];
    assert.equal(nearby.featureId, 'market-east-win-south');
    assert.equal(nearby.canToggleShutter, true);
    assert.equal(nearby.available, !shuttered);
    assert.ok(!('triggers' in result.interactions) && !('targets' in result.interactions));
    assert.equal((await playerView(enemy.id, true)).code, 'vision_source_forbidden');
  }
  const result = (client, message) => {
    const done = waitForMessage(client.ws, m => m.type === 'portal.result');
    client.ws.send(JSON.stringify(message));
    return done;
  };
  const request = { type: 'portal.request', sceneId: seed.id, portalId: portal.id, tokenIds: [scout.id] };
  const ask = async () => {
    const prompt = waitForMessage(gm.ws, m => m.type === 'portal.review');
    const sent = await result(player, request);
    assert.equal(sent.code, null, sent.message);
    return (await prompt).requestId;
  };
  assert.equal((await result(player, { ...request, tokenIds: [enemy.id] })).code, 'portal_permission_denied');
  assert.equal((await result(player, request)).code, 'portal_out_of_range');
  const move = x => mutate('token.move', { tokenId: scout.id, placement: 'map', x, y: portal.y });
  await move(portal.x);
  const review = { type: 'portal.review', requestId: await ask(), approved: true };
  assert.equal((await result(player, request)).code, 'portal_request_pending');
  assert.equal((await result(player, review)).code, 'portal_review_denied');
  assert.equal((await active(gm)).id, seed.id);
  await move(portal.x - 5);
  assert.equal((await result(gm, review)).code, 'portal_out_of_range');
  assert.equal((await result(gm, review)).code, 'portal_review_denied');
  await move(portal.x);
  const rejected = waitForMessage(player.ws, m => m.type === 'portal.result' && m.code === 'portal_rejected');
  gm.ws.send(JSON.stringify({ ...review, requestId: await ask(), approved: false }));
  await rejected;
  assert.equal((await active(gm)).id, seed.id);
  async function approve() {
    const requestId = await ask();
    const ack = waitForMessage(gm.ws, m => m.operationId === requestId && /\.(ack|denied)$/.test(m.type));
    const granted = waitForMessage(player.ws, m => m.type === 'portal.result');
    gm.ws.send(JSON.stringify({ ...review, requestId, targetX: 0, targetY: 0 }));
    const reply = await ack;
    assert.equal(reply.type, 'document.batch.ack', reply.message);
    assert.equal((await granted).code, null);
    assert.equal((await result(gm, { ...review, requestId })).code, 'portal_review_denied');
    return active(player);
  }
  // Keep the first visit genuinely clean. The split party below deliberately
  // explores the same home and must keep that exploration after returning.
  const cleared = waitForMessage(player.ws, m => m.type === 'vision.source.ack');
  player.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: null }));
  await cleared;
  const house = await approve();
  const back = house.dynamicPortals.find(p => p.isReturnPortal);
  assert.equal(back.targetSceneId, seed.id);
  assert.equal(house.tokens.find(t => t.id === scout.id).x, back.x);
  request.sceneId = house.id;
  request.portalId = back.id;
  const returned = await approve();
  assert.equal(returned.id, seed.id);
  const token = returned.tokens.find(t => t.id === scout.id);
  assert.deepEqual([token.x, token.y, token.floorId], [portal.x, portal.y, portal.floorId]);
  const disk = (await durableWorld(dir)).state.preferences.worldV2;
  assert.ok(!disk.scenes.some(s => s.id === house.id));
  assert.equal(disk.scenes.flatMap(s => s.tokens).filter(t => t.id === scout.id).length, 1);

  // With split routing the same approval changes only the requesting party.
  const groupId = 'scouts';
  await mutate('scene.party', { action: 'assign', name: '侦察队', groupId, userIds: [player.bound.userId],
    tokenIds: [scout.id], targetSceneId: seed.id });
  request.sceneId = seed.id;
  request.portalId = portal.id;
  const pending = await ask();
  const cancelled = waitForMessage(player.ws, m => m.type === 'portal.result' && m.code === 'portal_out_of_range');
  await move(portal.x - 5);
  await cancelled;
  await move(portal.x);
  assert.equal((await result(gm, { ...review, requestId: pending })).code, 'portal_review_denied');
  const separate = await approve();
  assert.notEqual(separate.id, seed.id);
  assert.equal((await active(gm)).id, seed.id);
  assert.equal((await active(gm)).tokens.some(t => t.id === scout.id), false);
  assert.equal(separate.tokens.some(t => t.id === scout.id), true);
  const route = (await requestWorldSnapshot(gm.ws)).state.preferences.worldV2.sceneRouting;
  assert.equal(route.groups.find(g => g.id === groupId).sceneId, separate.id);
  const sourceInHouse = waitForMessage(player.ws, m => m.type === 'vision.source.ack');
  player.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: scout.id }));
  await sourceInHouse;
  const explored = await waitForExplorationDrained(runtime);
  const exploredHouse = explored.state.preferences.worldV2.scenes.find(s => s.id === separate.id);
  assert.ok(exploredHouse.fog.exploredByParty['party-a']);
  assert.equal(explored.state.preferences.worldV2.activeSceneId, seed.id);
  request.sceneId = separate.id;
  request.portalId = separate.dynamicPortals.find(p => p.isReturnPortal).id;
  const reunited = await approve();
  assert.equal(reunited.id, seed.id);
  const keptHouse = (await durableWorld(dir)).state.preferences.worldV2.scenes.find(s => s.id === separate.id);
  assert.deepEqual(keptHouse?.fog.exploredByParty['party-a'], exploredHouse.fog.exploredByParty['party-a']);
  assert.equal((await active(gm)).id, seed.id);
  assert.equal(reunited.tokens.filter(t => t.id === scout.id).length, 1);
  await mutate('scene.party', { action: 'return', groupId });
  request.sceneId = seed.id;
  request.portalId = portal.id;
  assert.equal((await result(player, request)).code, 'portal_group_required');
  await mutate('scene.party', { action: 'disband' });
  assert.equal((await active(player)).id, seed.id);
});

test('LAN creates canonical owned summons and orbs without generic template grants', async () => {
  const { worldOperationsToDocumentWrites } = await import('../src/documents/protocol.js');
  const { affiliationSpawnOperation } = await import('../src/ui/affiliations-panel.js');
  let runtime = await startServer();
  let gm, player, coOwner;
  try {
    gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const ready = waitForMessage(gm.ws, m => m.type === 'world.snapshot' && m.revision === 1);
    const state = initialWorldV2();
    const hero = createDefaultActor({ id: 'actor-a', name: 'Hero', type: 'pc', ruleset: infiniteHorrorRuleset });
    hero.system.inventory = [{ id: 'torch', name: 'Torch', quantity: 1, lighting: { brightCells: 2, dimCells: 4, lit: false } }];
    state.preferences.worldV2.actors[0] = hero;
    state.preferences.entitySystem.actors[0] = structuredClone(hero);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await ready;
    async function claimOwner(name) {
      const claim = waitForMessage(gm.ws, m => m.type === 'access.claim');
      gm.ws.send(JSON.stringify({ type: 'access.user.create', name, defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
      return openAndClaim(runtime.url, { name, claimCode: (await claim).claimCode });
    }
    player = await claimOwner('Player');
    coOwner = await claimOwner('Co-owner');
    let revision = 1, seq = 0;
    async function submit(client, type, payload, denied = null) {
      const operationId = testOperationId(revision, 'aff-' + (++seq), type);
      const reply = waitForMessage(client.ws, m => m.operationId === operationId && ['document.batch.ack','document.batch.denied'].includes(m.type));
      client.ws.send(JSON.stringify({ type: 'document.batch', operationSchema: WORLD_OPERATION_SCHEMA_VERSION, operationId, baseRevision: revision,
        writes: worldOperationsToDocumentWrites([{ type, payload: { sceneId: 'scene-test', ...payload } }], { worldId: 'world-test', sceneId: 'scene-test', operationId }) }));
      const result = await reply;
      assert.equal(result.type, denied ? 'document.batch.denied' : 'document.batch.ack', type + ': ' + result.code + ' ' + result.message);
      if (denied) assert.equal(result.code, denied);
      else revision++;
      const snapshot = await requestWorldSnapshot(gm.ws);
      assert.equal(snapshot.revision, revision);
      return snapshot.state.preferences.worldV2;
    }
    function fromForm(kind, tokenId, values) {
      const fields = new FormData();
      for (const [key, value] of Object.entries(values)) fields.set(key, value);
      return affiliationSpawnOperation(kind, fields, { sceneId: 'scene-test', tokenId, ownerTokenId: 'token-a' }).payload;
    }
    const spawn = fromForm('summon', 'owl', { name: 'Owl', affiliationType: 'summon', shareVision: 'on',
      shareMode: 'add', darkvisionCells: 12, truesightCells: 0, followOnTransition: 'on' });
    await submit(player, 'token.affiliation.spawn', { ...spawn, ownerTokenId: 'token-b' }, 'token_not_controlled');
    await submit(player, 'token.affiliation.spawn', { ...spawn, sceneId: 'stale-scene' }, 'scene_not_active');
    await submit(gm, 'token.affiliation.spawn', { ...spawn, tokenId: 'gm-owl' });
    await submit(player, 'token.affiliation.dismiss', { tokenId: 'gm-owl' }, 'token_not_controlled');
    const lookup = (w, id) => w.scenes[0].tokens.find(t => t.id === id);
    const owl = await submit(player, 'token.affiliation.spawn', spawn);
    assert.equal(lookup(owl, 'owl').effects[0].visionShare.mode, 'add');
    assert.equal(lookup(owl, 'owl').followOnTransition, true);
    const move = { tokenId: 'owl', placement: 'map', x: 14, y: 10 };
    await submit(coOwner, 'token.move', move, 'token_not_controlled');
    await submit(coOwner, 'token.affiliation.dismiss', { tokenId: 'owl' }, 'token_not_controlled');
    await submit(player, 'token.move', { ...move, tokenId: 'gm-owl' }, 'token_not_controlled');
    await submit(player, 'token.move', move);
    for (const mode of ['replace','off','add']) {
      const changed = await submit(player, 'token.affiliation.share', { tokenId: 'owl', mode });
      assert.equal(lookup(changed, 'owl').effects[0]?.visionShare.mode ?? 'off', mode);
    }
    const world = await submit(player, 'token.affiliation.spawn', fromForm('light', 'orb', { name: 'Orb', brightCells: 0, dimCells: 4 }));
    assert.equal(lookup(world, 'orb').effects[0].lightSource.brightCells, 0);
    assert.equal(lookup(world, 'orb').effects[0].lightSource.dimCells, 4);
    assert.equal(lookup(world, 'orb').effects[0].visionShare, undefined);
    for (const token of world.scenes[0].tokens) for (const effect of token.effects || []) {
      assert.ok(world.statusDefinitions.some(def => def.id === effect.definitionId));
      assert.equal(effect.name, undefined);
    }
    for (const active of [true, false]) {
      const lit = await submit(player, 'actor.itemLight', { actorId: 'actor-a', itemId: 'torch', active });
      const actor = lit.actors.find(a => a.id === 'actor-a');
      assert.equal(actor.effects.some(e => e.lightSource?.sourceItemId === 'torch'), active);
      assert.equal(actor.system.inventory[0].lighting.lit, active);
    }
    const { userId, authToken } = player.bound;
    const closed = new Promise(resolve => player.ws.addEventListener('close', resolve, { once: true }));
    player.ws.close();
    await closed;
    player = await openAndHello(runtime.url, { name: 'Player', requestedRole: 'player', userId, authToken });
    assert.equal(lookup(player.welcome.world.state.preferences.worldV2, 'owl').controllerPlayerId, userId);
    await submit(player, 'token.affiliation.share', { tokenId: 'owl', mode: 'off' });
    async function setOwner(level) {
      const changed = waitForMessage(player.ws, m => m.type === 'audience.snapshot' && m.reason === 'access.permissions.updated');
      gm.ws.send(JSON.stringify({ type: 'access.user.update', userId, defaultActorId: '', ownership: { 'actor-a': level } }));
      return (await changed).state.preferences.worldV2;
    }
    const revoked = await setOwner('observer');
    await submit(player, 'token.move', { ...move, x: 15 }, 'token_not_controlled');
    await submit(player, 'token.affiliation.share', { tokenId: 'owl', mode: 'add' }, 'token_not_controlled');
    await submit(player, 'token.affiliation.dismiss', { tokenId: 'orb' }, 'token_not_controlled');
    const deniedSource = waitForMessage(player.ws, m => m.type === 'vision.source.denied');
    player.ws.send(JSON.stringify({ type: 'vision.source.set', tokenId: 'owl' }));
    await deniedSource;
    assert.notEqual(lookup(revoked, 'owl')?.controllerPlayerId, userId);
    await setOwner('owner');
    for (const tokenId of ['owl','orb']) {
      const after = await submit(player, 'token.affiliation.dismiss', { tokenId });
      assert.ok(!lookup(after, tokenId));
      assert.ok(!after.actors.some(a => a.affiliationTokenId === tokenId));
    }
    await submit(gm, 'token.affiliation.dismiss', { tokenId: 'gm-owl' });
    assert.equal((await durableWorld(runtime.mapDir)).revision, revision);
    await stopServer(runtime, { removeMap: false });
    runtime = await startServer({}, runtime.mapDir);
    gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const restored = gm.welcome.world.state.preferences.worldV2;
    assert.equal(gm.welcome.world.revision, revision);
    assert.ok(!restored.scenes[0].tokens.some(token => token.affiliationType));
    assert.ok(!restored.actors.some(actor => actor.affiliationTokenId));
  } finally { gm?.ws.close(); player?.ws.close(); coOwner?.ws.close(); await stopServer(runtime); }
});

test('pit movement verifies the landing, keeps GM-only reposition and restores the depth on reconnect', async () => {
  const { worldOperationsToDocumentWrites } = await import('../src/documents/protocol.js');
  const runtime = await startServer();
  let gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld();
    const scene = state.preferences.worldV2.scenes[0];
    scene.sceneEvents = [{ id: 'crater', type: 'damage', objectIds: [], clipHits: [], destructionTier: 'L0',
      areaSnapshot: { id: 'blast', shape: 'circle', origin: { x: 14, y: 10 }, radius: 3 },
      craterPolygon: [[11, 7], [17, 7], [17, 13], [11, 13]] }];
    state.sceneEvents = structuredClone(scene.sceneEvents);
    const ready = waitForMessage(gm.ws, m => m.type === 'world.snapshot' && m.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await ready;
    const claim = waitForMessage(gm.ws, m => m.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Scout', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    player = await openAndClaim(runtime.url, { name: 'Scout', claimCode: (await claim).claimCode });
    let revision = 1;
    const position = snapshot => {
      const token = snapshot.state.preferences.worldV2.scenes[0].tokens.find(t => t.id === 'token-a');
      return [token.x, token.y, token.elevationMeters];
    };
    async function move(nonce, type, changes, denied) {
      const operationId = testOperationId(revision, nonce, type);
      const payload = { sceneId: scene.id, tokenId: 'token-a', placement: 'map', movementMode: 'walk', ...changes };
      const pending = waitForMessage(player.ws, m => m.operationId === operationId && ['document.batch.ack', 'document.batch.denied'].includes(m.type));
      player.ws.send(JSON.stringify({ type: 'document.batch', operationId, baseRevision: revision,
        operationSchema: WORLD_OPERATION_SCHEMA_VERSION, writes: worldOperationsToDocumentWrites([{ type, payload }],
          { worldId: 'world-test', sceneId: scene.id, operationId }) }));
      const result = await pending;
      assert.equal(result.type, denied ? 'document.batch.denied' : 'document.batch.ack', JSON.stringify(result));
      if (denied) assert.equal(result.code, denied);
      else revision++;
      assert.equal(result.revision, revision);
    }
    const jump = { x: 12.2, y: 10, elevationMeters: -1.524, verticalAction: 'pit-jump' };
    await move('pit-reposition', 'token.reposition', jump, 'token_reposition_gm_only');
    await move('pit-down', 'token.move', jump);
    assert.deepEqual(position(await requestWorldSnapshot(gm.ws)), [12.2, 10, -1.524]);
    const { userId, authToken } = player.bound;
    const closed = new Promise(resolve => player.ws.addEventListener('close', resolve, { once: true }));
    player.ws.close();
    await closed;
    player = await openAndHello(runtime.url, { name: 'Scout', requestedRole: 'player', userId, authToken });
    assert.deepEqual(position(player.welcome.world), [12.2, 10, -1.524]);
    const climb = { x: 9.8, y: 10, elevationMeters: 0, verticalAction: 'pit-climb' };
    await move('pit-teleport', 'token.move', { ...climb, x: 100 }, 'invalid_pit_destination');
    await move('pit-up', 'token.move', climb);
    assert.deepEqual(position(await requestWorldSnapshot(gm.ws)), [9.8, 10, 0]);
    assert.deepEqual(position(await durableWorld(runtime.mapDir)), [9.8, 10, 0]);
  } finally { gm?.ws.close(); player?.ws.close(); await stopServer(runtime); }
});

test('tavern window and light writes use controlled tokens and preserve GM and other players’ lights', async () => {
  const { worldOperationsToDocumentWrites } = await import('../src/documents/protocol.js');
  const { MapPackageStore } = await import('../deployment/local-server/package-store.mjs');
  const bytes = await readFile(new URL('../resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap', import.meta.url));
  const mapDir = await mkdtemp(path.join(tmpdir(), 'rpgmap-tavern-'));
  const store = await new MapPackageStore({ root: path.join(mapDir, 'packages', 'maps') }).initialize();
  await store.install(bytes);
  const runtime = await startServer({}, mapDir);
  let gm, player, other;
  try {
    gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld();
    const scene = state.preferences.worldV2.scenes[0];
    scene.mapPackage = { id: 'frontier-tavern-inn', version: '1.0.1' };
    scene.tokens = scene.tokens.slice(0, 2);
    Object.assign(scene.tokens[0], { x: 11.4, y: 20.25, floorId: 'L4-1' });
    state.preferences.entitySystem.tokens = structuredClone(scene.tokens);
    const ready = waitForMessage(gm.ws, m => m.type === 'world.snapshot' && m.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await ready;
    async function join(name) {
      const claim = waitForMessage(gm.ws, m => m.type === 'access.claim');
      gm.ws.send(JSON.stringify({ type: 'access.user.create', name, defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
      return openAndClaim(runtime.url, { name, claimCode: (await claim).claimCode });
    }
    player = await join('Scout');
    other = await join('Companion');
    let revision = 1, seq = 0;
    const snapshot = async () => (await requestWorldSnapshot(gm.ws)).state.preferences.worldV2.scenes[0];
    async function submit(client, type, fields, denied) {
      const operationId = testOperationId(revision, 'tavern-' + (++seq), type);
      const payload = { sceneId: scene.id, ...fields };
      const writes = worldOperationsToDocumentWrites([{ type, payload }], { worldId: 'world-test', sceneId: scene.id, operationId });
      const pending = waitForMessage(client.ws, m => m.operationId === operationId && ['document.batch.ack', 'document.batch.denied'].includes(m.type));
      client.ws.send(JSON.stringify({ type: 'document.batch', operationId, baseRevision: revision,
        operationSchema: WORLD_OPERATION_SCHEMA_VERSION, writes }));
      const result = await pending;
      assert.equal(result.type, denied ? 'document.batch.denied' : 'document.batch.ack', JSON.stringify(result));
      if (denied) assert.equal(result.code, denied, JSON.stringify(result));
      else revision++;
      assert.equal(result.revision, revision);
    }
    const window = { featureId: 'tavern-win-south-west', tokenId: 'token-a' };
    await submit(player, 'window.traverse', { ...window, tokenId: 'token-b' }, 'token_not_controlled');
    await submit(player, 'scene.window.shutter', { ...window, shuttered: true });
    assert.equal((await snapshot()).featureStates[window.featureId].shuttered, true);
    await submit(player, 'scene.window.shutter', { ...window, shuttered: false });
    await submit(player, 'window.traverse', window);
    assert.ok((await snapshot()).tokens.find(t => t.id === window.tokenId).y < 19.05);

    const light = { x: 12, y: 18, preset: 'normal', ownerId: 'gm', createdByRole: 'gm' };
    await submit(gm, 'light.place', { light: { ...light, id: 'fixed' } });
    await submit(player, 'light.place', { light: { ...light, id: 'mine' } });
    await submit(other, 'light.place', { light: { ...light, id: 'theirs' } });
    const before = (await snapshot()).lights;
    const mine = before.find(l => l.id === 'mine');
    assert.equal(mine.ownerId, player.bound.userId);
    assert.equal(mine.createdByRole, 'player');
    assert.equal(before.find(l => l.id === 'theirs').ownerId, other.bound.userId);
    for (const lightId of ['fixed', 'theirs']) {
      await submit(player, 'light.move', { lightId, x: 14, y: 18 }, 'light_not_owned');
      await submit(player, 'light.move', { lightId, lightIds: ['mine'], x: 14, y: 18 }, 'light_not_owned');
      await submit(player, 'light.update', { lightIds: ['mine', lightId], patch: { state: 'destroyed' } }, 'light_not_owned');
      await submit(player, 'light.remove', { lightIds: ['mine', lightId] }, 'light_not_owned');
    }
    assert.deepEqual((await snapshot()).lights, before);
    await submit(player, 'light.move', { lightId: 'mine', x: 13, y: 17 });
    await submit(player, 'light.update', { lightIds: ['mine'], patch: { state: 'extinguished' } });
    const moved = (await snapshot()).lights.find(l => l.id === 'mine');
    assert.deepEqual([moved.x, moved.y, moved.state], [13, 17, 'extinguished']);
    await submit(player, 'light.remove', { lightIds: ['mine'] });
    const saved = await durableWorld(runtime.mapDir);
    assert.equal(saved.revision, revision);
    assert.deepEqual(saved.state.preferences.worldV2.scenes[0].lights, before.filter(l => l.id !== 'mine'));
  } finally { gm?.ws.close(); player?.ws.close(); other?.ws.close(); await stopServer(runtime); }
});

test('a player can drop only their own nearby token through a live tavern slab breach', async () => {
  const { worldOperationsToDocumentWrites } = await import('../src/documents/protocol.js');
  const { MapPackageStore } = await import('../deployment/local-server/package-store.mjs');
  const { inspectMapArchive } = await import('../src/packages/map-archive.js');
  const { commitProgressiveDamageEvent } = await import('../src/engine/state.js');
  const { listScenePortals } = await import('../src/engine/portals.js');
  const bytes = await readFile(new URL('../resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap', import.meta.url));
  const { data: map } = inspectMapArchive(bytes);
  const mapDir = await mkdtemp(path.join(tmpdir(), 'rpgmap-slab-'));
  const store = await new MapPackageStore({ root: path.join(mapDir, 'packages', 'maps') }).initialize();
  await store.install(bytes);
  const runtime = await startServer({}, mapDir);
  let gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld();
    const scene = state.preferences.worldV2.scenes[0];
    scene.mapPackage = { id: map.id, version: map.version };
    const [owner, foreign] = scene.tokens;
    Object.assign(owner, { x: 18.7, y: 15.5, floorId: 'L4-2', elevationMeters: 3 });
    Object.assign(foreign, { x: 17.3, y: 15.5, floorId: 'L4-2', elevationMeters: 3 });
    scene.tokens = [owner, foreign, { ...structuredClone(owner), id: 'far-away', x: 24 }];
    state.preferences.entitySystem.tokens = structuredClone(scene.tokens);
    const ready = waitForMessage(gm.ws, m => m.type === 'world.snapshot' && m.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await ready;
    const claim = waitForMessage(gm.ws, m => m.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Scout', defaultActorId: 'actor-a', ownership: { 'actor-a': 'owner' } }));
    player = await openAndClaim(runtime.url, { name: 'Scout', claimCode: (await claim).claimCode });
    let revision = 1, seq = 0;
    async function submit(client, type, fields, denied) {
      const operationId = testOperationId(revision, 'slab-' + (++seq), type);
      const writes = worldOperationsToDocumentWrites([{ type, payload: { sceneId: scene.id, ...fields } }],
        { worldId: 'world-test', sceneId: scene.id, operationId });
      const pending = waitForMessage(client.ws, m => m.operationId === operationId && ['document.batch.ack', 'document.batch.denied'].includes(m.type));
      const commits = denied ? [] : [gm, player].map(peer => waitForMessage(peer.ws,
        m => m.type === 'document.batch.committed' && m.operationId === operationId));
      client.ws.send(JSON.stringify({ type: 'document.batch', operationId, baseRevision: revision,
        operationSchema: WORLD_OPERATION_SCHEMA_VERSION, writes }));
      const [result, ...changes] = await Promise.all([pending, ...commits]);
      assert.equal(result.type, denied ? 'document.batch.denied' : 'document.batch.ack', JSON.stringify(result));
      if (denied) assert.equal(result.code, denied, JSON.stringify(result));
      else revision++;
      assert.equal(result.revision, revision);
      return changes;
    }
    const blast = commitProgressiveDamageEvent(scene, { id: 'blast', shape: 'circle',
      origin: { x: 18, y: 15.5 }, radius: 0.5, sourceFloorId: 'L4-2', zRange: [3, 6],
      damageAmount: 45, destructionEnabled: true, destructionMode: 'obliterate' }, map.features, ['prop'], map);
    await submit(gm, 'scene.content.replace', { expectedSceneEvents: [], sceneEvents: blast.state.sceneEvents });
    const [host, peer] = await Promise.all([requestWorldSnapshot(gm.ws), requestWorldSnapshot(player.ws)]);
    const sceneOf = state => state.preferences.worldV2.scenes[0];
    const portal = listScenePortals({ mapPackage: map, scene: sceneOf(peer.state) }).find(p => p.reason === 'slab-breach');
    assert.ok(portal);
    const position = (state, id = owner.id) => {
      const token = sceneOf(state).tokens.find(t => t.id === id);
      return [token.floorId, token.x, token.y, token.elevationMeters];
    };
    assert.deepEqual(position(peer.state), ['L4-2', 18.7, 15.5, 3]);
    const drop = { tokenId: owner.id, portalId: portal.id };
    await submit(player, 'token.upsert', { token: { ...owner, floorId: 'L4-1', elevationMeters: 0 } }, 'token_upsert_gm_only');
    await submit(player, 'token.slabDrop', { ...drop, tokenId: foreign.id }, 'portal_permission_denied');
    await submit(player, 'token.slabDrop', { ...drop, tokenId: 'far-away' }, 'portal_out_of_range');
    await submit(player, 'token.slabDrop', { ...drop, portalId: portal.id + '-missing' }, 'portal_not_found');
    for (const forged of [{ x: 3, y: 3 }, { floorId: 'L4-2' }, { elevationMeters: 30 }]) {
      await submit(player, 'token.slabDrop', { ...drop, ...forged }, 'portal_invalid_payload');
    }
    const [gmCommit, playerCommit] = await submit(player, 'token.slabDrop', drop);
    await submit(player, 'token.slabDrop', drop, 'portal_wrong_floor');
    const landed = ['L4-1', portal.targetX, portal.targetY, 0];
    assert.deepEqual(position(applyDocumentChanges(host.state, gmCommit.changes)), landed);
    assert.deepEqual(position(applyDocumentChanges(peer.state, playerCommit.changes)), landed);
    const saved = await durableWorld(runtime.mapDir);
    assert.deepEqual(position(saved.state), landed);
    for (const id of [foreign.id, 'far-away']) assert.deepEqual(position(saved.state, id), position(host.state, id));
    const { userId, authToken } = player.bound;
    const closed = new Promise(resolve => player.ws.addEventListener('close', resolve, { once: true }));
    player.ws.close();
    await closed;
    player = await openAndHello(runtime.url, { name: 'Scout', requestedRole: 'player', userId, authToken });
    assert.deepEqual(position(player.welcome.world.state), landed);
  } finally { gm?.ws.close(); player?.ws.close(); await stopServer(runtime); }
});

test('physical tavern breach resolves a controlled drag on the server and survives player reconnect', async () => {
  const { worldOperationsToDocumentWrites } = await import('../src/documents/protocol.js');
  const { MapPackageStore } = await import('../deployment/local-server/package-store.mjs');
  const { inspectMapArchive } = await import('../src/packages/map-archive.js');
  const { commitProgressiveDamageEvent } = await import('../src/engine/state.js');
  const { listScenePortals } = await import('../src/engine/portals.js');
  const bytes = await readFile(new URL('../resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap', import.meta.url));
  const { data: map } = inspectMapArchive(bytes);
  const mapDir = await mkdtemp(path.join(tmpdir(), 'rpgmap-physical-slab-'));
  const store = await new MapPackageStore({ root: path.join(mapDir, 'packages', 'maps') }).initialize();
  await store.install(bytes);
  const runtime = await startServer({}, mapDir);
  let gm, player;
  try {
    gm = await openAndHello(runtime.url, { name: 'GM', requestedRole: 'gm' });
    const state = initialTokenVisionWorld();
    const sceneOf = value => value.preferences.worldV2.scenes[0];
    const scene = sceneOf(state);
    scene.mapPackage = { id: map.id, version: map.version };
    const [owner, other] = scene.tokens;
    const upstairs = { x: 20.5, y: 15.5, floorId: 'L4-2', elevationMeters: 3 };
    const destination = { x: 18.5, y: 15.5 };
    const landing = { ...destination, floorId: 'L4-1', elevationMeters: 0 };
    Object.assign(owner, upstairs);
    Object.assign(other, upstairs, { x: 16.5 });
    scene.tokens = [owner, other];
    state.preferences.entitySystem.tokens = clone(scene.tokens);
    const ready = waitForMessage(gm.ws, m => m.type === 'world.snapshot' && m.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'init' }));
    await ready;
    const claim = waitForMessage(gm.ws, m => m.type === 'access.claim');
    gm.ws.send(JSON.stringify({ type: 'access.user.create', name: 'Scout', defaultActorId: owner.actorId,
      ownership: { [owner.actorId]: 'owner' } }));
    player = await openAndClaim(runtime.url, { name: 'Scout', claimCode: (await claim).claimCode });
    let revision = 1, seq = 0;
    async function submit(client, type, payload, denial) {
      const operationId = testOperationId(revision, 'physical-' + (++seq), type);
      const writes = worldOperationsToDocumentWrites([{ type, payload: { sceneId: scene.id, ...payload } }],
        { worldId: 'world-test', sceneId: scene.id, operationId });
      const pending = waitForMessage(client.ws, m => m.operationId === operationId
        && ['document.batch.ack', 'document.batch.denied'].includes(m.type));
      const commits = denial ? [] : [gm, player].map(peer => waitForMessage(peer.ws,
        m => m.type === 'document.batch.committed' && m.operationId === operationId));
      client.ws.send(JSON.stringify({ type: 'document.batch', operationId, baseRevision: revision,
        operationSchema: WORLD_OPERATION_SCHEMA_VERSION, writes }));
      const [result, host, peer] = await Promise.all([pending, ...commits]);
      assert.equal(result.type, denial ? 'document.batch.denied' : 'document.batch.ack', JSON.stringify(result));
      if (denial) assert.equal(result.code, denial);
      else revision++;
      assert.equal(result.revision, revision);
      return { result, host, peer };
    }
    const blast = commitProgressiveDamageEvent(scene, { id: 'blast', shape: 'circle',
      origin: destination, radius: 0.8, sourceFloorId: 'L4-2', zRange: [3, 6], damageAmount: 45,
      destructionEnabled: true, destructionVersion: 2, destructionMode: 'progressive', destructionLayers: 1 },
    map.features, null, map);
    await submit(gm, 'scene.content.replace', { expectedSceneEvents: [], sceneEvents: blast.state.sceneEvents });
    const [before, beforePeer] = await Promise.all([requestWorldSnapshot(gm.ws), requestWorldSnapshot(player.ws)]);
    const position = (value, id = owner.id) => {
      const tokens = sceneOf(value).tokens.filter(t => t.id === id);
      assert.equal(tokens.length, 1);
      const { x, y, floorId, elevationMeters } = tokens[0];
      return { x, y, floorId, elevationMeters };
    };
    const [hole] = deriveSceneState(sceneOf(beforePeer.state).sceneEvents).floorSlabHits;
    assert.equal(hole.physical, true);
    assert.equal(hole.fallHeightMeters, 3);
    assert.deepEqual(position(beforePeer.state), upstairs);
    assert.ok(!listScenePortals({ mapPackage: map, scene: sceneOf(beforePeer.state) }).some(p => p.reason === 'slab-breach'));
    const pathFor = token => ({ tokenId: token.id, tokenIds: [token.id], method: 'drag', movementMode: 'walk',
      expectedOrigins: { [token.id]: position(before.state, token.id) }, waypoints: [destination] });
    await submit(player, 'token.movePath', pathFor(other), 'token_not_controlled');
    await submit(player, 'token.slabDrop', { tokenId: owner.id, portalId: 'dynamic-portal-breach-' + hole.id }, 'portal_not_found');
    const { result, host, peer } = await submit(player, 'token.movePath', pathFor(owner));
    const motion = result.results.find(r => r.action === 'token.movePath').motion[0];
    assert.equal(motion.method, 'drag');
    assert.deepEqual(motion.from, upstairs);
    assert.deepEqual(motion.to, landing);
    assert.deepEqual(position(applyDocumentChanges(before.state, host.changes)), landing);
    assert.deepEqual(position(applyDocumentChanges(beforePeer.state, peer.changes)), landing);
    const saved = await durableWorld(runtime.mapDir);
    assert.deepEqual(position(saved.state), landing);
    assert.deepEqual(position(saved.state, other.id), position(before.state, other.id));
    assert.deepEqual(saved.state.preferences.worldV2.actors, before.state.preferences.worldV2.actors);
    const { userId, authToken } = player.bound;
    const closed = new Promise(resolve => player.ws.addEventListener('close', resolve, { once: true }));
    player.ws.close();
    await closed;
    player = await openAndHello(runtime.url, { name: 'Scout', requestedRole: 'player', userId, authToken });
    const restored = player.welcome.world.state;
    assert.deepEqual(position(restored), landing);
    assert.equal(deriveSceneState(sceneOf(restored).sceneEvents).floorSlabHits[0].id, hole.id);
  } finally { gm?.ws.close(); player?.ws.close(); await stopServer(runtime); }
});

test('LAN monster health grants remain per player across movement, damage, restart and revocation', async () => {
  const env = { RPGMAP_TEST_PAUSE_EXPLORATION: '1' };
  let runtime = await startServer(env);
  let gm, first, second;
  try {
    const startGm = () => openAndHello(runtime.url, { name: 'Health GM', requestedRole: 'gm' });
    gm = await startGm();
    const state = initialTokenVisionWorld();
    const world = state.preferences.worldV2;
    const [scout, monster] = world.actors;
    Object.assign(monster, { type: 'monster', disposition: 'hostile' });
    const ally = rulesetActor({ id: 'actor-c', name: 'Companion', type: 'pc', partyId: scout.partyId, health: 17 });
    ally.system.forms[0].detection = clone(scout.system.forms[0].detection);
    world.actors.push(ally);
    const scene = world.scenes[0];
    scene.tokens.push(accessToken({ id: 'token-c', actor: ally, x: 12, y: 10, visibility: 'party' }));
    const enemy = scene.tokens.find(t => t.id === 'token-b');
    enemy.x = 15;
    enemy.actorDelta.system.runtime.health.current = 10;
    state.preferences.entitySystem.actors = clone(world.actors);
    state.preferences.entitySystem.tokens = clone(scene.tokens);
    const initialized = waitForMessage(gm.ws, m => m.type === 'world.snapshot' && m.revision === 1);
    gm.ws.send(JSON.stringify({ type: 'world.push', baseRevision: 0, state, reason: 'health-init' }));
    let revision = (await initialized).revision;
    async function claim(name, id, grants = {}) {
      const created = waitForMessage(gm.ws, m => m.type === 'access.claim' && m.user.name === name);
      gm.ws.send(JSON.stringify({ type: 'access.user.create', name, defaultActorId: 'actor-' + id,
        ownership: { ['actor-' + id]: 'owner', ...grants } }));
      return openAndClaim(runtime.url, { name, claimCode: (await created).claimCode, visionSourceTokenId: 'token-' + id });
    }
    first = await claim('First', 'a', { 'actor-b': 'observer' });
    second = await claim('Second', 'c');
    const login = (peer, visionSourceTokenId) => ({
      requestedRole: 'player', name: peer.welcome.identity.user.name,
      userId: peer.bound.userId, authToken: peer.bound.authToken, visionSourceTokenId,
    });
    const firstLogin = login(first, 'token-a'), secondLogin = login(second, 'token-c');
    function verify(projection, current, allowed, x = 15) {
      const view = projection.preferences.worldV2;
      const actor = id => view.actors.find(a => a.id === id);
      const tokens = view.scenes[0].tokens;
      const target = tokens.find(t => t.id === 'token-b');
      assert.equal(actor('actor-a').system.runtime.health.current, 12);
      assert.equal(actor('actor-c').system.runtime.health.current, 17);
      assert.equal(actor('actor-b').audienceRestricted, true);
      assert.deepEqual(actor('actor-b').system, {});
      assert.deepEqual(target.actorDelta, { system: {}, effects: [] });
      assert.equal(target.audienceRestricted, true);
      assert.equal(target.x, x);
      assert.equal(target.publicHealthBand, current <= 2 ? '濒死' : '重伤');
      if (allowed) assert.deepEqual(target.visibleHealth, { current, max: 20 });
      else assert.doesNotMatch(JSON.stringify(projection), /visibleHealth/);
      assert.deepEqual(projection.preferences.entitySystem.tokens, tokens);
      assert.deepEqual(projection.preferences.entitySystem.actors, view.actors);
      assert.doesNotMatch(JSON.stringify(projection), /token-b2/);
    }
    first.state = first.welcome.world.state;
    second.state = second.welcome.world.state;
    for (const peer of [first, second]) {
      assert.equal(peer.welcome.identity.user.canSeeMonsterHealth, false);
      verify(peer.state, 10, false);
    }
    const denied = waitForMessage(second.ws, m => m.type === 'error');
    second.ws.send(JSON.stringify({ type: 'access.user.update', userId: secondLogin.userId, canSeeMonsterHealth: true }));
    assert.equal((await denied).code, 'gm_only');
    async function setGrant(allowed) {
      const update = waitForMessage(first.ws, m => m.type === 'permissions.update');
      const refresh = waitForMessage(first.ws, m => m.type === 'audience.snapshot' && m.reason === 'access.permissions.updated');
      const roster = waitForMessage(second.ws, m => m.type === 'access.snapshot');
      gm.ws.send(JSON.stringify({ type: 'access.user.update', userId: firstLogin.userId, canSeeMonsterHealth: allowed }));
      const [permissions, snapshot, other] = await Promise.all([update, refresh, roster]);
      assert.equal(permissions.user.canSeeMonsterHealth, allowed);
      assert.equal(snapshot.revision, revision);
      assert.equal(other.users.find(u => u.id === firstLogin.userId).canSeeMonsterHealth, undefined);
      assert.equal(other.users.find(u => u.id === secondLogin.userId).canSeeMonsterHealth, false);
      first.state = snapshot.state;
      return snapshot;
    }
    async function commit(nonce, type, payload) {
      const operationId = testOperationId(revision, nonce, type);
      const broadcasts = [first, second].map(peer => waitForMessage(peer.ws,
        m => m.type === 'world.operation.committed' && m.operationId === operationId));
      const done = sendWorldOperationsAndWait(gm.ws, { type: 'world.operation', operationId, baseRevision: revision,
        operations: [{ type, payload: { sceneId: scene.id, tokenId: enemy.id, ...payload } }] });
      const [{ ack }, a, b] = await Promise.all([done, ...broadcasts]);
      revision = ack.revision;
      first.state = applyDocumentChanges(first.state, a.changes);
      second.state = applyDocumentChanges(second.state, b.changes);
      assert.equal(a.revision, revision);
      assert.equal(b.revision, revision);
      assert.doesNotMatch(JSON.stringify(b), /visibleHealth|actorDelta|token-b2/);
      return [a, b];
    }
    const grant = await setGrant(true);
    assert.notEqual(grant.audienceFingerprint, first.welcome.audienceFingerprint);
    verify(first.state, 10, true);
    verify((await requestWorldSnapshot(second.ws)).state, 10, false);
    await commit('health-move', 'token.move', { placement: 'map', x: 16, y: 10 });
    verify(first.state, 10, true, 16);
    verify(second.state, 10, false, 16);
    const damage = amount => ({ operation: { type: 'health.damage', damageType: 'L', amount } });
    const [updated, unchanged] = await commit('health-same-band', 'actor.runtime.perform', damage(1));
    assert.match(JSON.stringify(updated.changes), /visibleHealth/);
    assert.deepEqual(unchanged.changes, []);
    verify(first.state, 9, true, 16);
    verify(second.state, 9, false, 16);
    await stopServer(runtime, { removeMap: false });
    runtime = await startServer(env, runtime.mapDir);
    gm = await startGm();
    first = await openAndHello(runtime.url, firstLogin);
    second = await openAndHello(runtime.url, secondLogin);
    first.state = first.welcome.world.state;
    second.state = second.welcome.world.state;
    assert.equal(first.welcome.identity.user.canSeeMonsterHealth, true);
    assert.equal(second.welcome.identity.user.canSeeMonsterHealth, false);
    verify(first.state, 9, true, 16);
    verify(second.state, 9, false, 16);
    const priorFingerprint = first.welcome.audienceFingerprint;
    const revoked = await setGrant(false);
    assert.notEqual(revoked.audienceFingerprint, priorFingerprint);
    verify(first.state, 9, false, 16);
    const closed = new Promise(resolve => first.ws.addEventListener('close', resolve, { once: true }));
    first.ws.close();
    await closed;
    first = await openAndHello(runtime.url, { ...firstLogin, resumeRevision: revision,
      audienceFingerprint: priorFingerprint, canSeeMonsterHealth: true });
    assert.equal(first.welcome.resumeAccepted, false);
    first.state = first.welcome.world.state;
    verify(first.state, 9, false, 16);
    await commit('health-critical', 'actor.runtime.perform', damage(7));
    verify(first.state, 2, false, 16);
    verify(second.state, 2, false, 16);
    const saved = await durableWorld(runtime.mapDir);
    assert.equal(tokenRuntimeHealth(saved, 'token-b').current, 2);
    assert.equal(tokenRuntimeHealth(saved, 'token-b2').current, 20);
    assert.doesNotMatch(JSON.stringify(saved.state), /visibleHealth|publicHealthBand|canSeeMonsterHealth/);
  } finally { gm?.ws.close(); first?.ws.close(); second?.ws.close(); await stopServer(runtime); }
});
