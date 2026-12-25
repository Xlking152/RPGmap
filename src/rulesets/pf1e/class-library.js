// Explicit class catalogue IDs. Rank is taken from the most advanced
// enabled row in each progression, never accumulated from earlier rows.
export const classRules = new Map();

function register(ids, name, hint, properties = {}) {
  for (const id of ids.split(' ')) {
    if (classRules.has(id)) throw new Error('重复职业规则 ' + id);
    classRules.set(id, { id, category: 'classFeature', name, hint, modifiers: [], mode: 'automatic', ...properties });
  }
}

const ranksFor = {
  sneak: ['偷袭', '夹击或对手失去敏捷加值时追加精确伤害，远程限 30 尺。掩蔽及特殊免疫请确认。'],
  trapSense: ['陷阱感知', '陷阱反射及陷阱攻击的闪避 AC 提高。'],
  dangerSense: ['感知危险', '陷阱反射及陷阱攻击的闪避 AC 提高，伏击察觉另计。'],
  reduction: ['伤害减免', '物理伤害减免，逐击取可用的最高减免值。'],
  nimble: ['闪避加值', '轻甲或无甲时的闪避 AC，失去敏捷加值时无效。'],
  poison: ['毒素抗力', '抵抗毒素时的豁免加值。'],
  reaction: ['快速反应', '先攻加值。'],
};

function ranks(group, classId, progression) {
  progression.split(' ').forEach((part, index) => {
    const [key, n] = part.split(':');
    const rank = n ? Number(n) : index + 1;
    const [name, hint] = ranksFor[group];
    register(
      /^\d/.test(key) ? classId + '-' + key : key,
      name,
      hint + ' 当前 ' + rank + (group === 'sneak' ? 'd6' : ' 点') + '。',
      {
        classId,
        group,
        rank,
        ...(['sneak', 'dangerSense', 'trapSense'].includes(group) && { mode: 'assisted' }),
      }
    );
  });
}

ranks('trapSense', 'barbarian', 'bbn-trap-sense 6-2 9-1 12-2 15-1 18-2');
ranks('trapSense', 'rogue', '3-2 6-2 9-2 12-2 15-2 18-2');
ranks('trapSense', 'investigator', '3-3 6-2 9-2 12-2 15-2 18-2');
ranks('trapSense', 'prestige-751', '1-2 4-2 7-2 10-2');
ranks('trapSense', 'prestige-extra-1069-1', '2-2 5-2 8-1');
ranks('reduction', 'barbarian', 'bbn-dr 10-2 13-1 16-2 19-1');
ranks('reduction', 'bloodrager', '7-2 10-2 13-2 16-2 19-1');
ranks('reduction', 'skald', '9-2 14-1 19-1');
ranks('reduction', 'unchained-barbarian', '7-1 10-2 13-1 16-2 19-1');
ranks('reduction', 'prestige-148', '5-1 7-1:3 10-2:5');
ranks('sneak', 'rogue', 'rog-sneak-attack 3-1 5-1 7-1 9-1 11-1 13-1 15-1 17-1 19-1');
ranks('sneak', 'ninja', '1-1 3-1 5-1 7-1 9-1 11-1 13-1 15-1 17-1 19-1');
ranks('sneak', 'slayer', '3-1 6-2 9-1 12-2 15-2 18-2');
ranks('sneak', 'unchained-rogue', '1-2 3-3 5-2 7-1 9-2 11-2 13-1 15-3 17-1 19-2');
ranks('sneak', 'arcane-trickster', '2-1 4-1 6-1 8-1 10-1');
ranks('sneak', 'assassin', '1-1 3-1 5-1 7-1 9-1');
ranks('sneak', 'prestige-145', '1-3 4-3 7-1 10-2');
ranks('sneak', 'prestige-289', '3-1 8-1');
ranks('sneak', 'prestige-292', '1-1 4-2 7-1 10-2');
ranks('sneak', 'prestige-681', '2-1 5-2 8-1');
ranks('sneak', 'prestige-687', '2-2 4-2 6-2 8-2 10-2');
ranks('sneak', 'prestige-743', '2-2 6-2 10-2');
ranks('sneak', 'prestige-751', '3-2 6-2 9-1');
ranks('sneak', 'prestige-753', '1-3 4-2 7-2 10-2');
ranks('sneak', 'prestige-787', '1-2 5-2 9-2');
ranks('sneak', 'prestige-790', '5-1 10-1');
ranks('sneak', 'prestige-792', '3-1 6-2 9-2');
ranks('sneak', 'prestige-extra-1071-4', '1-2 4-2 7-1 10-2');
ranks('sneak', 'prestige-extra-1073-1', '3-2 6-2 9-2');
ranks('sneak', 'prestige-extra-1707-1', '1-1 4-1 7-1 10-1');
ranks('sneak', 'prestige-extra-1757-1', '2-2 4-2');
ranks('poison', 'alchemist', '2-2:2 5-2:4 8-2:6');
ranks('poison', 'investigator', '2-2:2 5-2:4 8-1:6');
ranks('poison', 'assassin', '2-1 4-1 6-1 8-1 10-1');
ranks('poison', 'prestige-790', '1-2:2 4-1:4 7-1:6');
ranks('nimble', 'gunslinger', '2-1 6-1 10-1 14-1 18-1');
ranks('nimble', 'brawler', '4-1 9-1 13-1 18-1');
ranks('nimble', 'swashbuckler', '3-2 7-2 11-2 15-2 19-2');
ranks('dangerSense', 'unchained-barbarian', '3-1 6-2 9-1 12-2 15-1 18-2');
ranks('dangerSense', 'unchained-rogue', '3-1 6-1 9-1 12-1 15-1 18-1');
ranks('reaction', 'duelist', '2-1:2 8-1:4');

