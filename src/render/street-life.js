import { createVisionViewport } from '../vision/viewport.js';
import { deriveSceneState } from '../engine/state.js';
import { normalizePolygonGeometry, pointInPolygon } from '../engine/geometry.js';
import { segmentIntersectionT } from '../spatial/kernel.js';
import { readRuntimeState } from '../engine/state-access.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { getFeatureState } from '../interaction/feature-state.js';

const preference = 'rpgmap.ambientMotion';
const cadence = 1000 / 12;

// Distance, not segment index, drives the walk cycle on irregularly sampled roads.
export function makeStreetRoute(route) {
  let length = 0;
  const segments = route.points.slice(1).map(([x, y], index) => {
    const [a, b] = route.points[index];
    const size = Math.hypot(x - a, y - b);
    const start = length;
    length += size;
    return { a, b, start, end: length, dx: (x - a) / size, dy: (y - b) / size };
  });
  const stops = (route.stops || []).map(i => i ? segments[i - 1].end : 0).sort((a, b) => a - b);
  const xs = route.points.map(p => p[0]), ys = route.points.map(p => p[1]);
  return { ...route, length, segments, stops,
    bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}

export function streetPose(route, distance, direction, lane) {
  const s = route.segments.find(item => distance <= item.end) || route.segments.at(-1);
  const t = distance - s.start;
  return { x: s.a + s.dx * t - lane * s.dy, y: s.b + s.dy * t + lane * s.dx,
    angle: Math.atan2(-direction * s.dx, direction * s.dy) };
}

export function createStreetCast(ambience, sceneId) {
  let seed = 2166136261;
  for (const char of String(sceneId)) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  const cast = [];
  for (const item of ambience.routes) {
    const route = makeStreetRoute(item);
    for (let i = 0; i < item.people + item.carts; i++) {
      const cart = i >= item.people;
      const variant = (seed + cast.length) >>> 0;
      const fraction = cart ? (i - item.people + .48) / item.carts : (i + .35) / item.people;
      const dir = variant % 2 ? 1 : -1;
      const actor = { route, cart, id: cart ? 6 + variant % 2 : variant % 6, at: fraction * route.length,
        dir, lane: cart ? 0 : dir * (item.lane ?? 2),
        speed: cart ? 3.5 : 1.15 + variant % 7 * .12,
        delay: route.stops.length ? variant % 9 / 9 : 0, pauseAt: 6 + variant % 19 };
      // A pair starts at a shared stop, then parts in opposite directions.
      if (item.people >= 3 && i < 2 && route.stops.length && !item.barrierId) {
        actor.at = route.stops[0];
        actor.delay = 3 + (seed >>> 0) % 4;
        actor.talking = true;
        actor.dwell = actor.delay;
      }
      cast.push(actor);
    }
  }
  return cast;
}

// Damage polygons are immutable for the lifetime of a scene projection. Reject
// distant ones without repeatedly normalizing a whole crater for each sprite.
const obstacleData = new WeakMap();
function blocked(poly, from, to = from) {
  let data = obstacleData.get(poly);
  if (!data) {
    const rings = normalizePolygonGeometry(poly).flat();
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const ring of rings) for (const [x,y] of ring) {
      left = Math.min(left,x); top = Math.min(top,y);
      right = Math.max(right,x); bottom = Math.max(bottom,y);
    }
    data = { rings, left, top, right, bottom };
    obstacleData.set(poly, data);
  }
  if (Math.max(from.x,to.x) < data.left || Math.min(from.x,to.x) > data.right
    || Math.max(from.y,to.y) < data.top || Math.min(from.y,to.y) > data.bottom) return false;
  if (pointInPolygon(to, poly)) return true;
  return from !== to && data.rings.some(ring => ring.some((p, i) =>
    segmentIntersectionT(from, to, p, ring[(i + 1) % ring.length]) !== null));
}

