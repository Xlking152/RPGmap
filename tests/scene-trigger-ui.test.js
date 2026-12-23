import test from 'node:test';
import assert from 'node:assert/strict';
import { triggerRect, createTriggerNoticeReader } from '../src/ui/scene-triggers.js';

test('trigger selection works in any drag direction, clips to the map and rejects empty rectangles', () => {
  const map = { width: 120, height: 80 };
  assert.deepEqual(triggerRect({ x: 200, y: 31.251 }, { x: -5, y: 10 }, map), { x1: 0, y1: 10, x2: 120, y2: 31.25 });
  assert.equal(triggerRect({ x: 1, y: 4 }, { x: 1, y: 10 }, map), null);
  assert.equal(triggerRect({ x: 121, y: 2 }, { x: 124, y: 5 }, map), null);
  assert.equal(triggerRect({ x: NaN, y: 2 }, { x: 18, y: 10 }, map), null);
});

test('public handouts and cues play once, without replay on join, reset or scene change', () => {
  const read = createTriggerNoticeReader();
  const history = { id: '1', text: '旧记录' };
  const message = { id: '2', text: '一纸书信' };
  const cue = { id: '3', cue: 'chime' };
  assert.deepEqual(read('a', [history]), []);
  assert.deepEqual(read('a', [history, message, cue, cue]), [message, cue]);
  assert.deepEqual(read('a', [{ ...message, tokenId: 'new' }, cue]), []);
  assert.deepEqual(read('a', []), []);
  assert.deepEqual(read('a', [history, message, cue]), []);
  assert.deepEqual(read('b', [history, cue]), []);
  assert.deepEqual(read('b', [history, message, cue], true), []);
  assert.deepEqual(read('b', [message, cue]), []);
});
