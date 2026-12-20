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
import { INFINITE_HORROR_ACTION_PRESETS } from '../src/rulesets/infinite-horror/actions.js';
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
  assert.match(aimingSrc, /import \{[^}]*\bisAlly\b[^}]*\} from '\.\.\/targeting\.js'/);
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
