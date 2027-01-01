// Keep a margin around the camera so normal pans only translate Leaflet's
// pane. Only explicitly bounded paint groups can sleep outside this margin.
export function artworkWindow(x, y, width, height, fullWidth, fullHeight, old) {
  if (Math.max(fullWidth, fullHeight) <= 8192) return null;
  if (old && (x >= old.left || old.left === 0) && (y >= old.top || old.top === 0) &&
      (x + width <= old.right || old.right === fullWidth) &&
      (y + height <= old.bottom || old.bottom === fullHeight)) return old;
  const axis = (start, size, limit) => {
    const lo = Math.min(limit - 1, Math.max(0, Math.floor(start - .75 * size)));
    return [lo, Math.max(lo + 1, Math.min(limit, Math.ceil(start + 1.75 * size)))];
  };
  const [left, right] = axis(x, width, fullWidth);
  const [top, bottom] = axis(y, height, fullHeight);
  return {left, top, right, bottom};
}

export function followArtwork(map, layer, svg, {width, height}, bounds, latLngBounds, onBoundary) {
  const original = svg.getAttribute?.('viewBox');
  // Custom coordinate systems and percentage-based geometry depend on
  // the original root viewport. Leave their normal SVGOverlay intact.
  if (original?.trim().split(/[ ,]+/).map(Number).join(' ') !== [0,0,width,height].join(' ') ||
      !layer?.setBounds ||
      svg.querySelector(':is(rect,image,svg,use,ellipse,circle,line):is([width*="%"],[height*="%"],[x*="%"],[y*="%"],[cx*="%"],[cy*="%"],[r*="%"])')) return;
  const overflow = svg.style.overflow, threshold = map.options.zoomAnimationThreshold;
  // Leave existing floor and damage state on the children intact. Skip
  // authored display overrides, transformed groups and malformed metadata.
  const chunks = [];
  for (const node of svg.querySelectorAll?.(':scope > g[data-art-bounds]') ?? []) {
    const box = node.getAttribute('data-art-bounds').trim().split(/\s+/).map(Number);
    const [x,y,r,b] = box;
    if (box.length === 4 && box.every(Number.isFinite) && r > x && b > y &&
        !node.hasAttribute('transform') && !node.hasAttribute('display') && !node.style.display)
      chunks.push({node,x,y,r,b,hidden:false});
  }
  let last = null, scale, display;
  let outside = false;
  function update() {
    const zoom = map.getZoom(), next = 2 ** zoom;
    // A large animated jump forces Chromium to rasterize successive giant
    // surfaces. Keep smooth fractional steps and pinch, and paint the final
    // frame directly for jumps beyond the buffered region.
    map.options.zoomAnimationThreshold = Math.max(width,height) * next > 4096
      ? Math.min(.75, threshold) : threshold;
    const point = map.containerPointToLatLng([0,0]), size = map.getSize();
    const x = point.lng * next, y = (height - point.lat) * next;
    // Retain the last crop for a return trip. Do not rasterize a phantom
    // border strip or invalidate the authored visibility of any child.
    if (x >= width*next || y >= height*next || x+size.x <= 0 || y+size.y <= 0) {
      if (!outside) {
        display = svg.style.display;
        svg.style.display = 'none';
        outside = true;
        onBoundary?.();
      }
      return;
    }
    if (outside) {
      svg.style.display = display;
      outside = false;
      onBoundary?.();
    }
    const region = artworkWindow(x, y, size.x, size.y,
      width * next, height * next, next === scale ? last : null);
    if (last === region) return;
    last = region;
    scale = next;
    for (const chunk of chunks) {
      const {node,x,y,r,b} = chunk;
      const hidden = !!region && (r*next < region.left || b*next < region.top ||
        x*next > region.right || y*next > region.bottom);
      if (hidden === chunk.hidden) continue;
      if (hidden) node.setAttribute('display','none');
      else node.removeAttribute('display');
      chunk.hidden = hidden;
    }
    if (!region) {
      svg.setAttribute('viewBox', original);
      svg.style.overflow = overflow;
      layer.setBounds(bounds);
      return;
    }
    const {left,top,right,bottom} = region;
    svg.style.overflow = 'hidden';
    svg.setAttribute('viewBox', [left/scale, top/scale, (right-left)/scale, (bottom-top)/scale].join(' '));
    layer.setBounds(latLngBounds([height-bottom/scale,left/scale],[height-top/scale,right/scale]));
  }
  map.on('move zoom resize viewreset zoomend', update);
}
