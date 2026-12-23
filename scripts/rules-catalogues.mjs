import { parseSync } from 'vite';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';

// The desktop already serves versioned JSON assets. Give the rules data its
// own cache lifetime, independent of changes to the simulation or UI code.
// Read only explicitly selected constant exports. Never evaluate source text.
const definitions = [
  'rulesets/pf1e/ui-config', 'rulesets/infinite-horror/ui-config',
  'rulesets/pf1e/actions', 'rulesets/infinite-horror/actions',
  'rulesets/pf1e/statuses', 'rulesets/infinite-horror/statuses',
  'ui/icon-catalog',
];
const specifier = 'virtual:rpgmap-catalogues';
const virtual = '\0' + specifier;
const canonical = id => id.replaceAll('\\', '/');

export async function readRulesCatalogues() {
  const modules = new Map();
  const tables = {};
  for (const name of definitions) {
    const url = new URL('../src/' + name + '.js', import.meta.url);
    const mod = await import(url.href);
    const keys = Object.keys(mod).filter(key =>
      /_(ACTION_PRESETS|STATUS_DEFINITIONS|TARGET_OPTIONS|BONUS_TYPE_OPTIONS|SKILL_PRESETS|FEAT_PRESETS|ITEM_PRESETS|STATUS_CHANGE_LABELS)$/.test(key)
      || key === 'SEMANTIC_ICON_MAP');
    if (!keys.length) throw Error('Missing catalogue ' + name);
    for (const key of keys) {
      const value = mod[key];
      if (Object.hasOwn(tables, key) || !isDeepStrictEqual(value, JSON.parse(JSON.stringify(value)))) {
        throw Error('Catalogue is not uniquely JSON-serializable: ' + key);
      }
      tables[key] = value;
    }
    modules.set(canonical(fileURLToPath(url)), keys);
  }
  return { modules, tables };
}

export function rulesCatalogues() {
  let data;
  return {
    name: 'rpgmap-rules-catalogues', enforce: 'pre', apply: 'build',
    async buildStart() { data = await readRulesCatalogues(); },
    resolveId(id) { if (id === specifier) return virtual; },
    load(id) {
      if (id !== virtual) return;
      const ref = this.emitFile({ type: 'asset', name: 'rules-catalogues.json', source: JSON.stringify(data.tables) });
      return 'export default await fetch(import.meta.ROLLUP_FILE_URL_' + ref +
        ').then(r=>{if(!r.ok)throw Error("Rules catalogue load failed");return r.json()});';
    },
    transform(source, id) {
      const keys = data.modules.get(canonical(id));
      if (!keys) return;
      const edits = [];
      for (const node of parseSync(id, source).program.body) {
        if (node.type !== 'ExportNamedDeclaration' || node.declaration?.kind !== 'const') continue;
        for (const { id: binding, init } of node.declaration.declarations) {
          if (!keys.includes(binding.name)) continue;
          let expr = '__rulesTables.' + binding.name;
          if (binding.name.endsWith('_ACTION_PRESETS') || binding.name.endsWith('_STATUS_DEFINITIONS')) {
            expr += '.map(Object.freeze)';
          }
          if (Object.isFrozen(data.tables[binding.name])) expr = 'Object.freeze(' + expr + ')';
          edits.push([init.start, init.end, expr]);
        }
      }
      if (edits.length !== keys.length) throw Error('Unexpected catalogue declaration ' + id);
      for (const [start, end, value] of edits.reverse()) source = source.slice(0, start) + value + source.slice(end);
      return 'import __rulesTables from "' + specifier + '";\n' + source;
    },
  };
}
