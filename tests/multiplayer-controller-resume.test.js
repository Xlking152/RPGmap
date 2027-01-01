import test from 'node:test';
import assert from 'node:assert/strict';
import { createMultiplayerController } from '../src/multiplayer/controller.js';
import { applyDocumentChanges, createDocumentChanges } from '../src/documents/changes.js';
import { WORLD_OPERATION_SCHEMA_VERSION } from '../src/world/operations.js';
import { STATUS_SCHEMA_VERSION } from '../src/status/model.js';
import { ACCESS_SCHEMA_VERSION } from '../src/permissions/model.js';
import { registerRuntimeStateReader } from '../src/engine/state-access.js';
import { readConnectionState } from '../src/multiplayer/connection-state.js';
import { createDocumentBackendSystem } from '../src/documents/index.js';
import { consumeSceneReloadConnection } from '../src/multiplayer/session.js';

const settle = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

class Element {
  constructor() { this.dataset = {}; this.style = { removeProperty() {} }; this.children = []; this.hidden = false; }
  append(child) { this.children.push(child); }
  prepend(child) { this.children.unshift(child); }
  addEventListener() {}
  remove() {}
  querySelector(selector) { return this.queries?.[selector] || null; }
}

class FakeWebSocket {
  static OPEN = 1;
  static instances = [];
  constructor(url) { this.url = url; this.listeners = new Map(); this.messages = []; this.readyState = 0; FakeWebSocket.instances.push(this); }
  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) || []), listener]);
  }
  fire(type, detail = {}) { for (const listener of this.listeners.get(type) || []) listener(detail); }
  open() { this.readyState = 1; this.fire('open'); }
  send(text) { this.messages.push(JSON.parse(text)); }
  close() { this.readyState = 3; this.fire('close'); }
  async receive(message) { this.fire('message', { data: JSON.stringify(message) }); await settle(); }
}

function projectedState(sourceTokenId = 'scout') {
  const actors = [{ id: 'actor', name: 'Scout', type: 'pc', system: {}, effects: [] }];
  const tokens = ['scout', 'other'].map((id, index) => ({ id, actorId: 'actor', placement: 'map', x: 10 + index, y: 20,
    controllerUserIds: [], effects: [] }));
  const scene = { id: 'scene', name: 'Scene', mapPackage: { id: 'map', version: '1' }, tokens,
    markers: [], attackAreas: [], sceneEvents: [], featureStates: {}, settings: { gridVisible: true },
    fog: { schemaVersion: 1, cellSizeMeters: 5, exploredByParty: { party: { rows: { 0: [[0, 3]] } } } } };
  const world = { id: 'world', schemaVersion: 4, ruleset: { id: 'test', version: '1' }, activeSceneId: 'scene',
    scenes: [scene], actors, statusDefinitions: [], updatedAt: 'before' };
  return { preferences: { worldV2: world, entitySystem: { actors, tokens, statusDefinitions: [] },
    audienceVision: { source: sourceTokenId ? { tokenId: sourceTokenId, x: 10, y: 20 } : null, partyIds: ['party'] },
    combatSystem: { combat: null }, chatSystem: { schemaVersion: 1, messages: [] } } };
}

function welcome(state, revision, resumeAccepted = false) {
  return { type: 'welcome', capabilities: { occlusion: 1, sizeProfileVersion: 2, movementRevision: 1 }, operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
    statusSchema: STATUS_SCHEMA_VERSION, accessSchema: ACCESS_SCHEMA_VERSION, resumeAccepted,
    world: { state, revision }, audienceRevision: 0, audienceFingerprint: 'confirmed-audience',
    session: { id: 'session', userId: 'player', name: 'Player', role: 'player', identityStatus: 'active' },
    permissions: { actorOwnerIds: ['actor'], actorObserverIds: ['actor'], actorLimitedIds: [], worldWrite: true },
  };
}

async function runtime(t, { internalReader = false } = {}) {
  const originalWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket; FakeWebSocket.instances = [];
  let state = projectedState(), timerId = 0;
  const timers = new Map(), storage = new Map([['rpgmap:multiplayer:visionSourceTokenId', 'scout']]), tabStorage = new Map();
  const view = { location: { protocol: 'http:', host: '127.0.0.1:30000', hostname: '127.0.0.1' },
    performance: globalThis.performance,
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    sessionStorage: { getItem: key => tabStorage.get(key) ?? null, setItem: (key, value) => tabStorage.set(key, value), removeItem: key => tabStorage.delete(key) },
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id), setInterval: () => ++timerId, clearInterval() {},
  };
  const label = new Element(), status = new Element(), toolbar = new Element(), shell = new Element();
  shell.queries = { '.toolbar-right': toolbar, '[data-role="map-status"]': status };
  const document = { defaultView: view, head: new Element(), body: new Element(), getElementById: () => null,
    createElement() { const element = new Element(); element.queries = { '[data-mp-label]': label }; return element; } };
  const map = new Element(); map.ownerDocument = document; map.closest = () => shell;
  const listeners = new Map(), events = [], imports = [], documentCommits = [], patchCommits = [];
  const snapshots = { state: 0, world: 0 };
  const api = {
    map: { getContainer: () => map }, mapPackage: { id: 'map', version: '1' }, ruleset: { id: 'test', version: '1' },
    getState: () => { snapshots.state++; return structuredClone(state); }, exportState: () => structuredClone(state),
    world: { get: () => { snapshots.world++; return structuredClone(state.preferences.worldV2); },
      getActiveScene: () => state.preferences.worldV2.scenes.find(scene => scene.id === state.preferences.worldV2.activeSceneId) },
    tokens: { get: id => state.preferences.worldV2.scenes[0].tokens.find(token => token.id === id) || null },
    async importState(next, persist) { state = structuredClone(next); imports.push({ state, persist }); api.emit('state:import', {}); },
    applyAuthoritativePatchState(next, options) {
      state = structuredClone(next); patchCommits.push(options);
      api.documents?.applyCommitted?.(options.documentChanges, options); api.emit('state:patch', options);
    },
    applyAuthoritativeDocumentChanges(changes, options) {
      state = applyDocumentChanges(state, changes, { updatedAt: options.updatedAt }); documentCommits.push(options);
    },
    on(type, listener) { listeners.set(type, [...(listeners.get(type) || []), listener]); },
    emit(type, detail) { events.push({ type, detail }); for (const listener of listeners.get(type) || []) listener(detail); },
  };
  if (internalReader) t.after(registerRuntimeStateReader(api, () => state));
  createDocumentBackendSystem().register(api);
  createMultiplayerController().register(api);
  t.after(() => { api.emit('app:destroy'); globalThis.WebSocket = originalWebSocket; });
  api.multiplayer.connect({ name: 'Player', requestedRole: 'player', playerKey: 'claim', joinCode: 'join' });
  const first = FakeWebSocket.instances.at(-1); first.open(); await first.receive(welcome(state, 4));
  events.length = 0;
  return { api, imports, documentCommits, patchCommits, events, snapshots, view, timers, dialog: document.body.children.at(-1), get state() { return state; },
    reconnect() {
      FakeWebSocket.instances.at(-1).close();
      assert.equal(api.multiplayer.getStatus().connected, false);
      const [id, callback] = timers.entries().next().value; timers.delete(id); callback();
      const socket = FakeWebSocket.instances.at(-1); socket.open(); return socket;
    } };
}

