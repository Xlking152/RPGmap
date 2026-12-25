import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeActionDefinition } from '../src/actions/model.js';
import { rollDice } from '../src/dice/evaluator.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { pf1eSpellProfile, registerPf1eSpells } from '../src/rulesets/pf1e/spells.js';
import { assertStatusDefinition } from '../deployment/local-server/status-operations.mjs';
import { normalizeStatusDefinition } from '../src/status/model.js';

const read = (name) => JSON.parse(readFileSync(new URL('../packs/pf1e/' + name, import.meta.url)));
const spells = read('manifest.json')
  .packs.filter((p) => p.category === 'spells')
  .flatMap((p) => read(p.file).items);
const definitions = pf1eRuleset.statuses.definitions;
const ids = new Set(definitions.map((d) => d.id));

test('PF1e status catalogue round-trips through the server, including icons and stack changes', () => {
  assert.equal(ids.size, definitions.length);
  for (const d of definitions) assertStatusDefinition(d, d.id);
});

test('every shipped spell and variant has valid actions, numeric rolls and resolvable status definitions', (t) => {
  registerPf1eSpells(spells);
  t.after(() => registerPf1eSpells([]));
  let variants = 0;
  const removable = new Set();
  for (const item of spells) {
    const p = pf1eSpellProfile(item.id, { casterLevel: 5 }, { spellLevel: item.spellLevel });
    for (const def of [p.definition, p.marker, p.ongoing?.definition]) if (def) removable.add(def.id);
  }
  const checked = new Set();
  function checkRoll(expression, label) {
    if (!expression || checked.has(expression)) return;
    const result = rollDice(expression, { rng: (min) => min });
    assert.ok(Number.isFinite(result.total), label + ' ' + expression);
    checked.add(expression);
  }
  for (const item of spells)
    for (const casterLevel of [1, 5, 12, 20]) {
      const profile = (selection) =>
        pf1eSpellProfile(item.id, { casterLevel, abilityMod: 3 }, { spellLevel: item.spellLevel, ...selection });
      const base = profile({});
      assert.ok(base, item.id);
      const choices = base.effectOptions?.map((o) => ({ effectChoice: o.id })) ??
        base.energyOptions?.map((o) => ({ energyType: o.id })) ?? [null];
      assert.ok(choices.length, item.id);
      for (const choice of choices) {
        variants++;
        const p = choice ? profile(choice) : base;
        const label = item.id + ' CL ' + casterLevel + ' ' + JSON.stringify(choice);
        try {
          const action = normalizeActionDefinition(p.action);
          assert.ok(Number.isFinite(action.rangeMeters) && action.rangeMeters >= 0, label);
          assert.equal(action.targeting.mode, p.action.targeting.mode, label);
          assert.equal(action.check.kind, p.action.check.kind, label);
          if (choice?.effectChoice) assert.equal(p.effectChoice, choice.effectChoice, label);
          if (action.check.kind === 'save') assert.equal(action.check.dc, p.dc, label);
          for (const seg of action.effects.damage) checkRoll(seg.formula, label);
          for (const expr of [
            action.effects.healing?.formula,
            p.savedDice,
            p.roundDice,
            p.extraRounds,
            p.injury?.dice,
            p.pool?.dice,
          ]) {
            if (typeof expr === 'string') checkRoll(expr, label);
          }
          for (const op of [...action.effects.applyStatuses, ...action.effects.removeStatuses]) {
            assert.ok(
              ids.has(op.statusId) ||
                p.definition?.id === op.statusId ||
                p.marker?.id === op.statusId ||
                (action.effects.removeStatuses.includes(op) && removable.has(op.statusId)),
              label + ' ' + op.statusId
            );
          }
          for (const d of [p.definition, p.marker, p.ongoing?.definition]) {
            if (d) assertStatusDefinition(normalizeStatusDefinition(d), label);
          }
          if (p.mode === 'manual') assert.ok(!p.injury && !p.restore && !p.against && !p.repeat, label);
        } catch (e) {
          throw new Error(label + ' ' + e.message, { cause: e });
        }
      }
    }
  assert.ok(variants > spells.length * 4);
  t.diagnostic(variants + ' profiles validated');
});
