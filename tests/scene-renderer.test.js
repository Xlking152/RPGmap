import assert from 'node:assert/strict';
import test from 'node:test';
import { mapArt } from '../src/render/map-art.js';
import { syncOpeningArt } from '../src/interaction/opening-art.js';
import { createSceneRenderer } from '../src/render/scene-renderer.js';
import { commitProgressiveDamageEvent, deriveSceneState } from '../src/engine/state.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { walkingRoute } from '../src/movement/support-route.js';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { computeRoofPeekPolygons, isPointInPolygon } from '../src/engine/floors.js';
import { createLightSpillLayer } from '../src/vision/light-spill-layer.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { readFile } from 'node:fs/promises';
import { resolveRuinsResource, ruinsImageLayout, ruinsPath, ruinsPolygons } from '../src/render/ruins-geometry.js';

function fakeDocument() {
  function matches(node, selector) {
    if (selector.startsWith('#')) return node.getAttribute('id') === selector.slice(1);
    if (selector.startsWith('.')) return node.classList.contains(selector.slice(1));
    const attribute = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
    if (attribute) return attribute[2] === undefined ? node.attributes.has(attribute[1]) : node.getAttribute(attribute[1]) === attribute[2];
    return node.tagName === selector;
  }
  const document = { root: null, createElementNS(_namespace, tag) {
    const node = {
      namespaceURI: 'http://www.w3.org/2000/svg', localName: tag, dataset: {},
      tagName: tag, ownerDocument: document, attributes: new Map(), children: [], parentNode: null, listeners: new Map(),
      hasAttribute(name) { return this.attributes.has(name); },
      get childNodes() { return this.children; },
      get firstElementChild() { return this.children[0]; },
      replaceWith(...children) { for(const child of children) this.parentNode.insertBefore(child,this); this.remove(); },
      cloneNode(deep) {
        const copy = document.createElementNS(_namespace,tag);
        copy.attributes = new Map(this.attributes);
        if (deep) copy.append(...this.children.map(c=>c.cloneNode(true)));
        return copy;
      },
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      getAttribute(name) { return this.attributes.get(name) ?? null; },
      removeAttribute(name) { this.attributes.delete(name); },
      append(...children) { for (const child of children) this.insertBefore(child, null); },
      insertBefore(child, reference) {
        child.remove();
        const index = reference ? this.children.indexOf(reference) : this.children.length;
        if (index < 0) throw new Error('Invalid reference node');
        this.children.splice(index, 0, child); child.parentNode = this;
      },
      replaceChildren(...children) { for (const child of [...this.children]) child.remove(); this.append(...children); },
      remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } },
      get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; },
      querySelectorAll(selector) {
        const result = [];
        const visit = (child) => { if (matches(child, selector)) result.push(child); for (const nested of child.children) visit(nested); };
        for (const child of this.children) visit(child);
        return result;
      },
      querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
      addEventListener(name, callback) { this.listeners.set(name, callback); },
      dispatchEvent(event) { this.listeners.get(event.type)?.(event); },
    };
    node.classList = {
      contains(name) { return (node.getAttribute('class') || '').split(/\s+/).includes(name); },
      add(...names) { node.setAttribute('class', [...new Set([...(node.getAttribute('class') || '').split(/\s+/).filter(Boolean), ...names])].join(' ')); },
      remove(...names) { node.setAttribute('class', (node.getAttribute('class') || '').split(/\s+/).filter((name) => name && !names.includes(name)).join(' ')); },
    };
    return node;
  }, getElementById(id) { return this.root?.querySelector('#' + id) || null; } };
  return document;
}

function ring(x = 0, y = 0, width = 100, height = 100) {
  return [[x, y], [x + width, y], [x + width, y + height], [x, y + height], [x, y]];
}
function feature(id = 'building', category = 'building', geometry = { type: 'polygon', points: ring() }) {
  return { id, category, ruinStyle: 'test-style', geometry,
    capabilities: { vision: { occluder: true }, navigation: { blocks: true } } };
}
function damage(id, options = {}) { return { id, type: 'damage', objectIds: [], clipHits: [], ...options }; }

function fixture(t, features = [feature()], artAssets = {}, independentSurfaceArt = false) {
  const document = fakeDocument();
  const previousCSS = globalThis.CSS;
  globalThis.CSS = { escape: (value) => String(value) };
  t.after(() => { if (previousCSS === undefined) delete globalThis.CSS; else globalThis.CSS = previousCSS; });
  const svg = document.createElementNS('', 'svg'); document.root = svg;
  const node = (tag, attributes = {}) => {
    const result = document.createElementNS('', tag);
    for (const [key, value] of Object.entries(attributes)) result.setAttribute(key, value);
    return result;
  };
  const ground = node('g', { id: 'layer-terrain' });
  const staticRuins = node('g', { id: 'layer-ruins', 'data-layer': 'ruins' });
  const structures = node('g', { id: 'layer-destructible' });
  const damageLayer = node('g', { id: 'layer-damage' });
  const floods = node('g', { id: 'layer-flood' });
  const labels = node('g', { id: 'layer-labels' });
  for (const value of features) {
    structures.append(node('g', { id: 'feature-' + value.id, 'data-feature-id': value.id }));
    labels.append(node('text', { 'data-label-for': value.id }));
  }
  svg.append(ground, staticRuins, structures, damageLayer, floods, labels);
  let events = [], preview = null;
  const mapPackage = { width: 1000, height: 1000, metersPerUnit: 1, features, artAssets, liquidBodies: [] };
  if (independentSurfaceArt) {
    mapPackage.independentSurfaceArt = true;
    ground.append(node('g', { id: 'editor-substrate' }), node('g', { id: 'editor-surfaces' }));
  }
  const renderer = createSceneRenderer({ baseSvg: svg, mapPackage, getSceneEvents: () => events, getDamagePreview: () => preview });
  return { svg, renderer, structures, staticRuins, mapPackage,
    setEvents(value) { events = value; }, setPreview(value) { preview = value; },
    original(id) { return svg.querySelector('#feature-' + id); },
    ruin(id) { return svg.querySelector('[data-ruin-for="' + id + '"]'); },
  };
}

test('independent lamps follow their own light only at its original floor and position', t => {
  const {svg,mapPackage}=fixture(t,[]);
  const lights=[201,202].map((n,i)=>({id:'room-'+n,x:9.38+i*8,y:7.62,floorId:'L4-2',state:'lit'}));
  lights.push({id:'standard',state:'lit'});
  const groups=lights.map(l=>{
    const g=svg.ownerDocument.createElementNS('','g');
    g.setAttribute('data-lamp-for',l.id);
    if(l.floorId)g.setAttribute('data-lamp-at',[l.floorId,l.x,l.y].join());
    for(const unused of [0,1])g.append(svg.ownerDocument.createElementNS('','g'));
    g.children[1].setAttribute('display','none');
    svg.append(g);
    return g;
  });
  let current=structuredClone(lights), events=[];
  const render=createSceneRenderer({baseSvg:svg,mapPackage:{...mapPackage,lights},
    getLights:()=>current,getSceneEvents:()=>events});
  const check=(...expected)=>{
    render.render();
    assert.deepEqual(groups.map(g=>g.children.map(c=>c.getAttribute('display'))),
      expected.map(on=>on?[null,'none']:['none',null]));
  };
  check(true,true,true);
  current[0].state='extinguished';
  check(false,true,true);
  current[0].state='lit';
  current[0].floorId='L4-1';
  check(false,true,true);
  current[0].floorId='L4-2';
  current[0].x=17.38;
  check(false,true,true);
  current[0].x=9.38;
  current[1].y++;
  check(true,false,true);
  current=structuredClone(lights);
  events=[damage('hit-lamps',{destroyedLightIds:['room-201','standard']})];
  check(false,true,false);
  events=[];
  check(true,true,true);
  current.shift();
  check(false,true,true);
  current=[];
  check(false,false,false);
  current=lights;
  check(true,true,true);
});

