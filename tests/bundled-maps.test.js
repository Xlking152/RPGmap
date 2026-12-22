import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';
import { createBundledMapManager } from '../deployment/local-server/bundled-maps.mjs';

const setupSource = await readFile(new URL('../src/app/desktop-setup.js', import.meta.url), 'utf8');
const setupScript = `${setupSource.replace(/^import .*;\r?\n/gm, '').replace('export async function startDesktopSetup', 'async function startDesktopSetup')}\nmodule.exports = { startDesktopSetup };`;

function makeArchive(overrides = {}) {
  return buildMapArchive({
    data: { ...createMinimalReferencePackage(), id: 'northern-song-lanzhou-1104', name: '北宋兰州城（1104）', version: '1.1.5', ...overrides },
  });
}

test('bundled map seeds once, does not re-seed after uninstall, and restores on explicit demand', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'rpgmap-bundled-unit-'));
  try {
    const bundledDir = path.join(root, 'bundled-maps');
    const dataRoot = path.join(root, 'UserData');
    const stateFile = path.join(dataRoot, 'config', 'bundled-content.json');
    await mkdir(bundledDir, { recursive: true });
    await writeFile(path.join(bundledDir, 'Lanzhou-1.1.5.rpgmap'), makeArchive());

    const mapPackages = await new MapPackageStore({ root: path.join(dataRoot, 'packages', 'maps') }).initialize();
    const manager = createBundledMapManager({ bundledDir, stateFile, mapPackages });

    const firstSeed = await manager.seedMissing();
    assert.deepEqual(firstSeed.seeded, ['northern-song-lanzhou-1104@1.1.5']);
    assert.equal(mapPackages.list().length, 1);
    assert.equal((await manager.listStatus())[0].installed, true);
    const persisted = JSON.parse(await readFile(stateFile, 'utf8'));
    assert.equal(persisted.maps['northern-song-lanzhou-1104@1.1.5'].source, 'bundled-seed');

    await mapPackages.remove({ id: 'northern-song-lanzhou-1104', version: '1.1.5' });
    assert.equal(mapPackages.list().length, 0);
    assert.equal((await manager.listStatus())[0].installed, false);

    // 模拟重启或覆盖升级：重新实例化管理器与存储。
    const restartedStore = await new MapPackageStore({ root: path.join(dataRoot, 'packages', 'maps') }).initialize();
    const restartedManager = createBundledMapManager({ bundledDir, stateFile, mapPackages: restartedStore });
    const secondSeed = await restartedManager.seedMissing();
    assert.deepEqual(secondSeed.seeded, []);
    assert.deepEqual(secondSeed.skipped, ['northern-song-lanzhou-1104@1.1.5']);
    assert.equal(restartedStore.list().length, 0);
    assert.equal((await restartedManager.listStatus())[0].installed, false);

    const restored = await restartedManager.restore({ id: 'northern-song-lanzhou-1104', version: '1.1.5' });
    assert.equal(restored.restored.length, 1);
    assert.equal(restartedStore.list().length, 1);
    assert.equal(restored.bundledMaps[0].installed, true);
    await assert.rejects(() => restartedManager.restore({ id: 'unknown', version: '1.0.0' }), { code: 'bundled_map_not_found' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('preexisting matching map is recorded without modifying packages, and conflicts never overwrite', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'rpgmap-bundled-upgrade-'));
  try {
    const bundledDir = path.join(root, 'bundled-maps');
    const dataRoot = path.join(root, 'UserData');
    const stateFile = path.join(dataRoot, 'config', 'bundled-content.json');
    const archive = makeArchive();
    await mkdir(bundledDir, { recursive: true });
    await writeFile(path.join(bundledDir, 'Lanzhou-1.1.5.rpgmap'), archive);

    const mapPackages = await new MapPackageStore({ root: path.join(dataRoot, 'packages', 'maps') }).initialize();
    await mapPackages.install(archive);
    const archiveFile = path.join(dataRoot, 'packages', 'maps', 'northern-song-lanzhou-1104', '1.1.5', 'package.rpgmap');
    const beforeBytes = await readFile(archiveFile);
    const beforeMtime = (await stat(archiveFile)).mtimeMs;

    const manager = createBundledMapManager({ bundledDir, stateFile, mapPackages });
    const seedResult = await manager.seedMissing();
    assert.deepEqual(seedResult.seeded, []);
    assert.deepEqual(seedResult.recorded, ['northern-song-lanzhou-1104@1.1.5']);
    assert.deepEqual(await readFile(archiveFile), beforeBytes);
    assert.equal((await stat(archiveFile)).mtimeMs, beforeMtime);
    assert.equal(JSON.parse(await readFile(stateFile, 'utf8')).maps['northern-song-lanzhou-1104@1.1.5'].source, 'preexisting');

    // 卸载老版本预装地图后，重启不得强行装回。
    await mapPackages.remove({ id: 'northern-song-lanzhou-1104', version: '1.1.5' });
    const afterRemove = await manager.seedMissing();
    assert.deepEqual(afterRemove.seeded, []);
    assert.equal(mapPackages.list().length, 0);

    // 指纹冲突：不得覆盖或阻断启动，应标记 conflict。
    const conflictRoot = path.join(root, 'conflict');
    const conflictState = path.join(conflictRoot, 'config', 'bundled-content.json');
    const conflictStore = await new MapPackageStore({ root: path.join(conflictRoot, 'packages', 'maps') }).initialize();
    await conflictStore.install(makeArchive({ name: '本地自定义版' }));
    const warnings = [];
    const conflictManager = createBundledMapManager({
      bundledDir, stateFile: conflictState, mapPackages: conflictStore, logger: { warn: message => warnings.push(message) },
    });
    const conflictResult = await conflictManager.seedMissing();
    assert.equal(conflictResult.conflicts.length, 1);
    assert.equal(warnings.length, 1);
    assert.equal((await conflictManager.listStatus())[0].conflict, true);
    assert.equal((await conflictManager.listStatus())[0].installed, false);
    await assert.rejects(() => conflictManager.restore({ id: 'northern-song-lanzhou-1104', version: '1.1.5' }), { code: 'map_package_version_conflict' });

    // 未指定内置目录时零副作用。
    const emptyState = path.join(root, 'empty', 'config', 'bundled-content.json');
    const emptyManager = createBundledMapManager({ bundledDir: '', stateFile: emptyState, mapPackages: conflictStore });
    assert.deepEqual(await emptyManager.seedMissing(), { seeded: [], recorded: [], skipped: [], conflicts: [] });
    assert.deepEqual(await emptyManager.listStatus(), []);
    await assert.rejects(() => readFile(emptyState), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('server seeds bundled maps on boot, respects uninstall across restart, and restores via managed API', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'rpgmap-bundled-server-'));
  const bundledDir = path.join(root, 'bundled-maps');
  const dataRoot = path.join(root, 'UserData');
  await mkdir(bundledDir, { recursive: true });
  await writeFile(path.join(bundledDir, 'Lanzhou-1.1.5.rpgmap'), makeArchive());

  async function startServer() {
    const child = spawn(process.execPath, ['deployment/local-server/server.mjs'], {
      env: {
        ...process.env,
        RPGMAP_DATA_DIR: dataRoot,
        RPGMAP_BUNDLED_MAPS_DIR: bundledDir,
        RPGMAP_MANAGER_SECRET: 'bundled-manager',
        RPGMAP_GM_SECRET: 'bundled-gm',
        PORT: '0',
        NODE_ENV: 'test',
        RPGMAP_TEST_ALLOW_MISSING_ORIGIN: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    let output = '', stderr = '';
    child.stderr.on('data', bytes => { stderr += bytes; });
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(stderr || 'startup timeout')), 8000);
      child.stdout.on('data', bytes => {
        output += bytes;
        const found = /Local\s+: http:\/\/127\.0\.0\.1:(\d+)/.exec(output);
        if (found) { clearTimeout(timer); resolve(Number(found[1])); }
      });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`startup exited ${code}: ${stderr}`)); });
    });
    const url = `http://127.0.0.1:${port}`;
    const api = (route, { method = 'GET', body, manager = true } = {}) => fetch(`${url}${route}`, {
      method,
      headers: { Origin: url, ...(manager ? { 'x-rpgmap-manager': 'bundled-manager' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const exited = new Promise(resolve => child.once('exit', resolve));
    return {
      api,
      async stop() {
        if (child.exitCode === null && child.signalCode === null) {
          if (child.connected) child.send('rpgmap.shutdown'); else child.kill();
          await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]);
          if (child.exitCode === null) { child.kill('SIGKILL'); await exited; }
        }
      },
    };
  }

  let server;
  try {
    server = await startServer();
    let catalog = await (await server.api('/api/manage/catalog')).json();
    assert.equal(catalog.maps.length, 1);
    assert.equal(catalog.bundledMaps.length, 1);
    assert.equal(catalog.bundledMaps[0].installed, true);
    assert.equal((await server.api('/api/manage/maps/restore-bundled', { method: 'POST', manager: false })).status, 403);

    assert.equal((await server.api('/api/manage/maps?id=northern-song-lanzhou-1104&version=1.1.5', { method: 'DELETE' })).status, 200);
    catalog = await (await server.api('/api/manage/catalog')).json();
    assert.equal(catalog.maps.length, 0);
    assert.equal(catalog.bundledMaps[0].installed, false);
    await server.stop();

    server = await startServer();
    catalog = await (await server.api('/api/manage/catalog')).json();
    assert.equal(catalog.maps.length, 0);
    assert.equal(catalog.bundledMaps[0].installed, false);

    // 支持空 body 恢复全部缺失内置地图。
    const restoredResponse = await server.api('/api/manage/maps/restore-bundled', { method: 'POST' });
    assert.equal(restoredResponse.status, 200);
    const restoredBody = await restoredResponse.json();
    assert.equal(restoredBody.restored.length, 1);
    assert.equal(restoredBody.bundledMaps[0].installed, true);

    catalog = await (await server.api('/api/manage/catalog')).json();
    assert.equal(catalog.maps.length, 1);
    assert.equal(catalog.bundledMaps[0].installed, true);
  } finally {
    await server?.stop();
    await rm(root, { recursive: true, force: true });
  }
});

