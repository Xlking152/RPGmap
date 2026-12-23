import test from 'node:test';
import assert from 'node:assert/strict';
import { displayLayout } from '../src/ui/workspace-display.js';
import { isKeyboardShortcutBlocked } from '../src/ui/keyboard-guard.js';

test('desktop display width is expressed in logical units and preserves room for the map', () => {
  assert.deepEqual(displayLayout(null, 1366), { width: 352, scale: 1, max: 560 });
  assert.equal(displayLayout({ width: -30 }, 1080).width, 320);
  const zoom = displayLayout({ width: 560, scale: 150 }, 1366);
  assert.equal(zoom.width, 418);
  assert(zoom.scale * zoom.width <= 1366 * 0.46);
  assert.equal(displayLayout({ width: 499, scale: 125 }, 3840).width, 499);
  assert.equal(displayLayout({ width: NaN, scale: 'bad' }, 1024).width, 320);
  assert.equal(displayLayout({ scale: 150 }, 760).scale, 1);
});

test('IME composition, previous handling, and dialog focus block global command shortcuts', () => {
  assert(isKeyboardShortcutBlocked({ isComposing: true }, {}));
  assert(isKeyboardShortcutBlocked({ defaultPrevented: true }, {}));
  const dialog = { closest: query => query.includes('[role="dialog"]') };
  assert(isKeyboardShortcutBlocked({ target: dialog }, {}));
  assert(isKeyboardShortcutBlocked({ target: {} }, {activeElement:dialog}));
  assert.equal(isKeyboardShortcutBlocked({ target: {} }, {}), false);
});
