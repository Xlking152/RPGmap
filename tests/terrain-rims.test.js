import test from 'node:test';
import assert from 'node:assert/strict';
import { collectRims, createTerrainRims, rimQuality } from '../src/effects/terrain-rims.js';

const square = (x = 3, y = 4, w = 3) => [
  [x, y],
  [x + w, y],
  [x + w, y + w],
  [x, y + w],
  [x, y],
];
const cut = (eventId, damageType = 'fire', polygon = square()) => ({ eventId, damageType, polygon });
const ids = (...values) => new Map(values.map((v, i) => [v, i]));

test('only accepted physical cuts get residuals, the latest pit wins and an upper hole is local', () => {
  const scene = {
    l1Regions: [cut('older'), cut('draft', 'cold', square(9)), cut('legacy', 'acid', square(14))],
    craterRegions: [cut('last', 'force'), cut('first', 'cold')],
    floorSlabHits: [
      { ...cut('last', 'force', square(4)), floorId: '2' },
      { ...cut('slab', 'lightning', square(20)), floorId: '2' },
    ],
    roofBreaches: [{ ...cut('last', 'force', square(4)), floorId: 'roof' }],
  };
  const old = structuredClone(scene);
  const selected = ids('older', 'first', 'last', 'slab');
  const a = collectRims(scene, selected);
  assert.deepEqual(
    a.map((s) => [s.floor, s.tier, s.kind]),
    [
      ['2', 'L4', 'lightning'],
      [null, 'L0', 'force'],
    ],
  );
  assert.deepEqual(a, collectRims(structuredClone(scene), selected));
  assert.deepEqual(scene, old);
  assert.deepEqual(collectRims(scene, new Map()), []);
  assert.equal(collectRims({ l1Regions: [cut('a', 'unknown')] }, ids('a'))[0].kind, null);
  assert.deepEqual(collectRims({ l1Regions: [cut('a', 'fire', square(3, 4, 0))] }, ids('a')), []);
});

test('display preference, OS motion reduction and combat setting all allow static mode', () => {
  for (const choice of [
    ['off', true, false],
    ['high', false, false],
    ['medium', true, true],
  ]) {
    assert.deepEqual(rimQuality(...choice), { limit: 0, fps: 0 });
  }
  assert.deepEqual(rimQuality('low', true, false), { limit: 8, fps: 8 });
  assert.deepEqual(rimQuality('high', true, false), { limit: 24, fps: 12 });
});