test('a rejected join is actionable and cannot retry the same credentials in the background', async t => {
  const client = await runtime(t);
  client.api.multiplayer.disconnect();
  client.api.multiplayer.connect({ name: 'Player', requestedRole: 'player', joinCode: 'wrong' });
  const socket = FakeWebSocket.instances.at(-1);
  socket.open();
  await socket.receive({ type: 'error', code: 'invalid_join_code' });
  assert.match(client.dialog.innerHTML, /房间码不正确/);
  assert.equal(client.api.multiplayer.getStatus().connected, false);
  assert.equal(client.timers.size, 0);
});

test('a silent initial room times out with an enabled join form', async t => {
  const client = await runtime(t);
  client.api.multiplayer.disconnect();
  client.api.multiplayer.connect({ name: 'Player', requestedRole: 'player' });
  const [id, timeout] = [...client.timers.entries()][0];
  client.timers.delete(id); timeout();
  assert.match(client.dialog.innerHTML, /连接超时/);
  assert.doesNotMatch(client.dialog.innerHTML, /class="primary" disabled/);
  assert.equal(client.api.multiplayer.getStatus().joining, false);
  assert.equal(client.timers.size, 0);
});

test('cross-map server snapshots preserve one-tab identity without importing into the old Runtime', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  let reloads = 0;
  client.view.location.reload = () => { reloads++; };
  const next = structuredClone(client.state);
  next.preferences.worldV2.scenes[0].mapPackage = { id: 'other-map', version: '2' };
  await socket.receive({ type: 'world.snapshot', revision: 5, state: next });
  assert.equal(reloads, 1);
  assert.equal(client.imports.length, 1, 'wrong-map snapshot must not replace the current Runtime');
  assert.deepEqual(consumeSceneReloadConnection(client.view.sessionStorage, 'world', false), {
    name: 'Player', requestedRole: 'player', playerKey: 'claim', joinCode: 'join', gmSecret: '',
  });
  client.api.emit('scene:reload-required', {});
  client.api.multiplayer.disconnect();
  assert.equal(consumeSceneReloadConnection(client.view.sessionStorage, 'world', false), null);
});

test('light connection reads stay current and detached without copying private access tables', async t => {
  const client = await runtime(t, { internalReader: true });
  const clone = globalThis.structuredClone;
  let copies = 0;
  globalThis.structuredClone = value => { copies++; return clone(value); };
  try {
    for (let index = 0; index < 500; index++) {
      const status = readConnectionState(client.api);
      assert.equal(status.connected, true);
      assert.equal(status.revision, 4);
      assert.equal(status.session.role, 'player');
      assert.equal(status.permissions, undefined);
      assert.equal(status.access, undefined);
      status.session.role = 'gm';
    }
    assert.equal(copies, 0);
    const complete = client.api.multiplayer.getStatus();
    assert.equal(copies, 2);
    complete.permissions.actorOwnerIds.length = 0;
    complete.session.role = 'gm';
    assert.equal(client.api.multiplayer.canControlToken('scout'), true);
  } finally { globalThis.structuredClone = clone; }
  const socket = client.reconnect();
  assert.equal(readConnectionState(client.api).connected, false);
  assert.equal(readConnectionState(client.api).retainsServerState, true);
  await socket.receive(welcome(null, 4, true));
  assert.equal(readConnectionState(client.api).resuming, true);
  await socket.receive({ type: 'resume.complete', revision: 4, audienceRevision: 0 });
  assert.equal(readConnectionState(client.api).connected, true);
  assert.equal(readConnectionState(client.api).resuming, false);
  assert.equal(readConnectionState(client.api).session.role, 'player');
  assert.equal(readConnectionState({}), undefined);
  const legacy = { connected: true, session: { role: 'gm' } };
  assert.equal(readConnectionState({ multiplayer: { getStatus: () => legacy } }), legacy);
});

test('same-Scene vision-source audience refresh preserves input and applies the full filtered projection', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  let inputActive = true;
  for (const event of ['state:import', 'scene:switch-starting']) client.api.on(event, () => { inputActive = false; });
  const next = structuredClone(client.state);
  next.preferences.audienceVision.source = { tokenId: 'other', x: 11, y: 20 };
  next.preferences.worldV2.actors[0].name = 'Limited profile';
  next.preferences.worldV2.actors[0].system = { permitted: true };
  next.preferences.worldV2.scenes[0].tokens = next.preferences.worldV2.scenes[0].tokens.slice(0, 1);
  next.preferences.worldV2.scenes[0].fog.exploredByParty.party.rows[0] = [[0, 8]];
  next.preferences.entitySystem.tokens = next.preferences.worldV2.scenes[0].tokens;
  await socket.receive({ type: 'audience.snapshot', audienceRevision: 1, revision: 4, reason: 'vision.source.set', state: next });
  assert.equal(inputActive, true, 'ordinary source selection cannot cancel a live drag');
  assert.equal(client.imports.length, 1);
  assert.deepEqual(client.state, next);
  assert.equal(client.api.tokens.get('other'), null, 'a filtered-out Token cannot remain in the recipient state');
  assert.equal(client.api.documents.get({ type: 'Token', id: 'other', parent: { type: 'Scene', id: 'scene' } }), undefined);
  assert(client.events.some(event => event.type === 'document:delete' && event.detail.document.id === 'other'));
  assert(client.events.some(event => event.type === 'document:update' && event.detail.document.type === 'Fog'));
  assert.deepEqual(client.patchCommits[0].changeSet.actors.upsertIds, ['actor']);
  assert.deepEqual(client.patchCommits[0].changeSet.tokens[0].removeIds, ['other']);
  assert.equal(client.patchCommits[0].changeSet.fog[0].sceneId, 'scene');
  await socket.receive({ type: 'permissions.update', permissions: { actorOwnerIds: [], actorObserverIds: [] } });
  assert.equal(client.api.multiplayer.canControlToken('scout'), false, 'new projection never restores revoked control');
});

