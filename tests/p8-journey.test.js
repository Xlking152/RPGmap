import test from 'node:test';
import { bindMovementId } from '../src/movement/operation-id.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { resolveStatuses } from '../src/status/model.js';
import { primaryFloorId } from '../src/engine/floors.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { createDefaultActor } from '../src/actor/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { compilePf1eSpell, registerPf1eSpells, pf1eSpellProfile } from '../src/rulesets/pf1e/spells.js';
import { active, operation as op, pin, startHost, switchHost, worldOf } from '../scripts/p8-compat-host.mjs';

const mapData={...createMinimalReferencePackage(),gridMode:'tactical',gridSizeMeters:1,gridOrigin:[.5,.5],gridSnap:'cell'};
const floorId=primaryFloorId(mapData);
const token=(s,id)=>active(s).tokens.find(t=>t.id===id);
const subject=(s,id)=>resolveTokenActor(worldOf(s),id,{ruleset}).actor;
const health=(s,id)=>{
  const {current,temp}=subject(s,id).system.runtime.health;
  return [current,temp];
};
const band=(config,left,right,top=8,bottom=12)=>({
  config,floorId,shape:'polygon',origin:{x:left,y:top},
  points:[[left,top],[right,top],[right,bottom],[left,bottom]],
});
const closeTo=(a,b)=>assert.ok(Math.abs(a-b)<.0001,a+' ≠ '+b);
const fire={kind:'fire',consequence:'damage',damageType:'fire',amount:5};

async function setup(t,actor,positions,additionalActors=[]){
  const parent=await realpath(tmpdir());
  const root=await mkdtemp(join(parent,'rpgmap-p8-journey-'));
  let host;
  t.after(async()=>{
    await host?.stop();
    if(dirname(await realpath(root))===parent) await rm(root,{recursive:true,force:true,maxRetries:4});
  });
  host=await startHost(root);
  const map=await host.manage('maps',buildMapArchive({data:mapData}));
  const {id:worldId}=await host.manage('worlds',{name:'P8 journey',mapPackage:pin(map),ruleset:pin(ruleset)});
  host=await switchHost(host,root,worldId);
  let gm=await host.connect();
  const sceneId=active(await gm.snapshot()).id;
  const submit=(operations,options={})=>gm.submit(operations,{documents:true,...options});
  await submit([actor,...additionalActors].map(actor=>op('actor.upsert',{actor})));
  await submit(positions.map(([id,x,y,actorLink=true,actorId=actor.id])=>op('token.upsert',{sceneId,token:{
    id,actorId,actorLink,placement:'map',x,y,floorId,diameterMeters:1,elevationMeters:0,
    vision:{enabled:true,rangeOverrideMeters:null,overrideUserIds:[]},
  }})));
  async function plan(data){
    const resolutionId='env-'+randomUUID();
    const environment={version:5,mode:'field',...data};
    const preview=await host.manage('worlds/environment-preview',{worldId,sceneId,resolutionId,environment});
    assert.deepEqual(preview.conflicts,[]);
    return op('scene.field',{sceneId,resolutionId,environment,guard:preview.guard});
  }
  return {sceneId,plan,submit,edit:async data=>submit([await plan(data)]),
    snapshot:()=>gm.snapshot(),preview:args=>host.tool('preview_move_path',args),
    connect:async login=>host.connect(login||{claimCode:await gm.claim(actor.id)}),
    async restart(){
      await host.stop();
      host=await startHost(root);
      gm=await host.connect();
      assert.equal(active(await gm.snapshot()).id,sceneId);
    },
  };
}

function provision(actor,temp=0){
  actor.system.health.max=25;
  actor.system.runtime.health=ruleset.health.createRuntime({max:25,current:25});
  actor.system.runtime.health.temp=temp;
  return actor;
}

