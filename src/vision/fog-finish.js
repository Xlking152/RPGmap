// A small, deterministic pigment field. No map pixels are sampled here.
function pigment(createCanvas) {
  const tile = createCanvas();
  tile.width = tile.height = 128;
  // Match the CPU-backed edge canvas so the pattern never forces a GPU readback on blur.
  const brush = tile.getContext('2d', { willReadFrequently: true });
  let seed = 3853;
  for (let i = 0; i < 85; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const x = seed & 127, y = seed >>> 12 & 127;
    const r = 3 + (seed >>> 25) * .14;
    const wash = brush.createRadialGradient(x,y,0,x,y,r);
    wash.addColorStop(0, 'rgba(112,126,129,.17)');
    wash.addColorStop(1, 'rgba(112,126,129,0)');
    brush.fillStyle = wash;
    brush.fillRect(x-r, y-r, r*2, r*2);
  }
  return tile;
}

export function createFogFinish(root, createCanvas = () => root.ownerDocument.createElement('canvas')) {
  let edge, paper, pattern;
  const selector = '[data-map-label],.feature-map-control';
  function reset() {
    root.querySelectorAll?.('[data-fog-hidden]').forEach(el => {
      delete el.dataset.fogHidden;
      el.style.removeProperty('visibility');
    });
  }
  function hideMovingLabels() {
    for (const el of root?.querySelectorAll(selector) || []) {
      if (el.dataset.fogHidden) continue;
      el.dataset.fogHidden = '1';
      el.style.visibility = 'hidden';
    }
  }
  function paint(target, canvas, width, height, moving) {
    if (!width || !height || !('filter' in target)) return;
    const w = Math.ceil(width / 5), h = Math.ceil(height / 5);
    edge ||= createCanvas();
    if (edge.width !== w || edge.height !== h) { edge.width = w; edge.height = h; }
    const small = edge.getContext('2d', { willReadFrequently: true });
    small.clearRect(0, 0, w, h);
    small.drawImage(canvas, 0, 0, w, h);

    // Suppress the whole label rather than leaving half a name on a fog boundary.
    // All labels are suppressed in motion. Avoid a synchronous SVG layout
    // after each roof mask update until we actually need screen coordinates.
    const labels = moving ? null : small.getImageData(0, 0, w, h).data;
    if (root) updateLabels(labels, width, height);

    // Only add pigment over the original mask. A blurred hole must never
    // lighten a previously opaque pixel, even with partial viewport updates.
    small.save();
    small.globalCompositeOperation = 'source-in';
    small.fillStyle = '#1b242a';
    small.fillRect(0, 0, w, h);
    small.globalCompositeOperation = 'source-atop';
    paper ||= pigment(createCanvas);
    pattern ||= small.createPattern(paper, 'repeat');
    small.fillStyle = pattern;
    small.fillRect(0, 0, w, h);
    small.restore();
    small.save();
    small.filter = 'blur(4px)';
    small.drawImage(edge, 0, 0);
    small.restore();
    target.globalAlpha = .74;
    target.drawImage(edge, 0, 0, width, height);

    // Soften the steps just inside the visible side of a slanted cut. Keep
    // the original 1:5 label samples and the foreground mask intact. Drawing
    // behind it leaves every opaque pixel byte-for-byte unchanged.
    small.save();
    small.globalCompositeOperation = 'source-out';
    small.filter = 'blur(1.25px)';
    small.drawImage(edge, 0, 0);
    small.restore();
    const previousBlend = target.globalCompositeOperation;
    target.globalCompositeOperation = 'destination-over';
    target.globalAlpha = .86;
    target.drawImage(edge, 0, 0, width, height);
    target.globalCompositeOperation = previousBlend;
    target.globalAlpha = .74;
    return labels;
  }
  function updateLabels(alpha, width, height) {
    if (!alpha) return hideMovingLabels();
    const w = Math.ceil(width / 5), h = Math.ceil(height / 5);
    const box = root.getBoundingClientRect();
    const entries = [...root.querySelectorAll(selector)].map(el => [el, el.getBoundingClientRect()]);
    for (const [el, rect] of entries) {
      if (!rect.width || !rect.height) continue;
      const left = Math.max(0, Math.floor((rect.left - box.left) * w / width));
      const top = Math.max(0, Math.floor((rect.top - box.top) * h / height));
      const right = Math.min(w, Math.ceil((rect.right - box.left) * w / width));
      const bottom = Math.min(h, Math.ceil((rect.bottom - box.top) * h / height));
      const threshold = el.hasAttribute('data-feature-control-id') ? 60 : 180;
      let hidden = left >= right || top >= bottom;
      for (let y = top; !hidden && y < bottom; y++) for (let x = left; x < right; x++) {
        if (alpha[(y*w+x)*4+3] > threshold) { hidden = true; break; }
      }
      if (hidden === (el.dataset.fogHidden === '1')) continue;
      if (hidden) {
        el.dataset.fogHidden = '1';
        el.style.visibility = 'hidden';
      } else {
        delete el.dataset.fogHidden;
        el.style.removeProperty('visibility');
      }
    }
  }
  return { paint, reset, updateLabels };
}
