import {bindMovementId, movementKind} from '../src/movement/operation-id.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  applyActionResolutionToState,
  buildActionResolutionData,
  consumeCasterResourceInState,
  executeActionPipeline,
  inspectActionResourceCost,
  normalizeCost,
  refundCasterResourceInState,
  revertActionResolutionInState,
  validateActionDefinition,
} from '../src/actions/index.js';
import {
  collectActionFromEditorForm,
  renderActionEditorHtml,
} from '../src/actions/ui/editor-modal.js';
import {
  collectCastDialogOptions,
  renderCastDialogHtml,
  SITUATIONAL_PRESETS,
} from '../src/actions/ui/cast-dialog.js';
import { summarizeActionCard } from '../src/actions/ui/io.js';
import { battleRows } from './helpers/battle-deck.js';
import { resolveTokenHealthBadge, createTokenViewModel } from '../src/render/token-view-model.js';
import { actionCardHtml, rollCardsHtml } from '../src/chat/controller.js';
import { renderModernOverviewTab } from '../src/entities/sheet/modern-tabs.js';
import { renderEntitySheetSection } from '../src/entities/sheet-renderer.js';
import { createInitialState, deriveSceneState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { RULESET_API_VERSION } from '../src/ruleset/index.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { createCombat, setCombatantInitiative } from '../src/combat/model.js';

function seqRng(values) {
  let i = 0;
  return (min, maxExclusive) => {
    const raw = values[Math.min(i, values.length - 1)];
    i += 1;
    return Math.max(min, Math.min(maxExclusive - 1, raw));
  };
}

function makePf1eMap() {
  return {
    id: 'c6-arena',
    version: '1.0.0',
    title: 'C.6 测试竞技场',
    width: 60,
    height: 60,
    metersPerUnit: 1,
    features: [
      {
        id: 'door-north',
        category: 'door',
        geometry: {
          type: 'Polygon',
          coordinates: [[[10, 8], [12, 8], [12, 12], [10, 12], [10, 8]]],
        },
        properties: { name: '木门' },
      },
    ],
  };
}

function buildPf1eState() {
  const mapPackage = makePf1eMap();
  const baseState = createInitialState(mapPackage);
  const wizard = {
    ...pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'actor-wiz' }),
    partyId: 'party-a',
  };
  const goblin = {
    ...pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'actor-gob' }),
    partyId: 'party-b',
  };
  // Give goblin 25 HP and pre-existing prone status to test buff restore & sequential damage undo
  goblin.system.health.max = 25;
  goblin.system.runtime.health = pf1eRuleset.health.createRuntime({ max: 25, current: 25 });
  const blessedDef = pf1eRuleset.statuses.definitions.find(d => d.id === 'pf1e-bless');
  baseState.preferences.entitySystem = {
    schemaVersion: 4,
    statusDefinitions: [...pf1eRuleset.statuses.definitions],
    actors: [wizard, goblin],
    tokens: [
      { id: 'tok-wiz', actorId: 'actor-wiz', actorLink: true, placement: 'map', x: 4, y: 10, diameterMeters: 1, effects: [] },
      {
        id: 'tok-gob',
        actorId: 'actor-gob',
        actorLink: false,
        placement: 'map',
        x: 10,
        y: 10,
        diameterMeters: 1,
        actorDelta: {
          effects: [{
            id: 'fx-existing-bless',
            definitionId: blessedDef.id,
            stacks: 1,
            enabled: true,
            note: '原有祝福',
            duration: { unit: 'rounds', initial: 5, remaining: 4 },
            source: { role: 'gm' },
          }],
        },
        effects: [],
      },
    ],
  };
  const world = createWorldV2FromRuntimeState(baseState, {
    mapPackage,
    ruleset: pf1eRuleset,
    worldId: 'w-c6',
    worldName: 'C.6 Test World',
  });
  return {
    mapPackage,
    state: projectWorldV2ToRuntimeState(baseState, world, { mapPackage, ruleset: pf1eRuleset }),
  };
}

test('Module 1: PF1e and Infinite Horror sheets expose one-click roll specs and initiative linkage button', () => {
  assert.equal(RULESET_API_VERSION, 1);
  assert.equal(infiniteHorrorRuleset.version, '1.1.0');

  const wiz = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'wiz-1' });
  wiz.system.skills = [
    { id: 'perception', name: '察觉', ability: 'wis', ranks: 3, classSkill: true, misc: 0 },
  ];
  const pfSheet = pf1eRuleset.actor.presentation.describeSheet(wiz);
  const overviewSnap = pfSheet.tabs.find(t => t.id === 'overview').sections.find(s => s.id === 'combat-snapshot');
  assert.ok(overviewSnap.quickRolls.some(r => r.roll.kind === 'initiative' && /^1d20([+-]\d+)?$/.test(r.roll.expression)));
  assert.ok(overviewSnap.quickRolls.some(r => r.roll.kind === 'cmb'));
  assert.ok(overviewSnap.quickRolls.some(r => r.roll.label === '反射豁免'));

  const attrItems = pfSheet.tabs.find(t => t.id === 'attributes').sections[0].items;
  assert.equal(attrItems.length, 6);
  for (const item of attrItems) {
    assert.match(item.roll.expression, /^1d20([+-]\d+)?$/);
    assert.equal(item.roll.mode, 'high-roll');
  }
  const skillRow = pfSheet.tabs.find(t => t.id === 'checks').sections[0].rows[0];
  assert.equal(skillRow[0].roll.label, '察觉检定');
  assert.match(skillRow[2].roll.expression, /^1d20([+-]\d+)?$/);

  const renderedSection = renderEntitySheetSection(pfSheet.tabs.find(t => t.id === 'attributes').sections[0]);
  assert.match(renderedSection, /data-sheet-roll=/);
  const renderedOverview = renderModernOverviewTab({
    actor: wiz, ruleset: pf1eRuleset, derived: pf1eRuleset.actor.derive(wiz), runtimeInteractive: true,
  });
  assert.match(renderedOverview, /data-sheet-roll=/);

  // Infinite Horror one-click roll specs
  const ihActor = infiniteHorrorRuleset.actor.createFromImport({
    identity: { name: '张恒' },
    attributes: [{ id: 'dex', name: '敏捷', base: 5 }],
    checks: {
      skills: [{ id: 's1', category: '战斗', name: '枪械', checkValue: 6, level: 4, bonus: 2, specialties: '狙击' }],
      saves: [{ id: 'sv1', name: '反射豁免', checkValue: 4, totalBonus: 2 }],
    },
    resources: { hp: 10 },
  });
  const ihSheet = infiniteHorrorRuleset.actor.presentation.describeSheet(ihActor);
  assert.equal(ihSheet.tabs.find(t => t.id === 'attributes').sections[0].items[0].roll.expression, '5d10');
  assert.equal(ihSheet.tabs.find(t => t.id === 'attributes').sections[0].items[0].roll.mode, 'infinite-horror');
  const ihSkillCell = ihSheet.tabs.find(t => t.id === 'checks').sections[0].rows[0][2];
  assert.equal(ihSkillCell.roll.expression, '6d10');
  const ihSaveCell = ihSheet.tabs.find(t => t.id === 'checks').sections[1].rows[0][1];
  assert.equal(ihSaveCell.roll.expression, '4d10');

  // Initiative roll card button gating
  const initData = {
    kind: 'dice-roll',
    label: '法师 · 先攻检定',
    tokenId: 'tok-wiz',
    rollKind: 'initiative',
    roll: { expression: '1d20+2', normalized: '1d20+2', total: 17, rolls: [15], terms: [] },
    evaluation: { mode: 'high-roll', outcome: 'rolled' },
  };
  assert.match(rollCardsHtml(initData, { canApplyInitiativeFor: id => id === 'tok-wiz' }), /data-roll-apply-init="tok-wiz" data-init-value="17"/);
  assert.doesNotMatch(rollCardsHtml(initData, { canApplyInitiativeFor: () => false }), /data-roll-apply-init/);

  // Combat initiative model sorting
  const combat = createCombat([{ tokenId: 'a', actorId: 'a' }, { tokenId: 'b', actorId: 'b' }]);
  setCombatantInitiative(combat, 'combatant-a', 8);
  setCombatantInitiative(combat, 'combatant-b', 17);
  assert.equal(combat.combatants[0].tokenId, 'b');
});

