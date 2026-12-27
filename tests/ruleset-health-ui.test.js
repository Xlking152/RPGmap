import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHealthInstanceUi } from '../src/health/instance-ui.js';

const healthIndex = await readFile(new URL('../src/health/index.js', import.meta.url), 'utf8');
const instanceUi = await readFile(new URL('../src/health/instance-ui.js', import.meta.url), 'utf8');

test('health editors observe only the instance drawer, coalesce refreshes and disconnect on teardown', () => {
  const frames = [], handlers = new Map(), observed = [], listeners = new Map();
  let disconnected = 0, mutation, reads = 0;
  const panel = {
    addEventListener(type, handler) { listeners.set(type, handler); },
    removeEventListener(type, handler) { if (listeners.get(type) === handler) listeners.delete(type); },
    querySelector() { reads++; return null; },
  };
  const documentNode = { defaultView: {
    requestAnimationFrame: callback => frames.push(callback),
    MutationObserver: class {
      constructor(callback) { mutation = callback; }
      observe(target) { observed.push(target); }
      disconnect() { disconnected++; }
    },
  } };
  const api = { health: {}, uiPanels: { get: key => key === 'markers' && panel },
    map: { getContainer: () => ({ ownerDocument: documentNode, parentElement: {} }) },
    on(name, callback) { handlers.set(name, callback); return () => handlers.delete(name); } };
  createHealthInstanceUi().register(api);
  assert.deepEqual(observed, [panel]);
  frames.shift()();
  for (let i=0; i<24; i++) mutation([]);
  assert.equal(frames.length,1);
  frames.shift()();
  assert.equal(reads,2);
  handlers.get('health:change')();
  assert.equal(frames.length,1);
  handlers.get('app:destroy')();
  frames.shift()();
  mutation([]);
  assert.equal(frames.length,0);
  assert.equal(reads,2);
  assert.equal(disconnected,1);
  assert.equal(listeners.size,0);
  assert.equal(handlers.size,0);
  assert.match(healthIndex, /createHealthInstanceUi/);
  assert.doesNotMatch(instanceUi, /selected-token-summary/);
});

test('instance drawer health fields and batch operations come from the active Ruleset presentation', () => {
  assert.match(instanceUi, /view\?\.compactFields/);
  assert.match(instanceUi, /view\?\.fields/);
  assert.match(instanceUi, /field\.operation\(value\)/);
  assert.match(instanceUi, /healthOperationPresentation\(operation, \{ ruleset \}\)/);
  assert.match(instanceUi, /applyDamageToTokenIds/);
  assert.match(instanceUi, /applyHealingToTokenIds/);
  assert.doesNotMatch(instanceUi, /bashing|lethal|aggravated|wound-track|B\/L\/A/);
});
