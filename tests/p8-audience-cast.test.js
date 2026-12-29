import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { createDefaultActor } from '../src/actor/model.js';
import { applyDocumentChanges, documentChangeSet } from '../src/documents/changes.js';
import { createCombatEffects } from '../src/effects/combat-effects.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';

const report = (snapshot, id) => snapshot.state.preferences.chatSystem.messages.find(m => m.data?.resolutionId===id)?.data;
const scene = snapshot => snapshot.state.preferences.worldV2.scenes.find(s => s.id===snapshot.state.preferences.worldV2.activeSceneId);

// Observe pushed documents as well as the final snapshot. Credentials stay
// outside assertions and out of the frame list.
async function client(ctx, token, claim) {
  const ws=new WebSocket(ctx.origin.replace('http:', 'ws:')+'/ws');
  ctx.sockets.add(ws);
  await once(ws,'open');
  const frames=[];
  async function send(message,accept) {
    const replies=on(ws,'message',{signal:AbortSignal.timeout(10000)});
    ws.send(JSON.stringify(message));
    for await(const [event] of replies) {
      const frame=JSON.parse(event.data);
      if(frame.type==='error')assert.fail(frame.code);
      if(accept(frame))return frame;
    }
  }
  const {operationSchema,statusSchema,accessSchema}=ctx.health;
  const welcome=await send({type:'hello',name:'地图联测',capabilities:{occlusion:1},operationSchema,statusSchema,accessSchema,
    ...(claim?{requestedRole:'player',claimCode:claim,visionSourceTokenId:token}:{requestedRole:'gm',gmSecret:ctx.gmSecret})},
    m=>m.type==='welcome');
  if(claim)assert.equal(welcome.identity.status,'active');
  ws.addEventListener('message',event=>{
    const frame=JSON.parse(event.data);
    if(/^(action\.|world\.|document\.)/.test(frame.type))frames.push(frame);
  });
  return {frames,
    snapshot:()=>send({type:'world.snapshot.request'},m=>m.type==='world.snapshot'&&m.reason==='request'),
    submit:(type,params,operationId=randomUUID())=>send({type,operationId,...params},
      m=>m.operationId===operationId&&[type+'.ack',type+'.denied'].includes(m.type)),
    commit(revision){
      const batch=frames.find(f=>f.revision===revision&&f.type.endsWith('.committed'));
      assert.ok(batch?.changes?.length,'expected a pushed document batch');
      return batch;
    },
  };
}

function isolated(run) {
  return withCardWorlds(async({a,activate,request})=>{
    const {gm,origin,gmSecret}=await activate(a),sceneId=(await gm.world()).activeSceneId;
    const ctx={sockets:new Set(),health:await request('/api/health'),origin,gmSecret};
    try {
      await run({gm,sceneId,host:()=>client(ctx),
        player:async (id,source=true)=>client(ctx,source?'tok-'+id:'',await gm.claimCodeFor(id))});
    } finally {
      for(const ws of ctx.sockets)ws.close();
    }
  });
}

