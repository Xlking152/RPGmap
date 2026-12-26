import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createMcpRuntime } from '../mcp/index.mjs';
import { createInitialState, createDamagePreview, commitDamageEvent } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperationsAsync } from '../src/world/operations.js';
import { applyStatusMessage } from '../deployment/local-server/status-operations.mjs';
import { assertWorldState } from '../deployment/local-server/world-schema.mjs';
import { createMovementAuthority } from '../src/movement/authority.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';

function createRealServerHarness({ readOnly = false, floors, commitDelay = 0 } = {}) {
  const mapPackage = { ...createMinimalReferencePackage(), ...(floors ? { floors } : {}) };
  const baseState = createInitialState(mapPackage);
  const worldV2 = createWorldV2FromRuntimeState(baseState, {
    mapPackage,
    ruleset: infiniteHorrorRuleset,
    worldId: 'world-mcp-integration',
    worldName: '无限集成测试战局',
  });

  // Seed one PC (wound-track mode, like imported xlsx card) and one monster (simple mode)
  const pcFormId = 'form-pc-1';
  const monsterFormId = 'form-mob-1';
  const pcActor = {
    id: 'actor-pc',
    name: '楚轩',
    type: 'pc',
    prototypeToken: { color: '#3d9b63', diameterMeters: 1, showName: true },
    system: {
      schemaVersion: 3,
      currentFormId: pcFormId,
      forms: [{
        id: pcFormId,
        name: '默认形态',
        identity: { name: '楚轩' },
        healthBase: { baseMax: 10 },
        resourceBases: {},
        attributes: [],
        checks: { skills: [], saves: [] },
        badStatuses: [],
        combat: { attacks: [], defenses: [] },
        tokenAppearance: { color: '#3d9b63', scale: 1 },
        source: { type: 'xlsx' },
      }],
      runtime: {
        resources: {},
        customResources: [],
        attributeAdjustments: {},
        detectionOverrides: {},
        badStatuses: {},
        health: {
          mode: 'wound-track',
          maxOverride: null,
          wounds: { bashing: 0, lethal: 0, aggravated: 0 },
        },
      },
    },
    effects: [],
  };
  const mobActor = {
    id: 'actor-mob',
    name: '异形幼体',
    type: 'monster',
    prototypeToken: { color: '#b94143', diameterMeters: 1, showName: true },
    system: {
      schemaVersion: 3,
      currentFormId: monsterFormId,
      forms: [{
        id: monsterFormId,
        name: '默认形态',
        identity: { name: '异形幼体' },
        healthBase: { baseMax: 30 },
        resourceBases: {},
        attributes: [],
        checks: { skills: [], saves: [] },
        badStatuses: [],
        combat: { attacks: [], defenses: [] },
        tokenAppearance: { color: '#b94143', scale: 1 },
        source: { type: 'manual' },
      }],
      runtime: {
        resources: {},
        customResources: [],
        attributeAdjustments: {},
        detectionOverrides: {},
        badStatuses: {},
        health: {
          mode: 'simple',
          current: 30,
          maxOverride: null,
          wounds: { bashing: 0, lethal: 0, aggravated: 0 },
        },
      },
    },
    effects: [],
  };

  worldV2.actors = [pcActor, mobActor];
  worldV2.scenes[0].tokens = [
    {
      id: 'tok-pc',
      actorId: 'actor-pc',
      actorLink: true,
      name: '楚轩',
      placement: 'map',
      x: 500,
      y: 520,
      elevationMeters: 0,
      effects: [],
    },
    {
      id: 'tok-mob-1',
      actorId: 'actor-mob',
      actorLink: false,
      name: '异形甲',
      placement: 'map',
      x: 520,
      y: 520,
      elevationMeters: 0,
      actorDelta: {
        system: {
          currentFormId: monsterFormId,
          runtime: structuredClone(mobActor.system.runtime),
        },
        effects: [],
      },
      effects: [],
    },
  ];

  const projected = projectWorldV2ToRuntimeState(baseState, worldV2, {
    mapPackage,
    ruleset: infiniteHorrorRuleset,
  });
  assertWorldState(projected);

  const world = {
    schemaVersion: 1,
    worldId: 'world-mcp-integration',
    revision: 1,
    state: projected,
  };

  const movementAuthority = createMovementAuthority(() => mapPackage);
  const validateTokenMovePath = args => movementAuthority({
    ...args,
    ruleset: infiniteHorrorRuleset,
  });

  const runtime = createMcpRuntime({
    readOnly,
    getWorld: () => world,
    getMapForScene: () => mapPackage,
    validateTokenMovePath,
    createDamagePreview,
    commitDamageEvent,
    async commitOperations({ operations, sourceLabel = 'MCP' }) {
      if (commitDelay) await new Promise(resolve => setTimeout(resolve, commitDelay));
      const now = new Date().toISOString();
      const applied = await applyWorldOperationsAsync(world.state, operations, {
        now,
        ruleset: infiniteHorrorRuleset,
        mapMetrics: mapPackage,
        mapPackage,
        mapForScene: () => mapPackage,
        userId: 'mcp-agent',
        sessionId: 'mcp-agent',
        source: { role: 'gm', userId: 'mcp-agent', label: sourceLabel },
        validateTokenMovePath,
        applyStatus(state, statusMessage) {
          return applyStatusMessage(state, statusMessage, {
            now,
            mutate: true,
            assumeNormalized: true,
            userId: 'mcp-agent',
            sessionId: 'mcp-agent',
          });
        },
        createChatMessage(input) {
          return {
            id: randomUUID(),
            type: input.event || 'combat',
            text: input.text,
            createdAt: now,
            sender: { id: 'mcp-agent', name: sourceLabel, role: 'gm' },
            data: input.data && typeof input.data === 'object' ? structuredClone(input.data) : null,
          };
        },
      });
      assertWorldState(applied.state);
      world.revision += 1;
      world.state = applied.state;
      return { revision: world.revision, results: applied.results };
    },
  });

  return { world, mapPackage, runtime };
}