test('Module 2: normalizeCost, PF1e spellSlot presets, consumption/interception, GM force, refund, and rest.long', () => {
  assert.deepEqual(normalizeCost({ type: 'spellSlot', spellLevel: 3 }), {
    type: 'spellSlot', spellLevel: 3, amount: 1, label: '3 环法术位',
  });
  assert.deepEqual(normalizeCost({ type: 'resource', resourceId: 'ki', amount: 2 }), {
    type: 'resource', resourceId: 'ki', amount: 2, label: 'ki',
  });
  assert.deepEqual(normalizeCost({ type: 'action', resourceId: 'stamina', amount: 2, label: '2 精力' }), {
    type: 'action', resourceId: 'stamina', amount: 2, label: '2 精力',
  });
  assert.equal(validateActionDefinition({ id: 'bad', name: 'bad', cost: { type: 'spellSlot', spellLevel: 10 } }).valid, false);
  assert.equal(validateActionDefinition({ id: 'bad2', name: 'bad2', cost: { type: 'spellSlot', spellLevel: -1 } }).valid, false);

  // PF1e 1–5 ring presets use spellSlot, 0-ring cantrips stay free
  const spells = pf1eRuleset.actions.presets.filter(a => a.category === 'spell');
  const cantrips = spells.filter(a => a.name.includes('0环'));
  const leveled = spells.filter(a => !a.name.includes('0环'));
  assert.equal(cantrips.length, 3);
  for (const c of cantrips) assert.equal(c.cost.type, 'none');
  assert.ok(leveled.length >= 17);
  for (const s of leveled) {
    assert.equal(s.cost.type, 'spellSlot');
    assert.ok(s.cost.spellLevel >= 1 && s.cost.spellLevel <= 5);
    assert.equal(s.cost.amount, 1);
  }

  const { state } = buildPf1eState();
  const fireball = pf1eRuleset.actions.presets.find(a => a.id === 'pf1e-fireball');
  const wizBefore = state.preferences.worldV2.actors.find(a => a.id === 'actor-wiz');
  const slotBefore = inspectActionResourceCost(fireball, wizBefore, { ruleset: pf1eRuleset });
  assert.equal(slotBefore.current, 2);
  assert.equal(slotBefore.max, 2);

  // Consume 1 -> 1/2, consume 2 -> 0/2
  const c1 = consumeCasterResourceInState(state, { casterTokenId: 'tok-wiz', action: fireball, ruleset: pf1eRuleset });
  assert.equal(c1.resourceConsumed.beforeCurrent, 2);
  assert.equal(c1.resourceConsumed.afterCurrent, 1);
  const c2 = consumeCasterResourceInState(c1.state, { casterTokenId: 'tok-wiz', action: fireball, ruleset: pf1eRuleset });
  assert.equal(c2.resourceConsumed.beforeCurrent, 1);
  assert.equal(c2.resourceConsumed.afterCurrent, 0);

  // 3rd attempt blocked for normal cast
  assert.throws(
    () => consumeCasterResourceInState(c2.state, { casterTokenId: 'tok-wiz', action: fireball, ruleset: pf1eRuleset }),
    err => err.code === 'insufficient_resource' && /3 环法术位不足（当前 0\/2）/.test(err.message),
  );

  // GM force cast succeeds without going negative; refund of forced 0->0 does not fabricate slot
  const forced = consumeCasterResourceInState(c2.state, { casterTokenId: 'tok-wiz', action: fireball, force: true, ruleset: pf1eRuleset });
  assert.equal(forced.resourceConsumed.forced, true);
  assert.equal(forced.resourceConsumed.afterCurrent, 0);
  const noFakeRefund = refundCasterResourceInState(forced.state, forced.resourceConsumed, { ruleset: pf1eRuleset });
  assert.equal(noFakeRefund.refundAmount, 0);
  assert.equal(noFakeRefund.state.preferences.worldV2.actors.find(a => a.id === 'actor-wiz').system.runtime.spellSlots['3'].current, 0);

  // Normal refund restores slot capped to max
  const refunded = refundCasterResourceInState(c2.state, c2.resourceConsumed, { ruleset: pf1eRuleset });
  assert.equal(refunded.refundAmount, 1);
  assert.equal(refunded.state.preferences.worldV2.actors.find(a => a.id === 'actor-wiz').system.runtime.spellSlots['3'].current, 1);

  // rest.long restores HP, clears nonlethal, resets 0-9 spellSlots & built-in/custom resources
  const wizRest = structuredClone(wizBefore);
  pf1eRuleset.actor.applyRuntimeOperation(wizRest, { type: 'health.damage', amount: 12, damageType: 'lethal' });
  pf1eRuleset.actor.applyRuntimeOperation(wizRest, { type: 'health.damage', amount: 5, damageType: 'nonlethal' });
  pf1eRuleset.actor.applyRuntimeOperation(wizRest, { type: 'spellSlot.step', level: 3, amount: -2 });
  pf1eRuleset.actor.applyRuntimeOperation(wizRest, { type: 'resource.add-custom', resourceId: 'custom-charge', name: '充能', max: 4, current: 1 });
  const beforeShort = pf1eRuleset.actor.derive(wizRest);
  assert.equal(pf1eRuleset.actor.applyRuntimeOperation(wizRest, { type: 'rest.short' }).changed, true);
  const afterShort = pf1eRuleset.actor.derive(wizRest);
  assert.equal(afterShort.health.nonlethal, 0);
  assert.equal(afterShort.health.current, beforeShort.health.current);
  assert.equal(afterShort.spellcasting.spellSlots[3].current, beforeShort.spellcasting.spellSlots[3].current);
  assert.equal(afterShort.resources.find(r => r.id === 'custom-charge').current, 1);
  assert.equal(pf1eRuleset.actor.applyRuntimeOperation(wizRest, { type: 'rest.short' }).blocked, 'already_rested');
  pf1eRuleset.actor.applyRuntimeOperation(wizRest, { type: 'health.damage', amount: 2, damageType: 'nonlethal' });
  const rested = pf1eRuleset.actor.applyRuntimeOperation(wizRest, { type: 'rest.long' });
  assert.equal(rested.changed, true);
  const derivedAfterRest = pf1eRuleset.actor.derive(wizRest);
  assert.equal(derivedAfterRest.health.current, derivedAfterRest.health.max);
  assert.equal(derivedAfterRest.health.nonlethal, 0);
  assert.equal(derivedAfterRest.spellcasting.spellSlots[3].current, 2);
  assert.equal(derivedAfterRest.resources.find(r => r.id === 'custom-charge').current, 4);
  const secondRest = pf1eRuleset.actor.applyRuntimeOperation(wizRest, { type: 'rest.long' });
  assert.equal(secondRest.changed, false);
  assert.equal(secondRest.blocked, 'already_rested');
});

