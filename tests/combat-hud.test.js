import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { normalizePf1eSystem, applyPf1eActorOperation } from '../src/rulesets/pf1e/actor.js';
import { createDefaultInfiniteHorrorActor, applyInfiniteHorrorActorOperation } from '../src/rulesets/infinite-horror/actor.js';
import { isKeyboardShortcutBlocked } from '../src/ui/keyboard-guard.js';
import {
  defaultExtractItemsBySource,
  reorderHudPins,
  clampHudHeight,
  computeHudSnapPosition,
} from '../src/ui/combat-hud.js';
import { actorMacros, runMacro, normalizeHudMacro } from '../src/ui/battle/macros.js';
import { commandModel } from '../src/ui/battle/commands.js';
import { battlePage, initialView } from '../src/ui/battle/pages.js';
import { buildAimConfirmState } from '../src/actions/ui/aim-confirm-state.js';
import { collectHudResources, combatScope, watchCombatScope } from '../src/ui/combat-hud-resources.js';
import { createCombatHud } from '../src/ui/combat-hud.js';
import { renderActionEditorHtml } from '../src/actions/ui/editor-modal.js';
import { renderCastDialogHtml } from '../src/actions/ui/cast-dialog.js';
import { allowsActionUi } from '../src/actions/ui/io.js';
import tide from '../examples/tide/tide-ruleset.js';
import { tideUi } from '../examples/tide/tide-ui.js';

function tideRule(version = '1.0.0', ui = tideUi) {
  const packageFingerprint = String(version[0]).repeat(64);
  const assetBase = `/api/packages/rulesets/tide/${version}/content/${packageFingerprint}/files/`;
  return prepareRuleset({ ...tide, version, ui, metadata: { packageFingerprint, assetBase, resources: { wave: 'assets/wave.svg' } } });
}

test('declared combat options constrain new actions without changing saved definitions or adding default costs', () => {
  const ruleset = tideRule();
  const html = renderActionEditorHtml(null, { ruleset, isNew: true, actorResources: [
    { id: 'water', current: 3, max: 6 }, { id: 'breath', current: 2, max: 3 }, { id: 'other', current: 1, max: 1 },
  ] });
  const select = name => html.match(new RegExp(`<select name="${name}"[^>]*>(.*?)</select>`))[1];
  assert.match(select('costType'), /value="none" selected/);
  assert.doesNotMatch(select('costType'), /spellSlot|ammo/);
  assert.doesNotMatch(html, /name="cost(?:SpellLevel|AmmoName)"/);
  assert.match(select('costResourceId'), /潮能.*气息/);
  assert.doesNotMatch(select('costResourceId'), /other/);
  assert.equal(select('targetingMode'), '<option value="self" selected>自身</option>');
  assert.equal(select('checkKind'), '<option value="none" selected>必中</option>');
  const action = { id: 'old', name: '旧技能', category: 'ability', targeting: { mode: 'line' }, check: { kind: 'attack' } };
  const before = structuredClone(action);
  assert.equal(allowsActionUi(ruleset, action), false);
  assert.match(renderActionEditorHtml(action, { ruleset }), /value="line" selected/);
  assert.deepEqual(action, before);
  const own = { ...action, targeting: { mode: 'self' }, check: { kind: 'none' } };
  assert.equal(allowsActionUi(ruleset, own), true);
  assert.equal(allowsActionUi(ruleset, { ...own, cost: { type: 'spellSlot' } }), false);
  const plain = renderCastDialogHtml({ ruleset, action: own });
  assert.doesNotMatch(plain, /情境预设|猛力攻击|扣除资源/);
  const custom = tideRule('2.0.0', { ...tideUi, hud: { ...tideUi.hud, castPresets: [
    { id: 'wake', label: '顺浪', checkBonus: 2 },
  ] } });
  const options = renderCastDialogHtml({ ruleset: custom, action: own });
  assert.match(options, /value="wake">顺浪/);
  assert.doesNotMatch(options, /猛力攻击|高地/);
});

