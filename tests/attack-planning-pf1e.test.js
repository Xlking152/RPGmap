import test from 'node:test';
import assert from 'node:assert/strict';
import { executeActionPipeline } from '../src/actions/pipeline.js';
import { pf1eRuleset as rules } from '../src/rulesets/pf1e/index.js';

const { plan } = rules.presentation.attackDialog;
const validate = rules.combat.validateAttackOptions;
const weapon = name => structuredClone(rules.actions.presets.find(a => a.id === 'pf1e-' + name));
const card = (view, key) => view.cards.find(row => row.key === key);
const sum = rows => rows.reduce((n, row) => n + row.value, 0);

function fixture(bab = 5, features = []) {
  const actor = rules.actor.createDefault({});
  actor.id = 'pc';
  Object.assign(actor.system.attributes, { str: 16, dex: 14 });
  actor.system.combat.bab = bab;
  actor.system.features = features.map(id => ({ id, enabled: true }));
  actor.system = rules.actor.normalizeSystem(actor.system);
  const foe = rules.actor.createDefault({});
  foe.id = 'other';
  const tokens = [actor, foe].map(({id}, x) => ({
    id: 't' + x, actorId: id, placement: 'map', x, y: 1, actorLink: true, effects: [],
  }));
  function target(action, modifiers = {}, fullAttack = false, dice = null) {
    return executeActionPipeline({
      action, casterActor: actor, casterToken: tokens[0], scene: { id: 'scene', tokens },
      actorsById: new Map([[actor.id, actor], [foe.id, foe]]), explicitTargetIds: ['t1'],
      mapPackage: { metersPerUnit: 1 }, statusDefinitions: rules.statuses.definitions,
      ruleset: rules, situationalModifiers: modifiers,
      context: { previewAttack: !dice, fullAttack, protectionLedger: new Map() },
      rng: () => dice?.shift() ?? assert.fail('preview must never throw dice'),
    }).targets[0];
  }
  function project(action, modifiers, fullAttack = false) {
    return plan({ action, actor, modifiers, fullAttack, preview: target(action, modifiers, fullAttack) });
  }
  return { actor, target, project };
}

test('one-off preview uses the real attack and damage modifiers, with no dice, mutations or defense data', () => {
  const { actor, target } = fixture(5, ['preset-power-attack']);
  const action = weapon('longsword');
  action.check.bonusFormula += '+1';
  action.effects.damage[0].formula += '+1';
  const modifiers = { hand: 'two', powerAttack: true };
  const before = structuredClone({ actor, action, modifiers });
  const preview = target(action, modifiers);
  preview.tacticalNotes.push('hidden-defense');
  preview.targetName = 'private-name';
  const view = plan({ actor, action, modifiers, preview });
  assert.deepEqual({ actor, action, modifiers }, before);
  assert.doesNotMatch(JSON.stringify(view), /hidden-defense|private-name|targetValue|defenseStat|confirmModifier/);
  assert.equal(view.blocked, '');
  assert.equal(view.attack.formula, '1d20+7');
  assert.equal(sum(view.attack.parts), 7);
  assert.equal(view.damage[0].formula, '1d8+11');
  assert.equal(sum(view.damage[0].parts), 11);
  assert.equal(view.damage[0].type, '挥砍');
  assert.equal(view.critical, '19–20 / ×2');
  assert.match(card(view, 'powerAttack').detail, /\+6/);
  assert.equal(card(view, 'powerAttack').checked, true);
  assert.equal(card(view, 'powerAttack').artId, 'feat-power-attack');
  assert.equal(card(view, 'flanking').artId, undefined);
  const rolled = target(action, modifiers, false, [12, 5]);
  assert.equal(rolled.check.roll.expression, view.attack.formula);
  assert.equal(rolled.totalDamage, 5 + sum(view.damage[0].parts));
});