test('a source snapshot removes private fields and entities and introduces newly visible entities', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  client.state.preferences.worldV2.actors[0].system = { privateSecret: 'remove me', visible: true };
  client.state.preferences.worldV2.actors.push({ id: 'hidden-actor', system: { secret: true } });
  client.api.emit('state:import', {});
  assert.equal(client.api.documents.get({ type: 'Actor', id: 'actor' }).system.privateSecret, 'remove me');
  const next = structuredClone(client.state);
  next.preferences.worldV2.actors = [{ id: 'actor', name: 'Scout', type: 'pc', system: { visible: true }, effects: [] },
    { id: 'new-actor', name: 'Visible now', system: {} }];
  next.preferences.worldV2.scenes[0].tokens.push({ id: 'new-token', actorId: 'new-actor', placement: 'map', x: 14, y: 20 });
  next.preferences.entitySystem.actors = next.preferences.worldV2.actors;
  next.preferences.entitySystem.tokens = next.preferences.worldV2.scenes[0].tokens;
  await socket.receive({ type: 'audience.snapshot', audienceRevision: 1, revision: 4, reason: 'vision.source.set', state: next });
  assert.equal(client.state.preferences.worldV2.actors[0].system.privateSecret, undefined);
  assert.equal(client.state.preferences.worldV2.actors.some(actor => actor.id === 'hidden-actor'), false);
  assert.equal(client.api.tokens.get('new-token').actorId, 'new-actor');
  assert.equal(client.api.documents.get({ type: 'Actor', id: 'actor' }).system.privateSecret, undefined);
  assert.equal(client.api.documents.get({ type: 'Actor', id: 'hidden-actor' }), undefined);
  assert.equal(client.api.documents.get({ type: 'Token', id: 'new-token', parent: { type: 'Scene', id: 'scene' } }).actorId, 'new-actor');
  const changes = client.patchCommits[0].changeSet;
  assert.deepEqual(changes.actors.removeIds, ['hidden-actor']);
  assert.deepEqual(changes.actors.upsertIds, ['actor', 'new-actor']);
  assert.deepEqual(changes.tokens[0].upsertIds, ['new-token']);
});

for (const change of ['scene', 'map-version', 'world', 'rules-version', 'ordinary-audience']) {
  test(`a ${change} audience snapshot retains full import and input fencing`, async t => {
    const client = await runtime(t), socket = FakeWebSocket.instances.at(-1), next = structuredClone(client.state);
    let inputActive = true;
    for (const event of ['state:import', 'scene:switch-starting']) client.api.on(event, () => { inputActive = false; });
    if (change === 'scene') {
      const target = structuredClone(next.preferences.worldV2.scenes[0]); target.id = 'target';
      next.preferences.worldV2.scenes.push(target); next.preferences.worldV2.activeSceneId = 'target';
    } else if (change === 'map-version') next.preferences.worldV2.scenes[0].mapPackage.version = '2';
    else if (change === 'world') next.preferences.worldV2.id = 'another-world';
    else if (change === 'rules-version') next.preferences.worldV2.ruleset.version = '2';
    await socket.receive({ type: 'audience.snapshot', audienceRevision: 1, revision: 4,
      reason: change === 'ordinary-audience' ? 'permissions.changed' : 'vision.source.set', state: next });
    assert.equal(inputActive, false);
    assert.equal(client.patchCommits.length, 0);
    if (change !== 'map-version') assert.equal(client.imports.length, 2);
    else assert(client.events.some(event => event.type === 'scene:switch-starting'), 'different map version must reload the Runtime');
  });
}

test('accepted resume without a snapshot or missed patches preserves the confirmed source and projection', async t => {
  const client = await runtime(t), before = structuredClone(client.state), socket = client.reconnect();
  const hello = socket.messages.find(message => message.type === 'hello');
  assert.equal(hello.resumeRevision, 4); assert.equal(hello.visionSourceTokenId, 'scout');
  assert.equal(hello.audienceFingerprint, 'confirmed-audience');
  await socket.receive(welcome(null, 4, true));
  assert.equal(client.api.multiplayer.getVisionSource(), 'scout');
  assert.equal(client.api.multiplayer.getStatus().resuming, true);
  await socket.receive({ type: 'resume.complete', revision: 4, audienceRevision: 0 });
  assert.equal(client.api.multiplayer.getVisionSource(), 'scout');
  assert.equal(client.api.multiplayer.getStatus().resuming, false);
  assert.deepEqual(client.state, before); assert.equal(client.imports.length, 1);
  assert.deepEqual(client.events.filter(event => event.type === 'vision:source-change'), []);
});

