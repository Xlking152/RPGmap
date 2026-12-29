import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { ManagedWorldStore } from '../deployment/local-server/managed-worlds.mjs';
import { completedSample } from '../scripts/map-blueprints-sample.mjs';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { rectangle } from '../src/map-editor/project.js';
import { walkingTest } from '../src/map-editor/inspection.js';
import { deriveSceneState } from '../src/engine/state.js';
import { polygonBounds } from '../src/engine/geometry.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';

const ground='L4-1';
const active=world=>world.scenes.find(s=>s.id===world.activeSceneId);
const derived=scene=>deriveSceneState(scene.sceneEvents);
const token=(scene,id)=>scene.tokens.find(t=>t.id===id);
const health=world=>resolveTokenActor(world,'tok-dummy',{ruleset:pf1eRuleset}).actor.system.runtime.health.current;
const mapUrl=ref=>'/api/packages/maps/'+ref.id+'/'+ref.version;

async function design({origin,gm},input,status=200) {
  const response=await fetch(origin+'/api/manage/worlds/design',{method:'POST',headers:{
    Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+gm.token},
    body:JSON.stringify(input)});
  const result=await response.json();
  assert.equal(response.status,status,JSON.stringify(result).slice(0,500));
  return result;
}

// Movement and changes to doors can queue exploration writes. Make sure
// the operation invalidating the first preview is the wall hit itself.
async function settledRevision(store,key) {
  const deadline=Date.now()+15_000;
  while(Date.now()<deadline) {
    const snapshot=await store.readSnapshot(key.worldId);
    if(!Object.values(snapshot.exploration?.jobs||{}).some(j=>j.sceneId===key.sceneId))
      return snapshot.revision;
    await pause(30);
  }
  assert.fail('Exploration did not settle on '+key.sceneId);
}

async function edit(gm,request,key,resolutionId,featureId,a,b,mode='breach') {
  const environment={version:4,mode,scope:'one',featureId,floorId:ground,
    shape:'polygon',origin:{x:a[0],y:a[1]},points:rectangle(a,b)};
  const preview=await request('/api/manage/worlds/environment-preview',{...key,resolutionId,environment});
  assert.deepEqual(preview.conflicts,[]);
  assert.ok(preview.event);
  await gm.apply({type:'scene.area.resolve',
    payload:{sceneId:key.sceneId,guard:preview.guard,environment,resolutionId}});
}

async function editions(request) {
  const project=await completedSample({replace:false});
  const stairs=project.objects.filter(o=>o.kind==='stair').sort((a,b)=>a.start[0]-b.start[0]);
  assert.equal(stairs.length,20);
  const seventh=stairs[6];
  assert.deepEqual(seventh.start,[82.5,10.5]);
  const part=name=>seventh.id.replace(/stairs$/,name);
  const front=project.objects.find(o=>o.id===part('gate'));
  front.bolted=true;
  project.objects.push({...front,id:'rear-door',wallId:part('hall-north'),bolted:false,label:'北门'});
  const base=await request('/api/manage/maps',await buildProjectArchive(project));
  project.version='1.1.0';
  for(const flight of stairs) {
    flight.start[0]-=1;
    flight.end[0]-=1;
  }
  await request('/api/manage/maps',await buildProjectArchive(project));
  return {part,base};
}

function pawn(x,y,floorId=ground) {
  return {x,y,id:'walker',actorId:'walker',placement:'map',diameterMeters:1,
    floorId,elevationMeters:floorId===ground?0:3};
}

function checkHouse(map,scene,part) {
  const walk=walkingTest(map);
  const portals=map.portals.filter(o=>o.stair).sort((a,b)=>a.x-b.x);
  assert.equal(portals.length,20);
  assert.equal(portals[6].stairFeatureId,part('stairs'));
  assert.deepEqual(portals.map(o=>o.x),Array.from({length:20},(_,i)=>9.5+12*i));
  for(const [x,working] of [[81.5,true],[82.5,false]]) {
    assert.equal(walk(scene,pawn(x,10.5),[x,6.5],true).destination?.floorId,working?'upper':ground);
    assert.equal(walk(scene,pawn(x,6.5,'upper'),[x,10.5],true).destination?.floorId,working?ground:'upper');
  }
  const state=derived(scene);
  const south=state.clipHits.filter(h=>h.featureId===part('hall-south'));
  assert.equal(south.length,1);
  const {minX,maxX}=polygonBounds(south[0].polygon);
  assert.ok(Math.abs(minX-81.9)<1e-6&&Math.abs(maxX-83.1)<1e-6);
  assert.ok(state.damagedFeatureIds.includes(part('hall-east')));
  checkSouth(map,scene,[82.5]);
}

function checkSouth(map,scene,passages) {
  const walk=walkingTest(map);
  const occluders=deriveVisionOccluders(map,scene,derived(scene),{floorId:ground});
  // 81.5 and 84.5 are the intact sides. 83.5 is repaired after the blast.
  for(const x of [81.5,82.5,83.5,84.5])for(const [a,b] of [[11.5,14.5],[14.5,11.5]]) {
    const from=pawn(x,a),to=pawn(x,b),open=passages.includes(x);
    assert.equal(inspectLineOfSight({from,to,occluders,metersPerUnit:1}).clear,open,'sight '+x);
    assert.equal(walk(scene,from,[x,b],true).valid,open,'passage '+x);
  }
}

