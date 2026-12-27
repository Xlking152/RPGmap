import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import test from 'node:test';
import { createCombat } from '../src/combat/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';

// Capture unsolicited commits as well as command responses. A masked snapshot
// alone cannot prove that a live or replayed document diff was safe.
async function connect(origin, health, id, login, resume = {}) {
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/ws');
  await once(ws, 'open');
  const frames = [];
  ws.addEventListener('message', event => frames.push(JSON.parse(event.data)));
  async function exchange(data, matches) {
    const incoming = on(ws, 'message', { signal: AbortSignal.timeout(10000) });
    ws.send(JSON.stringify(data));
    for await (const [event] of incoming) {
      const frame = JSON.parse(event.data);
      if (frame.type === 'error') assert.fail(frame.message);
      if (matches(frame)) return frame;
    }
  }
  const { operationSchema, statusSchema, accessSchema } = health;
  const welcome = await exchange({
    type: 'hello', name: id, requestedRole: 'player', capabilities: { occlusion: 1 },
    operationSchema, statusSchema, accessSchema, visionSourceTokenId: 'tok-' + id, ...login, ...resume,
  }, frame => frame.type === 'welcome');
  assert.equal(welcome.identity.status, 'active');
  const { userId, authToken } = frames.find(frame => frame.type === 'identity.bound') || login;
  assert.ok(userId && authToken);
  return {
    frames, welcome, login: { userId, authToken },
    snapshot: () => exchange({ type: 'world.snapshot.request' }, frame =>
      frame.type === 'world.snapshot' && frame.reason === 'request'),
    submit(type, body, operationId = randomUUID()) {
      return exchange({ type, operationId, ...body }, frame => frame.operationId === operationId &&
        (frame.type === type + '.ack' || frame.type === type + '.denied'));
    },
    async close() {
      if (ws.readyState === WebSocket.CLOSED) return;
      const closed = once(ws, 'close');
      ws.close();
      await closed;
    },
  };
}

const report = (snap, id) => snap.state.preferences.chatSystem?.messages?.find(m => m.data?.resolutionId === id)?.data;
const world = snap => snap.state.preferences.worldV2;
const actor = (snap, id) => world(snap).actors.find(a => a.id === id);
const energy = snap => actor(snap, 'hero').system.runtime.customResources[0].current;
const hp = snap => actor(snap, 'hero').system.runtime.health.current;
const usage = (snap, id) => snap.state.preferences.combatSystem?.combat?.combatants.find(row => row.actorId === id)?.actionUsage;
const wizard = (snap, id) => actor(snap, id).system.spellcasting.sources.find(source => source.id === 'wizard');
const card = (id, trigger, fields) => ({
  id: trigger + '-' + id, sourceKey: JSON.stringify(['feature', 'ward']), trigger,
  resourceCost: { resourceId: 'res-training', amount: 2 }, ...fields,
});
const configure = (sceneId, id, cards) => ({
  type: 'world.settings.patch', payload: { patch: { reactionCards: {
    sceneId, tokenId: 'tok-' + id, actorId: id, actorLink: true, before: [], cards,
  } } },
});
function characters(sceneId) {
  const ops = cardCharacters(sceneId);
  const hero = ops[0].payload.actor;
  hero.system.skills = [{ id: 'spellcraft', name: '法术辨识', ability: 'int', ranks: 4, classSkill: true }];
  hero.system.features = [{ id: 'ward', name: '格挡反制', category: 'feat', enabled: true }];
  hero.system.health.max = hero.system.runtime.health.current = 150;
  for (const id of ['ally', 'spectator']) {
    const other = structuredClone(hero);
    other.id = other.name = id;
    const token = { ...ops[2].payload.token, id: 'tok-' + id, actorId: id, name: id, y: id === 'ally' ? 4 : 5 };
    ops.push({ type: 'actor.upsert', payload: { actor: other } }, { type: 'token.create', payload: { sceneId, token } });
  }
  const caster = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'dummy' });
  caster.partyId = 'hostile';
  caster.disposition = 'hostile';
  caster.system.actions.push(structuredClone(ruleset.actions.presets.find(a => a.id === 'pf1e-longsword')));
  ops[1].payload.actor = caster;
  ops[3].payload.token.actorLink = true;
  ops[4].payload.patch.visibility.mode = 'public';
  return ops;
}

