import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocumentChanges } from '../src/documents/changes.js';
import { canSkipSheetMovement, sheetStatusToken } from '../src/entities/ui-live.js';

const sheet = { tokenId: 't', actorId: 'a', tab: 'overview' };
const token = { id: 't', actorId: 'a', x: 1, y: 2, disposition: 'friendly' };

test('a plain position patch spares the open actor sheet, but never its coordinate controls', () => {
  const state = value => ({ preferences: { worldV2: {
    id: 'w', activeSceneId: 's', scenes: [{ id: 's', tokens: [value] }],
  } } });
  const before = state(token);
  const after = state({ ...token, y: 2.5 });
  const motion = [{ tokenId: 't', sceneId: 's' }];
  const changes = createDocumentChanges(before, after, null, { motion });
  assert.equal(changes[0].action, 'move');
  assert.equal(canSkipSheetMovement(changes, sheet, false), true);
  assert.equal(canSkipSheetMovement(createDocumentChanges(before, after), sheet, false), true);
  assert.equal(canSkipSheetMovement(changes, sheet, true), false);
  for (const tab of ['token', 'token-vision']) {
    assert.equal(canSkipSheetMovement(changes, { ...sheet, tab }, false), false);
  }
  const change = changes[0];
  for (const other of [
    { action: 'delete' }, { action: 'create' }, { changed: {} }, { removed: [['disposition']] },
    { document: { type: 'Actor' } }, { changed: { x: 1, controllerUserIds: [] } },
    { changed: { x: 1, actorId: 'b' } }, { changed: { y: 2, actorDelta: { effects: [] } } },
    { changed: { y: 2, elevationMeters: 3 } }, { changed: { x: 3, movement: { spentMeters: 2 } } },
  ]) {
    assert.equal(canSkipSheetMovement([change, { ...change, ...other }], sheet, false), false);
  }
  assert.equal(canSkipSheetMovement(null, sheet, false), false);
});

test('sheet status uses the bound token or a matching selection without copying the entire scene', () => {
  const scene = new Map(Array.from({ length: 500 }, (_, i) => [
    String(i), { id: String(i), actorId: i === 499 ? 'a' : 'b' },
  ]));
  const reads = [];
  const tokens = {
    list() { assert.fail('unexpected scene copy'); },
    get(key) { reads.push(key); return scene.get(key) || null; },
  };
  assert.equal(sheetStatusToken(tokens, 'a', token, '0'), token);
  assert.equal(sheetStatusToken(tokens, 'a', null, null), null);
  assert.deepEqual(reads, []);
  assert.equal(sheetStatusToken(tokens, 'a', null, '499'), scene.get('499'));
  assert.equal(sheetStatusToken(tokens, 'a', null, '0'), null);
  assert.equal(sheetStatusToken(tokens, 'a', null, 'deleted'), null);
  assert.deepEqual(reads, ['499', '0', 'deleted']);
});
