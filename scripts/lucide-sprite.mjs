import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import * as library from 'lucide';
import { parseSync } from 'vite';

// The launcher, editor and game use the same cacheable SVG symbols. Keep
// createElement from Lucide for the callers that return live DOM elements.
const xml = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
export function lucideSprite(directory) {
  const entries = [directory + 'icons.js', directory + 'icon-catalog.js',
    ...['app/desktop-setup', 'library/ui', 'map-editor/editor'].map(file => posix.join(directory, '..', file + '.js'))];
  const id = '\0rpgmap/lucide-sprite';
  return {
    name: 'rpgmap-lucide-sprite', apply: 'build', enforce: 'pre',
    resolveId(source, importer) {
      if (source === 'lucide' && entries.includes(importer?.replaceAll('\\', '/'))) return id;
    },
    load(moduleId) {
      if (moduleId !== id) return;
      const names = new Set();
      for (const file of entries) {
        this.addWatchFile(file);
        const body = parseSync(file, readFileSync(file, 'utf8')).program.body;
        for (const item of body.filter(node => node.type === 'ImportDeclaration' && node.source.value === 'lucide')) {
          for (const spec of item.specifiers) {
            const name = spec.imported?.name;
            if (name === 'createElement') continue;
            if (!Array.isArray(library[name])) throw Error('Not a Lucide icon: ' + name);
            names.add(name);
          }
        }
      }
      const icons = [...names].sort();
      const licence = readFileSync(new URL('../node_modules/lucide/LICENSE', import.meta.url), 'utf8');
      const symbols = icons.map(name => {
        const content = library[name].map(([tag, attrs]) => '<' + tag + ' ' +
          Object.entries(attrs).map(([key, value]) => key + '="' + xml(value) + '"').join(' ') + '/>').join('');
        return '<symbol id="' + name + '" viewBox="0 0 24 24">' + content + '</symbol>';
      });
      const reference = this.emitFile({ type: 'asset', name: 'controls.svg',
        source: '<svg xmlns="http://www.w3.org/2000/svg"><metadata>' + xml(licence) + '</metadata>' + symbols.join('') + '</svg>' });
      return 'export { createElement } from "lucide";\nconst url = import.meta.ROLLUP_FILE_URL_' + reference + ';\n' +
        "const use = name => [['use', {href:url + '#' + name}]];\n" +
        icons.map(name => 'export const ' + name + ' = use("' + name + '");').join('\n');
    },
  };
}
