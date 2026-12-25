import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { classRules } from '../src/rulesets/pf1e/class-library.js';
import { featureLibrary } from '../src/rulesets/pf1e/feature-library.js';
import { registerPf1eActions } from '../src/rulesets/pf1e/action-index.js';
import { registerPf1eSpells, pf1eSpellProfile } from '../src/rulesets/pf1e/spells.js';
import { resolveCasting } from '../src/rulesets/pf1e/casting.js';
import { executeActionPipeline } from '../src/actions/pipeline.js';

const read = (file) => JSON.parse(readFileSync(new URL('../packs/pf1e/' + file, import.meta.url)));
const all = (category) =>
  read('manifest.json')
    .packs.filter((p) => p.category === category)
    .flatMap((p) => read(p.file).items);
const spells = all('spells');
const actions = all('actions');
registerPf1eSpells(spells);
registerPf1eActions(actions);
const cards = ruleset.actor.ruleCards;
const pack = cards.pack;
const make = () => ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'actor' });
const derive = (actor, opts) => ruleset.actor.derive(actor, opts);
const feat = (name, choice) => ({ mode: 'passive', ref: 'chm-feat-' + name, ...(choice && { choice }) });
const trait = (name, choice) => ({ ...feat(name, choice), ref: 'chm-trait-' + name });
const apply = (actor, ...list) => pack.apply(actor, pack.operation(pack.wrap(list)));
const grant = (actor, ...ids) =>
  actor.system.features.push(
    ...ids.map((id) => ({ id, category: 'classFeature', name: id, enabled: true, modifiers: [] }))
  );

test('every built-in passive round trips via its own ID, without executable payload or duplicated modifiers', () => {
  const refs = pack.builtIn.catalog();
  const actor = make();
  assert.ok(refs.length >= 230);
  assert.equal(refs.length, new Set(refs.map((r) => r.ref)).size);
  for (const { ref } of refs) {
    const card = pack.builtIn.reference({ id: ref });
    assert.equal(card.ref, ref);
    assert.equal(pack.preview(actor, pack.wrap([card])).changed, 1);
    assert.equal(pack.parse(pack.wrap([card]), actor).cards[0].ref, ref);
    assert.ok(!('modifiers' in card));
  }
  assert.equal(cards.binding('features', { id: 'other', name: '法术升阶' }, actor), null);
  for (const bad of [
    { ref: 'unknown' },
    { choice: '错误' },
    { weaponActionId: 'pf1e-longsword' },
    { enabled: 1 },
    { modifiers: [] },
  ]) {
    const result = apply(actor, trait('急性子'), { ...feat('法术专攻', '塑能'), ...bad });
    assert.equal(result.changed, false);
    assert.equal(actor.system.features.length, 0);
  }
  assert.ok([...featureLibrary.values()].every((r) => r.hint && !r.name.includes(' ')));
});

test('training is conditional, choice is portable and typed trait bonuses are capped across aliases', () => {
  const actor = make();
  actor.system.skills = [
    { id: 'old', name: '知识(神秘)', ability: 'int', ranks: 3 },
    { id: 'jump', name: '体操', ability: 'dex', ranks: 10 },
    { id: 'care', name: '医疗', ability: 'wis', ranks: 0 },
  ];
  const before = derive(actor).checks.skills;
  const list = [
    trait('数理通', '知识（工程）'),
    feat('技能专攻', '特技'),
    trait('急性子'),
    trait('特技师'),
    trait('智医师'),
  ];
  const snapshot = structuredClone(actor.system.skills);
  assert.equal(apply(actor, ...list).imported, list.length);
  const { checks } = derive(actor);
  const [knowledge, jump, care] = checks.skills;
  assert.equal(knowledge.classBonus, 0);
  assert.equal(knowledge.total, before[0].total + 1);
  assert.equal(jump.total, before[1].total + 3 + 6 + 1);
  assert.equal(care.ability, 'int');
  const created = checks.skills.find((sk) => sk.name === '知识（工程）');
  assert.ok(created.classSkill && created.granted);
  assert.equal(created.classBonus, 0);
  assert.equal(created.total, 5);
  assert.deepEqual(actor.system.skills, snapshot);
  const file = pack.exportActor(actor).pack;
  assert.deepEqual(
    file.cards.filter((c) => c.mode === 'passive'),
    list.map((c) => ({ ...c, enabled: true }))
  );
  assert.equal(apply(actor, ...list).blocked, 'duplicate_rule_card');
  actor.system.features.forEach((f) => {
    f.enabled = false;
  });
  assert.deepEqual(derive(actor).checks.skills, before);
});

