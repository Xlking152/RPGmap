import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCampaignDirectoryModel,
  normalizeDirectoryFolds,
  renderDirectoryPanelHtml,
} from '../src/ui/campaign-directory.js';
import { libraryDirectory, selectRows } from '../src/ui/compendium/directory.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { createActorFromCompendium } from '../src/entities/model.js';
import { createWorldV2FromRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { documentWritesToWorldOperations, worldOperationsToDocumentWrites } from '../src/documents/protocol.js';

function testMap() {
  return { id: 'dir-map', version: '1.0.0', title: '目录测试图', width: 40, height: 40, metersPerUnit: 1, features: [] };
}

test('compendium import preserves the actor system and creates distinct world instances', () => {
  const pack = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior');
  const first = createActorFromCompendium(pack, { ruleset: pf1eRuleset });
  const second = createActorFromCompendium(pack, { ruleset: pf1eRuleset });
  assert.notEqual(first.id, pack.id);
  assert.notEqual(first.id, second.id);
  assert.equal(first.type, 'monster');
  assert.equal(first.name, pack.name);
  assert.equal(first.system.health.max, pack.system.health.max);
  const writes = worldOperationsToDocumentWrites([{ type: 'actor.upsert', payload: { actor: first } }], { worldId: 'test', sceneId: 'start' });
  assert.equal(writes.length, 1);
});

test('campaign directory groups PC, NPC, Monster/Summon, World actions, and Markers with custom subfolders and search', () => {
  const actors = [
    { id: 'pc-1', name: '亚瑟', type: 'pc', folder: 'f-party', system: { identity: { className: '战士' } } },
    { id: 'npc-1', name: '酒馆老板', type: 'npc', folder: null, system: { identity: { subtitle: '镇民' } } },
    { id: 'mon-1', name: '地精先锋', type: 'monster', folder: 'f-cave', system: { identity: { cr: '1/3' } } },
    { id: 'sum-1', name: '火元素仆从', type: 'summon', folder: null, system: {} },
  ];
  const folders = [
    { id: 'f-party', name: '先遣小队', category: 'pc' },
    { id: 'f-cave', name: '洞穴伏击', category: 'monster' },
  ];
  const worldActions = [
    { id: 'act-1', name: '火焰风暴', category: 'spell', rangeMeters: 18, targeting: { mode: 'circle', sizeMeters: 6 }, check: { kind: 'save', saveAbility: 'ref', dc: 16, saveOutcome: 'half' }, effects: { damage: [{ formula: '5d6', damageType: '火焰' }] } },
  ];
  const markers = [
    { id: 'mk-1', name: '捕兽夹', kind: 'trap', x: 5, y: 8 },
  ];

  const model = buildCampaignDirectoryModel({
    actors,
    worldActions,
    markers,
    folders,
    tokenCounts: new Map([['pc-1', 1]]),
  });
  const byId = new Map(model.categories.map(item => [item.id, item]));
  assert.equal(byId.get('pc').totalCount, 1);
  assert.equal(byId.get('pc').subfolders[0].name, '先遣小队');
  assert.equal(byId.get('pc').subfolders[0].items[0].id, 'pc-1');
  assert.equal(byId.get('npc').totalCount, 1);
  assert.equal(byId.get('monster').totalCount, 2); // monster + summon
  assert.equal(byId.get('monster').subfolders[0].items[0].id, 'mon-1');
  assert.equal(byId.get('monster').rootItems[0].id, 'sum-1');
  assert.equal(byId.get('action').totalCount, 1);
  assert.equal(byId.get('marker').totalCount, 1);

  const filtered = buildCampaignDirectoryModel({
    actors, worldActions, markers, folders, query: '地精',
  });
  assert.equal(filtered.totalActors, 1);
  assert.equal(filtered.categories.find(item => item.id === 'monster').totalCount, 1);
  assert.equal(filtered.categories.find(item => item.id === 'pc').totalCount, 0);

  const worldHtml = renderDirectoryPanelHtml({
    canManageStructure: true,
    hasSelectedToken: true,
    worldModel: model,
    renderActorCard: actor => `<article class="entity-card" data-actor-id="${actor.id}" draggable="true"><button data-entity-action="place">放上地图</button><button data-entity-action="open">角色卡</button></article>`,
  });
  assert.match(worldHtml, /data-directory-folder="pc"/);
  assert.match(worldHtml, /data-directory-folder="npc"/);
  assert.match(worldHtml, /data-directory-folder="monster"/);
  assert.match(worldHtml, /data-directory-folder="action"/);
  assert.match(worldHtml, /data-directory-folder="marker"/);
  assert.match(worldHtml, /先遣小队/);
  assert.match(worldHtml, /洞穴伏击/);
  assert.match(worldHtml, /draggable="true"/);

  assert.doesNotMatch(worldHtml, /data-compendium-|快捷预设|通用合集/);
  assert.match(worldHtml, /data-entity-action="new"/);
  assert.match(worldHtml, /data-entity-action="import"/);
  assert.match(worldHtml, /data-dir-action-grant="act-1"/);
  assert.match(worldHtml, /data-dir-action-edit="act-1"/);
  assert.match(worldHtml, /data-dir-action-delete="act-1"/);
  const readOnly = renderDirectoryPanelHtml({ worldModel: model });
  assert.match(readOnly, /data-world-action-id="act-1"/);
  assert.doesNotMatch(readOnly, /data-dir-action-|data-entity-action="(?:new|import)"/);
});

test('old fold settings keep world categories and user subfolders without the retired preset tree', () => {
  const saved = Object.freeze(['world:pc', 'compendium:rule-actions:法术', 'subfolder:深林', 'world:pc', null]);
  const keys = normalizeDirectoryFolds(saved);
  assert.deepEqual([...keys], ['world:pc', 'subfolder:深林']);
  assert.deepEqual(normalizeDirectoryFolds(JSON.parse(JSON.stringify([...keys]))), keys);
  assert.equal(normalizeDirectoryFolds({}).size, 0);
  const worldModel = buildCampaignDirectoryModel({ folders: [{ id: '深林', name: '自建目录', category: 'monster' }] });
  const html = renderDirectoryPanelHtml({ worldModel, foldedKeys: keys });
  assert.match(html, /data-directory-folder="pc">/);
  assert.match(html, /data-directory-folder="monster" open>/);
  assert.match(html, /data-subfolder-id="深林">/);
});

test('the unified library keeps rule templates and same-ID world actions independently addressable', () => {
  const preset = pf1eRuleset.actions.presets[0];
  const custom = { ...preset, name: '战役自制动作' };
  const rows = libraryDirectory(pf1eRuleset, [], { actions: [custom] });
  const sources = rows.filter(row => row.source === 'ruleset');
  assert.equal(sources.filter(row => row.category === 'monsters').length, 8);
  assert.equal(sources.filter(row => row.category === 'actors').length, 4);
  assert.equal(sources.filter(row => ['actions', 'spells'].includes(row.category)).length, 30);
  const builtIn = sources.find(row => row.id === preset.id);
  const world = selectRows(rows, { scope: 'world', filters: {} });
  assert.equal(world.length, 1);
  assert.equal(world[0].item, custom);
  assert.notEqual(world[0].key, builtIn.key);
  assert.equal(builtIn.item, preset);
});

test('world folder operations and actor folder metadata update keep World schema 4 intact', () => {
  const mapPackage = testMap();
  const actor = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'gob-1' });
  const world = createWorldV2FromRuntimeState(
    { markers: [], attackAreas: [], sceneEvents: [], preferences: { entitySystem: { actors: [actor], tokens: [], statusDefinitions: [] } } },
    { mapPackage, ruleset: pf1eRuleset, worldId: 'dir-world', worldName: '目录世界' },
  );
  let state = { markers: [], attackAreas: [], sceneEvents: [], preferences: { worldV2: world, entitySystem: { actors: [actor], tokens: [] } } };

  // 验证 protocol 往返支持 world.folder.upsert / world.folder.remove
  const upsertOps = [{ type: 'world.folder.upsert', payload: { folder: { id: 'f-1', name: '地穴一区', category: 'monster' } } }];
  const writes = worldOperationsToDocumentWrites(upsertOps, { worldId: 'dir-world', sceneId: world.activeSceneId });
  assert.equal(writes[0].document.type, 'World');
  assert.deepEqual(documentWritesToWorldOperations(writes), upsertOps);

  state = applyWorldOperations(state, upsertOps, { ruleset: pf1eRuleset, mapPackage }).state;
  assert.equal(state.preferences.worldV2.schemaVersion, 4);
  assert.equal(state.preferences.worldV2.folders.length, 1);
  assert.equal(state.preferences.worldV2.folders[0].name, '地穴一区');

  // 移动怪物到子文件夹
  state = applyWorldOperations(state, [{
    type: 'actor.metadata.update',
    payload: { actorId: 'gob-1', changes: { folder: 'f-1' }, expected: { folder: null } },
  }], { ruleset: pf1eRuleset, mapPackage }).state;
  assert.equal(state.preferences.worldV2.actors[0].folder, 'f-1');

  // 删除子文件夹后角色自动退回根目录且不丢失
  state = applyWorldOperations(state, [{
    type: 'world.folder.remove',
    payload: { folderId: 'f-1' },
  }], { ruleset: pf1eRuleset, mapPackage }).state;
  assert.equal(state.preferences.worldV2.folders.length, 0);
  assert.equal(state.preferences.worldV2.actors.length, 1);
  assert.equal(state.preferences.worldV2.actors[0].folder, null);
});

