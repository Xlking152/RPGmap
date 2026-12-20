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

    // Inspect EVERY packet received by non-GM player for both blind rolls: zero roll values/totals/evaluations
    const blindPackets = playerPackets.filter(
      p => p.operationId === 'priv-gm-blind' || p.operationId === 'priv-player-blind',
    );
    assert.ok(blindPackets.length >= 3);
    for (const pkt of blindPackets) {
      assertNoRollSecrets(pkt, `playerPacket(${pkt.type})`);
    }
  } finally {
    for (const s of sockets) s.close();
    if (child2) await stopChild(child2, exited2);
    await stopChild(child1, exited1);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
});