function fixture(Image) {
  const doc = new EventTarget(),
    media = new EventTarget(),
    listeners = new Map();
  const jobs = new Map(),
    timers = new Map(),
    elements = new Set();
  let i = 0,
    clips = 0,
    blits = 0,
    position = [0, 0];
  const pane = {
    append(node) {
      elements.add(node);
      node.parentNode = pane;
    },
  };
  const context = () =>
    new Proxy(
      {
        globalAlpha: 1,
        drawImage() {
          blits++;
        },
        clip() {
          clips++;
        },
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
      },
      { get: (o, k) => o[k] ?? (() => {}) },
    );
  doc.defaultView = {
    Image,
    performance: { now: () => 0 },
    matchMedia: () => media,
    requestAnimationFrame(cb) {
      jobs.set(++i, cb);
      return i;
    },
    cancelAnimationFrame: (id) => jobs.delete(id),
    setTimeout(cb) {
      timers.set(++i, cb);
      return i;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  doc.documentElement = { dataset: {} };
  const control = { value: 'medium' };
  doc.querySelector = () => control;
  doc.createElement = (tag) => {
    assert.equal(tag, 'canvas');
    return {
      style: {},
      setAttribute() {},
      getContext: context,
      remove() {
        elements.delete(this);
        this.parentNode = null;
      },
    };
  };
  const map = {
    getPane: (name) => (name === 'basePane' ? pane : null),
    getZoom: () => 5,
    getZoomScale: () => 32,
    latLngToLayerPoint: () => ({ x: 0, y: 0 }),
    containerPointToLayerPoint: () => ({ x: position[0], y: position[1] }),
    getSize: () => ({ x: 1100, y: 880 }),
    on: (e, fn) => listeners.set(e, fn),
    off: (e) => listeners.delete(e),
  };
  function flush(collection = jobs) {
    const batch = [...collection.values()];
    collection.clear();
    for (const cb of batch) cb();
  }
  const layer = createTerrainRims({ doc, map, mapPackage: { width: 36, height: 27, metersPerUnit: 1 } });
  return {
    doc,
    media,
    control,
    layer,
    elements,
    listeners,
    jobs,
    timers,
    flush,
    read: layer.diagnostics,
    pan(x, y) {
      position = [x, y];
      listeners.get('moveend resize')();
      flush();
    },
    clips: () => clips,
    blits: () => blits,
  };
}

test('one canvas reuses edges across views, recolors on changes, freezes to sprites and stops on undo', () => {
  const f = fixture(),
    { layer, doc, read, flush } = f;
  const scene = {
    l1Regions: [cut('f'), cut('b', 'lightning', square(5))],
    floorSlabHits: [{ ...cut('u', 'force', square(15)), floorId: '2' }],
  };
  const events = ids('f', 'b', 'u');
  layer.setFloor('1');
  layer.update(scene, events);
  flush();
  assert.equal(read().builds, 2);
  assert.ok(f.clips() >= 2);
  assert.equal(f.elements.size, 1);
  const canvas = [...f.elements][0];
  assert.equal(canvas.style.pointerEvents, 'none');
  assert.ok(+canvas.style.zIndex > 200);
  assert.equal(f.timers.size, 1);
  const frame = read().frame;
  flush(f.timers);
  assert.ok(read().frame > frame);
  for (const floor of ['2', '1', '2', '1']) {
    layer.setFloor(floor);
    flush();
  }
  assert.equal(read().views, 2);
  layer.setFloor('2');
  assert.equal(read().visible, 3);
  assert.equal(read().busy, false);
  layer.setFloor('1');
  assert.equal(read().builds, 3);
  assert.equal(read().visible, 2);
  assert.equal(f.elements.size, 1);
  layer.update(structuredClone(scene), events);
  assert.equal(f.jobs.size, 0);
  doc.documentElement.dataset.rimMotion = 'false';
  const start = f.blits();
  doc.dispatchEvent(new Event('rpgmap:display-change'));
  flush();
  assert.equal(read().animated, 0);
  assert.ok(read().static > 0);
  assert.equal(f.timers.size, 0);
  assert.ok(f.blits() - start >= read().static);
  doc.documentElement.dataset.rimMotion = 'true';
  doc.dispatchEvent(new Event('rpgmap:display-change'));
  flush();
  assert.equal(f.timers.size, 1);
  f.control.value = 'off';
  doc.dispatchEvent(new Event('rpgmap:effects-level'));
  flush();
  assert.equal(f.timers.size, 0);
  assert.ok(read().static > 0);
  f.control.value = 'low';
  doc.dispatchEvent(new Event('rpgmap:effects-level'));
  flush();
  assert.equal(read().fps, 8);
  assert.ok(read().animated <= 8);
  f.media.matches = true;
  f.media.dispatchEvent(new Event('change'));
  flush();
  assert.equal(f.timers.size, 0);
  f.media.matches = false;
  f.media.dispatchEvent(new Event('change'));
  flush();
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.timers.size, 0);
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  flush();
  assert.equal(f.timers.size, 1);
  f.pan(850, 0);
  assert.equal(f.timers.size, 0);
  assert.equal(read().visible, 0);
  f.pan(0, 0);
  assert.equal(read().builds, 3);
  assert.equal(f.timers.size, 1);
  scene.l1Regions[0].damageType = 'acid';
  layer.update(scene, events);
  flush();
  assert.equal(read().builds, 4);
  layer.update({}, new Map());
  assert.deepEqual([f.elements.size, f.jobs.size, f.timers.size, read().cachedPixels], [0, 0, 0, 0]);
  layer.dispose();
  assert.equal(f.listeners.size, 0);
});

test('animated anchors are bounded and a covered old fire cannot bleed through a deeper pit', () => {
  const { layer, read, flush } = fixture();
  layer.update({ l1Regions: [cut('old')], craterRegions: [cut('pit', '', square(1, 2, 9))] }, ids('old', 'pit'));
  flush();
  assert.equal(read().animated, 0);
  const kinds = ['fire', 'cold', 'lightning', 'acid', 'force', 'bludgeoning'];
  const regions = Array.from({ length: 12 }, (_, i) =>
    cut('e' + i, kinds[i % 6], square(1 + (i % 4) * 8, 1 + Math.floor(i / 4) * 8, 6)),
  );
  layer.update({ l1Regions: regions }, ids(...regions.map((r) => r.eventId)));
  flush();
  assert.equal(read().animated, 24);
  assert.ok(read().static > 0);
  assert.ok(read().cachedPixels <= 5_000_000);
  layer.dispose();
});

test('the rim atlas stays cold offscreen, refreshes once on decode and obeys the retina budget', () => {
  const images=[];
  const f=fixture(class { constructor(){ images.push(this); } });
  f.pan(663,0);
  f.layer.update({l1Regions:[cut('a')]},ids('a')); f.flush();
  assert.equal(images.length,0);
  f.pan(0,0);
  assert.equal(images.length,1);
  const atlas=images[0];
  assert.match(atlas.src,/edges\.webp$/);
  const old=f.read().builds;
  atlas.complete=true; atlas.naturalWidth=768; atlas.onload(); f.flush();
  assert.equal(f.read().builds,old+1);
  const pixels=f.read().cachedPixels;
  f.doc.defaultView.devicePixelRatio=3; f.pan(0,0);
  assert.ok(f.read().cachedPixels>pixels);
  assert.ok(f.read().cachedPixels<=5_000_000);
  f.pan(0,0);
  assert.equal(f.read().builds,old+2);
  assert.equal(images.length,1);
  f.layer.dispose();
  assert.equal(f.jobs.size+f.timers.size,0);
});