test('the market data-floor-id roof has a daylight aperture even without any lit lamps', async t => {
  const mapPackage = JSON.parse(await readFile(new URL('../maps/lanzhou-region/district-hub/map.json', import.meta.url)));
  const { svg } = fixture(t, []);
  const doc = svg.ownerDocument;
  const create = doc.createElementNS;
  doc.createElementNS = (...args) => Object.assign(create(...args), { style: {} });
  const roof = doc.createElementNS('', 'g');
  roof.setAttribute('data-floor-id', 'L4-roof');
  const east = doc.createElementNS('', 'g');
  east.setAttribute('data-roof-zone', 'roof-east-house');
  roof.append(east);
  svg.append(roof);
  const view = { activeFloorId: 'L4-1', hiddenZoneIds: new Set() };
  const renderer = createSceneRenderer({ baseSvg: svg, mapPackage, getFloorViewState: () => view });
  const layer = createLightSpillLayer({ mapPackage, map: { createPane: () => doc.createElementNS('', 'div') }, floors: {
    getRoofMode: () => 'auto',
    updatePeekPolygons(polygons) {
      view.peekPolygons = computeRoofPeekPolygons({ mapPackage, visibilityPolygons: polygons });
      renderer.render();
    },
  } }, doc);
  for (const shuttered of [false, true, false]) {
    const scene = { id:'s', sceneEvents:[], tokens:[], lighting:{ambientMode:'bright'},
      featureStates:{ 'market-east-win-south':{ shuttered } } };
    const { occluders, geometryVersion } = sceneVisionContext(mapPackage, scene, null, { floorId: 'L4-1' });
    layer.update({ scene, observer:{ x:23.7, y:15.7 }, maxVisionMeters:10, lights:[], occluders,
      metersPerUnit: mapPackage.metersPerUnit, activeFloorId:'L4-1', geometryVersion });
    const exposed = (x, y) => view.peekPolygons.some(cut => isPointInPolygon(x, y, cut.rings[0]));
    assert.equal(exposed(23.7, 12.5), !shuttered);
    assert.equal(exposed(31, 12.5), false);
    if (!shuttered) {
      assert.equal(roof.getAttribute('mask'), 'url(#scene-roof-mask-L4-roof)');
      assert.ok(svg.querySelector('#scene-roof-mask-L4-roof').querySelector('path').getAttribute('d').startsWith('M '));
    }
  }
  const aperture = svg.querySelector('#scene-roof-mask-L4-roof').querySelector('path');
  const firstPath = aperture.getAttribute('d');
  view.peekPolygons[0].rings[0][0][0] += 0.1;
  renderer.render();
  assert.equal(svg.querySelector('#scene-roof-mask-L4-roof').querySelector('path'), aperture);
  assert.notEqual(aperture.getAttribute('d'), firstPath);
  layer.clear();
  assert.equal(roof.getAttribute('mask'), null);
  view.hiddenZoneIds.add('roof-east-house');
  renderer.render();
  assert.equal(east.style.display, 'none');
  assert.ok(svg.querySelector('#scene-roof-mask-L4-roof').querySelector('path').getAttribute('d').startsWith('M '));
  view.hiddenZoneIds.clear();
  renderer.render();
  assert.equal(east.style.display, '');
  layer.dispose();
});

test('observer movement updates the clip and personal light without replacing static lamps', t => {
  const f = fixture(t);
  const doc = f.svg.ownerDocument;
  const create = doc.createElementNS;
  doc.createElementNS = (...args) => Object.assign(create(...args), { style: {} });
  const pane = doc.createElementNS('', 'div');
  const layer = createLightSpillLayer({ mapPackage: f.mapPackage, map: { createPane: () => pane } }, doc);
  const input = {
    scene: { id: 'room', lighting: { ambientMode: 'dark' } },
    observer: { x: 10, y: 9 }, maxVisionMeters: 8, metersPerUnit: 1,
    lights: [{ id: 'lamp', x: 8, y: 9, brightRadiusMeters: 3, dimRadiusMeters: 5 }],
    occluders: [], geometryVersion: 1, lightVersion: 1,
  };
  layer.update(input);
  const lamp = pane.querySelector('[data-scene-light-spill]');
  assert.ok(lamp);
  const clip = pane.querySelector('clipPath').querySelector('path');
  const d = clip.getAttribute('d');
  layer.update({ ...input, observer: { x: 12, y: 9 } });
  assert.equal(pane.querySelector('[data-scene-light-spill]'), lamp);
  assert.notEqual(clip.getAttribute('d'), d);
  assert.equal(pane.querySelector('circle').getAttribute('cx'), '12');
  layer.update({ ...input, lightVersion: 2, lights: [] });
  assert.equal(pane.querySelector('[data-scene-light-spill]'), null);
  layer.dispose();
});

test('display paths preserve exact damage coordinates, holes and disconnected pieces', () => {
  const damaged = ring(1.123456789, 2.987654321, 5, 9);
  assert.equal(ruinsPath(ruinsPolygons(damaged)[0]), `M ${damaged.map((point) => point.join(' ')).join(' L ')} Z`);
  const value = feature('courtyard', 'building', { type: 'multipolygon', coordinates: [[ring(), ring(20, 20, 30, 30)], [ring(200, 0, 40, 40)]] });
  const polygons = ruinsPolygons(value);
  assert.equal(polygons.length, 2);
  assert.equal(polygons[0].length, 2);
  assert.equal(ruinsPath(polygons[0]).split(' Z').length - 1, 2);
});

test('physical rubble and pits cover liquid and static decoration only within the cut, including preview and undo', t => {
  const f = fixture(t);
  const polygon = ring(12, 5, 8, 10);
  f.mapPackage.liquidBodies = [{ id: 'lake', polygon: ring(), isWater: true }];
  const layerIds = ['layer-l2', 'layer-l3', 'layer-l4', 'layer-l5'];
  for (const id of [...layerIds, 'standard-l3-ruin', 'standard-l0-crater']) {
    const node = f.svg.ownerDocument.createElementNS('', id.startsWith('layer-') ? 'g' : 'pattern');
    node.setAttribute('id', id);
    f.svg.append(node);
  }
  const cut = (id, tier) => damage(id, { areaSnapshot: { destructionVersion: 2, deepenMeters: 2.5 },
    destructionTier: tier, craterPolygon: polygon, clipHits: [{ featureId: 'building', polygon }] });
  const rubble = cut('crush', 'L1');
  f.setPreview({ event: rubble });
  f.renderer.render();
  const mask = f.svg.querySelector('#scene-surface-cuts');
  assert.equal(f.structures.getAttribute('mask'), 'url(#scene-surface-cuts)');
  assert.equal(f.original('building').getAttribute('mask'), null, 'already clipped by parent artwork');
  assert.equal(mask.querySelector('path').getAttribute('d'), ruinsPath([polygon]));
  for (const id of [...layerIds, 'layer-flood', 'layer-labels']) {
    assert.equal(f.svg.querySelector('#' + id).getAttribute('mask'), 'url(#scene-surface-cuts)');
  }
  assert.equal(f.svg.querySelector('#layer-damage').getAttribute('mask'), null);
  assert.equal(f.svg.querySelector('[data-terrain-tag="rubble"]').querySelectorAll('path')[1].getAttribute('fill'),
    'url(#standard-l3-ruin)');
  assert.equal(f.svg.querySelector('.scene-ruin-texture'), null);
  f.setPreview(null);
  f.setEvents([rubble]);
  f.renderer.render();
  assert.equal(f.svg.querySelector('#scene-surface-cuts'), mask);
  const pit = cut('pit', 'L0');
  f.setEvents([rubble, pit]);
  f.renderer.render();
  assert.equal(f.svg.querySelector('.scene-crater-depth').getAttribute('data-depth-m'), '0');
  const pitMask = f.svg.querySelector('#scene-craters-mask').querySelectorAll('path').at(-1);
  assert.equal(pitMask.getAttribute('d'), ruinsPath([polygon]));
  assert.equal(pitMask.getAttribute('fill'), '#fff');
  f.setEvents([rubble, pit, cut('deepen', 'L0')]);
  f.renderer.render();
  assert.equal(f.svg.querySelector('.scene-crater-depth').getAttribute('data-depth-m'), '-2.5');
  f.setEvents([]);
  f.renderer.render();
  assert.equal(f.svg.querySelector('#scene-surface-cuts'), null);
  assert.equal(f.svg.querySelector('#layer-l5').getAttribute('mask'), null);
  assert.equal(f.svg.querySelector('#layer-flood').getAttribute('mask'), null);
  assert.equal(f.original('building').getAttribute('mask'), null);
});

