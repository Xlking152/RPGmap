// A learned action grants a spell ID. Resolve mechanics from this ruleset,
// never from editable descriptions, suggested dice or costs in a character sheet.
import { pf1eSpellMetadata } from './spell-index.js';
import { schoolGlyph, spellRecipe } from './spell-recipes.js';
export { registerPf1eSpells, pf1eSpellMetadata, pf1eSpellIndexItem } from './spell-index.js';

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
  && supported(typeof value === 'string' ? value : value?.id);

function supported(id) {
  return catalog.has(id) || Boolean(pf1eSpellMetadata(id)?.spellRule);
}

export function spellAutomation(id) {
  const spell = catalog.get(id);
  if (!spell) {
    const meta = pf1eSpellMetadata(id);
    return meta?.spellRule ? { mode: meta.spellMode, gmNotes: [...meta.spellNotes] } : null;
  }
  return { mode: spell.manual ? 'manual' : spell.note ? 'assisted' : 'automatic', gmNotes: spell.note ? [spell.note] : [] };
}

export function pf1eSpellProfile(id, casting, { spellLevel } = {}) {
  return resolveProfile(id, pf1eSpellMetadata(id), casting, spellLevel);
}

// Only used by the trusted data build. The saved action provides a CL 1
// display preview. Casts are always resolved again from the server index.
export function compilePf1eSpell(item) {
  const { id, name } = item;
  if (!id || !name) throw new Error('法术必须有 ID 和名称');
  const starter = catalog.has(id);
  const { note, ...spellRule } = starter ? {} : spellRecipe(item);
  const { mode: spellMode, gmNotes: spellNotes } = starter ? spellAutomation(id) : {
    mode: spellRule.manual ? 'manual' : note ? 'assisted' : 'automatic', gmNotes: note ? [note] : [],
  };
  const spellLevel = item.spellLevel ?? item.cost?.spellLevel ?? catalog.get(id)?.level;
  if (!Number.isInteger(spellLevel) || spellLevel < 0 || spellLevel > 9) throw new Error('缺少有效法术环位 ' + id);
  const record = { ...item, spellLevel, spellMode, spellNotes, automation: spellMode,
    ...!starter && { spellRule, spellGlyph: schoolGlyph(item.school) } };
  if (starter) return record;
  const { action } = resolveProfile(id, record, {}, spellLevel);
  return { ...record, ...action };
}

function resolveProfile(id, meta, casting, spellLevel) {
  const spell = catalog.get(id) || (meta?.spellRule && { ...meta.spellRule, name: meta.name, level: meta.spellLevel });
  if (!spell) return null;
  const cl = Math.max(1, Math.floor(casting?.casterLevel || 1));
  const value = item => typeof item === 'function' ? item(cl) : item;
  const { mode = 'single', status, name, size, boost, save, attack } = spell;
  const level = Number.isInteger(spellLevel) && spellLevel >= 0 && spellLevel <= 9 ? spellLevel : spell.level;
  const dc = 10 + level + (casting?.abilityMod || 0);
  const rounds = spell.perRound ? spell.perRound * cl : value(spell.rounds);
  const statusId = 'pf1e-' + status;
  const scaled = Math.min(cl, spell.cap || cl);
  const dice = spell.die ? Math.min(spell.cap, Math.max(1, Math.floor(cl / (spell.divisor || 1)))) + 'd' + spell.die
    : spell.flatPerLevel ? String(spell.flatPerLevel * scaled)
    : spell.wounds ? spell.wounds + 'd8+' + scaled : null;
  const formula = (value(spell.formula) || (boost ? null : dice))?.replace('CL', cl);
  const automation = catalog.has(id) ? spellAutomation(id) : { mode: meta.spellMode, gmNotes: [...meta.spellNotes] };
  const range = { close, medium, far }[spell.range] || spell.range;
  const melee = attack === 'touch';
  const action = {
    id, name, category: 'spell', rangeMeters: value(range),
    cost: level ? { type: 'spellSlot', spellLevel: level, amount: 1 } : { type: 'none', spellLevel: 0 },
    targeting: { mode, sizeMeters: size, angleDeg: 90, maxTargets: mode === 'multi' ? spell.maxTargets || cl : null,
      includeAllies: Boolean(boost || size && !spell.excludeSelf), includeSelf: !spell.excludeSelf && Boolean(boost || mode === 'self' || mode === 'circle' || mode === 'rect') },
    check: attack ? { kind: 'attack', attackType: melee ? 'touch' : 'ranged_touch', defenseStat: 'touchAc',
      bonusFormula: melee ? '@combat.meleeAttack' : '@combat.rangedAttack' }
      : save ? { kind: 'save', saveAbility: save, dc,
        saveOutcome: spell.fullDamage || spell.savedDice ? 'partial' : formula && !spell.negate ? 'half' : 'negates',
        ...spell.fullDamage && { partialMultiplier: 1 } } : { kind: 'none' },
    effects: {
      damage: formula ? [{ formula, damageType: spell.element, label: name, multiplyOnCrit: Boolean(attack) },
        ...spell.cold ? [{ formula: spell.cold, damageType: '寒冷', label: name }] : []] : [],
      healing: boost && dice || value(spell.heal),
      removeStatuses: spell.cleanse?.split(' ').map(key => ({ statusId: 'pf1e-' + key, trigger: 'always' })) || [],
      applyStatuses: status ? [{ statusId, trigger: save ? 'onSaveFail' : attack ? 'onHit' : 'always',
        ...(rounds ? { duration: { unit: 'rounds', value: rounds } } : {}) }] : [],
    },
    terrain: spell.elemental ? { enabled: true, damageValue: 1, affectsDoors: true, affectsDestructible: true } : null,
  };
  return {
    action, ...automation, dc, centered: spell.centered, alliesOnly: boost && size,
    casterLevel: cl, spread: spell.spread, afterAttack: spell.afterAttack, fullDamage: spell.fullDamage, divineHalf: spell.divineHalf,
    savedDice: spell.savedDice?.replace('CL', cl), critRounds: spell.critRounds,
    checkSr: automation.mode !== 'manual' && !spell.noSr && !/^(否|无|不可|no\b)/i.test(meta?.spellResistance || '')
      && !['pf1e-acid-splash', 'pf1e-grease', 'pf1e-mage-armor', 'chm-spell-蛛网术'].includes(id),
    rays: spell.rays ? Math.max(1, Math.min(3, 1 + Math.floor((cl - 3) / 4))) : 1, disintegrate: spell.disintegrate,
    marker: spell.marker ? { id: statusId, name, description: automation.gmNotes[0], scopes: ['actor'], category: boost ? 'buff' : 'debuff', icon: 'sparkles' } : null,
  };
}
