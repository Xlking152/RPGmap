import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { healthBandColor } from '../src/health/injury.js';
import { createTokenViewModel, resolveTokenHealthBadge } from '../src/render/token-view-model.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';

// Import the real renderer and bar systems, replacing only Leaflet's browser
// surfaces. Frames can be held to check that a revoked value is gone at once.
function element() {
  return {
    dataset: {}, style: { setProperty() {} }, children: [], innerHTML: '',
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren() { this.innerHTML = ''; this.children = []; },
    setAttribute() {}, remove() {}, getContext() {},
  };
}
const document = { documentElement: element(), createElement: element, createElementNS: element };
const globals = new Map(['window', 'document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
globalThis.document = document;
globalThis.window = { document, navigator: { userAgent: 'test', platform: 'Win32' }, screen: {}, devicePixelRatio: 1 };
const L = (await import('leaflet')).default;
const originals = { marker: L.marker, layerGroup: L.layerGroup };
after(() => {
  Object.assign(L, originals);
  for (const [key, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});
L.layerGroup = (_, { pane }) => ({
  markers: new Set(), addTo(map) { map.layers[pane] = this.markers; return this; },
  removeLayer(view) { this.markers.delete(view); }, clearLayers() { this.markers.clear(); },
});
L.marker = (point, options) => ({
  options, node: element(), addTo(layer) { layer.markers.add(this); return this; },
  getElement() { return this.node; }, on() { return this; }, setLatLng() { return this; },
  setIcon(icon) { this.options.icon = icon; }, setZIndexOffset() {},
  getTooltip() { return this.tooltip; }, unbindTooltip() { this.tooltip = null; },
  bindTooltip(row) { this.tooltip = row; },
});
const { barHtml, createHealthTokenBars } = await import('../src/health/token-bars.js');
const { createTokenRendererSystem } = await import('../src/render/token-layer.js');
const actor = { id: 'template', name: '守卫' };
const makeToken = () => ({ id: 'guard', actorId: actor.id, name: actor.name, x: 1, y: 2, placement: 'map' });

test('PF1e and Infinite Horror tint only the remaining life segment and preserve exact counts', () => {
  const pf = { mode: 'hp', current: 5, max: 10, temp: 2, nonlethal: 1 };
  const ih = { mode: 'wound-track', current: 1, healthy: 1, max: 10, bashing: 4, lethal: 3, aggravated: 2 };
  const pfHtml = barHtml(pf, pf1eRuleset);
  assert.match(pfHtml, /5\/10/);
  assert.match(pfHtml, /width:50%;background:#ff9d44/);
  assert.match(pfHtml, /width:20%;background:#3b82f6/);
  assert.match(pfHtml, /width:10%;background:#d99f2b/);
  const ihHtml = barHtml(ih, infiniteHorrorRuleset);
  assert.match(ihHtml, /1\/10/);
  assert.match(ihHtml, /width:10%;background:#ff565f/);
  assert.match(ihHtml, /#d9b84a.*#d77c42.*#a94442/);
  assert.match(barHtml({ ...pf, current: -3, temp: 0, nonlethal: 0 }, pf1eRuleset), />-3\/10</);
  assert.equal(barHtml({ current: 0, max: 0 }, pf1eRuleset), '');
  assert.equal(barHtml(pf, pf1eRuleset, '重伤'), '');
  assert.equal(resolveTokenHealthBadge(pf).label, '重伤');
  assert.equal(resolveTokenHealthBadge(ih).label, '濒死');
  assert.equal(resolveTokenHealthBadge({ ...pf, current: 6 }), null);
  assert.equal(resolveTokenHealthBadge({ ...pf, current: 1, unconscious: true }).label, '昏迷');
  assert.equal(resolveTokenHealthBadge({ ...ih, current: 0, dead: true }).label, '阵亡');
});

test('a public portrait accepts only a known injury label in precise vision', () => {
  const token = { ...makeToken(), audienceRestricted: true, audienceVisibility: 'precise', publicHealthBand: '重伤' };
  const view = () => createTokenViewModel({ token, actor, healthBadge: { state: 'dead', label: 'HP -77' } });
  assert.equal(view().healthBadge.label, '重伤');
  token.publicHealthBand = '重伤 37/100';
  assert.equal(view().healthBadge, null);
  token.publicHealthBand = '濒死';
  token.audienceVisibility = 'vague';
  token.visibleHealth = { current: 7, max: 100 };
  assert.equal(view().healthBadge, null);
  assert.equal(view().hasVisibleHealth, false);
});

function mapFixture(t, { restored = false } = {}) {
  const events = new EventTarget(), frames = new Map();
  let next = 0;
  const win = {
    getComputedStyle: () => ({ position: 'relative' }),
    requestAnimationFrame(callback) { frames.set(++next, callback); return next; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  const flush = () => {
    for (let i = 0; frames.size && i < 6; i++) {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(i * 16);
    }
    assert.equal(frames.size, 0);
  };
  const host = element();
  const doc = { ...document, defaultView: win, head: element(), body: host, getElementById: () => null };
  const container = { ownerDocument: doc, parentElement: host };
  const token = makeToken(), reads = [];
  const listeners = new Map();
  const getHealth = id => { reads.push(id); return { mode: 'hp', current: 313, max: 997 }; };
  const api = {
    mapPackage: { height: 100 },
    map: {
      layers: {}, getContainer: () => container, getPane: element,
      latLngToContainerPoint: ({ lat, lng }) => ({ x: lng, y: lat }),
      on(events, fn) {
        for(const type of events.split(' ')){
          if(!listeners.has(type))listeners.set(type,new Set());
          listeners.get(type).add(fn);
        }
      },
      fire(type) { for(const fn of listeners.get(type)||[])fn({type}); },
      off() {}, removeLayer() {},
    },
    tokens: { get: () => token, list: () => [token], resolveActor: () => ({ actor }) },
    status: { resolve: () => ({ derivedStatuses: [
      { id: 'private-bonus', label: '临时生命', description: 'HP 313/997', stacks: 3 },
    ] }) },
    health: {
      resolveToken: getHealth,
      resolveTokens: ids => ids.map(tokenId => ({ tokenId, health: getHealth(tokenId) })),
    },
    selection: { getPrimaryTokenId: () => token.id, getSelectedTokenIds: () => [token.id] },
    multiplayer: { getStatus: () => ({ connected: true, role: 'player' }), canControlToken: () => false },
    on(type, callback) {
      events.addEventListener(type, callback);
      return () => events.removeEventListener(type, callback);
    },
    emit(type, detail) { events.dispatchEvent(new CustomEvent(type, { detail })); },
  };
  const health = api.health;
  if (restored) delete api.health;
  createTokenRendererSystem().register(api);
  api.health = health;
  createHealthTokenBars().register(api);
  api.emit('runtime:ready', {});
  t.after(() => api.emit('app:destroy'));
  const summary = host.children[0];
  const icon = () => [...api.map.layers.tokenV2Pane][0];
  const html = layer => [...layer].map(view => view.options.icon.options.html).join('');
  const bars = () => html(api.map.layers.healthBarPane);
  const surface = () => [icon().options.icon.options.html, icon().options.title,
    ...(icon().tooltip?.children.map(item => item.textContent) || []), summary.innerHTML,
    html(api.map.layers.tokenStatusV2Pane), bars()].join(' ');
  const change = patch => {
    Object.assign(token, patch);
    api.emit('token:property-change', { id: token.id, fields: Object.keys(patch) });
  };
  flush();
  return { api, token, summary, bars, surface, change, flush, reads };
}

test('P8 panning reuses health, removes offscreen bars, and restores only current, authorized values',t=>{
  const {api,token,reads,flush,bars,change}=mapFixture(t);
  const map=api.map;
  map.getSize=()=>({x:800,y:600});
  let pan=0;
  map.latLngToContainerPoint=({lat,lng})=>({x:lng+pan,y:lat});
  const move=delta=>{pan=delta;map.fire('moveend');flush();};
  reads.length=0;
  for(const x of [15,30,75,100,157,321])move(x);
  assert.deepEqual(reads,[]);
  assert.match(bars(),/313\/997/);
  move(910);
  assert.equal(bars(),'');
  move(200);
  assert.match(bars(),/313\/997/);
  move(920);
  change({audienceRestricted:true,audienceVisibility:'precise',publicHealthBand:'轻伤'});
  flush();
  reads.length=0;
  move(300);
  assert.deepEqual(reads,[]);
  assert.equal(bars(),'');
  assert.equal(api.renderer.getVisibleTokenIds().includes(token.id),true);
});

test('turn highlight travels with the selected portrait and leaves the public wound label intact', t => {
  const { api, token, surface, change, flush, reads } = mapFixture(t);
  change({ audienceRestricted: true, audienceVisibility: 'precise', publicHealthBand: '重伤' });
  flush();
  reads.length = 0;
  api.renderer.setTurnToken(token.id);
  assert.match(surface(), /selected rpgmap-combat-current-token.*重伤/);
  api.renderer.setTurnToken(null);
  assert.doesNotMatch(surface(), /rpgmap-combat-current-token|313|997/);
  assert.match(surface(), /重伤/);
  change({ audienceVisibility: 'vague' });
  api.renderer.setTurnToken(token.id);
  flush();
  assert.doesNotMatch(surface(), /rpgmap-combat-current-token|重伤|313|997/);
  assert.deepEqual(reads, []);
});

test('restored tokens display injury on the first paint and redact fieldless updates and imports synchronously', t => {
  const { api, token, bars, surface, flush, reads } = mapFixture(t, { restored: true });
  assert.match(surface(), /data-health-state="severe"/);
  assert.match(bars(), /313\/997/);
  reads.length = 0;
  Object.assign(token, { audienceRestricted: true, audienceVisibility: 'precise', publicHealthBand: '轻伤' });
  api.emit('token:property-change', { id: token.id });
  assert.doesNotMatch(surface(), /313|997|重伤/);
  assert.match(surface(), /轻伤/);
  token.visibleHealth = { current: 35, max: 61 };
  api.emit('state:import', {});
  flush();
  assert.match(bars(), /35\/61/);
  delete token.visibleHealth;
  api.emit('state:import', {});
  assert.equal(bars(), '');
  assert.doesNotMatch(surface(), /35\s*\/\s*61/);
  flush();
  assert.deepEqual(reads, []);
});

test('switching the same selected token between ally, public, granted and revoked views clears old numbers immediately', t => {
  const { api, token, summary, bars, surface, change, flush, reads } = mapFixture(t);
  assert.match(bars(), /313\/997/);
  assert.match(surface(), /aria-label="[^"]*HP 313\/997/);
  reads.length = 0;
  change({ audienceRestricted: true, audienceVisibility: 'precise', publicHealthBand: '重伤' });
  assert.equal(bars(), '');
  assert.doesNotMatch(surface(), /313|997|width:\s*\d+%|aria-valuenow|aria-valuemax/);
  assert.match(summary.innerHTML, /重伤/);
  assert.ok(surface().includes(healthBandColor('重伤')));
  flush();
  assert.equal(bars(), '');
  change({ visibleHealth: { current: 19, max: 190, temp: 917 }, publicHealthBand: '濒死' });
  flush();
  assert.match(bars(), /19\/190/);
  assert.match(summary.innerHTML, /19 \/ 190/);
  assert.doesNotMatch(surface(), /313|997|917/);
  assert.equal(api.renderer.hasTokenDetails(token.id), false);
  assert.equal(api.renderer.hasTokenDetails(token.id, { health: true }), true);
  api.emit('token:visual-move-start', { id: token.id });
  assert.equal(bars(), '');
  api.emit('token:visual-move-end', { id: token.id });
  assert.match(bars(), /19\/190/);
  change({ visibleHealth: null });
  assert.equal(bars(), '');
  assert.match(surface(), /濒死/);
  assert.ok(surface().includes(healthBandColor('濒死')));
  assert.doesNotMatch(surface(), /190|width:\s*\d+%|aria-valuenow|aria-valuemax/);
  api.emit('floor:change', {});
  flush();
  assert.equal(bars(), '');
  change({ visibleHealth: { current: 19, max: 190 }, audienceVisibility: 'vague' });
  flush();
  assert.equal(bars(), '');
  assert.doesNotMatch(surface(), /190|濒死|重伤/);
  assert.equal(summary.hidden, true);
  assert.deepEqual(reads, [], 'restricted map views never resolve private HP from the shared template');
});

test('the portrait summary uses rule presentation for allies and never derives a restricted value', t => {
  const { api, summary, reads, change, flush } = mapFixture(t);
  let views=0;
  api.ruleset={...pf1eRuleset,health:{...pf1eRuleset.health,presentation:{...pf1eRuleset.health.presentation,describe() {
    views++;
    return {compactSummary:'<13>可用',segments:[],fields:[]};
  }}}};
  api.emit('health:change',{tokenId:'guard'});
  flush();
  assert.match(summary.innerHTML,/&lt;13&gt;可用/);
  views=0;
  reads.length=0;
  change({ audienceRestricted: true, audienceVisibility: 'precise', publicHealthBand: '重伤' });
  flush();
  assert.doesNotMatch(summary.innerHTML,/可用/);
  assert.match(summary.innerHTML, /重伤/);
  change({ visibleHealth: { current: 12, max: 88 } });
  api.emit('health:change', { tokenId: 'guard' });
  flush();
  assert.match(summary.innerHTML, /12 \/ 88/);
  assert.equal(views,0);
  assert.deepEqual(reads, []);
});
