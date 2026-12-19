import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { applyWorldOperations } from '../src/world/operations.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import {
  applyPf1eActorOperation,
  computePf1eEncumbrance,
  createDefaultPf1eActor,
  derivePf1eActor,
  normalizePf1eSystem,
  pf1eHeavyLoadForStrength,
} from '../src/rulesets/pf1e/actor.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import {
  applyInfiniteHorrorActorOperation,
  createInfiniteHorrorActorFromImport,
  deriveInfiniteHorrorActor,
  normalizeInfiniteHorrorSystem,
} from '../src/rulesets/infinite-horror/actor.js';
import { executeActionPipeline } from '../src/actions/pipeline.js';
import { actorEditRequestCardHtml } from '../src/chat/controller.js';
import { applyActorEditPatchToState } from '../src/actor/edit-patch.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';

const deterministicRng = (value = 12) => (_min, maxExclusive) => {
  if (maxExclusive <= 2) return 1;
  return Math.min(value, maxExclusive - 1);
};

test('Module 1a: world.settings.patch toggles playerSheetEditMode and rejects invalid values', () => {
  const state = {
    preferences: {
      worldV2: {
        schemaVersion: 4,
        id: 'w-test',
        name: 'Test World',
        ruleset: { id: pf1eRuleset.id, version: pf1eRuleset.version },
        settings: {},
        actors: [],
        scenes: [{ id: 'scene-1', name: 'Scene 1', mapPackage: { id: 'minimal', version: '1.0.0' }, tokens: [], markers: [], featureStates: {}, settings: {} }],
        activeSceneId: 'scene-1',
      },
    },
  };

  const r1 = applyWorldOperations(state, [{
    type: 'world.settings.patch',
    payload: { patch: { playerSheetEditMode: 'direct' } },
  }], { ruleset: pf1eRuleset });
  assert.equal(r1.state.preferences.worldV2.settings.playerSheetEditMode, 'direct');

  const r2 = applyWorldOperations(r1.state, [{
    type: 'world.settings.patch',
    payload: { patch: { playerSheetEditMode: 'approval' } },
  }], { ruleset: pf1eRuleset });
  assert.equal(r2.state.preferences.worldV2.settings.playerSheetEditMode, 'approval');

  assert.throws(() => {
    applyWorldOperations(state, [{
      type: 'world.settings.patch',
      payload: { patch: { playerSheetEditMode: 'unlocked' } },
    }], { ruleset: pf1eRuleset });
  }, /playerSheetEditMode must be approval or direct/);
});

test('Module 1b: actorEditRequestCardHtml renders pending/approved/rejected cards with GM controls', () => {
  const baseData = {
    kind: 'actor-edit-request',
    requestId: 'edit-req-1',
    status: 'pending',
    actorId: 'pc-1',
    actorName: '瓦勒里乌斯',
    requester: { id: 'u1', name: '玩家甲', role: 'player' },
    diffLines: ['力量 16 → 18', '新增专长：武器专攻'],
  };
  const gmPending = actorEditRequestCardHtml(baseData, { isGm: true });
  assert.match(gmPending, /待审批/);
  assert.match(gmPending, /力量 16 → 18/);
  assert.match(gmPending, /data-actor-edit-review="approve"/);
  assert.match(gmPending, /data-actor-edit-review="reject"/);

  const playerPending = actorEditRequestCardHtml(baseData, { isGm: false });
  assert.doesNotMatch(playerPending, /data-actor-edit-review="approve"/);
  assert.match(playerPending, /等待 GM 审批中/);

  const approved = actorEditRequestCardHtml({
    ...baseData,
    status: 'approved',
    reviewedBy: { id: 'gm', name: '主持人', role: 'gm' },
  }, { isGm: true });
  assert.match(approved, /已批准/);
  assert.match(approved, /主持人/);
  assert.doesNotMatch(approved, /data-actor-edit-review=/);
});