async function call(runtime, name, args = {}) {
  const reply = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: randomUUID(),
    method: 'tools/call',
    params: { name, arguments: args },
  });
  return {
    isError: Boolean(reply.result?.isError),
    data: JSON.parse(reply.result.content[0].text),
  };
}

test('manage_trigger commits a validated definition, fires on movement, resets history and removes it', async () => {
  const { runtime, world } = createRealServerHarness();
  const trigger = { id: 'entry', name: '入口', mode: 'once', enabled: true,
    rect: { x1: 501, y1: 518, x2: 506, y2: 523 }, effects: [{ type: 'handout', text: '石门出现' }] };
  const manage = async (action, args) => {
    const result = await call(runtime, 'manage_trigger', { action, ...args });
    assert.equal(result.isError, false, JSON.stringify(result.data));
    return result.data;
  };
  await manage('upsert', { trigger });
  assert.equal(world.revision, 2);
  assert.equal((await manage('get', { triggerId: 'entry' })).trigger.name, '入口');
  assert.equal(world.revision, 2);
  const movement = await call(runtime, 'move_token', { tokenId: 'tok-pc', x: 504, y: 520 });
  assert.equal(movement.isError, false, JSON.stringify(movement.data));
  assert.equal((await manage('get', { triggerId: 'entry' })).trigger.fired.length, 1);
  assert.ok(world.state.preferences.worldV2.scenes[0].triggerNotices.some(item => item.text.includes('石门出现')));
  await manage('reset', { triggerId: 'entry' });
  assert.deepEqual((await manage('get', { triggerId: 'entry' })).trigger.fired, []);
  await manage('delete', { triggerId: 'entry' });
  assert.deepEqual((await manage('list')).triggers, []);
});

