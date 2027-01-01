import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createCombat } from '../src/combat/model.js';
import { inspectTurnAction } from '../src/combat/action-budget.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';

const casterTokenId = 'tok-hero', targetTokenId = 'tok-dummy';
const bow = { actionId: 'pf1e-longbow', weaponRef: 'item:bow' };
const battle = combat => ({ type: 'combat.replace', payload: { combatSystem: { schemaVersion: 2, combat } } });

function setup(sceneId, spell) {
  const ops = cardCharacters(sceneId);
  if (spell) {
    ops[0].payload.actor = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'hero' });
  } else {
    const hero = ops[0].payload.actor;
    hero.system.combat.bab = 6;
    hero.system.actions = [{
      ...structuredClone(ruleset.actions.presets.find(a => a.id === bow.actionId)),
      ammo: { itemId: 'arrows', perShot: 1 },
    }];
    hero.system.inventory = [
      { id: 'bow', name: '长弓', category: 'weapon', quantity: 1, equipped: true, actionId: bow.actionId,
        weapon: { ammoItemId: 'arrows', ammoPerShot: 1 } },
      { id: 'arrows', name: '长箭', category: 'ammo', quantity: 12 },
    ];
  }
  const enemy = ops[1].payload.actor;
  enemy.system.health.max = enemy.system.runtime.health.current = 250;
  ops[4].payload.patch.visibility.mode = 'public';
  const combat = createCombat([{ actorId: 'hero', tokenId: casterTokenId }]);
  return [...ops, battle({ ...combat, state: 'active', round: 2, turnIndex: 0 })];
}

async function operate(client, type, payload) {
  for (let attempt = 0; ; attempt++) {
    const { revision: baseRevision } = await client.snapshot();
    const result = await client.submit('world.operation', { baseRevision, operations: [{ type, payload }] });
    if (result.code !== 'revision_conflict' || attempt === 2) return result;
  }
}

function accepted(frame, type = 'world.operation') {
  assert.equal(frame.type, type + '.ack', frame.code + ' ' + frame.message);
  return type === 'world.operation' ? frame.results[0] : frame;
}

const reports = (prefs, id) => (prefs.chatSystem?.messages || [])
  .filter(row => row.data?.resolutionId && (!id || row.data.resolutionId === id));
const prefs = async client => (await client.snapshot()).state.preferences;

test('a GM can close a paid review whose token was removed, with a second explicit confirmation', async () => {
  await withCardWorlds(async ({ a, activate }) => {
    const { gm } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    await gm.apply(...setup(sceneId, false),
      { type: 'world.settings.patch', payload: { patch: { combatResolutionMode: 'gm-review' } } });
    const player = await gm.invite('hero');
    await player.vision(casterTokenId);
    const shot = accepted(await player.submit('action.cast', { ...bow, sceneId, casterTokenId, targetIds: [targetTokenId] }), 'action.cast');
    assert.equal(shot.status, 'pending');
    const { resolutionId } = shot;
    await gm.apply({ type: 'token.delete', payload: { sceneId, tokenId: casterTokenId } });
    const close = (sender, allowUnrefunded) =>
      sender.submit('action.resolve', { sceneId, resolutionId, decision: 'dismiss', allowUnrefunded });
    assert.equal((await close(player, true)).type, 'action.resolve.denied');
    for (const value of [undefined, 'true']) {
      assert.equal((await close(gm, value)).code, 'resolution_refund_conflict');
      assert.equal(reports(await prefs(gm), resolutionId)[0].data.status, 'pending');
    }
    accepted(await close(gm, true), 'action.resolve');
    const { data } = reports(await prefs(gm), resolutionId)[0];
    assert.equal(data.status, 'dismissed');
    assert.equal(data.refundIncomplete, true);
    assert.match(data.refundNote, /手动核对/);
    assert.equal((await close(gm, true)).type, 'action.resolve.denied');
  });
});

