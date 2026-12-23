import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { canControlAffiliation } from '../src/permissions/model.js';
import { resolveTokenActor } from '../src/token/actor.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { createActorFromCompendium } from '../src/entities/model.js';
import { planEncounter } from '../src/encounters/placement.js';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { createMcpRuntime } from '../mcp/src/runtime.mjs';
import pack from '../packs/pf1e/monsters-extended.json' with { type:'json' };
import starter from '../packs/pf1e/monsters.json' with { type:'json' };
import manifest from '../packs/pf1e/manifest.json' with { type:'json' };

const map = { id:'test-arena', version:'1.0.0', width:100, height:100, metersPerUnit:1, features:[] };
const users = [{ id:'alice', role:'player', ownership:{ hero:'owner' } }, { id:'bob', role:'player', ownership:{ hero:'observer' } }];
const item = pack.items.find(a => a.name === '灰熊伙伴');
const worldOf = state => state.preferences.worldV2;
const apply = (state, operations) => applyWorldOperations(state, operations, {
  mapPackage:map, ruleset, source:{ role:'gm' },
}).state;
const sceneOf = state => worldOf(state).scenes[0];
const actorOf = (state, tokenId) => resolveTokenActor(worldOf(state), tokenId, { ruleset }).actor;

function fixture() {
  const base = createInitialState(map);
  const hero = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id:'hero' });
  base.preferences.entitySystem = { schemaVersion:4, actors:[hero], statusDefinitions:[...ruleset.statuses.definitions],
    tokens:[{ id:'owner', placement:'map', x:50, y:50, actorId:'hero', actorLink:true, diameterMeters:1, effects:[] }] };
  const world = createWorldV2FromRuntimeState(base, { mapPackage:map, ruleset, worldId:'encounter' });
  const state = projectWorldV2ToRuntimeState(base, world, { mapPackage:map, ruleset });
  const options = { world:worldOf(state), ruleset, map, role:'gm', users, groups:[{ item, count:3 }],
    sceneId:world.activeSceneId, x:50, y:50 };
  return { state, options };
}

test('bestiary entries resolve to their displayed HP and AC and only scored creatures have a CR', () => {
  const all = [...starter.items, ...pack.items];
  assert.equal(new Set(all.map(item => item.name)).size, all.length);
  assert.equal(new Set(all.map(item => item.id)).size, all.length);
  assert.ok(pack.items.length >= 145);
  assert.equal(manifest.packs.find(row => row.file === 'monsters-extended.json').count, pack.items.length);
  for (const entry of pack.items) {
    assert.doesNotMatch(JSON.stringify(entry), /https?:|译者|goddessfantasy|\.chm\b|Rull|Ioun/i);
    const actor = createActorFromCompendium(entry, { ruleset });
    const derived = ruleset.actor.derive(actor);
    assert.equal(derived.health.max, entry.system.health.max, entry.name);
    assert.equal(derived.defense.ac, Number(entry.summary.match(/AC (\d+)/)[1]), entry.name);
    assert.equal(Boolean(entry.system.identity.cr), entry.bestiaryKind === 'creature');
    assert.equal(actor.type, 'monster');
    for (const action of actor.system.actions) {
      if (action.category === 'ability') {
        if (action.check.kind === 'save') {
          assert.equal(action.check.dc, 10);
          assert.equal(action.effects.damage.length, 0);
        } else assert.equal(action.effects.damage[0].formula, '3d6');
        continue;
      }
      assert.equal(action.category, 'attack');
      assert.match(action.check.bonusFormula, /^-?\d+$/);
      assert.match(action.effects.damage[0].formula, /^\d+d\d+(?:[+-]\d+)?$/);
    }
  }
  assert.equal(pack.items.find(x => x.name === '猫').system.actions.length, 2);
  assert.equal(pack.items.find(x => x.name === '蟾蜍').system.actions.length, 0);
  assert.equal(pack.items.filter(x => x.system.actions.some(a => a.check.kind === 'save')).length, 3);
  assert.equal(pack.items.find(x => x.name === '行军蚁集群').system.identity.cr, '5');
  const cat = pack.items.find(x => x.name === '猫');
  const { options } = fixture();
  assert.equal(planEncounter({ ...options, groups:[{ item:cat, count:1 }] }).tokens[0].diameterMeters, 1);
  assert.equal(cat.system.identity.size, 'tiny');
});

