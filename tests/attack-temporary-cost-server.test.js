import test from 'node:test';
import assert from 'node:assert/strict';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { listAttackResources } from '../src/actions/attack-temporary-cost.js';

const casterTokenId = 'tok-hero', targetIds = ['tok-dummy'];
const arrow = { actionId: 'pf1e-longbow', weaponRef: 'item:bow' };
const sword = { actionId: 'pf1e-longsword', weaponRef: 'action:pf1e-longsword' };

function operations(sceneId) {
  const ops = cardCharacters(sceneId);
  const hero = ops[0].payload.actor;
  hero.system.actions = [arrow, sword].map(({ actionId }) =>
    structuredClone(ruleset.actions.presets.find(entry => entry.id === actionId)));
  hero.system.actions[0].ammo = { itemId: 'arrows', perShot: 2 };
  hero.system.inventory = [
    { id: 'bow', name: '长弓', category: 'weapon', quantity: 1, equipped: true, actionId: arrow.actionId,
      weapon: { ammoItemId: 'arrows', ammoPerShot: 2 } },
    { id: 'arrows', name: '长箭', category: 'ammo', quantity: 8 },
  ];
  hero.system.runtime.customResources[0].name = '秘传真气';
  const dummy = ops[1].payload.actor;
  dummy.system.health.max = dummy.system.runtime.health.current = 200;
  ops[4].payload.patch.visibility.mode = 'public';
  ops[5].payload.patch.combatResolutionMode = 'gm-review';
  return ops;
}

const actor = async sender => (await sender.world()).actors.find(a => a.id === 'hero');
const logs = async sender => (await sender.snapshot()).state.preferences.chatSystem?.messages || [];
const resolution = async (gm, id) => (await logs(gm)).find(row => row.data?.resolutionId === id)?.data;

async function balances(sender, arrows, energy) {
  const { system } = await actor(sender);
  assert.equal(system.inventory.find(row => row.id === 'arrows').quantity, arrows);
  assert.equal(system.runtime.customResources.find(row => row.id === 'res-training').current, energy);
}

