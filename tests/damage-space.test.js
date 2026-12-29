import test from 'node:test';
import assert from 'node:assert/strict';
import { addDamage, box, clip, createDamageLedger, cropDamage, damageFrame, locateDamage,
  mendDamage, merge, simpleRings, cut } from '../src/engine/damage-space.js';
import { pointInPolygon, polygonArea, polygonBounds } from '../src/engine/geometry.js';
import { createNavigationGrid, inspectDirectNavigationPath } from '../src/engine/navigation.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';
import { deriveSceneState } from '../src/engine/state.js';

const wall = w => box(0,0,w,1);
const frame = w => damageFrame(wall(w),1,{axis:[[0,0],[w,0]]});
const project = (ledger,w,options) => locateDamage(frame(w),ledger,wall(w),options);
const spans = (projection,axis='X') => projection.regions.map(r => {
  const b=polygonBounds(r);
  return [b['min'+axis],b['max'+axis]];
}).sort((a,b)=>a[0]-b[0]);
const holes = (ledger,w) => spans(project(ledger,w));
const hit = (ledger,w,x,width,id) => addDamage(frame(w),ledger,wall(w),box(x-width/2,-1,x+width/2,2),id);
const pair = () => hit(hit(createDamageLedger(),20,8,2,'A'),20,12,2,'B');
const mend = (ledger=pair(),patch=box(2.25,0,2.75,1)) => mendDamage(frame(5),ledger,wall(5),patch);
const reload = state => JSON.parse(JSON.stringify(state));

// Run the moved opening through the same collision and sight kernels as a
// hand-marked wall on an imported map. Test both travel directions.
function passage(ledger,w) {
  const floorId='L4-1';
  const map={width:40,height:30,metersPerUnit:1,floors:[{id:floorId,baseElevationMeters:0}],features:[]};
  const points=box(5,9,w+5,10);
  const shape={id:'wall',kind:'wall',points:points.slice(0,-1),blockingHeightMeters:3,floorId};
  const rings=locateDamage(damageFrame(points),ledger,points).regions;
  const item={id:shape.id,shape:true,shapeIds:[shape.id],floorId,rings};
  const state=deriveSceneState([{id:'event',type:'damage',precision:{version:1,items:[item]}}]);
  const preferences={occlusionShapes:[shape]};
  const grid=createNavigationGrid(map,state,null,{appState:{preferences},moverContext:{movementMode:'walk',floorId,elevationMeters:0}});
  const occluders=deriveVisionOccluders(map,preferences,state,{floorId});
  return (x,mayWalk,maySee)=>{
    for(const [a,b] of [[6,13],[13,6]]){
      const p=y=>({x:x+5,y,elevationMeters:0});
      const walk=inspectDirectNavigationPath(grid,p(a),p(b)).valid;
      const sight=inspectLineOfSight({from:p(a),to:p(b),occluders,metersPerUnit:1}).clear;
      assert.deepEqual([walk,sight],[mayWalk,maySee],'at '+x+' m from '+a);
    }
  };
}

