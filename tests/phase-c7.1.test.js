import test from 'node:test';
import { libraryDirectory } from '../src/ui/compendium/directory.js';
import { accepts } from '../src/ui/compendium/transfer.js';
import assert from 'node:assert/strict';

import {
  createPf1eActorFromImport,
  derivePf1eActor,
  applyPf1eActorOperation,
} from '../src/rulesets/pf1e/actor.js';
import { PF1E_STATUS_DEFINITIONS } from '../src/rulesets/pf1e/statuses.js';
import {
  createInfiniteHorrorActorFromImport,
  deriveInfiniteHorrorActor,
  applyInfiniteHorrorActorOperation,
} from '../src/rulesets/infinite-horror/actor.js';
import { buildRadarAxes, renderAbilityRadarSvg } from '../src/entities/sheet/radar-chart.js';
import {
  renderModernSheetHero,
  renderModernOverviewTab,
  renderModernInventoryTab,
  resolveSheetUiConfig,
} from '../src/entities/sheet/modern-tabs.js';
import { renderActorStatusSheet, translateStatusChange } from '../src/status/ui.js';
import { actionCardHtml } from '../src/chat/controller.js';
import { projectStateForAudience } from '../src/vision/audience.js';
import { openInputDialog, openConfirmDialog } from '../src/ui/input-dialog.js';
import { rulesetRegistry } from '../src/ruleset/index.js';

test('Phase C.7.1: 状态页签中文翻译无 system. 泄露、合并活跃区无裸 UUID、增益减益折叠分组', () => {
  // Verify every built-in PF1e status change translates cleanly without leaking `system.`
  for (const def of PF1E_STATUS_DEFINITIONS) {
    for (const ch of def.changes || []) {
      const translated = translateStatusChange(ch, 1);
      assert.doesNotMatch(translated.text, /system\./i, `状态 ${def.id} 不应泄露内部路径: ${translated.text}`);
    }
  }
  const loseDex = translateStatusChange({ target: 'system.defense.loseDexToAc', mode: 'set', value: 1 });
  assert.equal(loseDex.text, '失去敏捷 AC');
  assert.equal(loseDex.tone, 'neg');

  const meleeAc = translateStatusChange({ target: 'system.defense.meleeAc', mode: 'add', value: -4 });
  assert.equal(meleeAc.text, '近战 AC -4');

  const actor = createPf1eActorFromImport({ id: 'hero-c71', name: '瓦莱丽' });
  const fakeTokenId = 'token-99aa-bbcc-ddee';
  const api = {
    status: {
      getDefinitions: () => PF1E_STATUS_DEFINITIONS,
      resolve: ({ tokenId } = {}) => ({
        actorStatuses: [],
        tokenStatuses: tokenId ? [{
          definitionId: 'pf1e-prone',
          label: '倒地',
          category: 'condition',
          color: '#d97706',
          stacks: 1,
          maxStacks: 1,
          enabled: true,
          scope: 'token',
          targetId: tokenId,
          changes: PF1E_STATUS_DEFINITIONS.find(d => d.id === 'pf1e-prone')?.changes || [],
        }] : [],
        derivedStatuses: [],
      }),
    },
  };

  const html = renderActorStatusSheet({
    api,
    actor,
    tokens: [{ id: fakeTokenId, name: '瓦莱丽棋子', actorId: actor.id, actorLink: true }],
    canManage: true,
    canManageDefinitions: true,
  });

  // Zero internal system.* paths anywhere in rendered HTML
  assert.doesNotMatch(html, /system\.(defense|combat|saves|attributes|checks|health)/i);
  // Never expose raw "Token · token-xxxx" header
  assert.doesNotMatch(html, new RegExp(`Token\\s*·\\s*${fakeTokenId}`));
  // Merged single compact active section with token badge
  assert.match(html, /当前生效状态/);
  assert.match(html, /场景棋子/);
  assert.match(html, /近战 AC -4/);
  assert.match(html, /远程 AC \+4/);
  // Collapsible Buff / Debuff <details> groups
  assert.match(html, /<details class="status-lib-group" data-status-lib-group="buff" open>/);
  assert.match(html, /增益 Buff/);
  assert.match(html, /<details class="status-lib-group" data-status-lib-group="debuff" open>/);
  assert.match(html, /减益与控制 Debuff/);
});

