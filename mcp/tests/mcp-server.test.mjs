import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createMcpRuntime,
  createMcpHttpHandler,
  computeAreaPolygon,
  isPointInPolygon,
  rollDiceExpression,
  READONLY_TOOLS,
} from '../index.mjs';
import { forwardStdioLine } from '../src/stdio.mjs';
import { CompendiumStore } from '../../deployment/local-server/compendium-store.mjs';
import { exportCompendiumPackJson } from '../../src/content/exchange-format.js';

function createFixtureWorld() {
  return {
    worldId: 'world-test',
    revision: 3,
    state: {
      preferences: {
        combatSystem: { schemaVersion: 2, combat: null },
        entitySystem: {
          statusDefinitions: [
            { id: 'builtin-burning', name: '灼烧', category: 'debuff', scopes: ['actor', 'token'], maxStacks: 5 },
          ],
        },
        worldV2: {
          id: 'world-test',
          name: '北宋战局',
          activeSceneId: 'scene-1',
          actors: [
            { id: 'actor-hero', name: '林风', type: 'pc', system: { health: { current: 40, max: 40 } }, effects: [] },
            { id: 'actor-goblin', name: '斥候', type: 'monster', system: { health: { current: 20, max: 20 } }, effects: [] },
          ],
          scenes: [
            {
              id: 'scene-1',
              name: '北门广场',
              mapPackage: { id: 'lanzhou', version: '1.1.0' },
              tokens: [
                { id: 'tok-hero', actorId: 'actor-hero', actorLink: true, name: '林风', placement: 'map', x: 100, y: 100, elevationMeters: 0, effects: [] },
                { id: 'tok-e1', actorId: 'actor-goblin', actorLink: false, name: '斥候甲', placement: 'map', x: 100, y: 70, elevationMeters: 0, actorDelta: { system: { health: { current: 20, max: 20 } }, effects: [] }, effects: [] },
                { id: 'tok-e2', actorId: 'actor-goblin', actorLink: false, name: '斥候乙', placement: 'map', x: 240, y: 240, elevationMeters: 0, actorDelta: { system: { health: { current: 20, max: 20 } }, effects: [] }, effects: [] },
              ],
              featureStates: {
                'door-north': { open: false },
              },
              attackAreas: [],
              sceneEvents: [],
            },
            {
              id: 'scene-2',
              name: '城内军营',
              mapPackage: { id: 'lanzhou', version: '1.1.0' },
              tokens: [],
              featureStates: {},
              attackAreas: [],
              sceneEvents: [],
            },
          ],
        },
      },
    },
  };
}

function createHarness({ readOnly = false, compendiumStore = null, rulesetId = 'pf1e' } = {}) {
  const world = createFixtureWorld();
  world.state.preferences.worldV2.ruleset = { id: rulesetId, version: '1.0.0' };
  const commits = [];
  const runtime = createMcpRuntime({
    readOnly,
    compendiumStore,
    getWorld: () => world,
    getMapForScene: () => ({
      width: 500,
      height: 500,
      metersPerUnit: 0.5,
      features: [
        { id: 'door-north', name: '北城门', kind: 'door', center: [100, 40] },
      ],
    }),
    async commitOperations({ operations, operationId, sourceLabel }) {
      commits.push({ operations, operationId, sourceLabel });
      const worldV2 = world.state.preferences.worldV2;
      const getScene = sceneId => worldV2.scenes.find(s => s.id === (sceneId || worldV2.activeSceneId)) || worldV2.scenes[0];
      for (const op of operations) {
        if (op.type === 'token.move' || op.type === 'token.reposition') {
          const scene = getScene(op.payload.sceneId);
          const tok = scene.tokens.find(t => t.id === op.payload.tokenId);
          tok.x = op.payload.x;
          tok.y = op.payload.y;
        } else if (op.type === 'scene.content.replace') {
          const scene = getScene(op.payload.sceneId);
          scene.attackAreas = structuredClone(op.payload.attackAreas);
        } else if (op.type === 'status.definition.upsert') {
          world.state.preferences.entitySystem.statusDefinitions.push(op.payload.definition);
        } else if (op.type === 'status.apply') {
          const defId = op.payload.statusId;
          if (op.payload.scope === 'actor') {
            const actor = worldV2.actors.find(a => a.id === op.payload.targetId);
            actor.effects.push({ id: `eff-${defId}`, definitionId: defId, stacks: op.payload.stacks, note: op.payload.note || '' });
          } else {
            const scene = getScene(null);
            const tok = scene.tokens.find(t => t.id === op.payload.targetId);
            if (op.payload.scope === 'syntheticActor') {
              tok.actorDelta ||= { effects: [] };
              tok.actorDelta.effects ||= [];
            }
            const list = op.payload.scope === 'syntheticActor' ? tok.actorDelta.effects : tok.effects;
            list.push({ id: `eff-${defId}`, definitionId: defId, stacks: op.payload.stacks, note: op.payload.note || '' });
          }
        } else if (op.type === 'actor.upsert') {
          const idx = worldV2.actors.findIndex(a => a.id === op.payload.actor.id);
          if (idx >= 0) worldV2.actors[idx] = structuredClone(op.payload.actor);
          else worldV2.actors.push(structuredClone(op.payload.actor));
        } else if (op.type === 'token.create') {
          const scene = getScene(op.payload.sceneId);
          scene.tokens.push(structuredClone(op.payload.token));
        } else if (op.type === 'token.delete') {
          const scene = getScene(op.payload.sceneId);
          scene.tokens = scene.tokens.filter(t => t.id !== op.payload.tokenId);
        } else if (op.type === 'scene.door.use') {
          const scene = getScene(op.payload.sceneId);
          scene.featureStates[op.payload.featureId] = { open: op.payload.action === 'open' };
        } else if (op.type === 'scene.activate') {
          worldV2.activeSceneId = op.payload.sceneId;
        } else if (op.type === 'combat.replace') {
          world.state.preferences.combatSystem = structuredClone(op.payload.combatSystem);
        } else if (op.type === 'combat.advance') {
          const combat = world.state.preferences.combatSystem.combat;
          combat.turnIndex += 1;
          if (combat.turnIndex >= combat.combatants.length) {
            combat.turnIndex = 0;
            combat.round += 1;
          }
        }
      }
      world.revision += 1;
      return { revision: world.revision, results: operations.map(op => ({ action: op.type })) };
    },
  });
  return { world, commits, runtime };
}

