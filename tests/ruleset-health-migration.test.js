import assert from 'node:assert/strict';
import test from 'node:test';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import { normalizeWorldV2 } from '../src/world/model.js';
import { normalizeActorDocument, performActorOperation } from '../src/actor/model.js';
import { resolveTokenActorDocuments } from '../src/token/actor.js';
import { applySheetHealthAction, renderActorHealthPanel } from '../src/health/sheet-extension.js';
import { actionHealthTypes } from '../src/actions/health-types.js';
import { renderActionEditorHtml } from '../src/actions/ui/editor-modal.js';
import { summarizeActionCard, parseActionsImportJson, serializeActionsJson } from '../src/actions/ui/io.js';

const wounds = { bashing: 2, lethal: 3, aggravated: 1 };
const extension = { module: 'other', flags: [true, false] };
const oldTrack = { mode: 'wound-track', wounds, extension };
const foreign = /B\s*\/\s*L\s*\/\s*A|冲击 B|严重 L|恶性 A|伤势槽|value="[BLA]"|wound-track|set-wounds/;
const copy = data => JSON.parse(JSON.stringify(data));
const pfActor = () => pf.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'wizard' });
const ihActor = () => normalizeActorDocument({ id: 'ih', type: 'pc', ...ih.actor.createFromImport({
  identity: { name: '测试角色' }, resources: { hp: 20 }, source: { type: 'xlsx' },
}) }, {ruleset: ih});

function liveSheet(ruleset, actor) {
  const token = { id: 't', actorId: actor.id, actorLink: true };
  const changes = [];
  const api = { ruleset, tokens: { get: () => token, resolveActor: () => ({actor, token}) },
    health: { applyDamageToTokenIds: (ids, values) => changes.push([ids, values]) } };
  const subject = { actorId: actor.id, tokenId: token.id, sheet: { dataset: { sheetInteractionMode: 'play' } } };
  return { api, subject, changes, panel: () => renderActorHealthPanel(api, actor, subject) };
}

test('old worlds retain PF1e HP on actors and detached tokens, reload idempotently and can be rolled back from the untouched copy', () => {
  const actor = pfActor();
  actor.system.runtime.health = { ...oldTrack, current: -3, maxOverride: 24, temp: 5, nonlethal: 2, stabilizedAt: -3 };
  const delta = (id, health) => ({ id, actorId: actor.id, actorLink: false, actorDelta: { system: { runtime: {health} } } });
  const fixture = { id:'old', actors:[actor], activeSceneId:'s', scenes:[{ id:'s', mapId:'map', tokens:[
    { id: 'linked', actorId: actor.id, actorLink: true },
    delta('zero', { ...oldTrack, current: 0, maxOverride: 19, temp: 2, nonlethal: 4 }),
    delta('track', oldTrack),
    delta('simple', { mode:'simple', simpleCurrent: 9 }),
  ] }] };
  const backup = JSON.stringify(fixture);
  let world = fixture;
  for (let i = 0; i < 5; i++) {
    world = normalizeWorldV2(copy(world), { ruleset: pf });
    const [base] = world.actors;
    const tokens = world.scenes[0].tokens;
    const all = tokens.map(t => resolveTokenActorDocuments(base, t, { ruleset: pf }).actor.system.runtime.health);
    assert.deepEqual(base.system.runtime.health, { mode:'hp', extension, current:-3, maxOverride:24, temp:5, nonlethal:2, stabilizedAt:-3 });
    assert.deepEqual(all.map(h => h.current), [-3, 0, 16, 9]);
    assert.deepEqual([all[1].temp, all[1].nonlethal, all[1].maxOverride], [2,4,19]);
    for (const h of [...all, ...tokens.slice(1).map(t => t.actorDelta.system.runtime.health)]) {
      assert.equal(h.mode, 'hp');
      if (h.current !== 9) assert.deepEqual(h.extension, extension);
      assert.ok(!('wounds' in h || 'simpleCurrent' in h));
    }
    assert.equal(tokens[0].actorDelta, null);
  }
  assert.equal(JSON.stringify(fixture), backup);
  assert.deepEqual(JSON.parse(backup).scenes[0].tokens[2].actorDelta.system.runtime.health, oldTrack);
});

test('old PF1e HP imports prefer an explicit runtime over static values, including zero and negative values', () => {
  for (const current of [0, -4, 7]) {
    const {system} = pf.actor.createFromImport({health:{ max:20, current, temp:3, nonlethal:2 }});
    assert.deepEqual(system.health, {max:20});
    assert.deepEqual(system.runtime.health, {mode:'hp', maxOverride:null, current, temp:3, nonlethal:2});
    const override = pf.actor.createFromImport({health:{max:20,current:10},runtime:{health:{current}}});
    assert.equal(override.system.runtime.health.current,current);
    const legacy = pf.actor.createFromImport({health:{max:20,current:8},runtime:{health:{simpleCurrent:String(current)}}});
    assert.equal(legacy.system.runtime.health.current,current);
  }
  for (const missing of [null, '', ' ', 'unknown', false]) {
    const fallback = pf.actor.createFromImport({health:{max:20,current:8},runtime:{health:{current:missing}}});
    assert.equal(fallback.system.runtime.health.current,8);
  }
});