test('P2 repairing an annotated wall removes its local cut while the printed substrate stays covered', t => {
  const f = fixture(t, [feature('wall', 'wall')], {}, true);
  const substrate = f.svg.querySelector('#editor-substrate');
  const surfaces = f.svg.querySelector('#editor-surfaces');
  const wall = f.original('wall');
  const polygon = ring(12, 5, 8, 10);
  const hit = damage('crush', { areaSnapshot: { destructionVersion: 2 },
    destructionTier: 'L1', craterPolygon: polygon, clipHits: [{ featureId: 'wall', polygon }] });
  f.setEvents([hit]);
  f.renderer.render();
  assert.equal(substrate.nextSibling, f.svg.querySelector('#layer-scene-ruins'));
  assert.equal(substrate.nextSibling.nextSibling, surfaces);
  assert.equal(f.structures.getAttribute('mask'), null);
  assert.ok(wall.getAttribute('mask'));
  f.setEvents([hit, { id: 'repair', type: 'restore', featureIds: ['wall'] }]);
  f.renderer.render();
  assert.equal(wall.getAttribute('mask'), null);
  assert.equal(substrate.getAttribute('mask'), 'url(#scene-surface-cuts)');
  f.setEvents([]);
  f.renderer.render();
  assert.equal(substrate.getAttribute('mask'), null);
});

test('both legacy inn stair views follow the walkable flight during preview, removal, repair and undo', async t => {
  const { floors, portals } = JSON.parse(await readFile(
    new URL('../maps/frontier-tavern-inn/1.1.0/map-source.json', import.meta.url), 'utf8'));
  const { svg, mapPackage } = fixture(t, []);
  Object.assign(mapPackage, { floors, portals, width: 36, height: 27 });
  const flight = 'stair:portal-tavern-stairs-up';
  const faces = floors.slice(0, 2).map(floor => {
    const layer = svg.ownerDocument.createElementNS('', 'g');
    layer.setAttribute('id', 'layer-floor-' + floor.id);
    layer.style = {};
    const face = svg.ownerDocument.createElementNS('', 'g');
    face.setAttribute('data-landing-for', flight);
    layer.append(face);
    svg.append(layer);
    return face;
  });
  const scene = { id: 'inn', tokens: [], sceneEvents: [] }, view = { activeFloorId: 'L4-1' };
  let preview;
  const renderer = createSceneRenderer({ baseSvg: svg, mapPackage, getSceneEvents: () => scene.sceneEvents,
    getFloorViewState: () => view, getDamagePreview: () => preview });
  const plan = (mode, options) => previewEnvironment(scene, mapPackage, {
    version: 4, scope: 'one', featureId: flight, floorId: 'L4-1', origin: { x: 10.2, y: 12.2 }, mode, ...options,
  }, 'env-inn-' + mode);
  const check = open => {
    renderer.render();
    assert.deepEqual(faces.map(node => node.getAttribute('display')), open ? [null, null] : ['none', 'none']);
    const state = deriveSceneState(preview ? [...scene.sceneEvents, preview.event] : scene.sceneEvents);
    for (const up of [true, false]) {
      const from = up ? 'L4-1' : 'L4-2', to = up ? 'L4-2' : 'L4-1';
      const route = walkingRoute(mapPackage, state, { x: 10.2, y: up ? 11.4 : 13.5, elevationMeters: up ? 0 : 3 },
        [{ x: 10.2, y: up ? 13.5 : 11.4 }], from, 1);
      assert.equal(route.waypoints.at(-1).floorId, open ? to : from);
    }
  };
  scene.sceneEvents.push(plan('minor').event);
  check(true);
  preview = plan('remove');
  check(false);
  const removed = preview.event;
  preview = null;
  check(true);
  scene.sceneEvents.push(removed);
  view.activeFloorId = 'L4-2';
  check(false);
  scene.sceneEvents.push(plan('repair', { entire: true }).event);
  check(true);
  scene.sceneEvents.pop();
  check(false);
  scene.sceneEvents.pop();
  check(true);
  scene.sceneEvents.push(plan('breach', { distance: 0.25 }).event);
  assert.ok(deriveSceneState(scene.sceneEvents).clipHits.some(h => h.featureId === flight));
  check(false);
  renderer.dispose();
  assert.deepEqual(faces.map(node => node.getAttribute('display')), [null, null]);
});

test('editor landings follow stairFeatureId and leave unrelated or hidden artwork alone', t => {
  const { svg, mapPackage } = fixture(t, [feature('steps')]);
  mapPackage.portals = [{ id: 'flight-steps', kind: 'floor', stair: true, stairFeatureId: 'steps' }];
  const landing = (id, hidden = false) => {
    const node = svg.ownerDocument.createElementNS('', 'g');
    node.setAttribute('data-landing-for', id);
    if (hidden) node.setAttribute('display', 'none');
    svg.append(node);
    return node;
  };
  const nodes = [landing('steps'), landing('stair:flight-steps'), landing('steps', true)];
  let events = [damage('cut', { clipHits: [{ featureId: 'steps', polygon: ring() }] })];
  const renderer = createSceneRenderer({ baseSvg: svg, mapPackage, getSceneEvents: () => events });
  const displays = () => nodes.map(node => node.getAttribute('display'));
  renderer.render();
  assert.deepEqual(displays(), ['none', null, 'none']);
  events = [damage('unrelated', { objectIds: ['stair:flight-steps'] })];
  renderer.render();
  assert.deepEqual(displays(), [null, null, 'none']);
  renderer.dispose();
  assert.deepEqual(displays(), [null, null, 'none']);
});

test('stacked holes reveal lower floor art and props only where the openings overlap', t => {
  const features = [1, 2, 3].map(i => ({ ...feature('table-' + i, 'prop'), layer: 'L5', floorId: 'L4-' + i }));
  const f = fixture(t, features);
  const doc = f.svg.ownerDocument;
  const floors = features.map((feature, floorIndex) => {
    const group = doc.createElementNS('', 'g');
    group.style = {};
    group.setAttribute('id', 'layer-floor-' + feature.floorId);
    f.svg.insertBefore(group, f.structures);
    f.original(feature.id).style = {};
    return { id: feature.floorId, floorIndex, baseElevationMeters: floorIndex * 3 };
  });
  const hole = (i, polygon) => damage('hole-' + i, {
    areaSnapshot: { destructionVersion: 2 }, destructionTier: 'L4',
    floorSlabHits: [{ floorId: 'L4-' + i, createsDropTo: 'L4-' + (i - 1), polygon }],
    clipHits: [{ featureId: 'table-' + i, polygon }],
  });
  const events = [hole(3, ring(10, 10, 10, 10)), hole(2, ring(15, 10, 10, 10))];
  let activeFloorId = 'L4-3';
  const renderer = createSceneRenderer({ baseSvg: f.svg, mapPackage: { ...f.mapPackage, floors },
    getSceneEvents: () => events, getFloorViewState: () => ({ activeFloorId }) });
  renderer.render();
  assert.equal(f.svg.querySelector('#scene-surface-cuts'), null);
  assert.equal(f.svg.querySelector('.scene-slab-breach-rim'), null);
  assert.equal(f.svg.querySelector('.scene-ruin-texture'), null);
  assert.equal(f.svg.querySelector('#layer-floor-L4-3').getAttribute('mask'), 'url(#scene-slab-mask-L4-3)');
  assert.equal(f.svg.querySelector('#layer-floor-L4-2').getAttribute('clip-path'), 'url(#scene-breach-clip-L4-2)');
  assert.equal(f.original('table-1').getAttribute('clip-path'), 'url(#scene-breach-clip-L4-1)');
  assert.equal(f.svg.querySelector('#scene-breach-clip-L4-1').querySelector('path').getAttribute('d'),
    ruinsPath([ring(15, 10, 5, 10)]));
  const bottom = f.svg.querySelector('#scene-breach-clip-L4-1');
  const slab = f.svg.querySelector('#scene-slab-mask-L4-2');
  activeFloorId = 'L4-1';
  renderer.render();
  assert.equal(f.svg.querySelector('#scene-breach-clip-L4-1'), null);
  assert.equal(f.svg.querySelector('#layer-floor-L4-2').getAttribute('mask'), null);
  activeFloorId = 'L4-3';
  renderer.render();
  assert.equal(f.svg.querySelector('#scene-breach-clip-L4-1'), bottom, 'cached intersection is restored');
  assert.equal(f.svg.querySelector('#scene-slab-mask-L4-2'), slab, 'cached slab mask is restored');
  events.pop();
  renderer.render();
  assert.equal(f.svg.querySelector('#scene-breach-clip-L4-1'), null);
  assert.equal(f.original('table-1').style.display, 'none');
  assert.equal(f.svg.querySelector('#layer-floor-L4-2').getAttribute('mask'), null);
  renderer.reset();
  assert.equal(f.svg.querySelector('#layer-floor-L4-3').getAttribute('mask'), null);
  assert.equal(f.svg.querySelector('#layer-floor-L4-2').getAttribute('clip-path'), null);
});

