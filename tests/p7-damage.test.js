import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveSceneState, exportSave, undoLastSceneEvent } from '../src/engine/state.js';
import { createNavigationGrid, inspectDirectNavigationPath } from '../src/engine/navigation.js';
import { polygonBounds, pointInPolygon, polygonArea } from '../src/engine/geometry.js';
import { box } from '../src/engine/damage-space.js';
import { walkingRoute } from '../src/movement/support-route.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';
import { previewSceneArea, applyAreaTerrain } from '../src/scene/area-impact.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { projectDesignDamage } from '../src/scene/design-damage.js';
import { captureEnvironment, materializeEnvironment } from '../src/scene/environment-presets.js';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { walkingTest } from '../src/map-editor/inspection.js';

const floor='ground',upper='upper';
function feature(id,category,points,floorId=floor,meta={}) {
  return {id,name:id,category,floorId,layer:'L4',geometry:{type:'polygon',points},mode:'clip',
    destructible:{enabled:true,material:'stone'},capabilities:{destructible:true,
      navigation:{blocks:category==='wall',blockingHeightMeters:2.6,passableWhenDestroyed:true,damageCreatesPassage:true},
      vision:{occluder:category==='wall',blockingHeightMeters:2.6}},...meta};
}
const wall=(w=20,depth=1)=>feature('wall','wall',box(4,4,4+w,4+depth));
const plan=(...features)=>({id:'town',version:'1.0.0',width:280,height:36,metersPerUnit:1,
  floors:[{id:floor,baseElevationMeters:0},{id:upper,baseElevationMeters:3,floorSlab:{polygon:box(1,1,277,34)}}],
  features});
const scene=()=>({id:'city',sceneEvents:[],featureStates:{},tokens:[],lights:[],fields:[]});
const copy=a=>JSON.parse(JSON.stringify(a));
const read=s=>deriveSceneState(s.sceneEvents);
const cut=(s,map,points,id,mode='breach',floorId=floor,extra={})=>{
  const edit={version:4,mode,floorId,origin:{x:points[0][0],y:points[0][1]},shape:'polygon',points,
    ...(id?{scope:'one',featureId:id}:{}),...extra};
  const result=previewEnvironment(s,map,edit,'env-act-'+s.sceneEvents.length);
  assert.deepEqual(result.conflicts,[]);
  assert.ok(result.event);
  return {...s,sceneEvents:[...s.sceneEvents,copy(result.event)]};
};
const mend=(s,map,a,b,mode='breach')=>cut(s,map,box(4+a,3,4+b,6),'wall',mode);
function sync(s,old,map,options){
  const initial=copy(s);
  const result=projectDesignDamage(s,old,map,options);
  assert.deepEqual(s,initial);
  assert.deepEqual(result.conflicts,[]);
  assert.deepEqual(result.sceneEvents.map(e=>e.id),s.sceneEvents.map(e=>e.id));
  return copy({...s,sceneEvents:result.sceneEvents});
}
function spans(s,id='wall',axis='X',offset=4){
  return read(s).clipHits.filter(h=>h.featureId===id).map(h=>{
    const b=polygonBounds(h.polygon);
    return ['min','max'].map(k=>+(b[k+axis]-offset).toFixed(6));
  }).sort(([a],[b])=>a-b);
}
function probe(map,s,x){
  const derived=read(s),options={appState:{preferences:s},moverContext:{floorId:floor,movementMode:'walk',elevationMeters:0}};
  const grid=createNavigationGrid(map,derived,null,options),occluders=deriveVisionOccluders(map,s,derived,{floorId:floor});
  const a={x:x+4,y:2,elevationMeters:0},b={x:x+4,y:7,elevationMeters:0};
  return [[a,b],[b,a]].map(([from,to])=>[
    inspectDirectNavigationPath(grid,from,to,{diameterMeters:1}).valid,
    inspectLineOfSight({from,to,occluders,metersPerUnit:1}).clear]);
}

