import { rollDice } from '../../dice/evaluator.js';

const elements = { Fire: '火焰', Cold: '寒冷', Acid: '强酸', Electric: '闪电' };
const conversion = new Map(
  Object.entries(elements).flatMap(([key, name]) => [
    ['replace' + key, { name }],
    ['split' + key, { name, split: true }],
  ])
);
export const elementKeys = (name) => [...conversion].filter(([, row]) => row.name === name).map(([key]) => key);
export const energyOption = (key) => conversion.get(key);

export const METAMAGIC = Object.freeze({
  ...Object.fromEntries(
    [...conversion].map(([key, row]) => [key, [(row.split ? '一半改为' : '改为') + row.name, 1]])
  ),
  quicken: ['瞬发', 4],
  silent: ['默发', 1],
  still: ['定发', 1],
  piercing: ['穿刺', 1],
  intensify: ['强化', 1],
  persistent: ['顽强', 2],
  merciful: ['慈悯', 0],
  dazing: ['晕眩', 3],
  rime: ['霜冻', 1],
  flare: ['闪耀', 1],
  concussive: ['震荡', 2],
  toppling: ['击倒', 1],
  focused: ['集中', 1],
  selective: ['甄选', 1],
  sickening: ['感染', 2],
  thundering: ['暴雷', 2],
  fearsome: ['骇人', 2],
  burning: ['燃烧', 2],
  furious: ['暴怒', 1],
  encouraging: ['激励', 1],
  vast: ['广域', 1],
  brisk: ['轻快', 0],
  reach: ['及远一级', 1],
  reach2: ['及远两级', 2],
  reach3: ['及远三级', 3],
  intuitive: ['本能', 1],
  logical: ['逻辑', 1],
  extend: ['延时', 1],
  enlarge: ['增远', 1],
  empower: ['强效', 2],
  maximize: ['极效', 3],
  widen: ['扩展', 3],
});
const kinds = Object.keys(METAMAGIC);
const legalSet = (list) =>
  list.filter((key) => key.startsWith('reach')).length <= 1 && list.filter((key) => conversion.has(key)).length <= 1;

export function selectedMetamagic(raw, allowed = kinds) {
  if (raw === undefined) return [];
  if (
    !Array.isArray(raw) ||
    raw.length > kinds.length ||
    new Set(raw).size !== raw.length ||
    raw.some((k) => !allowed.includes(k) || !kinds.includes(k)) ||
    !legalSet(raw)
  ) {
    throw Object.assign(new Error('超魔专长未启用、重复或不适用于该法术'), { code: 'metamagic_unavailable' });
  }
  return kinds.filter((key) => raw.includes(key));
}

export const metamagicLabel = (list) => (list || []).map((k) => METAMAGIC[k]?.[0] || '待核对').join('＋');
export const metamagicCost = (list) => list.reduce((n, key) => n + METAMAGIC[key][1], 0);
// The adjustment is computed from the trusted feature choices every time
// we prepare, preview or spend. A discount can never turn a spell into a
// lower level spell. Heighten still requires an actual higher-level slot.
export function adjustedFee(list, base, { discount = 0, perfect } = {}, raisedRank) {
  let fee = Math.max(0, metamagicCost(list) - discount);
  if (perfect && base + fee <= 9) {
    const room = raisedRank == null ? 9 : 9 - raisedRank;
    const free = Math.max(0, ...list.map((key) => METAMAGIC[key][1]).filter((extra) => extra <= room));
    fee = Math.max(0, fee - free);
  }
  return fee;
}

export function metamagicSets(allowed, room, selected = [], prepared = []) {
  // Keep wide lists linear. Players can add/remove a metamagic feat at
  // each step, and can always select any stored preparation in one step.
  if (allowed.length > 5) {
    const byKey = new Map([['', []]]);
    const add = (list) => {
      if (!list || list.some((k) => !allowed.includes(k))) return;
      const sorted = allowed.filter((k) => list.includes(k));
      if (legalSet(sorted) && metamagicCost(sorted) <= room) byKey.set(sorted.join(), sorted);
    };
    for (const slot of prepared) add(slot.metamagic);
    add(selected);
    for (const key of allowed) {
      add([key]);
      add(selected.includes(key) ? selected.filter((s) => s !== key) : [...selected, key]);
    }
    return [...byKey.values()].sort((a, b) => metamagicCost(a) - metamagicCost(b));
  }
  const all = [[]];
  for (const key of allowed) {
    for (const entries of all.slice()) {
      if (legalSet([...entries, key]) && metamagicCost(entries) + METAMAGIC[key][1] <= room)
        all.push([...entries, key]);
    }
  }
  return all.sort((a, b) => metamagicCost(a) - metamagicCost(b));
}

// Only effect dice pass here. Saves, attacks, resistance and concentration
// always use their own natural rolls, even for a maximized spell.
export function rollEffectDice(formula, rng, metamagic) {
  const maximize = metamagic?.includes('maximize') && /\d*d\d/i.test(formula);
  const empower = metamagic?.includes('empower') && /\d*d\d/i.test(formula);
  if (!maximize && !empower) return rollDice(formula, rng ? { rng } : {});
  const base = rollDice(formula, { rng: maximize ? (lo, hi) => hi - 1 : rng });
  const ordinary = empower && maximize ? rollDice(formula, { rng }) : base;
  const extra = empower ? Math.floor(ordinary.total / 2) : 0;
  return {
    ...base,
    total: base.total + extra,
    metamagic: {
      base: base.total,
      maximized: !!maximize,
      extra,
      ...(empower && maximize && { ordinary: ordinary.total, rolls: ordinary.rolls }),
    },
  };
}

