import test from 'node:test';
import assert from 'node:assert/strict';
import { installPlayWindows } from '../src/ui/play-windows.js';

function playback() {
  const frames = new Map(), dataset = {}, win = new EventTarget(), doc = new EventTarget();
  let sequence = 0, visible = true;
  const listeners = new Map(), panel = {};
  Object.assign(win, {
    requestAnimationFrame(fn) { frames.set(++sequence,fn); return sequence; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  Object.assign(doc, {
    head: { append() {} }, documentElement: { dataset }, defaultView: win,
    createElement: () => ({ remove() {} }),
    querySelector: () => visible ? panel : null,
  });
  const dispose = installPlayWindows(doc, {
    on(name, fn) {
      assert.ok(['token:visual-move-start','movement:committed'].includes(name));
      listeners.set(name, fn);
      return () => listeners.delete(name);
    },
  });
  return {
    doc, frames, dataset, dispose,
    move() { listeners.get('token:visual-move-start')?.(); },
    commit() { listeners.get('movement:committed')?.(); }, close() { visible = false; },
    tick(...times) {
      for (const now of times) {
        const current = [...frames.values()];
        frames.clear();
        current.forEach(fn => fn(now));
      }
    },
  };
}

test('moving tokens behind a shaded window share a bounded probe and only repeated slow frames switch to a tint', () => {
  const ui = playback();
  ui.move();
  ui.move();
  assert.equal(ui.frames.size,1);
  ui.tick(0,16,32,90,106,122,138,154,170);
  assert.equal(ui.frames.size,0);
  assert.deepEqual(ui.dataset,{});
  ui.move();
  ui.tick(200,250,300);
  assert.deepEqual(ui.dataset,{});
  ui.tick(350);
  assert.deepEqual(ui.dataset,{simpleShade:'true'});
  ui.move();
  assert.equal(ui.frames.size,0);
  ui.dispose();
  assert.deepEqual(ui.dataset,{});
  ui.move();
  assert.equal(ui.frames.size,0);
});

test('a closed window, suspended tab or teardown cannot change display settings', () => {
  const ui = playback();
  ui.dataset.reduceMotion = 'true';
  ui.move();
  assert.equal(ui.frames.size,0);
  ui.dataset.reduceMotion = 'false';
  ui.move();
  ui.tick(0,50,100,800);
  assert.equal(ui.frames.size,0);
  ui.move();
  ui.doc.hidden = true;
  ui.tick(850);
  assert.equal(ui.frames.size,0);
  ui.doc.hidden = false;
  ui.move();
  ui.tick(900,950,1000);
  ui.close();
  ui.tick(1050);
  assert.deepEqual(ui.dataset,{reduceMotion:'false'});
  ui.move();
  ui.tick(1100);
  assert.equal(ui.frames.size,0);
  ui.move();
  ui.dispose();
  assert.equal(ui.frames.size,0);
  assert.deepEqual(ui.dataset,{reduceMotion:'false'});
});

test('offscreen movement still checks backdrop cost without creating a token view or extra animation', () => {
  const ui=playback();
  ui.commit();
  assert.equal(ui.frames.size,1);
  ui.move();
  assert.equal(ui.frames.size,1);
  ui.tick(0,16,32,48,64,80,96,112,128);
  assert.deepEqual(ui.dataset,{});
  ui.commit();
  ui.tick(500,536,572,610);
  assert.deepEqual(ui.dataset,{simpleShade:'true'});
  ui.dispose();
  ui.commit();
  assert.equal(ui.frames.size,0);
});

test('short movement bursts share evidence of repeated stalls only for the same recently active panel', () => {
  const ui = playback();
  const burst = t => {
    ui.commit();
    ui.tick(...[0,38,54,70,86,102,118,134,150].map(ms=>ms+t));
  };
  burst(0); burst(500);
  assert.deepEqual(ui.dataset,{});
  burst(4000); burst(4500);
  assert.deepEqual(ui.dataset,{});
  burst(5000);
  assert.deepEqual(ui.dataset,{simpleShade:'true'});
  ui.dispose();
});
