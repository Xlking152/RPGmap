import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  executeActionPipeline,
  buildActionResolutionData,
  applyActionResolutionToState,
  normalizeActionDefinition,
  validateActionDefinition,
} from '../src/actions/index.js';
import { actionCardHtml } from '../src/chat/controller.js';
import { createInitialState } from '../src/engine/state.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { prepareRuleset, RULESET_API_VERSION } from '../src/ruleset/contract.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';

function sequenceRng(values) {
  let index = 0;
  return (min, maxExclusive) => {
    const value = values[index % values.length];
    index += 1;
    assert.ok(value >= min && value < maxExclusive, `RNG mock value ${value} out of [${min}, ${maxExclusive})`);
    return value;
  };
}

function makeSimpleActor(id, name, type, { hp = 20, ac = 14, saves = {}, partyId = null, effects = [] } = {}) {
  return {
    id,
    name,
    type,
    partyId,
    img: null,
    prototypeToken: { texture: { src: null }, color: '#3d9b63', diameterMeters: 1, showName: true },
    publicProfile: { summary: '' },
    organization: { folderId: null, sort: 0 },
    system: {
      schemaVersion: 3,
      currentFormId: 'form-1',
      forms: [{
        id: 'form-1',
        name: '默认',
        source: { type: 'manual' },
        healthBase: { baseMax: hp },
        resourceBases: {},
        attributes: [],
        checks: { skills: [], saves: [] },
        badStatuses: [],
        combat: { attacks: [], defenses: [] },
      }],
      defense: { ac, touchAc: Math.max(10, ac - 2) },
      saves: { fort: saves.fort ?? 0, ref: saves.ref ?? 0, will: saves.will ?? 0 },
      runtime: {
        resources: {},
        customResources: [],
        attributeAdjustments: {},
        detectionOverrides: {},
        badStatuses: {},
        health: { mode: 'simple', maxOverride: null, current: hp, wounds: { bashing: 0, lethal: 0, aggravated: 0 } },
      },
    },
    effects,
  };
}

function buildWorldFixture() {
  const mapPackage = {
    ...createMinimalReferencePackage(),
    metersPerUnit: 1,
    features: [{
      id: 'wall-destructible-1',
      name: '木质矮墙',
      category: 'wall',
      mode: 'object',
      destructible: true,
      center: [10, 10],
      polygon: [[8, 8], [12, 8], [12, 12], [8, 12], [8, 8]],
    }],
  };
  const state = createInitialState(mapPackage);
  const hero = makeSimpleActor('actor-hero', '林越', 'pc', { hp: 30, ac: 15, partyId: 'party-a' });
  const enemy = makeSimpleActor('actor-enemy', '丧尸', 'monster', { hp: 25, ac: 14, saves: { ref: 2 }, partyId: 'party-enemy' });
  state.preferences.entitySystem = {
    schemaVersion: 4,
    statusDefinitions: [...infiniteHorrorRuleset.statuses.definitions],
    actors: [hero, enemy],
    tokens: [
      { id: 'tok-hero', actorId: 'actor-hero', actorLink: true, placement: 'map', x: 5, y: 10, diameterMeters: 1, effects: [] },
      { id: 'tok-enemy', actorId: 'actor-enemy', actorLink: false, placement: 'map', x: 10, y: 10, diameterMeters: 1, effects: [] },
    ],
  };
  const world = createWorldV2FromRuntimeState(state, {
    mapPackage,
    ruleset: infiniteHorrorRuleset,
    worldId: 'w-actions',
    worldName: 'Actions World',
  });
  const canonical = projectWorldV2ToRuntimeState(state, world, { mapPackage, ruleset: infiniteHorrorRuleset });
  return { state: canonical, mapPackage };
}

test('ruleset actions contract stays backward compatible with RULESET_API_VERSION = 1', () => {
  assert.equal(RULESET_API_VERSION, 1);
  const minimal = prepareRuleset(minimalRuleset);
  assert.deepEqual(minimal.actions.presets, []);
  assert.equal(minimal.actions.resolveActionModifier, null);
  assert.equal(minimal.actions.evaluateActionCheck, null);

  assert.ok(infiniteHorrorRuleset.actions.presets.length >= 2);
  assert.equal(typeof infiniteHorrorRuleset.actions.resolveActionModifier, 'function');
  assert.equal(typeof infiniteHorrorRuleset.actions.evaluateActionCheck, 'function');

  assert.equal(validateActionDefinition({}).valid, false);
  const normalized = normalizeActionDefinition({
    id: 'test-crit',
    name: '重击斩',
    category: 'attack',
    check: { kind: 'attack', critThreatMin: 19, critMultiplier: 2 },
    effects: { damage: [{ formula: '1d8+3', woundType: 'L', damageType: '挥砍' }] },
  });
  assert.equal(normalized.check.critThreatMin, 19);
  assert.equal(normalized.check.critMultiplier, 2);
});

