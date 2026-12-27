import assert from 'node:assert/strict';
import test from 'node:test';
import { createCombat } from '../src/combat/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';

function encounter(sceneId) {
  const ops = cardCharacters(sceneId);
  const hero = ops[0].payload.actor, dummy = ops[1].payload.actor;
  hero.system.actions = ['pf1e-longsword', 'pf1e-longbow'].map(id =>
    structuredClone(ruleset.actions.presets.find(row => row.id === id)));
  dummy.system.health.max = dummy.system.runtime.health.current = 250;
  ops[4].payload.patch.visibility.mode = 'public';
  // A second controlled token for the same actor is not in initiative.
  const reserve = { ...ops[2].payload.token, id: 'reserve', y: 4 };
  const combat = createCombat(['hero', 'dummy'].map(actorId => ({ actorId, tokenId: 'tok-' + actorId })));
  Object.assign(combat, { state: 'active', turnIndex: 0, round: 2 });
  return [...ops, { type: 'token.create', payload: { sceneId, token: reserve } },
    { type: 'combat.replace', payload: { combatSystem: { schemaVersion: 2, combat } } }];
}

const usage = snap => snap.state.preferences.combatSystem.combat.combatants.find(c => c.tokenId === 'tok-hero').actionUsage;
const report = (snap, id) => snap.state.preferences.chatSystem.messages.find(m => m.data?.resolutionId === id).data;
const hp = snap => resolveTokenActor(snap.state.preferences.worldV2, 'tok-dummy', { ruleset }).actor.system.runtime.health.current;

test('a player may spend and refund a verified off-turn PF1e melee opportunity without borrowing a standard action', async () => {
  await withCardWorlds(async ({ a, activate }) => {
    const { gm } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    await gm.apply(...encounter(sceneId));
    const hero = await gm.invite('hero');
    await hero.vision('tok-hero');
    const common = { sceneId, casterTokenId: 'tok-hero', actionId: 'pf1e-longsword',
      weaponRef: 'action:pf1e-longsword', targetIds: ['tok-dummy'] };
    const cast = extra => hero.submit('action.cast', { ...common, ...extra });
    const opportunity = extra => cast({ situationalModifiers: { opportunity: true }, ...extra });
    const undo = resolutionId => gm.submit('action.undo', { sceneId, resolutionId, refundResources: true });
    const normal = await cast();
    assert.equal(normal.type, 'action.cast.ack', normal.message);
    assert.equal(normal.status, 'applied');
    await gm.apply({ type: 'combat.advance', payload: {} });
    const before = await gm.snapshot();
    assert.equal(before.state.preferences.combatSystem.combat.turnIndex, 1);
    assert.equal(usage(before).standard, 1);
    assert.equal((await cast()).code, 'combat_turn_locked');
    assert.equal((await cast({ forceTurnAction: true })).code, 'combat_turn_locked');
    assert.equal((await opportunity({ weaponRef: undefined, forceTurnAction: true })).code, 'combat_turn_locked');
    assert.equal((await opportunity({ casterTokenId: 'reserve', forceTurnAction: true })).code, 'combat_turn_locked');
    for (const invalid of [
      { weaponRef: 'action:pf1e-dagger', actionId: 'pf1e-dagger' },
      { weaponRef: 'action:pf1e-longbow' },
      { weaponRef: 'action:pf1e-longbow', actionId: 'pf1e-longbow' },
      { action: ruleset.actions.presets.find(row => row.id === common.actionId) },
      { casterTokenId: 'tok-dummy', targetIds: ['tok-hero'] },
      { situationalModifiers: { opportunity: 'yes' } },
      { situationalModifiers: { movingOpportunity: true, movementSquare: 1 } },
    ]) {
      const denied = await opportunity({ ...invalid, forceTurnAction: true });
      assert.equal(denied.type, 'action.cast.denied', JSON.stringify(invalid));
    }
    const denied = await gm.snapshot();
    assert.deepEqual(usage(denied), usage(before));
    assert.equal(hp(denied), hp(before));
    const attempts = await Promise.all([opportunity(), opportunity()]);
    const first = attempts.find(frame => frame.type === 'action.cast.ack');
    assert.ok(first, JSON.stringify(attempts));
    assert.equal(attempts.find(frame => frame !== first).code, 'action_budget_insufficient');
    assert.equal(first.status, 'applied');
    const paid = await gm.snapshot();
    assert.deepEqual(usage(paid), { ...usage(before), opportunity: 1 });
    assert.equal(usage(await hero.snapshot()).opportunity, 1);
    const receipt = report(paid, first.resolutionId).turnAction;
    assert.equal(receipt.kind, 'opportunity');
    assert.deepEqual(receipt.slots, ['opportunity']);
    assert.equal(receipt.forced, false);
    assert.equal((await opportunity()).code, 'action_budget_insufficient');
    const forced = await opportunity({ forceTurnAction: true });
    assert.equal(forced.type, 'action.cast.ack', forced.message);
    const over = await gm.snapshot();
    const extra = report(over, forced.resolutionId).turnAction;
    assert.ok(extra.forced && extra.warning.includes('借机攻击'));
    assert.deepEqual(usage(over), { ...usage(before), opportunity: 2 });
    assert.equal((await undo(forced.resolutionId)).type, 'action.undo.ack');
    assert.deepEqual(usage(await gm.snapshot()), usage(paid));
    assert.equal((await opportunity()).code, 'action_budget_insufficient');
    assert.equal((await undo(first.resolutionId)).type, 'action.undo.ack');
    const restored = await gm.snapshot();
    assert.deepEqual(usage(restored), usage(before));
    assert.equal(hp(restored), hp(before));
    assert.equal((await undo(first.resolutionId)).type, 'action.undo.denied');
    assert.equal((await opportunity()).type, 'action.cast.ack');
  });
});