const assisted = { mode: 'assisted' };
register(
  'bbn-fast-movement bloodrager-1-4 unchained-barbarian-1-1',
  '快速移动',
  '未穿重甲且非重载时陆地基础速度 +10 尺。',
  { fast: true }
);
register('monk-3-1 unchained-monk-3-1', '快速移动', '无甲且轻载时每 3 级陆地速度获得 +10 尺增强加值。', {
  monkSpeed: true,
});
register('mnk-unarmed unchained-monk-1-4', '徒手打击', '徒手伤害骰随武僧等级和体型提高。', { fists: true });
register('brawler-1-4', '徒手打击', '徒手伤害骰随拳师等级和体型提高。', { fists: true });
register(
  'mnk-evasion rog-evasion unchained-rogue-2-1 unchained-monk-2-2 shadowdancer-2-1',
  '反射闪避',
  '轻甲或无甲下，反射减半的效果豁免成功时免伤。无助时失效。',
  { evasion: 1 }
);
register('rng-evasion', '反射闪避', '中甲或更轻装甲下，反射减半效果豁免成功时免伤。', { evasion: 1, medium: true });
register(
  'monk-9-1 unchained-monk-9-1 shadowdancer-10-1',
  '精通反射闪避',
  '反射减半的效果成功免伤，失败也只受一半伤害。',
  { evasion: 2 }
);
register('ranger-16-1', '精通反射闪避', '中甲或更轻时，反射减半的效果成功免伤，失败也只受一半伤害。', {
  evasion: 2,
  medium: true,
});
register(
  'bbn-uncanny-dodge rog-uncanny-dodge ninja-4-2 bloodrager-2-1 skald-4-2 unchained-barbarian-2-2 unchained-rogue-4-3 assassin-2-2 shadowdancer-2-3 prestige-148-3-1 prestige-689-5-1',
  '直觉闪避',
  '措手不及时仍保留敏捷加值。被束缚等其他失敏原因照常处理。',
  { uncanny: true, ...assisted }
);
register(
  'bbn-improved-uncanny rogue-8-2 ninja-8-2 bloodrager-5-1 skald-8-1 unchained-barbarian-5-1 unchained-rogue-8-1 assassin-5-2 shadowdancer-5-2 prestige-148-7-2',
  '精通直觉闪避',
  '保留措手不及时敏捷，抵抗夹击。高等级游荡者例外按双方职业等级核对。',
  { uncanny: true, noFlank: true, ...assisted }
);
register('pal-divine-grace antipaladin-2-1', '神圣恩典或亵渎抗力', '所有豁免加上魅力正修正。', { grace: true });
register('pal-aura-courage', '勇气灵光', '本人免疫恐惧。范围内盟友加值按距离和阵营核对。', {
  immunity: '恐惧',
  ...assisted,
});
register('paladin-3-2 mnk-purity-body unchained-monk-5-1', '疾病免疫', '抵御带疾病描述符的法术。', {
  immunity: '疾病',
  ...assisted,
});
register(
  'drd-venom-immunity monk-11-1 alchemist-10-2 investigator-11-2 prestige-790-9-1 prestige-798-6-1 prestige-extra-2263-1-3-1',
  '毒素免疫',
  '抵御带毒素描述符的法术。',
  { immunity: '毒素', ...assisted }
);
register('monk-3-3 unchained-monk-4-2', '心如止水', '对抗惑控系豁免 +2。', { stillMind: true });
register('mnk-diamond-soul', '金刚之魂', '法术抗力等于武僧等级 +10。', { diamond: true });
register('ftr-armor-mastery', '护甲大师', '穿甲或持盾时获得 DR 5/—。', { armorMaster: true });
register('mnk-perfect-self', '完美自我', 'DR 10/混乱。异界生物等其余特性另计。', { dr: '10/混乱', ...assisted });
'drd-wild-shape druid-6-1 druid-8-1 druid-10-1 druid-12-1 druid-14-1 druid-16-1 druid-18-1 druid-20-1'
  .split(' ')
  .forEach((id, i) => {
    register(
      id,
      '荒野变形',
      '按职业等级选取动物、元素或植物。体型、属性和天生防御自动生效。形态能力和天生武器请核对。',
      { classId: 'druid', powerRank: i + 1, ...assisted }
    );
  });
