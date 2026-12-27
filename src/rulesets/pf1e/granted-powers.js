import { resolveAbilityProfile, abilityAction } from './ability-card.js';
import { activeFeatures, featureRule } from './gear.js';
import { careerPoolForGranted, findSkill, grantPool } from './careers.js';
import { registerReactions } from './reactions.js';
import { registerUtilityPowers, planUtility } from './utility-powers.js';
import { wildShapes, spellForms } from './forms.js';
import { aidOptions } from './aid.js';
import { configurePowerCheck, allSkillPaths } from './power-checks.js';
import { checkCard } from '../../actions/rule-card-pack.js';

const prefix = 'pf1e-power-';
const definitions = new Map();
const byFeature = new Map();
function power(key, source, career, label, build) {
  const id = prefix + key;
  if (definitions.has(id)) throw new Error('重复职业能力 ' + id);
  const entry = { id, source, career, label, build };
  definitions.set(id, entry);
  if (!byFeature.has(source)) byFeature.set(source, []);
  byFeature.get(source).push(entry);
}

const change = (path, value, bonusType = 'untyped', when) => ({
  target: 'system.' + path,
  mode: 'add',
  value,
  bonusType,
  ...(when && { when }),
});
const buff = (changes, rounds = 1) => ({ modifier: { trigger: 'always', changes, rounds } });
const damage = (formula, damageType, multiplyOnCrit = false) => ({
  damage: [{ formula, damageType, multiplyOnCrit }],
});
const attack = (attackType) => ({ kind: 'attack', attackType, defenseStat: 'touchAc', bonus: 0 });
const targets = (rangeMeters, maxTargets = 64) => ({
  rangeMeters,
  targeting: { mode: maxTargets === 1 ? 'single' : 'multi', maxTargets, includeAllies: true, includeSelf: true },
});
const perRound = '每次消耗一轮。需要持续时可在下一轮继续使用。';
const daily = (id, name, max = 1) => ({ id: 'power-' + id, name, max });

power('arcane-strike', 'chm-feat-奥术打击', null, '奥术打击', ({ system, derived }) => {
  const sources = derived?.spellcasting?.sources || system.spellcasting?.sources || [];
  const cl = Math.max(0, ...sources.filter((s) => s.tradition === 'arcane').map((s) => s.casterLevel || 0));
  return {
    turnKind: 'swift',
    free: true,
    effects: buff([change('combat.weaponDamage', Math.min(5, 1 + Math.floor(cl / 5)))]),
    note:
      '迅捷动作，武器视为魔法武器。' +
      (cl ? '按奥术 CL ' + cl + ' 结算。' : '缺少奥术职业记录，暂按基础加值，请核对。'),
  };
});

power('favored', 'chm-trait-受眷者', null, '受眷者', () => ({
  turnKind: 'swift',
  pool: daily('favored', '受眷者'),
  effects: buff([change('saves.all', 1, 'trait')]),
  note: '迅捷动作，持续 1 轮。',
}));

for (const [career, source, label] of [
  ['barbarian', 'bbn-rage', '狂暴'],
  ['bloodrager', 'bloodrager-1-3', '血怒'],
  ['unchained-barbarian', 'unchained-barbarian-1-2', '解放狂暴'],
]) {
  power(career, source, career, label, ({ rank, hd }) => {
    const n = rank + 1;
    const unchained = career === 'unchained-barbarian';
    const main = unchained
      ? [change('combat.meleeAttack', n), change('combat.weaponDamage', n, 'untyped', 'melee')]
      : [change('attributes.str', 2 * n, 'morale'), change('attributes.con', 2 * n, 'morale')];
    return {
      effects: buff([
        ...main,
        change('saves.will', n, unchained ? 'untyped' : 'morale'),
        change('defense.ac', -2, 'penalty'),
      ]),
      ...(unchained && { temp: n * hd }),
      note: perRound + '请核对疲乏、施法和技能限制。' + (unchained ? '投掷武器和再次进入狂暴的间隔请核对。' : ''),
    };
  });
}

