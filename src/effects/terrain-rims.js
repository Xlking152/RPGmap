import { pointInPolygon } from '../engine/geometry.js';
import { ruinsBounds, ruinsPolygons } from '../render/ruins-geometry.js';
import { createRimPaint } from './rim-paint.js';
import { materialImages } from '../render/map-art.js';

const types = new Set(['fire', 'lightning', 'force', 'acid', 'cold', 'bludgeoning']);
const PIXEL_BUDGET = 5_000_000;
const MAX_VISIBLE = 96;

function seed(text) {
  let value = 2166136261;
  for (const letter of text) value = Math.imul(value ^ letter.codePointAt(0), 16777619);
  return value >>> 0;
}

// The same column already cuts every painted floor (including roof overhangs).
// Ignore its *clipped* slab copies, or there would be a second seam across it.
export function collectRims(scene, committed) {
  const sites = new Map();
  const columns = new Set();
  function add(hit, tier, floor) {
    if (!committed.has(hit.eventId)) return;
    const kind = types.has(hit.damageType) ? hit.damageType : null;
    const order = committed.get(hit.eventId);
    for (const polygon of ruinsPolygons(hit.polygon)) {
      const bounds = ruinsBounds([polygon]);
      if (!bounds || bounds.maxX <= bounds.minX || bounds.maxY <= bounds.minY) continue;
      const shape = JSON.stringify([floor, polygon]);
      const old = sites.get(shape);
      if (old && (old.tier < tier || (tier === old.tier && old.order > order))) continue;
      const key = JSON.stringify([tier, kind, shape]);
      sites.set(shape, { key, tier, floor, kind, bounds, polygon, order, seed: seed(shape) });
    }
  }
  for (const hit of scene.l1Regions || []) {
    columns.add(hit.eventId);
    add(hit, 'L1', null);
  }
  for (const hit of scene.craterRegions || []) {
    columns.add(hit.eventId);
    add(hit, 'L0', null);
  }
  for (const hit of [...(scene.floorSlabHits || []), ...(scene.roofBreaches || [])]) {
    if (!columns.has(hit.eventId)) add(hit, 'L4', hit.floorId);
  }
  return [...sites.values()].sort((a, b) => b.order - a.order);
}

export function rimQuality(level, enabled, reduced) {
  if (!enabled || reduced || level === 'off') return { limit: 0, fps: 0 };
  return level === 'low' ? { limit: 8, fps: 8 } : { limit: 24, fps: 12 };
}

