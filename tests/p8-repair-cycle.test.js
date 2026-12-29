import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { newProject, rectangle } from '../src/map-editor/project.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { createDefaultActor } from '../src/actor/model.js';
import { deriveSceneState } from '../src/engine/state.js';
import { merge as union, simpleRings } from '../src/engine/damage-space.js';
import { polygonBounds } from '../src/engine/geometry.js';
import { createNavigationGrid, inspectDirectNavigationPath } from '../src/engine/navigation.js';
import { inspectLineOfSight, deriveVisionOccluders } from '../src/spatial/kernel.js';
import { environmentArea } from '../src/scene/environment.js';
import { previewSceneArea } from '../src/scene/area-resolution.js';
import { active, worldOf, pin, operation as op, startHost, switchHost } from '../scripts/p8-compat-host.mjs';

const at=5;
const floorId='L4-1';
const project=(length,version)=>({...newProject(),id:'editor-p8-repair',version,name:'Repair',
  objects:[{id:'wall',kind:'wall',material:'stone',thickness:1,start:[at,5],end:[at+length,5]}]});
const split=[[7,8.25],[11.75,13]];
const three=[split[0],[9.75,10.25],split[1]];
const narrow=[[0,.75],[1.25,2]];
const merged=[[1,4]];
const demolished='whole';
const original=[[7,9],[11,13]];
const events=snap=>active(snap).sceneEvents;
const work=snap=>events(snap).flatMap(e=>e.anchors||[]).flatMap(a=>a.work?[a.work]:[]);
const hp=snap=>worldOf(snap).actors.find(a=>a.id==='witness').system.runtime.health.current;
const messages=(s,id)=>s.state.preferences.chatSystem.messages.filter(m=>m.data?.resolutionId===id);
function spans(snap){
  const d=deriveSceneState(events(snap));
  if(d.destroyedObjectIds.includes('wall'))return demolished;
  const hits=d.clipHits.filter(h=>h.featureId==='wall');
  // Native attack events may keep adjacent cuts separate until the next design update.
  return simpleRings(union(hits.map(h=>h.polygon))).map(polygon=>{
    const {minX,maxX}=polygonBounds(polygon);
    return [minX,maxX].map(x=>Number((x-at).toFixed(6)));
  }).sort(([a],[b])=>a-b);
}

