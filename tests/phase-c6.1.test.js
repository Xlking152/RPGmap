import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveActionTargets, isTargetInActionRange } from '../src/actions/targeting.js';
import { executeActionPipeline } from '../src/actions/pipeline.js';
import { buildActionResolutionData, formatActionSummaryText } from '../src/actions/resolution.js';
import { actionCardHtml } from '../src/chat/controller.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { createPf1eActorFromPreset } from '../src/rulesets/pf1e/presets.js';
import { derivePf1eActor, resolvePf1eAttribute } from '../src/rulesets/pf1e/actor.js';
import { resolvePf1eActionModifier } from '../src/rulesets/pf1e/actions.js';
import { PF1E_STATUS_DEFINITIONS } from '../src/rulesets/pf1e/statuses.js';
import { resolveStatuses } from '../src/status/model.js';
import { rollInitiativeForActor } from '../src/combat/initiative.js';
import { createCombat, sortCombatantsByInitiative } from '../src/combat/model.js';

function makeActor({ id, name, str = 10, dex = 10, con = 10, bab = 0, miscInitiative = 0, effects = [], type = 'pc', partyId = null, armorBonus = 0, baseFort = 0, baseRef = 0, baseWill = 0 } = {}) {
  return {
    id,
    name,
    type,
    partyId,
    effects,
    system: {
      schemaVersion: 1,
      identity: { size: 'medium' },
      attributes: { str, dex, con, int: 10, wis: 10, cha: 10 },
      health: { max: 20 },
      defense: { armorBonus, shieldBonus: 0, naturalArmorBonus: 0, deflectionBonus: 0, dodgeBonus: 0, miscAcBonus: 0 },
      combat: { bab, miscInitiative, speedFeet: 30, reachFeet: 5, miscAttack: 0, miscCmb: 0, miscCmd: 0 },
      saves: { baseFort, baseRef, baseWill, miscFort: 0, miscRef: 0, miscWill: 0 },
      spellcasting: { casterLevel: 1, ability: 'int', spellSlots: { '1': { current: 2, max: 2 } } },
      runtime: {
        health: { current: 20, temp: 0, nonlethal: 0, maxOverride: null },
        spellSlots: { '1': { current: 2, maxOverride: null } },
      },
      skills: [],
      resources: [],
      actions: [],
    },
  };
}

function makeToken({ id, actorId, x = 0, y = 0, diameterMeters = 1, effects = [] } = {}) {
  return {
    id,
    actorId,
    name: id,
    placement: 'map',
    x,
    y,
    diameterMeters,
    hidden: false,
    effects,
  };
}

const deterministicRng = (value = 10) => (_min, maxExclusive) => {
  if (maxExclusive <= 2) return 1;
  return Math.min(value, maxExclusive - 1);
};

test('Fix 2: isTargetInActionRange and resolveActionTargets enforce edge distance for melee and large tokens', () => {
  const mapPackage = { metersPerUnit: 1, width: 100, height: 100 };
  const caster = makeToken({ id: 'hero', actorId: 'a-hero', x: 0, y: 0, diameterMeters: 1 });
  const nearEnemy = makeToken({ id: 'near', actorId: 'a-near', x: 1.5, y: 0, diameterMeters: 1 });
  const farEnemy = makeToken({ id: 'far', actorId: 'a-far', x: 4.5, y: 0, diameterMeters: 1 });
  const largeToken = makeToken({ id: 'ogre', actorId: 'a-ogre', x: 0, y: 0, diameterMeters: 3 });
  const edgeEnemy = makeToken({ id: 'edge', actorId: 'a-edge', x: 3.0, y: 0, diameterMeters: 1 });

  // Medium vs Medium: 1.5m center - 1.0m radii = 0.5m <= 1.5m (in range)
  assert.equal(isTargetInActionRange({ origin: caster, targetPoint: nearEnemy, rangeMeters: 1.5, casterToken: caster, targetToken: nearEnemy, mapPackage }).inRange, true);
  // Medium vs Medium: 4.5m center - 1.0m radii = 3.5m > 1.5m (out of range)
  const farCheck = isTargetInActionRange({ origin: caster, targetPoint: farEnemy, rangeMeters: 1.5, casterToken: caster, targetToken: farEnemy, mapPackage });
  assert.equal(farCheck.inRange, false);
  assert.ok(Math.abs(farCheck.effectiveDistanceMeters - 3.5) < 1e-6);

  // Large (r=1.5) vs Medium (r=0.5): 3.0m center - 2.0m radii = 1.0m <= 1.5m (in range)
  assert.equal(isTargetInActionRange({ origin: largeToken, targetPoint: edgeEnemy, rangeMeters: 1.5, casterToken: largeToken, targetToken: edgeEnemy, mapPackage }).inRange, true);

  const action = pf1eRuleset.actions.presets.find(item => item.id === 'pf1e-longsword');
  const scene = { id: 's1', tokens: [caster, nearEnemy, farEnemy] };
  const actorsById = new Map([
    ['a-hero', makeActor({ id: 'a-hero', name: 'Hero', type: 'pc' })],
    ['a-near', makeActor({ id: 'a-near', name: 'Near', type: 'npc' })],
    ['a-far', makeActor({ id: 'a-far', name: 'Far', type: 'npc' })],
  ]);

  const blocked = resolveActionTargets({
    action,
    casterToken: caster,
    casterActor: actorsById.get('a-hero'),
    explicitTargetIds: ['far'],
    scene,
    actorsById,
    mapPackage,
  });
  assert.deepEqual(blocked.targetIds, []);
  assert.deepEqual(blocked.outOfRangeTargetIds, ['far']);
  assert.equal(blocked.outOfRangeTargets.length, 1);

  const allowed = resolveActionTargets({
    action,
    casterToken: caster,
    casterActor: actorsById.get('a-hero'),
    explicitTargetIds: ['near'],
    scene,
    actorsById,
    mapPackage,
  });
  assert.deepEqual(allowed.targetIds, ['near']);
  assert.deepEqual(allowed.outOfRangeTargetIds, []);
});

