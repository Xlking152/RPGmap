import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { TOOL_PROFILES } from '../mcp/src/tool-profiles.mjs';
import { root, withScratch, withTestWorld } from './mcp-test-runtime.mjs';
import { exerciseMaps } from './mcp-map-checks.mjs';

const args = process.argv.slice(2);
const release = args[0] === '--release';
if (release ? args.length > 2 : args.length > 1 || (args.length && !['--source', '--build', '--packaged', '--installer'].includes(args[0]))) {
  throw new Error('用法  node scripts/mcp-acceptance.mjs [--source | --build | --packaged | --installer | --release [目录或安装器]]');
}
const mode = args[0]?.slice(2) || 'source';
const output = path.join(root, 'artifact', 'mcp-acceptance');
const file = path.join(output, mode + '.json');
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const git = (...params) => execFileSync('git', params, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
const report = {
  version, mode, commit: git('rev-parse', 'HEAD'), dirty: Boolean(git('status', '--porcelain')),
  started: new Date().toISOString(), passed: false, steps: [], profiles: {}, calls: {}, refusals: {}, checks: {},
};
const readme = await readFile(path.join(root, 'mcp/README.md'), 'utf8');
const rows = [...readme.matchAll(/^\| `(\w+)` \| (是\*?|否) \|/gm)];
const expected = rows.map(r => r[1]).sort();
const readOnly = rows.filter(r => r[2] !== '否').map(r => r[1]).sort();
const writable = rows.filter(r => r[2] !== '是').map(r => r[1]).sort();
const started = performance.now();
let running = '初始化';
const cancellation = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => cancellation.abort(new Error('测试已中断')));
}

async function step(name, fn) {
  running = name;
  const begin = performance.now();
  const item = { name, passed: false };
  report.steps.push(item);
  try {
    cancellation.signal.throwIfAborted();
    await fn();
    cancellation.signal.throwIfAborted();
    item.passed = true;
    console.log('  [通过] ' + name);
  } finally {
    item.ms = Math.round(performance.now() - begin);
  }
}

async function checks({ start: launch, manage, rpc, anonymous }) {
  const stats = report.checks;
  const samples = new Map();
  const queries = new Set();
  let limited = false;
  async function start(readOnlyMode = false) {
    limited = readOnlyMode;
    return launch(readOnlyMode);
  }
  async function discover(limited) {
    const tools = limited ? readOnly : expected;
    const profiles = report.profiles[limited ? 'readOnly' : 'gm'] = {};
    assert.ok(tools.length > 0);
    assert.equal((await anonymous()).status, 403);
    let primary;
    for (const transport of ['http', 'stdio', ...Object.keys(TOOL_PROFILES)]) {
      const hello = await rpc('initialize', {
        protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'rpgmap-acceptance', version },
      }, transport);
      assert.equal(hello.serverInfo.name, 'rpgmap-mcp');
      assert.equal(hello.protocolVersion, '2025-03-26');
      if (mode !== 'source') assert.equal(hello.serverInfo.version, version);
      await rpc('notifications/initialized', {}, transport);
      const list = (await rpc('tools/list', {}, transport)).tools;
      const selection = TOOL_PROFILES[transport];
      const names = list.map(t => t.name).sort();
      assert.deepEqual(names, tools.filter(name => !selection || selection.includes(name)), transport + ' 工具清单');
      assert.ok(list.every(t => t.description && t.inputSchema?.type === 'object'), '工具缺少说明或输入结构');
      if (transport === 'http') primary = list;
      if (transport === 'stdio') assert.deepEqual(list, primary);
      profiles[transport] = list.length;
    }
  }
  async function invoke(name, args = {}, transport = 'http', expectedError) {
    cancellation.signal.throwIfAborted();
    const result = await rpc('tools/call', { name, arguments: args }, transport);
    const value = JSON.parse(result.content[0].text);
    if (expectedError) {
      assert.equal(result.isError, true, name + ' 应当拒绝 ' + expectedError);
      assert.equal(value.code, expectedError, name + ' 拒绝原因');
      report.refusals[expectedError] = (report.refusals[expectedError] || 0) + 1;
    } else {
      assert.ok(!result.isError && value.status !== 'error', name + ' ' + value.code + ' ' + value.message);
      if (limited) queries.add(name);
      else {
        if (!samples.has(name)) samples.set(name, args);
        report.calls[name] = (report.calls[name] || 0) + 1;
      }
    }
    return value;
  }
  const reject = (name, args, code, via) => invoke(name, args, via, code);
  // Replay real GM calls under read-only credentials. Mixed tools need a separate write request.
  async function checkAccess(mixedWrites) {
    assert.ok(limited);
    assert.deepEqual(Object.keys(mixedWrites).sort(), readOnly.filter(name => writable.includes(name)));
    for (const name of readOnly) {
      if (!queries.has(name)) {
        assert.ok(samples.has(name), '缺少查询样本 ' + name);
        await invoke(name, samples.get(name));
      }
    }
    stats.readOnlyQueries = [...queries].sort();
    assert.deepEqual(stats.readOnlyQueries, readOnly);
    stats.blockedWrites = [];
    for (const name of writable) {
      const args = mixedWrites[name] || samples.get(name);
      assert.ok(args, '缺少写入样本 ' + name);
      await reject(name, args, 'mcp_readonly', name === 'move_token' ? 'stdio' : 'http');
      stats.blockedWrites.push(name);
    }
  }
  await exerciseMaps({ start, manage, step, discover, call: invoke, reject, checkAccess, stats, version, packaged: mode !== 'source' });
  await step('核对登记的每个工具都有 GM 成功调用', () => {
    assert.deepEqual([...samples.keys()].sort(), expected);
  });
}

