import { listRoofAutoHideZones } from '../../src/engine/floors.js';
import { pointInPolygon } from '../../src/engine/geometry.js';
import { openingFrame } from '../../src/engine/opening-frame.js';

// Presentation only, after the caller has verified the legacy archive.
// Match the editor's sides() test: both 1 m standing spots must fit under
// the same roof as the door. The eaves also cover exterior door frames.
export function withInteriorDoorZones(map) {
  const zones = listRoofAutoHideZones(map);
  if (!zones.length) return map;
  const levels = new Map(map.floors.map(f => [f.id, f.floorIndex]));
  const features = map.features.map(feature => {
    if (feature.interaction?.kind !== 'door' || feature.interiorZoneId !== undefined) return feature;
    const points = feature.geometry?.points;
    const frame = openingFrame(points);
    if (!frame) return feature;
    const { cx, cy, dx, dy, depth } = frame;
    const r = depth / 2 + (.5 + .15) / (map.metersPerUnit || 1);
    const probes = [...points, [cx + dy*r, cy - dx*r], [cx - dy*r, cy + dx*r]];
    const roofs = zones.filter(z => levels.get(z.floorId) > levels.get(feature.floorId)
      && probes.every(p => pointInPolygon(p, z.polygon)));
    return roofs.length === 1 ? Object.freeze({ ...feature, interiorZoneId: roofs[0].id }) : feature;
  });
  if (features.every((f, i) => f === map.features[i])) return map;
  return Object.freeze({ ...map, features: Object.freeze(features) });
}
