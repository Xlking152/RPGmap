import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pf1eRuleset as rules } from '../src/rulesets/pf1e/index.js';
import { canonicalizePf1eAttributePath as path, normalizePf1eModifier } from '../src/rulesets/pf1e/actor.js';
import { parsePf1eDnnActorSheets } from '../src/rulesets/pf1e/importers/xlsx.js';
import { weaponGroupLabels, weaponTraining, WEAPON_GROUP_LABELS } from '../src/rulesets/pf1e/weapon-training.js';
import { resolvePrimaryWeaponAction } from '../src/ui/combat-hud.js';
import { inspectActionResourceCost } from '../src/actions/resolution.js';
import { isWeaponAction } from '../src/actions/weapon-attack.js';
import { executeActionPipeline } from '../src/actions/pipeline.js';
import { renderModifierRowsEditor, resolveSheetUiConfig } from '../src/entities/sheet/modern-tabs.js';

const derive = rules.actor.derive;
const modifier = (target, value = 1, bonusType = 'untyped') => ({ target, value, bonusType, mode: 'add' });

function actor(id, attributes = {}, features = []) {
  const a = rules.actor.createDefault({ id });
  a.id = id;
  Object.assign(a.system.attributes, attributes);
  a.system.features = features;
  a.system = rules.actor.normalizeSystem(a.system);
  return a;
}

function strike(pc, { id = 'pf1e-longsword', foe = actor('foe'), dice = [12, 5], meters = 1, overrides, ...options } = {}) {
  const tokens = [pc, foe].map((a, i) => ({
    id: 't' + i, actorId: a.id, actorLink: true, placement: 'map', x: 1 + i * meters, y: 1, effects: [],
  }));
  const rolls = [...dice];
  const result = executeActionPipeline({
    action: { ...rules.actions.presets.find(a => a.id === id), ...overrides },
    casterActor: pc, casterToken: tokens[0], explicitTargetIds: ['t1'],
    mapPackage: { metersPerUnit: 1 }, scene: { id: 'arena', tokens },
    actorsById: new Map([[pc.id, pc], [foe.id, foe]]), statusDefinitions: rules.statuses.definitions,
    ruleset: rules, rng: (lo, hi) => Math.max(lo, Math.min(hi - 1, rolls.shift() ?? lo)),
    ...options,
  });
  assert.ok(result.targets?.length, result.error);
  return result.targets[0];
}

test('all PF1e modifier targets and types survive canonical storage and reopening the sheet', () => {
  const ui = resolveSheetUiConfig({ ruleset: rules });
  for (const [key] of ui.modifierTargetOptions) {
    const row = normalizePf1eModifier(modifier(key));
    const html = renderModifierRowsEditor([row], ui);
    const selected = html.split('</select>')[0].match(/<option value="([^"]+)"\s+selected/);
    assert.equal(path(selected?.[1]), row.target, key);
    assert.doesNotMatch(html, /保留原值/);
  }
  for (const [key] of ui.bonusTypeOptions) assert.equal(normalizePf1eModifier(modifier('ac', 1, key)).bonusType, key);
  const future = renderModifierRowsEditor([{ ...modifier('system.future'), id: 'saved-id', mode: 'set', label: 'old' }], ui);
  assert.match(future, /value="system.future" selected/);
  assert.match(future, /saved-id/);
  assert.match(future, /data-mod-mode="set"/);
});

test('natural armor never affects touch or CMD, loss of Dex removes dodge', () => {
  const pc = actor('hero', {}, [{ id: 'old', modifiers: [modifier('ac', 2, 'natural'), modifier('ac', 1, 'dodge')] }]);
  const d = derive(pc);
  assert.deepEqual([d.defense.ac, d.defense.touchAc, d.defense.flatFootedAc, d.combat.cmd], [13, 11, 12, 11]);
  const denied = derive(pc, { effects: [{ changes: [modifier('defense.loseDexToAc')] }] });
  assert.deepEqual([denied.defense.ac, denied.defense.touchAc, denied.combat.cmd], [12, 10, 10]);
});