test('a partial bridge cut exposes water only at the opening and restores its label on undo', async t => {
  const { runtimeData: map } = await buildStandardMapFromSource('maps/forest-ambush-bridge');
  const bridge = map.features.find(f => f.bridgeOverWater);
  const [x, y] = bridge.center;
  const f = fixture(t, map.features);
  Object.assign(f.mapPackage, map);
  const label = f.svg.querySelector('[data-label-for="' + bridge.id + '"]');
  const cut = destructionMode => commitProgressiveDamageEvent({ sceneEvents: [] }, {
    id: 'bridge-cut', shape: 'circle', origin: { x, y }, radius: 1.5,
    destructionVersion: 2, destructionMode, destructionLayers: 1, destructionEnabled: true,
  }, map.features, null, map).event;
  const event = cut('progressive');
  assert.equal(event.destructionTier, 'water');
  assert.equal(event.craterPolygon, undefined);
  assert.deepEqual(event.objectIds, []);
  assert.deepEqual(event.clipHits.map(h => h.featureId), [bridge.id]);
  f.setEvents([event]);
  f.renderer.render();
  const mask = f.original(bridge.id).getAttribute('mask');
  assert.equal(f.svg.querySelector(mask.slice(4, -1)).querySelector('path').getAttribute('d'),
    ruinsPath(ruinsPolygons(event.clipHits[0].polygon)[0]));
  assert.equal(f.svg.querySelector('#scene-surface-cuts'), null);
  assert.equal(f.svg.querySelector('.scene-ruin'), null);
  assert.ok(label.classList.contains('scene-label-destroyed'));
  f.setEvents([]);
  f.renderer.render();
  assert.equal(f.original(bridge.id).getAttribute('mask'), null);
  assert.ok(!label.classList.contains('scene-label-destroyed'));
  for (const [mode, tier] of [['to_rubble', 'L1'], ['obliterate', 'L0']]) {
    f.setEvents([cut(mode)]);
    f.renderer.render();
    assert.ok(f.svg.querySelector('#scene-surface-cuts'));
    assert.ok(f.svg.querySelector('[data-layer-tier="' + tier + '"]'));
  }
});

test('runtime ruins live above ground and below intact structures without changing the static ruins layer', (t) => {
  const f = fixture(t);
  f.setEvents([damage('hit', { clipHits: [{ featureId: 'building', polygon: ring(0, 0, 50, 100) }] })]);
  f.renderer.render();
  const layer = f.svg.querySelector('#layer-scene-ruins');
  assert.equal(layer.getAttribute('data-layer'), 'scene-ruins');
  assert.ok(f.svg.children.indexOf(f.staticRuins) < f.svg.children.indexOf(layer));
  assert.ok(f.svg.children.indexOf(layer) < f.svg.children.indexOf(f.structures));
  assert.equal(f.staticRuins.children.length, 0);
  assert.equal(f.svg.querySelectorAll('[data-feature-id]').length, 1);
  assert.equal(f.ruin('building').getAttribute('data-feature-id'), null);
  assert.match(f.original('building').getAttribute('mask'), /scene-ruin-0-original/);
  const originalMask = f.svg.querySelector('#scene-ruin-0-original');
  assert.equal(originalMask.querySelector('path').getAttribute('d'), ruinsPath(ruinsPolygons(ring(0, 0, 50, 100))[0]));
  assert.equal(originalMask.querySelector('path').getAttribute('fill'), '#000');
  assert.equal(f.svg.querySelectorAll('filter').length, 0);
});

test('overlapping attacks use one fixed image and a white union mask instead of stacking decals', (t) => {
  const f = fixture(t, [feature()], { ruins: { 'test-style': { normal: 'rubble-normal.webp' } } });
  const first = damage('first', { clipHits: [{ featureId: 'building', polygon: ring(0, 0, 60, 100) }] });
  f.setEvents([first]); f.renderer.render();
  const initialImage = f.ruin('building').querySelector('svg');
  const initialLayout = ['x', 'y', 'width', 'height', 'viewBox'].map((key) => initialImage.getAttribute(key));
  f.setEvents([first, damage('second', { clipHits: [{ featureId: 'building', polygon: ring(30, 0, 65, 100) }] })]);
  f.renderer.render();
  assert.equal(f.ruin('building').querySelectorAll('image').length, 1);
  assert.deepEqual(['x', 'y', 'width', 'height', 'viewBox'].map((key) => f.ruin('building').querySelector('svg').getAttribute(key)), initialLayout);
  const displayMask = f.svg.querySelector('#scene-ruin-0-damage');
  assert.equal(displayMask.querySelectorAll('path').length, 2);
  assert.ok(displayMask.querySelectorAll('path').every((path) => path.getAttribute('fill') === '#fff' && path.getAttribute('opacity') === null));
});

test('whole destruction hides the original without changing capabilities and uses the same object-aligned image', (t) => {
  const source = feature();
  const before = structuredClone(source);
  const f = fixture(t, [source], { ruins: { 'test-style': { normal: 'rubble.webp' } } });
  f.setEvents([damage('partial', { clipHits: [{ featureId: source.id, polygon: ring(0, 0, 10, 10) }] })]);
  f.renderer.render();
  const imageBefore = f.ruin(source.id).querySelector('svg');
  const bounds = ['x', 'y', 'width', 'height'].map((key) => imageBefore.getAttribute(key));
  f.setEvents([damage('whole', { objectIds: [source.id] })]); f.renderer.render();
  assert.equal(f.original(source.id).classList.contains('scene-destroyed'), true);
  assert.equal(f.original(source.id).getAttribute('mask'), null);
  assert.deepEqual(source, before);
  assert.deepEqual(['x', 'y', 'width', 'height'].map((key) => f.ruin(source.id).querySelector('svg').getAttribute(key)), bounds);
  assert.equal(f.svg.querySelector('[data-label-for="building"]').classList.contains('scene-label-destroyed'), true);
});

