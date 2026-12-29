import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { buildRulesetPackage } from '../scripts/build-ruleset.mjs';
import { RulesetPackageStore } from '../deployment/local-server/ruleset-store.mjs';
import { RuleCardStore } from '../deployment/local-server/rule-card-store.mjs';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { builtinCardProvider } from '../deployment/local-server/pf1e-card-catalogue.mjs';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { bindWorldRules } from '../src/ruleset/context.js';

const pf = buildRulesetPackage(pf1eRuleset);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'rpgmap-distribution-'));
  t.after(() => rm(dir, { recursive:true, force:true }));
  return dir;
}

// Fourth-stage public data. Compare complete serialized records, including
// descriptions, stable ids, categories, attribution and template links.
async function checkContents(root, packages, ruleset) {
  const store = new CompendiumStore({ ruleset, packages, userDir:join(root, 'personal'),
    builtinDir:join(root, 'no-loose-files'), includeLocal:false });
  const spells = await store.spellIndexFor(ruleset.id);
  const actions = await store.actionIndexFor(ruleset.id);
  ruleset.catalogue.registerSpells(spells);
  ruleset.catalogue.registerActions(actions);
  const builtin = builtinCardProvider(store);
  const cards = new RuleCardStore({ root:join(root,'cards'), packages, builtin });
  const player = await cards.list(ruleset, {role:'player'});
  const gm = await cards.list(ruleset, {role:'gm'});
  assert.deepEqual(gm, player);
  assert.ok(player.records.every(r => r.visibility === 'players' && r.source === 'builtin'));
  const packs = player.records.map(r => r.pack);
  assert.equal(packs.reduce((n,p) => n + p.cards.length, 0), 2678);
  for (const [data, count, sha] of [
    [packs,14,'c5a5f5efdc6dc985db80c7361e179afdced795e16beefee8ffc1ec65bc714f76'],
    [await store.builtinEntries('pf1e'),3655,'20e1ca80dc490a911a77377d6f96f6d7429199abe26ee82d1e99219e96ec2d75'],
    // Keep the original mechanics projection pinned independently of UI icon hints.
    [spells.map(({icon,...fields})=>fields),1749,'c7ef346e0dc41b7731a761091f9ceb6454dbce25dab4c4b296132bd64815dbd9'],
    [spells,1749,'136e45e90037f0694382c3b0d69fb98cc3583ecd751bed0c1d028f523e5005cb'],
    [actions,128,'bbbb240d1a063952dc2fc42068c2f4bab92270fb11dc60dee8d16262be3aa88d'],
    [ruleset.actor.templates.presets,12,'c43e67f288f07f8404fe669f3edde6121bc56364b195054bfdf3fe61086e6560'],
  ]) {
    assert.equal(data.length, count);
    assert.equal(digest(data), sha);
  }
  assert.deepEqual(await builtin({ ...ruleset, version:'other' }), []);
  assert.deepEqual(await store.builtinEntries('infinite-horror'), []);
  const image = await packages.readAsset(ruleset, ruleset.metadata.resources.spellGlyphs);
  assert.deepEqual(image, await readFile('src/ui/spell-glyphs.svg'));
}

test('PF1e installs into an empty manager without any builtins and reloads its entire public library', async t => {
  const root = await folder(t), {bytes, receipt} = await pf;
  const manager = await new RulesetPackageStore({ root }).initialize();
  assert.deepEqual(manager.list(), []);
  const { fingerprint } = await manager.install(bytes);
  assert.equal(fingerprint, receipt.fingerprint);
  const reopened = await new RulesetPackageStore({ root }).initialize();
  const rules = await reopened.get(receipt);
  assert.equal(rules.metadata.bundled, false);
  assert.notEqual(rules.actor.derive, pf1eRuleset.actor.derive);
  await checkContents(root, reopened, rules);
  await assert.rejects(reopened.remove(receipt,{references:[{ruleset:receipt}]}), { code:'ruleset_package_in_use' });
});

test('distribution owns exact versions even when missing, corrupted, or shadowed by a same-version user directory', async t => {
  const dir = await folder(t), root = join(dir, 'user');
  const {bytes, receipt} = await pf;
  const other = await buildRulesetPackage(infiniteHorrorRuleset);
  const archive = join(dir, receipt.filename);
  const open = () => new RulesetPackageStore({ root, bundledDir:dir, distribution:[receipt,other.receipt] }).initialize();
  await writeFile(join(dir, other.receipt.filename), other.bytes);
  const shadow = join(root, receipt.id, receipt.version);
  await mkdir(shadow, {recursive:true});
  const userFile = join(shadow, 'package.rpgrules');
  await writeFile(userFile, 'unowned');
  const missing = await open();
  assert.equal(missing.list().length, 1);
  assert.equal(missing.preflight(receipt).code, 'rule_builtin_version');
  await assert.rejects(missing.install(bytes), {code:'rule_builtin_version'});
  await assert.rejects(missing.get(receipt), {code:'ruleset_distribution_invalid'});
  assert.equal((await missing.get(other.receipt)).id, other.receipt.id);
  await writeFile(archive, bytes);
  const mounted = await open();
  const legacy = { id:'pf1e', version:'1.0.0' };
  assert.equal(mounted.list().find(r => r.id === legacy.id).resources.spellGlyphs, 'assets/spell-glyphs.svg');
  const selected = await mounted.get(legacy);
  assert.equal(mounted.list().length, 2);
  assert.equal(selected.metadata.bundled, true);
  assert.equal(bindWorldRules({ruleset:legacy}, selected).ruleset, selected);
  const changed = { ...legacy, fingerprint:'0'.repeat(64) };
  assert.throws(() => bindWorldRules({ ruleset:changed }, selected), {code:'ruleset_package_version_conflict'});
  await assert.rejects(mounted.get(changed), {code:'ruleset_package_version_conflict'});
  await assert.rejects(mounted.remove(legacy), {code:'rule_builtin_version'});
  await checkContents(root, mounted, selected);
  const broken = Buffer.from(bytes);
  broken[98] ^= 1;
  await writeFile(archive, broken);
  await assert.rejects(mounted.readAsset(legacy,'entry.mjs'), {code:'ruleset_distribution_invalid'});
  const invalid = await open();
  await assert.rejects(invalid.get(legacy), {code:'ruleset_distribution_invalid'});
  assert.equal((await invalid.get(other.receipt)).id, other.receipt.id);
  await writeFile(archive, bytes);
  const restored = await open();
  assert.equal((await restored.get(legacy)).metadata.packageFingerprint, receipt.fingerprint);
  assert.equal(await readFile(userFile, 'utf8'), 'unowned');
});