async function requestOp(peer, operation, replayId) {
  for (let attempt = 0; ; attempt++) {
    const { revision: baseRevision } = await peer.snapshot();
    const ack = await peer.submit('world.operation', { operations: [operation], baseRevision }, replayId);
    if (ack.code !== 'revision_conflict' || attempt === 2) return ack;
  }
}
function checked(frame, type = 'world.operation.ack') {
  assert.equal(frame.type, type, frame.code + ' ' + frame.message);
  return frame;
}
const react = (client, sceneId, resolutionId, decision, cardId, tokenId = 'tok-hero', replayId) =>
  requestOp(client, { type: 'scene.reaction', payload: { sceneId, resolutionId, tokenId, decision, cardId } }, replayId);
const undo = (gm, sceneId, resolutionId) => gm.submit('action.undo', { sceneId, resolutionId, refundResources: true });
const review = (gm, sceneId, resolutionId, decision) => gm.submit('action.resolve', { sceneId, resolutionId, decision });
async function attack(gm, sceneId) {
  const frame = checked(await gm.submit('action.cast', {
    sceneId, casterTokenId: 'tok-dummy', actionId: 'pf1e-longsword', weaponRef: 'action:pf1e-longsword', targetIds: ['tok-hero'],
  }), 'action.cast.ack');
  assert.equal(frame.status, 'pending');
  return frame.resolutionId;
}
function battle() {
  // The hero already acted in round one. A PF1e character who has never
  // taken a turn would normally be flat-footed.
  const combat = createCombat(['dummy', 'hero', 'ally'].map(actorId => ({ actorId, tokenId: 'tok-' + actorId })));
  Object.assign(combat, { state: 'active', turnIndex: 0, round: 2 });
  return { type: 'combat.replace', payload: { combatSystem: { schemaVersion: 2, combat } } };
}

test('defender can react off turn, reconnect and refund once, while a spectator cannot use the card or replay its ACK', async () => {
  await withCardWorlds(async ({ a, activate, request }) => {
    const { gm, origin } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    await gm.apply(...characters(sceneId), battle());
    const setting = configure(sceneId, 'hero', [card('hero', 'attack', { acBonus: 4 })]);
    const setup = checked(await requestOp(gm, setting));
    const health = await request('/api/health');
    const join = (id, login, resume) => connect(origin, health, id, login, resume);
    const first = await join('hero', { claimCode: await gm.claimCodeFor('hero') });
    const observer = await join('spectator', { claimCode: await gm.claimCodeFor('spectator') });
    const spectator = await observer.snapshot();
    assert.deepEqual(world(spectator).settings.reactionCards, []);
    assert.deepEqual(checked(await requestOp(observer, setting, setup.operationId)).results, []);
    const initial = await first.snapshot();
    await first.close();
    const id = await attack(gm, sceneId);
    const before = await gm.snapshot();
    const check = report(before, id).targets[0].check;
    assert.equal(hp(before), hp(initial));
    const player = await join('hero', first.login, {
      resumeRevision: initial.revision, audienceFingerprint: first.welcome.audienceFingerprint,
    });
    const resumed = await player.snapshot();
    assert.equal(player.welcome.resumeAccepted, true);
    assert.ok(player.frames.some(m => m.type === 'resume.complete'));
    assert.ok(player.frames.some(m => m.type.endsWith('.committed') && JSON.stringify(m).includes('reaction-prompt')));
    assert.equal(report(resumed, id).reactionWindow.entries[0].status, 'waiting');
    assert.equal(usage(resumed, 'dummy'), undefined);
    assert.equal(usage(before, 'dummy').standard, 1);
    assert.equal(report(await observer.snapshot(), id), undefined);
    assert.equal((await react(observer, sceneId, id, 'use', 'attack-hero')).code, 'reaction_forbidden');
    assert.equal((await react(player, sceneId, id, 'use', 'attack-other')).type, 'world.operation.denied');
    const applied = checked(await react(player, sceneId, id, 'use', 'attack-hero'));
    assert.deepEqual(applied.results, [{ action: 'scene.reaction', sceneId, resolutionId: id, status: 'applied' }]);
    const after = await gm.snapshot();
    assert.equal(report(after, id).targets[0].check.targetValue, check.targetValue + 4);
    const ownResult = report(await player.snapshot(), id).reactionWindow.entries[0];
    const realTarget = report(after, id).targets[0];
    assert.equal(ownResult.hits, +realTarget.check.hit);
    assert.equal(ownResult.damage, realTarget.appliedDamage);
    assert.equal(ownResult.defenseBasis, undefined);
    assert.equal(usage(after, 'hero').reaction, 1);
    assert.equal(energy(after), 4);
    assert.equal((await react(player, sceneId, id, 'use', 'attack-hero')).code, 'reaction_stale');
    const repeated = checked(await react(player, sceneId, id, 'use', 'attack-hero', 'tok-hero', applied.operationId));
    assert.equal(repeated.duplicate, true);
    assert.deepEqual(repeated.results, applied.results);
    assert.deepEqual(checked(await react(observer, sceneId, id, 'use', 'attack-hero', 'tok-hero', applied.operationId)).results, []);
    assert.equal(energy(await gm.snapshot()), 4);
    await Promise.all([player.close(), observer.close()]);
    const restarted = await activate(a);
    const restored = await connect(restarted.origin, health, 'hero', first.login);
    assert.equal(report(restored.welcome.world, id).reactionWindow.entries[0].status, 'used');
    assert.equal(energy(restored.welcome.world), 4);
    checked(await undo(restarted.gm, sceneId, id), 'action.undo.ack');
    const refunded = await restored.snapshot();
    assert.equal(energy(refunded), 6);
    assert.equal(hp(refunded), hp(initial));
    assert.equal(usage(refunded, 'hero'), undefined);
    assert.equal(report(refunded, id).status, 'reverted');
    assert.equal((await undo(restarted.gm, sceneId, id)).type, 'action.undo.denied');
    await restored.close();
  });
});

