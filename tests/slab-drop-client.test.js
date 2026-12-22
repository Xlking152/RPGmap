import test from 'node:test';
import assert from 'node:assert/strict';
import { findScenePortal, validatePortalUse } from '../src/engine/portals.js';
import { documentWritesToWorldOperations, worldOperationsToDocumentWrites } from '../src/documents/protocol.js';

function breachFixture() {
  const mapPackage = { metersPerUnit: 1, floors: [
    { id: 'ground', floorIndex: 0, baseElevationMeters: 0 },
    { id: 'upper', floorIndex: 1, baseElevationMeters: 3 },
  ] };
  const hit = { id: 'slab-1', floorId: 'upper', createsDropTo: 'ground',
    polygon: [[9, 9], [11, 9], [11, 11], [9, 11]] };
  const scene = { id: 'inn', sceneEvents: [{ id: 'blast', type: 'damage', floorSlabHits: [hit] }] };
  const portal = findScenePortal(`dynamic-portal-breach-${hit.id}`, { mapPackage, scene });
  assert.equal(portal?.reason, 'slab-breach');
  const token = { id: 'pc', actorId: 'hero', placement: 'map', x: 10, y: 10, floorId: 'upper', elevationMeters: 3 };
  return { mapPackage, scene, portal, tokens: [token], userId: 'owner' };
}

test('slab drop preflight accepts an authorized Token in a redacted Player snapshot and still checks floor and range', () => {
  const options = breachFixture();
  const [token] = options.tokens;
  assert.equal(validatePortalUse(options).code, 'portal_permission_denied');
  const authorized = { ...options, canControlToken: id => id === token.id };
  assert.equal(validatePortalUse(authorized).valid, true);
  const far = { ...token, id: 'far', x: 20 };
  const group = validatePortalUse({ ...options, canControlToken: () => true, requireAllInRange: true, tokens: [token, far] });
  assert.equal(group.code, 'portal_out_of_range');
  assert.equal(group.tokenId, far.id);
  assert.equal(validatePortalUse({ ...authorized, tokens: [{ ...token, floorId: 'ground', elevationMeters: 0 }] }).code,
    'portal_wrong_floor');
});

test('slab drop preflight respects per-Token revocation over stale ownership and preserves GM and offline checks', () => {
  const options = breachFixture();
  const [token] = options.tokens;
  const other = { ...token, id: 'revoked', controllerUserIds: [options.userId] };
  const group = { ...options, tokens: [token, other],
    actorsById: new Map([[token.actorId, { ownership: { [options.userId]: 'OWNER' } }]]) };
  assert.equal(validatePortalUse(group).valid, true);
  const denied = validatePortalUse({ ...group, canControlToken: id => id === token.id });
  assert.equal(denied.code, 'portal_permission_denied');
  assert.equal(denied.tokenId, other.id);
  assert.equal(validatePortalUse({ ...options, isGm: true, canControlToken: () => false }).valid, true);
});

test('token.slabDrop round-trips the breach ID and binds the Token to its Scene document', () => {
  const { scene, tokens: [token], portal } = breachFixture();
  const payload = { sceneId: scene.id, tokenId: token.id, portalId: portal.id };
  const operations = [{ type: 'token.slabDrop', payload }];
  const writes = worldOperationsToDocumentWrites(operations, { worldId: 'world', sceneId: scene.id });
  const [write] = writes;
  assert.equal(write.intent, 'token.slabDrop');
  assert.equal(write.action, 'move');
  assert.deepEqual(write.document, { type: 'Token', id: token.id, parent: { type: 'Scene', id: scene.id } });
  assert.deepEqual(documentWritesToWorldOperations(writes), operations);
  for (const mismatch of [{ sceneId: 'another-scene' }, { tokenId: 'another-token' }]) {
    assert.throws(() => documentWritesToWorldOperations([{ ...write, data: { ...payload, ...mismatch } }]),
      { code: 'document_target_mismatch' });
  }
});