test('Excel defense columns and a known background trait are retained by the actor', () => {
  const sheet = (name, entries) => ({ name, cells: new Map(Object.entries(entries)), images: [] });
  const imported = rules.actor.createFromImport(parsePf1eDnnActorSheets({
    mainStats: sheet('主要属性', { A1: '敏捷', B1: 10, A2: '天生护甲', B2: 3, A3: '偏斜加值', B3: 2, A4: '闪避加值', B4: 1, A5: '盾牌加值', B5: 2, A6: '护甲加值', B6: 4 }),
    features: sheet('特性', { A1: '背景特性', B1: '效果', A2: '应变者', B2: '文字不作为脚本' }),
    fileName: 'example.xlsx',
  }));
  const { defense: d, combat } = derive(imported);
  assert.deepEqual([d.ac, d.touchAc, d.flatFootedAc], [22, 13, 21]);
  assert.equal(combat.initiative, 2);
});

function buildFighter(choices = ['闪避', '近距射击', null, '健壮', '重刃']) {
  const catalog = { classes: JSON.parse(readFileSync(new URL('../packs/pf1e/classes.json', import.meta.url))).items };
  let pc = actor('hero', { str: 16, dex: 14 });
  for (const want of choices) {
    const plan = { classId: 'fighter', favoredBonus: 'none', prerequisitesConfirmed: true, enforceChoices: true };
    const preview = rules.progression.previewLevelUp(pc, plan, catalog);
    plan.chosenFeatures = preview.choices.flatMap(c => c.options.filter(o => o.name === want).map(o => o.id));
    const step = rules.progression.applyLevelUp(pc, plan, catalog);
    assert.ok(step.changed, JSON.stringify(step.errors || step.preview?.errors));
    pc = step.actor;
  }
  return pc;
}

test('fighter class grants use the same reviewed effects as the library without double counting', () => {
  const pc = buildFighter();
  const base = structuredClone(pc);
  base.system.features = [];
  assert.equal(derive(pc).defense.ac, 13);
  assert.equal(derive(pc).health.max, derive(base).health.max + 5);
  const bow = strike(pc, { id: 'pf1e-longbow', meters: 9 });
  assert.deepEqual([bow.check.total, bow.totalDamage], [20, 6]);
  assert.equal(strike(pc, { id: 'pf1e-longbow', meters: 9.1 }).totalDamage, 5);
  pc.system.features.push({ id: 'preset-dodge' }, { id: 'chm-feat-健壮' });
  assert.equal(derive(pc).defense.ac, 13);
  assert.equal(derive(pc).health.max, derive(base).health.max + 5);
  const hit = strike(pc);
  assert.deepEqual([hit.check.total, hit.totalDamage], [21, 9]);
  pc.system.features.find(f => f.name === '重刃').enabled = false;
  assert.equal(strike(pc).totalDamage, 8);
});

test('critical damage rolls each weapon die independently and applies DR once per attack', () => {
  const pc = actor('hero', { str: 16 });
  const foe = actor('foe');
  assert.equal(strike(pc, { dice: [19, 18, 2, 7] }).totalDamage, 15);
  foe.system.defense.dr = '5/—';
  assert.equal(strike(pc, { foe }).totalDamage, 3);
  assert.equal(strike(pc, { foe, dice: [19, 18, 2, 7] }).totalDamage, 10);
});

test('minimum damage applies before physical DR, and is nonlethal', () => {
  const pc = actor('weak', { str: 4 });
  const hit = strike(pc, { dice: [17, 1] });
  assert.equal(hit.totalDamage, 1);
  assert.equal(hit.nonlethalDamage, 1);
});

test('the legacy Power Attack preset does not parse its subtraction as an attribute name', () => {
  const pc = actor('hero', { str: 16 }, [{ id: 'preset-power-attack' }]);
  pc.system.combat.bab = 8;
  const id = 'pf1e-power-attack';
  const check = rules.actions.presets.find(a => a.id === id).check;
  const spaced = strike(pc, { id, overrides: { check: { ...check, bonusFormula: '@combat.meleeAttack - 1' } } });
  assert.equal(strike(pc, { id }).check.total, spaced.check.total);
  assert.deepEqual([strike(pc).check.total, strike(pc).totalDamage], [20, 14]);
});

