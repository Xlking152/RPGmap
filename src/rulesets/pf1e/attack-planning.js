import { derivePf1eActor } from './actor.js';
import { sequenceAttacks, weaponSeries } from './attack-series.js';
import { selectCritical } from './critical.js';
import {
  availableHands, availableOffhands, inspectAttackOptions, normalizeModifiers, tradeoffRestriction, vitalRestriction,
} from './attack-options.js';
import { weaponDamageTypes } from './damage.js';
import { hasFeat, tacticalStep } from './gear.js';
import { weaponTradeoff } from './maneuvers.js';
import { attackHand } from './weapon-training.js';

const signed = n => n ? (n > 0 ? '+' : '') + n : '';
const option = (value, label) => ({ value, label });
const grips = { main: '主手', two: '双手', off: '副手' };
// Keys in this ruleset's features icon directory. The host chooses a glyph
// for purely situational switches that are not acquired from a rule card.
const featureArt = {
  powerAttack: 'feat-power-attack', deadlyAim: 'chm-feat-致命瞄准', defensive: 'pf1e-defense',
  vitalStrike: 'chm-feat-要害打击', flurry: 'mnk-flurry', lethalUnarmed: 'chm-feat-精通徒手打击',
};

function ruleOptions(action, actor, combat, m, full, preview) {
  const melee = action.check.attackType === 'melee';
  const fixed = action.id === 'pf1e-power-attack';
  // Read feature eligibility even during total defense. The actual action
  // still goes through the unrestricted state check below.
  const choices = weaponSeries(action, actor, { ...combat, defending: undefined });
  const cards = [];
  function add(key, name, kind, detail, reason = '', checked = m[key] === true) {
    const artId = key === 'lethalUnarmed' && combat.unarmed ? 'mnk-unarmed' : featureArt[key];
    cards.push({ key, name, kind, detail, reason, checked, enabled: !reason, advanced: cards.length >= 3,
      ...(artId && { artId }) });
  }
  const feat = melee ? '猛力攻击' : '致命瞄准';
  const key = melee ? 'powerAttack' : 'deadlyAim';
  const bonus = weaponTradeoff(tacticalStep(actor.system), attackHand(action, m.hand), !melee);
  const restriction = tradeoffRestriction(action, actor);
  add(key, feat, '专长', `命中 −${-bonus.attack}，${melee ? '近战' : '远程'}伤害 +${bonus.damage}`, restriction,
    fixed || (!restriction && m[key] !== false));
  if (melee) {
    const denied = m.flanking && preview && !preview.tacticalSources?.some(row => row.label === '夹击');
    add('flanking', '夹击', '情境', denied ? '本次未获得夹击加值' : '确认处于夹击位置，命中 +2');
  } else {
    add('targetInMelee', '射入近战', '情境',
      hasFeat(actor, '精准射击') ? '已启用精准射击，免除命中减值' : '目标正在近战，命中 −4');
  }
  const defending = combat.defending === 'fight';
  add('defensive', '防御式战斗', '战斗动作', defending ? '已按当前姿态计算命中与防御' : '降低命中，提升防御等级',
    defending ? '持续中的姿态不能在本次攻击内关闭' : '需先使用「防御姿态」，持续一轮', defending);
  if (choices.canVital) add('vitalStrike', '要害打击', '专长', '额外武器伤害骰不随重击倍增',
    full || m.opportunity ? '仅适用于单次攻击动作' : vitalRestriction(action, combat));
  if (choices.canFlurry) add('flurry', '疾风连击', '职业特性', '按武僧等级追加攻击',
    !full ? '需要全回合攻击' : m.offhandActionId || m.hand && m.hand !== 'main' ? '只能用主手且不能双持' : '');
  if (choices.canLethal) add('lethalUnarmed', '致命徒手', '战斗动作', '将徒手打击改为致命伤害',
    m.nonlethal ? '与非致命攻击互斥' : '');
  if (melee) {
    if (action.effects?.damage?.[0]?.woundType !== 'B') {
      add('nonlethal', '非致命攻击', '战斗动作', '按武器与特性计算命中减值', m.lethalUnarmed ? '与致命徒手互斥' : '');
    }
    add('opportunity', '借机攻击', '情境', '本次按单次借机攻击结算', full || m.vitalStrike ? '不能与全回合攻击或要害打击并用' : '');
    if (m.opportunity) add('movingOpportunity', '移动借机', '情境', '检查撤退与灵活移动等效果');
  }
  add('singleAdjacent', '单一邻敌', '情境', '目标只邻接一名敌人，核对决斗专家');
  add('duel', '单独威胁', '情境', '只有我威胁目标，应用相关特性');
  add('surprise', '突袭轮', '情境', '本次攻击发生在突袭轮');
  const available = availableHands(action);
  const critical = choices.criticalFeats;
  const selected = Array.isArray(m.criticalFeats)
    ? critical.options.filter(name => m.criticalFeats.includes(name)) : selectCritical(actor);
  return {
    cards, criticalFeats: { ...critical, selected },
    hands: available.length ? [option('', '默认 · ' + grips[available[0]]), ...available.map(hand => option(hand, grips[hand]))] : [],
    mounted: melee ? [] : [option('', '未骑乘或正常移动'), option('double', '坐骑倍速移动'), option('run', '坐骑奔跑')],
    offhands: availableOffhands(action, actor).map(a => option(a.id, a.name)),
    damageTypes: weaponDamageTypes(action),
  };
}

