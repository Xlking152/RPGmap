import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { ruleControl, rulePanel } from '../src/ruleset/interface.js';
import { buildRulesetArchive } from '../deployment/local-server/ruleset-manifest.mjs';
import { bindRuleIcons, currentIconScope, getGlobalActiveIconPackIndex, renderIconBadge,
  ruleIconUrl, setGlobalActiveIconPackIndex } from '../src/ui/icon-badge.js';
import { openIconPicker } from '../src/ui/icon-picker.js';
import { registeredPf1eRuleset, rulesetRegistry, getActiveRuleset, setActiveRuleset } from '../src/ruleset/index.js';
import { loadBuiltInRulesetReference } from '../src/ruleset/builtins.js';
import { restoreRulesetBootstrap, readRulesetBootstrap, writeRulesetBootstrap } from '../src/ruleset/setup.js';
import tide from '../examples/tide/tide-ruleset.js';
import { tideUi } from '../examples/tide/tide-ui.js';

const metadata = (version, fingerprint = 'f'.repeat(64)) => ({
  resources: { wave: 'assets/潮 汐.svg', info: 'assets/info.json', outside: 'assets/../top.svg' },
  assetBase: `/api/packages/rulesets/tide/${version}/content/${fingerprint}/files/`,
  packageFingerprint: fingerprint,
});

test('declared fields, resources, forms and skills reflect only the current derived actor', () => {
  const ui = structuredClone(tideUi);
  const rule = prepareRuleset({ ...tide, ui });
  ui.layout.fields[0].label = 'wrong';
  const actor = rule.actor.createDefault(), derived = rule.actor.derive(actor);
  const gm = rulePanel(rule, derived, { gm: true }), player = rulePanel(rule, derived);
  assert.deepEqual(gm.fields.map(x => [x.label, x.value]), [['力道', 3], ['灵巧', 4], ['感知', 2], ['先攻加值', 5]]);
  assert.equal(gm.aliases.cards, '潮汐手册');
  assert.equal(gm.skills[0].resourceLabel, '潮能');
  assert.equal(gm.skills[4].resourceLabel, '气息');
  assert.equal(ruleControl(player, 'skill', 'surge'), null);
  assert.deepEqual(ruleControl(gm, 'skill', 'surge'), { type: 'skill.use', skillId: 'surge' });
  assert.equal(ruleControl(gm, 'form', 'shore'), null);
  assert.deepEqual(ruleControl(player, 'form', 'deep'), { type: 'variant.set', variantId: 'deep' });
  assert.deepEqual(ruleControl(gm, 'resource', 'water', -1), { type: 'resource.step', resourceId: 'water', amount: -1 });
  for (const amount of [0, 1, -2, '-1', NaN]) assert.equal(ruleControl(gm, 'resource', 'water', amount), null);
  assert.equal(ruleControl(gm, 'health.damage', 'pilot', -1), null);
  assert.equal(ruleControl(gm, 'resource', 'hp', -1), null);
  assert.deepEqual(actor.system.resources, { water: 6, breath: 3 });
  derived.resources[0].current = 0;
  delete derived.skills[1].cost;
  derived.form = 'other';
  delete derived.attributes;
  const reduced = rulePanel(rule, derived, { gm: true });
  assert.equal(reduced.forms.length, 0);
  assert.equal(reduced.fields.length, 1);
  assert.equal(reduced.skills[1].cost, undefined);
  assert.equal(ruleControl(reduced, 'skill', 'surge'), null);
  assert.equal(ruleControl(reduced, 'resource', 'water', -1), null);
  assert.equal(rulePanel(registeredPf1eRuleset, {}), null);
});

