// One disposable installation, one or two independent profiles. Never run NSIS.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { root, withScratch } from './mcp-test-runtime.mjs';
import { buildDesktopRuntime } from './build-desktop-runtime.mjs';
import { verifyDesktopStage } from './verify-desktop-package.mjs';

const require = createRequire(import.meta.url);
const probe = process.argv.includes('--probe');
if (process.platform !== 'win32') throw Error('开发桌面需要 Windows。');
const parent = path.join(root, 'artifact');
await mkdir(parent, { recursive: true });
assert.equal(path.relative(parent, await realpath(parent)), '');
execFileSync(process.execPath, [require.resolve('electron/install.js')], { cwd: root, stdio: 'inherit' });
await withScratch(parent, 'dev-session-', async work => {
  const stageRoot = path.join(work, 'desktop-stage');
  await buildDesktopRuntime({ stageRoot, development: true, logLevel: 'error' });
  await verifyDesktopStage(stageRoot);
  const sessions = [];
  console.log('RPGmapDev 临时环境。退出后自动清除本次数据。');
  try {
    for (const id of probe ? ['one', 'two'] : ['interactive']) {
      const local = path.join(work, id);
      const profile = path.join(local, 'RPGmapDev');
      const config = path.join(profile, 'UserData/config');
      await mkdir(config, { recursive: true });
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        !/^(RPGMAP_|ELECTRON_|NODE_OPTIONS$|NODE_ENV$|GH_TOKEN$|GITHUB_TOKEN$|LOCALAPPDATA$|APPDATA$)/i.test(key)));
      const child = spawn(require('electron'), ['--user-data-dir=' + config, path.join(stageRoot, 'application')], {
        windowsHide: true, stdio: 'inherit', cwd: work,
        env: { ...env, LOCALAPPDATA: local, APPDATA: local, TEMP: local, TMP: local,
          ...(probe && { NODE_ENV: 'test', RPGMAP_TEST_HIDE_WINDOW: '1' }) },
      });
      const session = { config, profile };
      session.closed = new Promise(resolve => {
        child.once('error', error => { session.error = error; });
        child.once('close', code => { session.exited = true; resolve(code); });
      });
      sessions.push(session);
    }
    if (probe) {
      const endpoints = await Promise.all(sessions.map(async session => {
        const json = async file => JSON.parse(await readFile(file, 'utf8'));
        for (let i = 0; i < 600; i++) {
          if (session.exited) throw session.error || Error('开发版在就绪前退出');
          try {
            await json(path.join(session.config, 'last-successful-program.json'));
            const endpoint = await json(path.join(session.profile, 'discovery/runtime-endpoint.json'));
            const install = await json(path.join(session.profile, 'discovery/install-manifest.json'));
            assert.equal(install.userDataDir, endpoint.userDataDir);
            assert.equal(path.relative(path.join(session.profile, 'UserData'), endpoint.userDataDir), '');
            assert.match(endpoint.url, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
            assert.equal((await fetch(endpoint.url + '/setup', { signal: AbortSignal.timeout(5000) })).ok, true);
            return endpoint;
          } catch (error) { if (error.code !== 'ENOENT') throw error; }
          await delay(100);
        }
        throw Error('开发桌面启动超时');
      }));
      for (const key of ['url', 'pid', 'userDataDir']) assert.notEqual(endpoints[0][key], endpoints[1][key]);
      console.log('独立会话、回环地址、服务进程及数据目录已核对', endpoints.map(e => e.url));
    }
  } finally {
    if (probe) await Promise.all(sessions.map(s => writeFile(path.join(s.config, 'end-probe'), 'done')));
    for (const code of await Promise.all(sessions.map(s => s.closed))) assert.equal(code, 0);
  }
});
