import test from 'node:test';
import assert from 'node:assert/strict';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { normalizePf1eSystem } from '../src/rulesets/pf1e/actor.js';
import { pf1eSpellEntries } from '../src/rulesets/pf1e/spell-index.js';
import { infiniteHorrorRuleset as horror } from '../src/rulesets/infinite-horror/index.js';
import { createInfiniteHorrorActorFromImport } from '../src/rulesets/infinite-horror/actor.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { refundCasterResourceInState as refund } from '../src/actions/resolution.js';
import {
  listReactionSources as list, inspectReactionOption as inspect,
  payReactionOption as pay, rollReactionCheck as check,
} from '../src/actions/reaction-options.js';

const shield = 'pf1e-shield', dispel = 'chm-spell-解除魔法', counter = 'arcanist-exploits-6';
const tokenId = 'defender';
const ctx = { ruleset: pf, rng: () => 6 };
const world = state => state.preferences.worldV2;
const system = state => world(state).actors[0].system;
const token = state => world(state).scenes[0].tokens[0];
const resolved = state => resolveTokenActor(world(state), tokenId, ctx).actor.system;
const resourceCost = { resourceId: 'qi', amount: 3 };
const feature = { id: counter, category: 'classFeature', name: '法术反制', enabled: true };

function scene(actor, ruleset) {
  return { preferences: { worldV2: {
    id: 'test', activeSceneId: 's', ruleset: { id: ruleset.id, version: ruleset.version },
    actors: [actor], statusDefinitions: [], scenes: [{ id: 's', tokens: [
      { id: tokenId, actorId: actor.id, placement: 'map', actorLink: true, x: 5, y: 5, effects: [] },
    ] }],
  } } };
}

function fixture() {
  const wizard = {
    id: 'wizard', casterLevel: 7, spellbook: [shield, dispel], spellSlots: { 1: 2, 3: 1 },
    preparedSlots: [{ id: 'ward', spellId: shield, level: 1 }, { id: 'dispel', spellId: dispel, level: 3 }],
  };
  const sorcerer = {
    id: 'sorcerer', casterLevel: 8, knownSpellIds: [shield, dispel], spellSlots: { 1: 4, 3: 2 },
  };
  const actor = { id: 'mage', type: 'pc', name: '施法者', system: normalizePf1eSystem({
    attributes: { int: 18, cha: 15 }, spellcasting: { sources: [wizard, sorcerer] },
    actions: [[shield, '护盾术'], [dispel, '解除魔法'], ['pf1e-magic-missile', '魔法飞弹'], ['fake', '护盾术']]
      .map(([id, name]) => ({ id, name, category: 'spell', cost: { type: 'none' } })),
    skills: [{ id: 'my-skill', name: '法术辨识', ability: 'int', ranks: 2, classSkill: true }],
    features: [{ ...feature, modifiers: [
      { target: 'system.checks.skill.spellcraft.recognize', mode: 'add', value: 4, bonusType: 'untyped' },
    ] }, { id: 'disabled', name: '已停用', enabled: false }],
    runtime: { customResources: [{ id: 'qi', name: '气', current: 6, max: 10 }] },
  }) };
  const rows = list(actor, ctx);
  const bind = (id, classId, trigger) => ({
    id: 'card', actorId: actor.id, rulesetId: pf.id, trigger,
    sourceKey: rows.find(row => row.id === id && row.castingSourceId === classId).key,
    ...(trigger === 'spell' && { identifyDC: 20, counterDC: 14 }),
  });
  return {
    state: scene(actor, pf), rows, guard: bind(shield, 'wizard', 'attack'),
    arcane: bind(dispel, 'wizard', 'spell'), innate: bind(dispel, 'sorcerer', 'spell'),
    feat: { ...bind(counter, undefined, 'spell'), resourceCost },
  };
}

test('only enabled features and learned, registered spell sources are comparable by stable key', () => {
  const { state, rows, guard, feat } = fixture();
  assert.equal(rows.length, 5);
  assert.equal(new Set(rows.map(row => row.key)).size, 5);
  assert.equal(rows.find(row => row.key === feat.sourceKey).sourceLabel, '职业特性');
  const data = system(state);
  data.actions.reverse();
  data.spellcasting.sources.reverse();
  assert.equal(inspect(state, tokenId, guard, ctx).sourceLabel, '法师 · 1 环');
  data.spellcasting.sources.find(row => row.id === 'wizard').spellbook = [dispel];
  assert.equal(inspect(state, tokenId, guard, ctx), null);
  assert.throws(() => pay(state, tokenId, guard, ctx), { code: 'reaction_source_missing' });
  data.features[0].enabled = false;
  assert.equal(inspect(state, tokenId, feat, ctx), null);
});

