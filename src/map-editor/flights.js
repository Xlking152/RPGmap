import { pointInPolygon } from '../engine/geometry.js';
import { levelOf, storeys, STREET } from './storeys.js';

// A flight belongs to the departure floor. Its upstairs landing shares the
// same identity and damage state. It is never a second interactive object.
export function flights(p) {
  const floors = storeys(p), next = new Map(floors.map(f => [f.id,floors.find(u => u.n===f.n+1)]));
  const slabs = p.objects.filter(o => o.terrain==='slab');
  const up = new Map(), down = new Map();
  for (const stair of p.objects) {
    if (stair.kind!=='stair' || stair.disabled) continue;
    const target = next.get(levelOf(stair));
    if (!target) continue;
    const slab = slabs.find(a => levelOf(a)===target.id &&
      (!stair.buildingId || !a.buildingId || stair.buildingId===a.buildingId) && pointInPolygon(stair.end,a.points));
    // The street can also support a basement staircase without a building.
    if (!slab && target.id!==STREET) continue;
    up.set(stair.id,target);
    if (slab) {
      if (!down.has(slab.id)) down.set(slab.id,[]);
      down.get(slab.id).push(stair);
    }
  }
  return {up,down};
}
