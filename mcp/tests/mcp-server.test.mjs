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
import { TOOL_PROFILES } from '../src/tool-profiles.mjs';
import { parseStdioArgs, forwardStdioLine } from '../src/stdio.mjs';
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

function createHarness({ readOnly = false, compendiumStore = null, rulesetId = 'pf1e', getRuleset = undefined, getUndoMove } = {}) {
  const world = createFixtureWorld();
  world.state.preferences.worldV2.ruleset = { id: rulesetId, version: '1.0.0' };
  const commits = [];
  const runtime = createMcpRuntime({
    getUndoMove,
    readOnly,
    compendiumStore,
    ...(typeof getRuleset === 'function' ? { getRuleset } : {}),
    getWorld: () => world,
    getMapForScene: () => ({
      width: 500,
      height: 500,
      metersPerUnit: 0.5,
      features: [
        { id: 'door-north', name: '北城门', kind: 'door', center: [100, 40], capabilities: { openable: true } },
        { id: 'gate-sign', name: '北城门牌', kind: 'door', center: [101, 40] },
      ],
    }),
    async commitOperations({ operations, operationId, sourceLabel, sceneOrigin }) {
      commits.push({ operations, operationId, sourceLabel, sceneOrigin });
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
        } else if (op.type === 'token.upsert') {
          const scene = getScene(op.payload.sceneId);
          const idx = scene.tokens.findIndex(t => t.id === op.payload.token.id);
          if (idx >= 0) scene.tokens[idx] = structuredClone(op.payload.token);
          else scene.tokens.push(structuredClone(op.payload.token));
        } else if (op.type === 'actor.metadata.update') {
          const actor = worldV2.actors.find(a => a.id === op.payload.actorId);
          if (actor) Object.assign(actor, op.payload.changes);
        } else if (op.type === 'actor.instances.detach') {
          const actor = worldV2.actors.find(a => a.id === op.payload.actorId);
          if (actor) {
            if (op.payload.actorType !== undefined) actor.type = op.payload.actorType;
            if (op.payload.disposition !== undefined) actor.disposition = op.payload.disposition;
          }
        } else if (op.type === 'token.delete') {
          const scene = getScene(op.payload.sceneId);
          scene.tokens = scene.tokens.filter(t => t.id !== op.payload.tokenId);
        } else if (op.type === 'scene.door.use') {
          const scene = getScene(op.payload.sceneId);
          scene.featureStates[op.payload.featureId] = { open: op.payload.action === 'open' };
        } else if (op.type === 'scene.activate') {
          worldV2.activeSceneId = op.payload.sceneId;
        } else if (op.type === 'token.access.patch') {
          const scene = getScene(op.payload.sceneId);
          const tok = scene.tokens.find(t => t.id === op.payload.tokenId);
          if (tok && op.payload.patch?.visibility) {
            tok.visibility = { ...(tok.visibility || {}), ...op.payload.patch.visibility };
          }
        } else if (op.type === 'marker.upsert') {
          const scene = getScene(op.payload.sceneId);
          scene.markers = Array.isArray(scene.markers) ? scene.markers : [];
          const idx = scene.markers.findIndex(m => m.id === op.payload.marker.id);
          if (idx < 0) scene.markers.push(structuredClone(op.payload.marker));
          else scene.markers[idx] = structuredClone(op.payload.marker);
        } else if (op.type === 'marker.delete') {
          const scene = getScene(op.payload.sceneId);
          scene.markers = (scene.markers || []).filter(m => m.id !== op.payload.markerId);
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

test('MCP initialize and tools/list expose native map control and game tools', async () => {
  const { runtime } = createHarness();
  const init = await runtime.handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(init.result.serverInfo.name, 'rpgmap-mcp');
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.match(init.result.instructions, /search_compendium/);
  assert.match(init.result.instructions, /post_narration/);
  assert.match(init.result.instructions, /spend_resource/);
  assert.match(init.result.instructions, /rest_actor/);
  for (const name of ['manage_party','manage_trigger','cast_spell']) assert.ok(init.result.instructions.includes(name));
  const listed = await runtime.handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const names = listed.result.tools.map(tool => tool.name);
  assert.equal(names.length, 55);
  assert.equal(READONLY_TOOLS.length, 18);
  for (const required of [
    'preview_rule_card', 'apply_rule_card', 'weapon_attack', 'manage_affiliation', 'review_actor_edit',
    'get_map_state', 'get_actor_sheet', 'query_area_targets', 'preview_move_path', 'roll_dice',
    'search_compendium', 'get_compendium_item', 'grant_compendium_item',
    'move_token', 'cast_area_attack', 'clear_area_attacks',
    'add_buff', 'update_buff', 'remove_buff', 'apply_hp_change',
    'start_combat', 'next_turn', 'end_combat', 'spawn_token', 'remove_token', 'use_door', 'switch_scene',
    'post_narration', 'spend_resource', 'rest_actor',
    'set_party_movement_locked', 'undo_move', 'group_check',
    'manage_trigger',
    'manage_party',
    'cast_spell',
    'combat_maneuver',
    'set_token_visibility', 'add_marker', 'remove_marker',
    'execute_operations',
    'award_xp', 'preview_level_up', 'apply_level_up',
    'list_audio_playlists', 'play_audio', 'push_handout', 'ping_map',
    'set_actor_disposition', 'transition_scene_tokens',
    'list_scene_portals', 'use_portal', 'manage_lights', 'traverse_window', 'set_window_shutter',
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
  assert.deepEqual(opTypes, ['scene.content.replace', 'status.definition.upsert', 'scene.area.resolve', 'chat.append']);
  const { payload } = commits[0].operations[2];
  assert.equal(payload.woundType, 'L');
  assert.deepEqual(payload.targetIds, ['tok-e1']);
  assert.equal(payload.formula, '12');
  assert.equal(payload.status.statusId, commits[0].operations[1].payload.definition.id);
  assert.deepEqual(payload.status.duration, { unit: 'rounds', value: 2 });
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
  const applies = commits[0].operations.filter(op => op.type === 'scene.area.resolve');
  assert.equal(upserts.length, 1);
  assert.equal(applies.length, 1);
  assert.equal(applies[0].payload.targetIds.length, 3);
  assert.equal(applies[0].payload.status.statusId, upserts[0].payload.definition.id);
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
  assert.deepEqual(commits[0].operations[1].payload.duration, { unit: 'rounds', initial: 3, remaining: 3 });

  await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 8, method: 'tools/call',
    params: { name: 'update_buff', arguments: { tokenId: 'tok-hero', statusId: added.statusId, stacks: 1, remainingRounds: 2 } },
  });
  assert.equal(commits[1].operations[0].type, 'status.setStacks');
  assert.deepEqual(commits[1].operations[0].payload.duration, { unit: 'rounds', initial: 2, remaining: 2 });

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

test('MCP scene selection distinguishes current turn order, GM inspection, invalid references and draft activation', async () => {
  const { runtime, world, commits } = createHarness();
  const call = async (name, args) => {
    const rpc = await runtime.handleRpcMessage({ jsonrpc: '2.0', id: 101, method: 'tools/call', params: { name, arguments: args } });
    const response = JSON.parse(rpc.result.content[0].text);
    assert.equal(Boolean(rpc.result.isError), response.status === 'error');
    return response;
  };
  world.state.preferences.combatSystem.combat = { state: 'active', round: 1, turnIndex: 0, combatants: [{ id: 'hero', tokenId: 'tok-hero' }] };
  const other = await call('get_map_state', { sceneId: 'scene-2' });
  assert.equal(other.sceneId, 'scene-2');
  assert.equal(other.activeSceneId, 'scene-1');
  assert.equal(other.combat.active, false);
  assert.equal((await call('get_map_state', {})).combat.active, true);
  assert.equal((await call('get_map_state', { sceneId: ['scene-2'] })).code, 'invalid_scene_id');
  assert.equal((await call('get_map_state', { sceneId: 'missing' })).code, 'scene_not_found');
  assert.equal((await call('play_audio', { sceneId: 'scene-2', ambienceId: 'rain' })).code, 'scene_not_active');
  assert.equal((await call('push_handout', { sceneId: 'scene-2', title: '密函', content: '正文' })).code, 'scene_not_active');
  assert.equal((await call('execute_operations', { sceneId: 'scene-2', calls: [
    { tool: 'clear_area_attacks', arguments: {} },
  ] })).code, 'scene_not_active');
  assert.equal((await call('execute_operations', { calls: [
    { tool: 'switch_scene', arguments: { sceneId: 'scene-2' } },
    { tool: 'clear_area_attacks', arguments: { sceneId: 'scene-1' } },
  ] })).code, 'scene_not_active');
  assert.equal(commits.length, 0);
  assert.equal(world.state.preferences.worldV2.activeSceneId, 'scene-1');
  const ok = await call('execute_operations', { sceneId: 'scene-1', calls: [
    { tool: 'switch_scene', arguments: { sceneId: 'scene-2' } },
    { tool: 'clear_area_attacks', arguments: {} },
  ] });
  assert.equal(ok.status, 'committed');
  assert.equal(ok.sceneId, 'scene-2');
  assert.equal(ok.operationId, commits[0].operationId);
  assert.deepEqual(commits[0].sceneOrigin, { worldId: 'world-test', activeSceneId: 'scene-1' });
  assert.equal(commits[0].operations[1].payload.sceneId, 'scene-2');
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

  // Read-only mode exposes only safe queries and rejects write operations & postToChat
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
    audioPackStore: { listPacks: async () => [{ packId: 'town-ambience' }] },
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
  assert.equal(resGet.body.tools.length, 55);
  assert.equal(resGet.body.readOnly, false);

  const audio = makeRes();
  await handler.handleRequest({
    method: 'POST', headers: { authorization: 'Bearer top-secret', 'content-type': 'application/json' },
    socket: { remoteAddress: '10.0.0.5' },
    rawBody: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_audio_playlists', arguments: {} } }),
  }, audio, new URL('http://localhost/mcp'));
  assert.equal(audio.status, 200);
  assert.deepEqual(JSON.parse(audio.body.result.content[0].text).packs, [{ packId: 'town-ambience' }]);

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
    assert.equal(rw.commits.at(-1).operations[0].payload.operation.type, 'item.upsert');

    // customItem story prop grant without compendium lookup
    const grantCustom = await rw.runtime.handleRpcMessage({
      jsonrpc: '2.0',
      id: 306,
      method: 'tools/call',
      params: {
        name: 'grant_compendium_item',
        arguments: {
          actorId: 'actor-hero',
          customItem: { name: '生锈的地下室钥匙', description: '似乎能打开酒馆后门', quantity: 1 },
          narration: '林风在桌上捡到了生锈的地下室钥匙。',
        },
      },
    });
    const grantCustomBody = JSON.parse(grantCustom.result.content[0].text);
    assert.equal(grantCustomBody.status, 'committed');
    assert.equal(grantCustomBody.custom, true);
    assert.equal(grantCustomBody.category, 'items');
    assert.equal(rw.commits.at(-1).operations[0].payload.operation.type, 'item.upsert');
    assert.equal(rw.commits.at(-1).operations[0].payload.operation.item.name, '生锈的地下室钥匙');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('MCP full story & combat loop tools: get_actor_sheet, post_narration, spend_resource, rest_actor, set_token_visibility, markers, tempHp/nonlethal', async () => {
  const { world, commits, runtime } = createHarness({ rulesetId: 'pf1e' });
  const hero = world.state.preferences.worldV2.actors[0];
  hero.system = {
    spellcasting: { spellSlots: { '1': { max: 4 }, '3': { max: 2 } } },
    resources: [{ id: 'ki-pool', name: '气池', max: 5 }],
    inventory: [
      { id: 'wand-cure', name: '治疗轻伤魔杖', quantity: 1, equipped: true, charges: { current: 8, max: 50 } },
    ],
    features: [{ id: 'feat-dodge', name: '闪避', category: 'combat' }],
    runtime: {
      health: { current: 22, maxOverride: 30, temp: 5, nonlethal: 3 },
      spellSlots: { '1': { current: 3, maxOverride: null }, '3': { current: 2, maxOverride: null } },
      resources: { 'ki-pool': { current: 4, maxOverride: null } },
      customResources: [],
    },
  };
  hero.actions = [
    { id: 'act-fireball', name: '火球术', category: 'spell', cost: { spellLevel: 3, actionType: 'standard' }, targeting: { rangeMeters: 120 } },
  ];

  // 1. get_actor_sheet (readonly, works by tokenId or actorId)
  const sheetRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 401,
    method: 'tools/call',
    params: { name: 'get_actor_sheet', arguments: { tokenId: 'tok-hero' } },
  });
  const sheet = JSON.parse(sheetRes.result.content[0].text);
  assert.equal(sheet.actorId, 'actor-hero');
  assert.equal(sheet.tokenId, 'tok-hero');
  assert.equal(sheet.health.current, 22);
  assert.equal(sheet.health.temp, 5);
  assert.equal(sheet.health.nonlethal, 3);
  assert.equal(sheet.spellSlots.length, 2);
  assert.equal(sheet.resources[0].id, 'ki-pool');
  assert.equal(sheet.inventory[0].charges.current, 8);
  assert.equal(sheet.actions[0].spellLevel, 3);

  // 2. post_narration (public + gm whisper)
  const narrRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 402,
    method: 'tools/call',
    params: { name: 'post_narration', arguments: { speaker: '酒馆老板', text: '北边废墟昨晚传出怪声。', visibility: 'public' } },
  });
  const narrBody = JSON.parse(narrRes.result.content[0].text);
  assert.equal(narrBody.status, 'committed');
  assert.equal(narrBody.visibility, 'public');
  assert.equal(commits.at(-1).operations[0].type, 'chat.append');
  assert.equal(commits.at(-1).operations[0].payload.data.speaker, '酒馆老板');

  // 3. spend_resource (spellLevel, resourceId, itemId consume & restore)
  const spendSpell = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 403,
    method: 'tools/call',
    params: { name: 'spend_resource', arguments: { actorId: 'actor-hero', spellLevel: 3, delta: -1 } },
  });
  assert.equal(JSON.parse(spendSpell.result.content[0].text).resourceKind, 'spellSlot');
  assert.deepEqual(commits.at(-1).operations[0].payload.operation, { type: 'spellSlot.step', level: 3, amount: -1 });

  await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 404,
    method: 'tools/call',
    params: { name: 'spend_resource', arguments: { actorId: 'actor-hero', resourceId: 'ki-pool', delta: -2 } },
  });
  assert.deepEqual(commits.at(-1).operations[0].payload.operation, { type: 'resource.step', resourceId: 'ki-pool', amount: -2 });

  await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 405,
    method: 'tools/call',
    params: { name: 'spend_resource', arguments: { actorId: 'actor-hero', itemId: 'wand-cure', delta: -1 } },
  });
  assert.deepEqual(commits.at(-1).operations[0].payload.operation, { type: 'item.consume', itemId: 'wand-cure', amount: 1 });

  await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 406,
    method: 'tools/call',
    params: { name: 'spend_resource', arguments: { actorId: 'actor-hero', itemId: 'wand-cure', delta: 5 } },
  });
  assert.equal(commits.at(-1).operations[0].payload.operation.type, 'item.upsert');
  assert.equal(commits.at(-1).operations[0].payload.operation.item.charges.current, 13);

  // 4. rest_actor
  const restRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 407,
    method: 'tools/call',
    params: { name: 'rest_actor', arguments: { actorIds: ['actor-hero'] } },
  });
  assert.equal(JSON.parse(restRes.result.content[0].text).status, 'committed');
  assert.deepEqual(commits.at(-1).operations[0].payload.operation, { type: 'rest.long' });

  // 5. set_token_visibility
  const visRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 408,
    method: 'tools/call',
    params: { name: 'set_token_visibility', arguments: { tokenId: 'tok-e1', visibility: 'gm', narration: '伏兵隐入阴影。' } },
  });
  assert.equal(JSON.parse(visRes.result.content[0].text).visibility, 'gm');
  assert.equal(commits.at(-1).operations[0].type, 'token.access.patch');
  assert.equal(commits.at(-1).operations[0].payload.patch.visibility.mode, 'gm');

  // 6. add_marker & remove_marker + get_map_state markers check
  const addM = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 409,
    method: 'tools/call',
    params: { name: 'add_marker', arguments: { x: 250, y: 300, label: '隐秘绊线', kind: 'trap', visibility: 'gm' } },
  });
  const addMBody = JSON.parse(addM.result.content[0].text);
  assert.equal(addMBody.status, 'committed');
  assert.equal(addMBody.kind, 'trap');
  assert.equal(addMBody.visibility, 'gm');

  const mapState = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 410,
    method: 'tools/call',
    params: { name: 'get_map_state', arguments: {} },
  })).result.content[0].text);
  assert.equal(mapState.markers.length, 1);
  assert.equal(mapState.markers[0].markerId, addMBody.markerId);

  const remM = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 411,
    method: 'tools/call',
    params: { name: 'remove_marker', arguments: { markerId: addMBody.markerId } },
  });
  assert.equal(JSON.parse(remM.result.content[0].text).status, 'committed');
  assert.equal(commits.at(-1).operations[0].type, 'marker.delete');

  // 7. apply_hp_change enhanced modes: tempHp (add & set) and nonlethal
  await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 412,
    method: 'tools/call',
    params: { name: 'apply_hp_change', arguments: { tokenIds: ['tok-hero'], mode: 'tempHp', amount: 12 } },
  });
  assert.deepEqual(commits.at(-1).operations[0].payload.operation, { type: 'health.healing', amount: 12, damageType: 'temp' });

  await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 413,
    method: 'tools/call',
    params: { name: 'apply_hp_change', arguments: { tokenIds: ['tok-hero'], mode: 'tempHp', tempHpMode: 'set', amount: 0 } },
  });
  assert.deepEqual(commits.at(-1).operations[0].payload.operation, { type: 'health.runtime', operation: { type: 'set-temp', value: 0 } });

  await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 414,
    method: 'tools/call',
    params: { name: 'apply_hp_change', arguments: { tokenIds: ['tok-e1'], mode: 'nonlethal', amount: 7 } },
  });
  assert.deepEqual(commits.at(-1).operations[0].payload.operation, { type: 'health.damage', amount: 7, damageType: 'nonlethal' });

  // 8. execute_operations batching with new write tools
  const batchRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 415,
    method: 'tools/call',
    params: {
      name: 'execute_operations',
      arguments: {
        name: '伏兵现形与线索标记',
        calls: [
          { tool: 'set_token_visibility', arguments: { tokenId: 'tok-e1', visibility: 'public' } },
          { tool: 'add_marker', arguments: { markerId: 'clue-1', x: 180, y: 180, label: '暗门机关', kind: 'note' } },
          { tool: 'post_narration', arguments: { speaker: '旁白', text: '伏兵从阴影中跃出！' } },
          { tool: 'remove_marker', arguments: { markerId: 'clue-1' } },
        ],
      },
    },
  });
  const batchBody = JSON.parse(batchRes.result.content[0].text);
  assert.equal(batchBody.status, 'committed');
  assert.equal(batchBody.steps.length, 4);

  // 9. Read-only mode allows get_actor_sheet and preview_level_up and blocks all write tools
  const ro = createHarness({ readOnly: true, rulesetId: 'pf1e' });
  const roList = await ro.runtime.handleRpcMessage({ jsonrpc: '2.0', id: 416, method: 'tools/list' });
  assert.equal(roList.result.tools.length, READONLY_TOOLS.length);
  assert.ok(roList.result.tools.some(t => t.name === 'get_actor_sheet'));
  assert.ok(roList.result.tools.some(t => t.name === 'preview_level_up'));
  assert.ok(roList.result.tools.some(t => t.name === 'list_audio_playlists'));
  const roBlocked = await ro.runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 417,
    method: 'tools/call',
    params: { name: 'post_narration', arguments: { text: 'should block' } },
  });
  assert.equal(roBlocked.result.isError, true);
});

