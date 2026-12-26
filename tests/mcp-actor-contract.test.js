import test from 'node:test';
import { actionCardHtml } from '../src/chat/controller.js';
import { describeLearnedSpell } from '../src/actions/spell-cast.js';
import { renderActorActionsTab } from '../src/actions/ui/sheet-panel.js';
import { applyStatusMessage } from '../deployment/local-server/status-operations.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMcpRuntime, MCP_TOOLS, READONLY_TOOLS } from '../mcp/src/runtime.mjs';
import { registerPf1eSpells } from '../src/rulesets/pf1e/spell-index.js';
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

function fixture(ruleset, { setup, rng, readOnly = false, users = [] } = {}) {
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
  setup?.(hero, enemy, base.preferences.entitySystem);
  const world = createWorldV2FromRuntimeState(base, { mapPackage, ruleset, worldId: 'test' });
  let state = projectWorldV2ToRuntimeState(base, world, { mapPackage, ruleset });
  let revision = 0;
  const mcp = createMcpRuntime({
    getWorld: () => ({ worldId: 'test', state, revision }),
    getMapForScene: () => mapPackage, getRuleset: () => ruleset, compendiumStore,
    getEncounterUsers: () => users,
    readOnly,
    commitOperations: async ({ operations, sceneOrigin }) => {
      if (sceneOrigin.expectedRevision !== undefined) assert.equal(sceneOrigin.expectedRevision, revision);
      const result = applyWorldOperations(state, operations, { mapPackage, ruleset, rng, source: { role: 'gm' },
        applyStatus: (current, message) => applyStatusMessage(current, message, { mutate: true }),
      });
      state = result.state;
      return { revision: ++revision, results: result.results };
    },
  });
  const call = async (name, args) => JSON.parse((await mcp.callTool(name, args)).content[0].text);
  return { call, state: () => state, sheet: tokenId => call('get_actor_sheet', { tokenId }), revision: () => revision };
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

const attackRequest = { action: 'preview', casterTokenId: 'owner', targetTokenId: 'a', actionId: 'pf1e-longsword' };
function attackFixture(rolls = [], { setup, readOnly } = {}) {
  return fixture(pf1eRuleset, {
    readOnly, rng(lo, hi) {
      const roll = rolls.shift();
      assert.ok(roll >= lo && roll < hi, `unexpected roll ${roll}, expected [${lo},${hi})`);
      return roll;
    },
    setup(hero, enemy, system) {
      hero.system.actions = structuredClone(pf1eRuleset.actions.presets.filter(p => ['pf1e-longsword', 'pf1e-longbow'].includes(p.id)));
      hero.system.combat.bab = 8;
      hero.system.attributes.str = 16;
      hero.system.attributes.dex = 14;
      hero.system.features = [];
      hero.system.classes = [];
      hero.system.inventory = [];
      enemy.system.health.max = enemy.system.runtime.health.current = 50;
      setup?.(hero, enemy, system);
    },
  });
}

test('MCP weapon preview is deterministic, checks scope and revision, resolves once, undoes only that strike', async () => {
  const rolls = [19, 18, 2, 7];
  const { call, sheet, revision, state } = attackFixture(rolls);
  const before = await sheet('a');
  const preview = await call('weapon_attack', attackRequest);
  assert.equal(rolls.length, 4);
  assert.equal(preview.check.modifier, 11);
  assert.equal(preview.damage[0].formula, '1d8+3');
  assert.equal(preview.check.targetValue, before.ac);
  assert.equal(revision(), 0);
  const args = { ...attackRequest, action: 'resolve', previewId: preview.previewId };
  await assert.rejects(call('weapon_attack', { ...args, targetTokenId: 'b' }), { code: 'stale_preview' });
  const result = await call('weapon_attack', args);
  assert.equal(result.status, 'applied');
  assert.equal(result.appliedDamage, 15);
  assert.deepEqual(result.damageSegments[0].criticalTotals, [5, 10]);
  assert.deepEqual(result.damageSegments[0].criticalDice, [[2], [7]]);
  const html = actionCardHtml(state().preferences.chatSystem.messages.at(-1).data);
  assert.match(html, /重击分次 5 \+ 10 = 15/);
  assert.match(html, /骰面 \[2, 7\]/);
  assert.equal((await sheet('a')).health.current, 35);
  assert.equal((await sheet('b')).health.current, 50);
  assert.equal((await call('weapon_attack', args)).repeated, true);
  assert.equal(revision(), 1);
  const undo = { action: 'undo', resolutionId: result.resolutionId };
  assert.equal((await call('weapon_attack', undo)).status, 'reverted');
  assert.equal((await sheet('a')).health.current, 50);
  await assert.rejects(call('weapon_attack', undo), { code: 'resolution_not_applied' });
  assert.equal((await call('weapon_attack', args)).status, 'reverted');
  assert.equal(revision(), 2);
});

test('MCP prevents stale attacks and refuses to roll back over a subsequent heal', async () => {
  const { call, sheet } = attackFixture([15, 5]);
  const { previewId } = await call('weapon_attack', attackRequest);
  const args = { ...attackRequest, previewId, action: 'resolve' };
  await call('apply_hp_change', { tokenIds: ['a'], mode: 'damage', amount: 1 });
  await assert.rejects(call('weapon_attack', args), { code: 'stale_preview' });
  args.previewId = (await call('weapon_attack', attackRequest)).previewId;
  const result = await call('weapon_attack', args);
  await call('apply_hp_change', { tokenIds: ['a'], mode: 'heal', amount: 2 });
  await assert.rejects(call('weapon_attack', { action: 'undo', resolutionId: result.resolutionId }), { code: 'weapon_undo_conflict' });
  assert.equal((await sheet('a')).health.current, 43);
});

test('MCP full attack resolves each hit and DR separately, debits all shots once and refunds after undo', async () => {
  function setup(hero, enemy) {
    hero.system.inventory = [{ id: 'arrows', name: '箭', quantity: 3, category: 'consumable' }];
    hero.system.actions.find(a => a.id === 'pf1e-longbow').ammo = { itemId: 'arrows', perShot: 1 };
    enemy.system.defense.dr = '2/—';
  }
  const args = { ...attackRequest, actionId: 'pf1e-longbow', fullAttack: true };
  const { call, sheet, state } = attackFixture([12, 5, 11, 6], { setup });
  const preview = await call('weapon_attack', args);
  assert.deepEqual(preview.attackBonuses, [10, 5]);
  assert.equal(preview.resource.amount, 2);
  const result = await call('weapon_attack', { ...args, action: 'resolve', previewId: preview.previewId });
  assert.deepEqual(result.checks.map(c => c.total), [22, 16]);
  const html = actionCardHtml(state().preferences.chatSystem.messages.at(-1).data);
  assert.match(html, /2 击命中 2/);
  assert.match(html, /第 2 击 · 攻击检定/);
  assert.match(html, /物理减伤 −2/);
  assert.equal(result.appliedDamage, 7);
  assert.equal(result.resourceConsumed.deducted, 2);
  assert.equal((await sheet('a')).health.current, 43);
  const short = await call('weapon_attack', args);
  assert.equal(short.resource.current, 1);
  assert.equal(short.errors.length, 1);
  await assert.rejects(call('weapon_attack', { ...args, action: 'resolve', previewId: short.previewId }), { code: 'insufficient_resource' });
  const undo = await call('weapon_attack', { action: 'undo', resolutionId: result.resolutionId });
  assert.equal(undo.resourcesRefunded, true);
  assert.equal((await call('weapon_attack', args)).resource.current, 3);
  assert.equal((await sheet('a')).health.current, 50);
});

test('MCP rule cards target individual monsters, validate previews and fail closed in other rulesets', async () => {
  const { call, sheet } = attackFixture();
  const tokenId = 'a';
  const catalog = await call('preview_rule_card', { tokenId });
  assert.equal(catalog.scope, 'syntheticActor');
  const args = { tokenId, card: catalog.example };
  const preview = await call('preview_rule_card', args);
  const { previewId } = preview;
  assert.ok(preview.changes.some(c => c.target === 'system.combat.cmb' && c.after === c.before + 1));
  await assert.rejects(call('apply_rule_card', { ...args, previewId, tokenId: 'b' }), { code: 'stale_preview' });
  const { cardId } = await call('apply_rule_card', { ...args, previewId });
  assert.equal((await sheet('a')).combat.attackBonus, 1);
  assert.equal((await sheet('b')).combat.attackBonus, 0);
  const edit = { tokenId, action: 'toggle', cardId, enabled: false };
  const stop = await call('preview_rule_card', edit);
  await assert.rejects(call('apply_rule_card', { ...edit, enabled: true, previewId: stop.previewId }), { code: 'stale_preview' });
  await call('apply_rule_card', { ...edit, previewId: stop.previewId });
  assert.equal((await sheet('a')).combat.attackBonus, 0);
  const remove = { tokenId, action: 'delete', cardId };
  const deletion = await call('preview_rule_card', remove);
  await call('apply_rule_card', { ...remove, previewId: deletion.previewId });
  assert.ok(!(await sheet('a')).features.some(f => f.id === cardId));
  await assert.rejects(fixture(infiniteHorrorRuleset).call('preview_rule_card', args), { code: 'rule_cards_unavailable' });
});

test('MCP query permission exposes pure previews and never commits writes', async () => {
  const { call, revision } = attackFixture([], { readOnly: true });
  await call('weapon_attack', attackRequest);
  await call('preview_rule_card', { tokenId: 'owner' });
  await call('manage_party', { action: 'list' });
  await call('manage_trigger', { action: 'list' });
  for (const [name, params] of [
    ['spawn_token', { preview: true, name: '怪物', x: 1, y: 1 }], ['spawn_token', { encounter: [], preview: 'true' }],
    ['cast_spell', {}], ['cast_spell', { action: 'prepare' }], ['cast_spell', { action: 'undo' }],
    ['weapon_attack', { ...attackRequest, action: 'resolve' }], ['weapon_attack', { action: 'undo' }],
    ['apply_rule_card', { tokenId: 'a' }], ['manage_trigger', { action: 'reset' }],
    ['manage_party', { action: 'assign' }], ['roll_dice', { expression: '1d6', postToChat: true }],
  ]) await assert.rejects(call(name, params), { code: 'mcp_readonly' });
  assert.equal(revision(), 0);
});

test('MCP status in a batch is resolved before the following roll, stacks and notes survive toggles, rounds expire', async () => {
  const { call, sheet } = attackFixture([11, 12, 13]);
  const tokenId = 'a';
  const add = (name, value, bonusType, stacks = 1) => ({ tool: 'add_buff', arguments: {
    tokenId, name, stacks, note: '保留', changes: [{ target: 'ref', value, bonusType }],
    ...(stacks > 1 ? { remainingRounds: 2 } : {}),
  } });
  const check = { tool: 'group_check', arguments: { tokenIds: [tokenId], check: 'ref', dc: 12 } };
  const { steps } = await call('execute_operations', { calls: [
    add('反射1', 1, 'resistance'), check, add('士气1', 2, 'morale', 2), check, add('更强士气1', 5, 'morale'), check,
  ] });
  assert.deepEqual([1, 3, 5].map(i => steps[i].results[0].total), [12, 17, 19]);
  assert.equal(new Set([0, 2, 4].map(i => steps[i].statusId)).size, 3);
  const ref = async id => (await sheet(id)).saves.find(s => s.id === 'ref').total;
  assert.equal(await ref('b'), 0);
  assert.equal(await ref('a'), 6);
  const statusId = steps[2].statusId;
  await call('remove_buff', { tokenId, statusId: steps[4].statusId });
  const update = patch => call('update_buff', { tokenId, statusId, ...patch });
  await assert.rejects(update({ enabled: 'false' }));
  await assert.rejects(update({ remainingRounds: 0 }));
  await update({ enabled: false });
  assert.equal(await ref('a'), 1);
  await update({ enabled: true });
  assert.equal(await ref('a'), 5);
  await call('start_combat', { tokenIds: [tokenId] });
  await call('next_turn', {});
  await update({ remainingRounds: 2 });
  await call('next_turn', {});
  const status = (await sheet('a')).statuses.find(s => s.statusId === statusId);
  assert.deepEqual([status.stacks, status.note, status.duration.remaining], [2, '保留', 1]);
  const expired = await call('next_turn', {});
  assert.equal(expired.expiredCount, 1);
  assert.equal(await ref('a'), 1);
  await call('add_buff', { tokenId, statusId, remainingRounds: 1 });
  assert.equal(await ref('a'), 3);
  const turn = await call('execute_operations', { calls: [{ tool: 'next_turn', arguments: {} }] });
  assert.equal(turn.steps[0].expiredCount, 1);
  assert.equal(await ref('a'), 1);
});

test('CL 1 burning hands uses the trusted profile on the sheet, in readonly MCP and through reversible friendly fire', async () => {
  const spellId = 'pf1e-burning-hands';
  function setup(hero, enemy, system) {
    delete hero.system.spellcasting.sources;
    delete hero.system.spellcasting.primarySourceId;
    hero.system.classes = [];
    hero.system.spellcasting.casterLevel = 1;
    hero.system.actions = structuredClone(spells.items.filter(item => item.id === spellId));
    hero.system.spellcasting.spellSlots[1] = { current: 2, max: 2 };
    hero.system.runtime.spellSlots[1] = { current: 2, maxOverride: null };
    hero.partyId = 'A';
    hero.disposition = 'friendly';
    enemy.system.health.max = enemy.system.runtime.health.current = 50;
    enemy.partyId = 'B';
    enemy.disposition = 'hostile';
    const friend = structuredClone(enemy);
    Object.assign(friend, { id: 'ally', partyId: 'A', disposition: 'friendly' });
    system.actors.push(friend);
    system.tokens[2].actorId = friend.id;
    system.tokens[2].x = 53;
  }
  const args = { action: 'preview', casterTokenId: 'owner', spellId, targetPoint: { x: 52, y: 50 } };
  const ro = fixture(pf1eRuleset, { setup, readOnly: true });
  const inclusive = await ro.call('cast_spell', { ...args, includeAllies: true });
  assert.equal(inclusive.casterLevel, 1);
  assert.equal(inclusive.damage[0].formula, '1d4');
  assert.deepEqual(inclusive.targetIds, ['a', 'b']);
  assert.equal(ro.revision(), 0);
  const { call, state, sheet } = fixture(pf1eRuleset, { setup, rng: lo => lo });
  const actor = state().preferences.worldV2.actors.find(a => a.id === 'hero');
  const html = renderActorActionsTab({ actor, quickSpell: describeLearnedSpell, spellcasting: pf1eRuleset.actor.derive(actor).spellcasting });
  // The SVG href includes the checkout path, which can itself contain dice
  // notation (e.g. a temporary directory with "3d4" in its random suffix).
  const sheetText = html.replace(/<[^>]+>/g, ' ');
  assert.match(sheetText, /\b1d4\b/);
  assert.doesNotMatch(sheetText, /3d4/);
  assert.equal((await sheet('owner')).actions[0].casting[0].damage[0], '1d4');
  await assert.rejects(call('cast_spell', { ...args, includeAllies: 'false' }));
  await assert.rejects(call('cast_spell', { ...args, targetIds: [] }));
  const preview = await call('cast_spell', { ...args, includeAllies: false });
  assert.deepEqual(preview.targetIds, ['a']);
  const confirmed = { ...args, action: 'cast', includeAllies: false, previewId: preview.previewId };
  assert.ok(confirmed.previewId);
  for (const change of [{ includeAllies:true }, { targetPoint: { x:51, y:50 } }, { resolutionId:'collision' }]) {
    await assert.rejects(call('cast_spell', { ...confirmed, ...change }), { code: 'stale_preview' });
  }
  await assert.rejects(call('execute_operations', { calls:[{ tool: 'cast_spell', arguments:confirmed }] }));
  const cast = await call('cast_spell', confirmed);
  assert.equal(cast.results[0].appliedDamage, 1);
  const repeated = await call('cast_spell', confirmed);
  assert.equal(repeated.repeated, true);
  assert.equal(repeated.status, 'applied');
  assert.equal(repeated.revision, cast.revision);
  assert.deepEqual(repeated.results, cast.results);
  assert.deepEqual(cast.targetIds, ['a']);
  assert.equal((await sheet('b')).health.current, 50);
  assert.equal((await sheet('a')).health.current, 49);
  assert.equal((await call('cast_spell', args)).resource.current, 1);
  const stale = await call('cast_spell', args);
  await call('cast_spell', { action: 'undo', resolutionId: cast.resolutionId });
  assert.equal((await call('cast_spell', confirmed)).status, 'reverted');
  await assert.rejects(call('cast_spell', { ...args, action:'cast', previewId:stale.previewId }), { code:'stale_preview' });
  assert.equal((await call('cast_spell', args)).resource.current, 2);
  const custom = { ...args, resolutionId: 'my-spell' };
  const p = await call('cast_spell', custom);
  const c = { ...custom, action:'cast', previewId: p.previewId };
  assert.equal((await call('cast_spell', c)).resolutionId, custom.resolutionId);
  assert.equal((await call('cast_spell', c)).repeated, true);
  await call('cast_spell', {action:'undo',resolutionId:custom.resolutionId});
  const legacy = await call('cast_spell', { ...args, action: 'cast', includeAllies: false });
  assert.deepEqual(legacy.targetIds, ['a']);
  await call('cast_spell', { action:'undo', resolutionId:legacy.resolutionId });
  assert.equal((await sheet('a')).health.current, 50);
});

test('timed HP ceilings are used consistently by healing, weapon damage and undo on a detached token', async () => {
  const { call, sheet } = attackFixture([12, 5]);
  await call('add_buff', { tokenId:'a', name:'坚韧', remainingRounds:2, changes:[{ target:'health.max', value:10 }] });
  assert.equal((await sheet('a')).health.max, 60);
  await call('apply_hp_change', { tokenIds:['a'], mode:'heal', amount:10 });
  assert.equal((await sheet('a')).health.current, 60);
  const preview = await call('weapon_attack', attackRequest);
  const applied = await call('weapon_attack', { ...attackRequest, action:'resolve', previewId:preview.previewId });
  assert.equal(applied.appliedDamage, 8);
  assert.equal((await sheet('a')).health.current, 52);
  await call('weapon_attack', { action:'undo', resolutionId:applied.resolutionId });
  assert.equal((await sheet('a')).health.current, 60);
  assert.deepEqual([(await sheet('b')).health.current, (await sheet('b')).health.max], [50, 50]);
});

test('existing companions keep their instance on release, require a current revision and check player ownership', async () => {
  const { call, revision, state } = fixture(pf1eRuleset, {
    users: [{ id: 'u1', name: '团员', role: 'player', ownership: { hero: 'owner' } },
      { id: 'u2', name: '访客', role: 'player', ownership: {} }],
    setup(hero, enemy, system) {
      system.tokens[1].visibility = { mode: 'public' };
    },
  });
  const list = () => call('manage_affiliation', { action: 'list', ownerTokenId: 'owner' });
  const act = (action, options = {}) => call('manage_affiliation', { action, tokenId: 'a', expectedRevision: revision(), ...options });
  const findToken = () => state().preferences.worldV2.scenes[0].tokens.find(t => t.id === 'a');
  const request = { affiliationType: 'companion', ownerTokenId: 'owner' };
  assert.deepEqual((await list()).owners[0].controllers.map(p => p.id), ['u1']);
  await assert.rejects(act('bind', { ...request, expectedRevision: 9 }), { code: 'stale_preview' });
  await assert.rejects(act('bind', { ...request, controllerPlayerId: 'u2' }), { code: 'actor_not_owned' });
  assert.equal(revision(), 0);
  assert.equal(findToken().ownerActorId ?? null, null);
  await act('bind', request);
  await act('control', { controllerPlayerId: 'u1' });
  await act('share', { mode: 'add' });
  const pet = (await list()).affiliations[0];
  assert.deepEqual([pet.tokenId, pet.ownerActorId, pet.controllerPlayerId, pet.visionShare], ['a', 'hero', 'u1', 'add']);
  await assert.rejects(act('dismiss'), { code: 'confirmation_required' });
  await act('release');
  assert.deepEqual((await list()).affiliations, []);
  assert.deepEqual(findToken().controllerUserIds || [], []);
  assert.equal(findToken().actorId, 'enemy');
  assert.equal(findToken().effects.some(e => e.visionShare), false);
  assert.equal(revision(), 4);
});

test('MCP catalogue index and pagination describe the same deduplicated resource subsets', async () => {
  const { call, revision } = fixture(pf1eRuleset, { readOnly: true });
  const query = (args) => call('search_compendium', { limit: 1, ...args });
  const all = await query({ includeIndex: true });
  assert.equal(Object.values(all.categoryIndex).reduce((n, section) => n + section.total, 0), all.total);
  for (const [category, group] of [['features', '背景特质'], ['items', '重刃'], ['actions', '战技']]) {
    const requested = all.categoryIndex[category].groups[group];
    assert.ok(requested > 1, group);
    const first = await query({ category, group });
    const second = await query({ category, group, offset: 1 });
    assert.equal(first.total, requested);
    assert.equal(second.total, requested);
    assert.notEqual(first.items[0].id, second.items[0].id);
    assert.equal(first.categoryIndex, undefined);
  }
  assert.equal(revision(), 0);
});

test('MCP resolves the HUD primary weapon, including zero-stock unlimited arrows and linked ammo costs', async () => {
  for (const linked of ['none', 'ammo', 'cost']) {
    for (const free of ['none', 'quiver', 'bow']) {
      const unlimited = free !== 'none';
      const stock = unlimited ? 0 : 5;
      const { call, sheet } = attackFixture([13, 4, 11, 5], { setup(hero) {
        const ammo = { itemId: 'arrows', perShot: 2 };
        const bow = hero.system.actions.find(a => a.id === 'pf1e-longbow');
        if (linked === 'ammo') bow.ammo = ammo;
        if (linked === 'cost') bow.cost = { type: 'ammo', ...ammo, amount: 2 };
        hero.system.inventory = [
          { id: 'arrows', name: '长箭', quantity: stock, category: 'ammo', unlimited: free === 'quiver' },
          { id: 'quiver2', name: '备用箭', quantity: 10, category: 'ammo' },
          { id: 'bow', name: '猎弓', category: 'weapon', quantity: 1, equipped: true, isPrimary: true,
            ...(linked === 'none' ? {} : { actionId: bow.id }), unlimited: free === 'bow',
            weapon: { attackType: 'ranged', damageFormula: '1d8', damageType: '穿刺', ammoPerShot: 2, ammoItemId: 'arrows' } },
        ];
      } });
      const listing = await sheet('owner');
      const key = linked + '/' + free;
      assert.equal(listing.primaryAttack.itemId, 'bow', key);
      assert.equal(listing.primaryAttack.resource.infinite, unlimited, key);
      assert.equal(listing.primaryWeapon.infiniteAmmo, unlimited, key);
      const args = { ...attackRequest, actionId: listing.primaryAttack.id, fullAttack: true };
      const preview = await call('weapon_attack', args);
      assert.equal(preview.resource.amount, 4, key);
      assert.equal(preview.weaponItemId, 'bow', key);
      assert.ok(preview.resource.sufficient, key);
      const applied = await call('weapon_attack', { ...args, action: 'resolve', previewId: preview.previewId });
      assert.equal(applied.resourceConsumed.deducted, unlimited ? 0 : 4, key);
      assert.equal((await sheet('owner')).primaryWeapon.ammoRemaining, unlimited ? 0 : 1, key);
      await call('weapon_attack', { action: 'undo', resolutionId: applied.resolutionId });
      const restored = await sheet('owner');
      assert.equal(restored.primaryWeapon.ammoRemaining, stock, key);
      assert.equal(restored.inventory.find(i => i.id === 'quiver2').quantity, 10);
    }
  }
});

test('MCP unarmed strike uses the same nonlethal damage track as the HUD and undoes it cleanly', async () => {
  const { call, sheet } = attackFixture([13, 2]);
  const { primaryAttack } = await sheet('owner');
  assert.ok(primaryAttack.unarmed);
  const args = { ...attackRequest, actionId: primaryAttack.id };
  const preview = await call('weapon_attack', args);
  const res = await call('weapon_attack', { ...args, action: 'resolve', previewId: preview.previewId });
  const hit = (await sheet('a')).health;
  assert.deepEqual([hit.current, hit.nonlethal], [50, 5]);
  await call('weapon_attack', { action: 'undo', resolutionId: res.resolutionId });
  assert.equal((await sheet('a')).health.nonlethal, 0);
});

test('MCP damage type is locked to the preview, only one alternative bypasses DR, combined types bypass either', async () => {
  for (const [listed, selected, expected] of [
    ['穿刺或挥砍', undefined, 3],
    ['穿刺或挥砍', '挥砍', 8],
    ['穿刺和挥砍', undefined, 8],
    ['钝击，穿刺 或挥砍', '钝击', 3],
    ['钝击，穿刺 或挥砍', '挥砍', 8],
  ]) {
    const { call, sheet, revision } = attackFixture([12, 5], { setup(hero, enemy) {
      hero.system.actions.find(a => a.id === attackRequest.actionId).effects.damage[0].damageType = listed;
      enemy.system.defense.dr = '5/挥砍';
    } });
    const preview = args => call('weapon_attack', { ...attackRequest, ...args });
    const first = await preview({});
    assert.equal(first.weaponDamageTypes?.length || 0, listed.includes('和') ? 0 : listed.includes('，') ? 3 : 2);
    await assert.rejects(preview({ weaponDamageType: '魔法' }), { code: 'invalid_weapon_options' });
    if (selected) await assert.rejects(preview({ action: 'resolve', weaponDamageType: selected, previewId: first.previewId }),
      { code: 'stale_preview' });
    const info = { weaponDamageType: selected };
    const last = await preview(info);
    assert.equal(revision(), 0);
    const hit = await preview({ ...info, action: 'resolve', previewId: last.previewId });
    assert.equal(hit.appliedDamage, expected);
    assert.equal(hit.damageSegments[0].damageType, selected || first.weaponDamageType || listed);
    assert.equal((await sheet('a')).health.current, 50 - expected);
    await call('weapon_attack', { action: 'undo', resolutionId: hit.resolutionId });
    assert.deepEqual((await preview({})).weaponDamageTypes, first.weaponDamageTypes);
  }
});

test('MCP describes the strict card format and can grant a static custom PF1e feature', async () => {
  const { call, sheet } = attackFixture();
  const catalog = await call('preview_rule_card', { tokenId: 'a' });
  const card = schema('preview_rule_card').properties.card;
  assert.deepEqual(card, schema('apply_rule_card').properties.card);
  assert.deepEqual(card.properties.when.enum, Object.keys(catalog.conditions));
  assert.deepEqual(card.properties.source.enum, Object.keys(catalog.sources));
  assert.equal(card.additionalProperties, false);
  const changes = card.properties.changes;
  assert.equal(changes.maxItems, 6);
  assert.deepEqual(changes.items.properties.mode.enum, ['add']);
  assert.deepEqual(changes.items.properties.bonusType.enum, [...Object.keys(catalog.bonusTypes), 'natural']);
  assert.ok(schema('grant_compendium_item').properties.customItem.properties.modifiers);
  await call('grant_compendium_item', { tokenId: 'a', category: 'features',
    customItem: { id: 'steady', category: 'feat', name: '静态修正', enabled: true, modifiers: catalog.example.changes } });
  assert.equal((await sheet('a')).combat.attackBonus, 1);
  assert.equal((await sheet('b')).combat.attackBonus, 0);
});

test('MCP and cast dialog can override Power Attack and Deadly Aim without editing a character', async () => {
  const { collectCastDialogOptions, renderCastDialogHtml } = await import('../src/actions/ui/cast-dialog.js');
  const { call } = attackFixture([12, 5], { setup(hero) {
    hero.system.features = [{id:'feat-power-attack'}, {id:'chm-feat-致命瞄准'}];
  } });
  const preview = (actionId, extra={}) => call('weapon_attack', { ...attackRequest, actionId, ...extra });
  for (const [actionId, field, normal] of [['pf1e-longsword','powerAttack',11],['pf1e-longbow','deadlyAim',10]]) {
    const action = pf1eRuleset.actions.presets.find(p => p.id === actionId);
    const html = renderCastDialogHtml({ action, pf1e:true });
    assert.ok(html.includes(`name="${field}"`));
    const choose = value => collectCastDialogOptions({querySelector:s=>s==='[name="'+field+'"]'?{value}:null}).situationalModifiers;
    assert.equal(choose(''), null);
    for (const [key, flag] of [['on', true],['off',false]]) {
      assert.equal(choose(key)[field], flag);
      const result = await preview(actionId, { [field]:flag });
      assert.equal(result.check.modifier, normal - (flag ? 3 : 0));
      if (flag) assert.ok(result.tacticalSources.some(s => s.damage === 6));
      else assert.ok(result.tacticalNotes.some(s => s.includes('本次关闭')));
    }
    assert.equal((await preview(actionId)).check.modifier, normal - 3);
    await assert.rejects(preview(actionId, { [field]:'false' }), { code:'invalid_weapon_options' });
  }
  await assert.rejects(preview('pf1e-longsword', { deadlyAim:true }), { code:'invalid_weapon_options' });
  const off = await preview('pf1e-longsword', { powerAttack:false });
  const submit = { ...attackRequest, action:'resolve', previewId:off.previewId };
  await assert.rejects(call('weapon_attack', submit), { code:'stale_preview' });
  const done = await call('weapon_attack', { ...submit, powerAttack:false });
  assert.equal(done.appliedDamage, 8);
  assert.equal((await preview('pf1e-longsword')).check.modifier, 8);
});

test('MCP advertises exactly what it omits and expands all sections for a large sheet', async () => {
  const { call } = attackFixture([], { setup(hero) {
    const rows = (count, prefix) => Array.from({ length:count }, (_, i) => ({ id:prefix+i, name:prefix+i }));
    const action = hero.system.actions[0];
    hero.system.actions = rows(130, 'act-').map(a => ({ ...structuredClone(action), ...a }));
    hero.system.inventory = rows(83, 'ammo-').map(i => ({ ...i, category:'ammo', quantity:5 }));
    hero.system.skills = rows(65, 'skill-').map(s => ({ ...s, ability:'dex', ranks:1 }));
    hero.system.features = rows(515, 'passive-');
  } });
  const summary = await call('get_actor_sheet', { tokenId:'owner' });
  assert.equal(summary.truncated, true);
  const full = await call('get_actor_sheet', { tokenId:'owner', includeSources:true });
  assert.equal(full.truncated, undefined);
  assert.equal(full.omitted, undefined);
  for (const [key, count] of Object.entries({ actions:130, inventory:83, ammo:83, skills:65, features:515 })) {
    assert.equal(full[key].length, count, key);
    assert.equal(summary[key].length + summary.omitted[key], count, key);
  }
  assert.equal(full.features.at(-1).id, 'passive-514');
  assert.equal(full.actions.at(-1).id, 'act-129');
  assert.equal(full.inventory.at(-1).id, 'ammo-82');
  const dict = await call('preview_rule_card', { tokenId:'owner', action:'save' });
  assert.ok(dict.targets['system.skills.skill-64']);
});

test('PF1e buffs share writable targets with the editor and retain large sets of modifiers and Unicode skills', async () => {
  const { call, sheet, revision } = attackFixture([], { setup(hero) {
    hero.system.skills = [{id:'重要-技能',name:'测绘',ability:'int', ranks:1}];
  } });
  const grant = changes => call('add_buff',{ tokenId:'owner', name:'临时强化', changes });
  const base = await sheet('owner');
  for (const target of ['system.health.current','attributes.wrong','system.secret','skills.不存在']) {
    const change = { target, value:5 };
    await assert.rejects(grant([change]), { code:'unknown_actor_attribute_path' });
    await assert.rejects(call('grant_compendium_item', {tokenId:'owner',category:'features',
      customItem:{name:'坏的修正',modifiers:[change]}}), { code:'unknown_actor_attribute_path' });
  }
  const cap = schema('add_buff').properties.changes.maxItems;
  await assert.rejects(grant(Array.from({length:cap+1},()=>({target:'attack',value:1}))));
  assert.equal(revision(),0);
  const changes = [
    {target:'system.skills.all',value:2,bonusType:'morale'},
    {target:'skills.重要-技能',value:1,bonusType:'morale'},
    {target:'saves.all',value:2,bonusType:'morale'},
    {target:'saves.ref',value:1,bonusType:'morale'},
    {target:'defense.resistances.fire',value:5},
    {target:'defense.sr',value:13},
  ];
  await grant([...changes, ...Array.from({length:cap-changes.length},()=>({target:'attack',value:1}))]);
  const after = await sheet('owner');
  assert.equal(after.combat.attackBonus, base.combat.attackBonus+cap-changes.length);
  assert.equal(after.skills[0].total,base.skills[0].total+2);
  assert.deepEqual(after.saves.map(s=>s.total),base.saves.map(s=>s.total+2));
  assert.equal(after.defense.resistances.fire,5);
  assert.equal(after.defense.sr,13);
});

test('MCP uses the same two tools for mixed packs, active card casts, retries, edits and undo', async () => {
  const { call, sheet, revision } = fixture(pf1eRuleset, { rng: lo => lo });
  const tokenId = 'owner';
  const dict = await call('preview_rule_card', { tokenId });
  const file = structuredClone(dict.packExample);
  file.cards.push(pf1eRuleset.actor.ruleCards.pack.asPassive(dict.example));
  const request = { tokenId, action: 'import', pack: file };
  const trial = await call('preview_rule_card', request);
  assert.equal(revision(), 0);
  assert.ok(trial.changed >= 4);
  await assert.rejects(call('apply_rule_card', { ...request, previewId: trial.previewId, pack: { ...file, cards: file.cards.slice(0, 1) } }),
    { code: 'stale_preview' });
  const run = async params => {
    const preview = await call('preview_rule_card', params);
    assert.ok(!preview.errors?.length, JSON.stringify(preview.errors));
    const args = { ...params, previewId: preview.previewId };
    return { result: await call('apply_rule_card', args), args, preview };
  };
  await call('apply_rule_card', { ...request, previewId: trial.previewId });
  assert.equal((await call('preview_rule_card', request)).changed, 0);
  const dump = await call('preview_rule_card', { action: 'export', tokenId });
  const custom = dump.pack.cards.find(c => c.id === 'rc-heal');
  assert.ok(custom);
  assert.equal((await sheet(tokenId)).actions.find(a => a.id === custom.id).activeType, 'ability');
  await assert.rejects(call('apply_rule_card', { action: 'export', tokenId, previewId: 'x' }), { code: 'mcp_invalid_params' });
  for (const [actionId, ids] of [['rc-heal', []], ['pf1e-trip', ['a']], ['pf1e-longsword', ['a']], ['pf1e-magic-missile', ['a']]]) {
    const { result, args } = await run({ action: 'use', tokenId, actionId, targetIds: ids });
    assert.equal(result.status, 'applied', actionId);
    const after = revision();
    assert.equal((await call('apply_rule_card', args)).repeated, true);
    assert.equal(revision(), after);
    await assert.rejects(call('apply_rule_card', { ...args, targetIds: ['b'] }), { code: 'stale_preview' });
    const undo = await run({ action: 'undo', tokenId, resolutionId: result.resolutionId });
    assert.equal(undo.result.status, 'reverted');
    assert.equal((await call('apply_rule_card', args)).status, 'reverted');
  }
  await run({ action: 'replace', actionId: custom.id, tokenId, pack: { ...file, cards: [{ ...custom, name: '改良自疗' }] } });
  assert.equal((await sheet(tokenId)).actions.find(a => a.id === custom.id).name, '改良自疗');
  await run({ action: 'remove', actionId: custom.id, tokenId });
  assert.equal((await sheet(tokenId)).actions.find(a => a.id === custom.id), undefined);
});

test('read-only MCP can export and preview active cards but cannot import, cast or overwrite', async () => {
  const { call, revision } = fixture(pf1eRuleset, { readOnly: true });
  const tokenId = 'owner';
  const pack = (await call('preview_rule_card', { action: 'export', tokenId })).pack;
  await assert.rejects(call('preview_rule_card', { action: 'use', actionId: 'pf1e-acid-splash', targetIds: ['a'], tokenId }),
    { code: 'spell_not_known' });
  for (const request of [{ action: 'import', pack, tokenId },
    { action: 'use', actionId: 'pf1e-magic-missile', targetIds: ['a'], tokenId }]) {
    const { previewId } = await call('preview_rule_card', request);
    await assert.rejects(call('apply_rule_card', { ...request, previewId }), { code: 'mcp_readonly' });
  }
  assert.equal(revision(), 0);
});

test('read-only MCP card export paginates on UTF-8 boundaries and refuses out-of-range parts', async () => {
  const { call, state, revision } = fixture(pf1eRuleset, { readOnly: true });
  const service = pf1eRuleset.actor.ruleCards.pack;
  const actor = state().preferences.worldV2.actors.find(a => a.id === 'hero');
  const spell = { mode: 'active', type: 'ability', id: 'rc-many', name: '连续射击 · 甲乙丙丁',
    rangeMeters: 9, targeting: { mode: 'single' }, check: { kind: 'attack', attackType: 'ranged' },
    effects: { damage: Array.from({ length: 12 }, () => ({ damageType: '火焰', formula: '1d6' })) } };
  assert.equal(service.apply(actor, service.operation(service.wrap([spell]))).changed, true);
  const template = actor.system.actions.at(-1);
  actor.system.actions = Array.from({ length: 1200 }, (_, i) => ({ ...template, id: 'rc-test-' + i }));
  const request = part => call('preview_rule_card', { tokenId: 'owner', action: 'export', ...(part !== undefined && { part }) });
  const first = await request();
  assert.equal(first.part, 1);
  assert.equal(first.totalCards, actor.system.actions.length);
  assert.equal(first.partCount, 2);
  const second = await request(2);
  assert.equal(second.part, 2);
  const complete = [first, second].flatMap(({ pack }) => service.parse(pack).cards.map(c => c.id));
  assert.deepEqual(complete, actor.system.actions.map(a => a.id));
  await assert.rejects(request(3), { code: 'mcp_invalid_params' });
  assert.equal(revision(), 0);
});

test('MCP grants exactly one highest-bonus strike for haste and rejects full attacks under slow', async () => {
  const options = id => ({ setup(hero) { hero.effects = [{ id: 'effect-test', definitionId: id, enabled: true }]; } });
  const args = { ...attackRequest, fullAttack: true };
  const { call } = attackFixture([12, 5, 12, 6, 12, 6], options('pf1e-haste'));
  const base = await call('weapon_attack', attackRequest);
  const plan = await call('weapon_attack', args);
  assert.deepEqual(base.attackBonuses, [12]);
  assert.deepEqual(plan.attackBonuses, [12, 12, 7]);
  const done = await call('weapon_attack', { ...args, action: 'resolve', previewId: plan.previewId });
  assert.deepEqual(done.checks.map(c => c.total), [24,24,19]);
  const slow = attackFixture([], options('pf1e-slow'));
  await assert.rejects(slow.call('weapon_attack', args), { code: 'limited_actions' });
  assert.deepEqual((await slow.call('weapon_attack', attackRequest)).attackBonuses, [10]);
});

test('MCP non-native rank previews bind payment and heighten flags, never spending on a stale confirmation', async () => {
  const { call, revision } = fixture(pf1eRuleset, { setup(hero) {
    hero.system.actions = [spells.items.find(s => s.id === 'pf1e-shield')];
    hero.system.spellcasting = { sources: [{ id: 'sorcerer', casterLevel: 5, knownSpellIds: ['pf1e-shield'],
      spellSlots: { 1: 0, 2: 1 } }] };
    hero.system.features = [{ id: 'chm-feat-法术升阶', name: '法术升阶', enabled: true }];
  } });
  const args = { action: 'preview', spellId: 'pf1e-shield', casterTokenId: 'owner' };
  const low = await call('cast_spell', args);
  assert.match(low.errors[0], /高环/);
  assert.equal(low.slotOptions.length, 3);
  const payment = { ...args, slotLevel: 2 };
  const high = await call('cast_spell', payment);
  assert.equal(high.dc, low.dc);
  const confirm = { ...payment, action: 'cast', heighten: true, previewId: high.previewId };
  await assert.rejects(call('cast_spell', confirm), { code: 'stale_preview' });
  assert.equal(revision(), 0);
  const raised = await call('cast_spell', { ...payment, heighten: true });
  assert.equal(raised.dc, low.dc + 1);
  const result = await call('cast_spell', { ...confirm, previewId: raised.previewId });
  assert.equal(result.effectiveLevel, 2);
  assert.equal(result.resourceConsumed.spellLevel, 2);
  assert.equal((await call('cast_spell', { ...confirm, previewId: raised.previewId })).repeated, true);
  await call('cast_spell', { action: 'undo', resolutionId: result.resolutionId });
  assert.equal((await call('cast_spell', payment)).resource.current, 1);
});

test('grants and mixed references expose the selected rule and register spells without spending a slot', async () => {
  const { call, sheet, state, revision } = fixture(pf1eRuleset, { setup(hero) {
    hero.system.spellcasting.sources[0].spellbook = [];
  } });
  const actor = () => state().preferences.worldV2.actors.find(a => a.id === 'hero');
  const payload = { tokenId: 'owner', itemId: 'chm-feat-武器专攻' };
  const found = (await call('get_compendium_item', { itemId: payload.itemId }));
  assert.equal(found.binding.choice.key, 'weaponActionId');
  const grant = await call('grant_compendium_item', { ...payload, weaponActionId: 'pf1e-longsword' });
  assert.equal(grant.ruleCards.cards[0].weaponActionId, 'pf1e-longsword');
  assert.equal((await sheet('owner')).features.find(f => f.ruleId === payload.itemId).card.weaponActionId, 'pf1e-longsword');
  const itemId = 'chm-spell-加速术';
  const slots = structuredClone(actor().system.spellcasting.sources[0].spellSlots);
  const spell = await call('grant_compendium_item', { tokenId: 'owner', itemId });
  assert.equal(spell.ruleCards.cards[0].ref, itemId);
  assert.ok(actor().system.spellcasting.sources[0].spellbook.includes(itemId));
  assert.deepEqual(actor().system.spellcasting.sources[0].spellSlots, slots);
  await assert.rejects(call('grant_compendium_item', { tokenId:'owner',itemId }), /重复/);
  assert.equal(revision(), 2);
  const args = { tokenId: 'owner', action: 'import', pack: { version: 2, ruleset: 'pf1e', cards: [
    { mode: 'passive', ref: 'chm-feat-法术专攻', choice: '变化' },
    { mode: 'passive', ref: 'chm-trait-转变者' },
  ] } };
  const preview = await call('preview_rule_card', args);
  assert.equal(preview.changed, 2);
  const done = await call('apply_rule_card', { ...args, previewId: preview.previewId });
  assert.equal(done.status, 'committed');
  assert.equal(actor().system.features.find(f => f.ruleId === 'chm-feat-法术专攻').choice, '变化');
});

test('the card catalogue pages current references and actor choices without editing any character', async t => {
  registerPf1eSpells(await compendiumStore.pf1eSpellIndex());
  t.after(() => registerPf1eSpells([]));
  const { call, revision } = fixture(pf1eRuleset);
  const base = { tokenId: 'owner', action: 'catalog' };
  const list = options => call('preview_rule_card', { ...base, ...options });
  const first = await list({ kind: 'feat', limit: 2 });
  assert.equal(first.rows.length, 2);
  assert.equal(first.nextOffset, 2);
  const next = await list({ kind: 'feat', offset: first.nextOffset, limit: 2 });
  assert.equal(next.total, first.total);
  assert.notEqual(next.rows[0].ref, first.rows[0].ref);
  const search = await list({ kind: 'feat', query: '法术专攻' });
  const row = search.rows.find(r => r.ref === 'chm-feat-法术专攻');
  assert.equal(row.card.mode, 'passive');
  const detail = await list({ ref: row.ref, query: '塑能' });
  assert.equal(detail.choice.key, 'choice');
  assert.deepEqual(detail.choice.rows, [{ value: '塑能', name: '塑能' }]);
  const weapon = await list({ ref: 'chm-feat-武器专攻', query: '长剑' });
  assert.ok(weapon.choice.rows.some(r => r.value === 'pf1e-longsword'));
  assert.equal(weapon.choice.key, 'weaponActionId');
  const haste = await list({ ref: 'chm-spell-加速术' });
  assert.equal(haste.choice.key, 'castingSourceId');
  assert.equal(haste.choice.rows[0].value, 'wizard');
  assert.equal(haste.card.type, 'spell');
  assert.equal(haste.preset, 'effect');
  const every = await list({kind:'spell'});
  let sum = 0;
  for (const preset of ['effect','helper','record']) {
    const page = await list({kind:'spell',preset});
    assert.ok(page.total > 0 && page.rows.every(r => r.preset === preset));
    sum += page.total;
  }
  assert.equal(sum,every.total);
  assert.equal((await list({kind:'spell',preset:'effect',query:'加速术'})).rows[0].ref,haste.ref);
  await assert.rejects(list({kind:'feat',preset:'effect'}),/preset/);
  const career = await list({ kind: 'classFeature', limit: 1 });
  assert.equal(career.rows[0].card, undefined);
  assert.ok(career.rows[0].via);
  await assert.rejects(list({ ref: 'invalid' }), /没有此规则卡/);
  await assert.rejects(list({ limit: 0 }), /分页/);
  await assert.rejects(call('apply_rule_card', base), /仅使用/);
  assert.equal(revision(), 0);
});

test('opportunity traits, duel and surprise require explicit matching weapon context', async () => {
  const { call } = attackFixture([], { setup(hero) {
    hero.system.features = ['击剑士','家传武器','隐刃手','单挑客','受气包'].map(name => ({
      id:'chm-trait-' + name, name, category:'trait', enabled:true, weaponActionId:'pf1e-longsword',
    }));
  } });
  const ask = opts => call('weapon_attack',{...attackRequest,...opts});
  const base = await ask({});
  assert.equal(base.check.modifier,11);
  assert.equal((await ask({opportunity:true, surprise:true})).check.modifier,12);
  assert.equal((await ask({duel:true})).damage[0].bonus,base.damage[0].bonus+1);
  await assert.rejects(ask({opportunity:true,fullAttack:true}), {code:'invalid_weapon_options'});
  await assert.rejects(ask({flurry:true,fullAttack:true}), {code:'invalid_weapon_options'});
});

test('Manyshot shares one hit roll, spends two arrows once, handles DR per arrow and undoes the full volley', async () => {
  const { call } = attackFixture([12,5,4,11,6], {setup(hero,enemy) {
    hero.system.inventory = [{id:'arrows',name:'箭',quantity:3,category:'consumable'}];
    hero.system.actions.find(a => a.id === 'pf1e-longbow').ammo = {itemId:'arrows',perShot:1};
    hero.system.features = [{id:'chm-feat-多重射击',name:'多重射击',enabled:true}];
    enemy.system.defense.dr = '2/—';
  }});
  const args = {...attackRequest,actionId:'pf1e-longbow',fullAttack:true};
  const p = await call('weapon_attack',args);
  assert.equal(p.projectiles,3);
  assert.equal(p.resource.amount,3);
  const result = await call('weapon_attack',{...args,action:'resolve',previewId:p.previewId});
  assert.equal(result.appliedDamage,9);
  assert.equal(result.checks.length,2);
  assert.equal(result.damageSegments.length,3);
  assert.equal((await call('weapon_attack',args)).resource.current,0);
  await call('weapon_attack',{action:'undo',resolutionId:result.resolutionId});
  assert.equal((await call('weapon_attack',args)).resource.current,3);
});

test('MCP imports the granting feat once and binds active numeric inputs to the confirmation', async () => {
  const { call, revision } = fixture(pf1eRuleset, { rng: lo => lo });
  const tokenId = 'owner';
  const item = await call('preview_rule_card',{ action:'catalog', tokenId, ref:'chm-feat-制造魔杖' });
  const grant = { action:'import', tokenId, pack:{ version:2, ruleset:'pf1e', cards:[item.card] } };
  const { previewId } = await call('preview_rule_card',grant);
  await call('apply_rule_card',{ ...grant, previewId });
  assert.equal((await call('preview_rule_card',grant)).changed,0);
  const args = { tokenId, action:'use', actionId:'pf1e-power-craft-wand', powerValues:{rank:2,level:3} };
  const plan = await call('preview_rule_card',args);
  assert.ok(plan.powerInputs.some(p => p.id === 'rank'));
  assert.equal(plan.calculation.price,4500);
  await assert.rejects(call('apply_rule_card',{ ...args, previewId:plan.previewId, powerValues:{rank:1,level:3} }),
    {code:'stale_preview'});
  const invalid = { ...args, powerValues:{dc:1} };
  const blocked = await call('preview_rule_card',invalid);
  assert.match(blocked.errors[0],/不适用/);
  await assert.rejects(call('apply_rule_card',{ ...invalid, previewId:blocked.previewId }), {code:'card_not_ready'});
  assert.equal(revision(),1);
});


test('MCP uses preview-bound v3 definitions, reads held card text, keeps overrides private and cannot cast a note',async () => {
  const {call,revision} = fixture(pf1eRuleset);
  const tokenId = 'owner';
  const pack = {kind:'rule-card-pack',version:3,ruleset:'pf1e',packId:'practice',revision:'1',
    cards:[{id:'swallow',templateId:'text',name:'燕子抄水',description:'公开描述'}]};
  const run = async args => {
    const input = {...args,tokenId};
    const trial = await call('preview_rule_card',input);
    return call('apply_rule_card',{...input,previewId:trial.previewId});
  };
  const preview = await call('preview_rule_card',{action:'import',pack,tokenId});
  assert.equal(preview.changed,1);
  assert.equal(revision(),0);
  await assert.rejects(call('apply_rule_card',{tokenId,action:'import',pack,previewId:preview.previewId,
    selections:[{enabled:false}]}),{code:'stale_preview'});
  await run({action:'import',pack});
  const held = await call('preview_rule_card',{tokenId,action:'held'});
  assert.equal(held.total,1);
  const {instanceId} = held.items[0];
  const inspect = ()=>call('preview_rule_card',{tokenId,action:'held',instanceId});
  assert.equal((await inspect()).detail.description,'公开描述');
  await assert.rejects(call('preview_rule_card',{action:'use',tokenId,actionId:instanceId}),{code:'card_not_ready'});
  await assert.rejects(call('apply_rule_card',{action:'held',tokenId,previewId:'x'}),{code:'mcp_invalid_params'});
  await run({action:'manage',instanceId,change:'customize',overrides:{description:'个人描述'}});
  const update = {...pack,revision:'2',cards:[{...pack.cards[0],description:'新版原文'}]};
  await run({action:'update',pack:update});
  assert.equal((await inspect()).detail.description,'个人描述');
  const exported = await call('preview_rule_card',{action:'export',tokenId});
  const parts = [exported];
  for (let part=2;part<=exported.partCount;part++) parts.push(await call('preview_rule_card',{action:'export',part,tokenId}));
  assert.equal(parts.find(r=>r.pack.version===3).pack.cards[0].description,'新版原文');
  assert.ok(!JSON.stringify(parts).includes('个人描述'));
  await run({action:'manage',instanceId,change:'remove'});
  assert.equal((await call('preview_rule_card',{tokenId,action:'held'})).total,0);
});
