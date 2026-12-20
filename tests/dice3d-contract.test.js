import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_DICE_PRESETS,
  SYSTEM_DEFAULT_DICE_APPEARANCE,
  resolveDiceAppearance,
} from '../src/contracts/dice3d.js';
import {
  EXCHANGE_KINDS,
  EXCHANGE_SCHEMA_VERSION,
  detectExchangeEnvelopeKind,
  exportDicePresetJson,
  parseDicePresetJson,
} from '../src/content/exchange-format.js';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';

test('prepareUiConfig normalizes optional declarative ui.dice for rulesets without hardcoding', () => {
  // Ruleset without ui.dice falls back cleanly
  const minimal = prepareRuleset({ id: 'minimal-test', title: 'Minimal', version: '1.0.0' });
  assert.equal(minimal.ui.dice.defaultPresetId, null);
  assert.deepEqual(minimal.ui.dice.rollKindColors, {});
  assert.deepEqual(minimal.ui.dice.damageTypeColors, {});

  // Built-in PF1e and Infinite Horror rulesets expose declarative ui.dice
  assert.equal(pf1eRuleset.ui.dice.defaultPresetId, 'emerald-mithril');
  assert.ok(pf1eRuleset.ui.dice.rollKindColors.attack?.bodyColor);
  assert.ok(pf1eRuleset.ui.dice.damageTypeColors.fire?.bodyColor);

  assert.equal(infiniteHorrorRuleset.ui.dice.defaultPresetId, 'crimson-obsidian');
  assert.ok(infiniteHorrorRuleset.ui.dice.rollKindColors.pool?.bodyColor);
  assert.ok(infiniteHorrorRuleset.ui.dice.damageTypeColors.aggravated?.bodyColor);
});

test('resolveDiceAppearance enforces 4-layer inheritance priority and overrideOthers switch', () => {
  // Layer 1: System default
  const layer1 = resolveDiceAppearance({});
  assert.equal(layer1.presetId, SYSTEM_DEFAULT_DICE_APPEARANCE.id);
  assert.equal(layer1.sourceLayer, 'system');

  // Layer 2: Ruleset ui.dice (defaultPresetId -> rollKindColors -> damageTypeColors)
  const layer2Default = resolveDiceAppearance({ rulesetDiceUi: pf1eRuleset.ui.dice });
  assert.equal(layer2Default.presetId, 'emerald-mithril');
  assert.equal(layer2Default.sourceLayer, 'ruleset');

  const layer2Fire = resolveDiceAppearance({
    rulesetDiceUi: pf1eRuleset.ui.dice,
    rollContext: { rollKind: 'damage', damageType: 'fire' },
  });
  assert.equal(layer2Fire.material.bodyColor, pf1eRuleset.ui.dice.damageTypeColors.fire.bodyColor);
  assert.equal(layer2Fire.sourceLayer, 'ruleset');

  // Layer 3: Actor prototypeToken.dicePresetId overrides ruleset ui.dice
  const layer3 = resolveDiceAppearance({
    rulesetDiceUi: pf1eRuleset.ui.dice,
    actorDicePresetId: 'abyssal-starlight',
    rollContext: { rollKind: 'damage', damageType: 'fire', isOwnRoll: false },
  });
  assert.equal(layer3.presetId, 'abyssal-starlight');
  assert.equal(layer3.material.bodyColor, BUILTIN_DICE_PRESETS['abyssal-starlight'].material.bodyColor);
  assert.equal(layer3.sourceLayer, 'actor');

  // Layer 4: User local pref applies on own roll, does NOT override others when overrideOthers=false
  const userPref = {
    presetId: 'crimson-obsidian',
    customPreset: null,
    overrideOthers: false,
  };
  const ownRoll = resolveDiceAppearance({
    rulesetDiceUi: pf1eRuleset.ui.dice,
    actorDicePresetId: 'abyssal-starlight',
    userLocalPref: userPref,
    rollContext: { isOwnRoll: true },
  });
  assert.equal(ownRoll.presetId, 'crimson-obsidian');
  assert.equal(ownRoll.sourceLayer, 'user');

  const otherRollNoOverride = resolveDiceAppearance({
    rulesetDiceUi: pf1eRuleset.ui.dice,
    actorDicePresetId: 'abyssal-starlight',
    userLocalPref: userPref,
    rollContext: { isOwnRoll: false },
  });
  assert.equal(otherRollNoOverride.presetId, 'abyssal-starlight');
  assert.equal(otherRollNoOverride.sourceLayer, 'actor');

  // When overrideOthers=true, Layer 4 overrides other players' actor/ruleset skins too
  const otherRollWithOverride = resolveDiceAppearance({
    rulesetDiceUi: pf1eRuleset.ui.dice,
    actorDicePresetId: 'abyssal-starlight',
    userLocalPref: { ...userPref, overrideOthers: true },
    rollContext: { isOwnRoll: false },
  });
  assert.equal(otherRollWithOverride.presetId, 'crimson-obsidian');
  assert.equal(otherRollWithOverride.sourceLayer, 'user');
});