register('druid-13-1', '千面万相', '随意变为小型或中型类人生物。特殊感官和外貌由 GM 确认。', {
  classId: 'druid',
  ...assisted,
});
register('druid-4-1', '抗自然诱惑', '对已标记的植物类效果豁免 +4。精类的类法术和超自然能力须判断来源。', {
  natureWard: true,
  ...assisted,
});
register('drd-nature-sense', '自然感知', '知识（自然）和生存 +2。', {
  skill: { matches: ['知识（自然）', '生存'], amount: 2 },
});
register('brd-knowledge', '吟游诗人知识', '所有知识增加职业等级的一半，最低 +1，未受训也能使用。', { lore: 'bard' });
register('skald-1-1', '轶闻知识', '所有知识增加职业等级的一半，最低 +1，未受训也能使用。', { lore: 'skald' });
register('inquisitor-1-5', '严苛凝视', '察言观色和威吓获得审判者等级一半的士气加值，最低 +1。', { gaze: true });
register('inquisitor-2-1', '巧夺先机', '先攻额外计入感知调整值。', { cunning: true });
register('unchained-rogue-1-1', '巧技训练', '获得武器娴熟，适用于已登记的武器。', { finesse: true, ...assisted });
for (const [id, classId] of [
  ['rog-trapfinding', 'rogue'],
  ['investigator-1-3', 'investigator'],
  ['unchained-rogue-1-3', 'unchained-rogue'],
]) {
  register(id, '寻找陷阱', '解除装置、寻找陷阱的察觉检定加职业等级一半，最低 +1。', {
    trapfinding: classId,
    ...assisted,
  });
}

