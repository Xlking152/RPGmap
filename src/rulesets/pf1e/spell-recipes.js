// Build-time only. Only a reviewed, exact SRD anchor can select a recipe.
// Neither flavor text nor a sheet's editable action is a source of effects.
const reviewed = /* @__PURE__ */ buildReviewedRules();
function buildReviewedRules() {
  const reviewed = new Map();
  function define(keys, range, rule, note) {
    for (const key of keys.split(' ')) reviewed.set('pf1e-spell-' + key, { range, ...rule, note });
  }
  const touch = { attack: 'touch' };
  const ray = { attack: 'ranged_touch' };
  const circle = size => ({ mode: 'circle', size });
  const group = { mode: 'multi', spread: 9 };
  const stun = { status: 'stunned', rounds: 1 };
  const dice = (element, die, cap, divisor) => ({ element, die, cap, divisor });
  const fixed = (element, formula) => ({ element, formula });

  // CRB. Special cases that require decisions are called out before spending.
  define('shocking-grasp', 1.5, { ...touch, ...dice('电击', 6, 5) }, '对金属目标的 +3 接触加值请另计。');
  define('acid-arrow', 'far', { ...ray, ...fixed('强酸', '2d4'), noSr: true }, '结算首次伤害。每 3 施法者等级追加 1 轮 2d4 强酸，最多追加 6 轮，由 GM 跟踪。');
  define('polar-ray', 'medium', { ...ray, ...dice('寒冷', 6, 25) }, '命中另吸取 1d4 敏捷，请由 GM 处理。');
  define('searing-light', 'medium', { ...ray, ...dice('神圣', 8, 5, 2) }, '按普通活物计算。对不死生物和构装体请改由 GM 结算。');
  define('sound-burst', 'close', { ...circle(3), ...fixed('音波', '1d8'), ...stun, save: 'fort', fullDamage: true }, '强韧只抵消震慑。无听觉目标请移除震慑。');
  define('shout', 9, { mode: 'cone', size: 9, ...fixed('音波', '5d6'), save: 'fort', elemental: true }, '强韧失败另耳聋 2d6 轮。晶体生物和易碎物单独裁定。');
  define('shout-greater', 18, { mode: 'cone', size: 18, ...fixed('音波', '10d6'), ...stun, save: 'fort', elemental: true }, '耳聋 4d6 轮，强韧成功时间减半。晶体生物和易碎物单独裁定。');
  define('chain-lightning', 'far', { ...dice('电击', 6, 20), save: 'ref' }, '只结算主目标。9 米内的次要目标数量、豁免和伤害请另算。');
  define('delayed-blast-fireball', 'far', { ...circle(6), ...dice('火焰', 6, 20), save: 'ref', elemental: true }, '按立即引爆结算。选择延迟时请等到引爆轮再确认。');
  define('ice-storm', 'far', { ...circle(6), ...fixed('钝击', '3d6'), cold: '2d6', noSr: false, elemental: true }, '仅首次降雹造成伤害。视听与困难地形由 GM 跟踪，每等级 1 轮。');
  define('flame-strike', 'medium', { ...circle(3), ...dice('火焰', 6, 15), divineHalf: true, save: 'ref', elemental: true }, '按地面投影结算，半数伤害来自神力。请核对柱体内的高度。');
  define('finger-of-death', 'close', { flatPerLevel: 10, element: '死亡', save: 'fort', savedDice: '3d6+CL' }, '请先核对死亡效果免疫。');
  define('destruction', 'close', { flatPerLevel: 10, element: '死亡', save: 'fort', savedDice: '10d6' }, '请先核对死亡效果免疫，目标死亡时由 GM 处理遗体。');
  define('slay-living', 1.5, { ...touch, ...fixed('死亡', '12d6+CL'), afterAttack: 'fort', savedDice: '3d6+CL' }, '请确认目标为活物且不免疫死亡效果。');
  define('glitterdust', 'medium', { ...circle(3), save: 'will', status: 'blinded', perRound: 1, noSr: true }, '意志失败目盲，每轮末可再豁免。显形和潜行惩罚由 GM 处理。');
  define('entangle', 'far', { ...circle(12), save: 'ref', status: 'entangled', perRound: 10, noSr: true }, '请确认有植物。后续移动、再次豁免、脱困和困难地形由 GM 处理。');
  for (const [key, kind] of [['hold-person','类人生物'], ['hold-monster','活物']]) {
    const rule = { save: 'will', status: 'paralyzed', perRound: 1 };
    const note = '请先确认目标为' + kind + '。目标每轮可重新豁免，成功后移除麻痹。';
    define(key, 'medium', rule, note);
    define(key + '-mass', 'medium', { ...rule, ...group, maxTargets: 64 }, note);
  }

  const living = '默认目标为活物。不死生物的反转效果请改由 GM 单独结算。';
  for (const [i, key] of ['light', 'moderate', 'serious', 'critical'].entries()) {
    for (const mass of [false, true]) {
      const suffix = key + '-wounds' + (mass ? '-mass' : '');
      const rule = { wounds: i + 1, cap: (i + 1) * 5 + (mass ? 20 : 0), ...mass && group };
      const range = mass ? 'close' : 1.5;
      define('cure-' + suffix, range, { ...rule, boost: true }, living);
      define('inflict-' + suffix, range, { ...rule, element: '负能量', ...mass ? { save: 'will' } : { ...touch, afterAttack: 'will' } }, living);
    }
  }
  const heal = { boost: true, cleanse: 'blinded exhausted fatigued stunned', flatPerLevel: 10 };
  const cleanseNote = living + '自动解除目盲、力竭、疲乏和震慑，其余异常由 GM 清除。';
  define('heal', 1.5, { ...heal, cap: 15 }, cleanseNote);
  define('heal-mass', 'close', { ...heal, ...group, maxTargets: 64, cap: 25 }, cleanseNote);
  define('remove-paralysis', 'close', { boost: true, cleanse: 'paralyzed' }, '自动解除单个目标的麻痹。多目标时改由 GM 裁定额外豁免。');
  define('remove-blindness-deafness', 1.5, { boost: true, cleanse: 'blinded' }, '当前选择解除目盲。若要解除耳聋，请改由 GM 处理。');

  // APG / UM. Explicit timings for staggered and dazed markers, distinct
  // from stunned, which has additional mechanical consequences in PF1e.
  define('corrosive-touch', 1.5, { ...touch, ...dice('强酸', 4, 5) });
  define('cold-ice-strike', 9, { mode: 'line', size: 9, ...dice('寒冷', 6, 15), save: 'ref', elemental: true });
  define('thundering-drums', 4.5, { mode: 'cone', size: 4.5, ...dice('音波', 8, 5), save: 'fort', status: 'prone' });
  define('chord-of-shards', 4.5, { mode: 'cone', size: 4.5, ...fixed('穿刺', '2d6'), save: 'ref', negate: true, noSr: true }, '请先确认施法者正在进行吟游表演。');
  define('disrupt-undead', 'close', { ...ray, ...fixed('正能量', '1d6') }, '请仅选择不死生物。');
  define('repair-undead', 1.5, { boost: true, wounds: 1, cap: 5 }, '请仅选择不死生物或可受负能量治疗的目标。');
  define('repair-undead-mass', 'close', { ...group, boost: true, wounds: 1, cap: 20 }, '请仅选择不死生物或可受负能量治疗的目标。');
  define('mind-thrust-i', 'close', { ...dice('心灵', 6, 5), save: 'will' }, '请先确认目标有智力属性且不免疫心灵效果。');
  define('stone-call', 'medium', { ...circle(12), ...fixed('钝击', '2d6'), noSr: true, elemental: true }, '仅结算落石。困难地形每等级持续 1 轮，由 GM 标记。');
  define('stormbolts', 9, { ...circle(9), ...dice('电击', 8, 20), ...stun, centered: true, excludeSelf: true, save: 'fort' }, '默认排除施法者，确认前请核对免受影响的目标。');
  define('force-punch', 1.5, { ...touch, ...dice('力场', 4, 10), afterAttack: 'fort', fullDamage: true }, '强韧失败时 GM 按体型、等级和障碍物处理击退。');
  define('frigid-touch', 1.5, { ...touch, ...fixed('寒冷','4d6'), marker: true, status: 'staggered', rounds: 1, critRounds: 10 }, '自动计时恍惚，重击时持续 10 轮。行动限制由 GM 执行。');
  define('ear-piercing-scream', 'close', { ...dice('音波', 6, 5, 2), marker: true, status: 'dazed', rounds: 1, save: 'fort' }, '自动计时晕眩，行动限制由 GM 执行。');

  function mark(keys, range, duration, note, extra = {}) {
    for (const key of keys.split(' ')) define(key, range, {
      status: 'spell-' + key, marker: true, boost: true, ...range === 0 && { mode: 'self' },
      ...duration, ...extra,
    }, '自动计时。' + note);
  }
  mark('divine-favor', 0, { rounds: 10 }, '攻击与武器伤害的幸运加值请另计。');
  mark('divine-power righteous-might', 0, { perRound: 1 }, '体型、临时生命与战斗修正请另计。');
  mark('expeditious-retreat invisibility-purge', 0, { perRound: 10 }, '移动或显形效果请另计。');
  mark('see-invisibility comprehend-languages', 0, { perRound: 100 }, '观察与语言信息由 GM 揭示。');
  mark('longstrider false-life', 0, { perRound: 600 }, '移动或临时生命请另计，耗尽时请移除。');
  mark('resistance', 1.5, { rounds: 10 }, '豁免的 +1 抗力加值请另计。');
  mark('displacement', 1.5, { perRound: 1 }, '失手率由 GM 单独检定。');
  mark('blur death-ward true-seeing spell-resistance heroism-greater', 1.5, { perRound: 10 }, '具体防护、感知和加值由 GM 处理。');
  mark('freedom-of-movement air-walk spider-climb', 1.5, { perRound: 100 }, '移动方式、高度和体型限制由 GM 处理。');
  mark('heroism resist-energy protection-from-energy', 1.5, { perRound: 100 }, '类型、数值与耗尽条件由 GM 处理。');
  mark('nondetection', 1.5, { perRound: 600 }, '材料与对抗检定由 GM 处理。');
  mark('good-hope', 'medium', { perRound: 10 }, '请核对活物限制与士气加值。', group);
  mark('water-walk', 1.5, { perRound: 100 }, '移动和对非自愿目标的豁免由 GM 处理。', { mode: 'multi' });
  for (const [key, stat] of Object.entries({ 'bulls-strength':'力量', 'cats-grace':'敏捷', 'bears-endurance':'体质', 'owls-wisdom':'感知', 'eagles-splendor':'魅力', 'foxs-cunning':'智力' })) {
    const note = stat + '的 +4 增强加值与同类效果叠加请另计。';
    mark(key, 1.5, { perRound: 10 }, note);
    mark(key + '-mass', 'close', { perRound: 10 }, note, group);
  }

  return reviewed;
}

