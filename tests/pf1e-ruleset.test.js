import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  RULESET_API_VERSION,
  activeRulesetIdValue,
  getActiveRuleset,
  listRulesets,
  resolveRulesetReference,
  setActiveRuleset,
} from '../src/ruleset/index.js';
import {
  listBuiltInRulesets,
  loadBuiltInRulesetReference,
  resolveBuiltInRulesetReference,
} from '../src/ruleset/builtins.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { abilityModifier } from '../src/rulesets/pf1e/actor.js';
import { executeActionPipeline, validateActionDefinition } from '../src/actions/index.js';
import { rollWithRules } from '../src/dice/index.js';
import { aggregateTypedBonuses, formatBonusCalculationSummary } from '../src/status/bonus-stacking.js';
import { resolveStatuses } from '../src/status/model.js';
import { isSafeInlineSvgBadgeDataUrl, persistInlineImages } from '../src/content/data-url.js';
import { prepareInlineImageMigration } from '../src/content/migration.js';
import { createWorldV2FromRuntimeState, normalizeWorldV2 } from '../src/world/model.js';
import { assertPersistedWorldV2, assertWorldRuleset } from '../src/world/validation.js';
import { resolveActiveDistanceUnit } from '../src/measurement/units.js';
import { RulesetPackageStore } from '../deployment/local-server/ruleset-store.mjs';
import { createTemplateLibrarySystem } from '../src/library/runtime.js';

function sequenceRng(values) {
  let index = 0;
  return (min, maxExclusive) => {
    const raw = values[Math.min(index, values.length - 1)];
    index += 1;
    return Math.max(min, Math.min(maxExclusive - 1, raw));
  };
}

function statusEffectsByIds(ids = []) {
  const byId = new Map(pf1eRuleset.statuses.definitions.map(def => [def.id, def]));
  return ids.map((id, index) => {
    const def = byId.get(id);
    assert.ok(def, `missing built-in PF1e status definition: ${id}`);
    return {
      ...structuredClone(def),
      id: `fx-${id}-${index}`,
      definitionId: def.id,
      stacks: 1,
      enabled: true,
    };
  });
}

function makePf1eActor(overrides = {}) {
  const base = pf1eRuleset.actor.createDefault({
    name: overrides.name || '测试角色',
    system: overrides.system || {},
  });
  return {
    id: overrides.id || 'actor-test',
    name: base.name,
    type: overrides.type || 'pc',
    partyId: overrides.type === 'monster' ? null : (overrides.partyId ?? 'party-1'),
    img: base.img,
    prototypeToken: base.prototypeToken,
    system: base.system,
    effects: overrides.effects || [],
  };
}

function makeTestMap() {
  return {
    id: 'pf1e-arena',
    version: '1.0.0',
    title: 'PF1e 竞技场',
    width: 60,
    height: 60,
    metersPerUnit: 1,
    features: [
      {
        id: 'door-oak',
        category: 'door',
        geometry: {
          type: 'Polygon',
          coordinates: [[[10, 8], [12, 8], [12, 12], [10, 12], [10, 8]]],
        },
        properties: { name: '橡木门' },
      },
      {
        id: 'crate-wood',
        category: 'terrain',
        geometry: {
          type: 'Polygon',
          coordinates: [[[9, 9], [11, 9], [11, 11], [9, 11], [9, 9]]],
        },
        properties: { name: '木箱', destructible: true },
      },
    ],
  };
}