test('Phase A MCP progression tools: award_xp, preview_level_up, apply_level_up end-to-end', async () => {
  const { pf1eRuleset } = await import('../../src/rulesets/pf1e/index.js');
  assert.ok(READONLY_TOOLS.includes('preview_level_up'));
  assert.ok(!READONLY_TOOLS.includes('award_xp'));
  assert.ok(!READONLY_TOOLS.includes('apply_level_up'));

  const h = createHarness({ rulesetId: 'pf1e', getRuleset: () => pf1eRuleset });
  const awardRes = await h.runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 501,
    method: 'tools/call',
    params: {
      name: 'award_xp',
      arguments: {
        actorIds: ['actor-hero'],
        amount: 2000,
        track: 'medium',
        reason: '击退哥布林伏兵',
      },
    },
  });
  const awardBody = JSON.parse(awardRes.result.content[0].text);
  assert.equal(awardBody.status, 'committed');
  assert.equal(awardBody.actors[0].xp, 2000);
  assert.equal(awardBody.actors[0].canLevelUp, true);

  const previewRes = await h.runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 502,
    method: 'tools/call',
    params: {
      name: 'preview_level_up',
      arguments: {
        actorId: 'actor-hero',
        classId: 'fighter',
        hpMode: 'average',
        favoredBonus: 'hp',
      },
    },
  });
  const previewBody = JSON.parse(previewRes.result.content[0].text);
  assert.equal(previewBody.preview.ok, true);
  assert.equal(previewBody.preview.classId, 'fighter');
  assert.ok(previewBody.preview.hpGain > 0);

  const applyRes = await h.runtime.handleRpcMessage({
    jsonrpc: '2.0',
    id: 503,
    method: 'tools/call',
    params: {
      name: 'apply_level_up',
      arguments: {
        actorId: 'actor-hero',
        classId: 'fighter',
        hpMode: 'average',
        favoredBonus: 'hp',
      },
    },
  });
  const applyBody = JSON.parse(applyRes.result.content[0].text);
  assert.equal(applyBody.status, 'committed');
  assert.equal(applyBody.preview.after.hpMax, previewBody.preview.after.hpMax);
  assert.equal(applyBody.preview.after.bab, previewBody.preview.after.bab);
  assert.equal(applyBody.audit.hpGain, previewBody.preview.hpGain);
});

