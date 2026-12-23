import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { registerPf1eSpells, pf1eSpellProfile } from '../src/rulesets/pf1e/spells.js';
import { applyPf1eActorOperation as apply, normalizePf1eSystem } from '../src/rulesets/pf1e/actor.js';
import { resolveCasting } from '../src/rulesets/pf1e/casting.js';
import { applyPf1eLevelUp, revertPf1eLastLevelUp } from '../src/rulesets/pf1e/progression.js';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { resolveTokenActor } from '../src/token/actor.js';

const read = file => JSON.parse(readFileSync(new URL('../packs/pf1e/' + file,import.meta.url)));
const packs = read('manifest.json').packs;
registerPf1eSpells(packs.filter(p=>p.category==='spells').flatMap(p=>read(p.file).items));
const classes = read('classes.json').items;
const context = { classes, classDefinitions:classes };
const clericId = 'pf1e-preset-dwarf-cleric-3';
const wizardId = 'pf1e-preset-elf-wizard-5';
const from = (id=clericId) => ruleset.actor.templates.createFromPreset(id,{id:'caster'});
const source = actor => actor.system.spellcasting.sources[0];
const domain = actor => source(actor).pools.find(pool=>pool.id==='class-bonus');
const slots = pool => [1,2].map(level=>[pool.spellSlots[level].current,pool.spellSlots[level].max]);
const advance = (actor,classId='cleric') => {
  const next = applyPf1eLevelUp(actor,{classId,hpMode:'average'},context);
  assert.equal(next.ok,true,JSON.stringify(next.errors));
  return next.actor;
};
const back = actor => revertPf1eLastLevelUp(JSON.parse(JSON.stringify(actor))).actor;
const op = (actor,type,fields) => apply(actor,{type,castingSourceId:'cleric',...fields});

