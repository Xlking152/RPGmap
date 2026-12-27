import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { createDefaultPf1eActor as createPf1eActor, derivePf1eActor } from '../src/rulesets/pf1e/actor.js';
import { createInfiniteHorrorActorFromImport, deriveInfiniteHorrorActor } from '../src/rulesets/infinite-horror/actor.js';
import { buildRadarAxes, renderAbilityRadarSvg } from '../src/entities/sheet/radar-chart.js';
import { createSheetContext } from '../src/entities/sheet/permission.js';
import {
  renderModernSheetHero,
  renderPendingApprovalBar,
  renderModernOverviewTab,
  renderModernChecksTab,
  renderSpellSlotsStrip,
  renderModernInventoryTab,
  renderModernFeaturesTab,
  formatSpeedText,
} from '../src/entities/sheet/modern-tabs.js';
import { renderActorStatusSheet } from '../src/status/ui.js';

test('Phase C.7b Module 2: Pure SVG 6-axis radar chart supports PF1e dynamic scaling > 24 and Infinite Horror adaptive scaling', () => {
  const pfActor = createPf1eActor({ name: '大力士' });
  pfActor.system.attributes.str = 30;
  pfActor.system.inventory.push({
    id: 'belt-str',
    name: '+2 巨人力量腰带',
    category: 'magic',
    quantity: 1,
    weight: 1,
    equipped: true,
    modifiers: [{ target: 'abilities.str', value: 2, bonusType: 'enhancement', mode: 'add', label: '巨人力量腰带' }],
  });
  const pfDerived = derivePf1eActor(pfActor);
  const pfModel = buildRadarAxes(pfActor, pfDerived, { rulesetId: 'pf1e@1.0.0' });
  assert.equal(pfModel.kind, 'pf1e');
  assert.equal(pfModel.axes.length, 6);
  assert.equal(pfModel.scaleMax, 32); // 32 >= 30+2
  const pfSvg = renderAbilityRadarSvg(pfActor, pfDerived, { rulesetId: 'pf1e@1.0.0' });
  assert.match(pfSvg, /<svg[^>]*class="sheet-radar-svg"/);
  assert.match(pfSvg, /data-radar-scale="32"/);
  assert.match(pfSvg, /data-sheet-roll=/);
  assert.match(pfSvg, /力量/);
  assert.match(pfSvg, /巨人力量腰带/);

  const ihActor = createInfiniteHorrorActorFromImport({ identity: { name: '郑吒' } });
  const ihDerived = deriveInfiniteHorrorActor(ihActor);
  const ihModel = buildRadarAxes(ihActor, ihDerived, { rulesetId: 'infinite-horror@1.1.0' });
  assert.equal(ihModel.kind, 'infinite-horror');
  assert.equal(ihModel.axes.length, 6);
  assert.ok(ihModel.scaleMax >= 5);
  const ihSvg = renderAbilityRadarSvg(ihActor, ihDerived, { rulesetId: 'infinite-horror@1.1.0' });
  assert.match(ihSvg, /<svg[^>]*class="sheet-radar-svg"/);
  assert.match(ihSvg, /data-radar-kind="infinite-horror"/);
});

