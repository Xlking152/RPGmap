import { criticalChoices } from './critical.js';
import { attackHand } from './weapon-training.js';
import { activeFeatures, hasFeat, equipmentLimits } from './gear.js';

export const lightWeapons = new Set([
  'pf1e-dagger',
  'pf1e-unarmed-strike',
  'chm-weapon-匕首',
  ...'短剑 黄铜指虎 拳套 铁手套 轻型硬头锤 拳刃 镰刀 带刺铁手套 木桩 蝴蝶双刀 手斧 反曲刀 轻锤 轻型镐 闷棍 甲刺 旋棍 双节棍 拳剑 折剑匕首 手甲钩'
    .split(' ')
    .map((s) => 'chm-weapon-' + s),
]);
const bows = new Set(['pf1e-longbow', 'chm-weapon-复合长弓', 'chm-weapon-复合短弓', 'chm-weapon-短弓']);
const monkWeapons = new Set([
  'pf1e-unarmed-strike',
  'pf1e-quarterstaff',
  ...'黄铜指虎 拳套 木棍 蝴蝶双刀 十手 杖隐刃 双钩 旋棍 武师镖 鸡刀镰 九环大刀 禅杖 三节棍 三股叉 短棒 铁骨扇 单镰 指斧 双节棍 笔架叉 破魔锥 九节鞭 仪剑 长棒 双镰 锁镰 距拔 七支刀 绳镖 手里剑-5-发 注毒刀 涛澜刀'
    .split(' ')
    .map((n) => 'chm-weapon-' + n),
]);

export const monkWeapon = (id) => monkWeapons.has(id);

function flurryStyle(actor, action) {
  if (!monkWeapons.has(action.id)) return null;
  const active = new Set(activeFeatures(actor.system).map((x) => x.rule.id));
  const career = active.has('mnk-flurry') ? 'monk' : active.has('unchained-monk-1-2') ? 'unchained-monk' : null;
  if (!career) return null;
  const row = actor.system.classes?.find((c) => (c.classPackId || c.id) === career);
  const gear = equipmentLimits(actor);
  if (!row?.level || gear.armor || gear.shield) return null;
  return {
    career,
    level: row.level,
    bab: row.babBonus || Math.floor(row.level * 0.75),
    second: active.has('unchained-monk-11-1'),
  };
}

// A series has one attack check per offset. Manyshot shares the first check
// but pays for, rolls damage for, and applies DR to each arrow separately.

