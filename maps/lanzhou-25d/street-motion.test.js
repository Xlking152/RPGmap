import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { AnimationClip, BoxGeometry, CubicBezierCurve3, Group, Mesh, MeshStandardMaterial, NumberKeyframeTrack, Scene, Vector3 } from 'three';
import { createStreetRoute, sampleStreetRoute, createStreetTraffic } from './street-motion.js';
import {neighborhoodFootprint, neighborhoodPolygonsOverlap} from './neighborhood.js';

test('street traffic travels by distance across differently sized segments', () => {
  const route = createStreetRoute([[0, 0], [0, 2], [0, 2], [6, 2]]);
  assert.equal(route.length, 8);
  assert.deepEqual(sampleStreetRoute(route, 1), { x: 0, z: 1, yaw: 0 });
  assert.deepEqual(sampleStreetRoute(route, 4, 1), { x: 2, z: 1, yaw: Math.PI / 2 });
});

function model(names, { cargo = false } = {}) {
  const scene = new Group(); scene.name = 'Model';
  const material = new MeshStandardMaterial({ color: '#ffffff' }); material.name = 'Villager Linen';
  scene.add(new Mesh(new BoxGeometry(.4, 1.7, .4), material));
  if (cargo) { const crate = new Group(); crate.name = 'CargoCrate'; scene.add(crate); }
  return { scene, animations: names.map(name => new AnimationClip(name, 1, [
    new NumberKeyframeTrack('.rotation[y]', [0, .5, 1], [0, .04, 0]),
  ])) };
}

function fixture(options = {}) {
  const scene = new Scene();
  const models = {
    villager: model(['Walk', 'Rest', 'Talk', 'Carry']),
    cart: model(['Roll', 'Idle']),
  };
  const routes = { street: [[0, 0], [0, 220], [100, 420]] };
  const traffic = createStreetTraffic(scene, routes, models, () => 3,
    { roadActors: [['street', 8, [.19, .71]]], ...options });
  return { traffic, scene, routes, models };
}

test('city traffic covers the authored road network with pedestrian-only alleys at a fixed actor budget', async () => {
  const map = JSON.parse(await readFile(new URL('../lanzhou/runtime.json', import.meta.url), 'utf8'));
  const routes = Object.fromEntries(map.navigation.roads.map(road => [road.id, road.curves.flatMap(points =>
    new CubicBezierCurve3(...points.map(([x,z]) => new Vector3(x,0,z))).getPoints(32).map(p => [p.x,p.z]))]));
  const traffic = createStreetTraffic(new Scene(), routes, { villager:model(['Walk','Rest']), cart:model(['Roll','Idle']) });
  const obstructions = map.features.filter(f => ['building','wall','vegetation'].includes(f.category));
  try {
    const actors = traffic.agents;
    assert.equal(actors.filter(a => a.type === 'cart').length, 7);
    assert.equal(actors.filter(a => a.type !== 'cart').length, 50);
    for (const id of Object.keys(routes).filter(id => id !== 'north-approach')) {
      const local = actors.filter(a => a.road.routeId === id);
      assert.ok(local.length, id);
      assert.ok(local.every(a => a.destination.name && a.destination.distance <= a.route.length));
      if (id.endsWith('-alley') || id === 'yamen-lane') assert.ok(local.every(a => a.type !== 'cart' && a.road.shoulder <= 15), id);
      if (id.endsWith('-alley') || id.endsWith('-lane') || id.endsWith('-country-road') || id === 'west-secondary-street') {
        const { route, shoulder } = local[0].road;
        for (let step=0;step<=64;step++) for (const lane of [-shoulder,0,shoulder]) {
          const {x,z} = sampleStreetRoute(route,route.length*step/64,lane);
          assert.ok(x>0 && x<6000 && z>0 && z<5000, id);
          const pad = neighborhoodFootprint(x,z,4,4);
          assert.ok(obstructions.every(f => !neighborhoodPolygonsOverlap(pad,f.geometry.points)), `${id} shoulder at ${step}`);
        }
      }
    }
    assert.ok(actors.some(a => a.road.gates.some(g => g.id === 'gate-north')));
    const initial = actors.map(a => a.anchor.position.clone());
    traffic.advance(.8);
    assert.ok(actors.some((a,i) => a.anchor.position.distanceTo(initial[i]) > 2));
  } finally { traffic.dispose(); }
});

function snapshot(traffic) {
  return traffic.agents.map(agent => ({
    position: agent.anchor.position.toArray(), yaw: agent.anchor.rotation.y, distance: agent.distance,
    lane: agent.lane, state: agent.state, destination: agent.destination.id, visits: agent.visits,
    phase: agent.phase, animationTime: agent.mixer.time, wait: agent.waitRemaining,
  }));
}

