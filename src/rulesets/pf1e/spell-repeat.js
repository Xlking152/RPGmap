import { availablePools } from './wards.js';
import { stableHash } from '../../status/stable-hash.js';

function fail(message) {
  throw Object.assign(new Error(message), { code: 'invalid_spell_repeat' });
}
function roundKey(combat) {
  return combat?.state === 'active' && combat.id ? combat.id + ':' + combat.round : '';
}
function repeatId(spellId, sourceId) {
  return 'pf1e-repeat-' + stableHash([spellId, sourceId]);
}

// Repeat a use of the original spell, never an arbitrary action copied out
// of a save. Only an already active, matching caster status may pay for it.
export function activeRepeat(actor, spellId, sourceId, combat) {
  const id = repeatId(spellId, sourceId);
  const fx = availablePools(actor.effects, 'repeat').find(
    (e) => e.definitionId === id && e.source.actionId === spellId && e.source.pool.castingSourceId === sourceId
  );
  if (!fx) return null;
  const { remaining, initial, lastRound, unique, used, priorTarget, anchor, unlimited, timeCost, serial } =
    fx.source.pool;
  return {
    id: fx.id,
    repeatOf: fx.source.resolutionId,
    remaining,
    initial,
    rounds: fx.duration?.remaining,
    ...(unlimited && { unlimited: true, serial: serial || 0 }),
    ...(priorTarget && { priorTarget }),
    ...(anchor && { anchor }),
    ...(timeCost && { timeCost, displayUses: Math.min(remaining, Math.ceil(fx.duration?.remaining / timeCost)) }),
    available: !lastRound || lastRound !== roundKey(combat),
    ...(unique && { used: used || [] }),
  };
}

// Only accept numeric snapshots recorded in a real caster effect. Never
// trust caller-provided DC, damage, caster level or weapon profile.
export function originalCast(actor, payload) {
  if (!payload.repeatOf) return;
  const effect = availablePools(actor.effects, 'repeat').find(
    (fx) => fx.source.actionId === payload.spellId && fx.source.resolutionId === payload.repeatOf
  );
  const snapshot = effect?.source.pool.original;
  if (!snapshot) return;
  const { casterLevel, scalingLevel, dc, penetration, swordBonus, shape } = snapshot;
  const bounded = (n) => Number.isSafeInteger(n) && n >= -100 && n <= 1000;
  if (
    ![casterLevel, scalingLevel, dc, penetration].every(bounded) ||
    casterLevel < 1 ||
    scalingLevel < 1 ||
    (swordBonus !== undefined && !bounded(swordBonus))
  )
    fail('续用参数无效');
  if (shape && payload.effectChoice && payload.effectChoice !== shape) fail('续用时不能变更首次选择的形态或能量');
  return { casterLevel, scalingLevel, dc, penetration, swordBonus, shape };
}

export function repeatRequest(actor, payload) {
  if (payload.repeatOf === undefined) return payload;
  if (!payload.repeatOf || typeof payload.repeatOf !== 'string') fail('请指定原施法战报');
  const active = availablePools(actor.effects, 'repeat').find(
    (fx) => fx.source.actionId === payload.spellId && fx.source.resolutionId === payload.repeatOf
  );
  if (!active) fail('续用效果已过期、被解除或次数用尽');
  const pool = active.source.pool;
  if (
    (payload.castingSourceId && payload.castingSourceId !== pool.castingSourceId) ||
    ['slotLevel', 'prepareOnCast', 'preparedSlotId', 'metamagic', 'heighten'].some(
      (key) => payload[key] !== undefined
    )
  )
    fail('续用时沿用首次施法的职业与超魔，无需再选环位');
  return {
    spellId: payload.spellId,
    castingSourceId: pool.castingSourceId,
    slotLevel: pool.slotLevel,
    heighten: pool.heighten || false,
    metamagic: pool.metamagic,
  };
}

export function planRepeat(profile, { payload, selection, slotLevel, source, actor, combat }) {
  if (!profile.repeat && payload.repeatOf === undefined) return null;
  const caster = source.id;
  const cl = profile.scalingLevel;
  const repeat = profile.repeat;
  if (!repeat) fail('该法术不支持续用');
  const duration =
    Math.max(
      1,
      Math.floor((repeat.fixed || cl * (repeat.duration || 1) + (repeat.add || 0)) / (repeat.durationDivisor || 1))
    ) * (profile.durationFactor || 1);
  const total = repeat.unlimited
    ? 2
    : repeat.timeCost
      ? Math.ceil(duration / repeat.timeCost)
      : repeat.shots ||
        (repeat.byDuration ? duration : Math.min(repeat.cap || 1000, Math.floor(cl / (repeat.divisor || 1))));
  const remainingTime = duration - (repeat.timeCost || 0);
  const first = repeatId(payload.spellId, caster);
  const current = activeRepeat(actor, payload.spellId, caster, combat);
  const { casterLevel, scalingLevel, dc, penetration, swordBonus } = profile;
  const original = {
    casterLevel,
    scalingLevel,
    dc,
    penetration,
    ...(swordBonus != null && { swordBonus }),
    ...((profile.spiritual || repeat.locked) && { shape: profile.effectChoice }),
  };
  if (payload.repeatOf !== undefined) {
    if (!current || current.repeatOf !== payload.repeatOf || current.remaining > total - 1)
      fail('本次续用与原施法记录不符');
    profile.action.cost = { type: 'none' };
    if (repeat.next) profile.action.effects.damage[0].formula = repeat.next;
    if (profile.growing) {
      const step = Math.max(1, current.initial + 1 - (current.rounds || current.remaining) + 1);
      profile.action.targeting.sizeMeters = 1.5 * step;
      profile.action.effects.damage[0].formula = step + 'd6';
    }
    if (repeat.descending) profile.action.effects.damage[0].formula = current.remaining + 'd' + repeat.descending;
    profile.gmNotes.push('续用原法术，沿用首次施法的 CL 和 DC，不再次扣除法术位。');
    profile.repeatUse = { ...current, round: repeat.free ? '' : roundKey(combat) };
  } else if (total > 1) {
    profile.repeatDefinition = {
      id: first,
      name: profile.action.name + ' · 可续用',
      maxStacks: 1,
      category: 'buff',
      scopes: ['actor'],
      icon: 'sparkles',
      description: '再次使用该法术时可选择续用。手动移除将放弃剩余次数。',
    };
    profile.repeatGrant = {
      statusId: first,
      trigger: 'always',
      stacks: 1,
      ...(repeat.indefinite ? { indefinite: true } : { duration: { unit: 'rounds', value: remainingTime } }),
      pool: {
        kind: 'repeat',
        initial: total - 1,
        remaining: total - 1,
        castingSourceId: caster,
        slotLevel,
        original,
        ...(repeat.unlimited && { unlimited: true, serial: 0 }),
        ...(repeat.timeCost && { timeCost: repeat.timeCost }),
        ...(selection.metamagic && { metamagic: selection.metamagic }),
        ...(selection.heighten && { heighten: true }),
        ...(repeat.unique && { unique: true }),
        lastRound: repeat.free ? '' : roundKey(combat),
      },
    };
    profile.gmNotes.push(
      '首次施放后可续用' +
        (repeat.unlimited ? '' : ' ' + (total - 1) + ' 次') +
        (repeat.indefinite ? '，直到解除。' : '，剩余 ' + remainingTime + ' 战斗轮。')
    );
  }
  return current;
}
