import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildLandscape } from './landscape.js';
import { neighborhoodFootprint, neighborhoodPolygonsOverlap, planNeighborhood } from './neighborhood.js';

const map = JSON.parse(await readFile(new URL('../lanzhou/runtime.json', import.meta.url), 'utf8'));
const routes = Object.fromEntries(map.navigation.roads.map(road => [road.id, road.curves.flatMap(points =>
  new THREE.CubicBezierCurve3(...points.map(([x, z]) => new THREE.Vector3(x, 0, z)))
    .getPoints(64).map(point => [point.x, point.z]))]));

test('neighborhood placements are deterministic, preserve the map, and include both banks', () => {
  const before = JSON.stringify(map);
  const plan = planNeighborhood(map, { routes });
  assert.deepEqual(planNeighborhood(map, { routes }), plan);
  assert.equal(JSON.stringify(map), before);
  for (const kind of ['CourtyardWall', 'Arbor', 'Well', 'Rack', 'HarborBoat', 'Jetty', 'Stair']) {
    assert.ok(plan.props.some(prop => prop.kind === kind), `${kind} must be actually placed`);
  }
  assert.equal(plan.props.filter(prop => prop.kind === 'Jetty').length, 2);
  assert.equal(plan.props.filter(prop => prop.kind === 'HarborBoat').length, 2);
  assert.ok(plan.patches.some(patch => patch.kind === 'shallow'));
  assert.ok(plan.patches.some(patch => patch.kind === 'sand'));
  assert.ok(plan.patches.every(patch => patch.polygon.length === 12));
});

test('scenery footprints avoid original Features, visible roads, and one another', () => {
  const plan = planNeighborhood(map, { routes });
  const blockers = map.features.filter(feature => feature.category !== 'terrain');
  const footprints = [...plan.props, ...plan.stones].map(prop => prop.footprint);
  for (let index = 0; index < footprints.length; index++) {
    const polygon = footprints[index];
    for (const feature of blockers) assert.equal(neighborhoodPolygonsOverlap(polygon, feature.geometry.points), false,
      `scenery ${index} intersects ${feature.id}`);
    for (const road of plan.roadCorridors) assert.equal(neighborhoodPolygonsOverlap(polygon, road), false);
    for (let other = 0; other < index; other++) assert.equal(neighborhoodPolygonsOverlap(polygon, footprints[other]), false);
  }
  for (const prop of plan.props.filter(item => item.zone === 'land')) {
    for (const water of map.liquidBodies) assert.equal(neighborhoodPolygonsOverlap(prop.footprint, water.polygon), false);
  }
});

test('existing market stalls reserve their footprint before new decorations', () => {
  const base = planNeighborhood(map, { routes });
  const original = base.props.find(prop => prop.kind === 'Well');
  const stall = { x: original.x, z: original.z, width: 30, depth: 30, angle: 0 };
  const protectedArea = neighborhoodFootprint(stall.x, stall.z, stall.width, stall.depth, 0, 6);
  const plan = planNeighborhood(map, { routes, marketStalls: [stall] });
  assert.ok(plan.props.length < base.props.length);
  assert.ok(plan.props.every(prop => !neighborhoodPolygonsOverlap(prop.footprint, protectedArea)));
});

test('real Blender assets produce scenic batches without adding interactable Features', async () => {
  const bytes = await readFile(new URL('./assets/architecture.glb', import.meta.url));
  const asset = await new Promise((resolve, reject) => new GLTFLoader().parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '', resolve, reject));
  const before = JSON.stringify(map), scene = new THREE.Scene();
  const landscape = await buildLandscape(scene, map, asset.scene);
  try {
    assert.equal(landscape.features.length, 103);
    assert.deepEqual(new Set(landscape.features.map(object => object.userData.feature.id)), new Set(map.features.map(feature => feature.id)));
    assert.equal(JSON.stringify(map), before);
    for (const kind of ['CourtyardWall', 'Arbor', 'Well', 'Rack', 'HarborBoat', 'Jetty', 'Stair']) {
      const batch = landscape.root.getObjectByName(`${kind}Scenery`);
      assert.ok(batch?.isInstancedMesh && batch.count > 0, `${kind} must render as a real GLB instance batch`);
      assert.equal(batch.userData.scenery, true);
      assert.equal(batch.userData.feature, undefined);
      assert.ok(batch.geometry.attributes.color);
      assert.equal(batch.material.vertexColors, true);
    }
  } finally { landscape.dispose(); }
});