test('weapon grips, default feats, flanking and temporary adjustments follow the engine', () => {
  const { project } = fixture(5, ['preset-power-attack', 'chm-feat-致命瞄准']);
  const sword = weapon('longsword');
  assert.equal(project(sword).damage[0].formula, '1d8+7');
  assert.equal(project(sword, { hand: 'off' }).damage[0].formula, '1d8+3');
  assert.equal(project(weapon('greatsword')).damage[0].formula, '2d6+10');
  const flank = project(sword, { powerAttack: false, flanking: true, checkBonus: 1, damageBonus: 2, label: '现场' });
  assert.equal(flank.attack.formula, '1d20+11');
  assert.equal(flank.damage[0].formula, '1d8+5');
  assert.equal(flank.damage[0].parts.at(-1).label, '现场');
  const legacy = project(sword, { powerAttack: true, checkBonus: -1, damageBonus: 2 });
  assert.equal(legacy.attack.total, 6);
  assert.equal(sum(legacy.damage[0].parts), 7);
  const bow = project(weapon('longbow'), { targetInMelee: true });
  assert.deepEqual(bow.hands, []);
  assert.equal(card(bow, 'deadlyAim').artId, 'chm-feat-致命瞄准');
  assert.equal(bow.attack.total, 1);
  assert.equal(bow.damage[0].formula, '1d8+4');
  assert.equal(bow.critical, '20 / ×3');
  sword.effects.damage[0].damageType = '挥砍或穿刺';
  sword.effects.damage[0].formula = '1d8+(@abilities.str.mod*2)';
  const special = project(sword, { weaponDamageType: '穿刺' });
  assert.deepEqual(special.damageTypes, ['挥砍', '穿刺']);
  assert.equal(special.damage[0].type, '穿刺');
  assert.equal(special.damage[0].formula, '1d8+(3*2)+4');
});

test('disabled options, defenses, movement opportunities and unmet requirements match server validation', () => {
  const { actor } = fixture();
  const action = weapon('longsword');
  const derived = rules.actor.derive(actor);
  const view = plan({ actor, action, derived, preview: null });
  assert.equal(view.attack, null);
  assert.deepEqual(view.damage, []);
  assert.equal(card(view, 'powerAttack').enabled, false);
  assert.ok(card(view, 'powerAttack').reason);
  assert.equal(card(view, 'defensive').enabled, false);
  assert.equal(card(view, 'defensive').artId, 'pf1e-defense');
  derived.combat.defending = 'fight';
  const stance = card(plan({ actor, action, derived }), 'defensive');
  assert.equal(stance.checked, true);
  assert.equal(stance.enabled, false);
  delete derived.combat.defending;
  const reason = (modifiers, opts = {}) => validate({ action, actor, derived, modifiers, ...opts });
  for (const modifiers of [
    { powerAttack: true }, { deadlyAim: true }, { vitalStrike: true }, { flurry: true },
    { lethalUnarmed: true }, { mounted: 'run' }, { criticalFeats: ['伪造'] }, { hand: 'fake' },
    { checkBonus: 100 }, { damageBonus: 1.5 }, { movingOpportunity: true }, { movementSquare: 1 },
    { forceInfiniteAmmo: true }, { weaponDamageType: '火焰' }, { flanking: 'true' },
  ]) {
    assert.ok(reason(modifiers), JSON.stringify(modifiers));
    assert.equal(plan({ actor, action, derived, modifiers }).blocked, reason(modifiers));
  }
  assert.ok(reason({ hand: 'two' }, { action: weapon('dagger') }));
  assert.ok(reason({ hand: 'off' }, { action: weapon('greatsword') }));
  assert.ok(reason({ flanking: true }, { action: weapon('longbow') }));
  const moving = { opportunity: true, movingOpportunity: true, movementSquare: 1 };
  assert.equal(reason(moving), '');
  assert.ok(reason(moving, { fullAttack: true }));
  derived.combat.limitedActions = true;
  assert.equal(reason({}), '');
  assert.ok(reason({}, { fullAttack: true }));
  derived.combat.defending = 'total';
  assert.match(reason({}), /全防御/);
});