test('MCP initialize and tools/list expose all 22 native map control and compendium tools', async () => {
  const { runtime } = createHarness();
  const init = await runtime.handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(init.result.serverInfo.name, 'rpgmap-mcp');
  assert.equal(init.result.protocolVersion, '2025-03-26');
  const listed = await runtime.handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const names = listed.result.tools.map(tool => tool.name);
  assert.equal(names.length, 22);
  for (const required of [
    'get_map_state', 'query_area_targets', 'preview_move_path', 'roll_dice',
    'search_compendium', 'get_compendium_item', 'grant_compendium_item',
    'move_token', 'cast_area_attack', 'clear_area_attacks',
    'add_buff', 'update_buff', 'remove_buff', 'apply_hp_change',
    'start_combat', 'next_turn', 'end_combat', 'spawn_token', 'remove_token', 'use_door', 'switch_scene',
    'execute_operations',
  ]) {
    assert.ok(names.includes(required), `missing tool ${required}`);
  }
});

test('get_map_state returns tokens, actors, combat, doors, health and status catalog', async () => {
  const { runtime } = createHarness();
  const reply = await runtime.handleRpcMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_map_state', arguments: {} } });
  const data = JSON.parse(reply.result.content[0].text);
  assert.equal(data.worldName, '北宋战局');
  assert.equal(data.scene.metersPerUnit, 0.5);
  assert.equal(data.tokens.length, 3);
  assert.equal(data.actors.length, 2);
  assert.equal(data.combat.active, false);
  assert.equal(data.doors.length, 1);
  assert.equal(data.doors[0].featureId, 'door-north');
  assert.equal(data.doors[0].open, false);
  assert.equal(data.tokens[0].health.current, 40);
  assert.equal(data.statusDefinitions[0].id, 'builtin-burning');
});

test('move_token commits authoritative movement and supports teleport reposition', async () => {
  const { runtime, commits, world } = createHarness();
  const reply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'move_token', arguments: { tokenId: 'tok-hero', x: 140, y: 100, movementMode: 'teleport', narration: '林风闪现突进' } },
  });
  const data = JSON.parse(reply.result.content[0].text);
  assert.equal(data.status, 'committed');
  assert.equal(data.reposition, true);
  assert.equal(data.distanceMeters, 20);
  assert.equal(world.state.preferences.worldV2.scenes[0].tokens[0].x, 140);
  assert.equal(commits[0].operations[0].type, 'token.reposition');
  assert.equal(commits[0].operations[1].type, 'chat.append');
});