test('Spring Attack includes the move and the first validated melee strike on the selected foe only', async () => {
  await withCardWorlds(async ({ a, activate }) => {
    const { gm } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    const ops = setup(sceneId, false);
    const actor = ops[0].payload.actor;
    actor.system.features = [{ id: 'chm-feat-跳跃攻击', name: '跳跃攻击', category: 'feat' }];
    actor.system.actions.push(structuredClone(ruleset.actions.presets.find(row => row.id === 'pf1e-longsword')));
    actor.system = ruleset.actor.normalizeSystem(actor.system);
    ops[3].payload.token.x = 7;
    await gm.apply(...ops);
    const player = await gm.invite('hero');
    await player.vision(casterTokenId);
    const cast = extra => player.submit('action.cast', { sceneId, casterTokenId, targetIds: [targetTokenId],
      actionId: 'pf1e-longsword', weaponRef: 'action:pf1e-longsword', ...extra });
    const plan = accepted(await operate(player, 'scene.ability', {
      sceneId, casterTokenId, action: 'resolve', resolutionId: randomUUID(), actionId: 'pf1e-power-spring',
      powerValues: { before: 10, after: 10 }, targetIds: [targetTokenId],
    }));
    assert.equal(plan.status, 'applied');
    const step = (x, end) => operate(player, 'token.movePath', {
      sceneId, tokenId: casterTokenId, tokenIds: [casterTokenId],
      expectedOrigins: { [casterTokenId]: { x, y: 3 } }, waypoints: [{ x: end, y: 3 }],
    });
    accepted(await step(3, 6));
    const preview = async () => inspectTurnAction((await player.snapshot()).state, casterTokenId, 'standard',
      { ruleset, meleeTargetId: targetTokenId });
    assert.equal((await preview()).kind, 'includedAttack', 'projected player HUD must see the same follow-up');
    assert.equal((await cast(bow)).code, 'action_budget_insufficient');
    assert.equal((await cast({ weaponRef: undefined })).code, 'action_budget_insufficient');
    const first = accepted(await cast(), 'action.cast');
    const usage = () => prefs(gm).then(p => p.combatSystem.combat.combatants[0].actionUsage);
    const receipt = reports(await prefs(gm), first.resolutionId)[0].data.turnAction;
    assert.equal(receipt.kind, 'includedAttack');
    assert.equal(receipt.parentCast, plan.resolutionId);
    const parent = { sceneId, resolutionId: plan.resolutionId };
    assert.equal((await gm.submit('action.undo', parent)).code, 'spell_has_followups');
    assert.equal((await operate(gm, 'scene.ability', { ...parent, action: 'undo' })).code, 'spell_has_followups');
    assert.equal(receipt.forced, false);
    assert.equal((await usage()).includedAttack, 1);
    assert.match((await preview()).warning, /标准/);
    assert.equal((await cast()).code, 'action_budget_insufficient');
    accepted(await gm.submit('action.undo', { sceneId, resolutionId: first.resolutionId, refundResources: true }), 'action.undo');
    assert.equal((await usage()).includedAttack || 0, 0);
    accepted(await cast(), 'action.cast');
    accepted(await step(6, 3));
    assert.equal((await usage()).move, 1);
    assert.equal((await usage()).standard, 1);
  });
});

