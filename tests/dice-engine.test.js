import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  parseDiceExpression,
  rollDice,
  evaluateDiceCheck,
  rollWithRules,
  formatRollSummary,
} from '../src/dice/index.js';
import { prepareRuleset, RULESET_API_VERSION } from '../src/ruleset/contract.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';
import { projectStateForAudience } from '../src/vision/audience.js';
import {
  mutateDiceFormula,
  countSimpleDiceInFormula,
  combineFormulaWithModifier,
} from '../src/ui/dice-tray.js';
import { rollCardsHtml } from '../src/chat/controller.js';
import { createMcpRuntime } from '../mcp/src/runtime.mjs';
import { createInitialState } from '../src/engine/state.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';

function sequenceRng(values) {
  let index = 0;
  return (min, maxExclusive) => {
    const val = values[index % values.length];
    index += 1;
    assert.ok(val >= min && val < maxExclusive, `RNG mock value ${val} out of [${min}, ${maxExclusive})`);
    return val;
  };
}

test('dice parser and evaluator handle standard dice, custom 5d5, combinations, parentheses and arithmetic', () => {
  for (const sides of [2, 4, 6, 8, 10, 12, 20, 100]) {
    const res = rollDice(`d${sides}`, { rng: () => Math.min(sides, 2) });
    assert.equal(res.normalized, `1d${sides}`);
    assert.equal(res.rolls.length, 1);
  }
  const fiveDFive = rollDice('5d5', { rng: sequenceRng([1, 2, 3, 4, 5]) });
  assert.equal(fiveDFive.normalized, '5d5');
  assert.deepEqual(fiveDFive.rolls, [1, 2, 3, 4, 5]);
  assert.equal(fiveDFive.total, 15);
  assert.equal(fiveDFive.terms[0].dice[0].critFail, true);
  assert.equal(fiveDFive.terms[0].dice[4].critSuccess, true);

  const combo = rollDice('2d10 + 1d6 + 3', { rng: sequenceRng([7, 9, 4]) });
  assert.equal(combo.normalized, '2d10+1d6+3');
  assert.deepEqual(combo.rolls, [7, 9, 4]);
  assert.equal(combo.total, 23);
  assert.equal(combo.terms.length, 3);

  const arithmetic = rollDice('(1d6 + 2) * 2 - 1d4 / 2', { rng: sequenceRng([4, 3]) });
  assert.equal(arithmetic.total, 10.5);
  assert.deepEqual(arithmetic.rolls, [4, 3]);
  assert.equal(arithmetic.terms.filter(term => term.kind === 'dice').length, 2);

  const negated = rollDice('10 - 1d6', { rng: () => 4 });
  assert.equal(negated.total, 6);
});

test('FVTT modifiers support kh, kl, dh, dl, cs and exploding dice with safety cap', () => {
  const adv = rollDice('2d20kh1+5', { rng: sequenceRng([4, 18]) });
  assert.equal(adv.total, 23);
  assert.deepEqual(adv.keptRolls, [18]);
  assert.equal(adv.terms[0].dice[0].dropped, true);
  assert.equal(adv.terms[0].dice[1].kept, true);

  const dis = rollDice('2d20kl1', { rng: sequenceRng([19, 3]) });
  assert.equal(dis.total, 3);
  assert.deepEqual(dis.keptRolls, [3]);

  const dropLow = rollDice('4d6dl1', { rng: sequenceRng([2, 5, 6, 4]) });
  assert.equal(dropLow.total, 15);
  assert.equal(dropLow.terms[0].dice[0].dropped, true);

  const dropHigh = rollDice('3d6dh1', { rng: sequenceRng([6, 2, 4]) });
  assert.equal(dropHigh.total, 6);
  assert.equal(dropHigh.terms[0].dice[0].dropped, true);

  const successes = rollDice('10d10cs>=7', { rng: sequenceRng([1, 4, 6, 7, 8, 9, 10, 2, 7, 5]) });
  assert.equal(successes.isSuccessCount, true);
  assert.equal(successes.total, 5);
  assert.equal(successes.terms[0].dice.filter(die => die.success).length, 5);

  const exploding = rollDice('3d10x=10', { rng: sequenceRng([10, 6, 4, 10, 10, 3]) });
  assert.deepEqual(exploding.rolls, [10, 6, 4, 10, 10, 3]);
  assert.equal(exploding.total, 43);
  assert.equal(exploding.terms[0].explodedCount, 3);
  assert.equal(exploding.terms[0].dice[0].exploded, true);
  assert.equal(exploding.terms[0].dice[1].isExplodedRoll, true);

  // 死循环防护：1d2x>=1 必须在上限处安全截断
  const capped = rollDice('1d2x>=1', { rng: () => 2 });
  assert.equal(capped.terms[0].capped, true);
  assert.equal(capped.terms[0].explodedCount, 50);
});