async function localInstaller(stage) {
  if (process.platform !== 'win32') throw new Error('本地安装器只支持 Windows。');
  const electron = path.join(root, 'node_modules/electron/dist');
  assert.equal((await readFile(path.join(electron, 'version'), 'utf8')).trim(), stage.version.electron);
  await access(path.join(electron, 'electron.exe'));
  // Avoid starting a large toolchain download on a new PC. Versions match the pinned electron-builder.
  const cache = process.env.ELECTRON_BUILDER_CACHE || path.join(process.env.LOCALAPPDATA, 'electron-builder/Cache');
  for (const archive of ['7zip@1.0.0/7zip-win-x64.tar.gz', 'nsis-3.0.4.1/nsis-3.0.4.1.7z',
    'nsis-resources-3.4.1/nsis-resources-3.4.1.7z']) {
    await access(path.join(cache, archive)).catch(() => {
      throw new Error('缺少打包工具 ' + archive + '，已停止打包。仍可使用一键MCP测试。');
    });
  }
  const { buildWindowsDesktop } = await import('./build-windows-desktop.mjs');
  return buildWindowsDesktop(stage);
}

async function saveInstaller(installer, work) {
  const target = path.join(output, 'RPGmapDev-Setup-' + version + '.exe');
  assert.equal(path.relative(path.join(work, 'desktop'), path.dirname(await realpath(installer))), '');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(installer)) hash.update(chunk);
  const bytes = (await stat(installer)).size;
  assert.ok(bytes > 0);
  await rename(installer, target);
  report.installer = { file: path.basename(target), bytes, sha256: hash.digest('hex') };
  console.log('本地安装器  ' + target + '\nSHA-256  ' + report.installer.sha256);
  console.log('仅安装或更新独立的 RPGmapDev。日常临时试跑请用 npm run dev:desktop。');
}