test('setup maps tab shows one-click restore button when bundled map is uninstalled and hides it after restore', async () => {
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.listeners = new Map(); this.hidden = false; this.disabled = false; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    append(...children) { children.forEach(node => { node.parent = this; this.children.push(node); }); }
    prepend(...children) { children.forEach(node => { node.parent = this; }); this.children.unshift(...children); }
    replaceChildren(...children) { this.children = []; this.append(...children); }
    click() { return this.disabled ? undefined : this.listeners.get('click')?.({}); }
  }
  const descendants = node => [node, ...node.children.flatMap(descendants)];
  const catalog = {
    maps: [],
    bundledMaps: [{ id: 'northern-song-lanzhou-1104', version: '1.1.5', name: '北宋兰州城（1104）', installed: false, conflict: false }],
    rulesets: [{ id: 'infinite-horror', version: '1.1.0', name: '无限规则', builtIn: true }],
    worlds: [],
  };
  const calls = [];
  const container = new Element('div');
  const context = {
    document: { createElement: tag => new Element(tag), title: '' },
    location: { origin: 'http://127.0.0.1:30000', port: '30000', assign() {} },
    URL, module: { exports: {} }, confirm: () => true, globalThis: {},
  };
  vm.runInNewContext(setupScript, context);
  await context.module.exports.startDesktopSetup({
    container,
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method, body: options.body ? JSON.parse(options.body) : undefined });
      if (url === '/api/manage/maps/restore-bundled') {
        catalog.maps = [{ id: 'northern-song-lanzhou-1104', version: '1.1.5', name: '北宋兰州城（1104）' }];
        catalog.bundledMaps[0].installed = true;
        return { ok: true, json: async () => ({ restored: catalog.maps, bundledMaps: catalog.bundledMaps }) };
      }
      return { ok: true, json: async () => structuredClone(catalog) };
    },
  });
  const mapsPanel = () => descendants(container).find(node => node.dataset.view === 'maps');
  const restoreButton = () => descendants(mapsPanel()).find(node => node.tag === 'button' && node.textContent?.includes('重装内置地图'));
  assert.equal(restoreButton()?.textContent, '重装内置地图（北宋兰州城 1.1.5）');
  await restoreButton().click();
  assert.deepEqual(calls.find(call => call.url === '/api/manage/maps/restore-bundled')?.body, {
    id: 'northern-song-lanzhou-1104', version: '1.1.5',
  });
  assert.equal(restoreButton(), undefined, '重装完成后应隐藏恢复按钮');
  assert.equal(descendants(mapsPanel()).some(node => node.textContent === '北宋兰州城（1104）'), true);

  // 指纹冲突时只提示警告，不提供会触发冲突错误的重装按钮。
  catalog.maps = [{ id: 'northern-song-lanzhou-1104', version: '1.1.5', name: '本地修改版' }];
  catalog.bundledMaps[0].installed = false;
  catalog.bundledMaps[0].conflict = true;
  const conflictContainer = new Element('div');
  await context.module.exports.startDesktopSetup({
    container: conflictContainer,
    fetchImpl: async () => ({ ok: true, json: async () => structuredClone(catalog) }),
  });
  const conflictPanel = descendants(conflictContainer).find(node => node.dataset.view === 'maps');
  assert.equal(descendants(conflictPanel).find(node => node.tag === 'button' && node.textContent?.includes('重装内置地图')), undefined);
  assert.equal(descendants(conflictPanel).some(node => String(node.textContent ?? '').includes('内容不同')), true);
});

