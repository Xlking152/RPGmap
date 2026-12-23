import assert from 'node:assert/strict';
import test from 'node:test';
import { projectStateForAudience } from '../src/vision/audience.js';
import { applyDocumentChanges, createDocumentChanges } from '../src/documents/changes.js';
import { worldOperationsToDocumentWrites, documentWritesToWorldOperations } from '../src/documents/protocol.js';

const trigger = { id: 'private-trap', name: 'private-label', mode: 'once', enabled: true,
  rect: { x1: 12, y1: 8, x2: 14, y2: 12 }, fired: ['private-user'],
  effects: [{ type: 'handout', text: 'private-story' }, { type: 'damage', amount: 7, save: '反射', dc: 12 }] };
const map = { id: 'arena', version: '1', width: 300, height: 300, features: [], metersPerUnit: 1 };
const viewer = { role: 'player', userId: 'p1', user: { ownership: { pc: 'owner' } },
  visionSourceTokenId: 'scout', mapPackage: map, mapMetrics: map, trustedProjection: true,
  ruleset: { vision: { describe: () => ({ preciseRangeMeters: 15, vagueRangeMeters: 30, senses: {} }) } },
  opaqueIdFor: kind => 'opaque-' + kind };
function fixture() {
  const token = (id, actorId, x) => ({ id, actorId, x, y: 10, placement: 'map', actorLink: true, effects: [],
    visibility: { mode: 'public', userIds: [] }, vision: { enabled: true } });
  const scene = { id: 'arena', tokens: [token('scout', 'pc', 10), token('secret-source', 'enemy', 110)],
    triggers: [structuredClone(trigger)], triggerNotices: [], featureStates: {}, sceneEvents: [], markers: [], attackAreas: [] };
  return { preferences: { worldV2: { id: 'world', activeSceneId: 'arena', actors: [
    { id: 'pc', type: 'pc', partyId: 'players', name: '侦察兵', system: {}, effects: [] },
    { id: 'enemy', type: 'monster', name: '隐藏敌人', system: {}, effects: [] },
  ], statusDefinitions: [], scenes: [scene, { ...scene, id: 'other', tokens: [] }] } } };
}

test('GM retains all trigger definitions, while projected snapshots and increments only expose public notices', () => {
  const before = fixture();
  const gm = projectStateForAudience(before, { ...viewer, role: 'gm' });
  assert.deepEqual(gm.preferences.worldV2.scenes[0].triggers, [trigger]);
  const projected = projectStateForAudience(before, viewer);
  assert.doesNotMatch(JSON.stringify(projected), /private-|triggers|secret-source/);
  assert.deepEqual(before.preferences.worldV2.scenes[0].triggers, [trigger]);
  const after = structuredClone(before);
  const scene = after.preferences.worldV2.scenes[0];
  scene.tokens[0].x = 13;
  scene.triggers[0].fired.push('scout');
  scene.triggerNotices.push(
    { id: 'notice-1', text: '钟声响起', cue: 'chime', tokenId: 'scout', trigger, gmNote: 'private-gm' },
    { id: 'notice-2', text: '远处传来警报', cue: 'alarm', tokenId: 'secret-source', rect: trigger.rect },
  );
  const next = projectStateForAudience(after, { ...viewer,
    movementCache: { beforeState: before, previousProjection: projected, tokenIds: new Set(['scout']) } });
  const notices = next.preferences.worldV2.scenes[0].triggerNotices;
  assert.deepEqual(notices, [
    { id: 'notice-1', text: '钟声响起', cue: 'chime', tokenId: 'scout' },
    { id: 'notice-2', text: '远处传来警报', cue: 'alarm', tokenId: null },
  ]);
  const changes = createDocumentChanges(projected, next);
  assert.doesNotMatch(JSON.stringify([next, changes]), /private-|triggers|secret-source|gmNote/);
  const replay = applyDocumentChanges(projected, changes);
  assert.deepEqual(replay.preferences.worldV2.scenes[0].triggerNotices, notices);
  assert.deepEqual(next, projectStateForAudience(after, viewer));
});

test('scene trigger document writes preserve scene identity and reject conflicting addresses', () => {
  for (const action of ['upsert', 'delete', 'reset']) {
    const payload = { sceneId: 'arena', action, ...(action === 'upsert' ? { trigger } : { triggerId: trigger.id }) };
    const operations = [{ type: 'scene.trigger', payload }];
    const writes = worldOperationsToDocumentWrites(operations);
    assert.equal(writes[0].document.type, 'Scene');
    assert.deepEqual(documentWritesToWorldOperations(writes), operations);
    writes[0].data.sceneId = 'other';
    assert.throws(() => documentWritesToWorldOperations(writes), { code: 'document_target_mismatch' });
  }
});