test('real Infinite Horror integration: get_map_state, spawn_token, apply_hp_change (simple + wound-track)', async () => {
  const { runtime } = createRealServerHarness();

  // 1. Read canonical Infinite Horror health for both wound-track PC and simple monster
  const initial = await call(runtime, 'get_map_state');
  assert.equal(initial.isError, false);
  const pc = initial.data.tokens.find(t => t.tokenId === 'tok-pc');
  const mob = initial.data.tokens.find(t => t.tokenId === 'tok-mob-1');
  assert.deepEqual(pc.health, { mode: 'wound-track', current: 10, max: 10, healthy: 10, bashing: 0, lethal: 0, aggravated: 0 });
  assert.deepEqual(mob.health, { mode: 'simple', current: 30, max: 30 });

  // 2. Spawn a new summon actor+token with explicit maxHp/currentHp and verify it survives Infinite Horror normalization
  const spawned = await call(runtime, 'spawn_token', {
    tokenId: 'tok-fire-elem',
    name: '炎魔',
    actorType: 'summon',
    x: 490,
    y: 520,
    maxHp: 35,
    currentHp: 28,
  });
  assert.equal(spawned.isError, false, spawned.data.message);
  assert.deepEqual(spawned.data.health, { mode: 'simple', current: 28, max: 35 });

  const afterSpawn = await call(runtime, 'get_map_state');
  const elem = afterSpawn.data.tokens.find(t => t.tokenId === 'tok-fire-elem');
  assert.deepEqual(elem.health, { mode: 'simple', current: 28, max: 35 });

  // 3. Apply Bashing, Lethal, Aggravated, and flavor damage + healing on wound-track PC and simple summon
  const dmgWound = await call(runtime, 'apply_hp_change', {
    tokenIds: ['tok-pc'],
    mode: 'damage',
    amount: 2,
    damageType: 'B',
  });
  assert.equal(dmgWound.isError, false, dmgWound.data.message);

  const dmgFlavor = await call(runtime, 'apply_hp_change', {
    tokenIds: ['tok-pc', 'tok-fire-elem'],
    mode: 'damage',
    amount: 3,
    damageType: 'fire',
  });
  assert.equal(dmgFlavor.isError, false, dmgFlavor.data.message);

  const healPc = await call(runtime, 'apply_hp_change', {
    tokenIds: ['tok-pc'],
    mode: 'heal',
    amount: 1,
    damageType: 'L',
  });
  assert.equal(healPc.isError, false, healPc.data.message);

  const afterHp = await call(runtime, 'get_map_state');
  assert.deepEqual(afterHp.data.tokens.find(t => t.tokenId === 'tok-pc').health, {
    mode: 'wound-track', current: 6, max: 10, healthy: 6, bashing: 2, lethal: 2, aggravated: 0,
  });
  assert.deepEqual(afterHp.data.tokens.find(t => t.tokenId === 'tok-fire-elem').health, {
    mode: 'simple', current: 25, max: 35,
  });
});

test('MCP area damage rolls once, rejects unlisted targets and rolls back HP and wounds together', async () => {
  const { world, runtime } = createRealServerHarness();
  const args = { shape: 'circle', origin: { x: 510, y: 520 }, radiusMeters: 30, damageFormula: '1d4+1' };
  const invalid = await call(runtime, 'cast_area_attack', { ...args, damageAmount: 7 });
  assert.ok(invalid.isError);
  assert.ok((await call(runtime, 'cast_area_attack', { ...args, targetTokenIds: ['foreign'] })).isError);
  assert.equal(world.revision, 1);
  const query = async () => (await call(runtime, 'get_map_state')).data.tokens.map(t => t.health);
  const before = await query();
  const hit = await call(runtime, 'cast_area_attack', args);
  assert.equal(hit.isError, false, hit.data.message);
  assert.ok(hit.data.damageAmount >= 2 && hit.data.damageAmount <= 5);
  const after = await query();
  assert.deepEqual(after.map((h, i) => before[i].current - h.current), [hit.data.damageAmount, hit.data.damageAmount]);
  const undo = { undoResolutionId: hit.data.resolutionId };
  const undone = await call(runtime, 'clear_area_attacks', undo);
  assert.equal(undone.isError, false, undone.data.message);
  assert.deepEqual(await query(), before);
  assert.ok((await call(runtime, 'clear_area_attacks', undo)).isError);
  assert.equal(world.revision, 3);
});

const areaArgs = { shape: 'circle', origin: { x: 510, y: 520 }, radiusMeters: 30 };

