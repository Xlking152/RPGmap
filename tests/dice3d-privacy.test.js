import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { buildGhostDiceHint, extractGhostDice3dQueue } from '../src/contracts/dice3d.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';

function assertNoRollSecrets(obj, pathPrefix = 'msg') {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => assertNoRollSecrets(item, `${pathPrefix}[${idx}]`));
    return;
  }
  for (const [key, value] of Object.entries(obj)) {
    assert.notEqual(key, 'roll', `Unexpected sensitive field ${pathPrefix}.roll`);
    assert.notEqual(key, 'terms', `Unexpected sensitive field ${pathPrefix}.terms`);
    assert.notEqual(key, 'total', `Unexpected sensitive field ${pathPrefix}.total`);
    assert.notEqual(key, 'evaluation', `Unexpected sensitive field ${pathPrefix}.evaluation`);
    assert.notEqual(key, 'rolls', `Unexpected sensitive field ${pathPrefix}.rolls`);
    if (key === 'value' && typeof value === 'number') {
      assert.fail(`Unexpected numeric value leak at ${pathPrefix}.value=${value}`);
    }
    assertNoRollSecrets(value, `${pathPrefix}.${key}`);
  }
}

test('buildGhostDiceHint and extractGhostDice3dQueue strip all numeric values and evaluation', () => {
  const secretRoll = {
    expression: '2d20+1d100',
    total: 88,
    evaluation: { mode: 'low-roll', outcome: 'success', successes: 1 },
    terms: [
      { kind: 'dice', sides: 20, count: 2, dice: [{ value: 19 }, { value: 4 }] },
      { kind: 'dice', sides: 100, count: 1, dice: [{ value: 65 }] },
    ],
  };

  const hint = buildGhostDiceHint(secretRoll, 'GM 暗骰');
  assert.deepEqual(hint, {
    visibility: 'gm',
    senderName: 'GM 暗骰',
    dice: [
      { sides: 20, count: 2 },
      { sides: 100, count: 1 },
    ],
  });
  assertNoRollSecrets(hint, 'ghostDiceHint');

  const queue = extractGhostDice3dQueue(hint);
  assert.equal(queue.ghost, true);
  // 2x d20 + 1x d100 (split into tens + ones) = 4 ghost dice
  assert.equal(queue.items.length, 4);
  for (const die of queue.items) {
    assert.equal(die.ghost, true);
    assert.equal(die.value, null);
    assert.equal(die.originalValue, null);
    assert.equal(die.targetLabel, '');
  }
});

