import assert from 'node:assert/strict';
import test from 'node:test';
import { createMcpRuntime } from '../mcp/index.mjs';
import { createAudioEngine } from '../src/ui/audio-engine.js';
import { installSceneMedia } from '../src/entities/index.js';
import { hostedBrowserRuntime } from './helpers/hosted-browser-runtime.js';

test('MCP scopes same-ID handouts and audio to the active scene; clients drop late messages after switching', async t => {
  const client = await hostedBrowserRuntime(t);
  const { api, socket } = client;
  const audio = createAudioEngine({ windowNode: {} });
  t.after(() => audio.destroy());
  let displayed = null;
  installSceneMedia(api, async () => {
    api.audioEngine = audio;
    api.handoutsPanel = { show(item) { displayed = item; }, close() { displayed = null; } };
  });
  const source = api.world.get().scenes[0], destination = { ...source, id: 'next-scene', name: 'Next' };
  const events = [], pending = [];
  for (const type of ['audio:sync', 'handout:push']) api.on(type, event => events.push([type, event.detail.sceneId]));
  const runtime = createMcpRuntime({
    getWorld: () => ({ state: api.exportState(), revision: 40 }),
    getMapForScene: () => api.mapPackage,
    onAudioSync: payload => pending.push({ type: 'audio:sync', payload }),
    onPushHandout: payload => pending.push({ type: 'handout:push', payload }),
  });
  let requestId = 0;
  async function call(name, args) {
    const reply = await runtime.handleRpcMessage({ jsonrpc: '2.0', id: ++requestId,
      method: 'tools/call', params: { name, arguments: args } });
    const data = JSON.parse(reply.result.content[0].text);
    assert.equal(data.status, 'ok');
    return data;
  }
  const handout = { id: 'shared-id', title: '线索', content: '城门' };
  await call('play_audio', { ambienceId: 'rain', volume: 0.25 });
  assert.equal((await call('push_handout', handout)).totalHandouts, 1);
  const first = pending.splice(0);
  for (const event of first) await socket.receive(event);
  assert.deepEqual(events, [['audio:sync', source.id], ['handout:push', source.id]]);
  assert.equal(audio.getState().ambienceId, 'rain');
  assert.equal(displayed.content, '城门');
  api.emit('state:import');
  assert.equal(audio.getState().paused, false, 'a snapshot of the same scene keeps playback');
  assert.equal(displayed.content, '城门');
  await client.commit('change-scene', [
    { type: 'scene.upsert', payload: { scene: destination } },
    { type: 'scene.activate', payload: { sceneId: destination.id } },
  ]);
  assert.equal(api.world.get().activeSceneId, destination.id);
  for (const event of first) {
    await socket.receive(event);
    await socket.receive({ type: event.type, payload: {} });
  }
  assert.equal(events.length, 2);
  assert.equal(audio.getState().paused, true);
  assert.equal(audio.getState().ambienceId, null);
  assert.equal(displayed, null);
  await call('play_audio', { ambienceId: 'wind', volume: 0 });
  const second = await call('push_handout', { ...handout, content: '北街' });
  for (const event of pending.splice(0)) await socket.receive(event);
  assert.deepEqual(events.slice(2), [['audio:sync', destination.id], ['handout:push', destination.id]]);
  assert.equal(audio.getState().volume, 0);
  assert.equal(audio.getState().ambienceId, 'wind');
  assert.equal(displayed.content, '北街');
  assert.equal(second.totalHandouts, 2);
  assert.equal((await call('push_handout', { ...handout, content: '北街更新' })).totalHandouts, 2);
});

test('pending media cannot reappear when lazy UI resolves after leaving and returning', async t => {
  const client = await hostedBrowserRuntime(t);
  const { api, socket } = client;
  const source = api.world.get().scenes[0], destination = { ...source, id: 'away', name: 'Away' };
  const loading = Promise.withResolvers();
  installSceneMedia(api, () => loading.promise);
  await socket.receive({ type: 'handout:push', payload: { sceneId: source.id, title: 'old' } });
  await socket.receive({ type: 'audio:sync', payload: { sceneId: source.id, ambienceId: 'rain' } });
  await client.commit('away', [
    { type: 'scene.upsert', payload: { scene: destination } },
    { type: 'scene.activate', payload: { sceneId: destination.id } },
  ]);
  await client.commit('return', [{ type: 'scene.activate', payload: { sceneId: source.id } }]);
  const deliveries = [];
  api.audioEngine = { applySync: item => deliveries.push(item) };
  api.handoutsPanel = { show: item => deliveries.push(item) };
  loading.resolve();
  await client.settle();
  assert.deepEqual(deliveries, []);
});