test('4-stage pipeline: attack hit + critical threat confirmation multiplies damage and applies status with duration', () => {
  const { state, mapPackage } = buildWorldFixture();
  const world = state.preferences.worldV2;
  const scene = world.scenes[0];
  const actorsById = new Map(world.actors.map(a => [a.id, a]));
  const action = {
    id: 'keen-blade',
    name: '锋锐长剑',
    category: 'attack',
    targeting: { mode: 'single' },
    check: { kind: 'attack', attackType: 'melee', bonusFormula: '5', critThreatMin: 19, critMultiplier: 2, confirmCrit: true },
    effects: {
      damage: [{ formula: '1d8+3', damageType: '挥砍', woundType: 'L' }],
      applyStatuses: [{ statusId: 'status-bleeding', stacks: 1, duration: { unit: 'turns', value: 2 }, trigger: 'onCrit' }],
    },
  };

  // RNG 顺序：攻击骰 19（威胁！），确认骰 12（12+5=17 >= AC 14 确认重击！），伤害骰 6（6+3=9，×2=18）
  // The old fixture accidentally authorized a 5 m melee attack without reach.
  assert.throws(()=>executeActionPipeline({action,casterToken:scene.tokens[0],casterActor:actorsById.get('actor-hero'),
    explicitTargetIds:['tok-enemy'],scene,actorsById,mapPackage,ruleset:infiniteHorrorRuleset,
    origin:scene.tokens[1],rng:()=>assert.fail('out-of-range roll')}),{code:'target_out_of_range'});
  scene.tokens[1].x=7;
  const critRun = executeActionPipeline({
    action,
    casterToken: scene.tokens[0],
    casterActor: actorsById.get('actor-hero'),
    explicitTargetIds: ['tok-enemy'],
    scene,
    actorsById,
    statusDefinitions: world.statusDefinitions,
    ruleset: infiniteHorrorRuleset,
    mapPackage,
    rng: sequenceRng([19, 12, 6]),
  });

  const t1 = critRun.targets[0];
  assert.equal(t1.check.hit, true);
  assert.equal(t1.check.critThreat, true);
  assert.equal(t1.check.critConfirmed, true);
  assert.equal(t1.check.isCrit, true);
  assert.equal(t1.totalDamage, 18);
  assert.equal(t1.applyStatuses.length, 1);
  assert.equal(t1.applyStatuses[0].statusId, 'status-bleeding');
  assert.deepEqual(t1.applyStatuses[0].duration, { unit: 'turns', value: 2 });

  // 确认未通过（攻击骰 19，确认骰 2 -> 2+5=7 < AC 14）：按普通命中结算，不挂 onCrit Buff
  const unconfirmedRun = executeActionPipeline({
    action,
    casterToken: scene.tokens[0],
    casterActor: actorsById.get('actor-hero'),
    explicitTargetIds: ['tok-enemy'],
    scene,
    actorsById,
    statusDefinitions: world.statusDefinitions,
    ruleset: infiniteHorrorRuleset,
    mapPackage,
    rng: sequenceRng([19, 2, 6]),
  });
  const t2 = unconfirmedRun.targets[0];
  assert.equal(t2.check.hit, true);
  assert.equal(t2.check.critThreat, true);
  assert.equal(t2.check.critConfirmed, false);
  assert.equal(t2.check.isCrit, false);
  assert.equal(t2.totalDamage, 9);
  assert.equal(t2.applyStatuses.length, 0);
});

