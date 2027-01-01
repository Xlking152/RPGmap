import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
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
  const casterToken = { id: 't-hero', actorId: actor.id, name: actor.name, placement: 'map', x: 0, y: 0, diameterMeters: 1, hidden: false, effects: [] };
  const targetToken = { id: 't-goblin', actorId: goblin.id, name: goblin.name, placement: 'map', x: 1, y: 0, diameterMeters: 1, hidden: false, effects: [] };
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
        RPGMAP_COMPENDIUMS_DIR: path.join(root,'compendiums'),
        RPGMAP_MANAGER_SECRET: 'c7a-mgr',
        RPGMAP_MCP_ENABLED: '1', RPGMAP_MCP_ALLOW_LOOPBACK: '1', RPGMAP_MCP_READONLY: '0',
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
      const bobClaim = receive(gm.ws, m => m.type === 'access.claim');
      gm.ws.send(JSON.stringify({type:'access.user.create',name:'玩家鲍勃',ownership:{'pc-bob':'owner'},defaultActorId:'pc-bob'}));
      const bob = await connect('player',{name:'玩家鲍勃',claimCode:(await bobClaim).claimCode});
      const playerState = async client => {
        const snapshot = receive(client.ws,m => m.type === 'world.snapshot' && m.reason === 'request');
        client.ws.send(JSON.stringify({type:'world.snapshot.request'}));
        return (await snapshot).state;
      };
      const cardsUrl = `http://127.0.0.1:${s2.port}/api/compendiums/cards`;
      const requestCards = (client,data) => fetch(cardsUrl,{
        headers:{Authorization:'Bearer ' + client.welcome.contentToken,'Content-Type':'application/json'},
        ...(data && {method:'POST',body:JSON.stringify(data)}),
      });
      const example = JSON.parse(await readFile(new URL('../文档/示例/武侠技能示例包.json',import.meta.url)));
      assert.equal((await fetch(cardsUrl)).status,403);
      assert.equal((await requestCards(alice,{pack:example})).status,403);
      const installedCards = await requestCards(gm,{pack:example});
      assert.equal(installedCards.status,200,await installedCards.text());
      const cardsForAlice = await (await requestCards(alice)).json();
      assert.equal(cardsForAlice.records.reduce((n,r)=>n+r.pack.cards.length,0),2678);
      assert.ok(!JSON.stringify(cardsForAlice).includes(example.packId));
      const shared = {type:'world.ruleCard.install',payload:{worldId:gmInit.state.preferences.worldV2.id,pack:example}};
      assert.equal((await sendOp(alice,[shared])).type,'world.operation.denied');
      const sharedAck = await sendOp(gm,[shared]);
      assert.equal(sharedAck.type,'world.operation.ack',JSON.stringify(sharedAck));
      const available = (await playerState(alice)).preferences.worldV2.ruleCardPacks;
      assert.equal(available[0].cards.length,6);
      assert.equal(available[0].packId,example.packId);
      assert.ok(!(await fetchGmSnapshot()).preferences.worldV2.actors.find(a=>a.id==='pc-alice').system.cardLibrary);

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

      // A rule card is reviewed by the same GM path over MCP, not by trusting client labels.
      const mcp = async (name, args, error = null) => {
        const response = await fetch(`http://127.0.0.1:${s2.port}/mcp`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        });
        const { result } = await response.json();
        const data = JSON.parse(result.content[0].text);
        if (error) assert.equal(data.code, error, JSON.stringify(data));
        else assert.ok(!result.isError, JSON.stringify(data));
        return data;
      };
      // Library operations share the approval boundary with legacy cards.
      const library = pf1eRuleset.actor.cardLibrary;
      const aliceDocument = async () => (await fetchGmSnapshot()).preferences.worldV2.actors.find(a => a.id === 'pc-alice');
      const entry = { id: 'verse', name: '剑诀', templateId: 'text', description: '第一句\n第二句' };
      const trial = library.preview(await aliceDocument(), {
        kind: 'rule-card-pack', version: 3, ruleset: 'pf1e', packId: 'manual', revision: '1', cards: [entry],
      });
      const offer = operation => sendEditReq(alice, {
        actorId: 'pc-alice', patch: { operations: [operation] }, summaryLines: ['伪造的空摘要'],
      });
      const request = await offer(trial.operation);
      assert.equal(request.status, 'pending', JSON.stringify(request));
      const receipt = (await playerState(alice)).preferences.chatSystem.messages.find(m=>m.data?.requestId===request.requestId);
      assert.ok(receipt);
      assert.ok(!receipt.data.patch);
      assert.ok(!JSON.stringify(await playerState(bob)).includes(request.requestId));
      const pendingCard = await mcp('review_actor_edit', { action: 'get', requestId: request.requestId });
      assert.match(pendingCard.request.diffLines.join(' '), /通用规则卡.*剑诀/);
      assert.doesNotMatch(pendingCard.request.diffLines.join(' '), /伪造/);
      assert.equal((await aliceDocument()).system.cardLibrary, undefined);
      const reviewCard = requestId => sendEditReview(gm, { requestId, decision: 'approve' });
      assert.equal((await reviewCard(request.requestId)).status, 'approved');
      const held = await aliceDocument();
      const id = trial.rows[0].id;
      assert.deepEqual(library.get(held, id).definition, entry);
      const staleRemoval = await offer(library.change(held, id, 'remove').operation);
      const update = await offer(library.change(held, id, 'customize', { name: '私人剑诀' }).operation);
      assert.equal((await reviewCard(update.requestId)).status, 'approved');
      assert.equal((await reviewCard(staleRemoval.requestId)).code, 'document_field_conflict');
      assert.equal(library.get(await aliceDocument(), id).card.name, '私人剑诀');
      await sendEditReview(gm, { requestId: staleRemoval.requestId, decision: 'reject' });
      const last = await offer(library.change(await aliceDocument(), id, 'remove').operation);
      assert.equal((await reviewCard(last.requestId)).status, 'approved');

      const card = { version: 1, ruleset: 'pf1e', source: 'feat', name: '沉着出手', enabled: true, when: 'always',
        changes: [{ mode: 'add', value: 1, target: 'system.combat.attack', bonusType: 'morale' }] };
      const operation = { type: 'ruleCard.upsert', card, cardId: 'card-test-alice', create: true };
      const changes = { actorId: 'pc-alice', patch: { operations: [operation] }, summaryLines: ['无变更'] };
      const pending = await sendEditReq(alice, changes);
      assert.equal(pending.status, 'pending');
      const queue = await mcp('review_actor_edit', { action: 'list', actorId: 'pc-alice' });
      assert.equal(queue.requests.length, 1);
      assert.match(queue.requests[0].diffLines.join(' '), /沉着出手.*近战攻击/);
      assert.doesNotMatch(queue.requests[0].diffLines.join(' '), /无变更/);
      const sheetAlice = () => mcp('get_actor_sheet', { actorId: 'pc-alice' });
      assert.equal((await sheetAlice()).combat.attackBonus, 0);
      const decide = { action: 'approve', requestId: pending.requestId, expectedRevision: queue.revision };
      await mcp('review_actor_edit', { ...decide, actorId: 'pc-bob' }, 'edit_request_not_found');
      await mcp('review_actor_edit', { ...decide, expectedRevision: queue.revision - 1 }, 'stale_preview');
      assert.equal((await mcp('review_actor_edit', decide)).status, 'approved');
      assert.equal((await sheetAlice()).combat.attackBonus, 1);
      await mcp('review_actor_edit', decide, 'edit_request_already_finalized');
      // The same mixed pack must take the player review path. A generic action
      // write cannot overwrite the reviewed ability or skip its per-cast rules.
      const active = { mode: 'active', type: 'ability', id: 'rc-ward', name: '灵光护甲', rangeMeters: 0,
        targeting: { mode: 'self' }, check: { kind: 'none' }, effects: {
          modifier: { trigger: 'always', rounds: 2, changes: [
            { target: 'system.defense.ac', mode: 'add', value: 2, bonusType: 'deflection' },
          ] },
        } };
      const svc = pf1eRuleset.actor.ruleCards.pack;
      const mixed = svc.operation(svc.wrap([svc.asPassive(card), active,
        { mode: 'active', type: 'weapon', ref: 'pf1e-longsword' }]));
      const offered = await sendEditReq(alice, { actorId: changes.actorId, patch: { operations: [mixed] },
        summaryLines: ['客户端伪造的空摘要'] });
      assert.equal(offered.status, 'pending', JSON.stringify(offered));
      const review = await mcp('review_actor_edit', { action: 'get', requestId: offered.requestId });
      const summary = review.request.diffLines.join(' ');
      assert.match(summary, /灵光护甲.*AC \+2.*2 轮/);
      assert.match(summary, /长剑/);
      assert.doesNotMatch(summary, /伪造/);
      assert.ok(!(await sheetAlice()).actions.some(a => a.id === active.id));
      assert.equal((await mcp('review_actor_edit', { action: 'approve', requestId: offered.requestId,
        expectedRevision: review.revision })).status, 'approved');
      const reviewed = await sheetAlice();
      assert.equal(reviewed.actions.find(a => a.id === active.id).activeType, 'ability');
      assert.equal(reviewed.combat.attackBonus, 1);
      const tokenId = 'tok-alice-card';
      assert.equal((await sendOp(gm, [
        { type: 'world.settings.patch', payload: { patch: { combatResolutionMode: 'auto' } } },
        { type: 'token.create', payload: { sceneId, token: { id: tokenId, actorId: changes.actorId,
          actorLink: true, name: '爱丽丝', placement: 'map', x: 3, y: 3, diameterMeters: 1, hidden: false } } },
      ])).type, 'world.operation.ack');
      const directWrite = await sendOp(alice, [{ type: 'actor.runtime.perform', payload: {
        sceneId, tokenId, operation: mixed,
      } }]);
      assert.equal(directWrite.code, 'actor_runtime_operation_forbidden');
      const bypass = await sendOp(alice, [{ type: 'actor.action.remove', payload: { sceneId, tokenId, actionId: active.id } }]);
      assert.equal(bypass.code, 'card_edit_required');
      const payload = { sceneId, casterTokenId: tokenId, action: 'resolve', actionId: active.id, resolutionId: 'player-ward' };
      const ward = { type: 'scene.ability', payload };
      const played = await sendOp(alice, [ward]);
      assert.equal(played.type, 'world.operation.ack', JSON.stringify(played));
      assert.equal((await sheetAlice()).ac, reviewed.ac + 2);
      assert.equal((await sendOp(alice, [ward])).code, 'duplicate_resolution');
      const reverse = { type: 'scene.ability', payload: { sceneId, action: 'undo', resolutionId: payload.resolutionId } };
      assert.equal((await sendOp(alice, [reverse])).code, 'action_undo_gm_only');
      assert.equal((await sendOp(gm, [reverse])).type, 'world.operation.ack');
      assert.equal((await sheetAlice()).ac, reviewed.ac);

      const toggle = { type: 'ruleCard.upsert', cardId: operation.cardId, expectedCard: card, card: { ...card, enabled: false } };
      const rejectReq = await sendEditReq(alice, { actorId: changes.actorId, patch: { operations: [toggle] } });
      const detail = await mcp('review_actor_edit', { action: 'get', requestId: rejectReq.requestId });
      assert.equal(detail.request.patch.operations[0].card.enabled, false);
      assert.equal((await mcp('review_actor_edit', { action: 'reject', requestId: rejectReq.requestId,
        expectedRevision: detail.revision, note: '暂时保留' })).status, 'rejected');
      assert.equal((await sheetAlice()).combat.attackBonus, 1);

      const remove = { type: 'ruleCard.delete', cardId: operation.cardId, expectedCard: card };
      const delRequest = await sendEditReq(alice, { ...changes, patch: { operations: [remove] } });
      assert.equal(delRequest.status, 'pending');
      const pendingDelete = await mcp('review_actor_edit', { action: 'get', requestId: delRequest.requestId });
      assert.match(pendingDelete.request.diffLines.join(' '), /删除规则卡.*攻击命中 1 → 0/);
      assert.doesNotMatch(pendingDelete.request.diffLines.join(' '), /无变更/);
      const controller = createdClaim.user.id;
      const controls = async controllerUserIds => sendOp(gm, [{ type: 'token.access.patch',
        payload: { sceneId, tokenId: 'tok-goblin-1', patch: { controllerUserIds } } }]);
      await controls([controller]);
      const tokChanges = { ...changes, actorId: goblin.id, tokenId: 'tok-goblin-1' };
      const lostControl = await sendEditReq(alice, tokChanges);
      assert.equal(lostControl.status, 'pending', JSON.stringify(lostControl));
      await controls([]);
      const list = await mcp('review_actor_edit', { action: 'list', tokenId: tokChanges.tokenId });
      assert.equal(list.requests[0].requestId, lostControl.requestId);
      await mcp('review_actor_edit', { action: 'approve', requestId: lostControl.requestId,
        expectedRevision: list.revision }, 'actor_edit_forbidden');
      await sendEditReview(gm, { requestId: lostControl.requestId, decision: 'reject' });
      await controls([controller]);
      const tokReq = await sendEditReq(alice, tokChanges);
      assert.equal((await sendEditReview(gm, { requestId: tokReq.requestId, decision: 'approve' })).status, 'approved');
      assert.equal((await mcp('get_actor_sheet', { tokenId: tokChanges.tokenId })).combat.attackBonus, 1);
      assert.equal((await mcp('get_actor_sheet', { actorId: goblin.id })).combat.attackBonus, 0);
      await controls([]);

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

      const directRule = await sendEditReq(alice, { actorId: changes.actorId, patch: { operations: [toggle] } });
      assert.equal(directRule.status, 'applied');
      const current = await mcp('review_actor_edit', { action: 'list', actorId: changes.actorId });
      await mcp('review_actor_edit', { action: 'approve', requestId: delRequest.requestId,
        expectedRevision: current.revision }, 'document_field_conflict');
      await sendEditReview(gm, { requestId: delRequest.requestId, decision: 'reject' });
      const staleDelete = { type: 'feature.delete', featureId: operation.cardId };
      assert.equal((await sendEditReq(alice, { ...changes, patch: { operations: [staleDelete] } })).code, 'document_field_conflict');
      const freshDelete = { ...remove, expectedCard: toggle.card };
      assert.equal((await sendEditReq(alice, { ...changes, patch: { operations: [freshDelete] } })).status, 'applied');
      assert.ok(!(await sheetAlice()).features.some(f => f.id === operation.cardId));
      assert.equal((await sheetAlice()).combat.attackBonus, 0);
      assert.equal((await sendEditReq(alice, { ...changes, actorId: 'pc-bob' })).code, 'actor_edit_forbidden');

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
      assert.equal((await mcp('get_actor_sheet', { tokenId: tokChanges.tokenId })).combat.attackBonus, 1);
    } finally {
      sockets.forEach(ws => { try { ws.close(); } catch {} });
      await s2.stop();
    }
  } finally {
    await s1.stop();
    await rm(root, { recursive: true, force: true });
  }
});
