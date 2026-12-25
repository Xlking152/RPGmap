import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_BONUS_TYPES,
  aggregateTypedBonuses,
  formatBonusCalculationSummary,
  normalizeStatusDefinition,
  reduceStatusOperation,
} from '../src/status/index.js';
import {
  deriveActorDocument,
  explainActorCalculation,
  normalizeActorDocument,
} from '../src/actor/index.js';
import { prepareRuleset, RULESET_API_VERSION } from '../src/ruleset/contract.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { assertStatusDefinition } from '../deployment/local-server/status-operations.mjs';

function makeActor(basePerception = 10) {
  return normalizeActorDocument({
    id: 'actor-bonus-test',
    name: 'Bonus Tester',
    type: 'pc',
    partyId: 'party-a',
    system: {
      schemaVersion: 3,
      currentFormId: 'form-1',
      forms: [{
        id: 'form-1',
        name: '默认形态',
        source: { type: 'manual' },
        healthBase: { baseMax: 20 },
        resourceBases: {},
        attributes: [{ id: 'perception', name: '感知', base: basePerception }],
        checks: { skills: [], saves: [] },
        badStatuses: [],
        combat: { attacks: [], defenses: [] },
      }],
      runtime: {
        resources: {},
        customResources: [],
        attributeAdjustments: {},
        badStatuses: {},
        health: { mode: 'simple', maxOverride: null, current: 20 },
      },
    },
    effects: [],
  }, { ruleset: infiniteHorrorRuleset });
}

test('STATUS_BONUS_TYPES includes typed increases to natural armor separately from base armor', () => {
  const expected = [
    'untyped', 'dodge', 'circumstance', 'penalty',
    'enhancement', 'morale', 'luck', 'deflection',
    'armor', 'shield', 'naturalArmor', 'naturalEnhancement', 'naturalIncrease', 'racial', 'sacred',
    'profane', 'insight', 'alchemical', 'competence',
    'trait', 'resistance', 'size',
  ];
  assert.deepEqual([...STATUS_BONUS_TYPES], expected);
});

test('PF1e-style typed bonuses take highest positive per type while stacking dodge, circumstance, untyped, penalties and negatives', () => {
  const agg = aggregateTypedBonuses([
    { sourceId: 'e1', label: '魔法腰带', priority: 0, mode: 'add', value: 2, bonusType: 'enhancement', enabled: true },
    { sourceId: 'e2', label: '高阶强化术', priority: 1, mode: 'add', value: 4, bonusType: 'enhancement', enabled: true },
    { sourceId: 'e3', label: '激励', priority: 2, mode: 'add', value: 1, bonusType: 'morale', enabled: true },
    { sourceId: 'e4', label: '英勇光环', priority: 3, mode: 'add', value: 3, bonusType: 'morale', enabled: true },
    { sourceId: 'e5', label: '闪避专长', priority: 4, mode: 'add', value: 1, bonusType: 'dodge', enabled: true },
    { sourceId: 'e6', label: '加速术闪避', priority: 5, mode: 'add', value: 1, bonusType: 'dodge', enabled: true },
    { sourceId: 'e7', label: '环境优势A', priority: 6, mode: 'add', value: 2, bonusType: 'circumstance', enabled: true },
    { sourceId: 'e8', label: '环境优势B', priority: 7, mode: 'add', value: 1, bonusType: 'circumstance', enabled: true },
    { sourceId: 'e9', label: '无类型加值1', priority: 8, mode: 'add', value: 1, bonusType: 'untyped', enabled: true },
    { sourceId: 'e10', label: '未声明类型', priority: 9, mode: 'add', value: 2, enabled: true },
    { sourceId: 'e11', label: '虚弱减值', priority: 10, mode: 'add', value: -2, bonusType: 'penalty', enabled: true },
    { sourceId: 'e12', label: '诅咒增强减值', priority: 11, mode: 'add', value: -1, bonusType: 'enhancement', enabled: true },
    { sourceId: 'e13', label: '失效强化', priority: 12, mode: 'add', value: 10, bonusType: 'enhancement', enabled: false },
  ], {
    baseValue: 10,
    enableBonusStacking: true,
    target: 'system.attributes.perception',
  });

  // 10 + enh(4) + morale(3) + dodge(1+1) + circ(2+1) + untyped(1) + omitted(2) + penalty(-2) + negEnh(-1) = 22
  assert.equal(agg.result, 22);
  assert.equal(agg.totalBonus, 12);
  assert.equal(agg.superseded.length, 2);
  assert.deepEqual(agg.superseded.map(item => [item.sourceId, item.bonusType, item.value, item.supersededBy.sourceId]), [
    ['e1', 'enhancement', 2, 'e2'],
    ['e3', 'morale', 1, 'e4'],
  ]);
  assert.equal(agg.byType.enhancement.winning.value, 4);
  assert.equal(agg.byType.enhancement.superseded.length, 1);
  assert.equal(agg.byType.morale.winning.value, 3);

  const summary = formatBonusCalculationSummary(agg);
  assert.match(summary, /增强.*\+4（覆盖 \+2）/);
  assert.match(summary, /士气.*\+3（覆盖 \+1）/);
  assert.match(summary, /失效强化（未生效）/);
});

