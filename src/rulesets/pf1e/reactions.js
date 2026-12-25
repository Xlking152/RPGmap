import { rollDice } from '../../dice/evaluator.js';
import { availablePools } from './wards.js';
import { hasFeat } from './gear.js';
import { namedSkillId } from './skill-checks.js';
import { readPowerInputs } from './utility-powers.js';

export function registerReactions(power, buff) {
  const other = { mode: 'single', includeAllies: true, includeSelf: false, maxTargets: 1 };
  const grant = (rounds = 1) => ({ modifier: { ...buff([], rounds).modifier, recipient: 'caster' } });
  power('ride', 'chm-feat-骑乘战斗', null, '骑乘战斗', () => ({
    reaction: 'ride',
    targeting: other,
    rangeMeters: 1.5,
    free: true,
    effects: buff([]),
    note: '选择正在骑乘的坐骑。预先同意在它下一次被命中时，使用直觉动作尝试骑术检定。每轮一次。',
  }));
  power('watch', 'chm-trait-警戒之眼', null, '警戒之眼', () => ({
    reaction: 'watch',
    targeting: other,
    free: true,
    effects: grant(null),
    note: '先攻确定时指定敌人。对抗成功后仅对该敌人免于措手不及，战斗结束后请解除。',
  }));
  power('spring', 'chm-feat-跳跃攻击', null, '跳跃攻击', () => ({
    reaction: 'spring',
    targeting: other,
    free: true,
    effects: grant(),
    note: '全回合动作，选择本回合开始时未与你邻接的对手。按规划移动，到达攻击点后用单次近战攻击，再完成剩余移动。',
  }));
  power('withdraw', 'chm-trait-谨慎战士', null, '谨慎撤退', () => ({
    reaction: 'withdraw',
    free: true,
    effects: buff([]),
    note: '撤退时离开的前两格不视为受可见对手威胁。不可见的对手仍可能借机。请按路线移动。',
  }));
}
const number = (id, label, value, min = -1000, max = 1000) => ({ id, label, value, min, max, step: 1 });
export function prepareReaction(profile, { actor, caster, target, stats, combat, sceneId, values, issue }) {
  const { reaction } = profile;
  const speed = stats.combat.speedFeet;
  if (reaction === 'withdraw') {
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