test('dismissing after a paid reaction, passing and GM early resolution close the original entry without double spending', async () => {
  await withCardWorlds(async ({ a, activate }) => {
    const { gm } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    const ops = characters(sceneId);
    ops[5].payload.patch.combatResolutionMode = 'gm-review';
    await gm.apply(...ops);
    await gm.apply(configure(sceneId, 'hero', [card('hero', 'attack', { acBonus: 4 })]));
    const player = await gm.invite('hero');
    await player.vision('tok-hero');
    const pending = await attack(gm, sceneId);
    checked(await react(player, sceneId, pending, 'use', 'attack-hero'));
    const used = await player.snapshot();
    assert.equal(report(used, pending).status, 'pending');
    assert.equal(report(used, pending).reactionWindow.closed, true);
    assert.equal(energy(used), 4);
    checked(await review(gm, sceneId, pending, 'dismiss'), 'action.resolve.ack');
    assert.equal(energy(await player.snapshot()), 6);
    const passed = await attack(gm, sceneId);
    checked(await react(player, sceneId, passed, 'pass'));
    assert.equal(report(await player.snapshot(), passed).reactionWindow.entries[0].status, 'passed');
    checked(await review(gm, sceneId, passed, 'apply'), 'action.resolve.ack');
    const skipped = await attack(gm, sceneId);
    checked(await review(gm, sceneId, skipped, 'apply'), 'action.resolve.ack');
    const final = await player.snapshot();
    assert.equal(report(final, skipped).reactionWindow.entries[0].status, 'skipped');
    assert.equal((await react(player, sceneId, skipped, 'use', 'attack-hero')).code, 'reaction_stale');
    assert.equal(energy(final), 6);
  });
});