test('dual wield orders hands and applies the correct attack and offhand strength penalties', () => {
  const { actor, target } = fixture(8, ['chm-feat-双武器格斗']);
  const action = weapon('longsword');
  const secondary = weapon('dagger');
  actor.system.actions = [action, secondary, weapon('greatsword'), weapon('longbow')];
  const modifiers = { offhandActionId: secondary.id };
  const preview = target(action, modifiers, true);
  const offPreview = target(secondary, { hand: 'off' });
  const input = { actor, action, modifiers, preview, secondary, offPreview, fullAttack: true };
  const view = plan(input);
  assert.deepEqual(view.offhands, [{ value: secondary.id, label: secondary.name }]);
  assert.deepEqual(view.fullAttack.hands, ['main', 'off', 'main']);
  assert.deepEqual(view.fullAttack.bonuses, [9, 9, 4]);
  assert.equal(view.attack.total, 9);
  assert.equal(view.fullAttack.offhand.damage[0].formula, '1d4+1');
  assert.ok(plan({ ...input, modifiers: { ...modifiers, hand: 'two' } }).blocked);
  actor.system.actions.push(secondary);
  assert.ok(plan(input).blocked);
});

test('rapid shot, manyshot and first-strike boosts distinguish attacks from ammunition', () => {
  const { actor, target } = fixture(8, ['chm-feat-快速射击', 'chm-feat-多重射击']);
  const action = weapon('longbow');
  const preview = target(action, {}, true);
  const input = { actor, action, preview, fullAttack: true };
  const { fullAttack } = plan(input);
  assert.equal(fullAttack.count, 3);
  assert.equal(fullAttack.projectiles, 4);
  assert.deepEqual(fullAttack.bonuses, [8, 8, 3]);
  preview.firstAttack = 2;
  assert.deepEqual(plan(input).fullAttack.bonuses, [8, 6, 1]);
});

test('monk flurry and vital strike require distinct action types', () => {
  const { actor, project } = fixture(3, ['mnk-flurry', 'chm-feat-要害打击']);
  actor.system.classes = [{ id: 'monk', classPackId: 'monk', level: 5, babBonus: 3 }];
  const action = weapon('unarmed-strike');
  const flurry = project(action, { flurry: true }, true);
  assert.equal(card(flurry, 'flurry').enabled, true);
  assert.equal(card(flurry, 'flurry').artId, 'mnk-flurry');
  assert.equal(card(flurry, 'vitalStrike').enabled, false);
  assert.deepEqual(flurry.fullAttack.bonuses, [6, 6]);
  const vital = project(action, { vitalStrike: true });
  assert.equal(card(vital, 'flurry').enabled, false);
  assert.equal(vital.fullAttack.allowed, false);
  assert.equal(card(vital, 'vitalStrike').artId, 'chm-feat-要害打击');
  assert.equal(vital.damage[1].label, '要害打击');
  assert.equal(vital.damage[1].formula, '1d3');
  const fixed = weapon('longsword');
  fixed.effects.damage[0].formula = '4';
  const blocked = plan({ action: fixed, actor, modifiers: { vitalStrike: true } });
  assert.equal(card(blocked, 'vitalStrike').enabled, false);
  assert.match(blocked.blocked, /标准武器伤害骰/);
});

test('critical effects show the engine default, an explicit opt-out and a changed selection', () => {
  const { actor } = fixture(8, ['chm-feat-致盲重击', 'chm-feat-震慑重击']);
  const action = weapon('longsword');
  const view = criticalFeats => plan({ actor, action, modifiers: { criticalFeats } });
  assert.deepEqual(view().criticalFeats, { options: ['致盲重击', '震慑重击'], max: 1, selected: ['致盲重击'] });
  assert.deepEqual(view([]).criticalFeats.selected, []);
  assert.deepEqual(view(['震慑重击']).criticalFeats.selected, ['震慑重击']);
  assert.match(view(['致盲重击', '震慑重击']).blocked, /至多 1 项/);
});
