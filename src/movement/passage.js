import { calibratedGrid, gridCenter, gridFootprintFits, gridPoint } from '../engine/tactical-grid.js';
import { primaryFloorId } from '../engine/floors.js';
import { tokenDiameterMeters } from '../elevation/model.js';

const eps = 2e-6;
export const bodyWidth = t => Math.max(tokenDiameterMeters(t), Number(t?.diameterMeters) || 0);
const span = (t,map) => Math.ceil(bodyWidth(t)/map.gridSizeMeters);
const delta = (a,b,g) => gridPoint([a.x-b.x,a.y-b.y],g,true,true).map(Math.abs);

export function reachesOpening(t,p,map) {
  if (!p || !t || t.placement!=='map' || t.locked) return false;
  const grid = calibratedGrid(map);
  const distance = Math.hypot(p.x-t.x,p.y-t.y)*(map.metersPerUnit || 1);
  if (!(distance <= 1.5 + bodyWidth(t)/2 + eps)) return false;
  if (map.gridSnap!=='cell') return true;
  return !!grid && Math.max(...delta(t,p,grid)) <= (span(t,map)/2 + 1)*grid.meters + eps;
}

export function vacant(scene,map,t,p,floorId) {
  const grid = map.gridSnap==='cell' && calibratedGrid(map);
  if (grid && !gridFootprintFits(map,grid,p,bodyWidth(t))) return false;
  return !(scene.tokens || []).some(other => {
    if (other===t || (t.id!=null && other.id===t.id) || other.placement!=='map' ||
        (other.floorId || primaryFloorId(map))!==floorId) return false;
    if (grid) return Math.max(...delta(other,p,grid)) + eps < (span(other,map)+span(t,map))*grid.meters/2;
    return Math.hypot(other.x-p.x,other.y-p.y)*(map.metersPerUnit || 1)+eps < (bodyWidth(t)+bodyWidth(other))/2;
  });
}

// For a rim or sill, project onto the first row clear of the edge. For
// a floor link, take the ring touching the exit cell. Never expand the ring.
export function adjacentLandings(map,t,exit,preferred,normal) {
  const scale = map.metersPerUnit || 1;
  const grid = map.gridSnap==='cell' ? calibratedGrid(map) : null;
  if (!grid && map.gridSnap==='cell') return [];
  const result = [], radius = bodyWidth(t)/2/scale;
  const step = grid?.meters || 1.5/scale;
  const slots = grid ? span(t,map) : 1;
  const centre = grid ? gridCenter(exit,grid) : exit;
  const around = grid ? gridCenter(preferred,grid,1,slots) : preferred;
  for (const i of [0,-1,1]) for (const j of [0,-1,1]) {
    let p;
    if (normal) {
      const [dx,dy] = grid ? gridPoint([i*step,j*step],grid,false,true) :
        [-normal.y*i*step,normal.x*i*step];
      if (!grid && j) continue;
      p = {x:around.x+dx,y:around.y+dy};
      const x=p.x-exit.x, y=p.y-exit.y;
      const along=x*normal.x+y*normal.y, across=Math.abs(x*normal.y-y*normal.x);
      if (along<radius-eps || along>=radius+step-eps || across>step+eps) continue;
    } else {
      if (!i && !j) continue;
      const offset = grid ? (slots+1)*step/2 : radius+step/2;
      const [dx,dy] = grid ? gridPoint([i*offset,j*offset],grid,false,true) : [i*offset,j*offset];
      p = {x:centre.x+dx,y:centre.y+dy};
      if (grid) p=gridCenter(p,grid,1,slots);
    }
    result.push({x:+p.x.toFixed(6),y:+p.y.toFixed(6)});
  }
  const distance = p => Math.hypot(p.x-preferred.x,p.y-preferred.y);
  return result.sort((a,b)=>distance(a)-distance(b) || a.x-b.x || a.y-b.y);
}