test('server validates optional costs, reserves once for review, refunds on dismissal or undo across a restart', async () => {
  await withCardWorlds(async ({ a, activate }) => {
    const { gm } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    await gm.apply(...operations(sceneId));
    const player = await gm.invite('hero');
    await player.vision(casterTokenId);
    const scene = (await player.world()).scenes.find(s => s.id === sceneId);
    const token = scene.tokens.find(t => t.id === casterTokenId);
    const [row] = listAttackResources(await actor(player), { ruleset, token });
    const [stale] = listAttackResources(await actor(player), { ruleset, token: { ...token, actorLink: false } });
    const resourceCost = { resourceId: row.id, amount: 3, scope: row.scope };
    const mods = { label: '引气', checkBonus: 1, damageBonus: 3, resourceCost };
    const cast = (sender, extra = {}) => sender.submit('action.cast', {
      sceneId, casterTokenId, targetIds, ...arrow, situationalModifiers: mods, ...extra,
    });
    const judge = (sender, resolutionId, decision) => sender.submit('action.resolve', { sceneId, resolutionId, decision });
    const undo = (sender, resolutionId, refundResources = true) =>
      sender.submit('action.undo', { sceneId, resolutionId, refundResources });
    const begin = async (sender, extra) => {
      const ack = await cast(sender, extra);
      assert.equal(ack.type, 'action.cast.ack', JSON.stringify(ack).slice(0, 200));
      assert.equal(ack.status, 'pending');
      if (sender === player) assert.doesNotMatch(JSON.stringify(ack), /秘传真气|resourceConsumed|resourceCost|undoSnapshot/);
      return ack.resolutionId;
    };
    for (const extra of [{ consumeResource: false }, { forceConsume: true }, { forceInfiniteAmmo: true }]) {
      assert.equal((await cast(player, extra)).code, 'action_cost_override_forbidden');
    }
    for (const bad of [{ amount: 0 }, { amount: '3' }, { scope: 'replaced' }, { scope: stale.scope },
      { resourceId: 'hp' }, { deducted: 0 }]) {
      assert.equal((await cast(player, { situationalModifiers: { ...mods, resourceCost: { ...resourceCost, ...bad } } })).code,
        'invalid_attack_resource');
    }
    assert.equal((await cast(player, { weaponRef: undefined })).code, 'invalid_attack_resource');
    assert.equal((await cast(player, { targetIds: [casterTokenId] })).code, 'invalid_weapon_target');
    const excessive = { ...mods, resourceCost: { ...resourceCost, amount: 7 } };
    assert.equal((await cast(player, { situationalModifiers: excessive })).code, 'insufficient_resource');
    await balances(gm, 8, 6);
    assert.equal((await logs(gm)).filter(row => row.data?.kind === 'action-resolution').length, 0);

    const pending = await begin(player);
    await balances(player, 6, 3);
    const data = await resolution(gm, pending);
    assert.deepEqual(data.situationalModifiers.resourceCost, { resourceId: row.id, label: '秘传真气', amount: 3 });
    assert.equal(data.situationalModifiers.damageBonus, 3);
    assert.equal(data.resourceConsumed.type, 'ammo');
    assert.equal(data.resourceConsumed.temporaryCost.deducted, 3);
    assert.equal((await judge(gm, pending, 'dismiss')).type, 'action.resolve.ack');
    assert.equal((await judge(gm, pending, 'dismiss')).type, 'action.resolve.denied');
    await balances(gm, 8, 6);

    const single = await begin(player, sword);
    await balances(gm, 8, 3);
    assert.equal((await resolution(gm, single)).resourceConsumed.temporary, true);
    assert.equal((await judge(gm, single, 'apply')).type, 'action.resolve.ack');
    await balances(gm, 8, 3);
    assert.equal((await undo(gm, single)).type, 'action.undo.ack');
    assert.equal((await undo(gm, single)).type, 'action.undo.denied');
    await balances(gm, 8, 6);
    assert.doesNotMatch(JSON.stringify(await logs(player)), /秘传真气|resourceConsumed|resourceCost/);

    const free = await begin(gm, { consumeResource: false, situationalModifiers: excessive });
    const waived = await resolution(gm, free);
    assert.equal(waived.situationalModifiers.resourceCost.free, true);
    assert.equal(waived.resourceConsumed, null);
    await balances(gm, 8, 6);
    assert.equal((await judge(gm, free, 'dismiss')).type, 'action.resolve.ack');
    const forced = await begin(gm, { forceConsume: true, situationalModifiers: excessive });
    assert.equal((await resolution(gm, forced)).resourceConsumed.temporaryCost.deducted, 6);
    await balances(gm, 6, 0);
    assert.equal((await judge(gm, forced, 'dismiss')).type, 'action.resolve.ack');
    await balances(gm, 8, 6);

    const approved = await begin(player);
    assert.equal((await judge(gm, approved, 'apply')).type, 'action.resolve.ack');
    await balances(gm, 6, 3);
    assert.equal((await gm.world()).settings?.combatResolutionMode, 'gm-review', 'before restart');
    const { gm: restored } = await activate();
    await balances(restored, 6, 3);
    assert.equal((await restored.world()).settings?.combatResolutionMode, 'gm-review', 'after restart');
    assert.equal((await resolution(restored, approved)).status, 'applied');
    assert.equal((await undo(restored, approved)).type, 'action.undo.ack');
    await balances(restored, 8, 6);
    assert.equal((await restored.world()).settings?.combatResolutionMode, 'gm-review', 'after undo');
    await restored.apply({ type: 'actor.runtime.perform', payload: { actorId: 'hero',
      operation: { type: 'resource.set-max', resourceId: row.id, value: 4 } } });
    const overCap = await begin(restored, { situationalModifiers: { ...mods, resourceCost: { ...resourceCost, amount: 2 } } });
    await balances(restored, 6, 4);
    assert.equal((await judge(restored, overCap, 'dismiss')).type, 'action.resolve.ack');
    await balances(restored, 8, 6);
    const nonrefundable = await begin(restored);
    assert.equal((await judge(restored, nonrefundable, 'apply')).type, 'action.resolve.ack');
    assert.equal((await undo(restored, nonrefundable, false)).type, 'action.undo.ack');
    await balances(restored, 6, 3);
  });
});