test('accepted resume applies missed Token and Fog patches while retaining the selected source', async t => {
  const client = await runtime(t), before = structuredClone(client.state), socket = client.reconnect();
  await socket.receive(welcome(null, 6, true));
  const moved = structuredClone(before); moved.preferences.worldV2.scenes[0].tokens[0].x = 99;
  moved.preferences.audienceVision.source.x = 99;
  const movement = createDocumentChanges(before, moved, null, { motion: [{ sceneId: 'scene', tokenId: 'scout' }] });
  await socket.receive({ type: 'document.batch.committed', operationId: 'missed-move', baseRevision: 4, revision: 5,
    updatedAt: 'after-move', changes: movement });
  const explored = structuredClone(client.state);
  explored.preferences.worldV2.scenes[0].fog.exploredByParty.party.rows[0] = [[0, 10]];
  const fog = createDocumentChanges(client.state, explored);
  await socket.receive({ type: 'world.operation.committed', operationId: 'missed-fog', baseRevision: 5, revision: 6,
    updatedAt: 'after-fog', changes: fog });
  await socket.receive({ type: 'resume.complete', revision: 6, audienceRevision: 0 });
  assert.equal(client.api.multiplayer.getVisionSource(), 'scout');
  assert.equal(client.api.multiplayer.getStatus().revision, 6);
  assert.equal(client.api.multiplayer.getStatus().resuming, false);
  assert.equal(client.api.tokens.get('scout').x, 99);
  assert.deepEqual(client.state.preferences.worldV2.scenes[0].fog.exploredByParty.party.rows[0], [[0, 10]]);
  assert.deepEqual(client.documentCommits.map(commit => commit.operationId), ['missed-move', 'missed-fog']);
  assert.equal(client.imports.length, 1);
  assert.deepEqual(client.events.filter(event => event.type === 'vision:source-change'), []);
});

test('rejected resume replaces the old source with the authoritative snapshot source', async t => {
  const client = await runtime(t), socket = client.reconnect(), latest = projectedState('other');
  latest.preferences.worldV2.scenes[0].tokens[1].x = 150;
  await socket.receive(welcome(latest, 8, false));
  assert.equal(client.api.multiplayer.getVisionSource(), 'other');
  assert.equal(client.api.multiplayer.getStatus().revision, 8);
  assert.equal(client.api.multiplayer.getStatus().applyingRemote, false);
  assert.equal(client.api.tokens.get('other').x, 150); assert.equal(client.imports.length, 2);
  assert.deepEqual(client.events.filter(event => event.type === 'vision:source-change').map(event => event.detail.tokenId), ['other']);
});

test('rejected resume with no permitted source clears the previous selection', async t => {
  const client = await runtime(t), socket = client.reconnect();
  await socket.receive(welcome(projectedState(null), 8, false));
  assert.equal(client.api.multiplayer.getVisionSource(), null);
  assert.equal(client.state.preferences.audienceVision.source, null);
  assert.deepEqual(client.events.filter(event => event.type === 'vision:source-change').map(event => event.detail.tokenId), [null]);
});

for (const internalReader of [false, true]) test(`permission queries preserve live ownership, turns and instance control (${internalReader ? 'internal' : 'public fallback'} reader)`, async t => {
  const client = await runtime(t, { internalReader });
  const capabilities = client.api.multiplayer.getCapabilities();
  client.snapshots.state = 0; client.snapshots.world = 0;
  const stateBefore = structuredClone(client.state);
  for (let index = 0; index < 500; index++) {
    assert.equal(client.api.multiplayer.canControlToken('scout'), true);
    assert.equal(capabilities.canControlToken('scout'), true);
    assert.equal(capabilities.canEditActor('actor'), true);
    assert.equal(client.api.multiplayer.canControlActor('actor'), true);
    assert.equal(capabilities.canPlaceActor('actor'), false);
  }
  assert.deepEqual(client.state, stateBefore);
  assert.equal(client.snapshots.world, 0);
  if (internalReader) assert.equal(client.snapshots.state, 0);
  else assert(client.snapshots.state > 0);
  client.state.preferences.combatSystem.combat = { state: 'active', turnIndex: 0, combatants: [{ actorId: 'someone-else' }] };
  assert.equal(capabilities.canControlToken('scout'), false);
  assert.equal(client.api.multiplayer.canControlActor('actor'), false);
  client.state.preferences.worldV2.scenes[0].tokens[0].controllerUserIds = ['player'];
  assert.equal(capabilities.canControlToken('scout'), true);
  assert.equal(client.api.multiplayer.canControlToken('missing'), false);
  await FakeWebSocket.instances.at(-1).receive({ type: 'permissions.update', permissions: {
    actorOwnerIds: [], placementGrants: { actorIds: ['actor'] },
  } });
  assert.equal(capabilities.canEditActor('actor'), false);
  assert.equal(client.api.multiplayer.canControlToken('other'), false);
  assert.equal(capabilities.canControlToken('scout'), true);
  assert.equal(capabilities.canPlaceActor('actor'), true);
  client.state.preferences.worldV2.scenes[0].tokens[0].controllerUserIds = [];
  assert.equal(capabilities.canControlToken('scout'), false);
});

const documentRequests = socket => socket.messages.filter(message => message.type === 'document.batch');
const revisionDenial = (operationId, revision, state) => ({ type: 'document.batch.denied', operationId,
  code: 'revision_conflict', message: 'World changed', revision, ...(state ? { state } : {}) });

async function confirmRequest(socket, client, operationId, revision, change = () => {}) {
  const before = structuredClone(client.state), after = structuredClone(before); change(after);
  await socket.receive({ type: 'document.batch.committed', operationId, baseRevision: revision - 1, revision,
    updatedAt: `revision-${revision}`, changes: createDocumentChanges(before, after) });
  await socket.receive({ type: 'document.batch.ack', operationId, revision, results: [] });
}

function revisedMap(client) {
  const next = structuredClone(client.state);
  next.preferences.worldV2.scenes[0].mapPackage.version = 'design-' + '1'.repeat(32);
  return next;
}

const submitMove = (client, requestedOperationId) => client.api.multiplayer.performOperations([
  { type: 'token.move', payload: { sceneId: 'scene', tokenId: 'scout', x: 50, y: 20 } },
], { requestedOperationId });

