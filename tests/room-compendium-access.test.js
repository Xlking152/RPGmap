import test from 'node:test';
import assert from 'node:assert/strict';
import { withCardWorlds, cardCharacters } from './helpers/card-worlds.js';
import { exportCompendiumPackJson } from '../src/content/exchange-format.js';

const content = rulesetId => JSON.stringify(exportCompendiumPackJson({
  rulesetId, category:'items', packId:'room-check', name:'本地装备测试',
  items:[{id:'blade',name:'月刃'}],
}));

test('managed compendiums require a live GM even for a player on the same computer', async () => {
  await withCardWorlds(async ({a,b,activate,request})=>{
    const {gm,origin} = await activate(a);
    await gm.apply(...cardCharacters((await gm.world()).activeSceneId));
    const player = await gm.invite('hero');
    const call = async (who,method,rule='pf1e') => {
      const path = method === 'POST' ? 'import?rulesetId='+rule : rule+'/room-check';
      const res = await fetch(origin+'/api/compendiums/'+path,{
        method,headers:{Origin:origin,...(who && {Authorization:'Bearer '+who.token})},
        ...(method==='POST' && {body:content(rule)}),
      });
      await res.arrayBuffer();
      return res.status;
    };
    for (const who of [null,player,{token:'expired'}]) assert.equal(await call(who,'POST'),403);
    assert.equal(await call(gm,'POST'),201);
    assert.equal(await call(player,'DELETE'),403);
    assert.equal(await call(gm,'DELETE'),200);
    assert.ok(await call(gm,'POST','infinite-horror') >= 400);
    await request('/api/manage/worlds/activate',{worldId:b});
    assert.equal(await call(gm,'POST'),403);
  },{resources:process.env.RPGMAP_CARD_RESOURCES});
});
