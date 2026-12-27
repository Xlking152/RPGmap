import { rollDice } from '../../dice/evaluator.js';
import { feetToMeters } from '../../measurement/units.js';
import { sameMovementRound } from '../../movement/model.js';
import { availablePools } from './wards.js';
import { hasFeat } from './gear.js';
import { namedSkillId } from './skill-checks.js';
import { readPowerInputs } from './utility-powers.js';

export function registerReactions(power, buff) {
  const other = { mode: 'single', includeAllies: true, includeSelf: false, maxTargets: 1 };
  const grant = (rounds = 1) => ({ modifier: { ...buff([], rounds).modifier, recipient: 'caster' } });
  power('ride', 'chm-feat-骑乘战斗', null, '骑乘战斗', () => ({
    reaction: 'ride',
    turnKind: 'free',
    targeting: other,
    rangeMeters: 1.5,
    free: true,
    effects: buff([]),
    note: '预先指定坐骑不消耗动作。坐骑下一次被命中时自动尝试骑术检定，每轮一次。触发时的直觉动作由 GM 核对。',
  }));
  power('watch', 'chm-trait-警戒之眼', null, '警戒之眼', () => ({
    reaction: 'watch',
    turnKind: 'free',
    targeting: other,
    free: true,
    effects: grant(null),
    note: '先攻确定时指定敌人。对抗成功后仅对该敌人免于措手不及，战斗结束后请解除。',
  }));
  power('spring', 'chm-feat-跳跃攻击', null, '跳跃攻击', () => ({
    reaction: 'spring',
    turnKind: 'full',
    targeting: other,
    free: true,
    effects: grant(),
    note: '全回合动作，选择本回合开始时未与你邻接的对手。先移动至少 10 尺，可对该对手近战攻击一次，再完成剩余移动。',
  }));
  power('withdraw', 'chm-trait-谨慎战士', null, '谨慎撤退', () => ({
    reaction: 'withdraw',
    turnKind: 'full',
    free: true,
    effects: buff([]),
    note: '全回合动作，最多移动两倍速度。前两格不受可见对手威胁，不可见的对手仍可能借机。',
  }));
}

// Bind an included move to the actual activation. Linked tokens can share
// effects, and one-round effects may outlive the acting token's turn.
function movementGrant(combat, caster) {
  if (combat?.state !== 'active' || combat.turnHidden ||
      combat.combatants[combat.turnIndex]?.tokenId !== caster.id) return null;
  const moved = caster.movement?.traveledMeters;
  return {
    combatId: combat.id, round: combat.round, tokenId: caster.id, actorId: caster.actorId, linked: caster.actorLink !== false,
    startMeters: sameMovementRound(caster.movement?.turnKey, combat) && Number.isFinite(moved) ? Math.max(0, moved) : 0,
  };
}

export function includedMovement({ effects, scene, token, combat, traveledMeters, usage }) {
  if (!usage.standard || !usage.move || usage.round !== combat.round || combat.state !== 'active' ||
      combat.turnHidden || combat.combatants[combat.turnIndex]?.tokenId !== token.id) return null;
  const current = kind => availablePools(effects, kind).find(({ source }) => {
    const pool = source.pool;
    return source.authoritativeAction === true && source.resolutionId && source.actionId === 'pf1e-power-' + kind &&
      pool.sceneId === scene.id && pool.combatId === combat.id && pool.round === combat.round &&
      pool.tokenId === token.id && pool.actorId === token.actorId && pool.linked === (token.actorLink !== false);
  });
  if (current('withdraw')) return { speeds: 2 };
  const effect = current('spring');
  if (!effect) return null;
  const { pool: spring, resolutionId } = effect.source;
  // Terrain costs count against movement, but only actual distance qualifies
  // for the strike. Rebinding the targeted token cannot transfer that strike.
  if (!usage.includedAttack && traveledMeters - spring.startMeters + 1e-9 >= feetToMeters(10) &&
      scene.tokens.some(t => t.id === spring.against && t.placement === 'map' &&
        t.actorId === spring.againstActorId && (t.actorLink !== false) === spring.againstLinked)) {
    return { speeds: 1, attackTargetId: spring.against, label: '跳跃攻击 · 整轮内近战', parentCast: resolutionId };
  }
  return { speeds: 1 };
}

