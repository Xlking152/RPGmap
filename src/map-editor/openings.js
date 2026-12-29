import { alongWall, distance, doorOffset, round, sizeOf } from './project.js';
import { gridPoint, levelOf } from './storeys.js';
import { pointInPolygon } from '../engine/geometry.js';

export function sides(wall,slot,diameter=1) {
  const [x,y] = alongWall(wall,slot.offset);
  const r = (wall.thickness+diameter)/2+.15, length = distance(wall.start,wall.end);
  return [1,-1].map(s => [x+s*r*(wall.end[1]-wall.start[1])/length,
    y-s*r*(wall.end[0]-wall.start[0])/length].map(round));
}

// Intersect the local wall axis with nearby lines through cell centres.
// The cursor never changes the grid, the width, or an adjacent aperture.
export function alignOpening(project,wall,item,point=alongWall(wall,item.offset),diameter=1) {
  const {grid,objects} = project, m = grid.meters;
  const start = gridPoint(wall.start,grid,true), end = gridPoint(wall.end,grid,true);
  const len = distance(start,end);
  const t = doorOffset(wall,point,null,false);
  const offsets = new Set();
  for (const i of [0,1]) {
    const axis = (end[i]-start[i])/len;
    if (Math.abs(axis)<1e-7) continue;
    const cell = Math.floor(round((start[i]+axis*t)/m));
    for (const j of [0,1,-1]) {
      const pos = round(((cell+j+.5)*m-start[i])/axis);
      if (Math.abs(pos-t)<=m+1e-6) offsets.add(pos);
    }
  }
  const unit = sizeOf(grid);
  const blockers = objects.filter(o => levelOf(o)===levelOf(wall) && o!==wall && o.id!==wall.id && o.id!==item.id);
  const preference = doorOffset(wall,point,grid);
  let reason = '墙端没有足够余量';
  for (const offset of [...offsets].sort((a,b) => Math.abs(a-t)-Math.abs(b-t) ||
    Math.abs(a-preference)-Math.abs(b-preference))) {
    const margin = item.width/2+.025;
    if (offset<margin || offset>len-margin) continue;
    if (blockers.some(o => o.wallId===wall.id && Math.abs(offset-o.offset)<(item.width+o.width)/2+.025)) {
      reason='与相邻门窗冲突'; continue;
    }
    const landings = sides(wall,{...item,offset},diameter);
    const clearance = diameter/2;
    if (landings.some(p => p.some((v,i) => v<clearance || v>unit[i]-clearance) || blockers.some(o => {
      if (o.terrain==='pond') return pointInPolygon(p,o.points) &&
        !blockers.some(b => b.terrain==='bridge' && pointInPolygon(p,b.points));
      if (o.kind!=='wall') return false;
      const u = Math.min(distance(o.start,o.end),Math.max(0,doorOffset(o,p,null,false)));
      return distance(p,alongWall(o,u))<clearance+o.thickness/2-1e-6;
    }))) { reason='两侧站位受阻'; continue; }
    return {offset,landings,shift:round(offset-t)};
  }
  return {reason:reason+'，可按住 Alt 保留手动位置。'};
}
