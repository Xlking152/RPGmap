// Only a reviewed spell may specialize an attack by target statistics.
// Actor text is never executable. Missing HD are reported to the GM.
import { opposedAxes } from './spell-judgment.js';
import { rollEffectDice } from './metamagic.js';
import { timedModifierDefinition } from './timed-modifier.js';
import { creatureKind } from './creatures.js';
import { fireWallFormula } from './ground-spells.js';

const lightSensitive = (tag) =>
  /(?:^|[,，、\s])(?:畏光|厌光|光敏|阳光易伤|阳光敏感|阳光无力|sunlight vulnerability|light sensitivity|sunlight powerlessness)(?:$|[,，、\s])/i.test(
    tag
  );
const solar = (kind, tag) => kind === 'undead' || kind === 'ooze' || /霉菌|真菌|菌类|fungus/i.test(tag);

export function spellDamageAgainst(profile, { creatureKind: kind, subtypes: tag, alignment }, group) {
  const cl = profile.scalingLevel;
  const bonus = profile.metamagic?.includes('intensify') ? 5 : 0;
  const dice = (cap, die) => Math.min(cap + bonus, cl) + 'd' + die;
  switch (profile.against) {
    case 'magic-stone':
      if (kind === 'undead') return '2d6+2';
      break;
    case 'fire-wall':
      return fireWallFormula(profile.ground?.formulas[group] || profile.action.effects.damage[0].formula,kind);
    case 'aligned':
      if (alignment?.includes(profile.axis.opponent) && kind === 'outsider') return dice(10, 6);
      break;
    case 'forbid':
      return opposedAxes(profile.casterAlignment, alignment) === 2 ? '12d6' : '6d6';
    case 'rot':
      if (kind === 'plant') {
        const base = dice(15, 6);
        return base + '+' + parseInt(base);
      }
      break;
    case 'searing':
      if (kind === 'undead') return dice(10, lightSensitive(tag) ? 8 : 6);
      if (kind === 'construct') return Math.min(Math.floor((10 + bonus) / 2), Math.max(1, Math.floor(cl / 2))) + 'd6';
      break;
    case 'sunburst':
    case 'sunbeam': {
      const burst = profile.against === 'sunburst';
      if (solar(kind, tag)) return dice(burst ? 25 : 20, 6);
      if (lightSensitive(tag)) return (burst ? '6d6' : '4d6') + '*2';
      break;
    }
    case 'radiance':
      if (!/邪恶/.test(alignment)) return '0';
      break;
    case 'freezing':
      if (/水系|水元素|(?:^|[,，、\s])(?:水|water)(?:$|[,，、\s])/i.test(tag)) return dice(15, 8);
      break;
    case 'wilting':
      if (
        kind === 'plant' ||
        /水元素|water elemental/i.test(tag) ||
        (kind === 'outsider' && /元素/.test(tag) && /水/.test(tag))
      )
        return dice(20, 8);
      break;
  }
  return profile.action.effects.damage[0].formula;
}

export function selectNearest(tokens, actorFor, origin, profile) {
  return tokens
    .filter((t) => {
      const actor = actorFor(t);
      return (
        !['construct', 'undead'].includes(creatureKind(actor)) &&
        !(actor.effects || []).some((f) => f.definitionId === 'pf1e-deafened' && f.enabled !== false)
      );
    })
    .sort((a, b) => Math.hypot(a.x - origin.x, a.y - origin.y) - Math.hypot(b.x - origin.x, b.y - origin.y))
    .slice(0, profile.scalingLevel);
}

export function selectByHitDice(tokens, actorFor, origin, profile) {
  let budget = profile.hdBudget;
  const candidates = tokens
    .map((token) => {
      const actor = actorFor(token);
      return {
        token,
        kind: creatureKind(actor),
        hd: actor?.system?.identity?.level,
        distance: Math.hypot(token.x - origin.x, token.y - origin.y),
      };
    })
    .filter((t) => !['construct', 'undead'].includes(t.kind));
  if (candidates.some((t) => !t.hd)) profile.gmNotes.push('缺少生命骰的目标未自动选入，请补录角色等级或生命骰。');
  return candidates
    .filter((t) => t.hd > 0)
    .sort((a, b) => a.hd - b.hd || a.distance - b.distance)
    .filter(({ hd }) => (budget -= hd) >= 0)
    .map((t) => t.token);
}

