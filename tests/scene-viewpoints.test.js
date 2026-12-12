import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cityViewpoints } from '../maps/lanzhou/viewpoints.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { createViewpointNavigation } from '../src/scene/viewpoints.js';

const place = { id: 'center', name: 'Town square', bounds: [300, 100, 700, 400] };
const minimal = createMinimalReferencePackage();
const archive = viewpoints => inspectMapArchive(buildMapArchive({ data: { ...minimal, viewpoints } }));

test('Lanzhou camera presets frame the corresponding district landmarks', () => {
  const city = JSON.parse(readFileSync(new URL('../maps/lanzhou/runtime.json', import.meta.url), 'utf8'));
  const landmarks = {
    market: 'market-shop-02', 'gate-north': 'gate-north', 'gate-east': 'gate-east',
    'gate-south': 'gate-south', 'gate-west': 'gate-west', yamen: 'yamen-main-hall',
    temple: 'chenghuang-temple-compound', barracks: 'barracks-03', granary: 'granary-06',
    stable: 'stable-01', workshop: 'workshop-04', residences: 'residence-15',
    bridge: 'yellow-river-pontoon-bridge', fields: 'field-west-river', jincheng: 'jincheng-gatehouse',
  };
  const views = prepareMapPackage({ ...city, svg: '<svg/>', viewpoints: cityViewpoints }).viewpoints;
  assert.ok(views.length >= 18);
  assert.equal(new Set(views.map(item => item.name)).size, views.length);
  assert.deepEqual(views.find(item => item.id === 'city').bounds, city.initialView);
  for (const [key, landmark] of Object.entries(landmarks)) {
    const [x0, y0, x1, y1] = views.find(item => item.id === key).bounds;
    const [x, y] = city.features.find(feature => feature.id === landmark).center;
    assert.ok(x0 < x && x < x1 && y0 < y && y < y1, key);
  }
  assert.ok(views.find(item => item.id === 'north-bank').bounds[3] < 1100);
  assert.ok(views.find(item => item.id === 'mountains').bounds[1] > 3500);
});

test('archive viewpoint data is optional, bounded and isolated from source arrays', () => {
  assert.equal(Object.hasOwn(archive().data, 'viewpoints'), false);
  const entries = Array.from({ length: 32 }, (_, n) => ({ ...place, id: 'camera-' + n, bounds: [0, 0, 1000, 800] }));
  const { data, svg } = archive(entries);
  assert.deepEqual(data.viewpoints, entries);
  const prepared = prepareMapPackage({ ...data, svg });
  data.viewpoints[0].bounds[0] = 250;
  assert.equal(prepared.viewpoints[0].bounds[0], 0);
  assert.throws(() => prepared.viewpoints[0].bounds.push(1), TypeError);
  assert.throws(() => archive([...entries, place]), {code: 'map_viewpoints_invalid'});
});

test('map archive rejects invalid, duplicate and out-of-map viewpoints', () => {
  const invalid = {code:'map_viewpoints_invalid'};
  for (const list of [null, false, {}, [], [null], [place, place], [{...place,id:'no spaces'}],
    [{...place,id:'a'.repeat(65)}], [{...place,name:'  '}], [{...place,name:'\nName'}]]) {
    assert.throws(() => archive(list), invalid);
  }
  for (const bounds of [[1,2,3], [1,2,3,4,5], [4,2,3,4], [0,2,8,2], [0,0,1001,800],
    [-1,0,300,200], [0,-1,1000,800], [0,0,1000,801], [0,0,'30',40], [0,0,Infinity,100]]) {
    assert.throws(() => archive([{...place, bounds}]), invalid);
  }
});

test('street lane and stops are optional and stop indices reference distinct route points', () => {
  const path = 'assets/walk.webp';
  const points = Array.from({length:10}, (_, x) => [x, x]);
  const check = extra => buildMapArchive({
    data: { ...minimal, ambience: { sprites: Array(8).fill(path), routes: [{ points, people:1, carts:0, ...extra }] } },
    assets: new Map([[path, Buffer.from('local')]]),
  });
  for (const extra of [{}, {lane:0}, {lane:1.25,stops:[]}, {lane:3,stops:[0,1,2,3,4,5,6,9]}]) {
    assert.doesNotThrow(() => check(extra));
  }
  for (const lane of [-.1, 3.01, '1', null, Infinity]) {
    assert.throws(() => check({lane}), {code:'map_ambience_invalid'});
  }
  for (const stops of [null, {}, 2, [-1], [1.1], [10], ['0'], [0,0], [1,2,3,4,5,6,7,8,9]]) {
    assert.throws(() => check({stops}), {code:'map_ambience_invalid'});
  }
});

function fixture() {
  const calls = [];
  const status = { connected:true, session:{role:'gm', identityStatus:'active'}, revision:9 };
  const api = {
    mapPackage: { ...minimal, viewpoints: [place] },
    multiplayer: { getConnectionState: () => status },
    world: { isSceneTransitionPending: () => false },
    map: {
      getCenter: () => ({ lat: 455.25, lng: 56.5 }),
      getZoom: () => 1.5,
      fitBounds: (...args) => calls.push(['fitBounds', ...args]),
      setView: (...args) => calls.push(['setView', ...args]),
    },
  };
  return { api, status, calls, views:createViewpointNavigation(api) };
}

test('GM jumps only move the local camera; return restores exact previous center and zoom once', () => {
  const { views, calls, status } = fixture();
  assert.equal(views.jump('unknown'), false);
  assert.equal(views.canReturn, false);
  assert.equal(views.jump('center'), true);
  assert.equal(views.canReturn, true);
  assert.equal(views.back(), true);
  assert.equal(views.back(), false);
  assert.deepEqual(calls, [
    ['fitBounds', [{ lat:400, lng:300 }, { lat:700, lng:700 }], { padding:[24,24], animate:false }],
    ['setView', [455.25,56.5], 1.5, {animate:false}],
  ]);
  assert.equal(status.revision, 9);
});

test('viewpoint actions recheck the active GM session and clear history across reconnects or Scene changes', () => {
  for (const revoke of [
    ({api}) => { delete api.mapPackage.viewpoints; },
    ({status}) => { status.session.role = 'player'; },
    ({status}) => { status.session = null; },
    ({status}) => { status.session.identityStatus = 'pending'; },
    ({status}) => { status.connected = false; },
    ({api}) => { api.world.isSceneTransitionPending = () => true; },
  ]) {
    const value = fixture();
    assert.ok(value.views.jump('center'));
    revoke(value);
    assert.equal(value.views.back(), false);
    assert.equal(value.views.jump('center'), false);
    assert.deepEqual(value.views.list(), []);
    value.status.connected = true;
    assert.equal(value.views.canReturn, false);
    assert.equal(value.calls.length, 1);
  }
  const {views} = fixture();
  assert.ok(views.jump('center'));
  views.reset();
  assert.equal(views.back(), false);
});
