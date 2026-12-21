import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CRATER_DEPTH_STEP_FEET,
  CRATER_DEPTH_STEP_METERS,
  effectiveObserverElevationMeters,
  normalizeElevationMeters,
  terrainElevationAt,
} from '../src/elevation/model.js';
import {
  deriveL0DepthBands,
  deriveSceneState,
} from '../src/engine/state.js';
import {
  distance2dMeters,
  inspectLineOfSight,
  perceptionLevelAtPoint,
  sphereGroundRadiusMeters,
  visionOccludersForSource,
} from '../src/spatial/kernel.js';

const rect = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];

test('negative elevation is supported continuously without clamping to zero', () => {
  assert.equal(normalizeElevationMeters(-3.5), -3.5);
  assert.equal(normalizeElevationMeters(-1.524), -1.524);

  const mapPkg = {
    terrainElevationZones: [
      { id: 'basin', kind: 'depression', elevationMeters: -2.0, polygon: rect(0, 0, 50, 50) },
      { id: 'hill', kind: 'hill', elevationMeters: 10, polygon: rect(100, 100, 150, 150) },
    ],
  };
  assert.equal(terrainElevationAt({ x: 25, y: 25 }, mapPkg), -2);
  assert.equal(terrainElevationAt({ x: 125, y: 125 }, mapPkg), 10);
  assert.equal(effectiveObserverElevationMeters({ x: 125, y: 125, elevationMeters: 0 }, mapPkg), 10);
});

test('L0 crater overlap deepens continuously in -5ft (-1.524m) steps: -5 -> -10 -> -15ft', () => {
  const bands = deriveL0DepthBands([
    { polygon: rect(0, 0, 40, 40) },
    { polygon: rect(10, 10, 50, 50) },
    { polygon: rect(15, 15, 35, 35) },
  ]);
  const hitCounts = new Set(bands.map(b => b.hitCount));
  assert.ok(hitCounts.has(1));
  assert.ok(hitCounts.has(2));
  assert.ok(hitCounts.has(3));
  const deep3 = bands.find(b => b.hitCount === 3);
  assert.equal(deep3.depthFeet, -3 * CRATER_DEPTH_STEP_FEET);
  assert.equal(deep3.depthMeters, Math.round(-3 * CRATER_DEPTH_STEP_METERS * 1000) / 1000);

  // Sample terrain elevation at triple-hit center
  const scene = deriveSceneState([
    { id: 'e1', type: 'damage', areaSnapshot: { id: 'a', shape: 'circle', origin: { x: 20, y: 20 }, radius: 10, craterEnabled: true }, objectIds: [], clipHits: [], craterPolygon: rect(0, 0, 40, 40) },
    { id: 'e2', type: 'damage', areaSnapshot: { id: 'b', shape: 'circle', origin: { x: 20, y: 20 }, radius: 10, craterEnabled: true }, objectIds: [], clipHits: [], craterPolygon: rect(10, 10, 50, 50) },
    { id: 'e3', type: 'damage', areaSnapshot: { id: 'c', shape: 'circle', origin: { x: 20, y: 20 }, radius: 10, craterEnabled: true }, objectIds: [], clipHits: [], craterPolygon: rect(15, 15, 35, 35) },
  ]);
  assert.equal(terrainElevationAt({ x: 25, y: 25 }, null, scene), -4.572);
});

test('2D planar cylinder vision ignores elevation slant shrink and crest filter ignores lower obstacles', () => {
  // 2D distance ignores height difference; sphereGroundRadiusMeters returns planar range
  assert.equal(distance2dMeters({ x: 0, y: 0, elevationMeters: 0 }, { x: 10, y: 0, elevationMeters: 30 }, 1), 10);
  assert.equal(sphereGroundRadiusMeters(20, 15), 20);
  assert.equal(sphereGroundRadiusMeters(20, 25), 20);

  // Observer at high elevation still perceives ground target inside 2D radius
  const level = perceptionLevelAtPoint({
    vision: { x: 0, y: 0, elevationMeters: 30, preciseRangeMeters: 20, vagueRangeMeters: 20 },
    target: { x: 18, y: 0, elevationMeters: 0 },
    ambient: 'normal',
  });
  assert.equal(level, 'precise');

  // Crest filter ignores obstacle with topElevationMeters <= observerElevation
  const lowWall = { id: 'wall-low', kind: 'wall', blockingHeightMeters: 5, polygon: rect(8, -5, 12, 5) };
  const tallWall = { id: 'wall-tall', kind: 'wall', blockingHeightMeters: 15, polygon: rect(16, -5, 20, 5) };
  const filtered = visionOccludersForSource(
    { x: 0, y: 0, elevationMeters: 10 },
    [lowWall, tallWall],
    1,
  );
  assert.deepEqual(filtered.map(o => o.id), ['wall-tall']);

  // Ground observer at 0m is still blocked by low wall
  assert.equal(inspectLineOfSight({
    from: { x: 0, y: 0, elevationMeters: 0 },
    to: { x: 15, y: 0, elevationMeters: 0 },
    occluders: [lowWall],
    applySourceHostExemption: true,
  }).clear, false);

  // Hilltop observer at 10m sees cleanly over low 5m wall
  assert.equal(inspectLineOfSight({
    from: { x: 0, y: 0, elevationMeters: 10 },
    to: { x: 15, y: 0, elevationMeters: 0 },
    occluders: [lowWall],
    applySourceHostExemption: true,
  }).clear, true);
});
