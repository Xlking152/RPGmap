// Reviewed single impacts, shaped blasts and spells with multiple uses.
// The catalogue builder materializes these values into each matching entry.
export function addBursts(define) {
  const dice = (element, die, cap, divisor = 1) => ({ element, die, cap, divisor });
  const hit = (element, formula) => ({ element, formula });
  const multi = { mode: 'multi', maxTargets: 64, sharedRoll: true };
  const area = (size) => ({ mode: 'circle', size });
  const ref = { save: 'ref' },
    fort = { save: 'fort' };
  const ray = { attack: 'ranged_touch' },
    touch = { attack: 'touch' };
  const sustain = { repeat: { byDuration: true } };
  const option = (id, name, rule) => ({ id, name, rule });
  const condition = (status, rounds = 1) => ({ status, rounds });
  const fire = '火焰',
    shock = '电击',
    force = '力场',
    acid = '强酸',
    cold = '寒冷',
    sonic = '音波';

  for (const storm of [false, true]) {
    const n = storm ? 5 : 3;
    define(
      storm ? 'call-lightning-storm' : 'call-lightning',
      storm ? 'far' : 'medium',
      {
        ...ref,
        ...hit(shock, n + 'd6'),
        repeat: { duration: 10, cap: storm ? 15 : 10 },
        effectOptions: [option('ordinary', '一般天气', {}), option('storm', '户外暴风雨', { formula: n + 'd10' })],
      },
      '选择垂直闪电击中的目标。天气、垂直路径与行动消耗请核对。'
    );
  }
  for (const [key, element, die] of [
    ['fire-breath', fire, 6],
    ['sonic-scream', sonic, 4],
  ]) {
    define(
      key,
      4.5,
      { mode: 'cone', size: 4.5, ...ref, ...hit(element, '4d' + die), repeat: { shots: 3, descending: die } },
      '三次分别掷 4、2、1 个伤害骰，需在持续期间逐次选择方向。'
    );
  }
  for (const [key, element] of [
    ['flaming-sphere', fire],
    ['aggressive-thundercloud', shock],
  ]) {
    for (const greater of [false, true]) {
      define(
        key + (greater ? '-greater' : ''),
        'medium',
        {
          ...ref,
          negate: true,
          ...hit(element, greater ? '6d6' : '3d6'),
          ...sustain,
          ...(greater && element === fire && { ongoing: 'failed' }),
        },
        '每轮选择球体碰到的生物，路径与障碍物请核对。' +
          (greater && element === shock ? '第一个受伤者另作强韧，失败震慑 1 轮。' : '')
      );
    }
  }
  define(
    'fire-storm',
    'medium',
    { ...multi, ...ref, ...dice(fire, 6, 20), ongoing: 'failed' },
    '选出塑形区域中的生物，共用伤害骰。失败者每轮 4d6 火焰，整轮动作通过 DC 20 反射灭火后请移除状态。'
  );
  define(
    'implosion',
    'close',
    {
      ...fort,
      negate: true,
      flatPerLevel: 10,
      element: '无类型',
      repeat: { byDuration: true, durationDivisor: 2, unique: true },
    },
    '只选有实体的生物。每两级一轮，同一目标只能选择一次。专注中断请解除。'
  );
  define(
    'blight',
    1.5,
    { ...touch, ...dice('无类型', 6, 15), afterAttack: 'fort', requires: 'plant' },
    '对植物生物接触攻击，强韧减半。非生物植物与枯萎范围请核对。'
  );
  define(
    'freezing-sphere',
    'far',
    { ...area(12), ...ref, ...dice(cold, 6, 15), against: 'freezing' },
    '结算立即爆发。水系亚种改用 d8 并恍惚 1d4 轮，延迟投掷与水面结冰请核对。'
  );
  define(
    'quench',
    'medium',
    { ...multi, ...dice('无类型', 6, 10), noSr: true, requires: 'fire' },
    '只选火系亚种。扑灭火焰、解除检定和魔法物品请另行处理。'
  );
  define(
    'rusting-grasp',
    1.5,
    { ...touch, ...hit('无类型', '3d6+CL'), formulaCap: 15, noSr: true, ...sustain },
    '仅在攻击铁质生物时使用。物品腐蚀和盔甲破坏请另计。'
  );
  define(
    'blade-barrier',
    'medium',
    {
      ...multi,
      ...ref,
      ...dice(force, 6, 15),
      repeat: { duration: 10, byDuration: true },
      effectOptions: [
        option('creation', '屏障出现 · 反射避开', { negate: true }),
        option('crossing', '穿过屏障 · 反射减半', {}),
      ],
    },
    '指定当轮与屏障接触的生物。边界、站位、掩护与同轮多次穿越请核对。'
  );
  define(
    'fire-trap',
    1.5,
    { ...area(1.5), ...ref, ...hit(fire, '1d4+CL'), formulaCap: 20 },
    '在触发时以物体为中心结算，预先布置、排除和豁免条件请核对。'
  );
  define(
    'nightmare',
    0,
    { ...hit('无类型', '1d10'), save: 'will', negate: true, requires: 'living' },
    '同场景目标按普通难度结算。熟悉度与联系物修正、睡眠和次日恢复请核对。'
  );

  const shapes = [
    [fire, '锥形', 'fire'],
    [cold, '锥形', 'cold'],
    [acid, '锥形', 'acid'],
    [acid, '直线', 'acid-line'],
    [shock, '直线', 'electricity'],
    [fire, '直线', 'fire-line'],
  ];
  define(
    'dragons-breath',
    9,
    {
      mode: 'cone',
      size: 9,
      ...ref,
      ...dice(fire, 6, 12),
      effectOptions: shapes.map(([element, shape, key]) =>
        option(key, element + ' · ' + shape, {
          element,
          ...(shape === '直线' && { mode: 'line', range: 18, size: 18 }),
        })
      ),
    },
    '根据龙鳞选择能量和形状。请核对材料与地形。'
  );
  define(
    'lightning-arc',
    'far',
    { ...multi, ...ref, ...dice(shock, 6, 15) },
    '选择两端及沿线受影响的生物，端点相隔至多 60 尺，效果线和物体受损请核对。'
  );
  define(
    'storm-step',
    'close',
    { ...multi, ...ref, ...dice(shock, 8, 5, 2) },
    '选择经过路径覆盖的目标。位移、障碍与槽位施放条件请核对。'
  );
  define(
    'iron-stake',
    'close',
    { ...ray, ...dice('穿刺/魔法/寒铁', 6, 10, 2), physical: true, noSr: true },
    '自动结算远程接触和伤害。对具有寒铁减免的目标请另核对次要强韧、持续施法干扰。'
  );
  define(
    'explosion-of-rot',
    'close',
    { ...area(3), ...ref, ...dice('无类型', 6, 15), status: 'staggered', roundDice: '1d4', against: 'rot' },
    '豁免失败恍惚。植物反射 −2，每颗伤害骰额外 +1。特殊免疫请核对。'
  );
  define(
    'diamond-spray',
    6,
    { mode: 'cone', size: 6, ...ref, ...dice('挥砍/寒铁/精金', 6, 10), physical: true },
    '伤害按寒铁与精金处理，物品硬度另计。'
  );
  define(
    'burst-of-force',
    6,
    {
      ...area(6),
      centered: true,
      excludeSelf: true,
      ...fort,
      ...dice(force, 6, 15),
      ...condition('prone'),
      extraSave: 'fort',
    },
    '强韧失败者再作一次强韧，第二次失败倒地。物体另计。'
  );
  define(
    'burst-of-radiance',
    'far',
    { ...area(3), ...ref, ...dice('神圣', 4, 5), against: 'radiance', fullDamage: true },
    '目盲 1d4 轮，反射成功改目眩。已登记邪恶阵营额外受伤，未登记阵营请核对。'
  );

  // Four axes. The affected alignment is independent of party affiliation.
  for (const [immune, opponent, blast, bolt, word, status, diceRounds] of [
    ['善良', '邪恶', 'holy-smite', 'spear-of-purity', 'holy-word', 'blinded'],
    ['邪恶', '善良', 'unholy-blight', 'dread-bolt', 'blasphemy', 'sickened', '1d4'],
    ['守序', '混乱', 'orders-wrath', 'arrow-of-law', 'dictum', 'dazed'],
    ['混乱', '守序', 'chaos-hammer', 'shard-of-chaos', 'word-of-chaos', 'slow', '1d6'],
  ]) {
    const axis = { immune, opponent };
    const aligned = { against: 'aligned', ...dice(immune, 8, 5, 2), axis: { ...axis, status, diceRounds } };
    define(
      blast,
      'medium',
      { ...(immune === '守序' ? { mode: 'rect', size: 9 } : area(6)), save: 'will', ...aligned },
      '按阵营分别结算。对立阵营附加状态，对立异界生物每级 1d6。中立者伤害减半。阵营缺失时跳过。'
    );
    define(
      bolt,
      'close',
      { ...aligned, ...ray, afterAttack: 'will', axis: { ...axis, status, bolt: true } },
      '按阵营判定伤害。对立阵营的异界生物豁免失败附加状态 1 轮，中立者半伤。阵营缺失时跳过。'
    );
    define(
      word,
      12,
      { ...area(12), centered: true, save: 'will', axis, against: 'edict', variable: true },
      '按已登记的阵营与生命骰累积效果，共用一次意志豁免。即死以独立状态记录。原属位面、驱逐和特殊免疫请核对。'
    );
  }
  define(
    'forbiddance',
    'medium',
    { ...multi, save: 'will', ...hit('无类型', '6d6'), against: 'forbid' },
    '选择此次进入结界者。按与施法者的阵营差异结算，口令、位面移动与区域边界请核对。'
  );
  for (const group of [false, true]) {
    define(
      group ? 'weird' : 'phantasmal-killer',
      'medium',
      {
        ...(group && { ...multi, spread: 9 }),
        save: 'will',
        requires: 'living',
        fear: true,
        against: group ? 'weird' : 'phantasm',
        variable: true,
      },
      '意志失败再掷强韧。即死以独立状态记录。反射幻象、恐惧免疫及属性损伤恢复请核对。'
    );
  }
  define(
    'burning-gaze',
    9,
    { ...fort, negate: true, ...hit(fire, '1d6'), ...sustain },
    '每轮凝视一名生物，受伤后的反射与点燃请核对。'
  );
}