for (const handoff of ['reconnect', 'scene.design']) test(`${handoff} never replays a move or a queued write on a revised map`, async t => {
  const client = await runtime(t), first = FakeWebSocket.instances.at(-1);
  let reloads = 0;
  client.view.location.reload = () => { reloads++; };
  const firstFailure = assert.rejects(submitMove(client, 'mv1.4.stale-move'), { code: 'map_design_changed' });
  const secondFailure = assert.rejects(submitMove(client, 'mv1.4.queued-move'), { code: 'map_design_changed' });
  assert.deepEqual(documentRequests(first).map(m => [m.operationId, m.baseRevision]), [['mv1.4.stale-move', 4]]);
  const next = revisedMap(client);
  const socket = handoff === 'reconnect' ? client.reconnect() : first;
  let listenerFailure;
  if (handoff === 'reconnect') client.api.on('multiplayer:capabilities', () => {
    if (client.api.multiplayer.getStatus().connected) {
      listenerFailure = assert.rejects(submitMove(client, 'on-join'), { code: 'map_design_changed' });
    }
  });
  await socket.receive(handoff === 'reconnect' ? welcome(next, 5) : {
    type: 'audience.snapshot', audienceRevision: 1, revision: 5, reason: handoff, state: next,
  });
  if (handoff === 'reconnect') assert.ok(listenerFailure);
  await Promise.all([firstFailure, secondFailure, listenerFailure]);
  assert.equal(reloads, 1);
  assert.equal(client.api.multiplayer.getStatus().pendingOperationCount, 0);
  assert.equal(client.imports.length, 1, 'the old Runtime must never draw the new geometry');
  await assert.rejects(submitMove(client, 'after-reload-start'), { code: 'map_design_changed' });
  await assert.rejects(client.api.multiplayer.performDocumentBatch([{intent:'token.move'}]), { code: 'map_design_changed' });
  await assert.rejects(client.api.multiplayer.castAction(), { code: 'map_design_changed' });
  assert.equal(documentRequests(socket).length, socket === first ? 1 : 0);
  assert.equal(socket.messages.some(m => m.type === 'action.cast'), false);
});

for (const resumed of [false, true]) test(`a same-map ${resumed ? 'resume' : 'reconnect'} can still recover an unconfirmed move by its original ID`, async t => {
  const client = await runtime(t);
  const move = submitMove(client, 'mv1.4.same-map');
  const socket = client.reconnect();
  if (resumed) {
    await socket.receive(welcome(null, 5, true));
    await confirmRequest(socket, client, 'unrelated', 5, state => { state.preferences.worldV2.scenes[0].tokens[1].x++; });
    assert.deepEqual(documentRequests(socket), []);
    await socket.receive({ type: 'resume.complete', revision: 5, audienceRevision: 0 });
  } else await socket.receive(welcome(client.state, 5));
  assert.deepEqual(documentRequests(socket).map(m => [m.operationId, m.baseRevision]), [['mv1.4.same-map', 4]]);
  await confirmRequest(socket, client, 'mv1.4.same-map', 6);
  assert.equal((await move).revision, 6);
});

test('a resume waits for all missed commits before retransmission, including a later map switch', async t => {
  const client = await runtime(t);
  const cancelled = assert.rejects(submitMove(client, 'mv1.4.stale-move'), { code: 'map_design_changed' });
  const socket = client.reconnect();
  await socket.receive(welcome(null, 6, true));
  await confirmRequest(socket, client, 'unrelated', 5, state => { state.preferences.worldV2.scenes[0].tokens[1].x++; });
  assert.deepEqual(documentRequests(socket), []);
  const after = revisedMap(client);
  await socket.receive({ type: 'document.batch.committed', operationId: 'switch-map', baseRevision: 5, revision: 6,
    changes: createDocumentChanges(client.state, after) });
  await socket.receive({ type: 'resume.complete', revision: 6, audienceRevision: 0 });
  await cancelled;
  assert.deepEqual(documentRequests(socket), []);
});

test('a design change for another party leaves the current map and its operation channel live', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  client.view.location.reload = () => assert.fail('unaffected map reloaded');
  const move = submitMove(client, 'mv1.4.our-move');
  const queued = submitMove(client, 'mv1.4.next-move');
  await socket.receive({ type: 'audience.snapshot', audienceRevision: 1, revision: 5, reason: 'scene.design', state: client.state });
  await confirmRequest(socket, client, 'mv1.4.our-move', 6);
  assert.equal((await move).revision, 6);
  assert.deepEqual(documentRequests(socket).map(m => [m.operationId, m.baseRevision]), [['mv1.4.our-move', 4], ['mv1.4.next-move', 4]]);
  await confirmRequest(socket, client, 'mv1.4.next-move', 7);
  assert.equal((await queued).revision, 7);
});

test('an accepted scene switch keeps its own receipt and a cast reply while cancelling queued old-map input', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const cast = client.api.multiplayer.castAction();
  const castId = socket.messages.at(-1).operationId;
  const switched = client.api.multiplayer.performOperations([{ type: 'scene.activate', payload: { sceneId: 'other' } }],
    { requestedOperationId: 'go-to-other' });
  const cancelled = assert.rejects(submitMove(client, 'mv1.4.queued-move'), { code: 'map_design_changed' });
  const next = structuredClone(client.state), world = next.preferences.worldV2;
  world.scenes.push({ ...structuredClone(world.scenes[0]), id: 'other', mapPackage: { id: 'other-map', version: '1' } });
  world.activeSceneId = 'other';
  await socket.receive({ type: 'document.batch.committed', operationId: 'go-to-other', baseRevision: 4, revision: 5,
    changes: createDocumentChanges(client.state, next) });
  await cancelled;
  const results = [{ action: 'scene.activate', sceneId: 'other' }];
  await socket.receive({ type: 'document.batch.ack', operationId: 'go-to-other', revision: 5, results });
  await socket.receive({ type: 'action.cast.ack', operationId: castId, resolutionId: 'cast-ok' });
  assert.deepEqual((await switched).results, results);
  assert.equal((await cast).resolutionId, 'cast-ok');
  assert.equal(documentRequests(socket).length, 1);
  assert.equal(client.events.filter(e => e.type === 'scene:switch-starting').length, 1);
});

test('a durable ACK before disconnect is preserved if the next snapshot needs a new map', async t => {
  const client = await runtime(t), first = FakeWebSocket.instances.at(-1);
  const result = submitMove(client, 'mv1.4.already-recorded');
  const results = [{ action: 'token.move', tokenId: 'scout' }];
  await first.receive({ type: 'document.batch.ack', operationId: 'mv1.4.already-recorded', revision: 5, results });
  const socket = client.reconnect();
  await socket.receive(welcome(revisedMap(client), 6));
  assert.deepEqual(await result, { operationId: 'mv1.4.already-recorded', revision: 5, results });
  assert.deepEqual(documentRequests(socket), []);
});