test('declared combat controls route by token, reset for same IDs in another world and reject stale UI actions', async () => {
  const events = new Map(), nodes = [], writes = [];
  const documentNode = {
    body: { dataset: {}, appendChild(node) { nodes.push(node); } },
    createElement() { return {
      dataset: {}, style: {setProperty(){}}, handlers: {}, setAttribute() {}, remove() {},
      addEventListener(k, cb) { this.handlers[k] = cb; },
      removeEventListener(k) { delete this.handlers[k]; },
    }; },
  };
  const token = { id: 'token', actorId: 'actor', actorLink: false };
  const actor = { id: 'actor', rulesetId: 'tide', ...tide.actor.createDefault() };
  const world = { id: 'alpha', activeSceneId: 'pier', ruleset: { id: 'tide', version: '1.0.0' } };
  let role = 'gm', connected=true, control=true;
  const api = {
    ruleset: tideRule(),
    getState: () => ({ preferences: { worldV2: world } }),
    on(name, fn) { events.set(name, fn); return () => events.delete(name); },
    selection: { getPrimaryTokenId: () => token.id },
    multiplayer: { getStatus: () => ({ connected, retainsServerState:true, session: { role } }), canControlToken: () => control },
    tokens: { getActiveSceneId: () => world.activeSceneId, resolveActor: () => ({ token, actor }) },
    world: { async performOperations(ops) {
      writes.push(ops);
      assert.equal(tide.actor.applyRuntimeOperation(actor, ops[0].payload.operation).changed, true);
    } },
  };
  const keys=new Map();
  const win={innerWidth:1400,innerHeight:900,addEventListener:(type,fn)=>keys.set(type,fn),removeEventListener:type=>keys.delete(type)};
  const hud = createCombatHud(api, { documentNode,windowNode:win });
  const root = nodes[0];
  const click = async (dataset,tile,bar) => {
    const control={dataset,closest:key=>key==='[data-bd-row]'?tile:key==='[data-bd-pool]'?bar:null};
    root.handlers.click({ target: { closest: key => key==='button'?control:null }, preventDefault() {} });
    await Promise.resolve();
  };
  const act = id => {
    const tile=[...root.innerHTML.matchAll(/data-bd-row="(\d+)" data-ref="command:([^"]+)"/g)].find(a=>a[2]===id);
    assert.ok(tile,'missing command '+id);
    return click({bdUse:tile[1]},{dataset:{bdRow:tile[1],ref:'command:'+id}});
  };
  assert.match(root.innerHTML,/class="bd-shell"/);
  assert.equal(keys.get('keydown') instanceof Function,true);
  let shortcuts=0;
  root.querySelector=selector=>selector==='[data-bd-row="0"] .bd-use'?{click:()=>shortcuts++}:null;
  const press=event=>keys.get('keydown')({key:'1',preventDefault(){},...event});
  press({target:{tagName:'INPUT'}});
  press({ctrlKey:true});
  press({isComposing:true});
  press({repeat:true});
  assert.equal(shortcuts,0);
  press({});
  assert.equal(shortcuts,1);
  assert.match(root.innerHTML, /data-rc-shortcut="skill:surge"/);
  assert.match(root.innerHTML, /data-rc-shortcut="passive:current"/);
  assert.match(root.innerHTML, /潮能[\s\S]*6 \/ 6[\s\S]*气息[\s\S]*3 \/ 3/);
  assert.ok(root.innerHTML.includes(api.ruleset.metadata.assetBase + 'assets/wave.svg'));
  assert.doesNotMatch(root.innerHTML, /生命|徒手|法术位|弹药|data-bd-macro|data-hud-tab="__pins"/);
  await act('skill:surge');
  assert.deepEqual(actor.system.resources, { water: 4, breath: 3 });
  assert.deepEqual(writes[0], [{ type: 'actor.runtime.perform', payload: {
    sceneId: 'pier', tokenId: 'token', actorId: 'actor', operation: { type: 'skill.use', skillId: 'surge' },
  } }]);
  await click({bdStep:'-1'},null,{dataset:{bdPool:'resource:breath'}});
  assert.deepEqual(actor.system.resources, { water: 4, breath: 2 });
  await act('form:deep');
  assert.equal(actor.system.form, 'deep');
  await click({hudTab:'stances'});
  assert.equal(hud.getState().activeMenuId, 'stances');
  const oldBase = api.ruleset.metadata.assetBase;
  world.id = 'beta';
  world.ruleset.version = '2.0.0';
  await click({bdUse:'0'},{dataset:{bdRow:'0',ref:'command:skill:surge'}});
  assert.equal(root.hidden, true);
  assert.equal(root.innerHTML, '');
  assert.equal(combatScope(api), null);
  api.ruleset = tideRule('2.0.0');
  events.get('world:change')();
  assert.equal(hud.getState().activeMenuId, null);
  assert.ok(root.innerHTML.includes(api.ruleset.metadata.assetBase));
  assert.ok(!root.innerHTML.includes(oldBase));
  role = 'player';
  events.get('multiplayer:capabilities')();
  await act('skill:surge');
  assert.equal(writes.length, 3);
  assert.match(root.innerHTML, /data-rc-shortcut="skill:surge"/);
  control=false;
  await click({bdStep:'-1'},null,{dataset:{bdPool:'resource:breath'}});
  assert.equal(root.hidden,true);
  control=true;
  connected=false;
  events.get('multiplayer:capabilities')();
  assert.equal(root.hidden,true);
  assert.equal(writes.length,3);
  connected=true;
  events.get('multiplayer:capabilities')();
  assert.equal(root.hidden,false);
  const staleRender = hud.render;
  hud.destroy();
  assert.equal(events.size, 0);
  assert.equal(keys.size, 0);
  assert.equal(Object.keys(root.handlers).length, 0);
  staleRender();
  assert.equal(documentNode.body.dataset.combatHudActive, undefined);
});