test('Module 3: revertActionResolutionInState accurately reverses HP delta, buffs, terrain, and optional resource refund', () => {
  const { state, mapPackage } = buildPf1eState();
  const fireball = pf1eRuleset.actions.presets.find(a => a.id === 'pf1e-fireball');
  const comboSpell = {
    ...fireball,
    id: 'pf1e-combo-blast',
    name: '爆炎破魔',
    effects: {
      damage: [{ formula: '10', damageType: '火焰', woundType: 'L', label: '火焰' }],
      applyStatuses: [{ statusId: 'pf1e-prone', stacks: 1, duration: { unit: 'rounds', value: 2 }, trigger: 'always' }],
      removeStatuses: [{ statusId: 'pf1e-bless', trigger: 'always' }],
    },
  };

  // Consume 3rd-level spell slot (2 -> 1)
  const consumed = consumeCasterResourceInState(state, { casterTokenId: 'tok-wiz', action: comboSpell, ruleset: pf1eRuleset });
  const world1 = consumed.state.preferences.worldV2;
  const scene1 = world1.scenes[0];
  const pipe1 = executeActionPipeline({
    action: comboSpell,
    casterToken: scene1.tokens[0],
    casterActor: world1.actors[0],
    targetPoint: { x: 10, y: 10 },
    scene: scene1,
    actorsById: new Map(world1.actors.map(a => [a.id, a])),
    statusDefinitions: world1.statusDefinitions,
    ruleset: pf1eRuleset,
    mapPackage,
    terrainEnabled: true,
    rng: seqRng([2]), // save fails -> full 10 damage
  });
  const pending1 = buildActionResolutionData(pipe1, { resolutionId: 'res-undo-1', status: 'applied', mode: 'auto' });
  pending1.resourceConsumed = consumed.resourceConsumed;
  const applied1 = applyActionResolutionToState(consumed.state, pending1, { ruleset: pf1eRuleset, mapPackage });

  // Verify damage (25 -> 15), buff applied (prone), buff removed (bless), terrain event recorded
  const gobAfter1 = applied1.state.preferences.worldV2.scenes[0].tokens[1];
  assert.equal(gobAfter1.actorDelta.system.runtime.health.current, 15);
  assert.ok(gobAfter1.actorDelta.effects.some(fx => fx.definitionId === 'pf1e-prone' && fx.source?.resolutionId === 'res-undo-1'));
  assert.ok(!gobAfter1.actorDelta.effects.some(fx => fx.definitionId === 'pf1e-bless'));
  assert.ok(applied1.resolution.undoSnapshot.terrainEventId);
  assert.ok(deriveSceneState(applied1.state.preferences.worldV2.scenes[0].sceneEvents).damagedFeatureIds.includes('door-north'));

  // Follow-up hit deals 4 more damage (15 -> 11)
  const hit2 = {
    id: 'simple-poke',
    name: '补刀',
    category: 'attack',
    targeting: { mode: 'single' },
    check: { kind: 'none' },
    effects: { damage: [{ formula: '4', woundType: 'L' }] },
  };
  const world2 = applied1.state.preferences.worldV2;
  const scene2 = world2.scenes[0];
  const pipe2 = executeActionPipeline({
    action: hit2,
    casterToken: scene2.tokens[0],
    casterActor: world2.actors[0],
    explicitTargetIds: ['tok-gob'],
    scene: scene2,
    actorsById: new Map(world2.actors.map(a => [a.id, a])),
    statusDefinitions: world2.statusDefinitions,
    ruleset: pf1eRuleset,
    mapPackage,
  });
  const pending2 = buildActionResolutionData(pipe2, { resolutionId: 'res-undo-2', status: 'applied', mode: 'auto' });
  const applied2 = applyActionResolutionToState(applied1.state, pending2, { ruleset: pf1eRuleset, mapPackage });
  assert.equal(applied2.state.preferences.worldV2.scenes[0].tokens[1].actorDelta.system.runtime.health.current, 11);

  // Branch A: undo with refundResources = true
  const revRefund = revertActionResolutionInState(applied2.state, applied1.resolution, { refundResources: true, ruleset: pf1eRuleset });
  const gobRevA = revRefund.state.preferences.worldV2.scenes[0].tokens[1];
  assert.equal(gobRevA.actorDelta.system.runtime.health.current, 21); // 11 + 10 = 21 (4 damage preserved!)
  assert.ok(!gobRevA.actorDelta.effects.some(fx => fx.definitionId === 'pf1e-prone'));
  const restoredBless = gobRevA.actorDelta.effects.find(fx => fx.definitionId === 'pf1e-bless');
  assert.ok(restoredBless);
  assert.equal(restoredBless.note, '原有祝福');
  assert.equal(restoredBless.duration.remaining, 4);
  assert.equal(revRefund.state.preferences.worldV2.scenes[0].sceneEvents.length, 0);
  assert.equal(revRefund.state.preferences.worldV2.actors[0].system.runtime.spellSlots['3'].current, 2);
  assert.equal(revRefund.resolution.status, 'reverted');
  assert.equal(revRefund.resolution.resourcesRefunded, true);

  // Branch B: undo with refundResources = false
  const revNoRefund = revertActionResolutionInState(applied2.state, applied1.resolution, { refundResources: false, ruleset: pf1eRuleset });
  assert.equal(revNoRefund.state.preferences.worldV2.actors[0].system.runtime.spellSlots['3'].current, 1);
  assert.equal(revNoRefund.resolution.resourcesRefunded, false);

  // Guard against double undo
  assert.throws(
    () => revertActionResolutionInState(revRefund.state, revRefund.resolution, { ruleset: pf1eRuleset }),
    { code: 'resolution_not_applied' },
  );

  // Chat card UI gates undo button to GM only and shows reverted badge
  assert.match(actionCardHtml(applied1.resolution, { isGm: true }), /data-action-undo-toggle="res-undo-1"/);
  assert.match(actionCardHtml(applied1.resolution, { isGm: true }), /同时返还已消耗资源/);
  assert.doesNotMatch(actionCardHtml(applied1.resolution, { isGm: false }), /data-action-undo-toggle/);
  assert.match(actionCardHtml(revRefund.resolution, { isGm: true }), /已撤回/);
  assert.match(actionCardHtml(revRefund.resolution, { isGm: true }), /已返还资源/);

  // Infinite Horror wound-track mixed B/L/A undo preserves subsequent wounds
  const ihMap = createMinimalReferencePackage();
  const ihBase = createInitialState(ihMap);
  const ihHero = infiniteHorrorRuleset.actor.createFromImport({ identity: { name: '主角' }, resources: { hp: 10 }, source: { type: 'xlsx' } });
  const ihMob = infiniteHorrorRuleset.actor.createFromImport({ identity: { name: '怪物' }, resources: { hp: 10 }, source: { type: 'xlsx' } });
  ihHero.id = 'ih-h'; ihHero.type = 'pc';
  ihMob.id = 'ih-m'; ihMob.type = 'monster';
  ihBase.preferences.entitySystem = {
    schemaVersion: 4,
    statusDefinitions: [...infiniteHorrorRuleset.statuses.definitions],
    actors: [ihHero, ihMob],
    tokens: [
      { id: 'ih-th', actorId: 'ih-h', actorLink: true, placement: 'map', x: 3, y: 3, diameterMeters: 1, effects: [] },
      { id: 'ih-tm', actorId: 'ih-m', actorLink: false, placement: 'map', x: 4, y: 3, diameterMeters: 1, effects: [] },
    ],
  };
  const ihWorld = createWorldV2FromRuntimeState(ihBase, { mapPackage: ihMap, ruleset: infiniteHorrorRuleset, worldId: 'w-ih-undo', worldName: 'IH Undo' });
  const ihState = projectWorldV2ToRuntimeState(ihBase, ihWorld, { mapPackage: ihMap, ruleset: infiniteHorrorRuleset });
  const blast1 = {
    id: 'ih-blast1', name: '混伤1', category: 'attack', targeting: { mode: 'single' }, check: { kind: 'none' },
    effects: { damage: [{ formula: '2', woundType: 'B' }, { formula: '1', woundType: 'L' }] },
  };
  const blast2 = {
    id: 'ih-blast2', name: '混伤2', category: 'attack', targeting: { mode: 'single' }, check: { kind: 'none' },
    effects: { damage: [{ formula: '1', woundType: 'A' }] },
  };
  const iw = ihState.preferences.worldV2;
  const isc = iw.scenes[0];
  const iPipe1 = executeActionPipeline({ action: blast1, casterToken: isc.tokens[0], casterActor: iw.actors[0], explicitTargetIds: ['ih-tm'], scene: isc, actorsById: new Map(iw.actors.map(a => [a.id, a])), ruleset: infiniteHorrorRuleset, mapPackage: ihMap });
  const iApp1 = applyActionResolutionToState(ihState, buildActionResolutionData(iPipe1, { resolutionId: 'ih-res-1', status: 'applied' }), { ruleset: infiniteHorrorRuleset, mapPackage: ihMap });
  const iw2 = iApp1.state.preferences.worldV2;
  const isc2 = iw2.scenes[0];
  const iPipe2 = executeActionPipeline({ action: blast2, casterToken: isc2.tokens[0], casterActor: iw2.actors[0], explicitTargetIds: ['ih-tm'], scene: isc2, actorsById: new Map(iw2.actors.map(a => [a.id, a])), ruleset: infiniteHorrorRuleset, mapPackage: ihMap });
  const iApp2 = applyActionResolutionToState(iApp1.state, buildActionResolutionData(iPipe2, { resolutionId: 'ih-res-2', status: 'applied' }), { ruleset: infiniteHorrorRuleset, mapPackage: ihMap });
  const iRev = revertActionResolutionInState(iApp2.state, iApp1.resolution, { ruleset: infiniteHorrorRuleset });
  assert.deepEqual(iRev.state.preferences.worldV2.scenes[0].tokens[1].actorDelta.system.runtime.health.wounds, {
    bashing: 0,
    lethal: 0,
    aggravated: 1,
  });

  // PF1e temp HP absorbed & healing undo
  const tempState = buildPf1eState().state;
  const gobIdx = tempState.preferences.worldV2.scenes[0].tokens.findIndex(t => t.id === 'tok-gob');
  tempState.preferences.worldV2.scenes[0].tokens[gobIdx].actorDelta.system = structuredClone(tempState.preferences.worldV2.actors[1].system);
  tempState.preferences.worldV2.scenes[0].tokens[gobIdx].actorDelta.system.runtime.health.temp = 3;
  tempState.preferences.worldV2.scenes[0].tokens[gobIdx].actorDelta.system.runtime.health.current = 20;
  tempState.preferences.worldV2.scenes[0].tokens[gobIdx].actorDelta.system.runtime.health.nonlethal = 4;
  const healAct = { id: 'heal-1', name: '治疗', category: 'spell', targeting: { mode: 'single' }, check: { kind: 'none' }, effects: { healing: { formula: '4', woundType: 'L' } } };
  const tw = tempState.preferences.worldV2;
  const hPipe = executeActionPipeline({ action: healAct, casterToken: tw.scenes[0].tokens[0], casterActor: tw.actors[0], explicitTargetIds: ['tok-gob'], scene: tw.scenes[0], actorsById: new Map(tw.actors.map(a => [a.id, a])), ruleset: pf1eRuleset, mapPackage });
  const hApp = applyActionResolutionToState(tempState, buildActionResolutionData(hPipe, { resolutionId: 'pf-heal-1', status: 'applied' }), { ruleset: pf1eRuleset, mapPackage });
  assert.equal(hApp.state.preferences.worldV2.scenes[0].tokens[gobIdx].actorDelta.system.runtime.health.current, 24);
  assert.equal(hApp.state.preferences.worldV2.scenes[0].tokens[gobIdx].actorDelta.system.runtime.health.nonlethal, 0);
  const hRev = revertActionResolutionInState(hApp.state, hApp.resolution, { ruleset: pf1eRuleset });
  assert.equal(hRev.state.preferences.worldV2.scenes[0].tokens[gobIdx].actorDelta.system.runtime.health.current, 20);
  assert.equal(hRev.state.preferences.worldV2.scenes[0].tokens[gobIdx].actorDelta.system.runtime.health.nonlethal, 4);
});