test('an explicit world restore can switch map packages and still report success once', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const state = revisedMap(client);
  const result = client.api.multiplayer.performWorldOperation(state, {reason:'backup-restore:sample'});
  const {operationId} = socket.messages.at(-1);
  await socket.receive({ type: 'world.snapshot', operationId, revision: 5, state });
  assert.deepEqual(await result, {operationId, revision: 5});
  assert.equal(socket.messages.filter(m => m.type === 'world.push').length, 1);
});

test('document patches and actions read the live scene id without copying the whole scene', async t => {
  const client = await runtime(t, { internalReader: true }), socket = FakeWebSocket.instances.at(-1);
  const { api, snapshots, events } = client;
  snapshots.state = snapshots.world = 0;
  api.world.getActiveScene = () => assert.fail('unexpected detached scene');
  const switches = () => events.filter(event => event.type === 'scene:switch-starting').map(event => event.detail.sceneId);
  await confirmRequest(socket, client, 'move', 5, state => { state.preferences.worldV2.scenes[0].tokens[0].y++; });
  assert.equal(api.tokens.get('scout').y, 21);
  assert.deepEqual(switches(), []);
  await confirmRequest(socket, client, 'switch', 6, state => {
    const world = state.preferences.worldV2;
    world.scenes.push({ ...structuredClone(world.scenes[0]), id: 'next' });
    world.activeSceneId = 'next';
  });
  assert.deepEqual(switches(), ['next']);
  for (const [method, type] of [['castAction','action.cast'], ['resolveAction','action.resolve'], ['undoAction','action.undo']]) {
    const pending = api.multiplayer[method]();
    const request = socket.messages.at(-1);
    await socket.receive({ type: type + '.ack', operationId: request.operationId });
    await pending;
    assert.equal(request.type, type);
    assert.equal(request.sceneId, 'next');
  }
  assert.deepEqual(snapshots, { state: 0, world: 0 });
});

for (const type of ['token.affiliation.spawn', 'token.affiliation.dismiss']) {
  test(type + ' keeps the same operation and token ID across concurrent exploration commits', async t => {
    const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
    const payload = { sceneId: 'scene', tokenId: 'aff-test' };
    if (type.endsWith('spawn')) Object.assign(payload, { affiliationType: 'light_construct', ownerTokenId: 'scout' });
    const result = client.api.multiplayer.performOperations([{ type, payload }]);
    const original = structuredClone(documentRequests(socket)[0]);
    await confirmRequest(socket, client, 'background-fog', 5, state => {
      state.preferences.worldV2.scenes[0].fog.exploredByParty.party.rows[0] = [[0, 7]];
    });
    await socket.receive(revisionDenial(original.operationId, 5));
    assert.deepEqual(documentRequests(socket), [original, { ...original, baseRevision: 5 }]);
    await confirmRequest(socket, client, original.operationId, 6);
    assert.equal((await result).revision, 6);
  });
}

test('the chat composer sends only ordinary player text immediately and after world updates', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const message = { text: 'Market', event: 'chat', data: null };
  const first = client.api.multiplayer.appendChat(message);
  client.api.multiplayer.appendChatAfterWorld(message);
  for (let i = 0; i < 2; ++i) {
    const request = documentRequests(socket)[i];
    assert.equal(request.writes[0].intent, 'chat.append');
    assert.deepEqual(request.writes[0].data, { text: message.text });
    await confirmRequest(socket, client, request.operationId, 5 + i);
    await settle();
  }
  await first;
  assert.equal(client.api.multiplayer.getStatus().pendingOperationCount, 0);
});

test('routed chat carries only its selected destination and no protected message metadata', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  for (const [index, route] of [
    { channel: 'public' }, { channel: 'scene', sceneId: 'scene' }, { channel: 'party', groupId: 'squad' },
  ].entries()) {
    const result = client.api.multiplayer.appendChat({
      text: 'Here', event: 'chat', data: null, sceneId: 'wrong', groupId: 'wrong', ...route,
    });
    const request = documentRequests(socket)[index];
    assert.deepEqual(request.writes[0].data, { text: 'Here', ...route });
    await confirmRequest(socket, client, request.operationId, 5 + index);
    await result;
  }
});

test('public chat waits for a confirmed conflict snapshot and retries the same intent with one confirmation timer', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1), starts = [], ends = [], pending = new Map();
  let clock = 10, completed = false;
  client.api.diagnostics = { enabled: true, record() {},
    begin(name, id) { starts.push([name, id]); pending.set(id, clock); },
    end(name, id) { if (pending.has(id)) { ends.push([name, id, clock - pending.get(id)]); pending.delete(id); } } };
  const result = client.api.multiplayer.performOperations([{ type: 'chat.append', payload: { text: 'Keep this message' } }],
    { kind: 'chat', requestedOperationId: 'retry-chat' }).then(value => { completed = true; return value; });
  const original = structuredClone(documentRequests(socket)[0]);
  clock = 20; await socket.receive(revisionDenial(original.operationId, 5));
  assert.equal(completed, false); assert.equal(documentRequests(socket).length, 1);
  assert.equal(socket.messages.at(-1).type, 'world.snapshot.request');
  const latest = structuredClone(client.state);
  latest.preferences.worldV2.scenes[0].fog.exploredByParty.party.rows[0] = [[0, 7]];
  clock = 40; await socket.receive({ type: 'world.snapshot', state: latest, revision: 5 });
  assert.equal(documentRequests(socket).length, 2);
  assert.deepEqual(documentRequests(socket)[1], { ...original, baseRevision: 5 });
  assert.equal(client.api.multiplayer.getStatus().pendingOperationCount, 1);
  clock = 70;
  await confirmRequest(socket, client, original.operationId, 6, state => {
    state.preferences.chatSystem.messages.push({ id: 'server-chat', text: 'Keep this message', data: null });
  });
  assert.equal((await result).operationId, original.operationId);
  assert.equal(completed, true); assert.equal(client.api.multiplayer.getStatus().pendingOperationCount, 0);
  assert.equal(client.state.preferences.chatSystem.messages.length, 1);
  assert.deepEqual(starts, [['network.confirm', original.operationId]]);
  assert.deepEqual(ends, [['network.confirm', original.operationId, 60]]);
  assert.equal(client.events.filter(event => event.type === 'world:operation-result').length, 1);
});