test('query_area_targets accurately detects tokens in circle, sector, and rect shapes', async () => {
  const { runtime } = createHarness();
  const reply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'query_area_targets', arguments: { shape: 'sector', anchorTokenId: 'tok-hero', headingDeg: 0, rangeMeters: 20, angleDeg: 60, excludeTokenIds: ['tok-hero'] } },
  });
  const data = JSON.parse(reply.result.content[0].text);
  assert.equal(data.hitCount, 1);
  assert.equal(data.hitTargets[0].tokenId, 'tok-e1');

  const rectPoly = computeAreaPolygon({ shape: 'rect', origin: { x: 0, y: 0 }, headingDeg: 90, length: 100, width: 20 });
  assert.equal(isPointInPolygon({ x: 50, y: 0 }, rectPoly), true);
  assert.equal(isPointInPolygon({ x: 50, y: 25 }, rectPoly), false);
});

test('cast_area_attack atomically creates attack area, deals damage, applies status, and logs narration', async () => {
  const { runtime, commits, world } = createHarness();
  const reply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 6, method: 'tools/call',
    params: {
      name: 'cast_area_attack',
      arguments: {
        name: '火球术',
        shape: 'circle',
        origin: { x: 100, y: 70 },
        radiusMeters: 10,
        excludeTokenIds: ['tok-hero'],
        damageAmount: 12,
        damageType: 'fire',
        applyStatus: { name: '烈焰灼烧', category: 'debuff', remainingRounds: 2, stacks: 1 },
        narration: '火球轰击北门！',
      },
    },
  });
  const data = JSON.parse(reply.result.content[0].text);
  assert.equal(data.status, 'committed');
  assert.deepEqual(data.affectedTokenIds, ['tok-e1']);
  assert.equal(world.state.preferences.worldV2.scenes[0].attackAreas.length, 1);
  const opTypes = commits[0].operations.map(op => op.type);
  assert.deepEqual(opTypes, ['scene.content.replace', 'actor.runtime.perform', 'status.definition.upsert', 'status.apply', 'chat.append']);
  assert.equal(commits[0].operations[1].payload.operation.type, 'health.damage');
  assert.equal(commits[0].operations[1].payload.operation.damageType, 'L');
});

test('cast_area_attack with Chinese custom status hitting multiple targets reuses one deterministic statusId', async () => {
  const { runtime, commits } = createHarness();
  const reply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 60, method: 'tools/call',
    params: {
      name: 'cast_area_attack',
      arguments: {
        name: '范围灼烧',
        shape: 'circle',
        origin: { x: 100, y: 100 },
        radiusMeters: 200,
        damageAmount: 5,
        damageType: 'A',
        applyStatus: { name: '炼狱业火', category: 'debuff', stacks: 1 },
      },
    },
  });
  const data = JSON.parse(reply.result.content[0].text);
  assert.equal(data.status, 'committed');
  assert.equal(data.appliedStatuses.length, 3);
  const upserts = commits[0].operations.filter(op => op.type === 'status.definition.upsert');
  const applies = commits[0].operations.filter(op => op.type === 'status.apply');
  assert.equal(upserts.length, 1);
  assert.equal(applies.length, 3);
  for (const applyOp of applies) {
    assert.equal(applyOp.payload.statusId, upserts[0].payload.definition.id);
  }
});

test('add_buff normalizes changes.target and caps maxStacks to 1 for non-additive changes', async () => {
  const { runtime, commits } = createHarness();
  const reply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 61, method: 'tools/call',
    params: {
      name: 'add_buff',
      arguments: {
        tokenId: 'tok-hero',
        name: '钢躯固定',
        stacks: 3,
        changes: [{ attribute: 'system.health.max', mode: 'set', value: 60 }],
      },
    },
  });
  const data = JSON.parse(reply.result.content[0].text);
  assert.equal(data.status, 'committed');
  assert.equal(data.stacks, 1);
  const def = commits[0].operations[0].payload.definition;
  assert.equal(def.maxStacks, 1);
  assert.deepEqual(def.changes, [{ target: 'system.health.max', mode: 'set', value: 60 }]);
});

test('add_buff auto-creates custom definitions and update_buff/remove_buff target correct scope', async () => {
  const { runtime, commits } = createHarness();
  const addReply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 7, method: 'tools/call',
    params: { name: 'add_buff', arguments: { tokenId: 'tok-hero', name: '疾风步', category: 'buff', stacks: 2, remainingRounds: 3 } },
  });
  const added = JSON.parse(addReply.result.content[0].text);
  assert.equal(added.scope, 'actor');
  assert.equal(added.targetId, 'actor-hero');
  assert.equal(commits[0].operations[0].type, 'status.definition.upsert');
  assert.equal(commits[0].operations[1].type, 'status.apply');

  await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 8, method: 'tools/call',
    params: { name: 'update_buff', arguments: { tokenId: 'tok-hero', statusId: added.statusId, stacks: 1, remainingRounds: 2 } },
  });
  assert.equal(commits[1].operations[0].type, 'status.setStacks');

  await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 9, method: 'tools/call',
    params: { name: 'remove_buff', arguments: { tokenId: 'tok-hero', statusId: added.statusId } },
  });
  assert.equal(commits[2].operations[0].type, 'status.remove');
});