test('Fix 3: rollInitiativeForActor uses hydrated PF1e buffs and sorts descending with tie-breaker', () => {
  const hero = makeActor({
    id: 'a-hero',
    name: '瓦勒里乌斯',
    dex: 14, // +2
    miscInitiative: 1,
    effects: [{ id: 'e-dex', definitionId: 'custom-init', enabled: true }],
  });
  const world = {
    statusDefinitions: [
      {
        id: 'custom-init',
        name: '警觉',
        scopes: ['actor'],
        changes: [{ target: 'system.combat.initiative', mode: 'add', value: 4, bonusType: 'untyped' }],
      },
    ],
  };
  const rolled = rollInitiativeForActor({
    actor: hero,
    token: makeToken({ id: 'hero', actorId: 'a-hero' }),
    world,
    ruleset: pf1eRuleset,
    rng: deterministicRng(10),
  });
  assert.equal(rolled.die, '1d20');
  assert.equal(rolled.bonus, 7); // dex(+2) + misc(+1) + buff(+4)
  assert.equal(rolled.total, 17);

  const combat = createCombat([
    { tokenId: 'slow', actorId: 'a1' },
    { tokenId: 'fast', actorId: 'a2' },
    { tokenId: 'tie', actorId: 'a3' },
  ]);
  combat.combatants[0].initiative = 10;
  combat.combatants[1].initiative = 18;
  combat.combatants[2].initiative = 18;
  const bonuses = new Map([['combatant-fast', 2], ['combatant-tie', 5], ['combatant-slow', 0]]);
  sortCombatantsByInitiative(combat, {
    tieBreaker: (a, b) => (bonuses.get(b.id) || 0) - (bonuses.get(a.id) || 0),
  });
  assert.deepEqual(combat.combatants.map(c => c.tokenId), ['tie', 'fast', 'slow']);
});

