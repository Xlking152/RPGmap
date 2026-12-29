import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  applyActionResolutionToState,
  buildActionResolutionData,
  executeActionPipeline,
} from '../src/actions/index.js';
import {
  duplicateActionWithNewId,
  parseActionsImportJson,
  serializeActionsJson,
  summarizeActionCard,
} from '../src/actions/ui/io.js';
import {
  collectActionFromEditorForm,
  renderActionEditorHtml,
} from '../src/actions/ui/editor-modal.js';
import { renderActorActionsTab } from '../src/actions/ui/sheet-panel.js';
import { openActionJsonImport } from '../src/actions/ui/json-import.js';
import { DOCUMENT_BATCH_LIMIT } from '../src/documents/protocol.js';
import { createInitialState } from '../src/engine/state.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';

function makeActor(id, name, type, {
  hp = 12,
  mode = 'simple',
  ac = 12,
  partyId = null,
  actions = undefined,
} = {}) {
  const actor = {
    id,
    name,
    type,
    partyId,
    img: null,
    prototypeToken: { texture: { src: null }, color: '#3d9b63', diameterMeters: 1, showName: true },
    publicProfile: { summary: '' },
    organization: { folderId: null, sort: 0 },
    system: {
      schemaVersion: 3,
      currentFormId: 'form-1',
      forms: [{
        id: 'form-1',
        name: '默认',
        source: { type: 'manual' },
        healthBase: { baseMax: hp },
        resourceBases: {},
        attributes: [{ id: 'str', name: '力量', base: 4 }],
        checks: { skills: [], saves: [] },
        badStatuses: [],
        combat: { attacks: [], defenses: [] },
      }],
      defense: { ac, touchAc: ac },
      saves: { fort: 0, ref: 0, will: 0 },
      runtime: {
        resources: {},
        customResources: [],
        attributeAdjustments: {},
        detectionOverrides: {},
        badStatuses: {},
        health: mode === 'wound-track'
          ? { mode: 'wound-track', maxOverride: null, wounds: { bashing: 0, lethal: 0, aggravated: 0 } }
          : { mode: 'simple', maxOverride: null, current: hp, wounds: { bashing: 0, lethal: 0, aggravated: 0 } },
      },
      ...(actions ? { actions } : {}),
    },
    effects: [],
  };
  return actor;
}

function buildFixture() {
  const mapPackage = createMinimalReferencePackage();
  const state = createInitialState(mapPackage);
  const hero = makeActor('actor-hero', '林越', 'pc', { hp: 20, partyId: 'party-a' });
  const target = makeActor('actor-target', '木桩', 'monster', { hp: 10, mode: 'wound-track', partyId: 'party-b' });
  state.preferences.entitySystem = {
    schemaVersion: 4,
    statusDefinitions: [...infiniteHorrorRuleset.statuses.definitions],
    actors: [hero, target],
    tokens: [
      { id: 'tok-hero', actorId: 'actor-hero', actorLink: true, placement: 'map', x: 5, y: 5, diameterMeters: 1, effects: [] },
      { id: 'tok-target', actorId: 'actor-target', actorLink: false, placement: 'map', x: 6, y: 5, diameterMeters: 1, effects: [] },
    ],
  };
  const world = createWorldV2FromRuntimeState(state, {
    mapPackage,
    ruleset: infiniteHorrorRuleset,
    worldId: 'w-phase-b',
    worldName: 'Phase B World',
  });
  return {
    mapPackage,
    state: projectWorldV2ToRuntimeState(state, world, { mapPackage, ruleset: infiniteHorrorRuleset }),
  };
}

