import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInstalledRulesetReference } from '../src/adapters/installed-packages.js';
import { rulesetRegistry, registeredPf1eRuleset } from '../src/ruleset/index.js';

const packageInfo = (id, version, fingerprint = 'a'.repeat(64)) => ({
  id, version, fingerprint, apiVersion: 1, title: '演示',
  resources: { portrait: 'assets/英雄 图.jpg' }, ui: 'assets/sheet.json',
  uiConfig: { skillPresetLabel: '学习招式' },
});
const ok = body => ({ ok: true, json: async () => structuredClone(body) });

test('the built-in rule needs no server package and cannot silently substitute a pinned package', async () => {
  const { id, version } = registeredPf1eRuleset;
  const never = () => assert.fail('unexpected network or import');
  const io = { fetchImpl: never, importModule: never };
  assert.equal(await loadInstalledRulesetReference({ id, version }, io), registeredPf1eRuleset);
  await assert.rejects(loadInstalledRulesetReference({ id, version, fingerprint: 'a'.repeat(64) }, io), { code: 'ruleset_package_fingerprint_mismatch' });
  for (const invalid of ['..', 'name/other', 'foo?bar', '%2e', '']) {
    await assert.rejects(loadInstalledRulesetReference({ id, version: invalid }, io), { code: 'world_ruleset_missing' });
  }
});

test('the browser pins relative imports and resources to each world version and checks warm cache hits', async t => {
  const first = packageInfo('local-test', '1.0'), second = packageInfo(first.id, '2.0', 'b'.repeat(64));
  t.after(() => [first, second].forEach(info => rulesetRegistry.unregister(info)));
  let current = first;
  const entries = [];
  const load = info => loadInstalledRulesetReference({ id: info.id, version: info.version }, {
    async fetchImpl(url, options) {
      assert.equal(options.cache, 'no-store');
      assert.equal(url, '/api/packages/rulesets/' + info.id + '/' + info.version);
      return current ? ok({ ...current, entryUrl: 'https://example.invalid/entry.mjs' }) : { ok: false };
    },
    async importModule(url) {
      entries.push(url);
      return { ruleset: { ...info, ui: { skillPresetLabel: '未配置' }, metadata: { assetBase: 'wrong', resources: {} } } };
    },
  });
  const a = await load(first);
  current = second;
  const b = await load(second);
  current = first;
  assert.equal(await load(first), a);
  assert.notEqual(a, b);
  for (const [index, rule] of [a, b].entries()) {
    const info = [first, second][index];
    const expected = `/api/packages/rulesets/${info.id}/${info.version}/content/${info.fingerprint}/files/`;
    assert.equal(entries[index], expected + 'entry.mjs');
    assert.equal(rule.metadata.assetBase, expected);
    assert.equal(rule.metadata.packageFingerprint, info.fingerprint);
    assert.deepEqual(rule.metadata.resources, info.resources);
    assert.ok(Object.isFrozen(rule.metadata.resources));
    assert.equal(rule.ui.skillPresetLabel, '学习招式');
  }
  current = null;
  await assert.rejects(load(first), { code: 'ruleset_package_not_found' });
  current = { ...first, fingerprint: second.fingerprint };
  await assert.rejects(load(first), { code: 'ruleset_package_fingerprint_mismatch' });
  assert.equal(entries.length, 2);
  assert.equal(rulesetRegistry.get(first), a);
});

test('invalid package metadata and mismatched module identities never overwrite a registered rule', async () => {
  const info = packageInfo('invalid-install', '1.0');
  let imported = 0;
  const load = (fields, entry) => loadInstalledRulesetReference(info, {
    fetchImpl: async () => ok({ ...info, ...fields }),
    importModule: async () => { imported++; return { default: entry }; },
  });
  await assert.rejects(load({ id: 'other' }), { code: 'ruleset_reference_mismatch' });
  await assert.rejects(load({ apiVersion: 99 }), { code: 'ruleset_reference_mismatch' });
  await assert.rejects(load({ missingDependencies: [{ id: 'base', version: '1' }] }), { code: 'ruleset_dependency_missing' });
  await assert.rejects(load({ fingerprint: 'c'.repeat(64) }), { code: 'ruleset_package_fingerprint_mismatch' });
  for (const icon of ['assets/../entry.mjs', 'assets/%2e%2e/x', 'https://example.invalid/i.png', 'assets/a?x']) {
    await assert.rejects(load({ resources: { icon } }), { code: 'ruleset_package_resource_invalid' });
  }
  assert.equal(imported, 0);
  await assert.rejects(load({}, registeredPf1eRuleset), { code: 'ruleset_package_identity_mismatch' });
  assert.equal(rulesetRegistry.get(info), null);
  assert.equal(rulesetRegistry.get(registeredPf1eRuleset), registeredPf1eRuleset);
});
