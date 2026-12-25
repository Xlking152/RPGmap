// Structured catalogue fields can establish a target, a save, an SR
// check and a clock independently of the spell's special consequences.
// No description is parsed. Only the offline builder and verified book
// importer call this compiler. Ambiguous or missing fields stay manual.
const compact = (text) =>
  String(text || '')
    .replace(/\s/g, '')
    .replaceAll('，', ',')
    .replaceAll('英尺', '尺');

export function spellDuration(value) {
  const text = compact(value)
    .replace(/[（(](?:(?:可[解消][消除解]|D),?)?(?:见[下后]文)?[)）]/gi, '')
    .replace(/(?:或)?(?:直至|直到)(?:耗散|耗尽|被触发|触发)(?:为止)?$/, '')
    .replace(/[;；]?见[后下]文$/, '');
  if (text === '永久') return { indefinite: true };
  const match = /^(\d+)(轮|分钟|小时|日|天)(?:\/(等级|级|CL|施法者等级))?$/i.exec(text);
  if (!match) return null;
  const n = Number(match[1]) * { 轮: 1, 分钟: 10, 小时: 600, 日: 14400, 天: 14400 }[match[2]];
  if (n <= 0 || n > 144000) return null;
  return match[3] ? { perRound: n } : { rounds: n };
}

export function spellGeometry(item) {
  const label = compact(item.rangeText).split(/[（(]/)[0];
  const area = compact(item.areaText);
  const target = compact(item.targetText).replace(/(?:[（(,;；])?见[后下]文[)）]?$/, '');
  const range =
    { 近距: 'close', 中距: 'medium', 远距: 'far', 长距: 'far', 接触: 1.5, 触摸: 1.5 }[label] ??
    (/^\d+尺$/.test(label) ? parseInt(label, 10) * 0.3 : 0);
  if (area) {
    if (/每|等级|CL|或|至多|最多/i.test(area)) return null;
    const radius = /半径(?:为)?(\d+)尺|(\d+)尺半径/.exec(area);
    const diameter = /直径(?:为)?(\d+)尺|(\d+)尺直径/.exec(area);
    const distance = radius ? Number(radius[1] || radius[2]) : Number(diameter?.[1] || diameter?.[2]) / 2;
    const centered = /(?:以你|以自身|以施法者)为中心|由你发出/.test(area) || /^(个人|自身|自我)$/.test(label);
    if ((range || centered) && distance > 0 && distance <= 360) {
      return { range: centered ? distance * 0.3 : range, mode: 'circle', size: distance * 0.3, centered };
    }
    if (range && typeof range === 'number' && /锥形|线形|直线/.test(area)) {
      return { range, mode: area.includes('锥形') ? 'cone' : 'line', size: range };
    }
    return null;
  }
  if (item.effectText && !target) {
    if (range && /^(?:一[道束条]|1[道束条])?射线$/.test(compact(item.effectText)))
      return { range, attack: 'ranged_touch' };
    return null;
  }
  if (/^(?:自身|自己|自我|你|施法者)$/.test(target) || (!target && /^(?:个人|自身|自我)$/.test(label))) {
    return { range: 0, mode: 'self', boost: true };
  }
  if (!range) return null;
  const multi =
    /^(?:至多|最多|最高)?(?:每(?:个)?(?:等级|CL|级)(?:一|1)[名个位](?:接触(?:到)?的)?(?:自愿的?)?|(?:1|一)(?:名|个|位)?)(?:生物|活物|盟友|敌人|动物|类人生物|不死生物)(?:\/(?:等级|级|CL))?$/.test(
      target
    );
  const spread = /(?:不(?:得|能|可|会)?超过|至多|最多|不大于|相距不超过)30尺/.test(target);
  if (
    (multi || (spread && /生物|活物|盟友|敌人/.test(target))) &&
    (/^(?:至多|最多|最高)?每个?(?:等级|CL|级)(?:一|1)[名个位]/.test(target) ||
      /^(?:1|一)(?:名|个|位)?(?:生物|活物|盟友|敌人|类人生物|动物)\/(?:等级|级|CL)/.test(target))
  ) {
    return { range, mode: 'multi', ...(spread && { spread: 9 }) };
  }
  const group = /^(?:最高|至多|最多)?([1-9])(?:名|个|位)(?:生物|活物|盟友|敌人)/.exec(target);
  if (group && spread) return { range, mode: 'multi', maxTargets: Number(group[1]), spread: 9 };
  if (
    /^(?:一|1)?(?:名|个|位)?(?:你所?)?(?:接触(?:到)?的)?(?:一|1)?(?:个|名|位)?(?:自愿的?|友方|友善|盟友)?(?:盟友|活物|生物|类人生物|动物|不死生物|人形生物|目标|魔法兽|构装体|敌人|活着的生物|自愿生物|活的生物|动物伙伴|魔宠|坐骑)(?:或物体)?$/.test(
      target
    )
  ) {
    return { range };
  }
  return null;
}

export function structuredRecipe(item) {
  const shape = spellGeometry(item);
  const text = compact(item.saveText)
    .replace(/^(意志|反射|强韧),?(?:过则|通过时|成功时|成功|通过|可)/, '$1')
    .replace(/^((?:意志|反射|强韧))则/, '$1');
  const personal = shape?.mode === 'self';
  const harmless = personal || /无害/.test(text) || /自愿|友方|盟友/.test(item.targetText || '');
  const check =
    !harmless &&
    /^(意志|反射|强韧),?(?:豁免)?(?:通过则|成功则)?(减半|无效|部分生效|部分有效)(?:[（(]见[下后]文[）)])?$/.exec(
      text
    );
  const save = check && { 意志: 'will', 反射: 'ref', 强韧: 'fort' }[check[1]];
  const clock = spellDuration(item.duration);
  const marker =
    shape && !shape.size && clock && (harmless || text === '无' || check?.[2] === '无效' || (!text && shape.attack));
  const sr = compact(item.spellResistance);
  const resistance = !personal && /^(可|是|有)(?:$|[（(])/.test(sr);
  if (shape && (save || marker || shape.attack || (resistance && !harmless))) {
    const notes = [];
    if (shape.size) notes.push('辅助定位初始范围');
    if (save) notes.push(`按${check[1]}豁免${check[2]}检定`);
    if (marker) notes.push(clock.indefinite ? '记录至手动解除' : '记录持续时间');
    if (shape.attack) notes.push('远程接触检定');
    if (!save && !marker && !shape.attack && !shape.size && resistance) notes.push('检定法术抗力');
    const touch = shape.range === 1.5 && save && compact(item.rangeText) === '接触';
    if (touch) notes.push('非自愿目标需先接触命中');
    return {
      ...shape,
      boost: Boolean(harmless || (!save && !shape.size && !shape.attack)),
      noSr: !resistance,
      ...(save &&
        (touch || shape.attack
          ? { attack: shape.attack || 'touch', afterAttack: save, negate: check[2] === '无效' }
          : { save, ...(check[2] !== '无效' && { saveOutcome: check[2] === '减半' ? 'half' : 'partial' }) })),
      ...(marker && { marker: true, status: item.id.replace(/^pf1e-/, ''), ...clock }),
      note: notes.join('，') + '。请核对目标资格，具体结果与提前终止条件由 GM 处理。',
    };
  }
  if (shape?.size) return { ...shape, noSr: true, note: '仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。' };
  return {
    ...(shape || { range: 0, mode: 'self' }),
    boost: true,
    noSr: true,
    manual: true,
    note:
      !shape || personal
        ? '仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。'
        : '登记目标与消耗，检定、抗力及效果请由 GM 裁定。',
  };
}
