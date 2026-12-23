import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultActor } from '../src/actor/model.js';
import { renderModernInventoryTab } from '../src/entities/sheet/modern-tabs.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { advanceStatusDurations, reduceStatusOperation } from '../src/status/model.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { collectEffectiveObservers, isTargetVisibleToObservers } from '../src/vision/token-vision.js';
import { normalizeWorldV2 } from '../src/world/model.js';
import { applyWorldOperations, projectWorldOperationState } from '../src/world/operations.js';
import { assertPersistedWorldV2 } from '../src/world/validation.js';

function setup(ruleset) {
  const map = { id: 'plain', version: '1.0.0', width: 32, height: 32, metersPerUnit: 1, features: [] };
  const options = { mapPackage: map, ruleset };
  const initial = {
    id: 'world', name: 'Demo', schemaVersion: 4, activeSceneId: 'scene',
    ruleset: { id: ruleset.id, version: ruleset.version },
    actors: [createDefaultActor({ id: 'hero', name: 'Hero', type: 'pc', ruleset })],
    scenes: [{ id: 'scene', name: 'Scene', mapPackage: { id: map.id, version: map.version },
      tokens: [{ id: 'pc', actorId: 'hero', placement: 'map', actorLink: true, x: 4, y: 4 }] }],
  };
  let state;
  function load(raw) {
    const worldV2 = normalizeWorldV2(raw, options);
    assertPersistedWorldV2(worldV2);
    state = projectWorldOperationState({ preferences: { worldV2 } });
  }
  load(initial);
  const world = () => state.preferences.worldV2;
  const actor = () => world().actors[0];
  const apply = (type, payload) => {
    state = applyWorldOperations(state, [{ type, payload: { sceneId: 'scene', actorId: 'hero', ...payload } }],
      { ruleset, mapForScene: () => map, source: { role: 'gm', userId: 'gm' } }).state;
    assert.deepEqual(state.preferences.entitySystem.actors[0], actor());
  };
  return {
    actor,
    item: id => actor().system.inventory.find(item => item.id === id),
    update: item => apply('actor.runtime.perform', { operation: { type: 'item.upsert', item } }),
    use: itemId => apply('actor.runtime.perform', { tokenId: 'pc', operation: { type: 'item.consume', itemId } }),
    remove: itemId => apply('actor.runtime.perform', { operation: { type: 'item.delete', itemId } }),
    toggle: (itemId, active) => apply('actor.itemLight', { itemId, active }),
    reload: () => load(JSON.parse(JSON.stringify(world()))),
    lights: () => sceneVisionContext(map, world().scenes[0], null, { world: world() }).lights,
  };
}

const torch = { id: 'torch', name: 'Torch', category: 'consumable', quantity: 2,
  lighting: { brightCells: 2, dimCells: 4, lit: false, color: '#aa4400' } };

