import { buildCollisionField, isPhysicalStructure } from '../engine/wall-collision.js';
import { polygonBounds } from '../engine/geometry.js';
import { primaryFloorId, resolveFloorZRange, resolveTokenFloorId } from '../engine/floors.js';
import { deriveSceneState } from '../engine/state.js';
import { getFeatureState } from '../interaction/feature-state.js';
import { fieldFeatures, insideIntervals } from './field-space.js';

// Use remaining physical solids, independent of vision, fog and a walker's
// minimum clearance. Existing slab/height rules handle vertical propagation.
export function areaBarriers(scene, map, floorId, derived, coverage) {
  floorId ||= primaryFloorId(map);
  const structures = (map.features || []).filter(isPhysicalStructure);
  structures.push(...fieldFeatures(scene.fields, true));
  if (!structures.length && !scene.occlusionShapes?.length && !map.occlusionShapes?.length) return null;
  const base = resolveFloorZRange(map, floorId)?.[0] ?? 0;
  const app = { preferences: { featureStates: scene.featureStates } };
  const state = derived || deriveSceneState(scene.sceneEvents || []);
  const solids = [];
  buildCollisionField({ mapPackage: map, structures, featureStates: scene.featureStates, metersPerUnit: map.metersPerUnit || 1 },
    state, scene.occlusionShapes, { floorId, areaEffect: true, areaBounds: polygonBounds(coverage) },
    f => getFeatureState(app, f, state), (_, { polygon, holes, top }) => {
      solids.push({ floorId, base, height: top - base, bounds: polygonBounds(polygon), region: [[polygon, ...holes]] });
    });
  const point = p => ({ x: p.x, y: p.y, floorId, elevationMeters: p.elevationMeters ?? base });
  return (from, to, impact = false) => {
    if (!from || !to || from.x === to.x && from.y === to.y) return false;
    if (to.placement && resolveTokenFloorId(to, map) !== floorId) return false;
    const a = point(from), b = point(to);
    // A destructive spell may touch the surface it is aimed at. Even another
    // arm of that same wall must block if the ray exits and then re-enters.
    return solids.some(s => insideIntervals(s, a, b).some(([, end]) => !impact || end < 1));
  };
}
