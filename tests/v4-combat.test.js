import test from 'node:test';
import assert from 'node:assert/strict';
import { initiativeStripHtml } from '../src/combat/initiative-strip.js';
import { currentCombatant, normalizeCombatState } from '../src/combat/model.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { publicHealthBand } from '../src/vision/audience.js';
import { escapeHtml } from '../src/ui/html.js';

test('initiative strip shows all participants and projected expiry notices independent of token selection', () => {
  const combat = { state: 'active', round: 3, turnIndex: 12,
    combatants: Array.from({ length: 14 }, (_, i) => ({ tokenId: String(i), initiative: 22 - i })) };
  const tokenView = tokenId => ({
    name: '<角色>' + tokenId,
    token: { id: tokenId, audienceRestricted: tokenId === '1', publicHealthBand: tokenId === '1' ? '重伤' : null, effects: [] },
    actor: { effects: [
      { label: tokenId === '1' ? '秘密' : '护盾', duration: { remaining: 1, unit: 'turns' } },
      { definitionId: 'fx', enabled: false, expiredAt: { round: 3, turn: 12 } },
    ] },
  });
  const api = { combat: { tokenView, canManage: () => false }, status: { getDefinitions: () => [{ id: 'fx', name: '祝福' }] } };
  const html = initiativeStripHtml(combat, api, escapeHtml);
  assert.equal((html.match(/data-hud-focus-token/g) || []).length, 14);
  assert.match(html, /aria-current="step"\s+data-hud-focus-token="12"/);
  assert.match(html, /已到期 · .*祝福/);
  assert.match(html, /护盾剩 1 回合/);
  assert.match(html, /重伤/);
  assert.doesNotMatch(html, /秘密|<角色>|下一回合/);
  api.combat.canManage = () => true;
  assert.match(initiativeStripHtml(combat, api, escapeHtml), /下一回合/);
  const hidden = normalizeCombatState({ combat: { ...combat, turnHidden: true } }).combat;
  assert.equal(currentCombatant(hidden), null);
  assert.doesNotMatch(initiativeStripHtml(hidden, api, escapeHtml), /aria-current="step"|已到期/);
  assert.equal(initiativeStripHtml({ ...combat, state: 'setup' }, api, escapeHtml), '');
});

test('Infinite Horror rest respects wound types, custom resources and simple health', () => {
  const actor = ih.actor.createDefault({ id: 'test' });
  actor.system.forms[0].healthBase.baseMax = 24;
  actor.system.runtime.health = { mode: 'wound-track', wounds: { bashing: 3, lethal: 4, aggravated: 1 } };
  actor.system.runtime.customResources = [{ id: 'focus', current: 1, max: 4, name: '专注' }];
  const rest = type => ih.actor.applyRuntimeOperation(actor, { type });
  assert.equal(rest('rest.short').changed, true);
  assert.deepEqual(actor.system.runtime.health.wounds, { bashing: 0, lethal: 4, aggravated: 1 });
  assert.equal(actor.system.runtime.customResources[0].current, 1);
  assert.equal(rest('rest.long').changed, true);
  assert.deepEqual(actor.system.runtime.health.wounds, { bashing: 0, lethal: 0, aggravated: 1 });
  assert.equal(actor.system.runtime.customResources[0].current, 4);
  assert.equal(rest('rest.long').blocked, 'already_rested');
  actor.system.runtime.health = { mode: 'simple', current: 8 };
  assert.equal(rest('rest.short').blocked, 'already_rested');
  assert.equal(actor.system.runtime.health.current, 8);
  assert.equal(rest('rest.long').changed, true);
  assert.equal(actor.system.runtime.health.current, 24);
});

test('PF1e health bands use synthetic actor health without modifying the template', () => {
  const actor = pf.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'goblin' });
  actor.system.health.max = 40;
  actor.system.runtime.health = pf.health.createRuntime({ max: 40, current: 40 });
  for (const [current, band] of [[40, '健康'], [26, '轻伤'], [21, '轻伤'], [20, '重伤'], [5, '重伤'],
    [4, '濒死'], [3, '濒死'], [0, '濒死'], [-20, '倒地']]) {
    const token = { actorLink: false, actorDelta: { system: { runtime: { health: { current } } } } };
    assert.equal(publicHealthBand(token, actor, pf), band);
    assert.equal(publicHealthBand({ ...token, disposition: 'friendly' }, actor, pf), null);
  }
  assert.equal(actor.system.runtime.health.current, 40);
});