test('directory nesting, parent path search, promotion on delete and cycle rejection', () => {
  const mapPackage = testMap();
  const ruleset = pf1eRuleset;
  const world = createWorldV2FromRuntimeState(
    { markers: [], attackAreas: [], sceneEvents: [], preferences: {} },
    { mapPackage, ruleset, worldId: 'nesting', worldName: '目录' },
  );
  let state = { preferences: { worldV2: world } };
  const commit = operation => { state = applyWorldOperations(state, [operation], { ruleset, mapPackage }).state; };
  const upsert = (id, parentId, category = 'pc') => commit({
    type: 'world.folder.upsert', payload: { folder: { id, name: id, parentId, category } },
  });
  upsert('keep', null);
  upsert('hall', 'keep');
  upsert('tower', 'hall');
  assert.throws(() => upsert('keep', 'tower'));
  assert.throws(() => upsert('ghost', 'hall', 'npc'));
  const worldModel = buildCampaignDirectoryModel({
    folders: state.preferences.worldV2.folders, actors: [{ id: 'one', type: 'pc', name: '施法者', folder: 'tower' }], query: 'keep',
  });
  assert.equal(worldModel.totalActors, 1);
  const html = renderDirectoryPanelHtml({ worldModel, canManageStructure: true });
  assert.match(html, /keep \/ hall \/ tower/);
  assert.match(html, /data-subfolder-id="tower"[\s\S]*?data-entity-action="import"/);
  commit({ type: 'world.folder.remove', payload: { folderId: 'hall' } });
  assert.equal(state.preferences.worldV2.folders.find(folder => folder.id === 'tower').parentId, 'keep');
});
