// A private server and a real Stdio client. Never discover or attach to an existing GM.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));

export async function withScratch(parent, prefix, run) {
  const base = await realpath(parent);
  const dir = await mkdtemp(path.join(base, prefix));
  const owner = randomUUID();
  const marker = path.join(dir, '.mcp-test');
  await writeFile(marker, owner, { flag: 'wx' });
  try {
    return await run(dir);
  } finally {
    assert.equal(path.dirname(dir), base);
    assert.equal(path.relative(dir, await realpath(dir)), '');
    assert.equal(await readFile(marker, 'utf8'), owner);
    await rm(dir, { recursive: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function within(promise, ms, message) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

function launch(entry, env, bridge = false) {
  const child = spawn(process.execPath, [entry], {
    cwd: root, windowsHide: true, env,
    stdio: bridge ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let diagnostic = '';
  child.stderr.setEncoding('utf8').on('data', data => { diagnostic = (diagnostic + data).slice(-2000); });
  if (bridge) child.stdin.on('error', error => { diagnostic = error.message; });
  const closed = new Promise(resolve => {
    child.once('error', error => { diagnostic = error.message; });
    child.once('close', code => resolve(code));
  });
  async function stop() {
    if (child.exitCode === null && !child.signalCode) {
      if (bridge) child.stdin.end();
      else if (child.connected) child.send('rpgmap.shutdown', () => {});
    }
    let code;
    try {
      code = await within(closed, 8000, '测试进程未按时退出');
    } catch (error) {
      child.kill('SIGKILL');
      await closed;
      throw error;
    }
    for (const key of ['RPGMAP_MCP_SECRET', 'RPGMAP_GM_SECRET', 'RPGMAP_MANAGER_SECRET']) {
      if (env[key]) diagnostic = diagnostic.replaceAll(env[key], '[redacted]');
    }
    assert.equal(code, 0, path.basename(entry) + ' 退出异常 ' + code + ' ' + diagnostic);
  }
  return { child, closed, stop };
}

export function withTestWorld(resources, run) {
  return withScratch(tmpdir(), 'rpgmap-mcp-', dir => runServer(dir, resources, run));
}

async function runServer(dir, resources, run) {
  const bundled=path.join(resources||dir,'bundled-maps');
  if(!resources) {
    const {mkdir}=await import('node:fs/promises');
    const {buildMap}=await import('./map-studio/build.mjs');
    const {developmentMaps,verifyIdentity}=await import('./development-maps.mjs');
    await mkdir(bundled);
    for(const spec of developmentMaps){
      const {archive,bytes}=await buildMap(spec.id);
      verifyIdentity(spec,archive);
      await writeFile(path.join(bundled,spec.filename),bytes);
    }
  }
  const serverPath = resources ? path.join(resources, 'server/server.mjs') : path.join(root, 'deployment/local-server/server.mjs');
  const stdioPath = path.join(resources || root, 'mcp/src/stdio.mjs');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(RPGMAP_|ELECTRON_|NODE_OPTIONS$|NODE_ENV$|GH_TOKEN$|GITHUB_TOKEN$)/i.test(key)));
  const manager = randomUUID();
  const secret = randomUUID();
  const serverEnv = {
    ...env, HOST: '127.0.0.1', PORT: '0', RPGMAP_DATA_DIR: path.join(dir, 'UserData'),
    RPGMAP_DISCOVERY_DIR: path.join(dir, 'discovery'), RPGMAP_GM_SECRET: randomUUID(),
    RPGMAP_MANAGER_SECRET: manager, RPGMAP_MCP_ENABLED: '1', RPGMAP_MCP_SECRET: secret,
    RPGMAP_MCP_ALLOW_LOOPBACK: '0',
    RPGMAP_PUBLIC_DIR: resources ? path.join(resources, 'app') : path.join(dir, 'public'),
    ...(!resources && { RPGMAP_BUNDLED_COMPENDIUM_DIR: path.join(root, 'packs') }),
    RPGMAP_BUNDLED_MAPS_DIR: bundled,
  };
  let server, origin, bridge, lines, sequence = 0;
  async function stop() {
    const previous = [bridge, server].filter(Boolean);
    bridge = server = lines = origin = null;
    const results = await Promise.allSettled(previous.map(instance => instance.stop()));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
  async function start(readOnly = false) {
    await stop();
    server = launch(serverPath, { ...serverEnv, RPGMAP_MCP_READONLY: readOnly ? '1' : '0' });
    const port = await within(new Promise((resolve, reject) => {
      let buffer = '';
      // Server stdout contains secrets. Only extract the loopback port.
      server.child.stdout.setEncoding('utf8').on('data', chunk => {
        if (buffer === null) return;
        buffer = (buffer + chunk).slice(-4096);
        const match = buffer.match(/Local\s+: http:\/\/127\.0\.0\.1:(\d+)\s/);
        if (match) { resolve(Number(match[1])); buffer = null; }
      });
      server.closed.then(() => reject(new Error('隔离服务器在就绪前退出')));
    }), 45000, '启动隔离服务器超时');
    origin = 'http://127.0.0.1:' + port;
    const catalogue = await manage('catalog');
    assert.equal(catalogue.connection.dataDirectory, serverEnv.RPGMAP_DATA_DIR);
    assert.equal(catalogue.connection.mcpUrl, origin + '/mcp');
    assert.equal(catalogue.connection.mcpReadOnly, readOnly);
    return catalogue;
  }
  function request(route, headers, data) {
    assert.ok(origin, '测试服务未启动');
    return fetch(origin + route, {
      redirect: 'error', signal: AbortSignal.timeout(20000),
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': Buffer.isBuffer(data)?'application/octet-stream':'application/json', ...headers },
      body: Buffer.isBuffer(data)?data:JSON.stringify(data),
    });
  }
  async function manage(route, data) {
    const reply = await request('/api/manage/' + route, { 'X-RPGmap-Manager': manager }, data);
    const result = await reply.json();
    assert.ok(reply.ok, '管理接口 ' + route + ' ' + reply.status + ' ' + result.error);
    return result;
  }
  async function rpc(method, params = {}, transport = 'http') {
    const notification = method.startsWith('notifications/');
    const message = { jsonrpc: '2.0', ...(!notification && { id: ++sequence }), method, params };
    let reply;
    if (transport === 'stdio') {
      if (!bridge) {
        bridge = launch(stdioPath, { ...env, RPGMAP_MCP_SECRET: secret, RPGMAP_MCP_URL: origin + '/mcp' }, true);
        lines = createInterface({ input: bridge.child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
      }
      bridge.child.stdin.write(JSON.stringify(message) + '\n');
      if (notification) return;
      const line = await within(lines.next(), 20000, 'Stdio 未返回结果');
      assert.ok(!line.done, 'Stdio 提前关闭');
      reply = JSON.parse(line.value);
    } else {
      const route = transport === 'http' ? '/mcp' : '/mcp?profile=' + encodeURIComponent(transport);
      const res = await request(route, { Authorization: 'Bearer ' + secret }, message);
      if (notification) return assert.equal(res.status, 202);
      assert.equal(res.status, 200, method + ' HTTP 状态');
      reply = await res.json();
    }
    assert.equal(reply.jsonrpc, '2.0');
    assert.equal(reply.id, message.id);
    assert.ok(!reply.error, JSON.stringify(reply.error));
    return reply.result;
  }
  try {
    return await run({ start, manage, rpc, anonymous: () => request('/mcp', {}) });
  } finally {
    await stop();
  }
}
