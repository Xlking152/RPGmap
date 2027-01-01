import { validateActionDefinition } from '../../actions/model.js';

// Populated only from the same read-only installation as the spell index.
// A character edit or a user compendium must never redefine a reference.
let actionIndex = new Map();
// Key by the trusted record itself. Never infer an alias from caller-supplied data.
const originalAction = new WeakMap();
export const originalPf1eAction = action => originalAction.get(action);

export function registerPf1eActions(items) {
  const records = new Map();
  for (const item of items) {
    const { valid, action } = validateActionDefinition(item);
    // The old bundled index coerced an absent threshold to 2. Only pool
    // checks use a success threshold. Keep custom and user definitions intact.
    if (valid && action.check.kind === 'attack' && action.check.threshold === 2 &&
        !action.check.diceMode) {
      originalAction.set(action,{...action,check:{...action.check}});
      action.check.threshold = null;
    }
    if (!valid || !['attack', 'ability'].includes(action.category) || records.has(action.id)) {
      throw new Error('内置动作无效或重复 ' + item?.id);
    }
    records.set(action.id, action);
  }
  actionIndex = records;
}

export const pf1eActionById = (id) => actionIndex.get(id);
export const pf1eActionEntries = () => actionIndex.values();