power('courage', 'bard-1-7', 'bard', '激发勇气', ({ rank }) => ({
  ...targets(0),
  effects: buff([change('combat.attack', rank, 'competence'), change('combat.weaponDamage', rank, 'competence')]),
  note: perRound + '选择能感知表演的友方，抗恐惧、魅惑豁免同时提高。',
}));
power('heroics', 'bard-15-2', 'bard', '激发豪情', ({ level }) => ({
  ...targets(9, 1 + Math.floor((level - 15) / 3)),
  effects: buff([change('defense.ac', 4, 'dodge'), change('saves.all', 4, 'morale')]),
  note: perRound + '须同时看见和听见表演。',
}));

for (const [career, source, label] of [
  ['paladin', 'pal-lay-on-hands', '圣疗'],
  ['antipaladin', 'antipaladin-2-2', '堕落之触'],
  ['warpriest', 'warpriest-2-1', '热诚'],
]) {
  for (const hurt of [false, true])
    power(
      career + (hurt ? '-touch' : '-heal'),
      source,
      career,
      label + (hurt ? ' · 接触伤害' : ' · 治疗'),
      ({ rank, level }) => {
        const n = career === 'warpriest' ? rank : Math.floor(level / 2);
        const formula = Math.max(1, n) + 'd6';
        return {
          ...targets(1.5, 1),
          ...(hurt && { check: attack('touch') }),
          effects: hurt
            ? damage(formula, career === 'paladin' ? '正能量' : career === 'antipaladin' ? '负能量' : '能量')
            : { healing: formula },
          note: '请确认能量方向、活物或不死目标以及附加效果。',
        };
      }
    );
}

for (const [career, source, label] of [
  ['cleric', 'clr-channel', '引导能量'],
  ['paladin', 'paladin-4-1', '引导正能量'],
  ['antipaladin', 'antipaladin-4-1', '引导负能量'],
  ['warpriest', 'warpriest-4-1', '引导能量'],
]) {
  for (const extra of career === 'paladin' ? [false, true] : [false]) {
    for (const hurt of [false, true])
      power(
        career + (extra ? '-extra' : '') + '-channel-' + (hurt ? 'harm' : 'heal'),
        source,
        career,
        (extra ? '额外' : '') + label + (hurt ? ' · 伤害' : ' · 治疗'),
        ({ rank, level, mod, has }) => {
          if (extra && !has('chm-feat-额外引导')) return null;
          const n =
            career === 'warpriest' ? Math.floor((level + 1) / 3) : career === 'cleric' ? rank : Math.ceil(level / 2);
          const formula = Math.max(1, n) + 'd6';
          const dc =
            10 +
            Math.floor(level / 2) +
            mod(career === 'warpriest' ? 'wis' : 'cha') +
            (has('chm-feat-精通导能') ? 2 : 0) +
            (has('chm-trait-圣能渠') ? 1 : 0);
          return {
            ...targets(9),
            shared: true,
            amount: career === 'cleric' || extra ? 1 : 2,
            ...(extra && { pool: daily('channel-positive', '额外正能量引导', 2) }),
            ...(hurt && { check: { kind: 'save', saveAbility: 'will', dc, saveOutcome: 'half' } }),
            effects: hurt ? damage(formula, '能量') : { healing: formula },
            note: '选择 30 尺内同类目标，可包含自己。请核对正负能量、目标种类与选择引导。',
          };
        }
      );
  }
}

power('bomb', 'alchemist-1-2', 'alchemist', '炼金炸弹', ({ rank, mod, has }) => {
  const n = mod('int');
  const direct = n + (has('chm-trait-爆破狂') ? Math.max(1, Math.floor(rank / 2)) : 0);
  return {
    ...targets(6, 1),
    check: attack('ranged_touch'),
    effects: {
      damage: [
        { formula: '1d6' + (direct >= 0 ? '+' : '') + direct, damageType: '火焰', multiplyOnCrit: true },
        ...(rank > 1 ? [{ formula: rank - 1 + 'd6', damageType: '火焰', multiplyOnCrit: false }] : []),
      ],
    },
    note: '自动结算第一射程增量内的直击。溅射基础伤害 ' + Math.max(0, rank + n) + '，落点与遮挡请核对。',
  };
});