test('Phase C.7.1: 能量抗力无 [object Object]，支持胶囊展示与下拉编辑器', () => {
  const actor = createPf1eActorFromImport({
    id: 'resist-hero',
    name: '火焰行者',
    defense: { resistances: { fire: 5, cold: 10, electricity: 0, acid: 0, sonic: 0 } },
  });
  const derived = derivePf1eActor(actor);

  const playHtml = renderModernOverviewTab({ actor, derived, rulesetId: 'pf1e', editable: false });
  assert.doesNotMatch(playHtml, /\[object Object\]/);
  assert.match(playHtml, /火焰抗力 5/);
  assert.match(playHtml, /寒冷抗力 10/);

  const editHtml = renderModernOverviewTab({ actor, derived, rulesetId: 'pf1e', editable: true });
  assert.doesNotMatch(editHtml, /\[object Object\]/);
  assert.match(editHtml, /data-sheet-resist-editor/);
  assert.match(editHtml, /data-sheet-resist-type/);
  assert.match(editHtml, /data-sheet-resist-value/);
  assert.match(editHtml, /data-sheet-resist-add/);
  assert.match(editHtml, /data-sheet-resist-remove="fire"/);
  assert.match(editHtml, /火焰 5/);
  assert.match(editHtml, /寒冷 10/);

  // Verify stats.patch writes cleanly to actor.system.defense.resistances
  const patchRes = applyPf1eActorOperation(actor, {
    type: 'stats.patch',
    patch: { defense: { resistances: { electricity: 15 } } },
  });
  assert.equal(patchRes.changed, true);
  assert.equal(actor.system.defense.resistances.electricity, 15);
  assert.equal(actor.system.defense.resistances.fire, 5);
});

test('Phase C.7.1: PF1e 内嵌视觉与感官行 + 顶栏棋子设置按钮仅在棋子卡显示', () => {
  const actor = createPf1eActorFromImport({
    id: 'vision-hero',
    name: '暗夜游侠',
    senses: { normalVisionFeet: 120, lowLightVision: true, darkvisionFeet: 60, blindsenseFeet: 0 },
  });
  const derived = derivePf1eActor(actor);

  const overviewHtml = renderModernOverviewTab({ actor, derived, rulesetId: 'pf1e', editable: true, runtimeInteractive: true });
  assert.match(overviewHtml, /data-sheet-vision-row/);
  assert.match(overviewHtml, /普通视觉/);
  assert.match(overviewHtml, /微光视觉/);
  assert.match(overviewHtml, /黑暗视觉/);
  assert.match(overviewHtml, /data-sheet-sense-range="darkvisionFeet"/);
  assert.doesNotMatch(overviewHtml, /data-sheet-sense-range="blindsenseFeet"/);

  const heroWithoutToken = renderModernSheetHero({ actor, token: null, derived, sheetContext: { editable: true } });
  assert.doesNotMatch(heroWithoutToken, /data-sheet-action="toggle-token-settings"/);

  const heroWithToken = renderModernSheetHero({
    actor,
    token: { id: 'tok-1', actorId: actor.id, actorLink: true },
    derived,
    sheetContext: { editable: true, tokenSettingsOpen: false },
  });
  assert.match(heroWithToken, /data-sheet-action="toggle-token-settings"/);
  assert.match(heroWithToken, /棋子设置/);
});