test('street schedules are deterministic across frame chunking and keep source data untouched', () => {
  const first = fixture(), second = fixture();
  const routesBefore = JSON.stringify(first.routes);
  first.traffic.advance(24);
  for (let index = 0; index < 24 * 60; index++) second.traffic.advance(1 / 60);
  assert.deepEqual(snapshot(first.traffic), snapshot(second.traffic));
  assert.equal(JSON.stringify(first.routes), routesBefore);
  assert.deepEqual(first.models.villager.scene.position.toArray(), [0, 0, 0]);
  assert.ok(first.traffic.agents.every(agent => agent.anchor.position.y === 5.45));
  first.traffic.dispose(); second.traffic.dispose();
});

test('villagers visit destinations, rest, talk with actual companions and carry goods while carts dock', () => {
  const { traffic } = fixture();
  const phases = new Set(), activities = new Set();
  const pair = traffic.agents.find(agent => agent.partner);
  assert.equal(pair.state, 'conversation');
  assert.equal(pair.partner.partner, pair);
  assert.equal(pair.destination.id, pair.partner.destination.id);
  assert.ok(pair.anchor.position.distanceTo(pair.partner.anchor.position) > 7);
  for (let index = 0; index < 700; index++) {
    traffic.advance(.25);
    for (const agent of traffic.agents) {
      phases.add(`${agent.type}:${agent.phase}`); activities.add(agent.activity);
      assert.ok(agent.mixer.stats.actions.inUse <= 1, 'only one behavior clip may drive a rig');
      assert.ok(agent.distance >= 0 && agent.distance <= agent.route.length);
    }
  }
  for (const phase of ['villager:Walk', 'villager:Rest', 'villager:Talk', 'villager:Carry', 'cart:Roll', 'cart:Idle']) {
    assert.ok(phases.has(phase), `missing phase ${phase}`);
  }
  assert.ok(activities.has('unloading'));
  assert.ok(traffic.agents.some(agent => agent.visits >= 3));
  assert.ok(traffic.agents.filter(agent => agent.type === 'cart').every(agent => agent.visits >= 1));
  traffic.dispose();
});

test('stop waiting preserves route distance and later resumes toward another destination', () => {
  const { traffic } = fixture({ roadActors: [['street', 2, []]], filter: ({ index }) => index === 1 });
  const agent = traffic.agents[0];
  for (let index = 0; index < 600 && agent.state !== 'stop'; index++) traffic.advance(.1);
  assert.equal(agent.state, 'stop');
  const distance = agent.distance, destination = agent.destination.id;
  traffic.advance(1);
  assert.equal(agent.distance, distance);
  assert.equal(agent.phase, 'Rest');
  for (let index = 0; index < 300 && agent.destination.id === destination; index++) traffic.advance(.1);
  assert.notEqual(agent.destination.id, destination);
  assert.equal(agent.state, 'travel');
  traffic.dispose();
});

test('joined north approach crosses the same gate, closes without tunneling and resumes on reopening', () => {
  const scene = new Scene();
  const models = { villager: model(['Walk', 'Rest']), cart: model(['Roll', 'Idle']) };
  const routes = { 'north-approach': [[0, 0], [0, 100]], 'north-south-main-street': [[0, 100], [0, 500]] };
  const traffic = createStreetTraffic(scene, routes, models, () => 0, {
    roadActors: [['north-south-main-street', 1, []], ['north-approach', 0, []]],
    destinations: { 'north-south-main-street': [{ fraction: .9, name: 'Market' }] },
    gateStates: { 'gate-north': false },
  });
  const agent = traffic.agents[0];
  agent.distance = 45; agent.targetDistance = 450; agent.direction = 1;
  traffic.advance(18);
  assert.equal(agent.route.length, 500);
  assert.equal(agent.state, 'gate-wait');
  assert.ok(agent.distance <= 88.000001);
  assert.ok(Math.abs(agent.lane) < 10, 'gate queue must fit the passage, not the wide street edge');
  traffic.setGateState('gate-north', true); traffic.advance(8);
  assert.ok(agent.distance > 100);
  assert.equal(agent.state, 'travel');
  traffic.dispose();
});

