import test from 'node:test';
import assert from 'node:assert/strict';
import { actorChecks, groupCheck } from '../src/dice/group-check.js';
import { currentParticipants, tableSearchEntries } from '../src/ui/table-tools.js';
import { createDefaultActor } from '../src/actor/model.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';

const hero = createDefaultActor({ id: 'soldier', type: 'pc', name: '卫士', ruleset: pf1eRuleset });
const members = [{ actor: hero, tokenId: 'a' }, { actor: hero, name: '随从', tokenId: 'b' }];
test('group checks use a sheet roll for each target and validate before rolling', () => {
  assert.ok(actorChecks(hero, pf1eRuleset).has('强韧'));
  const { text, results } = groupCheck(members, pf1eRuleset, { check: '强韧豁免', dc: 12, rng: () => 15 });
  assert.equal(results.length, 2);
  assert.equal(results[0].evaluation.mode, 'high-roll');
  assert.match(text, /随从/);
  assert.match(text, /DC 12/);
  let rolls = 0;
  assert.throws(() => groupCheck(members, pf1eRuleset, { check: '不存在', rng: () => ++rolls }), /未配置/);
  assert.equal(rolls, 0);
  assert.throws(() => groupCheck(members, pf1eRuleset, { formula: '1d20', dc: 'invalid' }), /难度/);
  const pool = groupCheck(members, infiniteHorrorRuleset, { formula: '3d10', dc: 2, rng: () => 9 });
  assert.equal(pool.results[0].evaluation.successCount, 3);
});

test('table search excludes uncontrolled records and deduplicates linked participants', () => {
  const enemy = { id: 'dragon', name: '秘密', type: 'monster' };
  const api = {
    multiplayer: { getStatus: () => ({ connected: true, session: { role: 'player' } }), canControlToken: id => id !== 'hidden' },
    world: { get: () => ({ actors: [hero, enemy], scenes: [{ name: '秘密房间' }] }) },
    tokens: {
      list: () => ['a', 'b', 'hidden'].map(id => ({ id, placement: 'map', actorLink: true })),
      resolveActor: id => ({ actor: id === 'hidden' ? enemy : hero }),
    },
  };
  assert.equal(currentParticipants(api).length, 1);
  assert.ok(tableSearchEntries(api).every(e => !e.label.includes('秘密')));
  api.multiplayer.getStatus = () => ({ connected: true, session: { role: 'gm' } });
  assert.ok(tableSearchEntries(api).some(e => e.label.includes('秘密房间')));
});
