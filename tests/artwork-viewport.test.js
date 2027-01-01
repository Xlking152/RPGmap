import test from 'node:test';
import assert from 'node:assert/strict';
import { artworkWindow, followArtwork } from '../src/render/artwork-viewport.js';

test('large world keeps the visible artwork buffered, including at the map edges', () => {
  assert.equal(artworkWindow(0, 0, 800, 500, 8192, 7600), null);
  for (const scale of [2, 32, 2 ** 8.75]) {
    const width = 6000 * scale, height = 5000 * scale;
    let previous;
    for (const [x, y] of [[-200, -100], [5000, 3000], [width - 100, height - 400], [0, 0]]) {
      const box = artworkWindow(x, y, 800, 500, width, height, previous);
      assert.ok(box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height);
      assert.ok(box.left <= Math.max(x, 0) && box.right >= Math.min(x + 800, width));
      assert.ok(box.top <= Math.max(y, 0) && box.bottom >= Math.min(y + 500, height));
      assert.ok(box.right - box.left <= 2002 && box.bottom - box.top <= 1252);
      assert.equal(artworkWindow(x + 40, y + 40, 800, 500, width, height, box), box);
      previous = box;
    }
  }
});

function fixture(original, relative = false, groups = [], onBoundary) {
  const bounds = [], svg = {
    style: { overflow: 'visible' }, box: original,
    getAttribute() { return this.box; },
    setAttribute(key, value) { assert.equal(key, 'viewBox'); this.box = value; },
    querySelector() { return relative; },
    querySelectorAll() { return groups; },
  };
  const map = {
    z: 5, options: { zoomAnimationThreshold: 4 }, x: 2500, y: 2700,
    on(events, fn) { this.update = fn; },
    getZoom() { return this.z; },
    getSize() { return {x: 1200, y: 800}; },
    containerPointToLatLng() { return {lng: this.x, lat: 5000 - this.y}; },
  };
  followArtwork(map, {setBounds(b) { bounds.push(b); }}, svg,
    {width: 6000, height: 5000}, 'full', (...args) => args, onBoundary);
  return {map, svg, bounds};
}

test('crop keeps world coordinates, reuses pans and restores the original overview', () => {
  const original = '0,0 6000 5000';
  const {map, svg, bounds} = fixture(original);
  map.update();
  assert.equal(svg.style.overflow, 'hidden');
  assert.equal(map.options.zoomAnimationThreshold, .75);
  const [x, y, w, h] = svg.box.split(' ').map(Number);
  assert.deepEqual(bounds[0], [[5000-y-h, x], [5000-y, x+w]]);
  map.x += 5;
  map.update();
  assert.equal(bounds.length, 1);
  map.x += 120;
  map.update();
  assert.equal(bounds.length, 2);
  map.z = -3;
  map.update();
  assert.equal(svg.box, original);
  assert.equal(svg.style.overflow, 'visible');
  assert.equal(bounds.at(-1), 'full');
  assert.equal(map.options.zoomAnimationThreshold, 4);
});

test('custom viewBox and viewport-relative artwork keep original overlay geometry', () => {
  for (const {map} of [fixture('100 100 6000 5000'), fixture('0 0 6000 5000', true), fixture(null)]) {
    assert.equal(map.update, undefined);
  }
});

test('bounded paint sleeps only beyond the buffered edge and wakes on return and overview', () => {
  const group = (box, display) => ({
    style: {}, display, writes: 0,
    getAttribute() { return box; },
    hasAttribute(k) { return k==='display' && this.display!=null; },
    setAttribute(k,v) { this.writes++; this[k]=v; },
    removeAttribute(k) { this.writes++; delete this[k]; },
  });
  const near=group('2490 2690 2510 2710'), far=group('3990 2990 4010 3010');
  const edge=group('2550 2700 2551 2701'), invalid=group('0 0 NaN 42'), custom=group('0 0 20 20','none');
  const {map}=fixture('0 0 6000 5000',false,[near,far,edge,invalid,custom]);
  map.update();
  assert.equal(far.display,'none');
  assert.equal(edge.display,undefined);
  assert.equal(near.display,undefined);
  map.x+=2; map.update();
  assert.equal(far.writes,1);
  map.x=4000; map.y=3000; map.update();
  assert.equal(near.display,'none');
  assert.equal(far.display,undefined);
  map.x=2500; map.y=2700; map.update();
  assert.equal(near.display,undefined);
  assert.equal(far.display,'none');
  map.z=-3; map.update();
  assert.equal(far.display,undefined);
  assert.equal(invalid.writes+custom.writes,0);
});

test('the whole overlay sleeps only when the view misses the map and restores its previous display', () => {
  const {map, svg, bounds} = fixture('0 0 6000 5000');
  svg.style.display = 'block';
  for (const z of [5, -3]) {
    map.z = z;
    const w = 1200 / 2**z, h = 800 / 2**z;
    for (const [x,y] of [[-w,-h], [6000,-h], [-w,5000], [6000,5000], [20,-h], [-w,10], [6000,2], [3,5000]]) {
      const count = bounds.length;
      Object.assign(map,{x,y}); map.update();
      assert.equal(svg.style.display, 'none');
      assert.equal(bounds.length, count);
      map.x += x<0 ? .1 : -.1;
      map.y += y<0 ? .1 : -.1;
      map.update();
      assert.equal(svg.style.display, 'block');
    }
  }
});

test('dragging schedules grid refresh at each boundary crossing before moveend', () => {
  let calls=0;
  const {map}=fixture('0 0 6000 5000', false, [], ()=>calls++);
  for(const x of [1,-20,-37.5,-50,-60,-37.49,0,6000,6020,5999]){
    map.x=x;
    map.update();
  }
  assert.equal(calls,4);
});
