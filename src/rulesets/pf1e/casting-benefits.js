import { elementKeys } from './metamagic.js';
import { activeFeatures } from './gear.js';
import { featureLibrary } from './feature-library.js';
import { pf1eSpellMetadata } from './spell-index.js';

export function concentrationBonus(system, statuses = new Set(), context = {}) {
  const grappling = statuses.has('pf1e-grappled') || statuses.has('pf1e-pinned');
  const danger = grappling || statuses.has('pf1e-entangled') || context.severeWeather === true;
  let bonus = 0,
    trait = 0;
  for (const { rule } of activeFeatures(system)) {
    const value = rule.concentration;
    if (value === 'combat') {
      if (grappling || context.defensiveCasting === true) bonus += 4;
    } else if (value === 'danger') trait = Math.max(trait, danger ? 4 : 1);
    else if (value > 0) trait = Math.max(trait, value);
    else if (value < 0) bonus += value;
  }
  return bonus + trait;
}

// Only a compact reference and the player's ruling/selection travel with a
// derived casting source. Stored source objects cannot inject new modifiers.
export function castingBenefits(system, source) {
  let capped = 0;
  const benefits = [],
    metamagic = [];
  for (const { rule, entry } of activeFeatures(system)) {
    if (rule.convertEnergy && rule.options.includes(entry.choice)) metamagic.push(...elementKeys(entry.choice));
    if (rule.metamagic && !(rule.metamagic === 'silent' && source.classId === 'bard'))
      metamagic.push(...[rule.metamagic].flat());
    if (!rule.cast || (rule.select && !entry.choice)) continue;
    if (rule.select === 'source') {
      if (entry.choice === source.id)
        capped = Math.max(capped, Math.min(rule.cast.capped, (system.identity?.level || 0) - source.casterLevel));
      continue;
    }
    benefits.push({ ref: rule.id, ...(entry.choice && { choice: entry.choice }) });
  }
  return {
    ...(capped > 0 && { casterLevel: source.casterLevel + capped, baseCasterLevel: source.casterLevel }),
    ...(metamagic.length && { metamagic }),
    ...(benefits.length && { benefits }),
  };
}

const descriptors = new Map(
  Object.entries({
    火: '火焰',
    电: '闪电',
    酸: '强酸',
    酸蚀: '强酸',
    冷: '寒冷',
    毒: '毒素',
    影响心智: '影响心灵',
    附魔: '惑控',
    强迫: '胁迫',
    咒魅: '魅惑',
  })
);

// The school & descriptors here come from the read-only spell index.
export function spellTags(id, source, meta = pf1eSpellMetadata(id)) {
  const school = meta?.school || '';
  const labels = school
    .replace(/系(?=[ (（\[]|$)/, '')
    .split(/[\s,，、;；()（）\[\]【】]+/)
    .filter(Boolean);
  const tags = new Set(labels.map((tag) => descriptors.get(tag) || tag));
  if (source?.tradition === 'arcane') tags.add('奥术');
  if (source?.tradition === 'divine') tags.add('神术');
  if (['pf1e-spell-sleep', 'chm-spell-睡眠术', 'pf1e-spell-deep-slumber'].includes(id)) tags.add('睡眠');
  return tags;
}

export function spellAdjustments(id, source, meta = pf1eSpellMetadata(id)) {
  const tags = spellTags(id, source, meta);
  let dc = 0,
    level = 0,
    scaling = 0,
    penetration = 0,
    rounds = 0,
    discount = 0;
  const applicable = [];
  const applied = [];
  for (const { ref, choice } of source?.benefits || []) {
    const rule = featureLibrary.get(ref),
      effect = rule?.cast;
    if (!effect || (effect.tag && !tags.has(effect.tag))) continue;
    if (rule.select === 'spell' && choice !== (meta?.id || id) && choice !== id) continue;
    if (rule.options && (!rule.options.includes(choice) || !tags.has(choice))) continue;
    if (rule.select === 'element' && !meta?.damageSpell && !meta?.spellRule?.element) continue;
    applicable.push({ rule, effect });
  }
  const perfect = applicable.some(({ effect }) => effect.perfect);
  const specialized = applicable.some(({ effect }) => effect.scaling);
  let sacrifice;
  for (const { rule, effect } of applicable) {
    const times = perfect && rule.category === 'feat' ? 2 : 1;
    dc += (effect.dc || 0) * times;
    penetration += (effect.penetration || 0) * times;
    scaling += (effect.scaling || 0) * times;
    if (effect.specialize && !specialized) continue;
    if (effect.sacrifice || effect.specialize) sacrifice = rule.name;
    discount = Math.max(discount, effect.discount || 0);
    level = Math.max(level, effect.level || 0);
    rounds += effect.rounds || 0;
    applied.push(rule.name);
  }
  return { dc, level, scaling, penetration, rounds, applied, tags: [...tags], discount, perfect, sacrifice };
}
