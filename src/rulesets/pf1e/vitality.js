import { creatureKind } from './creatures.js';

const healConditions = [
  'blinded',
  'deafened',
  'dazzled',
  'dazed',
  'exhausted',
  'fatigued',
  'nauseated',
  'sickened',
  'stunned',
];
const reversedRaces = new Set(['半吸血鬼', '吸血裔', '吸血鬼裔', 'dhampir']);

export function vitality(actor) {
  const kind = creatureKind(actor);
  const race = String(actor?.system?.identity?.race || '')
    .trim()
    .toLowerCase();
  if (kind === 'construct') return 'construct';
  if (kind === 'undead' || reversedRaces.has(race) || actor?.system?.identity?.negativeAffinity === true)
    return 'negative';
  return 'positive';
}

// Substitute the check and effects before rolling, keeping range, targets,
// metamagic, DC, caster level and the single payment of the original cast.
export function reverseVitality(action, profile) {
  const heal = profile.polarity === 'negative';
  const mass = action.targeting.mode === 'multi';
  const formula = heal ? action.effects.damage[0].formula : action.effects.healing.formula;
  const check = heal
    ? { kind: 'none' }
    : mass
      ? { kind: 'save', saveAbility: 'will', dc: profile.dc, saveOutcome: 'half' }
      : { kind: 'attack', attackType: 'touch', defenseStat: 'touchAc', bonusFormula: '@combat.meleeAttack' };
  const effects = heal
    ? {
        healing: formula,
        removeStatuses: profile.majorHeal
          ? healConditions.map((key) => ({ statusId: 'pf1e-' + key, trigger: 'always' }))
          : [],
      }
    : { damage: [{ formula, damageType: '正能量', label: action.name, multiplyOnCrit: !mass }] };
  return {
    ...profile,
    restore: heal && profile.majorHeal ? 'damage' : null,
    polarity: null,
    action: { ...action, check, effects },
    afterAttack: !mass && !heal ? 'will' : null,
    savedFloor: !heal && profile.majorHeal ? 1 : null,
    saveTags: [...profile.saveTags.filter((t) => t !== '负能量'), ...(heal ? [] : ['正能量'])],
  };
}
