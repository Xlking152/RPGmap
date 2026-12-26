import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createVisionPanelActions, installVisionPanel, readVisionPanelState, renderVisionPanel } from '../src/ui/vision-panel.js';
import { registerRuntimeStateReader } from '../src/engine/state-access.js';

function fixture({ role = 'gm', connected = false, confirmed = true } = {}) {
  const actors = [{ id: 'a', name: 'Scout', partyId: 'party-a' }, { id: 'b', name: 'Other', partyId: 'party-b' }];
  const scene = { id: 's', name: 'Scene', settings: { lighting: 'normal', extension: 'keep' },
    tokens: [{ id: 't', actorId: 'a', name: 'Scout', placement: 'map', x: 10, y: 20, light: { enabled: true, rangeMeters: 8, intensity: 2 } },
      { id: 'enemy', actorId: 'b', name: 'Other', placement: 'map', x: 30, y: 40 }],
    fog: { exploredByParty: { 'party-a': { rows: { 0: [[0, 2]] } } } } };
  const world = { activeSceneId: 's', actors, scenes: [scene] };
  const calls = [], connection = { connected, session: { role } };
  const api = {
    mapPackage: { lights: [{ id: 'static-light', name: 'Gate light', x: 5, y: 5, rangeMeters: 6 }] },
    multiplayer: { getConnectionState: () => connection, canControlToken: id => id === 't' },
    world: { get: () => world, performOperations: async (operations, options) => calls.push({ operations, options }) },
    tokens: { update: async (id, patch) => calls.push({ id, patch }) },
    vision: { getSource: () => 't', getVisibleRegion: () => ({ preciseRangeMeters: 40, vagueRangeMeters: 60 }),
      setSource: async id => calls.push({ source: id }),
      resetExplored: async (partyId, options) => calls.push({ reset: partyId, options }),
      hideExplored: async (partyId, circle, options) => calls.push({ hide: partyId, circle, options }) },
  };
  registerRuntimeStateReader(api, () => ({ preferences: { worldV2: world } }));
  const actions = createVisionPanelActions(api, { confirm: () => confirmed });
  return { api, actions, calls, scene, world, connection };
}

