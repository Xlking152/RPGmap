import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { createMovementHistory } from '../src/movement/history.js';
import { applyWorldOperations, projectWorldOperationState } from '../src/world/operations.js';
import { worldOperationsToDocumentWrites, documentWritesToWorldOperations } from '../src/documents/protocol.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { deriveFloodRegions, deriveSceneState, exportSave, undoLastSceneEvent } from '../src/engine/state.js';
import { terrainElevationAt } from '../src/elevation/model.js';
import { previewSceneArea, applyAreaTerrain } from '../src/scene/area-impact.js';
import { listScenePortals } from '../src/engine/portals.js';
import { deriveDynamicSlabBreachPortals } from '../src/engine/floors.js';

const polygon = [[5,5],[25,5],[25,20],[5,20]];
const floors = [1,2,3,4].map((n,i) => ({ id:'L4-'+n, floorIndex:i, baseElevationMeters:i*3, zRange:[i*3,i*3+3],
  ...(i ? {floorSlab:{polygon}} : {}), ...(n === 4 ? {kind:'roof'} : {}) }));
const map = { id:'tower', version:'1', width:36, height:27, metersPerUnit:1, features:[], floors };
const token = (n,x=12,y=10) => ({ id:'t'+n, actorId:'gob', actorLink:true, placement:'map', x, y,
  diameterMeters:1, effects:[], floorId:'L4-'+n, elevationMeters:(n-1)*3 });
const area = (mode='progressive', n=1, layers=1) => ({ id:'blast', shape:'circle', origin:{x:12,y:10}, radius:2,
  destructionEnabled:mode!=='none', destructionVersion:2, destructionMode:mode, destructionLayers:layers, sourceFloorId:'L4-'+n });
const scene = () => ({id:'room',tokens:[token(1),token(2),token(3)],sceneEvents:[],featureStates:{}});
const hit = (s,a,m=map) => previewSceneArea(s,m,a);
const built = await buildStandardMapFromSource('maps/frontier-tavern-inn');
const inn = prepareMapPackage({...built.data,svg:built.svg});

test('rubble preview survives last-bit trig variation but still detects real geometry or target changes', t => {
  const s = { id: 'inn', sceneEvents: [], tokens: [token(1, 8, 17)] };
  const blast = { ...area('to_rubble'), origin: { x: 9, y: 18.7 }, radius: 4.5 };
  const a = hit(s, blast, inn);
  const sin = Math.sin;
  // Chrome and Node give results one ULP apart for some bearings on this circle.
  t.mock.method(Math, 'sin', angle => Math.abs(angle - 4 * Math.PI / 3) < 1e-12
    ? sin(angle) + Number.EPSILON : sin(angle));
  const b = hit(s, blast, inn);
  assert.equal(b.guard, a.guard);
  assert.deepEqual(b.event.craterPolygon, a.event.craterPolygon);
  assert.deepEqual(b.event.floorSlabHits, a.event.floorSlabHits);
  assert.notEqual(hit(s, { ...blast, radius: 4.501 }, inn).guard, a.guard);
  assert.notEqual(hit({ ...s, tokens: [] }, blast, inn).guard, a.guard);
});

test('same attack opens only the crossed slabs, filters at pre-fall coordinates and leaves flyers aloft', () => {
  const s=scene();
  s.tokens.push({...token(3),id:'air',movement:{mode:'fly'},elevationMeters:7});
  const no=hit(s,area('none',3));
  assert.equal(no.event,null);
  assert.deepEqual(no.targetIds,['t3','air']);
  const once=hit(s,area('progressive',3));
  assert.deepEqual(once.targetIds,['t2','t3','air']);
  assert.deepEqual(once.fallenTokens.map(f=>[f.tokenId,f.toFloorId,f.fallHeightMeters]),[['t3','L4-2',3]]);
  assert.equal(once.event.craterPolygon,undefined);
  assert.deepEqual(once.event.floorSlabHits.map(h=>h.floorId),['L4-3']);
  assert.equal(once.event.roofBreaches.length,1);
  const twice=hit(s,area('progressive',3,2));
  assert.deepEqual(twice.targetIds,['t1','t2','t3','air']);
  assert.deepEqual(twice.fallenTokens.map(f=>f.fallHeightMeters),[3,6]);
  const local=hit(s,{...area('progressive',3,2),damageFloorMode:'local'});
  assert.deepEqual(local.targetIds,['t3','air']);
  const custom=hit(s,{...area('progressive',3,2),damageFloorMode:'custom',zRange:[2.8,4]});
  assert.deepEqual(custom.targetIds,['t2']);
  assert.deepEqual(hit(s,{...area('none',1),damageFloorMode:'all'}).targetIds,['t1','t2','t3','air']);
  assert.throws(()=>hit(s,area('progressive',2,3)),/超出/);
  applyAreaTerrain(s,map,once,{});
  const derived=deriveSceneState(s.sceneEvents);
  assert.deepEqual(deriveDynamicSlabBreachPortals(derived.floorSlabHits,map),[]);
  s.tokens.push({...token(3,14.5),id:'protected'});
  assert.deepEqual(hit(s,{...area('none',2),radius:4}).targetIds,['t2','t3','air']);
});

