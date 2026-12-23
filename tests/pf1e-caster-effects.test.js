import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { previewSpellCast } from '../src/actions/spell-cast.js';
import equipment from '../packs/pf1e/items-extra.json' with { type:'json' };

const mapPackage = {id:'fireball',version:'1.0.0',width:90,height:90,metersPerUnit:1,features:[]};
const ctx = {ruleset,mapPackage,source:{role:'gm'},rng:min=>min};
const focus = {id:'test-focus',name:'临时专注',scopes:['actor'],
  changes:[{target:'system.attributes.int',value:4,mode:'add',bonusType:'enhancement'}]};
const effect = {id:'focus-1',definitionId:focus.id,enabled:true,stacks:1};
function fixture({linked, temporary, headband}) {
  const raw = createInitialState(mapPackage);
  const mage = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'mage'});
  if (headband) mage.system.inventory=[{...equipment.items.find(i=>i.id==='gear-stat-int-4'),equipped:true}];
  if (temporary && linked) mage.effects=[effect];
  const foe = ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'foe'});
  const token = {placement:'map',diameterMeters:1,effects:[]};
  raw.preferences.entitySystem={schemaVersion:4,actors:[mage,foe],statusDefinitions:[...ruleset.statuses.definitions,focus],
    tokens:[{...token,id:'caster',x:5,y:5,actorId:mage.id,actorLink:linked,
      ...(!linked && temporary ? {actorDelta:{effects:[effect]}}:{})},
      {...token,id:'victim',x:15,y:15,actorId:foe.id,actorLink:false}]};
  const world=createWorldV2FromRuntimeState(raw,{...ctx,worldId:'new'});
  const state=projectWorldV2ToRuntimeState(raw,world,ctx);
  return {state,payload:{resolutionId:'fire',casterTokenId:'caster',sceneId:world.activeSceneId,
    spellId:'pf1e-fireball',targetPoint:{x:15,y:15}}};
}
const slots=state=>resolveTokenActor(state.preferences.worldV2,'caster',{ruleset}).actor.system.spellcasting.sources[0].spellSlots[3];
for (const linked of [true,false]) for (const [temporary,headband] of [[false,false],[true,false],[false,true],[true,true]]) {
  test('spell DC and charges with actorLink='+linked+', temporary='+temporary+', headband='+headband,()=>{
    const expected=temporary || headband ? 19 : 17;
    const {state,payload}=fixture({linked,temporary,headband});
    const preview=previewSpellCast(state,payload,ctx);
    assert.deepEqual(preview.errors,[]);
    assert.equal(preview.dc,expected);
    assert.equal(preview.action.check.dc,expected);
    assert.equal(slots(state).max,2);
    assert.equal(slots(state).current,2);
    const result=applyWorldOperations(state,[{type:'scene.spell.cast',payload}],ctx).state;
    const report=result.preferences.chatSystem.messages.at(-1).data;
    assert.equal(report.targets[0].check.dc,expected);
    assert.equal(slots(result).current,1);
    assert.equal(slots(result).max,2);
    if(!linked) assert.equal(result.preferences.worldV2.actors[0].system.spellcasting.sources[0].spellSlots[3].current,2);
  });
}