test('Phase A fix #2: applyActionResolutionToState splits mixed B/L/A wound damage and honors GM override.damage', () => {
  const { state, mapPackage } = buildFixture();
  const world = state.preferences.worldV2;
  const scene = world.scenes[0];
  const actorsById = new Map(world.actors.map(a => [a.id, a]));

  const mixedAction = {
    id: 'mixed-bla',
    name: '复合打击',
    category: 'attack',
    targeting: { mode: 'single' },
    check: { kind: 'none' },
    effects: {
      damage: [
        { formula: '2', damageType: '钝击', woundType: 'B' },
        { formula: '3', damageType: '挥砍', woundType: 'L' },
        { formula: '1', damageType: '灼烧', woundType: 'A' },
      ],
    },
  };

  const pipeline = executeActionPipeline({
    action: mixedAction,
    casterToken: scene.tokens[0],
    casterActor: actorsById.get('actor-hero'),
    explicitTargetIds: ['tok-target'],
    scene,
    actorsById,
    statusDefinitions: world.statusDefinitions,
    ruleset: infiniteHorrorRuleset,
    mapPackage,
  });
  assert.deepEqual(pipeline.targets[0].woundBreakdown, { B: 2, L: 3, A: 1 });

  // 无 override.damage 时按 B/L/A 分槽扣血
  const data = buildActionResolutionData(pipeline, { resolutionId: 'res-bla-1', status: 'pending', mode: 'gm-review' });
  const applied = applyActionResolutionToState(state, data, { ruleset: infiniteHorrorRuleset, mapPackage });
  const wounds = applied.state.preferences.worldV2.scenes[0].tokens[1].actorDelta.system.runtime.health.wounds;
  assert.deepEqual(wounds, { bashing: 2, lethal: 3, aggravated: 1 });
  assert.equal(applied.summary.totalDamageApplied, 6);

  // 存在 override.damage 时按覆写值与 woundType 扣血
  const overridden = applyActionResolutionToState(state, data, {
    ruleset: infiniteHorrorRuleset,
    mapPackage,
    targetOverrides: { 'tok-target': { damage: 4, woundType: 'A' } },
  });
  const overriddenWounds = overridden.state.preferences.worldV2.scenes[0].tokens[1].actorDelta.system.runtime.health.wounds;
  assert.deepEqual(overriddenWounds, { bashing: 0, lethal: 0, aggravated: 4 });
  assert.equal(overridden.summary.totalDamageApplied, 4);
});

test('world.action.* and actor.action.* persist cleanly in World schema 4 including synthetic token actorDelta', () => {
  const { state, mapPackage } = buildFixture();
  const custom = {
    id: 'custom-slash',
    name: '裂空斩',
    category: 'attack',
    rangeMeters: 3,
    targeting: { mode: 'single', sizeMeters: 3 },
    check: { kind: 'none' },
    effects: { damage: [{ formula: '1d8+2', woundType: 'L', damageType: '挥砍' }] },
  };

  let cur = applyWorldOperations(state, [
    { type: 'world.action.upsert', payload: { action: custom } },
    { type: 'actor.action.upsert', payload: { actorId: 'actor-hero', action: { ...custom, id: 'hero-slash', name: '主角秘技' } } },
    { type: 'actor.action.upsert', payload: { tokenId: 'tok-target', actorId: 'actor-target', action: { ...custom, id: 'mob-bite', name: '实例撕咬' } } },
  ], { ruleset: infiniteHorrorRuleset, mapPackage }).state;

  assert.equal(cur.preferences.worldV2.actions.length, 1);
  assert.equal(cur.preferences.worldV2.actions[0].id, 'custom-slash');
  assert.equal(cur.preferences.worldV2.actors[0].system.actions[0].id, 'hero-slash');
  assert.equal(cur.preferences.worldV2.actors[1].system.actions, undefined); // 模板未被污染
  assert.equal(cur.preferences.worldV2.scenes[0].tokens[1].actorDelta.system.actions[0].id, 'mob-bite');

  cur = applyWorldOperations(cur, [
    { type: 'world.action.remove', payload: { actionId: 'custom-slash' } },
    { type: 'actor.action.remove', payload: { actorId: 'actor-hero', actionId: 'hero-slash' } },
    { type: 'actor.action.remove', payload: { tokenId: 'tok-target', actionId: 'mob-bite' } },
  ], { ruleset: infiniteHorrorRuleset, mapPackage }).state;

  assert.deepEqual(cur.preferences.worldV2.actions, []);
  assert.deepEqual(cur.preferences.worldV2.actors[0].system.actions, []);
  assert.deepEqual(cur.preferences.worldV2.scenes[0].tokens[1].actorDelta.system.actions, []);
});