test('recognized spells expose the public spell card or neutral mechanics without notes or current roll data', () => {
  const text = id => pf.combat.recognizedSpellText(id, pf);
  assert.match(text('pf1e-magic-missile'), /自动命中.*1d4\+1.*护盾术/);
  assert.match(text(shield), /\+4.*盾牌.*免疫魔法飞弹/);
  assert.match(text(dispel), /解除持续.*反制/);
  assert.match(text('chm-spell-镜影术'), /至多 8 个镜像/);
  for (const id of ['chm-spell-火球术', 'pf1e-fireball']) {
    assert.match(text(id), /半径 6 米.*1d6.*火焰.*10d6.*反射.*减半/);
    assert.doesNotMatch(text(id), /默认|5d6|DC/);
  }
  assert.equal(text('unknown'), '');
  const saved = [...pf1eSpellEntries()];
  try {
    pf.catalogue.registerSpells([{ id: 'chm-spell-火球术', name: '火球术', areaText: '半径20尺扩散区域',
      description: '私有角色笔记', spellNotes: ['仅 GM 可见'] }, {
      id: 'manual-test', name: '手动裁定', school: '塑能系', spellLevel: 2,
      spellRule: { manual: true }, spellMode: 'manual', spellNotes: ['GM 秘密信息'],
    }]);
    assert.match(text('pf1e-fireball'), /半径20尺扩散区域.*火焰.*反射/);
    assert.doesNotMatch(text('pf1e-fireball'), /私有|GM/);
    assert.equal(text('manual-test'), '塑能系 · 具体效果请核对规则书');
  } finally {
    pf.catalogue.registerSpells(saved);
  }
});

test('reactions cannot be moved to another actor, scene or ruleset or rebuilt from a forged name', () => {
  const { state, guard } = fixture();
  for (const edit of [{ actorId: 'other' }, { rulesetId: horror.id }, { sourceKey: '护盾术' },
    { sourceKey: '["spell","fake","wizard"]' }, { sourceKey: '[]' }, { trigger: 'other' }]) {
    assert.equal(inspect(state, tokenId, { ...guard, ...edit }, ctx), null);
  }
  assert.equal(inspect(state, tokenId, guard, { ruleset: horror }), null);
  assert.equal(inspect(state, 'another', guard, ctx), null);
  token(state).audienceRestricted = true;
  assert.equal(inspect(state, tokenId, guard, ctx), null);
  world(state).activeSceneId = 'other';
  assert.equal(inspect(state, tokenId, guard, ctx), null);
});

test('shield checks preparation, pays only its original class slot, and refunds the exact preparation', () => {
  const { state, guard } = fixture();
  const original = structuredClone(state);
  const offer = inspect(state, tokenId, guard, ctx);
  assert.equal(offer.blocked, '');
  assert.match(offer.costText, /1 环法术位.*已准备 1 份/);
  assert.throws(() => pay(state, tokenId, { ...guard, resourceCost }, ctx), { code: 'invalid_reaction_cost' });
  const paid = pay(state, tokenId, guard, ctx);
  const receipt = paid.resourceConsumed;
  assert.deepEqual([receipt.castingSourceId, receipt.spellId, receipt.preparedSlotId, receipt.quickSpell],
    ['wizard', shield, 'ward', true]);
  assert.deepEqual(system(paid.state).spellcasting.sources.map(s => s.spellSlots[1].current), [1, 4]);
  assert.equal(system(paid.state).spellcasting.sources[0].preparedSlots[0].spent, true);
  assert.match(inspect(paid.state, tokenId, guard, ctx).blocked, /准备位/);
  assert.throws(() => pay(paid.state, tokenId, guard, ctx), { code: 'spell_not_prepared' });
  const restored = refund(paid.state, receipt, ctx);
  assert.equal(restored.refundAmount, 1);
  assert.equal(inspect(restored.state, tokenId, guard, ctx).blocked, '');
  assert.equal(system(restored.state).spellcasting.sources[0].spellSlots[1].current, 2);
  assert.deepEqual(state, original);
});

test('a bound specialist preparation uses its private pool and does not charge the linked template', () => {
  const { state, guard } = fixture();
  const source = system(state).spellcasting.sources[0];
  source.preparedSlots[0].poolId = 'school';
  source.pools = [{ id: 'school', name: '专精', spellIds: [shield], spellSlots: { 1: 1 } }];
  Object.assign(token(state), { actorLink: false, actorDelta: {} });
  const paid = pay(state, tokenId, guard, ctx);
  const wizard = resolved(paid.state).spellcasting.sources[0];
  assert.equal(paid.resourceConsumed.poolId, 'school');
  assert.equal(wizard.pools[0].spellSlots[1].current, 0);
  assert.equal(wizard.spellSlots[1].current, 2);
  assert.equal(system(paid.state).spellcasting.sources[0].preparedSlots[0].spent, undefined);
  const restored = refund(paid.state, paid.resourceConsumed, ctx).state;
  assert.equal(resolved(restored).spellcasting.sources[0].pools[0].spellSlots[1].current, 1);
});