function addPart(parts, label, value) {
  if (Number.isFinite(value) && value !== 0) parts.push({ label, value });
}

function attackDetail(check, penalty) {
  if (!Number.isFinite(check?.modifier)) return null;
  const parts = [];
  for (const src of check.modifierSources || []) {
    addPart(parts, src.label === 'BAB' ? '基础攻击加值' : src.label, src.value);
  }
  addPart(parts, parts.length ? '其他调整' : '攻击加值', check.modifier - parts.reduce((n, row) => n + row.value, 0));
  addPart(parts, '连续攻击', penalty);
  const total = check.modifier + penalty;
  return { formula: '1d20' + signed(total), total, parts };
}

// The engine has already substituted attributes and computed all modifiers.
// Only fold plain additive integer terms. Preserve multiplication, division,
// parentheses and custom dice notation exactly as supplied by the preview.
function damageDetail(preview, action, modifiers) {
  const m = { ...modifiers };
  normalizeModifiers(m);
  return (preview?.damage || []).map((row, i) => {
    const parts = [];
    const raw = row.formula;
    const additive = /^(\d+d\d+)((?:[+-]\d+)*)$/i.exec(raw);
    const constants = additive?.[2].match(/[+-]\d+/g)?.map(Number) || [];
    const fixed = constants.reduce((n, v) => n + v, 0);
    const bonus = row.bonus || 0;
    const formula = additive ? additive[1] + signed(fixed + bonus) : raw + signed(bonus);
    if (constants.length) {
      const original = action.effects?.damage?.[i]?.formula?.replace(/\s/g, '') || '';
      const strength = /^\d+d\d+\+@(?:system\.)?abilities\.str\.mod(?:[+-]\d+)*$/i.test(original);
      if (strength) addPart(parts, '力量修正', constants[0]);
      addPart(parts, '武器公式', fixed - (strength ? constants[0] : 0));
    }
    if (i === 0) {
      let other = bonus;
      for (const source of preview.tacticalSources || []) {
        addPart(parts, source.label, source.damage);
        other -= source.damage || 0;
      }
      addPart(parts, m.label || '临时修正', m.damageBonus);
      addPart(parts, '角色伤害加值', other - (m.damageBonus || 0));
    }
    return { formula, type: row.damageType, label: row.label, parts };
  });
}

// The host gives us the selected target row from executeActionPipeline with
// context.previewAttack enabled. Never return target defenses, sight data,
// private effects or the raw preview to the UI.
export function planAttack({ action, actor, derived, modifiers, fullAttack = false, preview, secondary, offPreview }) {
  const m = modifiers ?? {};
  const stats = derived || derivePf1eActor(actor);
  const input = { action, actor, derived: stats, modifiers: m, fullAttack, secondary };
  const all = inspectAttackOptions({ ...input, fullAttack: true });
  const { series = [], attackBonuses = [] } = all.series
    ? sequenceAttacks(all.series, fullAttack ? preview : null, offPreview) : {};
  const blocked = fullAttack ? all.reason : inspectAttackOptions(input).reason;
  const check = preview?.check || action.check;
  const threat = check.critThreatMin || 20;
  const multiplier = check.critMultiplier ?? 2;
  const penalty = fullAttack ? series[0]?.penalty || 0 : 0;
  return {
    ...ruleOptions(action, actor, stats.combat, m, fullAttack, preview),
    blocked,
    attack: blocked ? null : attackDetail(preview?.check, penalty),
    damage: blocked ? [] : damageDetail(preview, action, m),
    critical: multiplier <= 1 ? '不触发重击' : `${threat < 20 ? threat + '–20' : '20'} / ×${multiplier}`,
    fullAttack: {
      allowed: !all.reason, count: series.length, projectiles: series.length + Number(!!all.series?.manyshot),
      reason: all.reason, bonuses: attackBonuses, hands: series.map(row => row.off ? 'off' : 'main'),
      ...(all.off && { offhand: { name: all.off.name, damage: damageDetail(offPreview, all.off, {}) } }),
    },
  };
}