test('dice parser strictly rejects malformed, unsafe and out-of-range expressions', () => {
  for (const invalid of [
    '',
    '   ',
    'abc',
    '1d20 + alert(1)',
    '2d6 3d6',
    '()',
    '(1d6',
    '1d6)',
    '1d6/0',
    '101d6',
    '1d1',
    '1d1001',
    '0d6',
    '1d6kh0',
    '1d6kh1kl1',
    '5d10cs',
    '5d10x=',
    '5d10x=11',
    '1d6'.repeat(80),
  ]) {
    assert.throws(() => parseDiceExpression(invalid), `Expected invalid formula to throw: ${invalid}`);
  }
});

test('rule-aware evaluators cover raw, infinite-horror, high-roll (D&D/PF) and low-roll (CoC)', () => {
  // raw
  const raw = rollWithRules('2d6+3', { mode: 'raw', rng: sequenceRng([3, 4]) });
  assert.equal(raw.evaluation.mode, 'raw');
  assert.equal(raw.evaluation.outcome, null);
  assert.equal(raw.total, 10);

  // infinite-horror default ruleset contract
  assert.equal(RULESET_API_VERSION, 1);
  assert.equal(infiniteHorrorRuleset.dice.defaultMode, 'infinite-horror');
  assert.equal(infiniteHorrorRuleset.dice.defaultThreshold, 7);
  const minimalPrepared = prepareRuleset(minimalRuleset);
  assert.equal(minimalPrepared.dice.defaultMode, 'raw');
  assert.equal(minimalPrepared.dice.evaluateCheck, null);

  const ihPool = rollWithRules('5d10', {
    ruleset: infiniteHorrorRuleset,
    target: 3,
    rng: sequenceRng([2, 7, 10, 6, 9]),
  });
  assert.equal(ihPool.evaluation.successCount, 3);
  assert.equal(ihPool.evaluation.outcome, 'success');

  const ihExplodeExtra = rollWithRules('2d10', {
    ruleset: infiniteHorrorRuleset,
    explodeOnTen: true,
    extraSuccessOnTen: true,
    target: 4,
    rng: sequenceRng([10, 8, 5]), // 第一颗 10 爆出 8，第二颗 5；10 双成功计 2 + 8 计 1 = 3 成功
  });
  assert.deepEqual(ihExplodeExtra.rolls, [10, 8, 5]);
  assert.equal(ihExplodeExtra.evaluation.successCount, 3);
  assert.equal(ihExplodeExtra.evaluation.outcome, 'failure');

  const ihBotch = rollWithRules('3d10', {
    ruleset: infiniteHorrorRuleset,
    rng: sequenceRng([1, 1, 1]),
  });
  assert.equal(ihBotch.evaluation.outcome, 'critical_failure');
  assert.equal(ihBotch.evaluation.critFail, true);

  // 非 d10 池在无限模式下优雅退回总值
  const ihNonD10 = rollWithRules('5d5', {
    ruleset: infiniteHorrorRuleset,
    rng: sequenceRng([2, 3, 4, 5, 1]),
  });
  assert.equal(ihNonD10.evaluation.successCount, null);
  assert.equal(ihNonD10.evaluation.displayValue, 15);

  // high-roll (D&D / PF)
  const nat20 = rollWithRules('2d20kh1+5', { mode: 'high-roll', target: 30, rng: sequenceRng([3, 20]) });
  assert.equal(nat20.evaluation.natural, 20);
  assert.equal(nat20.evaluation.outcome, 'critical_success');
  assert.equal(nat20.evaluation.critSuccess, true);

  const nat1 = rollWithRules('1d20+10', { mode: 'high-roll', target: 5, rng: () => 1 });
  assert.equal(nat1.evaluation.natural, 1);
  assert.equal(nat1.evaluation.outcome, 'critical_failure');
  assert.equal(nat1.evaluation.critFail, true);

  const highHit = rollWithRules('1d20+5', { mode: 'high-roll', target: 15, rng: () => 10 });
  assert.equal(highHit.evaluation.outcome, 'success');

  // low-roll (CoC)
  const cocCrit = rollWithRules('d100', { mode: 'low-roll', target: 60, rng: () => 1 });
  assert.equal(cocCrit.evaluation.outcome, 'critical_success');
  const cocExtreme = rollWithRules('d100', { mode: 'low-roll', target: 60, rng: () => 12 });
  assert.equal(cocExtreme.evaluation.outcome, 'extreme_success');
  const cocHard = rollWithRules('d100', { mode: 'low-roll', target: 60, rng: () => 30 });
  assert.equal(cocHard.evaluation.outcome, 'hard_success');
  const cocRegular = rollWithRules('d100', { mode: 'low-roll', target: 60, rng: () => 55 });
  assert.equal(cocRegular.evaluation.outcome, 'regular_success');
  const cocFail = rollWithRules('d100', { mode: 'low-roll', target: 60, rng: () => 70 });
  assert.equal(cocFail.evaluation.outcome, 'failure');
  const cocFumble = rollWithRules('d100', { mode: 'low-roll', target: 40, rng: () => 96 });
  assert.equal(cocFumble.evaluation.outcome, 'critical_failure');

  const pureEval = evaluateDiceCheck(raw, { mode: 'high-roll', target: 10 });
  assert.equal(pureEval.outcome, 'success');
  assert.match(formatRollSummary(nat20, { label: '攻击', blind: true }), /\[暗骰\] 攻击/);
});

