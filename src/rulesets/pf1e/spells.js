// A learned action grants a spell ID. Resolve mechanics from this ruleset,
// never from editable descriptions, suggested dice or costs in a character sheet.
const catalog = new Map();
function add(name, level, range, detail = {}) {
  const spell = { name, level, range, ...detail };
  if (detail.alias) catalog.set('pf1e-' + detail.alias, { ...spell, level: detail.presetLevel ?? level });
  if (!detail.presetOnly) catalog.set('chm-spell-' + name.replace('：', '-'), spell);
}
const single = (formula, element) => ({ formula, element });
const boost = (status, rounds, note) => ({ boost: true, status, rounds, note });
const marker = (status, rounds, note) => ({ ...boost(status, rounds, note), marker: true });
const blast = (mode, size, cap, element) => ({
  mode, size, elemental: true, save: 'ref', ...single(cl => Math.min(cap, cl) + 'd6', element),
});
const close = cl => 7.5 + Math.floor(cl / 2) * 1.5;
const medium = cl => 30 + 3 * cl;
const far = cl => 120 + 12 * cl;
const minutes = cl => 10 * cl;
const tenMinutes = cl => 100 * cl;
const self = { mode: 'self' };
const first = (alias, detail) => ({ presetOnly: true, alias, ...detail });
add('酸液飞溅', 0, close, first('acid-splash', { attack: true, ...single('1d3', '强酸') }));
add('冻结射线', 0, close, first('ray-of-frost', { attack: true, ...single('1d3', '寒冷') }));
add('眩晕术', 0, close, first('daze', { save: 'will', status: 'stunned', rounds: 1, note: '请确认目标种类、生命骰与重复生效限制。' }));
add('魔法飞弹', 1, medium, first('magic-missile', { ...single(cl => {
  const count = Math.min(5, Math.ceil(cl / 2));
  return count + 'd4+' + count;
}, '力场'), note: '飞弹集中命中一名目标。分配给其他目标或护盾术阻挡由 GM 裁定。' }));
add('燃烧之手', 1, 4.5, first('burning-hands', { ...blast('cone', 4.5, 5, '火焰'), formula: cl => Math.min(5, cl) + 'd4' }));
add('油腻术', 1, close, first('grease', { mode: 'rect', size: 3, save: 'ref', status: 'prone', note: '后续移入油腻区域的检定和物品脱手由 GM 处理。' }));
add('法师护甲', 1, 1.5, first('mage-armor', boost('mage-armor', cl => 600 * cl)));
add('护盾术', 1, 0, first('shield', { ...self, ...boost('shield', minutes) }));
add('侦测魔法', 0, 18, { mode: 'cone', size: 18, manual: true, note: '由 GM 按专注轮数、遮挡物和灵光强度揭示结果。' });
add('光亮术', 0, 1.5, marker('light', tenMinutes, '记录发光状态。物品附着、实际照明和光暗抵消由 GM 处理。'));
add('稳定伤势', 0, close, marker('stabilized', null, '请确认目标正在濒死，并在其伤势变化后移除稳定标记。'));
add('治疗轻伤', 1, 1.5, { alias: 'cure-light-wounds', boost: true, heal: cl => '1d8+' + Math.min(cl, 5), note: '默认治疗活物。对不死生物的反转效果由 GM 裁定。' });
add('祝福术', 1, 15, { alias: 'bless', mode: 'circle', size: 15, centered: true, ...boost('bless', minutes) });
add('防护邪恶', 1, 1.5, { alias: 'protection-from-evil', ...boost('protection-from-evil', minutes, '请核对阵营与精神控制、召唤生物的限制。') });
add('灼热射线', 2, close, { alias: 'scorching-ray', attack: true, rays: true, ...single('4d6', '火焰'), note: '各条射线分别进行远程接触攻击，默认集中在同一目标。' });
add('隐形术', 2, 1.5, boost('invisible', minutes, '攻击导致隐形提前结束时请移除状态。'));
add('镜影术', 2, 0, { ...self, ...marker('mirror-image', minutes, '记录持续时间，镜像数量、击中与消散由 GM 裁定。') });
add('蛛网术', 2, medium, { alias: 'web', mode: 'circle', size: 6, save: 'ref', status: 'entangled', rounds: tenMinutes, note: '首次反射失败附加纠缠。后续脱困、移动和燃烧由 GM 处理。' });
add('树肤术', 2, 1.5, { alias: 'barkskin', ...boost('barkskin', tenMinutes, '使用规则包树肤状态，请核对高施法者等级的额外加值。') });
add('火球术', 3, far, { alias: 'fireball', ...blast('circle', 6, 10, '火焰') });
add('闪电束', 3, 36, { alias: 'lightning-bolt', ...blast('line', 36, 10, '电击') });
add('加速术', 2, close, { alias: 'haste', presetLevel: 3, mode: 'multi', ...boost('haste', cl => cl, '目标数受施法者等级限制，额外攻击由 GM 确认。') });
add('飞行术', 3, 1.5, marker('fly', minutes, '记录飞行状态。高度、飞行速度和法术结束后的下降由 GM 处理。'));
add('解除魔法', 3, medium, { manual: true, note: '请由 GM 逐项核对解除检定、目标效果与施法者等级。' });
add('任意门', 3, 0, { ...self, manual: true, note: '请由 GM 核对终点和同行者，再移动棋子并裁定落点异常。' });
add('高等隐形术', 3, 1.5, boost('invisible', cl => cl, '攻击不会解除此隐形状态。'));
add('石肤术', 3, 1.5, marker('stoneskin', tenMinutes, '请由 GM 跟踪减伤总量、精金穿透与材料消耗。'));
add('传送术', 4, 0, { ...self, manual: true, note: '请由 GM 核对目的地熟悉度并裁定偏移、同行者与跨图移动。' });
add('寒冰锥', 5, 18, { alias: 'cone-of-cold', ...blast('cone', 18, 15, '寒冷') });
add('解离术', 6, medium, { attack: true, disintegrate: true, ...single(cl => Math.min(40, cl * 2) + 'd6', '解离'), note: '远程接触命中后进行强韧豁免。物体和化灰后果由 GM 裁定。' });
add('高等传送术', 5, 0, { ...self, manual: true, note: '请由 GM 确认目的地描述、同行者与跨图移动。' });
add('虹光喷射', 7, 18, { mode: 'cone', size: 18, manual: true, note: '请由 GM 逐个掷骰决定光线颜色、豁免及附加效果。' });
add('阳炎爆', 8, far, { ...blast('circle', 24, 6, '阳炎'), formula: '6d6', status: 'blinded', note: '特殊生物、光敏及不死生物的额外效果由 GM 裁定。' });
add('心灵屏障', 8, close, marker('mind-blank', 14400, '记录 24 小时持续时间，侦测与心灵防护由 GM 裁定。'));
add('真言术：死', 9, close, { manual: true, note: '请由 GM 核对目标是否为生命值不超过 100 的活物及是否免疫，再裁定死亡。' });