test('Phase C.7.1: 物品 usable 开关与 charges 充能扣减（PF1e + 无限恐怖 + 长休补充）', () => {
  const pfActor = createPf1eActorFromImport({
    id: 'inv-hero',
    name: '牧师',
    inventory: [
      { id: 'canteen', name: '水壶', category: 'gear', quantity: 1, weight: 2 },
      { id: 'potion', name: '治疗药水', category: 'consumable', quantity: 2, weight: 0.1 },
      {
        id: 'wand-clw',
        name: '治疗轻伤魔杖',
        category: 'magic',
        quantity: 1,
        usable: true,
        charges: { current: 2, max: 50 },
        useEffect: '回复 1d8+1 HP',
      },
    ],
  });

  // Backward compatibility defaults
  const canteen = pfActor.system.inventory.find(i => i.id === 'canteen');
  const potion = pfActor.system.inventory.find(i => i.id === 'potion');
  const wand = pfActor.system.inventory.find(i => i.id === 'wand-clw');
  assert.equal(canteen.usable, false);
  assert.equal(potion.usable, true);
  assert.equal(wand.usable, true);
  assert.deepEqual(wand.charges, { current: 2, max: 50 });

  // Render list: canteen has NO "使用" button; potion and wand DO; wand shows charges pill
  const derived = derivePf1eActor(pfActor);
  const invHtml = renderModernInventoryTab({ actor: pfActor, derived, rulesetId: 'pf1e', editable: true, runtimeInteractive: true });
  assert.doesNotMatch(invHtml, /data-sheet-item-consume="canteen"/);
  assert.match(invHtml, /data-sheet-item-consume="potion"/);
  assert.match(invHtml, /data-sheet-item-consume="wand-clw"/);
  assert.match(invHtml, /充能 2 \/ 50/);
  assert.match(invHtml, /使用效果：回复 1d8\+1 HP/);

  const getItem = id => pfActor.system.inventory.find(i => i.id === id);
  // Consuming wand decrements charges, NOT quantity
  const use1 = applyPf1eActorOperation(pfActor, { type: 'item.consume', itemId: 'wand-clw', amount: 1 });
  assert.equal(use1.changed, true);
  assert.equal(use1.mode, 'charges');
  assert.equal(getItem('wand-clw').charges.current, 1);
  assert.equal(getItem('wand-clw').quantity, 1);

  applyPf1eActorOperation(pfActor, { type: 'item.consume', itemId: 'wand-clw', amount: 1 });
  assert.equal(getItem('wand-clw').charges.current, 0);

  // Depleted wand blocks further consumption
  const use3 = applyPf1eActorOperation(pfActor, { type: 'item.consume', itemId: 'wand-clw', amount: 1 });
  assert.equal(use3.changed, false);
  assert.equal(use3.blocked, 'insufficient_charges');

  // Long rest replenishes charges
  const restRes = applyPf1eActorOperation(pfActor, { type: 'rest.long' });
  assert.equal(restRes.changed, true);
  assert.equal(getItem('wand-clw').charges.current, 50);

  // Consuming potion without charges decrements quantity
  const potRes = applyPf1eActorOperation(pfActor, { type: 'item.consume', itemId: 'potion', amount: 1 });
  assert.equal(potRes.changed, true);
  assert.equal(potRes.mode, 'quantity');
  assert.equal(getItem('potion').quantity, 1);

  // Infinite Horror charges consumption
  const ihActor = createInfiniteHorrorActorFromImport({
    id: 'ih-inv',
    identity: { name: '郑吒' },
  });
  applyInfiniteHorrorActorOperation(ihActor, {
    type: 'item.upsert',
    item: { id: 't-serum', name: 'T病毒血清', category: 'consumable', quantity: 1, usable: true, charges: { current: 1, max: 3 } },
  });
  const ihUse1 = applyInfiniteHorrorActorOperation(ihActor, { type: 'item.consume', itemId: 't-serum', amount: 1 });
  assert.equal(ihUse1.changed, true);
  assert.equal(ihActor.system.inventory[0].charges.current, 0);
  const ihUse2 = applyInfiniteHorrorActorOperation(ihActor, { type: 'item.consume', itemId: 't-serum', amount: 1 });
  assert.equal(ihUse2.changed, false);
  assert.equal(ihUse2.blocked, 'insufficient_charges');
});