test('casting keeps spell-specific scaling, slot level, save DC and resistance penetration apart', () => {
  const actor = make(),
    id = 'pf1e-burning-hands';
  const source = actor.system.spellcasting.sources[0];
  source.spellbook = [];
  actor.system.actions = [];
  const plan = cards.grant(actor, 'spells', { id, name: '替换名称', effects: { damage: [{ formula: '100d6' }] } });
  assert.equal(pack.apply(actor, plan.operation).changed, true);
  assert.deepEqual(actor.system.spellcasting.sources[0].spellbook, [id]);
  assert.equal(cards.grant(actor, 'spells', { id }).changed, 0);
  const base = derive(actor).spellcasting.sources[0];
  assert.ok(
    apply(
      actor,
      feat('法术升阶'),
      feat('法术专攻', '塑能'),
      feat('元素专攻', '火焰'),
      feat('法术穿透'),
      feat('高等法术穿透'),
      trait('天生咒', id),
      feat('法术专精', id),
      trait('法理通', source.id),
      trait('自制力'),
      trait('心无尘'),
      trait('转变者')
    ).changed
  );
  const { spellcasting } = derive(actor);
  const cast = resolveCasting(spellcasting, { spellId: id, slotLevel: 2, heighten: true });
  const profile = pf1eSpellProfile(id, cast.source, { spellLevel: cast.effectiveLevel });
  assert.equal(cast.source.casterLevel, 5);
  assert.equal(cast.source.concentration, base.concentration + 2);
  assert.equal(profile.dc, 18);
  assert.equal(profile.casterLevel, 6);
  assert.equal(profile.scalingLevel, 8);
  assert.equal(profile.penetration, 4);
  assert.equal(profile.action.effects.damage[0].formula, '5d4');
  assert.ok(cast.slotOptions.find((row) => row.heighten)?.label.includes('DC 18'));
  const slow = pf1eSpellProfile('pf1e-spell-slow', cast.source, { spellLevel: 3 });
  assert.equal(slow.action.effects.applyStatuses[0].duration.value, 5);
  assert.equal(slow.selfRounds, 2);
  assert.equal(slow.dc, 17);
  assert.equal(slow.casterLevel, 5);
  const fear = derive(actor, { fear: true });
  assert.ok(apply(actor, trait('无畏者'), trait('转生者'), trait('沙之子')).changed);
  assert.equal(derive(actor, { fear: true }).saves.fort, fear.saves.fort + 2);
  assert.equal(derive(actor, { saveTags: profile.saveTags }).saves.ref, fear.saves.ref + 1);
  assert.equal(derive(actor).saves.fort, fear.saves.fort);
});

test('all reviewed class bindings exist in the shipped book, and rank changes follow actual feature rows', () => {
  const ids = new Map(all('classes').flatMap((c) => (c.classFeatures || []).map((f) => [f.id, c.id])));
  assert.ok(classRules.size >= 249);
  for (const [id, r] of classRules) {
    assert.ok(ids.has(id), id);
    if (r.classId) assert.equal(ids.get(id), r.classId, id);
  }
  const actor = make();
  actor.system.classes = [
    { id: 'rogue', level: 5 },
    { id: 'assassin', level: 1 },
  ];
  grant(actor, 'rog-sneak-attack', 'rogue-3-1', 'rogue-5-1', 'assassin-1-1', 'rog-trapfinding');
  assert.equal(derive(actor).combat.sneak, 4);
  actor.system.features.find((f) => f.id === 'rogue-5-1').enabled = false;
  assert.equal(derive(actor).combat.sneak, 3);
  const perception = (ctx) => derive(actor, ctx).checks.skills.find((sk) => sk.name === '察觉').total;
  assert.equal(perception({ trap: true }), perception({}) + 2);
  assert.equal(
    pack.exportActor(actor).pack.cards.find((c) => c.ref === 'rogue-5-1'),
    undefined
  );
});