test('Module 2a: PF1e unified passive modifiers (class/feat/item), bonus stacking, unequip & combat modifierSources', () => {
  const actor = {
    id: 'pc-fighter',
    type: 'pc',
    effects: [],
    ...createDefaultPf1eActor({
      name: '瓦勒里乌斯',
      system: {
        attributes: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
        health: { max: 32 },
        defense: { armorBonus: 4, shieldBonus: 0, naturalArmorBonus: 0, deflectionBonus: 0, dodgeBonus: 1, miscAcBonus: 0 },
        combat: { bab: 3, speedFeet: 30, reachFeet: 5 },
      },
    }),
  };

  // Add class with +10 speed passive modifier
  applyPf1eActorOperation(actor, {
    type: 'class.upsert',
    classEntry: {
      id: 'cls-barb',
      name: '野蛮人',
      level: 1,
      hitDie: 'd12',
      babBonus: 1,
      fortBonus: 2,
      modifiers: [{ id: 'm-fast', target: 'speedFeet', value: 10, bonusType: 'untyped', label: '快速移动' }],
    },
  });

  // Add enabled feat + disabled feat
  applyPf1eActorOperation(actor, {
    type: 'feature.upsert',
    feature: {
      id: 'feat-wf',
      category: 'feat',
      name: '武器专攻',
      enabled: true,
      modifiers: [{ id: 'm-wf', target: 'system.combat.meleeAttack', value: 1, bonusType: 'untyped', label: '武器专攻' }],
    },
  });
  applyPf1eActorOperation(actor, {
    type: 'feature.upsert',
    feature: {
      id: 'feat-disabled',
      category: 'feat',
      name: '未启用专长',
      enabled: false,
      modifiers: [{ id: 'm-dis', target: 'system.combat.meleeAttack', value: 5, bonusType: 'untyped', label: '禁用加值' }],
    },
  });

  // Add magic items:
  // 1) Ring of Protection +1 (deflection) -> stacks with base armor(4) and dodge(1)
  // 2) Mage Armor bracers +6 (armor) -> supersedes base armor(+4) instead of stacking!
  // 3) Dodge boots +2 (dodge) -> stacks with base dodge(+1)!
  applyPf1eActorOperation(actor, {
    type: 'item.upsert',
    item: {
      id: 'item-ring',
      name: '防御戒指 +1',
      category: 'magic',
      quantity: 1,
      weight: 0,
      valueGp: 2000,
      equipped: true,
      modifiers: [{ id: 'm-ring', target: 'system.defense.ac', value: 1, bonusType: 'deflection', label: '防御戒指' }],
    },
  });
  applyPf1eActorOperation(actor, {
    type: 'item.upsert',
    item: {
      id: 'item-bracers',
      name: '护甲护腕 +6',
      category: 'magic',
      quantity: 1,
      weight: 1,
      valueGp: 36000,
      equipped: true,
      modifiers: [{ id: 'm-bracers', target: 'ac', value: 6, bonusType: 'armor', label: '护甲护腕' }],
    },
  });
  applyPf1eActorOperation(actor, {
    type: 'item.upsert',
    item: {
      id: 'item-boots',
      name: '灵巧之靴',
      category: 'magic',
      quantity: 1,
      weight: 1,
      valueGp: 4000,
      equipped: true,
      modifiers: [{ id: 'm-boots', target: 'ac', value: 2, bonusType: 'dodge', label: '灵巧之靴' }],
    },
  });

  const derived = derivePf1eActor(actor);
  // Speed: 30 + 10 (职业·快速移动) = 40
  assert.equal(derived.combat.speedFeet, 40);
  assert.match(derived.combat.calculations.speedFeet.summary, /职业·快速移动/);

  // Melee attack: BAB 3 + STR(+3) + 专长·武器专攻(+1) = 7 (disabled feat ignored)
  assert.equal(derived.combat.meleeAttack, 7);
  assert.match(derived.combat.calculations.meleeAttack.summary, /专长·武器专攻/);
  assert.doesNotMatch(derived.combat.calculations.meleeAttack.summary, /禁用加值/);

  // AC: base 10 + dex(+1) + armor max(4, 6)=6 + deflection(+1) + dodge(1 + 2 = 3) = 21
  assert.equal(derived.defense.ac, 21);
  assert.match(derived.defense.calculations.ac.summary, /魔法物品·防御戒指/);
  assert.match(derived.defense.calculations.ac.summary, /魔法物品·护甲护腕/);

  // Unequip bracers & ring -> AC drops back to 10 + 1 + 4 + 3 = 18
  applyPf1eActorOperation(actor, { type: 'item.toggle-equip', itemId: 'item-bracers', equipped: false });
  applyPf1eActorOperation(actor, { type: 'item.toggle-equip', itemId: 'item-ring', equipped: false });
  const derivedAfterUnequip = derivePf1eActor(actor);
  assert.equal(derivedAfterUnequip.defense.ac, 18);
  assert.doesNotMatch(derivedAfterUnequip.defense.calculations.ac.summary, /防御戒指/);

  // Combat pipeline modifierSources includes passive feat label
  const goblin = {
    id: 'npc-goblin',
    type: 'npc',
    effects: [],
    ...createDefaultPf1eActor({ name: '地精' }),
  };
  const longsword = pf1eRuleset.actions.presets.find(item => item.id === 'pf1e-longsword');
  const casterToken = { id: 't-hero', actorId: actor.id, name: actor.name, x: 0, y: 0, diameterMeters: 1, hidden: false, effects: [] };
  const targetToken = { id: 't-goblin', actorId: goblin.id, name: goblin.name, x: 1, y: 0, diameterMeters: 1, hidden: false, effects: [] };
  const pipeline = executeActionPipeline({
    action: longsword,
    casterToken,
    casterActor: actor,
    scene: { id: 's1', tokens: [casterToken, targetToken] },
    actorsById: new Map([[actor.id, actor], [goblin.id, goblin]]),
    explicitTargetIds: ['t-goblin'],
    mapPackage: { metersPerUnit: 1, width: 100, height: 100 },
    ruleset: pf1eRuleset,
    rng: deterministicRng(12),
  });
  const atkSources = pipeline.targets[0]?.check?.modifierSources || [];
  assert.ok(atkSources.some(src => src.label.includes('专长·武器专攻') && src.value === 1), `got: ${JSON.stringify(atkSources)}`);
});

