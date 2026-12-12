import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCityAmbience } from '../maps/lanzhou/city-life.js';
import { createStreetAmbience } from '../maps/lanzhou/street-art.js';
import { advanceStreetActor, createStreetCast, makeStreetRoute, streetObstacles, streetPose } from '../src/render/street-life.js';
import { pointInPolygon } from '../src/engine/geometry.js';

const pkg = JSON.parse(readFileSync(new URL('../maps/lanzhou/runtime.json', import.meta.url)));
pkg.ambience = createCityAmbience();
const { routes } = pkg.ambience;

test('city cast extends the three local walks, never adds game entities or alley carts', () => {
  const previous = createStreetAmbience();
  assert.deepEqual(pkg.ambience.sprites, previous.sprites);
  assert.deepEqual(routes.slice(0, 3).map(({ stops, ...route }) => route), previous.routes);
  const cast = createStreetCast(pkg.ambience, 'city');
  assert.deepEqual(cast, createStreetCast(pkg.ambience, 'city'));
  assert.equal(routes.length, 21);
  assert.equal(cast.filter(actor => actor.cart).length, 8);
  assert.equal(cast.filter(actor => !actor.cart).length, 64);
  assert.ok(cast.every(actor => !actor.cart || (!actor.lane && (actor.route.lane ?? 2) >= 1.5)));
  assert.ok(cast.some(actor => actor.talking));
  assert.ok(cast.some(actor => actor.lane === .85));
  assert.equal(pkg.features.length, 103);
  assert.equal(pkg.navigation.roads.length, 10);
});

test('city route centres and both shoulders stay clear of walls, buildings, trees and open water', () => {
  const footprints = pkg.features.filter(f => !f.id.startsWith('field-') && f.id !== 'ground-terrain').map(f => {
    const navigation = f.capabilities?.navigation;
    const polygon = navigation?.blockingPolygon || f.geometry.points;
    const xs = polygon.map(p => p[0]), ys = polygon.map(p => p[1]);
    return { id:f.id, polygon, passage:navigation?.passagePolygon,
      left:Math.min(...xs), top:Math.min(...ys), right:Math.max(...xs), bottom:Math.max(...ys) };
  });
  const river = pkg.liquidBodies[0].polygon;
  const bank = Math.max(...river.map(p => p[1]));
  const bridge = 'yellow-river-pontoon-bridge';
  for (const [index, item] of routes.entries()) {
    const route = makeStreetRoute(item);
    const laneWidth = item.lane ?? 2;
    for (const lane of [-laneWidth, 0, laneWidth]) {
      for (let i=0; i<=Math.ceil(route.length); i++) {
        const pt = streetPose(route, Math.min(i,route.length), 1, lane);
        let onBridge = false;
        for (const f of footprints) {
          if (pt.x < f.left || pt.x > f.right || pt.y < f.top || pt.y > f.bottom || !pointInPolygon(pt,f.polygon)) continue;
          assert.equal(item.barrierId, f.id, 'route ' + index + ' intersects ' + f.id);
          if (f.id === bridge) onBridge = true;
          else assert.ok(pointInPolygon(pt,f.passage), 'outside gateway ' + f.id);
        }
        if (!onBridge && pt.y <= bank) assert.equal(pointInPolygon(pt,river), false, 'river on route ' + index);
      }
    }
  }
});

function walker() {
  return { route:makeStreetRoute({points:[[0,0],[3,0],[10,0]], stops:[1]}),
    dir:1, lane:0, at:2.95, speed:2, id:1, delay:0, pauseAt:20 };
}

test('designated stops hold pedestrians and a narrow cut cannot be crossed in one tick', () => {
  const actor = walker();
  assert.equal(advanceStreetActor(actor,.1,[],1).x,3);
  assert.ok(actor.delay > 1);
  assert.equal(advanceStreetActor(actor,1,[],1).x,3);
  actor.delay = 0;
  const gap = [[3.05,-1],[3.06,-1],[3.06,1],[3.05,1]];
  assert.equal(advanceStreetActor(actor,.1,[gap],1).x,3);
  assert.equal(actor.dir,-1);
});

test('closing a gate over a stationary walker hides it until it retreats or the gate is opened', () => {
  const actor = walker();
  actor.delay = 5;
  const gate = [[2.5,-1],[3.5,-1],[3.5,1],[2.5,1]];
  for (let i=0;i<3;i++) assert.equal(advanceStreetActor(actor,.1,[gate],1),null);
  assert.ok(advanceStreetActor(actor,.1,[gate],1).x < 2.5);
  const blocked = walker();
  assert.equal(advanceStreetActor(blocked,.1,[gate],1),null);
  assert.ok(advanceStreetActor(blocked,.1,[],1));
});

test('four city gates and the yamen gate consume only active scene state; bridge and crater changes undo independently', () => {
  const scene = {id:'city',featureStates:{}};
  const state = {preferences:{worldV2:{activeSceneId:scene.id,scenes:[scene]}},sceneEvents:[]};
  const gates = ['gate-east','gate-north','gate-south','gate-west','yamen-gate'];
  for (const id of gates) scene.featureStates[id] = {open:true};
  assert.deepEqual(streetObstacles(pkg,state),[]);
  for (const id of gates) {
    scene.featureStates[id].open = false;
    assert.deepEqual(streetObstacles(pkg,state),[pkg.features.find(f => f.id===id).geometry.points]);
    scene.featureStates[id].open = true;
  }
  const featureId = 'yellow-river-pontoon-bridge';
  const polygon = [[3450,980],[3510,980],[3510,993],[3450,993]];
  state.sceneEvents.push({type:'damage',id:'broken',clipHits:[{featureId,polygon}],craterPolygon:polygon});
  assert.equal(streetObstacles(pkg,state).length,2);
  state.sceneEvents.push({type:'restore',id:'rebuild',featureIds:[featureId]});
  assert.equal(streetObstacles(pkg,state).length,1);
  state.sceneEvents.push({type:'undo',id:'undo',targetEventId:'broken'});
  assert.deepEqual(streetObstacles(pkg,state),[]);
});
