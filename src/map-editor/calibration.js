// Pixel and viewport coordinates increase downwards, as in the drawing SVG.
// A single uniform scale prevents stretching the two axes independently.
const round = x => Math.round(x * 1e8) / 1e8;

export function imageMatrix(layer) {
  const radians = layer.angle * Math.PI / 180;
  const c = Math.cos(radians) * layer.unit, s = Math.sin(radians) * layer.unit;
  return [c,s,-s,c,layer.x,layer.y];
}

export function onMap(layer, [x, y]) {
  const [a,b,c,d,u,v] = imageMatrix(layer);
  return [round(u+a*x+c*y),round(v+b*x+d*y)];
}

export function onImage(layer, [x, y]) {
  const [a,b,,,u,v] = imageMatrix(layer);
  const sq = layer.unit ** 2;
  return [round((a*(x-u)+b*(y-v))/sq),round((-b*(x-u)+a*(y-v))/sq)];
}

export function frameCorners(layer, asset) {
  return [[0,0],[asset.width,0],[asset.width,asset.height],[0,asset.height]].map(p => onMap(layer,p));
}

export function fitImage(asset, [width,height], angle = 0) {
  const zero = { x:0, y:0, angle, unit:1 };
  const [a,b] = imageMatrix(zero).map(Math.abs);
  const unit = Math.min(width/(asset.width*a + asset.height*b),height/(asset.width*b + asset.height*a));
  const [x,y] = onMap({ ...zero, unit },[asset.width/2,asset.height/2]);
  return { x:round(width/2-x), y:round(height/2-y), angle, unit };
}

export function setImageAnchor(layer, pixel, target) {
  const [x,y] = onMap({ ...layer, x:0, y:0 },pixel);
  return { ...layer, x:round(target[0]-x), y:round(target[1]-y) };
}

// The first mark stays put unless the author supplies an explicit map origin.
export function calibrateImage(layer, a, b, meters, axis = 'keep', anchor = a) {
  // A screen-to-map round trip can shift a pixel mark by a few ten-thousandths.
  // A spurious 36.0000015 m extent would otherwise add an entire grid column.
  const mark = point => onImage(layer,point).map(n => Math.abs(n-Math.round(n)) < .001 ? Math.round(n) : n);
  const p = mark(a), q = mark(b);
  const dx = q[0]-p[0], dy = q[1]-p[1], span = Math.hypot(dx,dy);
  if (span < 1e-5 || !Number.isFinite(meters) || meters <= 0) throw new Error('请标出两个不同的点并填写实际距离。');
  let angle = layer.angle;
  if (axis !== 'keep') {
    angle = (axis === 'vertical' ? 90 : 0) - Math.atan2(dy,dx)*180/Math.PI;
    angle += 180 * Math.round((layer.angle-angle)/180);
  }
  return setImageAnchor({ ...layer, angle:round(angle%360), unit:meters/span },p,anchor === a ? onMap(layer,p) : anchor);
}

export function snapToImage(layer, point, delta = false) {
  const frame = delta ? { ...layer, x:0, y:0 } : layer;
  return onMap(frame,onImage(frame,point).map(Math.round));
}

// Grow only the outer bounds. No existing map geometry or grid origin moves.
export function frameOnMap(layer, asset, grid) {
  const corners = frameCorners(layer,asset);
  const shifts = [0,1].map(i => Math.max(0,-Math.min(...corners.map(p => p[i]))));
  if (grid.extentMeters) {
    const extentMeters=grid.extentMeters.map((n,i)=>Math.max(n,Math.ceil((shifts[i]+Math.max(...corners.map(p=>p[i]))-1e-7)*1000)/1000));
    return {layer:{...layer,x:round(layer.x+shifts[0]),y:round(layer.y+shifts[1])},grid:{...grid,extentMeters}};
  }
  const [cols,rows] = [0,1].map(i => Math.max(i ? grid.rows : grid.cols,
    Math.ceil((shifts[i]+Math.max(...corners.map(p => p[i]))-1e-7)/grid.meters)));
  if (cols > 256 || rows > 256) throw new Error('整图超过 256 格，请调整格距、标定长度或选择允许裁切。');
  return { layer:{ ...layer,x:round(layer.x+shifts[0]),y:round(layer.y+shifts[1]) }, grid:{...grid,cols,rows} };
}