test('4-stage pipeline: save half/negates, conditional Buff extra damage, status duration decay, and terrain destruction', () => {
  const { state, mapPackage } = buildWorldFixture();
  const world = state.preferences.worldV2;
  const scene = world.scenes[0];
  // 给丧尸预挂「燃烧」状态（syntheticActor delta）
  scene.tokens[1].actorDelta.effects = [{
    id: 'eff-burn-pre',
    definitionId: 'status-burning',
    stacks: 1,
    enabled: true,
    note: '',
    duration: { unit: 'turns', initial: 3, remaining: 3 },
  }];
  const actorsById = new Map(world.actors.map(a => [a.id, a]));

  const fireball = {
    id: 'fire-blast',
    name: '爆燃火球',
    category: 'spell',
    targeting: { mode: 'circle', sizeMeters: 5, includeAllies: true, includeSelf: false },
    check: { kind: 'save', saveAbility: 'ref', dc: 14, saveOutcome: 'half' },
    effects: {
      damage: [{ formula: '2d6', damageType: '火焰', woundType: 'L' }],
      conditionalEffects: [{
        label: '引燃爆发',
        whenTargetHasStatus: ['status-burning'],
        extraDamage: [{ formula: '1d6', damageType: '火焰', woundType: 'A' }],
      }],
      applyStatuses: [{ statusId: 'status-poisoned', stacks: 1, duration: { unit: 'rounds', value: 2 }, trigger: 'onSaveFail' }],
    },
    terrain: { enabled: true, damageValue: 12, affectsWalls: true, affectsDestructible: true, craterEnabled: true },
  };

  // 豁免成功：1d20+2 -> 掷出 15 -> 17 >= 14；主伤害 2d6 (4,6=10)，条件引燃 1d6 (6) -> 减半：5 + 3 = 8
  const halfRun = executeActionPipeline({
    action: fireball,
    casterToken: scene.tokens[0],
    casterActor: actorsById.get('actor-hero'),
    targetPoint: { x: 10, y: 10 },
    scene,
    actorsById,
    statusDefinitions: world.statusDefinitions,
    ruleset: infiniteHorrorRuleset,
    mapPackage,
    rng: sequenceRng([15, 4, 6, 6]),
  });
  assert.equal(halfRun.targets.length, 1);
  assert.equal(halfRun.targets[0].check.saveSucceeded, true);
  assert.equal(halfRun.targets[0].totalDamage, 8);
  assert.equal(halfRun.targets[0].conditionalTriggers.length, 1);
  assert.equal(halfRun.targets[0].applyStatuses.length, 0); // onSaveFail 不触发
  assert.equal(halfRun.terrain.enabled, true);
  assert.deepEqual(halfRun.terrain.affectedFeatureIds, ['wall-destructible-1']);

  // 豁免失败：1d20+2 -> 掷出 5 -> 7 < 14；主伤害 10，引燃 6 -> 全额 16 + 挂中毒 2 轮
  const failRun = executeActionPipeline({
    action: fireball,
    casterToken: scene.tokens[0],
    casterActor: actorsById.get('actor-hero'),
    targetPoint: { x: 10, y: 10 },
    scene,
    actorsById,
    statusDefinitions: world.statusDefinitions,
    ruleset: infiniteHorrorRuleset,
    mapPackage,
    rng: sequenceRng([5, 4, 6, 6]),
  });
  assert.equal(failRun.targets[0].check.saveSucceeded, false);
  assert.equal(failRun.targets[0].totalDamage, 16);
  assert.equal(failRun.targets[0].applyStatuses[0].statusId, 'status-poisoned');

  // 应用结算并验证 HP、Buff 与地形破坏 + combat.advance 自动递减持续轮数
  const resData = buildActionResolutionData(failRun, { resolutionId: 'res-test-1', status: 'pending', mode: 'gm-review' });
  const applied = applyActionResolutionToState(state, resData, {
    ruleset: infiniteHorrorRuleset,
    mapPackage,
    source: { role: 'gm' },
  });
  assert.equal(applied.summary.terrainApplied, true);
  assert.ok(applied.state.preferences.worldV2.scenes[0].sceneEvents.length >= 1);
  const enemyToken = applied.state.preferences.worldV2.scenes[0].tokens[1];
  assert.equal(enemyToken.actorDelta.system.runtime.health.current, 9); // 25 - 16 = 9
  const poisonEffect = enemyToken.actorDelta.effects.find(e => e.definitionId === 'status-poisoned');
  assert.equal(poisonEffect.duration.remaining, 2);

  // 开启战斗并推进一轮，验证中毒 duration 自动减 1
  let nextState = applied.state;
  nextState.preferences.combatSystem = {
    schemaVersion: 1,
    combat: {
      state: 'active',
      round: 1,
      turnIndex: 0,
      combatants: [{ tokenId: 'tok-enemy', actorId: 'actor-enemy', initiative: 10 }],
    },
  };
  const advanced = applyWorldOperations(nextState, [{ type: 'combat.advance', payload: {} }], {
    ruleset: infiniteHorrorRuleset,
    mapPackage,
  });
  const afterPoison = advanced.state.preferences.worldV2.scenes[0].tokens[1].actorDelta.effects
    .find(e => e.definitionId === 'status-poisoned');
  assert.equal(afterPoison.duration.remaining, 1);

  // 豁免免伤（negates）
  const charm = {
    ...fireball,
    check: { kind: 'save', saveAbility: 'will', dc: 14, saveOutcome: 'negates' },
  };
  const negatedRun = executeActionPipeline({
    action: charm,
    casterToken: scene.tokens[0],
    casterActor: actorsById.get('actor-hero'),
    targetPoint: { x: 10, y: 10 },
    scene,
    actorsById,
    statusDefinitions: world.statusDefinitions,
    ruleset: infiniteHorrorRuleset,
    mapPackage,
    rng: sequenceRng([18]),
  });
  assert.equal(negatedRun.targets[0].totalDamage, 0);
});

