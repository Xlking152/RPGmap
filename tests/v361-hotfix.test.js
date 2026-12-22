import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  defaultDispositionForActorType,
  normalizeActorClassification,
  normalizeDisposition,
  resolveActorDisposition,
} from '../src/actor/classification.js';
import { isAlly, resolveActionTargets } from '../src/actions/targeting.js';
import { renderActionEditorHtml } from '../src/actions/ui/editor-modal.js';
import { classifyNewImportedActor } from '../src/entities/sheet-renderer.js';
import { PF1E_ACTION_PRESETS } from '../src/rulesets/pf1e/actions.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { INFINITE_HORROR_ACTION_PRESETS } from '../src/rulesets/infinite-horror/actions.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import {
  BUILTIN_ICONS,
  inferSemanticIconKey,
  renderBuiltinIconSvg,
} from '../src/ui/icon-catalog.js';
import {
  buildCombatHudSlots,
  resolvePrimaryWeaponAction,
} from '../src/ui/combat-hud.js';
import {
  consumeCasterResourceInState,
  inspectActionResourceCost,
  refundCasterResourceInState,
} from '../src/actions/resolution.js';
import { renderCastDialogHtml } from '../src/actions/ui/cast-dialog.js';
import { renderCompendiumHtml, renderCampaignDirectoryHtml } from '../src/ui/campaign-directory.js';
import { CompendiumStore, resolveDefaultBuiltinCompendiumsDir } from '../deployment/local-server/compendium-store.mjs';
import { assertDesktopPayloadPath } from '../scripts/verify-desktop-package.mjs';
import { releaseMapFor } from '../scripts/release-map.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('v3.6.1 hides legacy .selected-token-summary when combat HUD is active', async () => {
  const hudCss = await readFile(path.join(root, 'src', 'ui', 'combat-hud.css'), 'utf8');
  assert.match(hudCss, /body\[data-combat-hud-active="true"\]\s+\.selected-token-summary\s*\{\s*display:\s*none\s*!important;/);
  const tokenLayer = await readFile(path.join(root, 'src', 'render', 'token-layer.js'), 'utf8');
  assert.match(tokenLayer, /isCombatHudActive/);
  assert.match(tokenLayer, /rpg:combat-hud-layout/);
});

test('actor classification defaults disposition by type and allows explicit override', () => {
  assert.equal(defaultDispositionForActorType('pc'), 'friendly');
  assert.equal(defaultDispositionForActorType('summon'), 'friendly');
  assert.equal(defaultDispositionForActorType('npc'), 'neutral');
  assert.equal(defaultDispositionForActorType('monster'), 'hostile');
  assert.equal(normalizeDisposition('hostile', 'pc'), 'hostile');
  assert.equal(normalizeDisposition('invalid', 'monster'), 'hostile');

  const cls = normalizeActorClassification({ type: 'npc', disposition: 'friendly' });
  assert.equal(cls.type, 'npc');
  assert.equal(cls.disposition, 'friendly');

  const imported = classifyNewImportedActor({ id: 'a1', name: '警卫' }, 'npc', 'hostile');
  assert.equal(imported.type, 'npc');
  assert.equal(imported.disposition, 'hostile');
  assert.equal(resolveActorDisposition({ type: 'npc', disposition: 'friendly' }, { disposition: 'hostile' }), 'hostile');
});