test('MCP creation shares point buy and level-one progression, requires confirmation and respects read-only sessions', async () => {
  const { pf1eRuleset } = await import('../../src/rulesets/pf1e/index.js');
  const session = readOnly => createHarness({ getRuleset: () => pf1eRuleset, readOnly });
  const call = async (h, name, args) => (await h.runtime.handleRpcMessage({
    jsonrpc:'2.0', id:530, method:'tools/call', params:{name,arguments:args},
  })).result;
  const args = {
    classId:'fighter',
    createCharacter:pf1eRuleset.progression.characterBuilder.defaults('新战士'),
    chosenFeatures:['feat-power-attack'], skillAllocations:{climb:1},
  };
  const h = session(false);
  const actors = h.world.state.preferences.worldV2.actors;
  const previous = structuredClone(actors);
  const preview = JSON.parse((await call(h,'preview_level_up',args)).content[0].text);
  assert.equal(preview.preview.ok,true);
  assert.equal(preview.preview.after.hpMax,13);
  assert.equal(preview.character.attributes.str,17);
  assert.deepEqual(actors,previous);
  assert.equal((await call(h,'apply_level_up',args)).isError,true);
  const confirmed = {...args,confirmCreation:true};
  for (const bad of [
    {actorId:'actor-hero'}, {classId:'missing'}, {chosenFeatures:[]},
    {skillAllocations:{climb:2}}, {createCharacter:{...args.createCharacter,budget:10}},
  ]) assert.equal((await call(h,'apply_level_up',{...confirmed,...bad})).isError,true);
  assert.equal(h.commits.length,0);
  const ro = session(true);
  assert.equal(JSON.parse((await call(ro,'preview_level_up',args)).content[0].text).preview.ok,true);
  assert.equal((await call(ro,'apply_level_up',confirmed)).isError,true);
  assert.equal(ro.commits.length,0);
  const saved = JSON.parse((await call(h,'apply_level_up',confirmed)).content[0].text);
  assert.equal(h.commits.length,1);
  assert.equal(h.commits[0].operations.length,1);
  assert.deepEqual(actors.slice(0,-1),previous);
  const pc = actors.at(-1);
  assert.equal(pc.id,saved.actorId);
  assert.equal(pc.name,'新战士');
  assert.equal(pc.type,'pc');
  assert.equal(pc.system.identity.level,1);
  assert.equal(pc.system.health.max,preview.preview.after.hpMax);
  assert.equal(pc.system.skills.find(s=>s.id==='climb').ranks,1);
});

