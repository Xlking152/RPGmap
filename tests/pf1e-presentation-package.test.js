import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildRulesetPackage } from '../scripts/build-ruleset.mjs';
import { inspectRulesetArchive } from '../deployment/local-server/ruleset-manifest.mjs';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { pf1eRuleset as source } from '../src/rulesets/pf1e/index.js';
import * as view from '../src/entities/sheet/modern-tabs.js';
import { parseActorSheets } from '../src/entities/xlsx-importer.js';
import { spellControls, spellPayload } from '../src/actions/ui/spell-aim.js';
import { renderCastDialogHtml } from '../src/actions/ui/cast-dialog.js';
import { openLevelUpWizard } from '../src/ui/level-up-wizard.js';
import { resolveHotbarSlots } from '../src/ui/action-hotbar.js';
import { spellGlyph } from '../src/ui/spell-glyphs.js';

// Fixed phase-four fixture. Only the sprite's base URL and formatting whitespace
// vary between source, standalone file and fingerprinted HTTP assets.
const expected = 'd92167a61795bb0056fe08e7fff9df31ed40fe6d0bbc64e0e808127cdf4c9f87';

function sheetModel(ruleset) {
  const projection = {};
  const clean = html => html.replaceAll(/href="[^"]*#spell-/g, 'href="#spell-').replaceAll(/\s+/gu, ' ').trim();
  for (const preset of ruleset.actor.templates.presets) {
    const actor = ruleset.actor.templates.createFromPreset(preset.id, { id: 'fixture' });
    const copied = structuredClone(actor);
    const derived = ruleset.actor.derive(actor);
    const props = { actor, derived, ruleset, editable:true, runtimeInteractive:true, canManage:true, editingClass:{},
      sheetContext: { editable:true, isGm:true }, editingFeature:{}, editingItem:{} };
    const screens = [
      view.renderModernSheetHero, view.renderModernOverviewTab, view.renderModernChecksTab,
      view.renderModernInventoryTab, view.renderModernFeaturesTab, view.renderSpellSlotsStrip,
    ].map(render => clean(render(props)));
    screens.push(clean(view.renderSpellSlotsStrip({ ...props, editable:false })));
    projection[preset.id] = { screens, slots:resolveHotbarSlots(actor, { ruleset }).map(s => [s.action?.id, s.costBadge]),
      stats:[actor.system.identity.level, derived.defense.ac, derived.combat.initiative] };
    assert.deepEqual(actor, copied, 'previews and renderers may not modify characters');
  }
  projection.attacks = ['pf1e-longsword', 'pf1e-longbow'].map(id => {
    const action = ruleset.actions.presets.find(row => row.id === id);
    return clean(renderCastDialogHtml({ ruleset, action, canVital:true, weaponDamageTypes:['切割','穿刺'] }));
  });
  const sheet = data => ({ cells: new Map(Object.entries(data)), images: [] });
  const parsed = parseActorSheets({
    mainStats: sheet({ A1:'职业', B1:'牧师', A2:'等级', B2:3, A3:'护甲加值', B3:4 }),
    features: sheet({ A1:'背景特性', B1:'效果', A2:'应变者', B2:'自由文字' }),
    spells: sheet({ A1:'1环', B1:2, A2:'法术名', B2:'环', C2:'说明', A3:'治疗轻伤', B3:1, C3:'999d100' }),
  }, { ruleset });
  const actor = ruleset.actor.createFromImport(parsed);
  const source = actor.system.spellcasting.sources[0];
  projection.imported = [source.id, source.ability, source.spellSlots[1].max, source.spellbook,
    ruleset.actor.derive(actor).combat.initiative];
  return projection;
}

