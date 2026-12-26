import { normalizeStatusDefinition } from '../status/model.js';
import { stableStringify } from '../status/stable-hash.js';

// Both legacy migration and ordinary reload must resolve identical IDs
// the same way. Only explicit custom definitions can conflict. Unmarked
// historical built-ins retain the existing refresh behavior.
export function mergeWorldStatusDefinitions(persisted, configured) {
  const saved = Array.isArray(persisted) ? persisted : [];
  if (!Array.isArray(configured) || !configured.length) return structuredClone(saved);
  const byId = new Map(configured.map(def => [String(def.id),def]));
  const custom = [], conflicts = [];
  for (const def of saved) {
    if (!def) continue;
    const id = String(def.id ?? def.definitionId ?? '').trim();
    const target = byId.get(id);
    if (!target) {
      custom.push({...structuredClone(def),builtIn:false});
    } else if (def.builtIn === false) {
      const normalized = value => stableStringify(normalizeStatusDefinition({...value,builtIn:true}));
      if (normalized(def) !== normalized(target)) {
        conflicts.push({id,custom:def.name || id,builtin:target.name || id});
      }
    }
  }
  if (conflicts.length) {
    const labels = conflicts.slice(0,5).map(row => row.id+'（'+row.custom+' / '+row.builtin+'）');
    throw Object.assign(new Error('自定义状态与规则内置状态编号冲突，需在原版副本中核对后再升级。'+labels.join('、')),
      {code:'world_status_definition_conflict',details:conflicts});
  }
  return [...configured.map(def=>({...structuredClone(def),builtIn:true})),...custom];
}