for (const [key, other, name] of [
  ['str', 'int', '力量'],
  ['dex', 'wis', '敏捷'],
  ['con', 'cha', '体质'],
]) {
  power('mutagen-' + key, 'alchemist-1-4', 'alchemist', '突变药剂 · ' + name, ({ level, has }) => ({
    pool: daily('mutagen', '突变药剂（已调制）'),
    effects: buff(
      [
        change('attributes.' + key, 4, 'alchemical'),
        change('attributes.' + other, -2, 'penalty'),
        change('defense.ac', 2, 'naturalArmor'),
      ],
      level * (has('chm-trait-持久身') ? 110 : 100)
    ),
    note: '先调制药剂，同一时间只能储备一份。再次调制后在资源栏补回。',
  }));
}

power('ki-guard', 'mnk-ki-pool', 'monk', '气 · 闪避', () => ({
  turnKind: 'swift',
  effects: buff([change('defense.ac', 4, 'dodge')]),
  note: '迅捷动作，持续一轮。',
}));
for (const [career, source] of [
  ['monk', 'mnk-ki-pool'],
  ['ninja', 'ninja-2-2'],
]) {
  power('ki-speed-' + career, source, career, '气 · 加速', () => ({
    turnKind: 'swift',
    effects: buff([change('combat.speedFeet', 20)]),
    note: '迅捷动作，持续一轮。',
  }));
}

for (const [career, source, alignment] of [
  ['paladin', 'pal-smite-evil', '邪恶'],
  ['antipaladin', 'antipaladin-1-3', '善良'],
]) {
  const label = '制裁' + alignment;
  power('smite-' + career, source, career, label, ({ level, rank, mod }) => ({
    pool: daily('smite-' + career, label, rank),
    ...targets(0, 1),
    effects: buff([], null),
    smite: { alignment, level, attack: Math.max(0, mod('cha')) },
    note:
      '选择视野内的' +
      alignment +
      '目标。命中与偏斜 AC 加魅力加值，伤害加职业等级并穿透伤害减免。目标死亡或休息时请解除。',
  }));
}

power('wholeness', 'monk-7-2', 'monk', '混元体', ({ level }) => ({
  amount: 2,
  effects: { healing: String(level) },
}));
for (const [career, source] of [
  ['monk', 'mnk-ki-pool'],
  ['unchained-monk', 'unchained-monk-3-2'],
  ['ninja', 'ninja-2-2'],
]) {
  power('ki-strike-' + career, source, career, '气 · 追加攻击', () => ({
    turnKind: 'swift',
    effects: buff([]),
    note: '迅捷动作，' + (career === 'ninja' ? '全力攻击' : '疾风连击') + '时以最高命中额外攻击一次，限本轮。',
  }));
}
power('ki-stealth', 'ninja-2-2', 'ninja', '气 · 隐匿', () => ({
  turnKind: 'swift',
  effects: buff([]),
  note: '迅捷动作，隐匿检定获得 +4 洞察加值，持续一轮。',
}));

power('stabilize', 'chm-trait-救死师', null, '救死师', () => ({
  turnKind: 'standard',
  ...targets(1.5, 1),
  free: true,
  effects: { applyStatuses: [{ statusId: 'pf1e-stabilized', trigger: 'always', rounds: null }] },
}));

for (const [key, label, note] of [
  ['any', '灵感力'],
  ['logic', '逻辑学'],
  ['untrained', '遍历者', '请核对未受训时能否完成该任务。'],
  ['dream', '梦境暗示', '请确认危险与梦境相符。默认采用较高点数。'],
  ['insight', '被背叛', '仅限评估气氛。双骰取低且不能重掷。'],
  ['lore', '凭依者'],
  ['alchemy', '调和师', '用于检定之前。若检定后再决定使用，请交由 GM 核对。'],
]) {
  power('check-' + key, 'chm-trait-' + label, null, label, () => ({
    ...(key === 'insight' ? { free: true } : { pool: daily(key, label) }),
    checkMode: key,
    note,
    effects: {},
  }));
}
power('tremor', 'chm-trait-谛听', null, '谛听', ({ level }) => ({
  turnKind: 'swift',
  pool: daily('tremor', '谛听', Math.min(5, 1 + Math.floor(level / 5))),
  effects: buff([]),
  note: '震颤感知 60 尺，持续 1 轮。请核实是否通过地面接触。',
}));