test('start_combat, next_turn, and end_combat manage initiative order and round progression', async () => {
  const { runtime, world } = createHarness();
  const startReply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 20, method: 'tools/call',
    params: {
      name: 'start_combat',
      arguments: {
        combatants: [
          { tokenId: 'tok-e1', initiative: 8 },
          { tokenId: 'tok-hero', initiative: 18 },
        ],
        narration: '北门遭遇战开始！',
      },
    },
  });
  const started = JSON.parse(startReply.result.content[0].text);
  assert.equal(started.status, 'committed');
  assert.equal(started.combat.round, 1);
  assert.equal(started.combat.currentCombatant.tokenId, 'tok-hero');

  const next1 = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 21, method: 'tools/call',
    params: { name: 'next_turn', arguments: {} },
  })).result.content[0].text);
  assert.equal(next1.combat.round, 1);
  assert.equal(next1.combat.currentCombatant.tokenId, 'tok-e1');

  const next2 = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 22, method: 'tools/call',
    params: { name: 'next_turn', arguments: {} },
  })).result.content[0].text);
  assert.equal(next2.combat.round, 2);
  assert.equal(next2.combat.currentCombatant.tokenId, 'tok-hero');

  const ended = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 23, method: 'tools/call',
    params: { name: 'end_combat', arguments: { narration: '战斗结束' } },
  })).result.content[0].text);
  assert.equal(ended.active, false);
  assert.equal(world.state.preferences.combatSystem.combat, null);
});

test('spawn_token creates summon actor + token and remove_token deletes it', async () => {
  const { runtime, commits, world } = createHarness();
  const spawnReply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 30, method: 'tools/call',
    params: {
      name: 'spawn_token',
      arguments: { name: '火元素', actorType: 'summon', x: 120, y: 110, maxHp: 35, narration: '林风召唤出火元素！' },
    },
  });
  const spawned = JSON.parse(spawnReply.result.content[0].text);
  assert.equal(spawned.status, 'committed');
  assert.equal(spawned.createdActor, true);
  assert.equal(spawned.actorType, 'summon');
  assert.deepEqual(commits[0].operations.map(op => op.type), ['actor.upsert', 'token.create', 'chat.append']);
  assert.equal(commits[0].operations[1].payload.token.actorLink, false);
  assert.equal(world.state.preferences.worldV2.scenes[0].tokens.length, 4);

  const removeReply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 31, method: 'tools/call',
    params: { name: 'remove_token', arguments: { tokenId: spawned.tokenId } },
  });
  const removed = JSON.parse(removeReply.result.content[0].text);
  assert.equal(removed.status, 'committed');
  assert.equal(world.state.preferences.worldV2.scenes[0].tokens.length, 3);
});

test('use_door and switch_scene commit authoritative door and scene operations', async () => {
  const { runtime, commits, world } = createHarness();
  const doorReply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 40, method: 'tools/call',
    params: { name: 'use_door', arguments: { featureId: 'door-north', action: 'open', tokenId: 'tok-hero', narration: '推开北城门' } },
  });
  const doorData = JSON.parse(doorReply.result.content[0].text);
  assert.equal(doorData.open, true);
  assert.equal(world.state.preferences.worldV2.scenes[0].featureStates['door-north'].open, true);
  assert.equal(commits[0].operations[0].type, 'scene.door.use');

  const switchReply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 41, method: 'tools/call',
    params: { name: 'switch_scene', arguments: { sceneId: 'scene-2', narration: '转入城内军营' } },
  });
  const switchData = JSON.parse(switchReply.result.content[0].text);
  assert.equal(switchData.sceneId, 'scene-2');
  assert.equal(world.state.preferences.worldV2.activeSceneId, 'scene-2');
  assert.equal(commits[1].operations[0].type, 'scene.activate');
});

