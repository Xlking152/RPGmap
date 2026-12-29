// A learned action grants a spell ID. Resolve mechanics from this ruleset,
// never from editable descriptions, suggested dice or costs in a character sheet.
import { spellForms } from './forms.js';
import { applyGroundSpell } from './ground-spells.js';
import { METAMAGIC, energyOption } from './metamagic.js';
import { continuation, ongoingDefinition } from './ongoing.js';
import { spellAdjustments } from './casting-benefits.js';
import { timedModifierDefinition } from './timed-modifier.js';
import { PF1E_RESISTANCE_OPTIONS } from './ui-config.js';
import { pf1eSpellMetadata } from './spell-index.js';
import { schoolGlyph, spellRecipe } from './spell-recipes.js';
import { feetToMeters } from '../../measurement/units.js';
export { registerPf1eSpells, pf1eSpellMetadata, pf1eSpellIndexItem } from './spell-index.js';

const catalog = new Map();
const publicReferences = new Map();
// Only trusted preset aliases point to catalogue definitions. Keep the
// actual casting id unchanged for legacy books, slots and action profiles.
export const spellReferenceId = id => pf1eSpellMetadata(id)?.id || publicReferences.get(id) || id;
function add(name, level, range, detail = {}) {
  const spell = { name, level, range, ...detail };
  if (detail.alias) catalog.set('pf1e-' + detail.alias, { ...spell, level: detail.presetLevel ?? level });
  if (!detail.presetOnly) {
    const ref = 'chm-spell-' + name.replace('：', '-');
    catalog.set(ref, spell);
    if (detail.alias) publicReferences.set('pf1e-' + detail.alias, ref);
  }
}
const single = (formula, element) => ({ formula, element });
const boost = (status, rounds, note) => ({ boost: true, status, rounds, note });
const marker = (status, rounds, note) => ({ ...boost(status, rounds, note), marker: true });
const blast = (mode, size, cap, element) => ({
  mode, size, elemental: true, save:'ref', cap, die:6, element,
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
add('眩晕术', 0, close, first('daze', { maxHd: 4, save: 'will', status: 'dazed', rounds: 1, note: '请确认目标种类、生命骰与重复生效限制。' }));
add('魔法飞弹', 1, medium, first('magic-missile', { missiles: true, spread: 4.5, ...single(cl => {
  const count = Math.min(5, Math.ceil(cl / 2));
  return count + 'd4+' + count;
}, '力场'), note: '按选中顺序分配飞弹，护盾术会阻挡。完全掩蔽或隐蔽请核对。' }));
add('燃烧之手', 1, 4.5, first('burning-hands', { ...blast('cone', 4.5, 5, '火焰'), die:4 }));
add('油腻术', 1, close, first('grease', { mode: 'rect', size: 3, save: 'ref', status: 'prone', mapKind: 'oil',
  note: '地图施法铺设 3 米见方的油面，每级持续 10 轮。首次反射失败倒地，后续移入检定和物品脱手由 GM 处理。' }));
add('法师护甲', 1, 1.5, first('mage-armor', boost('mage-armor', cl => 600 * cl)));
add('护盾术', 1, 0, first('shield', { ...self, ...boost('shield', minutes) }));
add('侦测魔法', 0, 18, { mode: 'cone', size: 18, manual: true, note: '由 GM 按专注轮数、遮挡物和灵光强度揭示结果。' });
add('光亮术', 0, 1.5, marker('light', tenMinutes, '记录发光状态。物品附着、实际照明和光暗抵消由 GM 处理。'));
add('稳定伤势', 0, close, marker('stabilized', null, '使濒死目标稳定，生命变化后重新判定。'));
add('治疗轻伤', 1, 1.5, { alias: 'cure-light-wounds', boost: true, polarity:'positive', heal: cl => '1d8+' + Math.min(cl, 5), note: '治疗活物，对登记的不死生物转为接触攻击和意志减半。特殊亲和请核对。' });
add('祝福术', 1, 15, { alias: 'bless', mode: 'circle', size: 15, centered: true, opposite: 'bane', ...boost('bless', minutes) });
add('防护邪恶', 1, 1.5, { alias: 'protection-from-evil', ...boost('protection-from-evil', minutes, '请核对阵营与精神控制、召唤生物的限制。') });
add('灼热射线', 2, close, { alias: 'scorching-ray', attack: true, rayLevels: [7, 11], spread: 9, ...single('4d6', '火焰'), note: '每道射线单独检定远程接触攻击，同一目标只检查一次法术抗力。' });
add('隐形术', 2, 1.5, boost('invisible', minutes, '攻击导致隐形提前结束时请移除状态。'));
add('镜影术', 2, 0, { ...self, images:true, ...marker('mirror-image', minutes, '自动生成至多 8 个镜像。单体攻击命中或差 5 点以内时检定，特殊视觉由 GM 核对。') });
add('蛛网术', 2, medium, { alias: 'web', mode: 'circle', size: 6, save: 'ref', status: 'entangled', rounds: tenMinutes, note: '首次反射失败附加纠缠。后续脱困、移动和燃烧由 GM 处理。' });
add('树肤术', 2, 1.5, { alias: 'barkskin', ...boost('barkskin', tenMinutes),
  modifiers:[{ target:'system.defense.ac', mode:'add', bonusType:'naturalEnhancement', value:{ base:1, divisor:3, min:2, max:5 } }] });
add('火球术', 3, far, { alias: 'fireball', ...blast('circle', 6, 10, '火焰') });
add('闪电束', 3, 36, { alias: 'lightning-bolt', ...blast('line', 36, 10, '电击') });
add('加速术', 2, close, { alias: 'haste', presetLevel: 3, mode: 'multi', spread: 9, opposite: 'slow', ...boost('haste', cl => cl) });
add('飞行术', 3, 1.5, {
  boost:true,perRound:10,modifiers:[{target:'system.checks.skill.fly',value:{base:0,divisor:2},mode:'add',bonusType:'untyped'}],
  note:'允许飞行，按护甲和负重确定平飞速度并修正飞行检定。高度、爬升、俯冲和下降由 GM 处理。',
});
add('解除魔法', 3, medium, { manual: true, note: '请由 GM 逐项核对解除检定、目标效果与施法者等级。' });
add('任意门', 3, 0, { ...self, manual: true, note: '请由 GM 核对终点和同行者，再移动棋子并裁定落点异常。' });
add('高等隐形术', 3, 1.5, boost('invisible', cl => cl, '攻击不会解除此隐形状态。'));
add('石肤术', 3, 1.5, { ...marker('stoneskin', tenMinutes, '自动跟踪 DR 10/精金及剩余额度。材料与未标记的武器材质由 GM 核对。'), protection: 'stone' });
add('传送术', 4, 0, { ...self, manual: true, note: '请由 GM 核对目的地熟悉度并裁定偏移、同行者与跨图移动。' });
add('寒冰锥', 5, 18, { alias: 'cone-of-cold', ...blast('cone', 18, 15, '寒冷') });
add('解离术', 6, medium, { attack: true, disintegrate: true, ...single(cl => Math.min(40, cl * 2) + 'd6', '解离'), note: '远程接触命中后进行强韧豁免。物体和化灰后果由 GM 裁定。' });
add('高等传送术', 5, 0, { ...self, manual: true, note: '请由 GM 确认目的地描述、同行者与跨图移动。' });
add('虹光喷射', 7, 18, { mode: 'cone', size: 18, against:'prismatic', variable:true, note: '逐个目标掷 d8，结算目盲、各色伤害和豁免。毒素后续、异界落点与疯狂行为请 GM 核对。' });
add('阳炎爆', 8, far, { ...blast('circle', 24, 6, '阳炎'), die:null, formula: '6d6', against:'sunburst', status: 'blinded', indefinite:true, note: '按类型与亚种区分不死生物、胶质、真菌与阳光易伤，摧毁及驱散黑暗由 GM 裁定。' });
add('心灵屏障', 8, close, marker('mind-blank', 14400, '影响心灵豁免自动获得 +8 抗力加值。预言系探知阻断由 GM 核对。'));
add('真言术：死', 9, close, { against:'word-kill', maxHp:100, requires:'living', note: '自动核对活物、当前生命与死亡免疫。防死结界下按强韧豁免，死亡记录为可移除状态。' });

export const isSupportedSpell = (value, ruleset) => (!ruleset || ruleset.id === 'pf1e')
  && supported(typeof value === 'string' ? value : value?.id);

function supported(id) {
  return catalog.has(id) || Boolean(pf1eSpellMetadata(id)?.spellRule);
}

// Distinguish a real effect from a plain clock or a recorded expenditure.
// The distinction is independent of any remaining GM decisions (mode).
const reactiveStatuses = new Set([
  'stabilized','spell-long-arm','spell-gravity-bow','spell-lead-blades',
  'mind-blank','spell-blur','spell-death-ward','spell-displacement','spell-true-seeing',
  'spell-see-invisibility','spell-true-strike','spell-guidance','spell-protection-from-spells',
]);
function hasEffect(rule) {
  return rule.formula || rule.die || rule.flatPerLevel || rule.wounds || rule.heal || rule.temp ||
    rule.modifiers?.length || rule.chooseEnergy || rule.protection || rule.injury || rule.restore ||
    rule.against || rule.cleanse || rule.images || rule.weaponBuff || rule.ward || rule.form ||
    rule.drain || rule.ongoing || (rule.status && (!rule.marker || reactiveStatuses.has(rule.status))) ||
    rule.effectOptions?.some(option => option.rule && hasEffect(option.rule));
}
export function spellCardPreset(id) {
  const rule = catalog.get(id) || pf1eSpellMetadata(id)?.spellRule;
  if (!rule || rule.manual) return 'record';
  return hasEffect(rule) ? 'effect' : 'helper';
}

export function spellAutomation(id) {
  const spell = catalog.get(id);
  const meta = !spell && pf1eSpellMetadata(id);
  const ground = (spell || meta?.spellRule)?.mapKind && { groundCapable:true, allowLegacy:true };
  if (!spell) {
    return meta?.spellRule ? { mode: meta.spellMode, gmNotes: [...meta.spellNotes], ...ground } : null;
  }
  return { mode: spell.manual ? 'manual' : spell.note ? 'assisted' : 'automatic', gmNotes: spell.note ? [spell.note] : [], ...ground };
}

// The reader describes unmodified level scaling. It must not infer dice or a
// cap from a single character's effective damage or the stored level-one action.
export function spellDamageScale(id) {
  const rule = catalog.get(id) || pf1eSpellMetadata(id)?.spellRule;
  if (!rule?.die || !rule.cap || rule.boost || rule.repair || rule.formula) return null;
  return { die:rule.die, cap:rule.cap, divisor:rule.divisor || 1 };
}

export function pf1eSpellProfile(id, casting, { spellLevel, baseLevel, energyType, effectChoice, metamagic = [], originalCast, ground } = {}) {
  const meta = pf1eSpellMetadata(id);
  const result = resolveProfile(id, meta, casting, spellLevel, energyType, effectChoice, metamagic, originalCast);
  if (!result) return result;
  if (metamagic.length) applyMetamagic(result,id,meta,casting,baseLevel,metamagic);
  if (ground !== undefined) applyGroundSpell(result,ground,effectChoice,originalCast);
  return result;
}

function applyMetamagic(result,id,meta,casting,baseLevel,metamagic) {
  const { action } = result;
  result.metamagic = metamagic;
  result.baseLevel = baseLevel ?? result.effectiveLevel;
  result.abilityMod = casting?.abilityMod || 0;
  if (metamagic.includes('merciful')) for (const segment of action.effects.damage) segment.woundType = 'B';
  if (metamagic.includes('piercing')) result.srPenalty = 5;
  const notes = [];
  if (metamagic.includes('quicken')) notes.push('迅捷施法，不引发借机攻击');
  if (metamagic.includes('silent')) notes.push('无需语言成分');
  if (metamagic.includes('still')) notes.push('无需姿势成分');
  if (metamagic.includes('logical')) notes.push('无需情绪成分');
  if (metamagic.includes('intuitive')) notes.push('无需思维成分');
  if (metamagic.includes('furious')) notes.push('首次伤害 +'+result.baseLevel*2+'，请核对愤怒状态下的施法检定');
  if (metamagic.includes('vast')) result.spread = 18;
  if (metamagic.includes('brisk')) notes.push('授予的移动方式速度 +10 尺');
  if (metamagic.includes('encouraging')) notes.push('士气加值额外 +1');
  const reach = metamagic.find(key=>key.startsWith('reach'));
  if (reach) {
    const step = rangeStep(catalog.get(id) || meta.spellRule) + Number(reach.slice(5) || 1);
    action.rangeMeters = [null,close,medium,far][step](result.scalingLevel);
    if (action.check.attackType === 'touch') Object.assign(action.check,{
      attackType:'ranged_touch',bonusFormula:'@combat.rangedAttack',
    });
  }
  if (notes.length) result.gmNotes = [...result.gmNotes,notes.join('，')+'。'];
  if (metamagic.includes('enlarge')) action.rangeMeters *= 2;
  if (metamagic.includes('widen')) {
    action.targeting.sizeMeters *= 2;
    if (result.centered || action.targeting.mode === 'cone') action.rangeMeters *= 2;
  }
  if (metamagic.includes('extend')) {
    for (const op of action.effects.applyStatuses) if (op.duration) op.duration.value *= 2;
    result.durationFactor = 2;
  }
}

function rangeStep(rule) {
  if (rule.range === 1.5 && !rule.size && rule.mode !== 'self') return 0;
  if (rule.range === close || rule.range === 'close') return 1;
  if (rule.range === medium || rule.range === 'medium') return 2;
  return 3;
}

export function spellMetamagic(id, available) {
  if (!available?.length) return [];
  const meta = pf1eSpellMetadata(id);
  const rule = catalog.get(id) || meta?.spellRule;
  if (!rule || rule.manual) return [];
  const variable = rule.variable || rule.die || rule.wounds || rule.temp?.dice || rule.roundDice || rule.extraRounds ||
    rule.savedDice || rule.disintegrate || rule.heal || typeof rule.formula === 'function' || rule.formula && /d\d/i.test(rule.formula);
  const damage = !!(rule.formula || rule.die || rule.flatPerLevel && !rule.boost || rule.wounds && !rule.boost);
  const step = rangeStep(rule);
  const eligibility = {
    reach:step<3,reach2:step<2,reach3:step===0,
    focused:(rule.size || rule.mode==='multi') && rule.save,
    selective:rule.size && !rule.ongoing && !rule.perRound && !rule.rounds &&
      (meta?.instantaneous || damage && !rule.status && !rule.marker),
    sickening:damage,thundering:damage,fearsome:damage,furious:damage,
    burning:damage && ['强酸','酸蚀','火焰'].includes(rule.element),
    vast:rule.spread===9,encouraging:rule.modifiers?.some(m=>m.bonusType==='morale' && m.value>0) ||
      ['bless','remove-fear'].includes(rule.status),
    brisk:['pf1e-fly','chm-spell-飞行术','pf1e-spell-overland-flight','pf1e-spell-touch-of-the-sea'].includes(id),
    intuitive:/思维|思想|念头|思考/.test(meta?.components || ''),logical:/情绪|情感/.test(meta?.components || ''),
    quicken:/^(?:1个?|一个?)?\s*(?:标准动作|整轮动作|轮)$/.test(meta?.castingTime || ''),
    silent:/语言|\bV\b/.test(meta?.components || ''), still:/姿势|\bS\b/.test(meta?.components || ''),
    intensify: !!(rule.die && rule.cap), persistent:rule.save || rule.afterAttack,
    piercing:!rule.noSr && !/^(?:否|无|不可)/.test(meta?.spellResistance || '') && rule.mode !== 'self'
      && !['pf1e-acid-splash','pf1e-grease','pf1e-mage-armor','chm-spell-蛛网术'].includes(id),
    merciful:damage && !rule.nonlethal, dazing:damage,
    rime:damage && rule.element === '寒冷', flare:damage && ['火焰','电击','闪电'].includes(rule.element),
    concussive:damage && rule.element === '音波', toppling:damage && rule.element === '力场',
    extend: !meta?.untimed && !rule.ongoing && (rule.repeat || rule.perRound || rule.rounds || rule.roundDice ||
      rule.mapKind==='oil' || rule.mapKind==='pit'),
    enlarge: [close,medium,far,'close','medium','far'].includes(rule.range),
    widen: !!rule.size && (meta?.widenable || ['chm-spell-火球术','pf1e-fireball','chm-spell-阳炎爆'].includes(id)),
    empower: variable, maximize: variable,
  };
  return Object.keys(METAMAGIC).filter(k => available.includes(k) && (energyOption(k) ?
    damage && !rule.physical && !rule.divineHalf && !rule.polarity && !rule.drain : eligibility[k]));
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

function spellModifier(spell, id, cl, energyType) {
  if (spell.chooseEnergy) {
    const option = PF1E_RESISTANCE_OPTIONS.find(([key]) => key === energyType);
    if (!option) return null;
    if (spell.protection === 'energy') {
      const label = spell.name + ' · ' + option[1];
      return { ...timedModifierDefinition(id, label, []), description: label + '吸收 ' + Math.min(120, cl * 12) + ' 点' };
    }
    return timedModifierDefinition(id, spell.name + ' · ' + option[1], [{
      target: 'system.defense.resistances.' + option[0], mode: 'add',
      value: cl >= 11 ? 30 : cl >= 7 ? 20 : 10, bonusType: 'untyped',
    }]);
  }
  if (!spell.modifiers?.length) return null;
  const changes = spell.modifiers.map(({ target, mode, bonusType, value }) => {
    if (Array.isArray(value?.tiers)) {
      value = value.tiers.findLast(([from])=>cl>=from)?.[1] ?? 0;
    } else if (typeof value === 'object') {
      const { base, divisor, min = 0, max = Infinity } = value;
      value = Math.min(max, Math.max(min, base + Math.floor(cl / divisor)));
    }
    return { target, mode, value, bonusType };
  });
  return timedModifierDefinition(id, spell.name, changes);
}

export function spellDurationLabel(profile) {
  const rounds = profile.action.effects.applyStatuses[0]?.duration?.value;
  if (profile.roundDice) return profile.roundDice + (profile.durationFactor === 2 ? ' × 2' : '') + ' 轮';
  return rounds ? rounds + ' 轮' : '直到解除';
}

function resolveProfile(id, meta, casting, spellLevel, energyType, effectChoice, metamagic = [], originalCast) {
  const base = catalog.get(id) || (meta?.spellRule && { ...meta.spellRule, name: meta.name, level: meta.spellLevel });
  if (!base) return null;
  const options = base.form ? spellForms(id) : base.effectOptions;
  const option = options?.find(o => o.id === effectChoice);
  const spell = originalCast && base.release ? {...base,...base.release,name:base.name+' · 释放'}
    : option ? { ...base, ...option.rule, name:base.name + ' · ' + option.name } : base;
  const benefits = spellAdjustments(id, casting, meta);
  const casterLevel = originalCast?.casterLevel ?? Math.max(1, Math.floor(casting?.casterLevel || 1) + benefits.level);
  const cl = originalCast?.scalingLevel ?? casterLevel + benefits.scaling;
  const value = item => typeof item === 'function' ? item(cl) : item;
  const { status, name, size, boost, save, attack } = spell;
  const count = spell.missiles ? Math.min(5, Math.ceil(cl / 2))
    : spell.rayLevels ? 1 + spell.rayLevels.filter(level => cl >= level).length : 0;
  const mode = count > 1 ? 'multi' : spell.mode || 'single';
  const level = Number.isInteger(spellLevel) && spellLevel >= 0 && spellLevel <= 9 ? spellLevel : spell.level;
  const dc = spell.fixedDc ?? originalCast?.dc ?? 10 + level + (casting?.abilityMod || 0) + benefits.dc;
  const baseRounds = spell.perRound ? Math.min(spell.roundCap || Infinity,
    Math.max(1,Math.floor(spell.perRound * cl / (spell.roundDivisor || 1)))) : value(spell.rounds);
  const followUp = spell.ongoing && continuation(id, cl, 1, option?.id);
  const rounds = baseRounds;
  const definition = spellModifier(spell, id, cl, energyType);
  const statusId = definition?.id || (status && !spell.chooseEnergy ? 'pf1e-' + status : null);
  const pool = spell.strike ? { kind:'strike', amount:1 } : spell.images ? { kind:'images', dice:'1d4', amount:Math.floor(cl/3), cap:8 } : spell.protection === 'energy' && definition
    ? { kind: 'energy', energyType, amount: Math.min(120, cl * 12) }
    : spell.protection === 'stone' ? { kind: 'stone', amount: Math.min(150, cl * 10) }
    : spell.temp ? { kind: 'temp', amount: spell.temp.fixed ?? Math.min(cl, spell.temp.cap ?? cl), ...(spell.temp.dice && { dice: spell.temp.dice }) }
    : null;
  const scaled = Math.min(cl, spell.cap || cl);
  const dieCap = spell.cap + (metamagic.includes('intensify') ? Math.floor(5 / (spell.divisor || 1)) : 0);
  let dice = spell.die ? Math.min(dieCap, Math.max(1, Math.floor(cl / (spell.divisor || 1)))) + 'd' + spell.die
    : spell.flatPerLevel ? String(spell.flatPerLevel * scaled)
    : spell.wounds ? spell.wounds + 'd' + (spell.healingDie || 8) + '+' + scaled : null;
  if (spell.repair) dice += '+' + Math.min(cl, dieCap) * spell.repair;
  const scaledBonus = Math.floor(cl / (spell.formulaDivisor || 1));
  const formula = (value(spell.formula) || (boost ? null : dice))?.replace('CL', Math.min(scaledBonus, spell.formulaCap ?? cl));
  const automation = catalog.has(id) ? spellAutomation(id) : { mode: meta.spellMode, gmNotes: [...meta.spellNotes] };
  const range = { close, medium, far }[spell.range] || spell.range;
  const melee = attack === 'touch' || attack === 'melee';
  const attackBonus = spell.sword ? (originalCast?.swordBonus ?? casterLevel + (casting?.abilityMod || 0) + 3) : spell.fixedAttack;
  const bonusFormula = attackBonus != null ? attackBonus + '+0' : spell.spiritual ? '@combat.bab+@abilities.wis.mod' :
    (melee ? '@combat.meleeAttack' : '@combat.rangedAttack') + (spell.attackExtra ? '+'+spell.attackExtra : '');
  const element = id === 'pf1e-spell-stone-discus' ? '钝击' + (cl >= 5 ? '/魔法/银' : '') +
    (cl >= 10 ? '/寒铁' : '') + (cl >= 15 ? '/精金' : '') : spell.element;
  const targetCount = Math.min(spell.targetCap || 64, Math.max(1,
    (spell.targetBase || 0) + Math.floor(cl / (spell.targetDivisor || 1))));
  const action = {
    id, name, category: 'spell', rangeMeters: value(range),
    cost: level ? { type: 'spellSlot', spellLevel: level, amount: 1 } : { type: 'none', spellLevel: 0 },
    targeting: { mode, sizeMeters: size, angleDeg: 90, maxTargets: mode === 'multi' ? count || spell.maxTargets || targetCount : null,
      includeAllies: Boolean(spell.polarity || boost || size && !spell.excludeSelf), includeSelf: !spell.excludeSelf && Boolean(spell.polarity || boost || mode === 'self' || mode === 'circle' || mode === 'rect') },
    check: attack ? { kind: 'attack', attackType: melee || attack === 'ranged' ? attack : 'ranged_touch',
      defenseStat: attack === 'ranged' || attack === 'melee' ? 'ac' : 'touchAc', bonusFormula,
      ...(spell.critThreatMin && {critThreatMin:spell.critThreatMin,critMultiplier:spell.critMultiplier||2}) }
      : save ? { kind: 'save', saveAbility: save, dc,
        saveOutcome: spell.saveOutcome || (spell.fullDamage || spell.savedDice ? 'partial' : formula && !spell.negate ? 'half' : 'negates'),
        ...spell.fullDamage && { partialMultiplier: 1 } } : { kind: 'none' },
    effects: {
      damage: formula ? [{ formula, damageType: element, label: name, multiplyOnCrit: Boolean(attack),
        ...(spell.nonlethal && { woundType: 'B' }) },
        ...(spell.additional ? [{ ...spell.additional, label: name }] : []),
        ...(spell.sneak && cl>=4 ? [{formula:Math.floor(cl/4)+'d6',label:'偷袭',damageType:'力场',multiplyOnCrit:false}] : []),
        ...spell.cold ? [{ formula: spell.cold, damageType: '寒冷', label: name }] : []] : [],
      healing: boost && dice || value(spell.heal),
      removeStatuses: spell.cleanse?.split(' ').map(key => ({ statusId: 'pf1e-' + key, trigger: 'always' })) || [],
      applyStatuses: statusId ? [{ statusId, trigger: save ? 'onSaveFail' : attack ? 'onHit' : 'always',
        ...(rounds ? { duration: { unit: 'rounds', value: rounds } } : spell.indefinite ? { indefinite: true } : {}) }] : [],
    },
    terrain: spell.elemental || spell.environmentDestruction ? { enabled: true, damageValue: 1, affectsDoors: true,
      ...(spell.environmentDestruction && { affectsWalls: true }), affectsDestructible: true } : null,
    ...(spell.environmentDestruction && { environmentDestruction: spell.environmentDestruction.maxDepthFeet
      ? { mode: spell.environmentDestruction.mode, pitDepthMeters: feetToMeters(Math.min(spell.environmentDestruction.maxDepthFeet,
        10 * Math.max(1, Math.floor(cl / 2)))) }
      : spell.environmentDestruction }),
  };
  return {
    action, ...automation, ...(spell.mapKind && {mapKind:spell.mapKind}),
    ...(benefits.rounds && (baseRounds || spell.roundDice) && {selfRounds:benefits.rounds}),
    ...(definition && { definition }), ...(pool && { pool }),
    ...(options && { effectOptions:options.map(({id,name}) => ({id,name})), effectChoice:option?.id }),
    ...(spell.chooseEnergy && { energyOptions: PF1E_RESISTANCE_OPTIONS.map(([id, name]) => ({ id, name })) }),
    dc, centered: spell.centered, alliesOnly: boost && size && !spell.allCreatures, nearest:spell.nearest, spiritual:spell.spiritual, meteors:spell.meteors, readRadius:spell.readRadius,
    ...(spell.sword && {swordBonus:attackBonus}), enemiesOnly: spell.enemiesOnly, fear: spell.fear,
    opposite: spell.opposite && 'pf1e-' + spell.opposite, foeStatus: spell.foeStatus && 'pf1e-' + spell.foeStatus,
    weaponBuff:spell.weaponBuff, detonate:spell.detonate, growing:spell.growing, knife:spell.knife, poisonRider:spell.poisonRider,
    roundFactor:spell.roundFactor, pulseDice:spell.pulseDice, injury:spell.injury, restore:spell.restore, restoreKey:spell.restoreKey, permanent:spell.permanent, dispel:spell.dispel,
    repeat:spell.repeat, against:spell.against, axis:spell.axis, hdBudget:spell.hdBudget, maxHp:spell.maxHp,
    ...(spell.drain && {drain:true}),
    effectiveLevel: level, ward: spell.ward, maxHd: spell.maxHd, saveStatus: spell.saveStatus, roundDice: spell.roundDice,
    skipIf: spell.skipIf, negate: spell.negate, counters: spell.counters,
    casterLevel, scalingLevel: cl, penetration: originalCast?.penetration ?? benefits.penetration, bonuses: benefits.applied, saveTags: [...new Set([...benefits.tags, ...spell.injury?.poison ? ['毒素'] : [], ...spell.against === 'word-kill' || spell.element === '死亡' ? ['死亡'] : [], ...spell.fear ? ['恐惧'] : [], ...spell.element === '负能量' ? ['负能量'] : []])],
    ...(followUp && { ongoing: { trigger: spell.ongoing, rounds: followUp.rounds,
      definition: ongoingDefinition(id, name, followUp) } }),
    chain: spell.chain, extraSave: spell.extraSave, extraStatus: spell.extraStatus, extraRounds: spell.extraRounds,
    halfDuration: spell.halfDuration, clearNonlethal: spell.clearNonlethal, savedFloor: spell.savedFloor,
    polarity:spell.polarity, majorHeal:spell.majorHeal, requires:spell.requires,
    physical: spell.physical, silverDarts: spell.silverDarts, spread: spell.spread, afterAttack: spell.afterAttack, fullDamage: spell.fullDamage, divineHalf: spell.divineHalf,
    savedDice: spell.savedDice?.replace('CL', cl), critRounds: spell.critRounds,
    checkSr: automation.mode !== 'manual' && !spell.noSr && !/^(否|无|不可|no\b)/i.test(meta?.spellResistance || '')
      && !['pf1e-acid-splash', 'pf1e-grease', 'pf1e-mage-armor', 'chm-spell-蛛网术'].includes(id),
    ...(count && { volley: { count, type: spell.missiles ? 'missile' : spell.spheres ? 'sphere' : spell.discs ? 'disc' : 'ray' } }),
    rays: spell.rayLevels ? count : 1, disintegrate: spell.disintegrate,
    marker: spell.drain ? { id, name, description:'来自吸血鬼之触的临时生命。', scopes:['actor'], category:'buff', icon:'sparkles' }
      : spell.marker ? { id: statusId, name, description: automation.gmNotes[0] || '临时生命自动抵消致命伤害。', scopes: ['actor'], category: boost ? 'buff' : 'debuff', icon: 'sparkles' } : null,
  };
}
