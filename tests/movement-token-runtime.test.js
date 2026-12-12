import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMovementStatusMutations,
  createOperationMovementTokenRuntimeSystem,
  createMovementTokenRuntimeSystem,
} from '../src/movement/token-runtime.js';
import { INFINITE_HORROR_STATUS_DEFINITIONS } from '../src/rulesets/infinite-horror/statuses.js';
import { applyWorldOperations, projectWorldOperationState } from '../src/world/operations.js';
import { createMovementAuthority } from '../src/movement/authority.js';

function actor() {
  return { id: 'actor-a', name: 'Template', effects: [] };
}

function token(overrides = {}) {
  return {
    id: 'token-a', actorId: 'actor-a', actorLink: true, actorDelta: null,
    placement: 'map', x: 1.5, y: 1.5, featureId: null,
    diameterMeters: 1, rotation: 0, elevationMeters: 0,
    hidden: false, locked: false, showName: true, effects: [],
    ...overrides,
  };
}

function world(tokenValue = token()) {
  return {
    schemaVersion: 2,
    id: 'world-test', name: 'World',
    ruleset: { id: 'infinite-horror', version: '1.1.0' },
    actors: [actor()],
    statusDefinitions: structuredClone(INFINITE_HORROR_STATUS_DEFINITIONS),
    activeSceneId: 'scene-a',
    scenes: [{
      id: 'scene-a', name: 'Scene', mapPackage: { id: 'map', version: '1' },
      tokens: [tokenValue], markers: [], attackAreas: [], sceneEvents: [], settings: {},
    }],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function fixture({
  tokenValue = token(), features = [],
  statusCapabilities = { canMove: true, canInteract: true, collisionBypassGroups: [] },
  multiplayer = null, combat = null, authoritative = false,
} = {}) {
  let currentWorld = world(tokenValue);
  const state = {
    characters: [{ id: tokenValue.id, location: { type: 'map', x: 999, y: 999 } }],
    preferences: {
      featureStates: {},
      ...(combat ? { combatSystem: { combat } } : {}),
    },
    sceneEvents: [],
  };
  const listeners = new Map();
  const events = [];
  const api = {
    mapPackage: {
      id: 'map', mapId: 'map', version: '1', width: 20, height: 20,
      features, roadBuffers: [], liquidBodies: [], floodRules: {}, navigation: {},
    },
    getState() { return structuredClone(state); },
    tokens: {
      get(id) {
        const scene = currentWorld.scenes.find(item => item.id === currentWorld.activeSceneId);
        const value = scene.tokens.find(item => String(item.id) === String(id));
        return value ? structuredClone(value) : null;
      },
      list() {
        const scene = currentWorld.scenes.find(item => item.id === currentWorld.activeSceneId);
        return structuredClone(scene.tokens);
      },
    },
    world: {
      get() { return structuredClone(currentWorld); },
      getActiveScene() {
        return structuredClone(currentWorld.scenes.find(item => item.id === currentWorld.activeSceneId));
      },
      async commit(next) { currentWorld = structuredClone(next); return structuredClone(currentWorld); },
    },
    status: {
      resolve() {
        return {
          statusVersion: 'test', statuses: [],
          capabilities: structuredClone(statusCapabilities),
        };
      },
    },
    on(name, listener) {
      const set = listeners.get(name) || new Set();
      set.add(listener);
      listeners.set(name, set);
      return () => set.delete(listener);
    },
    emit(name, detail) {
      events.push({ name, detail: structuredClone(detail) });
      for (const listener of listeners.get(name) || []) listener({ detail });
    },
  };
  if (multiplayer) api.multiplayer = multiplayer;
  const operations = [];
  if (authoritative) {
    const authority = createMovementAuthority(() => api.mapPackage);
    api.world.performOperations = async batch => {
      operations.push(...structuredClone(batch));
      const input = projectWorldOperationState({ ...state, preferences: { ...state.preferences, worldV2: currentWorld } });
      const applied = applyWorldOperations(input, batch, {
        source: { role: 'offline' }, validateTokenMovePath: args => authority({ ...args, capabilities: statusCapabilities }),
      });
      currentWorld = applied.state.preferences.worldV2;
      return applied;
    };
    api.world.commit = () => { throw new Error('Movement must not commit a full World'); };
  }
  const createRuntime = authoritative ? createOperationMovementTokenRuntimeSystem : createMovementTokenRuntimeSystem;
  createRuntime().register(api);
  return { api, events, getWorld: () => structuredClone(currentWorld), state, operations };
}

function once(api, name) {
  return new Promise(resolve => {
    const off = api.on(name, event => { off(); resolve(event.detail); });
  });
}

test('production movement and feature transitions submit intents without a full World write', async () => {
  const { api, operations } = fixture({ authoritative: true, features: [{
    id: 'room', entrance: [9.5, 10.5], center: [10, 10], capabilities: { enterable: true },
  }] });
  assert.equal((await api.movement.moveTokenTo('token-a', { x: 5.5, y: 6.5 })).committed, true);
  assert.equal(operations[0].type, 'token.movePath');
  assert.deepEqual(operations[0].payload.expectedOrigins, {
    'token-a': { x: 1.5, y: 1.5, elevationMeters: 0 },
  });
  assert.equal((await api.movement.moveTokenTo('token-a', { x: 9.5, y: 10.5 }, { type: 'feature', featureId: 'room' })).committed, true);
  assert.equal(api.tokens.get('token-a').placement, 'feature');
  assert.equal(await api.movement.exitFeature('token-a'), true);
  assert.equal(api.tokens.get('token-a').placement, 'map');
  assert.deepEqual(operations.slice(1).map(operation => operation.type), ['token.move', 'token.move']);
});

test('hosted movement cannot fall back to a full World commit when its operation port is missing', () => {
  let commits = 0;
  const api = { tokens: { get() {} }, world: { get() {}, commit() { commits++; } } };
  assert.throws(() => createOperationMovementTokenRuntimeSystem().register(api), { code: 'world_operation_unavailable' });
  assert.equal(commits, 0);
});

test('Movement Runtime commits map movement to Scene.tokens without mutating Character location directly', async () => {
  const { api, getWorld, state } = fixture();
  const route = await api.movement.planTokenMove('token-a', { x: 5.5, y: 6.5 });
  assert.equal(route.valid, true);
  const moved = once(api, 'token:move');
  assert.equal(api.movement.commitTokenMove(), true);
  await moved;

  const committed = getWorld().scenes[0].tokens[0];
  assert.equal(committed.placement, 'map');
  assert.equal(committed.x, 5.5);
  assert.equal(committed.y, 6.5);
  assert.deepEqual(state.characters[0].location, { type: 'map', x: 999, y: 999 });
});

test('Movement Runtime enters and exits a Feature by changing canonical Token placement', async () => {
  const building = {
    id: 'building-1', center: [10, 10], entrance: [9.5, 10.5],
    capabilities: { enterable: true },
  };
  const { api, getWorld } = fixture({ features: [building] });

  const route = await api.movement.planTokenMove('token-a', { x: 9.5, y: 10.5 }, {
    type: 'feature', featureId: 'building-1',
  });
  assert.equal(route.valid, true);
  let moved = once(api, 'token:move');
  assert.equal(api.movement.commitTokenMove(), true);
  await moved;
  let committed = getWorld().scenes[0].tokens[0];
  assert.equal(committed.placement, 'feature');
  assert.equal(committed.featureId, 'building-1');
  assert.equal(committed.x, null);
  assert.equal(committed.y, null);

  moved = once(api, 'token:move');
  assert.equal(await api.movement.exitFeature('token-a'), true);
  await moved;
  committed = getWorld().scenes[0].tokens[0];
  assert.equal(committed.placement, 'map');
  assert.equal(committed.featureId, null);
  assert.equal(Number.isFinite(committed.x), true);
  assert.equal(Number.isFinite(committed.y), true);
});

test('Feature Actor-status side effects on an unlinked Token write Synthetic Actor actorDelta only', () => {
  const source = world(token({
    id: 'npc-1', actorLink: false, actorDelta: {},
  }));
  const next = applyMovementStatusMutations(source, 'npc-1', [{
    type: 'status.apply', scope: 'actor', targetId: 'actor-a',
    statusId: 'status-rooted', stacks: 1,
  }], { source: { type: 'feature', featureId: 'trap-1', action: 'enter' } });

  assert.deepEqual(next.actors[0].effects, []);
  const npc = next.scenes[0].tokens[0];
  assert.equal(npc.actorLink, false);
  assert.equal(npc.actorDelta.effects.length, 1);
  assert.equal(npc.actorDelta.effects[0].definitionId, 'status-rooted');
});

test('movement preview and commit planning share structured status and permission failures', async () => {
  const rooted = fixture({
    statusCapabilities: { canMove: false, canInteract: true, reasons: ['定身状态禁止移动'], collisionBypassGroups: [] },
  });
  const rootedInspection = rooted.api.movement.inspectTokenMove('token-a', { x: 4.5, y: 1.5 });
  assert.equal(rootedInspection.valid, false);
  assert.equal(rootedInspection.code, 'status_movement_forbidden');
  assert.equal(rootedInspection.reason, '定身状态禁止移动');
  assert.equal((await rooted.api.movement.validateTokenMove('token-a', { x: 4.5, y: 1.5 })).code, 'status_movement_forbidden');
  assert.equal(await rooted.api.movement.planTokenMove('token-a', { x: 4.5, y: 1.5 }), null);

  const denied = fixture({
    multiplayer: {
      getStatus: () => ({ session: { role: 'player' } }),
      canControlToken: () => false,
    },
  });
  const deniedInspection = denied.api.movement.inspectTokenMove('token-a', { x: 4.5, y: 1.5 });
  assert.equal(deniedInspection.code, 'movement_permission_denied');
  assert.match(deniedInspection.reason, /没有.*移动权限/);
});

test('direct keyboard-style movement uses the same authoritative movement transaction', async () => {
  const { api, getWorld } = fixture();
  const result = await api.movement.moveTokenTo('token-a', { x: 6.5, y: 1.5 });
  assert.equal(result.valid, true);
  assert.equal(result.committed, true);
  assert.equal(getWorld().scenes[0].tokens[0].x, 6.5);
});
