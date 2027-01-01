import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldSystem } from '../src/world/system.js';
import { createTokenRuntimeSystem } from '../src/token/system.js';
import { WORLD_STATE_KEY, activeWorldScene } from '../src/world/model.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';

const mapPackage = { id: 'test-map', version: '1.0.0', title: '测试地图', width: 100, height: 100,
  features: [{ id: 'building-a', enterable: true, entrance: [22.5, 21.5], center: [25, 25] }], metersPerUnit: 1 };

function actor() {
  return {
    id: 'actor-1',
    name: '角色',
    system: {
      schemaVersion: 3,
      currentFormId: 'form-1',
      forms: [{
        id: 'form-1',
        name: '默认形态',
        avatarDataUrl: null,
        identity: { name: '角色' },
        description: {},
        healthBase: { baseMax: 10 },
        resourceBases: {},
        attributes: [],
        checks: { skills: [], saves: [] },
        badStatuses: [],
        combat: { attacks: [], defenses: [] },
        tokenAppearance: { color: '#3d9b63', scale: 1 },
        source: { type: 'manual' },
      }],
      runtime: {
        resources: {},
        customResources: [],
        attributeAdjustments: {},
        badStatuses: {},
        health: {
          mode: 'simple',
          maxOverride: null,
          current: 10,
          wounds: { bashing: 0, lethal: 0, aggravated: 0 },
        },
      },
    },
    effects: [],
  };
}

function state() {
  return {
    saveVersion: 2, mapId: 'test-map', mapVersion: '1.0.0',
    markers: [], attackAreas: [], sceneEvents: [],
    preferences: {
      gridVisible: true,
      entitySystem: { schemaVersion: 3, statusDefinitions: [], actors: [actor()], tokens: [] },
    },
  };
}

function apiFixture() {
  let current = state();
  const events = [];
  const api = {
    mapPackage,
    ruleset: infiniteHorrorRuleset,
    getState() { return structuredClone(current); },
    commitState(next, options = {}) { current = structuredClone(next); events.push(['commit', options.source, options.reason]); return true; },
    importState(next, ...args) { current = structuredClone(next); events.push(['import', ...args]); return true; },
    emit(type, detail) { events.push([type, detail]); },
  };
  createWorldSystem().register(api);
  createTokenRuntimeSystem().register(api);
  return { api, events, current: () => structuredClone(current) };
}

function assertNoCharacterProjection(current) {
  assert.equal(Object.hasOwn(current, 'characters'), false);
}

test('TokenSystem creates only a canonical Scene Token', async () => {
  const fixture = apiFixture();
  const token = await fixture.api.tokens.create({ actorId: 'actor-1', id: 'token-instance-1', x: 12.5, y: 13.5 });
  assert.equal(token.id, 'token-instance-1');
  assert.equal(token.actorId, 'actor-1');
  const current = fixture.current();
  const world = current.preferences[WORLD_STATE_KEY];
  assert.equal(activeWorldScene(world).tokens[0].x, 12.5);
  assertNoCharacterProjection(current);
  assert.equal(current.preferences.entitySystem.tokens[0].id, 'token-instance-1');
  assert.equal(current.preferences.entitySystem.tokens[0].characterId, undefined);
});

test('TokenSystem supports multiple Token instances for the same Actor without Character documents', async () => {
  const fixture = apiFixture();
  await fixture.api.tokens.create({ actorId: 'actor-1', id: 'token-one', x: 1, y: 1 });
  await fixture.api.tokens.create({ actorId: 'actor-1', id: 'token-two', x: 2, y: 2 });
  const points=fixture.api.tokens.mapPositions();
  assert.deepEqual(points,[{id:'token-one',x:1,y:1},{id:'token-two',x:2,y:2}]);
  points[0].x=999;
  assert.equal(fixture.api.tokens.get('token-one').x,1);
  assert.deepEqual(fixture.api.tokens.list().map(token => token.id), ['token-one', 'token-two']);
  assert.deepEqual(fixture.api.tokens.list().map(token => token.actorId), ['actor-1', 'actor-1']);
  assertNoCharacterProjection(fixture.current());
});

test('TokenSystem indexes a large Scene without cloning World per Token read', () => {
  const tokens = Array.from({ length: 500 }, (_, index) => ({
    id: `token-${index}`, actorId: 'actor-1', actorLink: true, x: index, y: 0,
  }));
  const world = {
    schemaVersion: 4,
    activeSceneId: 'scene-1',
    actors: [actor()],
    scenes: [{ id: 'scene-1', tokens }],
  };
  let worldReads = 0;
  const listeners = new Map();
  const api = {
    ruleset: infiniteHorrorRuleset,
    world: {
      get() { worldReads += 1; return structuredClone(world); },
      async commit() {},
    },
    on(type, listener) { listeners.set(type, listener); return () => listeners.delete(type); },
    emit() {},
  };

  createTokenRuntimeSystem().register(api);
  assert.equal(worldReads, 1);
  assert.equal(api.tokens.list().length, 500);
  for (const token of tokens) assert.equal(api.tokens.get(token.id).id, token.id);
  assert.equal(api.tokens.getActor('actor-1').id, 'actor-1');
  assert.equal(worldReads, 1);
});