test('reaching ground from any storey clears the full column including the roof, leaving only L1', () => {
  for (const a of [area(),area('progressive',2,2),area('progressive',3,3),area('to_rubble',2)]) {
    const s=scene(), p=hit(s,a);
    assert.deepEqual(p.targetIds,['t1','t2','t3']);
    assert.equal(p.event.destructionTier,'L1');
    applyAreaTerrain(s,map,p,{});
    const d=deriveSceneState(s.sceneEvents);
    assert.equal(d.l1Regions.length,1);
    assert.equal(d.craterRegions.length,0);
    assert.equal(d.floorSlabHits.length,2);
    assert.equal(d.roofBreaches.length,1);
    assert.ok(s.tokens.every(t=>t.floorId==='L4-1' && t.elevationMeters===0));
  }
});

test('L0 depth starts at zero, stacks on overlap only, survives save and undo, and overrides native relief', () => {
  const s=scene(), a={...area('obliterate'),deepenMeters:4};
  const m={...map,terrainElevationZones:[{polygon,elevationMeters:2}]};
  applyAreaTerrain(s,m,hit(s,a,m),{});
  const depth = (state,x=12) => terrainElevationAt({x,y:10},m,deriveSceneState(state.sceneEvents));
  assert.equal(depth(s),0);
  assert.equal(depth(s,18),2);
  const second=hit(s,{...a,origin:{x:13,y:10}},m);
  assert.equal(second.fallenTokens.length,3);
  applyAreaTerrain(s,m,second,{});
  assert.equal(depth(s),-4);
  assert.equal(depth(s,10.5),0);
  assert.equal(depth(s,14.5),0);
  assert.ok(s.tokens.every(t=>t.elevationMeters===-4));
  const saved=exportSave(JSON.parse(JSON.stringify(s)),m);
  assert.equal(depth(saved),-4);
  assert.equal(depth(undoLastSceneEvent(saved)),0);
  applyAreaTerrain(s,m,hit(s,{...a,deepenMeters:2.5},m),{});
  assert.equal(depth(s),-6.5);
  const fresh=scene();
  applyAreaTerrain(fresh,m,hit(fresh,{...a,pitDepthMeters:6,deepenMeters:0},m),{});
  assert.equal(depth(fresh),-6);
});

test('drawn walls are cut by floor and cannot reappear after a save round trip', () => {
  const s=scene();
  const points=[[11.9,7],[12.1,7],[12.1,14],[11.9,14]];
  s.occlusionShapes=[1,2,3].map(i=>({id:'wall'+i,kind:'wall',floorId:'L4-'+i,points,blockingHeightMeters:3}));
  const p=hit(s,area('progressive',3));
  assert.deepEqual(p.event.shapeIds,['wall3']);
  applyAreaTerrain(s,map,p,{});
  const d=deriveSceneState(exportSave(s,map).sceneEvents);
  assert.deepEqual(d.structuralCuts.map(c=>[c.floorId,c.shapeIds]),[['L4-3',['wall3']]]);
  assert.deepEqual(hit(s,area('to_rubble')).event.shapeIds.toSorted(),['wall1','wall2','wall3']);
});

test('physical pits do not reactivate legacy flooding on low terrain or lava', () => {
  const s=scene();
  const a=area('obliterate');
  applyAreaTerrain(s,map,hit(s,a),{});
  applyAreaTerrain(s,map,hit(s,{...a,deepenMeters:5}),{});
  const ground=deriveSceneState(s.sceneEvents);
  const source={id:'pool',polygon:[[6,8],[10.5,8],[10.5,12],[6,12]],waterLevelMeters:-1};
  const rules={mode:'static-bfs'};
  assert.deepEqual(deriveFloodRegions(ground,[source],[],rules),[]);
  assert.deepEqual(deriveFloodRegions(ground,[{...source,isWater:false}],[],rules),[]);
});