test('area actions pass through a new slab opening and respect the action height and terrain switch', () => {
  const { state, mapPackage } = buildWorldFixture();
  const world = state.preferences.worldV2, scene = world.scenes[0];
  Object.assign(scene.tokens[0], { floorId:'upper', elevationMeters:3 });
  Object.assign(scene.tokens[1], { floorId:'lower', elevationMeters:0 });
  mapPackage.floors = [
    { id:'lower', floorIndex:0, baseElevationMeters:0, zRange:[0,3] },
    { id:'upper', floorIndex:1, baseElevationMeters:3, zRange:[3,6],
      floorSlab:{ polygon:[[0,0],[25,0],[25,25],[0,25]] } },
  ];
  const action = {
    id:'burst', name:'爆破', category:'ability',
    targeting:{ mode:'circle', sizeMeters:4, includeSelf:false },
    effects:{ damage:[{ formula:'1d6', woundType:'L' }] },
    terrain:{ enabled:true, damageValue:1 },
  };
  const options = { action, casterToken:scene.tokens[0], casterActor:world.actors[0], scene, mapPackage,
    actorsById:new Map(world.actors.map(a => [a.id, a])), ruleset:infiniteHorrorRuleset,
    targetPoint:{ x:10, y:10 }, rng:sequenceRng([3]) };
  assert.deepEqual(executeActionPipeline({ ...options, terrainEnabled:false }).targeting.targetIds, []);
  const run = executeActionPipeline(options);
  assert.deepEqual(run.targeting.targetIds, ['tok-enemy']);
  assert.equal(run.terrain.destructionTier, 'L4');
  const data = buildActionResolutionData(run, { resolutionId:'burst' });
  const done = applyActionResolutionToState(state, data, options).state;
  const after = done.preferences.worldV2.scenes[0];
  assert.equal(after.sceneEvents.at(-1).floorSlabHits[0].floorId, 'upper');
  assert.deepEqual(executeActionPipeline({ ...options, scene: after, terrainEnabled:false }).targeting.targetIds, ['tok-enemy']);
  action.targeting.sizeMeters = 1;
  assert.deepEqual(executeActionPipeline({ ...options, scene: after, terrainEnabled:false }).targeting.targetIds, []);
});

test('actionCardHtml renders pending GM controls only for GM and escapes untrusted names', () => {
  const data = {
    kind: 'action-resolution',
    resolutionId: 'res-card-1',
    status: 'pending',
    mode: 'gm-review',
    action: { id: 'a1', name: '<script>x</script>', category: 'spell', description: 'desc' },
    caster: { name: '法师' },
    targets: [{
      tokenId: 't1',
      targetName: '哥布林',
      check: { kind: 'attack', label: '重击命中 ×2', isCrit: true, critMultiplier: 2 },
      damageSegments: [{ label: '火焰', formula: '2d6', woundType: 'L', damageType: '火焰', rawTotal: 7, critMultiplier: 2, saveMultiplier: 1, amount: 14 }],
      totalDamage: 14,
      totalHealing: 0,
      applyStatuses: [{ statusId: 'status-burning', label: '燃烧', duration: { unit: 'turns', value: 3 } }],
      removeStatuses: [],
      conditionalTriggers: [],
      skipped: false,
    }],
    terrain: { enabled: true, damageValue: 10, affectedFeatureIds: ['wall-1'], craterEnabled: true, applied: false },
  };

  const gmHtml = actionCardHtml(data, { isGm: true });
  assert.match(gmHtml, /data-action-resolve="apply"/);
  assert.match(gmHtml, /data-action-resolve="dismiss"/);
  assert.match(gmHtml, /data-action-damage="t1"/);
  assert.match(gmHtml, /data-action-skip="t1"/);
  assert.match(gmHtml, /data-action-terrain="res-card-1"/);
  assert.doesNotMatch(gmHtml, /<script>/);
  assert.match(gmHtml, /&lt;script&gt;x&lt;\/script&gt;/);

  const playerHtml = actionCardHtml(data, { isGm: false });
  assert.doesNotMatch(playerHtml, /data-action-resolve/);
  assert.doesNotMatch(playerHtml, /data-action-damage/);
  assert.match(playerHtml, /等待 GM 审批结算/);
  assert.match(playerHtml, /<details[^>]*\sopen>/);
  assert.match(gmHtml, /<details[^>]*\sopen>/);
});