function run(action, actor, victim, { dice = [], x = 1, effects = [], ...options } = {}) {
  const tokens = [actor, victim].map((a, i) => ({
    id: 'token-' + i,
    actorId: a.id,
    actorLink: true,
    x: i ? x : 0,
    y: 0,
    placement: 'map',
    effects: i ? effects : [],
    diameterMeters: 1,
  }));
  const result = executeActionPipeline({
    action,
    casterActor: actor,
    casterToken: tokens[0],
    explicitTargetIds: [tokens[1].id],
    scene: { id: 'scene', tokens },
    origin: tokens[0],
    actorsById: new Map([
      [actor.id, actor],
      [victim.id, victim],
    ]),
    mapPackage: { width: 500, height: 100, metersPerUnit: 1, features: [] },
    ruleset,
    statusDefinitions: ruleset.statuses.definitions,
    rng(min, max) {
      const n = dice.shift();
      assert.ok(n >= min && n < max, '骰子超出范围 ' + n + ' / ' + min + '–' + max);
      return n;
    },
    ...options,
  });
  return result.targets[0];
}
function pair() {
  const a = make(),
    b = make();
  a.partyId = 'a';
  b.partyId = 'b';
  b.id = 'victim';
  return [a, b];
}

test('reflex evasion needs the right save type, armor and ability to move', () => {
  const [a, b] = pair();
  const spell = pf1eSpellProfile('pf1e-burning-hands', { casterLevel: 2, abilityMod: 4 });
  const action = { ...spell.action, targeting: { mode: 'single', includeAllies: true } };
  const roll = (natural) => run(action, a, b, { dice: [natural, 4, 4] });
  assert.equal(roll(20).totalDamage, 4);
  grant(b, 'rog-evasion');
  assert.equal(roll(20).totalDamage, 0);
  assert.equal(roll(1).totalDamage, 8);
  grant(b, 'monk-9-1');
  assert.equal(roll(1).totalDamage, 4);
  b.system.inventory.push({ id: 'chm-armor-全身甲', quantity: 1, equipped: true });
  assert.equal(roll(20).totalDamage, 4);
  b.system.inventory.pop();
  b.system.runtime.health.current = -1;
  assert.equal(roll(20).totalDamage, 4);
  b.system.runtime.health.current = 10;
  action.check.saveAbility = 'fort';
  assert.equal(roll(20).totalDamage, 4);
});

test('weapon specializations, flank, critical and sneak damage are independently conditional', () => {
  const [a, b] = pair();
  const weapon = (id) => actions.find((s) => s.id === id);
  const sword = weapon('pf1e-longsword'),
    dagger = weapon('pf1e-dagger');
  const preview = (action, flanking = true) =>
    run(action, a, b, { situationalModifiers: { flanking }, context: { previewAttack: true } });
  const initial = preview(sword, false),
    other = preview(dagger, false);
  const chosen = (name) => ({ ...feat(name), weaponActionId: sword.id });
  assert.equal(
    apply(
      a,
      chosen('武器专攻'),
      chosen('武器专精'),
      chosen('精通重击'),
      feat('重击专攻'),
      trait('杀人鬼'),
      trait('背刺者'),
      trait('好搭档')
    ).imported,
    7
  );
  grant(a, 'rog-sneak-attack', 'rogue-3-1');
  const p = preview(sword);
  assert.equal(p.check.modifier, initial.check.modifier + 3);
  assert.equal(p.check.confirmModifier, p.check.modifier + 4);
  assert.equal(p.check.critThreatMin, 17);
  assert.equal(p.damage[0].bonus, initial.damage[0].bonus + 3);
  assert.equal(p.damage[1].formula, '2d6');
  assert.equal(preview(dagger, false).check.modifier, other.check.modifier);
  assert.equal(preview(dagger, false).damage.length, 1);
  const hit = run(sword, a, b, { dice: [20, 20, 7, 6, 5, 4], situationalModifiers: { flanking: true } });
  assert.equal(hit.damageSegments[0].criticalExtra, 2);
  assert.equal(hit.damageSegments[1].critMultiplier, 1);
  assert.equal(hit.damageSegments[1].amount, 9);
  grant(b, 'rogue-8-2');
  assert.equal(preview(sword).damage.length, 1);
});

test('a bow uses its range increments and does not give custom ranged actions an unlimited reach', () => {
  const [a, b] = pair();
  const bow = actions.find((s) => s.id === 'pf1e-longbow');
  const preview = (x, action = bow) => run(action, a, b, { x, context: { previewAttack: true } });
  const first = preview(24).check.modifier;
  assert.equal(preview(34).check.modifier, first - 2);
  apply(a, feat('远程射击'));
  assert.equal(preview(61).check.modifier, first - 2);
  assert.equal(preview(34, { ...bow, id: 'custom-bow' }), undefined);
});