test('PF1e resolves mixed legacy slots once, honors GM changes and reports only native damage kinds', () => {
  const {mapPackage,state} = buildPf1eState();
  const ruleset=pf1eRuleset;
  const world=state.preferences.worldV2, scene=world.scenes[0];
  const health = current => current.preferences.worldV2.scenes[0].tokens[1].actorDelta.system.runtime.health;
  const pending = (effects,id) => buildActionResolutionData(executeActionPipeline({
    action:{ id, name:'混合伤害', category:'ability', targeting:{mode:'single'},check:{kind:'none'},effects },
    casterToken:scene.tokens[0],casterActor:world.actors[0],explicitTargetIds:['tok-gob'],scene,
    actorsById:new Map(world.actors.map(actor=>[actor.id,actor])),ruleset,mapPackage,
  }), {resolutionId:id,status:'pending'});
  const before=structuredClone(health(state));
  const hit = pending({ damage:[{formula:'2',woundType:'B'}, {formula:'3',woundType:'L'}, {formula:'1',woundType:'A'}] },'mixed');
  const card=actionCardHtml(hit, {isGm:true, ruleset});
  assert.match(card,/非致命/);
  assert.doesNotMatch(card,/冲击 B|严重 L|恶性 A|B\/L\/A/);
  const apply=(record,options={})=>applyActionResolutionToState(state,record,{ruleset,mapPackage,...options});
  const applied=apply(hit);
  assert.deepEqual(health(applied.state),{...before,current:21,nonlethal:2});
  const undo=revertActionResolutionInState(applied.state,applied.resolution,{ruleset});
  assert.deepEqual(health(undo.state),before);
  const converted=apply(hit,{targetOverrides:{'tok-gob':{woundType:'B'}}});
  assert.deepEqual(health(converted.state),{...before,nonlethal:6});
  const adjusted=apply(hit,{targetOverrides:{'tok-gob':{woundType:'L',damage:3}}});
  assert.deepEqual(health(adjusted.state),{...before,current:22});
  const heal = pending({healing:{formula:'1',woundType:'B'}},'nonlethal-heal');
  const restored=applyActionResolutionToState(applied.state,heal,{ruleset,mapPackage});
  assert.deepEqual(health(restored.state),{...before,current:21,nonlethal:1});
  assert.deepEqual(health(state),before);
});

