import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCompendiumPackJson } from '../src/content/exchange-format.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { derivePf1eActor, normalizePf1eSystem, applyPf1eActorOperation } from '../src/rulesets/pf1e/actor.js';
import {
  getActorProgressionSummary,
  awardActorXp,
  previewActorLevelUp,
  applyActorLevelUp,
  revertActorLastLevelUp,
} from '../src/progression/level-up-engine.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

async function loadStarterPacks() {
  const classesRaw = await readFile(path.join(rootDir, 'packs', 'pf1e', 'classes.json'), 'utf8');
  const archetypesRaw = await readFile(path.join(rootDir, 'packs', 'pf1e', 'archetypes.json'), 'utf8');
  const classesParsed = parseCompendiumPackJson(classesRaw, 'pf1e');
  const archetypesParsed = parseCompendiumPackJson(archetypesRaw, 'pf1e');
  return { classesParsed, archetypesParsed };
}

function makeFighterActor(extraSystem = {}) {
  return {
    id: 'actor-test-1',
    name: '测试战士',
    type: 'pc',
    system: normalizePf1eSystem({
      identity: { race: '人类', className: '战士', level: 1, size: 'medium' },
      attributes: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      health: { max: 12 },
      combat: { bab: 1, speedFeet: 30 },
      saves: { baseFort: 2, baseRef: 0, baseWill: 0 },
      classes: [{
        id: 'fighter',
        classPackId: 'fighter',
        name: '战士',
        level: 1,
        hitDie: 'd10',
        babBonus: 1,
        fortBonus: 2,
        refBonus: 0,
        willBonus: 0,
        icon: 'sem:class.martial.warrior',
      }],
      skills: [{ id: 'climb', name: '攀爬', ability: 'str', ranks: 1, classSkill: true, misc: 0 }],
      features: [],
      ...extraSystem,
    }),
  };
}

test('packs/pf1e classes and archetypes pass parseCompendiumPackJson and use sem:class.* icons', async () => {
  const { classesParsed, archetypesParsed } = await loadStarterPacks();
  assert.equal(classesParsed.ok, true);
  assert.equal(classesParsed.category, 'classes');
  assert.equal(classesParsed.items.length, 11);
  for (const item of classesParsed.items) {
    assert.match(String(item.icon || ''), /^sem:class\./, `class ${item.id} must use sem:class.* icon`);
  }

  assert.equal(archetypesParsed.ok, true);
  assert.equal(archetypesParsed.category, 'archetypes');
  assert.equal(archetypesParsed.items.length, 8);
  for (const item of archetypesParsed.items) {
    assert.match(String(item.icon || ''), /^sem:class\./, `archetype ${item.id} must use sem:class.* icon`);
    assert.ok(item.baseClassId, `archetype ${item.id} must declare baseClassId`);
  }
});

test('PF1e XP tracks (fast/medium/slow/milestone) and awardActorXp work accurately', () => {
  const base = makeFighterActor();
  // Legacy actor without progression field must remain fully compatible
  assert.equal(base.system.progression, undefined);
  const initialSummary = getActorProgressionSummary(base, pf1eRuleset);
  assert.equal(initialSummary.supported, true);
  assert.equal(initialSummary.xp, 0);
  assert.equal(initialSummary.currentLevel, 1);
  assert.equal(initialSummary.nextLevelXp, 2000);
  assert.equal(initialSummary.canLevelUp, false);

  const medAward = awardActorXp(base, { amount: 2000, track: 'medium', reason: '击败强盗' }, pf1eRuleset);
  assert.equal(medAward.ok, true);
  assert.equal(medAward.status.canLevelUp, true);
  assert.equal(medAward.status.pendingLevels, 1);

  const fastAward = awardActorXp(base, { amount: 1300, track: 'fast' }, pf1eRuleset);
  assert.equal(fastAward.status.canLevelUp, true);
  assert.equal(fastAward.status.pendingLevels, 1);

  const slowAward = awardActorXp(base, { amount: 2000, track: 'slow' }, pf1eRuleset);
  assert.equal(slowAward.status.canLevelUp, false);
  assert.equal(slowAward.status.nextLevelXp, 3000);

  const msAward = awardActorXp(base, { mode: 'milestone', track: 'milestone', milestoneLevels: 2 }, pf1eRuleset);
  assert.equal(msAward.status.track, 'milestone');
  assert.equal(msAward.status.pendingLevels, 2);
  assert.equal(msAward.status.canLevelUp, true);
});