test('Phase C MCP tools: list_audio_playlists, play_audio, push_handout, ping_map', async () => {
  assert.ok(READONLY_TOOLS.includes('list_audio_playlists'));
  assert.ok(!READONLY_TOOLS.includes('play_audio'));
  assert.ok(!READONLY_TOOLS.includes('push_handout'));
  assert.ok(!READONLY_TOOLS.includes('ping_map'));

  const world = createFixtureWorld();
  let lastAudio = null;
  let lastHandout = null;
  let lastPing = null;
  const runtime = createMcpRuntime({
    getWorld: () => world,
    getMapForScene: () => ({ width: 500, height: 500, metersPerUnit: 0.5, features: [] }),
    commitOperations: async () => ({ revision: world.revision + 1, results: [] }),
    audioPackStore: { listPacks: async () => [{ packId: 'test-bgm', name: '测试歌单', tracks: [{ id: 't1', title: '主题曲' }] }] },
    onAudioSync: async payload => { lastAudio = payload; },
    onPushHandout: async payload => { lastHandout = payload; },
    onPingMap: async payload => { lastPing = payload; },
  });

  const listRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 601, method: 'tools/call', params: { name: 'list_audio_playlists', arguments: {} },
  });
  const listBody = JSON.parse(listRes.result.content[0].text);
  assert.equal(listBody.builtinAmbience.length, 4);
  assert.equal(listBody.packs[0].packId, 'test-bgm');

  const playRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 602, method: 'tools/call',
    params: { name: 'play_audio', arguments: { ambienceId: 'rain', volume: 0.7, loop: true, paused: false } },
  });
  assert.equal(JSON.parse(playRes.result.content[0].text).status, 'ok');
  assert.equal(lastAudio.ambienceId, 'rain');
  assert.equal(lastAudio.volume, 0.7);
  assert.equal(lastAudio.sceneId, world.state.preferences.worldV2.activeSceneId);

  const handoutRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 603, method: 'tools/call',
    params: { name: 'push_handout', arguments: { title: '遗迹信函', content: '午夜钟声响起时开启北门。', visibility: 'selected', recipientIds: ['p1'] } },
  });
  const handoutBody = JSON.parse(handoutRes.result.content[0].text);
  assert.equal(handoutBody.handout.visibility, 'selected');
  assert.equal(lastHandout.title, '遗迹信函');
  assert.equal(lastHandout.sceneId, world.state.preferences.worldV2.activeSceneId);

  const pingRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 604, method: 'tools/call',
    params: { name: 'ping_map', arguments: { tokenId: 'tok-hero', pullCamera: true } },
  });
  const pingBody = JSON.parse(pingRes.result.content[0].text);
  assert.equal(pingBody.ping.pullCamera, true);
  assert.equal(lastPing.pullCamera, true);
});

test('spawn_token derives default disposition by actorType and persists explicit overrides', async () => {
  const { runtime, world } = createHarness();
  const resSummon = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 701, method: 'tools/call',
    params: { name: 'spawn_token', arguments: { name: '水元素', actorType: 'summon', x: 110, y: 100 } },
  });
  const summonData = JSON.parse(resSummon.result.content[0].text);
  assert.equal(summonData.disposition, 'friendly');

  const resNpc = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 702, method: 'tools/call',
    params: { name: 'spawn_token', arguments: { name: '商贩', actorType: 'npc', x: 120, y: 100 } },
  });
  const npcData = JSON.parse(resNpc.result.content[0].text);
  assert.equal(npcData.disposition, 'neutral');

  const resHostileNpc = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 703, method: 'tools/call',
    params: { name: 'spawn_token', arguments: { name: '内奸守卫', actorType: 'npc', disposition: 'hostile', x: 130, y: 100 } },
  });
  const hostileNpcData = JSON.parse(resHostileNpc.result.content[0].text);
  assert.equal(hostileNpcData.disposition, 'hostile');

  const stateRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 704, method: 'tools/call', params: { name: 'get_map_state', arguments: {} },
  });
  const mapState = JSON.parse(stateRes.result.content[0].text);
  const summonedToken = mapState.tokens.find(t => t.tokenId === summonData.tokenId);
  const npcToken = mapState.tokens.find(t => t.tokenId === npcData.tokenId);
  const hostileNpcToken = mapState.tokens.find(t => t.tokenId === hostileNpcData.tokenId);
  assert.equal(summonedToken.disposition, 'friendly');
  assert.equal(summonedToken.actorType, 'summon');
  assert.equal(npcToken.disposition, 'neutral');
  assert.equal(hostileNpcToken.disposition, 'hostile');

  const sheetRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 705, method: 'tools/call',
    params: { name: 'get_actor_sheet', arguments: { tokenId: hostileNpcData.tokenId } },
  });
  const sheetData = JSON.parse(sheetRes.result.content[0].text);
  assert.equal(sheetData.actorType, 'npc');
  assert.equal(sheetData.disposition, 'hostile');

  const persistedActor = world.state.preferences.worldV2.actors.find(a => a.id === hostileNpcData.actorId);
  assert.equal(persistedActor.disposition, 'hostile');
});