test('MCP area damage with a status resolves linked actors once and undoes both effects', async () => {
  const { runtime, world } = createRealServerHarness();
  const tokens = world.state.preferences.worldV2.scenes[0].tokens;
  tokens.push({ ...structuredClone(tokens[0]), id: 'alias', x: 501 });
  const snapshot = async () => (await call(runtime, 'get_map_state')).data.tokens
    .map(t => ({ id: t.tokenId, hp: t.health.current, statuses: t.statuses.map(s => s.name) }));
  const before = await snapshot();
  const hit = await call(runtime, 'cast_area_attack', {
    ...areaArgs, damageFormula: '2', applyStatus: { name: '炽热灼伤', category: 'debuff', stacks: 1 },
  });
  assert.equal(hit.isError, false, hit.data.message);
  assert.deepEqual(hit.data.affectedTokenIds, ['tok-pc', 'tok-mob-1']);
  assert.ok(hit.data.resolutionId);
  const after = await snapshot();
  assert.deepEqual(after.map(t => t.hp), [8, 28, 8]);
  for (const token of after.filter(t => t.id !== 'alias')) assert.ok(token.statuses.includes('炽热灼伤'));
  const undo = await call(runtime, 'clear_area_attacks', { undoResolutionId: hit.data.resolutionId });
  assert.equal(undo.isError, false, undo.data.message);
  assert.deepEqual(await snapshot(), before);
});

test('MCP two terrain hits in one transaction survive a delay between preview and commit', async () => {
  const { runtime, world } = createRealServerHarness({ commitDelay: 10 });
  const attack = { ...areaArgs, damageAmount: 2, destructionEnabled: true, destructionMode: 'obliterate' };
  const batch = await call(runtime, 'execute_operations', {
    calls: [1, 2].map(() => ({ tool: 'cast_area_attack', arguments: { ...attack } })),
  });
  assert.equal(batch.isError, false, batch.data.message);
  assert.equal(world.revision, 2);
  assert.equal(world.state.preferences.worldV2.scenes[0].sceneEvents.length, 2);
  assert.ok(batch.data.steps.every(s => s.destructionApplied && s.resolutionId));
  const health = async () => (await call(runtime, 'get_map_state')).data.tokens.map(t => t.health.current);
  assert.deepEqual(await health(), [6, 26]);
  for (const step of batch.data.steps.toReversed()) {
    const undo = await call(runtime, 'clear_area_attacks', { undoResolutionId: step.resolutionId });
    assert.equal(undo.isError, false, undo.data.message);
  }
  assert.equal(world.state.preferences.worldV2.scenes[0].sceneEvents.length, 0);
  assert.deepEqual(await health(), [10, 30]);
});

test('MCP full 360 degree sector previews and applies the same circular range', async () => {
  const { runtime } = createRealServerHarness();
  const geometry = { shape: 'sector', angleDeg: 360, origin: areaArgs.origin, rangeMeters: 30 };
  const query = await call(runtime, 'query_area_targets', geometry);
  assert.equal(query.isError, false, query.data.message);
  const ids = query.data.hitTargets.map(t => t.tokenId);
  assert.deepEqual(ids, ['tok-pc', 'tok-mob-1']);
  const hit = await call(runtime, 'cast_area_attack', { ...geometry, damageAmount: 2 });
  assert.equal(hit.isError, false, hit.data.message);
  assert.deepEqual(hit.data.affectedTokenIds, ids);
});

test('MCP preview and cast both use openings made by this impact, before falling and without extra fall damage', async () => {
  const { runtime, world } = createRealServerHarness({ floors: [
    { id: 'one', floorIndex: 0, baseElevationMeters: 0, zRange: [0, 3] },
    { id: 'two', floorIndex: 1, baseElevationMeters: 3, zRange: [3, 6],
      floorSlab: { polygon: [[420,430],[600,430],[600,600],[420,600]] } },
  ] });
  const get = () => world.state.preferences.worldV2.scenes[0];
  get().tokens[0].floorId = 'one';
  Object.assign(get().tokens[1], { floorId: 'two', elevationMeters: 3 });
  const request = { ...areaArgs, floorId: 'one', zRange: [0,6] };
  const solid = await call(runtime, 'query_area_targets', request);
  assert.deepEqual(solid.data.hitTargets.map(t => t.tokenId), ['tok-pc']);
  const blast = { ...request, destructionMode: 'progressive', destructionLayers: 1, destructionEnabled: true };
  const preview = await call(runtime, 'query_area_targets', blast);
  assert.deepEqual(preview.data.hitTargets.map(t => t.tokenId), ['tok-pc','tok-mob-1']);
  assert.equal(get().tokens[1].floorId,'two');
  const hit = await call(runtime, 'cast_area_attack', { ...blast, damageAmount: 2 });
  assert.equal(hit.isError, false, hit.data.message);
  assert.equal(hit.data.destructionTier,'L1');
  assert.equal(hit.data.craterCreated,false);
  assert.deepEqual(hit.data.affectedTokenIds,['tok-pc','tok-mob-1']);
  assert.deepEqual((await call(runtime, 'get_map_state')).data.tokens.map(t => t.health.current), [8,28]);
  assert.equal(get().tokens[1].floorId,'one');
  const undone = await call(runtime, 'clear_area_attacks', { undoResolutionId: hit.data.resolutionId });
  assert.equal(undone.isError,false,undone.data.message);
  assert.equal(get().tokens[1].floorId,'two');
});