test('infinite-horror keeps 100% backward-compatible linear stacking when bonusStacking is off or bonusType omitted', () => {
  assert.equal(RULESET_API_VERSION, 1);
  assert.equal(infiniteHorrorRuleset.statuses.bonusStacking, false);

  const actor = makeActor(10);
  const effects = [
    {
      id: 'fx-1', label: '强化A', priority: 0, enabled: true,
      changes: [{ target: 'system.attributes.perception', mode: 'add', value: 2, bonusType: 'enhancement' }],
    },
    {
      id: 'fx-2', label: '强化B', priority: 1, enabled: true,
      changes: [{ target: 'system.attributes.perception', mode: 'add', value: 4, bonusType: 'enhancement' }],
    },
  ];

  // infinite-horror 默认关闭 bonusStacking：线性叠加 10 + 2 + 4 = 16
  const ihDerived = deriveActorDocument(actor, { ruleset: infiniteHorrorRuleset, effects });
  const ihExplain = explainActorCalculation(actor, 'system.attributes.perception', { ruleset: infiniteHorrorRuleset, effects });
  assert.equal(ihDerived.attributes[0].value, 16);
  assert.equal(ihExplain.result, 16);
  assert.equal(ihExplain.superseded, undefined);

  // 启用 bonusStacking 的 PF 风格规则集：同类取高 10 + 4 = 14
  const pfRuleset = prepareRuleset({
    ...infiniteHorrorRuleset,
    id: 'pf1e-test',
    title: 'PF1e Test',
    statuses: { ...infiniteHorrorRuleset.statuses, bonusStacking: true },
  });
  const pfExplain = explainActorCalculation(actor, 'system.attributes.perception', { ruleset: pfRuleset, effects });
  assert.equal(pfExplain.result, 14);
  assert.equal(pfExplain.superseded.length, 1);
  assert.equal(pfExplain.superseded[0].sourceId, 'fx-1');
  assert.equal(pfExplain.superseded[0].supersededBy.sourceId, 'fx-2');

  // 未声明 bonusType 时即使启用 bonusStacking 也保持线性累加
  const untypedEffects = [
    { id: 'u1', label: '加值1', enabled: true, changes: [{ target: 'system.attributes.perception', mode: 'add', value: 2 }] },
    { id: 'u2', label: '加值2', enabled: true, changes: [{ target: 'system.attributes.perception', mode: 'add', value: 3 }] },
  ];
  const untypedExplain = explainActorCalculation(actor, 'system.attributes.perception', { ruleset: pfRuleset, effects: untypedEffects });
  assert.equal(untypedExplain.result, 15);
  assert.equal(untypedExplain.superseded.length, 0);
});

test('status definition normalization and server validation preserve valid bonusType and reject invalid values', () => {
  const normalized = normalizeStatusDefinition({
    id: 'pf-belt-str',
    name: '巨人腰带',
    scopes: ['actor'],
    changes: [{ target: 'system.attributes.str', mode: 'add', value: 4, bonusType: 'enhancement' }],
  });
  assert.equal(normalized.changes[0].bonusType, 'enhancement');

  // 无 bonusType 时不附加多余字段
  const legacy = normalizeStatusDefinition({
    id: 'legacy-buff',
    name: '旧 Buff',
    scopes: ['actor'],
    changes: [{ target: 'system.attributes.str', mode: 'add', value: 2 }],
  });
  assert.equal(Object.hasOwn(legacy.changes[0], 'bonusType'), false);

  // reducer 严格校验非法 bonusType
  const baseState = { schemaVersion: 4, statusDefinitions: [], actors: [], tokens: [] };
  assert.throws(() => reduceStatusOperation(baseState, {
    type: 'status.definition.upsert',
    definition: {
      id: 'bad-bonus',
      name: '非法',
      scopes: ['actor'],
      changes: [{ target: 'system.attributes.str', mode: 'add', value: 2, bonusType: 'mythic_fake' }],
    },
  }), err => err.code === 'invalid_status_bonus_type');

  // 服务端校验同样接受合法值、拒绝非法值
  assert.doesNotThrow(() => assertStatusDefinition({
    id: 'pf-shield',
    name: '护盾术',
    scopes: ['actor'],
    changes: [{ target: 'system.attributes.ac', mode: 'add', value: 4, bonusType: 'shield' }],
  }));
  assert.throws(() => assertStatusDefinition({
    id: 'pf-bad',
    name: '错误类型',
    scopes: ['actor'],
    changes: [{ target: 'system.attributes.ac', mode: 'add', value: 4, bonusType: 'unknown' }],
  }), err => err.code === 'invalid_status_bonus_type');
});
