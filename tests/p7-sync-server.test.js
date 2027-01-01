import {bindMovementId} from '../src/movement/operation-id.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { ManagedWorldStore } from '../deployment/local-server/managed-worlds.mjs';
import { completedSample } from '../scripts/map-blueprints-sample.mjs';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { walkingTest } from '../src/map-editor/inspection.js';
import { rectangle } from '../src/map-editor/project.js';
import { worldOperationsToDocumentWrites } from '../src/documents/protocol.js';
import { WORLD_OPERATION_SCHEMA_VERSION } from '../src/world/operation-intents.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { deriveSceneState } from '../src/engine/state.js';
import { polygonBounds } from '../src/engine/geometry.js';
import { createCombat } from '../src/combat/model.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';

const floorId='L4-1', sceneId='courtyard-at-night';
const world=snap=>snap.state.preferences.worldV2;
const active=snap=>world(snap).scenes.find(s=>s.id===world(snap).activeSceneId);
const tok=(snap,id='tok-hero')=>active(snap).tokens.find(t=>t.id===id);
const projections=s=>deriveSceneState(active(s).sceneEvents);
const health=s=>resolveTokenActor(world(s),'tok-dummy',{ruleset:pf1eRuleset}).actor.system.runtime.health.current;
const combat=s=>s.state.preferences.combatSystem.combat;
const secrets=/mapDesign|openingEnvironment|主持人的战前底稿|"anchors"|backupId/;
const designRoute='/api/manage/worlds/design';

// Capture the unsolicited map handoff on the same authenticated player socket
// that will submit a delayed move. Claim codes are used only on first login.
async function observer(host,login){
  const ws=new WebSocket(host.origin.replace('http:','ws:')+'/ws'),frames=[];
  await once(ws,'open');
  ws.addEventListener('message',event=>frames.push(JSON.parse(event.data)));
  async function exchange(frame,matches){
    const stream=on(ws,'message',{signal:AbortSignal.timeout(12_000)});
    ws.send(JSON.stringify(frame));
    for await (const [event] of stream){
      const message=JSON.parse(event.data);
      if(message.type==='error')assert.fail(message.message);
      if(matches(message))return message;
    }
  }
  const {operationSchema,statusSchema,accessSchema}=await (await fetch(host.origin+'/api/health')).json();
  const hello=await exchange({type:'hello',name:'队员',requestedRole:'player',capabilities:{occlusion:1},
    visionSourceTokenId:'tok-hero',operationSchema,statusSchema,accessSchema,...login},m=>m.type==='welcome');
  assert.equal(hello.identity.status,'active');
  const {userId,authToken}=frames.find(m=>m.type==='identity.bound')||login;
  assert.ok(userId&&authToken&&hello.contentToken);
  return {frames,login:{userId,authToken},token:hello.contentToken,
    snapshot:()=>exchange({type:'world.snapshot.request'},m=>m.type==='world.snapshot'&&m.reason==='request'),
    async waitForFog(store,worldId,revision){
      // A move acknowledges the accepted path before the exploration worker
      // commits its samples. More than one fog commit can belong to one path.
      // Check the replayed job queue on each event, including buffered ones.
      const signal=AbortSignal.timeout(12_000);
      for(;;){
        const later=f=>f.type==='document.batch.committed'&&f.operationId?.startsWith('fog-')&&f.revision>revision;
        if(!frames.some(later)){
          for await(const [event] of on(ws,'message',{signal})){
            if(later(JSON.parse(event.data)))break;
          }
        }
        const saved=await store.readSnapshot(worldId);
        assert.ok(saved.revision>revision);
        if(!Object.values(saved.exploration.jobs).some(j=>j.sceneId===sceneId))return;
        revision=saved.revision;
      }
    },
    move(snap,point){
      const {id,x,y,elevationMeters}=tok(snap),operationId=bindMovementId(snap.revision,randomUUID());
      const context={operationId,sceneId,worldId:world(snap).id};
      const writes=worldOperationsToDocumentWrites([{type:'token.movePath',payload:{sceneId,tokenId:id,tokenIds:[id],
        method:'drag',movementMode:'walk',expectedOrigins:{[id]:{x,y,elevationMeters}},waypoints:[point]}}],context);
      return exchange({type:'document.batch',operationSchema:WORLD_OPERATION_SCHEMA_VERSION,operationId,
        baseRevision:snap.revision,writes},m=>m.operationId===operationId&&['document.batch.ack','document.batch.denied'].includes(m.type));
    },
    async close(){
      if(ws.readyState!==WebSocket.OPEN)return;
      const closed=once(ws,'close');
      ws.close();
      await closed;
    }};
}

