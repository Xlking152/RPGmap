import { namedSkillId } from './skill-checks.js';

export const crafting = [
  ['scroll', '抄写卷轴', 25, 9],
  ['potion', '调制药剂', 50, 3],
  ['wand', '制造魔杖', 750, 4, 50],
  ['staff', '制造法杖', 0, 0, 10],
  ['rod', '制造权杖'],
  ['ring', '锻造戒指'],
  ['wondrous', '制造奇物'],
  ['gear', '制造魔法武器和防具'],
  ['construct', '制造构装体'],
];
export function registerUtilityPowers(power) {
  for (const [kind, name] of crafting) {
    power('craft-' + kind, 'chm-feat-' + name, null, name, () => ({
      free: true,
      effects: {},
      utility: kind,
      note: '请确认法术与物品先决条件、所选技能和额外组件。这里仅试算或记录检定，不扣款、不发物品。',
    }));
  }
  power('leadership', 'chm-feat-领导力', null, '领导力', () => ({
    free: true,
    effects: {},
    utility: 'leadership',
    note: '声誉、组织、阵营等条件由 GM 确认。人数按 1 至 6 级排列。',
  }));
}

function numeric(id, label, min, max, value, step = 1) {
  return { id, label, min, max, value, step };
}
export function readPowerInputs(profile, fields, raw) {
  const list = fields.map((f) => ({ ...f }));
  profile.powerInputs = list;
  if (
    raw !== undefined &&
    (!raw ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      Object.keys(raw).some((k) => !list.some((f) => f.id === k)))
  )
    profile.blocked = '此动作包含不适用的参数';
  for (const field of list) {
    const { id, label, min, max, step } = field;
    if (!raw || !Object.hasOwn(raw, id)) continue;
    const n = raw[id];
    if (!Number.isFinite(n) || n < min || n > max || Math.abs(Math.round(n / step) - n / step) > 1e-5) {
      profile.blocked = label + '需在 ' + min + ' 至 ' + max + ' 范围内，步长 ' + step;
    } else field.value = n;
  }
  return Object.fromEntries(list.map((f) => [f.id, f.value]));
}

// Core Rulebook, Leadership. The cohort and follower adjustments can differ.
const cohorts = [0, 0, 1, 2, 3, 3, 4, 5, 5, 6, 7, 7, 8, 9, 10, 10, 11, 12, 12, 13, 14, 15, 15, 16, 17, 17];
const followers = [
  [5],
  [6],
  [8],
  [10, 1],
  [15, 1],
  [20, 2, 1],
  [25, 2, 1],
  [30, 3, 1, 1],
  [35, 3, 1, 1],
  [40, 4, 2, 1, 1],
  [50, 5, 3, 2, 1],
  [60, 6, 3, 2, 1, 1],
  [75, 7, 4, 2, 2, 1],
  [90, 9, 5, 3, 2, 1],
  [110, 11, 6, 3, 2, 1],
  [135, 13, 7, 4, 2, 2],
];
function leadership(profile, stats, raw) {
  const level = stats.system.identity.level;
  const base = level + stats.abilities.cha.mod;
  const { cohort, following } = readPowerInputs(
    profile,
    [numeric('cohort', '部属修正', -100, 100, 0), numeric('following', '追随者修正', -100, 100, 0)],
    raw
  );
  const cohortLevel = Math.max(0, Math.min(level - 2, cohorts[Math.min(25, base + cohort)] || 0));
  const row = followers[Math.min(25, base + following) - 10] || [];
  const counts = Array.from({ length: 6 }, (_, i) => row[i] || 0);
  profile.calculation = {
    base,
    cohortLevel,
    followers: counts,
    summary: '领导力 ' + base + ' · 部属上限 ' + cohortLevel + ' 级 · 追随者 ' + counts.join(' / '),
  };
  if (level < 7) profile.gmNotes.push('未满 7 级，请核实取得此专长的条件。');
}

export function planUtility(profile, kind, stats, has, raw, choice) {
  if (kind === 'leadership') return leadership(profile, stats, raw);
  const [, , rate, highest, charges] = crafting.find((row) => row[0] === kind);
  const daily = kind === 'potion' || kind === 'scroll';
  const cl = Math.max(
    1,
    stats.spellcasting.casterLevel,
    ...stats.spellcasting.sources.map((s) => s.casterLevel || 0)
  );
  const fields = [
    numeric('level', '物品 CL', 1, 1000, cl),
    rate
      ? numeric('rank', '法术环级', 0, highest, 1)
      : numeric('price', kind === 'gear' ? '附魔价格 gp' : '基础价格 gp', 0.01, 1e9, 1000, 0.01),
    numeric('extra', kind === 'wand' ? '每次材料 gp' : '额外成本 gp', 0, 1e9, 0, 0.01),
    numeric('missing', '缺少的条件', 0, 100, 0),
    numeric('rush', '加急', 0, 1, 0),
  ];
  if (['gear', 'wondrous', 'ring', 'rod'].includes(kind)) fields.push(numeric('repair', '修复', 0, 1, 0));
  if (has('工艺协作')) fields.push(numeric('team', '协作制造', 0, 1, 0));
  const v = readPowerInputs(profile, fields, raw);
  const price = rate ? (v.rank || 0.5) * v.level * rate : v.price;
  const short = daily && price <= 250;
  const dc = 5 + v.level + 5 * (v.missing + (short ? 0 : v.rush));
  const hours = (short ? 2 : Math.ceil(price / 1000) * (v.rush ? 4 : 8)) / (v.repair ? 2 : 1) / (v.team ? 2 : 1);
  const total = price / (v.repair ? 4 : 2) + v.extra * (kind === 'wand' ? 50 : 1);
  const days = Math.ceil(hours / 8);
  const summary =
    '基础价 ' +
    price +
    ' gp · 成本 ' +
    Number(total.toFixed(4)) +
    ' gp · ' +
    hours +
    ' 小时（' +
    days +
    ' 天） · DC ' +
    dc +
    (charges ? ' · ' + charges + ' 发充能' : '');
  profile.calculation = {
    price,
    cost: Number(total.toFixed(4)),
    hours,
    days,
    dc,
    ...(charges && { charges }),
    summary,
  };
  if (rate || kind === 'staff') profile.gmNotes.push('法术要求不可用提高 DC 代替。请核对本环最低施法者等级。');
  if (kind === 'gear') profile.gmNotes.push('精制底材另计。');
  const skills = [];
  for (const skill of stats.checks.skills) {
    const key = namedSkillId(skill);
    if (!['craft', 'spellcraft', 'profession'].includes(key) || (key === 'spellcraft' && !skill.ranks)) continue;
    const extra =
      key === 'craft' &&
      has('铸魔师') &&
      !skill.calculation.activeBonuses.some((b) => b.bonusType === 'trait' && b.value > 0)
        ? 1
        : 0;
    const bonus = skill.total + extra + (v.team ? 2 : 0);
    skills.push({
      id: 'check-' + skill.id,
      name: skill.name + (bonus >= 0 ? ' +' : ' ') + bonus,
      label: skill.name,
      bonus,
      dc,
      expression: '1d20' + (bonus > 0 ? '+' + bonus : bonus || ''),
      craft: true,
    });
  }
  profile.effectOptions = [{ id: 'estimate', name: '只记录预算' }, ...skills.map(({ id, name }) => ({ id, name }))];
  const picked = skills.find((s) => s.id === choice);
  if (picked) profile.powerCheck = picked;
  profile.effectChoice = choice == null || choice === 'estimate' ? 'estimate' : picked?.id;
}
