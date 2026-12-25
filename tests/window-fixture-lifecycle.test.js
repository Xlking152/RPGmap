import test from 'node:test';
import assert from 'node:assert/strict';
import { documentWritesToWorldOperations, worldOperationsToDocumentWrites } from '../src/documents/protocol.js';
import { commitProgressiveDamageEvent, createDamagePreview, deriveSceneState, undoLastSceneEvent } from '../src/engine/state.js';
import { deriveDynamicSlabBreachPortals, resolveFallenTokensForSlabHits } from '../src/engine/floors.js';
import { createFeatureOperations } from '../src/interaction/operations.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { isPointVisibleInFvttLighting } from '../src/vision/lighting-composer.js';
import { normalizeSceneLight } from '../src/vision/lighting-model.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { applyWorldOperations, projectWorldOperationState } from '../src/world/operations.js';

import { interactionsForToken, listSceneDoors, audienceSummary } from '../mcp/src/map-inspection.mjs';

function fixture() {
  const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const window = (id, x) => ({
    id, kind: 'window', category: 'window', layer: 'L4', floorId: 'L4-1',
    geometry: { type: 'polygon', points: box(x - 1.5, 9.5, 3, 1) },
    capabilities: { destructible: true, vision: { occluder: false, blockingHeightMeters: 3 } },
    interaction: { kind: 'window', hostFeatureId: 'wall', initialState: { shuttered: false } },
  });
  const map = {
    id: 'inn', version: '1', width: 24, height: 22, metersPerUnit: 1,
    floors: [
      { id: 'L4-1', kind: 'floor', floorIndex: 0, baseElevationMeters: 0, zRange: [0, 3] },
      { id: 'L4-2', kind: 'floor', floorIndex: 1, baseElevationMeters: 3, zRange: [3, 6],
        floorSlab: { polygon: box(1, 1, 22, 19), hardness: 5, hp: 30 } },
    ],
    features: [
      { id: 'wall', category: 'wall', layer: 'L4', floorId: 'L4-1',
        geometry: { type: 'polygon', points: box(0, 9.5, 24, 1) },
        capabilities: { vision: { occluder: true, blockingHeightMeters: 3 } } },
      window('west', 8), window('east', 14),
      { id: 'stand', name: 'Lamp', category: 'prop', layer: 'L4', floorId: 'L4-1', mode: 'object',
        geometry: { type: 'polygon', points: box(4.5, 5.5, 1, 1) },
        capabilities: { destructible: true } },
    ],
  };
  const lights = [
    normalizeSceneLight({ id: 'a', x: 5, y: 6, attachedFeatureId: 'stand' }),
    normalizeSceneLight({ id: 'b', x: 17, y: 6 }),
    normalizeSceneLight({ id: 'c', x: 5, y: 6, floorId: 'L4-2', elevationMeters: 3 }),
  ];
  const token = { id: 'pc', actorId: 'hero', actorLink: true, placement: 'map', x: 8, y: 11.4,
    diameterMeters: 1, elevationMeters: 0, floorId: 'L4-1' };
  const worldV2 = { schemaVersion: 4, id: 'world', activeSceneId: 's', statusDefinitions: [],
    actors: [{ id: 'hero', type: 'pc', name: 'Hero', system: {}, effects: [] }],
    scenes: [{ id: 's', tokens: [token], featureStates: {}, sceneEvents: [], lights, attackAreas: [] }] };
  let state = projectWorldOperationState({ preferences: { worldV2 } });
  const scene = () => state.preferences.worldV2.scenes[0];
  let revision = 1;
  const apply = (operations, role = 'gm') => {
    const writes = worldOperationsToDocumentWrites(operations, { worldId: 'world', sceneId: 's' });
    const applied = applyWorldOperations(state, documentWritesToWorldOperations(writes), {
      ruleset: infiniteHorrorRuleset, mapForScene: () => map, source: { role, userId: role },
    });
    state = applied.state;
    revision++;
    return applied;
  };
  const actions = createFeatureOperations({ mapPackage: map, getState: () => state, readState: () => state,
    getStateRevision: () => revision, replaceState: () => assert.fail('unexpected legacy write'),
    performOperations: ops => apply(ops) });
  return {
    map, scene, actions, read: () => state,
    shutter: (featureId, shuttered) => apply([{ type: 'scene.window.shutter', payload: { featureId, shuttered } }]),
    traverse: () => apply([{ type: 'window.traverse', payload: { featureId: 'west', tokenId: 'pc' } }], 'player'),
    timeline: sceneEvents => apply([{ type: 'scene.content.replace',
      payload: { sceneId: 's', expectedSceneEvents: scene().sceneEvents, sceneEvents } }]),
    spatial: (floorId = 'L4-1') => sceneVisionContext(map, scene(), null, { floorId }),
  };
}