test('region and four standalone archives seed, survive restart, uninstall and restore together', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'rpgmap-five-'));
  try {
    const { releaseMapsFor } = await import('../scripts/release-map.mjs');
    const specs = releaseMapsFor('3.8.0');
    const bundledDir = path.join(root, 'bundled');
    await mkdir(bundledDir);
    for (const spec of specs) {
      await writeFile(path.join(bundledDir, spec.filename), await readFile(path.resolve('resources/bundled-maps', spec.localized)));
    }
    const open = async () => {
      const mapPackages = await new MapPackageStore({ root: path.join(root, 'maps') }).initialize();
      return { mapPackages, manager: createBundledMapManager({ bundledDir, mapPackages, stateFile: path.join(root,'config','state.json') }) };
    };
    const first = await open();
    assert.equal((await first.manager.seedMissing()).seeded.length, 5);
    const restarted = await open();
    assert.equal(restarted.mapPackages.list().length, 5);
    for (const { id, version, fingerprint } of specs) {
      assert.equal(restarted.mapPackages.list().find(m => m.id === id).fingerprint, fingerprint);
      await restarted.mapPackages.remove({ id, version });
    }
    const fresh = await open();
    assert.equal((await fresh.manager.seedMissing()).seeded.length, 0);
    assert.equal(fresh.mapPackages.list().length, 0);
    await fresh.manager.restore();
    assert.equal((await fresh.manager.listStatus()).filter(m => m.installed).length, 5);
  } finally { await rm(root, { recursive: true, force: true }); }
});
