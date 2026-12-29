import test from 'node:test';
import assert from 'node:assert/strict';
import { streetProject } from '../scripts/map-blueprints-sample.mjs';
import { newProject, rectangle } from '../src/map-editor/project.js';
import { draftMap, walkingTest } from '../src/map-editor/inspection.js';
import { deriveSceneState, undoLastSceneEvent } from '../src/engine/state.js';
import { polygonBounds } from '../src/engine/geometry.js';
import { walkingRoute } from '../src/movement/support-route.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { projectDesignDamage } from '../src/scene/design-damage.js';
import { previewSceneArea } from '../src/scene/area-impact.js';
import { deriveSceneLightSources, deriveVisionOccluders, inspectLineOfSight, resolveLightingAtPoint } from '../src/spatial/kernel.js';

const ground='L4-1';
const fresh=()=>({id:'home',sceneEvents:[],featureStates:{},tokens:[],lights:[],fields:[]});
const derive=scene=>deriveSceneState(scene.sceneEvents);
const pawn=(id,x,y,floorId=ground)=>({id,actorId:id,placement:'map',floorId,x,y,
  elevationMeters:floorId===ground?0:3,diameterMeters:1});

function edit(scene,map,featureId,a,b,mode='breach',floorId=ground,entire=false) {
  const action={version:4,mode,scope:'one',featureId,floorId,entire,
    shape:'polygon',origin:{x:a[0],y:a[1]},points:rectangle(a,b)};
  return applyEdit(scene,map,action);
}

function applyEdit(scene,map,action) {
  const preview=previewEnvironment(scene,map,action,'env-act-'+scene.sceneEvents.length);
  assert.deepEqual(preview.conflicts,[]);
  assert.ok(preview.event,JSON.stringify(action));
  return {...scene,sceneEvents:[...scene.sceneEvents,preview.event]};
}

function migrate(scene,from,to) {
  const result=projectDesignDamage(scene,from,to);
  assert.deepEqual(result.conflicts,[]);
  assert.deepEqual(result.sceneEvents.map(e=>e.id),scene.sceneEvents.map(e=>e.id));
  return {...scene,sceneEvents:JSON.parse(JSON.stringify(result.sceneEvents))};
}

// Keep both hands of the ray aligned. A 1 m walker can be blocked even
// when the lamp, the viewer and a non-destructive area attack all get through.
function checkAperture(scene,map,x,passes,walks) {
  const occluders=deriveVisionOccluders(map,scene,derive(scene),{floorId:ground});
  const walk=walkingTest(map);
  for(const [start,end] of [[7.5,12.5],[12.5,7.5]]) {
    const from={...pawn('source',x,start),light:{enabled:true,rangeMeters:12,elevationOffsetMeters:1}};
    const to=pawn('target',x,end);
    const context={...scene,tokens:[from,to]};
    const lights=deriveSceneLightSources(map,context,{floorId:ground});
    assert.equal(lights.length,1);
    const options={occluders,metersPerUnit:map.metersPerUnit};
    assert.equal(inspectLineOfSight({from,to,...options}).clear,passes);
    const light=resolveLightingAtPoint({...to,elevationMeters:1},'dark',lights,options);
    assert.equal(light.source,passes?'light':'ambient');
    assert.equal(light.contribution>0,passes);
    const area={id:'burst',shape:'circle',origin:{x,y:start},radius:6,destructionEnabled:false};
    const impact=previewSceneArea(context,map,area,ground);
    assert.deepEqual(impact.targetIds,passes?['source','target']:['source']);
    assert.equal(impact.event,null);
    if(walks!==undefined)assert.equal(walk(scene,from,[x,end],true).valid,walks);
  }
}