test('query_area_targets and cast_area_attack enforce includeAllies and includeSelf with excludedAllyTokenIds', async () => {
  const { runtime, commits } = createHarness();
  // Spawn a friendly summon next to hero and enemy
  const allyRes = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 801, method: 'tools/call',
    params: { name: 'spawn_token', arguments: { tokenId: 'tok-ally', name: '友方召唤物', actorType: 'summon', x: 100, y: 72, maxHp: 20 } },
  });
  assert.equal(JSON.parse(allyRes.result.content[0].text).disposition, 'friendly');

  // Friendly fire OFF: excludes tok-hero (includeSelf=false default) and tok-ally (friendly to hero)
  const qOff = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 802, method: 'tools/call',
    params: {
      name: 'query_area_targets',
      arguments: {
        shape: 'circle',
        origin: { x: 100, y: 80 },
        radiusMeters: 30,
        casterTokenId: 'tok-hero',
        includeAllies: false,
      },
    },
  });
  const qOffData = JSON.parse(qOff.result.content[0].text);
  assert.equal(qOffData.includeAllies, false);
  assert.equal(qOffData.includeSelf, false);
  assert.ok(qOffData.excludedAllyTokenIds.includes('tok-ally'));
  assert.ok(!qOffData.hitTargets.some(t => t.tokenId === 'tok-ally'));
  assert.ok(!qOffData.hitTargets.some(t => t.tokenId === 'tok-hero'));
  assert.ok(qOffData.hitTargets.some(t => t.tokenId === 'tok-e1'));

  // cast_area_attack with includeAllies: false skips damage on ally
  const cOff = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 803, method: 'tools/call',
    params: {
      name: 'cast_area_attack',
      arguments: {
        name: '精准爆裂',
        shape: 'circle',
        origin: { x: 100, y: 80 },
        radiusMeters: 30,
        casterTokenId: 'tok-hero',
        includeAllies: false,
        damageAmount: 5,
      },
    },
  });
  const cOffData = JSON.parse(cOff.result.content[0].text);
  assert.equal(cOffData.includeAllies, false);
  assert.ok(cOffData.excludedAllyTokenIds.includes('tok-ally'));
  assert.ok(!cOffData.affectedTokenIds.includes('tok-ally'));
  assert.ok(cOffData.affectedTokenIds.includes('tok-e1'));
  const offDmgTokens = commits.at(-1).operations.find(op => op.type === 'scene.area.resolve').payload.targetIds;
  assert.ok(!offDmgTokens.includes('tok-ally'));
  assert.ok(offDmgTokens.includes('tok-e1'));

  // cast_area_attack with includeAllies: true damages ally too
  const cOn = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 804, method: 'tools/call',
    params: {
      name: 'cast_area_attack',
      arguments: {
        name: '无差别火球',
        shape: 'circle',
        origin: { x: 100, y: 80 },
        radiusMeters: 30,
        casterTokenId: 'tok-hero',
        includeAllies: true,
        damageAmount: 5,
      },
    },
  });
  const cOnData = JSON.parse(cOn.result.content[0].text);
  assert.equal(cOnData.includeAllies, true);
  assert.deepEqual(cOnData.excludedAllyTokenIds, []);
  assert.ok(cOnData.affectedTokenIds.includes('tok-ally'));
  assert.ok(cOnData.affectedTokenIds.includes('tok-e1'));
});

test('set_actor_disposition dynamically switches disposition and updates friendly fire targeting', async () => {
  const { runtime } = createHarness();
  const spawnNpc = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 901, method: 'tools/call',
    params: { name: 'spawn_token', arguments: { tokenId: 'tok-npc', name: '摇摆守卫', actorType: 'npc', x: 100, y: 74, maxHp: 20 } },
  });
  assert.equal(JSON.parse(spawnNpc.result.content[0].text).disposition, 'neutral');

  // Neutral NPC is hit when includeAllies is false
  const qNeutral = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 902, method: 'tools/call',
    params: {
      name: 'query_area_targets',
      arguments: { shape: 'circle', origin: { x: 100, y: 80 }, radiusMeters: 30, casterTokenId: 'tok-hero', includeAllies: false },
    },
  });
  assert.ok(JSON.parse(qNeutral.result.content[0].text).hitTargets.some(t => t.tokenId === 'tok-npc'));

  // Flip NPC to friendly
  const flipFriendly = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 903, method: 'tools/call',
    params: { name: 'set_actor_disposition', arguments: { tokenId: 'tok-npc', disposition: 'friendly', narration: '守卫决定倒戈相助！' } },
  });
  const flipData = JSON.parse(flipFriendly.result.content[0].text);
  assert.equal(flipData.status, 'committed');
  assert.equal(flipData.disposition, 'friendly');

  // Now NPC is protected from friendly fire
  const cProtected = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 904, method: 'tools/call',
    params: {
      name: 'cast_area_attack',
      arguments: { shape: 'circle', origin: { x: 100, y: 80 }, radiusMeters: 30, casterTokenId: 'tok-hero', includeAllies: false, damageAmount: 4 },
    },
  });
  const cProtectedData = JSON.parse(cProtected.result.content[0].text);
  assert.ok(cProtectedData.excludedAllyTokenIds.includes('tok-npc'));
  assert.ok(!cProtectedData.affectedTokenIds.includes('tok-npc'));

  // Flip NPC to hostile — now hit even with includeAllies: false
  const flipHostile = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 905, method: 'tools/call',
    params: { name: 'set_actor_disposition', arguments: { tokenId: 'tok-npc', disposition: 'hostile', actorType: 'monster' } },
  });
  assert.equal(JSON.parse(flipHostile.result.content[0].text).actorType, 'monster');
  const qHostile = await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 906, method: 'tools/call',
    params: {
      name: 'query_area_targets',
      arguments: { shape: 'circle', origin: { x: 100, y: 80 }, radiusMeters: 30, casterTokenId: 'tok-hero', includeAllies: false },
    },
  });
  const qHostileData = JSON.parse(qHostile.result.content[0].text);
  assert.ok(!qHostileData.excludedAllyTokenIds.includes('tok-npc'));
  assert.ok(qHostileData.hitTargets.some(t => t.tokenId === 'tok-npc' && t.disposition === 'hostile'));
});