for (const floorId of [undefined, 'one']) {
  test(`MCP explicit zRange controls preview and resolution with floorId=${floorId}`, async () => {
    const { runtime, world } = createRealServerHarness({ floors: [
      { id: 'one', kind: 'floor', floorIndex: 0, baseElevationMeters: 0, zRange: [0, 3] },
      { id: 'two', kind: 'floor', floorIndex: 1, baseElevationMeters: 3, zRange: [3, 6] },
    ] });
    const tokens = world.state.preferences.worldV2.scenes[0].tokens;
    tokens[0].floorId = 'one';
    Object.assign(tokens[1], { floorId: 'two', elevationMeters: 3 });
    const geometry = { ...areaArgs, ...(floorId ? { floorId } : {}), zRange: [2.5, 5.5] };
    const query = await call(runtime, 'query_area_targets', geometry);
    assert.equal(query.isError, false, query.data.message);
    assert.deepEqual(query.data.hitTargets.map(t => t.tokenId), ['tok-mob-1']);
    const hit = await call(runtime, 'cast_area_attack', { ...geometry, damageAmount: 2 });
    assert.equal(hit.isError, false, hit.data.message);
    assert.deepEqual(hit.data.affectedTokenIds, ['tok-mob-1']);
    assert.deepEqual((await call(runtime, 'get_map_state')).data.tokens.map(t => t.health.current), [10, 28]);
  });
}

test('real Infinite Horror integration: multi-target cast_area_attack with Chinese buff & non-add changes buff', async () => {
  const { runtime } = createRealServerHarness();

  // Multi-target AOE hitting both tok-pc (500,520) and tok-mob-1 (520,520) with damage + Chinese custom status
  const aoe = await call(runtime, 'cast_area_attack', {
    name: '烈焰风暴',
    shape: 'circle',
    origin: { x: 510, y: 520 },
    radiusMeters: 30,
    damageAmount: 2,
    damageType: 'L',
    applyStatus: { name: '炽热灼伤', category: 'debuff', stacks: 1, remainingRounds: 2 },
    narration: '烈焰席卷全场！',
  });
  assert.equal(aoe.isError, false, aoe.data.message);
  assert.equal(aoe.data.affectedTokenIds.length, 2);
  assert.equal(aoe.data.appliedStatuses[0].statusId, aoe.data.appliedStatuses[1].statusId);

  // Buff with non-add change ({ target, mode: 'set', value }) auto-caps maxStacks=1 and passes real status validation
  const buff = await call(runtime, 'add_buff', {
    tokenId: 'tok-pc',
    name: '生命锁定',
    stacks: 5,
    changes: [{ target: 'system.health.max', mode: 'set', value: 15 }],
  });
  assert.equal(buff.isError, false, buff.data.message);
  assert.equal(buff.data.stacks, 1);

  const state = await call(runtime, 'get_map_state');
  const pc = state.data.tokens.find(t => t.tokenId === 'tok-pc');
  const mob = state.data.tokens.find(t => t.tokenId === 'tok-mob-1');
  assert.ok(pc.statuses.some(s => s.name === '炽热灼伤'));
  assert.ok(mob.statuses.some(s => s.name === '炽热灼伤'));
  assert.ok(pc.statuses.some(s => s.name === '生命锁定' && s.stacks === 1));
});

