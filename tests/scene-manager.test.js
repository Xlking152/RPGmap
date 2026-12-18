import test from 'node:test';
import assert from 'node:assert/strict';

import { createSceneManagerSystem } from '../src/scene/manager.js';

function fixture() {
  let world = {
    activeSceneId: 'scene-a',
    scenes: [
      { id: 'scene-a', name: 'A', mapPackage: { id: 'map-a', version: '1' } },
      { id: 'scene-a2', name: 'A2', mapPackage: { id: 'map-a', version: '1' } },
      { id: 'scene-b', name: 'B', mapPackage: { id: 'map-b', version: '2' } },
    ],
  };
  const calls = { setActive: [], stored: [], reload: 0, persist: 0, create: [] };
  const api = {
    mapPackage: { id: 'map-a', version: '1' },
    map: { getContainer: () => null },
    world: {
      get: () => structuredClone(world),
      listScenes: () => structuredClone(world.scenes),
      getActiveScene: () => structuredClone(world.scenes.find(scene => scene.id === world.activeSceneId)),
      async setActiveScene(id) { calls.setActive.push(id); world.activeSceneId = id; return structuredClone(world.scenes.find(scene => scene.id === id)); },
      async createScene(options) { calls.create.push(options); return { id: 'created', ...options }; },
    },
    persistNow() { calls.persist += 1; },
    emit() {},
  };
  const mapPackages = {
    list: () => [{ id: 'map-a' }, { id: 'map-b' }],
    async load(ref) { return { id: ref.id, version: ref.id === 'map-b' ? '2' : '1', createSvg() {} }; },
  };
  const manager = {
    activateStoredScene(worldId, sceneId) { calls.stored.push([worldId, sceneId]); return { id: sceneId }; },
  };
  createSceneManagerSystem({
    mapPackages,
    worldCatalogManager: manager,
    worldId: 'world-a',
    reload: () => { calls.reload += 1; },
  }).register(api);
  return { api, calls };
}

test('same-Map Scene activation stays inside the current Runtime', async () => {
  const { api, calls } = fixture();
  await api.scenes.activate('scene-a2');
  assert.deepEqual(calls.setActive, ['scene-a2']);
  assert.equal(calls.reload, 0);
});

test('cross-Map offline Scene activation updates stored World and reloads Runtime', async () => {
  const { api, calls } = fixture();
  await api.scenes.activate('scene-b');
  assert.equal(calls.persist, 1);
  assert.deepEqual(calls.stored, [['world-a', 'scene-b']]);
  assert.equal(calls.reload, 1);
});

test('Scene creation resolves its target package through MapPackage Registry', async () => {
  const { api, calls } = fixture();
  await api.scenes.create({ name: 'B Scene', mapPackage: { id: 'map-b', version: '2' } });
  assert.equal(calls.create[0].name, 'B Scene');
  assert.equal(calls.create[0].mapPackage.id, 'map-b');
});

test('Scene deletion validates fallback mapPackage, skips stale render on cross-map reload, and protects last scene', async () => {
  const loaded = [];
  const performed = [];
  let reloaded = 0;
  let world = {
    activeSceneId: 'scene-a',
    scenes: [
      { id: 'scene-a', name: 'A', mapPackage: { id: 'map-a', version: '1' } },
      { id: 'scene-b', name: 'B', mapPackage: { id: 'map-b', version: '2' } },
    ],
  };
  const api = {
    mapPackage: { id: 'map-a', version: '1' },
    map: { getContainer: () => null },
    world: {
      get: () => structuredClone(world),
      listScenes: () => structuredClone(world.scenes),
      getActiveScene: () => structuredClone(world.scenes.find(s => s.id === world.activeSceneId)),
      async performOperations(ops, options) {
        performed.push({ ops, options });
        world.activeSceneId = 'scene-b';
        world.scenes = world.scenes.filter(s => s.id !== 'scene-a');
      },
    },
    emit() {},
  };
  createSceneManagerSystem({
    mapPackages: {
      list: () => [{ id: 'map-a', version: '1' }, { id: 'map-b', version: '2' }],
      async load(ref) { loaded.push(ref); return { ...ref, createSvg() {} }; },
    },
    reload: () => { reloaded += 1; },
  }).register(api);

  await api.scenes.delete('scene-a');
  assert.deepEqual(loaded, [{ id: 'map-b', version: '2' }]);
  assert.equal(performed.length, 1);
  assert.deepEqual(performed[0].ops, [
    { type: 'scene.activate', payload: { sceneId: 'scene-b' } },
    { type: 'scene.delete', payload: { sceneId: 'scene-a' } },
  ]);
  assert.equal(performed[0].options.render, false);
  assert.equal(reloaded, 1);

  await assert.rejects(() => api.scenes.delete('scene-b'), { code: 'scene_transition_pending' });
});