for (const [key, source, label] of [
  ['wild-shape', 'drd-wild-shape', '荒野变形'],
  ['faces', 'druid-13-1', '千面万相'],
]) {
  power(key, source, 'druid', label, ({ level, rank, choice }) => {
    const wild = key === 'wild-shape';
    const shapes = wild ? wildShapes(level) : level >= 13 ? spellForms('pf1e-power-faces') : [];
    if (!shapes.length) return;
    const selected = shapes.find((o) => o.id === choice);
    const effects = buff(selected?.rule.modifiers || [], wild ? level * 600 : null);
    if (selected) effects.modifier.name = label + ' · ' + selected.name;
    return {
      options: shapes.map(({ id, name }) => ({ id, name })),
      shapeLevel: level,
      effects,
      ...(wild && level < 20
        ? { pool: daily(key, label, Math.min(rank, Math.floor(level / 2) - 1)) }
        : { free: true }),
      note:
        (wild ? '选择熟悉的形态，持续每级 1 小时。' : '随意改变外形，直到解除。') +
        '已计算体型、属性和天生护甲。天生攻击、形态特有能力与装备适用性请核对。',
    };
  });
}

power('brutality', 'chm-feat-狂暴猛击', null, '狂暴猛击', ({ system, derived }) => {
  const career =
    derived?.combat.raging ||
    ['barbarian', 'unchained-barbarian', 'bloodrager'].find((id) =>
      system.classes.some((c) => (c.classPackId || c.id) === id)
    );
  return {
    turnKind: 'swift',
    resourceId: 'career-' + (career || 'barbarian'),
    amount: 3,
    effects: buff([]),
    blocked: !derived?.combat.raging ? '请先进入狂暴或血怒' : undefined,
    note: '迅捷动作，额外消耗 3 轮狂暴。近战须启用猛力攻击。投掷时请核对本轮已使用猛力攻击。',
  };
});

power('defense', 'pf1e-defense', null, '防御姿态', ({ system, has, derived, choice }) => {
  const trained = findSkill(system.skills,'acrobatics')?.ranks >= 3;
  const feat = (name) => has('chm-feat-' + name);
  const extra = Number(has('chm-trait-剑豪之眼')) + Number(feat('白鹤拳')) + 2 * Number(feat('谨慎战斗'));
  const penalty = feat('白鹤弹腿') ? 1 : feat('白鹤拳') ? 2 : 4;
  const total = (trained ? 6 : 4) + extra;
  const fight = (trained ? 3 : 2) + extra;
  const full = choice === 'total';
  const changes = [change('defense.ac', full ? total : fight, 'dodge')];
  if (!full) changes.push(change('combat.attack', -penalty, 'penalty'));
  if (feat('双武器防御')) changes.push(change('defense.ac', 2, 'shield'));
  if (feat('本能防守'))
    changes.push(change('saves.ref', Math.floor(total / 2)), change('combat.cmd', Math.floor(total / 2)));
  return {
    free: true,
    effects: buff(changes),
    stance: true,
    blocked: derived?.combat.defending ? '已处于防御姿态，请先解除或等到下轮' : undefined,
    options: [
      { id: 'fight', name: '防御式战斗 · 命中 −' + penalty + '，闪避 +' + fight },
      { id: 'total', name: '全防御 · 闪避 +' + total },
    ],
    note: '持续 1 轮。全防御期间不能普通攻击，特殊借机、施法限制与动作时机请核对。',
  };
});

power('aid', 'pf1e-aid', null, '协助他人', ({ has }) => ({
  free: true,
  aid: has,
  rangeMeters: 0,
  targeting: { mode: 'multi', includeAllies: true, includeSelf: false, maxTargets: 2 },
  effects: buff([]),
  note: '先选受援者，再选对手。普通协助使用标准动作，保镖消耗借机次数，迅捷协助使用迅捷动作。请核实阵营和动作时机。',
}));

