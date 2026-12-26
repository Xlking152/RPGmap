// Build one local file directly from the app and the distributed packs.
// No server, player saves, book text, build cache or network access required.
import { build } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pf1eSpellIndexItem } from '../../src/rulesets/pf1e/spell-index.js';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const json = (file) => JSON.parse(read(file));
const packs = '../../packs/pf1e/';
const index = json(packs + 'manifest.json');
const category = (name) => index.packs.filter((p) => p.category === name).flatMap((p) => json(packs + p.file).items);
const data = {
  spells: category('spells').map(pf1eSpellIndexItem),
  actions: category('actions'),
  examples: json('../../文档/示例/PF1e主动与被动.json'),
  martial: json('../../文档/示例/武侠技能示例包.json'),
};
const result = await build({
  configFile: false,
  logLevel: 'error',
  publicDir: false,
  build: {
    write: false,
    target: 'es2022',
    minify: true,
    // Inline ES modules retain a usable import.meta.url on file:// for the
    // embedded spell icon sprite. An IIFE would replace it with undefined.
    lib: { entry: fileURLToPath(new URL('practice.js', import.meta.url)), formats: ['es'] },
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
const code = (Array.isArray(result) ? result[0] : result).output.find((o) => o.type === 'chunk').code;
const html = read('template.html')
  .replace('@@CSS@@', () => read('../../src/ui/rule-card-dialog.css'))
  .replace('@@CODE@@', () => code.replaceAll('</script', '<\\/script'))
  .replace('@@DATA@@', () => JSON.stringify(data).replaceAll('<', '\\u003c'));
const output = process.argv[2] || 'PF1e主动与被动规则卡试用.html';
if (!output.endsWith('.html')) throw new Error('请指定 HTML 文件路径');
writeFileSync(output, html);
console.log(output, Buffer.byteLength(html));