// Changing the energy affects resistance and immunity, with the same roll
// and save on both halves. Odd points stay with the original damage type.
export function convertEnergy(target, meta) {
  const effect = meta?.map(energyOption).find(Boolean);
  if (!effect || !target.damageSegments?.length) return;
  target.damageSegments = target.damageSegments.flatMap((seg) => {
    if (seg.damageType === effect.name || seg.amount <= 0) return [seg];
    if (!effect.split) return [{ ...seg, damageType: effect.name }];
    const half = Math.floor(seg.amount / 2);
    if (!half) return [seg];
    return [
      { ...seg, amount: seg.amount - half },
      {
        label: '元素法术 · ' + effect.name,
        damageType: effect.name,
        source: 'elemental',
        amount: half,
        rawTotal: half,
        woundType: seg.woundType,
      },
    ];
  });
}

export const concussed = {
  id: 'pf1e-metamagic-concussive',
  name: '震荡法术',
  description: '攻击、豁免、技能 −2。单独属性检定请核对。',
  category: 'debuff',
  icon: 'activity',
  maxStacks: 1,
  scopes: ['actor'],
  changes: ['combat.attack', 'saves.all', 'checks.skills'].map((path) => ({
    target: 'system.' + path,
    value: -2,
    bonusType: 'penalty',
    mode: 'add',
  })),
};

// Apply after resistance and immunity. No damage means no on-damage rider.
export function applyMetamagicRiders({ target, defense, profile, secondary, rng, casterId }) {
  const meta = profile.metamagic || [];
  if (!meta.length || target.totalDamage <= 0) return;
  const has = (...tags) => target.damageSegments.some((s) => s.amount > 0 && tags.includes(s.damageType));
  const rounds = profile.baseLevel;
  const condition = (statusId, duration = rounds, add = false) => {
    if (duration === 0) return;
    const old = target.applyStatuses.find((op) => op.statusId === statusId);
    if (old) {
      if (old.duration && duration)
        old.duration.value = add ? old.duration.value + duration : Math.max(old.duration.value, duration);
      return;
    }
    target.applyStatuses.push({
      statusId,
      trigger: 'always',
      stacks: 1,
      ...(duration && { duration: { unit: 'rounds', value: duration } }),
    });
  };
  if (meta.includes('rime') && has('寒冷')) condition('pf1e-entangled');
  if (meta.includes('flare') && has('火焰', '闪电', '电击')) condition('pf1e-dazzled');
  if (meta.includes('concussive') && has('音波')) condition(concussed.id);
  const checks = target.spellChecks || [target.check];
  const extra = (check) => {
    target.spellChecks = [...(target.spellChecks || [target.check]), check];
  };
  if (meta.includes('burning') && rounds) {
    const element = has('强酸', '酸蚀') ? 'acid' : has('火焰') ? 'fire' : null;
    if (element)
      target.applyStatuses.push({
        statusId: 'pf1e-burn-' + element,
        trigger: 'always',
        stacks: 1,
        duration: { unit: 'rounds', value: 1 },
        pulse: {
          burn: element,
          baseLevel: rounds,
          dc: profile.dc,
          cl: profile.scalingLevel,
          casterId,
          ...(meta.includes('merciful') && { metamagic: ['merciful'] }),
        },
      });
  }
  const original = checks.find((c) => c.kind === 'save');
  for (const [kind, ability, status] of [
    ['dazing', 'will', 'dazed'],
    ['sickening', 'fort', 'sickened'],
    ['thundering', 'fort', 'deafened'],
    ['fearsome', 'will', 'shaken'],
  ]) {
    if (!meta.includes(kind) || !rounds) continue;
    if (
      kind === 'fearsome' &&
      (defense.immunities?.some((t) => ['恐惧', '影响心灵'].includes(t)) ||
        ['pf1e-frightened', 'pf1e-panicked'].some((id) => defense.active?.has(id)))
    )
      continue;
    let save = original;
    if (!save) {
      save = secondary(
        target,
        { kind: 'save', saveAbility: ability, dc: profile.dc, saveOutcome: 'negates' },
        {},
        kind === 'fearsome' ? { fear: true, saveTags: [...(profile.saveTags || []), '恐惧', '影响心灵'] } : {}
      ).check;
      save.label = METAMAGIC[kind][0] + ' · ' + save.label;
      extra(save);
    }
    if (!save.saveSucceeded) condition('pf1e-' + status, rounds, true);
  }
  if (meta.includes('toppling') && has('力场') && Number.isFinite(defense.cmd)) {
    const natural = rollDice('1d20', { rng }).total;
    const modifier = profile.casterLevel + profile.abilityMod;
    const total = natural + modifier,
      hit = natural === 20 || (natural !== 1 && total >= defense.cmd);
    extra({
      kind: 'attack',
      hit,
      natural,
      total,
      modifier,
      targetValue: defense.cmd,
      defenseStat: 'cmd',
      defenseLabel: 'CMD',
      outcome: hit ? 'hit' : 'miss',
      label: `法术击倒 · ${total} vs CMD ${defense.cmd} · ${hit ? '倒地' : '未成功'}`,
    });
    if (hit) condition('pf1e-prone', null);
  }
}