function world(m,s) {
  const actor=ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'gob'});
  actor.system.health.max=25;
  actor.system.runtime.health=ruleset.health.createRuntime({max:25,current:25});
  s.mapPackage={id:m.id,version:m.version};
  let state=projectWorldOperationState({preferences:{worldV2:{schemaVersion:4,id:'world',name:'World',actors:[actor],
    ruleset:{id:ruleset.id,version:ruleset.version},activeSceneId:s.id,scenes:[s]}}});
  const validate=createMovementAuthority(()=>m);
  const movementHistory=createMovementHistory();
  const context={ruleset,mapPackage:m,source:{role:'gm'},sessionId:'test',movementHistory,
    validateTokenMovePath:args=>validate({...args,ruleset})};
  const run=(type,payload)=>{
    const writes=worldOperationsToDocumentWrites([{type,payload:{...payload,sceneId:s.id}}],{worldId:'world',sceneId:s.id});
    const applied=applyWorldOperations(state,documentWritesToWorldOperations(writes),context);
    movementHistory.commit(state,applied,context.source,context.sessionId);
    state=applied.state;
    return applied.results[0];
  };
  const read=()=>state.preferences.worldV2.scenes[0];
  return {run,read,hp:()=>state.preferences.worldV2.actors[0].system.runtime.health.current,
    move(x,y) {
      const {id,x:ox,y:oy,elevationMeters,floorId}=read().tokens[0];
      return run('token.movePath',{tokenId:id,tokenIds:[id],method:'drag',movementMode:'walk',
        expectedOrigins:{[id]:{x:ox,y:oy,elevationMeters,floorId}},waypoints:[{x,y}]});
    }};
}

test('the GM resolves one hit, no fall damage, and a single undo restores tokens and floors', () => {
  const s=scene(), a=area();
  s.attackAreas=[a];
  const game=world(map,s), p=hit(s,a);
  game.run('scene.area.resolve',{areaId:a.id,guard:p.guard,resolutionId:'one',targetIds:p.targetIds,formula:'3'});
  assert.equal(game.hp(),22);
  assert.deepEqual(game.read().tokens.map(t=>t.elevationMeters),[0,0,0]);
  game.run('scene.area.undo',{resolutionId:'one'});
  assert.equal(game.hp(),25);
  assert.deepEqual(game.read().tokens.map(t=>t.elevationMeters),[0,3,6]);
  assert.equal(deriveSceneState(game.read().sceneEvents).floorSlabHits.length,0);
});

test('a walk crosses a narrow hole even when the final XY has intact floor, with reversible landing', () => {
  const s=scene();
  s.tokens=[token(3,8)];
  s.sceneEvents=[hit(s,{...area('progressive',3),radius:0.4}).event];
  const game=world(map,s), result=game.move(16,10);
  assert.equal(game.read().tokens[0].floorId,'L4-2');
  assert.equal(game.read().tokens[0].elevationMeters,3);
  assert.equal(game.hp(),25);
  game.run('token.undoMove',{tokenId:'t3',moveId:result.moveId});
  assert.equal(game.read().tokens[0].floorId,'L4-3');
  assert.equal(game.read().tokens[0].elevationMeters,6);
});

test('leaving the upper floor footprint drops a walker, walking back underneath does not lift them', () => {
  const game=world(map,{...scene(),tokens:[token(2,22)]});
  game.move(28,10);
  assert.equal(game.read().tokens[0].floorId,'L4-1');
  game.move(20,10);
  assert.equal(game.read().tokens[0].floorId,'L4-1');
  assert.throws(()=>game.run('token.movePath',{tokenId:'t2',expectedOrigins:{t2:{x:20,y:10,elevationMeters:0,floorId:'L4-2'}},
    waypoints:[{x:22,y:10}]}),/moved since/);
});

test('actual Frontier Tavern blocks intact exterior, allows a broken exit and returns by stairs without portals', () => {
  const s=scene();
  s.tokens=[token(2,12,16)];
  assert.ok(!listScenePortals({mapPackage:inn,scene:s}).some(p=>p.id.includes('tavern-stairs')));
  const intact=world(inn,s);
  assert.throws(()=>intact.move(12,22),{code:'path_blocked'});
  s.sceneEvents=[hit(s,{...area('to_rubble',2),origin:{x:12,y:19.1},radius:2.1},inn).event];
  const game=world(inn,s);
  game.move(12,22);
  assert.equal(game.read().tokens[0].floorId,'L4-1');
  assert.equal(game.read().tokens[0].elevationMeters,0);
  const stairs=world(inn,{...scene(),tokens:[token(1,10.2,11.4)]});
  stairs.move(10.2,13.5);
  assert.equal(stairs.read().tokens[0].floorId,'L4-2');
  stairs.move(10.2,11.4);
  assert.equal(stairs.read().tokens[0].floorId,'L4-1');
});
