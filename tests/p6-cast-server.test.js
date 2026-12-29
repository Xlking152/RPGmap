import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { registerPf1eSpells } from '../src/rulesets/pf1e/spell-index.js';
import { worldOperationsToDocumentWrites } from '../src/documents/protocol.js';
import { WORLD_OPERATION_SCHEMA_VERSION } from '../src/world/operation-intents.js';
import { cardCharacters, withCardWorlds } from './helpers/card-worlds.js';

const oil = 'pf1e-grease', fire = 'pf1e-spell-wall-of-fire', stone = 'pf1e-spell-wall-of-stone', pit = 'pf1e-spell-create-pit';
const store = new CompendiumStore({ userDir: join(tmpdir(), randomUUID()), includeLocal: false });
const cards = await store.builtinEntries('pf1e', 'spells', true, new Set([oil, fire, stone, pit]));
const spells = cards.map(r => r.item);
assert.equal(spells.length, 4);
registerPf1eSpells(spells);

function characters(sceneId) {
  const ops = cardCharacters(sceneId);
  const hero = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'hero' });
  // Legacy learned-spell sheets are normalized by the real actor.upsert handler.
  delete hero.system.spellcasting.sources;
  delete hero.system.spellcasting.primarySourceId;
  hero.system.classes = [];
  hero.system.spellcasting.casterLevel = 10;
  hero.system.actions = structuredClone(spells);
  for (let i = 1; i <= 5; i++) {
    hero.system.spellcasting.spellSlots[i] = { current: 2, max: 2 };
    hero.system.runtime.spellSlots[i] = { current: 2, maxOverride: null };
  }
  ops[0].payload.actor = hero;
  Object.assign(ops[2].payload.token, { x: 18, y: 20 });
  // This token stays GM-only even when hit or moved by a spell.
  Object.assign(ops[3].payload.token, { x: 34, y: 20 });
  return ops;
}

// Keep the raw socket so we can reconnect with the same identity, resend an
// operation ID and check unsolicited commits as well as requested snapshots.
async function peer(context, login) {
  const { sockets, origin, health: { operationSchema, statusSchema, accessSchema } } = context;
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/ws');
  sockets.add(ws);
  await once(ws, 'open');
  const frames = [];
  async function send(frame, match) {
    const replies = on(ws, 'message', { signal: AbortSignal.timeout(10000) });
    ws.send(JSON.stringify(frame));
    for await (const [event] of replies) {
      const reply = JSON.parse(event.data);
      if (reply.type === 'error') assert.fail(reply.message);
      if (match(reply)) return reply;
    }
  }
  ws.addEventListener('message', event => frames.push(JSON.parse(event.data)));
  const gm = !!login.gmSecret;
  const welcome = await send({
    type: 'hello', name: gm ? '主持人' : '法师', requestedRole: gm ? 'gm' : 'player',
    capabilities: { occlusion: 1 }, operationSchema, statusSchema, accessSchema,
    ...(!gm && { visionSourceTokenId: 'tok-hero' }), ...login,
  }, m => m.type === 'welcome');
  const { userId, authToken } = frames.find(f => f.type === 'identity.bound') || login;
  if (!gm) {
    assert.equal(welcome.identity.status, 'active');
    assert.ok(userId && authToken);
  }
  return {
    frames, login: { userId, authToken },
    snapshot: () => send({ type: 'world.snapshot.request' }, f => f.type === 'world.snapshot' && f.reason === 'request'),
    submit(type, body, operationId = randomUUID()) {
      return send({ type, operationId, ...body }, f => f.operationId === operationId &&
        (f.type === type + '.ack' || f.type === type + '.denied'));
    },
    async close() {
      const closed = once(ws, 'close');
      ws.close();
      await closed;
      sockets.delete(ws);
    },
  };
}

