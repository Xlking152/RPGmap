import test from 'node:test';
import assert from 'node:assert/strict';
import { installPlayWindows } from '../src/ui/play-windows.js';

function playback() {
  const frames = new Map(), dataset = {}, win = new EventTarget(), doc = new EventTarget();
  let sequence = 0, motion, visible = true;
  Object.assign(win, {
    requestAnimationFrame(fn) { frames.set(++sequence,fn); return sequence; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  Object.assign(doc, {
    head: { append() {} }, documentElement: { dataset }, defaultView: win,
    createElement: () => ({ remove() {} }),
    querySelector: () => visible ? {} : null,
  });
  const dispose = installPlayWindows(doc, {
    on(name, fn) {
      assert.equal(name,'token:visual-move-start');
      motion = fn;
      return () => { motion = null; };
    },
  });
  return {
    doc, frames, dataset, dispose,
    move() { motion?.(); }, close() { visible = false; },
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