test('A32: anchors follow both axes, preserve physical clearance and keep order under endpoint reversal',()=>{
  const first=hit(createDamageLedger(),10,5,.8,'A');
  assert.deepEqual(holes(first,10),[[4.6,5.4]]);
  assert.deepEqual(holes(first,20),[[9.6,10.4]]);
  const other=hit(createDamageLedger(),10,3,.8,'B');
  assert.deepEqual(holes(other,20),[[5.6,6.4]]);
  const resized=(outline,ledger=first,opts={},scale=1,loc={})=>locateDamage(damageFrame(outline,scale,opts),ledger,outline,loc);
  assert.deepEqual(spans(resized(box(-2,0,10,1))),[[3.6,4.4]]);
  assert.deepEqual(spans(resized(box(-5,0,15,1))),[[4.6,5.4]]);
  assert.deepEqual(spans(resized(box(-1,0,0,20),other,{axis:[[0,0],[0,20]]}),'Y'),[[5.6,6.4]]);
  assert.deepEqual(spans(resized(wall(10),other,{axis:[[10,0],[0,0]]},1,{reverse:true})),[[2.6,3.4]]);
  assert.deepEqual(spans(resized(box(0,0,40,1),first,{},.5)),[[19.2,20.8]]);
  assert.deepEqual(spans(resized(box(0,0,20,2)), 'Y'),[[0,2]]);
  assert.throws(()=>damageFrame(wall(2),1,{axis:[[0,0],[0,0]]}),/长度/);
  const floor=box(0,0,10,8),larger=box(0,0,20,12);
  const dent=addDamage(damageFrame(floor),createDamageLedger(),floor,box(2,1,4,3),'floor');
  const mirrored=resized(larger,dent,{mirror:true});
  assert.deepEqual(spans(mirrored),[[5,7]]);
  assert.deepEqual(spans(mirrored,'Y'),[[8,10]]);
  const through=passage(first,20);
  through(10,false,true);
  through(5,false,false);
  passage(hit(createDamageLedger(),10,5,1.6,'C'),20)(10,true,true);
});

test('A33: a half repair retains the original centre, explicit crops retain coordinates and splits do not duplicate damage',()=>{
  const one=hit(createDamageLedger(),10,5,.8,'A');
  const partial=mendDamage(frame(10),one,wall(10),box(4,0,5,1));
  assert.ok(Math.abs(partial.area-.4)<1e-8);
  assert.deepEqual(holes(reload(partial.ledger),20),[[10,10.4]]);
  const extend=cropDamage(frame(10),one,frame(20),wall(10));
  assert.deepEqual(holes(extend,20),[[4.6,5.4]]);
  const left=wall(5),right=box(5,0,10,1);
  const halves=[left,right].map(host=>cropDamage(frame(10),one,damageFrame(host),host));
  assert.deepEqual(holes(halves[0],5),[[4.6,5]]);
  const merged=merge([left,right].map((host,i)=>locateDamage(damageFrame(host),halves[i],host).geometry));
  assert.deepEqual(merged,project(one,10).geometry);
  assert.equal(halves[0].parts[0].key,halves[1].parts[0].key);
  assert.deepEqual(holes(cropDamage(frame(10),one,frame(3),wall(3)),3),[]);
  const donut=cut(wall(10),box(2,.1,8,.8));
  assert.ok(Math.abs(polygonArea(merge(simpleRings(donut)))-5.8)<1e-8);
  assert.ok(!pointInPolygon({x:5,y:.5},merge(simpleRings(donut))));
});

