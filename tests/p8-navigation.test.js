import test from 'node:test';
import assert from 'node:assert/strict';
import { createMovementAuthority } from '../src/movement/authority.js';
import { createNavigationGrid, inspectDirectNavigationPath, NAVIGATION_CELL_FLAGS } from '../src/engine/navigation.js';
import { deriveSceneState } from '../src/engine/state.js';

const map = {
  id: 'gate', width: 240, height: 64, metersPerUnit: 1, features: [{
    id: 'gate', geometry: { points: [[164,10],[168,10],[168,45],[164,45]] },
    capabilities: { navigation: { blocks: true, passableWhenOpen: true, passableWhenDestroyed: true } },
  }],
};

test('P8: a lazy chunk reads its own scene, even if an earlier caller edited the old door in place', () => {
  const authority = createMovementAuthority(() => map);
  const attempt = (scene, x, end) => {
    const token = { id: 'scout', actorId: 'a', x, y: 20, elevationMeters: 0, placement: 'map' };
    const world = { activeSceneId: scene.id, scenes: [scene], actors: [] };
    const args = { scene, token, world, state: { preferences: {worldV2:world} }, origin: token,
      waypoints: [{x:end,y:20}], capabilities: {canMove:true} };
    const result = authority(args);
    assert.deepEqual(result, createMovementAuthority(() => map)(args));
    return result.valid;
  };
  const old = { id:'street', sceneEvents: [], featureStates: {gate: {open:false}} };
  const same = structuredClone(old);
  assert.equal(attempt(old, 8, 12), true);
  old.featureStates.gate.open = true;
  assert.equal(attempt(same, 155, 176), false);
  assert.equal(attempt(old, 155, 176), true);
  old.featureStates.gate.open = false;
  assert.equal(attempt(old, 155, 176), false);
});

test('P8: a route with an explicit derived scene never replays the campaign once per obstacle', () => {
  let reads=0;
  const appState={ preferences:{}, get sceneEvents() { reads++; return []; } };
  const grid=createNavigationGrid(map,deriveSceneState([]),null,{appState,moverContext:{}});
  assert.ok(grid.cellFlags({x:165,y:21}) & NAVIGATION_CELL_FLAGS.blocked);
  assert.equal(reads,0);
});

test('P8: intact wall apertures follow edited coordinates, closure, damage and restoration', () => {
  const rect=(lo,hi,left=80,right=84)=>[[left,lo],[right,lo],[right,hi],[left,hi]];
  const wall={id:'wall',category:'wall',geometry:{points:rect(0,62)},
    capabilities:{navigation:{blocks:true,damageCreatesPassage:true}}};
  const door={id:'door',category:'door',hostFeatureId:'wall',geometry:{points:rect(9,15,79,85)},
    capabilities:{navigation:{blocks:true,passableWhenOpen:true}}};
  const room={...map,features:[wall,door]};
  const check=(ys,open=true,clipHits=[])=>{
    const grid=createNavigationGrid(room,{destroyedObjectIds:[],clipHits},null,{
      appState:{preferences:{featureStates:{door:{open}}}},moverContext:{diameterMeters:1},
    });
    const cross=y=>inspectDirectNavigationPath(grid,{x:70,y},{x:100,y},{diameterMeters:1}).valid;
    assert.deepEqual([12,22,32].filter(cross),ys);
  };
  check([12]);
  check([],false);
  door.geometry.points.forEach(p=>{p[1]+=10;});
  check([22]);
  check([22,32],true,[{featureId:'wall',polygon:rect(30,34,79,85)}]);
  check([22]);
  wall.geometry.points.forEach(p=>{p[0]+=6;});
  check([]);
  wall.geometry.points.forEach(p=>{p[0]-=6;});
  check([22]);
});