test('typed energy resistances and SR use the strongest applicable source', () => {
  const pc = actor('ward', {}, [
    { id: 'a', modifiers: [modifier('defense.resistances.fire', 5), modifier('defense.sr', 15)] },
    { id: 'b', modifiers: [modifier('defense.resistances.fire', 3), modifier('defense.sr', 10)] },
  ]);
  pc.system.defense.resistances.fire = 2;
  assert.equal(derive(pc).defense.resistances.fire, 5);
  assert.equal(derive(pc).defense.sr, 15);
});

const sample = JSON.parse(readFileSync(new URL('../文档/示例/命中加一.json', import.meta.url)));
const cards = rules.actor.ruleCards;
const run = (pc, type, payload) => rules.actor.applyRuntimeOperation(pc, { type, ...payload });
function save(pc, card = sample) {
  const result = run(pc, 'ruleCard.upsert', { card });
  assert.equal(result.changed, true, result.blocked);
  return result.cardId;
}

test('the published v1 card previews the actual AC, attack and CMB paths, persists, toggles and rejects stale edits', () => {
  const pc = actor('pc');
  const original = structuredClone(pc);
  const preview = cards.preview(pc, '\uFEFF' + JSON.stringify(sample));
  assert.deepEqual(pc, original);
  assert.deepEqual(preview.changes.map(c => [c.target, c.after - c.before]).sort(), [
    ['system.combat.attack', 1], ['system.combat.cmb', 1], ['system.combat.meleeAttack', 1], ['system.combat.rangedAttack', 1],
  ]);
  const cardId = save(pc);
  assert.equal(run(pc, 'ruleCard.upsert', { card: sample }).blocked, 'duplicate_rule_card');
  pc.system = rules.actor.normalizeSystem(JSON.parse(JSON.stringify(pc.system)));
  assert.deepEqual(cards.export(pc.system.features[0]), sample);
  assert.equal(strike(pc).check.total, 13);
  assert.equal(derive(pc).defense.ac, 10);
  assert.ok(run(pc, 'ruleCard.upsert', { cardId, expectedCard: sample, card: { ...sample, enabled: false } }).changed);
  assert.equal(strike(pc).check.total, 12);
  assert.equal(run(pc, 'ruleCard.upsert', { cardId, expectedCard: sample, card: sample }).blocked, 'document_field_conflict');
  assert.equal(run(pc, 'feature.delete', { featureId: cardId }).changed, true);
  assert.equal(pc.system.features.length, 0);
});

test('v1 fails closed for unknown fields, unsupported conditions, invalid types and active content', () => {
  const pc = actor('pc');
  for (const patch of [
    { version: '1' }, { ruleset: 'dnd5e' }, { enabled: 'true' }, { source: '__proto__' }, { when: 'onKill' },
    { script: 'external code' }, { changes: [] }, { itemId: 'ring' }, { changes: Array(7).fill(modifier('defense.ac')) },
    ...[{ target:'system.runtime.health.current' }, { target:'__proto__.x' }, { mode:'set' },
      { value: 100 }, { value: 1.5 }, { value: '1' }, { bonusType: '???' }, { bonusType: 'armor' },
      { value: '@combat.bab+1' }, { script: 'roll()' }].map(row => ({ changes: [{ ...sample.changes[0], ...row }] })),
    { when: 'fear' }, { when:'ranged', changes:[modifier('combat.meleeAttack')] },
    { changes:[modifier('defense.resistances.fire', -2)] }, { changes:[modifier('defense.dr', 2, 'trait')] },
  ]) {
    assert.throws(() => cards.parse({ ...sample, ...patch }, pc), { code: 'invalid_rule_card' });
    assert.equal(run(pc, 'ruleCard.upsert', { card: { ...sample, ...patch } }).blocked, 'invalid_rule_card');
  }
  assert.equal(pc.system.features.length, 0);
  assert.throws(() => cards.parse('{bad json', pc), /格式错误/);
  assert.throws(() => cards.parse(' '.repeat(16385), pc), /过大/);
  assert.throws(() => cards.parse({ ...sample, changes: [...sample.changes, modifier('missing')] }, pc), /第 2 行/);
  save(pc);
  pc.system.features[0].ruleCard.when = 'unknown';
  pc.system = rules.actor.normalizeSystem(pc.system);
  assert.equal(derive(pc).combat.attackBonus, 0);
  assert.ok(pc.system.features[0].invalidRuleCard);
  assert.match(pc.system.features[0].originalCard, /unknown/);
  assert.deepEqual(rules.actor.normalizeSystem(pc.system).features, pc.system.features);
});

