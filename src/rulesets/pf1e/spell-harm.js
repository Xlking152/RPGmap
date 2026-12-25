import { abilityNames } from './ability-harm.js';

// The several things translated as an ability loss have different cures.
// Material costs, choices of special curses and historical conditions are
// intentionally left visible in the card text.
export function addHarm(define) {
  const ray = { attack: 'ranged_touch' };
  const touch = { attack: 'touch', afterAttack: 'fort', fullDamage: true };
  const pulse = { duration: 1, byDuration: true };
  const circle = (size) => ({ mode: 'circle', size });
  const harm = (key, dice, extra = {}) => ({ injury: { key, dice, ...extra }, variable: typeof dice === 'string' });
  define(
    'polar-ray',
    'medium',
    { ...ray, die: 6, cap: 25, element: '寒冷', ...harm('dex', '1d4', { drain: true }) },
    '另吸取 1d4 敏捷。吸取不随休息恢复。'
  );
  define(
    'polar-midnight',
    'close',
    {
      ...circle(9),
      element: '寒冷',
      formula: '5d6',
      save: 'fort',
      fullDamage: true,
      ...harm('dex', '1d6'),
      repeat: pulse,
    },
    '每轮续用，强韧成功仅免敏捷伤害。未移动时的冰封与地形请 GM 核对。'
  );
  define(
    'chill-touch',
    1.5,
    {
      ...touch,
      element: '负能量',
      formula: '1d6',
      ...harm('str', 1, { chill: true }),
      repeat: { free: true, indefinite: true },
    },
    '每级一次接触。不死生物改为意志对惊慌。释放其他法术或不再保留接触时请解除续用。'
  );
  define(
    'calcific-touch',
    1.5,
    {
      ...touch,
      ...harm('dex', '1d4', { calcify: true, always: true }),
      status: 'slow',
      rounds: 1,
      opposite: 'haste',
      repeat: pulse,
    },
    '每轮一次，强韧仅免缓慢。累计伤害达敏捷值时石化。'
  );
  define(
    'haunting-mists',
    6,
    { ...circle(6), centered: true, save: 'will', fear: true, noSr: true, ...harm('wis', '1d2', { mist: true }) },
    '雾中战栗，意志失败另受感知伤害。离开雾区请移除战栗，隐蔽与视线由 GM 判断。'
  );
  define(
    'symbol-of-weakness',
    18,
    { ...circle(18), save: 'fort', ...harm('str', '3d6') },
    '触发时以徽记为中心结算。触发条件、持续期间新进入者、同调者由 GM 核对。'
  );
  define(
    'cloudkill',
    'medium',
    {
      ...circle(6),
      save: 'fort',
      requires: 'living',
      noSr: true,
      ...harm('con', '1d4', { cloud: true, poison: true }),
      repeat: { duration: 10, byDuration: true },
    },
    '只选活物。≤3 HD 即死，4–6 HD 强韧失败即死、成功受 1d4 体质伤害，更高 HD 成功减半。原文 6 HD 重叠，此处归前组。每轮按云雾新位置续用。'
  );
  define(
    'poison',
    1.5,
    { ...touch, requires: 'living', negate: true, ongoing: 'failed', ...harm('con', '1d3', { poison: true }) },
    '首轮起最多六次体质伤害，每轮强韧成功即结束。特殊体质和中毒免疫请核对。'
  );
  for (const [key, dice] of [
    ['enervation', '1d4'],
    ['energy-drain', '2d4'],
  ]) {
    const saveLater = key === 'energy-drain';
    define(
      key,
      'close',
      { ...ray, element: '负能量', ...harm('levels', dice, { saveLater }) },
      '不死生物改为每级 5 点临时 HP，持续 1 小时。' +
        (saveLater
          ? '24 小时后须逐级强韧判定，GM 决定经过一天时将失败的层数转为永久。'
          : '暂时负向等级每施法等级持续 1 小时，至多 15 小时。')
    );
  }
  define(
    'mindwipe',
    'close',
    { save: 'will', requires: 'living', ...harm('levels', 2, { days: true }) },
    '两个暂时负向等级，每级一天。遗忘的法术和恢复由 GM 核对。'
  );
  const keys = Object.keys(abilityNames);
  const choices = (keys, permanent = false, dispel = false) =>
    keys.map((key) => ({
      id: (dispel ? 'dispel-' : permanent ? 'permanent-' : '') + key,
      name: (dispel ? '解除减值 · ' : permanent ? '永久负向 −1 · ' : '') + abilityNames[key],
      rule: { restoreKey: key, permanent, dispel },
    }));
  define(
    'restoration-lesser',
    1.5,
    {
      boost: true,
      variable: true,
      restore: 'lesser',
      effectOptions: [...choices(keys), ...choices(keys, false, true)],
    },
    '选择一项属性，治疗 1d4 伤害或解除对应法术减值。另去除疲乏或使力竭降为疲乏。特殊诅咒请另行裁定。'
  );
  define(
    'restoration',
    1.5,
    { boost: true, restore: 'normal', effectOptions: [...choices(keys), ...choices(keys, true)] },
    '解除所有属性伤害和所选属性的吸取，默认解除暂时负向等级。改选永久负向 −1 时请核对每周限制和材料。'
  );
  define(
    'restoration-greater',
    1.5,
    { boost: true, restore: 'greater' },
    '解除属性伤害、吸取、法术减值、负向等级、困惑和疲劳。特殊精神效果和材料请核对。'
  );
  define(
    'joyful-rapture',
    18,
    {
      boost: true,
      centered: true,
      ...circle(18),
      variable: true,
      restore: 'joy',
      effectOptions: choices(['int', 'wis', 'cha']),
    },
    '盟友恢复所选心智属性伤害 1d4 点。情绪效果请 GM 核对。'
  );
  define(
    'cleanse',
    0,
    {
      boost: true,
      mode: 'self',
      restore: 'damage',
      wounds: 4,
      cap: 25,
      cleanse: 'blinded confused dazzled deafened exhausted fatigued nauseated ongoing-poison sickened',
    },
    '特殊毒素、疾病和指定破除的一项魔法请 GM 核对。'
  );
  define(
    'purify-body',
    1.5,
    {
      boost: true,
      restore: 'body',
      noSr: true,
      wounds: 3,
      cap: 20,
      cleanse: 'blinded dazzled deafened nauseated paralyzed sickened',
    },
    '治疗溢出的一半变为 1 小时临时 HP。痛苦与特殊虚弱效果请核对。'
  );
}