test('get_actor_sheet exposes primaryWeapon, ammo, encumbrance and spend_resource honors infiniteAmmo', async () => {
  const { pf1eRuleset } = await import('../../src/rulesets/pf1e/index.js');
  const { runtime, world, commits } = createHarness({ rulesetId: 'pf1e', getRuleset: () => pf1eRuleset });
  const hero = world.state.preferences.worldV2.actors.find(a => a.id === 'actor-hero');
  hero.system.attributes = { str: 14, dex: 16, con: 12, int: 10, wis: 10, cha: 10 };
  hero.system.inventory = [
    {
      id: 'w-bow', name: '长弓', category: 'weapon', quantity: 1, weight: 3, valueGp: 75, equipped: true, isPrimary: true,
      weapon: { damageFormula: '1d8', damageType: '穿刺', attackType: 'ranged', rangeMeters: 30, ammoItemId: 'ammo-1', ammoName: '箭矢', ammoPerShot: 1 },
    },
    { id: 'ammo-1', name: '箭矢', category: 'ammo', quantity: 10, weight: 0.2, valueGp: 0.05, equipped: false },
  ];

  const sheet1 = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 950, method: 'tools/call',
    params: { name: 'get_actor_sheet', arguments: { actorId: 'actor-hero' } },
  })).result.content[0].text);
  assert.equal(sheet1.primaryWeapon.name, '长弓');
  assert.equal(sheet1.primaryWeapon.ammoRemaining, 10);
  assert.equal(sheet1.primaryWeapon.infiniteAmmo, false);
  assert.equal(sheet1.ammo.length, 1);
  assert.equal(sheet1.ammo[0].quantity, 10);
  assert.equal(sheet1.encumbrance.totalWeight, 5);

  // Enable global infiniteAmmo and verify spend_resource skips item.consume
  world.state.preferences.worldV2.settings = { infiniteAmmo: true };
  const sheet2 = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 951, method: 'tools/call',
    params: { name: 'get_actor_sheet', arguments: { actorId: 'actor-hero' } },
  })).result.content[0].text);
  assert.equal(sheet2.infiniteAmmoMode, true);
  assert.equal(sheet2.primaryWeapon.infiniteAmmo, true);

  const spend = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 952, method: 'tools/call',
    params: { name: 'spend_resource', arguments: { actorId: 'actor-hero', itemId: 'ammo-1', delta: -3 } },
  })).result.content[0].text);
  assert.equal(spend.infiniteAmmo, true);
  assert.equal(spend.delta, 0);
  assert.equal(commits.at(-1).operations.some(op => op.type === 'actor.runtime.perform'), false);
});

test('manage_party lists without writes, scopes transfers to the source and denies readonly changes', async () => {
  const { runtime, commits } = createHarness();
  const list = JSON.parse((await runtime.callTool('manage_party', { action: 'list' })).content[0].text);
  assert.equal(list.activeSceneId, 'scene-1');
  assert.equal(list.routing, null);
  assert.deepEqual(list.users, []);
  assert.ok(list.scenes.some(scene => scene.id === 'scene-1'));
  assert.equal(commits.length, 0);
  const args = { action:'assign', groupId:'blue', targetSceneId:'scene-2', userIds:['p1'], tokenIds:['tok-hero'] };
  await runtime.callTool('manage_party', args);
  assert.deepEqual(commits[0].operations, [{ type:'scene.party', payload:{ sceneId:'scene-1', ...args } }]);
  const ro = createHarness({ readOnly:true });
  const denial = await ro.runtime.handleRpcMessage({ jsonrpc:'2.0', id:90, method:'tools/call',
    params:{ name:'manage_party', arguments:args } });
  assert.equal(JSON.parse(denial.result.content[0].text).code,'mcp_readonly');
  assert.equal(ro.commits.length,0);
});

test('combat_maneuver validates single targets, active scene, rollback and GM access', async () => {
  const { runtime, commits } = createHarness();
  const args = { casterTokenId:'tok-hero',targetTokenId:'tok-e1',maneuver:'trip',resolutionId:'trip-1' };
  const call = input => runtime.callTool('combat_maneuver', input);
  await call(args);
  assert.deepEqual(commits[0].operations, [{type:'scene.maneuver',payload:{...args,action:'resolve',sceneId:'scene-1'}}]);
  await call({ action:'undo',resolutionId:'trip-1' });
  assert.deepEqual(commits[1].operations[0].payload,{ action:'undo',resolutionId:'trip-1',sceneId:'scene-1' });
  await assert.rejects(call({ action:'undo' }));
  await assert.rejects(call({ ...args, maneuver:'custom' }));
  await assert.rejects(call({ ...args, targetTokenId:'tok-hero' }));
  await assert.rejects(call({ ...args, sceneId:'another' }));
  const {runtime:viewer} = createHarness({readOnly:true});
  await assert.rejects(viewer.callTool('combat_maneuver',args),{code:'mcp_readonly'});
});

test('cast_spell uses a learned ID, validates arguments, preserves retries and scopes undo', async () => {
  const { runtime, commits } = createHarness();
  const args = { spellId: 'pf1e-magic-missile', casterTokenId: 'tok-hero', targetIds: ['tok-e1'],
    resolutionId: 'spell-test-1', terrainEnabled: false };
  const call = data => runtime.callTool('cast_spell', data);
  const result = JSON.parse((await call(args)).content[0].text);
  assert.equal(result.resolutionId, args.resolutionId);
  assert.deepEqual(commits[0].operations, [{ type: 'scene.spell.cast', payload: { ...args, sceneId: 'scene-1' } }]);
  await call({ action: 'undo', resolutionId: result.resolutionId });
  assert.deepEqual(commits[1].operations, [{ type: 'scene.spell.undo', payload: {
    sceneId: 'scene-1', resolutionId: args.resolutionId, refundResources: true,
  } }]);
  await assert.rejects(call({ ...args, sceneId: 'another' }), { code: 'scene_not_active' });
  await assert.rejects(call({ ...args, terrainEnabled: 'false' }));
  await assert.rejects(call({ ...args, targetPoint: { x: NaN, y: 1 } }));
  await assert.rejects(call({ action: 'undo' }));
  await assert.rejects(call({ ...args, action: 'unknown' }));
  assert.equal(commits.length, 2);
  const { runtime: viewer } = createHarness({ readOnly: true });
  await assert.rejects(viewer.callTool('cast_spell', args), { code: 'mcp_readonly' });
});

test('manage_trigger scopes GM reads and writes to the active scene and keeps history authoritative', async () => {
  const { world, runtime, commits } = createHarness();
  const trigger = { id: 'gate', name: '门铃', enabled: true, mode: 'token', rect: { x1: 1, y1: 2, x2: 3, y2: 4 },
    effects: [{ type: 'sound', cue: 'chime' }, { type: 'handout', text: '来客' }] };
  const stored = { ...trigger, fired: ['tok-hero'] };
  world.state.preferences.worldV2.scenes[0].triggers = [stored];
  const call = async args => JSON.parse((await runtime.callTool('manage_trigger', args)).content[0].text);
  assert.deepEqual((await call({ action: 'list' })).triggers, [stored]);
  assert.deepEqual((await call({ action: 'get', triggerId: 'gate' })).trigger, stored);
  assert.equal(commits.length, 0);
  assert.doesNotMatch((await runtime.callTool('get_map_state')).content[0].text, /门铃|来客/);
  for (const args of [{ action: 'upsert', trigger }, { action: 'reset', triggerId: 'gate' }, { action: 'delete', triggerId: 'gate' }]) {
    await call(args);
    assert.deepEqual(commits.at(-1).operations, [{ type: 'scene.trigger', payload: { sceneId: 'scene-1', ...args } }]);
  }
  await assert.rejects(call({ action: 'list', sceneId: 'scene-2' }), { code: 'scene_not_active' });
  await assert.rejects(call({ action: 'delete', sceneId: 'scene-2', triggerId: 'gate' }), { code: 'scene_not_active' });
  await assert.rejects(call({ action: 'get', triggerId: 'none' }), { code: 'trigger_not_found' });
  await assert.rejects(call({ action: 'upsert', trigger: stored }), /fired|触发记录/);
  await assert.rejects(call({ action: 'upsert', trigger: { ...trigger, rect: {} } }), /rect/);
  await assert.rejects(call({ action: 'reset' }), /triggerId/);
  const ro = createHarness({ readOnly: true });
  assert.ok((await ro.runtime.callTool('manage_trigger', { action: 'list' })).content);
  await assert.rejects(ro.runtime.callTool('manage_trigger', { action: 'reset' }), { code: 'mcp_readonly' });
  assert.equal(ro.commits.length, 0);
  assert.equal(commits.length, 3);
});