test('typed rule cards use the current status winners, not a second sum, even after reload', () => {
  const pc = actor('pc');
  const ctx = { effects: [{ label:'战歌', id:'song', enabled:true, changes:[modifier('attack', 2, 'morale')] }] };
  const preview = cards.preview(pc, sample, ctx);
  assert.deepEqual(preview.changes, []);
  assert.ok(preview.coverage.some(row => row.winner === '战歌' && row.ignored.includes(sample.name)));
  save(pc);
  assert.equal(derive(pc, ctx).combat.meleeAttack, 2);
  assert.equal(derive(pc).combat.meleeAttack, 1);
  save(pc, { ...sample, source:'trait', name:'先机', changes:[modifier('attack', 1, 'trait')] });
  assert.equal(derive(pc, ctx).combat.rangedAttack, 3);
  assert.equal(derive(pc).combat.cmb, 2);
});

test('conditions apply per target at 30 feet, and never leak into unrelated checks', () => {
  const pc = actor('pc');
  const near = { ...sample, when:'pointBlank', changes:[modifier('attack'), modifier('damage', 2)] };
  for (const meters of [null, undefined, -1, Infinity, 9.1]) {
    assert.equal(cards.preview(pc, near, { attackType:'ranged', meters }).matches, false);
  }
  const ranged = cards.preview(pc, near, { attackType:'ranged', meters:9 });
  assert.equal(ranged.matches, true);
  assert.deepEqual(ranged.changes.map(r => r.target).sort(), ['system.combat.damage', 'system.combat.rangedAttack']);
  const melee = cards.preview(pc, { ...sample, when:'melee' }, { attackType:'melee', meters:1 });
  assert.deepEqual(melee.changes.map(r => r.target), ['system.combat.meleeAttack']);
  save(pc, near);
  save(pc, { ...sample, name: '镇定', source:'classFeature', when:'fear', changes:[modifier('will', 3, 'morale')] });
  assert.equal(derive(pc).saves.will, 0);
  assert.equal(derive(pc, { fear:true }).saves.will, 3);
  assert.equal(derive(pc, { fear:true }).saves.ref, 0);
  const bow = meters => strike(pc, { id: 'pf1e-longbow', meters });
  assert.deepEqual([bow(9).check.total, bow(9).totalDamage], [13,7]);
  assert.deepEqual([bow(9.01).check.total, bow(9.01).totalDamage], [12,5]);
  assert.deepEqual([strike(pc).check.total, strike(pc).totalDamage], [12,5]);
});

test('a bound item rule card follows actual equipment, quantity and identity without editing the base item', () => {
  const pc = actor('pc');
  const card = { ...sample, source:'item', itemId:'pin' };
  assert.equal(cards.preview(pc, card).state, '找不到绑定的装备');
  for (const id of ['pin', 'other']) run(pc, 'item.upsert', { item:{ id, name:'佩饰', quantity:1, equipped:id === 'other' } });
  assert.equal(cards.preview(pc, card).state, '尚未穿戴');
  save(pc, card);
  for (const equipped of [true, false, true]) {
    run(pc, 'item.toggle-equip', { itemId:'pin', equipped });
    pc.system = rules.actor.normalizeSystem(pc.system);
    assert.equal(strike(pc).check.total, equipped ? 13 : 12);
  }
  assert.deepEqual(cards.export(pc.system.features[0]), card);
  pc.system.inventory[0].quantity = 0;
  assert.equal(derive(pc).combat.meleeAttack, 0);
  pc.system.inventory.shift();
  assert.equal(derive(pc).combat.meleeAttack, 0);
});

