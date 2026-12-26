import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildRulesetArchive, inspectRulesetArchive, RulesetPackageStore } from '../deployment/local-server/ruleset-store.mjs';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';

const ref = (id, version = '1.0.0') => ({ id, version });
const sample = (rule, dependencies = [], hook = '') => buildRulesetArchive({
  ruleset: { ...minimalRuleset, ...rule },
  metadata: { dependencies, ui: 'assets/ui.json', resources: { guide: 'assets/guide.json' } },
  files: new Map([['assets/ui.json', Buffer.from('{}')], ['assets/guide.json', Buffer.from('{"page":1}')]]),
  entry: `${hook}\nexport default ${JSON.stringify({ ...rule, title: rule.id, apiVersion: 1 })};`,
});
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-dependencies-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 6 }));
  const start = (builtins = []) => new RulesetPackageStore({ root, builtins }).initialize();
  return { root, start, store: await start() };
}
async function layOut(root, bytes) {
  const { manifest, files, fingerprint } = inspectRulesetArchive(bytes);
  const dir = path.join(root, manifest.id, manifest.version);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'package.rpgrules'), bytes);
  for (const [name, payload] of files) {
    const target = path.join(dir, 'content-' + fingerprint, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, payload);
  }
  return dir;
}

test('dependency and fingerprint checks run before trusted entry, including reused packages', async t => {
  const { store, start } = await fixture(t);
  const base = ref('foundation'), rules = ref('adventure');
  const source = sample(base), fingerprint = inspectRulesetArchive(source).fingerprint;
  const marker = 'globalThis.__entryCount = (globalThis.__entryCount ?? 0) + 1;';
  const child = sample(rules, [{ ...base, fingerprint }], marker);
  t.after(() => { delete globalThis.__entryCount; });
  await store.install(sample(ref('foundation', '2.0.0')));
  await assert.rejects(store.install(child), { code: 'ruleset_dependency_missing' });
  const parent = await store.install(source);
  await assert.rejects(store.install(sample(rules, [{ ...base, fingerprint: '0'.repeat(64) }], marker)),
    { code: 'ruleset_dependency_incompatible' });
  assert.equal(globalThis.__entryCount, undefined);
  const installed = await store.install(child);
  assert.equal((await store.install(child)).reused, true);
  assert.equal(globalThis.__entryCount, 1);
  const rule = await store.get(rules);
  assert.equal(rule.metadata.packageFingerprint, installed.fingerprint);
  assert.equal(rule.metadata.assetBase, installed.assetBase);
  assert.equal((await store.readAsset(installed, rule.metadata.resources.guide)).toString(), '{"page":1}');
  await assert.rejects(store.get({ ...rules, fingerprint }), { code: 'ruleset_package_version_conflict' });
  await assert.rejects(store.remove(parent), { code: 'ruleset_package_in_use' });
  await writeFile(store.file(parent, 'assets/guide.json'), 'changed');
  await assert.rejects(store.get(rules), { code: 'ruleset_archive_corrupt' });
  const restarted = await start();
  assert.equal(restarted.list().length, 1);
  assert.deepEqual(restarted.unavailable().find(r => r.id === rules.id).missingDependencies,
    [{ ...base, fingerprint, code: 'ruleset_dependency_missing' }]);
  await assert.rejects(restarted.install(child), { code: 'ruleset_dependency_missing' });
  assert.equal((await restarted.install(source)).repaired, true);
  assert.equal((await restarted.get(rules)).version, rules.version);
  assert.equal(restarted.list().length, 3);
});

test('interrupted publish is not executable, original archive repairs it without erasing the interrupted copy', async t => {
  const { root, start } = await fixture(t);
  const rule = ref('unpublished'), bytes = sample(rule), { fingerprint } = inspectRulesetArchive(bytes);
  const dir = await layOut(root, bytes);
  await writeFile(path.join(dir, '.pending-install.json'), JSON.stringify({ ...rule, fingerprint }));
  await mkdir(path.join(root, '.staging-aborted', '1.0.0'), { recursive: true });
  const store = await start();
  assert.deepEqual(store.list(), []);
  assert.equal(store.unavailable()[0].code, 'ruleset_install_interrupted');
  await assert.rejects(store.get(rule), { code: 'ruleset_install_interrupted' });
  await assert.rejects(store.install(sample(rule, [], '// changed')), { code: 'ruleset_package_version_conflict' });
  assert.equal((await store.install(bytes)).repaired, true);
  const old = (await readdir(root)).find(name => name.startsWith('.quarantine-'));
  assert.deepEqual(await readFile(path.join(root, old, 'package.rpgrules')), bytes);
  assert.equal((await (await start()).get(rule)).id, rule.id);
});

test('a circular dependency in manually restored directories does not poison unrelated versions', async t => {
  const { root, start } = await fixture(t);
  const a = ref('a'), b = ref('b');
  await layOut(root, sample(a, [b], 'throw Error("must stay dormant");'));
  await layOut(root, sample(b, [a]));
  const store = await start([minimalRuleset]);
  assert.equal(store.list().length, 1);
  assert.equal(store.unavailable().length, 2);
  await assert.rejects(store.get(a), { code: 'ruleset_dependency_cycle' });
  assert.equal((await store.get(minimalRuleset)).version, minimalRuleset.version);
});

test('uninstall never removes personal files and unreadable history cannot be overwritten', async t => {
  const { root, start, store } = await fixture(t);
  const rule = ref('retained'), bytes = sample(rule);
  await store.install(bytes);
  const personal = path.join(root, rule.id, rule.version, 'notes.txt');
  await writeFile(personal, 'keep');
  await assert.rejects(store.remove(rule), { code: 'ruleset_untracked_files' });
  assert.equal(await readFile(personal, 'utf8'), 'keep');
  const history = path.join(root, '.versions.json');
  await writeFile(history, '{"incomplete":');
  const restarted = await start([minimalRuleset]);
  await assert.rejects(restarted.install(bytes), { code: 'ruleset_version_history_invalid' });
  assert.equal((await restarted.get(minimalRuleset)).id, minimalRuleset.id);
  assert.equal(await readFile(history, 'utf8'), '{"incomplete":');
});