test('Module 4: floating editor costs and categories, cast dialog situational presets, and formula display', () => {
  const wiz = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'wiz-ed' });
  const derivedWiz = pf1eRuleset.actor.derive(wiz);
  const editorHtml = renderActionEditorHtml(pf1eRuleset.actions.presets.find(a => a.id === 'pf1e-fireball'), {
    statusDefinitions: pf1eRuleset.statuses.definitions,
    ruleset: pf1eRuleset,
    actorResources: derivedWiz.resources,
    unit: 'ft',
    isGm: true,
    isNew: false,
  });
  assert.match(editorHtml, /rpg-action-float-win/);
  assert.doesNotMatch(editorHtml, /data-editor-preset-select|通用预设/);
  assert.match(editorHtml, /data-damage-kind/);
  assert.match(editorHtml, /name="costType"/);
  assert.match(editorHtml, /name="costSpellLevel"/);
  assert.match(editorHtml, /value="3" selected/);

  const formValues = {
    name: '测试法术',
    id: 'test-spell',
    category: 'spell',
    range: '60',
    description: 'desc',
    costType: 'spellSlot',
    costSpellLevel: '3',
    costAmount: '1',
    costLabel: '3 环法术位',
    targetingMode: 'circle',
    size: '20',
    width: '0',
    angleDeg: '60',
    checkKind: 'save',
    saveAbility: 'ref',
    dc: '16',
    saveOutcome: 'half',
    healingFormula: '',
    healingKind: 'L',
    terrainDamage: '0',
  };
  const fakeEditorForm = {
    querySelector: sel => {
      const m = /\[name="([^"]+)"\]/.exec(sel);
      return m ? { value: formValues[m[1]] ?? '', checked: false } : null;
    },
    querySelectorAll: () => [],
  };
  const collected = collectActionFromEditorForm(fakeEditorForm, { unit: 'ft', isNew: true });
  assert.equal(collected.valid, true);
  assert.deepEqual(collected.action.cost, { type: 'spellSlot', spellLevel: 3, amount: 1, label: '3 环法术位' });
  assert.equal(summarizeActionCard(collected.action, 'ft').costText, '3 环法术位');

  // Cast dialog situational presets & resource warning
  assert.ok(SITUATIONAL_PRESETS.some(p => p.id === 'flanking' && p.checkBonus === 2));
  assert.ok(SITUATIONAL_PRESETS.some(p => p.id === 'power-attack' && p.checkBonus === -1 && p.damageBonus === 2));
  const castHtml = renderCastDialogHtml({
    action: pf1eRuleset.actions.presets.find(a => a.id === 'pf1e-fireball'),
    casterName: '精灵法师',
    resourceInfo: { label: '3 环法术位', current: 0, max: 2, amount: 1, sufficient: false },
    isGm: true,
    canCastImmediate: false,
  });
  assert.match(castHtml, /当前资源不足/);
  assert.match(castHtml, /name="forceConsume"/);

  const castForm = {
    querySelector: sel => {
      const map = {
        '[name="checkBonus"]': { value: '2' },
        '[name="damageBonus"]': { value: '3' },
        '[name="modLabel"]': { value: '夹击' },
        '[name="preset"]': { value: 'flanking' },
        '[name="consumeResource"]': { checked: true },
        '[name="forceConsume"]': { checked: false },
        '[name="skipDialog"]': { checked: false },
      };
      return map[sel] || null;
    },
  };
  const castOpts = collectCastDialogOptions(castForm, { resourceInfo: { label: '3 环法术位' }, isGm: true });
  assert.deepEqual(castOpts.situationalModifiers, { checkBonus: 2, damageBonus: 3, label: '夹击' });

  // Pipeline forwards situationalModifiers and chat card displays formula breakdown
  const fighter = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1', { id: 'f-1' });
  const gob = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'g-1' });
  const sword = pf1eRuleset.actions.presets.find(a => a.id === 'pf1e-longsword');
  const pipe = executeActionPipeline({
    action: sword,
    casterToken: { id: 't-f', actorId: 'f-1', placement: 'map', x: 1, y: 1, effects: [] },
    casterActor: fighter,
    explicitTargetIds: ['t-g'],
    scene: { id: 's1', tokens: [{ id: 't-f', actorId: 'f-1', placement: 'map', x: 1, y: 1, effects: [] }, { id: 't-g', actorId: 'g-1', placement: 'map', x: 2, y: 1, effects: [] }] },
    actorsById: new Map([['f-1', fighter], ['g-1', gob]]),
    ruleset: pf1eRuleset,
    situationalModifiers: { checkBonus: 2, damageBonus: 3, label: '夹击' },
    rng: seqRng([14, 5]), // attack 14, dmg 1d8=5
  });
  const resData = buildActionResolutionData(pipe, { resolutionId: 'res-sit-1', status: 'applied' });
  const card = actionCardHtml(resData, { isGm: true });
  assert.match(card, /\+ 2\(夹击\)/);
  assert.match(card, /\+ 3\(夹击\)/);
});

test('Module 5: battle deck spell binding, payment status and dead/dying token badges', async () => {
  const wiz = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'wiz-hb' });
  pf1eRuleset.actor.applyRuntimeOperation(wiz, { type: 'spellSlot.step', level: 3, amount: -2 });
  const rows = battleRows(wiz, pf1eRuleset);
  const fireball = rows.find(s => s.ref === 'action:pf1e-fireball');
  assert.equal(fireball.tab, 'spells');
  assert.equal(fireball.count, 0);
  assert.equal(fireball.resource, '法术位已用尽');
  assert.equal(fireball.castingSourceId, 'wizard');
  assert.equal(rows.find(s => s.ref === 'action:pf1e-mage-armor').count, 1);

  // Health badges (PF1e + Infinite Horror)
  assert.deepEqual(resolveTokenHealthBadge({ mode: 'hp', max: 10, dead: true }, pf1eRuleset), { state: 'dead', label: '死亡', grayscale: true });
  assert.deepEqual(resolveTokenHealthBadge({ mode: 'hp', max: 10, dying: true }, pf1eRuleset), { state: 'dying', label: '濒死', grayscale: false });
  assert.deepEqual(resolveTokenHealthBadge({ mode: 'hp', max: 10, unconscious: true }, pf1eRuleset), { state: 'unconscious', label: '昏迷', grayscale: false });
  assert.deepEqual(resolveTokenHealthBadge({ mode: 'hp', max: 10, disabled: true }, pf1eRuleset), { state: 'disabled', label: '失能', grayscale: false });
  assert.deepEqual(resolveTokenHealthBadge({ mode: 'wound-track', max: 10, dead: true }, infiniteHorrorRuleset), { state: 'dead', label: '阵亡', grayscale: true });
  assert.deepEqual(resolveTokenHealthBadge({ mode: 'wound-track', max: 10, injury: 'severe' }, infiniteHorrorRuleset), { state: 'severe', label: '重伤', grayscale: false });

  // Dead token icon renders red cross + badge (with temporary minimal window/document for Leaflet in Node)
  const hadWindow = Object.hasOwn(globalThis, 'window');
  const hadDocument = Object.hasOwn(globalThis, 'document');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  try {
    const docStub = {
      documentElement: { style: {} },
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, getContext: () => null }),
      createElementNS: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
    };
    globalThis.document = docStub;
    globalThis.window = {
      document: docStub,
      screen: { deviceXDPI: 96, logicalXDPI: 96 },
      devicePixelRatio: 1,
      navigator: { userAgent: 'node-test', platform: 'win32', maxTouchPoints: 0 },
      requestAnimationFrame: cb => setTimeout(cb, 0),
      cancelAnimationFrame: id => clearTimeout(id),
    };
    const { tokenIcon } = await import('../src/render/token-layer.js');
    const fakeApi = {
      map: {
        latLngToContainerPoint: p => ({ x: p.lng * 20, y: p.lat * 20 }),
      },
      mapPackage: { height: 60 },
    };
    const deadModel = createTokenViewModel({
      token: { id: 'tok-dead', actorId: 'a1', placement: 'map', x: 5, y: 5, diameterMeters: 1 },
      actor: { id: 'a1', name: '地精' },
      ruleset: pf1eRuleset,
      healthBadge: { state: 'dead', label: '死亡', grayscale: true },
    });
    const icon = tokenIcon(fakeApi, deadModel);
    assert.match(icon.options.html, /data-health-state="dead"/);
    assert.match(icon.options.html, /rpg-token-v2-dead-x/);
    assert.match(icon.options.html, /死亡/);
  } finally {
    if (hadWindow) globalThis.window = prevWindow; else delete globalThis.window;
    if (hadDocument) globalThis.document = prevDocument; else delete globalThis.document;
  }
});