function session(run) {
  return withCardWorlds(async ({ a, activate, request }) => {
    const { gm, origin, gmSecret } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    await gm.apply(...characters(sceneId));
    const ctx = { origin, health: await request('/api/health'), sockets: new Set() };
    const aim = {
      sceneId, casterTokenId: 'tok-hero', spellId: stone, castingSourceId: 'wizard',
      targetPoint: { x: 26, y: 20 }, headingDeg: 90, ground: { lengthMeters: 6 },
    };
    try {
      const player = await peer(ctx, { claimCode: await gm.claimCodeFor('hero') });
      await run({ gm, player, sceneId, aim, admin: () => peer(ctx, { gmSecret }),
        connect: login => peer(ctx, login), restart: () => activate(a) });
    } finally {
      for (const ws of ctx.sockets) ws.close();
    }
  });
}

const report = (snap, id) => snap.state.preferences.chatSystem?.messages?.find(m => m.data?.resolutionId === id)?.data;
const world = snap => snap.state.preferences.worldV2;
const scene = snap => world(snap).scenes.find(s => s.id === world(snap).activeSceneId);
const slots = (snap, level) => world(snap).actors.find(a => a.id === 'hero').system.runtime.spellSlots[level].current;
const fields = (snap, id) => (scene(snap).fields || []).filter(field => field.spell?.sourceId === id);
const preview = (client, payload) => client.submit('action.ground.preview', { payload });
const decide = (client, { sceneId, resolutionId }, decision = 'apply', extra = {}, opId) =>
  client.submit('action.resolve', { sceneId, resolutionId, decision, ...extra }, opId);

function command(aim, ack) {
  assert.equal(ack.type, 'action.ground.preview.ack', ack.message);
  assert.deepEqual(ack.errors, []);
  assert.ok(ack.ground.guard);
  return { ...aim, groundGuard: ack.ground.guard, resolutionId: randomUUID() };
}

async function spellOperation(client, type, payload, operationId = randomUUID()) {
  const snap = await client.snapshot();
  const { id: worldId, activeSceneId: sceneId } = world(snap);
  const writes = worldOperationsToDocumentWrites([{ type, payload }], { worldId, sceneId, operationId });
  return client.submit('document.batch', {
    operationSchema: WORLD_OPERATION_SCHEMA_VERSION, baseRevision: snap.revision, writes,
  }, operationId);
}

const cast = (client, payload, id) => spellOperation(client, 'scene.spell.cast', payload, id);
const withdraw = (client, payload) => spellOperation(client, 'scene.spell.undo', payload);

function denied(reply, code) {
  assert.ok(reply.type.endsWith('.denied'), reply.type);
  assert.equal(reply.code, code, reply.message);
}

function checkPrivate(client) {
  // Do not print a frame on failure. Hello replies may contain credentials.
  for (const frame of client.frames) {
    assert.equal(/tok-dummy|木人|groundIntent|groundAvoidIds|groundGuard/.test(JSON.stringify(frame)), false, frame.type);
  }
}