test('execute_operations commits multi-tool combos atomically including spawn + start_combat + door', async () => {
  const { runtime, commits } = createHarness();
  const badReply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 10, method: 'tools/call',
    params: {
      name: 'execute_operations',
      arguments: {
        name: '无效连招',
        calls: [
          { tool: 'move_token', arguments: { tokenId: 'tok-hero', x: 110, y: 100 } },
          { tool: 'move_token', arguments: { tokenId: 'non-existent', x: 120, y: 100 } },
        ],
      },
    },
  });
  assert.equal(badReply.result.isError, true);
  assert.equal(commits.length, 0, 'failed batch must not commit partial operations');

  const okReply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 11, method: 'tools/call',
    params: {
      name: 'execute_operations',
      arguments: {
        name: '破门召唤开战',
        narration: '林风推开城门、召唤狼灵并进入战斗！',
        calls: [
          { tool: 'use_door', arguments: { featureId: 'door-north', action: 'open' } },
          { tool: 'spawn_token', arguments: { tokenId: 'tok-wolf', name: '狼灵', actorType: 'summon', x: 105, y: 95, maxHp: 18 } },
          { tool: 'start_combat', arguments: { combatants: [{ tokenId: 'tok-hero', initiative: 16 }, { tokenId: 'tok-wolf', initiative: 14 }, { tokenId: 'tok-e1', initiative: 10 }] } },
        ],
      },
    },
  });
  const okData = JSON.parse(okReply.result.content[0].text);
  assert.equal(okData.status, 'committed');
  assert.equal(okData.steps.length, 3);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].operations.at(-1).type, 'chat.append');

  // Draft state propagation: spawn -> add_buff -> apply_hp_change -> move -> cast_area_attack -> switch_scene
  const chainReply = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 12, method: 'tools/call',
    params: {
      name: 'execute_operations',
      arguments: {
        name: '草稿态连招',
        calls: [
          { tool: 'spawn_token', arguments: { tokenId: 'tok-draft', name: '影分身', actorType: 'summon', x: 130, y: 130, maxHp: 25 } },
          { tool: 'add_buff', arguments: { tokenId: 'tok-draft', name: '影护', category: 'buff' } },
          { tool: 'apply_hp_change', arguments: { tokenIds: ['tok-draft'], mode: 'damage', amount: 6, damageType: 'B' } },
          { tool: 'move_token', arguments: { tokenId: 'tok-draft', x: 150, y: 150, reposition: true } },
          { tool: 'cast_area_attack', arguments: { shape: 'circle', anchorTokenId: 'tok-draft', radiusMeters: 10, name: '暗影爆破' } },
          { tool: 'switch_scene', arguments: { sceneId: 'scene-2' } },
        ],
      },
    },
  });
  const chainData = JSON.parse(chainReply.result.content[0].text);
  assert.equal(chainData.status, 'committed');
  assert.equal(chainData.steps.length, 6);
  assert.deepEqual(chainData.steps[4].origin, { x: 150, y: 150 });
  assert.equal(chainData.steps[2].operationType, 'health.damage');
  assert.equal(chainData.steps[2].damageType, 'B');
});

test('preview_move_path, roll_dice, and readOnly mode work as expected', async () => {
  const { world, commits } = createHarness();
  const runtime = createMcpRuntime({
    getWorld: () => world,
    getMapForScene: () => ({ width: 500, height: 500, metersPerUnit: 0.5, features: [] }),
    commitOperations: async ({ operations }) => {
      commits.push(operations);
      return { revision: world.revision + 1, results: [] };
    },
    validateTokenMovePath: ({ waypoints }) => {
      const dest = waypoints.at(-1);
      if (dest.x > 300) return { valid: false, code: 'path_blocked', reason: '前面有墙' };
      return { valid: true, movementMode: 'walk', costMeters: 25 };
    },
  });

  const okMove = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 70, method: 'tools/call',
    params: { name: 'preview_move_path', arguments: { tokenId: 'tok-hero', x: 150, y: 100 } },
  })).result.content[0].text);
  assert.equal(okMove.reachable, true);
  assert.equal(okMove.costMeters, 25);
  assert.equal(commits.length, 0);

  const blockedMove = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 71, method: 'tools/call',
    params: { name: 'preview_move_path', arguments: { tokenId: 'tok-hero', x: 350, y: 100 } },
  })).result.content[0].text);
  assert.equal(blockedMove.reachable, false);
  assert.equal(blockedMove.blockedCode, 'path_blocked');

  const deterministic = rollDiceExpression('2d6+3', () => 4);
  assert.deepEqual(deterministic.rolls, [4, 4]);
  assert.equal(deterministic.total, 11);

  const rolledChat = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 72, method: 'tools/call',
    params: { name: 'roll_dice', arguments: { expression: '1d20+5', label: '先攻', postToChat: true } },
  })).result.content[0].text);
  assert.equal(rolledChat.status, 'committed');
  assert.equal(rolledChat.postedToChat, true);
  assert.equal(commits.length, 1);
  assert.equal(commits[0][0].type, 'chat.append');
  assert.equal(commits[0][0].payload.event, 'roll');

  // Read-only mode exposes only 4 read-only tools and rejects write operations & postToChat
  const readonlyRuntime = createMcpRuntime({
    readOnly: true,
    getWorld: () => world,
    getMapForScene: () => ({ width: 500, height: 500, metersPerUnit: 0.5, features: [] }),
    commitOperations: async () => { throw new Error('must not commit in readonly mode'); },
  });
  const roList = await readonlyRuntime.handleRpcMessage({ jsonrpc: '2.0', id: 73, method: 'tools/list' });
  assert.deepEqual(roList.result.tools.map(t => t.name).sort(), [...READONLY_TOOLS].sort());

  const roWrite = await readonlyRuntime.handleRpcMessage({
    jsonrpc: '2.0', id: 74, method: 'tools/call',
    params: { name: 'move_token', arguments: { tokenId: 'tok-hero', x: 120, y: 100 } },
  });
  assert.equal(roWrite.result.isError, true);
  assert.equal(JSON.parse(roWrite.result.content[0].text).code, 'mcp_readonly');

  const roDiceChat = await readonlyRuntime.handleRpcMessage({
    jsonrpc: '2.0', id: 75, method: 'tools/call',
    params: { name: 'roll_dice', arguments: { expression: '1d20', postToChat: true } },
  });
  assert.equal(roDiceChat.result.isError, true);
  assert.equal(JSON.parse(roDiceChat.result.content[0].text).code, 'mcp_readonly');

  const roDicePure = await readonlyRuntime.handleRpcMessage({
    jsonrpc: '2.0', id: 76, method: 'tools/call',
    params: { name: 'roll_dice', arguments: { expression: '2d6+1' } },
  });
  assert.equal(roDicePure.result.isError, undefined);
  assert.equal(JSON.parse(roDicePure.result.content[0].text).status, 'rolled');
});

