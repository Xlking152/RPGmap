import { createContinuousMaskRenderer } from './mask-renderer.js';
import { createFogFinish } from './fog-finish.js';

// The visibility worker can finish a room's daylight mask before
// transferring it. Never send room artwork, DOM nodes or other viewers' fog.
const options = { willReadFrequently: true };
let surface, masks, finish;
export function roomFrame(request, geometry, key) {
  const { roomView: view, source } = request;
  if (!view || !geometry || geometry.fallback || geometry.illumination?.mode !== 'all'
    || typeof OffscreenCanvas !== 'function') return null;
  const { width, height, dpr, scaleX, scaleY, zero, radiusUnits, rects, palette } = view;
  try {
    surface ||= new OffscreenCanvas(1, 1);
    if (surface.width !== width * dpr) surface.width = width * dpr;
    if (surface.height !== height * dpr) surface.height = height * dpr;
    const ctx = surface.getContext('2d', options);
    if (!ctx || !('filter' in ctx)) return null;
    masks ||= createContinuousMaskRenderer(null, options);
    finish ||= createFogFinish(null, () => new OffscreenCanvas(1, 1));
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = palette.unexplored;
    ctx.fillRect(0,0,width,height);
    for (const blend of ['destination-out','source-over']) {
      ctx.globalCompositeOperation = blend;
      ctx.fillStyle = blend === 'destination-out' ? '#000' : palette.explored;
      for (let i = 0; i < rects.length; i += 4) ctx.fillRect(rects[i],rects[i+1],rects[i+2],rects[i+3]);
    }
    const viewport = { scaleX, scaleY,
      project: (x,y) => ({x:zero.x+x*scaleX, y:zero.y+y*scaleY}),
      unproject: (x,y) => ({x:(x-zero.x)/scaleX, y:(y-zero.y)/scaleY}) };
    ctx.globalCompositeOperation = 'destination-out';
    masks.draw(ctx, {key,geometry,source,radiusUnits,kind:'precise',viewport,width,height,dpr});
    ctx.globalCompositeOperation = 'source-over';
    // Keep the unblurred lookup paired with the same frame. Only the
    // window knows the final screen bounds of the labels and door controls.
    const labels = finish.paint(ctx,surface,width,height,false);
    if (ctx.isContextLost?.() || !labels) throw new Error();
    return { bitmap: surface.transferToImageBitmap(), labels };
  } catch {
    // GPU/context loss must not turn a failed paint into a visible opening.
    surface = masks = finish = null;
    return null;
  }
}
