import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildRulesetPackage } from '../scripts/build-ruleset.mjs';
import { inspectRulesetArchive, RulesetPackageStore } from '../deployment/local-server/ruleset-store.mjs';
import { prepareRuleset, rulesetRegistry } from '../src/ruleset/index.js';
import { ruleProfile, inheritRuleProfile } from '../src/ruleset/execution-profile.js';
import { loadInstalledRulesetReference } from '../src/adapters/installed-packages.js';
import { performActorOperation } from '../src/actor/model.js';
import { parseActorSheets } from '../src/entities/xlsx-importer.js';
import { createActorFromImport } from '../src/entities/model.js';
import { exportRuntimeState, prepareRuntimeStateValidationInput } from '../src/engine/runtime-state.js';
import { currentWorldValidationRecipe } from '../src/app/world-validation-context.js';
import { createWorldValidationWork } from '../src/app/world-validation-work.js';
import { copyMap as mapPackage, copyRuleset as original, worldCopyInput } from './fixtures/world-copy-inputs.js';

const compiled = buildRulesetPackage(original);
async function fixture(t) {
  const { bytes, receipt } = await compiled;
  const bundledDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-infinite-'));
  t.after(() => rm(bundledDir, { recursive: true, force: true }));
  await writeFile(path.join(bundledDir, receipt.filename), bytes);
  const options = { root: path.join(bundledDir, 'user'), distribution: [receipt], bundledDir };
  const store = await new RulesetPackageStore(options).initialize();
  const ruleset = await store.get(receipt);
  assert.notEqual(ruleset.actor.derive, original.actor.derive);
  assert.equal(ruleProfile(ruleset)?.readOnlyMovement, true);
  return { receipt, ruleset, options, store, bytes };
}

function exercise(ruleset) {
  const sheet = fields => ({ cells: new Map(Object.entries(fields)), images: [] });
  const imported = parseActorSheets({
    fileName: '复测（常态）.xlsx', overview: sheet({ I1: '导入' }),
    detailed: sheet({ C1: '复测', M1: 9, M3: 14, M5: 20, N22: 6, X62: 25, X63: 45,
      W32: '冻结点数', AB32: 2, AC32: 6, AD32: 12 }),
  }, { ruleset });
  imported.source.importedAt = '2026-10-01T00:00:00.000Z';
  const actor = createActorFromImport(imported, { id: 'pc', formId: 'a', ruleset });
  const operations = [
    { type: 'resource.set-current', resourceId: 'stamina', value: 7 },
    { type: 'health.damage', damageType: 'L', amount: 2 },
    { type: 'bad-status.set-current', statusId: 'bad-status-32', value: 4 },
    { type: 'variant.add', imported, variantId: 'b', variantName: '形态二' },
    { type: 'variant.set', variantId: 'a' },
  ];
  for (const operation of operations) {
    const result = performActorOperation(actor, operation, { ruleset });
    assert.equal(result.changed, true, operation.type + ' ' + result.blocked);
  }
  const derived = ruleset.actor.derive(actor);
  assert.equal(derived.currentVariantId, 'a');
  assert.equal(derived.resources.find(r => r.id === 'stamina').current, 7);
  assert.equal(derived.health.lethal, 2);
  assert.equal(derived.badStatuses[0].current, 4);
  const movement = ruleset.movement.describe(actor, { token: { movement: { capabilities: { fly: true } } } });
  const check = ruleset.actions.evaluateActionCheck({ ruleset, kind: 'ruleset_check',
    action: { check: { expression: '4d10', target: 2 } }, rng: () => 8 });
  assert.equal(check.hit, true);
  return { imported, system: actor.system, derived, movement, vision: ruleset.vision.describe(actor),
    roll: [check.total, check.outcome, check.label], validation: ruleset.actor.validateSystem(actor.system) };
}

