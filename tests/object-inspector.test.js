import assert from 'node:assert/strict';
import test from 'node:test';
import { describeObjectInspector, inspectorLocation } from '../src/ui/object-inspector.js';
import { installInspectorDesk, updateMoveAction } from '../src/ui/inspector-desk.js';

test('object inspector consumes health presentation and confirmed vision without mutating runtime data', () => {
  const token = Object.freeze({ id: 'one', elevationMeters: 2, movement: { mode: 'fly' } });
  const api = { health: { resolveToken: () => ({ current: 18, max: 24 }) },
    vision: { getSource: () => 'one', getVisibleRegion: () => ({ preciseRangeMeters: 40, vagueRangeMeters: 60 }) } };
  const result = describeObjectInspector(api, token, { partyId: 'party-default' });
  assert.equal(result.health.label, '18/24');
  assert.equal(result.health.segments[0].percent, 75);
  assert.deepEqual(result.properties, [['移动', '飞行'], ['高度', '2 m'], ['视野', '40 / 60 m'], ['队伍', '玩家队伍']]);
});

test('public actor summaries never resolve private health, movement or vision', () => {
  const api = new Proxy({}, { get() { throw new Error('Private runtime accessed'); } });
  const result = describeObjectInspector(api, { id: 'npc' }, { audienceRestricted: true });
  assert.deepEqual(result, { restricted: true, health: null, properties: [] });
  assert.deepEqual(describeObjectInspector(api, { audienceRestricted: true }, {}), result);
});

test('inspector identifies only small unambiguous districts and hides technical identifiers', () => {
  const token = { placement: 'map', x: 101, y: 98 };
  const map = { width: 1000, height: 800, viewpoints: [
    { name: 'City', bounds: [0, 0, 1000, 800] },
    { name: 'Market', bounds: [50, 50, 200, 200] },
  ] };
  assert.deepEqual(inspectorLocation(map, token, true), { name: 'Market', coordinates: 'x 101.0 · y 98.0' });
  assert.equal(inspectorLocation(map, { ...token, x: 850 }, false).name, '');
  map.viewpoints.push({ name: 'Gate', bounds: [90, 80, 150, 120] });
  assert.equal(inspectorLocation(map, token, true).name, '');
  assert.equal(inspectorLocation({}, token, true).coordinates, 'x 101.0 · y 98.0');
  const properties = describeObjectInspector({}, token, { partyId: 'west-market', type: 'pc' }).properties;
  assert.equal(properties.at(-1)[1], '玩家队伍');
});

test('private feature names and unknown feature references are not used as player labels', () => {
  const feature = { name: 'Temple', id: 'feature-secret' };
  const map = { features: [feature] };
  const token = { placement: 'feature', featureId: feature.id };
  assert.equal(inspectorLocation(map, token, true).name, 'Temple');
  feature.visibility = { mode: 'gm' };
  assert.equal(inspectorLocation(map, token, true).name, '建筑内');
  assert.equal(inspectorLocation(map, token, false).name, 'Temple');
  assert.equal(inspectorLocation({}, token, true).name, '建筑内');
});

test('mobile inspector preserves a focused size, steps down on Escape and resets for new targets and movement', () => {
  const events = new Map();
  let token = 'one', focus, closed = false;
  const node = () => ({
    dataset: {}, children: [], setAttribute(key, value) { this[key] = value; },
    focus() { focus = this; }, addEventListener(key, callback) { this[key] = callback; },
    append(child) { this.children.push(child); },
  });
  const handle = { click() { closed = true; } }, stack = {}, move = node();
  const sidebar = { ...node(), contains: () => true, prepend(control) { this.controls = control; },
    querySelector: key => ({ '.ui-sheet-handle': handle, '.panel-stack': stack, '[data-desk-move]': move })[key] };
  const documentNode = { ...node(), createElement: node, defaultView: { matchMedia: () => ({ matches: true }) },
    removeEventListener(key) { delete this[key]; } };
  const api = { map: {}, selection: { getPrimaryTokenId: () => token },
    on(key, callback) { events.set(key, callback); return () => events.delete(key); } };
  const shell = { classList: { contains: () => false } };
  installInspectorDesk(api, { shell, sidebar, documentNode });
  const [up, down] = sidebar.controls.children;
  const panel = value => events.get('ui:panel-change')({ detail: { panel: value } });
  const escape = () => documentNode.keydown({ key: 'Escape', target: up, preventDefault() {} });
  assert.equal(sidebar.dataset.deskSize, 'compact');
  up.click();
  assert.equal(sidebar.dataset.deskSize, 'half');
  up.click(); up.click();
  stack.scrollTop = 96;
  panel('current');
  assert.equal(sidebar.dataset.deskSize, 'full');
  assert.equal(stack.scrollTop, 96);
  escape();
  assert.equal(sidebar.dataset.deskSize, 'half');
  assert.equal(focus, up);
  token = 'two';
  panel('current');
  assert.equal(sidebar.dataset.deskSize, 'compact');
  assert.equal(stack.scrollTop, 0);
  panel('chat');
  assert.equal(sidebar.dataset.deskSize, 'half');
  down.click();
  assert.equal(sidebar.dataset.deskSize, 'compact');
  up.click();
  events.get('tool:change')({ detail: { tool: 'token-move' } });
  assert.equal(move['aria-label'], '取消移动');
  assert.equal(sidebar.dataset.deskSize, 'compact');
  updateMoveAction(move, false);
  assert.equal(move['aria-label'], '移动');
  escape();
  assert.equal(closed, true);
  events.get('app:destroy')();
  assert.equal(events.size, 0);
  assert.equal(documentNode.keydown, undefined);
});

test('minimal ruleset stays usable without health and does not reuse another token vision', () => {
  const api = { vision: { getSource: () => 'other', getVisibleRegion() { throw new Error('Wrong source'); } } };
  const result = describeObjectInspector(api, { id: 'one' }, {});
  assert.equal(result.health, null);
  assert.equal(result.properties[2][1], '未选为来源');
});

test('health segments preserve ruleset semantics, clamp layout and sanitize colors', () => {
  const api = { health: { resolveToken: () => ({ max: 20 }) }, ruleset: { health: { presentation: { describe: () => ({
    compactSummary: false, summary: '伤势 3 / 20', segments: [
      { value: 100, color: 'red;position:fixed' }, { value: 3, color: '#ae493e', label: '伤势' },
    ],
  }) } } } };
  const result = describeObjectInspector(api, { id: 'one', vision: { enabled: false } }, {});
  assert.equal(result.health.label, '伤势 3 / 20');
  assert.deepEqual(result.health.segments.map(item => item.percent), [100, 15]);
  assert.equal(result.health.segments[0].color, '#36966c');
  assert.equal(result.properties[2][1], '未启用');
});
