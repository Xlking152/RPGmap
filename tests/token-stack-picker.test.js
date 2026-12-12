import assert from 'node:assert/strict';
import test from 'node:test';
import { crowdedTokenDetails, tokenStackOptions } from '../src/render/token-view-model.js';

function model(id, x, y, data = {}) {
  return { id, actorId: 'actor', name: 'Public ' + id, x, y, size: 36, showName: true, placement: 'map', ...data };
}

function groups(entries, primary = null) {
  const stacks = new Map();
  const models = new Map(entries.map(item => [item.id, item]));
  const crowded = crowdedTokenDetails(models, primary, [], item => item, stacks);
  return { stacks: [...stacks.values()], crowded, models };
}

test('an overlap across screen buckets remains selectable even behind a wider label', () => {
  const label = model('label', 86, 0);
  const first = model('first', 142, 0);
  const second = model('second', 158, -8);
  const result = groups([label, first, second]);
  assert.ok(result.crowded.has(first.id));
  assert.deepEqual(result.stacks, [['first', 'second']]);
  assert.deepEqual(groups([label, first, second], 'second').stacks, [['second', 'first']]);
  assert.deepEqual(groups([first, { ...second, x: 185 }]).stacks, []);
});

test('picker labels follow the latest public projection, not stale actor or token names', () => {
  const entries = ['open','renamed','private','lost','vague','missing','moved','hidden','changed','unnamed','npc','newly-vague']
    .map(id => model(id, 0, 0, { audienceRestricted: id === 'npc', audienceVisibility: id === 'vague' ? 'vague' : null }));
  const { stacks, models } = groups(entries, 'open');
  assert.ok(!stacks[0].includes('vague'));
  const current = new Map(entries.map(item => [item.id, { ...item }]));
  current.get('renamed').name = 'Revised';
  current.get('private').visibility = { mode: 'gm' };
  current.get('lost').audienceRestricted = true;
  current.delete('missing');
  current.get('moved').placement = 'feature';
  current.get('hidden').hidden = true;
  current.get('changed').actorId = 'another';
  current.get('unnamed').showName = false;
  current.get('newly-vague').audienceVisibility = 'vague';
  const choices = tokenStackOptions(stacks[0], models, id => current.get(id));
  assert.deepEqual(choices, [
    { id: 'open', label: 'Public open' }, { id: 'renamed', label: 'Revised' },
    { id: 'unnamed', label: '棋子 3' }, { id: 'npc', label: 'Public npc' },
  ]);
});

test('one primary portrait represents an entire stack without changing any map points', () => {
  const entries = Array.from({ length: 500 }, (_, i) => Object.freeze(model(String(i), 7, 9)));
  const { stacks, crowded } = groups(entries, '499');
  assert.equal(stacks.length, 1);
  assert.equal(stacks[0][0], '499');
  assert.equal(new Set(stacks[0]).size, 500);
  assert.equal(crowded.size, 499);
});