test('A13 old single-floor area actions do not signal an unseen occupant through cast ACKs, chat, retries or target counts',()=>isolated(
  async({gm,sceneId,player})=>{
    const ops=cardCharacters(sceneId);
    ops[4].payload.patch.visibility.mode='public';
    ops[5].payload.patch.combatResolutionMode='gm-review';
    await gm.apply(...ops);
    const caster=await player('hero');
    const aim={sceneId,casterTokenId:'tok-hero',targetPoint:{x:4,y:3},action:{
      id:'old-cone',name:'旧版锥形术',category:'spell',rangeMeters:10,targeting:{mode:'cone',sizeMeters:5},
      check:{kind:'none'},effects:{damage:[{formula:'3',damageType:'fire'}]}}};
    async function cast(){
      const ack=await caster.submit('action.cast',aim);
      assert.equal(ack.type,'action.cast.ack',ack.message);
      assert.equal(ack.status,'pending');
      const id=ack.resolutionId;
      assert.deepEqual(ack.resolution.targeting.targetIds,['tok-dummy']);
      assert.deepEqual(ack.resolution.targets.map(t=>t.tokenId),['tok-dummy']);
      assert.equal(ack.resolution.targeting.path,undefined);
      assert.deepEqual(report(await gm.snapshot(),id).targeting.targetIds,['tok-dummy']);
      assert.equal(report(await caster.snapshot(),id),undefined,'private opponent sheet');
      const resolve=await gm.submit('action.resolve',{sceneId,resolutionId:id,decision:'apply'});
      assert.equal(resolve.status,'applied',resolve.message);
      assert.equal(resolve.resolution.targets[0].appliedDamage,3);
      const retry=await caster.submit('action.cast',aim,ack.operationId);
      assert.equal(retry.duplicate,true);
      assert.equal(retry.resolution,undefined);
      assert.equal(report(await caster.snapshot(),id),undefined);
      return Object.keys(ack.resolution).sort();
    }
    async function miss() {
      // With no visible opponents the caster receives a public combat record.
      const ack=await caster.submit('action.cast',{...aim,targetPoint:{x:3,y:5}});
      assert.equal(ack.status,'pending');
      assert.deepEqual(ack.resolution.targets,[]);
      const id=ack.resolutionId;
      const check=async status=>{
        const entry=report(await caster.snapshot(),id);
        assert.equal(entry.status,status);
        assert.deepEqual(entry.targeting.targetIds,[]);
        assert.deepEqual(entry.targets,[]);
        assert.equal(entry.targeting.path,undefined);
      };
      await check('pending');
      const applied=await gm.submit('action.resolve',{sceneId,resolutionId:id,decision:'apply'});
      assert.equal(applied.status,'applied',applied.message);
      await check('applied');
    }
    await miss();
    const empty=await cast();
    const secret=structuredClone(ops[3]);
    Object.assign(secret.payload.token,{id:'tok-secret',name:'暗门守卫',x:5});
    const behind=structuredClone(secret);
    Object.assign(behind.payload.token,{id:'tok-secret-behind',x:3,y:5});
    const hidden=tokenId=>({type:'token.access.patch',payload:{sceneId,tokenId,patch:{visibility:{mode:'gm',userIds:[]}}}});
    await gm.apply(secret,behind,hidden('tok-secret'),hidden('tok-secret-behind'));
    await miss();
    assert.deepEqual(await cast(),empty);
    for(const mode of ['single','multi','cone']){
      const spoof=await caster.submit('action.cast',{...aim,action:{...aim.action,targeting:{mode}},targetIds:['tok-secret']});
      assert.equal(spoof.code,'invalid_action_target');
    }
    // Same scene and geometry, different authority. The GM can hit both.
    const admin=await gm.submit('action.cast',aim);
    assert.deepEqual(admin.resolution.targeting.targetIds,['tok-dummy','tok-secret']);
    await caster.snapshot();
    for(const frame of caster.frames)assert.doesNotMatch(JSON.stringify(frame),/tok-secret|暗门守卫/);
  }));

// Use the real document applier, change set and effect controller. Only the
// canvas, clock, room detail mount and viewport bounds are local test doubles.
function effects(initial,role='player',view={inside:true,details:true}) {
  let state=initial.state, mounts=0;
  const listeners=new Map(),frames=new Set(),positions=[];
  const ctx=new Proxy({createRadialGradient:()=>({addColorStop(){}})},{get:(obj,key)=>obj[key]??(()=>{})});
  const doc=Object.assign(new EventTarget(),{
    documentElement:{dataset:{}},defaultView:{performance:{now:()=>0},
      requestAnimationFrame:fn=>{frames.add(fn);return fn;},cancelAnimationFrame:fn=>frames.delete(fn)},
    createElement(tag){
      assert.ok(['label','canvas'].includes(tag),'impact must not request an image');
      return {style:{},setAttribute(){},querySelector:()=>({}),getContext:()=>ctx,remove(){}};
    },
  });
  const api={getState:()=>state,mapPackage:{height:100},floors:{getActiveFloorId:()=>'L4-1'},
    multiplayer:{getConnectionState:()=>({role,connected:true})},
    on(type,fn){listeners.set(type,fn);return ()=>listeners.delete(type);},
    renderer:{hasTokenDetails:()=>view.details},
    map:{
      getBounds:()=>({contains:()=>view.inside}),getSize:()=>({x:100,y:100}),
      containerPointToLayerPoint:()=>({x:0,y:0}),
      latLngToContainerPoint(p){positions.push([p.lng,100-p.lat]);return {x:p.lng,y:p.lat};},
      getPane:()=>({style:{},append(canvas){mounts++;canvas.parentNode=this;}}),
    }};
  const controller=createCombatEffects({api,doc});
  const emit=(key,detail={})=>listeners.get(key)?.({detail});
  const notify=batch=>emit('state:patch',{source:'document.batch',changeSet:documentChangeSet(batch.changes)});
  return {view,positions,frames,notify,emit,
    apply(batch){state=applyDocumentChanges(state,batch.changes,{updatedAt:batch.updatedAt});notify(batch);},
    draw(now){const next=[...frames];frames.clear();for(const fn of next)fn(now);},
    mounts:()=>mounts,destroy:()=>controller.destroy()};
}