for(const consequence of ['gm','slip']){
  test('P8 A09: resume a real difficult/oil/fire route after reconnect without paying twice ('+consequence+')',async t=>{
    const id='runner';
    const pc=provision(createDefaultActor({id:'scout',type:'pc',name:'Scout',ruleset}));
    const h=await setup(t,pc,[[id,4,10]]);
    // The chosen endpoints are cell centers. A slip must halt just inside
    // the oil, even though that intermediate position is off the grid.
    await h.edit(band({kind:'difficult'},5,9));
    await h.edit(band({kind:'oil',consequence,...(consequence==='slip'?{dc:14}:{})},7.35,10.5));
    await h.edit(band({...fire,frequency:'round'},12,13));
    let player=await h.connect();
    const initial=await h.snapshot();
    const [difficult,slick,flame]=active(initial).fields;
    assert.deepEqual([difficult.kind,slick.kind,flame.kind],['difficult','oil','fire']);
    const endpoint={x:14,y:10};
    const rehearsal=await h.preview({tokenId:id,...endpoint});
    assert.equal(rehearsal.reachable,true);
    assert.equal(rehearsal.costMeters,14);
    assert.equal(rehearsal.distanceMeters,10);
    assert.deepEqual(active(await h.snapshot()),active(initial));
    const route=(start,x)=>op('token.movePath',{sceneId:h.sceneId,tokenId:id,tokenIds:[id],
      method:'drag',movementMode:'walk',waypoints:[{x,y:10}],
      expectedOrigins:{[id]:{x:start,y:10,elevationMeters:0,floorId}}});
    const execute=(operation,options={})=>player.submit([operation],{documents:true,...options});
    const run=async x=>execute(route(token(await h.snapshot(),id).x,x));
    const reconnect=async()=>{
      const before=await h.snapshot();
      await player.close();
      player=await h.connect(player.login);
      const joined=await player.snapshot();
      assert.equal(active(joined).id,h.sceneId);
      assert.equal(token(joined,id).x,token(before,id).x);
      assert.equal(active(joined).fieldJournal,undefined);
      assert.deepEqual(active(await h.snapshot()),active(before));
    };
    const repeat=async (op,operationId,first)=>{
      const before=await h.snapshot();
      const reply=await execute(op,{operationId,baseRevision:first.revision-1});
      assert.equal(reply.duplicate,true);
      assert.equal(reply.committedRevision,first.revision);
      const after=await h.snapshot();
      assert.equal(after.revision,before.revision);
      assert.deepEqual(active(after),active(before));
      assert.deepEqual(worldOf(after).actors,worldOf(before).actors);
    };
    const operationId=bindMovementId(initial.revision,randomUUID());
    const walk=route(4,14);
    const first=await execute(walk,{operationId});
    const stop=await h.snapshot();
    const oilHit=active(stop).fieldJournal.log.at(-1).hits[0];
    assert.equal(oilHit.fieldId,slick.id);
    assert.equal(oilHit.phase,'enter');
    if(consequence==='slip'){
      // Exercise the actual host's PF1e roll. Natural successes and failures
      // both have specified results; the GM scenario always forces a stop.
      assert.equal(oilHit.save.dc,14);
      assert.equal(typeof oilHit.save.passed,'boolean');
      t.diagnostic('PF1e oil save '+oilHit.save.total+' / DC 14, passed='+oilHit.save.passed);
    }
    await reconnect();
    await repeat(walk,operationId,first);
    if(oilHit.save?.passed){
      assert.equal(token(stop,id).x,14);
      assert.equal(first.results[0].motion[0].costMeters,14);
      assert.deepEqual(active(stop).fieldJournal.log.at(-1).hits.map(hit=>hit.fieldId),[slick.id,flame.id]);
      assert.deepEqual(health(stop,id),[20,0]);
    }else{
      const halt=token(stop,id).x;
      closeTo(halt,7.35);
      closeTo(first.results[0].motion[0].costMeters,5.7);
      assert.equal(active(stop).fieldJournal.log.at(-1).hits.length,1);
      assert.deepEqual(health(stop,id),[25,0]);
      if(consequence==='gm'){
        const [task]=active(stop).fieldTasks;
        assert.equal(task.tokenId,id);
        assert.equal(task.fieldId,slick.id);
        const denied=await execute(route(halt,14),{denied:true});
        assert.equal(denied.code,'field_pending');
        const decide=await h.plan({action:'decide',taskId:task.id,decision:{kind:'prone'}});
        await h.submit([decide]);
        assert.equal((await h.submit([decide],{denied:true})).code,'duplicate_resolution');
        await reconnect();
      }
      const fallen=await h.snapshot();
      assert.equal(token(fallen,id).x,halt);
      assert.equal(subject(fallen,id).effects.filter(e=>e.definitionId==='pf1e-prone').length,1);
      assert.deepEqual(health(fallen,id),[25,0]);
      // A forced stop is not permission to choose another off-grid endpoint.
      const illegal=await execute(route(halt,13.75),{denied:true});
      assert.equal(illegal.code,'movement_grid_misaligned');
      assert.deepEqual(active(await h.snapshot()),active(fallen));
      const rest=await h.preview({tokenId:id,...endpoint});
      assert.equal(rest.reachable,true);
      assert.equal(rest.costMeters,8.3);
      const finish=route(halt,14),finishId=bindMovementId((await h.snapshot()).revision,randomUUID());
      const arrival=await execute(finish,{operationId:finishId});
      closeTo(arrival.results[0].motion[0].costMeters+first.results[0].motion[0].costMeters,14);
      const after=await h.snapshot();
      assert.equal(token(after,id).x,14);
      assert.deepEqual(health(after,id),[20,0]);
      assert.deepEqual(active(after).fieldJournal.log.at(-1).hits.map(hit=>hit.fieldId),[flame.id]);
      await reconnect();
      await repeat(finish,finishId,arrival);
    }
    await run(11);
    assert.deepEqual(health(await h.snapshot(),id),[20,0]);
    await h.edit({action:'advance'});
    await run(14);
    assert.deepEqual(health(await h.snapshot(),id),[15,0]);
    await repeat(walk,operationId,first);
    await player.close();
  });
}