test('the independent PF1e package preserves 12 sheets, hotbar costs, attack dialogs and spreadsheet imports', async () => {
  const { bytes } = await buildRulesetPackage(source);
  const { files, manifest, fingerprint, resources } = inspectRulesetArchive(bytes);
  const { default: module } = await import('data:text/javascript;base64,' + Buffer.from(files.get(manifest.entry)).toString('base64'));
  const assetBase = '/api/packages/rulesets/' + source.id + '/' + source.version + '/content/' + fingerprint + '/files/';
  const installed = prepareRuleset({ ...module, metadata:{ ...module.metadata, packageFingerprint:fingerprint, resources, assetBase } });
  assert.notEqual(installed.presentation.openLevelUpWizard, source.presentation.openLevelUpWizard);
  assert.notEqual(installed.presentation.renderCastingList, source.presentation.renderCastingList);
  const control = sheetModel(source);
  assert.deepEqual(control.imported, ['cleric', 'wis', 2, [], 2]);
  assert.equal(createHash('sha256').update(JSON.stringify(control)).digest('hex'), expected);
  assert.deepEqual(sheetModel(installed), control);

  const session = { action:{ id:'probe', targeting:{ mode:'circle' } }, locked:true, casterToken:{ id:'w' },
    targetPoint:{ x:3, y:5 }, headingDeg:0, spell:{ sceneId:'s', terrainEnabled:true, areaId:'gm-only' } };
  const aim = installed.presentation.spellAim;
  assert.ok(aim.click(session, { closest: selector => selector.includes('[data-pin-meteor]') }));
  assert.ok(aim.change(session, {}, { matches: selector => selector === '[data-meteor-direct]', value:'target' }));
  const request = spellPayload(session, false, true, installed);
  assert.deepEqual(request.meteors, [session.targetPoint, ...Array(3).fill({ tokenId:'target' })]);
  assert.equal(request.terrainEnabled, undefined);
  assert.equal(request.areaId, undefined);
  const html = spellControls({ ruleset: installed }, session, { hitTokens:[], meteors:request.meteors }, { canConfirm:true });
  assert.match(html, /data-meteor-direct/);
  assert.match(html, /已固定 1\/4/);

  const indexed = { id:'probe', name:'<投射>', spellLevels:{ 观测员:2 }, spellGlyph:48 };
  installed.catalogue.registerSpells([indexed]);
  assert.deepEqual(installed.presentation.spellFilters().classes, ['观测员']);
  assert.equal(source.presentation.spellFilters().classes.includes('观测员'), false);
  const glyph = spellGlyph(indexed, 32, installed);
  assert.ok(files.has(resources.spellGlyphs));
  assert.ok(glyph.includes(assetBase + resources.spellGlyphs + '#spell-48'));
  assert.match(glyph, /&lt;投射&gt;/);
  assert.equal(spellGlyph(indexed, 32, source), '');
  installed.catalogue.registerSpells([]);
  assert.equal(spellGlyph(indexed, 32, installed), '');
});

test('a matching id without presentation hooks cannot borrow source forms, modifiers or icons', async () => {
  const ruleset = prepareRuleset({ ...source, presentation:{} });
  const actor = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id:'fixture' });
  const derived = ruleset.actor.derive(actor);
  assert.equal(view.renderSpellSlotsStrip({ ruleset, actor, derived }), '');
  assert.equal(spellGlyph({ id:'pf1e-shield' }, 32, ruleset), '');
  assert.equal(await openLevelUpWizard({ ruleset, actor }), null);
  const action = source.actions.presets.find(item => item.id === 'pf1e-longsword');
  assert.doesNotMatch(renderCastDialogHtml({ action, ruleset }), /name="powerAttack"/);
  const forged = { presentation:{ spellAim:{ options:() => ({ sceneId:'other', targetIds:['other'],
    areaId:'private', terrainEnabled:true, includeAllies:true }) } } };
  const request = spellPayload({ spell:{ sceneId:'s' }, casterToken:{ id:'a' },
    action:{ id:'probe', targeting:{ mode:'self' } } }, false, true, forged);
  assert.deepEqual(request, { sceneId:'s', casterTokenId:'a', spellId:'probe' });
});

test('closing a world while the career catalogue loads cannot reopen its wizard', async t => {
  const lifetime = new AbortController();
  const actor = source.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id:'fixture' });
  const request = t.mock.method(globalThis, 'fetch', (_, { signal }) =>
    new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  const pending = openLevelUpWizard({ actor, ruleset:source, signal:lifetime.signal,
    documentNode: { body: {}, createElement: () => assert.fail('late wizard') } });
  assert.equal(request.mock.callCount(), 1);
  lifetime.abort();
  assert.equal(await pending, null);
});
