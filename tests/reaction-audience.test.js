import test from 'node:test';
import assert from 'node:assert/strict';
import { canObserveCast, projectStateForAudience, targetedProjectionCollectionChanges } from '../src/vision/audience.js';
import { isImmutableVisionData } from '../src/vision/immutable-data.js';
import { createDocumentChanges, applyDocumentChanges } from '../src/documents/changes.js';

const mapPackage = { id: 'map', version: '1', width: 500, height: 500, metersPerUnit: 1, features: [] };
const ruleset = { vision: { describe: () => ({ preciseRangeMeters: 40, vagueRangeMeters: 80, senses: {} }) } };
const world = state => state.preferences.worldV2;
const scene = state => world(state).scenes[0];
const messages = state => state.preferences.chatSystem.messages;
const data = state => messages(state)[0].data;
const opaque = (kind, id) => kind + '-' + id;
const viewer = id => ({
  role: 'player', userId: 'user-' + id, user: { ownership: { [id]: 'owner' } }, visionSourceTokenId: 't-' + id,
  mapPackage, mapMetrics: { metersPerUnit: 1 }, ruleset, trustedProjection: true,
  isCanonicalData: isImmutableVisionData, opaqueIdFor: opaque, lookupOpaqueId: opaque,
});
const project = (state, id = 'hero') => projectStateForAudience(state, viewer(id));
function fixture(trigger = 'spell') {
  const actors = ['hero', 'ally', 'spectator', 'caster'].map(id => ({
    id, name: id, type: 'pc', partyId: id === 'caster' ? 'other' : 'team', effects: [], system: {},
  }));
  const tokens = actors.map(({ id }, index) => ({
    id: 't-' + id, actorId: id, actorLink: true, x: 10 + index * 5, y: 10, placement: 'map', hidden: false,
    vision: { enabled: true }, effects: [], visibility: { mode: 'public', userIds: [] }, controllerUserIds: [],
  }));
  const reactionCards = ['hero', 'ally'].map(actorId => ({
    id: 'card-' + actorId, actorId, rulesetId: 'pf1e', sourceKey: 'source-' + actorId, trigger,
    resourceCost: { resourceId: 'mana', amount: 1, hidden: 'SECRET' }, identifyDC: 12, counterDC: 13,
    secret: 'SECRET',
  }));
  const entries = reactionCards.map(({ actorId, id }) => ({
    tokenId: 't-' + actorId, actorId, actorLink: true, cardIds: [id], status: 'waiting',
    cards: [{ full: 'SECRET' }], defenseBasis: { rolled: 'SECRET' }, secret: 'SECRET',
  }));
  return { preferences: {
    worldV2: { id: 'world', activeSceneId: 's', actors, journals: [], statusDefinitions: [], settings: { reactionCards },
      scenes: [{ id: 's', tokens, markers: [], attackAreas: [], featureStates: {}, sceneEvents: [], settings: { lighting: 'normal' } }] },
    chatSystem: { schemaVersion: 1, messages: [{
      id: 'chat', channel: 'scene', sceneId: 's', type: 'combat', createdAt: '2026-10-01T00:00:00Z',
      text: '敌方施放焰雨', sender: { id: 'caster', name: 'SECRET' },
      data: { kind: 'action-resolution', resolutionId: 'resolution', sceneId: 's', status: 'pending',
        action: { name: '焰雨', description: '火焰伤害' }, caster: { actorId: 'caster', tokenId: 't-caster' },
        targets: [{ tokenId: 't-hero', attackChecks: [{ total: 23 }] }],
        pendingCastStatuses: [{ label: '火焰伤害' }], undoSnapshot: { secret: 'SECRET' },
        reactionWindow: { trigger, entries } },
    }] },
  } };
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test('a controlled defender gets only their own prompt and cards even when allies share character data', () => {
  const state = freeze(fixture());
  const defender = project(state);
  assert.deepEqual(world(defender).settings.reactionCards, [{
    id: 'card-hero', actorId: 'hero', rulesetId: 'pf1e', sourceKey: 'source-hero', trigger: 'spell',
    resourceCost: { resourceId: 'mana', amount: 1 }, identifyDC: 12, counterDC: 13,
  }]);
  assert.deepEqual(data(defender), {
    kind: 'reaction-prompt', resolutionId: 'resolution', sceneId: 's', status: 'pending',
    reactionWindow: { trigger: 'spell', closed: false, countered: false, entries: [
      { tokenId: 't-hero', actorId: 'hero', actorLink: true, cardIds: ['card-hero'], status: 'waiting' },
    ] },
  });
  assert.equal(messages(defender)[0].type, 'combat');
  assert.doesNotMatch(JSON.stringify(defender), /SECRET|焰雨|火焰伤害|attackChecks|card-ally/);
  const bystander = project(state, 'spectator');
  assert.deepEqual(messages(bystander), []);
  assert.deepEqual(world(bystander).settings.reactionCards, []);
  const gm = projectStateForAudience(state, { role: 'gm' });
  assert.deepEqual(messages(gm), messages(state));
  assert.deepEqual(world(gm).settings, world(state).settings);
});

test('identification, failure, blind counter and closing stay private across chat updates and replay', () => {
  const state = fixture();
  const prior = project(state);
  const [hero, ally] = data(state).reactionWindow.entries;
  const check = { name: '辨识', formula: '1d20+3', total: 8, dc: 12, success: false };
  hero.identification = { ...check, notes: 'SECRET' };
  ally.identification = { ...check, total: 19, success: true };
  hero.identifiedSpell = ally.identifiedSpell = { name: '焰雨', description: '火焰伤害', id: 'SECRET' };
  const failed = project(state);
  const updates = createDocumentChanges(prior, failed);
  assert.doesNotMatch(JSON.stringify(updates), /SECRET|焰雨|火焰伤害/);
  assert.deepEqual(messages(applyDocumentChanges(prior, updates)), messages(failed));
  assert.deepEqual(data(failed).reactionWindow.entries[0].identification, check);
  assert.equal(data(failed).reactionWindow.entries[0].identifiedSpell, undefined);
  const known = data(project(state, 'ally')).reactionWindow.entries[0];
  assert.deepEqual(known.identifiedSpell, { name: '焰雨', description: '火焰伤害' });
  assert.doesNotMatch(JSON.stringify(known), /SECRET|card-hero/);
  hero.status = 'used';
  hero.counterCheck = { ...check, name: '反制', total: 18, success: true, source: 'SECRET' };
  hero.resourceConsumed = { label: '魔力', amount: 1, beforeCurrent: 976, source: 'SECRET' };
  data(state).status = 'dismissed';
  Object.assign(data(state).reactionWindow, { closed: true, countered: true });
  const closed = project(state);
  assert.equal(data(closed).reactionWindow.countered, true);
  assert.equal(data(closed).reactionWindow.closed, true);
  assert.deepEqual(data(closed).reactionWindow.entries[0].resourceConsumed, { label: '魔力', amount: 1 });
  assert.equal(data(closed).reactionWindow.entries[0].counterCheck.total, 18);
  assert.doesNotMatch(JSON.stringify(closed), /SECRET|焰雨|火焰伤害|976/);
  assert.deepEqual(messages(project(state, 'spectator')), []);
});

test('caster keeps an otherwise visible receipt without defender private fields or deferred definitions', () => {
  const state = fixture();
  world(state).actors.at(-1).partyId = 'team';
  const receipt = data(project(state, 'caster'));
  assert.equal(receipt.kind, 'action-resolution');
  assert.equal(receipt.action.name, '焰雨');
  assert.equal(receipt.reactionWindow, undefined);
  assert.equal(receipt.pendingCastStatuses, undefined);
  assert.equal(receipt.undoSnapshot, undefined);
  assert.deepEqual(messages(project(state, 'spectator')), []);
  data(state).status = 'applied';
  data(state).reactionWindow.closed = true;
  assert.deepEqual(messages(project(state, 'spectator')), []);
  delete data(state).reactionWindow;
  assert.equal(data(project(state, 'caster')).pendingCastStatuses, undefined);
});

test('pending attack prompts honor control, scene routing and the original actor binding', () => {
  const state = fixture('attack');
  const message = messages(state)[0];
  delete message.channel;
  delete message.sceneId;
  world(state).sceneRouting = { homeSceneId: 's', groups: [
    { id: 'g', name: 'team', sceneId: 's', userIds: ['user-hero'], tokenIds: ['t-hero'] },
  ] };
  const pending = project(state);
  assert.equal(data(pending).reactionWindow.trigger, 'attack');
  assert.doesNotMatch(JSON.stringify(pending), /SECRET|attackChecks|targets|焰雨/);
  const revoked = viewer('hero');
  revoked.user.ownership.hero = 'observer';
  assert.deepEqual(messages(projectStateForAudience(state, revoked)), []);
  assert.deepEqual(world(projectStateForAudience(state, revoked)).settings.reactionCards, []);
  const original = scene(state).tokens[0];
  original.actorLink = false;
  assert.deepEqual(messages(project(state)), []);
  original.actorLink = true;
  original.hidden = true;
  assert.deepEqual(messages(project(state)), []);
  original.hidden = false;
  data(state).sceneId = 'other';
  assert.deepEqual(messages(project(state)), []);
});

test('movement fast path never restores the unfiltered roster or the original combat record', () => {
  const state = freeze(fixture());
  const prior = project(state);
  const tokens = scene(state).tokens.map(token => token.id === 't-caster' ? { ...token, x: 24 } : token);
  const next = freeze({ preferences: { ...state.preferences,
    worldV2: { ...world(state), scenes: [{ ...scene(state), tokens }] } } });
  const moved = projectStateForAudience(next, { ...viewer('hero'), movementCache: {
    beforeState: state, previousProjection: prior, tokenIds: new Set(['t-caster']),
  } });
  assert.ok(targetedProjectionCollectionChanges(prior, moved));
  assert.deepEqual(moved, project(next));
  assert.doesNotMatch(JSON.stringify(moved), /SECRET|焰雨|card-ally/);
});

test('only the caster gets a neutral forced-turn receipt if the real report cannot be shown', () => {
  const state = fixture('attack');
  const record = messages(state)[0];
  delete record.channel;
  delete record.sceneId;
  const turnAction = { forced: true, label: '标准动作', warning: '本轮没有可用的标准动作' };
  record.data.turnAction = { ...turnAction, tokenId: 't-caster', slots: ['standard'], extra: 'SECRET' };
  const expected = { kind: 'turn-receipt', sceneId: 's', resolutionId: 'resolution', status: 'pending', turnAction };
  const waiting = project(state, 'caster');
  assert.equal(messages(waiting).length, 1);
  assert.deepEqual(data(waiting), expected);
  assert.equal(messages(waiting)[0].text, '强制执行 · 本轮没有可用的标准动作 · 待结算');
  assert.doesNotMatch(JSON.stringify(messages(waiting)), /SECRET|焰雨|t-hero|t-caster|attackChecks/);
  assert.equal(data(project(state)).kind, 'reaction-prompt');
  delete record.data.reactionWindow;
  delete world(state).settings.reactionCards;
  record.data.status = 'reverted';
  const undone = project(state, 'caster');
  assert.deepEqual(data(undone), { ...expected, status: 'reverted' });
  assert.match(messages(undone)[0].text, /已撤回/);
  assert.deepEqual(messages(project(state, 'spectator')), []);
  record.data.turnAction.forced = false;
  assert.deepEqual(messages(project(state, 'caster')), []);
  record.data.turnAction.forced = true;
  world(state).actors.at(-1).partyId = 'team';
  const visible = project(state, 'caster');
  assert.equal(messages(visible).length, 1);
  assert.equal(data(visible).kind, 'action-resolution');
});

test('casting must be precisely visible to the defender on their own floor and through actual sight lines', () => {
  const state = fixture(), room = scene(state);
  const hero = room.tokens[0], caster = room.tokens.at(-1);
  const observes = () => canObserveCast(world(state), room, hero, caster, { ruleset, mapPackage });
  assert.equal(observes(), true);
  for (const props of [{ hidden: true }, { floorId: 'above' }, { invisible: true }, { x: 70 },
    { visibility: { mode: 'gm' } }, { visibility: { mode: 'users', userIds: ['someone-else'] } }]) {
    const prior = { ...caster };
    Object.assign(caster, props);
    assert.equal(observes(), false, JSON.stringify(props));
    for (const key of Object.keys(props)) delete caster[key];
    Object.assign(caster, prior);
  }
  hero.vision.enabled = false;
  assert.equal(observes(), false);
  hero.vision.enabled = true;
  room.occlusionShapes = [{ id: 'wall', kind: 'wall', points: [[16, 0], [18, 0], [18, 30], [16, 30]] }];
  assert.equal(observes(), false);
});
