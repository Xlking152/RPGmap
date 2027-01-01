import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calibratedGrid, gridCenter, gridFootprintFits } from '../src/engine/tactical-grid.js';
import { newProject, validateProject } from '../src/map-editor/project.js';
import { alignOpening } from '../src/map-editor/openings.js';
import { snapPoint } from '../src/map-editor/brush.js';
import { inspectEditorImage } from '../src/map-editor/image-source.js';
import { onMap, onImage } from '../src/map-editor/calibration.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { inspectActorTokenPlacement } from '../src/token/placement.js';
import { assembleStandardMap } from '../src/map-package/standard-assembly.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { allocateSpawnSlots, inspectLineOfSight } from '../src/spatial/kernel.js';

const at=([x,y])=>({x,y});
const near=(v,w,eps=1e-6)=>assert.ok(Math.abs(v-w)<eps,v+' vs '+w);
const empty={id:'p8-grid',version:'1.0.0',width:40,height:40,metersPerUnit:1,gridSizeMeters:1.5,
  gridMode:'tactical',gridSnap:'cell',features:[]};

function visit(map,start,route,options={}) {
  const {floorId='L4-1',diameterMeters=1,sizeProfileVersion,featureStates={},...overrides}=options;
  const token={id:'a',actorId:'hero',placement:'map',...at(start),diameterMeters,sizeProfileVersion,floorId,
    elevationMeters:map.floors?.find(f=>f.id===floorId)?.baseElevationMeters||0};
  const scene={id:'test',mapPackage:{id:map.id,version:map.version},tokens:[token],featureStates,sceneEvents:[]};
  const world={activeSceneId:scene.id,scenes:[scene],actors:[]};
  return createMovementAuthority(()=>map)({state:{preferences:{worldV2:world}},world,scene,token,
    origin:token,waypoints:route.map(at),capabilities:{canMove:true},checkLanding:true,includeSegments:true,...overrides});
}

test('P8 cell destinations use the footprint, not screen zoom or distance units. Bends keep metric costs',()=>{
  for(const m of [1.5,2])for(const metersPerUnit of [1,0.5]){
    const map={...empty,gridSizeMeters:m,metersPerUnit};
    const p=(x,y)=>[(x+.5)*m/metersPerUnit,(y+.5)*m/metersPerUnit];
    const a=p(1,1),b=p(4,5);
    for(const [route,cost] of [[[b],5],[[p(4,1),b],7],[[p(2,2)],Math.SQRT2]]){
      const result=visit(map,a,route);
      assert.equal(result.valid,true,JSON.stringify(result));
      near(result.costMeters,cost*m);
      near(result.segments.reduce((n,s)=>n+s.distanceMeters,0),cost*m);
    }
    const precise=[a[0]+.25,a[1]];
    assert.equal(visit(map,a,[precise]).code,'movement_grid_misaligned');
    assert.equal(visit(map,a,[],{operationType:'token.move',destination:{placement:'map',...at(precise)}}).code,'movement_grid_misaligned');
    for(const operationType of ['token.reposition','token.forcedMove','token.undoMove'])
      assert.ok(visit(map,a,[],{operationType,destination:{placement:'map',...at(precise)}}).valid,operationType);
    assert.ok(visit({...map,gridSnap:undefined},a,[precise]).valid);
    assert.ok(visit(map,a,[precise],{checkLanding:false}).valid);
    near(visit(map,precise,[b]).costMeters,Math.hypot(b[0]-precise[0],b[1]-precise[1])*metersPerUnit);
  }
  const big={diameterMeters:5};
  assert.ok(visit(empty,[9,9],[[12,12]],big).valid); // four by four
  assert.equal(visit(empty,[9,9],[[12.75,12.75]],big).code,'movement_grid_misaligned');
  assert.ok(visit({...empty,gridSizeMeters:2},[9,9],[[13,13]],big).valid); // three by three
  const skew={...empty,gridRotationDeg:27,gridOrigin:[-1,.07]};
  const {x,y}=gridCenter({x:15,y:12},calibratedGrid(skew));
  assert.ok(visit(skew,[8.3,7.4],[[x,y]]).valid);
  assert.equal(visit(skew,[8.3,7.4],[[x+.02,y]]).code,'movement_grid_misaligned');
  assert.equal(visit(empty,[32.25,11.25],[[39.75,11.25]]).code,'movement_out_of_bounds');
  assert.equal(visit({...empty,gridSizeMeters:0},[9,9],[[12,12]]).code,'movement_grid_invalid');
});