test('preflight checks the same tab, path and combat declarations before running the entry', () => {
  const layout = tideUi.layout;
  for (const bad of [
    { layout: { ...layout, tabs: [] } }, { layout: { ...layout, tabs: [layout.tabs[0], layout.tabs[0]] } },
    { layout: { ...layout, formPath: 'attributes.__proto__.x' } },
    { layout: { ...layout, fields: [{ id: 'a', label: 'A', tab: 'unused', path: 'value' }] } },
    { layout: { ...layout, resources: [{ id: 'x', label: 'X', color: 'red;background-image:url(...)' }] } },
    { hud: { targetModes: ['unknown'] } }, { hud: { checkKinds: ['anything'] } },
    { hud: { castPresets: [{ id: 'x', label: 'test', checkBonus: '1d20' }] } },
  ]) {
    assert.throws(() => prepareRuleset({ ...tide, ui: bad }), /界面配置/);
    assert.throws(() => buildRulesetArchive({ ruleset: tide, entry: 'throw Error("never")',
      metadata: { ui: 'assets/ui.json' }, files: { 'assets/ui.json': JSON.stringify(bad) } }), { code: 'ruleset_archive_invalid' });
  }
  const minimal = prepareRuleset({ id: tide.id, version: tide.version, title: 'Minimal', metadata: metadata(tide.version) });
  assert.deepEqual(minimal.ui.hud.commandMenus, []);
  assert.deepEqual(minimal.ui.hud.primaryResources, []);
  assert.deepEqual(rulePanel(minimal, {}).resources, []);
  assert.deepEqual(rulePanel(minimal, {}).tabs.map(t => t.id), ['overview']);
});

test('an icon is bound to its declared asset, version and fingerprint and a late picker cannot restore a stale theme', async () => {
  const rule = prepareRuleset({ ...tide, metadata: metadata(tide.version) });
  const url = rule.metadata.assetBase + 'assets/' + encodeURIComponent('潮 汐.svg');
  for (const size of [16, 36]) assert.ok(renderIconBadge({ icon: 'wave' }, { ruleset: rule, size }).includes(url));
  assert.equal(ruleIconUrl(rule, 'resource:wave'), url);
  for (const name of ['info', 'outside', 'missing', 'toString']) assert.equal(ruleIconUrl(rule, name), '');
  assert.equal(ruleIconUrl({ ...rule, version: '2.0.0' }, 'wave'), '');
  assert.equal(ruleIconUrl({ ...rule, metadata: { ...rule.metadata, assetBase: 'https://example.invalid/' } }, 'wave'), '');
  const doc = { body: {}, getElementById: () => true };
  const close = bindRuleIcons(doc, rule);
  const waiting = Promise.withResolvers();
  const pending = openIconPicker({ documentNode: doc, fetchFn: () => waiting.promise });
  const next = bindRuleIcons(doc, registeredPf1eRuleset);
  const theme = {};
  setGlobalActiveIconPackIndex(theme);
  close();
  waiting.resolve({ ok: false });
  assert.equal(await pending, null);
  assert.equal(currentIconScope(doc).ruleset, registeredPf1eRuleset);
  assert.equal(getGlobalActiveIconPackIndex(), theme);
  next();
  assert.equal(getGlobalActiveIconPackIndex(), null);
});

test('restoring a stored or built-in choice does not select the last registered version', async () => {
  const previous = getActiveRuleset(), builtin = registeredPf1eRuleset;
  const second = rulesetRegistry.register({ ...builtin, version: '4.0.0-test' });
  let data;
  const storageAdapter = { get: () => data, set: (_, raw) => { data = raw; } };
  try {
    writeRulesetBootstrap(storageAdapter, builtin);
    setActiveRuleset(second);
    assert.equal(restoreRulesetBootstrap(storageAdapter), builtin);
    assert.equal(getActiveRuleset(), builtin);
    setActiveRuleset(second);
    await loadBuiltInRulesetReference(builtin);
    assert.equal(getActiveRuleset(), builtin);
    for (const version of [undefined, 'absent']) {
      data = JSON.stringify({ rulesetId: builtin.id, version });
      assert.equal(readRulesetBootstrap(storageAdapter), null);
      assert.equal(restoreRulesetBootstrap(storageAdapter), null);
      assert.equal(getActiveRuleset(), builtin);
    }
  } finally {
    setActiveRuleset(previous);
    rulesetRegistry.unregister(second);
  }
});
