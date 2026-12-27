import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDefaultActor } from '../src/actor/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { applyActorLevelUp } from '../src/progression/level-up-engine.js';
import { renderAbilityDraft, renderDraftReview } from '../src/ui/ability-draft.js';
import { renderModernFeaturesTab, renderModernSheetHero } from '../src/entities/sheet/modern-tabs.js';
import { createSheetContext } from '../src/entities/sheet/permission.js';
import { applyPf1eActorOperation } from '../src/rulesets/pf1e/actor.js';
import { openLevelUpWizard } from '../src/ui/level-up-wizard.js';
import { worldOperationsToDocumentWrites } from '../src/documents/protocol.js';

const config=ruleset.progression.characterBuilder;
const seed=createDefaultActor({id:'pc-draft',name:'建卡测试',ruleset});
const data = file=>JSON.parse(readFileSync(new URL('../packs/pf1e/'+file,import.meta.url),'utf8'));
const context={classes:data('classes.json').items,archetypes:data('archetypes.json').items};

test('level-up wizard submits JSON-safe operations for default and rolled HP', async () => {
  const actor = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'wizard' });
  for (const roll of [false, true]) {
    const clicks = new Map();
    const dialog = {
      setAttribute() {}, remove() {}, querySelectorAll() { return []; },
      querySelector(selector) {
        if (!['[data-lu-next]', '[data-lu-roll-hd]', '[data-lu-submit]'].includes(selector)) return null;
        if (!this.innerHTML.includes(selector.slice(1, -1))) return null;
        return { addEventListener: (_, callback) => clicks.set(selector, callback) };
      },
    };
    let submitted;
    await openLevelUpWizard({
      actor, ruleset, ...context, feats: [],
      documentNode: { body: { appendChild() {} }, createElement: () => dialog },
      onCommit: value => { submitted = value; },
    });
    clicks.get('[data-lu-next]')();
    if (roll) clicks.get('[data-lu-roll-hd]')();
    clicks.get('[data-lu-next]')();
    clicks.get('[data-lu-next]')();
    await clicks.get('[data-lu-submit]')();
    const { plan, context: selected, result } = submitted;
    assert.equal(result.actor.system.identity.level, 6);
    assert.equal(Object.hasOwn(plan, 'hpRoll'), roll);
    if (roll) assert.ok(plan.hpRoll >= 1 && plan.hpRoll <= 6);
    for (const target of [{ actorId: actor.id }, { tokenId: 'token-wizard' }]) {
      const operation = { type: 'progression.applyLevelUp', plan, context: selected };
      const writes = worldOperationsToDocumentWrites([{
        type: 'actor.runtime.perform', payload: { sceneId: 'scene', ...target, operation },
      }]);
      assert.equal(writes.length, 1);
    }
  }
});

test('NPC level controls target a map instance, not the shared template', () => {
  const actor = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'mage' });
  actor.type = 'npc';
  const sheetContext = createSheetContext({ permissionLevel: 'gm', mode: 'edit' });
  for (const token of [null, { id: 'mage-1', actorLink: false }]) {
    const hero = renderModernSheetHero({ actor, token, ruleset, sheetContext });
    const features = renderModernFeaturesTab({ actor, token, rulesetId: ruleset.id, editable: true });
    for (const html of [hero, features]) assert.equal(html.includes('data-sheet-level-up'), Boolean(token));
    if (!token) assert.match(hero, /地图上的 NPC 棋子/);
  }
});

test('all point-buy arrays use the exact selected budget before applying core racial adjustments',()=>{
  assert.equal(infiniteHorrorRuleset.progression.characterBuilder,undefined);
  assert.equal(config.races.length,7);
  assert.deepEqual(config.budgets,[10,15,20,25]);
  for (const race of config.races) for (const budget of config.budgets) for (let i=0;i<config.presets.length;i++) {
    const input={...config.defaults('新角色',budget,i),raceId:race.id};
    const result=config.prepare(seed,input);
    assert.ok(result.ok,result.errors.join(' '));
    assert.equal(result.spent,budget);
    assert.equal(result.actor.system.health.max,0);
    for (const [k,v] of Object.entries(input.scores)) {
      assert.equal(result.actor.system.attributes[k],v+(race.flexible?(input.racialAbility===k?2:0):race.adjustments[k]||0));
    }
  }
  assert.equal(seed.system.health.max,10);
  assert.equal(seed.system.identity.level,0);
});

test('invalid creation data cannot advance the wizard or alter an existing actor',()=>{
  const input=config.defaults();
  for (const override of [
    {raceId:'unknown'},{budget:-1},{name:'   '},{racialAbility:'__proto__'},
    {scores:{...input.scores,str:6}}, {scores:{...input.scores,dex:18}},
    {scores:{...input.scores,int:11.5}}, {scores:{con:10}},
  ]) {
    const result=config.prepare(seed,{...input,...override});
    assert.equal(result.ok,false);
    assert.ok(!result.actor);
  }
  assert.equal(config.prepare({...seed,type:'monster'},input).ok,false);
  const before=structuredClone(seed);
  before.system.identity.level=4;
  assert.equal(config.prepare(before,input).ok,false);
  for (const file of ['classes-prestige.json','classes-mythic.json']) {
    assert.equal(data(file).items.some(config.isStartingClass),false);
  }
  assert.equal([...context.classes,...data('classes-extended.json').items].filter(config.isStartingClass).length,46);
});

