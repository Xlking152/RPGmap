import assert from 'node:assert/strict';
import test from 'node:test';
import { createActorFromImport } from '../src/entities/model.js';
import { installSceneMedia } from '../src/entities/index.js';
import { deriveActorDocument, describeActorSheet, performActorOperation } from '../src/actor/model.js';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { ruleControl, rulePanel } from '../src/ruleset/interface.js';
import { renderModernSheetHero, renderSpellSlotsStrip } from '../src/entities/sheet/modern-tabs.js';
import { renderRuleSheetTab } from '../src/entities/sheet/rule-layout.js';
import { buildRadarAxes } from '../src/entities/sheet/radar-chart.js';
import { installActorSheetOpenPolicy, worldStorageId } from '../src/entities/sheet-policy.js';
import { actorSheetWindowKey, tokenSheetWindowKey } from '../src/entities/sheet-manager.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';
import tide, { tidePack } from '../examples/tide/tide-ruleset.js';
import { tideUi, tideAssets } from '../examples/tide/tide-ui.js';

function fixture(raw = tide, ui = tideUi, char = 'a') {
  const packageFingerprint = char.repeat(64);
  const assetBase = `/api/packages/rulesets/${raw.id}/${raw.version}/content/${packageFingerprint}/files/`;
  const ruleset = prepareRuleset({ ...raw, ui, metadata: { assetBase, packageFingerprint, resources: tideAssets.metadata.resources } });
  const actor = createActorFromImport({}, { id: 'pilot', ruleset });
  function model(gm = true) {
    const derived = deriveActorDocument(actor, { ruleset });
    return { actor, ruleset, derived, panel: rulePanel(ruleset, derived, { gm }), description: describeActorSheet(actor, { ruleset }) };
  }
  const apply = operation => assert.ok(performActorOperation(actor, operation, { ruleset }).changed);
  return { actor, ruleset, assetBase, model, apply };
}

