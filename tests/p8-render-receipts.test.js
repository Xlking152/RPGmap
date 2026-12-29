import test from 'node:test';
import assert from 'node:assert/strict';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { playerActionReceipt } from '../src/vision/audience.js';
import { cardCharacters,withCardWorlds } from './helpers/card-worlds.js';

test('P8 player cast receipts and chat omit approval paths and GM notes while the host can approve',async()=>{
  await withCardWorlds(async({a,activate})=>{
    const {gm}=await activate(a);
    const sceneId=(await gm.world()).activeSceneId;
    const ops=cardCharacters(sceneId);
    ops[0].payload.actor=ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'hero'});
    ops[4].payload.patch.visibility.mode='public';
    ops[5].payload.patch.combatResolutionMode='gm-review';
    await gm.apply(...ops);
    const player=await gm.invite('hero');
    await player.vision('tok-hero');
    const request={sceneId,casterTokenId:'tok-hero',actionId:'pf1e-burning-hands',targetPoint:{x:4,y:3}};
    const ack=await player.submit('action.cast',request);
    assert.equal(ack.type,'action.cast.ack',ack.message);
    assert.equal(ack.status,'pending');
    const report=async client=>(await client.snapshot()).state.preferences.chatSystem.messages
      .find(m=>m.data?.resolutionId===ack.resolutionId)?.data;
    const host=await report(gm);
    assert.deepEqual(host.targeting.path.origins,[{x:3,y:3}]);
    assert.ok(Array.isArray(host.gmNotes));
    assert.deepEqual(ack.resolution.targeting.targetIds,['tok-dummy']);
    assert.equal(ack.resolution.targeting.path,undefined);
    assert.equal(ack.resolution.gmNotes,undefined);
    const chat=await report(player);
    // The visible dummy has a private sheet. The player can see their own
    // cast ACK, but the detailed GM combat message stays private.
    assert.equal(chat,undefined);
    const forbidden=await player.submit('action.resolve',{sceneId,resolutionId:ack.resolutionId});
    assert.equal(forbidden.code,'action_resolve_gm_only');
    const end=await gm.submit('action.resolve',{sceneId,resolutionId:ack.resolutionId,decision:'apply'});
    assert.equal(end.type,'action.resolve.ack',end.message);
    assert.equal(end.resolution.status,'applied');
    assert.equal(end.resolution.targeting.path,undefined);
  });
});

test('P8 legacy receipts without targeting remain usable and the host keeps private adjudication notes',()=>{
  const old=Object.freeze({kind:'action-resolution',status:'applied',resolutionId:'old'});
  assert.equal(playerActionReceipt(old),old);
  const reviewed=Object.freeze({...old,gmNotes:['新破口待裁定']});
  assert.deepEqual(playerActionReceipt(reviewed),old);
  assert.deepEqual(reviewed.gmNotes,['新破口待裁定']);
  const path={origins:[{x:4,y:5}],review:['wounded'],hits:[['wounded']]};
  const current=Object.freeze({...reviewed,targeting:Object.freeze({mode:'circle',path})});
  assert.deepEqual(playerActionReceipt(current),{...old,targeting:{mode:'circle'}});
  assert.equal(current.targeting.path,path);
});