test('P8 A32 · 洞心随墙长更新，实宽决定通行，照明和范围攻击只穿过当前缺口',async()=>{
  const project={...newProject(),grid:{cols:30,rows:20,meters:1}};
  const map=(length,version)=>draftMap({...project,version,objects:[
    {id:'wall',kind:'wall',material:'brick',thickness:1,start:[3.5,10],end:[3.5+length,10]},
  ]});
  const ten=await map(10,'1.0.0'),twenty=await map(20,'1.1.0');
  for(const [fraction,width] of [[.5,.8],[.3,.8],[.5,1.6]]) {
    const before=3.5+10*fraction, after=3.5+20*fraction;
    const cut=edit(fresh(),ten,'wall',[before-width/2,9],[before+width/2,11]);
    checkAperture(cut,ten,before,true,width>1);
    const changed=migrate(cut,ten,twenty);
    const {clipHits}=derive(changed);
    assert.equal(clipHits.length,1);
    const {minX,maxX}=polygonBounds(clipHits[0].polygon);
    assert.ok(Math.abs((minX+maxX)/2-after)<1e-6);
    assert.ok(Math.abs(maxX-minX-width)<1e-6);
    checkAperture(changed,twenty,after,true,width>1);
    checkAperture(changed,twenty,before,false,false);
    // Sub-cell rays just outside the aperture would pass if its width doubled.
    for(const sign of [-1,1])checkAperture(changed,twenty,after+sign*(width/2+.1),false);
    const back=migrate(changed,twenty,ten);
    checkAperture(back,ten,before,true,width>1);
    // The 50% coordinate on the long wall coincides with the short wall's tip.
    // Keep the control ray inside the solid rather than testing edge grazing.
    checkAperture(back,ten,Math.min(after,12.5),false,false);
  }
});

test('P8 A31 · 移位后梯身、两处平台和南墙分别修复，整栋修复与撤销不复活旧梯',async()=>{
  const project=streetProject(),original=await draftMap(project);
  const stairs=project.objects.find(o=>o.id==='stairs');
  stairs.start[0]=stairs.end[0]=8.5;
  const map=await draftMap({...project,version:'1.1.0'});
  const walk=walkingTest(map);
  const check=(scene,usable)=>{
    for(const x of [8.5,10.5]) {
      const up=pawn('probe',x,10.5), down=pawn('probe',x,6.5,'upper');
      const connected=usable&&x===8.5;
      assert.equal(walk(scene,up,[x,6.5]).destination?.floorId,connected?'upper':ground);
      // Dropping through a hole is not a descent by stairs. Start a full cell
      // before the upper landing so the walker always begins on a solid slab.
      const high={...down,y:5.5};
      const route=walkingRoute(map,derive(scene),high,[{x,y:10.5}],'upper',1);
      assert.equal(route.stairLanding,connected);
      if(connected)assert.equal(walk(scene,down,[x,10.5]).destination?.floorId,ground);
    }
  };
  const slab=(scene,layout,x,mode='breach')=>
    edit(scene,layout,'loft',[x-.7,5.8],[x+.7,7.2],mode,'upper');
  const staircase=edit(fresh(),original,'stairs',[9,6],[12,11],'remove');
  const oldPlatform=slab(staircase,original,10.5);
  const damaged=edit(oldPlatform,original,'hall-south',[10.5,12.4],[12,13.2]);
  const blocked=projectDesignDamage(slab(damaged,original,8.5),original,map);
  assert.ok(blocked.conflicts.some(c=>c.id==='stairs'&&/支撑/.test(c.message)));
  const moved=migrate(damaged,original,map);
  assert.deepEqual(derive(moved).destroyedObjectIds,['stairs']);
  assert.deepEqual(derive(moved).floorSlabHits,derive(damaged).floorSlabHits);
  check(moved,false);

  // A landing that was already missing prevents a move to this position.
  // Blast it after moving the broken stairs to exercise independent repairs.
  const unsupported=slab(moved,map,8.5);
  const body=edit(unsupported,map,'stairs',[7,6],[10,11],'repair',ground,true);
  assert.deepEqual(derive(body).destroyedObjectIds,[]);
  assert.deepEqual(derive(body).floorSlabHits,derive(unsupported).floorSlabHits);
  check(body,false);
  const fixed=slab(body,map,8.5,'repair');
  check(fixed,true);
  assert.deepEqual(derive(fixed).floorSlabHits,derive(moved).floorSlabHits);
  assert.ok(derive(fixed).damagedFeatureIds.includes('hall-south'));
  const undoSlab=undoLastSceneEvent(fixed);
  check(undoSlab,false);
  assert.deepEqual(derive(undoLastSceneEvent(undoSlab)),derive(unsupported));

  const whole=applyEdit(unsupported,map,{version:4,mode:'repair',scope:'building',
    floorId:ground,origin:{x:8.5,y:8.5}});
  assert.deepEqual(derive(whole).floorSlabHits,[]);
  assert.deepEqual(derive(whole).damagedFeatureIds,[]);
  assert.deepEqual(derive(whole).destroyedObjectIds,[]);
  check(whole,true);
  assert.deepEqual(derive(undoLastSceneEvent(whole)),derive(unsupported));

  const holeOnly=slab(fresh(),map,8.5);
  assert.deepEqual(derive(holeOnly).destroyedObjectIds,[]);
  check(holeOnly,false);
  check(slab(holeOnly,map,8.5,'repair'),true);
});