async function run() {
  if (mode === 'source') return withTestWorld(null, checks);
  const { verifyDesktopStage, verifyDesktopInstallation } = await import('./verify-desktop-package.mjs');
  if (release) {
    const { verifyReleaseFiles, extractReleaseProgram } = await import('./test-release-installer.mjs');
    return withScratch(output, 'release-', async work => {
      let program;
      await step('核验正式安装器、使用说明和 SHA-256，解包并检查程序文件', async () => {
        const delivery = await verifyReleaseFiles(version, args[1]);
        program = await extractReleaseProgram(delivery, work, version);
        report.installer = { file: delivery.name, bytes: delivery.bytes, sha256: delivery.sha256, commit: program.commit };
        assert.equal(report.dirty, false, '请先提交改动，或使用 --build 测试当前工作区。');
        assert.equal(program.commit, report.commit, '安装器与当前提交不符，同版本号的旧安装器不能用于本次验收。');
        if (process.env.GITHUB_ACTIONS === 'true') assert.equal(program.commit, process.env.GITHUB_SHA);
        console.log('安装器 SHA-256  ' + delivery.sha256 + '\n安装器源码提交  ' + program.commit);
      });
      await withTestWorld(program.resources, checks);
    });
  }
  if (mode === 'packaged') {
    const base = path.join(root, process.env.GITHUB_ACTIONS === 'true' ? 'artifact' : 'artifact/dev');
    const stage = path.join(base, 'desktop-stage');
    const install = path.join(base, 'desktop/win-unpacked');
    const resources = path.join(install, 'resources');
    await step('核对打包目录、版本与源码提交', async () => {
      assert.equal(report.dirty, false, '请先提交改动并重新打包，或使用 --build 测试工作区。');
      const manifest = JSON.parse(await readFile(path.join(resources, 'INSTALL-MANIFEST.json'), 'utf8'));
      assert.equal(manifest.version, version);
      assert.equal(manifest.source.commit, report.commit);
      assert.equal(manifest.source.sourceDirty, false);
      await verifyDesktopStage(stage);
      await verifyDesktopInstallation(install, stage);
    });
    return withTestWorld(resources, checks);
  }
  const { buildDesktopRuntime } = await import('./build-desktop-runtime.mjs');
  // Own a fresh subdirectory. Never overwrite an existing desktop stage or installer.
  return withScratch(output, 'build-', async work => {
    const stageRoot = path.join(work, 'desktop-stage');
    let built;
    await step('本地构建并核验桌面程序文件', async () => {
      built = await buildDesktopRuntime({ stageRoot, development: true, logLevel: 'error' });
      assert.equal(built.version.commit, report.commit);
      await verifyDesktopStage(stageRoot);
    });
    let installation = stageRoot, installer;
    if (mode === 'installer') {
      await step('使用本机工具生成 Windows 安装器并校验安装文件', async () => {
        ({ installation, installer } = await localInstaller(built));
      });
    }
    await withTestWorld(path.join(installation, 'resources'), checks);
    if (installer) await step('保存本地安装器和 SHA-256', () => saveInstaller(installer, work));
  });
}

await mkdir(output, { recursive: true });
assert.equal(path.relative(output, await realpath(output)), '', '报告目录不能指向外部位置');
console.log('RPGmap ' + version + ' MCP 本机验收 · ' + mode);
try {
  await run();
  report.passed = true;
} catch (error) {
  const location = error.stack?.split('\n').filter(line => /^\s+at /.test(line)).slice(0, 5);
  report.failure = { step: running, reason: error.message.slice(0, 600), location };
  console.error('  [失败] ' + running + '\n' + report.failure.reason);
  process.exitCode = 1;
} finally {
  report.elapsedMs = Math.round(performance.now() - started);
  report.missing = expected.filter(name => !report.calls[name]);
  await withScratch(output, 'report-', async dir => {
    const pending = path.join(dir, mode + '.json');
    await writeFile(pending, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    await rename(pending, file);
  });
  const { readOnlyQueries = [], blockedWrites = [] } = report.checks;
  console.log('GM 工具 ' + Object.keys(report.calls).length + '/' + expected.length +
    '，只读查询 ' + readOnlyQueries.length + '/' + readOnly.length +
    '，拦截写入 ' + blockedWrites.length + '/' + writable.length +
    '，耗时 ' + (report.elapsedMs / 1000).toFixed(1) + ' 秒\n报告  ' + file);
}