test('PF1e ruleset is registered alongside infinite-horror and supports world creation and switching', async () => {
  assert.equal(RULESET_API_VERSION, 1);
  assert.deepEqual(listBuiltInRulesets(), [
    { id: 'infinite-horror', title: '无限跑团', version: '1.1.0' },
    { id: 'pf1e', title: 'Pathfinder 1e', version: '1.0.0' },
  ]);
  assert.ok(listRulesets().some(item => item.id === 'pf1e' && item.version === '1.0.0'));
  assert.equal(resolveBuiltInRulesetReference({ id: 'pf1e', version: '1.0.0' }).title, 'Pathfinder 1e');
  assert.equal(resolveRulesetReference({ id: 'pf1e', version: '1.0.0' }).id, 'pf1e');
  assert.equal(pf1eRuleset.statuses.bonusStacking, true);
  assert.equal(pf1eRuleset.dice.defaultMode, 'high-roll');
  assert.equal(pf1eRuleset.metadata.defaultDistanceUnit, 'ft');

  const previous = activeRulesetIdValue();
  try {
    const loaded = await loadBuiltInRulesetReference({ id: 'pf1e', version: '1.0.0' });
    assert.equal(loaded.id, 'pf1e');
    assert.equal(getActiveRuleset().id, 'pf1e');
    assert.equal(activeRulesetIdValue(), 'pf1e');

    // 验证 RulesetPackageStore（管理首页新建世界下拉框数据源）同时包含两套内置规则
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-pf1e-store-'));
    try {
      const store = await new RulesetPackageStore({ root: tmp, builtins: listRulesets() }).initialize();
      const ids = store.list().map(item => `${item.id}@${item.version}`).sort();
      assert.deepEqual(ids, ['infinite-horror@1.1.0', 'pf1e@1.0.0']);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }

    // 验证新建 PF1e 世界保持 World schema 4 且默认距离单位为 ft，也可切回 m
    const mapPackage = makeTestMap();
    const world = createWorldV2FromRuntimeState(
      { markers: [], attackAreas: [], sceneEvents: [], preferences: { entitySystem: { actors: [], tokens: [], statusDefinitions: [] } } },
      { mapPackage, ruleset: pf1eRuleset, worldId: 'pf1e-world-1', worldName: '法术测试世界' },
    );
    assert.equal(world.schemaVersion, 4);
    assert.equal(world.settings.distanceUnit, 'ft');
    assert.deepEqual(world.statusDefinitions.map(d => d.id).sort(), pf1eRuleset.statuses.definitions.map(d => d.id).sort());
    for (const id of ['pf1e-dazed', 'pf1e-slow', 'pf1e-haste']) assert.ok(world.statusDefinitions.some(d => d.id === id));
    assert.ok(world.statusDefinitions.some(def => def.id === 'pf1e-grappled'));
    assertPersistedWorldV2(world);
    assertWorldRuleset(world, pf1eRuleset);
    assert.equal(resolveActiveDistanceUnit({ getState: () => ({ preferences: { worldV2: world } }), ruleset: pf1eRuleset }), 'ft');

    const metricWorld = normalizeWorldV2({ ...world, settings: { distanceUnit: 'm' } }, { mapPackage, ruleset: pf1eRuleset });
    assert.equal(metricWorld.settings.distanceUnit, 'm');

    // 验证 d20 高者胜默认掷骰及自然 20 / 自然 1 标记
    const nat20 = rollWithRules('1d20+5', { ruleset: pf1eRuleset, target: 30, rng: sequenceRng([20]) });
    assert.equal(nat20.evaluation.mode, 'high-roll');
    assert.equal(nat20.evaluation.natural, 20);
    assert.equal(nat20.evaluation.critSuccess, true);
    assert.equal(nat20.evaluation.outcome, 'critical_success');

    const nat1 = rollWithRules('1d20+10', { ruleset: pf1eRuleset, target: 5, rng: sequenceRng([1]) });
    assert.equal(nat1.evaluation.natural, 1);
    assert.equal(nat1.evaluation.critFail, true);
    assert.equal(nat1.evaluation.outcome, 'critical_failure');
  } finally {
    setActiveRuleset(previous);
  }
});