test('createMcpHttpHandler handles auth, GET status, POST JSON-RPC, and disabled flag', async () => {
  const { world } = createHarness();
  const responses = [];
  const makeRes = () => ({
    status: null,
    headers: null,
    body: null,
    writeHead(status, headers) { this.status = status; this.headers = headers || {}; },
    end(chunk) { this.body = chunk ?? null; },
  });
  const sendJson = (res, status, data) => {
    res.status = status;
    res.body = data;
    responses.push({ status, data });
  };

  const handler = createMcpHttpHandler({
    enabled: true,
    mcpSecret: 'top-secret',
    allowLoopback: false,
    getWorld: () => world,
    getMapForScene: () => ({ width: 500, height: 500, metersPerUnit: 0.5, features: [] }),
    commitOperations: async () => ({ revision: world.revision + 1, results: [] }),
    readBody: async req => Buffer.from(req.rawBody || ''),
    sendJson,
  });

  // Unauthorized request returns 403
  const res403 = makeRes();
  await handler.handleRequest({ method: 'GET', headers: {}, socket: { remoteAddress: '10.0.0.5' } }, res403, new URL('http://localhost/mcp'));
  assert.equal(res403.status, 403);

  // Authorized GET returns server info & tool names
  const resGet = makeRes();
  await handler.handleRequest({ method: 'GET', headers: { authorization: 'Bearer top-secret' }, socket: { remoteAddress: '10.0.0.5' } }, resGet, new URL('http://localhost/mcp'));
  assert.equal(resGet.status, 200);
  assert.equal(resGet.body.name, 'rpgmap-mcp');
  assert.equal(resGet.body.tools.length, 22);
  assert.equal(resGet.body.readOnly, false);

  // Untrusted browser Origin is rejected on loopback without secret
  const loopbackHandler = createMcpHttpHandler({
    enabled: true,
    allowLoopback: true,
    getWorld: () => world,
    getMapForScene: () => ({ width: 500, height: 500, metersPerUnit: 0.5, features: [] }),
    commitOperations: async () => ({ revision: world.revision + 1, results: [] }),
    readBody: async req => Buffer.from(req.rawBody || ''),
    sendJson,
  });
  const resEvilOrigin = makeRes();
  await loopbackHandler.handleRequest({ method: 'GET', headers: { origin: 'https://evil.example' }, socket: { remoteAddress: '127.0.0.1' } }, resEvilOrigin, new URL('http://localhost/mcp'));
  assert.equal(resEvilOrigin.status, 403);

  const resEvilOptions = makeRes();
  await loopbackHandler.handleRequest({ method: 'OPTIONS', headers: { origin: 'https://evil.example' }, socket: { remoteAddress: '127.0.0.1' } }, resEvilOptions, new URL('http://localhost/mcp'));
  assert.equal(resEvilOptions.status, 403);

  const resLocalOptions = makeRes();
  await loopbackHandler.handleRequest({ method: 'OPTIONS', headers: { origin: 'http://127.0.0.1:30000' }, socket: { remoteAddress: '127.0.0.1' } }, resLocalOptions, new URL('http://localhost/mcp'));
  assert.equal(resLocalOptions.status, 204);
  assert.equal(resLocalOptions.headers['Access-Control-Allow-Origin'], 'http://127.0.0.1:30000');

  // Disabled handler returns 404
  const disabledHandler = createMcpHttpHandler({
    enabled: false,
    getWorld: () => world,
    getMapForScene: () => ({}),
    commitOperations: async () => ({ revision: 1, results: [] }),
    readBody: async () => Buffer.from(''),
    sendJson,
  });
  const res404 = makeRes();
  await disabledHandler.handleRequest({ method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } }, res404, new URL('http://localhost/mcp'));
  assert.equal(res404.status, 404);
});