test('whole destruction appended after overlapping normal and severe clips exposes the complete ordinary texture', (t) => {
  const f = fixture(t, [feature(), feature('neighbor')], { ruins: { 'test-style': { normal: 'normal.webp', severe: 'severe.webp' } } });
  const events = [
    damage('partial', { clipHits: [{ featureId: 'building', polygon: ring(0, 0, 30, 100) },
      { featureId: 'neighbor', polygon: ring(0, 0, 10, 10) }] }),
    damage('overlap', { clipHits: [{ featureId: 'building', polygon: ring(20, 0, 30, 100) }] }),
    damage('severe', { areaSnapshot: { severeDamage: true },
      clipHits: [{ featureId: 'building', polygon: ring(30, 0, 40, 100) }], craterPolygon: ring(200, 200, 10, 10) }),
  ];
  f.setEvents(events); f.renderer.render();
  assert.ok(f.ruin('building').querySelector('.scene-ruin-texture').getAttribute('mask'));
  const neighbor = f.ruin('neighbor'), crater = f.svg.querySelector('.scene-crater');
  f.setEvents([...events, damage('explicit-whole', { objectIds: ['building'] })]); f.renderer.render();
  const textures = f.ruin('building').querySelectorAll('.scene-ruin-texture');
  assert.equal(textures.length, 2);
  assert.equal(textures[0].getAttribute('mask'), null, 'whole ordinary texture is independent of all prior clip masks');
  assert.ok(textures[1].getAttribute('mask'), 'old severe damage remains restricted to its actual area');
  assert.equal(f.original('building').classList.contains('scene-destroyed'), true);
  assert.equal(f.original('building').getAttribute('mask'), null);
  assert.equal(f.svg.querySelector('#scene-ruin-0-damage'), null);
  assert.equal(f.ruin('neighbor'), neighbor);
  assert.equal(f.svg.querySelector('.scene-crater'), crater);
});

test('severe regions select the severe asset while normal and severe overlapping hits remain two fixed images', (t) => {
  const f = fixture(t, [feature()], { ruins: { 'test-style': { normal: 'normal.webp', severe: { url: 'severe.webp' } } } });
  f.setEvents([
    damage('normal', { clipHits: [{ featureId: 'building', polygon: ring(0, 0, 70, 100) }] }),
    damage('severe', { areaSnapshot: { severeDamage: true }, clipHits: [{ featureId: 'building', polygon: ring(40, 0, 50, 100) }] }),
    damage('severe-again', { areaSnapshot: { severeDamage: true }, clipHits: [{ featureId: 'building', polygon: ring(50, 0, 50, 100) }] }),
  ]);
  f.renderer.render();
  assert.deepEqual(f.ruin('building').querySelectorAll('image').map((image) => image.getAttribute('href')), ['normal.webp', 'severe.webp']);
  assert.equal(f.svg.querySelector('#scene-ruin-0-severe').querySelectorAll('path').length, 2);
});

test('restoring an object clears its old severity and preserves other objects and independent crater damage', (t) => {
  const f = fixture(t, [feature(), feature('wall', 'wall')], { ruins: { 'test-style': { normal: 'normal.webp', severe: 'severe.webp' } } });
  const events = [
    damage('whole-severe', { areaSnapshot: { severeDamage: true }, objectIds: ['building'] }),
    damage('wall-damage', { clipHits: [{ featureId: 'wall', polygon: ring(0, 0, 20, 20) }] }),
    damage('independent-crater', { craterPolygon: ring(200, 200, 10, 10) }),
  ];
  f.setEvents(events); f.renderer.render();
  const wallRuin = f.ruin('wall'), crater = f.svg.querySelector('.scene-crater');
  f.setEvents([...events, { id: 'restore-building', type: 'restore', featureIds: ['building'] }]); f.renderer.render();
  assert.equal(f.ruin('building'), null);
  assert.equal(f.original('building').classList.contains('scene-destroyed'), false);
  assert.equal(f.ruin('wall'), wallRuin);
  assert.equal(f.svg.querySelector('.scene-crater'), crater);
  f.setEvents([...events, { id: 'restore-building', type: 'restore', featureIds: ['building'] }, damage('normal-again', { objectIds: ['building'] })]);
  f.renderer.render();
  assert.deepEqual(f.ruin('building').querySelectorAll('image').map((image) => image.getAttribute('href')), ['normal.webp']);
});

test('severe ground crater overlays share one map-aligned union texture and do not darken repeated intersections', (t) => {
  const f = fixture(t, [], { ruins: { terrain: { normal: 'terrain.webp', severe: 'crater.webp' } } });
  f.setEvents([damage('first-crater', { craterPolygon: ring(20, 20, 100, 100) }), damage('second-crater', { craterPolygon: ring(60, 60, 100, 100) })]);
  f.renderer.render();
  assert.equal(f.svg.querySelectorAll('.scene-crater').length, 1);
  assert.equal(f.svg.querySelector('.scene-crater').querySelectorAll('image').length, 1);
  assert.equal(f.svg.querySelector('.scene-crater').querySelector('image').getAttribute('href'), 'crater.webp');
  assert.equal(f.svg.querySelector('#scene-craters-mask').querySelectorAll('path').length, 2);
});

test('courtyard holes and disconnected pieces use even-odd clipping on the original outline', (t) => {
  const source = feature('court', 'building', { type: 'multipolygon', coordinates: [[ring(), ring(20, 20, 60, 60)], [ring(200, 0, 20, 20)]] });
  const f = fixture(t, [source]);
  f.setEvents([damage('whole', { objectIds: ['court'] })]); f.renderer.render();
  const paths = f.svg.querySelector('#scene-ruin-0-outline').querySelectorAll('path');
  assert.equal(paths.length, 2);
  assert.ok(paths.every((path) => path.getAttribute('clip-rule') === 'evenodd'));
  assert.equal(paths[0].getAttribute('d').split(' Z').length - 1, 2);
});

test('crater previews share one cut mask, refresh same-id geometry and leave existing ruins intact on cancel', t => {
  const f = fixture(t, [feature(), feature('wall', 'wall')]);
  f.setEvents([damage('hit', { objectIds: ['building', 'wall'] })]);
  f.renderer.render();
  const a = f.ruin('building'), b = f.ruin('wall');
  const cut = x => damage('same', { craterPolygon: ring(x, 5, 20, 20) });
  f.setPreview({ event: cut(5) });
  f.renderer.render();
  assert.equal(a, f.ruin('building'));
  assert.equal(b, f.ruin('wall'));
  assert.equal(a.getAttribute('mask'), 'url(#scene-ground-cuts)');
  assert.equal(b.getAttribute('mask'), 'url(#scene-ground-cuts)');
  assert.equal(f.svg.querySelectorAll('#scene-ground-cuts').length, 1);
  const readPath = () => f.svg.querySelector('#scene-ground-cuts').querySelector('path').getAttribute('d');
  const first = readPath();
  f.setPreview({ event: cut(24) });
  f.renderer.render();
  assert.notEqual(readPath(), first);
  f.setPreview(null);
  f.renderer.render();
  assert.equal(a.getAttribute('mask'), null);
  assert.equal(b.getAttribute('mask'), null);
  assert.equal(f.svg.querySelector('#scene-ground-cuts'), null);
});

test('unchanged renders and unrelated destruction preserve existing DOM nodes and mask counts', (t) => {
  const f = fixture(t, [feature(), feature('wall', 'wall')]);
  const events = [damage('building-hit', { clipHits: [{ featureId: 'building', polygon: ring(0, 0, 20, 20) }] })];
  f.setEvents(events); f.renderer.render();
  const ruin = f.ruin('building');
  for (let index = 0; index < 20; index++) { f.setEvents([...events]); f.renderer.render(); }
  assert.equal(f.ruin('building'), ruin);
  assert.equal(f.renderer.getDiagnostics().maskBuilds, 1);
  f.setEvents([...events, damage('wall-hit', { objectIds: ['wall'] })]); f.renderer.render();
  assert.equal(f.ruin('building'), ruin);
  assert.equal(f.renderer.getDiagnostics().maskBuilds, 2);
  assert.ok(f.renderer.getDiagnostics().reusedObjects > 0);
});