test('PF1e derives ability mods, AC variants, saves, CMB/CMD, speed conversion, and typed bonus stacking', () => {
  assert.equal(abilityModifier(10), 0);
  assert.equal(abilityModifier(16), 3);
  assert.equal(abilityModifier(15), 2);
  assert.equal(abilityModifier(8), -1);
  assert.equal(abilityModifier(0), -5);

  const actor = makePf1eActor({
    name: '重装试炼者',
    system: {
      attributes: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 },
      health: { max: 20 },
      defense: { armorBonus: 2, naturalArmorBonus: 1, dr: '5/钝击', resistances: { fire: 5 } },
      combat: { bab: 3, speedFeet: 30, miscInitiative: 2 },
      saves: { baseFort: 3, baseRef: 1, baseWill: 1 },
      spellcasting: { casterLevel: 5, ability: 'int', spellSlots: { 0: { current: 4, max: 4 }, 3: { current: 2, max: 2 } } },
      resources: [{ id: 'ki', name: '气池', current: 4, max: 4 }],
    },
  });

  const base = pf1eRuleset.actor.derive(actor);
  assert.equal(base.abilities.str.mod, 3);
  assert.equal(base.abilities.dex.mod, 2);
  assert.equal(base.abilities.con.mod, 2);
  assert.equal(base.defense.ac, 15); // 10 + 2(armor) + 1(nat) + 2(dex)
  assert.equal(base.defense.touchAc, 12); // 10 + 2(dex)
  assert.equal(base.defense.flatFootedAc, 13); // 10 + 2(armor) + 1(nat)
  assert.equal(base.combat.initiative, 4); // 2(dex) + 2(misc)
  assert.equal(base.combat.speedFeet, 30);
  assert.equal(base.combat.speedMeters, 9);
  assert.equal(base.combat.cmb, 6); // 3(bab) + 3(str)
  assert.equal(base.combat.cmd, 18); // 10 + 3 + 3 + 2
  assert.equal(base.saves.fort, 5); // 3 + 2
  assert.equal(base.saves.ref, 3); // 1 + 2
  assert.equal(base.saves.will, 2); // 1 + 1
  assert.equal(base.defense.dr, '5/钝击');
  assert.equal(base.defense.resistances.fire, 5);

  // 同类加值去重：法师护甲(+4 armor) 覆盖普通护甲(+2 armor)；
  // 护盾术(+4 shield)、加速(+1 dodge)、树肤术(+2 naturalArmor 覆盖 +1)、防护邪恶(+2 deflection / 三豁免 +2 resistance) 正常叠加！
  const buffedEffects = statusEffectsByIds([
    'pf1e-mage-armor',
    'pf1e-shield',
    'pf1e-haste',
    'pf1e-barkskin',
    'pf1e-protection-from-evil',
  ]);
  const buffed = pf1eRuleset.actor.derive({ ...actor, effects: buffedEffects });
  // Total AC = 10 + 2(dex) + 4(armor) + 4(shield) + 2(naturalArmor) + 2(deflection) + 1(dodge) = 25
  assert.equal(buffed.defense.ac, 25);
  // Touch AC = 10 + 2(dex) + 2(deflection) + 1(dodge) = 15
  assert.equal(buffed.defense.touchAc, 15);
  // Flat-Footed AC = 10 + 4(armor) + 4(shield) + 2(naturalArmor) + 2(deflection) = 22
  assert.equal(buffed.defense.flatFootedAc, 22);
  // Saves: 抗力 +2；反射额外 +1 闪避
  assert.equal(buffed.saves.fort, 7);
  assert.equal(buffed.saves.ref, 6);
  assert.equal(buffed.saves.will, 4);

  const acExplain = pf1eRuleset.calculations.explain({ ...actor, effects: buffedEffects }, { target: 'system.defense.ac' });
  assert.equal(acExplain.result, 25);
  assert.match(acExplain.summary, /法师护甲 \+4（覆盖 \+2）/);
  assert.match(acExplain.summary, /树肤术（天生护甲） \+2（覆盖 \+1）/);

  // 措手不及失去敏捷与闪避 AC
  const flatFooted = pf1eRuleset.actor.derive({
    ...actor,
    effects: statusEffectsByIds(['pf1e-mage-armor', 'pf1e-haste', 'pf1e-flat-footed']),
  });
  assert.equal(flatFooted.defense.loseDexToAc, true);
  assert.equal(flatFooted.defense.ac, 15); // 10 + 4(mage armor) + 1(nat)

  // 战栗降低攻击/三豁免/技能 -2；倒地降低近战 AC -4、提升远程 AC +4、近战攻击 -4
  const debuffed = pf1eRuleset.actor.derive({
    ...actor,
    effects: statusEffectsByIds(['pf1e-shaken', 'pf1e-prone']),
  });
  assert.equal(debuffed.saves.fort, 3);
  assert.equal(debuffed.saves.ref, 1);
  assert.equal(debuffed.saves.will, 0);
  assert.equal(debuffed.defense.meleeAc, base.defense.ac - 4);
  assert.equal(debuffed.defense.rangedAc, base.defense.ac + 4);
  assert.equal(debuffed.combat.meleeAttack, base.combat.meleeAttack - 6);

  // 直接复用 aggregateTypedBonuses / formatBonusCalculationSummary 验证增强覆盖 + 士气 + 双闪避叠加
  const typed = aggregateTypedBonuses([
    { sourceId: 's1', label: '增强', value: 2, bonusType: 'enhancement' },
    { sourceId: 's2', label: '增强', value: 4, bonusType: 'enhancement' },
    { sourceId: 's3', label: '士气', value: 2, bonusType: 'morale' },
    { sourceId: 's4', label: '闪避', value: 1, bonusType: 'dodge' },
    { sourceId: 's5', label: '闪避', value: 1, bonusType: 'dodge' },
  ], { baseValue: 0, enableBonusStacking: true });
  assert.equal(typed.result, 8);
  assert.match(formatBonusCalculationSummary(typed), /增强 \+4（覆盖 \+2）/);
});