export function weaponSeries(action, actor, combat, options = {}) {
  const style = flurryStyle(actor, action);
  const invalid = (message) => {
    throw Object.assign(new Error(message), { code: 'invalid_weapon_options' });
  };
  if (combat.defending === 'total' && !(options.opportunity && hasFeat(actor, '白鹤弹腿')))
    invalid('全防御期间不能发动普通攻击');
  if (options.flurry && (!style || (options.hand && options.hand !== 'main') || !options.fullAttack)) {
    invalid('疾风连击需要未着甲且未持盾的武僧，以徒手或已登记的武僧武器进行主手全回合攻击');
  }
  const off = options.secondary;
  if (
    off &&
    (!options.fullAttack ||
      options.flurry ||
      (options.hand && options.hand !== 'main') ||
      [action, off].some((a) => a.check.attackType !== 'melee' || attackHand(a) === 'two'))
  ) {
    invalid('双持须使用两件可单手使用的近战武器，且不能同时选择疾风连击或双手持用');
  }
  const canVital = ['要害打击', '精通要害打击', '高等要害打击'].some((name) => hasFeat(actor, name));
  const canLethal = action.id === 'pf1e-unarmed-strike' && (!!combat.unarmed || hasFeat(actor, '精通徒手打击'));
  if (options.vitalStrike && (!canVital || options.fullAttack || options.opportunity))
    invalid('要害打击要求对应专长且只适用于单次攻击动作');
  if (options.lethalUnarmed && !canLethal) invalid('请使用徒手打击且启用精通徒手打击');
  if (options.movingOpportunity && (!options.opportunity || action.check.attackType !== 'melee'))
    invalid('移动借机只适用于近战借机攻击');
  if (!options.fullAttack)
    return { offsets: [0], criticalFeats: criticalChoices(actor), canFlurry: !!style, canVital, canLethal };
  const ranged = action.check?.attackType === 'ranged';
  const manyshot = ranged && bows.has(action.id) && hasFeat(actor, '多重射击');
  const notes = [];
  const classic = options.flurry && style.career === 'monk';
  const adjustedBab = classic ? combat.bab - style.bab + style.level : combat.bab;
  const base = classic ? adjustedBab - combat.bab - 2 : 0;
  const iterative = Math.min(4, Math.max(1, Math.ceil(adjustedBab / 5)));
  const offsets = Array.from({ length: iterative }, (_, i) => base - 5 * i);
  if (classic) {
    offsets.push(base);
    if (style.level >= 8) offsets.push(base - 5);
    if (style.level >= 15) offsets.push(base - 10);
    notes.push('疾风连击 · 武僧 BAB 按等级，所有攻击 −2');
  } else if (options.flurry) {
    offsets.push(0);
    if (style.second) offsets.push(0);
    notes.push('解放武僧疾风连击 · 追加最高命中攻击');
  }
  if (combat.extraFullAttack) offsets.push(base);
  if (combat.kiAttack && (combat.kiAttack === 'ninja' || (options.flurry && combat.kiAttack === style.career))) {
    offsets.push(base);
    notes.push('气 · 追加一次最高命中攻击');
  }
  if (ranged && combat.rapidShot) offsets.push(base);
  if (offsets.length > 1 && /^chm-weapon-(手弩|轻弩|重弩)$/.test(action.id)) {
    const reload = activeFeatures(actor.system).some(
      (f) => f.rule.select === 'reload' && 'chm-weapon-' + f.entry.choice === action.id
    );
    if (!reload || action.id.endsWith('重弩'))
      invalid('该弩无法自由装填，请改用单次攻击。快速装填仅让对应手弩或轻弩连续射击');
  }
  if (manyshot) notes.push('多重射击 · 首次攻击两支箭，第二支单独扣减伤，不重复计算重击与精确伤害');
  offsets.sort((a, b) => b - a);
  if (off) {
    const light = lightWeapons.has(off.id);
    const trained = hasFeat(actor, '双武器格斗');
    const main = -6 + (trained ? 2 : 0) + (light ? 2 : 0);
    const penalty = -10 + (trained ? 6 : 0) + (light ? 2 : 0);
    const count = hasFeat(actor, '高等双武器格斗') ? 3 : hasFeat(actor, '精通双武器格斗') ? 2 : 1;
    const secondary = Array.from({ length: count }, (_, i) => penalty - 5 * i);
    notes.push(
      '双武器 · 主手 ' + main + '，' + (light ? '轻型' : '') + '副手 ' + penalty + '，请确认两件武器均已持用'
    );
    return { offsets: offsets.map((n) => n + main), secondary, notes, canRend: !!hasFeat(actor, '双武器撕裂') };
  }
  return { offsets, canFlurry: !!style, manyshot, notes };
}

// Keep initiative order, hand penalties and first-strike effects identical
// in the HUD projection and in the authoritative series.
export function sequenceAttacks({ offsets, secondary }, preview, offPreview) {
  const series = offsets.map(penalty => ({ penalty, off: false }));
  if (secondary) {
    series.push(...secondary.map(penalty => ({ penalty, off: true })));
    series.sort((a, b) => b.penalty - a.penalty || Number(a.off) - Number(b.off));
  }
  const attackBonuses = !Number.isFinite(preview?.check?.modifier) || secondary && !Number.isFinite(offPreview?.check?.modifier) ? [] :
    series.map(({ penalty, off }, i) => {
      const row = off ? offPreview : preview;
      return row.check.modifier + penalty - (i ? preview.firstAttack || 0 : 0);
    });
  return { series, attackBonuses };
}

export function kiStrikeTraits(system, active) {
  const tags = [];
  for (const career of ['monk', 'unchained-monk']) {
    if (!(system.runtime?.resources?.['career-' + career]?.current > 0)) continue;
    const ranks = active.filter(({ rule }) => rule.classId === career);
    const rank = Math.max(0, ...ranks.map(({ rule }) => rule.kiStrike || (rule.id === 'mnk-ki-pool' ? 1 : 0)));
    if (rank >= 1) tags.push('魔法');
    if (rank >= 2) tags.push('寒铁', '银');
    if (rank >= 3) tags.push('守序');
    if (rank >= 4) tags.push('精金');
  }
  return tags;
}

export function followOptions(actor, action) {
  if (action?.check?.attackType !== 'melee' || ['ammo', 'resource'].includes(action.cost?.type)) return [];
  const options = [];
  for (const [id, name, improved] of [
    ['cleave', '顺势斩', '大顺势斩'],
    ['finish', '终势斩', '精通终势斩'],
  ]) {
    const many = hasFeat(actor, improved);
    if (many || hasFeat(actor, name))
      options.push({ id, label: many ? improved : name, max: many ? 64 : 2, once: !many });
  }
  return options;
}