test('whole destruction and restore reuse detached display nodes without retaining an active decal or tag', t => {
  const source = feature(), f = fixture(t), history = [], original = structuredClone(source);
  let first;
  for (let index = 0; index < 12; index++) {
    history.push(damage(`whole-${index}`, { objectIds: ['building'] }));
    f.setEvents([...history]); f.renderer.render();
    first ||= f.ruin('building');
    assert.equal(f.ruin('building'), first);
    assert.equal(f.original('building').classList.contains('scene-destroyed'), true);
    history.push({ id: `restore-${index}`, type: 'restore', featureIds: ['building'] });
    f.setEvents([...history]); f.renderer.render();
    assert.equal(f.ruin('building'), null);
    assert.equal(f.original('building').classList.contains('scene-destroyed'), false);
    assert.equal(f.original('building').getAttribute('mask'), null);
    assert.equal(f.renderer.getDiagnostics().inactiveRuins, 1);
    assert.ok(f.renderer.getDiagnostics().largestRuinVersions <= 2);
  }
  assert.equal(f.renderer.getDiagnostics().maskBuilds, 1);
  assert.deepEqual(source, original);
  f.renderer.reset();
  assert.equal(f.renderer.getDiagnostics().inactiveRuins, 0);
});

test('cached partial versions restore their exact mask and image while new history IDs alone do not rebuild pixels', t => {
  const f = fixture(t);
  const clipped = (id, x) => damage(id, { clipHits: [{ featureId: 'building', polygon: ring(x, 0, 20, 20) }] });
  f.setEvents([clipped('a', 0)]); f.renderer.render();
  const a = f.ruin('building'), originalMask = f.svg.querySelector('#scene-ruin-0-original');
  f.setEvents([clipped('same-pixels-new-id', 0)]); f.renderer.render();
  assert.equal(f.ruin('building'), a);
  f.setEvents([clipped('b', 50)]); f.renderer.render();
  const b = f.ruin('building'); assert.notEqual(b, a);
  f.setEvents([clipped('a-again', 0)]); f.renderer.render();
  assert.equal(f.ruin('building'), a);
  assert.equal(f.svg.querySelector('#scene-ruin-0-original'), originalMask);
  assert.equal(f.original('building').getAttribute('mask'), 'url(#scene-ruin-0-original)');
  assert.equal(f.renderer.getDiagnostics().maskBuilds, 2);
  assert.equal(f.renderer.getDiagnostics().largestRuinVersions, 2);
});

test('failed cached images are recreated after restore so an asset can become available', t => {
  const f = fixture(t, [feature()], { ruins: { 'test-style': { normal: 'temporarily-missing.webp' } } });
  f.setEvents([damage('whole', { objectIds: ['building'] })]); f.renderer.render();
  const first = f.ruin('building'); first.querySelector('image').dispatchEvent({ type: 'error' });
  f.setEvents([{ id: 'restored', type: 'restore', featureIds: ['building'] }]); f.renderer.render();
  f.setEvents([damage('whole-again', { objectIds: ['building'] })]); f.renderer.render();
  assert.notEqual(f.ruin('building'), first);
  assert.equal(f.ruin('building').querySelector('svg').getAttribute('visibility'), null);
});

test('inactive display cache is bounded at 512 objects and reset releases every detached version', t => {
  const features = Array.from({ length: 514 }, (_, index) => feature(`building-${index}`));
  const f = fixture(t, features), ids = features.map(value => value.id);
  f.setEvents([damage('all', { objectIds: ids })]); f.renderer.render();
  f.setEvents([{ id: 'restore-all', type: 'restore', featureIds: ids }]); f.renderer.render();
  const stats = f.renderer.getDiagnostics();
  assert.equal(stats.inactiveRuinsLimit, 512);
  assert.equal(stats.inactiveRuins, 512);
  assert.equal(stats.ruinObjects, 0);
  assert.equal(f.svg.querySelectorAll('[data-ruin-for]').length, 0);
  f.renderer.reset();
  assert.equal(f.renderer.getDiagnostics().inactiveRuins, 0);
  assert.equal(f.renderer.getDiagnostics().largestRuinVersions, 0);
});

test('missing images expose a static fallback, and replacing the resource table refreshes affected decals', (t) => {
  const f = fixture(t, [feature()], { ruins: { 'test-style': { normal: 'missing.webp' } } });
  f.setEvents([damage('whole', { objectIds: ['building'] })]); f.renderer.render();
  const ruin = f.ruin('building'), image = ruin.querySelector('image'), imageViewport = ruin.querySelector('svg');
  image.dispatchEvent({ type: 'error' });
  assert.equal(imageViewport.getAttribute('visibility'), 'hidden');
  assert.equal(ruin.querySelector('rect').getAttribute('fill'), 'url(#scene-ruin-texture)');
  f.mapPackage.artAssets = { ruins: { 'test-style': { normal: 'replacement.webp' } } };
  f.renderer.render();
  assert.equal(f.ruin('building').querySelector('image').getAttribute('href'), 'replacement.webp');
});

test('reset and dispose clear all original masks, hidden labels, previews and derived node caches', (t) => {
  const f = fixture(t, [feature(), feature('wall', 'wall')]);
  const events = [damage('whole', { objectIds: ['building'], clipHits: [{ featureId: 'wall', polygon: ring(0, 0, 20, 20) }] })];
  f.setEvents(events); f.setPreview({ featureIds: ['wall'] }); f.renderer.render();
  f.renderer.reset();
  assert.equal(f.svg.querySelectorAll('.scene-ruin').length, 0);
  assert.equal(f.original('wall').getAttribute('mask'), null);
  assert.equal(f.original('wall').classList.contains('preview-hit'), false);
  assert.equal(f.original('building').classList.contains('scene-destroyed'), false);
  assert.equal(f.svg.querySelector('[data-label-for="building"]').classList.contains('scene-label-destroyed'), false);
  assert.equal(f.renderer.getDiagnostics().ruinObjects, 0);
  assert.equal(f.renderer.getDiagnostics().cachedFeatureGeometry, 0);
  assert.equal(f.renderer.getDiagnostics().cachedNodes, 0);
  f.renderer.render();
  assert.equal(f.renderer.getDiagnostics().ruinObjects, 2);
  f.renderer.dispose(); f.renderer.render();
  assert.equal(f.renderer.getDiagnostics().ruinObjects, 0);
});

test('legacy severe texture stays visibly distinct and renderer diagnostics expose bounded caches and elapsed time', (t) => {
  const atlas = { url: 'atlas.webp', width: 1536, height: 1024, columns: 3, rows: 2 };
  const f = fixture(t, [feature()], { rubbleAtlas: atlas });
  f.setEvents([damage('severe', { objectIds: ['building'], areaSnapshot: { severeDamage: true } })]);
  f.renderer.render();
  const images = f.ruin('building').querySelectorAll('image');
  assert.equal(images.length, 1);
  assert.equal(images[0].getAttribute('opacity'), '.66');
  const stats = f.renderer.getDiagnostics();
  assert.equal(stats.cachedFeatureGeometry, 1);
  assert.equal(stats.cachedNodes, 1);
  assert.equal(stats.ruinObjectsLimit, 1);
  assert.equal(stats.craterObjectsLimit, 1);
  assert.ok(stats.lastRenderMs >= 0 && stats.maxRenderMs >= stats.lastRenderMs);
});