test('PF1e standard HP supports temp HP, nonlethal damage, dying/unconscious/dead derived statuses, and healing sync', () => {
  const actor = makePf1eActor({
    id: 'pc-hp',
    system: { attributes: { con: 12 }, health: { max: 10 } },
  });

  // 给予 5 点临时 HP
  const granted = pf1eRuleset.actor.applyRuntimeOperation(actor, { type: 'health.healing', amount: 5, damageType: 'temp' });
  assert.equal(granted.value.temp, 5);

  // 造成 8 点致命伤害：先扣 5 临时，再扣 3 HP -> 7/10
  const dmg1 = pf1eRuleset.actor.applyRuntimeOperation(actor, { type: 'health.damage', amount: 8, damageType: 'lethal' });
  assert.equal(dmg1.value.temp, 0);
  assert.equal(dmg1.value.current, 7);

  // 造成 8 点非致命伤害（> 当前 7）：自动派生 昏迷 / 倒地
  pf1eRuleset.actor.applyRuntimeOperation(actor, { type: 'health.damage', amount: 8, damageType: 'nonlethal' });
  const nlStatus = resolveStatuses({
    schemaVersion: 4, statusDefinitions: pf1eRuleset.statuses.definitions, actors: [actor], tokens: [],
  }, { actor, ruleset: pf1eRuleset });
  assert.ok(nlStatus.derivedStatuses.some(item => item.definitionId === 'derived-unconscious'));

  // 常规治疗 3 点：HP 回到 10，非致命同步降至 5
  const healed = pf1eRuleset.actor.applyRuntimeOperation(actor, { type: 'health.healing', amount: 3, damageType: 'hp' });
  assert.equal(healed.value.current, 10);
  assert.equal(healed.value.nonlethal, 5);

  // 造成 14 点致命伤害：HP 降至 -4（濒死，自动派生 濒死（昏迷 / 倒地））
  pf1eRuleset.actor.applyRuntimeOperation(actor, { type: 'health.damage', amount: 14, damageType: 'lethal' });
  const dyingStatus = resolveStatuses({
    schemaVersion: 4, statusDefinitions: pf1eRuleset.statuses.definitions, actors: [actor], tokens: [],
  }, { actor, ruleset: pf1eRuleset });
  assert.ok(dyingStatus.derivedStatuses.some(item => item.definitionId === 'derived-dying'));

  // 再造成 10 点致命伤害：HP 降至 -14 (<= -12 体质) -> 自动派生死亡
  pf1eRuleset.actor.applyRuntimeOperation(actor, { type: 'health.damage', amount: 10, damageType: 'lethal' });
  const deadStatus = resolveStatuses({
    schemaVersion: 4, statusDefinitions: pf1eRuleset.statuses.definitions, actors: [actor], tokens: [],
  }, { actor, ruleset: pf1eRuleset });
  assert.ok(deadStatus.derivedStatuses.some(item => item.definitionId === 'derived-dead'));
});

