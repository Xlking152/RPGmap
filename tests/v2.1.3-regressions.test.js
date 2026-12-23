import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sendChatDraft } from '../src/chat/controller.js';

const appShell = readFileSync(new URL('../src/ui/app-shell-v2.js', import.meta.url), 'utf8');
const chatController = readFileSync(new URL('../src/chat/controller.js', import.meta.url), 'utf8');
const areaSystem = readFileSync(new URL('../src/scene/areas.js', import.meta.url), 'utf8');
const mapInspector = readFileSync(new URL('../src/interaction/map-inspector.js', import.meta.url), 'utf8');

test('Select mode retains direct Feature inspection alongside the explicit workbench Inspect tool', () => {
  assert.match(appShell, /button\(documentNode, '选择'/);
  assert.doesNotMatch(appShell, /button\(documentNode, '检查地物'/);
  assert.match(appShell, /inspect\.dataset\.mainTool\s*=\s*'inspect'/);
  assert.match(appShell, /setMainTool\('inspect'\); activatePanel\('inspect'\)/);
  assert.match(mapInspector, /\['pan', 'inspect'\]\.includes\(tool\)/);
  assert.match(mapInspector, /api\.selectFeature\(feature\.id, \{ switchTab: true \}\)/);
});

test('chat composer acknowledges successful sends and clears only after the transport accepted them', () => {
  assert.match(chatController, /const result = appendAfterWorld\?\.\(\{ text, event, data, \.\.\.route \}\)/);
  assert.match(chatController, /if \(sent === false\) return;/);
  assert.match(chatController, /await Promise\.resolve\(sent\)/);
  assert.match(chatController, /input\.value = '';/);
  assert.match(chatController, /input\.focus\(\);/);
  assert.match(chatController, /消息发送失败/);
});

test('a rejected channel send retains its draft and a delayed acknowledgment preserves new text', async () => {
  const submit = { disabled: false };
  const busy = new Set();
  const input = {
    value: 'only my party',
    form: { hasAttribute: key => busy.has(key), setAttribute: key => busy.add(key),
      removeAttribute: key => busy.delete(key), querySelector: () => submit },
  };
  assert.equal(await sendChatDraft(input, async () => false), false);
  assert.equal(input.value, 'only my party');
  await assert.rejects(sendChatDraft(input, async () => { throw new Error('party_chat_denied'); }), /party_chat_denied/);
  assert.equal(input.value, 'only my party');
  assert.equal(submit.disabled, false);
  const ack = Promise.withResolvers();
  const pending = sendChatDraft(input, () => ack.promise);
  assert.equal(submit.disabled, true);
  assert.equal(input.value, 'only my party');
  input.value = 'second draft';
  ack.resolve(true);
  assert.equal(await pending, true);
  assert.equal(input.value, 'second draft');
  assert.equal(await sendChatDraft(input, async () => true), true);
  assert.equal(input.value, '');
});

test('Token-bound attack areas keep the live anchor but preview and damage use a resolved free snapshot', async () => {
  assert.match(areaSystem, /anchor: \{ type: 'free', markerId: null \}/);
  assert.match(areaSystem, /origin: resolvedOrigin\(area\)/);
  const { previewSceneArea } = await import('../src/scene/area-resolution.js');
  const area = { id: 'blast', origin: { x: 1, y: 1 }, anchor: { type: 'token', tokenId: 't' },
    shape: 'circle', radius: 5, destructionEnabled: true, destructionMode: 'obliterate', craterEnabled: true };
  const scene = { tokens: [{ id: 't', x: 20, y: 30 }], sceneEvents: [] };
  const { areaSnapshot, event } = previewSceneArea(scene, { features: [], metersPerUnit: 1 }, area);
  scene.tokens[0].x++;
  assert.equal(area.anchor.type, 'token');
  assert.equal(areaSnapshot.anchor.type, 'free');
  assert.deepEqual(event.areaSnapshot.origin, { x: 20, y: 30 });
  assert.equal(scene.sceneEvents.length, 0);
  assert.match(areaSystem, /await api\.world\.performOperations\(\[\{ type: 'scene\.content\.replace'/);
  assert.match(areaSystem, /resolvedOrigin\(\{ \.\.\.area, anchor \}\)/);
  assert.match(areaSystem, /anchor = type === 'token' \? \{ type: 'token', tokenId: value \}/);
});
