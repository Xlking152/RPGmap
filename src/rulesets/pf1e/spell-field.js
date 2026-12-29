// Spells whose later attacks or position are chosen by the caster. The
// repeat counter is attached to the caster rather than the affected area.
export function addFieldSpells(define) {
  const option = (id, name, rule = {}) => ({ id, name, rule });
  const circle = (size) => ({ mode: 'circle', size });
  const group = { mode: 'multi', maxTargets: 64 };
  const pulse = { repeat: { byDuration: true } };
  const force = '力场',
    fire = '火焰',
    piercing = '穿刺',
    blunt = '钝击';
  const ref = { save: 'ref' };
  for (const [key, die, suffix, range] of [
    ['make-whole', 5, 0, 'close'],
    ['greater-makewhole', 10, 1, 3],
    ['hammer-of-mending', 1000, 0, 9],
  ]) {
    const hammer = key === 'hammer-of-mending';
    define(
      key,
      range,
      {
        die: 6,
        cap: die,
        boost: true,
        requires: 'construct',
        repair: suffix,
        ...(hammer && { ...circle(9), centered: true, noSr: true, allCreatures: true }),
      },
      '选择需要修理的构装生物。物品耐久、魔法属性与已摧毁物品是否可修复由 GM 处理。'
    );
  }
  define(
    'acid-fog',
    'medium',
    { ...circle(6), ...pulse, noSr: true, formula: '2d6', element: '强酸' },
    '每轮续用，选择仍在酸雾中的生物。遮蔽、移动和物品腐蚀由 GM 核对。'
  );
  define(
    'incendiary-cloud',
    'medium',
    { ...circle(6), ...pulse, ...ref, noSr: true, formula: '6d6', element: fire },
    '每轮按烟云移动后的位置续用，重新进行反射豁免。'
  );
  define(
    'wail-of-the-banshee',
    'close',
    {
      ...circle(12),
      requires: 'living',
      nearest: true,
      excludeSelf: true,
      save: 'fort',
      negate: true,
      flatPerLevel: 10,
      element: '死亡',
    },
    '按距中心从近到远每级一名活物，排除施法者和耳聋者。请核实隔音条件。'
  );
  define(
    'mages-faithful-hound',
    'close',
    {
      ...pulse,
      noSr: true,
      attack: 'melee',
      fixedAttack: 10,
      formula: '2d6+3',
      element: '穿刺/魔法',
      physical: true,
    },
    '在第一次啮咬时结算。每轮一次。犬的位置、隐形优势与感知距离请核对。'
  );
  define(
    'mages-sword',
    'close',
    { ...pulse, attack: 'melee', sword: true, critThreatMin: 19, formula: '4d6+3', element: force },
    '每轮一次，CL ＋施法属性修正 ＋3 对 AC。请核实视线、指令及抗力成功时的消解。'
  );
  const spiritualForms = [
    [20, 2],
    [19, 2],
    [18, 2],
    [20, 3],
    [20, 4],
  ].map(([n, x]) =>
    option('crit-' + n + '-' + x, (n === 20 ? '20' : n + '–20') + ' / ×' + x, { critThreatMin: n, critMultiplier: x })
  );
  define(
    'spiritual-weapon',
    'medium',
    {
      ...pulse,
      attack: 'melee',
      spiritual: true,
      formula: '1d8+CL',
      formulaCap: 5,
      formulaDivisor: 3,
      element: force,
      effectOptions: spiritualForms,
    },
    '首次选择武器重击范围。首次或换目标只攻击一次，在后续轮继续攻击同一目标时按 BAB 连击。抗力成功时请解除法术。'
  );
  define(
    'magic-stone',
    6,
    {
      attack: 'ranged',
      formula: '1d6+1',
      element: '钝击/魔法',
      physical: true,
      against: 'magic-stone',
      attackExtra: 1,
      repeat: { shots: 3, free: true, fixed: 300 },
    },
    '按施法者投掷，计入 +1 增强；击中不死生物为 2d6+2。使用投石索或交给他人时请核对距离、攻击者和额外修正。'
  );
  define(
    'produce-flame',
    36,
    {
      attack: 'ranged_touch',
      formula: '1d6+CL',
      formulaCap: 5,
      element: fire,
      repeat: { free: true, duration: 10, timeCost: 10 },
      effectOptions: [option('throw', '投掷 · 120 尺'), option('touch', '近战接触', { attack: 'touch', range: 1.5 })],
    },
    '首次攻击时结算。每击缩短 1 分钟，续用时可切换攻击方式。'
  );
  define(
    'flame-blade',
    1.5,
    {
      attack: 'touch',
      formula: '1d8+CL',
      formulaCap: 10,
      formulaDivisor: 2,
      element: fire,
      repeat: { free: true, duration: 10, unlimited: true },
    },
    '近战接触，不加力量伤害。每级 1 分钟内可反复攻击，行动次数和引燃物品由 GM 核对。'
  );
  define(
    'wall-of-stone',
    'medium',
    { mode: 'self', noSr: true, mapKind: 'stoneWall' },
    '地图施法生成永久石墙，挡路并遮挡视线。GM 确认岩石支撑、占位及受困者豁免。直墙上限每级 2.25 平方米，异形与加厚另裁定。'
  );
  define(
    'wall-of-fire',
    'medium',
    {
      ...group,
      formula: '2d6+CL',
      formulaCap: 20,
      element: fire,
      against: 'fire-wall',
      mapKind: 'fireWall',
      repeat: { free: true, indefinite: true, unlimited: true },
      effectOptions: [
        option('through', '穿过或出现在墙上'),
        option('near', '热侧 10 尺内', { formula: '2d4' }),
        option('far', '热侧 10–20 尺', { formula: '1d4' }),
      ],
    },
    '直墙最长每级 6 米。穿越与热侧 3、6 米内分组结算，不死生物伤害翻倍。专注后每级另 1 轮。环形、特殊抗力由 GM 裁定。手选续用与地图施法分开。'
  );
  for (const [key, die] of [
    ['spike-growth', 4],
    ['spike-stones', 8],
  ]) {
    define(
      key,
      'medium',
      {
        ...group,
        ...ref,
        formula: '1d' + die,
        element: piercing,
        physical: true,
        fullDamage: true,
        status: 'spike-wound',
        rounds: 14400,
        repeat: { free: true, duration: 600, unlimited: true },
      },
      '每通过 5 尺结算一次。受到伤害且反射失败时移速减半，治疗或急救后解除。飞行、地形和实际行进距离请核对。'
    );
  }
  define(
    'create-pit',
    'medium',
    { mode: 'rect', size: 3, noSr: true, mapKind: 'pit', environmentDestruction: { mode: 'obliterate', maxDepthFeet: 30 } },
    '地图施法造 3 米方坑，持续 1 轮加每级 1 轮。GM 确认反射豁免、避险者、坠伤和恢复占位。旧地形破坏仍须手动修复。'
  );
  define(
    'earthquake',
    'far',
    {
      ...circle(24),
      noSr: true,
      ...ref,
      fixedDc: 15,
      against: 'earthquake',
      effectOptions: [
        option('open', '开阔地面', { status: 'prone', indefinite: true }),
        option('rubble', '坍塌或落石', { formula: '8d6', element: blunt, physical: true,
          environmentDestruction: { mode: 'to_rubble', damageType: 'bludgeoning' } }),
        option('swamp', '沼泽、河湖与沙地', { fixedDc: 15, status: 'trapped', indefinite: true }),
      ],
    },
    '选择地形。坍塌或落石可由 GM 启用地形破坏，范围内变为废墟。开阔地面另掷裂缝概率和反射。掩埋、溺水和逃出由 GM 处理。'
  );
  define(
    'transmute-rock-to-mud',
    'medium',
    { ...group, noSr: true, ...ref, formula: '8d6', element: blunt, physical: true },
    '仅针对岩石顶棚塌落下方的生物。地表陷落与泥地移动需 GM 核对。'
  );
  define(
    'meteor-swarm',
    'far',
    { ...circle(12), ...ref, meteors: true, formula: '6d6', element: fire,
      environmentDestruction: { mode: 'to_rubble', damageType: 'fire' } },
    '默认四颗同一落点，也可分别固定坐标或选直击目标。直击未中按目标中心近似最近角。分别豁免，合计火焰伤害只扣一次抗力。GM 可启用地形破坏，各落点范围变为废墟。'
  );
  define(
    'explosive-runes',
    1.5,
    { ...circle(3), ...ref, formula: '6d6', element: force, readRadius: 1.5 },
    '触发时选择符文位置。按 5 尺内可阅读者无豁免，其他人反射减半。物体损伤及阅读权限请核对。'
  );
  define(
    'whirlwind',
    'far',
    { ...circle(4.5), ...ref, negate: true, formula: '3d6', element: '无类型', against: 'whirlwind', ...pulse },
    '大型或更小者反射失败受伤，中型或更小者另作反射。卷入后续用时自动受 1d8。移动、甩出、失控和跌落由 GM 处理。'
  );
}
