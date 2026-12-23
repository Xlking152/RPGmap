import test from 'node:test';
import assert from 'node:assert/strict';
import { partyTokenChoices } from '../src/ui/scene-parties.js';
import { chatDestinations, refreshChatDestination, messageChannelLabel } from '../src/chat/channels.js';
import { normalizeChatState, appendMessage, createEmptyChatState } from '../src/chat/model.js';
import { stageSceneReloadConnection, consumeSceneReloadConnection, pendingPlayerMap } from '../src/multiplayer/session.js';

function fixture() {
  return {
    activeSceneId: 'entry', scenes: [{ id: 'entry', name: '大厅', tokens: [
      { id: 'unit', actorId: 'actor', placement: 'map' },
      { id: 'mine', actorId: 'ally', controllerUserIds: ['u'], placement: 'map', locked: true },
      { id: 'unplaced', actorId: 'actor', placement: 'reserve' },
      { id: 'other', actorId: 'actor', placement: 'map' },
      { id: 'pet', actorId: 'ally', placement: 'map', affiliationType: 'summon', controllerPlayerId: 'u',
        controllerUserIds: ['u'], ownerActorId: 'actor' },
    ] }, { id: 'east', name: '东厅', tokens: [] }],
    actors: [{ id: 'actor', type: 'pc', name: '游侠' }, { id: 'ally', type: 'summon', name: '猎犬' }],
    sceneRouting: { groups: [{ id: 'a:1', name: '<先锋>', sceneId: 'entry', userIds: ['u'], tokenIds: ['other'] }] },
  };
}

test('the GM picker respects PC ownership, affiliation, locks and other group reservations', () => {
  const user = { id: 'u', name: '玩家', ownership: { actor: 'owner' } };
  const w = fixture();
  const available = partyTokenChoices(w, 'entry', [user], '');
  assert.deepEqual(available.map(t => t.id), ['unit', 'mine', 'pet']);
  assert.equal(available[1].locked, true);
  assert.equal(available[0].owners, '玩家');
  assert.equal(available[0].name, '游侠');
  assert.equal(partyTokenChoices(w, 'entry', [user], 'a:1').length, 4);
  assert.deepEqual(partyTokenChoices(w, 'east', [user]), []);
  assert.deepEqual(partyTokenChoices(w, 'entry', [], ''), []);
  user.ownership.actor = 'observer';
  assert.deepEqual(partyTokenChoices(w, 'entry', [user], '').map(t => t.id), ['mine']);
});

test('private draft destinations never silently fall back to public after changing scenes or leaving a group', () => {
  const w = fixture();
  const select = {};
  refreshChatDestination(select, w);
  assert.equal(select.value, 'public');
  assert.match(select.innerHTML, /&lt;先锋&gt;/);
  assert.deepEqual(chatDestinations(w).map(d => d.route), [
    { channel: 'public' }, { channel: 'scene', sceneId: 'entry' }, { channel: 'party', groupId: 'a:1' },
  ]);
  select.value = 'party:a:1';
  w.activeSceneId = 'east';
  refreshChatDestination(select, w);
  assert.equal(select.value, 'party:a:1');
  w.sceneRouting.groups = [];
  refreshChatDestination(select, w);
  assert.equal(select.value, '');
  assert.match(select.innerHTML, /重新选择/);
  select.value = 'scene:east';
  w.activeSceneId = 'entry';
  refreshChatDestination(select, w);
  assert.equal(select.value, '');
});

test('chat projection preserves recipient IDs across normalization and never labels old private messages public', () => {
  const w = fixture();
  const chat = createEmptyChatState();
  appendMessage(chat, { type: 'chat', text: '集合', channel: 'party', sceneId: 'east', groupId: 'a:1' });
  appendMessage(chat, { type: 'chat', text: '检查', channel: 'scene', sceneId: 'entry', groupId: 'ignore' });
  appendMessage(chat, { type: 'chat', text: '旧记录' });
  const [party, scene, legacy] = normalizeChatState(chat).messages;
  assert.equal(party.groupId, 'a:1');
  assert.equal(party.sceneId, 'east');
  assert.equal(messageChannelLabel(party, w), '队聊 · <先锋>');
  assert.equal(messageChannelLabel(party, {}), '队聊');
  assert.equal(messageChannelLabel(scene, w), '场景 · 大厅');
  assert.equal(scene.groupId, undefined);
  assert.equal(legacy.channel, undefined);
});

test('a player reload uses only a matching installed map for this World, tab and short handoff', () => {
  const entries = new Map();
  const storage = { getItem: k => entries.get(k), setItem: (k,v) => entries.set(k,v), removeItem: k => entries.delete(k) };
  const registry = { has: (id, v) => id === 'east' && v === '1' };
  const options = { name: '旅人', requestedRole: 'player', joinCode: '', playerKey: '', gmSecret: '' };
  stageSceneReloadConnection(storage, 'world', options, 1000, { id: 'east', version: '1', secret: 'ignore' });
  assert.equal(pendingPlayerMap(storage, 'other', registry, 1000), null);
  assert.equal(pendingPlayerMap(storage, 'world', registry, 999), null);
  assert.equal(pendingPlayerMap(storage, 'world', registry, 121001), null);
  assert.equal(pendingPlayerMap(storage, 'world', { has: () => false }, 1001), null);
  assert.deepEqual(pendingPlayerMap(storage, 'world', registry, 1001), { id: 'east', version: '1' });
  assert.deepEqual(consumeSceneReloadConnection(storage, 'world', false, 1002), options);
  assert.equal(pendingPlayerMap(storage, 'world', registry, 1003), null);
  stageSceneReloadConnection(storage, 'world', { ...options, requestedRole: 'gm' }, 1000, { id: 'east', version: '1' });
  assert.equal(pendingPlayerMap(storage, 'world', registry, 1001), null);
});