test('P7 A32: changing wall length, thickness, orientation and endpoints preserves metric width',()=>{
  const ten=plan(wall(10)),twenty=plan(wall(20,1.4));
  const start=mend(scene(),ten,4.6,5.4);
  const out=sync(start,ten,twenty);
  assert.deepEqual(spans(out),[[9.6,10.4]]);
  assert.deepEqual(spans(out,'wall','Y'),[[0,1.4]]);
  assert.deepEqual(probe(twenty,out,10),[[false,true],[false,true]]);
  assert.deepEqual(probe(twenty,out,5),[[false,false],[false,false]]);
  const off=mend(scene(),ten,2.6,3.4);
  const reverse=plan(feature('wall','wall',[[14,5],[4,5],[4,4],[14,4]]));
  assert.deepEqual(spans(sync(off,ten,reverse)),[[2.6,3.4]]);
  const rotate=plan(feature('wall','wall',[[8,4],[8,24],[7,24],[7,4]]));
  assert.deepEqual(spans(sync(off,ten,rotate),'wall','Y'),[[5.6,6.4]]);
  const reflected=plan(feature('wall','wall',[[24,4],[4,4],[4,5],[24,5]]));
  assert.deepEqual(spans(sync(off,ten,reflected)),[[13.6,14.4]]);
  const wide=sync(mend(scene(),ten,4.2,5.8),ten,twenty);
  assert.deepEqual(probe(twenty,wide,10),[[true,true],[true,true]]);
  assert.deepEqual(sync(out,twenty,twenty).sceneEvents,out.sceneEvents);
  assert.deepEqual(out.sceneEvents[0].areaSnapshot,start.sceneEvents[0].areaSnapshot);
  assert.deepEqual(out.sceneEvents[0].anchors[0].source.item,start.sceneEvents[0].precision.items[0]);
});

test('P7 A34–36: real repair quantity, save/reload, second blast, reversal and linear undo',()=>{
  const large=plan(wall()),small=plan(wall(5)),tiny=plan(wall(2));
  const old=mend(mend(scene(),large,7,9),large,11,13);
  const merged=sync(old,large,small);
  assert.deepEqual(spans(merged),[[1,4]]);
  assert.deepEqual(spans(sync(merged,small,large)),[[7,9],[11,13]]);
  const full=mend(merged,small,2,3,'repair');
  assert.deepEqual(spans(sync(full,small,large)),[[7,8],[12,13]]);
  const fixed=mend(merged,small,2.25,2.75,'repair');
  const work=s=>s.sceneEvents.flatMap(e=>(e.anchors||[]).flatMap(a=>a.work?[a.work]:[]));
  assert.equal(work(fixed)[0].areaMeters2,.5);
  assert.equal(work(fixed)[0].material,'stone');
  let s=fixed,map=small;
  for(const [length,expected] of [[4,[[.5,1.75],[2.25,3.5]]],[3,[[0,1.25],[1.75,3]]],
    [2.5,[[0,1],[1.5,2.5]]],[2,[[0,.75],[1.25,2]]],[.5,[]],[5,[[1,2.25],[2.75,4]]],
    [20,[[7,8.25],[11.75,13]]]]){
    const next=plan(wall(length));
    s=sync(s,map,next);
    map=next;
    assert.deepEqual(spans(s),expected);
    assert.deepEqual(work(s),work(fixed));
  }
  assert.deepEqual(probe(large,s,8.875),[[false,false],[false,false]]);
  assert.deepEqual(probe(large,s,11.125),[[false,false],[false,false]]);
  const saved=exportSave(s,large);
  assert.deepEqual(work(saved),work(fixed));
  const projected=sync({...s,sceneEvents:copy(saved.sceneEvents)},large,tiny);
  const struck=mend(projected,tiny,.75,1.25);
  assert.deepEqual(spans(struck),[[0,2]]);
  assert.deepEqual(read(struck).destroyedObjectIds,[]);
  assert.deepEqual(spans(sync(struck,tiny,small)),[[1,4]]);
  const back=sync(struck,tiny,large);
  assert.deepEqual(spans(back),[[7,8.25],[9.75,10.25],[11.75,13]]);
  assert.deepEqual(probe(large,back,10),[[false,true],[false,true]]);
  assert.deepEqual(probe(large,back,7.6),[[true,true],[true,true]]);
  assert.deepEqual(work(back),work(fixed));
  const one=undoLastSceneEvent(back),two=undoLastSceneEvent(one);
  assert.deepEqual(spans(one),[[7,8.25],[11.75,13]]);
  assert.deepEqual(spans(two),[[7,9],[11,13]]);
  assert.deepEqual(work(two),[]);
  assert.match(projectDesignDamage(fixed,small,plan(wall(.4))).conflicts[0].message,/补墙/);
  const door=feature('door','door',box(6.3,4,6.7,5),floor,{interaction:{hostFeatureId:'wall'}});
  assert.match(projectDesignDamage(fixed,small,plan(wall(5),door)).conflicts[0].message,/补墙与门窗/);
  const t={id:'guard',placement:'map',floorId:floor,x:5.6,y:4.5,diameterMeters:1};
  assert.equal(projectDesignDamage({...fixed,tokens:[t]},small,large).conflicts[0].tokenId,t.id);
});

