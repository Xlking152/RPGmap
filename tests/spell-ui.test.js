import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import spells from '../packs/pf1e/spells.json' with { type: 'json' };
import { spellGlyph } from '../src/ui/spell-glyphs.js';
import { renderIconBadge } from '../src/ui/icon-badge.js';
import { renderActorActionsTab } from '../src/actions/ui/sheet-panel.js';
import { actionCardHtml } from '../src/chat/controller.js';
import { spellAutomation } from '../src/actions/spell-cast.js';
import { spellControls, spellPayload } from '../src/actions/ui/spell-aim.js';

test('every bundled spell has an accessible, distinct glyph at both sheet and hotbar sizes', () => {
  const source = readFileSync(new URL('../src/ui/spell-glyphs.svg', import.meta.url), 'utf8');
  const symbols = [...source.matchAll(/<symbol id="(spell-\d+)"[^>]*>([\s\S]*?)<\/symbol>/g)];
  assert.equal(symbols.length, 51);
  assert.equal(new Set(symbols.map(row => row[1])).size, 51);
  assert.equal(new Set(symbols.map(row => row[2].match(/<g[^>]*>([\s\S]+)<\/g>/)[1])).size, 51);
  const paths = new Set();
  const ids = new Set();
  for (const item of spells.items) {
    const html = spellGlyph(item);
    const label = item.name.replace(/（\d环）$/, '');
    assert.ok(html.includes('aria-label="' + label + '"'));
    const id = html.match(/#(spell-\d+)"/)[1];
    const symbol = symbols.find(s => s[1] === id)[2];
    assert.ok(symbol.includes('<title>' + label + '</title>'));
    paths.add(symbol.match(/<g[^>]*>([\s\S]+)<\/g>/)[1]);
    ids.add(id);
    for (const size of [18, 36]) assert.ok(renderIconBadge(item, { size }).includes('#' + id + '"'));
  }
  assert.equal(paths.size, 35);
  assert.equal(ids.size, 35);
  assert.equal(spellGlyph({ id: 'custom', name: '未知法术', category: 'spell' }), '');
  assert.equal(spellGlyph({ id: 'custom', name: '火球术', category: 'item' }), '');
});

function session() {
  return {
    casterToken: { id: 'wizard' }, action: { ...spells.items[4], terrain: { enabled: true } },
    spell: { sceneId: 'room', areaId: 'a', terrainEnabled: true, hits: ['one', 'two'], excluded: new Set(['one']) },
    targetPoint: { x: 20, y: 30 }, headingDeg: 100, locked: true, allyOverridden: true,
  };
}

test('quick cast sends only spell ID, aim geometry and authorized GM choices', () => {
  const active = session();
  assert.deepEqual(spellPayload(active, false, true), {
    sceneId: 'room', casterTokenId: 'wizard', spellId: 'pf1e-burning-hands',
    targetPoint: active.targetPoint, headingDeg: 100,
  });
  assert.deepEqual(spellPayload(active, true, true), {
    sceneId: 'room', casterTokenId: 'wizard', spellId: 'pf1e-burning-hands',
    areaId: 'a', terrainEnabled: true, targetIds: ['two'], includeAllies: active.action.targeting.includeAllies,
  });
  assert.equal('targetIds' in spellPayload(active, true), false);
  active.spell.excluded.add('two');
  assert.throws(() => spellPayload(active, true, true), /保留一个目标/);
  active.action = spells.items[0];
  active.selectedTargetIds = new Set(['one']);
  assert.deepEqual(spellPayload(active, false, true).targetIds, ['one']);
});

test('area controls gate terrain, GM notes, saved templates and exclusions by role and remaining slots', () => {
  const active = session();
  const preview = {
    gm: true, mode: 'assisted', gmNotes: ['裁定 <判定>'], templates: [{ id: 'a', name: '陷阱' }],
    hitTokens: [{ id: 'one', name: '甲' }, { id: 'two', name: '<乙>' }],
    resource: { spellLevel: 1, current: 1, max: 4, amount: 1, sufficient: true },
  };
  const controls = () => spellControls({}, active, preview, { canConfirm: true }, '友伤开关');
  const html = controls();
  assert.match(html, /裁定 &lt;判定&gt;/);
  assert.match(html, /已圈选 1 名/);
  assert.match(html, /data-spell-target="one" aria-pressed="false"/);
  assert.match(html, /data-spell-target="two" aria-pressed="true">&lt;乙&gt;/);
  assert.match(html, /data-spell-terrain/);
  assert.match(html, /value="a" selected/);
  assert.doesNotMatch(html, /data-aim-confirm="true" disabled/);
  preview.resource.sufficient = false;
  assert.match(controls(), /data-aim-confirm="true" disabled/);
  preview.gm = false;
  assert.doesNotMatch(controls(), /友伤开关|data-spell-(area|terrain|target)|陷阱|判定/);
});

test('sheets give aim guidance, and the GM alone sees adjudication notes and undo controls', () => {
  const action = spells.items[3];
  const actor = { system: { actions: [action] } };
  const html = renderActorActionsTab({ actor, token: { id: 'w' }, canCast: true, quickSpell: a => spellAutomation(a.id) });
  assert.match(html, /瞄准施放/);
  assert.match(html, /辅助结算/);
  const card = { action, resolutionId: 'cast-1', kind: 'action-resolution', quickSpell: true, gmNotes: ['秘密 <裁定>'] };
  const gm = actionCardHtml(card, { isGm: true });
  assert.match(gm, /data-quick-spell/);
  assert.match(gm, /data-spell-glyph/);
  assert.match(gm, /秘密 &lt;裁定&gt;/);
  assert.match(gm, /data-action-undo-confirm/);
  assert.doesNotMatch(actionCardHtml(card), /秘密|data-action-undo-confirm/);
});
