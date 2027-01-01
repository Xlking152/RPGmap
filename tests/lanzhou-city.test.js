import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLazyTemplateInstanceScene, findExistingTemplateInstance, planTemplateInstanceExit,
  resolveRegionBundleTemplateScene, resolvePortalTargetScene} from '../src/engine/portals.js';

const parent={id:'block',bundleGroupId:'bundle',name:'坊',sceneKey:'street'};
const door={id:'south',kind:'scene',spawnMode:'lazy-template',instanceKey:'unit',templateSceneKey:'home',targetSpawnPointId:'hall',x:20,y:14};
const side={...door,id:'west',targetSpawnPointId:'porch',x:4,y:7};
const home={id:'home',spawnPoints:[{id:'hall',x:8,y:12},{id:'porch',x:3,y:6}]};
const build=(entry=door,peers=[door,side])=>buildLazyTemplateInstanceScene({
  world:{scenes:[parent]},sourceScene:parent,sourceMap:{portals:peers},portal:entry,templateMapPackage:home
});

test('两门从任一侧创建同户，按实际出口落点、记两处探索',()=>{
  for(const [a,b] of [[door,side],[side,door]]){
    const room=build(a),world={scenes:[parent,room]};
    const exit=room.dynamicPortals[1];
    assert.equal(findExistingTemplateInstance(world,parent,{...b,name:'改名'}),room);
    assert.deepEqual([exit.targetX,exit.targetY,exit.targetSceneId],[b.x,b.y,parent.id]);
    const result=planTemplateInstanceExit({world,leavingScene:room,exitId:exit.id});
    assert.deepEqual(result.exploredPortalIds,[a.id,b.id]);
    assert.equal(result.recycled,true);
  }
});
test('条件门、其他户、其他模板与无落点的门不能变成额外出口',()=>{
  for(const patch of [{doorId:'key'},{locked:true},{instanceKey:'next'},{templateSceneKey:'other'},{targetSpawnPointId:'missing'}]){
    assert.equal(build(door,[door,{...side,...patch}]).dynamicPortals.length,1);
  }
});
test('缺失同组场景或模板不借用旧版同名目标',()=>{
  const room=build(),other={...parent,bundleGroupId:'other'};
  const world={scenes:[parent,room],regionBundleTemplates:{bundle:{home}}};
  assert.equal(resolveRegionBundleTemplateScene(world,parent,door),home);
  assert.equal(resolveRegionBundleTemplateScene(world,other,door),null);
  assert.equal(resolvePortalTargetScene({world,sourceScene:other,portal:{targetSceneKey:'street'}}),null);
  assert.equal(findExistingTemplateInstance(world,other,door),null);
});
test('20 个同型住宅各存独立环境，保留改变且不改旧快照',()=>{
  const world={scenes:[parent]};
  const units=[];
  for(let i=0;i<20;i++){
    const portal={...door,id:'d'+i,instanceKey:'unit'+i};
    const room=build(portal);
    world.scenes.push(room);
    room.settings.defaultDoorInteractionRangeMeters=i+10;
    units.push(portal);
    if([2,4,20].includes(i+1))for(const [j,p] of units.entries()){
      const saved=JSON.parse(JSON.stringify(world));
      const r=findExistingTemplateInstance(saved,parent,p);
      assert.equal(r.settings.defaultDoorInteractionRangeMeters,j+10);
      assert.equal(planTemplateInstanceExit({world:saved,leavingScene:r}).recycled,false);
    }
  }
  const legacy=build();
  delete legacy.templateBaseline.environment;
  assert.ok(planTemplateInstanceExit({world,leavingScene:legacy}).recycled);
});