test('Module 2b: PF1e encumbrance thresholds (light/medium/heavy/overloaded + STR 30+) and item.consume', () => {
  // STR 10: heavyMax = 100, lightMax = 33, mediumMax = 66
  assert.equal(pf1eHeavyLoadForStrength(10), 100);
  assert.equal(pf1eHeavyLoadForStrength(18), 300);
  assert.equal(pf1eHeavyLoadForStrength(30), 1600); // STR 20 (400) * 4

  assert.equal(computePf1eEncumbrance(10, [{ quantity: 1, weight: 33 }]).loadLevel, 'light');
  assert.equal(computePf1eEncumbrance(10, [{ quantity: 1, weight: 34 }]).loadLevel, 'medium');
  assert.equal(computePf1eEncumbrance(10, [{ quantity: 1, weight: 67 }]).loadLevel, 'heavy');
  assert.equal(computePf1eEncumbrance(10, [{ quantity: 1, weight: 101 }]).loadLevel, 'overloaded');

  const actor = {
    id: 'pc-pack',
    type: 'pc',
    effects: [],
    ...createDefaultPf1eActor({ name: '冒险者' }),
  };
  applyPf1eActorOperation(actor, {
    type: 'item.upsert',
    item: { id: 'potion-heal', name: '治疗轻伤药水', category: 'consumable', quantity: 2, weight: 0.5, valueGp: 50, equipped: true },
  });
  assert.equal(derivePf1eActor(actor).encumbrance.totalWeight, 1);

  const c1 = applyPf1eActorOperation(actor, { type: 'item.consume', itemId: 'potion-heal', amount: 1 });
  assert.equal(c1.changed, true);
  assert.equal(c1.value.quantity, 1);
  assert.equal(derivePf1eActor(actor).encumbrance.totalWeight, 0.5);

  const c2 = applyPf1eActorOperation(actor, { type: 'item.consume', itemId: 'potion-heal', amount: 1 });
  assert.equal(c2.changed, true);
  assert.equal(c2.value.quantity, 0);
  assert.equal(c2.value.equipped, false);

  const c3 = applyPf1eActorOperation(actor, { type: 'item.consume', itemId: 'potion-heal', amount: 1 });
  assert.equal(c3.changed, false);
  assert.equal(c3.blocked, 'insufficient_quantity');

  // Legacy PF1e system without classes/features/inventory/currency normalizes safely
  const legacyNorm = normalizePf1eSystem({ schemaVersion: 1, attributes: { str: 14 }, health: { max: 12 } });
  assert.deepEqual(legacyNorm.classes, []);
  assert.deepEqual(legacyNorm.features, []);
  assert.deepEqual(legacyNorm.inventory, []);
  assert.deepEqual(legacyNorm.currency, { pp: 0, gp: 0, sp: 0, cp: 0 });
});