test('all registered card targets have a derived result for a character owning those skills', () => {
  const pc = actor('pc');
  pc.system.skills = ['perception','stealth','climb','test-2'].map(id => ({ id, name:id, ranks:1, ability:'int' }));
  for (const [target] of cards.targets(pc)) {
    const preview = cards.preview(pc, { ...sample, changes:[modifier(target, 2)] });
    const change = preview.changes.find(c => c.target === target);
    assert.ok(change, target);
    if (target === 'system.defense.dr') assert.match(change.after, /2\/—/);
    else assert.equal(change.after - change.before, 2, target);
  }
});

test('Power Attack is applied once for the new action, legacy formula, dialog, feat, hand and combat maneuver', () => {
  const pc = actor('hero', { str:16 }, [{ id:'preset-power-attack' }]);
  pc.system.combat.bab = 8;
  const id = 'pf1e-power-attack';
  const preset = rules.actions.presets.find(a => a.id === id);
  const legacy = {
    check:{ ...preset.check, bonusFormula:'@combat.meleeAttack-1' },
    effects:{ damage:[{ ...preset.effects.damage[0], formula:'1d8+@abilities.str.mod+2' }] },
  };
  for (const [hand, damage] of [['main',14],['two',18],['off',9]]) {
    for (const extra of [{}, { checkBonus:-1, damageBonus:2 }]) {
      const situationalModifiers = { hand, powerAttack:true, ...extra };
      for (const opts of [{}, { id }, { id, overrides:legacy }]) {
        const hit = strike(pc, { ...opts, situationalModifiers });
        assert.deepEqual([hit.check.total, hit.totalDamage], [20, damage]);
      }
    }
  }
  assert.equal(strike(pc, { id:'pf1e-trip' }).check.total, 20);
  pc.system.features[0].enabled = false;
  assert.equal(strike(pc, { id:'pf1e-trip' }).check.total, 23);
  assert.deepEqual([strike(pc, { id }).check.total, strike(pc, { id }).totalDamage], [20, 14]);
});

test('weapon focus requires a matching weapon, precise shot only offsets firing into melee, legacy review leaves names alone', () => {
  const pc = actor('hero', {}, [{ id:'fighter-feat-8', name:'武器专攻' }, { id:'custom', name:'武器专攻' }]);
  const snapshot = structuredClone(pc);
  const rows = cards.review(pc);
  assert.equal(rows[0].ruleId, 'chm-feat-武器专攻');
  assert.equal(rows[1].kind, 'manual');
  assert.ok(rows[0].notes.length >= 2);
  assert.deepEqual(pc, snapshot);
  assert.equal(strike(pc).check.total, 12);
  assert.ok(strike(pc).tacticalNotes.some(s => s.includes('尚未指定')));
  pc.system.features[0].weaponActionId = 'pf1e-longsword';
  assert.equal(strike(pc).check.total, 13);
  const options = { id:'pf1e-longbow', situationalModifiers:{ targetInMelee:true } };
  assert.equal(strike(pc, options).check.total, 8);
  pc.system.features.push({ id:'local-precise', ruleId:'chm-feat-精准射击', enabled:true });
  assert.equal(strike(pc, options).check.total, 12);
  assert.equal(strike(pc, { id:'pf1e-longbow' }).check.total, 12);
  assert.ok(strike(pc, options).tacticalNotes.some(s => s.includes('免除')));
});

test('hyphenated skill IDs in formulas distinguish subtraction, custom numbers and UTF-8 names', () => {
  const pc = actor('hero');
  pc.system.skills = [{ id:'自定-2', ability:'dex', name:'测试', ranks:6 }];
  save(pc, { ...sample, changes:[modifier('skills.自定-2', 2)] });
  const check = rules.actions.presets.find(a => a.id === 'pf1e-longsword').check;
  const hit = strike(pc, { overrides:{ check:{ ...check, bonusFormula:'@skills.自定-2-1' } } });
  assert.equal(hit.check.total, 19);
});

