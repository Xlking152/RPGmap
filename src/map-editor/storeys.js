// Floor ids are stable across insertion and renumbering. Ordinal 1 is
// street level, 0 is B1. Only the display name changes when a level moves.
export const STREET = 'L4-1', ROOF = 'L4-roof';
export const levelOf = o => o?.floorId || STREET;
export const viewOf = o => o?.terrain === 'roof' ? ROOF : levelOf(o);
export const floorName = n => n > 0 ? n + 'F' : 'B' + (1 - n);
export const storeys = p => p.floors || [{ id:STREET,n:1,height:3 }];

export function levels(p) {
  const floors = [...storeys(p)].sort((a,b) => a.n-b.n);
  let z = -floors.filter(f => f.n < 1).reduce((s,f) => s+f.height,0);
  return floors.map(f => {
    const level = { ...f, label:f.name || floorName(f.n), baseElevationMeters:Math.round(z*1e6)/1e6 };
    z += f.height;
    return level;
  });
}

export function views(p) {
  const list = levels(p);
  if (p.objects.some(o => o.terrain === 'roof')) list.push({ id:ROOF, label:'屋顶', isRoof:true });
  return list;
}

export function floorProject(p,id) {
  return { ...p, objects:p.objects.filter(o => viewOf(o) === id),
    backgrounds:p.backgrounds?.filter(o => levelOf(o) === id) };
}

export { gridPoint } from '../engine/tactical-grid.js';