test('isAlly prioritizes disposition over partyId and protects allies in resolveActionTargets', () => {
  const pc = { id: 'a-pc', type: 'pc', partyId: 'p1', disposition: 'friendly' };
  const summon = { id: 'a-sum', type: 'summon', partyId: null, disposition: 'friendly' };
  const npcNeutral = { id: 'a-npc', type: 'npc', partyId: null, disposition: 'neutral' };
  const npcAlly = { id: 'a-npc-ally', type: 'npc', partyId: null, disposition: 'friendly' };
  const traitorPc = { id: 'a-traitor', type: 'pc', partyId: 'p1', disposition: 'hostile' };
  const monster = { id: 'a-mon', type: 'monster', partyId: null, disposition: 'hostile' };

  assert.equal(isAlly(pc, summon), true);
  assert.equal(isAlly(pc, npcAlly), true);
  assert.equal(isAlly(pc, npcNeutral), false);
  assert.equal(isAlly(pc, monster), false);
  assert.equal(isAlly(pc, traitorPc), false, 'explicit hostile disposition overrides shared partyId');

  // Token-level disposition override takes precedence for unlinked instances
  assert.equal(isAlly(pc, npcNeutral, { id: 't1' }, { id: 't2', disposition: 'friendly' }), true);
  assert.equal(isAlly(pc, summon, { id: 't1' }, { id: 't2', disposition: 'hostile' }), false);

  const scene = {
    tokens: [
      { id: 't-pc', actorId: pc.id, placement: 'map', x: 0, y: 0 },
      { id: 't-sum', actorId: summon.id, placement: 'map', x: 1, y: 0 },
      { id: 't-mon', actorId: monster.id, placement: 'map', x: 2, y: 0 },
    ],
  };
  const actorsById = new Map([[pc.id, pc], [summon.id, summon], [monster.id, monster]]);
  const noFriendlyFire = resolveActionTargets({
    action: { id: 'fb', name: '火球', targeting: { mode: 'circle', sizeMeters: 10, includeAllies: false, includeSelf: false } },
    casterToken: scene.tokens[0],
    casterActor: pc,
    targetPoint: { x: 1, y: 0 },
    scene,
    actorsById,
  });
  assert.deepEqual(noFriendlyFire.targetIds, ['t-mon']);

  const withFriendlyFire = resolveActionTargets({
    action: { id: 'fb', name: '火球', targeting: { mode: 'circle', sizeMeters: 10, includeAllies: true, includeSelf: false } },
    casterToken: scene.tokens[0],
    casterActor: pc,
    targetPoint: { x: 1, y: 0 },
    scene,
    actorsById,
  });
  assert.deepEqual(withFriendlyFire.targetIds.sort(), ['t-mon', 't-sum']);
});

test('action editor modal and aiming confirm bar both expose friendly fire toggle', async () => {
  const editorHtml = renderActionEditorHtml({
    id: 'fireball',
    name: '火球术',
    targeting: { mode: 'circle', sizeMeters: 6, includeAllies: true, includeSelf: false },
  });
  assert.match(editorHtml, /允许友伤 \/ 包含友军/);
  assert.match(editorHtml, /name="includeAllies"[^>]*checked/);

  const aimingSrc = await readFile(path.join(root, 'src', 'actions', 'ui', 'aiming-controller.js'), 'utf8');
  assert.match(aimingSrc, /data-aim-toggle-allies/);
  assert.match(aimingSrc, /友伤：/);
  assert.match(aimingSrc, /import \{[^}]*\bresolveActionTargets\b[^}]*\} from '\.\.\/targeting\.js'/);
  assert.doesNotMatch(aimingSrc, /function isSameAlly/);
  assert.match(aimingSrc, /preferInlineAction: active\.allyOverridden === true/);
});