test('action editor HTML, form collection (ft -> m), JSON import/export, duplicate and tab rendering work cleanly', () => {
  const sample = {
    id: 'fireball',
    name: '<img src=x onerror=1>火球',
    category: 'spell',
    rangeMeters: 18,
    targeting: { mode: 'circle', sizeMeters: 6, includeAllies: true, includeSelf: false },
    check: { kind: 'save', saveAbility: 'ref', dc: 15, saveOutcome: 'half' },
    effects: {
      damage: [{ formula: '3d6', damageType: '火焰', woundType: 'L' }],
      applyStatuses: [{ statusId: 'status-burning', stacks: 1, duration: { unit: 'turns', value: 3 }, trigger: 'onSaveFail' }],
    },
    terrain: { enabled: true, damageValue: 12, affectsDoors: true, craterEnabled: true },
  };

  // JSON 导入/导出与副本 ID
  const exported = serializeActionsJson([sample]);
  const parsed = parseActionsImportJson(exported);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.actions.length, 1);
  assert.equal(parsed.actions[0].rangeMeters, 18);

  const singleParsed = parseActionsImportJson(JSON.stringify(sample));
  assert.equal(singleParsed.valid, true);

  const badParsed = parseActionsImportJson('{bad json');
  assert.equal(badParsed.valid, false);
  const invalidDef = parseActionsImportJson(JSON.stringify({ id: '', name: '' }));
  assert.equal(invalidDef.valid, false);

  const copy = duplicateActionWithNewId(sample, new Set(['fireball']));
  assert.equal(copy.id, 'fireball-copy');
  assert.match(copy.name, /副本/);

  // 单位换算摘要
  const cardM = summarizeActionCard(sample, 'm');
  assert.equal(cardM.rangeText, '18 m');
  assert.match(cardM.targetingLabel, /6 m/);
  const cardFt = summarizeActionCard(sample, 'ft');
  assert.equal(cardFt.rangeText, '60 ft');
  assert.match(cardFt.targetingLabel, /20 ft/);

  // 编辑器 HTML 四组结构与 XSS 转义
  const editorHtml = renderActionEditorHtml(sample, {
    statusDefinitions: infiniteHorrorRuleset.statuses.definitions,
    unit: 'ft',
    isGm: true,
    isNew: false,
  });
  assert.match(editorHtml, /1 · 基础信息/);
  assert.match(editorHtml, /2 · 选区与判定/);
  assert.match(editorHtml, /3 · 伤害、治疗与状态联动/);
  assert.match(editorHtml, /4 · 地形破坏/);
  assert.match(editorHtml, /status-burning/);
  assert.doesNotMatch(editorHtml, /<img src=x/);
  assert.match(editorHtml, /&lt;img src=x onerror=1&gt;/);

  // 表单采集：ft 输入自动转回米
  const values = {
    name: '奥术飞弹',
    id: 'magic-missile',
    category: 'spell',
    range: '30', // 30 ft -> 9 m
    description: '必中飞弹',
    targetingMode: 'single',
    size: '5', // 5 ft -> 1.5 m
    width: '0',
    angleDeg: '60',
    checkKind: 'none',
    healingFormula: '',
    healingKind: 'L',
    terrainDamage: '0',
  };
  const checked = { includeAllies: false, includeSelf: false, confirmCrit: true, terrainEnabled: false, saveToWorld: true };
  const fakeForm = {
    querySelector(sel) {
      const m = /\[name="([^"]+)"\]/.exec(sel);
      if (!m) return null;
      const key = m[1];
      return { value: values[key] ?? '', checked: checked[key] === true };
    },
    querySelectorAll(sel) {
      if (sel === '[data-editor-damage-row]') {
        return [{
          querySelector: s => ({
            '[data-dmg-formula]': { value: '1d4+1' },
            '[data-dmg-type]': { value: '力场' },
            '[data-damage-kind]': { value: 'L' },
            '[data-dmg-crit]': { checked: false },
          }[s] || null),
        }];
      }
      return [];
    },
  };
  const collected = collectActionFromEditorForm(fakeForm, { unit: 'ft', isNew: true });
  assert.equal(collected.valid, true);
  assert.equal(collected.saveToWorld, true);
  assert.equal(collected.action.rangeMeters, 9);
  assert.equal(collected.action.targeting.sizeMeters, 1.5);
  assert.equal(collected.action.effects.damage[0].formula, '1d4+1');

  // 角色卡技能页签渲染权限控制
  const actorWithAction = { system: { actions: [sample] } };
  const editableHtml = renderActorActionsTab({ actor: actorWithAction, token: { id: 'tok-1' }, unit: 'ft', canEdit: true, canCast: true });
  assert.match(editableHtml, /data-actor-action-btn="cast"/);
  assert.match(editableHtml, /data-actor-action-btn="edit"/);
  assert.match(editableHtml, /data-actor-action-btn="import-json"/);
  assert.match(editableHtml, /data-actor-action-btn="export"/);
  assert.doesNotMatch(editableHtml, /预设库|data-actor-action-btn="presets"/);
  assert.match(editableHtml, /60 ft/);
  const readonlyHtml = renderActorActionsTab({ actor: actorWithAction, token: { id: 'tok-1' }, unit: 'm', canEdit: false, canCast: false });
  assert.doesNotMatch(readonlyHtml, /data-actor-action-btn="cast"/);
  assert.doesNotMatch(readonlyHtml, /data-actor-action-btn="delete"/);
  assert.doesNotMatch(readonlyHtml, /data-actor-action-btn="import-json"/);
  assert.match(readonlyHtml, /data-actor-action-btn="export"/);
});