test('P8 A27: shared/independent fire hits, temp HP, immunity, lethal damage and undo through restart and retries',async t=>{
  const actor=provision(createDefaultActor({id:'hero',type:'pc',name:'Hero',ruleset}),3);
  const npc=provision(ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'guards'}),3);
  npc.type='npc';
  // Two tokens bound to one shared card, two independent copies and an
  // independent control outside the affected band all start with 25 + 3 HP.
  const h=await setup(t,actor,[
    ['link-a',20,20],['link-b',22,20],
    ['guard-a',24,20,false,npc.id],['guard-b',26,20,false,npc.id],['outside',30,20,false,npc.id],
  ],[npc]);
  const original=await h.snapshot();
  const all=['link-a','link-b','guard-a','guard-b','outside'];
  assert.deepEqual(all.map(id=>token(original,id).actorLink),[true,true,false,false,false]);
  const check=(s,current,temp)=>{
    assert.deepEqual(all.map(id=>health(s,id)),[
      [current,temp],[current,temp],[current,temp],[current,temp],[25,3],
    ]);
    const base=worldOf(s).actors.find(a=>a.id===actor.id).system.runtime.health;
    assert.deepEqual([base.current,base.temp],[current,temp]);
    const template=snapshot=>worldOf(snapshot).actors.find(a=>a.id===npc.id);
    assert.deepEqual(template(s),template(original));
    assert.deepEqual(token(s,'outside'),token(original,'outside'));
  };
  const checkHits=s=>{
    const hits=active(s).fieldJournal.log.at(-1).hits;
    assert.equal(hits.length,3);
    assert.equal(hits.filter(v=>v.actorLink).length,1);
    assert.deepEqual(hits.filter(v=>!v.actorLink).map(v=>v.tokenId).sort(),['guard-a','guard-b']);
    for(const hit of hits){
      assert.equal(hit.actorId,hit.actorLink?actor.id:npc.id);
      assert.equal(hit.raw,5);
      assert.equal(hit.mitigated,5);
    }
  };
  check(original,25,3);
  const request=band({...fire,when:['create','stay'],duration:'rounds',rounds:2},19,27,18,22);
  const create=await h.plan(request);
  const createId=randomUUID();
  const first=await h.submit([create],{operationId:createId});
  const fresh=await h.snapshot();
  check(fresh,23,0);
  checkHits(fresh);
  const next=await h.plan({action:'advance'});
  await h.submit([next]);
  const after=await h.snapshot();
  check(after,18,0);
  checkHits(after);
  assert.equal(active(after).fields[0].remaining,1);
  await h.submit([op('chat.clear',{})]);
  await h.restart();
  const reopened=await h.snapshot();
  check(reopened,18,0);
  assert.deepEqual(active(reopened).fieldJournal,active(after).fieldJournal);
  // Reusing the transport envelope returns its receipt. A new transport
  // envelope carrying the spent field resolution must also be harmless.
  const duplicate=await h.submit([create],{operationId:createId});
  assert.equal(duplicate.duplicate,true);
  assert.equal(duplicate.committedRevision,first.revision);
  assert.equal((await h.submit([next],{denied:true})).code,'duplicate_resolution');
  const replayed=await h.snapshot();
  assert.equal(replayed.revision,reopened.revision);
  assert.deepEqual(active(replayed),active(reopened));
  const undo=async()=>{
    const undoId=active(await h.snapshot()).fieldJournal.undo.at(-1).id;
    await h.edit({action:'undo',undoId});
    return h.snapshot();
  };
  const rolled=await undo();
  check(rolled,23,0);
  assert.equal(active(rolled).fields[0].remaining,2);
  const restored=await undo();
  check(restored,25,3);
  assert.deepEqual(active(restored).fields,[]);
  assert.deepEqual(active(restored).tokens,active(original).tokens);
  assert.deepEqual(worldOf(restored).actors,worldOf(original).actors);
  assert.equal((await h.submit([create],{denied:true})).code,'duplicate_resolution');
  await h.restart();
  check(await h.snapshot(),25,3);
  await h.edit(request);
  const reapplied=await h.snapshot();
  check(reapplied,23,0);
  checkHits(reapplied);
  // A lethal pulse starts from the identical saved health on the three
  // subjects. Death is derived per resolved card, including independent NPCs.
  const isDead=(s,id)=>{
    const actor=subject(s,id);
    const {derivedStatuses}=resolveStatuses({
      schemaVersion:4,actors:[actor],tokens:[token(s,id)],
      statusDefinitions:worldOf(s).statusDefinitions||ruleset.statuses.definitions,
    },{actor,token:token(s,id),ruleset});
    return derivedStatuses.some(effect=>effect.definitionId==='derived-dead');
  };
  assert.deepEqual(all.map(id=>isDead(reapplied,id)),all.map(()=>false));
  await h.edit(band({...fire,amount:99,when:['create']},19,27,18,22));
  const lethal=await h.snapshot();
  assert.deepEqual(all.map(id=>isDead(lethal,id)),[true,true,true,true,false]);
  const revived=await undo();
  check(revived,23,0);
  assert.deepEqual(all.map(id=>isDead(revived,id)),all.map(()=>false));

  // Recreate the persisted red-dragon form with PF1e's actual status
  // definition. The GM sets the condition directly. This checks immunity
  // during resolution, without treating the setup as a verified spell cast.
  const actionId='pf1e-spell-form-of-the-dragon-iii';
  const effectChoice='red-huge';
  let definition;
  try {
    registerPf1eSpells([compilePf1eSpell({id:actionId,name:'Dragon',spellLevel:8,spellLevels:{法师:8}})]);
    ({definition}=pf1eSpellProfile(actionId,{casterLevel:17},{effectChoice,spellLevel:8}));
  }finally{registerPf1eSpells([])}
  await h.submit([op('status.definition.upsert',{definition})]);
  await h.submit([op('status.apply',{scope:'actor',targetId:actor.id,statusId:definition.id,indefinite:true,
    source:{actionId,effectChoice,effectLevel:17,resolutionId:'dragon-shape'}})]);
  const immune=await h.snapshot();
  const boosted=subject(immune,'link-a');
  assert.ok(ruleset.actor.derive(boosted,{effects:boosted.effects}).defense.energyImmune?.includes('fire'));
  await h.edit(request);
  const scorched=await h.snapshot();
  const landed=active(scorched).fieldJournal.log.at(-1).hits;
  assert.equal(landed.length,3);
  assert.equal(landed.find(hit=>hit.actorLink).mitigated,0);
  assert.deepEqual(landed.filter(hit=>!hit.actorLink).map(hit=>hit.mitigated),[5,5]);
  for(const id of ['link-a','link-b','outside'])assert.deepEqual(health(scorched,id),health(immune,id));
  for(const id of ['guard-a','guard-b'])assert.deepEqual(health(scorched,id),[18,0]);
  const unscorched=await undo();
  assert.deepEqual(worldOf(unscorched).actors,worldOf(immune).actors);
  assert.deepEqual(active(unscorched).tokens,active(immune).tokens);
});