export function advanceStreetActor(actor, seconds, obstacles, metersPerUnit) {
  const { route, dir, at, speed, lane } = actor;
  const current = streetPose(route, at, dir, lane);
  const step = speed * seconds / metersPerUnit;
  const next = at + dir * step;
  if (obstacles.some(poly => blocked(poly, current))) {
    // A closing gate or fresh crater can cover a stationary actor. Withdraw
    // along the incoming lane while hidden; never jump across the obstruction.
    if (!actor.retreating) actor.dir = -dir;
    actor.retreating = true;
    actor.talking = false;
    actor.delay = 0;
    actor.at = Math.max(0, Math.min(route.length, at + actor.dir * step));
    if (actor.at === 0 || actor.at === route.length) actor.dir = -actor.dir;
    return null;
  }
  actor.retreating = false;
  if (actor.delay > 0) {
    actor.delay = Math.max(0, actor.delay - seconds);
    // Animate only the facing angle. Walking lanes, obstacle checks and the
    // location tested against the player's mask never shift during a pause.
    if (actor.dwell) {
      const t = 1 - actor.delay / actor.dwell;
      if (actor.turning) current.angle -= Math.PI * (1 - t * t * (3 - 2 * t));
      else if (actor.talking) current.angle -= Math.PI / 2 * Math.min(1, (1 - t) * 4);
      else if (!actor.cart) current.angle += Math.sin(Math.PI * t) * (.52 + actor.id * .095);
    }
    return current;
  }
  actor.talking = false;
  actor.dwell = 0;
  if (next > route.length || next < 0) {
    actor.dir = -dir;
    actor.delay = 1.5;
  } else if ((actor.pauseAt -= seconds) <= 0) {
    actor.delay = actor.cart ? 1.5 : 2.5;
    actor.pauseAt = 12 + actor.id;
  } else {
    const stop = dir > 0 ? route.stops.find(d => d > at && d <= next)
      : route.stops.findLast(d => d < at && d >= next);
    const point = streetPose(route, stop ?? next, dir, lane);
    if (obstacles.some(poly => blocked(poly, current, point))) {
      actor.dir = -dir;
      actor.delay = 2;
    } else {
      actor.at = stop ?? next;
      if (stop !== undefined) {
        actor.delay = actor.cart ? 2 : 3 + actor.id % 4;
        actor.dwell = actor.delay;
        actor.turning = false;
      }
      return point;
    }
  }
  actor.turning = actor.dir !== dir;
  actor.dwell = actor.delay;
  return current;
}

export function streetObstacles(pkg, state) {
  const scene = deriveSceneState(state.sceneEvents || []);
  const obstacles = scene.craterRegions.map(region => region.polygon);
  for (const { barrierId } of pkg.ambience.routes) {
    if (!barrierId) continue;
    const feature = pkg.features.find(f => f.id === barrierId);
    const gate = feature.capabilities?.navigation?.passableWhenOpen || feature.renderType === 'gate';
    const { open, destroyed } = getFeatureState(state, feature, scene);
    if (gate ? !open && !destroyed : destroyed) obstacles.push(feature.geometry.points);
    if (!gate) for (const hit of scene.clipHits) if (hit.featureId === barrierId) obstacles.push(hit.polygon);
  }
  return obstacles;
}