for (const type of ['status.apply', 'status.remove']) test(`${type} reuses already confirmed Fog revision without a snapshot reload`, async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const result = client.api.multiplayer.performStatusOperation(type, {
    operationId: `retry-${type}`, scope: 'actor', targetId: 'actor', definitionId: 'ordinary',
  });
  const original = structuredClone(documentRequests(socket)[0]);
  await confirmRequest(socket, client, 'background-fog', 5, state => {
    state.preferences.worldV2.scenes[0].fog.exploredByParty.party.rows[0] = [[0, 7]];
  });
  const imports = client.imports.length;
  await socket.receive(revisionDenial(original.operationId, 5));
  assert.equal(documentRequests(socket).length, 2);
  assert.deepEqual(documentRequests(socket)[1], { ...original, baseRevision: 5 });
  assert.equal(socket.messages.filter(message => message.type === 'world.snapshot.request').length, 0);
  assert.equal(client.imports.length, imports);
  await confirmRequest(socket, client, original.operationId, 6);
  assert.equal((await result).revision, 6);
});

for (const [name, edits] of [
  ['shortcut', [{ type:'hud.slot', index:0, before:null, slot:{ type:'single', label:'攀爬', refs:['skill:climb'] } }]],
  ['new meter', [{ type:'resource.add-custom', resourceId:'energy-one', current:1, max:3, name:'内力' },
    { type:'hud.bars', before:[], entries:[{ id:'resource:energy-one', sheet:true, hud:true, color:'#e95f37' }] }]],
]) test(`HUD ${name} preserves the original comparison and target across Fog commits`, async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const result = client.api.multiplayer.performOperations(edits.map(operation => ({
    type:'actor.runtime.perform', payload:{ actorId:'hero', sceneId:'scene', tokenId:'hero-token', operation },
  })));
  const original = structuredClone(documentRequests(socket)[0]);
  await confirmRequest(socket, client, 'background-fog', 5, state => {
    state.preferences.worldV2.scenes[0].fog.exploredByParty.party.rows[0] = [[0, 7]];
  });
  await socket.receive(revisionDenial(original.operationId, 5));
  assert.deepEqual(documentRequests(socket)[1], { ...original, baseRevision:5 });
  await confirmRequest(socket, client, original.operationId, 6);
  assert.equal((await result).revision, 6);
});

for (const op of [{type:'resource.step',resourceId:'ki',amount:-1}, {type:'item.consume',itemId:'heal'},
  {type:'hud.slot',index:1,slot:null}]) test(`HUD never replays ${op.type} without a layout comparison`, async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const result = client.api.multiplayer.performOperations([{
    type:'actor.runtime.perform', payload:{actorId:'hero', sceneId:'scene', tokenId:'hero-token', operation:op},
  }]);
  const reject = assert.rejects(result, { code:'revision_conflict' });
  await socket.receive(revisionDenial(documentRequests(socket)[0].operationId, 5, client.state));
  await reject;
  assert.equal(documentRequests(socket).length, 1);
});

for (const allowed of [true,false]) test(`a meter click waits for an outstanding vision source ${allowed?'commit':'denial'} without replay`, async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const vision = client.api.multiplayer.setVisionSource('hero-token');
  const complete = allowed ? vision : assert.rejects(vision, { code:'vision_source_not_controlled' });
  const operation = { type:'resource.customDelta', resourceId:'qi', amount:-1 };
  const step = client.api.multiplayer.performOperations([{
    type:'actor.runtime.perform', payload:{actorId:'hero',sceneId:'scene',tokenId:'hero-token',operation},
  }]);
  assert.equal(documentRequests(socket).length,0);
  if (allowed) {
    await confirmRequest(socket,client,'vision-1',5);
    assert.equal(documentRequests(socket).length,0);
    await socket.receive({type:'vision.source.ack',tokenId:'hero-token',revision:5});
  } else await socket.receive({type:'vision.source.denied',code:'vision_source_not_controlled'});
  await complete;
  const [sent] = documentRequests(socket);
  assert.equal(sent.baseRevision,allowed?5:4);
  assert.deepEqual(sent.writes[0].data.operation,operation);
  await confirmRequest(socket,client,sent.operationId,sent.baseRevision+1);
  await step;
  assert.equal(documentRequests(socket).length,1);
});

test('the action editor waits for selection and never resubmits over a concurrent write', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const vision = client.api.multiplayer.setVisionSource('hero-token');
  const action = {id:'slash',name:'斩击'};
  const save = client.api.multiplayer.performOperations([{
    type:'actor.action.upsert',payload:{actorId:'hero',action},
  }]);
  const conflict = assert.rejects(save,{code:'revision_conflict'});
  await confirmRequest(socket,client,'vision-1',5);
  assert.equal(documentRequests(socket).length,0);
  await socket.receive({type:'vision.source.ack',tokenId:'hero-token',revision:5});
  await vision;
  const [sent] = documentRequests(socket);
  assert.equal(sent.baseRevision,5);
  assert.deepEqual(sent.writes[0].data.action,action);
  await socket.receive(revisionDenial(sent.operationId,6,client.state));
  await conflict;
  assert.equal(documentRequests(socket).length,1);
});

test('retrying chat preserves queued operation ordering until the first authoritative commit and ACK', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const first = client.api.multiplayer.performOperations([{ type: 'chat.append', payload: { text: 'First' } }],
    { requestedOperationId: 'first-chat' });
  const second = client.api.multiplayer.performOperations([{ type: 'chat.append', payload: { text: 'Second' } }],
    { requestedOperationId: 'second-chat' });
  await socket.receive(revisionDenial('first-chat', 5, client.state));
  assert.deepEqual(documentRequests(socket).map(message => message.operationId), ['first-chat', 'first-chat']);
  await confirmRequest(socket, client, 'first-chat', 6); await first;
  assert.deepEqual(documentRequests(socket).map(message => message.operationId), ['first-chat', 'first-chat', 'second-chat']);
  assert.equal(documentRequests(socket)[2].baseRevision, 6);
  await confirmRequest(socket, client, 'second-chat', 7); await second;
});