test('preview and commit use the same clipped, ring-free bed for all blast shapes', async t => {
  const { attackAreaToPolygon } = await import('../src/engine/geometry.js');
  const f = fixture(t, [], { decals: { craterBase: 'old-round-hole.webp', fire: 'ember.webp' } });
  for (const id of ['standard-l0-crater', 'standard-l1-scorch']) {
    const pattern = f.svg.ownerDocument.createElementNS('', 'pattern');
    pattern.setAttribute('id', id);
    f.svg.append(pattern);
  }
  f.renderer.render();
  for (const shape of ['circle', 'rectangle', 'sector']) {
    const poly = attackAreaToPolygon({ shape, origin: { x: 40, y: 35 },
      radius: 4, length: 6, width: 2, headingDeg: 103, range: 7, angleDeg: 90 });
    const event = damage('pending', { craterPolygon: poly, damageType: 'fire' });
    f.setPreview({ event }); f.renderer.render();
    const path = ruinsPath(ruinsPolygons(poly)[0]);
    const pending = f.svg.querySelector('.scene-crater');
    assert.equal(f.svg.querySelector('#scene-craters-mask').querySelector('path').getAttribute('d'), path);
    assert.equal(pending.querySelector('rect').getAttribute('fill'), 'url(#standard-l0-crater)');
    assert.equal(pending.querySelector('image'), null);
    assert.ok(pending.querySelectorAll('path').every(p => p.getAttribute('d') === path && !p.getAttribute('stroke')));
    f.setEvents([structuredClone(event)]); f.renderer.render();
    f.setPreview(null); f.renderer.render();
    assert.equal(f.svg.querySelector('.scene-crater'), pending);
    f.setEvents([]); f.renderer.render();
    assert.equal(f.svg.querySelector('.scene-crater'), null);
  }
  f.setPreview({ event: damage('scorch', { craterPolygon: ring(), destructionTier: 'L1' }) }); f.renderer.render();
  assert.equal(f.svg.querySelector('#scene-scorch-edge').querySelectorAll('polyline').length, 4);
  assert.equal(f.svg.querySelector('.scene-scorch-l1').querySelector('path').getAttribute('fill'), 'url(#standard-l1-scorch)');
  f.setPreview(null); f.renderer.render();
  assert.equal(f.svg.querySelector('.scene-scorch-l1'), null);
  assert.equal(f.svg.querySelector('#scene-scorch-edge'), null);
});

test('previewing a dam breach starts the river texture at the inlet, then removal restores the dry map', t => {
  const dam = feature('dam', 'wall', { type: 'polygon', points: ring(10, 0, 3, 30) });
  const f = fixture(t, [dam]);
  const pattern = f.svg.ownerDocument.createElementNS('', 'pattern');
  pattern.setAttribute('id', 'standard-l2-water-1');
  f.svg.append(pattern);
  f.mapPackage.liquidBodies = [{ id: 'river', polygon: ring(0, 0, 10, 30) }];
  f.mapPackage.floodRules = { mode: 'static-bfs' };
  f.mapPackage.terrainElevationZones = [{ id: 'basin', elevationMeters: -1, polygon: ring(13, 4, 6, 20) }];
  f.renderer.render();
  const event = damage('pending', { objectIds: ['dam'] });
  f.setPreview({ event }); f.renderer.render();
  const inlet = f.svg.querySelector('.scene-flood-inlet');
  const basin = f.svg.querySelector('.scene-flood-depression');
  assert.match(inlet.getAttribute('style'), /--delay:0ms/);
  assert.match(basin.getAttribute('style'), /--delay:280ms/);
  const shore = basin.querySelector('mask');
  const rim = shore.querySelector('polyline').getAttribute('points');
  assert.doesNotMatch(rim, /NaN|Infinity/);
  assert.ok(shore.querySelectorAll('polyline').length >= 4);
  assert.equal(basin.querySelector('linearGradient').querySelectorAll('stop').length, 3);
  for (const group of [inlet, basin]) {
    const poly = group.querySelector('polygon');
    assert.equal(poly.getAttribute('fill'), 'url(#standard-l2-water-1)');
    assert.equal(poly.getAttribute('stroke'), null);
  }
  f.setPreview(null); f.renderer.render();
  assert.equal(f.svg.querySelector('.scene-flood'), null);
  assert.equal(f.svg.querySelector('#' + shore.getAttribute('id')), null);
  assert.equal(f.original('dam').classList.contains('scene-destroyed'), false);
  f.setPreview({ event }); f.renderer.render();
  assert.equal(f.svg.querySelector('.scene-flood-depression').querySelector('polyline').getAttribute('points'), rim);
});

test('floods retain inlet geometry, animation polygon nodes and remain independent of the ruins cache', (t) => {
  const f = fixture(t, []);
  f.mapPackage.liquidBodies = [{ id: 'river', polygon: ring(0, 0, 100, 100) }];
  f.mapPackage.floodRules = { maxInflowGapMeters: 12, inletWidthMeters: 6, propagationGapMeters: 1 };
  f.setEvents([]); f.renderer.render();
  const near = damage('near-bank', { craterPolygon: ring(105, 20, 10, 20) });
  f.setEvents([near]); f.renderer.render();
  const inlet = f.svg.querySelector('.scene-flood-inlet');
  assert.ok(inlet);
  assert.ok(inlet.classList.contains('scene-flood-new'));
  assert.equal(inlet.querySelectorAll('polygon').length, 1);
  assert.equal(inlet.querySelector('.scene-flood-flow-line').getAttribute('pathLength'), '1');
  assert.equal(f.svg.querySelector('#layer-flood').querySelectorAll('.scene-crater').length, 0);
  f.setEvents([near, damage('unrelated')]); f.renderer.render();
  assert.equal(f.svg.querySelector('.scene-flood-inlet'), inlet);
  f.setEvents([near, { id: 'scene-reset', type: 'reset' }]); f.renderer.render();
  assert.equal(f.renderer.getDiagnostics().floodObjects, 0);
  assert.equal(f.svg.querySelectorAll('.scene-flood').length, 0);
});

test('asset resolution keeps legacy building atlases and supports explicit style/category bindings', () => {
  const atlas = { url: 'atlas.webp', width: 1536, height: 1024, columns: 3, rows: 2 };
  assert.equal(resolveRuinsResource(feature(), { rubbleAtlas: atlas }), atlas);
  assert.equal(resolveRuinsResource(feature('wall', 'wall'), { rubbleAtlas: atlas }), null);
  assert.deepEqual(resolveRuinsResource(feature('wall', 'wall'), { ruins: { wall: { normal: 'wall.webp' } } }), { url: 'wall.webp' });
  const source = feature();
  const resource = { ...atlas, column: 2, row: 1, align: { offsetX: -10, offsetY: 20, scaleX: 1.2, scaleY: 2 } };
  const layout = ruinsImageLayout(source, { minX: 0, minY: 0, maxX: 100, maxY: 50 }, resource);
  assert.equal(layout.viewBox, '1024 512 512 512');
  assert.deepEqual([layout.x, layout.y, layout.width, layout.height], [-10, 20, 120, 100]);
  assert.deepEqual(ruinsImageLayout(source, { minX: 0, minY: 0, maxX: 100, maxY: 50 }, atlas), ruinsImageLayout(source, { minX: 0, minY: 0, maxX: 100, maxY: 50 }, atlas));
});

test('P4 mixed legacy and precise events never punch a new ground-only pit through upright artwork', t => {
  const f=fixture(t),left=ring(1,1,8,8),right=ring(60,60,8,8);
  const first=damage('legacy',{areaSnapshot:{destructionVersion:2},destructionTier:'L1',craterPolygon:left});
  const pit=damage('dig',{areaSnapshot:{destructionVersion:2},precision:{version:1,items:[],levels:[],trimGround:[],
    ground:[{tier:'L0',polygon:right,pitDepthMeters:1.4}]}});
  f.setEvents([first,pit]);f.renderer.render();
  assert.equal(f.structures.getAttribute('mask'),'url(#scene-column-cuts)');
  assert.deepEqual(f.svg.querySelector('#scene-column-cuts').querySelectorAll('path').map(p=>p.getAttribute('d')),[ruinsPath([left])]);
  assert.equal(f.svg.querySelector('#scene-surface-cuts').querySelectorAll('path').length,2);
  f.setEvents([first]);f.renderer.render();
  assert.equal(f.structures.getAttribute('mask'),'url(#scene-surface-cuts)');
  assert.equal(f.svg.querySelector('#scene-column-cuts'),null);
  f.setEvents([pit]);f.renderer.render();
  assert.equal(f.structures.getAttribute('mask'),null);
  assert.equal(f.svg.querySelector('#layer-terrain').getAttribute('mask'),'url(#scene-surface-cuts)');
});