test('server blind dice.roll sends only sanitized ghostDiceHint to non-GM players and full result to GM', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-dice3d-privacy-'));
  const sockets = [];
  const spawnServer = () => spawn(process.execPath, ['deployment/local-server/server.mjs'], {
    env: {
      ...process.env,
      RPGMAP_DATA_DIR: root,
      RPGMAP_MANAGER_SECRET: 'priv-mgr',
      RPGMAP_GM_SECRET: 'priv-gm',
      PORT: '0',
      NODE_ENV: 'test',
      RPGMAP_TEST_ALLOW_MISSING_ORIGIN: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });

  const receive = (ws, predicate) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('ws timeout')); }, 7000);
    const handler = event => {
      const msg = JSON.parse(String(event.data));
      if (!predicate(msg)) return;
      cleanup();
      resolve(msg);
    };
    const cleanup = () => { clearTimeout(timer); ws.removeEventListener('message', handler); };
    ws.addEventListener('message', handler);
  });

  const waitPort = child => new Promise((resolve, reject) => {
    let stdout = '', stderr = '';
    const timer = setTimeout(() => reject(new Error(stderr || 'startup timeout')), 8000);
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdout.on('data', chunk => {
      stdout += chunk;
      const m = /Local\s+: http:\/\/127\.0\.0\.1:(\d+)/.exec(stdout);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`exit ${code}: ${stderr}`)); });
  });

  const stopChild = async (child, exited) => {
    if (child.exitCode !== null) return;
    if (child.connected) child.send('rpgmap.shutdown'); else child.kill();
    await Promise.race([exited, new Promise(r => setTimeout(r, 5000))]);
    if (child.exitCode === null) child.kill('SIGKILL');
  };

  const child1 = spawnServer();
  const exited1 = new Promise(resolve => child1.once('exit', resolve));
  let child2 = null;
  let exited2 = null;

  try {
    const port1 = await waitPort(child1);
    const baseUrl = `http://127.0.0.1:${port1}`;
    const api = (route, { method = 'GET', body } = {}) => fetch(`${baseUrl}${route}`, {
      method,
      headers: { Origin: baseUrl, 'x-rpgmap-manager': 'priv-mgr' },
      ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
    });
    const health = await (await api('/api/health')).json();
    const mapBytes = buildMapArchive({ data: createMinimalReferencePackage() });
    const map = await (await api('/api/manage/maps', { method: 'POST', body: mapBytes })).json();
    const world = await (await api('/api/manage/worlds', {
      method: 'POST',
      body: {
        name: 'Privacy World',
        ruleset: { id: infiniteHorrorRuleset.id, version: infiniteHorrorRuleset.version },
        mapPackage: { id: map.id, version: map.version },
      },
    })).json();
    await api('/api/manage/worlds/activate', { method: 'POST', body: { worldId: world.id } });
    await exited1;

    child2 = spawnServer();
    exited2 = new Promise(resolve => child2.once('exit', resolve));
    const port2 = await waitPort(child2);

    const connect = async (role, extra = {}) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port2}/ws`);
      sockets.push(ws);
      await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', reject, { once: true });
      });
      const welcome = receive(ws, m => m.type === 'welcome' || m.type === 'error');
      ws.send(JSON.stringify({
        type: 'hello',
        requestedRole: role,
        name: role === 'gm' ? 'GM 主脑' : '玩家甲',
        capabilities: { occlusion: 1 },
        operationSchema: health.operationSchema,
        statusSchema: health.statusSchema,
        accessSchema: health.accessSchema,
        ...(role === 'gm' ? { gmSecret: 'priv-gm' } : {}),
        ...extra,
      }));
      const res = await welcome;
      assert.equal(res.type, 'welcome', JSON.stringify(res));
      return ws;
    };

    const gm = await connect('gm');
    const claimPromise = receive(gm, m => m.type === 'access.claim');
    gm.send(JSON.stringify({ type: 'access.user.create', name: '玩家甲' }));
    const player = await connect('player', { claimCode: (await claimPromise).claimCode });

    // Record every packet received by non-GM player during blind rolls
    const playerPackets = [];
    player.addEventListener('message', event => {
      playerPackets.push(JSON.parse(String(event.data)));
    });

    // 1. GM triggers a blind 5d10 roll
    const gmBlindAckP = receive(gm, m => m.operationId === 'priv-gm-blind' && m.type === 'dice.roll.ack');
    const playerGhost1P = receive(player, m => m.operationId === 'priv-gm-blind' && m.type === 'dice.ghost');
    gm.send(JSON.stringify({
      type: 'dice.roll',
      operationId: 'priv-gm-blind',
      expression: '5d10',
      mode: 'infinite-horror',
      label: '暗中感知',
      blind: true,
    }));

    const gmBlindAck = await gmBlindAckP;
    const playerGhost1 = await playerGhost1P;
    assert.equal(gmBlindAck.blind, true);
    assert.ok(gmBlindAck.result && Array.isArray(gmBlindAck.result.terms));
    assert.deepEqual(playerGhost1.ghostDiceHint, {
      visibility: 'gm',
      senderName: 'GM 主脑',
      dice: [{ sides: 10, count: 5 }],
    });

    // 2. Player triggers a blind 1d100 roll
    const playerBlindAckP = receive(player, m => m.operationId === 'priv-player-blind' && m.type === 'dice.roll.ack');
    const playerGhost2P = receive(player, m => m.operationId === 'priv-player-blind' && m.type === 'dice.ghost');
    player.send(JSON.stringify({
      type: 'dice.roll',
      operationId: 'priv-player-blind',
      expression: '1d100',
      mode: 'low-roll',
      target: 55,
      label: '暗中潜行',
      blind: true,
    }));

    const playerBlindAck = await playerBlindAckP;
    const playerGhost2 = await playerGhost2P;
    assert.equal(playerBlindAck.redacted, true);
    assert.equal(playerBlindAck.result, undefined);
    assert.deepEqual(playerGhost2.ghostDiceHint, {
      visibility: 'gm',
      senderName: '玩家甲',
      dice: [{ sides: 100, count: 1 }],
    });

    // 3. MCP roll_dice with blind: true also broadcasts only sanitized ghostDiceHint to non-GM player
    const mcpGhostP = receive(player, m => m.type === 'dice.ghost' && m.ghostDiceHint?.dice?.[0]?.sides === 20);
    const mcpRes = await fetch(`http://127.0.0.1:${port2}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RPGmap-GM-Secret': 'priv-gm',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'roll_dice',
          arguments: {
            expression: '1d20+3',
            mode: 'high-roll',
            label: 'MCP 暗骰检定',
            blind: true,
            postToChat: true,
          },
        },
      }),
    });
    assert.equal(mcpRes.status, 200);
    const mcpBody = await mcpRes.json();
    assert.equal(mcpBody.error, undefined);
    const mcpGhost = await mcpGhostP;
    assert.equal(mcpGhost.ghostDiceHint.visibility, 'gm');
    assert.deepEqual(mcpGhost.ghostDiceHint.dice, [{ sides: 20, count: 1 }]);
    assertNoRollSecrets(mcpGhost, 'mcpBlindGhost');

    // Inspect EVERY packet received by non-GM player for all blind rolls: zero roll values/totals/evaluations
    const blindPackets = playerPackets.filter(
      p => p.operationId === 'priv-gm-blind'
        || p.operationId === 'priv-player-blind'
        || (p.type === 'dice.ghost' && p.ghostDiceHint?.dice?.[0]?.sides === 20),
    );
    assert.ok(blindPackets.length >= 4);
    for (const pkt of blindPackets) {
      assertNoRollSecrets(pkt, `playerPacket(${pkt.type})`);
    }

    // 4. /api/dice-packs LAN static distribution: validate install, ETag/Cache-Control, traversal & >2MB rejection
    const validManifest = {
      packId: 'crystal-d20',
      name: '水晶骰子包',
      version: '1.0.0',
      presets: [{
        id: 'crystal-blue',
        name: '冰蓝水晶',
        models: {
          d20: {
            file: 'models/d20.glb',
            scale: 1,
            collider: 'convex',
            faceNormals: { '1': [0, -1, 0], '20': [0, 1, 0] },
          },
        },
        proceduralFallback: {
          id: 'crystal-fallback',
          name: '冰蓝回退',
          bodyColor: '#1d4ed8',
          numberColor: '#f8fafc',
        },
      }],
    };
    const fakeGlb = Buffer.from('glTF\x02\x00\x00\x00\x10\x00\x00\x00JSON', 'binary').toString('base64');
    const installRes = await fetch(`http://127.0.0.1:${port2}/api/dice-packs/import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: `http://127.0.0.1:${port2}`,
        'x-rpgmap-manager': 'priv-mgr',
      },
      body: JSON.stringify({
        manifest: validManifest,
        files: { 'models/d20.glb': fakeGlb },
      }),
    });
    assert.equal(installRes.status, 201);

    const listRes = await fetch(`http://127.0.0.1:${port2}/api/dice-packs`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.ok(listData.packs.some(p => p.packId === 'crystal-d20'));

    const assetRes = await fetch(`http://127.0.0.1:${port2}/api/dice-packs/crystal-d20/models/d20.glb`);
    assert.equal(assetRes.status, 200);
    assert.match(String(assetRes.headers.get('cache-control') || ''), /immutable/);
    const etag = assetRes.headers.get('etag');
    assert.ok(etag);
    const notModifiedRes = await fetch(`http://127.0.0.1:${port2}/api/dice-packs/crystal-d20/models/d20.glb`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(notModifiedRes.status, 304);

    // Path traversal attempts must be blocked (400/403)
    for (const badPath of [
      '/api/dice-packs/crystal-d20/../manifest.json',
      '/api/dice-packs/crystal-d20/%2e%2e/manifest.json',
      '/api/dice-packs/crystal-d20/models/%2e%2e%2f%2e%2e%2fserver.mjs',
      '/api/dice-packs/..%2fetc/passwd.glb',
    ]) {
      const badRes = await fetch(`http://127.0.0.1:${port2}${badPath}`);
      assert.ok(badRes.status === 400 || badRes.status === 403 || badRes.status === 404, `expected blocked status for ${badPath}, got ${badRes.status}`);
    }

    // >2MB .glb must be rejected with 413
    const oversizedGlb = Buffer.alloc(2 * 1024 * 1024 + 64, 0x41).toString('base64');
    const oversizedRes = await fetch(`http://127.0.0.1:${port2}/api/dice-packs/import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: `http://127.0.0.1:${port2}`,
        'x-rpgmap-manager': 'priv-mgr',
      },
      body: JSON.stringify({
        manifest: { ...validManifest, packId: 'too-big-pack' },
        files: { 'models/d20.glb': oversizedGlb },
      }),
    });
    assert.equal(oversizedRes.status, 413);
  } finally {
    for (const s of sockets) s.close();
    if (child2) await stopChild(child2, exited2);
    await stopChild(child1, exited1);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
});