async function fireSetup(gm,sceneId){
  const id='pf1e-spell-wall-of-fire';
  const cards=new CompendiumStore({userDir:join(tmpdir(),randomUUID()),includeLocal:false});
  const [spell]=await cards.builtinEntries('pf1e','spells',true,new Set([id]));
  const ops=cardCharacters(sceneId);
  const hero=ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'hero'});
  delete hero.system.spellcasting.sources;
  delete hero.system.spellcasting.primarySourceId;
  hero.system.classes=[];
  hero.system.spellcasting.casterLevel=10;
  hero.system.actions=[spell.item];
  hero.system.spellcasting.spellSlots[4]={current:2,max:2};
  hero.system.runtime.spellSlots[4]={current:2,maxOverride:null};
  ops[0].payload.actor=hero;
  ops[1].payload.actor=createDefaultActor({id:'dummy',name:'门内住客',type:'pc',ruleset});
  // Same-party sheets are legitimately shared. Put the resident in a separate party.
  ops[1].payload.actor.partyId='party-interior';
  Object.assign(ops[2].payload.token,{x:18,y:20});
  Object.assign(ops[3].payload.token,{x:34,y:20,actorLink:true,name:'门内住客'});
  ops[4].payload.patch.visibility.mode='users';
  const watcher=createDefaultActor({id:'observer',name:'街边路人',type:'pc',ruleset});
  await gm.apply(ops[0],ops[1],ops[2],ops[5],{type:'actor.upsert',payload:{actor:watcher}},
    {type:'token.create',payload:{sceneId,token:{...ops[2].payload.token,id:'tok-observer',actorId:'observer',name:watcher.name,x:16}}});
  return {enter:()=>gm.apply(ops[3],ops[4]),aim:{sceneId,casterTokenId:'tok-hero',spellId:id,castingSourceId:'wizard',
    targetPoint:{x:34,y:22},headingDeg:90,ground:{lengthMeters:6,hotSide:'left'}}};
}