test('built-in actor presets and the shipped pack agree on class, spellbook and prepared slots',()=>{
  for (const id of [clericId,wizardId]) {
    const actor = from(id);
    const entry = read('actors.json').items.find(item=>item.id===id);
    const system = normalizePf1eSystem(entry.system);
    assert.deepEqual(system.spellcasting.sources,actor.system.spellcasting.sources);
    assert.deepEqual(system.classes,actor.system.classes);
    assert.equal(source(actor).legacy,undefined);
    assert.ok(source(actor).preparedSlots.length>0);
  }
  const actor = from();
  assert.equal(source(actor).spellbook.includes('pf1e-barkskin'),false);
  assert.deepEqual(domain(actor).spellIds,[]);
  assert.throws(()=>op(actor,'casting.prepare',{spellId:'pf1e-bless',poolId:'class-bonus'}),{code:'spell_pool_forbidden'});
  for(const spellId of ['pf1e-cure-moderate-wounds','pf1e-hold-person']){
    const cast = resolveCasting(actor.system.spellcasting,{spellId});
    assert.equal(cast.level,2);
    assert.equal(cast.blocked,false);
    const profile=pf1eSpellProfile(spellId,cast.source,{spellLevel:cast.level});
    assert.equal(profile.action.id,spellId);
    assert.equal(profile.action.cost.spellLevel,2);
  }
});
test('cleric 3 to 4 to 3 preserves expenditures and keeps the domain pool separate',()=>{
  const actor=from();
  assert.deepEqual(slots(source(actor)),[[3,3],[2,2]]);
  assert.deepEqual(slots(domain(actor)),[[1,1],[1,1]]);
  op(actor,'spellSlot.step',{level:2,amount:-1});
  op(actor,'casting.pool',{poolId:'class-bonus',spellIds:['pf1e-bless']});
  const preparedSlotId=op(actor,'casting.prepare',{poolId:'class-bonus',spellId:'pf1e-bless'}).value;
  op(actor,'casting.spend',{poolId:'class-bonus',level:1,spellId:'pf1e-bless',preparedSlotId,period:0});
  const next=advance(actor);
  assert.equal(source(next).casterLevel,4);
  assert.deepEqual(slots(source(next)),[[4,4],[2,3]]);
  assert.deepEqual(slots(domain(next)),[[0,1],[1,1]]);
  assert.ok(source(next).preparedSlots.find(slot=>slot.id===preparedSlotId).spent);
  const prev=back(next);
  assert.equal(source(prev).casterLevel,3);
  assert.deepEqual(slots(source(prev)),[[3,3],[1,2]]);
  assert.deepEqual(slots(domain(prev)),[[0,1],[1,1]]);
  op(prev,'rest.long',{});
  assert.deepEqual(slots(domain(prev)),[[1,1],[1,1]]);
});
test('a missing separate pool can be reconstructed without duplicating legacy combined slots',()=>{
  const actor=from();
  source(actor).pools=[];
  assert.deepEqual(slots(domain(advance(actor))),[[1,1],[1,1]]);
  for (const level of [1,2]) {
    actor.system.spellcasting.spellSlots[level].max++;
    actor.system.runtime.spellSlots[level].current--;
  }
  const next=advance(actor);
  assert.deepEqual(slots(domain(next)),[[0,0],[0,0]]);
  assert.deepEqual(slots(source(next)),[[3,5],[2,4]]);
  assert.deepEqual(slots(source(back(next))),[[2,4],[1,3]]);
});
test('rollback after taking an additional class preserves the original casting mode and consumed slots',()=>{
  for(const legacy of [false,true]){
    const actor=from(wizardId);
    if(legacy) {
      delete actor.system.spellcasting.sources;
      actor.system=normalizePf1eSystem(actor.system);
    }
    apply(actor,{type:'spellSlot.step',castingSourceId:'wizard',level:3,amount:-1});
    const next=advance(actor);
    assert.equal(next.system.spellcasting.sources.length,2);
    assert.throws(()=>resolveCasting(next.system.spellcasting,{spellId:'pf1e-haste'}),{code:'casting_source_required'});
    const reverted=back(next);
    assert.equal(source(reverted).spellSlots[3].current,1);
    assert.equal(Boolean(source(reverted).legacy),legacy);
    assert.equal(resolveCasting(reverted.system.spellcasting,{spellId:'pf1e-haste'}).blocked,!legacy);
  }
});
for (const linked of [true,false]) test('trusted healing, expenditure and undo on '+(linked?'actor':'independent token'),()=>{
  const actor=from();
  actor.system.runtime.health.current=1;
  const mapPackage={id:'test',version:'1.0.0',width:90,height:90,metersPerUnit:1,features:[]};
  const ctx={mapPackage,ruleset,source:{role:'gm'},rng:min=>min};
  const raw=createInitialState(mapPackage);
  raw.preferences.entitySystem={schemaVersion:4,actors:[actor],statusDefinitions:[...ruleset.statuses.definitions],
    tokens:[{id:'cleric',actorId:actor.id,actorLink:linked,x:10,y:10,placement:'map',diameterMeters:1,effects:[]}]};
  const world=createWorldV2FromRuntimeState(raw,{...ctx,worldId:'test-world'});
  const state=projectWorldV2ToRuntimeState(raw,world,ctx);
  const inspect=state=>resolveTokenActor(state.preferences.worldV2,'cleric',{ruleset}).actor;
  const payload={resolutionId:'test-1',sceneId:world.activeSceneId,casterTokenId:'cleric',
    spellId:'pf1e-cure-moderate-wounds',targetIds:['cleric']};
  const cast=applyWorldOperations(state,[{type:'scene.spell.cast',payload}],ctx).state;
  assert.equal(source(inspect(cast)).spellSlots[2].current,1);
  assert.equal(inspect(cast).system.runtime.health.current,6);
  if (!linked) assert.equal(source(cast.preferences.worldV2.actors[0]).spellSlots[2].current,2);
  const reverted=applyWorldOperations(cast,[{type:'scene.spell.undo',payload}],ctx).state;
  assert.equal(source(inspect(reverted)).spellSlots[2].current,2);
  assert.equal(inspect(reverted).system.runtime.health.current,1);
  assert.equal(source(inspect(reverted)).preparedSlots.some(slot=>slot.spent),false);
});