test('PF1e sheet uses native controls for actor, instance and template, shows signed HP and rejects stale selections', async () => {
  const actor = pfActor();
  actor.system.runtime.health = { ...oldTrack, current:-3, temp:2, nonlethal:1 };
  const { api, subject, panel, changes } = liveSheet(pf, actor);
  const html = panel();
  assert.match(html, /当前 HP <strong>-3<\/strong>/);
  assert.match(html, /data-health-field-id="temp"/);
  assert.match(html, /data-health-field-id="nonlethal"/);
  assert.match(html, /value="lethal"/);
  assert.match(html, /给予临时 HP/);
  for (const view of [html, renderActorHealthPanel(api, actor), renderActorHealthPanel(api, {...actor, type:'monster'})]) {
    assert.doesNotMatch(view, foreign);
    assert.doesNotMatch(view, /data-health-mode|默认生命规则|仅影响新建棋子/);
  }
  await assert.rejects(applySheetHealthAction(api, subject, 'damage', {type:'A',amount:3}), /当前规则/);
  await applySheetHealthAction(api, subject, 'damage', {type:'nonlethal',amount:3});
  assert.deepEqual(changes, [[['t'], {type:'nonlethal',amount:3}]]);
});

test('Infinite Horror preserves B/L/A across reload and unchanged mode switches without retaining PF-only fields', () => {
  const actor = ihActor();
  actor.system.runtime.health = { ...oldTrack, temp:7, nonlethal:9, stabilizedAt:-2 };
  const restored = normalizeActorDocument(copy(actor),{ruleset:ih});
  const { panel } = liveSheet(ih, restored);
  const html = panel();
  assert.match(html, /data-health-mode/);
  assert.match(html, /2B · 3L · 1A/);
  assert.doesNotMatch(html, /非致命|临时 HP|PF1e/);
  const switchMode = mode => performActorOperation(restored, { type:'health.set-mode', mode }, {ruleset:ih});
  assert.equal(switchMode('hp').changed,false);
  assert.equal(switchMode('wound-track').changed,false);
  assert.equal(switchMode('simple').changed,true);
  assert.equal(restored.system.runtime.health.current,14);
  assert.equal(switchMode('wound-track').changed,true);
  assert.deepEqual(restored.system.runtime.health, {...oldTrack,maxOverride:null});
  assert.equal(panel(),html);
});

test('one old action file can be edited with the correct damage, conditional damage and healing terms in either ruleset', () => {
  const raw = { id:'example', name:'试验', category:'ability', check:{kind:'none'}, targeting:{mode:'single'},
    effects:{damage:[{formula:'2',woundType:'B'}],healing:{formula:'1',woundType:'L'},
      conditionalEffects:[{label:'额外',whenTargetHasStatus:['burning'],extraDamage:[{formula:'3',woundType:'A'}]}]} };
  const [action] = parseActionsImportJson(serializeActionsJson([raw])).actions;
  const before = copy(action);
  const html = renderActionEditorHtml(action,{ruleset:pf});
  assert.doesNotMatch(html,foreign);
  for (const [control,value] of [['data-damage-kind','nonlethal'],['data-conditional-kind','lethal'],['name="healingKind"','hp']]) {
    const select = [...html.matchAll(/<select [^>]*>[\s\S]*?<\/select>/g)].find(m=>m[0].includes(control));
    assert.ok(select,control);
    assert.ok(select[0].includes(`value="${value}" selected`),select[0]);
  }
  const pfText = summarizeActionCard(action, 'ft', pf).effectSummary;
  assert.match(pfText,/非致命/);
  assert.doesNotMatch(pfText,foreign);
  const ihText = summarizeActionCard(action, 'm', ih).effectSummary;
  assert.match(ihText,/冲击 B/);
  assert.match(ihText,/严重 L/);
  const other = renderActionEditorHtml(action,{ruleset:ih});
  for (const label of ['冲击 B','严重 L','恶性 A']) assert.equal(other.split(label).length-1,3);
  assert.doesNotMatch(other, /非致命|致命伤害/);
  assert.deepEqual(action,before);
  for (const op of ['damage','healing']) {
    for (const r of [pf, ih]) {
      const ref = actionHealthTypes(r, op);
      for (const {id} of ref.types) assert.equal(ref.native(ref.code(id)),id);
    }
  }
  const otherPackage = renderActionEditorHtml(action,{ruleset:{ id:'other' }});
  assert.doesNotMatch(otherPackage,/冲击 B|严重 L|恶性 A|非致命|<select data-damage-kind/);
  assert.match(otherPackage, /type="hidden" data-damage-kind value="B"/);
});