test('real Infinite Horror integration: execute_operations draftState chain, preview_move_path collision, roll_dice & readOnly', async () => {
  const { runtime, world } = createRealServerHarness();

  // preview_move_path: open ground is reachable, path crossing demo-wall (y=560..590) is blocked
  const openPreview = await call(runtime, 'preview_move_path', {
    tokenId: 'tok-pc',
    x: 450,
    y: 520,
  });
  assert.equal(openPreview.isError, false, openPreview.data.message);
  assert.equal(openPreview.data.reachable, true);
  assert.equal(openPreview.data.distanceMeters, 50);

  const blockedPreview = await call(runtime, 'preview_move_path', {
    tokenId: 'tok-pc',
    x: 500,
    y: 650,
  });
  assert.equal(blockedPreview.isError, false);
  assert.equal(blockedPreview.data.reachable, false);
  assert.equal(blockedPreview.data.blockedCode, 'path_blocked');

  // Atomic combo: spawn -> add_buff -> apply_hp_change -> move -> start_combat -> next_turn
  const combo = await call(runtime, 'execute_operations', {
    name: '完整实盘连招',
    narration: '召唤机械哨兵并开战',
    calls: [
      { tool: 'spawn_token', arguments: { tokenId: 'tok-bot', name: '机械哨兵', actorType: 'summon', x: 460, y: 520, maxHp: 20 } },
      { tool: 'add_buff', arguments: { tokenId: 'tok-bot', name: '超载护盾', category: 'buff', stacks: 2 } },
      { tool: 'apply_hp_change', arguments: { tokenIds: ['tok-bot'], mode: 'damage', amount: 4 } },
      { tool: 'move_token', arguments: { tokenId: 'tok-bot', x: 440, y: 520 } },
      { tool: 'start_combat', arguments: { combatants: [{ tokenId: 'tok-pc', initiative: 20 }, { tokenId: 'tok-bot', initiative: 12 }] } },
      { tool: 'next_turn', arguments: {} },
    ],
  });
  assert.equal(combo.isError, false, combo.data.message);
  assert.equal(combo.data.status, 'committed');

  const afterCombo = await call(runtime, 'get_map_state');
  const bot = afterCombo.data.tokens.find(t => t.tokenId === 'tok-bot');
  assert.deepEqual(bot.position, { x: 440, y: 520, elevationMeters: 0 });
  assert.deepEqual(bot.health, { mode: 'simple', current: 16, max: 20 });
  assert.ok(bot.statuses.some(s => s.name === '超载护盾' && s.stacks === 2));
  assert.equal(afterCombo.data.combat.active, true);
  assert.equal(afterCombo.data.combat.currentCombatant.tokenId, 'tok-bot');

  // roll_dice writing a canonical roll message to chatSystem
  const rollRes = await call(runtime, 'roll_dice', {
    expression: '2d6+4',
    label: '高斯步枪伤害',
    postToChat: true,
  });
  assert.equal(rollRes.isError, false, rollRes.data.message);
  assert.equal(rollRes.data.status, 'committed');
  const lastChat = world.state.preferences.chatSystem.messages.at(-1);
  assert.equal(lastChat.type, 'roll');
  assert.match(lastChat.text, /高斯步枪伤害/);

  // Read-only runtime rejects writes and postToChat while permitting preview_move_path and pure roll_dice
  const ro = createRealServerHarness({ readOnly: true });
  const roPreview = await call(ro.runtime, 'preview_move_path', { tokenId: 'tok-pc', x: 460, y: 520 });
  assert.equal(roPreview.isError, false);
  assert.equal(roPreview.data.reachable, true);

  const roRoll = await call(ro.runtime, 'roll_dice', { expression: '1d20+3' });
  assert.equal(roRoll.isError, false);
  assert.equal(roRoll.data.status, 'rolled');

  const roBlocked = await call(ro.runtime, 'apply_hp_change', { tokenIds: ['tok-pc'], mode: 'damage', amount: 1 });
  assert.equal(roBlocked.isError, true);
  assert.equal(roBlocked.data.code, 'mcp_readonly');
});