test('P6 WebSocket 石墙先预览后待审，换连接重试、批准和重启各只生效一次', () => session(
  async ({ gm, player, aim, connect, admin, restart }) => {
    const reviewer = await admin();
    const before = await gm.snapshot();
    const ack = await preview(player, aim);
    const rejected = command(aim, ack);
    assert.deepEqual(ack.targetIds, []);
    assert.equal(ack.ground.requiresApproval, true);
    assert.equal(ack.ground.resource.spellLevel, 5);
    assert.deepEqual(ack.ground.axis, [[23, 20], [29, 20]]);
    assert.equal((await gm.snapshot()).revision, before.revision);
    assert.equal((await cast(player, rejected)).results[0].status, 'pending');
    denied(await decide(player, rejected), 'action_resolve_gm_only');
    assert.equal((await decide(gm, rejected, 'dismiss')).status, 'dismissed');
    denied(await decide(gm, rejected), 'resolution_already_finalized');
    const dismissed = await gm.snapshot();
    assert.equal(slots(dismissed, 5), 2);
    assert.equal(fields(dismissed, rejected.resolutionId).length, 0);
    assert.equal(report(dismissed, rejected.resolutionId).resourceConsumed, null);

    const request = command(aim, await preview(player, aim));
    const { resolutionId } = request;
    const castId = resolutionId, reviewId = randomUUID();
    const sent = await cast(player, request, castId);
    assert.equal(sent.results[0].status, 'pending');
    const pending = await gm.snapshot();
    assert.deepEqual(report(pending, resolutionId).ground.point, aim.targetPoint);
    assert.equal(report(pending, resolutionId).groundIntent.userId, player.login.userId);
    assert.equal(report(pending, resolutionId).resourceConsumed, null);
    assert.equal(fields(pending, resolutionId).length, 0);
    assert.equal(slots(pending, 5), 2);
    await player.close();
    const resumed = await connect(player.login);
    assert.equal(report(await resumed.snapshot(), resolutionId).status, 'pending');
    const receipt = await cast(resumed, request, castId);
    assert.equal(receipt.duplicate, true);
    assert.equal(receipt.committedRevision, sent.revision);
    denied(await cast(resumed, request), 'duplicate_resolution');

    const accepted = await decide(reviewer, request, 'apply', {}, reviewId);
    assert.equal(accepted.status, 'applied', accepted.message);
    const replay = await decide(reviewer, request, 'apply', {}, reviewId);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.committedRevision, accepted.revision);
    denied(await decide(reviewer, request), 'resolution_already_finalized');
    assert.equal((await cast(resumed, request, castId)).duplicate, true);
    assert.equal(report(await resumed.snapshot(), resolutionId).status, 'applied');
    checkPrivate(player);
    checkPrivate(resumed);
    await resumed.close();
    await reviewer.close();

    const applied = await gm.snapshot();
    assert.equal(applied.revision, accepted.revision);
    const { gm: restored } = await restart();
    for (const snap of [applied, await restored.snapshot()]) {
      assert.equal(slots(snap, 5), 1);
      assert.equal(report(snap, resolutionId).resourceConsumed.afterCurrent, 1);
      assert.deepEqual(fields(snap, resolutionId).map(f => f.kind), ['stoneWall']);
      const [wall] = fields(snap, resolutionId);
      assert.ok(wall.blocksMovement && wall.blocksVision);
      assert.deepEqual(wall.axis, ack.ground.axis);
    }
    denied(await decide(restored, request), 'resolution_already_finalized');
    const undo = { sceneId: aim.sceneId, resolutionId, refundResources: false };
    assert.equal((await withdraw(restored, undo)).results[0].status, 'reverted');
    const reverted = await restored.snapshot();
    assert.equal(slots(reverted, 5), 1);
    assert.equal(fields(reverted, resolutionId).length, 0);
    assert.equal(report(reverted, resolutionId).resourcesRefunded, false);
  }));

test('P6 WebSocket 拒绝越权、伪造目标、错误预览和旧场景操作，待审时收权同样生效', () => session(
  async ({ gm, player, sceneId, aim }) => {
    const other = { ...structuredClone(scene(await gm.snapshot())), id: 'other-scene', name: '乙', tokens: [] };
    const observer = await gm.invite('dummy');
    const initial = await gm.snapshot();
    const request = command(aim, await preview(player, aim));
    denied(await preview(observer, aim), 'action_caster_forbidden');
    denied(await cast(observer, request), 'action_caster_forbidden');
    denied(await preview(player, request), 'invalid_spell_ground');
    for (const [patch, code] of [
      [{ targetIds: ['tok-dummy'] }, 'invalid_spell_ground'],
      [{ terrainEnabled: true }, 'spell_gm_only'],
      [{ ground: { lengthMeters: 100 } }, 'invalid_ground_spell'],
    ]) {
      denied(await preview(player, { ...aim, ...patch }), code);
      denied(await cast(player, { ...request, ...patch }), code);
    }
    denied(await cast(player, { ...request, groundGuard: 'old' }), 'spell_ground_stale');
    denied(await cast(player, { ...request, headingDeg: 0 }), 'spell_ground_stale');
    denied(await cast(player, { ...request, groundAvoidIds: ['tok-dummy'] }), 'invalid_spell_ground');
    const deniedState = await gm.snapshot();
    assert.equal(deniedState.revision, initial.revision);
    assert.equal(report(deniedState, request.resolutionId), undefined);
    assert.equal((await cast(player, request)).results[0].status, 'pending');
    await gm.apply({ type: 'scene.upsert', payload: { scene: other } },
      { type: 'scene.activate', payload: { sceneId: other.id } });
    denied(await preview(player, aim), 'scene_not_active');
    denied(await cast(player, { ...request, resolutionId: randomUUID() }), 'scene_not_active');
    denied(await decide(gm, request), 'scene_not_active');
    await gm.apply({ type: 'scene.activate', payload: { sceneId } });
    await gm.revoke(player.login.userId);
    denied(await decide(gm, request), 'action_caster_forbidden');
    assert.equal((await decide(gm, request, 'dismiss')).status, 'dismissed');
    const final = await gm.snapshot();
    assert.equal(slots(final, 5), 2);
    assert.equal(fields(final, request.resolutionId).length, 0);
  }));