export function spellRestriction(profile, defense) {
  const { creatureKind: kind, health, active, hd } = defense;
  if (profile.axis) {
    if (!defense.alignment) return '缺少阵营';
    if (defense.alignment.includes(profile.axis.immune)) return '同阵营';
    if (profile.against === 'edict') {
      if (!hd) return '缺少生命骰';
      if (hd > profile.scalingLevel) return '生命骰高于施法者等级';
    }
  }
  if (profile.against === 'resolved-forbid') {
    const difference = opposedAxes(profile.casterAlignment, defense.alignment);
    if (!difference) return difference == null ? '缺少阵营' : '同阵营';
  }
  if (['phantasm', 'weird'].includes(profile.against) && ['plant', 'ooze', 'vermin'].includes(kind))
    return '影响心灵';
  if (profile.requires === 'construct' && kind !== 'construct') return '非构装生物';
  if (profile.against === 'pillar' && kind === 'construct') return '构装生物';
  if (profile.against === 'whisper' && !defense.alignment) return '缺少阵营';
  if (
    profile.against === 'whirlwind' &&
    ['huge', 'gargantuan', 'colossal', '超大', '巨型', '超巨型', '超大型'].includes(defense.size)
  )
    return '体型过大';
  if (profile.requires === 'living' && ['construct', 'undead'].includes(kind)) return '非活物';
  if (profile.requires === 'fire' && defense.subtypes && !/火|fire/i.test(defense.subtypes)) return '非火系亚种';
  if (profile.requires === 'animal' && kind && kind !== 'animal') return '非动物';
  if (profile.requires === 'plant' && kind && kind !== 'plant') return '非植物';
  if (profile.requires === 'humanoid' && kind && kind !== 'humanoid') return '非类人生物';
  if (profile.maxHp && health.current > profile.maxHp) return '超过 ' + profile.maxHp + ' HP';
  if (profile.against === 'colors' && (active.has('pf1e-blinded') || !hd)) return !hd ? '缺少生命骰' : '无视觉';
  if (
    profile.against === 'sleep' &&
    (active.has('pf1e-sleeping') || /^(?:精灵|半精灵|elf|half-elf)$/i.test(defense.race))
  )
    return '睡眠免疫';
  if (profile.against === 'wilting' && kind === 'construct') return '构装体';
}

function status(id, rounds, note) {
  return {
    statusId: 'pf1e-' + id,
    trigger: 'always',
    stacks: 1,
    ...(note && { note }),
    ...(rounds ? { duration: { unit: 'rounds', value: rounds } } : { indefinite: true }),
  };
}

export function applySpellThresholds(profile, defense, target, saved, rng) {
  const { against, durationFactor = 1 } = profile;
  if (!against || (target.check.kind === 'attack' && !target.check.hit)) return;
  const dice = (expr) => rollEffectDice(expr, rng, profile.metamagic).total;
  const hp = defense.health.current;
  const put = (...ops) => {
    target.applyStatuses = ops;
  };
  switch (against) {
    case 'resolved-radiance':
      put(status(saved ? 'dazzled' : 'blinded', dice('1d4')));
      break;
    case 'resolved-freezing':
      if (!saved && /水系|水元素|(?:^|[,，、\s])(?:水|water)(?:$|[,，、\s])/i.test(defense.subtypes))
        put(status('staggered', dice('1d4')));
      break;
    case 'word-blind':
      put(status('blinded', hp <= 50 ? null : dice('1d4+1') * (hp <= 100 ? 10 : 1)));
      break;
    case 'word-stun':
      put(status('stunned', dice(hp <= 50 ? '4d4' : hp <= 100 ? '2d4' : '1d4')));
      break;
    case 'colors': {
      if (saved) return;
      const unconscious = defense.hd <= 2 ? dice('2d4') : 0;
      const blinded = defense.hd <= 4 ? unconscious + dice('1d4') : 0;
      put(status('stunned', blinded + 1));
      if (blinded) target.applyStatuses.push(status('blinded', blinded));
      if (unconscious && !['construct', 'undead'].includes(defense.creatureKind)) {
        target.applyStatuses.push(status('unconscious', unconscious), status('prone'));
      }
      break;
    }
    case 'feebleness':
    case 'idiocy': {
      const weak = against === 'feebleness';
      const roll = dice(weak ? '1d6+' + Math.min(5, Math.floor(profile.scalingLevel / 2)) : '1d6');
      const amount = saved ? Math.floor(roll / 2) : roll;
      if (!amount) {
        put();
        break;
      }
      const changes = (weak ? ['str'] : ['int', 'wis', 'cha']).map((key) => ({
        target: 'system.attributes.' + key,
        mode: 'add',
        value: -amount,
        bonusType: 'penalty',
      }));
      profile.definition = timedModifierDefinition(profile.action.id, profile.action.name, changes);
      const rounds = profile.scalingLevel * (weak ? 1 : 100) * durationFactor;
      put({ ...status('', rounds, profile.definition.description), statusId: profile.definition.id });
      break;
    }
  }
}
