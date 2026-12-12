import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { createStreetAmbience } from '../maps/lanzhou/street-art.js';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { createStreetCast, makeStreetRoute, streetPose, advanceStreetActor, streetObstacles } from '../src/render/street-life.js';

const gate = [[4, 0], [6, 0], [6, 10], [4, 10]];
const bridge = [[9, 0], [12, 0], [12, 10], [9, 10]];
const pkg = {
  features: [{ id: 'g', renderType: 'gate', geometry: { points: gate } },
    { id: 'b', geometry: { points: bridge } }],
  ambience: { routes: [{ barrierId: 'g' }, { barrierId: 'b' }] },
};

test('street actors are local deterministic decorations, with independent clocks per scene', () => {
  const ambience = createStreetAmbience();
  const original = structuredClone(ambience);
  const first = createStreetCast(ambience, 'west');
  const second = createStreetCast(ambience, 'west');
  assert.deepEqual(first, second);
  assert.notDeepEqual(first, createStreetCast(ambience, 'east'));
  assert.equal(first.length, 21);
  assert.equal(first.filter(actor => actor.cart).length, 3);
  for (const actor of first) {
    assert.ok(ambience.sprites[actor.id]);
    for (let i=0; i<80; i++) advanceStreetActor(actor, 1/12, [], 1);
  }
  assert.notDeepEqual(first, second);
  assert.deepEqual(ambience, original);
});

test('street turns use length and lane, honor meters per unit, pause and reverse at the endpoint', () => {
  const route = makeStreetRoute({ points: [[0, 0], [3, 0], [3, 4]] });
  assert.equal(route.length, 7);
  assert.deepEqual(streetPose(route, 5, 1, 1), { x: 2, y: 2, angle: -0 });
  const actor = { route, dir: 1, at: 6, lane: 0, speed: 2, delay: 0, pauseAt: 10 };
  advanceStreetActor(actor, .5, [], 2);
  assert.equal(actor.at, 6.5);
  advanceStreetActor(actor, 1, [], 2);
  assert.equal(actor.dir, -1);
  advanceStreetActor(actor, 1, [], 2);
  assert.equal(actor.at, 6.5);
});

test('street route responds to canonical gate state, bridge cuts, restoration, craters and undo', () => {
  const scene = { id: 'a', featureStates: { g: { open: false } } };
  const state = { preferences: { worldV2: { activeSceneId: 'a', scenes: [scene] },
    featureStates: { g: { open: true } } }, sceneEvents: [] };
  assert.deepEqual(streetObstacles(pkg, state), [gate]);
  const actor = { route: makeStreetRoute({points:[[0, 2], [14, 2]]}), dir:1, at:3.95,
    speed:1, lane:0, delay:0, pauseAt:10 };
  assert.equal(advanceStreetActor(actor,.1,streetObstacles(pkg, state),1).x,3.95);
  assert.equal(actor.dir,-1);
  actor.at=5;
  assert.equal(advanceStreetActor(actor,.1,streetObstacles(pkg, state),1),null);
  scene.featureStates.g.open = true;
  assert.deepEqual(streetObstacles(pkg, state), []);
  state.sceneEvents.push({ type: 'damage', id:'partial', clipHits:[{featureId:'b',polygon:bridge}] });
  assert.equal(streetObstacles(pkg,state).length,1);
  state.sceneEvents.push({ type: 'restore', id:'restored', featureIds:['b'] });
  assert.deepEqual(streetObstacles(pkg,state),[]);
  state.sceneEvents.push({ type:'damage', id:'broken', objectIds:['b'], craterPolygon:gate });
  assert.equal(streetObstacles(pkg,state).length,2);
  state.sceneEvents.push({ type:'undo', id:'cancel', targetEventId:'broken' });
  assert.deepEqual(streetObstacles(pkg,state),[]);
});

test('map archive requires bounded street routes and package-local sprite resources', () => {
  const path = 'assets/walk.webp';
  const sprites = Array(8).fill(path);
  const assets = new Map([[path, Buffer.from('local')]]);
  const base = { points:[[0,0],[3,4]], people:1, carts:1 };
  const check = (route, list=sprites) => inspectMapArchive(buildMapArchive({
    data: { ...createMinimalReferencePackage(), ambience:{sprites:list,routes:[route]} }, assets,
  }));
  assert.equal(check(base).data.ambience.routes[0].people,1);
  for (const invalid of [{points:[[0,0],[0,0]]}, {points:[[0,0],[-1,5]]}, {people:129}, {carts:-1},
    {people:.5}, {barrierId:'not-a-feature'}]) {
    assert.throws(()=>check({...base,...invalid}), {code:'map_ambience_invalid'});
  }
  assert.throws(()=>check(base, ['remote.webp',...sprites.slice(1)]), {code:'map_archive_resource_missing'});
});
