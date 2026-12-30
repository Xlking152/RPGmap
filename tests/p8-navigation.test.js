import test from 'node:test';
import assert from 'node:assert/strict';
import polygonClipping from 'polygon-clipping';
import { createMovementAuthority } from '../src/movement/authority.js';
import { createNavigationGrid, inspectDirectNavigationPath, NAVIGATION_CELL_FLAGS } from '../src/engine/navigation.js';
import { buildCollisionField } from '../src/engine/wall-collision.js';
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

const box = (x, y, right, bottom) => [[x,y],[right,y],[right,bottom],[x,bottom]];

// A field without the navigation cache always uses the original polygon
// difference. Check both the exact ordered rings and which path did the work.
function checkApertures(wall, cuts, fast, { damage = null, metersPerUnit = 0.5 } = {}) {
  const features = [wall, ...cuts].map((points, i) => ({
    id: i ? 'cut-' + i : 'host', geometry: { points },
    category: i ? (i % 2 ? 'door' : 'window') : 'wall', hostFeatureId: i ? 'host' : null,
    capabilities: { navigation: { blocks: true, damageCreatesPassage: true } },
  }));
  const base = { structures: features, mapPackage: { features }, metersPerUnit };
  const scene = damage ? { clipHits: [{ featureId: 'host', polygon: damage }] } : {};
  const field = cache => {
    const regions = [];
    buildCollisionField(base, scene, [], {}, () => ({open:true}), (_, r) => regions.push(r), cache);
    return regions;
  };
  const reference = field(null);
  const original = polygonClipping.difference;
  let calls = 0;
  try {
    polygonClipping.difference = (...args) => { calls++; return original(...args); };
    const cache = new WeakMap();
    assert.deepEqual(field(cache), reference);
    assert.equal(calls === 0, fast, JSON.stringify(cuts));
    calls = 0;
    assert.deepEqual(field(cache), reference);
    assert.equal(calls === 0, !damage);
  } finally { polygonClipping.difference = original; }
}

test('rectangular wall strips match exact door/window clipping for both axes, start vertices and winding', () => {
  for (const transpose of [false, true]) for (const reverse of [false, true]) {
    for (let offset = 0; offset < 4; offset++) {
      const orient = ring => {
        const order = ring.slice(offset).concat(ring.slice(0, offset));
        if (reverse) order.reverse();
        return transpose ? order.map(([x, y]) => [y,x]) : order;
      };
      // Deliberately unsorted openings separated by only 0.001 map units.
      checkApertures(orient(box(3,14.1,15,15)), [
        box(7.62,14.06,10.38,15.04), box(4.9,14.06,7.1,15.04), box(7.101,14.06,7.5,15.04),
      ].map(orient), true);
    }
  }
});

test('partial, overlapping, high precision and damaged apertures keep general clipping and cache boundaries', () => {
  const wall = box(0,3,20,4), through = box(2,2,6,5);
  for (const cuts of [
    [box(2,3,6,4)], [box(2,3.2,6,3.8)], [box(0,2,6,5)], [box(-1,2,25,5)],
    [through,box(5,2,7,5)], [through,box(6,2,7,5)], [through,box(6.00000001,2,7,5)],
    [[[3,2],[6,2],[5,5],[2,5]]], [[through,box(3,3.2,4,3.8),box(5,3.2,5.5,3.8)]],
  ]) checkApertures(wall, cuts, false);
  checkApertures([[0,3],[20,3],[19,4],[0,4]], [through], false);
  checkApertures([[20,3],[-0,3],[0,4],[20,4]], [through], false);
  checkApertures(wall, [through], false, { damage: box(12,2,14,5) });
  for (const metersPerUnit of [0.001, 1, 1000]) {
    checkApertures(box(-4,-2,8,-1.999), [box(0,-3,0.001,1)], true, { metersPerUnit });
    checkApertures(box(-4,-2,8,-1.99999999), [box(0,-3,0.001,1)], false, { metersPerUnit });
    checkApertures(box(1e7,3,1e7+10,4), [box(1e7+1,2,1e7+5,5)], false, { metersPerUnit });
  }
});
