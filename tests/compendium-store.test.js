import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  COMPENDIUM_SUMMARY_MAX_LENGTH,
  CompendiumStore,
  MAX_COMPENDIUM_PACK_BYTES,
  createCompendiumStore,
  resolveDefaultCompendiumsDir,
} from '../deployment/local-server/compendium-store.mjs';
import { exportCompendiumPackJson } from '../src/content/exchange-format.js';

function makeMockRes() {
  return {
    status: null,
    body: null,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
  };
}

function sendJson(res, status, body) {
  res.status = status;
  res.body = body;
}

test('resolveDefaultCompendiumsDir honors RPGMAP_COMPENDIUMS_DIR override and LOCALAPPDATA default', () => {
  const override = resolveDefaultCompendiumsDir({ RPGMAP_COMPENDIUMS_DIR: 'C:\\temp\\custom-compendiums' });
  assert.equal(override, path.resolve('C:\\temp\\custom-compendiums'));

  const localAppData = resolveDefaultCompendiumsDir({ LOCALAPPDATA: 'C:\\Users\\Demo\\AppData\\Local' });
  assert.equal(localAppData, path.join('C:\\Users\\Demo\\AppData\\Local', 'RPGmap', 'UserData', 'compendiums'));
});

test('room writes cannot change a different rule or replace a reserved manifest', async t => {
  const userDir = await mkdtemp(path.join(os.tmpdir(), 'compendium-boundary-'));
  t.after(() => rm(userDir, { recursive:true, force:true, maxRetries:5 }));
  const rule = {id:'sea'}, other = 'sky';
  const pack = exportCompendiumPackJson({rulesetId:other,category:'items',packId:'gear',
    items:[{id:'net',name:'网'}]});
  const manager = new CompendiumStore({userDir,builtinDir:null});
  await manager.importPack(pack);
  const room = createCompendiumStore({userDir,builtinDir:null,ruleset:rule,
    authenticate:()=>({role:'gm'}),readBody:async()=>Buffer.from(JSON.stringify({...pack,name:'更改'}))});
  for (const [method,route] of [['POST','import'],['POST','import?rulesetId=sky'],['DELETE','sky/gear']]) {
    const response = makeMockRes();
    await room.handle({method,url:'/api/compendiums/'+route},response,sendJson);
    assert.equal(response.body.error,'ruleset_mismatch');
  }
  assert.equal((await manager.getPack(other,'gear')).pack.name,pack.name);
  assert.ok((await manager.deletePack(other,'gear')).deleted);

  const dir = path.join(userDir,rule.id), manifest = path.join(dir,'manifest.json');
  await mkdir(dir);
  await writeFile(manifest,'{"version":1}');
  await assert.rejects(room.importPack({...pack,rulesetId:rule.id,packId:'Manifest'}),{code:'invalid_pack_id'});
  await assert.rejects(room.deletePack(rule.id,'manifest'),{code:'invalid_pack_id'});
  assert.equal(await readFile(manifest,'utf8'),'{"version":1}');
});

test('an ordinary collection rechecks GM access before sending private results or committing changes', async t => {
  const userDir = await mkdtemp(path.join(os.tmpdir(), 'compendium-permission-'));
  t.after(() => rm(userDir, { recursive:true, force:true, maxRetries:5 }));
  const pack = exportCompendiumPackJson({rulesetId:'sea',category:'items',packId:'gear',
    items:[{id:'net',name:'渔网'}]});
  const api = createCompendiumStore({userDir,builtinDir:null,ruleset:{id:'sea'},
    authenticate:req=>({role:req.role}),readBody:async req=>{
      req.role = 'player';
      return Buffer.from(JSON.stringify({...pack,name:'改写'}));
    }});
  await api.importPack(pack);
  const send = async (req,reply=sendJson) => {
    const result = makeMockRes();
    await api.handle(req,result,reply);
    assert.equal(result.status,403);
    return result.body.error;
  };
  const post = role=>({role,method:'POST',url:'/api/compendiums/import'});
  for (const role of ['gm','player']) assert.equal(await send(post(role)),'compendium_import_forbidden');
  assert.equal(await send({role:'player',method:'DELETE',url:'/api/compendiums/sea/gear'}),'compendium_delete_forbidden');
  const read = {role:'gm',method:'GET',url:'/api/compendiums?rulesetId=sea'};
  assert.equal(await send(read,async (res,status,data,guard)=>{
    if (status === 200) {
      await new Promise(resolve=>setImmediate(resolve));
      read.role = 'player';
      guard();
    }
    sendJson(res,status,data);
  }),'compendium_read_forbidden');

  const authorize = () => { throw new Error('房间已切换'); };
  await assert.rejects(api.importPack({...pack,name:'不同的包'},{authorize}),/房间已切换/);
  await assert.rejects(api.deletePack('sea','gear',{authorize}),/房间已切换/);
  assert.deepEqual(await readdir(path.join(userDir,'sea')),['gear.json']);
  assert.equal((await api.getPack('sea','gear')).pack.name,pack.name);
});