test('dice-preset JSON export/parse validates schemaVersion=1, material, safe SVG, and proceduralFallback', () => {
  assert.equal(EXCHANGE_SCHEMA_VERSION, 1);
  assert.ok(EXCHANGE_KINDS.includes('dice-preset'));

  const validPreset = {
    id: 'custom-star-forge',
    name: '星铸秘银',
    tier: 'procedural',
    material: {
      type: 'metallic',
      bodyColor: '#0f172a',
      labelColor: '#fef08a',
      edgeColor: '#38bdf8',
      roughness: 0.25,
      metalness: 0.62,
    },
    font: 'Georgia, serif',
    faces: {
      d20: {
        '20': { text: '★' },
        '1': { svg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#ef4444"/></svg>' },
      },
    },
    proceduralFallback: {
      material: {
        type: 'metallic',
        bodyColor: '#0f172a',
        labelColor: '#fef08a',
        edgeColor: '#38bdf8',
        roughness: 0.25,
        metalness: 0.62,
      },
      font: 'Georgia, serif',
      faces: { d20: { '20': { text: '★' } } },
    },
  };

  const exported = exportDicePresetJson(validPreset, { exportedAt: '2026-12-19T12:00:00.000Z' });
  assert.equal(exported.schemaVersion, 1);
  assert.equal(exported.kind, 'dice-preset');
  assert.equal(detectExchangeEnvelopeKind(JSON.stringify(exported)), 'dice-preset');

  const parsed = parseDicePresetJson(JSON.stringify(exported));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.preset, validPreset);

  // Round-trip consistency
  const reExported = exportDicePresetJson(parsed.preset, { exportedAt: exported.exportedAt });
  assert.deepEqual(reExported, exported);

  // Rejects missing proceduralFallback
  const noFallback = structuredClone(exported);
  delete noFallback.preset.proceduralFallback;
  const noFbRes = parseDicePresetJson(noFallback);
  assert.equal(noFbRes.ok, false);
  assert.equal(noFbRes.code, 'missing_procedural_fallback');

  // Rejects invalid tier
  const badTier = structuredClone(exported);
  badTier.preset.tier = 'shader-v9';
  const badTierRes = parseDicePresetJson(badTier);
  assert.equal(badTierRes.ok, false);
  assert.equal(badTierRes.code, 'invalid_tier');

  // Rejects unsafe SVG with script / event handler
  const unsafeSvg = structuredClone(exported);
  unsafeSvg.preset.faces.d20['1'] = { svg: '<svg><script>alert(1)</script></svg>' };
  const unsafeRes = parseDicePresetJson(unsafeSvg);
  assert.equal(unsafeRes.ok, false);
  assert.equal(unsafeRes.code, 'unsafe_face_svg');

  // Rejects out-of-range roughness
  const badRough = structuredClone(exported);
  badRough.preset.material.roughness = 1.5;
  const badRoughRes = parseDicePresetJson(badRough);
  assert.equal(badRoughRes.ok, false);
  assert.equal(badRoughRes.code, 'invalid_material_roughness');
});
