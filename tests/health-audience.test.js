import test from 'node:test';
import assert from 'node:assert/strict';
import { projectStateForAudience, targetedProjectionCollectionChanges } from '../src/vision/audience.js';
import { isImmutableVisionData } from '../src/vision/immutable-data.js';
import { applyDocumentChanges, createDocumentChanges } from '../src/documents/changes.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';

const map = { id: 'map', version: '1', width: 1000, height: 1000, metersPerUnit: 1, features: [] };
const vision = { describe: () => ({ preciseRangeMeters: 60, vagueRangeMeters: 120, senses: {} }) };
const ruleset = { vision, actor: { derive: actor => actor.system } };
const world = state => state.preferences.worldV2;
const scene = state => world(state).scenes[0];
const token = (state, id = 'enemy') => scene(state).tokens.find(t => t.id === id);
const actor = (state, id = 'foe') => world(state).actors.find(a => a.id === id);
const opaque = (kind, id) => `opaque-${kind}-${id}`;
function viewer(flag, extra = {}) {
  return {
    role: 'player', userId: 'player', visionSourceTokenId: 'source',
    user: { ownership: { hero: 'owner' }, ...(flag === undefined ? {} : { canSeeMonsterHealth: flag }), ...extra },
    ruleset, mapPackage: map, mapMetrics: { metersPerUnit: 1 }, trustedProjection: true,
    isCanonicalData: isImmutableVisionData, opaqueIdFor: opaque, lookupOpaqueId: opaque,
  };
}
function fixture() {
  const actors = ['hero', 'ally', 'pet'].map(id => ({
    id, name: id, partyId: 'group', type: id === 'pet' ? 'summon' : 'pc', effects: [],
    system: { health: { current: 8, max: 12 } },
  }));
  actors.push({ id: 'foe', name: 'foe', type: 'monster', effects: [], system: {
    health: { current: 6947, max: 8912, temp: 375, nonlethal: 512, wounds: { lethal: 427 } }, secret: 'private-sheet',
  } });
  const make = (id, actorId, x, extra = {}) => ({
    id, actorId, actorLink: true, actorDelta: null, x, y: 10, placement: 'map', elevationMeters: 0,
    diameterMeters: 1, effects: [], controllerUserIds: [], visibility: { mode: 'public', userIds: [] },
    vision: { enabled: true }, ...extra,
  });
  const delta = { system: { health: { current: 1347 } }, effects: [] };
  const tokens = [make('source', 'hero', 10), make('friend', 'ally', 30), make('summon', 'pet', 25),
    make('enemy', 'foe', 20, { actorLink: false, actorDelta: delta }), make('haze', 'foe', 100),
    make('far', 'foe', 200), make('private', 'foe', 12, { visibility: { mode: 'gm', userIds: [] } })];
  return { preferences: {
    worldV2: { id: 'world', activeSceneId: 's', actors, statusDefinitions: [], journals: [],
      scenes: [{ id: 's', mapPackage: { id: 'map', version: '1' }, tokens, settings: { lighting: 'normal' },
        markers: [], attackAreas: [], sceneEvents: [], featureStates: {},
        templateBaseline: { tokens: [{ id: 'enemy', actorDeltaHash: JSON.stringify(delta) }] } }] },
    chatSystem: { messages: [
      { id: 'combat', text: '1347 / 8912', data: { targets: [{ tokenId: 'enemy', afterHealth: '1347 / 8912' }] } },
      { id: 'template', text: '6947', data: { actorId: 'foe' } },
    ] },
  } };
}
function freeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(freeze);
  return Object.freeze(value);
}
function move(state, id, x) {
  const tokens = scene(state).tokens.map(t => t.id === id ? { ...t, x } : t);
  return freeze({ ...state, preferences: { ...state.preferences, worldV2: { ...world(state),
    scenes: [{ ...scene(state), tokens }] } } });
}

test('monster health is opt-in per viewer and does not grant Actor, combat log, baseline or hidden Token access', () => {
  const source = freeze(fixture());
  for (const flag of [undefined, false, 'true', 1, true]) {
    const p = projectStateForAudience(source, viewer(flag));
    const enemy = token(p);
    assert.equal(enemy.publicHealthBand, '重伤');
    assert.equal(enemy.audienceRestricted, true);
    assert.deepEqual(enemy.actorDelta, { system: {}, effects: [] });
    assert.deepEqual(actor(p).system, {});
    assert.deepEqual(p.preferences.chatSystem.messages, []);
    assert.equal(scene(p).templateBaseline, undefined);
    assert.deepEqual(p.preferences.entitySystem.tokens, scene(p).tokens);
    assert.deepEqual(p.preferences.entitySystem.actors, world(p).actors);
    assert.doesNotMatch(JSON.stringify(p), /private-sheet|6947|nonlethal|wounds|actorDeltaHash/);
    if (flag === true) assert.deepEqual(enemy.visibleHealth, { current: 1347, max: 8912 });
    else assert.doesNotMatch(JSON.stringify(p), /visibleHealth|1347|8912/);
    const vague = token(p, opaque('token', 'haze'));
    assert.equal(vague.audienceVisibility, 'vague');
    assert.equal(vague.visibleHealth, undefined);
    assert.equal(vague.publicHealthBand, undefined);
    assert.equal(token(p, 'far'), undefined);
    assert.equal(token(p, 'private'), undefined);
    for (const id of ['hero', 'ally', 'pet']) assert.deepEqual(actor(p, id), actor(source, id));
  }
  const gm = projectStateForAudience(source, { role: 'gm' });
  assert.deepEqual(scene(gm).templateBaseline, scene(source).templateBaseline);
  assert.deepEqual(actor(gm), actor(source));
  assert.equal(token(gm).visibleHealth, undefined);
});