test('TokenSystem reuses base normalization only in the current read model and always isolates public results', () => {
  const raw = actor();
  const tokens = ['a','b','c'].map(id => ({ id, actorId: raw.id, actorLink: id !== 'c' }));
  const world = { activeSceneId:'room', actors:[raw], scenes:[{id:'room', tokens}] };
  const events = new Map();
  let calls = 0;
  const rules = infiniteHorrorRuleset.actor;
  const ruleset = { ...infiniteHorrorRuleset, actor:{ ...rules, normalizeSystem(...args) {
    calls++;
    return rules.normalizeSystem(...args);
  } } };
  const api = { ruleset, world:{ get:()=>world, commit() {} }, documents:{get:()=>raw},
    on:(type,fn)=>events.set(type,fn) };
  createTokenRuntimeSystem().register(api);
  const first = api.tokens.resolveActor('a');
  first.actor.name = 'edited';
  first.baseActor.system.forms[0].name = 'edited';
  first.token.actorLink = false;
  const second = api.tokens.resolveActor('b');
  assert.equal(calls,1);
  assert.equal(second.actor.name,raw.name);
  assert.notEqual(second.baseActor.system.forms[0].name,'edited');
  assert.equal(api.tokens.resolveActor('a').actorLink,true);
  const synthetic = api.tokens.resolveActor('c');
  assert.equal(synthetic.synthetic,true);
  assert.notEqual(synthetic.baseActor,synthetic.actor);
  assert.equal(calls,2,'synthetic context has its own normalization');
  raw.name='更新后';
  events.get('document:update')({detail:{document:{type:'Actor',id:raw.id}}});
  assert.equal(api.tokens.resolveActor('a').actor.name,'更新后');
  assert.equal(calls,3);
  api.ruleset={...ruleset};
  api.tokens.resolveActor('a');
  assert.equal(calls,4);
  events.get('state:import')({});
  api.tokens.resolveActor('a');
  assert.equal(calls,5);
  events.get('document:delete')({detail:{action:'delete',document:{type:'Actor',id:raw.id}}});
  assert.throws(()=>api.tokens.resolveActor('a'),/missing Actor/);
});

test('TokenSystem move and feature placement update canonical World placement', async () => {
  const fixture = apiFixture();
  await fixture.api.tokens.create({ actorId: 'actor-1', id: 'token-one', x: 1, y: 1 });
  await fixture.api.tokens.move('token-one', { x: 20.5, y: 21.5 });
  let canonical = fixture.api.tokens.get('token-one');
  assert.deepEqual({ placement: canonical.placement, x: canonical.x, y: canonical.y }, { placement: 'map', x: 20.5, y: 21.5 });

  await fixture.api.tokens.placeInFeature('token-one', 'building-a');
  canonical = fixture.api.tokens.get('token-one');
  assert.equal(canonical.placement, 'feature');
  assert.equal(canonical.featureId, 'building-a');
  assert.equal(canonical.x, null);
  assert.equal(canonical.y, null);
  assertNoCharacterProjection(fixture.current());
});

test('TokenSystem preserves actorLink/actorDelta and deletes canonical state only', async () => {
  const fixture = apiFixture();
  await fixture.api.tokens.create({
    actorId: 'actor-1',
    id: 'npc-one',
    actorLink: false,
    actorDelta: { system: { runtime: { health: { current: 5 } } } },
  });
  await fixture.api.tokens.update('npc-one', {
    visibility: { mode: 'gm', userIds: [] }, elevationMeters: 15,
  });
  const token = fixture.api.tokens.get('npc-one');
  assert.equal(token.actorLink, false);
  assert.equal(token.actorDelta.system.runtime.health.current, 5);
  assert.equal(token.actorDelta.system.runtime.resources?.hp, undefined);
  assert.equal(Object.hasOwn(token.actorDelta, 'runtime'), false);
  assert.equal(token.visibility.mode, 'gm');
  assert.equal(token.elevationMeters, 15);

  await fixture.api.tokens.remove('npc-one');
  assert.equal(fixture.api.tokens.get('npc-one'), null);
  assertNoCharacterProjection(fixture.current());
  assert.equal(fixture.current().preferences.entitySystem.tokens.length, 0);
});

test('WorldSystem import wrapper preserves extra import arguments', () => {
  const fixture = apiFixture();
  fixture.api.importState(fixture.api.getState(), false, 'remote-snapshot');
  const importEvent = fixture.events.find(event => event[0] === 'import');
  assert.deepEqual(importEvent, ['import', false, 'remote-snapshot']);
});
