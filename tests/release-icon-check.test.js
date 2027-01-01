import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkIcons } from '../scripts/release-icon-check.mjs';

const path = 'assets/icons/star.webp';
const bytes = Buffer.from('star');
const sha256 = createHash('sha256').update(bytes).digest('hex');
function fixture() {
  const issues = [];
  const index = {
    icons: [{ iconId: 'star', sha256 }, { iconId: 'alt', sha256 }],
    resources: {
      'a/skills/one': { iconId: 'star', alternatives: ['alt'] },
      'a/skills/two': { iconId: 'star', family: true }
    },
    legacyKeys: { 'a/skills/old': 'a/skills/one' }
  };
  const pack = {
    manifest: { id: 'a' },
    resources: { 'icon.skills.one': path, 'icon.skills.two': path, 'icon.skills.old': path, libraryIcons: 'assets/library-icons.json' },
    files: new Map([[path, bytes], ['assets/icons/crest-license.json', Buffer.from('{}')]])
  };
  const rules = [pack];
  const run = () => checkIcons({ index, rules, issue: (level, code, detail) => issues.push({ level, code, detail }) });
  return { pack, rules, index, issues, run };
}

test('shared and legacy bindings verify one image, with no default file required for alternatives', () => {
  const { run, issues } = fixture();
  assert.deepEqual(run().packages, [{ id: 'a', keys: 3, legacy: 1, matched: 3, images: 1, verified: 1 }]);
  assert.deepEqual(issues, []);
});

test('wrong legacy mapping, unexpected key and stray payload are each detected', () => {
  const { run, issues, pack } = fixture();
  pack.resources['icon.skills.old'] = 'assets/icons/alt.webp';
  pack.resources['icon.skills.stray'] = path;
  pack.files.set('assets/icons/alt.webp', bytes);
  assert.equal(run().packages[0].matched, 2);
  assert.deepEqual(issues.map(i => i.code), ['icon-binding', 'extra-icon-key', 'extra-icon-file']);
});

test('a reused image has one failure per package and cannot borrow a matching hash from another', () => {
  const { run, issues, pack, rules, index } = fixture();
  index.resources['b/skills/one'] = { iconId: 'star' };
  rules.push({ manifest: { id: 'b' }, resources: { 'icon.skills.one': path }, files: new Map([[path, bytes]]) });
  pack.files.set(path, Buffer.from('changed'));
  assert.deepEqual(run().packages.map(p => p.verified), [0, 1]);
  assert.deepEqual(issues.map(i => i.code), ['icon-hash']);
});

test('missing image, missing rule, unbound art and broken alias have distinct diagnostics', () => {
  const { run, issues, pack, index } = fixture();
  pack.files.delete(path);
  index.resources['b/items/one'] = { iconId: 'star' };
  index.legacyKeys['a/items/bad'] = 'b/items/one';
  index.icons.push({ iconId: 'unused', sha256 });
  assert.equal(run().unbound, 1);
  assert.deepEqual(issues.filter(i => i.level === 'error').map(i => i.code),
    ['invalid-icon-key', 'missing-icon', 'missing-icon-rule']);
  assert.deepEqual(issues.filter(i => i.level === 'review'), [{ level: 'review', code: 'unbound-icon', detail: 'unused' }]);
});