registerUtilityPowers(power);
registerReactions(power, buff);

function grants(system, derived, choice) {
  const byId = new Map(activeFeatures(system).map(({ rule }) => [rule.id, rule]));
  if ([...byId.values()].some((r) => r.guard)) byId.set('pf1e-defense', { name: '防御姿态' });
  if ([...byId.values()].some((r) => r.aid)) byId.set('pf1e-aid', { name: '协助他人' });
  const legacy = system.resources.find((r) => r.id === 'channel-energy');
  if (legacy && !byId.has('clr-channel') && !system.features.some((f) => (f.ruleId || f.id) === 'clr-channel')) {
    byId.set('clr-channel', { name: '引导能量', classId: 'cleric' });
  }
  const mod = (key) => derived?.abilities[key]?.mod ?? Math.floor((system.attributes[key] - 10) / 2);
  const result = new Map();
  for (const [source, grant] of byId) {
    for (const entry of byFeature.get(source) || []) {
      const { career, id, label, build } = entry;
      const level = career
        ? system.classes.find((c) => (c.classPackId || c.id) === career)?.level
        : system.identity.level;
      if (career && !level) continue;
      const ranks = [...byId.values()]
        .filter((r) => r.classId === career && r.name === grant.name && r.powerRank)
        .map((r) => r.powerRank);
      const rank = Math.max(1, ...ranks, ...(source === 'clr-channel' && legacy ? [Math.ceil(level / 2)] : []));
      const spec = build({
        system,
        derived,
        choice,
        level,
        rank,
        hd: system.identity.level,
        mod,
        has: (key) => byId.has(key),
      });
      if (!spec) continue;
      const resourceId =
        spec.resourceId || spec.pool?.id || (career === 'cleric' && legacy ? legacy.id : 'career-' + career);
      const card = {
        mode: 'active',
        type: 'ability',
        grantedBy: source,
        id,
        name: label,
        targeting: spec.targeting || { mode: 'self' },
        rangeMeters: spec.rangeMeters || 0,
        check: spec.check || { kind: 'none' },
        effects: spec.effects,
        ...(!spec.free && { cost: { type: 'resource', resourceId, amount: spec.amount || 1 } }),
      };
      result.set(id, { card, spec, entry });
    }
  }
  return result;
}

// This namespace is derived from canonical features only. Never import a
// detached, editable copy or trust an amount from a saved display action.
export function powerReference(id) {
  const entry = definitions.get(id);
  return entry ? { mode: 'active', type: 'ability', id, grantedBy: entry.source, name: entry.label } : null;
}

// Read-only identities for resource indexing. Do not expose the builders
// or offer these derived powers as independently learnable actions.
export function grantedPowerReferences() {
  return Array.from(definitions.keys(), powerReference);
}

function applyExtraUses(system) {
  const bonuses = new Map();
  for (const { rule, entry } of activeFeatures(system)) {
    if (!rule.capacity) continue;
    const resource = system.resources.find((res) =>
      rule.capacity.ids.some((key) => res.id === 'career-' + key || (key === 'cleric' && res.id === 'channel-energy'))
    );
    if (!resource) continue;
    const count = rule.select === 'investments' && rule.options.includes(entry.choice) ? Number(entry.choice) : 1;
    bonuses.set(resource.id, (bonuses.get(resource.id) || 0) + count * rule.capacity.amount);
  }
  for (const { id } of system.resources) {
    const rt = system.runtime.resources[id];
    const bonus = bonuses.get(id) || 0;
    if (!rt || (rt.featCapacity || 0) === bonus) continue;
    // Store excess use separately when a feat is switched off after spending
    // its last charge. Neither re-enabling nor reloading grants free uses.
    const balance = rt.current + bonus - (rt.featCapacity || 0) - (rt.usedExtra || 0);
    rt.current = Math.max(0, balance);
    if (balance < 0) rt.usedExtra = -balance;
    else delete rt.usedExtra;
    if (bonus) rt.featCapacity = bonus;
    else delete rt.featCapacity;
  }
}

