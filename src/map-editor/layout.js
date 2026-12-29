// The editor and exported SVG agree on metres, aspect ratio and texture phase.
// Modular wall strips run along the wall. Ordinary tiles stay on world axes.
export function textureMode(item) {
  return item.textureMode || (item.kind === 'wall' ? 'strip'
    : item.terrain==='roof' ? 'cover' : ['tree','table'].includes(item.terrain) ? 'contain' : 'tile');
}

export function textureLayout(item,asset,meters) {
  const mode = textureMode(item);
  if (mode === 'cover' || mode === 'contain') {
    const outer = item.points.concat(...(item.islands || []).map(part => part[0]));
    const xs = outer.map(p => p[0]), ys = outer.map(p => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    const w = Math.max(...xs)-x, h = Math.max(...ys)-y;
    const angle = item.tileAngle || 0;
    const swap = Math.abs(angle%180) === 90;
    const width = swap ? h : w, height = swap ? w : h;
    return { x:x+(w-width)/2, y:y+(h-height)/2, width, height,
      ...(angle ? { transform:'rotate('+angle+' '+(x+w/2)+' '+(y+h/2)+')' } : {}),
      preserveAspectRatio:mode === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet' };
  }
  let [x,y] = item.tileOrigin || [0,0], angle = item.tileAngle || 0;
  let width = item.tileSize || meters*4, height = width*asset.height/asset.width;
  if (mode === 'strip') {
    const dx = item.end[0]-item.start[0], dy = item.end[1]-item.start[1];
    const rad = Math.atan2(dy,dx);
    height = item.thickness;
    width = item.tileSize || height*asset.width/asset.height;
    x = item.start[0]+Math.sin(rad)*height/2;
    y = item.start[1]-Math.cos(rad)*height/2;
    angle = rad * 180/Math.PI;
  }
  return {width,height,patternTransform:'translate('+x+' '+y+') rotate('+angle+')'};
}