test('A13/A28 one live fire wall, hidden resident vs empty room, per-user documents, cast retries and no late replay',()=>isolated(
  async({gm,sceneId,host,player})=>{
    const {aim,enter}=await fireSetup(gm,sceneId);
    const caster=await player('hero'),observer=await player('observer'),admin=await host();
    async function cast(){
      const preview=await caster.submit('action.ground.preview',{payload:aim});
      assert.equal(preview.type,'action.ground.preview.ack',preview.message);
      assert.deepEqual(preview.errors,[]);
      assert.deepEqual(preview.targetIds,[]);
      assert.deepEqual(preview.ground.groups,{});
      const id=randomUUID(),payload={...aim,groundGuard:preview.ground.guard,resolutionId:id};
      const body={baseRevision:(await caster.snapshot()).revision,operations:[{type:'scene.spell.cast',payload}]};
      const ack=await caster.submit('world.operation',body);
      assert.equal(ack.type,'world.operation.ack',ack.message);
      const result={action:'scene.spell.cast',sceneId,resolutionId:id,status:'applied',
        casterTokenId:aim.casterTokenId,spellId:aim.spellId};
      assert.deepEqual(ack.results,[result]);
      const retry=await caster.submit('world.operation',body,ack.operationId);
      assert.equal(retry.duplicate,true);
      assert.deepEqual(retry.results,[result]);
      const [a,c,g]=await Promise.all([caster.snapshot(),observer.snapshot(),admin.snapshot()]);
      assert.equal(g.revision,ack.revision);
      assert.equal(report(c,id),undefined);
      assert.deepEqual(report(a,id).targets,[]);
      assert.equal(report(a,id).resourceConsumed.amount,1);
      // Only the sender's direct ACK carries results. Everyone else gets projected changes.
      assert.equal(caster.commit(ack.revision).results,undefined);
      assert.equal(observer.commit(ack.revision).results?.length||0,0);
      for(const view of [a,c]){
        const area=scene(view).fields;
        assert.equal(area.length,1);
        assert.equal(area[0].kind,'fireWall');
        assert.equal(area[0].spell,undefined);
      }
      const {resolutionId,...receipt}=report(a,id);
      return {id,revision:ack.revision,receipt,preview:preview.ground,gm:report(g,id)};
    }
    const empty=await cast();
    assert.deepEqual(empty.gm.targets,[]);
    await gm.apply({type:'scene.spell.undo',payload:{sceneId,resolutionId:empty.id,refundResources:true}});
    await enter();
    const inside=await player('dummy');
    const peers=[caster,observer,admin,inside];
    const before=await Promise.all(peers.map(p=>p.snapshot()));
    const occupied=await cast();
    const resident=await inside.snapshot();
    const own=report(resident,occupied.id);
    assert.deepEqual(occupied.preview,empty.preview);
    assert.deepEqual(occupied.receipt,empty.receipt);
    assert.equal(occupied.gm.targets.length,1);
    const hit=occupied.gm.targets[0];
    assert.equal(hit.tokenId,'tok-dummy');
    assert.ok(hit.appliedDamage>=2&&hit.appliedDamage<=8);
    assert.equal(own.targets.length,1);
    assert.equal(own.targets[0].afterHealth,hit.afterHealth);
    assert.equal(own.targets[0].appliedDamage,hit.appliedDamage);
    assert.equal(own.caster,undefined);
    assert.equal(own.resolvedAt,occupied.gm.resolvedAt);
    assert.equal(own.ground.groups,undefined);
    assert.equal(own.resourceConsumed,undefined);
    for(const remote of [caster,observer]){
      for(const frame of remote.frames){
        assert.equal(/tok-dummy|门内住客|groundIntent|groundAvoidIds|undoSnapshot|gmNotes|afterHealth|appliedDamage/.test(JSON.stringify(frame)),false,frame.type);
      }
    }

    const batches=peers.map(p=>p.commit(occupied.revision));
    const screens=[effects(before[0]),effects(before[1]),effects(before[2],'gm',{inside:false,details:true}),
      effects(before[3]),effects(before[3],'player',{inside:true,details:false}),effects(resident)];
    try{
      for(let i=0;i<4;i++)screens[i].apply(batches[i]);
      const [street,other,offscreen,visible,unmounted,reconnected]=screens;
      const batch=batches[3];
      unmounted.apply(batch);
      assert.equal(visible.frames.size,1);
      visible.draw(100);
      assert.deepEqual(visible.positions,[[34,20]],'no path back to an unseen caster');
      visible.draw(1000);
      for(const screen of [street,other,offscreen,unmounted,reconnected]){
        assert.equal(screen.mounts(),0);
        screen.view.inside=screen.view.details=true;
      }
      for(const [i,screen] of screens.entries()){
        screen.notify(batches[Math.min(i,3)]);
        assert.equal(screen.frames.size,0,'re-entry must not play a missed hit');
        screen.emit('state:import');
        screen.notify(batches[Math.min(i,3)]);
        assert.equal(screen.frames.size,0,'reload must baseline all committed IDs');
      }
    } finally {for(const screen of screens)screen.destroy();}
  }));