test('spontaneous casting, repeated preview and source-specific caster checks stay separate from identification', () => {
  const { state, arcane, innate } = fixture();
  const original = structuredClone(state);
  const identify = check(state, tokenId, innate, 'identify', ctx);
  assert.deepEqual([identify.formula, identify.natural, identify.total, identify.dc, identify.success],
    ['1d20+13', 6, 19, 20, false]);
  assert.equal(check(state, tokenId, { ...arcane, identifyDC: 19 }, 'identify', ctx).success, true);
  assert.equal(check(state, tokenId, arcane, 'counter', ctx).total, 13);
  assert.equal(check(state, tokenId, innate, 'counter', ctx).success, true);
  assert.deepEqual(state, original);
  const first = pay(state, tokenId, innate, ctx);
  assert.equal(first.resourceConsumed.castingSourceId, 'sorcerer');
  assert.equal(first.resourceConsumed.preparedSlotId, undefined);
  const second = pay(first.state, tokenId, innate, ctx);
  assert.deepEqual(system(second.state).spellcasting.sources.map(s => s.spellSlots[3].current), [1, 0]);
  assert.match(inspect(second.state, tokenId, innate, ctx).blocked, /不足/);
  assert.throws(() => pay(second.state, tokenId, innate, ctx), { code: 'insufficient_resource' });
  assert.equal(inspect(second.state, tokenId, arcane, ctx).blocked, '');
});

test('untrained identification remains unavailable while blind counters and explicitly direct reactions work', () => {
  const { state, feat, arcane } = fixture();
  system(state).skills = [];
  const offer = inspect(state, tokenId, arcane, ctx);
  assert.match(offer.identifyBlocked, /受训/);
  assert.equal(offer.blocked, '');
  assert.throws(() => check(state, tokenId, arcane, 'identify', ctx), { code: 'reaction_check_unavailable' });
  assert.equal(check(state, tokenId, arcane, 'counter', ctx).total, 13);
  assert.match(inspect(state, tokenId, feat, ctx).counterBlocked, /受训/);
  assert.throws(() => pay(state, tokenId, feat, ctx), { code: 'reaction_check_unavailable' });
  const direct = { ...feat, counterDC: 0, identifyDC: 0 };
  assert.equal(inspect(state, tokenId, direct, ctx).blocked, '');
  assert.equal(check(state, tokenId, direct, 'counter', { ...ctx, rng: () => assert.fail('no dice') }).success, true);
  for (const counterDC of [null, undefined, '0', -1, 0.5]) {
    assert.throws(() => check(state, tokenId, { ...feat, counterDC }, 'counter', ctx),
      { code: 'reaction_check_unavailable' });
  }
});

test('a feature uses its own optional resource on the resolved synthetic actor and no purpose-only bonus', () => {
  const { state, feat } = fixture();
  Object.assign(token(state), { actorLink: false, actorDelta: {} });
  assert.equal(check(state, tokenId, feat, 'counter', ctx).total, 15);
  assert.equal(pay(state, tokenId, { ...feat, resourceCost: null }, ctx).resourceConsumed, null);
  const paid = pay(state, tokenId, feat, ctx);
  assert.equal(paid.resourceConsumed.actorLink, false);
  assert.equal(system(paid.state).runtime.customResources[0].current, 6);
  assert.equal(resolved(paid.state).runtime.customResources[0].current, 3);
  assert.equal(resolved(refund(paid.state, paid.resourceConsumed, ctx).state).runtime.customResources[0].current, 6);
  const empty = pay(paid.state, tokenId, feat, ctx).state;
  assert.throws(() => pay(empty, tokenId, feat, ctx), { code: 'insufficient_resource' });
  for (const bad of [{}, { ...resourceCost, amount: 0 }, { ...resourceCost, resourceId: 'hp' },
    { ...resourceCost, resourceId: 'deleted' }, { ...resourceCost, current: 50 }]) {
    assert.throws(() => pay(state, tokenId, { ...feat, resourceCost: bad }, ctx), { code: 'invalid_attack_resource' });
  }
});

test('a different ruleset can bind its own feature without inheriting a fabricated spellcraft check', () => {
  const actor = createInfiniteHorrorActorFromImport({
    identity: { name: '试验者' }, formName: '原形',
    resources: { hp: { max: 15 }, stamina: { max: 12 }, willpower: { max: 8 } },
  }, { variantId: 'normal', variantName: '原形' });
  actor.id = 'hero';
  actor.system.features = [{ id: 'ward', category: 'feat', name: '屏障' }];
  actor.system.runtime.customResources = [{ id: 'qi', name: '气', current: 6, max: 10 }];
  const state = scene(actor, horror);
  const options = { ruleset: horror };
  const [row] = list(actor, options);
  const card = { actorId: actor.id, rulesetId: horror.id, sourceKey: row.key, resourceCost,
    trigger: 'spell', identifyDC: 12, counterDC: 0 };
  assert.match(inspect(state, tokenId, card, options).identifyBlocked, /没有可用/);
  assert.equal(pay(state, tokenId, card, options).resourceConsumed.afterCurrent, 3);
});