test('spell identification is private, a failed roll persists through restart and still permits a blind counter', async () => {
  await withCardWorlds(async ({ a, activate, request }) => {
    const { gm, origin } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    await gm.apply(...characters(sceneId), battle());
    await gm.apply(configure(sceneId, 'hero', [card('hero', 'spell', { identifyDC: 999, counterDC: 0 })]));
    await gm.apply(configure(sceneId, 'ally', [card('ally', 'spell', { identifyDC: 1, counterDC: 0 })]));
    const health = await request('/api/health');
    const join = async id => connect(origin, health, id, { claimCode: await gm.claimCodeFor(id) });
    const hero = await join('hero'), ally = await join('ally'), observer = await join('spectator');
    const before = await gm.snapshot();
    const id = randomUUID();
    const spell = { type: 'scene.spell.cast', payload: {
      sceneId, resolutionId: id, casterTokenId: 'tok-dummy', spellId: 'pf1e-magic-missile', targetIds: ['tok-hero'],
    } };
    const cast = checked(await requestOp(gm, spell));
    assert.equal(cast.results[0].status, 'pending');
    assert.deepEqual(checked(await requestOp(hero, spell, cast.operationId)).results, []);
    const canonical = report(await gm.snapshot(), id);
    assert.match(canonical.action.name, /魔法飞弹/);
    assert.equal(canonical.reactionWindow.entries.length, 2);
    assert.equal(wizard(await gm.snapshot(), 'dummy').spellSlots[1].current, wizard(before, 'dummy').spellSlots[1].current - 1);
    const identify = await react(hero, sceneId, id, 'identify', 'spell-hero');
    assert.deepEqual(checked(identify).results, [{ action: 'scene.reaction', resolutionId: id, sceneId, status: 'pending' }]);
    const failed = await hero.snapshot();
    const heroEntry = report(failed, id).reactionWindow.entries[0];
    assert.equal(heroEntry.identification.success, false);
    assert.equal(heroEntry.identifiedSpell, undefined);
    assert.equal(energy(failed), 6);
    assert.equal(hp(failed), hp(before));
    assert.equal(usage(failed, 'hero'), undefined);
    assert.equal((await react(hero, sceneId, id, 'identify', 'spell-hero')).type, 'world.operation.denied');
    const known = checked(await react(ally, sceneId, id, 'identify', 'spell-ally', 'tok-ally'));
    assert.equal(known.results[0].status, 'pending');
    const spellbook = report(await ally.snapshot(), id).reactionWindow.entries;
    assert.equal(spellbook.length, 1);
    assert.deepEqual(spellbook[0].identifiedSpell, { id:'pf1e-magic-missile', name:canonical.action.name,
      description:ruleset.combat.recognizedSpellText(canonical.action.id, ruleset) });
    assert.match(spellbook[0].identifiedSpell.description, /1d4\+1/);
    assert.equal(spellbook[0].identification.success, true);
    assert.equal(report(await hero.snapshot(), id).reactionWindow.entries.length, 1);
    assert.equal(report(await observer.snapshot(), id), undefined);
    const checkPrivate = peer => {
      for (const frame of peer.frames) {
        const raw = JSON.stringify(frame);
        assert.equal(/pf1e-magic-missile|魔法飞弹（1环）|必中力场飞弹|identifiedSpell|spell-ally|pendingCastStatuses/.test(raw),
          false, 'unexpected spell data in ' + frame.type);
      }
    };
    checkPrivate(hero);
    checkPrivate(observer);
    await Promise.all([hero.close(), ally.close(), observer.close()]);

    const restarted = await activate(a);
    const restored = await connect(restarted.origin, health, 'hero', hero.login);
    const other = await connect(restarted.origin, health, 'ally', ally.login);
    assert.deepEqual(report(restored.welcome.world, id).reactionWindow.entries[0], heroEntry);
    assert.deepEqual(report(other.welcome.world, id).reactionWindow.entries, spellbook);
    const counter = checked(await react(restored, sceneId, id, 'use', 'spell-hero'));
    assert.equal(counter.results[0].status, 'applied');
    const after = await restarted.gm.snapshot();
    const final = report(after, id);
    assert.equal(final.reactionWindow.countered, true);
    assert.equal(final.reactionWindow.closed, true);
    assert.deepEqual(final.targets, []);
    assert.equal(hp(after), hp(before));
    assert.equal(usage(after, 'hero').reaction, 1);
    assert.equal(energy(after), 4);
    assert.equal(actor(after, 'ally').system.runtime.customResources[0].current, 6);
    assert.equal((await react(other, sceneId, id, 'use', 'spell-ally', 'tok-ally')).code, 'reaction_stale');
    const ended = report(await restored.snapshot(), id).reactionWindow;
    assert.equal(ended.entries.length, 1);
    assert.equal(ended.entries[0].counterCheck.success, true);
    assert.equal(ended.entries[0].identifiedSpell, undefined);
    checked(await undo(restarted.gm, sceneId, id), 'action.undo.ack');
    const undone = await restarted.gm.snapshot();
    assert.equal(energy(undone), 6);
    assert.equal(usage(undone, 'dummy'), undefined);
    assert.equal(usage(undone, 'hero'), undefined);
    assert.deepEqual(actor(undone, 'dummy').system.runtime.spellSlots, actor(before, 'dummy').system.runtime.spellSlots);
    assert.deepEqual(wizard(undone, 'dummy').preparedSlots, wizard(before, 'dummy').preparedSlots);
    const playerState = await restored.snapshot();
    assert.equal(report(playerState, id).status, 'reverted');
    assert.doesNotMatch(JSON.stringify(playerState.state.preferences.chatSystem), /魔法飞弹|1 环法术位/);
    checkPrivate(restored);
    await Promise.all([restored.close(), other.close()]);
  });
});

