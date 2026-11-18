import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { MeshStandardMaterial } from 'three';
import { canReadGameView, createGameFog, stampMaskRows } from '../maps/lanzhou-25d/game-fog.js';

const player = Object.freeze({ connected: true, retainsServerState: true,
  session: { role: 'player', identityStatus: 'active' } });
const disconnected = Object.freeze({ connected: false, retainsServerState: true, session: null });
const wall = { id: 'gate', category: 'gate', geometry: { points: [[40, 0], [45, 0], [45, 100], [40, 100]] },
  capabilities: { openable: true, vision: { occluder: true, blockingHeightMeters: 20, passableWhenOpen: true } } };

function fixture({ serverRuntime = true, connection = player, audience = { partyIds: ['red'], source: null } } = {}) {
  const map = { width: 100, height: 100, metersPerUnit: 1, features: [wall] };
  const scene = {
    id: 'street', featureStates: {}, sceneEvents: [], tokens: [],
    fog: { exploredByParty: { red: { rows: { 1: [[1, 2]] } }, blue: { rows: { 3: [[7, 8]] } } } },
  };
  const state = { preferences: { worldV2: { id: 'world', activeSceneId: scene.id, scenes: [scene] } } };
  const changes = [], errors = [];
  let audienceReads = 0, nextMask;
  const api = {
    mapPackage: map,
    getState: () => state,
    multiplayer: { getConnectionState: () => connection },
    vision: { readMapAudience() { audienceReads++; return audience; } },
  };
  const fog = createGameFog(api, { serverRuntime, onChange(mode) {
    changes.push(mode);
    if (mode === 'masked') nextMask?.resolve();
  }, onError(error) { errors.push(error); nextMask?.reject(error); } });
  return {
    fog, scene, changes, errors,
    get audienceReads() { return audienceReads; },
    setConnection(value) { connection = value; },
    setAudience(value) { audience = value; },
    nextMask() { nextMask = Promise.withResolvers(); return nextMask.promise; },
  };
}

test('3D map requires a settled active identity for hosted and retained server state', () => {
  assert.equal(canReadGameView(undefined, false), true);
  assert.equal(canReadGameView(undefined, true), false);
  for (const connection of [
    disconnected,
    { ...disconnected, joining: true },
    { ...player, session: null },
    { ...player, session: { role: 'player', identityStatus: 'pending' } },
    { ...player, applyingRemote: true },
    { ...player, resuming: true },
  ]) {
    for (const hosted of [false, true]) assert.equal(canReadGameView(connection, hosted), false);
  }
  assert.equal(canReadGameView(player, true), true);
  assert.equal(canReadGameView({ ...player, session: { role: 'gm', identityStatus: 'active' } }, true), true);
});

test('mask stamping clips spans to its own row and keeps stronger vision', () => {
  const data = new Uint8Array(12);
  stampMaskRows(data, 4, 3, [['1', [[-5, 1], [3, 8]]], ['2', [[2, 2]]], ['-1', [[0, 3]]], ['3', [[0, 3]]]], 145);
  stampMaskRows(data, 4, 3, [['1', [[1, 2]]]], 54);
  stampMaskRows(data, 4, 3, [['1', [[1, 1]]]], 255);
  assert.deepEqual([...data], [0, 0, 0, 0, 145, 255, 54, 145, 0, 0, 145, 0]);
});

test('offline GM sees the full map while an active player without an audience sees black', t => {
  const offline = fixture({ serverRuntime: false, connection: {}, audience: null });
  const hosted = fixture({ audience: null });
  t.after(() => { offline.fog.destroy(); hosted.fog.destroy(); });
  offline.fog.refresh();
  hosted.fog.refresh();
  assert.deepEqual(offline.changes, ['full']);
  assert.equal(offline.fog.precise(72.5, 52.5), true);
  assert.deepEqual(hosted.changes, ['blocked']);
  assert.equal(hosted.fog.level(7.5, 7.5), 0);
});

test('active players see only their audience history and lose it synchronously on connection changes', t => {
  const { fog, changes, setConnection, setAudience } = fixture();
  const material = new MeshStandardMaterial();
  t.after(() => { fog.destroy(); material.dispose(); });
  fog.attach({ traverse: visit => visit({ material }) });
  const shader = { uniforms: {}, vertexShader: '#include <worldpos_vertex>', fragmentShader: '#include <opaque_fragment>' };
  material.onBeforeCompile(shader);
  const texture = shader.uniforms.mapFog.value;
  fog.refresh();
  assert.deepEqual(changes, ['history']);
  assert.equal(fog.level(7.5, 7.5), 54);
  assert.equal(fog.level(37.5, 17.5), 0);
  assert.equal(fog.visible(7.5, 7.5), false, 'history must not show a currently hidden token');
  assert.equal(texture.image.data[texture.image.width + 1], 54);
  for (const connection of [{ ...player, applyingRemote: true }, disconnected, { ...player, resuming: true }]) {
    setConnection(connection);
    fog.refresh();
    assert.equal(changes.at(-1), 'blocked');
    assert.equal(fog.level(7.5, 7.5), 0);
    assert.equal(shader.uniforms.mapFogEnabled.value, true);
    assert.ok(texture.image.data.every(value => value === 0), 'the shader texture is cleared as well');
  }
  setConnection(player);
  setAudience({ partyIds: ['blue'], source: null });
  fog.refresh();
  assert.equal(changes.at(-1), 'history');
  assert.equal(fog.level(7.5, 7.5), 0, 'the prior audience history is not retained');
  assert.equal(fog.level(37.5, 17.5), 54);
});

test('a pending or reconnecting session does not read the vision audience', t => {
  const view = fixture({ connection: { ...player, session: { role: 'player', identityStatus: 'pending' } } });
  t.after(view.fog.destroy);
  view.fog.refresh();
  view.setConnection(disconnected);
  view.fog.refresh();
  view.setConnection({ ...player, resuming: true });
  view.fog.refresh();
  assert.equal(view.audienceReads, 0);
  assert.equal(view.fog.level(7.5, 7.5), 0);
});

test('authorized visibility respects the open gate and an interrupted request cannot unmask', { timeout: 5000 }, async t => {
  const source = { x: 22.5, y: 52.5, elevationMeters: 0, preciseRangeMeters: 55,
    vagueRangeMeters: 75, lighting: 'normal', lineOfSightEnabled: true };
  const view = fixture({ audience: { partyIds: ['red'], source } });
  t.after(view.fog.destroy);
  let completed = view.nextMask();
  view.fog.refresh();
  await completed;
  assert.equal(view.fog.precise(source.x, source.y), true);
  assert.equal(view.fog.level(62.5, 52.5), 0);

  completed = view.nextMask();
  view.scene.featureStates = { gate: { open: true } };
  view.fog.refresh();
  await completed;
  assert.equal(view.fog.precise(62.5, 52.5), true);
  assert.equal(view.fog.level(87.5, 52.5), 145);

  view.scene.featureStates = {};
  view.fog.refresh();
  view.setConnection(disconnected);
  view.fog.refresh();
  assert.equal(view.fog.level(source.x, source.y), 0);
  await setImmediate();
  assert.equal(view.changes.at(-1), 'blocked');
  assert.equal(view.fog.level(source.x, source.y), 0);
  assert.deepEqual(view.errors, []);
});