for (const route of ['action.cast', 'scene.weapon', 'scene.spell.cast']) {
  test(route + ' enforces the combat budget on the server and refunds forced actions once', async () => {
    await withCardWorlds(async ({ a, activate }) => {
      const { gm } = await activate(a);
      const sceneId = (await gm.world()).activeSceneId;
      const single = route === 'action.cast', spell = route === 'scene.spell.cast', full = route === 'scene.weapon';
      const transport = single ? route : 'world.operation';
      await gm.apply(...setup(sceneId, spell));
      const player = await gm.invite('hero');
      await player.vision(casterTokenId);

      function cast(repeat = false, forceTurnAction) {
        const args = { sceneId, casterTokenId, forceTurnAction };
        if (single) return player.submit(route, { ...args, ...bow, targetIds: [targetTokenId] });
        return operate(player, route, {
          ...args, resolutionId: randomUUID(),
          ...(full ? { ...bow, targetTokenId, action: 'resolve', fullAttack: true } :
            { spellId: repeat ? 'pf1e-mage-armor' : 'pf1e-shield', targetIds: repeat ? [casterTokenId] : [] }),
        });
      }
      function undo(resolutionId) {
        const args = { sceneId, resolutionId };
        if (single) return gm.submit('action.undo', { ...args, refundResources: true });
        return full ? operate(gm, 'scene.weapon', { ...args, action: 'undo' }) : operate(gm, 'scene.spell.undo', args);
      }
      async function checkBalances(spends, uses = spends) {
        const snapshots = await Promise.all([prefs(gm), prefs(player)]);
        for (const snapshot of snapshots) {
          const sys = snapshot.worldV2.actors.find(actor => actor.id === 'hero').system;
          if (spell) {
            const wizard = sys.spellcasting.sources.find(source => source.id === 'wizard');
            assert.equal(wizard.spellSlots[1].current, 4 - spends);
          } else assert.equal(sys.inventory.find(item => item.id === 'arrows').quantity, 12 - spends * (full ? 2 : 1));
          const combat = snapshot.combatSystem?.combat;
          const usage = combat?.combatants.find(row => row.tokenId === casterTokenId).actionUsage;
          assert.equal(usage?.standard || 0, uses);
          assert.equal(usage?.move || 0, full ? uses : 0);
          if (uses) assert.equal(usage.round, combat.round);
        }
        return snapshots;
      }

      await checkBalances(0);
      const first = accepted(await cast(), transport);
      assert.equal(first.status, 'applied');
      const [before] = await checkBalances(1);
      const cost = reports(before, first.resolutionId)[0].data.turnAction;
      assert.deepEqual(cost.slots, full ? ['standard', 'move'] : ['standard']);
      assert.equal(cost.forced, false);
      const denied = await cast(true);
      assert.equal(denied.type, transport + '.denied');
      assert.equal(denied.code, 'action_budget_insufficient');
      assert.match(denied.message, /标准/);
      assert.equal((await cast(true, 'true')).type, transport + '.denied', 'only literal true can force a turn action');
      const [unchanged] = await checkBalances(1);
      assert.deepEqual(reports(unchanged), reports(before), 'a rejected cast cannot create a combat record');
      assert.deepEqual(unchanged.worldV2.actors, before.worldV2.actors);
      assert.deepEqual(unchanged.worldV2.scenes[0].tokens, before.worldV2.scenes[0].tokens);

      const forced = accepted(await cast(true, true), transport);
      assert.equal(forced.status, 'applied');
      const [host, guest] = await checkBalances(2);
      for (const snapshot of [host, guest]) {
        const messages = reports(snapshot, forced.resolutionId);
        assert.equal(messages.length, 1, route + ' must report a forced action exactly once');
        const [row] = messages;
        assert.match(row.text, /强制执行/);
        assert.equal(row.data.turnAction.forced, true);
        assert.equal(row.data.turnAction.warning, denied.message);
        if (snapshot === guest && !spell) {
          // The enemy is visible on the map but has private defense and HP.
          assert.equal(row.data.kind, 'turn-receipt');
          assert.doesNotMatch(JSON.stringify(row), /木人|tok-dummy|targetValue|beforeHealth|afterHealth|undoSnapshot|resourceConsumed/);
        } else assert.equal(row.data.kind, 'action-resolution');
      }

      accepted(await undo(forced.resolutionId), single ? 'action.undo' : 'world.operation');
      await checkBalances(1);
      assert.equal((await undo(forced.resolutionId)).type, single ? 'action.undo.denied' : 'world.operation.denied');
      assert.equal((await cast(true)).code, 'action_budget_insufficient', 'the first action is still spent');
      await checkBalances(1);
      // Explicit room review applies even if the actor confirms an overrun.
      // Reserve both costs, but do not change the target until the GM accepts.
      // Fog can advance the World revision between the fixture's read and
      // write. Use this test's bounded submit for the absolute GM setting.
      const mode = async combatResolutionMode => {
        accepted(await operate(gm, 'world.settings.patch', { patch: { combatResolutionMode } }));
        assert.equal((await gm.world()).settings.combatResolutionMode, combatResolutionMode);
      };
      await mode('gm-review');
      const review = (resolutionId, decision) => gm.submit('action.resolve', { sceneId, resolutionId, decision });
      for (const decision of ['dismiss', 'apply']) {
        const prior = await prefs(gm);
        const approval = accepted(await cast(true, true), transport);
        assert.equal(approval.status, 'pending');
        const waiting = await checkBalances(2);
        for (const view of waiting) {
          const pending = reports(view, approval.resolutionId)[0].data;
          assert.equal(pending.status, 'pending');
          assert.equal(pending.turnAction.forced, true);
        }
        assert.deepEqual(waiting[0].worldV2.scenes[0].tokens, prior.worldV2.scenes[0].tokens);
        const result = accepted(await review(approval.resolutionId, decision), 'action.resolve');
        const expected = decision === 'dismiss' ? 'dismissed' : 'applied';
        assert.equal(reports(await prefs(gm), approval.resolutionId)[0].data.status, expected, result.message);
        if (decision === 'apply') accepted(await undo(approval.resolutionId), single ? 'action.undo' : 'world.operation');
        await checkBalances(1);
      }
      if (full) {
        const gmAttack = accepted(await operate(gm, route, { ...bow, sceneId, casterTokenId, targetTokenId,
          resolutionId: randomUUID(), action: 'resolve', fullAttack: true, forceTurnAction: true }));
        assert.equal(gmAttack.status, 'pending');
        accepted(await review(gmAttack.resolutionId, 'dismiss'), 'action.resolve');
        await checkBalances(1);
      }
      await mode('auto');
      if (!single) {
        accepted(await undo(first.resolutionId));
        await checkBalances(0);
        return;
      }

      // One combatant means one real advance starts the next round.
      accepted(await operate(gm, 'combat.advance', { sceneId }));
      const next = accepted(await cast(), route);
      const [advanced] = await checkBalances(2, 1);
      assert.equal(advanced.combatSystem.combat.round, 3);
      assert.equal(reports(advanced, next.resolutionId)[0].data.turnAction.forced, false);
      const end = battle(null);
      accepted(await operate(gm, end.type, end.payload));
      for (const spends of [3, 4]) {
        const outside = accepted(await cast(), route);
        const [snapshot] = await checkBalances(spends, 0);
        assert.equal(reports(snapshot, outside.resolutionId)[0].data.turnAction, undefined);
      }
    });
  });
}