export function syncPowers(system) {
  if (
    !system.actions.some((a) => definitions.has(a?.id)) &&
    !activeFeatures(system).some(({ rule }) => rule.guard || rule.aid || byFeature.has(rule.id)) &&
    !system.resources.length
  )
    return system;
  system.actions = system.actions.filter((a) => !definitions.has(a?.id));
  const granted = grants(system);
  const pools = new Set();
  for (const { card, spec, entry } of granted.values()) {
    const id = card.cost?.resourceId;
    const existing = system.resources.find((r) => r.id === id);
    const runtime = system.runtime.resources[id];
    if (id && (!existing || (spec.pool && runtime?.grantedBy && spec.pool.max !== existing.max))) {
      const pool = spec.pool || careerPoolForGranted(system, spec.resourceId?.slice(7) || entry.career);
      if (!pool) continue;
      grantPool(system, pool);
      if (spec.pool) system.runtime.resources[id].grantedBy = entry.source;
    }
    if (id) pools.add(id);
    const action = abilityAction(card);
    action.description = spec.note;
    system.actions.push(action);
  }
  // A disabled library card withdraws its native feature but still owns its
  // daily allowance. Only the last removal may discard the spent balance.
  system.resources = system.resources.filter(({ id }) => {
    const source = system.runtime.resources[id]?.grantedBy;
    if (
      !source ||
      !byFeature.has(source) ||
      !id.startsWith('power-') ||
      pools.has(id) ||
      system.features.some((f) => (f.ruleId || f.id) === source) ||
      system.cardLibrary?.some(({ pack }) => pack.cards.some(card => featureRule(card.modules?.passive?.ref)?.id === source))
    )
      return true;
    delete system.runtime.resources[id];
    return false;
  });
  applyExtraUses(system);
  return system;
}

export function resolvePower(actor, id, getDerived, choice, values) {
  const granted = grants(actor.system, getDerived(), choice).get(id);
  checkCard(
    granted && actor.system.actions.some((a) => a.id === id),
    '该能力需要已启用的职业特性或资源',
    'ability_not_learned'
  );
  const { card, spec } = granted;
  const profile = resolveAbilityProfile(card, getDerived);
  // The grant determines the action type. spec.free only waives the resource cost.
  if (spec.turnKind) profile.turnKind = spec.turnKind;
  if (profile.definition && !profile.definition.changes.length) profile.definition.description = spec.note;
  profile.gmNotes = spec.note ? [spec.note] : [];
  if (spec.utility) {
    const features = new Set(activeFeatures(actor.system).map((f) => f.rule.name));
    planUtility(profile, spec.utility, getDerived(), (n) => features.has(n), values, choice);
  }
  if (spec.reaction) profile.reaction = spec.reaction;
  if (spec.shapeLevel) profile.shapeLevel = spec.shapeLevel;
  if (spec.blocked) profile.blocked = spec.blocked;
  if (spec.options) {
    profile.effectOptions = spec.options;
    profile.effectChoice = spec.options.find((o) => o.id === choice)?.id;
  }
  if (spec.aid) {
    Object.assign(profile, { aid: true, ...aidOptions(spec.aid, choice) });
    if (profile.effectChoice === 'guard') profile.turnKind = 'opportunity';
    if (['swift-attack', 'swift-defend'].includes(profile.effectChoice)) profile.turnKind = 'swift';
  }
  if (spec.checkMode) {
    const selected = actor.system.features.find((f) => (f.ruleId || f.id) === card.grantedBy)?.choice;
    configurePowerCheck(profile, spec.checkMode, getDerived({ previewSkillPaths: allSkillPaths }), choice, selected);
  }
  return {
    ...profile,
    mode: spec.note ? 'assisted' : 'automatic',
    sharedRoll: spec.shared,
    ...(spec.smite && { smite: spec.smite }),
    ...(spec.temp && { pool: { kind: 'temp', amount: spec.temp } }),
  };
}
