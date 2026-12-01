import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { cutModelGeometry } from './damage-mesh.js';
import { buildLandscape } from './landscape.js';
import { createDamagePreview, deriveSceneState } from '../../src/engine/state.js';
import { createNavigationBase, createNavigationGrid, NAVIGATION_TILES } from '../../src/engine/navigation.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../../src/spatial/kernel.js';

const down = new THREE.Vector3(0, -1, 0);
const hit = (object, x, z) => new THREE.Raycaster(new THREE.Vector3(x, 500, z), down).intersectObject(object, true).length > 0;
const cut = (x, z, a, b) => [[x - a,z - b],[x + a,z - b],[x + a,z + b],[x - a,z + b]].map(([x,y]) => ({ x, y }));

test('vertical cut retains both sides of a rotated mesh and leaves a concave recess accessible', () => {
  const geometry = new THREE.BoxGeometry(20, 12, 20);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.rotation.y = .2; mesh.position.set(10, 7, 20); mesh.updateMatrixWorld();
  const mask = [[6,16],[14,16],[14,19],[9,19],[9,24],[6,24]];
  mesh.geometry = cutModelGeometry(geometry, mesh.matrixWorld, [mask]);
  assert.equal(hit(mesh, 8, 22), false);
  assert.equal(hit(mesh, 12, 17), false);
  assert.equal(hit(mesh, 12, 22), true);
  assert.equal(hit(mesh, 17, 22), true);
  assert.ok(mesh.geometry.attributes.uv && mesh.geometry.attributes.normal);
  assert.equal(geometry.attributes.position.count, 24);
  mesh.geometry.dispose(); geometry.dispose(); mesh.material.dispose();
});

test('real wall and Blender roof follow authoritative hits, repeated hits, undo, restore and scene reset', async () => {
  const data = JSON.parse(await readFile(new URL('../lanzhou/runtime.json', import.meta.url), 'utf8'));
  const bytes = await readFile(new URL('./assets/architecture.glb', import.meta.url));
  const asset = await new Promise((resolve,reject) => new GLTFLoader().parse(
    bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength), '',resolve,reject));
  const scene = new THREE.Scene(), map = await buildLandscape(scene, data, asset.scene);
  try {
    const wall = map.features.find(m => m.name.startsWith('Feature:city-wall-') && m.children[0].userData.wallBodyHeight);
    const building = map.features.find(m => m.userData.feature.category === 'building');
    assert.ok(wall && building);
    for (const object of [wall, building]) {
      const f = object.userData.feature, [x, z] = f.center;
      const first = { id: 'strike-a', type:'damage', objectIds:[], clipHits: [{ featureId: f.id, polygon: cut(x,z,4,50) }] };
      const second = { id: 'strike-b', type:'damage', objectIds:[], clipHits: [{ featureId: f.id, polygon: cut(x+6,z,3,30) }] };
      const undo = { id:'undo-b',type:'undo', targetEventId:'strike-b' };
      const heal = { id:'restore-a',type:'restore',featureIds:[f.id] };
      object.updateWorldMatrix(true,true);
      assert.ok(hit(object,x,z), f.id);
      const original = [];
      object.traverse(m => { if (m.geometry) original.push([m,m.geometry]); });
      assert.ok(map.syncDamage(deriveSceneState([first])));
      assert.equal(map.syncDamage(deriveSceneState([first])), false);
      assert.equal(hit(object,x,z), false);
      assert.ok(hit(object,x+6,z));
      assert.ok(map.syncDamage(deriveSceneState([first,second])));
      assert.equal(hit(object,x+6,z), false);
      assert.ok(map.syncDamage(deriveSceneState([first,second,undo])));
      assert.ok(hit(object,x+6,z));
      assert.ok(map.syncDamage(deriveSceneState([first,second,undo,heal])));
      assert.ok(hit(object,x,z));
      for (const [mesh,geom] of original) assert.equal(mesh.geometry,geom);
      assert.ok(map.syncDamage(deriveSceneState([first])));
      assert.ok(map.syncDamage(deriveSceneState([])));
      assert.ok(hit(object,x,z));
    }
  } finally { map.dispose(); }
});

test('the north gate encounter opens the same passage for picking, walking and sight', async () => {
  const data = JSON.parse(await readFile(new URL('../lanzhou/runtime.json', import.meta.url), 'utf8'));
  const view = await buildLandscape(new THREE.Scene(), data);
  try {
    const wall = view.features.find(object => object.userData.feature.id === 'city-wall-northeast');
    const base = createNavigationBase(data);
    const preview = createDamagePreview({ type: 'circle', center: { x: 3490, y: 1540 }, radius: 42 },
      data.features, ['wall']);
    assert.ok(preview.clipHits.some(hit => hit.featureId === wall.userData.feature.id));
    const damage = { id: 'encounter-damage', type: 'damage', objectIds: preview.objectIds, clipHits: preview.clipHits };
    const restore = { id: 'encounter-restore', type: 'restore', featureIds: [wall.userData.feature.id] };
    for (const [events, breached] of [[[], false], [[damage], true], [[damage, restore], false]]) {
      const scene = deriveSceneState(events);
      view.syncDamage(scene);
      wall.updateWorldMatrix(true, true);
      const grid = createNavigationGrid(data, scene, base);
      const occluders = deriveVisionOccluders(data, null, scene);
      for (const [x, passage] of [[3490, breached], [3540, false]]) {
        assert.equal(hit(wall, x, 1540), !passage, '3D wall at ' + x);
        assert.equal(grid.tileAt({ x, y: 1540 }) !== NAVIGATION_TILES.blocked, passage, 'walkable cell at ' + x);
        assert.equal(inspectLineOfSight({ from: { x, y: 1580 }, to: { x, y: 1500 }, occluders }).clear, passage, 'line of sight at ' + x);
      }
    }
  } finally { view.dispose(); }
});