function block(shift=0,count=20){
  const map=plan();
  map.portals=[];
  for(let i=1;i<=count;i++){
    const x=i*12+shift;
    map.features.push(feature('flight-'+i,'building',box(x-1,10,x+1,14)),
      feature('south-'+i,'wall',box(i*12-4,20,i*12+4,21)));
    map.portals.push({id:'link-'+i,kind:'floor',stair:true,stairFeatureId:'flight-'+i,floorId:floor,
      x,y:10,targetX:x,targetY:14,targetFloorId:upper,widthMeters:2,bidirectional:true});
  }
  return map;
}
function route(s,map,x,down=false) {
  const start={x,y:down?14:10,elevationMeters:down?3:0};
  return walkingRoute(map,read(s),start,[{x,y:down?10:14}],down?upper:floor,1).waypoints?.at(-1).floorId;
}
test('P7 A29/31: 20 flights, one broken, old landing breach and street wall stay put until separately repaired',()=>{
  const a=block(),b=block(3),c=block(5);
  let s=cut(scene(),a,box(82,8,86,16),'flight-7','remove');
  s=cut(s,a,box(83,13,85,15),null,'breach',upper,{slabs:true});
  s=cut(s,a,box(83,19,85,22),'south-7');
  const q=projectDesignDamage(s,a,b);
  assert.deepEqual(q.conflicts,[]);
  assert.deepEqual(q.changed.map(x=>x.id),['flight-7']);
  assert.deepEqual(q.preserved.map(x=>x.id),['south-7']);
  const moved=sync(s,a,b);
  for(let i=1;i<=20;i++){
    assert.equal(route(moved,b,i*12+3),i===7?floor:upper);
    assert.equal(route(moved,b,i*12+3,true),i===7?upper:floor);
    assert.equal(route(moved,b,i*12),floor);
  }
  assert.deepEqual(read(moved).floorSlabHits,read(s).floorSlabHits);
  assert.deepEqual(read(moved).destroyedObjectIds,['flight-7']);
  const again=sync(moved,b,c);
  const fixed=cut(again,c,box(87,9,91,15),'flight-7','repair',floor,{entire:true});
  assert.equal(route(fixed,c,89),upper);
  assert.equal(route(fixed,c,89,true),floor);
  assert.equal(route(fixed,c,87),floor);
  assert.deepEqual(read(fixed).floorSlabHits,read(s).floorSlabHits);
  assert.deepEqual(read(fixed).damagedFeatureIds,['south-7']);
  const lost=undoLastSceneEvent(fixed);
  assert.equal(route(lost,c,89),floor);
  assert.ok(projectDesignDamage(lost,c,a).conflicts.some(c=>c.id==='flight-7'&&/支撑/.test(c.message)));
  const patched=cut(fixed,c,box(82,12,86,16),null,'repair',upper,{slabs:true});
  assert.equal(route(sync(patched,c,a),a,84),upper);
});