test('A28 revealing a hidden owner does not replay an earlier fire hit appended as a new chat record',()=>isolated(
  async({gm,sceneId,player})=>{
    const {aim,enter}=await fireSetup(gm,sceneId);
    const grant=mode=>gm.apply({type:'token.access.patch',payload:{sceneId,tokenId:'tok-dummy',patch:{visibility:{mode,userIds:[]}}}});
    await enter();
    await grant('gm');
    const caster=await player('hero'),inside=await player('dummy');
    const before=await inside.snapshot();
    const preview=await caster.submit('action.ground.preview',{payload:aim});
    const id=randomUUID(),payload={...aim,groundGuard:preview.ground.guard,resolutionId:id};
    const ack=await caster.submit('world.operation',{baseRevision:(await caster.snapshot()).revision,
      operations:[{type:'scene.spell.cast',payload}]});
    assert.equal(ack.type,'world.operation.ack',ack.message);
    const hidden=await inside.snapshot();
    assert.equal(report(hidden,id),undefined);
    const miss=inside.commit(ack.revision);
    assert.equal(documentChangeSet(miss.changes).chat.appendedIds.length,0);
    await grant('users');
    const shown=await inside.snapshot(),hit=report(shown,id);
    assert.equal(hit.targets[0].tokenId,'tok-dummy');
    assert.ok(hit.targets[0].appliedDamage>0);
    const reveal=inside.commit(shown.revision);
    assert.equal(documentChangeSet(reveal.changes).chat.appendedIds.length,1);
    // Simulate a fast reveal on the server clock regardless of machine load.
    // The wire records and document payloads are otherwise unchanged.
    const fast={...reveal,updatedAt:new Date(Date.parse(hit.resolvedAt)+200).toISOString()};
    const waiting=effects(before),rejoined=effects(hidden);
    try {
      waiting.apply(miss);
      for(const screen of [waiting,rejoined]){
        screen.apply(fast);
        assert.equal(screen.frames.size,0);
        assert.equal(screen.mounts(),0);
      }
    } finally { waiting.destroy();rejoined.destroy(); }
  }));

test('A13 legacy sheets without an active source cannot name a GM-only, dark or vague target through either single-cast entry',()=>isolated(
  async({gm,sceneId,player})=>{
    const action={id:'legacy-direct',name:'单体命中',category:'attack',targeting:{mode:'single'},
      check:{kind:'none'},effects:{damage:[{formula:'3',damageType:'fire'}]}};
    await gm.apply(...cardCharacters(sceneId),{type:'world.action.upsert',payload:{action}});
    const caster=await player('hero',false);
    const aim={sceneId,casterTokenId:'tok-hero',targetIds:['tok-dummy']};
    const patch=(tokenId,patch)=>({type:'token.access.patch',payload:{sceneId,tokenId,patch}});
    async function reject(label){
      const before=await gm.snapshot();
      for(const request of [{action},{actionId:action.id}]){
        const ack=await caster.submit('action.cast',{...aim,...request});
        assert.equal(ack.code,'invalid_action_target',label+' '+ack.type);
      }
      const after=await gm.snapshot();
      assert.equal(after.revision,before.revision);
      assert.deepEqual(scene(after).tokens,scene(before).tokens);
      assert.deepEqual(after.state.preferences.worldV2.actors,before.state.preferences.worldV2.actors);
      assert.equal((await caster.snapshot()).state.preferences.audienceVision.source,null);
    }
    const visible=patch('tok-dummy',{visibility:{mode:'public',userIds:[]}});
    await reject('GM-only');
    await gm.apply(visible,patch('tok-hero',{vision:{enabled:false}}));
    await reject('disabled source');
    await gm.apply(patch('tok-hero',{vision:{enabled:true,preciseRangeOverrideMeters:0,vagueRangeOverrideMeters:8}}));
    await reject('vague only');
    // At one metre the map permits close detection even in darkness.
    // Nine metres is within the ordinary 18 m sight range but unlit.
    await gm.apply(patch('tok-hero',{vision:{enabled:true,preciseRangeOverrideMeters:18,vagueRangeOverrideMeters:18}}),
      {type:'token.move',payload:{sceneId,tokenId:'tok-dummy',x:12,y:3}},
      {type:'scene.settings.patch',payload:{sceneId,patch:{ambientMode:'dark',lineOfSightEnabled:true}}});
    await reject('unlit within ordinary range');
    await gm.apply({type:'scene.settings.patch',payload:{sceneId,patch:{ambientMode:'bright'}}});
    const ack=await caster.submit('action.cast',{...aim,actionId:action.id});
    assert.equal(ack.type,'action.cast.ack',ack.message);
    assert.deepEqual(ack.resolution.targets,[{tokenId:'tok-dummy',totalDamage:3}]);
    const after=await caster.snapshot();
    assert.equal(after.state.preferences.audienceVision.source,null);
    assert.equal(scene(after).tokens.some(t=>t.id==='tok-dummy'),false);
  }));
