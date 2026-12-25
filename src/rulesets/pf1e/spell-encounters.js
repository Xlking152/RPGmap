// Cards for effects that require a decision about time, position or a
// trigger. Retain the decision as a choice, and compute the chosen result.
const burst = (size) => ({ mode: 'circle', size });
const group = { mode: 'multi', maxTargets: 64 };
const pulse = { repeat: { byDuration: true } };
const contact = { attack: 'touch' };
const everyHit = { repeat: { free: true, unlimited: true } };
const option = (id, name, rule = {}) => ({ id, name, rule });
const damage = (formula, element = '无类型') => ({ formula, element });
const options = (...rows) => ({ effectOptions: rows.map(([key, name, rule]) => option(key, name, rule)) });
const energy = [
  ['fire', '火焰'],
  ['acid', '强酸'],
  ['electricity', '电击'],
  ['cold', '寒冷'],
];
const fort = { save: 'fort' },
  ref = { save: 'ref' },
  no = { noSr: true };
const body = { element: '钝击', physical: true };
const changes = (...items) =>
  items.map(([target, value, bonusType = 'untyped']) => ({
    target: 'system.' + target,
    value,
    mode: 'add',
    bonusType,
  }));

export function addEncounterSpells(define) {
  for (const [key, n] of [
    ['spiders', 1],
    ['centipedes', 2],
    ['ants', 3],
  ]) {
    define(
      'whip-of-' + key,
      4.5,
      { ...contact, ...everyHit, ...damage(n + 'd6', '集群') },
      '按中型生物长鞭触及范围结算。集群的毒素、扰乱心神与释放集群请参照相应生物。'
    );
  }
  define(
    'sonic-form',
    1.5,
    { ...contact, ...everyHit, ...damage('1d6+CL', '音波') },
    '按接触攻击结算，虚体、音波压制、移动与变形结束由 GM 确认。'
  );
  define(
    'nauseating-dart',
    'close',
    {
      attack: 'ranged',
      afterAttack: 'fort',
      fullDamage: true,
      physical: true,
      ...no,
      ...damage('1d2', '穿刺'),
      status: 'nauseated',
      rounds: 1,
      poisonRider: true,
    },
    '毒刺对正常 AC，强韧仅免反胃。自动识别已登记的毒素免疫。'
  );
  define(
    'magnifying-chime',
    1.5,
    { ...burst(1.5), ...pulse, ...fort, ...damage('1d6', '音波'), growing: true },
    '从第一声开始结算，续用时每轮半径增加 5 尺、伤害增加 1d6。以被施法的物品为中心。'
  );
  define(
    'aqueous-orb',
    'medium',
    {
      ...burst(1.5),
      ...pulse,
      ...no,
      ...ref,
      negate: true,
      nonlethal: true,
      ...damage('2d6', '无类型'),
      against: 'orb',
    },
    '首次失败的适格目标另作反射。吞没后续用时照常受伤并可豁免逃离。移动、容积和屏气请核对。'
  );
  define(
    'ball-lightning',
    'medium',
    { ...pulse, ...ref, negate: true, ...damage('3d6', '电击'), rayLevels: [1, 11, 15, 19], spheres: true },
    '每球分别选择目标和反射。金属盔甲的 −4、球体距离与移动受阻由 GM 核对。'
  );
  define(
    'contagious-flame',
    'close',
    { attack: 'ranged_touch', ...damage('4d6', '火焰'), rayLevels: [1, 1, 15, 19], spread: 9 },
    '分配首次射线。后两轮的发射源是实际受伤者，连锁目标和落点需另行裁定。'
  );
  for (const greater of [false, true]) {
    const key = greater ? 'brand-greater' : 'brand';
    define(
      key,
      1.5,
      {
        ...contact,
        afterAttack: 'fort',
        negate: true,
        marker: true,
        status: 'spell-' + key,
        ...(greater ? { indefinite: true } : { perRound: 14400 }),
        ...damage(greater ? '1d6' : '1'),
      },
      '接触命中后强韧失败才造成伤害并留下烙印。印记内容与特殊解除条件由 GM 核对。'
    );
  }
  define(
    'confess',
    'close',
    { save: 'will', die: 6, cap: 5, divisor: 2, element: '无类型', status: 'sickened', roundDice: '2d4' },
    '仅在拒答、不能回答时使用伤害分支。自愿回答的问题内容由 GM 处理。'
  );
  define(
    'campfire-wall',
    'close',
    {
      ...damage('1d6', '火焰'),
      status: 'illuminated',
      roundDice: '1d6',
      roundFactor: 10,
      repeat: { duration: 1200, free: true, unlimited: true },
    },
    '选择从外部进入屏障的生物，轮廓光持续 1d6 分钟。火源、遮蔽和屏障位置请核对。'
  );
  define(
    'clashing-rocks',
    'far',
    { ...no, attack: 'ranged_touch', ...body, formula: '20d6', against: 'rocks' },
    '按主要目标结算。命中自动倒地，反射失败另掩埋；未命中则反射减半 10d6。其他生物、障碍和隐蔽请核对。'
  );
  define(
    'discordant-blast',
    3,
    {
      ...damage('3d6', '音波'),
      ...burst(3),
      centered: true,
      excludeSelf: true,
      ...options(
        ['around', '周围 10 尺'],
        ['cone', '30 尺锥形', { mode: 'cone', size: 9, range: 9, centered: false }]
      ),
    },
    '爆发或锥形音波。冲撞与落点请按障碍物裁定。'
  );
  define(
    'deadly-finale',
    'close',
    {
      mode: 'multi',
      spread: 9,
      targetDivisor: 3,
      ...fort,
      fullDamage: true,
      ...damage('2d8', '音波'),
      ongoing: 'failed',
      pulseDice: '1d6',
    },
    '必须结束吟游表演。强韧失败追加每轮 3d6 流血，持续 1d6 轮，治疗可结束。'
  );
  define(
    'detonate',
    9,
    {
      ...burst(9),
      centered: true,
      die: 8,
      cap: 10,
      ...ref,
      detonate: true,
      ...options(...energy.map(([key, element]) => [key, element, { element }])),
    },
    '在下一轮爆发时结算。施法者无豁免自动半伤，15 尺外另减半。物品损伤由 GM 处理。'
  );
  for (const aura of [true, false]) {
    const key = aura ? 'elemental-aura' : 'elemental-touch';
    define(
      key,
      1.5,
      {
        ...(aura
          ? { ...burst(1.5), centered: true, excludeSelf: true, ...ref, ...pulse }
          : { ...contact, ...no, afterAttack: 'fort', fullDamage: true, ...everyHit }),
        formula: aura ? '2d6' : '1d6',
        repeat: aura ? { byDuration: true, locked: true } : { free: true, unlimited: true, locked: true },
        ...options(
          ...energy.map(([id, element]) => [
            id,
            element,
            {
              element,
              ...(id === 'electricity'
                ? { status: 'staggered', rounds: 1 }
                : id === 'cold'
                  ? { status: 'fatigued', indefinite: true }
                  : id === 'acid'
                    ? {
                        status: 'sickened',
                        perRound: 1,
                        roundDivisor: aura ? 1 : 3,
                        ongoing: aura ? 'failed' : 'hit',
                      }
                    : { ongoing: aura ? 'failed' : 'hit', ...(!aura && { afterAttack: null }) }),
            },
          ])
        ),
      },
      '首次选择能量。酸液持续伤害、火焰点燃、寒冷疲乏或电击恍惚按所选能量结算。额外接触手段与环境请核对。'
    );
  }
  define(
    'fire-of-vengeance',
    'far',
    { ...no, ...damage('3d8', '火焰') },
    '仅在受制裁者攻击其他目标时触发一次。请确认制裁对象和触发条件。'
  );
  define(
    'geyser',
    'far',
    {
      ...no,
      ...ref,
      negate: true,
      ...damage('3d6', '火焰'),
      ...everyHit,
      ...options(['jet', '沸水喷泉'], ['rain', '周围热雨', { formula: '1d6', save: null }]),
    },
    '按被喷射或热雨覆盖者结算，摔落高度和专注后剩余轮数请核对。'
  );
  define(
    'holy-whisper',
    9,
    { mode: 'cone', size: 9, against: 'whisper' },
    '按阵营结算邪恶生物的恶心、特定目标的 2d8 伤害，以及善良生物的命中和伤害。请核对未登记的阵营亚种。'
  );
  define(
    'pillar-of-life',
    'medium',
    {
      ...group,
      ...no,
      boost: true,
      wounds: 2,
      cap: 20,
      against: 'pillar',
      repeat: { unique: true, free: true, unlimited: true },
    },
    '触碰者每人一次，活物恢复生命，不死生物受伤。请核对光柱位置、动作与阳光易伤。'
  );
  define(
    'river-of-wind',
    36,
    {
      mode: 'line',
      size: 36,
      ...fort,
      ...damage('4d6'),
      nonlethal: true,
      status: 'prone',
      repeat: { byDuration: true, next: '2d6' },
    },
    '首次 4d6，续用 2d6，强韧成功减半且免倒地。击飞落点请核对。'
  );
  define(
    'stumble-gap',
    'close',
    {
      ...no,
      ...ref,
      ...damage('1d6'),
      status: 'prone',
      negate: true,
      saveStatus: 'stumble',
      repeat: { duration: 1, add: 1, free: true, unlimited: true },
    },
    '选择踩入陷坑者。成功仍有 1 轮失衡。移动和攻击以外的特殊投骰请核对。'
  );
  define(
    'tsunami',
    'far',
    {
      ...group,
      ...no,
      ...fort,
      ...body,
      formula: '8d6',
      repeat: { fixed: 5, byDuration: true },
      ...options(['hit', '海浪冲击'], ['carry', '未逃脱卷浪', { formula: '6d6' }]),
    },
    '按同一阶段分组。卷走判定、移动落点和逃脱由 GM 处理。'
  );
  define(
    'twilight-knife',
    'close',
    {
      ...pulse,
      attack: 'melee',
      knife: true,
      critThreatMin: 19,
      ...damage('1d4', '力场'),
      ...options(['normal', '匕首攻击'], ['sneak', '符合偷袭条件', { sneak: true }]),
    },
    '使用 BAB 加较高的智力或魅力修正。仅在你攻击单一生物时发生。夹击和偷袭条件请核对。'
  );
  define(
    'vortex',
    'far',
    { ...burst(4.5), ...pulse, ...ref, negate: true, ...damage('3d6', '钝击'), against: 'whirlwind' },
    '仅在足够深的水域中使用。卷入后续用时受 1d8，移动与甩出由 GM 处理。'
  );
  define(
    'wall-of-lava',
    'medium',
    {
      ...group,
      ...no,
      ...everyHit,
      ...damage('20d6', '火焰'),
      ...options(
        ['through', '尝试穿越'],
        ['strike', '徒手或天生武器触碰', { formula: '2d6' }],
        ['near', '10 尺内', { formula: '2d4' }],
        ['far', '10–20 尺', { formula: '1d4' }]
      ),
    },
    '按同一距离分组使用，续用时可切换。墙体规模、投掷熔岩与 DC 25 力量检定请核对。'
  );
  define(
    'winds-of-vengeance',
    1.5,
    { ...fort, ...body, formula: '5d8', status: 'prone', repeat: { free: true, duration: 10, unlimited: true } },
    '用于近战反击。默认地面，飞行中的生物、移动和风力请核对。'
  );
  define(
    'wrathful-mantle',
    1.5,
    {
      boost: true,
      perRound: 10,
      modifiers: changes(['saves.all', { base: 0, divisor: 4, min: 1, max: 5 }, 'resistance']),
      repeat: { shots: 2, duration: 10, free: true, anchor: true },
      release: {
        ...burst(1.5),
        boost: false,
        centered: true,
        ...damage('2d8', '力场'),
        modifiers: null,
        perRound: 0,
      },
    },
    '先赋予披风。续用时自动以当前受术者为中心爆发，解除披风，不再扣环位。请确认受术者愿意提前结束效果。'
  );
}