test('Module 3: Infinite Horror isomorphic extension preserves schemaVersion 3, variants & B/L/A wounds', () => {
  const actor = {
    id: 'ih-pc-1',
    type: 'pc',
    effects: [],
    ...createInfiniteHorrorActorFromImport({
      formName: '常态',
      identity: { name: '郑吒' },
      resources: { hp: { max: 10 }, willpower: { max: 6 } },
      attributes: [
        { id: 'strength', name: '力量', base: 4, value: 4 },
        { id: 'perception', name: '感知', base: 3, value: 3 },
      ],
      source: { type: 'xlsx' },
    }),
  };

  // Legacy system without features/inventory still normalizes cleanly at schemaVersion 3
  const norm = normalizeInfiniteHorrorSystem(actor.system);
  assert.equal(norm.schemaVersion, 3);
  assert.equal(deriveInfiniteHorrorActor(actor).health.mode, 'wound-track');

  // Add second variant and switch
  const v2 = applyInfiniteHorrorActorOperation(actor, {
    type: 'variant.add',
    variantId: 'form-unlock',
    variantName: '解开基因锁',
    imported: {
      formName: '解开基因锁',
      identity: { name: '郑吒' },
      resources: { hp: { max: 12 }, willpower: { max: 6 } },
      attributes: [{ id: 'strength', name: '力量', base: 7, value: 7 }],
      source: { type: 'xlsx' },
    },
  });
  assert.equal(v2.changed, true);

  // Apply B/L/A wound damage
  const dmg = applyInfiniteHorrorActorOperation(actor, {
    type: 'health.damage',
    amount: 2,
    damageType: 'L',
  });
  assert.equal(dmg.changed, true);
  assert.equal(dmg.value.lethal, 2);

  // Add feature (基因锁强化) and equipped item (主神物品) with passive modifiers
  applyInfiniteHorrorActorOperation(actor, {
    type: 'feature.upsert',
    feature: {
      id: 'feat-blood',
      category: 'bloodline',
      name: '血族变异',
      enabled: true,
      modifiers: [{ id: 'm-str', target: 'system.attributes.strength', value: 2, label: '血族强化' }],
    },
  });
  applyInfiniteHorrorActorOperation(actor, {
    type: 'item.upsert',
    item: {
      id: 'item-ring-na',
      name: '纳戒',
      category: 'magic',
      quantity: 1,
      weight: 0.2,
      equipped: true,
      modifiers: [{ id: 'm-str-ring', target: 'system.attributes.strength', value: 1, label: '力量附魔' }],
    },
  });
  const derived = deriveInfiniteHorrorActor(actor);
  const strAttr = derived.attributes.find(item => item.id === 'strength');
  assert.equal(strAttr.value, 10); // 7 + 2 + 1
  assert.equal(derived.encumbrance.totalWeight, 0.2);

  // Switch back to base variant: wounds remain intact, passive modifiers still apply
  applyInfiniteHorrorActorOperation(actor, { type: 'variant.set', variantId: actor.system.forms[0].id });
  const derivedBase = deriveInfiniteHorrorActor(actor);
  assert.equal(derivedBase.health.lethal, 2);
  assert.equal(derivedBase.attributes.find(item => item.id === 'strength').value, 7); // 4 + 2 + 1
});