test('actionCardHtml defaults open and renders full d20 attack, crit confirm, save, damage formula, and HP diff', () => {
  const attackCard = {
    kind: 'action-resolution',
    resolutionId: 'res-detail-atk',
    status: 'applied',
    mode: 'auto',
    action: { id: 'longsword', name: '长剑', category: 'attack', description: '' },
    caster: { name: '战士' },
    targets: [{
      tokenId: 'gob-1',
      targetName: '地精',
      check: {
        kind: 'attack',
        hit: true,
        isCrit: true,
        critThreat: true,
        critConfirmed: true,
        critMultiplier: 2,
        natural: 19,
        modifier: 4,
        total: 23,
        targetValue: 16,
        defenseLabel: 'AC',
        confirmNatural: 18,
        confirmModifier: 4,
        confirmTotal: 22,
        roll: { expression: '1d20+4', normalized: '1d20+4', rolls: [19], total: 23 },
        confirmRoll: { expression: '1d20+4', normalized: '1d20+4', rolls: [18], total: 22 },
      },
      damageSegments: [{
        label: '长剑伤害',
        formula: '1d8+3',
        damageType: '挥砍',
        woundType: 'L',
        rawTotal: 10,
        critMultiplier: 2,
        saveMultiplier: 1,
        amount: 20,
        roll: { expression: '1d8+3', normalized: '1d8+3', rolls: [7], total: 10 },
      }],
      totalDamage: 20,
      appliedDamage: 20,
      totalHealing: 0,
      beforeHealth: '25 / 30',
      afterHealth: '5 / 30',
      appliedStatuses: [],
      removedStatuses: [],
      conditionalTriggers: [],
      skipped: false,
    }],
    resolvedBy: { name: '本地 GM' },
  };
  const atkHtml = actionCardHtml(attackCard, { isGm: false });
  assert.match(atkHtml, /<details[^>]*\sopen>/);
  assert.match(atkHtml, /d20 \[19\] \+ 4 = 23 vs AC 16 → 重击 ×2/);
  assert.match(atkHtml, /重击确认：d20 \[18\] \+ 4 = 22 vs AC 16 → 确认/);
  assert.match(atkHtml, /1d8\+3 \[7\] = 10 ×2 重击 → 20 \(挥砍\)/);
  assert.match(atkHtml, /HP 25 \/ 30 → 5 \/ 30/);

  const saveCard = {
    kind: 'action-resolution',
    resolutionId: 'res-detail-save',
    status: 'applied',
    mode: 'auto',
    action: { id: 'fireball', name: '火球术', category: 'spell', description: '' },
    caster: { name: '法师' },
    targets: [{
      tokenId: 'gob-2',
      targetName: '兽人',
      check: {
        kind: 'save',
        saveAbility: 'ref',
        saveOutcome: 'half',
        saveSucceeded: true,
        damageMultiplier: 0.5,
        natural: 15,
        modifier: 4,
        total: 19,
        dc: 16,
        targetValue: 16,
        roll: { expression: '1d20+4', normalized: '1d20+4', rolls: [15], total: 19 },
      },
      damageSegments: [{
        label: '火球术',
        formula: '5d6',
        damageType: '火焰',
        woundType: 'L',
        rawTotal: 20,
        critMultiplier: 1,
        saveMultiplier: 0.5,
        amount: 10,
        roll: { expression: '5d6', normalized: '5d6', rolls: [4, 5, 3, 4, 4], total: 20 },
      }],
      totalDamage: 10,
      appliedDamage: 10,
      totalHealing: 0,
      beforeHealth: '15 / 15',
      afterHealth: '5 / 15',
      appliedStatuses: [],
      removedStatuses: [],
      conditionalTriggers: [],
      skipped: false,
    }],
  };
  const saveHtml = actionCardHtml(saveCard, { isGm: false });
  assert.match(saveHtml, /<details[^>]*\sopen>/);
  assert.match(saveHtml, /反射 d20 \[15\] \+ 4 = 19 vs DC 16 → 成功\(减半\)/);
  assert.match(saveHtml, /5d6 \[4, 5, 3, 4, 4\] = 20 ×0\.5 豁免 → 10 \(火焰\)/);
  assert.match(saveHtml, /HP 15 \/ 15 → 5 \/ 15/);
});