test('compiled Infinite entry imports the same sheets, preserves forms, resources, wounds and legacy saves after restart', async t => {
  const { ruleset, receipt, options, bytes } = await fixture(t);
  const restarted = await new RulesetPackageStore(options).initialize();
  const restored = await restarted.get({ id: receipt.id, version: receipt.version });
  const external = await new RulesetPackageStore({ root: path.join(options.bundledDir, 'external') }).initialize();
  const installed = await external.get(await external.install(bytes));
  assert.equal(ruleProfile(installed), null, 'a user installation cannot self-certify optimizations');
  assert.equal(currentWorldValidationRecipe(installed), null);
  const expected = exercise(original);
  for (const selected of [ruleset, restored, installed]) {
    const manual = selected.catalogue.tools.createSystem({ formId: 'm', maxHp: 18, currentHp: 7,
      color: '#3d9b63', actorName: '复测' });
    assert.equal(manual.schemaVersion, 3);
    assert.equal(manual.currentFormId, 'm');
    assert.equal(manual.forms[0].healthBase.baseMax, 18);
    assert.equal(manual.runtime.health.current, 7);
    assert.deepEqual(exercise(selected), expected);
    for (const schemaVersion of [2, 3, 4]) {
      const { state } = worldCopyInput();
      state.preferences.worldV2.schemaVersion = schemaVersion;
      const control = JSON.stringify(exportRuntimeState(state, { mapPackage, ruleset: original }));
      assert.equal(JSON.stringify(exportRuntimeState(state, { mapPackage, ruleset: selected })), control);
    }
  }
});

test('same-ID copies and substituted hooks cannot inherit movement, vision or save guarantees', async t => {
  const { ruleset } = await fixture(t);
  assert.equal(ruleProfile(prepareRuleset(ruleset)), ruleProfile(ruleset));
  for (const changes of [{}, { vision: { describe: () => ({}) } }, { movement: { describe: () => ({}) } }]) {
    const copy = prepareRuleset({ ...ruleset, ...changes });
    assert.equal(ruleProfile(copy), null);
    assert.equal(currentWorldValidationRecipe(copy), null);
    if (Object.keys(changes).length) {
      inheritRuleProfile(original, copy);
      assert.equal(ruleProfile(copy), null);
    }
  }
});

test('browser and validation worker use the verified distribution fingerprint and refuse stale requests', async t => {
  const { receipt, bytes, store } = await fixture(t);
  const info = await store.verifiedMetadata(receipt);
  const registered = new Map(rulesetRegistry.rulesets);
  rulesetRegistry.unregister(receipt);
  const oldSelf = globalThis.self, oldFetch = globalThis.fetch;
  t.after(() => {
    rulesetRegistry.rulesets = registered;
    globalThis.fetch = oldFetch;
    if (oldSelf === undefined) delete globalThis.self;
    else globalThis.self = oldSelf;
  });
  globalThis.fetch = async url => {
    assert.equal(url, '/api/packages/rulesets/' + receipt.id + '/' + receipt.version);
    return { ok: true, json: async () => info };
  };
  const ruleset = await loadInstalledRulesetReference(receipt, {
    importModule: async url => {
      assert.equal(url, info.entryUrl);
      const entry = inspectRulesetArchive(bytes).files.get('entry.mjs');
      return import('data:text/javascript;base64,' + Buffer.from(entry).toString('base64') + '#client');
    },
  });
  const recipe = currentWorldValidationRecipe(ruleset);
  assert.ok(recipe);
  assert.notEqual(recipe, currentWorldValidationRecipe(original));
  const { state } = worldCopyInput();
  const reference = { id: receipt.id, version: receipt.version, fingerprint: receipt.fingerprint };
  const prepared = prepareRuntimeStateValidationInput(state, { ruleset, mapPackage });
  const request = { protocol: 1, kind: 'runtime-world-export', id: 7, generation: 3,
    prepared, mapPackage, recipe, reference };
  const responses = [];
  globalThis.self = { postMessage: message => responses.push(message) };
  await import('../src/app/world-validation-worker.js');
  await self.onmessage({ data: request });
  const expected = JSON.stringify(exportRuntimeState(state, { mapPackage, ruleset: original }));
  assert.equal(responses.pop().json, expected);
  await self.onmessage({ data: { ...request, reference: { ...reference, fingerprint: '0'.repeat(64) } } });
  assert.ok(responses.pop().infrastructureError);
  const work = createWorldValidationWork({ mapPackage, ruleset, workerFactory: () => ({
    terminate() {},
    async postMessage(data) {
      assert.deepEqual(data.reference, reference);
      await self.onmessage({ data });
      this.onmessage({ data: responses.at(-1) });
    },
  }) });
  t.after(() => work.dispose());
  assert.equal(await work.serialize(state), expected);
  assert.equal(responses.pop().json, expected, 'the worker supplied the complete result without local fallback');
});