export const isSupportedSpell = (value, ruleset) => (!ruleset || ruleset.id === 'pf1e')
  && catalog.has(typeof value === 'string' ? value : value?.id);

export function spellAutomation(id) {
  const spell = catalog.get(id);
  if (!spell) return null;
  return { mode: spell.manual ? 'manual' : spell.note ? 'assisted' : 'automatic', gmNotes: spell.note ? [spell.note] : [] };
}

export function pf1eSpellProfile(id, casting, { spellLevel } = {}) {
  const spell = catalog.get(id);
  if (!spell) return null;
  const cl = Math.max(1, Math.floor(casting?.casterLevel || 1));
  const value = item => typeof item === 'function' ? item(cl) : item;
  const level = spellLevel ?? spell.level;
  const { mode = 'single', status, name, size, boost, save, attack } = spell;
  const dc = 10 + level + (casting?.abilityMod || 0);
  const rounds = value(spell.rounds);
  const statusId = 'pf1e-' + status;
  const action = {
    id, name, category: 'spell', rangeMeters: value(spell.range),
    cost: level ? { type: 'spellSlot', spellLevel: level, amount: 1 } : { type: 'none', spellLevel: 0 },
    targeting: { mode, sizeMeters: size, angleDeg: 90, maxTargets: mode === 'multi' ? cl : null,
      includeAllies: Boolean(boost || size), includeSelf: Boolean(boost || mode === 'self' || mode === 'circle' || mode === 'rect') },
    check: attack ? { kind: 'attack', attackType: 'ranged_touch', defenseStat: 'touchAc', bonusFormula: '@combat.rangedAttack' }
      : save ? { kind: 'save', saveAbility: save, dc, saveOutcome: spell.formula ? 'half' : 'negates' } : { kind: 'none' },
    effects: {
      damage: spell.formula ? [{ formula: value(spell.formula), damageType: spell.element, label: name, multiplyOnCrit: Boolean(attack) }] : [],
      healing: value(spell.heal),
      applyStatuses: status ? [{ statusId, trigger: save ? 'onSaveFail' : 'always',
        ...(rounds ? { duration: { unit: 'rounds', value: rounds } } : {}) }] : [],
    },
    terrain: spell.elemental ? { enabled: true, damageValue: 1, affectsDoors: true, affectsDestructible: true } : null,
  };
  return {
    action, ...spellAutomation(id), dc, centered: spell.centered, alliesOnly: boost && size,
    rays: spell.rays ? Math.max(1, Math.min(3, 1 + Math.floor((cl - 3) / 4))) : 1, disintegrate: spell.disintegrate,
    marker: spell.marker ? { id: statusId, name, description: spell.note, scopes: ['actor'], category: 'buff', icon: 'sparkles' } : null,
  };
}
