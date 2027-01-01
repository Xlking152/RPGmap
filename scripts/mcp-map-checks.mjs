import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {root,withScratch} from './mcp-test-runtime.mjs';
import {buildRegionBundleFromDir} from './build-region-bundle.mjs';
import {LANZHOU_REGION} from './release-map.mjs';
import assert from 'node:assert/strict';
import { verifyBundledCatalogue } from './desktop-map-selection.mjs';
import { createWizard, exerciseRules } from './mcp-pf1e-checks.mjs';

const tokenId = 'mcp-mage';
const foe = 'mcp-target';
const findToken = (state, id = tokenId) => state.tokens.find(t => t.tokenId === id);
const ref = ({ id, version }) => ({ id, version });
const xy = ({ x, y }) => ({ x, y });

export async function exerciseMaps(ctx) {
  const { start, manage, step, discover, call, reject, stats, version, packaged } = ctx;
  const map = (args, via) => call('get_map_state', args, via);
  const sheet = (id = tokenId) => call('get_actor_sheet', { tokenId: id, includeSources: true });
  const position = async () => xy(findToken(await map()).position);
  const activate = async id => {
    const result = await manage('worlds/activate', { worldId: id });
    assert.equal(result.restartRequired, true);
    assert.equal((await start()).activeWorldId, id);
  };
  let tavern, capital, city, overview, actorId;
  await step('隔离创建酒馆与兰州两个 PF1e 世界', async () => {
    const c = await start();
    assert.equal(c.worlds.length, 0);
    verifyBundledCatalogue(c, version, true);
    stats.maps = c.maps.length;
    const create = id => manage('worlds', {
      name: 'MCP 验收 ' + id, ruleset: ref(c.rulesets.find(r => r.id === 'pf1e')),
      mapPackage: ref(c.maps.find(m => m.id === id)),
    });
    tavern = await create('frontier-tavern-inn');
    capital = await create('m7-layout-capital');
    assert.notEqual(tavern.id, capital.id);
    await activate(tavern.id);
  });
  await step('HTTP、Stdio 握手、工具分组与访问权限', () => discover(false));
  await step('酒馆开门、关门，跨客户端读取门状态', async () => {
    const state = await map();
    assert.equal(state.worldId, tavern.id);
    const door = state.doors.find(d => !d.open && !d.locked);
    assert.ok(door, '未找到可开关的门');
    for (const open of [true, false]) {
      await call('use_door', { featureId: door.featureId, action: open ? 'open' : 'close' }, 'stdio');
      assert.equal((await map()).doors.find(d => d.featureId === door.featureId).open, open);
    }
  });
  await step('实城原地开门进屋，保持同一场景与坐标',async()=>{
    await activate(capital.id);
    const view=await map();
    assert.equal(view.scene.mapPackage.id,'m7-layout-capital');
    assert.deepEqual([view.scene.width,view.scene.height,view.scenes.length],[6000,5000,1]);
    const actorId=await createWizard(ctx);
    await call('spawn_token',{tokenId,actorId,...xy(view.spawnPoints[0])});
    const route={tokenId,waypoints:[{x:3399.75,y:2403.75}]};
    assert.equal((await call('preview_move_path',route)).reachable,false);
    await call('use_door',{featureId:'residence-17-gate',action:'open'});
    assert.equal((await call('preview_move_path',route)).reachable,true);
    await call('move_token',route);
    assert.deepEqual(await position(),route.waypoints[0]);
    assert.equal((await map()).sceneId,view.sceneId);
  });
  await step('另导历史区域包，仅用于跨场景兼容回归',async()=>withScratch(tmpdir(),'rpgmap-region-',async outDir=>{
    const assetIndex=JSON.parse(await readFile(join(root,'素材库/资源索引.json')));
    const file=await buildRegionBundleFromDir(join(root,'maps/lanzhou-region'),{outDir,assetIndex});
    assert.equal(file.fingerprint,LANZHOU_REGION.fingerprint);
    await manage('maps',await readFile(file.archivePath));
    const c=await manage('catalog');
    const match=c.maps.find(m=>m.fingerprint===file.fingerprint);
    assert.ok(match);
    city=await manage('worlds',{name:'历史兼容',ruleset:ref(c.rulesets.find(r=>r.id==='pf1e')),mapPackage:ref(match)});
  }));
  await step('切换世界，建卡、升级、落子并验证角色绑定', async () => {
    await activate(city.id);
    overview = await map({}, 'stdio');
    assert.equal(overview.worldId, city.id);
    assert.equal(overview.revision, 0);
    assert.equal(overview.tokens.length, 0);
    actorId = await createWizard(ctx);
    await call('spawn_token', { tokenId, actorId, ...xy(overview.spawnPoints[0]) }, 'stdio');
    assert.equal(findToken(await map()).actorId, actorId);
    const hero = await sheet();
    assert.equal(hero.rulesetId, 'pf1e');
    assert.equal(hero.castingSources.find(s => s.id === 'wizard').casterLevel, 5);
    assert.equal(hero.attributes.find(a => a.id === 'int').score, 18);
  });

  const point = xy(overview.spawnPoints[0]);
  const sceneId = overview.sceneId;
  const marketId = overview.scenes.find(s => s.sceneKey === 'district-hub').id;
  await step('路线预演、越界拒绝、移动和撤销', async () => {
    const dest = { x: point.x, y: point.y - 1 };
    const route = { tokenId, waypoints: [dest] };
    const bad = { tokenId, waypoints: [{ x: -10, y: -10 }] };
    const before = await map();
    assert.equal((await call('preview_move_path', bad)).reachable, false);
    await reject('move_token', bad, 'movement_out_of_bounds');
    assert.equal((await call('preview_move_path', route)).reachable, true);
    assert.equal((await map()).revision, before.revision);
    await call('move_token', route, 'stdio');
    assert.deepEqual(await position(), dest);
    const receipt = (await map()).undoMove;
    assert.ok(receipt?.moveId);
    await call('undo_move', { tokenId, moveId: receipt.moveId });
    assert.deepEqual(await position(), point);
  });
  await step('批量操作失败回滚、成功提交与标记回读', async () => {
    const markerId = 'camp';
    const marker = { ...point, label: '营地', markerId };
    const batch = second => ({ sceneId, calls: [{ tool: 'add_marker', arguments: marker }, second] });
    const before = await map();
    await reject('execute_operations', batch({ tool: 'move_token', arguments: { tokenId: 'missing', ...point } }), 'token_not_found');
    assert.deepEqual((await map()).markers, before.markers);
    assert.equal((await map()).revision, before.revision);
    const ack = await call('execute_operations', batch({ tool: 'set_party_movement_locked', arguments: { locked: true } }));
    assert.equal(ack.steps.length, 2);
    const after = await map();
    assert.ok(ack.operationId && after.revision === ack.revision);
    assert.equal(after.partyMovementLocked, true);
    assert.ok(after.markers.some(m => m.markerId === markerId));
    await call('set_party_movement_locked', { locked: false });
    await call('remove_marker', { markerId });
    assert.deepEqual((await map()).markers, before.markers);
    await call('add_marker', marker);
    assert.equal((await map()).partyMovementLocked, false);
  });
  await step('场景切换、传送门与跨场景棋子归属', async () => {
    await call('switch_scene', { sceneId: marketId });
    assert.equal((await map()).sceneId, marketId);
    assert.equal(findToken(await map()), undefined);
    await call('switch_scene', { sceneId });
    const portals = await call('list_scene_portals');
    const entrance = portals.portals.find(p => p.targetSceneKey === 'district-hub');
    assert.ok(entrance);
    await call('use_portal', { portalId: entrance.id, tokenIds: [tokenId] });
    assert.equal((await map()).sceneId, marketId);
    assert.equal(findToken(await map()).actorId, actorId);
    assert.equal(findToken(await map({ sceneId })), undefined);
  });
  await step('城南坊市点灯、窗板阻挡与翻窗落点', async () => {
    const market = await map();
    const light = await call('manage_lights', { action: 'place', preset: 'normal', ...xy(market.spawnPoints[0]) });
    const state = async () => (await map()).lights.find(l => l.id === light.lightId)?.state;
    assert.equal(await state(), 'lit');
    const change = action => ({ action, lightId: light.lightId });
    const toggle = await call('manage_lights', change('toggle'), 'stdio');
    assert.equal(toggle.state, 'extinguished');
    assert.equal(await state(), toggle.state);
    await call('manage_lights', change('destroy'));
    await reject('manage_lights', change('toggle'), 'light_destroyed');
    assert.equal(await state(), 'destroyed');
    await call('manage_lights', change('repair'));
    assert.equal(await state(), 'lit');
    await call('manage_lights', { action: 'remove', lightId: light.lightId });
    assert.equal(await state(), undefined);
    const featureId = 'market-east-win-south';
    const window = market.windows.find(w => w.id === featureId);
    const approach = { x: 23.7, y: 15.7 };
    await call('move_token', { tokenId, ...approach });
    await call('set_window_shutter', { featureId, shuttered: true });
    await reject('traverse_window', { featureId, tokenId }, 'window_shuttered');
    assert.deepEqual(await position(), approach);
    await call('set_window_shutter', { featureId, shuttered: false });
    const crossing = await call('traverse_window', { featureId, tokenId });
    assert.equal(crossing.direction, 'enter');
    assert.deepEqual(await position(), xy(crossing.to));
    assert.ok(crossing.to.y < window.center.y);
    await call('transition_scene_tokens', {
      targetSceneId: sceneId, tokenIds: [tokenId], activateTargetScene: true, spawnPointId: overview.spawnPoints[0].id,
    });
    assert.equal((await map()).sceneId, sceneId);
    assert.deepEqual(await position(), point);
  });
  await step('查询队伍与改卡申请，布置、触发、重置和删除一次性机关', async () => {
    assert.equal((await call('manage_party', { action: 'list' })).activeSceneId, sceneId);
    assert.deepEqual((await call('review_actor_edit', { action: 'list' })).requests, []);
    const triggerId = 'entry-bell';
    const triggers = (action, extra = { triggerId }) => call('manage_trigger', { action, ...extra }, 'scene');
    const fired = async () => (await triggers('get')).trigger.fired;
    const list = async () => (await triggers('list', {})).triggers;
    const before = await list();
    const { x, y } = point;
    await triggers('upsert', { trigger: {
      id: triggerId, name: '入口钟声', mode: 'once',
      rect: { x1: x - 0.4, y1: y - 1.6, x2: x + 0.4, y2: y - 0.6 },
      effects: [{ type: 'handout', text: '已入场' }],
    } });
    assert.deepEqual(await fired(), []);
    await call('move_token', { tokenId, waypoints: [{ x, y: y - 1 }] });
    assert.deepEqual(await fired(), ['once']);
    await triggers('reset');
    assert.deepEqual(await fired(), []);
    await triggers('delete');
    assert.deepEqual(await list(), before);
    await call('move_token', { tokenId, waypoints: [point] });
    assert.deepEqual(await position(), point);
  });
  await step('旁白、地图指示、讲义与暂停音频的服务回执', async () => {
    const text = '抵达城南';
    assert.equal((await call('post_narration', { text })).text, text);
    assert.deepEqual(xy((await call('ping_map', { tokenId })).ping), point);
    const handout = await call('push_handout', { title: '告示', content: text });
    assert.equal(handout.handout.content, text);
    assert.ok((await call('list_audio_playlists')).builtinAmbience.length);
    assert.equal((await call('play_audio', { paused: true })).audio.paused, true);
  });
  const target = { x: point.x + 1.3, y: point.y };
  await step('独立 NPC、显隐、阵营、附属物绑定与解除', async () => {
    await call('spawn_token', { tokenId: foe, actorType: 'monster', actorLink: false, name: '训练对手', maxHp: 64, ...target });
    const actor = findToken(await map(), foe);
    assert.equal(actor.actorLink, false);
    await call('set_token_visibility', { tokenId: foe, visibility: 'gm' });
    assert.equal(findToken(await map(), foe).visibility, 'gm');
    assert.equal(findToken(await map({ view: 'public' }), foe), undefined);
    await call('set_token_visibility', { tokenId: foe, visibility: 'party' });
    for (const disposition of ['neutral', 'hostile']) {
      await call('set_actor_disposition', { tokenId: foe, disposition });
      assert.equal(findToken(await map(), foe).disposition, disposition);
    }
    await call('spawn_token', { actorId: actor.actorId, tokenId: 'other', actorLink: false, x: point.x - 2, y: point.y });
    await call('apply_hp_change', { tokenIds: ['other'], mode: 'damage', amount: 7 });
    assert.equal((await sheet('other')).health.current, 57);
    assert.equal((await sheet(foe)).health.current, 64);
    const list = () => call('manage_affiliation', { action: 'list', ownerTokenId: tokenId });
    const owners = await list();
    assert.ok(owners.owners.some(o => o.tokenId === tokenId));
    const bind = { action: 'bind', tokenId: 'other', ownerTokenId: tokenId, affiliationType: 'summon', expectedRevision: owners.revision };
    await call('manage_affiliation', bind);
    const bound = await list();
    assert.equal(bound.affiliations.find(a => a.tokenId === 'other').ownerActorId, actorId);
    await reject('manage_affiliation', { action: 'release', tokenId: 'other', expectedRevision: owners.revision }, 'stale_preview');
    await call('manage_affiliation', { action: 'release', tokenId: 'other', expectedRevision: bound.revision });
    assert.deepEqual((await list()).affiliations, owners.affiliations);
    await call('remove_token', { tokenId: 'other' });
    assert.equal(findToken(await map(), 'other'), undefined);
  });
  await exerciseRules({ ...ctx, tokenId, actorId, foe, target, sheet, map, position, point, cityId: city.id });
}