export function createStreetSystem() {
  return { register(api) {
    const { map, mapPackage: pkg } = api;
    const root = map.getContainer(), doc = root.ownerDocument, win = doc.defaultView;
    const mapPane = map.getPane('mapPane');
    const priorHint = mapPane.style.willChange;
    mapPane.style.willChange = 'transform';
    const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
    let override;
    try { override = win.localStorage.getItem(preference); } catch { /* unavailable in private mode */ }
    let enabled = override == null ? !reduced.matches : override === 'on';
    const canvas = doc.createElement('canvas');
    canvas.className = 'rpg-street-life';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none';
    const pane = map.getPane('streetLifePane') || map.createPane('streetLifePane');
    // A sibling of the Leaflet map pane would float above every token pane.
    pane.style.cssText = 'pointer-events:none;z-index:480';
    pane.append(canvas);
    const ctx = canvas.getContext('2d');
    const mask = doc.createElement('canvas');
    const images = [];
    let sceneId, cast = [], priorEvents, priorFeatures, obstacles = [];
    let timer, last = 0, hidden = false, full = false, ready = false, accents;
    const clear = () => ctx.clearRect(0, 0, canvas.width, canvas.height);
    const invalidate = () => { clear(); full = ready = false; };
    const stop = () => { win.clearTimeout(timer); timer = null; last = 0; clear(); };

    function updateRoads() {
      const state = readRuntimeState(api);
      const id = state.preferences?.worldV2?.activeSceneId;
      if (!cast.length || sceneId !== id) {
        sceneId = id;
        cast = createStreetCast(pkg.ambience, id);
        priorEvents = null;
        accents = null;
      }
      const world = state.preferences?.worldV2;
      const features = world?.scenes.find(item => item.id === id)?.featureStates ?? state.preferences?.featureStates;
      if (priorEvents === state.sceneEvents && priorFeatures === features) return;
      priorEvents = state.sceneEvents;
      priorFeatures = features;
      obstacles = streetObstacles(pkg, state);
    }

    function paintAccents(view, time, w, h) {
      if (!accents?.length) accents = [...root.querySelectorAll('image[data-awning],image[data-ripple]')].map(el => {
        const matrix = el.parentNode.getCTM(), base = el.ownerSVGElement.getCTM();
        if (!matrix || !base) return null;
        const pos = base.inverse().multiply(matrix);
        return { x: pos.e, y: pos.f, angle: Math.atan2(pos.b, pos.a),
          water: el.hasAttribute('data-ripple'), width: el.width.baseVal.value };
      }).filter(Boolean);
      ctx.save();
      ctx.lineCap = 'round';
      accents.forEach((a, i) => {
        const { x, y } = view.project(a.x, a.y);
        const r = a.width * view.scaleX * .29;
        if (x < -r || y < -r || x > w + r || y > h + r) return;
        const shift = Math.sin(time / 1200 + i * 5);
        ctx.strokeStyle = a.water ? 'rgba(242,255,252,.45)' : 'rgba(255,235,186,.32)';
        ctx.lineWidth = a.water ? 1.2 : 1.8;
        const dx = a.water ? shift * r * .5 : 0, dy = a.water ? 0 : r * .65;
        ctx.save();
        ctx.translate(x,y);
        if (!a.water) ctx.rotate(a.angle);
        ctx.beginPath();
        ctx.moveTo(-r * .7 + dx, dy);
        ctx.quadraticCurveTo(dx, dy + 3 * shift, r * .6 + dx, dy);
        ctx.stroke();
        ctx.restore();
      });
      ctx.restore();
    }

    function draw(time) {
      const view = createVisionViewport(map, pkg.height);
      const w = root.clientWidth, h = root.clientHeight;
      const seconds = Math.max(0, Math.min(.2, (time - last) / 1000));
      last = time;
      const connection = readConnectionState(api);
      if (connection?.retainsServerState && !connection.connected) return;
      if (full && (connection?.session?.role || connection?.role) === 'player') return;
      if (!full && !ready) return;
      if (!images.length) for (const url of pkg.ambience.sprites) {
        const img = new win.Image();
        img.src = url;
        images.push(img);
      }
      if (w !== canvas.width || h !== canvas.height) { canvas.width = w; canvas.height = h; }
      updateRoads();
      const units = pkg.metersPerUnit || 1;
      ctx.globalAlpha = /attack|area|marker|measure|move/.test(api.getTool?.() || '') ? .42 : .95;
      const distant = view.scaleX < 1;
      if (!distant) paintAccents(view, time, w, h);
      const min = view.unproject(-90, -90), max = view.unproject(w + 90, h + 90);
      const margin = 3;
      for (const actor of cast) {
        const [x1,y1,x2,y2] = actor.route.bounds;
        if (x2 < min.x - margin || x1 > max.x + margin || y2 < min.y - margin || y1 > max.y + margin) continue;
        if (distant && !actor.cart && actor.id % 2) continue;
        const pose = advanceStreetActor(actor, seconds, obstacles, units);
        const img = images[actor.id];
        if (!pose || !img.naturalWidth) continue;
        const { x, y } = view.project(pose.x, pose.y);
        const size = actor.route.stops.length ? (actor.cart ? 12 : 6.5) : (actor.cart ? 9 : 4.7);
        const height = Math.min(actor.cart ? 86 : 36, Math.max(actor.cart ? 18 : 9, view.scaleX * size / units));
        if (x < -height || x > w + height || y < -height || y > h + height) continue;
        const frame = actor.delay > 0 ? 0 : Math.floor(time / 285 + actor.id) % 2;
        const width = height * img.naturalWidth / 2 / img.naturalHeight;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(pose.angle);
        ctx.drawImage(img, frame * img.naturalWidth / 2, 0, img.naturalWidth / 2, img.naturalHeight,
          -width / 2, -height / 2, width, height);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      if (!full) {
        ctx.globalCompositeOperation = 'destination-in';
        ctx.drawImage(mask, 0, 0, w, h);
        ctx.globalCompositeOperation = 'source-over';
      }
    }

    function tick() {
      timer = null;
      if (hidden || !enabled || doc.hidden || map.getZoom() < -1) { stop(); return; }
      clear();
      draw(win.performance.now());
      timer = win.setTimeout(tick, map.getZoom() < 0 ? cadence * 2 : cadence);
    }
    function resume() { if (timer == null && enabled && !hidden) tick(); }
    function refresh() { stop(); resume(); }
    function changeMotion() { if (override == null) { enabled = !reduced.matches; refresh(); } }
    api.streetLife = {
      get enabled() { return enabled; },
      toggle(value) {
        override = value ? 'on' : 'off';
        try { win.localStorage.setItem(preference, override); } catch { /* session only */ }
        enabled = value;
        refresh();
        api.vision.refreshStreetMask();
      },
      invalidate,
      setMask(paint, width, height, dpr) {
        if (!enabled) return;
        ready = false;
        full = !paint;
        if (paint && width > 0 && height > 0) {
          if (mask.width !== width || mask.height !== height) { mask.width = width; mask.height = height; }
          const m = mask.getContext('2d');
          m.setTransform(dpr, 0, 0, dpr, 0, 0);
          m.clearRect(0, 0, width, height);
          m.fillStyle = '#000';
          paint(m);
          ready = true;
          // A narrower field of view must also clip the already displayed frame.
          ctx.globalCompositeOperation = 'destination-in';
          ctx.drawImage(mask, 0, 0, canvas.width, canvas.height);
          ctx.globalCompositeOperation = 'source-over';
        }
        resume();
      },
    };
    const pause = () => { hidden = true; stop(); };
    function restart() {
      hidden = false;
      const p = map.containerPointToLayerPoint([0, 0]);
      canvas.style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
      api.vision.refreshStreetMask();
    }
    map.on('zoomstart movestart', pause);
    map.on('zoomend moveend resize', restart);
    doc.addEventListener('visibilitychange', refresh);
    reduced.addEventListener('change', changeMotion);
    const off = ['scene:switch-starting', 'scene:reset-starting'].map(event => api.on(event, invalidate));
    off.push(api.on('multiplayer:capabilities', () => { invalidate(); api.vision.refreshStreetMask(); }));
    api.on('app:destroy', () => {
      hidden = true; stop();
      off.forEach(fn => fn?.());
      reduced.removeEventListener('change', changeMotion);
      doc.removeEventListener('visibilitychange', refresh);
      map.off('zoomstart movestart', pause);
      map.off('zoomend moveend resize', restart);
      mapPane.style.willChange = priorHint;
      canvas.remove();
      mask.width = mask.height = 0;
      delete api.streetLife;
    });
    restart();
  } };
}