test('Module 1c: server authoritative actor.edit.request / actor.edit.review enforces approval, direct, anti-reentrancy & ownership', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-c7a-server-'));
  const startServer = async () => {
    const child = spawn(process.execPath, ['deployment/local-server/server.mjs'], {
      env: {
        ...process.env,
        RPGMAP_DATA_DIR: root,
        RPGMAP_MANAGER_SECRET: 'c7a-mgr',
        RPGMAP_GM_SECRET: 'c7a-gm',
        PORT: '0',
        NODE_ENV: 'test',
        RPGMAP_TEST_ALLOW_MISSING_ORIGIN: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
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
    const exited = new Promise(resolve => child.once('exit', resolve));
    const stop = async () => {
      if (child.exitCode === null) {
        if (child.connected) child.send('rpgmap.shutdown'); else child.kill();
        await Promise.race([exited, new Promise(r => setTimeout(r, 5000))]);
        if (child.exitCode === null) child.kill('SIGKILL');
      }
    };
    return { child, port, exited, stop };
  };

  const sockets = [];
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

  const s1 = await startServer();
  try {
    const url = `http://127.0.0.1:${s1.port}`;
    const api = (route, { method = 'GET', body } = {}) => fetch(`${url}${route}`, {
      method,
      headers: { Origin: url, 'x-rpgmap-manager': 'c7a-mgr' },
      ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
    });
    const health = await (await api('/api/health')).json();
    const mapBytes = buildMapArchive({ data: createMinimalReferencePackage() });
    const map = await (await api('/api/manage/maps', { method: 'POST', body: mapBytes })).json();
    const world = await (await api('/api/manage/worlds', {
      method: 'POST',
      body: { name: 'C7a PF1e World', ruleset: { id: pf1eRuleset.id, version: pf1eRuleset.version }, mapPackage: { id: map.id, version: map.version } },
    })).json();
    await api('/api/manage/worlds/activate', { method: 'POST', body: { worldId: world.id } });
    await s1.exited;

    const s2 = await startServer();
    try {
      const connect = async (role, extra = {}) => {
        const ws = new WebSocket(`ws://127.0.0.1:${s2.port}/ws`);
        sockets.push(ws);
        await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
        const welcome = receive(ws, m => m.type === 'welcome' || m.type === 'error');
        ws.send(JSON.stringify({
          type: 'hello', requestedRole: role, name: extra.name || role, capabilities: { occlusion: 1 },
          operationSchema: health.operationSchema, statusSchema: health.statusSchema, accessSchema: health.accessSchema,
          ...(role === 'gm' ? { gmSecret: 'c7a-gm' } : {}), ...extra,
        }));
        const res = await welcome;
        assert.equal(res.type, 'welcome', `hello failed: ${JSON.stringify(res)}`);
        return { ws, welcome: res };
      };

      const gm = await connect('gm', { name: 'GM' });
      const fetchGmFullSnapshot = async () => {
        const snap = receive(gm.ws, m => m.type === 'world.snapshot' && m.reason === 'request');
        gm.ws.send(JSON.stringify({ type: 'world.snapshot.request' }));
        return snap;
      };
      const fetchGmSnapshot = async () => (await fetchGmFullSnapshot()).state;
      const gmInit = await fetchGmFullSnapshot();
      const sceneId = gmInit.state.preferences.worldV2.activeSceneId;

      // Create two PCs (pc-alice, pc-bob) and one unlinked monster token
      const pcAlice = { id: 'pc-alice', type: 'pc', effects: [], ...createDefaultPf1eActor({ name: '爱丽丝', system: { attributes: { str: 14 } } }) };
      const pcBob = { id: 'pc-bob', type: 'pc', effects: [], ...createDefaultPf1eActor({ name: '鲍勃', system: { attributes: { str: 12 } } }) };
      const goblin = { id: 'npc-goblin', type: 'monster', effects: [], ...createDefaultPf1eActor({ name: '地精模板', system: { attributes: { str: 10 } } }) };

      const sendOp = async (client, operations) => {
        const cur = await fetchGmFullSnapshot();
        const opId = `op-${Math.random().toString(36).slice(2)}`;
        const ack = receive(client.ws, m => m.operationId === opId && (m.type === 'world.operation.ack' || m.type === 'world.operation.denied'));
        client.ws.send(JSON.stringify({ type: 'world.operation', operationId: opId, baseRevision: cur.revision, operations }));
        return ack;
      };

      const setupAck = await sendOp(gm, [
        { type: 'actor.upsert', payload: { actor: pcAlice } },
        { type: 'actor.upsert', payload: { actor: pcBob } },
        { type: 'actor.upsert', payload: { actor: goblin } },
        { type: 'token.create', payload: { sceneId, token: { id: 'tok-goblin-1', actorId: 'npc-goblin', actorLink: false, name: '地精1号', placement: 'map', x: 2, y: 2, diameterMeters: 1, hidden: false, actorDelta: {} } } },
      ]);
      assert.equal(setupAck.type, 'world.operation.ack');

      // Create claimable user for Alice with ownership of pc-alice only
      const claimPromise = receive(gm.ws, m => m.type === 'access.claim');
      gm.ws.send(JSON.stringify({
        type: 'access.user.create',
        name: '玩家爱丽丝',
        ownership: { 'pc-alice': 'owner' },
        defaultActorId: 'pc-alice',
      }));
      const createdClaim = await claimPromise;
      const alice = await connect('player', { name: '玩家爱丽丝', claimCode: createdClaim.claimCode });

      const sendEditReq = async (client, payload) => {
        const operationId = `edit-${Math.random().toString(36).slice(2)}`;
        const p = receive(client.ws, m => m.operationId === operationId && (m.type === 'actor.edit.request.ack' || m.type === 'actor.edit.request.denied'));
        client.ws.send(JSON.stringify({ type: 'actor.edit.request', operationId, ...payload }));
        return p;
      };
      const sendEditReview = async (client, payload) => {
        const operationId = `rev-${Math.random().toString(36).slice(2)}`;
        const p = receive(client.ws, m => m.operationId === operationId && (m.type === 'actor.edit.review.ack' || m.type === 'actor.edit.review.denied'));
        client.ws.send(JSON.stringify({ type: 'actor.edit.review', operationId, ...payload }));
        return p;
      };

      // 1) Default approval mode: Alice submits edit request -> pending card created, actor unchanged
      const req1 = await sendEditReq(alice, {
        actorId: 'pc-alice',
        patch: { attributes: { str: 18 } },
        summaryLines: ['力量 14 → 18'],
      });
      assert.equal(req1.type, 'actor.edit.request.ack', `req1 denied: ${JSON.stringify(req1)}`);
      assert.equal(req1.status, 'pending');
      assert.ok(req1.requestId);

      let snap = await fetchGmSnapshot();
      assert.equal(snap.preferences.worldV2.actors.find(a => a.id === 'pc-alice').system.attributes.str, 14);
      const card1 = snap.preferences.chatSystem.messages.find(m => m.data?.requestId === req1.requestId);
      assert.equal(card1.data.kind, 'actor-edit-request');
      assert.equal(card1.data.status, 'pending');

      // 2) Non-GM cannot review
      const badReview = await sendEditReview(alice, { requestId: req1.requestId, decision: 'approve' });
      assert.equal(badReview.type, 'actor.edit.review.denied');
      assert.equal(badReview.code, 'actor_edit_review_gm_only');

      // 3) GM approves -> actor atomically updated, card marked approved
      const rev1 = await sendEditReview(gm, { requestId: req1.requestId, decision: 'approve' });
      assert.equal(rev1.type, 'actor.edit.review.ack');
      assert.equal(rev1.status, 'approved');

      snap = await fetchGmSnapshot();
      assert.equal(snap.preferences.worldV2.actors.find(a => a.id === 'pc-alice').system.attributes.str, 18);
      assert.equal(snap.preferences.chatSystem.messages.find(m => m.data?.requestId === req1.requestId).data.status, 'approved');

      // 4) Anti-reentrancy: second review on same requestId is denied
      const dupReview = await sendEditReview(gm, { requestId: req1.requestId, decision: 'approve' });
      assert.equal(dupReview.type, 'actor.edit.review.denied');
      assert.equal(dupReview.code, 'edit_request_already_finalized');

      // 5) GM reject leaves actor unchanged
      const req2 = await sendEditReq(alice, {
        actorId: 'pc-alice',
        patch: { attributes: { str: 30 } },
        summaryLines: ['力量 18 → 30'],
      });
      assert.equal(req2.status, 'pending');
      const rev2 = await sendEditReview(gm, { requestId: req2.requestId, decision: 'reject', note: '属性过高' });
      assert.equal(rev2.type, 'actor.edit.review.ack');
      assert.equal(rev2.status, 'rejected');
      snap = await fetchGmSnapshot();
      assert.equal(snap.preferences.worldV2.actors.find(a => a.id === 'pc-alice').system.attributes.str, 18);

      // 6) Switch to direct mode -> Alice's edit applies immediately, but editing Bob is still forbidden
      const modeAck = await sendOp(gm, [{ type: 'world.settings.patch', payload: { patch: { playerSheetEditMode: 'direct' } } }]);
      assert.equal(modeAck.type, 'world.operation.ack');

      const directOk = await sendEditReq(alice, {
        actorId: 'pc-alice',
        patch: { attributes: { str: 16 } },
      });
      assert.equal(directOk.type, 'actor.edit.request.ack');
      assert.equal(directOk.status, 'applied');
      snap = await fetchGmSnapshot();
      assert.equal(snap.preferences.worldV2.actors.find(a => a.id === 'pc-alice').system.attributes.str, 16);

      const bobForbidden = await sendEditReq(alice, {
        actorId: 'pc-bob',
        patch: { attributes: { str: 20 } },
      });
      assert.equal(bobForbidden.type, 'actor.edit.request.denied');
      assert.equal(bobForbidden.code, 'actor_edit_forbidden');

      // 7) GM editing unlinked token updates token.actorDelta without mutating template
      const unlinkedRes = await sendEditReq(gm, {
        actorId: 'npc-goblin',
        tokenId: 'tok-goblin-1',
        patch: { attributes: { str: 15 } },
      });
      assert.equal(unlinkedRes.type, 'actor.edit.request.ack', `unlinkedRes denied: ${JSON.stringify(unlinkedRes)}`);
      assert.equal(unlinkedRes.status, 'applied');
      assert.equal(unlinkedRes.targetKind, 'unlinked-token');
      snap = await fetchGmSnapshot();
      assert.equal(snap.preferences.worldV2.actors.find(a => a.id === 'npc-goblin').system.attributes.str, 10);
      const tokGoblin = snap.preferences.worldV2.scenes.find(s => s.id === sceneId).tokens.find(t => t.id === 'tok-goblin-1');
      assert.equal(tokGoblin.actorDelta.system.attributes.str, 15);
    } finally {
      sockets.forEach(ws => { try { ws.close(); } catch {} });
      await s2.stop();
    }
  } finally {
    await s1.stop();
    await rm(root, { recursive: true, force: true });
  }
});
