import assert from 'node:assert/strict';
import test from 'node:test';
import { sendChatDraft } from '../src/chat/controller.js';
import { renderCombatTracker } from '../src/combat/tracker.js';
import { createEntityTokenController } from '../src/entities/token-controller.js';

function composer(value) {
  const attrs = new Set();
  const button = { disabled: false };
  return { value, button, form: {
    querySelector: () => button,
    hasAttribute: key => attrs.has(key),
    setAttribute: key => attrs.add(key),
    removeAttribute: key => attrs.delete(key),
  } };
}

test('chat submits once while pending and never clears a newer draft on ACK', async () => {
  const input = composer('  ready  ');
  const { promise, resolve } = Promise.withResolvers();
  const sent = [];
  const append = (...args) => { sent.push(args); return promise; };
  const first = sendChatDraft(input, append);
  assert.equal(input.button.disabled, true);
  assert.equal(await sendChatDraft(input, append), false);
  input.value = 'next message';
  resolve(true);
  assert.equal(await first, true);
  assert.equal(input.value, 'next message');
  assert.equal(input.button.disabled, false);
  assert.deepEqual(sent, [['chat', 'ready']]);
});

test('a rejected message remains editable and may be resubmitted', async () => {
  const input = composer('hello');
  assert.equal(await sendChatDraft(input, async () => false), false);
  await assert.rejects(sendChatDraft(input, async () => { throw Error('offline'); }), /offline/);
  assert.equal(input.value, 'hello');
  assert.equal(input.button.disabled, false);
  assert.equal(await sendChatDraft(input, () => true), true);
  assert.equal(input.value, '');
});

test('combat tracker retains its fold and uses an escaped keyboard-accessible locator', () => {
  const root = { querySelector: () => ({ hidden: true }) };
  const combat = { state: 'active', round: 2, turnIndex: 0, combatants: [{ id: 'c1', tokenId: 't1' }] };
  renderCombatTracker(root, combat, {}, () => ({ token: { id: 't1' }, name: '<Hero>' }));
  assert.match(root.innerHTML, /data-combat-fold[^>]*aria-expanded="false"/);
  assert.match(root.innerHTML, /class="combat-tracker-list" hidden/);
  assert.match(root.innerHTML, /<button [^>]*data-combat-focus[^>]*&lt;Hero&gt;/);
  assert.doesNotMatch(root.innerHTML, /<Hero>/);
  renderCombatTracker(root, null);
  assert.equal(root.hidden, true);
  assert.equal(root.innerHTML, '');
});

test('template selector lists visible instances but a Token sheet configures only its own target', async () => {
  const actor = { id: 'one', name: 'Guard', type: 'npc' };
  const tokens = ['first', 'second', 'private'].map(id => ({
    id, name: id, actorId: actor.id, actorLink: false, placement: 'map', x: 5, y: 8,
    audienceRestricted: id === 'private',
  }));
  const opens = [];
  const api = {
    tokens: { list: () => tokens, get: id => tokens.find(t => t.id === id), create() {}, move() {}, update() {} },
    entities: { openToken(...args) { opens.push(args); } },
    world: { get: () => ({}), commit() {} },
  };
  const controller = createEntityTokenController({ api, capabilities: () => ({ canManageStructure: true }) });
  const list = controller.renderActorTokenSection(actor);
  assert.equal(list.match(/data-sheet-action="open-instance"/g)?.length, 2);
  assert.doesNotMatch(list, /private|data-token-name/);
  const first = controller.renderActorTokenSection(actor, 'first');
  assert.match(first, /data-token-name data-token-id="first"/);
  assert.doesNotMatch(first, /private|second|place-token/);
  for (const tokenId of ['second', 'private', 'stale']) {
    await controller.handleSheetAction({ dataset: { sheetAction: 'open-instance', tokenId } }, actor);
  }
  assert.deepEqual(opens, [['second', 'token']]);
});