// Geometry hints read only the structured range and area fields. Never
// infer a damage roll, status, attack or save from arbitrary prose.
function template({ rangeText, areaText, targetText }) {
  const rangeLabel = String(rangeText || '').replace(/\s/g, '');
  const range = { 近距:'close', 中距:'medium', 远距:'far', 接触:1.5 }[rangeLabel.split(/[（(]/)[0]]
    ?? (/^\d+英?尺$/.test(rangeLabel) ? Number.parseInt(rangeLabel) * .3 : 0);
  const area = String(areaText || '').replace(/\s/g, '');
  if (range && area && !/每|等级|CL|或|至多|直径|最多/i.test(area)) {
    const radius = /半径(\d+)英?尺|(\d+)英?尺半径/.exec(area);
    const distance = Number(radius?.[1] || radius?.[2]);
    if (distance > 0 && distance <= 360) return { range, mode: 'circle', size: distance * .3, centered: /^以你为中心/.test(area) };
    if (typeof range === 'number' && /锥形|线形|直线/.test(area)) return { range, mode: area.includes('锥形') ? 'cone' : 'line', size: range };
  }
  if (range && targetText && /^(?:一个|一名|1个|接触到的)(?:活物|生物|类人生物)$/.test(targetText.replace(/\s/g,''))) return { range, boost: true };
  return { range: 0, mode: 'self' };
}

export function spellRecipe(item) {
  const rule = reviewed.get(item.id);
  if (rule) return rule;
  const hint = template(item);
  if (hint.size) return { ...hint, noSr: true, note: '仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。' };
  return { ...hint, noSr: true, manual: true, note: hint.mode === 'self'
    ? '仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。'
    : '登记目标与消耗，检定、抗力及效果请由 GM 裁定。' };
}

export function schoolGlyph(school = '') {
  const text = String(school);
  const energy = ['火', '寒冷', '电', '音波', '强酸', '医疗', '力场'].findIndex(key => text.includes(key));
  if (energy >= 0) return 44 + energy;
  const schoolIndex = ['防护','咒法','预言','惑控','塑能','幻术','死灵','变化'].findIndex(key => text.startsWith(key));
  return schoolIndex < 0 ? 43 : 35 + schoolIndex;
}