test('one starting hit die, human bonus, career choices, saves and skill ranks are granted through regular progression',()=>{
  const draft=config.prepare(seed,config.defaults('战士 & 队长'));
  const plan={classId:'fighter',hpMode:'max',enforceChoices:true,chosenFeatures:['feat-power-attack'],
    chosenFeats:['精通先攻','健壮'],skillAllocations:{climb:1}};
  const first=applyActorLevelUp(draft.actor,plan,ruleset,context);
  assert.ok(first.ok,first.errors?.join(' '));
  assert.equal(first.actor.system.health.max,13);
  assert.equal(first.actor.system.runtime.health.current,13);
  assert.equal(first.actor.system.skills.find(s=>s.id==='climb').classSkill,true);
  assert.equal(first.actor.system.identity.level,1);
  assert.equal(first.preview.generalFeatSlots,2);
  assert.equal(first.preview.skillRanksPerLevel,3);
  assert.equal(first.actor.system.progression.levelHistory.length,1);
  const second=applyActorLevelUp(first.actor,{classId:'wizard',chosenFeatures:['sch-evocation'],enforceChoices:true},ruleset,context);
  assert.ok(second.ok,second.errors?.join(' '));
  const html=renderModernFeaturesTab({actor:second.actor,rulesetId:ruleset.id,editable:true});
  assert.match(html,/总等级 2/);
  assert.match(html,/data-sheet-level-up="fighter"/);
  assert.match(html,/data-sheet-level-up="wizard"/);
  assert.match(html,/成长记录/);
  assert.doesNotMatch(renderModernFeaturesTab({actor:second.actor,rulesetId:ruleset.id,editable:false}),/data-sheet-level-up/);
  assert.equal(draft.actor.system.classes.length,0);
});

test('manual edits keep the career link and choices, and play mode hints respect sheet permissions',()=>{
  const draft=config.prepare(seed,config.defaults('凯'));
  const {actor}=applyActorLevelUp(draft.actor,{
    classId:'fighter',chosenFeatures:['feat-power-attack'],hpMode:'max',enforceChoices:true,
  },ruleset,context);
  const original=structuredClone(actor.system.classes[0]);
  const op={type:'class.upsert',classEntry:{id:original.id,notes:'本地备注'}};
  assert.ok(applyPf1eActorOperation(actor,op).changed);
  assert.deepEqual(actor.system.classes[0],{...original,notes:'本地备注'});
  assert.equal(actor.system.classes[0].classPackId,'fighter');
  const hero=(permissionLevel,mode)=>renderModernSheetHero({
    actor,ruleset,sheetContext:createSheetContext({permissionLevel,mode}),
  });
  assert.match(hero('owner','play'),/data-sheet-level-up/);
  assert.doesNotMatch(hero('observer','edit'),/升级 \/ 兼职请先点|data-sheet-level-up/);
  assert.match(hero('gm','edit'),/data-sheet-level-up/);
});

test('point controls and confirmation preview escape names and reflect the racial modifier',()=>{
  const input={...config.defaults('<img src=x>'),raceId:'dwarf'};
  const draft=config.prepare(seed,input);
  assert.equal(draft.actor.system.combat.speedFeet,20);
  assert.equal(draft.actor.system.senses.darkvisionFeet,60);
  const html=renderAbilityDraft(config,input,draft)+renderDraftReview(config,draft);
  assert.doesNotMatch(html,/<img/);
  assert.match(html,/矮人/);
  assert.match(html,/体质 16/);
  assert.equal((html.match(/data-build-stat=/g)||[]).length,12);
});

test('preview includes selected feat modifiers while the audit keeps only the base save increase',()=>{
  const draft=config.prepare(seed,config.defaults('青弦',20,2));
  const plan={classId:'wizard',hpMode:'max',enforceChoices:true,chosenFeatures:['sch-evocation'],chosenFeats:['preset-iron-will']};
  const result=applyActorLevelUp(draft.actor,plan,ruleset,{...context,feats:data('features.json').items});
  assert.ok(result.ok,result.errors?.join(' '));
  assert.equal(result.preview.before.will,1);
  assert.equal(result.preview.after.will,5);
  assert.equal(result.preview.after.will,ruleset.actor.derive(result.actor).saves.will);
  assert.equal(result.audit.meta.willDelta,2);
  assert.equal(result.actor.system.saves.baseWill,2);
  assert.equal(draft.actor.system.features.length,0);
});