test('CompendiumStore imports valid packs, persists across instances, merges builtin baseline, and prioritizes user overrides', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-compendium-store-'));
  try {
    const store1 = new CompendiumStore({ userDir: tempDir });
    await store1.initialize();

    // Built-in baseline packs for pf1e are visible before any user import
    const baselinePacks = await store1.listPacks('pf1e');
    assert.ok(baselinePacks.some(p => p.packId === 'pf1e-starter-spells' && p.source === 'builtin'));

    const longDesc = '这是一段超过八十个字符的详细法术效果说明，用于验证合集检索摘要自动截断至八十字符以内而不会撑爆大语言模型上下文窗口，同时保留完整原文供按需详情接口精准查阅。';
    const customPack = exportCompendiumPackJson({
      rulesetId: 'pf1e',
      category: 'spells',
      packId: 'pf1e-custom-arcane',
      name: '自创奥术全环法术包',
      version: '1.2.0',
      items: [
        {
          id: 'pf1e-acid-splash', // collides with built-in item id -> user pack should override
          name: '酸液飞溅·强化版（0环）',
          description: '用户外置覆写版本：造成 1d4 强酸伤害。',
          category: 'spell',
          rangeMeters: 12,
          cost: { type: 'none', spellLevel: 0, label: '0 环戏法' },
          targeting: { mode: 'single', sizeMeters: 12 },
          check: { kind: 'attack', attackType: 'ranged_touch', defenseStat: 'touchAc' },
          effects: { damage: [{ formula: '1d4', damageType: '强酸' }] },
        },
        {
          id: 'custom-starfall',
          name: '星陨爆裂（3环）',
          description: longDesc,
          category: 'spell',
          rangeMeters: 30,
          cost: { type: 'spellSlot', spellLevel: 3, label: '3 环法术位' },
          targeting: { mode: 'circle', sizeMeters: 6 },
          check: { kind: 'save', saveAbility: 'ref', dc: 16, saveOutcome: 'half' },
          effects: { damage: [{ formula: '6d6', damageType: '火焰' }] },
        },
      ],
    });

    const imported = await store1.importPack(customPack, { expectedRulesetId: 'pf1e' });
    assert.equal(imported.ok, true);
    assert.equal(imported.packId, 'pf1e-custom-arcane');
    assert.equal(imported.count, 2);

    // Simulate a brand-new world / fresh store instance reading the same external dir
    const store2 = new CompendiumStore({ userDir: tempDir });
    const packs = await store2.listPacks('pf1e');
    assert.ok(packs.some(p => p.packId === 'pf1e-custom-arcane' && p.source === 'user' && !p.readonly));
    assert.ok(packs.some(p => p.packId === 'pf1e-starter-spells' && p.source === 'builtin' && p.readonly));

    // User override takes precedence on duplicate item.id when searching across all packs
    const acidSearch = await store2.search({ rulesetId: 'pf1e', q: '酸液飞溅' });
    const acidMatches = acidSearch.items.filter(item => item.id === 'pf1e-acid-splash');
    assert.equal(acidMatches.length, 1);
    assert.equal(acidMatches[0].packId, 'pf1e-custom-arcane');
    assert.equal(acidMatches[0].name, '酸液飞溅·强化版（0环）');

    // Spell level filter + summary truncation <= 80 chars
    const lvl3 = await store2.search({ rulesetId: 'pf1e', category: 'spells', spellLevel: 3, q: '星陨' });
    assert.equal(lvl3.total, 1);
    assert.equal(lvl3.items[0].id, 'custom-starfall');
    assert.equal(lvl3.items[0].spellLevel, 3);
    assert.ok(lvl3.items[0].summary.length <= COMPENDIUM_SUMMARY_MAX_LENGTH);

    // Full item retrieval returns untruncated description & structured fields
    const detail = await store2.getItem({ rulesetId: 'pf1e', packId: 'pf1e-custom-arcane', itemId: 'custom-starfall' });
    assert.ok(detail);
    assert.equal(detail.item.description, longDesc);
    assert.equal(detail.item.cost.spellLevel, 3);
    assert.equal(detail.item.check.dc, 16);

    // Deleting user pack removes external file and restores built-in baseline visibility
    const deleted = await store2.deletePack('pf1e', 'pf1e-custom-arcane');
    assert.equal(deleted.ok, true);
    assert.equal(deleted.deleted, true);

    const afterDelete = await store2.search({ rulesetId: 'pf1e', q: '酸液飞溅' });
    const restored = afterDelete.items.find(item => item.id === 'pf1e-acid-splash');
    assert.ok(restored);
    assert.equal(restored.packId, 'pf1e-starter-spells');

    // Attempting to delete a built-in pack fails with 404 and leaves built-in file intact
    const delBuiltin = await store2.deletePack('pf1e', 'pf1e-starter-spells');
    assert.equal(delBuiltin.ok, false);
    assert.equal(delBuiltin.status, 404);
    const builtinStillExists = await stat(path.resolve('packs/pf1e/spells.json'));
    assert.ok(builtinStillExists.isFile());
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('CompendiumStore rejects invalid packs, path traversal attempts, and packs > 8 MB', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-compendium-sec-'));
  try {
    const store = new CompendiumStore({ userDir: tempDir });
    await store.initialize();

    // Invalid schema / kind
    await assert.rejects(
      () => store.importPack({ schemaVersion: 2, kind: 'compendium-pack', rulesetId: 'pf1e', category: 'spells', packId: 'bad', items: [] }),
      err => err.code === 'unsupported_schema_version' && err.status === 400,
    );
    await assert.rejects(
      () => store.importPack({ schemaVersion: 1, kind: 'actor-card', rulesetId: 'pf1e', category: 'spells', packId: 'bad', items: [] }),
      err => err.code === 'invalid_kind' && err.status === 400,
    );

    // Path traversal in packId / rulesetId
    await assert.rejects(
      () => store.importPack({
        schemaVersion: 1, kind: 'compendium-pack', rulesetId: 'pf1e', category: 'spells',
        packId: '../escape', name: 'Escape', version: '1.0.0', items: [],
      }),
      err => err.code === 'path_traversal_blocked' && err.status === 400,
    );
    await assert.rejects(
      () => store.importPack({
        schemaVersion: 1, kind: 'compendium-pack', rulesetId: '..\\win', category: 'spells',
        packId: 'safe-id', name: 'Escape', version: '1.0.0', items: [],
      }),
      err => err.code === 'path_traversal_blocked' && err.status === 400,
    );
    await assert.rejects(
      () => store.deletePack('pf1e', '..%2fsecret'),
      err => err.code === 'path_traversal_blocked' && err.status === 400,
    );

    // Oversized > 8 MB pack rejected with 413
    const oversizedBuf = Buffer.alloc(MAX_COMPENDIUM_PACK_BYTES + 16, 0x20);
    await assert.rejects(
      () => store.importPack(oversizedBuf),
      err => err.code === 'pack_too_large' && err.status === 413,
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('createCompendiumStore HTTP handler enforces GM auth, serves search/item, and blocks traversal', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-compendium-http-'));
  try {
    const api = createCompendiumStore({
      userDir: tempDir,
      getActiveRulesetId: () => 'pf1e',
      authenticate: req => (req.headers?.['x-gm'] === '1' ? { role: 'gm' } : null),
      readBody: async req => Buffer.from(req.rawBody || '', 'utf8'),
    });

    // GET /api/compendiums
    const resList = makeMockRes();
    assert.equal(await api.handle({ method: 'GET', url: '/api/compendiums?rulesetId=pf1e' }, resList, sendJson), true);
    assert.equal(resList.status, 200);
    assert.ok(Array.isArray(resList.body.packs) && resList.body.packs.length > 0);

    // GET /api/compendiums/search
    const resSearch = makeMockRes();
    assert.equal(await api.handle({ method: 'GET', url: '/api/compendiums/search?rulesetId=pf1e&category=spells&spellLevel=0&limit=5' }, resSearch, sendJson), true);
    assert.equal(resSearch.status, 200);
    assert.ok(resSearch.body.items.length > 0);
    assert.ok(resSearch.body.items.every(item => item.spellLevel === 0));

    // GET /api/compendiums/item/:packId/:itemId
    const first = resSearch.body.items[0];
    const resItem = makeMockRes();
    assert.equal(await api.handle({ method: 'GET', url: `/api/compendiums/item/${first.packId}/${first.id}?rulesetId=pf1e` }, resItem, sendJson), true);
    assert.equal(resItem.status, 200);
    assert.equal(resItem.body.ok, true);
    assert.equal(resItem.body.item.id, first.id);

    // POST /api/compendiums/import requires GM auth
    const packPayload = JSON.stringify(exportCompendiumPackJson({
      rulesetId: 'pf1e',
      category: 'items',
      packId: 'http-imported-items',
      name: 'HTTP 导入装备包',
      items: [{ id: 'moon-blade', name: '月刃匕首', description: '轻型附魔匕首', weight: 1 }],
    }));

    const res403 = makeMockRes();
    await api.handle({ method: 'POST', url: '/api/compendiums/import', headers: {}, rawBody: packPayload }, res403, sendJson);
    assert.equal(res403.status, 403);

    const res201 = makeMockRes();
    await api.handle({ method: 'POST', url: '/api/compendiums/import', headers: { 'x-gm': '1' }, rawBody: packPayload }, res201, sendJson);
    assert.equal(res201.status, 201);
    assert.equal(res201.body.pack.packId, 'http-imported-items');

    // A package with its own layout can share the built-in ruleset id.
    // The old directory must keep user files and exclude builtins from
    // every read, including counts, wildcard lookups and full pack export.
    async function readUserOnly(route) {
      const response = makeMockRes();
      await api.handle({ method: 'GET', url: '/api/compendiums' + route +
        (route.includes('?') ? '&' : '?') + 'userOnly=1&rulesetId=pf1e' }, response, sendJson);
      return response;
    }
    assert.deepEqual((await readUserOnly('')).body.packs.map(p => p.packId), ['http-imported-items']);
    const scoped = (await readUserOnly('/search?includeIndex=1')).body;
    assert.equal(scoped.total, 1);
    assert.equal(scoped.items[0].id, 'moon-blade');
    assert.equal(scoped.categoryIndex.items.total, 1);
    assert.ok(!scoped.categoryIndex.spells);
    assert.equal((await readUserOnly('/item/http-imported-items/moon-blade')).status, 200);
    assert.equal((await readUserOnly('/pack/pf1e/http-imported-items')).status, 200);
    assert.equal((await readUserOnly(`/item/${first.packId}/${first.id}`)).status, 404);
    assert.equal((await readUserOnly(`/item/*/${first.id}?builtin=1`)).status, 404);
    assert.equal((await readUserOnly(`/pack/pf1e/${first.packId}`)).status, 404);
    const normal = makeMockRes();
    await api.handle({ method: 'GET', url: '/api/compendiums?rulesetId=pf1e' }, normal, sendJson);
    assert.ok(normal.body.packs.some(p => p.packId === first.packId && p.source === 'builtin'));

    // DELETE requires GM auth and deletes user pack
    const resDel403 = makeMockRes();
    await api.handle({ method: 'DELETE', url: '/api/compendiums/pf1e/http-imported-items', headers: {} }, resDel403, sendJson);
    assert.equal(resDel403.status, 403);

    const resDel200 = makeMockRes();
    await api.handle({ method: 'DELETE', url: '/api/compendiums/pf1e/http-imported-items', headers: { 'x-gm': '1' } }, resDel200, sendJson);
    assert.equal(resDel200.status, 200);
    assert.equal(resDel200.body.deleted, true);

    // Encoded traversal blocked with 400
    const resTrav = makeMockRes();
    await api.handle({ method: 'DELETE', url: '/api/compendiums/pf1e/..%2Fsecret', headers: { 'x-gm': '1' } }, resTrav, sendJson);
    assert.equal(resTrav.status, 400);
    assert.equal(resTrav.body.error, 'path_traversal_blocked');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