test('Phase C.7.1: 战斗战报卡强化命中/重击/未命中/豁免大号徽章与醒目伤治数字', () => {
  const html = actionCardHtml({
    kind: 'action-resolution',
    resolutionId: 'res-c71',
    status: 'applied',
    action: { name: '长剑重斩', category: 'attack' },
    caster: { name: '战士' },
    targets: [
      {
        tokenId: 't-1',
        targetName: '哥布林A',
        check: { kind: 'attack', hit: true, isCrit: true, critMultiplier: 2, total: 24, targetValue: 14 },
        appliedDamage: 14,
        beforeHealth: '12',
        afterHealth: '0',
      },
      {
        tokenId: 't-2',
        targetName: '哥布林B',
        check: { kind: 'attack', hit: false, total: 8, targetValue: 15 },
        appliedDamage: 0,
      },
      {
        tokenId: 't-3',
        targetName: '圣骑士',
        check: { kind: 'save', saveSucceeded: true, total: 18, dc: 15 },
        appliedHealing: 9,
        beforeHealth: '10/25',
        afterHealth: '19/25',
      },
    ],
  });

  assert.match(html, /data-action-outcome="crit"/);
  assert.match(html, /重击 ×2/);
  assert.match(html, /data-action-dmg-hero/);
  assert.match(html, /-14 伤害/);
  assert.match(html, /chat-action-hp-pill/);
  assert.match(html, /HP 12 → 0/);
  assert.match(html, /data-action-outcome="miss"/);
  assert.match(html, /未命中/);
  assert.match(html, /data-action-outcome="save-pass"/);
  assert.match(html, /豁免通过/);
  assert.match(html, /data-action-heal-hero/);
  assert.match(html, /\+9 治疗/);
});

