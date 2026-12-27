import { hasFeat } from './gear.js';
import { rollDice } from '../../dice/evaluator.js';
import { aidAgainst, useDefenseAid } from './aid.js';
import { mountedReaction } from './reactions.js';
import { availablePools } from './wards.js';

const tags = (effects) =>
  new Set(
    effects
      ?.filter((f) => f.enabled !== false && f.duration?.remaining !== 0)
      .flatMap((e) => [e.definitionId, e.statusId, e.source?.actionId])
  );
const precise = (actor, meters) => (actor?.system?.senses?.blindsightFeet || 0) * 0.3 >= Math.max(0.01, meters);
const trueSight = (fx, meters) => fx.has('pf1e-spell-true-seeing') && meters <= 36;
const sees = (observer, effects, meters) =>
  precise(observer, meters) ||
  (!effects.has('pf1e-blinded') && (trueSight(effects, meters) || effects.has('pf1e-spell-see-invisibility')));

const strikes = new Map([
  ['pf1e-spell-true-strike', { label: '克敌机先', type: 'insight', attack: 20, bypass: true }],
  ['pf1e-spell-guidance', { label: '神导术', type: 'competence', attack: 1 }],
]);

// These benefits belong to the attacker. Only aid requires an identified
// opponent, and even then we need its token ID, not its private sheet.
function strikeGifts(action, casting, context) {
  const gifts = [];
  const ledger = context.protectionLedger;
  const assistance = action.check.defenseStat !== 'cmd' && context.targetToken?.id
    ? aidAgainst(casting, context.targetToken, context.sceneId, false, ledger) : [];
  if (ledger && !context.pairedArrow)
    for (const fx of availablePools(casting, 'strike')) {
      const aided = assistance.includes(fx);
      const gift = aided
        ? { label: '协助攻击', type: 'aid', attack: fx.source.pool.value, all: fx.source.pool.all }
        : strikes.get(fx.source.actionId);
      if (!gift || ledger.has(ledgerKey(fx))) continue;
      gifts.push(gift);
      if (gift.all) continue;
      ledger.set(ledgerKey(fx), 0);
      const charges = ledger.get('strike') || [];
      charges.push({ effectId: fx.id, resolutionId: fx.source.resolutionId });
      ledger.set('strike', charges);
    }
  return { gifts, opening: assistance.some((fx) => fx.source.pool.opening) };
}

export function attackSight(action, attacker, defender, casting, defending, meters, context = {}) {
  if (action.check?.kind !== 'attack') return null;
  if (!defender) return context.previewAttack ? strikeGifts(action, casting, context) : null;
  const a = tags(casting),
    b = tags(defending);
  const melee = ['melee', 'touch'].includes(action.check.attackType);
  const blind = !precise(attacker, meters) && a.has('pf1e-blinded');
  const invisible = b.has('pf1e-invisible') && !sees(attacker, a, meters);
  const unseen =
    a.has('pf1e-invisible') &&
    !sees(defender, b, meters) &&
    !b.has('pf1e-blinded') &&
    !(melee && hasFeat(defender, '盲斗'));
  const total = blind || invisible;
  const bypass = precise(attacker, meters) || trueSight(a, meters);
  let chance = 0,
    label;
  if (total) {
    chance = 50;
    label = blind ? '目盲' : '隐形';
  } else if (!bypass && b.has('pf1e-spell-displacement')) {
    chance = 50;
    label = '移位术';
  } else if (!bypass && meters > 1.5 && b.has('pf1e-spell-chameleon-stride')) {
    chance = 20;
    label = '变色龙步';
  } else if (!bypass && b.has('pf1e-spell-blur')) {
    chance = 20;
    label = '朦胧术';
  }
  if (chance && !total && !melee && hasFeat(attacker, '精通精准射击')) {
    chance = 0;
    label = '精通精准射击';
  }
  const ledger = context.protectionLedger;
  const vsAC = action.check.defenseStat !== 'cmd';
  const aidDefense =
    vsAC &&
    !context.pairedArrow &&
    useDefenseAid(defending, context.casterToken, context.sceneId, ledger, melee && hasFeat(attacker, '海豚流'));
  const { gifts, opening } = strikeGifts(action, casting, context);
  const bypassGift = gifts.find((gift) => gift.bypass);
  if (bypassGift) {
    chance = 0;
    label = bypassGift.label;
  }
  const reroll = chance && melee && hasFeat(attacker, '盲斗');
  const images = !total && !bypass && availablePools(defending, 'images')[0];
  const ride = vsAC && mountedReaction(defending, context);
  return {
    ride,
    aidDefense,
    opening,
    unseen,
    chance,
    label,
    reroll,
    images,
    gifts,
    blocksPrecision:
      total || (!bypass && (b.has('pf1e-spell-blur') || (meters > 1.5 && b.has('pf1e-spell-chameleon-stride')))),
  };
}

const ledgerKey = (image) => image.source.resolutionId + ':' + image.id;

export function checkSight(sight, ledger, hit, margin, rng) {
  if (!sight) return {};
  const { chance, label, images, reroll } = sight;
  const info = {};
  if (hit && chance) {
    const roll = () => rollDice('1d100', { rng }).total;
    const rolls = [roll()];
    if (rolls[0] <= chance && reroll) rolls.push(roll());
    info.concealment = { chance, label, rolls };
    if (rolls.at(-1) <= chance) return { ...info, miss: label + ' · 失手 ' + rolls.join(' → ') + ' ≤ ' + chance };
  }
  if (images && (hit || (margin >= -5 && margin < 0))) {
    const key = ledgerKey(images);
    const before = ledger?.get(key) ?? images.source.pool.remaining;
    if (!before) return info;
    const choice = hit ? rollDice('1d' + (1 + before), { rng }).total : 0;
    if (choice === 1) return { ...info, real: true };
    ledger?.set(key, before - 1);
    info.image = { effectId: images.id, resolutionId: images.source.resolutionId, before, amount: 1, choice };
    info.miss = (hit ? '击中镜像' : '近失击破镜像') + ` · 剩余 ${before - 1}`;
  }
  return info;
}