test('mounted ranged combat and projectile reach share the same increment for preview and actual range', () => {
  const [a, b] = pair();
  const bow = actions.find((s) => s.id === 'pf1e-longbow');
  const peek = (x, mounted) =>
    run(bow, a, b, { x, situationalModifiers: { mounted }, context: { previewAttack: true } })?.check.modifier;
  const first = peek(2);
  assert.equal(peek(2, 'run'), first - 8);
  assert.equal(peek(bow.rangeMeters * 10 + 1.1), undefined);
  apply(a, feat('骑乘射击'), trait('游猎射程'));
  assert.equal(peek(bow.rangeMeters + 1.5, 'double'), first - 2);
  assert.equal(peek(bow.rangeMeters + 1.6, 'run'), first - 6);
  assert.equal(peek((bow.rangeMeters + 1.5) * 10), first - 18);
  // Targeting includes the two 0.5 m token radii. Never charge an eleventh increment.
  assert.equal(peek((bow.rangeMeters + 1.5) * 10 + 1), first - 18);
  assert.equal(peek((bow.rangeMeters + 1.5) * 10 + 1.1), undefined);
});

test('scimitar fire damage is separate, peaceful attacks use the right accuracy and finishers require actual negative HP', () => {
  const [a, b] = pair();
  const blade = { ...actions.find((s) => s.id === 'pf1e-longsword'), id: 'chm-weapon-弯刀' };
  const peek = (nonlethal) =>
    run(blade, a, b, { situationalModifiers: { nonlethal }, context: { previewAttack: true } }).check.modifier;
  a.system.attributes.str = 10;
  assert.equal(peek(true), peek(false) - 4);
  apply(a, trait('慈悲之刃'), trait('嗜血徒'), trait('晨花焰'));
  assert.equal(peek(true), peek(false));
  b.system.runtime.health.current = 3;
  assert.equal(run(blade, a, b, { dice: [18, 3] }).totalDamage, 3);
  assert.equal(run(blade, a, b, { dice: [18, 4] }).totalDamage, 5);
  assert.deepEqual(
    run(blade, a, b, { dice: [20, 20, 4, 4] }).damageSegments.map((s) => s.amount),
    [10, 2]
  );
});

test('Rapid Reload is scoped to its chosen crossbow, heavy crossbows still require a move', () => {
  const a = make();
  a.system.combat.bab = 11;
  const combat = derive(a).combat;
  const series = (name) =>
    ruleset.actions.weaponSeries(
      { ...actions.find((s) => s.id === 'pf1e-longbow'), id: 'chm-weapon-' + name },
      a,
      combat,
      { fullAttack: true }
    );
  assert.throws(() => series('轻弩'), { code: 'invalid_weapon_options' });
  apply(a, feat('快速装填', '轻弩'), feat('快速装填', '重弩'));
  assert.deepEqual(series('轻弩').offsets, [0, -5, -10]);
  assert.throws(() => series('手弩'), { code: 'invalid_weapon_options' });
  assert.throws(() => series('重弩'), { code: 'invalid_weapon_options' });
});

test('spell cards distinguish divine focus, eschewed mundane materials and costly restoration', async () => {
  const { castingRequirements } = await import('../src/rulesets/pf1e/components.js');
  const wizard = make();
  const simple = 'chm-spell-光亮术';
  const req = (id, tradition = 'arcane', effectChoice) =>
    castingRequirements(
      id,
      { tradition },
      wizard,
      pf1eSpellProfile(id, { casterLevel: 7 }, { spellLevel: 4, effectChoice })
    );
  assert.deepEqual(req(simple).required, ['语言', '材料']);
  assert.deepEqual(req(simple, 'divine').required, ['语言', '法器']);
  apply(wizard, feat('施法免材'));
  assert.equal(req(simple).eschew, true);
  assert.deepEqual(req(simple).required, ['语言']);
  assert.equal(req('pf1e-spell-restoration', 'divine', 'str').materialGp, 100);
  assert.equal(req('pf1e-spell-restoration', 'divine', 'permanent-str').materialGp, 1000);
  assert.equal(req('pf1e-spell-stoneskin-communal').materialGp, 250);
});