test('inactive vision tab updates atmosphere without resolving sources and reopens with current access', () => {
  const { api, scene, connection } = fixture({ connected: true });
  let panel = 'current', collapsed = false, reads = 0;
  const frames = new Map(), events = new Map();
  const win = {
    requestAnimationFrame(cb) { frames.set(1, cb); return 1; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  const canvas = { style: {}, dataset: {}, setAttribute() {}, remove() {},
    getContext: () => ({ clearRect() {}, fillRect() {} }) };
  const doc = Object.assign(new EventTarget(), { defaultView: win, createElement: () => canvas });
  const container = Object.assign(new EventTarget(), {
    ownerDocument: doc, hidden: false, innerHTML: '', closest: () => collapsed,
    replaceChildren() { this.innerHTML = ''; },
  });
  Object.defineProperty(container, 'firstChild', { get() { return this.innerHTML || null; } });
  api.map = {
    getContainer: () => container, getPane: () => null, createPane: () => ({ style: {}, append() {} }),
    getSize: () => ({ x: 800, y: 600 }), containerPointToLayerPoint: () => ({ x: 0, y: 0 }),
    on() {}, off() {},
  };
  api.on = (name, cb) => { events.set(name, cb); return () => events.delete(name); };
  api.getActivePanel = () => panel;
  api.tokens.resolveActor = () => { reads++; return null; };
  const view = installVisionPanel(api, { container });
  scene.lighting = { ambientMode: 'dark' };
  events.get('state:patch')();
  assert.equal(canvas.dataset.lighting, 'dark');
  assert.equal(reads, 0);
  assert.equal(frames.size, 0);

  panel = 'vision';
  events.get('ui:panel-change')({ detail: { panel } });
  assert.match(container.innerHTML, /data-vision-reset/);
  assert.match(container.innerHTML, /Other/);
  assert.ok(reads > 0);
  events.get('state:patch')();
  assert.equal(frames.size, 1);
  collapsed = true;
  events.get('ui:inspector-visibility')();
  assert.equal(frames.size, 0);
  assert.equal(container.innerHTML, '');

  reads = 0;
  connection.session.role = 'player';
  scene.tokens[0].name = 'Renamed';
  scene.lighting.ambientMode = 'bright';
  events.get('multiplayer:capabilities')();
  assert.equal(reads, 0);
  assert.equal(canvas.dataset.lighting, 'normal');
  collapsed = false;
  events.get('ui:inspector-visibility')();
  frames.get(1)();
  assert.match(container.innerHTML, /Renamed/);
  assert.doesNotMatch(container.innerHTML, /Other|data-vision-reset/);
  panel = 'chat';
  events.get('ui:panel-change')({ detail: { panel } });
  assert.equal(container.innerHTML, '');
  view.destroy();
  assert.equal(events.size, 0);
});

test('vision panel reads projected sources only and hides privileged controls from players', () => {
  const f = fixture({ connected: true, role: 'player' });
  const state = readVisionPanelState(f.api);
  assert.equal(state.gm, false);
  assert.deepEqual(state.sources.map(source => source.id), ['t']);
  assert.deepEqual(state.lights, []);
  const html = renderVisionPanel(state);
  assert.doesNotMatch(html, /data-vision-mode|data-vision-reset|data-vision-hide|data-vision-light-token/);
  assert.match(html, /data-vision-lighting="dark"[^>]+disabled/);
  assert.match(html, /data-vision-source/);
});

test('vision panel GM actions preserve scene fields and use existing authoritative APIs', async () => {
  const f = fixture({ connected: true });
  assert.equal(readVisionPanelState(f.api).gm, true);
  await f.actions.setSource(null);
  await f.actions.setSource('enemy');
  await f.actions.setLighting('dark');
  await f.actions.setLight('t', false);
  assert.deepEqual(f.calls[0], { source: null });
  assert.deepEqual(f.calls[1], { source: 'enemy' });
  assert.deepEqual(f.calls[2].operations, [{ type: 'scene.settings.patch', payload: {
    sceneId: 's', patch: { ambientMode: 'dark' },
  } }]);
  assert.deepEqual(f.calls[3], { id: 't', patch: { light: { enabled: false, rangeMeters: 8, intensity: 2 } } });
  assert.equal(f.scene.settings.lighting, 'normal', 'UI never mutates canonical data before acknowledgement');
  assert.equal(f.scene.tokens[0].light.enabled, true);
});

test('integrated light editing displays current scene fixtures, respects destruction and never leaks GM light names', () => {
  const f = fixture({ connected: true });
  f.scene.lights = [{ id: 'torch', name: 'Hidden chamber', state: 'lit', dimRadiusMeters: 12 }];
  f.scene.sceneEvents = [{ type: 'damage', id: 'blast', destroyedLightIds: ['torch'] }];
  f.scene.lighting = { ambientMode: 'dark' };
  const gm = readVisionPanelState(f.api);
  assert.equal(gm.lighting, 'dark');
  assert.equal(gm.lights.find(item => item.id === 'torch').state, 'destroyed');
  const html = renderVisionPanel(gm, { editing: true });
  assert.match(html, /data-vision-lights aria-pressed="true" aria-keyshortcuts="L"/);
  assert.match(html, /Hidden chamber.*已损毁/);
  f.connection.session.role = 'player';
  const player = renderVisionPanel(readVisionPanelState(f.api));
  assert.match(player, /data-vision-lights aria-pressed="false"/);
  assert.doesNotMatch(player, /Hidden chamber/);
});

test('forged UI requests and disconnected player sessions never submit GM operations', async () => {
  for (const connected of [true, false]) {
    const f = fixture({ connected, role: 'player' });
    f.connection.retainsServerState = !connected;
    for (const run of [() => f.actions.setSource(null), () => f.actions.setLighting('dark'),
      () => f.actions.setLight('t', false), () => f.actions.resetExplored('party-a'),
      () => f.actions.hideExplored('party-a', { x: 20, y: 20, radiusMeters: 10 }, 's')]) {
      await assert.rejects(run, { code: 'vision_panel_gm_only' });
    }
    await assert.rejects(() => f.actions.setSource('enemy'), { code: 'vision_source_forbidden' });
    assert.equal(f.calls.length, 0);
    await f.actions.setSource('t');
    assert.deepEqual(f.calls, [{ source: 't' }]);
  }
});

test('reset requires confirmation and hide rejects stale scene, unknown party and invalid radius', async () => {
  const canceled = fixture({ confirmed: false });
  await canceled.actions.resetExplored('party-a');
  assert.deepEqual(canceled.calls, []);
  const f = fixture();
  await f.actions.resetExplored('party-a');
  await f.actions.hideExplored('party-a', { x: 20, y: 25, radiusMeters: 15 }, 's');
  assert.deepEqual(f.calls, [{ reset: 'party-a', options: { sceneId: 's' } },
    { hide: 'party-a', circle: { x: 20, y: 25, radiusMeters: 15 }, options: { sceneId: 's' } }]);
  await assert.rejects(() => f.actions.hideExplored('party-a', { x: 20, y: 25, radiusMeters: 15 }, 'stale'));
  await assert.rejects(() => f.actions.resetExplored('missing'));
  await assert.rejects(() => f.actions.hideExplored('party-a', { x: Infinity, y: 25, radiusMeters: 15 }, 's'));
  assert.equal(f.calls.length, 2);
});

test('panel shows authoritative light data, escapes names and preserves compact responsive controls', async () => {
  const f = fixture();
  f.scene.name = '<script>scene</script>';
  f.scene.tokens[0].name = '<img src=x onerror=alert(1)>';
  const html = renderVisionPanel(readVisionPanelState(f.api), { partyId: 'party-a', busy: true });
  assert.match(html, /&lt;script&gt;scene/);
  assert.doesNotMatch(html, /<script>|<img src=x/);
  assert.match(html, /Gate light/);
  assert.match(html, /地图光源 · 只读/);
  assert.match(html, /data-vision-light-token="t" checked disabled/);
  assert.match(html, /规则启用/);
  assert.doesNotMatch(html, /data-vision-los-toggle/);
  const css = await readFile(new URL('../src/ui/vision-panel.css', import.meta.url), 'utf8');
  assert.match(css, /grid-template-columns:36px minmax\(0,1fr\) 30px/);
  assert.match(css, /@media\(max-width:760px\)/);
});

test('PF1e vision panel renders PF1e senses editor without infinite-horror terms and updates actor senses', async () => {
  const { pf1eRuleset } = await import('../src/rulesets/pf1e/index.js');
  const actor = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-dwarf-cleric-3', { id: 'dwarf-1' });
  const scene = {
    id: 's-pf', name: '地下城', settings: { lighting: 'dark' },
    tokens: [{ id: 't-dwarf', actorId: 'dwarf-1', name: '矮人牧师', placement: 'map', x: 5, y: 5 }],
    fog: { exploredByParty: {} },
  };
  const world = { activeSceneId: 's-pf', actors: [actor], scenes: [scene] };
  const calls = [];
  const api = {
    ruleset: pf1eRuleset,
    mapPackage: { lights: [] },
    multiplayer: { getConnectionState: () => ({ connected: false, session: { role: 'gm' } }), canControlToken: () => true },
    world: { get: () => world, performOperations: async (operations, options) => calls.push({ operations, options }) },
    tokens: { update: async () => {} },
    vision: {
      getSource: () => 't-dwarf',
      getVisibleRegion: () => ({ visionModel: 'pf1e', preciseRangeMeters: 18, vagueRangeMeters: 18, elevationMeters: 0 }),
      setSource: async () => {},
      resetExplored: async () => {},
      hideExplored: async () => {},
    },
  };
  registerRuntimeStateReader(api, () => ({ preferences: { worldV2: world } }));
  const state = readVisionPanelState(api);
  assert.equal(state.visionModel, 'pf1e');
  assert.equal(state.pf1eVision.effectiveVisionFeet, 60);
  const html = renderVisionPanel(state);
  assert.match(html, /data-pf1e-senses-form/);
  assert.match(html, /data-pf1e-sense="normalVisionFeet"/);
  assert.match(html, /data-pf1e-sense="darkvisionFeet"/);
  assert.match(html, /data-pf1e-sense="blindsenseFeet"/);
  assert.match(html, /data-pf1e-sense="blindsightFeet"/);
  assert.match(html, /data-pf1e-sense="tremorsenseFeet"/);
  assert.match(html, /data-pf1e-sense="lowLightVision"/);
  assert.match(html, /明亮/);
  assert.match(html, /60<small>ft<\/small>/);
  assert.doesNotMatch(html, /精确|模糊/);

  const actions = createVisionPanelActions(api);
  await actions.setPf1eSense('t-dwarf', 'blindsightFeet', 30);
  await actions.setPf1eSense('t-dwarf', 'lowLightVision', true);
  assert.equal(calls[0].operations[0].type, 'actor.runtime.perform');
  assert.deepEqual(calls[0].operations[0].payload.operation, { type: 'senses.set', field: 'blindsightFeet', value: 30 });
  assert.deepEqual(calls[1].operations[0].payload.operation, { type: 'senses.set', field: 'lowLightVision', value: true });
});
