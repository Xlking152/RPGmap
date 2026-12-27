import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';

// Exercise actual renderer and aiming handlers, with a minimal Leaflet
// surface. The map's frame can be delayed independently of visibility.
function element(tag = '') {
  const callbacks = new Map();
  return {
    tag, dataset: {}, style: { setProperty() {} }, children: [], classList: { toggle() {} },
    setAttribute() {}, getContext() {}, focus() {}, contains() { return true; },
    getBoundingClientRect() { return { left: 0, right: 800, top: 0, bottom: 600, width: 800, height: 600 }; },
    append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; },
    querySelector(name) { return this.children.find(el => el.tag === name); },
    remove() { this.removed = true; },
    addEventListener(key, fn) { callbacks.set(key, [...callbacks.get(key) || [], fn]); },
    removeEventListener(key, fn) { callbacks.set(key, callbacks.get(key)?.filter(f => f !== fn)); },
    fire(key, detail) { for (const fn of callbacks.get(key) || []) fn({ type:key, ...detail }); },
  };
}

const globals = ['window','document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
globalThis.document = { documentElement: element(), createElement: element, createElementNS: element };
globalThis.window = { document, navigator: { userAgent:'test', platform:'Win32' }, screen: {}, devicePixelRatio:1 };
const L = (await import('leaflet')).default;
const original = {};
function layer(point, options) {
  return {
    options, node:element(), getElement() { return this.node; },
    addTo() { return this; }, setLatLng() { return this; }, setContent() { return this; },
    on() {}, clearLayers() {}, removeLayer() {}, bindTooltip() {}, getTooltip() {}, setZIndexOffset() {},
  };
}
for (const key of ['layerGroup','marker','circleMarker','polygon','tooltip']) {
  original[key] = L[key];
  L[key] = layer;
}
after(() => {
  Object.assign(L, original);
  for (const [key, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});
const { createTokenRendererSystem } = await import('../src/render/token-layer.js');
const { createActionAimingSystem } = await import('../src/actions/ui/aiming-controller.js');

function fixture(t, others, { quick = true } = {}) {
  const win = element(), doc = element(), container = element(), bus = element(), frames = [];
  Object.assign(win, {
    requestAnimationFrame(fn) { return frames.push(fn); }, cancelAnimationFrame() {},
    getComputedStyle() { return { position:'relative' }; },
  });
  Object.assign(doc, document, { defaultView:win, head:element(), body:element(), getElementById:()=>null });
  Object.assign(container, { ownerDocument:doc, parentElement:doc.body });
  const rows = [{ id:'caster', x:0 }, ...others].map(token => ({
    name:token.id, actorId:'a-'+token.id, x:1, y:0, placement:'map', floorId:'A', ...token,
  }));
  const get = id => rows.find(t => t.id === id);
  let tool = 'pan';
  const picks = [], selections = [];
  const api = {
    mapPackage:{ height:20, metersPerUnit:1 },
    map: { getContainer:()=>container, getPane:element, on() {}, off() {}, removeLayer() {},
      latLngToContainerPoint({ lat, lng }) { return { x:lng*60, y:lat*60 }; } },
    getState:()=>({ preferences:{ worldV2:{ id:'table', activeSceneId:'bridge' } } }),
    ruleset:pf1eRuleset,
    tokens:{ list:()=>rows, get, resolveActor:id=>({ actor:{ id:get(id).actorId, name:id } }) },
    selection:{ getPrimaryTokenId:()=> 'caster', getSelectedTokenIds:()=>['caster'] },
    getTool:()=>tool, setTool(value) { tool = value; this.emit('tool:change',{ tool }); },
    on(key, fn) { bus.addEventListener(key,fn); return ()=>bus.removeEventListener(key,fn); },
    emit(key, detail) { bus.fire(key,{ detail }); },
  };
  createTokenRendererSystem().register(api);
  createActionAimingSystem().register(api);
  api.on('token:select', event=>selections.push(event.detail.tokenId));
  t.after(()=>api.emit('app:destroy'));
  const begin = () => api.actions.beginCast({
    action:pf1eRuleset.actions.presets.find(a=>a.id==='pf1e-longsword'), casterTokenId:'caster',
    attackPick:{ quick, select:id=>picks.push(id), cancel:()=>picks.push('cancel') },
  });
  assert.ok(begin());
  function send(type,id,x=30) {
    const event = { pointerId:1, button:0, clientX:x, clientY:20, preventDefault() {}, stopImmediatePropagation() {},
      target: { closest:sel=>sel==='[data-token-id]' && id ? { dataset:{ tokenId:id } } : null } };
    (type === 'pointercancel' ? win : container).fire(type,event);
  }
  const tap = id => { send('pointerdown',id); send('click',id); };
  const picker = () => doc.body.children.find(e => e.dataset.attackPicker !== undefined && !e.removed);
  return { api, picks, selections, doc, container, get, begin, send, tap, picker,
    flush() { while (frames.length) frames.shift()(0); } };
}

test('an attack on a stack waits for an explicit choice, preserving the acting selection', t=>{
  const f = fixture(t,[{id:'wolf',name:'灰狼'},{id:'bear',name:'棕熊'},{id:'guard',floorId:'B'},
    {id:'shape',audienceVisibility:'vague'},{id:'secret',hidden:true}]);
  f.flush();
  f.tap('wolf');
  assert.deepEqual(f.picks,[]);
  const choices=f.picker().children.filter(el=>el.tag==='button');
  assert.deepEqual(choices.map(c=>c.textContent),['灰狼','棕熊']);
  choices[1].onclick();
  choices[0].onclick();
  assert.deepEqual(f.picks,['bear']);
  assert.deepEqual(f.selections,[]);
  assert.equal(f.api.getTool(),'pan');
});

test('Escape dismisses the stack without firing and the original picker still selects tokens after cancel', t=>{
  const f=fixture(t,[{id:'wolf'},{id:'bear'}]);
  f.flush();
  f.tap('wolf');
  const choice=f.picker().querySelector('button');
  f.doc.fire('keydown',{key:'Escape',stopImmediatePropagation() {}});
  assert.ok(f.api.actions.isAiming());
  assert.equal(f.picker(),undefined);
  choice.onclick();
  assert.deepEqual(f.picks,[]);
  f.api.actions.cancel();
  f.container.fire('keydown',{ key:'Enter', preventDefault() {}, stopImmediatePropagation() {},
    target:{ closest:()=>({querySelector:()=>({dataset:{tokenId:'wolf'}})}) } });
  const menu=f.doc.body.children.find(el=>el.className==='token-stack-picker' && !el.removed);
  assert.equal(menu.dataset.attackPicker,undefined);
  menu.querySelector('button').onclick();
  assert.deepEqual(f.selections,['wolf']);
  assert.deepEqual(f.picks,['cancel']);
});

test('a canceled stack cannot redirect a later attack, and revoked visibility wins over a stale marker', t=>{
  const f = fixture(t,[{id:'wolf'},{id:'bear'}],{quick:false});
  f.tap('wolf'); // first frame, before the usual label/stack layout
  const old=f.picker().querySelector('button');
  f.api.actions.cancel();
  assert.ok(f.begin());
  old.onclick();
  assert.deepEqual(f.picks,['cancel']);
  f.tap('wolf');
  f.get('wolf').audienceVisibility='vague';
  f.picker().querySelector('button').onclick();
  assert.deepEqual(f.picks,['cancel']);
  f.tap('bear');
  assert.deepEqual(f.picks,['cancel','bear']);
});

test('tapping the caster only picks a single co-located same-floor, precise target', t=>{
  const f=fixture(t,[{id:'wolf',x:0,audienceRestricted:true,audienceVisibility:'precise'},
    {id:'other',x:0,floorId:'B'},{id:'shape',x:0,audienceVisibility:'vague'},{id:'near',x:0.2}]);
  f.flush();
  f.tap('caster');
  assert.deepEqual(f.picks,['wolf']);
});

test('dragging back over the same token, canceled pointers and mismatched markers never fire', t=>{
  const f=fixture(t,[{id:'wolf'},{id:'bear',x:2}]);
  f.flush();
  f.send('pointerdown','wolf');
  f.send('pointermove','wolf',42);
  f.send('click','wolf');
  f.send('pointerdown','wolf');
  f.send('pointercancel','wolf');
  f.send('click','wolf');
  f.send('pointerdown','wolf');
  f.send('click','bear');
  f.tap(null);
  f.tap('caster');
  assert.deepEqual(f.picks,[]);
  assert.ok(f.api.actions.isAiming());
  f.tap('bear');
  assert.deepEqual(f.picks,['bear']);
});
