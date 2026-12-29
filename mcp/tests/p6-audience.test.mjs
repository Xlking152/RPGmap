import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createMcpHttpHandler } from '../index.mjs';
import { cardCharacters, withCardWorlds } from '../../tests/helpers/card-worlds.js';
import { pf1eRuleset } from '../../src/rulesets/pf1e/index.js';
import { compilePf1eSpell, registerPf1eSpells } from '../../src/rulesets/pf1e/spells.js';

const spellId = 'pf1e-spell-create-pit';
function characters(sceneId) {
  const ops = cardCharacters(sceneId);
  const hero = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'hero' });
  const card = compilePf1eSpell({ id: spellId, name: '造坑术', spellLevel: 2, spellLevels: { 法师: 2 } });
  registerPf1eSpells([card]);
  hero.system.actions.push(card);
  const caster = hero.system.spellcasting.sources[0];
  caster.spellbook.push(spellId);
  if (!caster.knownSpellIds.includes(spellId)) caster.knownSpellIds.push(spellId);
  caster.preparedSlots.find(s => s.level === 2).spellId = spellId;
  ops[0].payload.actor = hero;
  ops[3].payload.token.x = 9; // GM-only token at the center of the pit.
  return ops;
}

test('P6 MCP 指定玩家视角只看投影，造坑申请和开放破口均不暴露坑内隐藏目标', async t => {
  t.after(() => registerPf1eSpells([]));
  await withCardWorlds(async ({ a, activate, request }) => {
    const { gm } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    await gm.apply(...characters(sceneId));
    const player = await gm.invite('hero');
    await player.vision('tok-hero');
    // The fixture authenticates this HTTP request as manager. Selecting a
    // player view is a projection requested by a GM, not a player MCP login.
    const tool = async (name, args = {}) => {
      const reply = await request('/mcp', { jsonrpc:'2.0', id:1, method:'tools/call', params:{ name, arguments:args } });
      return JSON.parse(reply.result.content[0].text);
    };
    const { users } = await tool('manage_party', { action:'list' });
    const view = { view:'player', viewerUserId:users[0].id, focusTokenId:'tok-hero' };
    const inspect = args => tool('get_map_state', args);
    assert.ok((await inspect()).tokens.some(t => t.tokenId === 'tok-dummy'));
    assert.equal((await inspect({ ...view, focusTokenId:'tok-dummy' })).code, 'vision_source_forbidden');
    assert.equal((await inspect({ ...view, viewerUserId:'unknown' })).code, 'audience_unavailable');

    const aim = { sceneId, casterTokenId:'tok-hero', spellId, castingSourceId:'wizard', targetPoint:{ x:9, y:3 }, ground:{} };
    const preview = await player.submit('action.ground.preview', { payload:aim });
    assert.deepEqual(preview.errors, []);
    assert.deepEqual(preview.ground.landings, []);
    const resolutionId = randomUUID();
    await player.apply({ type:'scene.spell.cast', payload:{ ...aim, resolutionId, groundGuard:preview.ground.guard } });
    const pending = await inspect(view);
    const fake = { kind:'action-resolution', status:'pending', resolutionId, groundIntent:{ role:'gm', request:aim } };
    const authorization = [
      ['chat.append', { sceneId, text:'裁定', data:fake }, 'chat_payload_forbidden'],
      ['scene.field', { sceneId, action:'create', field:{ kind:'pit' } }, 'scene_trigger_gm_only'],
      ['actor.runtime.perform', { sceneId, tokenId:'tok-hero', operation:{ type:'scene.field' } }, 'actor_runtime_operation_forbidden'],
    ];
    for (const [type, payload, code] of authorization) {
      const reply = await player.submit('world.operation', { baseRevision:pending.revision, operations:[{ type, payload }] });
      assert.equal(reply.code, code);
    }
    assert.equal((await player.edit('dummy', [])).code, 'actor_edit_forbidden');
    assert.equal((await player.edit('hero', [{ type:'chat.append', data:fake }])).code, 'unknown_actor_operation');
    assert.equal((await gm.snapshot()).revision, pending.revision);

    const accepted = await gm.submit('action.resolve', { sceneId, resolutionId, decision:'apply' });
    assert.equal(accepted.status, 'applied', accepted.message);
    assert.deepEqual(accepted.resolution.ground.landings.map(t => t.tokenId), ['tok-dummy']);
    const live = await player.world();
    const scene = live.scenes.find(s => s.id === sceneId);
    assert.ok(scene.fields.some(field => field.kind === 'pit'));
    assert.ok(scene.sceneEvents.some(event => event.type === 'damage'));
    const applied = await inspect(view);
    for (const projection of [pending, applied]) {
      assert.deepEqual(projection.tokens.map(t => t.tokenId), ['tok-hero']);
      assert.equal(projection.visionSourceTokenId, 'tok-hero');
    }
    for (const projection of [pending, applied, await inspect({ view:'public' }), live]) {
      assert.equal(/tok-dummy|木人|groundIntent|groundAvoidIds|groundGuard|targetCount|hitCount/.test(JSON.stringify(projection)), false);
    }
  });
});

test('P6 非本机的玩家标识不授予 MCP 权限，只读 GM 可预览但不能写地图、战报或角色卡', async () => {
  const secret = randomUUID();
  let reads = 0, commits = 0;
  const handler = createMcpHttpHandler({
    readOnly:true, gmSecret:secret, getWorld:() => { reads++; }, commitOperations:() => { commits++; },
    readBody:async req => Buffer.from(JSON.stringify(req.body)),
    sendJson:(res, status, body) => Object.assign(res, { status, body }),
  });
  const call = async (credential, name, args) => {
    const res = {};
    await handler.handleRequest({
      method:'POST', socket:{ remoteAddress:'192.0.2.4' }, headers:{ authorization:'Bearer ' + credential },
      body:{ jsonrpc:'2.0', id:1, method:'tools/call', params:{ name, arguments:args } },
    }, res, new URL('http://localhost/mcp?profile=play'));
    return res;
  };
  for (const name of ['get_map_state', 'get_actor_sheet', 'cast_spell']) {
    const response = await call('player-session', name, { viewerUserId:'alice', tokenId:'tok-dummy', action:'preview' });
    assert.equal(response.status, 403);
    assert.equal(response.body.error, 'mcp_auth_required');
  }
  const cast = handler.tools.find(tool => tool.name === 'cast_spell');
  assert.deepEqual(cast.inputSchema.properties.action.enum, ['preview']);
  for (const [name, args] of [
    ['cast_spell', { action:'cast', spellId, ground:{} }],
    ['cast_spell', { action:'undo', resolutionId:'old' }],
    ['cast_area_attack', { shape:'environment', environment:{ mode:'breach' } }],
    ['post_narration', { text:'战报', data:{ kind:'action-resolution', status:'pending' } }],
    ['review_actor_edit', { action:'approve' }],
    ['execute_operations', { calls:[{ tool:'cast_spell', arguments:{ action:'cast', spellId } }] }],
  ]) {
    const response = await call(secret, name, args);
    assert.equal(response.status, 200);
    assert.equal(JSON.parse(response.body.result.content[0].text).code, 'mcp_readonly');
  }
  assert.equal(reads, 0);
  assert.equal(commits, 0);
});