test('A34: overlapping wall damage has one repair bill, retains two openings without slivers and handles a third source',()=>{
  const records=pair();
  assert.deepEqual(holes(records,5),[[1,4]]);
  assert.deepEqual(holes(records,20),[[7,9],[11,13]]);
  const partial=mend(records,box(1,0,1.5,1));
  assert.deepEqual(holes(partial.ledger,20),[[7.5,9],[11,13]]);
  const full=mend(records,box(2,0,3,1));
  assert.equal(full.area,1);
  assert.deepEqual(holes(full.ledger,20),[[7,8],[12,13]]);
  const {area,ledger}=mend(records);
  assert.equal(area,.5);
  assert.deepEqual(holes(ledger,5),[[1,2.25],[2.75,4]]);
  assert.deepEqual(holes(ledger,10),[[3,4.25],[5.75,7]]);
  assert.deepEqual(holes(ledger,20),[[7,8.25],[11.75,13]]);
  assert.equal(mend(ledger).area,0);
  const check=passage(ledger,20);
  for(const x of [8.875,11.125])check(x,false,false);
  for(const x of [7.6,12.4])check(x,true,true);
  const third=mend(hit(records,20,10,1,'third'));
  assert.equal(third.area,.5);
  assert.deepEqual(holes(third.ledger,5),holes(ledger,5));
  assert.deepEqual(holes(third.ledger,20),holes(ledger,20));
  const half=mend(records,box(2.25,0,2.75,.5));
  assert.equal(half.area,.25);
  const surface=project(half.ledger,5);
  assert.ok(pointInPolygon({x:2.5,y:.75},surface.geometry));
  assert.ok(!pointInPolygon({x:2.5,y:.25},surface.geometry));
  assert.equal(half.ledger.seams[0].partial,true);
  for(const w of [4,3,2,.5,5]){
    const projection=project(reload(half.ledger),w);
    assert.equal(projection.conflicts.length,0);
    assert.ok(pointInPolygon({x:w/2,y:.75},projection.geometry));
    assert.ok(!pointInPolygon({x:w/2,y:.25},projection.geometry));
    assert.equal(polygonArea(clip(projection.geometry,box(w/2-.25,0,w/2+.25,.5))),0);
  }
  const grown=project(half.ledger,20);
  assert.ok(!pointInPolygon({x:8.875,y:.25},grown.geometry));
  assert.ok(pointInPolygon({x:8.875,y:.75},grown.geometry));
  const recent=hit(half.ledger,2,1,.2,'new');
  assert.ok(pointInPolygon({x:1,y:.25},project(recent,2).geometry));
  assert.ok(!pointInPolygon({x:1.18,y:.25},project(recent,2).geometry));
});

test('A35: shortening reserves actual repaired material, clips transiently and exposes conflicts',()=>{
  const ledger=mend().ledger;
  const original=reload(ledger);
  for(let count=0;count<3;count++){
    for(const [w,expect] of [[5,[[1,2.25],[2.75,4]]],[4,[[.5,1.75],[2.25,3.5]]],[3,[[0,1.25],[1.75,3]]],
      [2.5,[[0,1],[1.5,2.5]]],[2,[[0,.75],[1.25,2]]],[.5,[]],[20,[[7,8.25],[11.75,13]]]]){
      assert.deepEqual(holes(ledger,w),expect);
      assert.deepEqual(project(ledger,w).conflicts,[]);
    }
  }
  assert.deepEqual(ledger,original);
  assert.match(project(ledger,.3).conflicts[0],/范围/);
  assert.match(project(ledger,2,{obstacles:[box(.9,0,1.1,.5)]}).conflicts[0],/冲突/);
  assert.deepEqual(holes(pair(),2),[[0,2]]);
  const offset=mend(pair(),box(2.1,0,2.5,1));
  assert.deepEqual(holes(offset.ledger,2),[[0,.72],[1.12,2]]);
  const narrow=hit(ledger,2,1,.2,'new');
  assert.deepEqual(holes(narrow,2),[[0,.75],[.9,1.1],[1.25,2]]);
  assert.deepEqual(holes(reload(narrow),20),[[7,8.25],[9.9,10.1],[11.75,13]]);
});

test('A36: destroying the seam is a third local hit, not a permanent deletion or an undo of repairs',()=>{
  const before=pair(),repaired=mend(before).ledger;
  const reopened=hit(repaired,2,1,.5,'C');
  assert.equal(reopened.parts.length,3);
  assert.equal(reopened.seams.length,0);
  assert.deepEqual(holes(reopened,2),[[0,2]]);
  assert.deepEqual(holes(reopened,5),[[1,4]]);
  assert.deepEqual(holes(reopened,10),[[3,4.25],[4.75,5.25],[5.75,7]]);
  assert.deepEqual(holes(reload(reopened),20),[[7,8.25],[9.75,10.25],[11.75,13]]);
  passage(reopened,20)(10,false,true);
  assert.deepEqual(holes(repaired,20),[[7,8.25],[11.75,13]]);
  assert.deepEqual(holes(before,20),[[7,9],[11,13]]);
  assert.equal(polygonArea(clip(project(repaired,2).geometry,box(.75,0,1.25,1))),0);
});