test('Server Phase C.6: resource consumption, insufficient_resource block, gm-review dismiss refund, action.undo auth & double-undo block, and player rest.long', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-c6-server-'));
  const startServer = async () => {
    const child = spawn(process.execPath, ['deployment/local-server/server.mjs'], {
      env: {
        ...process.env,
        RPGMAP_DATA_DIR: root,
        RPGMAP_MANAGER_SECRET: 'c6-mgr',
        RPGMAP_GM_SECRET: 'c6-gm',
        PORT: '0',
        NODE_ENV: 'test',
        RPGMAP_TEST_ALLOW_MISSING_ORIGIN: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    let stdout = '', stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(stderr || 'startup timeout')), 8000);
      child.stdout.on('data', chunk => {
        stdout += chunk;
        const m = /Local\s+: http:\/\/127\.0\.0\.1:(\d+)/.exec(stdout);
        if (m) { clearTimeout(timer); resolve(Number(m[1])); }
      });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`exit ${code}: ${stderr}`)); });
    });
    const exited = new Promise(resolve => child.once('exit', resolve));
    const stop = async () => {
      if (child.exitCode === null) {
        if (child.connected) child.send('rpgmap.shutdown'); else child.kill();
        await Promise.race([exited, new Promise(r => setTimeout(r, 5000))]);
        if (child.exitCode === null) child.kill('SIGKILL');
      }
    };
    return { port, exited, stop };
  };

  const sockets = [];
  const receive = (ws, predicate) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('ws timeout')); }, 7000);
    const handler = event => {
      const msg = JSON.parse(String(event.data));
      if (!predicate(msg)) return;
      cleanup();
      resolve(msg);
    };
    const cleanup = () => { clearTimeout(timer); ws.removeEventListener('message', handler); };
    ws.addEventListener('message', handler);
  });

  const s1 = await startServer();
  try {
    const url = `http://127.0.0.1:${s1.port}`;
    const api = (route, { method = 'GET', body } = {}) => fetch(`${url}${route}`, {
      method,
      headers: { Origin: url, 'x-rpgmap-manager': 'c6-mgr' },
      ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
    });
    const health = await (await api('/api/health')).json();
    const mapBytes = buildMapArchive({ data: createMinimalReferencePackage() });
    const map = await (await api('/api/manage/maps', { method: 'POST', body: mapBytes })).json();
    const world = await (await api('/api/manage/worlds', {
      method: 'POST',
      body: { name: 'C6 Server', ruleset: { id: 'pf1e', version: '1.0.0' }, mapPackage: { id: map.id, version: map.version } },
    })).json();
    await api('/api/manage/worlds/activate', { method: 'POST', body: { worldId: world.id } });
    await s1.exited;

    const s2 = await startServer();
    try {
      const connect = async (role, extra = {}) => {
        const ws = new WebSocket(`ws://127.0.0.1:${s2.port}/ws`);
        sockets.push(ws);
        await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
        const welcome = receive(ws, m => m.type === 'welcome' || m.type === 'error');
        ws.send(JSON.stringify({
          type: 'hello', requestedRole: role, name: role, capabilities: { occlusion: 1 },
          operationSchema: health.operationSchema, statusSchema: health.statusSchema, accessSchema: health.accessSchema,
          ...(role === 'gm' ? { gmSecret: 'c6-gm' } : {}), ...extra,
        }));
        const res = await welcome;
        assert.equal(res.type, 'welcome', JSON.stringify(res));
        ws.userId = res.session.userId;
        return ws;
      };
      const snapshot = ws => {
        const p = receive(ws, m => m.type === 'world.snapshot' && m.reason === 'request');
        ws.send(JSON.stringify({ type: 'world.snapshot.request' }));
        return p;
      };
      const sendOp = async (ws, nonce, ops) => {
        const snap = await snapshot(ws);
        const opId = movementKind(ops) === 'ordinary' ? bindMovementId(snap.revision, nonce) : nonce;
        const ackP = receive(ws, m => m.operationId === opId && (m.type === 'world.operation.ack' || m.type === 'world.operation.denied'));
        ws.send(JSON.stringify({ type: 'world.operation', operationId: opId, baseRevision: snap.revision, operations: ops }));
        const ack = await ackP;
        assert.equal(ack.type, 'world.operation.ack', JSON.stringify(ack));
        return ack;
      };

      const gm = await connect('gm');
      const init = await snapshot(gm);
      const sceneId = init.state.preferences.worldV2.activeSceneId;
      const wizard = {
        ...pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'actor-wiz' }),
        partyId: 'party-a',
      };
      // Only 1 third-level slot to test insufficient_resource right away!
      wizard.system.spellcasting.spellSlots['3'] = { current: 1, max: 1 };
      wizard.system.runtime.spellSlots['3'] = { current: 1, maxOverride: null };
      const goblin = {
        ...pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'actor-gob' }),
        partyId: 'party-b',
      };
      await sendOp(gm, 'c6-seed', [
        { type: 'actor.upsert', payload: { actor: wizard } },
        { type: 'actor.upsert', payload: { actor: goblin } },
        { type: 'token.create', payload: { sceneId, token: { id: 'tok-wiz', actorId: 'actor-wiz', actorLink: true, placement: 'map', x: 4, y: 5, diameterMeters: 1, effects: [] } } },
        { type: 'token.create', payload: { sceneId, token: { id: 'tok-gob', actorId: 'actor-gob', actorLink: false, placement: 'map', x: 6, y: 5, diameterMeters: 1, effects: [] } } },
      ]);

      const claimP = receive(gm, m => m.type === 'access.claim');
      gm.send(JSON.stringify({ type: 'access.user.create', name: 'Wizard Player', ownership: { 'actor-wiz': 'owner' }, defaultActorId: 'actor-wiz' }));
      const player = await connect('player', { claimCode: (await claimP).claimCode });

      const waiver = receive(player, m => m.operationId === 'c6-no-cost');
      player.send(JSON.stringify({ type: 'action.cast', operationId: 'c6-no-cost', casterTokenId: 'tok-wiz',
        actionId: 'pf1e-fireball', targetPoint: { x: 6, y: 5 }, consumeResource: false }));
      assert.equal((await waiver).code, 'action_cost_override_forbidden');

      // 1. Player casts fireball -> consumes 3rd-level slot (1 -> 0) and records situational modifier
      const pCast1 = receive(player, m => m.operationId === 'c6-cast-1' && m.type.startsWith('action.cast.'));
      player.send(JSON.stringify({
        type: 'action.cast',
        operationId: 'c6-cast-1',
        casterTokenId: 'tok-wiz',
        actionId: 'pf1e-fireball',
        targetPoint: { x: 6, y: 5 },
        situationalModifiers: { checkBonus: 2, damageBonus: 0, label: '高地' },
      }));
      const ack1 = await pCast1;
      assert.equal(ack1.type, 'action.cast.ack', JSON.stringify(ack1));
      assert.equal(ack1.resolution.resourceConsumed.beforeCurrent, 1);
      assert.equal(ack1.resolution.resourceConsumed.afterCurrent, 0);
      assert.equal(ack1.resolution.situationalModifiers.label, '高地');

      // 2. Player tries 2nd cast -> blocked with insufficient_resource
      const pCast2 = receive(player, m => m.operationId === 'c6-cast-2' && m.type.startsWith('action.cast.'));
      player.send(JSON.stringify({
        type: 'action.cast',
        operationId: 'c6-cast-2',
        casterTokenId: 'tok-wiz',
        actionId: 'pf1e-fireball',
        targetPoint: { x: 6, y: 5 },
      }));
      const deny2 = await pCast2;
      assert.equal(deny2.type, 'action.cast.denied');
      assert.equal(deny2.code, 'insufficient_resource');

      // 3. Player cannot call action.undo
      const pUndo = receive(player, m => m.operationId === 'c6-undo-deny' && m.type.startsWith('action.undo.'));
      player.send(JSON.stringify({
        type: 'action.undo',
        operationId: 'c6-undo-deny',
        resolutionId: ack1.resolutionId,
        refundResources: true,
      }));
      const undoDeny = await pUndo;
      assert.equal(undoDeny.type, 'action.undo.denied');
      assert.equal(undoDeny.code, 'action_undo_gm_only');

      // 4. GM calls action.undo with refundResources: true -> restores slot (0 -> 1) and goblin HP
      const gobBeforeUndo = (await snapshot(gm)).state.preferences.worldV2.scenes[0].tokens.find(t => t.id === 'tok-gob');
      const gUndo = receive(gm, m => m.operationId === 'c6-undo-ok' && m.type.startsWith('action.undo.'));
      gm.send(JSON.stringify({
        type: 'action.undo',
        operationId: 'c6-undo-ok',
        resolutionId: ack1.resolutionId,
        refundResources: true,
      }));
      const undoAck = await gUndo;
      assert.equal(undoAck.type, 'action.undo.ack', JSON.stringify(undoAck));
      assert.equal(undoAck.status, 'reverted');
      assert.equal(undoAck.resourcesRefunded, true);

      const snapAfterUndo = await snapshot(gm);
      const wizAfterUndo = snapAfterUndo.state.preferences.worldV2.actors.find(a => a.id === 'actor-wiz');
      const gobAfterUndo = snapAfterUndo.state.preferences.worldV2.scenes[0].tokens.find(t => t.id === 'tok-gob');
      assert.equal(wizAfterUndo.system.runtime.spellSlots['3'].current, 1);
      assert.ok(gobAfterUndo.actorDelta.system.runtime.health.current >= gobBeforeUndo.actorDelta.system.runtime.health.current);

      // 5. Double undo rejected
      const gUndo2 = receive(gm, m => m.operationId === 'c6-undo-twice' && m.type.startsWith('action.undo.'));
      gm.send(JSON.stringify({
        type: 'action.undo',
        operationId: 'c6-undo-twice',
        resolutionId: ack1.resolutionId,
        refundResources: true,
      }));
      const undoDeny2 = await gUndo2;
      assert.equal(undoDeny2.type, 'action.undo.denied');
      assert.equal(undoDeny2.code, 'resolution_not_applied');

      // 6. Switch to gm-review mode, cast fireball (1 -> 0), then dismiss -> auto refunds slot (0 -> 1)
      await sendOp(gm, 'c6-mode-review', [{ type: 'world.settings.patch', payload: { patch: { combatResolutionMode: 'gm-review' } } }]);
      const pReview = receive(player, m => m.operationId === 'c6-cast-review' && m.type.startsWith('action.cast.'));
      player.send(JSON.stringify({
        type: 'action.cast',
        operationId: 'c6-cast-review',
        casterTokenId: 'tok-wiz',
        actionId: 'pf1e-fireball',
        targetPoint: { x: 6, y: 5 },
      }));
      const reviewAck = await pReview;
      assert.equal(reviewAck.status, 'pending');
      assert.equal((await snapshot(gm)).state.preferences.worldV2.actors.find(a => a.id === 'actor-wiz').system.runtime.spellSlots['3'].current, 0);

      const gDismiss = receive(gm, m => m.operationId === 'c6-dismiss' && m.type.startsWith('action.resolve.'));
      gm.send(JSON.stringify({
        type: 'action.resolve',
        operationId: 'c6-dismiss',
        resolutionId: reviewAck.resolutionId,
        decision: 'dismiss',
      }));
      const dismissAck = await gDismiss;
      assert.equal(dismissAck.status, 'dismissed');
      assert.equal(dismissAck.resolution.resourcesRefunded, true);
      assert.equal((await snapshot(gm)).state.preferences.worldV2.actors.find(a => a.id === 'actor-wiz').system.runtime.spellSlots['3'].current, 1);

      // 7. Player executes rest.long through authoritative actor.runtime.perform
      await sendOp(player, 'c6-spend-slot', [
        { type: 'actor.runtime.perform', payload: { sceneId, actorId: 'actor-wiz', operation: { type: 'spellSlot.step', level: 3, amount: -1 } } },
      ]);
      assert.equal((await snapshot(gm)).state.preferences.worldV2.actors.find(a => a.id === 'actor-wiz').system.runtime.spellSlots['3'].current, 0);
      await sendOp(player, 'c6-player-rest', [
        { type: 'actor.runtime.perform', payload: { sceneId, actorId: 'actor-wiz', operation: { type: 'rest.long' } } },
      ]);
      assert.equal((await snapshot(gm)).state.preferences.worldV2.actors.find(a => a.id === 'actor-wiz').system.runtime.spellSlots['3'].current, 1);

      // Quick spell operations use the same authoritative payer and review system.
      await sendOp(gm, 'c6-mode-auto', [{ type: 'world.settings.patch', payload: { patch: { combatResolutionMode: 'auto' } } }]);
      const payload = { sceneId, resolutionId: 'c6-spell-1', casterTokenId: 'tok-wiz', spellId: 'pf1e-shield' };
      const quick = { type: 'scene.spell.cast', payload };
      const cancel = { type: 'scene.spell.undo', payload: { sceneId, resolutionId: payload.resolutionId } };
      const deny = async (nonce, operation, code) => {
        const snap = await snapshot(player);
        const operationId = movementKind([operation]) === 'ordinary' ? bindMovementId(snap.revision, nonce) : nonce;
        const result = receive(player, m => m.operationId === operationId && m.type.startsWith('world.operation.'));
        player.send(JSON.stringify({ type: 'world.operation', operationId, baseRevision: snap.revision, operations: [operation] }));
        const denial = await result;
        assert.equal(denial.type, 'world.operation.denied');
        assert.equal(denial.code, code);
      };
      await deny('c6-caster', { ...quick, payload: { ...payload, casterTokenId: 'tok-gob' } }, 'action_caster_forbidden');
      await deny('c6-terrain', { ...quick, payload: { ...payload, terrainEnabled: true } }, 'spell_gm_only');
      for (const type of ['casting.migrate','casting.configure','casting.pool','casting.spend','casting.refund']) {
        await deny('c6-forbidden-' + type, { type: 'actor.runtime.perform', payload: {
          sceneId, actorId: 'actor-wiz', operation: { type, castingSourceId: 'wizard' },
        } }, 'actor_runtime_operation_forbidden');
      }
      const forged = (await snapshot(gm)).state.preferences.worldV2.actors.find(a => a.id === 'actor-wiz');
      forged.system.spellcasting.sources[0].legacy = true;
      await deny('c6-casting-forged', { type: 'actor.upsert', payload: { actor: forged } }, 'actor_casting_gm_only');
      await deny('c6-casting-source', { ...quick, payload: { ...payload, castingSourceId: 'cleric' } }, 'casting_source_invalid');
      const quickAck = await sendOp(player, 'c6-quick', [quick]);
      const result = quickAck.results[0];
      assert.equal(result.status, 'applied');
      assert.equal(result.resourceConsumed, undefined);
      assert.equal(result.summary, undefined);
      assert.equal(result.targetIds, undefined);
      await deny('c6-retry', quick, 'duplicate_resolution');
      await deny('c6-player-undo', cancel, 'action_undo_gm_only');
      const restored = await sendOp(gm, 'c6-gm-undo', [cancel]);
      assert.equal(restored.results[0].summary.refundAmount, 1);

      // Both maps contain the same Token IDs. The GM is in the first map
      // with the goblin acting, the player's independent wizard in the other.
      const otherId = 'c6-other';
      const other = structuredClone((await snapshot(gm)).state.preferences.worldV2.scenes.find(s => s.id === sceneId));
      other.id = otherId;
      other.name = '小队场景';
      const independent = other.tokens.find(t => t.id === 'tok-wiz');
      independent.actorLink = false;
      independent.actorDelta = {};
      const battle = createCombat([{ tokenId: 'tok-wiz', actorId: 'actor-wiz' }, { tokenId: 'tok-gob', actorId: 'actor-gob' }]);
      const combatSystem = turnIndex => ({ schemaVersion: 2, combat: { ...battle, state: 'active', turnIndex, round: 1 } });
      other.combatSystem = combatSystem(0);
      const split = { type: 'scene.party', payload: { action: 'assign', sceneId, groupId: 'c6-party',
        name: '侦察队', userIds: [player.userId], tokenIds: [], targetSceneId: otherId } };
      await deny('c6-party-forged', split, 'scene_party_gm_only');
      await sendOp(gm, 'c6-split', [
        { type: 'combat.replace', payload: { combatSystem: combatSystem(1) } },
        { type: 'scene.upsert', payload: { scene: other } }, split,
        { type: 'world.settings.patch', payload: { patch: { combatResolutionMode: 'gm-review', playerSheetEditMode: 'approval' } } },
      ]);
      const readBoth = async () => {
        const { state } = await snapshot(gm);
        const canonical = state.preferences.worldV2;
        assert.equal(canonical.activeSceneId, sceneId);
        assert.equal(state.preferences.combatSystem.combat.turnIndex, 1);
        return [sceneId, otherId].map(id => canonical.scenes.find(s => s.id === id).tokens.find(t => t.id === 'tok-wiz'));
      };
      await deny('c6-wrong-scene', { ...quick, payload: { ...payload, resolutionId: 'cross' } }, 'scene_not_active');
      const move = { type: 'token.move', payload: { sceneId: otherId, tokenId: 'tok-wiz', placement: 'map', x: 5, y: 5 } };
      await sendOp(player, 'c6-local-move', [move]);
      assert.deepEqual((await readBoth()).map(t => t.x), [4, 5]);

      const legacy = async (ws, operationId, type, data) => {
        const response = receive(ws, m => m.operationId === operationId && m.type.startsWith(type + '.'));
        ws.send(JSON.stringify({ operationId, type, ...data }));
        const reply = await response;
        assert.equal(reply.type, type + '.ack', JSON.stringify(reply));
        return reply;
      };
      const cast = await legacy(player, 'c6-party-spell', 'action.cast', { casterTokenId: 'tok-wiz', actionId: 'pf1e-shield' });
      assert.equal(cast.status, 'pending');
      assert.equal(cast.resolution.sceneId, otherId);
      await legacy(gm, 'c6-party-resolve', 'action.resolve', { sceneId, resolutionId: cast.resolutionId, decision: 'apply' });
      assert.ok((await readBoth())[1].actorDelta.effects.some(e => e.definitionId === 'pf1e-shield'));
      await legacy(gm, 'c6-party-undo', 'action.undo', { sceneId, resolutionId: cast.resolutionId, refundResources: true });
      assert.ok(!(await readBoth())[1].actorDelta.effects.some(e => e.definitionId === 'pf1e-shield'));

      const requestEdit = suffix => legacy(player, 'c6-party-edit-' + suffix, 'actor.edit.request',
        { actorId: 'actor-wiz', tokenId: 'tok-wiz', patch: { name: '小队法师' } });
      const edit = await requestEdit('ok');
      assert.equal(edit.status, 'pending');
      await legacy(gm, 'c6-party-review', 'actor.edit.review', { requestId: edit.requestId, decision: 'approve' });
      const [first, second] = await readBoth();
      assert.notEqual(first.name, '小队法师');
      assert.equal(second.name, '小队法师');
      await sendOp(gm, 'c6-party-turn', [
        { type: 'scene.activate', payload: { sceneId: otherId } },
        { type: 'combat.advance', payload: {} },
        { type: 'scene.activate', payload: { sceneId } },
        { type: 'combat.replace', payload: { combatSystem: combatSystem(0) } },
      ]);
      await deny('c6-party-locked', move, 'combat_turn_locked');
      const stale = await requestEdit('stale');
      await sendOp(gm, 'c6-party-return', [{ type: 'scene.party', payload: { action: 'return', groupId: 'c6-party' } }]);
      const denied = receive(gm, m => m.operationId === 'c6-stale-edit');
      gm.send(JSON.stringify({ type: 'actor.edit.review', requestId: stale.requestId, decision: 'approve', operationId: 'c6-stale-edit' }));
      assert.equal((await denied).code, 'actor_edit_forbidden');
    } finally {
      for (const s of sockets) s.close();
      await s2.stop();
    }
  } finally {
    for (const s of sockets) s.close();
    await s1.stop();
    await rm(root, { recursive: true, force: true, maxRetries: 6 });
  }
});