test('aim and editor scopes ignore unrelated changes and close after a package fingerprint changes', () => {
  const callbacks = new Map();
  const api = { ruleset: tideRule(), on(name, fn) { callbacks.set(name, fn); return () => callbacks.delete(name); } };
  let closed = 0;
  const stop = watchCombatScope(api, () => { closed++; stop(); });
  callbacks.get('world:change')();
  assert.equal(closed, 0);
  api.ruleset = { ...api.ruleset, metadata: { packageFingerprint: '7'.repeat(64) } };
  callbacks.get('state:import')();
  assert.equal(closed, 1);
  assert.equal(callbacks.size, 0);
});

test('HUD categories use the active ruleset, prioritize spells over attack type and distinguish items from casts', () => {
  const hud = pf1eRuleset.ui.hud;
  const actor = { system: {
    actions: [
      { id: 'a', category: 'attack', check: { attackType: 'melee' } },
      { id: 'b', category: 'attack', check: { attackType: 'ranged' } },
      { id: 'c', category: 'spell', check: { kind: 'attack', attackType: 'ranged_touch' } },
      { id: 'd', category: 'ability' },
    ],
    inventory: [{ id: 'b', usable: true }, { id: 'rope' }],
    features: [{ id: 'passive' }],
  } };
  const derived = {
    checks: { skills: [{ id: 's', name: '侦察', total: -1 }] },
    spellcasting: { spellSlots: [{ level: 1, current: 0, max: 3 }, { level: 2, current: 0, max: 0 }] },
    resources: [{ name: '气池', current: 1, max: 2 }, { name: '自订', custom: true, current: 1, max: 2 }],
  };
  const groups = defaultExtractItemsBySource(actor, derived, hud.commandMenus);
  assert.deepEqual(groups.melee.map(a => a.id), ['a']);
  assert.deepEqual(groups.ranged.map(a => a.id), ['b']);
  assert.deepEqual(groups.spells.map(a => a.id), ['c']);
  assert.deepEqual(groups.features.map(a => a.id), ['d', 'skill:s', 'feature:passive']);
  assert.equal(groups.features[1].hudRoll, '1d20-1');
  assert.deepEqual(groups.items.map(a => a.id), ['item:b']);
  assert.deepEqual(collectHudResources(derived, hud), [{ label: '1环', current: 0, max: 3 }, { label: '气池', current: 1, max: 2 }]);
  assert.deepEqual(collectHudResources(derived, infiniteHorrorRuleset.ui.hud), []);
});

