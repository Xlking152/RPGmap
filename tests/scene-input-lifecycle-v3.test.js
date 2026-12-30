import test, { after } from 'node:test';
import assert from 'node:assert/strict';

class Element {
  constructor() { this.style = {}; this.dataset = {}; this.children = []; this.listeners = new Map();
    this.classList = { add() {}, remove() {} }; }
  append(...children) { this.children.push(...children); }
  addEventListener(name, listener) {
    if (name==='click' && !this.firstClick) this.firstClick=listener;
    this.listeners.set(name, listener);
  }
  removeEventListener(name) { this.listeners.delete(name); }
  getBoundingClientRect() { return { left: 0, top: 0 }; }
}
const bootstrapDocument = { documentElement: { style: {} }, createElement: () => new Element() };
const originalGlobals = new Map(['window', 'document', 'navigator'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const bootstrapWindow = { document: bootstrapDocument, navigator: { userAgent: 'Node', platform: 'Win32' },
  screen: { deviceXDPI: 1, logicalXDPI: 1 }, devicePixelRatio: 1 };
for (const [key, value] of Object.entries({ window: bootstrapWindow, document: bootstrapDocument, navigator: bootstrapWindow.navigator }))
  Object.defineProperty(globalThis, key, { configurable: true, value });
const L = (await import('leaflet')).default;
const originalLeaflet = { layerGroup: L.layerGroup, polyline: L.polyline, circleMarker: L.circleMarker, tooltip: L.tooltip, marker: L.marker, divIcon: L.divIcon };
L.layerGroup = () => ({ layers: [], addTo(map) { map.layers.push(this); return this; }, clearLayers() { this.layers = []; } });
const visual = () => ({ addTo(layer) { layer.layers.push(this); return this; }, setLatLng() { return this; }, setContent() { return this; } });
L.polyline = L.circleMarker = L.tooltip = L.marker = visual;
L.divIcon = value => value;
const { createMovementController } = await import('../src/movement/controller.js');
after(() => {
  Object.assign(L, originalLeaflet);
  for (const [key, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

function fixture(extra = {}) {
  const doc = new Element(), container = new Element(), timers = new Map(), handlers = new Map();
  let sequence = 0, pending = false, tool = 'pan';
  const window = { setTimeout(fn) { const id = ++sequence; timers.set(id, fn); return id; }, clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(fn) { const id = ++sequence; timers.set(id, fn); return id; }, cancelAnimationFrame(id) { timers.delete(id); },
    addEventListener() {}, removeEventListener() {} };
  Object.assign(doc, { defaultView: window, head: new Element(), activeElement: null,
    createElement: () => new Element(), getElementById: () => null });
  container.ownerDocument = doc;
  let dragging = true;
  const token = { id: 'token', placement: 'map', x: 10, y: 10 };
  const commands = [], validations = [], statuses = [];
  const api = { mapPackage: { id: 'map', version: '1', width: 100, height: 100 },
    world: { isSceneTransitionPending: () => pending },
    map: { layers: [], getContainer: () => container, getPane: () => ({ style: {} }),
      containerPointToLatLng: point => ({ lng: point[0], lat: point[1] }), removeLayer() {},
      dragging: { enabled: () => dragging, disable: () => { dragging = false; }, enable: () => { dragging = true; } } },
    tokens: { get: () => token }, selection: { getSelectedTokenIds: () => [token.id], getPrimaryTokenId: () => token.id,
      replace() {}, subscribe: () => () => {} },
    movement: { canonicalSceneTokens: true, cancelPending() {}, inspectMovementAccess: () => ({ valid: true }) },
    movementFast: { moveTokenPath(...args) { return new Promise((resolve, reject) => commands.push({ args, resolve, reject })); },
      validateTokenMove(...args) { return new Promise(resolve => validations.push({ args, resolve })); } },
    getTool: () => tool, setTool: value => { tool = value; }, setStatus: message => statuses.push(message),
    on(name, callback) { const list = handlers.get(name) || []; list.push(callback); handlers.set(name, list);
      return () => handlers.set(name, list.filter(fn => fn !== callback)); },
    emit(name, detail) { if (name.endsWith('-starting')) pending = true; if (name.endsWith('-failed') || name.endsWith('-complete')) pending = false;
      for (const callback of handlers.get(name) || []) callback({ detail }); },
  };
  Object.assign(api.mapPackage, extra);
  createMovementController({ settings: { step: 1, beginSession() {}, subscribe: () => () => {} } }).register(api);
  return { api, doc, timers, commands, validations, statuses,
    key(key) { doc.listeners.get('keydown')({ key, target: { closest: () => null }, preventDefault() {}, stopImmediatePropagation() {} }); },
    flush() { const scheduled = [...timers]; timers.clear(); for (const [, fn] of scheduled) fn(); } };
}

test('P8 a second pointer, stale hover or lost capture cannot redirect or submit the active drag',()=>{
  const {api,doc,commands,timers}=fixture();
  const el=api.map.getContainer();
  const down={isPrimary:true,button:0,buttons:1,pointerId:7,clientX:10,clientY:90,target:{closest:()=>({dataset:{tokenId:'token'}})},
    preventDefault(){},stopPropagation(){}};
  const move={...down,clientX:17,target:el};
  const other={...move,pointerId:12,clientX:80};
  const lost=el.listeners.get('lostpointercapture');
  const phase=()=>api.movementUi.getState().phase;
  el.listeners.get('pointerdown')(down);
  el.listeners.get('pointerdown')({...down,pointerId:12});
  doc.listeners.get('pointermove')(other);
  doc.listeners.get('pointermove')({...move,buttons:0});
  assert.equal(timers.size,0);
  doc.listeners.get('pointermove')(move);
  doc.listeners.get('pointerup')(other);
  doc.listeners.get('pointercancel')(other);
  lost({...other,type:'lostpointercapture'});
  assert.equal(phase(),'planning');
  lost({...move,type:'lostpointercapture'});
  assert.equal(phase(),'idle');
  assert.equal(timers.size,0);
  assert.equal(commands.length,0);
  assert.ok(api.map.dragging.enabled());
  el.listeners.get('pointerdown')(down);
  doc.listeners.get('pointermove')(move);
  doc.listeners.get('pointerup')({...move,buttons:0});
  lost({...move,type:'lostpointercapture'});
  assert.equal(phase(),'committing');
  assert.equal(commands.length,1);
  api.emit('app:destroy');
  assert.ok(!el.listeners.has('lostpointercapture'));
});

test('touch cancellation, party lock and path planning only restore panning owned by the token drag',()=>{
  for(const enabled of [true,false]){
    const {api,doc,commands}=fixture(),el=api.map.getContainer(),classes=new Set();
    el.classList={add:name=>classes.add(name),remove:name=>classes.delete(name)};
    if(!enabled)api.map.dragging.disable();
    const down={isPrimary:true,pointerType:'touch',button:0,buttons:1,pointerId:7,clientX:10,clientY:90,
      target:{closest:()=>({dataset:{tokenId:'token'}})},preventDefault(){},stopPropagation(){}};
    const move={...down,clientX:17,target:el};
    const state=()=>[api.movementUi.getState().phase,classes.has('fvtt-token-dragging'),api.map.dragging.enabled()];
    const start=()=>{
      el.listeners.get('pointerdown')(down);
      doc.listeners.get('pointermove')(move);
      assert.deepEqual(state(),['planning',true,false]);
    };
    start();
    doc.listeners.get('pointercancel')(move);
    assert.deepEqual(state(),['idle',false,enabled]);
    start();
    doc.listeners.get('pointerup')({...move,buttons:0,ctrlKey:true});
    assert.deepEqual(state(),['planning',false,enabled]);
    api.movementUi.cancel();
    start();
    api.emit('movement:party-lock-change',{blocked:true});
    assert.deepEqual(state(),['idle',false,enabled]);
    api.movement.inspectMovementAccess=()=>({valid:false});
    el.listeners.get('pointerdown')(down);
    assert.deepEqual(state(),['idle',false,enabled]);
    assert.equal(commands.length,0);
    api.emit('app:destroy');
  }
});

test('P8 consumes a captured drag click exactly once without eating a keyboard click or the next press',()=>{
  const {api,doc,commands}=fixture();
  const el=api.map.getContainer();
  let consumed=0;
  const down={button:0,pointerId:7,clientX:10,clientY:90,target:{closest:()=>({dataset:{tokenId:'token'}})},
    preventDefault(){},stopPropagation(){}};
  const move={...down,clientX:14,target:el};
  const click={...move,detail:1,stopImmediatePropagation(){consumed++;}};
  const drag=()=>{
    el.listeners.get('pointerdown')(down);
    doc.listeners.get('pointermove')(move);
  };
  drag();
  api.movementUi.cancel();
  el.firstClick(click);
  assert.equal(consumed,1);
  assert.equal(commands.length,0);
  drag();
  api.movementUi.cancel();
  el.listeners.get('pointerdown')({...down,target:{closest:()=>null}});
  el.firstClick(click);
  assert.equal(consumed,1);
  drag();
  doc.listeners.get('pointerup')(move);
  el.firstClick({...click,detail:0});
  el.firstClick({...click,pointerId:8});
  assert.equal(consumed,1);
  el.firstClick(click);
  el.firstClick(click);
  assert.equal(consumed,2);
  assert.equal(commands.length,1);
  api.emit('app:destroy');
});

test('P8 only skips drag reselection if the same selection is also the current vision source',()=>{
  const {api}=fixture();
  const selected=[];
  let source=null;
  api.vision={getSource:()=>source};
  api.selection.replace=(ids,id)=>{selected.push([ids,id]);source=id;};
  const press=()=>api.map.getContainer().listeners.get('pointerdown')({
    button:0,pointerId:1,clientX:10,clientY:90,target:{closest:()=>({dataset:{tokenId:'token'}})},
    preventDefault(){},stopPropagation(){},
  });
  press();
  api.movementUi.cancel();
  press();
  api.movementUi.cancel();
  assert.equal(selected.length,1);
  source='other';
  press();
  assert.equal(selected.length,2);
  api.emit('app:destroy');
});

test('P8 hover reuses a snapped cell, refreshes a closed door and still validates release', async () => {
  for (const map of [{}, {gridMode:'tactical',gridSnap:'cell',gridSizeMeters:1.5,gridOrigin:[.25,.25]}]) {
    const {api,doc,flush,commands}=fixture(map);
    let revision=4,blocked=false;
    const routes=[];
    api.getStateRevision=()=>revision;
    api.movementFast.inspectTokenPath=(_id,points)=>{
      routes.push(points.at(-1));
      return {valid:!blocked,reason:blocked?'门已关闭':''};
    };
    assert.equal(api.movementUi.begin('token'),true);
    routes.length=0;
    const hover=x=>doc.listeners.get('pointermove')({clientX:x,clientY:82.5});
    for(const x of [8.5,8.65,8.39,8.25]){hover(x);flush();}
    assert.deepEqual(routes,[{x:8.5,y:17.5}]);
    blocked=true;
    api.emit('state:patch',{});
    api.emit('multiplayer:capabilities',{});
    flush();
    assert.equal(routes.length,2);
    blocked=false;
    revision++;
    hover(8.5);
    flush();
    assert.equal(routes.length,3);
    hover(10.9);
    hover(11.5);
    flush();
    assert.equal(routes.length,4);
    const move=api.movementUi.commit();
    assert.deepEqual(commands[0].args[2],[{x:11.5,y:17.5}]);
    commands[0].resolve({valid:false,reason:'关门'});
    assert.equal(await move,false);
    hover(11.5);
    flush();
    assert.equal(routes.length,6);
    api.emit('state:patch',{});
    api.emit('scene:reset-starting',{});
    flush();
    assert.equal(routes.length,6);
    assert.ok(api.map.layers.every(layer=>!layer.layers.length));
    api.emit('app:destroy');
  }
});

test('switching cancels a deferred plan, clears previews and never dereferences a removed interaction', async () => {
  const value = fixture();
  assert.equal(value.api.movementUi.begin('token'), true);
  assert.ok(value.api.map.layers.some(layer => layer.layers.length));
  const planned = value.api.movementUi.plan('token', { x: 20, y: 10 });
  value.api.emit('scene:switch-starting', { sceneId: 'b' });
  assert.equal(value.api.movementUi.getState().phase, 'idle');
  assert.ok(value.api.map.layers.every(layer => layer.layers.length === 0));
  assert.equal(value.api.movementUi.begin('token'), false);
  value.validations[0].resolve({ valid: true });
  assert.equal(await planned, null);
  assert.ok(value.api.map.layers.every(layer => layer.layers.length === 0));
  value.api.emit('scene:switch-complete', { sceneId: 'b' });
  assert.equal(value.api.movementUi.begin('token'), true);
  value.api.emit('app:destroy');
});

test('WASD cancellation removes queued work and ignores the pending old-scene ACK', async () => {
  const value = fixture();
  value.key('d'); value.flush();
  assert.equal(value.commands.length, 1);
  value.key('s');
  value.api.emit('scene:reset-starting', { sceneId: 'a' });
  const before = value.statuses.length;
  value.commands[0].resolve({ valid: true, distance: 1 });
  for (let index = 0; index < 5; index++) await Promise.resolve();
  value.flush();
  assert.equal(value.commands.length, 1);
  assert.equal(value.statuses.length, before, 'a late ACK cannot overwrite the new Scene status');
  value.key('w'); value.flush();
  assert.equal(value.commands.length, 1, 'input remains blocked until reset finishes');
  value.api.emit('scene:reset-failed', { sceneId: 'a' });
  value.key('w'); value.flush();
  assert.equal(value.commands.length, 2);
  value.api.emit('app:destroy');
  value.commands[1].resolve({ valid: true, distance: 1 });
});

test('the new Scene keyboard lane can operate while the cancelled Scene still awaits its ACK', async () => {
  const value = fixture();
  value.key('d'); value.flush();
  value.api.emit('scene:switch-starting', { sceneId: 'b' });
  value.api.emit('scene:switch-complete', { sceneId: 'b' });
  value.key('w'); value.flush();
  assert.equal(value.commands.length, 2, 'cancelled input does not hold the new Scene queue');
  value.commands[0].resolve({ valid: true, distance: 1 });
  for (let index = 0; index < 5; index++) await Promise.resolve();
  value.key('s'); value.flush();
  assert.equal(value.commands.length, 2, 'the cancelled callback cannot unlock the new in-flight lane');
  value.commands[1].resolve({ valid: true, distance: 1 });
  for (let index = 0; index < 5; index++) await Promise.resolve();
  value.flush();
  assert.equal(value.commands.length, 3);
  value.api.emit('app:destroy'); value.commands[2].resolve({ valid: true, distance: 1 });
});