test('builtin compendium store loads PF1e/IH packs with sem icons without overwriting user packs', async () => {
  const tempUserDir = await mkdtemp(path.join(tmpdir(), 'rpgmap-comp-user-'));
  try {
    const store = new CompendiumStore({
      userDir: tempUserDir,
      builtinDir: path.join(root, 'packs'),
    });
    await store.initialize();
    const pfPacks = await store.listPacks('pf1e');
    assert.ok(pfPacks.length >= 8);
    assert.ok(pfPacks.some(p => p.packId === 'pf1e-starter-classes' && p.source === 'builtin'));
    assert.ok(pfPacks.some(p => p.packId === 'pf1e-starter-archetypes' && p.source === 'builtin'));

    const ihPacks = await store.listPacks('infinite-horror');
    assert.ok(ihPacks.length >= 5);

    const search = await store.search({ rulesetId: 'pf1e', category: 'spells', q: '火球' });
    assert.ok(search.items.length >= 1);
    assert.match(search.items[0].icon || '', /^sem:/);

    // User pack overrides same packId without touching builtin dir
    const userPfDir = path.join(tempUserDir, 'pf1e');
    await mkdir(userPfDir, { recursive: true });
    await writeFile(path.join(userPfDir, 'custom.json'), JSON.stringify({
      schemaVersion: 1,
      kind: 'compendium-pack',
      rulesetId: 'pf1e',
      packId: 'pf1e-user-custom',
      name: '用户自定义包',
      category: 'actions',
      version: '1.0.0',
      items: [{ id: 'u-1', name: '自创斩击', category: 'attack' }],
    }), 'utf8');
    const merged = await store.listPacks('pf1e');
    assert.ok(merged.some(p => p.packId === 'pf1e-user-custom' && p.source === 'user'));
    assert.ok(merged.some(p => p.packId === 'pf1e-starter-classes' && p.source === 'builtin'));

    const envOverride = resolveDefaultBuiltinCompendiumsDir({ RPGMAP_BUNDLED_COMPENDIUM_DIR: path.join(root, 'packs') });
    assert.equal(envOverride, path.resolve(path.join(root, 'packs')));
  } finally {
    await rm(tempUserDir, { recursive: true, force: true });
  }
});

