import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import {
  DISCOVERY_SCHEMA_VERSION,
  INSTALL_MANIFEST_FILENAME,
  RUNTIME_ENDPOINT_FILENAME,
  clearRuntimeEndpoint,
  resolveDiscoveryDir,
  writeInstallManifest,
  writeRuntimeEndpoint,
} from '../deployment/local-server/runtime-discovery.mjs';

const FORBIDDEN_SECRET_KEYS = [
  'gmSecret',
  'managerSecret',
  'joinCode',
  'mcpSecret',
  'secret',
  'token',
  'password',
];

function loopbackUrl(port, suffix = '') {
  return ['http:', '', `127.0.0.1:${port}`].join('/') + suffix;
}

function assertNoSecretsInDiscovery(payload, rawText, secretValues = []) {
  for (const key of FORBIDDEN_SECRET_KEYS) {
    assert.equal(Object.prototype.hasOwnProperty.call(payload, key), false, `Discovery file must not include key: ${key}`);
  }
  for (const value of secretValues) {
    if (!value) continue;
    assert.equal(rawText.includes(value), false, `Discovery file must not leak secret value: ${value}`);
  }
}

test('writeRuntimeEndpoint and writeInstallManifest write atomically without leaking secrets', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-discovery-unit-'));
  try {
    assert.equal(resolveDiscoveryDir({ RPGMAP_DISCOVERY_DIR: tmpDir }), path.resolve(tmpDir));

    const expectedUrl = loopbackUrl(30000);
    const expectedMcp = loopbackUrl(30000, '/mcp');
    const { filePath: epPath } = await writeRuntimeEndpoint(
      {
        version: '3.5.0',
        pid: 42424,
        url: expectedUrl,
        mcpEndpoint: expectedMcp,
        userDataDir: 'C:\\Users\\demo\\AppData\\Local\\RPGmap\\UserData',
        worldId: 'world-alpha',
        startedAt: '2026-12-20T01:00:00.000Z',
        // 故意混入敏感字段，验证白名单严格过滤
        gmSecret: 'SUPER-SECRET-GM',
        managerSecret: 'SUPER-SECRET-MGR',
        joinCode: '998877',
      },
      { discoveryDir: tmpDir },
    );

    const rawEp = await readFile(epPath, 'utf8');
    const ep = JSON.parse(rawEp);
    assert.equal(ep.schemaVersion, DISCOVERY_SCHEMA_VERSION);
    assert.equal(ep.app, 'rpgmap');
    assert.equal(ep.version, '3.5.0');
    assert.equal(ep.pid, 42424);
    assert.equal(ep.url, expectedUrl);
    assert.equal(ep.mcpEndpoint, expectedMcp);
    assert.equal(ep.worldId, 'world-alpha');
    assert.equal(ep.startedAt, '2026-12-20T01:00:00.000Z');
    assertNoSecretsInDiscovery(ep, rawEp, ['SUPER-SECRET-GM', 'SUPER-SECRET-MGR', '998877']);

    const { filePath: manifestPath } = await writeInstallManifest(
      {
        version: '3.5.0',
        exePath: 'C:\\Program Files\\RPGmap\\RPGmap.exe',
        installDir: 'C:\\Program Files\\RPGmap',
        userDataDir: 'C:\\Users\\demo\\AppData\\Local\\RPGmap\\UserData',
      },
      { discoveryDir: tmpDir },
    );

    const rawManifest = await readFile(manifestPath, 'utf8');
    const manifest = JSON.parse(rawManifest);
    assert.equal(manifest.schemaVersion, DISCOVERY_SCHEMA_VERSION);
    assert.equal(manifest.app, 'rpgmap');
    assert.equal(manifest.version, '3.5.0');
    assert.equal(manifest.exePath, 'C:\\Program Files\\RPGmap\\RPGmap.exe');
    assert.equal(manifest.installDir, 'C:\\Program Files\\RPGmap');
    assert.equal(manifest.userDataDir, 'C:\\Users\\demo\\AppData\\Local\\RPGmap\\UserData');
    assertNoSecretsInDiscovery(manifest, rawManifest);

    // 确认原子 rename 后无残留 .tmp 文件
    const files = await readdir(tmpDir);
    assert.deepEqual(files.sort(), [INSTALL_MANIFEST_FILENAME, RUNTIME_ENDPOINT_FILENAME].sort());
  } finally {
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('clearRuntimeEndpoint guards against stale PID deleting a newer instance endpoint', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-discovery-pid-'));
  try {
    await writeRuntimeEndpoint(
      {
        version: '3.5.0',
        pid: 20002,
        url: loopbackUrl(30001),
        mcpEndpoint: loopbackUrl(30001, '/mcp'),
        userDataDir: tmpDir,
        worldId: 'world-new',
      },
      { discoveryDir: tmpDir },
    );

    // 旧进程 (10001) 退出时不得误删新实例 (20002) 的握手文件
    const staleResult = await clearRuntimeEndpoint({ pid: 10001, discoveryDir: tmpDir });
    assert.equal(staleResult.removed, false);
    assert.equal(staleResult.reason, 'pid_mismatch');

    const epPath = path.join(tmpDir, RUNTIME_ENDPOINT_FILENAME);
    const stillPresent = JSON.parse(await readFile(epPath, 'utf8'));
    assert.equal(stillPresent.pid, 20002);

    // 归属进程 (20002) 退出时正常删除
    const ownResult = await clearRuntimeEndpoint({ pid: 20002, discoveryDir: tmpDir });
    assert.equal(ownResult.removed, true);
    assert.equal(ownResult.reason, 'cleared');

    await assert.rejects(() => access(epPath), { code: 'ENOENT' });
  } finally {
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('server.mjs writes runtime-endpoint.json on listen (without secrets) and clears it on shutdown', async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-discovery-data-'));
  const discoveryDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-discovery-run-'));
  const gmSecret = 'DISC-TEST-GM-SECRET-999';
  const managerSecret = 'DISC-TEST-MGR-SECRET-888';
  const joinCode = '654321';

  const child = spawn(process.execPath, ['deployment/local-server/server.mjs'], {
    env: {
      ...process.env,
      RPGMAP_DATA_DIR: dataRoot,
      RPGMAP_DISCOVERY_DIR: discoveryDir,
      RPGMAP_MANAGER_SECRET: managerSecret,
      RPGMAP_GM_SECRET: gmSecret,
      RPGMAP_JOIN_CODE: joinCode,
      PORT: '0',
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const exited = new Promise(resolve => child.once('exit', resolve));

  try {
    const port = await new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => reject(new Error(stderr || 'server startup timeout')), 10000);
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.stdout.on('data', chunk => {
        stdout += chunk;
        const m = /Local\s+: http:\/\/127\.0\.0\.1:(\d+)/.exec(stdout);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      child.once('exit', code => {
        clearTimeout(timer);
        reject(new Error(`server exited early with code ${code}: ${stderr}`));
      });
    });

    const epPath = path.join(discoveryDir, RUNTIME_ENDPOINT_FILENAME);
    // 等待异步写入落盘完成
    let rawEp = null;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      try {
        rawEp = await readFile(epPath, 'utf8');
        break;
      } catch {
        await new Promise(r => setTimeout(r, 40));
      }
    }
    assert.ok(rawEp, 'runtime-endpoint.json should be created after server listens');

    const ep = JSON.parse(rawEp);
    assert.equal(ep.schemaVersion, 1);
    assert.equal(ep.app, 'rpgmap');
    assert.equal(ep.pid, child.pid);
    assert.equal(ep.url, loopbackUrl(port));
    assert.equal(ep.mcpEndpoint, loopbackUrl(port, '/mcp'));
    assert.ok(typeof ep.userDataDir === 'string' && ep.userDataDir.length > 0);
    assert.ok(typeof ep.startedAt === 'string' && !Number.isNaN(Date.parse(ep.startedAt)));
    assertNoSecretsInDiscovery(ep, rawEp, [gmSecret, managerSecret, joinCode]);

    // 正常关闭服务并验证握手文件自动清理
    if (child.connected) child.send('rpgmap.shutdown');
    else child.kill('SIGTERM');
    await Promise.race([exited, new Promise(r => setTimeout(r, 6000))]);
    assert.notEqual(child.exitCode, null, 'server should exit cleanly on shutdown');

    await assert.rejects(() => access(epPath), { code: 'ENOENT' });
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGKILL');
      await exited;
    }
    await rm(dataRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    await rm(discoveryDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
