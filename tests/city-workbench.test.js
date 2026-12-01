import test from 'node:test';
import assert from 'node:assert/strict';
import { messagesForChannel } from '../src/chat/controller.js';
import { groupJournalEntries } from '../src/journal/ui.js';

test('combat history contains rolls and health events without changing the shared chronology', () => {
  const events = ['system', 'chat', 'roll', 'combat', 'damage', 'healing', 'chat'].map((type, id) => ({ type, id }));
  assert.deepEqual(messagesForChannel(events, 'combat').map(e => e.id), [2, 3, 4, 5]);
  assert.deepEqual(messagesForChannel(events, 'chat').map(e => e.id), [1, 6]);
  assert.deepEqual(messagesForChannel(events, 'system').map(e => e.id), [0]);
  assert.equal(messagesForChannel(events, 'all'), events);
});

test('the journal index searches projected titles and folders without fetching or indexing private bodies', () => {
  const entries = [{id: 'one', title: '东门名册', folder: '线索'}, {id:'two', title:'西市',folder:'地理'}, {id:'three',title:'Memo',folder:''}];
  const results = query => groupJournalEntries(entries, query).flatMap(([, pages]) => pages.map(page => page.id));
  assert.deepEqual(results('  东门 '), ['one']);
  assert.deepEqual(results('地理'), ['two']);
  assert.deepEqual(results('meMo'), ['three']);
  assert.deepEqual(results('军营密信'), []);
  assert.deepEqual(entries.map(entry=>entry.id), ['one','two','three']);
});