test('movement reuses only the same health permission, removes a revoked pair and masks a newly vague enemy', () => {
  let before = freeze(fixture());
  const context = viewer(false);
  let prior = projectStateForAudience(before, context);
  for (const [allowed, id, x, fast] of [
    [true, 'friend', 31, false], [true, 'enemy', 21, true], [false, 'friend', 32, false],
    [false, 'enemy', 22, true], [true, 'friend', 33, false], [true, 'enemy', 95, false],
    [true, 'enemy', 200, false], [true, 'enemy', 25, false],
  ]) {
    context.user.canSeeMonsterHealth = allowed;
    const next = move(before, id, x);
    const projected = projectStateForAudience(next, { ...context,
      movementCache: { beforeState: before, previousProjection: prior, tokenIds: new Set([id]) } });
    assert.deepEqual(projected, projectStateForAudience(next, context));
    assert.equal(Boolean(targetedProjectionCollectionChanges(prior, projected)), fast);
    const changes = createDocumentChanges(prior, projected);
    const applied = applyDocumentChanges(prior, changes);
    assert.deepEqual(scene(applied).tokens, scene(projected).tokens);
    if (!allowed || token(next).x > 70) assert.doesNotMatch(JSON.stringify(projected), /visibleHealth|1347|8912/);
    else assert.deepEqual(token(projected).visibleHealth, { current: 1347, max: 8912 });
    before = next;
    prior = projected;
  }
});

test('observer access cannot recover hostile health from the template, while unrelated grants are preserved', () => {
  const observer = viewer(true, { ownership: { hero: 'owner', foe: 'observer' } });
  const state = fixture();
  const check = restricted => {
    const p = projectStateForAudience(state, observer);
    if (restricted) {
      assert.equal(actor(p).audienceRestricted, true);
      assert.deepEqual(actor(p).system, {});
      assert.deepEqual(p.preferences.chatSystem.messages, []);
      assert.doesNotMatch(JSON.stringify(p), /private-sheet|nonlethal|wounds/);
      if (!observer.user.canSeeMonsterHealth) assert.doesNotMatch(JSON.stringify(p), /6947|8912|1347/);
    } else assert.deepEqual(actor(p), actor(state));
    return token(p);
  };
  assert.deepEqual(check(true).visibleHealth, { current: 1347, max: 8912 });
  observer.user.canSeeMonsterHealth = false;
  assert.equal(check(true).visibleHealth, undefined);
  observer.user.canSeeMonsterHealth = true;
  for (const x of [95, 200]) {
    token(state).x = x;
    for (const granted of [false, true]) {
      observer.user.canSeeMonsterHealth = granted;
      assert.equal(check(true), undefined);
    }
  }
  token(state).x = 20;
  actor(state).type = 'npc';
  for (const disposition of ['neutral', 'friendly']) {
    actor(state).disposition = disposition;
    assert.equal(check(false).visibleHealth, undefined);
    token(state).disposition = 'hostile';
    assert.deepEqual(check(false).visibleHealth, { current: 1347, max: 8912 });
    Object.assign(token(state), { actorLink: true, actorDelta: null });
    assert.deepEqual(check(true).visibleHealth, { current: 6947, max: 8912 });
    observer.user.canSeeMonsterHealth = false;
    assert.equal(check(true).visibleHealth, undefined);
    observer.user.canSeeMonsterHealth = true;
    token(state).x = 95;
    assert.equal(check(false), undefined);
    token(state).x = 200;
    assert.equal(check(false), undefined);
    Object.assign(token(state), token(fixture()));
    delete token(state).disposition;
  }
  actor(state).disposition = 'hostile';
  token(state).controllerUserIds = ['player'];
  assert.deepEqual(check(false), token(state));
});

test('PF1e synthetic damage and Infinite Horror wounds use authoritative thresholds without transferring the ruleset fields', () => {
  const state = fixture();
  const goblin = pf.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'foe' });
  goblin.system.health.max = 40;
  goblin.system.runtime.health = pf.health.createRuntime({ max: 40, current: 40 });
  Object.assign(actor(state), goblin);
  const project = rule => token(projectStateForAudience(state, { ...viewer(true), ruleset: { ...rule, vision } }));
  for (const [current, band] of [[21, '轻伤'], [20, '重伤'], [5, '重伤'], [4, '濒死'], [0, '濒死'], [-1, '濒死'], [-20, '倒地']]) {
    token(state).actorDelta = { system: { runtime: { health: { current } } } };
    const visible = project(pf);
    assert.equal(visible.publicHealthBand, band);
    assert.deepEqual(visible.visibleHealth, { current, max: 40 });
  }
  assert.equal(goblin.system.runtime.health.current, 40);
  const creature = ih.actor.createDefault({ id: 'foe' });
  creature.system.forms[0].healthBase.baseMax = 40;
  creature.system.runtime.health = { mode: 'wound-track', wounds: { bashing: 11, lethal: 15, aggravated: 10 } };
  Object.assign(actor(state), creature, { type: 'monster', disposition: 'hostile' });
  Object.assign(token(state), { actorLink: true, actorDelta: null });
  const visible = project(ih);
  assert.equal(visible.publicHealthBand, '濒死');
  assert.deepEqual(visible.visibleHealth, { current: 4, max: 40 });
  assert.doesNotMatch(JSON.stringify(visible), /wounds|lethal|bashing|aggravated|calculation/);
});
