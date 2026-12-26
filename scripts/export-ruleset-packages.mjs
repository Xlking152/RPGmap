import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRulesetPackage } from './build-ruleset.mjs';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { minimalRuleset } from '../src/rulesets/minimal/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const option = process.argv.indexOf('--out');
if (option >= 0 && !process.argv[option + 1]) throw new Error('--out requires a directory');
const output = path.resolve(option >= 0 ? process.argv[option + 1] : path.join(root, 'artifact', 'content-packages'));
await mkdir(output, { recursive: true });
let sourceCommit = 'uncommitted';
try { sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); } catch {}
const receipts = [];
for (const [ruleset, filename] of [
  [infiniteHorrorRuleset, `无限规则-${infiniteHorrorRuleset.version}.rpgrules`],
  [pf1eRuleset, `PF1e-${pf1eRuleset.version}.rpgrules`],
  ...(process.argv.includes('--fixtures') ? [[minimalRuleset, `fixtures/最小测试规则-${minimalRuleset.version}.rpgrules`]] : []),
]) {
  const { bytes, receipt } = await buildRulesetPackage(ruleset, sourceCommit);
  const target = path.join(output, ...filename.split('/'));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  receipts.push({ ...receipt, filename });
  console.log(`Exported ${filename} (${bytes.length} bytes)`);
}
await writeFile(path.join(output, '规则打包记录.json'), JSON.stringify({ formatVersion: 1, packages: receipts }, null, 2));
