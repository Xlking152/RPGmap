import {
  damageId,
  drainId,
  injuryIds,
  drainIds,
  temporaryLevelId,
  negativeId,
  pendingLevelId,
} from './ability-harm.js';
import { rollEffectDice } from './metamagic.js';
import { MAX_STATUS_DURATION } from '../../status/limits.js';

const timed = (value) =>
  value ? { duration: { unit: 'rounds', value: Math.min(value, MAX_STATUS_DURATION) } } : { indefinite: true };

function tempHp(profile, target, amount) {
  if (!amount) return;
  const id = profile.action.id + '-hp';
  (profile.definitions ||= new Map()).set(id, {
    id,
    name: profile.action.name + ' · 临时生命',
    category: 'buff',
    icon: 'heart-pulse',
    scopes: ['actor'],
    description: '临时生命，每次受伤优先消耗。',
  });
  target.applyStatuses.push({
    statusId: id,
    trigger: 'always',
    stacks: 1,
    ...timed(600),
    pool: { kind: 'temp', initial: amount, remaining: amount },
  });
}

function restoreHarm(profile, defense, target, roll) {
  const { restore, restoreKey: key, dispel, permanent } = profile;
  const { active, live, health } = defense;
  const remove = (id, n) => {
    if (active?.has(id) && !target.removeStatuses.some((op) => op.statusId === id)) {
      target.removeStatuses.push({ statusId: id, trigger: 'always', ...(n && { restoreStacks: n }) });
    }
  };
  if (restore === 'lesser' || restore === 'joy') {
    if (!dispel) remove(damageId(key), roll('1d4'));
    if (restore === 'lesser') {
      if (active?.has('pf1e-exhausted')) {
        remove('pf1e-exhausted');
        target.applyStatuses.push({ statusId: 'pf1e-fatigued', trigger: 'always', stacks: 1, indefinite: true });
      } else remove('pf1e-fatigued');
    }
  } else {
    for (const id of restore === 'body' ? injuryIds.slice(0, 3) : injuryIds) remove(id);
    if (restore === 'body') {
      const excess = target.totalHealing - Math.max(0, health.max - health.current);
      if (excess > 0) tempHp(profile, target, Math.floor(excess / 2));
    }
  }
  if (dispel || restore === 'greater') {
    for (const fx of live || []) {
      const spell = fx.source?.actionId || '';
      if (
        !spell.startsWith('pf1e-spell-') ||
        drainIds.includes(fx.definitionId) ||
        /(?:bestow-curse|curse-)/.test(spell) ||
        fx.source?.pool
      )
        continue;
      if (
        fx.changes?.some(
          (c) =>
            c.value < 0 &&
            c.target.startsWith('system.attributes.') &&
            (restore === 'greater' || c.target === 'system.attributes.' + key)
        )
      )
        remove(fx.definitionId);
    }
  }
  if (!['normal', 'greater'].includes(restore)) return;
  remove('pf1e-fatigued');
  remove('pf1e-exhausted');
  if (!permanent) {
    remove(temporaryLevelId);
    remove(pendingLevelId);
  }
  if (restore === 'normal') {
    remove(drainId(key));
    if (permanent) remove(negativeId, 1);
  } else {
    for (const id of drainIds) remove(id);
    remove(negativeId);
    remove('pf1e-confused');
  }
}

export function injuryRestriction({ injury }, defense) {
  if (!injury) return;
  const { creatureKind: kind, hd, immunities = [] } = defense;
  if (injury.cloud && !hd) return '缺少生命骰';
  if (injury.poison && (['plant', 'construct', 'undead', 'ooze'].includes(kind) || immunities.includes('毒素')))
    return '毒素';
  if (
    (kind === 'construct' || (kind === 'undead' && !injury.chill && injury.key !== 'levels')) &&
    !injury.drain &&
    !injury.calcify &&
    !injury.allowDamage
  )
    return '属性与等级损失';
}

export function applySpellHarm(profile, defense, target, saved, rng) {
  const { injury, restore, scalingLevel: cl, metamagic } = profile;
  const { creatureKind: kind, hd, abilities, immunities = [] } = defense;
  const roll = (expr) => (typeof expr === 'number' ? expr : rollEffectDice(expr, rng, metamagic).total);
  if (restore) restoreHarm(profile, defense, target, roll);
  if (!injury || (target.check.kind === 'attack' && !target.check.hit)) return;
  const add = (statusId, stacks = 1, rounds, note) => {
    if (stacks > 0)
      target.applyStatuses.push({
        statusId,
        stacks,
        trigger: 'always',
        ...timed(rounds),
        ...(statusId === temporaryLevelId && { independent: true }),
        ...(note && { note }),
      });
  };
  const { key, dice, drain } = injury;
  if (injury.chill && kind === 'undead') {
    target.damageSegments.length = 0;
    if (!saved && !immunities.includes('恐惧')) add('pf1e-panicked', 1, roll('1d4') + cl);
    return;
  }
  if (injury.mist) add('pf1e-shaken', 1, 10 * cl * (profile.durationFactor || 1));
  if (injury.cloud && (hd <= 3 || (hd <= 6 && !saved))) {
    add('pf1e-slain');
    return;
  }
  if (saved && !injury.always && !injury.cloud && !injury.half) return;
  const loss = roll(dice);
  const amount = saved && (injury.half || (injury.cloud && hd > 6)) ? Math.floor(loss / 2) : loss;
  if (key === 'levels') {
    if (kind === 'undead') tempHp(profile, target, loss * 5);
    else if (injury.saveLater) add(pendingLevelId, amount, null, '每级强韧 DC ' + profile.dc + '，一天后核对');
    else add(temporaryLevelId, amount, injury.days ? 14400 * cl : Math.min(cl, 15) * 600);
    return;
  }
  if (kind === 'construct' || (kind === 'undead' && (drain || ['str', 'dex', 'con'].includes(key)))) return;
  add(drain ? drainId(key) : damageId(key), amount);
  if (injury.calcify && abilities?.dex && (abilities.dex.damage || 0) + amount >= abilities.dex.score)
    add('pf1e-petrified');
}
