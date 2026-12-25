import { skillLabel } from './skill-checks.js';
import { stableHash } from '../../status/stable-hash.js';
import { PF1E_BONUS_TYPE_OPTIONS, PF1E_STATUS_CHANGE_LABELS } from './ui-config.js';

const bonuses = new Map(PF1E_BONUS_TYPE_OPTIONS);
export function describeChanges(changes) {
  return changes
    .map(({ target, value, bonusType }) => {
      const label = PF1E_STATUS_CHANGE_LABELS[target] || skillLabel(target) || target;
      if (
        target.startsWith('system.defense.resistances.') ||
        ['system.defense.dr', 'system.defense.sr'].includes(target)
      )
        return label + ' ' + value + '（取较高值）';
      const type = bonusType && bonusType !== 'untyped' ? ' ' + bonuses.get(bonusType) : '';
      return label + ' ' + (value >= 0 ? '+' : '') + value + type;
    })
    .join('，');
}

// The instance owns the duration. Refresh a matching effect without changing
// a different caster level's numeric bonus or a previous revision of a card.
export function timedModifierDefinition(id, name, changes) {
  return {
    id: 'card-effect-' + stableHash([id, name, changes]),
    name,
    changes,
    description: describeChanges(changes),
    maxStacks: 1,
    scopes: ['actor'],
    icon: 'sparkles',
    category: changes.some((m) => m.value < 0) ? 'debuff' : 'buff',
  };
}
