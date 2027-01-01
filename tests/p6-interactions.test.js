import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { listScenePortals, validatePortalUse } from '../src/engine/portals.js';
import { createFeatureControlLayer } from '../src/interaction/control-layer.js';
import { guardMapPress } from '../src/interaction/action-press.js';
import { validateDoorInteraction } from '../src/interaction/door-authority.js';
import { resolveWindowTraversal } from '../src/interaction/window-authority.js';
import { deriveSceneState } from '../src/engine/state.js';
import { resolvePitMove } from '../src/movement/pit.js';

// Only Leaflet and the DOM are stand-ins. Exercise real control markup, native
// handlers, door sight, window traversal, portal validation and pit geometry.
function element() {
  const handlers = new Map();
  return {
    dataset:{}, style:{}, children:[], isConnected:true, attrs:{},
    setAttribute(k, v) { this.attrs[k] = v; },
    getContext() {}, focus() { this.focused = true; }, contains() { return false; },
    append(...parts) { this.children.push(...parts); },
    remove() { this.isConnected = false; },
    addEventListener(k, f) { if (!handlers.has(k)) handlers.set(k,new Set()); handlers.get(k).add(f); },
    removeEventListener(k, f) { handlers.get(k)?.delete(f); },
    dispatch(type, event = {}) {
      event.type = type;
      for (const fn of [...(handlers.get(type) || [])]) fn(event);
    },
  };
}
const globals = ['window','document'].map(k => [k,Object.getOwnPropertyDescriptor(globalThis,k)]);
globalThis.document = {documentElement:element(),createElement:element,createElementNS:element};
globalThis.window = {document,navigator:{userAgent:'test',platform:'Win32'},screen:{},devicePixelRatio:1};
const L = (await import('leaflet')).default;
const original = {...L};
L.DomEvent = {}; // The production facade only exposes two event helpers.
L.divIcon = opts => opts;
L.marker = (at, {icon}) => ({ node:icon.html, addTo(layer) { icon.html.at = at; layer.map.markers.push(icon.html); return this; } });
L.polyline = line => ({line});
L.circleMarker = end => ({end});
L.layerGroup = parts => ({
  addTo(parent) {
    this.map = parent.map || parent;
    if (parts?.length) this.map.preview = parts;
    return this;
  },
  clearLayers() {
    for (const marker of this.map.markers) marker.remove();
    this.map.markers.length = 0;
    this.map.preview = null;
  },
  removeLayer(marker) {
    if (!marker?.node) { this.map.preview = null; return; }
    marker.node.remove();
    this.map.markers = this.map.markers.filter(m=>m!==marker.node);
  },
});
const {createPortalControlsSystem} = await import('../src/ui/portal-controls.js');
after(() => {
  Object.assign(L, original);
  for (const [k, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis,k,descriptor);
    else delete globalThis[k];
  }
});
const flush = () => new Promise(resolve => setImmediate(resolve));
const box = (x, y, w, h) => [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
function opening(kind = 'door', extra = {}) {
  return { id:'frame',name:'房门',kind, floorId:'ground',center:[11,10],
    geometry:{ type:'polygon',points:box(10.9,9,0.2,2) }, capabilities:{openable:true}, ...extra };
}

function setup(t, features = [], role='player') {
  const pane = element(), bus = element(), calls = [], notices = [];
  const doc = {...document,...element(),body:element(),head:element(),getElementById:() => null};
  const container = {...element(),ownerDocument:doc,parentElement:element()};
  pane.querySelectorAll = () => pane.menus || [];
  const state = { controllable:true, connected:true, role, source:null, floor:'ground',
    selection:['piece'], phase:'idle', aim:false, tool:'pan', transition:false };
  const piece = { id:'piece',placement:'map',actorId:'hero',x:10,y:10,diameterMeters:1,
    floorId:'ground', elevationMeters:0 };
  const scene = { id:'room', tokens:[piece], sceneEvents:[], featureStates:{}, settings:{} };
  const world = { actors:[{id:'hero',type:'pc'}], activeSceneId:scene.id, scenes:[scene] };
  const mapPackage = { id:'a17', width:50, height:50, features, metersPerUnit:1,
    floors:[ {id:'ground', floorIndex:0, baseElevationMeters:0, zRange:[0,3]},
      {id:'upper', floorIndex:1, baseElevationMeters:3, zRange:[3,6]} ] };
  const map = {
    markers:[], getContainer:() => container, getPane:() => pane, getSize:() => ({x:800,y:600}),
    getCenter:() => ({}), getZoom:() => 4, removeLayer(){},
    on(types,fn){for(const type of types.split(' '))bus.addEventListener(type,fn);},
    off(types,fn){for(const type of types.split(' '))bus.removeEventListener(type,fn);},
    latLngToContainerPoint:p => ({x:p.lng*10, y:p.lat*10}),
  };
  const api = {
    map, mapPackage, getState:() => ({preferences:{worldV2:world}}),
    floors:{getActiveFloorId:() => state.floor}, getTool:() => state.tool,
    actions:{isAiming:() => state.aim}, movementUi:{getState:() => ({phase:state.phase})},
    on(type, fn) { bus.addEventListener(type,fn); return () => bus.removeEventListener(type,fn); },
    showToast(msg,kind) { notices.push([kind,msg]); },
    vision:{getSource:() => state.source},
    selection:{getSelectedTokenIds:() => state.selection, subscribe:fn => api.on('selection',fn)},
    interaction:{
      stateForFeature:id => scene.featureStates[id] || {},
      execute(action, payload) { calls.push({type:action,payload}); },
    },
    multiplayer:{
      getConnectionState:() => ({connected:state.connected,retainsServerState:true,session:{role:state.role}}),
      canControlToken:id => state.controllable && id === piece.id,
    },
    portals:{
      list:floorId => listScenePortals({mapPackage,scene,floorId}),
      use(id, options) {
        const portal = this.list(state.floor).find(p => p.id === id);
        const validation = validatePortalUse({portal,tokens:scene.tokens.filter(p => options.tokenIds.includes(p.id)),
          scene,mapPackage,canControlToken:api.multiplayer.canControlToken,requireAllInRange:true});
        if (!validation.valid) throw new Error(validation.reason);
        calls.push({type:'portal',id,options});
        return {pending:state.role === 'player'};
      },
    },
    world:{
      isSceneTransitionPending:() => state.transition,
      performOperations([operation], options) { calls.push({...operation, ...options}); },
    },
  };
  createFeatureControlLayer().register(api);
  createPortalControlsSystem().register(api);
  const render = (type='state:patch', event) => bus.dispatch(type, event);
  t.after(() => render('app:destroy'));
  const find = key => map.markers.find(node => node.innerHTML.includes(key));
  return {map,api,state,doc,pane,container,scene,mapPackage,piece,calls,notices,find,render};
}
function event(target) {
  return {target, stopPropagation(){ this.stopped = true; }, preventDefault(){ this.prevented = true; }};
}
function activate(node, key) {
  const button = key === null ? null : {
    dataset:key ? {[key]:'frame'} : {},
    closest:() => node.menu,
    hasAttribute:name => node.innerHTML.includes(name + '="true"'),
  };
  const e = event({closest:() => button});
  node.onclick(e);
  assert.ok(e.stopped);
}

test('A17 hand-painted door replaces a GM centre toggle and obeys floor, range, visibility and lock in actor view', t => {
  const gate = opening();
  const {scene,find,container,state,render,piece,calls,map} = setup(t,[gate],'gm');
  const [ctrl] = container.children[0].children[0].children;
  assert.equal(ctrl.className, 'feature-map-control');
  assert.ok(!ctrl.hidden && !ctrl.inert);
  assert.equal(map.markers.length,0);
  scene.occlusionShapes = [
    { id:'host', kind:'wall', points:box(10.9,5,0.2,10), floorId:'ground' },
    { id:'sketch', hostShapeId:'host', kind:'door', featureId:gate.id, points:gate.geometry.points, floorId:'ground' },
  ];
  render();
  assert.ok(ctrl.inert);
  assert.equal(map.markers.length,1);
  state.source = piece.id;
  render('vision:source-change');
  assert.ok(container.children[0].hidden);
  assert.equal(map.markers.length,1);
  scene.featureStates.frame = {locked:true};
  render();
  assert.match(find('data-door-id').innerHTML,/data-opening-state="locked".*aria-disabled="true"/);
  activate(find('data-door-id'));
  piece.x = 1;
  render();
  assert.equal(map.markers.length,0);
  piece.x = 10;
  gate.hidden = true;
  render();
  assert.equal(map.markers.length,0);
  delete gate.hidden;
  piece.floorId = state.floor = 'upper';
  render('floor:change');
  assert.equal(map.markers.length,0);
  piece.floorId = state.floor = 'ground';
  scene.featureStates.frame = {locked:false};
  render('floor:change');
  assert.match(find('data-door-id').innerHTML, /门已关/);
  activate(find('data-door-id'));
  assert.deepEqual(calls,[{type:'scene.door.use',payload:{sceneId:'room',tokenId:piece.id,featureId:'frame',action:'open'},source:'occlusion:door'}]);
});

test('A17 inspect by long touch without firing a door or expanding a menu on release',()=>{
  const root=element();
  guardMapPress(root);
  function press(pointerType,ms,detail=1){
    root.dispatch('pointerdown',{pointerType,timeStamp:220});
    const e={...event(),timeStamp:220+ms,detail,stopImmediatePropagation(){this.stopped=true}};
    root.dispatch('click',e);
    return [!!e.stopped,!!e.prevented];
  }
  assert.deepEqual(press('touch',520),[true,true]);
  assert.deepEqual(press('touch',100),[false,false]);
  assert.deepEqual(press('touch',580,0),[false,false]);
  assert.deepEqual(press('mouse',580),[false,false]);
});

test('A17 DOM handlers do not click through, accept repeat keys, leak stale selection or invert on redraw', async t => {
  const {find,state,calls,render,scene,map} = setup(t,[opening()]);
  const node = find('data-door-id');
  for (const action of ['onpointerdown','onmousedown','ontouchstart','ondblclick','oncontextmenu']) {
    const e = event();
    node[action](e);
    assert.ok(e.stopped);
  }
  for (const key of ['Enter',' ']) {
    const e = {...event(),key,repeat:true};
    node.onkeydown(e);
    assert.ok(e.prevented && e.stopped);
    const once = {...event(),key};
    node.onkeydown(once);
    assert.ok(once.stopped && !once.prevented);
  }
  for (const [key,value] of Object.entries({aim:true,phase:'planning',tool:'occlusion',
    transition:true,controllable:false,connected:false})) {
    const previous = state[key];
    state[key] = value;
    activate(node);
    state[key] = previous;
  }
  state.selection = ['another-uncontrolled-piece'];
  render('selection');
  assert.equal(map.markers.length,0);
  activate(node);
  assert.equal(calls.length,0);
  state.selection = ['piece'];
  render('selection');
  activate(find('data-door-id'));
  await flush();
  scene.featureStates.frame = {open:true};
  render();
  assert.match(find('data-door-id').innerHTML,/门已开/);
  activate(find('data-door-id'));
  assert.equal(calls.length,1);
  assert.equal(calls[0].payload.action,'open');
  state.controllable = false;
  render('multiplayer:capabilities');
  assert.equal(map.markers.length,0);
});

test('A17 GM direct switch respects aim, movement and revoked access and suppresses fast double clicks', async t => {
  const {state,calls,container} = setup(t,[opening()],'gm');
  const [ctrl] = container.children[0].children[0].children;
  assert.equal(ctrl.className, 'feature-map-control');
  const press = () => ctrl.dispatch('click',event(ctrl));
  state.aim = true; press(); state.aim = false;
  state.phase = 'committing'; press(); state.phase = 'idle';
  state.role = 'player'; press(); state.role = 'gm';
  state.connected = false; press(); state.connected = true;
  assert.equal(calls.length,0);
  press();
  await flush();
  press();
  assert.equal(calls.length,1);
  assert.equal(calls[0].type,'open');
});

test('P8 panning preserves an open window menu but evicts distant and revoked controls', t=>{
  const win=opening('window',{name:'侧窗',shuttered:true});
  const {map,find,render,scene,state}=setup(t,[win]);
  const id='data-window-shutter-id';
  const original=find(id);
  const point=map.latLngToContainerPoint;
  let x=0;
  map.latLngToContainerPoint=p=>({...point(p),x:point(p).x+x});
  x=45;
  render('move');
  assert.equal(find(id),original);
  x=900;
  render('move');
  assert.equal(find(id),undefined);
  assert.equal(original.isConnected,false);
  x=0;
  render('move');
  assert.notEqual(find(id),original);
  scene.featureStates.frame={shuttered:false};
  render('state:patch');
  const menu=find('data-window-traverse-id');
  assert.ok(menu);
  x=10;
  render('move');
  assert.equal(find('data-window-traverse-id'),menu);
  state.controllable=false;
  render('multiplayer:capabilities');
  render('move');
  assert.equal(find('data-window-traverse-id'),undefined);
});

test('A17 shutter first opens directly, then offers traverse/close, with a keyboard landing preview', async t => {
  const win = opening('window',{name:'东窗',shuttered:true});
  const {find,calls,map,scene,render,container} = setup(t,[win]);
  assert.equal(container.children[0].children[0].children.length,0);
  const closed = find('data-window-shutter-id');
  assert.doesNotMatch(closed.innerHTML,/details|data-window-traverse-id/);
  assert.equal(closed.onpointerenter,undefined);
  activate(closed,'windowShutterId');
  assert.deepEqual(calls[0].payload,{sceneId:'room',featureId:'frame',tokenId:'piece',shuttered:false});
  await flush();
  scene.featureStates.frame = {shuttered:false};
  render();
  const open = find('data-window-traverse-id');
  assert.match(open.innerHTML,/details.*summary.*关窗板/);
  open.onfocusin();
  assert.equal(map.preview[0].line[0].lng,10);
  assert.equal(map.preview[0].line[1].lng,11);
  assert.ok(map.preview[1].end.lng>11);
  open.onfocusout({});
  assert.equal(map.preview,null);
  win.climbable = false;
  render();
  assert.equal(find('data-window-traverse-id'),undefined);
  assert.match(find('data-window-shutter-id').innerHTML,/无法翻越/);
  win.hidden = true;
  render();
  assert.equal(map.markers.length,0);
});

test('A17 opening the window menu never traverses until its separate button is activated', t => {
  const {find,calls,map} = setup(t,[opening('window')]);
  const open = find('data-window-traverse-id');
  assert.equal(map.markers.length,1);
  activate(open,null);
  assert.equal(calls.length,0);
  activate(open,'windowTraverseId');
  assert.deepEqual(calls,[{type:'window.traverse',payload:{sceneId:'room',featureId:'frame',tokenId:'piece'},source:'window:traverse'}]);
});

test('A17 same-floor pit previews an actual edge crossing, Escape cancels and only confirmation can jump', t => {
  const {mapPackage,map,render,piece,find,pane,doc,calls} = setup(t);
  const zone = {id:'pit',elevationMeters:0,polygon:box(11,7,5,6)};
  mapPackage.terrainElevationZones = [zone];
  render();
  assert.equal(map.markers.length,0);
  zone.elevationMeters = -2.5;
  render();
  const icon = find('data-pit-action="jump"');
  const destination = resolvePitMove(piece,mapPackage,deriveSceneState([]));
  assert.equal(icon.at.lng,11);
  assert.ok(destination.x>icon.at.lng);
  assert.match(icon.innerHTML,/坠落 2\.5 m.*data-confirm-jump.*确认跳下 2\.5 m/);
  icon.onpointerenter();
  assert.equal(map.preview[2].end.lng,11);
  assert.deepEqual(map.preview[1].end,{lat:mapPackage.height-destination.y,lng:destination.x});
  activate(icon,null);
  const summary = element();
  const menu = {open:true,contains:node => node === summary,querySelector:() => summary};
  icon.menu = menu;
  pane.menus = [menu];
  const escape = {...event(summary),key:'Escape'};
  doc.dispatch('keydown',escape);
  assert.ok(escape.prevented && escape.stopped && summary.focused && !menu.open);
  assert.equal(map.preview,null);
  activate(icon,'confirmJump');
  menu.open = true;
  doc.dispatch('focusin',event(element()));
  assert.equal(menu.open,false);
  menu.open = true;
  doc.dispatch('pointerdown',event(element()));
  assert.equal(menu.open,false);
  assert.equal(calls.length,0);
  menu.open = true;
  activate(icon,'confirmJump');
  activate(icon,'confirmJump');
  assert.deepEqual(calls,[{type:'token.move',payload:{sceneId:'room',tokenId:'piece',placement:'map',
    movementMode:'walk',...destination},source:'pit:jump-in'}]);
});
test('A17 the near rim climb is immediate and a zero-depth or flying actor has no jump', t => {
  const {mapPackage,piece,find,calls,render,map} = setup(t);
  mapPackage.terrainElevationZones = [{id:'pit',elevationMeters:-2,polygon:box(9,7,5,6)}];
  piece.elevationMeters = -2;
  render();
  const icon = find('data-pit-action="climb"');
  assert.doesNotMatch(icon.innerHTML,/data-confirm-jump/);
  assert.equal(icon.at.lng,piece.x);
  icon.onpointerenter();
  assert.equal(map.preview[2].end.lng,9);
  assert.ok(map.preview[1].end.lng<9);
  activate(icon);
  assert.equal(calls[0].payload.verticalAction,'pit-climb');
  assert.equal(calls[0].payload.elevationMeters,0);
  piece.flying = true;
  render();
  assert.equal(find('data-pit-action'),undefined);
});
test('A17 upper slab risk confirms through the portal authority and never emits a same-floor move', t => {
  const {state,piece,scene,render,find,calls,map} = setup(t);
  const hit = {id:'slab',floorId:'upper',createsDropTo:'ground',fallHeightMeters:3,polygon:box(9,9,2,2)};
  scene.sceneEvents = [{id:'blast',type:'damage',floorSlabHits:[hit]}];
  render();
  assert.equal(map.markers.length,0);
  state.floor = piece.floorId = 'upper';
  piece.elevationMeters = 3;
  render('floor:change');
  const icon = find('data-portal-reason="slab-breach"');
  assert.match(icon.innerHTML,/坠落 3 m.*data-confirm-jump/);
  activate(icon,null);
  assert.equal(calls.length,0);
  activate(icon,'confirmJump');
  assert.deepEqual(calls,[{type:'portal',id:'dynamic-portal-breach-slab',options:{tokenIds:['piece']}}]);
});

test('A17 the real Lanzhou house keeps Player request, return, range, lock and ownership rules', async t => {
  // The CI unit fixture is immutable. Daily map acceptance requires the actual development archive.
  const district = process.env.RPGMAP_DEV_EIGHT === '1'
    ? (await (await import('../scripts/development-maps.mjs')).townSource()).inspected.scenes.get('district-hub').data
    : JSON.parse(await readFile(new URL('../maps/lanzhou-region/district-hub/map.json',import.meta.url),'utf8'));
  const original = district.portals.find(p => p.instanceKey === 'south-market-house-1');
  const {scene,state,mapPackage,map,piece,render,find,calls,notices} = setup(t);
  const gate = {...original,floorId:'ground'};
  mapPackage.portals = [gate, {...gate,id:'stairs',stair:true}, {...gate,id:'hidden',hidden:true}];
  render();
  assert.equal(map.markers.length,0);
  Object.assign(piece,{x:gate.x,y:gate.y});
  gate.locked = true;
  render();
  assert.equal(map.markers.length,1);
  activate(find('data-portal-id'));
  assert.equal(calls.length,0);
  gate.locked = false;
  render();
  const request = find('data-portal-id');
  assert.match(request.innerHTML,/aria-label="申请 · 推门进入民宅/);
  assert.doesNotMatch(request.innerHTML,/>申请/);
  state.controllable = false;
  activate(request);
  assert.equal(calls.length,0);
  state.controllable = true;
  activate(request);
  activate(request);
  await flush();
  assert.deepEqual(calls,[{type:'portal',id:gate.id,options:{tokenIds:['piece']}}]);
  assert.equal(notices.length,0); // A pending request cannot report success.
  mapPackage.portals = [];
  scene.dynamicPortals = [{...gate,id:'return',isReturnPortal:true,label:'返回坊市'}];
  render();
  const back = find('data-portal-id="return"');
  assert.match(back.innerHTML,/申请 · 返回坊市/);
  activate(back);
  assert.equal(calls[1].id,'return');
});

test('A17 no implicit actor, no GM takeover while disconnected and no lock hints in blind actor view', t => {
  const {api,map,state,render,find,scene,piece} = setup(t,[opening()]);
  scene.featureStates.frame = {locked:true};
  state.selection = [];
  render('selection');
  assert.equal(map.markers.length,0);
  state.source = piece.id;
  api.vision.getVisibleRegion = () => ({tokenId:'piece',preciseRangeMeters:0,vagueRangeMeters:12});
  render('vision:source-change');
  assert.equal(map.markers.length,0);
  api.vision.getVisibleRegion = () => ({tokenId:'piece',preciseRangeMeters:9});
  render('vision:source-change');
  assert.ok(find('data-opening-state="locked"'));
  state.connected = false;
  state.controllable = false;
  render('multiplayer:status');
  assert.equal(map.markers.length,0);
});

test('A17 GM remote opens a shutter without choosing a nearby actor to jump or traverse', t => {
  const {mapPackage,state,render,find,calls} = setup(t,[opening('window')],'gm');
  mapPackage.terrainElevationZones = [{id:'near',elevationMeters:-3,polygon:box(11,7,5,6)}];
  state.selection = [];
  render('selection');
  assert.equal(find('data-pit-action'),undefined);
  assert.equal(find('data-window-traverse-id'),undefined);
  activate(find('data-window-shutter-id'),'windowShutterId');
  assert.deepEqual(calls[0].payload,{sceneId:'room',featureId:'frame',shuttered:true});
});

test('A17 a blocked line of sight conceals the old exit and pit even when both are within reach', t => {
  const {mapPackage,render,map} = setup(t);
  mapPackage.terrainElevationZones = [{id:'near',elevationMeters:-2,polygon:box(11,7,5,6)}];
  mapPackage.portals = [{id:'exit',kind:'scene',floorId:'ground',x:12,y:10,radiusMeters:3}];
  render();
  assert.equal(map.markers.length,2);
  mapPackage.occlusionShapes = [{id:'barrier',kind:'wall',points:box(10.75,5,0.2,10),floorId:'ground'}];
  render();
  assert.equal(map.markers.length,0);
});

test('A17 editor rehearsal validates closed window, vault, pit descent and climb without editing the source', async () => {
  const {newProject} = await import('../src/map-editor/project.js');
  const {studioRequest} = await import('../src/map-editor/rehearsal.js');
  const project = {...newProject(),objects:[
    {id:'wall',kind:'wall',start:[3,15],end:[15,15],material:'brick',thickness:0.25},
    {id:'win',kind:'window',wallId:'wall',offset:9.75,width:1.5,open:false},
    {id:'gate',kind:'door',wallId:'wall',offset:3.75,width:1.5,open:false},
  ]};
  const before = structuredClone(project);
  const steps = [];
  const act = async (action, point, id) => {
    steps.push({action,point,id,floorId:'L4-1',token:'probe-0'});
    return studioRequest({project,request:{action:'trial',steps}});
  };
  const start = await act('place',[6.75,15.75]);
  assert.deepEqual(start.controls.map(c=>[c.id,c.open]),[['gate',false]]);
  assert.equal((await act('toggle',null,'gate')).controls[0].open,true);
  const closed=await act('place',[12.75,15.75]);
  assert.deepEqual(closed.controls.map(c=>[c.id,c.to]),[['win',undefined]]);
  await assert.rejects(act('vault',null,'win'), /窗板/);
  steps.pop();
  const open=await act('toggle',null,'win');
  assert.ok(open.controls[0].to.y<15);
  const vault = await act('vault',null,'win');
  assert.ok(vault.tokens[0].y < 15);
  assert.equal(vault.tokens[0].y,open.controls[0].to.y);
  assert.deepEqual((await act('place',[19.5,12])).controls,[]);
  const pit = await act('pit',[22,12]);
  assert.equal(Math.abs(pit.tokens[0].elevationMeters),0);
  assert.equal(pit.controls[0].kind,'rim');
  assert.ok(pit.controls[0].x<pit.controls[0].to.x);
  const jumped=await act('rim');
  assert.equal(jumped.tokens[0].elevationMeters,pit.controls[0].to.elevationMeters);
  assert.ok(jumped.tokens[0].elevationMeters<0);
  assert.ok(jumped.controls[0].climb);
  assert.equal(Math.abs((await act('rim')).tokens[0].elevationMeters),0);
  assert.deepEqual(project,before);
});

test('A17 rehearsal shows a jump only at a visible rim with a legal route to the landing', async () => {
  const {newProject} = await import('../src/map-editor/project.js');
  const {studioRequest} = await import('../src/map-editor/rehearsal.js');
  const {pointInPolygon} = await import('../src/engine/geometry.js');
  const wall = {id:'wall',kind:'wall',start:[3,15],end:[15,15],material:'brick',thickness:0.25};
  const frame = {id:'frame',kind:'door',wallId:'wall',offset:3.75,width:1.5,open:false};
  const project = {...newProject(),objects:[wall,frame]};
  const step = (action,point,id) => ({action,point,id,floorId:'L4-1',token:'probe-0'});
  const steps = [step('place',[6.75,15.75]),step('pit',[6.75,12.5])];
  const run = (...extra) => studioRequest({project,request:{action:'trial',steps:[...steps,...extra]}});
  const rim = {x:6.75,y:14};
  const closed = await run();
  assert.equal(pointInPolygon(rim,closed.los),false);
  assert.deepEqual(closed.controls.map(c=>c.kind),['door']);
  await assert.rejects(run(step('rim')),/坑沿/);
  const open = step('toggle',null,'frame');
  assert.ok((await run(open)).controls.some(c=>c.kind==='rim'));
  assert.ok((await run(open,step('rim'))).tokens[0].elevationMeters<0);
  frame.kind='window';
  const visible = await run(open);
  assert.equal(pointInPolygon(rim,visible.los),true);
  assert.deepEqual(visible.controls.map(c=>c.kind),['window']);
  await assert.rejects(run(open,step('rim')),/坑沿/);
});

test('A17 the editor keeps adjacent windows clear of expanded actions and Escape clears the landing', async () => {
  const {drawTrial} = await import('../src/map-editor/trial-art.js');
  const svg = (tag,attrs={}) => ({...element(),tag,attrs,removeAttribute(k){delete this.attrs[k];}});
  const guides = element(), called = [];
  const trial = {action:'walk',role:true,los:[],token:'p',floorId:'L4-1',tokens:[],holes:[],pits:[],
    interact:(...args)=>called.push(args),controls:[
      {id:'a',kind:'window',x:6.75,y:15,open:true,to:{x:6.75,y:13.985}},
      {id:'b',kind:'window',x:8.75,y:15,open:false},
    ]};
  drawTrial({trial,svg,scale:32,trace:element,dot:element,canvas:element(),board:element(),defs:element(),guides});
  const [first,second] = guides.children.filter(n=>n.tag==='foreignObject');
  const preview = guides.children.find(n=>n.tag==='g');
  const [menu,vault,close] = first.children;
  first.onfocusin();
  menu.onclick({detail:1});
  assert.equal(vault.hidden,false);
  assert.equal(close.hidden,false);
  assert.ok(Math.abs(first.attrs.y-second.attrs.y)>=32);
  assert.equal(preview.attrs.display,undefined);
  first.onkeydown({...event(),key:'Escape'});
  assert.equal(preview.attrs.display,'none');
  assert.ok(vault.hidden && close.hidden && menu.focused);
  assert.deepEqual(called,[]);
  menu.onclick({detail:1});
  close.onclick({detail:1});
  assert.deepEqual(called,[['toggle','a']]);
});

test('A17 undoing the only test pawn restores placement, and late replies cannot reopen an exited trial', async () => {
  const {newProject} = await import('../src/map-editor/project.js');
  const {editorStudio} = await import('../src/map-editor/studio.js');
  const {studioRequest} = await import('../src/map-editor/rehearsal.js');
  const project = newProject();
  const control = (key,run) => ({key,run});
  let request, camera = {center:[9,12],zoom:2};
  const studio = editorStudio({
    project:()=>project,dialog:()=>({open:true}),busy:()=>false,status(){},refresh(){},
    camera:next=>next ? camera=next : camera,
    action:control,check:(key,_,run)=>control(key,run),field:(_,input)=>input,
    selectBox:(key,options,value,run)=>control(key,run),pair:(...pair)=>pair,note:()=>({}),
  }, async (_,options) => {
    const reply = request = studioRequest(JSON.parse(options.body));
    return {ok:true,json:()=>reply};
  });
  const run = async fn => {
    request=null;
    fn();
    assert.ok(request);
    await request;
    await new Promise(resolve=>setImmediate(resolve));
  };
  const select = (key,value) => studio.trialPanel().flat().find(c=>c.key===key).run(value);
  const place = () => studio.attempt([10,10],{dataset:{}},true);
  await run(()=>studio.run());
  select('试跑操作','place');
  await run(place);
  await run(()=>select('角色视角',true));
  assert.ok(studio.state().trial.role);
  await run(()=>select('撤回一步'));
  assert.equal(studio.state().trial.role,false);
  assert.equal(studio.state().trial.token,undefined);
  await run(place);
  assert.equal(studio.state().trial.token,'probe-0');
  camera={center:[20,21],zoom:4};
  const late = run(()=>select('重新试跑'));
  studio.stop();
  await late;
  assert.equal(studio.trial,null);
  assert.deepEqual(camera,{floor:'L4-1',center:[9,12],zoom:2});
});

test('A17 hover and keyboard preview stop on departure, Escape or closing shutter; broken frames keep only valid vaults', t => {
  const win = opening('window');
  const {map,scene,find,render,calls,piece} = setup(t,[win]);
  const open = find('data-window-traverse-id');
  open.onpointerenter();
  assert.ok(map.preview);
  open.onpointerleave({});
  assert.equal(map.preview,null);
  open.onfocusin();
  open.onkeydown({...event(),key:'Escape'});
  assert.equal(map.preview,null);
  open.onpointerenter();
  scene.featureStates.frame = {shuttered:true};
  render();
  assert.equal(map.preview,null);
  assert.equal(find('data-window-traverse-id'),undefined);
  activate(open,'windowTraverseId');
  assert.equal(calls.length,0);
  scene.sceneEvents = [{id:'blast',type:'damage',objectIds:['frame']}];
  render();
  const broken = find('data-window-traverse-id');
  assert.match(broken.innerHTML,/data-opening-state="broken"/);
  assert.equal(find('data-window-shutter-id'),undefined);
  activate(broken,'windowTraverseId');
  assert.equal(calls[0].type,'window.traverse');
  win.interaction = {widthEdgeFirst:true};
  piece.diameterMeters = 3;
  render();
  assert.equal(map.markers.length,0);
});

test('A17 a sealed gate cannot reveal a hidden door name through an associated old map exit', t => {
  const gate = opening('door',{hidden:true,locked:true,name:'密门'});
  const {mapPackage,map,render} = setup(t,[gate]);
  mapPackage.portals = [{id:'return',kind:'scene',doorId:gate.id,name:'旧入口',x:10,y:10,floorId:'ground'}];
  render();
  assert.equal(map.markers.length,0);
});

test('P1 one marker pass replays 100 edits once across 100 doors, 100 windows and a pit', t => {
  const {scene,api,mapPackage,state,piece,map,find,render} = setup(t, [], 'gm');
  // The runtime supplies previously computed slab hits to the portal list.
  // Count actual precision applications inside the opening + pit pass only.
  api.portals.list = floorId => listScenePortals({scene,mapPackage,floorId,dynamicPortals:[]});
  let applications=0;
  scene.sceneEvents = Array.from({length:100}, (_,i) => ({
    id:'edit-'+i, type:'damage',
    precision:{get version(){ applications++; return 1; },items:[],ground:[],trimGround:[]},
  }));
  state.source = piece.id;
  piece.elevationMeters = -1; // A pit has just been filled under the observer.
  for (let i=0;i<100;i++) {
    const x=i ? 25+i/5 : 10.9;
    mapPackage.features.push(
      opening('door',{id:'gate-'+i,geometry:{points:box(x,9,.2,2)}}),
      opening('window',{id:'win-'+i,geometry:{points:box(i ? x : 8.9,9,.2,2)}}),
    );
  }
  render('vision:source-change');
  assert.equal(applications,100);
  assert.ok(find('data-door-id="gate-0"'));
  assert.ok(find('data-window-traverse-id="win-0"'));
  assert.ok(find('data-pit-action="climb"'));
  assert.equal(map.markers.length,3);
  // Keep the same event array identity. No per-scene cache can hide a new edit.
  scene.sceneEvents.push({id:'destroy',type:'damage',objectIds:['gate-0','win-0']});
  render();
  assert.equal(applications,200);
  assert.equal(find('data-door-id'),undefined);
  assert.ok(find('data-opening-state="broken"'));
  scene.sceneEvents.push({id:'restore',type:'undo',targetEventId:'destroy'});
  render();
  assert.equal(applications,300);
  assert.ok(find('data-door-id="gate-0"'));
  assert.equal(find('data-opening-state="broken"'),undefined);
});

test('P1 nearest edge, map scale, radius, entrance and eye range govern large door and window controls', t => {
  const door = opening('door',{id:'wide',center:[27,10],geometry:{points:box(26,9,2,2)},
    capabilities:{openable:true,navigation:{blockingPolygon:box(11.5,10,31,.2)}}});
  const win = opening('window',{id:'long',geometry:{points:box(8.4,10,.2,30)}});
  const fallback = opening('door',{id:'legacy',geometry:null,entrance:[10,8.5],center:[40,40]});
  const {api,state,mapPackage,piece,find,render,map,scene} = setup(t,[door,win,fallback]);
  mapPackage.metersPerUnit = 2;
  piece.diameterMeters = 2;
  state.source = piece.id;
  let range = 2;
  api.vision.getVisibleRegion = () => ({tokenId:piece.id,preciseRangeMeters:range});
  render();
  assert.equal(find('data-door-id="wide"').at.lng,11.5);
  assert.equal(find('data-door-id="legacy"').at.lng,10);
  assert.ok(find('data-window-id="long"'));
  assert.equal(map.markers.length,3);
  range = 1.85;
  render('vision:source-change');
  assert.equal(map.markers.length,1);
  assert.ok(find('data-window-id="long"'));
  range = 10;
  scene.settings.defaultDoorInteractionRangeMeters = 1.99;
  render();
  assert.equal(map.markers.length,1);
  piece.diameterMeters = 1.99;
  render();
  assert.equal(map.markers.length,0);
});

test('P1 far openings need no state reads and hidden or occluded locks have no marker', t => {
  const {scene,api,mapPackage,render,map,state,piece,find} = setup(t);
  api.portals.list = () => [];
  const door = opening('door',{id:'gate',geometry:{points:box(41,9,.2,2)}});
  const win = opening('window',{id:'win',geometry:{points:box(41,13,.2,2)}});
  mapPackage.features.push(door,win);
  let reads=0;
  scene.featureStates = new Proxy({gate:{locked:true},win:{shuttered:true}}, {
    get(target, key) { reads++; return target[key]; },
  });
  render();
  assert.equal(reads,0);
  assert.equal(map.markers.length,0);
  door.geometry.points = box(11,9,.2,2);
  win.geometry.points = box(11,11,.2,2);
  door.visibility = {mode:'gm'};
  win.hidden = true;
  render();
  assert.equal(map.markers.length,0);
  delete door.visibility;
  delete win.hidden;
  scene.occlusionShapes = [{id:'wall',kind:'wall',points:box(10.6,7,.2,8),floorId:'ground'}];
  render();
  assert.equal(map.markers.length,0);
  scene.occlusionShapes.pop();
  render();
  assert.ok(find('data-opening-state="locked"'));
  assert.ok(find('data-window-shutter-id'));
  state.source=piece.id;
  state.controllable=false;
  render('multiplayer:capabilities');
  assert.equal(map.markers.length,0);
});

test('P1 authority ignores caller-supplied render, sight, distance and standing results', t => {
  const gate=opening(), win=opening('window',{id:'win'});
  const {scene,piece:token,mapPackage} = setup(t,[gate,win]);
  const bogus = {derived:deriveSceneState([]),destroyed:new Set(),occluders:()=>[],canStand:()=>true};
  const input={scene,token,mapPackage,source:{role:'player'},view:bogus,...bogus};
  const door = () => validateDoorInteraction({...input,feature:gate,action:'open'},bogus);
  const vault = () => resolveWindowTraversal({...input,feature:win},bogus);
  scene.sceneEvents.push({id:'blast',type:'damage',objectIds:['frame']});
  assert.equal(door().code,'door_destroyed');
  scene.sceneEvents.pop();
  scene.occlusionShapes = [{id:'wall',kind:'wall',points:box(10.6,7,.2,8),floorId:'ground'}];
  assert.equal(door().code,'door_line_of_sight_blocked');
  assert.equal(vault().code,'window_line_of_sight_blocked');
  scene.occlusionShapes[0].points = box(11.5,7,1,8);
  assert.equal(vault().code,'window_landing_blocked');
  token.x = 1;
  assert.equal(door().code,'door_out_of_range');
  assert.equal(vault().code,'window_out_of_range');
});

test('P1 only the immediate matching selection reuses the just-rendered eye', async t => {
  const {api,scene,find,render,state,piece,map}=setup(t,[opening()]);
  let revision=1, range=9, applications=0;
  api.getStateRevision=()=>revision;
  api.vision.getVisibleRegion=()=>({tokenId:piece.id,preciseRangeMeters:range});
  api.portals.list=()=>[];
  scene.sceneEvents=[{type:'damage',id:'e',precision:{get version(){applications++;return 1;}}}];
  state.source=piece.id;
  const eye = () => render('vision:source-change');
  const select = (primaryId=piece.id) => render('selection',{primaryId,reason:'single'});
  eye();
  const node=find('data-door-id');
  select();
  assert.equal(applications,1);
  assert.equal(find('data-door-id'),node);
  select();
  assert.equal(applications,2);
  eye();
  await Promise.resolve();
  select();
  assert.equal(applications,4);
  eye();
  select('other');
  assert.equal(applications,6);
  eye();
  revision++;
  scene.featureStates.frame={locked:true};
  select();
  assert.equal(applications,8);
  assert.ok(find('data-opening-state="locked"'));
  eye();
  range=0;
  select();
  assert.equal(map.markers.length,0);
  range=9;
  eye();
  state.controllable=false;
  select();
  assert.equal(map.markers.length,0);
  state.controllable=true;
  eye();
  scene.featureStates.frame={open:true};
  render('state:patch');
  assert.ok(find('data-opening-state="open"'));
  eye();
  state.floor='upper';
  select();
  assert.equal(map.markers.length,0);
});

test('floor passage controls offer an explicit direction only to an adjacent controlled token', t=>{
  const {piece,find,render,calls,mapPackage}=setup(t);
  const s={kind:'floor',id:'steps',stair:true,widthMeters:1.5,bidirectional:true,
    floorId:'ground',targetFloorId:'upper',x:11,y:10,targetX:15,targetY:10};
  mapPackage.portals=[s];
  piece.x=6;
  render();
  assert.equal(find('data-passage='),undefined);
  piece.x=10;
  render();
  const choice=find('data-passage="stairs-up"');
  assert.match(choice.innerHTML,/上楼/);
  assert.equal(calls.length,0);
  activate(choice);
  assert.equal(calls.length,1);
  assert.equal(calls[0].type,'token.move');
  assert.equal(calls[0].payload.passageId,s.id);
  assert.equal(calls[0].payload.verticalAction,'stairs-up');
  assert.equal(calls[0].payload.elevationMeters,3);
});
