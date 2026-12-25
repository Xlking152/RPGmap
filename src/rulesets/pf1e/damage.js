import { absorbFrom } from './wards.js';

// After the attack roll and all damage dice, before the resolution is stored.
// An attack can have several physical components, but only one DR allowance.
const terms = new Map(
  Object.entries({
    slashing: '挥砍',
    斩击: '挥砍',
    挥砍: '挥砍',
    切割: '挥砍',
    piercing: '穿刺',
    穿刺: '穿刺',
    bludgeoning: '钝击',
    钝击: '钝击',
    magic: '魔法',
    魔法: '魔法',
    魔力: '魔法',
    silver: '银',
    银: '银',
    白银: '银',
    adamantine: '精金',
    精金: '精金',
    'cold iron': '寒铁',
    寒铁: '寒铁',
    冷铁: '寒铁',
    good: '善良',
    善良: '善良',
    evil: '邪恶',
    邪恶: '邪恶',
    lawful: '守序',
    守序: '守序',
    chaotic: '混乱',
    混乱: '混乱',
    epic: '史诗',
    史诗: '史诗',
  })
);
const energy = new Map(
  Object.entries({
    fire: 'fire',
    火焰: 'fire',
    火: 'fire',
    acid: 'acid',
    强酸: 'acid',
    酸: 'acid',
    cold: 'cold',
    寒冷: 'cold',
    冰: 'cold',
    electricity: 'electricity',
    电击: 'electricity',
    闪电: 'electricity',
    sonic: 'sonic',
    音波: 'sonic',
  })
);
const physical = /挥砍|斩击|切割|穿刺|钝击|物理|精确|slashing|piercing|bludgeoning|physical|precision/i;

// A weapon marked "or" offers a choice before rolling. A weapon marked
// "and" always deals both kinds, so either tag can bypass a matching DR.
const alternatives = /\s*(?:或者|或|\bor\b)\s*/i;
const physicalTypes = new Set(['挥砍', '穿刺', '钝击']);
export function weaponDamageTypes(action) {
  const raw = action?.effects?.damage?.[0]?.damageType;
  if (action?.category !== 'attack' || !alternatives.test(raw || '')) return [];
  const options = raw
    .split(alternatives)
    .flatMap((group) => group.split(/[,，、]/))
    .map((label) => terms.get(label.trim().toLowerCase()));
  return options.length > 1 && options.every((type) => physicalTypes.has(type)) ? [...new Set(options)] : [];
}

export function resolvePhysicalReduction(text, traits = [], penetration = 0) {
  let amount = 0;
  const unresolved = [];
  const tags = new Set(traits.map((s) => terms.get(s.trim().toLowerCase())).filter(Boolean));
  for (const raw of String(text || '')
    .split(/[,，;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const match = /^(?:dr\s*)?(\d{1,5})\s*[/／]\s*(.+)$/i.exec(raw);
    if (!match) {
      unresolved.push(raw);
      continue;
    }
    const bypass = match[2].trim().toLowerCase();
    const untyped = /^[-—–－−]+$/.test(bypass);
    if (!untyped) {
      const groups = bypass
        .split(/\s*(?:或者|或|\bor\b)\s*/)
        .map((group) => group.split(/\s*(?:且|和|与|\band\b)\s*/).map((type) => terms.get(type)));
      if (groups.some((g) => g.includes(undefined))) {
        unresolved.push(raw);
        continue;
      }
      if (groups.some((g) => g.every((type) => tags.has(type)))) continue;
    }
    amount = Math.max(amount, Number(match[1]) - (untyped ? Math.max(0, penetration - 5) : penetration));
  }
  return { amount, unresolved };
}

export function mitigateWeaponDamage({
  action,
  segments,
  defense,
  check,
  damageTraits = [],
  penetration = 0,
  bypassDR = false,
  activeAbility = false,
  protectionLedger = new Map(),
}) {
  const weapon = action.category === 'attack' && check.kind === 'attack';
  if ((!weapon && !activeAbility) || !check.hit || !segments.length) return {};
  const hits = segments.filter((s) => physical.test(s.damageType) || !s.damageType);
  const types = hits.flatMap((s) => String(s.damageType || '').split(/[/／、+，,]|且|和|与|\band\b/i));
  types.push(...damageTraits);
  const { amount, unresolved } = resolvePhysicalReduction(bypassDR ? '' : defense?.dr, types, penetration);
  if (weapon && hits[0] && hits.every((s) => !s.amount)) {
    hits[0].amount = 1;
    hits[0].woundType = 'B';
    hits[0].minimumDamage = true;
  }
  const stone = !bypassDR && defense?.stoneskin;
  const stoneLimit = stone ? resolvePhysicalReduction('10/精金', types, penetration).amount : 0;
  const stoneKey = stone && stone.source.resolutionId + ':' + stone.id;
  const capacity = stone && (protectionLedger.get(stoneKey) ?? stone.source.pool.remaining);
  const useStone = stone && Math.min(stoneLimit, capacity) > amount;
  let remaining = useStone ? stoneLimit : amount;
  for (const hit of hits) {
    const reduced = Math.min(remaining, hit.amount);
    if (reduced) {
      hit.reduced = reduced;
      if (useStone) {
        hit.reduced = absorbFrom(stone, hit, reduced, protectionLedger);
        remaining -= hit.reduced;
      } else {
        hit.amount -= reduced;
        remaining -= reduced;
      }
    }
  }
  const ratings = { ...defense?.resistances };
  for (const hit of segments) {
    const key = energy.get(String(hit.damageType).trim().toLowerCase());
    if (key && defense?.energyImmune?.includes(key)) {
      hit.resisted = hit.amount;
      hit.amount = 0;
      continue;
    }
    if (key && defense?.vulnerable?.includes(key)) hit.amount += Math.floor(hit.amount / 2);
    const ward = key && defense?.energyWards?.find((fx) => fx.source.pool.energyType === key);
    absorbFrom(ward, hit, hit.amount, protectionLedger);
    const resisted = Math.min(ratings[key] || 0, hit.amount);
    if (key && resisted) {
      hit.resisted = resisted;
      hit.amount -= resisted;
      ratings[key] -= resisted;
    }
  }
  return {
    ...(unresolved.length ? { unresolvedDR: unresolved } : {}),
    nonlethalDamage: segments.filter((s) => s.woundType === 'B').reduce((n, s) => n + s.amount, 0),
  };
}