test('P7: new landing occupancy, spell walls, split flights and independent failures are isolated',()=>{
  const a=block(0,2),b=block(3,2);
  const plain=scene();
  assert.deepEqual(projectDesignDamage(plain,a,b).conflicts,[]);
  const occupied={...plain,tokens:[{id:'guard',placement:'map',x:15,y:14,floorId:upper,elevationMeters:3,diameterMeters:1}]};
  const found=projectDesignDamage(occupied,a,b);
  assert.deepEqual(found.conflicts.map(c=>[c.id,c.tokenId]),[['flight-1','guard']]);
  assert.deepEqual(projectDesignDamage(occupied,b,b).conflicts,[]);
  const field={id:'stone',surface:'spell',kind:'stoneWall',floorId:floor,rings:[box(13,11,17,12)],
    base:0,height:3,blocksMovement:true,blocksVision:true,breakable:true};
  assert.deepEqual(projectDesignDamage({...plain,fields:[field]},a,b).conflicts.map(c=>c.id),['flight-1']);
  const broken=cut(plain,a,box(11,9,13,15),'flight-1','remove');
  const split=copy(b);
  split.features[0].id='new-stair';
  split.portals[0].stairFeatureId='new-stair';
  assert.ok(projectDesignDamage(broken,a,split).conflicts.some(c=>c.id==='flight-1'&&/拆分/.test(c.message)));
  const wrong=copy(b);
  wrong.portals[0].targetFloorId='other';
  assert.deepEqual(projectDesignDamage(broken,a,wrong).conflicts.map(c=>c.id),['flight-1']);
});

test('P7 A33: moving a slab and later trimming its hole keeps other owners and unbound apertures independent',()=>{
  const deck=(x=5)=>feature('deck','building',box(x,6,x+6,14),upper,{supportSurface:true});
  const neighbour=feature('neighbour','building',box(22,6,28,14),upper,{supportSurface:true});
  const a=plan(deck(),neighbour),b=plan(deck(13),neighbour);
  let s=cut(scene(),a,box(6,8,26,10),null,'breach',upper,{slabs:true});
  s=cut(s,a,box(7,7,8,11),'deck','repair',upper);
  s=cut(s,a,box(23,7,24,11),'neighbour','repair',upper);
  const at=(s,x)=>read(s).floorSlabHits.some(h=>pointInPolygon([x,9],h.polygon));
  const out=sync(s,a,b);
  for(const [x,want] of [[6.5,false],[14.5,true],[15.5,false],[16.5,true],[22.5,true],[23.5,false],[24.5,true]])
    assert.equal(at(out,x),want,String(x));
  const mended=cut(out,b,box(16,7,17,11),'deck','repair',upper);
  const back=sync(mended,b,a);
  assert.equal(at(back,8.5),false);
  assert.equal(at(back,9.5),true);
  assert.equal(at(back,23.5),false);
  assert.equal(at(undoLastSceneEvent(back),8.5),true);
});

test('P7: a physical spell hit is projected by its IDs without recasting the crater or affecting actors',()=>{
  const a=plan(wall(10)),b=plan(wall());
  const s=scene();
  const area={id:'blast',shape:'circle',origin:{x:9,y:4.5},radius:1.2,destructionEnabled:true,
    destructionVersion:2,destructionMode:'obliterate',destructionLayers:1,sourceFloorId:floor};
  applyAreaTerrain(s,a,previewSceneArea(s,a,area),{});
  const out=sync(s,a,b);
  assert.deepEqual(read(out).craterRegions,read(s).craterRegions);
  assert.equal(out.sceneEvents.length,1);
  assert.deepEqual(out.sceneEvents[0].areaSnapshot,s.sceneEvents[0].areaSnapshot);
  assert.equal(read(out).clipHits.length,1);
  assert.ok(Math.abs(polygonBounds(read(out).clipHits[0].polygon).minX-12.8)<1e-5);
  assert.ok(polygonArea(read(out).clipHits[0].polygon)>1);
  const legacy={...s,sceneEvents:[{type:'damage',id:'old',objectIds:['wall']}]};
  assert.deepEqual(projectDesignDamage(legacy,a,a).conflicts,[]);
  assert.match(projectDesignDamage(legacy,a,b).conflicts[0].message,/缺少/);
});

test('P7: a partly mended flight keeps its handedness through a second revision and a resaved opening',()=>{
  const a=block(0,1),b=block(3,1),c=block(5,1);
  let s=cut(scene(),a,box(10.9,11,11.6,13),'flight-1');
  s=cut(s,a,box(10.9,11.9,11.6,13.5),'flight-1','repair');
  const options={transforms:{'flight-1':{mirror:true}}};
  const first=sync(s,a,b,options);
  assert.deepEqual(spans(first,'flight-1','X',0),[[15.4,16]]);
  const second=sync(first,b,c);
  assert.deepEqual(spans(second,'flight-1','X',0),[[17.4,18]]);
  const third=sync(second,c,a,options);
  assert.deepEqual(spans(third,'flight-1','X',0),[[11,11.6]]);
  const opening=materializeEnvironment(captureEnvironment(s,a),a);
  assert.deepEqual(spans(sync(opening,a,b,{...options,skipChecks:true}),'flight-1','X',0),[[15.4,16]]);
});