// A class can have several rows (and archetypes can replace individual rows).
// Use what is actually granted, so removing a row restores the previous rank.
export function classBenefits(
  system,
  active,
  { gear, abilities, statuses, health, load, saveTags, context, sources }
) {
  const grants = active.map((x) => x.rule).filter((r) => r.category === 'classFeature');
  const level = (key) => system.classes.find((c) => (c.classPackId || c.id) === key)?.level || 0;
  const monk = level('monk') + level('unchained-monk');
  const ranks = new Map();
  for (const rule of grants) {
    if (!rule.group) continue;
    const key = rule.classId + '/' + rule.group;
    if (!(ranks.get(key)?.rank >= rule.rank)) ranks.set(key, rule);
  }
  const rows = [...ranks.values()];
  const best = (group) => Math.max(0, ...rows.filter((r) => r.group === group).map((r) => r.rank));
  const sum = (group) => rows.filter((r) => r.group === group).reduce((n, r) => n + r.rank, 0);
  const has = (key) => grants.some((r) => r[key]);
  const add = (target, label, value, bonusType = 'untyped', mode = 'add') => {
    if (!value) return;
    const path = 'system.' + target;
    if (!sources.has(path)) sources.set(path, []);
    sources
      .get(path)
      .push({ sourceId: 'class:' + label, label, value, mode, bonusType, enabled: true, priority: -24 });
  };
  const helpless =
    health.unconscious ||
    health.dead ||
    ['paralyzed', 'helpless', 'unconscious', 'sleep', 'asleep'].some((key) => statuses.has('pf1e-' + key));
  const unarmored = !gear.armor && !gear.shield && load === 'light';
  const armor = gear.armor;
  const trap = sum('trapSense') + sum('dangerSense');
  const immunities = new Set(grants.map((r) => r.immunity).filter(Boolean));
  if (statuses.has('pf1e-spell-heroism-greater')) immunities.add('恐惧');
  if (statuses.has('pf1e-spell-death-ward')) immunities.add('负能量');
  if (active.some(({ rule }) => ['怯懦', '隐秘耻辱'].includes(rule.name))) immunities.delete('恐惧');
  if (has('grace')) add('saves.all', '魅力 · 恩典或亵渎抗力', Math.max(0, abilities.cha.mod));
  if (has('cunning')) add('combat.initiative', '巧夺先机', abilities.wis.mod);
  if (has('natureWard') && (saveTags.has('植物') || saveTags.has('精类能力'))) add('saves.all', '抗自然诱惑', 4);
  if (has('stillMind') && saveTags.has('惑控')) add('saves.all', '心如止水', 2);
  if (saveTags.has('毒素')) add('saves.all', '毒素抗力', best('poison'));
  if (has('diamond') && monk) add('defense.sr', '金刚之魂', monk + 10);
  if (has('armorMaster') && (armor || gear.shield)) add('defense.dr', '护甲大师', 5);
  if (has('fast') && armor <= 2 && ['light', 'medium'].includes(load)) add('combat.speedFeet', '快速移动', 10);
  if (has('monkSpeed') && unarmored)
    add('combat.speedFeet', '武僧快速移动', Math.floor(monk / 3) * 10, 'enhancement');
  if (monk && unarmored && !helpless && !statuses.has('pf1e-pinned') && !statuses.has('pf1e-immobilized')) {
    const ac = Math.max(0, abilities.wis.mod) + Math.floor(monk / 4);
    add('defense.ac', '武僧 · 无甲防御', ac);
    add('combat.cmd', '武僧 · 无甲防御', ac);
  }
  if (context.trap === true || saveTags.has('陷阱')) {
    add('defense.ac', '陷阱感知', trap, 'dodge');
    add('saves.ref', '陷阱感知', trap);
  }
  if (armor <= 1) add('defense.ac', '机敏或拳师闪避', best('nimble'), 'dodge');
  add('defense.dr', '职业伤害减免', best('reduction'));
  add('combat.initiative', '快速反应', best('reaction'));
  const skills = [];
  for (const r of grants) {
    if (r.lore)
      skills.push({
        rule: {
          ...r,
          skill: { matches: ['知识'], amount: Math.max(1, Math.floor(level(r.lore) / 2)) },
          allowUntrained: true,
        },
      });
    if (r.gaze)
      skills.push({
        rule: {
          ...r,
          skill: {
            matches: ['威吓', '察言观色'],
            amount: Math.max(1, Math.floor(level('inquisitor') / 2)),
            bonusType: 'morale',
          },
        },
      });
    if (r.trapfinding)
      skills.push({
        rule: {
          ...r,
          skill: {
            matches: context.trap ? ['解除装置', '察觉'] : ['解除装置'],
            amount: Math.max(1, Math.floor(level(r.trapfinding) / 2)),
          },
        },
      });
  }
  const evasion = helpless
    ? 0
    : Math.max(0, ...grants.filter((r) => r.evasion && armor <= (r.medium ? 2 : 1)).map((r) => r.evasion));
  const dodgeLevel =
    has('noFlank') || grants.filter((r) => r.uncanny).length > 1
      ? Math.max(
          1,
          ...[
            'barbarian',
            'rogue',
            'ninja',
            'bloodrager',
            'skald',
            'unchained-barbarian',
            'unchained-rogue',
            'assassin',
            'shadowdancer',
            'prestige-148',
          ].map(level)
        )
      : 0;
  return {
    evasion,
    immunities: [...immunities],
    dr: grants.find((r) => r.dr)?.dr,
    dodgeLevel,
    sneak: sum('sneak'),
    rogueLevel: level('rogue') + level('unchained-rogue') + level('ninja'),
    skills: [...active, ...skills.map((row) => ({ ...row, entry: {} }))],
    unarmed: has('fists') ? unarmedDice(system.identity.size, monk + level('brawler')) : null,
  };
}