test('Fix 4: full status hydration applies bless/haste/shaken/shield to pipeline and matches actor sheet', () => {
  const caster = makeActor({
    id: 'a-hero',
    name: '战士',
    str: 16, // +3
    dex: 12, // +1
    bab: 4,
    effects: [
      { id: 'inst-bless', definitionId: 'pf1e-bless', enabled: true },
      { id: 'inst-haste', definitionId: 'pf1e-haste', enabled: true },
    ],
  });
  const target = makeActor({
    id: 'a-goblin',
    name: '地精',
    type: 'npc',
    dex: 14, // +2
    armorBonus: 2,
    baseRef: 2,
    effects: [
      { id: 'inst-shield', definitionId: 'pf1e-shield', enabled: true },
      { id: 'inst-shaken', definitionId: 'pf1e-shaken', enabled: true },
    ],
  });
  const casterToken = makeToken({ id: 't-hero', actorId: 'a-hero', x: 0, y: 0 });
  const targetToken = makeToken({ id: 't-goblin', actorId: 'a-goblin', x: 1.5, y: 0 });

  const casterStatuses = resolveStatuses({
    schemaVersion: 4,
    statusDefinitions: PF1E_STATUS_DEFINITIONS,
    actors: [caster],
    tokens: [casterToken],
  }, { actor: caster, token: casterToken, ruleset: pf1eRuleset }).statuses;
  const targetStatuses = resolveStatuses({
    schemaVersion: 4,
    statusDefinitions: PF1E_STATUS_DEFINITIONS,
    actors: [target],
    tokens: [targetToken],
  }, { actor: target, token: targetToken, ruleset: pf1eRuleset }).statuses;

  const casterDerived = derivePf1eActor(caster, { effects: casterStatuses });
  const targetDerived = derivePf1eActor(target, { effects: targetStatuses });
  assert.equal(casterDerived.combat.meleeAttack, 9); // BAB 4 + STR 3 + bless 1 + haste 1
  assert.equal(targetDerived.defense.ac, 18); // 10 + dex 2 + armor 2 + shield 4
  assert.equal(targetDerived.saves.ref, 2); // base 2 + dex 2 + shaken -2

  // Pipeline with ONLY slim status instances on actor.effects (no inline changes!)
  const longsword = pf1eRuleset.actions.presets.find(item => item.id === 'pf1e-longsword');
  const result = executeActionPipeline({
    action: longsword,
    casterToken,
    casterActor: caster,
    explicitTargetIds: ['t-goblin'],
    scene: { id: 's1', tokens: [casterToken, targetToken] },
    actorsById: new Map([['a-hero', caster], ['a-goblin', target]]),
    statusDefinitions: PF1E_STATUS_DEFINITIONS,
    ruleset: pf1eRuleset,
    rng: deterministicRng(10),
    mapPackage: { metersPerUnit: 1, width: 100, height: 100 },
  });
  assert.equal(result.targets.length, 1);
  assert.equal(result.targets[0].check.modifier, casterDerived.combat.meleeAttack);
  assert.equal(result.targets[0].check.targetValue, targetDerived.defense.ac);
  assert.equal(result.targets[0].check.total, 19); // d20[10] + 9
  assert.equal(result.targets[0].check.hit, true);
});

test('Fix 4: negative STR modifier (-1) and @str.mod shorthand evaluate cleanly without double signs', () => {
  const weakWizard = makeActor({ id: 'a-wiz', name: '弱鸡法师', str: 8, bab: 1 }); // str mod = -1
  assert.equal(resolvePf1eAttribute(weakWizard, 'str.mod'), -1);
  assert.equal(resolvePf1eAttribute(weakWizard, 'abilities.str.mod'), -1);

  const dagger = {
    id: 'custom-dagger',
    name: '匕首',
    category: 'attack',
    rangeMeters: 1.5,
    targeting: { mode: 'single', sizeMeters: 1.5 },
    check: { kind: 'attack', attackType: 'melee', bonusFormula: '', defenseStat: 'ac' }, // empty bonusFormula fallback!
    effects: { damage: [{ formula: '1d4+@str.mod', damageType: '穿刺', woundType: 'L', label: '匕首伤害' }] },
  };
  const wizardToken = makeToken({ id: 't-wiz', actorId: 'a-wiz', x: 0, y: 0 });
  const target = makeActor({ id: 'a-dummy', name: '木桩', type: 'npc' });
  const targetToken = makeToken({ id: 't-dummy', actorId: 'a-dummy', x: 1.5, y: 0 });

  // Empty bonusFormula must fall back to meleeAttack = BAB 1 + STR -1 = 0
  assert.equal(resolvePf1eActionModifier({ action: dagger, kind: 'attack', bonusFormula: '', casterActor: weakWizard }), 0);

  const result = executeActionPipeline({
    action: dagger,
    casterToken: wizardToken,
    casterActor: weakWizard,
    explicitTargetIds: ['t-dummy'],
    scene: { id: 's1', tokens: [wizardToken, targetToken] },
    actorsById: new Map([['a-wiz', weakWizard], ['a-dummy', target]]),
    statusDefinitions: PF1E_STATUS_DEFINITIONS,
    ruleset: pf1eRuleset,
    rng: deterministicRng(3), // attack roll = 3+0=3 (miss), let's make attack hit with 12
    mapPackage: { metersPerUnit: 1, width: 100, height: 100 },
  });
  assert.equal(result.targets[0].check.modifier, 0);

  const hitResult = executeActionPipeline({
    action: dagger,
    casterToken: wizardToken,
    casterActor: weakWizard,
    explicitTargetIds: ['t-dummy'],
    scene: { id: 's1', tokens: [wizardToken, targetToken] },
    actorsById: new Map([['a-wiz', weakWizard], ['a-dummy', target]]),
    statusDefinitions: PF1E_STATUS_DEFINITIONS,
    ruleset: pf1eRuleset,
    rng: (_min, maxExclusive) => (maxExclusive === 21 ? 15 : 3), // d20=15 (hit), d4=3 -> 3-1=2
    mapPackage: { metersPerUnit: 1, width: 100, height: 100 },
  });
  assert.equal(hitResult.targets[0].check.hit, true);
  assert.equal(hitResult.targets[0].damageSegments[0].formula, '1d4-1');
  assert.equal(hitResult.targets[0].damageSegments[0].amount, 2);
});

