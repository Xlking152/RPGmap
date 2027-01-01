import test from 'node:test';
import assert from 'node:assert/strict';
import { createMapGridRenderer, createMapViewportScheduler } from '../src/render/map-grid.js';

function fixture(padding = 0) {
  const state = { west: 10, east: 40, north: 20, south: 5, spacing: 10, clears: 0, fail: false, lines: [] };
  const mapPackage = { width: 50, height: 40 };
  const map = { getBounds: () => ({ getWest: () => state.west, getEast: () => state.east,
    getNorth: () => state.north, getSouth: () => state.south }) };
  const layer = { clearLayers() { state.clears++; state.lines = []; } };
  const leaflet = { polyline(points, options) { return { addTo(target) {
    assert.equal(target, layer); if (state.fail) throw new Error('drawing failed');
    state.lines.push({ points, options });
  } }; } };
  return { state, mapPackage, render: createMapGridRenderer({ map, mapPackage, layer, leaflet, padding, getSpacing: () => state.spacing }) };
}

test('World/Fog updates retain grid nodes while pan, zoom spacing and map metrics rebuild exact coordinates', () => {
  const { state, mapPackage, render } = fixture();
  assert.equal(render(), true); assert.equal(state.lines.length, 8);
  assert.deepEqual(state.lines[0].points, [{ lat: 20, lng: 10 }, { lat: 5, lng: 10 }]);
  assert.deepEqual(state.lines.at(-1).points, [{ lat: 0, lng: 10 }, { lat: 0, lng: 40 }]);
  const original = state.lines;
  for (let revision = 0; revision < 100; revision++) assert.equal(render(), false);
  assert.equal(state.lines, original); assert.equal(state.clears, 1);
  state.west = 15; state.east = 45; assert.equal(render(), true);
  assert.deepEqual(state.lines.at(-1).points, [{ lat: 0, lng: 15 }, { lat: 0, lng: 45 }]);
  state.spacing = 5; assert.equal(render(), true); assert.equal(state.lines.length, 13);
  mapPackage.height = 100; assert.equal(render(), true);
  assert.deepEqual(state.lines[0].points, [{ lat: 20, lng: 15 }, { lat: 5, lng: 15 }]);
  assert.equal(render(), false);
});

test('dense viewport batches grid lines by axis without connecting adjacent segments', () => {
  const {state, render} = fixture();
  state.spacing = 1;
  assert.equal(render(), true);
  assert.equal(state.lines.length, 2);
  const [vertical, horizontal] = state.lines.map(line => line.points);
  assert.equal(vertical.length, 32);
  assert.equal(horizontal.length, 17);
  assert.ok(vertical.every(([a,b],i) => a.lng === b.lng && a.lng === 10+i && a.lat === 20 && b.lat === 5));
  assert.ok(horizontal.every(([a,b],i) => a.lat === b.lat && a.lat === 20-i && a.lng === 10 && b.lng === 40));
  assert.equal(render(), false);
});

test('failed grid replacement cannot leave an earlier viewport falsely cached', () => {
  const { state, render } = fixture(); render();
  state.west = 15; state.fail = true; assert.throws(render, /drawing failed/);
  state.west = 10; state.fail = false;
  assert.equal(render(), true); assert.equal(state.lines.length, 8); assert.equal(state.clears, 3);
});

test('viewport changes update labels and grid once per frame without scene replay; disposal drops pending work', () => {
  const listeners = new Map(), frames = new Map(), calls = [];
  let nextId = 0;
  const map = {
    on(types, callback) { for (const name of types.split(' ')) listeners.set(name, callback); },
    off(types, callback) { for (const name of types.split(' ')) { assert.equal(listeners.get(name), callback); listeners.delete(name); } },
  };
  const view = { requestAnimationFrame(callback) { const id = ++nextId; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); } };
  const scheduler = createMapViewportScheduler({ map, view, presentation: { refresh: () => calls.push('labels') },
    renderGrid: () => calls.push('grid') });
  for (const event of ['zoomend', 'moveend', 'resize']) listeners.get(event)();
  scheduler.schedule(); assert.equal(frames.size, 1); assert.deepEqual(calls, []);
  const callback = frames.values().next().value; frames.clear(); callback();
  assert.deepEqual(calls, ['labels', 'grid']);
  listeners.get('resize')(); assert.equal(frames.size, 1);
  scheduler.dispose(); assert.equal(frames.size, 0); assert.equal(listeners.size, 0);
  scheduler.schedule(); scheduler.dispose(); assert.deepEqual(calls, ['labels', 'grid']);
});

test('padded grid covers short pans, redraws at an uncovered edge, and invalidates calibration', () => {
  const {render,state,mapPackage}=fixture(.3);
  assert.equal(render(),true);
  const lines=state.lines;
  state.west=15;state.east=45;
  assert.equal(render(),false);
  assert.equal(state.lines,lines);
  assert.ok(lines.at(-1).points[1].lng>=45);
  state.east=50;
  assert.equal(render(),true);
  Object.assign(mapPackage,{gridMode:'tactical',gridRotationDeg:15,gridSizeMeters:1.5});
  assert.equal(render(),true);
  mapPackage.gridRotationDeg=30;
  assert.equal(render(),true);
});

test('grid SVG pans reuse only their own clip and reset after a new pixel origin',()=>{
  let updates=0, x=10, reset;
  const svg={getEvents:()=>({zoom:'zoom',moveend(){assert.equal(this,svg);updates++;}})};
  const map={on(events,fn){assert.match(events,/viewreset/);reset=fn;},
    getBounds(){const start=x;return {x,pad:p=>({contains:b=>Math.abs(b.x-start)<p*100})};}};
  createMapGridRenderer({map,padding:.3,leaflet:{svg:()=>svg}});
  const {moveend,zoom}=svg.getEvents();
  assert.equal(zoom,'zoom');
  assert.equal(svg.getEvents().moveend,moveend);
  moveend();x=25;moveend();assert.equal(updates,1);
  x=40;moveend();assert.equal(updates,2);
  reset();moveend();assert.equal(updates,3);
});

test('grid buffers stop at map borders, clear fully outside and rebuild on a partial return', () => {
  for (const padding of [0,.3]) {
    const {state,render,mapPackage} = fixture(padding);
    Object.assign(mapPackage,{width:43,height:37});
    Object.assign(state,{west:-7,north:50,east:50,south:-2});
    render();
    assert.ok(state.lines.length);
    for (const {points} of state.lines) for (const {lat,lng} of points)
      assert.ok(lat>=0 && lat<=37 && lng>=0 && lng<=43);
    for (const [west,north] of [[-10,10],[43,10],[1,47],[1,0],[-11,-1],[44,48]]) {
      Object.assign(state,{west,north,east:west+10,south:north-10});
      render();
      assert.equal(state.lines.length,0);
      assert.equal(render(),false);
    }
    Object.assign(state,{west:-2,north:40,east:11,south:29});
    assert.equal(render(),true);
    assert.ok(state.lines.length);
  }
});