test('revoking control removes an open prompt immediately, a single prepared shield pays and refunds its original slot', async () => {
  await withCardWorlds(async ({ a, activate, request }) => {
    const { gm, origin } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    const ops = characters(sceneId);
    const defender = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'hero' });
    defender.partyId = 'party-default';
    ops[0].payload.actor = defender;
    await gm.apply(...ops);
    await gm.apply(configure(sceneId, 'hero', [{
      id: 'ward-shield', trigger: 'attack', acBonus: 4,
      sourceKey: JSON.stringify(['spell', 'pf1e-shield', 'wizard']),
    }]));
    const player = await connect(origin, await request('/api/health'), 'hero', { claimCode: await gm.claimCodeFor('hero') });
    const before = await gm.snapshot();
    const id = await attack(gm, sceneId);
    assert.equal(report(await player.snapshot(), id).reactionWindow.entries[0].status, 'waiting');
    await gm.revoke(player.login.userId);
    const revoked = await player.snapshot();
    assert.equal(report(revoked, id), undefined);
    assert.deepEqual(world(revoked).settings.reactionCards, []);
    assert.equal((await react(player, sceneId, id, 'use', 'ward-shield')).code, 'reaction_forbidden');
    const remaining = await gm.invite('hero');
    await remaining.vision('tok-hero');
    checked(await react(remaining, sceneId, id, 'use', 'ward-shield'));
    const paid = await gm.snapshot();
    const slot = wizard(paid, 'hero').preparedSlots.find(row => row.spellId === 'pf1e-shield');
    assert.equal(slot.spent, true);
    assert.equal(wizard(paid, 'hero').spellSlots[1].current, wizard(before, 'hero').spellSlots[1].current - 1);
    assert.equal(report(paid, id).reactionWindow.entries[0].resourceConsumed.preparedSlotId, slot.id);
    // The spent preparation cannot be reused for another reaction.
    const next = checked(await gm.submit('action.cast', {
      sceneId, casterTokenId: 'tok-dummy', actionId: 'pf1e-longsword', weaponRef: 'action:pf1e-longsword', targetIds: ['tok-hero'],
    }), 'action.cast.ack');
    assert.equal(next.status, 'applied');
    assert.equal(report(await gm.snapshot(), next.resolutionId).reactionWindow, undefined);
    checked(await undo(gm, sceneId, next.resolutionId), 'action.undo.ack');
    checked(await undo(gm, sceneId, id), 'action.undo.ack');
    const restored = await gm.snapshot();
    assert.deepEqual(wizard(restored, 'hero').preparedSlots, wizard(before, 'hero').preparedSlots);
    assert.deepEqual(wizard(restored, 'hero').spellSlots, wizard(before, 'hero').spellSlots);
    await player.close();
  });
});