function unarmedDice(size, level) {
  if (!level) return null;
  const rows = {
    small: ['1d4', '1d6', '1d8', '1d10', '2d6', '2d8'],
    medium: ['1d6', '1d8', '1d10', '2d6', '2d8', '2d10'],
    large: ['1d8', '2d6', '2d8', '3d6', '3d8', '4d8'],
  };
  return rows[size]?.[Math.min(5, Math.floor(level / 4))] || null;
}

// Granted active powers share the same definitions on level up, reload and
// de-levelling. A higher rank changes the power instead of adding another copy.
function activeRows(classId, name, keys, hint) {
  for (const [i, id] of keys.split(' ').entries()) {
    register(id, name, hint, { classId, powerRank: i + 1, ...assisted });
  }
}
activeRows(
  'barbarian',
  '狂暴',
  'bbn-rage bbn-greater-rage bbn-mighty-rage',
  '消耗狂暴轮数。力量、体质、意志和 AC 随阶级调整。'
);
activeRows(
  'bloodrager',
  '血怒',
  'bloodrager-1-3 bloodrager-11-1 bloodrager-20-2',
  '消耗血怒轮数。力量、体质、意志和 AC 随阶级调整。'
);
activeRows(
  'unchained-barbarian',
  '狂暴',
  'unchained-barbarian-1-2 unchained-barbarian-11-1 unchained-barbarian-20-2',
  '命中、近战伤害、意志、AC 和临时生命。投掷武器另计。'
);
activeRows(
  'bard',
  '激发勇气',
  'bard-1-7 bard-5-1 bard-11-2 bard-17-1',
  '按表演阶级获得命中、武器伤害和对抗魅惑、恐惧的豁免。'
);
activeRows('bard', '激发豪情', 'bard-15-2', '吟游表演为选择的盟友提供 AC 和豁免加值。');
activeRows(
  'cleric',
  '引导能量',
  'clr-channel cleric-3-1 cleric-5-1 cleric-7-1 cleric-9-1 cleric-11-1 cleric-13-1 cleric-15-1 cleric-17-1 cleric-19-1',
  '治疗或伤害选定对象，按牧师等级决定骰数和意志 DC。'
);
activeRows('paladin', '圣疗', 'pal-lay-on-hands', '按圣武士等级治疗活物，或接触伤害不死生物。');
activeRows('paladin', '正能量引导', 'paladin-4-1', '消耗两次圣疗引导正能量。');
activeRows('antipaladin', '堕落之触', 'antipaladin-2-2', '按反圣武士等级接触伤害活物或治疗不死生物。');
activeRows('antipaladin', '负能量引导', 'antipaladin-4-1', '消耗两次堕落之触引导负能量。');
activeRows(
  'warpriest',
  '热诚',
  'warpriest-2-1 warpriest-5-1 warpriest-8-1 warpriest-11-1 warpriest-14-1 warpriest-17-1 warpriest-20-2',
  '按战斗祭司等级结算热诚治疗和接触伤害。'
);
activeRows('warpriest', '引导能量', 'warpriest-4-1', '消耗两次热诚引导能量。');
activeRows(
  'alchemist',
  '炼金炸弹',
  'alchemist-1-2 alchemist-3-1 alchemist-5-1 alchemist-7-1 alchemist-9-1 alchemist-11-1 alchemist-13-1 alchemist-15-1 alchemist-17-1 alchemist-19-1',
  '远程接触，直击火焰伤害随职业等级与智力变化。'
);
activeRows('alchemist', '突变药剂', 'alchemist-1-4', '力量、敏捷或体质 +4，关联心智属性 −2，天生护甲 +2。');
activeRows('monk', '气池', 'mnk-ki-pool', '消耗气，临时提高 AC 或速度。');
activeRows('unchained-monk', '气池', 'unchained-monk-3-2', '气池额外疾风攻击，消耗与使用时机请核对。');
activeRows('ninja', '气池', 'ninja-2-2', '消耗气，临时提高速度或隐匿。');