test('P6 WebSocket 油面空地、火墙暗处命中与撤回、造坑避险均由宿主裁定且不向玩家泄露隐藏棋子', () => session(
  async ({ gm, player, sceneId, aim }) => {
    const grease = { ...aim, spellId: oil, ground: {}, targetPoint: { x: 26, y: 25 } };
    const oilAck = await preview(player, grease);
    const oily = command(grease, oilAck);
    assert.equal(oilAck.ground.requiresApproval, false);
    assert.deepEqual(oilAck.targetIds, []);
    assert.equal((await cast(player, oily)).results[0].status, 'applied');
    assert.equal(slots(await gm.snapshot(), 1), 1);

    const hot = { ...aim, spellId: fire, ground: { lengthMeters: 6, hotSide: 'left' }, targetPoint: { x: 34, y: 22 } };
    const hotAck = await preview(player, hot);
    const flame = command(hot, hotAck);
    assert.equal(hotAck.ground.requiresApproval, false);
    assert.equal(hotAck.ground.heatRings.length, 1);
    assert.deepEqual(hotAck.targetIds, []);
    assert.deepEqual(hotAck.ground.groups, {});
    assert.equal((await cast(player, flame)).results[0].status, 'applied');
    const applied = await gm.snapshot();
    assert.equal(slots(applied, 4), 1);
    assert.equal(report(applied, flame.resolutionId).ground.groups['tok-dummy'], 'near');
    assert.equal(report(applied, flame.resolutionId).targets[0].damageSegments[0].formula, '2d4');
    assert.deepEqual(report(await player.snapshot(), flame.resolutionId).targets, []);
    const undo = { sceneId, resolutionId: flame.resolutionId, refundResources: true };
    denied(await withdraw(player, undo), 'action_undo_gm_only');
    denied(await player.submit('action.undo', undo), 'action_undo_gm_only');
    assert.equal((await withdraw(gm, undo)).results[0].status, 'reverted');
    const restored = await gm.snapshot();
    assert.equal(slots(restored, 4), 2);
    assert.equal(fields(restored, flame.resolutionId).length, 0);

    const hole = { ...aim, spellId: pit, ground: {}, targetPoint: { x: 34, y: 20 } };
    const pitAck = await preview(player, hole);
    const request = command(hole, pitAck);
    assert.equal(pitAck.ground.requiresApproval, true);
    assert.deepEqual(pitAck.ground.landings, []);
    assert.equal((await cast(player, request)).results[0].status, 'pending');
    const pending = await gm.snapshot();
    assert.equal(report(pending, request.resolutionId).ground.landings[0].tokenId, 'tok-dummy');
    denied(await decide(gm, request, 'apply', { groundAvoidIds: ['tok-hero'] }), 'invalid_spell_ground');
    assert.equal((await gm.snapshot()).revision, pending.revision);
    const accepted = await decide(gm, request, 'apply', { groundAvoidIds: ['tok-dummy'] });
    assert.equal(accepted.status, 'applied', accepted.message);
    assert.ok(accepted.resolution.ground.landings[0].avoided);
    const final = await gm.snapshot();
    assert.equal(slots(final, 2), 1);
    const dummy = scene(final).tokens.find(token => token.id === 'tok-dummy');
    assert.equal(dummy.elevationMeters, 0);
    assert.ok(Math.max(Math.abs(dummy.x - 34), Math.abs(dummy.y - 20)) >= 2);
    assert.equal(fields(final, oily.resolutionId).length, 1);
    assert.equal(report(await player.snapshot(), request.resolutionId).status, 'applied');
    checkPrivate(player);
  }));