test('P7 A29: the actual Frontier Tavern stair moves independently of the open south wall',async()=>{
  const {runtimeData:inn}=await buildStandardMapFromSource('maps/frontier-tavern-inn/1.1.0');
  const target=structuredClone(inn);
  const stairs=target.portals.find(s=>s.stair);
  stairs.x=stairs.targetX=11.7;
  const s=scene();
  const area={id:'impact',shape:'circle',origin:{x:12,y:19.1},radius:2.1,destructionEnabled:true,
    destructionVersion:2,destructionMode:'to_rubble',destructionLayers:1,sourceFloorId:'L4-2'};
  applyAreaTerrain(s,inn,previewSceneArea(s,inn,area),{});
  const out=sync(s,inn,target);
  assert.deepEqual(copy(out.sceneEvents),copy(s.sceneEvents));
  const walk=walkingTest(target);
  const to=(x,y,level,goal)=>walk(out,{id:'gm',actorId:'gm',placement:'map',floorId:'L4-'+level,
    x,y,elevationMeters:3*(level-1),diameterMeters:1},[x,goal]).destination?.floorId;
  assert.equal(to(11.7,11.4,1,13.5),'L4-2');
  assert.equal(to(11.7,13.5,2,11.4),'L4-1');
  assert.equal(to(10.2,11.4,1,13.5),'L4-1');
  assert.equal(to(12,16,2,22),'L4-1');
  assert.equal(to(15,16,2,22),undefined);
});

import {listSceneWindows,resolveWindowTraversal} from '../src/interaction/window-authority.js';

for(const route of ['one','area','combat'])test('A01 three windows / '+route,()=>{
  const opening=(x,level=floor)=>feature(level+x,'window',box(x-1,4,x+1,5),level,
    {mode:'object',interaction:{kind:'window',hostFeatureId:level===floor?'wall':'up'}});
  const map=plan(feature('wall','wall',box(0,4,20,5)),feature('up','wall',box(0,4,20,5),upper),
    opening(4),opening(10),opening(16),opening(10,upper),
    feature('parallel','wall',box(0,9,20,10)),
    feature('other','window',box(9,9,11,10),floor,{interaction:{kind:'window',hostFeatureId:'parallel'}}),
    feature('side-door','door',box(18,4,19,5),floor,{interaction:{kind:'door',hostFeatureId:'wall'}}));
  for(const f of map.features.filter(f=>f.category==='window')){
    f.capabilities.navigation.blocks=true;
    f.capabilities.vision.occluder=true;
    f.interaction.initialState={shuttered:true};
  }
  const windows=s=>listSceneWindows(s,map).map(w=>w.id);
  const original=scene(),all=windows(original);
  assert.equal(all.length,5);
  let s=copy(original);
  const region=box(7.5,3,12.5,6);
  if(route==='combat'){
    const area={id:'blast',shape:'circle',origin:{x:10,y:4.5},radius:2.5,destructionEnabled:true,
      damageFloorMode:'local',destructionVersion:2,destructionMode:'progressive',destructionLayers:1,sourceFloorId:floor};
    applyAreaTerrain(s,map,previewSceneArea(s,map,area),{});
  }else s=cut(s,map,region,route==='one'?'wall':null);
  assert.ok(read(s).clipHits.some(h=>h.featureId==='wall'));
  assert.deepEqual(probe(map,original,6),[[false,false],[false,false]]);
  assert.deepEqual(probe(map,s,6),[[true,true],[true,true]]);
  for(const x of [0,12])assert.deepEqual(probe(map,s,x),probe(map,original,x));
  assert.deepEqual(windows(copy(s)),['ground4','ground16','upper10','other']);
  assert(!unsupportedOpenings(map,read(s)).has('side-door'));
  assert.deepEqual(windows(original),all);
  assert.equal(resolveWindowTraversal({scene:s,mapPackage:map,feature:map.features[3],
    token:{id:'p',placement:'map',floorId:floor,x:10,y:5.6},source:{role:'gm'}}).valid,false);
  assert.deepEqual(windows(undoLastSceneEvent(s)),all);
  if(route==='one')assert.deepEqual(windows(cut(s,map,region,'wall','repair')),all);
});