test('P8 rotated spawn slots retain enough precision for a formation move. Spawn, placement and walking exclude partial edge cells',()=>{
  const map={...empty,gridRotationDeg:31,gridOrigin:[.116,.118]};
  const slots=allocateSpawnSlots(map,{}, {x:15,y:12,radiusMeters:5},6);
  assert.equal(slots.length,6);
  const grid=calibratedGrid(map);
  const [first]=slots;
  const to=gridCenter({x:21,y:16},grid);
  for(const {x,y} of slots){
    const point=gridCenter({x,y},grid);
    near(point.x,x,2e-6);
    near(point.y,y,2e-6);
    const result=visit(map,[x,y],[[to.x+x-first.x,to.y+y-first.y]]);
    assert.ok(result.valid,JSON.stringify(result));
  }
  const edge={...empty,width:40.31},p={x:39.75,y:11.25};
  assert.equal(allocateSpawnSlots(edge,{}, {...p,radiusMeters:.2},1).length,0);
  assert.equal(inspectActorTokenPlacement({mapPackage:edge},p).inspection.code,'movement_out_of_bounds');
  assert.equal(visit(edge,[32.25,11.25],[[p.x,p.y]]).code,'movement_out_of_bounds');
  const full={...edge,width:40.5};
  assert.ok(inspectActorTokenPlacement({mapPackage:full},p).valid);
  assert.ok(visit(full,[32.25,11.25],[[p.x,p.y]]).valid);
});

test('P8 invalid calibration fails during archive import only when cell movement is requested',()=>{
  for(const item of [{gridSizeMeters:0},{gridOrigin:[0]},{gridRotationDeg:'none'},{metersPerUnit:-1},{gridMode:'free'}]){
    const data={...createMinimalReferencePackage(),gridMode:'tactical',gridSizeMeters:2,gridSnap:'cell',...item};
    assert.throws(()=>inspectMapArchive(buildMapArchive({data})),{code:'map_archive_grid_invalid'});
    delete data.gridSnap;
    if(!('metersPerUnit' in item))assert.ok(inspectMapArchive(buildMapArchive({data})).data);
  }
});

test('P8 a working stair permits its exact transition. A blocked, missed or unrelated stair cannot grant free placement',()=>{
  const stair={id:'stair',kind:'floor',floorId:'L4-1',targetFloorId:'L4-2',x:7,y:6,targetX:7,targetY:9,
    widthMeters:2.5,bidirectional:true,stair:true};
  const map={...empty,floors:[{id:'L4-1',floorIndex:0,baseElevationMeters:0},{id:'L4-2',floorIndex:1,baseElevationMeters:3}],
    portals:[stair]};
  const up=visit(map,[7,6],[[7,9]]);
  assert.equal(up.supportedRoute?.at(-1).floorId,'L4-2',JSON.stringify(up));
  assert.equal(visit(map,[7,9],[[7,6]],{floorId:'L4-2'}).supportedRoute.at(-1).floorId,'L4-1');
  for(const [start,goal] of [[[7,6],[7,9.1]],[[6,9],[7,9]],[[7,6],[7,8]]])
    assert.equal(visit(map,start,[goal]).code,'movement_grid_misaligned');
  assert.equal(visit({...map,portals:[{...stair,locked:true}]},[7,6],[[7,9]]).code,'movement_grid_misaligned');
});

test('P8 refine by one source pixel, reload project and inspect the same geometry after export',async()=>{
  const asset=inspectEditorImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><path d="M128 513H896" stroke="#333"/></svg>')).asset;
  for(const meters of [1.5,2]){
    const layer={id:'trace',scope:'outside',assetId:asset.id,locked:true,unit:meters/128,angle:0,x:0,y:0};
    const point=x=>snapPoint(onMap(layer,[x,512.8]),{pixel:true,layer,step:meters});
    const wall={id:'stone',kind:'wall',start:point(128),end:point(896),thickness:.25,material:'stone',look:'trace',backdrop:layer.id};
    const p=JSON.parse(JSON.stringify({...newProject(),grid:{cols:24,rows:16,meters},images:[{...asset,label:'平面图'}],
      backgrounds:[layer],objects:[wall]}));
    validateProject(p);
    near(onImage(p.backgrounds[0],p.objects[0].start)[1],513,.0001);
    const data=inspectMapArchive(await buildProjectArchive(p)).data;
    const feature=data.features.find(f=>f.id===wall.id);
    // The standard package quantizes metres to millimetres. The line stays
    // within 0.05 source pixel of row 513, distinctly off the previous row.
    near(feature.center[1],513*layer.unit,.000501);
    near(feature.center[1]/layer.unit,513,.05);
    assert.equal(data.gridSnap,'cell');
  }
});