test('stdio bridge wraps non-200 HTTP errors as valid JSON-RPC 2.0 error responses', async () => {
  const reply = await forwardStdioLine(
    JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list' }),
    {
      endpointUrl: 'http://127.0.0.1:30000/mcp',
      fetchImpl: async () => ({
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ error: 'mcp_auth_required', message: 'MCP 访问需要本机连接或提供有效的 GM/MCP 密钥' }),
      }),
    },
  );
  assert.equal(reply.jsonrpc, '2.0');
  assert.equal(reply.id, 99);
  assert.equal(reply.error.code, -32001);
  assert.match(reply.error.message, /403/);
  assert.equal(reply.error.data.error, 'mcp_auth_required');
});

test('roll_dice supports blind and visibility="blind"|"gm" for single and batch rolls', async () => {
  const { runtime, commits } = createHarness();

  const singleBlind = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 201,
    method: 'tools/call',
    params: {
      name: 'roll_dice',
      arguments: {
        expression: '1d20+5',
        label: 'GM 暗骰察觉',
        blind: true,
        postToChat: true,
      },
    },
  });
  const singlePayload = JSON.parse(singleBlind.result.content[0].text);
  assert.equal(singlePayload.status, 'committed');
  assert.equal(singlePayload.blind, true);
  assert.equal(singlePayload.visibility, 'gm');
  const lastSingleOp = commits.at(-1).operations[0];
  assert.equal(lastSingleOp.type, 'chat.append');
  assert.equal(lastSingleOp.payload.data.kind, 'dice-roll');
  assert.equal(lastSingleOp.payload.data.visibility, 'gm');

  const batchBlind = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 202,
    method: 'tools/call',
    params: {
      name: 'roll_dice',
      arguments: {
        expressions: [
          { label: '命中', expression: '1d20+7' },
          { label: '伤害', expression: '2d6+4' },
        ],
        visibility: 'blind',
        postToChat: true,
      },
    },
  });
  const batchPayload = JSON.parse(batchBlind.result.content[0].text);
  assert.equal(batchPayload.blind, true);
  assert.equal(batchPayload.visibility, 'gm');
  const lastBatchOp = commits.at(-1).operations[0];
  assert.equal(lastBatchOp.payload.data.kind, 'dice-roll-batch');
  assert.equal(lastBatchOp.payload.data.visibility, 'gm');

  const invalidVis = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 203,
    method: 'tools/call',
    params: {
      name: 'roll_dice',
      arguments: {
        expression: '1d20',
        visibility: 'secret-invalid',
      },
    },
  });
  assert.equal(invalidVis.result.isError, true);
});