test('dice tray helpers accumulate, decrement, count and attach modifiers cleanly', () => {
  let formula = '';
  formula = mutateDiceFormula(formula, 10, 1);
  assert.equal(formula, '1d10');
  formula = mutateDiceFormula(formula, 10, 1);
  assert.equal(formula, '2d10');
  formula = mutateDiceFormula(formula, 6, 1);
  assert.equal(formula, '2d10+1d6');
  formula = mutateDiceFormula(formula, 10, -1);
  assert.equal(formula, '1d10+1d6');
  formula = mutateDiceFormula(formula, 10, -1);
  assert.equal(formula, '1d6');
  formula = mutateDiceFormula(formula, 6, -1);
  assert.equal(formula, '');

  assert.equal(mutateDiceFormula('2d20kh1+7', 6, 1), '2d20kh1+7+1d6');
  const counts = countSimpleDiceInFormula('2d10+1d6+1d10');
  assert.equal(counts.get(10), 3);
  assert.equal(counts.get(6), 1);

  assert.equal(combineFormulaWithModifier('2d10', 3), '2d10+3');
  assert.equal(combineFormulaWithModifier('2d10', -2), '2d10-2');
  assert.equal(combineFormulaWithModifier('2d10', 0), '2d10');
  assert.equal(combineFormulaWithModifier('1d6*2', 3), '(1d6*2)+3');
});

test('roll chat card renders expandable dice details, badges and escapes untrusted text', () => {
  const rolled = rollWithRules('2d20kh1+5', { mode: 'high-roll', target: 15, rng: sequenceRng([4, 20]) });
  const html = rollCardsHtml({
    kind: 'dice-roll',
    visibility: 'gm',
    label: '<img src=x onerror=alert(1)>',
    roll: rolled,
    evaluation: rolled.evaluation,
  });
  assert.match(html, /<details class="chat-roll-card">/);
  assert.match(html, /is-blind/);
  assert.match(html, /is-critical_success/);
  assert.match(html, /is-dropped/);
  assert.match(html, /is-crit-success/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('audience projection hides blind GM roll messages from players', () => {
  const state = createInitialState(createMinimalReferencePackage());
  state.preferences.chatSystem = {
    schemaVersion: 1,
    messages: [
      { id: 'pub-1', type: 'roll', text: 'public roll', createdAt: new Date().toISOString(), sender: { id: 'gm', name: 'GM', role: 'gm' }, data: { kind: 'dice-roll', visibility: 'public' } },
      { id: 'blind-1', type: 'roll', text: 'blind roll', createdAt: new Date().toISOString(), sender: { id: 'gm', name: 'GM', role: 'gm' }, data: { kind: 'dice-roll', visibility: 'gm' } },
    ],
  };
  const world = createWorldV2FromRuntimeState(state, { mapPackage: createMinimalReferencePackage(), ruleset: infiniteHorrorRuleset, worldId: 'w-dice', worldName: 'Dice' });
  const canonical = projectWorldV2ToRuntimeState(state, world, { mapPackage: createMinimalReferencePackage(), ruleset: infiniteHorrorRuleset });

  const playerView = projectStateForAudience(canonical, { role: 'player', userId: 'player-1' });
  assert.deepEqual(playerView.preferences.chatSystem.messages.map(m => m.id), ['pub-1']);
  const gmView = projectStateForAudience(canonical, { role: 'gm', userId: 'gm' });
  assert.deepEqual(gmView.preferences.chatSystem.messages.map(m => m.id), ['pub-1', 'blind-1']);
});

test('MCP roll_dice reuses src/dice engine and rule evaluator while staying backward compatible', async () => {
  const commits = [];
  const runtime = createMcpRuntime({
    getWorld: () => ({ revision: 1, state: null }),
    getMapForScene: () => ({ width: 500, height: 500, metersPerUnit: 1, features: [] }),
    getRuleset: () => infiniteHorrorRuleset,
    commitOperations: async ({ operations }) => { commits.push(operations); return { revision: 2 }; },
  });
  const reply = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: {
      name: 'roll_dice',
      arguments: { expression: '6d10', mode: 'auto', target: 2, label: '力量检定', postToChat: true },
    },
  })).result.content[0].text);
  assert.equal(reply.status, 'committed');
  assert.equal(reply.result.evaluation.mode, 'infinite-horror');
  assert.equal(reply.result.rolls.length, 6);
  assert.equal(commits[0][0].payload.data.kind, 'dice-roll');

  const adv = JSON.parse((await runtime.handleRpcMessage({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'roll_dice', arguments: { expression: '2d20kh1+5', mode: 'high-roll', target: 15 } },
  })).result.content[0].text);
  assert.equal(adv.result.evaluation.mode, 'high-roll');
  assert.equal(adv.result.keptRolls.length, 1);
});