async function design(host,body,{token=host.gm.token,status=200}={}){
  const res=await fetch(host.origin+designRoute,{method:'POST',headers:{
    Origin:host.origin,'content-type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});
  const reply=await res.json();
  assert.equal(res.status,status,reply.message||reply.error);
  return reply;
}

async function environment(gm,request,key,resolutionId,environment){
  const plan=await request('/api/manage/worlds/environment-preview',{...key,environment,resolutionId});
  assert.deepEqual(plan.conflicts,[]);
  assert.ok(plan.event);
  await gm.apply({type:'scene.area.resolve',payload:{sceneId:key.sceneId,guard:plan.guard,resolutionId,environment}});
}

const patch=(id,a,b,mode='breach',level=floorId)=>({version:4,mode,shape:'polygon',origin:{x:a[0],y:a[1]},
  points:rectangle(a,b),scope:'one',featureId:id,floorId:level});

// Keep the two installed maps on disk, discard every process and socket on
// restart. The host receives no project or geometry after the initial install.
async function setup(request,activate){
  const original=await completedSample({replace:false});
  const stairs=original.objects.filter(o=>o.kind==='stair').sort((a,b)=>a.start[0]-b.start[0]);
  assert.equal(stairs.length,20);
  const id=stairs[6].id,part=suffix=>id.replace(/stairs$/,suffix);
  const revised=structuredClone(original);
  revised.version='1.1.0';
  for(const flight of revised.objects.filter(o=>o.kind==='stair')){
    flight.start[0]-=2;
    flight.end[0]-=2;
  }
  const base=await request('/api/manage/maps',await buildProjectArchive(original));
  await request('/api/manage/maps',await buildProjectArchive(revised));
  const {id:worldId}=await request('/api/manage/worlds',{name:'蓝图战役',
    ruleset:{id:pf1eRuleset.id,version:pf1eRuleset.version},mapPackage:{id:base.id,version:base.version}});
  const host=await activate(worldId),{gm}=host;
  const seed={worldId,sceneId:(await gm.world()).activeSceneId};
  await environment(gm,request,seed,'env-south-wall',patch(part('hall-south'),[82.5,12.4],[84,13.2]));
  await gm.apply({type:'scene.featureState.patch',payload:{sceneId:seed.sceneId,featureId:part('gate'),patch:{open:true}}});
  const preset={kind:'save',id:'preset-p7-start',name:'主持人的战前底稿'};
  const plan=await request('/api/manage/worlds/environment-preview',{...seed,preset});
  await gm.apply({type:'scene.environment.preset',payload:{sceneId:seed.sceneId,...preset,guard:plan.guard}});
  await gm.apply({type:'scene.environment.preset',payload:{sceneId:seed.sceneId,kind:'create',name:'青石街',
    presetId:preset.id,revision:1,newSceneId:sceneId}});
  await gm.apply({type:'scene.activate',payload:{sceneId}});
  const characters=cardCharacters(sceneId);
  characters[1].payload.actor.system.health.max=30;
  characters[1].payload.actor.system.runtime.health.current=17;
  Object.assign(characters[2].payload.token,{x:80.5,y:18.5,floorId});
  Object.assign(characters[3].payload.token,{x:86.5,y:18.5,floorId});
  await gm.apply(...characters);
  const key={worldId,sceneId};
  await environment(gm,request,key,'env-broken-stairs',patch(id,[81,6],[84,11],'remove'));
  await environment(gm,request,key,'env-opening',patch(part('loft'),[76.6,7.6],[78.1,9.2],'breach','upper'));
  return {host,key,part,id,seedId:seed.sceneId,base};
}

const safePlayer=(snap,expected)=>{
  assert.equal(active(snap).id,sceneId);
  assert.equal(active(snap).mapPackage.version,expected.version);
  assert.equal(active(snap).mapPackage.id,expected.id);
  assert.equal(tok(snap,'tok-dummy'),undefined);
  assert.doesNotMatch(JSON.stringify(snap),secrets);
};

async function verifyMap(request,ref,snapshot,id,x){
  const map=await request('/api/packages/maps/'+ref.id+'/'+ref.version);
  assert.equal(map.fingerprint,ref.fingerprint);
  assert.equal(map.manifest.composition,undefined);
  const flight=map.portals.find(s=>s.stairFeatureId===id);
  assert.equal(flight.x,x);
  assert.equal(flight.targetX,x);
  const hole=projections(snapshot).structuralCuts.find(c=>c.featureIds.includes(id));
  const {minX,maxX}=polygonBounds(hole.polygon);
  assert.equal((minX+maxX)/2,x);
  const walk=walkingTest(map),scene=active(snapshot);
  const flights=map.portals.filter(s=>s.stair);
  assert.equal(flights.length,20);
  for(const s of flights){
    const start={id:'probe',actorId:'probe',placement:'map',diameterMeters:1,
      x:s.x,y:s.y,floorId:s.floorId,elevationMeters:0};
    const tip={...start,x:s.targetX,y:s.targetY,floorId:s.targetFloorId,elevationMeters:3};
    const broken=s.stairFeatureId===id;
    assert.equal(walk(scene,start,[tip.x,tip.y]).destination?.floorId,broken?start.floorId:tip.floorId);
    assert.equal(walk(scene,tip,[start.x,start.y]).destination?.floorId,broken?tip.floorId:start.floorId);
  }
}

test('P7 A29–31: GM-only sync, 20 buildings, player handoff, stale move rejection, durable undo after a later hit',
  {timeout:90_000},()=>withCardWorlds(async({request,activate,store})=>{
    await activate(); // Boot the isolated host without seeding unrelated card worlds.
    const {host,key,part,id,seedId,base}=await setup(request,activate);
    const {gm}=host;
    let player=await observer(host,{claimCode:await gm.claimCodeFor('hero')});
    try{
      const list=await design(host,{...key,kind:'list'});
      const source=list.sources.find(v=>v.version==='1.1.0');
      assert.ok(source);
      // Runtime map geometry is public. The assembly record and the undo
      // packages must not be downloadable through an ordinary asset URL.
      const raw=await fetch(host.origin+'/api/packages/maps/'+source.id+'/'+source.version+'/files/manifest.json');
      assert.equal(raw.status,404);
      const files=await fetch(host.origin+designRoute+'-files',{method:'POST',headers:{
        Origin:host.origin,Authorization:'Bearer '+player.token},body:'{}'});
      assert.equal(files.status,403);
      const input={...key,kind:'preview',scope:'stairs',current:list.current,source};
      await design(host,input,{token:player.token,status:403});
      const failed=await design(host,input);
      assert.equal(failed.count,20);
      await gm.apply({type:'scene.featureState.patch',payload:{sceneId,featureId:part('shutter'),patch:{shuttered:false}}});
      await player.waitForFog(store,key.worldId,failed.revision);
      await design(host,{...input,confirm:failed.confirm},{status:400});
      const before=await gm.snapshot(),old=await player.snapshot();
      assert.equal(active(before).mapPackage.version,base.version);
      assert.equal(active(before).openingEnvironment.name,'主持人的战前底稿');
      assert.deepEqual(projections(before).destroyedObjectIds,[id]);
      const preview=await design(host,input);
      assert.equal(preview.count,20);
      assert.equal(preview.blocked,0);
      assert.equal(preview.flights,1);
      assert.ok(preview.confirm);
      const apply={...input,confirm:preview.confirm};
      await design(host,apply,{token:player.token,status:403});
      const receipt=await design(host,apply);
      assert.equal(receipt.number,1);
      assert.ok(receipt.backupId);
      assert.equal(receipt.revision,preview.revision+1);
      const repeated=await design(host,apply);
      assert.deepEqual(repeated,{...receipt,duplicate:true});
      const after=await gm.snapshot();
      // Revealing the revised map can independently record new fog exploration.
      assert.ok(after.revision>=receipt.revision);
      assert.equal(active(after).mapDesign.history[0].revision,receipt.revision);
      assert.equal(active(after).mapDesign.history.length,1);
      assert.equal(active(after).mapDesign.base.version,base.version);
      assert.equal(active(after).mapPackage.version,receipt.after.version);
      assert.deepEqual(active(after).mapDesign.opening,active(before).openingEnvironment);
      assert.equal(active(after).openingEnvironment.map.fingerprint,receipt.after.fingerprint);
      assert.deepEqual(active(after).sceneEvents.map(e=>e.id),active(before).sceneEvents.map(e=>e.id));
      assert.deepEqual(projections(after).destroyedObjectIds,[id]);
      assert.deepEqual(projections(after).floorSlabHits,projections(before).floorSlabHits);
      assert.deepEqual(projections(after).clipHits,projections(before).clipHits);
      assert.deepEqual(active(after).tokens,active(before).tokens);
      assert.deepEqual(active(after).featureStates,active(before).featureStates);
      assert.deepEqual(active(after).lights,active(before).lights);
      assert.deepEqual(world(after).actors,world(before).actors);
      assert.equal(health(after),17);
      await verifyMap(request,receipt.after,after,id,80.5);
      await verifyMap(request,list.current,before,id,82.5);
      const catalog=await request('/api/manage/catalog');
      const backups=catalog.worlds.find(w=>w.id===key.worldId).backups;
      assert.equal(backups.filter(b=>b.reason==='before-map-design').length,1);
      assert.ok(backups.some(b=>b.id===receipt.backupId));
      assert.deepEqual(world(after).scenes.find(s=>s.id===seedId),world(before).scenes.find(s=>s.id===seedId));
      const stale=await player.move(old,{x:81.5,y:18.5});
      assert.equal(stale.code,'map_design_changed',stale.message);
      const latest=await player.snapshot();
      safePlayer(latest,receipt.after);
      const handoff=player.frames.filter(f=>f.type==='audience.snapshot'&&f.reason==='scene.design');
      assert.equal(handoff.length,1);
      safePlayer(handoff[0],receipt.after);
      assert.equal(tok(latest).x,80.5);
      const accepted=await player.move(latest,{x:81.5,y:18.5});
      assert.equal(accepted.type,'document.batch.ack',accepted.message);
      await player.waitForFog(store,key.worldId,accepted.revision);
      await environment(gm,request,key,'env-second-wall',patch(part('hall-east'),[84.5,8],[85.1,9.5]));
      const battle=createCombat(['hero','dummy'].map(actorId=>({actorId,tokenId:'tok-'+actorId})));
      Object.assign(battle,{state:'active',round:2,turnIndex:1});
      await gm.apply({type:'combat.replace',payload:{combatSystem:{schemaVersion:2,combat:battle}}});
      await gm.apply({type:'combat.advance',payload:{sceneId}});
      const later=await gm.snapshot();
      assert.equal(combat(later).round,3);
      assert.equal(tok(later).x,81.5);
      assert.ok(projections(later).damagedFeatureIds.includes(part('hall-east')));
      const {login}=player;
      await player.close();
      assert.doesNotMatch(JSON.stringify(player.frames),secrets);
      const restarted=await activate(key.worldId);
      player=await observer(restarted,login);
      const restored=await restarted.gm.snapshot();
      safePlayer(await player.snapshot(),receipt.after);
      assert.deepEqual(active(restored).mapDesign,active(later).mapDesign);
      assert.deepEqual(projections(restored),projections(later));
      await verifyMap(request,receipt.after,restored,id,80.5);
      assert.deepEqual(await design(restarted,apply),{...receipt,duplicate:true});
      const reverse={...key,kind:'preview',current:receipt.after,undo:receipt.id};
      const ticket=await design(restarted,reverse);
      assert.equal(ticket.count,20);
      const undone=await design(restarted,{...reverse,confirm:ticket.confirm});
      assert.equal(undone.number,2);
      const final=await restarted.gm.snapshot();
      safePlayer(await player.snapshot(),undone.after);
      assert.equal(active(final).mapDesign.history[1].undo,receipt.id);
      assert.equal(active(final).openingEnvironment.map.fingerprint,undone.after.fingerprint);
      assert.equal(tok(final).x,81.5);
      assert.deepEqual(projections(final).destroyedObjectIds,[id]);
      assert.deepEqual(projections(final).clipHits,projections(later).clipHits);
      assert.deepEqual(projections(final).floorSlabHits,projections(later).floorSlabHits);
      assert.deepEqual(world(final).actors,world(later).actors);
      assert.equal(health(final),17);
      assert.deepEqual(combat(final),combat(later));
      await verifyMap(request,undone.after,final,id,82.5);
      assert.equal(active(final).featureStates[part('gate')].open,true);
      const restore={restore:'opening'};
      const plan=await request('/api/manage/worlds/environment-preview',{...key,preset:restore});
      assert.deepEqual(plan.conflicts,[]);
      await restarted.gm.apply({type:'scene.environment.reset',payload:{sceneId,...restore,guard:plan.guard}});
      const reset=await restarted.gm.snapshot();
      assert.equal(active(reset).mapPackage.version,undone.after.version);
      assert.equal(active(reset).mapDesign.history.length,2);
      assert.deepEqual(projections(reset).damagedFeatureIds,[part('hall-south')]);
      assert.equal(tok(reset).x,81.5);
      assert.equal(health(reset),17);
      assert.equal(combat(reset).round,3);
      assert.doesNotMatch(JSON.stringify(player.frames),secrets);
    }finally{await player.close();}
  },{seed:root=>({store:new ManagedWorldStore({root})})}));