import { unsupportedOpenings, openingIssues } from '../src/engine/opening-support.js';

test('opening supports: ambiguous frame, protected sill, direct and indirect damage, repair and replay',()=>{
  const win=feature('middle','window',box(9,4,11,5),floor,{interaction:{kind:'window',hostFeatureId:'wall'}});
  const map=plan(wall(),win,feature('parallel','wall',box(4,6,24,7)));
  const s=scene(),region=box(7.5,3,12.5,5.9);
  const preview=(state,points,extra={})=>previewEnvironment(state,map,{version:4,mode:'breach',floorId:floor,
    origin:{x:10,y:4},shape:'polygon',points,...extra},'env-next-'+state.sceneEvents.length);
  const one={scope:'one',featureId:'wall'};
  const edge=preview(s,box(8,3,9.4,5.5),one);
  assert.match(edge.warnings.join(' '),/middle.*待裁定/);
  assert.equal(s.sceneEvents.length,0);
  const keep=preview(s,region,{exclude:['middle']});
  assert.equal(unsupportedOpenings(map,deriveSceneState([keep.event])).size,0);
  const both=preview(s,region);
  assert.equal(both.featureIds.filter(id=>id==='middle').length,1);
  assert.match(both.warnings.join(' '),/middle.*直接/);
  const a=cut(s,map,region,'wall');
  assert.deepEqual([...unsupportedOpenings(map,read(a))],['middle']);
  const b=copy(cut(a,map,box(8,5.9,12,8),'parallel'));
  const fix=preview(b,region,{...one,mode:'repair'});
  assert.match(fix.warnings.join(' '),/middle.*恢复支撑/);
  const restored=copy({...b,sceneEvents:[...b.sceneEvents,fix.event]});
  assert.deepEqual(spans(restored,'parallel'),spans(b,'parallel'));
  assert.deepEqual(read(undoLastSceneEvent(restored)),read(b));
  assert.deepEqual(read(undoLastSceneEvent(b)),read(a));
  const broken=copy({...s,sceneEvents:[both.event]});
  const repair=preview(broken,region,{...one,mode:'repair'});
  assert.match(repair.warnings.join(' '),/不修复/);
  assert(deriveSceneState([...broken.sceneEvents,repair.event]).destroyedObjectIds.includes('middle'));
});

test('legacy opening diagnostics never attach an adjacent, missing or wrong-storey host',()=>{
  for(const [host,y,level] of [['wall',5,floor],['missing',4,floor],['wall',4,upper],[undefined,4,floor]]){
    const win=feature('old','window',box(9,y,11,y+1),level,{interaction:{kind:'window',hostFeatureId:host}});
    const map=copy(plan(wall(),win,feature('near','wall',box(4,y,24,y+1),level)));
    assert.equal(openingIssues(map).length,1);
    assert.equal(unsupportedOpenings(map,{destroyedObjectIds:['wall','near']}).size,0);
    assert.deepEqual(map.features[1].interaction.hostFeatureId,host);
  }
});

test('rotated long wall ledger: round-trip seam admits a metre walker only at the wide cut',()=>{
  const c=Math.cos(Math.PI/36),s=Math.sin(Math.PI/36);
  const w=(x,y)=>[3400+c*(x-27)-s*(y-10),2400+s*(x-27)+c*(y-10)];
  const rect=(x,y,X,Y)=>box(x,y,X,Y).map(([u,v])=>w(u,v));
  const m={...plan(feature('wall','wall',rect(21,14.1,33,15))),width:6000,height:5000};
  const testWalk=walkingTest(m);
  for(const width of [.6,2.4]){
    const broken=cut(scene(),m,rect(30.5-width/2,13.9,30.5+width/2,15.2),'wall');
    for(const [a,b] of [[13.3,16.3],[16.3,13.3]])for(const v of [30.5,32.6]){
      const [x,y]=w(v,a);
      assert.equal(testWalk(copy(broken),{id:'t',x,y,floorId:floor,elevationMeters:0,diameterMeters:1,placement:'map'},w(v,b)).valid,
        width===2.4&&v===30.5);
    }
  }
});