test('Phase C.7.1: 雷达图升级为通用动态 N 边形（PF1e 6维、无限恐怖 9维、CoC 8维）', () => {
  // 1. Infinite Horror 9 attributes -> full 9-gon & 9 overview cards
  const nineAttrs = [
    { id: 'int', label: '智力', value: 4 },
    { id: 'wit', label: '感知', value: 5 },
    { id: 'res', label: '决心', value: 6 },
    { id: 'str', label: '力量', value: 7 },
    { id: 'dex', label: '敏捷', value: 6 },
    { id: 'sta', label: '耐力', value: 5 },
    { id: 'pre', label: '风度', value: 4 },
    { id: 'man', label: '操控', value: 3 },
    { id: 'com', label: '沉着', value: 5 },
  ];
  const ihActor = createInfiniteHorrorActorFromImport({
    id: 'ih-9',
    identity: { name: '楚轩' },
    attributes: nineAttrs,
  });
  const ihDerived = deriveInfiniteHorrorActor(ihActor);
  const ihModel = buildRadarAxes(ihActor, ihDerived, { rulesetId: 'infinite-horror' });
  assert.equal(ihModel.axes.length, 9);
  const ihSvg = renderAbilityRadarSvg(ihActor, ihDerived, { rulesetId: 'infinite-horror' });
  assert.match(ihSvg, /九维能力雷达/);
  assert.match(ihSvg, /data-radar-axes="9"/);
  const vertexMatches = ihSvg.match(/class="sheet-radar-vertex/g) || [];
  assert.equal(vertexMatches.length, 9);

  // Overview renders all 9 ability cards
  const ihOverview = renderModernOverviewTab({ actor: ihActor, derived: ihDerived, rulesetId: 'infinite-horror' });
  const cardMatches = ihOverview.match(/class="sheet-ability-card"/g) || [];
  assert.equal(cardMatches.length, 9);

  // 2. CoC-style 8 attributes -> full 8-gon
  const cocDerived = {
    attributes: Array.from({ length: 8 }, (_, i) => ({ key: `coc-${i}`, label: `属性${i + 1}`, value: 50 + i * 5 })),
  };
  const cocModel = buildRadarAxes({ id: 'coc-1', rulesetId: 'coc7' }, cocDerived, { rulesetId: 'coc7' });
  assert.equal(cocModel.axes.length, 8);
  const cocSvg = renderAbilityRadarSvg({ id: 'coc-1', rulesetId: 'coc7' }, cocDerived, { rulesetId: 'coc7' });
  assert.match(cocSvg, /八维能力雷达/);
  assert.match(cocSvg, /data-radar-axes="8"/);
});

test('Phase C.7.1: 战报卡采用 FVTT 风格默认折叠总值，展开显示每颗骰子独立点数与 max/min 高亮', () => {
  const html = actionCardHtml({
    kind: 'action-resolution',
    resolutionId: 'res-fvtt',
    status: 'applied',
    action: { name: '火球术', category: 'attack' },
    caster: { name: '法师' },
    targets: [
      {
        tokenId: 't-1',
        targetName: '地精战士2',
        check: {
          kind: 'attack',
          hit: true,
          natural: 20,
          isCrit: true,
          critMultiplier: 2,
          total: 25,
          modifier: 5,
          targetValue: 16,
          roll: { normalized: '1d20+5', rolls: [20], total: 25 },
          modifierSources: [{ label: 'BAB', value: 1 }, { label: '力量修正', value: 4 }],
        },
        damageSegments: [
          {
            label: '火焰伤害',
            damageType: '火焰',
            amount: 14,
            rawTotal: 14,
            roll: { normalized: '3d6+3', rolls: [6, 1, 4], total: 14 },
          },
        ],
        appliedDamage: 14,
        beforeHealth: '6/6',
        afterHealth: '-8/6',
      },
    ],
  });

  // Default collapsed without open attribute
  assert.match(html, /<details class="chat-fvtt-roll" data-fvtt-roll="check">/);
  assert.match(html, /<details class="chat-fvtt-roll" data-fvtt-roll="damage">/);
  assert.doesNotMatch(html, /<details class="chat-fvtt-roll"[^>]*open/);
  // Summary shows compact totals
  assert.match(html, /data-fvtt-roll-total>25</);
  assert.match(html, /data-fvtt-roll-total>14</);
  // Expanded body contains individual die faces for 3d6 -> [6, 1, 4] with max/min styling
  assert.match(html, /chat-fvtt-die is-max" data-fvtt-die-index="0" data-fvtt-die-value="6"/);
  assert.match(html, /chat-fvtt-die is-min" data-fvtt-die-index="1" data-fvtt-die-value="1"/);
  assert.match(html, /chat-fvtt-die" data-fvtt-die-index="2" data-fvtt-die-value="4"/);
  // Attack d20 natural 20 marked max
  assert.match(html, /chat-fvtt-die is-max" data-fvtt-die-index="0" data-fvtt-die-value="20"/);
});

test('Phase C.7.1: GM 隐藏怪物对玩家完全不可见，且 Electron 安全弹窗可无报错调用', async () => {
  const state = {
    preferences: {
      worldV2: {
        activeSceneId: 'scene-1',
        actors: [
          { id: 'actor-pc', name: '探险者', type: 'pc', partyId: 'party-a', effects: [] },
          { id: 'actor-goblin', name: '地精伏兵', type: 'monster', partyId: 'party-hostile', effects: [] },
        ],
        scenes: [
          {
            id: 'scene-1',
            name: '伏击林地',
            settings: { lighting: 'normal' },
            tokens: [
              { id: 'tok-pc', actorId: 'actor-pc', name: '探险者', placement: 'map', x: 110, y: 100, visibility: { mode: 'public', userIds: [] }, vision: { enabled: true } },
              { id: 'tok-ambush', actorId: 'actor-goblin', name: '地精伏兵', placement: 'map', x: 100, y: 100, visibility: { mode: 'gm', userIds: [] }, vision: { enabled: false } },
              { id: 'tok-visible', actorId: 'actor-goblin', name: '明面哨兵', placement: 'map', x: 120, y: 100, visibility: { mode: 'public', userIds: [] }, vision: { enabled: false } },
            ],
          },
        ],
      },
    },
  };
  const gmView = projectStateForAudience(state, { role: 'gm', userId: 'gm-1' });
  const playerView = projectStateForAudience(state, {
    role: 'player',
    userId: 'player-1',
    visionSourceTokenId: 'tok-pc',
    describeVision: () => ({ preciseRangeMeters: 120, vagueRangeMeters: 300, senses: {} }),
    user: { ownership: { 'actor-pc': 'owner' } },
  });
  const gmTokenIds = (gmView.preferences.worldV2.scenes[0].tokens || []).map(t => t.id);
  const playerTokenIds = (playerView.preferences.worldV2.scenes[0].tokens || []).map(t => t.id);
  assert.ok(gmTokenIds.includes('tok-ambush'));
  assert.ok(!playerTokenIds.includes('tok-ambush'));
  assert.ok(playerTokenIds.includes('tok-visible'));

  // Electron-safe dialogs gracefully handle headless/no-DOM environments without throwing prompt() errors
  assert.equal(await openInputDialog(null, { title: '新建分组', defaultValue: '测试分组' }), '测试分组');
  assert.equal(await openConfirmDialog(null, { title: '删除角色' }), true);
});

test('Phase C.7.1: 无限恐怖 UI 同步精修（6 页签棋子按钮、形态条与伤势摘要、9 维雷达、合集物品与状态中文翻译）', () => {
  const ihRuleset = rulesetRegistry.get('infinite-horror');
  assert.ok(ihRuleset?.ui, 'infinite-horror ruleset must expose declarative ui config');
  const uiCfg = resolveSheetUiConfig({ ruleset: ihRuleset });
  assert.equal(uiCfg.healthStyle, 'track');
  assert.equal(uiCfg.showForms, true);
  assert.ok(ihRuleset.ui.itemPresets.some(p => p.usable === true && p.charges?.max === 3));

  const ihActor = createInfiniteHorrorActorFromImport({
    id: 'ih-sync-1', source: { type: 'xlsx' }, resources: { hp: { max: 12 } },
    identity: { name: '郑吒', bloodline: '血族男爵', geneLock: '二阶' },
  });
  const ihDerived = deriveInfiniteHorrorActor(ihActor);

  // The summary links to the same health panel used by the overview.
  const heroHtml = renderModernSheetHero({
    actor: ihActor,
    token: { id: 'tok-ih-1', actorId: ihActor.id, actorLink: true },
    derived: ihDerived,
    ruleset: ihRuleset,
    sheetDescription: { currentVariantId: 'normal', variants: [{ id: 'normal', label: '常态' }, { id: 'explosion', label: '爆炸' }] },
    sheetCapabilities: { hasVariants: true, canCycleVariants: true },
    sheetContext: { editable: true },
    runtimeAllowed: true,
  });
  assert.match(heroHtml, /data-sheet-show-health[^>]*B\/L\/A/);
  assert.match(heroHtml, /完好/);
  assert.doesNotMatch(heroHtml, /data-hero-hp-mode|sheet-health-track|data-actor-operation="[^"]*health\./);
  assert.match(heroHtml, /data-form-select/);
  assert.match(heroHtml, /data-sheet-action="toggle-token-settings"/);

  // Built-in items stay available in the library with their original charges.
  const invHtml = renderModernInventoryTab({
    actor: ihActor,
    derived: ihDerived,
    rulesetId: 'infinite-horror',
    editable: true,
    editingItem: { id: '', name: '', category: 'consumable', quantity: 1, usable: true },
  });
  assert.doesNotMatch(invHtml, /data-sheet-item-preset|主神空间止血喷雾|高纯度恢复药剂/);
  const library = libraryDirectory(ihRuleset, [], {});
  for (const name of ['主神空间止血喷雾', '高纯度恢复药剂']) {
    const matches = library.filter(row => row.category === 'items' && row.name === name);
    assert.equal(matches.length, 1);
    assert.ok(accepts(matches[0], ihRuleset));
    assert.deepEqual(matches[0].item, ihRuleset.ui.itemPresets.find(item => item.name === name));
  }

  // Status change translation uses IH statusChangeLabels without leaking system.*
  const translated = translateStatusChange(
    { target: 'system.combat.defense', mode: 'add', value: -2 },
    1,
    ihRuleset.ui.statusChangeLabels,
  );
  assert.equal(translated.text, '防御 -2');
  assert.doesNotMatch(translated.text, /system\./);
});