test('window and light document writes stay bound to the addressed scene and token', () => {
  const types = ['window.traverse', 'scene.window.shutter', 'light.place', 'light.move', 'light.update', 'light.remove'];
  const operations = types.map(type => ({ type, payload: type === 'window.traverse'
    ? { sceneId: 's', tokenId: 'pc', featureId: 'west' } : { sceneId: 's' } }));
  const writes = worldOperationsToDocumentWrites(operations, { worldId: 'world', sceneId: 's' });
  assert.deepEqual(documentWritesToWorldOperations(writes), operations);
  assert.deepEqual(writes[0].document, { type: 'Token', id: 'pc', parent: { type: 'Scene', id: 's' } });
  for (const write of writes.slice(1)) assert.deepEqual(write.document, { type: 'Scene', id: 's', parent: null });
  for (const write of writes) {
    const forged = { ...write, data: { ...write.data, sceneId: 'other' } };
    assert.throws(() => documentWritesToWorldOperations([forged]), { code: 'document_target_mismatch' });
  }
});

test('overlapping beams survive either open shutter and disappear with both shutters closed', async () => {
  const game = fixture();
  const visible = () => {
    const { lights, occluders } = game.spatial();
    return isPointVisibleInFvttLighting({ lights, occluders, ambientMode: 'dark', metersPerUnit: 1,
      observer: { x: 11, y: 20 }, target: { x: 11, y: 14 }, maxVisionMeters: 18 });
  };
  assert.equal(visible(), true);
  game.shutter('west', true);
  assert.equal(visible(), true);
  game.shutter('east', true);
  assert.equal(visible(), false);
  game.shutter('west', false);
  assert.equal(visible(), true);
  game.shutter('west', true);
  assert.equal((await game.actions.damage('west')).ok, true);
  assert.equal(visible(), true);
  assert.equal((await game.actions.restore('west')).ok, true);
  assert.equal(visible(), false);
});

test('shutter and traversal update both the canonical scene and the live view', () => {
  const game = fixture();
  game.shutter('west', true);
  assert.deepEqual(game.read().preferences.featureStates, game.scene().featureStates);
  game.shutter('west', false);
  game.traverse();
  assert.ok(game.scene().tokens[0].y < 9.5);
  assert.deepEqual(game.read().preferences.entitySystem.tokens, game.scene().tokens);
  game.traverse();
  assert.ok(game.scene().tokens[0].y > 10.5);
  assert.deepEqual(game.read().preferences.entitySystem.tokens, game.scene().tokens);
});

test('a player on the floor above cannot traverse a window directly below', () => {
  const game = fixture();
  Object.assign(game.scene().tokens[0], { floorId: 'L4-2', elevationMeters: 3 });
  assert.throws(game.traverse, { code: 'window_out_of_range' });
});

for (const direct of [true, false]) {
  test((direct ? 'direct fixture damage' : 'area damage') + ' → restore → undo twice conserves the lamp and the upstairs light', async () => {
    const game = fixture();
    function check(destroyed) {
      assert.deepEqual(deriveSceneState(game.scene().sceneEvents).destroyedLightIds, destroyed ? ['a'] : []);
      assert.equal(game.spatial().lights.length, destroyed ? 1 : 2);
      assert.equal(game.spatial('L4-2').lights.length, 1);
    }
    check(false);
    if (direct) {
      const result = await game.actions.damage('stand');
      assert.equal(result.ok, true, result.reason);
    } else {
      const hit = commitProgressiveDamageEvent(game.scene(), {
        id: 'blast', shape: 'circle', origin: { x: 5, y: 6 }, radius: 1, sourceFloorId: 'L4-1',
        zRange: [0, 2.5], destructionEnabled: true, destructionMode: 'obliterate',
      }, game.map.features, ['prop'], game.map);
      game.timeline(hit.state.sceneEvents);
    }
    check(true);
    const restored = await game.actions.restore('stand');
    assert.equal(restored.ok, true, restored.reason);
    check(false);
    game.timeline(undoLastSceneEvent(game.scene()).sceneEvents);
    check(true);
    game.timeline(undoLastSceneEvent(game.scene()).sceneEvents);
    check(false);
  });
}