test('search_compendium, get_compendium_item, and grant_compendium_item work on-demand with compact summaries and readonly gating', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-mcp-compendium-'));
  try {
    const compendiumStore = new CompendiumStore({ userDir: tempDir });
    await compendiumStore.initialize();
    const longDescription = '这是一段极长的自创法术描述文本，专门用于测试 search_compendium 只返回八十字以内的精简摘要而不会把完整原文塞进大语言模型上下文窗口，确保栖羽终端零上下文膨胀。';
    await compendiumStore.importPack(exportCompendiumPackJson({
      rulesetId: 'pf1e',
      category: 'mixed',
      packId: 'mcp-test-pack',
      name: 'MCP 测试扩展包',
      items: [
        {
          id: 'mcp-meteor-burst',
          name: '流星爆裂（5环）',
          description: longDescription,
          category: 'spell',
          rangeMeters: 24,
          cost: { type: 'spellSlot', spellLevel: 5, label: '5 环法术位' },
          targeting: { mode: 'circle', sizeMeters: 6 },
          check: { kind: 'save', saveAbility: 'ref', dc: 18, saveOutcome: 'half' },
          effects: { damage: [{ formula: '10d6', damageType: '火焰' }] },
        },
        {
          id: 'mcp-healing-elixir',
          name: '高等生命药剂',
          description: '饮用后立即回复 4d8+8 点生命值。',
          usable: true,
          quantity: 2,
          weight: 0.5,
        },
      ],
    }));

    assert.ok(READONLY_TOOLS.includes('search_compendium'));
    assert.ok(READONLY_TOOLS.includes('get_compendium_item'));
    assert.ok(!READONLY_TOOLS.includes('grant_compendium_item'));

    // Read-only runtime allows search_compendium and get_compendium_item, blocks grant_compendium_item
    const ro = createHarness({ readOnly: true, compendiumStore, rulesetId: 'pf1e' });
    const roSearch = await ro.runtime.handleRpcMessage({
      jsonrpc: '2.0',
      id: 301,
      method: 'tools/call',
      params: {
        name: 'search_compendium',
        arguments: { query: '流星', category: 'spells', spellLevel: 5, limit: 10 },
      },
    });
    assert.equal(roSearch.result.isError, undefined);
    const searchBody = JSON.parse(roSearch.result.content[0].text);
    assert.equal(searchBody.rulesetId, 'pf1e');
    assert.equal(searchBody.total, 1);
    assert.equal(searchBody.items.length, 1);
    assert.equal(searchBody.items[0].id, 'mcp-meteor-burst');
    assert.equal(searchBody.items[0].spellLevel, 5);
    assert.ok(searchBody.items[0].summary.length <= 80);
    assert.equal(searchBody.items[0].description, undefined);
    assert.equal(searchBody.items[0].effects, undefined);

    const roGet = await ro.runtime.handleRpcMessage({
      jsonrpc: '2.0',
      id: 302,
      method: 'tools/call',
      params: {
        name: 'get_compendium_item',
        arguments: { itemId: 'mcp-meteor-burst', packId: 'mcp-test-pack' },
      },
    });
    const getBody = JSON.parse(roGet.result.content[0].text);
    assert.equal(getBody.item.id, 'mcp-meteor-burst');
    assert.equal(getBody.item.description, longDescription);
    assert.equal(getBody.item.check.dc, 18);
    assert.equal(getBody.item.rangeMeters, 24);

    const roGrant = await ro.runtime.handleRpcMessage({
      jsonrpc: '2.0',
      id: 303,
      method: 'tools/call',
      params: {
        name: 'grant_compendium_item',
        arguments: { actorId: 'actor-hero', itemId: 'mcp-meteor-burst' },
      },
    });
    assert.equal(roGrant.result.isError, true);
    const roGrantErr = JSON.parse(roGrant.result.content[0].text);
    assert.equal(roGrantErr.code, 'mcp_readonly');

    // Read-write runtime grants spells (actor.action.upsert) and items (inventory.upsert)
    const rw = createHarness({ readOnly: false, compendiumStore, rulesetId: 'pf1e' });
    const grantSpell = await rw.runtime.handleRpcMessage({
      jsonrpc: '2.0',
      id: 304,
      method: 'tools/call',
      params: {
        name: 'grant_compendium_item',
        arguments: { actorId: 'actor-hero', itemId: 'mcp-meteor-burst', narration: '林风领悟了流星爆裂！' },
      },
    });
    const grantSpellBody = JSON.parse(grantSpell.result.content[0].text);
    assert.equal(grantSpellBody.status, 'committed');
    assert.equal(grantSpellBody.operationType, 'actor.action.upsert');
    assert.equal(rw.commits.at(-1).operations[0].type, 'actor.action.upsert');
    assert.equal(rw.commits.at(-1).operations[0].payload.actorId, 'actor-hero');
    assert.equal(rw.commits.at(-1).operations[0].payload.action.id, 'mcp-meteor-burst');
    assert.equal(rw.commits.at(-1).operations[1].type, 'chat.append');

    const grantItem = await rw.runtime.handleRpcMessage({
      jsonrpc: '2.0',
      id: 305,
      method: 'tools/call',
      params: {
        name: 'grant_compendium_item',
        arguments: { actorId: 'actor-hero', itemId: 'mcp-healing-elixir' },
      },
    });
    const grantItemBody = JSON.parse(grantItem.result.content[0].text);
    assert.equal(grantItemBody.status, 'committed');
    assert.equal(grantItemBody.operationType, 'actor.runtime.perform');
    assert.equal(rw.commits.at(-1).operations[0].payload.operation.type, 'inventory.upsert');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