test('P8 A33–36: repair, blast and design retries preserve one recorded repair and one hit across real player and host restarts',
  {timeout:90000},async t=>{
  const parent=await realpath(tmpdir());
  const root=await mkdtemp(join(parent,'rpgmap-p8-repair-'));
  let host,gm,player;
  t.after(async()=>{
    await host?.stop();
    if(dirname(await realpath(root))===parent)await rm(root,{recursive:true,force:true,maxRetries:4});
  });
  host=await startHost(root);
  const base=await host.manage('maps',await buildProjectArchive(project(20,'1.0.0')));
  const {id:worldId}=await host.manage('worlds',{name:'Repair',ruleset:pin(ruleset),mapPackage:pin(base)});
  host=await switchHost(host,root,worldId);
  gm=await host.connect();
  const snapshot=()=>gm.snapshot();
  const sceneId=active(await snapshot()).id;
  const actor=createDefaultActor({id:'witness',name:'Witness',type:'pc',ruleset});
  actor.system.health.max=25;
  actor.system.runtime.health=ruleset.health.createRuntime({max:25,current:25});
  await gm.apply(op('actor.upsert',{actor}),op('token.upsert',{sceneId,token:{
    id:'pawn',actorId:actor.id,actorLink:true,placement:'map',diameterMeters:1,floorId,x:6,y:3.5,elevationMeters:0,
  }}));
  player=await host.connect({claimCode:await gm.claim(actor.id)});
  const login=player.login;
  const liveMap=ref=>host.request('/api/packages/maps/'+ref.id+'/'+ref.version);
  const sync=input=>host.manage('worlds/design',{worldId,sceneId,...input},{token:gm.token});
  let edition=0;
  async function verify(expected,quantity,life){
    const snap=await snapshot();
    assert.deepEqual(spans(snap),expected);
    assert.deepEqual(work(snap),quantity);
    assert.equal(hp(snap),life);
    const view=await player.snapshot();
    assert.equal(hp(view),life);
    assert.equal(active(view).id,sceneId);
    assert.deepEqual(pin(active(view).mapPackage),pin(active(snap).mapPackage));
    assert.deepEqual(spans(view),expected);
    assert.doesNotMatch(JSON.stringify(view),/"anchors"|"ledger"|"mapDesign"|"backupId"/);
    return snap;
  }
  async function reload(expected,quantity,life,restart=false){
    const before=await verify(expected,quantity,life);
    await player.close();
    if(restart){
      await host.stop();
      host=await startHost(root);
      gm=await host.connect();
    }
    player=await host.connect(login);
    const after=await verify(expected,quantity,life);
    assert.deepEqual(events(after),events(before));
    assert.deepEqual(active(after).mapDesign,active(before).mapDesign);
    assert.deepEqual(worldOf(after).actors,worldOf(before).actors);
    return after;
  }
  async function retryDesign({request,receipt}){
    const before=await snapshot();
    const repeated=await sync(request);
    assert.deepEqual(repeated,{...receipt,duplicate:true});
    const after=await snapshot();
    assert.equal(after.revision,before.revision);
    assert.deepEqual(active(after),active(before));
    assert.deepEqual(worldOf(after).actors,worldOf(before).actors);
  }
  async function resize(length){
    const before=await snapshot();
    const {current}=await sync({kind:'list'});
    const input={kind:'preview',scope:'structure',current,project:project(length,'1.0.'+(++edition))};
    const proposal=await sync(input);
    assert.ok(proposal.confirm,JSON.stringify(proposal.groups));
    assert.equal(proposal.blocked,0);
    const request={...input,confirm:proposal.confirm};
    const receipt=await sync(request);
    assert.ok(receipt.backupId);
    const after=await snapshot();
    assert.equal(active(after).mapDesign.history.length,edition);
    assert.equal(active(after).mapPackage.fingerprint,receipt.after.fingerprint);
    const wall=(await liveMap(receipt.after)).features.find(f=>f.id==='wall');
    const {minX,maxX}=polygonBounds(wall.geometry.points);
    assert.equal(maxX-minX,length);
    assert.deepEqual(events(after).map(e=>e.id),events(before).map(e=>e.id));
    await retryDesign({request,receipt});
    return {request,receipt};
  }
  async function retry({resolutionId,command,operationId,revision}){
    const before=await snapshot();
    const duplicate=await gm.submit([command],{operationId,baseRevision:revision-1,documents:true});
    assert.equal(duplicate.duplicate,true);
    assert.equal(duplicate.committedRevision,revision);
    // A fresh transport ID must not let a stale resolution run again.
    await gm.submit([command],{documents:true,denied:true});
    const after=await snapshot();
    assert.equal(after.revision,before.revision);
    assert.deepEqual(active(after),active(before));
    assert.deepEqual(worldOf(after).actors,worldOf(before).actors);
    assert.equal(messages(after,resolutionId).length,1);
  }
  async function commit(payload){
    const operationId=randomUUID();
    const command=op('scene.area.resolve',{sceneId,...payload});
    const denied=await player.submit([command],{documents:true,denied:true});
    assert.equal(denied.code,'scene_area_resolve_gm_only');
    const {revision}=await gm.submit([command],{documents:true,operationId});
    const transaction={resolutionId:payload.resolutionId,operationId,command,revision};
    await retry(transaction);
    return transaction;
  }
  async function edit(id,left,right,mode='breach'){
    const resolutionId='env-'+id;
    const environment={version:4,mode,scope:'one',featureId:'wall',floorId,shape:'polygon',
      origin:{x:at+left,y:5},points:rectangle([at+left,4],[at+right,6])};
    const p=await host.manage('worlds/environment-preview',{worldId,sceneId,resolutionId,environment},{token:gm.token});
    assert.ok(p.event);
    assert.deepEqual(p.conflicts,[]);
    return commit({resolutionId,environment,guard:p.guard});
  }
  async function blast(){
    // A real hand-drawn area combines the terrain hit and the character's
    // HP debit. A pure environment edit must never accept character damage.
    const map=await liveMap(active(await snapshot()).mapPackage);
    const area=environmentArea({floorId,mode:'to_rubble',shape:'rectangle',origin:{x:6,y:3},distance:3,
      width:.5,angle:60,heading:180,layers:1,depth:0,residue:''},map,'env-blast');
    await gm.apply(op('scene.content.replace',{sceneId,expectedAttackAreas:[],attackAreas:[area]}));
    const scene=active(await snapshot());
    const p=previewSceneArea(scene,map,scene.attackAreas[0],floorId);
    assert.ok(p.event);
    assert.deepEqual(p.targetIds,['pawn']);
    return commit({areaId:area.id,floorId,resolutionId:'p8-strike',guard:p.guard,targetIds:['pawn'],formula:'5'});
  }
  async function probe(snap,checks){
    const scene=active(snap),map=await liveMap(scene.mapPackage),d=deriveSceneState(scene.sceneEvents);
    const grid=createNavigationGrid(map,d,null,{appState:{preferences:scene},
      moverContext:{floorId,movementMode:'walk',elevationMeters:0}});
    const occluders=deriveVisionOccluders(map,scene,d,{floorId});
    for(const [x,walk,see] of checks){
      const point=y=>({x:at+x,y,elevationMeters:1});
      for(const [from,to] of [[point(2),point(8)],[point(8),point(2)]]){
        assert.equal(inspectDirectNavigationPath(grid,from,to,{diameterMeters:1}).valid,walk,'walk at '+x);
        assert.equal(inspectLineOfSight({from,to,occluders,metersPerUnit:1}).clear,see,'sight at '+x);
      }
    }
  }
  const undo=({resolutionId})=>gm.apply(op('scene.area.undo',{sceneId,resolutionId}));

  await edit('left',7,9);
  await edit('right',11,13);
  await verify(original,[],25);
  await resize(5);
  await verify(merged,[],25);
  const repair=await edit('mend',2.25,2.75,'repair');
  const quantity=work(await snapshot());
  assert.deepEqual(quantity.map(({material,areaMeters2})=>[material,areaMeters2]),[['stone',.5]]);
  await reload([[1,2.25],[2.75,4]],quantity,25,true);
  await retry(repair);
  const short=await resize(2);
  const two=await reload(narrow,quantity,25);
  await probe(two,[[1,false,false],[.4,false,true]]);
  const strike=await blast();
  const broken=await reload([[0,2]],quantity,20,true);
  await probe(broken,[[1,true,true]]);
  assert.equal(events(broken).length,4);
  assert.equal(events(broken).at(-1).areaSnapshot.destructionVersion,2);
  await retry(strike);
  await retry(repair);
  await retryDesign(short);
  await resize(5);
  await verify(merged,quantity,20);
  await resize(20);
  const restored=await reload(three,quantity,20,true);
  const checks=[[7.6,true,true],[8.875,false,false],[10,false,true],[11.125,false,false],[12.4,true,true]];
  await probe(restored,checks);
  await retry(strike);
  await retry(repair);
  await resize(2);
  await verify([[0,2]],quantity,20);
  const final=await resize(20);
  await probe(await reload(three,quantity,20,true),checks);
  await retryDesign(final);
  const denied=await gm.deny(op('scene.area.undo',{sceneId,resolutionId:repair.resolutionId}));
  assert.match(denied.message,/撤销后续破坏/);
  await verify(three,quantity,20);
  await undo(strike);
  const filled=await reload(split,quantity,25,true);
  await probe(filled,[[10,false,false],[7.6,true,true],[12.4,true,true]]);
  await retry(strike);
  await undo(repair);
  await reload(original,[],25,true);
  await retry(strike);
  await retry(repair);
  await verify(original,[],25);

  // Explicit demolition stays whole when this same 2 m wall is lengthened.
  await resize(5);
  await edit('repeat',2.25,2.75,'repair');
  const rebuilt=work(await snapshot());
  assert.deepEqual(rebuilt.map(w=>w.areaMeters2),[.5]);
  await resize(2);
  await verify(narrow,rebuilt,25);
  const remove=await edit('whole',0,2,'remove');
  await verify(demolished,rebuilt,25);
  await resize(20);
  const gone=await reload(demolished,rebuilt,25,true);
  await probe(gone,[[3,true,true],[8.875,true,true],[10,true,true],[18,true,true]]);
  await retry(remove);
  await undo(remove);
  await verify(split,rebuilt,25);
});