test('PF1e action pipeline resolves crit confirm, sneak attack, trip prone, prone melee/ranged AC, fireball half-save + terrain, and magic missile', () => {
  const byId = new Map(pf1eRuleset.actions.presets.map(action => [action.id, action]));
  assert.equal(pf1eRuleset.actions.presets.length, 30);
  for (const preset of pf1eRuleset.actions.presets) {
    assert.equal(validateActionDefinition(preset).valid, true, `invalid action preset: ${preset.id}`);
  }

  const fighter = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1', { id: 'actor-fighter' });
  const rogue = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-halfling-rogue-3', { id: 'actor-rogue' });
  const wizard = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'actor-wizard' });
  const goblin = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'actor-goblin' });

  const scene = {
    id: 'scene-1',
    tokens: [
      { id: 't-fighter', actorId: fighter.id, actorLink: true, placement: 'map', x: 8, y: 10, effects: [] },
      { id: 't-rogue', actorId: rogue.id, actorLink: true, placement: 'map', x: 9, y: 10, effects: [] },
      { id: 't-wizard', actorId: wizard.id, actorLink: true, placement: 'map', x: 2, y: 10, effects: [] },
      { id: 't-goblin', actorId: goblin.id, actorLink: false, placement: 'map', x: 10, y: 10, actorDelta: { effects: [] }, effects: [] },
    ],
  };
  const actorsById = new Map([
    [fighter.id, fighter],
    [rogue.id, rogue],
    [wizard.id, wizard],
    [goblin.id, goblin],
  ]);

  // 1) 长剑 19–20/×2：自然 19 威胁 + 确认 18 命中 -> 重击 ×2
  const critHit = executeActionPipeline({
    action: byId.get('pf1e-longsword'),
    casterToken: scene.tokens[0], casterActor: fighter,
    explicitTargetIds: ['t-goblin'], scene, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset,
    rng: sequenceRng([19, 18, 5, 7]), // (5 + 3) + (7 + 3) = 18
  });
  assert.equal(critHit.targets[0].check.critThreat, true);
  assert.equal(critHit.targets[0].check.critConfirmed, true);
  assert.equal(critHit.targets[0].check.isCrit, true);
  assert.deepEqual(critHit.targets[0].damageSegments[0].criticalTotals, [8, 10]);
  assert.equal(critHit.targets[0].totalDamage, 18);

  // 长剑自然 19 威胁 + 确认骰自然 2 未命中 -> 普通命中 ×1
  const unconfirmedCrit = executeActionPipeline({
    action: byId.get('pf1e-longsword'),
    casterToken: scene.tokens[0], casterActor: fighter,
    explicitTargetIds: ['t-goblin'], scene, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset,
    rng: sequenceRng([19, 2, 5]), // attack=19, confirm=2, 1d8=5 (+3=8 -> ×1=8)
  });
  assert.equal(unconfirmedCrit.targets[0].check.hit, true);
  assert.equal(unconfirmedCrit.targets[0].check.critThreat, true);
  assert.equal(unconfirmedCrit.targets[0].check.critConfirmed, false);
  assert.equal(unconfirmedCrit.targets[0].totalDamage, 8);

  // 2) 偷袭条件触发：目标正常或仅倒地没有额外伤害，措手不及触发 2d6
  const sneakNormal = executeActionPipeline({
    action: byId.get('pf1e-sneak-attack'),
    casterToken: scene.tokens[1], casterActor: rogue,
    explicitTargetIds: ['t-goblin'], scene, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset,
    rng: sequenceRng([18, 3]), // hit, 1d4=3
  });
  assert.equal(sneakNormal.targets[0].conditionalTriggers.length, 0);
  assert.equal(sneakNormal.targets[0].totalDamage, 3);

  const proneGoblinToken = {
    ...scene.tokens[3],
    actorDelta: { effects: statusEffectsByIds(['pf1e-prone']) },
  };
  const proneScene = { ...scene, tokens: [...scene.tokens.slice(0, 3), proneGoblinToken] };
  const sneakProne = executeActionPipeline({
    action: byId.get('pf1e-sneak-attack'),
    casterToken: proneScene.tokens[1], casterActor: rogue,
    explicitTargetIds: ['t-goblin'], scene: proneScene, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset,
    rng: sequenceRng([18, 3]), // 倒地本身不触发偷袭
  });
  assert.equal(sneakProne.targets[0].conditionalTriggers.length, 0);
  assert.equal(sneakProne.targets[0].totalDamage, 3);
  const sneakFlat = executeActionPipeline({
    action: byId.get('pf1e-sneak-attack'), casterToken: scene.tokens[1], casterActor: rogue,
    explicitTargetIds: ['t-goblin'], scene: { ...scene, tokens: [...scene.tokens.slice(0, 3),
      { ...proneGoblinToken, actorDelta: { effects: statusEffectsByIds(['pf1e-flat-footed']) } }] }, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset, rng: sequenceRng([18, 3, 4, 5]),
  });
  assert.equal(sneakFlat.targets[0].conditionalTriggers.length, 1);
  assert.equal(sneakFlat.targets[0].totalDamage, 12);

  // 3) 绊摔（CMB vs CMD）命中挂 倒地
  const tripResult = executeActionPipeline({
    action: byId.get('pf1e-trip'),
    casterToken: scene.tokens[0], casterActor: fighter,
    explicitTargetIds: ['t-goblin'], scene, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset,
    rng: sequenceRng([18]),
  });
  assert.equal(tripResult.targets[0].check.hit, true);
  assert.equal(tripResult.targets[0].check.defenseStat, 'cmd');
  assert.ok(tripResult.targets[0].applyStatuses.some(op => op.statusId === 'pf1e-prone'));

  // 4) 倒地目标防御差：近战 AC -4，远程 AC +4
  const meleeVsProne = executeActionPipeline({
    action: byId.get('pf1e-longsword'),
    casterToken: proneScene.tokens[0], casterActor: fighter,
    explicitTargetIds: ['t-goblin'], scene: proneScene, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset,
    rng: sequenceRng([10, 4]),
  });
  const rangedVsProne = executeActionPipeline({
    action: byId.get('pf1e-longbow'),
    casterToken: proneScene.tokens[0], casterActor: fighter,
    explicitTargetIds: ['t-goblin'], scene: proneScene, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset,
    rng: sequenceRng([10]),
  });
  assert.equal(rangedVsProne.targets[0].check.targetValue - meleeVsProne.targets[0].check.targetValue, 8);

  // 5) 火球术反射豁免减半 + 地形破坏预览
  const fireballSaveFail = executeActionPipeline({
    action: byId.get('pf1e-fireball'),
    casterToken: scene.tokens[2], casterActor: wizard,
    targetPoint: { x: 10, y: 10 }, scene, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset,
    mapPackage: makeTestMap(), terrainEnabled: true,
    rng: sequenceRng([2, 4, 4, 4, 4, 4]), // save fail, 5d6 = 20
  });
  assert.equal(fireballSaveFail.targets[0].check.saveSucceeded, false);
  assert.equal(fireballSaveFail.targets[0].totalDamage, 20);
  assert.equal(fireballSaveFail.terrain.enabled, true);
  assert.ok(fireballSaveFail.terrain.affectedFeatureIds.includes('door-oak'));
  assert.ok(fireballSaveFail.terrain.affectedFeatureIds.includes('crate-wood'));

  const fireballSaveSuccess = executeActionPipeline({
    action: byId.get('pf1e-fireball'),
    casterToken: scene.tokens[2], casterActor: wizard,
    targetPoint: { x: 10, y: 10 }, scene, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset,
    mapPackage: makeTestMap(), terrainEnabled: true,
    rng: sequenceRng([19, 4, 4, 4, 4, 4]), // save pass -> 20 / 2 = 10
  });
  assert.equal(fireballSaveSuccess.targets[0].check.saveSucceeded, true);
  assert.equal(fireballSaveSuccess.targets[0].totalDamage, 10);

  // 6) 魔法飞弹必中力场
  const missile = executeActionPipeline({
    action: byId.get('pf1e-magic-missile'),
    casterToken: scene.tokens[2], casterActor: wizard,
    explicitTargetIds: ['t-goblin'], scene, actorsById,
    statusDefinitions: pf1eRuleset.statuses.definitions, ruleset: pf1eRuleset,
    rng: sequenceRng([3, 3, 3]), // 3d4+3 = 12
  });
  assert.equal(missile.targets[0].check.hit, true);
  assert.equal(missile.targets[0].totalDamage, 12);
});