test('MCP reverts use the pinned module and keep previews isolated from the live world', async () => {
  const { prepareRuleset } = await import('../../src/ruleset/contract.js');
  const { minimalRuleset } = await import('../../src/rulesets/minimal/index.js');
  const fixture = { ...minimalRuleset, progression: {
    resolveXpStatus: actor => ({ currentLevel: actor.system.counter }),
    revertLastLevelUp(actor, { mythic }) {
      assert.equal(mythic, true);
      actor.system.counter = 3;
      return { ok: true, actor, reverted: { pathId: 'pilot' } };
    },
  } };
  let ruleset = prepareRuleset(fixture);
  const { runtime, commits, world } = createHarness({ rulesetId: ruleset.id, getRuleset: () => ruleset });
  const args = { actorId: 'actor-hero', action: 'revertMythic', classId: 'pilot' };
  const old = structuredClone(world.state);
  const reply = await runtime.callTool('preview_level_up', args);
  assert.equal(JSON.parse(reply.content[0].text).preview.after.currentLevel, 3);
  assert.deepEqual(world.state, old);
  assert.equal(commits.length, 0);
  ruleset = prepareRuleset({ ...fixture, version: '1.1.0' });
  await assert.rejects(runtime.callTool('apply_level_up', args), { code: 'ruleset_version_incompatible' });
  ruleset = prepareRuleset(prepareRuleset(minimalRuleset));
  await assert.rejects(runtime.callTool('preview_level_up', args), { code: 'progression_not_supported' });
  assert.equal(commits.length, 0);
  ruleset = prepareRuleset(fixture);
  await runtime.callTool('apply_level_up', args);
  assert.deepEqual(commits[0].operations, [{ type: 'actor.runtime.perform',
    payload: { actorId: args.actorId, operation: { type: 'progression.revertLastLevelUp', mythic: true } } }]);
});

test('MCP group rests skip full actors without applying recovery to the source snapshot', async () => {
  const { pf1eRuleset } = await import('../../src/rulesets/pf1e/index.js');
  const { runtime, world, commits } = createHarness({ getRuleset: () => pf1eRuleset });
  const actors = ['full', 'injured'].map(id => pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id }));
  actors[1].system.runtime.health.nonlethal = 4;
  world.state.preferences.worldV2.actors = actors;
  const reply = await runtime.callTool('rest_actor', { actorIds: ['full', 'injured', 'injured'], kind: 'short' });
  assert.ok(!reply.isError, reply.content[0].text);
  const operations = commits.at(-1).operations;
  assert.deepEqual(operations.map(op => op.type), ['actor.runtime.perform', 'chat.append']);
  assert.equal(operations[0].payload.actorId, 'injured');
  assert.equal(actors[1].system.runtime.health.nonlethal, 4);
});

test('MCP GM controls validate movement receipts, scene scope, group checks and item policies', async () => {
  const receipt = { sceneId: 'scene-1', tokenId: 'tok-hero', moveId: 'move-1' };
  const { runtime, world, commits } = createHarness({ getUndoMove: () => receipt });
  const hero = world.state.preferences.worldV2.actors[0];
  hero.system.inventory = [{ id: 'wand', name: '法杖', quantity: 2 }];
  const call = async (name, args) => {
    const result = await runtime.handleRpcMessage({ jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name, arguments: args } });
    assert.ok(!result.result.isError, result.result.content[0].text);
    return JSON.parse(result.result.content[0].text);
  };
  assert.deepEqual((await call('get_map_state', {})).undoMove, receipt);
  assert.equal((await call('get_map_state', { sceneId: 'scene-2' })).undoMove, null);
  await call('undo_move', receipt);
  assert.equal(commits.at(-1).operations[0].type, 'token.undoMove');
  await call('set_party_movement_locked', { locked: true });
  assert.deepEqual(commits.at(-1).operations[0].payload.patch, { partyMovementLocked: true });
  await call('group_check', { tokenIds: ['tok-hero', 'tok-e1'], formula: '1d20+3', dc: 12 });
  assert.equal(commits.at(-1).operations[0].type, 'scene.groupCheck');
  assert.equal(commits.at(-1).operations[0].payload.formula, '1d20+3');
  assert.deepEqual(commits.at(-1).operations[0].payload.tokenIds, ['tok-hero', 'tok-e1']);
  await call('rest_actor', { actorIds: ['actor-hero'], kind: 'short' });
  assert.equal(commits.at(-1).operations[0].payload.operation.type, 'rest.short');
  const item = { actorId: hero.id, itemId: 'wand' };
  await call('spend_resource', { ...item, equipped:true });
  assert.deepEqual(commits.at(-1).operations[0].payload.operation,{ type:'item.toggle-equip',itemId:'wand',equipped:true });
  await call('spend_resource', { ...item, use:true });
  assert.deepEqual(commits.at(-1).operations[0].payload.operation,{ type:'item.use',itemId:'wand' });
  await call('spend_resource', { ...item, unlimited: true });
  assert.equal(commits.at(-1).operations[0].payload.operation.item.unlimited, true);
  hero.system.inventory[0].unlimited = true;
  await call('spend_resource', { ...item, delta: -2 });
  assert.deepEqual(commits.at(-1).operations.map(op => op.type), ['chat.append']);
  const count = commits.length;
  for (const [name, args] of [
    ['undo_move', { ...receipt, moveId: 'expired' }],
    ['group_check', { tokenIds: ['tok-e1'], check: '隐匿', formula: '1d20' }],
    ['set_party_movement_locked', { locked: true, sceneId: 'scene-2' }],
    ['spend_resource', { ...item, unlimited: false, delta: -1 }],
    ['spend_resource', { ...item, use:true, equipped:false }],
    ['spend_resource', { ...item, use:true, delta:-1 }],
    ['spend_resource', { ...item, use:true, unlimited:true }],
    ['rest_actor', { actorIds: [hero.id], kind: 'tiny' }],
  ]) {
    const result = await runtime.handleRpcMessage({ jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name, arguments: args } });
    assert.equal(result.result.isError, true, name);
  }
  assert.equal(count, commits.length);
});

