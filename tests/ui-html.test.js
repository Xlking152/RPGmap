import assert from 'node:assert/strict';
import test from 'node:test';
import { escapeHtml } from '../src/ui/html.js';
import { escapeMultiplayerHtml } from '../src/multiplayer/access-ui.js';

test('UI text and quoted attributes retain the same escaping across multiplayer and tabletop markup', () => {
  assert.equal(escapeHtml(`<&>"'`), '&lt;&amp;&gt;&quot;&#39;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(0), '0');
  assert.equal(escapeHtml(false), 'false');
  assert.equal(escapeHtml('&lt;'), '&amp;lt;');
  assert.equal(escapeMultiplayerHtml, escapeHtml);
});