test('action JSON exchange preserves complete exports and never silently truncates a write batch', () => {
  const actions = Array.from({ length: 129 }, (_, i) => ({ id: 'action-' + i, name: '动作 ' + i }));
  const text = '\uFEFF' + serializeActionsJson(actions);
  assert.deepEqual(parseActionsImportJson(text).actions.map(item => item.id), actions.map(item => item.id));
  const tooMany = parseActionsImportJson(text, { maxActions: DOCUMENT_BATCH_LIMIT });
  assert.equal(tooMany.valid, false);
  assert.deepEqual(tooMany.actions, []);
  assert.match(tooMany.errors[0], /分批导入/);
  const batch = actions.slice(0, DOCUMENT_BATCH_LIMIT);
  assert.equal(parseActionsImportJson(batch, { maxActions: DOCUMENT_BATCH_LIMIT }).actions.length, batch.length);
});

test('action JSON dialog reads files, rechecks ownership on retry, and protects existing and repeated IDs', async () => {
  const controls = new Map();
  const documentNode = {
    body: { append() {} },
    createElement: () => Object.assign(new EventTarget(), {
      querySelector(key) {
        if (!controls.has(key)) controls.set(key, {});
        return controls.get(key);
      },
      setAttribute() {}, showModal() { this.open = true; }, remove() {},
      close() { this.open = false; this.dispatchEvent(new Event('close')); },
    }),
  };
  const existing = [{ id: 'strike', name: '已有动作' }];
  const writes = [];
  let allowed = false;
  const dialog = openActionJsonImport({
    documentNode, actorName: '角色 <one>',
    currentActions() {
      if (!allowed) throw Error('权限已变化');
      return existing;
    },
    async onAddActions(rows) {
      writes.push(rows);
      if (writes.length === 1) throw Error('写入失败');
    },
  });
  assert.match(dialog.innerHTML, /角色 &lt;one&gt;/);
  assert.doesNotMatch(dialog.innerHTML, /预设库|世界共享/);
  const input = dialog.querySelector('input');
  const text = dialog.querySelector('textarea');
  const save = dialog.querySelector('[data-act=save]');
  const error = dialog.querySelector('[role=alert]');
  input.files = [{ text: async () => serializeActionsJson([existing[0], existing[0]]) }];
  await input.onchange();
  assert.equal(input.value, '');
  assert.equal(JSON.parse(text.value).actions.length, 2);
  await save.onclick();
  assert.match(error.textContent, /权限已变化/);
  assert.equal(writes.length, 0);
  allowed = true;
  await save.onclick();
  assert.match(error.textContent, /写入失败/);
  assert.ok(dialog.open && !save.disabled);
  await Promise.all([save.onclick(), save.onclick()]);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], writes[0]);
  assert.deepEqual(writes[1].map(item => item.id), ['strike-copy', 'strike-copy-2']);
  assert.deepEqual(existing, [{ id: 'strike', name: '已有动作' }]);
  assert.equal(dialog.open, false);
  await save.onclick();
  assert.equal(writes.length, 2);
});