const number = (id, label, value, min = -1000, max = 1000) => ({ id, label, value, min, max, step: 1 });
export function prepareReaction(profile, { actor, caster, target, stats, combat, sceneId, values, issue }) {
  const { reaction } = profile;
  const speed = stats.combat.speedFeet;
  if (reaction === 'withdraw') {
    const grant = movementGrant(combat, caster);
    if (grant) profile.reactionPool = { kind: reaction, sceneId, initial: 1, remaining: 1, ...grant };
    profile.calculation = {
      max: speed * 2,
      safe: 2,
      summary: '完整撤退最多 ' + speed * 2 + ' 尺 · 起步 2 格免可见敌人的移动借机',
    };
    return;
  }
  if (reaction === 'spring') {
    const fields = [
      number('before', '攻击前移动（尺）', 10, 10, Math.max(10, speed)),
      number('after', '攻击后移动（尺）', Math.max(0, speed - 10), 0, Math.max(0, speed)),
    ];
    const { before, after } = readPowerInputs(profile, fields, values);
    if (before + after > speed || stats.combat.limitedActions)
      issue('spring_distance', '需要完整回合，移动总和不能超过速度');
    profile.calculation = {
      max: speed,
      before,
      after,
      summary:
        '攻击前 ' + before + ' 尺 · 攻击后 ' + after + ' 尺 · 余 ' + Math.max(0, speed - before - after) + ' 尺',
    };
  }
  if (profile.blocked) issue('invalid_ability_options', profile.blocked);
  if (!target) return;
  if (
    target.id === caster.id ||
    (target.actorLink !== false && caster.actorLink !== false && target.actorId === caster.actorId)
  )
    issue('ability_target', '请指定一个不同的目标');
  const pool = { kind: reaction, sceneId, against: target.id, initial: 1, remaining: 1 };
  if (reaction === 'spring') {
    const grant = movementGrant(combat, caster);
    if (grant) Object.assign(pool, grant, { againstActorId: target.actorId, againstLinked: target.actorLink !== false });
  }
  if (reaction === 'watch') {
    const actual = combat?.combatants?.find((c) => c.tokenId === target.id)?.initiative;
    if (!Number.isFinite(actual)) issue('initiative_required', '请先在先攻栏记录对手的先攻结果');
    const bonus = stats.abilities.wis.mod - (stats.health.negativeLevels || 0);
    profile.powerCheck = {
      label: '感知对抗先攻',
      dc: actual,
      bonus,
      expression: '1d20' + (bonus > 0 ? '+' + bonus : bonus || ''),
    };
  }
  if (reaction === 'ride') {
    if (actor.effects.some((e) => e.enabled !== false && e.definitionId === 'pf1e-rider-ready'))
      issue('mounted_used', '本轮已为坐骑准备过骑术反应');
    Object.assign(pool, { rider: caster.id, actorId: caster.actorId, linked: caster.actorLink !== false });
  }
  profile.reactionPool = pool;
}

export function attachReaction(rolled, profile, token) {
  const pool = profile.reactionPool;
  if (!pool) return;
  for (const t of rolled.targets) for (const op of t.applyStatuses) op.pool = pool;
  if (pool.kind === 'ride')
    rolled.targets.push({
      tokenId: token.id,
      targetId: token.id,
      actorId: token.actorId,
      actorLink: token.actorLink !== false,
      targetName: token.name,
      check: { kind: 'none', label: '骑乘战斗 · 已准备' },
      applyStatuses: [
        { statusId: 'pf1e-rider-ready', stacks: 1, trigger: 'always', duration: { unit: 'rounds', value: 1 } },
      ],
    });
}

export function mountedReaction(effects, context) {
  if (context.pairedArrow) return;
  for (const fx of availablePools(effects, 'ride')) {
    const p = fx.source.pool;
    if (
      fx.source.actionId !== 'pf1e-power-ride' ||
      p.sceneId !== context.sceneId ||
      p.against !== context.targetToken?.id
    )
      continue;
    const key = fx.source.resolutionId + ':' + fx.id;
    if (context.protectionLedger?.has(key)) continue;
    const rider = context.rider?.(p);
    if (
      !rider ||
      !hasFeat(rider.actor, '骑乘战斗') ||
      !rider.actor.effects.some(
        (e) =>
          e.enabled !== false &&
          e.definitionId === 'pf1e-rider-ready' &&
          e.source?.resolutionId === fx.source.resolutionId
      )
    )
      continue;
    const skill = rider.stats.checks.skills.find((s) => namedSkillId(s) === 'ride');
    if (skill)
      return {
        key,
        bonus: skill.total,
        use: { effectId: fx.id, resolutionId: fx.source.resolutionId, before: 1, amount: 1 },
      };
  }
}
export function rollMounted(ride, attack, ledger, rng) {
  if (!ride) return;
  const natural = rollDice('1d20', { rng }).total;
  const total = natural + ride.bonus;
  ledger?.set(ride.key, 0);
  return { natural, modifier: ride.bonus, total, avoided: total > attack, use: ride.use };
}