test('pin, unpin, and drag sorting preserve order without duplicating entries or displacing the primary weapon', () => {
  const itemsBySource = { actions: [{ id: 'sword' }, { id: 'bow' }, { id: 'spell' }] };
  const pins = reorderHudPins(['spell'], 'bow');
  assert.deepEqual(pins, ['bow', 'spell']);
  assert.deepEqual(reorderHudPins(pins, 'spell'), ['bow']);
  const sorted = reorderHudPins(pins, 'bow', 'spell');
  assert.deepEqual(sorted, ['spell', 'bow']);
  const primary=itemsBySource.actions[0];
  const actor={system:{hudPins:['missing',...sorted]}};
  const model=commandModel({actor,derived:{}},{ui:{hud:{}}},{groups:itemsBySource,primary,macros:[],menus:[]});
  assert.deepEqual(model.menus[0].rows.map(row=>row.actionId), ['sword','spell','bow']);
  assert.deepEqual(model.pinned.map(row=>row.actionId),sorted);
});

test('ruleset.ui.hud normalizes safely with fallback defaults', () => {
  const emptyPrepared = prepareRuleset({ id: 'empty-test', title: 'Empty Test', version: '1.0.0', apiVersion: 1 });
  assert.deepEqual(emptyPrepared.ui.hud.leftBadges, []);
  assert.ok(emptyPrepared.ui.hud.primaryResources.length >= 1);
  assert.ok(emptyPrepared.ui.hud.commandMenus.length >= 1);

  assert.equal(pf1eRuleset.ui.hud.leftBadges.length, 3);
  assert.deepEqual(pf1eRuleset.ui.hud.leftBadges.map(b => b.label), ['AC', '先攻', '速度']);
  assert.equal(pf1eRuleset.ui.hud.commandMenus.length, 4);

  assert.equal(infiniteHorrorRuleset.ui.hud.leftBadges.length, 3);
  assert.deepEqual(infiniteHorrorRuleset.ui.hud.leftBadges.map(b => b.label), ['防御', '先攻', '移速']);
  assert.equal(infiniteHorrorRuleset.ui.hud.commandMenus.length, 3);
});

test('customResources CRUD, clamping, and hudPins work across both rulesets without breaking legacy actors', () => {
  const pfNorm = {
    name: 'Legacy Hero',
    system: normalizePf1eSystem({
      identity: { level: 1, name: 'Legacy Hero' },
      attributes: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
    }),
  };
  assert.deepEqual(pfNorm.system.runtime.customResources, []);
  assert.equal(pfNorm.system.hudPins, undefined);

  const upserted = applyPf1eActorOperation(pfNorm, {
    type: 'resource.customUpsert',
    resourceId: 'ki',
    name: '气池',
    max: 5,
    current: 9,
    color: '#0ea5e9',
    effect: 'energy',
    showInHud: true,
  });
  assert.equal(upserted.changed, true);
  assert.equal(upserted.value.current, 5);
  assert.equal(upserted.value.effect, 'energy');

  const deltaDown = applyPf1eActorOperation(pfNorm, {
    type: 'resource.customDelta',
    resourceId: 'ki',
    amount: -10,
  });
  assert.equal(deltaDown.value, 0);

  const deltaUp = applyPf1eActorOperation(pfNorm, {
    type: 'resource.customDelta',
    resourceId: 'ki',
    amount: 3,
  });
  assert.equal(deltaUp.value, 3);

  const pins = applyPf1eActorOperation(pfNorm, {
    type: 'hud.setPins',
    pins: Array.from({ length: 14 }, (_, i) => `act-${i}`),
  });
  assert.equal(pins.changed, true);
  assert.equal(pins.value.length, 10);

  const removed = applyPf1eActorOperation(pfNorm, {
    type: 'resource.customRemove',
    resourceId: 'ki',
  });
  assert.equal(removed.changed, true);
  assert.equal(pfNorm.system.runtime.customResources.length, 0);

  const ihNorm = createDefaultInfiniteHorrorActor({ name: 'Survivor' });
  const ihRes = applyInfiniteHorrorActorOperation(ihNorm, {
    type: 'resource.customUpsert',
    resourceId: 'spiral',
    name: '螺旋力',
    max: 6,
    current: 4,
    color: '#f97316',
    effect: 'flame',
  });
  assert.equal(ihRes.changed, true);
  assert.equal(ihRes.value.color, '#f97316');
});