test('ruleset action presets carry sem:* icons and directory cards render icon badges', () => {
  for (const act of PF1E_ACTION_PRESETS) {
    assert.match(act.icon || '', /^sem:/, `PF1e action ${act.id} missing sem:* icon`);
  }
  for (const act of INFINITE_HORROR_ACTION_PRESETS) {
    assert.match(act.icon || '', /^sem:/, `IH action ${act.id} missing sem:* icon`);
  }
  const compHtml = renderCompendiumHtml({
    categories: [
      { id: 'rule-actions', label: '规则动作', icon: 'book-open', totalCount: 1, items: [{ id: 'old-act', name: '旧斩击', category: 'attack' }] },
      { id: 'pack-items', label: '物品', icon: 'package', totalCount: 1, items: [{ id: 'old-item', name: '药水' }] },
      { id: 'pack-features', label: '专长', icon: 'sparkles', totalCount: 1, items: [{ id: 'old-feat', name: '猛力' }] },
    ],
  });
  assert.equal((compHtml.match(/class="rpg-slot /g) || []).length, 3);

  const worldHtml = renderCampaignDirectoryHtml({
    categories: [
      { id: 'action', label: '动作', icon: 'sparkles', totalCount: 1, subfolders: [], rootItems: [{ id: 'a-old', name: '旧法术', category: 'spell' }] },
    ],
  });
  assert.match(worldHtml, /class="rpg-slot /);
});

test('desktop payload whitelist accepts bundled-compendium JSON packs and pins release-map 3.6.1', () => {
  assert.doesNotThrow(() => assertDesktopPayloadPath('resources/bundled-compendium/pf1e/classes.json'));
  assert.doesNotThrow(() => assertDesktopPayloadPath('resources/bundled-compendium/infinite-horror/actions.json'));
  assert.throws(() => assertDesktopPayloadPath('resources/bundled-compendium/pf1e/runtime.svg'));
  assert.throws(() => assertDesktopPayloadPath('resources/bundled-compendium/../escape.json'));
  assert.throws(() => assertDesktopPayloadPath('resources/bundled-compendium/pf1e/nested/classes.json'));

  const mapped = releaseMapFor('3.6.1');
  assert.equal(mapped.version, '1.1.5');
  assert.equal(mapped.filename, 'Lanzhou-1.1.5.rpgmap');
});

test('granular weapon SVG icons exist, render, and infer accurately for all 8 weapon classes', async () => {
  const cases = [
    ['巨剑', 'attack', 'sem:combat.melee.greatsword', 'greatsword'],
    ['双手重剑', 'weapon', 'sem:item.weapon.greatsword', 'greatsword'],
    ['太刀', 'attack', 'sem:combat.melee.katana', 'katana'],
    ['武士刀', 'weapon', 'sem:item.weapon.katana', 'katana'],
    ['匕首', 'attack', 'sem:combat.melee.dagger', 'dagger'],
    ['短剑', 'weapon', 'sem:item.weapon.dagger', 'dagger'],
    ['长枪', 'attack', 'sem:combat.melee.spear', 'spear'],
    ['战戟', 'weapon', 'sem:item.weapon.spear', 'spear'],
    ['重弩', 'attack', 'sem:combat.ranged.crossbow', 'crossbow'],
    ['crossbow', 'weapon', 'sem:item.weapon.crossbow', 'crossbow'],
    ['法杖', 'attack', 'sem:combat.melee.staff', 'staff'],
    ['木杖', 'weapon', 'sem:item.weapon.staff', 'staff'],
    ['手枪', 'weapon', 'sem:scifi.weapon.pistol', 'pistol'],
    ['左轮', 'attack', 'sem:scifi.weapon.pistol', 'pistol'],
    ['突击步枪', 'weapon', 'sem:scifi.weapon.rifle', 'rifle'],
    ['狙击枪', 'attack', 'sem:scifi.weapon.rifle', 'rifle'],
  ];
  for (const [name, category, expectedKey, builtinId] of cases) {
    assert.ok(Object.hasOwn(BUILTIN_ICONS, builtinId), `missing BUILTIN_ICONS.${builtinId}`);
    assert.equal(inferSemanticIconKey({ name, category }), expectedKey, `${name} (${category})`);
    const svg = renderBuiltinIconSvg(builtinId, { size: 18 });
    assert.match(svg, /^<svg /);
    assert.match(svg, /viewBox="0 0 24 24"/);
  }
  const gs = PF1E_ACTION_PRESETS.find(a => a.id === 'pf1e-greatsword');
  const dg = PF1E_ACTION_PRESETS.find(a => a.id === 'pf1e-dagger');
  assert.equal(gs.icon, 'sem:combat.melee.greatsword');
  assert.equal(dg.icon, 'sem:combat.melee.dagger');

  const packActions = JSON.parse(await readFile(path.join(root, 'packs', 'pf1e', 'actions.json'), 'utf8'));
  assert.equal(packActions.items.find(a => a.id === 'pf1e-greatsword').icon, 'sem:combat.melee.greatsword');
  assert.equal(packActions.items.find(a => a.id === 'pf1e-dagger').icon, 'sem:combat.melee.dagger');
  assert.equal(packActions.items.find(a => a.id === 'chm-weapon-短剑').icon, 'sem:combat.melee.dagger');
  assert.equal(packActions.items.find(a => a.id === 'chm-weapon-标枪').icon, 'sem:combat.melee.spear');
});

test('combat HUD slot 1 binds equipped primary weapon with staff and unarmed fallbacks', () => {
  const actor = {
    id: 'actor-archer',
    name: '弓手',
    type: 'pc',
    rulesetId: 'pf1e',
    system: {
      attributes: { str: 12, dex: 16, con: 10, int: 10, wis: 10, cha: 10 },
      inventory: [
        {
          id: 'w-bow', name: '复合长弓', category: 'weapon', quantity: 1, weight: 3, valueGp: 100, equipped: true, isPrimary: true,
          weapon: { damageFormula: '1d8+1', damageType: '穿刺', attackType: 'ranged', rangeMeters: 33, critThreatMin: 20, critMultiplier: 3, ammoName: '箭矢', ammoPerShot: 1 },
        },
        { id: 'w-staff', name: '老橡木杖', category: 'weapon', quantity: 1, weight: 4, valueGp: 0, equipped: true, isPrimary: false },
        { id: 'ammo-arrow', name: '箭矢', category: 'ammo', quantity: 5, weight: 0.15, valueGp: 0.05, equipped: false },
      ],
    },
  };

  // Equipped primary bow -> slot 1 with ammo badge 5
  const gridBow = buildCombatHudSlots({ actor, ruleset: pf1eRuleset, itemsBySource: { actions: [] } });
  assert.equal(gridBow.slots[0].label, '复合长弓');
  assert.equal(gridBow.slots[0].damageFormula, '1d8+1');
  assert.equal(gridBow.slots[0].ammoBadge.text, '5');
  assert.equal(gridBow.slots[0].ammoBadge.insufficient, false);

  // Unequip bow -> falls back to equipped staff (1d6 钝击)
  actor.system.inventory[0].equipped = false;
  const staffAction = resolvePrimaryWeaponAction(actor, { ruleset: pf1eRuleset });
  assert.equal(staffAction.name, '老橡木杖');
  assert.equal(staffAction.effects.damage[0].formula, '1d6');
  assert.equal(staffAction.effects.damage[0].damageType, '钝击');
  assert.equal(staffAction.icon, 'sem:combat.melee.staff');

  // Unequip staff too -> falls back to ruleset default unarmed strike
  actor.system.inventory[1].equipped = false;
  const unarmed = resolvePrimaryWeaponAction(actor, { ruleset: pf1eRuleset });
  assert.equal(unarmed.id, 'pf1e-unarmed-strike');
  assert.equal(unarmed.effects.damage[0].formula, '1d3+@abilities.str.mod');

  // Infinite Horror unarmed fallback comes from ruleset config (no hardcoded ruleset id in UI)
  const ihUnarmed = resolvePrimaryWeaponAction({ id: 'ih-1', system: { inventory: [] } }, { ruleset: infiniteHorrorRuleset });
  assert.equal(ihUnarmed.id, 'ih-unarmed-strike');
});

test('ammo consumption deducts perShot, updates encumbrance, blocks zero ammo, and honors infinite ammo modes', () => {
  const makeState = ({ ammoQty = 4, infiniteAmmoGlobal = false, infiniteWeapon = false, perShot = 3 } = {}) => ({
    preferences: {
      worldV2: {
        schemaVersion: 4,
        activeSceneId: 's1',
        settings: infiniteAmmoGlobal ? { infiniteAmmo: true } : {},
        actors: [{
          id: 'a-gun',
          name: '突击手',
          type: 'pc',
          rulesetId: 'pf1e',
          system: {
            attributes: { str: 14, dex: 14, con: 12, int: 10, wis: 10, cha: 10 },
            inventory: [
              {
                id: 'w-rifle', name: '突击步枪', category: 'weapon', quantity: 1, weight: 4, valueGp: 200, equipped: true, isPrimary: true,
                weapon: { damageFormula: '3d6', damageType: '穿刺', attackType: 'ranged', rangeMeters: 40, ammoItemId: 'ammo-556', ammoName: '5.56mm 子弹', ammoPerShot: perShot, ...(infiniteWeapon ? { infiniteAmmo: true } : {}) },
              },
              { id: 'ammo-556', name: '5.56mm 子弹', category: 'ammo', quantity: ammoQty, weight: 0.5, valueGp: 1, equipped: false },
            ],
          },
        }],
        scenes: [{ id: 's1', tokens: [{ id: 't-gun', actorId: 'a-gun', actorLink: true, name: '突击手', x: 10, y: 10 }] }],
        statusDefinitions: [],
      },
    },
  });

  // 1. 3-round burst deducts 3 ammo and drops encumbrance by 1.5 lb
  const s0 = makeState({ ammoQty: 4, perShot: 3 });
  const act = resolvePrimaryWeaponAction(s0.preferences.worldV2.actors[0], { ruleset: pf1eRuleset });
  const wBefore = pf1eRuleset.actor.derive(s0.preferences.worldV2.actors[0]).encumbrance.totalWeight;
  assert.equal(wBefore, 6); // 4 + 4 * 0.5

  const res1 = consumeCasterResourceInState(s0, { casterTokenId: 't-gun', action: act, ruleset: pf1eRuleset });
  assert.equal(res1.resourceConsumed.deducted, 3);
  const invAfter = res1.state.preferences.worldV2.actors[0].system.inventory;
  assert.equal(invAfter.find(i => i.id === 'ammo-556').quantity, 1);
  assert.equal(pf1eRuleset.actor.derive(res1.state.preferences.worldV2.actors[0]).encumbrance.totalWeight, 4.5);

  // 2. Trying another 3-round burst with 1 left throws insufficient_resource
  assert.throws(
    () => consumeCasterResourceInState(res1.state, { casterTokenId: 't-gun', action: act, ruleset: pf1eRuleset }),
    err => err.code === 'insufficient_resource',
  );

  // 3. Single shot (perShotOverride: 1) drains to 0 but keeps item entry for reload
  const res2 = consumeCasterResourceInState(res1.state, { casterTokenId: 't-gun', action: act, perShotOverride: 1, ruleset: pf1eRuleset });
  const ammoZero = res2.state.preferences.worldV2.actors[0].system.inventory.find(i => i.id === 'ammo-556');
  assert.ok(ammoZero);
  assert.equal(ammoZero.quantity, 0);

  // 4. Refund restores ammo quantity
  const refunded = refundCasterResourceInState(res2.state, res2.resourceConsumed, { ruleset: pf1eRuleset });
  assert.equal(refunded.refundAmount, 1);
  assert.equal(refunded.state.preferences.worldV2.actors[0].system.inventory.find(i => i.id === 'ammo-556').quantity, 1);

  // 5. Per-weapon infinite ammo bypasses block and skips deduction
  const sInfW = makeState({ ammoQty: 0, infiniteWeapon: true, perShot: 5 });
  const actInfW = resolvePrimaryWeaponAction(sInfW.preferences.worldV2.actors[0], { ruleset: pf1eRuleset });
  const checkInfW = inspectActionResourceCost(actInfW, sInfW.preferences.worldV2.actors[0], { ruleset: pf1eRuleset });
  assert.equal(checkInfW.infinite, true);
  assert.equal(checkInfW.sufficient, true);
  const resInfW = consumeCasterResourceInState(sInfW, { casterTokenId: 't-gun', action: actInfW, ruleset: pf1eRuleset });
  assert.equal(resInfW.resourceConsumed.infinite, true);
  assert.equal(resInfW.resourceConsumed.deducted, 0);

  // 6. Global world.settings.infiniteAmmo bypasses block and renders ∞ badge
  const sInfG = makeState({ ammoQty: 0, infiniteAmmoGlobal: true, perShot: 3 });
  const actInfG = resolvePrimaryWeaponAction(sInfG.preferences.worldV2.actors[0], { ruleset: pf1eRuleset, worldSettings: sInfG.preferences.worldV2.settings });
  const gridInf = buildCombatHudSlots({ actor: sInfG.preferences.worldV2.actors[0], ruleset: pf1eRuleset, worldSettings: sInfG.preferences.worldV2.settings });
  assert.equal(gridInf.slots[0].ammoBadge.text, '∞');
  const resInfG = consumeCasterResourceInState(sInfG, { casterTokenId: 't-gun', action: actInfG, ruleset: pf1eRuleset });
  assert.equal(resInfG.resourceConsumed.infinite, true);
  assert.equal(resInfG.resourceConsumed.deducted, 0);

  // 7. Cast dialog blocks non-GM on insufficient ammo and shows burst presets
  const blockedHtml = renderCastDialogHtml({
    action: act,
    casterName: '突击手',
    resourceInfo: inspectActionResourceCost(act, res2.state.preferences.worldV2.actors[0], { ruleset: pf1eRuleset }),
    isGm: false,
    canCastImmediate: true,
    immediateTargetCount: 1,
  });
  assert.match(blockedHtml, /3连发/);
  assert.match(blockedHtml, /data-cast-now disabled/);
  assert.match(blockedHtml, /data-cast-aim disabled/);
});