test('Phase C.7b Module 1: Hero header, 3-state permission pills, GM ownership button, ft/m speed & approval bar', () => {
  const pfActor = createPf1eActor({ name: '瓦莱罗斯' });
  pfActor.system.health.max = 24;
  pfActor.system.runtime.health.current = 18;
  pfActor.system.runtime.health.temp = 5;
  pfActor.system.runtime.health.nonlethal = 3;
  const pfDerived = derivePf1eActor(pfActor);

  assert.equal(formatSpeedText(30, 'ft'), '30 ft');
  assert.equal(formatSpeedText(30, 'm'), '9.1 m');

  const gmCtx = createSheetContext({ permissionLevel: 'gm', mode: 'edit', canRuntimeEdit: true, sheetEditMode: 'approval' });
  assert.equal(gmCtx.requiresApproval, false);
  const gmHero = renderModernSheetHero({
    actor: pfActor,
    derived: pfDerived,
    sheetContext: gmCtx,
    ruleset: pf1eRuleset,
    unit: 'm',
    canManageOwnership: true,
    runtimeAllowed: true,
  });
  assert.match(gmHero, /data-sheet-perm-pill="gm"/);
  assert.match(gmHero, /GM 直改/);
  assert.match(gmHero, /data-actor-ownership-open/);
  assert.match(gmHero, /归属权限/);
  assert.match(gmHero, /9\.1 m/);
  assert.match(gmHero, /data-sheet-show-health[^>]*PF1e HP/);
  assert.match(gmHero, /临时 \+5 · 非致命 3/);
  assert.doesNotMatch(gmHero, /data-hero-hp-mode|data-sheet-hp-(?:set|delta)/);

  const playerApprovalCtx = createSheetContext({ permissionLevel: 'owner', mode: 'edit', canRuntimeEdit: true, sheetEditMode: 'approval' });
  assert.equal(playerApprovalCtx.requiresApproval, true);
  assert.equal(playerApprovalCtx.editable, true);
  const playerHero = renderModernSheetHero({
    actor: pfActor,
    derived: pfDerived,
    sheetContext: playerApprovalCtx,
    ruleset: pf1eRuleset,
    unit: 'ft',
    canManageOwnership: false,
    runtimeAllowed: true,
  });
  assert.match(playerHero, /data-sheet-perm-pill="approval"/);
  assert.match(playerHero, /修改需 GM 审批/);
  assert.doesNotMatch(playerHero, /data-actor-ownership-open/);

  const approvalBar = renderPendingApprovalBar({ count: 2, summaryLines: ['修改 attributes.str 为 18', '新增技能：察觉'] });
  assert.match(approvalBar, /已暂存 2 项修改/);
  assert.match(approvalBar, /data-sheet-approval-submit/);
  assert.match(approvalBar, /data-sheet-approval-discard/);

  // Simple mode exposes only a health summary.
  const ihActor = createInfiniteHorrorActorFromImport({ identity: { name: '楚轩' } });
  const ihDerived = deriveInfiniteHorrorActor(ihActor);
  const ihHero = renderModernSheetHero({
    actor: ihActor,
    derived: ihDerived,
    sheetContext: gmCtx,
    sheetCapabilities: { hasVariants: true, canCycleVariants: true },
    sheetDescription: { variants: [{ id: 'base', label: '常态' }], currentVariantId: 'base' },
    ruleset: infiniteHorrorRuleset,
    runtimeAllowed: true,
  });
  assert.match(ihHero, /data-sheet-show-health[^>]*生命值/);
  assert.doesNotMatch(ihHero, /sheet-health-track|冲击 B|严重 L|恶性 A|非致命/);
  assert.match(ihHero, /data-form-select/);
});

test('Phase C.7b Module 3: Overview, Checks, Spell Slots, Inventory & Features tabs render full interactive UI', () => {
  const actor = createPf1eActor({ name: '梅里西尔' });
  actor.system.classes.push({ id: 'cls-rogue', name: '游荡者', level: 3, hitDie: 'd8', babBonus: 2, fortBonus: 1, refBonus: 3, willBonus: 1, modifiers: [] });
  actor.system.features.push({
    id: 'feat-init',
    category: 'feat',
    name: '精通先攻',
    enabled: true,
    description: '先攻 +4',
    modifiers: [{ target: 'combat.initiative', value: 4, bonusType: 'untyped', mode: 'add' }],
  });
  actor.system.inventory.push(
    { id: 'item-pot', name: '治疗轻伤药水', category: 'consumable', quantity: 2, weight: 0.1, valueGp: 50, equipped: false, modifiers: [] },
    { id: 'item-armor', name: '链甲衫', category: 'gear', quantity: 1, weight: 25, valueGp: 100, equipped: true, modifiers: [{ target: 'defense.ac', value: 4, bonusType: 'armor', mode: 'add' }] },
  );
  actor.system.spellcasting.casterLevel = 3;
  actor.system.spellcasting.spellSlots['1'] = { current: 2, max: 3 };
  actor.system.runtime.spellSlots['1'] = { current: 2, maxOverride: null };
  const derived = derivePf1eActor(actor);

  const overviewEdit = renderModernOverviewTab({ actor, derived, rulesetId: 'pf1e@1.0.0', editable: true, runtimeInteractive: true });
  assert.match(overviewEdit, /sheet-radar-svg/);
  assert.match(overviewEdit, /sheet-ability-grid/);
  assert.match(overviewEdit, /data-sheet-edit-field="attributes\.str"/);
  assert.match(overviewEdit, /data-sheet-edit-field="defense\.armorBonus"/);
  assert.match(overviewEdit, /data-sheet-tab="status"/);

  const checksEdit = renderModernChecksTab({ actor, derived, rulesetId: 'pf1e@1.0.0', editable: true, searchQuery: '' });
  assert.match(checksEdit, /data-sheet-skill-search/);
  assert.doesNotMatch(checksEdit, /data-sheet-skill-preset/);
  assert.match(checksEdit, /data-check-library/);
  assert.ok((checksEdit.match(/data-check-state=/g)||[]).length>=35);
  assert.match(checksEdit, /data-sheet-skill-add/);

  const spellStrip = renderSpellSlotsStrip({ actor, derived, rulesetId: 'pf1e@1.0.0', editable: false, runtimeInteractive: true });
  assert.match(spellStrip, /法术位 \(0–9 环\)/);
  assert.match(spellStrip, /2 \/ 3/);

  const invHtml = renderModernInventoryTab({
    actor,
    derived,
    rulesetId: 'pf1e@1.0.0',
    editable: true,
    runtimeInteractive: true,
    categoryFilter: 'all',
    editingItem: { id: '', name: '', category: 'gear', quantity: 1, weight: 0, valueGp: 0, equipped: false, modifiers: [] },
  });
  assert.match(invHtml, /sheet-encumbrance-track/);
  assert.match(invHtml, /data-sheet-item-consume="item-pot"/);
  assert.match(invHtml, /data-sheet-item-equip="item-armor"/);
  assert.doesNotMatch(invHtml, /data-sheet-item-preset/);
  assert.match(invHtml, /data-sheet-item-form/);
  assert.match(invHtml, /data-sheet-mod-add/);

  const featHtml = renderModernFeaturesTab({
    actor,
    derived,
    rulesetId: 'pf1e@1.0.0',
    editable: true,
    editingFeature: { id: '', name: '', category: 'feat', enabled: true, modifiers: [] },
  });
  assert.match(featHtml, /游荡者/);
  assert.match(featHtml, /精通先攻/);
  assert.match(featHtml, /先攻 \+4/);
  assert.doesNotMatch(featHtml, /data-sheet-feat-preset/);
  assert.match(featHtml, /data-sheet-feature-form/);
});