test('keyboard-guard blocks editable elements, keyboard traps, and modifier combos', () => {
  assert.equal(isKeyboardShortcutBlocked({ target: { tagName: 'INPUT' } }, {}), true);
  assert.equal(isKeyboardShortcutBlocked({ target: { tagName: 'TEXTAREA' } }, {}), true);
  assert.equal(isKeyboardShortcutBlocked({ target: { tagName: 'SELECT' } }, {}), true);
  assert.equal(isKeyboardShortcutBlocked({ target: { isContentEditable: true } }, {}), true);
  assert.equal(isKeyboardShortcutBlocked({ target: { closest: sel => sel.includes('data-keyboard-trap') ? {} : null } }, {}), true);
  assert.equal(isKeyboardShortcutBlocked({ ctrlKey: true, target: { tagName: 'DIV' } }, {}), true);
  assert.equal(isKeyboardShortcutBlocked({ metaKey: true, target: { tagName: 'DIV' } }, {}), true);
  assert.equal(isKeyboardShortcutBlocked({ altKey: true, target: { tagName: 'DIV' } }, {}), true);
  assert.equal(isKeyboardShortcutBlocked({ target: { tagName: 'DIV', getAttribute: () => null, closest: () => null } }, { activeElement: null }), false);
});

test('declarative packages use the searchable, paginated battle deck without losing menu items or macros', () => {
  const actor={system:{hudPins:['a-5','a-2']}};
  const actions=Array.from({length:13},(_,i)=>({id:'a-'+(i+1),name:'动作 '+(i+1)}));
  const macros=[{label:'察觉检定',type:'roll',payload:'1d20+7 察觉'},null,{label:'喊话',type:'chat',payload:'准备迎敌！'}];
  const menus=[{id:'weapons',label:'武器',source:'actions'}];
  const ruleset={ui:{hud:{commandMenus:menus,leftBadges:[{label:'防御',path:'summary.ac'},{label:'体力',path:'summary.missing'}]}}};
  const m=commandModel({actor,derived:{summary:{ac:18}}},ruleset,{groups:{actions},macros,menus});
  const page=(tab,page=0,query='')=>battlePage({ruleset},m,{...initialView(),tab,page,query},8);
  const home=page('__all');
  assert.deepEqual(home.visible.slice(0,2).map(r=>r.actionId),['a-5','a-2']);
  assert.equal(home.pages,2);
  assert.equal(page('weapons').visible[0].actionId,'a-1');
  assert.equal(page('weapons',1).visible.length,5);
  assert.equal(page('weapons',0,'动作 12').visible[0].actionId,'a-12');
  assert.deepEqual(page('__macros').visible.map(r=>r.index),[0,2]);
  assert.deepEqual(m.badges.map(b=>b.value),['18','—']);
});

test('HUD macros normalize legacy fields, delegate rolls and only announce a successful resource change', async () => {
  assert.equal(normalizeHudMacro(null), null);
  assert.equal(normalizeHudMacro({ label: '', type: 'roll', payload: '' }), null);
  const rollMacro = normalizeHudMacro({ label: '火球', type: 'roll', payload: '2d6+3', tone: 'fire' }, 0);
  assert.equal(rollMacro.type, 'roll');
  assert.equal(rollMacro.tone, 'fire');
  const resMacro = normalizeHudMacro({ label: '圣疗', type: 'resource', resourceId: 'lay-on-hands', delta: -1 }, 1);
  assert.equal(resMacro.type, 'resource');
  assert.equal(resMacro.resourceId, 'lay-on-hands');
  assert.equal(resMacro.delta, -1);

  const ctx={scope:'world',tokenId:'t',token:{id:'t'},actor:{id:'a',name:'青',system:{runtime:{customResources:[{id:'ki'}]}}}};
  const saved=Array(8).fill(null);
  saved[7]={name:'旧宏',formula:'2d6+3 伤害'};
  const win={localStorage:{getItem:key=>key==='rpgmap.hudMacros.v1:'+JSON.stringify(['world','a','t'])?JSON.stringify(saved):null}};
  assert.deepEqual(actorMacros({...ctx,scope:'other'},win),[]);
  const macro=actorMacros(ctx,win)[7];
  const rolls=[],chat=[];
  const api={dice:{roll:spec=>rolls.push(spec)},chat:{message:text=>chat.push(text)}};
  await runMacro(api,ctx,macro);
  assert.equal(rolls[0].expression,'2d6+3');
  assert.equal(rolls[0].mode,'raw');
  assert.equal(rolls[0].label,'青 · 伤害');
  assert.equal(rolls[0].actorId,'a');
  assert.equal(rolls[0].tokenId,'t');
  await assert.rejects(runMacro(api,ctx,{...macro,payload:'invalid'}));
  assert.equal(rolls.length,1);
  const spend={type:'resource',resourceId:'ki',delta:-1,note:'已消耗'};
  await runMacro(api,ctx,spend,()=>false);
  assert.equal(chat.length,0);
  await runMacro(api,ctx,spend,(_,op)=>op.type==='resource.customDelta' && op.amount===-1);
  assert.deepEqual(chat,['青：已消耗']);
  ctx.actor.system.hudMacros=[];
  assert.deepEqual(actorMacros(ctx,win),[]);
});

