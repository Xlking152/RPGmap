import { parseSync } from 'vite';
import { fileURLToPath } from 'node:url';
import { SEMANTIC_ICON_MAP } from '../src/ui/icon-catalog.js';

// Keep the established asset URL. Concrete tables travel in their own ruleset
// packages, so even the build plugin only reads the host's semantic icons.
const specifier = 'virtual:rpgmap-catalogues';
const virtual = '\0' + specifier;
const canonical = id => id.replaceAll('\\', '/');
const iconModule = canonical(fileURLToPath(new URL('../src/ui/icon-catalog.js', import.meta.url)));

export function rulesCatalogues() {
  return {
    name: 'rpgmap-rules-catalogues', enforce: 'pre', apply: 'build',
    resolveId(id) { if (id === specifier) return virtual; },
    load(id) {
      if (id !== virtual) return;
      const ref = this.emitFile({ type: 'asset', name: 'rules-catalogues.json', source: JSON.stringify({ SEMANTIC_ICON_MAP }) });
      return 'export default await fetch(import.meta.ROLLUP_FILE_URL_' + ref +
        ').then(r=>{if(!r.ok)throw Error("Rules catalogue load failed");return r.json()});';
    },
    transform(source, id) {
      if (canonical(id) !== iconModule) return;
      for (const { type, declaration } of parseSync(id,source).program.body) {
        if (type !== 'ExportNamedDeclaration' || declaration?.kind !== 'const') continue;
        const init = declaration.declarations.find(binding => binding.id.name === 'SEMANTIC_ICON_MAP')?.init;
        if (init) return 'import __rulesTables from "' + specifier + '";\n' +
          source.slice(0,init.start) + 'Object.freeze(__rulesTables.SEMANTIC_ICON_MAP)' + source.slice(init.end);
      }
      throw Error('Missing semantic icon table');
    },
  };
}