test('mixed placement yields detached instances, disjoint HP and no access to template-only edits', () => {
  const { state, options } = fixture();
  options.groups.push({ item:starter.items[0], count:2 });
  const { operations, tokens } = planEncounter(options);
  assert.equal(tokens.length, 5);
  assert.equal(new Set(tokens.map(t => t.actorId)).size, 2);
  assert.equal(new Set(tokens.map(t => [t.x,t.y].join(','))).size, 5);
  assert.ok(tokens.every(t => t.actorLink === false && t.visibility.mode === 'gm' && (t.x !== 50 || t.y !== 50)));
  const placed = apply(state, operations);
  assert.equal(sceneOf(placed).tokens.length, 6);
  const hp = (input, i) => ruleset.actor.derive(actorOf(input, tokens[i].id)).health.current;
  const payload = { sceneId:options.sceneId, tokenId:tokens[0].id, actorId:tokens[0].actorId, operation:{ type:'health.damage', amount:2 } };
  const damaged = apply(placed, [{ type:'actor.runtime.perform', payload }]);
  assert.equal(hp(damaged, 0), hp(placed, 0) - 2);
  assert.equal(hp(damaged, 1), hp(placed, 1));
  assert.throws(() => apply(placed, [{ type:'actor.runtime.perform', payload:{ ...payload, tokenId:null } }]), { code:'instance_target_required' });
  for (const invalid of [{ role:'player' }, { sceneId:'another' }, { x:-1 }, { floorId:'another' }, { groups:[{ item,count:17 }] }]) {
    assert.throws(() => planEncounter({ ...options, ...invalid }));
  }
});

for (const affiliationType of ['companion', 'summon']) test('ownership and dismissal of ' + affiliationType, () => {
  const { state, options } = fixture();
  Object.assign(options, { affiliationType, ownerTokenId:'owner', visibility:'public', controllerPlayerId:'alice' });
  for (const invalid of [{ controllerPlayerId:'bob' }, { ownerTokenId:'missing' }, { role:'player' }, { visibility:'gm' }]) {
    assert.throws(() => planEncounter({ ...options, ...invalid }));
  }
  const { operations, tokens } = planEncounter(options);
  const placed = apply(state, operations);
  const token = sceneOf(placed).tokens.find(t => t.id === tokens[0].id);
  assert.equal(token.actorLink, false);
  assert.equal(token.ownerActorId, 'hero');
  assert.equal(token.followOnTransition, affiliationType === 'companion');
  assert.equal(actorOf(placed, token.id).type, 'summon');
  assert.equal(canControlAffiliation(token, 'alice', 'owner'), true);
  assert.equal(canControlAffiliation(token, 'alice', 'observer'), false);
  assert.equal(canControlAffiliation(token, 'bob', 'owner'), false);
  const dismissed = apply(placed, [{ type:'token.affiliation.dismiss', payload:{ sceneId:options.sceneId, tokenId:token.id } }]);
  assert.ok(!worldOf(dismissed).actors.some(a => a.id === token.actorId));
  assert.equal(sceneOf(dismissed).tokens.length, 3);
});

test('MCP search, read-only denial, mixed batch preview and atomic commit use the same placement rules', async () => {
  let { state } = fixture();
  const store = new CompendiumStore({ userDir:'output/empty' });
  let commits = 0;
  const config = { compendiumStore:store, getRuleset:() => ruleset, getWorld:() => ({ state, revision:2 }),
    getMapForScene:() => map, getEncounterUsers:() => users,
    commitOperations:async ({ operations }) => { state = apply(state, operations); return { revision:3 + commits++ }; } };
  const runtime = createMcpRuntime(config);
  const call = async (name, args) => JSON.parse((await runtime.callTool(name, args)).content[0].text);
  const found = await call('search_compendium', { category:'monsters', cr:'1/3', creatureType:'类人生物' });
  assert.ok(found.total > 0 && found.items.every(i => i.cr === '1/3' && i.creatureType === '类人生物'));
  const pets = await call('search_compendium', { category:'monsters', cr:'unrated', bestiaryKind:'companion', query:'灰熊' });
  assert.equal(pets.items[0].id, item.id);
  const args = { x:40, y:50, encounter:[{ itemId:item.id, count:2 }, { itemId:starter.items[0].id }] };
  await assert.rejects(createMcpRuntime({ ...config, readOnly:true }).callTool('spawn_token', args), { code:'mcp_readonly' });
  await assert.rejects(call('spawn_token', { ...args, encounter:[{ itemId:'absent' }] }), { code:'monster_not_found' });
  const preview = await call('spawn_token', { ...args, preview:true });
  assert.equal(preview.placements.length, 3);
  assert.equal(commits, 0);
  const result = await call('spawn_token', args);
  assert.equal(commits, 1);
  assert.equal(result.placements.length, 3);
  assert.equal(sceneOf(state).tokens.length, 4);
});
