// Numerical spell variants. A target's consent, a chosen ability or an
// energy tradition must be supplied explicitly, never inferred from a name.
export function addEnhancements({ define, change, timed, mark, group }) {
  const option = (id, name, rule = {}) => ({ id, name, rule });
  const attribute = (key, value, type = 'size') => change('attributes.' + key, value, type);
  const ac = (n, type) => change('defense.ac', n, type);
  const willing = [option('willing', '自愿接受（放弃豁免）'), option('resist', '强韧豁免')];
  const fort = { save: 'fort', effectOptions: [{ ...willing[0], rule: { save: null } }, willing[1]] };
  for (const direction of [1, -1]) {
    const key = direction > 0 ? 'enlarge-person' : 'reduce-person';
    for (const mass of [false, true])
      timed(
        key + (mass ? '-mass' : ''),
        'close',
        { perRound: 10 },
        [attribute('str', 2 * direction), attribute('dex', -2 * direction)],
        '限类人生物。修正体型、属性、触及、武器骰、攻击、AC 与战技。请检查可用空间，必要时调整棋子占地。',
        { ...fort, ...(mass && group) }
      );
  }
  timed(
    'animal-growth',
    'medium',
    { perRound: 10 },
    [attribute('str', 8), attribute('con', 4), attribute('dex', -2), ac(2, 'naturalIncrease')],
    '限巨型或更小动物。天生护甲增加 2，异形生物触及和空间请核对。',
    fort
  );
  timed(
    'righteous-might',
    0,
    { perRound: 1 },
    [attribute('str', 4), attribute('con', 4), attribute('dex', -2), ac(2, 'naturalEnhancement')],
    '体型增大一级。按引导方向获得伤害减免 5，15 级起提高到 10。空间和实际占地请核对。',
    { effectOptions: [option('positive', '引导正能量 · 减免／邪恶'), option('negative', '引导负能量 · 减免／善良')] }
  );
  mark('gravity-bow', 0, { perRound: 10 }, '已登记的弓与弩伤害骰提高一级。异型武器请核对。');
  mark('lead-blades', 0, { perRound: 10 }, '近战武器的伤害骰提高一级。非标准伤害骰请核对。');
  mark('long-arm', 0, { perRound: 10 }, '近战攻击触及增加 5 尺。特殊肢体请核对。');

  const abilities = [
    ['str', '力量'],
    ['dex', '敏捷'],
    ['con', '体质'],
    ['int', '智力'],
    ['wis', '感知'],
    ['cha', '魅力'],
  ];
  const curse = ['combat.attack', 'saves.all', 'checks.skills'].map((key) => change(key, -4, 'penalty'));
  timed('bestow-curse', 1.5, {}, [], '选择数值诅咒，命中后意志失败持续至解除。单独属性检定和非数值诅咒由 GM 裁定。', {
    boost: false,
    attack: 'touch',
    afterAttack: 'will',
    negate: true,
    effectOptions: [
      option('checks', '攻击、豁免和技能 −4', { modifiers: curse }),
      ...abilities.map(([key, label]) =>
        option(key, label + ' −6（最低 1）', { modifiers: [attribute(key, -6, 'penalty')] })
      ),
    ],
  });
  timed(
    'rage',
    'medium',
    { perRound: 1 },
    [
      attribute('str', 2, 'morale'),
      attribute('con', 2, 'morale'),
      change('saves.will', 1, 'morale'),
      ac(-2, 'penalty'),
    ],
    '限自愿活物。按每三级一个目标计时，结束专注后继续生效的时间与行动限制由 GM 核对。',
    { ...group, targetDivisor: 3 }
  );
  timed(
    'mind-fog',
    'medium',
    { indefinite: true },
    [change('saves.will', -10, 'penalty')],
    '意志失败时扣除意志豁免。雾中维持、离开后剩余 2d6 轮和感知检定请核对。',
    { boost: false, mode: 'circle', size: 6, save: 'will' }
  );
  mark(
    'protection-from-spells',
    1.5,
    { perRound: 100 },
    '对抗法术时豁免 +8 抗力。类法术能力、材料与接触范围请核对。',
    { mode: 'multi', targetDivisor: 4 }
  );
}
