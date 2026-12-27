import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once, on } from 'node:events';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';

const weapon={casterTokenId:'tok-hero',weaponRef:'item:sword',actionId:'pf1e-longsword'};
const targetTokenId='tok-dummy';

// Capture unsolicited messages from an actual player connection throughout
// the test. Ordinary request helpers only keep the response to each command.
async function connectPlayer(origin,schemas,claimCode,sockets) {
  const ws=new WebSocket(origin.replace('http:','ws:')+'/ws');
  sockets.push(ws);
  await once(ws,'open');
  const receipts=[];
  ws.addEventListener('message',event=>{
    const msg=JSON.parse(event.data);
    if (msg.type==='action.receipt') receipts.push(msg);
  });
  async function exchange(data,match) {
    const incoming=on(ws,'message',{signal:AbortSignal.timeout(12000)});
    ws.send(JSON.stringify(data));
    for await (const [event] of incoming) {
      const msg=JSON.parse(event.data);
      if (msg.type==='error') assert.fail(msg.message);
      if (match(msg)) return msg;
    }
  }
  const {operationSchema,statusSchema,accessSchema}=schemas;
  const welcome=await exchange({type:'hello',requestedRole:'player',name:'剑客',claimCode,
    capabilities:{occlusion:1},operationSchema,statusSchema,accessSchema},m=>m.type==='welcome');
  assert.equal(welcome.identity.status,'active');
  await exchange({type:'vision.source.set',tokenId:weapon.casterTokenId},m=>m.type==='vision.source.ack');
  return {
    receipts,userId:welcome.identity.user.id,
    snapshot:()=>exchange({type:'world.snapshot.request'},m=>m.type==='world.snapshot' && m.reason==='request'),
    submit(type,body) {
      const operationId=randomUUID();
      return exchange({type,operationId,...body},m=>m.operationId===operationId &&
        [type+'.ack',type+'.denied'].includes(m.type));
    },
  };
}

async function operate(sender,...operations) {
  for (let i=0; ; i++) {
    const baseRevision=(await sender.snapshot()).revision;
    const ack=await sender.submit('world.operation',{baseRevision,operations});
    if (ack.code==='revision_conflict' && i<2) continue;
    assert.equal(ack.type,'world.operation.ack',ack.message);
    return ack.results;
  }
}

test('GM decisions and undo send status only to the current attack’s initiating player, never another owner',async()=>{
  await withCardWorlds(async({a,activate,request})=>{
    const {gm,origin}=await activate(a);
    const sceneId=(await gm.world()).activeSceneId;
    const ops=cardCharacters(sceneId);
    const hero=ops[0].payload.actor;
    hero.system.actions=[structuredClone(pf1eRuleset.actions.presets.find(item=>item.id===weapon.actionId))];
    hero.system.inventory=[{id:'sword',category:'weapon',name:'长剑',quantity:1,equipped:true,
      isPrimary:true,actionId:weapon.actionId}];
    ops[1].payload.actor.system.health.max=ops[1].payload.actor.system.runtime.health.current=100;
    ops[4].payload.patch.visibility.mode='public';
    ops[5].payload.patch.combatResolutionMode='gm-review';
    await operate(gm,...ops);
    const schemas=await request('/api/health');
    const sockets=[];
    try {
      const join=async()=>connectPlayer(origin,schemas,await gm.claimCodeFor('hero'),sockets);
      const player=await join(),other=await join();
      assert.notEqual(player.userId,other.userId);
      for (const session of [player,other]) {
        const world=(await session.snapshot()).state.preferences.worldV2;
        const target=world.scenes.find(s=>s.id===sceneId).tokens.find(t=>t.id===targetTokenId);
        assert.equal(target.audienceVisibility,'precise');
        assert.equal(target.audienceRestricted,true);
        assert.equal(target.visibleHealth,undefined);
      }
      const cast=async sender=>{
        const ack=await sender.submit('action.cast',{sceneId,...weapon,targetIds:[targetTokenId]});
        assert.equal(ack.type,'action.cast.ack',ack.message);
        assert.equal(ack.status,'pending');
        assert.equal(typeof ack.rollSummary.check.hit,'boolean');
        return ack.resolutionId;
      };
      const decide=async(resolutionId,decision)=>{
        const ack=await gm.submit('action.resolve',{sceneId,resolutionId,decision});
        assert.equal(ack.type,'action.resolve.ack',ack.message);
      };
      const check=async(recipient,resolutionId,status)=>{
        // GM receives the ACK after the status broadcast. Snapshot replies on
        // both ordered streams form a barrier, including for negative asserts.
        const clients=[player,other];
        const snapshots=await Promise.all(clients.map(client=>client.snapshot()));
        for (const [index,session] of clients.entries()) {
          const expected=session===recipient?[{type:'action.receipt',resolutionId,status}]:[];
          assert.deepEqual(session.receipts.splice(0),expected);
          const log=snapshots[index].state.preferences.chatSystem?.messages || [];
          assert.equal(log.some(m=>m.data?.kind==='action-resolution'),false);
        }
      };

      const first=await cast(player),second=await cast(other);
      await decide(first,'apply');
      await check(player,first,'applied');
      const undone=await gm.submit('action.undo',{sceneId,resolutionId:first});
      assert.equal(undone.type,'action.undo.ack',undone.message);
      await check(player,first,'reverted');
      await decide(second,'dismiss');
      await check(other,second,'dismissed');

      const earlier=await cast(player),latest=await cast(player);
      await decide(earlier,'dismiss');
      await check(null);
      await decide(latest,'dismiss');
      await check(player,latest,'dismissed');

      const full=randomUUID();
      const [series]=await operate(player,{type:'scene.weapon',payload:{
        sceneId,...weapon,targetTokenId,action:'resolve',resolutionId:full,fullAttack:true,
      }});
      assert.equal(series.status,'pending');
      await decide(full,'apply');
      await check(player,full,'applied');
      await operate(gm,{type:'scene.weapon',payload:{sceneId,action:'undo',resolutionId:full}});
      await check(player,full,'reverted');

      const former=await cast(player);
      await gm.revoke(player.userId);
      await decide(former,'dismiss');
      await check(null);

      const hidden=await cast(other);
      await operate(gm,{type:'token.access.patch',payload:{
        sceneId,tokenId:targetTokenId,patch:{visibility:{mode:'gm',userIds:[]}},
      }});
      await decide(hidden,'dismiss');
      await check(null);
    } finally {
      for (const ws of sockets) ws.close();
    }
  });
});