test('server executes authoritative dice.roll, isolates blind rolls, and blocks forged player roll chat events', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-dice-server-'));
  const child = spawn(process.execPath, ['deployment/local-server/server.mjs'], {
    env: {
      ...process.env,
      RPGMAP_DATA_DIR: root,
      RPGMAP_MANAGER_SECRET: 'dice-mgr',
      RPGMAP_GM_SECRET: 'dice-gm',
      PORT: '0',
      NODE_ENV: 'test',
      RPGMAP_TEST_ALLOW_MISSING_ORIGIN: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const sockets = [];
  const exited = new Promise(resolve => child.once('exit', resolve));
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

  try {
    let stdout = '', stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(stderr || 'startup timeout')), 8000);
      child.stdout.on('data', chunk => {
        stdout += chunk;
        const m = /Local\s+: http:\/\/127\.0\.0\.1:(\d+)/.exec(stdout);
        if (m) { clearTimeout(timer); resolve(Number(m[1])); }
      });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`exit ${code}: ${stderr}`)); });
    });
    const url = `http://127.0.0.1:${port}`;
    const api = (route, { method = 'GET', body } = {}) => fetch(`${url}${route}`, {
      method,
      headers: { Origin: url, 'x-rpgmap-manager': 'dice-mgr' },
      ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
    });
    const health = await (await api('/api/health')).json();
    const mapBytes = buildMapArchive({ data: createMinimalReferencePackage() });
    const map = await (await api('/api/manage/maps', { method: 'POST', body: mapBytes })).json();
    const world = await (await api('/api/manage/worlds', {
      method: 'POST',
      body: { name: 'Dice World', ruleset: { id: infiniteHorrorRuleset.id, version: infiniteHorrorRuleset.version }, mapPackage: { id: map.id, version: map.version } },
    })).json();
    await api('/api/manage/worlds/activate', { method: 'POST', body: { worldId: world.id } });
    await exited;

    const child2 = spawn(process.execPath, ['deployment/local-server/server.mjs'], {
      env: {
        ...process.env,
        RPGMAP_DATA_DIR: root,
        RPGMAP_MANAGER_SECRET: 'dice-mgr',
        RPGMAP_GM_SECRET: 'dice-gm',
        PORT: '0',
        NODE_ENV: 'test',
        RPGMAP_TEST_ALLOW_MISSING_ORIGIN: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const exited2 = new Promise(resolve => child2.once('exit', resolve));
    try {
      let stdout2 = '', stderr2 = '';
      child2.stderr.on('data', chunk => { stderr2 += chunk; });
      const port2 = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(stderr2 || 'restart timeout')), 8000);
        child2.stdout.on('data', chunk => {
          stdout2 += chunk;
          const m = /Local\s+: http:\/\/127\.0\.0\.1:(\d+)/.exec(stdout2);
          if (m) { clearTimeout(timer); resolve(Number(m[1])); }
        });
        child2.once('exit', code => { clearTimeout(timer); reject(new Error(`exit ${code}: ${stderr2}`)); });
      });
      const connect = async (role, extra = {}) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port2}/ws`);
        sockets.push(ws);
        await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
        const welcome = receive(ws, m => m.type === 'welcome' || m.type === 'error');
        ws.send(JSON.stringify({
          type: 'hello', requestedRole: role, name: role, capabilities: { occlusion: 1 },
          operationSchema: health.operationSchema, statusSchema: health.statusSchema, accessSchema: health.accessSchema,
          ...(role === 'gm' ? { gmSecret: 'dice-gm' } : {}), ...extra,
        }));
        const res = await welcome;
        assert.equal(res.type, 'welcome', JSON.stringify(res));
        return ws;
      };
      const snapshot = ws => {
        const p = receive(ws, m => m.type === 'world.snapshot' && m.reason === 'request');
        ws.send(JSON.stringify({ type: 'world.snapshot.request' }));
        return p;
      };

      const gm = await connect('gm');
      const claimPromise = receive(gm, m => m.type === 'access.claim');
      gm.send(JSON.stringify({ type: 'access.user.create', name: 'Player Dice' }));
      const player = await connect('player', { claimCode: (await claimPromise).claimCode });

      // 玩家试图直接通过 world.operation 伪造 roll 消息 -> 必须被拒绝
      const forged = receive(player, m => m.operationId === 'forged-roll');
      const pSnap = await snapshot(player);
      player.send(JSON.stringify({
        type: 'world.operation',
        operationId: 'forged-roll',
        baseRevision: pSnap.revision,
        operations: [{ type: 'chat.append', payload: { event: 'roll', text: 'fake 20', data: { total: 20 } } }],
      }));
      assert.equal((await forged).type, 'world.operation.denied');

      // 玩家发起权威公开掷骰
      const pubAck = receive(player, m => m.operationId === 'pub-roll-1' && m.type.startsWith('dice.roll.'));
      player.send(JSON.stringify({
        type: 'dice.roll', operationId: 'pub-roll-1',
        expression: '2d20kh1+5', mode: 'high-roll', target: 15, label: '察觉', blind: false,
      }));
      const ack1 = await pubAck;
      assert.equal(ack1.type, 'dice.roll.ack', JSON.stringify(ack1));
      assert.equal(ack1.result.evaluation.mode, 'high-roll');
      assert.equal(ack1.result.rolls.length, 2);

      // GM 发起暗骰
      const gmBlindAck = receive(gm, m => m.operationId === 'gm-blind-1' && m.type.startsWith('dice.roll.'));
      gm.send(JSON.stringify({
        type: 'dice.roll', operationId: 'gm-blind-1',
        expression: '5d10', mode: 'auto', target: 2, label: 'GM 暗检定', blind: true,
      }));
      const ack2 = await gmBlindAck;
      assert.equal(ack2.type, 'dice.roll.ack', JSON.stringify(ack2));
      assert.equal(ack2.blind, true);
      assert.equal(ack2.result.evaluation.mode, 'infinite-horror');

      // 玩家发起暗骰 -> 回执必须脱敏（redacted: true，无 result）
      const playerBlindAck = receive(player, m => m.operationId === 'player-blind-1' && m.type.startsWith('dice.roll.'));
      player.send(JSON.stringify({
        type: 'dice.roll', operationId: 'player-blind-1',
        expression: '1d100', mode: 'low-roll', target: 50, label: '暗中侦查', blind: true,
      }));
      const ack3 = await playerBlindAck;
      assert.equal(ack3.type, 'dice.roll.ack', JSON.stringify(ack3));
      assert.equal(ack3.redacted, true);
      assert.equal(ack3.result, undefined);

      // 核对最终快照：GM 可见全部 3 条，Player 仅可见 1 条公开掷骰
      const gmMessages = (await snapshot(gm)).state.preferences.chatSystem.messages;
      const playerMessages = (await snapshot(player)).state.preferences.chatSystem.messages;
      assert.equal(gmMessages.length, 3);
      assert.equal(playerMessages.length, 1);
      assert.equal(playerMessages[0].data.label, '察觉');
    } finally {
      for (const s of sockets) s.close();
      if (child2.exitCode === null) {
        if (child2.connected) child2.send('rpgmap.shutdown'); else child2.kill();
        await Promise.race([exited2, new Promise(r => setTimeout(r, 5000))]);
        if (child2.exitCode === null) child2.kill('SIGKILL');
      }
    }
  } finally {
    for (const s of sockets) s.close();
    if (child.exitCode === null) {
      if (child.connected) child.send('rpgmap.shutdown'); else child.kill();
      await Promise.race([exited, new Promise(r => setTimeout(r, 5000))]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    await rm(root, { recursive: true, force: true });
  }
});