function intersects(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

// Paint one footprint at a fixed world resolution. Pan, zoom and changes of
// floor reuse it. Stagger large history restores instead of blocking movement.
function bake(doc, painter, site, ppm, sheet, density) {
  const { polygon, bounds, kind, tier, seed } = site;
  const w = bounds.maxX - bounds.minX,
    h = bounds.maxY - bounds.minY;
  const unit = Math.min(ppm * density, 544 / Math.max(w, h));
  // Keep the same physical thickness on dense displays. Large cuts still
  // obey the original long-edge cap and share the same pixel budget.
  const k = Math.max(0.15, Math.min(Math.max(1,unit / ppm), (Math.max(w, h) * unit) / 70));
  const padding = Math.ceil(50 * k);
  const x = bounds.minX - padding / unit,
    y = bounds.minY - padding / unit;
  const bitmap = doc.createElement('canvas');
  bitmap.width = Math.ceil(w * unit) + padding * 2;
  bitmap.height = Math.ceil(h * unit) + padding * 2;
  const ctx = bitmap.getContext('2d', { willReadFrequently: true });
  const marks = [];
  for (const ring of polygon) {
    if (ring.length < 3) continue;
    const local = ring.map(([a, b]) => [(a - x) * unit, (b - y) * unit]);
    const points = painter.sample(local, seed, k);
    if (!points) continue;
    painter.staticEdge(ctx, points, tier === 'L0', seed, sheet, kind);
    if (!kind) continue;
    if (!sheet) painter.scars(ctx, points, kind, seed);
    for (const m of painter.anchorList(points, kind, seed)) {
      marks.push({ ...m, x: x + m.x / unit, y: y + m.y / unit, size: m.size / unit, alpha: sheet ? m.alpha * .38 : m.alpha });
    }
  }
  return {
    bitmap,
    x,
    y,
    w: bitmap.width / unit,
    h: bitmap.height / unit,
    marks,
    pixels: bitmap.width * bitmap.height,
  };
}

function drawTile(ctx, site, tile, visible, viewport) {
  // Clip the inside of adjacent blasts. A pit can have its own lip within
  // rubble, but neither rubble nor an old slab seam may cover a deeper cut.
  const blockers = visible.filter(
    (other) => other !== site && other.tier <= site.tier && intersects(site.bounds, other.bounds),
  );
  ctx.save();
  for (const other of blockers) {
    ctx.beginPath();
    ctx.rect(tile.x - 1, tile.y - 1, tile.w + 2, tile.h + 2);
    for (const ring of other.polygon) {
      ctx.moveTo(...ring[0]);
      for (let i = 1; i < ring.length; i++) ctx.lineTo(...ring[i]);
      ctx.closePath();
    }
    ctx.clip('evenodd');
  }
  ctx.drawImage(tile.bitmap, tile.x, tile.y, tile.w, tile.h);
  ctx.restore();
  return tile.marks.filter(
    (m) =>
      m.x + m.size / 2 > viewport.minX &&
      m.x - m.size / 2 < viewport.maxX &&
      m.y + m.size / 2 > viewport.minY &&
      m.y - m.size / 2 < viewport.maxY &&
      !blockers.some((b) => pointInPolygon(m, b.polygon)),
  );
}

// One non-interactive Leaflet canvas under the grid, fog, handles and tokens.
// The scene and network never receive frame state, timers, or raster data.
export function createTerrainRims({ doc, map, mapPackage }) {
  const win = doc.defaultView;
  const pane = map.getPane('basePane');
  const media = win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const painter = createRimPaint(doc);
  const canvas = doc.createElement('canvas');
  canvas.className = 'scene-terrain-rims leaflet-zoom-hide';
  canvas.setAttribute('aria-hidden', 'true');
  // Leaflet gives SVG 200 and canvas 100, even within the same base pane.
  Object.assign(canvas.style, { position: 'absolute', zIndex: '201', pointerEvents: 'none', display: 'none' });
  const front = canvas.getContext('2d');
  let density = 1;
  const ppm = 32 * (mapPackage.metersPerUnit || 1);
  const tiles = new Map(),
    views = new Map();
  let sites = [],
    activeFloor = null,
    job = 0,
    timer = 0,
    frame = 0,
    builds = 0,
    cachedPixels = 0,
    current = null;
  let quality = rimQuality('medium', true, false);
  let disposed = false,
    zooming = false;

  function invalidateTextures() {
    tiles.clear();
    views.clear();
    cachedPixels = 0;
  }
  const art = materialImages(doc, () => {
    invalidateTextures();
    refresh();
  });

  function getTile(site) {
    let tile = tiles.get(site.key);
    if (tile) tiles.delete(site.key);
    else {
      tile = bake(doc, painter, site, ppm, art.get('edges'), density);
      builds++;
      cachedPixels += tile.pixels;
    }
    tiles.set(site.key, tile);
    while (cachedPixels > PIXEL_BUDGET || tiles.size > MAX_VISIBLE) {
      const oldest = tiles.keys().next().value;
      cachedPixels -= tiles.get(oldest).pixels;
      tiles.delete(oldest);
    }
    return tile;
  }

  function stop() {
    if (job) win.cancelAnimationFrame(job);
    if (timer) win.clearTimeout(timer);
    job = timer = 0;
  }

  function animate() {
    timer = 0;
    if (!current || doc.hidden || disposed || zooming || !current.live.length) return;
    // Restore just the previous sprite rectangles. No readback and no SVG
    // invalidation, even when two animated clusters overlap.
    const { live, back } = current;
    for (const m of live) {
      const r = Math.ceil(m.size * 0.71) + 2;
      const x = Math.floor(m.x) - r,
        y = Math.floor(m.y) - r;
      front.clearRect(x, y, 2 * r, 2 * r);
      front.drawImage(back, x, y, 2 * r, 2 * r, x, y, 2 * r, 2 * r);
    }
    painter.draw(front, live, ++frame);
    timer = win.setTimeout(animate, 1000 / quality.fps);
  }

  function present(view, origin) {
    current = view;
    const { back, box } = view;
    if (canvas.width !== back.width) canvas.width = back.width;
    if (canvas.height !== back.height) canvas.height = back.height;
    if (!canvas.parentNode) pane.append(canvas);
    Object.assign(canvas.style, {
      display: 'block',
      left: origin.x + box.x + 'px',
      top: origin.y + box.y + 'px',
      width: box.w + 'px',
      height: box.h + 'px',
    });
    front.clearRect(0, 0, canvas.width, canvas.height);
    front.drawImage(back, 0, 0);
    animate();
  }

  function compose(warmOnly = false) {
    job = 0;
    const scale = map.getZoomScale(map.getZoom(), 0);
    const origin = map.latLngToLayerPoint({ lat: mapPackage.height, lng: 0 });
    const offset = map.containerPointToLayerPoint([0, 0]);
    const size = map.getSize();
    const viewport = {
      minX: Math.max(0, (offset.x - origin.x) / scale),
      minY: Math.max(0, (offset.y - origin.y) / scale),
      maxX: Math.min(mapPackage.width, (offset.x + size.x - origin.x) / scale),
      maxY: Math.min(mapPackage.height, (offset.y + size.y - origin.y) / scale),
    };
    const margin = 64 / ppm;
    const visible = sites
      .filter(
        (s) =>
          (!s.floor || s.floor === activeFloor) &&
          intersects(s.bounds, {
            minX: viewport.minX - margin,
            minY: viewport.minY - margin,
            maxX: viewport.maxX + margin,
            maxY: viewport.maxY + margin,
          }),
      )
      .slice(0, MAX_VISIBLE);
    if (!visible.length || viewport.maxX <= viewport.minX || viewport.maxY <= viewport.minY) {
      canvas.style.display = 'none';
      current = null;
      return;
    }
    const ratioLimit = Math.max(1, Math.min(2, win.devicePixelRatio || 1));
    if (density !== ratioLimit) {
      density = ratioLimit;
      invalidateTextures();
    }
    const signature = JSON.stringify([scale, viewport, visible.map((s) => s.order + ':' + s.seed), quality.limit]);
    if (views.has(signature)) {
      const view = views.get(signature);
      views.delete(signature);
      views.set(signature, view);
      present(view, origin);
      return;
    }
    if (warmOnly === true) {
      canvas.style.display = 'none';
      current = null;
      refresh();
      return;
    }
    const x = Math.floor(scale * Math.max(viewport.minX, Math.min(...visible.map((s) => s.bounds.minX)) - margin));
    const y = Math.floor(scale * Math.max(viewport.minY, Math.min(...visible.map((s) => s.bounds.minY)) - margin));
    const w =
      Math.ceil(scale * Math.min(viewport.maxX, Math.max(...visible.map((s) => s.bounds.maxX)) + margin)) - x;
    const h =
      Math.ceil(scale * Math.min(viewport.maxY, Math.max(...visible.map((s) => s.bounds.maxY)) + margin)) - y;
    if (w <= 0 || h <= 0) return;
    const ratio = Math.min(density, 1920 / Math.max(w, h), Math.sqrt(1_600_000 / (w * h)));
    const back = doc.createElement('canvas');
    back.width = Math.ceil(w * ratio);
    back.height = Math.ceil(h * ratio);
    const ctx = back.getContext('2d');
    const unit = scale * ratio;
    ctx.setTransform(unit, 0, 0, unit, -x * ratio, -y * ratio);
    let i = 0;
    const groups = [];
    function batch() {
      job = 0;
      const start = win.performance.now();
      do {
        const site = visible[i++];
        const marks = drawTile(ctx, site, getTile(site), visible, viewport);
        if (marks.length) groups.push(marks);
      } while (i < visible.length && win.performance.now() - start < 5);
      if (i < visible.length) {
        job = win.requestAnimationFrame(batch);
        return;
      }
      // Round-robin keeps a dense fire from using the entire animation budget.
      const live = [],
        still = [];
      for (let j = 0; groups.some((g) => j < g.length); j++) {
        for (const group of groups) {
          const m = group[j];
          if (!m) continue;
          const dest = live.length < quality.limit && m.size * unit >= 6 ? live : still;
          dest.push({ ...m, x: m.x * unit - x * ratio, y: m.y * unit - y * ratio, size: m.size * unit });
        }
      }
      ctx.resetTransform();
      painter.draw(ctx, still, null);
      const view = { back, box: { x, y, w, h }, live, count: visible.length, still: still.length };
      views.set(signature, view);
      if (views.size > 2) views.delete(views.keys().next().value);
      present(view, origin);
    }
    batch();
  }

  function refresh() {
    stop();
    if (disposed || doc.hidden || zooming || !sites.length) {
      canvas.style.display = 'none';
      current = null;
      return;
    }
    job = win.requestAnimationFrame(() => compose());
  }

  function configure() {
    const d = doc.documentElement.dataset;
    const level = doc.querySelector('[name="combatEffects"]')?.value;
    const next = rimQuality(level, d.rimMotion !== 'false', d.reduceMotion === 'true' || media?.matches);
    if (next.limit === quality.limit) return;
    quality = next;
    views.clear();
    refresh();
  }
  function zoomStart() {
    zooming = true;
    refresh();
  }
  function zoomEnd() {
    zooming = false;
    refresh();
  }

  function reset() {
    stop();
    sites = [];
    current = null;
    invalidateTextures();
    canvas.remove();
    canvas.width = canvas.height = 1;
  }
  function update(scene, committed) {
    const next = collectRims(scene, committed);
    if (next.length === sites.length && next.every((s, i) => s.key === sites[i].key)) return;
    if (!next.length) return reset();
    const keys = new Set(next.map((s) => s.key));
    for (const [key, tile] of tiles) {
      if (keys.has(key)) continue;
      tiles.delete(key);
      cachedPixels -= tile.pixels;
    }
    // Keep the previous finish on screen while an additional mark bakes.
    // Missing or replaced marks (including undo) must disappear immediately.
    if (sites.some((s) => !keys.has(s.key))) {
      canvas.style.display = 'none';
      current = null;
    }
    sites = next;
    views.clear();
    refresh();
  }
  function setFloor(id) {
    if (id === activeFloor) return;
    const was = activeFloor;
    activeFloor = id;
    if (!sites.some((s) => s.floor && (s.floor === id || s.floor === was))) return;
    if (views.size && !doc.hidden && !zooming) {
      // Swap a warm floor in the same paint as its SVG, without an empty frame.
      stop();
      compose(true);
    } else {
      canvas.style.display = 'none';
      current = null;
      refresh();
    }
  }

  map.on('moveend resize', refresh);
  map.on('zoomstart', zoomStart);
  map.on('zoomend', zoomEnd);
  doc.addEventListener('visibilitychange', refresh);
  doc.addEventListener('rpgmap:display-change', configure);
  doc.addEventListener('rpgmap:effects-level', configure);
  media?.addEventListener('change', configure);
  configure();
  function dispose() {
    disposed = true;
    art.clear();
    reset();
    map.off('moveend resize', refresh);
    map.off('zoomstart', zoomStart);
    map.off('zoomend', zoomEnd);
    doc.removeEventListener('visibilitychange', refresh);
    doc.removeEventListener('rpgmap:display-change', configure);
    doc.removeEventListener('rpgmap:effects-level', configure);
    media?.removeEventListener('change', configure);
  }
  function diagnostics() {
    return {
      builds,
      frame,
      visible: current?.count || 0,
      animated: current?.live.length || 0,
      static: current?.still || 0,
      cachedPixels,
      views: views.size,
      busy: Boolean(job),
      fps: quality.fps,
    };
  }
  return { update, setFloor, reset, dispose, diagnostics };
}