test('area query and cast exclude tokens occupying the same coordinates on another floor', async () => {
  const { runtime, world } = createHarness();
  const tokens = world.state.preferences.worldV2.scenes[0].tokens;
  tokens.find(t => t.id === 'tok-e1').floorId = 'L4-2';
  for (const name of ['query_area_targets', 'cast_area_attack']) {
    const reply = await runtime.callTool(name, { shape: 'circle', anchorTokenId: 'tok-hero',
      floorId: 'L4-1', radiusMeters: 30, excludeTokenIds: ['tok-hero'] });
    assert.ok(!reply.isError, reply.content[0].text);
    const data = JSON.parse(reply.content[0].text);
    assert.ok(!data.hitTargets.some(hit => hit.tokenId === 'tok-e1'));
  }
});
test('casting sources from a resolved actor sheet identify the same prepared slot for preview, cast and spend', async () => {
  const { pf1eRuleset } = await import('../../src/rulesets/pf1e/index.js');
  const { runtime, world, commits } = createHarness({ getRuleset: () => pf1eRuleset });
  const canonical = world.state.preferences.worldV2;
  const actor = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'actor-hero' });
  canonical.actors[0] = actor;
  const token = canonical.scenes[0].tokens[0];
  token.actorLink = false;
  token.actorDelta = { system: { runtime: { spellSlots: { 1: { current: 2, maxOverride: null } } } } };
  const call = async (tool, args) => JSON.parse((await runtime.callTool(tool, args)).content[0].text);
  const { castingSources: [source] } = await call('get_actor_sheet', { tokenId: token.id });
  assert.equal(source.castingSourceId, 'wizard');
  assert.equal(source.spellSlots[1].current, 2);
  const spellId = 'pf1e-shield';
  const preparedSlotId = source.preparedSlots.find(s => s.spellId === spellId).preparedSlotId;
  const args = { casterTokenId: token.id, spellId, castingSourceId: source.castingSourceId, preparedSlotId };
  const preview = await call('cast_spell', { ...args, action: 'preview' });
  assert.equal(preview.spellLevel, 1);
  assert.equal(preview.preparedSlotId, preparedSlotId);
  assert.equal(preview.resource.current, 2);
  await call('cast_spell', args);
  assert.equal(commits[0].operations[0].payload.preparedSlotId, preparedSlotId);
  await call('cast_spell', { ...args, action: 'unprepare' });
  assert.deepEqual(commits[1].operations[0].payload.operation, { type: 'casting.unprepare', preparedSlotId, castingSourceId: 'wizard' });
  await call('spend_resource', { actorId: actor.id, castingSourceId: 'wizard', spellLevel: 1, delta: -1 });
  assert.equal(commits[2].operations[0].payload.operation.castingSourceId, 'wizard');
});

test('profile discovery is per connection, keeps HTTP and Stdio aligned, and preserves read-only checks and roster access', async () => {
  for (const readOnly of [true, false]) {
    const handler = createMcpHttpHandler({
      readOnly, getWorld: createFixtureWorld,
      getEncounterUsers: () => [{ id: 'owner', name: '侦察员', role: 'player', ownership: { 'actor-hero':'owner' } }],
      getMapForScene: () => ({ width: 500, height: 500, metersPerUnit: 0.5, features: [] }),
      commitOperations: async () => assert.fail('discovery must never commit'),
      readBody: async req => Buffer.from(JSON.stringify(req.payload)),
      sendJson: (res, status, data) => Object.assign(res, { status, data }),
    });
    const request = async (profile, payload) => {
      const suffix = profile ? '?profile=' + profile : '';
      const url = 'http://127.0.0.1:30000/mcp' + suffix;
      assert.equal(parseStdioArgs(['--url', url], {}).url, url);
      assert.equal(parseStdioArgs(['--url', url.replace('/mcp', '/')], {}).url, url);
      const res = {};
      await handler.handleRequest({ method: payload ? 'POST' : 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' }, payload }, res, new URL(url));
      return res;
    };
    const rpc = (method, params) => ({ jsonrpc:'2.0', id:1, method, params });
    for (const [profile, names] of Object.entries(TOOL_PROFILES)) {
      const listed = await request(profile, [rpc('initialize', {}), rpc('tools/list', {})]);
      assert.match(listed.data[0].result.instructions, new RegExp(profile));
      const actual = listed.data[1].result.tools.map(t => t.name).sort();
      assert.deepEqual(actual, names.filter(n => !readOnly || READONLY_TOOLS.includes(n)).sort());
      assert.deepEqual((await request(profile)).data.tools.sort(), actual);
    }
    assert.equal((await request('invalid')).status, 400);
    const all = (await request('', rpc('tools/list', {}))).data.result.tools;
    assert.equal(all.length, readOnly ? READONLY_TOOLS.length : 55);
    const affiliation = action => request('scene', rpc('tools/call', { name: 'manage_affiliation', arguments: { action } }));
    const list = (await affiliation('list')).data.result;
    assert.deepEqual(JSON.parse(list.content[0].text).owners[0].controllers, [{ id:'owner', name:'侦察员' }]);
    if (readOnly) assert.ok((await affiliation('bind')).data.result.isError);
  }
});

test('stdio CLI flushes a large Chinese card export and finishes queued calls normally on EOF', async t => {
  const { createServer } = await import('node:http');
  const { once } = await import('node:events');
  const { fileURLToPath } = await import('node:url');
  const { execFile } = await import('node:child_process');
  const calls = [];
  const cards = Array.from({ length: 1500 }, (_, i) => ({ mode: 'active', type: 'ability',
    id: 'rc-' + i, name: '火星散射与连锁治疗 · ' + i }));
  const server = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const part of req) body += part;
    const { id } = JSON.parse(body);
    calls.push([req.url, id]);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: id === 1 ? { tools: ['preview_rule_card'] } : { cards } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const entry = fileURLToPath(new URL('../src/stdio.mjs', import.meta.url));
  const url = 'http://127.0.0.1:' + server.address().port + '/mcp?profile=play';
  const command = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
    name: 'preview_rule_card', arguments: { tokenId: 'hero', action: 'export' },
  } };
  const stdout = await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [entry, '--url', url], {
      encoding: 'utf8', timeout: 15000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
      env: { ...process.env, RPGMAP_MCP_SECRET: 'test', RPGMAP_GM_SECRET: '' },
    }, (error, output) => error ? reject(error) : resolve(output));
    // Send EOF before the HTTP requests finish. The large reply must still arrive in full.
    child.stdin.end([JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), JSON.stringify(command), ''].join('\n'));
  });
  const lines = stdout.trim().split(/\r?\n/).map(s => JSON.parse(s));
  assert.deepEqual(calls, [['/mcp?profile=play', 1], ['/mcp?profile=play', 2]]);
  assert.deepEqual(lines.map(reply => reply.id), [1, 2]);
  assert.equal(lines[1].result.cards.length, cards.length);
  assert.deepEqual(lines[1].result.cards.at(-1), cards.at(-1));
});

test('roll_dice can select an actual PF1e skill use in one call and never silently drops an invalid context',async()=>{
  const {pf1eRuleset}=await import('../../src/rulesets/pf1e/index.js');
  const {runtime,world,commits}=createHarness({readOnly:true,getRuleset:()=>pf1eRuleset});
  const h=world.state.preferences.worldV2.actors[0];
  h.system.skills=[{id:'dance',name:'特技',ability:'dex',ranks:3,misc:0}];
  h.system.attributes={dex:16};
  h.system.features=[{id:'jump',name:'跳跃',enabled:true,modifiers:[{
    target:'system.checks.skill.acrobatics.jump',mode:'add',value:20,bonusType:'enhancement',
  }]}];
  const call=(name,args)=>runtime.handleRpcMessage({jsonrpc:'2.0',id:1246,method:'tools/call',
    params:{name,arguments:{actorId:h.id,...args}}});
  const value=reply=>JSON.parse(reply.result.content[0].text);
  const sheet=value(await call('get_actor_sheet',{}));
  const actual=sheet.skills.find(s=>s.id==='dance');
  assert.equal(actual.total,6);
  assert.equal(actual.uses[0].total,26);
  const used=value(await call('roll_dice',{skillId:actual.id,skillUse:'jump'}));
  assert.equal(used.result.expression,'1d20+26');
  const standard=value(await call('roll_dice',{skillId:actual.id}));
  assert.equal(standard.result.expression,'1d20+6');
  for (const wrong of [{skillUse:'forged'},{expression:'1d20+90'}]) {
    const nope=await call('roll_dice',{skillId:actual.id,...wrong});
    assert.ok(nope.error || nope.result.isError);
  }
  assert.equal(commits.length,0);
});
