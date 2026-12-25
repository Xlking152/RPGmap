// These spells need follow-up saves or choose a different effect for each
// target. Everything here runs after SR and before resistance and health.
import { rollDice } from '../../dice/evaluator.js';
import { rollEffectDice } from './metamagic.js';
import { timedModifierDefinition } from './timed-modifier.js';

const axes = (alignment) => [alignment?.slice(0, 2), alignment?.slice(2)];
export function opposedAxes(caster, target) {
  if (!caster || !target) return null;
  const own = axes(caster);
  return axes(target).filter((v, i) => own[i] !== v).length;
}

const colors = ['', '红光', '橙光', '黄光', '绿光', '蓝光', '靛光', '紫光'];
const elements = ['', '火焰', '强酸', '电击'];
const colorsEffect = ['', '', '', '', 'slain', 'petrified', 'confused', 'banished'];
const living = (kind) => !['undead', 'construct'].includes(kind);
const mindless = (kind) => !living(kind) || ['ooze', 'plant', 'vermin'].includes(kind);

export function resolveJudgment(profile, defense, target, saved, rng, secondary) {
  const { against, axis, scalingLevel: cl, action } = profile;
  const { creatureKind: kind, hd, active, immunities = [] } = defense;
  const dice = (expr) => rollEffectDice(expr, rng, profile.metamagic).total;
  function add(id, rounds, note) {
    if (id === 'slain' && (immunities.includes('死亡') || kind === 'construct')) return;
    if (id === 'confused' && (immunities.includes('影响心灵') || mindless(kind))) return;
    if (
      id === 'paralyzed' &&
      (['construct', 'undead', 'plant', 'dragon', 'ooze'].includes(kind) || immunities.includes('麻痹'))
    )
      return;
    if (id === 'stunned' && (!living(kind) || immunities.includes('震慑'))) return;
    const statusId = 'pf1e-' + id;
    const existing = target.applyStatuses.find((op) => op.statusId === statusId);
    if (existing && (existing.indefinite || (rounds && existing.duration?.value >= rounds))) return;
    const op = {
      statusId,
      trigger: 'always',
      stacks: 1,
      ...(note && { note }),
      ...(rounds ? { duration: { unit: 'rounds', value: rounds } } : { indefinite: true }),
    };
    if (existing) target.applyStatuses.splice(target.applyStatuses.indexOf(existing), 1, op);
    else target.applyStatuses.push(op);
  }
  function reduceStr(value, rounds) {
    if (value <= 0) return;
    const def = timedModifierDefinition(action.id, action.name, [
      {
        target: 'system.attributes.str',
        value: -value,
        mode: 'add',
        bonusType: 'penalty',
      },
    ]);
    (profile.definitions ||= new Map()).set(def.id, def);
    target.applyStatuses.push({
      statusId: def.id,
      trigger: 'always',
      stacks: 1,
      note: def.description,
      ...(rounds ? { duration: { unit: 'rounds', value: rounds } } : { indefinite: true }),
    });
  }
  function damage(formula, damageType = '无类型', label = action.name) {
    return { formula, damageType, label, ...(profile.metamagic?.includes('merciful') && { woundType: 'B' }) };
  }
  const hurt = (formula) =>
    target.damageSegments.push(
      ...secondary(
        target,
        { kind: 'none' },
        {
          damage: [damage(formula)],
        }
      ).damageSegments
    );
  function save(ability, label, tags = [], seg, dc = profile.dc) {
    const next = secondary(
      target,
      { kind: 'save', saveAbility: ability, dc, saveOutcome: seg ? 'half' : 'negates' },
      seg ? { damage: [seg] } : {},
      { saveTags: [...profile.saveTags, ...tags] }
    );
    next.check.label = label + ' · ' + next.check.label;
    if (!target.spellChecks) target.spellChecks = target.check.kind === 'none' ? [] : [target.check];
    target.spellChecks.push(next.check);
    if (next.damageSegments.length) target.damageSegments.push(...next.damageSegments);
    if (target.check.kind === 'none') target.check = next.check;
    return next.check.saveSucceeded;
  }

  if (against === 'whisper') {
    if (defense.alignment?.includes('善良')) add('whisper', 1);
    else if (defense.alignment?.includes('邪恶') && !save('fort', '神圣低语')) {
      add('sickened', cl * (profile.durationFactor || 1));
      if (kind === 'dragon' || kind === 'undead' || (kind === 'outsider' && /邪恶|evil/i.test(defense.subtypes)))
        hurt('2d8');
    }
  } else if (against === 'rocks') {
    if (target.check.hit) {
      add('prone');
      if (!save('ref', '掩埋')) add('trapped');
    } else if (!save('ref', '碎石', [], damage('10d6', '钝击'))) add('prone');
  } else if (against === 'pillar' && kind === 'undead') {
    target.totalHealing = 0;
    target.healing = null;
    const die = /畏光|厌光|光敏|阳光|sunlight|light sensitivity/i.test(defense.subtypes) ? 8 : 6;
    const hit = damage(Math.min(10, cl) + 'd' + die, '正能量');
    target.damageSegments.push(...secondary(target, { kind: 'none' }, { damage: [hit] }).damageSegments);
  } else if (against === 'orb') {
    const inside = defense.live.find(
      (e) =>
        e.definitionId === 'pf1e-orb' &&
        profile.repeatUse &&
        (e.source?.followRoot || e.source?.resolutionId) === profile.repeatUse.repeatOf
    );
    if (inside) {
      if (saved) target.removeStatuses.push({ statusId: 'pf1e-orb', trigger: 'always' });
    } else if (
      !saved &&
      !['huge', 'gargantuan', 'colossal', '超大型', '巨型', '超巨型'].includes(defense.size) &&
      !save('ref', '吞没')
    ) {
      add('orb', profile.repeatUse?.rounds || cl);
    }
  } else if (against === 'earthquake' && profile.effectChoice === 'open') {
    const fissure = rollDice('1d4', { rng }).total;
    target.check.label += ' · 裂缝 1d4 = ' + fissure;
    if (fissure === 1 && !save('ref', '裂缝', [], null, 20)) add('trapped');
  } else if (against === 'whirlwind' && !saved && !['large', '大型'].includes(defense.size)) {
    if (!save('ref', '卷入旋风')) add('whirled', profile.repeatUse?.rounds || cl);
  } else if (against === 'resolved-aligned') {
    if (!defense.alignment?.includes(axis.opponent)) {
      for (const seg of target.damageSegments) {
        seg.amount = Math.floor(seg.amount / 2);
        seg.label += ' · 中立半伤';
      }
    } else if (!saved && (!axis.bolt || (target.check.hit && kind === 'outsider'))) {
      add(axis.status, axis.diceRounds ? dice(axis.diceRounds) : 1);
    }
  } else if (against === 'edict') {
    const gap = cl - hd;
    const blasphemy = axis.immune === '邪恶',
      chaos = axis.immune === '混乱';
    if (!saved) add(blasphemy ? 'dazed' : 'deafened', blasphemy ? 1 : dice('1d4'));
    if (gap >= 1) {
      if (blasphemy) {
        const loss = dice('2d6');
        reduceStr(saved ? Math.floor(loss / 2) : loss, dice('2d4'));
      } else if (chaos) {
        if (!saved) add('stunned', 1);
      } else add(axis.immune === '善良' ? 'blinded' : 'staggered', dice(saved ? '1d4' : '2d4'));
    }
    if (gap >= 5) add(chaos ? 'confused' : 'paralyzed', saved ? 1 : dice('1d10') * 10);
    if (gap >= 10 && kind !== 'construct') {
      if (saved) hurt('3d6+' + Math.min(cl, 25));
      else add('slain');
    }
  } else if (against === 'word-kill') {
    if (!active.has('pf1e-spell-death-ward') || !save('fort', '防死结界', ['死亡'])) add('slain');
  } else if ((against === 'phantasm' || against === 'weird') && !saved) {
    if (!save('fort', '幻象致死', ['恐惧'])) add('slain');
    else {
      hurt('3d6');
      if (against === 'weird') {
        add('stunned', 1);
        target.applyStatuses.push({
          statusId: 'pf1e-injury-str',
          stacks: dice('1d4'),
          trigger: 'always',
          indefinite: true,
        });
      }
    }
  } else if (against === 'prismatic') {
    if (hd && hd <= 8) add('blinded', dice('2d4'));
    const die = (n) => rollDice('1d' + n, { rng }).total;
    const first = die(8);
    // Rerolling an eight indefinitely is equivalent to sampling d7 directly.
    const rays = first === 8 ? [die(7), die(7)] : [first];
    for (const color of rays) {
      const label = colors[color];
      if (color <= 3) {
        save('ref', label, [], damage(String(10 * 2 ** color), elements[color], label));
      } else {
        const immune =
          (color === 4 && (!living(kind) || kind === 'plant' || immunities.includes('毒素'))) ||
          (color === 6 && (mindless(kind) || immunities.includes('影响心灵')));
        if (immune) {
          (target.spellChecks ||= []).push({ kind: 'none', label: label + ' · 免疫' });
          continue;
        }
        const tags = color === 4 ? ['毒素'] : color === 6 ? ['影响心灵'] : [];
        if (!save(color <= 5 ? 'fort' : 'will', label, tags)) add(colorsEffect[color], null, label);
      }
    }
  }
}
