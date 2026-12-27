import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createActorFromRulesetImport, createDefaultActor } from '../src/actor/index.js';
import { resolveTokenActorDocuments } from '../src/token/actor.js';
import { createHealthController, isHealthRestricted } from '../src/health/controller.js';
import { visibleTokenHealth } from '../src/health/injury.js';
import { createHealthInstanceUi } from '../src/health/instance-ui.js';
import { applySheetHealthAction, renderActorHealthPanel } from '../src/health/sheet-extension.js';
import { escapeHtml } from '../src/ui/html.js';
import pf1e from '../src/rulesets/pf1e/index.js';
import horror from '../src/rulesets/infinite-horror/index.js';

function fixture(ruleset) {
  const options = { id: 'base', name: 'Template', ruleset, type: 'monster' };
  const actor = ruleset === pf1e ? createDefaultActor(options) : createActorFromRulesetImport({
    formName: 'Default', identity: { name: options.name }, resources: { hp: { max: 10 } }, source: { type: 'manual' },
  }, options);
  const actors = [actor, { ...actor, id: 'masked', audienceRestricted: true }];
  const tokens = [
    { id: 'owned' },
    { id: 'enemy', audienceRestricted: true, publicHealthBand: '重伤' },
    { id: 'shared', actorLink: false, audienceRestricted: true, audienceVisibility: 'precise',
      publicHealthBand: '重伤', visibleHealth: { current: 2, max: 17 } },
    { id: 'vague', audienceVisibility: 'vague' },
    { id: 'band', publicHealthBand: '濒死' },
    { id: 'masked-linked', actorId: 'masked' },
    { id: 'masked-instance', actorId: 'masked', actorLink: false },
  ].map(token => ({ actorId: actor.id, actorLink: true, placement: 'map', ...token }));
  const operations = [];
  const world = { activeSceneId: 'scene', actors, scenes: [{ id: 'scene', tokens, markers: [] }] };
  const api = {
    ruleset,
    getState: () => ({ preferences: { entitySystem: { actors, tokens, statusDefinitions: [] } } }),
    world: { get: () => world, performOperations: async batch => operations.push(...batch) },
    tokens: {
      get: id => tokens.find(t => t.id === id),
      getActor: id => actors.find(a => a.id === id),
      resolveActor(id) {
        const token = this.get(id);
        return resolveTokenActorDocuments(this.getActor(token.actorId), token, { ruleset });
      },
    },
    // Deliberately permissive to catch bypasses during a role or visibility change.
    permissions: { can: () => true },
  };
  createHealthController().register(api);
  return { api, actor, tokens, operations };
}

for (const ruleset of [pf1e, horror]) {
  test(ruleset.id + ' restricted instances never reuse cached linked health or disclose GM-shared data through the health API', async () => {
    const { api, actor, tokens, operations } = fixture(ruleset);
    const restricted = tokens.slice(1).map(t => t.id);
    assert.equal(api.health.resolveActor('base').current, 10);
    assert.equal(api.health.resolveActor('masked'), null);
    assert.deepEqual(visibleTokenHealth(api.tokens.get('shared')), { current: 2, max: 17 });
    for (const tokenId of restricted) assert.equal(api.health.resolveToken(tokenId), null, tokenId);
    for (const ids of [['owned', ...restricted], [...restricted, 'owned']]) {
      const visible = api.health.resolveTokens(ids).filter(item => item.health);
      assert.deepEqual(visible.map(item => [item.tokenId, item.health.current]), [['owned', 10]]);
    }
    for (const tokenId of restricted) {
      const { actorId } = api.tokens.get(tokenId);
      assert.equal(await api.health.setMode(actorId, 'simple', { tokenId }), null);
      assert.equal(await api.health.performActorOperation(actorId, { type: 'set-current', value: 4 }, { tokenId }), null);
      assert.equal(renderActorHealthPanel(api, api.tokens.getActor(actorId), { tokenId }), '');
      await assert.rejects(applySheetHealthAction(api, { actorId, tokenId }, 'damage', { amount: 1 }), /权限/);
    }
    assert.equal(await api.health.setMode('masked', 'simple'), null);
    assert.equal(await api.health.performActorOperation('masked', { type: 'set-current', value: 2 }), null);
    assert.deepEqual(await api.health.applyHealingToTokenIds(restricted, { amount: 1 }), []);
    assert.deepEqual(operations, []);
    const results = await api.health.applyDamageToTokenIds(['owned', ...restricted], { amount: 1 });
    assert.deepEqual(results.map(item => item.tokenId), ['owned']);
    assert.deepEqual(operations.map(item => item.payload.tokenId), ['owned']);
    assert.match(renderActorHealthPanel(api, actor, { tokenId: 'owned' }), /entity-health-bar/);
  });
}

test('unrestricted allied instances keep readable health without receiving control', async () => {
  const { api, actor, operations } = fixture(pf1e);
  api.multiplayer = { getStatus: () => ({ connected: true, session: { role: 'player' } }), canControlToken: () => false };
  api.permissions.can = () => false;
  assert.equal(api.health.resolveToken('owned').current, 10);
  const panel = renderActorHealthPanel(api, actor, { tokenId: 'owned' });
  assert.match(panel, /entity-health-bar/);
  assert.doesNotMatch(panel, /data-sheet-health-action/);
  assert.deepEqual(await api.health.applyDamageToTokenIds(['owned'], { amount: 2 }), []);
  assert.deepEqual(operations, []);
});