test('PF1e built-in PC and monster presets instantiate cleanly with safe SVG badges and template reset', async () => {
  const presets = pf1eRuleset.actor.templates.presets;
  const pcs = presets.filter(item => item.type === 'pc');
  const monsters = presets.filter(item => item.type === 'monster');
  assert.equal(pcs.length, 4);
  assert.equal(monsters.length, 8);
  assert.deepEqual(pcs.map(item => item.name), ['人类战士（1级）', '精灵法师（5级）', '矮人牧师（3级）', '半身人游荡者（3级）']);
  assert.deepEqual(monsters.map(item => item.name), ['地精战士', '骷髅兵', '兽人勇士', '灰狼', '食人魔', '中型火元素', '石像鬼', '城卫兵']);

  for (const preset of presets) {
    assert.equal(isSafeInlineSvgBadgeDataUrl(preset.img), true, `unsafe SVG badge on ${preset.id}`);
    assert.doesNotMatch(preset.img, /https?:\/\//i);
    const actor = pf1eRuleset.actor.templates.createFromPreset(preset.id);
    assert.deepEqual(pf1eRuleset.actor.validateSystem(actor.system), []);
    assert.ok(actor.system.actions.length >= 1, `preset ${preset.id} should include ready actions`);
    if (preset.type === 'monster') assert.equal(preset.actorLinkDefault, false);
    else assert.equal(preset.actorLinkDefault, true);
    // 校验通过内容迁移管线（不会被误判为非法 PNG/JPEG）
    const migrated = await prepareInlineImageMigration({ img: actor.img });
    assert.equal(migrated.migrated, false);
    assert.equal(migrated.state.img, actor.img);
    const persisted = await persistInlineImages({ img: actor.img }, { putImage: async () => { throw new Error('should not upload SVG badge'); } });
    assert.equal(persisted.img, actor.img);
  }

  // 恶意 SVG 数据 URL 仍被严格拒绝
  await assert.rejects(
    prepareInlineImageMigration({ img: 'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E%3C%2Fsvg%3E' }),
    { code: 'invalid_image_data_url' },
  );

  // 食人魔大型体型检查
  const ogre = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-ogre');
  const ogreDerived = pf1eRuleset.actor.derive(ogre);
  assert.equal(ogreDerived.size, 'large');
  assert.equal(ogre.prototypeToken.diameterMeters, 3);
  assert.equal(ogreDerived.defense.ac, 17);
  assert.equal(ogreDerived.defense.touchAc, 8);
  assert.equal(ogreDerived.combat.cmb, 9);
  assert.equal(ogreDerived.combat.cmd, 18);

  // 模板拷贝重置 HP / 法术位 / 职业资源池
  const wizard = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5');
  pf1eRuleset.actor.applyRuntimeOperation(wizard, { type: 'health.damage', amount: 10, damageType: 'lethal' });
  pf1eRuleset.actor.applyRuntimeOperation(wizard, { type: 'spellSlot.step', level: 3, amount: -2 });
  pf1eRuleset.actor.applyRuntimeOperation(wizard, { type: 'resource.step', resourceId: 'arcane-bond', amount: -1 });
  const resetSys = pf1eRuleset.actor.templates.copySystem(wizard);
  assert.equal(resetSys.runtime.health.current, 22);
  assert.equal(resetSys.runtime.spellSlots['3'].current, 2);
  assert.equal(resetSys.runtime.resources['arcane-bond'].current, 1);

  // 验证 Template Library runtime 一键导入 PC 与怪物预设
  const dispatched = [];
  const fakeButton = { type: '', className: '', textContent: '', title: '', dataset: {}, hidden: false, addEventListener() {}, remove() {} };
  const fakeApi = {
    ruleset: pf1eRuleset,
    map: { getContainer: () => ({ ownerDocument: { createElement: () => ({ ...fakeButton }), querySelector: () => ({ append() {} }) } }) },
    getState: () => ({ audienceProjection: false, preferences: { worldV2: { id: 'pf1e-world', ruleset: { id: 'pf1e', version: '1.0.0' }, actors: [], statusDefinitions: pf1eRuleset.statuses.definitions } } }),
    documents: { async dispatch(msg) { dispatched.push(msg); }, async dispatchBatch() {} },
    on: () => () => {},
    setStatus() {},
  };
  createTemplateLibrarySystem().register(fakeApi);
  assert.equal(fakeApi.library.listPresets().length, 12);
  const importedPcId = await fakeApi.library.importPreset('pf1e-preset-human-fighter-1');
  const importedMonsterId = await fakeApi.library.importPreset('pf1e-preset-goblin-warrior');
  assert.equal(dispatched.length, 2);
  assert.equal(dispatched[0].intent, 'actor.upsert');
  assert.equal(dispatched[0].data.actor.id, importedPcId);
  assert.equal(dispatched[0].data.actor.type, 'pc');
  assert.equal(dispatched[1].data.actor.id, importedMonsterId);
  assert.equal(dispatched[1].data.actor.type, 'monster');
});

test('PF1e vision computes lighting-aware ranges for normal, low-light, darkvision, blindsense, blindsight, and tremorsense', () => {
  assert.equal(pf1eRuleset.vision.visionModel, 'pf1e');

  const human = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1');
  const elf = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5');
  const dwarf = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-dwarf-cleric-3');
  const goblin = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior');
  const skeleton = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-skeleton');
  const orc = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-orc-warrior');
  const ogre = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-ogre');
  const elemental = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-fire-elemental');
  const gargoyle = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-gargoyle');

  assert.equal(human.system.senses.normalVisionFeet, 120);
  assert.equal(elf.system.senses.lowLightVision, true);
  for (const creature of [dwarf, goblin, skeleton, orc, ogre, elemental, gargoyle]) {
    assert.equal(creature.system.senses.darkvisionFeet, 60);
  }

  // 明亮光照：正常视距 120 ft = 36 m
  const humanNormal = pf1eRuleset.vision.describe(human, { lighting: 'normal' });
  assert.equal(humanNormal.visionModel, 'pf1e');
  assert.equal(humanNormal.effectiveVisionFeet, 120);
  assert.equal(humanNormal.preciseRangeMeters, 36);
  assert.equal(humanNormal.vagueRangeMeters, 36);

  // 昏暗光照：普通视觉受限（清晰 0 ft，轮廓 120 ft）；精灵昏暗视觉视距 ×2（240 ft = 72 m）
  const humanDim = pf1eRuleset.vision.describe(human, { lighting: 'dim' });
  assert.equal(humanDim.effectiveVisionFeet, 0);
  assert.equal(humanDim.preciseRangeMeters, 0);
  assert.equal(humanDim.effectiveRangeFeet, 120);
  assert.equal(humanDim.vagueRangeMeters, 36);

  const elfDim = pf1eRuleset.vision.describe(elf, { lighting: 'dim' });
  assert.equal(elfDim.effectiveVisionFeet, 240);
  assert.equal(elfDim.preciseRangeMeters, 72);
  assert.equal(elfDim.vagueRangeMeters, 72);

  // 黑暗光照：普通与昏暗视觉为 0；黑暗视觉 60 ft = 18 m
  const humanDark = pf1eRuleset.vision.describe(human, { lighting: 'dark' });
  assert.equal(humanDark.effectiveVisionFeet, 0);
  assert.equal(humanDark.preciseRangeMeters, 0);
  assert.equal(humanDark.vagueRangeMeters, 0);

  const elfDark = pf1eRuleset.vision.describe(elf, { lighting: 'dark' });
  assert.equal(elfDark.effectiveVisionFeet, 0);
  assert.equal(elfDark.vagueRangeMeters, 0);

  const dwarfDark = pf1eRuleset.vision.describe(dwarf, { lighting: 'dark' });
  assert.equal(dwarfDark.effectiveVisionFeet, 60);
  assert.equal(dwarfDark.preciseRangeMeters, 18);
  assert.equal(dwarfDark.vagueRangeMeters, 18);

  // 近距特殊感官：盲视 / 震颤感知提供精确感官，盲感补充感知轮廓
  const bat = makePf1eActor({
    system: { senses: { normalVisionFeet: 60, darkvisionFeet: 0, blindsenseFeet: 40, blindsightFeet: 20, tremorsenseFeet: 30 } },
  });
  const batDark = pf1eRuleset.vision.describe(bat, { lighting: 'dark' });
  assert.equal(batDark.effectiveVisionFeet, 30);
  assert.equal(batDark.preciseRangeMeters, 9);
  assert.equal(batDark.effectiveRangeFeet, 40);
  assert.equal(batDark.vagueRangeMeters, 12);

  // 角色卡面板可编辑 PF1e 感官字段并使用 ft 单位
  const updated = pf1eRuleset.actor.applyRuntimeOperation(human, { type: 'senses.set', field: 'darkvisionFeet', value: 60 });
  assert.equal(updated.changed, true);
  assert.equal(pf1eRuleset.vision.describe(human, { lighting: 'dark' }).effectiveVisionFeet, 60);
  const sheet = pf1eRuleset.actor.presentation.describeSheet(human);
  const sensesSection = sheet.tabs[0].sections.find(item => item.id === 'pf1e-senses');
  assert.ok(sensesSection);
  assert.equal(sensesSection.unit, 'ft');
  assert.doesNotMatch(JSON.stringify(sensesSection), /精准范围|模糊范围/);
});
