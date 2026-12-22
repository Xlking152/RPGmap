import test from 'node:test';
import assert from 'node:assert/strict';
import { projectStateForAudience } from '../src/vision/audience.js';

function fixture() {
  const token = (id, x) => ({ id, actorId: id, placement: 'map', x, y: 10,
    visibility: { mode: 'public' }, vision: { enabled: true }, effects: [] });
  const owner = token('hero', 5), enemy = token('enemy', 10);
  const pet = { ...token('pet', 9), actorLink: false, actorDelta: { effects: [] },
    ownerActorId: 'hero', affiliationType: 'summon', controllerPlayerId: 'u', controllerUserIds: ['u'] };
  const scene = { id: 's', tokens: [owner, enemy, pet], lighting: { ambientMode: 'bright' }, occlusionShapes: [] };
  const world = { activeSceneId: 's', scenes: [scene], actors: [
    { id: 'hero', type: 'pc' }, { id: 'enemy', type: 'monster' }, { id: 'pet', type: 'summon' },
  ], statusDefinitions: [
    { id: 'hide', visionEffect: { invisible: true } },
    { id: 'legacy-hide', capabilities: { visibility: 'invisible' } },
    { id: 'blind', visionEffect: { blinded: true } },
    { id: 'see', visionEffect: { truesightCells: 4 } },
  ] };
  const context = { role: 'player', userId: 'u', user: { ownership: { hero: 'owner' } },
    visionSourceTokenId: owner.id, describeVision: () => ({ preciseRangeMeters: 18, vagueRangeMeters: 18 }),
    mapPackage: { id: 'map', width: 40, height: 40, features: [], metersPerUnit: 1 } };
  const project = () => projectStateForAudience({ preferences: { worldV2: world } }, context).preferences;
  const target = () => project().worldV2.scenes[0].tokens.find(t => t.id === enemy.id);
  return { owner, enemy, pet, scene, world, context, target, project };
}

test('personal blindness suppresses even adjacent targets without disabling independent shared sight', () => {
  const { owner, pet, enemy, target } = fixture();
  enemy.x = 6;
  assert.ok(target());
  owner.effects.push({ definitionId: 'blind' });
  assert.equal(target(), undefined);
  pet.effects.push({ visionShare: { targetActorId: owner.actorId, mode: 'add' } });
  assert.ok(target());
  pet.actorDelta.effects.push({ definitionId: 'blind' });
  assert.equal(target(), undefined);
  owner.effects[0].enabled = false;
  assert.ok(target());
  pet.effects[0].visionShare.mode = 'replace';
  assert.equal(target(), undefined);
});

test('personal truesight reveals invisible targets only in range and line of sight, never GM-only or private fields', () => {
  const { owner, enemy, scene, target } = fixture();
  enemy.effects.push({ definitionId: 'hide' });
  assert.equal(target(), undefined);
  owner.effects.push({ definitionId: 'see' });
  scene.lighting.ambientMode = 'dark';
  assert.equal(target()?.audienceRestricted, true);
  assert.deepEqual(target().effects, []);
  enemy.x = 12;
  assert.equal(target(), undefined);
  enemy.x = 10;
  scene.occlusionShapes.push({ id: 'wall', kind: 'wall', points: [[7, 1], [8, 1], [8, 22], [7, 22]] });
  assert.equal(target(), undefined);
  scene.occlusionShapes = [];
  enemy.visibility.mode = 'gm';
  assert.equal(target(), undefined);
});

test('a pet sees legacy and custom invisibility from its own position without lending senses to the owner', () => {
  const { pet, enemy, owner, world, project, target } = fixture();
  pet.effects.push({ visionShare: { targetActorId: owner.actorId, mode: 'add' } });
  enemy.actorLink = false;
  enemy.actorDelta = { effects: [{ definitionId: 'legacy-hide' }] };
  pet.baseVision = { darkvisionCells: 18 };
  assert.equal(target(), undefined);
  pet.baseVision.truesightCells = 2;
  assert.equal(target()?.audienceRestricted, true);
  assert.ok(!project().audienceVision.source.senses.truesightMeters);
  enemy.actorDelta.effects[0].definitionId = 'hide';
  assert.equal(target()?.audienceRestricted, true);
  enemy.x = 5;
  assert.equal(target(), undefined);
  enemy.x = 10;
  pet.baseVision = {};
  world.actors[2].effects = [{ definitionId: 'see' }];
  assert.equal(target(), undefined, 'an unlinked actor with empty effects does not inherit template vision');
  pet.actorDelta.effects.push({ definitionId: 'see' });
  assert.ok(target());
  pet.effects[0].enabled = false;
  assert.equal(target(), undefined);
});

test('personal darkvision has a fixed reach in unlit scenes and never reveals invisible targets', () => {
  const { scene, owner, enemy, target } = fixture();
  scene.lighting.ambientMode = 'dark';
  assert.equal(target(), undefined);
  owner.baseVision = { darkvisionCells: 4 };
  assert.equal(target()?.audienceRestricted, true);
  enemy.x = 12;
  assert.equal(target(), undefined);
  enemy.x = 10;
  enemy.effects.push({ visionEffect: { invisible: true } });
  assert.equal(target(), undefined);
});

test('legacy vague-only blindness limits a borrowing pet to an anonymous outline', () => {
  const { pet, enemy, owner, world, project } = fixture();
  world.statusDefinitions.push({ id: 'legacy-blind', capabilities: { visionPrecision: 'vague' } });
  pet.actorDelta.effects = [{ definitionId: 'legacy-blind' }, { definitionId: 'see' },
    { visionShare: { targetActorId: owner.actorId, mode: 'replace' } }];
  const hostile = () => project().worldV2.scenes[0].tokens.find(token => token.audienceRestricted);
  assert.equal(hostile()?.audienceVisibility, 'vague');
  assert.notEqual(hostile()?.id, enemy.id);
  enemy.effects.push({ definitionId: 'hide' });
  assert.equal(hostile(), undefined);
});

test('dropping the final vision share invalidates cached target visibility', () => {
  const { pet, enemy, owner, world, scene, context } = fixture();
  scene.lighting.ambientMode = 'dark';
  pet.effects.push({ visionShare: { targetActorId: owner.actorId, mode: 'add' } });
  const beforeState = { preferences: { worldV2: world } };
  const previousProjection = projectStateForAudience(beforeState, context);
  const sees = state => state.preferences.worldV2.scenes[0].tokens.some(token => token.id === enemy.id);
  assert.ok(sees(previousProjection));
  const after = { preferences: { worldV2: { ...world, scenes: [
    { ...scene, tokens: [owner, enemy, { ...pet, effects: [] }] },
  ] } } };
  assert.ok(!sees(projectStateForAudience(after, context)));
  assert.ok(!sees(projectStateForAudience(after, { ...context, movementCache: {
    beforeState, previousProjection, tokenIds: new Set([pet.id]),
  } })));
});