test('P4 ground-only masks expose the substrate beneath road and water without hiding bridges or altering old artwork', t=>{
  const f=fixture(t,[feature('bridge','bridge')],{},true);
  f.mapPackage.surfaceLayerVersion=2;
  const water=f.svg.ownerDocument.createElementNS('','g');
  water.setAttribute('id','layer-l3');f.svg.append(water);
  const road=f.svg.querySelector('#editor-surfaces');
  const old=damage('legacy',{areaSnapshot:{destructionVersion:2},destructionTier:'L0',craterPolygon:ring(10,9,4,4)});
  const dig=damage('trench',{areaSnapshot:{destructionVersion:2},precision:{version:1,items:[],levels:[],trimGround:[],
    ground:[{tier:'L0',polygon:ring(42,20,5,3),pitDepthMeters:1.4}]}});
  for (const [events,mask] of [[[dig],'url(#scene-surface-cuts)'],[[old,dig],'url(#scene-terrain-cuts)'],[[old],null],[[],null]]){
    f.setEvents(events); f.renderer.render();
    assert.equal(road.getAttribute('mask'),mask);
    assert.equal(water.getAttribute('mask'),mask);
    assert.equal(f.original('bridge').getAttribute('mask'),null);
    assert.equal(f.structures.getAttribute('mask'),null);
  }
});

test('default destruction tiles load on first cut, regional art and custom tiles survive', t => {
  for (const authored of [true,false]) {
    const f=fixture(t), doc=f.svg.ownerDocument;
    const tiles = new Map();
    for(const [id,name] of [['standard-l0-crater','crater-l0'],['standard-l1-scorch','ruins-l1'],['standard-l3-ruin','ruins-default']]) {
      const pattern=doc.createElementNS('','pattern'), image=doc.createElementNS('','image');
      pattern.setAttribute('id',id);
      const file = authored ? (id==='standard-l3-ruin'?'ruin-surface.webp':'my-'+name+'.svg') : name+'.svg';
      const href='/api/packages/maps/test/1.0.0/files/assets/'+file;
      image.setAttribute('href',href); pattern.append(image); f.svg.append(pattern);
      tiles.set(id,{image,href});
    }
    f.renderer.render();
    for(const {image,href} of tiles.values()) assert.equal(image.getAttribute('href'),href);
    const cut = (id,tier,x) => damage(id,{areaSnapshot:{destructionVersion:2,deepenMeters:1.2},
      destructionTier:tier,craterPolygon:ring(x,5,4,4)});
    f.setEvents([cut('surface','L1',5),cut('pit','L0',16)]);
    f.renderer.render();
    for(const [id,{image,href}] of tiles) assert.equal(image.getAttribute('href'),
      authored ? href : id==='standard-l0-crater'?mapArt.crater:mapArt.rubble);
    f.setEvents([]);f.renderer.render();
    assert.equal(f.svg.querySelector('.scene-crater'),null);
    assert.equal(f.svg.querySelector('.scene-scorch-l1'),null);
  }
});

test('a shared legacy wall stays cut beneath both door and window across destruction and reset', t => {
  const wall=feature('host','wall',{type:'polygon',points:ring(0,3,18,1).slice(0,4)});
  const make=(kind,x)=>({...feature(kind,kind,{type:'polygon',points:ring(x,3.2,2,.6).slice(0,4)}),
    interaction:{kind,hostFeatureId:'host'}});
  const f=fixture(t,[wall,make('door',4),make('window',11)]);
  const host=f.original('host'), original=f.svg.ownerDocument.createElementNS('','image');
  host.append(original);
  f.renderer.render();
  const cut=f.svg.querySelector('#scene-openings-0').querySelector('path');
  assert.equal(cut.getAttribute('clip-rule'),'evenodd');
  assert.equal(cut.getAttribute('d').split('M').length,4);
  assert.equal(original.parentNode.getAttribute('clip-path'),'url(#scene-openings-0)');
  f.setEvents([damage('whole',{objectIds:['door']})]); f.renderer.render();
  assert.ok(f.original('door').classList.contains('scene-destroyed'));
  assert.equal(f.svg.querySelectorAll('#scene-openings-0').length,1);
  assert.equal(host.getAttribute('mask'),null);
  f.renderer.reset();
  assert.equal(original.parentNode,host);
  f.renderer.render();
  assert.equal(f.svg.querySelectorAll('#scene-openings-0').length,1);
});

test('stock wide doors swing on their own axes, carry scars and restore printed art on image failure', t => {
  const f=fixture(t), doc=f.svg.ownerDocument, group=f.original('building');
  const base='/api/packages/maps/inn/1.1.0/files/assets/';
  const door={id:'building',assetId:'L4-05C',interaction:{kind:'door',
    closedAsset:base+'l4_05c_door_closed.webp',openAsset:base+'l4_05d_door_open.webp'},
    geometry:{points:[[6,4],[9,7],[8.5,7.5],[5.5,4.5]]}};
  for(let i=0;i<2;i++){
    const print=doc.createElementNS('','image');
    print.setAttribute('href',door.interaction.closedAsset);
    group.append(print);
  }
  const mark=doc.createElementNS('','g'), body=doc.createElementNS('','g');
  body.append(doc.createElementNS('','path'));mark.setAttribute('data-damage-mark','severe');mark.append(body);group.append(mark);
  syncOpeningArt(group,door,{open:false});
  assert.equal(group.dataset.openingSkin,'oak');
  assert.match(group.querySelector('[data-opening-art]').getAttribute('transform'),/^rotate\(45\)/);
  const closed=group.querySelector('[data-joinery="door"]');
  syncOpeningArt(group,door,{open:true});
  closed.dispatchEvent({type:'error'});
  assert.equal(group.dataset.openingSkin,'oak','an old request cannot remove newer art');
  assert.equal(group.querySelectorAll('[data-joinery="leaf"]').length,2);
  assert.equal(group.querySelector('[data-leaf-wear]').children.length,2);
  assert.equal(body.getAttribute('display'),'none');
  syncOpeningArt(group,door,{open:true});
  assert.equal(group.querySelectorAll('[data-opening-art]').length,1);
  syncOpeningArt(group,door,{open:false});
  assert.equal(body.getAttribute('display'),null);
  assert.equal(group.querySelector('[data-leaf-wear]'),null);
  group.querySelector('[data-joinery="door"]').dispatchEvent({type:'error'});
  assert.equal(group.dataset.openingSkin,undefined);
  assert.equal(group.querySelectorAll('image').length,2);
  syncOpeningArt(group,door,{open:true});
  group.querySelector('[data-joinery="leaf"]').dispatchEvent({type:'error'});
  assert.ok(group.querySelectorAll('image').every(image=>image.getAttribute('href')===door.interaction.openAsset));
  assert.equal(body.getAttribute('display'),null);
  syncOpeningArt(group,door,{destroyed:true});
  assert.equal(group.dataset.openingState,'broken');
  assert.equal(group.querySelector('[data-opening-art]'),null);
  syncOpeningArt(group,door,{open:false});
  assert.ok(group.querySelector('[data-joinery="door"]'));
  for(const shuttered of [false,true,false]){
    syncOpeningArt(group,{id:'window',geometry:door.geometry},{shuttered});
    assert.ok(group.querySelector('[data-joinery="'+(shuttered?'shutters':'glass')+'"]'));
    assert.equal(group.querySelector('[data-joinery="leaf"]'),null);
  }
});

test('debris keeps authored object, map, material and static fallbacks in order on image errors', t=>{
  for(const material of ['stone','wood']){
    const key=material==='stone'?'rubbleStone':'rubbleWood';
    const wall={...feature('wall','wall'),destructible:{material},ruinAssetId:'special'};
    const f=fixture(t,[wall],{ruins:{special:{normal:'object.webp'},wall:{normal:'map.webp'}},
      decals:{rubbleStone:'rubbleStone.webp',rubbleWood:'rubbleWood.webp'}});
    f.setEvents([damage('whole',{objectIds:['wall']})]);f.renderer.render();
    const g=f.ruin('wall');
    for(const url of ['object.webp','map.webp',key+'.webp']){
      const image=g.querySelectorAll('image').at(-1);
      assert.equal(image.getAttribute('href'),url);
      image.dispatchEvent({type:'error'});
    }
    assert.equal(g.querySelector('rect').getAttribute('fill'),'url(#scene-ruin-texture)');
  }
});