async function traverse(gm,key,y) {
  const before=active(await gm.world()),{id,x,y:start,elevationMeters}=token(before,'tok-hero');
  await gm.apply({type:'token.movePath',payload:{sceneId:key.sceneId,tokenId:id,tokenIds:[id],
    method:'drag',movementMode:'walk',expectedOrigins:{[id]:{x,y:start,elevationMeters}},waypoints:[{x,y}]}});
  const after=active(await gm.world());
  assert.equal(after.id,key.sceneId);
  const hero=token(after,id);
  assert.deepEqual([hero.x,hero.y,hero.floorId],[80.5,y,ground]);
  assert.deepEqual(token(after,'tok-dummy'),token(before,'tok-dummy'));
}

test('P8 A29/A20 · 半修南墙后预览再炸，更新完好梯，双门进出同一户且另一团保持原样',
  {timeout:90_000},()=>withCardWorlds(async({activate,request,store})=>{
    await activate();
    const {part,base}=await editions(request);
    const create=name=>request('/api/manage/worlds',{name,ruleset:{id:pf1eRuleset.id,version:pf1eRuleset.version},
      mapPackage:{id:base.id,version:base.version}});
    const {id:worldId}=await create('青石街主团'),other=await create('同包独立团');
    const untouched=await store.readSnapshot(other.id);
    const host=await activate(worldId),{gm}=host;
    const key={worldId,sceneId:(await gm.world()).activeSceneId};
    const list=await design(host,{...key,kind:'list'});
    const original=await request(mapUrl(list.current));
    assert.equal(original.features.find(o=>o.id===part('gate')).interaction.locked,true);
    const characters=cardCharacters(key.sceneId);
    characters[1].payload.actor.system.health.max=30;
    characters[1].payload.actor.system.runtime.health.current=17;
    Object.assign(characters[2].payload.token,{x:80.5,y:14.5,floorId:ground});
    Object.assign(characters[3].payload.token,{x:78.5,y:9.5,floorId:ground});
    const open=featureId=>({type:'scene.featureState.patch',
      payload:{sceneId:key.sceneId,featureId,patch:{locked:false,open:true}}});
    await gm.apply(...characters,open(part('gate')),open('rear-door'));
    const south=part('hall-south');
    checkSouth(original,active(await gm.world()),[]);
    await edit(gm,request,key,'env-open-south',south,[81.9,12.4],[84.3,13.2]);
    checkSouth(original,active(await gm.world()),[82.5,83.5]);
    await edit(gm,request,key,'env-half-repair',south,[83.1,12.4],[84.3,13.2],'repair');
    checkSouth(original,active(await gm.world()),[82.5]);
    const input={...key,kind:'preview',scope:'stairs',current:list.current,
      source:list.sources.find(s=>s.version==='1.1.0')};
    const ready=await settledRevision(store,key);
    const ticket=await design(host,input);
    assert.equal(ticket.revision,ready);
    assert.equal(ticket.count,20);
    assert.ok(ticket.confirm);
    await edit(gm,request,key,'env-open-east',part('hall-east'),[84.4,8],[85.2,9.5]);
    const hit=await settledRevision(store,key);
    assert.ok(hit>ticket.revision);
    const refusal=await design(host,{...input,confirm:ticket.confirm},400);
    assert.match(refusal.message||refusal.error,/重新预览/);
    const before=await gm.world();
    assert.equal(health(before),17);
    assert.equal(active(before).mapPackage.version,base.version);
    assert.equal(active(before).mapDesign?.history?.length||0,0);
    assert.equal(active(before).sceneEvents.length,3);
    const preview=await design(host,input);
    assert.equal(preview.revision,hit);
    assert.equal(preview.count,20);
    assert.ok(preview.confirm&&preview.confirm!==ticket.confirm);
    const receipt=await design(host,{...input,confirm:preview.confirm});
    assert.equal(receipt.number,1);
    const after=await gm.world(),scene=active(after);
    assert.equal(health(after),17);
    assert.deepEqual(scene.tokens,active(before).tokens);
    assert.deepEqual(scene.featureStates,active(before).featureStates);
    assert.equal(scene.featureStates[part('gate')].locked,false);
    assert.equal(scene.featureStates[part('gate')].open,true);
    assert.deepEqual(scene.sceneEvents,active(before).sceneEvents);
    const map=await request(mapUrl(receipt.after));
    checkHouse(map,scene,part);
    // Leave the wounded guard inside while the other token enters from
    // the south, exits north and enters again through the north door.
    for(const y of [9.5,1.5,9.5]){
      await traverse(gm,key,y);
      await settledRevision(store,key);
    }
    const restarted=(await activate(worldId)).gm;
    const saved=await restarted.world();
    assert.equal(health(saved),17);
    assert.equal(active(saved).id,key.sceneId);
    assert.equal(token(active(saved),'tok-hero').y,9.5);
    assert.deepEqual(token(active(saved),'tok-dummy'),token(scene,'tok-dummy'));
    assert.deepEqual(active(saved).featureStates,scene.featureStates);
    assert.deepEqual(active(saved).sceneEvents,scene.sceneEvents);
    checkHouse(await request(mapUrl(active(saved).mapPackage)),active(saved),part);
    await traverse(restarted,key,14.5);
    assert.deepEqual(await store.readSnapshot(other.id),untouched);
    assert.deepEqual(await request(mapUrl(list.current)),original);
  },{seed:root=>({store:new ManagedWorldStore({root})})}));
