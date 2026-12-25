// A weapon-targeted spell is carried by the wielder. Declaring the
// weapon scope here keeps the list of choices and the attack check in sync.
export function addArmaments(define) {
  function bind(id, range, perRound, weaponBuff, note, extras) {
    define(
      id,
      range,
      {
        boost: true,
        marker: true,
        status: 'spell-' + id,
        weaponBuff,
        ...(perRound ? { perRound } : { indefinite: true }),
        ...extras,
      },
      (weaponBuff.all ? '' : '先选择持有者，再选择武器。') + note
    );
  }
  const whole = '弹药按所选武器记录，耗尽或转交时请解除。';
  const end = '若不再持用，请解除对应效果。';
  const no = { noSr: true };
  const own = { mode: 'self', noSr: true };
  for (const greater of [false, true]) {
    const suffix = greater ? '-greater' : '';
    const range = greater ? 'close' : 1.5;
    const time = greater ? 600 : 10;
    const enhancement = greater ? 'quarter' : 1;
    bind(
      'magic-weapon' + suffix,
      range,
      time,
      { enhancement, kind: 'made' },
      '同类增强取高，武器视为魔法。精制品或武器面板已计入的加值请核对。' + (greater ? whole : '')
    );
    bind(
      'magic-fang' + suffix,
      range,
      time,
      { enhancement, kind: 'natural', allNatural: greater },
      '徒手和指定天生武器视为魔法。' + (greater ? '也可选全部天生武器，每件只获得 +1。' : '')
    );
  }
  bind('keen-edge', 'close', 100, { kind: 'sharp', keen: true }, '重击威胁范围翻倍，与精通重击取一次。' + whole);
  bind(
    'badgers-ferocity',
    'close',
    0,
    { kind: 'sharp', keen: true },
    '专注时扩展威胁范围。只处理所选武器，其他持有者与结束专注由 GM 核对。'
  );
  bind('unerring-weapon', 'close', 1, { confirm: true }, '确认重击 +2，每 4 级再 +1，最高 +7。' + whole);
  bind(
    'align-weapon',
    1.5,
    10,
    { options: ['善良', '邪恶', '守序', '混乱'] },
    '仅用于克服伤害减免。原有阵营与施法限制请核对。'
  );
  bind(
    'align-weapon-communal',
    1.5,
    10,
    { options: ['善良', '邪恶', '守序', '混乱'] },
    '单件武器按全部时长，分给多件时请核对时长。'
  );
  bind(
    'versatile-weapon',
    'close',
    10,
    { options: ['钝击', '寒铁', '穿刺', '银', '挥砍'] },
    '仅用于克服伤害减免。' + whole
  );
  bind(
    'heart-of-the-metal',
    'close',
    10,
    { options: ['精金', '寒铁', '银'] },
    '按选定材质克服伤害减免。材料、其他武器和物体硬度请核对。',
    no
  );
  bind(
    'bless-weapon',
    1.5,
    10,
    { bless: true },
    '对邪恶敌人自动确认重击，武器视作善良与魔法。请核对已有魔法重击能力。',
    no
  );
  for (const holy of [true, false]) {
    bind(
      holy ? 'holy-sword' : 'unholy-sword',
      1.5,
      1,
      { kind: 'melee', enhancement: 5, alignment: holy ? '善良' : '邪恶' },
      '按 +5 武器，对相反阵营额外 2d6。武器原属性、法阵与持有条件请核对。',
      no
    );
  }
  bind(
    'shillelagh',
    1.5,
    10,
    { kind: 'wood', enhancement: 1, club: true },
    '尺寸伤害提高两级。仅用于自己持用的非魔法橡木武器。',
    { mode: 'self' }
  );
  bind('weapon-of-awe', 1.5, 10, { awe: true }, '伤害 +2 神圣，重击引发 1 轮战栗。请核对特殊恐惧免疫。');
  bind(
    'disrupting-weapon',
    1.5,
    1,
    { kind: 'melee', disrupt: true },
    '命中不超过 CL 的不死生物后追加意志，失败即摧毁。'
  );
  bind('funereal-weapon', 1.5, 10, { funereal: true }, '对不死生物忽略 5 点伤害减免。传奇减免除外。');
  bind(
    'blade-of-light',
    1.5,
    1,
    { kind: 'melee', light: true },
    '视同魔法和善良。对不死生物命中 +2 神圣，额外 1d6。光照和虚体由 GM 核对。',
    no
  );
  bind(
    'crusaders-edge',
    1.5,
    10,
    { kind: 'melee', bane: true },
    '对邪恶异界生物增强提高 2，另加 2d6；重击邪恶亚种时强韧判断反胃或恶心。',
    no
  );
  bind('flame-arrow', 'close', 100, { kind: 'ammo', extra: '1d6', energy: '火焰', family: 'flaming' }, whole, no);
  bind(
    'daybreak-arrow',
    1.5,
    100,
    { kind: 'ammo', daybreak: true },
    '不死与受日光伤害者额外 1d6。特殊日光惩罚请核对。' + whole
  );
  bind('moonrise-arrow', 1.5, 100, { kind: 'ammo', moonrise: true }, '视作魔法和银。虚体不死生物额外 1d8。' + whole);
  bind(
    'flames-of-the-faithful',
    1.5,
    1,
    { extra: '1d6', energy: '火焰', family: 'flaming' },
    '命中额外 1d6 火焰。审判中的特殊重击效果请核对。'
  );
  bind(
    'sun-metal',
    1.5,
    1,
    { kind: 'melee', extra: '1d4', energy: '火焰' },
    '命中额外 1d4 火焰。浸没等提前终止条件由 GM 核对。'
  );
  bind('stone-fist', 0, 10, { all: true, fist: true }, '徒手攻击可造成致命伤害。物体硬度与特殊反制由 GM 核对。', own);
  bind(
    'firebrand',
    'close',
    1,
    { all: true, extra: '1d6', energy: '火焰' },
    '自动追加武器火伤。特殊射线、同源法术免疫和提前消耗由 GM 处理。',
    { mode: 'multi', spread: 9, targetDivisor: 4 }
  );
  bind(
    'resounding-blow',
    0,
    1,
    { all: true, kind: 'melee', extra: '1d6', energy: '音波', resound: true },
    '近战攻击额外 1d6 音波。重击触发强韧。审判或制裁的附加效果请核对。',
    own
  );
  bind(
    'black-sword-of-war',
    1.5,
    10,
    { kind: 'sharp', bleed: true },
    '伤及生命值后，每轮流血等于半施法等级，最高 5。额外触发限制请核对。'
  );
  bind('instrument-of-agony', 1.5, 10, { all: true }, '按持续握持计算威吓 +2 士气。提前结束触发与松手时请解除。', {
    modifiers: [{ target: 'system.checks.skill.intimidate', value: 2, mode: 'add', bonusType: 'morale' }],
  });
}