test('a revoked instance row loses its fields without querying the shared template for health', () => {
  const {api,tokens} = fixture(pf1e);
  const reads = [], frames = [], listeners = new Map();
  let removed = false;
  const row = {dataset:{markerInstanceRow:'owned'}, remove() {removed=true;}, querySelector:()=>null};
  const drawer = {querySelectorAll:()=>[row],querySelector:()=>null};
  const panel = {querySelector:()=>drawer,addEventListener(){},removeEventListener(){}};
  api.uiPanels = {get:()=>panel};
  api.map = {getContainer:()=>({ownerDocument:{defaultView:{requestAnimationFrame:cb=>frames.push(cb)}}})};
  api.on = (name,fn) => {listeners.set(name,fn);};
  api.health.resolveToken = id => { reads.push(id); return null; };
  createHealthInstanceUi().register(api);
  frames.shift()();
  assert.deepEqual(reads, ['owned']);
  tokens[0].audienceRestricted = true;
  listeners.get('token:property-change')();
  frames.shift()();
  assert.ok(removed);
  assert.deepEqual(reads, ['owned']);
  listeners.get('app:destroy')();
});

test('a reused instance drawer rebuilds batch options once when switching rules', () => {
  const {api} = fixture(horror);
  const frames = [], listeners = new Map(), renders = [];
  let controls;
  const toolbar = {insertAdjacentHTML(position, html) {
    assert.equal(position, 'afterend');
    renders.push(html);
    controls = {
      dataset: {rulesetHealthBatchControls: JSON.stringify([api.ruleset.id, api.ruleset.version])},
      remove() { controls = undefined; },
    };
  }};
  const drawer = {
    querySelectorAll: () => [],
    querySelector: selector => selector === '.marker-instance-toolbar' ? toolbar : controls,
  };
  const panel = {querySelector:()=>drawer,addEventListener(){},removeEventListener(){}};
  api.uiPanels = {get:()=>panel};
  api.map = {getContainer:()=>({ownerDocument:{defaultView:{requestAnimationFrame:cb=>frames.push(cb)}}})};
  api.on = (name,fn) => {listeners.set(name,fn);};
  createHealthInstanceUi().register(api);
  frames.shift()();
  assert.match(renders[0], /恶性/);
  api.ruleset = pf1e;
  for (const event of ['state:import','health:change']) {
    listeners.get(event)();
    frames.shift()();
  }
  assert.equal(renders.length, 2);
  assert.match(renders[1], /非致命伤害/);
  assert.doesNotMatch(renders[1], /恶性|冲击/);
  listeners.get('app:destroy')();
});

test('template drawer excludes restricted siblings from counts, fields, selection and stale edits', async () => {
  const { api, tokens, operations } = fixture(pf1e);
  const source = await readFile(new URL('../src/marker/system.js', import.meta.url), 'utf8');
  const createMarkers = vm.runInNewContext(source.replace(/^import .*;\r?\n/gm, '')
    .replace('export function createLightweightMarkerSystem', 'function createLightweightMarkerSystem')
    + '\ncreateLightweightMarkerSystem;', {
    structuredClone, escapeHtml, isHealthRestricted, resolveStatusUiSnapshot: () => ({ statuses: [] }),
    L: { layerGroup: () => ({ addTo() { return this; }, clearLayers() {} }) },
  });
  const handlers = new Map();
  const listeners = new Map();
  const panel = { querySelector: () => null, addEventListener: (name, fn) => handlers.set(name, fn) };
  const container = {
    ownerDocument: { getElementById: () => ({}), querySelector: () => null },
    closest: () => null, addEventListener() {},
  };
  api.map = { getContainer: () => container, getPane: () => ({ style: {} }) };
  api.uiPanels = { get: () => panel };
  api.on = (name, fn) => { listeners.set(name, fn); };
  createMarkers().register(api);
  const dispatch = (event, selector, dataset = {}) => handlers.get(event)({
    target: { closest: key => key === selector ? { dataset, value: 6 } : null },
  });
  await dispatch('click', '[data-marker-actor-manage]', { markerActorManage: 'base' });
  await dispatch('click', '[data-marker-instance-select-all]');
  assert.match(panel.innerHTML, /实例 · 1/);
  assert.match(panel.innerHTML, /data-marker-instance-check value="owned" checked/);
  assert.doesNotMatch(panel.innerHTML, /data-marker-instance-row="(enemy|shared|band|vague)"/);
  tokens[0].audienceRestricted = true;
  listeners.get('token:property-change')({ detail: { fields: ['audienceRestricted'] } });
  assert.doesNotMatch(panel.innerHTML, /data-marker-instance-row|data-marker-instance-health/);
  await dispatch('change', '[data-marker-instance-health]', { tokenId: 'owned', markerInstanceHealth: 'current' });
  assert.deepEqual(operations, []);
});