test('carts slow at intersections and same-lane followers keep clearance', () => {
  const scene = new Scene(), models = { cart: model(['Roll', 'Idle']) };
  const traffic = createStreetTraffic(scene, {
    east: [[0, 0], [400, 0]], north: [[200, -200], [200, 200]],
  }, models, () => 0, { roadActors: [['east', 0, [.1, .3]], ['north', 0, []]] });
  const [leader, follower] = traffic.agents;
  for (const agent of traffic.agents) { agent.direction = 1; agent.targetDistance = 380; agent.state = 'travel'; agent.lane = 9; }
  leader.distance = 100; follower.distance = 40;
  traffic.advance(1 / 60); const openSpeed = leader.currentSpeed;
  leader.distance = 185; follower.distance = 40;
  traffic.advance(1 / 60);
  assert.ok(leader.currentSpeed < openSpeed * .7);
  leader.distance = 280; follower.distance = 270;
  traffic.advance(1 / 60);
  assert.equal(follower.currentSpeed, 0);
  traffic.advance(3);
  assert.ok(leader.distance - follower.distance >= 28.9);
  traffic.dispose();
});

test('missing optional clips safely rest in bind pose rather than playing Walk or Roll', () => {
  const scene = new Scene(), models = { villager: model(['Walk']), cart: model(['Roll']) };
  const traffic = createStreetTraffic(scene, { street: [[0, 0], [0, 200]] }, models, () => 0,
    { roadActors: [['street', 1, [.5]]] });
  for (const agent of traffic.agents) { agent.state = 'stop'; agent.waitRemaining = 20; }
  traffic.advance(1);
  assert.ok(traffic.agents.every(agent => agent.animationName === 'Static'));
  assert.ok(traffic.agents.every(agent => agent.mixer.stats.actions.inUse === 0));
  traffic.dispose();
});

test('crossing carts yield with a stable reservation and both clear the intersection', () => {
  const scene = new Scene(), models = { cart: model(['Roll', 'Idle']) };
  const traffic = createStreetTraffic(scene, {
    east: [[0, 0], [400, 0]], north: [[200, -200], [200, 200]],
  }, models, () => 0, { roadActors: [['east', 0, [.35]], ['north', 0, [.35]]] });
  for (const agent of traffic.agents) { agent.direction = 1; agent.targetDistance = 380; agent.state = 'travel'; agent.lane = 9; }
  let minimum = Infinity;
  for (let index = 0; index < 40 * 60; index++) {
    traffic.advance(1 / 60);
    minimum = Math.min(minimum, traffic.agents[0].anchor.position.distanceTo(traffic.agents[1].anchor.position));
  }
  assert.ok(minimum > 20, `crossing clearance was ${minimum}`);
  assert.ok(traffic.agents.every(agent => agent.distance > 240), 'both carts must make progress, not wait forever');
  traffic.dispose();
});

test('embedded animated cargo is reused and hidden actors skip skeletal work without pausing schedules', () => {
  let visible = false;
  const scene = new Scene(), models = { villager: model(['Walk', 'Carry', 'Rest'], { cargo: true }) };
  const traffic = createStreetTraffic(scene, { street: [[0, 0], [0, 500]] }, models, () => 0,
    { roadActors: [['street', 1, []]], isVisible: () => visible });
  const agent = traffic.agents[0], before = agent.distance;
  assert.equal(agent.parcel, null);
  traffic.advance(2);
  assert.notEqual(agent.distance, before);
  assert.equal(agent.mixer.time, 0);
  visible = true; traffic.advance(1);
  assert.ok(agent.mixer.time > 0);
  assert.ok(agent.mesh.getObjectByName('CargoCrate'));
  traffic.dispose();
});

test('disposal is idempotent, detaches scene and stops simulation without disposing shared source geometry', () => {
  const { traffic, scene, models } = fixture();
  let disposed = false;
  models.villager.scene.children[0].geometry.addEventListener('dispose', () => { disposed = true; });
  assert.throws(() => traffic.advance(-1), /non-negative/);
  assert.throws(() => traffic.advance(NaN), /finite/);
  traffic.advance(1); const elapsed = traffic.elapsed;
  traffic.dispose(); traffic.dispose(); traffic.advance(2);
  assert.equal(traffic.elapsed, elapsed);
  assert.equal(scene.children.length, 0);
  assert.equal(disposed, false);
});

test('route turnaround preserves position, reverses direction and wraps', () => {
  const route = createStreetRoute([[1, 3], [1, 13]]);
  assert.deepEqual(sampleStreetRoute(route, 10), { x: 1, z: 13, yaw: Math.PI });
  assert.deepEqual(sampleStreetRoute(route, -1), { x: 1, z: 4, yaw: Math.PI });
  assert.deepEqual(sampleStreetRoute(route, 21), sampleStreetRoute(route, 1));
  assert.throws(() => createStreetRoute([[0, 0], [0, 0]]), /distinct/);
});
