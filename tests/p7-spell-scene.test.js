import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { streetProject, streetLayout } from '../scripts/map-blueprints-sample.mjs';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { walkingTest } from '../src/map-editor/inspection.js';
import { canObserveCast } from '../src/vision/audience.js';
import { isAlly } from '../src/actions/targeting.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { registerPf1eSpells } from '../src/rulesets/pf1e/spell-index.js';
import { worldOperationsToDocumentWrites } from '../src/documents/protocol.js';
import { WORLD_OPERATION_SCHEMA_VERSION } from '../src/world/operation-intents.js';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';

const oil='pf1e-grease',stone='pf1e-spell-wall-of-stone';
const compendium=new CompendiumStore({userDir:join(tmpdir(),randomUUID()),includeLocal:false});
const spells=(await compendium.builtinEntries('pf1e','spells',true,new Set([oil,stone]))).map(r=>r.item);
assert.equal(spells.length,2);
test.before(()=>registerPf1eSpells(spells));
test.after(()=>registerPf1eSpells([]));
const world=s=>s.state.preferences.worldV2;
const scene=s=>world(s).scenes.find(o=>o.id===world(s).activeSceneId);
const report=(s,id)=>s.state.preferences.chatSystem?.messages.find(m=>m.data?.resolutionId===id)?.data;
const slot=(s,n)=>world(s).actors.find(a=>a.id==='hero').system.runtime.spellSlots[n].current;
const field=(s,id)=>scene(s).fields?.find(f=>f.spell?.sourceId===id);
const pin=({id,version,fingerprint})=>({id,version,fingerprint});

function characters(sceneId){
  const ops=cardCharacters(sceneId);
  const wizard=ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'hero'});
  const {spellcasting,runtime}=wizard.system;
  delete spellcasting.sources;
  delete spellcasting.primarySourceId;
  wizard.system.classes=[];
  wizard.system.actions=structuredClone(spells);
  spellcasting.casterLevel=10;
  for(let i=1;i<=5;i++){
    spellcasting.spellSlots[i]={current:2,max:2};
    runtime.spellSlots[i]={current:2,maxOverride:null};
  }
  ops[0].payload.actor=wizard;
  const guard=ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'dummy'});
  guard.type='pc';
  guard.partyId='hostile';
  guard.disposition='hostile';
  guard.system.skills=[{id:'spellcraft',name:'法术辨识',ability:'int',ranks:4,classSkill:true}];
  guard.system.features=[{id:'ward',name:'格挡反制',category:'feat',enabled:true}];
  ops[1].payload.actor=guard;
  Object.assign(ops[2].payload.token,{x:4.5,y:8,floorId:'L4-1'});
  Object.assign(ops[3].payload.token,{x:4.5,y:10,floorId:'L4-1',actorLink:true});
  ops[4].payload.patch.visibility.mode='public';
  ops.push({type:'token.access.patch',payload:{sceneId,tokenId:'tok-hero',patch:{visibility:{mode:'public',userIds:[]}}}});
  return ops;
}

async function session(run){
  return withCardWorlds(async({request,activate})=>{
    const project=streetProject(),batch=streetLayout({replace:false});
    // One street, four linked buildings. The first flight goes from X 10.5
    // to 8.5. The stone wall is placed where the new landing would be.
    batch.requests=batch.requests.slice(0,2);
    const {preview}=blueprintRequest(project,batch);
    const original=blueprintRequest(project,{...batch,confirm:preview.token}).project;
    const updated=structuredClone(original);
    updated.version='1.1.0';
    for(const stair of updated.objects.filter(o=>o.kind==='stair')){
      stair.start[0]-=2;
      stair.end[0]-=2;
    }
    const install=async p=>pin(await request('/api/manage/maps',await buildProjectArchive(p)));
    const current=await install(original),source=await install(updated);
    const {id:worldId}=await request('/api/manage/worlds',{name:'法师街巷',mapPackage:current,
      ruleset:{id:ruleset.id,version:ruleset.version}});
    const host=await activate(worldId);
    const {gm}=host,sceneId=(await gm.world()).activeSceneId;
    await gm.apply(...characters(sceneId));
    const player=await gm.invite('hero');
    const aim=spellId=>({sceneId,casterTokenId:'tok-hero',castingSourceId:'wizard',spellId,headingDeg:0,
      targetPoint:spellId===stone?{x:8.5,y:10.5}:{x:10,y:5},ground:spellId===stone?{lengthMeters:3}:{}});
    async function spell(spellId){
      const payload=aim(spellId);
      const preview=await player.submit('action.ground.preview',{payload});
      assert.equal(preview.type,'action.ground.preview.ack',preview.message);
      assert.deepEqual(preview.errors,[]);
      assert.ok(preview.ground.guard);
      return {...payload,groundGuard:preview.ground.guard,resolutionId:randomUUID()};
    }
    async function cast(payload){
      const writes=worldOperationsToDocumentWrites([{type:'scene.spell.cast',payload}],{worldId,sceneId,operationId:randomUUID()});
      return player.submit('document.batch',{operationSchema:WORLD_OPERATION_SCHEMA_VERSION,
        baseRevision:(await player.snapshot()).revision,writes});
    }
    async function area(action,fieldId,owner=gm){
      const resolutionId='env-'+randomUUID(),environment={version:5,mode:'field',action,fieldId};
      const preview=await request('/api/manage/worlds/environment-preview',{worldId,sceneId,resolutionId,environment});
      assert.deepEqual(preview.conflicts,[]);
      await owner.apply({type:'scene.field',payload:{sceneId,resolutionId,environment,guard:preview.guard}});
    }
    return run({host,gm,player,sceneId,spell,cast,area,request,
      plan:{kind:'preview',worldId,sceneId,current,source,scope:'stairs'},restart:()=>activate(worldId)});
  });
}

