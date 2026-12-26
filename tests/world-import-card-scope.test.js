import test from 'node:test';
import assert from 'node:assert/strict';
import { withCardWorlds } from './helpers/card-worlds.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';

test('world import resolves built-in card dependencies against the incoming version without changing the running room', async ()=>{
  await withCardWorlds(async ({a,activate,request})=>{
    const pf = await activate(a);
    const before = await pf.gm.snapshot();
    const world = before.state.preferences.worldV2;
    const definition = {
      kind:'rule-card-extension',version:1,packId:'example.school',revision:'1',
      ruleset:pf1eRuleset.id,rulesetVersion:pf1eRuleset.version,title:'试炼',
      dependencies:[{packId:'builtin.pf1e.skills',revision:'1'}],
      skills:[{id:'exercise',name:'基础练习',description:'选择一种已学技能。'}],
    };
    const pack = pf1eRuleset.actor.cardLibrary.parse(definition);
    await pf.gm.apply({type:'world.ruleCard.install',payload:{worldId:a,pack}});
    const state = (await pf.gm.snapshot()).state;
    const {id,version} = infiniteHorrorRuleset;
    const other = await request('/api/manage/worlds',{name:'对照',ruleset:{id,version},mapPackage:world.scenes[0].mapPackage});
    const running = await activate(other.id);
    const incoming = await request('/api/manage/worlds/import',{state});
    assert.notEqual(incoming.id,a);
    assert.equal((await running.gm.world()).id,other.id);
    const invalid = structuredClone(state);
    invalid.preferences.worldV2.ruleCardPacks[0].compatibility.extensions[0].revision = 'missing';
    await assert.rejects(request('/api/manage/worlds/import',{state:invalid}),/builtin.pf1e.skills|document_field_conflict/);
    const restored = await activate(incoming.id);
    assert.deepEqual((await restored.gm.world()).ruleCardPacks,[pack]);
  },{resources:process.env.RPGMAP_CARD_RESOURCES});
});
