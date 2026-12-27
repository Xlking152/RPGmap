import test from 'node:test';
import assert from 'node:assert/strict';
import { applySceneWeapon } from '../src/actions/weapon-attack.js';
import { actionCardHtml } from '../src/chat/controller.js';
import { clearMessages, normalizeChatState } from '../src/chat/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { projectStateForAudience } from '../src/vision/audience.js';
import { applyWorldOperations } from '../src/world/operations.js';

const mapPackage = { id: 'map', version: '1', width: 30, height: 30, metersPerUnit: 1, features: [] };
const gm = { ruleset, mapPackage, source: { role: 'gm' } };
const sceneId = 'arena', resolutionId = 'attack', tokenId = 't-hero';
const chat = state => state.preferences.chatSystem;
const health = state => state.preferences.worldV2.actors.find(row => row.id === 'hero').system.runtime.health.current;
const clear = state => applyWorldOperations(state, [{ type: 'chat.clear', payload: {} }], gm).state;
const chatter = n => ({ id: 'chat-' + n, type: 'chat', text: '消息 ' + n, createdAt: '2026-10-01T00:00:00Z' });

function pendingAttack({ inCombat = true } = {}) {
  const actors = ['attacker', 'hero'].map(id => ({
    ...ruleset.actor.createDefault({ id }), id, name: id, type: 'pc', partyId: id, effects: [],
  }));
  const sword = ruleset.actions.presets.find(a => a.id === 'pf1e-longsword');
  actors[0].system.actions = [structuredClone(sword)];
  actors[1].system.features = [{ id: 'parry', category: 'feat', enabled: true, name: '格挡' }];
  const tokens = actors.map(({ id }, i) => ({
    id: 't-' + id, actorId: id, actorLink: true, placement: 'map', x: 5 + i, y: 5, effects: [],
    vision: { enabled: true }, visibility: { mode: 'public', userIds: [] }, controllerUserIds: [],
  }));
  const card = { id: 'guard', trigger: 'attack', actorId: 'hero', rulesetId: ruleset.id, acBonus: 2,
    sourceKey: JSON.stringify(['feature', 'parry']) };
  const worldV2 = { schemaVersion: 4, id: 'world', ruleset: { id: ruleset.id, version: ruleset.version }, actors,
    activeSceneId: sceneId, scenes: [{ id: sceneId, tokens }], settings: { reactionCards: [card] } };
  const combat = { id: 'fight', state: 'active', round: 2, turnIndex: 0,
    combatants: tokens.map(t => ({ tokenId: t.id, actorId: t.actorId })) };
  const dice = [11, 3];
  const preferences = { worldV2, ...(inCombat && { combatSystem: { combat } }) };
  const { state, resolution } = applySceneWeapon({ preferences },
    { action: 'resolve', sceneId, resolutionId, casterTokenId: 't-attacker', targetTokenId: tokenId, actionId: sword.id },
    { ...gm, rng: () => dice.shift() });
  assert.equal(resolution.status, 'pending');
  assert.equal(Boolean(resolution.turnAction), inCombat);
  assert.equal(resolution.targets[0].check.hit, true);
  return state;
}

function playerCard(state) {
  const player = projectStateForAudience(state, {
    ruleset, mapPackage, role: 'player', userId: 'owner', user: { ownership: { hero: 'owner' } },
    visionSourceTokenId: tokenId,
  });
  const prompt = chat(player).messages.find(row => row.data?.resolutionId === resolutionId);
  assert.equal(prompt?.data.kind, 'reaction-prompt');
  assert.equal(prompt.data.targets, undefined);
  return actionCardHtml(prompt.data);
}

function settle(state, decision) {
  assert.equal(health(state), 10);
  assert.match(playerCard(state), /data-reaction-open="attack" data-token="t-hero"/);
  const reply = { type: 'scene.reaction', payload: { sceneId, resolutionId, tokenId, decision, cardId: 'guard' } };
  const context = { ruleset, mapPackage, source: { role: 'player', userId: 'owner' }, authorizedReactor: tokenId };
  const after = applyWorldOperations(state, [reply], context).state;
  const receipt = chat(after).messages.find(m => m.data?.resolutionId === resolutionId).data;
  assert.equal(receipt.status, 'applied');
  assert.equal(receipt.reactionWindow.closed, true);
  assert.equal(receipt.reactionWindow.entries[0].status, decision === 'use' ? 'used' : 'passed');
  assert.doesNotMatch(playerCard(after), /data-reaction-open/);
  assert.throws(() => applyWorldOperations(after, [reply], context), { code: 'reaction_stale' });
  assert.deepEqual(chat(clear(after)).messages, []);
  return after;
}

test('a full chat drops old chatter before a pending defense and the defender can still block the saved roll', () => {
  const state = pendingAttack();
  const [pending] = chat(state).messages;
  for (let n = 1; n <= 499; n++) chat(state).messages.push(chatter(n));
  const full = applyWorldOperations(state, [{ type: 'chat.append', payload: { text: '最新消息' } }], gm).state;
  const rows = chat(full).messages;
  assert.equal(rows.length, 500);
  assert.deepEqual(rows[0], pending);
  assert.equal(rows[1].id, 'chat-2');
  assert.equal(rows.at(-1).text, '最新消息');
  assert.equal(health(settle(full, 'use')), 10);
});

test('GM clear and reload preserve a pending reaction even without a turn action outside combat', () => {
  const state = pendingAttack({ inCombat: false });
  const [pending] = chat(state).messages;
  chat(state).messages.push(...Array.from({ length: 510 }, (_, n) => chatter(n)));
  state.preferences.chatSystem = normalizeChatState(JSON.parse(JSON.stringify(chat(state))));
  assert.equal(chat(state).messages.length, 500);
  assert.equal(chat(state).messages[1].id, 'chat-11');
  const cleared = clear(state);
  assert.deepEqual(chat(cleared).messages.map(row => row.id), [pending.id]);
  assert.deepEqual(clearMessages(structuredClone(chat(state))), chat(cleared));
  assert.equal(health(settle(cleared, 'pass')), 7);
});