async function design(host,body,fail){
  const res=await fetch(host.origin+'/api/manage/worlds/design',{method:'POST',headers:{
    Origin:host.origin,Authorization:'Bearer '+host.gm.token,'content-type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();
  assert.equal(res.status,fail?400:200,data.message||data.error);
  if(fail)assert.match(data.message,fail);
  return data;
}
function checkCast(ack,status){
  assert.equal(ack.type,'document.batch.ack',ack.message||ack.code);
  assert.equal(ack.results[0].status,status);
}
function consequences(s){
  const active=scene(s);
  return {fields:active.fields,events:active.sceneEvents,journal:active.fieldJournal,tasks:active.fieldTasks,
    tokens:active.tokens,actors:world(s).actors,book:world(s).resolutionBook,
    actions:s.state.preferences.chatSystem.messages.filter(m=>m.data?.kind==='action-resolution')};
}
async function checkStairs(request,ref,snapshot,positions){
  const map=await request('/api/packages/maps/'+ref.id+'/'+ref.version);
  assert.equal(map.fingerprint,ref.fingerprint);
  const stairs=map.portals.filter(p=>p.stair).sort((a,b)=>a.x-b.x);
  assert.deepEqual(stairs.map(p=>[p.x,p.targetX]),positions.map(x=>[x,x]));
  const walk=walkingTest(map);
  for(const p of stairs){
    const from={id:'walker',actorId:'walker',placement:'map',diameterMeters:1,floorId:p.floorId,
      x:p.x,y:p.y,elevationMeters:0};
    const back={...from,x:p.targetX,y:p.targetY,floorId:p.targetFloorId,elevationMeters:3};
    assert.equal(walk(scene(snapshot),from,[back.x,back.y]).destination?.floorId,back.floorId);
    assert.equal(walk(scene(snapshot),back,[from.x,from.y]).destination?.floorId,from.floorId);
  }
}

test('P6 × P7: a pending cast pauses sync, a real stone wall defers one flight, removal permits the remaining update',
  {timeout:60000},()=>session(async({host,gm,sceneId,spell,cast,area,request,plan,restart})=>{
    const grease=await spell(oil),oilId=grease.resolutionId;
    checkCast(await cast(grease),'applied');
    await area('advance');
    const oiled=await gm.snapshot();
    assert.equal(field(oiled,oilId).remaining,99);
    assert.equal(slot(oiled,1),1);
    const available=await design(host,plan);
    assert.equal(available.count,4);
    const casting=await spell(stone),wallId=casting.resolutionId;
    checkCast(await cast(casting),'pending');
    const pending=await gm.snapshot();
    assert.equal(report(pending,wallId).status,'pending');
    assert.equal(field(pending,wallId),undefined);
    assert.equal(slot(pending,5),2);
    await design(host,plan,/未决/);
    await design(host,{...plan,confirm:available.confirm},/变化/);
    assert.deepEqual(consequences(await gm.snapshot()),consequences(pending));
    const approved=await gm.submit('action.resolve',{sceneId,resolutionId:wallId,decision:'apply'});
    assert.equal(approved.status,'applied',approved.message);
    const blocked=await gm.snapshot(),wall=field(blocked,wallId);
    assert.equal(wall.kind,'stoneWall');
    assert.equal(wall.duration,'permanent');
    assert.ok(wall.blocksMovement&&wall.blocksVision);
    assert.deepEqual(wall.axis,[[8.5,12],[8.5,9]]);
    assert.equal(slot(blocked,5),1);
    const choice=await design(host,plan);
    assert.equal(choice.blocked,1);
    assert.equal(choice.count,3);
    const conflict=choice.groups.find(g=>!g.included);
    assert.deepEqual(conflict.ids,['stairs']);
    assert.match(conflict.problems.join(' '),/法术墙/);
    const confirm={...plan,confirm:choice.confirm};
    const first=await design(host,confirm);
    assert.equal((await design(host,confirm)).duplicate,true);
    const partial=await gm.snapshot();
    assert.deepEqual(consequences(partial),consequences(blocked));
    await checkStairs(request,first.after,partial,[10.5,20.5,32.5,44.5]);
    const retry={...plan,current:first.after};
    const retained=await design(host,retry);
    assert.equal(retained.blocked,1);
    assert.equal(retained.confirm,undefined);
    await area('remove',wall.id);
    const clear=await gm.snapshot();
    assert.equal(field(clear,wallId),undefined);
    assert.deepEqual(field(clear,oilId),field(oiled,oilId));
    assert.equal(slot(clear,5),1);
    const secondPlan=await design(host,retry);
    assert.deepEqual(secondPlan.groups.map(g=>g.ids),[['stairs']]);
    assert.equal(secondPlan.blocked,0);
    const second=await design(host,{...retry,confirm:secondPlan.confirm});
    const updated=await gm.snapshot();
    assert.deepEqual(consequences(updated),consequences(clear));
    await checkStairs(request,second.after,updated,[8.5,20.5,32.5,44.5]);
    const duplicate=await cast(grease);
    assert.equal(duplicate.code,'duplicate_resolution',duplicate.message);
    const {gm:owner}=await restart(),reopened=await owner.snapshot();
    assert.deepEqual(field(reopened,oilId),field(oiled,oilId));
    assert.equal(field(reopened,wallId),undefined);
    assert.deepEqual([slot(reopened,1),slot(reopened,5)],[1,1]);
    assert.equal(scene(reopened).mapDesign.history.length,2);
    assert.deepEqual(world(reopened).resolutionBook,world(clear).resolutionBook);
    const again=await owner.submit('action.resolve',{sceneId,resolutionId:wallId,decision:'apply'});
    assert.equal(again.code,'resolution_already_finalized');
    await area('advance',undefined,owner);
    const tick=await owner.snapshot();
    assert.deepEqual(scene(tick).fields.map(f=>[f.spell.sourceId,f.remaining]),[[oilId,98]]);
    assert.deepEqual([slot(tick,1),slot(tick,5)],[1,1]);
    assert.deepEqual(world(tick).resolutionBook,world(clear).resolutionBook);
  }));

test('P6 × P7: an open reaction on an automatic spell survives restart and blocks revision until the defender passes',
  {timeout:60000},()=>session(async({host,gm,sceneId,spell,cast,plan,request,restart})=>{
    const reaction={id:'ward',trigger:'spell',sourceKey:JSON.stringify(['feature','ward']),identifyDC:0,counterDC:0};
    await gm.apply({type:'world.settings.patch',payload:{patch:{reactionCards:{
      actorId:'dummy',tokenId:'tok-dummy',actorLink:true,sceneId,before:[],cards:[reaction],
    }}}});
    const ready=await gm.snapshot(),w=world(ready),s=scene(ready);
    const [hero,guard]=['hero','dummy'].map(id=>w.actors.find(a=>a.id===id));
    const [caster,observer]=['tok-hero','tok-dummy'].map(id=>s.tokens.find(t=>t.id===id));
    const mapPackage=await request('/api/packages/maps/'+plan.current.id+'/'+plan.current.version);
    assert.ok(!isAlly(hero,guard,caster,observer),'reaction requires a hostile target');
    assert.ok(canObserveCast(w,s,observer,caster,{ruleset,mapPackage}),'the defender must see the caster');
    const grease=await spell(oil),{resolutionId}=grease;
    checkCast(await cast(grease),'pending');
    const pending=await gm.snapshot(),intent=report(pending,resolutionId);
    assert.equal(intent.mode,'auto');
    assert.equal(intent.reactionWindow.trigger,'spell');
    assert.deepEqual(intent.reactionWindow.entries.map(e=>[e.tokenId,e.status]),[['tok-dummy','waiting']]);
    assert.equal(intent.resourceConsumed,null);
    assert.equal(field(pending,resolutionId),undefined);
    assert.equal(slot(pending,1),2);
    await design(host,plan,/未决/);
    const resumed=await restart();
    const reloaded=await resumed.gm.snapshot();
    assert.deepEqual(report(reloaded,resolutionId),intent);
    await design(resumed,plan,/未决/);
    const untouched=await resumed.gm.snapshot();
    assert.equal(scene(untouched).mapDesign,undefined);
    assert.deepEqual(consequences(untouched),consequences(reloaded));
    const pass={type:'scene.reaction',payload:{sceneId,resolutionId,tokenId:'tok-dummy',decision:'pass'}};
    await resumed.gm.apply(pass);
    const settled=await resumed.gm.snapshot();
    const action=report(settled,resolutionId);
    assert.equal(action.status,'applied');
    assert.equal(action.reactionWindow.closed,true);
    assert.equal(action.reactionWindow.entries[0].status,'passed');
    assert.equal(slot(settled,1),1);
    assert.equal(field(settled,resolutionId).remaining,100);
    const preview=await design(resumed,plan);
    assert.equal(preview.count,4);
    assert.equal(preview.blocked,0);
    const updated=await design(resumed,{...plan,confirm:preview.confirm});
    const after=await resumed.gm.snapshot();
    assert.deepEqual(consequences(after),consequences(settled));
    await checkStairs(request,updated.after,after,[8.5,20.5,32.5,44.5]);
    const repeated=await resumed.gm.submit('world.operation',{baseRevision:after.revision,operations:[pass]});
    assert.equal(repeated.type,'world.operation.denied');
    assert.equal(repeated.code,'reaction_stale');
    assert.deepEqual(consequences(await resumed.gm.snapshot()),consequences(settled));
  }));