for (const ruleset of [infiniteHorrorRuleset, pf1eRuleset]) {
  test(ruleset.id + ' | unlimited items persist at zero charges and return to normal when unchecked', () => {
    const game = setup(ruleset);
    for (const charges of [null, { max: 2, current: 0 }]) {
      const item = { id: 'cup', name: '圣杯', quantity: 1, category: 'consumable', usable: true, charges };
      game.update({ ...item, unlimited: true });
      game.reload();
      assert.equal(game.item('cup').unlimited, true);
      game.use('cup');
      assert.equal(game.item('cup').quantity, 1);
      if (charges) assert.equal(game.item('cup').charges.current, 0);
      game.update({ ...item, unlimited: false });
      assert.ok(!game.item('cup').unlimited);
    }
  });
  test(ruleset.id + ' | lit inventory items survive reload and deleting one leaves only the other', () => {
    const game = setup(ruleset);
    for (const id of ['torch', 'spare']) {
      game.update({ ...torch, id });
      game.toggle(id, true);
    }
    game.reload();
    assert.equal(game.item('torch').lighting.lit, true);
    assert.equal(game.lights().length, 2);
    game.toggle('torch', false);
    game.reload();
    assert.equal(game.item('torch').lighting.lit, false);
    assert.deepEqual(game.lights().map(light => light.sourceItemId), ['spare']);
    game.toggle('torch', true);
    game.remove('torch');
    game.reload();
    assert.equal(game.item('torch'), undefined);
    assert.deepEqual(game.actor().effects.map(effect => effect.lightSource.sourceItemId), ['spare']);
    assert.deepEqual(game.lights().map(light => light.sourceItemId), ['spare']);
  });

  for (const charged of [false, true]) {
    test(ruleset.id + ' | consuming the final ' + (charged ? 'charge' : 'item') + ' extinguishes its light', () => {
      const game = setup(ruleset);
      game.update(charged ? { ...torch, quantity: 1, charges: { current: 2, max: 2 } } : torch);
      game.toggle('torch', true);
      game.use('torch');
      assert.equal(game.lights().length, 1);
      game.use('torch');
      game.reload();
      assert.equal(game.item('torch').lighting.lit, false);
      assert.equal(game.actor().effects.length, 0);
      assert.equal(game.lights().length, 0);
      assert.throws(() => game.toggle('torch', true), { code: 'item_depleted' });
      const html = renderModernInventoryTab({ actor: game.actor(), rulesetId: ruleset.id, editable: true });
      assert.match(html, /data-sheet-item-ignite="torch"[^>]*disabled/);
      game.update(torch);
      assert.equal(game.lights().length, 0);
      game.toggle('torch', true);
      assert.equal(game.lights().length, 1);
    });
  }

  test(ruleset.id + ' | editing a burning item updates the emitted radius and removing lighting detaches its effect', () => {
    const game = setup(ruleset);
    game.update(torch);
    game.toggle('torch', true);
    game.update({ ...game.item('torch'), lighting: { ...game.item('torch').lighting, dimCells: 6 } });
    assert.equal(game.lights()[0].dimRadiusMeters, 9);
    game.update({ ...torch, lighting: null });
    assert.equal(game.actor().effects.length, 0);
    assert.equal(game.lights().length, 0);
  });

  test(ruleset.id + ' | loading stale equipment emitters cleans only orphaned or depleted item lights', () => {
    const game = setup(ruleset);
    for (const id of ['torch', 'empty', 'removed']) {
      game.update({ ...torch, id });
      game.toggle(id, true);
    }
    game.item('empty').quantity = 0;
    game.actor().system.inventory.pop();
    game.actor().effects.push({ id: 'legacy', name: 'Torch', lightSource: { sourceItemId: 'old', dimCells: 2 } });
    game.reload();
    assert.deepEqual(game.lights().map(light => light.sourceItemId), ['torch', 'old']);
    assert.equal(game.item('empty').lighting.lit, false);
  });
}

test('custom light and truesight share a definition while expiry, disable and removal stay instance-local', () => {
  const token = { id: 'pc', actorId: 'hero', actorLink: true, x: 4, y: 4, placement: 'map' };
  const map = { id: 'plain', features: [], metersPerUnit: 1 };
  const scene = { id: 's', tokens: [token] };
  let world = { actors: [{ id: 'hero', type: 'pc', effects: [] }], tokens: [token], statusDefinitions: [] };
  function edit(type, fields = {}) {
    world = reduceStatusOperation(world, { type: 'status.' + type, scope: 'actor', targetId: 'hero', definitionId: 'sense', ...fields }).state;
  }
  function check(active) {
    const lights = sceneVisionContext(map, scene, null, { world }).lights;
    const observers = collectEffectiveObservers({ actorId: 'hero', sceneTokens: [token],
      actorsById: new Map([['hero', world.actors[0]]]), statusDefinitions: world.statusDefinitions });
    const detection = isTargetVisibleToObservers({ observers, target: { x: 10, y: 4, invisible: true }, ambientMode: 'dark', lights });
    assert.equal(lights.length, active ? 1 : 0);
    assert.equal(detection.visible, active);
    assert.equal(detection.sense, active ? 'truesight' : null);
  }
  edit('definition.upsert', { definition: { id: 'sense', scopes: ['actor'], name: 'Torch', category: 'buff',
    defaultDuration: { unit: 'turns', value: 1 }, lightSource: torch.lighting, visionEffect: { truesightCells: 4 } } });
  edit('apply');
  assert.equal(world.actors[0].effects[0].lightSource, undefined);
  check(true);
  edit('setStacks', { enabled: false });
  check(false);
  edit('setStacks', { enabled: true });
  check(true);
  world = advanceStatusDurations(world, { round: 1, turn: 1 }).state;
  check(false);
  edit('apply');
  check(true);
  edit('remove');
  check(false);
  assert.equal(world.statusDefinitions.length, 1);
});