test('a newly created package actor uses the declared fields, form and two independent pools without fallback HP or slots', () => {
  const { actor, model, assetBase, apply } = fixture();
  const sheet = model();
  assert.deepEqual(sheet.panel.tabs.map(t => t.label), ['航海概览', '潮技', '被动', '状态']);
  const hero = () => renderModernSheetHero({ ...model(), runtimeAllowed: true });
  assert.match(hero(), /data-rule-resource="water"[\s\S]*潮能[\s\S]*6 \/ 6/);
  assert.match(hero(), /data-rule-resource="breath"[\s\S]*气息[\s\S]*3 \/ 3/);
  assert.match(hero(), /background:#17889f[\s\S]*background:#647bcc/);
  assert.match(hero(), /水形[\s\S]*岸行[\s\S]*深潜/);
  assert.ok(hero().includes(assetBase + 'assets/wave.svg'));
  assert.doesNotMatch(hero(), /data-hero-hp|data-sheet-roll|法术位|长休|防御|速度/);
  assert.equal(renderSpellSlotsStrip({ ...sheet, editable: true }), '');
  const overview = () => renderRuleSheetTab({ ...model(), tab: 'overview' });
  assert.match(overview(), /力道[\s\S]*灵巧[\s\S]*感知[\s\S]*先攻加值[\s\S]*<strong>5<\/strong>/);
  apply(ruleControl(sheet.panel, 'form', 'deep'));
  apply(ruleControl(model(false).panel, 'resource', 'breath', -1));
  apply(ruleControl(model().panel, 'skill', 'surge'));
  assert.deepEqual(actor.system.resources, { water: 4, breath: 2 });
  assert.match(hero(), /data-control-id="deep" aria-pressed="true"/);
  assert.match(overview(), /先攻加值[\s\S]*<strong>7<\/strong>/);
});

test('package sheets keep native and held details distinct, including read-only and owner views', () => {
  const { actor, model, ruleset, apply } = fixture();
  apply(ruleset.actor.cardLibrary.preview(actor, tidePack).operation);
  const before = structuredClone(actor);
  const checks = renderRuleSheetTab({ ...model(), tab: 'checks', editable: true, interactive: true, gm: true });
  assert.match(checks, /潮技[\s\S]*涌浪[\s\S]*潮能 · 2[\s\S]*施展/);
  assert.equal(checks.match(/data-sheet-detail="skills"/g).length, 5);
  assert.equal(checks.match(/data-sheet-detail="held"/g).length, 6);
  assert.match(checks, /data-sheet-rule-card-new="text"/);
  assert.match(renderRuleSheetTab({ ...model(), tab: 'features' }), /顺流[\s\S]*data-sheet-detail="passives"/);
  const player = renderRuleSheetTab({ ...model(false), tab: 'checks', interactive: true, gm: false });
  assert.match(player, /涌浪[\s\S]*data-sheet-detail="held"/);
  assert.doesNotMatch(player, /data-sheet-control="skill"|data-sheet-change|data-sheet-rule-card-new/);
  assert.doesNotMatch(renderModernSheetHero({ ...model(false), runtimeAllowed: false }), /data-sheet-control/);
  assert.deepEqual(actor, before);
});

test('text-only fallback from an old package keeps its original presentation and does not invent controls', () => {
  const { model } = fixture(minimalRuleset, null);
  const sheet = model();
  assert.deepEqual(sheet.panel.tabs.map(tab => tab.id), ['overview']);
  assert.match(renderRuleSheetTab({ ...sheet, tab: 'overview' }), /entity-description">0<\/p>/);
  assert.doesNotMatch(renderModernSheetHero({ ...sheet, runtimeAllowed: true }), /data-hero-hp|data-sheet-roll|data-sheet-control|角色升级/);
});

test('same-world actor and scene token tabs, package icons and labels follow the exact version on a round trip', () => {
  const a = fixture(), b = fixture({ ...tide, version: '2.0.0' },
    { layout: { ...tideUi.layout, aliases: { skills: '新潮 & <浪>' } } }, 'b');
  const saved = new Map(), calls = [];
  const api = {
    ruleset: a.ruleset,
    map: { getContainer: () => ({ ownerDocument: { defaultView: { localStorage: { getItem: key => saved.get(key) } } } }) },
    world: { get: () => ({ id: 'same', activeSceneId: 'scene' }) },
    getState: () => ({ preferences: { worldV2: { actors: [a.actor] } } }),
    tokens: { get: id => ({ id, actorId: 'pilot' }) },
    entities: { openActor: (_, tab) => calls.push(tab), openToken: (_, tab) => calls.push(tab) },
  };
  installActorSheetOpenPolicy(api);
  saved.set('rpgmap.ui.actor-sheets.v1.' + worldStorageId(api), JSON.stringify({ version: 1, windows: {
    [actorSheetWindowKey('pilot')]: { tab: 'checks' },
    [tokenSheetWindowKey('scene', 'token')]: { tab: 'features' },
  }}));
  for (const { ruleset, model, assetBase } of [a,b,a]) {
    api.ruleset = ruleset;
    api.entities.openActor('pilot');
    api.entities.openToken('token');
    const checks = renderRuleSheetTab({ ...model(), tab: 'checks' });
    assert.ok(checks.includes(assetBase + 'assets/wave.svg'));
    if (ruleset === b.ruleset) assert.match(checks, /新潮 &amp; &lt;浪&gt;/);
    else assert.doesNotMatch(checks, /新潮/);
  }
  assert.deepEqual(calls, ['checks', 'features', 'overview', 'overview', 'checks', 'features']);
  assert.throws(() => buildRadarAxes(a.actor, {}, { rulesetId: 'pf1e@9.9.9' }), /Unknown ruleset/);
});

test('closing the world while the lazy entity tools load prevents stale subscriptions and deliveries', async () => {
  const listeners = new Map(), pending = Promise.withResolvers(), deliveries = [];
  const api = {
    getState: () => ({ preferences: { worldV2: { id: 'original', activeSceneId: 'scene' } } }),
    on(type, fn) { listeners.set(type, fn); return () => listeners.delete(type); },
    handoutsPanel: { show: item => deliveries.push(item) },
    audioEngine: { applySync: item => deliveries.push(item) },
  };
  installSceneMedia(api, () => pending.promise);
  const late = ['handout:push', 'audio:sync'].map(type => listeners.get(type)({ detail: { sceneId: 'scene' } }));
  listeners.get('app:destroy')();
  pending.resolve();
  await Promise.all(late);
  assert.deepEqual(deliveries, []);
  assert.equal(listeners.size, 0);
});
