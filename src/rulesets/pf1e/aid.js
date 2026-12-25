import { hasFeat } from './gear.js';
import { availablePools } from './wards.js';
import { stableHash } from '../../status/stable-hash.js';

export function aidOptions(known, choice) {
  const options = [
    ['attack', '协助攻击'],
    ['defend', '协助防御'],
  ];
  if (known('chm-trait-护家者')) options.push(['kin', '协助家人防御']);
  if (known('chm-feat-保镖')) options.push(['guard', '保镖 · 借机协助防御']);
  if (known('chm-feat-迅捷协助')) options.push(['swift-attack', '迅捷协助攻击'], ['swift-defend', '迅捷协助防御']);
  return {
    effectOptions: options.map(([id, name]) => ({ id, name })),
    effectChoice: options.find((o) => o[0] === choice)?.[0],
  };
}

// The second selected token is the opponent, never a recipient. Do not
// roll against it, write the ally's buff onto it or reveal hidden tokens.
export function planAid(profile, action, { scene, caster, actor, stats, targets, resolve, adjacent, issue }) {
  const [friend, opponent] = targets;
  const choice = profile.effectChoice;
  if (
    targets.length !== 2 ||
    targets.some(
      (t) =>
        t.id === caster.id || (t.actorLink !== false && caster.actorLink !== false && t.actorId === caster.actorId)
    )
  ) {
    issue('aid_targets', '先选一名队友，再选该队友要对抗的敌人。');
    return [];
  }
  if (!choice) return [friend];
  const ally = resolve(friend);
  const defending = !choice.endsWith('attack');
  if (choice === 'guard' && !adjacent(friend, 1.5)) issue('aid_range', '保镖需要邻接受援者');
  else if (choice !== 'guard' && !adjacent(opponent, stats.combat.reachMeters))
    issue('aid_range', '对手必须在你的近战触及范围内');
  const feat = (name) => hasFeat(actor, name);
  const teamwork = (name) => !!(feat(name) && hasFeat(ally, name));
  const dc = hasFeat(ally, '偏执') ? 15 : 10;
  const bonus = stats.combat.meleeAttack - (feat('独来独往') ? 1 : 0);
  const value = choice.startsWith('swift-')
    ? 1
    : (feat('活雷锋') ? 4 : feat('乐于助人') ? 3 : 2) + (!defending && feat('兄弟连') ? 1 : 0);
  const family = choice === 'kin' ? 2 : 0;
  const all = teamwork('掠阵搭档');
  const cover = defending && teamwork('注意背后');
  const opening = !defending && teamwork('空门大开');
  const label = profile.effectOptions.find((o) => o.id === choice).name;
  profile.powerCheck = {
    label,
    bonus,
    expression: '1d20' + (bonus > 0 ? '+' + bonus : bonus < 0 ? String(bonus) : ''),
    dc,
    attack: true,
  };
  profile.aidPool = {
    kind: defending ? 'aid-defense' : 'strike',
    initial: 1,
    remaining: 1,
    against: opponent.id,
    sceneId: scene.id,
    ally: friend.id,
    value,
    family,
    all,
    cover,
    opening,
  };
  const before = profile.definition.id;
  // Each helper may assist once against a given opponent. Different helpers stack.
  const id = 'card-effect-' + stableHash(['aid', scene.id, caster.id, opponent.id, defending]);
  profile.definition.id = id;
  profile.definition.name = (defending ? '协助防御' : '协助攻击') + ' · ' + (caster.name || actor.name);
  profile.definition.description =
    '对抗' +
    opponent.name +
    '的' +
    (all ? '本轮' : '下一次') +
    (defending ? '防御' : '攻击') +
    ' +' +
    (value + family);
  action.effects.applyStatuses.find((op) => op.statusId === before).statusId = id;
  profile.gmNotes.push(
    profile.definition.description + (opening ? '，忽略物理盾牌' : '') + (cover ? '，免疫夹击和措手不及' : '') + '。'
  );
  return [friend];
}

export function aidAgainst(effects, opposing, sceneId, defending, ledger) {
  const key = defending ? 'aid-defense' : 'strike';
  return availablePools(effects, key).filter((fx) => {
    const p = fx.source.pool;
    return (
      fx.source.actionId === 'pf1e-power-aid' &&
      p.sceneId === sceneId &&
      p.against === opposing?.id &&
      !ledger?.has(fx.source.resolutionId + ':' + fx.id)
    );
  });
}

export function useDefenseAid(effects, attacker, sceneId, ledger, bypass) {
  const rows = aidAgainst(effects, attacker, sceneId, true, ledger);
  if (!rows.length) return;
  const uses = [];
  let value = 0,
    family = 0;
  for (const fx of rows) {
    const p = fx.source.pool;
    value += p.value;
    family = Math.max(family, p.family);
    if (p.all) continue;
    ledger?.set(fx.source.resolutionId + ':' + fx.id, 0);
    uses.push({ effectId: fx.id, resolutionId: fx.source.resolutionId, before: 1, amount: 1 });
  }
  return { value: bypass ? 0 : value + family, uses };
}
