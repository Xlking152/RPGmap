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
