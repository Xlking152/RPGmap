// Numeric profiles. A note keeps a spell in the assisted category when an
// item, environment, creature qualification or choice still matters.
export function addImpacts(define) {
  const ray = { attack: 'ranged_touch' },
    touch = { attack: 'touch' };
  const cone = (size) => ({ mode: 'cone', size });
  const burst = (size) => ({ mode: 'circle', size });
  const dice = (element, die, cap, divisor) => ({ element, die, cap, ...(divisor && { divisor }) });
  const fixed = (element, formula) => ({ element, formula });
  const save = (save, status, rounds = 1) => ({ save, ...(status && { status, rounds }) });

  // Related spells have different caps and secondary effects. Do not infer
  // a higher tier from the expended slot or a metamagic adjustment.
  for (const [i, key] of ['i', 'ii', 'iii', 'iv', 'v', 'vi'].entries()) {
    define(
      'mind-thrust-' + key,
      'close',
      {
        ...dice('心灵', i ? 8 : 6, [5, 5, 10, 15, 15, 20][i]),
        ...save('will', i >= 4 && 'exhausted'),
        ...(i === 4 && { saveStatus: 'fatigued' }),
        ...(i === 5 && { extraStatus: 'stunned' }),
      },
      '请核实智力属性和心灵免疫。按选定的法术版本结算。'
    );
  }
  define(
    'synapse-overload',
    1.5,
    { ...touch, ...dice('电击', 6, 15), afterAttack: 'fort', fullDamage: true, status: 'staggered', rounds: 10 },
    '仅活物。命中后强韧只抵消恍惚。'
  );
  define('ki-shout', 'close', { ...dice('音波', 6, 20), ...save('fort', 'stunned') }, '仅影响活物。');
  define('snowball', 'close', { ...ray, ...dice('寒冷', 6, 5) });
  define(
    'stricken-heart',
    1.5,
    { ...touch, ...fixed('负能量', '2d6'), status: 'staggered', rounds: 1, critRounds: 10 },
    '免疫精确伤害者免疫恍惚，重击延长为 10 轮。'
  );
  define(
    'telekinetic-projectile',
    'close',
    { attack: 'ranged', ...fixed('钝击', '1d6'), noSr: true },
    '按普通远程攻击检定。投掷物的选择及其受损请核对。'
  );
  define(
    'hellfire-ray',
    'close',
    { ...ray, ...dice('火焰', 6, 15), rayLevels: [15, 19], divineHalf: true },
    '每道射线单独攻击，一半伤害不受火焰抗力影响。灵魂归宿及相关豁免由 GM 处理。'
  );
  define(
    'stone-discus',
    'close',
    {
      attack: 'ranged',
      ...fixed('钝击', '4d6'),
      rayLevels: [7, 11],
      spread: 9,
      discs: true,
      noSr: true,
      physical: true,
    },
    '默认钝击，可以逐枚改成挥砍。每枚石盘各自承受伤害减免。'
  );
  define('molten-orb', 'close', { ...ray, ...fixed('火焰', '2d6') }, '自动结算直击，溅射与落点请核对。');
  define(
    'cast-out',
    1.5,
    { ...touch, ...fixed('无类型', '2d8+CL'), formulaCap: 15, afterAttack: 'will' },
    '自动结算接触与意志减半。控制效果解除逐项核对。'
  );
  define(
    'rebuke',
    6,
    {
      ...burst(6),
      centered: true,
      enemiesOnly: true,
      ...dice('音波', 8, 5, 2),
      divineHalf: true,
      ...save('fort', 'staggered'),
    },
    '按一般敌人结算。同信仰敌人的额外伤害和震慑请核对。'
  );
  define(
    'air-geyser',
    'close',
    { ...fixed('钝击', '2d6'), save: 'ref' },
    '仅计算气流冲击，请核对体型以及碰撞、飞行、坠落。'
  );
  define(
    'frost-fall',
    'close',
    { ...burst(1.5), ...fixed('寒冷', '2d6'), ...save('fort', 'staggered'), fullDamage: true },
    '只结算初次范围伤害和恍惚。后续进入、停留与离开请核对。'
  );
  define(
    'pellet-blast',
    9,
    { ...cone(9), ...dice('穿刺', 8, 5, 2), physical: true, noSr: true, save: 'ref' },
    '自动结算普通弹丸的物理减伤。特种弹丸材质请核对。'
  );
  define(
    'silver-darts',
    4.5,
    { ...cone(4.5), ...dice('穿刺/银', 6, 10), physical: true, silverDarts: true, save: 'ref' },
    '护甲或天生护甲达到 +4 时伤害再减半。临时特例请核对。'
  );
  define(
    'fire-snake',
    18,
    { mode: 'multi', ...dice('火焰', 6, 15), save: 'ref' },
    '依次选择路径中的目标，请确认从自身出发、每级一格且连续相邻。'
  );
  define(
    'volcanic-storm',
    'far',
    { ...burst(6), ...fixed('钝击', '3d6'), additional: { formula: '2d6', damageType: '火焰' } },
    '自动结算第一轮的火山石与高温。圆柱高度、烟尘及困难地形另计。'
  );
  define(
    'obsidian-flow',
    'close',
    { ...burst(6), ...dice('火焰', 6, 10, 2), save: 'ref', status: 'entangled', noSr: true },
    '自动处理晶体灼伤和纠缠。脱离、地面和飞行目标另计。'
  );
  define(
    'tar-pool',
    'close',
    {
      ...burst(6),
      ...dice('火焰', 6, 10, 2),
      save: 'ref',
      status: 'entangled',
      perRound: 1,
      noSr: true,
      fullDamage: true,
    },
    '初次反射只免纠缠。区域、脱离及离开后的附着请核对。'
  );
  define(
    'banshee-blast',
    9,
    { ...cone(9), ...dice('无类型', 4, 15), save: 'ref', extraSave: 'will', status: 'panicked', perRound: 1 },
    '反射失败才进行抗恐惧意志豁免，逃离路线请核对。'
  );

  const wash = '后续伤害只在战斗换轮时结算。酸液被中和、冲洗或刮除时请移除持续状态。';
  define(
    'acidic-spray',
    18,
    { mode: 'line', size: 18, ...dice('强酸', 6, 15), save: 'ref', ongoing: 'failed' },
    '初次反射失败的目标下轮再做反射检定，成功免除追加伤害。'
  );
  define(
    'caustic-eruption',
    9,
    {
      ...burst(9),
      centered: true,
      excludeSelf: true,
      ...dice('强酸', 6, 20),
      noSr: true,
      save: 'ref',
      ongoing: 'failed',
    },
    wash
  );
  define('burst-of-nettles', 'close', { ...burst(3), ...fixed('穿刺', '3d6'), save: 'ref', ongoing: 'failed' }, wash);
  define('corrosive-consumption', 1.5, { ...touch, flatPerLevel: 1, cap: 15, element: '强酸', ongoing: 'hit' }, wash);
  define(
    'resonating-word',
    'medium',
    { ...fixed('音波', '5d6'), ...save('fort', 'staggered'), ongoing: 'always' },
    '自动结算三轮的强韧、伤害和异常，后两次在战斗换轮时触发。'
  );
  define(
    'spontaneous-immolation',
    'medium',
    { ...fixed('火焰', '3d6'), save: 'fort', ongoing: 'failed' },
    '强韧失败点燃，战斗中每轮反射成功熄灭。其他灭火方式可手动解除。'
  );
  define(
    'touch-of-combustion',
    1.5,
    { ...touch, ...fixed('火焰', '1d6'), afterAttack: 'ref', fullDamage: true, ongoing: 'failed' },
    '反射失败点燃，后续反射成功熄灭。相邻目标溅射请核对。'
  );
  define(
    'pain-strike',
    'close',
    {
      ...fixed('痛苦', '1d6'),
      nonlethal: true,
      save: 'fort',
      negate: true,
      status: 'sickened',
      perRound: 1,
      roundCap: 10,
      ongoing: 'failed',
    },
    '自动结算恶心与每轮非致命伤害。请核实活物及威吓加值。'
  );
  define(
    'firestream',
    6,
    { mode: 'line', size: 6, ...fixed('火焰', '2d6'), save: 'ref' },
    '首次直线伤害自动结算。后续维持专注须重新选区，物品损害请核对。'
  );

  define(
    'harm',
    1.5,
    {
      ...touch,
      element: '负能量',
      polarity: 'negative',
      majorHeal: true,
      flatPerLevel: 10,
      cap: 15,
      afterAttack: 'will',
      savedFloor: 1,
    },
    '伤害至少保留 1 点生命，意志成功减半。登记为不死生物时反转为医疗，特殊免疫请核对。'
  );
  define(
    'breath-of-life',
    1.5,
    { boost: true, polarity: 'positive', wounds: 5, cap: 25 },
    '自动治疗活物，刚死亡的目标请核对死亡时间、死因和负向等级。'
  );
  define(
    'regenerate',
    1.5,
    { boost: true, wounds: 4, cap: 35, cleanse: 'fatigued exhausted', clearNonlethal: true },
    '自动回复生命、非致命伤害、疲乏和力竭。肢体生长时间、目标资格请核对。'
  );
  for (const [key, count, cap] of [
    ['-lesser', 1, 5],
    ['', 3, 10],
    ['-greater', 5, 20],
  ]) {
    define(
      'rejuvenate-eidolon' + key,
      1.5,
      { boost: true, wounds: count, healingDie: 10, cap, noSr: true },
      '请核对目标为施法者的精神向导。'
    );
  }
  define(
    'reviving-finale',
    6,
    { ...burst(6), centered: true, boost: true, heal: '2d6' },
    '以一般活物盟友结算。施法前确认已启用吟游表演，并在结算后结束表演。'
  );
}