test('B25 common party stop on second member pending field before later fire',async t=>{
 const a=provision(createDefaultActor({id:'scout',type:'pc',name:'Scout',ruleset}));
 const b=provision(createDefaultActor({id:'guard',type:'pc',name:'Guard',ruleset}));
 const h=await setup(t,a,[['lead',4,10],['tail',4,15,true,'guard']],[b]);
 await h.edit(band({kind:'oil',consequence:'gm'},7.35,10.5,14,16));
 await h.edit(band({...fire,frequency:'round'},12,13));
 const cmd=op('token.movePath',{sceneId:h.sceneId,tokenId:'lead',tokenIds:['lead','tail'],
   waypoints:[{x:14,y:10}],expectedOrigins:{lead:{x:4,y:10},tail:{x:4,y:15}}});
 const baseRevision=(await h.snapshot()).revision,operationId=bindMovementId(baseRevision,randomUUID());
 const first=await h.submit([cmd],{operationId,baseRevision});
 const s=await h.snapshot();
 console.log(JSON.stringify({result:first.results,tasks:active(s).fieldTasks?.map(t=>t.tokenId)}));
 for(const id of ['lead','tail']){closeTo(token(s,id).x,7.35);closeTo(token(s,id).movement.spentMeters,3.35)}
 assert.equal(token(s,'tail').y-token(s,'lead').y,5);
 assert.equal(active(s).fieldJournal.log.at(-1).hits.length,1);
 assert.equal(active(s).fieldTasks[0].tokenId,'tail');
 await h.submit([cmd],{operationId,baseRevision});
 assert.deepEqual(active(await h.snapshot()),active(s));
});
