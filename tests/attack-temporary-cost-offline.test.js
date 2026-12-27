import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { listAttackResources } from '../src/actions/attack-temporary-cost.js';
import { revertActionResolutionInState } from '../src/actions/resolution.js';
import { cardCharacters } from './helpers/card-worlds.js';

// Only the map surface is stubbed. Exercise the actual offline cast, world
// transition, combat history and undo instead of an isolated payment call.
test('offline custom attacks retain the bound cost through settlement and undo without invoking multiplayer', async t => {
  const element = () => Object.assign(new EventTarget(), { style: {} });
  const doc = { documentElement: element(), createElement: element, createElementNS: element, getElementById: () => true };
  const win = Object.assign(element(), { document: doc, screen: {}, navigator: { userAgent: 'test', platform: 'Win32' } });
  const container = Object.assign(element(), { ownerDocument: { ...doc, defaultView: win } });
  for (const [key, value] of Object.entries({ window: win, document: doc })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const { createActionAimingSystem } = await import('../src/actions/ui/aiming-controller.js');
  const mapPackage = createMinimalReferencePackage();
  const base = createInitialState(mapPackage);
  const [hero, dummy, caster, target] = cardCharacters('scene').map(({ payload }) => payload.actor || payload.token);
  const action = structuredClone(ruleset.actions.presets.find(a => a.id === 'pf1e-longsword'));
  hero.system.actions = [action];
  dummy.system.health.max = dummy.system.runtime.health.current = 200;
  base.preferences.entitySystem = { schemaVersion: 4, actors: [hero, dummy], tokens: [caster, target],
    statusDefinitions: [...ruleset.statuses.definitions] };
  const world = createWorldV2FromRuntimeState(base, { ruleset, mapPackage, worldId: 'local' });
  let state = projectWorldV2ToRuntimeState(base, world, { ruleset, mapPackage });
  let commits = 0;
  const get = id => state.preferences.worldV2.scenes[0].tokens.find(token => token.id === id);
  const actor = id => state.preferences.worldV2.actors.find(a => a.id === get(id).actorId);
  const api = {
    mapPackage, ruleset, getState: () => state,
    map: { getPane: element, getContainer: () => container, addLayer() {} },
    tokens: { get, resolveActor: id => ({ actor: actor(id) }) },
    commitState: updated => { state = updated; commits++; },
  };
  createActionAimingSystem().register(api);
  const [pool] = listAttackResources(actor(caster.id), { ruleset, token: get(caster.id) });
  const [other] = listAttackResources(actor(caster.id), { ruleset, token: { ...get(caster.id), id: 'other' } });
  const cast = (amount, extra = {}) => api.actions.castImmediate({
    weaponRef: 'action:' + action.id, action, casterTokenId: caster.id, casterActorId: hero.id,
    targetIds: [target.id], situationalModifiers: {
      label: '蓄力', damageBonus: 3, resourceCost: { resourceId: pool.id, scope: pool.scope, amount },
    }, ...extra,
  });
  const balance = () => actor(caster.id).system.runtime.customResources[0].current;
  const last = () => state.preferences.chatSystem.messages.at(-1).data;
  await assert.rejects(cast(8), { code: 'insufficient_resource' });
  await assert.rejects(cast(1, { targetIds: ['gone'] }), { code: 'invalid_weapon_target' });
  await assert.rejects(cast(1, { situationalModifiers: {
    damageBonus: 3, resourceCost: { resourceId: pool.id, scope: other.scope, amount: 1 },
  } }), { code: 'invalid_attack_resource' });
  assert.equal(commits, 0);
  assert.equal(balance(), 6);
  const result = await cast(2);
  assert.equal(result.status, 'applied');
  assert.equal(commits, 1);
  assert.equal(last().resolutionId, result.resolutionId);
  assert.equal(last().resourceConsumed.deducted, 2);
  assert.equal(last().situationalModifiers.resourceCost.amount, 2);
  assert.equal(balance(), 4);
  state = revertActionResolutionInState(state, last(), { ruleset }).state;
  assert.equal(balance(), 6);
  state.preferences.worldV2.settings = { combatResolutionMode: 'gm-review' };
  assert.equal((await cast(3)).status, 'pending');
  assert.equal(last().resourceConsumed.deducted, 3);
  assert.equal(balance(), 3);
});
