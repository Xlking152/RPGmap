import test from 'node:test';
import assert from 'node:assert/strict';
import { installAtmosphere } from '../src/vision/atmosphere.js';

function mount({ reduced = false, stored } = {}) {
  const listeners = new Map(), pending = new Map();
  const events = {
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name, fn) { assert.equal(listeners.get(name), fn); listeners.delete(name); },
  };
  const pane = { style: {}, append(canvas) { this.canvas = canvas; } };
  const map = {
    createPane() { return pane; }, getPane() {}, getSize: () => ({ x: 911, y: 407 }),
    on: events.addEventListener, off: events.removeEventListener,
    containerPointToLayerPoint: () => ({ x: 45, y: -11 }),
  };
  const canvas = {
    style: {}, dataset: {}, setAttribute() {}, remove() { this.removed = true; },
    getContext: () => ({ clearRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} }),
  };
  const doc = { ...events, createElement: () => canvas, defaultView: {
    localStorage: { getItem: () => stored, setItem: (_, value) => { stored = value; } },
    matchMedia: () => ({ ...events, matches: reduced }),
    requestAnimationFrame(fn) { pending.set(0, fn); return 0; },
    cancelAnimationFrame(id) { pending.delete(id); },
  } };
  const air = installAtmosphere(map, doc);
  air.setLighting('normal');
  return { air, pane, canvas, listeners, pending, doc, saved: () => stored };
}

test('local atmosphere stays below fog and never intercepts input or runs idle on a clear day', () => {
  const { air, pane, canvas, listeners, pending, doc, saved } = mount({ stored: 'unknown' });
  assert.equal(air.weather, 'clear');
  assert.equal(canvas.hidden, true);
  assert.equal(pending.size, 0);
  assert.equal(pane.style.pointerEvents, 'none');
  assert.ok(+pane.style.zIndex < 510);
  air.setWeather('rain');
  assert.equal(saved(), 'rain');
  assert.equal(pending.size, 1);
  assert.equal(canvas.width, 456);
  assert.equal(canvas.style.transform, 'translate3d(45px,-11px,0)');
  doc.hidden = true;
  listeners.get('visibilitychange')();
  assert.equal(pending.size, 0);
  doc.hidden = false;
  listeners.get('visibilitychange')();
  assert.equal(pending.size, 1);
  air.setLighting('dark');
  air.setWeather('clear');
  assert.equal(canvas.hidden, false);
  assert.equal(pending.size, 0);
  air.destroy();
  assert.equal(canvas.removed, true);
  assert.equal(listeners.size, 0);
});

test('reduced motion renders static local weather independently of scene lighting', () => {
  const { air, canvas, pending } = mount({ reduced: true, stored: 'dust' });
  assert.equal(air.weather, 'dust');
  air.setLighting('dim');
  air.setWeather('invalid');
  assert.equal(air.weather, 'dust');
  assert.equal(canvas.dataset.lighting, 'dim');
  assert.equal(pending.size, 0);
  air.destroy();
});
