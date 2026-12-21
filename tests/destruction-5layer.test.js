import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESTRUCTION_LAYERS,
  commitProgressiveDamageEvent,
  computeDestructionTransition,
  createInitialState,
  deriveSceneState,
  undoLastSceneEvent,
} from '../src/engine/state.js';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { resolveRuinsResource } from '../src/render/ruins-geometry.js';

const rect = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];

const baseMap = {
  id: 'test-5layer',
  version: '1.0.0',
  width: 400,
  height: 400,
  features: [
    { id: 'b-1', name: '石屋', category: 'building', geometry: { type: 'polygon', points: rect(100, 100, 140, 140) }, ruinAssetId: 'house-ruin' },
    { id: 'bridge-1', name: '浮桥', category: 'bridge', bridgeOverWater: true, geometry: { type: 'polygon', points: rect(200, 100, 240, 140) } },
    { id: 'water-1', name: '浅滩', category: 'water', isWater: true, geometry: { type: 'polygon', points: rect(280, 100, 340, 160) } },
  ],
};

const blast = (id, x, y, radius = 35) => ({
  id,
  name: id,
  shape: 'circle',
  origin: { x, y },
  radius,
  destructionEnabled: true,
  destructionTargets: ['building', 'bridge', 'water'],
});

test('5-layer progressive destruction transitions: L4->L3->L1->L0, L2->L1->L0, bridge->L2, water immune, undo reversible', () => {
  assert.deepEqual(Object.keys(DESTRUCTION_LAYERS), ['L0', 'L1', 'L2', 'L3', 'L4']);

  // Direct transition helper sanity checks
  assert.equal(computeDestructionTransition({ currentTier: 'L4', hasEntity: true }).nextTier, 'L3');
  assert.equal(computeDestructionTransition({ currentTier: 'L3', hasEntity: true }).nextTier, 'L1');
  assert.equal(computeDestructionTransition({ currentTier: 'L1', hasEntity: true }).nextTier, 'L0');
  assert.equal(computeDestructionTransition({ currentTier: 'L2', hasEntity: false }).nextTier, 'L1');
  assert.equal(computeDestructionTransition({ currentTier: 'L1', hasEntity: false }).nextTier, 'L0');
  assert.equal(computeDestructionTransition({ currentTier: 'L4', hasEntity: true, bridgeOverWater: true }).nextTier, 'L2');
  assert.equal(computeDestructionTransition({ currentTier: 'L2', isWater: true }).skipped, true);

  let state = createInitialState(baseMap);
  const liquidBodies = [{ id: 'river', polygon: rect(270, 90, 350, 170), isWater: true, waterLevelMeters: 0 }];

  // 1. Building: L4 -> L3 (rubble) -> L1 (scorch) -> L0 (crater) -> undo back to L1
  const h1 = commitProgressiveDamageEvent(state, blast('a1', 120, 120), baseMap.features, null, { liquidBodies });
  state = h1.state;
  assert.equal(deriveSceneState(state.sceneEvents).featureLayers['b-1'], 'L3');
  assert.equal(h1.event.layerOps[0].terrainTag, 'rubble');

  const h2 = commitProgressiveDamageEvent(state, blast('a2', 120, 120), baseMap.features, null, { liquidBodies });
  state = h2.state;
  assert.equal(deriveSceneState(state.sceneEvents).featureLayers['b-1'], 'L1');
  assert.equal(deriveSceneState(state.sceneEvents).l1Regions.length, 1);

  const h3 = commitProgressiveDamageEvent(state, blast('a3', 120, 120), baseMap.features, null, { liquidBodies });
  state = h3.state;
  const s3 = deriveSceneState(state.sceneEvents);
  assert.equal(s3.featureLayers['b-1'], 'L0');
  assert.equal(s3.craterRegions.length, 1);

  state = undoLastSceneEvent(state);
  assert.equal(deriveSceneState(state.sceneEvents).featureLayers['b-1'], 'L1');

  // 2. Open ground L2 -> L1 -> L0
  const g1 = commitProgressiveDamageEvent(state, blast('g1', 40, 40, 15), baseMap.features, null, { liquidBodies });
  state = g1.state;
  assert.equal(g1.transition.fromTier, 'L2');
  assert.equal(g1.transition.toTier, 'L1');

  const g2 = commitProgressiveDamageEvent(state, blast('g2', 40, 40, 15), baseMap.features, null, { liquidBodies });
  state = g2.state;
  assert.equal(g2.transition.fromTier, 'L1');
  assert.equal(g2.transition.toTier, 'L0');

  // 3. Water immune (no land crater generated)
  const beforeLen = state.sceneEvents.length;
  const wHit = commitProgressiveDamageEvent(state, blast('w1', 310, 130, 10), baseMap.features, null, { liquidBodies });
  assert.equal(wHit.transition.skipped, true);
  assert.equal(wHit.state.sceneEvents.length, beforeLen);

  // 4. Bridge over water collapses straight to L2 water without rubble or crater
  const brHit = commitProgressiveDamageEvent(state, blast('br1', 220, 120, 30), baseMap.features, null, { liquidBodies });
  assert.equal(brHit.event.layerOps[0].toTier, 'L2');
  assert.equal(brHit.event.layerOps[0].exposesWater, true);
  assert.equal(brHit.event.craterPolygon, undefined);
});

test('ruin resource resolution prefers ruinAssetId over ruinStyle and category fallbacks', () => {
  const artAssets = {
    ruins: {
      'house-ruin': { normal: 'assets/ruin-house.webp' },
      building: { normal: 'assets/ruin-generic.webp' },
    },
  };
  assert.equal(resolveRuinsResource(baseMap.features[0], artAssets).url, 'assets/ruin-house.webp');
  assert.equal(resolveRuinsResource({ id: 'x', category: 'building' }, artAssets).url, 'assets/ruin-generic.webp');
  assert.equal(resolveRuinsResource({ id: 't', category: 'vegetation', ruinAssetId: 'missing' }, artAssets), null);
});

test('legacy .rpgmap archive with ambience and stale street sprites loads gracefully without throwing', () => {
  const minimal = createMinimalReferencePackage();
  const data = {
    ...minimal,
    ambience: {
      sprites: ['assets/street/walk-01.webp'],
      routes: [{ points: [[10, 10], [20, 20]], people: 2, carts: 0 }],
    },
  };
  const assets = new Map([['assets/street/walk-01.webp', Buffer.from('legacy-sprite-bytes')]]);
  const bytes = buildMapArchive({ data, assets });
  const inspected = inspectMapArchive(bytes);
  assert.equal(inspected.manifest.id, minimal.id);
});