test('server authoritative action.cast and action.resolve enforce auto/gm-review, GM edits, idempotency and permissions', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-actions-server-'));
  const startServer = async () => {
    const child = spawn(process.execPath, ['deployment/local-server/server.mjs'], {
      env: {
        ...process.env,
        RPGMAP_DATA_DIR: root,
        RPGMAP_MANAGER_SECRET: 'act-mgr',
        RPGMAP_GM_SECRET: 'act-gm',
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
    return { child, port, exited, stop };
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
      headers: { Origin: url, 'x-rpgmap-manager': 'act-mgr' },
      ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
    });
    const health = await (await api('/api/health')).json();
    const mapBytes = buildMapArchive({ data: createMinimalReferencePackage() });
    const map = await (await api('/api/manage/maps', { method: 'POST', body: mapBytes })).json();
    const world = await (await api('/api/manage/worlds', {
      method: 'POST',
      body: { name: 'Actions World', ruleset: { id: infiniteHorrorRuleset.id, version: infiniteHorrorRuleset.version }, mapPackage: { id: map.id, version: map.version } },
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
          ...(role === 'gm' ? { gmSecret: 'act-gm' } : {}), ...extra,
        }));
        const res = await welcome;
        assert.equal(res.type, 'welcome', JSON.stringify(res));
        return ws;
      };
      const snapshot = ws => {
        const p = receive(ws, m => m.type === 'world.snapshot' && m.reason === 'request');
        ws.send(JSON.stringify({ type: 'world.snapshot.request' }));
        return p;
      };
      const sendWorldOp = async (ws, opId, ops) => {
        const snap = await snapshot(ws);
        const ackP = receive(ws, m => m.operationId === opId && (m.type === 'world.operation.ack' || m.type === 'world.operation.denied'));
        ws.send(JSON.stringify({ type: 'world.operation', operationId: opId, baseRevision: snap.revision, operations: ops }));
        const ack = await ackP;
        assert.equal(ack.type, 'world.operation.ack', JSON.stringify(ack));
        return ack;
      };

      const gm = await connect('gm');
      const gmInit = await snapshot(gm);
      const sceneId = gmInit.state.preferences.worldV2.activeSceneId;

      // 创建两个角色与对应棋子
      const hero = makeSimpleActor('actor-hero', '主角', 'pc', { hp: 30, ac: 14, partyId: 'party-a' });
      const mob = makeSimpleActor('actor-mob', '怪物', 'monster', { hp: 30, ac: 12, partyId: 'party-b' });
      await sendWorldOp(gm, 'seed-actors', [
        { type: 'actor.upsert', payload: { actor: hero } },
        { type: 'actor.upsert', payload: { actor: mob } },
        { type: 'token.create', payload: { sceneId, token: { id: 'tok-hero', actorId: 'actor-hero', actorLink: true, placement: 'map', x: 5, y: 5, diameterMeters: 1, effects: [] } } },
        // Monster tokens default to GM-only. This positive cast requires a visible opponent
        // while its private sheet and applied HP remain restricted.
        { type: 'token.create', payload: { sceneId, token: { id: 'tok-mob', actorId: 'actor-mob', actorLink: false, placement: 'map', x: 6, y: 5, diameterMeters: 1, effects: [], visibility: { mode: 'public', userIds: [] } } } },
      ]);

      // 创建 Player 并赋予 hero OWNER 权限
      const claimPromise = receive(gm, m => m.type === 'access.claim');
      gm.send(JSON.stringify({ type: 'access.user.create', name: 'Player One', ownership: { 'actor-hero': 'owner' }, defaultActorId: 'actor-hero' }));
      const player = await connect('player', { claimCode: (await claimPromise).claimCode });

      // 1. auto 模式：玩家用自己的角色施放确定性动作（自动扣血 + 广播 applied 战报卡）
      const deterministicStrike = {
        id: 'test-auto-strike',
        name: '精准直击',
        category: 'attack',
        targeting: { mode: 'single' },
        check: { kind: 'none' },
        effects: { damage: [{ formula: '5', woundType: 'L', damageType: '钝击' }] },
      };
      const staleCast = receive(player, m => m.operationId === 'cast-other-scene' && m.type.startsWith('action.cast.'));
      player.send(JSON.stringify({
        type: 'action.cast', operationId: 'cast-other-scene', sceneId: 'stale-scene',
        casterTokenId: 'tok-hero', targetIds: ['tok-mob'], action: deterministicStrike,
      }));
      assert.equal((await staleCast).code, 'scene_not_active');
      const blast = { id:'map-blast', name:'爆破', category:'ability', targeting:{ mode:'circle', sizeMeters:2 },
        terrain:{ enabled:true, damageValue:1 }, environmentDestruction:{ mode:'to_rubble' } };
      const castBlast = operationId => {
        const response = receive(player, m => m.operationId === operationId && m.type.startsWith('action.cast.'));
        player.send(JSON.stringify({ type:'action.cast', operationId, casterTokenId:'tok-hero', targetPoint:{x:12,y:12},
          action:{ ...blast, environmentDestruction:{ mode:'obliterate', pitDepthMeters:99 } } }));
        return response;
      };
      assert.equal((await castBlast('unlisted-terrain')).code, 'action_terrain_forbidden');
      const denied = receive(player, m => m.operationId === 'self-terrain' && m.type.startsWith('world.operation.'));
      player.send(JSON.stringify({ type:'world.operation', operationId:'self-terrain', baseRevision:(await snapshot(player)).revision,
        operations:[{ type:'actor.action.upsert', payload:{ actorId:'actor-hero', action:blast } }] }));
      assert.equal((await denied).code, 'action_terrain_forbidden');
      await sendWorldOp(gm, 'save-terrain-action', [{ type:'world.action.upsert', payload:{ action:blast } }]);
      const approved = await castBlast('registered-terrain');
      assert.equal(approved.type, 'action.cast.ack', JSON.stringify(approved));
      const damage = (await snapshot(gm)).state.preferences.worldV2.scenes[0].sceneEvents.at(-1);
      assert.equal(damage.destructionTier, 'L1');
      assert.equal(damage.areaSnapshot.pitDepthMeters, undefined);
      const autoAckP = receive(player, m => m.operationId === 'cast-auto-1' && m.type.startsWith('action.cast.'));
      player.send(JSON.stringify({
        type: 'action.cast',
        operationId: 'cast-auto-1',
        casterTokenId: 'tok-hero',
        targetIds: ['tok-mob'],
        action: deterministicStrike,
      }));
      const autoAck = await autoAckP;
      assert.equal(autoAck.type, 'action.cast.ack', JSON.stringify(autoAck));
      assert.equal(autoAck.mode, 'auto');
      assert.equal(autoAck.status, 'applied');
      const afterAuto = await snapshot(gm);
      const mobAfterAuto = afterAuto.state.preferences.worldV2.scenes[0].tokens.find(t => t.id === 'tok-mob');
      assert.equal(mobAfterAuto.actorDelta.system.runtime.health.current, 25); // 30 - 5

      // 2. 切换 World 为 gm-review 模式，施放后先挂起 pending（HP 不变！）
      await sendWorldOp(gm, 'switch-gm-review', [
        { type: 'world.settings.patch', payload: { patch: { combatResolutionMode: 'gm-review' } } },
      ]);
      const reviewCastP = receive(gm, m => m.operationId === 'cast-review-1' && m.type.startsWith('action.cast.'));
      gm.send(JSON.stringify({
        type: 'action.cast',
        operationId: 'cast-review-1',
        casterTokenId: 'tok-hero',
        targetIds: ['tok-mob'],
        action: deterministicStrike,
      }));
      const reviewAck = await reviewCastP;
      assert.equal(reviewAck.type, 'action.cast.ack', JSON.stringify(reviewAck));
      assert.equal(reviewAck.mode, 'gm-review');
      assert.equal(reviewAck.status, 'pending');
      const pendingResId = reviewAck.resolutionId;

      const duringPending = await snapshot(gm);
      assert.equal(duringPending.state.preferences.chatSystem.messages.find(m => m.data?.resolutionId === pendingResId).data.sceneId, sceneId);
      const otherScene = { ...structuredClone(duringPending.state.preferences.worldV2.scenes[0]), id: 'arena-other', name: 'Arena copy' };
      await sendWorldOp(gm, 'activate-second-arena', [
        { type: 'scene.upsert', payload: { scene: otherScene } },
        { type: 'scene.activate', payload: { sceneId: otherScene.id } },
      ]);
      for (const [type, resolutionId] of [['action.resolve', pendingResId], ['action.undo', autoAck.resolutionId]]) {
        const operationId = 'arena-' + type;
        const denied = receive(gm, m => m.operationId === operationId && m.type.startsWith(type));
        gm.send(JSON.stringify({ type, operationId, resolutionId, decision: 'apply' }));
        assert.equal((await denied).code, 'scene_not_active');
      }
      await sendWorldOp(gm, 'return-to-first-arena', [{ type: 'scene.activate', payload: { sceneId } }]);
      const mobPending = duringPending.state.preferences.worldV2.scenes[0].tokens.find(t => t.id === 'tok-mob');
      assert.equal(mobPending.actorDelta.system.runtime.health.current, 25); // 未审批前不可扣血

      // 3. 非 GM 越权尝试审批 -> 必须被拒绝
      const playerResolveP = receive(player, m => m.operationId === 'player-resolve-hack' && m.type.startsWith('action.resolve.'));
      player.send(JSON.stringify({
        type: 'action.resolve',
        operationId: 'player-resolve-hack',
        resolutionId: pendingResId,
        decision: 'apply',
      }));
      const playerResolveRes = await playerResolveP;
      assert.equal(playerResolveRes.type, 'action.resolve.denied');
      assert.equal(playerResolveRes.code, 'action_resolve_gm_only');

      // 4. GM 修改伤害为 10 并应用结算 -> HP 变为 15，卡片变为 applied
      const gmResolveP = receive(gm, m => m.operationId === 'gm-resolve-1' && m.type.startsWith('action.resolve.'));
      gm.send(JSON.stringify({
        type: 'action.resolve',
        operationId: 'gm-resolve-1',
        resolutionId: pendingResId,
        decision: 'apply',
        targetOverrides: { 'tok-mob': { skip: false, damage: 10 } },
        applyTerrain: false,
      }));
      const gmResolveAck = await gmResolveP;
      assert.equal(gmResolveAck.type, 'action.resolve.ack', JSON.stringify(gmResolveAck));
      assert.equal(gmResolveAck.status, 'applied');

      const afterApply = await snapshot(gm);
      const mobAfterApply = afterApply.state.preferences.worldV2.scenes[0].tokens.find(t => t.id === 'tok-mob');
      assert.equal(mobAfterApply.actorDelta.system.runtime.health.current, 15); // 25 - 10
      const resolvedCard = afterApply.state.preferences.chatSystem.messages
        .find(m => m.data?.resolutionId === pendingResId);
      assert.equal(resolvedCard.data.status, 'applied');

      // 5. 重复审批（不同 operationId）防重入 -> 必须拒绝
      const duplicateP = receive(gm, m => m.operationId === 'gm-resolve-dup' && m.type.startsWith('action.resolve.'));
      gm.send(JSON.stringify({
        type: 'action.resolve',
        operationId: 'gm-resolve-dup',
        resolutionId: pendingResId,
        decision: 'apply',
      }));
      const duplicateRes = await duplicateP;
      assert.equal(duplicateRes.type, 'action.resolve.denied');
      assert.equal(duplicateRes.code, 'resolution_already_finalized');

      // 6. GM 取消另一张 pending 单 -> dismissed，HP 保持 15
      const reviewCast2P = receive(gm, m => m.operationId === 'cast-review-2' && m.type.startsWith('action.cast.'));
      gm.send(JSON.stringify({
        type: 'action.cast',
        operationId: 'cast-review-2',
        casterTokenId: 'tok-hero',
        targetIds: ['tok-mob'],
        action: deterministicStrike,
      }));
      const res2Id = (await reviewCast2P).resolutionId;
      const dismissP = receive(gm, m => m.operationId === 'gm-dismiss-2' && m.type.startsWith('action.resolve.'));
      gm.send(JSON.stringify({
        type: 'action.resolve',
        operationId: 'gm-dismiss-2',
        resolutionId: res2Id,
        decision: 'dismiss',
      }));
      const dismissAck = await dismissP;
      assert.equal(dismissAck.type, 'action.resolve.ack');
      assert.equal(dismissAck.status, 'dismissed');
      const afterDismiss = await snapshot(gm);
      const mobFinal = afterDismiss.state.preferences.worldV2.scenes[0].tokens.find(t => t.id === 'tok-mob');
      assert.equal(mobFinal.actorDelta.system.runtime.health.current, 15);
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
