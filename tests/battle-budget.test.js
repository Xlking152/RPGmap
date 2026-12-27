import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultActor, deriveActorDocument } from '../src/actor/model.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset as horror } from '../src/rulesets/infinite-horror/index.js';
import { battleModel } from '../src/ui/battle/model.js';
import { battlePage, initialView, pageSize } from '../src/ui/battle/pages.js';
import { renderDeck } from '../src/ui/battle/view.js';

function fixture({ ruleset = pf, active = true, enrolled = true, gm = false, unit = 'm' } = {}) {
  const actor = createDefaultActor({ ruleset, id: 'hero', name: '雨晴' });
  const token = { id: 'guard', actorId: actor.id, placement: 'map', x: 2, y: 3, actorLink: true, effects: [] };
  const ctx = {
    actor, token, tokenId: token.id, gm,
    derived: deriveActorDocument(actor, { ruleset, includeStandardSkills: true }),
  };
  const state = { preferences: {
    worldV2: {
      id: 'test', settings: {}, activeSceneId: 'arena', ruleset: { id: ruleset.id, version: ruleset.version },
      actors: [actor], statusDefinitions: [], scenes: [{ id: 'arena', tokens: [token] }],
    },
    combatSystem: { combat: active ? {
      id: 'encounter', state: 'active', round: 2, turnIndex: 0,
      combatants: [{ id: 'c', tokenId: enrolled ? token.id : 'other' }],
    } : null },
  } };
  const api = { ruleset, getState: () => state, mapPackage: { metersPerUnit: 1 }, measurement: { getUnit: () => unit } };
  const model = battleModel(ctx, api, { groups: {}, primary: ruleset === pf && pf.actions.presets[0] });
  function html(width = 1000, settings = false) {
    const view = { ...initialView(), settings };
    return renderDeck(api, ctx, model, view, battlePage(api, model, view, pageSize(width)), false);
  }
  return { html, model, ctx, api };
}

test('checking a shortcut refreshes its entries without deriving the movement strip again', () => {
  const { model, ctx, api } = fixture();
  let calls = 0;
  const movement = { ...pf.movement, describe(...args) { calls++; return pf.movement.describe(...args); } };
  const fresh = { ...api, ruleset: { ...pf, movement } };
  const options = { groups: {}, primary: pf.actions.presets[0] };
  const entries = battleModel(ctx, fresh, { ...options, includeBudget: false });
  assert.deepEqual([...entries.byRef.keys()], [...model.byRef.keys()]);
  assert.equal(entries.budget, null);
  assert.equal(calls, 0);
  assert.deepEqual(battleModel(ctx, fresh, options).budget, model.budget);
  assert.equal(calls, 1);
});

test('active combatant receives all four action counts alongside remaining travel without replacing the tray', () => {
  const { html, model } = fixture();
  assert.ok(model.budget);
  const result = html();
  for (const key of ['标准', '移动', '迅捷', '直觉']) assert.match(result, new RegExp(key + '<i>[01]</i>'));
  assert.match(result, /还可移动 [\d.]+ m/);
  assert.equal((result.match(/data-action-left=/g) || []).length, 4);
  assert.match(result, /bd-economy[\s\S]*<\/aside>[\s\S]*bd-tray[\s\S]*data-hud-action-id/);
});

test('budget uses the active world unit, communicates spent actions and preserves all tabs even on narrow screens', () => {
  const { html, model } = fixture({ unit: 'ft' });
  Object.assign(model.budget, { remainingMeters: 4.5, spentMeters: 4.5, speedMeters: 9,
    swift: 0, reaction: 0, reactionReserved: true, swiftConversion: false });
  const result = html(250);
  assert.match(result, /还可移动 15 ft · 已移动 15 ft · 速度 30 ft/);
  assert.match(result, /迅捷动作已由直觉动作占用/);
  assert.match(result, /直觉<i>0<\/i>/);
  assert.equal((result.match(/data-hud-tab=/g) || []).length, 4);
  assert.equal((result.match(/data-bd-custom=/g) || []).length, 4);
});

test('out of combat, nonparticipants and other rule systems keep the original stats', () => {
  for (const options of [{ active: false }, { enrolled: false }, { ruleset: horror }]) {
    const { html, model } = fixture(options);
    assert.equal(model.budget, null);
    assert.doesNotMatch(html(), /bd-economy|bd-stride|data-action-left/);
  }
});

test('only the GM sees the reaction card editor alongside the resource bar editor', () => {
  for (const gm of [true, false]) {
    const { html } = fixture({ gm });
    assert.match(html(320, true), /data-bd-bars/);
    assert.equal(html(320, true).includes('data-bd-reactions'), gm);
    assert.doesNotMatch(html(), /data-bd-reactions/);
  }
});