activeRows('monk', '混元体', 'monk-7-2', '消耗 2 点气，恢复等于武僧等级的生命。');
activeRows(
  'monk',
  '疾风连击',
  'mnk-flurry',
  '徒手或武僧武器全力攻击时可启用。按武僧等级重新计算 BAB、额外攻击与连击减值。'
);
activeRows(
  'unchained-monk',
  '疾风连击',
  'unchained-monk-1-2 unchained-monk-11-1',
  '徒手或武僧武器全力攻击时追加最高命中攻击。'
);
for (const [career, ids] of [
  ['monk', 'monk-7-1 monk-10-2 monk-16-1'],
  ['unchained-monk', 'unchained-monk-7-1 unchained-monk-10-3 unchained-monk-16-2'],
]) {
  ids
    .split(' ')
    .forEach((id, i) =>
      register(id, '斗气击', '气池尚有余量时，徒手攻击穿透相应的伤害减免。', { classId: career, kiStrike: i + 2 })
    );
}
register('unchained-monk-3-3', '斗气击', '气池尚有余量时，徒手攻击视为魔法武器用于克服伤害减免。', {
  classId: 'unchained-monk',
  kiStrike: 1,
});

activeRows(
  'paladin',
  '制裁邪恶',
  'pal-smite-evil paladin-4-2 paladin-7-1 paladin-10-1 paladin-13-1 paladin-16-1 paladin-19-1',
  '指定邪恶对手。攻击、伤害、穿透伤害减免及对该目标的偏斜 AC 自动生效。'
);
activeRows(
  'antipaladin',
  '制裁善良',
  'antipaladin-1-3 antipaladin-4-2 antipaladin-7-1 antipaladin-10-1 antipaladin-13-1 antipaladin-16-1 antipaladin-19-1',
  '指定善良对手。攻击、伤害、穿透伤害减免及对该目标的偏斜 AC 自动生效。'
);
