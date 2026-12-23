import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMcpRuntime, MCP_TOOLS, READONLY_TOOLS } from '../mcp/src/runtime.mjs';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { createDefaultActor } from '../src/actor/model.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import spells from '../packs/pf1e/spells.json' with { type: 'json' };

const mapPackage = { version: '1.0.0', id: 'mcp-test', width: 140, height: 100, metersPerUnit: 1, features: [] };
const compendiumStore = new CompendiumStore({ userDir: 'output/mcp-test-empty' });
const schema = name => MCP_TOOLS.find(tool => tool.name === name).inputSchema;
const potion = { id: 'potion', name: '解毒药', quantity: 5 };

function fixture(ruleset) {
  const base = createInitialState(mapPackage);
  const hero = ruleset.id === 'pf1e'
    ? ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'hero' })
    : createDefaultActor({ ruleset, id: 'hero', type: 'pc', name: '测试' });
  if (ruleset.id === 'pf1e') hero.system.actions = structuredClone(spells.items.slice(0, 12));
  else hero.system.forms[0].checks = {
    saves: [{ name: '意志', checkValue: 8, totalBonus: 3 }],
    skills: [{ name: '潜行', checkValue: 7, level: 5, bonus: 2 }],
  };
  const enemy = createDefaultActor({ ruleset, id: 'enemy', type: 'monster', name: '怪物' });
  enemy.system.actions = [{ id: 'claw', name: '爪击', category: 'attack' }];
  enemy.system.runtime.customResources = [{ id: 'rage', name: '怒气', current: 3, max: 4 }];
  const token = (id, x, actorId) => ({
    id, x, y: 50, placement: 'map', actorId, actorLink: actorId === 'hero', diameterMeters: 1, effects: [],
  });
  base.preferences.entitySystem = {
    schemaVersion: 4, actors: [hero, enemy], statusDefinitions: [...ruleset.statuses.definitions],
    tokens: [token('owner', 50, 'hero'), token('a', 52, 'enemy'), token('b', 54, 'enemy')],
  };
  const world = createWorldV2FromRuntimeState(base, { mapPackage, ruleset, worldId: 'test' });
  let state = projectWorldV2ToRuntimeState(base, world, { mapPackage, ruleset });
  let revision = 0;
  const mcp = createMcpRuntime({
    getWorld: () => ({ worldId: 'test', state, revision }),
    getMapForScene: () => mapPackage, getRuleset: () => ruleset, compendiumStore,
    commitOperations: async ({ operations }) => {
      const result = applyWorldOperations(state, operations, { mapPackage, ruleset, source: { role: 'gm' } });
      state = result.state;
      return { revision: ++revision, results: result.results };
    },
  });
  const call = async (name, args) => JSON.parse((await mcp.callTool(name, args)).content[0].text);
  return { call, sheet: tokenId => call('get_actor_sheet', { tokenId }), revision: () => revision };
}

test('MCP schema separates atomic tools and declares class filters and instance targets', async () => {
  const batch = schema('execute_operations').properties.calls.items.properties.tool.enum;
  const { call, revision } = fixture(pf1eRuleset);
  for (const tool of ['play_audio', 'push_handout', 'ping_map']) {
    assert.ok(!batch.includes(tool));
    assert.ok(schema(tool));
    await assert.rejects(call('execute_operations', { calls: [
      { tool: 'post_narration', arguments: { text: '前一步' } }, { tool, arguments: {} },
    ] }), { code: 'mcp_invalid_params' });
  }
  assert.equal(revision(), 0);
  for (const category of ['classes', 'archetypes', 'classes_archetypes']) {
    assert.ok(schema('search_compendium').properties.category.enum.includes(category));
  }
  assert.ok((await call('search_compendium', { category: 'classes', limit: 1 })).total > 0);
  for (const tool of ['get_actor_sheet', 'grant_compendium_item', 'spend_resource']) {
    assert.deepEqual(schema(tool).anyOf, [{ required: ['actorId'] }, { required: ['tokenId'] }]);
    assert.ok(schema(tool).properties.sceneId && schema(tool).properties.tokenId);
  }
  const readme = await readFile(new URL('../mcp/README.md', import.meta.url), 'utf8');
  const toolRows = [...readme.matchAll(/^\| `(\w+)` \| (是\*?|否) \|/gm)];
  assert.deepEqual(toolRows.map(row => row[1]).sort(), MCP_TOOLS.map(t => t.name).sort());
  assert.deepEqual(toolRows.filter(row => row[2] !== '否').map(row => row[1]).sort(), [...READONLY_TOOLS].sort());
});