test('Phase C.7b Module 3.6: Status card wall renders explicit modifier tags, duration controls & quick library', () => {
  const definitions = [
    {
      id: 'bless',
      name: '祝福术',
      category: 'buff',
      scopes: ['actor'],
      maxStacks: 1,
      builtIn: true,
      changes: [{ target: 'combat.attack', mode: 'add', value: 1, bonusType: 'morale' }],
    },
    {
      id: 'mage-armor',
      name: '法师护甲',
      category: 'buff',
      scopes: ['actor'],
      maxStacks: 1,
      builtIn: true,
      changes: [{ target: 'defense.ac', mode: 'add', value: 4, bonusType: 'armor' }],
    },
  ];
  const api = {
    status: {
      getDefinitions: () => definitions,
      resolve: () => ({
        actorStatuses: [{
          definitionId: 'bless',
          label: '祝福术',
          category: 'buff',
          scope: 'actor',
          targetId: 'actor-1',
          stacks: 1,
          maxStacks: 1,
          enabled: true,
          duration: { unit: 'rounds', initial: 10, remaining: 8 },
        }],
        tokenStatuses: [],
        derivedStatuses: [],
      }),
    },
  };
  const html = renderActorStatusSheet({ api, actor: { id: 'actor-1', type: 'pc' }, tokens: [], canManage: true, canManageDefinitions: true });
  assert.match(html, /status-card-wall/);
  assert.match(html, /攻击 \+1（士气）/);
  assert.match(html, /AC \+4（护甲）/);
  assert.match(html, /data-status-action="duration-dec"/);
  assert.match(html, /data-status-action="duration-inc"/);
  assert.match(html, /data-status-quick-library/);
  assert.match(html, /data-status-action="quick-apply"/);
  assert.match(html, /data-status-lib-search/);
});

test('Phase C.7b integration: ui-live wires unified 6 tabs and player approval draft submission', () => {
  const uiLive = readFileSync(new URL('../src/entities/ui-live.js', import.meta.url), 'utf8');
  assert.match(uiLive, /\['overview', '概览'\]/);
  assert.match(uiLive, /\['checks', '技能与检定'\]/);
  assert.match(uiLive, /\['actions', '动作与法术'\]/);
  assert.match(uiLive, /\['inventory', '物品与负重'\]/);
  assert.match(uiLive, /\['features', '职业与专长'\]/);
  assert.match(uiLive, /\['status', '状态'\]/);
  assert.match(uiLive, /stageOrApplyEdit/);
  assert.match(uiLive, /submitApprovalDraft/);
  assert.match(uiLive, /requestActorEdit/);
});
