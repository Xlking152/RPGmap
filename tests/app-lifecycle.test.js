import test from 'node:test';
import assert from 'node:assert/strict';

import { createAppLifecycleSystem } from '../src/engine/lifecycle.js';

test('only cached hosted rooms tear down on pagehide and bootstrap afresh when restored', () => {
  const view = new EventTarget(), calls = [];
  view.location = {reload:()=>calls.push('reload')};
  const event = (name,persisted=true) => Object.assign(new Event(name),{persisted});
  const api = {destroy:()=>calls.push('close'),emit:name=>calls.push(name)};
  createAppLifecycleSystem({hostedWindow:view}).register(api);
  view.dispatchEvent(event('pageshow',false));
  view.dispatchEvent(event('pagehide',false));
  assert.deepEqual(calls,[]);
  view.dispatchEvent(event('pagehide'));
  view.dispatchEvent(event('pagehide'));
  assert.deepEqual(calls,['app:destroy','close']);
  view.dispatchEvent(event('pageshow'));
  view.dispatchEvent(event('pageshow'));
  assert.deepEqual(calls,['app:destroy','close','reload']);
  const next = {destroy:()=>calls.push('manual')};
  createAppLifecycleSystem({hostedWindow:view}).register(next);
  next.destroy();
  view.dispatchEvent(event('pagehide'));
  view.dispatchEvent(event('pageshow'));
  assert.deepEqual(calls,['app:destroy','close','reload','manual']);
});

test('App lifecycle emits app:destroy before core teardown and only once', () => {
  const calls = [];
  const api = {
    emit(name, detail) {
      calls.push({ name, detail });
    },
    destroy() {
      calls.push({ name: 'core:destroy' });
    },
  };

  createAppLifecycleSystem().register(api);

  assert.equal(api.destroy(), true);
  assert.equal(api.destroy(), false);
  assert.deepEqual(calls, [
    { name: 'app:destroy', detail: null },
    { name: 'core:destroy' },
  ]);
});

test('App lifecycle registration is idempotent', () => {
  const calls = [];
  const api = {
    emit(name) { calls.push(name); },
    destroy() { calls.push('core'); },
  };
  const lifecycle = createAppLifecycleSystem();

  lifecycle.register(api);
  lifecycle.register(api);
  api.destroy();

  assert.deepEqual(calls, ['app:destroy', 'core']);
});