test('an upstairs blast breaks the slab and creates a drop without destroying the lamp below', () => {
  const game = fixture();
  const blast = {
    id: 'blast', shape: 'circle', origin: { x: 5, y: 6 }, radius: 2, damageAmount: 45,
    sourceFloorId: 'L4-2', zRange: [3, 6], destructionEnabled: true, destructionMode: 'obliterate',
  };
  const hit = commitProgressiveDamageEvent(game.scene(), blast, game.map.features, ['prop'], game.map);
  game.timeline(hit.state.sceneEvents);
  const derived = deriveSceneState(game.scene().sceneEvents);
  assert.deepEqual(derived.destroyedLightIds, ['c']);
  assert.equal(derived.craterRegions.length, 0);
  assert.equal(game.spatial().lights.length, 2);
  const portals = deriveDynamicSlabBreachPortals(derived.floorSlabHits, game.map);
  assert.equal(portals.length, 1);
  assert.equal(portals[0].targetFloorId, 'L4-1');
  const { updatedTokens } = resolveFallenTokensForSlabHits({
    tokens: [{ id: 'up', x: 5, y: 6, floorId: 'L4-2', elevationMeters: 3 }],
    floorSlabHits: derived.floorSlabHits, mapPackage: game.map,
  });
  assert.equal(updatedTokens[0].floorId, 'L4-1');
  assert.equal(updatedTokens[0].elevationMeters, 0);
  const validate = createMovementAuthority(() => game.map);
  function canWalk(floorId) {
    const token = { ...game.scene().tokens[0], x: 1, y: 6, floorId };
    return validate({ scene: game.scene(), state: game.read(), token, origin: token,
      waypoints: [{ x: 9, y: 6 }], status: { capabilities: {} }, movementMode: 'walk' }).valid;
  }
  assert.equal(canWalk('L4-1'), true);
  assert.equal(canWalk('L4-2'), false);
  assert.equal(createDamagePreview(blast, game.map.features, ['prop'], game.map).craterPolygon, null);
  game.timeline(undoLastSceneEvent(game.scene()).sceneEvents);
  assert.equal(game.spatial('L4-2').lights.length, 1);
  assert.equal(deriveSceneState(game.scene().sceneEvents).floorSlabHits.length, 0);
  assert.equal(canWalk('L4-2'), true);
});

test('MCP discovers operable doors by capabilities and distinguishes reach from window traversal', async () => {
  const { scene, map, shutter, traverse, actions } = fixture();
  map.features.push(
    { id: 'paint', floorId: 'L4-1', name: '侧门', category: 'door', center: [8, 11] },
    { id: 'latch', floorId: 'L4-1', name: '木栅', center: [8, 12], capabilities: { actions: { open: true, close: true } } },
  );
  assert.deepEqual(listSceneDoors(scene(), map).map(d => d.featureId), ['latch']);
  const inspect = () => interactionsForToken(scene(), map, scene().tokens[0]);
  const { windows, doors } = inspect();
  assert.equal(doors[0].available, true);
  assert.equal(windows.find(w => w.featureId === 'east').canToggleShutter, false);
  const near = windows.find(w => w.featureId === 'west');
  assert.equal(near.available, true);
  assert.equal(near.canToggleShutter, true);
  shutter('west', true);
  const closed = inspect().windows.find(w => w.featureId === 'west');
  assert.equal(closed.canToggleShutter, true);
  assert.equal(closed.available, false);
  assert.equal(closed.code, 'window_shuttered');
  assert.throws(traverse, { code: 'window_shuttered' });
  assert.equal((await actions.damage('west')).ok, true);
  const broken = inspect().windows.find(w => w.featureId === 'west');
  assert.equal(broken.canToggleShutter, false);
  assert.equal(broken.available, true);
});

test('MCP projected view never includes GM details, secret triggers, or the identity of vague silhouettes', () => {
  const projection = { preferences: { worldV2: { activeSceneId: 's', scenes: [{ id: 's',
    triggers: [{ id: 'secret-trigger' }],
    tokens: [
      { id: 'known', name: '旅者', x: 1, y: 2, placement: 'map', gmNotes: 'secret-notes' },
      { id: 'secret-gm', hidden: true, placement: 'map' },
      { id: 'secret-id', name: 'secret-name', x: 3, y: 5, placement: 'map', audienceVisibility: 'vague' },
    ],
  }] } } };
  const result = audienceSummary(projection, 'player', 7);
  assert.equal(result.tokens.length, 2);
  assert.equal(result.tokens[0].tokenId, 'known');
  assert.equal(result.tokens[1].visibility, 'vague');
  assert.doesNotMatch(JSON.stringify(result), /secret/);
  assert.throws(() => audienceSummary(null, 'public', 7), { code: 'audience_unavailable' });
});