test('Phase C.6.2: old-save human fighter bonus fallback, shorthand @meleeAttack, and modifierSources in chat card', () => {
  const fighter = createPf1eActorFromPreset('pf1e-preset-human-fighter-1');
  fighter.id = 'a-hf';
  fighter.name = '人类战士';
  const fighterToken = makeToken({ id: 't-hf', actorId: 'a-hf', x: 0, y: 0 });
  fighterToken.name = '人类战士';

  const goblin = makeActor({ id: 'a-gob', name: '地精斥候', type: 'npc', dex: 14, armorBonus: 2 });
  const goblinToken = makeToken({ id: 't-gob', actorId: 'a-gob', x: 1.5, y: 0 });
  goblinToken.name = '地精斥候';

  const longsword = fighter.system.actions[0]; // @combat.meleeAttack+1
  assert.equal(resolvePf1eAttribute(fighter, 'meleeAttack'), 4);
  assert.equal(resolvePf1eActionModifier({ action: longsword, kind: 'attack', bonusFormula: '0', casterActor: fighter }), 4);
  assert.equal(resolvePf1eActionModifier({ action: longsword, kind: 'attack', bonusFormula: '@meleeAttack+1', casterActor: fighter }), null);

  const shortAction = { ...longsword, check: { ...longsword.check, bonusFormula: '@meleeAttack+1' } };
  const shortRes = executeActionPipeline({
    action: shortAction,
    casterToken: fighterToken,
    casterActor: fighter,
    explicitTargetIds: ['t-gob'],
    scene: { id: 's1', tokens: [fighterToken, goblinToken] },
    actorsById: new Map([['a-hf', fighter], ['a-gob', goblin]]),
    statusDefinitions: PF1E_STATUS_DEFINITIONS,
    ruleset: pf1eRuleset,
    rng: (_min, maxExclusive) => (maxExclusive === 21 ? 12 : 4),
    mapPackage: { metersPerUnit: 1, width: 100, height: 100 },
  });
  assert.equal(shortRes.targets[0].check.modifier, 5);
  assert.equal(shortRes.targets[0].check.total, 17);
  assert.ok(shortRes.targets[0].check.modifierSources.some(s => s.label === 'BAB' && s.value === 1));
  assert.ok(shortRes.targets[0].check.modifierSources.some(s => s.label === '力量修正' && s.value === 3));
  assert.ok(shortRes.targets[0].check.modifierSources.some(s => s.value === 1 && s.label.includes('调整')));

  const zeroAction = { ...longsword, check: { ...longsword.check, bonusFormula: '0' } };
  const zeroRes = executeActionPipeline({
    action: zeroAction,
    casterToken: fighterToken,
    casterActor: fighter,
    explicitTargetIds: ['t-gob'],
    scene: { id: 's1', tokens: [fighterToken, goblinToken] },
    actorsById: new Map([['a-hf', fighter], ['a-gob', goblin]]),
    statusDefinitions: PF1E_STATUS_DEFINITIONS,
    ruleset: pf1eRuleset,
    rng: (_min, maxExclusive) => (maxExclusive === 21 ? 12 : 4),
    mapPackage: { metersPerUnit: 1, width: 100, height: 100 },
  });
  assert.equal(zeroRes.targets[0].check.modifier, 4);

  const resolutionData = buildActionResolutionData(shortRes, { resolutionId: 'res-hf-1', status: 'applied' });
  const summary = formatActionSummaryText(resolutionData);
  assert.match(summary, /人类战士 → 地精斥候/);
  assert.ok(Array.isArray(resolutionData.targets[0].check.modifierSources));
  assert.ok(resolutionData.targets[0].check.modifierSources.length >= 3);

  const html = actionCardHtml(resolutionData, { isGm: true });
  assert.match(html, /人类战士 → 地精斥候/);
  assert.match(html, /骰面 d20: 12/);
  assert.match(html, /BAB \+1/);
  assert.match(html, /力量修正 \+3/);
});
