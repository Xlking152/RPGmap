// The scene and the editor use the same calibrated metre coordinates. Delta
// vectors rotate like points but must never receive the origin translation.
export function gridPoint([x,y], grid, inverse = false, delta = false) {
  const [ox,oy] = !delta && grid.origin || [0,0];
  const angle = (grid.angle || 0)*Math.PI/180, c = Math.cos(angle), s = Math.sin(angle);
  return inverse ? [(x-ox)*c+(y-oy)*s,(y-oy)*c-(x-ox)*s] : [ox+x*c-y*s,oy+x*s+y*c];
}

export function calibratedGrid(map) {
  if (map?.gridMode!=='tactical' || !Number.isFinite(map.gridSizeMeters) || map.gridSizeMeters<=0) return null;
  return { meters:map.gridSizeMeters/(map.metersPerUnit || 1),
    angle:Number.isFinite(map.gridRotationDeg) ? map.gridRotationDeg%360 : 0,
    origin:Array.isArray(map.gridOrigin) && map.gridOrigin.length===2 && map.gridOrigin.every(n => Number.isFinite(n) && Math.abs(n)<=1e6)
      ? map.gridOrigin : [0,0] };
}

export function gridCenter(point,grid,stride=1,span=1) {
  const offset = span%2 ? .5 : 0;
  const [x,y] = gridPoint(gridPoint([point.x,point.y],grid,true)
    .map(v => (Math.round((v/grid.meters-offset)/stride)*stride+offset)*grid.meters),grid);
  return {x:+x.toFixed(6),y:+y.toFixed(6)};
}

// The outer border must contain every occupied cell, including the
// corners of a rotated footprint. Wall clearance still uses the real token.
export function gridFootprintFits(map,grid,{x,y},diameterMeters=1) {
  const span=Math.ceil(diameterMeters/map.gridSizeMeters);
  const angle=grid.angle*Math.PI/180;
  const half=span*grid.meters*(Math.abs(Math.cos(angle))+Math.abs(Math.sin(angle)))/2;
  return Math.min(x,y,map.width-x,map.height-y)+2e-6>=half;
}

// Clip grid lines in world coordinates. Extents in rotated grid coordinates
// alone would draw long diagonals outside the actual map.
export function calibratedLines(grid,step,bounds,axes) {
  if (!(step>0) || !Number.isFinite(step)) return;
  const [[x0,x1],[y0,y1]] = bounds;
  const corners = [[x0,y0],[x0,y1],[x1,y0],[x1,y1]].map(p => gridPoint(p,grid,true));
  for (const i of [0,1]) {
    const v = corners.map(p => p[i]);
    const d = gridPoint(i ? [1,0] : [0,1],grid,false,true);
    const last = Math.floor(Math.max(...v)/step+1e-7);
    const first = Math.ceil(Math.min(...v)/step-1e-7);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last-first>8192) continue;
    for (let n=first;n<=last;n++) {
      const start = gridPoint(i ? [0,n*step] : [n*step,0],grid);
      let lo = -Infinity, hi = Infinity;
      for (const j of [0,1]) {
        if (Math.abs(d[j]) < 1e-10) continue;
        const ts = bounds[j].map(t => (t-start[j])/d[j]);
        lo = Math.max(lo,Math.min(...ts));
        hi = Math.min(hi,Math.max(...ts));
      }
      if (hi>lo) axes[i].push([lo,hi].map(t => ({x:start[0]+t*d[0],y:start[1]+t*d[1]})));
    }
  }
}