test('same-class level-up, multiclassing, archetype replacement, N-pick-K, ability bump and revert round-trip', async () => {
  const { classesParsed, archetypesParsed } = await loadStarterPacks();
  const context = { classes: classesParsed.items, archetypes: archetypesParsed.items };

  // 1. Same-class fighter 1 -> 2 with N-pick-K enforcement
  const fighter1 = makeFighterActor({ progression: { xp: 2000, track: 'medium', levelHistory: [] } });
  const missingChoice = previewActorLevelUp(fighter1, { classId: 'fighter', enforceChoices: true }, pf1eRuleset, context);
  assert.equal(missingChoice.ok, false);
  assert.match(missingChoice.errors[0], /尚未选择/);

  // 2. Apply fighter 1 -> 2 with archer archetype (replaces ftr-bravery at Lv.2 with arc-hawkeye)
  const lv2Res = applyActorLevelUp(fighter1, {
    classId: 'fighter',
    archetypeId: 'arch-archer',
    hpMode: 'average',
    favoredBonus: 'hp',
    skillAllocations: { climb: 1 },
    chosenFeatures: ['feat-precise-shot'],
    enforceChoices: true,
  }, pf1eRuleset, context);
  assert.equal(lv2Res.ok, true);
  assert.equal(lv2Res.preview.replacedFeatureIds.includes('ftr-bravery'), true);
  assert.equal(lv2Res.actor.system.features.some(f => f.id === 'arc-hawkeye'), true);
  assert.equal(lv2Res.actor.system.features.some(f => f.id === 'ftr-bravery'), false);
  // d10 avg 6 + conMod 2 + favored 1 = +9 HP -> 12 + 9 = 21
  assert.equal(lv2Res.actor.system.health.max, 21);
  assert.equal(lv2Res.actor.system.combat.bab, 2);
  assert.equal(lv2Res.actor.system.progression.levelHistory.length, 1);

  // 3. Multiclass into wizard at total Lv.3 (odd level -> general feat slot + spell slots!)
  const lv3Res = applyActorLevelUp(lv2Res.actor, {
    classId: 'wizard',
    hpMode: 'max',
    chosenFeats: ['精通先攻'],
    chosenFeatures: ['sch-evocation'],
    enforceChoices: true,
  }, pf1eRuleset, context);
  assert.equal(lv3Res.ok, true);
  assert.equal(lv3Res.preview.isMulticlass, true);
  assert.equal(lv3Res.preview.generalFeatSlots, 1);
  assert.equal(lv3Res.actor.system.identity.level, 3);
  assert.equal(lv3Res.actor.system.spellcasting.casterLevel, 1);
  assert.equal(lv3Res.actor.system.spellcasting.spellSlots['0'].max, 3);
  assert.equal(lv3Res.actor.system.spellcasting.spellSlots['1'].max, 1);

  // 4. Level 4 triggers ability bump (+1 STR allowed; disallowed on Lv.3)
  const badBump = previewActorLevelUp(lv2Res.actor, { classId: 'fighter', abilityBump: 'str' }, pf1eRuleset, context);
  assert.equal(badBump.ok, false);
  const lv4Res = applyActorLevelUp(lv3Res.actor, {
    classId: 'fighter',
    abilityBump: 'str',
    hpMode: 'average',
  }, pf1eRuleset, context);
  assert.equal(lv4Res.ok, true);
  assert.equal(lv4Res.actor.system.attributes.str, 17);
  assert.equal(lv4Res.actor.system.identity.level, 4);

  // 5. Revert Lv.4 -> Lv.3 -> Lv.2 -> Lv.1 cleanly
  const rev3 = revertActorLastLevelUp(lv4Res.actor, pf1eRuleset);
  assert.equal(rev3.ok, true);
  assert.equal(rev3.actor.system.identity.level, 3);
  assert.equal(rev3.actor.system.attributes.str, 16);

  const rev2 = revertActorLastLevelUp(rev3.actor, pf1eRuleset);
  assert.equal(rev2.ok, true);
  assert.equal(rev2.actor.system.identity.level, 2);
  assert.equal(rev2.actor.system.spellcasting.casterLevel, 0);
  assert.equal(rev2.actor.system.spellcasting.spellSlots['1'].max, 0);

  const rev1 = revertActorLastLevelUp(rev2.actor, pf1eRuleset);
  assert.equal(rev1.ok, true);
  assert.equal(rev1.actor.system.identity.level, 1);
  assert.equal(rev1.actor.system.health.max, 12);
  assert.equal(rev1.actor.system.combat.bab, 1);
  assert.equal(rev1.actor.system.progression.levelHistory.length, 0);
});

test('legacy actor without progression field derives cleanly and supports runtime ops', () => {
  const legacy = makeFighterActor();
  delete legacy.system.progression;
  const before = derivePf1eActor(legacy);
  assert.equal(before.health.max, 12);
  assert.equal(before.combat.bab, 1);

  const opAward = applyPf1eActorOperation(legacy, { type: 'progression.awardXp', amount: 2500 });
  assert.equal(opAward.changed, true);
  assert.equal(legacy.system.progression.xp, 2500);
  assert.equal(opAward.value.canLevelUp, true);
});