test('PF1e actor sheet reports actual saves, skills, learned actions and their ranges', async () => {
  const { sheet } = fixture(pf1eRuleset);
  const hero = await sheet('owner');
  assert.deepEqual(hero.saves.map(s => [s.id, s.total]), [['fort', 2], ['ref', 3], ['will', 5]]);
  assert.equal(hero.skills.find(s => s.id === 'spellcraft').total, 12);
  assert.equal(hero.actions.length, 12);
  assert.equal(hero.actions[0].rangeMeters, spells.items[0].rangeMeters);
});

test('cross-ruleset reference lookup works but incompatible grants and spell slots cannot commit', async () => {
  const { call, revision } = fixture(infiniteHorrorRuleset);
  const args = { rulesetId: 'pf1e', itemId: spells.items[0].id };
  assert.equal((await call('get_compendium_item', args)).item.id, args.itemId);
  await assert.rejects(call('grant_compendium_item', { ...args, actorId: 'hero' }), { code: 'compendium_ruleset_mismatch' });
  await assert.rejects(call('spend_resource', { tokenId: 'owner', spellLevel: 1 }), { code: 'spell_ruleset' });
  assert.equal(revision(), 0);
});

test('Infinite Horror keeps roll values separate from save bonuses', async () => {
  const hero = await fixture(infiniteHorrorRuleset).sheet('owner');
  assert.equal(hero.saves[0].checkValue, 8);
  assert.equal(hero.saves[0].total, 3);
  assert.equal(hero.skills[0].total, 7);
});

for (const ruleset of [pf1eRuleset, infiniteHorrorRuleset]) {
  test(ruleset.id + ' preserves partial and zero starting HP after creating a detached token', async () => {
    const { call, sheet } = fixture(ruleset);
    for (const currentHp of [12, 0]) {
      const placed = await call('spawn_token', { x: 30 + currentHp, y: 40, actorType: 'monster', maxHp: 25, currentHp });
      assert.equal(placed.health.current, currentHp);
      const { health } = await sheet(placed.tokenId);
      assert.equal(health.current, currentHp);
      assert.equal(health.max, 25);
    }
  });

  test(ruleset.id + ' grants, restores and spends only on the selected instance and keeps old actorId calls', async () => {
    const { call, sheet, revision } = fixture(ruleset);
    const grant = (tokenId, customItem) => call('grant_compendium_item', { tokenId, customItem });
    const quantity = card => card.inventory.find(item => item.id === potion.id)?.quantity;
    const bad = { actorId: 'hero', tokenId: 'a' };
    for (const name of ['get_actor_sheet', 'spend_resource', 'grant_compendium_item']) {
      await assert.rejects(call(name, bad), { code: 'actor_token_mismatch' });
    }
    assert.equal(revision(), 0);
    await call('grant_compendium_item', { actorId: 'hero', customItem: potion });
    await call('spend_resource', { actorId: 'hero', itemId: potion.id });
    assert.equal(quantity(await sheet('owner')), 4);
    for (const tokenId of ['a', 'b']) {
      const placed = await grant(tokenId, potion);
      assert.equal(placed.tokenId, tokenId);
      assert.equal(placed.actorId, 'enemy');
    }
    const spend = (tokenId, extra = {}) => ({
      tool: 'spend_resource', arguments: { tokenId, itemId: potion.id, ...extra },
    });
    await call('execute_operations', { calls: [
      spend('a', { delta: -2 }), spend('a', { delta: 1 }), spend('a', { unlimited: true }),
      spend('a'), spend('b', { delta: -2 }),
    ] });
    assert.equal(quantity(await sheet('a')), 4);
    assert.equal(quantity(await sheet('b')), 3);
    assert.equal(quantity(await call('get_actor_sheet', { actorId: 'enemy' })), undefined);
    await call('spend_resource', { tokenId: 'a', resourceId: 'rage' });
    const rage = result => result.resources.find(res => res.id === 'rage')?.current;
    assert.equal(rage(await sheet('a')), 2);
    assert.equal(rage(await sheet('b')), 3);
    await grant('a', { category: 'features', name: '潜伏', id: 'stalk' });
    await grant('a', { category: 'actions', name: '猛扑', id: 'pounce' });
    assert.ok((await sheet('a')).features.some(f => f.id === 'stalk'));
    assert.ok(!(await sheet('b')).features.some(f => f.id === 'stalk'));
    const actions = card => card.actions.map(action => action.id);
    assert.deepEqual(actions(await sheet('a')), ['claw', 'pounce']);
    assert.deepEqual(actions(await sheet('b')), ['claw']);
    if (ruleset.id === 'pf1e') {
      const itemId = spells.items[0].id;
      await call('grant_compendium_item', { tokenId: 'b', actorId: 'enemy', itemId });
      assert.deepEqual(actions(await sheet('b')), ['claw', itemId]);
      assert.deepEqual(actions(await sheet('a')), ['claw', 'pounce']);
    }
  });
}