test('combat HUD height stays within the original user preference bounds',()=>{
  assert.equal(clampHudHeight(100), 180);
  assert.equal(clampHudHeight(260), 260);
  assert.equal(clampHudHeight(900), 420);
  assert.equal(clampHudHeight(NaN), 200);
});

test('targeting confirm state summarizes locked targets and disables invalid out-of-range casts', () => {
  const selfState = buildAimConfirmState({ action: { name: '自我治疗' }, mode: 'self' });
  assert.equal(selfState.canConfirm, true);
  assert.equal(selfState.confirmLabel, '确认释放（Enter）');

  const emptySingle = buildAimConfirmState({ action: { name: '猛击' }, mode: 'single', selectedTargets: [], rangeText: '5 ft' });
  assert.equal(emptySingle.canConfirm, false);

  const validSingle = buildAimConfirmState({ action: { name: '猛击' }, mode: 'single', selectedTargets: [{ id: 't1', name: '哥布林', inRange: true }], rangeText: '5 ft' });
  assert.equal(validSingle.canConfirm, true);
  assert.match(validSingle.summary, /哥布林/);

  const invalidSingle = buildAimConfirmState({ action: { name: '猛击' }, mode: 'single', selectedTargets: [{ id: 't1', name: '哥布林', inRange: false }], rangeText: '5 ft' });
  assert.equal(invalidSingle.canConfirm, false);
  assert.equal(invalidSingle.invalid, true);
  assert.match(invalidSingle.summary, /超出射程/);
});

test('computeHudSnapPosition centers on visible map rect, snaps within threshold, and clamps custom drag', () => {
  const mapRect = { left: 60, top: 0, width: 900, height: 720 };
  const centered = computeHudSnapPosition({ width: 600, height: 160, mapRect, viewportWidth: 1280, viewportHeight: 720 });
  assert.equal(centered.snap, 'bottom-center');
  assert.equal(centered.x, 210);
  assert.equal(centered.y, 548);

  const snappedRight = computeHudSnapPosition({ x: 342, y: 540, width: 600, height: 160, mapRect, viewportWidth: 1280, viewportHeight: 720, threshold: 24 });
  assert.equal(snappedRight.snap, 'bottom-right');
  assert.equal(snappedRight.x, 348);
  assert.equal(snappedRight.y, 548);

  const snappedTop = computeHudSnapPosition({ x: 205, y: 65, width: 600, height: 160, mapRect, viewportWidth: 1280, viewportHeight: 720, threshold: 24 });
  assert.equal(snappedTop.snap, 'top-center');
  assert.equal(snappedTop.y, 58);

  const customClamped = computeHudSnapPosition({ x: -100, y: 260, width: 600, height: 160, mapRect, viewportWidth: 1280, viewportHeight: 720, threshold: 24 });
  assert.equal(customClamped.snap, null);
  assert.equal(customClamped.x, 6);
  assert.equal(customClamped.y, 260);
});