test('the same weapon groups drive catalog filters, fighter choices and level-dependent bonuses', () => {
  const load = name => JSON.parse(readFileSync(new URL('../packs/pf1e/' + name + '.json', import.meta.url))).items;
  const fighter = load('classes').find(c => c.id === 'fighter');
  assert.deepEqual(fighter.optionGroups.fighter, WEAPON_GROUP_LABELS.map((name, i) => ({ id:'fighter-fighter-' + (i+1), name })));
  const weapons = [...load('items'), ...load('items-extra')].filter(i => i.category === 'weapon');
  assert.equal(weapons.length, 114);
  assert.deepEqual(weapons.filter(i => !weaponGroupLabels(i.actionId).length).map(i => i.name), ['袖箭']);
  const actions = new Map([...load('actions'), ...load('actions-extra')].map(a => [a.id, a]));
  const start = ['闪避', '近距射击', null, '健壮'];
  for (const [name, weapon] of [['武僧武器', '双钩'], ['火器', '步枪']]) {
    const pc = buildFighter([...start, name]);
    const action = actions.get('chm-weapon-' + weapon);
    assert.equal(weaponTraining(pc, action.id), 1);
    assert.equal(weaponTraining(pc, 'pf1e-longsword'), 0);
    const hit = strike(pc, { overrides:action });
    const untrained = structuredClone(pc);
    untrained.system.features.find(f => f.name === name).enabled = false;
    const compare = strike(untrained, { overrides:action });
    assert.equal(hit.check.total - compare.check.total, 1);
    assert.equal(hit.totalDamage - compare.totalDamage, 1);
    const down = rules.progression.revertLastLevelUp(pc);
    assert.equal(down.changed, true);
    assert.equal(weaponTraining(down.actor, action.id), 0);
  }
  const pc = buildFighter([...start, '轻刃', '精准射击', null, '精通先攻', '投掷武器']);
  assert.equal(weaponTraining(pc, 'pf1e-dagger'), 2);
  assert.equal(weaponTraining(pc, 'chm-weapon-标枪'), 1);
  assert.equal(weaponTraining(pc, 'chm-weapon-袖箭'), 0);
  assert.equal(weaponTraining(rules.progression.revertLastLevelUp(pc).actor, 'pf1e-dagger'), 1);
});

test('all 114 equipped weapon cards keep the matching action, damage track, threat and ammo without a learned copy', () => {
  const load = name => JSON.parse(readFileSync(new URL('../packs/pf1e/' + name + '.json', import.meta.url))).items;
  const weapons = [...load('items'), ...load('items-extra')].filter(i => i.category === 'weapon');
  const actions = new Map([...load('actions'), ...load('actions-extra')].map(a => [a.id, a]));
  const pc = actor('hero');
  pc.system.actions = [];
  const profile = action => {
    const dmg = action.effects.damage[0];
    const cost = inspectActionResourceCost(action, pc, { ruleset: rules });
    return [action.id, action.check.attackType, action.check.bonusFormula, action.check.critThreatMin,
      action.check.critMultiplier, action.rangeMeters, dmg.formula, dmg.damageType, dmg.woundType,
      cost?.itemId, cost?.amount];
  };
  for (const item of weapons) {
    pc.system = rules.actor.normalizeSystem({ ...pc.system, inventory: [{ ...item, equipped: true, actionId: undefined }] });
    const hud = resolvePrimaryWeaponAction(pc, { ruleset: rules });
    assert.ok(isWeaponAction(hud), item.name);
    assert.deepEqual(profile(hud), profile(actions.get(item.actionId)), item.name);
  }
  const custom = { id: 'personal', name: '长剑', equipped: true, quantity: 1, category: 'weapon', weapon: { damageFormula: '1d4' } };
  pc.system = rules.actor.normalizeSystem({ ...pc.system, inventory: [custom] });
  assert.equal(resolvePrimaryWeaponAction(pc, { ruleset: rules }).id, 'weapon:personal');
});

test('PF1e keeps non-additive modifier modes in legacy rows and in derived attributes', () => {
  for (const [mode, value, expected] of [['multiply', 2, 20], ['max', 13, 13], ['min', 7, 7], ['set', 16, 16]]) {
    const pc = actor('hero', { str: 10 }, [{ id: 'old', modifiers: [{ ...modifier('attributes.str', value), mode }] }]);
    const [row] = pc.system.features[0].modifiers;
    assert.equal(row.mode, mode);
    assert.ok(renderModifierRowsEditor([row], resolveSheetUiConfig({ ruleset: rules })).includes(`data-mod-mode="${mode}"`));
    assert.equal(derive(pc).abilities.str.score, expected, mode);
  }
});
