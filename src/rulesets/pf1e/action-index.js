import { validateActionDefinition } from '../../actions/model.js';

// Populated only from the same read-only installation as the spell index.
// A character edit or a user compendium must never redefine a reference.
let actionIndex = new Map();

export function registerPf1eActions(items) {
  const records = new Map();
  for (const item of items) {
    const { valid, action } = validateActionDefinition(item);
    if (!valid || !['attack', 'ability'].includes(action.category) || records.has(action.id)) {
      throw new Error('内置动作无效或重复 ' + item?.id);
    }
    records.set(action.id, action);
  }
  actionIndex = records;
}

export const pf1eActionById = (id) => actionIndex.get(id);
export const pf1eActionEntries = () => actionIndex.values();