test('server Phase B: synthetic caster reads actorDelta, action.cast resolves actor > world > preset, and permissions guard action ops', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-phaseb-server-'));
  const startServer = async () => {
    const child = spawn(process.execPath, ['deployment/local-server/server.mjs'], {
      env: {
        ...process.env,
        RPGMAP_DATA_DIR: root,
        RPGMAP_MANAGER_SECRET: 'pb-mgr',
        RPGMAP_GM_SECRET: 'pb-gm',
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
    return { port, exited, stop };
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
      headers: { Origin: url, 'x-rpgmap-manager': 'pb-mgr' },
      ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
    });
    const health = await (await api('/api/health')).json();
    const mapBytes = buildMapArchive({ data: createMinimalReferencePackage() });
    const map = await (await api('/api/manage/maps', { method: 'POST', body: mapBytes })).json();
    const world = await (await api('/api/manage/worlds', {
      method: 'POST',
      body: { name: 'Phase B Server', ruleset: { id: infiniteHorrorRuleset.id, version: infiniteHorrorRuleset.version }, mapPackage: { id: map.id, version: map.version } },
    })).json();
    await api('/api/manage/worlds/activate', { method: 'POST', body: { worldId: world.id } });
    await s1.exited;

    let s2 = await startServer();
    try {
      const connect = async (role, extra = {}) => {
        const ws = new WebSocket(`ws://127.0.0.1:${s2.port}/ws`);
        sockets.push(ws);
        await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
        const welcome = receive(ws, m => m.type === 'welcome' || m.type === 'error');
        ws.send(JSON.stringify({
          type: 'hello', requestedRole: role, name: role, capabilities: { occlusion: 1 },
          operationSchema: health.operationSchema, statusSchema: health.statusSchema, accessSchema: health.accessSchema,
          ...(role === 'gm' ? { gmSecret: 'pb-gm' } : {}), ...extra,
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
      const sendWorldOp = async (ws, opId, ops, expectType = 'world.operation.ack') => {
        const snap = await snapshot(ws);
        const ackP = receive(ws, m => m.operationId === opId && (m.type === 'world.operation.ack' || m.type === 'world.operation.denied'));
        ws.send(JSON.stringify({ type: 'world.operation', operationId: opId, baseRevision: snap.revision, operations: ops }));
        const ack = await ackP;
        assert.equal(ack.type, expectType, JSON.stringify(ack));
        return ack;
      };

      const gm = await connect('gm');
      const init = await snapshot(gm);
      const sceneId = init.state.preferences.worldV2.activeSceneId;

      const hero = makeActor('actor-hero', '主角', 'pc', { hp: 30, partyId: 'party-a' });
      const mob = makeActor('actor-mob', '头目', 'monster', { hp: 30, partyId: 'party-b' });
      await sendWorldOp(gm, 'seed-pb', [
        { type: 'actor.upsert', payload: { actor: hero } },
        { type: 'actor.upsert', payload: { actor: mob } },
        { type: 'token.create', payload: { sceneId, token: { id: 'tok-hero', actorId: 'actor-hero', actorLink: true, placement: 'map', x: 5, y: 5, diameterMeters: 1, effects: [] } } },
        // Monster tokens default to GM-only. This positive cast requires a visible opponent
        // while its private sheet and applied HP remain restricted.
        { type: 'token.create', payload: { sceneId, token: { id: 'tok-mob', actorId: 'actor-mob', actorLink: false, placement: 'map', x: 6, y: 5, diameterMeters: 1, effects: [], visibility: { mode: 'public', userIds: [] } } } },
      ]);

      const claimP = receive(gm, m => m.type === 'access.claim');
      gm.send(JSON.stringify({ type: 'access.user.create', name: 'Player B', ownership: { 'actor-hero': 'owner' }, defaultActorId: 'actor-hero' }));
      const player = await connect('player', { claimCode: (await claimP).claimCode });

      const sharedAction = {
        id: 'shared-bolt',
        name: '世界共享箭',
        category: 'spell',
        targeting: { mode: 'single' },
        check: { kind: 'none' },
        effects: { damage: [{ formula: '4', woundType: 'L' }] },
      };
      // 1. 玩家不能修改世界共享技能库
      await sendWorldOp(player, 'p-world-deny', [
        { type: 'world.action.upsert', payload: { action: sharedAction } },
      ], 'world.operation.denied');

      // 2. GM 注册世界共享技能
      await sendWorldOp(gm, 'gm-world-add', [
        { type: 'world.action.upsert', payload: { action: sharedAction } },
      ]);

      // 3. 玩家在自己角色上创建同 ID 覆盖（测试 actor > world 优先级）
      const actorOverride = {
        ...sharedAction,
        name: '主角强化箭',
        effects: { damage: [{ formula: '7', woundType: 'L' }] },
      };
      await sendWorldOp(player, 'p-actor-add', [
        { type: 'actor.action.upsert', payload: { actorId: 'actor-hero', action: actorOverride } },
      ]);

      // 4. 玩家不能修改他人怪物模板的技能
      await sendWorldOp(player, 'p-mob-deny', [
        { type: 'actor.action.upsert', payload: { actorId: 'actor-mob', action: sharedAction } },
      ], 'world.operation.denied');

      // 5. GM 给非链接怪物实例增加 actorDelta 专属技能（并修改力量调整测试 actorDelta 读取！）
      const mobDeltaAction = {
        id: 'delta-smash',
        name: '实例重击',
        category: 'attack',
        targeting: { mode: 'single' },
        check: { kind: 'none' },
        effects: { damage: [{ formula: '@attributes.str+2', woundType: 'L' }] },
      };
      await sendWorldOp(gm, 'gm-mob-action', [
        { type: 'actor.action.upsert', payload: { tokenId: 'tok-mob', actorId: 'actor-mob', action: mobDeltaAction } },
        { type: 'actor.runtime.perform', payload: { tokenId: 'tok-mob', actorId: 'actor-mob', operation: { type: 'attribute.set-adjustment', attributeId: 'str', value: 3 } } },
      ]);

      // 6. 玩家施放 shared-bolt：命中 actor > world 覆盖（伤害 7，怪物 30 -> 23）
      const pCast = receive(player, m => m.operationId === 'cast-tier-1' && m.type.startsWith('action.cast.'));
      player.send(JSON.stringify({
        type: 'action.cast',
        operationId: 'cast-tier-1',
        casterTokenId: 'tok-hero',
        actionId: 'shared-bolt',
        targetIds: ['tok-mob'],
      }));
      const pAck = await pCast;
      assert.equal(pAck.type, 'action.cast.ack', JSON.stringify(pAck));
      assert.equal(pAck.resolution.action.name, '主角强化箭');
      assert.equal(pAck.resolution.targets[0].totalDamage, 7);
      assert.equal(pAck.resolution.undoSnapshot, undefined);
      assert.equal(pAck.resolution.targets[0].beforeHealth, undefined);
      assert.equal(pAck.resolution.targets[0].afterHealth, undefined);
      assert.equal(pAck.resolution.targets[0].appliedDamage, undefined);
      assert.equal(pAck.summary.totalDamageApplied, undefined);

      // 7. GM 用非链接怪物实例施放 delta-smash（读取 actorDelta.system.actions + attributeAdjustments str=+3 -> 总 str=7 -> 7+2=9！主角 30 -> 21）
      const mCast = receive(gm, m => m.operationId === 'cast-delta-1' && m.type.startsWith('action.cast.'));
      gm.send(JSON.stringify({
        type: 'action.cast',
        operationId: 'cast-delta-1',
        casterTokenId: 'tok-mob',
        actionId: 'delta-smash',
        targetIds: ['tok-hero'],
      }));
      const mAck = await mCast;
      assert.equal(mAck.type, 'action.cast.ack', JSON.stringify(mAck));
      assert.equal(mAck.resolution.targets[0].totalDamage, 9);

      const finalSnap = await snapshot(gm);
      const heroFinal = finalSnap.state.preferences.worldV2.actors.find(a => a.id === 'actor-hero');
      const mobFinal = finalSnap.state.preferences.worldV2.scenes[0].tokens.find(t => t.id === 'tok-mob');
      assert.equal(heroFinal.system.runtime.health.current, 21);
      assert.equal(mobFinal.actorDelta.system.runtime.health.current, 23);

      // 8. GM 用怪物实例按 actionId 施放世界共享技能 shared-bolt（回退到 world.actions！伤害 4，主角 21 -> 17）
      const wCast = receive(gm, m => m.operationId === 'cast-world-1' && m.type.startsWith('action.cast.'));
      gm.send(JSON.stringify({
        type: 'action.cast',
        operationId: 'cast-world-1',
        casterTokenId: 'tok-mob',
        actionId: 'shared-bolt',
        targetIds: ['tok-hero'],
      }));
      const wAck = await wCast;
      assert.equal(wAck.type, 'action.cast.ack', JSON.stringify(wAck));
      assert.equal(wAck.resolution.action.name, '世界共享箭');
      assert.equal(wAck.resolution.targets[0].totalDamage, 4);

      // Neither the transient message history nor the sender's bounded
      // transport cache is a ledger. Reconnect against the same disk World.
      const request=async (sender,body)=>{
        const result=receive(sender,m=>m.operationId===body.operationId&&m.type.startsWith(body.type+'.'));
        sender.send(JSON.stringify(body));
        return result;
      };
      const delayed={type:'action.cast',operationId:'cast-world-1',casterTokenId:'tok-mob',
        actionId:'shared-bolt',targetIds:['tok-hero']};
      const foreign=await request(player,delayed);
      assert.equal(foreign.type,'action.cast.denied');
      assert.equal(foreign.resolutionId,undefined);
      await sendWorldOp(gm,'clear-p5',[{type:'chat.clear',payload:{}}]);
      for(const socket of sockets)socket.close();
      await s2.stop();
      s2=await startServer();
      const restored=await connect('gm');
      const current=async()=> (await snapshot(restored)).state.preferences.worldV2.actors
        .find(a=>a.id==='actor-hero').system.runtime.health.current;
      assert.equal(await current(),17);
      const retry=await request(restored,delayed);
      assert.equal(retry.duplicate,true);
      assert.equal(retry.resolutionId,wAck.resolutionId);
      assert.equal(await current(),17);
      const undo=await request(restored,{type:'action.undo',operationId:'undo-after-restart',resolutionId:wAck.resolutionId});
      assert.equal(undo.type,'action.undo.ack',JSON.stringify(undo));
      assert.equal(await current(),21);
      const stale=await request(restored,delayed);
      assert.equal(stale.duplicate,true);
      assert.equal(stale.status,'reverted');
      assert.equal(await current(),21);
      const fresh=await request(restored,{...delayed,operationId:'cast-world-2'});
      assert.equal(fresh.type,'action.cast.ack',JSON.stringify(fresh));
      assert.notEqual(fresh.resolutionId,wAck.resolutionId);
      assert.equal(await current(),17);
    } finally {
      for (const s of sockets) s.close();
      await s2.stop();
    }
  } finally {
    for (const s of sockets) s.close();
    await s1.stop();
    await rm(root, { recursive: true, force: true, maxRetries: 6 });
  }
});