test('P8 the three original inn openings and the corridor grid are independent. Check both directions and jambs',async()=>{
  const root=new URL('../maps/frontier-tavern-inn/1.1.0/',import.meta.url);
  const source=JSON.parse(await readFile(new URL('map-source.json',root),'utf8'));
  const assetIndex=JSON.parse(await readFile(new URL('../素材库/资源索引.json',import.meta.url),'utf8'));
  const files={exists:()=>true,load:async file=>file,readBaked:file=>readFile(new URL(file,root))};
  const corridor=s=>s.L4.find(o=>o.id==='tavern-2f-corridor-north-wall');
  const host=corridor(source);
  const wall={kind:'wall',id:host.id,start:[host.x,host.y+host.height/2],end:[host.x+host.width,host.y+host.height/2],thickness:host.height};
  const doors=host.doors.map(o=>({kind:'door',wallId:host.id,id:o.id,width:o.width,offset:o.x+o.width/2-host.x}));
  const grid={cols:source.gridCols,rows:source.gridRows,meters:source.gridSizeMeters};
  const project={grid,objects:[wall,...doors]};
  const offsets=doors.map(o=>alignOpening(project,wall,o));
  assert.deepEqual(offsets.map(o=>o.shift),[.15,.35,.35]);
  for(const adjusted of [[],[1],[0,1,2]]){
    const data=structuredClone(source);
    for(const i of adjusted)corridor(data).doors[i].x+=offsets[i].shift;
    const built=await assembleStandardMap(data,{assetIndex,files});
    const map=prepareMapPackage({...built.data,svg:built.svg,gridMode:'tactical',gridSnap:'cell'});
    for(const [i,{id}] of doors.entries()){
      const feature=map.features.find(f=>f.id===id);
      const center=[12.6,18.4,24.4][i]+(adjusted.includes(i)?offsets[i].shift:0);
      near(feature.center[0],center);
      assert.notEqual(feature.interaction.closedAsset,feature.interaction.openAsset);
      const x=[12.75,18.75,24.75][i];
      for(const open of [true,false])for(const [a,b] of [[12.75,11.25],[11.25,12.75]]){
        const floorId='L4-2',featureStates={[id]:{open}},opts={floorId,featureStates};
        const direct=visit(map,[x,a],[[x,b]],opts);
        assert.equal(direct.valid,open&&(i===0||adjusted.includes(i)),id+' '+JSON.stringify(direct));
        if(direct.valid)near(direct.costMeters,1.5);
        if(open&&!adjusted.includes(i)){
          const bent=visit(map,[x,a],[[center,12],[x,b]],opts);
          assert.ok(bent.valid,id+' '+JSON.stringify(bent));
          near(bent.costMeters,i===0?1.53:1.655,.0005);
        }
        const {occluders}=sceneVisionContext(map,{id:'inn',tokens:[],featureStates},null,{floorId});
        for(const dx of [-1.5,0,1.5]){
          const eye=y=>({x:x+dx,y,elevationMeters:4.5});
          assert.equal(inspectLineOfSight({from:eye(a),to:eye(b),occluders,metersPerUnit:1}).clear,open&&dx===0,id);
          if(dx)assert.ok(!visit(map,[x+dx,a],[[x+dx,b]],opts).valid);
        }
      }
    }
  }
});

test('B25 v2 rotated cell landing and old footprint on the same calibration',()=>{
  for(const metersPerUnit of [.5,1])for(const gridRotationDeg of [0,5,30]){
    const map={...empty,width:160,height:160,gridOrigin:[20.2,17.75],gridRotationDeg,metersPerUnit};
    const grid=calibratedGrid(map);
    for(const diameterMeters of [1,1.5,5,10,20]){
      const sizeProfileVersion=diameterMeters===1.5?2:undefined;
      const span=Math.ceil(diameterMeters/1.5);
      const a=gridCenter({x:72,y:70},grid,1,span);
      const theta=gridRotationDeg*Math.PI/180;
      const b=gridCenter({x:a.x+grid.meters*Math.cos(theta),y:a.y+grid.meters*Math.sin(theta)},grid,1,span);
      assert(gridFootprintFits(map,grid,b,diameterMeters));
      const trial=(extra=0)=>visit(map,[a.x,a.y],[[b.x+extra,b.y]],{diameterMeters,sizeProfileVersion});
      const v=trial();assert(v.valid,JSON.stringify(v));
      near(v.costMeters,1.5,2e-6);assert.equal(trial(.001).code,'movement_grid_misaligned');
      assert(!gridFootprintFits(map,grid,{x:.1,y:40},diameterMeters));
      console.log(JSON.stringify({metersPerUnit,gridRotationDeg,diameterMeters,span,a,b,cost:v.costMeters}));
    }
  }
});
