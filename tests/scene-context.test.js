import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCurrentScene, assertSceneOrigin, resolveSceneContext } from '../src/world/scene-context.js';

const world = { activeSceneId: 'street', scenes: [{ id: 'street' }, { id: 'inn' }] };
const player = { role: 'player', identityStatus: 'active', userId: 'user-1' };
const gm = { role: 'gm' };

test('scene scope uses the authenticated session and rejects inactive identities', () => {
  const context = resolveSceneContext(world, player, { role: 'gm', userId: 'other', draftSceneId: 'inn' });
  assert.equal(context.scene, world.scenes[0]);
  assert.equal(context.userId, player.userId);
  assert.equal(context.role, 'player');
  for (const viewer of [null, {}, { ...player, userId: null }, { ...player, identityStatus: 'pending' }]) {
    assert.throws(() => resolveSceneContext(world, viewer), { code: 'identity_required' });
  }
  assert.throws(() => resolveSceneContext(null, gm), { code: 'world_uninitialized' });
  assert.throws(() => assertCurrentScene(context, undefined, true), { code: 'scene_not_active' });
  assert.throws(() => assertCurrentScene(context, ['street']), { code: 'invalid_scene_id' });
});

test('players cannot probe off-scene IDs, GM can select scenes without changing the live one', () => {
  for (const sceneId of ['inn', 'missing']) {
    assert.throws(() => resolveSceneContext(world, player, { sceneId }), { code: 'scene_not_active' });
  }
  assert.throws(() => resolveSceneContext(world, gm, { sceneId: 'missing' }), { code: 'scene_not_found' });
  assert.throws(() => resolveSceneContext(world, gm, { sceneId: 'inn', activeOnly: true }), { code: 'scene_not_active' });
  assert.equal(resolveSceneContext(world, gm, { sceneId: 'inn' }).scene, world.scenes[1]);
  assert.equal(resolveSceneContext(world, gm, { draftSceneId: 'inn' }).activeSceneId, 'inn');
  assert.equal(world.activeSceneId, 'street');
});

test('queued writes require the original world and current scene at commit time', () => {
  const context = resolveSceneContext(world, gm);
  const origin = { worldId: 'world-1', activeSceneId: 'street' };
  assertSceneOrigin('world-1', context, origin);
  assert.throws(() => assertSceneOrigin('world-2', context, origin), { code: 'world_changed' });
  const switched = resolveSceneContext({ ...world, activeSceneId: 'inn' }, gm);
  assert.throws(() => assertSceneOrigin('world-1', switched, origin), { code: 'scene_not_active' });
});