test('revision retries are bounded and retain the original operation ID until final failure', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const result = client.api.multiplayer.performOperations([{ type: 'chat.append', payload: { text: 'Bounded' } }],
    { requestedOperationId: 'bounded-chat' });
  const rejected = assert.rejects(result, { code: 'revision_conflict' });
  for (let revision = 5; revision <= 8; revision++) await socket.receive(revisionDenial('bounded-chat', revision, client.state));
  await rejected;
  assert.deepEqual(documentRequests(socket).map(message => [message.operationId, message.baseRevision]),
    [['bounded-chat', 4], ['bounded-chat', 5], ['bounded-chat', 6], ['bounded-chat', 7]]);
  assert.equal(client.api.multiplayer.getStatus().pendingOperationCount, 0);
});

for (const code of ['status_target_not_controlled', 'status_definition_not_found', 'entity_conflict', 'persist_failed']) {
  test(`a retried Status intent still fails immediately on ${code}`, async t => {
    const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
    const result = client.api.multiplayer.performStatusOperation('status.apply', {
      operationId: 'denied-status', scope: 'actor', targetId: 'actor', definitionId: 'ordinary',
    });
    const rejected = assert.rejects(result, { code });
    await socket.receive(revisionDenial('denied-status', 5, client.state));
    await socket.receive({ type: 'document.batch.denied', operationId: 'denied-status', revision: 5, code });
    await rejected;
    assert.equal(documentRequests(socket).length, 2);
    assert.equal(client.api.multiplayer.getStatus().pendingOperationCount, 0);
  });
}

for (const operations of [
  [{ type: 'status.setStacks', payload: { scope: 'actor', targetId: 'actor', definitionId: 'ordinary', stacks: 2 } }],
  [{ type: 'status.definition.delete', payload: { definitionId: 'ordinary' } }],
  [{ type: 'token.move', payload: { sceneId: 'scene', tokenId: 'scout', x: 50, y: 20 } }],
  [{ type: 'chat.append', payload: { text: 'Mixed' } }, { type: 'chat.clear', payload: {} }],
  [{ type: 'actor.upsert', payload: { actor: { id: 'actor', name: 'Replacement' } } }],
]) test(`absolute, movement or mixed ${operations.at(-1).type} intents never automatically retry`, async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const id = operations[0].type==='token.move' ? 'mv1.4.unsafe-retry' : 'unsafe-retry';
  const result = client.api.multiplayer.performOperations(operations, { requestedOperationId: id });
  const rejected = assert.rejects(result, { code: 'revision_conflict' });
  await socket.receive(revisionDenial(id, 5, client.state)); await rejected;
  assert.equal(documentRequests(socket).length, 1);
});

test('conditional direct document writes preserve their precondition and are not automatically retried', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const writes = [{ action: 'update', document: { type: 'Status', id: 'actor', parent: null }, intent: 'status.remove',
    data: { scope: 'actor', targetId: 'actor', definitionId: 'ordinary' }, precondition: { expectedEffects: [] } }];
  const result = client.api.multiplayer.performDocumentBatch(writes, { requestedOperationId: 'conditional-status' });
  const rejected = assert.rejects(result, { code: 'revision_conflict' });
  await socket.receive(revisionDenial('conditional-status', 5, client.state)); await rejected;
  assert.equal(documentRequests(socket).length, 1);
  assert.deepEqual(documentRequests(socket)[0].writes, writes);
});

for (const change of ['world', 'scene']) test(`a Status conflict cannot carry an old intention into a changed ${change}`, async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const result = client.api.multiplayer.performStatusOperation('status.remove', {
    operationId: 'old-status', scope: 'actor', targetId: 'actor', definitionId: 'ordinary',
  });
  const rejected = assert.rejects(result, { code: change === 'world' ? 'operation_rebase_failed' : 'status_rebase_failed' });
  const latest = structuredClone(client.state);
  if (change === 'world') latest.preferences.worldV2.id = 'other-world';
  else latest.preferences.worldV2.activeSceneId = 'other-scene';
  await socket.receive(revisionDenial('old-status', 5, latest)); await rejected;
  assert.equal(documentRequests(socket).length, 1);
});

test('disconnect while a conflict snapshot imports cancels the intent without resending', async t => {
  const client = await runtime(t), socket = FakeWebSocket.instances.at(-1);
  const result = client.api.multiplayer.performOperations([{ type: 'chat.append', payload: { text: 'Cancelled' } }],
    { requestedOperationId: 'cancelled-retry' });
  const rejected = assert.rejects(result, { code: 'operation_cancelled' });
  let completeImport;
  client.api.importState = () => new Promise(resolve => { completeImport = resolve; });
  await socket.receive(revisionDenial('cancelled-retry', 5, client.state));
  assert.equal(typeof completeImport, 'function');
  client.api.multiplayer.disconnect(); completeImport(); await settle(); await rejected;
  assert.equal(documentRequests(socket).length, 1);
});

test('B25 refuses resume to a host without the versioned size profile before any writes', async t => {
  const r=await runtime(t);
  const socket=r.reconnect();
  const legacy=welcome(null,4,true);
  delete legacy.capabilities.sizeProfileVersion;
  await socket.receive(legacy);
  assert.equal(r.api.multiplayer.getStatus().connected,false);
  assert.deepEqual(socket.messages.map(m=>m.type),['hello']);
});

test('movement v1 requires a new preview after an old request or incompatible reconnect', async t => {
  const client=await runtime(t);
  await assert.rejects(submitMove(client,'part-0'),{code:'movement_revision_required'});
  assert.deepEqual(documentRequests(FakeWebSocket.instances.at(-1)),[]);
  const sock=client.reconnect(), legacy=welcome(client.state,5);
  delete legacy.capabilities.movementRevision;
  await sock.receive(legacy);
  await assert.rejects(submitMove(client,null),{code:'movement_revision_required'});
  assert.deepEqual(documentRequests(sock),[]);
});
